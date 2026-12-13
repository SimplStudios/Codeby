import { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  CheckCircle2,
  FileUp,
  Lock,
  ShieldAlert,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  Copy,
  Check,
  ExternalLink,
  HelpCircle,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AppRoute, CollaboratorInfo, Creation, User } from '../types';
import {
  COPYRIGHT_LICENSES,
  DEFAULT_STARTER_HTML,
  MAX_TOTAL_LINES,
  TRUSTED_POSITIVE_CREATIONS_REQUIRED,
  type CopyrightLicenseId,
  type SyntaxErrorDetail,
  buildPreviewDocument,
  formatCustomProjectPath,
  isDefaultStarterTemplate,
  minifyCodeBundle,
  scanForMalware,
  slugifyProjectName,
  validateSubmission,
} from '../shared/codeValidator';
import { apiFetch } from '../utils/api';

interface PublishWizardProps {
  user: User | null;
  editId?: string;
  remixId?: string;
  onNavigate: (route: AppRoute) => void;
  onOpenAuth: () => void;
}

export function PublishWizard({ user, editId, remixId, onNavigate, onOpenAuth }: PublishWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tagsText, setTagsText] = useState('interactive, html');
  const [codeMode, setCodeMode] = useState<'single' | 'split'>('single');
  const [activeTab, setActiveTab] = useState<'html' | 'css' | 'js'>('html');
  const [htmlCode, setHtmlCode] = useState(DEFAULT_STARTER_HTML);
  const [cssCode, setCssCode] = useState('');
  const [jsCode, setJsCode] = useState('');
  const [minifyStorage, setMinifyStorage] = useState(false);
  const [visibility, setVisibility] = useState<'public' | 'private' | 'invite'>('public');
  const [inviteCode, setInviteCode] = useState('');
  const [customPageEnabled, setCustomPageEnabled] = useState(false);
  const [allowDownload, setAllowDownload] = useState(true);
  const [license, setLicense] = useState<CopyrightLicenseId>('cc_by');

  const [titleStatus, setTitleStatus] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');
  const [syntaxErrors, setSyntaxErrors] = useState<SyntaxErrorDetail[]>([]);
  const [malwareReasons, setMalwareReasons] = useState<string[]>([]);
  const [serverError, setServerError] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [remixedCreditNotice, setRemixedCreditNotice] = useState('');
  const [learnMoreOpen, setLearnMoreOpen] = useState(false);

  // Collaborators state
  const [collaborators, setCollaborators] = useState<CollaboratorInfo[]>([]);
  const [collabHandleInput, setCollabHandleInput] = useState('');
  const [collabError, setCollabError] = useState('');
  const [collabAdding, setCollabAdding] = useState(false);
  const [editingAuthorId, setEditingAuthorId] = useState<string | null>(null);

  // Celebration / confirmation state after successful publication
  const [publishedItem, setPublishedItem] = useState<Creation | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    const targetId = editId || remixId;
    if (!targetId) return;
    (async () => {
      try {
        const res = await apiFetch<{ item: Creation }>(`/api/creations/${targetId}`);
        const item = res.item;
        setHtmlCode(item.htmlCode);
        setCssCode(item.cssCode);
        setJsCode(item.jsCode);
        setCodeMode(item.isSingleFile && !item.cssCode && !item.jsCode ? 'single' : 'split');
        if (editId) {
          setEditingAuthorId(item.authorId);
          setTitle(item.title);
          setDescription(item.description);
          setTagsText(item.tags.join(', '));
          setVisibility(item.visibility);
          setInviteCode(item.inviteCode || '');
          setCustomPageEnabled(item.customPageEnabled);
          setAllowDownload(item.allowDownload);
          setLicense(item.license || 'cc_by');
          setCollaborators(item.collaborators || []);
        } else if (remixId) {
          setTitle(`${item.title} Remix`);
          setDescription(`Remixed from "${item.title}" by @${item.authorUsername}.`);
          setTagsText([...item.tags, 'remix'].join(', '));
          const origLic = COPYRIGHT_LICENSES.find((l) => l.id === item.license);
          if (item.copyrightCredit || origLic?.requiresCredit) {
            setRemixedCreditNotice(
              `Licensed under ${origLic?.label || 'attribution'}: credit to "${item.title}" by @${item.authorUsername} will be automatically attached.`
            );
          }
        }
      } catch {
        // ignore
      }
    })();
  }, [editId, remixId]);

  useEffect(() => {
    if (title.trim().length < 2) {
      setTitleStatus('idle');
      return;
    }
    setTitleStatus('checking');
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ title: title.trim() });
        if (editId) params.set('excludeProjectId', editId);
        const res = await apiFetch<{ projectTitleAvailable: boolean }>(
          `/api/check-availability?${params.toString()}`
        );
        setTitleStatus(res.projectTitleAvailable ? 'available' : 'taken');
      } catch {
        setTitleStatus('idle');
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [title, editId]);

  const effectiveCss = codeMode === 'split' ? cssCode : '';
  const effectiveJs = codeMode === 'split' ? jsCode : '';

  const validation = useMemo(
    () => validateSubmission(htmlCode, effectiveCss, effectiveJs),
    [htmlCode, effectiveCss, effectiveJs]
  );

  const untouchedTemplate = useMemo(
    () => !editId && isDefaultStarterTemplate(htmlCode, effectiveCss, effectiveJs),
    [editId, htmlCode, effectiveCss, effectiveJs]
  );

  const storageStats = useMemo(
    () => minifyCodeBundle(htmlCode, effectiveCss, effectiveJs),
    [htmlCode, effectiveCss, effectiveJs]
  );

  const previewDoc = useMemo(
    () =>
      buildPreviewDocument({
        html: htmlCode,
        css: effectiveCss,
        js: effectiveJs,
      }),
    [htmlCode, effectiveCss, effectiveJs]
  );

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="rounded-xl bg-[#0F1116] hairline p-8 text-center space-y-4">
          <h1 className="font-[Outfit] text-xl font-semibold text-zinc-100">
            Sign in to Publish HTML
          </h1>
          <p className="text-sm text-zinc-400">
            Create an account to upload HTML, CSS, JavaScript, or ZIP bundles, save to your Library, and share custom pages.
          </p>
          <button
            type="button"
            onClick={onOpenAuth}
            className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
          >
            Sign In or Create Account
          </button>
        </div>
      </div>
    );
  }

  async function handleFileUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploadNotice('');
    setServerError('');

    let loadedHtml = '';
    let loadedCss = '';
    let loadedJs = '';
    const loadedNames: string[] = [];

    for (const file of Array.from(files)) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.zip')) {
        try {
          const zip = await JSZip.loadAsync(file);
          const entries = Object.values(zip.files).filter(
            (entry) =>
              !entry.dir &&
              !entry.name.startsWith('__MACOSX') &&
              !entry.name.split('/').some((p) => p.startsWith('.'))
          );

          const htmlEntry =
            entries.find((e) => /(^|\/)index\.html?$/i.test(e.name)) ||
            entries.find((e) => /\.html?$/i.test(e.name));
          const cssEntries = entries.filter((e) => /\.css$/i.test(e.name));
          const jsEntries = entries.filter((e) => /\.js$/i.test(e.name));

          if (!htmlEntry) {
            setServerError(`No .html file found inside "${file.name}".`);
            return;
          }

          loadedHtml = await htmlEntry.async('string');
          loadedNames.push(htmlEntry.name);

          if (cssEntries.length > 0) {
            const parts = await Promise.all(cssEntries.map((c) => c.async('string')));
            loadedCss = parts.join('\n\n');
            loadedNames.push(...cssEntries.map((c) => c.name));
          }
          if (jsEntries.length > 0) {
            const parts = await Promise.all(jsEntries.map((j) => j.async('string')));
            loadedJs = parts.join('\n\n');
            loadedNames.push(...jsEntries.map((j) => j.name));
          }
        } catch {
          setServerError(`Could not read ZIP archive "${file.name}".`);
          return;
        }
      } else {
        const content = await file.text();
        loadedNames.push(file.name);
        if (lower.endsWith('.css')) {
          loadedCss = content;
        } else if (lower.endsWith('.js')) {
          loadedJs = content;
        } else {
          loadedHtml = content;
        }
      }
    }

    if (loadedHtml) setHtmlCode(loadedHtml);
    if (loadedCss || loadedJs) {
      setCodeMode('split');
      if (loadedCss) setCssCode(loadedCss);
      if (loadedJs) setJsCode(loadedJs);
    }
    if (loadedNames.length > 0) {
      setUploadNotice(`Loaded ${loadedNames.join(', ')}`);
    }
  }

  function runLocalChecks(): boolean {
    setSyntaxErrors([]);
    setMalwareReasons([]);
    setServerError('');

    if (!validation.valid) {
      setSyntaxErrors(validation.errors);
      return false;
    }

    const mal = scanForMalware(htmlCode, effectiveCss, effectiveJs);
    if (mal.flagged) {
      setMalwareReasons(mal.reasons);
    }
    return true;
  }

  async function handleAddCollaborator() {
    const handle = collabHandleInput.trim().replace(/^@+/, '');
    if (!handle) return;
    setCollabError('');
    if (collaborators.some((c) => c.username.toLowerCase() === handle.toLowerCase())) {
      setCollabError(`@${handle} is already added.`);
      return;
    }
    if (collaborators.length >= 10) {
      setCollabError('Maximum of 10 collaborators per project.');
      return;
    }
    setCollabAdding(true);
    try {
      const res = await apiFetch<{ user: CollaboratorInfo }>(
        `/api/users/resolve?handle=${encodeURIComponent(handle)}`
      );
      setCollaborators((prev) => [...prev, res.user]);
      setCollabHandleInput('');
    } catch (err) {
      setCollabError(err instanceof Error ? err.message : 'Creator handle not found.');
    } finally {
      setCollabAdding(false);
    }
  }

  async function handlePublish() {
    setServerError('');
    setSyntaxErrors([]);
    setMalwareReasons([]);

    if (untouchedTemplate) {
      setServerError('Please edit the starter template or upload your own HTML/ZIP files before publishing.');
      return;
    }

    if (!validation.valid) {
      setSyntaxErrors(validation.errors);
      setStep(4);
      return;
    }

    setSubmitting(true);
    try {
      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const selectedLicense = COPYRIGHT_LICENSES.find((l) => l.id === license);
      const canManageCollab = !editId || (user && (user.id === editingAuthorId || user.role === 'admin'));
      const payload: Record<string, unknown> = {
        title: title.trim(),
        description: description.trim(),
        tags,
        htmlCode,
        cssCode: effectiveCss,
        jsCode: effectiveJs,
        isSingleFile: codeMode === 'single',
        minify: minifyStorage,
        visibility,
        inviteCode: visibility === 'invite' ? inviteCode.trim() : '',
        customPageEnabled,
        allowDownload,
        license,
        copyrightCredit: Boolean(selectedLicense?.requiresCredit),
        remixedFromId: remixId || null,
      };
      if (canManageCollab) {
        payload.collaboratorHandles = collaborators.map((c) => c.username);
      }

      const res = editId
        ? await apiFetch<{ item: Creation }>(`/api/creations/${editId}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
        : await apiFetch<{ item: Creation }>('/api/creations', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      setPublishedItem(res.item);
    } catch (err) {
      const e = err as Error & {
        data?: { validationErrors?: SyntaxErrorDetail[]; malwareReasons?: string[] };
      };
      if (e.data?.validationErrors) setSyntaxErrors(e.data.validationErrors);
      if (e.data?.malwareReasons) setMalwareReasons(e.data.malwareReasons);
      setServerError(e.message || 'Could not publish creation.');
    } finally {
      setSubmitting(false);
    }
  }

  function resetWizardForAnother() {
    setPublishedItem(null);
    setStep(1);
    setTitle('');
    setDescription('');
    setHtmlCode(DEFAULT_STARTER_HTML);
    setCssCode('');
    setJsCode('');
    setCollaborators([]);
    setCollabHandleInput('');
    setUploadNotice('');
    setServerError('');
  }

  // Celebration / Confirmation Screen
  if (publishedItem) {
    const sharePath = publishedItem.customPageEnabled
      ? formatCustomProjectPath(publishedItem.slug, publishedItem.authorUsername, publishedItem.id)
      : `/project/${publishedItem.id}`;
    const shareUrl = `${window.location.origin}${sharePath}`;
    const licenseObj = COPYRIGHT_LICENSES.find((l) => l.id === publishedItem.license);

    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12">
        <div className="rounded-2xl bg-[#0F1116] hairline p-8 text-center space-y-6">
          <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
            <div className="absolute inset-0 rounded-full bg-emerald-500/15 animate-ping" />
            <div className="relative w-16 h-16 rounded-full bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8 text-emerald-400" />
            </div>
          </div>

          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400">
              <Sparkles className="w-3.5 h-3.5" />
              {editId ? 'Changes Saved' : 'Published to Codeby'}
            </div>
            <h1 className="font-[Outfit] text-2xl sm:text-3xl font-bold text-zinc-100">
              &ldquo;{publishedItem.title}&rdquo; is Live!
            </h1>
            <p className="text-xs text-zinc-400">
              Passed syntax verification &amp; security checks · {publishedItem.lineCount.toLocaleString()} lines ·{' '}
              {licenseObj?.label || 'CC BY 4.0'}
            </p>
          </div>

          <div className="rounded-xl bg-[#090A0D] hairline p-4 text-left space-y-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-400 shrink-0">Share Link</span>
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-blue-300 truncate">{shareUrl}</span>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(shareUrl);
                    } catch {
                      // ignore
                    }
                    setCopiedUrl(true);
                    setTimeout(() => setCopiedUrl(false), 2000);
                  }}
                  className="px-2.5 py-1 rounded bg-[#161923] hover:bg-[#1E2230] hairline text-zinc-200 inline-flex items-center gap-1 shrink-0"
                >
                  {copiedUrl ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedUrl ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            {publishedItem.visibility === 'invite' && publishedItem.inviteCode && (
              <div className="flex items-center justify-between gap-3 pt-2 hairline-t">
                <span className="text-zinc-400">Private Invite Code</span>
                <span className="font-mono font-semibold text-amber-300">{publishedItem.inviteCode}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'project', id: publishedItem.id })}
              className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open Live Preview
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ page: publishedItem.visibility === 'public' ? 'home' : 'library' })}
              className="px-4 py-2.5 rounded-lg bg-[#161923] hover:bg-[#1E2230] hairline text-xs font-medium text-zinc-200"
            >
              {publishedItem.visibility === 'public' ? 'Browse Village Square' : 'View in Library'}
            </button>
            {!editId && (
              <button
                type="button"
                onClick={resetWizardForAnother}
                className="px-4 py-2.5 rounded-lg text-xs text-zinc-400 hover:text-zinc-100"
              >
                Publish Another
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const canBlockDownloads = user.isTrusted || user.role === 'admin';
  const selectedLicenseObj = COPYRIGHT_LICENSES.find((l) => l.id === license);
  const previewCustomUrl = formatCustomProjectPath(
    slugifyProjectName(title || 'myproject'),
    user.username,
    '482910'
  );

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Header & Stepper */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 hairline-b">
        <div>
          <h1 className="font-[Outfit] text-2xl font-bold text-zinc-100">
            {editId ? 'Edit HTML Creation' : remixId ? 'Remix Creation' : 'Posting Wizard'}
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Upload single-file HTML, split HTML/CSS/JS, or a ZIP bundle (up to {MAX_TOTAL_LINES.toLocaleString()} lines).
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0F1116] hairline overflow-x-auto">
          {[
            { num: 1, label: '1. Code' },
            { num: 2, label: '2. Details' },
            { num: 3, label: '3. Access' },
            { num: 4, label: '4. Verify & Post' },
          ].map((s) => (
            <button
              key={s.num}
              type="button"
              onClick={() => setStep(s.num as 1 | 2 | 3 | 4)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                step === s.num ? 'bg-blue-600 text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {remixedCreditNotice && (
        <div className="p-3 rounded-lg bg-blue-500/10 border border-blue-500/25 text-xs text-blue-200">
          {remixedCreditNotice}
        </div>
      )}

      {/* Step 1: Code & Live Mini Preview */}
      {step === 1 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0F1116] hairline">
                <button
                  type="button"
                  onClick={() => {
                    setCodeMode('single');
                    setActiveTab('html');
                  }}
                  className={`px-3 py-1.5 rounded text-xs font-medium ${
                    codeMode === 'single' ? 'bg-[#191D29] text-zinc-100' : 'text-zinc-400'
                  }`}
                >
                  Single-File HTML
                </button>
                <button
                  type="button"
                  onClick={() => setCodeMode('split')}
                  className={`px-3 py-1.5 rounded text-xs font-medium ${
                    codeMode === 'split' ? 'bg-[#191D29] text-zinc-100' : 'text-zinc-400'
                  }`}
                >
                  HTML + CSS + JS
                </button>
              </div>

              <label className="px-3 py-2 rounded-lg bg-[#0F1116] hover:bg-[#171A23] hairline text-xs font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer">
                <FileUp className="w-3.5 h-3.5 text-blue-400" />
                Upload HTML / JS / CSS / ZIP
                <input
                  type="file"
                  accept=".html,.htm,.css,.js,.zip"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleFileUpload(e.target.files)}
                />
              </label>

              {uploadNotice && (
                <span className="text-xs text-emerald-400">{uploadNotice}</span>
              )}
            </div>

            <div className="flex items-center gap-4 text-xs tabular-nums">
              <span className={validation.totalLines > MAX_TOTAL_LINES ? 'text-rose-400 font-semibold' : 'text-zinc-400'}>
                {validation.totalLines.toLocaleString()} / {MAX_TOTAL_LINES.toLocaleString()} lines
              </span>
              <span className="text-zinc-500">
                {(storageStats.originalBytes / 1024).toFixed(1)} KB
              </span>
              {validation.valid ? (
                <span className="text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Syntax OK
                </span>
              ) : (
                <span className="text-rose-400 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" /> {validation.errors.length} syntax error(s)
                </span>
              )}
            </div>
          </div>

          {untouchedTemplate && (
            <div className="px-4 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
              Starter template detected: please edit the HTML below or upload your own HTML/ZIP files before publishing.
            </div>
          )}

          {serverError && (
            <div className="px-4 py-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {serverError}
            </div>
          )}

          <div className="grid lg:grid-cols-2 gap-4 h-[480px]">
            <div className="flex flex-col rounded-xl bg-[#0F1116] hairline overflow-hidden">
              {codeMode === 'split' && (
                <div className="px-3 py-2 hairline-b flex items-center gap-2 bg-[#0C0E13]">
                  {(['html', 'css', 'js'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setActiveTab(t)}
                      className={`px-2.5 py-1 rounded text-xs font-mono uppercase ${
                        activeTab === t ? 'bg-blue-600/20 text-blue-300' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              )}
              <textarea
                aria-label={`${activeTab.toUpperCase()} code editor`}
                value={activeTab === 'html' ? htmlCode : activeTab === 'css' ? cssCode : jsCode}
                onChange={(e) => {
                  const val = e.target.value;
                  if (activeTab === 'html') setHtmlCode(val);
                  else if (activeTab === 'css') setCssCode(val);
                  else setJsCode(val);
                }}
                spellCheck={false}
                className="flex-1 w-full p-4 bg-[#090A0D] text-xs font-mono text-zinc-200 leading-relaxed focus:outline-none resize-none"
              />
            </div>

            <div className="flex flex-col rounded-xl bg-[#0F1116] hairline overflow-hidden">
              <div className="px-3 py-2 hairline-b text-xs text-zinc-400 bg-[#0C0E13]">
                Instant Preview
              </div>
              <iframe
                title="Wizard instant preview"
                sandbox="allow-scripts"
                srcDoc={previewDoc}
                className="flex-1 w-full border-0 bg-[#07090e]"
              />
            </div>
          </div>

          {!validation.valid && (
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-1.5">
              <div className="text-xs font-semibold text-rose-300">
                Syntax errors detected (publication will be blocked until fixed):
              </div>
              {validation.errors.map((err, idx) => (
                <div key={idx} className="text-xs text-rose-200 font-mono">
                  [{err.language.toUpperCase()} line {err.line}
                  {err.column !== undefined ? `:${err.column}` : ''}] {err.message}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={minifyStorage}
                onChange={(e) => setMinifyStorage(e.target.checked)}
                className="rounded accent-blue-600"
              />
              <span>
                Compact &amp; minify on save (reduces storage by {storageStats.savedBytes.toLocaleString()} bytes / {storageStats.savedPercent}%)
              </span>
            </label>

            <button
              type="button"
              onClick={() => setStep(2)}
              className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5"
            >
              Next: Details
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Step 2: Metadata, Copyright License, Download Permissions */}
      {step === 2 && (
        <div className="max-w-2xl space-y-5 rounded-xl bg-[#0F1116] hairline p-6">
          <div>
            <label htmlFor="proj-title" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Project Title
            </label>
            <input
              id="proj-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Mountain Project"
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
            />
            {titleStatus === 'available' && (
              <p className="mt-1 text-xs text-emerald-400">Project name is available</p>
            )}
            {titleStatus === 'taken' && (
              <p className="mt-1 text-xs text-rose-400">This project name is already taken. Choose a unique title.</p>
            )}
          </div>

          <div>
            <label htmlFor="proj-desc" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Detailed Description
            </label>
            <textarea
              id="proj-desc"
              rows={4}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe how your HTML creation works, controls, and inspirations..."
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label htmlFor="proj-tags" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Tags (comma separated)
            </label>
            <input
              id="proj-tags"
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="canvas, interactive, audio"
              className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="pt-3 space-y-4 hairline-t">
            <div>
              <label htmlFor="proj-license" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Copyright &amp; Remix License
              </label>
              <select
                id="proj-license"
                value={license}
                onChange={(e) => setLicense(e.target.value as CopyrightLicenseId)}
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
              >
                {COPYRIGHT_LICENSES.map((lic) => (
                  <option key={lic.id} value={lic.id}>
                    {lic.label}
                  </option>
                ))}
              </select>
              {selectedLicenseObj && (
                <p className="mt-1.5 text-[11px] text-zinc-400">
                  {selectedLicenseObj.summary}
                </p>
              )}
            </div>

            <div className="flex items-start gap-2.5 text-xs pt-1">
              <input
                id="block-downloads-checkbox"
                type="checkbox"
                checked={!allowDownload}
                disabled={!canBlockDownloads}
                onChange={(e) => setAllowDownload(!e.target.checked)}
                className="mt-0.5 accent-blue-600"
              />
              <div className="space-y-1">
                <label
                  htmlFor="block-downloads-checkbox"
                  className={`font-medium flex items-center gap-1.5 ${
                    canBlockDownloads ? 'text-zinc-200 cursor-pointer' : 'text-zinc-400'
                  }`}
                >
                  Block HTML Downloads
                  {!canBlockDownloads && <Lock className="w-3 h-3 text-zinc-500" />}
                </label>
                <div className="flex items-center gap-2 text-zinc-500">
                  <span>{canBlockDownloads ? 'Trusted perk unlocked.' : 'Trusted Account perk.'}</span>
                  <button
                    type="button"
                    onClick={() => setLearnMoreOpen(true)}
                    className="text-blue-400 hover:text-blue-300 underline inline-flex items-center gap-1"
                  >
                    <HelpCircle className="w-3 h-3" />
                    Learn more
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="px-4 py-2 rounded-lg bg-[#161923] hairline text-xs font-medium text-zinc-300 flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
            <button
              type="button"
              disabled={titleStatus === 'taken'}
              onClick={() => setStep(3)}
              className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5"
            >
              Next: Visibility &amp; URL <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Step 3: Visibility, Private Invite Code, Optional Custom Page */}
      {step === 3 && (
        <div className="max-w-2xl space-y-5 rounded-xl bg-[#0F1116] hairline p-6">
          <div className="space-y-2">
            <div className="text-xs font-medium text-zinc-300">Visibility</div>
            <div className="grid sm:grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'public', label: 'Public Square', desc: 'Visible in Home & Trending' },
                  { id: 'private', label: 'Private Library', desc: 'Only visible to you' },
                  { id: 'invite', label: 'Invite-Only', desc: 'Requires private invite code' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setVisibility(opt.id)}
                  className={`p-3 rounded-lg text-left hairline transition-colors ${
                    visibility === opt.id
                      ? 'bg-blue-600/15 border-blue-500/60 text-zinc-100'
                      : 'bg-[#090A0D] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.label}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {visibility === 'invite' && (
            <div>
              <label htmlFor="invite-code-input" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Private Invite Code (leave blank to auto-generate)
              </label>
              <input
                id="invite-code-input"
                type="text"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="e.g. CODEBY-482"
                className="w-full px-3 py-2 text-sm rounded-lg bg-[#090A0D] hairline text-zinc-100 font-mono focus:outline-none focus:border-blue-500"
              />
            </div>
          )}

          {/* Collaborators via @handle */}
          {(!editId || user.id === editingAuthorId || user.role === 'admin') && (
            <div className="pt-3 hairline-t space-y-2.5">
              <div className="flex items-center justify-between">
                <label htmlFor="collab-handle-input" className="text-xs font-medium text-zinc-300 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-blue-400" />
                  Collaborators (add via @handle)
                </label>
                <span className="text-[11px] text-zinc-500">Can view &amp; edit code</span>
              </div>
              <div className="flex gap-2">
                <input
                  id="collab-handle-input"
                  type="text"
                  value={collabHandleInput}
                  onChange={(e) => {
                    setCollabHandleInput(e.target.value);
                    setCollabError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddCollaborator();
                    }
                  }}
                  placeholder="@teammate_handle"
                  className="flex-1 px-3 py-2 text-xs rounded-lg bg-[#090A0D] hairline text-zinc-100 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  disabled={collabAdding || !collabHandleInput.trim()}
                  onClick={() => void handleAddCollaborator()}
                  className="px-3.5 py-2 rounded-lg bg-[#161923] hover:bg-[#1E2230] disabled:opacity-50 hairline text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5 text-blue-400" />
                  {collabAdding ? 'Adding...' : 'Add'}
                </button>
              </div>
              {collabError && <p className="text-xs text-rose-400">{collabError}</p>}
              {collaborators.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {collaborators.map((c) => (
                    <div
                      key={c.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#090A0D] hairline text-xs text-zinc-200"
                    >
                      <span>@{c.username}</span>
                      <button
                        type="button"
                        aria-label={`Remove collaborator @${c.username}`}
                        onClick={() => setCollaborators((prev) => prev.filter((item) => item.id !== c.id))}
                        className="text-zinc-500 hover:text-rose-400"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="pt-2 hairline-t">
            <label className="flex items-start gap-2.5 text-xs text-zinc-300 cursor-pointer pt-2">
              <input
                type="checkbox"
                checked={customPageEnabled}
                onChange={(e) => setCustomPageEnabled(e.target.checked)}
                className="mt-0.5 accent-blue-600"
              />
              <div>
                <div className="font-medium text-zinc-100">
                  Enable Optional Dedicated Project Page URL
                </div>
                <div className="text-zinc-400 mt-0.5">
                  Gives this HTML its own standalone shareable route:{' '}
                  <span className="font-mono text-blue-300">{previewCustomUrl}</span>
                </div>
              </div>
            </label>
          </div>

          <div className="flex justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="px-4 py-2 rounded-lg bg-[#161923] hairline text-xs font-medium text-zinc-300 flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
            <button
              type="button"
              onClick={() => {
                runLocalChecks();
                setStep(4);
              }}
              className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5"
            >
              Review &amp; Verify <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Step 4: Syntax & Malware Pre-flight + Publish */}
      {step === 4 && (
        <div className="max-w-2xl space-y-5 rounded-xl bg-[#0F1116] hairline p-6">
          <div className="flex items-center gap-2 text-zinc-100 font-[Outfit] text-lg font-semibold">
            <Sparkles className="w-5 h-5 text-blue-400" />
            Pre-Publication Check
          </div>

          <div className="space-y-2 text-xs">
            <div className="p-3 rounded-lg bg-[#090A0D] hairline flex items-center justify-between">
              <span className="text-zinc-400">Title</span>
              <span className="text-zinc-100 font-medium">{title || '(Untitled)'}</span>
            </div>
            <div className="p-3 rounded-lg bg-[#090A0D] hairline flex items-center justify-between">
              <span className="text-zinc-400">License</span>
              <span className="text-zinc-100 font-medium">{selectedLicenseObj?.label}</span>
            </div>
            <div className="p-3 rounded-lg bg-[#090A0D] hairline flex items-center justify-between">
              <span className="text-zinc-400">Code Size</span>
              <span className="text-zinc-100 font-mono tabular-nums">
                {validation.totalLines.toLocaleString()} lines ·{' '}
                {minifyStorage
                  ? `${storageStats.minifiedBytes.toLocaleString()} B (minified)`
                  : `${storageStats.originalBytes.toLocaleString()} B`}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-[#090A0D] hairline flex items-center justify-between">
              <span className="text-zinc-400">Visibility</span>
              <span className="text-zinc-100 capitalize">{visibility}</span>
            </div>
            {collaborators.length > 0 && (
              <div className="p-3 rounded-lg bg-[#090A0D] hairline flex items-center justify-between gap-4">
                <span className="text-zinc-400">Collaborators</span>
                <span className="text-zinc-100 text-right">
                  {collaborators.map((c) => `@${c.username}`).join(', ')}
                </span>
              </div>
            )}
          </div>

          {untouchedTemplate && (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
              Cannot publish the untouched starter template. Go back to Step 1 and customize the code or upload your own files.
            </div>
          )}

          {syntaxErrors.length > 0 && (
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-1.5">
              <div className="text-xs font-semibold text-rose-300 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" />
                Publication Blocked — Fix Syntax Errors:
              </div>
              {syntaxErrors.map((err, i) => (
                <div key={i} className="text-xs font-mono text-rose-200">
                  [{err.language.toUpperCase()} line {err.line}] {err.message}
                </div>
              ))}
            </div>
          )}

          {malwareReasons.length > 0 && (
            <div className="p-4 rounded-xl bg-rose-600/15 border border-rose-500/50 space-y-1.5">
              <div className="text-xs font-semibold text-rose-200 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-rose-400" />
                Security Block — Malware Pattern Detected (Account Flagged for Review)
              </div>
              {malwareReasons.map((r, i) => (
                <div key={i} className="text-xs text-rose-200">
                  • {r}
                </div>
              ))}
            </div>
          )}

          {serverError && syntaxErrors.length === 0 && malwareReasons.length === 0 && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              {serverError}
            </div>
          )}

          <div className="flex justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="px-4 py-2 rounded-lg bg-[#161923] hairline text-xs font-medium text-zinc-300"
            >
              Edit Code
            </button>
            <button
              type="button"
              disabled={submitting || untouchedTemplate || !title.trim() || !description.trim() || titleStatus === 'taken'}
              onClick={handlePublish}
              className="px-6 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white"
            >
              {submitting ? 'Publishing...' : editId ? 'Save Changes' : 'Publish Creation'}
            </button>
          </div>
        </div>
      )}

      {/* Learn More Modal for Blocking Downloads */}
      {learnMoreOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="trusted-learn-title"
            className="w-full max-w-md rounded-xl bg-[#0F1117] hairline shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 hairline-b flex items-center justify-between">
              <h2 id="trusted-learn-title" className="font-[Outfit] text-base font-semibold text-zinc-100">
                How to Unlock Download Blocking
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setLearnMoreOpen(false)}
                className="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.05]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs text-zinc-300 leading-relaxed">
              <p className="text-zinc-400">
                Blocking raw HTML downloads requires a <strong className="text-zinc-100">Trusted Account</strong>. Both conditions below must be completed:
              </p>
              <div className="space-y-2.5">
                <div className="p-3 rounded-lg bg-[#090A0D] hairline space-y-1">
                  <div className="font-semibold text-zinc-100">Condition 1: Email Verification</div>
                  <p className="text-zinc-400">
                    Log a request in Account Settings, then send an email from your signed-in address (<span className="font-mono text-zinc-200">{user.email}</span>) to{' '}
                    <span className="text-blue-400">simplstudios@protonmail.com</span> containing your <strong className="text-zinc-200">@username</strong>, <strong className="text-zinc-200">Account ID (#{user.id})</strong>, and signed-in email.
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-[#090A0D] hairline space-y-1">
                  <div className="font-semibold text-zinc-100">
                    Condition 2: {TRUSTED_POSITIVE_CREATIONS_REQUIRED}+ Positively Rated Creations
                  </div>
                  <p className="text-zinc-400">
                    Have at least {TRUSTED_POSITIVE_CREATIONS_REQUIRED} public creations with positive community feedback (average rating 3.5+ stars or likes).
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setLearnMoreOpen(false);
                    onNavigate({ page: 'settings' });
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#161923] hairline text-xs font-medium text-zinc-200 hover:text-white"
                >
                  Open Account Settings
                </button>
                <button
                  type="button"
                  onClick={() => setLearnMoreOpen(false)}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-xs font-semibold text-white"
                >
                  Got it
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
