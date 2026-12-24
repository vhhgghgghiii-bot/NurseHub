// In-memory session token holder (never stored in localStorage/sessionStorage for security)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

export function getSavedLanguage(): 'en' | 'ar' | null {
  try {
    const val = window.localStorage.getItem('studyhub_lang');
    return val === 'ar' || val === 'en' ? val : null;
  } catch {
    return null;
  }
}

export function saveLanguage(lang: 'en' | 'ar'): void {
  try {
    window.localStorage.setItem('studyhub_lang', lang);
  } catch {
    // ignore
  }
}

export async function apiRequest<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'StudyHub');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const isFormData = options.body instanceof FormData;
  if (!isFormData && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...options, headers, credentials: 'include' });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    if (
      res.status === 401 &&
      !url.includes('/api/auth/login') &&
      !url.includes('/api/auth/me') &&
      !url.includes('/api/auth/register')
    ) {
      unauthorizedHandler?.();
    }
    const errMsg = data && typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export async function fetchProtectedBlobUrl(url: string): Promise<string> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'StudyHub');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(url, { headers, credentials: 'include' });
  if (!res.ok) {
    throw new Error('Unable to access protected file');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatRelativeTime(iso: string, lang: 'en' | 'ar'): string {
  const date = new Date(iso);
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return lang === 'ar' ? 'الآن' : 'Just now';
  if (diffSec < 3600) {
    const m = Math.floor(diffSec / 60);
    return lang === 'ar' ? `منذ ${m} د` : `${m}m ago`;
  }
  if (diffSec < 86400) {
    const h = Math.floor(diffSec / 3600);
    return lang === 'ar' ? `منذ ${h} س` : `${h}h ago`;
  }
  return date.toLocaleDateString(lang === 'ar' ? 'ar-IQ' : 'en-GB', {
    month: 'short',
    day: 'numeric',
  });
}
