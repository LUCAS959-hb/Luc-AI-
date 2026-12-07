import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  getDeviceLocalAiCapabilities,
  LOCAL_AI_MODELS,
  type LocalAiModelKey,
} from '../lib/localAiModels';
import {
  authorizeAndDownloadLocalModel,
  getLocalAiSnapshot,
  removeDownloadedLocalModels,
  subscribeLocalAiStatus,
  verifyLocalModelCacheIntegrity,
} from '../lib/localAiService';
import { useConnectivityStatus } from '../lib/offlineConnectivity';
import {
  getOfflineRemainingQuestions,
  loadOfflineSessionState,
  MAX_OFFLINE_QUESTIONS,
  subscribeOfflineSession,
} from '../lib/offlineSessionStore';
import {
  getPendingOfflineSnapshotSync,
  subscribeOfflineSyncQueue,
} from '../lib/offlineSyncQueue';

interface OfflineAiSettingsSectionProps {
  uid: string;
  onSyncPendingNow?: () => Promise<void>;
  isSyncingPending?: boolean;
}

export const OfflineAiSettingsSection: React.FC<OfflineAiSettingsSectionProps> = ({
  uid,
  onSyncPendingNow,
  isSyncingPending = false,
}) => {
  const { isOnline, isChecking, recheckNow } = useConnectivityStatus();
  const [aiState, setAiState] = useState(() => getLocalAiSnapshot());
  const [selectedKey, setSelectedKey] = useState<LocalAiModelKey>(
    () => getLocalAiSnapshot().downloadedModelKey ?? getLocalAiSnapshot().selectedModelKey
  );
  const [sessionState, setSessionState] = useState(() => loadOfflineSessionState(uid));
  const [pendingCount, setPendingCount] = useState(
    () => getPendingOfflineSnapshotSync(uid).pendingCount
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const caps = getDeviceLocalAiCapabilities();

  useEffect(() => {
    void verifyLocalModelCacheIntegrity();
    const unsubAi = subscribeLocalAiStatus(() => {
      const snap = getLocalAiSnapshot();
      setAiState(snap);
      if (snap.downloadedModelKey) {
        setSelectedKey(snap.downloadedModelKey);
      }
    });
    const unsubSession = subscribeOfflineSession((changedUid) => {
      if (changedUid === uid) {
        setSessionState(loadOfflineSessionState(uid));
      }
    });
    const unsubQueue = subscribeOfflineSyncQueue((changedUid) => {
      if (changedUid === uid) {
        setPendingCount(getPendingOfflineSnapshotSync(uid).pendingCount);
      }
    });
    return () => {
      unsubAi();
      unsubSession();
      unsubQueue();
    };
  }, [uid]);

  const remaining = getOfflineRemainingQuestions(sessionState);
  const selectedSpec = LOCAL_AI_MODELS[selectedKey];
  const downloadedSpec = aiState.downloadedModelKey
    ? LOCAL_AI_MODELS[aiState.downloadedModelKey]
    : null;
  const isDownloading = aiState.status === 'downloading';

  const handleDownloadModel = async () => {
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await authorizeAndDownloadLocalModel(selectedKey);
      setActionSuccess(
        `Modelo ${LOCAL_AI_MODELS[selectedKey].shortLabel} transferido e pronto para uso offline (${res.backend === 'webgpu' ? 'WebGPU' : 'WebAssembly'}).`
      );
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Não foi possível transferir o modelo offline.'
      );
    }
  };

  const handleRemoveModels = async () => {
    setRemoving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await removeDownloadedLocalModels();
      setConfirmRemove(false);
      setActionSuccess('Modelo local removido do armazenamento deste dispositivo.');
    } catch {
      setActionError('Não foi possível remover o modelo local.');
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Connectivity & Session Status */}
      <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {isOnline ? (
              <Wifi className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            )}
            <div>
              <h3 className="font-display text-sm font-semibold">
                {isOnline
                  ? 'Modo Online ativo'
                  : aiState.downloadedModelKey
                    ? 'Luc AI Offline Mode ativo'
                    : 'Sem Internet · IA Offline não instalada'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isOnline
                  ? 'Ligação à Internet disponível. Respostas geradas pela IA na nuvem.'
                  : aiState.downloadedModelKey
                    ? 'Sem ligação à Internet. A utilizar modelo de IA local no dispositivo.'
                    : 'Sem ligação à Internet e sem modelo local transferido. Liga-te à Internet para autorizar a transferência.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isChecking}
            onClick={() => void recheckNow()}
            className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#060916] hover:bg-slate-100 dark:hover:bg-white/10 text-xs font-medium inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
            <span>Verificar rede</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <div className="rounded-xl bg-white dark:bg-[#060916] border border-slate-200 dark:border-white/8 p-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Perguntas offline nesta sessão
            </p>
            <p className="text-base font-bold tabular-nums mt-0.5 text-slate-900 dark:text-white">
              {remaining} / {MAX_OFFLINE_QUESTIONS} disponíveis
            </p>
          </div>
          <div className="rounded-xl bg-white dark:bg-[#060916] border border-slate-200 dark:border-white/8 p-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Alterações por sincronizar
            </p>
            <div className="flex items-center justify-between gap-2 mt-0.5">
              <p className="text-base font-bold tabular-nums text-slate-900 dark:text-white">
                {pendingCount}
              </p>
              {isOnline && pendingCount > 0 && onSyncPendingNow && (
                <button
                  type="button"
                  disabled={isSyncingPending}
                  onClick={() => void onSyncPendingNow()}
                  className="text-xs font-semibold text-teal-600 dark:text-teal-400 hover:underline disabled:opacity-50"
                >
                  {isSyncingPending ? 'A sincronizar...' : 'Sincronizar'}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Local On-Device Model Consent & Management */}
      <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Cpu className="w-4 h-4 text-indigo-600 dark:text-teal-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-display text-sm font-semibold">
                Modelo de IA Local (On-Device)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                O modelo só é transferido com a tua autorização explícita. Depois de guardado na cache segura do navegador, funciona 100% sem Internet.
              </p>
            </div>
          </div>
        </div>

        {/* Device capability summary */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300 border-y border-slate-200 dark:border-white/8 py-2">
          <span className="inline-flex items-center gap-1.5">
            <Smartphone className="w-3.5 h-3.5 text-slate-400" />
            <span>
              {caps.isAndroid ? 'Android detetado' : 'Navegador compatível'}
              {caps.deviceMemoryGb ? ` · ~${caps.deviceMemoryGb} GB RAM` : ''}
            </span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5 text-slate-400" />
            <span>
              Motor: {caps.hasWebGpuHint && (caps.deviceMemoryGb ?? 4) >= 4 ? 'WebGPU / WASM' : 'WebAssembly (1-thread seguro)'}
            </span>
          </span>
        </div>

        {/* Model options */}
        <div className="space-y-2">
          {(Object.keys(LOCAL_AI_MODELS) as LocalAiModelKey[]).map((key) => {
            const spec = LOCAL_AI_MODELS[key];
            const isSelected = selectedKey === key;
            const isInstalled = aiState.downloadedModelKey === key;
            return (
              <button
                key={key}
                type="button"
                disabled={isDownloading}
                onClick={() => setSelectedKey(key)}
                className={`w-full text-left p-3 rounded-xl border transition-colors ${
                  isSelected
                    ? 'bg-indigo-600/10 dark:bg-teal-500/12 border-indigo-500/60 dark:border-teal-400/50'
                    : 'bg-white dark:bg-[#060916] border-slate-200 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    {spec.label}
                  </span>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    {isInstalled ? 'Instalado' : `~${spec.approxDownloadMb} MB`}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {spec.description}
                </p>
              </button>
            );
          })}
        </div>

        {/* Download progress */}
        {isDownloading && (
          <div className="rounded-xl bg-white dark:bg-[#060916] border border-indigo-300 dark:border-teal-500/35 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="inline-flex items-center gap-2 text-indigo-700 dark:text-teal-300">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>A transferir pesos quantizados do modelo...</span>
              </span>
              <span className="tabular-nums text-slate-600 dark:text-slate-300">
                {aiState.downloadDetail || `${aiState.downloadProgress ?? 0}%`}
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#4F46E5] to-[#0D9488] transition-all duration-200"
                style={{ width: `${Math.max(4, aiState.downloadProgress ?? 0)}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Mantém esta página aberta até concluir a transferência.
            </p>
          </div>
        )}

        {actionError && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
        )}

        {actionSuccess && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-700 dark:text-emerald-200 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionSuccess}</span>
          </div>
        )}

        {downloadedSpec && !isDownloading && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-3 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span className="truncate">
                Pronto offline: <strong>{downloadedSpec.shortLabel}</strong> ({aiState.backend === 'webgpu' ? 'WebGPU' : 'WASM'})
              </span>
            </div>
          </div>
        )}

        {/* Explicit authorization & removal actions */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {aiState.downloadedModelKey !== selectedKey && (
            <button
              type="button"
              disabled={!isOnline || isDownloading}
              onClick={() => void handleDownloadModel()}
              className="min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#0D9488] hover:from-indigo-500 hover:to-teal-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50"
            >
              {isDownloading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>
                {aiState.downloadedModelKey
                  ? `Transferir ${selectedSpec.shortLabel} (~${selectedSpec.approxDownloadMb} MB)`
                  : `Autorizar e transferir modelo offline (~${selectedSpec.approxDownloadMb} MB)`}
              </span>
            </button>
          )}

          {aiState.downloadedModelKey && !isDownloading && (
            <>
              {!confirmRemove ? (
                <button
                  type="button"
                  onClick={() => setConfirmRemove(true)}
                  className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-white/15 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-300 text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remover modelo offline</span>
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={removing}
                    onClick={() => void handleRemoveModels()}
                    className="min-h-[38px] px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                  >
                    {removing ? 'A remover...' : 'Confirmar remoção'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(false)}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-white/15 text-xs"
                  >
                    Cancelar
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
};
