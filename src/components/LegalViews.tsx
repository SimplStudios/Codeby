import { Shield, FileText, ArrowLeft } from 'lucide-react';
import type { AppRoute } from '../types';

interface LegalViewProps {
  onNavigate: (route: AppRoute) => void;
}

export function TermsOfServiceView({ onNavigate }: LegalViewProps) {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <button
        type="button"
        onClick={() => onNavigate({ page: 'home' })}
        className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to Village Square
      </button>

      <div className="rounded-2xl bg-[#0F1116] hairline p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-3 pb-4 hairline-b">
          <FileText className="w-6 h-6 text-blue-400 shrink-0" />
          <div>
            <h1 className="font-[Outfit] text-2xl font-bold text-zinc-100">Terms of Service</h1>
            <p className="text-xs text-zinc-400 mt-0.5">Codeby by SimplStudios · Effective 2026</p>
          </div>
        </div>

        <section className="space-y-2 text-sm text-zinc-300 leading-relaxed">
          <h2 className="font-[Outfit] text-base font-semibold text-zinc-100">1. Platform & Ownership</h2>
          <p>
            Codeby by SimplStudios is operated by{' '}
            <a href="https://simplstudios.vercel.app" target="_blank" rel="noreferrer" className="text-blue-400 hover:underline">
              simplstudios.vercel.app
            </a>
            . By creating an account or publishing HTML, CSS, JavaScript, or ZIP bundles on Codeby, you agree to follow these Terms of Service.
          </p>
        </section>

        <section className="space-y-2 text-sm text-zinc-300 leading-relaxed">
          <h2 className="font-[Outfit] text-base font-semibold text-zinc-100">2. Content & Licensing</h2>
          <p>
            You retain ownership of the code you publish. When posting a creation, you select a copyright license
            (such as MIT, CC BY 4.0, CC BY-NC 4.0, All Rights Reserved, or CC0). Anyone remixing a creation with attribution requirements must preserve credit to the original author.
          </p>
          <p>
            Each account may store up to 100 creations, and each submission may not exceed 30,000 total lines of code. Unmodified starter templates may not be published.
          </p>
        </section>

        <section className="space-y-2 text-sm text-zinc-300 leading-relaxed">
          <h2 className="font-[Outfit] text-base font-semibold text-zinc-100">3. Prohibited Code & Conduct</h2>
          <p>
            Do not upload malware, cryptocurrency miners, credential-harvesting forms, cookie or storage exfiltration scripts, frame-busting loops, or spam. Automated security checks block detected malware immediately and flag the submitting account for moderation review.
          </p>
          <p>
            Abusive direct messages, harassment, vote manipulation, and comment spam are prohibited. Moderation reserves the right to remove content or suspend accounts that violate community safety.
          </p>
        </section>

        <section className="space-y-2 text-sm text-zinc-300 leading-relaxed">
          <h2 className="font-[Outfit] text-base font-semibold text-zinc-100">4. Trusted Creator Status & Contact</h2>
          <p>
            Trusted Creator status (including the ability to block HTML downloads) requires verifying your signed-in email with{' '}
            <a href="mailto:simplstudios@protonmail.com" className="text-blue-400 hover:underline">
              simplstudios@protonmail.com
            </a>{' '}
            and maintaining at least 5 positively rated public creations. For appeals, takedowns, or support, email{' '}
            <a href="mailto:simplstudios@protonmail.com" className="text-blue-400 hover:underline">
              simplstudios@protonmail.com
            </a>.
          </p>
        </section>
      </div>
    </div>
  );
}

export function PrivacyPolicyView({ onNavigate }: LegalViewProps) {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <button
        type="button"
        onClick={() => onNavigate({ page: 'home' })}
        className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to Village Square
      </button>

      <div className="rounded-2xl bg-[#0F1116] hairline p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-3 pb-4 hairline-b">
          <Shield className="w-6 h-6 text-blue-400 shrink-0" />
          <div>
            <h1 className="font-[Outfit] text-2xl font-bold text-zinc-100">Privacy Policy</h1>
            <p className="text-xs text-zinc-400 mt-0.5">Codeby by SimplStudios · Effective 2026</p>
          </div>
        </div>

        <section className="space-y-2 text-sm text-zinc-300 leading-relaxed">
          <h2 className="font-[Outfit] text-base font-semibold text-zinc-100">1. Information We Collect</h2>
          <p>
            When you register on Codeby by SimplStudios, we store your chosen username, email address, securely hashed password, randomized Account ID, optional bio, uploaded avatar image, and the HTML/CSS/JS creations, comments, ratings, and direct messages you choose to submit.
          </p>
        </section>

        <section className="space-y-2 text-sm text-zinc-300 leading-relaxed">
          <h2 className="font-[Outfit] text-base font-semibold text-zinc-100">2. Privacy Controls & Direct Messages</h2>
          <p>
            Codeby does not publish a public directory of users inside Direct Messages. Other creators must search your exact handle or Account ID and receive your explicit acceptance on a DM request before sending messages. You can further restrict DMs to followers only, mutual friends only, or disable them entirely in Account Settings, and hide your public follower count at any time.
          </p>
          <p>
            Creations marked <strong>Private</strong> are visible only to you, and <strong>Invite-Only</strong> creations require your private invite code.
          </p>
        </section>

        <section className="space-y-2 text-sm text-zinc-300 leading-relaxed">
          <h2 className="font-[Outfit] text-base font-semibold text-zinc-100">3. Cookies & Sessions</h2>
          <p>
            We use essential HttpOnly session cookies solely to keep you signed in securely. We do not run third-party advertising trackers or sell personal data.
          </p>
        </section>

        <section className="space-y-2 text-sm text-zinc-300 leading-relaxed">
          <h2 className="font-[Outfit] text-base font-semibold text-zinc-100">4. Account Deletion & Data Requests</h2>
          <p>
            You may permanently delete your account, profile, creations, comments, and direct messages anytime from Account &amp; Privacy Settings. Questions can be sent to{' '}
            <a href="mailto:simplstudios@protonmail.com" className="text-blue-400 hover:underline">
              simplstudios@protonmail.com
            </a>.
          </p>
        </section>
      </div>
    </div>
  );
}
