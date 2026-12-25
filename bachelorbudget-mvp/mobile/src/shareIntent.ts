import { NativeModules, Platform } from 'react-native';

type NativeShareModule = {
  getSharedText: () => Promise<string | null>;
};

const nativeModule = Platform.OS === 'android'
  ? (NativeModules.ShareIntentModule as NativeShareModule | undefined)
  : undefined;

export async function consumeSharedText(): Promise<string | null> {
  if (!nativeModule) return null;
  try {
    const text = await nativeModule.getSharedText();
    if (!text || typeof text !== 'string') return null;
    const trimmed = text.trim();
    return trimmed.length >= 6 ? trimmed.slice(0, 2000) : null;
  } catch {
    return null;
  }
}
