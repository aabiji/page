export type Book = {
  uri: string;
  title: string;
  format: 'epub' | 'mobi' | 'pdf';
  cover?: string;
};

export type Screen =
  | { name: 'setup' }
  | { name: 'library' }
  | { name: 'settings' }
  | { name: 'reader'; book: Book }
  | { name: 'outline'; book: Book; outline: OutlineItem[] }
  | { name: 'readerSettings'; book: Book };

export type OutlineItem = {
  title: string;
  href?: string;
  page: number;
  level: number;
};

export const READER_PAGE_COUNT = 240;
