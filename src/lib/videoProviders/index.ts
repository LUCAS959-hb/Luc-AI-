import {
  GEMINI_OMNI_VIDEO_PROVIDER_ID,
  GeminiOmniVideoProvider,
} from './geminiOmniProvider.ts';
import type {
  VideoProvider,
  VideoProviderCapabilities,
  VideoProviderContext,
} from './types.ts';

export * from './types.ts';
export { AI_VIDEO_MODEL, GEMINI_OMNI_VIDEO_PROVIDER_ID } from './geminiOmniProvider.ts';

const providerRegistry = new Map<string, VideoProvider>([
  [GEMINI_OMNI_VIDEO_PROVIDER_ID, new GeminiOmniVideoProvider()],
]);

export function getDefaultVideoProviderId(): string {
  return GEMINI_OMNI_VIDEO_PROVIDER_ID;
}

export function getVideoProvider(providerId?: string | null): VideoProvider {
  const cleanId = (providerId || '').trim().toLowerCase();
  if (cleanId === 'sora' || cleanId.startsWith('sora-')) {
    throw new Error(
      'DEPRECATED_SORA_PROVIDER: Endpoints da Sora API estão descontinuados e não são suportados.'
    );
  }
  const resolved = cleanId ? providerRegistry.get(cleanId) : undefined;
  return resolved ?? providerRegistry.get(GEMINI_OMNI_VIDEO_PROVIDER_ID)!;
}

export function isSupportedVideoProviderId(providerId: string): boolean {
  return providerRegistry.has(providerId.trim().toLowerCase());
}

export function listVideoProvidersCapabilities(
  ctx: VideoProviderContext
): VideoProviderCapabilities[] {
  return Array.from(providerRegistry.values()).map((provider) =>
    provider.getCapabilities(ctx)
  );
}
