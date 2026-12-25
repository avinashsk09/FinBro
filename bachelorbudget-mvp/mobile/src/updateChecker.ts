import { Platform } from 'react-native';
import { supabase } from './supabase';
import { APP_VERSION_CODE } from './version';

export type AppRelease = {
  id: number;
  platform: string;
  versionName: string;
  versionCode: number;
  apkUrl: string;
  releaseNotes: string;
  forceUpdate: boolean;
  createdAt: string;
};

export async function checkForAppUpdate(): Promise<AppRelease | null> {
  if (Platform.OS !== 'android') return null;
  try {
    const { data, error } = await supabase
      .from('app_releases')
      .select('id,platform,version_name,version_code,apk_url,release_notes,force_update,created_at')
      .eq('platform', 'android')
      .order('version_code', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) return null;
    const latestCode = Number(data.version_code || 0);
    if (!Number.isFinite(latestCode) || latestCode <= APP_VERSION_CODE) {
      return null;
    }

    return {
      id: Number(data.id),
      platform: String(data.platform),
      versionName: String(data.version_name),
      versionCode: latestCode,
      apkUrl: String(data.apk_url),
      releaseNotes: String(data.release_notes || 'Bug fixes and improvements.'),
      forceUpdate: Boolean(data.force_update),
      createdAt: String(data.created_at || ''),
    };
  } catch {
    return null;
  }
}
