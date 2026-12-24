import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../appTheme';
import { BookTile } from '../components/BookTile';
import { deleteBook, getCachedBooks, listBooks, loadBookCover, loadProgress } from '../storage';
import type { Book } from '../types';
import { READER_PAGE_COUNT } from '../types';

type Props = {
  folderUri: string;
  onSettings: () => void;
  onOpenBook: (book: Book) => void;
  refreshToken: number;
};

export function LibraryScreen({ folderUri, onSettings, onOpenBook, refreshToken }: Props) {
  const { colors } = useAppTheme();
  const [books, setBooks] = useState<Book[]>([]);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<Book | null>(null);
  const coverGeneration = useRef(0);

  const refresh = useCallback(async () => {
    if (!getCachedBooks(folderUri)) setLoading(true);
    try {
      const [nextBooks, nextProgress] = await Promise.all([listBooks(folderUri), loadProgress()]);
      setBooks(nextBooks);
      setProgress(nextProgress);
      setLoading(false);

      const generation = ++coverGeneration.current;
      setTimeout(() => {
        void (async () => {
          for (const book of nextBooks) {
            if (generation !== coverGeneration.current) return;
            if (book.format !== 'epub' || book.cover) continue;
            const cover = await loadBookCover(book);
            if (cover && generation === coverGeneration.current) {
              setBooks((current) => current.map((item) =>
                item.uri === book.uri ? { ...item, cover } : item,
              ));
            }
          }
        })();
      });
    } catch (error) {
      Alert.alert('Could not open this folder', 'Check that Page still has access to the selected folder, then choose it again in Settings.');
      console.warn('Could not read the selected books folder.', error);
    } finally {
      setLoading(false);
    }
  }, [folderUri]);

  useEffect(() => {
    const cachedBooks = getCachedBooks(folderUri);
    if (cachedBooks) {
      setBooks(cachedBooks);
      setLoading(false);
    }
    void refresh();
    return () => { coverGeneration.current += 1; };
  }, [folderUri, refresh, refreshToken]);

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await deleteBook(pendingDelete);
      setBooks((current) => current.filter((book) => book.uri !== pendingDelete.uri));
      setPendingDelete(null);
    } catch (error) {
      setPendingDelete(null);
      Alert.alert('Could not delete book', 'The file may have been moved or access may have changed.');
      console.warn('Could not delete book file.', error);
    }
  };

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <Text style={[styles.heading, { color: colors.text }]}>Books</Text>
        <Pressable accessibilityLabel="Settings" accessibilityRole="button" onPress={onSettings} style={[styles.settingsButton, { backgroundColor: colors.surfaceMuted }]}>
          <MaterialCommunityIcons name="cog-outline" size={23} color={colors.textSecondary} />
        </Pressable>
      </View>
      {loading ? (
        <View style={styles.center}><ActivityIndicator color={colors.accent} /></View>
      ) : books.length === 0 ? (
        <View style={styles.empty}>
          <Text style={[styles.emptyTitle, { color: colors.textSecondary }]}>No books found</Text>
        </View>
      ) : (
        <FlatList
          contentContainerStyle={styles.grid}
          data={books}
          keyExtractor={(book) => book.uri}
          numColumns={2}
          columnWrapperStyle={styles.row}
          renderItem={({ item, index }) => (
            <BookTile
              book={item}
              colors={colors}
              index={index}
              progress={Math.round(((progress[item.uri] ?? 1) / READER_PAGE_COUNT) * 100)}
              onOpen={() => onOpenBook(item)}
              onDelete={() => setPendingDelete(item)}
            />
          )}
          refreshing={loading}
          onRefresh={() => void refresh()}
        />
      )}
      <Modal transparent animationType="slide" visible={pendingDelete !== null} onRequestClose={() => setPendingDelete(null)}>
        <Pressable style={styles.scrim} onPress={() => setPendingDelete(null)}>
          <Pressable style={[styles.sheet, { backgroundColor: colors.surface }]} onPress={() => undefined}>
            <View style={styles.handle} />
            <Text style={[styles.sheetTitle, { color: colors.text }]}>Remove this book?</Text>
            <Text style={[styles.sheetText, { color: colors.subtle }]}>
              “{pendingDelete?.title}” will be deleted from your device. This can’t be undone.
            </Text>
            <Pressable onPress={() => void confirmDelete()} style={[styles.deleteButton, { backgroundColor: colors.danger }]}>
              <Text style={styles.deleteText}>Delete book</Text>
            </Pressable>
            <Pressable onPress={() => setPendingDelete(null)} style={styles.cancelButton}>
              <Text style={[styles.cancelText, { color: colors.textSecondary }]}>Keep book</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f7f2' },
  header: { paddingHorizontal: 24, paddingTop: 14, paddingBottom: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  eyebrow: { color: '#88958e', fontSize: 10, fontWeight: '700', letterSpacing: 1.7 },
  heading: { color: '#25312c', fontSize: 31, fontWeight: '700', letterSpacing: -0.8, marginTop: 4 },
  settingsButton: { width: 44, height: 44, borderRadius: 15, backgroundColor: '#e9eee9', alignItems: 'center', justifyContent: 'center' },
  grid: { paddingHorizontal: 22, paddingBottom: 30 },
  row: { justifyContent: 'space-between' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 42, paddingBottom: 50 },
  emptyIcon: { width: 72, height: 72, backgroundColor: '#e6ede7', borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginBottom: 18 },
  emptyTitle: { color: '#34483e', fontSize: 18, fontWeight: '600', textAlign: 'center' },
  emptyText: { color: '#828d86', fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 9 },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(22,31,26,0.38)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 25, borderTopRightRadius: 25, paddingHorizontal: 25, paddingTop: 12, paddingBottom: 30 },
  handle: { width: 38, height: 4, borderRadius: 3, backgroundColor: '#d9dfdb', alignSelf: 'center', marginBottom: 23 },
  sheetTitle: { color: '#26352d', fontSize: 21, fontWeight: '700' },
  sheetText: { color: '#7b8780', fontSize: 14, lineHeight: 21, marginTop: 9, marginBottom: 23 },
  deleteButton: { height: 51, backgroundColor: '#a74f43', borderRadius: 13, justifyContent: 'center', alignItems: 'center' },
  deleteText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  cancelButton: { height: 48, justifyContent: 'center', alignItems: 'center', marginTop: 7 },
  cancelText: { color: '#506057', fontSize: 15, fontWeight: '600' },
});
