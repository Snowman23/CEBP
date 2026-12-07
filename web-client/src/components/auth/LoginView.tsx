import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AtSign,
  Check,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Moon,
  Sun,
  User
} from 'lucide-react';
import appLogo from '../../public_transport_logo_circle.png';
import {
  DEMO_ACCOUNTS,
  DEMO_AUTH_ENABLED,
  evaluatePasswordStrength,
  login,
  registerAccount
} from '../../auth/authService';
import type { AuthSession, ThemeMode } from '../../types/cebp';
import { OfficialBanner } from '../layout/OfficialBanner';

interface LoginViewProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: (session: AuthSession) => void;
  notice?: string | null;
}

type AuthTab = 'signin' | 'register';

export const LoginView: React.FC<LoginViewProps> = ({
  theme,
  onToggleTheme,
  onAuthenticated,
  notice
}) => {
  const [tab, setTab] = useState<AuthTab>('signin');
  const [identifier, setIdentifier] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [remember, setRemember] = useState<boolean>(true);
  const [showPassword, setShowPassword] = useState<boolean>(false);

  // Registration fields
  const [displayName, setDisplayName] = useState<string>('');
  const [regUsername, setRegUsername] = useState<string>('');
  const [regEmail, setRegEmail] = useState<string>('');
  const [regPassword, setRegPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [failedAttempts, setFailedAttempts] = useState<number>(0);
  const [cooldownSec, setCooldownSec] = useState<number>(0);

  useEffect(() => {
    if (cooldownSec <= 0) return undefined;
    const t = window.setInterval(() => {
      setCooldownSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [cooldownSec]);

  const strength = evaluatePasswordStrength(regPassword);

  function switchTab(next: AuthTab) {
    setTab(next);
    setError(null);
  }

  function applyDemoPreset(username: string, presetPassword: string) {
    setTab('signin');
    setIdentifier(username);
    setPassword(presetPassword);
    setError(null);
  }

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    if (cooldownSec > 0 || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const session = await login(identifier, password, remember);
      setFailedAttempts(0);
      onAuthenticated(session);
    } catch (err) {
      if (identifier.trim() && password) {
        const nextFails = failedAttempts + 1;
        setFailedAttempts(nextFails);
        if (nextFails >= 5) {
          setCooldownSec(15);
          setError('Too many failed attempts. Sign-in paused for 15 seconds.');
        } else {
          setError(err instanceof Error ? err.message : 'Unable to sign in.');
        }
      } else {
        setError(err instanceof Error ? err.message : 'Unable to sign in.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    if (regPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const session = await registerAccount({
        displayName,
        username: regUsername,
        email: regEmail,
        password: regPassword,
        remember: true
      });
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setSubmitting(false);
    }
  }

  const strengthColor =
    strength.score <= 1
      ? 'var(--terracotta)'
      : strength.score === 2
        ? 'var(--ochre)'
        : strength.score === 3
          ? 'var(--citron-stroke)'
          : 'var(--moss)';

  const strengthTextColor =
    strength.score <= 1
      ? 'var(--terracotta-text)'
      : strength.score === 2
        ? 'var(--ochre-text)'
        : strength.score === 3
          ? 'var(--citron-text)'
          : 'var(--moss-text)';

  return (
    <>
      <OfficialBanner />
      <div className="auth-page">
        <div className="auth-topbar">
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
        >
          {theme === 'dark' ? <Sun size={14} color="var(--citron-text)" /> : <Moon size={14} color="var(--moss-text)" />}
          <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </div>

      <div className="auth-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
          <img
            src={appLogo}
            alt="TransitOps logo"
            className="brand-logo"
            style={{ width: 44, height: 44, objectFit: 'contain', flexShrink: 0, display: 'block' }}
          />
          <div>
            <h1 style={{ fontSize: 18 }}>TransitOps</h1>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Authorized Transit Operations Access
            </div>
          </div>
        </div>

        <div
          className="subtabs"
          role="tablist"
          aria-label="Authentication mode"
          style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr' }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
              const next: AuthTab = tab === 'signin' ? 'register' : 'signin';
              switchTab(next);
              document.getElementById(`auth-tab-${next}`)?.focus();
            }
          }}
        >
          <button
            id="auth-tab-signin"
            type="button"
            role="tab"
            aria-selected={tab === 'signin'}
            aria-controls="auth-panel-signin"
            className={`subtab-btn ${tab === 'signin' ? 'active' : ''}`}
            style={{ justifyContent: 'center' }}
            onClick={() => switchTab('signin')}
          >
            Sign In
          </button>
          <button
            id="auth-tab-register"
            type="button"
            role="tab"
            aria-selected={tab === 'register'}
            aria-controls="auth-panel-register"
            className={`subtab-btn ${tab === 'register' ? 'active' : ''}`}
            style={{ justifyContent: 'center' }}
            onClick={() => switchTab('register')}
          >
            Create Account
          </button>
        </div>

        {notice && (
          <div
            role="status"
            style={{
              background: 'var(--ochre-dim)',
              border: '1px solid var(--ochre-border)',
              color: 'var(--ochre-text)',
              borderRadius: 'var(--radius-sm)',
              padding: '9px 11px',
              fontSize: 12.5,
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8
            }}
          >
            <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div className="auth-error" role="alert">
            <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
        )}

        {tab === 'signin' ? (
          <div id="auth-panel-signin" role="tabpanel" aria-labelledby="auth-tab-signin">
            <form onSubmit={(e) => void handleSignIn(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="field-group">
              <label className="field-label" htmlFor="login-identifier">
                Username or Email
              </label>
              <div className="input-wrap">
                <span className="input-icon-left">
                  <User size={14} />
                </span>
                <input
                  id="login-identifier"
                  type="text"
                  className="input"
                  style={{ width: '100%', paddingLeft: 34 }}
                  placeholder="operator or operator@transitops.io"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  autoComplete="username"
                  required
                />
              </div>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="login-password">
                Password
              </label>
              <div className="input-wrap">
                <span className="input-icon-left">
                  <Lock size={14} />
                </span>
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  className="input"
                  style={{ width: '100%', paddingLeft: 34, paddingRight: 34 }}
                  placeholder="Enter password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  className="input-icon-right"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                style={{ accentColor: 'var(--citron-stroke)' }}
              />
              Remember this session (7 days)
            </label>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: '100%', padding: '9px 14px' }}
              disabled={submitting || cooldownSec > 0}
            >
              {cooldownSec > 0
                ? `Retry in ${cooldownSec}s`
                : submitting
                  ? 'Signing in...'
                  : 'Sign In to Control Room'}
            </button>

            {DEMO_AUTH_ENABLED && (
              <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12, marginTop: 2 }}>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 7 }}>
                  Demo Accounts (local session when backend auth is unavailable):
                </div>
                <div className="pill-row">
                  {DEMO_ACCOUNTS.map((preset) => (
                    <button
                      key={preset.username}
                      type="button"
                      className="pill-btn"
                      title={`${preset.username} — ${preset.description}`}
                      onClick={() => applyDemoPreset(preset.username, preset.password)}
                    >
                      <span>{preset.label}</span>
                      <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                        {preset.role}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            </form>
          </div>
        ) : (
          <div id="auth-panel-register" role="tabpanel" aria-labelledby="auth-tab-register">
            <form onSubmit={(e) => void handleRegister(e)} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            <div className="grid-2" style={{ gap: 10 }}>
              <div className="field-group" style={{ minWidth: 0 }}>
                <label className="field-label" htmlFor="reg-display">
                  Display Name
                </label>
                <div className="input-wrap">
                  <span className="input-icon-left">
                    <User size={14} />
                  </span>
                  <input
                    id="reg-display"
                    type="text"
                    className="input"
                    style={{ width: '100%', minWidth: 0, paddingLeft: 34 }}
                    placeholder="Alex Popescu"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="field-group" style={{ minWidth: 0 }}>
                <label className="field-label" htmlFor="reg-username">
                  Username
                </label>
                <div className="input-wrap">
                  <span className="input-icon-left">
                    <AtSign size={14} />
                  </span>
                  <input
                    id="reg-username"
                    type="text"
                    className="input mono"
                    style={{ width: '100%', minWidth: 0, paddingLeft: 34 }}
                    placeholder="alex.ops"
                    value={regUsername}
                    onChange={(e) => setRegUsername(e.target.value)}
                    required
                  />
                </div>
              </div>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="reg-email">
                Email
              </label>
              <div className="input-wrap">
                <span className="input-icon-left">
                  <Mail size={14} />
                </span>
                <input
                  id="reg-email"
                  type="email"
                  className="input"
                  style={{ width: '100%', paddingLeft: 34 }}
                  placeholder="alex@transitops.io"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  required
                />
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="field-label">Assigned Role</span>
              <span className="badge badge-moss">OPERATOR — Standard Operations Access</span>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="reg-password">
                Password
              </label>
              <div className="input-wrap">
                <span className="input-icon-left">
                  <Lock size={14} />
                </span>
                <input
                  id="reg-password"
                  type={showPassword ? 'text' : 'password'}
                  className="input"
                  style={{ width: '100%', paddingLeft: 34, paddingRight: 34 }}
                  placeholder="Min. 8 characters"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="input-icon-right"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>

              {regPassword.length > 0 && (
                <div>
                  <div className="strength-bars">
                    {[1, 2, 3, 4].map((idx) => (
                      <div
                        key={idx}
                        className="strength-bar"
                        style={{ background: strength.score >= idx ? strengthColor : undefined }}
                      />
                    ))}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginTop: 4, color: 'var(--text-muted)' }}>
                    <span>Strength: <strong style={{ color: strengthTextColor }}>{strength.label}</strong></span>
                    <span style={{ display: 'inline-flex', gap: 8 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: strength.checks.length ? 'var(--moss-text)' : undefined }}>
                        <Check size={10} /> 8+ chars
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: strength.checks.caseMix ? 'var(--moss-text)' : undefined }}>
                        <Check size={10} /> Aa
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: strength.checks.numberOrSymbol ? 'var(--moss-text)' : undefined }}>
                        <Check size={10} /> 0-9 &amp; !@#
                      </span>
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="reg-confirm">
                Confirm Password
              </label>
              <div className="input-wrap">
                <span className="input-icon-left">
                  <Lock size={14} />
                </span>
                <input
                  id="reg-confirm"
                  type={showPassword ? 'text' : 'password'}
                  className="input"
                  style={{ width: '100%', paddingLeft: 34 }}
                  placeholder="Re-enter password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: '100%', padding: '9px 14px', marginTop: 2 }}
              disabled={submitting}
            >
              {submitting ? 'Creating Account...' : 'Create Account & Sign In'}
            </button>
            </form>
          </div>
        )}
      </div>
      </div>
    </>
  );
};
