import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { OfflineAiSettingsSection } from './OfflineAiSettingsSection';

interface OfflineModelModalProps {
  isOpen: boolean;
  uid: string;
  onSyncPendingNow?: () => Promise<void>;
  isSyncingPending?: boolean;
  onClose: () => void;
}

export const OfflineModelModal: React.FC<OfflineModelModalProps> = ({
  isOpen,
  uid,
  onSyncPendingNow,
  isSyncingPending = false,
  onClose,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Luc AI Offline Mode"
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl max-h-[90dvh] rounded-3xl bg-white dark:bg-[#090E1E] border border-slate-200 dark:border-white/12 shadow-2xl flex flex-col overflow-hidden luc-animate-in">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Luc AI Offline Mode
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              IA local no dispositivo · 5 perguntas por sessão offline
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center text-slate-500 dark:text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto">
          <OfflineAiSettingsSection
            uid={uid}
            onSyncPendingNow={onSyncPendingNow}
            isSyncingPending={isSyncingPending}
          />
        </div>
      </div>
    </div>
  );
};
