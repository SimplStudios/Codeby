import { useEffect, useState } from 'react';
import {
  ShieldCheck,
  UserPlus,
  UserCheck,
  MessageSquare,
  Ban,
  Flag,
  Pin,
  Users,
  EyeOff,
} from 'lucide-react';
import type { AppRoute, Creation, CreatorProfile, User } from '../types';
import { apiFetch } from '../utils/api';
import { CreationCard } from './CreationCard';

interface ProfileViewProps {
  username: string;
  currentUser: User | null;
  onNavigate: (route: AppRoute) => void;
  onOpenAuth: () => void;
}

export function ProfileView({ username, currentUser, onNavigate, onOpenAuth }: ProfileViewProps) {
  const [profile, setProfile] = useState<CreatorProfile | null>(null);
  const [pinned, setPinned] = useState<Creation[]>([]);
  const [projects, setProjects] = useState<Creation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [notice, setNotice] = useState('');

  async function loadProfile() {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{
        profile: CreatorProfile;
        pinnedProjects: Creation[];
        projects: Creation[];
      }>(`/api/users/${encodeURIComponent(username)}`);
      setProfile(res.profile);
      setPinned(res.pinnedProjects);
      setProjects(res.projects);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load creator profile.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadProfile();
  }, [username, currentUser?.id]);

  async function handleFollow() {
    if (!currentUser) {
      onOpenAuth();
      return;
    }
    if (!profile) return;
    const res = await apiFetch<{ following: boolean; isFriend: boolean }>(
      `/api/users/${profile.id}/follow`,
      { method: 'POST' }
    );
    setProfile((p) =>
      p
        ? {
            ...p,
            isFollowing: res.following,
            isFriend: res.isFriend,
            followersCount:
              p.followersCount !== null
                ? p.followersCount + (res.following ? 1 : -1)
                : null,
          }
        : null
    );
  }

  async function handleBlock() {
    if (!currentUser) {
      onOpenAuth();
      return;
    }
    if (!profile) return;
    const res = await apiFetch<{ blocked: boolean }>(`/api/users/${profile.id}/block`, {
      method: 'POST',
    });
    setProfile((p) => (p ? { ...p, isBlocked: res.blocked, isFollowing: false, isFriend: false } : null));
    setNotice(res.blocked ? `Blocked @${profile.username}.` : `Unblocked @${profile.username}.`);
  }

  async function handleTogglePin(creationId: string) {
    await apiFetch(`/api/creations/${creationId}/pin`, { method: 'POST' });
    await loadProfile();
  }

  async function handleReportSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!profile || !reportReason.trim()) return;
    await apiFetch('/api/reports', {
      method: 'POST',
      body: JSON.stringify({
        targetType: 'user',
        targetId: profile.id,
        reason: reportReason.trim(),
      }),
    });
    setReportOpen(false);
    setReportReason('');
    setNotice('Report submitted for moderation review.');
  }

  if (loading) {
    return (
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-10">
        <div className="h-44 rounded-xl bg-[#0F1116] hairline animate-pulse" />
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-12">
        <div className="rounded-xl bg-[#0F1116] hairline p-8 text-center text-sm text-zinc-400">
          {error || 'Creator not found.'}
        </div>
      </div>
    );
  }

  const isOwner = currentUser?.id === profile.id;

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Profile Header Card */}
      <section className="rounded-xl bg-[#0F1116] hairline p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="flex items-start sm:items-center gap-5">
          {profile.avatarUrl ? (
            <img
              src={profile.avatarUrl}
              alt={profile.username}
              referrerPolicy="no-referrer"
              className="w-20 h-20 rounded-xl object-cover hairline shrink-0"
            />
          ) : (
            <div className="w-20 h-20 rounded-xl bg-[#161923] hairline flex items-center justify-center font-[Outfit] text-2xl font-bold text-blue-400 shrink-0">
              {profile.username.slice(0, 2).toUpperCase()}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-[Outfit] text-2xl font-bold text-zinc-100">
                @{profile.username}
              </h1>
              {profile.isTrusted && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-400">
                  <ShieldCheck className="w-4 h-4" />
                  Trusted Creator
                </span>
              )}
              {profile.isFriend && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                  <Users className="w-3.5 h-3.5" />
                  Mutual Friend
                </span>
              )}
            </div>

            <p className="text-sm text-zinc-400 max-w-2xl">
              {profile.bio || 'Building HTML experiments on Codeby.'}
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-zinc-400 tabular-nums">
              <span className="font-mono text-zinc-500">Account #{profile.id}</span>
              <span aria-hidden="true">·</span>
              {profile.followersCount === null ? (
                <span className="inline-flex items-center gap-1 text-zinc-500">
                  <EyeOff className="w-3.5 h-3.5" /> Followers hidden
                </span>
              ) : (
                <span>
                  <strong className="text-zinc-200">{profile.followersCount}</strong> followers
                </span>
              )}
              <span aria-hidden="true">·</span>
              <span>
                <strong className="text-zinc-200">{profile.followingCount}</strong> following
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="text-zinc-200">{projects.length}</strong> projects
              </span>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isOwner ? (
            <button
              type="button"
              onClick={() => onNavigate({ page: 'settings' })}
              className="px-4 py-2 rounded-lg bg-[#161923] hover:bg-[#1D212E] hairline text-xs font-semibold text-zinc-100"
            >
              Edit Profile & Privacy
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleFollow}
                className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  profile.isFollowing
                    ? 'bg-[#171B26] hairline text-zinc-200 hover:bg-[#1E2332]'
                    : 'bg-blue-600 hover:bg-blue-500 text-white'
                }`}
              >
                {profile.isFollowing ? (
                  <>
                    <UserCheck className="w-3.5 h-3.5" />
                    Following
                  </>
                ) : (
                  <>
                    <UserPlus className="w-3.5 h-3.5" />
                    Follow
                  </>
                )}
              </button>

              {profile.dmPolicy !== 'disabled' && !profile.isBlocked && (
                <button
                  type="button"
                  onClick={() => {
                    if (!currentUser) {
                      onOpenAuth();
                      return;
                    }
                    onNavigate({ page: 'messages', peerId: profile.id });
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#141720] hover:bg-[#1B1F2B] hairline text-xs font-medium text-zinc-200 flex items-center gap-1.5"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Message
                </button>
              )}

              <button
                type="button"
                onClick={handleBlock}
                className="px-3 py-2 rounded-lg bg-[#141720] hover:bg-rose-500/10 hairline text-xs text-zinc-400 hover:text-rose-300 flex items-center gap-1.5"
              >
                <Ban className="w-3.5 h-3.5" />
                {profile.isBlocked ? 'Unblock' : 'Block'}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!currentUser) {
                    onOpenAuth();
                    return;
                  }
                  setReportOpen((v) => !v);
                }}
                aria-label="Report user"
                className="p-2 rounded-lg bg-[#141720] hover:bg-amber-500/10 hairline text-zinc-400 hover:text-amber-300"
              >
                <Flag className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </section>

      {notice && (
        <div className="p-3 rounded-lg bg-blue-500/10 border border-blue-500/25 text-xs text-blue-200">
          {notice}
        </div>
      )}

      {reportOpen && (
        <form onSubmit={handleReportSubmit} className="p-4 rounded-xl bg-[#0F1116] hairline space-y-3">
          <div className="text-xs font-semibold text-zinc-200">Report @{profile.username}</div>
          <textarea
            required
            rows={2}
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            placeholder="Describe the issue for SimplStudios moderation..."
            className="w-full px-3 py-2 text-xs rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setReportOpen(false)}
              className="px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white"
            >
              Submit Report
            </button>
          </div>
        </form>
      )}

      {/* Pinned Projects */}
      {pinned.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center gap-2 text-zinc-100">
            <Pin className="w-4 h-4 text-blue-400" />
            <h2 className="font-[Outfit] text-lg font-semibold">Pinned HTML Projects</h2>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {pinned.map((item) => (
              <div key={`pin-${item.id}`} className="space-y-2">
                <CreationCard creation={item} onNavigate={onNavigate} />
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => handleTogglePin(item.id)}
                    className="text-[11px] text-zinc-400 hover:text-blue-400"
                  >
                    Unpin from profile
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* All Projects */}
      <section className="space-y-4">
        <h2 className="font-[Outfit] text-lg font-semibold text-zinc-100">
          All Creations
        </h2>
        {projects.length === 0 ? (
          <div className="rounded-xl bg-[#0F1116] hairline p-8 text-center text-sm text-zinc-400">
            No published creations yet.
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {projects.map((item) => (
              <div key={item.id} className="space-y-2">
                <CreationCard creation={item} onNavigate={onNavigate} />
                {isOwner && (
                  <div className="flex items-center gap-4 text-[11px] text-zinc-400">
                    <button
                      type="button"
                      onClick={() => handleTogglePin(item.id)}
                      className="hover:text-blue-400"
                    >
                      {item.isPinned ? 'Unpin' : 'Pin to profile'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'publish', editId: item.id })}
                      className="hover:text-zinc-200"
                    >
                      Edit
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
