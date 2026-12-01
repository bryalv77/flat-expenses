import { zodResolver } from '@hookform/resolvers/zod';
import { Stack, useRouter, type Href } from 'expo-router';
import { useMemo } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { HeaderControls } from '@/components/HeaderControls';
import { Button, MoneyInput, Screen, SegmentedControl, Text, TextField, useToast } from '@/components/ui';
import { startCloudLogin } from '@/features/auth/appModeSwitch';
import { houseSchema, parseDayInput } from '@/features/houses/houseFields';
import { useCreateHouse } from '@/features/houses/hooks';
import { useT } from '@/i18n';
import { getAppMode } from '@/lib/appMode';
import { haptics } from '@/lib/haptics';
import { spacing } from '@/theme';
import type { SplitMode } from '@/types/domain';

export default function CreateHouseScreen() {
  const { t } = useT();
  const router = useRouter();
  const toast = useToast();
  const createHouse = useCreateHouse();

  const schema = useMemo(
    () =>
      houseSchema(t, {}),
    [t],
  );
  type Values = z.infer<typeof schema>;

  const { control, handleSubmit, formState } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      address: '',
      splitMode: 'EQUAL',
      fixedContributionCents: null,
      contributionDayOfMonth: null,
    },
  });
  const splitMode = useWatch({ control, name: 'splitMode' });

  const onSubmit = handleSubmit(async (v) => {
    try {
      const fixed = v.splitMode === 'FIXED_CONTRIBUTION';
      await createHouse.mutateAsync({
        name: v.name,
        address: v.address || null,
        splitMode: v.splitMode,
        fixedContributionCents: fixed ? v.fixedContributionCents : null,
        contributionDayOfMonth: fixed ? v.contributionDayOfMonth : null,
      });
      haptics.success();
      router.replace('/(app)/(tabs)' as Href);
    } catch (e) {
      toast.fail(e);
    }
  });

  const splitOptions: { value: SplitMode; label: string }[] = [
    { value: 'EQUAL', label: t('onboarding.equal') },
    { value: 'FIXED_CONTRIBUTION', label: t('onboarding.fixed') },
  ];

  return (
    <Screen>
      <Stack.Screen options={{ headerRight: () => <HeaderControls /> }} />
      <View style={styles.form}>
        <Text variant="largeTitle">{t('onboarding.createHouse')}</Text>
        <Controller
          control={control}
          name="name"
          render={({ field, fieldState }) => (
            <TextField
              label={t('onboarding.houseName')}
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              error={fieldState.error?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="address"
          render={({ field, fieldState }) => (
            <TextField
              label={`${t('onboarding.address')} (${t('common.optional')})`}
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              error={fieldState.error?.message}
              autoComplete="street-address"
            />
          )}
        />
        <Text variant="footnote" color="secondaryLabel">
          {t('onboarding.splitMode')}
        </Text>
        <Controller
          control={control}
          name="splitMode"
          render={({ field }) => <SegmentedControl options={splitOptions} value={field.value} onChange={field.onChange} />}
        />
        {splitMode === 'FIXED_CONTRIBUTION' ? (
          <>
            <Controller
              control={control}
              name="fixedContributionCents"
              render={({ field, fieldState }) => (
                <MoneyInput
                  label={t('onboarding.fixedAmount')}
                  value={field.value}
                  onChange={field.onChange}
                  error={fieldState.error?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="contributionDayOfMonth"
              render={({ field, fieldState }) => (
                <TextField
                  label={`${t('account.contributionDay')} (${t('common.optional')})`}
                  value={field.value === null ? '' : String(field.value)}
                  onChangeText={(text) => field.onChange(parseDayInput(text))}
                  onBlur={field.onBlur}
                  error={fieldState.error ? t('common.required') : undefined}
                  keyboardType="number-pad"
                  maxLength={2}
                />
              )}
            />
          </>
        ) : null}
        <Button
          title={formState.isSubmitting ? t('account.creating') : t('onboarding.createHouse')}
          onPress={onSubmit}
          loading={formState.isSubmitting}
        />
        {getAppMode() === 'local' ? (
          <Button title={t('localMode.logIn')} variant="plain" onPress={() => void startCloudLogin()} />
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
});
