import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import type { Book } from './types';

const FOLDER_KEY = 'page.booksFolder';
const PROGRESS_KEY = 'page.readingProgress';
const SUPPORTED_EXTENSIONS = new Set(['epub', 'mobi', 'pdf']);

export async function loadBooksFolder(): Promise<string | null> {
  return AsyncStorage.getItem(FOLDER_KEY);
}

export async function saveBooksFolder(uri: string): Promise<void> {
  await AsyncStorage.setItem(FOLDER_KEY, uri);
}

export async function listBooks(folderUri: string): Promise<Book[]> {
  const entries = await FileSystem.StorageAccessFramework.readDirectoryAsync(folderUri);
  return entries
    .map((uri) => {
      const decoded = decodeURIComponent(uri.split('/').pop() ?? uri);
      const filename = (decoded.split(':').pop() ?? decoded).split('/').pop() ?? decoded;
      const extension = filename.split('.').pop()?.toLowerCase();
      if (!extension || !SUPPORTED_EXTENSIONS.has(extension)) return null;
      return {
        uri,
        title: filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
        format: extension as Book['format'],
      };
    })
    .filter((book): book is Book => book !== null)
    .sort((a, b) => a.title.localeCompare(b.title));
}

export async function deleteBook(book: Book): Promise<void> {
  await FileSystem.StorageAccessFramework.deleteAsync(book.uri);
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

export function folderLabel(uri: string): string {
  const decoded = decodeURIComponent(uri.split('/').pop() ?? uri);
  return decoded.split(':').pop()?.replace(/\/$/, '') || 'Selected folder';
}
