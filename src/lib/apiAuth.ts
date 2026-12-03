import { Platform } from 'react-native';

import { createApiAuth, type ApiAuth } from './authClient';
import { API_URL, setApiTokenProvider } from './http';
import { appLog } from './sentry';
import { tokenStorage } from './tokenStorage';

let instance: ApiAuth | null = null;

/** Lazy singleton (only API mode builds it). Creating it also makes the data API send the session token. */
export function getApiAuth(): ApiAuth {
  if (!instance) {
    // A Keychain write that fails must not turn a successful sign-in into a "network error": keep the session in memory.
    const storage = {
      ...tokenStorage,
      set: (t: string) =>
        tokenStorage.set(t).catch((e: unknown) => appLog.error('Session token not saved to secure storage', { error: e instanceof Error ? e.message : String(e) })),
    };
    instance = createApiAuth(API_URL, storage, Platform.OS === 'web' ? undefined : 'costospiso://'); // = app.json "scheme"
    setApiTokenProvider(instance.getToken);
  }
  return instance;
}

/** Signs out on the server and always drops the local token, even offline. */
export async function signOutOfCloud(): Promise<void> {
  const { client, clearToken } = getApiAuth();
  await client.signOut().catch(() => undefined);
  await clearToken();
}
