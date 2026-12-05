import React from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  onOpenInstallModal: () => void;
  variant?: 'header' | 'auth';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  onOpenInstallModal,
  variant = 'header',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (!ok) {
        onOpenInstallModal();
      }
      return;
    }
    onOpenInstallModal();
  };

  if (variant === 'auth') {
    return (
      <button
        type="button"
        onClick={handleClick}
        className="w-full min-h-[42px] px-4 rounded-xl bg-[#0B1228] hover:bg-[#131C3A] border border-teal-500/30 text-teal-300 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors active:scale-[0.99]"
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>
          {isInstallable
            ? 'Descarregar App LUC AI (1 clique)'
            : isIOS
              ? 'Instalar App no iPhone / iPad'
              : 'Descarregar App (Android / iOS / Windows)'}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label="Descarregar ou instalar a aplicação LUC AI"
      title={
        isInstallable
          ? 'Descarregar e instalar LUC AI neste dispositivo'
          : isIOS
            ? 'Instalar no iPhone / iPad'
            : 'Descarregar App (Android, iOS, Windows)'
      }
      className="h-9 px-2.5 sm:px-3 rounded-full bg-indigo-50 dark:bg-[#0E162D] border border-indigo-200/90 dark:border-teal-400/30 hover:border-indigo-300 dark:hover:border-teal-400/60 text-xs font-semibold text-indigo-700 dark:text-teal-300 hover:bg-indigo-100/80 dark:hover:bg-[#152042] inline-flex items-center gap-1.5 transition-colors shrink-0 active:scale-95"
    >
      <Download className="w-3.5 h-3.5 shrink-0" />
      <span>{isInstallable ? 'Baixar App' : 'Baixar App'}</span>
    </button>
  );
};
