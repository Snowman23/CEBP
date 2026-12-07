import { API_BASE_URLS } from '../api/config';
import type { AuthSession, AuthUser, UserRole } from '../types/cebp';

const SESSION_KEY = 'transitops-auth-session';
const USERS_KEY = 'transitops-registered-users';
const SALT = 'transitops-auth-v1';

interface StoredAccount {
  user: AuthUser;
  passwordHash: string;
}

export interface DemoAccountPreset {
  label: string;
  username: string;
  password: string;
  role: UserRole;
  description: string;
}

interface BuiltinAccountSeed {
  label: string;
  description: string;
  user: AuthUser;
  password: string;
}

const BUILTIN_ACCOUNTS: BuiltinAccountSeed[] = [
  {
    label: 'Admin',
    description: 'Full control, chaos & simulations',
    user: {
      id: 'usr-admin-01',
      username: 'admin',
      displayName: 'TransitOps Admin',
      email: 'admin@transitops.io',
      role: 'ADMIN'
    },
    password: 'TransitAdmin!26'
  },
  {
    label: 'Operator',
    description: 'Analytics, scaling & AI approvals',
    user: {
      id: 'usr-ops-02',
      username: 'operator',
      displayName: 'Sydney Ops Lead',
      email: 'operator@transitops.io',
      role: 'OPERATOR'
    },
    password: 'TransitOps!26'
  }
];

export const DEMO_AUTH_ENABLED = import.meta.env.VITE_ENABLE_DEMO_AUTH !== 'false';

export const DEMO_ACCOUNTS: DemoAccountPreset[] = BUILTIN_ACCOUNTS.map((seed) => ({
  label: seed.label,
  username: seed.user.username,
  password: seed.password,
  role: seed.user.role,
  description: seed.description
}));

export function isAdmin(role?: UserRole | null): boolean {
  return role === 'ADMIN';
}

function isValidRole(role: unknown): role is UserRole {
  return role === 'ADMIN' || role === 'OPERATOR';
}

function fallbackDigest(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

async function hashPassword(password: string, username: string): Promise<string> {
  const material = `${SALT}:${username.toLowerCase()}:${password}`;
  try {
    if (window.crypto?.subtle) {
      const bytes = new TextEncoder().encode(material);
      const digest = await window.crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fall back to deterministic digest in restricted contexts
  }
  return `fb-${fallbackDigest(material)}`;
}

function toBase64Url(obj: unknown): string {
  const json = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createSessionToken(user: AuthUser, issuedAt: string, expiresAt: string): Promise<string> {
  const header = toBase64Url({ alg: 'HS256', typ: 'JWT' });
  const payload = toBase64Url({
    sub: user.id,
    username: user.username,
    role: user.role,
    iat: Math.floor(new Date(issuedAt).getTime() / 1000),
    exp: Math.floor(new Date(expiresAt).getTime() / 1000)
  });
  const sig = await hashPassword(`${header}.${payload}`, user.username);
  return `${header}.${payload}.${sig.slice(0, 24)}`;
}

function loadRegisteredAccounts(): StoredAccount[] {
  try {
    const raw = window.localStorage.getItem(USERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredAccount[];
    return Array.isArray(parsed) ? parsed.filter((acc) => isValidRole(acc?.user?.role)) : [];
  } catch {
    return [];
  }
}

function saveRegisteredAccounts(accounts: StoredAccount[]): void {
  try {
    window.localStorage.setItem(USERS_KEY, JSON.stringify(accounts));
  } catch {
    // ignore storage errors
  }
}

function persistSession(session: AuthSession): void {
  try {
    window.localStorage.removeItem(SESSION_KEY);
    window.sessionStorage.removeItem(SESSION_KEY);
    const target = session.remember ? window.localStorage : window.sessionStorage;
    target.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

function isValidAuthOrigin(origin: unknown): origin is AuthSession['authOrigin'] {
  return origin === 'backend' || origin === 'local-mock';
}

export function loadSession(): AuthSession | null {
  for (const storage of [window.sessionStorage, window.localStorage]) {
    try {
      const raw = storage.getItem(SESSION_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<AuthSession>;
      if (
        !parsed?.user ||
        !parsed?.token ||
        !parsed?.expiresAt ||
        !isValidRole(parsed.user.role) ||
        !isValidAuthOrigin(parsed.authOrigin)
      ) {
        storage.removeItem(SESSION_KEY);
        continue;
      }
      if (new Date(parsed.expiresAt).getTime() <= Date.now()) {
        storage.removeItem(SESSION_KEY);
        continue;
      }
      return parsed as AuthSession;
    } catch {
      // ignore corrupted entry
    }
  }
  return null;
}

export function clearSession(): void {
  try {
    window.localStorage.removeItem(SESSION_KEY);
    window.sessionStorage.removeItem(SESSION_KEY);
    window.localStorage.removeItem('cebp-auth-session');
    window.sessionStorage.removeItem('cebp-auth-session');
  } catch {
    // ignore storage errors
  }
}

export function getAuthToken(): string | null {
  return loadSession()?.token ?? null;
}

export function getBackendAuthToken(): string | null {
  const session = loadSession();
  return session?.authOrigin === 'backend' ? session.token : null;
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  checks: {
    length: boolean;
    caseMix: boolean;
    numberOrSymbol: boolean;
  };
}

export function evaluatePasswordStrength(password: string): PasswordStrength {
  const length = password.length >= 8;
  const caseMix = /[a-z]/.test(password) && /[A-Z]/.test(password);
  const numberOrSymbol = /[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password);

  let score: 0 | 1 | 2 | 3 | 4 = 0;
  if (password.length > 0) score = 1;
  if (length) score = 2;
  if (length && (caseMix || numberOrSymbol)) score = 3;
  if (length && caseMix && numberOrSymbol) score = 4;

  const labels = ['Empty', 'Weak', 'Fair', 'Good', 'Strong'];
  return {
    score,
    label: labels[score],
    checks: { length, caseMix, numberOrSymbol }
  };
}

const BACKEND_AUTH_TIMEOUT_MS = 2500;

async function extractBackendErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return fallback;
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      const msg = json.message ?? json.error ?? json.detail;
      if (typeof msg === 'string' && msg.trim()) return msg.trim();
    } catch {
      // plain text body
    }
    return text.slice(0, 180);
  } catch {
    return fallback;
  }
}

function parseBackendAuthResponse(
  raw: Record<string, unknown>,
  fallbackUsername: string,
  remember: boolean
): AuthSession | null {
  const tokenRaw = raw.token ?? raw.accessToken;
  if (typeof tokenRaw !== 'string' || !tokenRaw.trim()) return null;

  const userObj = (typeof raw.user === 'object' && raw.user !== null ? raw.user : raw) as Record<string, unknown>;
  const roleRaw = typeof userObj.role === 'string' ? userObj.role.toUpperCase() : '';
  if (!isValidRole(roleRaw)) return null;

  const username =
    typeof userObj.username === 'string' && userObj.username.trim()
      ? userObj.username.trim()
      : fallbackUsername;
  const displayName =
    typeof userObj.displayName === 'string' && userObj.displayName.trim()
      ? userObj.displayName.trim()
      : username;
  const email =
    typeof userObj.email === 'string' && userObj.email.trim()
      ? userObj.email.trim()
      : `${username}@transitops.io`;
  const id =
    typeof userObj.id === 'string' && userObj.id.trim()
      ? userObj.id.trim()
      : `usr-${username}`;

  const now = Date.now();
  const ttlMs = remember ? 7 * 24 * 60 * 60_000 : 8 * 60 * 60_000;
  const issuedAt = typeof raw.issuedAt === 'string' ? raw.issuedAt : new Date(now).toISOString();
  const expiresAt = typeof raw.expiresAt === 'string' ? raw.expiresAt : new Date(now + ttlMs).toISOString();

  return {
    user: { id, username, displayName, email, role: roleRaw },
    token: tokenRaw.trim(),
    issuedAt,
    expiresAt,
    remember,
    authOrigin: 'backend'
  };
}

async function tryBackendAuth(
  path: '/api/v1/auth/login' | '/api/v1/auth/register',
  payload: Record<string, unknown>,
  fallbackUsername: string,
  remember: boolean,
  rejectStatuses: number[]
): Promise<AuthSession | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), BACKEND_AUTH_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE_URLS.core}${path}`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      const json = (await res.json()) as Record<string, unknown>;
      return parseBackendAuthResponse(json, fallbackUsername, remember);
    }

    if (rejectStatuses.includes(res.status)) {
      const msg = await extractBackendErrorMessage(res, `Authentication rejected (HTTP ${res.status}).`);
      throw new Error(msg);
    }

    // 404, 405, 502, 503, 504 -> Core offline or Day-1 stub without auth endpoints; allow local-mock fallback
    return null;
  } catch (err) {
    if (err instanceof Error && err.name !== 'AbortError' && !(err instanceof TypeError)) {
      throw err;
    }
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function login(
  identifier: string,
  password: string,
  remember: boolean
): Promise<AuthSession> {
  const idClean = identifier.trim();
  if (!idClean || !password) {
    throw new Error('Enter both your username/email and password.');
  }

  const backendSession = await tryBackendAuth(
    '/api/v1/auth/login',
    { username: idClean, identifier: idClean, password },
    idClean,
    remember,
    [400, 401, 403]
  );
  if (backendSession) {
    persistSession(backendSession);
    return backendSession;
  }

  await new Promise((r) => window.setTimeout(r, 180));

  const needle = idClean.toLowerCase();
  const builtinEntries: StoredAccount[] = await Promise.all(
    BUILTIN_ACCOUNTS.map(async (item) => ({
      user: item.user,
      passwordHash: await hashPassword(item.password, item.user.username)
    }))
  );
  const allAccounts = [...builtinEntries, ...loadRegisteredAccounts()];

  const matched = allAccounts.find(
    (acc) => acc.user.username.toLowerCase() === needle || acc.user.email.toLowerCase() === needle
  );

  if (!matched) {
    throw new Error('Invalid username/email or password.');
  }

  const candidateHash = await hashPassword(password, matched.user.username);
  if (candidateHash !== matched.passwordHash) {
    throw new Error('Invalid username/email or password.');
  }

  const now = Date.now();
  const ttlMs = remember ? 7 * 24 * 60 * 60_000 : 8 * 60 * 60_000;
  const issuedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + ttlMs).toISOString();
  const token = await createSessionToken(matched.user, issuedAt, expiresAt);

  const session: AuthSession = {
    user: matched.user,
    token,
    issuedAt,
    expiresAt,
    remember,
    authOrigin: 'local-mock'
  };
  persistSession(session);
  return session;
}

export async function registerAccount(input: {
  username: string;
  displayName: string;
  email: string;
  password: string;
  remember?: boolean;
}): Promise<AuthSession> {
  const username = input.username.trim();
  const displayName = input.displayName.trim();
  const email = input.email.trim();
  const remember = input.remember ?? true;

  if (!displayName) throw new Error('Display name is required.');
  if (!/^[a-zA-Z0-9._-]{3,24}$/.test(username)) {
    throw new Error('Username must be 3-24 characters (letters, numbers, ".", "_", "-").');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Please enter a valid email address.');
  }
  if (input.password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }

  const backendSession = await tryBackendAuth(
    '/api/v1/auth/register',
    { username, displayName, email, password: input.password },
    username,
    remember,
    [400, 409, 422]
  );
  if (backendSession) {
    persistSession(backendSession);
    return backendSession;
  }

  const registered = loadRegisteredAccounts();
  const existingUsernames = [
    ...BUILTIN_ACCOUNTS.map((a) => a.user.username.toLowerCase()),
    ...registered.map((a) => a.user.username.toLowerCase())
  ];
  const existingEmails = [
    ...BUILTIN_ACCOUNTS.map((a) => a.user.email.toLowerCase()),
    ...registered.map((a) => a.user.email.toLowerCase())
  ];

  if (existingUsernames.includes(username.toLowerCase())) {
    throw new Error(`Username "${username}" is already taken.`);
  }
  if (existingEmails.includes(email.toLowerCase())) {
    throw new Error(`Email "${email}" is already registered.`);
  }

  // Self-registration always creates an OPERATOR account.
  const user: AuthUser = {
    id: `usr-${Date.now().toString(36)}`,
    username,
    displayName,
    email,
    role: 'OPERATOR'
  };
  const passwordHash = await hashPassword(input.password, username);
  saveRegisteredAccounts([...registered, { user, passwordHash }]);

  const now = Date.now();
  const ttlMs = remember ? 7 * 24 * 60 * 60_000 : 8 * 60 * 60_000;
  const issuedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + ttlMs).toISOString();
  const token = await createSessionToken(user, issuedAt, expiresAt);

  const session: AuthSession = { user, token, issuedAt, expiresAt, remember, authOrigin: 'local-mock' };
  persistSession(session);
  return session;
}
