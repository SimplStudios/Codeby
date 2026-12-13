import { useEffect, useState } from 'react';
import { X, AlertCircle, CheckCircle2, Check } from 'lucide-react';
import type { AppRoute, User } from '../types';
import { validatePasswordStrength } from '../shared/codeValidator';
import { apiFetch, setMemorySessionToken } from '../utils/api';

interface AuthModalProps {
  open: boolean;
  initialMode: 'login' | 'register';
  onClose: () => void;
  onNavigate: (route: AppRoute) => void;
  onSuccess: (user: User) => void;
}

function AuthMascot({
  focusField,
  mode,
  typedLength,
  isHappy,
  isError,
}: {
  focusField: 'none' | 'text' | 'password';
  mode: 'login' | 'register';
  typedLength: number;
  isHappy: boolean;
  isError: boolean;
}) {
  const hidingEyes = focusField === 'password';

  let headline = mode === 'register' ? 'Welcome to Codeby!' : 'Welcome back to Codeby!';
  let subline = 'Byte-Bot & Tag solemnly swear they only judge unclosed <div>s.';

  if (hidingEyes) {
    const quips = [
      ['Blindfold Protocol Engaged!', 'Not peeking. Definitely not peeking. Probably.'],
      ['Optical Sensors Offline!', 'Byte-Bot is humming loudly so it cannot hear you type.'],
      ['Secret Mode Activated!', 'Tag turned around and put on tiny sunglasses.'],
    ];
    const pick = quips[typedLength % quips.length];
    headline = pick[0];
    subline = pick[1];
  } else if (isError) {
    headline = 'Whoa! Byte-Bot dropped a semicolon!';
    subline = 'Check those credentials before Tag hits Ctrl+Z in panic.';
  } else if (isHappy) {
    headline = mode === 'register' ? 'Crispy credentials! Ready for launch!' : 'Systems green! Enter the Square!';
    subline = 'Byte-Bot already warmed up the HTML sandbox for you.';
  } else if (focusField === 'text') {
    headline = typedLength > 0 ? 'Ooh, nice handle!' : 'Who goes there, code wizard?';
    subline = 'Type away — Tag is taking wildly inaccurate notes.';
  }

  const bodyAnimClass = isError
    ? 'bytebot-shake'
    : isHappy
    ? 'bytebot-hop'
    : 'bytebot-float';

  const eyeShiftX = focusField === 'text' ? Math.min(2.5, 0.8 + (typedLength % 4) * 0.4) : 0;

  return (
    <div className="flex items-center gap-3.5 px-6 py-3.5 bg-[#0B0D13] hairline-b">
      {/* Main Animated Byte-Bot & Tag-Team */}
      <svg
        width="72"
        height="62"
        viewBox="0 0 72 62"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`shrink-0 ${bodyAnimClass}`}
        aria-hidden="true"
      >
        {/* Happy orbit sparkles */}
        {isHappy && !hidingEyes && (
          <g>
            <circle cx="8" cy="14" r="1.8" fill="#34D399" />
            <circle cx="62" cy="11" r="1.6" fill="#60A5FA" />
            <path d="M12 6 L13 9 L16 10 L13 11 L12 14 L11 11 L8 10 L11 9 Z" fill="#FBBF24" />
          </g>
        )}

        {/* Antenna */}
        <g className="bytebot-antenna">
          <line x1="33" y1="6" x2="33" y2="14" stroke="#60A5FA" strokeWidth="2" strokeLinecap="round" />
          <circle
            cx="33"
            cy="5.5"
            r="3.2"
            fill={isHappy ? '#34D399' : isError ? '#F87171' : hidingEyes ? '#A78BFA' : '#3B82F6'}
          />
        </g>

        {/* Ears / Bolts */}
        <rect x="7" y="24" width="4" height="10" rx="2" fill="#2563EB" fillOpacity="0.65" />
        <rect x="55" y="24" width="4" height="10" rx="2" fill="#2563EB" fillOpacity="0.65" />

        {/* Head */}
        <rect x="11" y="14" width="44" height="35" rx="11" fill="#151926" stroke="#2D364D" strokeWidth="1.5" />

        {/* Comic sweat drop on error */}
        {isError && (
          <path
            d="M50 16 C52 19 52.5 21 50 22 C47.5 21 48 19 50 16 Z"
            fill="#38BDF8"
            className="bytebot-sweat"
          />
        )}

        {/* Visor */}
        <rect x="16.5" y="20" width="33" height="18" rx="6" fill="#090B10" stroke="#2563EB" strokeOpacity="0.55" />

        {/* Eyes / Paws / Happy Arcs */}
        {hidingEyes ? (
          <g>
            {/* Animated paws covering visor */}
            <rect x="17.5" y="20" width="13" height="17" rx="5.5" fill="#1E293B" stroke="#60A5FA" strokeWidth="1.3" />
            <rect x="35.5" y="20" width="13" height="17" rx="5.5" fill="#1E293B" stroke="#60A5FA" strokeWidth="1.3" />
            <line x1="21" y1="25" x2="21" y2="29" stroke="#60A5FA" strokeWidth="1.2" strokeLinecap="round" />
            <line x1="24" y1="24" x2="24" y2="29" stroke="#60A5FA" strokeWidth="1.2" strokeLinecap="round" />
            <line x1="42" y1="24" x2="42" y2="29" stroke="#60A5FA" strokeWidth="1.2" strokeLinecap="round" />
            <line x1="45" y1="25" x2="45" y2="29" stroke="#60A5FA" strokeWidth="1.2" strokeLinecap="round" />
          </g>
        ) : isHappy ? (
          <g>
            <path d="M21 29 Q24.5 24 28 29" stroke="#34D399" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M38 29 Q41.5 24 45 29" stroke="#34D399" strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="19" cy="34" r="2.2" fill="#F472B6" fillOpacity="0.45" />
            <circle cx="47" cy="34" r="2.2" fill="#F472B6" fillOpacity="0.45" />
          </g>
        ) : isError ? (
          <g>
            <path d="M21 25 L26 31 M26 25 L21 31" stroke="#FB7185" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M40 25 L45 31 M45 25 L40 31" stroke="#FB7185" strokeWidth="2.2" strokeLinecap="round" />
          </g>
        ) : (
          <g className="bytebot-blink">
            <circle cx={24.5 + eyeShiftX} cy={focusField === 'text' ? 29.5 : 28.5} r="3.2" fill="#60A5FA" />
            <circle cx={25.5 + eyeShiftX} cy={focusField === 'text' ? 28.3 : 27.3} r="1" fill="#EFF6FF" />
            <circle cx={41.5 + eyeShiftX} cy={focusField === 'text' ? 29.5 : 28.5} r="3.2" fill="#60A5FA" />
            <circle cx={42.5 + eyeShiftX} cy={focusField === 'text' ? 28.3 : 27.3} r="1" fill="#EFF6FF" />
          </g>
        )}

        {/* Mouth */}
        <path
          d={
            hidingEyes
              ? 'M29 42 Q33 44 37 42'
              : isHappy
              ? 'M26 41 Q33 46 40 41'
              : isError
              ? 'M27 44 Q33 39 39 44'
              : 'M28 42 Q33 43.5 38 42'
          }
          stroke={isHappy ? '#34D399' : isError ? '#FB7185' : '#94A3B8'}
          strokeWidth="1.9"
          strokeLinecap="round"
        />

        {/* Companion Tag Mini-Sprite */}
        <g className="bytebot-tag">
          <circle cx="60" cy="48" r="8" fill="#1D4ED8" stroke="#93C5FD" strokeWidth="1.3" />
          <text x="60" y="51" textAnchor="middle" fill="#EFF6FF" fontSize="7.5" fontFamily="monospace" fontWeight="700">
            &lt;/&gt;
          </text>
        </g>
      </svg>

      <div className="text-xs min-w-0">
        <div className="font-[Outfit] font-semibold text-zinc-100 leading-snug">{headline}</div>
        <p className="text-zinc-400 text-[11px] mt-0.5 leading-snug">{subline}</p>
      </div>
    </div>
  );
}

export function AuthModal({ open, initialMode, onClose, onNavigate, onSuccess }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [focusField, setFocusField] = useState<'none' | 'text' | 'password'>('none');
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setError('');
    setFocusField('none');
  }, [initialMode, open]);

  useEffect(() => {
    if (mode !== 'register' || username.trim().length < 3) {
      setUsernameStatus('idle');
      return;
    }
    setUsernameStatus('checking');
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<{ usernameAvailable: boolean }>(
          `/api/check-availability?username=${encodeURIComponent(username.trim())}`
        );
        setUsernameStatus(res.usernameAvailable ? 'available' : 'taken');
      } catch {
        setUsernameStatus('idle');
      }
    }, 280);
    return () => clearTimeout(timer);
  }, [username, mode]);

  if (!open) return null;

  const pwCheck = validatePasswordStrength(password);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (mode === 'register' && !pwCheck.valid) {
      setError(pwCheck.message);
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'register') {
        const res = await apiFetch<{ user: User; sessionToken: string }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ username, email, password }),
        });
        setMemorySessionToken(res.sessionToken);
        onSuccess(res.user);
        onClose();
      } else {
        const res = await apiFetch<{ user: User; sessionToken: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier, password }),
        });
        setMemorySessionToken(res.sessionToken);
        onSuccess(res.user);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        className="w-full max-w-md rounded-xl bg-[#0F1117] hairline shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 hairline-b flex items-center justify-between">
          <h2 id="auth-modal-title" className="text-base font-semibold text-zinc-100">
            {mode === 'register' ? 'Join Codeby' : 'Sign In to Codeby'}
          </h2>
          <button
            type="button"
            aria-label="Close sign in dialog"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <AuthMascot
          focusField={focusField}
          mode={mode}
          typedLength={
            focusField === 'password'
              ? password.length
              : mode === 'register'
              ? username.length + email.length
              : identifier.length
          }
          isHappy={mode === 'register' ? pwCheck.valid : Boolean(identifier && password)}
          isError={Boolean(error)}
        />

        <div className="px-6 pt-3 flex gap-1 bg-[#0B0C10] hairline-b pb-3">
          {(['login', 'register'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setMode(tab);
                setError('');
              }}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                mode === tab
                  ? 'bg-[#181B24] text-zinc-100 hairline'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {tab === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {mode === 'register' && (
            <>
              <div>
                <label htmlFor="reg-username" className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Username
                </label>
                <input
                  id="reg-username"
                  type="text"
                  required
                  minLength={3}
                  maxLength={24}
                  value={username}
                  onFocus={() => setFocusField('text')}
                  onBlur={() => setFocusField('none')}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="mountain_dev"
                  className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
                />
                {usernameStatus === 'available' && (
                  <p className="mt-1 text-xs text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Username is available
                  </p>
                )}
                {usernameStatus === 'taken' && (
                  <p className="mt-1 text-xs text-rose-400 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" /> Username is already taken
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="reg-email" className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Email Address
                </label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  value={email}
                  onFocus={() => setFocusField('text')}
                  onBlur={() => setFocusField('none')}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
                />
              </div>
            </>
          )}

          {mode === 'login' && (
            <div>
              <label htmlFor="login-id" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Email or Username
              </label>
              <input
                id="login-id"
                type="text"
                required
                value={identifier}
                onFocus={() => setFocusField('text')}
                onBlur={() => setFocusField('none')}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="username or email"
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={mode === 'register' ? 8 : 1}
              value={password}
              onFocus={() => setFocusField('password')}
              onBlur={() => setFocusField('none')}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
            />
            {mode === 'register' && (
              <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
                {[
                  { ok: pwCheck.hasMinLength, label: '8+ characters' },
                  { ok: pwCheck.hasUppercase, label: 'Uppercase letter' },
                  { ok: pwCheck.hasNumber, label: 'At least 1 number' },
                  { ok: pwCheck.hasSpecial, label: 'Special character' },
                ].map((rule) => (
                  <div
                    key={rule.label}
                    className={`flex items-center gap-1 ${rule.ok ? 'text-emerald-400' : 'text-zinc-500'}`}
                  >
                    <Check className="w-3 h-3 shrink-0" />
                    <span>{rule.label}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={
              submitting ||
              (mode === 'register' && (usernameStatus === 'taken' || !pwCheck.valid))
            }
            className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-semibold text-white transition-colors"
          >
            {submitting
              ? 'Entering the Square...'
              : mode === 'register'
              ? 'Create Account & Enter'
              : 'Sign In'}
          </button>

          <p className="text-[11px] text-zinc-500 text-center">
            By continuing, you agree to our{' '}
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate({ page: 'terms' });
              }}
              className="text-zinc-300 hover:text-blue-400 underline"
            >
              Terms of Service
            </button>{' '}
            and{' '}
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate({ page: 'privacy' });
              }}
              className="text-zinc-300 hover:text-blue-400 underline"
            >
              Privacy Policy
            </button>
            .
          </p>
        </form>
      </div>
    </div>
  );
}
