import { MaterialCommunityIcons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import { useKeepAwake } from 'expo-keep-awake';
import { NavigationBar } from 'expo-navigation-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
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
  readTextBook,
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

function settingsScript(settings: {
  fontSize: number;
  brightness: number;
  colors: { background: string; text: string; heading: string };
}): string {
  return `(() => {
    const settings = ${JSON.stringify(settings)};
    const apply = () => {
      const root = document.documentElement;
      if (!root) return;
      root.style.setProperty('--reader-font-size', settings.fontSize + 'px');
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

// This screen owns page controls; book content is rendered by a chapter-sized WebView.
type Props = {
  book: Book;
  initialPage: number;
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
  book, initialPage, initialHref, navigationRequest, preferencesRevision, active,
  onBack, onOutline, onSettings, onPageChange, onLocationChange,
  onSystemBarsVisibilityChange,
}: Props) {
  useKeepAwake();
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView>(null);
  // Refs keep bridge events synchronous without waiting for React state to commit.
  const chapterPages = useRef<number[]>([]);
  const progressSave = useRef<Promise<void>>(Promise.resolve());
  const chapterIndexRef = useRef(0);
  const nextUnprocessedChapterRef = useRef(0);
  // Keep EPUB extraction serialized; doing several chapters concurrently stalls the JS thread.
  const chapterPreparationQueue = useRef<Promise<void>>(Promise.resolve());
  const transitionRef = useRef(false);
  const pendingPage = useRef<number | null>(null);
  const pendingHref = useRef<string | null>(null);
  const previousNavigationRequest = useRef(navigationRequest);
  const pageRef = useRef(initialPage);
  const chapterNeedsReveal = useRef(true);
  const pageOpacity = useRef(new Animated.Value(0)).current;
  const [chapterPositioning, setChapterPositioning] = useState(true);
  const [page, setPage] = useState(initialPage);
  const [pageCount, setPageCount] = useState(1);
  const [cachedBookPath, setCachedBookPath] = useState<string | null>(null);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [readyChapterHrefs, setReadyChapterHrefs] = useState<Set<string>>(new Set());
  const [chapterError, setChapterError] = useState<string | null>(null);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [selectedText, setSelectedText] = useState<string | null>(null);
  const [progressSliderValue, setProgressSliderValue] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [preferences, setPreferences] = useState<ReaderPreferences | null>(null);
  const topHeight = 59 + insets.top;
  const bottomHeight = 72 + insets.bottom;
  const fontSize = preferences?.fontSize ?? DEFAULT_READER_PREFERENCES.fontSize;
  const readerTheme = readerThemeFor(preferences?.theme ?? 'system', isDark);
  const readerSettings = {
    fontSize,
    brightness: preferences?.brightness ?? DEFAULT_READER_PREFERENCES.brightness,
    colors: { background: readerTheme.background, text: readerTheme.text, heading: readerTheme.heading },
  };
  const initialSettingsScript = settingsScript(readerSettings);

  useEffect(() => {
    onSystemBarsVisibilityChange(active ? controlsVisible : true);
  }, [active, controlsVisible, onSystemBarsVisibilityChange]);

  useEffect(() => () => onSystemBarsVisibilityChange(true), [onSystemBarsVisibilityChange]);

  const recordChapterPages = useCallback((index: number, count: number) => {
    if (!Number.isInteger(count) || count < 1 || chapterPages.current[index] === count) return;
    chapterPages.current[index] = count;
  }, []);

  const persistPage = useCallback(async (value: number, href?: string, index = chapterIndexRef.current) => {
    const save = progressSave.current
      .catch(() => undefined)
      .then(async () => {
        const counts = chapterPages.current;
        const savedPage = counts[index] > 0
          ? Math.max(1, Math.min(Math.round(value), counts[index]))
          : Math.max(1, Math.round(value));
        if (counts.slice(0, index).every((count) => count > 0)) {
          await saveBookProgress(book.uri, bookPageNumber(counts, index, savedPage));
        }
        if (href) await saveBookLocation(book.uri, href, savedPage);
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

  const revealPositionedChapter = useCallback(() => {
    if (!chapterNeedsReveal.current) return;
    chapterNeedsReveal.current = false;
    setChapterPositioning(false);
    Animated.timing(pageOpacity, {
      toValue: 1,
      duration: 100,
      useNativeDriver: true,
    }).start();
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
    setChapterIndex(0);
    chapterIndexRef.current = 0;
    transitionRef.current = false;
    setCachedBookPath(null);
    chapterPages.current = [];
    if (format === 'pdf') {
      setLoading(false);
      return () => { active = false; };
    }
    copyBookToCache(book, true).then(async (path) => {
      if (!active) return;
      const content = await readTextBook(path, format);
      if (!active) return;
      const index = initialHref
        ? Math.max(0, content.chapters.findIndex((chapter) => initialHref.split('#')[0] === chapter.href))
        : 0;
      const prepared = new Set<string>();
      for (const chapter of content.chapters.slice(0, 5)) {
        await ensureTextChapter(path, format, chapter);
        if (!active) return;
        prepared.add(chapter.href);
      }
      const initialChapter = content.chapters[index];
      if (initialChapter && !prepared.has(initialChapter.href)) {
        await ensureTextChapter(path, format, initialChapter);
        if (!active) return;
        prepared.add(initialChapter.href);
      }
      chapterPages.current = Array(content.chapters.length).fill(0);
      nextUnprocessedChapterRef.current = content.chapters.findIndex((chapter) => !prepared.has(chapter.href));
      if (nextUnprocessedChapterRef.current < 0) {
        nextUnprocessedChapterRef.current = content.chapters.length;
      }
      chapterPreparationQueue.current = Promise.resolve();
      setCachedBookPath(path);
      const startPage = initialPage;
      setChapters(content.chapters);
      setReadyChapterHrefs(prepared);
      setOutline(content.outline);
      setChapterIndex(index);
      chapterIndexRef.current = index;
      setPageCount(1);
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
  }, [book, preferences !== null]);

  useEffect(() => {
    webViewRef.current?.injectJavaScript(initialSettingsScript);
  }, [initialSettingsScript]);

  const processNextUnprocessedChapter = useCallback(() => {
    const format = book.format === 'pdf' ? null : book.format;
    if (!cachedBookPath || !format) return;

    let index = nextUnprocessedChapterRef.current;
    while (index < chapters.length && readyChapterHrefs.has(chapters[index].href)) index += 1;
    if (index >= chapters.length) {
      nextUnprocessedChapterRef.current = chapters.length;
      return;
    }
    nextUnprocessedChapterRef.current = index + 1;
    const chapter = chapters[index];
    chapterPreparationQueue.current = chapterPreparationQueue.current
      .catch(() => undefined)
      .then(() => ensureTextChapter(cachedBookPath, format, chapter))
      .then(() => {
        setReadyChapterHrefs((ready) => new Set([...ready, chapter.href]));
      })
      .catch((error: unknown) => {
        console.warn('Could not prepare the next book chapter.', error);
      });
  }, [book.format, cachedBookPath, chapters, readyChapterHrefs]);

  const openChapter = useCallback((index: number, targetPage: number, href?: string) => {
    if (transitionRef.current || index < 0 || index >= chapters.length) return;
    processNextUnprocessedChapter();
    transitionRef.current = true;
    chapterNeedsReveal.current = true;
    setChapterPositioning(true);
    pageOpacity.setValue(0);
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
  }, [chapters, onLocationChange, pageOpacity, persistPage, processNextUnprocessedChapter]);

  useEffect(() => {
    if (previousNavigationRequest.current === navigationRequest) return;
    previousNavigationRequest.current = navigationRequest;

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
  }, [chapters, initialHref, navigationRequest, openChapter, pageCount, showPage]);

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

  const chapterWeights = chapters.map((chapter) => Math.max(1, chapter.weight));
  const totalBookWeight = chapterWeights.reduce((total, weight) => total + weight, 0);
  const currentChapterWeight = chapterWeights[chapterIndex] ?? 1;
  const currentChapterPages = chapterPages.current[chapterIndex] > 0
    ? chapterPages.current[chapterIndex]
    : Math.max(1, Math.ceil(currentChapterWeight / 1800));
  const chapterProgress = currentChapterPages > 1
    ? Math.max(0, Math.min(1, (page - 1) / (currentChapterPages - 1)))
    : chapterIndex === chapters.length - 1 ? 1 : 0;
  const bookProgress = totalBookWeight > 0
    ? (chapterWeights.slice(0, chapterIndex).reduce((total, weight) => total + weight, 0) +
      currentChapterWeight * chapterProgress) / totalBookWeight
    : 0;
  const seekBookProgress = useCallback((value: number) => {
    if (chapters.length === 0 || totalBookWeight === 0) return;
    const target = Math.max(0, Math.min(1, value)) * totalBookWeight;
    let offset = 0;
    let index = chapters.length - 1;
    for (let candidate = 0; candidate < chapterWeights.length; candidate++) {
      const nextOffset = offset + chapterWeights[candidate];
      if (target < nextOffset || candidate === chapterWeights.length - 1) {
        index = candidate;
        break;
      }
      offset = nextOffset;
    }
    const chapterFraction = Math.max(0, Math.min(1, (target - offset) / chapterWeights[index]));
    const estimatedPages = chapterPages.current[index] || Math.max(1, Math.ceil(chapterWeights[index] / 1800));
    const targetPage = 1 + Math.round(chapterFraction * Math.max(0, estimatedPages - 1));
    if (index === chapterIndexRef.current) showPage(targetPage, chapterPages.current[index] || estimatedPages, true);
    else openChapter(index, targetPage);
  }, [chapterWeights, chapters.length, openChapter, showPage, totalBookWeight]);

  const onTextMessage = useCallback((event: { nativeEvent: { data: string } }) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as {
        page?: number; pages?: number; commit?: boolean; ready?: boolean; swipe?: -1 | 1;
        toggle?: boolean; navigate?: string; href?: string; selection?: string;
        highlighted?: boolean; highlightError?: boolean;
      };
      const index = chapterIndexRef.current;
      if (message.href && message.href !== chapters[index]?.href) return;
      if (message.selection?.trim()) {
        setSelectedText(message.selection);
        return;
      }
      if (message.highlighted) {
        setSelectedText(null);
        return;
      }
      if (message.highlightError) {
        Alert.alert('Could not highlight text', 'Select the text again and try once more.');
        return;
      }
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
          : `window.PageReader.go(${targetPage === -1 ? message.pages : targetPage ?? pageRef.current},true)`;
        webViewRef.current?.injectJavaScript(
          `if(window.PageReader){${command}}true;`,
        );
        transitionRef.current = false;
        return;
      }
      if (message.toggle) {
        transitionRef.current = false;
        setControlsVisible((visible) => !visible);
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
        if (href) onLocationChange(href);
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

  const readerAvailable = !!currentChapter;
  const progressPercent = Math.round(bookProgress * 100);
  const searchSelection = async () => {
    if (!selectedText) return;
    try {
      await Linking.openURL(`https://www.google.com/search?q=${encodeURIComponent(selectedText.trim())}`);
      setSelectedText(null);
    } catch (error) {
      console.warn('Could not open the selected-text search.', error);
      Alert.alert('Could not open browser', 'Please try searching the selected text again.');
    }
  };
  const highlightSelection = () => {
    if (!selectedText) return;
    const expectedText = JSON.stringify(selectedText);
    const currentHref = JSON.stringify(currentChapter?.href ?? '');
    webViewRef.current?.injectJavaScript(
      `if(window.PageReader){window.PageReader.highlight(${expectedText});}else{window.ReactNativeWebView.postMessage(JSON.stringify({highlightError:true,href:${currentHref}}));}true;`,
    );
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.background, display: active ? 'flex' : 'none' }]}>
      <NavigationBar hidden={!active || !controlsVisible} />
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
          top: 0,
          bottom: 0,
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
              onError={({ nativeEvent }) => {
                console.warn('Could not load book chapter in the reader.', nativeEvent.description);
                setChapterError('This chapter could not be displayed.');
                transitionRef.current = false;
                revealPositionedChapter();
                Alert.alert('Could not open chapter', 'Please try opening this chapter again.');
              }}
              onLoadStart={() => {
                chapterNeedsReveal.current = true;
                setChapterPositioning(true);
                pageOpacity.setValue(0);
              }}
            />
          ) : chapterError ? (
            <View style={styles.loading}><Text style={{ color: colors.textSecondary }}>{chapterError}</Text></View>
          ) : (
            <View style={styles.loading}><ActivityIndicator size="large" color={colors.accent} /></View>
          )}
          {chapterPositioning && (
            <View pointerEvents="none" style={[styles.chapterPositioning, { backgroundColor: readerTheme.background }]}>
              <ActivityIndicator size="large" color={colors.accent} />
            </View>
          )}
        </Animated.View>
      ) : (
        <View style={styles.loading}><Text style={{ color: colors.textSecondary }}>This book could not be rendered.</Text></View>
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
                <Pressable accessibilityLabel="Book outline" onPress={() => onOutline(outline)} style={styles.actionButton}>
                  <MaterialCommunityIcons name="format-list-bulleted" size={20} color={colors.textSecondary} />
                </Pressable>
                <Pressable accessibilityLabel="Reader settings" onPress={onSettings} style={styles.actionButton}>
                  <MaterialCommunityIcons name="cog-outline" size={20} color={colors.textSecondary} />
                </Pressable>
              </View>
              <Slider
                accessibilityLabel="Book progress"
                style={styles.progressSlider}
                minimumValue={0}
                maximumValue={1000}
                step={1}
                value={progressSliderValue ?? progressPercent * 10}
                onValueChange={setProgressSliderValue}
                onSlidingComplete={(value) => {
                  setProgressSliderValue(null);
                  seekBookProgress(value / 1000);
                }}
                minimumTrackTintColor={colors.accent}
                maximumTrackTintColor={colors.border}
                thumbTintColor={colors.accent}
              />
              <Text accessibilityLabel={`Book progress ${progressPercent} percent`} style={[styles.pageCount, { color: colors.textSecondary }]}>
                {`${progressPercent}%`}
              </Text>
            </View>
          )}
        </>
      )}
      <Modal
        transparent
        animationType="fade"
        visible={active && selectedText !== null}
        onRequestClose={() => setSelectedText(null)}
      >
        <Pressable style={styles.selectionScrim} onPress={() => setSelectedText(null)}>
          <Pressable style={[styles.selectionSheet, { backgroundColor: colors.surface }]} onPress={() => undefined}>
            <Text style={[styles.selectionTitle, { color: colors.text }]}>Selected text</Text>
            <Text style={[styles.selectionPreview, { color: colors.textSecondary }]} numberOfLines={5}>
              {selectedText}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={highlightSelection}
              style={[styles.selectionAction, { backgroundColor: '#ffeb3b' }]}
            >
              <MaterialCommunityIcons name="marker" size={20} color="#453c00" />
              <Text style={styles.highlightText}>Highlight yellow</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void searchSelection()}
              style={[styles.selectionAction, { backgroundColor: colors.accent }]}
            >
              <MaterialCommunityIcons name="magnify" size={20} color="#fff" />
              <Text style={styles.searchText}>Search Google</Text>
            </Pressable>
            <Pressable onPress={() => setSelectedText(null)} style={styles.selectionCancel}>
              <Text style={[styles.selectionCancelText, { color: colors.textSecondary }]}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  readerArea: { position: 'absolute', left: 0, right: 0 },
  chapterPositioning: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  webView: { flex: 1, backgroundColor: '#fffefa' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pdfUnavailable: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36 },
  pdfUnavailableTitle: { fontSize: 18, fontWeight: '600', textAlign: 'center' },
  pdfUnavailableText: { fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 10 },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center' },
  topButton: { width: 40, height: 42, justifyContent: 'center', alignItems: 'center' },
  bookTitle: { flex: 1, fontSize: 14, fontWeight: '600', textAlign: 'center', marginHorizontal: 8 },
  topSpacer: { width: 77 },
  actionButton: { width: 37, height: 42, justifyContent: 'center', alignItems: 'center' },
  bottomBar: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 2, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 },
  bottomActions: { flexDirection: 'row', alignItems: 'center' },
  progressSlider: { flex: 1, height: 40, marginHorizontal: 5 },
  pageCount: { width: 38, textAlign: 'right', fontSize: 12, fontVariant: ['tabular-nums'] },
  selectionScrim: { flex: 1, justifyContent: 'center', paddingHorizontal: 24, backgroundColor: 'rgba(22,31,26,0.48)' },
  selectionSheet: { borderRadius: 22, padding: 22 },
  selectionTitle: { fontSize: 19, fontWeight: '700' },
  selectionPreview: { fontSize: 15, lineHeight: 22, marginTop: 12, marginBottom: 18 },
  selectionAction: { minHeight: 49, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 9, borderRadius: 13, marginTop: 9 },
  highlightText: { color: '#453c00', fontSize: 15, fontWeight: '600' },
  searchText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  selectionCancel: { height: 45, justifyContent: 'center', alignItems: 'center', marginTop: 5 },
  selectionCancelText: { fontSize: 15, fontWeight: '600' },
});
