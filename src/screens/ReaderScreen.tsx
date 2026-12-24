import { MaterialCommunityIcons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import { useKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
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
import {
  loadCachedChapterPages,
  readTextBook,
  saveCachedChapterPages,
  type BookChapter,
} from '../bookContent';
import { copyBookToCache, saveBookLocation, saveBookProgress } from '../storage';
import type { Book, OutlineItem } from '../types';

const { width: screenWidth, height: screenHeight } = Dimensions.get('window');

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
};

export function ReaderScreen({
  book, initialPage, initialHref, onBack, onOutline, onSettings, onPageChange,
}: Props) {
  useKeepAwake();
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView>(null);
  const chapterPages = useRef<number[]>([]);
  const pageCountSave = useRef<Promise<void>>(Promise.resolve());
  const chapterIndexRef = useRef(0);
  const transitionRef = useRef(false);
  const pendingPage = useRef<number | null>(null);
  const pendingHref = useRef<string | null>(null);
  const pageRef = useRef(initialPage);
  const [page, setPage] = useState(initialPage);
  const [sliderPosition, setSliderPosition] = useState<number | null>(null);
  const [pageCount, setPageCount] = useState(1);
  const [countsRevision, setCountsRevision] = useState(0);
  const [counterChapter, setCounterChapter] = useState<number | null>(null);
  const [cachedBookPath, setCachedBookPath] = useState<string | null>(null);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [loading, setLoading] = useState(true);
  const topHeight = 59 + insets.top;
  const bottomHeight = 67 + insets.bottom;
  const layoutKey = `${Math.round(screenWidth - 48)}x${Math.round(screenHeight - topHeight - bottomHeight - 48)}:reader-v3`;

  const recordChapterPages = useCallback((index: number, count: number) => {
    if (!Number.isInteger(count) || count < 1 || chapterPages.current[index] === count) return;
    chapterPages.current[index] = count;
    setCountsRevision((revision) => revision + 1);
    if (cachedBookPath) {
      const counts = [...chapterPages.current];
      pageCountSave.current = pageCountSave.current
        .catch(() => undefined)
        .then(() => saveCachedChapterPages(cachedBookPath, layoutKey, counts))
        .catch((error: unknown) => console.warn('Could not cache chapter page counts.', error));
    }
  }, [cachedBookPath, layoutKey]);

  const persistPage = useCallback(async (value: number, href?: string) => {
    try {
      await saveBookProgress(book.uri, value);
      if (href) await saveBookLocation(book.uri, href, value);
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
    const format = book.format;
    setLoading(true);
    setChapters([]);
    setOutline([]);
    setPageCount(1);
    setChapterIndex(0);
    chapterIndexRef.current = 0;
    transitionRef.current = false;
    setCounterChapter(null);
    setCachedBookPath(null);
    chapterPages.current = [];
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
      setCachedBookPath(path);
      setCountsRevision((revision) => revision + 1);
      const index = initialHref
        ? Math.max(0, content.chapters.findIndex((chapter) => initialHref.split('#')[0] === chapter.href))
        : 0;
      const startPage = initialPage;
      setChapters(content.chapters);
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
  }, [book, layoutKey]);

  useEffect(() => {
    if (!chapters.length || sliderPosition !== null) {
      setCounterChapter(null);
      return;
    }
    const next = chapterPages.current.findIndex((count, index) => count === 0 && index !== chapterIndex);
    if (next < 0) {
      setCounterChapter(null);
      return;
    }
    const timer = setTimeout(() => setCounterChapter(next), 500);
    return () => clearTimeout(timer);
  }, [chapters, chapterIndex, countsRevision, sliderPosition]);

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
    const nextPage = Math.max(1, targetPage);
    setChapterIndex(index);
    chapterIndexRef.current = index;
    const count = chapterPages.current[index] ?? 0;
    setPageCount(count || 1);
    pageRef.current = nextPage;
    setPage(nextPage);
    pendingPage.current = targetPage;
    pendingHref.current = href ?? null;
    if (count === 0 ? targetPage === 1 : nextPage <= count) {
      void persistPage(nextPage, chapters[index].href);
    }
  }, [chapters, persistPage]);

  const openBookPosition = useCallback((value: number) => {
    if (!chapters.length) return;
    let position = Math.max(0, Math.round(value));
    for (let index = 0; index < chapters.length; index++) {
      const count = chapterPages.current[index] || 1;
      if (position < count) {
        if (index === chapterIndex) showPage(position + 1, count, true);
        else openChapter(index, Math.min(position + 1, count));
        return;
      }
      position -= count;
    }
  }, [chapterIndex, chapters, openChapter, showPage]);

  const turnPage = useCallback((direction: -1 | 1, currentCount = pageCount) => {
    if (transitionRef.current) return;
    const next = pageRef.current + direction;
    if (next < 1) {
      openChapter(chapterIndex - 1, chapterPages.current[chapterIndex - 1] ?? 99999);
    } else if (next > currentCount) {
      openChapter(chapterIndex + 1, 1);
    } else {
      showPage(next, currentCount, true);
    }
  }, [chapterIndex, openChapter, pageCount, showPage]);

  const onCounterMessage = useCallback((event: { nativeEvent: { data: string } }) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as { ready?: boolean; pages?: number; href?: string };
      if (
        !message.ready || message.pages === undefined || counterChapter === null ||
        chapters[counterChapter]?.href !== message.href
      ) return;
      recordChapterPages(counterChapter, message.pages);
    } catch (error) {
      console.warn('Could not read background chapter page count.', error);
    }
  }, [counterChapter, chapters, recordChapterPages]);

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
          ? `window.PageReader.goHref(${JSON.stringify(href)})`
          : `window.PageReader.go(${targetPage ?? pageRef.current},true)`;
        webViewRef.current?.injectJavaScript(`if(window.PageReader){${command}}true;`);
        return;
      }
      if (message.toggle) {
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
        if (message.commit) void persistPage(message.page, chapters[index]?.href);
      }
    } catch (error) {
      console.warn('Could not read reader page update.', error);
    }
  }, [chapters, openChapter, persistPage, recordChapterPages, turnPage, updatePage]);

  const currentChapter = chapters[chapterIndex];
  const countsReady = chapters.length > 0 &&
    chapterPages.current.length === chapters.length && chapterPages.current.every((count) => count > 0);
  const totalBookPages = chapterPages.current
    .slice(0, chapters.length).reduce((total, count) => total + Math.max(count, 1), 0);
  const globalPage = bookPageNumber(chapterPages.current, chapterIndex, page);
  const sliderMaximum = Math.max(totalBookPages - 1, 1);
  const position = sliderPosition ?? globalPage - 1;

  return (
    <View style={styles.screen}>
      {loading ? (
        <View style={styles.loading}><ActivityIndicator size="large" color="#3f6555" /></View>
      ) : book.format === 'pdf' ? (
        <View style={styles.pdfUnavailable}>
          <Text style={styles.pdfUnavailableTitle}>PDF preview isn’t available in Expo Go</Text>
          <Text style={styles.pdfUnavailableText}>
            Expo Go doesn’t include a PDF renderer. EPUB and MOBI books can still be read here.
          </Text>
        </View>
      ) : currentChapter ? (
        <View style={[styles.readerArea, { top: topHeight, bottom: bottomHeight }]}>
          <WebView
            key={currentChapter.uri}
            ref={webViewRef}
            source={{ uri: currentChapter.uri }}
            style={styles.webView}
            originWhitelist={['*']}
            allowFileAccess
            allowFileAccessFromFileURLs
            scrollEnabled={false}
            onMessage={onTextMessage}
          />
          {counterChapter !== null && chapters[counterChapter] && (
            <WebView
              key={`counter-${chapters[counterChapter].uri}`}
              source={{ uri: chapters[counterChapter].uri }}
              style={styles.pageCounter}
              originWhitelist={['*']}
              allowFileAccess
              allowFileAccessFromFileURLs
              scrollEnabled={false}
              pointerEvents="none"
              onMessage={onCounterMessage}
            />
          )}
        </View>
      ) : (
        <View style={styles.loading}><Text style={styles.errorText}>This book could not be rendered.</Text></View>
      )}

      {controlsVisible && (
        <>
          <View style={[styles.topBar, { height: topHeight, paddingTop: insets.top }]}>
            <Pressable accessibilityLabel="Back to books" onPress={onBack} style={styles.topButton}>
              <MaterialCommunityIcons name="arrow-left" size={23} color="#31443a" />
            </Pressable>
            <Text style={styles.bookTitle} numberOfLines={1}>{book.title}</Text>
            <View style={styles.actions}>
              {currentChapter && (
                <Pressable accessibilityLabel="Book outline" onPress={() => onOutline(outline)} style={styles.actionButton}>
                  <MaterialCommunityIcons name="format-list-bulleted" size={21} color="#31443a" />
                </Pressable>
              )}
              <Pressable accessibilityLabel="Reader settings" onPress={onSettings} style={styles.actionButton}>
                <MaterialCommunityIcons name="cog-outline" size={21} color="#31443a" />
              </Pressable>
            </View>
          </View>
          {currentChapter && (
            <View style={[styles.bottomBar, { height: bottomHeight, paddingBottom: insets.bottom }]}>
              <Text style={styles.pageLabel}>{countsReady ? globalPage : `~${globalPage}`}</Text>
              <Slider
                accessibilityLabel="Book progress"
                minimumValue={0}
                maximumValue={sliderMaximum}
                step={1}
                value={Math.min(position, sliderMaximum)}
                onValueChange={setSliderPosition}
                onSlidingComplete={(value) => {
                  setSliderPosition(null);
                  openBookPosition(value);
                }}
                minimumTrackTintColor="#63816f"
                maximumTrackTintColor="#d9dfda"
                thumbTintColor="#3f6555"
                style={styles.slider}
              />
              <Text style={styles.pageLabel}>{countsReady ? totalBookPages : `~${totalBookPages}`}</Text>
            </View>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f5ee' },
  readerArea: { position: 'absolute', left: 0, right: 0 },
  webView: { flex: 1, backgroundColor: '#fffefa' },
  pageCounter: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, opacity: 0 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pdfUnavailable: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36 },
  pdfUnavailableTitle: { color: '#34483e', fontSize: 18, fontWeight: '600', textAlign: 'center' },
  pdfUnavailableText: { color: '#828d86', fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 10 },
  errorText: { color: '#506057' },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,254,250,0.96)' },
  topButton: { width: 40, height: 42, justifyContent: 'center', alignItems: 'center' },
  bookTitle: { flex: 1, color: '#34433a', fontSize: 14, fontWeight: '600', textAlign: 'center', marginHorizontal: 8 },
  actions: { flexDirection: 'row', alignItems: 'center' },
  actionButton: { width: 37, height: 42, justifyContent: 'center', alignItems: 'center' },
  bottomBar: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 2, backgroundColor: 'rgba(255,254,250,0.97)', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 19, gap: 10 },
  pageLabel: { color: '#66736b', fontSize: 12, minWidth: 25, textAlign: 'center' },
  slider: { flex: 1, height: 35 },
});
