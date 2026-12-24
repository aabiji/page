import { MaterialCommunityIcons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import { useKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  Dimensions,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { GestureResponderEvent } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { saveBookProgress } from '../storage';
import { READER_PAGE_COUNT, type Book } from '../types';

type Props = {
  book: Book;
  initialPage: number;
  onBack: () => void;
  onOutline: () => void;
  onSettings: () => void;
  onPageChange: (page: number) => void;
};

export function ReaderScreen({ book, initialPage, onBack, onOutline, onSettings, onPageChange }: Props) {
  useKeepAwake();
  const [page, setPage] = useState(Math.min(Math.max(initialPage, 1), READER_PAGE_COUNT));
  const pageRef = useRef(page);
  const [controlsVisible, setControlsVisible] = useState(true);

  const updatePage = useCallback((value: number) => {
    const nextPage = Math.min(Math.max(Math.round(value), 1), READER_PAGE_COUNT);
    setPage(nextPage);
    pageRef.current = nextPage;
    onPageChange(nextPage);
  }, [onPageChange]);

  const persistPage = useCallback(async (value: number) => {
    try {
      await saveBookProgress(book.uri, value);
    } catch (error) {
      console.warn('Could not save reading progress.', error);
      Alert.alert('Progress not saved', 'Page could not save your latest reading position.');
    }
  }, [book.uri]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);

  const responder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) =>
        Math.abs(gesture.dx) > 28 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.2,
      onPanResponderRelease: (_, gesture) => {
        if (Math.abs(gesture.dx) < 40) return;
        const nextPage = Math.min(Math.max(pageRef.current + (gesture.dx < 0 ? 1 : -1), 1), READER_PAGE_COUNT);
        updatePage(nextPage);
        void persistPage(nextPage);
      },
    }),
  ).current;

  const handleTap = (event: GestureResponderEvent) => {
    const { locationX, locationY } = event.nativeEvent;
    const { width, height } = Dimensions.get('window');
    if (locationY > height - 140) {
      if (locationX < width * 0.35) {
        updatePage(pageRef.current - 1);
        void persistPage(pageRef.current);
      } else if (locationX > width * 0.65) {
        updatePage(pageRef.current + 1);
        void persistPage(pageRef.current);
      } else {
        setControlsVisible((visible) => !visible);
      }
      return;
    }
    setControlsVisible((visible) => !visible);
  };

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <Pressable style={styles.pageArea} onPress={handleTap} {...responder.panHandlers}>
        <View style={styles.page}>
          <View style={styles.pageTopline}>
            <Text style={styles.pageCategory}>{book.format.toUpperCase()} EDITION</Text>
            <View style={styles.pageRule} />
          </View>
          <Text style={styles.chapter}>A quiet place to begin</Text>
          <Text style={styles.body}>
            Every story begins somewhere. Sometimes it is a faraway place, a curious
            question, or simply the turning of a page. Here, there is nothing to hurry
            toward. Take a moment, settle in, and let the words find their own pace.
          </Text>
          <Text style={styles.body}>
            The best journeys make room for small discoveries along the way. A detail
            noticed, a thought that lingers, a sentence worth reading twice. This is
            your time, and the next page is waiting whenever you are ready.
          </Text>
          <Text style={styles.pageNumber}>{page}</Text>
        </View>
      </Pressable>
      {controlsVisible && (
        <>
          <View style={styles.topBar} pointerEvents="box-none">
            <Pressable accessibilityLabel="Back to books" onPress={onBack} style={styles.topButton}>
              <MaterialCommunityIcons name="arrow-left" size={23} color="#31443a" />
            </Pressable>
            <Text style={styles.bookTitle} numberOfLines={1}>{book.title}</Text>
            <View style={styles.actions}>
              <Pressable accessibilityLabel="Book outline" onPress={onOutline} style={styles.actionButton}>
                <MaterialCommunityIcons name="format-list-bulleted" size={21} color="#31443a" />
              </Pressable>
              <Pressable accessibilityLabel="Reader settings" onPress={onSettings} style={styles.actionButton}>
                <MaterialCommunityIcons name="cog-outline" size={21} color="#31443a" />
              </Pressable>
              {(book.format === 'pdf' || book.format === 'mobi') && (
                <Pressable
                  accessibilityLabel="Zoom is locked"
                  onPress={() => Alert.alert('Zoom controls', 'Zooming will be available when the book renderer is connected.')}
                  style={styles.actionButton}
                >
                  <MaterialCommunityIcons name="lock-outline" size={20} color="#31443a" />
                </Pressable>
              )}
            </View>
          </View>
          <View style={styles.bottomBar}>
            <Text style={styles.pageLabel}>{page}</Text>
            <Slider
              accessibilityLabel="Reading progress"
              minimumValue={1}
              maximumValue={READER_PAGE_COUNT}
              step={1}
              value={page}
              onValueChange={updatePage}
              onSlidingComplete={(value) => void persistPage(Math.round(value))}
              minimumTrackTintColor="#63816f"
              maximumTrackTintColor="#d9dfda"
              thumbTintColor="#3f6555"
              style={styles.slider}
            />
            <Text style={styles.pageLabel}>{READER_PAGE_COUNT}</Text>
          </View>
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f5ee' },
  pageArea: { flex: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 30 },
  page: { minHeight: '80%', backgroundColor: '#fffefa', paddingHorizontal: 29, paddingTop: 35, paddingBottom: 25, borderRadius: 4, elevation: 2, shadowColor: '#786f5e', shadowOpacity: 0.08, shadowRadius: 13, shadowOffset: { width: 0, height: 3 } },
  pageTopline: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pageCategory: { color: '#98a098', fontSize: 9, letterSpacing: 1.4 },
  pageRule: { flex: 1, height: 1, backgroundColor: '#e9e8df' },
  chapter: { color: '#38473d', fontFamily: 'serif', fontSize: 24, lineHeight: 32, marginTop: 43, marginBottom: 22 },
  body: { color: '#4e5149', fontFamily: 'serif', fontSize: 17, lineHeight: 29, marginBottom: 17 },
  pageNumber: { color: '#9ba198', fontFamily: 'serif', textAlign: 'center', marginTop: 'auto', paddingTop: 23, fontSize: 12 },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, minHeight: 59, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,254,250,0.96)' },
  topButton: { width: 40, height: 42, justifyContent: 'center', alignItems: 'center' },
  bookTitle: { flex: 1, color: '#34433a', fontSize: 14, fontWeight: '600', textAlign: 'center', marginHorizontal: 8 },
  actions: { flexDirection: 'row', alignItems: 'center' },
  actionButton: { width: 37, height: 42, justifyContent: 'center', alignItems: 'center' },
  bottomBar: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 67, backgroundColor: 'rgba(255,254,250,0.97)', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 19, gap: 10 },
  pageLabel: { color: '#66736b', fontSize: 12, minWidth: 25, textAlign: 'center' },
  slider: { flex: 1, height: 35 },
});
