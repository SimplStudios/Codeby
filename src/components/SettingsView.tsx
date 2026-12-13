import { useEffect, useState } from 'react';
import { ShieldCheck, AlertCircle, CheckCircle2, Trash2, Upload, User as UserIcon, Check, Copy } from 'lucide-react';
import type { User } from '../types';
import { validatePasswordStrength } from '../shared/codeValidator';
import { apiFetch, setMemorySessionToken } from '../utils/api';

interface SettingsViewProps {
  user: User | null;
  positiveCreations: number;
  trustedRequired: number;
  onUserUpdated: (user: User | null) => void;
  onOpenAuth: () => void;
}

async function resizeAvatarToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a PNG, JPEG, WebP, or GIF image.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = objectUrl;
    });

    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing unavailable.');

    const scale = Math.max(size / img.width, size / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const dx = (size - drawW) / 2;
    const dy = (size - drawH) / 2;
    ctx.drawImage(img, dx, dy, drawW, drawH);

    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function SettingsView({
  user,
  positiveCreations,
  trustedRequired,
  onUserUpdated,
  onOpenAuth,
}: SettingsViewProps) {
  const [username, setUsername] = useState(user?.username || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl || '');
  const [hideFollowerCount, setHideFollowerCount] = useState(user?.hideFollowerCount || false);
  const [dmPolicy, setDmPolicy] = useState<User['dmPolicy']>(user?.dmPolicy || 'everyone');
  const [usernameAvail, setUsernameAvail] = useState<'idle' | 'available' | 'taken'>('idle');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copiedEmailTemplate, setCopiedEmailTemplate] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    setUsername(user.username);
    setBio(user.bio);
    setAvatarUrl(user.avatarUrl);
    setHideFollowerCount(user.hideFollowerCount);
    setDmPolicy(user.dmPolicy);
  }, [user]);

  useEffect(() => {
    if (!user || username.trim() === user.username || username.trim().length < 3) {
      setUsernameAvail('idle');
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<{ usernameAvailable: boolean }>(
          `/api/check-availability?username=${encodeURIComponent(username.trim())}&excludeUserId=${user.id}`
        );
        setUsernameAvail(res.usernameAvailable ? 'available' : 'taken');
      } catch {
        setUsernameAvail('idle');
      }
    }, 280);
    return () => clearTimeout(timer);
  }, [username, user]);

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="rounded-xl bg-[#0F1116] hairline p-8 text-center space-y-4">
          <h1 className="font-[Outfit] text-xl font-semibold text-zinc-100">Account Settings</h1>
          <p className="text-sm text-zinc-400">Sign in to manage your username, password, and privacy preferences.</p>
          <button
            type="button"
            onClick={onOpenAuth}
            className="px-5 py-2.5 rounded-lg bg-blue-600 text-xs font-semibold text-white"
          >
            Sign In
          </button>
        </div>
      </div>
    );
  }

  const pwCheck = validatePasswordStrength(newPassword);
  const verificationEmailTemplate = `To: simplstudios@protonmail.com
Subject: Codeby Trusted Verification - @${user.username}

Hello SimplStudios,
Please verify my Codeby account for Trusted Creator status:
- Username: @${user.username}
- Account ID: #${user.id}
- Signed-in Email: ${user.email}`;

  async function handleAvatarUpload(file: File | undefined) {
    if (!file) return;
    setError('');
    try {
      const dataUrl = await resizeAvatarToDataUrl(file);
      setAvatarUrl(dataUrl);
      setNotice('Avatar ready — click Save Profile Changes to apply.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load avatar.');
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      const res = await apiFetch<{ user: User }>('/api/account', {
        method: 'PATCH',
        body: JSON.stringify({ username, bio, avatarUrl, hideFollowerCount, dmPolicy }),
      });
      onUserUpdated(res.user);
      setNotice('Profile and privacy settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setNotice('');
    setError('');
    if (!pwCheck.valid) {
      setError(pwCheck.message);
      return;
    }
    try {
      await apiFetch('/api/account/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Password updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change password.');
    }
  }

  async function handleRequestVerification() {
    setNotice('');
    setError('');
    try {
      const res = await apiFetch<{ message: string }>('/api/account/request-verification', {
        method: 'POST',
      });
      onUserUpdated({ ...user!, verificationRequested: true });
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to log verification request.');
    }
  }

  async function handleDeleteAccount() {
    try {
      await apiFetch('/api/account', { method: 'DELETE' });
      setMemorySessionToken(null);
      onUserUpdated(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete account.');
    }
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="pb-4 hairline-b">
        <h1 className="font-[Outfit] text-2xl font-bold text-zinc-100">Account & Privacy</h1>
        <p className="text-xs text-zinc-400 mt-1 font-mono tabular-nums">
          Account #{user.id} · {user.email}
        </p>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Trusted Account Status */}
      <section className="rounded-xl bg-[#0F1116] hairline p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className={`w-5 h-5 ${user.isTrusted ? 'text-blue-400' : 'text-zinc-500'}`} />
            <h2 className="font-[Outfit] text-lg font-semibold text-zinc-100">
              Trusted Account Status
            </h2>
          </div>
          <span className={`text-xs font-semibold ${user.isTrusted ? 'text-blue-400' : 'text-zinc-400'}`}>
            {user.isTrusted ? 'Trusted Active' : 'Standard Account'}
          </span>
        </div>

        <p className="text-xs text-zinc-400 leading-relaxed">
          Trusted accounts can block HTML downloads on their creations. Both steps below are required:
        </p>

        <div className="space-y-3 text-xs">
          <div className="p-3.5 rounded-lg bg-[#090A0D] hairline space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-200 font-medium">
                1. Email Verification via <span className="text-blue-400">simplstudios@protonmail.com</span>
              </span>
              {user.emailVerified ? (
                <span className="text-emerald-400 flex items-center gap-1 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleRequestVerification}
                  className="px-3 py-1 rounded bg-blue-600/20 text-blue-300 hover:bg-blue-600/30 shrink-0"
                >
                  {user.verificationRequested ? 'Requested' : 'Log Request'}
                </button>
              )}
            </div>
            <p className="text-zinc-400">
              Send an email from your signed-in address (<span className="font-mono text-zinc-200">{user.email}</span>) and include:
            </p>
            <ul className="text-zinc-300 space-y-1 pl-4 list-disc">
              <li>Subject: <span className="font-mono text-zinc-100">Codeby Trusted Verification - @{user.username}</span></li>
              <li>Your signed-in email: <span className="font-mono text-zinc-100">{user.email}</span></li>
              <li>Your exact username (<span className="font-mono text-zinc-100">@{user.username}</span>) and Account ID (<span className="font-mono text-zinc-100">#{user.id}</span>)</li>
            </ul>
            {!user.emailVerified && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(verificationEmailTemplate);
                  } catch {
                    // ignore
                  }
                  setCopiedEmailTemplate(true);
                  setTimeout(() => setCopiedEmailTemplate(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#161923] hover:bg-[#1E2230] hairline text-[11px] text-zinc-200"
              >
                {copiedEmailTemplate ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedEmailTemplate ? 'Copied email template' : 'Copy verification email template'}
              </button>
            )}
          </div>

          <div className="p-3.5 rounded-lg bg-[#090A0D] hairline flex items-center justify-between">
            <span className="text-zinc-300">
              2. Have at least {trustedRequired} published public creations with positive ratings
            </span>
            <span className="font-mono tabular-nums text-zinc-200">
              {positiveCreations} / {trustedRequired}
            </span>
          </div>
        </div>
      </section>

      {/* Profile & Privacy Form */}
      <form onSubmit={handleSaveProfile} className="rounded-xl bg-[#0F1116] hairline p-6 space-y-4">
        <h2 className="font-[Outfit] text-lg font-semibold text-zinc-100">Profile & Anti-Fan Controls</h2>

        {/* Avatar File Upload */}
        <div className="flex items-center gap-4 pb-2">
          <div className="w-16 h-16 rounded-2xl bg-[#090A0D] hairline overflow-hidden flex items-center justify-center shrink-0">
            {avatarUrl ? (
              <img src={avatarUrl} alt={username} className="w-full h-full object-cover" />
            ) : (
              <UserIcon className="w-7 h-7 text-zinc-500" />
            )}
          </div>
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-zinc-200">Profile Avatar</div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="px-3 py-1.5 rounded-lg bg-[#161923] hover:bg-[#1E2230] hairline text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5 text-blue-400" />
                Upload Avatar Image
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => void handleAvatarUpload(e.target.files?.[0])}
                />
              </label>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => setAvatarUrl('')}
                  className="px-2.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-rose-300"
                >
                  Remove
                </button>
              )}
            </div>
            <p className="text-[11px] text-zinc-500">PNG, JPEG, WebP, or GIF — cropped cleanly to 256×256.</p>
          </div>
        </div>

        <div>
          <label htmlFor="set-username" className="block text-xs font-medium text-zinc-300 mb-1.5">
            Username
          </label>
          <input
            id="set-username"
            type="text"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
          />
          {usernameAvail === 'available' && (
            <p className="mt-1 text-xs text-emerald-400">Username is available</p>
          )}
          {usernameAvail === 'taken' && (
            <p className="mt-1 text-xs text-rose-400 flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5" /> Username is already taken
            </p>
          )}
        </div>

        <div>
          <label htmlFor="set-bio" className="block text-xs font-medium text-zinc-300 mb-1.5">
            Bio
          </label>
          <textarea
            id="set-bio"
            rows={2}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
          />
        </div>

        <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={hideFollowerCount}
            onChange={(e) => setHideFollowerCount(e.target.checked)}
            className="accent-blue-600"
          />
          <span>Hide follower count from public profile</span>
        </label>

        <div>
          <label htmlFor="set-dm" className="block text-xs font-medium text-zinc-300 mb-1.5">
            Who can direct message you?
          </label>
          <select
            id="set-dm"
            value={dmPolicy}
            onChange={(e) => setDmPolicy(e.target.value as User['dmPolicy'])}
            className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
          >
            <option value="open">Everyone (no request approval)</option>
            <option value="everyone">Everyone (with request approval)</option>
            <option value="followers">Followers Only</option>
            <option value="friends">Mutual Friends Only (both follow each other)</option>
            <option value="disabled">Disabled (No DM requests)</option>
          </select>
        </div>

        <button
          type="submit"
          disabled={usernameAvail === 'taken'}
          className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white"
        >
          Save Profile Changes
        </button>
      </form>

      {/* Password Change */}
      <form onSubmit={handleChangePassword} className="rounded-xl bg-[#0F1116] hairline p-6 space-y-4">
        <h2 className="font-[Outfit] text-lg font-semibold text-zinc-100">Change Password</h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="cur-pass" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Current Password
            </label>
            <input
              id="cur-pass"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label htmlFor="new-pass" className="block text-xs font-medium text-zinc-300 mb-1.5">
              New Password
            </label>
            <input
              id="new-pass"
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>
        {newPassword.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            {[
              { ok: pwCheck.hasMinLength, label: '8+ characters' },
              { ok: pwCheck.hasUppercase, label: 'Uppercase letter' },
              { ok: pwCheck.hasNumber, label: 'Number' },
              { ok: pwCheck.hasSpecial, label: 'Special char' },
            ].map((rule) => (
              <div key={rule.label} className={`flex items-center gap-1 ${rule.ok ? 'text-emerald-400' : 'text-zinc-500'}`}>
                <Check className="w-3 h-3" />
                <span>{rule.label}</span>
              </div>
            ))}
          </div>
        )}
        <button
          type="submit"
          disabled={!pwCheck.valid}
          className="px-4 py-2 rounded-lg bg-[#161923] hover:bg-[#1E2230] disabled:opacity-50 hairline text-xs font-semibold text-zinc-100"
        >
          Update Password
        </button>
      </form>

      {/* Delete Account */}
      {user.role !== 'admin' && (
        <section className="rounded-xl bg-[#0F1116] hairline p-6 space-y-3">
          <h2 className="font-[Outfit] text-base font-semibold text-rose-300 flex items-center gap-2">
            <Trash2 className="w-4 h-4" /> Delete Account
          </h2>
          <p className="text-xs text-zinc-400">
            Permanently remove your account, saved items, and uploaded HTML projects.
          </p>
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="px-4 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
            >
              Delete My Account
            </button>
          ) : (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleDeleteAccount}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white"
              >
                Confirm Permanent Deletion
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="text-xs text-zinc-400 hover:text-zinc-200"
              >
                Cancel
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
