import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearSession,
  DEMO_ACCOUNTS,
  evaluatePasswordStrength,
  loadSession,
  login,
  registerAccount
} from './authService';

describe('authService', () => {
  afterEach(() => {
    clearSession();
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('logs in using built-in demo fallback when backend auth endpoint returns 404', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Not Found', { status: 404, statusText: 'Not Found' })
    );

    const demo = DEMO_ACCOUNTS[0];
    const session = await login(demo.username, demo.password, false);

    expect(session.authOrigin).toBe('local-mock');
    expect(session.user.username).toBe(demo.username);
    expect(session.user.role).toBe(demo.role);
    expect(loadSession()?.token).toBe(session.token);
  });

  it('rejects invalid credentials against local fallback', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Not Found', { status: 404, statusText: 'Not Found' })
    );

    await expect(login('admin', 'wrong-password', false)).rejects.toThrow(
      /Invalid username\/email or password/i
    );
  });

  it('validates registration fields and rejects duplicate usernames', async () => {
    await expect(
      registerAccount({
        displayName: 'Test User',
        username: 'ab',
        email: 'bad-email',
        password: 'short'
      })
    ).rejects.toThrow(/Username must be 3-24 characters/i);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('Not Found', { status: 404, statusText: 'Not Found' })
    );

    const created = await registerAccount({
      displayName: 'Alex Ops',
      username: 'alex.ops',
      email: 'alex@transitops.io',
      password: 'Password!26',
      remember: true
    });
    expect(created.user.role).toBe('OPERATOR');

    await expect(
      registerAccount({
        displayName: 'Alex Duplicate',
        username: 'alex.ops',
        email: 'alex2@transitops.io',
        password: 'Password!26'
      })
    ).rejects.toThrow(/already taken/i);
  });

  it('discards expired stored sessions on loadSession()', () => {
    window.sessionStorage.setItem(
      'transitops-auth-session',
      JSON.stringify({
        user: {
          id: 'usr-expired',
          username: 'operator',
          displayName: 'Operator',
          email: 'operator@transitops.io',
          role: 'OPERATOR'
        },
        token: 'expired-tok',
        issuedAt: new Date(Date.now() - 120_000).toISOString(),
        expiresAt: new Date(Date.now() - 1_000).toISOString(),
        remember: false,
        authOrigin: 'local-mock'
      })
    );

    expect(loadSession()).toBeNull();
    expect(window.sessionStorage.getItem('transitops-auth-session')).toBeNull();
  });

  it('evaluates password strength tiers accurately', () => {
    expect(evaluatePasswordStrength('').score).toBe(0);
    expect(evaluatePasswordStrength('abc').score).toBe(1);
    expect(evaluatePasswordStrength('abcdefgh').score).toBe(2);
    expect(evaluatePasswordStrength('Abcdefgh').score).toBe(3);
    expect(evaluatePasswordStrength('Abcdef1!').score).toBe(4);
  });
});
