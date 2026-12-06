import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  Film,
  Loader2,
  Maximize2,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  downloadGeneratedVideo,
  getAiVideoById,
  saveAiVideo,
  shareGeneratedVideo,
  subscribeAiVideoHistory,
} from '../lib/videoHistoryStore';
import {
  AI_VIDEO_FORMATS,
  VIDEO_JOB_STAGE_LABELS,
  type AiVideoAspectRatio,
  type AiVideoDuration,
  type AiVideoMessageMeta,
  type AiVideoResolution,
  type GeneratedAiVideoRecord,
  type VideoJobInfo,
  type VideoJobStatus,
} from '../types/luc';

interface GeneratedVideoCardProps {
  uid: string;
  meta?: AiVideoMessageMeta;
  record?: GeneratedAiVideoRecord;
  compact?: boolean;
  onRegenerate?: (meta: AiVideoMessageMeta) => void;
  onDelete?: (videoId: string) => void;
}

const ACTIVE_STATUSES = new Set<VideoJobStatus>([
  'waiting',
  'queued',
  'preparing',
  'generating',
  'processing',
  'saving',
]);

export function GeneratedVideoCard({
  uid,
  meta,
  record: directRecord,
  compact = false,
  onRegenerate,
  onDelete,
}: GeneratedVideoCardProps) {
  const targetVideoId = directRecord?.videoId ?? meta?.videoId ?? '';
  const [resolvedRecord, setResolvedRecord] = useState<GeneratedAiVideoRecord | null>(
    directRecord ?? null
  );
  const [loadingRecord, setLoadingRecord] = useState(!directRecord && Boolean(targetVideoId));
  const [remoteJob, setRemoteJob] = useState<VideoJobInfo | null>(null);
  const [remoteFetchError, setRemoteFetchError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [videoUrl, setVideoUrl] = useState<string>('');
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [shared, setShared] = useState(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const fetchContentFromServer = useCallback(
    async (
      videoId: string,
      jobMeta?: Partial<{
        prompt: string;
        aspectRatio: AiVideoAspectRatio;
        duration: AiVideoDuration;
        resolution: AiVideoResolution;
        modelUsed: string;
        hasReferenceImage: boolean;
        mimeType: string;
        conversationId: string | null;
        storagePath: string | null;
        downloadUrl: string | null;
        createdAt: number;
      }>
    ): Promise<GeneratedAiVideoRecord | null> => {
      const currentUser = auth.currentUser;
      if (!currentUser) return null;
      const token = await currentUser.getIdToken(false);
      const res = await fetch(`/api/ai-videos/${encodeURIComponent(videoId)}/content`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        return null;
      }
      const blob = await res.blob();
      if (!blob || blob.size === 0) return null;

      const rec: GeneratedAiVideoRecord = {
        videoId,
        userId: uid,
        conversationId: jobMeta?.conversationId ?? undefined,
        prompt: jobMeta?.prompt ?? meta?.prompt ?? 'Vídeo gerado com IA',
        aspectRatio: jobMeta?.aspectRatio ?? meta?.aspectRatio ?? '16:9',
        duration: jobMeta?.duration ?? meta?.duration ?? '8s',
        resolution: jobMeta?.resolution ?? meta?.resolution ?? '720p',
        modelUsed: jobMeta?.modelUsed ?? meta?.modelUsed ?? 'gemini-omni-1.2-flash',
        hasReferenceImage: Boolean(jobMeta?.hasReferenceImage ?? meta?.hasReferenceImage),
        mimeType: blob.type || jobMeta?.mimeType || meta?.mimeType || 'video/mp4',
        sizeBytes: blob.size,
        storagePath: jobMeta?.storagePath ?? meta?.storagePath,
        downloadUrl: jobMeta?.downloadUrl ?? meta?.downloadUrl,
        videoBlob: blob,
        createdAt: jobMeta?.createdAt ?? meta?.createdAt ?? Date.now(),
      };
      await saveAiVideo(rec).catch(() => {});
      return rec;
    },
    [uid, meta]
  );

  const loadFromLocalOrServer = useCallback(async () => {
    if (!targetVideoId) {
      if (isMountedRef.current) setLoadingRecord(false);
      return;
    }

    const local = await getAiVideoById(uid, targetVideoId);
    if (local?.videoBlob) {
      if (isMountedRef.current) {
        setResolvedRecord(local);
        setRemoteFetchError(null);
        setLoadingRecord(false);
      }
      return;
    }

    // Attempt fetching persistent status & file from Cloud SQL / Cloud Storage backend
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        if (isMountedRef.current) setLoadingRecord(false);
        return;
      }
      const token = await currentUser.getIdToken(false);
      const statusRes = await fetch(`/api/ai-videos/${encodeURIComponent(targetVideoId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (statusRes.ok) {
        const job = (await statusRes.json()) as VideoJobInfo;
        if (isMountedRef.current) {
          setRemoteJob(job);
        }
        if (job.status === 'completed') {
          const downloadedRec = await fetchContentFromServer(targetVideoId, {
            prompt: job.prompt,
            aspectRatio: job.aspectRatio,
            duration: job.duration,
            resolution: job.resolution,
            modelUsed: job.modelUsed,
            hasReferenceImage: job.hasReferenceImage,
            mimeType: job.mimeType,
            conversationId: job.conversationId ?? null,
            storagePath: job.storagePath ?? null,
            downloadUrl: job.downloadUrl ?? null,
            createdAt: job.createdAt,
          });
          if (downloadedRec && isMountedRef.current) {
            setResolvedRecord(downloadedRec);
            setRemoteFetchError(null);
          } else if (isMountedRef.current) {
            setRemoteFetchError('Não foi possível transferir o ficheiro MP4 guardado.');
          }
        }
      } else if (statusRes.status !== 404) {
        const errPayload = (await statusRes.json().catch(() => ({}))) as { error?: string };
        if (isMountedRef.current && errPayload.error) {
          setRemoteFetchError(errPayload.error);
        }
      }
    } catch {
      if (isMountedRef.current) {
        setRemoteFetchError('Não foi possível verificar o vídeo no servidor.');
      }
    } finally {
      if (isMountedRef.current) {
        setLoadingRecord(false);
      }
    }
  }, [uid, targetVideoId, fetchContentFromServer]);

  useEffect(() => {
    if (directRecord?.videoBlob) {
      setResolvedRecord(directRecord);
      setLoadingRecord(false);
      return;
    }

    let cancelled = false;
    const run = async () => {
      if (!cancelled) await loadFromLocalOrServer();
    };
    void run();

    const unsub = subscribeAiVideoHistory((changedUid) => {
      if (changedUid === uid && !cancelled) {
        void loadFromLocalOrServer();
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [uid, targetVideoId, directRecord, loadFromLocalOrServer]);

  // Poll remote job while active
  useEffect(() => {
    if (!remoteJob || !ACTIVE_STATUSES.has(remoteJob.status) || !targetVideoId) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      if (!cancelled) {
        void loadFromLocalOrServer();
      }
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [remoteJob, targetVideoId, loadFromLocalOrServer]);

  useEffect(() => {
    if (!resolvedRecord?.videoBlob) {
      setVideoUrl('');
      return;
    }
    const objUrl = URL.createObjectURL(resolvedRecord.videoBlob);
    setVideoUrl(objUrl);
    return () => {
      URL.revokeObjectURL(objUrl);
    };
  }, [resolvedRecord]);

  useEffect(() => {
    if (!fullscreenOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFullscreenOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreenOpen]);

  const effectivePrompt =
    resolvedRecord?.prompt ?? remoteJob?.prompt ?? meta?.prompt ?? 'Vídeo gerado com IA';
  const effectiveAspect =
    resolvedRecord?.aspectRatio ?? remoteJob?.aspectRatio ?? meta?.aspectRatio ?? '16:9';
  const effectiveDuration =
    resolvedRecord?.duration ?? remoteJob?.duration ?? meta?.duration ?? '8s';
  const effectiveResolution =
    resolvedRecord?.resolution ?? remoteJob?.resolution ?? meta?.resolution ?? '720p';
  const effectiveHasRef = Boolean(
    resolvedRecord?.hasReferenceImage ?? remoteJob?.hasReferenceImage ?? meta?.hasReferenceImage
  );

  const formatLabel =
    AI_VIDEO_FORMATS.find((f) => f.id === effectiveAspect)?.shortLabel ?? effectiveAspect;

  const handleDownload = () => {
    if (!resolvedRecord?.videoBlob) return;
    downloadGeneratedVideo(resolvedRecord);
    setDownloaded(true);
    window.setTimeout(() => setDownloaded(false), 1800);
  };

  const handleShare = async () => {
    if (!resolvedRecord?.videoBlob) return;
    try {
      await shareGeneratedVideo(resolvedRecord);
      setShared(true);
      window.setTimeout(() => setShared(false), 1800);
    } catch {
      // User dismissed share sheet
    }
  };

  const handleRetryRemoteJob = async () => {
    if (!targetVideoId || retrying) return;
    setRetrying(true);
    setRemoteFetchError(null);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      const token = await currentUser.getIdToken(false);
      const res = await fetch(`/api/ai-videos/${encodeURIComponent(targetVideoId)}/retry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as VideoJobInfo & { error?: string };
      if (!res.ok) {
        setRemoteFetchError(data.error || 'Não foi possível retomar a geração.');
      } else {
        setRemoteJob(data);
      }
    } catch {
      setRemoteFetchError('Erro de rede ao tentar retomar a tarefa.');
    } finally {
      setRetrying(false);
    }
  };

  const handleCancelRemoteJob = async () => {
    if (!targetVideoId || cancelling) return;
    setCancelling(true);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      const token = await currentUser.getIdToken(false);
      const res = await fetch(`/api/ai-videos/${encodeURIComponent(targetVideoId)}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as VideoJobInfo & { error?: string };
      if (res.ok) {
        setRemoteJob(data);
      } else if (data.error) {
        setRemoteFetchError(data.error);
      }
    } catch {
      setRemoteFetchError('Erro ao cancelar a geração.');
    } finally {
      setCancelling(false);
    }
  };

  if (loadingRecord) {
    return (
      <div className="my-2 rounded-2xl border border-teal-500/25 bg-[#070B19] p-6 text-center space-y-2">
        <Film className="w-5 h-5 text-teal-400 animate-pulse mx-auto" />
        <p className="text-xs text-slate-300">A carregar vídeo gerado...</p>
      </div>
    );
  }

  if (remoteJob && ACTIVE_STATUSES.has(remoteJob.status)) {
    const label = remoteJob.stageLabel || VIDEO_JOB_STAGE_LABELS[remoteJob.status];
    return (
      <div className="my-2 rounded-2xl border border-teal-500/30 bg-[#070B19] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-teal-300">
            <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
            <span>{label}</span>
          </span>
          {remoteJob.canCancel && (
            <button
              type="button"
              disabled={cancelling}
              onClick={() => void handleCancelRemoteJob()}
              className="min-h-[30px] px-2.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/35 text-[11px] font-medium text-rose-200 disabled:opacity-50"
            >
              {cancelling ? 'A cancelar...' : 'Cancelar'}
            </button>
          )}
        </div>
        <p className="text-xs text-slate-300 italic line-clamp-2">&ldquo;{effectivePrompt}&rdquo;</p>
        <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
          {typeof remoteJob.progress === 'number' ? (
            <div
              className="h-full rounded-full bg-gradient-to-r from-teal-400 via-violet-500 to-purple-500 transition-all duration-500"
              style={{ width: `${Math.max(4, Math.min(100, remoteJob.progress))}%` }}
            />
          ) : (
            <div className="h-full w-1/3 rounded-full bg-gradient-to-r from-teal-400 via-violet-500 to-purple-500 animate-pulse" />
          )}
        </div>
      </div>
    );
  }

  if (!resolvedRecord || !videoUrl) {
    const failedMessage = remoteJob?.error || remoteFetchError;
    return (
      <div className="my-2 rounded-2xl border border-slate-200 dark:border-white/12 bg-slate-100/80 dark:bg-[#080E22] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-teal-700 dark:text-teal-300">
            <Film className="w-4 h-4 text-violet-500" />
            <span>
              Vídeo IA · {formatLabel} · {effectiveDuration} · {effectiveResolution}
            </span>
          </span>
          {onDelete && targetVideoId && (
            <button
              type="button"
              onClick={() => onDelete(targetVideoId)}
              aria-label="Remover vídeo do histórico"
              className="min-w-[30px] min-h-[30px] rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 flex items-center justify-center"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        {effectivePrompt && (
          <p className="text-xs text-slate-600 dark:text-slate-300 italic">
            &ldquo;{effectivePrompt}&rdquo;
          </p>
        )}
        {failedMessage ? (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-2.5 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            <span>{failedMessage}</span>
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            O ficheiro MP4 deste vídeo não está disponível neste momento.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {remoteJob?.canRetry && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetryRemoteJob()}
              className="min-h-[36px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
              <span>{retrying ? 'A retomar...' : 'Tentar novamente'}</span>
            </button>
          )}
          {meta && onRegenerate && (
            <button
              type="button"
              onClick={() => onRegenerate(meta)}
              className="min-h-[36px] px-3.5 rounded-xl bg-gradient-to-r from-violet-600 to-teal-500 hover:from-violet-500 hover:to-teal-400 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Gerar nova variação</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const sizeMb = (resolvedRecord.sizeBytes / (1024 * 1024)).toFixed(1);

  return (
    <>
      <div className="my-2 rounded-2xl overflow-hidden border border-teal-500/30 bg-[#070B19] shadow-lg shadow-black/25">
        <div className="px-3.5 sm:px-4 py-2.5 border-b border-white/10 bg-[#0B1126] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-teal-500/30 to-violet-600/30 border border-teal-400/35 flex items-center justify-center shrink-0">
              <Film className="w-3.5 h-3.5 text-teal-300" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                Vídeo IA · {formatLabel} · {effectiveDuration} · {effectiveResolution}
              </p>
              {!compact && (
                <p className="text-[11px] text-slate-400 truncate">
                  MP4 ({sizeMb} MB)
                  {effectiveHasRef ? ' · Animado a partir de imagem' : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setFullscreenOpen(true)}
              aria-label="Ver vídeo em ecrã inteiro"
              title="Ampliar vídeo"
              className="min-w-[32px] min-h-[32px] rounded-lg bg-white/5 hover:bg-white/12 text-slate-200 flex items-center justify-center transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            {onDelete && (
              <button
                type="button"
                onClick={() => onDelete(resolvedRecord.videoId)}
                aria-label="Remover vídeo do histórico"
                title="Remover do histórico"
                className="min-w-[32px] min-h-[32px] rounded-lg bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-200 flex items-center justify-center transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="px-3.5 sm:px-4 py-2 bg-[#090F22] border-b border-white/6">
          <p className="text-xs text-slate-300 leading-relaxed line-clamp-2">
            {effectivePrompt}
          </p>
        </div>

        <div className="p-3 sm:p-4 bg-[#050814] flex justify-center">
          <video
            src={videoUrl}
            controls
            playsInline
            preload="metadata"
            className={`rounded-xl border border-white/10 bg-black shadow-md ${
              effectiveAspect === '9:16'
                ? 'aspect-[9/16] w-full max-w-[360px] max-h-[540px]'
                : 'aspect-video w-full max-w-[780px]'
            }`}
          />
        </div>

        <div className="px-3 py-2 bg-[#0A1128] border-t border-white/8 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleDownload}
              className="min-h-[34px] px-3 rounded-lg hover:bg-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors"
            >
              {downloaded ? (
                <>
                  <Check className="w-3.5 h-3.5 text-teal-400" />
                  <span className="text-teal-300">Guardado (.mp4)</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 text-violet-300" />
                  <span>Guardar MP4</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleShare()}
              className="min-h-[34px] px-3 rounded-lg hover:bg-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors"
            >
              {shared ? (
                <>
                  <Check className="w-3.5 h-3.5 text-teal-400" />
                  <span className="text-teal-300">Partilhado</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5 text-teal-300" />
                  <span>Partilhar</span>
                </>
              )}
            </button>
          </div>

          {meta && onRegenerate && (
            <button
              type="button"
              onClick={() => onRegenerate(meta)}
              className="min-h-[34px] px-3 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-400/25 text-xs font-medium text-violet-200 inline-flex items-center gap-1.5 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5 text-teal-300" />
              <span>Nova variação</span>
            </button>
          )}
        </div>
      </div>

      {fullscreenOpen && (
        <div
          role="dialog"
          aria-modal="true"
          data-visual-lightbox="true"
          aria-label="Visualizador de vídeo gerado"
          className="fixed inset-0 z-50 bg-black/92 backdrop-blur-sm flex flex-col"
          onClick={() => setFullscreenOpen(false)}
        >
          <div
            className="shrink-0 px-4 sm:px-6 py-3 border-b border-white/10 bg-[#070B19]/95 flex items-center justify-between gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-white truncate">
                {effectivePrompt}
              </p>
              <p className="text-[11px] text-slate-400">
                {formatLabel} · {effectiveDuration} · {effectiveResolution}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleDownload}
                className="min-h-[38px] px-3 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">Guardar MP4</span>
              </button>
              <button
                type="button"
                onClick={() => void handleShare()}
                className="min-h-[38px] px-3 rounded-xl bg-teal-500/20 border border-teal-400/30 text-teal-200 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Share2 className="w-4 h-4" />
                <span className="hidden sm:inline">Partilhar</span>
              </button>
              <button
                type="button"
                onClick={() => setFullscreenOpen(false)}
                aria-label="Fechar visualizador"
                className="min-w-[38px] min-h-[38px] rounded-xl bg-white/5 hover:bg-white/12 text-slate-200 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 p-4 sm:p-8 flex items-center justify-center overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <video
              src={videoUrl}
              controls
              autoPlay
              playsInline
              className="max-w-full max-h-full rounded-xl border border-white/15 shadow-2xl bg-black"
            />
          </div>
        </div>
      )}
    </>
  );
}
