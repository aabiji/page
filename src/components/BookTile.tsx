import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { AppColors } from '../appTheme';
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

const COVER_COLORS = ['#c77d5d', '#668478', '#b09a65', '#77799a', '#b47470', '#557a92'];

type Props = {
  book: Book;
  progress: number;
  index: number;
  colors: AppColors;
  onOpen: () => void;
  onDelete: () => void;
};

export function BookTile({ book, progress, index, colors, onOpen, onDelete }: Props) {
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
        <Pressable accessibilityRole="button" onPress={onOpen}>
          <View style={[styles.cover, { backgroundColor: COVER_COLORS[index % COVER_COLORS.length] }]}>
            {book.cover ? (
              <Image source={{ uri: book.cover }} style={styles.coverImage} resizeMode="cover" />
            ) : (
              <View style={styles.coverInset}>
                <MaterialCommunityIcons name="book-open-page-variant-outline" size={25} color="#fff" />
                <Text style={styles.coverTitle} numberOfLines={4}>{book.title}</Text>
                <Text style={styles.coverFormat}>{book.format.toUpperCase()}</Text>
              </View>
            )}
          </View>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>{book.title}</Text>
          <Text style={[styles.progress, { color: colors.subtle }]}>{Math.round(progress)}% read</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { width: '48%', marginBottom: 24 },
  cover: {
    aspectRatio: 0.72,
    borderRadius: 9,
    padding: 11,
    shadowColor: '#1d2521',
    shadowOffset: { width: 2, height: 5 },
    shadowOpacity: 0.15,
    shadowRadius: 7,
    elevation: 4,
  },
  coverInset: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderColor: 'rgba(255,255,255,0.45)',
    borderWidth: 1,
    padding: 10,
  },
  coverImage: { flex: 1, width: '100%', borderRadius: 5 },
  coverTitle: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 22,
    marginTop: 15,
    textAlign: 'center',
  },
  coverFormat: { color: 'rgba(255,255,255,0.8)', fontSize: 9, letterSpacing: 1.5, marginTop: 12 },
  title: { color: '#25312c', fontSize: 14, fontWeight: '600', lineHeight: 19, marginTop: 11 },
  progress: { color: '#77827c', fontSize: 12, marginTop: 4 },
});
