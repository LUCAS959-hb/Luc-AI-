import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { getLocalAiSnapshot, subscribeLocalAiStatus } from '../lib/localAiService';
import { useConnectivityStatus } from '../lib/offlineConnectivity';

export const OfflineIndicator: React.FC = () => {
  const { isOnline } = useConnectivityStatus();
  const [hasModel, setHasModel] = useState(() => Boolean(getLocalAiSnapshot().downloadedModelKey));

  useEffect(() => {
    setHasModel(Boolean(getLocalAiSnapshot().downloadedModelKey));
    return subscribeLocalAiStatus(() => {
      setHasModel(Boolean(getLocalAiSnapshot().downloadedModelKey));
    });
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 pointer-events-none flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>
        {hasModel
          ? 'Modo Offline — IA local pronta no dispositivo'
          : 'Sem Internet — Modelo offline não instalado'}
      </span>
    </div>
  );
};
