import type { DocumentData, QueryDocumentSnapshot, Timestamp } from 'firebase/firestore';

export type CategoryId =
  | 'general'
  | 'math'
  | 'physics'
  | 'chemistry'
  | 'programming'
  | 'writing'
  | 'business'
  | 'ebooks'
  | 'studies';

export type PreferredLanguage =
  | 'pt'
  | 'en'
  | 'es'
  | 'fr'
  | 'zh'
  | 'de'
  | 'it'
  | 'ja';
export type ResponseLanguage = 'auto' | PreferredLanguage;
export type ThemePreference = 'dark' | 'light' | 'system';
export type ResponseStyle = 'balanced' | 'concise' | 'detailed';
export type FontSizeScale = 'small' | 'normal' | 'large' | 'xlarge';
export type GeminiVoiceName = 'Kore' | 'Aoede' | 'Charon' | 'Fenrir' | 'Puck';

export const AVAILABLE_VOICES: Array<{
  id: GeminiVoiceName;
  label: string;
  description: string;
}> = [
  { id: 'Kore', label: 'Kore', description: 'Voz equilibrada, clara e educativa (Padrão)' },
  { id: 'Aoede', label: 'Aoede', description: 'Voz expressiva, suave e natural' },
  { id: 'Charon', label: 'Charon', description: 'Voz grave, calma e instrutiva' },
  { id: 'Fenrir', label: 'Fenrir', description: 'Voz firme e dinâmica' },
  { id: 'Puck', label: 'Puck', description: 'Voz leve, rápida e conversacional' },
];

export interface AppSettings {
  appLanguage: PreferredLanguage;
  responseLanguage: ResponseLanguage;
  theme: ThemePreference;
  responseStyle: ResponseStyle;
  customInstructions: string;
  notifications: {
    deviceNotifications: boolean;
    responseAlerts: boolean;
    productUpdates: boolean;
    emailUpdates: boolean;
  };
  accessibility: {
    fontSize: FontSizeScale;
    highContrast: boolean;
    reduceMotion: boolean;
    comfortableReading: boolean;
  };
  voice: {
    voiceModeEnabled: boolean;
    voiceName: GeminiVoiceName;
    speechRate: number;
    autoPlayResponses: boolean;
  };
  privacy: {
    saveCloudHistory: boolean;
    localCacheEnabled: boolean;
  };
  avatarDataUrl: string;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  appLanguage: 'pt',
  responseLanguage: 'auto',
  theme: 'light',
  responseStyle: 'balanced',
  customInstructions: '',
  notifications: {
    deviceNotifications: false,
    responseAlerts: true,
    productUpdates: true,
    emailUpdates: false,
  },
  accessibility: {
    fontSize: 'normal',
    highContrast: false,
    reduceMotion: false,
    comfortableReading: false,
  },
  voice: {
    voiceModeEnabled: true,
    voiceName: 'Kore',
    speechRate: 1.0,
    autoPlayResponses: false,
  },
  privacy: {
    saveCloudHistory: true,
    localCacheEnabled: true,
  },
  avatarDataUrl: '',
};

export const BLUEPRINT_LIMITS = {
  ID_REGEX: /^[a-zA-Z0-9_-]+$/,
  ID_MAX: 128,
  EMAIL_MAX: 320,
  DISPLAY_NAME_MAX: 100,
  TITLE_MAX: 120,
  CATEGORY_MAX: 40,
  MESSAGE_CONTENT_MAX: 32000,
  MESSAGE_COUNT_MAX: 10000,
} as const;

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  preferredLanguage: PreferredLanguage;
  lastActiveConversationId: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Conversation {
  id: string;
  userId: string;
  title: string;
  categoryId: CategoryId;
  messageCount: number;
  pinned?: boolean;
  archived?: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'model';
  content: string;
  createdAt: Timestamp | null;
}

export interface PaginatedMessagesState {
  messages: ChatMessage[];
  hasMoreOlder: boolean;
  oldestCursor: QueryDocumentSnapshot<DocumentData> | null;
  fromCache: boolean;
}

export interface FirestoreQuotaStatus {
  exhausted: boolean;
  reason: 'read' | 'write' | 'unknown' | null;
  blockedUntil: number;
  message: string | null;
}

export interface FirestoreMetrics {
  readsSavedByCache: number;
  writesAvoided: number;
  liveListenersActive: number;
}

export interface FeatureCardConfig {
  id: Exclude<CategoryId, 'general'>;
  title: string;
  description: string;
  badgeLabel: string;
  starterPrompts: string[];
  accentType: 'turquoise' | 'violet';
}

export interface HealthStatus {
  checking: boolean;
  ok: boolean;
  geminiConfigured: boolean;
  imageGenerationConfigured?: boolean;
  videoGenerationConfigured?: boolean;
  message: string;
}

export type StudentLevel = 'beginner' | 'intermediate' | 'advanced';

export type StudyStage = 'Básico' | 'Intermédio' | 'Avançado';

export interface StudySubtopic {
  id: string;
  title: string;
  description: string;
  estimatedMinutes: number;
}

export interface StudyModule {
  id: string;
  order: number;
  stage: StudyStage;
  title: string;
  description: string;
  subtopics: StudySubtopic[];
}

export interface StudyRoadmap {
  categoryId: Exclude<CategoryId, 'general'>;
  disciplineTitle: string;
  level: StudentLevel;
  levelLabel: string;
  customFocus?: string;
  mentorSummary: string;
  recommendedStart: {
    subtopicId: string;
    title: string;
    reason: string;
  };
  modules: StudyModule[];
}

export interface StudyLessonRequest {
  disciplineTitle: string;
  moduleTitle: string;
  subtopicTitle: string;
  subtopicDescription: string;
  level: StudentLevel;
}

export interface VisualPart {
  label: string;
  detail: string;
}

export interface GeneratedVisual {
  title: string;
  caption: string;
  svg: string;
  summaryText: string;
  parts: VisualPart[];
}

export interface ComposerAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'file';
  previewUrl?: string;
  base64Data?: string;
  textContent?: string;
  width?: number;
  height?: number;
  serverImageId?: string;
  serverUrl?: string;
  uploadPromise?: Promise<{ id: string; url: string } | null>;
}

export interface ChatUserImageMeta {
  id: string;
  url?: string;
  mimeType: string;
  name: string;
  width?: number;
  height?: number;
}

export type AiImageAspectRatio = '1:1' | '9:16' | '16:9';
export type AiImageResolution = 'standard' | '1K' | '2K' | '4K';

export type AiImageStyleId =
  | 'photorealistic'
  | 'professional'
  | 'cinematic'
  | 'portrait'
  | 'digital-art'
  | '3d-render'
  | 'illustration'
  | 'architecture'
  | 'anime';

export type AiImageCount = 1 | 2 | 4;

export interface AiImageStyleOption {
  id: AiImageStyleId;
  label: string;
  hint: string;
}

export const AI_IMAGE_STYLES: AiImageStyleOption[] = [
  { id: 'photorealistic', label: 'Realista / Foto', hint: 'Luz natural, texturas reais e detalhe fotográfico' },
  { id: 'professional', label: 'Profissional', hint: 'Estúdio comercial, produto, corporativo e editorial' },
  { id: 'cinematic', label: 'Cinematográfico', hint: 'Enquadramento fílmico, profundidade e drama de luz' },
  { id: 'portrait', label: 'Retrato Natural', hint: 'Pele natural, bokeh suave e ótica 85mm' },
  { id: 'digital-art', label: 'Arte Digital', hint: 'Conceitual, cores ricas e acabamento editorial' },
  { id: '3d-render', label: 'Render 3D', hint: 'Materiais físicos realistas e iluminação global' },
  { id: 'illustration', label: 'Desenho / Ilustração', hint: 'Estilo artístico detalhado e expressivo' },
  { id: 'architecture', label: 'Arquitetura', hint: 'Linhas precisas, materiais nobres e luz natural' },
  { id: 'anime', label: 'Anime', hint: 'Traço limpo, cores vibrantes e atmosfera expressiva' },
];

export const AI_IMAGE_FORMATS: Array<{
  id: AiImageAspectRatio;
  label: string;
  shortLabel: string;
}> = [
  { id: '1:1', label: 'Quadrado (1:1)', shortLabel: 'Quadrado' },
  { id: '9:16', label: 'Vertical (9:16)', shortLabel: 'Vertical' },
  { id: '16:9', label: 'Horizontal (16:9)', shortLabel: 'Horizontal' },
];

export const AI_IMAGE_RESOLUTIONS: Array<{
  id: AiImageResolution;
  label: string;
  shortLabel: string;
}> = [
  { id: 'standard', label: 'Padrão (Rápida)', shortLabel: 'Padrão' },
  { id: '1K', label: 'Alta (1K)', shortLabel: '1K' },
  { id: '2K', label: 'Alta Definição (2K)', shortLabel: '2K' },
  { id: '4K', label: 'Ultra (4K)', shortLabel: '4K' },
];

export interface GeneratedAiImageItem {
  id: string;
  index: number;
  mimeType: string;
  base64Data: string;
  url?: string;
}

export interface GeneratedAiImageBatch {
  batchId: string;
  userId: string;
  conversationId?: string;
  prompt: string;
  promptDetails?: string;
  style: AiImageStyleId;
  aspectRatio: AiImageAspectRatio;
  resolution?: AiImageResolution;
  requestedCount: AiImageCount;
  provider?: string;
  modelUsed: string;
  hasReferenceImage: boolean;
  createdAt: number;
  images: GeneratedAiImageItem[];
}

export interface FirestoreGeneratedImageRecord {
  id: string;
  userId: string;
  conversationId?: string;
  prompt: string;
  style: AiImageStyleId | string;
  aspectRatio: AiImageAspectRatio;
  resolution?: AiImageResolution;
  provider?: string;
  modelUsed: string;
  hasReferenceImage?: boolean;
  imageUrls: string[];
  createdAt: Timestamp | null;
}

export interface AiImageMessageMeta {
  batchId: string;
  prompt: string;
  promptDetails?: string;
  style: AiImageStyleId;
  aspectRatio: AiImageAspectRatio;
  resolution?: AiImageResolution;
  count: AiImageCount;
  provider?: string;
  modelUsed: string;
  hasReferenceImage: boolean;
  imageUrls?: string[];
  createdAt: number;
}

export interface OpenAiImageAccountStatus {
  configured: boolean;
  checkedAt: number;
  checkSucceeded: boolean;
  checkError?: string;
  gptImage26Available: boolean;
  gptImage26Models: string[];
  availableGptImageModels: string[];
  allImageModels: string[];
  preferredModel: string | null;
  supportsImageEditing: boolean;
}

export interface AiImageUsageQuota {
  hourlyUsed: number;
  hourlyLimit: number;
  dailyUsed: number;
  dailyLimit: number;
  dailyCostUnitsUsed?: number;
  dailyCostBudgetUnits?: number;
  resetAt: number;
}

export type AiVideoAspectRatio = '16:9' | '9:16';
export type AiVideoDuration = '5s' | '8s' | '10s' | '15s';
export type AiVideoResolution = '360p' | '720p' | '1080p';

export const AI_VIDEO_FORMATS: Array<{
  id: AiVideoAspectRatio;
  label: string;
  shortLabel: string;
}> = [
  { id: '16:9', label: 'Horizontal (16:9)', shortLabel: '16:9' },
  { id: '9:16', label: 'Vertical (9:16)', shortLabel: '9:16' },
];

export const AI_VIDEO_DURATIONS: Array<{
  id: AiVideoDuration;
  label: string;
}> = [
  { id: '5s', label: '5 seg' },
  { id: '8s', label: '8 seg' },
  { id: '10s', label: '10 seg' },
  { id: '15s', label: '15 seg' },
];

export const AI_VIDEO_RESOLUTIONS: Array<{
  id: AiVideoResolution;
  label: string;
  shortLabel: string;
}> = [
  { id: '360p', label: 'Rápido (360p)', shortLabel: '360p' },
  { id: '720p', label: 'HD (720p)', shortLabel: '720p' },
  { id: '1080p', label: 'Full HD (1080p)', shortLabel: '1080p' },
];

export type VideoJobStatus =
  | 'waiting'
  | 'queued'
  | 'preparing'
  | 'generating'
  | 'processing'
  | 'saving'
  | 'completed'
  | 'failed'
  | 'cancelled';

export const VIDEO_JOB_STAGE_LABELS: Record<VideoJobStatus, string> = {
  waiting: 'Aguardando',
  queued: 'Na fila',
  preparing: 'A preparar',
  generating: 'A gerar vídeo',
  processing: 'A processar',
  saving: 'A guardar',
  completed: 'Concluído',
  failed: 'Falhou',
  cancelled: 'Cancelado',
};

export type CanonicalVideoStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface VideoProviderCapabilities {
  id: string;
  label: string;
  modelId: string;
  configured: boolean;
  supportsTextToVideo: boolean;
  supportsImageToVideo: boolean;
  supportedAspectRatios: AiVideoAspectRatio[];
  supportedDurations: AiVideoDuration[];
  supportedResolutions: AiVideoResolution[];
  supportsCancel: boolean;
  supportsProgress: boolean;
  note?: string;
}

export interface VideoJobInfo {
  jobId: string;
  userId: string;
  conversationId?: string | null;
  idempotencyKey?: string | null;
  provider?: string;
  prompt: string;
  aspectRatio: AiVideoAspectRatio;
  duration: AiVideoDuration;
  resolution: AiVideoResolution;
  hasReferenceImage: boolean;
  status: VideoJobStatus;
  canonicalState?: CanonicalVideoStatus;
  stageLabel: string;
  progress: number | null;
  externalInteractionId?: string | null;
  modelUsed: string;
  mimeType: string;
  sizeBytes?: number | null;
  storageProvider?: string | null;
  storagePath?: string | null;
  downloadUrl?: string | null;
  downloadPath?: string;
  estimatedCostUnits?: number;
  errorCode?: string | null;
  error?: string | null;
  retryCount: number;
  canCancel: boolean;
  canRetry: boolean;
  createdAt: number;
  updatedAt: number;
  completedAt?: number | null;
}

export interface AiVideoMessageMeta {
  videoId: string;
  prompt: string;
  aspectRatio: AiVideoAspectRatio;
  duration: AiVideoDuration;
  resolution: AiVideoResolution;
  provider?: string;
  modelUsed: string;
  hasReferenceImage: boolean;
  mimeType: string;
  storagePath?: string;
  downloadUrl?: string;
  createdAt: number;
}

export interface GeneratedAiVideoRecord {
  videoId: string;
  userId: string;
  conversationId?: string;
  prompt: string;
  aspectRatio: AiVideoAspectRatio;
  duration: AiVideoDuration;
  resolution: AiVideoResolution;
  provider?: string;
  modelUsed: string;
  hasReferenceImage: boolean;
  mimeType: string;
  sizeBytes: number;
  videoBlob?: Blob;
  storagePath?: string;
  downloadUrl?: string;
  createdAt: number;
}

export interface AiVideoUsageQuota {
  hourlyUsed: number;
  hourlyLimit: number;
  dailyUsed: number;
  dailyLimit: number;
  dailyCostUnitsUsed?: number;
  dailyCostBudgetUnits?: number;
  resetAt: number;
}

export type PdfDocumentType = 'academic' | 'report' | 'summary' | 'general';

export interface PdfTableData {
  caption?: string;
  headers: string[];
  rows: string[][];
}

export interface PdfSection {
  heading: string;
  subheading?: string;
  paragraphs: string[];
  bullets?: string[];
  callout?: string;
  table?: PdfTableData;
}

export interface PdfEmbeddedVisual {
  title: string;
  caption?: string;
  svg?: string;
  dataUrl?: string;
}

export interface PdfDocumentData {
  id: string;
  title: string;
  subtitle?: string;
  documentType: PdfDocumentType;
  language: PreferredLanguage;
  author?: string;
  createdAtIso?: string;
  abstract?: string;
  sections: PdfSection[];
  embeddedVisuals?: PdfEmbeddedVisual[];
  references?: string[];
}

export interface PdfMessageMeta {
  docId: string;
  title: string;
  subtitle?: string;
  documentType: PdfDocumentType;
  language: PreferredLanguage;
  pageCount: number;
  sizeBytes: number;
  fileName: string;
  document: PdfDocumentData;
  createdAt: number;
}

