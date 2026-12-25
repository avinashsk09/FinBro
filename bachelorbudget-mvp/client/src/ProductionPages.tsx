import React, { Component, useState } from 'react';
import { captureError } from './telemetry';

export class ErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' };
  }

  componentDidCatch(error: Error) {
    captureError(error, 'ErrorBoundary');
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="spatial-page-shell">
          <div className="spatial-glass-card">
            <span className="glass-badge">Safe Recovery</span>
            <h1 className="display-font">Something glitched</h1>
            <p className="field-hint">{this.state.message}</p>
            <button className="primary-btn" onClick={() => window.location.reload()}>
              Reload FinBro
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function PrivacyPolicyPage({ onBack }: { onBack: () => void }) {
  return (
    <div className="spatial-page-shell">
      <div className="spatial-glass-card legal-card">
        <div className="legal-header">
          <span className="glass-badge">FinBro · Privacy Policy</span>
          <button className="outline-btn" onClick={onBack}>← Back</button>
        </div>
        <h1 className="display-font">Your money, your data.</h1>
        <p className="field-hint">Last updated: December 26, 2026</p>

        <section className="legal-section">
          <h3>1. What we store</h3>
          <p>Only the transactions, budgets, goals, roommate splits, and settings you save in your account. Every table is isolated by Supabase Row Level Security (<code>owner_id = auth.uid()</code>) so no other user can access your rows.</p>
        </section>
        <section className="legal-section">
          <h3>2. Bank PDFs, CSVs & SMS alerts</h3>
          <p>PDF statements are parsed strictly in memory by our authenticated parser and immediately discarded — neither the PDF file nor any PDF password is ever saved or logged. Sensitive messages containing OTPs, PINs, or CVVs are blocked automatically on device.</p>
        </section>
        <section className="legal-section">
          <h3>3. Telegram Bot Sync</h3>
          <p>If you link <code>@AlrFinBroBot</code>, messages you forward to the bot are parsed for amount, direction, and merchant only. Raw message text is not stored permanently.</p>
        </section>
        <section className="legal-section">
          <h3>4. Your rights & deletion</h3>
          <p>You can download a full JSON/CSV backup or permanently delete your account and all data at any time from <strong>Settings → Data & Account</strong>. No ad trackers, no data brokers, no bank credentials ever requested.</p>
        </section>
      </div>
    </div>
  );
}

export function TermsPage({ onBack }: { onBack: () => void }) {
  return (
    <div className="spatial-page-shell">
      <div className="spatial-glass-card legal-card">
        <div className="legal-header">
          <span className="glass-badge">FinBro · Terms of Service</span>
          <button className="outline-btn" onClick={onBack}>← Back</button>
        </div>
        <h1 className="display-font">Simple, fair terms.</h1>
        <p className="field-hint">Last updated: December 26, 2026</p>

        <section className="legal-section">
          <h3>1. Personal finance tool</h3>
          <p>FinBro helps you track personal and roommate spending. It does not provide licensed financial, tax, or investment advice, and does not initiate bank or UPI payments on your behalf.</p>
        </section>
        <section className="legal-section">
          <h3>2. Accuracy of imports</h3>
          <p>PDF, CSV, and SMS imports are automated best-effort tools. Always review imported rows in the preview before saving.</p>
        </section>
        <section className="legal-section">
          <h3>3. Account responsibility</h3>
          <p>Keep your login credentials safe. Do not abuse the service with automated scraping, malicious uploads, or attempts to bypass Row Level Security.</p>
        </section>
        <section className="legal-section">
          <h3>4. Service availability</h3>
          <p>FinBro is provided “as is”. Download regular JSON/CSV backups from Settings for your own records.</p>
        </section>
      </div>
    </div>
  );
}

export function NotFoundPage({ onHome }: { onHome: () => void }) {
  return (
    <div className="spatial-page-shell">
      <div className="spatial-glass-card not-found-card">
        <span className="glass-badge mono-font">HTTP 404</span>
        <div className="not-found-code display-font">404</div>
        <h2>Lost in the glass void</h2>
        <p className="field-hint">That route doesn&apos;t exist in FinBro. Let&apos;s get you back to your dashboard.</p>
        <button className="primary-btn" onClick={onHome}>← Back to FinBro</button>
      </div>
    </div>
  );
}

export function ResetPasswordPage({
  onSubmit,
  onDone,
}: {
  onSubmit: (newPassword: string) => Promise<void>;
  onDone: () => void;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 6) { setError('Password must be at least 6 characters.'); return; }
    if (password !== confirm) { setError('Passwords do not match.'); return; }
    setSaving(true);
    try {
      await onSubmit(password);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="spatial-page-shell">
      <div className="spatial-glass-card" style={{ maxWidth: 440 }}>
        <span className="glass-badge">Account Security</span>
        <h1 className="display-font">Set a new password</h1>
        {done ? (
          <>
            <p className="field-hint">Password updated! You&apos;re ready to continue.</p>
            <button className="primary-btn" onClick={onDone}>Go to FinBro</button>
          </>
        ) : (
          <form onSubmit={e => void handleSave(e)} className="auth-form">
            {error && <div className="error-banner" role="alert">{error}</div>}
            <label className="field-label">New password
              <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 6 characters" required />
            </label>
            <label className="field-label">Confirm password
              <input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="Repeat password" required />
            </label>
            <button type="submit" className="primary-btn" disabled={saving}>
              {saving ? 'Updating…' : 'Update password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function OnboardingModal({
  initialVibe,
  initialBudget,
  initialCurrency,
  onComplete,
  onSkip,
}: {
  initialVibe: string;
  initialBudget: number;
  initialCurrency: string;
  onComplete: (data: { vibe: string; monthlyBudget: number; preferredCurrency: string }) => Promise<void>;
  onSkip: () => void;
}) {
  const [step, setStep] = useState(0);
  const [vibe, setVibe] = useState(initialVibe || 'College Student');
  const [budget, setBudget] = useState(initialBudget > 0 ? String(initialBudget) : '5000');
  const [currency, setCurrency] = useState(initialCurrency || 'INR');
  const [saving, setSaving] = useState(false);

  const finish = async () => {
    setSaving(true);
    try {
      await onComplete({
        vibe,
        monthlyBudget: Math.max(0, Number(budget) || 0),
        preferredCurrency: currency,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Welcome to FinBro">
      <div className="spatial-glass-card onboarding-card">
        <div className="legal-header">
          <span className="glass-badge mono-font">Step {step + 1} / 3</span>
          <button className="text-btn" onClick={onSkip}>Skip</button>
        </div>

        {step === 0 && (
          <>
            <h2 className="display-font">Pick your vibe ✨</h2>
            <p className="field-hint">We customize quick-tap spends &amp; budget suggestions for you.</p>
            <div className="vibe-grid">
              {['College Student', 'Hostel / PG', 'First Job'].map(option => (
                <button
                  key={option}
                  type="button"
                  className={`vibe-pill ${vibe === option ? 'active' : ''}`}
                  onClick={() => setVibe(option)}
                >
                  {option === 'College Student' ? '🎓 ' : option === 'Hostel / PG' ? '🏠 ' : '💼 '}
                  {option}
                </button>
              ))}
            </div>
            <button className="primary-btn" onClick={() => setStep(1)}>Continue →</button>
          </>
        )}

        {step === 1 && (
          <>
            <h2 className="display-font">Set your monthly cap</h2>
            <p className="field-hint">We&apos;ll compute your daily safe-spend limit and days remaining automatically.</p>
            <label className="field-label">Monthly budget
              <input type="number" min="0" value={budget} onChange={e => setBudget(e.target.value)} className="mono-font" />
            </label>
            <label className="field-label">Preferred currency
              <select value={currency} onChange={e => setCurrency(e.target.value)}>
                {['INR', 'USD', 'EUR', 'GBP', 'AED', 'CAD', 'AUD'].map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <div className="onboarding-actions">
              <button className="outline-btn" onClick={() => setStep(0)}>← Back</button>
              <button className="primary-btn" onClick={() => setStep(2)}>Next →</button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h2 className="display-font">You&apos;re all set 🚀</h2>
            <ul className="onboarding-tips">
              <li>📄 Drop any <strong>Kotak / HDFC / SBI / PhonePe / GPay PDF or CSV</strong> (even 1,000+ rows!) in Transactions.</li>
              <li>🤖 Forward any bank SMS to <strong>@AlrFinBroBot</strong> on Telegram for instant sync.</li>
              <li>🛡️ Your data is private, backed by Row Level Security, with 1-tap JSON backup &amp; delete account anytime.</li>
            </ul>
            <div className="onboarding-actions">
              <button className="outline-btn" onClick={() => setStep(1)}>← Back</button>
              <button className="primary-btn" disabled={saving} onClick={() => void finish()}>
                {saving ? 'Saving…' : 'Launch FinBro ✨'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
