import { computeStatementStats, type CsvPreviewResult, type StatementStats } from './csvImport';
import { supabase, supabaseAnonKey, supabaseUrl } from './supabase';

export type PdfParseOutcome =
  | { ok: true; data: CsvPreviewResult; totalPages: number; truncated?: boolean }
  | { ok: false; needsPassword: true; passwordIncorrect?: boolean; error: string }
  | { ok: false; needsPassword: false; error: string };

export async function parseBankStatementPdf(
  pdfBase64: string,
  password?: string,
): Promise<PdfParseOutcome> {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    return { ok: false, needsPassword: false, error: 'Please sign in again before importing a PDF.' };
  }

  let res: Response;
  try {
    res = await fetch(`${supabaseUrl}/functions/v1/parse-pdf`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        apikey: supabaseAnonKey,
      },
      body: JSON.stringify({
        pdfBase64,
        ...(password ? { password } : {}),
      }),
    });
  } catch (err) {
    return {
      ok: false,
      needsPassword: false,
      error: err instanceof Error ? err.message : 'Network error while reading PDF statement.',
    };
  }

  const payload = (await res.json().catch(() => ({}))) as {
    rows?: CsvPreviewResult['rows'];
    errors?: CsvPreviewResult['errors'];
    stats?: StatementStats | null;
    totalPages?: number;
    truncated?: boolean;
    needsPassword?: boolean;
    passwordIncorrect?: boolean;
    error?: string;
  };

  if (payload.needsPassword || res.status === 422) {
    return {
      ok: false,
      needsPassword: true,
      passwordIncorrect: Boolean(payload.passwordIncorrect),
      error: payload.error || 'This PDF is password-protected. Enter its password to unlock it.',
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      needsPassword: false,
      error: payload.error || `Could not parse PDF (HTTP ${res.status}).`,
    };
  }

  const rows = payload.rows || [];
  return {
    ok: true,
    data: {
      rows,
      errors: payload.errors || [],
      stats: payload.stats ?? computeStatementStats(rows),
    },
    totalPages: payload.totalPages || 1,
    truncated: Boolean(payload.truncated),
  };
}
