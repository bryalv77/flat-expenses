import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, Screen, Section, Text } from '@/components/ui';
import { useT } from '@/i18n';
import { API_URL, authHeader } from '@/lib/http';
import { spacing } from '@/theme';

// shortcut: plain fetch against the new /api/me/telegram routes instead of the generated client; add them to openapi.yaml and regenerate when the API contract is next touched.
const call = async <T,>(method: string, path: string): Promise<T> => {
  const res = await fetch(`${API_URL}/api/me/telegram${path}`, { method, headers: await authHeader() });
  if (!res.ok) throw new Error(`http_${res.status}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
};

export default function TelegramScreen() {
  const { t } = useT();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['telegram'], queryFn: () => call<{ linked: boolean; enabled: boolean }>('GET', '') });
  // The link is opened by a second tap: browsers block a window opened after awaiting the API (it is no longer a user gesture).
  const [url, setUrl] = useState<string | null>(null);
  const connect = useMutation({ mutationFn: () => call<{ url: string }>('POST', '/link'), onSuccess: (r) => setUrl(r.url) });
  const open = () => {
    void WebBrowser.openBrowserAsync(url!);
    void qc.invalidateQueries({ queryKey: ['telegram'] });
  };
  const disconnect = useMutation({ mutationFn: () => call('DELETE', ''), onSuccess: () => qc.invalidateQueries({ queryKey: ['telegram'] }) });

  return (
    <Screen>
      <Stack.Screen options={{ title: t('profile.telegram') }} />
      <View style={{ gap: spacing.lg }}>
        <Text variant="body" color="secondaryLabel">{t('profile.telegramHelp')}</Text>
        {status.data && !status.data.enabled ? <Text variant="subhead" color="secondaryLabel">{t('profile.telegramDisabled')}</Text> : null}
        <Section>
          {status.data?.linked ? (
            <View style={{ gap: spacing.md, padding: spacing.md }}>
              <Text variant="headline">{t('profile.telegramConnected')}</Text>
              <Button title={t('profile.telegramDisconnect')} variant="tinted" loading={disconnect.isPending} onPress={() => disconnect.mutate()} />
            </View>
          ) : (
            <View style={{ padding: spacing.md }}>
              {url ? (
                <View style={{ gap: spacing.sm }}>
                  <Button title={t('profile.telegramOpen')} onPress={open} />
                  <Text variant="footnote" color="secondaryLabel" selectable>{url}</Text>
                </View>
              ) : (
                <Button title={t('profile.telegramConnect')} disabled={!status.data?.enabled} loading={connect.isPending} onPress={() => connect.mutate()} />
              )}
            </View>
          )}
        </Section>
      </View>
    </Screen>
  );
}
