import Slider from '@react-native-community/slider';
import { useKeepAwake } from 'expo-keep-awake';
import { NavigationBar } from 'expo-navigation-bar';
import { ArrowLeft, List, Settings } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  ActivityIndicator,
  Alert,
  NativeSyntheticEvent,
  NativeTouchEvent,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  PdfView,
  type PdfOutlineItem,
  type PdfPageChangeEvent,
  type PdfViewport,
  type PdfViewportChangeEvent,
  type PdfViewRef,
} from 'react-native-better-pdf';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../appTheme';
import { APP_FONT } from '../appTypography';
import {
  ensureTextChapter,
  readTextBook,
  type BookChapter,
} from '../bookContent';
import {
  copyBookToCache,
  loadChapterPageCounts,
  saveBookProgressPercent,
  saveBookLocation,
  saveChapterPageCount,
  saveBookProgress,
} from '../storage';
import {
  DEFAULT_READER_PREFERENCES,
  READER_FONT_FAMILIES,
  loadReaderPreferences,
  readerThemeFor,
  type ReaderPreferences,
} from '../readerPreferences';
import type { Book, OutlineItem } from '../types';

function settingsScript(settings: {
  fontSize: number | null;
  brightness: number;
  fontFamily: string;
  fontFamilyId: string;
  lineSpacing: number | null;
  colors: { background: string; text: string; heading: string };
}): string {
  return `(() => {
    const settings = ${JSON.stringify(settings)};
    const apply = () => {
      const root = document.documentElement;
      if (!root) return;
      root.style.setProperty('--page-background', settings.colors.background);
      root.style.setProperty('--page-text', settings.colors.text);
      root.style.setProperty('--heading-text', settings.colors.heading);
      root.style.setProperty('--reader-dim', String(1 - settings.brightness));
      if (window.PageReader) window.PageReader.setSettings(settings);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', apply, { once: true });
    } else {
      apply();
    }
  })();true;`;
}

function bookPageNumber(counts: number[], index: number, localPage: number): number {
  return counts.slice(0, index).reduce((total, count) => total + Math.max(count, 1), 0) + localPage;
}

function estimatedChapterPageCount(chapter: BookChapter): number {
  return Math.max(1, Math.ceil(chapter.weight / 1800));
}

function resolvedChapterPageCounts(chapters: BookChapter[], measuredCounts: number[]): number[] {
  return chapters.map((chapter, index) => measuredCounts[index] || estimatedChapterPageCount(chapter));
}

function bookProgressAtPage(chapters: BookChapter[], counts: number[], index: number, page: number): number {
  const pageCounts = resolvedChapterPageCounts(chapters, counts);
  const totalPages = pageCounts.reduce((total, count) => total + count, 0);
  if (!totalPages) return 0;
  return (bookPageNumber(pageCounts, index, page) - 1) / Math.max(1, totalPages - 1);
}

function flattenPdfOutline(items: PdfOutlineItem[], level = 0): OutlineItem[] {
  return items.flatMap((item) => [
    {
      title: item.title,
      page: item.page === undefined ? 0 : item.page + 1,
      level,
    },
    ...flattenPdfOutline(item.children, level + 1),
  ]);
}

// The reader owns page controls; text chapters render in a paginated WebView.
type Props = {
  book: Book;
  initialPage: number;
  initialPdfViewport?: PdfViewport;
  initialHref?: string;
  navigationRequest: number;
  preferencesRevision: number;
  active: boolean;
  onBack: () => void;
  onOutline: (outline: OutlineItem[]) => void;
  onSettings: () => void;
  onPageChange: (page: number) => void;
  onLocationChange: (href: string) => void;
  onSystemBarsVisibilityChange: (visible: boolean) => void;
};

export function ReaderScreen({
  book, initialPage, initialPdfViewport, initialHref, navigationRequest, preferencesRevision, active,
  onBack, onOutline, onSettings, onPageChange, onLocationChange,
  onSystemBarsVisibilityChange,
}: Props) {
  useKeepAwake();
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const webViewRef = useRef<WebView>(null);
  const pdfRef = useRef<PdfViewRef>(null);
  const openingPage = useRef(initialPage).current;
  const chapterNeedsReveal = useRef(true);
  const pageOpacity = useRef(new Animated.Value(0)).current;
  // Refs keep bridge events synchronous without waiting for React state to commit.
  const chapterPages = useRef<number[]>([]);
  const progressSave = useRef<Promise<void>>(Promise.resolve());
  const pdfLoadedRef = useRef(false);
  const pdfPageCountRef = useRef(1);
  const chapterIndexRef = useRef(0);
  const transitionRef = useRef(false);
  const pendingPage = useRef<number | null>(null);
  const pendingHref = useRef<string | null>(null);
  const locationHref = useRef(initialHref ?? '');
  const previousNavigationRequest = useRef(navigationRequest);
  const pageRef = useRef(openingPage);
  const pdfViewportRef = useRef<PdfViewport | null>(initialPdfViewport ?? null);
  const [page, setPage] = useState(openingPage);
  const [pageCount, setPageCount] = useState(1);
  const [cachedBookPath, setCachedBookPath] = useState<string | null>(null);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [readyChapterHrefs, setReadyChapterHrefs] = useState<Set<string>>(new Set());
  const [chapterPageCountsRevision, setChapterPageCountsRevision] = useState(0);
  const [chapterError, setChapterError] = useState<string | null>(null);
  const [chapterPositioning, setChapterPositioning] = useState(true);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfPageCount, setPdfPageCount] = useState(1);
  const [progressSliderValue, setProgressSliderValue] = useState<number | null>(null);
  const readerTouchStart = useRef<{ x: number; y: number; time: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [preferences, setPreferences] = useState<ReaderPreferences | null>(null);
  const topHeight = 59 + insets.top;
  const bottomHeight = 72 + insets.bottom;
  const fontSize = preferences?.fontSize ?? DEFAULT_READER_PREFERENCES.fontSize;
  const readerTheme = readerThemeFor(preferences?.theme ?? DEFAULT_READER_PREFERENCES.theme);
  const readerSettings = {
    fontSize,
    brightness: preferences?.brightness ?? DEFAULT_READER_PREFERENCES.brightness,
    fontFamily: READER_FONT_FAMILIES.find((family) => family.id === (preferences?.fontFamily ?? 'publisher'))?.css ?? '',
    fontFamilyId: preferences?.fontFamily ?? 'publisher',
    lineSpacing: preferences?.lineSpacing ?? null,
    colors: { background: readerTheme.background, text: readerTheme.text, heading: readerTheme.heading },
  };
  const pageLayoutKey = JSON.stringify([
    readerSettings.fontSize,
    readerSettings.fontFamilyId,
    readerSettings.lineSpacing,
    windowWidth,
    windowHeight,
  ]);
  const previousPageLayoutKey = useRef(pageLayoutKey);
  const initialSettingsScript = settingsScript(readerSettings);
  const pdfSource = useMemo(
    () => cachedBookPath ? { filePath: cachedBookPath } : null,
    [cachedBookPath],
  );

  const onReaderTouchStart = useCallback((event: NativeSyntheticEvent<NativeTouchEvent>) => {
    const { pageX, pageY, touches } = event.nativeEvent;
    readerTouchStart.current = touches.length === 1
      ? { x: pageX, y: pageY, time: Date.now() }
      : null;
  }, []);

  const onReaderTouchEnd = useCallback((event: NativeSyntheticEvent<NativeTouchEvent>) => {
    const start = readerTouchStart.current;
    readerTouchStart.current = null;
    if (!start || event.nativeEvent.touches.length > 0 || Date.now() - start.time > 700) return;
    const { pageX, pageY } = event.nativeEvent;
    if (Math.abs(pageX - start.x) > 36 || Math.abs(pageY - start.y) > 36) return;

    const contentTop = controlsVisible ? topHeight : 0;
    const contentBottom = controlsVisible ? windowHeight - bottomHeight : windowHeight;
    if (
      pageX >= windowWidth * 0.15 &&
      pageX <= windowWidth * 0.85 &&
      pageY >= contentTop + (contentBottom - contentTop) * 0.15 &&
      pageY <= contentBottom - (contentBottom - contentTop) * 0.15
    ) {
      setControlsVisible((visible) => !visible);
    }
  }, [bottomHeight, controlsVisible, topHeight, windowHeight, windowWidth]);

  useEffect(() => {
    if (previousPageLayoutKey.current === pageLayoutKey) return;
    previousPageLayoutKey.current = pageLayoutKey;
    if (chapters.length) {
      chapterPages.current = Array(chapters.length).fill(0);
      setPageCount(1);
      void loadChapterPageCounts(book.uri, pageLayoutKey, chapters.length).then((counts) => {
        if (previousPageLayoutKey.current !== pageLayoutKey) return;
        chapterPages.current = counts;
        setChapterPageCountsRevision((revision) => revision + 1);
      }).catch((error: unknown) => {
        console.warn('Could not load chapter page counts.', error);
      });
    }
  }, [book.uri, chapters.length, pageLayoutKey]);

  useEffect(() => {
    onSystemBarsVisibilityChange(active ? controlsVisible : true);
  }, [active, controlsVisible, onSystemBarsVisibilityChange]);

  useEffect(() => () => onSystemBarsVisibilityChange(true), [onSystemBarsVisibilityChange]);

  const recordChapterPages = useCallback((index: number, count: number) => {
    if (!Number.isInteger(count) || count < 1 || chapterPages.current[index] === count) return;
    chapterPages.current[index] = count;
    setChapterPageCountsRevision((revision) => revision + 1);
    void saveChapterPageCount(book.uri, pageLayoutKey, index, count).catch((error: unknown) => {
      console.warn('Could not save chapter page count.', error);
    });
  }, [book.uri, pageLayoutKey]);

  const persistPage = useCallback(async (value: number, href?: string, index = chapterIndexRef.current) => {
    const save = progressSave.current
      .catch(() => undefined)
      .then(async () => {
        const counts = chapterPages.current;
        const savedPage = counts[index] > 0
          ? Math.max(1, Math.min(Math.round(value), counts[index]))
          : Math.max(1, Math.round(value));
        const saves: Promise<void>[] = [
          saveBookProgressPercent(book.uri, bookProgressAtPage(chapters, counts, index, savedPage)),
        ];
        if (counts.slice(0, index).every((count) => count > 0)) {
          saves.push(saveBookProgress(book.uri, bookPageNumber(counts, index, savedPage)));
        }
        if (href) saves.push(saveBookLocation(book.uri, href, savedPage));
        await Promise.all(saves);
      });
    progressSave.current = save;
    try {
      await save;
    } catch (error) {
      console.warn('Could not save reading progress.', error);
      Alert.alert('Progress not saved', 'Page could not save your latest reading position.');
    }
  }, [book.uri, chapters]);

  const persistPdfPosition = useCallback((viewport: PdfViewport) => {
    const pageNumber = Math.max(1, Math.min(pdfPageCountRef.current, pageRef.current));
    const savedViewport = { ...viewport, page: pageNumber - 1 };
    pdfViewportRef.current = savedViewport;
    void saveBookLocation(book.uri, '', pageNumber, savedViewport).catch((error: unknown) => {
      console.warn('Could not save PDF reading position.', error);
      Alert.alert('Progress not saved', 'Page could not save your latest reading position.');
    });
  }, [book.uri]);

  const updatePdfPageCount = useCallback((value: number) => {
    const count = Math.round(value);
    if (!Number.isFinite(count) || count < 1) {
      console.warn('PDF viewer reported an invalid page count.', value);
      return;
    }
    pdfPageCountRef.current = count;
    setPdfPageCount(count);
  }, []);

  const onPdfPageChange = useCallback(({ page: pdfPage, pageCount: count }: PdfPageChangeEvent) => {
    updatePdfPageCount(count);
    const currentPage = Math.max(1, Math.min(count, pdfPage + 1));
    pageRef.current = currentPage;
    setPage(currentPage);
    onPageChange(currentPage);
    if (pdfViewportRef.current) {
      persistPdfPosition({ ...pdfViewportRef.current, page: pdfPage });
    }
    const pageProgress = count > 1 ? (currentPage - 1) / (count - 1) : 0;
    void saveBookProgressPercent(book.uri, pageProgress).catch((error: unknown) => {
      console.warn('Could not save PDF reading progress.', error);
    });
  }, [book.uri, onPageChange, persistPdfPosition, updatePdfPageCount]);

  const onPdfViewportChange = useCallback(({ viewport }: PdfViewportChangeEvent) => {
    pdfViewportRef.current = viewport;
    persistPdfPosition(viewport);
  }, [persistPdfPosition]);

  useEffect(() => () => {
    if (book.format === 'pdf' && pdfLoadedRef.current) {
      void pdfRef.current?.getViewport().then(({ viewport }) => {
        persistPdfPosition(viewport);
      }).catch((error: unknown) => {
        console.warn('Could not read the final PDF reading position.', error);
        if (pdfViewportRef.current) persistPdfPosition(pdfViewportRef.current);
      });
    } else if (book.format !== 'pdf' && locationHref.current) {
      void persistPage(pageRef.current, locationHref.current, chapterIndexRef.current);
    }
  }, [book.format, persistPage, persistPdfPosition]);

  const updatePage = useCallback((value: number, max = pageCount) => {
    const next = Math.max(1, Math.min(Math.round(value), max));
    pageRef.current = next;
    setPage(next);
    onPageChange(next);
  }, [onPageChange, pageCount]);

  const revealPositionedChapter = useCallback(() => {
    if (chapterNeedsReveal.current) {
      chapterNeedsReveal.current = false;
      Animated.timing(pageOpacity, {
        toValue: 1,
        duration: 140,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) setChapterPositioning(false);
      });
    } else {
      setChapterPositioning(false);
    }
  }, [pageOpacity]);

  const showPage = useCallback((value: number, max = pageCount, save = false) => {
    const next = Math.max(1, Math.min(Math.round(value), max));
    updatePage(next, max);
    webViewRef.current?.injectJavaScript(`window.PageReader&&window.PageReader.go(${next},${save});true;`);
    if (save) void persistPage(next, chapters[chapterIndex]?.href);
  }, [chapterIndex, chapters, pageCount, persistPage, updatePage]);

  useEffect(() => {
    let active = true;
    loadReaderPreferences(book.uri).then((saved) => {
      if (active) setPreferences(saved);
    }).catch((error: unknown) => {
      console.warn('Could not load reader preferences.', error);
      Alert.alert('Reader settings unavailable', 'Default reader settings will be used.');
      if (active) setPreferences(DEFAULT_READER_PREFERENCES);
    });
    return () => { active = false; };
  }, [book.uri, preferencesRevision]);

  // SAF content URIs are not dependable in renderers, so read from a fresh local copy.
  useEffect(() => {
    let active = true;
    if (!preferences) {
      setLoading(true);
      return () => { active = false; };
    }
    const format = book.format;
    setLoading(true);
    setChapters([]);
    setReadyChapterHrefs(new Set());
    setChapterError(null);
    setOutline([]);
    setPageCount(1);
    chapterNeedsReveal.current = true;
    setChapterPositioning(true);
    pageOpacity.setValue(0);
    chapterPages.current = [];
    setChapterIndex(0);
    chapterIndexRef.current = 0;
    transitionRef.current = false;
    setCachedBookPath(null);
    chapterPages.current = [];
    if (format === 'pdf') {
      setPage(openingPage);
      pageRef.current = openingPage;
      pdfViewportRef.current = initialPdfViewport ?? {
        page: Math.max(0, openingPage - 1),
        x: 0,
        y: 0,
        scale: 1,
      };
      pdfLoadedRef.current = false;
      pdfPageCountRef.current = 1;
      setPdfPageCount(1);
      setPdfError(null);
      setCachedBookPath(null);
      copyBookToCache(book).then((path) => {
        if (!active) return;
        setCachedBookPath(path);
      }).catch((error: unknown) => {
        console.warn('Could not prepare the PDF.', error);
        if (active) {
          const message = error instanceof Error ? error.message : 'The PDF could not be prepared.';
          setPdfError(`Could not prepare this PDF: ${message}`);
        }
      }).finally(() => {
        if (active) setLoading(false);
      });
      return () => { active = false; };
    }
    copyBookToCache(book).then(async (path) => {
      if (!active) return;
      const content = await readTextBook(path, format);
      if (!active) return;
      let savedChapterPageCounts = Array(content.chapters.length).fill(0) as number[];
      try {
        savedChapterPageCounts = await loadChapterPageCounts(book.uri, pageLayoutKey, content.chapters.length);
      } catch (error) {
        console.warn('Could not load chapter page counts.', error);
      }
      if (!active) return;
      chapterPages.current = savedChapterPageCounts;
      setChapterPageCountsRevision((revision) => revision + 1);
      const index = initialHref
        ? Math.max(0, content.chapters.findIndex((chapter) => initialHref.split('#')[0] === chapter.href))
        : 0;
      const prepared = new Set<string>();
      const initialChapter = content.chapters[index];
      locationHref.current = initialChapter?.href ?? '';
      if (format === 'mobi') {
        content.chapters.forEach((chapter) => prepared.add(chapter.href));
      } else if (initialChapter) {
        await ensureTextChapter(path, format, initialChapter);
        if (!active) return;
        prepared.add(initialChapter.href);
      }
      setCachedBookPath(path);
      const startPage = openingPage;
      setChapters(content.chapters);
      setReadyChapterHrefs(prepared);
      setOutline(content.outline);
      setChapterIndex(index);
      chapterIndexRef.current = index;
      setPageCount(1);
      setPage(startPage);
      pageRef.current = startPage;
      pendingHref.current = initialHref ?? null;
      pendingPage.current = openingPage;
    }).catch((error: unknown) => {
      console.warn('Could not open book file.', error);
      Alert.alert('Could not open book', error instanceof Error ? error.message : 'The file may have moved or is not readable.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [book, initialPdfViewport, openingPage, pageOpacity, preferences !== null]);

  useEffect(() => {
    webViewRef.current?.injectJavaScript(initialSettingsScript);
  }, [initialSettingsScript]);

  const openChapter = useCallback((index: number, targetPage: number, href?: string) => {
    if (transitionRef.current || index < 0 || index >= chapters.length) return;
    const activateChapter = () => {
      transitionRef.current = true;
      setChapterError(null);
      setChapterPositioning(true);
      const nextPage = targetPage < 1 ? 1 : targetPage;
      setChapterIndex(index);
      chapterIndexRef.current = index;
      locationHref.current = chapters[index].href;
      const count = chapterPages.current[index] ?? 0;
      setPageCount(count || 1);
      pageRef.current = nextPage;
      setPage(nextPage);
      pendingPage.current = targetPage;
      pendingHref.current = href ?? null;
      onLocationChange(chapters[index].href);
      if (count === 0 ? targetPage === 1 : nextPage <= count) {
        void persistPage(nextPage, chapters[index].href);
      }
    };

    if (readyChapterHrefs.has(chapters[index].href)) {
      activateChapter();
      return;
    }

    if (!cachedBookPath || book.format !== 'epub') return;
    transitionRef.current = true;
    void ensureTextChapter(cachedBookPath, 'epub', chapters[index]).then(() => {
      setReadyChapterHrefs((ready) => new Set([...ready, chapters[index].href]));
      transitionRef.current = false;
      activateChapter();
    }).catch((error: unknown) => {
      transitionRef.current = false;
      console.warn('Could not prepare a book chapter.', error);
      Alert.alert('Could not open chapter', 'Please try opening this chapter again.');
    });
  }, [book.format, cachedBookPath, chapters, onLocationChange, pageOpacity, persistPage, readyChapterHrefs]);

  useEffect(() => {
    if (previousNavigationRequest.current === navigationRequest) return;
    previousNavigationRequest.current = navigationRequest;

    if (book.format === 'pdf') {
      const targetPage = Math.max(1, Math.min(initialPage, pdfPageCount));
      pageRef.current = targetPage;
      setPage(targetPage);
      pdfRef.current?.goToPage(targetPage - 1, { animated: false });
      return;
    }

    const index = initialHref
      ? Math.max(0, chapters.findIndex((chapter) => initialHref.split('#')[0] === chapter.href))
      : 0;
    if (index === chapterIndexRef.current) {
      if (initialHref) {
        webViewRef.current?.injectJavaScript(
          `window.PageReader&&window.PageReader.goHref(${JSON.stringify(initialHref)});true;`,
        );
      } else {
        showPage(1, pageCount, true);
      }
      return;
    }
    openChapter(index, 1, initialHref);
  }, [book.format, chapters, initialHref, initialPage, navigationRequest, openChapter, pageCount, pdfPageCount, showPage]);

  const turnPage = useCallback((direction: -1 | 1, currentCount = pageCount) => {
    if (transitionRef.current) return;
    const next = pageRef.current + direction;
    if (next < 1) {
      openChapter(chapterIndex - 1, chapterPages.current[chapterIndex - 1] || -1);
    } else if (next > currentCount) {
      openChapter(chapterIndex + 1, 1);
    } else {
      showPage(next, currentCount, true);
    }
  }, [chapterIndex, openChapter, pageCount, showPage]);

  const bookProgress = bookProgressAtPage(chapters, chapterPages.current, chapterIndex, page);
  const seekBookProgress = useCallback((value: number) => {
    const pageCounts = resolvedChapterPageCounts(chapters, chapterPages.current);
    const totalPages = pageCounts.reduce((total, count) => total + count, 0);
    if (!totalPages) return;
    const targetBookPage = 1 + Math.round(
      Math.max(0, Math.min(1, value)) * Math.max(0, totalPages - 1),
    );
    let offset = 0;
    let index = chapters.length - 1;
    for (let candidate = 0; candidate < pageCounts.length; candidate++) {
      const nextOffset = offset + pageCounts[candidate];
      if (targetBookPage <= nextOffset || candidate === pageCounts.length - 1) {
        index = candidate;
        break;
      }
      offset = nextOffset;
    }
    const targetPage = targetBookPage - offset;
    if (index === chapterIndexRef.current) showPage(targetPage, pageCounts[index], true);
    else openChapter(index, targetPage);
  }, [chapters, openChapter, showPage]);

  const onTextMessage = useCallback((event: { nativeEvent: { data: string } }) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as {
        page?: number; pages?: number; commit?: boolean; ready?: boolean; swipe?: -1 | 1;
        navigate?: string; href?: string;
      };
      const index = chapterIndexRef.current;
      if (message.href && message.href !== chapters[index]?.href) return;
      if (message.ready) {
        if (message.pages) {
          recordChapterPages(index, message.pages);
          setPageCount(message.pages);
        }
        transitionRef.current = true;
        const href = pendingHref.current;
        const targetPage = pendingPage.current;
        pendingHref.current = null;
        pendingPage.current = null;
        const command = href?.includes('#')
          ? `window.PageReader.goHref(${JSON.stringify(href)})`
          : `window.PageReader.go(${targetPage === -1 ? message.pages : targetPage ?? pageRef.current},true)`;
        webViewRef.current?.injectJavaScript(
          `if(window.PageReader){${command}}true;`,
        );
        transitionRef.current = false;
        return;
      }
      if (message.swipe && message.page && message.pages) {
        transitionRef.current = false;
        recordChapterPages(index, message.pages);
        setPageCount(message.pages);
        updatePage(message.page, message.pages);
        turnPage(message.swipe, message.pages);
        return;
      }
      if (message.navigate) {
        const [path] = message.navigate.split('#');
        const index = chapters.findIndex((chapter) => chapter.href === path);
        if (index >= 0) openChapter(index, 1, message.navigate);
      } else if (message.page && message.pages) {
        transitionRef.current = false;
        revealPositionedChapter();
        recordChapterPages(index, message.pages);
        setPageCount(message.pages);
        updatePage(message.page, message.pages);
        const href = chapters[index]?.href;
        if (href) {
          locationHref.current = href;
          onLocationChange(href);
        }
        void persistPage(message.page, href, index);
      }
    } catch (error) {
      console.warn('Could not read reader page update.', error);
    }
  }, [chapters, onLocationChange, openChapter, persistPage, recordChapterPages, revealPositionedChapter, turnPage, updatePage]);

  const currentChapter = chapters[chapterIndex];
  useEffect(() => {
    const textFormat = book.format === 'pdf' ? null : book.format;
    if (!cachedBookPath || !currentChapter || !preferences || !textFormat) return;
    if (readyChapterHrefs.has(currentChapter.href)) return;

    let active = true;
    setChapterError(null);
    ensureTextChapter(cachedBookPath, textFormat, currentChapter).then(() => {
      if (active) {
        setReadyChapterHrefs((ready) => new Set([...ready, currentChapter.href]));
      }
    }).catch((error: unknown) => {
      console.warn('Could not prepare a book chapter.', error);
      if (active) {
        setChapterError(error instanceof Error ? error.message : 'This chapter could not be prepared.');
        transitionRef.current = false;
        revealPositionedChapter();
        Alert.alert('Could not open chapter', 'Please try opening this chapter again.');
      }
    });

    return () => { active = false; };
  }, [book.format, cachedBookPath, currentChapter, preferences, readyChapterHrefs, revealPositionedChapter]);

  const readerAvailable = book.format === 'pdf'
    ? !!cachedBookPath && !pdfError
    : !!currentChapter;
  const bookPageCounts = resolvedChapterPageCounts(chapters, chapterPages.current);
  const currentBookPage = chapters.length
    ? bookPageNumber(bookPageCounts, chapterIndex, page)
    : page;
  const totalBookPages = bookPageCounts.reduce((total, count) => total + count, 0);
  const displayedPdfPage = book.format === 'pdf' && progressSliderValue !== null
    ? Math.max(1, Math.min(pdfPageCount, Math.round(progressSliderValue) + 1))
    : page;
  return (
    <View
      pointerEvents={active ? 'auto' : 'none'}
      onTouchStartCapture={onReaderTouchStart}
      onTouchEndCapture={onReaderTouchEnd}
      onTouchCancelCapture={() => { readerTouchStart.current = null; }}
      style={[styles.screen, { backgroundColor: book.format === 'pdf' ? readerTheme.background : colors.background, opacity: active ? 1 : 0 }]}
    >
      <NavigationBar hidden={!active || !controlsVisible} />
      {loading ? (
        <View style={styles.loading}><ActivityIndicator size="large" color={colors.accent} /></View>
      ) : book.format === 'pdf' ? (
        <View style={[styles.pdfArea, { top: 0, bottom: 0, backgroundColor: readerTheme.background }]}>
          {cachedBookPath && !pdfError ? (
            <PdfView
              ref={pdfRef}
              style={[styles.pdfViewer, { backgroundColor: readerTheme.background }]}
              source={pdfSource}
              initialPage={Math.max(0, openingPage - 1)}
              initialViewport={initialPdfViewport}
              enablePaging
              enableTextSelection
              fitPolicy="width"
              pageSpacing={0}
              initialScale={1}
              onLoad={({ pageCount: count }) => {
                pdfLoadedRef.current = true;
                updatePdfPageCount(count);
                const savedPage = pdfViewportRef.current?.page ?? openingPage - 1;
                onPdfPageChange({ page: Math.max(0, Math.min(count - 1, savedPage)), pageCount: count });
                void pdfRef.current?.getOutline().then((items) => {
                  setOutline(flattenPdfOutline(items));
                }).catch((error: unknown) => {
                  console.warn('Could not read PDF outline.', error);
                  setOutline([]);
                });
              }}
              onPageChange={onPdfPageChange}
              onViewportChange={onPdfViewportChange}
              onError={(error) => {
                console.warn('Could not display this PDF.', error);
                setPdfError(error.message || 'This PDF could not be displayed.');
              }}
            />
          ) : (
            <View style={styles.pdfUnavailable}>
              <Text style={[styles.pdfUnavailableTitle, { color: colors.textSecondary }]}>
                {pdfError ? 'PDF preview unavailable' : 'Preparing PDF…'}
              </Text>
              <Text style={[styles.pdfUnavailableText, { color: colors.subtle }]}>
                {pdfError ?? 'The PDF viewer is loading.'}
              </Text>
            </View>
          )}
          {cachedBookPath && !pdfError && (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: '#000', opacity: 1 - (preferences?.brightness ?? 1) },
              ]}
            />
          )}
        </View>
      ) : currentChapter ? (
        <View style={[styles.readerArea, {
          top: 0,
          bottom: 0,
          backgroundColor: readerTheme.background,
        }]}>
          <Animated.View style={{ flex: 1, opacity: pageOpacity }}>
            {chapterError ? (
              <View style={styles.loading}><Text style={{ color: colors.textSecondary, fontFamily: APP_FONT.regular }}>{chapterError}</Text></View>
            ) : readyChapterHrefs.has(currentChapter.href) ? (
              <WebView<object>
                key={currentChapter.uri}
                ref={webViewRef}
                source={{ uri: currentChapter.uri }}
                style={[styles.webView, { backgroundColor: readerTheme.background }]}
                injectedJavaScriptBeforeContentLoaded={initialSettingsScript}
                originWhitelist={['*']}
                allowFileAccess
                allowFileAccessFromFileURLs
                scrollEnabled={false}
                onMessage={onTextMessage}
                onError={({ nativeEvent }) => {
                  console.warn('Could not load book chapter in the reader.', nativeEvent.description);
                  setChapterError('This chapter could not be displayed.');
                  transitionRef.current = false;
                  revealPositionedChapter();
                  Alert.alert('Could not open chapter', 'Please try opening this chapter again.');
                }}
                onLoadStart={() => {
                  setChapterPositioning(true);
                }}
              />
            ) : (
              <View style={styles.loading}><ActivityIndicator size="large" color={colors.accent} /></View>
            )}
          </Animated.View>
          {chapterPositioning && (
            <View
              pointerEvents="none"
              style={[styles.chapterPositioning, { backgroundColor: readerTheme.background }]}
            >
              <ActivityIndicator size="large" color={colors.accent} />
            </View>
          )}
        </View>
      ) : (
        <View style={styles.loading}><Text style={{ color: colors.textSecondary, fontFamily: APP_FONT.regular }}>This book could not be rendered.</Text></View>
      )}

      {controlsVisible && (
        <>
          <View style={[styles.topBar, { height: topHeight, paddingTop: insets.top, backgroundColor: colors.surface }]}>
            <Pressable
              accessibilityLabel="Back to books"
              onPress={onBack}
              style={({ pressed }) => [styles.topButton, pressed && { backgroundColor: colors.surfaceMuted }]}
            >
              <ArrowLeft size={23} color={colors.textSecondary} />
            </Pressable>
            <Text style={[styles.bookTitle, { color: colors.text }]} numberOfLines={1}>{book.title}</Text>
            <Pressable
              accessibilityLabel="Book outline"
              onPress={() => onOutline(outline)}
              style={({ pressed }) => [styles.topButton, pressed && { backgroundColor: colors.surfaceMuted }]}
            >
              <List size={20} color={colors.textSecondary} />
            </Pressable>
            <Pressable
              accessibilityLabel="Reader settings"
              onPress={onSettings}
              style={({ pressed }) => [styles.topButton, pressed && { backgroundColor: colors.surfaceMuted }]}
            >
              <Settings size={20} color={colors.textSecondary} />
            </Pressable>
          </View>
          {readerAvailable && (
            <View style={[styles.bottomBar, { height: bottomHeight, paddingBottom: insets.bottom, backgroundColor: colors.surface }]}>
              <View style={styles.progressControl}>
                <Text
                  accessibilityLabel={`Current page ${book.format === 'pdf' ? displayedPdfPage : currentBookPage}`}
                  style={[styles.currentPage, { color: colors.textSecondary }]}
                >
                  {book.format === 'pdf' ? displayedPdfPage : currentBookPage}
                </Text>
                <Slider
                  accessibilityLabel={book.format === 'pdf' ? 'PDF progress' : 'Book progress'}
                  style={styles.progressSlider}
                  minimumValue={0}
                  maximumValue={book.format === 'pdf' ? Math.max(1, pdfPageCount - 1) : 1000}
                  step={1}
                  value={progressSliderValue ?? (book.format === 'pdf'
                    ? page - 1
                    : bookProgress * 1000)}
                  onValueChange={setProgressSliderValue}
                  onSlidingComplete={(value) => {
                    setProgressSliderValue(null);
                    if (book.format === 'pdf') {
                      const targetPage = 1 + Math.round(value);
                      setPage(targetPage);
                      pageRef.current = targetPage;
                      pdfRef.current?.goToPage(targetPage - 1, { animated: false });
                    } else {
                      seekBookProgress(value / 1000);
                    }
                  }}
                  disabled={book.format === 'pdf' && pdfPageCount <= 1}
                  minimumTrackTintColor={colors.accent}
                  maximumTrackTintColor={colors.surfaceMuted}
                  thumbTintColor={colors.accent}
                />
                <Text
                  accessibilityLabel={`Total pages ${book.format === 'pdf' ? pdfPageCount : totalBookPages}`}
                  style={[styles.totalPageCount, { color: colors.textSecondary }]}
                >
                  {book.format === 'pdf' ? pdfPageCount : totalBookPages}
                </Text>
              </View>
            </View>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  readerArea: { position: 'absolute', left: 0, right: 0, backgroundColor: '#fffefa' },
  webView: { flex: 1, backgroundColor: '#fffefa' },
  chapterPositioning: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pdfArea: { position: 'absolute', left: 0, right: 0 },
  pdfViewer: { flex: 1 },
  pdfUnavailable: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36 },
  pdfUnavailableTitle: { fontFamily: APP_FONT.semibold, fontSize: 18, textAlign: 'center' },
  pdfUnavailableText: { fontFamily: APP_FONT.regular, fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 10 },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center' },
  topButton: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  bookTitle: { flex: 1, fontFamily: APP_FONT.semibold, fontSize: 16, textAlign: 'center', marginHorizontal: 8 },
  bottomBar: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 2, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20 },
  progressControl: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' },
  progressSlider: { flex: 1, minWidth: 0, height: 40, marginHorizontal: -8 },
  currentPage: { minWidth: 32, textAlign: 'right', fontFamily: APP_FONT.regular, fontSize: 12, fontVariant: ['tabular-nums'] },
  totalPageCount: { minWidth: 32, textAlign: 'left', fontFamily: APP_FONT.regular, fontSize: 12, fontVariant: ['tabular-nums'] },
});
