import { useEffect, useState } from 'react';
import { Search, KeyRound, Flame, Bookmark, FolderLock, Globe } from 'lucide-react';
import type { AppRoute, Creation, User } from '../types';
import { apiFetch } from '../utils/api';
import { CreationCard } from './CreationCard';

interface FeedViewProps {
  mode: 'home' | 'trending' | 'library' | 'saved';
  user: User | null;
  onNavigate: (route: AppRoute) => void;
  onOpenAuth: () => void;
}

const POPULAR_TAGS = ['all', 'canvas', 'interactive', 'audio', 'svg', 'ui', 'tool', 'generative'];

export function FeedView({ mode, user, onNavigate, onOpenAuth }: FeedViewProps) {
  const [items, setItems] = useState<Creation[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState('all');
  const [inviteCode, setInviteCode] = useState('');
  const [activeInviteFilter, setActiveInviteFilter] = useState('');
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'private' | 'invite' | 'public'>('all');

  async function loadItems() {
    setLoading(true);
    try {
      const params = new URLSearchParams({ view: mode });
      if (query.trim()) params.set('q', query.trim());
      if (selectedTag !== 'all') params.set('tag', selectedTag);
      if (mode === 'library' && activeInviteFilter) params.set('inviteCode', activeInviteFilter);
      const res = await apiFetch<{ items: Creation[] }>(`/api/creations?${params.toString()}`);
      setItems(res.items);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadItems();
  }, [mode, selectedTag, activeInviteFilter, user?.id]);

  async function handleToggleSave(id: string) {
    if (!user) {
      onOpenAuth();
      return;
    }
    try {
      const res = await apiFetch<{ saved: boolean }>(`/api/creations/${id}/save`, { method: 'POST' });
      setItems((prev) =>
        mode === 'saved' && !res.saved
          ? prev.filter((item) => item.id !== id)
          : prev.map((item) => (item.id === id ? { ...item, savedByViewer: res.saved } : item))
      );
    } catch {
      // ignore
    }
  }

  const featuredItems = mode === 'home' ? items.filter((i) => i.isFeatured) : [];
  const filteredItems =
    mode === 'library' && libraryFilter !== 'all'
      ? items.filter((i) => i.visibility === libraryFilter)
      : items;

  const headings = {
    home: {
      title: 'Village Square',
      sub: 'Browse, preview, and remix HTML, CSS, and JavaScript built by the community.',
      icon: Globe,
    },
    trending: {
      title: 'Trending Creations',
      sub: 'Ranked by live views, likes, star ratings, and community discussion.',
      icon: Flame,
    },
    library: {
      title: 'Your Library',
      sub: 'Manage private drafts, invite-only builds, and shared projects — or unlock an invite code.',
      icon: FolderLock,
    },
    saved: {
      title: 'Saved Projects',
      sub: 'HTML creations bookmarked for quick inspection and remixing.',
      icon: Bookmark,
    },
  }[mode];

  const HeadingIcon = headings.icon;

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Header & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 hairline-b">
        <div>
          <div className="flex items-center gap-2.5 text-zinc-100">
            <HeadingIcon className="w-5 h-5 text-blue-400" />
            <h1 className="font-[Outfit] text-2xl sm:text-3xl font-bold tracking-tight">
              {headings.title}
            </h1>
          </div>
          <p className="text-sm text-zinc-400 mt-1.5">{headings.sub}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadItems();
            }}
            className="relative flex-1 sm:flex-initial"
          >
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              aria-label="Search creations"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search title, tag, creator..."
              className="w-full sm:w-72 pl-9 pr-3 py-2 text-sm rounded-lg bg-[#0F1116] hairline text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
            />
          </form>
        </div>
      </div>

      {/* Mode-specific controls */}
      {mode === 'library' && (
        <div className="grid md:grid-cols-12 gap-4 items-center">
          <div className="md:col-span-6 flex items-center gap-1 p-1 rounded-lg bg-[#0F1116] hairline w-fit">
            {(['all', 'private', 'invite', 'public'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setLibraryFilter(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                  libraryFilter === tab
                    ? 'bg-[#1A1E29] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab === 'invite' ? 'Invite-Only' : tab}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setActiveInviteFilter(inviteCode.trim());
            }}
            className="md:col-span-6 flex items-center justify-end gap-2"
          >
            <div className="relative flex-1 max-w-xs">
              <KeyRound className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                aria-label="Private invite code"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="Enter private invite code..."
                className="w-full pl-8 pr-3 py-2 text-xs rounded-lg bg-[#0F1116] hairline text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 font-mono"
              />
            </div>
            <button
              type="submit"
              className="px-3.5 py-2 text-xs font-medium rounded-lg bg-[#161923] hover:bg-[#1E2230] hairline text-zinc-200 whitespace-nowrap"
            >
              Unlock
            </button>
            {activeInviteFilter && (
              <button
                type="button"
                onClick={() => {
                  setInviteCode('');
                  setActiveInviteFilter('');
                }}
                className="px-3 py-2 text-xs text-zinc-400 hover:text-zinc-200"
              >
                Clear
              </button>
            )}
          </form>
        </div>
      )}

      {(mode === 'home' || mode === 'trending') && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {POPULAR_TAGS.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => setSelectedTag(tag)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize whitespace-nowrap transition-colors ${
                selectedTag === tag
                  ? 'bg-blue-600 text-white'
                  : 'bg-[#0F1116] text-zinc-400 hover:text-zinc-200 hairline'
              }`}
            >
              {tag === 'all' ? 'All Tags' : tag}
            </button>
          ))}
        </div>
      )}

      {/* Featured Section on Home */}
      {mode === 'home' && featuredItems.length > 0 && !query && selectedTag === 'all' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-[Outfit] text-lg font-semibold text-zinc-100">
              Featured by SimplStudios
            </h2>
            <span className="text-xs text-zinc-500">Hand-picked community creations</span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {featuredItems.slice(0, 3).map((item) => (
              <CreationCard
                key={`feat-${item.id}`}
                creation={item}
                onNavigate={onNavigate}
                onToggleSave={handleToggleSave}
              />
            ))}
          </div>
        </section>
      )}

      {/* Main Grid */}
      <section className="space-y-4">
        {mode === 'home' && (
          <div className="flex items-center justify-between">
            <h2 className="font-[Outfit] text-lg font-semibold text-zinc-100">
              All Village Creations
            </h2>
            <span className="text-xs text-zinc-500 tabular-nums">{filteredItems.length} projects</span>
          </div>
        )}

        {!user && (mode === 'saved' || (mode === 'library' && !activeInviteFilter)) ? (
          <div className="rounded-xl bg-[#0F1116] hairline p-10 text-center space-y-3">
            <p className="text-sm text-zinc-300">
              {mode === 'saved'
                ? 'Sign in to view and organize your saved HTML creations.'
                : 'Sign in to manage your private library, or enter an invite code above.'}
            </p>
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
            >
              Sign In
            </button>
          </div>
        ) : loading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-72 rounded-xl bg-[#0F1116] hairline animate-pulse" />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-xl bg-[#0F1116] hairline p-12 text-center space-y-2">
            <p className="text-sm text-zinc-300">No HTML creations matched your view yet.</p>
            <p className="text-xs text-zinc-500">
              {user
                ? 'Use Publish HTML in the header when you are ready to post.'
                : 'Sign in to publish your first HTML creation or try another search.'}
            </p>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredItems.map((item) => (
              <CreationCard
                key={item.id}
                creation={item}
                onNavigate={onNavigate}
                onToggleSave={handleToggleSave}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
