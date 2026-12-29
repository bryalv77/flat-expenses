import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { API_URL } from './http';

export type AppMode = 'local' | 'cloud';

/**
 * Local mode (no account, data on the device) is mobile-only: the hosted web app requires signing in, so web data
 * lives in the cloud and is never mixed with local data. A web build without an API URL (e2e, offline dev) has no
 * cloud to sign in to, so it stays local.
 */
export const localModeAllowed = (platform: string = Platform.OS, apiUrl: string = API_URL): boolean => platform !== 'web' || !apiUrl;

const KEY = 'appMode';
// Local-first on mobile: a fresh install starts in local mode (no login prompt), so `local` is the default.
let current: AppMode = 'local';

/** Synchronous mode; valid after `loadAppMode()` has run once at startup. */
export const getAppMode = (): AppMode => current;

/**
 * Reads the saved mode. When nothing is saved yet, mobile is local-first: it starts in local mode so
 * the user can use the app immediately, unless a cloud session is already present (then it restores it).
 * On the web with an API configured the mode is always cloud (login required), ignoring any saved value.
 * `hasCloudSession` is injected so this module stays free of native/network imports and stays testable.
 */
export async function loadAppMode(hasCloudSession: () => Promise<boolean> = async () => false): Promise<AppMode> {
  if (!localModeAllowed()) {
    current = 'cloud';
    return current;
  }
  let stored: string | null = null;
  try {
    stored = await AsyncStorage.getItem(KEY);
  } catch {
    stored = null;
  }
  current = stored === 'local' || stored === 'cloud' ? stored : ((await hasCloudSession()) ? 'cloud' : 'local');
  return current;
}

export async function saveAppMode(mode: AppMode): Promise<void> {
  if (mode === 'local' && !localModeAllowed()) return; // the web never persists local mode
  await AsyncStorage.setItem(KEY, mode);
  current = mode;
}
