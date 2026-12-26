import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, BackHandler, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from './src/appTheme';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { ReaderScreen } from './src/screens/ReaderScreen';
import { ReaderSettingsScreen } from './src/screens/ReaderSettingsScreen';
import { SetupScreen } from './src/screens/SetupScreen';
import { loadBookLocation, loadBooksFolders, loadProgress, saveBooksFolders } from './src/storage';
import type { Book, Screen } from './src/types';

export default function App() {
  const { colors, isDark } = useAppTheme();
  const screenOpacity = useRef(new Animated.Value(0)).current;
  const [screen, setScreen] = useState<Screen | null>(null);
  const [folderUris, setFolderUris] = useState<string[]>([]);
  const [readerPage, setReaderPage] = useState(1);
  const [readerHref, setReaderHref] = useState<string | undefined>();
  const [readerNavigationRequest, setReaderNavigationRequest] = useState(0);
  const [readerPreferencesRevision, setReaderPreferencesRevision] = useState(0);
  const [refreshToken, setRefreshToken] = useState(0);
  const [busy, setBusy] = useState(false);
  const [readerSystemBarsVisible, setReaderSystemBarsVisible] = useState(true);

  useEffect(() => {
    screenOpacity.setValue(0);
    Animated.timing(screenOpacity, { toValue: 1, duration: 180, useNativeDriver: true }).start();
  }, [screen?.name]);

  useEffect(() => {
    let active = true;
    loadBooksFolders().then((uris) => {
      if (active) {
        setFolderUris(uris);
        setScreen(uris.length ? { name: 'library' } : { name: 'setup' });
      }
    }).catch((error: unknown) => {
      console.warn('Could not restore the selected books folder.', error);
      Alert.alert('Could not load Page', 'Please restart the app and try again.');
      if (active) setScreen({ name: 'setup' });
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen?.name === 'reader') {
        setScreen({ name: 'library' });
        return true;
      }
      if (screen?.name === 'outline' || screen?.name === 'readerSettings') {
        setScreen({ name: 'reader', book: screen.book });
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [screen]);

  const chooseFolder = async () => {
    setBusy(true);
    try {
      const result = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!result.granted) return;
      const nextFolders = [...new Set([...folderUris, result.directoryUri])];
      await saveBooksFolders(nextFolders);
      setFolderUris(nextFolders);
      setRefreshToken((token) => token + 1);
      if (screen?.name === 'setup') setScreen({ name: 'library' });
    } catch (error) {
      console.warn('Could not choose a books folder.', error);
      Alert.alert('Could not select folder', 'Please try choosing your book folder again.');
    } finally {
      setBusy(false);
    }
  };

  const removeFolder = async (uri: string) => {
    const nextFolders = folderUris.filter((folder) => folder !== uri);
    try {
      await saveBooksFolders(nextFolders);
      setFolderUris(nextFolders);
      setRefreshToken((token) => token + 1);
      if (!nextFolders.length) setScreen({ name: 'setup' });
    } catch (error) {
      console.warn('Could not remove the books folder.', error);
      Alert.alert('Could not remove folder', 'Please try again.');
    }
  };

  const openBook = async (book: Book) => {
    try {
      const [progress, location] = await Promise.all([loadProgress(), loadBookLocation(book.uri)]);
      setReaderPage(Math.max(1, Math.round(location?.page ?? progress[book.uri] ?? 1)));
      setReaderHref(location?.href);
      setScreen({ name: 'reader', book });
    } catch (error) {
      console.warn('Could not load reading progress.', error);
      Alert.alert('Could not open book', 'Please try opening this book again.');
    }
  };

  return (
    <SafeAreaProvider>
      <StatusBar
        style={isDark ? 'light' : 'dark'}
        hidden={screen?.name === 'reader' && !readerSystemBarsVisible}
      />
      <Animated.View style={{ flex: 1, opacity: screenOpacity }}>
      {screen === null ? (
        <View style={[styles.loading, { backgroundColor: colors.background }]}><ActivityIndicator size="large" color={colors.accent} /></View>
      ) : screen.name === 'setup' ? (
        <SetupScreen onSelectFolder={() => void chooseFolder()} busy={busy} />
      ) : screen.name === 'library' && folderUris.length > 0 ? (
        <LibraryScreen
          folderUris={folderUris}
          refreshToken={refreshToken}
          onAddFolder={() => void chooseFolder()}
          onRemoveFolder={(uri) => void removeFolder(uri)}
          onOpenBook={(book) => void openBook(book)}
        />
      ) : screen.name === 'reader' || screen.name === 'outline' || screen.name === 'readerSettings' ? (
        <View style={styles.readerContainer}>
          <ReaderScreen
            book={screen.book}
            initialPage={readerPage}
            initialHref={readerHref}
            navigationRequest={readerNavigationRequest}
            preferencesRevision={readerPreferencesRevision}
            active={screen.name === 'reader'}
            onBack={() => setScreen({ name: 'library' })}
            onOutline={(outline) => setScreen({ name: 'outline', book: screen.book, outline })}
            onSettings={() => setScreen({ name: 'readerSettings', book: screen.book })}
            onPageChange={setReaderPage}
            onLocationChange={setReaderHref}
            onSystemBarsVisibilityChange={setReaderSystemBarsVisible}
          />
          {screen.name === 'outline' ? (
            <SafeAreaView style={[styles.readerOverlay, { backgroundColor: colors.background }]}>
              <View style={styles.outlineHeader}>
                <Pressable
                  accessibilityLabel="Back to book"
                  onPress={() => setScreen({ name: 'reader', book: screen.book })}
                  style={({ pressed }) => [styles.backButton, pressed && { backgroundColor: colors.surfaceMuted }]}
                >
                  <MaterialCommunityIcons name="arrow-left" size={23} color={colors.textSecondary} />
                </Pressable>
                <Text style={[styles.outlineTitle, { color: colors.text }]}>Outline</Text>
                <View style={styles.backButton} />
              </View>
              {screen.outline.length === 0 ? (
                <View style={styles.outlineEmpty}>
                  <Text style={[styles.outlineMessage, { color: colors.textSecondary }]}>
                    {screen.book.format === 'pdf' ? 'This PDF does not provide an outline.' : 'No contents'}
                  </Text>
                </View>
              ) : (
                <FlatList
                  style={styles.outlineList}
                  data={screen.outline}
                  keyExtractor={(item, index) => `${item.href ?? item.title}-${index}`}
                  contentContainerStyle={styles.outlineContent}
                  renderItem={({ item }) => (
                    <Pressable
                      disabled={screen.book.format === 'pdf' && item.page <= 0}
                      style={({ pressed }) => [
                        styles.outlineItem,
                        {
                          paddingLeft: 16 + item.level * 18,
                          borderBottomColor: colors.border,
                          backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
                        },
                        screen.book.format === 'pdf' && item.page <= 0 && styles.disabledOutlineItem,
                      ]}
                      onPress={() => {
                        setReaderPage(screen.book.format === 'pdf' ? item.page : 1);
                        setReaderHref(item.href);
                        setReaderNavigationRequest((request) => request + 1);
                        setScreen({ name: 'reader', book: screen.book });
                      }}
                    >
                      <Text style={[styles.outlineItemText, { color: colors.textSecondary }]} numberOfLines={2}>
                        {item.title}
                        {screen.book.format === 'pdf' ? (item.page > 0 ? `  ·  ${item.page}` : '  ·  Page unavailable') : ''}
                      </Text>
                    </Pressable>
                  )}
                />
              )}
            </SafeAreaView>
          ) : screen.name === 'readerSettings' ? (
            <View style={styles.readerOverlay}>
              <ReaderSettingsScreen
                book={screen.book}
                onBack={() => setScreen({ name: 'reader', book: screen.book })}
                onSaved={() => setReaderPreferencesRevision((revision) => revision + 1)}
              />
            </View>
          ) : null}
        </View>
      ) : (
        <View style={[styles.loading, { backgroundColor: colors.background }]}>
          <Text style={[styles.missingFolder, { color: colors.textSecondary }]}>Choose a book folder to continue.</Text>
          <Pressable
            onPress={() => setScreen({ name: 'setup' })}
            style={({ pressed }) => [styles.chooseAgainButton, pressed && { backgroundColor: colors.surfaceMuted }]}
          >
            <Text style={[styles.chooseAgain, { color: colors.accent }]}>Choose folder</Text>
          </Pressable>
        </View>
      )}
      </Animated.View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  readerContainer: { flex: 1 },
  readerOverlay: { ...StyleSheet.absoluteFill },
  outlineHeader: { height: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12 },
  backButton: { width: 40, height: 40, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  outlineTitle: { fontSize: 18, fontWeight: '600' },
  outlineEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 48, paddingBottom: 50 },
  outlineMessage: { fontSize: 17, fontWeight: '600', marginTop: 15 },
  outlineList: { flex: 1 },
  outlineContent: { paddingHorizontal: 8 },
  outlineItem: { minHeight: 52, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth, paddingRight: 16, borderRadius: 4 },
  disabledOutlineItem: { opacity: 0.6 },
  outlineItemText: { fontSize: 15, lineHeight: 21 },
  missingFolder: { fontSize: 15 },
  chooseAgainButton: { borderRadius: 4, paddingHorizontal: 12, paddingVertical: 8, marginTop: 8 },
  chooseAgain: { fontSize: 15, fontWeight: '600' },
});
