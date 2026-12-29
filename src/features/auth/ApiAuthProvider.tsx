// Auth against the Worker (Better Auth), used when EXPO_PUBLIC_API_URL is set. Cloud mode's auth provider.
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { getPendingSync } from '@/features/sync/pending';
import { getApiAuth, signOutOfCloud } from '@/lib/apiAuth';
import { localModeAllowed } from '@/lib/appMode';
import { orNetworkError as toNetworkError, toAuthError } from '@/lib/authErrors';
import { api } from '@/lib/db';
import { WEB_URL } from '@/lib/http';
import { qk } from '@/lib/queryKeys';
import { Sentry, appLog } from '@/lib/sentry';
import { withTimeout } from '@/lib/timeout';
import { getCaptchaToken } from '@/lib/turnstile';
import { useUiStore } from '@/lib/uiStore';

import { AuthContext, type AuthContextValue, type AuthUser, type SignUpInput } from './AuthContext';
import { startInLocalMode } from './appModeSwitch';

/** Startup session restore must not hang forever on a slow/unreachable Worker: cap it, then fall back to local. */
const SESSION_TIMEOUT_MS = 8000;

/** Every auth call: a request that never got an answer is logged with its real cause (1.3.6 failed silently on an empty API URL). */
const orNetworkError = <T,>(call: () => Promise<T>): Promise<T> =>
  toNetworkError(call).catch((e: { cause?: unknown }) => {
    appLog.error('Auth request failed before reaching the Worker', { error: e.cause instanceof Error ? e.cause.message : String(e.cause) });
    throw e;
  });

/** Per-request options for Better Auth's captcha plugin: header `x-captcha-response` with a fresh web token (none on native). */
const captchaOptions = async (): Promise<{ headers: Record<string, string> } | undefined> => {
  const token = await getCaptchaToken();
  return token ? { headers: { 'x-captcha-response': token } } : undefined;
};

export function ApiAuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { client, clearToken } = getApiAuth();
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [initializing, setInitializing] = useState(true);
  /** uid whose profile has been loaded; `profileReady` is derived so signing out needs no state reset in an effect. */
  const [profileFor, setProfileFor] = useState<string | null>(null);
  const profileReady = authUser !== null && profileFor === authUser.uid;
  const signingUp = useRef(false);

  /** Asks the Worker who the stored token belongs to. A rejected token is dropped; a network error keeps it for next time.
   *  Resolves `true` when a user is signed in, `false` otherwise. */
  const refresh = useCallback(async (): Promise<boolean> => {
    // Offline at startup: keep the token for next time and show the signed-out screens meanwhile.
    const { data, error } = await toNetworkError(() => withTimeout(client.getSession(), SESSION_TIMEOUT_MS)).catch(
      () => ({ data: null, error: { status: 0 } }),
    );
    if (data?.user) {
      setAuthUser({ uid: data.user.id, email: data.user.email, displayName: data.user.name });
      return true;
    }
    if (error?.status === 401 || (!error && !data)) {
      appLog.info('Cloud session rejected or absent; clearing stored token', { status: error?.status ?? 0 });
      await clearToken(); // a rejected token is dropped for good
    } else if (error) {
      appLog.warn('Cloud session restore failed', { status: error.status ?? 0 });
    }
    setAuthUser(null);
    qc.clear();
    return false;
  }, [client, clearToken, qc]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const signedIn = await refresh();
      if (cancelled) return;
      if (signedIn || getPendingSync()) {
        // Signed in, or the user explicitly navigated here to log in (pending sync): show the UI.
        setInitializing(false);
      } else if (localModeAllowed()) {
        // Mobile: no valid session at startup opens in local mode rather than a login screen (or a stuck spinner).
        appLog.info('No active cloud session at startup; falling back to local mode');
        await startInLocalMode();
      } else {
        // Web: signing in is required; the route guard sends the signed-out user to the auth screens.
        appLog.info('No active cloud session at startup; showing sign-in');
        setInitializing(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  // The account exists on the Worker from sign-up; this just loads the profile (locale) and unlocks the app.
  useEffect(() => {
    if (!authUser || signingUp.current) return;
    let cancelled = false;
    (async () => {
      try {
        const me = await api.getMe();
        if (me) useUiStore.getState().setLocale(me.locale);
        if (cancelled) return;
        await qc.invalidateQueries({ queryKey: qk.me });
        if (!cancelled && me) setProfileFor(authUser.uid);
      } catch (err) {
        /* profile not loaded: the signed-in gate keeps waiting / the user can retry by reopening */
        appLog.warn('Failed to load cloud user profile', { error: err instanceof Error ? err.message : String(err) });
        Sentry.captureException(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authUser, qc]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const captcha = await captchaOptions();
      const { error } = await orNetworkError(() => client.signIn.email({ email: email.trim(), password }, captcha));
      if (error) {
        appLog.warn('Cloud sign-in failed', { code: error.code ?? 'unknown', status: error.status ?? 0 });
        throw toAuthError(error);
      }
      appLog.info('Cloud sign-in succeeded');
      await refresh();
    },
    [client, refresh],
  );

  const signUp = useCallback(
    async ({ email, password, displayName, accountRole }: SignUpInput) => {
      signingUp.current = true;
      try {
        const captcha = await captchaOptions();
        const { error } = await orNetworkError(() => client.signUp.email({ email: email.trim(), password, name: displayName.trim() }, captcha));
        if (error) {
          appLog.warn('Cloud sign-up failed', { code: error.code ?? 'unknown', status: error.status ?? 0 });
          throw toAuthError(error);
        }
        await api.upsertUser({ email: email.trim(), displayName: displayName.trim(), locale: useUiStore.getState().locale, accountRole });
        await refresh();
        await qc.invalidateQueries({ queryKey: qk.me });
        const me = await api.getMe();
        if (me) setProfileFor(me.id);
        appLog.info('Cloud sign-up succeeded', { account_role: accountRole });
      } finally {
        signingUp.current = false;
      }
    },
    [client, qc, refresh],
  );

  const resetSession = useCallback(() => {
    setAuthUser(null);
    qc.clear();
    useUiStore.getState().setActiveHouseId(null);
  }, [qc]);

  const signOut = useCallback(async () => {
    appLog.info('Cloud sign-out');
    await signOutOfCloud();
    resetSession();
  }, [resetSession]);

  // Always "succeeds" for unknown emails (Better Auth does not reveal which accounts exist). The email only goes out once the
  // Worker has RESEND_API_KEY + EMAIL_FROM; the link opens `${WEB_URL}/reset-password?token=…`, which calls confirmPasswordReset.
  const resetPassword = useCallback(
    async (email: string) => {
      const captcha = await captchaOptions();
      const { error } = await orNetworkError(() => client.requestPasswordReset({ email: email.trim(), redirectTo: `${WEB_URL}/reset-password` }, captcha));
      if (error) throw toAuthError(error);
    },
    [client],
  );

  const confirmPasswordReset = useCallback(
    async (token: string, newPassword: string) => {
      const { error } = await orNetworkError(() => client.resetPassword({ token, newPassword }));
      if (error) throw toAuthError(error);
    },
    [client],
  );

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const { error } = await orNetworkError(() => client.changePassword({ currentPassword, newPassword }));
      if (error) throw toAuthError(error); // INVALID_PASSWORD -> reauthErrorKey: "wrong current password"
    },
    [client],
  );

  // The Worker verifies the password, deletes files, anonymises memberships and removes the account (worker/src/account.ts).
  // A last admin of a house gets code LAST_ADMIN (shown as the generic error for now). The session is gone once it succeeds.
  const deleteAccount = useCallback(
    async (password?: string) => {
      const { error } = await orNetworkError(() => client.deleteUser(password ? { password } : {}));
      if (error) throw toAuthError(error); // wrong password: INVALID_PASSWORD -> reauthErrorKey
      await clearToken();
      resetSession();
    },
    [client, clearToken, resetSession],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      authUser,
      initializing,
      profileReady,
      signIn,
      signUp,
      signOut,
      resetPassword,
      confirmPasswordReset,
      changePassword,
      deleteAccount,
      isPasswordAccount: true,
    }),
    [authUser, initializing, profileReady, signIn, signUp, signOut, resetPassword, confirmPasswordReset, changePassword, deleteAccount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
