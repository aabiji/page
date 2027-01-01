import { BookOpen } from 'lucide-react-native';
import type { AppColors } from '../appTheme';
import { APP_FONT } from '../appTypography';
import { useRef } from 'react';
import {
  Animated,
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { Book } from '../types';

type Props = {
  book: Book;
  progressPercent: number;
  colors: AppColors;
  onOpen: () => void;
  onDelete: () => void;
};

export function BookTile({ book, progressPercent, colors, onOpen, onDelete }: Props) {
  const verticalOffset = useRef(new Animated.Value(0)).current;
  const responder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) =>
        gesture.dy < -12 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
      onPanResponderMove: (_, gesture) => {
        if (gesture.dy < 0) verticalOffset.setValue(Math.max(gesture.dy, -74));
      },
      onPanResponderRelease: (_, gesture) => {
        if (gesture.dy < -48) onDelete();
        Animated.spring(verticalOffset, { toValue: 0, useNativeDriver: true }).start();
      },
      onPanResponderTerminate: () => {
        Animated.spring(verticalOffset, { toValue: 0, useNativeDriver: true }).start();
      },
    }),
  ).current;

  return (
    <View style={styles.container}>
      <Animated.View style={{ transform: [{ translateY: verticalOffset }] }} {...responder.panHandlers}>
        <Pressable
          accessibilityRole="button"
          onPress={onOpen}
          style={({ pressed }) => [pressed && { opacity: 0.82 }]}
        >
          <View style={[styles.cover, { backgroundColor: colors.surfaceMuted }]}>
            {book.cover ? (
              <Image source={{ uri: book.cover }} style={styles.coverImage} resizeMode="cover" />
            ) : (
              <View style={styles.coverPlaceholder}>
                <BookOpen size={31} color={colors.accent} />
              </View>
            )}
          </View>
          {progressPercent > 0 &&
            <View
              accessibilityLabel={`${progressPercent}% read`}
              style={[styles.progressTrack, { backgroundColor: colors.surfaceMuted }]}
            >
              <View
                style={[
                  styles.progressFill,
                  { width: `${Math.max(0, Math.min(progressPercent, 100))}%` },
                ]}
              />
            </View>
          }
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>{book.title}</Text>
          {book.author && (
            <Text style={[styles.author, { color: colors.subtle }]} numberOfLines={1}>{book.author}</Text>
          )}
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { width: '48%', marginBottom: 24 },
  cover: {
    aspectRatio: 0.72,
    overflow: 'hidden',
  },
  coverPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  coverImage: { flex: 1, width: '100%' },
  progressTrack: { height: 4, marginTop: 7, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#72a8ff' },
  title: { fontFamily: APP_FONT.semibold, fontSize: 15, lineHeight: 20, marginTop: 11 },
  author: { fontFamily: APP_FONT.regular, fontSize: 12, marginTop: 3 },
});
