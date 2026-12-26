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
import { deleteBook, folderLabel, getCachedBooks, listBooks, loadBookCover, loadProgress } from '../storage';
import type { Book } from '../types';

type Props = {
  folderUris: string[];
  onAddFolder: () => void;
  onRemoveFolder: (uri: string) => void;
  onOpenBook: (book: Book) => void;
  refreshToken: number;
};

export function LibraryScreen({ folderUris, onAddFolder, onRemoveFolder, onOpenBook, refreshToken }: Props) {
  const { colors } = useAppTheme();
  const [books, setBooks] = useState<Book[]>([]);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<Book | null>(null);
  const [foldersVisible, setFoldersVisible] = useState(false);
  const coverGeneration = useRef(0);

  const refresh = useCallback(async () => {
    if (!getCachedBooks(folderUris)) setLoading(true);
    try {
      const [nextBooks, nextProgress] = await Promise.all([listBooks(folderUris), loadProgress()]);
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
      Alert.alert('Could not open book folders', 'Check that Page still has access to the selected folders, then choose them again.');
      console.warn('Could not read the selected books folders.', error);
    } finally {
      setLoading(false);
    }
  }, [folderUris]);

  useEffect(() => {
    const cachedBooks = getCachedBooks(folderUris);
    if (cachedBooks) {
      setBooks(cachedBooks);
      setLoading(false);
    }
    void refresh();
    return () => { coverGeneration.current += 1; };
  }, [folderUris, refresh, refreshToken]);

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
        <Pressable
          accessibilityLabel="Manage book folders"
          accessibilityRole="button"
          onPress={() => setFoldersVisible(true)}
          style={({ pressed }) => [styles.settingsButton, { backgroundColor: pressed ? colors.border : colors.surfaceMuted }]}
        >
          <MaterialCommunityIcons name="folder-multiple-outline" size={23} color={colors.textSecondary} />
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
              page={progress[item.uri] ?? 1}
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
            <Pressable
              onPress={() => void confirmDelete()}
              style={({ pressed }) => [styles.deleteButton, { backgroundColor: pressed ? colors.accentMuted : colors.danger }]}
            >
              {({ pressed }) => (
                <Text style={[styles.deleteText, { color: pressed ? colors.text : '#fff' }]}>Delete book</Text>
              )}
            </Pressable>
            <Pressable
              onPress={() => setPendingDelete(null)}
              style={({ pressed }) => [styles.cancelButton, pressed && { backgroundColor: colors.surfaceMuted }]}
            >
              <Text style={[styles.cancelText, { color: colors.textSecondary }]}>Keep book</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
      <Modal transparent animationType="slide" visible={foldersVisible} onRequestClose={() => setFoldersVisible(false)}>
        <Pressable style={styles.scrim} onPress={() => setFoldersVisible(false)}>
          <Pressable style={[styles.folderSheet, { backgroundColor: colors.surface }]} onPress={() => undefined}>
            <View style={styles.handle} />
            <View style={styles.folderHeader}>
              <Text style={[styles.sheetTitle, { color: colors.text }]}>Book folders</Text>
              <Pressable
                accessibilityLabel="Close folders"
                onPress={() => setFoldersVisible(false)}
                style={({ pressed }) => [styles.closeButton, pressed && { backgroundColor: colors.surfaceMuted }]}
              >
                <MaterialCommunityIcons name="close" size={22} color={colors.textSecondary} />
              </Pressable>
            </View>
            <FlatList
              data={folderUris}
              keyExtractor={(uri) => uri}
              renderItem={({ item }) => (
                <View style={[styles.folderRow, { borderBottomColor: colors.border }]}>
                  <MaterialCommunityIcons name="folder-outline" size={21} color={colors.accent} />
                  <Text style={[styles.folderName, { color: colors.textSecondary }]} numberOfLines={2}>{folderLabel(item)}</Text>
                  <Pressable
                    accessibilityLabel={`Remove ${folderLabel(item)}`}
                    onPress={() => onRemoveFolder(item)}
                    style={({ pressed }) => [styles.removeFolder, pressed && { backgroundColor: colors.surfaceMuted }]}
                  >
                    <MaterialCommunityIcons name="delete-outline" size={21} color={colors.danger} />
                  </Pressable>
                </View>
              )}
            />
            <Pressable
              accessibilityRole="button"
              onPress={onAddFolder}
              style={({ pressed }) => [
                styles.addFolderButton,
                { backgroundColor: pressed ? colors.accentMuted : colors.accent },
              ]}
            >
              {({ pressed }) => (
                <>
                  <MaterialCommunityIcons name="folder-plus-outline" size={20} color={pressed ? colors.text : '#fff'} />
                  <Text style={[styles.addFolderText, { color: pressed ? colors.text : '#fff' }]}>Add folder</Text>
                </>
              )}
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f7f2' },
  header: { paddingHorizontal: 24, paddingTop: 10, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heading: { color: '#25312c', fontSize: 18, fontWeight: '600', letterSpacing: -0.3, marginTop: 4 },
  settingsButton: { width: 40, height: 40, borderRadius: 4, backgroundColor: '#e9eee9', alignItems: 'center', justifyContent: 'center' },
  grid: { paddingHorizontal: 22, paddingBottom: 30 },
  row: { justifyContent: 'space-between' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 42, paddingBottom: 50 },
  emptyTitle: { color: '#34483e', fontSize: 18, fontWeight: '600', textAlign: 'center' },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(22,31,26,0.38)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 6, borderTopRightRadius: 6, paddingHorizontal: 25, paddingTop: 12, paddingBottom: 30 },
  handle: { width: 38, height: 4, borderRadius: 3, backgroundColor: '#d9dfdb', alignSelf: 'center', marginBottom: 23 },
  sheetTitle: { color: '#26352d', fontSize: 21, fontWeight: '700' },
  sheetText: { color: '#7b8780', fontSize: 14, lineHeight: 21, marginTop: 9, marginBottom: 23 },
  deleteButton: { height: 48, backgroundColor: '#a74f43', borderRadius: 4, justifyContent: 'center', alignItems: 'center' },
  deleteText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  cancelButton: { height: 44, borderRadius: 4, justifyContent: 'center', alignItems: 'center', marginTop: 7 },
  cancelText: { color: '#506057', fontSize: 15, fontWeight: '600' },
  folderSheet: { backgroundColor: '#fff', maxHeight: '80%', borderTopLeftRadius: 6, borderTopRightRadius: 6, paddingHorizontal: 22, paddingTop: 12, paddingBottom: 24 },
  folderHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  closeButton: { width: 40, height: 40, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  folderRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, gap: 12 },
  folderName: { flex: 1, fontSize: 14 },
  removeFolder: { width: 40, height: 40, borderRadius: 4, justifyContent: 'center', alignItems: 'center' },
  addFolderButton: { height: 46, borderRadius: 4, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 9, marginTop: 16 },
  addFolderText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
