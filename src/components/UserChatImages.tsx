import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Image as ImageIcon,
  Maximize2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getLocalChatImage, getLocalChatImageSync } from '../lib/chatImageStore';
import { auth } from '../lib/firebase';
import type { ChatUserImageMeta } from '../types/luc';

export interface LightboxImageItem {
  id: string;
  src: string;
  name: string;
  mimeType?: string;
}

export function ImageLightboxModal({
  images,
  activeIndex,
  onChangeIndex,
  onClose,
}: {
  images: LightboxImageItem[];
  activeIndex: number | null;
  onChangeIndex: (next: number) => void;
  onClose: () => void;
}) {
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    setZoom(1);
  }, [activeIndex]);

  useEffect(() => {
    if (activeIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' && images.length > 1) {
        onChangeIndex((activeIndex + 1) % images.length);
      } else if (e.key === 'ArrowLeft' && images.length > 1) {
        onChangeIndex((activeIndex - 1 + images.length) % images.length);
      } else if (e.key === '+' || e.key === '=') {
        setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
      } else if (e.key === '-') {
        setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, images.length, onChangeIndex, onClose]);

  if (activeIndex === null) return null;
  const active = images[activeIndex];
  if (!active) return null;

  const handleDownload = async () => {
    try {
      const response = await fetch(active.src);
      const blob = await response.blob();
      const objUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objUrl;
      link.download = active.name || 'imagem-luc-ai.png';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
    } catch {
      const link = document.createElement('a');
      link.href = active.src;
      link.download = active.name || 'imagem-luc-ai.png';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Visualização ampliada: ${active.name}`}
      className="fixed inset-0 z-[90] flex flex-col bg-black/92 backdrop-blur-sm luc-backdrop-in"
      onClick={onClose}
    >
      <div
        className="flex items-center justify-between gap-3 px-4 py-3 text-white border-b border-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 flex items-center gap-2">
          <span className="text-xs sm:text-sm font-medium truncate max-w-[50vw]">
            {active.name}
          </span>
          {images.length > 1 && (
            <span className="text-xs text-white/65 tabular-nums">
              ({activeIndex + 1}/{images.length})
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            aria-label="Reduzir zoom"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            aria-label="Repor zoom"
            className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium tabular-nums transition-colors"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
            aria-label="Aumentar zoom"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void handleDownload()}
            aria-label="Descarregar imagem"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar pré-visualização"
            className="p-2 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="relative flex-1 flex items-center justify-center overflow-auto p-4 sm:p-6">
        {images.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChangeIndex((activeIndex - 1 + images.length) % images.length);
            }}
            aria-label="Imagem anterior"
            className="absolute left-3 sm:left-5 z-10 p-2.5 rounded-full bg-black/60 hover:bg-black/85 border border-white/15 text-white transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <img
          src={active.src}
          alt={active.name}
          onClick={(e) => {
            e.stopPropagation();
            setZoom((z) => (z === 1 ? 1.75 : 1));
          }}
          className="max-w-[92vw] max-h-[82vh] w-auto h-auto object-contain rounded-xl shadow-2xl transition-transform duration-200 cursor-zoom-in select-none"
          style={{ transform: `scale(${zoom})` }}
        />

        {images.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChangeIndex((activeIndex + 1) % images.length);
            }}
            aria-label="Próxima imagem"
            className="absolute right-3 sm:right-5 z-10 p-2.5 rounded-full bg-black/60 hover:bg-black/85 border border-white/15 text-white transition-colors"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>
    </div>
  );
}

export function UserChatImages({
  uid,
  images,
}: {
  uid: string;
  images: ChatUserImageMeta[];
}) {
  const [resolvedSrcMap, setResolvedSrcMap] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const img of images) {
      const syncHit = getLocalChatImageSync(uid, img.id);
      if (syncHit) {
        initial[img.id] = syncHit;
      } else if (img.url) {
        initial[img.id] = img.url;
      }
    }
    return initial;
  });
  const [failedMap, setFailedMap] = useState<Record<string, boolean>>({});
  const [activeLightboxIndex, setActiveLightboxIndex] = useState<number | null>(null);
  const authFallbackAttemptedRef = useRef<Set<string>>(new Set());
  const objectUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    const urlsRef = objectUrlsRef;
    return () => {
      for (const objUrl of urlsRef.current) {
        URL.revokeObjectURL(objUrl);
      }
      urlsRef.current = [];
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const hydrateLocal = async () => {
      const updates: Record<string, string> = {};
      for (const img of images) {
        const syncHit = getLocalChatImageSync(uid, img.id);
        if (syncHit) {
          updates[img.id] = syncHit;
          continue;
        }
        const idbHit = await getLocalChatImage(uid, img.id);
        if (idbHit) {
          updates[img.id] = idbHit;
        } else if (img.url) {
          updates[img.id] = img.url;
        }
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setResolvedSrcMap((prev) => ({ ...prev, ...updates }));
      }
    };
    void hydrateLocal();
    return () => {
      cancelled = true;
    };
  }, [uid, images]);

  const handleImageError = useCallback(
    async (img: ChatUserImageMeta) => {
      if (authFallbackAttemptedRef.current.has(img.id)) {
        setFailedMap((prev) => ({ ...prev, [img.id]: true }));
        return;
      }
      authFallbackAttemptedRef.current.add(img.id);

      const idbHit = await getLocalChatImage(uid, img.id);
      if (idbHit) {
        setResolvedSrcMap((prev) => ({ ...prev, [img.id]: idbHit }));
        return;
      }

      const currentUser = auth.currentUser;
      if (!currentUser) {
        setFailedMap((prev) => ({ ...prev, [img.id]: true }));
        return;
      }

      try {
        const token = await currentUser.getIdToken();
        const endpoint = `/api/ai-images/file/${encodeURIComponent(img.id)}`;
        const resp = await fetch(endpoint, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!resp.ok) throw new Error('IMAGE_FETCH_FAILED');
        const blob = await resp.blob();
        const objUrl = URL.createObjectURL(blob);
        objectUrlsRef.current.push(objUrl);
        setResolvedSrcMap((prev) => ({ ...prev, [img.id]: objUrl }));
        setFailedMap((prev) => {
          if (!prev[img.id]) return prev;
          const next = { ...prev };
          delete next[img.id];
          return next;
        });
      } catch {
        setFailedMap((prev) => ({ ...prev, [img.id]: true }));
      }
    },
    [uid]
  );

  if (images.length === 0) return null;

  const isSingle = images.length === 1;
  const lightboxItems: LightboxImageItem[] = images
    .map((img) => ({
      id: img.id,
      src: resolvedSrcMap[img.id] || img.url || '',
      name: img.name,
      mimeType: img.mimeType,
    }))
    .filter((item) => Boolean(item.src));

  return (
    <>
      <div
        className={
          isSingle
            ? 'flex justify-end w-full'
            : 'grid grid-cols-2 gap-2 w-full max-w-[440px]'
        }
      >
        {images.map((img, idx) => {
          const src = resolvedSrcMap[img.id] || img.url || '';
          const isFailed = Boolean(failedMap[img.id]) || !src;
          const aspectStyle =
            img.width && img.height && isSingle
              ? { aspectRatio: `${img.width} / ${img.height}` }
              : undefined;

          if (isFailed) {
            return (
              <div
                key={`${img.id}_${idx}`}
                className="flex items-center gap-2 px-3 py-2.5 rounded-2xl bg-white/80 dark:bg-black/25 border border-indigo-200/80 dark:border-white/15 text-xs text-slate-700 dark:text-slate-200"
              >
                <ImageIcon className="w-4 h-4 text-indigo-600 dark:text-teal-300 shrink-0" />
                <span className="truncate max-w-[200px]">{img.name}</span>
              </div>
            );
          }

          return (
            <button
              key={`${img.id}_${idx}`}
              type="button"
              onClick={() => {
                const targetIdx = lightboxItems.findIndex((it) => it.id === img.id);
                setActiveLightboxIndex(targetIdx >= 0 ? targetIdx : 0);
              }}
              aria-label={`Ampliar imagem ${img.name}`}
              className={`group relative overflow-hidden rounded-2xl bg-slate-900/5 dark:bg-black/25 border border-indigo-200/70 dark:border-white/15 focus:outline-none focus:ring-2 focus:ring-indigo-400/70 transition-transform duration-150 hover:scale-[1.01] ${
                isSingle
                  ? 'max-w-[300px] sm:max-w-[360px] max-h-[360px] w-auto'
                  : 'aspect-square w-full'
              }`}
              style={aspectStyle}
            >
              <img
                src={src}
                alt={img.name}
                loading="lazy"
                onError={() => void handleImageError(img)}
                className={
                  isSingle
                    ? 'block max-w-full max-h-[360px] w-auto h-auto object-contain rounded-2xl'
                    : 'block w-full h-full object-cover rounded-2xl'
                }
              />
              <span className="pointer-events-none absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity p-1.5 rounded-xl bg-black/60 text-white shadow-sm">
                <Maximize2 className="w-3.5 h-3.5" />
              </span>
            </button>
          );
        })}
      </div>

      <ImageLightboxModal
        images={lightboxItems}
        activeIndex={activeLightboxIndex}
        onChangeIndex={setActiveLightboxIndex}
        onClose={() => setActiveLightboxIndex(null)}
      />
    </>
  );
}
