import { useEffect, useState } from 'react';
import {
  Code2,
  Send,
  ShieldCheck,
  Users,
  Search,
  UserPlus,
  Check,
  X,
  Image as ImageIcon,
  FileText,
  MessageSquare,
} from 'lucide-react';
import type { ChatMessage, ContactThread, DmRequestItem, MessageFormat, User } from '../types';
import { apiFetch } from '../utils/api';
import { SafeMarkdown } from '../utils/safeMarkdown';

interface MessagesViewProps {
  user: User | null;
  initialPeerId?: string;
  onOpenAuth: () => void;
}

interface SearchMatch {
  id: string;
  username: string;
  avatarUrl: string;
  isTrusted: boolean;
  dmPolicy: string;
  requestStatus: 'none' | 'pending' | 'accepted' | 'declined';
  requestDirection: 'incoming' | 'outgoing' | null;
  requestId: string | null;
}

const CURATED_GIFS = [
  { label: 'Ship It', url: 'https://media.giphy.com/media/13HgwGsXF0aiGY/giphy.gif' },
  { label: 'Mind Blown', url: 'https://media.giphy.com/media/26ufdipQqU2lhNA4g/giphy.gif' },
  { label: 'Coding Fast', url: 'https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif' },
  { label: 'High Five', url: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif' },
];

export function MessagesView({ user, initialPeerId, onOpenAuth }: MessagesViewProps) {
  const [contacts, setContacts] = useState<ContactThread[]>([]);
  const [requests, setRequests] = useState<DmRequestItem[]>([]);
  const [selectedPeerId, setSelectedPeerId] = useState<string>(initialPeerId || '');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [format, setFormat] = useState<MessageFormat>('text');
  const [searchInput, setSearchInput] = useState('');
  const [searchMatch, setSearchMatch] = useState<SearchMatch | null>(null);
  const [searchError, setSearchError] = useState('');
  const [error, setError] = useState('');

  async function loadSidebarData() {
    if (!user) return;
    try {
      const [threadsRes, reqsRes] = await Promise.all([
        apiFetch<{ contacts: ContactThread[] }>('/api/messages/threads'),
        apiFetch<{ requests: DmRequestItem[] }>('/api/messages/requests'),
      ]);
      setContacts(threadsRes.contacts);
      setRequests(reqsRes.requests);
      if (initialPeerId && threadsRes.contacts.some((c) => c.id === initialPeerId)) {
        setSelectedPeerId(initialPeerId);
      } else if (initialPeerId) {
        try {
          const sRes = await apiFetch<{ match: SearchMatch }>(
            `/api/messages/search?q=${encodeURIComponent(initialPeerId)}`
          );
          if (sRes.match.dmPolicy === 'open' || sRes.match.requestStatus === 'accepted') {
            setContacts((prev) =>
              prev.some((c) => c.id === sRes.match.id)
                ? prev
                : [
                    {
                      id: sRes.match.id,
                      username: sRes.match.username,
                      avatarUrl: sRes.match.avatarUrl,
                      isTrusted: sRes.match.isTrusted,
                      dmPolicy: sRes.match.dmPolicy,
                      isFollowing: false,
                      isFriend: false,
                    },
                    ...prev,
                  ]
            );
            setSelectedPeerId(sRes.match.id);
          } else {
            setSearchMatch(sRes.match);
            setSearchInput(sRes.match.username);
          }
        } catch {
          // ignore
        }
      } else if (!selectedPeerId && threadsRes.contacts.length > 0) {
        setSelectedPeerId(threadsRes.contacts[0].id);
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void loadSidebarData();
  }, [user?.id, initialPeerId]);

  useEffect(() => {
    if (!user || !selectedPeerId) return;
    setError('');
    (async () => {
      try {
        const res = await apiFetch<{ messages: ChatMessage[] }>(`/api/messages/${selectedPeerId}`);
        setMessages(res.messages);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load conversation.');
        setMessages([]);
      }
    })();
  }, [user?.id, selectedPeerId]);

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="rounded-xl bg-[#0F1116] hairline p-8 text-center space-y-4">
          <h1 className="font-[Outfit] text-xl font-semibold text-zinc-100">Creator Direct Messages</h1>
          <p className="text-sm text-zinc-400">
            Sign in to search creators by Account ID or @handle, send DM requests, and chat with Markdown, GIFs, or sandboxed HTML.
          </p>
          <button
            type="button"
            onClick={onOpenAuth}
            className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
          >
            Sign In
          </button>
        </div>
      </div>
    );
  }

  const activeContact = contacts.find((c) => c.id === selectedPeerId);
  const incomingRequests = requests.filter((r) => r.direction === 'incoming');
  const outgoingRequests = requests.filter((r) => r.direction === 'outgoing');

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setSearchError('');
    setSearchMatch(null);
    if (!searchInput.trim()) return;
    try {
      const res = await apiFetch<{ match: SearchMatch }>(
        `/api/messages/search?q=${encodeURIComponent(searchInput.trim())}`
      );
      setSearchMatch(res.match);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Creator not found.');
    }
  }

  async function handleSendRequest(recipientId: string) {
    setSearchError('');
    try {
      const res = await apiFetch<{ status: string; id: string }>('/api/messages/requests', {
        method: 'POST',
        body: JSON.stringify({ recipientId }),
      });
      await loadSidebarData();
      if (res.status === 'accepted') {
        setSelectedPeerId(recipientId);
        setSearchMatch(null);
      } else if (searchMatch) {
        setSearchMatch({ ...searchMatch, requestStatus: 'pending', requestDirection: 'outgoing' });
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Could not send DM request.');
    }
  }

  async function handleRespondRequest(requestId: string, action: 'accept' | 'decline', peerId: string) {
    try {
      await apiFetch(`/api/messages/requests/${requestId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      await loadSidebarData();
      if (action === 'accept') {
        setSelectedPeerId(peerId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update request.');
    }
  }

  function openDirectThread(match: SearchMatch) {
    setContacts((prev) =>
      prev.some((c) => c.id === match.id)
        ? prev
        : [
            {
              id: match.id,
              username: match.username,
              avatarUrl: match.avatarUrl,
              isTrusted: match.isTrusted,
              dmPolicy: match.dmPolicy,
              isFollowing: false,
              isFriend: false,
            },
            ...prev,
          ]
    );
    setSelectedPeerId(match.id);
    setSearchMatch(null);
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPeerId || !draft.trim()) return;
    setError('');
    try {
      const hadHistory = messages.length > 0;
      const res = await apiFetch<{ message: ChatMessage }>(`/api/messages/${selectedPeerId}`, {
        method: 'POST',
        body: JSON.stringify({ body: draft.trim(), format, isHtml: format === 'html' }),
      });
      setMessages((prev) => [...prev, res.message]);
      setDraft('');
      if (!hadHistory) {
        void loadSidebarData();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Message blocked.');
    }
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-8">
      <div className="rounded-xl bg-[#0F1116] hairline grid md:grid-cols-12 min-h-[640px] md:h-[680px] overflow-hidden">
        {/* Left Sidebar: Search by ID/@handle + Pending Requests + Accepted/Open Chats */}
        <aside className="md:col-span-4 hairline-b md:border-b-0 md:border-r md:border-white/[0.08] flex flex-col bg-[#0C0E13] min-h-0">
          <div className="p-4 hairline-b space-y-3">
            <div>
              <h1 className="font-[Outfit] text-base font-semibold text-zinc-100">Direct Messages</h1>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                Search exact @handle or Account ID — open creators chat instantly; others require approval.
              </p>
            </div>

            <form onSubmit={handleSearch} className="flex gap-1.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  aria-label="Search user by ID or handle"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="@handle or #AccountID"
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-[#090A0D] hairline text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-[#161923] hover:bg-[#1E2230] hairline text-xs font-medium text-zinc-200 whitespace-nowrap"
              >
                Find
              </button>
            </form>

            {searchError && (
              <p className="text-[11px] text-rose-400">{searchError}</p>
            )}

            {searchMatch && (
              <div className="p-3 rounded-lg bg-[#090A0D] hairline space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-100 flex items-center gap-1 truncate">
                      @{searchMatch.username}
                      {searchMatch.isTrusted && <ShieldCheck className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">ID #{searchMatch.id}</div>
                  </div>
                  {searchMatch.dmPolicy === 'open' || searchMatch.requestStatus === 'accepted' ? (
                    <button
                      type="button"
                      onClick={() => openDirectThread(searchMatch)}
                      className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-[11px] font-semibold text-white"
                    >
                      Open Chat
                    </button>
                  ) : searchMatch.dmPolicy === 'disabled' ? (
                    <span className="text-[11px] text-zinc-500">DMs disabled</span>
                  ) : searchMatch.requestStatus === 'pending' && searchMatch.requestDirection === 'outgoing' ? (
                    <span className="text-[11px] text-amber-300 font-medium">Requested</span>
                  ) : searchMatch.requestStatus === 'pending' && searchMatch.requestDirection === 'incoming' && searchMatch.requestId ? (
                    <button
                      type="button"
                      onClick={() => void handleRespondRequest(searchMatch.requestId!, 'accept', searchMatch.id)}
                      className="px-2.5 py-1 rounded bg-emerald-600 text-[11px] font-semibold text-white"
                    >
                      Accept
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleSendRequest(searchMatch.id)}
                      className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-[11px] font-semibold text-white inline-flex items-center gap-1"
                    >
                      <UserPlus className="w-3 h-3" />
                      Request DM
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05]">
            {incomingRequests.length > 0 && (
              <div className="p-3 space-y-2 bg-blue-500/[0.03]">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-blue-400">
                  Incoming Requests ({incomingRequests.length})
                </div>
                {incomingRequests.map((req) => (
                  <div key={req.id} className="p-2.5 rounded-lg bg-[#090A0D] hairline flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-zinc-100 truncate">@{req.peerUsername}</div>
                      <div className="text-[10px] font-mono text-zinc-500">#{req.peerId}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Accept DM from ${req.peerUsername}`}
                        onClick={() => void handleRespondRequest(req.id, 'accept', req.peerId)}
                        className="p-1.5 rounded bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Decline DM from ${req.peerUsername}`}
                        onClick={() => void handleRespondRequest(req.id, 'decline', req.peerId)}
                        className="p-1.5 rounded bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {outgoingRequests.length > 0 && (
              <div className="p-3 space-y-1.5">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-zinc-500">
                  Sent Requests ({outgoingRequests.length})
                </div>
                {outgoingRequests.map((req) => (
                  <div key={req.id} className="px-2.5 py-2 rounded-lg bg-[#090A0D] hairline flex items-center justify-between text-xs">
                    <span className="text-zinc-300 truncate">@{req.peerUsername}</span>
                    <span className="text-[10px] text-amber-300">Pending</span>
                  </div>
                ))}
              </div>
            )}

            {contacts.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500 space-y-1">
                <p className="text-zinc-300 font-medium">No accepted chats yet</p>
                <p>Search a creator&apos;s exact @handle or Account ID above to send a DM request.</p>
              </div>
            ) : (
              contacts.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedPeerId(c.id)}
                  className={`w-full px-4 py-3 text-left flex items-center justify-between gap-2 transition-colors ${
                    selectedPeerId === c.id ? 'bg-blue-600/15' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-zinc-100 truncate">
                      @{c.username}
                      {c.isTrusted && <ShieldCheck className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                      {c.isFriend && <Users className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500">ID #{c.id}</div>
                  </div>
                </button>
              ))
            )}
          </div>
        </aside>

        {/* Thread Panel */}
        <div className="md:col-span-8 flex flex-col min-h-0">
          <div className="px-5 py-3.5 hairline-b flex items-center justify-between bg-[#0E1016]">
            {activeContact ? (
              <div>
                <div className="text-sm font-semibold text-zinc-100">@{activeContact.username}</div>
                <div className="text-[11px] text-zinc-500">
                  {activeContact.isFriend
                    ? 'Mutual Friend · Markdown, GIF & HTML DMs enabled'
                    : activeContact.dmPolicy === 'open'
                    ? 'Open DMs · No approval needed'
                    : activeContact.isFollowing
                    ? 'Following · Policy: ' + activeContact.dmPolicy
                    : 'Accepted DM Thread'}
                </div>
              </div>
            ) : (
              <span className="text-xs text-zinc-400">Select an accepted conversation or send a DM request</span>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#090A0D]">
            {messages.length === 0 ? (
              <p className="text-xs text-zinc-500 text-center pt-12">
                {activeContact
                  ? 'No messages yet. Say hello with text, Markdown, a GIF, or HTML.'
                  : 'Accepted conversations appear here.'}
              </p>
            ) : (
              messages.map((m) => {
                const mine = m.senderId === user.id;
                const msgFormat: MessageFormat = m.format || (m.isHtml ? 'html' : 'text');
                return (
                  <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                    <div
                      className={`max-w-[82%] rounded-xl p-3 text-xs ${
                        mine ? 'bg-blue-600/15 hairline border-blue-500/30' : 'bg-[#12151E] hairline'
                      }`}
                    >
                      {msgFormat === 'html' ? (
                        <div className="space-y-1.5">
                          <div className="text-[10px] font-mono text-blue-400">HTML Message</div>
                          <iframe
                            title={`HTML message ${m.id}`}
                            sandbox="allow-scripts"
                            srcDoc={`<!doctype html><html><head><style>body{margin:0;padding:4px;font-family:system-ui,sans-serif;color:#f4f4f5;background:transparent;font-size:12px;}</style></head><body>${m.body}</body></html>`}
                            className="w-[280px] sm:w-[360px] h-28 border-0 rounded bg-[#090A0D]"
                          />
                        </div>
                      ) : msgFormat === 'gif' ? (
                        <div className="space-y-1">
                          <img
                            src={m.body}
                            alt="Shared GIF"
                            referrerPolicy="no-referrer"
                            className="max-w-[240px] max-h-[180px] rounded-lg object-cover bg-black/40"
                          />
                        </div>
                      ) : msgFormat === 'markdown' ? (
                        <SafeMarkdown content={m.body} />
                      ) : (
                        <p className="text-zinc-200 leading-relaxed whitespace-pre-wrap">{m.body}</p>
                      )}
                    </div>
                    <span className="text-[10px] text-zinc-600 mt-1">
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {error && (
            <div className="px-4 py-2 bg-rose-500/10 border-t border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSend} className="p-3.5 hairline-t bg-[#0C0E13] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#090A0D] hairline">
                {(
                  [
                    { id: 'text', label: 'Text', icon: MessageSquare },
                    { id: 'markdown', label: 'Markdown', icon: FileText },
                    { id: 'gif', label: 'GIF', icon: ImageIcon },
                    { id: 'html', label: 'HTML', icon: Code2 },
                  ] as const
                ).map((mode) => {
                  const Icon = mode.icon;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setFormat(mode.id);
                        setDraft('');
                      }}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors ${
                        format === mode.id
                          ? 'bg-blue-600/20 text-blue-300'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      {mode.label}
                    </button>
                  );
                })}
              </div>

              <span className="text-[11px] text-zinc-500">
                {format === 'markdown'
                  ? 'Supports **bold**, *italic*, `code`, # headings & links'
                  : format === 'gif'
                  ? 'Pick a quick GIF or paste an https:// GIF URL'
                  : format === 'html'
                  ? 'Sandboxed inside chat bubble'
                  : 'Plain text message'}
              </span>
            </div>

            {format === 'gif' && (
              <div className="flex flex-wrap items-center gap-1.5">
                {CURATED_GIFS.map((g) => (
                  <button
                    key={g.label}
                    type="button"
                    onClick={() => setDraft(g.url)}
                    className={`px-2.5 py-1 rounded-md text-[11px] hairline transition-colors ${
                      draft === g.url
                        ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                        : 'bg-[#090A0D] text-zinc-300 hover:text-white'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              {format === 'gif' ? (
                <input
                  type="url"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="https://media.giphy.com/..."
                  className="flex-1 px-3 py-2 text-xs rounded-lg bg-[#090A0D] hairline text-zinc-100 font-mono focus:outline-none focus:border-blue-500"
                />
              ) : (
                <textarea
                  rows={format === 'html' || format === 'markdown' ? 2 : 1}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={
                    format === 'html'
                      ? '<div style="padding:8px;color:#93c5fd;"><strong>Check out my layout!</strong></div>'
                      : format === 'markdown'
                      ? '**Awesome build!** Try `zoom: 150%` on your canvas.'
                      : 'Write a message...'
                  }
                  className="flex-1 px-3 py-2 text-xs rounded-lg bg-[#090A0D] hairline text-zinc-100 font-mono focus:outline-none focus:border-blue-500 resize-none"
                />
              )}
              <button
                type="submit"
                disabled={!selectedPeerId || !draft.trim()}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
