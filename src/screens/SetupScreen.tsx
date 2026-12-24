import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type Props = { onSelectFolder: () => void; busy: boolean };

export function SetupScreen({ onSelectFolder, busy }: Props) {
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.content}>
        <Text style={styles.title}>Where are your books stored?</Text>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={onSelectFolder}
          style={({ pressed }) => [styles.button, pressed && styles.pressed, busy && styles.disabled]}
        >
          <MaterialCommunityIcons name="folder-open-outline" size={20} color="#fff" />
          <Text style={styles.buttonText}>{busy ? 'Opening folder picker…' : 'Choose a book folder'}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f7f2', paddingHorizontal: 26 },
  content: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  title: { color: '#25312c', fontSize: 25, fontWeight: '700', letterSpacing: -0.6, textAlign: 'center', marginBottom: 27 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: '#3f6555', borderRadius: 13, paddingVertical: 16, paddingHorizontal: 21, minWidth: 245 },
  pressed: { opacity: 0.84 },
  disabled: { opacity: 0.65 },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
