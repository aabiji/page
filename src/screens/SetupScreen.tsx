import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type Props = { onSelectFolder: () => void; busy: boolean };

export function SetupScreen({ onSelectFolder, busy }: Props) {
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.brand}>
        <View style={styles.logo}><MaterialCommunityIcons name="book-open-page-variant" size={25} color="#fff" /></View>
        <Text style={styles.brandName}>page</Text>
      </View>
      <View style={styles.content}>
        <View style={styles.art}>
          <MaterialCommunityIcons name="bookshelf" size={55} color="#688476" />
        </View>
        <Text style={styles.title}>Where are your books stored?</Text>
        <Text style={styles.description}>
          Choose a folder on your device. Your books stay right where they are.
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={onSelectFolder}
          style={({ pressed }) => [styles.button, pressed && styles.pressed, busy && styles.disabled]}
        >
          <MaterialCommunityIcons name="folder-open-outline" size={20} color="#fff" />
          <Text style={styles.buttonText}>{busy ? 'Opening folder picker…' : 'Choose a book folder'}</Text>
        </Pressable>
        <Text style={styles.privacy}>Private by design · No uploads, no accounts</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f7f2', paddingHorizontal: 26 },
  brand: { flexDirection: 'row', alignItems: 'center', paddingTop: 13, gap: 9 },
  logo: { width: 34, height: 34, borderRadius: 11, backgroundColor: '#3f6555', alignItems: 'center', justifyContent: 'center' },
  brandName: { color: '#293b32', fontSize: 20, fontWeight: '700', letterSpacing: -0.5 },
  content: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: 35 },
  art: { width: 108, height: 108, borderRadius: 34, backgroundColor: '#e6ede7', alignItems: 'center', justifyContent: 'center', marginBottom: 28 },
  title: { color: '#25312c', fontSize: 25, fontWeight: '700', letterSpacing: -0.6, textAlign: 'center' },
  description: { color: '#77827c', fontSize: 15, lineHeight: 23, textAlign: 'center', maxWidth: 290, marginTop: 12, marginBottom: 27 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: '#3f6555', borderRadius: 13, paddingVertical: 16, paddingHorizontal: 21, minWidth: 245 },
  pressed: { opacity: 0.84 },
  disabled: { opacity: 0.65 },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  privacy: { color: '#98a19c', fontSize: 12, marginTop: 17 },
});
