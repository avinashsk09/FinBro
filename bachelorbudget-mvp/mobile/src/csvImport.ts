import { CURRENCIES, type Currency, type PaymentMode } from './constants';
import { parseNaturalSpend } from './parser';

export type ParsedCsvRow = {
  line: number;
  title: string;
  amount: number;
  currency: Currency;
  category: string;
  date: string;
  note: string;
  type: 'expense' | 'income';
  paymentMode: PaymentMode;
  importKey: string;
};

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

export type CsvPreviewResult = {
  rows: ParsedCsvRow[];
  errors: Array<{ line: number; error: string }>;
  stats?: StatementStats | null;
};

export function computeStatementStats(rows: Array<{ date: string; amount: number; type: 'expense' | 'income' }>): StatementStats | null {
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
  const zeroSpendDays = Math.max(0, totalDays - activeDays);
  const dailyAvgSpend = Math.round((totalExpense / totalDays) * 100) / 100;
  return {
    firstDate,
    lastDate,
    totalDays,
    activeDays,
    zeroSpendDays,
    totalExpense: Math.round(totalExpense * 100) / 100,
    totalIncome: Math.round(totalIncome * 100) / 100,
    dailyAvgSpend,
  };
}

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

function detectDelimiter(lines: string[]): string {
  const sample = lines.slice(0, 15);
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestScore = -1;
  for (const delim of candidates) {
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

function validYmd(y: number, m: number, d: number): string | null {
  if (y >= 2000 && y <= 2040 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}

function normalizeDate(raw: string): string | null {
  const cleaned = raw.replace(/\uFEFF/g, '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  // YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD (with optional time)
  const ymd = cleaned.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (ymd) return validYmd(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));

  // DD/MM/YYYY, D/M/YY, DD-MM-YYYY, DD.MM.YYYY (Indian bank default: DD/MM)
  const dmy = cleaned.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (dmy) {
    let a = Number(dmy[1]);
    let b = Number(dmy[2]);
    const y = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    // If month slot > 12, swap MM/DD -> DD/MM
    if (b > 12 && a <= 12) {
      const tmp = a;
      a = b;
      b = tmp;
    }
    return validYmd(y, b, a);
  }

  // DD MMM YYYY / DD-MMM-YY / D Dec 2026
  const dMonY = cleaned.match(/^(\d{1,2})[\s\-/.]+([A-Za-z]{3,9})[\s\-/.]+(\d{2,4})\b/);
  if (dMonY) {
    const d = Number(dMonY[1]);
    const m = MONTH_MAP[dMonY[2].toLowerCase()];
    const y = dMonY[3].length === 2 ? 2000 + Number(dMonY[3]) : Number(dMonY[3]);
    if (m) return validYmd(y, m, d);
  }

  // MMM DD YYYY / Dec 25, 2026
  const monDY = cleaned.match(/^([A-Za-z]{3,9})[\s\-/.]+(\d{1,2})[\s\-/.]+(\d{2,4})\b/);
  if (monDY) {
    const m = MONTH_MAP[monDY[1].toLowerCase()];
    const d = Number(monDY[2]);
    const y = monDY[3].length === 2 ? 2000 + Number(monDY[3]) : Number(monDY[3]);
    if (m) return validYmd(y, m, d);
  }

  return null;
}

function parseAmountCell(raw: string): { amount: number; hint?: 'expense' | 'income' } {
  const text = (raw || '').trim();
  if (!text) return { amount: 0 };
  const lower = text.toLowerCase();
  const isCr = /\bcr\b|\(cr\)|\bcredit\b/.test(lower);
  const isDr = /\bdr\b|\(dr\)|\bdebit\b/.test(lower);
  // Strip currency words/dots (like "Rs.", "INR", "USD.", "Dr.", "Cr.") BEFORE extracting number!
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

function findHeaderRowIndex(lines: string[], delimiter: string): number {
  const limit = Math.min(lines.length, 40);
  let bestIdx = -1;
  let bestScore = 0;
  for (let i = 0; i < limit; i++) {
    const cols = parseCsvLine(lines[i], delimiter).map(h => h.toLowerCase().replace(/\s+/g, ' ').trim());
    if (cols.length < 2) continue;
    let score = 0;
    const hasDate = cols.some(h => /date|txn dt|value dt|^dt$/.test(h));
    const hasDesc = cols.some(h => /description|narration|title|particulars|merchant|details|payee|remark|name/.test(h));
    const hasAmt = cols.some(h => /amount|debit|withdrawal|credit|deposit|^dr$|^cr$|value/.test(h));
    if (hasDate) score += 3;
    if (hasDesc) score += 2;
    if (hasAmt) score += 3;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestScore >= 5 ? bestIdx : 0;
}

export function parseBankStatementCsv(rawCsv: string): CsvPreviewResult {
  const sanitized = rawCsv.replace(/^\uFEFF/, '');
  const lines = sanitized.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 2) {
    return { rows: [], errors: [{ line: 1, error: 'CSV needs a header row and at least one transaction row.' }] };
  }

  const delimiter = detectDelimiter(lines);
  const headerIdx = findHeaderRowIndex(lines, delimiter);
  const headers = parseCsvLine(lines[headerIdx], delimiter).map(h => h.toLowerCase().replace(/\s+/g, ' ').trim());
  const findCol = (...names: string[]) => headers.findIndex(h => names.some(n => h === n || h.includes(n)));

  const dateIdx = findCol('transaction date', 'txn date', 'value date', 'posting date', 'value dt', 'txn dt', 'date');
  const titleIdx = findCol('description', 'narration', 'particulars', 'merchant', 'payee', 'transaction details', 'details', 'title', 'remark', 'name');
  const amountIdx = findCol('txn amount', 'transaction amount', 'amount', 'amt', 'value', 'price', 'paid', 'spend', 'total');
  const isDrCrCol = (h: string) => /^(dr\/?cr|cr\/?dr|debit\/?credit|type|txn type|transaction type)$/.test(h);
  const debitIdx = headers.findIndex(h => !isDrCrCol(h) && /withdrawal|debit|\bdr\b|dr amt|dr amount|outflow|spent/.test(h));
  const creditIdx = headers.findIndex(h => !isDrCrCol(h) && /deposit|credit|\bcr\b|cr amt|cr amount|inflow|received/.test(h));
  const drCrIdx = headers.findIndex(isDrCrCol);
  const catIdx = findCol('category');
  const curIdx = findCol('currency');
  const noteIdx = findCol('notes', 'note');
  const modeIdx = findCol('payment_mode', 'payment mode', 'mode', 'channel');

  if (dateIdx < 0) {
    const sample = headers.slice(0, 5).filter(Boolean).join(', ') || '(empty)';
    return {
      rows: [],
      errors: [{
        line: headerIdx + 1,
        error: `No Date column found. Detected headers: ${sample}. Make sure you selected a real .csv bank statement (not a PDF or Excel file).`,
      }],
    };
  }

  const rows: ParsedCsvRow[] = [];
  const errors: Array<{ line: number; error: string }> = [];

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const lineNum = i + 1;
    const cols = parseCsvLine(lines[i], delimiter);
    const joined = cols.join(' ').trim();
    if (!joined || /^[\s*=-]+$/.test(joined)) continue;
    // Skip typical bank footer/summary rows
    if (/^(opening balance|closing balance|statement summary|total\b|generated on|end of statement|page \d)/i.test(joined)) continue;

    const rawDateCell = String(cols[dateIdx] ?? '');
    const date = normalizeDate(rawDateCell);
    const rawTitle = String(titleIdx >= 0 ? (cols[titleIdx] ?? '') : '').trim();

    let amount = 0;
    let inferredType: 'expense' | 'income' = 'expense';

    if (debitIdx >= 0 || creditIdx >= 0) {
      const deb = debitIdx >= 0 ? parseAmountCell(String(cols[debitIdx] ?? '')) : { amount: 0 };
      const cred = creditIdx >= 0 ? parseAmountCell(String(cols[creditIdx] ?? '')) : { amount: 0 };
      if (Math.abs(deb.amount) > 0) {
        amount = Math.abs(deb.amount);
        inferredType = 'expense';
      } else if (Math.abs(cred.amount) > 0) {
        amount = Math.abs(cred.amount);
        inferredType = 'income';
      }
    }
    if (amount === 0 && amountIdx >= 0) {
      const parsedAmt = parseAmountCell(String(cols[amountIdx] ?? ''));
      if (parsedAmt.amount !== 0) {
        amount = Math.abs(parsedAmt.amount);
        if (parsedAmt.hint) {
          inferredType = parsedAmt.hint;
        } else if (drCrIdx >= 0) {
          const t = String(cols[drCrIdx] ?? '').toLowerCase();
          inferredType = /\b(cr|credit|income|received|deposit)\b/.test(t) ? 'income' : 'expense';
        } else if (parsedAmt.amount < 0) {
          inferredType = 'expense';
        }
      }
    }

    if (!date) {
      errors.push({
        line: lineNum,
        error: `Could not read date "${rawDateCell.slice(0, 24)}". Supported formats: YYYY-MM-DD, DD/MM/YYYY, DD-MM-YY, or DD MMM YYYY.`,
      });
      continue;
    }
    if (!rawTitle) {
      errors.push({ line: lineNum, error: 'Missing description/narration.' });
      continue;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      errors.push({
        line: lineNum,
        error: `Missing or zero amount (headers: ${headers.slice(0, 6).join(', ')}).`,
      });
      continue;
    }

    const rounded = Math.round((amount + Number.EPSILON) * 100) / 100;
    const curRaw = (curIdx >= 0 ? cols[curIdx] || 'INR' : 'INR').toUpperCase();
    const currency: Currency = CURRENCIES.includes(curRaw as Currency) ? (curRaw as Currency) : 'INR';
    const smart = parseNaturalSpend(`${rawTitle} ${rounded}`);
    const category = (catIdx >= 0 && cols[catIdx] ? cols[catIdx] : (inferredType === 'income' ? 'Other income' : smart.category)).slice(0, 40);
    const note = (noteIdx >= 0 ? cols[noteIdx] || '' : '').slice(0, 200);
    const rawMode = (modeIdx >= 0 ? cols[modeIdx] || '' : '').toLowerCase();
    const paymentMode: PaymentMode = rawMode.includes('cash')
      ? 'Cash'
      : rawMode.includes('credit')
        ? 'Credit Card'
        : rawMode.includes('debit')
          ? 'Debit Card'
          : rawMode.includes('net')
            ? 'Net Banking'
            : rawMode.includes('wallet')
              ? 'Wallet'
              : 'UPI';

    const title = rawTitle.replace(/\b\d{8,}\b/g, '').trim().slice(0, 80) || rawTitle.slice(0, 80);
    const importKey = `csv:${date}:${title.toLowerCase()}:${rounded.toFixed(2)}:${currency}:${inferredType}`;

    rows.push({
      line: lineNum,
      title,
      amount: rounded,
      currency,
      category,
      date,
      note,
      type: inferredType,
      paymentMode,
      importKey,
    });
  }

  return { rows, errors, stats: computeStatementStats(rows) };
}
