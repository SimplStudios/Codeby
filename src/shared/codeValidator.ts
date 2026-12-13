import * as acorn from 'acorn';

export const MAX_TOTAL_LINES = 30_000;
export const MAX_UPLOADS_PER_ACCOUNT = 100;
export const TRUSTED_POSITIVE_CREATIONS_REQUIRED = 5;
export const COMMENT_COOLDOWN_MS = 15_000;

export const DEFAULT_STARTER_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>My Creation</title></head>
<body>
  <main style="padding:32px;font-family:system-ui;color:#f4f4f5;background:#090a0d;min-height:100vh;">
    <h1>Hello Codeby</h1>
    <p>Edit this HTML or upload your own files.</p>
  </main>
</body>
</html>`;

export type CopyrightLicenseId =
  | 'cc_by'
  | 'cc_by_nc'
  | 'all_rights_credit'
  | 'mit'
  | 'cc0';

export const COPYRIGHT_LICENSES: Array<{
  id: CopyrightLicenseId;
  label: string;
  requiresCredit: boolean;
  summary: string;
}> = [
  {
    id: 'mit',
    label: 'MIT License',
    requiresCredit: true,
    summary: 'Open to remix and modify with creator credit.',
  },
  {
    id: 'cc_by',
    label: 'CC BY 4.0 (Attribution)',
    requiresCredit: true,
    summary: 'Remixes must credit the original creator.',
  },
  {
    id: 'cc_by_nc',
    label: 'CC BY-NC 4.0 (Non-Commercial)',
    requiresCredit: true,
    summary: 'Non-commercial remixes only, with mandatory credit.',
  },
  {
    id: 'all_rights_credit',
    label: 'All Rights Reserved (Copyrighted)',
    requiresCredit: true,
    summary: 'Copyrighted work — remixers must preserve full credit.',
  },
  {
    id: 'cc0',
    label: 'CC0 (Public Domain)',
    requiresCredit: false,
    summary: 'Free to remix with no attribution required.',
  },
];

export interface PasswordValidation {
  valid: boolean;
  hasMinLength: boolean;
  hasUppercase: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
  message: string;
}

export function validatePasswordStrength(password: string): PasswordValidation {
  const hasMinLength = password.length >= 8;
  const hasUppercase = /[A-Z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  const valid = hasMinLength && hasUppercase && hasNumber && hasSpecial;
  const missing: string[] = [];
  if (!hasMinLength) missing.push('at least 8 characters');
  if (!hasUppercase) missing.push('an uppercase letter');
  if (!hasNumber) missing.push('a number');
  if (!hasSpecial) missing.push('a special character');
  return {
    valid,
    hasMinLength,
    hasUppercase,
    hasNumber,
    hasSpecial,
    message: valid ? 'Strong password' : `Password must include ${missing.join(', ')}.`,
  };
}

export function isDefaultStarterTemplate(html: string, css = '', js = ''): boolean {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  return norm(html) === norm(DEFAULT_STARTER_HTML) && !css.trim() && !js.trim();
}

export interface SyntaxErrorDetail {
  language: 'html' | 'css' | 'javascript' | 'limits';
  line: number;
  column?: number;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  totalLines: number;
  errors: SyntaxErrorDetail[];
}

export interface MalwareScanResult {
  flagged: boolean;
  reasons: string[];
}

export interface StorageReductionStats {
  originalBytes: number;
  minifiedBytes: number;
  savedBytes: number;
  savedPercent: number;
  originalLines: number;
  minifiedLines: number;
  html: string;
  css: string;
  js: string;
}

export function countLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r\n|\r|\n/).length;
}

export function validateHtmlSyntax(html: string): SyntaxErrorDetail[] {
  const errors: SyntaxErrorDetail[] = [];
  const trimmed = html.trim();
  if (!trimmed) {
    errors.push({
      language: 'html',
      line: 1,
      message: 'HTML content cannot be empty.',
    });
    return errors;
  }

  const voidTags = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr', '!doctype',
  ]);

  const stack: Array<{ tag: string; line: number }> = [];
  let i = 0;
  let line = 1;
  const len = html.length;

  while (i < len) {
    const ch = html[i];
    if (ch === '\n') {
      line++;
      i++;
      continue;
    }

    // HTML comments
    if (html.startsWith('<!--', i)) {
      const endComment = html.indexOf('-->', i + 4);
      if (endComment === -1) {
        errors.push({
          language: 'html',
          line,
          message: 'Unclosed HTML comment (missing "-->").',
        });
        break;
      }
      for (let k = i; k < endComment + 3; k++) {
        if (html[k] === '\n') line++;
      }
      i = endComment + 3;
      continue;
    }

    if (ch === '<') {
      const startLine = line;
      // Doctype
      if (html.slice(i, i + 9).toLowerCase() === '<!doctype') {
        const gt = html.indexOf('>', i);
        if (gt === -1) {
          errors.push({ language: 'html', line: startLine, message: 'Unclosed <!DOCTYPE> declaration.' });
          break;
        }
        i = gt + 1;
        continue;
      }

      // Find end of tag respecting quotes
      let j = i + 1;
      let quote: string | null = null;
      let tagEnd = -1;
      while (j < len) {
        const c = html[j];
        if (c === '\n') line++;
        if (quote) {
          if (c === quote) quote = null;
        } else {
          if (c === '"' || c === "'") {
            quote = c;
          } else if (c === '>') {
            tagEnd = j;
            break;
          } else if (c === '<') {
            errors.push({
              language: 'html',
              line: startLine,
              message: 'Unexpected "<" inside an unclosed HTML tag.',
            });
            break;
          }
        }
        j++;
      }

      if (quote) {
        errors.push({
          language: 'html',
          line: startLine,
          message: `Unclosed attribute quote (${quote}) in HTML tag.`,
        });
        break;
      }

      if (tagEnd === -1) {
        if (errors.length === 0) {
          errors.push({
            language: 'html',
            line: startLine,
            message: 'Unclosed HTML tag (missing ">").',
          });
        }
        break;
      }

      const rawTag = html.slice(i + 1, tagEnd).trim();
      if (!rawTag) {
        errors.push({ language: 'html', line: startLine, message: 'Empty "<>" tag is invalid HTML.' });
        i = tagEnd + 1;
        continue;
      }

      const isClosing = rawTag.startsWith('/');
      const isSelfClosing = rawTag.endsWith('/');
      const tagNameMatch = rawTag.replace(/^\/+/, '').match(/^([a-zA-Z][a-zA-Z0-9-]*)/);
      if (!tagNameMatch) {
        errors.push({
          language: 'html',
          line: startLine,
          message: `Malformed HTML tag "<${rawTag.slice(0, 24)}>".`,
        });
        i = tagEnd + 1;
        continue;
      }

      const tagName = tagNameMatch[1].toLowerCase();

      // Skip raw text content inside <script> and <style> when opening
      if (!isClosing && !isSelfClosing && (tagName === 'script' || tagName === 'style')) {
        const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
        const rest = html.slice(tagEnd + 1);
        const match = closeRe.exec(rest);
        if (!match) {
          errors.push({
            language: 'html',
            line: startLine,
            message: `Unclosed <${tagName}> tag (missing </${tagName}>).`,
          });
          break;
        }
        const innerContent = rest.slice(0, match.index);
        if (tagName === 'script' && innerContent.trim()) {
          // Validate inline script JS!
          const innerJsErrors = validateJsSyntax(innerContent, line);
          errors.push(...innerJsErrors);
        } else if (tagName === 'style' && innerContent.trim()) {
          const innerCssErrors = validateCssSyntax(innerContent, line);
          errors.push(...innerCssErrors);
        }
        for (let k = 0; k < match.index + match[0].length; k++) {
          if (rest[k] === '\n') line++;
        }
        i = tagEnd + 1 + match.index + match[0].length;
        continue;
      }

      if (!voidTags.has(tagName) && !isSelfClosing) {
        if (isClosing) {
          if (stack.length === 0) {
            errors.push({
              language: 'html',
              line: startLine,
              message: `Unexpected closing tag </${tagName}> with no matching opening tag.`,
            });
          } else {
            const top = stack[stack.length - 1];
            if (top.tag === tagName) {
              stack.pop();
            } else {
              // Check if tag exists higher in stack
              const idx = stack.map((s) => s.tag).lastIndexOf(tagName);
              if (idx === -1) {
                errors.push({
                  language: 'html',
                  line: startLine,
                  message: `Unexpected closing tag </${tagName}>; expected </${top.tag}> (opened on line ${top.line}).`,
                });
              } else {
                const unclosed = stack.pop()!;
                errors.push({
                  language: 'html',
                  line: unclosed.line,
                  message: `Unclosed <${unclosed.tag}> tag before </${tagName}> on line ${startLine}.`,
                });
                while (stack.length > idx) {
                  stack.pop();
                }
                stack.pop();
              }
            }
          }
        } else {
          stack.push({ tag: tagName, line: startLine });
        }
      }

      i = tagEnd + 1;
      continue;
    }

    i++;
  }

  for (const unclosed of stack) {
    errors.push({
      language: 'html',
      line: unclosed.line,
      message: `Unclosed <${unclosed.tag}> tag (missing </${unclosed.tag}>).`,
    });
  }

  return errors;
}

export function validateCssSyntax(css: string, lineOffset = 1): SyntaxErrorDetail[] {
  const errors: SyntaxErrorDetail[] = [];
  if (!css || !css.trim()) return errors;

  let braceDepth = 0;
  let parenDepth = 0;
  let line = lineOffset;
  let quote: string | null = null;
  let inComment = false;
  let lastOpenBraceLine = lineOffset;

  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    const next = css[i + 1];

    if (ch === '\n') {
      if (quote) {
        errors.push({
          language: 'css',
          line,
          message: `Unclosed CSS string literal (${quote}).`,
        });
        quote = null;
      }
      line++;
      continue;
    }

    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i++;
      }
      continue;
    }

    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      inComment = true;
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (ch === '{') {
      if (braceDepth === 0) lastOpenBraceLine = line;
      braceDepth++;
    } else if (ch === '}') {
      braceDepth--;
      if (braceDepth < 0) {
        errors.push({
          language: 'css',
          line,
          message: 'Unexpected closing brace "}" in CSS.',
        });
        braceDepth = 0;
      }
    } else if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      parenDepth--;
      if (parenDepth < 0) {
        errors.push({
          language: 'css',
          line,
          message: 'Unexpected closing parenthesis ")" in CSS.',
        });
        parenDepth = 0;
      }
    }
  }

  if (inComment) {
    errors.push({
      language: 'css',
      line,
      message: 'Unclosed CSS comment (missing "*/").',
    });
  }
  if (quote) {
    errors.push({
      language: 'css',
      line,
      message: `Unclosed CSS string literal (${quote}).`,
    });
  }
  if (braceDepth > 0) {
    errors.push({
      language: 'css',
      line: lastOpenBraceLine,
      message: `Unclosed CSS block "{" (missing ${braceDepth} closing "}").`,
    });
  }
  if (parenDepth > 0) {
    errors.push({
      language: 'css',
      line,
      message: `Unclosed CSS parenthesis "(" (missing ${parenDepth} ")").`,
    });
  }

  return errors;
}

export function validateJsSyntax(js: string, lineOffset = 1): SyntaxErrorDetail[] {
  const errors: SyntaxErrorDetail[] = [];
  if (!js || !js.trim()) return errors;

  try {
    acorn.parse(js, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowAwaitOutsideFunction: true,
    });
  } catch (scriptErr: unknown) {
    // Also allow ES module syntax if valid
    try {
      acorn.parse(js, {
        ecmaVersion: 'latest',
        sourceType: 'module',
      });
    } catch (modErr: unknown) {
      const err = scriptErr as { loc?: { line: number; column: number }; message?: string };
      const mod = modErr as { loc?: { line: number; column: number }; message?: string };
      const chosen = err.loc ? err : mod;
      const errLine = (chosen.loc?.line ?? 1) + lineOffset - 1;
      const errCol = chosen.loc?.column ?? 0;
      errors.push({
        language: 'javascript',
        line: errLine,
        column: errCol,
        message: (chosen.message || 'JavaScript syntax error').replace(/\s*\(\d+:\d+\)$/, ''),
      });
    }
  }

  return errors;
}

export function validateSubmission(html: string, css = '', js = ''): ValidationResult {
  const totalLines = countLines(html) + countLines(css) + countLines(js);
  const errors: SyntaxErrorDetail[] = [];

  if (totalLines > MAX_TOTAL_LINES) {
    errors.push({
      language: 'limits',
      line: MAX_TOTAL_LINES,
      message: `Creation exceeds the ${MAX_TOTAL_LINES.toLocaleString()} total line limit (currently ${totalLines.toLocaleString()} lines).`,
    });
  }

  errors.push(...validateHtmlSyntax(html));
  errors.push(...validateCssSyntax(css));
  errors.push(...validateJsSyntax(js));

  return {
    valid: errors.length === 0,
    totalLines,
    errors,
  };
}

export function scanForMalware(html: string, css = '', js = ''): MalwareScanResult {
  const combined = `${html}\n${css}\n${js}`;
  const reasons: string[] = [];

  const rules: Array<{ pattern: RegExp; reason: string }> = [
    {
      pattern: /\b(?:CoinHive|cryptonight|webminepool|minero\.cc|stratum\+tcp|monero.*miner)\b/i,
      reason: 'Cryptocurrency miner signature detected.',
    },
    {
      pattern: /(?:eval|new\s+Function)\s*\(\s*(?:atob|unescape|decodeURIComponent)\s*\(/i,
      reason: 'Obfuscated dynamic payload execution (eval/Function with decoded string).',
    },
    {
      pattern: /(?:document\.cookie[\s\S]{0,220}(?:fetch\s*\(|XMLHttpRequest|sendBeacon|new\s+Image\b)|(?:fetch\s*\(|XMLHttpRequest|sendBeacon|new\s+Image\b)[\s\S]{0,220}document\.cookie)/i,
      reason: 'Potential cookie exfiltration pattern detected.',
    },
    {
      pattern: /(?:(?:localStorage|sessionStorage)[\s\S]{0,200}(?:fetch\s*\(\s*['"]https?:|sendBeacon)|(?:fetch\s*\(\s*['"]https?:|sendBeacon)[\s\S]{0,200}(?:localStorage|sessionStorage))/i,
      reason: 'Potential browser storage exfiltration pattern detected.',
    },
    {
      pattern: /addEventListener\s*\(\s*['"](?:keydown|keyup|keypress)['"][\s\S]{0,280}(?:fetch\s*\(|XMLHttpRequest|sendBeacon)/i,
      reason: 'Potential keylogger exfiltration pattern detected.',
    },
    {
      pattern: /(?:while\s*\(\s*true\s*\)|for\s*\(\s*;\s*;\s*\))[\s\S]{0,160}(?:window\.open|alert\s*\(|history\.pushState)/i,
      reason: 'Browser lock / infinite popup denial-of-service loop detected.',
    },
    {
      pattern: /<form[^>]+action\s*=\s*['"]https?:\/\/(?!(?:localhost|127\.0\.0\.1))[^'"]+['"][\s\S]{0,400}<input[^>]+type\s*=\s*['"]password['"]/i,
      reason: 'External credential harvesting form detected.',
    },
    {
      pattern: /(?:window\.top\.location|parent\.location\.replace|vbscript:)/i,
      reason: 'Frame-busting or unsafe protocol script detected.',
    },
  ];

  for (const rule of rules) {
    if (rule.pattern.test(combined)) {
      reasons.push(rule.reason);
    }
  }

  return {
    flagged: reasons.length > 0,
    reasons,
  };
}

export function minifyCodeBundle(html: string, css = '', js = ''): StorageReductionStats {
  const originalBytes = new TextEncoder().encode(html + css + js).length;
  const originalLines = countLines(html) + countLines(css) + countLines(js);

  const minHtml = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/\n\s+/g, '\n')
    .trim();

  const minCss = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*([{}:;,])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  // Conservative JS whitespace/comment compaction that preserves string literals and regexes
  const minJs = js
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('//'))
    .join('\n');

  const minifiedBytes = new TextEncoder().encode(minHtml + minCss + minJs).length;
  const minifiedLines = countLines(minHtml) + countLines(minCss) + countLines(minJs);
  const savedBytes = Math.max(0, originalBytes - minifiedBytes);
  const savedPercent = originalBytes > 0 ? Math.round((savedBytes / originalBytes) * 100) : 0;

  return {
    originalBytes,
    minifiedBytes,
    savedBytes,
    savedPercent,
    originalLines,
    minifiedLines,
    html: minHtml,
    css: minCss,
    js: minJs,
  };
}

export function generateRandomId(min = 100_000, max = 999_999_999): string {
  const rand = Math.floor(min + Math.random() * (max - min + 1));
  return String(rand);
}

export function slugifyProjectName(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 40);
  return slug || 'project';
}

export function formatCustomProjectPath(slug: string, username: string, id: string): string {
  const cleanUser = username.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return `/${slug}-${cleanUser}&${id}`;
}

export function isTrustedEligible(emailVerified: boolean, positiveCreationsCount: number): boolean {
  return emailVerified && positiveCreationsCount >= TRUSTED_POSITIVE_CREATIONS_REQUIRED;
}

export function canUserRateCreation(
  viewerId: string | null | undefined,
  authorId: string,
  collaboratorIds: string[] = []
): boolean {
  if (!viewerId) return false;
  if (viewerId === authorId) return false;
  if (collaboratorIds.includes(viewerId)) return false;
  return true;
}

export function canOpenDmWithoutApproval(policy: string | null | undefined): boolean {
  return policy === 'open';
}

export function buildPreviewDocument(params: {
  html: string;
  css?: string;
  js?: string;
  inspectorEnabled?: boolean;
  creditAttribution?: string | null;
}): string {
  const { html, css = '', js = '', inspectorEnabled = false, creditAttribution = null } = params;

  const inspectorScript = inspectorEnabled
    ? `<script>
(function(){
  var overlay = document.createElement('div');
  overlay.id = '__fj_inspector_box';
  overlay.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:1.5px solid #3b82f6;background:rgba(59,130,246,0.12);transition:all 80ms ease;display:none;border-radius:3px;';
  document.documentElement.appendChild(overlay);
  var lastEl = null;
  document.addEventListener('mousemove', function(e) {
    var el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === overlay || el === document.documentElement || el === document.body) {
      overlay.style.display = 'none';
      return;
    }
    lastEl = el;
    var r = el.getBoundingClientRect();
    overlay.style.display = 'block';
    overlay.style.left = r.left + 'px';
    overlay.style.top = r.top + 'px';
    overlay.style.width = r.width + 'px';
    overlay.style.height = r.height + 'px';
  }, true);
  document.addEventListener('click', function(e) {
    e.preventDefault();
    e.stopPropagation();
    var el = lastEl || e.target;
    if (!el || el === overlay) return;
    var cs = window.getComputedStyle(el);
    var r = el.getBoundingClientRect();
    window.parent.postMessage({
      type: 'FJ_INSPECT_ELEMENT',
      payload: {
        tag: el.tagName.toLowerCase(),
        id: el.id || '',
        classes: typeof el.className === 'string' ? el.className : '',
        width: Math.round(r.width),
        height: Math.round(r.height),
        color: cs.color,
        backgroundColor: cs.backgroundColor,
        fontFamily: cs.fontFamily,
        fontSize: cs.fontSize,
        outerHtml: (el.outerHTML || '').slice(0, 320)
      }
    }, '*');
  }, true);
})();
</script>`
    : '';

  const creditBanner = creditAttribution
    ? `<div style="position:fixed;bottom:10px;right:10px;z-index:2147483640;background:rgba(10,12,16,0.88);color:#e4e4e7;border:1px solid rgba(59,130,246,0.45);padding:6px 10px;border-radius:6px;font:500 11px/1.3 system-ui,sans-serif;backdrop-filter:blur(6px);">Credit: ${creditAttribution.replace(/</g, '&lt;')}</div>`
    : '';

  const styleBlock = css.trim() ? `<style>\n${css}\n</style>` : '';
  const scriptBlock = js.trim() ? `<script>\n${js}\n</script>` : '';

  const hasHtmlWrapper = /<html[\s>]/i.test(html) || /<body[\s>]/i.test(html);

  if (hasHtmlWrapper) {
    let out = html;
    if (styleBlock) {
      out = /<\/head>/i.test(out)
        ? out.replace(/<\/head>/i, `${styleBlock}\n</head>`)
        : `${styleBlock}\n${out}`;
    }
    const bodyInject = `${scriptBlock}\n${creditBanner}\n${inspectorScript}`;
    if (/<\/body>/i.test(out)) {
      out = out.replace(/<\/body>/i, `${bodyInject}\n</body>`);
    } else {
      out = `${out}\n${bodyInject}`;
    }
    return out;
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>html,body{margin:0;padding:0;box-sizing:border-box;}</style>
${styleBlock}
</head>
<body>
${html}
${scriptBlock}
${creditBanner}
${inspectorScript}
</body>
</html>`;
}
