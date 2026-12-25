import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { cacheKey, readEpubCover } from './bookContent';
import type { Book } from './types';

const FOLDERS_KEY = 'page.booksFolders';
const LEGACY_FOLDER_KEY = 'page.booksFolder';
const PROGRESS_KEY = 'page.readingProgress';
const LOCATION_KEY = 'page.readingLocations';
const SUPPORTED_EXTENSIONS = new Set(['epub', 'mobi', 'pdf']);
const booksByFolder = new Map<string, Book[]>();
const coverLoads = new Map<string, Promise<string | undefined>>();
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

export async function listBooks(folderUris: string[]): Promise<Book[]> {
  const foldersKey = JSON.stringify(folderUris);
  const booksByUri = new Map<string, Book>();
  for (const folderUri of folderUris) {
    const books = await listFolderBooks(folderUri);
    for (const book of books) booksByUri.set(book.uri, book);
  }
  const books = [...booksByUri.values()].sort((a, b) => a.title.localeCompare(b.title));
  booksByFolder.set(foldersKey, books);
  return books.map((book) => ({ ...book }));
}

async function listFolderBooks(folderUri: string): Promise<Book[]> {
  const entries = await FileSystem.StorageAccessFramework.readDirectoryAsync(folderUri);
  const previousBooks = new Map((booksByFolder.get(folderUri) ?? []).map((book) => [book.uri, book]));
  const books = entries
    .map((uri) => {
      const decoded = decodeURIComponent(uri.split('/').pop() ?? uri);
      const filename = (decoded.split(':').pop() ?? decoded).split('/').pop() ?? decoded;
      const extension = filename.split('.').pop()?.toLowerCase();
      if (!extension || !SUPPORTED_EXTENSIONS.has(extension)) return null;
      return {
        ...previousBooks.get(uri),
        uri,
        title: filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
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
  if (book.cover || book.format !== 'epub') return book.cover;
  const pending = coverLoads.get(book.uri);
  if (pending) return pending;

  const load = async (): Promise<string | undefined> => {
    try {
      const copyPath = await copyBookToCache(book);
      const cachePath = await readEpubCover(copyPath, book.uri);
      if (!cachePath) return undefined;
      for (const books of booksByFolder.values()) {
        const cachedBook = books.find((item) => item.uri === book.uri);
        if (cachedBook) cachedBook.cover = cachePath;
      }
      return cachePath;
    } catch (error) {
      console.warn('Could not read EPUB cover.', book.title, error);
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

export async function loadProgress(): Promise<Record<string, number>> {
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

export async function saveBookProgress(uri: string, page: number): Promise<void> {
  const progress = await loadProgress();
  progress[uri] = page;
  await AsyncStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
}

export async function loadBookLocation(uri: string): Promise<{ href: string; page: number } | null> {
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
