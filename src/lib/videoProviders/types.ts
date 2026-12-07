import type { GoogleGenAI } from '@google/genai';

export type CanonicalVideoStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type SupportedVideoAspectRatio = '16:9' | '9:16';
export type SupportedVideoDuration = '5s' | '8s' | '10s' | '15s';
export type SupportedVideoResolution = '360p' | '720p' | '1080p';

export interface VideoProviderCapabilities {
  id: string;
  label: string;
  modelId: string;
  configured: boolean;
  supportsTextToVideo: boolean;
  supportsImageToVideo: boolean;
  supportedAspectRatios: SupportedVideoAspectRatio[];
  supportedDurations: SupportedVideoDuration[];
  supportedResolutions: SupportedVideoResolution[];
  supportsCancel: boolean;
  supportsProgress: boolean;
  note?: string;
}

export interface VideoGenerationRequest {
  prompt: string;
  aspectRatio: SupportedVideoAspectRatio;
  duration: SupportedVideoDuration;
  resolution: SupportedVideoResolution;
  referenceImage?: { mimeType: string; base64Data: string } | null;
}

export interface VideoProviderContext {
  apiKey?: string | null;
  getGeminiClient?: (apiKey: string) => GoogleGenAI;
  signal?: AbortSignal;
}

export interface VideoProviderOutput {
  dataBase64?: string;
  uri?: string;
  mimeType: string;
}

export interface VideoProviderStatusResult {
  status: CanonicalVideoStatus;
  progress?: number | null;
  output?: VideoProviderOutput | null;
  errorMessage?: string;
  errorStatus?: number;
  errorCode?: string;
}

export interface VideoProvider {
  readonly id: string;
  getCapabilities(ctx: VideoProviderContext): VideoProviderCapabilities;
  validateRequest(req: VideoGenerationRequest, ctx: VideoProviderContext): void;
  estimateCostUnits(req: VideoGenerationRequest): number;
  submitJob(
    req: VideoGenerationRequest,
    ctx: VideoProviderContext
  ): Promise<{
    externalJobId: string | null;
    statusResult: VideoProviderStatusResult;
  }>;
  getJobStatus(
    externalJobId: string,
    ctx: VideoProviderContext
  ): Promise<VideoProviderStatusResult>;
  cancelJob(externalJobId: string, ctx: VideoProviderContext): Promise<void>;
  downloadOutput(
    output: VideoProviderOutput,
    ctx: VideoProviderContext
  ): Promise<{ buffer: Buffer; mimeType: string }>;
}
