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
  MAX_READER_LINE_SPACING,
  MIN_READER_BRIGHTNESS,
  MIN_READER_FONT_SIZE,
  MIN_READER_LINE_SPACING,
  READER_FONT_FAMILIES,
  READER_THEMES,
  loadReaderPreferences,
  saveReaderPreferences,
  type ReaderPreferences,
} from '../readerPreferences';

type Props = { book: Book; onBack: () => void; onSaved?: () => void };

export function ReaderSettingsScreen({ book, onBack, onSaved }: Props) {
  const { colors } = useAppTheme();
  const [preferences, setPreferences] = useState(DEFAULT_READER_PREFERENCES);
  const [loading, setLoading] = useState(true);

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
        <Pressable
          accessibilityLabel="Back to book"
          onPress={onBack}
          style={({ pressed }) => [styles.back, pressed && { backgroundColor: colors.surfaceMuted }]}
        >
          <MaterialCommunityIcons name="arrow-left" size={23} color={colors.textSecondary} />
        </Pressable>
        <Text style={[styles.heading, { color: colors.text }]}>Reader settings</Text>
        <View style={styles.back} />
      </View>

      {loading ? (
        <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {book.format !== 'pdf' && (
            <View>
              <Text style={[styles.section, { color: colors.subtle }]}>TEXT SIZE</Text>
              <View style={[styles.card, { backgroundColor: colors.surface }]}>
                <View style={styles.settingHeader}>
                  <Text style={[styles.label, { color: colors.text }]}>Font size</Text>
                  <Text style={[styles.value, { color: colors.accent }]}>
                    {preferences.fontSize === null ? 'Publisher' : `${Math.round(preferences.fontSize)} px`}
                  </Text>
                </View>
                <Slider
                  accessibilityLabel="EPUB font size"
                  minimumValue={MIN_READER_FONT_SIZE}
                  maximumValue={MAX_READER_FONT_SIZE}
                  step={1}
                  value={preferences.fontSize ?? 16}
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

              <Text style={[styles.section, { color: colors.subtle }]}>FONT FAMILY</Text>
              <View style={styles.optionsGrid}>
                {READER_FONT_FAMILIES.map((family) => (
                  <Pressable
                    key={family.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: preferences.fontFamily === family.id }}
                    onPress={() => updatePreferences({ ...preferences, fontFamily: family.id })}
                    style={({ pressed }) => [
                      styles.optionChip,
                      { backgroundColor: preferences.fontFamily === family.id ? colors.accentMuted : colors.surface },
                      pressed && { backgroundColor: colors.surfaceMuted },
                    ]}
                  >
                    <Text style={[styles.optionText, { color: colors.text }]}>{family.label}</Text>
                  </Pressable>
                ))}
              </View>

              <Text style={[styles.section, { color: colors.subtle }]}>LINE SPACING</Text>
              <View style={[styles.card, { backgroundColor: colors.surface }]}>
                <View style={styles.settingHeader}>
                  <Text style={[styles.label, { color: colors.text }]}>Line spacing</Text>
                  <Text style={[styles.value, { color: colors.accent }]}>
                    {preferences.lineSpacing === null ? 'Publisher' : preferences.lineSpacing.toFixed(1)}
                  </Text>
                </View>
                <Slider
                  accessibilityLabel="EPUB line spacing"
                  minimumValue={MIN_READER_LINE_SPACING}
                  maximumValue={MAX_READER_LINE_SPACING}
                  step={0.1}
                  value={preferences.lineSpacing ?? 1.5}
                  onValueChange={(lineSpacing) => setPreferences((current) => ({ ...current, lineSpacing }))}
                  onSlidingComplete={(lineSpacing) => updatePreferences({ ...preferences, lineSpacing })}
                  minimumTrackTintColor={colors.accent}
                  maximumTrackTintColor="#d9dfda"
                  thumbTintColor={colors.accent}
                />
                <View style={styles.sliderLabels}>
                  <Text style={[styles.hint, { color: colors.subtle }]}>{MIN_READER_LINE_SPACING.toFixed(1)}</Text>
                  <Text style={[styles.hint, { color: colors.subtle }]}>{MAX_READER_LINE_SPACING.toFixed(1)}</Text>
                </View>
              </View>
            </View>
          )}

          {book.format !== 'pdf' && (
            <>
              <Text style={[styles.section, { color: colors.subtle }]}>PAGE THEME</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.themeCarousel}>
                {READER_THEMES.map((theme) => (
                  <Pressable
                    key={theme.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: preferences.theme === theme.id }}
                    onPress={() => updatePreferences({ ...preferences, theme: theme.id })}
                    style={({ pressed }) => [
                      styles.themeCard,
                      { backgroundColor: preferences.theme === theme.id ? colors.accentMuted : theme.background },
                      pressed && { backgroundColor: colors.surfaceMuted },
                    ]}
                  >
                    <Text style={[styles.themeSample, { color: preferences.theme === theme.id ? colors.text : theme.text }]}>Aa</Text>
                    <Text
                      style={[styles.themeLabel, { color: preferences.theme === theme.id ? colors.text : theme.text }]}
                      numberOfLines={1}
                    >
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
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 4 },
  heading: { color: '#25312c', fontSize: 20, fontWeight: '700' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { paddingBottom: 28 },
  section: { color: '#88958e', fontSize: 10, fontWeight: '700', letterSpacing: 1.6, marginBottom: 11, marginLeft: 3, marginTop: 14 },
  card: { backgroundColor: '#fff', borderRadius: 5, paddingHorizontal: 15, paddingTop: 15, paddingBottom: 9 },
  settingHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: '#324239', fontSize: 15, fontWeight: '600' },
  value: { color: '#63816f', fontSize: 13, fontWeight: '600' },
  sliderLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -5 },
  hint: { color: '#87928b', fontSize: 11 },
  themeCarousel: { gap: 11, paddingVertical: 2, paddingHorizontal: 1 },
  themeCard: { width: 116, height: 91, borderRadius: 4, padding: 11, justifyContent: 'space-between' },
  themeSample: { fontSize: 28, fontWeight: '600' },
  themeLabel: { fontSize: 12, fontWeight: '600' },
  optionsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  optionChip: { borderRadius: 4, paddingVertical: 11, paddingHorizontal: 13 },
  optionText: { fontSize: 13, fontWeight: '600' },
});
