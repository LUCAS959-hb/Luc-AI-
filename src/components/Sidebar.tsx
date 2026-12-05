import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  Download,
  Film,
  FolderOpen,
  GraduationCap,
  Image as ImageIcon,
  LogOut,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { getUiStrings } from '../lib/i18n';
import { compareConversationsNewestFirst, getTimestampMillis } from '../lib/localCache';
import type { Conversation, PreferredLanguage } from '../types/luc';
import { LucLogo } from './LucLogo';
import type { SettingsTabId } from './SettingsModal';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  conversations: Conversation[];
  activeConversationId: string | null;
  hasMoreConversations?: boolean;
  loadingMoreConversations?: boolean;
  onLoadMoreConversations?: () => void;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onOpenStudiesHub: () => void;
  onOpenLibrary: () => void;
  onOpenImagesGallery: () => void;
  onOpenVideosGallery: () => void;
  onRenameConversation: (id: string, title: string) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  onTogglePinConversation?: (id: string, pinned: boolean) => Promise<void>;
  onToggleArchiveConversation?: (id: string, archived: boolean) => Promise<void>;
  preferredLanguage: PreferredLanguage;
  userDisplayName: string;
  userEmail?: string;
  userAvatarUrl?: string;
  onOpenSettings: (tab?: SettingsTabId) => void;
  onOpenInstallApp?: () => void;
  onRequestSignOut: () => void;
}

type ConversationFilter = 'active' | 'pinned' | 'archived';

function formatConversationDate(conv: Conversation): string {
  const millis = conv.updatedAt?.toMillis?.() ?? conv.createdAt?.toMillis?.();
  if (!millis) return 'Agora';
  const date = new Date(millis);
  const now = new Date();
  const isSameDay =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (isSameDay) {
    return date.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('pt-PT', { day: '2-digit', month: 'short' });
}

export const Sidebar = React.memo(function Sidebar({
  isOpen,
  onClose,
  conversations,
  activeConversationId,
  hasMoreConversations = false,
  loadingMoreConversations = false,
  onLoadMoreConversations,
  onSelectConversation,
  onNewConversation,
  onOpenStudiesHub,
  onOpenLibrary,
  onOpenImagesGallery,
  onOpenVideosGallery,
  onRenameConversation,
  onDeleteConversation,
  onTogglePinConversation,
  onToggleArchiveConversation,
  preferredLanguage,
  userDisplayName,
  userEmail,
  userAvatarUrl,
  onOpenSettings,
  onOpenInstallApp,
  onRequestSignOut,
}: SidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterMode, setFilterMode] = useState<ConversationFilter>('active');

  const { isInstallable, isInstalled, install } = usePWAInstall();
  const ui = getUiStrings(preferredLanguage);
  const userInitial = (userDisplayName || 'U').trim().charAt(0).toUpperCase();

  const filteredConversations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return conversations
      .filter((conv) => {
        if (filterMode === 'archived') {
          if (!conv.archived) return false;
        } else if (filterMode === 'pinned') {
          if (conv.archived || !conv.pinned) return false;
        } else {
          if (conv.archived) return false;
        }
        if (q && !conv.title.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort(compareConversationsNewestFirst);
  }, [conversations, filterMode, searchTerm]);

  const groupedConversations = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const sevenDaysMs = todayMs - 6 * 24 * 60 * 60 * 1000;

    const pinned: Conversation[] = [];
    const today: Conversation[] = [];
    const last7Days: Conversation[] = [];
    const older: Conversation[] = [];

    for (const conv of filteredConversations) {
      if (conv.pinned && filterMode !== 'archived') {
        pinned.push(conv);
        continue;
      }
      const ms = getTimestampMillis(conv.updatedAt ?? conv.createdAt, Date.now());
      if (ms >= todayMs) {
        today.push(conv);
      } else if (ms >= sevenDaysMs) {
        last7Days.push(conv);
      } else {
        older.push(conv);
      }
    }

    return [
      { key: 'pinned', label: 'Fixadas', items: pinned },
      { key: 'today', label: ui.groupToday, items: today },
      { key: 'last7', label: ui.groupLast7Days, items: last7Days },
      { key: 'older', label: ui.groupOlder, items: older },
    ].filter((g) => g.items.length > 0);
  }, [filteredConversations, filterMode, ui.groupToday, ui.groupLast7Days, ui.groupOlder]);

  const startRename = (conv: Conversation, e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDeleteId(null);
    setEditingId(conv.id);
    setEditingTitle(conv.title);
  };

  const submitRename = async (id: string) => {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    setBusyId(id);
    try {
      await onRenameConversation(id, trimmed);
    } finally {
      setBusyId(null);
      setEditingId(null);
    }
  };

  const handleDeleteConfirm = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setBusyId(id);
    try {
      await onDeleteConversation(id);
    } finally {
      setBusyId(null);
      setConfirmDeleteId(null);
    }
  };

  const renderConversationRow = (conv: Conversation) => {
    const isActive = conv.id === activeConversationId;
    const isEditing = editingId === conv.id;
    const isConfirmingDelete = confirmDeleteId === conv.id;
    const isBusy = busyId === conv.id;

    return (
      <div
        key={conv.id}
        className={`group rounded-xl transition-colors border ${
          isActive
            ? 'bg-white dark:bg-[#121A36] border-indigo-300/70 dark:border-violet-500/45 text-slate-900 dark:text-white shadow-2xs'
            : 'bg-transparent border-transparent hover:bg-white/80 dark:hover:bg-[#0D142B] text-slate-700 dark:text-slate-300'
        }`}
      >
        {isEditing ? (
          <div className="p-2 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            <input
              type="text"
              value={editingTitle}
              onChange={(e) => setEditingTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitRename(conv.id);
                if (e.key === 'Escape') setEditingId(null);
              }}
              maxLength={120}
              autoFocus
              aria-label="Novo título da conversa"
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#050814] border border-teal-500/60 text-xs text-slate-900 dark:text-white focus:outline-none"
            />
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void submitRename(conv.id)}
              aria-label="Guardar novo título"
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-teal-500/20 text-teal-700 dark:text-teal-300 hover:bg-teal-500/30"
            >
              <Check className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              aria-label="Cancelar edição"
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              onSelectConversation(conv.id);
              onClose();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectConversation(conv.id);
                onClose();
              }
            }}
            className="w-full px-3 py-2 flex items-center gap-2.5 cursor-pointer min-h-[48px]"
          >
            {conv.pinned ? (
              <Pin className="w-3.5 h-3.5 shrink-0 text-teal-500 dark:text-teal-400" />
            ) : (
              <MessageSquare
                className={`w-4 h-4 shrink-0 ${
                  isActive
                    ? 'text-teal-600 dark:text-teal-400'
                    : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300'
                }`}
              />
            )}
            <div className="flex-1 min-w-0">
              <p className="text-[13px] font-medium truncate">{conv.title}</p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {formatConversationDate(conv)}
              </p>
            </div>

            {isConfirmingDelete ? (
              <div
                className="flex items-center gap-1 shrink-0"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={(e) => void handleDeleteConfirm(conv.id, e)}
                  aria-label="Confirmar eliminação"
                  className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-medium min-h-[32px]"
                >
                  Apagar
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDeleteId(null);
                  }}
                  aria-label="Cancelar eliminação"
                  className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white min-h-[32px] min-w-[32px] flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-0.5 shrink-0 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-within:opacity-100 transition-opacity">
                {onTogglePinConversation && !conv.archived && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void onTogglePinConversation(conv.id, !conv.pinned);
                    }}
                    aria-label={conv.pinned ? `Desafixar ${conv.title}` : `Fixar ${conv.title}`}
                    title={conv.pinned ? 'Desafixar' : 'Fixar'}
                    className="min-w-[28px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-teal-600 dark:hover:text-teal-300 hover:bg-slate-200/60 dark:hover:bg-white/5"
                  >
                    {conv.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                  </button>
                )}
                {onToggleArchiveConversation && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void onToggleArchiveConversation(conv.id, !conv.archived);
                    }}
                    aria-label={conv.archived ? `Restaurar ${conv.title}` : `Arquivar ${conv.title}`}
                    title={conv.archived ? 'Restaurar' : 'Arquivar'}
                    className="min-w-[28px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-violet-600 dark:hover:text-violet-300 hover:bg-slate-200/60 dark:hover:bg-white/5"
                  >
                    {conv.archived ? (
                      <ArchiveRestore className="w-3.5 h-3.5" />
                    ) : (
                      <Archive className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => startRename(conv, e)}
                  aria-label={`Renomear conversa ${conv.title}`}
                  title="Renomear"
                  className="min-w-[28px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-teal-600 dark:hover:text-teal-300 hover:bg-slate-200/60 dark:hover:bg-white/5"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingId(null);
                    setConfirmDeleteId(conv.id);
                  }}
                  aria-label={`Eliminar conversa ${conv.title}`}
                  title="Eliminar"
                  className="min-w-[28px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 hover:bg-slate-200/60 dark:hover:bg-white/5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const sidebarContent = (
    <aside
      aria-label="Menu lateral de navegação e conversas"
      className="h-full w-[288px] sm:w-[300px] bg-[#F6F8FC] dark:bg-[#070B19] border-r border-slate-200/80 dark:border-white/10 flex flex-col select-none text-slate-900 dark:text-slate-100"
    >
      {/* Top Brand + Mobile Close */}
      <div className="px-4 pt-3.5 pb-3 flex items-center justify-between border-b border-slate-200/80 dark:border-white/8">
        <div className="flex items-center gap-2.5 min-w-0">
          <LucLogo size={30} className="shrink-0" />
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate">
            LUC AI
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar menu lateral"
          className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/5 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary Actions: Nova conversa + Estudos + Biblioteca + Imagens + Vídeos */}
      <div className="p-3.5 space-y-2 border-b border-slate-200/80 dark:border-white/8">
        <button
          type="button"
          onClick={() => {
            onNewConversation();
            onClose();
          }}
          className="w-full min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-[#4F46E5] via-indigo-600 to-[#0D9488] hover:from-indigo-500 hover:to-teal-500 text-white font-semibold text-sm shadow-md shadow-indigo-950/15 dark:shadow-violet-950/35 transition-all active:scale-[0.99] flex items-center justify-center gap-2 whitespace-nowrap"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>{ui.newConversation}</span>
        </button>

        <nav aria-label="Secções principais" className="grid grid-cols-4 gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => {
              onOpenStudiesHub();
              onClose();
            }}
            className="min-h-[44px] px-1 py-1.5 rounded-xl bg-white/80 dark:bg-[#0B1228] hover:bg-white dark:hover:bg-[#121C3B] border border-slate-200 dark:border-white/8 text-[10px] font-medium text-slate-700 dark:text-slate-200 flex flex-col items-center justify-center gap-1 transition-colors"
          >
            <GraduationCap className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            <span className="truncate max-w-full">{ui.studiesNav}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenLibrary();
              onClose();
            }}
            className="min-h-[44px] px-1 py-1.5 rounded-xl bg-white/80 dark:bg-[#0B1228] hover:bg-white dark:hover:bg-[#121C3B] border border-slate-200 dark:border-white/8 text-[10px] font-medium text-slate-700 dark:text-slate-200 flex flex-col items-center justify-center gap-1 transition-colors"
          >
            <FolderOpen className="w-4 h-4 text-violet-600 dark:text-violet-300 shrink-0" />
            <span className="truncate max-w-full">{ui.libraryNav}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenImagesGallery();
              onClose();
            }}
            className="min-h-[44px] px-1 py-1.5 rounded-xl bg-white/80 dark:bg-[#0B1228] hover:bg-white dark:hover:bg-[#121C3B] border border-slate-200 dark:border-white/8 text-[10px] font-medium text-slate-700 dark:text-slate-200 flex flex-col items-center justify-center gap-1 transition-colors"
          >
            <ImageIcon className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            <span className="truncate max-w-full">{ui.imagesNav}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenVideosGallery();
              onClose();
            }}
            className="min-h-[44px] px-1 py-1.5 rounded-xl bg-white/80 dark:bg-[#0B1228] hover:bg-white dark:hover:bg-[#121C3B] border border-slate-200 dark:border-white/8 text-[10px] font-medium text-slate-700 dark:text-slate-200 flex flex-col items-center justify-center gap-1 transition-colors"
          >
            <Film className="w-4 h-4 text-violet-600 dark:text-violet-300 shrink-0" />
            <span className="truncate max-w-full">{ui.videosNav}</span>
          </button>
        </nav>
      </div>

      {/* Section Header + Search & Filter */}
      <div className="px-3.5 pt-3 pb-2 space-y-2">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[11px] font-semibold tracking-wider text-teal-700 dark:text-teal-400/90 uppercase">
            {ui.conversations}
          </span>
          <span className="text-[11px] text-slate-500 tabular-nums">
            {filteredConversations.length}
          </span>
        </div>

        {conversations.length > 0 && (
          <>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Pesquisar conversas..."
                aria-label="Pesquisar conversas"
                className="w-full min-h-[34px] pl-8 pr-7 rounded-lg bg-white/85 dark:bg-[#0B1228] border border-slate-200 dark:border-white/10 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-violet-500"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="Limpar pesquisa"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'active', label: 'Ativas' },
                  { id: 'pinned', label: 'Fixadas' },
                  { id: 'archived', label: 'Arquivo' },
                ] as Array<{ id: ConversationFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`min-h-[28px] px-1.5 rounded-lg text-[11px] font-medium transition-colors ${
                    filterMode === tab.id
                      ? 'bg-violet-600 text-white'
                      : 'bg-white/60 dark:bg-[#0B1228] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Conversation History List Grouped by Recency */}
      <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-3">
        {filteredConversations.length === 0 ? (
          <div className="px-3 py-6 text-center rounded-xl bg-white/80 dark:bg-[#0B1124]/60 border border-slate-200 dark:border-white/5 mx-1.5">
            <MessageSquare className="w-5 h-5 text-slate-400 dark:text-slate-500 mx-auto mb-2" />
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {conversations.length === 0
                ? ui.emptyConversations
                : filterMode === 'pinned'
                  ? 'Nenhuma conversa fixada.'
                  : filterMode === 'archived'
                    ? 'Nenhuma conversa arquivada.'
                    : 'Nenhuma conversa encontrada.'}
            </p>
          </div>
        ) : (
          <>
            {groupedConversations.map((group) => (
              <div key={group.key} className="space-y-1">
                <p className="px-2.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {group.label}
                </p>
                {group.items.map(renderConversationRow)}
              </div>
            ))}

            {hasMoreConversations && onLoadMoreConversations && (
              <button
                type="button"
                disabled={loadingMoreConversations}
                onClick={onLoadMoreConversations}
                className="w-full mt-2 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-[#0B1124] hover:bg-white dark:hover:bg-[#101833] text-xs font-medium text-teal-700 dark:text-teal-300 inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <ChevronDown className="w-3.5 h-3.5" />
                <span>{ui.loadMoreConversations}</span>
              </button>
            )}
          </>
        )}
      </div>

      {/* User Profile + Install App + Settings + Creator Footer */}
      <div className="border-t border-slate-200 dark:border-white/10 p-3 space-y-2 bg-white/70 dark:bg-[#040712]/90">
        {onOpenInstallApp && !isInstalled && (
          <button
            type="button"
            onClick={async () => {
              if (isInstallable) {
                const ok = await install();
                if (ok) {
                  onClose();
                  return;
                }
              }
              onOpenInstallApp();
              onClose();
            }}
            className="w-full min-h-[38px] px-3 rounded-xl bg-indigo-50 dark:bg-indigo-500/12 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 border border-indigo-200/80 dark:border-indigo-400/25 text-xs font-semibold text-indigo-700 dark:text-teal-300 flex items-center justify-center gap-2 transition-colors"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isInstallable
                ? 'Baixar App LUC AI (1 clique)'
                : 'Baixar App (Android / iOS / PC)'}
            </span>
          </button>
        )}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onOpenSettings('account');
              onClose();
            }}
            className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2.5 px-2 py-1.5 rounded-xl hover:bg-slate-200/60 dark:hover:bg-white/6 transition-colors text-left"
          >
            <div className="w-8 h-8 rounded-full overflow-hidden bg-gradient-to-br from-violet-600 to-teal-500 flex items-center justify-center text-white text-xs font-bold shrink-0">
              {userAvatarUrl ? (
                <img
                  src={userAvatarUrl}
                  alt={userDisplayName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>{userInitial}</span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                {userDisplayName}
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                {userEmail || ui.profile}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenSettings('personalization');
              onClose();
            }}
            aria-label={ui.settings}
            title={ui.settings}
            className="min-w-[40px] min-h-[40px] rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D142B] hover:bg-slate-100 dark:hover:bg-[#141E3D] text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors shrink-0"
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onRequestSignOut();
            }}
            aria-label={ui.signOut}
            title={ui.signOut}
            className="min-w-[40px] min-h-[40px] rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0D142B] hover:bg-rose-500/10 text-slate-600 dark:text-slate-300 hover:text-rose-500 flex items-center justify-center transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center leading-snug pt-1.5 border-t border-slate-200 dark:border-white/6">
          {ui.creatorFooter}
        </p>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <div className="hidden lg:block h-full shrink-0">{sidebarContent}</div>

      {/* Mobile slide-over drawer */}
      {isOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-xs luc-backdrop-in"
            onClick={onClose}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full luc-drawer-in">{sidebarContent}</div>
        </div>
      )}
    </>
  );
});
