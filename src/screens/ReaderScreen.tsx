import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  ActivityIndicator,
  Alert,
  BackHandler,
  Dimensions,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../appTheme';
import {
  ensureTextChapter,
  loadCachedChapterPages,
  readTextBook,
  saveCachedChapterPages,
  type BookChapter,
} from '../bookContent';
import { copyBookToCache, saveBookLocation, saveBookProgress } from '../storage';
import {
  DEFAULT_READER_PREFERENCES,
  loadReaderPreferences,
  readerThemeFor,
  type ReaderPreferences,
} from '../readerPreferences';
import type { Book, OutlineItem } from '../types';

const { width: screenWidth, height: screenHeight } = Dimensions.get('window');

function settingsScript(settings: {
  fontSize: number;
  brightness: number;
  colors: { background: string; text: string; heading: string };
}): string {
  return `(()=>{const s=${JSON.stringify(settings)};const apply=()=>{const r=document.documentElement;if(!r)return false;r.style.setProperty('--reader-font-size',s.fontSize+'px');r.style.setProperty('--page-background',s.colors.background);r.style.setProperty('--page-text',s.colors.text);r.style.setProperty('--heading-text',s.colors.heading);r.style.setProperty('--reader-dim',String(1-s.brightness));return true;};if(!apply())document.addEventListener('DOMContentLoaded',apply,{once:true});})();true;`;
}

function bookPageNumber(counts: number[], index: number, localPage: number): number {
  return counts.slice(0, index).reduce((total, count) => total + Math.max(count, 1), 0) + localPage;
}

// This screen owns page controls; book content is rendered by a chapter-sized WebView.
type Props = {
  book: Book;
  initialPage: number;
  initialHref?: string;
  onBack: () => void;
  onOutline: (outline: OutlineItem[]) => void;
  onSettings: () => void;
  onPageChange: (page: number) => void;
  onLocationChange: (href: string) => void;
};

export function ReaderScreen({
  book, initialPage, initialHref, onBack, onOutline, onSettings, onPageChange, onLocationChange,
}: Props) {
  useKeepAwake();
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView>(null);
  const chapterPages = useRef<number[]>([]);
  const visibleChapterPages = useRef<number[]>([]);
  const pageCountSave = useRef<Promise<void>>(Promise.resolve());
  const progressSave = useRef<Promise<void>>(Promise.resolve());
  const chapterIndexRef = useRef(0);
  const transitionRef = useRef(false);
  const pendingPage = useRef<number | null>(null);
  const pendingHref = useRef<string | null>(null);
  const pageRef = useRef(initialPage);
  const pageOpacity = useRef(new Animated.Value(0)).current;
  const [page, setPage] = useState(initialPage);
  const [pageCount, setPageCount] = useState(1);
  const [cachedBookPath, setCachedBookPath] = useState<string | null>(null);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [readyChapterHrefs, setReadyChapterHrefs] = useState<Set<string>>(new Set());
  const [chapterError, setChapterError] = useState<string | null>(null);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [loading, setLoading] = useState(true);
  const [preferences, setPreferences] = useState<ReaderPreferences | null>(null);
  const topHeight = 59 + insets.top;
  const bottomHeight = 67 + insets.bottom;
  const fontSize = preferences?.fontSize ?? DEFAULT_READER_PREFERENCES.fontSize;
  const readerTheme = readerThemeFor(preferences?.theme ?? 'system', isDark);
  const readerSettings = {
    fontSize,
    brightness: preferences?.brightness ?? DEFAULT_READER_PREFERENCES.brightness,
    colors: { background: readerTheme.background, text: readerTheme.text, heading: readerTheme.heading },
  };
  const initialSettingsScript = settingsScript(readerSettings);
  const layoutKey = `${Math.round(screenWidth - 48)}x${Math.round(screenHeight - topHeight - bottomHeight - 48)}:font-${fontSize}:reader-v4`;

  const recordChapterPages = useCallback((index: number, count: number) => {
    if (!Number.isInteger(count) || count < 1 || chapterPages.current[index] === count) return;
    chapterPages.current[index] = count;
    if (cachedBookPath && controlsVisible) {
      visibleChapterPages.current[index] = count;
      const counts = [...chapterPages.current];
      pageCountSave.current = pageCountSave.current
        .catch(() => undefined)
        .then(() => saveCachedChapterPages(cachedBookPath, layoutKey, counts))
        .catch((error: unknown) => console.warn('Could not cache chapter page counts.', error));
    }
  }, [cachedBookPath, controlsVisible, layoutKey]);

  const persistPage = useCallback(async (value: number, href?: string, index = chapterIndexRef.current) => {
    const save = progressSave.current
      .catch(() => undefined)
      .then(async () => {
        const counts = chapterPages.current.map(
          (count, chapter) => count || visibleChapterPages.current[chapter] || 0,
        );
        await saveBookProgress(book.uri, bookPageNumber(counts, index, value));
        if (href) await saveBookLocation(book.uri, href, value);
      });
    progressSave.current = save;
    try {
      await save;
    } catch (error) {
      console.warn('Could not save reading progress.', error);
      Alert.alert('Progress not saved', 'Page could not save your latest reading position.');
    }
  }, [book.uri]);

  const updatePage = useCallback((value: number, max = pageCount) => {
    const next = Math.max(1, Math.min(Math.round(value), max));
    pageRef.current = next;
    setPage(next);
    onPageChange(next);
  }, [onPageChange, pageCount]);

  const showPage = useCallback((value: number, max = pageCount, save = false) => {
    const next = Math.max(1, Math.min(Math.round(value), max));
    updatePage(next, max);
    webViewRef.current?.injectJavaScript(`window.PageReader&&window.PageReader.go(${next},${save});true;`);
    if (save) void persistPage(next, chapters[chapterIndex]?.href);
  }, [chapterIndex, chapters, pageCount, persistPage, updatePage]);

  // Every reader consumes a cached local file; SAF content URIs are not dependable in renderers.
  useEffect(() => {
    let active = true;
    setPreferences(null);
    loadReaderPreferences(book.uri).then((saved) => {
      if (active) setPreferences(saved);
    }).catch((error: unknown) => {
      console.warn('Could not load reader preferences.', error);
      Alert.alert('Reader settings unavailable', 'Default reader settings will be used.');
      if (active) setPreferences(DEFAULT_READER_PREFERENCES);
    });
    return () => { active = false; };
  }, [book.uri]);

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
    setChapterIndex(0);
    chapterIndexRef.current = 0;
    transitionRef.current = false;
    setCachedBookPath(null);
    chapterPages.current = [];
    visibleChapterPages.current = [];
    if (format === 'pdf') {
      setLoading(false);
      return () => { active = false; };
    }
    // The saved page changes while reading; only a book change should reload its contents.
    copyBookToCache(book).then(async (path) => {
      if (!active) return;
      const content = await readTextBook(path, format);
      if (!active) return;
      const counts = await loadCachedChapterPages(path, layoutKey, content.chapters.length);
      if (!active) return;
      chapterPages.current = counts ?? Array(content.chapters.length).fill(0);
      visibleChapterPages.current = [...chapterPages.current];
      setCachedBookPath(path);
      const index = initialHref
        ? Math.max(0, content.chapters.findIndex((chapter) => initialHref.split('#')[0] === chapter.href))
        : 0;
      const startPage = initialPage;
      setChapters(content.chapters);
      setReadyChapterHrefs(new Set(content.chapters[0] ? [content.chapters[0].href] : []));
      setOutline(content.outline);
      setChapterIndex(index);
      chapterIndexRef.current = index;
      setPageCount(chapterPages.current[index] || 1);
      setPage(startPage);
      pageRef.current = startPage;
      pendingHref.current = initialHref ?? null;
      pendingPage.current = initialPage;
    }).catch((error: unknown) => {
      console.warn('Could not open book file.', error);
      Alert.alert('Could not open book', error instanceof Error ? error.message : 'The file may have moved or is not readable.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [book, layoutKey, preferences !== null]);

  useEffect(() => {
    webViewRef.current?.injectJavaScript(initialSettingsScript);
  }, [initialSettingsScript]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);

  const openChapter = useCallback((index: number, targetPage: number, href?: string) => {
    if (transitionRef.current || index < 0 || index >= chapters.length) return;
    transitionRef.current = true;
    const nextPage = targetPage < 1 ? 1 : targetPage;
    setChapterIndex(index);
    chapterIndexRef.current = index;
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
  }, [chapters, onLocationChange, persistPage]);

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

  const onTextMessage = useCallback((event: { nativeEvent: { data: string } }) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as {
        page?: number; pages?: number; commit?: boolean; ready?: boolean; edge?: -1 | 1;
        turn?: -1 | 1; toggle?: boolean; navigate?: string; href?: string;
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
        const command = href
          ? `window.PageReader.goHref(${JSON.stringify(href)},false)`
          : `window.PageReader.go(${targetPage === -1 ? message.pages : targetPage ?? pageRef.current},true,false)`;
        webViewRef.current?.injectJavaScript(
          `if(window.PageReader){${settingsScript(readerSettings)}${command}}true;`,
        );
        return;
      }
      if (message.toggle) {
        if (controlsVisible) {
          visibleChapterPages.current = [...chapterPages.current];
          chapterPages.current = Array(chapters.length).fill(0);
        } else {
          chapterPages.current = [...visibleChapterPages.current];
        }
        setControlsVisible((visible) => !visible);
        return;
      }
      if (message.turn) {
        turnPage(message.turn);
        return;
      }
      if (message.navigate) {
        const [path] = message.navigate.split('#');
        const index = chapters.findIndex((chapter) => chapter.href === path);
        if (index >= 0) openChapter(index, 1, message.navigate);
      } else if (message.edge) {
        transitionRef.current = false;
        if (message.pages) {
          recordChapterPages(index, message.pages);
          setPageCount(message.pages);
          if (message.page) updatePage(message.page, message.pages);
        }
        turnPage(message.edge, message.pages);
      } else if (message.page && message.pages) {
        transitionRef.current = false;
        recordChapterPages(index, message.pages);
        setPageCount(message.pages);
        updatePage(message.page, message.pages);
        const href = chapters[index]?.href;
        if (href) onLocationChange(href);
        void persistPage(message.page, href, index);
      }
    } catch (error) {
      console.warn('Could not read reader page update.', error);
    }
  }, [chapters, controlsVisible, onLocationChange, openChapter, persistPage, readerSettings, recordChapterPages, turnPage, updatePage]);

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
        Alert.alert('Could not open chapter', 'Please try opening this chapter again.');
      }
    });

    return () => { active = false; };
  }, [book.format, cachedBookPath, currentChapter, preferences, readyChapterHrefs]);

  const countsReady = chapters.length > 0 &&
    chapterPages.current.length === chapters.length && chapterPages.current.every((count) => count > 0);
  const textBookPages = chapterPages.current
    .slice(0, chapters.length).reduce((total, count) => total + Math.max(count, 1), 0);
  const totalBookPages = textBookPages;
  const globalPage = bookPageNumber(chapterPages.current, chapterIndex, page);
  const currentChapterCountReady = chapterPages.current[chapterIndex] > 0;
  const readerAvailable = !!currentChapter;
  const pageCountReady = countsReady;

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      {loading ? (
        <View style={styles.loading}><ActivityIndicator size="large" color={colors.accent} /></View>
      ) : book.format === 'pdf' ? (
        <View style={styles.pdfUnavailable}>
          <Text style={[styles.pdfUnavailableTitle, { color: colors.textSecondary }]}>PDF preview is currently unavailable</Text>
          <Text style={[styles.pdfUnavailableText, { color: colors.subtle }]}>
            EPUB and MOBI books can still be read here.
          </Text>
        </View>
      ) : currentChapter ? (
        <Animated.View style={[styles.readerArea, {
          top: controlsVisible ? topHeight : 0,
          bottom: controlsVisible ? bottomHeight : 0,
          opacity: pageOpacity,
        }]}>
          {readyChapterHrefs.has(currentChapter.href) ? (
            <WebView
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
              onLoadStart={() => pageOpacity.setValue(0)}
              onLoadEnd={() => Animated.timing(pageOpacity, {
                toValue: 1,
                duration: 220,
                useNativeDriver: true,
              }).start()}
            />
          ) : chapterError ? (
            <View style={styles.loading}><Text style={[styles.errorText, { color: colors.textSecondary }]}>{chapterError}</Text></View>
          ) : (
            <View style={styles.loading}><ActivityIndicator size="large" color={colors.accent} /></View>
          )}
        </Animated.View>
      ) : (
        <View style={styles.loading}><Text style={[styles.errorText, { color: colors.textSecondary }]}>This book could not be rendered.</Text></View>
      )}

      {controlsVisible && (
        <>
          <View style={[styles.topBar, { height: topHeight, paddingTop: insets.top, backgroundColor: colors.surface }]}>
            <Pressable accessibilityLabel="Back to books" onPress={onBack} style={styles.topButton}>
              <MaterialCommunityIcons name="arrow-left" size={23} color={colors.textSecondary} />
            </Pressable>
            <Text style={[styles.bookTitle, { color: colors.text }]} numberOfLines={1}>{book.title}</Text>
            <View style={styles.topSpacer} />
          </View>
          {readerAvailable && (
            <View style={[styles.bottomBar, { height: bottomHeight, paddingBottom: insets.bottom, backgroundColor: colors.surface }]}>
              <View style={styles.bottomActions}>
                {currentChapter && (
                  <Pressable accessibilityLabel="Book outline" onPress={() => onOutline(outline)} style={styles.actionButton}>
                    <MaterialCommunityIcons name="format-list-bulleted" size={21} color={colors.textSecondary} />
                  </Pressable>
                )}
                <Pressable accessibilityLabel="Reader settings" onPress={onSettings} style={styles.actionButton}>
                  <MaterialCommunityIcons name="cog-outline" size={21} color={colors.textSecondary} />
                </Pressable>
              </View>
              <Text accessibilityLabel="Book progress" style={[styles.pageCount, { color: colors.textSecondary }]}>
                {pageCountReady
                  ? `${globalPage}/${totalBookPages}`
                  : `${page}/${currentChapterCountReady ? pageCount : '…'}`}
              </Text>
            </View>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  readerArea: { position: 'absolute', left: 0, right: 0 },
  webView: { flex: 1, backgroundColor: '#fffefa' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pdfUnavailable: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36 },
  pdfUnavailableTitle: { fontSize: 18, fontWeight: '600', textAlign: 'center' },
  pdfUnavailableText: { fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 10 },
  errorText: {},
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center' },
  topButton: { width: 40, height: 42, justifyContent: 'center', alignItems: 'center' },
  bookTitle: { flex: 1, fontSize: 14, fontWeight: '600', textAlign: 'center', marginHorizontal: 8 },
  topSpacer: { width: 77 },
  actionButton: { width: 37, height: 42, justifyContent: 'center', alignItems: 'center' },
  bottomBar: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  bottomActions: { flexDirection: 'row', alignItems: 'center' },
  pageCount: { fontSize: 13, fontVariant: ['tabular-nums'] },
});
