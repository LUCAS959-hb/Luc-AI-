import React from 'react';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 left-4 z-50 pointer-events-none flex items-center gap-2 rounded-full bg-amber-500/95 px-3.5 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur-sm"
    >
      <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
      <span>Modo Offline — A usar dados em cache local</span>
    </div>
  );
};
