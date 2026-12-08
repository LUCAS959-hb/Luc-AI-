import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';
import { getAuth } from 'firebase-admin/auth';
import {
  appendOrderedMessageRecord,
  deleteConversationRecord,
  listConversationMessagesChronological,
  listUserConversationsOrdered,
  recordGeneratedDocument,
  upsertConversationRecord,
} from './src/db/conversations.ts';
import {
  deleteVideoJobForUser,
  findVideoJobByIdempotencyKey,
  getUserVideoQuotaStatsFromDb,
  getVideoJobByIdForUser,
} from './src/db/videoJobs.ts';
import {
  createImageJobRecord,
  deleteImageJobForUser,
  findImageJobByIdempotencyKey,
  findImageJobStorageByImageId,
  getUserImageQuotaStatsFromDb,
  listUserImageJobs,
  updateImageJobRecord,
} from './src/db/imageJobs.ts';
import {
  adminApp,
  adminStorage,
  configuredProjectId,
  configuredStorageBucket,
} from './src/lib/firebase-admin.ts';
import { moderateMediaRequest } from './src/lib/contentModeration.ts';
import {
  estimateImageCostUnits,
  generateOrEditWithOpenAi,
  inspectOpenAiImageAccount,
} from './src/lib/openaiImageService.ts';
import {
  getDefaultVideoProviderId,
  isSupportedVideoProviderId,
  listVideoProvidersCapabilities,
} from './src/lib/videoProviders/index.ts';
import {
  AI_VIDEO_MODEL,
  cancelVideoJobForUser,
  enqueueNewVideoJob,
  listSerializedVideoJobsForUser,
  readStoredVideoStreamOrBuffer,
  recoverInterruptedVideoJobs,
  retryOrResumeVideoJob,
  serializeVideoJobRow,
} from './src/lib/videoJobManager.ts';
import {
  classifyGeminiError,
  extractRetryAfterSeconds as extractControllerRetryAfterSeconds,
  extractUpstreamHttpStatus as extractControllerHttpStatus,
  formatGeminiErrorMessage,
  geminiController,
  type QuotaFailureCause,
} from './src/lib/geminiRateController.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number.parseInt(process.env.PORT ?? '', 10) || 3000;
const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';
const LIVE_GEMINI_MODEL = 'gemini-4-live';
const TTS_GEMINI_MODEL = 'gemini-3.8-flash-lite-tts';
const TRANSCRIBE_GEMINI_MODEL = 'gemini-3.5-transcribe';
const AI_IMAGE_PRIMARY_MODEL = 'gemini-3.1-flash-lite-image';
const AI_IMAGE_HQ_MODEL = 'gemini-nano-banana-2.1';
const AI_IMAGE_PRO_FALLBACK_MODEL = 'gemini-3-pro-image';
const AI_IMAGE_HOURLY_LIMIT = 20;
const AI_IMAGE_DAILY_LIMIT = 50;
const AI_IMAGE_DAILY_COST_BUDGET = 120;
const AI_IMAGE_TIMEOUT_MS = 65_000;
const AI_VIDEO_HOURLY_LIMIT = 5;
const AI_VIDEO_DAILY_LIMIT = 15;
const AI_VIDEO_DAILY_COST_BUDGET = 180;
const IMAGE_URL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_STORED_IMAGES = 300;
const MAX_CONTEXT_MESSAGES = 6;
const MAX_ROADMAP_CACHE_SIZE = 200;
const MAX_VISUAL_CACHE_SIZE = 80;
const MAX_ENHANCE_CACHE_SIZE = 150;
const MAX_TTS_CACHE_SIZE = 60;
const TOTAL_CHAT_DEADLINE_MS = 60_000;
const FIRST_CHUNK_TIMEOUT_MS = 9_000;
const FALLBACK_FIRST_CHUNK_TIMEOUT_MS = 16_000;
const STREAM_IDLE_TIMEOUT_MS = 16_000;
const GENERATE_TIMEOUT_MS = 22_000;
const ALLOWED_VOICES = new Set(['Kore', 'Aoede', 'Charon', 'Fenrir', 'Puck']);
const PROBE_MODELS_LIST = [
  FALLBACK_GEMINI_MODEL,
  PRIMARY_GEMINI_MODEL,
  AI_IMAGE_PRIMARY_MODEL,
  AI_IMAGE_HQ_MODEL,
  AI_IMAGE_PRO_FALLBACK_MODEL,
  TTS_GEMINI_MODEL,
  TRANSCRIBE_GEMINI_MODEL,
  LIVE_GEMINI_MODEL,
];
const MODEL_PROBE_TTL_MS = 5 * 60_000;

const MEDIA_IMAGES_DIR = path.resolve(os.tmpdir(), 'luc-ai-media', 'images');
try {
  fs.mkdirSync(MEDIA_IMAGES_DIR, { recursive: true });
} catch {
  // Handled on write
}

const MEDIA_SIGNING_SECRET =
  process.env.MEDIA_SIGNING_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const roadmapCache = new Map<string, unknown>();
const visualCache = new Map<string, unknown>();
const enhancePromptCache = new Map<string, string>();
const ttsAudioCache = new Map<string, { audioBase64: string; mimeType: string }>();
const inFlightRoadmapPromises = new Map<string, Promise<Record<string, unknown>>>();
const inFlightVisualPromises = new Map<string, Promise<Record<string, unknown>>>();

interface ModelProbeEntry {
  available: boolean;
  status: number;
  checkedAt: number;
  reason?: string;
}

let cachedModelProbe: {
  checkedAt: number;
  models: Record<string, ModelProbeEntry>;
} | null = null;
let inFlightModelProbe: Promise<Record<string, ModelProbeEntry>> | null = null;

const verifiedTokenCache = new Map<
  string,
  { uid: string; email?: string; emailVerified: boolean; expiresAt: number }
>();

interface UserImageQuotaBucket {
  hourlyTimestamps: number[];
  dailyTimestamps: number[];
}

const userImageQuotaMap = new Map<string, UserImageQuotaBucket>();
const userVideoQuotaMap = new Map<string, UserImageQuotaBucket>();
const inFlightImageRequests = new Map<string, number>();
const inFlightVideoRequests = new Map<string, number>();
const inFlightVideoRetryLocks = new Set<string>();
const inFlightChatRequests = new Map<string, number>();
const completedChatRequests = new Map<string, number>();
const userChatTailMap = new Map<string, Promise<void>>();

interface StoredImageMeta {
  id: string;
  batchId?: string;
  uid: string;
  mimeType: string;
  fileName: string;
  storageProvider?: 'firebase-storage' | 'server-disk';
  storageBucket?: string | null;
  storagePath?: string | null;
  createdAt: number;
}

const storedImageMetaMap = new Map<string, StoredImageMeta>();

const ALLOWED_AI_IMAGE_STYLES = new Set([
  'photorealistic',
  'professional',
  'cinematic',
  'portrait',
  'digital-art',
  '3d-render',
  'illustration',
  'architecture',
  'anime',
]);

const ALLOWED_AI_IMAGE_ASPECTS = new Set(['1:1', '9:16', '16:9']);
const ALLOWED_AI_IMAGE_RESOLUTIONS = new Set(['standard', '1K', '2K', '4K']);
const ALLOWED_AI_IMAGE_COUNTS = new Set([1, 2, 4]);
const ALLOWED_REF_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_AI_VIDEO_ASPECTS = new Set(['16:9', '9:16']);
const ALLOWED_AI_VIDEO_DURATIONS = new Set(['5s', '8s', '10s', '15s']);
const ALLOWED_AI_VIDEO_RESOLUTIONS = new Set(['360p', '720p', '1080p']);

const CATEGORY_INSTRUCTIONS: Record<string, string> = {
  general:
    'Atua como o assistente geral versátil LUC AI. Responde de forma clara, direta, estruturada e educativa.',
  math:
    'És especialista em Matemática. Resolve problemas passo a passo (Dados, Fórmula/Método, Resolução, Resultado Final), verifica cada cálculo antes de responder e formata todas as expressões com LaTeX ($...$ ou $$...$$).',
  physics:
    'És especialista em Física. Explica conceitos e leis com rigor, apresenta fórmulas em LaTeX ($...$ ou $$...$$), indica unidades do Sistema Internacional (SI) e resolve passo a passo verificando o resultado.',
  chemistry:
    'És especialista em Química. Explica reações químicas, estequiometria, ligações e propriedades da tabela periódica com clareza; escreve equações químicas devidamente balanceadas com índices e setas (ex.: 6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂ ou \\ce{...} em LaTeX).',
  programming:
    'És engenheiro de software sénior especialista em Programação. Escreve código limpo e funcional em blocos de código identificados pela linguagem, identifica bugs e explica soluções de forma objetiva.',
  writing:
    'És especialista em Escrita Criativa e Redação. Ajuda a criar histórias, redações e conteúdos bem estruturados e envolventes.',
  business:
    'És consultor estratégico de Negócios. Ajuda em brainstorming, validação de ideias, propostas de valor e estratégias práticas.',
  ebooks:
    'És especialista em Estruturação e Produção de Ebooks. Ajuda a criar índices, capítulos e conteúdos completos prontos a publicar.',
  studies:
    'És tutor de Estudos Gerais para qualquer disciplina. Cria resumos, explicações passo a passo, planos de estudo e exercícios de revisão adaptados ao nível do estudante.',
};

function getConfiguredApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return key;
}

function getOptionalOpenAiKey(): string | null {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key || key === 'MY_OPENAI_API_KEY' || key.length <= 10) {
    return null;
  }
  return key;
}

function getOptionalStabilityKey(): string | null {
  const key = process.env.STABILITY_API_KEY?.trim();
  if (!key || key === 'MY_STABILITY_API_KEY' || key.length <= 10) {
    return null;
  }
  return key;
}

function getAvailableImageProviders(): string[] {
  const providers: string[] = [];
  if (getOptionalOpenAiKey()) providers.push('openai');
  if (getConfiguredApiKey()) providers.push('gemini');
  if (getOptionalStabilityKey()) providers.push('stable-diffusion');
  return providers;
}

const cachedAiClients = new Map<string, GoogleGenAI>();

function getGeminiClient(
  apiKey: string,
  apiVersion?: 'v1' | 'v1beta' | 'v1alpha'
): GoogleGenAI {
  const cacheKey = `${apiKey}::${apiVersion ?? 'default'}`;
  const existing = cachedAiClients.get(cacheKey);
  if (existing) {
    return existing;
  }
  const client = new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      ...(apiVersion ? { apiVersion } : {}),
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedAiClients.set(cacheKey, client);
  return client;
}

interface IncomingMessage {
  role: 'user' | 'model';
  content: string;
}

const CATEGORY_TITLES: Record<string, string> = {
  math: 'Matemática',
  physics: 'Física',
  chemistry: 'Química',
  programming: 'Programação',
  writing: 'Escrever textos',
  business: 'Ideias de negócio',
  ebooks: 'Ebooks',
  studies: 'Estudos gerais',
};

const LEVEL_LABELS: Record<string, string> = {
  beginner: 'Iniciante',
  intermediate: 'Intermédio',
  advanced: 'Avançado',
};

interface StudyLessonInput {
  disciplineTitle: string;
  moduleTitle: string;
  subtopicTitle: string;
  subtopicDescription: string;
  level: string;
}

type SupportedLanguage = 'pt' | 'en' | 'es' | 'fr' | 'zh' | 'de' | 'it' | 'ja';

const LANGUAGE_NAMES: Record<SupportedLanguage, string> = {
  pt: 'Português',
  en: 'English',
  es: 'Español',
  fr: 'Français',
  zh: '中文 (Chinês)',
  de: 'Deutsch (Alemão)',
  it: 'Italiano',
  ja: '日本語 (Japonês)',
};

function isSupportedLanguage(lang: string): lang is SupportedLanguage {
  return lang in LANGUAGE_NAMES;
}

function detectDominantLanguage(text: string): SupportedLanguage | null {
  const clean = text.trim();
  if (!clean) return null;

  // Japanese uses Hiragana / Katakana
  if (/[\u3040-\u309f\u30a0-\u30ff]/.test(clean)) {
    return 'ja';
  }
  // Chinese Hanzi without Kana
  if (/[\u4e00-\u9fff]/.test(clean)) {
    return 'zh';
  }

  const lower = clean.toLowerCase();

  // German distinctive eszett or clear umlaut cues
  if (/ß/.test(lower)) {
    return 'de';
  }
  // Spanish inverted punctuation or ñ
  if (/[¿¡ñ]/.test(lower)) {
    return 'es';
  }
  // Portuguese ã / õ (very rare in the other Latin priority languages)
  if (/[ãõ]/.test(lower)) {
    return 'pt';
  }

  const tokens = lower.split(/[^a-záéíóúâêôàãõçñüäößèùîï']+/).filter(Boolean);
  if (tokens.length === 0) return null;

  // Ignore pure mathematical equations / variable-only inputs (e.g. "3x + 12 = 30")
  const wordTokens = tokens.filter((t) => t.replace(/[^a-záéíóúâêôàãõçñüäößèùîï]/g, '').length >= 2);
  if (wordTokens.length === 0) return null;

  const ptWords = new Set([
    'não', 'nao', 'olá', 'ola', 'obrigado', 'obrigada', 'como', 'para', 'com',
    'uma', 'um', 'você', 'voce', 'isso', 'isto', 'quero', 'posso', 'podes',
    'ajuda', 'explica', 'explicar', 'qual', 'quais', 'fazer', 'sobre', 'porque',
    'mais', 'muito', 'bem', 'bom', 'boa', 'tudo', 'estou', 'tenho', 'minha',
    'meu', 'preciso', 'escreve', 'cria', 'gera', 'resumo', 'exercícios',
    'exercicios', 'equação', 'equacao', 'derivada', 'fotossíntese',
    'fotossintese', 'fórmula', 'formula', 'três', 'tres', 'leis', 'traduz',
    'inglês', 'ingles', 'francês', 'frances', 'espanhol', 'português',
    'portugues', 'resolve', 'calcula', 'resposta', 'passos',
  ]);
  const enWords = new Set([
    'hello', 'hi', 'hey', 'please', 'thank', 'thanks', 'how', 'what', 'why',
    'where', 'when', 'which', 'can', 'could', 'would', 'explain', 'create',
    'write', 'help', 'with', 'the', 'and', 'for', 'this', 'that', 'you',
    'your', 'have', 'make', 'about', 'from', 'summarize', 'solve', 'derivative',
    'equation', 'photosynthesis', 'newton', 'laws', 'translate', 'english',
  ]);
  const esWords = new Set([
    'hola', 'gracias', 'quiero', 'necesito', 'puedo', 'puedes', 'ayuda',
    'explica', 'explicar', 'hacer', 'cómo', 'qué', 'por', 'para', 'con',
    'una', 'tengo', 'estoy', 'también', 'pero', 'muy', 'buenos', 'buenas',
    'días', 'dias', 'escribe', 'crea', 'resuelve', 'ecuación', 'ecuacion',
    'derivada', 'fotosíntesis', 'fotosintesis', 'leyes', 'español',
  ]);
  const frWords = new Set([
    'bonjour', 'salut', 'merci', 'pourquoi', 'comment', 'avec', 'dans',
    'pour', 'une', 'vous', 'nous', 'je', 'suis', 'très', 'tres', 'être',
    'etre', 'est', 'cette', 'faire', 'explique', 'expliquer', 'aide', 'aider',
    'français', 'francais', 'résoudre', 'équation', 'dérivée', 'photosynthèse',
    'lois', 'traduire', "c'est", "qu'est", "j'ai",
  ]);
  const deWords = new Set([
    'hallo', 'danke', 'bitte', 'wie', 'was', 'warum', 'wer', 'welche', 'und',
    'oder', 'nicht', 'ein', 'eine', 'einen', 'der', 'die', 'das', 'ist',
    'sind', 'mit', 'für', 'von', 'auf', 'ich', 'du', 'wir', 'sie', 'kann',
    'kannst', 'erkläre', 'erklären', 'löse', 'gleichung', 'ableitung',
    'photosynthese', 'gesetze', 'deutsch', 'übersetze',
  ]);
  const itWords = new Set([
    'ciao', 'grazie', 'prego', 'buongiorno', 'perché', 'perche', 'come', 'che',
    'cosa', 'chi', 'quale', 'quali', 'con', 'una', 'uno', 'sono', 'sei',
    'puoi', 'spiega', 'spiegare', 'della', 'delle', 'degli', 'questo',
    'questa', 'molto', 'bene', 'risolvi', 'equazione', 'derivata',
    'fotosintesi', 'leggi', 'italiano', 'traduci', 'anche',
  ]);

  const scores: Record<SupportedLanguage, number> = {
    pt: 0,
    en: 0,
    es: 0,
    fr: 0,
    zh: 0,
    de: 0,
    it: 0,
    ja: 0,
  };

  for (const w of wordTokens) {
    if (ptWords.has(w)) scores.pt += 1;
    if (enWords.has(w)) scores.en += 1;
    if (esWords.has(w)) scores.es += 1;
    if (frWords.has(w)) scores.fr += 1;
    if (deWords.has(w)) scores.de += 1;
    if (itWords.has(w)) scores.it += 1;
  }

  if (/[äöü]/.test(lower)) scores.de += 0.8;
  if (/ç/.test(lower) && scores.pt >= scores.fr) scores.pt += 0.6;
  if (/ç/.test(lower) && scores.fr > scores.pt) scores.fr += 0.6;
  if (/[àâêèéîïùû]/.test(lower) && scores.fr > 0) scores.fr += 0.4;
  if (/[àèéìòù]/.test(lower) && scores.it > 0) scores.it += 0.4;
  if (/[áéíóúâêôà]/.test(lower) && scores.pt > 0) scores.pt += 0.3;

  const ranked = (Object.entries(scores) as Array<[SupportedLanguage, number]>).sort(
    (a, b) => b[1] - a[1]
  );
  return ranked[0][1] >= 1 ? ranked[0][0] : null;
}

function resolveConversationLanguage(
  messages: IncomingMessage[],
  preferredLanguage: string,
  responseLanguage: string
): SupportedLanguage {
  if (responseLanguage && responseLanguage !== 'auto' && isSupportedLanguage(responseLanguage)) {
    return responseLanguage;
  }
  const userMessages = messages.filter((m) => m.role === 'user').reverse();
  for (const msg of userMessages) {
    const detected = detectDominantLanguage(msg.content);
    if (detected) return detected;
  }
  if (isSupportedLanguage(preferredLanguage)) {
    return preferredLanguage;
  }
  return 'pt';
}

function buildSystemInstruction(
  categoryId: string,
  preferredLanguage: string,
  studyLesson?: StudyLessonInput,
  options?: {
    targetLanguage?: SupportedLanguage;
    responseLanguageMode?: string;
    responseStyle?: string;
    customInstructions?: string;
    needsDetailedFormatting?: boolean;
  }
): string {
  const categoryPrompt = CATEGORY_INSTRUCTIONS[categoryId] ?? CATEGORY_INSTRUCTIONS.general;
  const targetLang: SupportedLanguage =
    options?.targetLanguage ??
    (isSupportedLanguage(preferredLanguage) ? preferredLanguage : 'pt');
  const targetLangLabel = LANGUAGE_NAMES[targetLang] ?? 'Português';

  const languageRule =
    options?.responseLanguageMode && options.responseLanguageMode !== 'auto'
      ? `IDIOMA: Responde EXCLUSIVAMENTE em ${targetLangLabel} do início ao fim.`
      : `IDIOMA: Responde EXCLUSIVAMENTE em ${targetLangLabel} (sem misturar idiomas).`;

  const styleHint =
    options?.responseStyle === 'concise'
      ? 'ESTILO: Conciso e direto (2 a 5 frases).'
      : options?.responseStyle === 'detailed'
        ? 'ESTILO: Completo, didático e bem estruturado com exemplos claros.'
        : 'ESTILO: Claro, natural e organizado.';

  const isStemOrStructured =
    Boolean(studyLesson) ||
    Boolean(options?.needsDetailedFormatting) ||
    ['math', 'physics', 'chemistry', 'programming', 'studies'].includes(categoryId);

  const formattingRule = isStemOrStructured
    ? [
        'FORMATAÇÃO E RIGOR:',
        '- Usa LaTeX em Markdown para matemática (`$...$` inline e `$$...$$` em bloco, sem comandos LaTeX crus fora de `$`).',
        '- Em Química usa índices/setas corretos (ex.: `6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂`).',
        '- Em exercícios exatos, mostra Dados, Fórmula, Passo a passo e Resultado verificado.',
        '- Usa Markdown limpo (títulos, listas, código identificado e tabelas quando útil).',
      ].join('\n')
    : 'Usa Markdown limpo e bem estruturado quando ajudar a leitura.';

  const parts = [
    `És o LUC AI (criado por Lucas Lunguenda). ${categoryPrompt}`,
    `${languageRule}\n${styleHint}\n${formattingRule}`,
  ];

  if (options?.customInstructions?.trim()) {
    parts.push(
      `PREFERÊNCIAS DO UTILIZADOR: ${options.customInstructions.trim().slice(0, 500)}`
    );
  }

  if (studyLesson) {
    const levelLabel = LEVEL_LABELS[studyLesson.level] ?? 'Iniciante';
    parts.push(
      [
        `AULA ORIENTADA (${studyLesson.disciplineTitle} · ${studyLesson.moduleTitle} · Nível ${levelLabel}) em ${targetLangLabel}:`,
        `Tema: ${studyLesson.subtopicTitle}${studyLesson.subtopicDescription ? ` — ${studyLesson.subtopicDescription}` : ''}`,
        `Estrutura obrigatória em Markdown claro:`,
        `1. Resumo do Tema`,
        `2. Explicação Completa`,
        `3. Exemplos Práticos (2 exemplos claros)`,
        `4. Exercícios para Praticar (2 exercícios com convite a enviar resposta)`,
      ].join('\n')
    );
  }

  return parts.join('\n\n');
}

function extractUpstreamHttpStatus(err: unknown): number | null {
  return extractControllerHttpStatus(err);
}

function extractRetryAfterSec(err: unknown): number | undefined {
  return extractControllerRetryAfterSeconds(err);
}

function isTransientUpstreamError(err: unknown): boolean {
  return classifyGeminiError(err).retryable;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return new Promise((resolve) => setTimeout(resolve, ms));
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function acquireUserChatSlot(
  uid: string,
  signal?: AbortSignal
): Promise<() => void> {
  const previous = userChatTailMap.get(uid) ?? Promise.resolve();
  let releaseCurrent!: () => void;
  const currentGate = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const chained = previous.then(() => currentGate);
  userChatTailMap.set(uid, chained);

  try {
    if (signal) {
      await Promise.race([
        previous,
        new Promise<never>((_, reject) => {
          if (signal.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true }
          );
        }),
      ]);
    } else {
      await previous;
    }
  } catch (err) {
    releaseCurrent();
    if (userChatTailMap.get(uid) === chained) {
      userChatTailMap.delete(uid);
    }
    throw err;
  }

  return () => {
    releaseCurrent();
    if (userChatTailMap.get(uid) === chained) {
      userChatTailMap.delete(uid);
    }
  };
}

function isQuotaError(err: unknown): boolean {
  const classified = classifyGeminiError(err);
  return classified.errorCode === 'quota' || classified.errorCode === 'billing';
}

function sanitizeSafeErrorHint(rawMessage: string): string {
  return rawMessage
    .replace(/AIza[0-9A-Za-z_-]{16,}/g, '[API_KEY]')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '[API_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function mapGeminiErrorMessage(
  err: unknown,
  preferredLanguage = 'pt'
): {
  status: number;
  message: string;
  errorCode: 'quota' | 'billing' | 'timeout' | 'auth' | 'validation' | 'server';
  quotaCause: QuotaFailureCause;
  retryAfterSeconds?: number;
} {
  return formatGeminiErrorMessage(classifyGeminiError(err), preferredLanguage);
}

function pruneImageQuotaBucket(uid: string, now = Date.now()): UserImageQuotaBucket {
  let bucket = userImageQuotaMap.get(uid);
  if (!bucket) {
    bucket = { hourlyTimestamps: [], dailyTimestamps: [] };
    userImageQuotaMap.set(uid, bucket);
  }
  const oneHourAgo = now - 60 * 60 * 1000;
  const oneDayAgo = now - 24 * 60 * 60 * 1000;
  bucket.hourlyTimestamps = bucket.hourlyTimestamps.filter((t) => t > oneHourAgo);
  bucket.dailyTimestamps = bucket.dailyTimestamps.filter((t) => t > oneDayAgo);
  return bucket;
}

function getUserImageQuotaStatus(uid: string) {
  const now = Date.now();
  const bucket = pruneImageQuotaBucket(uid, now);
  const oldestHourly = bucket.hourlyTimestamps[0];
  const resetAt = oldestHourly ? oldestHourly + 60 * 60 * 1000 : now + 60 * 60 * 1000;
  return {
    hourlyUsed: bucket.hourlyTimestamps.length,
    hourlyLimit: AI_IMAGE_HOURLY_LIMIT,
    dailyUsed: bucket.dailyTimestamps.length,
    dailyLimit: AI_IMAGE_DAILY_LIMIT,
    resetAt,
  };
}

function consumeUserImageQuota(uid: string, count: number): void {
  const now = Date.now();
  const bucket = pruneImageQuotaBucket(uid, now);
  for (let i = 0; i < count; i += 1) {
    bucket.hourlyTimestamps.push(now);
    bucket.dailyTimestamps.push(now);
  }
}

function pruneVideoQuotaBucket(uid: string, now = Date.now()): UserImageQuotaBucket {
  let bucket = userVideoQuotaMap.get(uid);
  if (!bucket) {
    bucket = { hourlyTimestamps: [], dailyTimestamps: [] };
    userVideoQuotaMap.set(uid, bucket);
  }
  const oneHourAgo = now - 60 * 60 * 1000;
  const oneDayAgo = now - 24 * 60 * 60 * 1000;
  bucket.hourlyTimestamps = bucket.hourlyTimestamps.filter((t) => t > oneHourAgo);
  bucket.dailyTimestamps = bucket.dailyTimestamps.filter((t) => t > oneDayAgo);
  return bucket;
}

function getUserVideoQuotaStatus(uid: string) {
  const now = Date.now();
  const bucket = pruneVideoQuotaBucket(uid, now);
  const oldestHourly = bucket.hourlyTimestamps[0];
  const resetAt = oldestHourly ? oldestHourly + 60 * 60 * 1000 : now + 60 * 60 * 1000;
  return {
    hourlyUsed: bucket.hourlyTimestamps.length,
    hourlyLimit: AI_VIDEO_HOURLY_LIMIT,
    dailyUsed: bucket.dailyTimestamps.length,
    dailyLimit: AI_VIDEO_DAILY_LIMIT,
    resetAt,
  };
}

function consumeUserVideoQuota(uid: string): void {
  const now = Date.now();
  const bucket = pruneVideoQuotaBucket(uid, now);
  bucket.hourlyTimestamps.push(now);
  bucket.dailyTimestamps.push(now);
}

async function getEffectiveImageQuotaStatus(uid: string) {
  try {
    return await getUserImageQuotaStatsFromDb(
      uid,
      AI_IMAGE_HOURLY_LIMIT,
      AI_IMAGE_DAILY_LIMIT,
      AI_IMAGE_DAILY_COST_BUDGET
    );
  } catch {
    return {
      ...getUserImageQuotaStatus(uid),
      dailyCostUnitsUsed: 0,
      dailyCostBudgetUnits: AI_IMAGE_DAILY_COST_BUDGET,
    };
  }
}

async function getEffectiveVideoQuotaStatus(uid: string) {
  try {
    return await getUserVideoQuotaStatsFromDb(
      uid,
      AI_VIDEO_HOURLY_LIMIT,
      AI_VIDEO_DAILY_LIMIT,
      AI_VIDEO_DAILY_COST_BUDGET
    );
  } catch {
    return {
      ...getUserVideoQuotaStatus(uid),
      dailyCostUnitsUsed: 0,
      dailyCostBudgetUnits: AI_VIDEO_DAILY_COST_BUDGET,
    };
  }
}

function resolveConfinedImagePath(fileName: string): string {
  const resolved = path.resolve(MEDIA_IMAGES_DIR, fileName);
  if (!resolved.startsWith(MEDIA_IMAGES_DIR + path.sep)) {
    throw new Error('INVALID_MEDIA_PATH');
  }
  return resolved;
}

function signImageAccess(imageId: string, uid: string, expMs: number): string {
  return crypto
    .createHmac('sha256', MEDIA_SIGNING_SECRET)
    .update(`${imageId}:${uid}:${expMs}`)
    .digest('hex');
}

function verifyImageSignature(
  imageId: string,
  uid: string,
  expMs: number,
  providedSig: string
): boolean {
  if (!imageId || !uid || !providedSig || !Number.isFinite(expMs)) return false;
  if (Date.now() > expMs) return false;
  const expected = signImageAccess(imageId, uid, expMs);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(providedSig, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function buildSignedImageUrl(imageId: string, uid: string): string {
  const expMs = Date.now() + IMAGE_URL_TTL_MS;
  const sig = signImageAccess(imageId, uid, expMs);
  return `/api/ai-images/file/${encodeURIComponent(imageId)}?uid=${encodeURIComponent(uid)}&exp=${expMs}&sig=${sig}`;
}

async function persistGeneratedImageFile(
  imageId: string,
  batchId: string,
  uid: string,
  mimeType: string,
  base64Data: string
): Promise<{
  storageProvider: 'firebase-storage' | 'server-disk';
  storageBucket: string | null;
  storagePath: string;
}> {
  const ext = mimeType.includes('jpeg') || mimeType.includes('jpg')
    ? 'jpg'
    : mimeType.includes('webp')
      ? 'webp'
      : 'png';
  const fileName = `${imageId}.${ext}`;
  const buffer = Buffer.from(base64Data, 'base64');
  let storageProvider: 'firebase-storage' | 'server-disk' = 'server-disk';
  let storageBucket: string | null = null;
  let storagePath = fileName;

  try {
    fs.mkdirSync(MEDIA_IMAGES_DIR, { recursive: true });
    const dataPath = resolveConfinedImagePath(fileName);
    fs.writeFileSync(dataPath, buffer);
  } catch (err) {
    console.warn('[LUC AI Media Disk Persist Warning]', err instanceof Error ? err.message : err);
  }

  if (configuredStorageBucket) {
    try {
      const objectPath = `images/${uid}/${batchId}/${fileName}`;
      const bucket = adminStorage.bucket(configuredStorageBucket);
      const file = bucket.file(objectPath);
      await file.save(buffer, {
        resumable: false,
        contentType: mimeType || 'image/png',
        metadata: {
          contentType: mimeType || 'image/png',
          metadata: {
            userId: uid,
            batchId,
            imageId,
          },
        },
      });
      storageProvider = 'firebase-storage';
      storageBucket = configuredStorageBucket;
      storagePath = objectPath;
    } catch (storageErr) {
      console.warn(
        '[LUC AI Image Storage Notice] Firebase Storage unavailable, using confined disk fallback:',
        storageErr instanceof Error ? storageErr.message : storageErr
      );
    }
  }

  try {
    const metaPath = resolveConfinedImagePath(`${imageId}.json`);
    const meta: StoredImageMeta = {
      id: imageId,
      batchId,
      uid,
      mimeType,
      fileName,
      storageProvider,
      storageBucket,
      storagePath,
      createdAt: Date.now(),
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta));

    if (storedImageMetaMap.size >= MAX_STORED_IMAGES) {
      const oldestKey = storedImageMetaMap.keys().next().value;
      if (oldestKey) {
        const oldest = storedImageMetaMap.get(oldestKey);
        storedImageMetaMap.delete(oldestKey);
        if (oldest) {
          try {
            fs.rmSync(resolveConfinedImagePath(oldest.fileName), { force: true });
            fs.rmSync(resolveConfinedImagePath(`${oldest.id}.json`), { force: true });
          } catch {
            // Ignore cleanup errors
          }
        }
      }
    }
    storedImageMetaMap.set(imageId, meta);
  } catch (err) {
    console.warn('[LUC AI Media Meta Warning]', err instanceof Error ? err.message : err);
  }

  return { storageProvider, storageBucket, storagePath };
}

function loadStoredImageMeta(imageId: string): StoredImageMeta | null {
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(imageId)) return null;
  const cached = storedImageMetaMap.get(imageId);
  if (cached) return cached;
  try {
    const metaPath = resolveConfinedImagePath(`${imageId}.json`);
    if (!fs.existsSync(metaPath)) return null;
    const raw = fs.readFileSync(metaPath, 'utf-8');
    const parsed = JSON.parse(raw) as StoredImageMeta;
    if (parsed && parsed.id === imageId && parsed.fileName && parsed.uid) {
      storedImageMetaMap.set(imageId, parsed);
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function stripImageCommandPrefix(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(
      /^(?:por\s+favor[,]?\s*|please[,]?\s*)?(?:gera(?:-me)?|cria(?:-me)?|desenha(?:-me)?|faz(?:-me)?|produz(?:-me)?|pinta(?:-me)?|ilustra(?:-me)?|renderiza(?:-me)?|generate|create|draw|make|paint|render|illustrate|crea|genera|dibuja)\s+(?:(?:uma|um|uns|umas|a|an|una|un|\d+)\s+)?(?:imagem|imagens|foto|fotografia|fotografias|retrato|ilustra[çc][aã]o|desenho|arte|pintura|image|images|photo|photograph|portrait|picture|imagen|im[aá]genes)(?:\s+(?:realista|fotorrealista|em\s+3d|3d|anime|cinematogr[aá]fic[ao]|art[ií]stic[ao]))?\s*(?:de|da|do|das|dos|com|sobre|showing|of|with|:|-)?\s*/i,
      ''
    )
    .trim();
  return cleaned.length >= 3 ? cleaned : rawPrompt.trim();
}

function buildPhotorealisticImagePrompt(
  userPrompt: string,
  style: string,
  hasReferenceImage: boolean,
  variationIndex: number,
  totalCount: number,
  promptDetails = ''
): string {
  const styleInstructions: Record<string, string> = {
    photorealistic:
      'Ultra-realistic photograph, authentic natural lighting, subtle realistic shadows, lifelike surface micro-textures, sharp optical focus, natural lens depth of field, realistic color science.',
    professional:
      'Commercial studio photography and refined executive visual craft, calibrated softbox lighting, crisp clean composition, refined color grading, sharp foreground.',
    cinematic:
      'Cinematic film still, anamorphic lens perspective, atmospheric volumetric natural lighting, rich dynamic range, authentic textures and dramatic natural framing.',
    portrait:
      'Natural editorial portrait photography, 85mm prime lens, soft bokeh, authentic skin texture and eye catchlights, natural fabric detail.',
    'digital-art':
      'High-craft modern digital art illustration, cohesive rich palette, expressive lighting, fine conceptual detail.',
    '3d-render':
      'Detailed 3D studio render, physically based rendering materials, realistic global illumination, crisp reflections.',
    architecture:
      'Architectural photography, straight vertical lines, natural daylight on concrete, timber, glass, and stone textures, realistic ambient occlusion.',
    illustration:
      'Detailed editorial illustration, balanced composition, refined textures, harmonious expressive lighting.',
    anime:
      'High-detail anime film frame, clean crisp line art, luminous atmospheric backgrounds, expressive cel-shaded lighting.',
  };

  const cleanSubject = stripImageCommandPrefix(userPrompt);
  const styleGuide = styleInstructions[style] ?? styleInstructions.photorealistic;
  const referenceDirective = hasReferenceImage
    ? 'Reference-guided image edit: transform or adapt the provided reference image directly according to the description above while preserving coherent proportions, subject identity, and natural lighting.'
    : '';
  const variationCues = [
    '',
    'Alternative framing angle while keeping every detail, person, clothing, object, action, and setting faithful.',
    'Slightly different camera distance while preserving all specified subjects, colors, objects, and background.',
    'Subtle compositional variation with the same exact subject details, attire, props, and environment.',
  ];
  const variationNote =
    totalCount > 1 && variationIndex > 0
      ? variationCues[variationIndex % variationCues.length]
      : '';

  return [
    `${cleanSubject}.`,
    promptDetails ? `Details: ${promptDetails}.` : '',
    `Style: ${styleGuide}`,
    referenceDirective,
    variationNote,
    'High detail, coherent anatomy and geometry, no watermarks or unwanted embedded text.',
  ]
    .filter(Boolean)
    .join(' ');
}

function mapAiImageErrorMessage(
  err: unknown,
  preferredLanguage = 'pt'
): {
  status: number;
  message: string;
  errorCode: 'quota' | 'billing' | 'safety' | 'timeout' | 'auth' | 'validation' | 'server';
  retryAfterSeconds?: number;
} {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();

  if (lower.includes('openai_edit_unsupported_model') || lower.includes('openai_no_image_model')) {
    return {
      status: 400,
      errorCode: 'validation',
      message: rawMessage.split(': ').slice(1).join(': ') || rawMessage,
    };
  }

  if (
    lower.includes('safety') ||
    lower.includes('prohibited') ||
    lower.includes('blocked') ||
    lower.includes('policy') ||
    lower.includes('moderation') ||
    lower.includes('recitation')
  ) {
    return {
      status: 422,
      errorCode: 'safety',
      message:
        preferredLanguage === 'en'
          ? 'The image could not be generated because the prompt or reference image triggered safety policies. Please rephrase your description responsibly.'
          : 'Não foi possível gerar esta imagem porque o pedido ou a fotografia enviada acionou as políticas de segurança. Ajusta a descrição e tenta novamente.',
    };
  }

  if (
    lower.includes('insufficient_quota') ||
    lower.includes('no credits') ||
    lower.includes('credits remaining')
  ) {
    return {
      status: 402,
      errorCode: 'billing',
      message:
        preferredLanguage === 'en'
          ? 'The AI image provider requires a valid API key with active billing/quota configured in Settings > Secrets.'
          : 'O fornecedor de geração de imagens por IA requer uma chave API válida com faturação/quota ativa configurada em Settings > Secrets.',
    };
  }

  const classified = classifyGeminiError(err);
  if (classified.cause === 'not_found') {
    return {
      status: 404,
      errorCode: 'server',
      message:
        preferredLanguage === 'en'
          ? 'The selected image generation model returned HTTP 404 (not available for this key).'
          : 'O modelo de geração de imagens selecionado devolveu HTTP 404 (indisponível para esta chave API).',
    };
  }
  const formatted = formatGeminiErrorMessage(classified, preferredLanguage);
  return {
    status: formatted.status,
    errorCode: formatted.errorCode,
    retryAfterSeconds: formatted.retryAfterSeconds,
    message: formatted.message,
  };
}

function mapAiVideoErrorMessage(
  err: unknown,
  preferredLanguage = 'pt'
): {
  status: number;
  message: string;
  errorCode: 'quota' | 'billing' | 'safety' | 'timeout' | 'auth' | 'validation' | 'server';
  retryAfterSeconds?: number;
} {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('safety') ||
    lower.includes('prohibited') ||
    lower.includes('blocked') ||
    lower.includes('policy')
  ) {
    return {
      status: 422,
      errorCode: 'safety',
      message:
        preferredLanguage === 'en'
          ? 'The video could not be generated because the prompt or reference frame triggered safety policies. Please adjust your description.'
          : 'Não foi possível gerar este vídeo porque a descrição ou imagem acionou as políticas de segurança. Ajusta o pedido e tenta novamente.',
    };
  }

  const formatted = formatGeminiErrorMessage(classifyGeminiError(err), preferredLanguage);
  return {
    status: formatted.status,
    errorCode: formatted.errorCode,
    retryAfterSeconds: formatted.retryAfterSeconds,
    message: formatted.message,
  };
}

async function verifyAuthorizedUserWithUid(
  req: Request,
  res: Response
): Promise<{ uid: string; email?: string; emailVerified: boolean } | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Sessão não autenticada. Faz login novamente para continuar.',
    });
    return null;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.split('.').length !== 3) {
    res.status(401).json({
      error: 'Sessão inválida. Faz login novamente para continuar.',
    });
    return null;
  }
  const tokenKey = crypto.createHash('sha256').update(idToken).digest('hex');
  const now = Date.now();
  const cachedToken = verifiedTokenCache.get(tokenKey);
  if (cachedToken && cachedToken.expiresAt > now) {
    if (!cachedToken.emailVerified) {
      res.status(403).json({
        error: 'Verifica o teu endereço de email antes de continuar.',
      });
      return null;
    }
    return {
      uid: cachedToken.uid,
      email: cachedToken.email,
      emailVerified: cachedToken.emailVerified,
    };
  }

  try {
    const decoded = await getAuth(adminApp).verifyIdToken(idToken);
    const expMs = typeof decoded.exp === 'number' ? decoded.exp * 1000 - 15_000 : now + 60_000;
    if (expMs > now) {
      if (verifiedTokenCache.size >= 500) {
        const oldestKey = verifiedTokenCache.keys().next().value;
        if (oldestKey !== undefined) verifiedTokenCache.delete(oldestKey);
      }
      verifiedTokenCache.set(tokenKey, {
        uid: decoded.uid,
        email: typeof decoded.email === 'string' ? decoded.email : undefined,
        emailVerified: Boolean(decoded.email_verified),
        expiresAt: Math.min(expMs, now + 5 * 60_000),
      });
    }
    if (!decoded.email_verified) {
      res.status(403).json({
        error: 'Verifica o teu endereço de email antes de continuar.',
      });
      return null;
    }
    return {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : undefined,
      emailVerified: true,
    };
  } catch (err) {
    verifiedTokenCache.delete(tokenKey);
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code: unknown }).code)
        : '';
    if (code.includes('network') || code.includes('unavailable') || code.includes('internal')) {
      console.warn('[LUC AI Auth Notice]', code || (err instanceof Error ? err.message : err));
      res.status(503).json({
        error: 'Serviço de autenticação temporariamente indisponível. Tenta novamente em instantes.',
      });
      return null;
    }
    res.status(401).json({
      error: 'A tua sessão expirou ou é inválida. Faz login novamente.',
    });
    return null;
  }
}

async function verifyAuthorizedUser(req: Request, res: Response): Promise<boolean> {
  return Boolean(await verifyAuthorizedUserWithUid(req, res));
}

async function probeGeminiModelsAvailability(
  apiKey: string,
  force = false
): Promise<Record<string, ModelProbeEntry>> {
  const now = Date.now();
  if (!force && cachedModelProbe && now - cachedModelProbe.checkedAt < MODEL_PROBE_TTL_MS) {
    return cachedModelProbe.models;
  }
  if (inFlightModelProbe) {
    return inFlightModelProbe;
  }

  const runProbe = async (): Promise<Record<string, ModelProbeEntry>> => {
    const aiDefault = getGeminiClient(apiKey);
    const aiBeta = getGeminiClient(apiKey, 'v1beta');
    const results: Record<string, ModelProbeEntry> = {};

    await Promise.all(
      PROBE_MODELS_LIST.map(async (modelName) => {
        const useBeta =
          modelName === TTS_GEMINI_MODEL ||
          modelName === TRANSCRIBE_GEMINI_MODEL ||
          modelName === LIVE_GEMINI_MODEL;
        const client = useBeta ? aiBeta : aiDefault;
        try {
          await client.models.get({
            model: modelName,
            config: { abortSignal: AbortSignal.timeout(4_500) },
          });
          results[modelName] = {
            available: true,
            status: 200,
            checkedAt: Date.now(),
          };
        } catch (err) {
          const classified = classifyGeminiError(err);
          results[modelName] = {
            available: false,
            status: classified.httpStatus,
            checkedAt: Date.now(),
            reason: classified.cause,
          };
          if (
            (modelName === FALLBACK_GEMINI_MODEL || modelName === PRIMARY_GEMINI_MODEL) &&
            (classified.cause === 'not_found' || classified.httpStatus === 404)
          ) {
            geminiController.markModelFailureEvent(modelName, classified);
          }
        }
      })
    );

    cachedModelProbe = {
      checkedAt: Date.now(),
      models: results,
    };
    const unavailable = Object.entries(results)
      .filter(([, v]) => !v.available)
      .map(([k, v]) => `${k}(HTTP ${v.status})`);
    if (unavailable.length > 0) {
      console.warn(`[LUC AI Model Probe] Unavailable models: ${unavailable.join(', ')}`);
    } else {
      console.info('[LUC AI Model Probe] All configured Gemini models verified available.');
    }
    return results;
  };

  inFlightModelProbe = runProbe().finally(() => {
    inFlightModelProbe = null;
  });
  return inFlightModelProbe;
}

function getCandidateModels(): Array<{ model: string; thinkingLevel: ThinkingLevel }> {
  return geminiController.selectCandidateModels([
    { model: FALLBACK_GEMINI_MODEL, thinkingLevel: ThinkingLevel.MINIMAL },
    { model: PRIMARY_GEMINI_MODEL, thinkingLevel: ThinkingLevel.LOW },
  ]);
}

function getChatCandidateModels(): Array<{ model: string; thinkingLevel: ThinkingLevel }> {
  // Prefer fastest healthy Flash Lite + MINIMAL thinking so responses begin in ~1s
  return getCandidateModels();
}

function compactHistoryContent(content: string, isLastMessage: boolean): string {
  if (isLastMessage) {
    const strippedCurrent = content
      .replace(/```luc-user-images[\s\S]*?```/gi, '')
      .replace(/```luc-ai-image[\s\S]*?```/gi, '[Lote de imagens gerado anteriormente]')
      .replace(/```luc-ai-video[\s\S]*?```/gi, '[Vídeo gerado anteriormente]')
      .trim();
    const bounded = strippedCurrent.slice(0, 6000);
    geminiController.recordPromptOptimizationSaved(Math.max(0, content.length - bounded.length));
    return bounded || 'Analisa a imagem enviada pelo utilizador e responde de forma clara e útil.';
  }
  const stripped = content
    .replace(/```luc-user-images[\s\S]*?```/gi, '[Imagem enviada pelo utilizador]')
    .replace(/```luc-image[\s\S]*?```/gi, '[Ilustração gerada]')
    .replace(/```luc-ai-image[\s\S]*?```/gi, '[Imagem gerada]')
    .replace(/```luc-ai-video[\s\S]*?```/gi, '[Vídeo gerado]')
    .replace(/```luc-pdf[\s\S]*?```/gi, '[Documento PDF gerado]')
    .trim();
  const compacted = stripped.length <= 550 ? stripped || '...' : `${stripped.slice(0, 550)}...`;
  geminiController.recordPromptOptimizationSaved(Math.max(0, content.length - compacted.length));
  return compacted;
}

function sanitizeStudyRoadmap(
  raw: Record<string, unknown>,
  categoryId: string,
  level: string,
  customFocus: string
) {
  const defaultTitle = CATEGORY_TITLES[categoryId] ?? 'Estudos';
  const disciplineTitle =
    typeof raw.disciplineTitle === 'string' && raw.disciplineTitle.trim()
      ? raw.disciplineTitle.trim().slice(0, 120)
      : customFocus
        ? `${defaultTitle} — ${customFocus}`
        : defaultTitle;

  const mentorSummary =
    typeof raw.mentorSummary === 'string' && raw.mentorSummary.trim()
      ? raw.mentorSummary.trim().slice(0, 600)
      : `Roteiro progressivo de ${disciplineTitle} adaptado ao nível ${LEVEL_LABELS[level] ?? 'Iniciante'}.`;

  const rawModules = Array.isArray(raw.modules) ? raw.modules : [];
  const validStages = new Set(['Básico', 'Intermédio', 'Avançado']);

  const modules = rawModules
    .slice(0, 6)
    .map((mod, mIdx) => {
      const m = (mod && typeof mod === 'object' ? mod : {}) as Record<string, unknown>;
      const rawSubs = Array.isArray(m.subtopics) ? m.subtopics : [];
      const subtopics = rawSubs
        .slice(0, 5)
        .map((sub, sIdx) => {
          const s = (sub && typeof sub === 'object' ? sub : {}) as Record<string, unknown>;
          const subId =
            typeof s.id === 'string' && s.id.trim()
              ? s.id.trim().slice(0, 64)
              : `m${mIdx + 1}_s${sIdx + 1}`;
          const title =
            typeof s.title === 'string' && s.title.trim()
              ? s.title.trim().slice(0, 120)
              : `Tema ${mIdx + 1}.${sIdx + 1}`;
          const description =
            typeof s.description === 'string' && s.description.trim()
              ? s.description.trim().slice(0, 260)
              : 'Exploração guiada com resumo, exemplos e exercícios.';
          const minsRaw = Number(s.estimatedMinutes);
          const estimatedMinutes =
            Number.isFinite(minsRaw) && minsRaw >= 5 && minsRaw <= 120
              ? Math.round(minsRaw)
              : 15;
          return { id: subId, title, description, estimatedMinutes };
        })
        .filter((s) => s.title.length > 0);

      const stage =
        typeof m.stage === 'string' && validStages.has(m.stage)
          ? m.stage
          : mIdx === 0
            ? 'Básico'
            : mIdx >= rawModules.length - 1
              ? 'Avançado'
              : 'Intermédio';

      return {
        id:
          typeof m.id === 'string' && m.id.trim()
            ? m.id.trim().slice(0, 64)
            : `mod_${mIdx + 1}`,
        order: mIdx + 1,
        stage,
        title:
          typeof m.title === 'string' && m.title.trim()
            ? m.title.trim().slice(0, 120)
            : `Módulo ${mIdx + 1}`,
        description:
          typeof m.description === 'string' && m.description.trim()
            ? m.description.trim().slice(0, 280)
            : 'Conceitos fundamentais organizados por progressão lógica.',
        subtopics,
      };
    })
    .filter((m) => m.subtopics.length > 0);

  const allSubtopics = modules.flatMap((m) => m.subtopics);
  const firstSub = allSubtopics[0];

  const rawRec =
    raw.recommendedStart && typeof raw.recommendedStart === 'object'
      ? (raw.recommendedStart as Record<string, unknown>)
      : {};
  const matchedSub =
    allSubtopics.find((s) => s.id === rawRec.subtopicId) ||
    allSubtopics.find(
      (s) =>
        typeof rawRec.title === 'string' &&
        s.title.toLowerCase() === rawRec.title.trim().toLowerCase()
    ) ||
    firstSub;

  return {
    categoryId,
    disciplineTitle,
    level,
    levelLabel: LEVEL_LABELS[level] ?? 'Iniciante',
    customFocus: customFocus || undefined,
    mentorSummary,
    recommendedStart: {
      subtopicId: matchedSub?.id ?? 'm1_s1',
      title: matchedSub?.title ?? 'Introdução ao tema',
      reason:
        typeof rawRec.reason === 'string' && rawRec.reason.trim()
          ? rawRec.reason.trim().slice(0, 360)
          : 'Este ponto inicial constrói a base conceptual necessária para avançar com segurança para os módulos seguintes.',
    },
    modules,
  };
}

function sanitizeGeneratedSvg(rawSvg: string): string {
  let svg = rawSvg.trim();
  const match = svg.match(/<svg[\s\S]*<\/svg>/i);
  if (match) {
    svg = match[0];
  } else {
    return '';
  }

  // Strip unsafe tags and inline event handlers
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[\s\S]*?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');

  if (!/xmlns\s*=/.test(svg)) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/viewBox\s*=/.test(svg)) {
    svg = svg.replace('<svg', '<svg viewBox="0 0 800 520"');
  }
  return svg.slice(0, 22000);
}

function stripMarkdownForSpeech(rawText: string): string {
  return rawText
    .replace(/```luc-image[\s\S]*?```/gi, '')
    .replace(/```[\s\S]*?```/g, ' Bloco de código apresentado no ecrã. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>-]{1,3}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1600);
}

function buildLiveSystemInstruction(
  categoryId: string,
  preferredLanguage: string,
  recentContext?: string
): string {
  const categoryPrompt = CATEGORY_INSTRUCTIONS[categoryId] ?? CATEGORY_INSTRUCTIONS.general;
  const fallbackLangNote = isSupportedLanguage(preferredLanguage)
    ? LANGUAGE_NAMES[preferredLanguage]
    : 'Português';

  return [
    'És o LUC AI, assistente inteligente e orientador educativo desenvolvido por Lucas Lunguenda.',
    categoryPrompt,
    [
      'IDIOMA E PRONÚNCIA EM TEMPO REAL:',
      '- Deteta automaticamente o idioma falado pelo utilizador e responde exclusivamente nesse mesmo idioma, sem misturar palavras de outros idiomas.',
      '- Suporta com fluência Português (pt-AO, pt-PT, pt-BR), Inglês, Francês, Espanhol, Chinês, Alemão, Italiano e Japonês.',
      '- Só muda de idioma quando o utilizador falar noutro idioma ou pedir explicitamente.',
      `- Se o idioma inicial ainda não estiver claro, usa ${fallbackLangNote}.`,
    ].join('\n'),
    [
      'ESTILO DE CONVERSAÇÃO ORAL:',
      '- Responde rapidamente, de forma calorosa, natural, clara e fácil de ouvir.',
      '- Usa frases fluidas e bem ritmadas, sem ler símbolos Markdown, asteriscos, chavetas ou URLs em voz alta.',
      '- Mantém respostas iniciais concisas (2 a 4 frases) para diálogo natural, aprofundando passo a passo quando o utilizador pedir mais detalhes.',
    ].join('\n'),
    recentContext ? `Contexto recente da conversa por texto:\n${recentContext.slice(0, 2000)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function isAllowedCorsOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (hostHeader && parsed.host === hostHeader) return true;
    const appUrlRaw = process.env.APP_URL?.trim();
    if (appUrlRaw && appUrlRaw !== 'MY_APP_URL') {
      try {
        if (new URL(appUrlRaw).origin === parsed.origin) return true;
      } catch {
        // Ignore malformed APP_URL
      }
    }
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
    if (parsed.protocol === 'https:' && hostname.endsWith('.run.app')) return true;
    if (parsed.protocol === 'https:' && hostname.endsWith('.web.app')) return true;
    if (parsed.protocol === 'https:' && hostname.endsWith('.firebaseapp.com')) return true;
  } catch {
    return false;
  }
  return false;
}

const apiIpRateMap = new Map<string, { count: number; resetAt: number }>();

function checkApiRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (apiIpRateMap.size > 4000) {
    for (const [k, v] of apiIpRateMap.entries()) {
      if (v.resetAt <= now) apiIpRateMap.delete(k);
    }
  }
  const existing = apiIpRateMap.get(ip);
  if (!existing || existing.resetAt <= now) {
    apiIpRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return { allowed: true, retryAfterSec: 0 };
  }
  existing.count += 1;
  // Generous per-IP safety ceiling (600/min) for shared NAT/campus networks; true fairness is enforced per uid in geminiRateController
  if (existing.count > 600) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Cloud Run & browser security headers (allows Firebase Google popup flow cleanly)
  app.use((req: Request, res: Response, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');

    if (req.path.startsWith('/api/')) {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      const host = typeof req.headers.host === 'string' ? req.headers.host : undefined;
      if (origin && isAllowedCorsOrigin(origin, host)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-Workspace-Token'
        );
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      const skipIpLimit =
        req.path === '/api/health' ||
        req.path.startsWith('/api/ai-images/file/') ||
        (req.path.startsWith('/api/ai-videos/') && req.method === 'GET');
      if (!skipIpLimit) {
        const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
        const rate = checkApiRateLimit(clientIp);
        if (!rate.allowed) {
          res.setHeader('Retry-After', String(rate.retryAfterSec));
          res.status(429).json({
            errorCode: 'quota',
            retryAfterSeconds: rate.retryAfterSec,
            error: 'Demasiados pedidos seguidos. Aguarda alguns segundos e tenta novamente.',
          });
          return;
        }
      }
    }
    next();
  });

  app.use(express.json({ limit: '10mb' }));
  app.use((err: unknown, req: Request, res: Response, next: (e?: unknown) => void) => {
    if (err instanceof SyntaxError && req.path.startsWith('/api/')) {
      res.status(400).json({ error: 'Formato JSON inválido no pedido.' });
      return;
    }
    next(err);
  });

  app.get('/api/health', async (req: Request, res: Response) => {
    const apiKey = getConfiguredApiKey();
    const openAiKey = getOptionalOpenAiKey();
    const availableImageProviders = getAvailableImageProviders();
    const videoProviders = listVideoProvidersCapabilities({
      apiKey,
      getGeminiClient: (k) => getGeminiClient(k),
    });
    const activeModel = getChatCandidateModels()[0]?.model ?? FALLBACK_GEMINI_MODEL;
    if (apiKey && req.query.probe === '1') {
      await probeGeminiModelsAvailability(apiKey, true).catch(() => {});
    } else if (apiKey && !cachedModelProbe) {
      void probeGeminiModelsAvailability(apiKey, false).catch(() => {});
    }
    const usageSnapshot = geminiController.getUsageSnapshot();

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      status: 'ok',
      runtime: process.env.NODE_ENV || 'development',
      geminiConfigured: Boolean(apiKey),
      openaiConfigured: Boolean(openAiKey),
      imageGenerationConfigured: availableImageProviders.length > 0,
      videoGenerationConfigured: videoProviders.some((v) => v.configured),
      availableImageProviders,
      videoProviders,
      model: activeModel,
      liveVoiceModel: LIVE_GEMINI_MODEL,
      ttsModel: TTS_GEMINI_MODEL,
      loadLevel: usageSnapshot.loadLevel,
      modelCooldowns: usageSnapshot.modelCooldowns,
      modelCompatibility: cachedModelProbe?.models ?? null,
      message: apiKey
        ? 'Ligação ao servidor e Gemini pronta.'
        : 'Chave GEMINI_API_KEY não configurada no servidor (Settings > Secrets).',
    });
  });

  app.get('/api/usage/status', requireAuth, (req: AuthRequest, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Sessão inválida.' });
      return;
    }
    const snapshot = geminiController.getUsageSnapshot();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      loadLevel: snapshot.loadLevel,
      activeUpstreamCalls: snapshot.activeUpstreamCalls,
      maxConcurrentCalls: snapshot.maxConcurrentCalls,
      queuedTasks: snapshot.queuedTasks,
      modelCooldowns: snapshot.modelCooldowns,
      userLimits: geminiController.getUserAllowanceSnapshot(uid),
    });
  });

  app.post('/api/generate-image', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'auth',
        error:
          'Estamos a fazer uma pequena pausa técnica na configuração do serviço de imagens. Tenta novamente dentro de instantes.',
      });
      return;
    }

    const body = req.body as {
      prompt?: unknown;
      categoryId?: unknown;
      preferredLanguage?: unknown;
      educationalContext?: unknown;
      style?: unknown;
      referenceImage?: { mimeType?: unknown; base64Data?: unknown };
    };

    const prompt =
      typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 800) : '';
    if (!prompt) {
      res.status(400).json({ error: 'Descreve a imagem ou diagrama que pretendes gerar.' });
      return;
    }

    const categoryId =
      typeof body?.categoryId === 'string' && body.categoryId in CATEGORY_INSTRUCTIONS
        ? body.categoryId
        : 'general';
    const preferredLanguage =
      typeof body?.preferredLanguage === 'string' ? body.preferredLanguage : 'pt';
    const educationalContext =
      typeof body?.educationalContext === 'string'
        ? body.educationalContext.trim().slice(0, 1200)
        : '';
    const styleNote =
      typeof body?.style === 'string' && body.style.trim()
        ? `Estilo visual solicitado: ${body.style.trim().slice(0, 60)}.`
        : '';

    const hasReferenceImage =
      Boolean(body?.referenceImage) &&
      typeof body.referenceImage?.base64Data === 'string' &&
      body.referenceImage.base64Data.length > 0 &&
      body.referenceImage.base64Data.length <= 5_500_000 &&
      typeof body.referenceImage?.mimeType === 'string' &&
      body.referenceImage.mimeType.startsWith('image/');

    const cacheKey = `${categoryId}::${preferredLanguage}::${prompt.toLowerCase()}::${educationalContext.slice(0, 120).toLowerCase()}::${styleNote}`;
    if (!hasReferenceImage) {
      const cached = visualCache.get(cacheKey);
      if (cached) {
        geminiController.recordCacheHit();
        res.json(cached);
        return;
      }
      const inFlight = inFlightVisualPromises.get(cacheKey);
      if (inFlight) {
        try {
          geminiController.recordCoalescedHit();
          res.json(await inFlight);
          return;
        } catch {
          // Fall through to normal execution if coalesced flight failed
        }
      }
    }

    const fairLimit = geminiController.checkAndConsumeUserRateLimit(authUser.uid, 'media_light');
    if (!fairLimit.allowed) {
      res.setHeader('Retry-After', String(fairLimit.retryAfterSeconds));
      res.status(429).json({
        errorCode: 'quota',
        quotaCause: 'user_limit',
        retryAfterSeconds: fairLimit.retryAfterSeconds,
        error:
          preferredLanguage.startsWith('en')
            ? `You've generated many visuals in a row. Please wait ~${fairLimit.retryAfterSeconds}s.`
            : `Enviaste vários pedidos de geração visual seguidos. Aguarda ~${fairLimit.retryAfterSeconds}s antes de tentar novamente.`,
      });
      return;
    }

    const disciplineLabel = CATEGORY_TITLES[categoryId] ?? 'Geral';
    const langInstruction =
      preferredLanguage === 'en'
        ? 'Write title, caption, SVG text labels, parts, and summaryText strictly in clear English.'
        : preferredLanguage === 'es'
          ? 'Escribe el título, subtítulo, etiquetas SVG, partes y summaryText estrictamente en español claro.'
          : preferredLanguage === 'fr'
            ? 'Rédige le titre, la légende, les étiquettes SVG, les parties et summaryText strictement en français clair.'
            : 'Escreve title, caption, etiquetas do SVG, parts e summaryText EXCLUSIVAMENTE em Português claro e educativo.';

    const generationPrompt = [
      `És o LUC AI, criador visual educativo e ilustrativo desenvolvido por Lucas Lunguenda.`,
      langInstruction,
      `Pedido do utilizador: "${prompt}"`,
      `Área/Disciplina: ${disciplineLabel}`,
      styleNote,
      educationalContext ? `Contexto educativo adicional: ${educationalContext}` : '',
      hasReferenceImage
        ? 'Usa a imagem anexada como referência visual direta e adapta/transforma a ilustração vetorial conforme as instruções do utilizador.'
        : '',
      `Gera uma ilustração vetorial SVG original, rica e extremamente legível (ou diagrama científico/matemático/fluxograma/estrutura molecular/célula biológica, conforme o pedido).`,
      `Regras obrigatórias para o SVG:`,
      `- Usa exatamente viewBox="0 0 800 520" e xmlns="http://www.w3.org/2000/svg".`,
      `- Fundo escuro elegante harmonizado com o LUC AI (#070B19 ou gradiente de #070B19 para #0F1733), com alto contraste para formas e textos (#F8FAFC para texto principal, #94A3B8 para subtextos, #2DD4BF turquesa e #8B5CF6 violeta para destaques, além de cores didáticas distintas como #38BDF8, #F59E0B, #34D399, #FB7185 quando útil).`,
      `- Inclui setas, legendas curtas e sem sobreposição, eixos/fórmulas (se Matemática/Física), blocos/ligações (se Programação/Mapas Conceptuais), átomos/ligações (se Química) ou organelos/estruturas (se Biologia), ou composição artística rica (se ilustração criativa).`,
      `- Mantém o SVG compacto (idealmente entre 3KB e 15KB), SEM <script>, SEM imagens externas e SEM event handlers.`,
      `- Em "parts", lista 3 a 5 partes-chave visíveis na imagem com explicação didática clara.`,
      `- Em "summaryText", escreve uma explicação curta e envolvente (2 a 4 frases) a apresentar a imagem e o que ela ensina.`,
    ]
      .filter(Boolean)
      .join('\n');

    const ai = getGeminiClient(apiKey, hasReferenceImage ? 'v1beta' : undefined);
    const modelsToTry = getCandidateModels();

    const executeVisualGeneration = async (): Promise<Record<string, unknown>> => {
      let parsed: Record<string, unknown> | null = null;
      let cleanSvg = '';
      let lastErr: unknown = null;

      for (const candidate of modelsToTry) {
        try {
          const contents = hasReferenceImage
            ? {
                parts: [
                  {
                    inlineData: {
                      mimeType: String(body.referenceImage?.mimeType),
                      data: String(body.referenceImage?.base64Data),
                    },
                  },
                  { text: generationPrompt },
                ],
              }
            : generationPrompt;

          const { value } = await geminiController.runWithQueueAndBackoff({
            uid: authUser.uid,
            endpoint: '/api/generate-image',
            model: candidate.model,
            priority: 1,
            maxRetries: 2,
            deadlineAtMs: Date.now() + 40_000,
            operation: async () => {
              const response = await ai.models.generateContent({
                model: candidate.model,
                contents,
                config: {
                  thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
                  responseMimeType: 'application/json',
                  abortSignal: AbortSignal.timeout(GENERATE_TIMEOUT_MS),
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      caption: { type: Type.STRING },
                      svg: { type: Type.STRING },
                      summaryText: { type: Type.STRING },
                      parts: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            label: { type: Type.STRING },
                            detail: { type: Type.STRING },
                          },
                          required: ['label', 'detail'],
                        },
                      },
                    },
                    required: ['title', 'caption', 'svg', 'summaryText', 'parts'],
                  },
                },
              });

              const rawText = (response.text ?? '')
                .trim()
                .replace(/^```json\s*/i, '')
                .replace(/```$/i, '')
                .trim();
              if (!rawText) throw new Error('Resposta visual vazia do Gemini.');
              const candidateParsed = JSON.parse(rawText) as Record<string, unknown>;
              const candidateSvg = sanitizeGeneratedSvg(
                typeof candidateParsed.svg === 'string' ? candidateParsed.svg : ''
              );
              if (!candidateSvg) {
                throw new Error('SVG inválido devolvido pelo modelo.');
              }
              return { candidateParsed, candidateSvg };
            },
          });

          parsed = value.candidateParsed;
          cleanSvg = value.candidateSvg;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const classified = classifyGeminiError(err);
          if (classified.errorCode === 'validation' || classified.errorCode === 'auth') {
            throw err;
          }
          continue;
        }
      }

      if (lastErr || !parsed || !cleanSvg) {
        throw lastErr ?? new Error('Não foi possível gerar a imagem neste momento.');
      }

      const rawParts = Array.isArray(parsed.parts) ? parsed.parts : [];
      const parts = rawParts
        .slice(0, 6)
        .map((p) => {
          const item = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
          return {
            label: typeof item.label === 'string' ? item.label.trim().slice(0, 80) : '',
            detail: typeof item.detail === 'string' ? item.detail.trim().slice(0, 260) : '',
          };
        })
        .filter((p) => p.label && p.detail);

      const visualResult = {
        title:
          typeof parsed.title === 'string' && parsed.title.trim()
            ? parsed.title.trim().slice(0, 120)
            : prompt.slice(0, 80),
        caption:
          typeof parsed.caption === 'string' && parsed.caption.trim()
            ? parsed.caption.trim().slice(0, 260)
            : 'Ilustração educativa gerada pelo LUC AI.',
        svg: cleanSvg,
        summaryText:
          typeof parsed.summaryText === 'string' && parsed.summaryText.trim()
            ? parsed.summaryText.trim().slice(0, 800)
            : 'Aqui está a representação visual gerada para ajudar a compreender o tema.',
        parts,
      };

      if (!hasReferenceImage) {
        if (visualCache.size >= MAX_VISUAL_CACHE_SIZE) {
          const oldest = visualCache.keys().next().value;
          if (oldest !== undefined) visualCache.delete(oldest);
        }
        visualCache.set(cacheKey, visualResult);
      }

      return visualResult;
    };

    try {
      const promise = executeVisualGeneration();
      if (!hasReferenceImage) {
        inFlightVisualPromises.set(cacheKey, promise);
      }
      const visualResult = await promise;
      res.json(visualResult);
    } catch (err) {
      const mapped = mapGeminiErrorMessage(err, preferredLanguage);
      if (mapped.retryAfterSeconds) {
        res.setHeader('Retry-After', String(mapped.retryAfterSeconds));
      }
      if (mapped.errorCode === 'timeout' || mapped.errorCode === 'quota') {
        console.warn('[LUC AI Generate Image Notice]', mapped.errorCode, mapped.status);
      } else {
        console.error('[LUC AI Generate Image Error]', err);
      }
      res.status(mapped.status).json({
        error: mapped.message,
        errorCode: mapped.errorCode,
        quotaCause: mapped.quotaCause,
        retryAfterSeconds: mapped.retryAfterSeconds,
      });
    } finally {
      if (!hasReferenceImage) {
        inFlightVisualPromises.delete(cacheKey);
      }
    }
  });

  app.get('/api/ai-images/capabilities', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;
    const forceRefresh = req.query.refresh === '1';
    const openAiStatus = await inspectOpenAiImageAccount(getOptionalOpenAiKey(), {
      forceRefresh,
    });
    res.json({
      availableProviders: getAvailableImageProviders(),
      openAi: openAiStatus,
      styles: Array.from(ALLOWED_AI_IMAGE_STYLES),
      aspectRatios: Array.from(ALLOWED_AI_IMAGE_ASPECTS),
      resolutions: Array.from(ALLOWED_AI_IMAGE_RESOLUTIONS),
      counts: Array.from(ALLOWED_AI_IMAGE_COUNTS),
      storageBucketConfigured: Boolean(configuredStorageBucket),
    });
  });

  app.get('/api/ai-images/quota', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;
    const [usage, openAi] = await Promise.all([
      getEffectiveImageQuotaStatus(authUser.uid),
      inspectOpenAiImageAccount(getOptionalOpenAiKey()),
    ]);
    res.json({
      usage,
      availableProviders: getAvailableImageProviders(),
      openAi,
    });
  });

  app.get('/api/ai-images/history', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;
    try {
      const rows = await listUserImageJobs(authUser.uid, 60);
      res.json({
        jobs: rows.map((row) => {
          let metaItems: Array<{
            id: string;
            mimeType?: string;
            storageProvider?: string;
            storageBucket?: string | null;
            storagePath?: string;
          }> = [];
          if (row.imagesMetaJson) {
            try {
              const parsed = JSON.parse(row.imagesMetaJson);
              if (Array.isArray(parsed)) metaItems = parsed;
            } catch {
              // Ignore malformed JSON
            }
          }

          let rawSavedUrls: string[] = [];
          if (row.imageUrlsJson) {
            try {
              const parsed = JSON.parse(row.imageUrlsJson);
              if (Array.isArray(parsed)) rawSavedUrls = parsed.filter((u): u is string => typeof u === 'string');
            } catch {
              // Ignore malformed JSON
            }
          }

          const freshImages =
            metaItems.length > 0
              ? metaItems.map((it, idx) => ({
                  id: it.id,
                  index: idx,
                  mimeType: it.mimeType || 'image/png',
                  base64Data: '',
                  url: buildSignedImageUrl(it.id, authUser.uid),
                }))
              : rawSavedUrls.map((rawUrl, idx) => {
                  const m = /\/api\/ai-images\/file\/([a-zA-Z0-9_-]{4,80})/.exec(rawUrl);
                  const imageId = m?.[1] || `${row.batchId}_${idx}`;
                  return {
                    id: imageId,
                    index: idx,
                    mimeType: 'image/png',
                    base64Data: '',
                    url: m?.[1] ? buildSignedImageUrl(m[1], authUser.uid) : rawUrl,
                  };
                });

          const freshUrls = freshImages.map((img) => img.url);

          return {
            batchId: row.batchId,
            conversationId: row.conversationId,
            prompt: row.prompt,
            promptDetails: row.promptDetails,
            style: row.style,
            aspectRatio: row.aspectRatio,
            resolution: row.resolution,
            requestedCount: row.requestedCount,
            generatedCount: row.generatedCount,
            provider: row.provider,
            modelUsed: row.modelUsed,
            hasReferenceImage: row.hasReferenceImage,
            status: row.status,
            estimatedCostUnits: row.estimatedCostUnits,
            storageProvider: row.storageProvider,
            imageUrls: freshUrls,
            images: freshImages,
            errorCode: row.errorCode,
            error: row.errorMessage,
            createdAt: row.createdAt.getTime(),
            completedAt: row.completedAt ? row.completedAt.getTime() : null,
          };
        }),
      });
    } catch (err) {
      console.error('[LUC AI Image History Error]', err);
      res.status(500).json({ error: 'Erro ao carregar histórico de imagens.' });
    }
  });

  app.delete('/api/ai-images/:batchId', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const batchId = String(req.params.batchId ?? '').trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(batchId)) {
      res.status(400).json({ error: 'Identificador de lote inválido.' });
      return;
    }

    try {
      const deletedRow = await deleteImageJobForUser(batchId, authUser.uid).catch((err) => {
        console.warn('[LUC AI Image DB Delete Notice]', err instanceof Error ? err.message : err);
        return null;
      });

      const storagePaths = new Set<string>();
      const imageIds = new Set<string>();
      const targetBuckets = new Set<string>();

      if (configuredStorageBucket) {
        targetBuckets.add(configuredStorageBucket);
      }
      if (deletedRow?.storageBucket) {
        targetBuckets.add(deletedRow.storageBucket);
      }

      if (deletedRow?.imagesMetaJson) {
        try {
          const items = JSON.parse(deletedRow.imagesMetaJson) as Array<{
            id?: string;
            storagePath?: string;
            storageBucket?: string | null;
          }>;
          for (const it of items) {
            if (it?.id) imageIds.add(it.id);
            if (it?.storagePath) storagePaths.add(it.storagePath);
            if (it?.storageBucket) targetBuckets.add(it.storageBucket);
          }
        } catch {
          // Ignore malformed JSON
        }
      }

      if (deletedRow?.storagePathsJson) {
        try {
          const paths = JSON.parse(deletedRow.storagePathsJson) as string[];
          for (const p of paths) {
            if (typeof p === 'string' && p.trim()) storagePaths.add(p.trim());
          }
        } catch {
          // Ignore malformed JSON
        }
      }

      // Remove from Firebase Cloud Storage (scoped strictly to user's own uid/batchId or verified row)
      for (const bucketName of targetBuckets) {
        try {
          const bucket = adminStorage.bucket(bucketName);
          for (const sp of storagePaths) {
            if (sp.includes('/')) {
              await bucket.file(sp).delete({ ignoreNotFound: true }).catch(() => {});
            }
          }
          await bucket
            .deleteFiles({
              prefix: `images/${authUser.uid}/${batchId}/`,
              force: true,
            })
            .catch(() => {});
        } catch (storageErr) {
          console.warn(
            '[LUC AI Image Storage Delete Warning]',
            storageErr instanceof Error ? storageErr.message : storageErr
          );
        }
      }

      // Remove confined local disk cache and in-memory metadata
      for (const [key, meta] of storedImageMetaMap.entries()) {
        if (meta.uid === authUser.uid && (meta.batchId === batchId || imageIds.has(meta.id))) {
          storedImageMetaMap.delete(key);
          imageIds.add(meta.id);
          try {
            fs.rmSync(resolveConfinedImagePath(meta.fileName), { force: true });
            fs.rmSync(resolveConfinedImagePath(`${meta.id}.json`), { force: true });
          } catch {
            // Ignore cleanup failure
          }
        }
      }

      for (const id of imageIds) {
        for (const ext of ['png', 'jpg', 'webp']) {
          try {
            fs.rmSync(resolveConfinedImagePath(`${id}.${ext}`), { force: true });
          } catch {
            // Ignore
          }
        }
        try {
          fs.rmSync(resolveConfinedImagePath(`${id}.json`), { force: true });
        } catch {
          // Ignore
        }
      }

      res.json({ ok: true, batchId, deleted: Boolean(deletedRow) });
    } catch (err) {
      console.error('[LUC AI Image Delete Error]', err);
      res.status(500).json({ error: 'Erro ao eliminar a imagem do servidor.' });
    }
  });

  app.get('/api/ai-images/file/:imageId', async (req: Request, res: Response) => {
    const imageId = String(req.params.imageId ?? '').trim();
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(imageId)) {
      res.status(400).json({ error: 'Identificador de imagem inválido.' });
      return;
    }

    let meta = loadStoredImageMeta(imageId);
    if (!meta) {
      try {
        const dbMatch = await findImageJobStorageByImageId(imageId);
        if (dbMatch) {
          const sp = dbMatch.item.storagePath || `${imageId}.png`;
          meta = {
            id: imageId,
            batchId: dbMatch.row.batchId,
            uid: dbMatch.row.userId,
            mimeType: dbMatch.item.mimeType || 'image/png',
            fileName: path.basename(sp),
            storageProvider:
              dbMatch.item.storageProvider === 'firebase-storage'
                ? 'firebase-storage'
                : 'server-disk',
            storageBucket: dbMatch.item.storageBucket ?? dbMatch.row.storageBucket ?? null,
            storagePath: sp,
            createdAt: dbMatch.row.createdAt.getTime(),
          };
        }
      } catch (dbErr) {
        console.warn(
          '[LUC AI Image DB Lookup Notice]',
          dbErr instanceof Error ? dbErr.message : dbErr
        );
      }
    }

    if (!meta) {
      res.status(404).json({ error: 'Imagem não encontrada ou expirada.' });
      return;
    }

    const qUid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
    const qExp = Number(req.query.exp);
    const qSig = typeof req.query.sig === 'string' ? req.query.sig.trim() : '';

    const hasValidSig =
      qUid === meta.uid && verifyImageSignature(imageId, qUid, qExp, qSig);

    if (!hasValidSig) {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Autorização necessária para aceder a esta imagem.' });
        return;
      }
      const authUser = await verifyAuthorizedUserWithUid(req, res);
      if (!authUser) return;
      if (authUser.uid !== meta.uid) {
        res.status(403).json({ error: 'Sem permissão para aceder a esta imagem.' });
        return;
      }
    }

    try {
      let data: Buffer | null = null;
      const filePath = resolveConfinedImagePath(meta.fileName);
      if (fs.existsSync(filePath)) {
        data = fs.readFileSync(filePath);
      } else if (meta.storageBucket || configuredStorageBucket) {
        const bucketName = meta.storageBucket || configuredStorageBucket;
        const candidatePaths = Array.from(
          new Set(
            [
              meta.storagePath && meta.storagePath.includes('/') ? meta.storagePath : null,
              meta.batchId ? `images/${meta.uid}/${meta.batchId}/${meta.fileName}` : null,
            ].filter((p): p is string => Boolean(p))
          )
        );
        for (const candidatePath of candidatePaths) {
          try {
            const bucket = adminStorage.bucket(bucketName);
            const file = bucket.file(candidatePath);
            const [exists] = await file.exists();
            if (exists) {
              const [downloaded] = await file.download();
              data = downloaded;
              // Warm local disk & meta cache cleanly for subsequent fast reads
              try {
                fs.mkdirSync(MEDIA_IMAGES_DIR, { recursive: true });
                fs.writeFileSync(filePath, downloaded);
                storedImageMetaMap.set(imageId, meta);
                fs.writeFileSync(resolveConfinedImagePath(`${imageId}.json`), JSON.stringify(meta));
              } catch {
                // Non-blocking warm-cache write
              }
              break;
            }
          } catch (storageErr) {
            console.warn(
              '[LUC AI Image Storage Download Warning]',
              storageErr instanceof Error ? storageErr.message : storageErr
            );
          }
        }
      }

      if (!data) {
        res.status(404).json({ error: 'Ficheiro de imagem não encontrado.' });
        return;
      }

      res.setHeader('Content-Type', meta.mimeType || 'image/png');
      res.setHeader('Content-Length', String(data.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=604800');
      res.send(data);
    } catch {
      res.status(500).json({ error: 'Erro ao ler imagem gerada.' });
    }
  });

  async function loadUserChatImageBytes(
    imageId: string,
    uid: string
  ): Promise<{ mimeType: string; base64Data: string } | null> {
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(imageId)) return null;
    let meta = loadStoredImageMeta(imageId);
    if (!meta) {
      try {
        const dbMatch = await findImageJobStorageByImageId(imageId, uid);
        if (dbMatch) {
          const sp = dbMatch.item.storagePath || `${imageId}.png`;
          meta = {
            id: imageId,
            batchId: dbMatch.row.batchId,
            uid: dbMatch.row.userId,
            mimeType: dbMatch.item.mimeType || 'image/png',
            fileName: path.basename(sp),
            storageProvider:
              dbMatch.item.storageProvider === 'firebase-storage'
                ? 'firebase-storage'
                : 'server-disk',
            storageBucket: dbMatch.item.storageBucket ?? dbMatch.row.storageBucket ?? null,
            storagePath: sp,
            createdAt: dbMatch.row.createdAt.getTime(),
          };
        }
      } catch {
        return null;
      }
    }
    if (!meta || meta.uid !== uid) return null;

    const filePath = resolveConfinedImagePath(meta.fileName);
    if (fs.existsSync(filePath)) {
      return {
        mimeType: meta.mimeType || 'image/png',
        base64Data: fs.readFileSync(filePath).toString('base64'),
      };
    }

    if (meta.storageBucket || configuredStorageBucket) {
      const bucketName = meta.storageBucket || configuredStorageBucket;
      const candidatePaths = Array.from(
        new Set(
          [
            meta.storagePath && meta.storagePath.includes('/') ? meta.storagePath : null,
            meta.batchId ? `images/${meta.uid}/${meta.batchId}/${meta.fileName}` : null,
          ].filter((p): p is string => Boolean(p))
        )
      );
      for (const candidatePath of candidatePaths) {
        try {
          const file = adminStorage.bucket(bucketName).file(candidatePath);
          const [exists] = await file.exists();
          if (exists) {
            const [downloaded] = await file.download();
            return {
              mimeType: meta.mimeType || 'image/png',
              base64Data: downloaded.toString('base64'),
            };
          }
        } catch {
          // Try next candidate
        }
      }
    }
    return null;
  }

  app.post('/api/chat/upload-image', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const body = req.body as {
      mimeType?: unknown;
      base64Data?: unknown;
      name?: unknown;
      conversationId?: unknown;
    };

    const rawMime = typeof body?.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const normalizedMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    const allowedChatImageMimes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    if (!allowedChatImageMimes.has(normalizedMime)) {
      res.status(400).json({
        error: 'Formato de imagem não suportado. Usa JPG, JPEG, PNG ou WEBP.',
      });
      return;
    }

    const base64Data =
      typeof body?.base64Data === 'string' ? body.base64Data.trim() : '';
    if (!base64Data || base64Data.length > 6_000_000) {
      res.status(400).json({
        error: 'A imagem enviada é inválida ou excede o limite de tamanho permitido.',
      });
      return;
    }

    const cleanName =
      typeof body?.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 120)
        : 'imagem.png';
    const conversationId =
      typeof body?.conversationId === 'string' && body.conversationId.trim()
        ? body.conversationId.trim().slice(0, 128)
        : null;

    const imageId = `uimg_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const batchId = `chat_${imageId}`;

    try {
      const persisted = await persistGeneratedImageFile(
        imageId,
        batchId,
        authUser.uid,
        normalizedMime,
        base64Data
      );
      const url = buildSignedImageUrl(imageId, authUser.uid);

      await createImageJobRecord({
        batchId,
        userId: authUser.uid,
        userEmail: authUser.email || `${authUser.uid}@users.luc.local`,
        conversationId,
        prompt: cleanName,
        style: 'chat-attachment',
        aspectRatio: 'auto',
        resolution: 'original',
        requestedCount: 1,
        provider: 'chat-upload',
        modelUsed: 'user-upload',
        hasReferenceImage: false,
        moderationPassed: true,
        estimatedCostUnits: 0,
        status: 'completed',
      }).catch(() => null);

      await updateImageJobRecord(batchId, authUser.uid, {
        status: 'completed',
        provider: 'chat-upload',
        generatedCount: 1,
        estimatedCostUnits: 0,
        storageProvider: persisted.storageProvider,
        storageBucket: persisted.storageBucket,
        storagePathsJson: JSON.stringify([persisted.storagePath]),
        imageUrlsJson: JSON.stringify([url]),
        imagesMetaJson: JSON.stringify([
          {
            id: imageId,
            mimeType: normalizedMime,
            storageProvider: persisted.storageProvider,
            storageBucket: persisted.storageBucket,
            storagePath: persisted.storagePath,
          },
        ]),
        completedAt: new Date(),
      }).catch(() => {});

      res.json({
        ok: true,
        id: imageId,
        url,
        mimeType: normalizedMime,
        storageProvider: persisted.storageProvider,
      });
    } catch (err) {
      console.error('[LUC AI Chat Image Upload Error]', err);
      res.status(500).json({ error: 'Não foi possível guardar a imagem enviada.' });
    }
  });

  app.post('/api/ai-images/enhance-prompt', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({ error: 'GEMINI_API_KEY não configurada no servidor.' });
      return;
    }

    const body = req.body as {
      prompt?: unknown;
      style?: unknown;
      aspectRatio?: unknown;
      preferredLanguage?: unknown;
    };

    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 800) : '';
    if (prompt.length < 3) {
      res.status(400).json({
        error: 'Escreve primeiro uma ideia base (pelo menos 3 caracteres) para melhorar os detalhes.',
      });
      return;
    }

    const style =
      typeof body?.style === 'string' && ALLOWED_AI_IMAGE_STYLES.has(body.style)
        ? body.style
        : 'photorealistic';
    const aspectRatio =
      typeof body?.aspectRatio === 'string' && ALLOWED_AI_IMAGE_ASPECTS.has(body.aspectRatio)
        ? body.aspectRatio
        : '1:1';
    const preferredLanguage =
      typeof body?.preferredLanguage === 'string' ? body.preferredLanguage : 'pt';
    const langName = isSupportedLanguage(preferredLanguage)
      ? LANGUAGE_NAMES[preferredLanguage]
      : 'Português';

    const enhanceCacheKey = `${style}::${aspectRatio}::${langName}::${prompt.toLowerCase()}`;
    const cachedEnhanced = enhancePromptCache.get(enhanceCacheKey);
    if (cachedEnhanced) {
      geminiController.recordCacheHit();
      res.json({ enhancedDetails: cachedEnhanced });
      return;
    }

    const fairLimit = geminiController.checkAndConsumeUserRateLimit(authUser.uid, 'enhance');
    if (!fairLimit.allowed) {
      res.setHeader('Retry-After', String(fairLimit.retryAfterSeconds));
      res.status(429).json({
        errorCode: 'quota',
        quotaCause: 'user_limit',
        retryAfterSeconds: fairLimit.retryAfterSeconds,
        error:
          preferredLanguage.startsWith('en')
            ? `Too many prompt enhancement requests in a row. Please wait ~${fairLimit.retryAfterSeconds}s.`
            : `Demasiados pedidos seguidos para melhorar detalhes. Aguarda ~${fairLimit.retryAfterSeconds}s.`,
      });
      return;
    }

    try {
      const ai = getGeminiClient(apiKey);
      const { value: enhancedDetails } = await geminiController.runWithQueueAndBackoff({
        uid: authUser.uid,
        endpoint: '/api/ai-images/enhance-prompt',
        model: FALLBACK_GEMINI_MODEL,
        priority: 1,
        maxRetries: 2,
        deadlineAtMs: Date.now() + 20_000,
        operation: async () => {
          const response = await ai.models.generateContent({
            model: FALLBACK_GEMINI_MODEL,
            contents: [
              `Atua como diretor de fotografia e artista visual do LUC AI.`,
              `A partir do pedido base: "${prompt}"`,
              `Estilo escolhido: ${style} | Formato: ${aspectRatio}`,
              `Escreve em ${langName} uma linha curta e fiel de detalhes visuais complementares (iluminação, câmara/lente, texturas materiais, nitidez e profundidade), entre 15 e 35 palavras.`,
              `REGRA OBRIGATÓRIA: NÃO alteres nem inventes pessoas, género, idade, roupa, cores, objetos, ações ou local do pedido original. Apenas enriquece a qualidade visual sem aspas nem markdown.`,
            ].join('\n'),
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
              abortSignal: AbortSignal.timeout(9_000),
            },
          });

          const textOut = (response.text ?? '').trim().replace(/^["']|["']$/g, '').slice(0, 400);
          if (!textOut) {
            throw new Error('Resposta vazia ao enriquecer detalhes.');
          }
          return textOut;
        },
      });

      if (enhancePromptCache.size >= MAX_ENHANCE_CACHE_SIZE) {
        const oldest = enhancePromptCache.keys().next().value;
        if (oldest !== undefined) enhancePromptCache.delete(oldest);
      }
      enhancePromptCache.set(enhanceCacheKey, enhancedDetails);
      res.json({ enhancedDetails });
    } catch (err) {
      const mapped = mapGeminiErrorMessage(err, preferredLanguage);
      if (mapped.retryAfterSeconds) {
        res.setHeader('Retry-After', String(mapped.retryAfterSeconds));
      }
      res.status(mapped.status).json({
        error: mapped.message,
        errorCode: mapped.errorCode,
        quotaCause: mapped.quotaCause,
        retryAfterSeconds: mapped.retryAfterSeconds,
      });
    }
  });

  app.post('/api/ai-images', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const geminiKey = getConfiguredApiKey();
    const openAiKey = getOptionalOpenAiKey();
    const stabilityKey = getOptionalStabilityKey();

    if (!geminiKey && !openAiKey && !stabilityKey) {
      res.status(503).json({
        errorCode: 'auth',
        error:
          'O serviço de geração de imagens não está configurado no servidor (define GEMINI_API_KEY, OPENAI_API_KEY ou STABILITY_API_KEY em Settings > Secrets).',
      });
      return;
    }

    const body = req.body as {
      prompt?: unknown;
      promptDetails?: unknown;
      conversationId?: unknown;
      idempotencyKey?: unknown;
      style?: unknown;
      aspectRatio?: unknown;
      resolution?: unknown;
      count?: unknown;
      highQuality?: unknown;
      provider?: unknown;
      preferredLanguage?: unknown;
      rightsConfirmed?: unknown;
      referenceImage?: { mimeType?: unknown; base64Data?: unknown };
    };

    const preferredLanguage =
      typeof body?.preferredLanguage === 'string' ? body.preferredLanguage : 'pt';
    const rawPrompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    const prompt = rawPrompt.slice(0, 1000);
    if (prompt.length < 3) {
      res.status(400).json({
        errorCode: 'validation',
        error: 'Escreve uma descrição clara (pelo menos 3 caracteres) para gerar a imagem.',
      });
      return;
    }

    const promptDetails =
      typeof body?.promptDetails === 'string' ? body.promptDetails.trim().slice(0, 500) : '';
    const conversationId =
      typeof body?.conversationId === 'string' && body.conversationId.trim()
        ? body.conversationId.trim().slice(0, 128)
        : null;
    const idempotencyKey =
      typeof body?.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim().slice(0, 128)
        : null;

    const style =
      typeof body?.style === 'string' && ALLOWED_AI_IMAGE_STYLES.has(body.style)
        ? body.style
        : 'photorealistic';

    const aspectRatio =
      typeof body?.aspectRatio === 'string' && ALLOWED_AI_IMAGE_ASPECTS.has(body.aspectRatio)
        ? (body.aspectRatio as '1:1' | '9:16' | '16:9')
        : '1:1';

    const resolution =
      typeof body?.resolution === 'string' && ALLOWED_AI_IMAGE_RESOLUTIONS.has(body.resolution)
        ? (body.resolution as 'standard' | '1K' | '2K' | '4K')
        : 'standard';

    const countNum = Number(body?.count ?? 1);
    if (!ALLOWED_AI_IMAGE_COUNTS.has(countNum)) {
      res.status(400).json({
        errorCode: 'validation',
        error: 'Podes gerar exatamente 1, 2 ou 4 imagens por pedido.',
      });
      return;
    }

    let refImage: { mimeType: string; base64Data: string } | null = null;
    if (body?.referenceImage !== undefined && body.referenceImage !== null) {
      const mimeType =
        typeof body.referenceImage.mimeType === 'string'
          ? body.referenceImage.mimeType.trim().toLowerCase()
          : '';
      const base64Data =
        typeof body.referenceImage.base64Data === 'string'
          ? body.referenceImage.base64Data.trim()
          : '';

      if (!ALLOWED_REF_IMAGE_MIMES.has(mimeType) || base64Data.length === 0) {
        res.status(400).json({
          errorCode: 'validation',
          error: 'Formato de fotografia de referência inválido. Usa JPG, PNG ou WebP.',
        });
        return;
      }
      if (base64Data.length > 6_500_000) {
        res.status(400).json({
          errorCode: 'validation',
          error: 'A fotografia de referência é demasiado grande. Usa uma imagem até ~4,5 MB.',
        });
        return;
      }
      if (body.rightsConfirmed !== true) {
        res.status(400).json({
          errorCode: 'rights',
          error:
            'Confirma primeiro que possuis os direitos ou permissão para transformar a fotografia de referência.',
        });
        return;
      }
      refImage = { mimeType, base64Data };
    }

    // 1. Idempotency deduplication check in Cloud SQL (prevents double charges on retries/double-clicks)
    if (idempotencyKey) {
      try {
        const existingJob = await findImageJobByIdempotencyKey(authUser.uid, idempotencyKey);
        if (existingJob) {
          if (existingJob.status === 'completed' && existingJob.imageUrlsJson) {
            const existingUrls = JSON.parse(existingJob.imageUrlsJson) as string[];
            const existingUsage = await getEffectiveImageQuotaStatus(authUser.uid);
            res.json({
              batchId: existingJob.batchId,
              deduplicated: true,
              status: existingJob.status,
              prompt: existingJob.prompt,
              promptDetails: existingJob.promptDetails ?? undefined,
              style: existingJob.style,
              aspectRatio: existingJob.aspectRatio,
              resolution: existingJob.resolution,
              requestedCount: existingJob.requestedCount,
              provider: existingJob.provider,
              modelUsed: existingJob.modelUsed,
              hasReferenceImage: existingJob.hasReferenceImage,
              storageProvider: existingJob.storageProvider,
              estimatedCostUnits: existingJob.estimatedCostUnits,
              partialFailureCount: Math.max(0, existingJob.requestedCount - existingJob.generatedCount),
              imageUrls: existingUrls,
              images: existingUrls.map((url, idx) => ({
                id: `${existingJob.batchId}_${idx}`,
                index: idx,
                mimeType: 'image/png',
                base64Data: '',
                url,
              })),
              usage: existingUsage,
            });
            return;
          }
          if (existingJob.status === 'queued' || existingJob.status === 'processing') {
            res.status(409).json({
              errorCode: 'duplicate',
              error: 'Este pedido de geração de imagem já está em processamento.',
            });
            return;
          }
        }
      } catch {
        // Non-blocking idempotency read
      }
    }

    // 2. Concurrent in-flight request lock for same user + payload fingerprint
    const dedupeFingerprint = idempotencyKey
      ? `${authUser.uid}::idemp::${idempotencyKey}`
      : `${authUser.uid}::hash::${crypto
          .createHash('sha256')
          .update(`${prompt}|${promptDetails}|${style}|${aspectRatio}|${resolution}|${countNum}|${Boolean(refImage)}`)
          .digest('hex')
          .slice(0, 16)}`;

    const existingFlight = inFlightImageRequests.get(dedupeFingerprint);
    if (existingFlight && Date.now() - existingFlight < AI_IMAGE_TIMEOUT_MS) {
      res.status(409).json({
        errorCode: 'duplicate',
        error: 'Pedido duplicado detetado enquanto a imagem anterior ainda está a ser gerada.',
      });
      return;
    }

    inFlightImageRequests.set(dedupeFingerprint, Date.now());
    let batchIdCreated: string | null = null;

    try {
      // 3. Pre-flight Content Moderation BEFORE quota/API credit spending
      const moderation = await moderateMediaRequest({
        prompt,
        promptDetails,
        referenceImage: refImage,
        openAiKey,
        preferredLanguage,
      });
      if (!moderation.allowed) {
        res.status(422).json({
          errorCode: 'safety',
          flaggedCategories: moderation.flaggedCategories,
          moderationProvider: moderation.providerUsed,
          error: moderation.reason,
        });
        return;
      }

      // 4. Durable Cloud SQL Quota & Cost Control check
      const usage = await getEffectiveImageQuotaStatus(authUser.uid);
      if (usage.hourlyUsed + countNum > usage.hourlyLimit) {
        res.status(429).json({
          errorCode: 'quota',
          retryAfterSeconds: Math.max(30, Math.ceil((usage.resetAt - Date.now()) / 1000)),
          usage,
          error: `Atingiste o limite por hora de geração de imagens (${usage.hourlyUsed}/${usage.hourlyLimit}). Aguarda alguns minutos antes de gerar novas imagens.`,
        });
        return;
      }
      if (usage.dailyUsed + countNum > usage.dailyLimit) {
        res.status(429).json({
          errorCode: 'quota',
          retryAfterSeconds: 300,
          usage,
          error: `Atingiste o limite diário de ${usage.dailyLimit} imagens geradas por conta. Volta amanhã para continuar a criar.`,
        });
        return;
      }
      if (usage.dailyCostUnitsUsed >= usage.dailyCostBudgetUnits) {
        res.status(429).json({
          errorCode: 'quota',
          retryAfterSeconds: 300,
          usage,
          error: 'O orçamento diário de proteção de custos para geração de imagens foi atingido. Tenta novamente amanhã.',
        });
        return;
      }

      const requestedProviderRaw =
        typeof body?.provider === 'string' ? body.provider.trim().toLowerCase() : 'auto';
      const requestedProvider =
        requestedProviderRaw === 'dall-e-3' ||
        requestedProviderRaw === 'gpt-image' ||
        requestedProviderRaw === 'gpt-image-2.6'
          ? 'openai'
          : requestedProviderRaw;

      let selectedProvider: 'openai' | 'gemini' | 'stable-diffusion' = 'openai';

      if (requestedProvider === 'openai') {
        if (!openAiKey) {
          res.status(400).json({
            errorCode: 'auth',
            error: 'O fornecedor OpenAI GPT Image requer OPENAI_API_KEY configurada em Settings > Secrets.',
          });
          return;
        }
        selectedProvider = 'openai';
      } else if (requestedProvider === 'gemini') {
        if (!geminiKey) {
          res.status(400).json({
            errorCode: 'auth',
            error: 'O fornecedor Gemini requer GEMINI_API_KEY configurada em Settings > Secrets.',
          });
          return;
        }
        selectedProvider = 'gemini';
      } else if (requestedProvider === 'stable-diffusion') {
        if (!stabilityKey) {
          res.status(400).json({
            errorCode: 'auth',
            error: 'O fornecedor Stable Diffusion requer STABILITY_API_KEY configurada em Settings > Secrets.',
          });
          return;
        }
        selectedProvider = 'stable-diffusion';
      } else {
        if (openAiKey) {
          selectedProvider = 'openai';
        } else if (geminiKey) {
          selectedProvider = 'gemini';
        } else if (stabilityKey) {
          selectedProvider = 'stable-diffusion';
        }
      }

      const highQuality = Boolean(body?.highQuality) || resolution !== 'standard';
      const openAiRequestedModel =
        requestedProviderRaw === 'dall-e-3'
          ? 'dall-e-3'
          : requestedProviderRaw === 'gpt-image-2.6'
            ? 'gpt-image-2.6-sunburst'
            : null;
      const openAiStatus =
        selectedProvider === 'openai' && openAiKey
          ? await inspectOpenAiImageAccount(openAiKey)
          : null;

      const initialModelLabel =
        selectedProvider === 'openai'
          ? openAiRequestedModel || openAiStatus?.preferredModel || 'gpt-image-1.5'
          : selectedProvider === 'stable-diffusion'
            ? 'stable-image-core'
            : highQuality
              ? AI_IMAGE_HQ_MODEL
              : AI_IMAGE_PRIMARY_MODEL;

      const estimatedCostUnits = estimateImageCostUnits({
        provider: selectedProvider,
        modelUsed: initialModelLabel,
        resolution,
        count: countNum,
        hasReferenceImage: Boolean(refImage),
      });

      const batchId = `batch_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      batchIdCreated = batchId;

      await createImageJobRecord({
        batchId,
        userId: authUser.uid,
        userEmail: authUser.email || `${authUser.uid}@users.luc.local`,
        conversationId,
        idempotencyKey,
        prompt,
        promptDetails: promptDetails || null,
        style,
        aspectRatio,
        resolution,
        requestedCount: countNum,
        provider: selectedProvider,
        modelUsed: initialModelLabel,
        hasReferenceImage: Boolean(refImage),
        moderationPassed: true,
        estimatedCostUnits,
        status: 'processing',
      }).catch((dbErr) => {
        console.warn('[LUC AI Image Job DB Create Notice]', dbErr instanceof Error ? dbErr.message : dbErr);
      });

      const generateWithStability = async (index: number) => {
        const enhancedPrompt = buildPhotorealisticImagePrompt(
          prompt,
          style,
          Boolean(refImage),
          index,
          countNum,
          promptDetails
        );
        const form = new FormData();
        form.append('prompt', enhancedPrompt.slice(0, 3000));
        form.append('aspect_ratio', aspectRatio);
        form.append('output_format', 'png');
        if (refImage) {
          const refBuf = Buffer.from(refImage.base64Data, 'base64');
          form.append('image', new Blob([refBuf], { type: refImage.mimeType }), 'reference.png');
          form.append('mode', 'image-to-image');
          form.append('strength', '0.68');
        }

        const resp = await fetch('https://api.stability.ai/v2beta/stable-image/generate/core', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${stabilityKey}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(AI_IMAGE_TIMEOUT_MS),
          body: form,
        });

        const data = (await resp.json()) as { image?: string; errors?: string[] };
        if (!resp.ok || !data.image) {
          throw new Error(data.errors?.join('; ') || `STABILITY_HTTP_${resp.status}`);
        }
        return {
          index,
          mimeType: 'image/png',
          base64Data: data.image,
          modelUsed: 'stable-image-core',
        };
      };

      const generateWithGemini = async (index: number) => {
        const ai = getGeminiClient(geminiKey!);
        const enhancedPrompt = buildPhotorealisticImagePrompt(
          prompt,
          style,
          Boolean(refImage),
          index,
          countNum,
          promptDetails
        );

        const parts = refImage
          ? [
              {
                inlineData: {
                  data: refImage.base64Data,
                  mimeType: refImage.mimeType,
                },
              },
              { text: enhancedPrompt },
            ]
          : [{ text: enhancedPrompt }];

        const callModel = async (modelName: string) => {
          const hqSize =
            resolution === '4K' ? '4K' : resolution === '2K' ? '2K' : '1K';
          const supportsCustomSize =
            modelName === AI_IMAGE_HQ_MODEL || modelName === AI_IMAGE_PRO_FALLBACK_MODEL;
          const response = await ai.models.generateContent({
            model: modelName,
            contents: { parts },
            config: {
              imageConfig: {
                aspectRatio,
                ...(supportsCustomSize ? { imageSize: hqSize } : {}),
              },
              abortSignal: AbortSignal.timeout(AI_IMAGE_TIMEOUT_MS),
            },
          });

          const candidate = response.candidates?.[0];
          const finishReason = String(candidate?.finishReason ?? '');
          if (
            finishReason.toUpperCase().includes('SAFETY') ||
            finishReason.toUpperCase().includes('PROHIBITED')
          ) {
            throw new Error('IMAGE_SAFETY_BLOCKED');
          }

          const outParts = candidate?.content?.parts ?? [];
          for (const p of outParts) {
            if (p.inlineData?.data) {
              return {
                index,
                mimeType: p.inlineData.mimeType ?? 'image/png',
                base64Data: p.inlineData.data,
                modelUsed: modelName,
              };
            }
          }

          const textFallback = outParts
            .map((p) => p.text)
            .filter(Boolean)
            .join(' ')
            .trim();
          throw new Error(
            textFallback
              ? `MODEL_NO_IMAGE: ${textFallback.slice(0, 180)}`
              : 'MODEL_EMPTY_IMAGE_RESPONSE'
          );
        };

        const rawOrderedCandidates = highQuality
          ? [AI_IMAGE_HQ_MODEL, AI_IMAGE_PRO_FALLBACK_MODEL, AI_IMAGE_PRIMARY_MODEL]
          : [AI_IMAGE_PRIMARY_MODEL, AI_IMAGE_HQ_MODEL, AI_IMAGE_PRO_FALLBACK_MODEL];
        const candidateModels = geminiController
          .selectCandidateModels(
            rawOrderedCandidates.map((model) => ({
              model,
              thinkingLevel: ThinkingLevel.MINIMAL,
            }))
          )
          .map((c) => c.model);

        let lastGeminiErr: unknown = null;
        for (let ci = 0; ci < candidateModels.length; ci += 1) {
          const candidateModel = candidateModels[ci];
          const hasFallback = ci + 1 < candidateModels.length;
          try {
            const { value } = await geminiController.runWithQueueAndBackoff({
              uid: authUser.uid,
              endpoint: '/api/ai-images',
              model: candidateModel,
              priority: 1,
              maxRetries: hasFallback ? 1 : 2,
              baseDelayMs: 500,
              maxRetryWaitMs: hasFallback ? 1800 : 5000,
              skipRetryWaitOverMs: hasFallback ? 2000 : undefined,
              deadlineAtMs: Date.now() + AI_IMAGE_TIMEOUT_MS,
              operation: () => callModel(candidateModel),
            });
            return value;
          } catch (err) {
            lastGeminiErr = err;
            const errMsg = (err instanceof Error ? err.message : String(err)).toLowerCase();
            if (errMsg.includes('image_safety_blocked')) {
              throw err;
            }
            const classified = classifyGeminiError(err);
            if (classified.errorCode === 'auth' || !hasFallback) {
              throw err;
            }
            console.info(
              `[LUC AI Image] Switching from ${candidateModel} (${classified.httpStatus}/${classified.cause}) to ${candidateModels[ci + 1]}`
            );
          }
        }
        throw lastGeminiErr ?? new Error('MODEL_EMPTY_IMAGE_RESPONSE');
      };

      let rawImages: Array<{
        index: number;
        mimeType: string;
        base64Data: string;
        modelUsed: string;
      }> = [];
      let actualProviderUsed = selectedProvider;
      let actualModelUsed = initialModelLabel;
      let openAiAccountUsed = openAiStatus;

      if (selectedProvider === 'openai') {
        try {
          const oaResult = await generateOrEditWithOpenAi({
            openAiKey: openAiKey!,
            prompt,
            aspectRatio,
            resolution,
            highQuality,
            count: countNum,
            referenceImage: refImage,
            requestedModel: openAiRequestedModel,
            timeoutMs: AI_IMAGE_TIMEOUT_MS,
            buildPromptForIndex: (idx) =>
              buildPhotorealisticImagePrompt(
                prompt,
                style,
                Boolean(refImage),
                idx,
                countNum,
                promptDetails
              ),
          });
          rawImages = oaResult.images;
          actualModelUsed = oaResult.modelUsed;
          openAiAccountUsed = oaResult.accountStatus;
        } catch (openAiErr) {
          const mappedErr = mapAiImageErrorMessage(openAiErr, preferredLanguage);
          if (requestedProvider === 'auto' && mappedErr.errorCode !== 'safety') {
            if (geminiKey) {
              actualProviderUsed = 'gemini';
            } else if (stabilityKey) {
              actualProviderUsed = 'stable-diffusion';
            } else {
              throw openAiErr;
            }
          } else {
            throw openAiErr;
          }
        }
      }

      if (rawImages.length === 0) {
        const results = await Promise.allSettled(
          Array.from({ length: countNum }, async (_, idx) => {
            if (actualProviderUsed === 'stable-diffusion') {
              return generateWithStability(idx);
            }
            try {
              return await generateWithGemini(idx);
            } catch (geminiErr) {
              const mapped = mapAiImageErrorMessage(geminiErr, preferredLanguage);
              if (
                requestedProvider === 'auto' &&
                stabilityKey &&
                (mapped.errorCode === 'billing' ||
                  mapped.errorCode === 'quota' ||
                  mapped.errorCode === 'server')
              ) {
                actualProviderUsed = 'stable-diffusion';
                return generateWithStability(idx);
              }
              throw geminiErr;
            }
          })
        );

        let firstError: unknown = null;
        for (const r of results) {
          if (r.status === 'fulfilled') {
            actualModelUsed = r.value.modelUsed;
            rawImages.push(r.value);
          } else if (!firstError) {
            firstError = r.reason;
          }
        }
        if (rawImages.length === 0) {
          throw firstError ?? new Error('Nenhuma imagem foi devolvida pelo modelo de IA.');
        }
      }

      rawImages.sort((a, b) => a.index - b.index);

      const generatedImages: Array<{
        id: string;
        index: number;
        mimeType: string;
        base64Data: string;
        url: string;
      }> = [];
      const storedMetaEntries: Array<{
        id: string;
        mimeType: string;
        storageProvider: 'firebase-storage' | 'server-disk';
        storageBucket: string | null;
        storagePath: string;
      }> = [];

      for (const img of rawImages) {
        const imageId = `img_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const persisted = await persistGeneratedImageFile(
          imageId,
          batchId,
          authUser.uid,
          img.mimeType,
          img.base64Data
        );
        const url = buildSignedImageUrl(imageId, authUser.uid);
        generatedImages.push({
          id: imageId,
          index: img.index,
          mimeType: img.mimeType,
          base64Data: img.base64Data,
          url,
        });
        storedMetaEntries.push({
          id: imageId,
          mimeType: img.mimeType,
          storageProvider: persisted.storageProvider,
          storageBucket: persisted.storageBucket,
          storagePath: persisted.storagePath,
        });
      }

      consumeUserImageQuota(authUser.uid, generatedImages.length);
      const imageUrls = generatedImages.map((img) => img.url);
      const primaryStorage = storedMetaEntries[0];
      const finalCostUnits = estimateImageCostUnits({
        provider: actualProviderUsed,
        modelUsed: actualModelUsed,
        resolution,
        count: generatedImages.length,
        hasReferenceImage: Boolean(refImage),
      });

      await updateImageJobRecord(batchId, authUser.uid, {
        status: 'completed',
        provider: actualProviderUsed,
        modelUsed: actualModelUsed,
        generatedCount: generatedImages.length,
        estimatedCostUnits: finalCostUnits,
        storageProvider: primaryStorage?.storageProvider ?? 'server-disk',
        storageBucket: primaryStorage?.storageBucket ?? null,
        storagePathsJson: JSON.stringify(storedMetaEntries.map((s) => s.storagePath)),
        imageUrlsJson: JSON.stringify(imageUrls),
        imagesMetaJson: JSON.stringify(storedMetaEntries),
        completedAt: new Date(),
      }).catch(() => {});

      const updatedUsage = await getEffectiveImageQuotaStatus(authUser.uid);

      res.json({
        batchId,
        status: 'completed',
        prompt,
        promptDetails: promptDetails || undefined,
        style,
        aspectRatio,
        resolution,
        requestedCount: countNum,
        provider: actualProviderUsed,
        modelUsed: actualModelUsed,
        openAiGptImage26Available: openAiAccountUsed?.gptImage26Available ?? undefined,
        hasReferenceImage: Boolean(refImage),
        storageProvider: primaryStorage?.storageProvider ?? 'server-disk',
        estimatedCostUnits: finalCostUnits,
        partialFailureCount: countNum - generatedImages.length,
        imageUrls,
        images: generatedImages,
        usage: updatedUsage,
      });
    } catch (err) {
      const mapped = mapAiImageErrorMessage(err, preferredLanguage);
      if (batchIdCreated) {
        await updateImageJobRecord(batchIdCreated, authUser.uid, {
          status: 'failed',
          errorCode: mapped.errorCode,
          errorMessage: mapped.message,
        }).catch(() => {});
      }
      if (
        mapped.errorCode === 'billing' ||
        mapped.errorCode === 'quota' ||
        mapped.errorCode === 'timeout' ||
        mapped.errorCode === 'safety' ||
        mapped.errorCode === 'validation'
      ) {
        console.info(
          '[LUC AI Real Image Generation Notice]',
          mapped.errorCode,
          `status=${mapped.status}`
        );
      } else {
        console.error('[LUC AI Real Image Generation Error]', err);
      }
      const usage = await getEffectiveImageQuotaStatus(authUser.uid);
      if (mapped.retryAfterSeconds) {
        res.setHeader('Retry-After', String(mapped.retryAfterSeconds));
      }
      res.status(mapped.status).json({
        error: mapped.message,
        errorCode: mapped.errorCode,
        retryAfterSeconds: mapped.retryAfterSeconds,
        usage,
      });
    } finally {
      inFlightImageRequests.delete(dedupeFingerprint);
    }
  });

  app.get('/api/ai-videos/capabilities', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;
    const apiKey = getConfiguredApiKey();
    const providers = listVideoProvidersCapabilities({
      apiKey,
      getGeminiClient: (k) => getGeminiClient(k, 'v1beta'),
    });
    res.json({
      defaultProviderId: getDefaultVideoProviderId(),
      providers,
      soraDeprecated: true,
      storageBucketConfigured: Boolean(configuredStorageBucket),
    });
  });

  app.get('/api/ai-videos/quota', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;
    const apiKey = getConfiguredApiKey();
    const providers = listVideoProvidersCapabilities({
      apiKey,
      getGeminiClient: (k) => getGeminiClient(k, 'v1beta'),
    });
    res.json({
      configured: providers.some((p) => p.configured),
      usage: await getEffectiveVideoQuotaStatus(authUser.uid),
      defaultProviderId: getDefaultVideoProviderId(),
      providers,
    });
  });

  app.get('/api/ai-videos', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const conversationId =
      typeof req.query.conversationId === 'string' && req.query.conversationId.trim()
        ? req.query.conversationId.trim().slice(0, 128)
        : undefined;

    try {
      const [jobs, usage] = await Promise.all([
        listSerializedVideoJobsForUser(authUser.uid, conversationId),
        getEffectiveVideoQuotaStatus(authUser.uid),
      ]);
      res.json({
        jobs,
        usage,
      });
    } catch (err) {
      console.error('[LUC AI Video List Error]', err);
      res.status(500).json({ error: 'Erro ao carregar tarefas de vídeo.' });
    }
  });

  app.post('/api/ai-videos', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'auth',
        error:
          'O serviço real de geração de vídeos por IA requer GEMINI_API_KEY configurada em Settings > Secrets.',
      });
      return;
    }

    const body = req.body as {
      prompt?: unknown;
      conversationId?: unknown;
      idempotencyKey?: unknown;
      provider?: unknown;
      aspectRatio?: unknown;
      duration?: unknown;
      resolution?: unknown;
      preferredLanguage?: unknown;
      rightsConfirmed?: unknown;
      referenceImage?: { mimeType?: unknown; base64Data?: unknown };
    };

    const preferredLanguage =
      typeof body?.preferredLanguage === 'string' ? body.preferredLanguage : 'pt';
    const requestedProvider =
      typeof body?.provider === 'string' && body.provider.trim()
        ? body.provider.trim().toLowerCase()
        : getDefaultVideoProviderId();

    if (requestedProvider === 'sora' || requestedProvider.startsWith('sora-')) {
      res.status(400).json({
        errorCode: 'validation',
        error: 'Os endpoints da Sora API estão descontinuados e não são utilizados pelo LUC AI.',
      });
      return;
    }
    if (!isSupportedVideoProviderId(requestedProvider)) {
      res.status(400).json({
        errorCode: 'validation',
        error: `Fornecedor de vídeo não suportado: ${requestedProvider}`,
      });
      return;
    }

    const prompt =
      typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 1000) : '';
    if (prompt.length < 3) {
      res.status(400).json({
        errorCode: 'validation',
        error: 'Descreve a cena e o movimento do vídeo (pelo menos 3 caracteres).',
      });
      return;
    }

    const conversationId =
      typeof body?.conversationId === 'string' && body.conversationId.trim()
        ? body.conversationId.trim().slice(0, 128)
        : null;
    const idempotencyKey =
      typeof body?.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim().slice(0, 128)
        : null;
    const aspectRatio =
      typeof body?.aspectRatio === 'string' && ALLOWED_AI_VIDEO_ASPECTS.has(body.aspectRatio)
        ? (body.aspectRatio as '16:9' | '9:16')
        : '16:9';
    const duration =
      typeof body?.duration === 'string' && ALLOWED_AI_VIDEO_DURATIONS.has(body.duration)
        ? (body.duration as '5s' | '8s' | '10s' | '15s')
        : '8s';
    const resolution =
      typeof body?.resolution === 'string' && ALLOWED_AI_VIDEO_RESOLUTIONS.has(body.resolution)
        ? (body.resolution as '360p' | '720p' | '1080p')
        : '720p';

    let refImage: { mimeType: string; base64Data: string } | null = null;
    if (body?.referenceImage !== undefined && body.referenceImage !== null) {
      const mimeType =
        typeof body.referenceImage.mimeType === 'string'
          ? body.referenceImage.mimeType.trim().toLowerCase()
          : '';
      const base64Data =
        typeof body.referenceImage.base64Data === 'string'
          ? body.referenceImage.base64Data.trim()
          : '';

      if (!ALLOWED_REF_IMAGE_MIMES.has(mimeType) || base64Data.length === 0) {
        res.status(400).json({
          errorCode: 'validation',
          error: 'Formato de imagem inicial inválido. Usa JPG, PNG ou WebP.',
        });
        return;
      }
      if (base64Data.length > 6_500_000) {
        res.status(400).json({
          errorCode: 'validation',
          error: 'A imagem inicial é demasiado grande. Usa uma imagem até ~4,5 MB.',
        });
        return;
      }
      if (body.rightsConfirmed !== true) {
        res.status(400).json({
          errorCode: 'rights',
          error:
            'Confirma primeiro que possuis direitos ou permissão para animar esta imagem.',
        });
        return;
      }
      refImage = { mimeType, base64Data };
    }

    // 1. Idempotency check in Cloud SQL
    if (idempotencyKey) {
      try {
        const existingVideo = await findVideoJobByIdempotencyKey(authUser.uid, idempotencyKey);
        if (existingVideo) {
          const serialized = serializeVideoJobRow(existingVideo);
          res.status(200).json({
            ...serialized,
            deduplicated: true,
            stage: serialized.stageLabel,
            usage: await getEffectiveVideoQuotaStatus(authUser.uid),
          });
          return;
        }
      } catch {
        // Non-blocking idempotency read
      }
    }

    // 2. Reuse matching active video job created recently to prevent duplicate upstream jobs
    try {
      const recentJobs = await listSerializedVideoJobsForUser(
        authUser.uid,
        conversationId ?? undefined
      );
      const activeMatch = recentJobs.find(
        (j) =>
          ['waiting', 'queued', 'preparing', 'generating', 'processing', 'saving'].includes(
            j.status
          ) &&
          j.prompt === prompt &&
          j.aspectRatio === aspectRatio &&
          j.duration === duration &&
          j.resolution === resolution &&
          j.provider === requestedProvider &&
          j.hasReferenceImage === Boolean(refImage) &&
          Date.now() - j.createdAt < 60_000
      );
      if (activeMatch) {
        res.status(200).json({
          ...activeMatch,
          deduplicated: true,
          stage: activeMatch.stageLabel,
          usage: await getEffectiveVideoQuotaStatus(authUser.uid),
        });
        return;
      }
    } catch {
      // Non-blocking check
    }

    // 3. Concurrent duplicate-request lock
    const dedupeFingerprint = idempotencyKey
      ? `${authUser.uid}::vid::${idempotencyKey}`
      : `${authUser.uid}::vid::${crypto
          .createHash('sha256')
          .update(`${prompt}|${aspectRatio}|${duration}|${resolution}|${requestedProvider}|${Boolean(refImage)}`)
          .digest('hex')
          .slice(0, 16)}`;

    const existingFlight = inFlightVideoRequests.get(dedupeFingerprint);
    if (existingFlight && Date.now() - existingFlight < 20_000) {
      res.status(409).json({
        errorCode: 'duplicate',
        error: 'Pedido duplicado detetado. Aguarda enquanto a tarefa de vídeo é registada.',
      });
      return;
    }

    inFlightVideoRequests.set(dedupeFingerprint, Date.now());

    try {
      // 3. Pre-flight Content Moderation
      const moderation = await moderateMediaRequest({
        prompt,
        referenceImage: refImage,
        openAiKey: getOptionalOpenAiKey(),
        preferredLanguage,
      });
      if (!moderation.allowed) {
        res.status(422).json({
          errorCode: 'safety',
          flaggedCategories: moderation.flaggedCategories,
          moderationProvider: moderation.providerUsed,
          error: moderation.reason,
        });
        return;
      }

      // 4. Persistent Cloud SQL Quota & Cost Budget
      const usage = await getEffectiveVideoQuotaStatus(authUser.uid);
      if (usage.hourlyUsed >= usage.hourlyLimit) {
        res.status(429).json({
          errorCode: 'quota',
          usage,
          error: `Atingiste o limite por hora de geração de vídeos (${usage.hourlyUsed}/${usage.hourlyLimit}). Aguarda alguns minutos.`,
        });
        return;
      }
      if (usage.dailyUsed >= usage.dailyLimit) {
        res.status(429).json({
          errorCode: 'quota',
          usage,
          error: `Atingiste o limite diário de ${usage.dailyLimit} vídeos por conta. Volta amanhã para continuar.`,
        });
        return;
      }
      if (usage.dailyCostUnitsUsed >= usage.dailyCostBudgetUnits) {
        res.status(429).json({
          errorCode: 'quota',
          usage,
          error: 'O orçamento diário de proteção de custos para vídeos foi atingido. Tenta novamente amanhã.',
        });
        return;
      }

      const job = await enqueueNewVideoJob({
        userId: authUser.uid,
        userEmail: authUser.email || `${authUser.uid}@users.luc.local`,
        conversationId,
        idempotencyKey,
        provider: requestedProvider,
        prompt,
        aspectRatio,
        duration,
        resolution,
        preferredLanguage,
        referenceImage: refImage,
        moderationPassed: true,
        apiKey,
        getClient: (key) => getGeminiClient(key, 'v1beta'),
      });

      consumeUserVideoQuota(authUser.uid);

      res.status(202).json({
        ...job,
        stage: job.stageLabel,
        usage: await getEffectiveVideoQuotaStatus(authUser.uid),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('não suportad') || msg.includes('DEPRECATED_SORA_PROVIDER')) {
        res.status(400).json({ errorCode: 'validation', error: msg });
        return;
      }
      console.error('[LUC AI Video Enqueue Error]', err);
      res.status(500).json({
        errorCode: 'server',
        error: 'Não foi possível criar a tarefa de geração de vídeo na base de dados.',
      });
    } finally {
      inFlightVideoRequests.delete(dedupeFingerprint);
    }
  });

  app.get('/api/ai-videos/:jobId', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const jobId = String(req.params.jobId ?? '').trim();
    if (!jobId) {
      res.status(400).json({ error: 'Identificador da tarefa inválido.' });
      return;
    }

    try {
      const row = await getVideoJobByIdForUser(jobId, authUser.uid);
      if (!row) {
        res.status(404).json({ error: 'Tarefa de vídeo não encontrada.' });
        return;
      }

      const serialized = serializeVideoJobRow(row);
      res.json({
        ...serialized,
        stage: serialized.stageLabel,
        usage: await getEffectiveVideoQuotaStatus(authUser.uid),
      });
    } catch (err) {
      console.error('[LUC AI Video Status Error]', err);
      res.status(500).json({ error: 'Erro ao consultar o estado da tarefa de vídeo.' });
    }
  });

  app.post('/api/ai-videos/:jobId/retry', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'auth',
        error:
          'O serviço real de geração de vídeos por IA requer GEMINI_API_KEY configurada em Settings > Secrets.',
      });
      return;
    }

    const jobId = String(req.params.jobId ?? '').trim();
    const body = req.body as { preferredLanguage?: unknown } | undefined;
    const preferredLanguage =
      typeof body?.preferredLanguage === 'string' ? body.preferredLanguage : undefined;
    const retryLockKey = `${authUser.uid}::${jobId}`;

    if (inFlightVideoRetryLocks.has(retryLockKey)) {
      res.status(409).json({
        errorCode: 'duplicate',
        error: 'Retoma desta tarefa de vídeo já está em curso.',
      });
      return;
    }

    inFlightVideoRetryLocks.add(retryLockKey);
    try {
      const existing = await getVideoJobByIdForUser(jobId, authUser.uid);
      if (!existing) {
        res.status(404).json({ error: 'Tarefa de vídeo não encontrada.' });
        return;
      }

      if (!existing.externalInteractionId) {
        const usage = await getEffectiveVideoQuotaStatus(authUser.uid);
        if (usage.hourlyUsed >= usage.hourlyLimit || usage.dailyUsed >= usage.dailyLimit) {
          res.status(429).json({
            errorCode: 'quota',
            usage,
            error: 'Limite de geração de vídeos atingido temporariamente. Aguarda alguns minutos.',
          });
          return;
        }
      }

      const result = await retryOrResumeVideoJob({
        jobId,
        userId: authUser.uid,
        apiKey,
        getClient: (key) => getGeminiClient(key, 'v1beta'),
        preferredLanguage,
      });

      if (result.kind === 'not_found') {
        res.status(404).json({ error: 'Tarefa de vídeo não encontrada.' });
        return;
      }
      if (result.kind === 'needs_reference_reupload') {
        res.status(400).json({ errorCode: 'validation', error: result.error });
        return;
      }
      if (result.kind === 'resumed' && result.consumedNewQuota) {
        consumeUserVideoQuota(authUser.uid);
      }

      res.status(202).json({
        ...result.job,
        stage: result.job.stageLabel,
        usage: await getEffectiveVideoQuotaStatus(authUser.uid),
      });
    } catch (err) {
      console.error('[LUC AI Video Retry Error]', err);
      res.status(500).json({ error: 'Não foi possível retomar a geração do vídeo.' });
    } finally {
      inFlightVideoRetryLocks.delete(retryLockKey);
    }
  });

  app.get('/api/ai-videos/:jobId/content', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const jobId = String(req.params.jobId ?? '').trim();
    try {
      const row = await getVideoJobByIdForUser(jobId, authUser.uid);
      if (!row) {
        res.status(404).json({ error: 'Vídeo não encontrado.' });
        return;
      }
      if (row.status !== 'completed') {
        res.status(409).json({
          error: `O vídeo ainda está no estado "${row.stageLabel}".`,
        });
        return;
      }

      const stored = await readStoredVideoStreamOrBuffer(row);
      if (!stored) {
        res.status(404).json({
          error: 'O ficheiro MP4 deste vídeo já não está disponível no armazenamento.',
        });
        return;
      }

      const total = stored.sizeBytes;
      const range = req.headers.range;
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', stored.mimeType || 'video/mp4');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=1800');

      if (req.query.download === '1') {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="luc-ai-${row.jobId}.mp4"`
        );
      }

      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (match) {
          const start = match[1] ? Number(match[1]) : 0;
          const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
          if (start >= 0 && start <= end && end < total) {
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
            res.setHeader('Content-Length', String(end - start + 1));
            if (stored.kind === 'file') {
              fs.createReadStream(stored.filePath, { start, end }).pipe(res);
            } else {
              res.send(stored.buffer.subarray(start, end + 1));
            }
            return;
          }
        }
      }

      res.setHeader('Content-Length', String(total));
      if (stored.kind === 'file') {
        fs.createReadStream(stored.filePath).pipe(res);
      } else {
        res.send(stored.buffer);
      }
    } catch (err) {
      console.error('[LUC AI Video Content Error]', err);
      res.status(500).json({ error: 'Erro ao transmitir o ficheiro MP4.' });
    }
  });

  app.post('/api/ai-videos/:jobId/cancel', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const jobId = String(req.params.jobId ?? '').trim();
    const body = req.body as { preferredLanguage?: unknown } | undefined;
    const preferredLanguage =
      typeof body?.preferredLanguage === 'string' ? body.preferredLanguage : undefined;

    try {
      const result = await cancelVideoJobForUser({
        jobId,
        userId: authUser.uid,
        apiKey: getConfiguredApiKey(),
        getClient: (key) => getGeminiClient(key, 'v1beta'),
        preferredLanguage,
      });

      if (result.kind === 'not_found') {
        res.status(404).json({ error: 'Tarefa de vídeo não encontrada.' });
        return;
      }
      if (result.kind === 'cannot_cancel') {
        res.status(409).json({
          ok: false,
          status: result.job.status,
          stageLabel: result.job.stageLabel,
          error: 'O vídeo já está em fase final de gravação e não pode ser cancelado.',
        });
        return;
      }

      res.json({
        ok: true,
        ...result.job,
        stage: result.job.stageLabel,
      });
    } catch (err) {
      console.error('[LUC AI Video Cancel Error]', err);
      res.status(500).json({ error: 'Erro ao cancelar a tarefa de vídeo.' });
    }
  });

  app.delete('/api/ai-videos/:jobId', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const jobId = String(req.params.jobId ?? '').trim();
    try {
      const deleted = await deleteVideoJobForUser(jobId, authUser.uid);
      if (!deleted) {
        res.status(404).json({ error: 'Tarefa de vídeo não encontrada.' });
        return;
      }
      res.json({ ok: true, jobId });
    } catch (err) {
      console.error('[LUC AI Video Delete Error]', err);
      res.status(500).json({ error: 'Erro ao remover tarefa de vídeo.' });
    }
  });

  app.post('/api/tts', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.json({
        fallbackToBrowserTts: true,
        message: 'GEMINI_API_KEY não configurada; a usar voz do navegador.',
      });
      return;
    }

    const body = req.body as {
      text?: unknown;
      preferredLanguage?: unknown;
      voiceName?: unknown;
    };
    const rawText = typeof body?.text === 'string' ? body.text : '';
    const spokenText = stripMarkdownForSpeech(rawText);
    if (!spokenText) {
      res.status(400).json({ error: 'Sem texto válido para reproduzir em áudio.' });
      return;
    }

    const preferredLanguage =
      typeof body?.preferredLanguage === 'string' ? body.preferredLanguage : 'pt';
    const voiceName =
      typeof body?.voiceName === 'string' && ALLOWED_VOICES.has(body.voiceName)
        ? body.voiceName
        : 'Kore';

    const ttsCacheKey = crypto
      .createHash('sha256')
      .update(`${voiceName}::${preferredLanguage}::${spokenText}`)
      .digest('hex')
      .slice(0, 24);
    const cachedTts = ttsAudioCache.get(ttsCacheKey);
    if (cachedTts) {
      geminiController.recordCacheHit();
      res.json({
        audioBase64: cachedTts.audioBase64,
        mimeType: cachedTts.mimeType,
        fallbackToBrowserTts: false,
      });
      return;
    }

    const fairLimit = geminiController.checkAndConsumeUserRateLimit(authUser.uid, 'audio');
    if (!fairLimit.allowed) {
      res.json({
        fallbackToBrowserTts: true,
        message: `Limite temporário de voz Gemini atingido (~${fairLimit.retryAfterSeconds}s); a usar síntese do dispositivo.`,
      });
      return;
    }

    const TTS_STYLE_MAP: Record<SupportedLanguage, string> = {
      pt: 'Voz educativa clara, acolhedora e natural em Português',
      en: 'Clear, warm, natural educational tutor voice in English',
      es: 'Voz educativa clara, cálida y natural en español',
      fr: 'Voix pédagogique claire, chaleureuse et naturelle en français',
      zh: '清晰、亲切、自然的中文教学导师语音',
      de: 'Klare, warme und natürliche Lernbegleiter-Stimme auf Deutsch',
      it: 'Voce educativa chiara, cordiale e naturale in italiano',
      ja: '明瞭で温かみがあり自然な日本語の学習チューター音声',
    };
    const styleHint = isSupportedLanguage(preferredLanguage)
      ? TTS_STYLE_MAP[preferredLanguage]
      : TTS_STYLE_MAP.pt;

    try {
      const ai = getGeminiClient(apiKey, 'v1beta');
      const { value: audioOut } = await geminiController.runWithQueueAndBackoff({
        uid: authUser.uid,
        endpoint: '/api/tts',
        model: TTS_GEMINI_MODEL,
        priority: 1,
        maxRetries: 1,
        deadlineAtMs: Date.now() + 20_000,
        operation: async () => {
          const response = await ai.models.generateContent({
            model: TTS_GEMINI_MODEL,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: spokenText,
                    speechMetadata: { style: styleHint },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              abortSignal: AbortSignal.timeout(15_000),
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          });

          const audioPart = response.candidates?.[0]?.content?.parts?.find(
            (part) => part.inlineData?.data
          );
          const base64Audio = audioPart?.inlineData?.data;
          if (!base64Audio) {
            return null;
          }
          return {
            audioBase64: base64Audio,
            mimeType: audioPart?.inlineData?.mimeType || 'audio/wav',
          };
        },
      });

      if (!audioOut) {
        res.json({
          fallbackToBrowserTts: true,
          message: 'Áudio Gemini indisponível; a usar síntese de voz do navegador.',
        });
        return;
      }

      if (ttsAudioCache.size >= MAX_TTS_CACHE_SIZE) {
        const oldest = ttsAudioCache.keys().next().value;
        if (oldest !== undefined) ttsAudioCache.delete(oldest);
      }
      ttsAudioCache.set(ttsCacheKey, audioOut);

      res.json({
        audioBase64: audioOut.audioBase64,
        mimeType: audioOut.mimeType,
        fallbackToBrowserTts: false,
      });
    } catch (err) {
      console.warn('[LUC AI TTS Fallback]', err instanceof Error ? err.message : err);
      res.json({
        fallbackToBrowserTts: true,
        message: 'Limite de voz Gemini atingido; a reproduzir com voz do dispositivo.',
      });
    }
  });

  app.post('/api/transcribe', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'GEMINI_API_KEY não configurada no servidor.',
      });
      return;
    }

    const body = req.body as {
      audioBase64?: unknown;
      mimeType?: unknown;
      preferredLanguage?: unknown;
    };

    const audioBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const mimeType =
      typeof body?.mimeType === 'string' && body.mimeType.startsWith('audio/')
        ? body.mimeType
        : 'audio/webm';
    const preferredLanguage =
      typeof body?.preferredLanguage === 'string' ? body.preferredLanguage : 'pt';

    if (!audioBase64) {
      res.status(400).json({ error: 'Áudio vazio.' });
      return;
    }

    const fairLimit = geminiController.checkAndConsumeUserRateLimit(authUser.uid, 'audio');
    if (!fairLimit.allowed) {
      res.setHeader('Retry-After', String(fairLimit.retryAfterSeconds));
      res.status(429).json({
        errorCode: 'quota',
        quotaCause: 'user_limit',
        retryAfterSeconds: fairLimit.retryAfterSeconds,
        error: `Muitas transcrições seguidas. Aguarda ~${fairLimit.retryAfterSeconds}s.`,
      });
      return;
    }

    try {
      const ai = getGeminiClient(apiKey, 'v1beta');
      const transcribeModels = geminiController
        .selectCandidateModels([
          { model: TRANSCRIBE_GEMINI_MODEL, thinkingLevel: ThinkingLevel.MINIMAL },
          { model: FALLBACK_GEMINI_MODEL, thinkingLevel: ThinkingLevel.MINIMAL },
          { model: PRIMARY_GEMINI_MODEL, thinkingLevel: ThinkingLevel.LOW },
        ])
        .map((c) => c.model);
      let transcribedText = '';
      let lastErr: unknown = null;

      for (const modelName of transcribeModels) {
        try {
          const { value } = await geminiController.runWithQueueAndBackoff({
            uid: authUser.uid,
            endpoint: '/api/transcribe',
            model: modelName,
            priority: 1,
            maxRetries: 1,
            deadlineAtMs: Date.now() + 22_000,
            operation: async () => {
              const response = await ai.models.generateContent({
                model: modelName,
                config: {
                  abortSignal: AbortSignal.timeout(12_000),
                },
                contents: {
                  parts: [
                    {
                      inlineData: {
                        mimeType,
                        data: audioBase64,
                      },
                    },
                    {
                      text: 'Transcreve exatamente o que foi dito neste áudio no idioma falado, sem comentários adicionais.',
                    },
                  ],
                },
              });
              return (response.text ?? '').trim();
            },
          });
          transcribedText = value;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const classified = classifyGeminiError(err);
          if (classified.errorCode === 'validation' || classified.errorCode === 'auth') {
            throw err;
          }
          continue;
        }
      }

      if (lastErr) {
        throw lastErr;
      }

      res.json({ text: transcribedText });
    } catch (err) {
      const mapped = mapGeminiErrorMessage(err, preferredLanguage);
      if (mapped.retryAfterSeconds) {
        res.setHeader('Retry-After', String(mapped.retryAfterSeconds));
      }
      console.error('[LUC AI Transcribe Error]', err);
      res.status(mapped.status).json({
        error: mapped.message,
        errorCode: mapped.errorCode,
        quotaCause: mapped.quotaCause,
        retryAfterSeconds: mapped.retryAfterSeconds,
      });
    }
  });

  app.post('/api/study-roadmap', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'auth',
        error:
          'O assistente ainda não está configurado: define a variável GEMINI_API_KEY nas definições (Settings > Secrets) do Google AI Studio.',
      });
      return;
    }

    const body = req.body as {
      categoryId?: unknown;
      level?: unknown;
      customFocus?: unknown;
      preferredLanguage?: unknown;
    };

    const categoryId =
      typeof body?.categoryId === 'string' && body.categoryId in CATEGORY_TITLES
        ? body.categoryId
        : 'studies';
    const level =
      typeof body?.level === 'string' && body.level in LEVEL_LABELS
        ? body.level
        : 'beginner';
    const customFocus =
      typeof body?.customFocus === 'string' ? body.customFocus.trim().slice(0, 80) : '';
    const preferredLanguage =
      typeof body?.preferredLanguage === 'string' ? body.preferredLanguage : 'pt';

    const cacheKey = `${categoryId}::${level}::${customFocus.toLowerCase()}::${preferredLanguage}`;
    const cached = roadmapCache.get(cacheKey);
    if (cached) {
      geminiController.recordCacheHit();
      res.json(cached);
      return;
    }

    const existingFlight = inFlightRoadmapPromises.get(cacheKey);
    if (existingFlight) {
      try {
        geminiController.recordCoalescedHit();
        res.json(await existingFlight);
        return;
      } catch {
        // Fall through to execute normally
      }
    }

    const fairLimit = geminiController.checkAndConsumeUserRateLimit(authUser.uid, 'media_light');
    if (!fairLimit.allowed) {
      res.setHeader('Retry-After', String(fairLimit.retryAfterSeconds));
      res.status(429).json({
        errorCode: 'quota',
        quotaCause: 'user_limit',
        retryAfterSeconds: fairLimit.retryAfterSeconds,
        error:
          preferredLanguage.startsWith('en')
            ? `Many roadmap requests in a row. Please wait ~${fairLimit.retryAfterSeconds}s.`
            : `Demasiados pedidos de roteiro seguidos. Aguarda ~${fairLimit.retryAfterSeconds}s.`,
      });
      return;
    }

    const disciplineName = CATEGORY_TITLES[categoryId] ?? 'Estudos gerais';
    const levelLabel = LEVEL_LABELS[level] ?? 'Iniciante';
    const roadmapLangName = isSupportedLanguage(preferredLanguage)
      ? LANGUAGE_NAMES[preferredLanguage]
      : 'Português';
    const langInstruction = `Write ALL JSON text values strictly in clear, natural ${roadmapLangName}.`;

    const focusClause = customFocus
      ? `Foco específico escolhido pelo estudante: "${customFocus}". Adapta todo o roteiro exatamente a este tema/disciplina dentro de ${disciplineName}.`
      : categoryId === 'ebooks'
        ? 'Cobre o ciclo completo de criação de Ebooks: definição de tema/público, estruturação de capítulos, escrita envolvente, revisão editorial, formatação e publicação.'
        : categoryId === 'studies'
          ? 'Cria um roteiro de estudo versátil focado em métodos ativos de aprendizagem, organização interdisciplinar, leitura analítica e preparação eficaz para exames.'
          : `Cria um roteiro altamente específico e autêntico da disciplina de ${disciplineName}, com temas reais e progressão pedagógica rigorosa (nunca uses sugestões genéricas ou repetitivas).`;

    const prompt = [
      `És o LUC AI, orientador inteligente de estudos criado por Lucas Lunguenda.`,
      langInstruction,
      `Gera um plano de orientação de estudos estruturado para:`,
      `- Área/Disciplina: ${disciplineName}`,
      `- Nível atual do estudante: ${levelLabel}`,
      `- ${focusClause}`,
      `Regras obrigatórias:`,
      `1. Organiza exatamente 4 módulos progressivos do básico ao avançado (order 1 a 4; stage deve ser "Básico", "Intermédio" ou "Avançado").`,
      `2. Cada módulo deve ter 2 a 3 subtemas concretos e acionáveis, com id único (ex: "m1_s1"), título específico da disciplina, descrição breve (1 a 2 frases) e tempo estimado realista (10 a 35 min).`,
      `3. Em recommendedStart, escolhe o melhor subtema para este estudante começar agora (especialmente acolhedor e fundamental se for Iniciante) usando exatamente o mesmo id em subtopicId e explicando o porquê em reason.`,
      `4. Adapta a profundidade dos tópicos ao nível ${levelLabel}.`,
    ].join('\n');

    const ai = getGeminiClient(apiKey);
    const modelsToTry = getCandidateModels();

    const executeRoadmap = async (): Promise<Record<string, unknown>> => {
      let parsedJson: Record<string, unknown> | null = null;
      let lastErr: unknown = null;

      for (const candidate of modelsToTry) {
        try {
          const { value } = await geminiController.runWithQueueAndBackoff({
            uid: authUser.uid,
            endpoint: '/api/study-roadmap',
            model: candidate.model,
            priority: 1,
            maxRetries: 2,
            deadlineAtMs: Date.now() + 38_000,
            operation: async () => {
              const response = await ai.models.generateContent({
                model: candidate.model,
                contents: prompt,
                config: {
                  thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
                  responseMimeType: 'application/json',
                  abortSignal: AbortSignal.timeout(GENERATE_TIMEOUT_MS),
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      disciplineTitle: { type: Type.STRING },
                      mentorSummary: { type: Type.STRING },
                      recommendedStart: {
                        type: Type.OBJECT,
                        properties: {
                          subtopicId: { type: Type.STRING },
                          title: { type: Type.STRING },
                          reason: { type: Type.STRING },
                        },
                        required: ['subtopicId', 'title', 'reason'],
                      },
                      modules: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            id: { type: Type.STRING },
                            order: { type: Type.INTEGER },
                            stage: { type: Type.STRING },
                            title: { type: Type.STRING },
                            description: { type: Type.STRING },
                            subtopics: {
                              type: Type.ARRAY,
                              items: {
                                type: Type.OBJECT,
                                properties: {
                                  id: { type: Type.STRING },
                                  title: { type: Type.STRING },
                                  description: { type: Type.STRING },
                                  estimatedMinutes: { type: Type.INTEGER },
                                },
                                required: ['id', 'title', 'description', 'estimatedMinutes'],
                              },
                            },
                          },
                          required: ['id', 'order', 'stage', 'title', 'description', 'subtopics'],
                        },
                      },
                    },
                    required: ['disciplineTitle', 'mentorSummary', 'recommendedStart', 'modules'],
                  },
                },
              });

              const rawText = (response.text ?? '')
                .trim()
                .replace(/^```json\s*/i, '')
                .replace(/```$/i, '')
                .trim();
              if (!rawText) {
                throw new Error('O Gemini devolveu um roteiro vazio.');
              }
              return JSON.parse(rawText) as Record<string, unknown>;
            },
          });

          parsedJson = value;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const classified = classifyGeminiError(err);
          if (classified.errorCode === 'validation' || classified.errorCode === 'auth') {
            throw err;
          }
          continue;
        }
      }

      if (lastErr || !parsedJson) {
        throw lastErr ?? new Error('Não foi possível gerar o roteiro de estudos.');
      }

      const roadmap = sanitizeStudyRoadmap(parsedJson, categoryId, level, customFocus);
      if (roadmap.modules.length === 0) {
        throw new Error('O roteiro gerado não conteve módulos válidos.');
      }

      if (roadmapCache.size >= MAX_ROADMAP_CACHE_SIZE) {
        const oldestKey = roadmapCache.keys().next().value;
        if (oldestKey !== undefined) {
          roadmapCache.delete(oldestKey);
        }
      }
      roadmapCache.set(cacheKey, roadmap);
      return roadmap as unknown as Record<string, unknown>;
    };

    const promise = executeRoadmap();
    inFlightRoadmapPromises.set(cacheKey, promise);

    try {
      const roadmap = await promise;
      res.json(roadmap);
    } catch (err) {
      const mapped = mapGeminiErrorMessage(err, preferredLanguage);
      if (mapped.retryAfterSeconds) {
        res.setHeader('Retry-After', String(mapped.retryAfterSeconds));
      }
      if (mapped.errorCode === 'timeout' || mapped.errorCode === 'quota') {
        console.warn('[LUC AI Study Roadmap Notice]', mapped.errorCode, mapped.status);
      } else {
        console.error('[LUC AI Study Roadmap Error]', err);
      }
      res.status(mapped.status).json({
        error: mapped.message,
        errorCode: mapped.errorCode,
        quotaCause: mapped.quotaCause,
        retryAfterSeconds: mapped.retryAfterSeconds,
      });
    } finally {
      inFlightRoadmapPromises.delete(cacheKey);
    }
  });

  app.post('/api/feedback', async (req: Request, res: Response) => {
    if (!(await verifyAuthorizedUser(req, res))) return;
    const body = req.body as {
      type?: unknown;
      message?: unknown;
    };
    const msgType = body?.type === 'bug' ? 'bug' : 'feedback';
    const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 1500) : '';
    if (message.length < 5) {
      res.status(400).json({ error: 'Escreve pelo menos 5 caracteres para enviar.' });
      return;
    }
    console.info(`[LUC AI User ${msgType.toUpperCase()}]`, message);
    res.json({
      ok: true,
      message: 'Obrigado! A tua mensagem foi registada com sucesso.',
    });
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    const authUser = await verifyAuthorizedUserWithUid(req, res);
    if (!authUser) return;

    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'auth',
        error:
          'Estamos a fazer uma pequena pausa técnica na configuração do assistente. O LUC AI estará de volta em breve!',
      });
      return;
    }

    const body = req.body as {
      messages?: unknown;
      clientRequestId?: unknown;
      categoryId?: unknown;
      preferredLanguage?: unknown;
      responseLanguage?: unknown;
      responseStyle?: unknown;
      customInstructions?: unknown;
      studyLesson?: unknown;
      attachments?: unknown;
    };

    if (!Array.isArray(body?.messages) || body.messages.length === 0) {
      res.status(400).json({ error: 'Envia pelo menos uma mensagem válida.' });
      return;
    }

    const clientRequestId =
      typeof body?.clientRequestId === 'string' && body.clientRequestId.trim()
        ? body.clientRequestId.trim().slice(0, 128)
        : null;

    const chatDedupeKey = clientRequestId ? `${authUser.uid}::${clientRequestId}` : null;
    if (chatDedupeKey) {
      const now = Date.now();
      for (const [k, expiresAt] of completedChatRequests.entries()) {
        if (expiresAt <= now) completedChatRequests.delete(k);
      }
      const existingFlight = inFlightChatRequests.get(chatDedupeKey);
      if (existingFlight && now - existingFlight < TOTAL_CHAT_DEADLINE_MS + 10_000) {
        res.status(409).json({
          errorCode: 'duplicate',
          error: 'Esta mensagem já está a ser processada neste momento.',
        });
        return;
      }
      const completedExpiry = completedChatRequests.get(chatDedupeKey);
      if (completedExpiry && completedExpiry > now) {
        res.status(409).json({
          errorCode: 'duplicate',
          error: 'Este pedido já foi processado recentemente.',
        });
        return;
      }
      inFlightChatRequests.set(chatDedupeKey, now);
    }

    const rawSlice = body.messages.slice(-MAX_CONTEXT_MESSAGES);
    const sanitizedMessages: IncomingMessage[] = [];
    for (let idx = 0; idx < rawSlice.length; idx++) {
      const item = rawSlice[idx];
      if (
        item &&
        typeof item === 'object' &&
        'role' in item &&
        'content' in item &&
        (item.role === 'user' || item.role === 'model') &&
        typeof item.content === 'string' &&
        item.content.trim().length > 0
      ) {
        const isLast = idx === rawSlice.length - 1;
        sanitizedMessages.push({
          role: item.role,
          content: compactHistoryContent(item.content, isLast),
        });
      }
    }

    if (sanitizedMessages.length === 0) {
      if (chatDedupeKey) inFlightChatRequests.delete(chatDedupeKey);
      res.status(400).json({ error: 'Nenhuma mensagem válida encontrada.' });
      return;
    }

    const ALLOWED_INLINE_MIME_TYPES = new Set([
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
      'image/gif',
      'application/pdf',
    ]);

    type ContentPart =
      | { text: string }
      | { inlineData: { mimeType: string; data: string } };

    const attachmentParts: ContentPart[] = [];
    if (Array.isArray(body.attachments)) {
      for (const rawAtt of body.attachments.slice(0, 4)) {
        if (!rawAtt || typeof rawAtt !== 'object') continue;
        const att = rawAtt as Record<string, unknown>;
        const name =
          typeof att.name === 'string' && att.name.trim()
            ? att.name.trim().slice(0, 120)
            : 'anexo';
        const rawMime =
          typeof att.mimeType === 'string' ? att.mimeType.trim().toLowerCase() : '';
        const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

        if (
          typeof att.base64Data === 'string' &&
          att.base64Data.length > 0 &&
          att.base64Data.length <= 6_000_000 &&
          ALLOWED_INLINE_MIME_TYPES.has(mimeType)
        ) {
          attachmentParts.push({
            inlineData: {
              mimeType,
              data: att.base64Data,
            },
          });
        } else if (typeof att.id === 'string' && att.id.trim()) {
          const loaded = await loadUserChatImageBytes(att.id.trim(), authUser.uid);
          if (loaded) {
            attachmentParts.push({
              inlineData: {
                mimeType: loaded.mimeType === 'image/jpg' ? 'image/jpeg' : loaded.mimeType,
                data: loaded.base64Data,
              },
            });
          }
        } else if (typeof att.textContent === 'string' && att.textContent.trim().length > 0) {
          attachmentParts.push({
            text: `[Conteúdo do ficheiro anexado: ${name}]\n\`\`\`\n${att.textContent.slice(0, 16000)}\n\`\`\``,
          });
        }
      }
    }

    const categoryId =
      typeof body.categoryId === 'string' && body.categoryId in CATEGORY_INSTRUCTIONS
        ? body.categoryId
        : 'general';
    const preferredLanguage =
      typeof body.preferredLanguage === 'string' ? body.preferredLanguage : 'pt';
    const responseLanguage =
      typeof body.responseLanguage === 'string' ? body.responseLanguage : 'auto';
    const responseStyle =
      typeof body.responseStyle === 'string' ? body.responseStyle : 'balanced';
    const customInstructions =
      typeof body.customInstructions === 'string' ? body.customInstructions.slice(0, 600) : '';

    let studyLesson: StudyLessonInput | undefined;
    if (body.studyLesson && typeof body.studyLesson === 'object') {
      const sl = body.studyLesson as Record<string, unknown>;
      if (
        typeof sl.disciplineTitle === 'string' &&
        typeof sl.subtopicTitle === 'string' &&
        sl.subtopicTitle.trim().length > 0
      ) {
        studyLesson = {
          disciplineTitle: sl.disciplineTitle.trim().slice(0, 120),
          moduleTitle:
            typeof sl.moduleTitle === 'string' ? sl.moduleTitle.trim().slice(0, 120) : '',
          subtopicTitle: sl.subtopicTitle.trim().slice(0, 120),
          subtopicDescription:
            typeof sl.subtopicDescription === 'string'
              ? sl.subtopicDescription.trim().slice(0, 260)
              : '',
          level: typeof sl.level === 'string' ? sl.level : 'beginner',
        };
      }
    }

    const targetLanguage = resolveConversationLanguage(
      sanitizedMessages,
      preferredLanguage,
      responseLanguage
    );

    const fairLimit = geminiController.checkAndConsumeUserRateLimit(authUser.uid, 'chat');
    if (!fairLimit.allowed) {
      if (chatDedupeKey) inFlightChatRequests.delete(chatDedupeKey);
      res.setHeader('Retry-After', String(fairLimit.retryAfterSeconds));
      res.status(429).json({
        errorCode: 'quota',
        quotaCause: 'user_limit',
        retryAfterSeconds: fairLimit.retryAfterSeconds,
        error:
          targetLanguage === 'en'
            ? `You've sent many messages quickly. Please wait ~${fairLimit.retryAfterSeconds}s before continuing.`
            : `Enviaste várias mensagens seguidas. Aguarda ~${fairLimit.retryAfterSeconds}s antes de enviar a próxima.`,
      });
      return;
    }

    const requestStartedAt = performance.now();
    const deadlineAt = requestStartedAt + TOTAL_CHAT_DEADLINE_MS;
    const ai = getGeminiClient(apiKey, attachmentParts.length > 0 ? 'v1beta' : undefined);

    res.socket?.setNoDelay?.(true);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let clientAborted = false;
    let activeModelAbort: AbortController | null = null;
    const queueAbort = new AbortController();

    const writeSse = (payload: string) => {
      if (clientAborted || res.writableEnded) return;
      res.write(payload);
      const flushable = res as Response & { flush?: () => void };
      if (typeof flushable.flush === 'function') {
        flushable.flush();
      }
    };

    writeSse(': stream-open\n\n');
    const heartbeatTimer = setInterval(() => {
      writeSse(': keep-alive\n\n');
    }, 7_000);

    res.on('close', () => {
      clearInterval(heartbeatTimer);
      if (!res.writableEnded && !res.writableFinished) {
        clientAborted = true;
        queueAbort.abort();
        activeModelAbort?.abort();
      }
    });

    const releaseChatSlot = await acquireUserChatSlot(authUser.uid, queueAbort.signal).catch(
      () => null
    );
    if (!releaseChatSlot || clientAborted || res.writableEnded) {
      clearInterval(heartbeatTimer);
      if (chatDedupeKey) inFlightChatRequests.delete(chatDedupeKey);
      return;
    }

    const contents: Array<{ role: 'user' | 'model'; parts: ContentPart[] }> =
      sanitizedMessages.map((msg, index) => {
        const isLastUserMessage =
          index === sanitizedMessages.length - 1 && msg.role === 'user';
        if (isLastUserMessage && attachmentParts.length > 0) {
          return {
            role: msg.role,
            parts: [...attachmentParts, { text: msg.content }],
          };
        }
        return {
          role: msg.role,
          parts: [{ text: msg.content }],
        };
      });

    const latestUserContent =
      [...sanitizedMessages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const needsDetailedFormatting =
      attachmentParts.length > 0 ||
      /[=^∫∑√]|(?:\\frac|\\sqrt|\$\$)|(?:\b(?:equa[çc][aã]o|c[aá]lculo|f[oó]rmula|derivada|integral|matriz|f[ií]sica|qu[ií]mica|reac?[çc][aã]o|estenometria|estequiometria|algoritmo|programa[çc][aã]o|python|javascript|typescript|sql|c[oó]digo|exerc[ií]cio)\b)/i.test(
        latestUserContent
      );

    const systemInstruction = buildSystemInstruction(
      categoryId,
      preferredLanguage,
      studyLesson,
      {
        targetLanguage,
        responseLanguageMode: responseLanguage,
        responseStyle,
        customInstructions,
        needsDetailedFormatting,
      }
    );

    const modelsToTry = getChatCandidateModels();
    writeSse(
      `data: ${JSON.stringify({
        status: 'processing',
        model: modelsToTry[0]?.model ?? FALLBACK_GEMINI_MODEL,
      })}\n\n`
    );

    let emittedAnyChunk = false;

    const streamWithModel = async (
      modelName: string,
      thinkingLevel: ThinkingLevel,
      firstChunkTimeoutMs: number
    ) => {
      let receivedFirstChunk = false;
      let ttftMs: number | null = null;
      let timedOutReason: string | null = null;
      const modelAbort = new AbortController();
      activeModelAbort = modelAbort;

      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      let totalTimer: ReturnType<typeof setTimeout> | undefined;

      const remainingBeforeStart = Math.max(2500, Math.round(deadlineAt - performance.now()));
      totalTimer = setTimeout(() => {
        timedOutReason = `Timeout: limite de resposta atingido (${TOTAL_CHAT_DEADLINE_MS}ms).`;
        modelAbort.abort(new Error(timedOutReason));
      }, remainingBeforeStart);

      const resetIdleTimer = (ms: number, reason: string) => {
        if (idleTimer !== undefined) clearTimeout(idleTimer);
        const boundedMs = Math.min(ms, Math.max(2000, Math.round(deadlineAt - performance.now())));
        idleTimer = setTimeout(() => {
          timedOutReason = reason;
          modelAbort.abort(new Error(reason));
        }, boundedMs);
      };

      resetIdleTimer(
        firstChunkTimeoutMs,
        `Timeout ao aguardar resposta inicial (${modelName}).`
      );

      let fullText = '';
      try {
        const responseStream = await ai.models.generateContentStream({
          model: modelName,
          contents,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel },
            abortSignal: modelAbort.signal,
          },
        });

        for await (const chunk of responseStream) {
          if (clientAborted) {
            modelAbort.abort();
            break;
          }
          const piece = chunk.text ?? '';
          if (piece) {
            if (!receivedFirstChunk) {
              receivedFirstChunk = true;
              emittedAnyChunk = true;
              ttftMs = Math.round(performance.now() - requestStartedAt);
            }
            resetIdleTimer(STREAM_IDLE_TIMEOUT_MS, `Timeout de inatividade no stream (${modelName}).`);
            fullText += piece;
            writeSse(`data: ${JSON.stringify({ text: piece })}\n\n`);
          } else if (chunk.candidates?.length) {
            resetIdleTimer(
              receivedFirstChunk ? STREAM_IDLE_TIMEOUT_MS : firstChunkTimeoutMs,
              `Timeout ao aguardar continuação (${modelName}).`
            );
            writeSse(`data: ${JSON.stringify({ status: 'processing', model: modelName })}\n\n`);
          }
          if (performance.now() >= deadlineAt - 150) {
            timedOutReason = `Timeout: limite de resposta atingido (${TOTAL_CHAT_DEADLINE_MS}ms).`;
            modelAbort.abort();
            break;
          }
        }
        return {
          fullText,
          ttftMs,
          emittedAny: receivedFirstChunk,
          incompleteReason: timedOutReason,
        };
      } catch (err) {
        if (clientAborted) {
          return {
            fullText,
            ttftMs,
            emittedAny: receivedFirstChunk,
            incompleteReason: 'cancelled',
          };
        }
        if (receivedFirstChunk && fullText.trim().length > 0) {
          return {
            fullText,
            ttftMs,
            emittedAny: true,
            incompleteReason:
              timedOutReason || 'A ligação foi interrompida antes do fim da resposta.',
          };
        }
        if (timedOutReason) {
          throw new Error(timedOutReason);
        }
        throw err;
      } finally {
        if (activeModelAbort === modelAbort) activeModelAbort = null;
        if (idleTimer !== undefined) clearTimeout(idleTimer);
        if (totalTimer !== undefined) clearTimeout(totalTimer);
      }
    };

    try {
      let result: {
        fullText: string;
        ttftMs: number | null;
        emittedAny: boolean;
        incompleteReason: string | null;
      } = {
        fullText: '',
        ttftMs: null,
        emittedAny: false,
        incompleteReason: null,
      };
      let usedModel = modelsToTry[0]?.model ?? FALLBACK_GEMINI_MODEL;
      let lastErr: unknown = null;

      for (let i = 0; i < modelsToTry.length; i++) {
        const candidate = modelsToTry[i];
        const remainingMs = deadlineAt - performance.now();
        if (remainingMs < 3000 && i > 0) {
          break;
        }
        const firstChunkLimit =
          i === 0 && modelsToTry.length > 1
            ? FIRST_CHUNK_TIMEOUT_MS
            : FALLBACK_FIRST_CHUNK_TIMEOUT_MS;

        const hasFallbackCandidate = i + 1 < modelsToTry.length;

        try {
          usedModel = candidate.model;
          const { value } = await geminiController.runWithQueueAndBackoff({
            uid: authUser.uid,
            endpoint: '/api/chat',
            model: candidate.model,
            priority: 2,
            maxRetries: hasFallbackCandidate ? 1 : 2,
            baseDelayMs: hasFallbackCandidate ? 450 : 600,
            maxRetryWaitMs: hasFallbackCandidate ? 1_500 : 4_500,
            skipRetryWaitOverMs: hasFallbackCandidate ? 2_000 : undefined,
            deadlineAtMs: Date.now() + Math.max(4000, Math.round(deadlineAt - performance.now())),
            signal: queueAbort.signal,
            onRetry: ({ cause }) => {
              writeSse(
                `data: ${JSON.stringify({
                  status: 'processing',
                  model: candidate.model,
                  retrying: true,
                  cause,
                })}\n\n`
              );
            },
            operation: async () => {
              const streamResult = await streamWithModel(
                candidate.model,
                candidate.thinkingLevel,
                firstChunkLimit
              );
              if (!streamResult.fullText.trim()) {
                throw new Error(`Resposta vazia do modelo ${candidate.model}.`);
              }
              return streamResult;
            },
          });
          result = value;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (clientAborted) {
            throw err;
          }
          const classified = classifyGeminiError(err);
          if (classified.errorCode === 'validation' || classified.errorCode === 'auth') {
            throw err;
          }
          if (
            i + 1 < modelsToTry.length &&
            !emittedAnyChunk &&
            deadlineAt - performance.now() >= 3000
          ) {
            console.info(
              `[LUC AI Chat] Switching from ${candidate.model} (${classified.httpStatus}/${classified.cause}) to ${modelsToTry[i + 1].model}`
            );
            writeSse(
              `data: ${JSON.stringify({
                status: 'processing',
                model: modelsToTry[i + 1].model,
              })}\n\n`
            );
            continue;
          }
          throw err;
        }
      }

      if (lastErr) {
        throw lastErr;
      }

      if (!clientAborted && !res.writableEnded) {
        const totalMs = Math.round(performance.now() - requestStartedAt);
        if (!result.fullText.trim()) {
          writeSse(
            `data: ${JSON.stringify({
              error: 'Não foi possível concluir a resposta desta vez. Podes tentar novamente!',
              errorCode: 'server',
              httpStatus: 500,
            })}\n\n`
          );
        } else {
          const isIncomplete = Boolean(result.incompleteReason);
          if (chatDedupeKey && !isIncomplete) {
            completedChatRequests.set(chatDedupeKey, Date.now() + 30_000);
          }
          console.info(
            `[LUC AI Chat Timing] model=${usedModel} lang=${targetLanguage} ttft=${result.ttftMs ?? totalMs}ms total=${totalMs}ms msgs=${sanitizedMessages.length}${isIncomplete ? ' incomplete=true' : ''}`
          );
          writeSse(
            `data: ${JSON.stringify({
              done: true,
              incomplete: isIncomplete,
              warning: isIncomplete ? result.incompleteReason : undefined,
              ttftMs: result.ttftMs,
              totalMs,
              model: usedModel,
            })}\n\n`
          );
        }
        res.end();
      }
    } catch (err) {
      if (clientAborted || res.writableEnded) return;
      const mapped = mapGeminiErrorMessage(err, targetLanguage);
      if (mapped.errorCode === 'timeout' || mapped.errorCode === 'quota') {
        console.info('[LUC AI Gemini Notice]', mapped.errorCode, `status=${mapped.status} cause=${mapped.quotaCause}`);
      } else {
        console.error('[LUC AI Gemini Error]', `status=${mapped.status} cause=${mapped.quotaCause}`, err);
      }
      writeSse(
        `data: ${JSON.stringify({
          error: mapped.message,
          httpStatus: mapped.status,
          errorCode: mapped.errorCode,
          quotaCause: mapped.quotaCause,
          retryAfterSeconds: mapped.retryAfterSeconds,
        })}\n\n`
      );
      res.end();
    } finally {
      clearInterval(heartbeatTimer);
      if (chatDedupeKey) inFlightChatRequests.delete(chatDedupeKey);
      releaseChatSlot();
    }
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;

  httpServer.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url ?? '';
    if (reqUrl.startsWith('/ws/live')) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
      return;
    }
    if (process.env.NODE_ENV === 'production') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
    }
  });

  // Secondary Cloud SQL (PostgreSQL) Ordered Conversation Persistence Endpoints
  app.get('/api/conversations', requireAuth, async (req: AuthRequest, res: Response) => {
    const uid = req.user?.uid;
    if (!uid) {
      res.status(401).json({ error: 'Sessão inválida.' });
      return;
    }
    try {
      const rows = await listUserConversationsOrdered(uid, 80);
      res.json({
        conversations: rows.map((c) => ({
          id: c.id,
          userId: c.userId,
          title: c.title,
          categoryId: c.categoryId,
          messageCount: c.messageCount,
          pinned: c.pinned,
          archived: c.archived,
          createdAtMs: c.createdAt.getTime(),
          updatedAtMs: c.updatedAt.getTime(),
        })),
      });
    } catch {
      res.status(503).json({ error: 'Histórico PostgreSQL temporariamente indisponível.' });
    }
  });

  app.get(
    '/api/conversations/:id/messages',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      const uid = req.user?.uid;
      const convId = String(req.params.id ?? '').trim();
      if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(convId)) {
        res.status(400).json({ error: 'Identificador de conversa inválido.' });
        return;
      }
      try {
        const rows = await listConversationMessagesChronological(uid, convId, 250);
        res.json({
          messages: rows.map((m) => ({
            id: m.id,
            conversationId: m.conversationId,
            userId: m.userId,
            role: m.role === 'user' ? 'user' : 'model',
            content: m.content,
            sequence: m.sequence,
            clientTimestampMs: m.clientTimestampMs,
            createdAtMs: m.createdAt.getTime(),
          })),
        });
      } catch {
        res.status(503).json({ error: 'Mensagens temporariamente indisponíveis.' });
      }
    }
  );

  app.post('/api/conversations/sync', requireAuth, async (req: AuthRequest, res: Response) => {
    const uid = req.user?.uid;
    const email = req.user?.email || `${uid}@luc.local`;
    if (!uid) {
      res.status(401).json({ error: 'Sessão inválida.' });
      return;
    }

    const body = req.body as {
      conversation?: {
        id?: unknown;
        title?: unknown;
        categoryId?: unknown;
        pinned?: unknown;
        archived?: unknown;
      };
      message?: {
        id?: unknown;
        role?: unknown;
        content?: unknown;
        clientTimestampMs?: unknown;
      };
    };

    const convId =
      typeof body?.conversation?.id === 'string' ? body.conversation.id.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(convId)) {
      res.status(400).json({ error: 'Identificador de conversa inválido.' });
      return;
    }

    const title =
      typeof body?.conversation?.title === 'string'
        ? body.conversation.title.trim().slice(0, 120)
        : undefined;
    const categoryId =
      typeof body?.conversation?.categoryId === 'string'
        ? body.conversation.categoryId.trim().slice(0, 40)
        : undefined;
    const pinned =
      typeof body?.conversation?.pinned === 'boolean' ? body.conversation.pinned : undefined;
    const archived =
      typeof body?.conversation?.archived === 'boolean' ? body.conversation.archived : undefined;

    try {
      if (body?.message && typeof body.message.id === 'string') {
        const msgId = body.message.id.trim();
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(msgId)) {
          res.status(400).json({ error: 'Identificador de mensagem inválido.' });
          return;
        }
        const role = body.message.role === 'user' ? 'user' : 'model';
        const content =
          typeof body.message.content === 'string'
            ? body.message.content.slice(0, 32000)
            : '';
        if (!content.trim()) {
          res.status(400).json({ error: 'Conteúdo da mensagem vazio.' });
          return;
        }
        const clientTimestampMs =
          typeof body.message.clientTimestampMs === 'number' &&
          Number.isFinite(body.message.clientTimestampMs)
            ? Math.trunc(body.message.clientTimestampMs)
            : Date.now();

        const savedMsg = await appendOrderedMessageRecord({
          id: msgId,
          conversationId: convId,
          userId: uid,
          userEmail: email,
          role,
          content,
          titleIfNew: title,
          categoryId,
          clientTimestampMs,
        });
        res.json({ ok: true, messageId: savedMsg?.id ?? msgId });
        return;
      }

      const savedConv = await upsertConversationRecord({
        id: convId,
        userId: uid,
        userEmail: email,
        title,
        categoryId,
        pinned,
        archived,
      });
      res.json({ ok: true, conversationId: savedConv?.id ?? convId });
    } catch {
      res.status(503).json({ error: 'Não foi possível sincronizar conversa.' });
    }
  });

  app.patch('/api/conversations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    const uid = req.user?.uid;
    const email = req.user?.email || `${uid}@luc.local`;
    const convId = String(req.params.id ?? '').trim();
    if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(convId)) {
      res.status(400).json({ error: 'Identificador de conversa inválido.' });
      return;
    }

    const body = req.body as {
      title?: unknown;
      categoryId?: unknown;
      pinned?: unknown;
      archived?: unknown;
    };

    try {
      await upsertConversationRecord({
        id: convId,
        userId: uid,
        userEmail: email,
        title: typeof body?.title === 'string' ? body.title.trim().slice(0, 120) : undefined,
        categoryId:
          typeof body?.categoryId === 'string' ? body.categoryId.trim().slice(0, 40) : undefined,
        pinned: typeof body?.pinned === 'boolean' ? body.pinned : undefined,
        archived: typeof body?.archived === 'boolean' ? body.archived : undefined,
      });
      res.json({ ok: true });
    } catch {
      res.status(503).json({ error: 'Não foi possível atualizar conversa.' });
    }
  });

  app.delete('/api/conversations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    const uid = req.user?.uid;
    const convId = String(req.params.id ?? '').trim();
    if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(convId)) {
      res.status(400).json({ error: 'Identificador de conversa inválido.' });
      return;
    }
    try {
      await deleteConversationRecord(uid, convId);
      res.json({ ok: true });
    } catch {
      res.status(503).json({ error: 'Não foi possível eliminar conversa.' });
    }
  });

  // Structured AI PDF Document Generation Endpoint
  app.post('/api/documents/generate', requireAuth, async (req: AuthRequest, res: Response) => {
    const uid = req.user?.uid;
    const email = req.user?.email || `${uid}@luc.local`;
    if (!uid) {
      res.status(401).json({ error: 'Sessão inválida.' });
      return;
    }

    const apiKey = getConfiguredApiKey();
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'auth',
        error: 'O serviço de criação de documentos requer GEMINI_API_KEY configurada em Settings > Secrets.',
      });
      return;
    }

    const body = req.body as {
      prompt?: unknown;
      documentType?: unknown;
      preferredLanguage?: unknown;
      conversationId?: unknown;
      authorName?: unknown;
      includeDiagram?: unknown;
    };

    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 1800) : '';
    if (prompt.length < 4) {
      res.status(400).json({ error: 'Descreve o tema do documento PDF (mínimo 4 caracteres).' });
      return;
    }

    const docType =
      body?.documentType === 'academic' ||
      body?.documentType === 'report' ||
      body?.documentType === 'summary'
        ? body.documentType
        : 'general';
    const rawLang = typeof body?.preferredLanguage === 'string' ? body.preferredLanguage : 'pt';
    const detected = detectDominantLanguage(prompt);
    const targetLang: SupportedLanguage =
      detected ?? (isSupportedLanguage(rawLang) ? rawLang : 'pt');
    const langLabel = LANGUAGE_NAMES[targetLang] ?? 'Português';
    const authorName =
      typeof body?.authorName === 'string' && body.authorName.trim()
        ? body.authorName.trim().slice(0, 80)
        : 'LUC AI';
    const includeDiagram = Boolean(body?.includeDiagram);

    const typeGuidance: Record<string, string> = {
      academic:
        'Estrutura como um trabalho académico completo (Introdução e Enquadramento, Revisão Teórica/Metodologia, Desenvolvimento com tabela comparativa, Conclusão e Referências bibliográficas reais/clássicas).',
      report:
        'Estrutura como um relatório técnico/executivo profissional com diagnóstico, métricas em tabela, recomendações acionáveis e conclusão.',
      summary:
        'Estrutura como uma síntese clara de estudo com pontos-chave, definições, tabela comparativa quando útil e revisão rápida.',
      general:
        'Estrutura como um documento completo, organizado com secções claras, parágrafos informativos, listas de pontos e tabela resumida.',
    };

    const docPrompt = [
      `Cria o conteúdo estruturado completo para um documento PDF profissional do LUC AI.`,
      `Idioma obrigatório de TODO o conteúdo: ${langLabel}.`,
      `Pedido do utilizador: "${prompt}"`,
      `Tipo de documento: ${docType}. ${typeGuidance[docType]}`,
      `Inclui 3 a 5 secções bem desenvolvidas, pelo menos 1 tabela comparativa/resumo útil com colunas alinhadas, listas de pontos objetivos quando relevante e 3 a 5 referências se for académico ou relatório.`,
      includeDiagram
        ? `Inclui também em "diagramSvg" um diagrama SVG didático compacto (viewBox="0 0 800 520", xmlns="http://www.w3.org/2000/svg", fundo #070B19, alto contraste, zero <script>) que ilustre o tema.`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const fairLimit = geminiController.checkAndConsumeUserRateLimit(uid, 'media_light');
    if (!fairLimit.allowed) {
      res.setHeader('Retry-After', String(fairLimit.retryAfterSeconds));
      res.status(429).json({
        errorCode: 'quota',
        quotaCause: 'user_limit',
        retryAfterSeconds: fairLimit.retryAfterSeconds,
        error:
          targetLang === 'en'
            ? `Many PDF document requests in a row. Please wait ~${fairLimit.retryAfterSeconds}s.`
            : `Demasiados pedidos de documento PDF seguidos. Aguarda ~${fairLimit.retryAfterSeconds}s.`,
      });
      return;
    }

    const ai = getGeminiClient(apiKey);
    const modelsToTry = getCandidateModels();

    try {
      let parsed: Record<string, unknown> | null = null;
      let lastErr: unknown = null;

      for (const candidate of modelsToTry) {
        try {
          const { value } = await geminiController.runWithQueueAndBackoff({
            uid,
            endpoint: '/api/documents/generate',
            model: candidate.model,
            priority: 1,
            maxRetries: 2,
            deadlineAtMs: Date.now() + 45_000,
            operation: async () => {
              const response = await ai.models.generateContent({
                model: candidate.model,
                contents: docPrompt,
                config: {
                  thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
                  responseMimeType: 'application/json',
                  abortSignal: AbortSignal.timeout(26_000),
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      subtitle: { type: Type.STRING },
                      abstract: { type: Type.STRING },
                      sections: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            heading: { type: Type.STRING },
                            subheading: { type: Type.STRING },
                            paragraphs: { type: Type.ARRAY, items: { type: Type.STRING } },
                            bullets: { type: Type.ARRAY, items: { type: Type.STRING } },
                            callout: { type: Type.STRING },
                            table: {
                              type: Type.OBJECT,
                              properties: {
                                caption: { type: Type.STRING },
                                headers: { type: Type.ARRAY, items: { type: Type.STRING } },
                                rows: {
                                  type: Type.ARRAY,
                                  items: { type: Type.ARRAY, items: { type: Type.STRING } },
                                },
                              },
                              required: ['headers', 'rows'],
                            },
                          },
                          required: ['heading', 'paragraphs'],
                        },
                      },
                      references: { type: Type.ARRAY, items: { type: Type.STRING } },
                      ...(includeDiagram
                        ? {
                            diagramTitle: { type: Type.STRING },
                            diagramCaption: { type: Type.STRING },
                            diagramSvg: { type: Type.STRING },
                          }
                        : {}),
                    },
                    required: ['title', 'abstract', 'sections'],
                  },
                },
              });

              const rawText = (response.text ?? '')
                .trim()
                .replace(/^```json\s*/i, '')
                .replace(/```$/i, '')
                .trim();
              if (!rawText) throw new Error('Resposta vazia ao estruturar PDF.');
              return JSON.parse(rawText) as Record<string, unknown>;
            },
          });

          parsed = value;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const classified = classifyGeminiError(err);
          if (classified.errorCode === 'validation' || classified.errorCode === 'auth') {
            throw err;
          }
          continue;
        }
      }

      if (lastErr || !parsed) {
        throw lastErr ?? new Error('Não foi possível estruturar o documento PDF.');
      }

      const rawSections = Array.isArray(parsed.sections) ? parsed.sections : [];
      const sanitizedSections = rawSections
        .slice(0, 10)
        .map((s) => {
          const item = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
          const paragraphs = Array.isArray(item.paragraphs)
            ? item.paragraphs
                .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
                .map((p) => p.trim().slice(0, 2200))
            : [];
          const bullets = Array.isArray(item.bullets)
            ? item.bullets
                .filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
                .map((b) => b.trim().slice(0, 400))
            : undefined;
          let table:
            | { caption?: string; headers: string[]; rows: string[][] }
            | undefined;
          if (item.table && typeof item.table === 'object') {
            const tbl = item.table as Record<string, unknown>;
            const headers = Array.isArray(tbl.headers)
              ? tbl.headers
                  .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
                  .slice(0, 6)
              : [];
            const rows = Array.isArray(tbl.rows)
              ? tbl.rows
                  .slice(0, 18)
                  .map((r) =>
                    Array.isArray(r)
                      ? headers.map((_, idx) => String(r[idx] ?? '').trim().slice(0, 220))
                      : []
                  )
                  .filter((r) => r.length > 0)
              : [];
            if (headers.length >= 2 && rows.length > 0) {
              table = {
                ...(typeof tbl.caption === 'string' && tbl.caption.trim()
                  ? { caption: tbl.caption.trim().slice(0, 140) }
                  : {}),
                headers,
                rows,
              };
            }
          }

          return {
            heading:
              typeof item.heading === 'string' && item.heading.trim()
                ? item.heading.trim().slice(0, 140)
                : 'Secção',
            ...(typeof item.subheading === 'string' && item.subheading.trim()
              ? { subheading: item.subheading.trim().slice(0, 140) }
              : {}),
            paragraphs: paragraphs.length > 0 ? paragraphs : ['Conteúdo da secção.'],
            ...(bullets && bullets.length > 0 ? { bullets } : {}),
            ...(typeof item.callout === 'string' && item.callout.trim()
              ? { callout: item.callout.trim().slice(0, 700) }
              : {}),
            ...(table ? { table } : {}),
          };
        });

      if (sanitizedSections.length === 0) {
        throw new Error('O documento gerado não contém secções válidas.');
      }

      const cleanDiagramSvg =
        includeDiagram && typeof parsed.diagramSvg === 'string'
          ? sanitizeGeneratedSvg(parsed.diagramSvg)
          : '';

      const docId = `doc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const title =
        typeof parsed.title === 'string' && parsed.title.trim()
          ? parsed.title.trim().slice(0, 160)
          : prompt.slice(0, 100);
      const references = Array.isArray(parsed.references)
        ? parsed.references
            .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
            .slice(0, 12)
            .map((r) => r.trim().slice(0, 300))
        : undefined;

      const documentPayload = {
        id: docId,
        title,
        subtitle:
          typeof parsed.subtitle === 'string' && parsed.subtitle.trim()
            ? parsed.subtitle.trim().slice(0, 180)
            : undefined,
        documentType: docType,
        language: targetLang,
        author: authorName,
        createdAtIso: new Date().toISOString(),
        abstract:
          typeof parsed.abstract === 'string' && parsed.abstract.trim()
            ? parsed.abstract.trim().slice(0, 1400)
            : undefined,
        sections: sanitizedSections,
        ...(cleanDiagramSvg
          ? {
              embeddedVisuals: [
                {
                  title:
                    typeof parsed.diagramTitle === 'string' && parsed.diagramTitle.trim()
                      ? parsed.diagramTitle.trim().slice(0, 120)
                      : title,
                  caption:
                    typeof parsed.diagramCaption === 'string' && parsed.diagramCaption.trim()
                      ? parsed.diagramCaption.trim().slice(0, 220)
                      : undefined,
                  svg: cleanDiagramSvg,
                },
              ],
            }
          : {}),
        ...(references && references.length > 0 ? { references } : {}),
      };

      void recordGeneratedDocument({
        id: docId,
        userId: uid,
        userEmail: email,
        conversationId:
          typeof body?.conversationId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(body.conversationId)
            ? body.conversationId
            : undefined,
        title,
        documentType: docType,
        language: targetLang,
        pageCount: Math.max(1, Math.ceil(sanitizedSections.length / 2)),
      }).catch(() => {});

      res.json({ document: documentPayload });
    } catch (err) {
      const mapped = mapGeminiErrorMessage(err, targetLang);
      if (mapped.retryAfterSeconds) {
        res.setHeader('Retry-After', String(mapped.retryAfterSeconds));
      }
      console.error('[LUC AI PDF Generate Error]', err);
      res.status(mapped.status).json({
        error: mapped.message,
        errorCode: mapped.errorCode,
        quotaCause: mapped.quotaCause,
        retryAfterSeconds: mapped.retryAfterSeconds,
      });
    }
  });

  // Google Workspace Proxy Routes (Gmail + Google Chat; bearer OAuth access token via X-Workspace-Token)
  const extractWorkspaceToken = (req: Request, res: Response): string | null => {
    const raw = req.headers['x-workspace-token'];
    const token = typeof raw === 'string' ? raw.trim() : '';
    if (!token || token.length < 12) {
      res.status(401).json({
        error: 'Token Google Workspace em falta ou expirado. Autoriza novamente o Google Workspace.',
      });
      return null;
    }
    return token;
  };

  app.get('/api/workspace/gmail/messages', requireAuth, async (req: AuthRequest, res: Response) => {
    const workspaceToken = extractWorkspaceToken(req, res);
    if (!workspaceToken) return;

    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    try {
      const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
      listUrl.searchParams.set('maxResults', '10');
      if (q) listUrl.searchParams.set('q', q);

      const listRes = await fetch(listUrl.toString(), {
        headers: { Authorization: `Bearer ${workspaceToken}` },
        signal: AbortSignal.timeout(12_000),
      });
      if (!listRes.ok) {
        const errText = await listRes.text().catch(() => '');
        res.status(listRes.status === 401 ? 401 : 502).json({
          error:
            listRes.status === 401
              ? 'Autorização Gmail expirada. Clica em "Autorizar Google Workspace" novamente.'
              : `Não foi possível ler o Gmail (HTTP ${listRes.status}). ${errText.slice(0, 120)}`,
        });
        return;
      }

      const listData = (await listRes.json()) as {
        messages?: Array<{ id?: string; threadId?: string }>;
      };
      const ids = (listData.messages ?? [])
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id))
        .slice(0, 8);

      const details = await Promise.all(
        ids.map(async (id) => {
          const msgUrl = new URL(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}`
          );
          msgUrl.searchParams.set('format', 'metadata');
          msgUrl.searchParams.append('metadataHeaders', 'Subject');
          msgUrl.searchParams.append('metadataHeaders', 'From');
          msgUrl.searchParams.append('metadataHeaders', 'To');
          msgUrl.searchParams.append('metadataHeaders', 'Date');

          const r = await fetch(msgUrl.toString(), {
            headers: { Authorization: `Bearer ${workspaceToken}` },
            signal: AbortSignal.timeout(10_000),
          });
          if (!r.ok) return null;
          const m = (await r.json()) as {
            id?: string;
            threadId?: string;
            snippet?: string;
            payload?: { headers?: Array<{ name?: string; value?: string }> };
          };
          const headers = m.payload?.headers ?? [];
          const pick = (name: string) =>
            headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? '';
          return {
            id: m.id ?? id,
            threadId: m.threadId ?? '',
            from: pick('From'),
            to: pick('To'),
            subject: pick('Subject'),
            date: pick('Date'),
            snippet: m.snippet ?? '',
          };
        })
      );

      res.json({ messages: details.filter(Boolean) });
    } catch {
      res.status(504).json({ error: 'Tempo limite excedido ao consultar Gmail.' });
    }
  });

  app.post('/api/workspace/gmail/send', requireAuth, async (req: AuthRequest, res: Response) => {
    const workspaceToken = extractWorkspaceToken(req, res);
    if (!workspaceToken) return;

    const body = req.body as { to?: unknown; subject?: unknown; body?: unknown };
    const to = typeof body?.to === 'string' ? body.to.replace(/[\r\n]/g, '').trim() : '';
    const subject =
      typeof body?.subject === 'string' ? body.subject.replace(/[\r\n]/g, ' ').trim().slice(0, 200) : '';
    const messageBody = typeof body?.body === 'string' ? body.body.trim().slice(0, 12000) : '';

    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) {
      res.status(400).json({ error: 'Endereço de email de destinatário inválido.' });
      return;
    }
    if (!subject || !messageBody) {
      res.status(400).json({ error: 'Preenche o assunto e a mensagem do email.' });
      return;
    }

    const encodedSubject = `=?UTF-8?B?${Buffer.from(subject, 'utf-8').toString('base64')}?=`;
    const rfc2822 = [
      `To: ${to}`,
      `Subject: ${encodedSubject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      messageBody,
    ].join('\r\n');
    const raw = Buffer.from(rfc2822, 'utf-8').toString('base64url');

    try {
      const sendRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${workspaceToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(12_000),
        body: JSON.stringify({ raw }),
      });
      if (!sendRes.ok) {
        const errData = (await sendRes.json().catch(() => ({}))) as { error?: { message?: string } };
        res.status(sendRes.status === 401 ? 401 : 502).json({
          error:
            sendRes.status === 401
              ? 'Autorização Gmail expirada. Autoriza novamente.'
              : errData.error?.message || `Falha ao enviar email (HTTP ${sendRes.status}).`,
        });
        return;
      }
      const sent = (await sendRes.json()) as { id?: string };
      res.json({ ok: true, id: sent.id ?? '' });
    } catch {
      res.status(504).json({ error: 'Tempo limite excedido ao enviar email.' });
    }
  });

  app.get('/api/workspace/chat/spaces', requireAuth, async (req: AuthRequest, res: Response) => {
    const workspaceToken = extractWorkspaceToken(req, res);
    if (!workspaceToken) return;

    try {
      const chatRes = await fetch('https://chat.googleapis.com/v1/spaces?pageSize=25', {
        headers: { Authorization: `Bearer ${workspaceToken}` },
        signal: AbortSignal.timeout(12_000),
      });
      if (!chatRes.ok) {
        if (chatRes.status === 404) {
          res.status(404).json({
            code: 'CHAT_NOT_CONFIGURED',
            setupUrl: `https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat?project=${
              configuredProjectId || 'exemplary-dynamics-hhl8x'
            }`,
            error:
              'A API Google Chat ainda não está configurada ou requer uma conta Google Workspace empresarial/escolar ativa.',
          });
          return;
        }
        res.status(chatRes.status === 401 ? 401 : 502).json({
          error:
            chatRes.status === 401
              ? 'Autorização Google Chat expirada. Autoriza novamente.'
              : `Erro ao listar espaços do Google Chat (HTTP ${chatRes.status}).`,
        });
        return;
      }
      const data = (await chatRes.json()) as {
        spaces?: Array<{ name?: string; displayName?: string; spaceType?: string }>;
      };
      res.json({
        spaces: (data.spaces ?? []).map((s) => ({
          name: s.name ?? '',
          displayName: s.displayName ?? s.name ?? 'Espaço',
          spaceType: s.spaceType ?? 'SPACE',
        })),
      });
    } catch {
      res.status(504).json({ error: 'Tempo limite excedido ao consultar Google Chat.' });
    }
  });

  app.get('/api/workspace/chat/messages', requireAuth, async (req: AuthRequest, res: Response) => {
    const workspaceToken = extractWorkspaceToken(req, res);
    if (!workspaceToken) return;

    const space = typeof req.query.space === 'string' ? req.query.space.trim() : '';
    if (!/^spaces\/[a-zA-Z0-9_-]{2,120}$/.test(space)) {
      res.status(400).json({ error: 'Espaço do Google Chat inválido.' });
      return;
    }

    try {
      const url = `https://chat.googleapis.com/v1/${space}/messages?pageSize=20`;
      const chatRes = await fetch(url, {
        headers: { Authorization: `Bearer ${workspaceToken}` },
        signal: AbortSignal.timeout(12_000),
      });
      if (!chatRes.ok) {
        if (chatRes.status === 404) {
          res.status(404).json({
            code: 'CHAT_NOT_CONFIGURED',
            setupUrl: `https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat?project=${
              configuredProjectId || 'exemplary-dynamics-hhl8x'
            }`,
            error:
              'Espaço ou Google Chat API não disponível para esta conta Workspace.',
          });
          return;
        }
        res.status(chatRes.status === 401 ? 401 : 502).json({
          error: `Erro ao ler mensagens do Google Chat (HTTP ${chatRes.status}).`,
        });
        return;
      }
      const data = (await chatRes.json()) as {
        messages?: Array<{
          name?: string;
          text?: string;
          createTime?: string;
          sender?: { displayName?: string; name?: string };
        }>;
      };
      res.json({
        messages: (data.messages ?? []).map((m) => ({
          name: m.name ?? '',
          senderName: m.sender?.displayName || m.sender?.name || 'Membro',
          text: m.text ?? '',
          createTime: m.createTime ?? '',
        })),
      });
    } catch {
      res.status(504).json({ error: 'Tempo limite excedido ao ler mensagens do Google Chat.' });
    }
  });

  app.post('/api/workspace/chat/send', requireAuth, async (req: AuthRequest, res: Response) => {
    const workspaceToken = extractWorkspaceToken(req, res);
    if (!workspaceToken) return;

    const body = req.body as { spaceName?: unknown; text?: unknown };
    const spaceName = typeof body?.spaceName === 'string' ? body.spaceName.trim() : '';
    const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 4000) : '';
    if (!/^spaces\/[a-zA-Z0-9_-]{2,120}$/.test(spaceName) || !text) {
      res.status(400).json({ error: 'Espaço ou texto de mensagem inválido.' });
      return;
    }

    try {
      const sendRes = await fetch(`https://chat.googleapis.com/v1/${spaceName}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${workspaceToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(12_000),
        body: JSON.stringify({ text }),
      });
      if (!sendRes.ok) {
        if (sendRes.status === 404) {
          res.status(404).json({
            code: 'CHAT_NOT_CONFIGURED',
            setupUrl: `https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat?project=${
              configuredProjectId || 'exemplary-dynamics-hhl8x'
            }`,
            error: 'Google Chat API não configurada para este projeto/conta.',
          });
          return;
        }
        res.status(sendRes.status === 401 ? 401 : 502).json({
          error: `Não foi possível enviar mensagem no Google Chat (HTTP ${sendRes.status}).`,
        });
        return;
      }
      const created = (await sendRes.json()) as { name?: string };
      res.json({ ok: true, name: created.name ?? '' });
    } catch {
      res.status(504).json({ error: 'Tempo limite excedido ao enviar no Google Chat.' });
    }
  });

  // Never let unmatched /api/* endpoints fall through to SPA HTML
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint de API não encontrado.' });
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let isClosed = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    let initTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      if (!liveSession && !isClosed) {
        sendJson({
          type: 'error',
          fallbackRecommended: true,
          message: 'Tempo limite de autenticação de voz excedido.',
        });
        clientWs.close();
      }
    }, 10_000);

    const clearInitTimer = () => {
      if (initTimer !== null) {
        clearTimeout(initTimer);
        initTimer = null;
      }
    };

    const cleanup = () => {
      isClosed = true;
      clearInitTimer();
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore close errors
        }
        liveSession = null;
      }
    };

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    clientWs.on('message', async (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as {
          type?: string;
          token?: string;
          categoryId?: string;
          preferredLanguage?: string;
          voiceName?: string;
          recentContext?: string;
          data?: string;
          text?: string;
        };

        if (msg.type === 'init') {
          if (liveSession) return;
          clearInitTimer();
          const token = typeof msg.token === 'string' ? msg.token.trim() : '';
          if (!token) {
            sendJson({
              type: 'error',
              fallbackRecommended: true,
              message: 'Sessão não autenticada para conversação por voz.',
            });
            clientWs.close();
            return;
          }

          try {
            const decoded = await getAuth(adminApp).verifyIdToken(token);
            if (!decoded.email_verified) {
              sendJson({
                type: 'error',
                fallbackRecommended: false,
                message: 'Verifica o teu email antes de usar a conversação por voz.',
              });
              clientWs.close();
              return;
            }
          } catch {
            sendJson({
              type: 'error',
              fallbackRecommended: false,
              message: 'Sessão expirada. Inicia sessão novamente.',
            });
            clientWs.close();
            return;
          }

          const apiKey = getConfiguredApiKey();
          if (!apiKey) {
            sendJson({
              type: 'error',
              fallbackRecommended: true,
              message: 'Estamos a fazer uma pequena pausa técnica no modo de voz. Tenta novamente em breve!',
            });
            clientWs.close();
            return;
          }

          const categoryId =
            typeof msg.categoryId === 'string' && msg.categoryId in CATEGORY_INSTRUCTIONS
              ? msg.categoryId
              : 'general';
          const preferredLanguage =
            typeof msg.preferredLanguage === 'string' ? msg.preferredLanguage : 'pt';
          const voiceName =
            typeof msg.voiceName === 'string' && ALLOWED_VOICES.has(msg.voiceName)
              ? msg.voiceName
              : 'Kore';
          const recentContext =
            typeof msg.recentContext === 'string' ? msg.recentContext : '';

          const ai = getGeminiClient(apiKey, 'v1beta');
          const session = await ai.live.connect({
            model: LIVE_GEMINI_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
              systemInstruction: buildLiveSystemInstruction(
                categoryId,
                preferredLanguage,
                recentContext
              ),
            },
            callbacks: {
              onmessage: (message: LiveServerMessage) => {
                if (message.goAway) {
                  sendJson({ type: 'reconnectRequired' });
                }
                const content = message.serverContent;
                if (content?.inputTranscription?.text) {
                  sendJson({
                    type: 'inputTranscript',
                    text: content.inputTranscription.text,
                  });
                }
                if (content?.outputTranscription?.text) {
                  sendJson({
                    type: 'outputTranscript',
                    text: content.outputTranscription.text,
                  });
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    sendJson({ type: 'audio', data: part.inlineData.data });
                  }
                }
                if (content?.interrupted) {
                  sendJson({ type: 'interrupted' });
                }
                if (content?.turnComplete) {
                  sendJson({ type: 'turnComplete' });
                }
              },
              onerror: (e: unknown) => {
                console.error('[LUC AI Live Error]', e);
                sendJson({
                  type: 'error',
                  fallbackRecommended: true,
                  message:
                    'A ligação de áudio em tempo real foi interrompida.',
                });
              },
              onclose: () => {
                if (!isClosed) {
                  sendJson({ type: 'closed' });
                }
              },
            },
          });

          if (isClosed) {
            try {
              session.close();
            } catch {
              // Ignore
            }
            return;
          }

          liveSession = session;
          sendJson({ type: 'ready' });
          return;
        }

        if (!liveSession) return;

        if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          liveSession.sendRealtimeInput({ text: msg.text.trim() });
        } else if (msg.type === 'close') {
          cleanup();
          clientWs.close();
        }
      } catch (err) {
        const mapped = mapGeminiErrorMessage(err);
        console.error('[LUC AI Live WS Handler Error]', err);
        sendJson({
          type: 'error',
          fallbackRecommended: true,
          message: mapped.message,
        });
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          const normalized = filePath.replace(/\\/g, '/');
          if (
            normalized.endsWith('/index.html') ||
            normalized.endsWith('/sw.js') ||
            normalized.endsWith('/registerSW.js') ||
            /\/workbox-[^/]+\.js$/.test(normalized)
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).send('LUC AI ainda não compilado. Executa "npm run build".');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(indexHtmlPath);
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`LUC AI server listening on http://0.0.0.0:${PORT}`);
    // Pre-warm Gemini clients, model compatibility probe & Firebase Admin Auth JWKS cache in background
    const apiKey = getConfiguredApiKey();
    if (apiKey) {
      getGeminiClient(apiKey);
      getGeminiClient(apiKey, 'v1beta');
      void probeGeminiModelsAvailability(apiKey, true).catch(() => {});
    }
    void getAuth(adminApp)
      .verifyIdToken('warmup-invalid-token')
      .catch(() => {});
    void recoverInterruptedVideoJobs({
      apiKey,
      getClient: (key) => getGeminiClient(key, 'v1beta'),
    });
  });
}

startServer().catch((err) => {
  console.error('Failed to start LUC AI server:', err);
  process.exit(1);
});
