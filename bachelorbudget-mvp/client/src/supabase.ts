import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
export const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const supabase: SupabaseClient | null = (supabaseUrl && supabaseAnonKey)
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export const supabaseProjectId = supabaseUrl
  ? (supabaseUrl.replace(/^https?:\/\//, '').split('.')[0] || 'unknown')
  : 'none';

export async function checkClientSupabaseHealth(): Promise<{
  connected: boolean;
  url?: string;
  projectId: string;
  latencyMs?: number;
  error?: string;
}> {
  if (!supabase || !supabaseUrl) {
    return {
      connected: false,
      projectId: 'none',
      error: 'VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY not set',
    };
  }

  const start = performance.now();
  try {
    const { error } = await supabase.from('app_expenses').select('id', { count: 'exact', head: true });
    const latencyMs = Math.round(performance.now() - start);
    if (error && error.code !== 'PGRST116') {
      return { connected: false, url: supabaseUrl, projectId: supabaseProjectId, latencyMs, error: error.message };
    }
    return { connected: true, url: supabaseUrl, projectId: supabaseProjectId, latencyMs };
  } catch (err) {
    return {
      connected: false,
      url: supabaseUrl,
      projectId: supabaseProjectId,
      latencyMs: Math.round(performance.now() - start),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
