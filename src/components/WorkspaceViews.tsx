import React, { useEffect, useMemo, useState } from 'react';
import {
  Atom,
  BookOpen,
  Briefcase,
  Calculator,
  ChevronRight,
  Code2,
  FileCode2,
  Film,
  FlaskConical,
  FolderOpen,
  GraduationCap,
  Image as ImageIcon,
  MessageSquare,
  Paperclip,
  PenTool,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { FEATURE_CARDS } from '../data/categories';
import {
  deleteAiImageBatch,
  listUserAiImageBatches,
  subscribeAiImageHistory,
} from '../lib/imageHistoryStore';
import { getCachedMessages } from '../lib/localCache';
import {
  deleteAiVideo,
  listUserAiVideos,
  subscribeAiVideoHistory,
} from '../lib/videoHistoryStore';
import {
  AI_IMAGE_STYLES,
  type AiImageStyleId,
  type CategoryId,
  type ChatMessage,
  type Conversation,
  type FirestoreGeneratedImageRecord,
  type GeneratedAiImageBatch,
  type GeneratedAiImageItem,
  type GeneratedAiVideoRecord,
  type GeneratedVisual,
} from '../types/luc';
import { GeneratedImagesCard } from './GeneratedImagesCard';
import { GeneratedVideoCard } from './GeneratedVideoCard';
import { VisualDiagramCard } from './VisualDiagramCard';

function extractVisualsFromContent(content: string): GeneratedVisual[] {
  const regex = /```luc-image\s*\n([\s\S]*?)```/g;
  const visuals: GeneratedVisual[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    try {
      const parsed = JSON.parse(match[1]) as GeneratedVisual;
      if (parsed && typeof parsed.svg === 'string' && parsed.svg.includes('<svg')) {
        visuals.push(parsed);
      }
    } catch {
      // Ignore malformed visual blocks
    }
  }
  return visuals;
}

function getStudyIcon(id: Exclude<CategoryId, 'general'>) {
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

interface StudiesHubModalProps {
  isOpen: boolean;
  completedTopicIds: string[];
  onSelectStudyCategory: (categoryId: Exclude<CategoryId, 'general'>) => void;
  onClose: () => void;
}

export function StudiesHubModal({
  isOpen,
  completedTopicIds,
  onSelectStudyCategory,
  onClose,
}: StudiesHubModalProps) {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Centro de Estudos LUC AI"
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-xs luc-backdrop-in"
      onClick={onClose}
    >
      <div
        className="w-full h-dvh sm:h-auto sm:max-h-[84vh] sm:max-w-3xl sm:rounded-2xl bg-white dark:bg-[#080D1F] border-0 sm:border border-slate-200 dark:border-white/12 shadow-2xl flex flex-col overflow-hidden luc-animate-in"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="shrink-0 px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-[#0B1228] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-violet-600/20 to-teal-500/20 border border-violet-500/30 flex items-center justify-center text-teal-600 dark:text-teal-300 shrink-0">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                Estudos e Roteiros Inteligentes
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {completedTopicIds.length > 0
                  ? `${completedTopicIds.length} ${completedTopicIds.length === 1 ? 'tema concluído' : 'temas concluídos'} · Escolhe uma disciplina`
                  : 'Escolhe uma disciplina para gerar o teu plano passo a passo'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar centro de estudos"
            className="min-w-[44px] min-h-[44px] rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10 flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {FEATURE_CARDS.map((card) => {
              const Icon = getStudyIcon(card.id);
              const isTurquoise = card.accentType === 'turquoise';
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => {
                    onSelectStudyCategory(card.id);
                    onClose();
                  }}
                  className="group text-left rounded-2xl p-4 bg-slate-50 dark:bg-[#0D152E] hover:bg-slate-100 dark:hover:bg-[#131E40] border border-slate-200 dark:border-white/10 hover:border-violet-500/45 transition-all flex items-center gap-3.5 min-h-[76px]"
                >
                  <div
                    className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                      isTurquoise
                        ? 'bg-teal-500/12 border-teal-500/30 text-teal-600 dark:text-teal-300'
                        : 'bg-violet-500/12 border-violet-500/30 text-violet-600 dark:text-violet-300'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white group-hover:text-teal-700 dark:group-hover:text-teal-300 transition-colors">
                      {card.title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1 mt-0.5">
                      {card.description}
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-teal-500 shrink-0 transition-colors" />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

interface LibraryModalProps {
  isOpen: boolean;
  uid: string;
  conversations: Conversation[];
  activeMessagesMap: Record<string, ChatMessage[]>;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onClose: () => void;
}

type LibraryFilter = 'all' | 'code' | 'attachments' | 'studies';

export function LibraryModal({
  isOpen,
  uid,
  conversations,
  activeMessagesMap,
  onSelectConversation,
  onNewConversation,
  onClose,
}: LibraryModalProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>('all');

  const libraryEntries = useMemo(() => {
    if (!isOpen) return [];
    const q = search.trim().toLowerCase();

    return conversations
      .map((conv) => {
        const msgs = activeMessagesMap[conv.id] ?? getCachedMessages(uid, conv.id);
        const hasCode = msgs.some((m) => /```[a-z0-9]*/i.test(m.content) && !m.content.includes('```luc-image'));
        const hasAttachments = msgs.some(
          (m) => /^\[Anexos:/im.test(m.content) || m.content.includes('```luc-user-images')
        );
        const isStudy = conv.categoryId !== 'general';
        const lastModelMsg = [...msgs].reverse().find((m) => m.role === 'model');
        const preview = lastModelMsg
          ? lastModelMsg.content
              .replace(/```luc-user-images[\s\S]*?```/g, '[Imagem enviada]')
              .replace(/```luc-image[\s\S]*?```/g, '[Diagrama gerado]')
              .replace(/[#*`>]/g, '')
              .trim()
              .slice(0, 140)
          : '';
        return {
          conv,
          msgsCount: Math.max(conv.messageCount, msgs.length),
          hasCode,
          hasAttachments,
          isStudy,
          preview,
          searchableText: `${conv.title} ${preview}`.toLowerCase(),
        };
      })
      .filter((entry) => {
        if (filter === 'code' && !entry.hasCode) return false;
        if (filter === 'attachments' && !entry.hasAttachments) return false;
        if (filter === 'studies' && !entry.isStudy) return false;
        if (q && !entry.searchableText.includes(q)) return false;
        return true;
      });
  }, [isOpen, uid, conversations, activeMessagesMap, search, filter]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Biblioteca de conversas e notas"
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-xs luc-backdrop-in"
      onClick={onClose}
    >
      <div
        className="w-full h-dvh sm:h-[min(85vh,680px)] sm:max-w-3xl sm:rounded-2xl bg-white dark:bg-[#080D1F] border-0 sm:border border-slate-200 dark:border-white/12 shadow-2xl flex flex-col overflow-hidden luc-animate-in"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="shrink-0 px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-[#0B1228] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-600 dark:text-violet-300 shrink-0">
              <FolderOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                Biblioteca
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Pesquisa e organiza as tuas conversas, códigos, anexos e estudos guardados
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar biblioteca"
            className="min-w-[44px] min-h-[44px] rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10 flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Search & Filter Bar */}
        <div className="shrink-0 px-4 sm:px-6 py-3 border-b border-slate-200 dark:border-white/8 bg-white dark:bg-[#080D1F] space-y-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pesquisar na tua biblioteca por título ou conteúdo..."
              className="w-full min-h-[42px] pl-10 pr-9 rounded-xl bg-slate-100 dark:bg-[#050814] border border-slate-200 dark:border-white/10 text-sm text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Limpar pesquisa"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: 'Tudo' },
                { id: 'studies', label: 'Estudos' },
                { id: 'code', label: 'Com código' },
                { id: 'attachments', label: 'Com anexos' },
              ] as Array<{ id: LibraryFilter; label: string }>
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium border transition-colors ${
                  filter === item.id
                    ? 'bg-violet-600 border-violet-500 text-white'
                    : 'bg-slate-100 dark:bg-[#0D142B] border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:border-violet-400/40'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-2.5">
          {libraryEntries.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <MessageSquare className="w-8 h-8 text-slate-400 dark:text-slate-600 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  {conversations.length === 0
                    ? 'A tua biblioteca ainda está vazia'
                    : 'Nenhum item encontrado com este filtro'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  As conversas, estudos, trechos de código e ficheiros que explorares aparecem automaticamente aqui.
                </p>
              </div>
              {conversations.length === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onNewConversation();
                    onClose();
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 text-white text-xs font-semibold inline-flex items-center gap-2"
                >
                  <span>Iniciar conversa</span>
                </button>
              )}
            </div>
          ) : (
            libraryEntries.map(({ conv, msgsCount, hasCode, hasAttachments, isStudy, preview }) => (
              <button
                key={conv.id}
                type="button"
                onClick={() => {
                  onSelectConversation(conv.id);
                  onClose();
                }}
                className="w-full text-left rounded-2xl p-3.5 bg-slate-50 dark:bg-[#0D142B] hover:bg-slate-100 dark:hover:bg-[#131D3D] border border-slate-200 dark:border-white/10 hover:border-teal-500/40 transition-all flex items-start justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {conv.title}
                    </p>
                    {isStudy && (
                      <span className="px-2 py-0.5 rounded-md bg-teal-500/15 text-teal-700 dark:text-teal-300 text-[10px] font-medium">
                        Estudo
                      </span>
                    )}
                    {hasCode && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-700 dark:text-violet-300 text-[10px] font-medium">
                        <FileCode2 className="w-3 h-3" />
                        Código
                      </span>
                    )}
                    {hasAttachments && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-700 dark:text-sky-300 text-[10px] font-medium">
                        <Paperclip className="w-3 h-3" />
                        Anexo
                      </span>
                    )}
                  </div>
                  {preview && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                      {preview}
                    </p>
                  )}
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  {msgsCount} msgs
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

interface ImagesGalleryModalProps {
  isOpen: boolean;
  uid: string;
  conversations: Conversation[];
  activeMessagesMap: Record<string, ChatMessage[]>;
  cloudImageRecords?: FirestoreGeneratedImageRecord[];
  onDeleteCloudImageRecord?: (batchId: string) => void;
  onSelectConversation: (id: string) => void;
  onStartImageCreation: () => void;
  onUseImageAsReference?: (item: GeneratedAiImageItem, prompt: string) => void;
  onClose: () => void;
}

interface UnifiedAiImageGalleryEntry {
  id: string;
  prompt: string;
  style: string;
  createdAt: number;
  conversationId?: string;
  count: number;
  localBatch?: GeneratedAiImageBatch;
  cloudRecord?: FirestoreGeneratedImageRecord;
}

export function ImagesGalleryModal({
  isOpen,
  uid,
  conversations,
  activeMessagesMap,
  cloudImageRecords = [],
  onDeleteCloudImageRecord,
  onSelectConversation,
  onStartImageCreation,
  onUseImageAsReference,
  onClose,
}: ImagesGalleryModalProps) {
  const [activeTab, setActiveTab] = useState<'ai' | 'diagrams'>('ai');
  const [aiBatches, setAiBatches] = useState<GeneratedAiImageBatch[]>([]);
  const [loadingAi, setLoadingAi] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [styleFilter, setStyleFilter] = useState<'all' | AiImageStyleId>('all');
  const [deletedBatchIds, setDeletedBatchIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!isOpen || !uid) return;
    let cancelled = false;
    const refresh = async () => {
      setLoadingAi(true);
      const list = await listUserAiImageBatches(uid);
      if (!cancelled) {
        setAiBatches(list);
        setLoadingAi(false);
      }
    };
    void refresh();
    const unsub = subscribeAiImageHistory((changedUid) => {
      if (changedUid === uid) {
        void refresh();
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [isOpen, uid]);

  const unifiedAiEntries = useMemo<UnifiedAiImageGalleryEntry[]>(() => {
    const map = new Map<string, UnifiedAiImageGalleryEntry>();

    for (const cloud of cloudImageRecords) {
      map.set(cloud.id, {
        id: cloud.id,
        prompt: cloud.prompt,
        style: cloud.style,
        createdAt: cloud.createdAt?.toMillis?.() ?? Date.now(),
        conversationId: cloud.conversationId,
        count: Math.max(1, cloud.imageUrls?.length ?? 1),
        cloudRecord: cloud,
      });
    }

    for (const batch of aiBatches) {
      const existing = map.get(batch.batchId);
      map.set(batch.batchId, {
        id: batch.batchId,
        prompt: batch.prompt,
        style: batch.style,
        createdAt: batch.createdAt,
        conversationId: batch.conversationId ?? existing?.conversationId,
        count: Math.max(batch.images.length, existing?.count ?? 0),
        localBatch: batch,
        cloudRecord: existing?.cloudRecord,
      });
    }

    return Array.from(map.values())
      .filter((entry) => !deletedBatchIds.has(entry.id))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [aiBatches, cloudImageRecords, deletedBatchIds]);

  const filteredAiEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedAiEntries.filter((entry) => {
      if (styleFilter !== 'all' && entry.style !== styleFilter) return false;
      if (q && !entry.prompt.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [unifiedAiEntries, searchQuery, styleFilter]);

  const diagramItems = useMemo(() => {
    if (!isOpen) return [];
    const items: Array<{
      key: string;
      conversationId: string;
      conversationTitle: string;
      visual: GeneratedVisual;
    }> = [];

    for (const conv of conversations) {
      const msgs = activeMessagesMap[conv.id] ?? getCachedMessages(uid, conv.id);
      for (const msg of msgs) {
        if (msg.role !== 'model') continue;
        const visuals = extractVisualsFromContent(msg.content);
        visuals.forEach((visual, idx) => {
          items.push({
            key: `${conv.id}_${msg.id}_${idx}`,
            conversationId: conv.id,
            conversationTitle: conv.title,
            visual,
          });
        });
      }
    }
    return items;
  }, [isOpen, uid, conversations, activeMessagesMap]);

  if (!isOpen) return null;

  const totalAiImagesCount = unifiedAiEntries.reduce((sum, e) => sum + e.count, 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Galeria e Histórico de Imagens do LUC AI"
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-xs luc-backdrop-in"
      onClick={onClose}
    >
      <div
        className="w-full h-dvh sm:h-[min(88vh,740px)] sm:max-w-4xl sm:rounded-2xl bg-white dark:bg-[#080D1F] border-0 sm:border border-slate-200 dark:border-white/12 shadow-2xl flex flex-col overflow-hidden luc-animate-in"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="shrink-0 px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-[#0B1228] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-600 dark:text-teal-300 shrink-0">
              <ImageIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                Histórico de Imagens
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {totalAiImagesCount > 0
                  ? `${totalAiImagesCount} ${totalAiImagesCount === 1 ? 'imagem IA gerada' : 'imagens IA geradas'} · ${diagramItems.length} diagramas`
                  : 'Gera imagens fotorrealistas, arte digital e diagramas com o LUC AI'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onStartImageCreation();
                onClose();
              }}
              className="min-h-[40px] px-3.5 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span className="hidden xs:inline">Gerar imagem</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar galeria de imagens"
              className="min-w-[44px] min-h-[44px] rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10 flex items-center justify-center transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Sub-tabs & Search */}
        <div className="shrink-0 px-4 sm:px-6 py-3 border-b border-slate-200 dark:border-white/8 bg-white dark:bg-[#080D1F] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTab('ai')}
                className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold border transition-colors ${
                  activeTab === 'ai'
                    ? 'bg-violet-600 border-violet-500 text-white'
                    : 'bg-slate-100 dark:bg-[#0D142B] border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
                }`}
              >
                Imagens IA ({totalAiImagesCount})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('diagrams')}
                className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold border transition-colors ${
                  activeTab === 'diagrams'
                    ? 'bg-teal-600 border-teal-500 text-white'
                    : 'bg-slate-100 dark:bg-[#0D142B] border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
                }`}
              >
                Diagramas Educativos ({diagramItems.length})
              </button>
            </div>
          </div>

          {activeTab === 'ai' && unifiedAiEntries.length > 0 && (
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Pesquisar no histórico por descrição..."
                  className="w-full min-h-[38px] pl-9 pr-8 rounded-xl bg-slate-100 dark:bg-[#050814] border border-slate-200 dark:border-white/10 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                />
              </div>
              <select
                value={styleFilter}
                onChange={(e) => setStyleFilter(e.target.value as 'all' | AiImageStyleId)}
                aria-label="Filtrar por estilo"
                className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-[#050814] border border-slate-200 dark:border-white/10 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-violet-500"
              >
                <option value="all">Todos os estilos</option>
                {AI_IMAGE_STYLES.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {activeTab === 'ai' ? (
            loadingAi && unifiedAiEntries.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                A carregar histórico de imagens...
              </div>
            ) : filteredAiEntries.length === 0 ? (
              <div className="py-12 text-center space-y-3.5">
                <div className="w-14 h-14 rounded-2xl bg-violet-500/12 border border-violet-500/25 flex items-center justify-center text-violet-500 dark:text-violet-300 mx-auto">
                  <Sparkles className="w-7 h-7" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                    {unifiedAiEntries.length === 0
                      ? 'Ainda não tens imagens geradas com IA'
                      : 'Nenhuma imagem corresponde à tua pesquisa'}
                  </p>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                    Abre o Estúdio de Imagens IA no chat para gerar fotografias realistas, arte digital ou transformar uma foto tua.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onStartImageCreation();
                    onClose();
                  }}
                  className="min-h-[44px] px-5 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white text-sm font-semibold inline-flex items-center gap-2 shadow-lg shadow-violet-950/30"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Gerar primeira imagem</span>
                </button>
              </div>
            ) : (
              <div className="space-y-5">
                {filteredAiEntries.map((entry) => (
                  <div key={entry.id} className="space-y-1">
                    <div className="flex items-center justify-between px-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        {new Date(entry.createdAt).toLocaleString('pt-PT', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {entry.conversationId && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectConversation(entry.conversationId!);
                            onClose();
                          }}
                          className="text-teal-600 dark:text-teal-400 hover:underline font-medium"
                        >
                          Abrir conversa
                        </button>
                      )}
                    </div>
                    <GeneratedImagesCard
                      uid={uid}
                      batch={entry.localBatch}
                      cloudRecord={entry.cloudRecord}
                      onDeleteBatch={(id) => {
                        setDeletedBatchIds((prev) => {
                          const next = new Set(prev);
                          next.add(id);
                          return next;
                        });
                        void deleteAiImageBatch(uid, id);
                        onDeleteCloudImageRecord?.(id);
                      }}
                      onUseAsReference={
                        onUseImageAsReference
                          ? (item, p) => {
                              onUseImageAsReference(item, p);
                              onClose();
                            }
                          : undefined
                      }
                    />
                  </div>
                ))}
              </div>
            )
          ) : diagramItems.length === 0 ? (
            <div className="py-12 text-center space-y-3.5">
              <div className="w-14 h-14 rounded-2xl bg-teal-500/12 border border-teal-500/25 flex items-center justify-center text-teal-500 dark:text-teal-300 mx-auto">
                <ImageIcon className="w-7 h-7" />
              </div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Nenhum diagrama educativo guardado nesta sessão
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                Clica em &ldquo;Ilustrar&rdquo; em qualquer resposta do LUC AI para gerar esquemas e diagramas explicativos.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {diagramItems.map((item) => (
                <div key={item.key} className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {item.conversationTitle}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(item.conversationId);
                        onClose();
                      }}
                      className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline shrink-0 ml-2"
                    >
                      Abrir conversa
                    </button>
                  </div>
                  <VisualDiagramCard visual={item.visual} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface VideosSectionModalProps {
  isOpen: boolean;
  uid: string;
  onSelectConversation: (id: string) => void;
  onStartVideoCreation: () => void;
  onClose: () => void;
}

export function VideosSectionModal({
  isOpen,
  uid,
  onSelectConversation,
  onStartVideoCreation,
  onClose,
}: VideosSectionModalProps) {
  const [videos, setVideos] = useState<GeneratedAiVideoRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!isOpen || !uid) return;
    let cancelled = false;
    const refresh = async () => {
      setLoading(true);
      const list = await listUserAiVideos(uid);
      if (!cancelled) {
        setVideos(list);
        setLoading(false);
      }
    };
    void refresh();
    const unsub = subscribeAiVideoHistory((changedUid) => {
      if (changedUid === uid) {
        void refresh();
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [isOpen, uid]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return videos;
    return videos.filter((v) => v.prompt.toLowerCase().includes(q));
  }, [videos, searchQuery]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Biblioteca de Vídeos IA do LUC AI"
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-xs luc-backdrop-in"
      onClick={onClose}
    >
      <div
        className="w-full h-dvh sm:h-[min(88vh,740px)] sm:max-w-4xl sm:rounded-2xl bg-white dark:bg-[#080D1F] border-0 sm:border border-slate-200 dark:border-white/12 shadow-2xl flex flex-col overflow-hidden luc-animate-in"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="shrink-0 px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-[#0B1228] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-600 dark:text-violet-300 shrink-0">
              <Film className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                Biblioteca de Vídeos IA
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {videos.length > 0
                  ? `${videos.length} ${videos.length === 1 ? 'vídeo gerado' : 'vídeos gerados'} nesta biblioteca`
                  : 'Gera vídeos a partir de texto ou anima fotografias com IA'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onStartVideoCreation();
                onClose();
              }}
              className="min-h-[40px] px-3.5 rounded-xl bg-gradient-to-r from-teal-500 via-violet-600 to-purple-600 hover:from-teal-400 hover:to-purple-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Film className="w-4 h-4 shrink-0" />
              <span className="hidden xs:inline">Gerar vídeo</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar biblioteca de vídeos"
              className="min-w-[44px] min-h-[44px] rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10 flex items-center justify-center transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {videos.length > 0 && (
          <div className="shrink-0 px-4 sm:px-6 py-3 border-b border-slate-200 dark:border-white/8 bg-white dark:bg-[#080D1F]">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Pesquisar vídeos por descrição..."
                className="w-full min-h-[38px] pl-9 pr-8 rounded-xl bg-slate-100 dark:bg-[#050814] border border-slate-200 dark:border-white/10 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-teal-500"
              />
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {loading && videos.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              A carregar vídeos guardados...
            </div>
          ) : filteredVideos.length === 0 ? (
            <div className="py-12 text-center space-y-3.5">
              <div className="w-14 h-14 rounded-2xl bg-teal-500/12 border border-teal-500/25 flex items-center justify-center text-teal-500 dark:text-teal-300 mx-auto">
                <Film className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <p className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                  {videos.length === 0
                    ? 'Ainda não tens vídeos gerados com IA'
                    : 'Nenhum vídeo corresponde à tua pesquisa'}
                </p>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                  Abre o Estúdio de Vídeos IA para criar cenas cinematográficas ou dar movimento a uma imagem.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onStartVideoCreation();
                  onClose();
                }}
                className="min-h-[44px] px-5 rounded-xl bg-gradient-to-r from-teal-500 via-violet-600 to-purple-600 hover:from-teal-400 hover:to-purple-500 text-white text-sm font-semibold inline-flex items-center gap-2 shadow-lg shadow-teal-950/30"
              >
                <Film className="w-4 h-4" />
                <span>Criar primeiro vídeo</span>
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {filteredVideos.map((vid) => (
                <div key={vid.videoId} className="space-y-1">
                  <div className="flex items-center justify-between px-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      {new Date(vid.createdAt).toLocaleString('pt-PT', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {vid.conversationId && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectConversation(vid.conversationId!);
                          onClose();
                        }}
                        className="text-teal-600 dark:text-teal-400 hover:underline font-medium"
                      >
                        Abrir conversa
                      </button>
                    )}
                  </div>
                  <GeneratedVideoCard
                    uid={uid}
                    record={vid}
                    onDelete={(id) => void deleteAiVideo(uid, id)}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
