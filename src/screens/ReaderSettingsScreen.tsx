import { MaterialCommunityIcons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../appTheme';
import type { Book } from '../types';
import {
  DEFAULT_READER_PREFERENCES,
  MAX_READER_FONT_SIZE,
  MIN_READER_BRIGHTNESS,
  MIN_READER_FONT_SIZE,
  READER_THEMES,
  loadReaderPreferences,
  readerThemeFor,
  saveReaderPreferences,
  type ReaderPreferences,
} from '../readerPreferences';

type Props = { book: Book; onBack: () => void; onSaved?: () => void };

export function ReaderSettingsScreen({ book, onBack, onSaved }: Props) {
  const { colors, isDark } = useAppTheme();
  const [preferences, setPreferences] = useState(DEFAULT_READER_PREFERENCES);
  const [loading, setLoading] = useState(true);
  const themeOptions = [
    { ...readerThemeFor('system', isDark), id: 'system' as const, label: 'System' },
    ...READER_THEMES,
  ];

  useEffect(() => {
    let active = true;
    loadReaderPreferences(book.uri).then((saved) => {
      if (active) setPreferences(saved);
    }).catch((error: unknown) => {
      console.warn('Could not load reader preferences.', error);
      Alert.alert('Settings unavailable', 'Reader settings could not be loaded.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [book.uri]);

  const updatePreferences = (next: ReaderPreferences) => {
    setPreferences(next);
    void saveReaderPreferences(book.uri, next)
      .then(() => onSaved?.())
      .catch((error: unknown) => {
        console.warn('Could not save reader preferences.', error);
        Alert.alert('Settings not saved', 'Please try changing this reader setting again.');
      });
  };

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <Pressable accessibilityLabel="Back to book" onPress={onBack} style={styles.back}>
          <MaterialCommunityIcons name="arrow-left" size={23} color={colors.textSecondary} />
        </Pressable>
        <Text style={[styles.heading, { color: colors.text }]}>Reader settings</Text>
        <View style={styles.back} />
      </View>

      {loading ? (
        <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {book.format === 'epub' && (
            <>
              <Text style={[styles.section, { color: colors.subtle }]}>TEXT SIZE</Text>
              <View style={[styles.card, { backgroundColor: colors.surface }]}>
                <View style={styles.settingHeader}>
                  <Text style={[styles.label, { color: colors.text }]}>Font size</Text>
                  <Text style={[styles.value, { color: colors.accent }]}>{Math.round(preferences.fontSize)} px</Text>
                </View>
                <Slider
                  accessibilityLabel="EPUB font size"
                  minimumValue={MIN_READER_FONT_SIZE}
                  maximumValue={MAX_READER_FONT_SIZE}
                  step={1}
                  value={preferences.fontSize}
                  onValueChange={(fontSize) => setPreferences((current) => ({ ...current, fontSize }))}
                  onSlidingComplete={(fontSize) => updatePreferences({ ...preferences, fontSize })}
                  minimumTrackTintColor={colors.accent}
                  maximumTrackTintColor="#d9dfda"
                  thumbTintColor={colors.accent}
                />
                <View style={styles.sliderLabels}>
                  <Text style={[styles.hint, { color: colors.subtle }]}>{MIN_READER_FONT_SIZE}</Text>
                  <Text style={[styles.hint, { color: colors.subtle }]}>{MAX_READER_FONT_SIZE}</Text>
                </View>
              </View>

              <Text style={[styles.section, { color: colors.subtle }]}>PAGE THEME</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.themeCarousel}>
                {themeOptions.map((theme) => (
                  <Pressable
                    key={theme.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: preferences.theme === theme.id }}
                    onPress={() => updatePreferences({ ...preferences, theme: theme.id })}
                    style={[
                      styles.themeCard,
                      preferences.theme === theme.id && [styles.selectedTheme, { borderColor: colors.accent }],
                      { backgroundColor: theme.background },
                    ]}
                  >
                    <Text style={[styles.themeSample, { color: theme.text }]}>Aa</Text>
                    <Text style={[styles.themeLabel, { color: theme.text }]} numberOfLines={1}>
                      {theme.label}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </>
          )}

          <Text style={[styles.section, { color: colors.subtle }]}>BRIGHTNESS</Text>
          <View style={[styles.card, { backgroundColor: colors.surface }]}>
            <View style={styles.settingHeader}>
              <Text style={[styles.label, { color: colors.text }]}>Page brightness</Text>
              <Text style={[styles.value, { color: colors.accent }]}>{Math.round(preferences.brightness * 100)}%</Text>
            </View>
            <Slider
              accessibilityLabel="Page brightness"
              minimumValue={MIN_READER_BRIGHTNESS}
              maximumValue={1}
              step={0.05}
              value={preferences.brightness}
              onValueChange={(brightness) => setPreferences((current) => ({ ...current, brightness }))}
              onSlidingComplete={(brightness) => updatePreferences({ ...preferences, brightness })}
              minimumTrackTintColor={colors.accent}
              maximumTrackTintColor="#d9dfda"
              thumbTintColor={colors.accent}
            />
            <View style={styles.sliderLabels}>
              <Text style={[styles.hint, { color: colors.subtle }]}>Dim</Text>
              <Text style={[styles.hint, { color: colors.subtle }]}>Bright</Text>
            </View>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f7f2', paddingHorizontal: 22 },
  header: { height: 68, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  back: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  heading: { color: '#25312c', fontSize: 20, fontWeight: '700' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { paddingBottom: 28 },
  section: { color: '#88958e', fontSize: 10, fontWeight: '700', letterSpacing: 1.6, marginBottom: 11, marginLeft: 3, marginTop: 14 },
  card: { backgroundColor: '#fff', borderRadius: 16, paddingHorizontal: 15, paddingTop: 15, paddingBottom: 9 },
  settingHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: '#324239', fontSize: 15, fontWeight: '600' },
  value: { color: '#63816f', fontSize: 13, fontWeight: '600' },
  sliderLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -5 },
  hint: { color: '#87928b', fontSize: 11 },
  themeCarousel: { gap: 11, paddingVertical: 2, paddingHorizontal: 1 },
  themeCard: { width: 116, height: 91, borderRadius: 14, padding: 11, justifyContent: 'space-between', borderWidth: 2, borderColor: 'transparent' },
  selectedTheme: { borderColor: '#63816f' },
  themeSample: { fontSize: 28, fontWeight: '600' },
  themeLabel: { fontSize: 12, fontWeight: '600' },
});
