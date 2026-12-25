const {
  withAndroidManifest,
  withDangerousMod,
  withMainActivity,
  withMainApplication,
} = require('@expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const PACKAGE_NAME = 'com.finbro.app';
const PACKAGE_PATH = path.join('com', 'finbro', 'app');

// Safe, zero-permission native module that ONLY reads text the user
// explicitly shares ("Share -> FinBro") or highlights ("Log in FinBro").
const SHARE_MODULE_KT = `package ${PACKAGE_NAME}

import android.content.Intent
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class ShareIntentModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "ShareIntentModule"

  @ReactMethod
  fun getSharedText(promise: Promise) {
    try {
      val activity = reactContext.currentActivity
      if (activity == null) {
        promise.resolve(null)
        return
      }
      val intent = activity.intent
      if (intent != null) {
        val action = intent.action
        val shared: String? = when (action) {
          Intent.ACTION_SEND -> {
            if (intent.type?.startsWith("text/") == true) {
              intent.getStringExtra(Intent.EXTRA_TEXT)
            } else null
          }
          Intent.ACTION_PROCESS_TEXT -> {
            intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString()
          }
          else -> null
        }

        if (!shared.isNullOrBlank()) {
          // Immediately clear the extra so the message is never processed twice or kept in memory
          intent.removeExtra(Intent.EXTRA_TEXT)
          intent.removeExtra(Intent.EXTRA_PROCESS_TEXT)
          intent.action = Intent.ACTION_MAIN
          val safeText = if (shared.length > 2000) shared.substring(0, 2000) else shared
          promise.resolve(safeText)
          return
        }
      }
      promise.resolve(null)
    } catch (_: Exception) {
      promise.resolve(null)
    }
  }
}
`;

const SHARE_PACKAGE_KT = `package ${PACKAGE_NAME}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class ShareIntentPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(ShareIntentModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

function withShareIntent(config) {
  // 1. Write zero-permission ShareIntent Kotlin files
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const targetDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        PACKAGE_PATH
      );
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, 'ShareIntentModule.kt'), SHARE_MODULE_KT, 'utf8');
      fs.writeFileSync(path.join(targetDir, 'ShareIntentPackage.kt'), SHARE_PACKAGE_KT, 'utf8');
      return modConfig;
    },
  ]);

  // 2. Add ACTION_SEND + ACTION_PROCESS_TEXT intent-filters on MainActivity (zero sensitive permissions!)
  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    const app = manifest.application && manifest.application[0];
    if (!app || !app.activity) return modConfig;

    const mainActivity = app.activity.find(
      (a) => a.$ && (a.$['android:name'] === '.MainActivity' || a.$['android:name'].endsWith('.MainActivity'))
    );
    if (!mainActivity) return modConfig;
    if (!mainActivity['intent-filter']) mainActivity['intent-filter'] = [];

    const hasSend = mainActivity['intent-filter'].some(
      (f) => f.action && f.action.some((act) => act.$ && act.$['android:name'] === 'android.intent.action.SEND')
    );
    if (!hasSend) {
      mainActivity['intent-filter'].push({
        action: [{ $: { 'android:name': 'android.intent.action.SEND' } }],
        category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
        data: [{ $: { 'android:mimeType': 'text/plain' } }],
      });
    }

    const hasProcessText = mainActivity['intent-filter'].some(
      (f) => f.action && f.action.some((act) => act.$ && act.$['android:name'] === 'android.intent.action.PROCESS_TEXT')
    );
    if (!hasProcessText) {
      mainActivity['intent-filter'].push({
        action: [{ $: { 'android:name': 'android.intent.action.PROCESS_TEXT' } }],
        category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
        data: [{ $: { 'android:mimeType': 'text/plain' } }],
      });
    }

    return modConfig;
  });

  // 3. Forward onNewIntent(intent) -> setIntent(intent) so warm-start Share/Highlight ALWAYS works!
  config = withMainActivity(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes('override fun onNewIntent')) {
      if (!contents.includes('import android.content.Intent')) {
        contents = contents.replace(
          /package [^\n]+\n/,
          (match) => `${match}import android.content.Intent\n`
        );
      }
      const closingBraceIdx = contents.lastIndexOf('}');
      if (closingBraceIdx > 0) {
        const snippet = `
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
  }
`;
        contents = contents.slice(0, closingBraceIdx) + snippet + contents.slice(closingBraceIdx);
      }
      modConfig.modResults.contents = contents;
    }
    return modConfig;
  });

  // 4. Register ShareIntentPackage() in MainApplication.kt
  config = withMainApplication(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes('ShareIntentPackage()')) {
      const marker = 'PackageList(this).packages.apply {';
      if (contents.includes(marker)) {
        contents = contents.replace(
          marker,
          `${marker}\n              add(ShareIntentPackage())`
        );
      } else {
        const altMarker = 'PackageList(this).packages';
        if (contents.includes(altMarker)) {
          contents = contents.replace(
            altMarker,
            `${altMarker}.apply { add(ShareIntentPackage()) }`
          );
        }
      }
      modConfig.modResults.contents = contents;
    }
    return modConfig;
  });

  return config;
}

module.exports = withShareIntent;
