export type Currency = 'INR' | 'USD' | 'EUR' | 'GBP' | 'AED' | 'CAD' | 'AUD';
export type PaymentMode = 'UPI' | 'Cash' | 'Credit Card' | 'Debit Card' | 'Net Banking' | 'Wallet';
export type Vibe = 'College Student' | 'Hostel / PG' | 'First Job';

export const CURRENCIES: Currency[] = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'CAD', 'AUD'];
export const PAYMENT_MODES: PaymentMode[] = ['UPI', 'Cash', 'Credit Card', 'Debit Card', 'Net Banking', 'Wallet'];
export const VIBES: Vibe[] = ['College Student', 'Hostel / PG', 'First Job'];

export const SYMBOL: Record<Currency, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  AED: 'د.إ',
  CAD: 'C$',
  AUD: 'A$',
};

export const RATES_FROM_INR: Record<Currency, number> = {
  INR: 1,
  USD: 0.0119,
  EUR: 0.011,
  GBP: 0.0094,
  AED: 0.0437,
  CAD: 0.0165,
  AUD: 0.0182,
};

export const EXPENSE_CATEGORIES = [
  'Food & drinks',
  'Groceries',
  'Rent / PG',
  'Utilities',
  'Transport',
  'Mobile recharge',
  'Laundry',
  'Gym/Sports',
  'Trips & outings',
  'Gifts',
  'Stationery & Books',
  'Gaming',
  'Fuel',
  'Party',
  'Education',
  'Health',
  'Subscriptions',
  'Shopping',
  'Entertainment',
  'Other',
];

export const INCOME_CATEGORIES = ['Salary', 'Allowance', 'Freelance income', 'Other income'];
export const CATEGORIES = [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES];

export const CATEGORY_EMOJIS: Record<string, string> = {
  'Food & drinks': '🍔',
  'Groceries': '🛒',
  'Rent / PG': '🏠',
  'Utilities': '⚡',
  'Transport': '🚌',
  'Mobile recharge': '📱',
  'Laundry': '🧺',
  'Gym/Sports': '🏋️',
  'Trips & outings': '✈️',
  'Gifts': '🎁',
  'Stationery & Books': '📚',
  'Gaming': '🎮',
  'Fuel': '⛽',
  'Party': '🎉',
  'Education': '🎓',
  'Health': '💊',
  'Subscriptions': '📺',
  'Shopping': '🛍️',
  'Entertainment': '🎬',
  'Other': '🪙',
  'Salary': '💼',
  'Allowance': '💰',
  'Freelance income': '💻',
  'Other income': '✨',
};

export const formatMoney = (amount: number, currency: Currency = 'INR') => {
  const abs = Math.abs(Number(amount || 0));
  return `${SYMBOL[currency]}${abs.toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 0 })}`;
};

export const todayKey = (date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const currentMonthKey = () => todayKey().slice(0, 7);

export const convertCurrency = (amount: number, from: Currency, to: Currency) => {
  if (from === to) return Math.round((amount + Number.EPSILON) * 100) / 100;
  const inInr = amount / (RATES_FROM_INR[from] || 1);
  return Math.round((inInr * (RATES_FROM_INR[to] || 1) + Number.EPSILON) * 100) / 100;
};

export const defaultPresetsForVibe = (vibe: string) => {
  if (vibe === 'First Job') {
    return [
      { title: 'Filter Coffee', amount: 30, category: 'Food & drinks', payment_mode: 'UPI', display_order: 1 },
      { title: 'Office Lunch', amount: 150, category: 'Food & drinks', payment_mode: 'UPI', display_order: 2 },
      { title: 'Cab / Metro', amount: 80, category: 'Transport', payment_mode: 'UPI', display_order: 3 },
      { title: 'Mobile Recharge', amount: 299, category: 'Mobile recharge', payment_mode: 'UPI', display_order: 4 },
    ];
  }
  if (vibe === 'Hostel / PG') {
    return [
      { title: 'Chai & Samosa', amount: 30, category: 'Food & drinks', payment_mode: 'UPI', display_order: 1 },
      { title: 'Mess / Tiffin', amount: 90, category: 'Food & drinks', payment_mode: 'UPI', display_order: 2 },
      { title: 'Laundry', amount: 60, category: 'Laundry', payment_mode: 'Cash', display_order: 3 },
      { title: 'Auto Fare', amount: 40, category: 'Transport', payment_mode: 'Cash', display_order: 4 },
    ];
  }
  return [
    { title: 'Chai / Coffee', amount: 20, category: 'Food & drinks', payment_mode: 'UPI', display_order: 1 },
    { title: 'Canteen Lunch', amount: 80, category: 'Food & drinks', payment_mode: 'UPI', display_order: 2 },
    { title: 'Printouts', amount: 30, category: 'Stationery & Books', payment_mode: 'Cash', display_order: 3 },
    { title: 'Auto / Bus', amount: 40, category: 'Transport', payment_mode: 'Cash', display_order: 4 },
  ];
};
