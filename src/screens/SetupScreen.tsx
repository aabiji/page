import { FolderOpen } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../appTheme';
import { APP_FONT } from '../appTypography';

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
              <FolderOpen size={20} color={pressed ? colors.text : isDark ? colors.background : '#fff'} />
              <Text style={[styles.buttonText, { color: pressed ? colors.text : isDark ? colors.background : '#fff' }]}>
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
  screen: { flex: 1, paddingHorizontal: 26 },
  content: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  title: { fontFamily: APP_FONT.bold, fontSize: 29, textAlign: 'center', marginBottom: 27 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 14, paddingHorizontal: 20, minWidth: 245 },
  disabled: { opacity: 0.65 },
  buttonText: { fontFamily: APP_FONT.semibold, fontSize: 16 },
});
