import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { signOut } from 'firebase/auth';
import { Timestamp, type DocumentData, type QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUp,
  AudioLines,
  CloudOff,
  Compass,
  Cpu,
  Download,
  FileDown,
  FileText,
  Film,
  FolderOpen,
  GraduationCap,
  History,
  Image as ImageIcon,
  Languages,
  Loader2,
  LogOut,
  Mail,
  Maximize2,
  Mic,
  Moon,
  MoreVertical,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Square,
  SquarePen,
  Sun,
  User as UserIcon,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { getCategoryMeta } from '../data/categories';
import { ttsAudio } from '../lib/audioService';
import { auth } from '../lib/firebase';
import {
  buildConversationTitleFromPrompt,
  cleanupAllFirestoreListeners,
  clearFirestoreQuotaExceeded,
  CONVERSATIONS_PAGE_SIZE,
  createNewConversationId,
  createNewMessageId,
  deleteConversation,
  deleteGeneratedImageReference,
  fetchSqlConversationsFallback,
  fetchSqlMessagesFallback,
  loadOlderMessages,
  renameConversation,
  saveGeneratedImageReference,
  saveMessageToConversation,
  subscribeConversations,
  subscribeFirestoreStatus,
  subscribeLatestMessages,
  subscribeUserGeneratedImages,
  syncPendingOfflineData,
  toggleConversationArchived,
  toggleConversationPinned,
  updateUserPreferences,
} from '../lib/firestoreService';
import { getUiStrings } from '../lib/i18n';
import {
  saveLocalChatImage,
  serializeUserImagesBlock,
} from '../lib/chatImageStore';
import {
  clearUserAiImageHistory,
  deleteAiImageBatch,
  resolveImageBlob,
  saveAiImageBatch,
} from '../lib/imageHistoryStore';
import {
  LOCAL_AI_MODELS,
  parseOfflineLocalAiTag,
  tagOfflineLocalAiResponse,
} from '../lib/localAiModels';
import {
  generateLocalOfflineResponse,
  getLocalAiSnapshot,
  subscribeLocalAiStatus,
  verifyLocalModelCacheIntegrity,
} from '../lib/localAiService';
import {
  clearUserPrivateCache,
  compareChatMessagesChronologically,
  extractEmbeddedTimestampMsFromId,
  getTimestampMillis,
  loadUserSettings,
  makeTimestampFromMillis,
  saveUserSettings,
  setCachedLastActiveConversationId,
  setCachedConversations,
  setCachedMessages,
} from '../lib/localCache';
import { detectChatMediaIntent } from '../lib/mediaIntent';
import {
  isLikelyNetworkDisconnectError,
  reportNetworkFailure,
  reportNetworkSuccess,
  useConnectivityStatus,
} from '../lib/offlineConnectivity';
import {
  consumeOfflineQuestion,
  ensureOfflineSessionStarted,
  getOfflineRemainingQuestions,
  isOfflineQuestionLimitReached,
  loadOfflineSessionState,
  MAX_OFFLINE_QUESTIONS,
  resetOfflineSessionOnReconnect,
  subscribeOfflineSession,
} from '../lib/offlineSessionStore';
import {
  clearUserOfflineSyncQueue,
  getPendingOfflineSnapshotSync,
  listPendingOfflineMutations,
  subscribeOfflineSyncQueue,
} from '../lib/offlineSyncQueue';
import {
  convertMarkdownResponseToPdfDoc,
  generatePdfBlob,
  serializePdfMessage,
} from '../lib/pdfGenerator';
import {
  clearUserAiVideoHistory,
  saveAiVideo,
} from '../lib/videoHistoryStore';
import { clearWorkspaceAccessToken } from '../lib/workspaceClient';
import {
  BLUEPRINT_LIMITS,
  type AiImageAspectRatio,
  type AiImageCount,
  type AiImageMessageMeta,
  type AiImageResolution,
  type AiImageStyleId,
  type AiImageUsageQuota,
  type AiVideoAspectRatio,
  type AiVideoDuration,
  type AiVideoMessageMeta,
  type AiVideoResolution,
  type AiVideoUsageQuota,
  type AppSettings,
  type CategoryId,
  type ChatMessage,
  type ComposerAttachment,
  type Conversation,
  type FirestoreGeneratedImageRecord,
  type FirestoreQuotaStatus,
  type GeneratedAiImageBatch,
  type GeneratedAiImageItem,
  type GeneratedAiVideoRecord,
  type GeneratedVisual,
  type HealthStatus,
  type OpenAiImageAccountStatus,
  type PdfDocumentData,
  type PdfDocumentType,
  type PdfMessageMeta,
  type PreferredLanguage,
  type StudentLevel,
  type StudyLessonRequest,
  type StudyModule,
  type StudyRoadmap,
  type StudySubtopic,
  type UserProfile,
  type VideoJobInfo,
  type VideoJobStatus,
  type VideoProviderCapabilities,
} from '../types/luc';
import {
  AiImageStudioPanel,
  type ReferenceImageDraft,
} from './AiImageStudioPanel';
import { AiVideoStudioPanel } from './AiVideoStudioPanel';
import { ConfirmSignOutModal } from './ConfirmSignOutModal';
import { InstallAppModal } from './InstallAppModal';
import { LucLogo } from './LucLogo';
import { MessageBubble } from './MessageBubble';
import { OfflineModelModal } from './OfflineModelModal';
import { PdfPreviewModal } from './PdfPreviewModal';
import { PWAInstallButton } from './PWAInstallButton';
import { SettingsModal, type SettingsTabId } from './SettingsModal';
import { Sidebar } from './Sidebar';
import { StudyGuideView } from './StudyGuideView';
import { ImageLightboxModal, type LightboxImageItem } from './UserChatImages';
import { VoiceConversationPanel } from './VoiceConversationPanel';
import { WelcomeGrid } from './WelcomeGrid';
import { WorkspaceHubModal } from './WorkspaceHubModal';
import {
  ImagesGalleryModal,
  LibraryModal,
  StudiesHubModal,
  VideosSectionModal,
} from './WorkspaceViews';

interface ChatWorkspaceProps {
  user: User;
  profile: UserProfile | null;
}

function serializeAiImageMessage(meta: AiImageMessageMeta, count: number): string {
  const summary =
    count === 1
      ? `Imagem gerada com IA para: "${meta.prompt}"`
      : `${count} imagens geradas com IA para: "${meta.prompt}"`;
  return `${summary}\n\n\`\`\`luc-ai-image\n${JSON.stringify(meta)}\n\`\`\``;
}

function serializeAiVideoMessage(meta: AiVideoMessageMeta): string {
  const summary = `Vídeo gerado com IA (${meta.duration}, ${meta.resolution}) para: "${meta.prompt}"`;
  return `${summary}\n\n\`\`\`luc-ai-video\n${JSON.stringify(meta)}\n\`\`\``;
}

function serializeVisualMessage(visual: GeneratedVisual): string {
  const blockFor = (v: GeneratedVisual) =>
    `${v.summaryText}\n\n\`\`\`luc-image\n${JSON.stringify(v)}\n\`\`\``;

  const full = blockFor(visual);
  if (full.length <= BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX) {
    return full;
  }

  const trimmedSummary = visual.summaryText.slice(0, 300);
  const trimmedParts = visual.parts.slice(0, 3);
  const compact = blockFor({
    ...visual,
    summaryText: trimmedSummary,
    parts: trimmedParts,
  });
  if (compact.length <= BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX) {
    return compact;
  }

  return blockFor({
    ...visual,
    summaryText: trimmedSummary.slice(0, 120),
    caption: visual.caption.slice(0, 100),
    parts: [],
  }).slice(0, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX);
}

function compactClientHistoryContent(content: string): string {
  const { body } = parseOfflineLocalAiTag(content);
  const withoutVisuals = body
    .replace(/```luc-user-images[\s\S]*?```/gi, '[Imagem enviada pelo utilizador]')
    .replace(/```luc-ai-image[\s\S]*?```/gi, '[Imagens geradas com IA anteriormente]')
    .replace(/```luc-ai-video[\s\S]*?```/gi, '[Vídeo gerado com IA anteriormente]')
    .replace(/```luc-image[\s\S]*?```/gi, '[Ilustração educativa gerada anteriormente]')
    .replace(/```luc-pdf[\s\S]*?```/gi, '[Documento PDF gerado anteriormente]')
    .trim();
  if (withoutVisuals.length <= 1400) {
    return withoutVisuals || '...';
  }
  return `${withoutVisuals.slice(0, 1400)}...`;
}

const TEXT_FILE_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'json',
  'js',
  'jsx',
  'ts',
  'tsx',
  'py',
  'java',
  'c',
  'cpp',
  'h',
  'cs',
  'go',
  'rs',
  'rb',
  'php',
  'html',
  'css',
  'scss',
  'xml',
  'sql',
  'yml',
  'yaml',
  'log',
]);

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Falha ao ler ficheiro.'));
    reader.readAsDataURL(blob);
  });
}

function resolveNormalizedImageMime(file: File): string {
  const raw = (file.type || '').trim().toLowerCase();
  if (raw === 'image/jpg') return 'image/jpeg';
  if (raw === 'image/jpeg' || raw === 'image/png' || raw === 'image/webp' || raw === 'image/gif') {
    return raw;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  return raw;
}

async function prepareImageAttachment(file: File): Promise<ComposerAttachment> {
  if (file.size > 15 * 1024 * 1024) {
    throw new Error(`A imagem "${file.name}" excede o limite de 15 MB.`);
  }
  const normalizedMime = resolveNormalizedImageMime(file);
  const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  if (!allowedMimes.has(normalizedMime)) {
    throw new Error(
      `Formato não suportado para "${file.name}". Usa imagens JPG, JPEG, PNG ou WEBP.`
    );
  }

  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Não foi possível carregar a imagem "${file.name}".`));
      el.src = objectUrl;
    });
    const naturalWidth = Math.max(1, img.naturalWidth || img.width || 1);
    const naturalHeight = Math.max(1, img.naturalHeight || img.height || 1);

    if (file.size <= 1_600_000 && Math.max(naturalWidth, naturalHeight) <= 2048) {
      const base64Data = await readBlobAsBase64(file);
      return {
        id,
        name: file.name || 'imagem.png',
        mimeType: normalizedMime,
        size: file.size,
        kind: 'image',
        previewUrl: `data:${normalizedMime};base64,${base64Data}`,
        base64Data,
        width: naturalWidth,
        height: naturalHeight,
      };
    }

    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(naturalWidth, naturalHeight));
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Erro ao processar imagem.');
    ctx.drawImage(img, 0, 0, width, height);

    const outputMime =
      normalizedMime === 'image/png' || normalizedMime === 'image/webp'
        ? normalizedMime
        : 'image/jpeg';
    const dataUrl =
      outputMime === 'image/png'
        ? canvas.toDataURL('image/png')
        : canvas.toDataURL(outputMime, 0.88);
    const commaIdx = dataUrl.indexOf(',');
    const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
    return {
      id,
      name: file.name || 'imagem.png',
      mimeType: outputMime,
      size: Math.round((base64Data.length * 3) / 4),
      kind: 'image',
      previewUrl: dataUrl,
      base64Data,
      width,
      height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function prepareFileAttachment(file: File): Promise<ComposerAttachment> {
  if (file.size > 5 * 1024 * 1024) {
    throw new Error(`O ficheiro "${file.name}" excede o limite de 5 MB.`);
  }

  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  if (file.type.startsWith('image/')) {
    return prepareImageAttachment(file);
  }

  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (file.type === 'application/pdf' || ext === 'pdf') {
    const base64Data = await readBlobAsBase64(file);
    return {
      id,
      name: file.name,
      mimeType: 'application/pdf',
      size: file.size,
      kind: 'file',
      base64Data,
    };
  }

  if (file.type.startsWith('text/') || TEXT_FILE_EXTENSIONS.has(ext)) {
    const textContent = (await file.text()).slice(0, 16000);
    if (!textContent.trim()) {
      throw new Error(`O ficheiro "${file.name}" está vazio.`);
    }
    return {
      id,
      name: file.name,
      mimeType: file.type || 'text/plain',
      size: file.size,
      kind: 'file',
      textContent,
    };
  }

  throw new Error(
    `Formato não suportado para "${file.name}". Podes anexar imagens, PDF, texto, CSV, JSON, Markdown ou código.`
  );
}

export function ChatWorkspace({ user, profile }: ChatWorkspaceProps) {
  const [settings, setSettings] = useState<AppSettings>(() =>
    loadUserSettings(user.uid, profile?.preferredLanguage ?? 'pt')
  );
  const [localDisplayName, setLocalDisplayName] = useState<string>(
    profile?.displayName || user.displayName || user.email?.split('@')[0] || 'Utilizador'
  );

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('account');
  const [studiesHubOpen, setStudiesHubOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [imagesGalleryOpen, setImagesGalleryOpen] = useState(false);
  const [videosGalleryOpen, setVideosGalleryOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [topMenuOpen, setTopMenuOpen] = useState(false);
  const [installModalOpen, setInstallModalOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('install') === '1';
  });
  const [signOutModalOpen, setSignOutModalOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('install') === '1') {
      params.delete('install');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [convPageLimit, setConvPageLimit] = useState(CONVERSATIONS_PAGE_SIZE);
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const [loadingMoreConversations, setLoadingMoreConversations] = useState(false);
  const [conversationsLoaded, setConversationsLoaded] = useState(false);
  const [conversationsServerSynced, setConversationsServerSynced] = useState(false);
  const userInteractedConvRef = useRef(false);

  // Always start on a clean empty new conversation on open/refresh; past history remains in Sidebar/Library
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [draftConversationId, setDraftConversationId] = useState<string>(() =>
    createNewConversationId()
  );
  const [activeCategoryId, setActiveCategoryId] = useState<CategoryId>('general');

  // Paginated messages: olderMessages (fetched on demand) + latestMessages (live last 25) + optimisticMessages (instant UI)
  const [olderMessages, setOlderMessages] = useState<ChatMessage[]>([]);
  const [latestMessages, setLatestMessages] = useState<ChatMessage[]>([]);
  const [optimisticMessages, setOptimisticMessages] = useState<ChatMessage[]>([]);
  const [hasMoreOlderMessages, setHasMoreOlderMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [oldestCursor, setOldestCursor] =
    useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);

  const messages = useMemo(() => {
    const map = new Map<string, ChatMessage>();
    for (const m of olderMessages) map.set(m.id, m);
    for (const m of optimisticMessages) {
      if (m.conversationId === activeConversationId) {
        map.set(m.id, m);
      }
    }
    for (const m of latestMessages) map.set(m.id, m);
    return Array.from(map.values()).sort(compareChatMessagesChronologically);
  }, [olderMessages, optimisticMessages, latestMessages, activeConversationId]);

  const [firestoreStatus, setFirestoreStatus] = useState<FirestoreQuotaStatus>({
    exhausted: false,
    reason: null,
    blockedUntil: 0,
    message: null,
  });
  const [quotaBannerDismissed, setQuotaBannerDismissed] = useState(false);
  const [syncRetryNonce, setSyncRetryNonce] = useState(0);

  // Offline Mode connectivity, 5-question session quota, local model status & sync queue
  const { isOnline } = useConnectivityStatus();
  const [offlineSession, setOfflineSession] = useState(() => loadOfflineSessionState(user.uid));
  const [localAiStatus, setLocalAiStatus] = useState(() => getLocalAiSnapshot());
  const [pendingSyncCount, setPendingSyncCount] = useState(
    () => getPendingOfflineSnapshotSync(user.uid).pendingCount
  );
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);
  const [offlineSyncBanner, setOfflineSyncBanner] = useState<string | null>(null);
  const [offlineModalOpen, setOfflineModalOpen] = useState(false);
  const prevIsOnlineRef = useRef(isOnline);

  const [inputText, setInputText] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [pendingUserMessage, setPendingUserMessage] = useState<string | null>(null);
  const [pendingUserMessageId, setPendingUserMessageId] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [geminiCooldownUntil, setGeminiCooldownUntil] = useState<number>(0);
  const [lastFailedRequest, setLastFailedRequest] = useState<{
    kind?: 'chat' | 'image';
    prompt: string;
    userMessageSaved: boolean;
    conversationId: string;
    studyLesson?: StudyLessonRequest;
    categoryId?: CategoryId;
    attachments?: ComposerAttachment[];
    imageConfig?: {
      promptDetails?: string;
      style?: AiImageStyleId;
      aspectRatio?: AiImageAspectRatio;
      resolution?: AiImageResolution;
      provider?: string;
      count?: AiImageCount;
      highQuality?: boolean;
    };
  } | null>(null);

  const [studyGuideCategory, setStudyGuideCategory] = useState<Exclude<
    CategoryId,
    'general'
  > | null>(null);
  const [studyLevel, setStudyLevel] = useState<StudentLevel>('beginner');
  const [studyCustomFocus, setStudyCustomFocus] = useState<string>('');
  const [activeStudySession, setActiveStudySession] = useState<{
    roadmap: StudyRoadmap;
    currentModuleId: string;
    currentSubtopicId: string;
  } | null>(null);
  const [completedTopicIds, setCompletedTopicIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(`luc_ai_completed_topics_${user.uid}`);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === 'string')
        : [];
    } catch {
      return [];
    }
  });

  const [health, setHealth] = useState<HealthStatus>({
    checking: true,
    ok: false,
    geminiConfigured: true,
    imageGenerationConfigured: true,
    videoGenerationConfigured: true,
    message: 'A verificar ligação com o assistente Gemini...',
  });
  const [healthExplicitlyMissingKey, setHealthExplicitlyMissingKey] = useState(false);

  const [imageMode, setImageMode] = useState(false);
  const [promptDetails, setPromptDetails] = useState('');
  const [enhancingPrompt, setEnhancingPrompt] = useState(false);
  const [aiImageStyle, setAiImageStyle] = useState<AiImageStyleId>('photorealistic');
  const [aiImageAspect, setAiImageAspect] = useState<AiImageAspectRatio>('1:1');
  const [aiImageResolution, setAiImageResolution] = useState<AiImageResolution>('standard');
  const [aiImageProvider, setAiImageProvider] = useState<string>('auto');
  const [availableImageProviders, setAvailableImageProviders] = useState<string[]>(['gemini']);
  const [aiImageCount, setAiImageCount] = useState<AiImageCount>(1);
  const [aiImageHighQuality, setAiImageHighQuality] = useState(false);
  const [aiRefImage, setAiRefImage] = useState<ReferenceImageDraft | null>(null);
  const [aiRightsConfirmed, setAiRightsConfirmed] = useState(false);
  const [aiImageUsage, setAiImageUsage] = useState<AiImageUsageQuota | null>(null);
  const [openAiImageStatus, setOpenAiImageStatus] = useState<OpenAiImageAccountStatus | null>(null);
  const [generatingAiImages, setGeneratingAiImages] = useState(false);
  const [aiImageElapsedSec, setAiImageElapsedSec] = useState(0);
  const [cloudImageRecords, setCloudImageRecords] = useState<FirestoreGeneratedImageRecord[]>([]);
  const [sqlImageRecords, setSqlImageRecords] = useState<FirestoreGeneratedImageRecord[]>([]);

  const [videoMode, setVideoMode] = useState(false);
  const [aiVideoAspect, setAiVideoAspect] = useState<AiVideoAspectRatio>('16:9');
  const [aiVideoDuration, setAiVideoDuration] = useState<AiVideoDuration>('8s');
  const [aiVideoResolution, setAiVideoResolution] = useState<AiVideoResolution>('720p');
  const [aiVideoRefImage, setAiVideoRefImage] = useState<ReferenceImageDraft | null>(null);
  const [aiVideoRightsConfirmed, setAiVideoRightsConfirmed] = useState(false);
  const [aiVideoUsage, setAiVideoUsage] = useState<AiVideoUsageQuota | null>(null);
  const [videoProviders, setVideoProviders] = useState<VideoProviderCapabilities[]>([]);
  const [generatingAiVideo, setGeneratingAiVideo] = useState(false);
  const [aiVideoJobStatus, setAiVideoJobStatus] = useState<VideoJobStatus | null>(null);
  const [aiVideoProgress, setAiVideoProgress] = useState<number | null>(null);
  const [aiVideoStage, setAiVideoStage] = useState('');
  const [aiVideoCanCancel, setAiVideoCanCancel] = useState(true);
  const [aiVideoElapsedSec, setAiVideoElapsedSec] = useState(0);
  const [aiVideoFailedJob, setAiVideoFailedJob] = useState<{
    jobId: string;
    message: string;
    canRetry: boolean;
    conversationId?: string | null;
  } | null>(null);
  const activeVideoJobIdRef = useRef<string | null>(null);
  const activeVideoConvIdRef = useRef<string | null>(null);
  const videoPollControllerRef = useRef<AbortController | null>(null);
  const completedVideoSavedSetRef = useRef<Set<string>>(new Set());
  const activeImageIdempRef = useRef<{ signature: string; key: string } | null>(null);
  const activeVideoIdempRef = useRef<{ signature: string; key: string } | null>(null);
  const imageSubmitLockRef = useRef(false);
  const videoSubmitLockRef = useRef(false);
  const videoRetryLockRef = useRef(false);
  const sendDispatchLockRef = useRef(false);
  const deletedImageBatchIdsRef = useRef<Set<string>>(new Set());

  const [generatingVisual, setGeneratingVisual] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [illustratingMessageId, setIllustratingMessageId] = useState<string | null>(null);
  const [pdfPreviewState, setPdfPreviewState] = useState<{
    documentData: PdfDocumentData;
    blob: Blob;
    bytes: Uint8Array;
    pageCount: number;
    fileName: string;
  } | null>(null);
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);
  const [voiceOutputEnabled, setVoiceOutputEnabled] = useState(
    settings.voice.autoPlayResponses
  );
  const [voicePanelOpen, setVoicePanelOpen] = useState(false);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [composerLightboxIdx, setComposerLightboxIdx] = useState<number | null>(null);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const topMenuRef = useRef<HTMLDivElement | null>(null);
  const inFlightRef = useRef(false);
  const requestEpochRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const userAbortedRef = useRef(false);
  const partialStreamRef = useRef<{
    text: string;
    conversationId: string;
    categoryId: CategoryId;
    messageCount: number;
  } | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  const skipLoadingForIdRef = useRef<string | null>(null);
  const voiceOutputEnabledRef = useRef(voiceOutputEnabled);
  const settingsRef = useRef(settings);
  const conversationsRef = useRef<Conversation[]>(conversations);
  const messagesRef = useRef<ChatMessage[]>(messages);
  const idTokenRef = useRef<{ token: string; fetchedAt: number } | null>(null);
  const healthRetryTimerRef = useRef<number | null>(null);
  const healthInFlightRef = useRef<Promise<void> | null>(null);
  const aiImageQuotaInFlightRef = useRef(false);
  const aiVideoQuotaInFlightRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const scrollRafRef = useRef<number | null>(null);
  const studyGuideCategoryRef = useRef<Exclude<CategoryId, 'general'> | null>(studyGuideCategory);
  studyGuideCategoryRef.current = studyGuideCategory;

  useEffect(() => {
    activeConversationIdRef.current = activeConversationId;
  }, [activeConversationId]);

  useEffect(() => {
    voiceOutputEnabledRef.current = voiceOutputEnabled;
  }, [voiceOutputEnabled]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    if (profile?.displayName) {
      setLocalDisplayName(profile.displayName);
    }
  }, [profile?.displayName]);

  // Apply theme & accessibility attributes to <html>
  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = (isDark: boolean) => {
      root.classList.toggle('dark', isDark);
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', isDark ? '#060914' : '#ffffff');
      }
    };

    root.lang = settings.appLanguage;
    root.setAttribute('data-font-size', settings.accessibility.fontSize);
    root.setAttribute(
      'data-comfortable-reading',
      settings.accessibility.comfortableReading ? 'true' : 'false'
    );
    root.setAttribute(
      'data-contrast',
      settings.accessibility.highContrast ? 'high' : 'normal'
    );
    root.setAttribute(
      'data-reduce-motion',
      settings.accessibility.reduceMotion ? 'true' : 'false'
    );

    if (settings.theme === 'system' && typeof window !== 'undefined' && window.matchMedia) {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      applyTheme(mql.matches);
      const onChange = (e: MediaQueryListEvent) => applyTheme(e.matches);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }

    applyTheme(settings.theme !== 'light');
  }, [settings]);

  const handleUpdateSettings = (next: AppSettings) => {
    setSettings(next);
    saveUserSettings(user.uid, next);
    if (next.voice.autoPlayResponses !== settings.voice.autoPlayResponses) {
      setVoiceOutputEnabled(next.voice.autoPlayResponses);
    }
  };

  // Subscribe to Firestore quota circuit-breaker status
  useEffect(() => {
    return subscribeFirestoreStatus((status) => {
      setFirestoreStatus(status);
      if (status.exhausted) {
        setQuotaBannerDismissed(false);
      }
    });
  }, []);

  // Subscribe to offline session state, local AI status, and offline sync queue
  useEffect(() => {
    setOfflineSession(loadOfflineSessionState(user.uid));
    void verifyLocalModelCacheIntegrity();
    void listPendingOfflineMutations(user.uid).then((items) => {
      setPendingSyncCount(items.length);
    });

    const unsubSession = subscribeOfflineSession((changedUid) => {
      if (changedUid === user.uid) {
        setOfflineSession(loadOfflineSessionState(user.uid));
      }
    });
    const unsubAi = subscribeLocalAiStatus(() => {
      setLocalAiStatus(getLocalAiSnapshot());
    });
    const unsubQueue = subscribeOfflineSyncQueue((changedUid) => {
      if (changedUid === user.uid) {
        setPendingSyncCount(getPendingOfflineSnapshotSync(user.uid).pendingCount);
      }
    });

    return () => {
      unsubSession();
      unsubAi();
      unsubQueue();
    };
  }, [user.uid]);

  const runPendingSync = useCallback(async () => {
    setIsSyncingOffline(true);
    try {
      const res = await syncPendingOfflineData(user.uid);
      setPendingSyncCount(res.remainingCount);
      if (res.syncedCount > 0) {
        setOfflineSyncBanner(
          `Ligação restabelecida: ${res.syncedCount} ${
            res.syncedCount === 1 ? 'alteração sincronizada' : 'alterações sincronizadas'
          } com a nuvem.`
        );
        setSyncRetryNonce((n) => n + 1);
      }
    } finally {
      setIsSyncingOffline(false);
    }
  }, [user.uid]);

  useEffect(() => {
    const wasOnline = prevIsOnlineRef.current;
    prevIsOnlineRef.current = isOnline;

    if (!isOnline) {
      ensureOfflineSessionStarted(user.uid);
      setHealthExplicitlyMissingKey(false);
      setImageMode(false);
      setVideoMode(false);
      return;
    }

    const returnedOnline = !wasOnline && isOnline;
    if (returnedOnline) {
      resetOfflineSessionOnReconnect(user.uid);
      setChatError((prev) =>
        prev && (prev.includes('offline') || prev.includes('Offline') || prev.includes('Ligação à Internet perdida'))
          ? null
          : prev
      );
      void checkHealth(0);
      setSyncRetryNonce((n) => n + 1);
    }

    if (returnedOnline || getPendingOfflineSnapshotSync(user.uid).pendingCount > 0) {
      void runPendingSync();
    }
  }, [isOnline, user.uid, runPendingSync]);

  useEffect(() => {
    if (!offlineSyncBanner) return;
    const timer = window.setTimeout(() => {
      setOfflineSyncBanner(null);
    }, 6500);
    return () => window.clearTimeout(timer);
  }, [offlineSyncBanner]);

  // Keep bottom composer pinned above virtual keyboards on Android & iOS
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const handleViewportChange = () => {
      const keyboardLikelyOpen = window.innerHeight - vv.height > 70;
      setViewportHeight(keyboardLikelyOpen ? Math.round(vv.height) : null);
      if (keyboardLikelyOpen && isNearBottomRef.current) {
        window.requestAnimationFrame(() => {
          const el = scrollContainerRef.current;
          if (el) el.scrollTop = el.scrollHeight;
        });
      }
    };
    vv.addEventListener('resize', handleViewportChange);
    vv.addEventListener('scroll', handleViewportChange);
    return () => {
      vv.removeEventListener('resize', handleViewportChange);
      vv.removeEventListener('scroll', handleViewportChange);
    };
  }, []);

  useEffect(() => {
    return () => {
      ttsAudio.stop();
    };
  }, []);

  const shortcutContextRef = useRef({
    voicePanelOpen,
    settingsOpen,
    signOutModalOpen,
    sidebarOpen,
    isGenerating,
    isAudioPlaying,
    studyGuideCategory,
    hasAttachments: attachments.length > 0,
    imageMode,
    videoMode,
    hasError: Boolean(chatError),
    messagesCount: messages.length,
    activeCategoryId,
    stopGeneration: () => {},
    stopSpeaking: () => {},
  });

  // Global keyboard shortcuts: Ctrl+K to focus composer, Esc to exit voice/modals/generation
  useEffect(() => {
    const focusComposer = () => {
      const el = textareaRef.current;
      if (!el || el.disabled) return;
      el.focus();
      const len = el.value.length;
      try {
        el.setSelectionRange(len, len);
      } catch {
        // Ignore selection errors on unsupported elements
      }
    };

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const ctx = shortcutContextRef.current;

      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (ctx.voicePanelOpen) {
          setVoicePanelOpen(false);
          window.setTimeout(focusComposer, 60);
          return;
        }
        if (ctx.settingsOpen) setSettingsOpen(false);
        if (ctx.sidebarOpen) setSidebarOpen(false);
        focusComposer();
        return;
      }

      if (e.key !== 'Escape') return;

      if (document.querySelector('[data-visual-lightbox="true"]')) return;
      if (ctx.settingsOpen || ctx.signOutModalOpen) return;

      if (ctx.voicePanelOpen) {
        e.preventDefault();
        setVoicePanelOpen(false);
        window.setTimeout(focusComposer, 60);
        return;
      }

      if (ctx.sidebarOpen) {
        e.preventDefault();
        setSidebarOpen(false);
        return;
      }

      if (ctx.isGenerating) {
        e.preventDefault();
        ctx.stopGeneration();
        return;
      }

      if (ctx.isAudioPlaying) {
        e.preventDefault();
        ctx.stopSpeaking();
        return;
      }

      if (ctx.studyGuideCategory) {
        e.preventDefault();
        setStudyGuideCategory(null);
        return;
      }

      if (ctx.hasAttachments || ctx.imageMode || ctx.videoMode || ctx.hasError) {
        e.preventDefault();
        setAttachments([]);
        setImageMode(false);
        setVideoMode(false);
        setChatError(null);
        setLastFailedRequest(null);
        return;
      }

      const selection = window.getSelection();
      if (selection && selection.toString().length > 0) {
        selection.removeAllRanges();
        return;
      }

      if (document.activeElement === textareaRef.current) {
        textareaRef.current?.blur();
        return;
      }

      if (ctx.messagesCount === 0 && ctx.activeCategoryId !== 'general') {
        setActiveCategoryId('general');
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  useEffect(() => {
    if (!toolsMenuOpen && !topMenuOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (toolsMenuOpen && toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        setToolsMenuOpen(false);
      }
      if (topMenuOpen && topMenuRef.current && !topMenuRef.current.contains(e.target as Node)) {
        setTopMenuOpen(false);
      }
    };
    const handlePopoverEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setToolsMenuOpen(false);
        setTopMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handlePopoverEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handlePopoverEsc);
    };
  }, [toolsMenuOpen, topMenuOpen]);

  const preferredLanguage: PreferredLanguage = settings.appLanguage;
  const ui = getUiStrings(preferredLanguage);
  const userDisplayName = localDisplayName;

  const checkHealth = (retryAttempt = 0): Promise<void> => {
    if (healthInFlightRef.current && retryAttempt === 0) {
      return healthInFlightRef.current;
    }
    if (healthRetryTimerRef.current !== null) {
      window.clearTimeout(healthRetryTimerRef.current);
      healthRetryTimerRef.current = null;
    }
    setHealth((prev) => ({ ...prev, checking: retryAttempt === 0 }));

    let run: Promise<void> | null = null;
    run = (async () => {
      try {
        const res = await fetch('/api/health', {
          cache: 'no-store',
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          ok?: boolean;
          geminiConfigured?: boolean;
          imageGenerationConfigured?: boolean;
          videoGenerationConfigured?: boolean;
          availableImageProviders?: string[];
          message?: string;
        };
        if (Array.isArray(data.availableImageProviders) && data.availableImageProviders.length > 0) {
          setAvailableImageProviders(data.availableImageProviders);
        }
        const geminiReady = Boolean(data.geminiConfigured);
        setHealthExplicitlyMissingKey(!geminiReady);
        setHealth({
          checking: false,
          ok: Boolean(data.ok),
          geminiConfigured: geminiReady,
          imageGenerationConfigured: Boolean(data.imageGenerationConfigured ?? geminiReady),
          videoGenerationConfigured: Boolean(data.videoGenerationConfigured ?? geminiReady),
          message:
            data.message ||
            (geminiReady
              ? 'Ligação ao servidor e Gemini pronta.'
              : 'Chave GEMINI_API_KEY não configurada no servidor.'),
        });
      } catch {
        setHealthExplicitlyMissingKey(false);
        setHealth((prev) => ({
          ...prev,
          checking: false,
          ok: false,
          message: 'A restabelecer ligação com o servidor do LUC AI...',
        }));
        if (retryAttempt < 2) {
          const delayMs = retryAttempt === 0 ? 2500 : 5000;
          healthRetryTimerRef.current = window.setTimeout(() => {
            void checkHealth(retryAttempt + 1);
          }, delayMs);
        }
      } finally {
        if (healthInFlightRef.current === run) {
          healthInFlightRef.current = null;
        }
      }
    })();

    if (retryAttempt === 0) {
      healthInFlightRef.current = run;
    }
    return run;
  };

  const getWarmIdToken = async (forceRefresh = false): Promise<string> => {
    try {
      const token = await user.getIdToken(forceRefresh);
      idTokenRef.current = { token, fetchedAt: Date.now() };
      return token;
    } catch (err) {
      const cached = idTokenRef.current;
      if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 50 * 60 * 1000) {
        return cached.token;
      }
      throw err;
    }
  };

  useEffect(() => {
    void checkHealth(0);
    void user
      .getIdToken()
      .then((token) => {
        idTokenRef.current = { token, fetchedAt: Date.now() };
      })
      .catch(() => {});
    return () => {
      if (healthRetryTimerRef.current !== null) {
        window.clearTimeout(healthRetryTimerRef.current);
        healthRetryTimerRef.current = null;
      }
    };
  }, [user]);

  useEffect(() => {
    if (health.ok && !healthExplicitlyMissingKey) return;
    const handleReconnectCheck = () => {
      void checkHealth(0);
    };
    window.addEventListener('online', handleReconnectCheck);
    window.addEventListener('focus', handleReconnectCheck);
    return () => {
      window.removeEventListener('online', handleReconnectCheck);
      window.removeEventListener('focus', handleReconnectCheck);
    };
  }, [health.ok, healthExplicitlyMissingKey]);

  useEffect(() => {
    if (!imageMode || aiImageUsage || aiImageQuotaInFlightRef.current) return;
    let cancelled = false;
    aiImageQuotaInFlightRef.current = true;
    void getWarmIdToken()
      .then((token) =>
        fetch('/api/ai-images/quota', {
          headers: { Authorization: `Bearer ${token}` },
        })
      )
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as {
          usage?: AiImageUsageQuota;
          availableProviders?: string[];
          openAi?: OpenAiImageAccountStatus;
        };
        return data;
      })
      .then((data) => {
        if (!cancelled && data?.usage) setAiImageUsage(data.usage);
        if (!cancelled && data?.openAi) setOpenAiImageStatus(data.openAi);
        if (!cancelled && Array.isArray(data?.availableProviders) && data.availableProviders.length > 0) {
          setAvailableImageProviders(data.availableProviders);
        }
      })
      .catch(() => {})
      .finally(() => {
        aiImageQuotaInFlightRef.current = false;
      });
    return () => {
      cancelled = true;
    };
  }, [imageMode, aiImageUsage]);

  useEffect(() => {
    if (!videoMode || aiVideoUsage || aiVideoQuotaInFlightRef.current) return;
    let cancelled = false;
    aiVideoQuotaInFlightRef.current = true;
    void getWarmIdToken()
      .then((token) =>
        fetch('/api/ai-videos/quota', {
          headers: { Authorization: `Bearer ${token}` },
        })
      )
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as {
          usage?: AiVideoUsageQuota;
          providers?: VideoProviderCapabilities[];
        };
        return data;
      })
      .then((data) => {
        if (!cancelled && data?.usage) setAiVideoUsage(data.usage);
        if (!cancelled && Array.isArray(data?.providers)) setVideoProviders(data.providers);
      })
      .catch(() => {})
      .finally(() => {
        aiVideoQuotaInFlightRef.current = false;
      });
    return () => {
      cancelled = true;
    };
  }, [videoMode, aiVideoUsage]);

  useEffect(() => {
    if (!generatingAiImages) {
      setAiImageElapsedSec(0);
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(() => {
      setAiImageElapsedSec(Math.max(1, Math.floor((Date.now() - start) / 1000)));
    }, 500);
    return () => window.clearInterval(timer);
  }, [generatingAiImages]);

  useEffect(() => {
    if (!generatingAiVideo) {
      setAiVideoElapsedSec(0);
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(() => {
      setAiVideoElapsedSec(Math.max(1, Math.floor((Date.now() - start) / 1000)));
    }, 500);
    return () => window.clearInterval(timer);
  }, [generatingAiVideo]);

  useEffect(() => {
    return () => {
      if (videoPollControllerRef.current) {
        videoPollControllerRef.current.abort();
        videoPollControllerRef.current = null;
      }
    };
  }, []);

  const mergedCloudImageRecords = useMemo(() => {
    const map = new Map<string, FirestoreGeneratedImageRecord>();
    for (const rec of cloudImageRecords) {
      if (!rec?.id || deletedImageBatchIdsRef.current.has(rec.id)) continue;
      map.set(rec.id, rec);
    }
    for (const sqlRec of sqlImageRecords) {
      if (!sqlRec?.id || deletedImageBatchIdsRef.current.has(sqlRec.id)) continue;
      const existing = map.get(sqlRec.id);
      if (!existing) {
        map.set(sqlRec.id, sqlRec);
      } else {
        // Prefer freshly signed Cloud SQL URLs so cross-device images always load after restarts
        map.set(sqlRec.id, {
          ...existing,
          ...sqlRec,
          imageUrls:
            sqlRec.imageUrls && sqlRec.imageUrls.length > 0
              ? sqlRec.imageUrls
              : existing.imageUrls,
          createdAt: sqlRec.createdAt ?? existing.createdAt,
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt)
    );
  }, [cloudImageRecords, sqlImageRecords]);

  const handleDeleteGeneratedImageBatch = useCallback(
    async (batchId: string) => {
      if (!batchId || !user.uid) return;
      deletedImageBatchIdsRef.current.add(batchId);
      setCloudImageRecords((prev) => prev.filter((item) => item.id !== batchId));
      setSqlImageRecords((prev) => prev.filter((item) => item.id !== batchId));

      void deleteAiImageBatch(user.uid, batchId);
      void deleteGeneratedImageReference(user.uid, batchId);

      try {
        let token = await getWarmIdToken(false);
        let res = await fetch(`/api/ai-images/${encodeURIComponent(batchId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401) {
          token = await getWarmIdToken(true);
          res = await fetch(`/api/ai-images/${encodeURIComponent(batchId)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          });
        }
      } catch {
        // Offline or transient network error; local & Firestore deletion already applied
      }
    },
    [user.uid]
  );

  // Lazy-load Firestore generated-images listener when Gallery or Library is opened
  useEffect(() => {
    if (!imagesGalleryOpen && !libraryOpen) return;
    const unsub = subscribeUserGeneratedImages(
      user.uid,
      (records) => {
        setCloudImageRecords(
          records.filter((r) => !deletedImageBatchIdsRef.current.has(r.id))
        );
      },
      () => {
        // Non-blocking fallback
      }
    );
    return () => unsub();
  }, [user.uid, imagesGalleryOpen, libraryOpen, syncRetryNonce]);

  // Load persistent Cloud SQL image history across devices on login and gallery open
  useEffect(() => {
    if (!user.uid || !isOnline) return;
    let cancelled = false;
    const loadHistory = async () => {
      try {
        let token = await getWarmIdToken(false);
        let res = await fetch('/api/ai-images/history', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401) {
          token = await getWarmIdToken(true);
          res = await fetch('/api/ai-images/history', {
            headers: { Authorization: `Bearer ${token}` },
          });
        }
        if (!res.ok) return;
        const payload = (await res.json()) as {
          jobs?: Array<{
            batchId?: string;
            conversationId?: string | null;
            prompt?: string;
            style?: string;
            aspectRatio?: string;
            resolution?: string;
            provider?: string | null;
            modelUsed?: string | null;
            hasReferenceImage?: boolean;
            status?: string;
            imageUrls?: string[];
            createdAt?: number;
          }>;
        };
        if (cancelled || !Array.isArray(payload.jobs)) return;
        const normalized: FirestoreGeneratedImageRecord[] = [];
        for (const job of payload.jobs) {
          if (
            !job?.batchId ||
            job.status !== 'completed' ||
            deletedImageBatchIdsRef.current.has(job.batchId) ||
            !Array.isArray(job.imageUrls) ||
            job.imageUrls.length === 0
          ) {
            continue;
          }
          normalized.push({
            id: job.batchId,
            userId: user.uid,
            conversationId: job.conversationId ?? undefined,
            prompt: job.prompt || 'Imagem gerada no LUC AI',
            style: job.style || 'photorealistic',
            aspectRatio:
              job.aspectRatio === '9:16' || job.aspectRatio === '16:9'
                ? job.aspectRatio
                : '1:1',
            resolution:
              job.resolution === '1K' ||
              job.resolution === '2K' ||
              job.resolution === '4K' ||
              job.resolution === 'standard'
                ? job.resolution
                : undefined,
            provider: job.provider ?? undefined,
            modelUsed: job.modelUsed || 'gemini-3.1-flash-lite-image',
            hasReferenceImage: Boolean(job.hasReferenceImage),
            imageUrls: job.imageUrls,
            createdAt: makeTimestampFromMillis(Number(job.createdAt) || Date.now()),
          });
        }
        if (!cancelled) {
          setSqlImageRecords(normalized);
        }
      } catch {
        // Non-blocking fallback to Firestore/IndexedDB
      }
    };
    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [user.uid, isOnline, imagesGalleryOpen, libraryOpen, syncRetryNonce]);

  // Paginated Firestore conversation subscription (25 per page + cached + PostgreSQL fallback)
  useEffect(() => {
    let cancelled = false;
    let sqlAttempted = false;
    const unsub = subscribeConversations(
      user.uid,
      convPageLimit,
      (result) => {
        if (cancelled) return;
        setConversations(result.conversations);
        setHasMoreConversations(result.hasMore);
        setLoadingMoreConversations(false);
        setConversationsLoaded(true);
        if (!result.fromCache || result.conversations.length > 0) {
          setConversationsServerSynced(true);
        }
        setChatError((prev) =>
          prev && prev.startsWith('Não foi possível carregar o histórico de conversas')
            ? null
            : prev
        );
        if (!result.fromCache && result.conversations.length === 0 && !sqlAttempted) {
          sqlAttempted = true;
          void fetchSqlConversationsFallback(user.uid).then((sqlConvs) => {
            if (!cancelled && sqlConvs.length > 0) {
              setCachedConversations(user.uid, sqlConvs);
              setConversations(sqlConvs.slice(0, convPageLimit));
              setHasMoreConversations(sqlConvs.length > convPageLimit);
              setConversationsServerSynced(true);
            }
          });
        }
      },
      (err) => {
        if (cancelled) return;
        setLoadingMoreConversations(false);
        setConversationsLoaded(true);
        setConversationsServerSynced(true);
        void fetchSqlConversationsFallback(user.uid).then((sqlConvs) => {
          if (!cancelled && sqlConvs.length > 0) {
            setCachedConversations(user.uid, sqlConvs);
            setConversations(sqlConvs.slice(0, convPageLimit));
            setHasMoreConversations(sqlConvs.length > convPageLimit);
          } else if (!cancelled) {
            setChatError(
              `Não foi possível carregar o histórico de conversas (${err.message}).`
            );
          }
        });
      }
    );
    return () => {
      cancelled = true;
      unsub();
    };
  }, [user.uid, convPageLimit, syncRetryNonce]);

  // On initial mount / refresh, ensure stale cached active-conversation pointer is cleared and composer is focused
  useEffect(() => {
    setCachedLastActiveConversationId(user.uid, null);
    if (!installModalOpen && !settingsOpen && !signOutModalOpen) {
      const timer = window.setTimeout(() => {
        if (textareaRef.current && !textareaRef.current.disabled) {
          textareaRef.current.focus();
        }
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [user.uid]);

  // Subscribe to the latest messages of the active conversation (closed automatically on switch)
  useEffect(() => {
    if (!activeConversationId) {
      setOlderMessages([]);
      setLatestMessages([]);
      setHasMoreOlderMessages(false);
      setOldestCursor(null);
      setMessagesLoading(false);
      return;
    }

    let cancelled = false;
    setOlderMessages([]);
    setLatestMessages([]);
    setHasMoreOlderMessages(false);
    setOldestCursor(null);

    if (skipLoadingForIdRef.current === activeConversationId) {
      skipLoadingForIdRef.current = null;
      setMessagesLoading(false);
    } else {
      setMessagesLoading(true);
    }

    let sqlMsgsAttempted = false;
    const unsub = subscribeLatestMessages(
      user.uid,
      activeConversationId,
      (result) => {
        if (cancelled) return;
        setLatestMessages(result.messages);
        if (result.messages.length > 0) {
          const syncedIds = new Set(result.messages.map((m) => m.id));
          setOptimisticMessages((prev) =>
            prev.filter((m) => m.conversationId !== activeConversationId || !syncedIds.has(m.id))
          );
        } else if (!result.fromCache && !sqlMsgsAttempted) {
          sqlMsgsAttempted = true;
          void fetchSqlMessagesFallback(user.uid, activeConversationId).then((sqlMsgs) => {
            if (!cancelled && sqlMsgs.length > 0) {
              setCachedMessages(user.uid, activeConversationId, sqlMsgs);
              setLatestMessages(sqlMsgs);
            }
          });
        }
        setHasMoreOlderMessages(result.hasMoreOlder);
        setOldestCursor((prev) => (result.fromCache ? prev : result.oldestCursor));
        setMessagesLoading(false);
        setChatError((prev) =>
          prev && prev.startsWith('Erro ao carregar mensagens da conversa') ? null : prev
        );
      },
      (err) => {
        if (cancelled) return;
        setMessagesLoading(false);
        void fetchSqlMessagesFallback(user.uid, activeConversationId).then((sqlMsgs) => {
          if (!cancelled && sqlMsgs.length > 0) {
            setCachedMessages(user.uid, activeConversationId, sqlMsgs);
            setLatestMessages(sqlMsgs);
          } else if (!cancelled) {
            setChatError(`Erro ao carregar mensagens da conversa (${err.message}).`);
          }
        });
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [user.uid, activeConversationId, syncRetryNonce]);

  // Sync category when switching conversation
  useEffect(() => {
    if (!activeConversationId) return;
    const active = conversations.find((c) => c.id === activeConversationId);
    if (active && active.categoryId !== activeCategoryId) {
      setActiveCategoryId(active.categoryId);
    }
  }, [activeConversationId, conversations]);

  useEffect(() => {
    try {
      localStorage.setItem(
        `luc_ai_completed_topics_${user.uid}`,
        JSON.stringify(completedTopicIds.slice(-200))
      );
    } catch {
      // Ignore
    }
  }, [completedTopicIds, user.uid]);

  const handleScrollContainerScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 180;
  }, []);

  useEffect(() => {
    if (studyGuideCategory) return;
    if (pendingUserMessage) {
      isNearBottomRef.current = true;
    }
    if (!isNearBottomRef.current) return;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = scrollContainerRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      } else {
        messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
      }
    });
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [messages.length, streamingContent, pendingUserMessage, studyGuideCategory, isGenerating]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [inputText, attachments.length]);

  const handleLoadOlderMessages = async () => {
    if (!activeConversationId || loadingOlderMessages || !hasMoreOlderMessages) return;
    setLoadingOlderMessages(true);
    const scroller = scrollContainerRef.current;
    const prevScrollHeight = scroller?.scrollHeight ?? 0;

    try {
      const currentIds = new Set(messages.map((m) => m.id));
      const res = await loadOlderMessages({
        uid: user.uid,
        conversationId: activeConversationId,
        oldestCursor,
        currentlyLoadedIds: currentIds,
        currentlyLoadedCount: messages.length,
      });

      if (res.olderMessages.length > 0) {
        setOlderMessages((prev) => [...res.olderMessages, ...prev]);
        window.requestAnimationFrame(() => {
          if (scroller) {
            const diff = scroller.scrollHeight - prevScrollHeight;
            scroller.scrollTop += diff;
          }
        });
      }
      setHasMoreOlderMessages(res.hasMoreOlder);
      setOldestCursor(res.nextCursor);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Não foi possível carregar mensagens anteriores.'
      );
    } finally {
      setLoadingOlderMessages(false);
    }
  };

  const handleStopSpeaking = useCallback(() => {
    ttsAudio.stop();
    setIsAudioPlaying(false);
    setSpeakingMessageId(null);
  }, []);

  const handleSpeakText = async (text: string, messageId?: string) => {
    if (!text.trim()) return;
    try {
      const idToken = await user.getIdToken();
      await ttsAudio.speak(
        text,
        idToken,
        preferredLanguage,
        {
          onStart: () => {
            setIsAudioPlaying(true);
            setSpeakingMessageId(messageId ?? null);
          },
          onEnd: () => {
            setIsAudioPlaying(false);
            setSpeakingMessageId(null);
          },
          onError: (msg) => {
            setIsAudioPlaying(false);
            setSpeakingMessageId(null);
            setChatError(msg);
          },
        },
        {
          voiceName: settingsRef.current.voice.voiceName,
          speechRate: settingsRef.current.voice.speechRate,
        }
      );
    } catch {
      setIsAudioPlaying(false);
      setSpeakingMessageId(null);
    }
  };

  const abortActiveStream = useCallback(() => {
    partialStreamRef.current = null;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    // Keep background video polling alive when switching conversations
    inFlightRef.current = false;
    setIsGenerating(false);
    setGeneratingAiImages(false);
    setGeneratingVisual(false);
    setIllustratingMessageId(null);
    setStreamingContent('');
    setPendingUserMessage(null);
    setPendingUserMessageId(null);
  }, []);

  const handleCancelAiVideo = useCallback(async () => {
    const activeJobId = activeVideoJobIdRef.current;
    activeVideoJobIdRef.current = null;
    activeVideoConvIdRef.current = null;
    if (videoPollControllerRef.current) {
      videoPollControllerRef.current.abort();
      videoPollControllerRef.current = null;
    }
    setGeneratingAiVideo(false);
    setAiVideoJobStatus('cancelled');
    setAiVideoStage('Cancelado');
    setAiVideoCanCancel(false);

    if (activeJobId) {
      try {
        const token = await getWarmIdToken();
        await fetch(`/api/ai-videos/${encodeURIComponent(activeJobId)}/cancel`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ preferredLanguage }),
        });
      } catch {
        // Ignore network errors on cancel
      }
    }
  }, [preferredLanguage]);

  const handleStopGeneration = () => {
    const partial = partialStreamRef.current;
    const activeJobId = activeVideoJobIdRef.current;
    userAbortedRef.current = true;
    partialStreamRef.current = null;
    requestEpochRef.current += 1;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    if (activeJobId) {
      void handleCancelAiVideo();
    }

    inFlightRef.current = false;
    setIsGenerating(false);
    setGeneratingAiImages(false);
    setGeneratingAiVideo(false);
    setGeneratingVisual(false);
    setIllustratingMessageId(null);
    setStreamingContent('');
    setPendingUserMessage(null);
    setPendingUserMessageId(null);

    if (partial && partial.text.trim().length > 0) {
      void saveMessageToConversation({
        uid: user.uid,
        conversationId: partial.conversationId,
        conversationExists: true,
        categoryId: partial.categoryId,
        role: 'model',
        content: `${partial.text.trim()}\n\n*(Resposta interrompida)*`,
        currentMessageCount: partial.messageCount,
        saveToCloud: settingsRef.current.privacy.saveCloudHistory,
      }).catch(() => {});
    }
  };

  shortcutContextRef.current = {
    voicePanelOpen,
    settingsOpen,
    signOutModalOpen,
    sidebarOpen,
    isGenerating,
    isAudioPlaying,
    studyGuideCategory,
    hasAttachments: attachments.length > 0,
    imageMode,
    videoMode,
    hasError: Boolean(chatError),
    messagesCount: messages.length,
    activeCategoryId,
    stopGeneration: handleStopGeneration,
    stopSpeaking: handleStopSpeaking,
  };

  const uploadChatImageInBackground = useCallback(
    async (att: ComposerAttachment): Promise<{ id: string; url: string } | null> => {
      if (att.kind !== 'image' || !att.base64Data) return null;
      await saveLocalChatImage({
        id: att.id,
        uid: user.uid,
        name: att.name,
        mimeType: att.mimeType,
        base64Data: att.base64Data,
        width: att.width,
        height: att.height,
        createdAt: Date.now(),
      });

      if (!isOnline) return null;

      try {
        const idToken = await getWarmIdToken();
        const convId = activeConversationIdRef.current || draftConversationId;
        const resp = await fetch('/api/chat/upload-image', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            mimeType: att.mimeType,
            base64Data: att.base64Data,
            name: att.name,
            conversationId: convId,
          }),
        });
        if (!resp.ok) return null;
        const data = (await resp.json()) as { ok?: boolean; id?: string; url?: string };
        if (data?.id && data?.url) {
          await saveLocalChatImage({
            id: data.id,
            uid: user.uid,
            name: att.name,
            mimeType: att.mimeType,
            base64Data: att.base64Data,
            width: att.width,
            height: att.height,
            serverUrl: data.url,
            createdAt: Date.now(),
          });
          setAttachments((prev) =>
            prev.map((item) =>
              item.id === att.id
                ? { ...item, serverImageId: data.id, serverUrl: data.url }
                : item
            )
          );
          return { id: data.id, url: data.url };
        }
      } catch {
        // Offline / transient fallback still keeps IndexedDB copy + inlineData
      }
      return null;
    },
    [draftConversationId, getWarmIdToken, isOnline, user.uid]
  );

  const handleFilesSelected = async (
    fileList: FileList | File[] | null,
    mode: 'file' | 'image'
  ) => {
    if (!fileList || fileList.length === 0) return;
    setChatError(null);
    const remainingSlots = Math.max(0, 4 - attachments.length);
    if (remainingSlots === 0) {
      setChatError('Podes anexar até 4 ficheiros ou imagens por mensagem.');
      return;
    }

    const picked = Array.from(fileList).slice(0, remainingSlots);
    const prepared: ComposerAttachment[] = [];
    for (const file of picked) {
      try {
        const isImgFile =
          mode === 'image' ||
          file.type.startsWith('image/') ||
          /\.(jpg|jpeg|png|webp|gif)$/i.test(file.name);
        const item = isImgFile
          ? await prepareImageAttachment(file)
          : await prepareFileAttachment(file);
        if (item.kind === 'image' && item.base64Data) {
          item.uploadPromise = uploadChatImageInBackground(item);
        }
        prepared.push(item);
      } catch (err) {
        setChatError(
          err instanceof Error
            ? err.message
            : `Não foi possível anexar "${file.name}".`
        );
      }
    }

    if (prepared.length > 0) {
      setAttachments((prev) => [...prev, ...prepared].slice(0, 4));
      setTimeout(() => textareaRef.current?.focus(), 40);
    }
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSelectConversation = useCallback(
    (id: string) => {
      if (id === activeConversationIdRef.current && !studyGuideCategoryRef.current) return;
      userInteractedConvRef.current = true;
      requestEpochRef.current += 1;
      abortActiveStream();
      handleStopSpeaking();
      setStudyGuideCategory(null);
      setActiveStudySession(null);
      setChatError(null);
      setLastFailedRequest(null);
      setAttachments([]);
      setAiRefImage(null);
      setAiRightsConfirmed(false);
      setAiVideoRefImage(null);
      setAiVideoRightsConfirmed(false);
      if (id !== activeConversationIdRef.current) {
        setOlderMessages([]);
        setLatestMessages([]);
        setOptimisticMessages([]);
        setHasMoreOlderMessages(false);
        setOldestCursor(null);
        activeConversationIdRef.current = id;
        setActiveConversationId(id);
        const found = conversationsRef.current.find((c) => c.id === id);
        setActiveCategoryId(found?.categoryId ?? 'general');
      }
    },
    [abortActiveStream, handleStopSpeaking]
  );

  // Strict New Conversation isolation: opens clean blank conversation immediately with 0 Firestore writes until first prompt
  const handleNewConversation = useCallback(() => {
    userInteractedConvRef.current = true;
    requestEpochRef.current += 1;
    abortActiveStream();
    handleStopSpeaking();
    setStudyGuideCategory(null);
    setActiveStudySession(null);
    setChatError(null);
    setLastFailedRequest(null);
    setAttachments([]);
    setImageMode(false);
    setVideoMode(false);
    setAiRefImage(null);
    setAiRightsConfirmed(false);
    setAiVideoRefImage(null);
    setAiVideoRightsConfirmed(false);
    setOlderMessages([]);
    setLatestMessages([]);
    setOptimisticMessages([]);
    setHasMoreOlderMessages(false);
    setOldestCursor(null);

    const newDraftId = createNewConversationId();
    activeConversationIdRef.current = null;
    setActiveConversationId(null);
    setDraftConversationId(newDraftId);
    setActiveCategoryId('general');
    isNearBottomRef.current = true;

    setTimeout(() => textareaRef.current?.focus(), 50);
  }, [abortActiveStream, handleStopSpeaking]);

  const handleSelectFeatureCategory = useCallback(
    (categoryId: Exclude<CategoryId, 'general'>) => {
      requestEpochRef.current += 1;
      abortActiveStream();
      handleStopSpeaking();
      setChatError(null);
      setLastFailedRequest(null);
      setActiveCategoryId(categoryId);
      setStudyCustomFocus('');
      setStudyGuideCategory(categoryId);
    },
    [abortActiveStream, handleStopSpeaking]
  );

  const handleActivateImageCreation = useCallback(() => {
    setStudyGuideCategory(null);
    setVideoMode(false);
    setImageMode(true);
    setToolsMenuOpen(false);
    setTimeout(() => textareaRef.current?.focus(), 60);
  }, []);

  const handleActivateVideoCreation = useCallback(() => {
    setStudyGuideCategory(null);
    setImageMode(false);
    setVideoMode(true);
    setToolsMenuOpen(false);
    setTimeout(() => textareaRef.current?.focus(), 60);
  }, []);

  const handleStartTranslationFocus = useCallback(() => {
    setStudyGuideCategory(null);
    setImageMode(false);
    setVideoMode(false);
    setToolsMenuOpen(false);
    setActiveCategoryId('writing');
    setInputText((prev) =>
      prev.trim()
        ? prev
        : 'Traduz o seguinte texto para Português (ou indica o idioma): '
    );
    setTimeout(() => textareaRef.current?.focus(), 60);
  }, []);

  const markTopicCompleted = (subtopicId: string) => {
    setCompletedTopicIds((prev) =>
      prev.includes(subtopicId) ? prev : [...prev, subtopicId]
    );
  };

  const handlePickAiReferenceFile = async (file: File) => {
    setChatError(null);
    try {
      const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
      const prepared = await prepareImageAttachment(file);
      if (!prepared.base64Data || !prepared.previewUrl) {
        throw new Error('Não foi possível processar a imagem de referência.');
      }
      if (!allowedMimes.has(prepared.mimeType)) {
        throw new Error('Usa uma fotografia em formato JPG, PNG ou WebP.');
      }
      setAiRefImage({
        name: prepared.name,
        mimeType: prepared.mimeType,
        base64Data: prepared.base64Data,
        previewUrl: prepared.previewUrl,
      });
      setAiRightsConfirmed(false);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Formato de imagem de referência inválido.'
      );
    }
  };

  const handlePickAiVideoReferenceFile = async (file: File) => {
    setChatError(null);
    try {
      const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
      const prepared = await prepareImageAttachment(file);
      if (!prepared.base64Data || !prepared.previewUrl) {
        throw new Error('Não foi possível processar a imagem inicial para o vídeo.');
      }
      if (!allowedMimes.has(prepared.mimeType)) {
        throw new Error('Usa uma fotografia em formato JPG, PNG ou WebP.');
      }
      setAiVideoRefImage({
        name: prepared.name,
        mimeType: prepared.mimeType,
        base64Data: prepared.base64Data,
        previewUrl: prepared.previewUrl,
      });
      setAiVideoRightsConfirmed(false);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Formato de imagem inicial inválido.'
      );
    }
  };

  const handleUseGeneratedImageAsReference = async (
    item: GeneratedAiImageItem,
    originalPrompt: string
  ) => {
    setChatError(null);
    let base64Data = item.base64Data;
    if (!base64Data && item.url) {
      try {
        const blob = await resolveImageBlob(item, () => getWarmIdToken());
        if (blob) {
          base64Data = await readBlobAsBase64(blob);
        }
      } catch {
        // Handled below
      }
    }
    if (!base64Data) {
      setChatError(
        'Não foi possível carregar os dados desta imagem para edição. Gera uma nova imagem ou carrega do dispositivo.'
      );
      return;
    }

    setStudyGuideCategory(null);
    setVideoMode(false);
    setAiRefImage({
      name: `luc-ai-${item.id.slice(0, 8)}.png`,
      mimeType: item.mimeType,
      base64Data,
      previewUrl: `data:${item.mimeType};base64,${base64Data}`,
    });
    setAiRightsConfirmed(true);
    setImageMode(true);
    if (!inputText.trim()) {
      setInputText(`Transforma mantendo os detalhes reais: ${originalPrompt.slice(0, 140)}`);
    }
    setTimeout(() => textareaRef.current?.focus(), 60);
  };

  const handleEnhanceImagePrompt = async () => {
    const basePrompt = inputText.trim();
    if (basePrompt.length < 3 || enhancingPrompt || isGenerating) return;
    setChatError(null);
    setEnhancingPrompt(true);
    try {
      const idToken = await getWarmIdToken();
      const response = await fetch('/api/ai-images/enhance-prompt', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          prompt: basePrompt,
          style: aiImageStyle,
          aspectRatio: aiImageAspect,
          preferredLanguage,
        }),
      });
      const payload = (await response.json()) as {
        enhancedDetails?: string;
        error?: string;
      };
      if (!response.ok || !payload.enhancedDetails) {
        throw new Error(payload.error || 'Não foi possível melhorar os detalhes agora.');
      }
      setPromptDetails(payload.enhancedDetails);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Erro ao melhorar os detalhes do prompt.'
      );
    } finally {
      setEnhancingPrompt(false);
    }
  };

  const handleGenerateAiImage = async (
    overridePrompt?: string,
    overrideConfig?: {
      promptDetails?: string;
      style?: AiImageStyleId;
      aspectRatio?: AiImageAspectRatio;
      resolution?: AiImageResolution;
      provider?: string;
      count?: AiImageCount;
      skipUserSave?: boolean;
      targetConvId?: string;
      highQuality?: boolean;
    }
  ) => {
    const promptText = (overridePrompt ?? inputText).trim();
    if (!promptText || promptText.length < 3 || isGenerating || inFlightRef.current) {
      if (promptText.length > 0 && promptText.length < 3) {
        setChatError('Escreve uma descrição com pelo menos 3 caracteres para gerar a imagem.');
      }
      return;
    }

    const activeRef = overridePrompt && !overrideConfig?.targetConvId ? null : aiRefImage;
    if (activeRef && !aiRightsConfirmed) {
      setChatError(
        'Por favor confirma a caixa de direitos e permissão antes de transformar a fotografia de referência.'
      );
      return;
    }

    if (!health.checking && health.ok && !health.imageGenerationConfigured) {
      setChatError(
        'O serviço de geração de imagens não está configurado no servidor. Verifica GEMINI_API_KEY, OPENAI_API_KEY ou STABILITY_API_KEY em Settings > Secrets.'
      );
      return;
    }

    if (studyGuideCategory) {
      setStudyGuideCategory(null);
    }

    const styleToUse = overrideConfig?.style ?? aiImageStyle;
    const aspectToUse = overrideConfig?.aspectRatio ?? aiImageAspect;
    const resolutionToUse = overrideConfig?.resolution ?? aiImageResolution;
    const providerToUse = overrideConfig?.provider ?? aiImageProvider;
    const countToUse = overrideConfig?.count ?? aiImageCount;
    const highQualityToUse =
      overrideConfig?.highQuality ?? (aiImageHighQuality || resolutionToUse !== 'standard');
    const detailsToUse = (
      overrideConfig?.promptDetails ?? (overridePrompt ? '' : promptDetails)
    )
      .trim()
      .slice(0, 500);
    const skipUserSave = Boolean(overrideConfig?.skipUserSave);
    const boundedPrompt = promptText.slice(0, 1000);

    if (imageSubmitLockRef.current) return;
    imageSubmitLockRef.current = true;
    const epoch = ++requestEpochRef.current;
    inFlightRef.current = true;
    userAbortedRef.current = false;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(new Error('timeout')), 90_000);

    const refImageId = activeRef
      ? `ref_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      : null;
    if (activeRef && refImageId) {
      void saveLocalChatImage({
        id: refImageId,
        uid: user.uid,
        name: activeRef.name,
        mimeType: activeRef.mimeType,
        base64Data: activeRef.base64Data,
        createdAt: Date.now(),
      });
    }
    const refImageBlock =
      activeRef && refImageId
        ? serializeUserImagesBlock([
            {
              id: refImageId,
              mimeType: activeRef.mimeType,
              name: activeRef.name,
            },
          ])
        : '';
    const userDisplayContent = [refImageBlock, boundedPrompt].filter(Boolean).join('\n\n');

    setChatError(null);
    setLastFailedRequest(null);
    setIsGenerating(true);
    setGeneratingAiImages(true);
    setGeneratingAiVideo(false);
    setGeneratingVisual(false);
    setStreamingContent('');
    setPendingUserMessage(skipUserSave ? null : userDisplayContent);
    setPendingUserMessageId(null);

    const targetConversationId =
      overrideConfig?.targetConvId || activeConversationId || draftConversationId;
    const existsInFirestore = Boolean(
      targetConversationId && conversations.some((c) => c.id === targetConversationId)
    );
    const currentConv = conversations.find((c) => c.id === targetConversationId);
    const currentCount = existsInFirestore
      ? (currentConv?.messageCount ?? messages.length)
      : 0;
    const shouldSetTitle =
      !existsInFirestore ||
      currentConv?.title === 'Nova conversa' ||
      currentConv?.title === getCategoryMeta(activeCategoryId).title;
    const nextTitle = shouldSetTitle
      ? buildConversationTitleFromPrompt(boundedPrompt)
      : undefined;

    userInteractedConvRef.current = true;
    const userMsgId = skipUserSave ? null : createNewMessageId();
    const modelMsgId = createNewMessageId();
    setPendingUserMessageId(userMsgId);

    try {
      const userSavePromise = skipUserSave
        ? Promise.resolve(null)
        : saveMessageToConversation({
            uid: user.uid,
            conversationId: targetConversationId,
            conversationExists: existsInFirestore,
            isBrandNewConversation: !existsInFirestore,
            categoryId: activeCategoryId,
            role: 'user',
            content: userDisplayContent.slice(0, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX),
            currentMessageCount: currentCount,
            titleIfNewOrFirst: nextTitle,
            saveToCloud: settingsRef.current.privacy.saveCloudHistory,
            messageId: userMsgId ?? undefined,
          }).then((savedUserId) => {
            if (requestEpochRef.current === epoch) {
              setPendingUserMessageId(savedUserId);
            }
            return savedUserId;
          });

      if (!skipUserSave && activeConversationId !== targetConversationId) {
        skipLoadingForIdRef.current = targetConversationId;
        activeConversationIdRef.current = targetConversationId;
        setActiveConversationId(targetConversationId);
        setDraftConversationId(createNewConversationId());
      }

      const imgSig = `${targetConversationId}|${boundedPrompt}|${detailsToUse}|${styleToUse}|${aspectToUse}|${resolutionToUse}|${providerToUse}|${countToUse}|${Boolean(activeRef)}`;
      const imageIdempotencyKey =
        activeImageIdempRef.current?.signature === imgSig
          ? activeImageIdempRef.current.key
          : typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `img_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      activeImageIdempRef.current = { signature: imgSig, key: imageIdempotencyKey };

      const performImageFetch = async (forceRefresh: boolean) => {
        const idToken = await getWarmIdToken(forceRefresh);
        return fetch('/api/ai-images', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            prompt: boundedPrompt,
            promptDetails: detailsToUse || undefined,
            conversationId: targetConversationId,
            idempotencyKey: imageIdempotencyKey,
            style: styleToUse,
            aspectRatio: aspectToUse,
            resolution: resolutionToUse,
            provider: providerToUse,
            count: countToUse,
            highQuality: highQualityToUse,
            preferredLanguage,
            rightsConfirmed: activeRef ? aiRightsConfirmed : undefined,
            referenceImage: activeRef
              ? { mimeType: activeRef.mimeType, base64Data: activeRef.base64Data }
              : undefined,
          }),
        });
      };

      let response = await performImageFetch(false);
      if (response.status === 401) {
        idTokenRef.current = null;
        response = await performImageFetch(true);
      }

      const payload = (await response.json()) as {
        batchId?: string;
        prompt?: string;
        promptDetails?: string;
        style?: AiImageStyleId;
        aspectRatio?: AiImageAspectRatio;
        resolution?: AiImageResolution;
        requestedCount?: AiImageCount;
        provider?: string;
        modelUsed?: string;
        hasReferenceImage?: boolean;
        partialFailureCount?: number;
        imageUrls?: string[];
        images?: GeneratedAiImageItem[];
        usage?: AiImageUsageQuota;
        error?: string;
        errorCode?: string;
      };

      if (payload.usage) {
        setAiImageUsage(payload.usage);
      }

      if (!response.ok || !payload.batchId || !Array.isArray(payload.images) || payload.images.length === 0) {
        throw new Error(
          payload.error || 'Não foi possível gerar a imagem neste momento. Tenta novamente em instantes.'
        );
      }

      if (requestEpochRef.current !== epoch) return;

      const createdAt = Date.now();
      const imageUrls =
        Array.isArray(payload.imageUrls) && payload.imageUrls.length > 0
          ? payload.imageUrls
          : payload.images.map((img) => img.url).filter((u): u is string => Boolean(u));

      const batch: GeneratedAiImageBatch = {
        batchId: payload.batchId,
        userId: user.uid,
        conversationId: targetConversationId,
        prompt: payload.prompt || boundedPrompt,
        promptDetails: payload.promptDetails || detailsToUse || undefined,
        style: payload.style || styleToUse,
        aspectRatio: payload.aspectRatio || aspectToUse,
        resolution: payload.resolution || resolutionToUse,
        requestedCount: countToUse,
        provider: payload.provider || providerToUse,
        modelUsed: payload.modelUsed || 'gemini-3.1-flash-lite-image',
        hasReferenceImage: Boolean(payload.hasReferenceImage),
        createdAt,
        images: payload.images,
      };

      await saveAiImageBatch(batch);

      const meta: AiImageMessageMeta = {
        batchId: batch.batchId,
        prompt: batch.prompt,
        style: batch.style,
        aspectRatio: batch.aspectRatio,
        resolution: batch.resolution,
        count: (batch.images.length === 2 || batch.images.length === 4 ? batch.images.length : 1) as AiImageCount,
        provider: batch.provider,
        modelUsed: batch.modelUsed,
        hasReferenceImage: batch.hasReferenceImage,
        imageUrls,
        createdAt: batch.createdAt,
      };

      const formattedMessage = serializeAiImageMessage(meta, batch.images.length);
      const latestExistingMs = messagesRef.current.reduce(
        (max, m) => Math.max(max, getTimestampMillis(m.createdAt, extractEmbeddedTimestampMsFromId(m.id))),
        0
      );
      const safeTurnBaseMs = Math.max(Date.now(), latestExistingMs + 1);
      const optimisticItems: ChatMessage[] = [];
      if (!skipUserSave && userMsgId) {
        optimisticItems.push({
          id: userMsgId,
          conversationId: targetConversationId,
          userId: user.uid,
          role: 'user',
          content: userDisplayContent.slice(0, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX),
          createdAt: makeTimestampFromMillis(safeTurnBaseMs),
        });
      }
      optimisticItems.push({
        id: modelMsgId,
        conversationId: targetConversationId,
        userId: user.uid,
        role: 'model',
        content: formattedMessage,
        createdAt: makeTimestampFromMillis(safeTurnBaseMs + 1),
      });

      setOptimisticMessages((prev) => [...prev, ...optimisticItems]);
      setPendingUserMessage(null);
      setPendingUserMessageId(null);

      if (!overridePrompt) {
        setInputText('');
        setPromptDetails('');
        setAiRefImage(null);
        setAiRightsConfirmed(false);
      }

      if (payload.partialFailureCount && payload.partialFailureCount > 0) {
        setChatError(
          `Foram geradas ${batch.images.length} de ${countToUse} imagens solicitadas.`
        );
      }

      setSqlImageRecords((prev) => {
        const nextRec: FirestoreGeneratedImageRecord = {
          id: batch.batchId,
          userId: user.uid,
          conversationId: targetConversationId,
          prompt: batch.prompt,
          style: batch.style,
          aspectRatio: batch.aspectRatio,
          resolution: batch.resolution,
          provider: batch.provider,
          modelUsed: batch.modelUsed,
          hasReferenceImage: batch.hasReferenceImage,
          imageUrls,
          createdAt: makeTimestampFromMillis(batch.createdAt),
        };
        return [nextRec, ...prev.filter((item) => item.id !== batch.batchId)];
      });

      if (settingsRef.current.privacy.saveCloudHistory) {
        void saveGeneratedImageReference(user.uid, {
          batchId: batch.batchId,
          conversationId: targetConversationId,
          prompt: batch.prompt,
          style: batch.style,
          aspectRatio: batch.aspectRatio,
          resolution: batch.resolution,
          provider: batch.provider,
          modelUsed: batch.modelUsed,
          hasReferenceImage: batch.hasReferenceImage,
          imageUrls,
        }).catch(() => {});
      }

      void userSavePromise
        .catch(() => null)
        .then(() =>
          saveMessageToConversation({
            uid: user.uid,
            conversationId: targetConversationId,
            conversationExists: true,
            categoryId: activeCategoryId,
            role: 'model',
            content: formattedMessage,
            currentMessageCount: skipUserSave ? currentCount : currentCount + 1,
            saveToCloud: settingsRef.current.privacy.saveCloudHistory,
            messageId: modelMsgId,
          })
        )
        .catch(() => {});
    } catch (err) {
      if (requestEpochRef.current !== epoch) return;
      if (err instanceof DOMException && err.name === 'AbortError' && userAbortedRef.current) {
        return;
      }
      setPendingUserMessage(null);
      setLastFailedRequest({
        kind: 'image',
        prompt: boundedPrompt,
        userMessageSaved: !skipUserSave,
        conversationId: targetConversationId,
        imageConfig: {
          promptDetails: detailsToUse,
          style: styleToUse,
          aspectRatio: aspectToUse,
          resolution: resolutionToUse,
          provider: providerToUse,
          count: countToUse,
          highQuality: highQualityToUse,
        },
      });
      setChatError(
        err instanceof DOMException && err.name === 'AbortError'
          ? 'A geração da imagem demorou mais do que o esperado. Tenta gerar 1 imagem ou ajustar o pedido.'
          : err instanceof Error
            ? err.message
            : 'Erro ao gerar imagem com IA. Tenta novamente em instantes.'
      );
    } finally {
      window.clearTimeout(timeoutId);
      activeImageIdempRef.current = null;
      imageSubmitLockRef.current = false;
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      inFlightRef.current = false;
      setIsGenerating(false);
      setGeneratingAiImages(false);
    }
  };

  const pollVideoJobUntilTerminal = useCallback(
    async (
      jobId: string,
      targetConversationId: string | null,
      options?: {
        initialStatus?: VideoJobStatus;
        initialStage?: string;
        initialProgress?: number | null;
        initialCanCancel?: boolean;
        userSavePromise?: Promise<string | null>;
        skipUserSave?: boolean;
        userMsgId?: string | null;
        userDisplayContent?: string;
        currentCount?: number;
        categoryId?: CategoryId;
      }
    ) => {
      if (videoPollControllerRef.current) {
        videoPollControllerRef.current.abort();
      }
      const pollController = new AbortController();
      videoPollControllerRef.current = pollController;
      activeVideoJobIdRef.current = jobId;
      activeVideoConvIdRef.current = targetConversationId;

      setGeneratingAiVideo(true);
      setAiVideoFailedJob(null);
      setAiVideoJobStatus(options?.initialStatus ?? 'queued');
      setAiVideoProgress(options?.initialProgress ?? null);
      setAiVideoStage(options?.initialStage || 'Na fila');
      setAiVideoCanCancel(options?.initialCanCancel ?? true);

      try {
        let finalJob: VideoJobInfo | null = null;
        const pollDeadline = Date.now() + 9 * 60 * 1000;
        let consecutivePollFailures = 0;
        const MAX_CONSECUTIVE_POLL_FAILURES = 8;

        const waitForNextPoll = (delayMs: number) =>
          new Promise<void>((resolve, reject) => {
            let done = false;
            const finish = (cb: () => void) => {
              if (done) return;
              done = true;
              window.clearTimeout(timer);
              window.removeEventListener('online', wakeEarly);
              document.removeEventListener('visibilitychange', wakeOnVisible);
              pollController.signal.removeEventListener('abort', onAbort);
              cb();
            };
            const timer = window.setTimeout(() => finish(resolve), delayMs);
            const wakeEarly = () => finish(resolve);
            const wakeOnVisible = () => {
              if (document.visibilityState === 'visible') finish(resolve);
            };
            const onAbort = () => finish(() => reject(new DOMException('Aborted', 'AbortError')));
            window.addEventListener('online', wakeEarly, { once: true });
            document.addEventListener('visibilitychange', wakeOnVisible);
            pollController.signal.addEventListener('abort', onAbort, { once: true });
          });

        while (true) {
          if (pollController.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          if (Date.now() > pollDeadline) {
            throw new Error(
              'A geração do vídeo excedeu o tempo máximo de espera. Podes tentar retomar ou repetir o pedido.'
            );
          }

          const delayMs =
            consecutivePollFailures === 0
              ? 2500
              : Math.min(15_000, 2000 * 2 ** Math.min(3, consecutivePollFailures - 1));
          await waitForNextPoll(delayMs);

          try {
            const freshToken = await getWarmIdToken();
            const statusRes = await fetch(`/api/ai-videos/${encodeURIComponent(jobId)}`, {
              signal: pollController.signal,
              headers: { Authorization: `Bearer ${freshToken}` },
            });
            const statusPayload = (await statusRes.json()) as VideoJobInfo & {
              stage?: string;
              usage?: AiVideoUsageQuota;
              error?: string;
              retryAfterSeconds?: number;
            };

            if (statusPayload.usage) {
              setAiVideoUsage(statusPayload.usage);
            }

            if (!statusRes.ok) {
              const isTransientHttp = [408, 429, 500, 502, 503, 504].includes(statusRes.status);
              if (isTransientHttp && consecutivePollFailures < MAX_CONSECUTIVE_POLL_FAILURES) {
                consecutivePollFailures += 1;
                setAiVideoStage('A aguardar reconexão com o servidor...');
                continue;
              }
              throw new Error(
                statusPayload.error || `Erro ao acompanhar o progresso do vídeo (HTTP ${statusRes.status}).`
              );
            }

            consecutivePollFailures = 0;
            const nextStatus = statusPayload.status;
            setAiVideoJobStatus(nextStatus);
            setAiVideoProgress(
              typeof statusPayload.progress === 'number' ? statusPayload.progress : null
            );
            setAiVideoStage(statusPayload.stageLabel || statusPayload.stage || '');
            setAiVideoCanCancel(Boolean(statusPayload.canCancel));

            if (nextStatus === 'completed') {
              finalJob = statusPayload;
              break;
            }
            if (nextStatus === 'failed') {
              const errMsg =
                statusPayload.error ||
                'O serviço real de geração de vídeo não conseguiu concluir este pedido.';
              setAiVideoFailedJob({
                jobId,
                message: errMsg,
                canRetry: Boolean(statusPayload.canRetry),
                conversationId: statusPayload.conversationId ?? targetConversationId,
              });
              throw new Error(errMsg);
            }
            if (nextStatus === 'cancelled') {
              throw new DOMException('Cancelled', 'AbortError');
            }
          } catch (pollErr) {
            if (pollController.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            if (
              pollErr instanceof TypeError &&
              consecutivePollFailures < MAX_CONSECUTIVE_POLL_FAILURES
            ) {
              consecutivePollFailures += 1;
              setAiVideoStage('A aguardar ligação de rede...');
              continue;
            }
            throw pollErr;
          }
        }

        if (!finalJob) return;

        setAiVideoJobStatus('saving');
        setAiVideoStage('A guardar');
        setAiVideoCanCancel(false);

        let videoBlob: Blob | null = null;
        for (let dlAttempt = 0; dlAttempt <= 1; dlAttempt += 1) {
          const contentToken = await getWarmIdToken();
          const contentRes = await fetch(`/api/ai-videos/${encodeURIComponent(jobId)}/content`, {
            signal: pollController.signal,
            headers: { Authorization: `Bearer ${contentToken}` },
          });
          if (contentRes.ok) {
            videoBlob = await contentRes.blob();
            break;
          }
          if (dlAttempt === 0 && [408, 429, 500, 502, 503, 504].includes(contentRes.status)) {
            await waitForNextPoll(1500);
            continue;
          }
          throw new Error(
            `O vídeo foi concluído no servidor, mas não foi possível descarregar o ficheiro MP4 (HTTP ${contentRes.status}).`
          );
        }
        if (!videoBlob) {
          throw new Error(
            'O vídeo foi concluído no servidor, mas não foi possível descarregar o ficheiro MP4.'
          );
        }
        if (!videoBlob || videoBlob.size === 0) {
          throw new Error('O ficheiro MP4 descarregado está vazio.');
        }

        const createdAt = finalJob.createdAt || Date.now();
        const record: GeneratedAiVideoRecord = {
          videoId: jobId,
          userId: user.uid,
          conversationId: targetConversationId ?? undefined,
          prompt: finalJob.prompt,
          aspectRatio: finalJob.aspectRatio,
          duration: finalJob.duration,
          resolution: finalJob.resolution,
          modelUsed: finalJob.modelUsed || 'gemini-omni-1.2-flash',
          mimeType: videoBlob.type || finalJob.mimeType || 'video/mp4',
          sizeBytes: videoBlob.size,
          hasReferenceImage: Boolean(finalJob.hasReferenceImage),
          storagePath: finalJob.storagePath ?? undefined,
          downloadUrl: finalJob.downloadUrl ?? undefined,
          createdAt,
          videoBlob,
        };

        await saveAiVideo(record);
        setAiVideoJobStatus('completed');
        setAiVideoStage('Concluído');
        setAiVideoProgress(100);

        if (targetConversationId && !completedVideoSavedSetRef.current.has(jobId)) {
          completedVideoSavedSetRef.current.add(jobId);
          const modelMsgId = createNewMessageId();
          const meta: AiVideoMessageMeta = {
            videoId: record.videoId,
            prompt: record.prompt,
            aspectRatio: record.aspectRatio,
            duration: record.duration,
            resolution: record.resolution,
            modelUsed: record.modelUsed,
            hasReferenceImage: record.hasReferenceImage,
            mimeType: record.mimeType,
            storagePath: record.storagePath,
            downloadUrl: record.downloadUrl,
            createdAt: record.createdAt,
          };
          const formattedMessage = serializeAiVideoMessage(meta);

          const stillOnSameConv = activeConversationIdRef.current === targetConversationId;
          if (stillOnSameConv) {
            const latestExistingMs = messagesRef.current.reduce(
              (max, m) =>
                Math.max(
                  max,
                  getTimestampMillis(m.createdAt, extractEmbeddedTimestampMsFromId(m.id))
                ),
              0
            );
            const safeTurnBaseMs = Math.max(Date.now(), latestExistingMs + 1);
            const optimisticItems: ChatMessage[] = [];
            if (
              !options?.skipUserSave &&
              options?.userMsgId &&
              options?.userDisplayContent
            ) {
              optimisticItems.push({
                id: options.userMsgId,
                conversationId: targetConversationId,
                userId: user.uid,
                role: 'user',
                content: options.userDisplayContent.slice(
                  0,
                  BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX
                ),
                createdAt: makeTimestampFromMillis(safeTurnBaseMs),
              });
            }
            optimisticItems.push({
              id: modelMsgId,
              conversationId: targetConversationId,
              userId: user.uid,
              role: 'model',
              content: formattedMessage,
              createdAt: makeTimestampFromMillis(safeTurnBaseMs + 1),
            });
            setOptimisticMessages((prev) => [...prev, ...optimisticItems]);
            setPendingUserMessage(null);
            setPendingUserMessageId(null);
          }

          await (options?.userSavePromise ?? Promise.resolve(null)).catch(() => null);
          await saveMessageToConversation({
            uid: user.uid,
            conversationId: targetConversationId,
            conversationExists: true,
            categoryId: options?.categoryId ?? activeCategoryId,
            role: 'model',
            content: formattedMessage,
            currentMessageCount: options?.skipUserSave
              ? (options.currentCount ?? 0)
              : (options?.currentCount ?? 0) + 1,
            saveToCloud: settingsRef.current.privacy.saveCloudHistory,
            messageId: modelMsgId,
          }).catch(() => {});
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Erro ao gerar vídeo com IA. Tenta novamente em instantes.';
        setAiVideoJobStatus('failed');
        setAiVideoStage('Falhou');
        setAiVideoCanCancel(false);
        setAiVideoFailedJob((prev) =>
          prev && prev.jobId === jobId
            ? prev
            : {
                jobId,
                message,
                canRetry: true,
                conversationId: targetConversationId,
              }
        );
        if (!targetConversationId || activeConversationIdRef.current === targetConversationId) {
          setPendingUserMessage(null);
          setChatError(message);
        }
      } finally {
        if (activeVideoJobIdRef.current === jobId) {
          activeVideoJobIdRef.current = null;
          activeVideoConvIdRef.current = null;
        }
        if (videoPollControllerRef.current === pollController) {
          videoPollControllerRef.current = null;
        }
        setGeneratingAiVideo(false);
      }
    },
    [activeCategoryId, getWarmIdToken, user.uid]
  );

  // Recover any active background video job on load / refresh
  useEffect(() => {
    let cancelled = false;
    const recover = async () => {
      try {
        const token = await getWarmIdToken();
        const res = await fetch('/api/ai-videos', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          jobs?: VideoJobInfo[];
          usage?: AiVideoUsageQuota;
        };
        if (cancelled) return;
        if (data.usage) setAiVideoUsage(data.usage);

        const activeJob = data.jobs?.find((j) =>
          ['waiting', 'queued', 'preparing', 'generating', 'processing', 'saving'].includes(
            j.status
          )
        );
        if (activeJob && !activeVideoJobIdRef.current) {
          void pollVideoJobUntilTerminal(
            activeJob.jobId,
            activeJob.conversationId ?? null,
            {
              initialStatus: activeJob.status,
              initialStage: activeJob.stageLabel,
              initialProgress: activeJob.progress ?? null,
              initialCanCancel: activeJob.canCancel,
              skipUserSave: true,
            }
          );
        }
      } catch {
        // Non-blocking background check
      }
    };
    void recover();
    return () => {
      cancelled = true;
    };
  }, [user.uid, getWarmIdToken, pollVideoJobUntilTerminal]);

  const handleRetryAiVideoJob = async (jobIdToRetry: string) => {
    if (!jobIdToRetry || generatingAiVideo || videoRetryLockRef.current) return;
    videoRetryLockRef.current = true;
    setChatError(null);
    setAiVideoFailedJob(null);
    try {
      const token = await getWarmIdToken();
      const res = await fetch(`/api/ai-videos/${encodeURIComponent(jobIdToRetry)}/retry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ preferredLanguage }),
      });
      const payload = (await res.json()) as VideoJobInfo & {
        usage?: AiVideoUsageQuota;
        error?: string;
      };
      if (payload.usage) setAiVideoUsage(payload.usage);
      if (!res.ok) {
        throw new Error(payload.error || 'Não foi possível retomar a geração do vídeo.');
      }

      void pollVideoJobUntilTerminal(
        payload.jobId,
        payload.conversationId ?? activeConversationIdRef.current,
        {
          initialStatus: payload.status,
          initialStage: payload.stageLabel,
          initialProgress: payload.progress ?? null,
          initialCanCancel: payload.canCancel,
          skipUserSave: true,
        }
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Erro ao retomar a geração do vídeo.';
      setChatError(msg);
      setAiVideoFailedJob({
        jobId: jobIdToRetry,
        message: msg,
        canRetry: true,
        conversationId: activeConversationIdRef.current,
      });
    } finally {
      videoRetryLockRef.current = false;
    }
  };

  const handleGenerateAiVideo = async (
    overridePrompt?: string,
    overrideConfig?: {
      aspectRatio?: AiVideoAspectRatio;
      duration?: AiVideoDuration;
      resolution?: AiVideoResolution;
      skipUserSave?: boolean;
    }
  ) => {
    const promptText = (overridePrompt ?? inputText).trim();
    if (!promptText || promptText.length < 3 || generatingAiVideo || videoSubmitLockRef.current) {
      if (promptText.length > 0 && promptText.length < 3) {
        setChatError('Descreve a cena e movimento do vídeo com pelo menos 3 caracteres.');
      }
      return;
    }

    const activeRef = overridePrompt ? null : aiVideoRefImage;
    if (activeRef && !aiVideoRightsConfirmed) {
      setChatError(
        'Por favor confirma a caixa de direitos e permissão antes de animar a fotografia inicial.'
      );
      return;
    }

    if (!health.checking && health.ok && !health.videoGenerationConfigured) {
      setChatError(
        'O serviço real de geração de vídeos por IA requer GEMINI_API_KEY configurada em Settings > Secrets.'
      );
      return;
    }

    videoSubmitLockRef.current = true;
    if (studyGuideCategory) {
      setStudyGuideCategory(null);
    }

    const aspectToUse = overrideConfig?.aspectRatio ?? aiVideoAspect;
    const durationToUse = overrideConfig?.duration ?? aiVideoDuration;
    const resolutionToUse = overrideConfig?.resolution ?? aiVideoResolution;
    const skipUserSave = Boolean(overrideConfig?.skipUserSave);
    const boundedPrompt = promptText.slice(0, 1000);

    setChatError(null);
    setLastFailedRequest(null);
    setAiVideoFailedJob(null);
    setGeneratingAiVideo(true);
    setAiVideoJobStatus('waiting');
    setAiVideoProgress(null);
    setAiVideoStage('Aguardando');
    setAiVideoCanCancel(true);
    setPendingUserMessage(
      skipUserSave
        ? null
        : activeRef
          ? `[Imagem inicial para vídeo: ${activeRef.name}]\n\n${boundedPrompt}`
          : boundedPrompt
    );
    setPendingUserMessageId(null);

    const targetConversationId = activeConversationId || draftConversationId;
    const existsInFirestore = Boolean(
      targetConversationId && conversations.some((c) => c.id === targetConversationId)
    );
    const currentConv = conversations.find((c) => c.id === targetConversationId);
    const currentCount = existsInFirestore
      ? (currentConv?.messageCount ?? messages.length)
      : 0;
    const shouldSetTitle =
      !existsInFirestore ||
      currentConv?.title === 'Nova conversa' ||
      currentConv?.title === getCategoryMeta(activeCategoryId).title;
    const nextTitle = shouldSetTitle
      ? buildConversationTitleFromPrompt(boundedPrompt)
      : undefined;

    userInteractedConvRef.current = true;
    const userMsgId = skipUserSave ? null : createNewMessageId();
    setPendingUserMessageId(userMsgId);
    const userDisplayContent = activeRef
      ? `[Imagem inicial: ${activeRef.name}]\n\n${boundedPrompt}`
      : boundedPrompt;

    try {
      const userSavePromise = skipUserSave
        ? Promise.resolve(null)
        : saveMessageToConversation({
            uid: user.uid,
            conversationId: targetConversationId,
            conversationExists: existsInFirestore,
            isBrandNewConversation: !existsInFirestore,
            categoryId: activeCategoryId,
            role: 'user',
            content: userDisplayContent.slice(0, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX),
            currentMessageCount: currentCount,
            titleIfNewOrFirst: nextTitle,
            saveToCloud: settingsRef.current.privacy.saveCloudHistory,
            messageId: userMsgId ?? undefined,
          }).then((savedUserId) => {
            if (activeConversationIdRef.current === targetConversationId) {
              setPendingUserMessageId(savedUserId);
            }
            return savedUserId;
          });

      if (!skipUserSave && activeConversationId !== targetConversationId) {
        skipLoadingForIdRef.current = targetConversationId;
        activeConversationIdRef.current = targetConversationId;
        setActiveConversationId(targetConversationId);
        setDraftConversationId(createNewConversationId());
      }

      const activeVideoProvider = videoProviders.find((p) => p.configured) ?? videoProviders[0] ?? null;
      const vidSig = `${targetConversationId}|${boundedPrompt}|${aspectToUse}|${durationToUse}|${resolutionToUse}|${activeVideoProvider?.id || 'default'}|${Boolean(activeRef)}`;
      const videoIdempotencyKey =
        activeVideoIdempRef.current?.signature === vidSig
          ? activeVideoIdempRef.current.key
          : typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `vid_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      activeVideoIdempRef.current = { signature: vidSig, key: videoIdempotencyKey };

      const idToken = await getWarmIdToken();
      const startRes = await fetch('/api/ai-videos', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          prompt: boundedPrompt,
          conversationId: targetConversationId,
          idempotencyKey: videoIdempotencyKey,
          provider: activeVideoProvider?.id,
          aspectRatio: aspectToUse,
          duration: durationToUse,
          resolution: resolutionToUse,
          preferredLanguage,
          rightsConfirmed: activeRef ? aiVideoRightsConfirmed : undefined,
          referenceImage: activeRef
            ? { mimeType: activeRef.mimeType, base64Data: activeRef.base64Data }
            : undefined,
        }),
      });

      const startPayload = (await startRes.json()) as Partial<VideoJobInfo> & {
        stage?: string;
        usage?: AiVideoUsageQuota;
        error?: string;
      };

      if (startPayload.usage) {
        setAiVideoUsage(startPayload.usage);
      }

      if (!startRes.ok || !startPayload.jobId) {
        throw new Error(
          startPayload.error ||
            'Não foi possível iniciar a geração do vídeo neste momento.'
        );
      }

      activeVideoIdempRef.current = null;
      if (!overridePrompt) {
        setInputText('');
        setAiVideoRefImage(null);
        setAiVideoRightsConfirmed(false);
      }

      void pollVideoJobUntilTerminal(startPayload.jobId, targetConversationId, {
        initialStatus: startPayload.status ?? 'queued',
        initialStage: startPayload.stageLabel || startPayload.stage || 'Na fila',
        initialProgress:
          typeof startPayload.progress === 'number' ? startPayload.progress : null,
        initialCanCancel: startPayload.canCancel ?? true,
        userSavePromise,
        skipUserSave,
        userMsgId,
        userDisplayContent,
        currentCount,
        categoryId: activeCategoryId,
      });
    } catch (err) {
      activeVideoIdempRef.current = null;
      setPendingUserMessage(null);
      setGeneratingAiVideo(false);
      setAiVideoJobStatus('failed');
      setAiVideoStage('Falhou');
      setAiVideoCanCancel(false);
      setChatError(
        err instanceof Error
          ? err.message
          : 'Erro ao gerar vídeo com IA. Tenta novamente em instantes.'
      );
    } finally {
      videoSubmitLockRef.current = false;
    }
  };

  const handleGenerateVisual = async (
    promptText: string,
    options?: {
      educationalContext?: string;
      skipUserSave?: boolean;
      messageIdToMark?: string;
      referenceImage?: { mimeType: string; base64Data: string };
    }
  ) => {
    const trimmed = promptText.trim();
    if (!trimmed || isGenerating || inFlightRef.current) return;

    if (Date.now() < geminiCooldownUntil) {
      const secs = Math.max(1, Math.ceil((geminiCooldownUntil - Date.now()) / 1000));
      setChatError(
        `Estamos a receber muitas solicitações neste momento. Tenta novamente dentro de ${secs} segundos — o LUC AI estará pronto!`
      );
      return;
    }

    if (!health.checking && healthExplicitlyMissingKey) {
      setChatError(
        'Estamos a fazer uma pequena pausa técnica na configuração do serviço de imagens. Tenta novamente em instantes.'
      );
      return;
    }

    if (studyGuideCategory) {
      setStudyGuideCategory(null);
    }

    const epoch = ++requestEpochRef.current;
    inFlightRef.current = true;
    userAbortedRef.current = false;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(new Error('timeout')), 28_000);

    const skipUserSave = Boolean(options?.skipUserSave);
    const boundedPrompt = trimmed.slice(0, 800);
    if (!skipUserSave) {
      setInputText('');
      setImageMode(false);
      setAttachments([]);
    }
    setChatError(null);
    setLastFailedRequest(null);
    setIsGenerating(true);
    setGeneratingVisual(true);
    setIllustratingMessageId(options?.messageIdToMark ?? null);
    setPendingUserMessage(skipUserSave ? null : boundedPrompt);
    setStreamingContent('');

    const targetConversationId = activeConversationId || draftConversationId;
    const existsInFirestore = Boolean(
      targetConversationId && conversations.some((c) => c.id === targetConversationId)
    );
    const currentConv = conversations.find((c) => c.id === targetConversationId);
    const currentCount = existsInFirestore
      ? (currentConv?.messageCount ?? messages.length)
      : 0;
    const shouldSetTitle =
      !existsInFirestore ||
      currentConv?.title === 'Nova conversa' ||
      currentConv?.title === getCategoryMeta(activeCategoryId).title;
    const nextTitle = shouldSetTitle
      ? buildConversationTitleFromPrompt(boundedPrompt)
      : undefined;

    userInteractedConvRef.current = true;
    const userMsgId = skipUserSave ? null : createNewMessageId();
    const modelMsgId = createNewMessageId();
    setPendingUserMessageId(userMsgId);

    try {
      const userSavePromise = skipUserSave
        ? Promise.resolve(null)
        : saveMessageToConversation({
            uid: user.uid,
            conversationId: targetConversationId,
            conversationExists: existsInFirestore,
            isBrandNewConversation: !existsInFirestore,
            categoryId: activeCategoryId,
            role: 'user',
            content: boundedPrompt,
            currentMessageCount: currentCount,
            titleIfNewOrFirst: nextTitle,
            saveToCloud: settingsRef.current.privacy.saveCloudHistory,
            messageId: userMsgId ?? undefined,
          }).then((savedUserId) => {
            if (requestEpochRef.current === epoch) {
              setPendingUserMessageId(savedUserId);
            }
            return savedUserId;
          });

      if (!skipUserSave && activeConversationId !== targetConversationId) {
        skipLoadingForIdRef.current = targetConversationId;
        activeConversationIdRef.current = targetConversationId;
        setActiveConversationId(targetConversationId);
        setDraftConversationId(createNewConversationId());
      }

      const idToken = await getWarmIdToken();
      const response = await fetch('/api/generate-image', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          prompt: boundedPrompt,
          categoryId: activeCategoryId,
          preferredLanguage,
          educationalContext: options?.educationalContext,
          style: 'Ilustração educativa',
          referenceImage: options?.referenceImage,
        }),
      });

      const payload = (await response.json()) as GeneratedVisual & {
        error?: string;
        errorCode?: string;
        retryAfterSeconds?: number;
      };
      if (!response.ok || !payload.svg) {
        if (payload.errorCode === 'quota') {
          const secs = Math.min(300, Math.max(2, Number(payload.retryAfterSeconds) || 30));
          setGeminiCooldownUntil(Date.now() + secs * 1000);
        }
        throw new Error(
          payload.error || 'Estamos a fazer uma pequena pausa técnica na geração visual. Tenta novamente em instantes.'
        );
      }

      if (requestEpochRef.current !== epoch) return;

      const formattedMessage = serializeVisualMessage(payload);
      const latestExistingMs = messagesRef.current.reduce(
        (max, m) => Math.max(max, getTimestampMillis(m.createdAt, extractEmbeddedTimestampMsFromId(m.id))),
        0
      );
      const safeTurnBaseMs = Math.max(Date.now(), latestExistingMs + 1);
      const optimisticItems: ChatMessage[] = [];
      if (!skipUserSave && userMsgId) {
        optimisticItems.push({
          id: userMsgId,
          conversationId: targetConversationId,
          userId: user.uid,
          role: 'user',
          content: boundedPrompt,
          createdAt: makeTimestampFromMillis(safeTurnBaseMs),
        });
      }
      optimisticItems.push({
        id: modelMsgId,
        conversationId: targetConversationId,
        userId: user.uid,
        role: 'model',
        content: formattedMessage,
        createdAt: makeTimestampFromMillis(safeTurnBaseMs + 1),
      });
      setOptimisticMessages((prev) => [...prev, ...optimisticItems]);
      setPendingUserMessage(null);
      setPendingUserMessageId(null);

      void userSavePromise
        .catch(() => null)
        .then(() =>
          saveMessageToConversation({
            uid: user.uid,
            conversationId: targetConversationId,
            conversationExists: true,
            categoryId: activeCategoryId,
            role: 'model',
            content: formattedMessage,
            currentMessageCount: skipUserSave ? currentCount : currentCount + 1,
            saveToCloud: settingsRef.current.privacy.saveCloudHistory,
            messageId: modelMsgId,
          })
        )
        .catch(() => {});

      if (voiceOutputEnabledRef.current && payload.summaryText) {
        void handleSpeakText(payload.summaryText, modelMsgId);
      }
    } catch (err) {
      if (requestEpochRef.current !== epoch) return;
      if (err instanceof DOMException && err.name === 'AbortError' && userAbortedRef.current) {
        return;
      }
      setPendingUserMessage(null);
      setChatError(
        err instanceof DOMException && err.name === 'AbortError'
          ? 'A geração visual demorou mais do que o esperado. Tenta novamente em instantes.'
          : err instanceof Error
            ? err.message
            : 'Estamos a fazer uma pequena pausa técnica. Tenta novamente em instantes.'
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      inFlightRef.current = false;
      setIsGenerating(false);
      setGeneratingVisual(false);
      setIllustratingMessageId(null);
    }
  };

  const handleGeneratePdf = async (
    promptText: string,
    documentType: PdfDocumentType = 'general'
  ) => {
    const trimmed = promptText.trim();
    if (!trimmed || isGenerating || inFlightRef.current) return;

    if (Date.now() < geminiCooldownUntil) {
      const secs = Math.max(1, Math.ceil((geminiCooldownUntil - Date.now()) / 1000));
      setChatError(
        `Estamos a receber muitas solicitações neste momento. Tenta novamente dentro de ${secs} segundos!`
      );
      return;
    }

    if (!health.checking && healthExplicitlyMissingKey) {
      setChatError(
        'O serviço de criação de documentos requer GEMINI_API_KEY configurada no servidor.'
      );
      return;
    }

    if (studyGuideCategory) {
      setStudyGuideCategory(null);
    }

    const epoch = ++requestEpochRef.current;
    inFlightRef.current = true;
    userAbortedRef.current = false;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(new Error('timeout')), 45_000);

    const boundedPrompt = trimmed.slice(0, 1800);
    setInputText('');
    setImageMode(false);
    setVideoMode(false);
    setAttachments([]);
    setChatError(null);
    setLastFailedRequest(null);
    setIsGenerating(true);
    setGeneratingPdf(true);
    setPendingUserMessage(boundedPrompt);
    setStreamingContent('');

    const targetConversationId = activeConversationId || draftConversationId;
    const existsInFirestore = Boolean(
      targetConversationId && conversations.some((c) => c.id === targetConversationId)
    );
    const currentConv = conversations.find((c) => c.id === targetConversationId);
    const currentCount = existsInFirestore
      ? (currentConv?.messageCount ?? messages.length)
      : 0;
    const shouldSetTitle =
      !existsInFirestore ||
      currentConv?.title === 'Nova conversa' ||
      currentConv?.title === getCategoryMeta(activeCategoryId).title;
    const nextTitle = shouldSetTitle
      ? buildConversationTitleFromPrompt(boundedPrompt)
      : undefined;

    userInteractedConvRef.current = true;
    const userMsgId = createNewMessageId();
    const modelMsgId = createNewMessageId();
    setPendingUserMessageId(userMsgId);

    try {
      const userSavePromise = saveMessageToConversation({
        uid: user.uid,
        conversationId: targetConversationId,
        conversationExists: existsInFirestore,
        isBrandNewConversation: !existsInFirestore,
        categoryId: activeCategoryId,
        role: 'user',
        content: boundedPrompt,
        currentMessageCount: currentCount,
        titleIfNewOrFirst: nextTitle,
        saveToCloud: settingsRef.current.privacy.saveCloudHistory,
        messageId: userMsgId,
      }).then((savedUserId) => {
        if (requestEpochRef.current === epoch) {
          setPendingUserMessageId(savedUserId);
        }
        return savedUserId;
      });

      if (activeConversationId !== targetConversationId) {
        skipLoadingForIdRef.current = targetConversationId;
        activeConversationIdRef.current = targetConversationId;
        setActiveConversationId(targetConversationId);
        setDraftConversationId(createNewConversationId());
      }

      const idToken = await getWarmIdToken();
      const response = await fetch('/api/documents/generate', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          prompt: boundedPrompt,
          documentType,
          preferredLanguage,
          conversationId: targetConversationId,
          authorName: userDisplayName,
          includeDiagram: documentType === 'academic' || documentType === 'report',
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        document?: PdfDocumentData;
        error?: string;
        errorCode?: string;
        retryAfterSeconds?: number;
      };

      if (!response.ok || !payload.document) {
        if (payload.errorCode === 'quota') {
          const secs = Math.min(300, Math.max(2, Number(payload.retryAfterSeconds) || 30));
          setGeminiCooldownUntil(Date.now() + secs * 1000);
        }
        throw new Error(
          payload.error || 'Não foi possível estruturar e gerar o documento PDF.'
        );
      }

      if (requestEpochRef.current !== epoch) return;

      const built = await generatePdfBlob(payload.document);
      let persistedDocument: PdfDocumentData = payload.document;
      const makeMeta = (docData: PdfDocumentData): PdfMessageMeta => ({
        docId: docData.id,
        title: docData.title,
        subtitle: docData.subtitle,
        documentType: docData.documentType,
        language: docData.language,
        pageCount: built.pageCount,
        sizeBytes: built.bytes.byteLength,
        fileName: built.fileName,
        document: docData,
        createdAt: Date.now(),
      });

      let formattedMessage = serializePdfMessage(makeMeta(persistedDocument));
      if (formattedMessage.length > BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX) {
        persistedDocument = {
          ...payload.document,
          embeddedVisuals: undefined,
          sections: payload.document.sections.slice(0, 8),
        };
        formattedMessage = serializePdfMessage(makeMeta(persistedDocument)).slice(
          0,
          BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX
        );
      }

      const latestExistingMs = messagesRef.current.reduce(
        (max, m) => Math.max(max, getTimestampMillis(m.createdAt, extractEmbeddedTimestampMsFromId(m.id))),
        0
      );
      const safeTurnBaseMs = Math.max(Date.now(), latestExistingMs + 1);
      setOptimisticMessages((prev) => [
        ...prev,
        {
          id: userMsgId,
          conversationId: targetConversationId,
          userId: user.uid,
          role: 'user',
          content: boundedPrompt,
          createdAt: makeTimestampFromMillis(safeTurnBaseMs),
        },
        {
          id: modelMsgId,
          conversationId: targetConversationId,
          userId: user.uid,
          role: 'model',
          content: formattedMessage,
          createdAt: makeTimestampFromMillis(safeTurnBaseMs + 1),
        },
      ]);
      setPendingUserMessage(null);
      setPendingUserMessageId(null);

      void userSavePromise
        .catch(() => null)
        .then(() =>
          saveMessageToConversation({
            uid: user.uid,
            conversationId: targetConversationId,
            conversationExists: true,
            categoryId: activeCategoryId,
            role: 'model',
            content: formattedMessage,
            currentMessageCount: currentCount + 1,
            saveToCloud: settingsRef.current.privacy.saveCloudHistory,
            messageId: modelMsgId,
          })
        )
        .catch(() => {});

      setPdfPreviewState({
        documentData: payload.document,
        blob: built.blob,
        bytes: built.bytes,
        pageCount: built.pageCount,
        fileName: built.fileName,
      });
    } catch (err) {
      if (requestEpochRef.current !== epoch) return;
      if (err instanceof DOMException && err.name === 'AbortError' && userAbortedRef.current) {
        return;
      }
      setPendingUserMessage(null);
      setChatError(
        err instanceof DOMException && err.name === 'AbortError'
          ? 'A geração do documento PDF demorou mais do que o esperado. Tenta novamente.'
          : err instanceof Error
            ? err.message
            : 'Erro ao gerar documento PDF.'
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      inFlightRef.current = false;
      setIsGenerating(false);
      setGeneratingPdf(false);
    }
  };

  const handleExportMessagePdf = async (content: string) => {
    const clean = content.trim();
    if (!clean) return;
    try {
      const docData = convertMarkdownResponseToPdfDoc(clean, {
        language: preferredLanguage,
        documentType: 'summary',
        author: userDisplayName,
      });
      const built = await generatePdfBlob(docData);
      setPdfPreviewState({
        documentData: docData,
        blob: built.blob,
        bytes: built.bytes,
        pageCount: built.pageCount,
        fileName: built.fileName,
      });
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Não foi possível exportar esta resposta para PDF.'
      );
    }
  };

  const handleIllustrateMessage = async (messageId: string, content: string) => {
    const cleanContext = content
      .replace(/```luc-ai-image[\s\S]*?```/gi, '')
      .replace(/```luc-image[\s\S]*?```/gi, '')
      .replace(/```[\s\S]*?```/g, '')
      .trim()
      .slice(0, 900);
    await handleGenerateVisual(
      'Cria um diagrama, esquema ou ilustração educativa clara que explique visualmente esta explicação.',
      {
        educationalContext: cleanContext,
        skipUserSave: true,
        messageIdToMark: messageId,
      }
    );
  };

  const handleSaveVoiceTurn = async (userText: string, modelText: string) => {
    const targetConversationId = activeConversationIdRef.current || draftConversationId;
    const convs = conversationsRef.current;
    const existsInFirestore = Boolean(
      targetConversationId && convs.some((c) => c.id === targetConversationId)
    );
    const currentConv = convs.find((c) => c.id === targetConversationId);
    let count = existsInFirestore
      ? (currentConv?.messageCount ?? messagesRef.current.length)
      : 0;

    const cleanUser = userText.trim().slice(0, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX);
    const cleanModel = modelText.trim().slice(0, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX);
    const shouldSetTitle =
      !existsInFirestore ||
      currentConv?.title === 'Nova conversa' ||
      currentConv?.title === getCategoryMeta(activeCategoryId).title;
    const nextTitle = shouldSetTitle
      ? buildConversationTitleFromPrompt(cleanUser || 'Conversa por voz')
      : undefined;

    try {
      if (cleanUser) {
        await saveMessageToConversation({
          uid: user.uid,
          conversationId: targetConversationId,
          conversationExists: existsInFirestore,
          categoryId: activeCategoryId,
          role: 'user',
          content: cleanUser,
          currentMessageCount: count,
          titleIfNewOrFirst: nextTitle,
          saveToCloud: settingsRef.current.privacy.saveCloudHistory,
        });
        count += 1;
      }

      if (cleanModel) {
        await saveMessageToConversation({
          uid: user.uid,
          conversationId: targetConversationId,
          conversationExists: true,
          categoryId: activeCategoryId,
          role: 'model',
          content: cleanModel,
          currentMessageCount: count,
          saveToCloud: settingsRef.current.privacy.saveCloudHistory,
        });
      }

      if (activeConversationIdRef.current !== targetConversationId) {
        skipLoadingForIdRef.current = targetConversationId;
        activeConversationIdRef.current = targetConversationId;
        setActiveConversationId(targetConversationId);
        setDraftConversationId(createNewConversationId());
      }
    } catch {
      // Non-blocking save
    }
  };

  const handleSendMessage = async (
    overrideText?: string,
    options?: {
      skipUserSave?: boolean;
      targetConvId?: string;
      categoryIdOverride?: CategoryId;
      titleOverride?: string;
      studyLesson?: StudyLessonRequest;
      resetHistory?: boolean;
      imageModeOverride?: boolean;
      videoModeOverride?: boolean;
      attachmentsOverride?: ComposerAttachment[];
      onLessonComplete?: () => void;
    }
  ) => {
    const raw = overrideText ?? inputText;
    const trimmed = raw.trim();
    const activeAttachments = options?.attachmentsOverride ?? (overrideText ? [] : attachments);
    if (
      (!trimmed && activeAttachments.length === 0) ||
      isGenerating ||
      inFlightRef.current ||
      sendDispatchLockRef.current
    ) {
      return;
    }
    sendDispatchLockRef.current = true;

    try {
      const refImageAtt = activeAttachments.find(
        (a) => a.kind === 'image' && a.base64Data && a.mimeType
      );

    if (!isOnline) {
      if (
        !options?.studyLesson &&
        !options?.skipUserSave &&
        (options?.videoModeOverride ||
          options?.imageModeOverride ||
          (!overrideText && (videoMode || imageMode)) ||
          activeAttachments.length > 0)
      ) {
        setChatError(
          'A geração de imagens, vídeos ou análise de ficheiros requer ligação à Internet. No Luc AI Offline Mode podes fazer perguntas de texto ao modelo local.'
        );
        return;
      }

      if (!options?.studyLesson && !options?.skipUserSave && !overrideText && activeAttachments.length === 0 && Boolean(trimmed)) {
        const intent = detectChatMediaIntent(trimmed);
        if (intent.kind === 'video' || intent.kind === 'image' || intent.kind === 'diagram' || intent.kind === 'pdf') {
          setChatError(
            'A criação de imagens, vídeos, diagramas ou documentos PDF requer ligação à Internet. Faz uma pergunta de texto para usar o modelo de IA local offline.'
          );
          return;
        }
      }

      const offlineSessionNow = ensureOfflineSessionStarted(user.uid);
      if (isOfflineQuestionLimitReached(offlineSessionNow)) {
        setChatError(
          `Atingiste o limite de ${MAX_OFFLINE_QUESTIONS} perguntas nesta sessão offline. Assim que a ligação à Internet regressar, o modo online e a sincronização serão reativados automaticamente.`
        );
        return;
      }

      let modelAvailable = Boolean(getLocalAiSnapshot().downloadedModelKey);
      if (modelAvailable) {
        modelAvailable = await verifyLocalModelCacheIntegrity();
      }
      if (!modelAvailable) {
        setChatError(
          'Ainda não transferiste o modelo de IA local para este dispositivo. Quando tiveres ligação à Internet, abre "IA Offline" para autorizar a transferência única.'
        );
        setOfflineModalOpen(true);
        return;
      }

      if (studyGuideCategory) {
        setStudyGuideCategory(null);
      }

      const activeSpecKey = getLocalAiSnapshot().downloadedModelKey ?? 'smollm2-360m';
      const activeModelLabel = LOCAL_AI_MODELS[activeSpecKey].shortLabel;
      const epoch = ++requestEpochRef.current;
      inFlightRef.current = true;
      userAbortedRef.current = false;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const effectiveCategoryId = options?.categoryIdOverride ?? activeCategoryId;
      const skipUserSave = Boolean(options?.skipUserSave);
      const boundedText = trimmed.slice(0, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX);

      if (!overrideText) {
        setInputText('');
        setAttachments([]);
      }
      setChatError(null);
      setLastFailedRequest(null);
      setIsGenerating(true);
      setGeneratingVisual(false);
      setPendingUserMessage(skipUserSave ? null : boundedText);
      setStreamingContent('');

      const targetConversationId =
        options?.targetConvId || activeConversationId || draftConversationId;
      const existsInLocal = Boolean(
        targetConversationId && conversations.some((c) => c.id === targetConversationId)
      );
      const currentConv = conversations.find((c) => c.id === targetConversationId);
      const baseMessages = options?.resetHistory ? [] : messages;
      const currentCount = existsInLocal
        ? (currentConv?.messageCount ?? baseMessages.length)
        : 0;
      const shouldSetTitle =
        !existsInLocal ||
        currentConv?.title === 'Nova conversa' ||
        currentConv?.title === getCategoryMeta(effectiveCategoryId).title;
      const nextTitle = shouldSetTitle
        ? (options?.titleOverride || buildConversationTitleFromPrompt(trimmed))
        : undefined;

      userInteractedConvRef.current = true;
      const userMsgId = skipUserSave ? null : createNewMessageId();
      const modelMsgId = createNewMessageId();
      setPendingUserMessageId(userMsgId);

      if (!skipUserSave && userMsgId) {
        await saveMessageToConversation({
          uid: user.uid,
          conversationId: targetConversationId,
          conversationExists: existsInLocal,
          isBrandNewConversation: !existsInLocal,
          categoryId: effectiveCategoryId,
          role: 'user',
          content: boundedText,
          currentMessageCount: currentCount,
          titleIfNewOrFirst: nextTitle,
          saveToCloud: settingsRef.current.privacy.saveCloudHistory,
          messageId: userMsgId,
        }).catch(() => null);
      }

      if (!skipUserSave && activeConversationId !== targetConversationId) {
        skipLoadingForIdRef.current = targetConversationId;
        activeConversationIdRef.current = targetConversationId;
        setActiveConversationId(targetConversationId);
        setDraftConversationId(createNewConversationId());
      }

      let offlineRafId: number | null = null;
      let latestLocalPartial = '';
      const flushLocalPartial = () => {
        if (offlineRafId !== null) {
          window.cancelAnimationFrame(offlineRafId);
          offlineRafId = null;
        }
        if (
          requestEpochRef.current === epoch &&
          activeConversationIdRef.current === targetConversationId &&
          latestLocalPartial.trim()
        ) {
          setStreamingContent(tagOfflineLocalAiResponse(activeModelLabel, latestLocalPartial));
        }
      };

      try {
        const lastMessage = baseMessages[baseMessages.length - 1];
        const alreadyEndsWithUserPrompt =
          skipUserSave && lastMessage?.role === 'user' && lastMessage.content === boundedText;
        const offlineHistory = (alreadyEndsWithUserPrompt
          ? baseMessages.slice(-4)
          : baseMessages.slice(-4)
        ).map((m) => ({
          role: m.role,
          content: compactClientHistoryContent(m.content),
        }));

        const localResult = await generateLocalOfflineResponse({
          prompt: boundedText,
          history: offlineHistory,
          preferredLanguage,
          signal: controller.signal,
          onToken: (partial) => {
            latestLocalPartial = partial;
            if (offlineRafId === null) {
              offlineRafId = window.requestAnimationFrame(flushLocalPartial);
            }
          },
        });

        if (offlineRafId !== null) {
          window.cancelAnimationFrame(offlineRafId);
          offlineRafId = null;
        }

        if (requestEpochRef.current !== epoch) return;

        const cleanAnswer = localResult.text.trim();
        if (!cleanAnswer) {
          throw new Error('O modelo local não devolveu resposta para esta pergunta.');
        }

        // Consume 1 offline session question ONLY after successful processing
        consumeOfflineQuestion(user.uid);
        const finalTaggedContent = tagOfflineLocalAiResponse(localResult.modelLabel, cleanAnswer);

        const latestExistingMs = messagesRef.current.reduce(
          (max, m) => Math.max(max, getTimestampMillis(m.createdAt, extractEmbeddedTimestampMsFromId(m.id))),
          0
        );
        const safeTurnBaseMs = Math.max(Date.now(), latestExistingMs + 1);
        const optimisticItems: ChatMessage[] = [];
        if (!skipUserSave && userMsgId) {
          optimisticItems.push({
            id: userMsgId,
            conversationId: targetConversationId,
            userId: user.uid,
            role: 'user',
            content: boundedText,
            createdAt: makeTimestampFromMillis(safeTurnBaseMs),
          });
        }
        optimisticItems.push({
          id: modelMsgId,
          conversationId: targetConversationId,
          userId: user.uid,
          role: 'model',
          content: finalTaggedContent,
          createdAt: makeTimestampFromMillis(safeTurnBaseMs + 1),
        });

        if (activeConversationIdRef.current === targetConversationId) {
          setOptimisticMessages((prev) => [...prev, ...optimisticItems]);
          setStreamingContent('');
          setPendingUserMessage(null);
          setPendingUserMessageId(null);
        }

        await saveMessageToConversation({
          uid: user.uid,
          conversationId: targetConversationId,
          conversationExists: true,
          categoryId: effectiveCategoryId,
          role: 'model',
          content: finalTaggedContent,
          currentMessageCount: skipUserSave
            ? Math.max(currentCount, baseMessages.length)
            : currentCount + 1,
          saveToCloud: settingsRef.current.privacy.saveCloudHistory,
          messageId: modelMsgId,
        }).catch(() => {});
      } catch (offlineErr) {
        if (offlineRafId !== null) {
          window.cancelAnimationFrame(offlineRafId);
        }
        if (requestEpochRef.current !== epoch) return;
        if (offlineErr instanceof DOMException && offlineErr.name === 'AbortError' && userAbortedRef.current) {
          return;
        }
        setPendingUserMessage(null);
        setStreamingContent('');
        setChatError(
          offlineErr instanceof Error
            ? offlineErr.message === 'MODEL_NOT_DOWNLOADED'
              ? 'O modelo offline não foi encontrado na cache deste dispositivo.'
              : offlineErr.message
            : 'Não foi possível processar a resposta offline neste momento.'
        );
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        inFlightRef.current = false;
        setIsGenerating(false);
      }
      return;
    }

    if (!options?.studyLesson && !options?.skipUserSave) {
      if (
        options?.videoModeOverride ||
        (!overrideText && videoMode && Boolean(trimmed))
      ) {
        await handleGenerateAiVideo(trimmed);
        return;
      }

      if (
        options?.imageModeOverride ||
        (!overrideText && imageMode && Boolean(trimmed))
      ) {
        await handleGenerateAiImage(trimmed);
        return;
      }

      if (!overrideText && activeAttachments.length === 0 && Boolean(trimmed)) {
        const intent = detectChatMediaIntent(trimmed);
        if (intent.kind === 'video') {
          await handleGenerateAiVideo(trimmed, {
            aspectRatio: intent.inferredVideoAspect,
          });
          return;
        }
        if (intent.kind === 'image') {
          await handleGenerateAiImage(trimmed, {
            style: intent.inferredImageStyle ?? 'photorealistic',
            aspectRatio: intent.inferredImageAspect ?? '1:1',
            resolution: 'standard',
            count: intent.inferredImageCount ?? 1,
            promptDetails: '',
            highQuality: false,
          });
          return;
        }
        if (intent.kind === 'diagram') {
          await handleGenerateVisual(trimmed, {
            referenceImage: refImageAtt
              ? { mimeType: refImageAtt.mimeType, base64Data: refImageAtt.base64Data! }
              : undefined,
          });
          return;
        }
        if (intent.kind === 'pdf') {
          await handleGeneratePdf(trimmed, intent.inferredDocumentType ?? 'general');
          return;
        }
      }
    }

    if (Date.now() < geminiCooldownUntil) {
      const secs = Math.max(1, Math.ceil((geminiCooldownUntil - Date.now()) / 1000));
      setChatError(
        `Estamos a receber muitas solicitações neste momento. Tenta novamente dentro de ${secs} segundos!`
      );
      return;
    }

    if (!health.checking && healthExplicitlyMissingKey) {
      setChatError(
        'Estamos a fazer uma pequena pausa técnica na configuração do servidor. Verifica a ligação e tenta novamente.'
      );
      return;
    }
    if (!health.ok && !health.checking) {
      void checkHealth(0);
    }

    if (studyGuideCategory) {
      setStudyGuideCategory(null);
    }

    const epoch = ++requestEpochRef.current;
    const sendStartedAt = performance.now();
    inFlightRef.current = true;
    userAbortedRef.current = false;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    let firstTokenAt: number | null = null;
    let hasPaintedFirstToken = false;
    let timedOut = false;
    let hardDeadlineHitWithPartial = false;
    let serverIncompleteWarning: string | null = null;
    let accumulated = '';
    let streamRafId: number | null = null;
    let streamFallbackTimerId: number | null = null;

    let firstByteTimer: number | undefined;
    const scheduleFirstByteTimer = (ms: number) => {
      if (firstByteTimer !== undefined) window.clearTimeout(firstByteTimer);
      firstByteTimer = window.setTimeout(() => {
        if (firstTokenAt === null) {
          timedOut = true;
          controller.abort();
        }
      }, ms);
    };
    scheduleFirstByteTimer(24_000);

    const totalDeadlineTimer = window.setTimeout(() => {
      if (accumulated.trim().length > 0) {
        hardDeadlineHitWithPartial = true;
      } else {
        timedOut = true;
      }
      controller.abort();
    }, 60_000);

    let chunkIdleTimer: number | undefined;
    const resetChunkIdleTimer = () => {
      if (chunkIdleTimer !== undefined) window.clearTimeout(chunkIdleTimer);
      chunkIdleTimer = window.setTimeout(() => {
        if (accumulated.trim().length > 0) {
          hardDeadlineHitWithPartial = true;
        } else {
          timedOut = true;
        }
        controller.abort();
      }, 18_000);
    };

    const effectiveCategoryId = options?.categoryIdOverride ?? activeCategoryId;
    const skipUserSave = Boolean(options?.skipUserSave);

    // Resolve any active background uploads (up to 2.5s) so stored messages carry permanent URLs
    const resolvedAttachments: ComposerAttachment[] = await Promise.all(
      activeAttachments.map(async (att) => {
        if (att.kind === 'image' && !att.serverImageId && att.uploadPromise) {
          try {
            const uploaded = await Promise.race([
              att.uploadPromise,
              new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2500)),
            ]);
            if (uploaded) {
              return { ...att, serverImageId: uploaded.id, serverUrl: uploaded.url };
            }
          } catch {
            // Keep local IndexedDB ID fallback
          }
        }
        return att;
      })
    );

    const imageAtts = resolvedAttachments.filter((a) => a.kind === 'image');
    const fileAtts = resolvedAttachments.filter((a) => a.kind === 'file');

    for (const imgAtt of imageAtts) {
      if (imgAtt.base64Data) {
        const finalId = imgAtt.serverImageId || imgAtt.id;
        void saveLocalChatImage({
          id: finalId,
          uid: user.uid,
          name: imgAtt.name,
          mimeType: imgAtt.mimeType,
          base64Data: imgAtt.base64Data,
          width: imgAtt.width,
          height: imgAtt.height,
          serverUrl: imgAtt.serverUrl,
          createdAt: Date.now(),
        });
      }
    }

    const userImagesBlock =
      imageAtts.length > 0
        ? serializeUserImagesBlock(
            imageAtts.map((a) => ({
              id: a.serverImageId || a.id,
              url: a.serverUrl,
              mimeType: a.mimeType,
              name: a.name,
              width: a.width,
              height: a.height,
            }))
          )
        : '';

    const fileHeader =
      fileAtts.length > 0
        ? `[Anexos: ${fileAtts.map((a) => `ficheiro: ${a.name}`).join(' | ')}]`
        : '';

    const displayUserText = [userImagesBlock, fileHeader, trimmed].filter(Boolean).join('\n\n');
    const geminiPromptText =
      trimmed ||
      (imageAtts.length > 0
        ? 'Analisa esta imagem em detalhe, interpreta todo o seu conteúdo e responde de forma clara e útil.'
        : 'Analisa os ficheiros anexados e explica o seu conteúdo de forma clara.');
    const boundedText = displayUserText.slice(0, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX);

    if (!overrideText) {
      setInputText('');
      setAttachments([]);
    }
    setChatError(null);
    setLastFailedRequest(null);
    setIsGenerating(true);
    setGeneratingVisual(false);
    setPendingUserMessage(skipUserSave ? null : boundedText);
    setStreamingContent('');

    const targetConversationId =
      options?.targetConvId || activeConversationId || draftConversationId;
    const existsInFirestore = Boolean(
      targetConversationId && conversations.some((c) => c.id === targetConversationId)
    );
    const currentConv = conversations.find((c) => c.id === targetConversationId);
    const baseMessages = options?.resetHistory ? [] : messages;
    const currentCount = existsInFirestore
      ? (currentConv?.messageCount ?? baseMessages.length)
      : 0;
    const shouldSetTitle =
      !existsInFirestore ||
      currentConv?.title === 'Nova conversa' ||
      currentConv?.title === getCategoryMeta(effectiveCategoryId).title;
    const titleSeed = trimmed || activeAttachments[0]?.name || 'Anexo enviado';
    const nextTitle = shouldSetTitle
      ? (options?.titleOverride || buildConversationTitleFromPrompt(titleSeed))
      : undefined;

    userInteractedConvRef.current = true;
    let userMessageSaved = skipUserSave;
    const userMsgId = skipUserSave ? null : createNewMessageId();
    const modelMsgId = createNewMessageId();
    setPendingUserMessageId(userMsgId);

    const userSavePromise: Promise<string | null> = skipUserSave
      ? Promise.resolve(null)
      : saveMessageToConversation({
          uid: user.uid,
          conversationId: targetConversationId,
          conversationExists: existsInFirestore,
          isBrandNewConversation: !existsInFirestore,
          categoryId: effectiveCategoryId,
          role: 'user',
          content: boundedText,
          currentMessageCount: currentCount,
          titleIfNewOrFirst: nextTitle,
          saveToCloud: settingsRef.current.privacy.saveCloudHistory,
          messageId: userMsgId ?? undefined,
        })
          .then((savedMsgId) => {
            userMessageSaved = true;
            if (requestEpochRef.current === epoch) {
              setPendingUserMessageId(savedMsgId);
            }
            return savedMsgId;
          })
          .catch(() => null);

    if (!skipUserSave && activeConversationId !== targetConversationId) {
      skipLoadingForIdRef.current = targetConversationId;
      activeConversationIdRef.current = targetConversationId;
      setActiveConversationId(targetConversationId);
      setDraftConversationId(createNewConversationId());
    }

    try {
      const lastMessage = baseMessages[baseMessages.length - 1];
      const alreadyEndsWithUserPrompt =
        skipUserSave && lastMessage?.role === 'user' && lastMessage.content === boundedText;
      const historyForGemini = alreadyEndsWithUserPrompt
        ? baseMessages.slice(-8).map((m, idx, arr) => ({
            role: m.role,
            content:
              idx === arr.length - 1
                ? (
                    m.content.replace(/```luc-user-images[\s\S]*?```/gi, '').trim() ||
                    geminiPromptText
                  ).slice(0, 6000)
                : compactClientHistoryContent(m.content),
          }))
        : [
            ...baseMessages.slice(-7).map((m) => ({
              role: m.role,
              content: compactClientHistoryContent(m.content),
            })),
            { role: 'user' as const, content: geminiPromptText },
          ];

      const nextModelMsgCount = skipUserSave
        ? Math.max(currentCount, baseMessages.length)
        : currentCount + 1;

      const clientRequestId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `chat_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

      const requestBody = JSON.stringify({
        clientRequestId,
        messages: historyForGemini,
        categoryId: effectiveCategoryId,
        preferredLanguage,
        responseLanguage: settingsRef.current.responseLanguage,
        responseStyle: settingsRef.current.responseStyle,
        customInstructions: settingsRef.current.customInstructions,
        studyLesson: options?.studyLesson,
        attachments: resolvedAttachments.map((att) => ({
          id: att.serverImageId || att.id,
          name: att.name,
          mimeType: att.mimeType,
          kind: att.kind,
          base64Data: att.base64Data,
          textContent: att.textContent,
        })),
      });

      const performChatFetch = async (forceRefresh: boolean) => {
        const idToken = await getWarmIdToken(forceRefresh);
        return fetch('/api/chat', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: requestBody,
        });
      };

      let response = await performChatFetch(false);
      if (response.status === 401) {
        idTokenRef.current = null;
        response = await performChatFetch(true);
      }

      if (!response.ok) {
        let errorMessage = 'Estamos a fazer uma pequena pausa técnica. Tenta novamente em instantes.';
        try {
          const errJson = (await response.json()) as {
            error?: string;
            errorCode?: string;
            httpStatus?: number;
            retryAfterSeconds?: number;
          };
          if (errJson.error) errorMessage = errJson.error;
          if (errJson.errorCode === 'quota') {
            const secs = Math.min(12, Math.max(2, Number(errJson.retryAfterSeconds) || 8));
            setGeminiCooldownUntil(Date.now() + secs * 1000);
          }
        } catch {
          // Ignore
        }
        throw new Error(errorMessage);
      }

      if (!response.body) {
        throw new Error('O servidor não devolveu dados em streaming.');
      }

      reportNetworkSuccess();

      if (!health.ok) {
        setHealthExplicitlyMissingKey(false);
        setHealth((prev) => ({
          ...prev,
          checking: false,
          ok: true,
          geminiConfigured: true,
          message: 'Ligação ao servidor e Gemini pronta.',
        }));
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const flushStreamPaint = () => {
        if (streamRafId !== null) {
          window.cancelAnimationFrame(streamRafId);
          streamRafId = null;
        }
        if (streamFallbackTimerId !== null) {
          window.clearTimeout(streamFallbackTimerId);
          streamFallbackTimerId = null;
        }
        if (
          requestEpochRef.current === epoch &&
          activeConversationIdRef.current === targetConversationId
        ) {
          setStreamingContent(accumulated);
        }
      };

      const scheduleStreamPaint = () => {
        if (!hasPaintedFirstToken) {
          hasPaintedFirstToken = true;
          flushStreamPaint();
          return;
        }
        if (streamRafId !== null || streamFallbackTimerId !== null) return;
        streamRafId = window.requestAnimationFrame(() => {
          flushStreamPaint();
        });
        streamFallbackTimerId = window.setTimeout(() => {
          flushStreamPaint();
        }, 32);
      };

      const processSseLine = (rawLine: string) => {
        const trimmedLine = rawLine.trim();
        if (!trimmedLine.startsWith('data:')) return;
        const jsonStr = trimmedLine.slice(5).trim();
        if (!jsonStr || jsonStr === '[DONE]') return;

        let parsed: {
          status?: string;
          text?: string;
          error?: string;
          errorCode?: string;
          httpStatus?: number;
          quotaCause?: string;
          retryAfterSeconds?: number;
          done?: boolean;
          incomplete?: boolean;
          warning?: string;
          ttftMs?: number | null;
          totalMs?: number;
          model?: string;
          retrying?: boolean;
        };
        try {
          parsed = JSON.parse(jsonStr);
        } catch {
          return;
        }

        if (parsed.error) {
          if (parsed.errorCode === 'quota') {
            const secs = Math.min(12, Math.max(2, Number(parsed.retryAfterSeconds) || 8));
            setGeminiCooldownUntil(Date.now() + secs * 1000);
          }
          throw new Error(parsed.error);
        }
        if (parsed.status === 'processing') {
          resetChunkIdleTimer();
          if (firstTokenAt === null) {
            scheduleFirstByteTimer(22_000);
          }
        }
        if (parsed.text) {
          if (firstTokenAt === null) {
            firstTokenAt = performance.now();
            if (firstByteTimer !== undefined) window.clearTimeout(firstByteTimer);
          }
          resetChunkIdleTimer();
          accumulated += parsed.text;
          partialStreamRef.current = {
            text: accumulated,
            conversationId: targetConversationId,
            categoryId: effectiveCategoryId,
            messageCount: nextModelMsgCount,
          };
          scheduleStreamPaint();
        }
        if (parsed.incomplete) {
          serverIncompleteWarning =
            parsed.warning || 'A resposta foi interrompida antes de terminar.';
        }
        if (parsed.done && firstTokenAt !== null) {
          const clientTtftMs = Math.round(firstTokenAt - sendStartedAt);
          const clientTotalMs = Math.round(performance.now() - sendStartedAt);
          console.info(
            `[LUC AI Latency] clientTTFT=${clientTtftMs}ms clientTotal=${clientTotalMs}ms serverTTFT=${parsed.ttftMs ?? '-'}ms serverTotal=${parsed.totalMs ?? '-'}ms model=${parsed.model ?? 'unknown'}${parsed.incomplete ? ' incomplete=true' : ''}`
          );
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            buffer += decoder.decode();
            if (buffer.trim()) {
              for (const trailingLine of buffer.split('\n')) {
                processSseLine(trailingLine);
              }
            }
            break;
          }
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            processSseLine(line);
          }
        }
      } catch (readErr) {
        if (!hardDeadlineHitWithPartial) {
          throw readErr;
        }
      }

      if (streamRafId !== null) {
        window.cancelAnimationFrame(streamRafId);
        streamRafId = null;
      }
      if (streamFallbackTimerId !== null) {
        window.clearTimeout(streamFallbackTimerId);
        streamFallbackTimerId = null;
      }
      if (firstByteTimer !== undefined) window.clearTimeout(firstByteTimer);
      window.clearTimeout(totalDeadlineTimer);
      if (chunkIdleTimer !== undefined) window.clearTimeout(chunkIdleTimer);
      partialStreamRef.current = null;

      if (requestEpochRef.current !== epoch) return;

      const trimmedAccumulated = accumulated.trim();
      if (!trimmedAccumulated) {
        throw new Error('Não foi possível concluir a resposta desta vez. Tenta novamente!');
      }

      const wasTruncated = hardDeadlineHitWithPartial || Boolean(serverIncompleteWarning);
      const finalResponse = wasTruncated
        ? `${trimmedAccumulated}\n\n*(Resposta interrompida antes de terminar — podes pedir para continuar ou tentar novamente.)*`
        : trimmedAccumulated;

      if (wasTruncated) {
        setChatError(
          'A resposta foi interrompida antes de concluir devido ao tempo limite. Podes continuar a conversa ou tentar novamente.'
        );
        if (activeAttachments.length === 0) {
          setLastFailedRequest({
            prompt: boundedText,
            userMessageSaved: true,
            conversationId: targetConversationId,
            studyLesson: options?.studyLesson,
            categoryId: effectiveCategoryId,
          });
        }
      }

      // Update UI immediately (<5ms) without blocking on Firestore cloud commits
      const latestExistingMs = messagesRef.current.reduce(
        (max, m) => Math.max(max, getTimestampMillis(m.createdAt, extractEmbeddedTimestampMsFromId(m.id))),
        0
      );
      const safeTurnBaseMs = Math.max(Date.now(), latestExistingMs + 1);
      const optimisticItems: ChatMessage[] = [];
      if (!skipUserSave && userMsgId) {
        optimisticItems.push({
          id: userMsgId,
          conversationId: targetConversationId,
          userId: user.uid,
          role: 'user',
          content: boundedText,
          createdAt: makeTimestampFromMillis(safeTurnBaseMs),
        });
      }
      optimisticItems.push({
        id: modelMsgId,
        conversationId: targetConversationId,
        userId: user.uid,
        role: 'model',
        content: finalResponse,
        createdAt: makeTimestampFromMillis(safeTurnBaseMs + 1),
      });

      if (activeConversationIdRef.current === targetConversationId) {
        setOptimisticMessages((prev) => [...prev, ...optimisticItems]);
        setStreamingContent('');
        setPendingUserMessage(null);
        setPendingUserMessageId(null);
      }

      if (!wasTruncated) {
        options?.onLessonComplete?.();
      }

      void userSavePromise
        .catch(() => null)
        .then(() =>
          saveMessageToConversation({
            uid: user.uid,
            conversationId: targetConversationId,
            conversationExists: userMessageSaved || existsInFirestore,
            categoryId: effectiveCategoryId,
            role: 'model',
            content: finalResponse,
            currentMessageCount: nextModelMsgCount,
            saveToCloud: settingsRef.current.privacy.saveCloudHistory,
            messageId: modelMsgId,
          })
        )
        .catch(() => {});

      if (
        settingsRef.current.notifications.deviceNotifications &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        new Notification('LUC AI', {
          body: 'A tua resposta está pronta.',
        });
      }

      if (voiceOutputEnabledRef.current) {
        void handleSpeakText(finalResponse, modelMsgId);
      }
    } catch (err) {
      if (streamRafId !== null) {
        window.cancelAnimationFrame(streamRafId);
        streamRafId = null;
      }
      if (streamFallbackTimerId !== null) {
        window.clearTimeout(streamFallbackTimerId);
        streamFallbackTimerId = null;
      }
      if (firstByteTimer !== undefined) window.clearTimeout(firstByteTimer);
      window.clearTimeout(totalDeadlineTimer);
      if (chunkIdleTimer !== undefined) window.clearTimeout(chunkIdleTimer);
      if (requestEpochRef.current !== epoch) return;
      if (err instanceof DOMException && err.name === 'AbortError' && !timedOut && !hardDeadlineHitWithPartial) {
        return;
      }
      partialStreamRef.current = null;

      // Preserve any streamed partial response cleanly instead of discarding text received before failure
      const trimmedPartial = accumulated.trim();
      if (trimmedPartial.length > 0 && !userAbortedRef.current) {
        const partialContent = `${trimmedPartial}\n\n*(Resposta interrompida antes de terminar — podes pedir para continuar ou tentar novamente.)*`;
        const latestExistingMs = messagesRef.current.reduce(
          (max, m) => Math.max(max, getTimestampMillis(m.createdAt, extractEmbeddedTimestampMsFromId(m.id))),
          0
        );
        const safeTurnBaseMs = Math.max(Date.now(), latestExistingMs + 1);
        const optimisticItems: ChatMessage[] = [];
        if (!skipUserSave && userMsgId) {
          optimisticItems.push({
            id: userMsgId,
            conversationId: targetConversationId,
            userId: user.uid,
            role: 'user',
            content: boundedText,
            createdAt: makeTimestampFromMillis(safeTurnBaseMs),
          });
        }
        optimisticItems.push({
          id: modelMsgId,
          conversationId: targetConversationId,
          userId: user.uid,
          role: 'model',
          content: partialContent,
          createdAt: makeTimestampFromMillis(safeTurnBaseMs + 1),
        });
        if (activeConversationIdRef.current === targetConversationId) {
          setOptimisticMessages((prev) => [...prev, ...optimisticItems]);
        }
        void userSavePromise
          .catch(() => null)
          .then(() =>
            saveMessageToConversation({
              uid: user.uid,
              conversationId: targetConversationId,
              conversationExists: userMessageSaved || existsInFirestore,
              categoryId: effectiveCategoryId,
              role: 'model',
              content: partialContent,
              currentMessageCount: skipUserSave
                ? Math.max(currentCount, baseMessages.length)
                : currentCount + 1,
              saveToCloud: settingsRef.current.privacy.saveCloudHistory,
              messageId: modelMsgId,
            })
          )
          .catch(() => {});
      }

      setPendingUserMessage(null);
      setStreamingContent('');
      const networkDropped = isLikelyNetworkDisconnectError(err);
      if (networkDropped) {
        reportNetworkFailure();
      }
      const hasLocalOfflineModel = Boolean(getLocalAiSnapshot().downloadedModelKey);
      const msg = networkDropped
        ? hasLocalOfflineModel
          ? 'Ligação à Internet perdida. O Luc AI Offline Mode foi ativado — podes enviar a tua pergunta usando o modelo de IA local.'
          : 'Ligação à Internet perdida. Como ainda não transferiste um modelo de IA local, a tua mensagem ficou guardada para repetires assim que a rede regressar.'
        : timedOut
          ? 'O servidor demorou mais do que o esperado a responder. Tenta novamente em instantes.'
          : err instanceof Error
            ? err.message
            : 'Ocorreu uma instabilidade temporária ao processar o pedido. Verifica a ligação e tenta novamente.';
      setChatError(msg);
      setLastFailedRequest({
        prompt: trimmed || geminiPromptText,
        userMessageSaved,
        conversationId: targetConversationId,
        studyLesson: options?.studyLesson,
        categoryId: effectiveCategoryId,
        attachments: resolvedAttachments.length > 0 ? resolvedAttachments : undefined,
      });
    } finally {
      if (streamRafId !== null) {
        window.cancelAnimationFrame(streamRafId);
      }
      window.clearTimeout(firstByteTimer);
      window.clearTimeout(totalDeadlineTimer);
      if (chunkIdleTimer !== undefined) window.clearTimeout(chunkIdleTimer);
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      inFlightRef.current = false;
      setIsGenerating(false);
    }
    } finally {
      sendDispatchLockRef.current = false;
    }
  };

  const handleStartStudySubtopic = (
    roadmap: StudyRoadmap,
    module: StudyModule,
    subtopic: StudySubtopic
  ) => {
    setStudyLevel(roadmap.level);
    setStudyCustomFocus(roadmap.customFocus ?? '');
    setActiveCategoryId(roadmap.categoryId);
    setActiveStudySession({
      roadmap,
      currentModuleId: module.id,
      currentSubtopicId: subtopic.id,
    });
    setStudyGuideCategory(null);

    const canReuseCurrentConv =
      Boolean(activeConversationId) &&
      (messages.length === 0 || activeCategoryId === roadmap.categoryId);

    const targetId = canReuseCurrentConv
      ? (activeConversationId as string)
      : createNewConversationId();

    if (!canReuseCurrentConv) {
      skipLoadingForIdRef.current = targetId;
      activeConversationIdRef.current = targetId;
      setOlderMessages([]);
      setLatestMessages([]);
      setActiveConversationId(targetId);
      setDraftConversationId(createNewConversationId());
    }

    const promptText = `Estudar tema: ${subtopic.title} (${roadmap.disciplineTitle} · Nível ${roadmap.levelLabel})`;
    const lessonPayload: StudyLessonRequest = {
      disciplineTitle: roadmap.disciplineTitle,
      moduleTitle: module.title,
      subtopicTitle: subtopic.title,
      subtopicDescription: subtopic.description,
      level: roadmap.level,
    };

    void handleSendMessage(promptText, {
      targetConvId: targetId,
      categoryIdOverride: roadmap.categoryId,
      titleOverride: `${roadmap.disciplineTitle} · ${subtopic.title}`,
      studyLesson: lessonPayload,
      resetHistory: !canReuseCurrentConv,
      onLessonComplete: () => markTopicCompleted(subtopic.id),
    });
  };

  const handleSendMessageRef = useRef(handleSendMessage);
  handleSendMessageRef.current = handleSendMessage;

  const handleStartSuggestion = useCallback(
    (
      prompt: string,
      opts?: { categoryId?: CategoryId; imageMode?: boolean; videoMode?: boolean }
    ) => {
      void handleSendMessageRef.current(prompt, {
        categoryIdOverride: opts?.categoryId,
        imageModeOverride: opts?.imageMode,
        videoModeOverride: opts?.videoMode,
      });
    },
    []
  );

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      await deleteConversation(user.uid, id);
      if (activeConversationIdRef.current === id) {
        activeConversationIdRef.current = null;
        setActiveConversationId(null);
        setDraftConversationId(createNewConversationId());
        setActiveCategoryId('general');
        setOlderMessages([]);
        setLatestMessages([]);
        setOptimisticMessages([]);
        setHasMoreOlderMessages(false);
        setOldestCursor(null);
      }
    },
    [user.uid]
  );

  const handleRenameConversation = useCallback(
    async (id: string, title: string) => {
      await renameConversation(user.uid, id, title);
    },
    [user.uid]
  );

  const handleTogglePinConversation = useCallback(
    async (id: string, pinned: boolean) => {
      await toggleConversationPinned(user.uid, id, pinned);
    },
    [user.uid]
  );

  const handleToggleArchiveConversation = useCallback(
    async (id: string, archived: boolean) => {
      await toggleConversationArchived(user.uid, id, archived);
    },
    [user.uid]
  );

  const handleCloseSidebar = useCallback(() => setSidebarOpen(false), []);
  const handleLoadMoreConversations = useCallback(() => {
    setLoadingMoreConversations(true);
    setConvPageLimit((prev) => prev + CONVERSATIONS_PAGE_SIZE);
  }, []);
  const handleOpenStudiesHub = useCallback(() => setStudiesHubOpen(true), []);
  const handleOpenLibrary = useCallback(() => setLibraryOpen(true), []);
  const handleOpenImagesGallery = useCallback(() => setImagesGalleryOpen(true), []);
  const handleOpenVideosGallery = useCallback(() => setVideosGalleryOpen(true), []);
  const handleOpenSettingsTab = useCallback((tab: SettingsTabId = 'account') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);
  const handleOpenInstallApp = useCallback(() => setInstallModalOpen(true), []);
  const handleRequestSignOut = useCallback(() => setSignOutModalOpen(true), []);

  const handleConfirmSignOut = async () => {
    setIsSigningOut(true);
    handleStopSpeaking();
    abortActiveStream();
    cleanupAllFirestoreListeners(true);
    clearWorkspaceAccessToken();
    idTokenRef.current = null;
    try {
      clearUserPrivateCache(user.uid, false);
      await clearUserOfflineSyncQueue(user.uid);
      await clearUserAiImageHistory(user.uid);
      await clearUserAiVideoHistory(user.uid);
      await signOut(auth);
    } finally {
      setIsSigningOut(false);
      setSignOutModalOpen(false);
    }
  };

  const offlineRemaining = getOfflineRemainingQuestions(offlineSession);
  const offlineLimitReached = !isOnline && isOfflineQuestionLimitReached(offlineSession);

  const canSend =
    (inputText.trim().length > 0 || attachments.length > 0) &&
    !isGenerating &&
    !(isOnline && healthExplicitlyMissingKey) &&
    !offlineLimitReached;

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConversationId),
    [conversations, activeConversationId]
  );
  const showWelcome =
    !studyGuideCategory &&
    messages.length === 0 &&
    !pendingUserMessage &&
    !streamingContent &&
    !isGenerating &&
    !messagesLoading;

  const flatStudySequence = activeStudySession
    ? activeStudySession.roadmap.modules.flatMap((mod) =>
        mod.subtopics.map((sub) => ({ module: mod, subtopic: sub }))
      )
    : [];
  const currentStudyIndex = activeStudySession
    ? flatStudySequence.findIndex(
        (item) => item.subtopic.id === activeStudySession.currentSubtopicId
      )
    : -1;
  const nextStudyItem =
    currentStudyIndex >= 0 && currentStudyIndex + 1 < flatStudySequence.length
      ? flatStudySequence[currentStudyIndex + 1]
      : null;

  const activeMessagesMap = useMemo(
    () => (activeConversationId ? { [activeConversationId]: messages } : {}),
    [activeConversationId, messages]
  );

  const userAvatarSrc = settings.avatarDataUrl || user.photoURL || '';
  const userInitial = (userDisplayName || 'U').trim().charAt(0).toUpperCase();

  const isDarkThemeActive =
    settings.theme === 'dark' ||
    (settings.theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches);

  return (
    <div
      style={viewportHeight ? { height: `${viewportHeight}px` } : undefined}
      className="h-dvh w-full bg-white dark:bg-[#060914] text-slate-900 dark:text-slate-100 flex overflow-hidden"
    >
      <Sidebar
        isOpen={sidebarOpen}
        onClose={handleCloseSidebar}
        conversations={conversations}
        activeConversationId={activeConversationId}
        hasMoreConversations={hasMoreConversations}
        loadingMoreConversations={loadingMoreConversations}
        onLoadMoreConversations={handleLoadMoreConversations}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
        onOpenStudiesHub={handleOpenStudiesHub}
        onOpenLibrary={handleOpenLibrary}
        onOpenImagesGallery={handleOpenImagesGallery}
        onOpenVideosGallery={handleOpenVideosGallery}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        onTogglePinConversation={handleTogglePinConversation}
        onToggleArchiveConversation={handleToggleArchiveConversation}
        preferredLanguage={preferredLanguage}
        userDisplayName={userDisplayName}
        userEmail={user.email ?? ''}
        userAvatarUrl={userAvatarSrc}
        onOpenSettings={handleOpenSettingsTab}
        onOpenInstallApp={handleOpenInstallApp}
        onRequestSignOut={handleRequestSignOut}
      />

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col h-full bg-white dark:bg-[#060914] relative">
        {/* Clean Floating Minimal Header */}
        <header className="shrink-0 px-3 sm:px-6 pt-3 pb-2 flex items-center justify-between gap-2 z-20 bg-white/85 dark:bg-[#060914]/85 backdrop-blur-md">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Abrir histórico e menu"
              title="Histórico e menu"
              className="lg:hidden w-11 h-11 rounded-full bg-white dark:bg-[#0E162D] border border-slate-200/90 dark:border-white/12 shadow-[0_2px_10px_rgba(15,23,42,0.06)] dark:shadow-none text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#152042] flex items-center justify-center transition-colors shrink-0 active:scale-95"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M3.5 7.25H16.5M3.5 12.75H11.5"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
              </svg>
            </button>

            <div className="flex items-center gap-2 min-w-0 pl-0.5">
              <LucLogo size={24} className="shrink-0" />
              <span className="font-display text-[15px] sm:text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                LUC AI
              </span>
              {activeConv && !studyGuideCategory && (
                <span className="hidden md:inline-block text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px] pl-2.5 border-l border-slate-200 dark:border-white/10">
                  {activeConv.title}
                </span>
              )}
            </div>
          </div>

          {/* Right Grouped Online/Offline Indicator + Install App + Action Pill */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setOfflineModalOpen(true)}
              aria-label={
                isOnline
                  ? 'Estado: Online. Abrir configurações de modo offline'
                  : localAiStatus.downloadedModelKey
                    ? `Estado: Offline (IA local pronta). ${offlineRemaining} de ${MAX_OFFLINE_QUESTIONS} perguntas disponíveis`
                    : 'Estado: Sem Internet. Modelo offline não transferido'
              }
              title={
                isOnline
                  ? 'Modo Online ativo · Gerir IA Offline'
                  : localAiStatus.downloadedModelKey
                    ? `Luc AI Offline Mode ativo · ${offlineRemaining}/${MAX_OFFLINE_QUESTIONS} perguntas disponíveis`
                    : 'Sem Internet · Nenhum modelo de IA local transferido'
              }
              className={`h-9 px-2.5 sm:px-3 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shrink-0 ${
                isOnline
                  ? 'bg-emerald-500/10 hover:bg-emerald-500/18 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-800 dark:text-amber-200'
              }`}
            >
              {isOnline ? (
                <>
                  <Wifi className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">
                    {isSyncingOffline ? 'A sincronizar...' : 'Online'}
                  </span>
                  {pendingSyncCount > 0 && !isSyncingOffline && (
                    <span className="tabular-nums text-[10px] opacity-80">({pendingSyncCount})</span>
                  )}
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 shrink-0" />
                  <span>Offline</span>
                  {localAiStatus.downloadedModelKey && (
                    <span className="tabular-nums text-[11px] opacity-90">
                      · {offlineRemaining}/{MAX_OFFLINE_QUESTIONS}
                    </span>
                  )}
                </>
              )}
            </button>
            <PWAInstallButton onOpenInstallModal={() => setInstallModalOpen(true)} />
            <div ref={topMenuRef} className="relative shrink-0">
              <div className="h-11 rounded-full bg-white dark:bg-[#0E162D] border border-slate-200/90 dark:border-white/12 shadow-[0_2px_10px_rgba(15,23,42,0.06)] dark:shadow-none px-1.5 flex items-center gap-0.5">
              <button
                type="button"
                onClick={handleNewConversation}
                aria-label={ui.newConversation}
                title={ui.newConversation}
                className="w-9 h-9 rounded-full text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-teal-300 hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center transition-colors active:scale-95"
              >
                <SquarePen className="w-[18px] h-[18px]" strokeWidth={1.9} />
              </button>

              <button
                type="button"
                onClick={() => setTopMenuOpen((prev) => !prev)}
                aria-label="Mais opções"
                aria-expanded={topMenuOpen}
                title="Perfil, definições e tema"
                className="w-9 h-9 rounded-full text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center transition-colors active:scale-95"
              >
                <MoreVertical className="w-[18px] h-[18px]" strokeWidth={1.9} />
              </button>
            </div>

            {topMenuOpen && (
              <div
                role="menu"
                aria-label="Opções da conta e aplicação"
                className="absolute right-0 mt-2 w-64 rounded-2xl bg-white dark:bg-[#0E162D] border border-slate-200/90 dark:border-white/14 shadow-2xl p-1.5 z-40 luc-animate-in"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopMenuOpen(false);
                    setSettingsTab('account');
                    setSettingsOpen(true);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 transition-colors"
                >
                  <div className="w-8 h-8 rounded-full overflow-hidden bg-gradient-to-br from-[#4F46E5] to-[#0D9488] flex items-center justify-center text-white text-xs font-bold shrink-0">
                    {userAvatarSrc ? (
                      <img
                        src={userAvatarSrc}
                        alt={userDisplayName}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span>{userInitial}</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {userDisplayName}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {user.email || ui.profile}
                    </p>
                  </div>
                </button>

                <div className="my-1 h-px bg-slate-200/70 dark:bg-white/8" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopMenuOpen(false);
                    handleActivateImageCreation();
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <Sparkles className="w-4 h-4 text-indigo-600 dark:text-violet-300 shrink-0" />
                  <span>{ui.createImage}</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopMenuOpen(false);
                    handleActivateVideoCreation();
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <Film className="w-4 h-4 text-teal-600 dark:text-teal-300 shrink-0" />
                  <span>{ui.createVideo}</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopMenuOpen(false);
                    setStudiesHubOpen(true);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <GraduationCap className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                  <span>{ui.studiesNav}</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopMenuOpen(false);
                    setLibraryOpen(true);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <FolderOpen className="w-4 h-4 text-indigo-600 dark:text-violet-300 shrink-0" />
                  <span>{ui.libraryNav}</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopMenuOpen(false);
                    setWorkspaceModalOpen(true);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <Mail className="w-4 h-4 text-teal-600 dark:text-teal-300 shrink-0" />
                  <span>Google Workspace (Gmail & Chat)</span>
                </button>

                <div className="my-1 h-px bg-slate-200/70 dark:bg-white/8" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    handleUpdateSettings({
                      ...settings,
                      theme: isDarkThemeActive ? 'light' : 'dark',
                    });
                    setTopMenuOpen(false);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center justify-between gap-2 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5">
                    {isDarkThemeActive ? (
                      <Sun className="w-4 h-4 text-amber-400 shrink-0" />
                    ) : (
                      <Moon className="w-4 h-4 text-indigo-600 shrink-0" />
                    )}
                    <span>{isDarkThemeActive ? 'Mudar para modo claro' : 'Mudar para modo escuro'}</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopMenuOpen(false);
                    setSettingsTab('personalization');
                    setSettingsOpen(true);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <Settings className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span>{ui.settings}</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopMenuOpen(false);
                    setSettingsTab('account');
                    setSettingsOpen(true);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                >
                  <UserIcon className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span>{ui.profile}</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopMenuOpen(false);
                    setInstallModalOpen(true);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-indigo-700 dark:text-teal-300 transition-colors"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Transferir App (APK / iOS / PC)</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopMenuOpen(false);
                    setSignOutModalOpen(true);
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-rose-500/10 text-left flex items-center gap-2.5 text-xs font-medium text-rose-600 dark:text-rose-400 transition-colors"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>{ui.signOut}</span>
                </button>
              </div>
            )}
            </div>
          </div>
        </header>

        {/* Offline / Reconnect Sync Notification Banner */}
        {offlineSyncBanner && (
          <div className="shrink-0 bg-emerald-500/12 border-b border-emerald-500/30 px-3.5 sm:px-5 py-2 text-xs text-emerald-900 dark:text-emerald-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Wifi className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="leading-snug">{offlineSyncBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setOfflineSyncBanner(null)}
              aria-label="Fechar aviso"
              className="p-1 rounded-md opacity-70 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Non-blocking Firestore Quota Protection Banner */}
        {firestoreStatus.exhausted && !quotaBannerDismissed && isOnline && (
          <div className="shrink-0 bg-amber-500/12 border-b border-amber-500/30 px-3.5 sm:px-5 py-2 text-xs text-amber-900 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <CloudOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="leading-snug">{firestoreStatus.message}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  clearFirestoreQuotaExceeded('all', true);
                  setSyncRetryNonce((n) => n + 1);
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-[11px] font-semibold"
              >
                Tentar sincronizar
              </button>
              <button
                type="button"
                onClick={() => setQuotaBannerDismissed(true)}
                aria-label="Fechar aviso"
                className="p-1 rounded-md opacity-70 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Content Area */}
        <main
          ref={scrollContainerRef}
          onScroll={handleScrollContainerScroll}
          className="flex-1 overflow-y-auto scroll-pb-8 overscroll-contain"
        >
          {isOnline && !health.checking && healthExplicitlyMissingKey && (
            <div className="w-full max-w-5xl xl:max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 pt-3">
              <div
                role="alert"
                className="rounded-2xl bg-amber-500/10 border border-amber-500/35 p-4 text-xs sm:text-sm text-amber-900 dark:text-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-amber-800 dark:text-amber-200">
                      Configuração do Google Gemini necessária
                    </p>
                    <p className="mt-1 opacity-90 leading-relaxed">
                      {health.message} Para ativar o assistente, adiciona a variável{' '}
                      <code className="px-1.5 py-0.5 rounded bg-black/15 dark:bg-black/30 font-mono text-teal-700 dark:text-teal-300">
                        GEMINI_API_KEY
                      </code>{' '}
                      em <strong>Settings &gt; Secrets</strong> no Google AI Studio.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void checkHealth(0)}
                  className="shrink-0 min-h-[40px] px-3.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Verificar ligação</span>
                </button>
              </div>
            </div>
          )}

          {studyGuideCategory ? (
            <StudyGuideView
              user={user}
              categoryId={studyGuideCategory}
              preferredLanguage={preferredLanguage}
              initialLevel={studyLevel}
              initialCustomFocus={studyCustomFocus}
              completedTopicIds={completedTopicIds}
              onBack={() => setStudyGuideCategory(null)}
              onStartSubtopic={handleStartStudySubtopic}
              onRoadmapLoaded={(loaded) => {
                setStudyLevel(loaded.level);
                setStudyCustomFocus(loaded.customFocus ?? '');
              }}
            />
          ) : messagesLoading ? (
            <div className="h-full min-h-[240px] flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400 px-4">
              <Loader2 className="w-6 h-6 animate-spin text-indigo-600 dark:text-teal-400" />
              <p className="text-sm">A carregar conversa...</p>
            </div>
          ) : showWelcome ? (
            <>
              {chatError && (
                <div className="w-full max-w-5xl xl:max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 pt-3">
                  <div
                    role="alert"
                    className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs sm:text-sm text-rose-800 dark:text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <span>{chatError}</span>
                    {lastFailedRequest && (
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => {
                          setGeminiCooldownUntil(0);
                          if (lastFailedRequest.kind === 'image') {
                            void handleGenerateAiImage(lastFailedRequest.prompt, {
                              ...lastFailedRequest.imageConfig,
                              skipUserSave: lastFailedRequest.userMessageSaved,
                              targetConvId: lastFailedRequest.conversationId,
                            });
                            return;
                          }
                          void handleSendMessage(lastFailedRequest.prompt, {
                            skipUserSave: lastFailedRequest.userMessageSaved,
                            targetConvId: lastFailedRequest.conversationId,
                            studyLesson: lastFailedRequest.studyLesson,
                            categoryIdOverride: lastFailedRequest.categoryId,
                            attachmentsOverride: lastFailedRequest.attachments,
                          });
                        }}
                        className="shrink-0 min-h-[38px] px-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 self-start sm:self-auto"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Tentar novamente</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
              <WelcomeGrid
                userName={userDisplayName}
                activeCategoryId={activeCategoryId}
                preferredLanguage={preferredLanguage}
                onSelectCategory={handleSelectFeatureCategory}
                onStartSuggestion={handleStartSuggestion}
                onActivateImageMode={handleActivateImageCreation}
                onActivateVideoMode={handleActivateVideoCreation}
                onStartTranslationFocus={handleStartTranslationFocus}
              />
            </>
          ) : (
            <div className="w-full max-w-5xl xl:max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 py-3 sm:py-5 space-y-6 sm:space-y-7">
              {/* Subtle Context Shortcut Only When Specialized Category or Study Session Active */}
              {(activeCategoryId !== 'general' || activeStudySession) && (
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="truncate">
                      Área:{' '}
                      <strong className="text-indigo-600 dark:text-teal-400 font-medium">
                        {activeStudySession?.roadmap.disciplineTitle ||
                          getCategoryMeta(activeCategoryId).title}
                      </strong>
                    </span>
                    {activeCategoryId !== 'general' && (
                      <button
                        type="button"
                        onClick={() => setStudyGuideCategory(activeCategoryId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F4F6FB] dark:bg-[#0D142B] hover:bg-slate-200/70 dark:hover:bg-[#131C3A] border border-slate-200/80 dark:border-white/10 text-indigo-700 dark:text-teal-300 transition-colors whitespace-nowrap shrink-0"
                      >
                        <Compass className="w-3.5 h-3.5" />
                        <span>Ver roteiro</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* On-Demand Older Messages Loader */}
              {hasMoreOlderMessages && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={loadingOlderMessages}
                    onClick={() => void handleLoadOlderMessages()}
                    className="min-h-[36px] px-4 rounded-full bg-[#F4F6FB] dark:bg-[#0E162D] hover:bg-slate-200/70 dark:hover:bg-[#141F3D] border border-slate-200/80 dark:border-white/10 text-xs font-medium text-indigo-700 dark:text-teal-300 inline-flex items-center gap-2 transition-colors disabled:opacity-50"
                  >
                    {loadingOlderMessages ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <History className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {loadingOlderMessages ? ui.loadingOlderMessages : ui.loadOlderMessages}
                    </span>
                  </button>
                </div>
              )}

              {messages.map((msg) => (
                <MessageBubble
                  key={msg.id}
                  uid={user.uid}
                  messageId={msg.id}
                  role={msg.role}
                  content={msg.content}
                  isSpeaking={isAudioPlaying && speakingMessageId === msg.id}
                  onSpeak={(text, id) => void handleSpeakText(text, id)}
                  onStopSpeak={handleStopSpeaking}
                  onIllustrate={(text) => void handleIllustrateMessage(msg.id, text)}
                  isIllustrating={illustratingMessageId === msg.id}
                  onUseImageAsReference={(item, prompt) =>
                    void handleUseGeneratedImageAsReference(item, prompt)
                  }
                  onRegenerateAiImage={(meta) =>
                    void handleGenerateAiImage(meta.prompt, {
                      style: meta.style,
                      aspectRatio: meta.aspectRatio,
                      resolution: meta.resolution,
                      provider: meta.provider,
                      count: meta.count,
                      skipUserSave: true,
                    })
                  }
                  onDeleteAiImageBatch={(batchId) => void handleDeleteGeneratedImageBatch(batchId)}
                  onRegenerateAiVideo={(meta) =>
                    void handleGenerateAiVideo(meta.prompt, {
                      aspectRatio: meta.aspectRatio,
                      duration: meta.duration,
                      resolution: meta.resolution,
                      skipUserSave: true,
                    })
                  }
                  onExportPdf={(text) => void handleExportMessagePdf(text)}
                  onPreviewPdf={(payload) => setPdfPreviewState(payload)}
                />
              ))}

              {pendingUserMessage &&
                (!pendingUserMessageId || !messages.some((m) => m.id === pendingUserMessageId)) && (
                  <MessageBubble uid={user.uid} role="user" content={pendingUserMessage} />
                )}

              {(isGenerating ||
                (generatingAiVideo &&
                  (!activeVideoConvIdRef.current ||
                    activeVideoConvIdRef.current === activeConversationId))) &&
                !streamingContent && (
                <div className="w-full py-1 luc-animate-in">
                  <div className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200">
                    <LucLogo size={18} className="shrink-0" />
                    <div className="flex items-center gap-1" aria-hidden="true">
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 luc-thinking-dot" />
                      <span className="w-1.5 h-1.5 rounded-full bg-teal-400 luc-thinking-dot" />
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 luc-thinking-dot" />
                    </div>
                    <span className="text-xs sm:text-sm font-medium">
                      {generatingAiVideo
                        ? `${aiVideoStage || ui.generatingVideo} (${
                            typeof aiVideoProgress === 'number'
                              ? `${aiVideoProgress}% · `
                              : ''
                          }${aiVideoElapsedSec}s)`
                        : generatingAiImages
                          ? `A gerar ${aiImageCount} ${aiImageCount === 1 ? 'imagem com IA' : 'imagens com IA'} (${aiImageElapsedSec}s)...`
                          : generatingPdf
                            ? 'A estruturar e gerar documento PDF...'
                            : generatingVisual
                              ? ui.generatingVisual
                              : ui.thinking}
                    </span>
                  </div>
                </div>
              )}

              {streamingContent && (
                <MessageBubble role="model" content={streamingContent} isStreaming />
              )}

              {/* Progressive Study Sequence Controls */}
              {activeStudySession && !isGenerating && !chatError && (
                <div className="rounded-2xl bg-white dark:bg-[#0D142B] border border-teal-500/30 p-4 space-y-3 shadow-xs dark:shadow-none">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      {ui.studyOrientation} ·{' '}
                      <strong className="text-teal-700 dark:text-teal-300 font-medium">
                        {activeStudySession.roadmap.disciplineTitle}
                      </strong>
                    </span>
                    {currentStudyIndex >= 0 && (
                      <span className="tabular-nums">
                        Tema {currentStudyIndex + 1} de {flatStudySequence.length}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        setStudyGuideCategory(activeStudySession.roadmap.categoryId)
                      }
                      className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-[#070B19] hover:bg-slate-200 dark:hover:bg-[#111936] border border-slate-200 dark:border-white/12 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <Compass className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                      <span>Escolher outro tema</span>
                    </button>

                    {nextStudyItem ? (
                      <button
                        type="button"
                        onClick={() =>
                          handleStartStudySubtopic(
                            activeStudySession.roadmap,
                            nextStudyItem.module,
                            nextStudyItem.subtopic
                          )
                        }
                        className="flex-1 min-w-0 min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white text-xs sm:text-sm font-semibold shadow-lg shadow-violet-950/30 transition-all inline-flex items-center justify-center gap-2"
                      >
                        <span className="truncate">
                          Continuar sequência: {nextStudyItem.subtopic.title}
                        </span>
                        <ArrowRight className="w-4 h-4 shrink-0" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setStudyGuideCategory(activeStudySession.roadmap.categoryId)
                        }
                        className="flex-1 min-w-0 min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white text-xs sm:text-sm font-semibold transition-all inline-flex items-center justify-center gap-2"
                      >
                        <span>Sequência concluída · Explorar outro nível</span>
                        <ArrowRight className="w-4 h-4 shrink-0" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {chatError && (
                <div
                  role="alert"
                  className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs sm:text-sm text-rose-800 dark:text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <span>{chatError}</span>
                  {lastFailedRequest && (
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => {
                        setGeminiCooldownUntil(0);
                        if (lastFailedRequest.kind === 'image') {
                          void handleGenerateAiImage(lastFailedRequest.prompt, {
                            ...lastFailedRequest.imageConfig,
                            skipUserSave: lastFailedRequest.userMessageSaved,
                            targetConvId: lastFailedRequest.conversationId,
                          });
                          return;
                        }
                        void handleSendMessage(lastFailedRequest.prompt, {
                          skipUserSave: lastFailedRequest.userMessageSaved,
                          targetConvId: lastFailedRequest.conversationId,
                          studyLesson: lastFailedRequest.studyLesson,
                          categoryIdOverride: lastFailedRequest.categoryId,
                          attachmentsOverride: lastFailedRequest.attachments,
                        });
                      }}
                      className="shrink-0 min-h-[38px] px-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 self-start sm:self-auto"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Tentar novamente</span>
                    </button>
                  )}
                </div>
              )}

              <div ref={messagesEndRef} className="h-6 sm:h-8 shrink-0" />
            </div>
          )}
        </main>

        {/* Floating Capsule Bottom Composer */}
        <footer className="shrink-0 bg-gradient-to-t from-white via-white/95 dark:from-[#060914] dark:via-[#060914]/96 to-transparent px-3 sm:px-6 lg:px-10 pt-2 pb-[max(0.85rem,env(safe-area-inset-bottom))] z-20">
          {!voicePanelOpen && isAudioPlaying && (
            <div className="w-full max-w-4xl xl:max-w-5xl mx-auto mb-2 px-3 py-1.5 rounded-full bg-[#F4F6FB] dark:bg-[#0E162D] border border-indigo-200/80 dark:border-teal-500/35 flex items-center justify-between gap-2 text-xs shadow-xs">
              <span className="text-indigo-700 dark:text-teal-300 font-medium truncate pl-1">
                LUC AI a reproduzir resposta em áudio...
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {ttsAudio.hasLastSpeech() && (
                  <button
                    type="button"
                    onClick={async () => {
                      const token = await user.getIdToken();
                      void ttsAudio.replay(token);
                    }}
                    className="min-h-[30px] px-2.5 rounded-full bg-white dark:bg-white/6 hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Repetir</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleStopSpeaking}
                  className="min-h-[30px] px-2.5 rounded-full bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-200 inline-flex items-center gap-1"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Parar</span>
                </button>
              </div>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".txt,.md,.markdown,.csv,.json,.js,.jsx,.ts,.tsx,.py,.java,.c,.cpp,.h,.cs,.go,.rs,.rb,.php,.html,.css,.scss,.xml,.sql,.yml,.yaml,.log,.pdf,application/pdf,text/*"
            onChange={(e) => {
              void handleFilesSelected(e.target.files, 'file');
              e.target.value = '';
            }}
            className="hidden"
          />

          <input
            ref={imageInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/jpg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            onChange={(e) => {
              void handleFilesSelected(e.target.files, 'image');
              e.target.value = '';
            }}
            className="hidden"
          />

          {!isOnline && (
            <div className="w-full max-w-4xl xl:max-w-5xl mx-auto mb-2">
              {offlineLimitReached ? (
                <div
                  role="status"
                  className="rounded-2xl bg-amber-500/12 border border-amber-500/35 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-100 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="leading-snug">
                      <strong>Limite offline atingido (0 de {MAX_OFFLINE_QUESTIONS}).</strong> As tuas conversas estão guardadas localmente e serão sincronizadas assim que a Internet regressar.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOfflineModalOpen(true)}
                    className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-semibold shrink-0"
                  >
                    Ver estado
                  </button>
                </div>
              ) : (
                <div
                  role="status"
                  className="rounded-2xl bg-[#F4F6FB] dark:bg-[#0D142B] border border-amber-500/35 px-3.5 py-2 text-xs text-slate-700 dark:text-slate-200 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Cpu className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="truncate font-medium">
                      {localAiStatus.downloadedModelKey ? (
                        <>
                          Luc AI Offline Mode ·{' '}
                          <strong className="tabular-nums text-amber-700 dark:text-amber-300">
                            {offlineRemaining} de {MAX_OFFLINE_QUESTIONS}
                          </strong>{' '}
                          perguntas disponíveis · {LOCAL_AI_MODELS[localAiStatus.downloadedModelKey].shortLabel}
                        </>
                      ) : (
                        <>
                          Sem ligação à Internet ·{' '}
                          <strong className="text-amber-700 dark:text-amber-300">
                            Modelo offline não instalado
                          </strong>{' '}
                          (IA local indisponível até transferência online)
                        </>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center gap-1" aria-hidden="true">
                      {Array.from({ length: MAX_OFFLINE_QUESTIONS }).map((_, idx) => (
                        <span
                          key={idx}
                          className={`w-2.5 h-1.5 rounded-full transition-colors ${
                            idx < offlineRemaining
                              ? 'bg-amber-500 dark:bg-amber-400'
                              : 'bg-slate-300 dark:bg-white/15'
                          }`}
                        />
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setOfflineModalOpen(true)}
                      className="text-[11px] font-semibold text-indigo-600 dark:text-teal-300 hover:underline"
                    >
                      IA Offline
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendMessage();
            }}
            className="w-full max-w-4xl xl:max-w-5xl mx-auto"
          >
            <div
              className="relative rounded-[28px] bg-[#F3F5FA] dark:bg-[#0E162D] border border-slate-200/90 dark:border-white/12 focus-within:border-indigo-400/75 dark:focus-within:border-indigo-400/65 shadow-[0_4px_20px_rgba(15,23,42,0.06)] dark:shadow-[0_14px_38px_rgba(2,6,23,0.68)] px-2 sm:px-2.5 py-1.5 transition-all"
              onDragOver={(e) => {
                if (e.dataTransfer?.types?.includes('Files')) {
                  e.preventDefault();
                }
              }}
              onDrop={(e) => {
                if (e.dataTransfer?.files?.length) {
                  e.preventDefault();
                  void handleFilesSelected(e.dataTransfer.files, 'file');
                }
              }}
            >
              {/* Attached Images & Files Preview Strip Inside Capsule */}
              {attachments.length > 0 && (
                <div className="flex flex-wrap items-end gap-2.5 px-2 pt-2 pb-3 mb-1.5 border-b border-slate-200/80 dark:border-white/8">
                  {attachments.map((att) =>
                    att.kind === 'image' && att.previewUrl ? (
                      <div
                        key={att.id}
                        className="relative group rounded-2xl overflow-hidden bg-white dark:bg-[#070B19] border border-slate-200/90 dark:border-white/15 shadow-xs"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            const imageAtts = attachments.filter(
                              (a) => a.kind === 'image' && a.previewUrl
                            );
                            const idx = imageAtts.findIndex((a) => a.id === att.id);
                            setComposerLightboxIdx(idx >= 0 ? idx : 0);
                          }}
                          aria-label={`Ampliar ${att.name}`}
                          className="block focus:outline-none"
                        >
                          <img
                            src={att.previewUrl}
                            alt={att.name}
                            className="h-24 sm:h-28 w-auto max-w-[180px] object-cover block rounded-2xl transition-transform duration-150 group-hover:scale-[1.02]"
                          />
                          <span className="pointer-events-none absolute bottom-1.5 left-1.5 opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded-lg bg-black/65 text-white">
                            <Maximize2 className="w-3 h-3" />
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveAttachment(att.id)}
                          aria-label={`Remover ${att.name}`}
                          className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/65 hover:bg-rose-600 text-white flex items-center justify-center transition-colors shadow-sm"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div
                        key={att.id}
                        className="relative group flex items-center gap-2 rounded-xl bg-white dark:bg-[#070B19] border border-slate-200 dark:border-white/12 p-1.5 pr-7 max-w-[210px]"
                      >
                        <div className="w-9 h-9 rounded-lg bg-teal-500/15 border border-teal-400/25 flex items-center justify-center shrink-0">
                          <FileText className="w-4 h-4 text-teal-600 dark:text-teal-300" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                            {att.name}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                            Ficheiro ·{' '}
                            {att.size < 1024
                              ? `${att.size} B`
                              : att.size < 1024 * 1024
                                ? `${Math.round(att.size / 1024)} KB`
                                : `${(att.size / (1024 * 1024)).toFixed(1)} MB`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveAttachment(att.id)}
                          aria-label={`Remover ${att.name}`}
                          className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-200 dark:bg-white/10 hover:bg-rose-500/80 text-slate-700 dark:text-slate-200 hover:text-white flex items-center justify-center transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    )
                  )}
                </div>
              )}

              <ImageLightboxModal
                images={attachments
                  .filter((a): a is ComposerAttachment & { previewUrl: string } =>
                    a.kind === 'image' && Boolean(a.previewUrl)
                  )
                  .map(
                    (a): LightboxImageItem => ({
                      id: a.id,
                      src: a.previewUrl,
                      name: a.name,
                      mimeType: a.mimeType,
                    })
                  )}
                activeIndex={composerLightboxIdx}
                onChangeIndex={setComposerLightboxIdx}
                onClose={() => setComposerLightboxIdx(null)}
              />

              {/* Integrated Real AI Image Generation Studio */}
              {!voicePanelOpen && imageMode && (
                <div className="px-1 pt-1 pb-2">
                  <AiImageStudioPanel
                    prompt={inputText}
                    onChangePrompt={setInputText}
                    promptDetails={promptDetails}
                    onChangePromptDetails={setPromptDetails}
                    enhancingPrompt={enhancingPrompt}
                    onEnhancePrompt={() => void handleEnhanceImagePrompt()}
                    style={aiImageStyle}
                    onChangeStyle={setAiImageStyle}
                    aspectRatio={aiImageAspect}
                    onChangeAspectRatio={setAiImageAspect}
                    resolution={aiImageResolution}
                    onChangeResolution={setAiImageResolution}
                    count={aiImageCount}
                    onChangeCount={setAiImageCount}
                    highQuality={aiImageHighQuality}
                    onChangeHighQuality={setAiImageHighQuality}
                    availableProviders={availableImageProviders}
                    provider={aiImageProvider}
                    onChangeProvider={setAiImageProvider}
                    openAiStatus={openAiImageStatus}
                    referenceImage={aiRefImage}
                    onPickReferenceFile={(file) => void handlePickAiReferenceFile(file)}
                    onRemoveReferenceImage={() => {
                      setAiRefImage(null);
                      setAiRightsConfirmed(false);
                    }}
                    rightsConfirmed={aiRightsConfirmed}
                    onChangeRightsConfirmed={setAiRightsConfirmed}
                    isGenerating={generatingAiImages}
                    progressElapsedSeconds={aiImageElapsedSec}
                    usage={aiImageUsage}
                    onGenerate={() => void handleGenerateAiImage()}
                    onCancelGeneration={handleStopGeneration}
                    onClose={() => setImageMode(false)}
                  />
                </div>
              )}

              {/* Integrated Real AI Video Generation Studio */}
              {!voicePanelOpen && videoMode && (
                <div className="px-1 pt-1 pb-2">
                  <AiVideoStudioPanel
                    prompt={inputText}
                    onChangePrompt={setInputText}
                    aspectRatio={aiVideoAspect}
                    onChangeAspectRatio={setAiVideoAspect}
                    duration={aiVideoDuration}
                    onChangeDuration={setAiVideoDuration}
                    resolution={aiVideoResolution}
                    onChangeResolution={setAiVideoResolution}
                    referenceImage={aiVideoRefImage}
                    onPickReferenceFile={(file) => void handlePickAiVideoReferenceFile(file)}
                    onRemoveReferenceImage={() => {
                      setAiVideoRefImage(null);
                      setAiVideoRightsConfirmed(false);
                    }}
                    rightsConfirmed={aiVideoRightsConfirmed}
                    onChangeRightsConfirmed={setAiVideoRightsConfirmed}
                    isGenerating={generatingAiVideo}
                    jobStatus={aiVideoJobStatus}
                    progressPercent={aiVideoProgress}
                    progressStage={aiVideoStage}
                    canCancel={aiVideoCanCancel}
                    elapsedSeconds={aiVideoElapsedSec}
                    failedError={aiVideoFailedJob}
                    usage={aiVideoUsage}
                    videoConfigured={health.checking || Boolean(health.videoGenerationConfigured)}
                    videoProvider={videoProviders.find((p) => p.configured) ?? videoProviders[0] ?? null}
                    onGenerate={() => void handleGenerateAiVideo()}
                    onCancelGeneration={() => void handleCancelAiVideo()}
                    onRetryGeneration={
                      aiVideoFailedJob
                        ? () => void handleRetryAiVideoJob(aiVideoFailedJob.jobId)
                        : undefined
                    }
                    onClose={() => setVideoMode(false)}
                  />
                </div>
              )}

              {/* Tools & Attachments Popover Menu (Triggered by '+' button) */}
              {toolsMenuOpen && (
                <div
                  ref={toolsMenuRef}
                  role="menu"
                  aria-label={ui.toolsLabel}
                  className="absolute left-1 bottom-[60px] w-64 rounded-2xl bg-white dark:bg-[#0E162D] border border-slate-200/90 dark:border-white/14 shadow-2xl p-1.5 z-30 luc-animate-in"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                    disabled={isGenerating || healthExplicitlyMissingKey}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors disabled:opacity-40"
                  >
                    <Paperclip className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />
                    <span>Anexar ficheiros</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      imageInputRef.current?.click();
                    }}
                    disabled={isGenerating || healthExplicitlyMissingKey}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors disabled:opacity-40"
                  >
                    <ImageIcon className="w-4 h-4 text-teal-600 dark:text-teal-300 shrink-0" />
                    <span>Adicionar imagens</span>
                  </button>

                  <div className="my-1 h-px bg-slate-200/70 dark:bg-white/8" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setVideoMode(false);
                      setImageMode((prev) => !prev);
                      setToolsMenuOpen(false);
                      setTimeout(() => textareaRef.current?.focus(), 40);
                    }}
                    disabled={isGenerating || (!health.checking && health.ok && !health.imageGenerationConfigured)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center justify-between gap-2 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors disabled:opacity-40"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Sparkles className="w-4 h-4 text-indigo-600 dark:text-violet-300 shrink-0" />
                      <span>{ui.createImage}</span>
                    </span>
                    {imageMode && (
                      <span className="text-[10px] font-semibold text-teal-600 dark:text-teal-300">
                        Ativo
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setImageMode(false);
                      setVideoMode((prev) => !prev);
                      setToolsMenuOpen(false);
                      setTimeout(() => textareaRef.current?.focus(), 40);
                    }}
                    disabled={isGenerating || healthExplicitlyMissingKey}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center justify-between gap-2 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors disabled:opacity-40"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Film className="w-4 h-4 text-teal-600 dark:text-teal-300 shrink-0" />
                      <span>{ui.createVideo}</span>
                    </span>
                    {videoMode && (
                      <span className="text-[10px] font-semibold text-teal-600 dark:text-teal-300">
                        Ativo
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      setStudiesHubOpen(true);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                  >
                    <GraduationCap className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                    <span>Roteiro de estudos</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      setImageMode(false);
                      setVideoMode(false);
                      if (!inputText.trim()) {
                        setInputText('Cria um documento PDF estruturado sobre ');
                      }
                      setTimeout(() => textareaRef.current?.focus(), 40);
                    }}
                    disabled={isGenerating || healthExplicitlyMissingKey}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors disabled:opacity-40"
                  >
                    <FileDown className="w-4 h-4 text-indigo-600 dark:text-indigo-300 shrink-0" />
                    <span>Criar documento PDF</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      setWorkspaceModalOpen(true);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                  >
                    <Mail className="w-4 h-4 text-teal-600 dark:text-teal-300 shrink-0" />
                    <span>Google Workspace</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleStartTranslationFocus}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                  >
                    <Languages className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                    <span>Tradução rápida</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const next = !voiceOutputEnabled;
                      setVoiceOutputEnabled(next);
                      handleUpdateSettings({
                        ...settings,
                        voice: { ...settings.voice, autoPlayResponses: next },
                      });
                      if (!next) handleStopSpeaking();
                      setToolsMenuOpen(false);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/8 text-left flex items-center justify-between gap-2 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      {voiceOutputEnabled ? (
                        <Volume2 className="w-4 h-4 text-teal-600 shrink-0" />
                      ) : (
                        <VolumeX className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span>Leitura automática em voz</span>
                    </span>
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                      {voiceOutputEnabled ? 'On' : 'Off'}
                    </span>
                  </button>
                </div>
              )}

              {/* Single Clean Floating Capsule Row: + | Input | Mic | Voice/Send */}
              <div className="flex items-end gap-1">
                <button
                  type="button"
                  onClick={() => setToolsMenuOpen((prev) => !prev)}
                  disabled={isGenerating || !isOnline || (isOnline && healthExplicitlyMissingKey)}
                  aria-label="Adicionar anexos e ferramentas"
                  aria-expanded={toolsMenuOpen}
                  title={!isOnline ? 'Ferramentas avançadas requerem ligação à Internet' : 'Anexos, imagem IA, vídeo IA e ferramentas'}
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors disabled:opacity-40 ${
                    toolsMenuOpen || imageMode || videoMode
                      ? 'bg-indigo-100 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-200'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-white/10'
                  }`}
                >
                  <Plus className="w-5 h-5" strokeWidth={2} />
                </button>

                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onFocus={() => {
                    if (messages.length > 0) {
                      setTimeout(() => {
                        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
                      }, 220);
                    }
                  }}
                  onPaste={(e) => {
                    const items = Array.from(e.clipboardData?.items ?? []);
                    const pastedImages = items
                      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
                      .map((it) => it.getAsFile())
                      .filter((f): f is File => Boolean(f));
                    if (pastedImages.length > 0) {
                      e.preventDefault();
                      void handleFilesSelected(pastedImages, 'image');
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (canSend) void handleSendMessage();
                    }
                  }}
                  placeholder={
                    isOnline && healthExplicitlyMissingKey
                      ? 'Configura GEMINI_API_KEY para enviar mensagens...'
                      : offlineLimitReached
                        ? 'Limite de 5 perguntas offline atingido. Liga-te à Internet para continuar...'
                        : !isOnline
                          ? localAiStatus.downloadedModelKey
                            ? `Pergunta ao LUC AI offline (${offlineRemaining}/${MAX_OFFLINE_QUESTIONS} restantes)...`
                            : 'Modelo offline ainda não transferido — abre IA Offline quando estiveres online...'
                          : videoMode
                            ? ui.composerVideoPlaceholder
                            : imageMode
                              ? ui.composerImagePlaceholder
                              : attachments.length > 0
                                ? ui.composerAttachPlaceholder
                                : studyGuideCategory
                                  ? `Pergunta sobre ${getCategoryMeta(studyGuideCategory).title}...`
                                  : ui.composerPlaceholder
                  }
                  disabled={isGenerating || (isOnline && healthExplicitlyMissingKey) || offlineLimitReached}
                  maxLength={BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX}
                  aria-label="Caixa de mensagem"
                  className="flex-1 min-w-0 bg-transparent px-1.5 py-2 text-[15px] text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 resize-none focus:outline-none max-h-[144px] overflow-y-auto leading-6 disabled:opacity-60"
                />

                {settings.voice.voiceModeEnabled && (
                  <button
                    type="button"
                    onClick={() => {
                      handleStopSpeaking();
                      setStudyGuideCategory(null);
                      setVoicePanelOpen(true);
                    }}
                    disabled={!isOnline || (isOnline && healthExplicitlyMissingKey)}
                    aria-label={ui.voiceMode}
                    title={!isOnline ? 'Modo de voz em tempo real requer ligação à Internet' : 'Ditar ou conversar por voz com o LUC AI'}
                    className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors disabled:opacity-40 ${
                      voicePanelOpen
                        ? 'bg-teal-500/20 text-teal-700 dark:text-teal-300'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-white/10'
                    }`}
                  >
                    <Mic className="w-[19px] h-[19px]" strokeWidth={1.9} />
                  </button>
                )}

                {isGenerating ? (
                  <button
                    type="button"
                    onClick={handleStopGeneration}
                    aria-label={ui.stopGeneration}
                    title={ui.stopGeneration}
                    className="w-10 h-10 rounded-full bg-gradient-to-tr from-[#4F46E5] to-[#0D9488] hover:from-indigo-500 hover:to-teal-500 text-white shadow-md flex items-center justify-center shrink-0 transition-all active:scale-95"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                  </button>
                ) : canSend ? (
                  <button
                    type="submit"
                    aria-label={ui.sendMessage}
                    title={ui.sendMessage}
                    className="w-10 h-10 rounded-full bg-gradient-to-tr from-[#4F46E5] to-[#0D9488] hover:from-indigo-500 hover:to-teal-500 text-white shadow-md shadow-indigo-900/20 flex items-center justify-center shrink-0 transition-all active:scale-95"
                  >
                    <ArrowUp className="w-[18px] h-[18px]" strokeWidth={2.4} />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (isOnline && settings.voice.voiceModeEnabled) {
                        handleStopSpeaking();
                        setStudyGuideCategory(null);
                        setVoicePanelOpen(true);
                      } else {
                        textareaRef.current?.focus();
                      }
                    }}
                    disabled={!isOnline || (isOnline && healthExplicitlyMissingKey)}
                    aria-label={settings.voice.voiceModeEnabled ? ui.voiceMode : ui.sendMessage}
                    title={
                      !isOnline
                        ? 'Escreve uma pergunta para enviar offline'
                        : settings.voice.voiceModeEnabled
                          ? 'Conversa por voz em tempo real'
                          : ui.sendMessage
                    }
                    className="w-10 h-10 rounded-full bg-gradient-to-tr from-[#4F46E5] to-[#0D9488] hover:from-indigo-500 hover:to-teal-500 text-white shadow-md shadow-indigo-900/20 flex items-center justify-center shrink-0 transition-all active:scale-95 disabled:opacity-40 disabled:shadow-none"
                  >
                    <AudioLines className="w-[18px] h-[18px]" strokeWidth={2.1} />
                  </button>
                )}
              </div>
            </div>
          </form>
        </footer>
      </div>

      {voicePanelOpen && (
        <VoiceConversationPanel
          user={user}
          categoryId={activeCategoryId}
          categoryTitle={getCategoryMeta(activeCategoryId).title}
          preferredLanguage={
            settings.responseLanguage === 'auto' ? preferredLanguage : settings.responseLanguage
          }
          voiceName={settings.voice.voiceName}
          speechRate={settings.voice.speechRate}
          recentContext={messages
            .slice(-8)
            .map((m) => `${m.role === 'user' ? 'Utilizador' : 'LUC AI'}: ${m.content.slice(0, 260)}`)
            .join('\n')}
          onSaveVoiceTurn={handleSaveVoiceTurn}
          onContinueByText={() => {
            setVoicePanelOpen(false);
            setTimeout(() => textareaRef.current?.focus(), 60);
          }}
          onClose={() => setVoicePanelOpen(false)}
        />
      )}

      <SettingsModal
        isOpen={settingsOpen}
        initialTab={settingsTab}
        user={user}
        userDisplayName={userDisplayName}
        settings={settings}
        activeMessagesMap={activeMessagesMap}
        onUpdateSettings={handleUpdateSettings}
        onProfileDisplayNameUpdated={(newName) => setLocalDisplayName(newName)}
        onRequestSignOut={() => setSignOutModalOpen(true)}
        onClearActiveStateAfterDeleteAll={() => {
          setConversations([]);
          setActiveConversationId(null);
          setOlderMessages([]);
          setLatestMessages([]);
          setDraftConversationId(createNewConversationId());
        }}
        onSyncPendingNow={runPendingSync}
        isSyncingPending={isSyncingOffline}
        onClose={() => setSettingsOpen(false)}
      />

      <OfflineModelModal
        isOpen={offlineModalOpen}
        uid={user.uid}
        onSyncPendingNow={runPendingSync}
        isSyncingPending={isSyncingOffline}
        onClose={() => setOfflineModalOpen(false)}
      />

      <StudiesHubModal
        isOpen={studiesHubOpen}
        completedTopicIds={completedTopicIds}
        onSelectStudyCategory={(catId) => handleSelectFeatureCategory(catId)}
        onClose={() => setStudiesHubOpen(false)}
      />

      <LibraryModal
        isOpen={libraryOpen}
        uid={user.uid}
        conversations={conversations}
        activeMessagesMap={activeMessagesMap}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
        onClose={() => setLibraryOpen(false)}
      />

      <ImagesGalleryModal
        isOpen={imagesGalleryOpen}
        uid={user.uid}
        conversations={conversations}
        activeMessagesMap={activeMessagesMap}
        cloudImageRecords={mergedCloudImageRecords}
        onDeleteCloudImageRecord={(batchId) =>
          void handleDeleteGeneratedImageBatch(batchId)
        }
        onSelectConversation={handleSelectConversation}
        onStartImageCreation={handleActivateImageCreation}
        onUseImageAsReference={(item, prompt) =>
          void handleUseGeneratedImageAsReference(item, prompt)
        }
        onClose={() => setImagesGalleryOpen(false)}
      />

      <VideosSectionModal
        isOpen={videosGalleryOpen}
        uid={user.uid}
        onSelectConversation={handleSelectConversation}
        onStartVideoCreation={handleActivateVideoCreation}
        onClose={() => setVideosGalleryOpen(false)}
      />

      <ConfirmSignOutModal
        isOpen={signOutModalOpen}
        userEmail={user.email ?? ''}
        isSigningOut={isSigningOut}
        onCancel={() => setSignOutModalOpen(false)}
        onConfirm={handleConfirmSignOut}
      />

      <InstallAppModal
        isOpen={installModalOpen}
        onClose={() => setInstallModalOpen(false)}
      />

      <PdfPreviewModal
        isOpen={Boolean(pdfPreviewState)}
        documentData={pdfPreviewState?.documentData ?? null}
        pdfBlob={pdfPreviewState?.blob ?? null}
        pdfBytes={pdfPreviewState?.bytes ?? null}
        pageCount={pdfPreviewState?.pageCount ?? 1}
        fileName={pdfPreviewState?.fileName ?? 'documento-luc-ai.pdf'}
        onClose={() => setPdfPreviewState(null)}
      />

      <WorkspaceHubModal
        isOpen={workspaceModalOpen}
        onClose={() => setWorkspaceModalOpen(false)}
      />
    </div>
  );
}
