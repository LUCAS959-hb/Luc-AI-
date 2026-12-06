import React, { useRef } from 'react';
import {
  CheckCircle2,
  ImagePlus,
  Loader2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  AI_IMAGE_FORMATS,
  AI_IMAGE_RESOLUTIONS,
  AI_IMAGE_STYLES,
  type AiImageAspectRatio,
  type AiImageCount,
  type AiImageResolution,
  type AiImageStyleId,
  type AiImageUsageQuota,
  type OpenAiImageAccountStatus,
} from '../types/luc';

export interface ReferenceImageDraft {
  name: string;
  mimeType: string;
  base64Data: string;
  previewUrl: string;
}

interface AiImageStudioPanelProps {
  prompt: string;
  onChangePrompt: (value: string) => void;
  promptDetails: string;
  onChangePromptDetails: (value: string) => void;
  enhancingPrompt: boolean;
  onEnhancePrompt: () => void;
  style: AiImageStyleId;
  onChangeStyle: (style: AiImageStyleId) => void;
  aspectRatio: AiImageAspectRatio;
  onChangeAspectRatio: (ratio: AiImageAspectRatio) => void;
  resolution: AiImageResolution;
  onChangeResolution: (res: AiImageResolution) => void;
  count: AiImageCount;
  onChangeCount: (count: AiImageCount) => void;
  highQuality: boolean;
  onChangeHighQuality: (hq: boolean) => void;
  availableProviders?: string[];
  provider?: string;
  onChangeProvider?: (provider: string) => void;
  openAiStatus?: OpenAiImageAccountStatus | null;
  referenceImage: ReferenceImageDraft | null;
  onPickReferenceFile: (file: File) => void;
  onRemoveReferenceImage: () => void;
  rightsConfirmed: boolean;
  onChangeRightsConfirmed: (confirmed: boolean) => void;
  isGenerating: boolean;
  progressElapsedSeconds: number;
  usage: AiImageUsageQuota | null;
  onGenerate: () => void;
  onCancelGeneration: () => void;
  onClose: () => void;
}

const PROVIDER_LABELS: Record<string, string> = {
  auto: 'Automático',
  openai: 'OpenAI GPT Image',
  gemini: 'Gemini IA',
  'dall-e-3': 'OpenAI DALL-E 3',
  'stable-diffusion': 'Stable Diffusion',
};

export function AiImageStudioPanel({
  prompt,
  onChangePrompt,
  promptDetails,
  onChangePromptDetails,
  enhancingPrompt,
  onEnhancePrompt,
  style,
  onChangeStyle,
  aspectRatio,
  onChangeAspectRatio,
  resolution,
  onChangeResolution,
  count,
  onChangeCount,
  highQuality,
  onChangeHighQuality,
  availableProviders = ['gemini'],
  provider = 'auto',
  onChangeProvider,
  openAiStatus = null,
  referenceImage,
  onPickReferenceFile,
  onRemoveReferenceImage,
  rightsConfirmed,
  onChangeRightsConfirmed,
  isGenerating,
  progressElapsedSeconds,
  usage,
  onGenerate,
  onCancelGeneration,
  onClose,
}: AiImageStudioPanelProps) {
  const refFileInput = useRef<HTMLInputElement | null>(null);

  const openAiSubtitle = openAiStatus?.configured
    ? openAiStatus.gptImage26Available
      ? `OpenAI ativo: ${openAiStatus.preferredModel || 'GPT Image 2.6'} · Geração e edição disponíveis`
      : openAiStatus.preferredModel
        ? `OpenAI ativo (${openAiStatus.preferredModel})${openAiStatus.supportsImageEditing ? ' · Geração e edição' : ''}`
        : 'OpenAI configurado · A validar modelos disponíveis'
    : null;

  const canSubmit =
    prompt.trim().length >= 3 &&
    !isGenerating &&
    (!referenceImage || rightsConfirmed);

  const progressStageLabel =
    progressElapsedSeconds < 3
      ? 'A estruturar composição e iluminação natural...'
      : progressElapsedSeconds < 8
        ? `A gerar ${count} ${count === 1 ? 'imagem original' : 'imagens originais'} com IA...`
        : 'A refinar texturas e detalhes fotorrealistas...';

  const progressPercent = Math.min(92, Math.max(14, progressElapsedSeconds * 9));

  return (
    <div className="mb-2.5 rounded-2xl bg-slate-50/95 dark:bg-[#070D20] border border-violet-500/35 p-3 sm:p-3.5 space-y-3 shadow-lg shadow-violet-950/20 luc-animate-in">
      {/* Studio Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-violet-600 to-teal-500 flex items-center justify-center text-white shrink-0">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-display font-semibold text-slate-900 dark:text-white truncate">
              Estúdio de Imagens IA
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {openAiSubtitle && (provider === 'openai' || provider === 'auto')
                ? openAiSubtitle
                : 'Realista, artístico, 3D e profissional · Escolha estilo, formato, resolução e edição'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {usage && (
            <span
              title="Limite de utilização por conta"
              className="hidden sm:inline-block text-[11px] font-mono text-teal-700 dark:text-teal-300 bg-teal-500/10 border border-teal-500/25 px-2 py-0.5 rounded-md tabular-nums"
            >
              {Math.max(0, usage.dailyLimit - usage.dailyUsed)}/{usage.dailyLimit} hoje
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar estúdio de imagens"
            className="min-w-[34px] min-h-[34px] rounded-lg hover:bg-slate-200 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Prompt Input & Primary CTA */}
      <div className="space-y-2">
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
            placeholder="Descreve a cena, sujeito, luz natural e detalhes (ex: retrato realista ao pôr do sol em Luanda)..."
            aria-label="Prompt para geração de imagem por IA"
            maxLength={1000}
            className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-white dark:bg-[#040712] border border-slate-300 dark:border-white/12 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-violet-500 disabled:opacity-60"
          />

          {isGenerating ? (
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
              disabled={!canSubmit}
              onClick={onGenerate}
              className="min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-violet-600 via-purple-600 to-teal-500 hover:from-violet-500 hover:to-teal-400 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 shrink-0 shadow-md shadow-violet-950/30 transition-all disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4" />
              <span>Gerar imagem</span>
            </button>
          )}
        </div>

        {/* Prompt Details Enhancement Field + AI "Melhorar" Button */}
        <div className="flex flex-col sm:flex-row gap-1.5">
          <input
            type="text"
            value={promptDetails}
            onChange={(e) => onChangePromptDetails(e.target.value)}
            disabled={isGenerating}
            placeholder="Detalhes adicionais (iluminação, lente 50mm, textura, ângulo, atmosfera)..."
            aria-label="Detalhes adicionais do prompt"
            maxLength={400}
            className="flex-1 min-h-[36px] px-3 rounded-xl bg-white dark:bg-[#040712] border border-slate-200 dark:border-white/10 text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-teal-500 disabled:opacity-60"
          />
          <button
            type="button"
            disabled={isGenerating || enhancingPrompt || prompt.trim().length < 3}
            onClick={onEnhancePrompt}
            title="Enriquecer detalhes visuais do prompt automaticamente com IA"
            className="min-h-[36px] px-3 rounded-xl bg-teal-500/12 hover:bg-teal-500/20 border border-teal-500/35 text-teal-700 dark:text-teal-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {enhancingPrompt ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span>{enhancingPrompt ? 'A melhorar...' : 'Melhorar detalhes'}</span>
          </button>
        </div>
      </div>

      {/* Live Generation Progress Indicator */}
      {isGenerating && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-violet-500/10 border border-violet-500/30 p-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-violet-900 dark:text-violet-200 inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-400 shrink-0" />
              <span>{progressStageLabel}</span>
            </span>
            <span className="font-mono text-[11px] text-teal-700 dark:text-teal-300 tabular-nums shrink-0">
              {progressElapsedSeconds}s
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-violet-500 via-purple-500 to-teal-400 transition-all duration-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      )}

      {/* Artistic Styles */}
      <div className="space-y-1.5">
        <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Estilo artístico
        </span>
        <div className="flex flex-wrap gap-1.5">
          {AI_IMAGE_STYLES.map((item) => {
            const active = style === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={isGenerating}
                title={item.hint}
                onClick={() => onChangeStyle(item.id)}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                  active
                    ? 'bg-violet-600 border-violet-500 text-white shadow-xs'
                    : 'bg-white dark:bg-[#040712] border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300 hover:border-violet-400/50'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Format, Resolution, Quantity & Reference Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {/* Format */}
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Proporção
          </span>
          <div className="grid grid-cols-3 gap-1">
            {AI_IMAGE_FORMATS.map((fmt) => {
              const active = aspectRatio === fmt.id;
              return (
                <button
                  key={fmt.id}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => onChangeAspectRatio(fmt.id)}
                  className={`min-h-[34px] px-1.5 rounded-lg text-[11px] font-medium border transition-colors truncate ${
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

        {/* Resolution */}
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Resolução
          </span>
          <div className="grid grid-cols-4 gap-1">
            {AI_IMAGE_RESOLUTIONS.map((resOpt) => {
              const active = resolution === resOpt.id;
              return (
                <button
                  key={resOpt.id}
                  type="button"
                  disabled={isGenerating}
                  title={resOpt.label}
                  onClick={() => onChangeResolution(resOpt.id)}
                  className={`min-h-[34px] px-1 rounded-lg text-[11px] font-medium border transition-colors truncate ${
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

        {/* Count */}
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Quantidade
          </span>
          <div className="grid grid-cols-3 gap-1">
            {([1, 2, 4] as AiImageCount[]).map((qty) => {
              const active = count === qty;
              return (
                <button
                  key={qty}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => onChangeCount(qty)}
                  className={`min-h-[34px] rounded-lg text-[11px] font-semibold border transition-colors tabular-nums ${
                    active
                      ? 'bg-violet-600 border-violet-500 text-white'
                      : 'bg-white dark:bg-[#040712] border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300 hover:border-violet-400/50'
                  }`}
                >
                  {qty} {qty === 1 ? 'img' : 'imgs'}
                </button>
              );
            })}
          </div>
        </div>

        {/* Reference Photo Picker + Model Tier / Provider */}
        <div className="space-y-1">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Referência &amp; Motor
          </span>
          <div className="flex items-center gap-1.5">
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
              disabled={isGenerating}
              onClick={() => refFileInput.current?.click()}
              className="flex-1 min-h-[34px] px-2 rounded-lg bg-white dark:bg-[#040712] border border-slate-200 dark:border-white/12 hover:border-teal-400/50 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1 truncate"
            >
              <ImagePlus className="w-3.5 h-3.5 text-teal-500 shrink-0" />
              <span className="truncate">
                {referenceImage ? 'Trocar' : 'Foto ref.'}
              </span>
            </button>
            {availableProviders.length > 1 && onChangeProvider ? (
              <select
                value={provider}
                disabled={isGenerating}
                onChange={(e) => onChangeProvider(e.target.value)}
                aria-label="Motor de geração de imagem"
                className="min-h-[34px] px-2 rounded-lg bg-white dark:bg-[#040712] border border-slate-200 dark:border-white/12 text-[11px] font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:border-violet-500"
              >
                <option value="auto">Auto</option>
                {availableProviders.map((prov) => (
                  <option key={prov} value={prov}>
                    {PROVIDER_LABELS[prov] ?? prov}
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onChangeHighQuality(!highQuality)}
                title="Alternar modo de alta qualidade"
                className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors shrink-0 ${
                  highQuality
                    ? 'bg-teal-500/20 border-teal-400/60 text-teal-700 dark:text-teal-200'
                    : 'bg-white dark:bg-[#040712] border-slate-200 dark:border-white/12 text-slate-600 dark:text-slate-400'
                }`}
              >
                {highQuality ? 'HD Pro' : 'Rápido'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Reference Photo Preview & Mandatory Permissions/Rights Confirmation */}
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
                  Referência: {referenceImage.name}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Descreve em cima a transformação pretendida
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onRemoveReferenceImage}
              aria-label="Remover fotografia de referência"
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
                Confirmo que possuo os direitos ou permissão para transformar esta imagem e que respeito a privacidade e direitos de autor.
              </span>
            </span>
          </label>
          {!rightsConfirmed && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 pl-6">
              Marca a confirmação acima para ativar o botão Gerar imagem.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
