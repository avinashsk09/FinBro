import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

export const supabaseUrl =
  process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://dxmpwlhafsnlidxmtana.supabase.co';
export const supabaseAnonKey =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_-8xpyziE2XZCw0haL69iIw_aaqsO1Zz';

// Safe storage wrapper: uses AsyncStorage when available in Expo Go,
// and gracefully falls back to in-memory storage instead of crashing.
const memoryStore = new Map<string, string>();
let asyncStorageBroken = false;

const safeStorage = {
  async getItem(key: string): Promise<string | null> {
    if (!asyncStorageBroken) {
      try {
        return await AsyncStorage.getItem(key);
      } catch {
        asyncStorageBroken = true;
      }
    }
    return memoryStore.get(key) ?? null;
  },
  async setItem(key: string, value: string): Promise<void> {
    memoryStore.set(key, value);
    if (!asyncStorageBroken) {
      try {
        await AsyncStorage.setItem(key, value);
      } catch {
        asyncStorageBroken = true;
      }
    }
  },
  async removeItem(key: string): Promise<void> {
    memoryStore.delete(key);
    if (!asyncStorageBroken) {
      try {
        await AsyncStorage.removeItem(key);
      } catch {
        asyncStorageBroken = true;
      }
    }
  },
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: safeStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});
