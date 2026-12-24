import * as FileSystem from 'expo-file-system/legacy';
import { DecodeUTF8, Inflate, strFromU8 } from 'fflate';
import type { OutlineItem } from './types';

// EPUB/HTML parsing lives here; each chapter is cached as a separate WebView document.
export type BookChapter = { href: string; uri: string };
export type TextBookContent = { chapters: BookChapter[]; outline: OutlineItem[] };

type ZipEntry = { name: string; flags: number; method: number; size: number; offset: number };

const CHUNK_SIZE = 64 * 1024;
const CHAPTER_SIZE = 40 * 1024;
const CONTENT_CACHE_VERSION = 3;
const PAGE_COUNT_CACHE_VERSION = 1;
let lastRead: { path: string; format: 'epub' | 'mobi'; content: TextBookContent } | undefined;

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
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
  <style>
  html,body{width:100%;height:100%;margin:0;overflow:hidden;background:#fffefa;color:#4e5149;font-family:serif}
  #clip{position:absolute;inset:24px;overflow:hidden}
  #reader{width:100%;height:100%;overflow:hidden;column-width:100vw;column-gap:0;column-fill:auto}
  section,p{break-inside:avoid}p{font-size:16px;line-height:1.5;margin:0 0 15px;overflow-wrap:anywhere}
  h1,h2,h3{color:#38473d;break-after:avoid}
  img,svg image{max-width:100%;max-height:100%;height:auto;object-fit:contain}
  </style><div id="clip"><div id="reader">${body}</div></div><script>
  var r=document.getElementById('reader'),quiet;
  function step(){return Math.max(1,r.clientWidth)}
  function layout(){r.style.columnWidth=step()+'px'}
  function pages(){return Math.max(1,Math.ceil(r.scrollWidth/step()))}
  function go(page,commit){var n=pages();page=Math.max(1,Math.min(n,Math.round(page)));
    r.scrollLeft=(page-1)*step();report(commit)}
  function report(commit){var page=Math.max(1,Math.round(r.scrollLeft/step())+1);
    window.ReactNativeWebView.postMessage(JSON.stringify({page:page,pages:pages(),commit:!!commit,href:${JSON.stringify(href)}}))}
  var x=0,y=0;
  r.addEventListener('touchstart',function(e){x=e.changedTouches[0].clientX;y=e.changedTouches[0].clientY},{passive:true});
  r.addEventListener('touchend',function(e){var dx=e.changedTouches[0].clientX-x,dy=e.changedTouches[0].clientY-y;
    if(Math.abs(dx)>=40&&Math.abs(dx)>Math.abs(dy)){
      var page=Math.round(r.scrollLeft/step())+(dx<0?2:0);
      if(page<1||page>pages())window.ReactNativeWebView.postMessage(JSON.stringify({edge:dx<0?1:-1,page:Math.max(1,Math.min(pages(),Math.round(r.scrollLeft/step())+1)),pages:pages(),href:${JSON.stringify(href)}}));
      else go(page,true);
      return;
    }
    if(Math.abs(dy)>=40||e.target.closest('a,button'))return;
    var x=e.changedTouches[0].clientX/window.innerWidth;
    window.ReactNativeWebView.postMessage(JSON.stringify(x<0.4?{turn:-1,href:${JSON.stringify(href)}}:
      x>0.6?{turn:1,href:${JSON.stringify(href)}}:{toggle:true,href:${JSON.stringify(href)}}))
  },{passive:true});
  r.addEventListener('scroll',function(){clearTimeout(quiet);quiet=setTimeout(function(){go(Math.round(r.scrollLeft/step())+1,true)},120)});
  window.addEventListener('resize',function(){var page=Math.round(r.scrollLeft/step())+1;layout();go(page,false)});
  function goHref(raw){var hash=raw.indexOf('#'),file=hash<0?raw:raw.slice(0,hash),id=hash<0?'':decodeURIComponent(raw.slice(hash+1));
    if(file&&file!==${JSON.stringify(href)}){window.ReactNativeWebView.postMessage(JSON.stringify({navigate:raw,href:${JSON.stringify(href)}}));return}
    if(!id){go(1,true);return}
    var target=document.getElementById(id);if(!target){go(1,true);return}
    var left=document.getElementById('clip').getBoundingClientRect().left;
    var page=Math.floor((target.getBoundingClientRect().left-left+r.scrollLeft)/step())+1;go(page,true)}
  document.addEventListener('click',function(e){var a=e.target.closest('[data-link]');if(!a)return;e.preventDefault();goHref(a.dataset.link)});
  layout();window.PageReader={go:go,goHref:goHref};
  function ready(){layout();window.ReactNativeWebView.postMessage(JSON.stringify({ready:true,pages:pages(),href:${JSON.stringify(href)}}))}
  if(document.readyState==='complete')setTimeout(ready,50);
  else window.addEventListener('load',function(){setTimeout(ready,50)},{once:true});
  </script>`;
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
  const chapters: BookChapter[] = [];
  // Keep each WebView to one chapter; large books never become one huge HTML string.
  for (const [index, name] of names.entries()) {
    const source = await readEntry(path, entries.get(name)!);
    const body = source.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? source;
    if (!outline.length) {
      for (const heading of body.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)) {
        outline.push({ title: stripTags(heading[1]), href: name, page: index + 1, level: 0 });
      }
    }
    const withAssets = await rewriteEpubAssets(body, name, path, entries);
    const content = withAssets.replace(/<a\b([^>]*)href=["']([^"']+)["']/gi, (_all, attrs: string, raw: string) => {
      if (/^(https?:|mailto:|data:)/i.test(raw)) return `<a${attrs}href="${raw}"`;
      const [file, fragment] = raw.split('#');
      const target = file ? resolvePath(name, file) : name;
      return `<a${attrs}href="#" data-link="${target}${fragment ? `#${fragment}` : ''}"`;
    });
    chapters.push({ href: name, uri: await saveHtml(path + name, htmlPage(content, name)) });
  }
  return { chapters, outline };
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
    if (byte === 0) text += ' ';
    else if (byte <= 8) {
      for (let count = 0; count < byte && index < input.length; count++) text += String.fromCharCode(input[index++]);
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
  const saveBatch = async () => {
    if (!batch) return;
    const href = `mobi-${chapters.length}`;
    const body = batch.split(/\n\n/).map((paragraph) =>
      `<p>${paragraph.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`,
    ).join('');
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
          const chapterFiles = await Promise.all(content.chapters.map((chapter) =>
            FileSystem.getInfoAsync(chapter.uri),
          ));
          if (chapterFiles.every((file) => file.exists)) {
            lastRead = { path, format, content };
            return content;
          }
        }
      }
    } catch (error) {
      console.warn('Could not read processed book cache.', error);
    }
  }

  const content = format === 'epub' ? await readEpub(path) : await readMobi(path);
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
