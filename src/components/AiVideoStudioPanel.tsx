import React, { useRef } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Film,
  ImagePlus,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  AI_VIDEO_DURATIONS,
  AI_VIDEO_FORMATS,
  AI_VIDEO_RESOLUTIONS,
  VIDEO_JOB_STAGE_LABELS,
  type AiVideoAspectRatio,
  type AiVideoDuration,
  type AiVideoResolution,
  type AiVideoUsageQuota,
  type VideoJobStatus,
  type VideoProviderCapabilities,
} from '../types/luc';
import type { ReferenceImageDraft } from './AiImageStudioPanel';

interface AiVideoStudioPanelProps {
  prompt: string;
  onChangePrompt: (value: string) => void;
  aspectRatio: AiVideoAspectRatio;
  onChangeAspectRatio: (ratio: AiVideoAspectRatio) => void;
  duration: AiVideoDuration;
  onChangeDuration: (duration: AiVideoDuration) => void;
  resolution: AiVideoResolution;
  onChangeResolution: (resolution: AiVideoResolution) => void;
  referenceImage: ReferenceImageDraft | null;
  onPickReferenceFile: (file: File) => void;
  onRemoveReferenceImage: () => void;
  rightsConfirmed: boolean;
  onChangeRightsConfirmed: (confirmed: boolean) => void;
  isGenerating: boolean;
  jobStatus: VideoJobStatus | null;
  progressPercent: number | null;
  progressStage: string;
  canCancel: boolean;
  elapsedSeconds: number;
  failedError: { message: string; canRetry: boolean } | null;
  usage: AiVideoUsageQuota | null;
  videoConfigured: boolean;
  videoProvider?: VideoProviderCapabilities | null;
  onGenerate: () => void;
  onCancelGeneration: () => void;
  onRetryGeneration?: () => void;
  onClose: () => void;
}

const ORDERED_PROCESSING_STEPS: Array<{ status: VideoJobStatus; label: string }> = [
  { status: 'waiting', label: 'Aguardando' },
  { status: 'queued', label: 'Na fila' },
  { status: 'preparing', label: 'A preparar' },
  { status: 'generating', label: 'A gerar vídeo' },
  { status: 'processing', label: 'A processar' },
  { status: 'saving', label: 'A guardar' },
  { status: 'completed', label: 'Concluído' },
];

export function AiVideoStudioPanel({
  prompt,
  onChangePrompt,
  aspectRatio,
  onChangeAspectRatio,
  duration,
  onChangeDuration,
  resolution,
  onChangeResolution,
  referenceImage,
  onPickReferenceFile,
  onRemoveReferenceImage,
  rightsConfirmed,
  onChangeRightsConfirmed,
  isGenerating,
  jobStatus,
  progressPercent,
  progressStage,
  canCancel,
  elapsedSeconds,
  failedError,
  usage,
  videoConfigured,
  videoProvider = null,
  onGenerate,
  onCancelGeneration,
  onRetryGeneration,
  onClose,
}: AiVideoStudioPanelProps) {
  const refFileInput = useRef<HTMLInputElement | null>(null);

  const supportedFormats = videoProvider?.supportedAspectRatios;
  const supportedDurations = videoProvider?.supportedDurations;
  const supportedResolutions = videoProvider?.supportedResolutions;
  const supportsImageToVideo = videoProvider ? videoProvider.supportsImageToVideo : true;

  const canSubmit =
    videoConfigured &&
    prompt.trim().length >= 3 &&
    !isGenerating &&
    (!referenceImage || rightsConfirmed);

  const activeStepIdx = jobStatus
    ? ORDERED_PROCESSING_STEPS.findIndex((s) => s.status === jobStatus)
    : -1;
  const resolvedStageLabel =
    progressStage ||
    (jobStatus ? VIDEO_JOB_STAGE_LABELS[jobStatus] : 'A processar vídeo...');

  return (
    <div className="mb-2.5 rounded-2xl bg-slate-50/95 dark:bg-[#070D20] border border-teal-500/35 p-3 sm:p-3.5 space-y-3 shadow-lg shadow-teal-950/20 luc-animate-in">
      {/* Studio Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-teal-500 to-violet-600 flex items-center justify-center text-white shrink-0">
            <Film className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-display font-semibold text-slate-900 dark:text-white truncate">
              Estúdio de Vídeos IA
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {videoProvider
                ? `${videoProvider.label} · ${videoProvider.supportsTextToVideo ? 'Texto para vídeo' : ''}${videoProvider.supportsImageToVideo ? ' · Imagem para vídeo' : ''}`
                : 'Gera vídeos a partir de texto ou anima uma imagem inicial'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {usage && (
            <span
              title="Limite diário de geração de vídeos"
              className="hidden sm:inline-block text-[11px] font-mono text-teal-700 dark:text-teal-300 bg-teal-500/10 border border-teal-500/25 px-2 py-0.5 rounded-md tabular-nums"
            >
              {Math.max(0, usage.dailyLimit - usage.dailyUsed)}/{usage.dailyLimit} hoje
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar estúdio de vídeos"
            className="min-w-[34px] min-h-[34px] rounded-lg hover:bg-slate-200 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!videoConfigured && (
        <div
          role="alert"
          className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <span>
            O serviço real de geração de vídeos requer uma chave{' '}
            <code className="font-mono text-teal-700 dark:text-teal-300">GEMINI_API_KEY</code>{' '}
            configurada em <strong>Settings &gt; Secrets</strong> com acesso ativo ao modelo de vídeo.
          </span>
        </div>
      )}

      {/* Prompt Input & Primary CTA */}
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={prompt}
          onChange={(e) => onChangePrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && canSubmit) {
              e.preventDefault();
              onGenerate();
            }
          }}
          disabled={isGenerating}
          placeholder="Descreve o movimento, câmara e ação da cena (ex: ondas douradas do Atlântico ao amanhecer, plano cinematográfico)..."
          aria-label="Prompt para geração de vídeo por IA"
          maxLength={1000}
          className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-white dark:bg-[#040712] border border-slate-300 dark:border-white/12 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-teal-500 disabled:opacity-60"
        />

        {isGenerating ? (
          canCancel ? (
            <button
              type="button"
              onClick={onCancelGeneration}
              className="min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 shrink-0 transition-colors"
            >
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Cancelar</span>
            </button>
          ) : (
            <button
              type="button"
              disabled
              className="min-h-[42px] px-4 rounded-xl bg-teal-600/60 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 shrink-0 cursor-not-allowed"
            >
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>A guardar...</span>
            </button>
          )
        ) : (
          <button
            type="button"
            disabled={!canSubmit}
            onClick={onGenerate}
            className="min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-teal-500 via-violet-600 to-purple-600 hover:from-teal-400 hover:to-purple-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 shrink-0 shadow-md shadow-teal-950/30 transition-all disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
          >
            <Film className="w-4 h-4" />
            <span>Gerar vídeo</span>
          </button>
        )}
      </div>

      {/* Live Generation Progress Indicator */}
      {isGenerating && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-teal-500/10 border border-teal-500/30 p-3 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-teal-900 dark:text-teal-200 inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-400 shrink-0" />
              <span>{resolvedStageLabel}</span>
            </span>
            <span className="font-mono text-[11px] text-teal-700 dark:text-teal-300 tabular-nums shrink-0">
              {typeof progressPercent === 'number'
                ? `${Math.max(0, Math.min(100, progressPercent))}% · ${elapsedSeconds}s`
                : `${elapsedSeconds}s`}
            </span>
          </div>

          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
            {typeof progressPercent === 'number' ? (
              <div
                className="h-full rounded-full bg-gradient-to-r from-teal-400 via-violet-500 to-purple-500 transition-all duration-500"
                style={{ width: `${Math.max(4, Math.min(100, progressPercent))}%` }}
              />
            ) : (
              <div className="h-full w-2/5 rounded-full bg-gradient-to-r from-teal-400 via-violet-500 to-purple-500 animate-pulse" />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            {ORDERED_PROCESSING_STEPS.map((step, idx) => {
              const done = activeStepIdx > idx;
              const current = activeStepIdx === idx;
              return (
                <span
                  key={step.status}
                  className={`px-2 py-0.5 rounded-md border transition-colors ${
                    current
                      ? 'bg-teal-500/20 border-teal-400/50 text-teal-800 dark:text-teal-200 font-semibold'
                      : done
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-white/40 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {step.label}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Specific Error + Manual Retry Bar */}
      {!isGenerating && failedError && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-3 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            <span>
              <strong>{VIDEO_JOB_STAGE_LABELS.failed}:</strong> {failedError.message}
            </span>
          </div>
          {failedError.canRetry && onRetryGeneration && (
            <button
              type="button"
              onClick={onRetryGeneration}
              className="min-h-[34px] px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Tentar novamente</span>
            </button>
          )}
        </div>
      )}

      {/* Format, Duration, Quality & Reference Image Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {/* Aspect Ratio */}
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Proporção
          </span>
          <div className="grid grid-cols-2 gap-1">
            {AI_VIDEO_FORMATS.map((fmt) => {
              const active = aspectRatio === fmt.id;
              const supported = !supportedFormats || supportedFormats.includes(fmt.id);
              return (
                <button
                  key={fmt.id}
                  type="button"
                  disabled={isGenerating || !supported}
                  title={!supported ? 'Formato não suportado por este fornecedor' : fmt.label}
                  onClick={() => onChangeAspectRatio(fmt.id)}
                  className={`min-h-[34px] px-2 rounded-lg text-[11px] font-medium border transition-colors truncate disabled:opacity-40 ${
                    active
                      ? 'bg-teal-600 border-teal-500 text-white'
                      : 'bg-white dark:bg-[#040712] border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300 hover:border-teal-400/50'
                  }`}
                >
                  {fmt.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Duration */}
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Duração
          </span>
          <div className="grid grid-cols-4 gap-1">
            {AI_VIDEO_DURATIONS.map((dur) => {
              const active = duration === dur.id;
              const supported = !supportedDurations || supportedDurations.includes(dur.id);
              return (
                <button
                  key={dur.id}
                  type="button"
                  disabled={isGenerating || !supported}
                  title={!supported ? 'Duração não suportada por este fornecedor' : dur.label}
                  onClick={() => onChangeDuration(dur.id)}
                  className={`min-h-[34px] px-1 rounded-lg text-[11px] font-medium border transition-colors truncate disabled:opacity-40 ${
                    active
                      ? 'bg-violet-600 border-violet-500 text-white'
                      : 'bg-white dark:bg-[#040712] border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300 hover:border-violet-400/50'
                  }`}
                >
                  {dur.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Quality / Resolution */}
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Qualidade
          </span>
          <div className="grid grid-cols-3 gap-1">
            {AI_VIDEO_RESOLUTIONS.map((resOpt) => {
              const active = resolution === resOpt.id;
              const supported = !supportedResolutions || supportedResolutions.includes(resOpt.id);
              return (
                <button
                  key={resOpt.id}
                  type="button"
                  disabled={isGenerating || !supported}
                  title={!supported ? 'Resolução não suportada por este fornecedor' : resOpt.label}
                  onClick={() => onChangeResolution(resOpt.id)}
                  className={`min-h-[34px] px-1.5 rounded-lg text-[11px] font-medium border transition-colors truncate disabled:opacity-40 ${
                    active
                      ? 'bg-teal-600 border-teal-500 text-white'
                      : 'bg-white dark:bg-[#040712] border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300 hover:border-teal-400/50'
                  }`}
                >
                  {resOpt.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Starting Frame Image Picker */}
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Imagem inicial
          </span>
          <div className="flex items-center">
            <input
              ref={refFileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onPickReferenceFile(file);
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              disabled={isGenerating || !supportsImageToVideo}
              onClick={() => refFileInput.current?.click()}
              className="w-full min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-[#040712] border border-slate-200 dark:border-white/12 hover:border-teal-400/50 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 truncate disabled:opacity-45"
            >
              <ImagePlus className="w-3.5 h-3.5 text-teal-500 shrink-0" />
              <span className="truncate">
                {referenceImage ? 'Trocar imagem' : 'Animar foto'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Reference Image Preview & Mandatory Rights Confirmation */}
      {referenceImage && (
        <div className="rounded-xl bg-white dark:bg-[#040712] border border-teal-500/35 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src={referenceImage.previewUrl}
                alt={referenceImage.name}
                className="w-11 h-11 rounded-lg object-cover border border-white/15 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                  Fotograma inicial: {referenceImage.name}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Descreve em cima o movimento e a ação pretendidos
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onRemoveReferenceImage}
              aria-label="Remover imagem inicial"
              className="min-w-[32px] min-h-[32px] rounded-lg hover:bg-rose-500/15 text-slate-500 hover:text-rose-500 flex items-center justify-center transition-colors shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>

          <label className="flex items-start gap-2 cursor-pointer select-none pt-1.5 border-t border-slate-200 dark:border-white/8 text-[11px] text-slate-700 dark:text-slate-300 leading-snug">
            <input
              type="checkbox"
              checked={rightsConfirmed}
              onChange={(e) => onChangeRightsConfirmed(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-teal-500 shrink-0"
            />
            <span className="inline-flex items-start gap-1">
              {rightsConfirmed ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-teal-500 shrink-0 mt-0.5" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
              )}
              <span>
                Confirmo que possuo os direitos ou permissão para animar esta imagem e que respeito a privacidade e direitos de autor.
              </span>
            </span>
          </label>
          {!rightsConfirmed && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 pl-6">
              Marca a confirmação acima para ativar o botão Gerar vídeo.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
