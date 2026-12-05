import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  Image as ImageIcon,
  Maximize2,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { GeneratedVisual } from '../types/luc';

interface VisualDiagramCardProps {
  visual: GeneratedVisual;
  onSpeak?: (text: string) => void;
}

function slugifyFilename(title: string): string {
  const clean = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return clean || 'luc-ai-ilustracao';
}

export function VisualDiagramCard({ visual, onSpeak }: VisualDiagramCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [imageError, setImageError] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);

  const svgDataUrl = useMemo(() => {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(visual.svg)}`;
  }, [visual.svg]);

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  const handleDownloadPng = async () => {
    const filename = slugifyFilename(visual.title);
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('SVG load error'));
        img.src = svgDataUrl;
      });

      const canvas = document.createElement('canvas');
      canvas.width = 1600;
      canvas.height = 1040;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      ctx.fillStyle = '#070B19';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const pngUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = pngUrl;
      link.download = `${filename}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch {
      const link = document.createElement('a');
      link.href = svgDataUrl;
      link.download = `${filename}.svg`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    }

    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 2000);
  };

  const handleSpeakVisual = () => {
    if (!onSpeak) return;
    const partsSpeech = visual.parts
      .map((p, idx) => `Parte ${idx + 1}: ${p.label}. ${p.detail}`)
      .join(' ');
    onSpeak(`${visual.title}. ${visual.caption}. ${partsSpeech}`);
  };

  return (
    <>
      <div className="my-3 rounded-2xl overflow-hidden border border-teal-400/25 bg-[#070B19]">
        {/* Header */}
        <div className="px-3.5 py-2.5 border-b border-white/8 bg-[#0B1124] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ImageIcon className="w-4 h-4 text-teal-400 shrink-0" />
            <span className="text-xs sm:text-sm font-semibold text-white truncate">
              {visual.title}
            </span>
          </div>
          <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
            Diagrama / Ilustração
          </span>
        </div>

        {/* Visual Frame */}
        <div className="relative bg-[#050814]">
          {imageError ? (
            <div className="aspect-[16/10] w-full flex flex-col items-center justify-center gap-2 p-6 text-center bg-gradient-to-br from-[#070B19] to-[#121A36]">
              <ImageIcon className="w-8 h-8 text-teal-400/70" />
              <p className="text-xs text-slate-300 font-medium">{visual.title}</p>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setExpanded(true);
              }}
              aria-label={`Ampliar imagem: ${visual.title}`}
              className="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 cursor-zoom-in"
            >
              <img
                src={svgDataUrl}
                alt={visual.title}
                referrerPolicy="no-referrer"
                onError={() => setImageError(true)}
                className="w-full h-auto max-h-[440px] sm:max-h-[560px] object-contain mx-auto block"
              />
            </button>
          )}
        </div>

        {/* Caption & Compact Controls */}
        <div className="px-3.5 py-3 border-t border-white/8 space-y-3 bg-[#090E20]">
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            {visual.caption}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setExpanded(true);
              }}
              className="min-h-[38px] px-3 rounded-xl bg-[#101833] hover:bg-[#172247] border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5 text-teal-400" />
              <span>Ampliar</span>
            </button>

            <button
              type="button"
              onClick={() => void handleDownloadPng()}
              className="min-h-[38px] px-3 rounded-xl bg-[#101833] hover:bg-[#172247] border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors"
            >
              {savedFeedback ? (
                <>
                  <Check className="w-3.5 h-3.5 text-teal-400" />
                  <span>Guardada</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 text-violet-300" />
                  <span>Guardar</span>
                </>
              )}
            </button>

            {onSpeak && (
              <button
                type="button"
                onClick={handleSpeakVisual}
                className="min-h-[38px] px-3 rounded-xl bg-[#101833] hover:bg-[#172247] border border-white/10 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors"
              >
                <Volume2 className="w-3.5 h-3.5 text-teal-400" />
                <span>Ouvir explicação</span>
              </button>
            )}
          </div>

          {/* Explained Parts */}
          {visual.parts.length > 0 && (
            <div className="pt-2.5 border-t border-white/8 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-400">
                Elementos explicados
              </p>
              <div className="space-y-1.5">
                {visual.parts.map((part, idx) => (
                  <div key={`${part.label}_${idx}`} className="text-xs leading-relaxed">
                    <span className="font-mono text-teal-400 mr-1.5 tabular-nums">
                      {String(idx + 1).padStart(2, '0')}.
                    </span>
                    <strong className="text-white font-medium">{part.label}:</strong>{' '}
                    <span className="text-slate-300">{part.detail}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Lightbox Modal for Image Zoom & Download */}
      {expanded && (
        <div
          role="dialog"
          aria-modal="true"
          data-visual-lightbox="true"
          aria-label={`Visualizador ampliado: ${visual.title}`}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex flex-col"
          onClick={() => setExpanded(false)}
        >
          <div
            className="shrink-0 px-4 py-3 border-b border-white/10 bg-[#070B19]/95 flex items-center justify-between gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-semibold text-white truncate">
                {visual.title}
              </h3>
              <p className="text-xs text-slate-400 truncate">{visual.caption}</p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))}
                aria-label="Reduzir zoom"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 text-slate-200"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono text-slate-300 tabular-nums px-1.5">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))}
                aria-label="Aumentar zoom"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 text-slate-200"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadPng()}
                aria-label="Guardar imagem"
                className="min-h-[40px] px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">Guardar</span>
              </button>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label="Fechar visualizador"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 overflow-auto p-4 sm:p-8 flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={svgDataUrl}
              alt={visual.title}
              referrerPolicy="no-referrer"
              style={{
                transform: `scale(${zoom})`,
                transformOrigin: 'center center',
              }}
              className="max-w-full max-h-full rounded-xl border border-white/10 shadow-2xl transition-transform duration-150"
            />
          </div>
        </div>
      )}
    </>
  );
}
