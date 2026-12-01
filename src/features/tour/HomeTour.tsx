import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { SpotlightTourProvider, useSpotlightTour, type RenderProps, type TourStep } from 'react-native-spotlight-tour';

import { Button, Text } from '@/components/ui';
import { useT } from '@/i18n';
import { useUiStore } from '@/lib/uiStore';
import { radii, spacing, useTheme } from '@/theme';

export { AttachStep } from 'react-native-spotlight-tour';

/** Step indexes for `<AttachStep index>` on the Overview screen. ADD_BILL only exists for admins. */
export const HOME_TOUR = { TOTAL: 0, UPCOMING: 1, ADD_BILL: 2 } as const;

function Tooltip({ body, isFirst, isLast, next, previous, stop }: RenderProps & { body: string }) {
  const { t } = useT();
  const { colors } = useTheme();
  return (
    <View style={{ backgroundColor: colors.grouped, borderRadius: radii.lg, padding: spacing.lg, gap: spacing.md, maxWidth: 340, marginHorizontal: spacing.lg }}>
      <Text variant="body">{body}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        {isLast ? null : <Button title={t('tour.skip')} variant="plain" fullWidth={false} onPress={stop} />}
        <View style={{ flex: 1 }} />
        {isFirst ? null : <Button title={t('common.back')} variant="tinted" fullWidth={false} onPress={previous} />}
        <Button title={isLast ? t('common.done') : t('tour.next')} fullWidth={false} onPress={isLast ? stop : next} />
      </View>
    </View>
  );
}

/** First-run spotlight tour of the Overview screen; marked as seen when finished or skipped. */
export function HomeTourProvider({ isAdmin, children }: { isAdmin: boolean; children: ReactNode }) {
  const { t } = useT();
  const { colors } = useTheme();
  const steps = useMemo<TourStep[]>(
    () =>
      [t('tour.total'), isAdmin ? t('tour.upcomingAdmin') : t('tour.upcoming'), ...(isAdmin ? [t('tour.addBill')] : [])].map((body) => ({
        render: (p: RenderProps) => <Tooltip body={body} {...p} />,
      })),
    [t, isAdmin],
  );
  return (
    <SpotlightTourProvider
      steps={steps}
      overlayColor="black"
      overlayOpacity={0.55}
      motion="fade"
      shape={{ type: 'rectangle', padding: 6 }}
      onBackdropPress="continue"
      arrow={{ color: colors.grouped }}
      onStop={() => useUiStore.getState().setTourSeen(true)}
    >
      {children}
    </SpotlightTourProvider>
  );
}

/** Starts the tour once, when `ready` (the targets are on screen) and the user has not seen it yet. */
export function StartHomeTour({ ready }: { ready: boolean }) {
  const { start } = useSpotlightTour();
  const seen = useUiStore((s) => s.tourSeen);
  // Wait for the persisted store, or a returning user would see the default `tourSeen: false`.
  const [hydrated, setHydrated] = useState(() => useUiStore.persist.hasHydrated());
  useEffect(() => useUiStore.persist.onFinishHydration(() => setHydrated(true)), []);
  const started = useRef(false);
  useEffect(() => {
    if (!ready || !hydrated || seen || started.current) return;
    // Let the layout settle so AttachStep measures final positions.
    const id = setTimeout(() => {
      started.current = true;
      start();
    }, 400);
    return () => clearTimeout(id);
  }, [ready, hydrated, seen, start]);
  return null;
}
