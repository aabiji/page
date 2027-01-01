import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { cacheKey, readEpubCover, readEpubMetadata, type EpubMetadata } from './bookContent';
import type { Book } from './types';

const FOLDERS_KEY = 'page.booksFolders';
const LEGACY_FOLDER_KEY = 'page.booksFolder';
const PROGRESS_KEY = 'page.readingProgress';
const PROGRESS_PERCENT_KEY = 'page.readingProgressPercent';
const LOCATION_KEY = 'page.readingLocations';
const LAST_OPENED_KEY = 'page.lastOpenedBooks';
const PAGE_COUNTS_KEY = 'page.chapterPageCounts';
const PDF_PAGE_COUNT_KEY = 'page.pdfPageCounts';
const SUPPORTED_EXTENSIONS = new Set(['epub', 'mobi', 'pdf']);
const booksByFolder = new Map<string, Book[]>();
const coverLoads = new Map<string, Promise<string | undefined>>();
const coverPaths = new Map<string, string>();
const bookWriteQueues = new Map<string, Promise<void>>();
const bookMetadata = new Map<string, EpubMetadata>();
const metadataLoads = new Map<string, Promise<EpubMetadata>>();
let lastOpenedBooks: Record<string, number> | null = null;
let refreshedCopyId = 0;
export async function loadBooksFolders(): Promise<string[]> {
  const storedFolders = await AsyncStorage.getItem(FOLDERS_KEY);
  if (storedFolders) {
    try {
      const parsed: unknown = JSON.parse(storedFolders);
      if (Array.isArray(parsed)) {
        return [...new Set(parsed.filter((uri): uri is string => typeof uri === 'string' && uri.length > 0))];
      }
    } catch (error) {
      console.warn('Could not read saved books folders.', error);
    }
  }
  const legacyFolder = await AsyncStorage.getItem(LEGACY_FOLDER_KEY);
  if (!legacyFolder) return [];
  await saveBooksFolders([legacyFolder]);
  return [legacyFolder];
}

export async function saveBooksFolders(uris: string[]): Promise<void> {
  await AsyncStorage.setItem(FOLDERS_KEY, JSON.stringify([...new Set(uris)]));
}

export async function markBookOpened(uri: string): Promise<void> {
  return queueBookWrite(uri, async () => {
    const openedAt = await loadLastOpenedBooks();
    openedAt[uri] = Date.now();
    await AsyncStorage.setItem(LAST_OPENED_KEY, JSON.stringify(openedAt));
    for (const books of booksByFolder.values()) {
      const book = books.find((item) => item.uri === uri);
      if (book) book.lastOpened = openedAt[uri];
      books.sort(compareBooks);
    }
  });
}

async function loadLastOpenedBooks(): Promise<Record<string, number>> {
  if (lastOpenedBooks) return lastOpenedBooks;
  const stored = await AsyncStorage.getItem(LAST_OPENED_KEY);
  if (!stored) return (lastOpenedBooks = {});
  try {
    const parsed: unknown = JSON.parse(stored);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const openedAt: Record<string, number> = {};
      for (const [uri, value] of Object.entries(parsed)) {
        if (typeof value === 'number' && Number.isFinite(value)) openedAt[uri] = value;
      }
      return (lastOpenedBooks = openedAt);
    }
  } catch (error) {
    console.warn('Could not read recent books.', error);
  }
  return (lastOpenedBooks = {});
}

function compareBooks(a: Book, b: Book): number {
  return (b.lastOpened ?? 0) - (a.lastOpened ?? 0) || a.title.localeCompare(b.title);
}

export async function listBooks(folderUris: string[]): Promise<Book[]> {
  const foldersKey = JSON.stringify(folderUris);
  const openedAt = await loadLastOpenedBooks();
  const booksByUri = new Map<string, Book>();
  for (const folderUri of folderUris) {
    const books = await listFolderBooks(folderUri);
    for (const book of books) booksByUri.set(book.uri, book);
  }
  const books = [...booksByUri.values()]
    .map((book) => ({ ...book, lastOpened: openedAt[book.uri] ?? 0 }))
    .sort(compareBooks);
  booksByFolder.set(foldersKey, books);
  return books.map((book) => ({ ...book }));
}

async function listFolderBooks(folderUri: string): Promise<Book[]> {
  const entries = await FileSystem.StorageAccessFramework.readDirectoryAsync(folderUri);
  const previousBooks = new Map((booksByFolder.get(folderUri) ?? []).map((book) => [book.uri, book]));
  const books = entries
    .map((uri): Book | null => {
      const decoded = decodeURIComponent(uri.split('/').pop() ?? uri);
      const filename = (decoded.split(':').pop() ?? decoded).split('/').pop() ?? decoded;
      const extension = filename.split('.').pop()?.toLowerCase();
      if (!extension || !SUPPORTED_EXTENSIONS.has(extension)) return null;
      return {
        ...previousBooks.get(uri),
        uri,
        title: bookMetadata.get(uri)?.title ?? filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
        ...(bookMetadata.get(uri)?.author ? { author: bookMetadata.get(uri)?.author } : {}),
        format: extension as Book['format'],
      };
    })
    .filter((book): book is Book => book !== null)
    .sort((a, b) => a.title.localeCompare(b.title));
  booksByFolder.set(folderUri, books);
  return books.map((book) => ({ ...book }));
}

export function getCachedBooks(folderUris: string[]): Book[] | null {
  const books = booksByFolder.get(JSON.stringify(folderUris));
  return books ? books.map((book) => ({ ...book })) : null;
}

export async function loadBookCover(book: Book): Promise<string | undefined> {
  if (book.format === 'mobi') return undefined;
  if (book.cover && (await FileSystem.getInfoAsync(book.cover)).exists) return book.cover;
  const cachedPath = coverPaths.get(book.uri);
  if (cachedPath && (await FileSystem.getInfoAsync(cachedPath)).exists) return cachedPath;
  const pending = coverLoads.get(book.uri);
  if (pending) return pending;

  const load = async (): Promise<string | undefined> => {
    try {
      let cachePath: string | undefined;
      if (book.format === 'pdf') {
        const destination = `${FileSystem.cacheDirectory}pdf-cover-${cacheKey(book.uri)}.jpg`;
        if ((await FileSystem.getInfoAsync(destination)).exists) {
          cachePath = destination;
        } else {
          const localPdf = await copyBookToCache(book);
          const { default: PdfThumbnail } = await import('react-native-pdf-thumbnail');
          const thumbnail = await PdfThumbnail.generate(localPdf, 0, { maxWidth: 320, maxHeight: 480 });
          try {
            await FileSystem.copyAsync({ from: thumbnail.uri, to: destination });
            cachePath = destination;
          } finally {
            await FileSystem.deleteAsync(thumbnail.uri, { idempotent: true });
          }
        }
      } else {
        const copyPath = await copyBookToCache(book);
        cachePath = await readEpubCover(copyPath, book.uri);
      }
      if (!cachePath) return undefined;
      coverPaths.set(book.uri, cachePath);
      for (const books of booksByFolder.values()) {
        const cachedBook = books.find((item) => item.uri === book.uri);
        if (cachedBook) cachedBook.cover = cachePath;
      }
      return cachePath;
    } catch (error) {
      console.warn('Could not prepare book cover.', book.title, error);
      return undefined;
    }
  };

  const promise = load().finally(() => coverLoads.delete(book.uri));
  coverLoads.set(book.uri, promise);
  return promise;
}

export async function deleteBook(book: Book): Promise<void> {
  await FileSystem.StorageAccessFramework.deleteAsync(book.uri);
  for (const [folderUri, books] of booksByFolder) {
    booksByFolder.set(folderUri, books.filter((item) => item.uri !== book.uri));
  }
}

export async function loadProgress(uri?: string): Promise<Record<string, number>> {
  if (uri) await bookWriteQueues.get(uri)?.catch(() => undefined);
  const stored = await AsyncStorage.getItem(PROGRESS_KEY);
  if (!stored) return {};
  try {
    const parsed: unknown = JSON.parse(stored);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const progress: Record<string, number> = {};
      for (const [uri, value] of Object.entries(parsed)) {
        if (typeof value === 'number' && Number.isFinite(value)) progress[uri] = value;
      }
      return progress;
    }
  } catch (error) {
    console.warn('Could not read saved reading progress.', error);
  }
  return {};
}

export async function loadReadingProgressPercent(): Promise<Record<string, number>> {
  const stored = await AsyncStorage.getItem(PROGRESS_PERCENT_KEY);
  if (!stored) return {};
  try {
    const parsed: unknown = JSON.parse(stored);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const progress: Record<string, number> = {};
      for (const [uri, value] of Object.entries(parsed)) {
        if (typeof value === 'number' && Number.isFinite(value)) {
          progress[uri] = Math.max(0, Math.min(1, value));
        }
      }
      return progress;
    }
  } catch (error) {
    console.warn('Could not read saved reading percentages.', error);
  }
  return {};
}

export async function saveBookProgressPercent(uri: string, progressPercent: number): Promise<void> {
  if (!Number.isFinite(progressPercent)) throw new Error('Reading progress must be a finite number.');
  return queueBookWrite(uri, async () => {
    const progress = await loadReadingProgressPercent();
    progress[uri] = Math.max(0, Math.min(1, progressPercent));
    await AsyncStorage.setItem(PROGRESS_PERCENT_KEY, JSON.stringify(progress));
  });
}

export async function saveBookProgress(uri: string, page: number): Promise<void> {
  return queueBookWrite(uri, async () => {
    const progress = await loadProgress();
    progress[uri] = page;
    await AsyncStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  });
}

export async function loadBookMetadata(book: Book): Promise<EpubMetadata> {
  if (book.format !== 'epub') return {};
  const cachedMetadata = bookMetadata.get(book.uri);
  if (cachedMetadata) return cachedMetadata;
  const pending = metadataLoads.get(book.uri);
  if (pending) return pending;
  const load = (async () => {
    const path = await copyBookToCache(book);
    const metadata = await readEpubMetadata(path);
    bookMetadata.set(book.uri, metadata);
    for (const books of booksByFolder.values()) {
      const cachedBook = books.find((item) => item.uri === book.uri);
      if (cachedBook) Object.assign(cachedBook, metadata);
    }
    return metadata;
  })().finally(() => metadataLoads.delete(book.uri));
  metadataLoads.set(book.uri, load);
  return load;
}

export async function loadBookLocation(uri: string): Promise<{ href: string; page: number } | null> {
  await bookWriteQueues.get(uri)?.catch(() => undefined);
  const stored = await AsyncStorage.getItem(LOCATION_KEY);
  if (!stored) return null;
  try {
    const locations: unknown = JSON.parse(stored);
    if (locations && typeof locations === 'object' && !Array.isArray(locations)) {
      const location = (locations as Record<string, unknown>)[uri];
      if (location && typeof location === 'object') {
        const value = location as Record<string, unknown>;
        if (typeof value.href === 'string' && typeof value.page === 'number') {
          return { href: value.href, page: value.page };
        }
      }
    }
  } catch (error) {
    console.warn('Could not read saved reading location.', error);
  }
  return null;
}

export async function saveBookLocation(uri: string, href: string, page: number): Promise<void> {
  return queueBookWrite(uri, async () => {
    const stored = await AsyncStorage.getItem(LOCATION_KEY);
    let locations: Record<string, { href: string; page: number }> = {};
    if (stored) {
      try {
        const parsed: unknown = JSON.parse(stored);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          locations = parsed as Record<string, { href: string; page: number }>;
        }
      } catch (error) {
        console.warn('Could not update saved reading locations.', error);
      }
    }
    locations[uri] = { href, page };
    await AsyncStorage.setItem(LOCATION_KEY, JSON.stringify(locations));
  });
}

export async function loadChapterPageCounts(
  uri: string,
  layoutKey: string,
  chapterCount: number,
): Promise<number[]> {
  await bookWriteQueues.get(uri)?.catch(() => undefined);
  const stored = await AsyncStorage.getItem(`${PAGE_COUNTS_KEY}:${cacheKey(uri)}:${cacheKey(layoutKey)}`);
  if (!stored) return Array(chapterCount).fill(0);
  try {
    const parsed: unknown = JSON.parse(stored);
    if (Array.isArray(parsed)) {
      return Array.from({ length: chapterCount }, (_, index) => {
        const count = parsed[index];
        return typeof count === 'number' && Number.isInteger(count) && count > 0 ? count : 0;
      });
    }
  } catch (error) {
    console.warn('Could not read saved chapter page counts.', error);
  }
  return Array(chapterCount).fill(0);
}

export async function saveChapterPageCount(
  uri: string,
  layoutKey: string,
  chapterIndex: number,
  pageCount: number,
): Promise<void> {
  const key = `${PAGE_COUNTS_KEY}:${cacheKey(uri)}:${cacheKey(layoutKey)}`;
  return queueBookWrite(uri, async () => {
    const stored = await AsyncStorage.getItem(key);
    let counts: unknown[] = [];
    if (stored) {
      try {
        const parsed: unknown = JSON.parse(stored);
        if (Array.isArray(parsed)) counts = parsed;
      } catch (error) {
        console.warn('Could not update saved chapter page counts.', error);
      }
    }
    counts[chapterIndex] = pageCount;
    await AsyncStorage.setItem(key, JSON.stringify(counts));
  });
}

export async function loadPdfPageCount(uri: string): Promise<number | null> {
  await bookWriteQueues.get(uri)?.catch(() => undefined);
  const stored = await AsyncStorage.getItem(`${PDF_PAGE_COUNT_KEY}:${cacheKey(uri)}`);
  if (!stored) return null;
  const count = Number(stored);
  return Number.isInteger(count) && count > 0 ? count : null;
}

export async function savePdfPageCount(uri: string, pageCount: number): Promise<void> {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new Error('PDF page count must be a positive integer.');
  }
  return queueBookWrite(uri, async () => {
    await AsyncStorage.setItem(`${PDF_PAGE_COUNT_KEY}:${cacheKey(uri)}`, String(pageCount));
  });
}

function queueBookWrite(uri: string, write: () => Promise<void>): Promise<void> {
  const previousWrite = bookWriteQueues.get(uri) ?? Promise.resolve();
  const nextWrite = previousWrite
    .catch(() => undefined)
    .then(write)
    .finally(() => {
      if (bookWriteQueues.get(uri) === nextWrite) bookWriteQueues.delete(uri);
    });
  bookWriteQueues.set(uri, nextWrite);
  return nextWrite;
}

export async function copyBookToCache(book: Book, refresh = false): Promise<string> {
  const refreshSuffix = refresh ? `-${Date.now()}-${++refreshedCopyId}` : '';
  const safeName = `${book.format}-${cacheKey(book.uri)}${refreshSuffix}.${book.format}`;
  const destination = `${FileSystem.cacheDirectory ?? ''}${safeName}`;
  const cachedFile = await FileSystem.getInfoAsync(destination);
  if (refresh || !cachedFile.exists) {
    await FileSystem.copyAsync({ from: book.uri, to: destination });
  }
  return destination;
}

export function folderLabel(uri: string): string {
  const decoded = decodeURIComponent(uri.split('/').pop() ?? uri);
  return decoded.split(':').pop()?.replace(/\/$/, '') || 'Selected folder';
}
