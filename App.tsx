import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { ReaderScreen } from './src/screens/ReaderScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { SetupScreen } from './src/screens/SetupScreen';
import { loadBookLocation, loadBooksFolder, loadProgress, saveBooksFolder } from './src/storage';
import type { Book, Screen } from './src/types';

export default function App() {
  const [screen, setScreen] = useState<Screen | null>(null);
  const [folderUri, setFolderUri] = useState<string | null>(null);
  const [readerPage, setReaderPage] = useState(1);
  const [readerHref, setReaderHref] = useState<string | undefined>();
  const [refreshToken, setRefreshToken] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    loadBooksFolder().then((uri) => {
      if (active) {
        setFolderUri(uri);
        setScreen(uri ? { name: 'library' } : { name: 'setup' });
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
      if (screen?.name === 'settings') {
        setScreen({ name: 'library' });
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
      await saveBooksFolder(result.directoryUri);
      setFolderUri(result.directoryUri);
      setRefreshToken((token) => token + 1);
      setScreen({ name: 'library' });
    } catch (error) {
      console.warn('Could not choose a books folder.', error);
      Alert.alert('Could not select folder', 'Please try choosing your book folder again.');
    } finally {
      setBusy(false);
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
      <StatusBar style={screen?.name === 'reader' ? 'dark' : 'dark'} />
      {screen === null ? (
        <View style={styles.loading}><ActivityIndicator size="large" color="#3f6555" /></View>
      ) : screen.name === 'setup' ? (
        <SetupScreen onSelectFolder={() => void chooseFolder()} busy={busy} />
      ) : screen.name === 'library' && folderUri ? (
        <LibraryScreen
          folderUri={folderUri}
          refreshToken={refreshToken}
          onSettings={() => setScreen({ name: 'settings' })}
          onOpenBook={(book) => void openBook(book)}
        />
      ) : screen.name === 'settings' && folderUri ? (
        <SettingsScreen
          folderUri={folderUri}
          onBack={() => setScreen({ name: 'library' })}
          onSelectFolder={() => void chooseFolder()}
        />
      ) : screen.name === 'reader' ? (
        <ReaderScreen
          book={screen.book}
          initialPage={readerPage}
          initialHref={readerHref}
          onBack={() => setScreen({ name: 'library' })}
          onOutline={(outline) => setScreen({ name: 'outline', book: screen.book, outline })}
          onSettings={() => setScreen({ name: 'readerSettings', book: screen.book })}
          onPageChange={setReaderPage}
        />
      ) : screen.name === 'outline' ? (
        <SafeAreaView style={styles.readerPage}>
          <View style={styles.outlineHeader}>
            <Pressable accessibilityLabel="Back to book" onPress={() => setScreen({ name: 'reader', book: screen.book })} style={styles.backButton}>
              <MaterialCommunityIcons name="arrow-left" size={23} color="#34483e" />
            </Pressable>
            <Text style={styles.outlineTitle}>Contents</Text>
            <View style={styles.backButton} />
          </View>
          {screen.outline.length === 0 ? (
            <View style={styles.outlineEmpty}>
              <Text style={styles.outlineMessage}>No contents</Text>
            </View>
          ) : (
            <FlatList
              style={styles.outlineList}
              data={screen.outline}
              keyExtractor={(item, index) => `${item.href ?? item.title}-${index}`}
              contentContainerStyle={styles.outlineContent}
              renderItem={({ item, index }) => (
                <Pressable
                  style={[styles.outlineItem, { paddingLeft: 16 + item.level * 18 }]}
                  onPress={() => {
                    setReaderPage(1);
                    setReaderHref(item.href);
                    setScreen({ name: 'reader', book: screen.book });
                  }}
                >
                  <Text style={styles.outlineItemText} numberOfLines={2}>{item.title}</Text>
                </Pressable>
              )}
            />
          )}
        </SafeAreaView>
      ) : screen.name === 'readerSettings' ? (
        <SafeAreaView style={styles.readerPage}>
          <View style={styles.outlineHeader}>
            <Pressable accessibilityLabel="Back to book" onPress={() => setScreen({ name: 'reader', book: screen.book })} style={styles.backButton}>
              <MaterialCommunityIcons name="arrow-left" size={23} color="#34483e" />
            </Pressable>
            <Text style={styles.outlineTitle}>Reader settings</Text>
            <View style={styles.backButton} />
          </View>
        </SafeAreaView>
      ) : (
        <View style={styles.loading}>
          <Text style={styles.missingFolder}>Choose a book folder to continue.</Text>
          <Pressable onPress={() => setScreen({ name: 'setup' })}><Text style={styles.chooseAgain}>Choose folder</Text></Pressable>
        </View>
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, backgroundColor: '#f7f7f2', alignItems: 'center', justifyContent: 'center' },
  readerPage: { flex: 1, backgroundColor: '#f7f5ee' },
  outlineHeader: { height: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12 },
  backButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  outlineTitle: { color: '#34433a', fontSize: 18, fontWeight: '600' },
  outlineEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 48, paddingBottom: 50 },
  outlineMessage: { color: '#34483e', fontSize: 17, fontWeight: '600', marginTop: 15 },
  outlineList: { flex: 1 },
  outlineContent: { paddingHorizontal: 8 },
  outlineItem: { minHeight: 52, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: '#ebece6', paddingRight: 16 },
  outlineItemText: { color: '#34433a', fontSize: 15, lineHeight: 21 },
  missingFolder: { color: '#506057', fontSize: 15 },
  chooseAgain: { color: '#3f6555', fontSize: 15, fontWeight: '600', marginTop: 12 },
});
