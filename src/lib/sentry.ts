import * as Sentry from '@sentry/react-native';
import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';

import { API_URL } from './http';

const DEFAULT_SENTRY_DSN = 'https://242c6a6a5c5c0bed9405e3ec8ce1e391@o4512526793703424.ingest.de.sentry.io/4512526866776144';

export const SENTRY_DSN = process.env.EXPO_PUBLIC_SENTRY_DSN?.trim() || DEFAULT_SENTRY_DSN;

const isWeb = Platform.OS === 'web';
const isNativeBuild = !isWeb && !isRunningInExpoGo();

export const navigationIntegration = Sentry.reactNavigationIntegration({
  enableTimeToInitialDisplay: isNativeBuild,
});

let initialized = false;

/** Initializes Sentry once at app startup (skipped under Jest and static web SSG). */
export function initSentry() {
  if (initialized || process.env.JEST_WORKER_ID || (isWeb && typeof window === 'undefined')) return;
  initialized = true;

  const tracePropagationTargets: (string | RegExp)[] = [
    'localhost',
    /^https:\/\/api-cuota\.devalv\.com/,
    /^https:\/\/costos-piso-api\.bryalv77\.workers\.dev/,
  ];
  if (API_URL) tracePropagationTargets.push(API_URL);

  // No session replay on either platform: replay records the screen and would contradict the "no tracking" claim in
  // the privacy policy. Error monitoring only. On web, @sentry/react-native skips consoleLoggingIntegration in the
  // default integrations because enableNative is false, so it is added here.
  const integrations = [
    navigationIntegration,
    ...(isWeb ? [Sentry.consoleLoggingIntegration({ levels: ['log', 'warn', 'error'] })] : []),
  ];

  Sentry.init({
    dsn: SENTRY_DSN,
    environment: __DEV__ ? 'development' : 'production',
    // Diagnostics stay unlinked from the person: no IP address, cookies or automatically captured user identifiers.
    // This matches the App Store privacy label "Diagnostics: not linked to you".
    sendDefaultPii: false,
    enableLogs: true,
    tracesSampleRate: 1.0,
    // Profiling costs CPU on the device; a 10% sample is enough to find slow screens.
    profilesSampleRate: isWeb ? undefined : 0.1,
    enableNativeFramesTracking: isNativeBuild,
    enableAutoSessionTracking: true,
    initialScope: { tags: { service: 'costos-piso-app' } },
    tracePropagationTargets,
    integrations,
  });
}

/** Structured Sentry Logs helper (`trace`, `debug`, `info`, `warn`, `error`, `fatal`). */
export const appLog = Sentry.logger;

export interface SentryContextInput {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  mode: 'local' | 'cloud';
  locale?: string;
  activeHouseId?: string | null;
}

/**
 * Attaches coarse context (app mode and locale) to the Sentry scope.
 *
 * `uid`, `email`, `displayName` and `activeHouseId` are intentionally NOT forwarded: diagnostics must stay unlinked
 * from the person, as declared in the privacy policy and the App Store privacy label.
 */
export function syncSentryContext(ctx: SentryContextInput | null) {
  if (!initialized) return;
  Sentry.setUser(null);
  if (!ctx) return;
  Sentry.setTag('app_mode', ctx.mode);
  if (ctx.locale) Sentry.setTag('locale', ctx.locale);
}

export { Sentry };
