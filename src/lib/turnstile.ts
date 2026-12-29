// Cloudflare Turnstile for the web auth forms. The widget is invisible (interaction-only) and executes on demand,
// because tokens are single-use and short-lived. Native has no widget: the Worker only challenges web origins and
// relies on its rate limit for native requests.
import { Platform } from 'react-native';

const SITE_KEY = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY;
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const CAPTCHA_ERROR = 'CAPTCHA_ERROR';

interface TurnstileApi {
  render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
  execute(id: string): void;
  reset(id: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const fail = () => Object.assign(new Error(CAPTCHA_ERROR), { code: CAPTCHA_ERROR });
const TOKEN_TIMEOUT_MS = 15_000;

let loading: Promise<TurnstileApi> | null = null;
let widget: { id: string; api: TurnstileApi } | null = null;
let waiting: { resolve: (token: string) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;

function settle(token: string | null) {
  const w = waiting;
  waiting = null;
  if (!w) return;
  clearTimeout(w.timer);
  if (token) w.resolve(token);
  else w.reject(fail());
}

function load(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!loading) {
    loading = new Promise<TurnstileApi>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SCRIPT_URL;
      script.async = true;
      script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile unavailable')));
      script.onerror = () => reject(new Error('Turnstile script failed to load'));
      document.head.appendChild(script);
    });
    loading.catch(() => {
      loading = null; // let the next attempt retry the script
    });
  }
  return loading;
}

function ensureWidget(api: TurnstileApi): string {
  if (widget) return widget.id;
  const container = document.createElement('div');
  // Renders nothing until Cloudflare needs an interactive check; then it sits above the app without affecting layout.
  container.style.cssText = 'position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:1000;';
  document.body.appendChild(container);
  const id = api.render(container, {
    sitekey: SITE_KEY,
    execution: 'execute',
    appearance: 'interaction-only',
    theme: 'auto',
    callback: (token: string) => settle(token),
    'error-callback': () => settle(null),
    'expired-callback': () => undefined,
    'timeout-callback': () => settle(null),
  });
  if (!id) throw fail();
  widget = { id, api };
  return id;
}

/** Fresh single-use Turnstile token, or undefined when Turnstile does not apply (native, tests, no site key). */
export async function getCaptchaToken(): Promise<string | undefined> {
  if (Platform.OS !== 'web' || !SITE_KEY || typeof window === 'undefined' || typeof document === 'undefined') return undefined;
  let api: TurnstileApi;
  try {
    api = await load();
  } catch {
    throw fail();
  }
  const id = ensureWidget(api);
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => settle(null), TOKEN_TIMEOUT_MS);
    waiting = { resolve, reject, timer };
    api.reset(id);
    api.execute(id);
  });
}
