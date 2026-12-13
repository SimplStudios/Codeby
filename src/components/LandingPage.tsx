import { useState } from 'react';
import { ArrowRight, Code2, ShieldCheck, Layers, Sparkles, Maximize2 } from 'lucide-react';
import type { AppRoute, Creation } from '../types';
import { buildPreviewDocument } from '../shared/codeValidator';
import { SimplLogo } from './TopNav';

interface LandingPageProps {
  featured: Creation[];
  onNavigate: (route: AppRoute) => void;
  onOpenAuth: (mode?: 'login' | 'register') => void;
}

export function LandingPage({ featured, onNavigate, onOpenAuth }: LandingPageProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const showcase = featured[selectedIndex] || featured[0];

  const previewSrcDoc = showcase
    ? buildPreviewDocument({
        html: showcase.htmlCode,
        css: showcase.cssCode,
        js: showcase.jsCode,
      })
    : '';

  return (
    <div className="min-h-screen flex flex-col">
      {/* Hero Section */}
      <section className="max-w-[1360px] mx-auto w-full px-4 sm:px-6 pt-12 pb-16">
        <div className="grid lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between py-2">
            <div>
              <div className="text-xs font-medium text-blue-400 tracking-wide mb-4">
                Codeby · An HTML Village Square
              </div>
              <h1
                className="font-[Outfit] font-bold tracking-tight text-zinc-100 leading-[1.08] mb-5"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.75rem)', textWrap: 'balance' }}
              >
                Publish, inspect, and remix live HTML on the open web.
              </h1>
              <p className="text-base text-zinc-400 leading-relaxed max-w-xl mb-8">
                Codeby by SimplStudios is a shared square for single-file HTML experiments and
                split HTML, CSS, and JavaScript builds. Every creation renders instantaneously,
                passes automated syntax and security checks, and can claim its own optional custom URL.
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'home' })}
                  className="px-5 py-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  Explore Village Square
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'publish' })}
                  className="px-5 py-3 rounded-lg bg-[#111319] hover:bg-[#171A23] hairline text-sm font-medium text-zinc-200 transition-colors whitespace-nowrap"
                >
                  Open Posting Wizard
                </button>
              </div>
            </div>

            <div className="mt-10 pt-6 hairline-t grid grid-cols-3 gap-6 text-xs">
              <div>
                <div className="font-[Outfit] text-base font-semibold text-zinc-100">Single &amp; Split</div>
                <div className="text-zinc-500 mt-0.5">HTML, CSS, JS &amp; ZIP bundles</div>
              </div>
              <div>
                <div className="font-[Outfit] text-base font-semibold text-zinc-100">Syntax Checked</div>
                <div className="text-zinc-500 mt-0.5">Verified before publishing</div>
              </div>
              <div>
                <div className="font-[Outfit] text-base font-semibold text-zinc-100">Live Inspector</div>
                <div className="text-zinc-500 mt-0.5">Sandboxed DOM preview</div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 rounded-xl overflow-hidden hairline bg-[#0F1116] min-h-[340px]">
            <img
              src="/src/assets/images/hero_junction_banner_1797092193868.jpg"
              alt="Minimalist dark developer studio desk running Codeby HTML tools"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </section>

      {/* Live Instant Preview Showcase */}
      {showcase && (
        <section className="hairline-t hairline-b bg-[#0B0D12]">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-14">
            <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
              <div>
                <h2 className="font-[Outfit] text-2xl font-semibold text-zinc-100">
                  Live Community Showcase
                </h2>
                <p className="text-sm text-zinc-400 mt-1">
                  Test community creations directly in the square before opening full inspection mode.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {featured.slice(0, 3).map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedIndex(idx)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      selectedIndex === idx
                        ? 'bg-blue-600 text-white'
                        : 'bg-[#12151E] text-zinc-400 hover:text-zinc-100 hairline'
                    }`}
                  >
                    {item.title}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl hairline bg-[#090A0D] overflow-hidden">
              <div className="px-4 py-2.5 hairline-b flex items-center justify-between text-xs bg-[#0E1016]">
                <div className="flex items-center gap-3 text-zinc-300 truncate">
                  <span className="font-semibold text-zinc-100">{showcase.title}</span>
                  <span className="text-zinc-600">·</span>
                  <span className="text-zinc-400">by @{showcase.authorUsername}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'project', id: showcase.id })}
                  className="flex items-center gap-1.5 text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  Inspect & Remix
                </button>
              </div>
              <iframe
                title={`Live preview of ${showcase.title}`}
                sandbox="allow-scripts"
                srcDoc={previewSrcDoc}
                className="w-full h-[380px] border-0 bg-[#07090e]"
              />
            </div>
          </div>
        </section>
      )}

      {/* Bento Capabilities */}
      <section className="max-w-[1360px] mx-auto w-full px-4 sm:px-6 py-16">
        <h2 className="font-[Outfit] text-2xl font-semibold text-zinc-100 mb-8">
          Built for single-file craft and community trust
        </h2>
        <div className="grid md:grid-cols-12 gap-5">
          <div className="md:col-span-7 p-6 rounded-xl bg-[#0F1116] hairline flex flex-col justify-between gap-4">
            <Code2 className="w-5 h-5 text-blue-400" />
            <div>
              <h3 className="text-lg font-semibold text-zinc-100">
                01. Zero-Error Syntax & Security Gate
              </h3>
              <p className="text-sm text-zinc-400 mt-2 leading-relaxed">
                Every HTML, CSS, and JavaScript upload is parsed before publication. Syntax errors
                are pinpointed immediately with line numbers, while malicious scripts are blocked and
                flagged for review.
              </p>
            </div>
          </div>

          <div className="md:col-span-5 p-6 rounded-xl bg-[#0F1116] hairline flex flex-col justify-between gap-4">
            <Layers className="w-5 h-5 text-blue-400" />
            <div>
              <h3 className="text-lg font-semibold text-zinc-100">
                02. Optional Custom Pages & Invites
              </h3>
              <p className="text-sm text-zinc-400 mt-2 leading-relaxed">
                Publish publicly, store privately in your Library, lock behind a private invite code,
                or enable an optional project page like <span className="font-mono text-zinc-300">/mountainproject-user&482910</span>.
              </p>
            </div>
          </div>

          <div className="md:col-span-5 p-6 rounded-xl bg-[#0F1116] hairline flex flex-col justify-between gap-4">
            <ShieldCheck className="w-5 h-5 text-blue-400" />
            <div>
              <h3 className="text-lg font-semibold text-zinc-100">
                03. Trusted Creator Protections
              </h3>
              <p className="text-sm text-zinc-400 mt-2 leading-relaxed">
                Verify your email with <span className="text-zinc-200">simplstudios@protonmail.com</span> and
                ship 5+ positively rated creations to unlock download blocking, while copyright settings
                preserve remix credits automatically.
              </p>
            </div>
          </div>

          <div className="md:col-span-7 p-6 rounded-xl bg-[#0F1116] hairline flex flex-col justify-between gap-4">
            <Sparkles className="w-5 h-5 text-blue-400" />
            <div>
              <h3 className="text-lg font-semibold text-zinc-100">
                04. Instant Zoom, Fullscreen & Element Inspector
              </h3>
              <p className="text-sm text-zinc-400 mt-2 leading-relaxed">
                Zoom smoothly into any layout, toggle fullscreen, inspect individual DOM nodes and
                computed styles with a single hover, and chat with fellow creators in HTML.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="mt-auto hairline-t bg-[#07080B] py-8">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-zinc-500">
          <div className="flex items-center gap-3">
            <span className="font-[Outfit] font-semibold text-zinc-200">Codeby</span>
            <span>by</span>
            <SimplLogo />
            <span>·</span>
            <a
              href="https://simplstudios.vercel.app"
              target="_blank"
              rel="noreferrer"
              className="hover:text-zinc-200 transition-colors"
            >
              simplstudios.vercel.app
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <a href="mailto:simplstudios@protonmail.com" className="hover:text-zinc-200 transition-colors">
              simplstudios@protonmail.com
            </a>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'terms' })}
              className="hover:text-zinc-200 transition-colors"
            >
              Terms of Service
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'privacy' })}
              className="hover:text-zinc-200 transition-colors"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="text-blue-400 hover:text-blue-300 font-medium"
            >
              Join the Square
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
