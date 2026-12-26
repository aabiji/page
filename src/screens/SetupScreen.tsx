import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../appTheme';

type Props = { onSelectFolder: () => void; busy: boolean };

export function SetupScreen({ onSelectFolder, busy }: Props) {
  const { colors, isDark } = useAppTheme();
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={styles.content}>
        <Text style={[styles.title, { color: colors.text }]}>Where are your books stored?</Text>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={onSelectFolder}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: pressed ? colors.accentMuted : colors.accent },
            busy && styles.disabled,
          ]}
        >
          {({ pressed }) => (
            <>
              <MaterialCommunityIcons name="folder-open-outline" size={20} color={pressed ? colors.text : isDark ? '#121614' : '#fff'} />
              <Text style={[styles.buttonText, { color: pressed ? colors.text : isDark ? '#121614' : '#fff' }]}>
                {busy ? 'Opening folder picker…' : 'Choose a book folder'}
              </Text>
            </>
          )}
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f7f2', paddingHorizontal: 26 },
  content: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  title: { color: '#25312c', fontSize: 25, fontWeight: '700', letterSpacing: -0.6, textAlign: 'center', marginBottom: 27 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: '#3f6555', borderRadius: 4, paddingVertical: 14, paddingHorizontal: 20, minWidth: 245 },
  disabled: { opacity: 0.65 },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
