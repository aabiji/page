import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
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
import { BookTile } from '../components/BookTile';
import { deleteBook, listBooks, loadProgress } from '../storage';
import type { Book } from '../types';
import { READER_PAGE_COUNT } from '../types';

type Props = {
  folderUri: string;
  onSettings: () => void;
  onOpenBook: (book: Book) => void;
  refreshToken: number;
};

export function LibraryScreen({ folderUri, onSettings, onOpenBook, refreshToken }: Props) {
  const [books, setBooks] = useState<Book[]>([]);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<Book | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [nextBooks, nextProgress] = await Promise.all([listBooks(folderUri), loadProgress()]);
      setBooks(nextBooks);
      setProgress(nextProgress);
    } catch (error) {
      Alert.alert('Could not open this folder', 'Check that Page still has access to the selected folder, then choose it again in Settings.');
      console.warn('Could not read the selected books folder.', error);
    } finally {
      setLoading(false);
    }
  }, [folderUri]);

  useEffect(() => { void refresh(); }, [refresh, refreshToken]);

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
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <View>
          <Text style={styles.eyebrow}>YOUR LIBRARY</Text>
          <Text style={styles.heading}>Books</Text>
        </View>
        <Pressable accessibilityLabel="Settings" accessibilityRole="button" onPress={onSettings} style={styles.settingsButton}>
          <MaterialCommunityIcons name="cog-outline" size={23} color="#3c5147" />
        </Pressable>
      </View>
      {loading ? (
        <View style={styles.center}><ActivityIndicator color="#3f6555" /></View>
      ) : books.length === 0 ? (
        <View style={styles.empty}>
          <View style={styles.emptyIcon}><MaterialCommunityIcons name="book-open-page-variant-outline" size={30} color="#688476" /></View>
          <Text style={styles.emptyTitle}>A little room for a good story</Text>
          <Text style={styles.emptyText}>Add EPUB, MOBI, or PDF files to your selected folder and they’ll appear here.</Text>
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
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <View style={styles.handle} />
            <Text style={styles.sheetTitle}>Remove this book?</Text>
            <Text style={styles.sheetText}>
              “{pendingDelete?.title}” will be deleted from your device. This can’t be undone.
            </Text>
            <Pressable onPress={() => void confirmDelete()} style={styles.deleteButton}>
              <Text style={styles.deleteText}>Delete book</Text>
            </Pressable>
            <Pressable onPress={() => setPendingDelete(null)} style={styles.cancelButton}>
              <Text style={styles.cancelText}>Keep book</Text>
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
