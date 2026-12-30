import { type ReactNode, type RefObject } from 'react';
import { RefreshControl, StyleSheet, View, type ScrollViewInstance, type ViewInstance } from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAX_CONTENT_WIDTH, spacing, useTheme } from '@/theme';

import { LargeTitle, LargeTitleHeader } from './LargeTitleHeader';

export interface ScreenProps<T = unknown> {
  children: ReactNode;
  /** Large collapsing title (tab roots). */
  title?: string;
  headerRight?: ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Long lists: rows rendered lazily (virtualized) after `children`, each in the content column. */
  list?: { data: readonly T[]; keyExtractor: (item: T) => string; renderItem: (item: T) => ReactNode };
  /** Scroll container ref, for screens that scroll programmatically (the Overview tour). */
  scrollRef?: RefObject<ScrollViewInstance | null>;
  /** Content column ref, for measuring children in content coordinates. */
  contentRef?: RefObject<ViewInstance | null>;
}

export function Screen<T>({
  children,
  title,
  headerRight,
  scroll = true,
  refreshing,
  onRefresh,
  list,
  scrollRef,
  contentRef,
}: ScreenProps<T>) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y;
  });
  const topPad = title ? 44 + insets.top : spacing.lg;

  const refreshControl = onRefresh ? (
    <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.secondaryLabel} progressViewOffset={topPad} />
  ) : undefined;

  const inner = (
    <View ref={contentRef} collapsable={false} style={[styles.column, { paddingBottom: insets.bottom + spacing.xxl }]}>
      {title ? <LargeTitle title={title} right={headerRight} /> : null}
      {children}
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {list ? (
        <Animated.FlatList
          data={list.data}
          keyExtractor={list.keyExtractor}
          renderItem={({ item }) => <View style={styles.column}>{list.renderItem(item)}</View>}
          ListHeaderComponent={
            <View style={styles.column}>
              {title ? <LargeTitle title={title} right={headerRight} /> : null}
              {children}
            </View>
          }
          ListFooterComponent={<View style={{ height: insets.bottom + spacing.xxl }} />}
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingTop: topPad }}
          refreshControl={refreshControl}
        />
      ) : scroll ? (
        <Animated.ScrollView
          ref={scrollRef}
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingTop: topPad, alignItems: 'center' }}
          refreshControl={refreshControl}
        >
          {inner}
        </Animated.ScrollView>
      ) : (
        <View style={{ flex: 1, paddingTop: topPad, alignItems: 'center' }}>{inner}</View>
      )}
      {title ? <LargeTitleHeader title={title} scrollY={scrollY} right={headerRight} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  column: { width: '100%', maxWidth: MAX_CONTENT_WIDTH, alignSelf: 'center', paddingHorizontal: spacing.lg, flexGrow: 1 },
});
