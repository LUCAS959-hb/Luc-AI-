import React, { useEffect, useState } from 'react';
import {
  Check,
  Download,
  Film,
  Maximize2,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import {
  downloadGeneratedVideo,
  getAiVideoById,
  shareGeneratedVideo,
  subscribeAiVideoHistory,
} from '../lib/videoHistoryStore';
import {
  AI_VIDEO_FORMATS,
  type AiVideoMessageMeta,
  type GeneratedAiVideoRecord,
} from '../types/luc';

interface GeneratedVideoCardProps {
  uid: string;
  meta?: AiVideoMessageMeta;
  record?: GeneratedAiVideoRecord;
  compact?: boolean;
  onRegenerate?: (meta: AiVideoMessageMeta) => void;
  onDelete?: (videoId: string) => void;
}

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
  const [videoUrl, setVideoUrl] = useState<string>('');
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [shared, setShared] = useState(false);

  useEffect(() => {
    if (directRecord) {
      setResolvedRecord(directRecord);
      setLoadingRecord(false);
      return;
    }
    if (!targetVideoId) {
      setLoadingRecord(false);
      return;
    }

    let cancelled = false;
    const load = async () => {
      const found = await getAiVideoById(uid, targetVideoId);
      if (!cancelled) {
        setResolvedRecord(found);
        setLoadingRecord(false);
      }
    };
    void load();

    const unsub = subscribeAiVideoHistory((changedUid) => {
      if (changedUid === uid) {
        void load();
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [uid, targetVideoId, directRecord]);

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

  const effectivePrompt = resolvedRecord?.prompt ?? meta?.prompt ?? 'Vídeo gerado com IA';
  const effectiveAspect = resolvedRecord?.aspectRatio ?? meta?.aspectRatio ?? '16:9';
  const effectiveDuration = resolvedRecord?.duration ?? meta?.duration ?? '8s';
  const effectiveResolution = resolvedRecord?.resolution ?? meta?.resolution ?? '720p';
  const effectiveHasRef = Boolean(
    resolvedRecord?.hasReferenceImage ?? meta?.hasReferenceImage
  );

  const formatLabel =
    AI_VIDEO_FORMATS.find((f) => f.id === effectiveAspect)?.shortLabel ?? effectiveAspect;

  const handleDownload = () => {
    if (!resolvedRecord) return;
    downloadGeneratedVideo(resolvedRecord);
    setDownloaded(true);
    window.setTimeout(() => setDownloaded(false), 1800);
  };

  const handleShare = async () => {
    if (!resolvedRecord) return;
    try {
      await shareGeneratedVideo(resolvedRecord);
      setShared(true);
      window.setTimeout(() => setShared(false), 1800);
    } catch {
      // User dismissed share sheet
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

  if (!resolvedRecord || !videoUrl) {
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
        <p className="text-xs text-slate-500 dark:text-slate-400">
          O ficheiro MP4 deste vídeo está guardado localmente apenas no dispositivo onde foi gerado.
        </p>
        {meta && onRegenerate && (
          <button
            type="button"
            onClick={() => onRegenerate(meta)}
            className="min-h-[38px] px-3.5 rounded-xl bg-gradient-to-r from-violet-600 to-teal-500 hover:from-violet-500 hover:to-teal-400 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Regenerar neste dispositivo</span>
          </button>
        )}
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
