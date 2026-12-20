import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import {
  initLlama,
  type LlamaContext,
  type RNLlamaOAICompatibleMessage,
} from 'llama.rn';
import { NativeModules, Platform } from 'react-native';

export interface LocalGgufModel {
  name: string;
  uri: string;
  sizeBytes: number;
}

export interface LlamaGenerationResult {
  text: string;
  tokensPerSecond: number | null;
}

interface TrunkGuardModelAssetsNative {
  copyBundledGgufModels?: () => Promise<string[]>;
}

class OnDeviceLlamaService {
  private context: LlamaContext | null = null;
  private loadedPath: string | null = null;
  private lastLoadTimeMs: number | null = null;
  private lastTokensPerSecond: number | null = null;

  private ensureModelsDir(): Directory {
    const dir = new Directory(Paths.document, 'models');
    if (!dir.exists) {
      dir.create({ intermediates: true, idempotent: true });
    }
    return dir;
  }

  /** Copies any bundled assets/models/*.gguf files from Android APK assets on first launch. */
  async copyBundledModelsOnLaunch(): Promise<string[]> {
    if (Platform.OS !== 'android') {
      return [];
    }
    const mod = NativeModules.TrunkGuardModelAssets as
      | TrunkGuardModelAssetsNative
      | undefined;
    if (!mod?.copyBundledGgufModels) {
      return [];
    }
    try {
      return await mod.copyBundledGgufModels();
    } catch {
      return [];
    }
  }

  /** Lists .gguf models stored in the app's private offline models directory. */
  listLocalModels(): LocalGgufModel[] {
    try {
      const dir = this.ensureModelsDir();
      const entries = dir.list();
      const models: LocalGgufModel[] = [];
      for (const entry of entries) {
        if (entry instanceof File && entry.name.toLowerCase().endsWith('.gguf')) {
          models.push({
            name: entry.name,
            uri: entry.uri,
            sizeBytes: entry.size ?? 0,
          });
        }
      }
      models.sort((a, b) => a.name.localeCompare(b.name));
      return models;
    } catch {
      return [];
    }
  }

  /** Lets the user pick a local .gguf file from phone storage and imports it for offline use. */
  async pickAndImportModel(): Promise<LocalGgufModel | null> {
    const result = await DocumentPicker.getDocumentAsync({
      type: '*/*',
      copyToCacheDirectory: true,
      multiple: false,
    });

    if (result.canceled || !result.assets || result.assets.length === 0) {
      return null;
    }

    const asset = result.assets[0];
    const safeName = asset.name || 'model.gguf';
    if (!safeName.toLowerCase().endsWith('.gguf')) {
      throw new Error(
        `Unsupported file "${safeName}". llama.rn requires a quantized .gguf model file (ExecuTorch .pte and tokenizer.model files cannot be loaded by llama.rn).`
      );
    }

    const modelsDir = this.ensureModelsDir();
    const destFile = new File(modelsDir, safeName);
    const sourceFile = new File(asset.uri);

    if (destFile.exists) {
      destFile.delete();
    }
    await sourceFile.move(destFile);

    return {
      name: destFile.name,
      uri: destFile.uri,
      sizeBytes: destFile.size ?? asset.size ?? 0,
    };
  }

  async loadModel(
    modelUri: string,
    onProgress?: (progress: number) => void
  ): Promise<number> {
    const file = new File(modelUri);
    if (!file.exists) {
      throw new Error('Selected GGUF model file no longer exists on device.');
    }

    if (this.context && this.loadedPath === modelUri) {
      return this.lastLoadTimeMs ?? 0;
    }

    await this.unload();
    const startMs = Date.now();
    this.context = await initLlama(
      {
        model: modelUri,
        n_ctx: 2048,
        n_threads: 4,
        n_gpu_layers: 0,
      },
      onProgress
    );
    const elapsedMs = Math.max(1, Date.now() - startMs);
    this.loadedPath = modelUri;
    this.lastLoadTimeMs = elapsedMs;
    return elapsedMs;
  }

  isLoaded(): boolean {
    return this.context !== null;
  }

  getLoadedPath(): string | null {
    return this.loadedPath;
  }

  getDiagnostics(): {
    loadTimeMs: number | null;
    tokensPerSecond: number | null;
  } {
    return {
      loadTimeMs: this.lastLoadTimeMs,
      tokensPerSecond: this.lastTokensPerSecond,
    };
  }

  async generate(
    messages: RNLlamaOAICompatibleMessage[],
    onToken?: (accumulatedText: string) => void
  ): Promise<LlamaGenerationResult> {
    if (!this.context) {
      throw new Error('No local Llama .gguf model is loaded.');
    }

    await this.context.clearCache(false);
    let accumulated = '';
    const result = await this.context.completion(
      {
        messages,
        n_predict: 280,
        temperature: 0.45,
        top_p: 0.9,
        stop: ['<|eot_id|>', '<|im_end|>', '</s>'],
      },
      (data) => {
        accumulated = data.accumulated_text ?? accumulated + (data.token || '');
        onToken?.(accumulated);
      }
    );

    await this.context.clearCache(false);
    const finalText = (result.content || result.text || accumulated).trim();
    const tps =
      result.timings?.predicted_per_second &&
      Number.isFinite(result.timings.predicted_per_second)
        ? Math.round(result.timings.predicted_per_second * 10) / 10
        : result.timings?.predicted_ms && result.timings.predicted_ms > 0
          ? Math.round(
              (result.timings.predicted_n / (result.timings.predicted_ms / 1000)) *
                10
            ) / 10
          : null;

    this.lastTokensPerSecond = tps;
    return {
      text: finalText,
      tokensPerSecond: tps,
    };
  }

  async stop(): Promise<void> {
    if (!this.context) {
      return;
    }
    try {
      await this.context.stopCompletion();
    } catch {
      // Ignore if idle
    }
  }

  async unload(): Promise<void> {
    if (!this.context) {
      this.loadedPath = null;
      return;
    }
    const ctx = this.context;
    this.context = null;
    this.loadedPath = null;
    try {
      await ctx.release();
    } catch {
      // Ignore release errors
    }
  }
}

export const llamaService = new OnDeviceLlamaService();
