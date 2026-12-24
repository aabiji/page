import * as FileSystem from 'expo-file-system/legacy';
import { DecodeUTF8, Inflate, strFromU8 } from 'fflate';
import type { OutlineItem } from './types';

// EPUB/HTML parsing lives here; each chapter is cached as a separate WebView document.
export type BookChapter = { href: string; uri: string };
export type TextBookContent = { chapters: BookChapter[]; outline: OutlineItem[] };

type ZipEntry = { name: string; flags: number; method: number; size: number; offset: number };

const CHUNK_SIZE = 64 * 1024;
const CHAPTER_SIZE = 40 * 1024;
const CONTENT_CACHE_VERSION = 4;
const PAGE_COUNT_CACHE_VERSION = 1;
let lastRead: { path: string; format: 'epub' | 'mobi'; content: TextBookContent } | undefined;
const chapterPreparations = new Map<string, Promise<void>>();

function isTextBookContent(value: unknown): value is TextBookContent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const content = value as { chapters?: unknown; outline?: unknown };
  return Array.isArray(content.chapters) && content.chapters.every((chapter) =>
    chapter && typeof chapter === 'object' &&
    typeof chapter.href === 'string' && typeof chapter.uri === 'string',
  ) && Array.isArray(content.outline) && content.outline.every((item) =>
    item && typeof item === 'object' &&
    typeof item.title === 'string' && typeof item.page === 'number' &&
    typeof item.level === 'number' &&
    (item.href === undefined || typeof item.href === 'string'),
  );
}

// Cache names are stable across app launches, so source books and extracted assets are reused.
export function cacheKey(value: string): string {
  let hash = 2166136261;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16);
}

function uint16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function uint32(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) | (bytes[offset + 3] * 0x1000000)) >>> 0;
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return btoa(binary);
}

async function readRange(path: string, position: number, length: number): Promise<Uint8Array> {
  const value = await FileSystem.readAsStringAsync(path, {
    position,
    length,
    encoding: FileSystem.EncodingType.Base64,
  });
  return fromBase64(value);
}

// Read the ZIP index, then inflate only the chapter or image currently needed.
async function readZipIndex(path: string): Promise<Map<string, ZipEntry>> {
  const info = await FileSystem.getInfoAsync(path);
  if (!info.exists || !info.size) throw new Error('This book file is empty.');
  const size = info.size;
  const tailSize = Math.min(size, 22 + 0xffff);
  const tail = await readRange(path, size - tailSize, tailSize);
  let end = -1;
  for (let index = tail.length - 22; index >= 0; index--) {
    if (uint32(tail, index) === 0x06054b50 &&
      index + 22 + uint16(tail, index + 20) === tail.length) {
      end = index;
      break;
    }
  }
  if (end < 0) throw new Error('This EPUB has no readable ZIP directory.');

  const count = uint16(tail, end + 10);
  const directorySize = uint32(tail, end + 12);
  const directoryOffset = uint32(tail, end + 16);
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new Error('This EPUB uses an unsupported ZIP64 directory.');
  }
  const directory = await readRange(path, directoryOffset, directorySize);
  const entries = new Map<string, ZipEntry>();
  let offset = 0;
  for (let index = 0; index < count; index++) {
    if (uint32(directory, offset) !== 0x02014b50) throw new Error('This EPUB has a damaged ZIP directory.');
    const nameLength = uint16(directory, offset + 28);
    const extraLength = uint16(directory, offset + 30);
    const commentLength = uint16(directory, offset + 32);
    const name = strFromU8(directory.subarray(offset + 46, offset + 46 + nameLength));
    entries.set(name, {
      name,
      flags: uint16(directory, offset + 8),
      method: uint16(directory, offset + 10),
      size: uint32(directory, offset + 20),
      offset: uint32(directory, offset + 42),
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function entryOffset(path: string, entry: ZipEntry): Promise<number> {
  const header = await readRange(path, entry.offset, 30);
  if (uint32(header, 0) !== 0x04034b50) throw new Error(`Invalid EPUB entry: ${entry.name}`);
  if (entry.flags & 1) throw new Error('This EPUB contains encrypted content.');
  return entry.offset + 30 + uint16(header, 26) + uint16(header, 28);
}

async function readEntry(path: string, entry: ZipEntry): Promise<string> {
  const start = await entryOffset(path, entry);
  if (entry.method === 0) {
    const chunks: string[] = [];
    const decoder = new DecodeUTF8((chunk) => chunks.push(chunk));
    for (let offset = 0; offset < entry.size; offset += CHUNK_SIZE) {
      const length = Math.min(CHUNK_SIZE, entry.size - offset);
      decoder.push(await readRange(path, start + offset, length), offset + length === entry.size);
    }
    return chunks.join('');
  }
  if (entry.method !== 8) throw new Error(`Unsupported EPUB compression: ${entry.name}`);

  const inflater = new Inflate();
  const chunks: string[] = [];
  const decoder = new DecodeUTF8((chunk) => chunks.push(chunk));
  inflater.ondata = (chunk, final) => {
    decoder.push(chunk, final);
  };
  for (let offset = 0; offset < entry.size; offset += CHUNK_SIZE) {
    const length = Math.min(CHUNK_SIZE, entry.size - offset);
    inflater.push(await readRange(path, start + offset, length), offset + length === entry.size);
  }
  return chunks.join('');
}

function resolvePath(base: string, href: string): string {
  const parent = href.startsWith('/') ? '' : base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : '';
  const parts = `${parent}${href}`.split('/');
  const result: string[] = [];
  for (const encodedPart of parts) {
    const part = decodeURIComponent(encodedPart);
    if (!part || part === '.') continue;
    if (part === '..') result.pop();
    else result.push(part);
  }
  return result.join('/');
}

function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/\s+/g, ' ').trim();
}

function htmlPage(body: string, href: string): string {
  const chapterHref = JSON.stringify(href);
  return `<!doctype html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no">
  <style>
    :root {
      color-scheme: light dark;
      --page-background: #fffefa;
      --page-text: #292b28;
      --heading-text: #38473d;
      --reader-font-size: 14px;
    }

    @media (prefers-color-scheme: dark) {
      :root {
        --page-background: #17191b;
        --page-text: #f0f0eb;
        --heading-text: #ffffff;
      }
    }

    html,
    body {
      width: 100%;
      height: 100%;
      margin: 0;
      overflow: hidden;
      background: var(--page-background) !important;
      color: var(--page-text) !important;
      font-family: serif;
    }

    #clip {
      position: absolute;
      inset: 24px;
      overflow: hidden;
    }

    #reader {
      width: 100%;
      height: 100%;
      overflow: hidden;
      column-gap: 0;
      column-fill: auto;
      font-size: var(--reader-font-size) !important;
      color: var(--page-text) !important;
    }

    #reader p {
      font-size: var(--reader-font-size) !important;
      line-height: 1.5;
      margin: 0 0 15px;
      overflow-wrap: anywhere;
    }

    #reader section,
    #reader p {
      break-inside: avoid;
    }

    #reader h1,
    #reader h2,
    #reader h3 {
      color: var(--heading-text) !important;
      break-after: avoid;
    }

    #reader img,
    #reader svg image {
      max-width: 100%;
      max-height: 100%;
      height: auto;
      object-fit: contain;
    }

    #brightness-overlay {
      position: absolute;
      inset: 0;
      z-index: 1;
      background: #000;
      opacity: var(--reader-dim, 0);
      pointer-events: none;
    }
  </style>
</head>
<body>
  <div id="clip"><div id="reader">${body}</div></div>
  <div id="brightness-overlay"></div>
  <script>
    (function () {
      var clip = document.getElementById('clip');
      var reader = document.getElementById('reader');
      var quietTimer;
      var animationFrame = 0;
      var pendingCommit = false;
      var startX = 0;
      var startY = 0;
      var href = ${chapterHref};

      // Use the visible text area, not the device width, so columns line up
      // exactly with the clipped page after a jump or a screen resize.
      function pageWidth() {
        return Math.max(1, clip.clientWidth);
      }

      function layout() {
        reader.style.columnWidth = pageWidth() + 'px';
      }

      function pageCount() {
        return Math.max(1, Math.ceil((reader.scrollWidth - 1) / pageWidth()));
      }

      function post(message) {
        window.ReactNativeWebView.postMessage(JSON.stringify(message));
      }

      function currentPage() {
        return Math.max(1, Math.round(reader.scrollLeft / pageWidth()) + 1);
      }

      function report(commit) {
        post({
          page: currentPage(),
          pages: pageCount(),
          commit: !!commit,
          href: href
        });
      }

      function go(page, commit, animate) {
        var boundedPage = Math.max(1, Math.min(pageCount(), Math.round(page)));
        var startLeft = reader.scrollLeft;
        var targetLeft = (boundedPage - 1) * pageWidth();
        var distance = targetLeft - startLeft;
        var shouldAnimate = animate !== false && Math.abs(distance) <= pageWidth() * 1.25;

        cancelAnimationFrame(animationFrame);
        pendingCommit = !!commit;
        if (!shouldAnimate || Math.abs(distance) < 1) {
          reader.scrollLeft = targetLeft;
        } else {
          var startTime = performance.now();
          function animatePage(time) {
            var progress = Math.min(1, (time - startTime) / 240);
            reader.scrollLeft = startLeft + distance * (1 - Math.pow(1 - progress, 3));
            if (progress < 1) animationFrame = requestAnimationFrame(animatePage);
          }
          animationFrame = requestAnimationFrame(animatePage);
        }
        clearTimeout(quietTimer);
        quietTimer = setTimeout(function () {
          report(pendingCommit);
          pendingCommit = false;
        }, 300);
      }

      function goToHref(rawHref, animate) {
        var hashIndex = rawHref.indexOf('#');
        var file = hashIndex < 0 ? rawHref : rawHref.slice(0, hashIndex);
        var id = hashIndex < 0 ? '' : decodeURIComponent(rawHref.slice(hashIndex + 1));

        if (file && file !== href) {
          post({ navigate: rawHref, href: href });
          return;
        }
        if (!id) {
          go(1, true, animate);
          return;
        }

        var target = document.getElementById(id);
        if (!target) {
          go(1, true, animate);
          return;
        }

        var clipLeft = clip.getBoundingClientRect().left;
        var targetLeft = target.getBoundingClientRect().left - clipLeft + reader.scrollLeft;
        go(Math.floor(targetLeft / pageWidth()) + 1, true, animate);
      }

      reader.addEventListener('touchstart', function (event) {
        startX = event.changedTouches[0].clientX;
        startY = event.changedTouches[0].clientY;
      }, { passive: true });

      reader.addEventListener('touchend', function (event) {
        var deltaX = event.changedTouches[0].clientX - startX;
        var deltaY = event.changedTouches[0].clientY - startY;

        if (Math.abs(deltaX) >= 40 && Math.abs(deltaX) > Math.abs(deltaY)) {
          var nextPage = currentPage() + (deltaX < 0 ? 1 : -1);
          if (nextPage < 1 || nextPage > pageCount()) {
            post({
              edge: deltaX < 0 ? 1 : -1,
              page: currentPage(),
              pages: pageCount(),
              href: href
            });
          } else {
            go(nextPage, true);
          }
          return;
        }

        if (Math.abs(deltaY) >= 40 || event.target.closest('a, button')) return;
        var horizontalPosition = event.changedTouches[0].clientX / window.innerWidth;
        post(horizontalPosition < 0.4
          ? { turn: -1, href: href }
          : horizontalPosition > 0.6
            ? { turn: 1, href: href }
            : { toggle: true, href: href });
      }, { passive: true });

      reader.addEventListener('scroll', function () {
        clearTimeout(quietTimer);
        quietTimer = setTimeout(function () {
          report(pendingCommit);
          pendingCommit = false;
        }, 140);
      });

      window.addEventListener('resize', function () {
        var page = currentPage();
        layout();
        window.requestAnimationFrame(function () {
          go(page, false, false);
        });
      });

      document.addEventListener('click', function (event) {
        var link = event.target.closest('[data-link]');
        if (!link) return;
        event.preventDefault();
        goToHref(link.dataset.link);
      });

      function applySettings(settings) {
        var colors = settings.colors;
        document.documentElement.style.setProperty('--reader-font-size', settings.fontSize + 'px');
        document.documentElement.style.setProperty('--page-background', colors.background);
        document.documentElement.style.setProperty('--page-text', colors.text);
        document.documentElement.style.setProperty('--heading-text', colors.heading);
        document.documentElement.style.setProperty('--reader-dim', String(1 - settings.brightness));
      }

      layout();
      window.PageReader = {
        go: go,
        goHref: goToHref,
        setSettings: applySettings
      };

      function announceReady() {
        layout();
        post({ ready: true, pages: pageCount(), href: href });
      }

      function waitForLayout() {
        Promise.all([
          document.fonts ? document.fonts.ready : Promise.resolve(),
          Promise.all(Array.from(document.images, function (image) {
            return image.complete ? Promise.resolve() : new Promise(function (resolve) {
              image.addEventListener('load', resolve, { once: true });
              image.addEventListener('error', resolve, { once: true });
            });
          }))
        ]).then(function () {
          window.requestAnimationFrame(function () {
            window.requestAnimationFrame(announceReady);
          });
        });
      }

      if (document.readyState === 'complete') {
        waitForLayout();
      } else {
        window.addEventListener('load', waitForLayout, { once: true });
      }
    }());
  </script>
</body>
</html>`;
}

function chapterUri(path: string, href: string): string {
  return `${FileSystem.cacheDirectory}chapter-${cacheKey(`${path}:${href}`)}.html`;
}

async function saveHtml(path: string, html: string): Promise<string> {
  const uri = `${FileSystem.cacheDirectory}chapter-${cacheKey(path)}.html`;
  await FileSystem.writeAsStringAsync(uri, html);
  return uri;
}

async function rewriteEpubAssets(
  body: string,
  chapterPath: string,
  bookPath: string,
  entries: Map<string, ZipEntry>,
): Promise<string> {
  const assetUris = new Map<string, string>();
  const resolveAsset = async (raw: string): Promise<string> => {
    if (assetUris.has(raw)) return assetUris.get(raw)!;
    const decoded = raw.trim().replace(/&amp;/gi, '&');
    if (!decoded || /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(decoded)) return raw;
    const name = resolvePath(chapterPath, decoded.split(/[?#]/, 1)[0]);
    const entry = entries.get(name);
    if (!entry) return raw;
    const extension = /\.([a-z\d]+)$/i.exec(name)?.[1]?.toLowerCase() ?? 'bin';
    const uri = `${FileSystem.cacheDirectory}asset-${cacheKey(`${bookPath}:${name}`)}.${extension}`;
    if (!(await FileSystem.getInfoAsync(uri)).exists) await writeEntry(bookPath, entry, uri);
    assetUris.set(raw, uri);
    return uri;
  };

  const tagPattern = /<(?:img|image|source|video|audio|object)\b[^>]*>/gi;
  const replacements = new Map<string, string>();
  for (const match of body.matchAll(tagPattern)) {
    const tag = match[0];
    let replacement = tag;
    for (const attribute of tag.matchAll(/\b(?:src|href)=["']([^"']+)["']/gi)) {
      const uri = await resolveAsset(attribute[1]);
      replacement = replacement.replace(attribute[0], attribute[0].replace(attribute[1], uri));
    }
    replacements.set(tag, replacement);
  }
  let content = body.replace(tagPattern, (tag) => replacements.get(tag) ?? tag);
  for (const match of content.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) {
    const uri = await resolveAsset(match[2]);
    if (uri !== match[2]) content = content.replace(match[0], `url("${uri}")`);
  }
  return content;
}

async function epubOutline(
  path: string,
  entries: Map<string, ZipEntry>,
  manifest: Map<string, string>,
  chapters: string[],
  opf: string,
  opfPath: string,
): Promise<OutlineItem[]> {
  const tocId = opf.match(/<spine\b[^>]*toc=["']([^"']+)["']/i)?.[1];
  const tocPath = tocId ? manifest.get(tocId) : undefined;
  let toc = tocPath && entries.has(tocPath) ? await readEntry(path, entries.get(tocPath)!) : '';
  if (!toc) {
    const navPath = [...manifest.values()].find((name) => /nav\.(xhtml|html)$/i.test(name));
    if (navPath && entries.has(navPath)) toc = await readEntry(path, entries.get(navPath)!);
  }

  const links = [...toc.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  const items = links.length ? links.map((match) => [match[1], stripTags(match[2])] as const)
    : [...toc.matchAll(/<navPoint\b[^>]*>[\s\S]*?<\/navPoint>/gi)].map((match) => {
      const node = match[0];
      return [
        node.match(/<content\b[^>]*src=["']([^"']+)["']/i)?.[1] ?? '',
        stripTags(node.match(/<text\b[^>]*>([\s\S]*?)<\/text>/i)?.[1] ?? ''),
      ] as const;
    });
  return items.flatMap(([raw, title]) => {
    if (!raw || !title) return [];
    const [file, fragment] = raw.split('#');
    const href = `${resolvePath(tocPath ?? opfPath, file)}${fragment ? `#${fragment}` : ''}`;
    const page = Math.max(1, chapters.indexOf(resolvePath(tocPath ?? opfPath, file)) + 1);
    return [{ title, href, page, level: 0 }];
  });
}

async function prepareEpubChapter(
  path: string,
  href: string,
  entries: Map<string, ZipEntry>,
): Promise<void> {
  const entry = entries.get(href);
  if (!entry) throw new Error(`This EPUB chapter is missing: ${href}`);

  const source = await readEntry(path, entry);
  const body = source.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? source;
  const bodyWithAssets = await rewriteEpubAssets(body, href, path, entries);
  const content = bodyWithAssets.replace(
    /<a\b([^>]*)href=["']([^"']+)["']/gi,
    (_all, attributes: string, rawHref: string) => {
      if (/^(https?:|mailto:|data:)/i.test(rawHref)) {
        return `<a${attributes}href="${rawHref}"`;
      }
      const [file, fragment] = rawHref.split('#');
      const target = file ? resolvePath(href, file) : href;
      return `<a${attributes}href="#" data-link="${target}${fragment ? `#${fragment}` : ''}"`;
    },
  );

  const destination = chapterUri(path, href);
  await FileSystem.writeAsStringAsync(destination, htmlPage(content, href));
}

export async function readEpub(path: string): Promise<TextBookContent> {
  const entries = await readZipIndex(path);
  const container = entries.get('META-INF/container.xml');
  if (!container) throw new Error('This EPUB has no container metadata.');
  const opfPath = (await readEntry(path, container)).match(/full-path=["']([^"']+)["']/i)?.[1];
  if (!opfPath || !entries.has(opfPath)) throw new Error('This EPUB has no readable OPF metadata.');
  const opf = await readEntry(path, entries.get(opfPath)!);
  const manifest = new Map<string, string>();
  for (const tag of opf.matchAll(/<item\b[^>]*>/gi)) {
    const id = tag[0].match(/\bid=["']([^"']+)["']/i)?.[1];
    const href = tag[0].match(/\bhref=["']([^"']+)["']/i)?.[1];
    if (id && href) manifest.set(id, resolvePath(opfPath, href));
  }
  const spine = opf.match(/<spine\b[^>]*>([\s\S]*?)<\/spine>/i)?.[1] ?? '';
  const names = [...spine.matchAll(/<itemref\b[^>]*idref=["']([^"']+)["'][^>]*>/gi)]
    .map((match) => manifest.get(match[1])).filter((name): name is string => !!name && entries.has(name));
  if (!names.length) throw new Error('This EPUB has no readable chapters.');

  const outline = await epubOutline(path, entries, manifest, names, opf, opfPath);
  // Return the spine immediately; chapter HTML and images are prepared on demand.
  const chapters = names.map((name) => ({ href: name, uri: chapterUri(path, name) }));
  return { chapters, outline };
}

export function ensureTextChapter(
  path: string,
  format: 'epub' | 'mobi',
  chapter: BookChapter,
): Promise<void> {
  const preparationKey = `${path}:${chapter.href}`;
  const pending = chapterPreparations.get(preparationKey);
  if (pending) return pending;

  const preparation = (async () => {
    if ((await FileSystem.getInfoAsync(chapter.uri)).exists) return;
    if (format !== 'epub') {
      throw new Error(`This ${format.toUpperCase()} chapter is not available: ${chapter.href}`);
    }

    const entries = await readZipIndex(path);
    await prepareEpubChapter(path, chapter.href, entries);
  })().finally(() => chapterPreparations.delete(preparationKey));

  chapterPreparations.set(preparationKey, preparation);
  return preparation;
}

function prepareRemainingChapters(
  path: string,
  format: 'epub' | 'mobi',
  chapters: BookChapter[],
): void {
  void (async () => {
    for (const chapter of chapters.slice(1)) {
      await ensureTextChapter(path, format, chapter);
      // Yield between chapters so foreground reading remains responsive.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  })().catch((error: unknown) => {
    console.warn('Could not prepare remaining book chapters.', error);
  });
}

async function writeEntry(path: string, entry: ZipEntry, destination: string): Promise<void> {
  const start = await entryOffset(path, entry);
  await FileSystem.writeAsStringAsync(destination, '', { encoding: FileSystem.EncodingType.Base64 });
  let firstWrite = true;
  let remainder = new Uint8Array(0);
  const append = async (bytes: Uint8Array) => {
    const joined = new Uint8Array(remainder.length + bytes.length);
    joined.set(remainder);
    joined.set(bytes, remainder.length);
    const completeLength = joined.length - joined.length % 3;
    if (completeLength) {
      await FileSystem.writeAsStringAsync(destination, toBase64(joined.subarray(0, completeLength)), {
        encoding: FileSystem.EncodingType.Base64,
        append: !firstWrite,
      });
      firstWrite = false;
    }
    remainder = joined.slice(completeLength);
  };
  try {
    if (entry.method === 0) {
      for (let offset = 0; offset < entry.size; offset += CHUNK_SIZE) {
        const length = Math.min(CHUNK_SIZE, entry.size - offset);
        await append(await readRange(path, start + offset, length));
      }
    } else if (entry.method === 8) {
      const inflater = new Inflate();
      let pending = Promise.resolve();
      inflater.ondata = (bytes) => {
        pending = pending.then(() => append(bytes));
      };
      for (let offset = 0; offset < entry.size; offset += CHUNK_SIZE) {
        const length = Math.min(CHUNK_SIZE, entry.size - offset);
        inflater.push(await readRange(path, start + offset, length), offset + length === entry.size);
        await pending;
      }
    } else {
      throw new Error('This EPUB cover uses unsupported compression.');
    }
    if (remainder.length) {
      await FileSystem.writeAsStringAsync(destination, toBase64(remainder), {
        encoding: FileSystem.EncodingType.Base64,
        append: !firstWrite,
      });
    }
  } catch (error) {
    await FileSystem.deleteAsync(destination, { idempotent: true });
    throw error;
  }
}

export async function readEpubCover(path: string, sourceUri: string): Promise<string | undefined> {
  const entries = await readZipIndex(path);
  const container = entries.get('META-INF/container.xml');
  if (!container) return undefined;
  const opfPath = (await readEntry(path, container)).match(/full-path=["']([^"']+)["']/i)?.[1];
  if (!opfPath || !entries.has(opfPath)) return undefined;
  const opf = await readEntry(path, entries.get(opfPath)!);
  const items = [...opf.matchAll(/<item\b[^>]*>/gi)];
  const item = items.find((match) =>
    /\bproperties=["'][^"']*\bcover-image\b/i.test(match[0]),
  ) ?? (() => {
    const id = opf.match(/<meta\b[^>]*name=["']cover["'][^>]*content=["']([^"']+)["']/i)?.[1]
      ?? opf.match(/<meta\b[^>]*content=["']([^"']+)["'][^>]*name=["']cover["']/i)?.[1];
    return id ? items.find((match) =>
      new RegExp(`\\bid=["']${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i').test(match[0]),
    ) : items.find((match) => /\bid=["'][^"']*cover[^"']*["']/i.test(match[0]));
  })();
  const href = item?.[0].match(/\bhref=["']([^"']+)["']/i)?.[1];
  if (!href) return undefined;
  const name = resolvePath(opfPath, href);
  const entry = entries.get(name);
  if (!entry) return undefined;
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? 'jpg';
  const destination = `${FileSystem.cacheDirectory}cover-${cacheKey(sourceUri)}.${extension}`;
  if (!(await FileSystem.getInfoAsync(destination)).exists) await writeEntry(path, entry, destination);
  return destination;
}

function readUint16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] * 0x1000000) + (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) + bytes[offset + 3]) >>> 0;
}

function decompressPalmDoc(input: Uint8Array): string {
  let text = '';
  for (let index = 0; index < input.length;) {
    const byte = input[index++];

    // PalmDOC combines literal bytes, short literal runs, and back-references.
    if (byte === 0) text += ' ';
    else if (byte <= 8) {
      for (let count = 0; count < byte && index < input.length; count++) {
        text += String.fromCharCode(input[index++]);
      }
    } else if (byte <= 0x7f) text += String.fromCharCode(byte);
    else if (byte >= 0xc0) text += ` ${String.fromCharCode(byte ^ 0x80)}`;
    else if (index < input.length) {
      const next = input[index++];
      const distance = ((byte & 3) << 8) + next;
      const length = ((byte >> 2) & 7) + 3;
      for (let count = 0; count < length; count++) text += text[text.length - distance] ?? '';
    }
  }
  return text;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function readMobi(path: string): Promise<TextBookContent> {
  const base64 = await FileSystem.readAsStringAsync(path, { encoding: FileSystem.EncodingType.Base64 });
  const bytes = fromBase64(base64);
  let header = -1;
  for (let index = 0; index < bytes.length - 4; index++) {
    if (bytes[index] === 0x4d && bytes[index + 1] === 0x4f &&
      bytes[index + 2] === 0x42 && bytes[index + 3] === 0x49) {
      header = index - 16;
      break;
    }
  }
  if (header < 0) throw new Error('This MOBI file has no readable MOBI header.');
  const compression = readUint16(bytes, header);
  const textLength = readUint32(bytes, header + 4);
  const recordCount = readUint16(bytes, header + 8);
  let text = '';

  // MOBI text is stored as sequential Palm database records after its header.
  for (let record = 1; record <= recordCount; record++) {
    const table = 78 + record * 8;
    if (table + 8 > bytes.length) break;
    const start = readUint32(bytes, table);
    const end = table + 16 <= bytes.length ? readUint32(bytes, table + 8) : bytes.length;
    const data = bytes.subarray(start, Math.min(end, bytes.length));
    text += compression === 2 ? decompressPalmDoc(data) : strFromU8(data);
  }
  const paragraphs = text.slice(0, textLength).split(/\r?\n\s*\r?\n|\r{2,}/).filter((value) => value.trim());
  const chapters: BookChapter[] = [];
  let batch = '';

  // Split plain-text MOBI files into smaller WebView documents.
  const saveBatch = async () => {
    if (!batch) return;
    const href = `mobi-${chapters.length}`;
    const body = batch.split(/\n\n/).map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('');
    chapters.push({ href, uri: await saveHtml(path + href, htmlPage(body, href)) });
    batch = '';
  };

  for (const paragraph of paragraphs) {
    if (batch.length + paragraph.length > CHAPTER_SIZE) await saveBatch();
    batch += `${paragraph}\n\n`;
  }
  await saveBatch();
  return { chapters, outline: [] };
}

export async function readTextBook(path: string, format: 'epub' | 'mobi'): Promise<TextBookContent> {
  if (lastRead?.path === path && lastRead.format === format) return lastRead.content;

  const info = await FileSystem.getInfoAsync(path);
  if (!info.exists) throw new Error('The cached book file no longer exists.');
  const fingerprint = `${info.size}:${info.modificationTime}`;
  const cacheUri = `${FileSystem.cacheDirectory}book-${cacheKey(path)}.json`;
  if ((await FileSystem.getInfoAsync(cacheUri)).exists) {
    try {
      const stored: unknown = JSON.parse(await FileSystem.readAsStringAsync(cacheUri));
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
        const cached = stored as { version?: unknown; format?: unknown; fingerprint?: unknown; content?: unknown };
        if (
          cached.version === CONTENT_CACHE_VERSION &&
          cached.format === format &&
          cached.fingerprint === fingerprint &&
          isTextBookContent(cached.content)
        ) {
          const content = cached.content;
          const chapterFiles = format === 'mobi'
            ? await Promise.all(content.chapters.map((chapter) => FileSystem.getInfoAsync(chapter.uri)))
            : [content.chapters[0]
              ? await FileSystem.getInfoAsync(content.chapters[0].uri)
              : { exists: false }];
          if (chapterFiles.length > 0 && chapterFiles.every((file) => file.exists)) {
            lastRead = { path, format, content };
            prepareRemainingChapters(path, format, content.chapters);
            return content;
          }
        }
      }
    } catch (error) {
      console.warn('Could not read processed book cache.', error);
    }
  }

  const content = format === 'epub' ? await readEpub(path) : await readMobi(path);
  if (content.chapters[0]) {
    await ensureTextChapter(path, format, content.chapters[0]);
  }
  lastRead = { path, format, content };
  try {
    await FileSystem.writeAsStringAsync(cacheUri, JSON.stringify({
      version: CONTENT_CACHE_VERSION,
      format,
      fingerprint,
      content,
    }));
  } catch (error) {
    console.warn('Could not cache processed book content.', error);
  }
  prepareRemainingChapters(path, format, content.chapters);
  return content;
}

export async function loadCachedChapterPages(
  path: string,
  layoutKey: string,
  chapterCount: number,
): Promise<number[] | null> {
  const uri = `${FileSystem.cacheDirectory}pages-${cacheKey(`${path}:${layoutKey}`)}.json`;
  if (!(await FileSystem.getInfoAsync(uri)).exists) return null;
  try {
    const parsed: unknown = JSON.parse(await FileSystem.readAsStringAsync(uri));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const cache = parsed as { version?: unknown; counts?: unknown };
      if (
        cache.version === PAGE_COUNT_CACHE_VERSION &&
        Array.isArray(cache.counts) &&
        cache.counts.length === chapterCount &&
        cache.counts.every((count) => typeof count === 'number' && Number.isInteger(count) && count >= 0)
      ) return cache.counts as number[];
    }
  } catch (error) {
    console.warn('Could not read cached chapter page counts.', error);
  }
  return null;
}

export async function saveCachedChapterPages(path: string, layoutKey: string, counts: number[]): Promise<void> {
  const uri = `${FileSystem.cacheDirectory}pages-${cacheKey(`${path}:${layoutKey}`)}.json`;
  await FileSystem.writeAsStringAsync(uri, JSON.stringify({
    version: PAGE_COUNT_CACHE_VERSION,
    counts,
  }));
}
