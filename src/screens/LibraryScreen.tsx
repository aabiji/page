import { Folder, Plus, Trash2, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../appTheme';
import { APP_FONT } from '../appTypography';
import { BookTile } from '../components/BookTile';
import {
  deleteBook,
  folderLabel,
  getCachedBooks,
  listBooks,
  loadBookCover,
  loadBookMetadata,
  loadReadingProgressPercent,
} from '../storage';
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
  const insets = useSafeAreaInsets();
  const [books, setBooks] = useState<Book[]>([]);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<Book | null>(null);
  const [foldersVisible, setFoldersVisible] = useState(false);
  const coverGeneration = useRef(0);

  const refresh = useCallback(async () => {
    if (!getCachedBooks(folderUris)) setLoading(true);
    try {
      const [nextBooks, nextProgress] = await Promise.all([listBooks(folderUris), loadReadingProgressPercent()]);
      setBooks(nextBooks);
      setProgress(nextProgress);
      setLoading(false);

      const generation = ++coverGeneration.current;
      setTimeout(() => {
        void (async () => {
          for (const book of nextBooks) {
            if (generation !== coverGeneration.current) return;
            if (book.format === 'epub') {
              try {
                const metadata = await loadBookMetadata(book);
                if (generation === coverGeneration.current) {
                  setBooks((current) => current.map((item) =>
                    item.uri === book.uri ? { ...item, ...metadata } : item,
                  ));
                }
              } catch (error) {
                console.warn('Could not read EPUB metadata.', book.title, error);
              }
            }
            if (book.format === 'mobi' || book.cover) continue;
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
        <Image source={require('../../assets/images/splash-light.png')} style={styles.logo} resizeMode="contain" />
        <Pressable
          accessibilityLabel="Add books"
          accessibilityRole="button"
          onPress={() => setFoldersVisible(true)}
          style={({ pressed }) => [styles.addBooksButton, pressed && { opacity: 0.72 }]}
        >
          <Plus size={24} color={colors.accent} />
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
          renderItem={({ item }) => (
            <BookTile
              book={item}
              colors={colors}
              progressPercent={Math.round((progress[item.uri] ?? 0) * 100)}
              onOpen={() => onOpenBook(item)}
              onDelete={() => setPendingDelete(item)}
            />
          )}
          refreshing={loading}
          onRefresh={() => void refresh()}
        />
      )}
      <Modal transparent animationType="slide" statusBarTranslucent navigationBarTranslucent visible={pendingDelete !== null} onRequestClose={() => setPendingDelete(null)}>
        <Pressable style={styles.scrim} onPress={() => setPendingDelete(null)}>
          <Pressable style={[styles.sheet, { backgroundColor: colors.background, paddingBottom: Math.max(30, insets.bottom) }]} onPress={() => undefined}>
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
      <Modal transparent animationType="fade" statusBarTranslucent navigationBarTranslucent visible={foldersVisible} onRequestClose={() => setFoldersVisible(false)}>
        <Pressable style={styles.scrim} onPress={() => setFoldersVisible(false)}>
          <Pressable style={[styles.folderSheet, { backgroundColor: colors.background, paddingBottom: Math.max(24, insets.bottom) }]} onPress={() => undefined}>
            <View style={styles.folderHeader}>
              <Text style={[styles.sheetTitle, { color: colors.text }]}>Book folders</Text>
              <Pressable
                accessibilityLabel="Close folders"
                onPress={() => setFoldersVisible(false)}
                style={({ pressed }) => [styles.closeButton, pressed && { backgroundColor: colors.surfaceMuted }]}
              >
                <X size={22} color={colors.textSecondary} />
              </Pressable>
            </View>
            <FlatList
              data={folderUris}
              keyExtractor={(uri) => uri}
              renderItem={({ item }) => (
                <View style={styles.folderRow}>
                  <Folder size={21} color={colors.accent} />
                  <Text style={[styles.folderName, { color: colors.textSecondary }]} numberOfLines={2}>{folderLabel(item)}</Text>
                  <Pressable
                    accessibilityLabel={`Remove ${folderLabel(item)}`}
                    onPress={() => onRemoveFolder(item)}
                    style={({ pressed }) => [styles.removeFolder, pressed && { backgroundColor: colors.surfaceMuted }]}
                  >
                    <Trash2 size={21} color={colors.danger} />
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
                <Text style={[styles.addFolderText, { color: pressed ? colors.text : colors.background }]}>Add folder</Text>
              )}
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { paddingHorizontal: 24, paddingTop: 10, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  logo: { width: 150, height: 56, transform: [{ translateX: -18 }, { translateY: -9 }] },
  addBooksButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  grid: { paddingHorizontal: 22, paddingBottom: 30 },
  row: { justifyContent: 'space-between' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 42, paddingBottom: 50 },
  emptyTitle: { fontFamily: APP_FONT.semibold, fontSize: 18, textAlign: 'center' },
  scrim: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: 'rgba(10,4,20,0.82)' },
  sheet: { width: '100%', maxWidth: 560, paddingHorizontal: 25, paddingTop: 24 },
  sheetTitle: { fontFamily: APP_FONT.bold, fontSize: 23 },
  sheetText: { fontFamily: APP_FONT.regular, fontSize: 15, lineHeight: 21, marginTop: 9, marginBottom: 23 },
  deleteButton: { height: 48, justifyContent: 'center', alignItems: 'center' },
  deleteText: { fontFamily: APP_FONT.semibold, fontSize: 15 },
  cancelButton: { height: 44, justifyContent: 'center', alignItems: 'center', marginTop: 7 },
  cancelText: { fontFamily: APP_FONT.semibold, fontSize: 15 },
  folderSheet: { width: '100%', maxWidth: 560, maxHeight: '88%', paddingHorizontal: 22, paddingTop: 20 },
  folderHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  closeButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  folderRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12 },
  folderName: { flex: 1, fontFamily: APP_FONT.regular, fontSize: 15 },
  removeFolder: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  addFolderButton: { height: 46, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 9, marginTop: 16 },
  addFolderText: { fontFamily: APP_FONT.semibold, fontSize: 15 },
});
