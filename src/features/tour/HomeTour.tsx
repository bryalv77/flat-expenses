import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type RefObject, useCallback } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutRectangle,
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Text, useIsWide } from '@/components/ui';
import { useT } from '@/i18n';
import { useUiStore } from '@/lib/uiStore';
import { radii, spacing, useTheme } from '@/theme';

const HOLE_PADDING = 8;
const TAB_BAR_HEIGHT = 49;
const MEASURE_DELAY_MS = 50;
const START_DELAY_MS = 400;
/** Space between the top of the screen and the highlighted block once scrolled. */
const TARGET_TOP_GAP = 64;

type TargetRef = RefObject<ViewInstance | null>;

interface HomeTourProps {
  ready: boolean;
  isAdmin: boolean;
  scrollRef: RefObject<ScrollViewInstance | null>;
  contentRef: RefObject<ViewInstance | null>;
  totalRef: TargetRef;
  upcomingRef: TargetRef;
  addBillRef: TargetRef;
}

const measureInWindow = (node: ViewInstance) =>
  new Promise<LayoutRectangle | null>((resolve) => {
    node.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }));
  });

const measureTopIn = (node: ViewInstance, ancestor: ViewInstance) =>
  new Promise<number>((resolve) => {
    node.measureLayout(
      ancestor as never,
      (_x, y) => resolve(y),
      () => resolve(Number.NaN),
    );
  });

function clampHole(rect: LayoutRectangle, width: number, height: number): LayoutRectangle {
  const x = Math.max(0, rect.x - HOLE_PADDING);
  const y = Math.max(0, rect.y - HOLE_PADDING);
  const right = Math.min(width, rect.x + rect.width + HOLE_PADDING);
  const bottom = Math.min(height, rect.y + rect.height + HOLE_PADDING);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

/** First-run spotlight tour of the Overview screen; marked as seen when finished or skipped. */
export function HomeTour({
  ready,
  isAdmin,
  scrollRef,
  contentRef,
  totalRef,
  upcomingRef,
  addBillRef,
}: HomeTourProps) {
  const { t } = useT();
  const { colors, scheme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const wide = useIsWide();
  const { width: winW, height: winH } = useWindowDimensions();

  const steps = useMemo(
    () => [
      { key: 'total', title: t('tour.totalTitle'), body: t('tour.total'), target: totalRef },
      {
        key: 'upcoming',
        title: t('tour.upcomingTitle'),
        body: isAdmin ? t('tour.upcomingAdmin') : t('tour.upcoming'),
        target: upcomingRef,
      },
      ...(isAdmin
        ? [
            {
              key: 'addBill',
              title: t('tour.addBillTitle'),
              body: t('tour.addBill'),
              target: addBillRef,
            },
          ]
        : []),
    ],
    [t, isAdmin, totalRef, upcomingRef, addBillRef],
  );

  const seen = useUiStore((s) => s.tourSeen);
  const [hydrated, setHydrated] = useState(() => useUiStore.persist.hasHydrated());
  const [active, setActive] = useState<{ index: number; rect: LayoutRectangle } | null>(null);
  const started = useRef(false);
  const runId = useRef(0);

  useEffect(() => useUiStore.persist.onFinishHydration(() => setHydrated(true)), []);

  // Scroll the target to the top area, then measure it before swapping steps so the card never jumps.
  const showStep = useCallback(
    async (next: number) => {
      const target = steps[next]?.target.current;
      const scroll = scrollRef.current;
      const content = contentRef.current;
      if (!target) return;
      const token = ++runId.current;
      if (scroll) {
        if (next === 0) {
          scroll.scrollTo({ y: 0, animated: false });
        } else if (content) {
          const top = await measureTopIn(target, content);
          if (token !== runId.current) return;
          if (Number.isFinite(top))
            scroll.scrollTo({
              y: Math.max(0, top - (insets.top + TARGET_TOP_GAP)),
              animated: false,
            });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, MEASURE_DELAY_MS));
      if (token !== runId.current) return;
      const rect = await measureInWindow(target);
      if (token !== runId.current || !rect) return;
      setActive({ index: next, rect });
    },
    [steps, scrollRef, contentRef, insets.top],
  );

  useEffect(() => {
    if (!ready || !hydrated || seen || started.current) return;
    const id = setTimeout(() => {
      started.current = true;
      void showStep(0);
    }, START_DELAY_MS);
    return () => clearTimeout(id);
  }, [ready, hydrated, seen, showStep]);

  const stop = () => {
    runId.current += 1;
    setActive(null);
    useUiStore.getState().setTourSeen(true);
  };

  if (!active) return null;
  const index = active.index;
  const step = steps[index];
  if (!step) return null;

  const hole = clampHole(active.rect, winW, winH);
  const backdrop = scheme === 'dark' ? 'rgba(0,0,0,0.72)' : 'rgba(0,0,0,0.5)';
  const isLast = index === steps.length - 1;
  const cardBottom = insets.bottom + (wide ? 0 : TAB_BAR_HEIGHT) + spacing.lg;
  // Put the card on the side with room, so it never covers the highlighted block when the page cannot scroll further.
  const cardAtTop = hole.y + hole.height / 2 > winH / 2;

  return (
    <Modal transparent visible animationType="fade" onRequestClose={stop} statusBarTranslucent>
      <View style={styles.root}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => {}} accessible={false} />
        <View
          pointerEvents="none"
          style={[
            styles.dim,
            { backgroundColor: backdrop, left: 0, right: 0, top: 0, height: hole.y },
          ]}
        />
        <View
          pointerEvents="none"
          style={[
            styles.dim,
            {
              backgroundColor: backdrop,
              left: 0,
              right: 0,
              top: hole.y + hole.height,
              bottom: 0,
            },
          ]}
        />
        <View
          pointerEvents="none"
          style={[
            styles.dim,
            {
              backgroundColor: backdrop,
              left: 0,
              width: hole.x,
              top: hole.y,
              height: hole.height,
            },
          ]}
        />
        <View
          pointerEvents="none"
          style={[
            styles.dim,
            {
              backgroundColor: backdrop,
              left: hole.x + hole.width,
              right: 0,
              top: hole.y,
              height: hole.height,
            },
          ]}
        />
        <View
          testID="home-tour-spotlight"
          pointerEvents="none"
          style={[
            styles.ring,
            {
              borderColor: colors.tint,
              left: hole.x,
              top: hole.y,
              width: hole.width,
              height: hole.height,
            },
          ]}
        />
        <View
          pointerEvents="box-none"
          style={[
            styles.cardWrap,
            cardAtTop ? { top: insets.top + spacing.lg } : { bottom: cardBottom },
            { paddingHorizontal: spacing.lg },
          ]}
        >
          <View
            testID="home-tour"
            accessibilityViewIsModal
            style={[
              styles.card,
              { backgroundColor: colors.grouped, borderColor: colors.separator },
            ]}
          >
            <View style={styles.header}>
              <Text variant="headline" accessibilityRole="header" style={{ flex: 1 }}>
                {step.title}
              </Text>
              <Text variant="footnote" color="secondaryLabel">
                {`${index + 1} / ${steps.length}`}
              </Text>
            </View>
            <Text variant="subhead" color="secondaryLabel">
              {step.body}
            </Text>
            {step.key === 'upcoming' && isAdmin ? (
              <Button
                title={t('tour.openCategories')}
                variant="plain"
                fullWidth={false}
                onPress={() => {
                  stop();
                  router.push('/categories');
                }}
                style={{ marginLeft: -spacing.sm }}
              />
            ) : null}
            <View style={styles.footer}>
              {isLast ? null : (
                <Button
                  title={t('tour.skip')}
                  variant="plain"
                  fullWidth={false}
                  onPress={stop}
                  style={{ marginLeft: -spacing.sm }}
                />
              )}
              <View style={{ flex: 1 }} />
              {index > 0 ? (
                <Button
                  title={t('common.back')}
                  variant="tinted"
                  fullWidth={false}
                  onPress={() => void showStep(index - 1)}
                />
              ) : null}
              <Button
                title={isLast ? t('common.done') : t('tour.next')}
                fullWidth={false}
                onPress={() => (isLast ? stop() : void showStep(index + 1))}
              />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  dim: { position: 'absolute' },
  ring: { position: 'absolute', borderWidth: 2, borderRadius: radii.lg + 2 },
  cardWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  card: {
    width: '100%',
    maxWidth: 420,
    borderRadius: radii.xl,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.md,
    boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  footer: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
