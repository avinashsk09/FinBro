import { supabase } from './supabase';
import {
  type Currency,
  type PaymentMode,
  convertCurrency,
  currentMonthKey,
  defaultPresetsForVibe,
  todayKey,
} from './constants';

export type ParticipantShare = { name: string; amount: number };

export type Expense = {
  id: number;
  title: string;
  amount: number;
  currency: Currency;
  category: string;
  date: string;
  note: string;
  shared: boolean;
  people: string[];
  shares: ParticipantShare[];
  payer: string;
  splitMethod: 'equal' | 'custom';
  householdId: number | null;
  accountId: number | null;
  type: 'expense' | 'income';
  paymentMode: PaymentMode;
};

export type Goal = { id: number; name: string; target: number; saved: number; currency: Currency };
export type Account = { id: number; name: string; currency: Currency; openingBalance: number; openingDate: string; currentBalance: number };
export type Household = { id: number; name: string; members: string[] };
export type CategoryBudget = { id: number; month: string; category: string; amount: number; currency: Currency };
export type PresetItem = { id: number; title: string; amount: number; category: string; currency: Currency; paymentMode: PaymentMode };
export type SettlementItem = { from: string; to: string; amount: number; currency: Currency; householdId: number | null; householdName: string | null };

export type UserSettings = {
  username: string;
  monthlyBudget: number;
  warningThreshold: number;
  preferredCurrency: Currency;
  upiId: string;
  vibe: string;
};

export type DashboardData = {
  expenses: Expense[];
  goals: Goal[];
  accounts: Account[];
  households: Household[];
  categoryBudgets: CategoryBudget[];
  presets: PresetItem[];
  settlements: SettlementItem[];
  settings: UserSettings;
};

const roundMoney = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export function splitEqual(amount: number, participants: string[]): ParticipantShare[] {
  const uniq = [...new Set(participants.map(p => p.trim()).filter(Boolean))];
  if (!uniq.length) return [];
  const cents = Math.round(amount * 100);
  const each = Math.floor(cents / uniq.length);
  const rem = cents - each * uniq.length;
  return uniq.map((name, idx) => ({ name, amount: (each + (idx < rem ? 1 : 0)) / 100 }));
}

export function personalShare(e: Expense): number {
  if (!e.shared) return e.amount;
  const shares = e.shares.length ? e.shares : splitEqual(e.amount, ['Me', ...e.people]);
  const mine = shares.find(s => s.name.toLowerCase() === 'me');
  return mine ? Number(mine.amount) : e.amount;
}

const mapExpense = (r: Record<string, unknown>): Expense => ({
  id: Number(r.id),
  title: String(r.title ?? ''),
  amount: Number(r.amount ?? 0),
  currency: (r.currency as Currency) || 'INR',
  category: String(r.category ?? 'Other'),
  date: String(r.date ?? '').slice(0, 10),
  note: String(r.note ?? ''),
  shared: Boolean(r.shared),
  people: Array.isArray(r.people) ? r.people : [],
  shares: Array.isArray(r.shares) ? r.shares : [],
  payer: String(r.payer ?? 'Me'),
  splitMethod: r.split_method === 'custom' ? 'custom' : 'equal',
  householdId: r.household_id == null ? null : Number(r.household_id),
  accountId: r.account_id == null ? null : Number(r.account_id),
  type: r.type === 'income' ? 'income' : 'expense',
  paymentMode: (String(r.payment_mode || 'UPI')) as PaymentMode,
});

export function computeSettlements(expenses: Expense[], households: Household[], month: string): SettlementItem[] {
  const hMap = new Map(households.map(h => [h.id, h.name]));
  const shared = expenses.filter(e => e.shared && e.date.startsWith(month));
  const groups = new Map<string, { householdId: number | null; currency: Currency; net: Map<string, number> }>();

  for (const tx of shared) {
    const key = `${tx.householdId ?? 'none'}|${tx.currency}`;
    if (!groups.has(key)) groups.set(key, { householdId: tx.householdId, currency: tx.currency, net: new Map() });
    const g = groups.get(key)!;
    const shares = tx.shares.length ? tx.shares : splitEqual(tx.amount, ['Me', tx.payer || 'Me', ...tx.people]);
    for (const s of shares) g.net.set(s.name, roundMoney((g.net.get(s.name) || 0) - Number(s.amount)));
    g.net.set(tx.payer || 'Me', roundMoney((g.net.get(tx.payer || 'Me') || 0) + tx.amount));
  }

  const out: SettlementItem[] = [];
  for (const g of groups.values()) {
    const debtors: Array<{ name: string; amount: number }> = [];
    const creditors: Array<{ name: string; amount: number }> = [];
    for (const [name, bal] of g.net.entries()) {
      if (bal < -0.01) debtors.push({ name, amount: -bal });
      else if (bal > 0.01) creditors.push({ name, amount: bal });
    }
    let i = 0;
    let j = 0;
    while (i < debtors.length && j < creditors.length) {
      const pay = roundMoney(Math.min(debtors[i].amount, creditors[j].amount));
      if (pay > 0.01) {
        out.push({
          from: debtors[i].name,
          to: creditors[j].name,
          amount: pay,
          currency: g.currency,
          householdId: g.householdId,
          householdName: g.householdId ? hMap.get(g.householdId) || null : null,
        });
      }
      debtors[i].amount = roundMoney(debtors[i].amount - pay);
      creditors[j].amount = roundMoney(creditors[j].amount - pay);
      if (debtors[i].amount <= 0.01) i++;
      if (creditors[j].amount <= 0.01) j++;
    }
  }
  return out;
}

export async function fetchAllData(userId: string, userEmail: string, month = currentMonthKey()): Promise<DashboardData> {
  const [txRes, goalRes, accRes, trfRes, hhRes, bRes, pRes, sRes] = await Promise.all([
    supabase.from('app_expenses').select('*').order('date', { ascending: false }).order('id', { ascending: false }),
    supabase.from('app_goals').select('*').order('id', { ascending: true }),
    supabase.from('app_accounts').select('*').order('id', { ascending: true }),
    supabase.from('app_transfers').select('*'),
    supabase.from('app_households').select('*').order('id', { ascending: true }),
    supabase.from('app_budgets').select('*').eq('month', month).order('category', { ascending: true }),
    supabase.from('app_quick_presets').select('*').order('display_order', { ascending: true }).order('id', { ascending: true }),
    supabase.from('app_settings').select('key,value'),
  ]);

  const settingsMap = Object.fromEntries((sRes.data || []).map((r: { key: string; value: string }) => [r.key, r.value]));
  const settings: UserSettings = {
    username: settingsMap.username || userEmail.split('@')[0] || 'FinBro',
    monthlyBudget: Number(settingsMap.monthlyBudget ?? 0),
    warningThreshold: Number(settingsMap.warningThreshold ?? 80),
    preferredCurrency: (settingsMap.preferredCurrency as Currency) || 'INR',
    upiId: settingsMap.upiId || '',
    vibe: settingsMap.vibe || 'College Student',
  };

  const expenses = (txRes.data || []).map(r => mapExpense(r as Record<string, unknown>));
  const goals: Goal[] = (goalRes.data || []).map((g: Record<string, unknown>) => ({
    id: Number(g.id),
    name: String(g.name),
    target: Number(g.target),
    saved: Number(g.saved),
    currency: (g.currency as Currency) || 'INR',
  }));

  const transfers = (trfRes.data || []) as Array<Record<string, unknown>>;
  const accounts: Account[] = (accRes.data || []).map((a: Record<string, unknown>) => {
    const id = Number(a.id);
    const openingDate = String(a.opening_date || '').slice(0, 10);
    let balance = Number(a.opening_balance || 0);
    for (const tx of expenses) {
      if (tx.accountId !== id) continue;
      if (openingDate && tx.date < openingDate) continue;
      balance += tx.type === 'income' ? tx.amount : -tx.amount;
    }
    for (const tr of transfers) {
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
  });

  const households: Household[] = (hhRes.data || []).map((h: Record<string, unknown>) => ({
    id: Number(h.id),
    name: String(h.name),
    members: Array.isArray(h.members) ? h.members : [],
  }));

  const categoryBudgets: CategoryBudget[] = (bRes.data || []).map((b: Record<string, unknown>) => ({
    id: Number(b.id),
    month: String(b.month),
    category: String(b.category),
    amount: Number(b.amount),
    currency: (b.currency as Currency) || 'INR',
  }));

  let presetRows = (pRes.data || []) as Array<Record<string, unknown>>;
  if (!presetRows.length) {
    const defaults = defaultPresetsForVibe(settings.vibe).map(p => ({ ...p, owner_id: userId, currency: 'INR' }));
    const seeded = await supabase.from('app_quick_presets').insert(defaults).select('*');
    if (!seeded.error && seeded.data) presetRows = seeded.data as Array<Record<string, unknown>>;
  }
  const presets: PresetItem[] = presetRows.map(p => ({
    id: Number(p.id),
    title: String(p.title),
    amount: Number(p.amount),
    category: String(p.category),
    currency: (p.currency as Currency) || 'INR',
    paymentMode: (p.payment_mode as PaymentMode) || 'UPI',
  }));

  return {
    expenses,
    goals,
    accounts,
    households,
    categoryBudgets,
    presets,
    settlements: computeSettlements(expenses, households, month),
    settings,
  };
}

export async function saveTransaction(
  userId: string,
  payload: {
    id?: number;
    title: string;
    amount: number;
    currency: Currency;
    category: string;
    date?: string;
    note?: string;
    type: 'expense' | 'income';
    paymentMode: PaymentMode;
    shared?: boolean;
    people?: string[];
    accountId?: number | null;
    householdId?: number | null;
    upiApp?: string | null;
    upiReference?: string | null;
  },
): Promise<Expense> {
  const shared = payload.type === 'expense' && Boolean(payload.shared);
  const people = shared ? (payload.people || []).map(p => p.trim()).filter(Boolean) : [];
  const shares = shared ? splitEqual(payload.amount, ['Me', ...people]) : [];
  const row = {
    owner_id: userId,
    title: payload.title.trim(),
    amount: roundMoney(payload.amount),
    currency: payload.currency,
    category: payload.category,
    date: payload.date || todayKey(),
    note: (payload.note || '').trim(),
    type: payload.type,
    payment_mode: payload.paymentMode,
    upi_app: payload.upiApp ?? null,
    upi_reference: payload.upiReference ?? null,
    shared,
    people,
    payer: 'Me',
    split_method: 'equal',
    shares,
    account_id: payload.accountId ?? null,
    household_id: shared ? payload.householdId ?? null : null,
    source: 'manual',
    updated_at: new Date().toISOString(),
  };

  if (payload.id) {
    const { data, error } = await supabase.from('app_expenses').update(row).eq('id', payload.id).select('*').single();
    if (error) throw new Error(error.message);
    return mapExpense(data as Record<string, unknown>);
  }
  const { data, error } = await supabase.from('app_expenses').insert(row).select('*').single();
  if (error) throw new Error(error.message);
  return mapExpense(data as Record<string, unknown>);
}

export async function deleteTransaction(id: number) {
  const { error } = await supabase.from('app_expenses').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function updateSettings(userId: string, partial: Partial<UserSettings>) {
  const rows: Array<{ owner_id: string; key: string; value: string }> = [];
  if (partial.username !== undefined) rows.push({ owner_id: userId, key: 'username', value: partial.username.trim() });
  if (partial.monthlyBudget !== undefined) rows.push({ owner_id: userId, key: 'monthlyBudget', value: String(partial.monthlyBudget) });
  if (partial.warningThreshold !== undefined) rows.push({ owner_id: userId, key: 'warningThreshold', value: String(partial.warningThreshold) });
  if (partial.preferredCurrency !== undefined) rows.push({ owner_id: userId, key: 'preferredCurrency', value: partial.preferredCurrency });
  if (partial.upiId !== undefined) rows.push({ owner_id: userId, key: 'upiId', value: partial.upiId.trim() });
  if (partial.vibe !== undefined) rows.push({ owner_id: userId, key: 'vibe', value: partial.vibe });
  if (rows.length) {
    const { error } = await supabase.from('app_settings').upsert(rows, { onConflict: 'owner_id,key' });
    if (error) throw new Error(error.message);
  }
}

export async function saveGoal(userId: string, goal: { id?: number; name: string; target: number; saved: number; currency: Currency }) {
  const row = { owner_id: userId, name: goal.name.trim(), target: roundMoney(goal.target), saved: roundMoney(goal.saved), currency: goal.currency };
  const res = goal.id
    ? await supabase.from('app_goals').update(row).eq('id', goal.id)
    : await supabase.from('app_goals').insert(row);
  if (res.error) throw new Error(res.error.message);
}

export async function deleteGoal(id: number) {
  const { error } = await supabase.from('app_goals').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function addAccount(userId: string, acc: { name: string; openingBalance: number; currency: Currency }) {
  const { error } = await supabase.from('app_accounts').insert({
    owner_id: userId,
    name: acc.name.trim(),
    opening_balance: roundMoney(acc.openingBalance),
    currency: acc.currency,
    opening_date: todayKey(),
  });
  if (error) throw new Error(error.message);
}

export async function addHousehold(userId: string, name: string, members: string[]) {
  const { error } = await supabase.from('app_households').insert({
    owner_id: userId,
    name: name.trim(),
    members: members.map(m => m.trim()).filter(Boolean),
  });
  if (error) throw new Error(error.message);
}

export async function markSettled(userId: string, item: SettlementItem) {
  const { error } = await supabase.from('app_settlement_records').insert({
    owner_id: userId,
    household_id: item.householdId,
    from_name: item.from,
    to_name: item.to,
    amount: item.amount,
    currency: item.currency,
    settled: true,
    settled_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
}

export function monthlyTotals(expenses: Expense[], currency: Currency, month: string) {
  let spent = 0;
  let income = 0;
  const byCategory: Record<string, number> = {};
  for (const tx of expenses) {
    if (!tx.date.startsWith(month)) continue;
    if (tx.type === 'income') {
      income = roundMoney(income + convertCurrency(tx.amount, tx.currency, currency));
    } else {
      const amt = convertCurrency(personalShare(tx), tx.currency, currency);
      spent = roundMoney(spent + amt);
      byCategory[tx.category] = roundMoney((byCategory[tx.category] || 0) + amt);
    }
  }
  return { spent, income, byCategory };
}

export async function importCsvRows(
  userId: string,
  rows: Array<{
    title: string;
    amount: number;
    currency: Currency;
    category: string;
    date: string;
    note: string;
    type: 'expense' | 'income';
    paymentMode: PaymentMode;
    importKey: string;
  }>,
  onProgress?: (done: number, total: number) => void,
): Promise<{ imported: number; duplicates: number }> {
  // Fetch all existing import_keys in pages of 1000 so we deduplicate 1000s of rows in ~1s!
  const existingKeys = new Set<string>();
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('app_expenses')
      .select('import_key')
      .not('import_key', 'is', null)
      .range(from, from + PAGE - 1);
    if (error) break;
    if (!data?.length) break;
    for (const row of data) {
      if (row.import_key) existingKeys.add(String(row.import_key));
    }
    if (data.length < PAGE) break;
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
      owner_id: userId,
      title: r.title,
      amount: roundMoney(r.amount),
      currency: r.currency,
      category: r.category,
      date: r.date,
      note: r.note,
      type: r.type,
      payment_mode: r.paymentMode,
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
  const CHUNK = 150;
  for (let i = 0; i < toInsert.length; i += CHUNK) {
    const chunk = toInsert.slice(i, i + CHUNK);
    const { error } = await supabase.from('app_expenses').insert(chunk);
    if (!error) {
      imported += chunk.length;
    } else {
      // Fallback row-by-row if a single row in the chunk hit a unique constraint race
      for (const item of chunk) {
        const single = await supabase.from('app_expenses').insert(item);
        if (!single.error) imported++;
        else if (single.error.code === '23505') duplicates++;
        else throw new Error(single.error.message);
      }
    }
    onProgress?.(Math.min(i + chunk.length, toInsert.length), toInsert.length);
  }
  return { imported, duplicates };
}

export async function getTelegramLinkStatus(): Promise<{ connected: boolean; username?: string }> {
  const { data } = await supabase.from('app_telegram_links').select('telegram_username').maybeSingle();
  if (!data) return { connected: false };
  return { connected: true, username: String(data.telegram_username || 'Linked') };
}

export async function generateTelegramLinkCode(userId: string): Promise<string> {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await supabase.from('app_telegram_codes').delete().eq('owner_id', userId);
  const { error } = await supabase.from('app_telegram_codes').insert({ code, owner_id: userId, expires_at: expiresAt });
  if (error) throw new Error(error.message);
  return code;
}

export async function unlinkTelegram(userId: string): Promise<void> {
  const { error } = await supabase.from('app_telegram_links').delete().eq('owner_id', userId);
  if (error) throw new Error(error.message);
}
