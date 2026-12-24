import { MaterialCommunityIcons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import { useKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { readTextBook, type BookChapter } from '../bookContent';
import { copyBookToCache, saveBookLocation, saveBookProgress } from '../storage';
import type { Book, OutlineItem } from '../types';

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
  const pendingPage = useRef<number | null>(null);
  const pendingHref = useRef<string | null>(null);
  const pendingFraction = useRef<number | null>(null);
  const pageRef = useRef(initialPage);
  const [page, setPage] = useState(initialPage);
  const [sliderPosition, setSliderPosition] = useState<number | null>(null);
  const [pageCount, setPageCount] = useState(1);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [loading, setLoading] = useState(true);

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
      const index = initialHref
        ? Math.max(0, content.chapters.findIndex((chapter) => initialHref.split('#')[0] === chapter.href))
        : 0;
      const startPage = initialPage;
      setChapters(content.chapters);
      setOutline(content.outline);
      setChapterIndex(index);
      setPage(startPage);
      pageRef.current = startPage;
      pendingHref.current = initialHref ?? null;
    }).catch((error: unknown) => {
      console.warn('Could not open book file.', error);
      Alert.alert('Could not open book', error instanceof Error ? error.message : 'The file may have moved or is not readable.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [book]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);

  const openChapter = useCallback((index: number, targetPage: number, href?: string, fraction?: number) => {
    if (index < 0 || index >= chapters.length) return;
    const nextPage = fraction === undefined ? Math.max(1, targetPage) : 1;
    setChapterIndex(index);
    setPageCount(chapterPages.current[index] ?? 1);
    pageRef.current = nextPage;
    setPage(nextPage);
    pendingPage.current = fraction === undefined ? targetPage : null;
    pendingHref.current = href ?? null;
    pendingFraction.current = fraction ?? null;
    if (fraction === undefined) void persistPage(nextPage, chapters[index].href);
  }, [chapters, persistPage]);

  const openBookPosition = useCallback((value: number) => {
    if (!chapters.length) return;
    const index = Math.min(Math.floor(value), chapters.length - 1);
    const fraction = Math.max(0, Math.min(1, value - index));
    const count = chapterPages.current[index] ?? (index === chapterIndex ? pageCount : 0);
    if (index === chapterIndex) {
      showPage(Math.round(fraction * Math.max(count - 1, 0)) + 1, count, true);
    } else {
      const target = count ? Math.round(fraction * Math.max(count - 1, 0)) + 1 : 1;
      openChapter(index, target, undefined, count ? undefined : fraction);
    }
  }, [chapterIndex, chapters.length, openChapter, pageCount, showPage]);

  const turnPage = useCallback((direction: -1 | 1) => {
    const next = pageRef.current + direction;
    if (next < 1) {
      openChapter(chapterIndex - 1, chapterPages.current[chapterIndex - 1] ?? 99999);
    } else if (next > pageCount) {
      openChapter(chapterIndex + 1, 1);
    } else {
      showPage(next, pageCount, true);
    }
  }, [chapterIndex, openChapter, pageCount, showPage]);

  const onTextMessage = useCallback((event: { nativeEvent: { data: string } }) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as {
        page?: number; pages?: number; commit?: boolean; edge?: -1 | 1; navigate?: string;
      };
      if (message.navigate) {
        const [path] = message.navigate.split('#');
        const index = chapters.findIndex((chapter) => chapter.href === path);
        if (index >= 0) openChapter(index, 1, message.navigate);
      } else if (message.edge) {
        if (message.pages) {
          chapterPages.current[chapterIndex] = message.pages;
          setPageCount(message.pages);
          if (message.page) updatePage(message.page, message.pages);
        }
        turnPage(message.edge);
      } else if (message.page && message.pages) {
        chapterPages.current[chapterIndex] = message.pages;
        setPageCount(message.pages);
        updatePage(message.page, message.pages);
        if (message.commit) void persistPage(message.page, chapters[chapterIndex]?.href);
      }
    } catch (error) {
      console.warn('Could not read reader page update.', error);
    }
  }, [chapterIndex, chapters, openChapter, persistPage, turnPage, updatePage]);

  const currentChapter = chapters[chapterIndex];
  const topHeight = 59 + insets.top;
  const bottomHeight = 67 + insets.bottom;
  const position = sliderPosition ?? chapterIndex + (page - 1) / Math.max(pageCount - 1, 1);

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
        <View style={[styles.readerArea, {
          top: controlsVisible ? topHeight : insets.top,
          bottom: controlsVisible ? bottomHeight : insets.bottom,
        }]}>
          <WebView
            key={currentChapter.uri}
            ref={webViewRef}
            source={{ uri: currentChapter.uri }}
            style={styles.webView}
            originWhitelist={['*']}
            allowFileAccess
            allowFileAccessFromFileURLs
            scrollEnabled={false}
            onLoadEnd={() => {
              const href = pendingHref.current;
              const targetPage = pendingPage.current;
              const fraction = pendingFraction.current;
              pendingHref.current = null;
              pendingPage.current = null;
              pendingFraction.current = null;
              const command = href
                ? `window.PageReader.goHref(${JSON.stringify(href)})`
                : fraction !== null
                  ? `window.PageReader.goFraction(${fraction},true)`
                  : `window.PageReader.go(${targetPage ?? pageRef.current},false)`;
              webViewRef.current?.injectJavaScript(`setTimeout(function(){${command}},120);true;`);
            }}
            onMessage={onTextMessage}
          />
        </View>
      ) : (
        <View style={styles.loading}><Text style={styles.errorText}>This book could not be rendered.</Text></View>
      )}

      {!loading && currentChapter && (
        <View pointerEvents="box-none" style={[styles.pageZones, { bottom: controlsVisible ? bottomHeight : 0 }]}>
          <Pressable accessibilityLabel="Previous page" onPress={() => turnPage(-1)} style={styles.pageZone} />
          <Pressable accessibilityLabel="Toggle reader controls" onPress={() => setControlsVisible((value) => !value)} style={styles.centerPageZone} />
          <Pressable accessibilityLabel="Next page" onPress={() => turnPage(1)} style={styles.pageZone} />
        </View>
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
              <Text style={styles.pageLabel}>{page}</Text>
              <Slider
                accessibilityLabel="Book progress"
                minimumValue={0}
                maximumValue={Math.max(chapters.length, 1)}
                step={0}
                value={Math.min(position, chapters.length)}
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
              <Text style={styles.pageLabel}>{pageCount}</Text>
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
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pdfUnavailable: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36 },
  pdfUnavailableTitle: { color: '#34483e', fontSize: 18, fontWeight: '600', textAlign: 'center' },
  pdfUnavailableText: { color: '#828d86', fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 10 },
  errorText: { color: '#506057' },
  pageZones: { position: 'absolute', left: 0, right: 0, height: 92, flexDirection: 'row', zIndex: 1 },
  pageZone: { width: '35%' },
  centerPageZone: { width: '30%' },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,254,250,0.96)' },
  topButton: { width: 40, height: 42, justifyContent: 'center', alignItems: 'center' },
  bookTitle: { flex: 1, color: '#34433a', fontSize: 14, fontWeight: '600', textAlign: 'center', marginHorizontal: 8 },
  actions: { flexDirection: 'row', alignItems: 'center' },
  actionButton: { width: 37, height: 42, justifyContent: 'center', alignItems: 'center' },
  bottomBar: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 2, backgroundColor: 'rgba(255,254,250,0.97)', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 19, gap: 10 },
  pageLabel: { color: '#66736b', fontSize: 12, minWidth: 25, textAlign: 'center' },
  slider: { flex: 1, height: 35 },
});
