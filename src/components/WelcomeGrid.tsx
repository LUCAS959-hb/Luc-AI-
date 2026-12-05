import React from 'react';
import {
  Atom,
  BookOpen,
  Briefcase,
  Calculator,
  ChevronRight,
  Code2,
  Film,
  FlaskConical,
  GraduationCap,
  Languages,
  PenTool,
  Sparkles,
} from 'lucide-react';
import { getUiStrings } from '../lib/i18n';
import type { CategoryId, PreferredLanguage } from '../types/luc';
import { LucLogo } from './LucLogo';

interface WelcomeGridProps {
  userName: string;
  activeCategoryId: CategoryId;
  preferredLanguage?: PreferredLanguage;
  onSelectCategory: (categoryId: Exclude<CategoryId, 'general'>) => void;
  onStartSuggestion: (
    prompt: string,
    options?: {
      categoryId?: CategoryId;
      imageMode?: boolean;
      videoMode?: boolean;
    }
  ) => void;
  onActivateImageMode: () => void;
  onActivateVideoMode: () => void;
  onStartTranslationFocus: () => void;
}

interface QuickAccessItem {
  id: string;
  label: string;
  hint: string;
  accent: 'violet' | 'turquoise';
  icon: React.ComponentType<{ className?: string }>;
  action: 'category' | 'translation' | 'image' | 'video';
  categoryId?: Exclude<CategoryId, 'general'>;
}

const QUICK_ACCESS_ITEMS: QuickAccessItem[] = [
  {
    id: 'studies',
    label: 'Estudos',
    hint: 'Roteiros guiados',
    accent: 'turquoise',
    icon: GraduationCap,
    action: 'category',
    categoryId: 'studies',
  },
  {
    id: 'programming',
    label: 'Programação',
    hint: 'Código e depuração',
    accent: 'violet',
    icon: Code2,
    action: 'category',
    categoryId: 'programming',
  },
  {
    id: 'math',
    label: 'Matemática',
    hint: 'Passo a passo',
    accent: 'turquoise',
    icon: Calculator,
    action: 'category',
    categoryId: 'math',
  },
  {
    id: 'physics',
    label: 'Física',
    hint: 'Leis e fórmulas',
    accent: 'violet',
    icon: Atom,
    action: 'category',
    categoryId: 'physics',
  },
  {
    id: 'writing',
    label: 'Escrita',
    hint: 'Redações e textos',
    accent: 'violet',
    icon: PenTool,
    action: 'category',
    categoryId: 'writing',
  },
  {
    id: 'translation',
    label: 'Tradução',
    hint: 'PT · EN · ES · FR',
    accent: 'turquoise',
    icon: Languages,
    action: 'translation',
  },
  {
    id: 'image',
    label: 'Gerar imagem IA',
    hint: 'Fotorrealismo e arte',
    accent: 'violet',
    icon: Sparkles,
    action: 'image',
  },
  {
    id: 'video',
    label: 'Gerar vídeo IA',
    hint: 'Texto e imagem em movimento',
    accent: 'turquoise',
    icon: Film,
    action: 'video',
  },
];

interface SuggestionCard {
  id: string;
  title: string;
  description: string;
  prompt: string;
  categoryId: CategoryId;
  imageMode?: boolean;
  videoMode?: boolean;
  accent: 'violet' | 'turquoise';
  icon: React.ComponentType<{ className?: string }>;
}

const SUGGESTION_CARDS: SuggestionCard[] = [
  {
    id: 'sug-study',
    title: 'Plano de estudos inteligente',
    description: 'Cria um plano semanal organizado por prioridades para dominar uma matéria.',
    prompt: 'Cria um plano de estudos semanal prático e eficaz para melhorar as minhas notas em Matemática e Física.',
    categoryId: 'studies',
    accent: 'turquoise',
    icon: BookOpen,
  },
  {
    id: 'sug-code',
    title: 'Explicar e melhorar código',
    description: 'Analisa funções, corrige erros e sugere boas práticas em qualquer linguagem.',
    prompt: 'Explica como estruturar chamadas assíncronas seguras com async/await, tratamento de erros e timeout em TypeScript.',
    categoryId: 'programming',
    accent: 'violet',
    icon: Code2,
  },
  {
    id: 'sug-translate',
    title: 'Traduzir mantendo o tom natural',
    description: 'Traduz textos entre Português, Inglês, Espanhol e Francês com precisão.',
    prompt: 'Ajuda-me a traduzir e adaptar um email profissional de Português para Inglês mantendo um tom claro e educado.',
    categoryId: 'writing',
    accent: 'turquoise',
    icon: Languages,
  },
  {
    id: 'sug-visual',
    title: 'Gerar imagem realista com IA',
    description: 'Cria imagens originais fotorrealistas ou artísticas em vários formatos.',
    prompt: 'Gera uma fotografia realista de uma biblioteca moderna banhada por luz dourada ao pôr do sol com arquitetura contemporânea.',
    categoryId: 'general',
    imageMode: true,
    accent: 'violet',
    icon: Sparkles,
  },
];

export const WelcomeGrid = React.memo(function WelcomeGrid({
  userName,
  activeCategoryId,
  preferredLanguage = 'pt',
  onSelectCategory,
  onStartSuggestion,
  onActivateImageMode,
  onActivateVideoMode,
  onStartTranslationFocus,
}: WelcomeGridProps) {
  const firstName = userName.trim().split(/\s+/)[0] || '';
  const ui = getUiStrings(preferredLanguage);

  return (
    <div className="w-full max-w-5xl xl:max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 py-5 sm:py-8 space-y-6 luc-animate-in">
      {/* Centered Hero Greeting */}
      <div className="text-center pt-2 sm:pt-4">
        <div className="inline-flex items-center justify-center p-3 rounded-2xl bg-[#F4F6FB] dark:bg-[#0B1228] border border-slate-200/80 dark:border-violet-500/25 mb-4 shadow-sm dark:shadow-[0_12px_36px_-10px_rgba(124,58,237,0.35)]">
          <LucLogo size={40} />
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight text-balance">
          {ui.greetingTitle(firstName)}
        </h1>
        <p className="mt-2 text-sm sm:text-[15px] text-slate-600 dark:text-slate-300 max-w-lg mx-auto leading-relaxed">
          {firstName ? `${firstName}, ${ui.greetingSubtitle.charAt(0).toLowerCase()}${ui.greetingSubtitle.slice(1)}` : ui.greetingSubtitle}
        </p>
      </div>

      {/* Quick Access Capabilities */}
      <section aria-label={ui.quickAccessLabel} className="space-y-2.5">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {ui.quickAccessLabel}
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSelectCategory('chemistry')}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-teal-300 transition-colors"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>Química</span>
            </button>
            <span className="text-slate-300 dark:text-white/15">·</span>
            <button
              type="button"
              onClick={() => onSelectCategory('business')}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-teal-300 transition-colors"
            >
              <Briefcase className="w-3.5 h-3.5" />
              <span>Negócios</span>
            </button>
            <span className="text-slate-300 dark:text-white/15">·</span>
            <button
              type="button"
              onClick={() => onSelectCategory('ebooks')}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-violet-300 transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Ebooks</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {QUICK_ACCESS_ITEMS.map((item) => {
            const Icon = item.icon;
            const isSelected = Boolean(item.categoryId && activeCategoryId === item.categoryId);
            const isTurquoise = item.accent === 'turquoise';

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.action === 'category' && item.categoryId) {
                    onSelectCategory(item.categoryId);
                  } else if (item.action === 'image') {
                    onActivateImageMode();
                  } else if (item.action === 'video') {
                    onActivateVideoMode();
                  } else {
                    onStartTranslationFocus();
                  }
                }}
                className={`group text-left rounded-2xl p-3 border transition-all min-h-[76px] flex flex-col justify-between active:scale-[0.985] ${
                  isSelected
                    ? 'bg-[#EEF2FF] dark:bg-[#131D3D] border-indigo-400/70 dark:border-violet-500/60 shadow-xs'
                    : 'bg-[#F8FAFD] dark:bg-[#0A1022] hover:bg-[#F1F4FA] dark:hover:bg-[#0F1733] border-slate-200/80 dark:border-white/9 hover:border-indigo-300 dark:hover:border-violet-400/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                      isTurquoise
                        ? 'bg-teal-500/10 border-teal-500/25 text-teal-600 dark:text-teal-300'
                        : 'bg-indigo-500/10 border-indigo-500/25 text-indigo-600 dark:text-violet-300'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 group-hover:text-indigo-500 dark:group-hover:text-teal-300 transition-colors" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                    {item.label}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {item.hint}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Modern Clickable Prompt Suggestion Cards */}
      <section aria-label={ui.suggestionsLabel} className="space-y-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-0.5">
          {ui.suggestionsLabel}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
          {SUGGESTION_CARDS.map((card) => {
            const Icon = card.icon;
            const isTurquoise = card.accent === 'turquoise';
            return (
              <button
                key={card.id}
                type="button"
                onClick={() =>
                  onStartSuggestion(card.prompt, {
                    categoryId: card.categoryId,
                    imageMode: card.imageMode,
                    videoMode: card.videoMode,
                  })
                }
                className="group text-left rounded-2xl p-3.5 sm:p-4 bg-[#F8FAFD] dark:bg-[#0A1022] hover:bg-[#F1F4FA] dark:hover:bg-[#101938] border border-slate-200/80 dark:border-white/9 hover:border-indigo-300 dark:hover:border-teal-500/40 transition-all flex items-start gap-3 active:scale-[0.99]"
              >
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border mt-0.5 ${
                    isTurquoise
                      ? 'bg-teal-500/10 border-teal-500/25 text-teal-600 dark:text-teal-300'
                      : 'bg-indigo-500/10 border-indigo-500/25 text-indigo-600 dark:text-violet-300'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white group-hover:text-indigo-700 dark:group-hover:text-teal-200 transition-colors">
                      {card.title}
                    </h3>
                    <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-500 dark:group-hover:text-teal-400 shrink-0 transition-colors" />
                  </div>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                    {card.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
});
