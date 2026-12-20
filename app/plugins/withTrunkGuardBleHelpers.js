const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withMainApplication,
  withDangerousMod,
  AndroidConfig,
  createRunOncePlugin,
} = require('@expo/config-plugins');

const KOTLIN_HELPER_CONTENT = `package com.trunkguard.app

import android.content.Context
import android.content.Intent
import android.location.LocationManager
import android.net.Uri
import android.provider.Settings
import androidx.core.location.LocationManagerCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class TrunkGuardBleHelpersModule(
  private val reactCtx: ReactApplicationContext
) : ReactContextBaseJavaModule(reactCtx) {

  override fun getName(): String = "TrunkGuardBleHelpers"

  @ReactMethod
  fun isLocationEnabled(promise: Promise) {
    try {
      val lm = reactCtx.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
      val enabled = lm != null && LocationManagerCompat.isLocationEnabled(lm)
      promise.resolve(enabled)
    } catch (e: Exception) {
      promise.reject("LOCATION_CHECK_ERROR", e.message, e)
    }
  }

  private fun launchSettingsIntent(intent: Intent, promise: Promise) {
    try {
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      reactCtx.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      try {
        val fallback = Intent(Settings.ACTION_SETTINGS)
        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        reactCtx.startActivity(fallback)
        promise.resolve(true)
      } catch (inner: Exception) {
        promise.reject("OPEN_SETTINGS_ERROR", inner.message, inner)
      }
    }
  }

  @ReactMethod
  fun openBluetoothSettings(promise: Promise) {
    launchSettingsIntent(Intent(Settings.ACTION_BLUETOOTH_SETTINGS), promise)
  }

  @ReactMethod
  fun openLocationSettings(promise: Promise) {
    launchSettingsIntent(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS), promise)
  }

  @ReactMethod
  fun openAppSettings(promise: Promise) {
    val intent = Intent(
      Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
      Uri.fromParts("package", reactCtx.packageName, null)
    )
    launchSettingsIntent(intent, promise)
  }

  @ReactMethod
  fun openBatterySettings(promise: Promise) {
    val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
    launchSettingsIntent(intent, promise)
  }
}

class TrunkGuardBleHelpersPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(TrunkGuardBleHelpersModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

function upsertPermission(list, name, attrs) {
  const existing = list.find((item) => item?.$?.['android:name'] === name);
  if (existing) {
    Object.assign(existing.$, { 'android:name': name, ...attrs });
    return;
  }
  list.push({ $: { 'android:name': name, ...attrs } });
}

const withTrunkGuardBleHelpers = (config) => {
  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults;
    AndroidConfig.Manifest.ensureToolsAvailable(manifest);

    if (!Array.isArray(manifest.manifest['uses-permission'])) {
      manifest.manifest['uses-permission'] = [];
    }
    const usesPerm = manifest.manifest['uses-permission'];

    upsertPermission(usesPerm, 'android.permission.BLUETOOTH', {
      'android:maxSdkVersion': '30',
    });
    upsertPermission(usesPerm, 'android.permission.BLUETOOTH_ADMIN', {
      'android:maxSdkVersion': '30',
    });
    upsertPermission(usesPerm, 'android.permission.BLUETOOTH_CONNECT', {});
    upsertPermission(usesPerm, 'android.permission.BLUETOOTH_SCAN', {
      'android:usesPermissionFlags': 'neverForLocation',
      'tools:targetApi': '31',
    });

    if (!Array.isArray(manifest.manifest['uses-permission-sdk-23'])) {
      manifest.manifest['uses-permission-sdk-23'] = [];
    }
    const usesPerm23 = manifest.manifest['uses-permission-sdk-23'];
    upsertPermission(usesPerm23, 'android.permission.ACCESS_COARSE_LOCATION', {
      'android:maxSdkVersion': '30',
    });
    upsertPermission(usesPerm23, 'android.permission.ACCESS_FINE_LOCATION', {
      'android:maxSdkVersion': '30',
    });

    return cfg;
  });

  config = withMainApplication(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (!contents.includes('TrunkGuardBleHelpersPackage')) {
      contents = contents.replace(
        /(\/\/\s*add\(MyReactNativePackage\(\)\))/,
        `$1\n          add(TrunkGuardBleHelpersPackage())`
      );
    }
    cfg.modResults.contents = contents;
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const ktDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app/src/main/java/com/trunkguard/app'
      );
      fs.mkdirSync(ktDir, { recursive: true });
      fs.writeFileSync(
        path.join(ktDir, 'TrunkGuardBleHelpersModule.kt'),
        KOTLIN_HELPER_CONTENT,
        'utf8'
      );
      return cfg;
    },
  ]);

  return config;
};

module.exports = createRunOncePlugin(
  withTrunkGuardBleHelpers,
  'with-trunkguard-ble-helpers',
  '1.0.0'
);
