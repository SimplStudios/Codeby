import { useEffect, useState } from 'react';
import type { AppRoute, Creation, User } from './types';
import { apiFetch, setMemorySessionToken } from './utils/api';
import { TopNav } from './components/TopNav';
import { SidebarNav } from './components/SidebarNav';
import { AuthModal } from './components/AuthModal';
import { LandingPage } from './components/LandingPage';
import { FeedView } from './components/FeedView';
import { ProjectPreviewView } from './components/ProjectPreviewView';
import { PublishWizard } from './components/PublishWizard';
import { ProfileView } from './components/ProfileView';
import { MessagesView } from './components/MessagesView';
import { SettingsView } from './components/SettingsView';
import { AdminView } from './components/AdminView';
import { TermsOfServiceView, PrivacyPolicyView } from './components/LegalViews';

function parseRouteFromLocation(): AppRoute {
  const params = new URLSearchParams(window.location.search);
  if (params.get('autostart') === '1' && window.location.pathname === '/') {
    return { page: 'home' };
  }
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { page: 'landing' };
  if (path === '/home') return { page: 'home' };
  if (path === '/trending') return { page: 'trending' };
  if (path === '/library') return { page: 'library' };
  if (path === '/saved') return { page: 'saved' };
  if (path === '/publish') return { page: 'publish' };
  if (path === '/messages') return { page: 'messages' };
  if (path === '/settings') return { page: 'settings' };
  if (path === '/admin') return { page: 'admin' };
  if (path === '/terms') return { page: 'terms' };
  if (path === '/privacy') return { page: 'privacy' };
  if (path.startsWith('/project/')) {
    return { page: 'project', id: path.slice('/project/'.length) };
  }
  if (path.startsWith('/u/')) {
    return { page: 'profile', username: decodeURIComponent(path.slice('/u/'.length)) };
  }
  if (/^\/[a-z0-9]+-[a-z0-9_-]+&[0-9]+$/i.test(path)) {
    return { page: 'customPage', customPath: path.slice(1) };
  }
  return { page: 'landing' };
}

function routeToPath(route: AppRoute): string {
  switch (route.page) {
    case 'landing':
      return '/';
    case 'home':
      return '/home';
    case 'trending':
      return '/trending';
    case 'library':
      return '/library';
    case 'saved':
      return '/saved';
    case 'publish':
      return '/publish';
    case 'project':
      return `/project/${route.id}`;
    case 'customPage':
      return `/${route.customPath}`;
    case 'profile':
      return `/u/${encodeURIComponent(route.username)}`;
    case 'messages':
      return '/messages';
    case 'settings':
      return '/settings';
    case 'admin':
      return '/admin';
    case 'terms':
      return '/terms';
    case 'privacy':
      return '/privacy';
  }
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(parseRouteFromLocation);
  const [user, setUser] = useState<User | null>(null);
  const [positiveCreations, setPositiveCreations] = useState(0);
  const [trustedRequired, setTrustedRequired] = useState(5);
  const [featured, setFeatured] = useState<Creation[]>([]);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  async function refreshAuth() {
    try {
      const res = await apiFetch<{
        user: User | null;
        positiveCreations: number;
        trustedRequiredCreations: number;
      }>('/api/auth/me');
      setUser(res.user);
      setPositiveCreations(res.positiveCreations);
      setTrustedRequired(res.trustedRequiredCreations);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void refreshAuth();
    apiFetch<{ items: Creation[] }>('/api/creations?view=featured')
      .then((res) => setFeatured(res.items))
      .catch(() => {});
  }, []);

  useEffect(() => {
    function onPop() {
      setRoute(parseRouteFromLocation());
    }
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  function navigate(next: AppRoute) {
    setRoute(next);
    const nextPath = routeToPath(next);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openAuth(mode: 'login' | 'register' = 'login') {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setMemorySessionToken(null);
    setUser(null);
    navigate({ page: 'home' });
  }

  const showSidebar = route.page !== 'landing';

  return (
    <div className="min-h-screen bg-[#090A0D] text-zinc-100 flex flex-col">
      <TopNav
        user={user}
        onToggleMobileMenu={() => setMobileMenuOpen((m) => !m)}
        onNavigate={navigate}
        onOpenAuth={openAuth}
        onLogout={handleLogout}
      />

      <div className="flex flex-1 min-h-0">
        {(showSidebar || mobileMenuOpen) && (
          <SidebarNav
            route={route}
            user={user}
            collapsed={sidebarCollapsed}
            mobileOpen={mobileMenuOpen}
            onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
            onCloseMobile={() => setMobileMenuOpen(false)}
            onNavigate={navigate}
          />
        )}

        <main className="flex-1 min-w-0">
          {route.page === 'landing' && (
            <LandingPage
              featured={featured}
              onNavigate={navigate}
              onOpenAuth={(m) => openAuth(m)}
            />
          )}

          {(route.page === 'home' ||
            route.page === 'trending' ||
            route.page === 'library' ||
            route.page === 'saved') && (
            <FeedView
              mode={route.page}
              user={user}
              onNavigate={navigate}
              onOpenAuth={() => openAuth('login')}
            />
          )}

          {route.page === 'project' && (
            <ProjectPreviewView
              projectId={route.id}
              user={user}
              onNavigate={navigate}
              onOpenAuth={() => openAuth('login')}
            />
          )}

          {route.page === 'customPage' && (
            <ProjectPreviewView
              customPath={route.customPath}
              user={user}
              onNavigate={navigate}
              onOpenAuth={() => openAuth('login')}
            />
          )}

          {route.page === 'publish' && (
            <PublishWizard
              user={user}
              editId={route.editId}
              remixId={route.remixId}
              onNavigate={navigate}
              onOpenAuth={() => openAuth('login')}
            />
          )}

          {route.page === 'profile' && (
            <ProfileView
              username={route.username}
              currentUser={user}
              onNavigate={navigate}
              onOpenAuth={() => openAuth('login')}
            />
          )}

          {route.page === 'messages' && (
            <MessagesView
              user={user}
              initialPeerId={route.peerId}
              onOpenAuth={() => openAuth('login')}
            />
          )}

          {route.page === 'settings' && (
            <SettingsView
              user={user}
              positiveCreations={positiveCreations}
              trustedRequired={trustedRequired}
              onUserUpdated={(u) => {
                setUser(u);
                if (!u) navigate({ page: 'home' });
              }}
              onOpenAuth={() => openAuth('login')}
            />
          )}

          {route.page === 'admin' && (
            <AdminView
              user={user}
              onNavigate={navigate}
              onOpenLogin={() => openAuth('login')}
            />
          )}

          {route.page === 'terms' && <TermsOfServiceView onNavigate={navigate} />}
          {route.page === 'privacy' && <PrivacyPolicyView onNavigate={navigate} />}
        </main>
      </div>

      <AuthModal
        open={authModalOpen}
        initialMode={authModalMode}
        onClose={() => setAuthModalOpen(false)}
        onNavigate={navigate}
        onSuccess={(u) => {
          setUser(u);
          void refreshAuth();
          navigate({ page: 'home' });
        }}
      />
    </div>
  );
}
