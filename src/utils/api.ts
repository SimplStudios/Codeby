let memorySessionToken: string | null = null;

export function setMemorySessionToken(token: string | null): void {
  memorySessionToken = token;
}

const DEFAULT_PRODUCTION_WORKER_URL = 'https://codeby.simplstudios.workers.dev';

export function resolveApiBase(
  envApiBase?: string,
  hostname?: string
): string {
  const configured = String(
    envApiBase ??
      ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || '')
  )
    .trim()
    .replace(/\/+$/, '');
  if (configured) return configured;

  const host =
    hostname ??
    (typeof window !== 'undefined' && window.location ? window.location.hostname : '');
  if (host === 'codeby.pages.dev' || host.endsWith('.codeby.pages.dev')) {
    return DEFAULT_PRODUCTION_WORKER_URL;
  }
  return '';
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'CodebyApp');
  if (memorySessionToken) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }

  const apiBase = resolveApiBase();
  const targetUrl = apiBase && url.startsWith('/') ? `${apiBase}${url}` : url;
  const res = await fetch(targetUrl, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { error: text || 'Unexpected response' };
  }

  if (!res.ok) {
    const err = new Error(String(data.error || `Request failed (${res.status})`)) as Error & {
      status?: number;
      data?: Record<string, unknown>;
    };
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data as T;
}
