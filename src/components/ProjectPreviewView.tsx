import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
  MousePointerClick,
  Heart,
  Bookmark,
  Star,
  Download,
  GitFork,
  Share2,
  Pencil,
  Trash2,
  Flag,
  Code2,
  Eye,
  ShieldCheck,
  Lock,
  Check,
  Send,
  Columns,
} from 'lucide-react';
import type { AppRoute, CommentItem, Creation, InspectedElement, User } from '../types';
import {
  COPYRIGHT_LICENSES,
  buildPreviewDocument,
  canUserRateCreation,
  formatCustomProjectPath,
} from '../shared/codeValidator';
import { apiFetch } from '../utils/api';

interface ProjectPreviewViewProps {
  projectId?: string;
  customPath?: string;
  user: User | null;
  onNavigate: (route: AppRoute) => void;
  onOpenAuth: () => void;
}

const ZOOM_STEPS = [50, 75, 100, 125, 150, 200];
const STAR_LABELS = ['Poor', 'Fair', 'Good', 'Great', 'Masterpiece'];

export function ProjectPreviewView({
  projectId,
  customPath,
  user,
  onNavigate,
  onOpenAuth,
}: ProjectPreviewViewProps) {
  const [creation, setCreation] = useState<Creation | null>(null);
  const [userRating, setUserRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [ratingSavedNotice, setRatingSavedNotice] = useState('');
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentBody, setCommentBody] = useState('');
  const [commentError, setCommentError] = useState('');
  const [commentCooldown, setCommentCooldown] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lockedVisibility, setLockedVisibility] = useState<'private' | 'invite' | null>(null);
  const [inviteInput, setInviteInput] = useState('');

  // Previewer controls
  const [zoom, setZoom] = useState(100);
  const [inspectorEnabled, setInspectorEnabled] = useState(false);
  const [inspected, setInspected] = useState<InspectedElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'split' | 'code'>('preview');
  const [activeCodeTab, setActiveCodeTab] = useState<'html' | 'css' | 'js'>('html');
  const [copiedShare, setCopiedShare] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [notice, setNotice] = useState('');
  const previewContainerRef = useRef<HTMLDivElement>(null);

  async function loadCreation(codeOverride = '') {
    setLoading(true);
    setError('');
    setLockedVisibility(null);
    try {
      let item: Creation;
      let rating = 0;
      if (customPath) {
        const res = await apiFetch<{ item: Creation }>(
          `/api/creations/lookup?path=${encodeURIComponent(customPath)}&inviteCode=${encodeURIComponent(codeOverride)}`
        );
        item = res.item;
      } else {
        const res = await apiFetch<{ item: Creation; userRating: number }>(
          `/api/creations/${projectId}?inviteCode=${encodeURIComponent(codeOverride)}`
        );
        item = res.item;
        rating = res.userRating;
      }
      setCreation(item);
      setUserRating(rating);
      const cRes = await apiFetch<{ comments: CommentItem[] }>(`/api/creations/${item.id}/comments`);
      setComments(cRes.comments);
    } catch (err) {
      const e = err as Error & { data?: { requiresInviteCode?: boolean; visibility?: 'private' | 'invite' } };
      if (e.data?.visibility === 'private') {
        setLockedVisibility('private');
      } else if (e.data?.requiresInviteCode || e.data?.visibility === 'invite') {
        setLockedVisibility('invite');
      } else {
        setError(e.message || 'Could not load project.');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setInspected(null);
    void loadCreation();
  }, [projectId, customPath, user?.id]);

  // Countdown timer for comment spam cooldown
  useEffect(() => {
    if (commentCooldown <= 0) return;
    const timer = setTimeout(() => setCommentCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(timer);
  }, [commentCooldown]);

  // Listen for element inspection messages from sandboxed iframe
  useEffect(() => {
    function onMessage(ev: MessageEvent) {
      if (ev.data && ev.data.type === 'FJ_INSPECT_ELEMENT' && ev.data.payload) {
        setInspected(ev.data.payload as InspectedElement);
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const srcDoc = useMemo(() => {
    if (!creation) return '';
    return buildPreviewDocument({
      html: creation.htmlCode,
      css: creation.cssCode,
      js: creation.jsCode,
      inspectorEnabled,
      creditAttribution: creation.remixedCreditText || null,
    });
  }, [creation, inspectorEnabled]);

  async function toggleFullscreen() {
    const next = !isFullscreen;
    setIsFullscreen(next);
    if (next && previewContainerRef.current?.requestFullscreen) {
      try {
        await previewContainerRef.current.requestFullscreen();
      } catch {
        // CSS fullscreen overlay fallback
      }
    } else if (!next && document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    }
  }

  useEffect(() => {
    function onFsChange() {
      if (!document.fullscreenElement && isFullscreen) {
        setIsFullscreen(false);
      }
    }
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [isFullscreen]);

  async function handleLike() {
    if (!user) return onOpenAuth();
    if (!creation) return;
    const res = await apiFetch<{ liked: boolean; likesCount: number }>(`/api/creations/${creation.id}/like`, {
      method: 'POST',
    });
    setCreation({ ...creation, likedByViewer: res.liked, likesCount: res.likesCount });
  }

  async function handleSave() {
    if (!user) return onOpenAuth();
    if (!creation) return;
    const res = await apiFetch<{ saved: boolean }>(`/api/creations/${creation.id}/save`, {
      method: 'POST',
    });
    setCreation({ ...creation, savedByViewer: res.saved });
  }

  async function handleRate(stars: number) {
    if (!user) return onOpenAuth();
    if (!creation) return;
    const collabIds = (creation.collaborators || []).map((c) => c.id);
    if (!canUserRateCreation(user.id, creation.authorId, collabIds)) {
      setRatingSavedNotice('Publishers and collaborators cannot rate their own project.');
      return;
    }
    try {
      const res = await apiFetch<{ userRating: number; avgRating: number; ratingCount: number }>(
        `/api/creations/${creation.id}/rate`,
        { method: 'POST', body: JSON.stringify({ rating: stars }) }
      );
      setUserRating(res.userRating);
      setCreation({ ...creation, avgRating: res.avgRating, ratingCount: res.ratingCount });
      setRatingSavedNotice(`Rated ${res.userRating}/5 (${STAR_LABELS[res.userRating - 1]})`);
      setTimeout(() => setRatingSavedNotice(''), 2500);
    } catch (err) {
      setRatingSavedNotice(err instanceof Error ? err.message : 'Unable to submit rating.');
    }
  }

  function handleDownload() {
    if (!creation || !creation.allowDownload) return;
    const fullDoc = buildPreviewDocument({
      html: creation.htmlCode,
      css: creation.cssCode,
      js: creation.jsCode,
      creditAttribution: creation.remixedCreditText || (creation.copyrightCredit ? `"${creation.title}" by @${creation.authorUsername}` : null),
    });
    const blob = new Blob([fullDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${creation.slug}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleShare() {
    if (!creation) return;
    const sharePath = creation.customPageEnabled
      ? formatCustomProjectPath(creation.slug, creation.authorUsername, creation.id)
      : `/project/${creation.id}`;
    const fullUrl = `${window.location.origin}${sharePath}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
    } catch {
      // ignore clipboard permission fallback
    }
    setCopiedShare(true);
    setNotice(`Copied link: ${fullUrl}`);
    setTimeout(() => setCopiedShare(false), 2000);
  }

  async function handleDelete() {
    if (!creation) return;
    await apiFetch(`/api/creations/${creation.id}`, { method: 'DELETE' });
    onNavigate({ page: 'home' });
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return onOpenAuth();
    if (!creation || !commentBody.trim() || commentCooldown > 0) return;
    setCommentError('');
    try {
      const res = await apiFetch<{ comment: CommentItem }>(`/api/creations/${creation.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: commentBody.trim() }),
      });
      setComments((prev) => [res.comment, ...prev]);
      setCommentBody('');
      setCreation({ ...creation, commentsCount: creation.commentsCount + 1 });
      setCommentCooldown(15);
    } catch (err) {
      const e2 = err as Error & { data?: { retryAfterSeconds?: number } };
      if (e2.data?.retryAfterSeconds) {
        setCommentCooldown(e2.data.retryAfterSeconds);
      }
      setCommentError(e2.message || 'Could not post comment.');
    }
  }

  async function handleDeleteComment(cid: string) {
    await apiFetch(`/api/comments/${cid}`, { method: 'DELETE' });
    setComments((prev) => prev.filter((c) => c.id !== cid));
  }

  async function handleReport(e: React.FormEvent) {
    e.preventDefault();
    if (!creation || !reportReason.trim()) return;
    await apiFetch('/api/reports', {
      method: 'POST',
      body: JSON.stringify({
        targetType: 'creation',
        targetId: creation.id,
        reason: reportReason.trim(),
      }),
    });
    setReportOpen(false);
    setReportReason('');
    setNotice('Report sent to SimplStudios moderation.');
  }

  if (loading) {
    return (
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-8">
        <div className="h-[520px] rounded-xl bg-[#0F1116] hairline animate-pulse" />
      </div>
    );
  }

  if (lockedVisibility === 'private') {
    return (
      <div className="max-w-md mx-auto px-4 py-16">
        <div className="rounded-xl bg-[#0F1116] hairline p-7 text-center space-y-4">
          <div className="w-11 h-11 rounded-full bg-zinc-800/80 hairline flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5 text-zinc-300" />
          </div>
          <h1 className="font-[Outfit] text-lg font-semibold text-zinc-100">
            This HTML Project is Private
          </h1>
          <p className="text-xs text-zinc-400 leading-relaxed">
            The creator keeps this HTML project private in their personal Library.{' '}
            {!user && 'If this belongs to you, sign in to preview it.'}
          </p>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            {!user && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
              >
                Sign In
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate({ page: 'home' })}
              className="px-4 py-2 rounded-lg bg-[#161923] hairline text-xs font-medium text-zinc-200 hover:text-white"
            >
              Browse Village Square
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (lockedVisibility === 'invite') {
    return (
      <div className="max-w-md mx-auto px-4 py-16">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadCreation(inviteInput.trim());
          }}
          className="rounded-xl bg-[#0F1116] hairline p-6 space-y-4"
        >
          <div className="flex items-center gap-2 text-amber-300 text-sm font-semibold">
            <Lock className="w-4 h-4" />
            Invite-Only HTML Project
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            This creation is invite-only. Enter the private invite code shared by the creator to preview it
            {!user ? ', or sign in if you own this page.' : '.'}
          </p>
          <input
            type="text"
            required
            value={inviteInput}
            onChange={(e) => setInviteInput(e.target.value)}
            placeholder="Enter invite code..."
            className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 font-mono focus:outline-none focus:border-blue-500"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="flex-1 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
            >
              Unlock Creation
            </button>
            {!user && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="px-4 py-2.5 rounded-lg bg-[#161923] hairline text-xs font-medium text-zinc-200"
              >
                Sign In
              </button>
            )}
          </div>
        </form>
      </div>
    );
  }

  if (error || !creation) {
    return (
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-12">
        <div className="rounded-xl bg-[#0F1116] hairline p-8 text-center space-y-3">
          <p className="text-sm text-zinc-300">{error || 'Project not found.'}</p>
          <button
            type="button"
            onClick={() => onNavigate({ page: 'home' })}
            className="px-4 py-2 rounded-lg bg-blue-600 text-xs font-semibold text-white"
          >
            Return to Village Square
          </button>
        </div>
      </div>
    );
  }

  const collaboratorIds = (creation.collaborators || []).map((c) => c.id);
  const isOwnerOrAdmin = Boolean(user && (user.id === creation.authorId || user.role === 'admin'));
  const isCollaborator = Boolean(user && collaboratorIds.includes(user.id));
  const canEdit = isOwnerOrAdmin || isCollaborator;
  const canRate = canUserRateCreation(user?.id, creation.authorId, collaboratorIds);
  const customPageUrl = creation.customPageEnabled
    ? formatCustomProjectPath(creation.slug, creation.authorUsername, creation.id)
    : null;
  const licenseInfo = COPYRIGHT_LICENSES.find((l) => l.id === creation.license);
  const displayedRating = hoverRating || userRating;

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Top Info + Editor Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 hairline-b">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-[Outfit] text-2xl font-bold text-zinc-100">{creation.title}</h1>
            <span className="text-xs text-blue-400 font-medium">
              {licenseInfo?.label || (creation.copyrightCredit ? '© Attribution Required' : 'CC BY 4.0')}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'profile', username: creation.authorUsername })}
              className="inline-flex items-center gap-1 text-zinc-200 hover:text-blue-400 font-medium"
            >
              @{creation.authorUsername}
              {creation.authorTrusted && <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />}
            </button>
            {creation.collaborators && creation.collaborators.length > 0 && (
              <>
                <span className="text-zinc-500">with</span>
                {creation.collaborators.map((collab, idx) => (
                  <span key={collab.id} className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'profile', username: collab.username })}
                      className="inline-flex items-center gap-1 text-zinc-200 hover:text-blue-400 font-medium"
                    >
                      @{collab.username}
                      {collab.isTrusted && <ShieldCheck className="w-3 h-3 text-blue-400" />}
                    </button>
                    {idx < creation.collaborators!.length - 1 && <span className="text-zinc-500">,</span>}
                  </span>
                ))}
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{creation.lineCount.toLocaleString()} lines</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{creation.viewsCount} views</span>
            {customPageUrl && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-zinc-300">{customPageUrl}</span>
              </>
            )}
          </div>
          {creation.remixedCreditText && (
            <div className="text-xs text-blue-300 pt-1">
              Remixed with credit from {creation.remixedCreditText}
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleLike}
            className={`px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors hairline ${
              creation.likedByViewer
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                : 'bg-[#0F1116] text-zinc-300 hover:text-white'
            }`}
          >
            <Heart className="w-3.5 h-3.5" fill={creation.likedByViewer ? 'currentColor' : 'none'} />
            <span className="tabular-nums">{creation.likesCount}</span>
          </button>

          <button
            type="button"
            onClick={handleSave}
            className={`px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors hairline ${
              creation.savedByViewer
                ? 'bg-blue-500/15 border-blue-500/40 text-blue-300'
                : 'bg-[#0F1116] text-zinc-300 hover:text-white'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" fill={creation.savedByViewer ? 'currentColor' : 'none'} />
            {creation.savedByViewer ? 'Saved' : 'Save'}
          </button>

          <button
            type="button"
            onClick={() => {
              if (!user) return onOpenAuth();
              onNavigate({ page: 'publish', remixId: creation.id });
            }}
            className="px-3 py-2 rounded-lg bg-[#0F1116] hover:bg-[#171A23] hairline text-xs font-medium text-zinc-200 flex items-center gap-1.5"
          >
            <GitFork className="w-3.5 h-3.5 text-blue-400" />
            Remix
          </button>

          {creation.allowDownload ? (
            <button
              type="button"
              onClick={handleDownload}
              className="px-3 py-2 rounded-lg bg-[#0F1116] hover:bg-[#171A23] hairline text-xs font-medium text-zinc-200 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Download HTML
            </button>
          ) : (
            <span className="px-3 py-2 rounded-lg bg-[#0F1116] hairline text-xs text-zinc-500 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              Downloads Blocked
            </span>
          )}

          <button
            type="button"
            onClick={handleShare}
            className="px-3 py-2 rounded-lg bg-[#0F1116] hover:bg-[#171A23] hairline text-xs font-medium text-zinc-200 flex items-center gap-1.5"
          >
            {copiedShare ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5" />}
            Share
          </button>

          {canEdit && (
            <button
              type="button"
              onClick={() => onNavigate({ page: 'publish', editId: creation.id })}
              className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5"
            >
              <Pencil className="w-3.5 h-3.5" />
              Edit
            </button>
          )}
          {isOwnerOrAdmin && (
            <button
              type="button"
              aria-label="Delete creation"
              onClick={handleDelete}
              className="p-2 rounded-lg bg-[#0F1116] hover:bg-rose-500/15 hairline text-zinc-400 hover:text-rose-300"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            aria-label="Report creation"
            onClick={() => {
              if (!user) return onOpenAuth();
              setReportOpen((v) => !v);
            }}
            className="p-2 rounded-lg bg-[#0F1116] hover:bg-amber-500/10 hairline text-zinc-400 hover:text-amber-300"
          >
            <Flag className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-blue-500/10 border border-blue-500/25 text-xs text-blue-200">
          {notice}
        </div>
      )}

      {isOwnerOrAdmin && creation.visibility === 'invite' && creation.inviteCode && (
        <div className="p-3 rounded-lg bg-[#0F1116] hairline text-xs text-zinc-300 flex items-center justify-between">
          <span>
            Private Invite Code: <strong className="font-mono text-amber-300">{creation.inviteCode}</strong>
          </span>
          <span className="text-zinc-500">Share this code to grant access via Library or URL.</span>
        </div>
      )}

      {reportOpen && (
        <form onSubmit={handleReport} className="p-4 rounded-xl bg-[#0F1116] hairline space-y-3">
          <div className="text-xs font-semibold text-zinc-200">Report inappropriate content</div>
          <textarea
            required
            rows={2}
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            placeholder="Explain why this creation violates community rules..."
            className="w-full px-3 py-2 text-xs rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReportOpen(false)} className="px-3 py-1.5 text-xs text-zinc-400">
              Cancel
            </button>
            <button type="submit" className="px-3.5 py-1.5 rounded-lg bg-amber-600 text-xs font-semibold text-white">
              Submit Report
            </button>
          </div>
        </form>
      )}

      {/* Interactive Previewer Stage */}
      <div
        ref={previewContainerRef}
        className={`${
          isFullscreen
            ? 'fixed inset-0 z-50 bg-[#090A0D] flex flex-col'
            : 'rounded-xl bg-[#0F1116] hairline overflow-hidden'
        }`}
      >
        <div className="px-4 py-2.5 hairline-b bg-[#0C0E13] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#090A0D] hairline">
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 ${
                viewMode === 'preview' ? 'bg-[#191D29] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Preview
            </button>
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 ${
                viewMode === 'split' ? 'bg-[#191D29] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Columns className="w-3.5 h-3.5" />
              Split
            </button>
            <button
              type="button"
              onClick={() => setViewMode('code')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 ${
                viewMode === 'code' ? 'bg-[#191D29] text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              Source
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-[#090A0D] hairline rounded-lg px-1.5 py-1">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => {
                  const idx = ZOOM_STEPS.indexOf(zoom);
                  if (idx > 0) setZoom(ZOOM_STEPS[idx - 1]);
                }}
                className="p-1 text-zinc-400 hover:text-zinc-100"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <select
                aria-label="Preview zoom level"
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="bg-transparent text-xs font-mono tabular-nums text-zinc-200 focus:outline-none px-1"
              >
                {ZOOM_STEPS.map((z) => (
                  <option key={z} value={z} className="bg-[#0F1116]">
                    {z}%
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => {
                  const idx = ZOOM_STEPS.indexOf(zoom);
                  if (idx < ZOOM_STEPS.length - 1) setZoom(ZOOM_STEPS[idx + 1]);
                }}
                className="p-1 text-zinc-400 hover:text-zinc-100"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setInspectorEnabled((v) => !v);
                setInspected(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors hairline ${
                inspectorEnabled
                  ? 'bg-blue-600 border-blue-500 text-white'
                  : 'bg-[#090A0D] text-zinc-300 hover:text-white'
              }`}
            >
              <MousePointerClick className="w-3.5 h-3.5" />
              {inspectorEnabled ? 'Inspector Active' : 'Inspect Elements'}
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="px-3 py-1.5 rounded-lg bg-[#090A0D] hairline text-xs font-medium text-zinc-300 hover:text-white flex items-center gap-1.5"
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            </button>
          </div>
        </div>

        <div
          className={`grid ${
            viewMode === 'split' ? 'lg:grid-cols-2' : 'grid-cols-1'
          } ${isFullscreen ? 'flex-1 min-h-0' : 'h-[540px]'}`}
        >
          {viewMode !== 'code' && (
            <div className="relative overflow-auto bg-[#06070A] flex flex-col">
              <div
                className="w-full h-full origin-top-left transition-transform duration-200"
                style={{
                  transform: `scale(${zoom / 100})`,
                  width: `${10000 / zoom}%`,
                  height: `${10000 / zoom}%`,
                }}
              >
                <iframe
                  title={`Rendered HTML preview of ${creation.title}`}
                  sandbox="allow-scripts allow-modals"
                  srcDoc={srcDoc}
                  className="w-full h-full border-0 bg-[#07090e]"
                />
              </div>

              {inspectorEnabled && (
                <div className="absolute bottom-3 left-3 right-3 rounded-lg bg-[#0C0E14]/95 backdrop-blur-md hairline p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  {inspected ? (
                    <>
                      <div className="space-y-1">
                        <div className="font-mono text-blue-400 font-semibold">
                          &lt;{inspected.tag}&gt;
                          {inspected.id ? `#${inspected.id}` : ''}
                          {inspected.classes ? `.${inspected.classes.split(/\s+/).filter(Boolean).join('.')}` : ''}
                        </div>
                        <div className="text-zinc-400 font-mono text-[11px] tabular-nums">
                          {inspected.width}×{inspected.height}px · {inspected.fontSize} · color {inspected.color} · bg {inspected.backgroundColor}
                        </div>
                      </div>
                      <pre className="text-[11px] font-mono text-zinc-300 bg-[#07080B] px-2.5 py-1.5 rounded hairline max-w-md overflow-x-auto">
                        {inspected.outerHtml}
                      </pre>
                    </>
                  ) : (
                    <div className="text-zinc-400">
                      Hover over any element in the preview and click to inspect its DOM tag, dimensions, and computed styles.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {viewMode !== 'preview' && (
            <div className="flex flex-col bg-[#0A0B0F] hairline-l min-h-0">
              <div className="px-3 py-2 hairline-b flex items-center gap-2 bg-[#0D0F15]">
                {(['html', 'css', 'js'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveCodeTab(tab)}
                    className={`px-2.5 py-1 rounded text-xs font-mono uppercase ${
                      activeCodeTab === tab
                        ? 'bg-blue-600/20 text-blue-300'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              <pre className="flex-1 p-4 overflow-auto text-xs font-mono text-zinc-300 leading-relaxed">
                {activeCodeTab === 'html'
                  ? creation.htmlCode || '<!-- Empty HTML -->'
                  : activeCodeTab === 'css'
                  ? creation.cssCode || '/* No separate CSS */'
                  : creation.jsCode || '// No separate JavaScript'}
              </pre>
            </div>
          )}
        </div>
      </div>

      {/* Description, Straightforward Ratings & Community Comments */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-xl bg-[#0F1116] hairline p-5 space-y-3">
            <h2 className="font-[Outfit] text-base font-semibold text-zinc-100">About this Creation</h2>
            <p className="text-sm text-zinc-400 leading-relaxed whitespace-pre-wrap">
              {creation.description}
            </p>
            {licenseInfo && (
              <div className="pt-2 text-xs text-zinc-400">
                License: <span className="text-zinc-200 font-medium">{licenseInfo.label}</span>
              </div>
            )}
            {creation.tags.length > 0 && (
              <div className="text-xs text-zinc-500">
                Tags: <span className="text-zinc-300">{creation.tags.join(' · ')}</span>
              </div>
            )}
          </div>

          <div className="rounded-xl bg-[#0F1116] hairline p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-[Outfit] text-base font-semibold text-zinc-100">Rate this Creation</h2>
              <span className="text-xs text-zinc-400 tabular-nums">
                {creation.ratingCount > 0
                  ? `${creation.avgRating} / 5 (${creation.ratingCount} ${creation.ratingCount === 1 ? 'rating' : 'ratings'})`
                  : 'No ratings yet'}
              </span>
            </div>
            {user && !canRate ? (
              <div className="p-3 rounded-lg bg-[#090A0D] hairline flex items-center justify-between gap-3">
                <div className="flex items-center gap-1 opacity-55">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <Star
                      key={star}
                      className={`w-5 h-5 ${
                        star <= Math.round(creation.avgRating)
                          ? 'text-amber-400 fill-amber-400'
                          : 'text-zinc-600'
                      }`}
                    />
                  ))}
                </div>
                <span className="text-xs text-zinc-400 text-right">
                  Publishers and collaborators cannot rate their own project.
                </span>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1" onMouseLeave={() => setHoverRating(0)}>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      aria-label={`Rate ${star} stars (${STAR_LABELS[star - 1]})`}
                      onMouseEnter={() => setHoverRating(star)}
                      onClick={() => void handleRate(star)}
                      className="p-1.5 rounded-lg hover:bg-white/[0.06] transition-colors"
                    >
                      <Star
                        className={`w-6 h-6 transition-colors ${
                          star <= displayedRating
                            ? 'text-amber-400 fill-amber-400'
                            : 'text-zinc-600 hover:text-amber-300'
                        }`}
                      />
                    </button>
                  ))}
                </div>
                <span className="text-xs font-medium text-zinc-300">
                  {ratingSavedNotice ? (
                    <span className="text-emerald-400">{ratingSavedNotice}</span>
                  ) : hoverRating ? (
                    STAR_LABELS[hoverRating - 1]
                  ) : userRating ? (
                    `Your rating: ${userRating}/5`
                  ) : (
                    'Click a star'
                  )}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl bg-[#0F1116] hairline p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-[Outfit] text-base font-semibold text-zinc-100">
              Community Comments ({comments.length})
            </h2>
            {commentCooldown > 0 && (
              <span className="text-[11px] font-mono text-amber-300 tabular-nums">
                Cooldown: {commentCooldown}s
              </span>
            )}
          </div>

          <form onSubmit={handleAddComment} className="space-y-2">
            <div className="flex gap-2">
              <input
                type="text"
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder={user ? 'Leave feedback or remix notes...' : 'Sign in to leave a comment...'}
                className="flex-1 px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={commentCooldown > 0}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                {commentCooldown > 0 ? `Wait ${commentCooldown}s` : 'Post'}
              </button>
            </div>
            {commentError && (
              <p className="text-xs text-amber-300">{commentError}</p>
            )}
          </form>

          <div className="space-y-3 pt-2">
            {comments.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4 text-center">No comments yet. Start the conversation.</p>
            ) : (
              comments.map((c) => (
                <div key={c.id} className="p-3.5 rounded-lg bg-[#0B0C10] hairline space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'profile', username: c.username })}
                      className="font-semibold text-zinc-200 hover:text-blue-400 flex items-center gap-1"
                    >
                      @{c.username}
                      {c.isTrusted && <ShieldCheck className="w-3 h-3 text-blue-400" />}
                    </button>
                    <div className="flex items-center gap-2 text-zinc-500">
                      <span>{new Date(c.createdAt).toLocaleDateString()}</span>
                      {user && (user.id === c.userId || user.role === 'admin') && (
                        <button
                          type="button"
                          aria-label="Delete comment"
                          onClick={() => handleDeleteComment(c.id)}
                          className="text-zinc-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-zinc-300 leading-relaxed">{c.body}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
