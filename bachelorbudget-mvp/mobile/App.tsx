import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Home,
  LogOut,
  PieChart,
  Plus,
  Receipt,
  Send,
  Settings,
  Sparkles,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react-native';
import { supabase } from './src/supabase';
import { Colors } from './src/theme';
import {
  CATEGORY_EMOJIS,
  CURRENCIES,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  PAYMENT_MODES,
  VIBES,
  type Currency,
  type PaymentMode,
  currentMonthKey,
  formatMoney,
  todayKey,
} from './src/constants';
import { parseNaturalSpend } from './src/parser';
import { type DetectedTransaction, parseUpiNotification } from './src/notificationParser';
import { type CsvPreviewResult, parseBankStatementCsv } from './src/csvImport';
import { parseBankStatementPdf } from './src/pdfImport';
import { consumeSharedText } from './src/shareIntent';
import { type AppRelease, checkForAppUpdate } from './src/updateChecker';
import { APP_VERSION_NAME } from './src/version';
import {
  type DashboardData,
  type Expense,
  type Goal,
  addAccount,
  addHousehold,
  deleteGoal,
  deleteTransaction,
  fetchAllData,
  generateTelegramLinkCode,
  getTelegramLinkStatus,
  importCsvRows,
  markSettled,
  monthlyTotals,
  saveGoal,
  saveTransaction,
  unlinkTelegram,
  updateSettings,
} from './src/data';

type Tab = 'Home' | 'History' | 'Budget' | 'Splits' | 'Settings';

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <FinBroRoot />
    </SafeAreaProvider>
  );
}

function FinBroRoot() {
  const [session, setSession] = useState<Session | null>(null);
  const [booted, setBooted] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<AppRelease | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  const runUpdateCheck = useCallback(async (manual = false) => {
    const release = await checkForAppUpdate();
    if (release) {
      setUpdateDismissed(false);
      setAvailableUpdate(release);
    } else if (manual) {
      Alert.alert('Up to date!', `You are already on the latest version (FinBro v${APP_VERSION_NAME}).`);
    }
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setBooted(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    // Check for app updates on every fresh launch
    void runUpdateCheck(false);
    const appSub = AppState.addEventListener('change', state => {
      if (state === 'active') void runUpdateCheck(false);
    });
    return () => {
      listener.subscription.unsubscribe();
      appSub.remove();
    };
  }, [runUpdateCheck]);

  if (!booted) {
    return (
      <View style={[styles.screen, styles.center]}>
        <ActivityIndicator color={Colors.mint} size="large" />
        <Text style={[styles.mutedText, { marginTop: 12 }]}>Loading FinBro…</Text>
      </View>
    );
  }

  return (
    <>
      {!session?.user ? (
        <AuthGate onSignedIn={() => void supabase.auth.getSession().then(({ data }) => setSession(data.session))} />
      ) : (
        <MainApp
          userId={session.user.id}
          userEmail={session.user.email || ''}
          onCheckForUpdates={() => void runUpdateCheck(true)}
        />
      )}
      {availableUpdate && !updateDismissed && (
        <UpdateModal
          release={availableUpdate}
          onLater={() => {
            if (!availableUpdate.forceUpdate) setUpdateDismissed(true);
          }}
        />
      )}
    </>
  );
}

/* ─── Automatic In-App Update Popup Modal ─── */
function UpdateModal({ release, onLater }: { release: AppRelease; onLater: () => void }) {
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onLater}>
      <View style={[styles.modalBackdrop, { justifyContent: 'center', padding: 22 }]}>
        <View style={styles.updateCard}>
          <View style={styles.updateIconWrap}>
            <Download size={26} color={Colors.white} />
          </View>
          <Text style={styles.eyebrowCenter}>NEW UPDATE AVAILABLE</Text>
          <Text style={styles.updateTitle}>FinBro v{release.versionName}</Text>
          <View style={styles.versionPill}>
            <Text style={styles.versionPillText}>v{APP_VERSION_NAME}  →  v{release.versionName}</Text>
          </View>

          <View style={styles.notesBox}>
            <Text style={styles.notesLabel}>What's New</Text>
            <Text style={styles.notesText}>{release.releaseNotes}</Text>
          </View>

          <TouchableOpacity
            style={styles.primaryBtn}
            activeOpacity={0.85}
            onPress={() => {
              void Linking.openURL(release.apkUrl).catch(() =>
                Alert.alert('Download link', `Open this link in Chrome:\n${release.apkUrl}`),
              );
            }}
          >
            <Download size={18} color={Colors.white} />
            <Text style={styles.primaryBtnText}>Update Now</Text>
          </TouchableOpacity>

          {!release.forceUpdate && (
            <TouchableOpacity style={styles.outlineBtn} onPress={onLater}>
              <Text style={styles.outlineBtnText}>Later</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
}

/* ─── Simple Sign In / Sign Up Screen ─── */
function AuthGate({ onSignedIn }: { onSignedIn: () => void }) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);

  const isSignUp = mode === 'signup';

  const switchMode = (next: 'signin' | 'signup') => {
    setMode(next);
    setError('');
    setInfo('');
  };

  const handleSubmit = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setLoading(true);
    setError('');
    setInfo('');
    try {
      if (isSignUp) {
        const { data, error: err } = await supabase.auth.signUp({ email: cleanEmail, password });
        if (err) {
          const msg = err.message.toLowerCase();
          if (msg.includes('rate limit')) {
            // Try signing in directly in case the account was already created
            const retry = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
            if (!retry.error && retry.data.session) {
              onSignedIn();
              return;
            }
            setMode('signin');
            setError('Too many signup emails right now. Turn off "Confirm email" in Supabase Auth settings, or sign in with your existing account.');
            return;
          }
          if (msg.includes('already registered') || msg.includes('already exists')) {
            setMode('signin');
            setInfo('This email already has an account. Just tap Sign in!');
            return;
          }
          throw err;
        }
        if (data.session && data.user) {
          if (name.trim()) {
            await updateSettings(data.user.id, { username: name.trim() }).catch(() => {});
          }
          onSignedIn();
          return;
        }
        setMode('signin');
        setInfo('Account created! Confirm your email (or turn off "Confirm email" in Supabase), then tap Sign in.');
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
        if (err) {
          const msg = err.message.toLowerCase();
          if (msg.includes('email not confirmed')) {
            setError('Please confirm your email first, or turn off "Confirm email" in Supabase Auth settings.');
            return;
          }
          if (msg.includes('invalid login')) {
            setError('Wrong email or password. Double-check and try again.');
            return;
          }
          throw err;
        }
        onSignedIn();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={[styles.screen, styles.center, { padding: 20 }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ width: '100%' }}>
        <View style={styles.authCard}>
          <View style={styles.brandRow}>
            <View style={styles.brandIcon}>
              <Wallet size={22} color={Colors.white} />
            </View>
            <Text style={styles.brandText}>
              Fin<Text style={{ color: Colors.primary }}>Bro</Text>
            </Text>
          </View>

          <View style={styles.tabSwitch}>
            <TouchableOpacity
              style={[styles.tabSwitchItem, !isSignUp && styles.tabSwitchActive]}
              onPress={() => switchMode('signin')}
            >
              <Text style={[styles.tabSwitchText, !isSignUp && { color: Colors.white }]}>Sign in</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabSwitchItem, isSignUp && styles.tabSwitchActive]}
              onPress={() => switchMode('signup')}
            >
              <Text style={[styles.tabSwitchText, isSignUp && { color: Colors.white }]}>Sign up</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.authTitle}>{isSignUp ? 'Create account' : 'Welcome back'}</Text>
          <Text style={styles.authSub}>
            {isSignUp ? 'Enter your details to start tracking.' : 'Sign in to open your budget.'}
          </Text>

          {!!info && (
            <View style={[styles.errorBanner, { backgroundColor: Colors.primaryLight, borderColor: 'rgba(16,185,129,0.4)' }]}>
              <Text style={[styles.errorText, { color: Colors.mint }]}>{info}</Text>
            </View>
          )}
          {!!error && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          {isSignUp && (
            <View>
              <Text style={styles.label}>Name (optional)</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Avinash"
                placeholderTextColor={Colors.dim}
                value={name}
                onChangeText={setName}
              />
            </View>
          )}

          <View>
            <Text style={styles.label}>Email</Text>
            <TextInput
              style={styles.input}
              placeholder="you@example.com"
              placeholderTextColor={Colors.dim}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
            />
          </View>

          <View>
            <Text style={styles.label}>Password</Text>
            <View style={styles.pwWrap}>
              <TextInput
                style={[styles.input, { flex: 1, borderWidth: 0 }]}
                placeholder="Min 6 characters"
                placeholderTextColor={Colors.dim}
                secureTextEntry={!showPw}
                value={password}
                onChangeText={setPassword}
                onSubmitEditing={() => void handleSubmit()}
              />
              <TouchableOpacity onPress={() => setShowPw(!showPw)} style={{ padding: 10 }}>
                {showPw ? <EyeOff size={18} color={Colors.muted} /> : <Eye size={18} color={Colors.muted} />}
              </TouchableOpacity>
            </View>
          </View>

          <TouchableOpacity
            style={[styles.primaryBtn, loading && { opacity: 0.65 }]}
            disabled={loading}
            onPress={() => void handleSubmit()}
            activeOpacity={0.85}
          >
            <Text style={styles.primaryBtnText}>
              {loading ? 'Please wait…' : isSignUp ? 'Create account' : 'Sign in'}
            </Text>
          </TouchableOpacity>

          <Text style={styles.footnote}>Synced live with fin-bro-liart.vercel.app</Text>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/* ─── Main Logged-In Mobile App ─── */
function MainApp({
  userId,
  userEmail,
  onCheckForUpdates,
}: {
  userId: string;
  userEmail: string;
  onCheckForUpdates: () => void;
}) {
  const [tab, setTab] = useState<Tab>('Home');
  const [data, setData] = useState<DashboardData | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [smartText, setSmartText] = useState('');
  const [search, setSearch] = useState('');
  const [txModal, setTxModal] = useState<{ open: boolean; editing?: Expense }>({ open: false });
  const [undoItem, setUndoItem] = useState<{ id: number; title: string; amount: number } | null>(null);
  const [currency, setCurrency] = useState<Currency>('INR');
  const [smsModalOpen, setSmsModalOpen] = useState(false);
  const [sharedPending, setSharedPending] = useState<DetectedTransaction | null>(null);
  const [sharedSource, setSharedSource] = useState<'Share' | 'Clipboard'>('Share');
  const [clipboardEnabled, setClipboardEnabled] = useState(true);
  const [csvPreview, setCsvPreview] = useState<{ fileName: string; data: CsvPreviewResult } | null>(null);
  const [importingCsv, setImportingCsv] = useState(false);
  const [importProgress, setImportProgress] = useState('');
  const [readingStatement, setReadingStatement] = useState(false);
  const [pdfPrompt, setPdfPrompt] = useState<{ fileName: string; base64: string; error: string } | null>(null);
  const [pdfPassword, setPdfPassword] = useState('');
  const [autoBanner, setAutoBanner] = useState('');
  const month = currentMonthKey();

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const next = await fetchAllData(userId, userEmail, month);
      setData(next);
      setCurrency(next.settings.preferredCurrency || 'INR');
    } catch (err) {
      Alert.alert('Sync error', err instanceof Error ? err.message : 'Could not load your data.');
    } finally {
      setRefreshing(false);
    }
  }, [userId, userEmail, month]);

  const checkIncomingPaymentText = useCallback(async () => {
    // 1. Check explicit Share -> FinBro or Highlight -> FinBro first
    const shared = await consumeSharedText();
    if (shared) {
      const parsed = parseUpiNotification({
        id: `share-${Date.now()}`,
        packageName: '',
        title: '',
        text: shared,
        timestamp: Date.now(),
      });
      if (!parsed) {
        Alert.alert(
          'Nothing saved (Safety Check)',
          'This message was ignored because it is not a payment alert or contains sensitive info (like OTP, PIN, or CVV).',
        );
        return;
      }
      setSharedSource('Share');
      setSharedPending(parsed);
      return;
    }

    // 2. Smart Clipboard Auto-Detect (only when user keeps toggle ON)
    try {
      const pref = await AsyncStorage.getItem('finbro_clip_detect');
      const enabled = pref === null ? true : pref === 'true';
      setClipboardEnabled(enabled);
      if (!enabled) return;

      const clip = (await Clipboard.getStringAsync())?.trim();
      if (!clip || clip.length < 10 || clip.length > 1500) return;

      const parsed = parseUpiNotification({
        id: `clip-${Date.now()}`,
        packageName: '',
        title: '',
        text: clip,
        timestamp: Date.now(),
      });
      if (!parsed) return;

      const lastKey = await AsyncStorage.getItem('finbro_last_clip_key');
      if (lastKey === parsed.dedupKey) return;
      await AsyncStorage.setItem('finbro_last_clip_key', parsed.dedupKey);
      setSharedSource('Clipboard');
      setSharedPending(parsed);
    } catch {
      // Never block app launch on clipboard errors
    }
  }, []);

  const runPdfImport = async (fileName: string, base64: string, password?: string) => {
    setReadingStatement(true);
    try {
      const outcome = await parseBankStatementPdf(base64, password);
      if (!outcome.ok) {
        if (outcome.needsPassword) {
          setPdfPrompt({ fileName, base64, error: outcome.error });
          return;
        }
        setPdfPrompt(null);
        setPdfPassword('');
        Alert.alert('PDF import failed', outcome.error);
        return;
      }
      setPdfPrompt(null);
      setPdfPassword('');
      if (!outcome.data.rows.length) {
        Alert.alert(
          'No transactions found',
          outcome.data.errors[0]?.error || 'Could not detect transactions in this PDF. Try exporting as CSV from your bank app.',
        );
        return;
      }
      setCsvPreview({ fileName, data: outcome.data });
      if (outcome.truncated) {
        setAutoBanner('Showing first 30 pages of your PDF statement.');
      }
    } finally {
      setReadingStatement(false);
    }
  };

  const pickCsvStatement = async () => {
    if (readingStatement) return;
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'text/csv', 'text/comma-separated-values', 'text/plain', '*/*'],
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !picked.assets?.length) return;
      const file = picked.assets[0];
      const fileName = file.name || 'statement';
      const isPdf = /\.pdf$/i.test(fileName) || (file.mimeType || '').toLowerCase() === 'application/pdf';

      if (isPdf) {
        if (file.size && file.size > 10 * 1024 * 1024) {
          Alert.alert('PDF too large', 'Please pick a PDF smaller than 10 MB.');
          return;
        }
        setReadingStatement(true);
        const base64 = await FileSystem.readAsStringAsync(file.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        await runPdfImport(fileName, base64);
        return;
      }

      if (/\.(xlsx?|xlsm|doc|docx|png|jpe?g|webp|zip)$/i.test(fileName)) {
        Alert.alert(
          'Unsupported file format',
          'FinBro supports .CSV and .PDF bank statements. Excel (.xlsx/.xls) files cannot be read directly — export as CSV or PDF.',
        );
        return;
      }
      const content = await FileSystem.readAsStringAsync(file.uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      if (content.startsWith('%PDF-')) {
        setReadingStatement(true);
        const base64 = await FileSystem.readAsStringAsync(file.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        await runPdfImport(fileName, base64);
        return;
      }
      if (content.startsWith('PK\u0003\u0004')) {
        Alert.alert(
          'Not a CSV or PDF file',
          'This file looks like an Excel workbook. Please export your bank statement as .PDF or .CSV and try again.',
        );
        return;
      }
      const result = parseBankStatementCsv(content);
      if (!result.rows.length) {
        Alert.alert(
          'No valid transactions found',
          result.errors[0]?.error || 'Make sure your CSV has date, description/narration, and amount/debit/credit columns.',
        );
        return;
      }
      setCsvPreview({ fileName, data: result });
    } catch (err) {
      Alert.alert('Import error', err instanceof Error ? err.message : 'Could not read statement file.');
    } finally {
      setReadingStatement(false);
    }
  };

  useEffect(() => {
    void load();
    void checkIncomingPaymentText();
  }, [load, checkIncomingPaymentText]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') void checkIncomingPaymentText();
    });
    return () => sub.remove();
  }, [checkIncomingPaymentText]);

  useEffect(() => {
    if (!autoBanner) return;
    const t = setTimeout(() => setAutoBanner(''), 5000);
    return () => clearTimeout(t);
  }, [autoBanner]);

  useEffect(() => {
    if (!undoItem) return;
    const t = setTimeout(() => setUndoItem(null), 5000);
    return () => clearTimeout(t);
  }, [undoItem]);

  const totals = useMemo(
    () => (data ? monthlyTotals(data.expenses, currency, month) : { spent: 0, income: 0, byCategory: {} }),
    [data, currency, month],
  );
  const balance = useMemo(
    () => (data ? data.accounts.filter(a => a.currency === currency).reduce((s, a) => s + a.currentBalance, 0) : 0),
    [data, currency],
  );
  const hasAccounts = (data?.accounts.filter(a => a.currency === currency).length ?? 0) > 0;
  const budget = data?.settings.monthlyBudget ?? 0;
  const budgetRemaining = budget > 0 ? budget - totals.spent : null;
  const budgetPct = budget > 0 ? Math.min(100, (totals.spent / budget) * 100) : 0;

  const quickLog = async (title: string, amount: number, category: string, paymentMode: PaymentMode, shared = false, people: string[] = []) => {
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const saved = await saveTransaction(userId, {
        title,
        amount,
        currency,
        category,
        type: 'expense',
        paymentMode,
        shared,
        people,
      });
      setUndoItem({ id: saved.id, title: saved.title, amount: saved.amount });
      await load();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Could not save spend.');
    }
  };

  const submitSmart = async () => {
    if (!smartText.trim()) return;
    const parsed = parseNaturalSpend(smartText);
    if (!parsed.valid) {
      Alert.alert('Could not understand amount', 'Try examples like: "Chai 20", "Swiggy 280 via UPI", or "Dinner 600 split rahul"');
      return;
    }
    setSmartText('');
    await quickLog(parsed.title, parsed.amount, parsed.category, parsed.paymentMode, parsed.shared, parsed.people);
  };

  const handleDelete = (tx: Expense) => {
    Alert.alert('Delete transaction?', `Remove "${tx.title}" (${formatMoney(tx.amount, tx.currency)})?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteTransaction(tx.id);
            await load();
          } catch (err) {
            Alert.alert('Error', err instanceof Error ? err.message : 'Delete failed.');
          }
        },
      },
    ]);
  };

  if (!data) {
    return (
      <View style={[styles.screen, styles.center]}>
        <ActivityIndicator color={Colors.mint} size="large" />
        <Text style={[styles.mutedText, { marginTop: 12 }]}>Syncing your FinBro budget…</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      {/* Top Header */}
      <View style={styles.topbar}>
        <View>
          <Text style={styles.topbarEyebrow}>FINBRO • {month}</Text>
          <Text style={styles.topbarTitle}>Hey, {data.settings.username}</Text>
        </View>
        <View style={styles.currencyBadge}>
          <Text style={styles.currencyBadgeText}>{currency}</Text>
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingBottom: 110 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={Colors.mint} />}
      >
        {tab === 'Home' && (
          <>
            {/* Hero Balance Card */}
            <View style={styles.heroCard}>
              <Text style={styles.heroLabel}>CURRENT BALANCE • {currency}</Text>
              <Text style={styles.heroBalance}>{hasAccounts ? formatMoney(balance, currency) : '—'}</Text>
              {!hasAccounts && (
                <TouchableOpacity onPress={() => setTab('Settings')}>
                  <Text style={styles.linkText}>+ Add starting balance in Settings</Text>
                </TouchableOpacity>
              )}

              <View style={styles.metricsRow}>
                <View style={styles.metricTile}>
                  <Text style={styles.metricLabel}>INCOME</Text>
                  <Text style={[styles.metricValue, { color: Colors.mint }]}>{formatMoney(totals.income, currency)}</Text>
                </View>
                <View style={styles.metricTile}>
                  <Text style={styles.metricLabel}>EXPENSES</Text>
                  <Text style={[styles.metricValue, { color: Colors.danger }]}>{formatMoney(totals.spent, currency)}</Text>
                </View>
                <View style={styles.metricTile}>
                  <Text style={styles.metricLabel}>LEFT</Text>
                  <Text style={styles.metricValue}>
                    {budgetRemaining === null ? '—' : formatMoney(budgetRemaining, currency)}
                  </Text>
                </View>
              </View>
            </View>

            {/* Smart Natural Language Input */}
            <View style={styles.smartBox}>
              <Sparkles size={18} color={Colors.mint} />
              <TextInput
                style={styles.smartInput}
                placeholder="Chai 20, Swiggy 280, Dinner 600 split rahul"
                placeholderTextColor={Colors.dim}
                value={smartText}
                onChangeText={setSmartText}
                onSubmitEditing={() => void submitSmart()}
                returnKeyType="done"
              />
              {smartText.trim().length > 0 && (
                <TouchableOpacity style={styles.smartSend} onPress={() => void submitSmart()}>
                  <Text style={styles.smartSendText}>Log</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Success Banner + 1-Tap Bank/UPI SMS Importer */}
            {!!autoBanner && (
              <View style={styles.autoBanner}>
                <CheckCircle2 size={16} color={Colors.mint} />
                <Text style={[styles.featurePillText, { color: Colors.mint, flex: 1 }]}>{autoBanner}</Text>
              </View>
            )}

            <TouchableOpacity
              style={styles.upiSetupBanner}
              onPress={() => setSmsModalOpen(true)}
              activeOpacity={0.85}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.upiSetupTitle}>Share or Paste Bank / UPI SMS</Text>
                <Text style={styles.txMeta}>In Messages, tap Share → FinBro (or paste here). Raw SMS is never uploaded.</Text>
              </View>
              <Text style={styles.linkText}>Paste →</Text>
            </TouchableOpacity>

            {/* Quick Tap Presets */}
            <Text style={styles.sectionTitle}>⚡ Quick Tap Spends</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 18 }}>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {data.presets.map(p => (
                  <TouchableOpacity
                    key={p.id}
                    style={styles.presetChip}
                    onPress={() => void quickLog(p.title, p.amount, p.category, p.paymentMode)}
                  >
                    <Text style={{ fontSize: 15 }}>{CATEGORY_EMOJIS[p.category] || '🪙'}</Text>
                    <Text style={styles.presetTitle}>{p.title}</Text>
                    <Text style={styles.presetAmt}>{formatMoney(p.amount, p.currency)}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            {/* Recent Transactions */}
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Recent Activity</Text>
              <TouchableOpacity onPress={() => setTab('History')}>
                <Text style={styles.linkText}>View all</Text>
              </TouchableOpacity>
            </View>

            {data.expenses.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>No transactions yet</Text>
                <Text style={styles.mutedText}>Try typing "Chai 20" above or tap the + button!</Text>
              </View>
            ) : (
              data.expenses.slice(0, 6).map(tx => (
                <TxRow
                  key={tx.id}
                  tx={tx}
                  onEdit={() => setTxModal({ open: true, editing: tx })}
                  onDelete={() => handleDelete(tx)}
                />
              ))
            )}
          </>
        )}

        {tab === 'History' && (
          <>
            <TouchableOpacity
              style={[styles.upiSetupBanner, { marginBottom: 14 }]}
              onPress={() => void pickCsvStatement()}
              activeOpacity={0.85}
            >
              <FileSpreadsheet size={20} color={Colors.mint} />
              <View style={{ flex: 1 }}>
                <Text style={styles.upiSetupTitle}>
                  {readingStatement ? 'Reading statement…' : 'Import Statement (.pdf / .csv)'}
                </Text>
                <Text style={styles.txMeta}>Pick a PhonePe, GPay, Paytm, or bank PDF/CSV from Downloads — skips duplicates automatically.</Text>
              </View>
              <Text style={styles.linkText}>Import →</Text>
            </TouchableOpacity>
            <TextInput
              style={[styles.input, { marginBottom: 14 }]}
              placeholder="Search title, category, or mode…"
              placeholderTextColor={Colors.dim}
              value={search}
              onChangeText={setSearch}
            />
            {data.expenses
              .filter(tx => {
                const q = search.trim().toLowerCase();
                if (!q) return true;
                return (
                  tx.title.toLowerCase().includes(q) ||
                  tx.category.toLowerCase().includes(q) ||
                  tx.paymentMode.toLowerCase().includes(q)
                );
              })
              .map(tx => (
                <TxRow
                  key={tx.id}
                  tx={tx}
                  onEdit={() => setTxModal({ open: true, editing: tx })}
                  onDelete={() => handleDelete(tx)}
                />
              ))}
          </>
        )}

        {tab === 'Budget' && (
          <BudgetTab
            userId={userId}
            budget={budget}
            spent={totals.spent}
            budgetPct={budgetPct}
            byCategory={totals.byCategory}
            goals={data.goals}
            currency={currency}
            onSaved={() => void load()}
          />
        )}

        {tab === 'Splits' && (
          <SplitsTab
            userId={userId}
            households={data.households}
            settlements={data.settlements}
            upiId={data.settings.upiId}
            onSaved={() => void load()}
          />
        )}

        {tab === 'Settings' && (
          <SettingsTab
            userId={userId}
            userEmail={userEmail}
            settings={data.settings}
            accounts={data.accounts}
            clipboardEnabled={clipboardEnabled}
            onToggleClipboard={async () => {
              const next = !clipboardEnabled;
              setClipboardEnabled(next);
              await AsyncStorage.setItem('finbro_clip_detect', String(next)).catch(() => {});
            }}
            onOpenSmsPaste={() => setSmsModalOpen(true)}
            onPickCsv={() => void pickCsvStatement()}
            onCheckForUpdates={onCheckForUpdates}
            onSaved={() => void load()}
          />
        )}
      </ScrollView>

      {/* Undo Toast */}
      {undoItem && (
        <View style={styles.undoToast}>
          <Text style={styles.undoText}>
            Logged {undoItem.title} ({formatMoney(undoItem.amount, currency)})
          </Text>
          <TouchableOpacity
            onPress={async () => {
              await deleteTransaction(undoItem.id);
              setUndoItem(null);
              await load();
            }}
          >
            <Text style={styles.undoBtn}>UNDO</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Floating Add Button */}
      <TouchableOpacity
        style={styles.fab}
        activeOpacity={0.85}
        onPress={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          setTxModal({ open: true });
        }}
      >
        <Plus size={26} color={Colors.white} />
      </TouchableOpacity>

      {/* Bottom Tab Navigation */}
      <View style={styles.bottomNav}>
        {([
          ['Home', Home],
          ['History', Receipt],
          ['Budget', PieChart],
          ['Splits', Users],
          ['Settings', Settings],
        ] as Array<[Tab, React.ComponentType<{ size: number; color: string }>]>).map(([name, Icon]) => {
          const active = tab === name;
          return (
            <TouchableOpacity key={name} style={styles.navItem} onPress={() => setTab(name)}>
              <Icon size={20} color={active ? Colors.mint : Colors.dim} />
              <Text style={[styles.navText, active && { color: Colors.mint }]}>{name}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Review & Save Modal for "Share / Highlight / Clipboard → FinBro" */}
      {sharedPending && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setSharedPending(null)}>
          <View style={[styles.modalBackdrop, { justifyContent: 'center', padding: 20 }]}>
            <View style={styles.updateCard}>
              <Text style={styles.eyebrowCenter}>{sharedSource.toUpperCase()} PAYMENT DETECTED</Text>
              <Text style={styles.updateTitle}>{sharedPending.title}</Text>
              <View style={styles.versionPill}>
                <Text style={styles.versionPillText}>
                  {sharedPending.type === 'income' ? '+' : '-'}{formatMoney(sharedPending.amount, 'INR')}  •  {sharedPending.category}
                </Text>
              </View>
              <View style={styles.notesBox}>
                <Text style={styles.notesText}>
                  Mode: {sharedPending.paymentMode}{sharedPending.upiApp ? ` (${sharedPending.upiApp})` : ''}{'\n'}
                  Date: {sharedPending.date}{'\n'}
                  {sharedPending.upiReference ? `Ref: ${sharedPending.upiReference}\n` : ''}
                  Privacy: Raw message text is discarded locally and never stored.
                </Text>
              </View>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={async () => {
                  try {
                    const dup = sharedPending.upiReference && data.expenses.some(
                      e => e.note && e.note.includes(sharedPending.upiReference!),
                    );
                    if (dup) {
                      Alert.alert('Already logged', `Ref ${sharedPending.upiReference} is already in your transactions.`);
                      setSharedPending(null);
                      return;
                    }
                    await saveTransaction(userId, {
                      title: sharedPending.title,
                      amount: sharedPending.amount,
                      currency: 'INR',
                      category: sharedPending.category,
                      date: sharedPending.date,
                      note: `Added via ${sharedSource}${sharedPending.upiApp ? ` (${sharedPending.upiApp})` : ''}${sharedPending.upiReference ? ` Ref: ${sharedPending.upiReference}` : ''}`,
                      type: sharedPending.type,
                      paymentMode: sharedPending.paymentMode,
                      upiApp: sharedPending.upiApp,
                      upiReference: sharedPending.upiReference,
                    });
                    setSharedPending(null);
                    setAutoBanner(`Saved ${sharedPending.title} (${formatMoney(sharedPending.amount, 'INR')})!`);
                    await load();
                  } catch (err) {
                    Alert.alert('Save failed', err instanceof Error ? err.message : 'Could not save payment.');
                  }
                }}
              >
                <CheckCircle2 size={18} color={Colors.white} />
                <Text style={styles.primaryBtnText}>Save Payment</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.outlineBtn} onPress={() => setSharedPending(null)}>
                <Text style={styles.outlineBtnText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}

      {/* Password-Protected PDF Modal */}
      {pdfPrompt && (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => {
            setPdfPrompt(null);
            setPdfPassword('');
          }}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <View style={styles.sectionHeader}>
                <Text style={styles.cardTitle}>Unlock PDF Statement</Text>
                <TouchableOpacity
                  onPress={() => {
                    setPdfPrompt(null);
                    setPdfPassword('');
                  }}
                >
                  <X size={20} color={Colors.muted} />
                </TouchableOpacity>
              </View>
              <Text style={[styles.txMeta, { marginBottom: 10 }]}>
                {pdfPrompt.fileName} — {pdfPrompt.error}
              </Text>
              <TextInput
                style={styles.input}
                placeholder="PDF password (never saved)"
                placeholderTextColor={Colors.subtle}
                secureTextEntry
                autoCapitalize="none"
                value={pdfPassword}
                onChangeText={setPdfPassword}
              />
              <TouchableOpacity
                style={[styles.primaryBtn, { marginTop: 12 }, readingStatement && { opacity: 0.6 }]}
                disabled={readingStatement || !pdfPassword.trim()}
                onPress={() => void runPdfImport(pdfPrompt.fileName, pdfPrompt.base64, pdfPassword)}
              >
                <Text style={styles.primaryBtnText}>
                  {readingStatement ? 'Unlocking…' : 'Unlock & Preview'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}

      {/* CSV / PDF Bank Statement Preview Modal */}
      {csvPreview && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setCsvPreview(null)}>
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <View style={styles.sectionHeader}>
                <Text style={styles.cardTitle}>Import Preview</Text>
                <TouchableOpacity onPress={() => setCsvPreview(null)}><X size={20} color={Colors.muted} /></TouchableOpacity>
              </View>
              <Text style={[styles.txMeta, { marginBottom: 8 }]}>
                {csvPreview.fileName} • {csvPreview.data.rows.length} valid row(s)
                {csvPreview.data.errors.length ? ` • ${csvPreview.data.errors.length} skipped` : ''}
              </Text>
              {csvPreview.data.stats && (
                <View style={[styles.notesBox, { marginBottom: 10 }]}>
                  <Text style={styles.notesLabel}>
                    {csvPreview.data.stats.totalDays} day(s) ({csvPreview.data.stats.firstDate} → {csvPreview.data.stats.lastDate})
                  </Text>
                  <Text style={styles.txMeta}>
                    {csvPreview.data.stats.activeDays} active spend day(s) • {csvPreview.data.stats.zeroSpendDays} zero-spend day(s) • avg {formatMoney(csvPreview.data.stats.dailyAvgSpend, 'INR')}/day
                  </Text>
                </View>
              )}
              <ScrollView style={{ maxHeight: 280 }}>
                {csvPreview.data.rows.slice(0, 20).map(row => (
                  <View key={row.line} style={styles.listRow}>
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text style={styles.txTitle} numberOfLines={1}>Line {row.line} · {row.title}</Text>
                      <Text style={styles.txMeta}>{row.date} • {row.category} • {row.type}</Text>
                    </View>
                    <Text style={[styles.txAmount, { color: row.type === 'income' ? Colors.mint : Colors.ink }]}>
                      {row.type === 'income' ? '+' : '-'}{formatMoney(row.amount, row.currency)}
                    </Text>
                  </View>
                ))}
                {csvPreview.data.errors.slice(0, 5).map(err => (
                  <Text key={err.line} style={[styles.errorText, { marginTop: 4 }]}>
                    Line {err.line}: {err.error}
                  </Text>
                ))}
              </ScrollView>
              <TouchableOpacity
                style={[styles.primaryBtn, { marginTop: 14 }, importingCsv && { opacity: 0.6 }]}
                disabled={importingCsv}
                onPress={async () => {
                  setImportingCsv(true);
                  setImportProgress(`Preparing ${csvPreview.data.rows.length} row(s)…`);
                  try {
                    const res = await importCsvRows(userId, csvPreview.data.rows, (done, total) => {
                      setImportProgress(`Importing ${done} / ${total}…`);
                    });
                    const dayNote = csvPreview.data.stats ? ` across ${csvPreview.data.stats.totalDays} days` : '';
                    setCsvPreview(null);
                    setAutoBanner(`Imported ${res.imported} row(s)${dayNote}, ${res.duplicates} duplicate(s) skipped!`);
                    await load();
                  } catch (err) {
                    Alert.alert('Import error', err instanceof Error ? err.message : 'Could not import statement.');
                  } finally {
                    setImportingCsv(false);
                    setImportProgress('');
                  }
                }}
              >
                <FileSpreadsheet size={16} color={Colors.white} />
                <Text style={styles.primaryBtnText}>
                  {importingCsv ? (importProgress || 'Importing…') : `Import ${csvPreview.data.rows.length} transactions`}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}

      {/* Smart Bank / UPI SMS Paste Modal */}
      {smsModalOpen && (
        <SmsPasteModal
          userId={userId}
          onClose={() => setSmsModalOpen(false)}
          onImported={async (count) => {
            setSmsModalOpen(false);
            setAutoBanner(`Imported ${count} payment${count === 1 ? '' : 's'} from SMS!`);
            await load();
          }}
        />
      )}

      {/* Add / Edit Transaction Modal */}
      {txModal.open && (
        <TransactionModal
          userId={userId}
          editing={txModal.editing}
          defaultCurrency={currency}
          onClose={() => setTxModal({ open: false })}
          onSaved={async () => {
            setTxModal({ open: false });
            await load();
          }}
        />
      )}
    </SafeAreaView>
  );
}

/* ─── Transaction Row ─── */
function TxRow({ tx, onEdit, onDelete }: { tx: Expense; onEdit: () => void; onDelete: () => void }) {
  const isIncome = tx.type === 'income';
  return (
    <TouchableOpacity style={styles.txRow} onPress={onEdit} activeOpacity={0.8}>
      <View style={[styles.txIcon, isIncome && { backgroundColor: Colors.primaryLight }]}>
        <Text style={{ fontSize: 19 }}>{CATEGORY_EMOJIS[tx.category] || '🪙'}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.txTitle} numberOfLines={1}>{tx.title}</Text>
        <Text style={styles.txMeta}>
          {tx.category} • {tx.paymentMode} • {tx.date}
          {tx.shared ? ` • Split` : ''}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', marginRight: 8 }}>
        <Text style={[styles.txAmount, { color: isIncome ? Colors.mint : Colors.ink }]}>
          {isIncome ? '+' : '-'}{formatMoney(tx.amount, tx.currency)}
        </Text>
      </View>
      <TouchableOpacity onPress={onDelete} hitSlop={10}>
        <Trash2 size={16} color={Colors.dim} />
      </TouchableOpacity>
    </TouchableOpacity>
  );
}

/* ─── Budget & Goals Tab ─── */
function BudgetTab({
  userId, budget, spent, budgetPct, byCategory, goals, currency, onSaved,
}: {
  userId: string;
  budget: number;
  spent: number;
  budgetPct: number;
  byCategory: Record<string, number>;
  goals: Goal[];
  currency: Currency;
  onSaved: () => void;
}) {
  const [budgetInput, setBudgetInput] = useState(budget > 0 ? String(budget) : '');
  const [goalName, setGoalName] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalSaved, setGoalSaved] = useState('0');

  const topCats = Object.entries(byCategory).sort((a, b) => b[1] - a[1]).slice(0, 6);

  return (
    <View style={{ gap: 16 }}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Monthly Budget</Text>
        <Text style={styles.bigStat}>
          {formatMoney(spent, currency)} <Text style={styles.mutedText}>/ {budget > 0 ? formatMoney(budget, currency) : 'Not set'}</Text>
        </Text>
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              {
                width: `${Math.min(100, budgetPct)}%`,
                backgroundColor: budgetPct >= 100 ? Colors.danger : budgetPct >= 80 ? Colors.warning : Colors.primary,
              },
            ]}
          />
        </View>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            placeholder="Monthly budget (INR)"
            placeholderTextColor={Colors.dim}
            keyboardType="numeric"
            value={budgetInput}
            onChangeText={setBudgetInput}
          />
          <TouchableOpacity
            style={styles.smallPrimaryBtn}
            onPress={async () => {
              const val = Number(budgetInput);
              if (!Number.isFinite(val) || val < 0) return;
              await updateSettings(userId, { monthlyBudget: val });
              onSaved();
            }}
          >
            <Text style={styles.primaryBtnText}>Save</Text>
          </TouchableOpacity>
        </View>
      </View>

      {topCats.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Top Categories</Text>
          {topCats.map(([cat, amt]) => (
            <View key={cat} style={styles.listRow}>
              <Text style={styles.listLabel}>{CATEGORY_EMOJIS[cat] || '🪙'} {cat}</Text>
              <Text style={styles.listValue}>{formatMoney(amt, currency)}</Text>
            </View>
          ))}
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Savings Goals</Text>
        {goals.map(g => {
          const pct = g.target > 0 ? Math.min(100, (g.saved / g.target) * 100) : 0;
          return (
            <View key={g.id} style={styles.goalItem}>
              <View style={styles.sectionHeader}>
                <Text style={styles.txTitle}>{g.name}</Text>
                <TouchableOpacity onPress={async () => { await deleteGoal(g.id); onSaved(); }}>
                  <Trash2 size={15} color={Colors.dim} />
                </TouchableOpacity>
              </View>
              <Text style={styles.txMeta}>
                {formatMoney(g.saved, g.currency)} saved of {formatMoney(g.target, g.currency)} ({Math.round(pct)}%)
              </Text>
              <View style={[styles.progressTrack, { marginTop: 6 }]}>
                <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: Colors.mint }]} />
              </View>
            </View>
          );
        })}

        <TextInput
          style={[styles.input, { marginTop: 12 }]}
          placeholder="Goal name (e.g. New Laptop)"
          placeholderTextColor={Colors.dim}
          value={goalName}
          onChangeText={setGoalName}
        />
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            placeholder="Target"
            placeholderTextColor={Colors.dim}
            keyboardType="numeric"
            value={goalTarget}
            onChangeText={setGoalTarget}
          />
          <TextInput
            style={[styles.input, { flex: 1 }]}
            placeholder="Saved"
            placeholderTextColor={Colors.dim}
            keyboardType="numeric"
            value={goalSaved}
            onChangeText={setGoalSaved}
          />
        </View>
        <TouchableOpacity
          style={[styles.primaryBtn, { marginTop: 12 }]}
          onPress={async () => {
            if (!goalName.trim() || !Number(goalTarget)) return;
            await saveGoal(userId, { name: goalName, target: Number(goalTarget), saved: Number(goalSaved || 0), currency });
            setGoalName('');
            setGoalTarget('');
            setGoalSaved('0');
            onSaved();
          }}
        >
          <Text style={styles.primaryBtnText}>Add goal</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

/* ─── Roommates & Splits Tab ─── */
function SplitsTab({
  userId, households, settlements, upiId, onSaved,
}: {
  userId: string;
  households: DashboardData['households'];
  settlements: DashboardData['settlements'];
  upiId: string;
  onSaved: () => void;
}) {
  const [hName, setHName] = useState('');
  const [hMembers, setHMembers] = useState('');

  return (
    <View style={{ gap: 16 }}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Pending Settlements</Text>
        {settlements.length === 0 ? (
          <Text style={styles.mutedText}>All settled up! Log a shared expense with "split rahul" to track balances.</Text>
        ) : (
          settlements.map((s, idx) => (
            <View key={idx} style={styles.settleRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.txTitle}>{s.from} owes {s.to}</Text>
                <Text style={styles.txMeta}>{s.householdName || 'Shared bill'}</Text>
              </View>
              <Text style={[styles.txAmount, { color: Colors.mint, marginRight: 10 }]}>
                {formatMoney(s.amount, s.currency)}
              </Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {!!upiId && (
                  <TouchableOpacity
                    style={styles.upiChip}
                    onPress={() => {
                      const url = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(s.to)}&am=${s.amount}&cu=INR`;
                      void Linking.openURL(url).catch(() => Alert.alert('No UPI app found', `Pay ${s.amount} to ${upiId}`));
                    }}
                  >
                    <Text style={styles.upiChipText}>UPI</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.upiChip}
                  onPress={async () => {
                    await markSettled(userId, s);
                    Alert.alert('Settled!', `Recorded ${formatMoney(s.amount, s.currency)} settlement.`);
                    onSaved();
                  }}
                >
                  <CheckCircle2 size={15} color={Colors.mint} />
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Households / Flats</Text>
        {households.map(h => (
          <View key={h.id} style={styles.listRow}>
            <Text style={styles.listLabel}>{h.name}</Text>
            <Text style={styles.txMeta}>{h.members.join(', ')}</Text>
          </View>
        ))}
        <TextInput
          style={[styles.input, { marginTop: 10 }]}
          placeholder="Flat / group name"
          placeholderTextColor={Colors.dim}
          value={hName}
          onChangeText={setHName}
        />
        <TextInput
          style={[styles.input, { marginTop: 10 }]}
          placeholder="Roommates (comma separated)"
          placeholderTextColor={Colors.dim}
          value={hMembers}
          onChangeText={setHMembers}
        />
        <TouchableOpacity
          style={[styles.primaryBtn, { marginTop: 12 }]}
          onPress={async () => {
            if (!hName.trim()) return;
            await addHousehold(userId, hName, hMembers.split(','));
            setHName('');
            setHMembers('');
            onSaved();
          }}
        >
          <Text style={styles.primaryBtnText}>Create household</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

/* ─── Settings & Accounts Tab ─── */
function SettingsTab({
  userId, userEmail, settings, accounts, clipboardEnabled, onToggleClipboard, onOpenSmsPaste, onPickCsv, onCheckForUpdates, onSaved,
}: {
  userId: string;
  userEmail: string;
  settings: DashboardData['settings'];
  accounts: DashboardData['accounts'];
  clipboardEnabled: boolean;
  onToggleClipboard: () => void;
  onOpenSmsPaste: () => void;
  onPickCsv: () => void;
  onCheckForUpdates: () => void;
  onSaved: () => void;
}) {
  const [username, setUsername] = useState(settings.username);
  const [upiId, setUpiId] = useState(settings.upiId);
  const [currency, setCurrency] = useState<Currency>(settings.preferredCurrency);
  const [vibe, setVibe] = useState(settings.vibe);
  const [accName, setAccName] = useState('');
  const [accBal, setAccBal] = useState('');
  const [tgStatus, setTgStatus] = useState<{ connected: boolean; username?: string }>({ connected: false });
  const [tgCode, setTgCode] = useState<string | null>(null);

  useEffect(() => {
    void getTelegramLinkStatus().then(setTgStatus).catch(() => {});
  }, []);

  return (
    <View style={{ gap: 16 }}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Profile & Preferences</Text>
        <Text style={[styles.txMeta, { marginBottom: 10 }]}>{userEmail} • Supabase Cloud</Text>
        <Text style={styles.label}>Display Name</Text>
        <TextInput style={styles.input} value={username} onChangeText={setUsername} />
        <Text style={[styles.label, { marginTop: 10 }]}>UPI ID (for quick settlements)</Text>
        <TextInput style={styles.input} placeholder="name@okaxis" placeholderTextColor={Colors.dim} value={upiId} onChangeText={setUpiId} />

        <Text style={[styles.label, { marginTop: 12 }]}>Currency</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {CURRENCIES.map(c => (
              <TouchableOpacity
                key={c}
                style={[styles.selectChip, currency === c && styles.selectChipActive]}
                onPress={() => setCurrency(c)}
              >
                <Text style={[styles.selectChipText, currency === c && { color: Colors.white }]}>{c}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>

        <Text style={[styles.label, { marginTop: 12 }]}>Vibe</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {VIBES.map(v => (
            <TouchableOpacity
              key={v}
              style={[styles.selectChip, vibe === v && styles.selectChipActive]}
              onPress={() => setVibe(v)}
            >
              <Text style={[styles.selectChipText, vibe === v && { color: Colors.white }]}>{v}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, { marginTop: 14 }]}
          onPress={async () => {
            await updateSettings(userId, { username, upiId, preferredCurrency: currency, vibe });
            Alert.alert('Saved!', 'Your preferences are synced to Supabase Cloud.');
            onSaved();
          }}
        >
          <Text style={styles.primaryBtnText}>Save settings</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Smart Capture & Statement Import</Text>
        <Text style={[styles.txMeta, { marginBottom: 12 }]}>
          Highlight text → FinBro, Share → FinBro, paste alerts, or import PDF/CSV bank statements. Zero risky permissions — OTPs/PINs/CVVs always blocked.
        </Text>
        <View style={{ gap: 10 }}>
          <TouchableOpacity style={styles.primaryBtn} onPress={onOpenSmsPaste}>
            <Sparkles size={16} color={Colors.white} />
            <Text style={styles.primaryBtnText}>Paste Bank / UPI Alerts</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.outlineBtn} onPress={onPickCsv}>
            <FileSpreadsheet size={16} color={Colors.mint} />
            <Text style={[styles.outlineBtnText, { color: Colors.mint }]}>Import Statement (.pdf / .csv)</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.outlineBtn} onPress={onToggleClipboard}>
            <Text style={styles.outlineBtnText}>
              Clipboard Auto-Detect: {clipboardEnabled ? 'ON (Tap to turn off)' : 'OFF (Tap to turn on)'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Telegram Bot Sync (Cloud)</Text>
        <Text style={[styles.txMeta, { marginBottom: 12 }]}>
          {tgStatus.connected
            ? `Connected as @${tgStatus.username}. Forward any bank/UPI SMS or text "Chai 20" to your FinBro bot!`
            : 'Forward any bank/UPI SMS to your FinBro Telegram bot to log automatically on phone & web.'}
        </Text>
        {tgCode && !tgStatus.connected && (
          <View style={styles.notesBox}>
            <Text style={styles.notesLabel}>Send this to your FinBro bot:</Text>
            <Text style={[styles.updateTitle, { color: Colors.mint, fontSize: 20 }]}>/link {tgCode}</Text>
            <Text style={styles.txMeta}>Expires in 10 minutes.</Text>
          </View>
        )}
        {tgStatus.connected ? (
          <TouchableOpacity
            style={styles.outlineBtn}
            onPress={async () => {
              await unlinkTelegram(userId);
              setTgStatus({ connected: false });
              setTgCode(null);
            }}
          >
            <Text style={[styles.outlineBtnText, { color: Colors.danger }]}>Disconnect Telegram</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.outlineBtn}
            onPress={async () => {
              try {
                const code = await generateTelegramLinkCode(userId);
                setTgCode(code);
              } catch (err) {
                Alert.alert('Error', err instanceof Error ? err.message : 'Could not generate code.');
              }
            }}
          >
            <Send size={16} color={Colors.mint} />
            <Text style={[styles.outlineBtnText, { color: Colors.mint }]}>
              {tgCode ? 'Generate New Code' : 'Generate 6-Digit Link Code'}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Accounts & Starting Balances</Text>
        {accounts.map(a => (
          <View key={a.id} style={styles.listRow}>
            <Text style={styles.listLabel}>{a.name}</Text>
            <Text style={[styles.listValue, { color: Colors.mint }]}>{formatMoney(a.currentBalance, a.currency)}</Text>
          </View>
        ))}
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          <TextInput style={[styles.input, { flex: 1 }]} placeholder="Account (e.g. HDFC)" placeholderTextColor={Colors.dim} value={accName} onChangeText={setAccName} />
          <TextInput style={[styles.input, { flex: 1 }]} placeholder="Balance" placeholderTextColor={Colors.dim} keyboardType="numeric" value={accBal} onChangeText={setAccBal} />
        </View>
        <TouchableOpacity
          style={[styles.outlineBtn, { marginTop: 10 }]}
          onPress={async () => {
            if (!accName.trim()) return;
            await addAccount(userId, { name: accName, openingBalance: Number(accBal || 0), currency });
            setAccName('');
            setAccBal('');
            onSaved();
          }}
        >
          <Text style={styles.outlineBtnText}>Add account</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>App Version & Updates</Text>
        <Text style={[styles.txMeta, { marginBottom: 12 }]}>
          Installed version: FinBro v{APP_VERSION_NAME} (Android) — automatically checks for updates every time you open the app.
        </Text>
        <TouchableOpacity style={styles.outlineBtn} onPress={onCheckForUpdates}>
          <Download size={16} color={Colors.mint} />
          <Text style={[styles.outlineBtnText, { color: Colors.mint }]}>Check for updates</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={[styles.outlineBtn, { borderColor: 'rgba(244,63,94,0.45)' }]}
        onPress={() => void supabase.auth.signOut()}
      >
        <LogOut size={16} color={Colors.danger} />
        <Text style={[styles.outlineBtnText, { color: Colors.danger }]}>Sign out</Text>
      </TouchableOpacity>
    </View>
  );
}

/* ─── Smart Bank / UPI SMS Paste Importer Modal ─── */
function SmsPasteModal({
  userId,
  onClose,
  onImported,
}: {
  userId: string;
  onClose: () => void;
  onImported: (count: number) => void;
}) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  const detected = useMemo<DetectedTransaction[]>(() => {
    const chunks = text
      .split(/\n{2,}|\r?\n(?=(?:rs\.?|inr|₹|paid|sent|money|dear|your|alert|txn|hdfc|sbi|icici|axis|kotak))/i)
      .map(s => s.trim())
      .filter(s => s.length >= 6);
    const seen = new Set<string>();
    const results: DetectedTransaction[] = [];
    chunks.forEach((chunk, idx) => {
      const parsed = parseUpiNotification({
        id: `sms-${idx}`,
        packageName: '',
        title: '',
        text: chunk,
        timestamp: Date.now(),
      });
      if (parsed && !seen.has(parsed.dedupKey)) {
        seen.add(parsed.dedupKey);
        results.push(parsed);
      }
    });
    return results;
  }, [text]);

  const handleImport = async () => {
    if (!detected.length) {
      Alert.alert('No payments detected', 'Paste a bank/UPI SMS like: "Rs.280 debited via UPI to Swiggy. Ref 123456"');
      return;
    }
    setSaving(true);
    try {
      let count = 0;
      for (const item of detected) {
        await saveTransaction(userId, {
          title: item.title,
          amount: item.amount,
          currency: 'INR',
          category: item.category,
          date: item.date,
          note: `Imported from SMS${item.upiApp ? ` (${item.upiApp})` : ''}${item.upiReference ? ` Ref: ${item.upiReference}` : ''}`,
          type: item.type,
          paymentMode: item.paymentMode,
          upiApp: item.upiApp,
          upiReference: item.upiReference,
        });
        count++;
      }
      onImported(count);
    } catch (err) {
      Alert.alert('Import error', err instanceof Error ? err.message : 'Could not save transactions.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <View style={styles.sectionHeader}>
            <Text style={styles.cardTitle}>Paste Bank / UPI Alerts</Text>
            <TouchableOpacity onPress={onClose}><X size={20} color={Colors.muted} /></TouchableOpacity>
          </View>
          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={[styles.txMeta, { marginBottom: 10 }]}>
              Paste one or more payment SMS messages below. OTPs and cashback promos are automatically ignored.
            </Text>
            <TextInput
              style={[styles.input, { minHeight: 110, textAlignVertical: 'top' }]}
              multiline
              placeholder={'e.g. Rs.280 debited via UPI to Swiggy on 25-12-26. Ref 432198765432'}
              placeholderTextColor={Colors.dim}
              value={text}
              onChangeText={setText}
            />

            {detected.length > 0 && (
              <View style={{ marginTop: 14 }}>
                <Text style={[styles.label, { color: Colors.mint }]}>
                  Detected {detected.length} payment{detected.length === 1 ? '' : 's'}:
                </Text>
                {detected.map(item => (
                  <View key={item.dedupKey} style={styles.listRow}>
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text style={styles.txTitle}>{item.title}</Text>
                      <Text style={styles.txMeta}>
                        {item.category} • {item.paymentMode}{item.upiApp ? ` (${item.upiApp})` : ''}
                      </Text>
                    </View>
                    <Text style={[styles.txAmount, { color: item.type === 'income' ? Colors.mint : Colors.ink }]}>
                      {item.type === 'income' ? '+' : '-'}{formatMoney(item.amount, 'INR')}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            <TouchableOpacity
              style={[styles.primaryBtn, { marginTop: 16 }, (saving || !detected.length) && { opacity: 0.6 }]}
              disabled={saving}
              onPress={() => void handleImport()}
            >
              <Text style={styles.primaryBtnText}>
                {saving ? 'Saving…' : detected.length ? `Save ${detected.length} payment${detected.length === 1 ? '' : 's'}` : 'Save detected payments'}
              </Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/* ─── Add / Edit Transaction Modal ─── */
function TransactionModal({
  userId, editing, defaultCurrency, onClose, onSaved,
}: {
  userId: string;
  editing?: Expense;
  defaultCurrency: Currency;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [type, setType] = useState<'expense' | 'income'>(editing?.type || 'expense');
  const [title, setTitle] = useState(editing?.title || '');
  const [amount, setAmount] = useState(editing ? String(editing.amount) : '');
  const [category, setCategory] = useState(editing?.category || 'Food & drinks');
  const [mode, setMode] = useState<PaymentMode>(editing?.paymentMode || 'UPI');
  const [shared, setShared] = useState(editing?.shared || false);
  const [people, setPeople] = useState(editing?.people.join(', ') || '');
  const [saving, setSaving] = useState(false);

  const cats = type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  const submit = async () => {
    if (saving) return; // Idempotency guard: prevent double-tap duplicate inserts
    const num = Number(amount);
    if (!title.trim() || !Number.isFinite(num) || num <= 0) {
      Alert.alert('Missing info', 'Enter a description and positive amount.');
      return;
    }
    setSaving(true);
    try {
      await saveTransaction(userId, {
        id: editing?.id,
        title,
        amount: num,
        currency: editing?.currency || defaultCurrency,
        category,
        date: editing?.date || todayKey(),
        type,
        paymentMode: mode,
        shared,
        people: shared ? people.split(',').map(p => p.trim()).filter(Boolean) : [],
      });
      onSaved();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <View style={styles.sectionHeader}>
            <Text style={styles.cardTitle}>{editing ? 'Edit transaction' : 'Add transaction'}</Text>
            <TouchableOpacity onPress={onClose}><X size={20} color={Colors.muted} /></TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            <View style={styles.tabSwitch}>
              <TouchableOpacity
                style={[styles.tabSwitchItem, type === 'expense' && { backgroundColor: Colors.danger }]}
                onPress={() => { setType('expense'); setCategory('Food & drinks'); }}
              >
                <ArrowUpRight size={14} color={Colors.white} />
                <Text style={[styles.tabSwitchText, { color: Colors.white }]}>Expense</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tabSwitchItem, type === 'income' && styles.tabSwitchActive]}
                onPress={() => { setType('income'); setCategory('Allowance'); }}
              >
                <ArrowDownLeft size={14} color={Colors.white} />
                <Text style={[styles.tabSwitchText, { color: Colors.white }]}>Income</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.label}>Description</Text>
            <TextInput style={styles.input} placeholder="e.g. Biryani, Metro, Salary" placeholderTextColor={Colors.dim} value={title} onChangeText={setTitle} />

            <Text style={[styles.label, { marginTop: 10 }]}>Amount ({defaultCurrency})</Text>
            <TextInput style={styles.input} placeholder="0" placeholderTextColor={Colors.dim} keyboardType="numeric" value={amount} onChangeText={setAmount} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {[20, 50, 100, 200, 500].map(q => (
                <TouchableOpacity key={q} style={styles.quickChip} onPress={() => setAmount(String(q))}>
                  <Text style={styles.quickChipText}>₹{q}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[styles.label, { marginTop: 12 }]}>Category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {cats.map(c => (
                  <TouchableOpacity
                    key={c}
                    style={[styles.selectChip, category === c && styles.selectChipActive]}
                    onPress={() => setCategory(c)}
                  >
                    <Text style={[styles.selectChipText, category === c && { color: Colors.white }]}>
                      {CATEGORY_EMOJIS[c] || '🪙'} {c}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            <Text style={[styles.label, { marginTop: 12 }]}>Payment Mode</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {PAYMENT_MODES.map(m => (
                  <TouchableOpacity
                    key={m}
                    style={[styles.selectChip, mode === m && styles.selectChipActive]}
                    onPress={() => setMode(m)}
                  >
                    <Text style={[styles.selectChipText, mode === m && { color: Colors.white }]}>{m}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            {type === 'expense' && (
              <>
                <TouchableOpacity style={[styles.outlineBtn, { marginTop: 14 }]} onPress={() => setShared(!shared)}>
                  <Users size={16} color={shared ? Colors.mint : Colors.muted} />
                  <Text style={[styles.outlineBtnText, shared && { color: Colors.mint }]}>
                    {shared ? 'Split enabled (tap to disable)' : 'Split with roommates?'}
                  </Text>
                </TouchableOpacity>
                {shared && (
                  <TextInput
                    style={[styles.input, { marginTop: 10 }]}
                    placeholder="Roommates (e.g. Rahul, Priya)"
                    placeholderTextColor={Colors.dim}
                    value={people}
                    onChangeText={setPeople}
                  />
                )}
              </>
            )}

            <TouchableOpacity style={[styles.primaryBtn, { marginTop: 18 }]} disabled={saving} onPress={() => void submit()}>
              <Text style={styles.primaryBtnText}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Save transaction'}</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bg },
  center: { alignItems: 'center', justifyContent: 'center' },
  mutedText: { color: Colors.muted, fontSize: 13 },
  authCard: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    borderRadius: 28,
    padding: 26,
    gap: 14,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  brandIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandText: { fontSize: 22, fontWeight: '800', color: Colors.ink },
  eyebrowCenter: { textAlign: 'center', fontSize: 11, fontWeight: '700', letterSpacing: 1.2, color: Colors.mint },
  authTitle: { textAlign: 'center', fontSize: 24, fontWeight: '800', color: Colors.ink },
  authSub: { textAlign: 'center', fontSize: 13, color: Colors.muted, lineHeight: 20 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginVertical: 2 },
  featurePill: {
    backgroundColor: Colors.primaryLight,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.28)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  featurePillText: { color: Colors.ink2, fontSize: 11.5, fontWeight: '600' },
  tabSwitch: {
    flexDirection: 'row',
    backgroundColor: Colors.raised,
    borderRadius: 14,
    padding: 4,
    gap: 6,
    borderWidth: 1,
    borderColor: Colors.line,
    marginBottom: 8,
  },
  tabSwitchItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
  },
  tabSwitchActive: { backgroundColor: Colors.primary },
  tabSwitchText: { fontSize: 13, fontWeight: '700', color: Colors.muted },
  label: { color: Colors.ink2, fontSize: 12, fontWeight: '600', marginBottom: 6 },
  input: {
    backgroundColor: Colors.raised,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: Colors.ink,
    fontSize: 14,
  },
  pwWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.raised,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    borderRadius: 12,
  },
  primaryBtn: {
    backgroundColor: Colors.primary,
    borderRadius: 14,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  smallPrimaryBtn: {
    backgroundColor: Colors.primary,
    borderRadius: 14,
    paddingHorizontal: 18,
    minHeight: 44,
    justifyContent: 'center',
  },
  primaryBtnText: { color: Colors.white, fontSize: 14, fontWeight: '700' },
  outlineBtn: {
    backgroundColor: Colors.raised,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    borderRadius: 14,
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  outlineBtnText: { color: Colors.ink2, fontSize: 13.5, fontWeight: '600' },
  authFooterRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  linkText: { color: Colors.mint, fontSize: 13, fontWeight: '600' },
  errorBanner: { backgroundColor: Colors.dangerBg, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: 'rgba(244,63,94,0.4)' },
  errorText: { color: Colors.danger, fontSize: 12.5, lineHeight: 18 },
  footnote: { textAlign: 'center', color: Colors.dim, fontSize: 11.5, marginTop: 4 },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.line,
  },
  topbarEyebrow: { color: Colors.mint, fontSize: 10.5, fontWeight: '700', letterSpacing: 1 },
  topbarTitle: { color: Colors.ink, fontSize: 20, fontWeight: '800' },
  currencyBadge: {
    backgroundColor: Colors.raised,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  currencyBadgeText: { color: Colors.ink, fontSize: 12, fontWeight: '700' },
  heroCard: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.22)',
    borderRadius: 24,
    padding: 20,
    marginBottom: 16,
  },
  heroLabel: { color: Colors.muted, fontSize: 11, fontWeight: '700', letterSpacing: 0.9 },
  heroBalance: { color: Colors.ink, fontSize: 34, fontWeight: '800', marginVertical: 6 },
  metricsRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  metricTile: {
    flex: 1,
    backgroundColor: Colors.raised,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.line,
  },
  metricLabel: { color: Colors.muted, fontSize: 9.5, fontWeight: '700', letterSpacing: 0.6 },
  metricValue: { color: Colors.ink, fontSize: 14, fontWeight: '800', marginTop: 4 },
  smartBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.35)',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginBottom: 18,
  },
  smartInput: { flex: 1, color: Colors.ink, fontSize: 13.5, paddingVertical: 8 },
  smartSend: { backgroundColor: Colors.primary, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
  smartSendText: { color: Colors.white, fontSize: 12.5, fontWeight: '700' },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  sectionTitle: { color: Colors.ink2, fontSize: 14, fontWeight: '700', marginBottom: 10 },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.raised,
    borderWidth: 1,
    borderColor: Colors.line,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  presetTitle: { color: Colors.ink, fontSize: 12.5, fontWeight: '600' },
  presetAmt: { color: Colors.mint, fontSize: 12.5, fontWeight: '700' },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.line,
    borderRadius: 16,
    padding: 12,
    marginBottom: 10,
  },
  txIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: Colors.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txTitle: { color: Colors.ink, fontSize: 14, fontWeight: '700' },
  txMeta: { color: Colors.muted, fontSize: 11.5, marginTop: 2 },
  txAmount: { fontSize: 14.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  emptyCard: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.line,
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: { color: Colors.ink, fontSize: 15, fontWeight: '700' },
  card: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.line,
    borderRadius: 20,
    padding: 18,
  },
  cardTitle: { color: Colors.ink, fontSize: 16, fontWeight: '800', marginBottom: 10 },
  bigStat: { color: Colors.ink, fontSize: 22, fontWeight: '800', marginBottom: 10 },
  progressTrack: { height: 8, backgroundColor: Colors.subtle, borderRadius: 999, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 999 },
  listRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.line,
  },
  listLabel: { color: Colors.ink2, fontSize: 13.5, fontWeight: '600' },
  listValue: { color: Colors.ink, fontSize: 14, fontWeight: '700' },
  goalItem: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.line },
  settleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.line,
  },
  upiChip: {
    backgroundColor: Colors.primaryLight,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.35)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  upiChipText: { color: Colors.mint, fontSize: 12, fontWeight: '700' },
  selectChip: {
    backgroundColor: Colors.raised,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  selectChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  selectChipText: { color: Colors.ink2, fontSize: 12.5, fontWeight: '600' },
  quickChip: {
    backgroundColor: Colors.raised,
    borderWidth: 1,
    borderColor: Colors.line,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  quickChipText: { color: Colors.mint, fontSize: 12, fontWeight: '600' },
  autoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.primaryLight,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.4)',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 14,
  },
  upiSetupBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.3)',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
  },
  upiSetupTitle: { color: Colors.ink, fontSize: 13.5, fontWeight: '700', marginBottom: 2 },
  updateCard: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.35)',
    borderRadius: 26,
    padding: 24,
    gap: 12,
  },
  updateIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 4,
  },
  updateTitle: {
    color: Colors.ink,
    fontSize: 24,
    fontWeight: '800',
    textAlign: 'center',
  },
  versionPill: {
    alignSelf: 'center',
    backgroundColor: Colors.primaryLight,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.35)',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 5,
  },
  versionPillText: {
    color: Colors.mint,
    fontSize: 12.5,
    fontWeight: '700',
  },
  notesBox: {
    backgroundColor: Colors.raised,
    borderWidth: 1,
    borderColor: Colors.line,
    borderRadius: 14,
    padding: 14,
    marginVertical: 4,
  },
  notesLabel: {
    color: Colors.ink2,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 6,
  },
  notesText: {
    color: Colors.muted,
    fontSize: 13,
    lineHeight: 20,
  },
  undoToast: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 86,
    backgroundColor: Colors.raised,
    borderWidth: 1,
    borderColor: Colors.mint,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  undoText: { color: Colors.ink, fontSize: 13, fontWeight: '600', flex: 1 },
  undoBtn: { color: Colors.mint, fontSize: 13, fontWeight: '800', marginLeft: 12 },
  fab: {
    position: 'absolute',
    right: 18,
    bottom: 78,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
  bottomNav: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderTopColor: Colors.line,
    paddingVertical: 8,
    paddingBottom: Platform.OS === 'ios' ? 20 : 10,
  },
  navItem: { flex: 1, alignItems: 'center', gap: 3 },
  navText: { color: Colors.dim, fontSize: 10.5, fontWeight: '700' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(4,8,5,0.8)', justifyContent: 'flex-end' },
  modalCard: {
    backgroundColor: Colors.surface,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    padding: 20,
    maxHeight: '88%',
  },
});
