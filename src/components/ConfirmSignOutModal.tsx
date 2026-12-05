import React from 'react';
import { LogOut, ShieldCheck, X } from 'lucide-react';

interface ConfirmSignOutModalProps {
  isOpen: boolean;
  userEmail: string;
  isSigningOut: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export function ConfirmSignOutModal({
  isOpen,
  userEmail,
  isSigningOut,
  onCancel,
  onConfirm,
}: ConfirmSignOutModalProps) {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-signout-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs luc-backdrop-in"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0A1022] border border-slate-200 dark:border-white/12 p-5 sm:p-6 shadow-2xl space-y-4 text-slate-900 dark:text-slate-100 luc-animate-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500 dark:text-amber-300 shrink-0">
              <LogOut className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="confirm-signout-title"
                className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white"
              >
                Terminar sessão no LUC AI?
              </h2>
              {userEmail && (
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                  {userEmail}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            disabled={isSigningOut}
            aria-label="Fechar janela"
            className="min-w-[36px] min-h-[36px] rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5 flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl bg-teal-500/10 border border-teal-500/25 p-3.5 flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
          <ShieldCheck className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
          <span>
            A tua conta, conversas e definições pessoais permanecem guardadas em segurança. Apenas a cache local deste dispositivo será limpa por privacidade.
          </span>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSigningOut}
            className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-white/12 bg-slate-100 dark:bg-[#0D142B] hover:bg-slate-200 dark:hover:bg-[#141E3D] text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 transition-colors"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void onConfirm()}
            disabled={isSigningOut}
            className="min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-semibold shadow-md shadow-rose-950/30 transition-all inline-flex items-center gap-2 disabled:opacity-60"
          >
            <LogOut className="w-4 h-4" />
            <span>{isSigningOut ? 'A sair...' : 'Terminar sessão'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
