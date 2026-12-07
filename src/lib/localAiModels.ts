import type { PreferredLanguage } from '../types/luc';

export type LocalAiModelKey = 'smollm2-360m' | 'qwen25-05b';

export interface LocalAiModelSpec {
  key: LocalAiModelKey;
  modelId: string;
  label: string;
  shortLabel: string;
  approxDownloadMb: number;
  estimatedRamMb: number;
  minDeviceRamGb: number;
  dtype: 'q4';
  recommendedForLowRamAndroid: boolean;
  description: string;
}

export const LOCAL_AI_CACHE_NAME = 'luc-ai-local-models-v1';
export const TRANSFORMERS_JS_VERSION = '4.3.2';
export const TRANSFORMERS_CDN_DIST_URL = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${TRANSFORMERS_JS_VERSION}/dist/`;
export const TRANSFORMERS_CDN_ENTRY_URL = `${TRANSFORMERS_CDN_DIST_URL}transformers.web.min.js`;

export const LOCAL_AI_MODELS: Record<LocalAiModelKey, LocalAiModelSpec> = {
  'smollm2-360m': {
    key: 'smollm2-360m',
    modelId: 'HuggingFaceTB/SmolLM2-360M-Instruct',
    label: 'SmolLM2 360M (Compacto · Android)',
    shortLabel: 'SmolLM2 360M',
    approxDownloadMb: 230,
    estimatedRamMb: 480,
    minDeviceRamGb: 2,
    dtype: 'q4',
    recommendedForLowRamAndroid: true,
    description:
      'Modelo ultraleve quantizado (q4) otimizado para smartphones Android com pouca memória RAM.',
  },
  'qwen25-05b': {
    key: 'qwen25-05b',
    modelId: 'onnx-community/Qwen2.5-0.5B-Instruct',
    label: 'Qwen 2.5 0.5B (Multilingue)',
    shortLabel: 'Qwen 2.5 0.5B',
    approxDownloadMb: 350,
    estimatedRamMb: 720,
    minDeviceRamGb: 4,
    dtype: 'q4',
    recommendedForLowRamAndroid: false,
    description:
      'Melhor compreensão em Português e raciocínio geral; recomendado para dispositivos com 4 GB+ de RAM.',
  },
};

export interface LocalModelConsentRecord {
  modelKey: LocalAiModelKey;
  modelId: string;
  authorized: boolean;
  downloaded: boolean;
  downloadedAt: number | null;
  backendUsed: 'webgpu' | 'wasm' | null;
}

const LOCAL_MODEL_CONSENT_KEY = 'luc_ai_local_model_consent_v1';

export function getDefaultRecommendedModelKey(): LocalAiModelKey {
  if (typeof navigator !== 'undefined') {
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (typeof mem === 'number' && mem >= 4) {
      return 'smollm2-360m';
    }
  }
  return 'smollm2-360m';
}

export function loadLocalModelConsentRecord(): LocalModelConsentRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_MODEL_CONSENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalModelConsentRecord>;
    const key: LocalAiModelKey =
      parsed.modelKey === 'qwen25-05b' ? 'qwen25-05b' : 'smollm2-360m';
    return {
      modelKey: key,
      modelId: LOCAL_AI_MODELS[key].modelId,
      authorized: Boolean(parsed.authorized),
      downloaded: Boolean(parsed.downloaded),
      downloadedAt: typeof parsed.downloadedAt === 'number' ? parsed.downloadedAt : null,
      backendUsed:
        parsed.backendUsed === 'webgpu' || parsed.backendUsed === 'wasm'
          ? parsed.backendUsed
          : null,
    };
  } catch {
    return null;
  }
}

export function saveLocalModelConsentRecord(record: LocalModelConsentRecord | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!record) {
      window.localStorage.removeItem(LOCAL_MODEL_CONSENT_KEY);
    } else {
      window.localStorage.setItem(LOCAL_MODEL_CONSENT_KEY, JSON.stringify(record));
    }
  } catch {
    // Ignore storage errors
  }
}

export const LOCAL_AI_MARKER_REGEX = /^\[\[luc-offline-ai:([^\]]+)\]\]\s*\n+/;

export function tagOfflineLocalAiResponse(modelLabel: string, text: string): string {
  const cleanLabel = modelLabel.replace(/[\]\r\n]/g, '').trim() || 'Modelo Local';
  return `[[luc-offline-ai:${cleanLabel}]]\n\n${text.trim()}`;
}

export function parseOfflineLocalAiTag(content: string): {
  isLocalOffline: boolean;
  modelLabel: string | null;
  body: string;
} {
  const match = LOCAL_AI_MARKER_REGEX.exec(content);
  if (!match) {
    return { isLocalOffline: false, modelLabel: null, body: content };
  }
  return {
    isLocalOffline: true,
    modelLabel: match[1].trim(),
    body: content.slice(match[0].length),
  };
}

export function getDeviceLocalAiCapabilities(): {
  deviceMemoryGb: number | null;
  isAndroid: boolean;
  hasWebGpuHint: boolean;
  hasCacheStorage: boolean;
  hasWebAssembly: boolean;
} {
  if (typeof navigator === 'undefined') {
    return {
      deviceMemoryGb: null,
      isAndroid: false,
      hasWebGpuHint: false,
      hasCacheStorage: false,
      hasWebAssembly: false,
    };
  }
  const nav = navigator as Navigator & { deviceMemory?: number; gpu?: unknown };
  return {
    deviceMemoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    isAndroid: /android/i.test(navigator.userAgent || ''),
    hasWebGpuHint: Boolean(nav.gpu),
    hasCacheStorage: typeof caches !== 'undefined',
    hasWebAssembly: typeof WebAssembly !== 'undefined',
  };
}

export function buildLocalSystemPrompt(preferredLanguage: PreferredLanguage): string {
  const langNames: Record<PreferredLanguage, string> = {
    pt: 'Portuguese (Português)',
    en: 'English',
    es: 'Spanish (Español)',
    fr: 'French (Français)',
    zh: 'Chinese',
    de: 'German (Deutsch)',
    it: 'Italian (Italiano)',
    ja: 'Japanese',
  };
  const langLabel = langNames[preferredLanguage] || 'Portuguese';
  return [
    `You are LUC AI running strictly offline on the user's device.`,
    `Always answer in ${langLabel} unless the user writes in another language.`,
    `Be concise, clear, accurate, and helpful.`,
    `If you do not know a recent fact or cannot verify something without Internet, honestly state that you are running offline without web access.`,
  ].join(' ');
}
