import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../appTheme';
import { folderLabel } from '../storage';

type Props = { folderUri: string; onBack: () => void; onSelectFolder: () => void };

export function SettingsScreen({ folderUri, onBack, onSelectFolder }: Props) {
  const { colors } = useAppTheme();
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <Pressable accessibilityLabel="Back to books" onPress={onBack} style={styles.back}>
          <MaterialCommunityIcons name="arrow-left" size={23} color={colors.textSecondary} />
        </Pressable>
        <Text style={[styles.heading, { color: colors.text }]}>Settings</Text>
        <View style={styles.back} />
      </View>
      <Text style={[styles.section, { color: colors.subtle }]}>LIBRARY</Text>
      <Pressable
        style={[styles.card, { backgroundColor: colors.surface }]}
        onPress={() => {
          Alert.alert('Change book folder?', 'Page will show books from the folder you choose next.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Choose folder', onPress: onSelectFolder },
          ]);
        }}
      >
        <View style={[styles.icon, { backgroundColor: colors.accentMuted }]}><MaterialCommunityIcons name="folder-outline" size={22} color={colors.accent} /></View>
        <View style={styles.details}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>Book folder</Text>
          <Text style={[styles.folder, { color: colors.subtle }]} numberOfLines={1}>{folderLabel(folderUri)}</Text>
        </View>
        <MaterialCommunityIcons name="chevron-right" size={22} color={colors.subtle} />
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f7f2', paddingHorizontal: 22 },
  header: { height: 68, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 },
  back: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  heading: { color: '#25312c', fontSize: 20, fontWeight: '700' },
  section: { color: '#88958e', fontSize: 10, fontWeight: '700', letterSpacing: 1.6, marginBottom: 11, marginLeft: 3 },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 16, padding: 15 },
  icon: { width: 42, height: 42, borderRadius: 13, backgroundColor: '#e8eee8', alignItems: 'center', justifyContent: 'center', marginRight: 13 },
  details: { flex: 1 },
  label: { color: '#324239', fontSize: 15, fontWeight: '600' },
  folder: { color: '#87928b', fontSize: 13, marginTop: 4 },
});
