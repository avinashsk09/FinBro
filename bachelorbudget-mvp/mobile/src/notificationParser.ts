import { type PaymentMode, todayKey } from './constants';
import { parseNaturalSpend } from './parser';

export type RawUpiNotification = {
  id: string;
  sig?: string;
  packageName: string;
  title: string;
  text: string;
  timestamp: number;
};

export type DetectedTransaction = {
  dedupKey: string;
  title: string;
  amount: number;
  category: string;
  type: 'expense' | 'income';
  paymentMode: PaymentMode;
  upiApp: string | null;
  upiReference: string | null;
  date: string;
  timestamp: number;
  // NOTE: Raw SMS/message body is intentionally NOT returned or stored for user privacy.
};

const APP_MAP: Array<[RegExp, string]> = [
  [/paisa|gpay|google\.android\.apps\.nbu/i, 'GPay'],
  [/phonepe/i, 'PhonePe'],
  [/paytm/i, 'Paytm'],
  [/npci\.upiapp|bhim/i, 'BHIM'],
  [/dreamplug|cred/i, 'Cred'],
  [/amazon/i, 'Other'],
  [/whatsapp/i, 'Other'],
];

// Safety guard: strictly reject OTPs, credentials, PII, failed payments, and promos
const SENSITIVE_OR_IGNORE_PATTERNS =
  /\b(otp|one[\s-]?time[\s-]?password|verification\s*code|auth(?:entication)?\s*code|login\s*code|passcode|password|mpin|upi[\s-]?pin|atm[\s-]?pin|t[\s-]?pin|cvv|cvc|secret|do\s+not\s+share|never\s+share|aadhaar|aadhar|pan\s+no|reset\s+link|failed|declined|unsuccessful|insufficient|reversed\s+attempt|cashback\s+offer|flat\s+\d+%|promo|voucher|win\s+up\s+to|payment\s+request|requested\s+₹|requested\s+rs|collect\s+request)\b/i;

const INCOME_PATTERNS =
  /\b(credited|received|deposited|refund|cashback\s+credited|sent\s+you|paid\s+you|added\s+to)\b/i;

const EXPENSE_PATTERNS =
  /\b(debited|paid|spent|sent|withdrawn|purchase|transferred\s+to|paid\s+to)\b/i;

function sanitizeMerchant(raw: string): string {
  return raw
    // Strip masked or full account/card/phone digit sequences
    .replace(/\b(?:a\/c|acct?|account|card|no\.?|xx+|x+)\s*[a-z0-9*x\-]*\d{2,}\b/gi, '')
    .replace(/\b\d{6,}\b/g, '')
    .replace(/[^A-Za-z0-9&'.\- ]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 50);
}

export function detectUpiApp(packageName: string, combined: string): string | null {
  for (const [regex, name] of APP_MAP) {
    if (regex.test(packageName) || regex.test(combined)) return name;
  }
  return null;
}

export function parseUpiNotification(raw: RawUpiNotification): DetectedTransaction | null {
  const combined = `${raw.title || ''} ${raw.text || ''}`.trim().slice(0, 2000);
  if (!combined || combined.length < 6) return null;
  if (SENSITIVE_OR_IGNORE_PATTERNS.test(combined)) return null;

  // Extract INR amount (supports commas like ₹1,250.50 or Rs. 280)
  const amtMatch = combined.match(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!amtMatch) return null;
  const amount = Number(amtMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) return null;

  const isIncome = INCOME_PATTERNS.test(combined) && !/\bdebited\b/i.test(combined);
  const isExpense = EXPENSE_PATTERNS.test(combined);
  if (!isIncome && !isExpense) return null;

  const type: 'expense' | 'income' = isIncome ? 'income' : 'expense';
  const upiApp = detectUpiApp(raw.packageName || '', combined);

  // Extract UPI reference number (6–22 alphanumeric UTR/RRN)
  const refMatch = combined.match(/(?:upi\s*ref|ref(?:erence)?(?:\s*no\.?)?|utr|txn\s*id)[:\s#]*([A-Za-z0-9]{6,22})/i);
  const upiReference = refMatch ? refMatch[1] : null;

  // Extract merchant / person name cleanly
  let merchant = '';
  const toMatch = combined.match(/\b(?:to|at|towards)\s+([A-Za-z0-9&'.\- ]{2,32}?)(?:\s+(?:on|via|using|from|sent|paid|debited|ref|upi|utr|avl|bal|is|for|ending|\.)|$)/i);
  const fromMatch = combined.match(/\bfrom\s+([A-Za-z0-9&'.\- ]{2,32}?)(?:\s+(?:on|via|using|sent|paid|credited|ref|upi|utr|to|avl|bal|\.)|$)/i);

  if (type === 'expense' && toMatch && !/^(a\/c|acct|account|your|bank|xx\d+)/i.test(toMatch[1].trim())) {
    merchant = sanitizeMerchant(toMatch[1]);
  } else if (type === 'income' && fromMatch && !/^(a\/c|acct|account|your|bank|xx\d+)/i.test(fromMatch[1].trim())) {
    merchant = sanitizeMerchant(fromMatch[1]);
  }

  // Fallback to smart parser for category & title
  const smart = parseNaturalSpend(merchant ? `${merchant} ${amount}` : `${type === 'income' ? 'Received' : 'Payment'} ${amount}`);
  let title = merchant || (type === 'income' ? 'UPI Received' : 'UPI Payment');
  title = sanitizeMerchant(title) || (type === 'income' ? 'UPI Received' : 'UPI Payment');
  title = title.charAt(0).toUpperCase() + title.slice(1);

  const category = type === 'income' ? 'Other income' : smart.category;
  const paymentMode: PaymentMode =
    /\bcredit\s*card\b/i.test(combined)
      ? 'Credit Card'
      : /\bdebit\s*card\b/i.test(combined)
        ? 'Debit Card'
        : 'UPI';

  // Use explicit DD-MM-YY(YY) date if present in alert, otherwise timestamp/today
  const dateMatch = combined.match(/\b(\d{2})[-/](\d{2})[-/](\d{2,4})\b/);
  let date = '';
  if (dateMatch) {
    const day = Number(dateMatch[1]);
    const mon = Number(dateMatch[2]);
    const yr = dateMatch[3].length === 2 ? 2000 + Number(dateMatch[3]) : Number(dateMatch[3]);
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31 && yr >= 2020 && yr <= 2035) {
      date = `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  if (!date) {
    const d = new Date(raw.timestamp || Date.now());
    date = Number.isNaN(d.getTime())
      ? todayKey()
      : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // Strong deduplication key
  const minuteBucket = Math.floor((raw.timestamp || Date.now()) / 120000);
  const dedupKey = upiReference
    ? `ref:${upiReference}`
    : `n:${type}:${amount.toFixed(2)}:${title.toLowerCase()}:${minuteBucket}`;

  return {
    dedupKey,
    title,
    amount,
    category,
    type,
    paymentMode,
    upiApp,
    upiReference,
    date,
    timestamp: raw.timestamp || Date.now(),
  };
}
