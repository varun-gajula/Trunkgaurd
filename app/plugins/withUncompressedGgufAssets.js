const fs = require('fs');
const path = require('path');
const {
  withAppBuildGradle,
  withMainApplication,
  withDangerousMod,
  createRunOncePlugin,
} = require('@expo/config-plugins');

const KOTLIN_MODULE_CONTENT = `package com.trunkguard.app

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.io.File
import java.io.FileOutputStream

class TrunkGuardModelAssetsModule(
  private val reactCtx: ReactApplicationContext
) : ReactContextBaseJavaModule(reactCtx) {

  override fun getName(): String = "TrunkGuardModelAssets"

  @ReactMethod
  fun copyBundledGgufModels(promise: Promise) {
    Thread {
      try {
        val assetManager = reactCtx.assets
        val entries = assetManager.list("models") ?: emptyArray()
        val destDir = File(reactCtx.filesDir, "models")
        if (!destDir.exists()) {
          destDir.mkdirs()
        }

        val copied = Arguments.createArray()
        val buffer = ByteArray(65536)

        for (name in entries) {
          if (!name.lowercase().endsWith(".gguf")) continue
          val destFile = File(destDir, name)
          val expectedSize = try {
            assetManager.openFd("models/$name").use { it.length }
          } catch (_: Exception) {
            -1L
          }

          if (destFile.exists() && expectedSize > 0 && destFile.length() == expectedSize) {
            copied.pushString(name)
            continue
          }
          if (destFile.exists() && expectedSize <= 0 && destFile.length() > 0) {
            copied.pushString(name)
            continue
          }

          assetManager.open("models/$name").use { input ->
            FileOutputStream(destFile).use { output ->
              while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                output.write(buffer, 0, read)
              }
              output.flush()
            }
          }
          copied.pushString(name)
        }

        promise.resolve(copied)
      } catch (e: Exception) {
        promise.reject("GGUF_ASSET_COPY_ERROR", e.message, e)
      }
    }.start()
  }
}

class TrunkGuardModelAssetsPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(TrunkGuardModelAssetsModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

/**
 * Configures Android to store *.gguf assets uncompressed, copies assets/models/*.gguf
 * into android/app/src/main/assets/models, and exposes TrunkGuardModelAssets native module
 * to copy bundled models into internal filesDir/models on first launch.
 */
const withUncompressedGgufAssets = (config) => {
  config = withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      return cfg;
    }
    let contents = cfg.modResults.contents;
    if (!contents.includes("noCompress += 'gguf'") && !contents.includes('noCompress')) {
      contents = contents.replace(
        /(androidResources\s*\{)/,
        `$1\n        noCompress += 'gguf'`
      );
    }
    cfg.modResults.contents = contents;
    return cfg;
  });

  config = withMainApplication(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (!contents.includes('TrunkGuardModelAssetsPackage')) {
      contents = contents.replace(
        /(\/\/\s*add\(MyReactNativePackage\(\)\))/,
        `$1\n          add(TrunkGuardModelAssetsPackage())`
      );
    }
    cfg.modResults.contents = contents;
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const projectRoot = cfg.modRequest.projectRoot;
      const platformRoot = cfg.modRequest.platformProjectRoot;

      const ktDir = path.join(
        platformRoot,
        'app/src/main/java/com/trunkguard/app'
      );
      fs.mkdirSync(ktDir, { recursive: true });
      fs.writeFileSync(
        path.join(ktDir, 'TrunkGuardModelAssetsModule.kt'),
        KOTLIN_MODULE_CONTENT,
        'utf8'
      );

      const srcModelsDir = path.join(projectRoot, 'assets', 'models');
      const dstModelsDir = path.join(
        platformRoot,
        'app/src/main/assets/models'
      );
      fs.mkdirSync(dstModelsDir, { recursive: true });

      if (fs.existsSync(srcModelsDir)) {
        for (const entry of fs.readdirSync(srcModelsDir)) {
          if (entry.toLowerCase().endsWith('.gguf')) {
            const srcFile = path.join(srcModelsDir, entry);
            const dstFile = path.join(dstModelsDir, entry);
            fs.copyFileSync(srcFile, dstFile);
          }
        }
      }

      const proguardPath = path.join(platformRoot, 'app/proguard-rules.pro');
      if (fs.existsSync(proguardPath)) {
        const currentProguard = fs.readFileSync(proguardPath, 'utf8');
        if (!currentProguard.includes('androidx.room.RoomDatabase')) {
          fs.writeFileSync(
            proguardPath,
            `${currentProguard.trimEnd()}

# llama.rn, Notifee/WorkManager/Room, BLE, and TrunkGuard native modules
-keep class com.rnllama.** { *; }
-keep class com.trunkguard.app.** { *; }
-keep class androidx.work.** { *; }
-keep class * extends androidx.room.RoomDatabase { *; }
-keep class androidx.room.** { *; }
-keep class app.notifee.** { *; }
-keep class io.invertase.notifee.** { *; }
-keep class com.polidea.rxandroidble2.** { *; }
-keep class com.bleplx.** { *; }
`,
            'utf8'
          );
        }
      }
      return cfg;
    },
  ]);

  return config;
};

module.exports = createRunOncePlugin(
  withUncompressedGgufAssets,
  'with-uncompressed-gguf-assets',
  '1.0.0'
);
