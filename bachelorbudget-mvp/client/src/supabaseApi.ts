import { supabase, supabaseAnonKey, supabaseProjectId, supabaseUrl, checkClientSupabaseHealth } from './supabase';

export type ApiErrorCtor = new (message: string, status: number) => Error & { status: number };

type Currency = 'INR' | 'USD' | 'EUR' | 'GBP' | 'AED' | 'CAD' | 'AUD';
type PaymentMode = 'UPI' | 'Cash' | 'Credit Card' | 'Debit Card' | 'Net Banking' | 'Wallet';
type ParticipantShare = { name: string; amount: number };

const CURRENCIES: Currency[] = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'CAD', 'AUD'];
const DEFAULT_WARNING_THRESHOLD = 80;

// Approximate fallback conversion rates relative to 1 INR (used in cloud browser mode)
const RATES_FROM_INR: Record<Currency, number> = {
  INR: 1,
  USD: 0.0119,
  EUR: 0.0110,
  GBP: 0.0094,
  AED: 0.0437,
  CAD: 0.0165,
  AUD: 0.0182,
};

function roundMoney(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function convertCurrency(amount: number, from: Currency, to: Currency): number {
  if (from === to) return roundMoney(amount);
  const inInr = amount / (RATES_FROM_INR[from] || 1);
  return roundMoney(inInr * (RATES_FROM_INR[to] || 1));
}

function dateKeyLocal(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

function priorMonthKey(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function splitEqual(amount: number, participants: string[]): ParticipantShare[] {
  const uniq = [...new Set(participants.map(p => p.trim()).filter(Boolean))];
  if (!uniq.length) return [];
  const cents = Math.round(amount * 100);
  const each = Math.floor(cents / uniq.length);
  const rem = cents - each * uniq.length;
  return uniq.map((name, idx) => ({
    name,
    amount: (each + (idx < rem ? 1 : 0)) / 100,
  }));
}

function personalShareOf(expense: {
  shared: boolean;
  amount: number;
  shares: ParticipantShare[];
  people: string[];
}): number {
  if (!expense.shared) return Number(expense.amount);
  const shares = expense.shares?.length
    ? expense.shares
    : splitEqual(Number(expense.amount), ['Me', ...(expense.people || [])]);
  const mine = shares.find(s => s.name.toLowerCase() === 'me');
  return mine ? Number(mine.amount) : Number(expense.amount);
}

function mapExpenseRow(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    amount: Number(row.amount ?? 0),
    currency: (row.currency as Currency) || 'INR',
    category: String(row.category ?? 'Other'),
    date: String(row.date ?? '').slice(0, 10),
    note: String(row.note ?? ''),
    shared: Boolean(row.shared),
    people: Array.isArray(row.people) ? row.people : [],
    shares: Array.isArray(row.shares) ? row.shares : [],
    payer: String(row.payer ?? 'Me'),
    splitMethod: (row.split_method === 'custom' ? 'custom' : 'equal') as 'equal' | 'custom',
    householdId: row.household_id === null || row.household_id === undefined ? null : Number(row.household_id),
    accountId: row.account_id === null || row.account_id === undefined ? null : Number(row.account_id),
    type: (row.type === 'income' ? 'income' : 'expense') as 'expense' | 'income',
    paymentMode: (String(row.payment_mode || 'UPI')) as PaymentMode,
    upiApp: row.upi_app ? String(row.upi_app) : null,
    upiReference: row.upi_reference ? String(row.upi_reference) : null,
    source: (row.source === 'csv' ? 'csv' : 'manual') as 'manual' | 'csv',
  };
}

function parseJsonBody(init?: RequestInit): Record<string, unknown> {
  if (!init?.body || typeof init.body !== 'string') return {};
  try {
    return JSON.parse(init.body) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  const safeText = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

function defaultPresetsForVibe(vibe: string) {
  if (vibe === 'First Job') {
    return [
      { title: 'Filter Coffee', amount: 30, category: 'Food & drinks', payment_mode: 'UPI', display_order: 1 },
      { title: 'Office Lunch', amount: 150, category: 'Food & drinks', payment_mode: 'UPI', display_order: 2 },
      { title: 'Cab / Metro', amount: 80, category: 'Transport', payment_mode: 'UPI', display_order: 3 },
      { title: 'Mobile Recharge', amount: 299, category: 'Mobile recharge', payment_mode: 'UPI', display_order: 4 },
      { title: 'Groceries', amount: 350, category: 'Groceries', payment_mode: 'UPI', display_order: 5 },
    ];
  }
  if (vibe === 'Hostel / PG') {
    return [
      { title: 'Chai & Samosa', amount: 30, category: 'Food & drinks', payment_mode: 'UPI', display_order: 1 },
      { title: 'Mess / Tiffin', amount: 90, category: 'Food & drinks', payment_mode: 'UPI', display_order: 2 },
      { title: 'Laundry', amount: 60, category: 'Laundry', payment_mode: 'Cash', display_order: 3 },
      { title: 'Auto Fare', amount: 40, category: 'Transport', payment_mode: 'Cash', display_order: 4 },
      { title: 'Mobile Recharge', amount: 299, category: 'Mobile recharge', payment_mode: 'UPI', display_order: 5 },
    ];
  }
  return [
    { title: 'Chai / Coffee', amount: 20, category: 'Food & drinks', payment_mode: 'UPI', display_order: 1 },
    { title: 'Canteen Lunch', amount: 80, category: 'Food & drinks', payment_mode: 'UPI', display_order: 2 },
    { title: 'Printouts / Xerox', amount: 30, category: 'Stationery & Books', payment_mode: 'Cash', display_order: 3 },
    { title: 'Auto / Bus Fare', amount: 40, category: 'Transport', payment_mode: 'Cash', display_order: 4 },
    { title: 'Mobile Recharge', amount: 299, category: 'Mobile recharge', payment_mode: 'UPI', display_order: 5 },
  ];
}

// Temporary in-memory store for CSV/PDF preview batches in browser mode
const pendingCsvImports = new Map<string, Array<{
  line: number;
  title: string;
  amount: number;
  currency: Currency;
  category: string;
  date: string;
  note: string;
  type: 'expense' | 'income';
  paymentMode?: PaymentMode;
  importKey: string;
}>>();

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function detectCsvDelimiter(lines: string[]): string {
  const sample = lines.slice(0, 15);
  let best = ',';
  let bestScore = -1;
  for (const delim of [',', ';', '\t']) {
    let score = 0;
    for (const line of sample) {
      const count = line.split(delim).length - 1;
      if (count >= 2) score += count;
    }
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

function parseCsvLine(line: string, delimiter = ','): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function normalizeCsvDate(raw: string): string {
  const cleaned = raw.replace(/\uFEFF/g, '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const ok = (y: number, m: number, d: number) =>
    y >= 2000 && y <= 2040 && m >= 1 && m <= 12 && d >= 1 && d <= 31
      ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      : '';

  const ymd = cleaned.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (ymd) return ok(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));

  const dmy = cleaned.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (dmy) {
    let a = Number(dmy[1]);
    let b = Number(dmy[2]);
    const y = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    if (b > 12 && a <= 12) { const tmp = a; a = b; b = tmp; }
    return ok(y, b, a);
  }

  const dMonY = cleaned.match(/^(\d{1,2})[\s\-/.]+([A-Za-z]{3,9})[\s\-/.]+(\d{2,4})\b/);
  if (dMonY) {
    const m = MONTH_MAP[dMonY[2].toLowerCase()];
    const y = dMonY[3].length === 2 ? 2000 + Number(dMonY[3]) : Number(dMonY[3]);
    if (m) return ok(y, m, Number(dMonY[1]));
  }

  const monDY = cleaned.match(/^([A-Za-z]{3,9})[\s\-/.]+(\d{1,2})[\s\-/.]+(\d{2,4})\b/);
  if (monDY) {
    const m = MONTH_MAP[monDY[1].toLowerCase()];
    const y = monDY[3].length === 2 ? 2000 + Number(monDY[3]) : Number(monDY[3]);
    if (m) return ok(y, m, Number(monDY[2]));
  }
  return '';
}

function parseCsvAmount(raw: string): { amount: number; hint?: 'expense' | 'income' } {
  const text = (raw || '').trim();
  if (!text) return { amount: 0 };
  const lower = text.toLowerCase();
  const isCr = /\bcr\b|\(cr\)|\bcredit\b/.test(lower);
  const isDr = /\bdr\b|\(dr\)|\bdebit\b/.test(lower);
  const stripped = text
    .replace(/\b(?:rs|inr|usd|eur|gbp|aed|cad|aud|amt|dr|cr)\.?\s*/gi, ' ')
    .replace(/[₹$€£,]/g, '')
    .replace(/\(([\d.]+)\)/g, '-$1');
  const match = stripped.match(/-?\d+(?:\.\d+)?/);
  if (!match) return { amount: 0 };
  const num = Number(match[0]);
  if (!Number.isFinite(num) || num === 0) return { amount: 0 };
  if (isCr) return { amount: Math.abs(num), hint: 'income' };
  if (isDr) return { amount: Math.abs(num), hint: 'expense' };
  return { amount: num };
}

function findCsvHeaderRow(lines: string[], delimiter: string): number {
  const limit = Math.min(lines.length, 40);
  let bestIdx = 0;
  let bestScore = 0;
  for (let i = 0; i < limit; i++) {
    const cols = parseCsvLine(lines[i], delimiter).map(h => h.toLowerCase().replace(/\s+/g, ' ').trim());
    if (cols.length < 2) continue;
    let score = 0;
    if (cols.some(h => /date|txn dt|value dt|^dt$/.test(h))) score += 3;
    if (cols.some(h => /description|narration|title|particulars|merchant|details|payee|remark|name/.test(h))) score += 2;
    if (cols.some(h => /amount|debit|withdrawal|credit|deposit|^dr$|^cr$|value/.test(h))) score += 3;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestScore >= 5 ? bestIdx : 0;
}

// Lightweight client-side rate limiter to protect auth & import endpoints from rapid double-clicks
const rateBuckets = new Map<string, number[]>();
function checkClientRateLimit(bucket: string, maxCalls: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (rateBuckets.get(bucket) || []).filter(ts => now - ts < windowMs);
  if (hits.length >= maxCalls) return false;
  hits.push(now);
  rateBuckets.set(bucket, hits);
  return true;
}

export type StatementStats = {
  firstDate: string;
  lastDate: string;
  totalDays: number;
  activeDays: number;
  zeroSpendDays: number;
  totalExpense: number;
  totalIncome: number;
  dailyAvgSpend: number;
};

function computeStatementStats(rows: Array<{ date: string; amount: number; type: 'expense' | 'income' }>): StatementStats | null {
  if (!rows.length) return null;
  const dates = rows.map(r => r.date).sort();
  const firstDate = dates[0];
  const lastDate = dates[dates.length - 1];
  const diffMs = new Date(`${lastDate}T00:00:00Z`).getTime() - new Date(`${firstDate}T00:00:00Z`).getTime();
  const totalDays = Math.max(1, Math.round(diffMs / 86_400_000) + 1);
  const spendDays = new Set<string>();
  let totalExpense = 0;
  let totalIncome = 0;
  for (const r of rows) {
    if (r.type === 'income') totalIncome += r.amount;
    else {
      totalExpense += r.amount;
      spendDays.add(r.date);
    }
  }
  const activeDays = spendDays.size;
  return {
    firstDate,
    lastDate,
    totalDays,
    activeDays,
    zeroSpendDays: Math.max(0, totalDays - activeDays),
    totalExpense: roundMoney(totalExpense),
    totalIncome: roundMoney(totalIncome),
    dailyAvgSpend: roundMoney(totalExpense / totalDays),
  };
}

function makeCsvKey(row: { date: string; title: string; amount: number; currency: string; type: string }): string {
  return `csv:${row.date}:${row.title.toLowerCase().trim()}:${row.amount.toFixed(2)}:${row.currency}:${row.type}`;
}

export function shouldUseSupabaseBackend(): boolean {
  if (!supabase || !supabaseUrl) return false;
  const configuredApi = (import.meta.env.VITE_API_URL || '').trim();
  const explicitMode = (import.meta.env.VITE_USE_SUPABASE || '').trim().toLowerCase();
  if (explicitMode === 'true' || explicitMode === '1') return true;
  if (explicitMode === 'false' || explicitMode === '0') return false;

  const isLocalHost = typeof window !== 'undefined'
    && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  // On deployed sites (like Vercel), always use Supabase unless a real non-localhost API URL is configured
  if (!isLocalHost) {
    return !configuredApi || /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(configuredApi);
  }
  // Locally, if VITE_API_URL is omitted, use Supabase; if set (e.g. localhost:4000/api), keep local Express working
  return !configuredApi;
}

// Short-lived idempotency guard so rapid double-taps never insert duplicate transactions
const recentIdempotencyKeys = new Map<string, { ts: number; data: unknown }>();
function getIdempotentResponse(key: string): unknown | null {
  const entry = recentIdempotencyKeys.get(key);
  if (entry && Date.now() - entry.ts < 8_000) return entry.data;
  if (entry) recentIdempotencyKeys.delete(key);
  return null;
}
function saveIdempotentResponse(key: string, data: unknown) {
  recentIdempotencyKeys.set(key, { ts: Date.now(), data });
  if (recentIdempotencyKeys.size > 100) {
    const oldest = recentIdempotencyKeys.keys().next().value;
    if (oldest) recentIdempotencyKeys.delete(oldest);
  }
}

export async function supabaseApiResponse(
  rawPath: string,
  init: RequestInit | undefined,
  ApiError: ApiErrorCtor,
): Promise<Response> {
  if (!supabase) {
    throw new ApiError('Supabase is not configured. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.', 500);
  }

  const method = (init?.method || 'GET').toUpperCase();
  const [pathPart, queryPart = ''] = rawPath.split('?');
  const path = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
  const query = new URLSearchParams(queryPart);
  const body = parseJsonBody(init);

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  const requireUser = async () => {
    const { data, error } = await supabase!.auth.getSession();
    if (error || !data.session?.user) {
      throw new ApiError('Authentication required', 401);
    }
    return data.session.user;
  };

  // ─── Health & Auth ───
  if (path === '/health' && method === 'GET') {
    return json({ ok: true, app: 'BachelorBudget Supabase Cloud' });
  }

  if (path === '/auth/me' && method === 'GET') {
    const user = await requireUser();
    return json({ user: { id: user.id, email: user.email || '' } });
  }

  if (path === '/auth/register' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || password.length < 6) {
      throw new ApiError('Enter a valid email and a password of at least 6 characters.', 400);
    }
    const { data, error } = await supabase.auth.signUp({ email, password });
    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes('rate limit')) {
        const retry = await supabase.auth.signInWithPassword({ email, password });
        if (!retry.error && retry.data.user) {
          return json({ user: { id: retry.data.user.id, email: retry.data.user.email || email } });
        }
        throw new ApiError(
          'Too many signup emails right now. Turn off "Confirm email" in Supabase Auth settings, or switch to Sign in if you already created this account.',
          429,
        );
      }
      if (msg.includes('already registered') || msg.includes('already exists')) {
        throw new ApiError('This email already has an account. Switch to Sign in!', 409);
      }
      throw new ApiError(error.message, error.status || 400);
    }
    if (!data.session || !data.user) {
      throw new ApiError(
        'Account created! Confirm your email (or turn off "Confirm email" in Supabase), then switch to Sign in.',
        409,
      );
    }
    return json({ user: { id: data.user.id, email: data.user.email || email } }, 201);
  }

  if (path === '/auth/login' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || !password) {
      throw new ApiError('Email and password are required.', 400);
    }
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      throw new ApiError(error?.message || 'Email or password is incorrect', 401);
    }
    return json({ user: { id: data.user.id, email: data.user.email || email } });
  }

  if (path === '/auth/logout' && method === 'POST') {
    await supabase.auth.signOut();
    return new Response(null, { status: 204 });
  }

  if (path === '/auth/reset-password' && method === 'POST') {
    if (!checkClientRateLimit('reset-pw', 3, 60_000)) {
      throw new ApiError('Please wait a minute before requesting another reset email.', 429);
    }
    const email = String(body.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) throw new ApiError('Enter a valid email address.', 400);
    const redirectTo = typeof window !== 'undefined' ? `${window.location.origin}/reset-password` : undefined;
    const { error } = await supabase.auth.resetPasswordForEmail(email, redirectTo ? { redirectTo } : undefined);
    if (error) throw new ApiError(error.message, 400);
    return json({ ok: true, message: 'Password reset link sent! Check your inbox.' });
  }

  if (path === '/auth/update-password' && method === 'POST') {
    const newPassword = String(body.password || '');
    if (newPassword.length < 6) throw new ApiError('Password must be at least 6 characters.', 400);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw new ApiError(error.message, 400);
    return json({ ok: true });
  }

  if (path === '/auth/resend-verification' && method === 'POST') {
    if (!checkClientRateLimit('verify-email', 2, 60_000)) {
      throw new ApiError('Please wait a minute before resending verification email.', 429);
    }
    const email = String(body.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) throw new ApiError('Enter a valid email address.', 400);
    const { error } = await supabase.auth.resend({ type: 'signup', email });
    if (error) throw new ApiError(error.message, 400);
    return json({ ok: true, message: 'Verification email sent! Check your inbox.' });
  }

  // All routes below require an authenticated Supabase session
  const user = await requireUser();
  const userEmail = user.email || 'user@finbro.app';

  if (path === '/auth/verification-status' && method === 'GET') {
    return json({ verified: Boolean(user.email_confirmed_at), email: userEmail });
  }

  if (path === '/account/delete' && method === 'POST') {
    if (String(body.confirm || '').trim() !== 'DELETE') {
      throw new ApiError('Type DELETE to permanently delete your account.', 400);
    }
    const { error } = await supabase.rpc('delete_my_account');
    if (error) throw new ApiError(error.message, 500);
    await supabase.auth.signOut().catch(() => {});
    return json({ ok: true });
  }

  if (path === '/backup.json' && method === 'GET') {
    const tables = [
      'app_accounts', 'app_households', 'app_expenses', 'app_transfers',
      'app_settings', 'app_budgets', 'app_goals', 'app_settlement_records',
      'app_category_limits', 'app_quick_presets',
    ] as const;
    const backup: Record<string, unknown> = {
      app: 'FinBro',
      exportedAt: new Date().toISOString(),
      email: userEmail,
      data: {},
    };
    const dataMap = backup.data as Record<string, unknown[]>;
    await Promise.all(tables.map(async (t) => {
      const { data } = await supabase!.from(t).select('*');
      dataMap[t] = data || [];
    }));
    return new Response(JSON.stringify(backup, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="finbro-backup-${dateKeyLocal()}.json"`,
      },
    });
  }

  const getSettingsMap = async (): Promise<Record<string, string>> => {
    const { data, error } = await supabase!.from('app_settings').select('key,value');
    if (error) throw new ApiError(error.message, 500);
    return Object.fromEntries((data || []).map((r: { key: string; value: string }) => [r.key, r.value]));
  };

  const checkCategoryLimitNudge = async (category: string, date: string, currency: Currency): Promise<string | undefined> => {
    const month = date.slice(0, 7);
    const { data: limitRow } = await supabase!
      .from('app_category_limits')
      .select('amount_limit,frequency_limit,currency')
      .eq('category', category)
      .maybeSingle();
    if (!limitRow) return undefined;

    const { data: txs } = await supabase!
      .from('app_expenses')
      .select('amount,currency,type,shared,shares,people,date')
      .eq('category', category)
      .eq('type', 'expense')
      .gte('date', `${month}-01`)
      .lte('date', `${month}-31`);

    const rows = (txs || []) as Array<Record<string, unknown>>;
    const limitCurrency = (limitRow.currency as Currency) || currency;
    const spent = roundMoney(rows.reduce((sum, row) => {
      const share = personalShareOf({
        shared: Boolean(row.shared),
        amount: Number(row.amount || 0),
        shares: Array.isArray(row.shares) ? row.shares : [],
        people: Array.isArray(row.people) ? row.people : [],
      });
      return sum + convertCurrency(share, (row.currency as Currency) || 'INR', limitCurrency);
    }, 0));
    const cap = Number(limitRow.amount_limit || 0);
    if (cap > 0 && spent >= cap) {
      return `Heads up! You've hit your ${category} cap (${spent} / ${cap} ${limitCurrency}).`;
    }
    if (limitRow.frequency_limit && rows.length >= Number(limitRow.frequency_limit)) {
      return `Heads up! You've logged ${category} ${rows.length} times this month (limit: ${limitRow.frequency_limit}).`;
    }
    return undefined;
  };

  // ─── Settings ───
  if (path === '/settings' && method === 'GET') {
    const s = await getSettingsMap();
    return json({
      monthlyBudget: Number(s.monthlyBudget ?? 0),
      baseCurrency: 'INR',
      warningThreshold: Number(s.warningThreshold ?? DEFAULT_WARNING_THRESHOLD),
      supportedCurrencies: CURRENCIES,
      username: s.username || userEmail.split('@')[0],
      preferredCurrency: CURRENCIES.includes(s.preferredCurrency as Currency) ? s.preferredCurrency : 'INR',
      upiId: s.upiId ?? '',
      vibe: s.vibe || 'College Student',
      reminderEnabled: s.reminderEnabled === 'true',
      reminderTime: s.reminderTime || '21:00',
      onboardingDone: s.onboardingDone === 'true',
    });
  }

  if (path === '/settings' && method === 'PUT') {
    const rows: Array<{ owner_id: string; key: string; value: string }> = [];
    if (body.monthlyBudget !== undefined) rows.push({ owner_id: user.id, key: 'monthlyBudget', value: String(body.monthlyBudget) });
    if (body.warningThreshold !== undefined) rows.push({ owner_id: user.id, key: 'warningThreshold', value: String(body.warningThreshold) });
    if (body.username !== undefined && String(body.username).trim()) {
      rows.push({ owner_id: user.id, key: 'username', value: String(body.username).trim().slice(0, 40) });
    }
    if (body.preferredCurrency !== undefined && CURRENCIES.includes(body.preferredCurrency as Currency)) {
      rows.push({ owner_id: user.id, key: 'preferredCurrency', value: String(body.preferredCurrency) });
    }
    if (body.upiId !== undefined) rows.push({ owner_id: user.id, key: 'upiId', value: String(body.upiId).trim().slice(0, 100) });
    if (body.vibe !== undefined) rows.push({ owner_id: user.id, key: 'vibe', value: String(body.vibe).trim().slice(0, 60) });
    if (body.reminderEnabled !== undefined) rows.push({ owner_id: user.id, key: 'reminderEnabled', value: String(Boolean(body.reminderEnabled)) });
    if (body.reminderTime !== undefined) rows.push({ owner_id: user.id, key: 'reminderTime', value: String(body.reminderTime) });
    if (body.onboardingDone !== undefined) rows.push({ owner_id: user.id, key: 'onboardingDone', value: String(Boolean(body.onboardingDone)) });
    if (rows.length) {
      const { error } = await supabase.from('app_settings').upsert(rows, { onConflict: 'owner_id,key' });
      if (error) throw new ApiError(error.message, 500);
    }
    return json({ ...body, baseCurrency: 'INR', supportedCurrencies: CURRENCIES });
  }

  // ─── Transactions ───
  if ((path === '/transactions' || path === '/expenses') && method === 'GET') {
    const { data, error } = await supabase
      .from('app_expenses')
      .select('*')
      .order('date', { ascending: false })
      .order('id', { ascending: false });
    if (error) throw new ApiError(error.message, 500);
    return json((data || []).map(row => mapExpenseRow(row as Record<string, unknown>)));
  }

  if ((path === '/transactions' || path === '/expenses') && method === 'POST') {
    const title = String(body.title || '').trim();
    const amount = Number(body.amount);
    if (!title || !Number.isFinite(amount) || amount <= 0) {
      throw new ApiError('Please enter a description and positive amount.', 400);
    }
    const type = body.type === 'income' ? 'income' : 'expense';
    const idempKey = `${user.id}:${title.toLowerCase()}:${amount.toFixed(2)}:${String(body.date || dateKeyLocal())}:${type}`;
    const cached = getIdempotentResponse(idempKey);
    if (cached) return json(cached, 200);
    const shared = type === 'expense' && Boolean(body.shared);
    const people = shared && Array.isArray(body.people) ? body.people.map(String).filter(Boolean) : [];
    const payer = shared ? String(body.payer || 'Me') : 'Me';
    const splitMethod = shared && body.splitMethod === 'custom' ? 'custom' : 'equal';
    const shares = shared
      ? (splitMethod === 'custom' && Array.isArray(body.shares) && body.shares.length
          ? body.shares
          : splitEqual(amount, ['Me', payer, ...people]))
      : [];
    const date = String(body.date || dateKeyLocal());
    const currency = CURRENCIES.includes(body.currency as Currency) ? (body.currency as Currency) : 'INR';
    const category = String(body.category || 'Other');

    const { data, error } = await supabase
      .from('app_expenses')
      .insert({
        owner_id: user.id,
        title,
        amount: roundMoney(amount),
        currency,
        category,
        date,
        note: String(body.note || ''),
        shared,
        people,
        payer,
        split_method: splitMethod,
        shares,
        household_id: shared && body.householdId ? Number(body.householdId) : null,
        account_id: body.accountId ? Number(body.accountId) : null,
        type,
        payment_mode: String(body.paymentMode || 'UPI'),
        upi_app: body.paymentMode === 'UPI' && body.upiApp ? String(body.upiApp) : null,
        upi_reference: body.paymentMode === 'UPI' && body.upiReference ? String(body.upiReference) : null,
        source: body.source === 'csv' ? 'csv' : 'manual',
      })
      .select('*')
      .single();
    if (error) throw new ApiError(error.message, 500);
    const mapped = mapExpenseRow(data as Record<string, unknown>);
    const limitNudge = type === 'expense' ? await checkCategoryLimitNudge(category, date, currency) : undefined;
    const responseData = { ...mapped, limitNudge };
    saveIdempotentResponse(idempKey, responseData);
    return json(responseData, 201);
  }

  if (path === '/transactions/batch-category' && method === 'POST') {
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isFinite) : [];
    const category = String(body.category || '').trim();
    if (!ids.length || !category) throw new ApiError('Select transactions and a category.', 400);
    const { error } = await supabase.from('app_expenses').update({ category, updated_at: new Date().toISOString() }).in('id', ids);
    if (error) throw new ApiError(error.message, 500);
    return json({ updated: ids.length });
  }

  if (path === '/transactions/batch-payment-mode' && method === 'POST') {
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isFinite) : [];
    const paymentMode = String(body.paymentMode || 'UPI');
    if (!ids.length) throw new ApiError('Select transactions first.', 400);
    const { error } = await supabase.from('app_expenses').update({ payment_mode: paymentMode, updated_at: new Date().toISOString() }).in('id', ids);
    if (error) throw new ApiError(error.message, 500);
    return json({ updated: ids.length });
  }

  if (path === '/transactions/batch-delete' && method === 'POST') {
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isFinite) : [];
    if (!ids.length) throw new ApiError('Select transactions first.', 400);
    const { error } = await supabase.from('app_expenses').delete().in('id', ids);
    if (error) throw new ApiError(error.message, 500);
    return json({ deleted: ids.length });
  }

  const toggleSplitMatch = path.match(/^\/transactions\/(\d+)\/toggle-split$/);
  if (toggleSplitMatch && method === 'POST') {
    const id = Number(toggleSplitMatch[1]);
    const shared = Boolean(body.shared);
    const { data: existing, error: fetchErr } = await supabase.from('app_expenses').select('*').eq('id', id).single();
    if (fetchErr || !existing) throw new ApiError('Transaction not found', 404);
    const amount = Number(existing.amount || 0);
    const people = shared && Array.isArray(body.people) && body.people.length
      ? body.people.map(String).filter(Boolean)
      : (shared ? ['Roommate'] : []);
    const shares = shared ? splitEqual(amount, ['Me', ...people]) : [];
    const { data, error } = await supabase
      .from('app_expenses')
      .update({
        shared,
        people,
        payer: 'Me',
        split_method: 'equal',
        shares,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw new ApiError(error.message, 500);
    return json(mapExpenseRow(data as Record<string, unknown>));
  }

  const txIdMatch = path.match(/^\/(?:transactions|expenses)\/(\d+)$/);
  if (txIdMatch && method === 'PUT') {
    const id = Number(txIdMatch[1]);
    const title = String(body.title || '').trim();
    const amount = Number(body.amount);
    if (!title || !Number.isFinite(amount) || amount <= 0) {
      throw new ApiError('Please enter a description and positive amount.', 400);
    }
    const type = body.type === 'income' ? 'income' : 'expense';
    const shared = type === 'expense' && Boolean(body.shared);
    const people = shared && Array.isArray(body.people) ? body.people.map(String).filter(Boolean) : [];
    const payer = shared ? String(body.payer || 'Me') : 'Me';
    const splitMethod = shared && body.splitMethod === 'custom' ? 'custom' : 'equal';
    const shares = shared
      ? (splitMethod === 'custom' && Array.isArray(body.shares) && body.shares.length
          ? body.shares
          : splitEqual(amount, ['Me', payer, ...people]))
      : [];
    const date = String(body.date || dateKeyLocal());
    const currency = CURRENCIES.includes(body.currency as Currency) ? (body.currency as Currency) : 'INR';
    const category = String(body.category || 'Other');

    const { data, error } = await supabase
      .from('app_expenses')
      .update({
        title,
        amount: roundMoney(amount),
        currency,
        category,
        date,
        note: String(body.note || ''),
        shared,
        people,
        payer,
        split_method: splitMethod,
        shares,
        household_id: shared && body.householdId ? Number(body.householdId) : null,
        account_id: body.accountId ? Number(body.accountId) : null,
        type,
        payment_mode: String(body.paymentMode || 'UPI'),
        upi_app: body.paymentMode === 'UPI' && body.upiApp ? String(body.upiApp) : null,
        upi_reference: body.paymentMode === 'UPI' && body.upiReference ? String(body.upiReference) : null,
        source: body.source === 'csv' ? 'csv' : 'manual',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw new ApiError(error.message, 500);
    const mapped = mapExpenseRow(data as Record<string, unknown>);
    const limitNudge = type === 'expense' ? await checkCategoryLimitNudge(category, date, currency) : undefined;
    return json({ ...mapped, limitNudge });
  }

  if (txIdMatch && method === 'DELETE') {
    const { error } = await supabase.from('app_expenses').delete().eq('id', Number(txIdMatch[1]));
    if (error) throw new ApiError(error.message, 500);
    return new Response(null, { status: 204 });
  }

  // ─── Summary ───
  if (path === '/summary' && method === 'GET') {
    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const month = query.get('month') || currentMonth;
    const currency = CURRENCIES.includes(query.get('currency') as Currency) ? (query.get('currency') as Currency) : 'INR';
    const [year, monthNum] = month.split('-').map(Number);
    const totalDays = daysInMonth(year, monthNum - 1);
    const prevMonth = priorMonthKey(month);

    const [{ data: txRows, error: txErr }, settingsMap, { data: budgetRows }] = await Promise.all([
      supabase.from('app_expenses').select('*'),
      getSettingsMap(),
      supabase.from('app_budgets').select('*').eq('month', month),
    ]);
    if (txErr) throw new ApiError(txErr.message, 500);

    const allExpenses = (txRows || []).map(r => mapExpenseRow(r as Record<string, unknown>));
    const thisMonth = allExpenses.filter(e => e.date.startsWith(month));
    const lastMonth = allExpenses.filter(e => e.date.startsWith(prevMonth) && e.type === 'expense');

    const byCategory: Record<string, number> = {};
    const byPaymentMode: Record<string, number> = {};
    const dailyMap = new Map<number, number>();
    let total = 0;
    let income = 0;

    for (const tx of thisMonth) {
      if (tx.type === 'income') {
        income = roundMoney(income + convertCurrency(tx.amount, tx.currency, currency));
        continue;
      }
      const share = personalShareOf(tx);
      const converted = convertCurrency(share, tx.currency, currency);
      total = roundMoney(total + converted);
      byCategory[tx.category] = roundMoney((byCategory[tx.category] || 0) + converted);
      const mode = tx.paymentMode || 'UPI';
      byPaymentMode[mode] = roundMoney((byPaymentMode[mode] || 0) + converted);
      const dayNum = Number(tx.date.slice(8, 10)) || 1;
      dailyMap.set(dayNum, roundMoney((dailyMap.get(dayNum) || 0) + converted));
    }

    const dailySpending = Array.from({ length: totalDays }, (_, idx) => {
      const day = idx + 1;
      return {
        date: `${month}-${String(day).padStart(2, '0')}`,
        day,
        amount: dailyMap.get(day) || 0,
      };
    });

    const priorMonthTotal = roundMoney(lastMonth.reduce((sum, tx) => {
      return sum + convertCurrency(personalShareOf(tx), tx.currency, currency);
    }, 0));

    const budgetInr = Number(settingsMap.monthlyBudget ?? 0);
    const budget = budgetInr > 0 ? convertCurrency(budgetInr, 'INR', currency) : 0;
    const warningThreshold = Number(settingsMap.warningThreshold ?? DEFAULT_WARNING_THRESHOLD);
    const remaining = budget > 0 ? roundMoney(budget - total) : null;
    const isCurrentMonth = month === currentMonth;
    const daysLeft = isCurrentMonth ? Math.max(1, totalDays - now.getDate() + 1) : (month > currentMonth ? totalDays : 0);
    const dailyLimit = budget > 0 && daysLeft > 0 ? roundMoney(Math.max(0, budget - total) / daysLeft) : null;
    const budgetUsedPercent = budget > 0 ? roundMoney((total / budget) * 100) : 0;

    const categoryBudgetAmounts: Record<string, number> = {};
    const warnings: Array<{ category: string | null; spent: number; budget: number; percent: number; status: 'ok' | 'warning' | 'limit' }> = [];

    if (budget > 0) {
      const status = budgetUsedPercent >= 100 ? 'limit' : budgetUsedPercent >= warningThreshold ? 'warning' : 'ok';
      if (status !== 'ok') warnings.push({ category: null, spent: total, budget, percent: budgetUsedPercent, status });
    }
    for (const b of (budgetRows || []) as Array<Record<string, unknown>>) {
      const cat = String(b.category);
      const bAmt = convertCurrency(Number(b.amount || 0), (b.currency as Currency) || 'INR', currency);
      categoryBudgetAmounts[cat] = bAmt;
      const catSpent = byCategory[cat] || 0;
      const pct = bAmt > 0 ? roundMoney((catSpent / bAmt) * 100) : 0;
      const st = pct >= 100 ? 'limit' : pct >= warningThreshold ? 'warning' : 'ok';
      if (st !== 'ok') warnings.push({ category: cat, spent: catSpent, budget: bAmt, percent: pct, status: st });
    }

    const topCategories = Object.entries(byCategory)
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5);

    const monthOverMonthIncreasePercent = priorMonthTotal > 0
      ? roundMoney(((total - priorMonthTotal) / priorMonthTotal) * 100)
      : null;

    return json({
      month,
      currency,
      baseCurrency: 'INR',
      total,
      income,
      budget,
      remaining,
      daysLeft,
      dailyLimit,
      byCategory,
      byPaymentMode,
      dailySpending,
      categoryBudgetAmounts,
      budgetUsedPercent,
      warningThreshold,
      warnings,
      topCategories,
      priorMonthTotal,
      monthOverMonthIncreasePercent,
      rateNote: currency === 'INR' ? 'All totals are in INR.' : `Converted using approximate reference rates (${currency}).`,
      rateSource: currency === 'INR' ? null : 'reference',
      rateDate: dateKeyLocal(),
      rateFetchedAt: Date.now(),
    });
  }

  // ─── Goals ───
  if (path === '/goals' && method === 'GET') {
    const { data, error } = await supabase.from('app_goals').select('*').order('id', { ascending: true });
    if (error) throw new ApiError(error.message, 500);
    return json((data || []).map((g: Record<string, unknown>) => ({
      id: Number(g.id),
      name: String(g.name),
      target: Number(g.target),
      saved: Number(g.saved),
      currency: (g.currency as Currency) || 'INR',
    })));
  }

  if (path === '/goals' && method === 'POST') {
    const { data, error } = await supabase.from('app_goals').insert({
      owner_id: user.id,
      name: String(body.name || '').trim(),
      target: roundMoney(Number(body.target || 0)),
      saved: roundMoney(Number(body.saved || 0)),
      currency: CURRENCIES.includes(body.currency as Currency) ? body.currency : 'INR',
    }).select('*').single();
    if (error) throw new ApiError(error.message, 500);
    return json({ ...data, id: Number(data.id), target: Number(data.target), saved: Number(data.saved) }, 201);
  }

  const goalMatch = path.match(/^\/goals\/(\d+)$/);
  if (goalMatch && method === 'PUT') {
    const { data, error } = await supabase.from('app_goals').update({
      name: String(body.name || '').trim(),
      target: roundMoney(Number(body.target || 0)),
      saved: roundMoney(Number(body.saved || 0)),
      currency: CURRENCIES.includes(body.currency as Currency) ? body.currency : 'INR',
    }).eq('id', Number(goalMatch[1])).select('*').single();
    if (error) throw new ApiError(error.message, 500);
    return json({ ...data, id: Number(data.id), target: Number(data.target), saved: Number(data.saved) });
  }

  if (goalMatch && method === 'DELETE') {
    const { error } = await supabase.from('app_goals').delete().eq('id', Number(goalMatch[1]));
    if (error) throw new ApiError(error.message, 500);
    return new Response(null, { status: 204 });
  }

  // ─── Category Budgets ───
  if (path === '/budgets' && method === 'GET') {
    const month = query.get('month') || '';
    let req = supabase.from('app_budgets').select('*').order('category', { ascending: true });
    if (month) req = req.eq('month', month);
    const { data, error } = await req;
    if (error) throw new ApiError(error.message, 500);
    return json((data || []).map((b: Record<string, unknown>) => ({
      id: Number(b.id),
      month: String(b.month),
      category: String(b.category),
      amount: Number(b.amount),
      currency: (b.currency as Currency) || 'INR',
    })));
  }

  if (path === '/budgets' && method === 'POST') {
    const { data, error } = await supabase.from('app_budgets').upsert({
      owner_id: user.id,
      month: String(body.month),
      category: String(body.category),
      amount: roundMoney(Number(body.amount || 0)),
      currency: 'INR',
    }, { onConflict: 'owner_id,month,category' }).select('*').single();
    if (error) throw new ApiError(error.message, 500);
    return json({ ...data, id: Number(data.id), amount: Number(data.amount) });
  }

  const budgetMatch = path.match(/^\/budgets\/(\d+)$/);
  if (budgetMatch && method === 'DELETE') {
    const { error } = await supabase.from('app_budgets').delete().eq('id', Number(budgetMatch[1]));
    if (error) throw new ApiError(error.message, 500);
    return new Response(null, { status: 204 });
  }

  // ─── Category Limits ───
  if (path === '/limits' && method === 'GET') {
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const [{ data: limits, error }, { data: txs }] = await Promise.all([
      supabase.from('app_category_limits').select('*').order('id', { ascending: true }),
      supabase.from('app_expenses').select('category,amount,currency,type,shared,shares,people,date').eq('type', 'expense').gte('date', `${month}-01`).lte('date', `${month}-31`),
    ]);
    if (error) throw new ApiError(error.message, 500);
    const expensesThisMonth = (txs || []) as Array<Record<string, unknown>>;
    return json((limits || []).map((lim: Record<string, unknown>) => {
      const cat = String(lim.category);
      const cur = (lim.currency as Currency) || 'INR';
      const matching = expensesThisMonth.filter(e => String(e.category) === cat);
      const spent = roundMoney(matching.reduce((s, e) => {
        const share = personalShareOf({
          shared: Boolean(e.shared),
          amount: Number(e.amount || 0),
          shares: Array.isArray(e.shares) ? e.shares : [],
          people: Array.isArray(e.people) ? e.people : [],
        });
        return s + convertCurrency(share, (e.currency as Currency) || 'INR', cur);
      }, 0));
      const amountLimit = Number(lim.amount_limit || 0);
      const freqLimit = lim.frequency_limit === null || lim.frequency_limit === undefined ? null : Number(lim.frequency_limit);
      return {
        id: Number(lim.id),
        category: cat,
        amountLimit,
        frequencyLimit: freqLimit,
        currency: cur,
        currentSpent: spent,
        currentCount: matching.length,
        percentSpent: amountLimit > 0 ? roundMoney((spent / amountLimit) * 100) : 0,
        status: amountLimit > 0 && spent >= amountLimit ? 'limit' : (amountLimit > 0 && spent / amountLimit >= 0.8 ? 'warning' : 'ok'),
      };
    }));
  }

  if (path === '/limits' && method === 'POST') {
    const { data, error } = await supabase.from('app_category_limits').upsert({
      owner_id: user.id,
      category: String(body.category),
      amount_limit: roundMoney(Number(body.amountLimit || 0)),
      frequency_limit: body.frequencyLimit ? Number(body.frequencyLimit) : null,
      currency: CURRENCIES.includes(body.currency as Currency) ? body.currency : 'INR',
    }, { onConflict: 'owner_id,category' }).select('*').single();
    if (error) throw new ApiError(error.message, 500);
    return json(data, 201);
  }

  const limitMatch = path.match(/^\/limits\/(\d+)$/);
  if (limitMatch && method === 'DELETE') {
    const { error } = await supabase.from('app_category_limits').delete().eq('id', Number(limitMatch[1]));
    if (error) throw new ApiError(error.message, 500);
    return new Response(null, { status: 204 });
  }

  // ─── Quick Presets ───
  if (path === '/presets' && method === 'GET') {
    let { data, error } = await supabase.from('app_quick_presets').select('*').order('display_order', { ascending: true }).order('id', { ascending: true });
    if (error) throw new ApiError(error.message, 500);
    if (!data || !data.length) {
      const settings = await getSettingsMap();
      const defaults = defaultPresetsForVibe(settings.vibe || 'College Student').map(p => ({
        ...p,
        owner_id: user.id,
        currency: 'INR',
      }));
      const seeded = await supabase.from('app_quick_presets').insert(defaults).select('*');
      if (!seeded.error && seeded.data) data = seeded.data;
    }
    return json((data || []).map((p: Record<string, unknown>) => ({
      id: Number(p.id),
      title: String(p.title),
      amount: Number(p.amount),
      category: String(p.category),
      currency: (p.currency as Currency) || 'INR',
      paymentMode: (p.payment_mode as PaymentMode) || 'UPI',
      displayOrder: Number(p.display_order || 0),
    })));
  }

  if (path === '/presets' && method === 'POST') {
    const { data, error } = await supabase.from('app_quick_presets').insert({
      owner_id: user.id,
      title: String(body.title || '').trim(),
      amount: roundMoney(Number(body.amount || 0)),
      category: String(body.category || 'Other'),
      currency: CURRENCIES.includes(body.currency as Currency) ? body.currency : 'INR',
      payment_mode: String(body.paymentMode || 'UPI'),
      display_order: 99,
    }).select('*').single();
    if (error) throw new ApiError(error.message, 500);
    return json(data, 201);
  }

  // ─── Accounts & Transfers ───
  if (path === '/accounts' && method === 'GET') {
    const [{ data: accs, error }, { data: txs }, { data: trfs }] = await Promise.all([
      supabase.from('app_accounts').select('*').order('id', { ascending: true }),
      supabase.from('app_expenses').select('account_id,amount,currency,type,date'),
      supabase.from('app_transfers').select('from_account_id,to_account_id,amount,date'),
    ]);
    if (error) throw new ApiError(error.message, 500);
    return json((accs || []).map((a: Record<string, unknown>) => {
      const id = Number(a.id);
      const openingDate = String(a.opening_date || '').slice(0, 10);
      let balance = Number(a.opening_balance || 0);
      for (const tx of (txs || []) as Array<Record<string, unknown>>) {
        if (Number(tx.account_id) !== id) continue;
        if (openingDate && String(tx.date || '').slice(0, 10) < openingDate) continue;
        balance += tx.type === 'income' ? Number(tx.amount || 0) : -Number(tx.amount || 0);
      }
      for (const tr of (trfs || []) as Array<Record<string, unknown>>) {
        if (openingDate && String(tr.date || '').slice(0, 10) < openingDate) continue;
        if (Number(tr.from_account_id) === id) balance -= Number(tr.amount || 0);
        if (Number(tr.to_account_id) === id) balance += Number(tr.amount || 0);
      }
      return {
        id,
        name: String(a.name),
        currency: (a.currency as Currency) || 'INR',
        openingBalance: Number(a.opening_balance || 0),
        openingDate,
        currentBalance: roundMoney(balance),
      };
    }));
  }

  if (path === '/accounts' && method === 'POST') {
    const { data, error } = await supabase.from('app_accounts').insert({
      owner_id: user.id,
      name: String(body.name || '').trim(),
      currency: CURRENCIES.includes(body.currency as Currency) ? body.currency : 'INR',
      opening_balance: roundMoney(Number(body.openingBalance || 0)),
      opening_date: String(body.openingDate || dateKeyLocal()),
    }).select('*').single();
    if (error) throw new ApiError(error.message, error.code === '23505' ? 409 : 500);
    return json({
      id: Number(data.id),
      name: String(data.name),
      currency: data.currency,
      openingBalance: Number(data.opening_balance),
      openingDate: String(data.opening_date).slice(0, 10),
      currentBalance: Number(data.opening_balance),
    }, 201);
  }

  if (path === '/transfers' && method === 'GET') {
    const [{ data: trfs, error }, { data: accs }] = await Promise.all([
      supabase.from('app_transfers').select('*').order('date', { ascending: false }).order('id', { ascending: false }),
      supabase.from('app_accounts').select('id,name,currency'),
    ]);
    if (error) throw new ApiError(error.message, 500);
    const accMap = new Map<number, { name: string; currency: Currency }>(
      (accs || []).map((a: Record<string, unknown>) => [Number(a.id), { name: String(a.name), currency: (a.currency as Currency) || 'INR' }]),
    );
    return json((trfs || []).map((t: Record<string, unknown>) => {
      const fromAcc = accMap.get(Number(t.from_account_id));
      const toAcc = accMap.get(Number(t.to_account_id));
      return {
        id: Number(t.id),
        from_account_id: Number(t.from_account_id),
        to_account_id: Number(t.to_account_id),
        amount: Number(t.amount),
        date: String(t.date).slice(0, 10),
        note: String(t.note || ''),
        currency: fromAcc?.currency || 'INR',
        fromAccountName: fromAcc?.name || 'Account',
        toAccountName: toAcc?.name || 'Account',
      };
    }));
  }

  if (path === '/transfers' && method === 'POST') {
    const fromId = Number(body.fromAccountId);
    const toId = Number(body.toAccountId);
    if (!fromId || !toId || fromId === toId) throw new ApiError('Pick two different accounts.', 400);
    const { data, error } = await supabase.from('app_transfers').insert({
      owner_id: user.id,
      from_account_id: fromId,
      to_account_id: toId,
      amount: roundMoney(Number(body.amount || 0)),
      date: String(body.date || dateKeyLocal()),
      note: String(body.note || ''),
    }).select('*').single();
    if (error) throw new ApiError(error.message, 500);
    return json(data, 201);
  }

  const transferMatch = path.match(/^\/transfers\/(\d+)$/);
  if (transferMatch && method === 'DELETE') {
    const { error } = await supabase.from('app_transfers').delete().eq('id', Number(transferMatch[1]));
    if (error) throw new ApiError(error.message, 500);
    return new Response(null, { status: 204 });
  }

  // ─── Households & Settlements ───
  if (path === '/households' && method === 'GET') {
    const { data, error } = await supabase.from('app_households').select('*').order('id', { ascending: true });
    if (error) throw new ApiError(error.message, 500);
    return json((data || []).map((h: Record<string, unknown>) => ({
      id: Number(h.id),
      name: String(h.name),
      members: Array.isArray(h.members) ? h.members : [],
      my_role: 'owner' as const,
    })));
  }

  if (path === '/households' && method === 'POST') {
    const members = Array.isArray(body.members) ? body.members.map(String).filter(Boolean) : [];
    const { data, error } = await supabase.from('app_households').insert({
      owner_id: user.id,
      name: String(body.name || '').trim(),
      members,
    }).select('*').single();
    if (error) throw new ApiError(error.message, 500);
    return json({ id: Number(data.id), name: String(data.name), members, my_role: 'owner' }, 201);
  }

  if (path.match(/^\/households\/\d+\/invitations$/) || path === '/households/invitations/accept') {
    throw new ApiError('Multi-user email invitations require the self-hosted Express server. You can still track & split bills with all roommates right here!', 501);
  }

  if (path === '/settlements' && method === 'GET') {
    const month = query.get('month') || '';
    const [{ data: txRows, error }, { data: hRows }, { data: sRecords }, settingsMap] = await Promise.all([
      supabase.from('app_expenses').select('*').eq('shared', true),
      supabase.from('app_households').select('id,name'),
      supabase.from('app_settlement_records').select('*'),
      getSettingsMap(),
    ]);
    if (error) throw new ApiError(error.message, 500);

    const householdMap = new Map<number, string>((hRows || []).map((h: Record<string, unknown>) => [Number(h.id), String(h.name)]));
    const filtered = (txRows || [])
      .map(r => mapExpenseRow(r as Record<string, unknown>))
      .filter(e => !month || e.date.startsWith(month));

    // Group by (householdId, currency) and net balances
    const groups = new Map<string, { householdId: number | null; currency: Currency; net: Map<string, number> }>();
    for (const tx of filtered) {
      const key = `${tx.householdId ?? 'none'}|${tx.currency}`;
      if (!groups.has(key)) groups.set(key, { householdId: tx.householdId, currency: tx.currency, net: new Map() });
      const g = groups.get(key)!;
      const shares = tx.shares?.length ? tx.shares : splitEqual(tx.amount, ['Me', tx.payer || 'Me', ...tx.people]);
      for (const s of shares) {
        g.net.set(s.name, roundMoney((g.net.get(s.name) || 0) - Number(s.amount)));
      }
      g.net.set(tx.payer || 'Me', roundMoney((g.net.get(tx.payer || 'Me') || 0) + tx.amount));
    }

    const settlements: Array<{ from: string; to: string; amount: number; currency: Currency; householdId: number | null; householdName: string | null }> = [];
    for (const g of groups.values()) {
      const debtors: Array<{ name: string; amount: number }> = [];
      const creditors: Array<{ name: string; amount: number }> = [];
      for (const [name, balance] of g.net.entries()) {
        if (balance < -0.01) debtors.push({ name, amount: -balance });
        else if (balance > 0.01) creditors.push({ name, amount: balance });
      }
      let i = 0;
      let j = 0;
      while (i < debtors.length && j < creditors.length) {
        const pay = roundMoney(Math.min(debtors[i].amount, creditors[j].amount));
        if (pay > 0.01) {
          settlements.push({
            from: debtors[i].name,
            to: creditors[j].name,
            amount: pay,
            currency: g.currency,
            householdId: g.householdId,
            householdName: g.householdId ? householdMap.get(g.householdId) || null : null,
          });
        }
        debtors[i].amount = roundMoney(debtors[i].amount - pay);
        creditors[j].amount = roundMoney(creditors[j].amount - pay);
        if (debtors[i].amount <= 0.01) i++;
        if (creditors[j].amount <= 0.01) j++;
      }
    }

    const details: Record<string, { upiId: string | null; settled: boolean; settledAt: string | null; upiReference: string | null }> = {};
    for (const rec of (sRecords || []) as Array<Record<string, unknown>>) {
      const k = `${rec.from_name}->${rec.to_name}:${rec.currency}:${rec.household_id ?? 'none'}`;
      details[k] = {
        upiId: settingsMap.upiId || null,
        settled: Boolean(rec.settled),
        settledAt: rec.settled_at ? String(rec.settled_at) : null,
        upiReference: rec.upi_reference ? String(rec.upi_reference) : null,
      };
    }

    return json({ settlements, details, myUpiId: settingsMap.upiId || null });
  }

  if (path === '/settlements/settle' && method === 'POST') {
    const { error } = await supabase.from('app_settlement_records').insert({
      owner_id: user.id,
      household_id: body.householdId ? Number(body.householdId) : null,
      from_name: String(body.from || ''),
      to_name: String(body.to || ''),
      amount: roundMoney(Number(body.amount || 0)),
      currency: CURRENCIES.includes(body.currency as Currency) ? body.currency : 'INR',
      settled: body.settled !== false,
      upi_reference: body.upiReference ? String(body.upiReference) : null,
      note: String(body.note || ''),
      settled_at: new Date().toISOString(),
    });
    if (error) throw new ApiError(error.message, 500);
    return json({ ok: true });
  }

  // ─── CSV Export ───
  if (path === '/export.csv' && method === 'GET') {
    const { data, error } = await supabase.from('app_expenses').select('*').order('date', { ascending: false }).order('id', { ascending: false });
    if (error) throw new ApiError(error.message, 500);
    const from = query.get('from') || '';
    const to = query.get('to') || '';
    const category = query.get('category') || '';
    const currency = query.get('currency') || '';
    const type = query.get('type') || '';
    const paymentMode = query.get('paymentMode') || '';

    const rows = (data || [])
      .map(r => mapExpenseRow(r as Record<string, unknown>))
      .filter(e =>
        (!from || e.date >= from) &&
        (!to || e.date <= to) &&
        (!category || e.category === category) &&
        (!currency || e.currency === currency) &&
        (!type || e.type === type) &&
        (!paymentMode || e.paymentMode === paymentMode),
      );

    const header = ['id', 'description', 'amount', 'currency', 'type', 'category', 'payment_mode', 'upi_app', 'upi_reference', 'date', 'notes', 'shared', 'payer', 'split_method', 'shares', 'source'];
    const csv = [
      header.join(','),
      ...rows.map(r => [
        r.id, r.title, r.amount, r.currency, r.type, r.category, r.paymentMode, r.upiApp || '', r.upiReference || '', r.date, r.note, r.shared, r.payer, r.splitMethod, JSON.stringify(r.shares), r.source,
      ].map(csvCell).join(',')),
    ].join('\r\n');
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="bachelorbudget-expenses.csv"',
      },
    });
  }

  // ─── CSV Import ───
  if (path === '/imports/csv/preview' && method === 'POST') {
    const rawCsv = String(body.csv || '').replace(/^\uFEFF/, '').trim();
    if (!rawCsv) throw new ApiError('CSV file is empty.', 400);
    if (rawCsv.startsWith('%PDF-') || rawCsv.startsWith('PK\u0003\u0004')) {
      throw new ApiError('This looks like a PDF or Excel file. Please export your bank statement as .CSV and try again.', 400);
    }
    const lines = rawCsv.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length < 2) throw new ApiError('CSV needs a header row and at least one transaction row.', 400);
    const delimiter = detectCsvDelimiter(lines);
    const headerIdx = findCsvHeaderRow(lines, delimiter);
    const headers = parseCsvLine(lines[headerIdx], delimiter).map(h => h.toLowerCase().replace(/\s+/g, ' ').trim());
    const idx = (...names: string[]) => headers.findIndex(h => names.some(n => h === n || h.includes(n)));
    const dateIdx = idx('transaction date', 'txn date', 'value date', 'posting date', 'value dt', 'txn dt', 'date');
    const titleIdx = idx('description', 'narration', 'particulars', 'merchant', 'payee', 'transaction details', 'details', 'title', 'remark', 'name');
    const amountIdx = idx('txn amount', 'transaction amount', 'amount', 'amt', 'value', 'price', 'paid', 'spend', 'total');
    const isDrCrCol = (h: string) => /^(dr\/?cr|cr\/?dr|debit\/?credit|type|txn type|transaction type)$/.test(h);
    const debitIdx = headers.findIndex(h => !isDrCrCol(h) && /withdrawal|debit|\bdr\b|dr amt|dr amount|outflow|spent/.test(h));
    const creditIdx = headers.findIndex(h => !isDrCrCol(h) && /deposit|credit|\bcr\b|cr amt|cr amount|inflow|received/.test(h));
    const drCrIdx = headers.findIndex(isDrCrCol);
    const catIdx = idx('category');
    const curIdx = idx('currency');
    const noteIdx = idx('notes', 'note');

    if (dateIdx < 0) {
      const sample = headers.slice(0, 5).filter(Boolean).join(', ') || '(empty)';
      throw new ApiError(`No Date column found (detected headers: ${sample}). Make sure you uploaded a .CSV bank statement.`, 400);
    }

    const rows: Array<{ line: number; title: string; amount: number; currency: Currency; category: string; date: string; note: string; type: 'expense' | 'income'; importKey: string }> = [];
    const errors: Array<{ line: number; error: string }> = [];

    for (let i = headerIdx + 1; i < lines.length; i++) {
      const lineNum = i + 1;
      const cols = parseCsvLine(lines[i], delimiter);
      const joined = cols.join(' ').trim();
      if (!joined || /^[\s*=-]+$/.test(joined)) continue;
      if (/^(opening balance|closing balance|statement summary|total\b|generated on|end of statement|page \d)/i.test(joined)) continue;

      const rawDate = String(cols[dateIdx] ?? '').trim();
      const date = normalizeCsvDate(rawDate);
      const title = String(titleIdx >= 0 ? (cols[titleIdx] ?? '') : (cols[0] ?? '')).trim();
      let rawAmt = 0;
      let type: 'expense' | 'income' = 'expense';

      if (debitIdx >= 0 || creditIdx >= 0) {
        const deb = debitIdx >= 0 ? parseCsvAmount(String(cols[debitIdx] ?? '')) : { amount: 0 };
        const cred = creditIdx >= 0 ? parseCsvAmount(String(cols[creditIdx] ?? '')) : { amount: 0 };
        if (Math.abs(deb.amount) > 0) { rawAmt = Math.abs(deb.amount); type = 'expense'; }
        else if (Math.abs(cred.amount) > 0) { rawAmt = Math.abs(cred.amount); type = 'income'; }
      }
      if (rawAmt === 0 && amountIdx >= 0) {
        const parsedAmt = parseCsvAmount(String(cols[amountIdx] ?? ''));
        if (parsedAmt.amount !== 0) {
          rawAmt = Math.abs(parsedAmt.amount);
          if (parsedAmt.hint) {
            type = parsedAmt.hint;
          } else if (drCrIdx >= 0) {
            const typeRaw = String(cols[drCrIdx] ?? '').toLowerCase();
            type = /\b(cr|credit|income|received|deposit)\b/.test(typeRaw) ? 'income' : 'expense';
          }
        }
      }

      if (!date) {
        errors.push({ line: lineNum, error: `Could not read date "${rawDate.slice(0, 24)}". Use YYYY-MM-DD, DD/MM/YYYY, DD-MM-YY, or DD MMM YYYY.` });
        continue;
      }
      if (!title) {
        errors.push({ line: lineNum, error: 'Missing description/narration.' });
        continue;
      }
      if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
        errors.push({ line: lineNum, error: `Missing or zero amount (headers: ${headers.slice(0, 6).join(', ')}).` });
        continue;
      }

      const curRaw = String(curIdx >= 0 ? (cols[curIdx] || 'INR') : 'INR').toUpperCase();
      const currency = CURRENCIES.includes(curRaw as Currency) ? (curRaw as Currency) : 'INR';
      const amount = roundMoney(Math.abs(rawAmt));
      const row = {
        line: lineNum,
        date,
        title: title.slice(0, 100),
        amount,
        currency,
        category: String(catIdx >= 0 && cols[catIdx] ? cols[catIdx] : (type === 'income' ? 'Other income' : 'Other')).slice(0, 40),
        note: String(noteIdx >= 0 ? (cols[noteIdx] || '') : '').slice(0, 300),
        type,
      };
      rows.push({ ...row, importKey: makeCsvKey(row) });
    }
    if (!rows.length) {
      throw new ApiError(errors[0]?.error || 'No valid transaction rows found in CSV.', 400);
    }
    const batchToken = `sb-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    pendingCsvImports.set(batchToken, rows);
    return json({
      batchToken,
      expiresAt: Date.now() + 20 * 60 * 1000,
      validCount: rows.length,
      errors,
      stats: computeStatementStats(rows),
      rows: rows.slice(0, 50).map(({ importKey: _k, ...rest }) => rest),
    });
  }

  if (path === '/imports/pdf/preview' && method === 'POST') {
    if (!checkClientRateLimit('pdf-import', 6, 60_000)) {
      throw new ApiError('Too many PDF reads in a minute. Please wait a moment.', 429);
    }
    const pdfBase64 = String(body.pdfBase64 || '').trim();
    const password = typeof body.password === 'string' && body.password.length > 0 ? body.password : undefined;
    if (!pdfBase64) throw new ApiError('PDF file is empty.', 400);
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (!accessToken) throw new ApiError('Authentication required', 401);

    const fnRes = await fetch(`${supabaseUrl}/functions/v1/parse-pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        apikey: supabaseAnonKey,
      },
      body: JSON.stringify({ pdfBase64, ...(password ? { password } : {}) }),
    });

    const payload = (await fnRes.json().catch(() => ({}))) as {
      rows?: Array<{
        line: number;
        title: string;
        amount: number;
        currency: Currency;
        category: string;
        date: string;
        note: string;
        type: 'expense' | 'income';
        paymentMode?: PaymentMode;
        importKey: string;
      }>;
      errors?: Array<{ line: number; error: string }>;
      stats?: StatementStats | null;
      needsPassword?: boolean;
      passwordIncorrect?: boolean;
      error?: string;
    };

    if (payload.needsPassword || fnRes.status === 422) {
      return json({
        needsPassword: true,
        passwordIncorrect: Boolean(payload.passwordIncorrect),
        error: payload.error || 'This PDF statement is password-protected.',
      }, 422);
    }
    if (!fnRes.ok) {
      throw new ApiError(payload.error || 'Could not parse PDF statement.', fnRes.status);
    }
    const rows = payload.rows || [];
    if (!rows.length) {
      throw new ApiError(payload.errors?.[0]?.error || 'No valid transactions found in this PDF.', 400);
    }
    const batchToken = `sb-pdf-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    pendingCsvImports.set(batchToken, rows);
    return json({
      batchToken,
      expiresAt: Date.now() + 20 * 60 * 1000,
      validCount: rows.length,
      errors: payload.errors || [],
      stats: payload.stats ?? computeStatementStats(rows),
      rows: rows.slice(0, 50).map(({ importKey: _k, ...rest }) => rest),
    });
  }

  if (path === '/imports/csv/confirm' && method === 'POST') {
    const token = String(body.batchToken || '');
    const rows = pendingCsvImports.get(token);
    if (!rows) throw new ApiError('Import preview expired. Please upload the file again.', 404);

    // Fetch existing import_keys in pages of 1000 -> fast bulk dedup for 1000s of rows!
    const existingKeys = new Set<string>();
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data: keyRows, error: kErr } = await supabase
        .from('app_expenses')
        .select('import_key')
        .not('import_key', 'is', null)
        .range(from, from + PAGE - 1);
      if (kErr || !keyRows?.length) break;
      for (const kr of keyRows) {
        if (kr.import_key) existingKeys.add(String(kr.import_key));
      }
      if (keyRows.length < PAGE) break;
    }

    const seenBatch = new Set<string>();
    const toInsert: Array<Record<string, unknown>> = [];
    let duplicates = 0;
    for (const r of rows) {
      if (existingKeys.has(r.importKey) || seenBatch.has(r.importKey)) {
        duplicates++;
        continue;
      }
      seenBatch.add(r.importKey);
      toInsert.push({
        owner_id: user.id,
        title: r.title,
        amount: r.amount,
        currency: r.currency,
        category: r.category,
        date: r.date,
        note: r.note,
        type: r.type,
        payment_mode: r.paymentMode || 'UPI',
        shared: false,
        people: [],
        shares: [],
        payer: 'Me',
        split_method: 'equal',
        source: 'csv',
        import_key: r.importKey,
      });
    }

    let imported = 0;
    const CHUNK = 200;
    for (let i = 0; i < toInsert.length; i += CHUNK) {
      const chunk = toInsert.slice(i, i + CHUNK);
      const { error } = await supabase.from('app_expenses').insert(chunk);
      if (!error) {
        imported += chunk.length;
      } else {
        for (const item of chunk) {
          const single = await supabase.from('app_expenses').insert(item);
          if (!single.error) imported++;
          else if (single.error.code === '23505') duplicates++;
          else throw new ApiError(single.error.message, 500);
        }
      }
    }
    pendingCsvImports.delete(token);
    return json({ imported, duplicates, stats: computeStatementStats(rows) });
  }

  // ─── Supabase Status & Sync ───
  if (path === '/supabase/status' && method === 'GET') {
    return json(await checkClientSupabaseHealth());
  }

  if (path === '/supabase/sync' && method === 'POST') {
    const { count } = await supabase.from('app_expenses').select('id', { count: 'exact', head: true });
    const total = Number(count || 0);
    return json({ total, synced: total, failed: 0, url: supabaseUrl, projectId: supabaseProjectId });
  }

  // ─── Telegram Bot Cloud Sync (via Supabase Edge Function) ───
  if (path === '/telegram/status' && method === 'GET') {
    const { data } = await supabase
      .from('app_telegram_links')
      .select('telegram_username')
      .maybeSingle();
    if (!data) return json({ connected: false });
    return json({
      connected: true,
      telegramUsername: data.telegram_username || 'Linked',
    });
  }

  if (path === '/telegram/code' && method === 'POST') {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = Date.now() + 10 * 60 * 1000;
    await supabase.from('app_telegram_codes').delete().eq('owner_id', user.id);
    const { error } = await supabase.from('app_telegram_codes').insert({
      code,
      owner_id: user.id,
      expires_at: new Date(expiresAt).toISOString(),
    });
    if (error) throw new ApiError(error.message, 500);
    return json({
      code,
      expiresAt,
      botUsername: 'AlrFinBroBot',
    });
  }

  if (path === '/telegram/unlink' && method === 'POST') {
    const { error } = await supabase.from('app_telegram_links').delete().eq('owner_id', user.id);
    if (error) throw new ApiError(error.message, 500);
    return json({ ok: true });
  }

  throw new ApiError(`Endpoint not found: ${method} ${path}`, 404);
}
