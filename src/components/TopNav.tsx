import { useState } from 'react';
import { Menu, Shield, User as UserIcon, Settings, LogOut } from 'lucide-react';
import type { AppRoute, User } from '../types';

interface TopNavProps {
  user: User | null;
  onToggleMobileMenu: () => void;
  onNavigate: (route: AppRoute) => void;
  onOpenAuth: (mode?: 'login' | 'register') => void;
  onLogout: () => void;
}

export function SimplLogo({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  return (
    <span
      className={`font-[Outfit] font-semibold tracking-tight whitespace-nowrap ${
        size === 'lg' ? 'text-2xl' : 'text-[17px]'
      }`}
    >
      <span className="text-blue-500">Simpl</span>
      <span className="text-zinc-100">Studios</span>
    </span>
  );
}

export function TopNav({
  user,
  onToggleMobileMenu,
  onNavigate,
  onOpenAuth,
  onLogout,
}: TopNavProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 bg-[#090A0D]/92 backdrop-blur-md hairline-b">
      <div className="px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
        {/* Left: Mobile Drawer Button + Brand Wordmark */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            aria-label="Open navigation drawer"
            onClick={onToggleMobileMenu}
            className="md:hidden w-9 h-9 flex items-center justify-center rounded-lg hairline text-zinc-300 hover:text-white shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate({ page: 'landing' })}
            className="flex items-baseline gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
          >
            <span className="font-[Outfit] font-bold text-base sm:text-lg tracking-tight text-zinc-100">
              Codeby
            </span>
            <span className="text-[11px] sm:text-xs text-zinc-500 font-normal">by</span>
            <SimplLogo />
          </button>
        </div>

        {/* Right: Single Publish HTML Action + Account Menu */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {user ? (
            <>
              <button
                type="button"
                onClick={() => onNavigate({ page: 'publish' })}
                className="hidden sm:inline-flex px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Publish HTML
              </button>
              <div className="relative">
                <button
                  type="button"
                  aria-label="Open account menu"
                  onClick={() => setMenuOpen((v) => !v)}
                  className="h-9 px-2.5 flex items-center gap-2 rounded-lg hairline bg-[#11131A] hover:bg-[#171A24] text-xs font-medium text-zinc-200 whitespace-nowrap shrink-0"
                >
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={user.username}
                      referrerPolicy="no-referrer"
                      className="w-5 h-5 rounded-full object-cover"
                    />
                  ) : (
                    <UserIcon className="w-4 h-4 text-zinc-400" />
                  )}
                  <span className="max-w-[110px] truncate hidden sm:inline">{user.username}</span>
                </button>

                {menuOpen && (
                  <div
                    className="absolute right-0 mt-2 w-56 rounded-xl bg-[#111319] hairline shadow-2xl py-1.5 z-50"
                    onMouseLeave={() => setMenuOpen(false)}
                  >
                    <div className="px-3 py-2 hairline-b text-xs">
                      <div className="font-semibold text-zinc-100 truncate">{user.username}</div>
                      <div className="text-zinc-500 font-mono text-[11px] tabular-nums">ID #{user.id}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onNavigate({ page: 'profile', username: user.username });
                      }}
                      className="w-full px-3 py-2 text-left text-xs text-zinc-300 hover:bg-white/[0.04] flex items-center gap-2"
                    >
                      <UserIcon className="w-3.5 h-3.5 text-zinc-400" />
                      Your Profile
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onNavigate({ page: 'settings' });
                      }}
                      className="w-full px-3 py-2 text-left text-xs text-zinc-300 hover:bg-white/[0.04] flex items-center gap-2"
                    >
                      <Settings className="w-3.5 h-3.5 text-zinc-400" />
                      Account & Privacy
                    </button>
                    {user.role === 'admin' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onNavigate({ page: 'admin' });
                        }}
                        className="w-full px-3 py-2 text-left text-xs text-blue-400 hover:bg-blue-500/10 flex items-center gap-2"
                      >
                        <Shield className="w-3.5 h-3.5" />
                        Moderation Console
                      </button>
                    )}
                    <div className="hairline-t mt-1 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onLogout();
                        }}
                        className="w-full px-3 py-2 text-left text-xs text-rose-400 hover:bg-rose-500/10 flex items-center gap-2"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        Sign Out
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="px-3.5 sm:px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Sign In
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
