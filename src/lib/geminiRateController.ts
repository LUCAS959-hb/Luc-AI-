import type { ThinkingLevel } from '@google/genai';

export type RateLimitCategory = 'chat' | 'media_light' | 'audio' | 'enhance';

export type QuotaFailureCause =
  | 'user_limit'
  | 'rpm'
  | 'tpm'
  | 'rpd'
  | 'billing'
  | 'concurrency'
  | 'timeout'
  | 'network'
  | 'auth'
  | 'validation'
  | 'not_found'
  | 'server'
  | 'unknown';

export interface ClassifiedGeminiError {
  httpStatus: number;
  rawStatus: number | null;
  errorCode: 'quota' | 'billing' | 'timeout' | 'auth' | 'validation' | 'server';
  cause: QuotaFailureCause;
  retryable: boolean;
  retryAfterSeconds?: number;
  safeHint: string;
}

export interface UserFairLimitConfig {
  maxPerMinute: number;
  burstPer10Sec: number;
  maxPerDay: number;
}

export interface UserFairLimitResult {
  allowed: boolean;
  category: RateLimitCategory;
  retryAfterSeconds: number;
  limitType?: 'burst' | 'minute' | 'daily';
  minuteUsed: number;
  minuteLimit: number;
  dailyUsed: number;
  dailyLimit: number;
}

export interface GeminiControllerConfig {
  maxConcurrent: number;
  baseMinSpacingMs: number;
  queueWaitTimeoutMs: number;
  perUserLimits: Record<RateLimitCategory, UserFairLimitConfig>;
}

export interface SanitizedErrorLogEntry {
  timestamp: number;
  endpoint: string;
  category: string;
  model?: string;
  cause: QuotaFailureCause;
  httpStatus: number;
  retryAfterSeconds?: number;
  retriedCount: number;
  hint: string;
}

export interface GeminiUsageSnapshot {
  uptimeSec: number;
  loadLevel: 'normal' | 'elevated' | 'congested';
  activeUpstreamCalls: number;
  maxConcurrentCalls: number;
  queuedTasks: number;
  activeUsersInQueue: number;
  adaptiveSpacingMs: number;
  totals: {
    requests: number;
    succeeded: number;
    retriedAndSucceeded: number;
    cacheHits: number;
    coalescedHits: number;
    dedupedRequests: number;
    userLimitRejections: number;
    upstream429Count: number;
    upstream429ByCause: {
      rpm: number;
      tpm: number;
      rpd: number;
      billing: number;
      concurrency: number;
      unknown: number;
    };
    errorsOther: number;
    promptCharsSaved: number;
  };
  modelCooldowns: Record<string, { blockedForSec: number; cause: QuotaFailureCause }>;
  recentErrors: SanitizedErrorLogEntry[];
}

function parseEnvPositiveInt(name: string, fallback: number, min = 1, max = 10000): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return Math.min(max, parsed);
}

export function sanitizeDiagnosticHint(rawMessage: string): string {
  return rawMessage
    .replace(/AIza[0-9A-Za-z_-]{12,}/g, '[REDACTED_KEY]')
    .replace(/sk-[0-9A-Za-z_-]{12,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer [REDACTED]')
    .replace(/key=[0-9A-Za-z_-]+/gi, 'key=[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

export function extractUpstreamHttpStatus(err: unknown): number | null {
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>;
    if (typeof rec.status === 'number' && Number.isFinite(rec.status)) return rec.status;
    if (typeof rec.code === 'number' && Number.isFinite(rec.code)) return rec.code;
    if (typeof rec.statusCode === 'number' && Number.isFinite(rec.statusCode)) return rec.statusCode;
    const nestedResp = rec.response as Record<string, unknown> | undefined;
    if (nestedResp && typeof nestedResp.status === 'number' && Number.isFinite(nestedResp.status)) {
      return nestedResp.status;
    }
    const nestedErr = rec.error as Record<string, unknown> | undefined;
    if (nestedErr) {
      if (typeof nestedErr.code === 'number' && Number.isFinite(nestedErr.code)) return nestedErr.code;
      if (typeof nestedErr.status === 'number' && Number.isFinite(nestedErr.status)) return nestedErr.status;
    }
    if (typeof rec.cause === 'object' && rec.cause !== null) {
      const causeRec = rec.cause as Record<string, unknown>;
      if (typeof causeRec.status === 'number' && Number.isFinite(causeRec.status)) {
        return causeRec.status;
      }
      if (typeof causeRec.code === 'number' && Number.isFinite(causeRec.code)) {
        return causeRec.code;
      }
    }
  }
  const msg = stringifyErrorPayload(err);
  const explicitMatch =
    /\b(?:HTTP\/?[0-9.]*\s*|status(?:Code)?["':=\s]+|code["':=\s]+)(400|401|402|403|404|408|409|422|429|500|502|503|504)\b/i.exec(
      msg
    ) ??
    /\b(400|401|402|403|404|408|409|422|429|500|502|503|504)\s+(?:Bad Request|Unauthorized|Payment Required|Forbidden|Not Found|Request Timeout|Conflict|Unprocessable|Too Many Requests|RESOURCE_EXHAUSTED|Internal Server Error|INTERNAL|Bad Gateway|Service Unavailable|UNAVAILABLE|Gateway Timeout|DEADLINE_EXCEEDED)\b/i.exec(
      msg
    );
  return explicitMatch ? Number(explicitMatch[1]) : null;
}

export function extractRetryAfterSeconds(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>;
    const headers = rec.headers as Record<string, unknown> | undefined;
    const responseHeaders = (rec.response as Record<string, unknown> | undefined)?.headers as
      | { get?: (name: string) => string | null; [k: string]: unknown }
      | undefined;
    const raw =
      headers?.['retry-after'] ??
      headers?.['Retry-After'] ??
      responseHeaders?.get?.('retry-after') ??
      responseHeaders?.['retry-after'] ??
      responseHeaders?.['Retry-After'] ??
      rec.retryAfterSeconds ??
      rec.retryAfterSec;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return Math.min(3600, Math.ceil(raw));
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      const asInt = Number.parseInt(trimmed, 10);
      if (Number.isFinite(asInt) && String(asInt) === trimmed && asInt > 0) {
        return Math.min(3600, asInt);
      }
      const asDate = Date.parse(trimmed);
      if (Number.isFinite(asDate)) {
        const diffSec = Math.ceil((asDate - Date.now()) / 1000);
        if (diffSec > 0) return Math.min(3600, diffSec);
      }
    }
  }
  const msg = stringifyErrorPayload(err);
  const compoundRetry = /retry\s+(?:in|after)\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i.exec(
    msg
  );
  if (compoundRetry && (compoundRetry[1] || compoundRetry[2] || compoundRetry[3])) {
    const h = Number(compoundRetry[1] || 0);
    const m = Number(compoundRetry[2] || 0);
    const s = Number(compoundRetry[3] || 0);
    const totalSec = Math.ceil(h * 3600 + m * 60 + s);
    if (Number.isFinite(totalSec) && totalSec > 0) {
      return Math.min(86400, totalSec);
    }
  }
  const retryDelayJson =
    /"retryDelay"\s*:\s*"(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?"/i.exec(msg);
  if (retryDelayJson && (retryDelayJson[1] || retryDelayJson[2] || retryDelayJson[3])) {
    const h = Number(retryDelayJson[1] || 0);
    const m = Number(retryDelayJson[2] || 0);
    const s = Number(retryDelayJson[3] || 0);
    const totalSec = Math.ceil(h * 3600 + m * 60 + s);
    if (Number.isFinite(totalSec) && totalSec > 0) {
      return Math.min(86400, totalSec);
    }
  }
  return undefined;
}

function stringifyErrorPayload(err: unknown): string {
  if (err instanceof Error) {
    const extra = err as Error & { details?: unknown; cause?: unknown; error?: unknown };
    const parts = [err.message];
    if (extra.details) {
      try {
        parts.push(typeof extra.details === 'string' ? extra.details : JSON.stringify(extra.details));
      } catch {
        // Ignore serialization errors
      }
    }
    if (extra.error) {
      try {
        parts.push(typeof extra.error === 'string' ? extra.error : JSON.stringify(extra.error));
      } catch {
        // Ignore
      }
    }
    if (extra.cause) {
      parts.push(extra.cause instanceof Error ? extra.cause.message : String(extra.cause));
    }
    return parts.join(' ');
  }
  if (typeof err === 'object' && err !== null) {
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

export function classifyGeminiError(err: unknown): ClassifiedGeminiError {
  const fullText = stringifyErrorPayload(err);
  const lower = fullText.toLowerCase();
  const rawStatus = extractUpstreamHttpStatus(err);
  const parsedRetrySec = extractRetryAfterSeconds(err);
  const safeHint = sanitizeDiagnosticHint(fullText);

  // 1. Auth / invalid key (preserve 401 vs 403 accurately)
  if (
    rawStatus === 401 ||
    rawStatus === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('unauthenticated') ||
    lower.includes('unauthorized')
  ) {
    const authStatus =
      rawStatus === 401
        ? 401
        : rawStatus === 403 || lower.includes('permission_denied')
          ? 403
          : 401;
    return {
      httpStatus: authStatus,
      rawStatus,
      errorCode: 'auth',
      cause: 'auth',
      retryable: false,
      safeHint,
    };
  }

  // 2. Local queue / user-limit error generated by our own controller
  if (lower.includes('user_fair_limit_exceeded')) {
    return {
      httpStatus: 429,
      rawStatus: 429,
      errorCode: 'quota',
      cause: 'user_limit',
      retryable: false,
      retryAfterSeconds: parsedRetrySec ?? 15,
      safeHint,
    };
  }

  // 3. Billing / zero-quota / payment issues
  // Note: Google 429 RESOURCE_EXHAUSTED responses always include boilerplate
  // "please check your plan and billing details", so do NOT match bare "billing"!
  const isBillingIssue =
    rawStatus === 402 ||
    lower.includes('budget_exceeded') ||
    lower.includes('billing_not_active') ||
    lower.includes('billing account') ||
    lower.includes('billing must be enabled') ||
    lower.includes('enable billing') ||
    lower.includes('limit: 0') ||
    lower.includes('"quota_value": "0"') ||
    lower.includes('"quota_value":"0"') ||
    (lower.includes('free_tier') && (lower.includes('limit: 0') || lower.includes('not enabled')));

  if (isBillingIssue) {
    return {
      httpStatus: 402,
      rawStatus,
      errorCode: 'billing',
      cause: 'billing',
      retryable: false,
      retryAfterSeconds: 300,
      safeHint,
    };
  }

  // 4. HTTP 429 / RESOURCE_EXHAUSTED / Quota errors — carefully distinguish RPD vs TPM vs RPM!
  // Do not let explicit 5xx / 404 upstream status codes get misread as 429 by substring matches.
  const hasExplicitServerOrNotFoundStatus =
    rawStatus === 404 || rawStatus === 500 || rawStatus === 502 || rawStatus === 503 || rawStatus === 504;
  const is429Like =
    rawStatus === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('resource-exhausted') ||
    lower.includes('"code":429') ||
    lower.includes('"code": 429') ||
    (!hasExplicitServerOrNotFoundStatus &&
      (lower.includes('too many requests') ||
        lower.includes('rate limit') ||
        lower.includes('rate_limit') ||
        lower.includes('quota')));

  if (is429Like) {
    const isDailyRpd =
      lower.includes('requestsperday') ||
      lower.includes('requests_per_day') ||
      lower.includes('generaterequestsperday') ||
      lower.includes('generatecontentrequestsperday') ||
      lower.includes('generate_content_free_tier_requests') ||
      lower.includes('per day limit') ||
      lower.includes('perday') ||
      lower.includes('daily quota') ||
      lower.includes('daily limit') ||
      (parsedRetrySec !== undefined && parsedRetrySec > 1800);

    const isTpm =
      lower.includes('tokensperminute') ||
      lower.includes('tokens_per_minute') ||
      lower.includes('inputtokensperminute') ||
      lower.includes('token_count') ||
      lower.includes('tokens per minute');

    const isConcurrency =
      lower.includes('concurrent') ||
      lower.includes('overloaded') ||
      lower.includes('queue_full') ||
      lower.includes('too many concurrent');

    if (isDailyRpd) {
      return {
        httpStatus: 429,
        rawStatus,
        errorCode: 'quota',
        cause: 'rpd',
        retryable: false, // Don't burn retries when daily cap is truly exhausted; switch model or inform user
        retryAfterSeconds: parsedRetrySec ?? 300,
        safeHint,
      };
    }

    if (isTpm) {
      return {
        httpStatus: 429,
        rawStatus,
        errorCode: 'quota',
        cause: 'tpm',
        retryable: true,
        retryAfterSeconds: Math.min(60, Math.max(2, parsedRetrySec ?? 18)),
        safeHint,
      };
    }

    if (isConcurrency) {
      return {
        httpStatus: 429,
        rawStatus,
        errorCode: 'quota',
        cause: 'concurrency',
        retryable: true,
        retryAfterSeconds: Math.min(45, Math.max(2, parsedRetrySec ?? 10)),
        safeHint,
      };
    }

    // Standard RPM burst ("Please retry in Xs" belongs HERE unless RPD metrics are present!)
    return {
      httpStatus: 429,
      rawStatus,
      errorCode: 'quota',
      cause: 'rpm',
      retryable: true,
      retryAfterSeconds: Math.min(60, Math.max(2, parsedRetrySec ?? 12)),
      safeHint,
    };
  }

  // 5. Validation
  if (rawStatus === 400 || lower.includes('invalid_argument')) {
    return {
      httpStatus: 400,
      rawStatus,
      errorCode: 'validation',
      cause: 'validation',
      retryable: false,
      safeHint,
    };
  }

  // 6. Not found (preserve 404)
  if (rawStatus === 404 || lower.includes('not_found') || lower.includes('model_not_found')) {
    return {
      httpStatus: 404,
      rawStatus: rawStatus ?? 404,
      errorCode: 'server',
      cause: 'not_found',
      retryable: false,
      safeHint,
    };
  }

  // 7. Timeouts (preserve 408 / 504)
  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('abort') ||
    rawStatus === 408 ||
    rawStatus === 504
  ) {
    return {
      httpStatus: rawStatus === 408 ? 408 : 504,
      rawStatus,
      errorCode: 'timeout',
      cause: 'timeout',
      retryable: true,
      retryAfterSeconds: 6,
      safeHint,
    };
  }

  // 8. Transient network / 5xx upstream failures (preserve exact 500 vs 502 vs 503)
  if (
    rawStatus === 500 ||
    rawStatus === 502 ||
    rawStatus === 503 ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('eai_again') ||
    lower.includes('socket hang up') ||
    lower.includes('fetch failed') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('service unavailable') ||
    lower.includes('high demand')
  ) {
    const resolved5xx = rawStatus === 500 || rawStatus === 502 || rawStatus === 503 ? rawStatus : 503;
    return {
      httpStatus: resolved5xx,
      rawStatus: rawStatus ?? resolved5xx,
      errorCode: 'server',
      cause: resolved5xx === 500 ? 'server' : resolved5xx === 502 ? 'network' : 'concurrency',
      retryable: true,
      retryAfterSeconds: parsedRetrySec,
      safeHint,
    };
  }

  return {
    httpStatus: rawStatus && rawStatus >= 400 ? rawStatus : 500,
    rawStatus,
    errorCode: 'server',
    cause: 'unknown',
    retryable: false,
    safeHint,
  };
}

export function formatGeminiErrorMessage(
  classified: ClassifiedGeminiError,
  preferredLanguage = 'pt'
): {
  status: number;
  message: string;
  errorCode: ClassifiedGeminiError['errorCode'];
  quotaCause: QuotaFailureCause;
  retryAfterSeconds?: number;
} {
  const lang = preferredLanguage.toLowerCase().slice(0, 2);
  const waitSec = classified.retryAfterSeconds ?? 15;

  if (classified.cause === 'user_limit') {
    const message =
      lang === 'en'
        ? `You've sent many requests quickly (personal fair-use limit). Please wait ~${waitSec}s before sending the next one.`
        : lang === 'es'
          ? `Enviaste muchas solicitudes seguidas (límite justo por usuario). Espera ~${waitSec}s antes de continuar.`
          : lang === 'fr'
            ? `Vous avez envoyé trop de requêtes rapidement (limite équitable par utilisateur). Attendez ~${waitSec}s.`
            : `Enviaste vários pedidos seguidos (limite justo por utilizador). Aguarda ~${waitSec}s para continuar.`;
    return {
      status: 429,
      errorCode: 'quota',
      quotaCause: 'user_limit',
      retryAfterSeconds: waitSec,
      message,
    };
  }

  if (classified.cause === 'billing') {
    const message =
      lang === 'en'
        ? 'The AI API quota/billing tier on the server needs attention (billing limit reached). Please contact the administrator or check Settings > Secrets.'
        : 'A quota/faturação da API de IA no servidor atingiu o limite do plano atual. Contacta o administrador ou verifica Settings > Secrets.';
    return {
      status: 402,
      errorCode: 'billing',
      quotaCause: 'billing',
      retryAfterSeconds: waitSec,
      message,
    };
  }

  if (classified.cause === 'rpd') {
    const waitLabel =
      waitSec >= 3600
        ? `${Math.floor(waitSec / 3600)}h ${Math.floor((waitSec % 3600) / 60)}m`
        : waitSec >= 120
          ? `${Math.ceil(waitSec / 60)} min`
          : `~${waitSec}s`;
    const message =
      lang === 'en'
        ? `The shared daily AI API quota has been reached (HTTP 429 RPD; reset in ${waitLabel}). Please wait for the reset or configure a higher-tier GEMINI_API_KEY in Settings > Secrets.`
        : lang === 'es'
          ? `Se alcanzó la cuota diaria compartida de la API de IA (HTTP 429 RPD; reinicio en ${waitLabel}). Espera al reinicio o configura una clave con mayor cuota en Settings > Secrets.`
          : lang === 'fr'
            ? `Le quota journalier partagé de l'API IA est atteint (HTTP 429 RPD; réinitialisation dans ${waitLabel}).`
            : `A quota diária partilhada da API de IA foi atingida (HTTP 429 RPD; reinício em ${waitLabel}). Aguarda pela reposição diária ou configura uma chave GEMINI_API_KEY com plano superior em Settings > Secrets.`;
    return {
      status: 429,
      errorCode: 'quota',
      quotaCause: 'rpd',
      retryAfterSeconds: waitSec,
      message,
    };
  }

  if (classified.cause === 'tpm') {
    const message =
      lang === 'en'
        ? `High token volume across active users triggered a short pause (HTTP 429 TPM). Retry in ~${waitSec}s.`
        : `O volume elevado de texto/tokens em simultâneo atingiu o limite por minuto (HTTP 429 TPM). Tenta novamente em ~${waitSec}s.`;
    return {
      status: 429,
      errorCode: 'quota',
      quotaCause: 'tpm',
      retryAfterSeconds: waitSec,
      message,
    };
  }

  if (classified.errorCode === 'quota' && (classified.cause === 'rpm' || classified.cause === 'concurrency')) {
    const message =
      lang === 'en'
        ? `Many users are using LUC AI right now (HTTP 429 rate limit). Please retry in ~${waitSec}s.`
        : lang === 'es'
          ? `Muchos usuarios están usando LUC AI ahora (límite temporal HTTP 429). Intenta de nuevo en ~${waitSec}s.`
          : lang === 'fr'
            ? `De nombreux utilisateurs utilisent LUC AI en ce moment (HTTP 429). Réessayez dans ~${waitSec}s.`
            : `Muitos utilizadores estão a usar o LUC AI ao mesmo tempo (HTTP 429). Tenta novamente dentro de ~${waitSec}s.`;
    return {
      status: 429,
      errorCode: 'quota',
      quotaCause: classified.cause,
      retryAfterSeconds: waitSec,
      message,
    };
  }

  if (classified.errorCode === 'auth') {
    const codeLabel = `HTTP ${classified.httpStatus}`;
    return {
      status: classified.httpStatus,
      errorCode: 'auth',
      quotaCause: 'auth',
      message:
        lang === 'en'
          ? `AI service authentication or permissions error (${codeLabel}). Check GEMINI_API_KEY in Settings > Secrets.`
          : `Erro de autenticação ou permissões da chave do serviço de IA (${codeLabel}). Verifica GEMINI_API_KEY em Settings > Secrets.`,
    };
  }

  if (classified.errorCode === 'validation') {
    return {
      status: 400,
      errorCode: 'validation',
      quotaCause: 'validation',
      message:
        lang === 'en'
          ? `Invalid request payload (HTTP 400): ${classified.safeHint}`
          : `Pedido inválido enviado ao modelo (HTTP 400): ${classified.safeHint}`,
    };
  }

  if (classified.errorCode === 'timeout') {
    return {
      status: classified.httpStatus,
      errorCode: 'timeout',
      quotaCause: 'timeout',
      retryAfterSeconds: waitSec,
      message:
        lang === 'en'
          ? `The AI model timed out (HTTP ${classified.httpStatus}) before completing the response. Please try again.`
          : `O modelo de IA excedeu o tempo limite (HTTP ${classified.httpStatus}) antes de concluir a resposta. Tenta novamente.`,
    };
  }

  if (classified.cause === 'not_found') {
    return {
      status: 404,
      errorCode: 'server',
      quotaCause: 'not_found',
      message:
        lang === 'en'
          ? 'The selected AI model endpoint returned HTTP 404 (unavailable). Try again shortly.'
          : 'O modelo de IA solicitado devolveu HTTP 404 (indisponível). Tenta novamente em instantes.',
    };
  }

  if (classified.httpStatus === 500 || classified.httpStatus === 502 || classified.httpStatus === 503) {
    const codeLabel = `HTTP ${classified.httpStatus}`;
    return {
      status: classified.httpStatus,
      errorCode: 'server',
      quotaCause: classified.cause,
      retryAfterSeconds: waitSec,
      message:
        lang === 'en'
          ? `Temporary AI service interruption (${codeLabel}). Please retry shortly.`
          : `Interrupção temporária no serviço de IA (${codeLabel}). Podes tentar novamente dentro de ~${waitSec}s.`,
    };
  }

  return {
    status: classified.httpStatus,
    errorCode: 'server',
    quotaCause: classified.cause,
    message:
      lang === 'en'
        ? `Could not complete request${classified.safeHint ? ` (${classified.safeHint})` : ''}. Please try again.`
        : `Não foi possível concluir o pedido${classified.safeHint ? ` (${classified.safeHint})` : ''}. Podes tentar novamente.`,
  };
}

function sleepAbortableLocal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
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

interface QueuedTask {
  id: number;
  uid: string;
  priority: number; // higher runs sooner within round-robin
  enqueuedAt: number;
  signal?: AbortSignal;
  onQueuePosition?: (ahead: number) => void;
  resolve: (release: () => void) => void;
  reject: (err: Error) => void;
}

interface ModelCooldownState {
  blockedUntil: number;
  cause: QuotaFailureCause;
}

export class GeminiRateController {
  private readonly config: GeminiControllerConfig;
  private readonly startedAt = Date.now();
  private readonly userWindows = new Map<
    string,
    { timestamps: number[]; dailyTimestamps: number[] }
  >();
  private readonly modelCooldowns = new Map<string, ModelCooldownState>();

  // Fair round-robin queue state
  private activeCount = 0;
  private lastDispatchAt = 0;
  private adaptiveSpacingMs: number;
  private adaptiveSpacingUntil = 0;
  private nextTaskId = 1;
  private userOrder: string[] = [];
  private rrCursor = 0;
  private readonly userQueues = new Map<string, QueuedTask[]>();
  private dispatchTimer: ReturnType<typeof setTimeout> | null = null;
  private dispatching = false;

  // Monitoring & diagnostics
  private totalRequests = 0;
  private totalSucceeded = 0;
  private totalRetriedAndSucceeded = 0;
  private totalCacheHits = 0;
  private totalCoalescedHits = 0;
  private totalDedupedRequests = 0;
  private totalUserLimitRejections = 0;
  private totalUpstream429 = 0;
  private upstream429ByCause = {
    rpm: 0,
    tpm: 0,
    rpd: 0,
    billing: 0,
    concurrency: 0,
    unknown: 0,
  };
  private totalOtherErrors = 0;
  private totalPromptCharsSaved = 0;
  private readonly recentErrors: SanitizedErrorLogEntry[] = [];

  constructor(overrides?: Partial<GeminiControllerConfig>) {
    this.config = {
      maxConcurrent:
        overrides?.maxConcurrent ?? parseEnvPositiveInt('LUC_GEMINI_MAX_CONCURRENT', 12, 1, 32),
      baseMinSpacingMs:
        overrides?.baseMinSpacingMs ?? parseEnvPositiveInt('LUC_GEMINI_MIN_SPACING_MS', 15, 0, 2000),
      queueWaitTimeoutMs:
        overrides?.queueWaitTimeoutMs ??
        parseEnvPositiveInt('LUC_GEMINI_QUEUE_TIMEOUT_MS', 22_000, 1000, 120_000),
      perUserLimits: overrides?.perUserLimits ?? {
        chat: {
          maxPerMinute: parseEnvPositiveInt('LUC_USER_CHAT_RPM', 20, 1, 200),
          burstPer10Sec: parseEnvPositiveInt('LUC_USER_CHAT_BURST', 6, 1, 50),
          maxPerDay: parseEnvPositiveInt('LUC_USER_CHAT_RPD', 400, 10, 5000),
        },
        media_light: {
          maxPerMinute: parseEnvPositiveInt('LUC_USER_LIGHT_RPM', 12, 1, 100),
          burstPer10Sec: parseEnvPositiveInt('LUC_USER_LIGHT_BURST', 4, 1, 30),
          maxPerDay: parseEnvPositiveInt('LUC_USER_LIGHT_RPD', 160, 5, 2000),
        },
        audio: {
          maxPerMinute: parseEnvPositiveInt('LUC_USER_AUDIO_RPM', 24, 1, 120),
          burstPer10Sec: parseEnvPositiveInt('LUC_USER_AUDIO_BURST', 6, 1, 40),
          maxPerDay: parseEnvPositiveInt('LUC_USER_AUDIO_RPD', 320, 10, 3000),
        },
        enhance: {
          maxPerMinute: parseEnvPositiveInt('LUC_USER_ENHANCE_RPM', 15, 1, 100),
          burstPer10Sec: parseEnvPositiveInt('LUC_USER_ENHANCE_BURST', 4, 1, 20),
          maxPerDay: parseEnvPositiveInt('LUC_USER_ENHANCE_RPD', 180, 5, 2000),
        },
      },
    };
    this.adaptiveSpacingMs = this.config.baseMinSpacingMs;
  }

  public checkAndConsumeUserRateLimit(
    uid: string,
    category: RateLimitCategory,
    now = Date.now()
  ): UserFairLimitResult {
    const key = `${uid}::${category}`;
    const limits = this.config.perUserLimits[category];

    if (this.userWindows.size > 4000) {
      const oneDayAgo = now - 24 * 60 * 60 * 1000;
      for (const [k, v] of this.userWindows.entries()) {
        if (
          (v.dailyTimestamps.length === 0 ||
            v.dailyTimestamps[v.dailyTimestamps.length - 1] < oneDayAgo) &&
          (v.timestamps.length === 0 || v.timestamps[v.timestamps.length - 1] < oneDayAgo)
        ) {
          this.userWindows.delete(k);
        }
      }
    }

    let bucket = this.userWindows.get(key);
    if (!bucket) {
      bucket = { timestamps: [], dailyTimestamps: [] };
      this.userWindows.set(key, bucket);
    }

    const oneMinuteAgo = now - 60_000;
    const tenSecAgo = now - 10_000;
    const oneDayAgo = now - 24 * 60 * 60 * 1000;

    bucket.timestamps = bucket.timestamps.filter((t) => t > oneMinuteAgo);
    bucket.dailyTimestamps = bucket.dailyTimestamps.filter((t) => t > oneDayAgo);

    const recent10sCount = bucket.timestamps.filter((t) => t > tenSecAgo).length;
    if (recent10sCount >= limits.burstPer10Sec) {
      const oldestBurst = bucket.timestamps.find((t) => t > tenSecAgo) ?? now;
      const retryAfterSeconds = Math.max(2, Math.ceil((oldestBurst + 10_000 - now) / 1000));
      this.totalUserLimitRejections += 1;
      return {
        allowed: false,
        category,
        limitType: 'burst',
        retryAfterSeconds,
        minuteUsed: bucket.timestamps.length,
        minuteLimit: limits.maxPerMinute,
        dailyUsed: bucket.dailyTimestamps.length,
        dailyLimit: limits.maxPerDay,
      };
    }

    if (bucket.timestamps.length >= limits.maxPerMinute) {
      const oldestMinute = bucket.timestamps[0] ?? now;
      const retryAfterSeconds = Math.max(3, Math.ceil((oldestMinute + 60_000 - now) / 1000));
      this.totalUserLimitRejections += 1;
      return {
        allowed: false,
        category,
        limitType: 'minute',
        retryAfterSeconds,
        minuteUsed: bucket.timestamps.length,
        minuteLimit: limits.maxPerMinute,
        dailyUsed: bucket.dailyTimestamps.length,
        dailyLimit: limits.maxPerDay,
      };
    }

    if (bucket.dailyTimestamps.length >= limits.maxPerDay) {
      const oldestDaily = bucket.dailyTimestamps[0] ?? now;
      const retryAfterSeconds = Math.min(
        3600,
        Math.max(60, Math.ceil((oldestDaily + 24 * 60 * 60 * 1000 - now) / 1000))
      );
      this.totalUserLimitRejections += 1;
      return {
        allowed: false,
        category,
        limitType: 'daily',
        retryAfterSeconds,
        minuteUsed: bucket.timestamps.length,
        minuteLimit: limits.maxPerMinute,
        dailyUsed: bucket.dailyTimestamps.length,
        dailyLimit: limits.maxPerDay,
      };
    }

    bucket.timestamps.push(now);
    bucket.dailyTimestamps.push(now);

    return {
      allowed: true,
      category,
      retryAfterSeconds: 0,
      minuteUsed: bucket.timestamps.length,
      minuteLimit: limits.maxPerMinute,
      dailyUsed: bucket.dailyTimestamps.length,
      dailyLimit: limits.maxPerDay,
    };
  }

  public getUserAllowanceSnapshot(uid: string, now = Date.now()) {
    const out: Record<
      RateLimitCategory,
      {
        minuteUsed: number;
        minuteLimit: number;
        minuteRemaining: number;
        dailyUsed: number;
        dailyLimit: number;
        dailyRemaining: number;
      }
    > = {} as never;

    const categories: RateLimitCategory[] = ['chat', 'media_light', 'audio', 'enhance'];
    const oneMinuteAgo = now - 60_000;
    const oneDayAgo = now - 24 * 60 * 60 * 1000;

    for (const cat of categories) {
      const limits = this.config.perUserLimits[cat];
      const bucket = this.userWindows.get(`${uid}::${cat}`);
      const minuteUsed = bucket ? bucket.timestamps.filter((t) => t > oneMinuteAgo).length : 0;
      const dailyUsed = bucket ? bucket.dailyTimestamps.filter((t) => t > oneDayAgo).length : 0;
      out[cat] = {
        minuteUsed,
        minuteLimit: limits.maxPerMinute,
        minuteRemaining: Math.max(0, limits.maxPerMinute - minuteUsed),
        dailyUsed,
        dailyLimit: limits.maxPerDay,
        dailyRemaining: Math.max(0, limits.maxPerDay - dailyUsed),
      };
    }
    return out;
  }

  public markModelQuotaEvent(
    model: string,
    classified: ClassifiedGeminiError,
    now = Date.now()
  ): void {
    if (classified.errorCode !== 'quota' && classified.errorCode !== 'billing') {
      return;
    }

    // Track upstream 429 statistics
    this.totalUpstream429 += 1;
    if (classified.cause === 'rpm') this.upstream429ByCause.rpm += 1;
    else if (classified.cause === 'tpm') this.upstream429ByCause.tpm += 1;
    else if (classified.cause === 'rpd') this.upstream429ByCause.rpd += 1;
    else if (classified.cause === 'billing') this.upstream429ByCause.billing += 1;
    else if (classified.cause === 'concurrency') this.upstream429ByCause.concurrency += 1;
    else this.upstream429ByCause.unknown += 1;

    // Gentle adaptive global spacing for 30s when upstream signals pressure
    if (classified.cause === 'rpm' || classified.cause === 'tpm' || classified.cause === 'concurrency') {
      this.adaptiveSpacingMs = Math.min(900, Math.max(220, this.adaptiveSpacingMs * 2));
      this.adaptiveSpacingUntil = now + 30_000;
    }

    let blockMs: number;
    if (classified.cause === 'rpd' || classified.cause === 'billing') {
      blockMs = Math.min(30 * 60 * 1000, Math.max(300_000, (classified.retryAfterSeconds ?? 300) * 1000));
    } else {
      // Transient RPM / TPM / concurrency: strictly bounded 10s - 60s, NEVER 30 minutes!
      blockMs = Math.min(60_000, Math.max(10_000, (classified.retryAfterSeconds ?? 15) * 1000));
    }

    const existing = this.modelCooldowns.get(model);
    const nextUntil = Math.max(existing?.blockedUntil ?? 0, now + blockMs);
    this.modelCooldowns.set(model, {
      blockedUntil: nextUntil,
      cause: classified.cause,
    });
  }

  public markModelFailureEvent(
    model: string,
    classified: ClassifiedGeminiError,
    now = Date.now()
  ): void {
    if (classified.errorCode === 'quota' || classified.errorCode === 'billing') {
      this.markModelQuotaEvent(model, classified, now);
      return;
    }

    if (classified.cause === 'not_found' || classified.httpStatus === 404) {
      const existing = this.modelCooldowns.get(model);
      const nextUntil = Math.max(existing?.blockedUntil ?? 0, now + 5 * 60_000);
      this.modelCooldowns.set(model, {
        blockedUntil: nextUntil,
        cause: 'not_found',
      });
      return;
    }

    if (
      classified.httpStatus === 500 ||
      classified.httpStatus === 502 ||
      classified.httpStatus === 503 ||
      classified.httpStatus === 504 ||
      classified.httpStatus === 408 ||
      classified.cause === 'network' ||
      classified.cause === 'timeout' ||
      classified.cause === 'server'
    ) {
      // Gentle 15s cooldown after retries are exhausted so subsequent turns prefer healthy fallback first
      const blockMs = Math.min(30_000, Math.max(10_000, (classified.retryAfterSeconds ?? 15) * 1000));
      const existing = this.modelCooldowns.get(model);
      const nextUntil = Math.max(existing?.blockedUntil ?? 0, now + blockMs);
      this.modelCooldowns.set(model, {
        blockedUntil: nextUntil,
        cause: classified.cause,
      });
    }
  }

  public clearModelCooldown(model: string): void {
    this.modelCooldowns.delete(model);
  }

  public selectCandidateModels(
    orderedCandidates: Array<{ model: string; thinkingLevel: ThinkingLevel }>,
    now = Date.now()
  ): Array<{ model: string; thinkingLevel: ThinkingLevel }> {
    const available: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [];
    const cooling: Array<{
      candidate: { model: string; thinkingLevel: ThinkingLevel };
      blockedUntil: number;
    }> = [];

    for (const candidate of orderedCandidates) {
      const state = this.modelCooldowns.get(candidate.model);
      if (!state || state.blockedUntil <= now) {
        this.modelCooldowns.delete(candidate.model);
        available.push(candidate);
      } else {
        cooling.push({ candidate, blockedUntil: state.blockedUntil });
      }
    }

    if (available.length > 0) {
      return available;
    }

    // Never return an empty list: pick earliest-expiring cooldown so single probe can recover immediately when window resets
    cooling.sort((a, b) => a.blockedUntil - b.blockedUntil);
    return cooling.map((c) => c.candidate);
  }

  private getCurrentSpacingMs(now = Date.now()): number {
    if (now > this.adaptiveSpacingUntil) {
      this.adaptiveSpacingMs = this.config.baseMinSpacingMs;
    }
    return this.adaptiveSpacingMs;
  }

  private getTotalQueuedCount(): number {
    let total = 0;
    for (const q of this.userQueues.values()) {
      total += q.length;
    }
    return total;
  }

  public async acquireSlot(params: {
    uid: string;
    priority?: number;
    signal?: AbortSignal;
    waitTimeoutMs?: number;
    onQueued?: (position: number) => void;
  }): Promise<() => void> {
    const {
      uid,
      priority = 1,
      signal,
      waitTimeoutMs = this.config.queueWaitTimeoutMs,
      onQueued,
    } = params;

    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const now = Date.now();
    const spacing = this.getCurrentSpacingMs(now);
    const canRunImmediately =
      this.activeCount < this.config.maxConcurrent &&
      this.getTotalQueuedCount() === 0 &&
      now - this.lastDispatchAt >= spacing;

    if (canRunImmediately) {
      this.activeCount += 1;
      this.lastDispatchAt = now;
      return this.createReleaseFn();
    }

    const queueDepthBefore = this.getTotalQueuedCount();
    if (queueDepthBefore > 0 && onQueued) {
      onQueued(queueDepthBefore);
    }

    return new Promise<() => void>((resolve, reject) => {
      const taskId = this.nextTaskId++;
      let settled = false;

      const removeFromQueue = () => {
        const list = this.userQueues.get(uid);
        if (!list) return;
        const idx = list.findIndex((t) => t.id === taskId);
        if (idx >= 0) {
          list.splice(idx, 1);
        }
        if (list.length === 0) {
          this.userQueues.delete(uid);
          this.userOrder = this.userOrder.filter((u) => u !== uid);
        }
      };

      const timeoutTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        removeFromQueue();
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
        const err = new Error('Too many concurrent requests queued (429)');
        (err as Error & { status?: number; retryAfterSeconds?: number }).status = 429;
        (err as Error & { retryAfterSeconds?: number }).retryAfterSeconds = 12;
        reject(err);
      }, waitTimeoutMs);

      const onAbort = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutTimer);
        removeFromQueue();
        reject(new DOMException('Aborted', 'AbortError'));
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      const task: QueuedTask = {
        id: taskId,
        uid,
        priority,
        enqueuedAt: Date.now(),
        signal,
        resolve: (release) => {
          if (settled) {
            release();
            return;
          }
          settled = true;
          clearTimeout(timeoutTimer);
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(release);
        },
        reject: (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutTimer);
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      };

      let list = this.userQueues.get(uid);
      if (!list) {
        list = [];
        this.userQueues.set(uid, list);
        this.userOrder.push(uid);
      }
      list.push(task);
      list.sort((a, b) => b.priority - a.priority || a.enqueuedAt - b.enqueuedAt);

      this.scheduleDispatch();
    });
  }

  private createReleaseFn(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.scheduleDispatch();
    };
  }

  private popNextFairTask(): QueuedTask | null {
    while (this.userOrder.length > 0) {
      if (this.rrCursor >= this.userOrder.length) {
        this.rrCursor = 0;
      }
      const uid = this.userOrder[this.rrCursor];
      const list = this.userQueues.get(uid);
      if (!list || list.length === 0) {
        this.userQueues.delete(uid);
        this.userOrder.splice(this.rrCursor, 1);
        continue;
      }
      const task = list.shift()!;
      if (list.length === 0) {
        this.userQueues.delete(uid);
        this.userOrder.splice(this.rrCursor, 1);
      } else {
        this.rrCursor = (this.rrCursor + 1) % this.userOrder.length;
      }
      if (task.signal?.aborted) {
        continue;
      }
      return task;
    }
    return null;
  }

  private scheduleDispatch(): void {
    if (this.dispatching) return;
    if (this.dispatchTimer !== null) return;
    if (this.getTotalQueuedCount() === 0) return;

    const now = Date.now();
    const spacing = this.getCurrentSpacingMs(now);
    const waitMs = Math.max(0, this.lastDispatchAt + spacing - now);

    this.dispatchTimer = setTimeout(() => {
      this.dispatchTimer = null;
      this.pumpQueue();
    }, waitMs);
  }

  private pumpQueue(): void {
    if (this.dispatching) return;
    this.dispatching = true;
    try {
      while (this.activeCount < this.config.maxConcurrent && this.getTotalQueuedCount() > 0) {
        const now = Date.now();
        const spacing = this.getCurrentSpacingMs(now);
        const waitMs = this.lastDispatchAt + spacing - now;
        if (waitMs > 0) {
          this.dispatchTimer = setTimeout(() => {
            this.dispatchTimer = null;
            this.pumpQueue();
          }, waitMs);
          break;
        }
        const task = this.popNextFairTask();
        if (!task) break;
        this.activeCount += 1;
        this.lastDispatchAt = now;
        task.resolve(this.createReleaseFn());
      }
    } finally {
      this.dispatching = false;
    }
  }

  /**
   * Executes an upstream Gemini operation through:
   * - Fair global concurrency queue
   * - Exponential backoff with jitter & Retry-After respect
   */
  public async runWithQueueAndBackoff<T>(params: {
    uid: string;
    endpoint: string;
    model?: string;
    priority?: number;
    maxRetries?: number;
    baseDelayMs?: number;
    maxRetryWaitMs?: number;
    skipRetryWaitOverMs?: number;
    deadlineAtMs?: number;
    signal?: AbortSignal;
    onRetry?: (info: { attempt: number; waitMs: number; cause: QuotaFailureCause }) => void;
    operation: (attempt: number) => Promise<T>;
  }): Promise<{ value: T; attempts: number }> {
    const {
      uid,
      endpoint,
      model,
      priority = 1,
      maxRetries = 2,
      baseDelayMs = 700,
      maxRetryWaitMs = 9000,
      skipRetryWaitOverMs,
      deadlineAtMs,
      signal,
      onRetry,
      operation,
    } = params;

    this.totalRequests += 1;
    let attempt = 0;

    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const release = await this.acquireSlot({ uid, priority, signal });
      let slotReleased = false;
      const releaseOnce = () => {
        if (!slotReleased) {
          slotReleased = true;
          release();
        }
      };

      try {
        const value = await operation(attempt);
        releaseOnce();
        if (model) {
          this.clearModelCooldown(model);
        }
        this.totalSucceeded += 1;
        if (attempt > 0) {
          this.totalRetriedAndSucceeded += 1;
        }
        return { value, attempts: attempt + 1 };
      } catch (err) {
        releaseOnce();
        if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          throw err;
        }

        const classified = classifyGeminiError(err);
        const remainingBudgetMs = deadlineAtMs ? deadlineAtMs - Date.now() : 60_000;
        const canRetry =
          attempt < maxRetries &&
          classified.retryable &&
          remainingBudgetMs > 3000;

        if (
          model &&
          (classified.errorCode === 'quota' ||
            classified.errorCode === 'billing' ||
            classified.cause === 'not_found' ||
            !canRetry)
        ) {
          this.markModelFailureEvent(model, classified);
        }

        if (!canRetry) {
          this.recordError({
            endpoint,
            category: classified.errorCode,
            model,
            cause: classified.cause,
            httpStatus: classified.httpStatus,
            retryAfterSeconds: classified.retryAfterSeconds,
            retriedCount: attempt,
            hint: classified.safeHint,
          });
          throw err;
        }

        const expBackoffMs = baseDelayMs * Math.pow(2, attempt);
        const jitterMs = Math.round(Math.random() * 400);
        const retryAfterMs = classified.retryAfterSeconds
          ? classified.retryAfterSeconds * 1000
          : 0;
        const rawWaitMs = Math.max(expBackoffMs + jitterMs, retryAfterMs);
        const boundedWaitMs = Math.min(maxRetryWaitMs, rawWaitMs, Math.max(500, remainingBudgetMs - 2500));
        const tooLongForFastFailover =
          skipRetryWaitOverMs !== undefined && retryAfterMs > skipRetryWaitOverMs;

        if (
          boundedWaitMs <= 0 ||
          tooLongForFastFailover ||
          (retryAfterMs > 0 && retryAfterMs > maxRetryWaitMs + 3000)
        ) {
          // Retry-After is too long for inline HTTP wait — let caller failover or inform user immediately
          this.recordError({
            endpoint,
            category: classified.errorCode,
            model,
            cause: classified.cause,
            httpStatus: classified.httpStatus,
            retryAfterSeconds: classified.retryAfterSeconds,
            retriedCount: attempt,
            hint: classified.safeHint,
          });
          throw err;
        }

        if (onRetry) {
          onRetry({ attempt: attempt + 1, waitMs: boundedWaitMs, cause: classified.cause });
        }

        await sleepAbortableLocal(boundedWaitMs, signal);
        attempt += 1;
      } finally {
        releaseOnce();
      }
    }
  }

  public recordCacheHit(): void {
    this.totalCacheHits += 1;
  }

  public recordCoalescedHit(): void {
    this.totalCoalescedHits += 1;
  }

  public recordDedupeHit(): void {
    this.totalDedupedRequests += 1;
  }

  public recordPromptOptimizationSaved(savedChars: number): void {
    if (savedChars > 0) {
      this.totalPromptCharsSaved += savedChars;
    }
  }

  public recordError(entry: Omit<SanitizedErrorLogEntry, 'timestamp'>): void {
    if (entry.httpStatus !== 429 && entry.cause !== 'billing') {
      this.totalOtherErrors += 1;
    }
    this.recentErrors.push({
      ...entry,
      timestamp: Date.now(),
      hint: sanitizeDiagnosticHint(entry.hint),
    });
    if (this.recentErrors.length > 50) {
      this.recentErrors.shift();
    }
    console.warn(
      `[LUC AI Monitor] endpoint=${entry.endpoint} cause=${entry.cause} status=${entry.httpStatus} retries=${entry.retriedCount}${entry.model ? ` model=${entry.model}` : ''}${entry.retryAfterSeconds ? ` retryAfter=${entry.retryAfterSeconds}s` : ''}`
    );
  }

  public getUsageSnapshot(now = Date.now()): GeminiUsageSnapshot {
    const queuedTasks = this.getTotalQueuedCount();
    const activeUsersInQueue = this.userQueues.size;
    const loadLevel: GeminiUsageSnapshot['loadLevel'] =
      queuedTasks >= 8 || this.adaptiveSpacingMs >= 400
        ? 'congested'
        : queuedTasks >= 2 || this.activeCount >= Math.max(2, this.config.maxConcurrent - 1)
          ? 'elevated'
          : 'normal';

    const modelCooldowns: GeminiUsageSnapshot['modelCooldowns'] = {};
    for (const [model, state] of this.modelCooldowns.entries()) {
      if (state.blockedUntil > now) {
        modelCooldowns[model] = {
          blockedForSec: Math.ceil((state.blockedUntil - now) / 1000),
          cause: state.cause,
        };
      }
    }

    return {
      uptimeSec: Math.round((now - this.startedAt) / 1000),
      loadLevel,
      activeUpstreamCalls: this.activeCount,
      maxConcurrentCalls: this.config.maxConcurrent,
      queuedTasks,
      activeUsersInQueue,
      adaptiveSpacingMs: this.getCurrentSpacingMs(now),
      totals: {
        requests: this.totalRequests,
        succeeded: this.totalSucceeded,
        retriedAndSucceeded: this.totalRetriedAndSucceeded,
        cacheHits: this.totalCacheHits,
        coalescedHits: this.totalCoalescedHits,
        dedupedRequests: this.totalDedupedRequests,
        userLimitRejections: this.totalUserLimitRejections,
        upstream429Count: this.totalUpstream429,
        upstream429ByCause: { ...this.upstream429ByCause },
        errorsOther: this.totalOtherErrors,
        promptCharsSaved: this.totalPromptCharsSaved,
      },
      modelCooldowns,
      recentErrors: [...this.recentErrors].reverse().slice(0, 20),
    };
  }
}

export const geminiController = new GeminiRateController();
