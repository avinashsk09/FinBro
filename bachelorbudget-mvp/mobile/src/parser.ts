import { type PaymentMode, todayKey } from './constants';

export type ParsedExpense = {
  valid: boolean;
  title: string;
  amount: number;
  category: string;
  paymentMode: PaymentMode;
  shared: boolean;
  people: string[];
  date: string;
};

const CATEGORY_RULES: Array<[RegExp, string]> = [
  [/\b(chai|tea|coffee|biryani|dosa|lunch|dinner|breakfast|food|swiggy|zomato|canteen|mess|pizza|burger|snack|samosa|momos|maggi)\b/i, 'Food & drinks'],
  [/\b(grocer|milk|bread|veg|fruit|blinkit|zepto|instamart|dmart)\b/i, 'Groceries'],
  [/\b(rent|pg|hostel|flat|deposit)\b/i, 'Rent / PG'],
  [/\b(wifi|internet|electric|bill|water|gas|light)\b/i, 'Utilities'],
  [/\b(auto|cab|uber|ola|rapido|bus|metro|train|ticket|travel|fare)\b/i, 'Transport'],
  [/\b(recharge|jio|airtel|vi|mobile|sim)\b/i, 'Mobile recharge'],
  [/\b(laundry|wash|iron|dhobi)\b/i, 'Laundry'],
  [/\b(gym|sport|cricket|badminton|protein|workout)\b/i, 'Gym/Sports'],
  [/\b(petrol|diesel|fuel|hp|bharat)\b/i, 'Fuel'],
  [/\b(print|xerox|book|pen|notebook|stationery)\b/i, 'Stationery & Books'],
  [/\b(movie|netflix|spotify|prime|hotstar|subscription)\b/i, 'Subscriptions'],
  [/\b(med|pharmacy|doctor|health|tablet)\b/i, 'Health'],
  [/\b(shop|amazon|flipkart|myntra|clothes|shoe)\b/i, 'Shopping'],
];

export function parseNaturalSpend(input: string): ParsedExpense {
  const raw = input.trim();
  const baseDate = new Date();
  let date = todayKey(baseDate);
  if (/\byesterday\b/i.test(raw)) {
    const y = new Date(baseDate);
    y.setDate(y.getDate() - 1);
    date = todayKey(y);
  }

  const amountMatch = raw.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)/i);
  const amount = amountMatch ? Number(amountMatch[1]) : 0;

  let paymentMode: PaymentMode = 'UPI';
  if (/\bcash\b/i.test(raw)) paymentMode = 'Cash';
  else if (/\bcredit\b/i.test(raw)) paymentMode = 'Credit Card';
  else if (/\bdebit\b/i.test(raw)) paymentMode = 'Debit Card';
  else if (/\bnet\s?bank/i.test(raw)) paymentMode = 'Net Banking';
  else if (/\bwallet\b/i.test(raw)) paymentMode = 'Wallet';

  let category = 'Other';
  for (const [pattern, cat] of CATEGORY_RULES) {
    if (pattern.test(raw)) {
      category = cat;
      break;
    }
  }

  let shared = false;
  let people: string[] = [];
  const splitMatch = raw.match(/\bsplit(?:\s+with)?\s+([a-zA-Z,\s]+?)(?:\s+via|\s+cash|\s+upi|\s+yesterday|$)/i);
  if (splitMatch) {
    shared = true;
    people = splitMatch[1]
      .split(/,|\band\b/i)
      .map(n => n.trim())
      .filter(n => n.length > 0 && n.toLowerCase() !== 'me');
  } else if (/\bsplit\b/i.test(raw)) {
    shared = true;
    people = ['Roommate'];
  }

  let title = raw
    .replace(/(?:₹|rs\.?|inr)?\s*\d+(?:\.\d{1,2})?/gi, '')
    .replace(/\b(via|by|using|on|in|for|with|and|upi|gpay|phonepe|paytm|cred|cash|credit|debit|card|yesterday|today)\b/gi, '')
    .replace(/\bsplit(?:\s+with)?\s+[a-zA-Z,\s]*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!title) title = category === 'Other' ? 'Quick spend' : category;
  title = title.charAt(0).toUpperCase() + title.slice(1);

  return {
    valid: Number.isFinite(amount) && amount > 0,
    title: title.slice(0, 80),
    amount,
    category,
    paymentMode,
    shared,
    people,
    date,
  };
}
