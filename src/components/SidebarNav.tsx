import {
  Globe,
  Flame,
  FolderLock,
  Bookmark,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  Plus,
} from 'lucide-react';
import type { AppRoute, User } from '../types';

interface SidebarNavProps {
  route: AppRoute;
  user: User | null;
  collapsed: boolean;
  mobileOpen: boolean;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onNavigate: (route: AppRoute) => void;
}

export function SidebarNav({
  route,
  user,
  collapsed,
  mobileOpen,
  onToggleCollapse,
  onCloseMobile,
  onNavigate,
}: SidebarNavProps) {
  const navItems: Array<{
    label: string;
    icon: typeof Globe;
    target: AppRoute;
    active: boolean;
  }> = [
    { label: 'Home', icon: Globe, target: { page: 'home' }, active: route.page === 'home' },
    { label: 'Trending', icon: Flame, target: { page: 'trending' }, active: route.page === 'trending' },
    { label: 'Library', icon: FolderLock, target: { page: 'library' }, active: route.page === 'library' },
    { label: 'Saved', icon: Bookmark, target: { page: 'saved' }, active: route.page === 'saved' },
    { label: 'Messages', icon: MessageSquare, target: { page: 'messages' }, active: route.page === 'messages' },
  ];

  const handleSelect = (target: AppRoute) => {
    onCloseMobile();
    onNavigate(target);
  };

  return (
    <>
      {/* Desktop collapsible sidebar */}
      <aside
        aria-label="Primary navigation"
        className={`hidden md:flex flex-col shrink-0 bg-[#0A0C10] hairline-r sticky top-14 h-[calc(100vh-3.5rem)] transition-[width] duration-200 ${
          collapsed ? 'w-[68px]' : 'w-[224px]'
        }`}
      >
        <div className={`px-3 pt-3 pb-2 flex items-center ${collapsed ? 'justify-center' : 'justify-between'}`}>
          {!collapsed && (
            <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 px-2">
              Codeby
            </span>
          )}
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05] transition-colors"
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        <nav className="px-2.5 py-2 space-y-1 flex-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                title={collapsed ? item.label : undefined}
                onClick={() => handleSelect(item.target)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  collapsed ? 'justify-center' : ''
                } ${
                  item.active
                    ? 'bg-blue-600/15 text-blue-400 border border-blue-500/25'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <span>{item.label}</span>}
              </button>
            );
          })}
        </nav>

        {!collapsed && (
          <div className="p-3 hairline-t flex items-center gap-3 text-[11px] text-zinc-500">
            <button
              type="button"
              onClick={() => handleSelect({ page: 'terms' })}
              className={`hover:text-zinc-200 transition-colors ${route.page === 'terms' ? 'text-zinc-200' : ''}`}
            >
              Terms
            </button>
            <span>·</span>
            <button
              type="button"
              onClick={() => handleSelect({ page: 'privacy' })}
              className={`hover:text-zinc-200 transition-colors ${route.page === 'privacy' ? 'text-zinc-200' : ''}`}
            >
              Privacy
            </button>
          </div>
        )}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside
            aria-label="Mobile navigation"
            className="relative z-10 w-64 max-w-[80vw] bg-[#0B0D12] hairline-r h-full flex flex-col p-4"
          >
            <div className="flex items-center justify-between pb-3 mb-3 hairline-b">
              <span className="font-[Outfit] font-semibold text-sm text-zinc-100">
                Codeby
              </span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={onCloseMobile}
                className="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.05]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {user && (
              <button
                type="button"
                onClick={() => handleSelect({ page: 'publish' })}
                className="w-full mb-3 px-3.5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center justify-center gap-1.5 sm:hidden"
              >
                <Plus className="w-4 h-4" />
                Publish HTML
              </button>
            )}

            <nav className="space-y-1 flex-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => handleSelect(item.target)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      item.active
                        ? 'bg-blue-600/15 text-blue-400'
                        : 'text-zinc-300 hover:bg-white/[0.04]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="pt-3 hairline-t flex items-center gap-4 text-xs text-zinc-500">
              <button type="button" onClick={() => handleSelect({ page: 'terms' })} className="hover:text-zinc-200">
                Terms of Service
              </button>
              <button type="button" onClick={() => handleSelect({ page: 'privacy' })} className="hover:text-zinc-200">
                Privacy
              </button>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
