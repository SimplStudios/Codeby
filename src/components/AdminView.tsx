import { useEffect, useState } from 'react';
import { Shield, Star, Ban, Trash2, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { AppRoute, User } from '../types';
import { apiFetch } from '../utils/api';

interface AdminOverview {
  users: Array<User & { flagReason: string }>;
  reports: Array<{
    id: string;
    reporterUsername: string;
    targetType: string;
    targetId: string;
    reason: string;
    status: string;
    createdAt: string;
  }>;
  securityFlags: Array<{
    id: string;
    userId: string;
    username: string;
    projectTitle: string;
    reasons: string[];
    snippet: string;
    status: string;
    createdAt: string;
  }>;
  creations: Array<{
    id: string;
    title: string;
    authorId: string;
    authorUsername: string;
    visibility: string;
    isFeatured: boolean;
    viewsCount: number;
    likesCount: number;
  }>;
}

interface AdminViewProps {
  user: User | null;
  onNavigate: (route: AppRoute) => void;
  onOpenLogin: () => void;
}

export function AdminView({ user, onNavigate, onOpenLogin }: AdminViewProps) {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [tab, setTab] = useState<'creations' | 'users' | 'reports' | 'flags'>('creations');
  const [loading, setLoading] = useState(true);

  async function loadOverview() {
    setLoading(true);
    try {
      const res = await apiFetch<AdminOverview>('/api/admin/overview');
      setData(res);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (user?.role === 'admin') {
      void loadOverview();
    } else {
      setLoading(false);
    }
  }, [user?.id, user?.role]);

  if (!user || user.role !== 'admin') {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="rounded-xl bg-[#0F1116] hairline p-8 text-center space-y-4">
          <Shield className="w-8 h-8 text-blue-400 mx-auto" />
          <h1 className="font-[Outfit] text-xl font-semibold text-zinc-100">
            Moderation Console
          </h1>
          <p className="text-sm text-zinc-400">
            This area is restricted to authorized SimplStudios moderators.
          </p>
          <button
            type="button"
            onClick={onOpenLogin}
            className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
          >
            Sign In
          </button>
        </div>
      </div>
    );
  }

  async function toggleFeature(id: string) {
    await apiFetch(`/api/admin/creations/${id}/feature`, { method: 'POST' });
    await loadOverview();
  }

  async function deletePost(id: string) {
    await apiFetch(`/api/creations/${id}`, { method: 'DELETE' });
    await loadOverview();
  }

  async function toggleBan(id: string) {
    await apiFetch(`/api/admin/users/${id}/ban`, { method: 'POST' });
    await loadOverview();
  }

  async function verifyEmail(id: string) {
    await apiFetch(`/api/admin/users/${id}/verify-email`, { method: 'POST' });
    await loadOverview();
  }

  async function clearFlag(id: string) {
    await apiFetch(`/api/admin/users/${id}/clear-flag`, { method: 'POST' });
    await loadOverview();
  }

  async function resolveReport(id: string, action: 'resolve' | 'dismiss') {
    await apiFetch(`/api/admin/reports/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    await loadOverview();
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 hairline-b">
        <div>
          <h1 className="font-[Outfit] text-2xl font-bold text-zinc-100 flex items-center gap-2">
            <Shield className="w-5 h-5 text-blue-400" />
            Moderation Console
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Review reports, security flags, creator verifications, and featured projects.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0F1116] hairline w-fit">
          {(
            [
              { id: 'creations', label: `Creations (${data?.creations.length ?? 0})` },
              { id: 'users', label: `Users (${data?.users.length ?? 0})` },
              { id: 'reports', label: `Reports (${data?.reports.filter((r) => r.status === 'open').length ?? 0})` },
              { id: 'flags', label: `Malware Flags (${data?.securityFlags.filter((f) => f.status === 'open').length ?? 0})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                tab === t.id ? 'bg-blue-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {loading || !data ? (
        <div className="h-64 rounded-xl bg-[#0F1116] hairline animate-pulse" />
      ) : (
        <>
          {tab === 'creations' && (
            <div className="rounded-xl bg-[#0F1116] hairline overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="hairline-b text-zinc-400 bg-[#0C0E13]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Project</th>
                    <th className="px-4 py-3 font-medium">Creator</th>
                    <th className="px-4 py-3 font-medium">Visibility</th>
                    <th className="px-4 py-3 font-medium text-right">Views / Likes</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {data.creations.map((c) => (
                    <tr key={c.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => onNavigate({ page: 'project', id: c.id })}
                          className="font-medium text-zinc-100 hover:text-blue-400"
                        >
                          {c.title}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-zinc-400">@{c.authorUsername}</td>
                      <td className="px-4 py-3 text-zinc-400 capitalize">{c.visibility}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-300">
                        {c.viewsCount} / {c.likesCount}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleFeature(c.id)}
                          className={`px-2.5 py-1 rounded text-[11px] font-medium inline-flex items-center gap-1 ${
                            c.isFeatured
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-[#161923] text-zinc-300 hover:text-white'
                          }`}
                        >
                          <Star className="w-3 h-3" />
                          {c.isFeatured ? 'Featured' : 'Feature'}
                        </button>
                        <button
                          type="button"
                          onClick={() => deletePost(c.id)}
                          className="px-2.5 py-1 rounded bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 text-[11px] inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'users' && (
            <div className="rounded-xl bg-[#0F1116] hairline overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="hairline-b text-zinc-400 bg-[#0C0E13]">
                  <tr>
                    <th className="px-4 py-3 font-medium">User</th>
                    <th className="px-4 py-3 font-medium">Email</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {data.users.map((u) => (
                    <tr key={u.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <div className="font-medium text-zinc-100">@{u.username}</div>
                        <div className="text-[11px] font-mono text-zinc-500">#{u.id}</div>
                      </td>
                      <td className="px-4 py-3 text-zinc-400">{u.email}</td>
                      <td className="px-4 py-3 space-x-2">
                        {u.isTrusted && <span className="text-blue-400 font-medium">Trusted</span>}
                        {u.emailVerified && <span className="text-emerald-400">Email Verified</span>}
                        {u.verificationRequested && !u.emailVerified && (
                          <span className="text-amber-300">Verification Requested</span>
                        )}
                        {u.isFlagged && <span className="text-rose-400">Flagged</span>}
                        {u.isBanned && <span className="text-rose-500 font-semibold">Banned</span>}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        {!u.emailVerified && (
                          <button
                            type="button"
                            onClick={() => verifyEmail(u.id)}
                            className="px-2.5 py-1 rounded bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 text-[11px] inline-flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Verify Email
                          </button>
                        )}
                        {u.isFlagged && (
                          <button
                            type="button"
                            onClick={() => clearFlag(u.id)}
                            className="px-2.5 py-1 rounded bg-[#161923] text-zinc-300 text-[11px]"
                          >
                            Clear Flag
                          </button>
                        )}
                        {u.role !== 'admin' && (
                          <button
                            type="button"
                            onClick={() => toggleBan(u.id)}
                            className="px-2.5 py-1 rounded bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 text-[11px] inline-flex items-center gap-1"
                          >
                            <Ban className="w-3 h-3" /> {u.isBanned ? 'Unban' : 'Ban'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'reports' && (
            <div className="space-y-3">
              {data.reports.length === 0 ? (
                <div className="rounded-xl bg-[#0F1116] hairline p-8 text-center text-xs text-zinc-500">
                  No community reports submitted.
                </div>
              ) : (
                data.reports.map((r) => (
                  <div key={r.id} className="rounded-xl bg-[#0F1116] hairline p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-zinc-100">
                        Report on {r.targetType} #{r.targetId} · <span className="text-zinc-400">by @{r.reporterUsername}</span>
                      </div>
                      <p className="text-xs text-zinc-300">{r.reason}</p>
                      <div className="text-[11px] text-zinc-500 capitalize">Status: {r.status}</div>
                    </div>
                    {r.status === 'open' && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => resolveReport(r.id, 'resolve')}
                          className="px-3 py-1.5 rounded-lg bg-blue-600 text-xs font-semibold text-white"
                        >
                          Mark Resolved
                        </button>
                        <button
                          type="button"
                          onClick={() => resolveReport(r.id, 'dismiss')}
                          className="px-3 py-1.5 rounded-lg bg-[#161923] hairline text-xs text-zinc-300"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'flags' && (
            <div className="space-y-3">
              {data.securityFlags.length === 0 ? (
                <div className="rounded-xl bg-[#0F1116] hairline p-8 text-center text-xs text-zinc-500">
                  No accounts flagged by malware scanner.
                </div>
              ) : (
                data.securityFlags.map((f) => (
                  <div key={f.id} className="rounded-xl bg-[#0F1116] hairline p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-rose-300 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4" />
                        @{f.username} — "{f.projectTitle}"
                      </div>
                      <span className="text-[11px] text-zinc-500 capitalize">{f.status}</span>
                    </div>
                    <div className="text-xs text-zinc-300">{f.reasons.join(' ')}</div>
                    <pre className="p-2.5 rounded bg-[#090A0D] hairline text-[11px] font-mono text-zinc-400 overflow-x-auto">
                      {f.snippet}
                    </pre>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => toggleBan(f.userId)}
                        className="px-3 py-1.5 rounded bg-rose-600 text-xs font-semibold text-white"
                      >
                        Ban Account
                      </button>
                      <button
                        type="button"
                        onClick={() => clearFlag(f.userId)}
                        className="px-3 py-1.5 rounded bg-[#161923] hairline text-xs text-zinc-300"
                      >
                        Clear Security Flag
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
