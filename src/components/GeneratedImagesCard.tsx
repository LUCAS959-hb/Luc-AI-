import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Image as ImageIcon,
  Maximize2,
  RefreshCw,
  Share2,
  Sparkles,
  Trash2,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  downloadGeneratedImage,
  getAiImageBatchById,
  resolveImageBlob,
  shareGeneratedImage,
  subscribeAiImageHistory,
} from '../lib/imageHistoryStore';
import {
  AI_IMAGE_FORMATS,
  AI_IMAGE_STYLES,
  type AiImageAspectRatio,
  type AiImageMessageMeta,
  type AiImageResolution,
  type FirestoreGeneratedImageRecord,
  type GeneratedAiImageBatch,
  type GeneratedAiImageItem,
} from '../types/luc';

interface GeneratedImagesCardProps {
  uid: string;
  meta?: AiImageMessageMeta;
  batch?: GeneratedAiImageBatch;
  cloudRecord?: FirestoreGeneratedImageRecord;
  compact?: boolean;
  onUseAsReference?: (item: GeneratedAiImageItem, prompt: string) => void;
  onRegenerate?: (meta: AiImageMessageMeta) => void;
  onDeleteBatch?: (batchId: string) => void;
}

function getAspectClass(aspectRatio: AiImageAspectRatio, isSingle: boolean): string {
  if (aspectRatio === '9:16') {
    return isSingle ? 'aspect-[9/16] w-full max-w-[420px] max-h-[580px] mx-auto' : 'aspect-[9/16]';
  }
  if (aspectRatio === '16:9') {
    return 'aspect-video w-full';
  }
  return isSingle ? 'aspect-square w-full max-w-[660px] mx-auto' : 'aspect-square';
}

function getImageSrc(item: GeneratedAiImageItem): string {
  if (item.base64Data) {
    return `data:${item.mimeType || 'image/png'};base64,${item.base64Data}`;
  }
  return item.url || '';
}

export function GeneratedImagesCard({
  uid,
  meta,
  batch: directBatch,
  cloudRecord,
  compact = false,
  onUseAsReference,
  onRegenerate,
  onDeleteBatch,
}: GeneratedImagesCardProps) {
  const targetBatchId = directBatch?.batchId ?? cloudRecord?.id ?? meta?.batchId ?? '';
  const [resolvedBatch, setResolvedBatch] = useState<GeneratedAiImageBatch | null>(
    directBatch ?? null
  );
  const [loadingBatch, setLoadingBatch] = useState(!directBatch && Boolean(targetBatchId));
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [downloadedId, setDownloadedId] = useState<string | null>(null);
  const [sharedId, setSharedId] = useState<string | null>(null);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const [fallbackSrcMap, setFallbackSrcMap] = useState<Record<string, string>>({});
  const fallbackAttemptedRef = useRef<Set<string>>(new Set());
  const fallbackUrlsCleanupRef = useRef<string[]>([]);

  const getBearerToken = useCallback(async (forceRefresh = false): Promise<string | null> => {
    const currentUser = auth.currentUser;
    if (!currentUser) return null;
    try {
      return await currentUser.getIdToken(forceRefresh);
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    const urlsRef = fallbackUrlsCleanupRef;
    return () => {
      for (const objUrl of urlsRef.current) {
        URL.revokeObjectURL(objUrl);
      }
      urlsRef.current = [];
    };
  }, []);

  const attemptAuthenticatedBlobFallback = useCallback(
    (item: GeneratedAiImageItem) => {
      if (item.base64Data) return;
      if (!item.url || !item.url.startsWith('/api/')) {
        setFailedUrls((prev) => ({ ...prev, [item.id]: true }));
        return;
      }
      if (fallbackAttemptedRef.current.has(item.id)) {
        setFailedUrls((prev) => ({ ...prev, [item.id]: true }));
        return;
      }
      fallbackAttemptedRef.current.add(item.id);

      void resolveImageBlob(item, getBearerToken)
        .then((blob) => {
          const objectUrl = URL.createObjectURL(blob);
          fallbackUrlsCleanupRef.current.push(objectUrl);
          setFallbackSrcMap((prev) => ({ ...prev, [item.id]: objectUrl }));
          setFailedUrls((prev) => {
            if (!prev[item.id]) return prev;
            const next = { ...prev };
            delete next[item.id];
            return next;
          });
        })
        .catch(() => {
          setFailedUrls((prev) => ({ ...prev, [item.id]: true }));
        });
    },
    [getBearerToken]
  );

  useEffect(() => {
    if (directBatch) {
      setResolvedBatch(directBatch);
      setLoadingBatch(false);
      return;
    }
    if (!targetBatchId) {
      setLoadingBatch(false);
      return;
    }

    let cancelled = false;
    const load = async () => {
      const found = await getAiImageBatchById(uid, targetBatchId);
      if (!cancelled) {
        setResolvedBatch(found);
        setLoadingBatch(false);
      }
    };
    void load();

    const unsub = subscribeAiImageHistory((changedUid) => {
      if (changedUid === uid) {
        void load();
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [uid, targetBatchId, directBatch]);

  const effectivePrompt =
    resolvedBatch?.prompt ?? cloudRecord?.prompt ?? meta?.prompt ?? 'Imagem gerada com IA';
  const effectiveStyle = resolvedBatch?.style ?? cloudRecord?.style ?? meta?.style ?? 'photorealistic';
  const effectiveAspect: AiImageAspectRatio =
    resolvedBatch?.aspectRatio ?? cloudRecord?.aspectRatio ?? meta?.aspectRatio ?? '1:1';
  const effectiveResolution: AiImageResolution | undefined =
    resolvedBatch?.resolution ?? cloudRecord?.resolution ?? meta?.resolution;
  const effectiveProvider = resolvedBatch?.provider ?? cloudRecord?.provider ?? meta?.provider;
  const effectiveModel = resolvedBatch?.modelUsed ?? cloudRecord?.modelUsed ?? meta?.modelUsed;
  const effectiveHasRef = Boolean(
    resolvedBatch?.hasReferenceImage ?? cloudRecord?.hasReferenceImage ?? meta?.hasReferenceImage
  );
  const providerDisplay =
    effectiveProvider === 'openai'
      ? `OpenAI${effectiveModel ? ` (${effectiveModel})` : ''}`
      : effectiveProvider === 'gemini'
        ? 'Gemini IA'
        : effectiveProvider === 'stable-diffusion'
          ? 'Stable Diffusion'
          : effectiveProvider;

  const displayImages = useMemo<GeneratedAiImageItem[]>(() => {
    const cloudUrls = cloudRecord?.imageUrls ?? meta?.imageUrls ?? [];
    if (resolvedBatch && resolvedBatch.images.length > 0) {
      return resolvedBatch.images.map((item, idx) => ({
        ...item,
        url: item.url || cloudUrls[idx],
      }));
    }
    if (cloudUrls.length > 0) {
      return cloudUrls.map((url, idx) => ({
        id: `${targetBatchId || 'img'}_${idx}`,
        index: idx,
        mimeType: 'image/png',
        base64Data: '',
        url,
      }));
    }
    return [];
  }, [resolvedBatch, cloudRecord?.imageUrls, meta?.imageUrls, targetBatchId]);

  const allImagesFailed =
    displayImages.length > 0 &&
    displayImages.every((item) => !item.base64Data && failedUrls[item.id]);

  useEffect(() => {
    if (activeIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveIndex(null);
      } else if (e.key === 'ArrowRight' && displayImages.length > 0) {
        setActiveIndex((prev) =>
          prev === null ? null : (prev + 1) % displayImages.length
        );
      } else if (e.key === 'ArrowLeft' && displayImages.length > 0) {
        setActiveIndex((prev) =>
          prev === null
            ? null
            : (prev - 1 + displayImages.length) % displayImages.length
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, displayImages.length]);

  const styleLabel =
    AI_IMAGE_STYLES.find((s) => s.id === effectiveStyle)?.label ?? 'Fotorrealista';
  const formatLabel =
    AI_IMAGE_FORMATS.find((f) => f.id === effectiveAspect)?.shortLabel ?? effectiveAspect;

  const handleDownload = async (item: GeneratedAiImageItem) => {
    try {
      await downloadGeneratedImage(
        item,
        effectivePrompt || 'luc-ai-imagem',
        getBearerToken
      );
      setDownloadedId(item.id);
      window.setTimeout(() => setDownloadedId((prev) => (prev === item.id ? null : prev)), 1800);
    } catch {
      // Ignore transient download error
    }
  };

  const handleShare = async (item: GeneratedAiImageItem) => {
    try {
      await shareGeneratedImage(
        item,
        effectivePrompt || 'Imagem gerada no LUC AI',
        getBearerToken
      );
      setSharedId(item.id);
      window.setTimeout(() => setSharedId((prev) => (prev === item.id ? null : prev)), 1800);
    } catch {
      // User dismissed native share sheet
    }
  };

  if (loadingBatch && !cloudRecord?.imageUrls?.length && !meta?.imageUrls?.length) {
    return (
      <div className="my-2 rounded-2xl border border-violet-500/25 bg-[#070B19] p-6 text-center space-y-2">
        <Sparkles className="w-5 h-5 text-teal-400 animate-pulse mx-auto" />
        <p className="text-xs text-slate-300">A carregar imagens geradas...</p>
      </div>
    );
  }

  if (displayImages.length === 0 || allImagesFailed) {
    return (
      <div className="my-2 rounded-2xl border border-slate-200 dark:border-white/12 bg-slate-100/80 dark:bg-[#080E22] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-violet-700 dark:text-violet-300">
            <ImageIcon className="w-4 h-4 text-teal-500" />
            <span>
              Imagem IA · {styleLabel} ({effectiveAspect})
            </span>
          </span>
          {onDeleteBatch && targetBatchId && (
            <button
              type="button"
              onClick={() => onDeleteBatch(targetBatchId)}
              aria-label="Remover do histórico"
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
          As imagens de alta resolução desta criação estão guardadas apenas no dispositivo original ou expiraram no servidor temporário.
        </p>
        {meta && onRegenerate && (
          <button
            type="button"
            onClick={() => onRegenerate(meta)}
            className="min-h-[38px] px-3.5 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Regenerar neste dispositivo</span>
          </button>
        )}
      </div>
    );
  }

  const isSingle = displayImages.length === 1;
  const gridColsClass = isSingle ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2';
  const activeImage = activeIndex !== null ? displayImages[activeIndex] ?? null : null;

  return (
    <>
      <div className="my-2 rounded-2xl overflow-hidden border border-violet-500/25 bg-[#070B19] shadow-lg shadow-black/25">
        {/* Card Header */}
        <div className="px-3.5 sm:px-4 py-2.5 border-b border-white/10 bg-[#0B1126] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-violet-600/30 to-teal-500/30 border border-violet-400/30 flex items-center justify-center shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-teal-300" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                {styleLabel} · {formatLabel} ({effectiveAspect})
                {effectiveResolution && effectiveResolution !== 'standard'
                  ? ` · ${effectiveResolution}`
                  : ''}
              </p>
              {!compact && (
                <p className="text-[11px] text-slate-400 truncate">
                  {displayImages.length}{' '}
                  {displayImages.length === 1 ? 'imagem gerada' : 'imagens geradas'}
                  {providerDisplay ? ` · ${providerDisplay}` : ''}
                  {effectiveHasRef ? ' · Com foto de referência' : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onDeleteBatch && targetBatchId && (
              <button
                type="button"
                onClick={() => onDeleteBatch(targetBatchId)}
                aria-label="Remover do histórico"
                title="Remover do histórico"
                className="min-w-[32px] min-h-[32px] rounded-lg bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-200 flex items-center justify-center transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Prompt Summary */}
        <div className="px-3.5 sm:px-4 py-2 bg-[#090F22] border-b border-white/6">
          <p className="text-xs text-slate-300 leading-relaxed line-clamp-2">
            {effectivePrompt}
          </p>
        </div>

        {/* Generated Images Grid */}
        <div className={`p-3 sm:p-4 grid ${gridColsClass} gap-3 sm:gap-4 bg-[#050814]`}>
          {displayImages.map((item, idx) => {
            const imgSrc = fallbackSrcMap[item.id] || getImageSrc(item);
            const isDownloaded = downloadedId === item.id;
            const isShared = sharedId === item.id;

            return (
              <div
                key={item.id}
                className="group relative rounded-xl overflow-hidden border border-white/10 bg-[#080E21] flex flex-col"
              >
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setActiveIndex(idx);
                  }}
                  aria-label={`Ampliar imagem ${idx + 1}`}
                  className={`relative w-full overflow-hidden bg-[#040712] focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 cursor-zoom-in ${getAspectClass(
                    effectiveAspect,
                    isSingle
                  )}`}
                >
                  <img
                    src={imgSrc}
                    alt={`${effectivePrompt} (#${idx + 1})`}
                    onError={() => attemptAuthenticatedBlobFallback(item)}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                  <span className="absolute top-2 right-2 w-7 h-7 rounded-lg bg-black/55 backdrop-blur-xs border border-white/15 text-white/90 flex items-center justify-center opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                    <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                </button>

                {/* Per-Image Quick Actions */}
                <div className="px-2 py-1.5 bg-[#0A1128] border-t border-white/8 flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleDownload(item)}
                      title="Descarregar imagem"
                      aria-label="Descarregar imagem"
                      className="min-h-[32px] px-2 rounded-lg hover:bg-white/10 text-[11px] font-medium text-slate-200 inline-flex items-center gap-1 transition-colors"
                    >
                      {isDownloaded ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-teal-400" />
                          <span className="text-teal-300">Guardada</span>
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5 text-violet-300" />
                          <span className={displayImages.length > 1 && !isSingle ? 'hidden sm:inline' : ''}>
                            Descarregar
                          </span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleShare(item)}
                      title="Partilhar imagem"
                      aria-label="Partilhar imagem"
                      className="min-h-[32px] px-2 rounded-lg hover:bg-white/10 text-[11px] font-medium text-slate-200 inline-flex items-center gap-1 transition-colors"
                    >
                      {isShared ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-teal-400" />
                          <span className="text-teal-300">Partilhada</span>
                        </>
                      ) : (
                        <>
                          <Share2 className="w-3.5 h-3.5 text-teal-300" />
                          <span className={displayImages.length > 1 && !isSingle ? 'hidden sm:inline' : ''}>
                            Partilhar
                          </span>
                        </>
                      )}
                    </button>
                  </div>

                  {onUseAsReference && (
                    <button
                      type="button"
                      onClick={() => onUseAsReference(item, effectivePrompt)}
                      title="Transformar ou editar esta imagem como referência"
                      className="min-h-[32px] px-2 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-400/25 text-[11px] font-medium text-violet-200 inline-flex items-center gap-1 transition-colors"
                    >
                      <Wand2 className="w-3 h-3 text-teal-300 shrink-0" />
                      <span className="hidden sm:inline">Editar</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Fullscreen Lightbox Viewer */}
      {activeImage && (
        <div
          role="dialog"
          aria-modal="true"
          data-visual-lightbox="true"
          aria-label="Visualizador de imagem gerada"
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex flex-col"
          onClick={() => setActiveIndex(null)}
        >
          <div
            className="shrink-0 px-3 sm:px-5 py-3 border-b border-white/10 bg-[#070B19]/95 flex items-center justify-between gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-white truncate">
                {effectivePrompt}
              </p>
              <p className="text-[11px] text-slate-400">
                {styleLabel} · {effectiveAspect}
                {effectiveResolution && effectiveResolution !== 'standard'
                  ? ` · ${effectiveResolution}`
                  : ''}
                {displayImages.length > 1 && activeIndex !== null
                  ? ` · Imagem ${activeIndex + 1} de ${displayImages.length}`
                  : ''}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))}
                aria-label="Reduzir zoom"
                className="min-w-[38px] min-h-[38px] rounded-xl bg-white/5 hover:bg-white/12 text-slate-200 flex items-center justify-center"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="hidden sm:inline text-xs font-mono text-slate-300 tabular-nums px-1">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))}
                aria-label="Aumentar zoom"
                className="min-w-[38px] min-h-[38px] rounded-xl bg-white/5 hover:bg-white/12 text-slate-200 flex items-center justify-center"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleDownload(activeImage)}
                className="min-h-[38px] px-3 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">Descarregar</span>
              </button>
              <button
                type="button"
                onClick={() => void handleShare(activeImage)}
                className="min-h-[38px] px-3 rounded-xl bg-teal-500/20 hover:bg-teal-500/30 border border-teal-400/30 text-teal-200 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Share2 className="w-4 h-4" />
                <span className="hidden sm:inline">Partilhar</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveIndex(null)}
                aria-label="Fechar visualizador"
                className="min-w-[38px] min-h-[38px] rounded-xl bg-white/5 hover:bg-white/12 text-slate-200 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div
            className="relative flex-1 overflow-auto p-4 sm:p-8 flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {displayImages.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setActiveIndex((prev) =>
                    prev === null ? 0 : (prev - 1 + displayImages.length) % displayImages.length
                  )
                }
                aria-label="Imagem anterior"
                className="absolute left-3 sm:left-6 z-10 w-10 h-10 rounded-full bg-black/65 hover:bg-black/85 border border-white/15 text-white flex items-center justify-center"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <img
              src={fallbackSrcMap[activeImage.id] || getImageSrc(activeImage)}
              alt={effectivePrompt}
              onError={() => attemptAuthenticatedBlobFallback(activeImage)}
              style={{
                transform: `scale(${zoom})`,
                transformOrigin: 'center center',
              }}
              className="max-w-full max-h-full rounded-xl border border-white/12 shadow-2xl transition-transform duration-150 object-contain"
            />

            {displayImages.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setActiveIndex((prev) =>
                    prev === null ? 0 : (prev + 1) % displayImages.length
                  )
                }
                aria-label="Imagem seguinte"
                className="absolute right-3 sm:right-6 z-10 w-10 h-10 rounded-full bg-black/65 hover:bg-black/85 border border-white/15 text-white flex items-center justify-center"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
