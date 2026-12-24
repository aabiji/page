export type Book = {
  uri: string;
  title: string;
  format: 'epub' | 'mobi' | 'pdf';
};

export type Screen =
  | { name: 'setup' }
  | { name: 'library' }
  | { name: 'settings' }
  | { name: 'reader'; book: Book }
  | { name: 'outline'; book: Book }
  | { name: 'readerSettings'; book: Book };

export const READER_PAGE_COUNT = 240;
