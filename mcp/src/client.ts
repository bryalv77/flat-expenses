import type { Api } from './tools.js';

interface Opts { baseUrl: string; token: string; fetch?: typeof fetch }
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const root = (u: string) => u.replace(/\/+$/, '');

export const createApi = ({ baseUrl, token, fetch: f = fetch }: Opts): Api => {
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await f(`${root(baseUrl)}${path}`, { ...init, headers: { ...init.headers as Record<string, string>, authorization: `Bearer ${token}` } });
    if (res.status === 401) throw new HttpError(401, 'Session expired or invalid. Run "cuota-mcp login" again.');
    if (!res.ok) throw new HttpError(res.status, `Cuota API ${res.status}: ${await res.text().catch(() => '')}`.slice(0, 300));
    return res.json();
  };
  const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return {
    houses: () => call('/api/houses'),
    categories: (h) => call(`/api/houses/${h}/categories`),
    // GET /api/houses/:id returns { house, members }
    members: async (h) => ((await call(`/api/houses/${h}`)) as { members: never[] }).members,
    bills: (h, q) => call(`/api/houses/${h}/bills?${new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1]))}`),
    uploadFile: (_h, key, bytes, mime) => call(`/api/files/${key}`, { method: 'PUT', headers: { 'content-type': mime }, body: bytes as BodyInit }),
    createBill: (h, body) => call(`/api/houses/${h}/bills`, json(body)),
  };
};

/** Signs in with email and password; the Bearer plugin returns the session token in the `set-auth-token` header. */
export const login = async ({ baseUrl, email, password, fetch: f = fetch }: { baseUrl: string; email: string; password: string; fetch?: typeof fetch }) => {
  const res = await f(`${root(baseUrl)}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'costospiso://' }, body: JSON.stringify({ email, password }) }); // origin: the native app's trusted scheme
  const token = res.headers.get('set-auth-token');
  if (!res.ok || !token) throw new Error(res.status === 401 || res.status === 400 ? 'Invalid email or password.' : `Login failed (${res.status}).`);
  return token;
};
