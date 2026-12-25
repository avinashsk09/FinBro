// Lightweight, cookieless, privacy-first analytics & error tracker for FinBro.
// Never logs passwords, tokens, raw bank SMS/PDF text, or financial amounts.

export type TrackedEvent = {
  name: string;
  ts: string;
  path: string;
  meta?: Record<string, string | number | boolean>;
};

export type TrackedError = {
  message: string;
  source?: string;
  ts: string;
  path: string;
};

const MAX_ITEMS = 50;
const EVENTS_KEY = 'finbro_analytics_events';
const ERRORS_KEY = 'finbro_error_log';

function readList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeList<T>(key: string, items: T[]) {
  try {
    localStorage.setItem(key, JSON.stringify(items.slice(-MAX_ITEMS)));
  } catch {
    // Ignore storage quota errors
  }
}

export function trackEvent(name: string, meta?: Record<string, string | number | boolean>) {
  const entry: TrackedEvent = {
    name,
    ts: new Date().toISOString(),
    path: typeof window !== 'undefined' ? window.location.pathname : '/',
    ...(meta ? { meta } : {}),
  };
  const items = readList<TrackedEvent>(EVENTS_KEY);
  items.push(entry);
  writeList(EVENTS_KEY, items);
}

export function trackPageView(path: string) {
  trackEvent('page_view', { view: path });
}

export function captureError(error: unknown, source = 'app') {
  const rawMessage = error instanceof Error ? error.message : String(error || 'Unknown error');
  // Redact anything that looks like a token or email before storing locally
  const safeMessage = rawMessage
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .slice(0, 240);

  const entry: TrackedError = {
    message: safeMessage,
    source,
    ts: new Date().toISOString(),
    path: typeof window !== 'undefined' ? window.location.pathname : '/',
  };
  const items = readList<TrackedError>(ERRORS_KEY);
  items.push(entry);
  writeList(ERRORS_KEY, items);
  if (import.meta.env.DEV) {
    console.warn(`[FinBro ErrorTracker:${source}]`, safeMessage);
  }
}

export function getTelemetrySummary() {
  return {
    events: readList<TrackedEvent>(EVENTS_KEY).length,
    errors: readList<TrackedError>(ERRORS_KEY).length,
  };
}

let telemetryInitialized = false;
export function initTelemetry() {
  if (telemetryInitialized || typeof window === 'undefined') return;
  telemetryInitialized = true;

  window.addEventListener('error', (event) => {
    captureError(event.error || event.message, 'window.onerror');
  });
  window.addEventListener('unhandledrejection', (event) => {
    captureError(event.reason, 'unhandledrejection');
  });
  trackPageView(window.location.pathname);
}
