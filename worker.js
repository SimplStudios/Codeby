/**
 * Codeby by SimplStudios — Standalone Cloudflare Worker Backend (Turso HTTP API)
 * Worker URL: https://codeby.simplstudios.workers.dev
 * Frontend URL: https://codeby.pages.dev
 *
 * Paste this file directly into your Cloudflare Worker (ES Module format).
 * Required Cloudflare Worker -> Settings -> Variables and Secrets:
 *   - TURSO_AUTH_TOKEN    (Type: Secret — paste your Turso read-write auth token)
 *   - ADMIN_PASSWORD      (Type: Secret — admin login password for simplstudios@protonmail.com;
 *                          if left unset while password_hash is empty, first login claims it)
 *   - TURSO_DATABASE_URL  (Optional Variable — defaults to the SimplStudios Turso URL below)
 *   - ALLOWED_ORIGIN      (Optional Variable — comma-separated frontend origins,
 *                          defaults to "https://codeby.pages.dev")
 */

const WORKER_DEFAULTS = {
  TURSO_DATABASE_URL: 'libsql://function-junction-simplstudios.aws-us-east-2.turso.io',
  TURSO_AUTH_TOKEN: 'PASTE_TOKEN_HERE',
  ADMIN_PASSWORD: 'PASTE_ADMIN_PASSWORD_HERE',
  ALLOWED_ORIGIN: 'https://codeby.pages.dev',
};

function resolveTursoAuthToken(env) {
  const raw = String(env?.TURSO_AUTH_TOKEN || WORKER_DEFAULTS.TURSO_AUTH_TOKEN || '')
    .trim()
    .replace(/\.+$/, '');
  return !raw || raw === 'PASTE_TOKEN_HERE' ? '' : raw;
}

function resolveAdminPassword(env) {
  const raw = String(env?.ADMIN_PASSWORD || WORKER_DEFAULTS.ADMIN_PASSWORD || '').trim();
  return !raw || raw === 'PASTE_ADMIN_PASSWORD_HERE' ? '' : raw;
}

const COOKIE_NAME = 'fj_session';
const MAX_TOTAL_LINES = 30000;
const MAX_UPLOADS_PER_ACCOUNT = 100;
const TRUSTED_POSITIVE_CREATIONS_REQUIRED = 5;
const COMMENT_COOLDOWN_MS = 15000;
const PBKDF2_ITERATIONS = 100000;

const DEFAULT_STARTER_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>My Creation</title></head>
<body>
  <main style="padding:32px;font-family:system-ui;color:#f4f4f5;background:#090a0d;min-height:100vh;">
    <h1>Hello Codeby</h1>
    <p>Edit this HTML or upload your own files.</p>
  </main>
</body>
</html>`;

const COPYRIGHT_LICENSES = [
  { id: 'mit', label: 'MIT License', requiresCredit: true },
  { id: 'cc_by', label: 'CC BY 4.0 (Attribution)', requiresCredit: true },
  { id: 'cc_by_nc', label: 'CC BY-NC 4.0 (Non-Commercial)', requiresCredit: true },
  { id: 'all_rights_credit', label: 'All Rights Reserved (Copyrighted)', requiresCredit: true },
  { id: 'cc0', label: 'CC0 (Public Domain)', requiresCredit: false },
];

const isolateCache = new Map();
let schemaInitPromise = null;

function cacheGet(key) {
  const entry = isolateCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    isolateCache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSet(key, value, ttlMs = 15000) {
  if (isolateCache.size > 400) {
    const first = isolateCache.keys().next().value;
    if (first) isolateCache.delete(first);
  }
  isolateCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function cacheInvalidatePrefix(prefix) {
  for (const key of isolateCache.keys()) {
    if (key.startsWith(prefix)) isolateCache.delete(key);
  }
}

export function normalizeTursoHttpUrl(rawUrl) {
  const cleaned = String(rawUrl || WORKER_DEFAULTS.TURSO_DATABASE_URL).trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('libsql://')) {
    return `https://${cleaned.slice('libsql://'.length)}/v2/pipeline`;
  }
  if (cleaned.startsWith('https://') || cleaned.startsWith('http://')) {
    return cleaned.endsWith('/v2/pipeline') ? cleaned : `${cleaned}/v2/pipeline`;
  }
  return `https://${cleaned}/v2/pipeline`;
}

function encodeTursoArg(val) {
  if (val === null || val === undefined) return { type: 'null' };
  if (typeof val === 'boolean') return { type: 'integer', value: val ? '1' : '0' };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { type: 'null' };
    return Number.isInteger(val)
      ? { type: 'integer', value: String(val) }
      : { type: 'float', value: val };
  }
  return { type: 'text', value: String(val) };
}

function decodeTursoCell(cell) {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer') return Number(cell.value);
  if (cell.type === 'float') return Number(cell.value);
  return cell.value ?? null;
}

function createTursoClient(env) {
  const dbUrl = normalizeTursoHttpUrl(env?.TURSO_DATABASE_URL || WORKER_DEFAULTS.TURSO_DATABASE_URL);
  const authToken = resolveTursoAuthToken(env);

  if (!dbUrl || !authToken) {
    const err = new Error('TURSO_AUTH_TOKEN secret is not configured in Cloudflare Worker settings.');
    err.status = 503;
    throw err;
  }

  async function execute(stmtOrSql, maybeArgs) {
    const stmt =
      typeof stmtOrSql === 'string'
        ? { sql: stmtOrSql, args: Array.isArray(maybeArgs) ? maybeArgs : [] }
        : { sql: stmtOrSql.sql, args: stmtOrSql.args || [] };

    const res = await fetch(dbUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            type: 'execute',
            stmt: {
              sql: stmt.sql,
              args: stmt.args.map(encodeTursoArg),
            },
          },
          { type: 'close' },
        ],
      }),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Turso HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }

    const payload = await res.json();
    const first = payload?.results?.[0];
    if (!first) throw new Error('Malformed Turso pipeline response.');
    if (first.type === 'error') {
      throw new Error(first.error?.message || 'Turso SQL error');
    }

    const result = first.response?.result;
    const cols = (result?.cols || []).map((c) => c.name);
    const rows = (result?.rows || []).map((rowCells) => {
      const obj = {};
      for (let i = 0; i < cols.length; i++) {
        obj[cols[i]] = decodeTursoCell(rowCells[i]);
      }
      return obj;
    });

    return {
      rows,
      rowsAffected: Number(result?.affected_row_count || 0),
    };
  }

  return { execute };
}

function bytesToHex(bytes) {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function hexToBytes(hex) {
  const clean = String(hex || '');
  if (clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqualBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function constantTimeEqualStrings(a, b) {
  const enc = new TextEncoder();
  return constantTimeEqualBytes(enc.encode(String(a)), enc.encode(String(b)));
}

export async function hashPasswordWeb(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPasswordWeb(password, storedHash) {
  if (!storedHash || !storedHash.startsWith('pbkdf2$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 1000000) return false;
  const salt = hexToBytes(parts[2]);
  const expected = hexToBytes(parts[3]);
  if (salt.length === 0 || expected.length === 0) return false;

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    expected.length * 8
  );
  return constantTimeEqualBytes(new Uint8Array(bits), expected);
}

function randomHex(byteCount = 32) {
  const buf = new Uint8Array(byteCount);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

function generateRandomId(min = 100000, max = 999999999) {
  const range = max - min + 1;
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(min + (arr[0] % range));
}

function validatePasswordStrength(password) {
  const hasMinLength = password.length >= 8;
  const hasUppercase = /[A-Z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  const valid = hasMinLength && hasUppercase && hasNumber && hasSpecial;
  const missing = [];
  if (!hasMinLength) missing.push('at least 8 characters');
  if (!hasUppercase) missing.push('an uppercase letter');
  if (!hasNumber) missing.push('a number');
  if (!hasSpecial) missing.push('a special character');
  return {
    valid,
    message: valid ? 'Strong password' : `Password must include ${missing.join(', ')}.`,
  };
}

function countLines(text) {
  if (!text) return 0;
  return text.split(/\r\n|\r|\n/).length;
}

function slugifyProjectName(name) {
  const slug = String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 40);
  return slug || 'project';
}

function isDefaultStarterTemplate(html, css = '', js = '') {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  return norm(html) === norm(DEFAULT_STARTER_HTML) && !String(css || '').trim() && !String(js || '').trim();
}

function utf8ByteLength(str) {
  return new TextEncoder().encode(str).length;
}

function minifyCodeBundle(html, css = '', js = '') {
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
  const minJs = js
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('//'))
    .join('\n');
  return { html: minHtml, css: minCss, js: minJs };
}

export function validateCssSyntax(css, lineOffset = 1) {
  const errors = [];
  if (!css || !css.trim()) return errors;
  let braceDepth = 0;
  let parenDepth = 0;
  let line = lineOffset;
  let quote = null;
  let inComment = false;
  let lastOpenBraceLine = lineOffset;

  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    const next = css[i + 1];
    if (ch === '\n') {
      if (quote) {
        errors.push({ language: 'css', line, message: `Unclosed CSS string literal (${quote}).` });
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
      if (ch === quote) quote = null;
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
        errors.push({ language: 'css', line, message: 'Unexpected closing brace "}" in CSS.' });
        braceDepth = 0;
      }
    } else if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      parenDepth--;
      if (parenDepth < 0) {
        errors.push({ language: 'css', line, message: 'Unexpected closing parenthesis ")" in CSS.' });
        parenDepth = 0;
      }
    }
  }

  if (inComment) errors.push({ language: 'css', line, message: 'Unclosed CSS comment (missing "*/").' });
  if (quote) errors.push({ language: 'css', line, message: `Unclosed CSS string literal (${quote}).` });
  if (braceDepth > 0) {
    errors.push({ language: 'css', line: lastOpenBraceLine, message: `Unclosed CSS block "{" (missing ${braceDepth} closing "}").` });
  }
  if (parenDepth > 0) {
    errors.push({ language: 'css', line, message: `Unclosed CSS parenthesis "(" (missing ${parenDepth} ")").` });
  }
  return errors;
}

// Zero-dependency JavaScript structural lexer (safe in Cloudflare Workers where eval/Function is disallowed)
export function validateJsSyntaxNoEval(js, lineOffset = 1) {
  const errors = [];
  if (!js || !js.trim()) return errors;

  const stack = [];
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const closers = { ')': '(', ']': '[', '}': '{' };
  let line = lineOffset;
  let quote = null;
  let quoteStartLine = lineOffset;
  let inLineComment = false;
  let inBlockComment = false;
  let commentStartLine = lineOffset;
  let inRegex = false;
  let inRegexClass = false;
  let canStartRegex = true;
  const templateBraceDepths = [];

  for (let i = 0; i < js.length; i++) {
    const ch = js[i];
    const next = js[i + 1];

    if (ch === '\n') {
      if (quote === "'" || quote === '"') {
        errors.push({ language: 'javascript', line: quoteStartLine, message: `Unterminated string literal (${quote}).` });
        quote = null;
      }
      if (inRegex) {
        errors.push({ language: 'javascript', line, message: 'Unterminated regular expression literal.' });
        inRegex = false;
        inRegexClass = false;
      }
      inLineComment = false;
      line++;
      continue;
    }

    if (inLineComment) continue;

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (inRegex) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '[') {
        inRegexClass = true;
      } else if (ch === ']' && inRegexClass) {
        inRegexClass = false;
      } else if (ch === '/' && !inRegexClass) {
        inRegex = false;
        canStartRegex = false;
      }
      continue;
    }

    if (quote) {
      if (ch === '\\') {
        if (next === '\n') line++;
        i++;
        continue;
      }
      if (quote === '`' && ch === '$' && next === '{') {
        templateBraceDepths.push(stack.length);
        stack.push({ ch: '${', line });
        quote = null;
        canStartRegex = true;
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
        canStartRegex = false;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      commentStartLine = line;
      i++;
      continue;
    }
    if (ch === '/' && canStartRegex) {
      inRegex = true;
      inRegexClass = false;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      quoteStartLine = line;
      continue;
    }

    if (pairs[ch]) {
      stack.push({ ch, line });
      canStartRegex = true;
      continue;
    }

    if (closers[ch]) {
      if (stack.length === 0) {
        errors.push({ language: 'javascript', line, message: `Unexpected token "${ch}".` });
        return errors;
      }
      const top = stack[stack.length - 1];
      if (ch === '}' && top.ch === '${') {
        stack.pop();
        templateBraceDepths.pop();
        quote = '`';
        quoteStartLine = line;
        continue;
      }
      if (top.ch !== closers[ch]) {
        errors.push({
          language: 'javascript',
          line,
          message: `Mismatched "${ch}" (expected closing for "${top.ch}" opened on line ${top.line}).`,
        });
        return errors;
      }
      stack.pop();
      canStartRegex = ch === ')' ? true : false;
      continue;
    }

    if (!/\s/.test(ch)) {
      if ('=([{,;?:!&|+-*%^~<>'.includes(ch)) {
        canStartRegex = true;
      } else {
        canStartRegex = false;
      }
    }
  }

  if (inBlockComment) {
    errors.push({ language: 'javascript', line: commentStartLine, message: 'Unterminated block comment (missing "*/").' });
  }
  if (quote) {
    errors.push({ language: 'javascript', line: quoteStartLine, message: `Unterminated ${quote === '`' ? 'template' : 'string'} literal.` });
  }
  if (inRegex) {
    errors.push({ language: 'javascript', line, message: 'Unterminated regular expression literal.' });
  }
  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    errors.push({
      language: 'javascript',
      line: unclosed.line,
      message: `Unclosed "${unclosed.ch}" in JavaScript.`,
    });
  }
  return errors;
}

export function validateHtmlSyntax(html) {
  const errors = [];
  if (!html || !html.trim()) {
    errors.push({ language: 'html', line: 1, message: 'HTML content cannot be empty.' });
    return errors;
  }

  const voidTags = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr', '!doctype',
  ]);
  const stack = [];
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
    if (html.startsWith('<!--', i)) {
      const endComment = html.indexOf('-->', i + 4);
      if (endComment === -1) {
        errors.push({ language: 'html', line, message: 'Unclosed HTML comment (missing "-->").' });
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
      if (html.slice(i, i + 9).toLowerCase() === '<!doctype') {
        const gt = html.indexOf('>', i);
        if (gt === -1) {
          errors.push({ language: 'html', line: startLine, message: 'Unclosed <!DOCTYPE> declaration.' });
          break;
        }
        i = gt + 1;
        continue;
      }

      let j = i + 1;
      let quote = null;
      let tagEnd = -1;
      while (j < len) {
        const c = html[j];
        if (c === '\n') line++;
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === '>') {
          tagEnd = j;
          break;
        } else if (c === '<') {
          errors.push({ language: 'html', line: startLine, message: 'Unexpected "<" inside an unclosed HTML tag.' });
          break;
        }
        j++;
      }

      if (quote) {
        errors.push({ language: 'html', line: startLine, message: `Unclosed attribute quote (${quote}) in HTML tag.` });
        break;
      }
      if (tagEnd === -1) {
        if (errors.length === 0) {
          errors.push({ language: 'html', line: startLine, message: 'Unclosed HTML tag (missing ">").' });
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
        errors.push({ language: 'html', line: startLine, message: `Malformed HTML tag "<${rawTag.slice(0, 24)}>".` });
        i = tagEnd + 1;
        continue;
      }

      const tagName = tagNameMatch[1].toLowerCase();
      if (!isClosing && !isSelfClosing && (tagName === 'script' || tagName === 'style')) {
        const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
        const rest = html.slice(tagEnd + 1);
        const match = closeRe.exec(rest);
        if (!match) {
          errors.push({ language: 'html', line: startLine, message: `Unclosed <${tagName}> tag (missing </${tagName}>).` });
          break;
        }
        const inner = rest.slice(0, match.index);
        if (tagName === 'script' && inner.trim()) errors.push(...validateJsSyntaxNoEval(inner, line));
        if (tagName === 'style' && inner.trim()) errors.push(...validateCssSyntax(inner, line));
        for (let k = 0; k < match.index + match[0].length; k++) {
          if (rest[k] === '\n') line++;
        }
        i = tagEnd + 1 + match.index + match[0].length;
        continue;
      }

      if (!voidTags.has(tagName) && !isSelfClosing) {
        if (isClosing) {
          if (stack.length === 0) {
            errors.push({ language: 'html', line: startLine, message: `Unexpected closing tag </${tagName}> with no matching opening tag.` });
          } else {
            const top = stack[stack.length - 1];
            if (top.tag === tagName) {
              stack.pop();
            } else {
              const idx = stack.map((s) => s.tag).lastIndexOf(tagName);
              if (idx === -1) {
                errors.push({
                  language: 'html',
                  line: startLine,
                  message: `Unexpected closing tag </${tagName}>; expected </${top.tag}> (opened on line ${top.line}).`,
                });
              } else {
                const unclosed = stack.pop();
                errors.push({
                  language: 'html',
                  line: unclosed.line,
                  message: `Unclosed <${unclosed.tag}> tag before </${tagName}> on line ${startLine}.`,
                });
                while (stack.length > idx) stack.pop();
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
    errors.push({ language: 'html', line: unclosed.line, message: `Unclosed <${unclosed.tag}> tag (missing </${unclosed.tag}>).` });
  }
  return errors;
}

export function validateSubmissionNoEval(html, css = '', js = '') {
  const totalLines = countLines(html) + countLines(css) + countLines(js);
  const errors = [];
  if (totalLines > MAX_TOTAL_LINES) {
    errors.push({
      language: 'limits',
      line: MAX_TOTAL_LINES,
      message: `Creation exceeds the ${MAX_TOTAL_LINES.toLocaleString()} total line limit.`,
    });
  }
  errors.push(...validateHtmlSyntax(html));
  errors.push(...validateCssSyntax(css));
  errors.push(...validateJsSyntaxNoEval(js));
  return { valid: errors.length === 0, totalLines, errors };
}

export function scanForMalware(html, css = '', js = '') {
  const combined = `${html}\n${css}\n${js}`;
  const reasons = [];
  const rules = [
    { pattern: /\b(?:CoinHive|cryptonight|webminepool|minero\.cc|stratum\+tcp|monero.*miner)\b/i, reason: 'Cryptocurrency miner signature detected.' },
    { pattern: /(?:eval|new\s+Function)\s*\(\s*(?:atob|unescape|decodeURIComponent)\s*\(/i, reason: 'Obfuscated dynamic payload execution (eval/Function with decoded string).' },
    { pattern: /(?:document\.cookie[\s\S]{0,220}(?:fetch\s*\(|XMLHttpRequest|sendBeacon|new\s+Image\b)|(?:fetch\s*\(|XMLHttpRequest|sendBeacon|new\s+Image\b)[\s\S]{0,220}document\.cookie)/i, reason: 'Potential cookie exfiltration pattern detected.' },
    { pattern: /(?:(?:localStorage|sessionStorage)[\s\S]{0,200}(?:fetch\s*\(\s*['"]https?:|sendBeacon)|(?:fetch\s*\(\s*['"]https?:|sendBeacon)[\s\S]{0,200}(?:localStorage|sessionStorage))/i, reason: 'Potential browser storage exfiltration pattern detected.' },
    { pattern: /addEventListener\s*\(\s*['"](?:keydown|keyup|keypress)['"][\s\S]{0,280}(?:fetch\s*\(|XMLHttpRequest|sendBeacon)/i, reason: 'Potential keylogger exfiltration pattern detected.' },
    { pattern: /(?:while\s*\(\s*true\s*\)|for\s*\(\s*;\s*;\s*\))[\s\S]{0,160}(?:window\.open|alert\s*\(|history\.pushState)/i, reason: 'Browser lock / infinite popup denial-of-service loop detected.' },
    { pattern: /<form[^>]+action\s*=\s*['"]https?:\/\/(?!(?:localhost|127\.0\.0\.1))[^'"]+['"][\s\S]{0,400}<input[^>]+type\s*=\s*['"]password['"]/i, reason: 'External credential harvesting form detected.' },
    { pattern: /(?:window\.top\.location|parent\.location\.replace|vbscript:)/i, reason: 'Frame-busting or unsafe protocol script detected.' },
  ];
  for (const rule of rules) {
    if (rule.pattern.test(combined)) reasons.push(rule.reason);
  }
  return { flagged: reasons.length > 0, reasons };
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    try {
      out[key] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      out[key] = part.slice(idx + 1).trim();
    }
  }
  return out;
}

function buildSessionCookie(request, token, maxAgeSeconds = 2592000) {
  const url = new URL(request.url);
  const isHttps = url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  if (isHttps) {
    return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSeconds}`;
  }
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function resolveCorsOrigin(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return null;
  const reqOrigin = new URL(request.url).origin;
  if (origin === reqOrigin) return origin;
  const rawAllowed = String(env?.ALLOWED_ORIGIN || WORKER_DEFAULTS.ALLOWED_ORIGIN || '').trim();
  const allowedList = rawAllowed
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (allowedList.includes(origin)) return origin;
  if (
    allowedList.includes('https://codeby.pages.dev') &&
    /^https:\/\/[a-z0-9-]+\.codeby\.pages\.dev$/i.test(origin)
  ) {
    return origin;
  }
  return null;
}

function jsonResponse(request, env, data, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  const allowedOrigin = resolveCorsOrigin(request, env);
  if (allowedOrigin) {
    headers.set('Access-Control-Allow-Origin', allowedOrigin);
    headers.set('Access-Control-Allow-Credentials', 'true');
    headers.set('Vary', 'Origin');
  }
  return new Response(JSON.stringify(data), { status, headers });
}

async function ensureSchemaAndAdmin(db, env) {
  if (!schemaInitPromise) {
    schemaInitPromise = (async () => {
      const statements = [
        `CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          username TEXT UNIQUE NOT NULL,
          username_lower TEXT UNIQUE NOT NULL,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user',
          avatar_url TEXT NOT NULL DEFAULT '',
          bio TEXT NOT NULL DEFAULT '',
          is_trusted INTEGER NOT NULL DEFAULT 0,
          email_verified INTEGER NOT NULL DEFAULT 0,
          verification_requested INTEGER NOT NULL DEFAULT 0,
          is_banned INTEGER NOT NULL DEFAULT 0,
          is_flagged INTEGER NOT NULL DEFAULT 0,
          flag_reason TEXT NOT NULL DEFAULT '',
          hide_follower_count INTEGER NOT NULL DEFAULT 0,
          dm_policy TEXT NOT NULL DEFAULT 'everyone',
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS creations (
          id TEXT PRIMARY KEY,
          author_id TEXT NOT NULL,
          title TEXT NOT NULL,
          slug TEXT UNIQUE NOT NULL,
          description TEXT NOT NULL,
          tags TEXT NOT NULL DEFAULT '[]',
          html_code TEXT NOT NULL,
          css_code TEXT NOT NULL DEFAULT '',
          js_code TEXT NOT NULL DEFAULT '',
          is_single_file INTEGER NOT NULL DEFAULT 1,
          line_count INTEGER NOT NULL DEFAULT 0,
          byte_size INTEGER NOT NULL DEFAULT 0,
          minified INTEGER NOT NULL DEFAULT 0,
          visibility TEXT NOT NULL DEFAULT 'public',
          invite_code TEXT NOT NULL DEFAULT '',
          custom_page_enabled INTEGER NOT NULL DEFAULT 0,
          allow_download INTEGER NOT NULL DEFAULT 1,
          copyright_credit INTEGER NOT NULL DEFAULT 0,
          license TEXT NOT NULL DEFAULT 'cc_by',
          remixed_from_id TEXT,
          remixed_credit_text TEXT NOT NULL DEFAULT '',
          is_featured INTEGER NOT NULL DEFAULT 0,
          is_pinned INTEGER NOT NULL DEFAULT 0,
          thumbnail_url TEXT NOT NULL DEFAULT '',
          views_count INTEGER NOT NULL DEFAULT 0,
          likes_count INTEGER NOT NULL DEFAULT 0,
          rating_sum INTEGER NOT NULL DEFAULT 0,
          rating_count INTEGER NOT NULL DEFAULT 0,
          comments_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS creation_likes (
          creation_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (creation_id, user_id)
        )`,
        `CREATE TABLE IF NOT EXISTS creation_ratings (
          creation_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          rating INTEGER NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (creation_id, user_id)
        )`,
        `CREATE TABLE IF NOT EXISTS creation_saves (
          creation_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (creation_id, user_id)
        )`,
        `CREATE TABLE IF NOT EXISTS creation_collaborators (
          creation_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (creation_id, user_id)
        )`,
        `CREATE TABLE IF NOT EXISTS comments (
          id TEXT PRIMARY KEY,
          creation_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS follows (
          follower_id TEXT NOT NULL,
          following_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (follower_id, following_id)
        )`,
        `CREATE TABLE IF NOT EXISTS blocks (
          blocker_id TEXT NOT NULL,
          blocked_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (blocker_id, blocked_id)
        )`,
        `CREATE TABLE IF NOT EXISTS dm_requests (
          id TEXT PRIMARY KEY,
          sender_id TEXT NOT NULL,
          recipient_id TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS messages (
          id TEXT PRIMARY KEY,
          sender_id TEXT NOT NULL,
          recipient_id TEXT NOT NULL,
          body TEXT NOT NULL,
          is_html INTEGER NOT NULL DEFAULT 0,
          message_format TEXT NOT NULL DEFAULT 'text',
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS reports (
          id TEXT PRIMARY KEY,
          reporter_id TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          reason TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open',
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS security_flags (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          project_title TEXT NOT NULL,
          reasons TEXT NOT NULL,
          snippet TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open',
          created_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_creations_author ON creations(author_id)`,
        `CREATE INDEX IF NOT EXISTS idx_creations_visibility ON creations(visibility, created_at DESC)`,
        `CREATE INDEX IF NOT EXISTS idx_comments_creation ON comments(creation_id, created_at DESC)`,
        `CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, recipient_id, created_at)`,
        `CREATE INDEX IF NOT EXISTS idx_collaborators_user ON creation_collaborators(user_id)`,
      ];
      for (const sql of statements) {
        await db.execute(sql);
      }

      const adminCheck = await db.execute({
        sql: "SELECT id FROM users WHERE email = 'simplstudios@protonmail.com' LIMIT 1",
      });
      if (adminCheck.rows.length === 0) {
        const envPass = resolveAdminPassword(env);
        const adminHash = envPass ? await hashPasswordWeb(envPass) : '';
        await db.execute({
          sql: `INSERT OR IGNORE INTO users (
            id, username, username_lower, email, password_hash, role, avatar_url, bio,
            is_trusted, email_verified, verification_requested, is_banned, is_flagged,
            hide_follower_count, dm_policy, created_at
          ) VALUES (?, ?, ?, ?, ?, 'admin', ?, ?, 1, 1, 0, 0, 0, 0, 'everyone', ?)`,
          args: [
            '849201',
            'SimplStudios',
            'simplstudios',
            'simplstudios@protonmail.com',
            adminHash,
            '',
            'Official Codeby studio account.',
            new Date().toISOString(),
          ],
        });
      }
    })().catch((err) => {
      schemaInitPromise = null;
      throw err;
    });
  }
  await schemaInitPromise;
}

function mapUserRow(row) {
  return {
    id: String(row.id),
    username: String(row.username),
    email: String(row.email),
    role: row.role === 'admin' ? 'admin' : 'user',
    avatarUrl: String(row.avatar_url || ''),
    bio: String(row.bio || ''),
    isTrusted: Number(row.is_trusted) === 1,
    emailVerified: Number(row.email_verified) === 1,
    verificationRequested: Number(row.verification_requested) === 1,
    isBanned: Number(row.is_banned) === 1,
    isFlagged: Number(row.is_flagged) === 1,
    hideFollowerCount: Number(row.hide_follower_count) === 1,
    dmPolicy: row.dm_policy || 'everyone',
  };
}

async function generateUniqueId(db, table) {
  for (let i = 0; i < 12; i++) {
    const candidate = generateRandomId(100000, 999999999);
    const res = await db.execute({ sql: `SELECT 1 FROM ${table} WHERE id = ? LIMIT 1`, args: [candidate] });
    if (res.rows.length === 0) return candidate;
  }
  return `${generateRandomId(100000, 999999)}${generateRandomId(100, 999)}`;
}

async function recomputeTrustedStatus(db, userId) {
  const userRes = await db.execute({ sql: 'SELECT email_verified, role FROM users WHERE id = ?', args: [userId] });
  if (userRes.rows.length === 0) return { positiveCount: 0, isTrusted: false };
  const emailVerified = Number(userRes.rows[0].email_verified) === 1;
  const role = String(userRes.rows[0].role);

  const countRes = await db.execute({
    sql: `SELECT COUNT(*) as cnt FROM creations c
          WHERE c.author_id = ? AND c.visibility = 'public'
          AND (
            (
              (SELECT COUNT(*) FROM creation_ratings r WHERE r.creation_id = c.id AND r.user_id != c.author_id) > 0
              AND (SELECT AVG(CAST(r.rating AS REAL)) FROM creation_ratings r WHERE r.creation_id = c.id AND r.user_id != c.author_id) >= 3.5
            )
            OR EXISTS (SELECT 1 FROM creation_likes l WHERE l.creation_id = c.id AND l.user_id != c.author_id)
          )`,
    args: [userId],
  });
  const positiveCount = Number(countRes.rows[0]?.cnt ?? 0);
  const trusted = role === 'admin' || (emailVerified && positiveCount >= TRUSTED_POSITIVE_CREATIONS_REQUIRED);
  await db.execute({ sql: 'UPDATE users SET is_trusted = ? WHERE id = ?', args: [trusted ? 1 : 0, userId] });
  return { positiveCount, isTrusted: trusted };
}

async function fetchCollaboratorsMap(db, creationIds) {
  const map = new Map();
  if (creationIds.length === 0) return map;
  const placeholders = creationIds.map(() => '?').join(',');
  const res = await db.execute({
    sql: `SELECT cc.creation_id, u.id, u.username, u.avatar_url, u.is_trusted
          FROM creation_collaborators cc
          JOIN users u ON u.id = cc.user_id
          WHERE cc.creation_id IN (${placeholders}) AND u.is_banned = 0
          ORDER BY u.username_lower ASC`,
    args: creationIds,
  });
  for (const r of res.rows) {
    const cid = String(r.creation_id);
    const list = map.get(cid) || [];
    list.push({
      id: String(r.id),
      username: String(r.username),
      avatarUrl: String(r.avatar_url || ''),
      isTrusted: Number(r.is_trusted) === 1,
    });
    map.set(cid, list);
  }
  return map;
}

async function resolveCollaboratorHandles(db, authorId, handlesInput) {
  if (!Array.isArray(handlesInput)) return { collaborators: [] };
  const cleaned = Array.from(
    new Set(
      handlesInput.map((h) => String(h || '').trim().replace(/^@+/, '').toLowerCase()).filter(Boolean)
    )
  ).slice(0, 10);
  if (cleaned.length === 0) return { collaborators: [] };

  const collaborators = [];
  for (const handleLower of cleaned) {
    const uRes = await db.execute({
      sql: 'SELECT id, username, avatar_url, is_trusted FROM users WHERE username_lower = ? AND is_banned = 0 LIMIT 1',
      args: [handleLower],
    });
    if (uRes.rows.length === 0) {
      return { collaborators: [], error: `Collaborator @${handleLower} was not found.` };
    }
    const row = uRes.rows[0];
    const uid = String(row.id);
    if (uid === authorId) continue;
    collaborators.push({
      id: uid,
      username: String(row.username),
      avatarUrl: String(row.avatar_url || ''),
      isTrusted: Number(row.is_trusted) === 1,
    });
  }
  return { collaborators };
}

function mapCreationSummary(row, viewerLikes, viewerSaves, collaboratorsMap) {
  const id = String(row.id);
  const ratingCount = Number(row.rating_count || 0);
  const ratingSum = Number(row.rating_sum || 0);
  const avgRating = ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(1)) : 0;
  let parsedTags = [];
  try {
    parsedTags = JSON.parse(String(row.tags || '[]'));
  } catch {
    parsedTags = [];
  }
  return {
    id,
    authorId: String(row.author_id),
    authorUsername: String(row.author_username || 'unknown'),
    authorAvatarUrl: String(row.author_avatar_url || ''),
    authorTrusted: Number(row.author_trusted || 0) === 1,
    collaborators: collaboratorsMap ? collaboratorsMap.get(id) || [] : [],
    title: String(row.title),
    slug: String(row.slug),
    description: String(row.description),
    tags: parsedTags,
    htmlCode: String(row.html_code || ''),
    cssCode: String(row.css_code || ''),
    jsCode: String(row.js_code || ''),
    isSingleFile: Number(row.is_single_file) === 1,
    lineCount: Number(row.line_count || 0),
    byteSize: Number(row.byte_size || 0),
    minified: Number(row.minified) === 1,
    visibility: String(row.visibility),
    inviteCode: row.include_invite ? String(row.invite_code || '') : undefined,
    hasInviteCode: Boolean(row.invite_code),
    customPageEnabled: Number(row.custom_page_enabled) === 1,
    allowDownload: Number(row.allow_download) === 1,
    copyrightCredit: Number(row.copyright_credit) === 1,
    license: String(row.license || (Number(row.copyright_credit) === 1 ? 'all_rights_credit' : 'cc_by')),
    remixedFromId: row.remixed_from_id ? String(row.remixed_from_id) : null,
    remixedCreditText: String(row.remixed_credit_text || ''),
    isFeatured: Number(row.is_featured) === 1,
    isPinned: Number(row.is_pinned) === 1,
    thumbnailUrl: String(row.thumbnail_url || ''),
    viewsCount: Number(row.views_count || 0),
    likesCount: Number(row.likes_count || 0),
    avgRating,
    ratingCount,
    commentsCount: Number(row.comments_count || 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    likedByViewer: viewerLikes ? viewerLikes.has(id) : false,
    savedByViewer: viewerSaves ? viewerSaves.has(id) : false,
  };
}

async function authenticateRequest(request, db) {
  const authHeader = request.headers.get('Authorization') || '';
  const cookies = parseCookies(request.headers.get('Cookie') || '');
  let token = null;
  let viaCookie = false;

  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (cookies[COOKIE_NAME]) {
    token = cookies[COOKIE_NAME];
    viaCookie = true;
  }

  if (!token) return { user: null, sessionToken: null, viaCookie: false };

  const res = await db.execute({
    sql: `SELECT u.* FROM sessions s
          JOIN users u ON u.id = s.user_id
          WHERE s.token = ? AND s.expires_at > ? LIMIT 1`,
    args: [token, new Date().toISOString()],
  });
  if (res.rows.length === 0) return { user: null, sessionToken: null, viaCookie: false };

  const user = mapUserRow(res.rows[0]);
  if (user.isBanned) return { user: null, sessionToken: null, viaCookie: false };
  return { user, sessionToken: token, viaCookie };
}

async function createSession(db, userId) {
  const token = randomHex(32);
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  await db.execute({
    sql: 'INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    args: [token, userId, expires.toISOString(), now.toISOString()],
  });
  return token;
}

async function readJsonBody(request) {
  try {
    const text = await request.text();
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

export async function handleRequest(request, env, ctx) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  // CORS Preflight
  if (method === 'OPTIONS') {
    const allowedOrigin = resolveCorsOrigin(request, env);
    const headers = new Headers({
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
      'Access-Control-Max-Age': '86400',
    });
    if (allowedOrigin) {
      headers.set('Access-Control-Allow-Origin', allowedOrigin);
      headers.set('Access-Control-Allow-Credentials', 'true');
      headers.set('Vary', 'Origin');
    }
    return new Response(null, { status: 204, headers });
  }

  // Non-API routes: pass through to Cloudflare Static Assets if bound
  if (!pathname.startsWith('/api/')) {
    if (env?.ASSETS && typeof env.ASSETS.fetch === 'function') {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404 || method !== 'GET') return assetRes;
      const spaUrl = new URL('/index.html', url.origin);
      return env.ASSETS.fetch(new Request(spaUrl.toString(), request));
    }
    if (pathname === '/' && method === 'GET') {
      return jsonResponse(request, env, { ok: true, service: 'Codeby API Worker' });
    }
    return jsonResponse(request, env, { error: 'Not found.' }, 404);
  }

  if (pathname === '/api/health' && method === 'GET') {
    return jsonResponse(request, env, {
      ok: true,
      runtime: 'cloudflare-worker',
      dbConfigured: Boolean(resolveTursoAuthToken(env)),
    });
  }

  const db = createTursoClient(env);
  await ensureSchemaAndAdmin(db, env);

  const auth = await authenticateRequest(request, db);
  const currentUser = auth.user;

  // CSRF check for cookie-authenticated state mutations
  if (auth.viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const reqOrigin = request.headers.get('Origin');
    const customHdr = request.headers.get('X-Requested-With');
    if (reqOrigin && !resolveCorsOrigin(request, env)) {
      return jsonResponse(request, env, { error: 'Origin not allowed.' }, 403);
    }
    if (!reqOrigin && !customHdr) {
      return jsonResponse(request, env, { error: 'Missing request header.' }, 403);
    }
  }

  const requireAuth = () => {
    if (!currentUser) {
      return jsonResponse(request, env, { error: 'Please sign in to perform this action.' }, 401);
    }
    return null;
  };
  const requireAdmin = () => {
    if (!currentUser || currentUser.role !== 'admin') {
      return jsonResponse(request, env, { error: 'Admin access required.' }, 403);
    }
    return null;
  };

  // --- Auth & Availability ---
  if (pathname === '/api/auth/me' && method === 'GET') {
    let positiveCreations = 0;
    if (currentUser) {
      const stats = await recomputeTrustedStatus(db, currentUser.id);
      positiveCreations = stats.positiveCount;
      currentUser.isTrusted = stats.isTrusted;
    }
    return jsonResponse(request, env, {
      user: currentUser,
      positiveCreations,
      trustedRequiredCreations: TRUSTED_POSITIVE_CREATIONS_REQUIRED,
    });
  }

  if (pathname === '/api/check-availability' && method === 'GET') {
    const username = String(url.searchParams.get('username') || '').trim();
    const title = String(url.searchParams.get('title') || '').trim();
    const excludeProjectId = String(url.searchParams.get('excludeProjectId') || '').trim();
    const excludeUserId = String(url.searchParams.get('excludeUserId') || '').trim();
    let usernameAvailable = true;
    let projectTitleAvailable = true;

    if (username) {
      const uRes = await db.execute({ sql: 'SELECT id FROM users WHERE username_lower = ? LIMIT 1', args: [username.toLowerCase()] });
      if (uRes.rows.length > 0 && String(uRes.rows[0].id) !== excludeUserId) usernameAvailable = false;
    }
    if (title) {
      const slug = slugifyProjectName(title);
      const pRes = await db.execute({ sql: 'SELECT id FROM creations WHERE slug = ? LIMIT 1', args: [slug] });
      if (pRes.rows.length > 0 && String(pRes.rows[0].id) !== excludeProjectId) projectTitleAvailable = false;
    }
    return jsonResponse(request, env, { usernameAvailable, projectTitleAvailable });
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    const body = await readJsonBody(request);
    const username = String(body.username || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
      return jsonResponse(request, env, { error: 'Username must be 3-24 characters (letters, numbers, _, -).' }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse(request, env, { error: 'Please provide a valid email address.' }, 400);
    }
    const pwCheck = validatePasswordStrength(password);
    if (!pwCheck.valid) {
      return jsonResponse(request, env, { error: pwCheck.message }, 400);
    }

    const dup = await db.execute({
      sql: 'SELECT id FROM users WHERE username_lower = ? OR email = ? LIMIT 1',
      args: [username.toLowerCase(), email],
    });
    if (dup.rows.length > 0) {
      return jsonResponse(request, env, { error: 'That username or email is already taken.' }, 409);
    }

    const id = await generateUniqueId(db, 'users');
    const now = new Date().toISOString();
    const passwordHash = await hashPasswordWeb(password);
    await db.execute({
      sql: `INSERT INTO users (id, username, username_lower, email, password_hash, role, avatar_url, bio, is_trusted, email_verified, verification_requested, is_banned, is_flagged, hide_follower_count, dm_policy, created_at)
            VALUES (?, ?, ?, ?, ?, 'user', '', '', 0, 0, 0, 0, 0, 0, 'everyone', ?)`,
      args: [id, username, username.toLowerCase(), email, passwordHash, now],
    });

    const token = await createSession(db, id);
    const created = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [id] });
    return jsonResponse(
      request,
      env,
      { user: mapUserRow(created.rows[0]), sessionToken: token },
      201,
      { 'Set-Cookie': buildSessionCookie(request, token) }
    );
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await readJsonBody(request);
    const identifier = String(body.identifier || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!identifier || !password) {
      return jsonResponse(request, env, { error: 'Email/username and password are required.' }, 400);
    }

    const userRes = await db.execute({
      sql: 'SELECT * FROM users WHERE email = ? OR username_lower = ? LIMIT 1',
      args: [identifier, identifier],
    });
    if (userRes.rows.length === 0) {
      return jsonResponse(request, env, { error: 'Invalid credentials.' }, 401);
    }

    const row = userRes.rows[0];
    if (Number(row.is_banned) === 1) {
      return jsonResponse(request, env, { error: 'This account has been suspended by moderation.' }, 403);
    }

    const isAdminAccount = String(row.email) === 'simplstudios@protonmail.com';
    const envAdminPass = resolveAdminPassword(env);
    let valid = false;

    if (isAdminAccount && envAdminPass) {
      valid = constantTimeEqualStrings(password, envAdminPass);
    } else {
      const storedHash = String(row.password_hash || '');
      if (isAdminAccount && !storedHash) {
        const pwCheck = validatePasswordStrength(password);
        if (!pwCheck.valid) {
          return jsonResponse(request, env, { error: pwCheck.message }, 400);
        }
        const claimedHash = await hashPasswordWeb(password);
        await db.execute({ sql: 'UPDATE users SET password_hash = ? WHERE id = ?', args: [claimedHash, String(row.id)] });
        valid = true;
      } else {
        valid = await verifyPasswordWeb(password, storedHash);
      }
    }

    if (!valid) {
      return jsonResponse(request, env, { error: 'Invalid credentials.' }, 401);
    }

    const token = await createSession(db, String(row.id));
    return jsonResponse(
      request,
      env,
      { user: mapUserRow(row), sessionToken: token },
      200,
      { 'Set-Cookie': buildSessionCookie(request, token) }
    );
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    if (auth.sessionToken) {
      await db.execute({ sql: 'DELETE FROM sessions WHERE token = ?', args: [auth.sessionToken] });
    }
    return jsonResponse(
      request,
      env,
      { ok: true },
      200,
      { 'Set-Cookie': buildSessionCookie(request, '', 0) }
    );
  }

  // --- Account Settings ---
  if (pathname === '/api/account' && method === 'PATCH') {
    const denied = requireAuth();
    if (denied) return denied;
    const body = await readJsonBody(request);
    const uid = currentUser.id;
    const username = body.username !== undefined ? String(body.username).trim() : currentUser.username;
    const bio = body.bio !== undefined ? String(body.bio).slice(0, 300) : currentUser.bio;
    const avatarUrl = body.avatarUrl !== undefined ? String(body.avatarUrl).slice(0, 300000) : currentUser.avatarUrl;
    const hideFollowerCount = body.hideFollowerCount !== undefined ? (body.hideFollowerCount ? 1 : 0) : (currentUser.hideFollowerCount ? 1 : 0);
    const dmPolicy = ['open', 'everyone', 'followers', 'friends', 'disabled'].includes(String(body.dmPolicy))
      ? String(body.dmPolicy)
      : currentUser.dmPolicy;

    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
      return jsonResponse(request, env, { error: 'Username must be 3-24 characters (letters, numbers, _, -).' }, 400);
    }
    const isSafeAvatar =
      !avatarUrl ||
      avatarUrl.startsWith('/') ||
      avatarUrl.startsWith('https://') ||
      /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(avatarUrl);
    if (!isSafeAvatar) {
      return jsonResponse(request, env, { error: 'Please upload a valid PNG, JPEG, WebP, or GIF image.' }, 400);
    }

    const dup = await db.execute({
      sql: 'SELECT id FROM users WHERE username_lower = ? AND id != ? LIMIT 1',
      args: [username.toLowerCase(), uid],
    });
    if (dup.rows.length > 0) {
      return jsonResponse(request, env, { error: 'That username is already taken.' }, 409);
    }

    await db.execute({
      sql: 'UPDATE users SET username = ?, username_lower = ?, bio = ?, avatar_url = ?, hide_follower_count = ?, dm_policy = ? WHERE id = ?',
      args: [username, username.toLowerCase(), bio, avatarUrl, hideFollowerCount, dmPolicy, uid],
    });
    cacheInvalidatePrefix('feed:');
    const updated = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [uid] });
    return jsonResponse(request, env, { user: mapUserRow(updated.rows[0]) });
  }

  if (pathname === '/api/account/password' && method === 'POST') {
    const denied = requireAuth();
    if (denied) return denied;
    const body = await readJsonBody(request);
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');
    const pwCheck = validatePasswordStrength(newPassword);
    if (!pwCheck.valid) return jsonResponse(request, env, { error: pwCheck.message }, 400);

    const userRes = await db.execute({ sql: 'SELECT password_hash FROM users WHERE id = ?', args: [currentUser.id] });
    const storedHash = String(userRes.rows[0]?.password_hash || '');
    if (storedHash && !(await verifyPasswordWeb(currentPassword, storedHash))) {
      return jsonResponse(request, env, { error: 'Current password is incorrect.' }, 401);
    }
    await db.execute({
      sql: 'UPDATE users SET password_hash = ? WHERE id = ?',
      args: [await hashPasswordWeb(newPassword), currentUser.id],
    });
    return jsonResponse(request, env, { ok: true });
  }

  if (pathname === '/api/account/request-verification' && method === 'POST') {
    const denied = requireAuth();
    if (denied) return denied;
    await db.execute({ sql: 'UPDATE users SET verification_requested = 1 WHERE id = ?', args: [currentUser.id] });
    return jsonResponse(request, env, {
      ok: true,
      message: `Verification request logged. Send an email from ${currentUser.email} to simplstudios@protonmail.com to complete email confirmation.`,
    });
  }

  if (pathname === '/api/account' && method === 'DELETE') {
    const denied = requireAuth();
    if (denied) return denied;
    if (currentUser.role === 'admin') {
      return jsonResponse(request, env, { error: 'Primary admin account cannot be deleted.' }, 403);
    }
    const uid = currentUser.id;
    await db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [uid] });
    await db.execute({ sql: 'DELETE FROM creation_likes WHERE user_id = ?', args: [uid] });
    await db.execute({ sql: 'DELETE FROM creation_ratings WHERE user_id = ?', args: [uid] });
    await db.execute({ sql: 'DELETE FROM creation_saves WHERE user_id = ?', args: [uid] });
    await db.execute({
      sql: 'DELETE FROM creation_collaborators WHERE user_id = ? OR creation_id IN (SELECT id FROM creations WHERE author_id = ?)',
      args: [uid, uid],
    });
    await db.execute({ sql: 'DELETE FROM follows WHERE follower_id = ? OR following_id = ?', args: [uid, uid] });
    await db.execute({ sql: 'DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?', args: [uid, uid] });
    await db.execute({ sql: 'DELETE FROM comments WHERE user_id = ?', args: [uid] });
    await db.execute({ sql: 'DELETE FROM messages WHERE sender_id = ? OR recipient_id = ?', args: [uid, uid] });
    await db.execute({ sql: 'DELETE FROM dm_requests WHERE sender_id = ? OR recipient_id = ?', args: [uid, uid] });
    await db.execute({ sql: 'DELETE FROM creations WHERE author_id = ?', args: [uid] });
    await db.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [uid] });
    isolateCache.clear();
    return jsonResponse(request, env, { ok: true }, 200, { 'Set-Cookie': buildSessionCookie(request, '', 0) });
  }

  // --- Creations Feed & Lookup ---
  if (pathname === '/api/creations' && method === 'GET') {
    const view = String(url.searchParams.get('view') || 'home');
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const tag = String(url.searchParams.get('tag') || '').trim().toLowerCase();
    const inviteCode = String(url.searchParams.get('inviteCode') || '').trim();
    const userId = currentUser?.id || null;

    const isCacheablePublic = view !== 'saved' && view !== 'library' && !q && !tag && !inviteCode && !userId;
    const cacheKey = `feed:${view}`;
    if (isCacheablePublic) {
      const memHit = cacheGet(cacheKey);
      if (memHit) {
        return jsonResponse(request, env, { items: memHit }, 200, { 'X-Cache': 'HIT' });
      }
      if (typeof caches !== 'undefined' && caches.default) {
        const edgeHit = await caches.default.match(request);
        if (edgeHit) return edgeHit;
      }
    }

    let sql = `
      SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
      FROM creations c
      JOIN users u ON u.id = c.author_id
      WHERE u.is_banned = 0
    `;
    const args = [];

    if (view === 'saved') {
      if (!userId) return jsonResponse(request, env, { items: [] });
      sql += ` AND c.id IN (SELECT creation_id FROM creation_saves WHERE user_id = ?)`;
      args.push(userId);
    } else if (view === 'library') {
      if (inviteCode) {
        sql += ` AND c.visibility = 'invite' AND c.invite_code = ?`;
        args.push(inviteCode);
      } else if (userId) {
        sql += ` AND (c.author_id = ? OR c.id IN (SELECT creation_id FROM creation_collaborators WHERE user_id = ?) OR (c.visibility = 'public' AND c.id IN (SELECT creation_id FROM creation_saves WHERE user_id = ?)))`;
        args.push(userId, userId, userId);
      } else {
        return jsonResponse(request, env, { items: [] });
      }
    } else if (view === 'featured') {
      sql += ` AND c.visibility = 'public' AND c.is_featured = 1`;
    } else {
      sql += ` AND c.visibility = 'public'`;
    }

    if (userId) {
      sql += ` AND c.author_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)`;
      args.push(userId);
    }
    if (q) {
      sql += ` AND (LOWER(c.title) LIKE ? OR LOWER(c.description) LIKE ? OR LOWER(c.tags) LIKE ? OR LOWER(u.username) LIKE ?)`;
      const like = `%${q}%`;
      args.push(like, like, like, like);
    }
    if (tag) {
      sql += ` AND LOWER(c.tags) LIKE ?`;
      args.push(`%${tag}%`);
    }

    if (view === 'trending') {
      sql += ` ORDER BY (c.views_count + c.likes_count * 8 + c.comments_count * 10 + c.rating_sum * 5) DESC, c.created_at DESC LIMIT 60`;
    } else if (view === 'home') {
      sql += ` ORDER BY c.is_featured DESC, c.created_at DESC LIMIT 60`;
    } else {
      sql += ` ORDER BY c.updated_at DESC LIMIT 80`;
    }

    const result = await db.execute({ sql, args });
    const creationIds = result.rows.map((r) => String(r.id));
    const collaboratorsMap = await fetchCollaboratorsMap(db, creationIds);

    const viewerLikes = new Set();
    const viewerSaves = new Set();
    if (userId) {
      const [likesRes, savesRes] = await Promise.all([
        db.execute({ sql: 'SELECT creation_id FROM creation_likes WHERE user_id = ?', args: [userId] }),
        db.execute({ sql: 'SELECT creation_id FROM creation_saves WHERE user_id = ?', args: [userId] }),
      ]);
      for (const r of likesRes.rows) viewerLikes.add(String(r.creation_id));
      for (const r of savesRes.rows) viewerSaves.add(String(r.creation_id));
    }

    const items = result.rows.map((r) => {
      const cid = String(r.id);
      const isOwner = Boolean(userId && String(r.author_id) === userId);
      const isCollab = Boolean(userId && (collaboratorsMap.get(cid) || []).some((c) => c.id === userId));
      return mapCreationSummary({ ...r, include_invite: isOwner || isCollab }, viewerLikes, viewerSaves, collaboratorsMap);
    });

    if (isCacheablePublic) {
      cacheSet(cacheKey, items, 15000);
      const resp = jsonResponse(request, env, { items }, 200, {
        'X-Cache': 'MISS',
        'Cache-Control': 'public, max-age=15',
      });
      if (typeof caches !== 'undefined' && caches.default && ctx?.waitUntil) {
        ctx.waitUntil(caches.default.put(request, resp.clone()));
      }
      return resp;
    }
    return jsonResponse(request, env, { items }, 200, { 'X-Cache': 'MISS' });
  }

  if (pathname === '/api/creations/lookup' && method === 'GET') {
    const customPath = String(url.searchParams.get('path') || '').replace(/^\/+/, '').trim();
    const inviteCode = String(url.searchParams.get('inviteCode') || '').trim();
    const match = customPath.match(/^([a-z0-9]+)-([a-z0-9_-]+)&([0-9]+)$/i);
    if (!match) return jsonResponse(request, env, { error: 'Custom page URL not found.' }, 404);
    const [, slug, username, id] = match;

    const rowRes = await db.execute({
      sql: `SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
            FROM creations c JOIN users u ON u.id = c.author_id
            WHERE c.id = ? AND LOWER(c.slug) = ? AND u.username_lower = ? AND c.custom_page_enabled = 1 LIMIT 1`,
      args: [id, slug.toLowerCase(), username.toLowerCase()],
    });
    if (rowRes.rows.length === 0) {
      return jsonResponse(request, env, { error: 'Project page not found or custom page disabled.' }, 404);
    }

    const row = rowRes.rows[0];
    const collaboratorsMap = await fetchCollaboratorsMap(db, [id]);
    const isOwner = Boolean(currentUser && currentUser.id === String(row.author_id));
    const isCollab = Boolean(currentUser && (collaboratorsMap.get(id) || []).some((c) => c.id === currentUser.id));
    if (row.visibility === 'private' && !isOwner && !isCollab && currentUser?.role !== 'admin') {
      return jsonResponse(request, env, { error: 'This creation is private.', visibility: 'private' }, 403);
    }
    if (row.visibility === 'invite' && !isOwner && !isCollab && currentUser?.role !== 'admin' && inviteCode !== String(row.invite_code)) {
      return jsonResponse(
        request,
        env,
        { error: 'Private invite code required.', visibility: 'invite', requiresInviteCode: true, id: String(row.id) },
        403
      );
    }
    await db.execute({ sql: 'UPDATE creations SET views_count = views_count + 1 WHERE id = ?', args: [id] });
    return jsonResponse(request, env, {
      item: mapCreationSummary({ ...row, include_invite: isOwner || isCollab }, undefined, undefined, collaboratorsMap),
    });
  }

  if (pathname === '/api/creations' && method === 'POST') {
    const denied = requireAuth();
    if (denied) return denied;
    const body = await readJsonBody(request);

    const uploadCountRes = await db.execute({ sql: 'SELECT COUNT(*) as cnt FROM creations WHERE author_id = ?', args: [currentUser.id] });
    if (Number(uploadCountRes.rows[0]?.cnt ?? 0) >= MAX_UPLOADS_PER_ACCOUNT) {
      return jsonResponse(request, env, { error: `Account upload limit reached (${MAX_UPLOADS_PER_ACCOUNT} creations max).` }, 400);
    }

    const title = String(body.title || '').trim();
    const description = String(body.description || '').trim();
    const tags = Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 8) : [];
    let htmlCode = String(body.htmlCode || '');
    let cssCode = String(body.cssCode || '');
    let jsCode = String(body.jsCode || '');
    const isSingleFile = body.isSingleFile ? 1 : 0;
    const applyMinify = Boolean(body.minify);
    const visibility = ['public', 'private', 'invite'].includes(String(body.visibility)) ? String(body.visibility) : 'public';
    const inviteCode = visibility === 'invite' ? String(body.inviteCode || '').trim() || generateRandomId(100000, 999999) : '';
    const customPageEnabled = body.customPageEnabled ? 1 : 0;
    const requestedAllowDownload = body.allowDownload !== false;
    const validLicenses = new Set(COPYRIGHT_LICENSES.map((l) => l.id));
    const license = validLicenses.has(body.license) ? String(body.license) : body.copyrightCredit ? 'all_rights_credit' : 'cc_by';
    const licenseInfo = COPYRIGHT_LICENSES.find((l) => l.id === license);
    const copyrightCredit = licenseInfo?.requiresCredit || body.copyrightCredit ? 1 : 0;
    const remixedFromId = body.remixedFromId ? String(body.remixedFromId) : null;

    if (title.length < 2 || title.length > 80) {
      return jsonResponse(request, env, { error: 'Title must be between 2 and 80 characters.' }, 400);
    }
    if (description.length < 4 || description.length > 1200) {
      return jsonResponse(request, env, { error: 'Detailed description must be between 4 and 1200 characters.' }, 400);
    }
    if (isDefaultStarterTemplate(htmlCode, cssCode, jsCode)) {
      return jsonResponse(request, env, { error: 'Cannot publish the unmodified starter template.' }, 400);
    }

    const slug = slugifyProjectName(title);
    const dupSlug = await db.execute({ sql: 'SELECT id FROM creations WHERE slug = ? LIMIT 1', args: [slug] });
    if (dupSlug.rows.length > 0) {
      return jsonResponse(request, env, { error: 'A project with this name already exists. Choose a distinct title.' }, 409);
    }

    if (!requestedAllowDownload && !currentUser.isTrusted && currentUser.role !== 'admin') {
      return jsonResponse(request, env, {
        error: 'Blocking HTML downloads requires a Trusted Account (verified email via simplstudios@protonmail.com and 5+ positively rated creations).',
      }, 403);
    }

    const validation = validateSubmissionNoEval(htmlCode, cssCode, jsCode);
    if (!validation.valid) {
      return jsonResponse(request, env, { error: 'Syntax errors detected. Publication blocked until resolved.', validationErrors: validation.errors }, 400);
    }

    const malware = scanForMalware(htmlCode, cssCode, jsCode);
    if (malware.flagged) {
      const flagId = await generateUniqueId(db, 'security_flags');
      await db.execute({
        sql: `INSERT INTO security_flags (id, user_id, project_title, reasons, snippet, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)`,
        args: [flagId, currentUser.id, title, JSON.stringify(malware.reasons), `${htmlCode}\n${jsCode}`.slice(0, 500), new Date().toISOString()],
      });
      await db.execute({ sql: 'UPDATE users SET is_flagged = 1, flag_reason = ? WHERE id = ?', args: [malware.reasons.join(' '), currentUser.id] });
      return jsonResponse(request, env, { error: 'Malicious code pattern detected. Upload blocked and account flagged for admin review.', malwareReasons: malware.reasons }, 403);
    }

    if (applyMinify) {
      const min = minifyCodeBundle(htmlCode, cssCode, jsCode);
      htmlCode = min.html;
      cssCode = min.css;
      jsCode = min.js;
    }

    const collabResolution = await resolveCollaboratorHandles(db, currentUser.id, body.collaboratorHandles);
    if (collabResolution.error) return jsonResponse(request, env, { error: collabResolution.error }, 400);

    let remixedCreditText = '';
    if (remixedFromId) {
      const origRes = await db.execute({
        sql: `SELECT c.title, c.copyright_credit, c.license, u.username FROM creations c JOIN users u ON u.id = c.author_id WHERE c.id = ? LIMIT 1`,
        args: [remixedFromId],
      });
      if (origRes.rows.length > 0) {
        const orig = origRes.rows[0];
        const origLicense = COPYRIGHT_LICENSES.find((l) => l.id === String(orig.license || ''));
        if (Number(orig.copyright_credit) === 1 || origLicense?.requiresCredit) {
          remixedCreditText = `"${orig.title}" by @${orig.username}${origLicense ? ` (${origLicense.label})` : ''}`;
        }
      }
    }

    const id = await generateUniqueId(db, 'creations');
    const now = new Date().toISOString();
    const lineCount = countLines(htmlCode) + countLines(cssCode) + countLines(jsCode);
    const byteSize = utf8ByteLength(htmlCode + cssCode + jsCode);

    await db.execute({
      sql: `INSERT INTO creations (
        id, author_id, title, slug, description, tags, html_code, css_code, js_code,
        is_single_file, line_count, byte_size, minified, visibility, invite_code,
        custom_page_enabled, allow_download, copyright_credit, license, remixed_from_id, remixed_credit_text,
        is_featured, is_pinned, thumbnail_url, views_count, likes_count, rating_sum, rating_count,
        comments_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '', 0, 0, 0, 0, 0, ?, ?)`,
      args: [
        id, currentUser.id, title, slug, description, JSON.stringify(tags), htmlCode, cssCode, jsCode,
        isSingleFile, lineCount, byteSize, applyMinify ? 1 : 0, visibility, inviteCode,
        customPageEnabled, requestedAllowDownload ? 1 : 0, copyrightCredit, license, remixedFromId, remixedCreditText,
        now, now,
      ],
    });

    for (const collab of collabResolution.collaborators) {
      await db.execute({
        sql: 'INSERT OR IGNORE INTO creation_collaborators (creation_id, user_id, created_at) VALUES (?, ?, ?)',
        args: [id, collab.id, now],
      });
    }

    cacheInvalidatePrefix('feed:');
    const created = await db.execute({
      sql: `SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
            FROM creations c JOIN users u ON u.id = c.author_id WHERE c.id = ?`,
      args: [id],
    });
    const collaboratorsMap = await fetchCollaboratorsMap(db, [id]);
    return jsonResponse(request, env, {
      item: mapCreationSummary({ ...created.rows[0], include_invite: true }, undefined, undefined, collaboratorsMap),
    }, 201);
  }

  // Creation ID actions
  const creationActionMatch = pathname.match(/^\/api\/creations\/([^/]+)(?:\/(pin|like|save|rate|comments))?$/);
  if (creationActionMatch) {
    const id = decodeURIComponent(creationActionMatch[1]);
    const action = creationActionMatch[2] || null;

    if (!action && method === 'GET') {
      const inviteCode = String(url.searchParams.get('inviteCode') || '').trim();
      const rowRes = await db.execute({
        sql: `SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
              FROM creations c JOIN users u ON u.id = c.author_id WHERE c.id = ? LIMIT 1`,
        args: [id],
      });
      if (rowRes.rows.length === 0) return jsonResponse(request, env, { error: 'Creation not found.' }, 404);
      const row = rowRes.rows[0];
      const collaboratorsMap = await fetchCollaboratorsMap(db, [id]);
      const isOwner = Boolean(currentUser && currentUser.id === String(row.author_id));
      const isCollab = Boolean(currentUser && (collaboratorsMap.get(id) || []).some((c) => c.id === currentUser.id));
      if (row.visibility === 'private' && !isOwner && !isCollab && currentUser?.role !== 'admin') {
        return jsonResponse(request, env, { error: 'This creation is private.', visibility: 'private' }, 403);
      }
      if (row.visibility === 'invite' && !isOwner && !isCollab && currentUser?.role !== 'admin' && inviteCode !== String(row.invite_code)) {
        return jsonResponse(request, env, { error: 'Invite code required to view this creation.', visibility: 'invite', requiresInviteCode: true }, 403);
      }
      await db.execute({ sql: 'UPDATE creations SET views_count = views_count + 1 WHERE id = ?', args: [id] });

      const viewerLikes = new Set();
      const viewerSaves = new Set();
      let userRating = 0;
      if (currentUser) {
        const [likeR, saveR, rateR] = await Promise.all([
          db.execute({ sql: 'SELECT 1 FROM creation_likes WHERE creation_id = ? AND user_id = ?', args: [id, currentUser.id] }),
          db.execute({ sql: 'SELECT 1 FROM creation_saves WHERE creation_id = ? AND user_id = ?', args: [id, currentUser.id] }),
          db.execute({ sql: 'SELECT rating FROM creation_ratings WHERE creation_id = ? AND user_id = ?', args: [id, currentUser.id] }),
        ]);
        if (likeR.rows.length > 0) viewerLikes.add(id);
        if (saveR.rows.length > 0) viewerSaves.add(id);
        if (rateR.rows.length > 0) userRating = Number(rateR.rows[0].rating);
      }
      return jsonResponse(request, env, {
        item: mapCreationSummary({ ...row, include_invite: isOwner || isCollab }, viewerLikes, viewerSaves, collaboratorsMap),
        userRating,
      });
    }

    if (!action && method === 'PATCH') {
      const denied = requireAuth();
      if (denied) return denied;
      const body = await readJsonBody(request);
      const existingRes = await db.execute({ sql: 'SELECT * FROM creations WHERE id = ?', args: [id] });
      if (existingRes.rows.length === 0) return jsonResponse(request, env, { error: 'Creation not found.' }, 404);
      const existing = existingRes.rows[0];
      const authorId = String(existing.author_id);
      const isOwner = authorId === currentUser.id;
      const isAdmin = currentUser.role === 'admin';
      const collabCheck = await db.execute({
        sql: 'SELECT 1 FROM creation_collaborators WHERE creation_id = ? AND user_id = ? LIMIT 1',
        args: [id, currentUser.id],
      });
      const isCollab = collabCheck.rows.length > 0;
      if (!isOwner && !isCollab && !isAdmin) {
        return jsonResponse(request, env, { error: 'Only the creator or collaborators can edit this project.' }, 403);
      }

      const title = body.title !== undefined ? String(body.title).trim() : String(existing.title);
      const description = body.description !== undefined ? String(body.description).trim() : String(existing.description);
      const tags = Array.isArray(body.tags)
        ? body.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 8)
        : JSON.parse(String(existing.tags || '[]'));
      let htmlCode = body.htmlCode !== undefined ? String(body.htmlCode) : String(existing.html_code);
      let cssCode = body.cssCode !== undefined ? String(body.cssCode) : String(existing.css_code);
      let jsCode = body.jsCode !== undefined ? String(body.jsCode) : String(existing.js_code);
      const applyMinify = Boolean(body.minify);
      const visibility = (isOwner || isAdmin) && ['public', 'private', 'invite'].includes(String(body.visibility))
        ? String(body.visibility)
        : String(existing.visibility);
      const inviteCode = visibility === 'invite'
        ? (isOwner || isAdmin ? (String(body.inviteCode || existing.invite_code || '').trim() || generateRandomId(100000, 999999)) : String(existing.invite_code || ''))
        : '';
      const customPageEnabled = (isOwner || isAdmin) && body.customPageEnabled !== undefined ? (body.customPageEnabled ? 1 : 0) : Number(existing.custom_page_enabled);
      const requestedAllowDownload = (isOwner || isAdmin) && body.allowDownload !== undefined ? Boolean(body.allowDownload) : Number(existing.allow_download) === 1;
      const validLicenses = new Set(COPYRIGHT_LICENSES.map((l) => l.id));
      const license = body.license !== undefined && validLicenses.has(body.license) ? String(body.license) : String(existing.license || 'cc_by');
      const licenseInfo = COPYRIGHT_LICENSES.find((l) => l.id === license);
      const copyrightCredit = body.license !== undefined
        ? (licenseInfo?.requiresCredit ? 1 : 0)
        : (body.copyrightCredit !== undefined ? (body.copyrightCredit ? 1 : 0) : Number(existing.copyright_credit));

      if (isDefaultStarterTemplate(htmlCode, cssCode, jsCode)) {
        return jsonResponse(request, env, { error: 'Cannot save the unmodified starter template.' }, 400);
      }
      if ((isOwner || isAdmin) && !requestedAllowDownload && !currentUser.isTrusted && !isAdmin) {
        return jsonResponse(request, env, { error: 'Blocking HTML downloads requires a Trusted Account.' }, 403);
      }

      let resolvedCollaborators = null;
      if ((isOwner || isAdmin) && body.collaboratorHandles !== undefined) {
        const collabResolution = await resolveCollaboratorHandles(db, authorId, body.collaboratorHandles);
        if (collabResolution.error) return jsonResponse(request, env, { error: collabResolution.error }, 400);
        resolvedCollaborators = collabResolution.collaborators;
      }

      const slug = slugifyProjectName(title);
      const dupSlug = await db.execute({ sql: 'SELECT id FROM creations WHERE slug = ? AND id != ? LIMIT 1', args: [slug, id] });
      if (dupSlug.rows.length > 0) return jsonResponse(request, env, { error: 'Another project already uses this name.' }, 409);

      const validation = validateSubmissionNoEval(htmlCode, cssCode, jsCode);
      if (!validation.valid) {
        return jsonResponse(request, env, { error: 'Syntax errors detected.', validationErrors: validation.errors }, 400);
      }

      const malware = scanForMalware(htmlCode, cssCode, jsCode);
      if (malware.flagged) {
        const flagId = await generateUniqueId(db, 'security_flags');
        await db.execute({
          sql: `INSERT INTO security_flags (id, user_id, project_title, reasons, snippet, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)`,
          args: [flagId, currentUser.id, title, JSON.stringify(malware.reasons), `${htmlCode}\n${jsCode}`.slice(0, 500), new Date().toISOString()],
        });
        await db.execute({ sql: 'UPDATE users SET is_flagged = 1, flag_reason = ? WHERE id = ?', args: [malware.reasons.join(' '), currentUser.id] });
        return jsonResponse(request, env, { error: 'Malware detected. Update blocked and account flagged.', malwareReasons: malware.reasons }, 403);
      }

      if (applyMinify) {
        const min = minifyCodeBundle(htmlCode, cssCode, jsCode);
        htmlCode = min.html;
        cssCode = min.css;
        jsCode = min.js;
      }

      const lineCount = countLines(htmlCode) + countLines(cssCode) + countLines(jsCode);
      const byteSize = utf8ByteLength(htmlCode + cssCode + jsCode);
      const now = new Date().toISOString();

      await db.execute({
        sql: `UPDATE creations SET title = ?, slug = ?, description = ?, tags = ?, html_code = ?, css_code = ?, js_code = ?,
              line_count = ?, byte_size = ?, minified = ?, visibility = ?, invite_code = ?, custom_page_enabled = ?,
              allow_download = ?, copyright_credit = ?, license = ?, updated_at = ? WHERE id = ?`,
        args: [
          title, slug, description, JSON.stringify(tags), htmlCode, cssCode, jsCode,
          lineCount, byteSize, applyMinify ? 1 : 0, visibility, inviteCode, customPageEnabled,
          requestedAllowDownload ? 1 : 0, copyrightCredit, license, now, id,
        ],
      });

      if (resolvedCollaborators !== null) {
        await db.execute({ sql: 'DELETE FROM creation_collaborators WHERE creation_id = ?', args: [id] });
        for (const collab of resolvedCollaborators) {
          await db.execute({
            sql: 'INSERT OR IGNORE INTO creation_collaborators (creation_id, user_id, created_at) VALUES (?, ?, ?)',
            args: [id, collab.id, now],
          });
        }
      }

      cacheInvalidatePrefix('feed:');
      const updated = await db.execute({
        sql: `SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
              FROM creations c JOIN users u ON u.id = c.author_id WHERE c.id = ?`,
        args: [id],
      });
      const collaboratorsMap = await fetchCollaboratorsMap(db, [id]);
      return jsonResponse(request, env, {
        item: mapCreationSummary({ ...updated.rows[0], include_invite: isOwner || isCollab || isAdmin }, undefined, undefined, collaboratorsMap),
      });
    }

    if (!action && method === 'DELETE') {
      const denied = requireAuth();
      if (denied) return denied;
      const existing = await db.execute({ sql: 'SELECT author_id FROM creations WHERE id = ?', args: [id] });
      if (existing.rows.length === 0) return jsonResponse(request, env, { error: 'Creation not found.' }, 404);
      if (String(existing.rows[0].author_id) !== currentUser.id && currentUser.role !== 'admin') {
        return jsonResponse(request, env, { error: 'Not authorized to delete this creation.' }, 403);
      }
      await db.execute({ sql: 'DELETE FROM creation_likes WHERE creation_id = ?', args: [id] });
      await db.execute({ sql: 'DELETE FROM creation_ratings WHERE creation_id = ?', args: [id] });
      await db.execute({ sql: 'DELETE FROM creation_saves WHERE creation_id = ?', args: [id] });
      await db.execute({ sql: 'DELETE FROM creation_collaborators WHERE creation_id = ?', args: [id] });
      await db.execute({ sql: 'DELETE FROM comments WHERE creation_id = ?', args: [id] });
      await db.execute({ sql: 'DELETE FROM creations WHERE id = ?', args: [id] });
      cacheInvalidatePrefix('feed:');
      return jsonResponse(request, env, { ok: true });
    }

    if (action === 'pin' && method === 'POST') {
      const denied = requireAuth();
      if (denied) return denied;
      const row = await db.execute({ sql: 'SELECT author_id, is_pinned FROM creations WHERE id = ?', args: [id] });
      if (row.rows.length === 0) return jsonResponse(request, env, { error: 'Creation not found.' }, 404);
      if (String(row.rows[0].author_id) !== currentUser.id) {
        return jsonResponse(request, env, { error: 'Only the creator can pin projects to their profile.' }, 403);
      }
      const nextPinned = Number(row.rows[0].is_pinned) === 1 ? 0 : 1;
      await db.execute({ sql: 'UPDATE creations SET is_pinned = ? WHERE id = ?', args: [nextPinned, id] });
      return jsonResponse(request, env, { isPinned: nextPinned === 1 });
    }

    if (action === 'like' && method === 'POST') {
      const denied = requireAuth();
      if (denied) return denied;
      const uid = currentUser.id;
      const existing = await db.execute({ sql: 'SELECT 1 FROM creation_likes WHERE creation_id = ? AND user_id = ?', args: [id, uid] });
      let liked = false;
      if (existing.rows.length > 0) {
        await db.execute({ sql: 'DELETE FROM creation_likes WHERE creation_id = ? AND user_id = ?', args: [id, uid] });
        await db.execute({ sql: 'UPDATE creations SET likes_count = MAX(0, likes_count - 1) WHERE id = ?', args: [id] });
      } else {
        await db.execute({ sql: 'INSERT INTO creation_likes (creation_id, user_id, created_at) VALUES (?, ?, ?)', args: [id, uid, new Date().toISOString()] });
        await db.execute({ sql: 'UPDATE creations SET likes_count = likes_count + 1 WHERE id = ?', args: [id] });
        liked = true;
      }
      const ownerRes = await db.execute({ sql: 'SELECT author_id, likes_count FROM creations WHERE id = ?', args: [id] });
      if (ownerRes.rows.length > 0) await recomputeTrustedStatus(db, String(ownerRes.rows[0].author_id));
      cacheInvalidatePrefix('feed:');
      return jsonResponse(request, env, { liked, likesCount: Number(ownerRes.rows[0]?.likes_count ?? 0) });
    }

    if (action === 'save' && method === 'POST') {
      const denied = requireAuth();
      if (denied) return denied;
      const uid = currentUser.id;
      const existing = await db.execute({ sql: 'SELECT 1 FROM creation_saves WHERE creation_id = ? AND user_id = ?', args: [id, uid] });
      let saved = false;
      if (existing.rows.length > 0) {
        await db.execute({ sql: 'DELETE FROM creation_saves WHERE creation_id = ? AND user_id = ?', args: [id, uid] });
      } else {
        await db.execute({ sql: 'INSERT INTO creation_saves (creation_id, user_id, created_at) VALUES (?, ?, ?)', args: [id, uid, new Date().toISOString()] });
        saved = true;
      }
      return jsonResponse(request, env, { saved });
    }

    if (action === 'rate' && method === 'POST') {
      const denied = requireAuth();
      if (denied) return denied;
      const body = await readJsonBody(request);
      const uid = currentUser.id;
      const rating = Math.round(Number(body.rating));
      if (rating < 1 || rating > 5) return jsonResponse(request, env, { error: 'Rating must be between 1 and 5.' }, 400);

      const creationRes = await db.execute({ sql: 'SELECT author_id FROM creations WHERE id = ? LIMIT 1', args: [id] });
      if (creationRes.rows.length === 0) return jsonResponse(request, env, { error: 'Creation not found.' }, 404);
      const collabRes = await db.execute({ sql: 'SELECT 1 FROM creation_collaborators WHERE creation_id = ? AND user_id = ? LIMIT 1', args: [id, uid] });
      if (String(creationRes.rows[0].author_id) === uid || collabRes.rows.length > 0) {
        return jsonResponse(request, env, { error: 'Publishers and collaborators cannot rate their own projects.' }, 403);
      }

      const prev = await db.execute({ sql: 'SELECT rating FROM creation_ratings WHERE creation_id = ? AND user_id = ?', args: [id, uid] });
      const now = new Date().toISOString();
      if (prev.rows.length > 0) {
        const oldRating = Number(prev.rows[0].rating);
        await db.execute({ sql: 'UPDATE creation_ratings SET rating = ?, created_at = ? WHERE creation_id = ? AND user_id = ?', args: [rating, now, id, uid] });
        await db.execute({ sql: 'UPDATE creations SET rating_sum = rating_sum - ? + ? WHERE id = ?', args: [oldRating, rating, id] });
      } else {
        await db.execute({ sql: 'INSERT INTO creation_ratings (creation_id, user_id, rating, created_at) VALUES (?, ?, ?, ?)', args: [id, uid, rating, now] });
        await db.execute({ sql: 'UPDATE creations SET rating_sum = rating_sum + ?, rating_count = rating_count + 1 WHERE id = ?', args: [rating, id] });
      }

      const updated = await db.execute({ sql: 'SELECT author_id, rating_sum, rating_count FROM creations WHERE id = ?', args: [id] });
      if (updated.rows.length > 0) await recomputeTrustedStatus(db, String(updated.rows[0].author_id));
      const rSum = Number(updated.rows[0]?.rating_sum ?? 0);
      const rCnt = Number(updated.rows[0]?.rating_count ?? 0);
      cacheInvalidatePrefix('feed:');
      return jsonResponse(request, env, {
        userRating: rating,
        avgRating: rCnt > 0 ? Number((rSum / rCnt).toFixed(1)) : 0,
        ratingCount: rCnt,
      });
    }

    if (action === 'comments' && method === 'GET') {
      const uid = currentUser?.id || '';
      const rows = await db.execute({
        sql: `SELECT cm.*, u.username, u.avatar_url, u.is_trusted
              FROM comments cm JOIN users u ON u.id = cm.user_id
              WHERE cm.creation_id = ? AND u.is_banned = 0
              AND cm.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
              ORDER BY cm.created_at DESC`,
        args: [id, uid],
      });
      return jsonResponse(request, env, {
        comments: rows.rows.map((r) => ({
          id: String(r.id),
          creationId: String(r.creation_id),
          userId: String(r.user_id),
          username: String(r.username),
          avatarUrl: String(r.avatar_url || ''),
          isTrusted: Number(r.is_trusted) === 1,
          body: String(r.body),
          createdAt: String(r.created_at),
        })),
      });
    }

    if (action === 'comments' && method === 'POST') {
      const denied = requireAuth();
      if (denied) return denied;
      const bodyObj = await readJsonBody(request);
      const body = String(bodyObj.body || '').trim();
      if (body.length < 1 || body.length > 600) {
        return jsonResponse(request, env, { error: 'Comment must be 1 to 600 characters.' }, 400);
      }

      const lastRes = await db.execute({
        sql: 'SELECT created_at FROM comments WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
        args: [currentUser.id],
      });
      if (lastRes.rows.length > 0) {
        const elapsed = Date.now() - Date.parse(String(lastRes.rows[0].created_at));
        if (Number.isFinite(elapsed) && elapsed < COMMENT_COOLDOWN_MS) {
          const retryAfterSeconds = Math.max(1, Math.ceil((COMMENT_COOLDOWN_MS - elapsed) / 1000));
          return jsonResponse(request, env, { error: `Please wait ${retryAfterSeconds}s before posting another comment.`, retryAfterSeconds }, 429);
        }
      }

      const commentId = await generateUniqueId(db, 'comments');
      const now = new Date().toISOString();
      await db.execute({ sql: 'INSERT INTO comments (id, creation_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)', args: [commentId, id, currentUser.id, body, now] });
      await db.execute({ sql: 'UPDATE creations SET comments_count = comments_count + 1 WHERE id = ?', args: [id] });
      cacheInvalidatePrefix('feed:');
      return jsonResponse(request, env, {
        comment: {
          id: commentId,
          creationId: id,
          userId: currentUser.id,
          username: currentUser.username,
          avatarUrl: currentUser.avatarUrl,
          isTrusted: currentUser.isTrusted,
          body,
          createdAt: now,
        },
      }, 201);
    }
  }

  const commentDelMatch = pathname.match(/^\/api\/comments\/([^/]+)$/);
  if (commentDelMatch && method === 'DELETE') {
    const denied = requireAuth();
    if (denied) return denied;
    const cid = decodeURIComponent(commentDelMatch[1]);
    const row = await db.execute({ sql: 'SELECT user_id, creation_id FROM comments WHERE id = ?', args: [cid] });
    if (row.rows.length === 0) return jsonResponse(request, env, { error: 'Comment not found.' }, 404);
    if (String(row.rows[0].user_id) !== currentUser.id && currentUser.role !== 'admin') {
      return jsonResponse(request, env, { error: 'Not authorized.' }, 403);
    }
    await db.execute({ sql: 'DELETE FROM comments WHERE id = ?', args: [cid] });
    await db.execute({ sql: 'UPDATE creations SET comments_count = MAX(0, comments_count - 1) WHERE id = ?', args: [String(row.rows[0].creation_id)] });
    cacheInvalidatePrefix('feed:');
    return jsonResponse(request, env, { ok: true });
  }

  // --- Users, Resolve, Profiles, Follow, Block ---
  if (pathname === '/api/users/resolve' && method === 'GET') {
    const denied = requireAuth();
    if (denied) return denied;
    const handle = String(url.searchParams.get('handle') || '').trim().replace(/^@+/, '').toLowerCase();
    if (!handle) return jsonResponse(request, env, { error: 'Enter a creator @handle.' }, 400);
    const uRes = await db.execute({
      sql: 'SELECT id, username, avatar_url, is_trusted FROM users WHERE username_lower = ? AND is_banned = 0 LIMIT 1',
      args: [handle],
    });
    if (uRes.rows.length === 0) return jsonResponse(request, env, { error: `Creator @${handle} not found.` }, 404);
    const row = uRes.rows[0];
    if (String(row.id) === currentUser.id) return jsonResponse(request, env, { error: 'You are already the publisher of this creation.' }, 400);
    return jsonResponse(request, env, {
      user: {
        id: String(row.id),
        username: String(row.username),
        avatarUrl: String(row.avatar_url || ''),
        isTrusted: Number(row.is_trusted) === 1,
      },
    });
  }

  const userActionMatch = pathname.match(/^\/api\/users\/([^/]+)\/(follow|block)$/);
  if (userActionMatch && method === 'POST') {
    const denied = requireAuth();
    if (denied) return denied;
    const targetId = decodeURIComponent(userActionMatch[1]);
    const action = userActionMatch[2];
    const uid = currentUser.id;
    if (targetId === uid) return jsonResponse(request, env, { error: `Cannot ${action} yourself.` }, 400);

    if (action === 'follow') {
      const existing = await db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [uid, targetId] });
      let following = false;
      if (existing.rows.length > 0) {
        await db.execute({ sql: 'DELETE FROM follows WHERE follower_id = ? AND following_id = ?', args: [uid, targetId] });
      } else {
        await db.execute({ sql: 'INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)', args: [uid, targetId, new Date().toISOString()] });
        following = true;
      }
      const mutual = await db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [targetId, uid] });
      return jsonResponse(request, env, { following, isFriend: following && mutual.rows.length > 0 });
    }

    const existing = await db.execute({ sql: 'SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?', args: [uid, targetId] });
    let blocked = false;
    if (existing.rows.length > 0) {
      await db.execute({ sql: 'DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', args: [uid, targetId] });
    } else {
      await db.execute({ sql: 'INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)', args: [uid, targetId, new Date().toISOString()] });
      await db.execute({ sql: 'DELETE FROM follows WHERE (follower_id = ? AND following_id = ?) OR (follower_id = ? AND following_id = ?)', args: [uid, targetId, targetId, uid] });
      blocked = true;
    }
    cacheInvalidatePrefix('feed:');
    return jsonResponse(request, env, { blocked });
  }

  const profileMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
  if (profileMatch && method === 'GET') {
    const username = decodeURIComponent(profileMatch[1]).toLowerCase();
    const userRes = await db.execute({ sql: 'SELECT * FROM users WHERE username_lower = ? AND is_banned = 0 LIMIT 1', args: [username] });
    if (userRes.rows.length === 0) return jsonResponse(request, env, { error: 'Creator not found.' }, 404);
    const profileUser = mapUserRow(userRes.rows[0]);
    const viewerId = currentUser?.id || null;
    const isOwner = viewerId === profileUser.id;

    const [followersRes, followingRes, creationsRes] = await Promise.all([
      db.execute({ sql: 'SELECT COUNT(*) as cnt FROM follows WHERE following_id = ?', args: [profileUser.id] }),
      db.execute({ sql: 'SELECT COUNT(*) as cnt FROM follows WHERE follower_id = ?', args: [profileUser.id] }),
      db.execute({
        sql: `SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
              FROM creations c JOIN users u ON u.id = c.author_id
              WHERE c.author_id = ? ${isOwner || currentUser?.role === 'admin' ? '' : "AND c.visibility = 'public'"}
              ORDER BY c.is_pinned DESC, c.created_at DESC`,
        args: [profileUser.id],
      }),
    ]);

    let isFollowing = false;
    let followsViewer = false;
    let isBlocked = false;
    if (viewerId && !isOwner) {
      const [f1, f2, blk] = await Promise.all([
        db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [viewerId, profileUser.id] }),
        db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [profileUser.id, viewerId] }),
        db.execute({ sql: 'SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?', args: [viewerId, profileUser.id] }),
      ]);
      isFollowing = f1.rows.length > 0;
      followsViewer = f2.rows.length > 0;
      isBlocked = blk.rows.length > 0;
    }

    const followersCount = profileUser.hideFollowerCount && !isOwner ? null : Number(followersRes.rows[0]?.cnt ?? 0);
    const followingCount = Number(followingRes.rows[0]?.cnt ?? 0);
    const creationIds = creationsRes.rows.map((r) => String(r.id));
    const collaboratorsMap = await fetchCollaboratorsMap(db, creationIds);
    const projects = creationsRes.rows.map((r) => mapCreationSummary({ ...r, include_invite: isOwner }, undefined, undefined, collaboratorsMap));

    return jsonResponse(request, env, {
      profile: {
        id: profileUser.id,
        username: profileUser.username,
        avatarUrl: profileUser.avatarUrl,
        bio: profileUser.bio,
        isTrusted: profileUser.isTrusted,
        hideFollowerCount: profileUser.hideFollowerCount,
        dmPolicy: profileUser.dmPolicy,
        followersCount,
        followingCount,
        isFollowing,
        isFriend: isFollowing && followsViewer,
        isBlocked,
      },
      pinnedProjects: projects.filter((p) => p.isPinned),
      projects,
    });
  }

  // --- Direct Messages ---
  if (pathname === '/api/messages/threads' && method === 'GET') {
    const denied = requireAuth();
    if (denied) return denied;
    const uid = currentUser.id;
    const [acceptedReqRes, msgPeersRes] = await Promise.all([
      db.execute({
        sql: `SELECT CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS peer_id FROM dm_requests WHERE (sender_id = ? OR recipient_id = ?) AND status = 'accepted'`,
        args: [uid, uid, uid],
      }),
      db.execute({
        sql: `SELECT DISTINCT CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS peer_id FROM messages WHERE sender_id = ? OR recipient_id = ?`,
        args: [uid, uid, uid],
      }),
    ]);

    const peerIds = Array.from(new Set([...acceptedReqRes.rows.map((r) => String(r.peer_id)), ...msgPeersRes.rows.map((r) => String(r.peer_id))])).filter((id) => id && id !== uid);
    if (peerIds.length === 0) return jsonResponse(request, env, { contacts: [] });

    const placeholders = peerIds.map(() => '?').join(',');
    const usersRes = await db.execute({
      sql: `SELECT id, username, avatar_url, is_trusted, dm_policy FROM users
            WHERE id IN (${placeholders}) AND is_banned = 0
            AND id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
            AND id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)
            ORDER BY username_lower ASC`,
      args: [...peerIds, uid, uid],
    });
    const [followsOut, followsIn] = await Promise.all([
      db.execute({ sql: 'SELECT following_id FROM follows WHERE follower_id = ?', args: [uid] }),
      db.execute({ sql: 'SELECT follower_id FROM follows WHERE following_id = ?', args: [uid] }),
    ]);
    const outSet = new Set(followsOut.rows.map((r) => String(r.following_id)));
    const inSet = new Set(followsIn.rows.map((r) => String(r.follower_id)));

    return jsonResponse(request, env, {
      contacts: usersRes.rows.map((u) => {
        const id = String(u.id);
        const isFollowing = outSet.has(id);
        const followsMe = inSet.has(id);
        return {
          id,
          username: String(u.username),
          avatarUrl: String(u.avatar_url || ''),
          isTrusted: Number(u.is_trusted) === 1,
          dmPolicy: String(u.dm_policy || 'everyone'),
          isFollowing,
          isFriend: isFollowing && followsMe,
        };
      }),
    });
  }

  if (pathname === '/api/messages/search' && method === 'GET') {
    const denied = requireAuth();
    if (denied) return denied;
    const uid = currentUser.id;
    const rawQuery = String(url.searchParams.get('q') || '').trim().replace(/^[@#]/, '').toLowerCase();
    if (!rawQuery) return jsonResponse(request, env, { error: 'Enter an exact @username or Account ID.' }, 400);

    const userRes = await db.execute({
      sql: `SELECT id, username, avatar_url, is_trusted, dm_policy FROM users
            WHERE (id = ? OR username_lower = ?) AND id != ? AND is_banned = 0
            AND id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
            AND id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)
            LIMIT 1`,
      args: [rawQuery, rawQuery, uid, uid, uid],
    });
    if (userRes.rows.length === 0) return jsonResponse(request, env, { error: 'No creator found matching that exact handle or Account ID.' }, 404);

    const peer = userRes.rows[0];
    const peerId = String(peer.id);
    const reqRes = await db.execute({
      sql: `SELECT id, sender_id, recipient_id, status FROM dm_requests WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?) LIMIT 1`,
      args: [uid, peerId, peerId, uid],
    });
    const existingReq = reqRes.rows[0];
    return jsonResponse(request, env, {
      match: {
        id: peerId,
        username: String(peer.username),
        avatarUrl: String(peer.avatar_url || ''),
        isTrusted: Number(peer.is_trusted) === 1,
        dmPolicy: String(peer.dm_policy || 'everyone'),
        requestStatus: existingReq ? String(existingReq.status) : 'none',
        requestDirection: existingReq ? (String(existingReq.sender_id) === uid ? 'outgoing' : 'incoming') : null,
        requestId: existingReq ? String(existingReq.id) : null,
      },
    });
  }

  if (pathname === '/api/messages/requests' && method === 'GET') {
    const denied = requireAuth();
    if (denied) return denied;
    const uid = currentUser.id;
    const rows = await db.execute({
      sql: `SELECT r.*,
              CASE WHEN r.sender_id = ? THEN u_rec.id ELSE u_snd.id END AS peer_id,
              CASE WHEN r.sender_id = ? THEN u_rec.username ELSE u_snd.username END AS peer_username,
              CASE WHEN r.sender_id = ? THEN u_rec.avatar_url ELSE u_snd.avatar_url END AS peer_avatar_url,
              CASE WHEN r.sender_id = ? THEN u_rec.is_trusted ELSE u_snd.is_trusted END AS peer_trusted
            FROM dm_requests r
            JOIN users u_snd ON u_snd.id = r.sender_id
            JOIN users u_rec ON u_rec.id = r.recipient_id
            WHERE (r.sender_id = ? OR r.recipient_id = ?) AND r.status = 'pending'
            ORDER BY r.created_at DESC`,
      args: [uid, uid, uid, uid, uid, uid],
    });
    return jsonResponse(request, env, {
      requests: rows.rows.map((r) => ({
        id: String(r.id),
        senderId: String(r.sender_id),
        recipientId: String(r.recipient_id),
        peerId: String(r.peer_id),
        peerUsername: String(r.peer_username),
        peerAvatarUrl: String(r.peer_avatar_url || ''),
        peerTrusted: Number(r.peer_trusted) === 1,
        direction: String(r.sender_id) === uid ? 'outgoing' : 'incoming',
        status: String(r.status),
        createdAt: String(r.created_at),
      })),
    });
  }

  if (pathname === '/api/messages/requests' && method === 'POST') {
    const denied = requireAuth();
    if (denied) return denied;
    const body = await readJsonBody(request);
    const uid = currentUser.id;
    const recipientId = String(body.recipientId || '').trim();
    if (!recipientId || recipientId === uid) return jsonResponse(request, env, { error: 'Valid recipient ID required.' }, 400);

    const peerRes = await db.execute({ sql: 'SELECT dm_policy, is_banned FROM users WHERE id = ? LIMIT 1', args: [recipientId] });
    if (peerRes.rows.length === 0 || Number(peerRes.rows[0].is_banned) === 1) return jsonResponse(request, env, { error: 'Creator not found.' }, 404);

    const blk = await db.execute({
      sql: 'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)',
      args: [uid, recipientId, recipientId, uid],
    });
    if (blk.rows.length > 0) return jsonResponse(request, env, { error: 'Cannot request DMs with a blocked user.' }, 403);

    const policy = String(peerRes.rows[0].dm_policy || 'everyone');
    if (policy === 'open') return jsonResponse(request, env, { status: 'accepted', openDm: true, id: `open-${recipientId}` });
    if (policy === 'disabled') return jsonResponse(request, env, { error: 'This creator has disabled direct messages.' }, 403);
    if (policy === 'followers') {
      const f = await db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [uid, recipientId] });
      if (f.rows.length === 0) return jsonResponse(request, env, { error: 'This creator only accepts DM requests from followers.' }, 403);
    }
    if (policy === 'friends') {
      const [f1, f2] = await Promise.all([
        db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [uid, recipientId] }),
        db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [recipientId, uid] }),
      ]);
      if (f1.rows.length === 0 || f2.rows.length === 0) return jsonResponse(request, env, { error: 'This creator only accepts DM requests from mutual friends.' }, 403);
    }

    const existing = await db.execute({
      sql: `SELECT id, status FROM dm_requests WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?) LIMIT 1`,
      args: [uid, recipientId, recipientId, uid],
    });
    const now = new Date().toISOString();
    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      const st = String(row.status);
      if (st === 'accepted' || st === 'pending') return jsonResponse(request, env, { status: st, id: String(row.id) });
      await db.execute({ sql: `UPDATE dm_requests SET sender_id = ?, recipient_id = ?, status = 'pending', updated_at = ? WHERE id = ?`, args: [uid, recipientId, now, String(row.id)] });
      return jsonResponse(request, env, { status: 'pending', id: String(row.id) }, 201);
    }

    const reqId = await generateUniqueId(db, 'dm_requests');
    await db.execute({ sql: `INSERT INTO dm_requests (id, sender_id, recipient_id, status, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?)`, args: [reqId, uid, recipientId, now, now] });
    return jsonResponse(request, env, { status: 'pending', id: reqId }, 201);
  }

  const dmRespondMatch = pathname.match(/^\/api\/messages\/requests\/([^/]+)\/respond$/);
  if (dmRespondMatch && method === 'POST') {
    const denied = requireAuth();
    if (denied) return denied;
    const body = await readJsonBody(request);
    const requestId = decodeURIComponent(dmRespondMatch[1]);
    const action = body.action === 'accept' ? 'accepted' : 'declined';
    const rowRes = await db.execute({ sql: 'SELECT recipient_id FROM dm_requests WHERE id = ? LIMIT 1', args: [requestId] });
    if (rowRes.rows.length === 0) return jsonResponse(request, env, { error: 'DM request not found.' }, 404);
    if (String(rowRes.rows[0].recipient_id) !== currentUser.id) return jsonResponse(request, env, { error: 'Only the recipient can respond to this DM request.' }, 403);
    await db.execute({ sql: 'UPDATE dm_requests SET status = ?, updated_at = ? WHERE id = ?', args: [action, new Date().toISOString(), requestId] });
    return jsonResponse(request, env, { ok: true, status: action });
  }

  const msgPeerMatch = pathname.match(/^\/api\/messages\/([^/]+)$/);
  if (msgPeerMatch) {
    const denied = requireAuth();
    if (denied) return denied;
    const uid = currentUser.id;
    const peerId = decodeURIComponent(msgPeerMatch[1]);

    if (method === 'GET') {
      const blk = await db.execute({
        sql: 'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)',
        args: [uid, peerId, peerId, uid],
      });
      if (blk.rows.length > 0) return jsonResponse(request, env, { error: 'Messaging is unavailable because a user block is active.' }, 403);
      const rows = await db.execute({
        sql: `SELECT * FROM messages WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?) ORDER BY created_at ASC LIMIT 120`,
        args: [uid, peerId, peerId, uid],
      });
      return jsonResponse(request, env, {
        messages: rows.rows.map((r) => ({
          id: String(r.id),
          senderId: String(r.sender_id),
          recipientId: String(r.recipient_id),
          body: String(r.body),
          isHtml: Number(r.is_html) === 1,
          format: String(r.message_format || (Number(r.is_html) === 1 ? 'html' : 'text')),
          createdAt: String(r.created_at),
        })),
      });
    }

    if (method === 'POST') {
      const reqBody = await readJsonBody(request);
      const body = String(reqBody.body || '').trim();
      const format = reqBody.format === 'markdown' || reqBody.format === 'gif' || reqBody.format === 'html'
        ? reqBody.format
        : reqBody.isHtml ? 'html' : 'text';
      const isHtml = format === 'html';
      if (!body || body.length > 4000) return jsonResponse(request, env, { error: 'Message must be 1 to 4000 characters.' }, 400);
      if (format === 'gif' && !/^https:\/\/[^\s<>"']+$/i.test(body)) return jsonResponse(request, env, { error: 'GIF URL must be a valid https:// link.' }, 400);

      const peerRes = await db.execute({ sql: 'SELECT dm_policy, is_banned FROM users WHERE id = ? LIMIT 1', args: [peerId] });
      if (peerRes.rows.length === 0 || Number(peerRes.rows[0].is_banned) === 1) return jsonResponse(request, env, { error: 'Recipient not found.' }, 404);

      const blk = await db.execute({
        sql: 'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)',
        args: [uid, peerId, peerId, uid],
      });
      if (blk.rows.length > 0) return jsonResponse(request, env, { error: 'Cannot message a blocked user.' }, 403);

      const policy = String(peerRes.rows[0].dm_policy || 'everyone');
      if (policy === 'disabled') return jsonResponse(request, env, { error: 'This creator has disabled direct messages.' }, 403);
      if (policy !== 'open') {
        const [acceptedReq, prevMsg] = await Promise.all([
          db.execute({
            sql: `SELECT 1 FROM dm_requests WHERE ((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)) AND status = 'accepted' LIMIT 1`,
            args: [uid, peerId, peerId, uid],
          }),
          db.execute({
            sql: `SELECT 1 FROM messages WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?) LIMIT 1`,
            args: [uid, peerId, peerId, uid],
          }),
        ]);
        if (acceptedReq.rows.length === 0 && prevMsg.rows.length === 0) {
          return jsonResponse(request, env, { error: 'This creator must accept your DM request before you can message them.' }, 403);
        }
      }
      if (policy === 'followers') {
        const f = await db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [uid, peerId] });
        if (f.rows.length === 0) return jsonResponse(request, env, { error: 'This creator only accepts DMs from followers.' }, 403);
      }
      if (policy === 'friends') {
        const [f1, f2] = await Promise.all([
          db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [uid, peerId] }),
          db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [peerId, uid] }),
        ]);
        if (f1.rows.length === 0 || f2.rows.length === 0) return jsonResponse(request, env, { error: 'This creator only accepts DMs from mutual friends.' }, 403);
      }
      if (isHtml && scanForMalware(body, '', '').flagged) {
        return jsonResponse(request, env, { error: 'HTML message blocked by security scanner.' }, 400);
      }

      const id = await generateUniqueId(db, 'messages');
      const now = new Date().toISOString();
      await db.execute({
        sql: 'INSERT INTO messages (id, sender_id, recipient_id, body, is_html, message_format, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [id, uid, peerId, body, isHtml ? 1 : 0, format, now],
      });
      return jsonResponse(request, env, { message: { id, senderId: uid, recipientId: peerId, body, isHtml, format, createdAt: now } }, 201);
    }
  }

  // --- Community Reports ---
  if (pathname === '/api/reports' && method === 'POST') {
    const denied = requireAuth();
    if (denied) return denied;
    const body = await readJsonBody(request);
    const targetType = ['creation', 'user', 'comment'].includes(String(body.targetType)) ? String(body.targetType) : 'creation';
    const targetId = String(body.targetId || '').trim();
    const reason = String(body.reason || '').trim();
    if (!targetId || reason.length < 4) return jsonResponse(request, env, { error: 'Please include a target and reason for the report.' }, 400);
    const id = await generateUniqueId(db, 'reports');
    await db.execute({
      sql: `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)`,
      args: [id, currentUser.id, targetType, targetId, reason.slice(0, 500), new Date().toISOString()],
    });
    return jsonResponse(request, env, { ok: true, id }, 201);
  }

  // --- Admin Moderation ---
  if (pathname === '/api/admin/overview' && method === 'GET') {
    const denied = requireAdmin();
    if (denied) return denied;
    const [usersRes, reportsRes, flagsRes, creationsRes] = await Promise.all([
      db.execute('SELECT * FROM users ORDER BY created_at DESC'),
      db.execute('SELECT r.*, u.username as reporter_username FROM reports r LEFT JOIN users u ON u.id = r.reporter_id ORDER BY r.created_at DESC'),
      db.execute('SELECT f.*, u.username as author_username FROM security_flags f LEFT JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC'),
      db.execute('SELECT c.id, c.title, c.author_id, u.username as author_username, c.visibility, c.is_featured, c.views_count, c.likes_count, c.created_at FROM creations c JOIN users u ON u.id = c.author_id ORDER BY c.created_at DESC LIMIT 100'),
    ]);
    return jsonResponse(request, env, {
      users: usersRes.rows.map((u) => ({ ...mapUserRow(u), flagReason: String(u.flag_reason || '') })),
      reports: reportsRes.rows.map((r) => ({
        id: String(r.id),
        reporterId: String(r.reporter_id),
        reporterUsername: String(r.reporter_username || 'unknown'),
        targetType: String(r.target_type),
        targetId: String(r.target_id),
        reason: String(r.reason),
        status: String(r.status),
        createdAt: String(r.created_at),
      })),
      securityFlags: flagsRes.rows.map((f) => ({
        id: String(f.id),
        userId: String(f.user_id),
        username: String(f.author_username || 'unknown'),
        projectTitle: String(f.project_title),
        reasons: JSON.parse(String(f.reasons || '[]')),
        snippet: String(f.snippet || ''),
        status: String(f.status),
        createdAt: String(f.created_at),
      })),
      creations: creationsRes.rows.map((c) => ({
        id: String(c.id),
        title: String(c.title),
        authorId: String(c.author_id),
        authorUsername: String(c.author_username),
        visibility: String(c.visibility),
        isFeatured: Number(c.is_featured) === 1,
        viewsCount: Number(c.views_count || 0),
        likesCount: Number(c.likes_count || 0),
        createdAt: String(c.created_at),
      })),
    });
  }

  const adminUserMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/(ban|verify-email|clear-flag)$/);
  if (adminUserMatch && method === 'POST') {
    const denied = requireAdmin();
    if (denied) return denied;
    const id = decodeURIComponent(adminUserMatch[1]);
    const action = adminUserMatch[2];
    if (action === 'ban') {
      const target = await db.execute({ sql: 'SELECT role, is_banned FROM users WHERE id = ?', args: [id] });
      if (target.rows.length === 0) return jsonResponse(request, env, { error: 'User not found.' }, 404);
      if (String(target.rows[0].role) === 'admin') return jsonResponse(request, env, { error: 'Cannot ban admin account.' }, 400);
      const nextBanned = Number(target.rows[0].is_banned) === 1 ? 0 : 1;
      await db.execute({ sql: 'UPDATE users SET is_banned = ? WHERE id = ?', args: [nextBanned, id] });
      if (nextBanned === 1) await db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [id] });
      cacheInvalidatePrefix('feed:');
      return jsonResponse(request, env, { isBanned: nextBanned === 1 });
    }
    if (action === 'verify-email') {
      await db.execute({ sql: 'UPDATE users SET email_verified = 1, verification_requested = 0 WHERE id = ?', args: [id] });
      const stats = await recomputeTrustedStatus(db, id);
      cacheInvalidatePrefix('feed:');
      return jsonResponse(request, env, { emailVerified: true, isTrusted: stats.isTrusted, positiveCount: stats.positiveCount });
    }
    await db.execute({ sql: "UPDATE users SET is_flagged = 0, flag_reason = '' WHERE id = ?", args: [id] });
    await db.execute({ sql: "UPDATE security_flags SET status = 'reviewed' WHERE user_id = ?", args: [id] });
    return jsonResponse(request, env, { ok: true });
  }

  const adminFeatureMatch = pathname.match(/^\/api\/admin\/creations\/([^/]+)\/feature$/);
  if (adminFeatureMatch && method === 'POST') {
    const denied = requireAdmin();
    if (denied) return denied;
    const id = decodeURIComponent(adminFeatureMatch[1]);
    const cur = await db.execute({ sql: 'SELECT is_featured FROM creations WHERE id = ?', args: [id] });
    if (cur.rows.length === 0) return jsonResponse(request, env, { error: 'Creation not found.' }, 404);
    const next = Number(cur.rows[0].is_featured) === 1 ? 0 : 1;
    await db.execute({ sql: 'UPDATE creations SET is_featured = ? WHERE id = ?', args: [next, id] });
    cacheInvalidatePrefix('feed:');
    return jsonResponse(request, env, { isFeatured: next === 1 });
  }

  const adminReportMatch = pathname.match(/^\/api\/admin\/reports\/([^/]+)\/resolve$/);
  if (adminReportMatch && method === 'POST') {
    const denied = requireAdmin();
    if (denied) return denied;
    const id = decodeURIComponent(adminReportMatch[1]);
    const body = await readJsonBody(request);
    const action = String(body.action || 'dismiss');
    await db.execute({ sql: 'UPDATE reports SET status = ? WHERE id = ?', args: [action === 'dismiss' ? 'dismissed' : 'resolved', id] });
    return jsonResponse(request, env, { ok: true });
  }

  return jsonResponse(request, env, { error: 'API endpoint not found.' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handleRequest(request, env, ctx);
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return jsonResponse(
        request,
        env,
        { error: status < 500 || status === 503 ? err.message : 'Internal worker error.' },
        status
      );
    }
  },
};
