import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  ArrowRight,
  Atom,
  BookOpen,
  Briefcase,
  Calculator,
  CheckCircle2,
  ChevronRight,
  Clock,
  Code2,
  Compass,
  FlaskConical,
  GraduationCap,
  Loader2,
  PenTool,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { getCategoryMeta, STUDY_FOCUS_SUGGESTIONS } from '../data/categories';
import type {
  CategoryId,
  StudentLevel,
  StudyModule,
  StudyRoadmap,
  StudySubtopic,
} from '../types/luc';

interface StudyGuideViewProps {
  user: User;
  categoryId: Exclude<CategoryId, 'general'>;
  preferredLanguage: string;
  initialLevel: StudentLevel;
  initialCustomFocus?: string;
  completedTopicIds: string[];
  onBack: () => void;
  onStartSubtopic: (
    roadmap: StudyRoadmap,
    module: StudyModule,
    subtopic: StudySubtopic
  ) => void;
  onRoadmapLoaded?: (roadmap: StudyRoadmap) => void;
}

const LEVELS: Array<{ id: StudentLevel; label: string; hint: string }> = [
  { id: 'beginner', label: 'Iniciante', hint: 'Base e primeiros passos' },
  { id: 'intermediate', label: 'Intermédio', hint: 'Prática e consolidação' },
  { id: 'advanced', label: 'Avançado', hint: 'Aprofundamento e domínio' },
];

const clientRoadmapCache = new Map<string, StudyRoadmap>();

function getDisciplineIcon(id: Exclude<CategoryId, 'general'>) {
  switch (id) {
    case 'math':
      return Calculator;
    case 'physics':
      return Atom;
    case 'chemistry':
      return FlaskConical;
    case 'programming':
      return Code2;
    case 'writing':
      return PenTool;
    case 'business':
      return Briefcase;
    case 'ebooks':
      return BookOpen;
    case 'studies':
      return GraduationCap;
  }
}

export function StudyGuideView({
  user,
  categoryId,
  preferredLanguage,
  initialLevel,
  initialCustomFocus = '',
  completedTopicIds,
  onBack,
  onStartSubtopic,
  onRoadmapLoaded,
}: StudyGuideViewProps) {
  const [level, setLevel] = useState<StudentLevel>(initialLevel);
  const [appliedFocus, setAppliedFocus] = useState(initialCustomFocus);
  const [focusDraft, setFocusDraft] = useState(initialCustomFocus);
  const [roadmap, setRoadmap] = useState<StudyRoadmap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const onRoadmapLoadedRef = useRef(onRoadmapLoaded);
  useEffect(() => {
    onRoadmapLoadedRef.current = onRoadmapLoaded;
  }, [onRoadmapLoaded]);

  useEffect(() => {
    setAppliedFocus(initialCustomFocus);
    setFocusDraft(initialCustomFocus);
  }, [categoryId, initialCustomFocus]);

  useEffect(() => {
    setLevel(initialLevel);
  }, [initialLevel]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(new Error('timeout')), 14_500);

    const cacheKey = `${categoryId}::${level}::${appliedFocus.trim().toLowerCase()}::${preferredLanguage}`;
    const cached = reloadNonce === 0 ? clientRoadmapCache.get(cacheKey) : undefined;
    if (cached) {
      window.clearTimeout(timeoutId);
      setRoadmap(cached);
      setLoading(false);
      setError(null);
      onRoadmapLoadedRef.current?.(cached);
      return;
    }

    const fetchRoadmap = async () => {
      setLoading(true);
      setError(null);
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/study-roadmap', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            categoryId,
            level,
            customFocus: appliedFocus.trim() || undefined,
            preferredLanguage,
          }),
        });

        const payload = (await res.json()) as StudyRoadmap & {
          error?: string;
          errorCode?: string;
          retryAfterSeconds?: number;
        };
        if (!res.ok) {
          const waitHint =
            payload.errorCode === 'quota' &&
            typeof payload.retryAfterSeconds === 'number' &&
            payload.retryAfterSeconds > 0 &&
            !(payload.error || '').includes(`${payload.retryAfterSeconds}`)
              ? ` Tenta novamente dentro de ${payload.retryAfterSeconds}s.`
              : '';
          throw new Error(
            (payload.error ||
              'Estamos a fazer uma pequena pausa técnica ao preparar o roteiro. Tenta novamente em instantes.') +
              waitHint
          );
        }

        if (cancelled) return;
        clientRoadmapCache.set(cacheKey, payload);
        setRoadmap(payload);
        setLoading(false);
        onRoadmapLoadedRef.current?.(payload);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === 'AbortError') {
          setLoading(false);
          setError('O pedido demorou mais do que o esperado. Tenta novamente dentro de instantes.');
          return;
        }
        setLoading(false);
        setError(
          err instanceof Error
            ? err.message
            : 'Estamos a fazer uma pequena pausa técnica. Tenta novamente dentro de instantes.'
        );
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    void fetchRoadmap();

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [user, categoryId, level, appliedFocus, preferredLanguage, reloadNonce]);

  const categoryMeta = getCategoryMeta(categoryId);
  const Icon = getDisciplineIcon(categoryId);
  const quickSuggestions = STUDY_FOCUS_SUGGESTIONS[categoryId] ?? [];

  const handleApplyFocus = (nextFocus: string) => {
    const trimmed = nextFocus.trim();
    setFocusDraft(trimmed);
    setAppliedFocus(trimmed);
  };

  const findModuleAndSubtopic = (
    subtopicId: string
  ): { module: StudyModule; subtopic: StudySubtopic } | null => {
    if (!roadmap) return null;
    for (const mod of roadmap.modules) {
      const sub = mod.subtopics.find((s) => s.id === subtopicId);
      if (sub) return { module: mod, subtopic: sub };
    }
    const firstMod = roadmap.modules[0];
    const firstSub = firstMod?.subtopics[0];
    if (firstMod && firstSub) return { module: firstMod, subtopic: firstSub };
    return null;
  };

  const recommendedMatch = roadmap
    ? findModuleAndSubtopic(roadmap.recommendedStart.subtopicId)
    : null;

  const totalSubtopics =
    roadmap?.modules.reduce((acc, m) => acc + m.subtopics.length, 0) ?? 0;

  return (
    <div className="w-full max-w-6xl xl:max-w-[1240px] mx-auto px-3 sm:px-5 lg:px-7 py-5 sm:py-7 space-y-6 luc-animate-in">
      {/* Top Navigation & Discipline Identity */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-3 -ml-1 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/5 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            <span>Voltar às áreas</span>
          </button>

          <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            Orientação de estudos
          </span>
        </div>

        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-white dark:bg-[#0D142B] border border-teal-500/35 dark:border-teal-400/30 flex items-center justify-center shrink-0 text-teal-600 dark:text-teal-400">
            <Icon className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight text-balance">
              {roadmap?.disciplineTitle || categoryMeta.title}
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {categoryMeta.description}
              {roadmap ? ` · ${roadmap.modules.length} módulos · ${totalSubtopics} temas` : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Level Selector + Custom Discipline/Topic Focus */}
      <section
        aria-label="Personalização do nível e foco de estudo"
        className="rounded-2xl bg-white dark:bg-[#0B1124] border border-slate-200 dark:border-white/10 p-4 space-y-4 shadow-xs dark:shadow-none"
      >
        <div>
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
            Nível do estudante
          </p>
          <div
            role="group"
            aria-label="Selecionar nível do estudante"
            className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#050814] border border-slate-200 dark:border-white/8"
          >
            {LEVELS.map((item) => {
              const isActive = level === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLevel(item.id)}
                  className={`min-h-[44px] px-2.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-all flex flex-col items-center justify-center text-center whitespace-nowrap ${
                    isActive
                      ? 'bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-md shadow-violet-950/30'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/5'
                  }`}
                >
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Specific subject/topic customizer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleApplyFocus(focusDraft);
          }}
          className="space-y-2.5"
        >
          <label
            htmlFor="study-focus-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Disciplina ou tema específico (opcional)
          </label>
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="study-focus-input"
                type="text"
                value={focusDraft}
                onChange={(e) => setFocusDraft(e.target.value)}
                maxLength={80}
                placeholder={
                  categoryId === 'ebooks'
                    ? 'Ex: Ebook de Finanças, História, Guia Prático...'
                    : categoryId === 'studies'
                      ? 'Ex: Biologia, História, Economia, Inglês...'
                      : `Ex: Focar num tópico de ${categoryMeta.title}...`
                }
                className="w-full min-h-[44px] pl-9 pr-9 py-2 rounded-xl bg-slate-50 dark:bg-[#050814] border border-slate-300 dark:border-white/12 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-500"
              />
              {focusDraft && (
                <button
                  type="button"
                  onClick={() => handleApplyFocus('')}
                  aria-label="Limpar tema específico"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] px-4 rounded-xl bg-teal-600/10 dark:bg-[#131C3A] hover:bg-teal-600/20 dark:hover:bg-[#1B2750] border border-teal-500/35 text-xs sm:text-sm font-medium text-teal-700 dark:text-teal-300 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              Adaptar
            </button>
          </div>

          {quickSuggestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {quickSuggestions.map((suggestion) => {
                const isSelected =
                  appliedFocus.toLowerCase() === suggestion.toLowerCase();
                return (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() =>
                      handleApplyFocus(isSelected ? '' : suggestion)
                    }
                    className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium transition-colors border whitespace-nowrap ${
                      isSelected
                        ? 'bg-teal-500/15 border-teal-500/50 text-teal-800 dark:text-teal-200'
                        : 'bg-slate-100 dark:bg-[#070B19] border-slate-200 dark:border-white/8 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-white/20'
                    }`}
                  >
                    {suggestion}
                  </button>
                );
              })}
            </div>
          )}
        </form>
      </section>

      {/* Loading State */}
      {loading && (
        <div className="rounded-2xl bg-white dark:bg-[#0B1124] border border-slate-200 dark:border-white/10 p-6 sm:p-8 text-center space-y-3">
          <Loader2 className="w-6 h-6 animate-spin text-teal-500 dark:text-teal-400 mx-auto" />
          <div className="space-y-1">
            <p className="text-sm sm:text-base font-medium text-slate-900 dark:text-white">
              A organizar roteiro inteligente de {appliedFocus || categoryMeta.title}...
            </p>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              O LUC AI está a estruturar temas do básico ao avançado para o nível{' '}
              {LEVELS.find((l) => l.id === level)?.label}.
            </p>
          </div>
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-4 text-xs sm:text-sm text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="shrink-0 min-h-[40px] px-3.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 text-xs font-medium inline-flex items-center gap-1.5 self-start sm:self-auto"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Tentar novamente</span>
          </button>
        </div>
      )}

      {/* Loaded Roadmap Content */}
      {!loading && !error && roadmap && (
        <>
          {/* Recommended Starting Point Card ("Por onde começar") */}
          <section
            aria-label="Por onde começar"
            className="rounded-2xl bg-white dark:bg-[#0D142B] border border-teal-500/40 dark:border-teal-400/35 p-4 sm:p-5 space-y-4 shadow-md dark:shadow-lg dark:shadow-violet-950/20"
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-500/25 flex items-center justify-center shrink-0 text-teal-600 dark:text-teal-400 mt-0.5">
                <Compass className="w-4 h-4" />
              </div>
              <div className="min-w-0 space-y-1.5">
                <p className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                  Recomendado para começar · Nível {roadmap.levelLabel}
                </p>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-snug">
                  {roadmap.recommendedStart.title}
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {roadmap.recommendedStart.reason}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed pt-1 border-t border-slate-200 dark:border-white/8">
                  {roadmap.mentorSummary}
                </p>
              </div>
            </div>

            {recommendedMatch && (
              <button
                type="button"
                onClick={() =>
                  onStartSubtopic(
                    roadmap,
                    recommendedMatch.module,
                    recommendedMatch.subtopic
                  )
                }
                className="w-full sm:w-auto min-h-[46px] px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white text-sm font-semibold shadow-lg shadow-violet-950/30 transition-all active:scale-[0.99] inline-flex items-center justify-center gap-2"
              >
                <span>Começar por este tema</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            )}
          </section>

          {/* Progressive Logical Sequence Modules */}
          <section aria-label="Sequência lógica de aprendizagem" className="space-y-4">
            <div className="flex items-center justify-between gap-2 px-1">
              <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                Sequência lógica do básico ao avançado
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                {totalSubtopics} temas
              </span>
            </div>

            <div className="space-y-4">
              {roadmap.modules.map((mod) => (
                <div
                  key={mod.id}
                  className="rounded-2xl bg-white dark:bg-[#0B1124] border border-slate-200 dark:border-white/10 overflow-hidden shadow-xs dark:shadow-none"
                >
                  <div className="px-4 py-3.5 border-b border-slate-200 dark:border-white/8 bg-slate-50 dark:bg-[#0D142B]/60">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
                      <span className="font-mono font-semibold text-teal-600 dark:text-teal-400 tabular-nums">
                        {String(mod.order).padStart(2, '0')}.
                      </span>
                      <span>{mod.stage}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {mod.subtopics.length}{' '}
                        {mod.subtopics.length === 1 ? 'tema' : 'temas'}
                      </span>
                    </div>
                    <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                      {mod.title}
                    </h3>
                    <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {mod.description}
                    </p>
                  </div>

                  <div className="divide-y divide-slate-200 dark:divide-white/6">
                    {mod.subtopics.map((sub, subIdx) => {
                      const isRecommended =
                        sub.id === roadmap.recommendedStart.subtopicId;
                      const isCompleted = completedTopicIds.includes(sub.id);

                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => onStartSubtopic(roadmap, mod, sub)}
                          className="w-full text-left px-4 py-3.5 hover:bg-slate-50 dark:hover:bg-[#121B38] active:bg-slate-100 dark:active:bg-[#162042] transition-colors flex items-center gap-3 min-h-[60px] group"
                        >
                          <div className="shrink-0 w-7 h-7 rounded-lg bg-slate-100 dark:bg-[#050814] border border-slate-200 dark:border-white/10 flex items-center justify-center text-xs font-mono tabular-nums">
                            {isCompleted ? (
                              <CheckCircle2 className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                            ) : (
                              <span className="text-slate-700 dark:text-slate-300">
                                {mod.order}.{subIdx + 1}
                              </span>
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-baseline justify-between gap-2">
                              <p className="text-sm font-medium text-slate-900 dark:text-white group-hover:text-teal-700 dark:group-hover:text-teal-200 transition-colors">
                                {sub.title}
                              </p>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                              {sub.description}
                            </p>
                            <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Clock className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                                {sub.estimatedMinutes} min
                              </span>
                              {isRecommended && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-teal-700 dark:text-teal-400 font-medium">
                                    Recomendado para iniciar
                                  </span>
                                </>
                              )}
                              {isCompleted && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-violet-700 dark:text-violet-300 font-medium">
                                    Estudado
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <ChevronRight className="w-4 h-4 text-slate-400 dark:text-slate-500 group-hover:text-teal-600 dark:group-hover:text-teal-400 shrink-0 transition-colors" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
