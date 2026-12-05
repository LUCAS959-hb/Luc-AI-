import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Laptop,
  Package,
  Share,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import { usePWAInstall, type DevicePlatform } from '../hooks/usePWAInstall';
import { LucLogo } from './LucLogo';

type InstallTab = 'android' | 'ios' | 'windows' | 'apk';

interface InstallAppModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function platformToTab(platform: DevicePlatform): InstallTab {
  if (platform === 'ios') return 'ios';
  if (platform === 'windows') return 'windows';
  return 'android';
}

export const InstallAppModal: React.FC<InstallAppModalProps> = ({ isOpen, onClose }) => {
  const { isInstallable, isInstalled, isInIframe, platform, install } = usePWAInstall();
  const [activeTab, setActiveTab] = useState<InstallTab>(() => platformToTab(platform));
  const [installing, setInstalling] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [apkConfigDownloaded, setApkConfigDownloaded] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(platformToTab(platform));
    }
  }, [isOpen, platform]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const appOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://luc-ai.app';

  const handleNativeInstall = async () => {
    setInstalling(true);
    try {
      await install();
    } finally {
      setInstalling(false);
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(appOrigin);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2200);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadApkBuildKit = () => {
    const host = (() => {
      try {
        return new URL(appOrigin).host;
      } catch {
        return 'luc-ai.app';
      }
    })();

    const kit = {
      appName: 'LUC AI',
      packageId: 'com.lucaslunguenda.lucai',
      version: '2.0.0',
      webAppUrl: appOrigin,
      capacitorConfig: {
        appId: 'com.lucaslunguenda.lucai',
        appName: 'LUC AI',
        webDir: 'dist',
        server: {
          url: appOrigin,
          cleartext: false,
        },
        android: {
          allowMixedContent: false,
          captureInput: true,
          webContentsDebuggingEnabled: false,
        },
      },
      twaManifest: {
        packageId: 'com.lucaslunguenda.lucai',
        host,
        name: 'LUC AI — Assistente Inteligente',
        launcherName: 'LUC AI',
        display: 'standalone',
        themeColor: '#4F46E5',
        backgroundColor: '#FFFFFF',
        startUrl: '/',
        iconUrl: `${appOrigin}/pwa-512x512.png`,
        maskableIconUrl: `${appOrigin}/pwa-maskable-512x512.png`,
      },
      commands: [
        'npm install @capacitor/core @capacitor/cli @capacitor/android',
        'npx cap init "LUC AI" "com.lucaslunguenda.lucai" --web-dir=dist',
        'npm run build && npx cap add android && npx cap sync android',
        'cd android && ./gradlew assembleRelease',
      ],
    };

    const blob = new Blob([JSON.stringify(kit, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'luc-ai-android-apk-config.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setApkConfigDownloaded(true);
    window.setTimeout(() => setApkConfigDownloaded(false), 2500);
  };

  const tabs: Array<{ id: InstallTab; label: string; icon: React.ReactNode }> = [
    { id: 'android', label: 'Android', icon: <Smartphone className="w-3.5 h-3.5" /> },
    { id: 'ios', label: 'iPhone / iPad', icon: <Share className="w-3.5 h-3.5" /> },
    { id: 'windows', label: 'Windows', icon: <Laptop className="w-3.5 h-3.5" /> },
    { id: 'apk', label: 'Config APK', icon: <Package className="w-3.5 h-3.5" /> },
  ];

  const directInstallUrl = `${appOrigin}/?install=1`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4 luc-backdrop-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-app-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#0B1124] border border-slate-200 dark:border-white/12 shadow-2xl p-5 sm:p-6 space-y-5 luc-modal-in"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#4F46E5] via-indigo-600 to-[#0D9488] p-2 shadow-md flex items-center justify-center shrink-0">
              <LucLogo size={26} />
            </div>
            <div className="min-w-0">
              <h2
                id="install-app-title"
                className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white"
              >
                Baixar Aplicação LUC AI
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                App independente para Android, iPhone (iOS) e Windows
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de instalação"
            className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 flex items-center justify-center transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Status if already installed */}
        {isInstalled && (
          <div className="rounded-2xl bg-teal-50 dark:bg-teal-500/12 border border-teal-200 dark:border-teal-500/30 px-4 py-3 flex items-center gap-2.5 text-xs text-teal-800 dark:text-teal-200">
            <Check className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            <span>
              O LUC AI já está instalado e a funcionar como aplicação independente neste dispositivo.
            </span>
          </div>
        )}

        {/* Iframe notice if viewed inside AI Studio preview */}
        {isInIframe && !isInstalled && !isInstallable && (
          <div className="rounded-2xl bg-indigo-50 dark:bg-indigo-500/12 border border-indigo-200 dark:border-indigo-400/30 p-3.5 space-y-2.5">
            <p className="text-xs text-indigo-900 dark:text-indigo-100 leading-relaxed">
              Estás a ver o LUC AI dentro de uma janela de pré-visualização. Abre diretamente no navegador do teu telemóvel ou PC para ativar o botão de transferência em <strong>1 clique</strong>:
            </p>
            <a
              href={directInstallUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#0D9488] hover:opacity-95 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 shadow-sm transition-all"
            >
              <ExternalLink className="w-4 h-4 shrink-0" />
              <span>Abrir direto para Descarregar App</span>
            </a>
          </div>
        )}

        {/* Platform Tabs */}
        <div className="grid grid-cols-4 gap-1.5 bg-slate-100 dark:bg-[#060A17] p-1 rounded-2xl">
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[38px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                  selected
                    ? 'bg-white dark:bg-[#141E3D] text-indigo-700 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.icon}
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        {activeTab === 'android' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#F4F6FB] dark:bg-[#0F1730] border border-slate-200/80 dark:border-white/8 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  Instalação rápida no Android (WebAPK)
                </span>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300">
                  Sem Play Store
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                O Android transfere e instala o LUC AI diretamente no telemóvel como uma <strong>aplicação independente</strong> (aparece na gaveta de aplicações e definições do Android, abre sem barra de link/navegador e funciona offline).
              </p>

              {isInstallable && !isInstalled && (
                <button
                  type="button"
                  disabled={installing}
                  onClick={handleNativeInstall}
                  className="w-full min-h-[46px] px-4 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#0D9488] hover:opacity-95 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-md transition-all active:scale-[0.99] disabled:opacity-60"
                >
                  <Download className="w-4 h-4" />
                  <span>{installing ? 'A transferir...' : 'Descarregar e Instalar App Agora'}</span>
                </button>
              )}

              <ol className="space-y-2 text-xs text-slate-700 dark:text-slate-300 pt-1">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <span>
                    Abre o LUC AI no <strong>Google Chrome</strong> (ou Samsung Internet / Edge) no teu telemóvel Android.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span>
                    Toca no menu <strong>⋮</strong> (três pontos no canto superior direito).
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-teal-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <span>
                    Seleciona <strong>Instalar aplicação</strong> ou <strong>Adicionar ao ecrã inicial</strong> e confirma.
                  </span>
                </li>
              </ol>
            </div>
          </div>
        )}

        {activeTab === 'ios' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#F4F6FB] dark:bg-[#0F1730] border border-slate-200/80 dark:border-white/8 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  Instalar no iPhone & iPad (iOS)
                </span>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300">
                  Safari
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                No iPhone e iPad, a Apple permite instalar o LUC AI diretamente pelo Safari sem precisar da App Store.
              </p>

              <ol className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <span>
                    Abre este endereço no navegador <strong>Safari</strong> do iPhone ou iPad.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span>
                    Toca no ícone <strong>Partilhar</strong> (quadrado com seta para cima) na barra inferior do Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-teal-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <span>
                    Desliza para baixo, toca em <strong>Adicionar ao Ecrã Principal</strong> e depois em <strong>Adicionar</strong>.
                  </span>
                </li>
              </ol>
            </div>
          </div>
        )}

        {activeTab === 'windows' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#F4F6FB] dark:bg-[#0F1730] border border-slate-200/80 dark:border-white/8 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  Instalar no Windows (10 / 11)
                </span>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300">
                  Edge / Chrome
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                O LUC AI instala-se como aplicação de computador no Menu Iniciar e na barra de tarefas do Windows, em janela dedicada.
              </p>

              {isInstallable && !isInstalled && (
                <button
                  type="button"
                  disabled={installing}
                  onClick={handleNativeInstall}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#0D9488] hover:opacity-95 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-md transition-all active:scale-[0.99] disabled:opacity-60"
                >
                  <Download className="w-4 h-4" />
                  <span>{installing ? 'A instalar...' : 'Instalar no Windows'}</span>
                </button>
              )}

              <ol className="space-y-2 text-xs text-slate-700 dark:text-slate-300 pt-1">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <span>
                    Abre o LUC AI no <strong>Microsoft Edge</strong> ou <strong>Google Chrome</strong> no Windows.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span>
                    Clica no ícone de <strong>Instalar aplicação</strong> na extremidade direita da barra de endereços (ou no menu <strong>⋯ → Aplicações → Instalar</strong>).
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-teal-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <span>
                    A app fica disponível no Menu Iniciar e podes fixá-la na barra de tarefas.
                  </span>
                </li>
              </ol>
            </div>
          </div>
        )}

        {activeTab === 'apk' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#F4F6FB] dark:bg-[#0F1730] border border-slate-200/80 dark:border-white/8 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  Compilar Ficheiro .APK Manual (Android Studio)
                </span>
                <Sparkles className="w-4 h-4 text-indigo-600 dark:text-teal-400 shrink-0" />
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Para transferir já para o telemóvel sem computador, usa o separador <strong>Android</strong> acima (instala como app independente em 1 clique). Para gerar um binário <code>.apk</code> manual num computador com Android Studio / Gradle, descarrega este ficheiro de configuração:
              </p>

              <button
                type="button"
                onClick={handleDownloadApkBuildKit}
                className="w-full min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#0D9488] hover:opacity-95 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 shadow-md transition-all active:scale-[0.99]"
              >
                {apkConfigDownloaded ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Configuração APK descarregada!</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>Descarregar Config APK (Capacitor + TWA)</span>
                  </>
                )}
              </button>

              <div className="rounded-xl bg-white dark:bg-[#080D1C] border border-slate-200/80 dark:border-white/10 p-3 text-[11px] font-mono text-slate-700 dark:text-slate-300 overflow-x-auto space-y-1">
                <div>npx cap init &quot;LUC AI&quot; &quot;com.lucaslunguenda.lucai&quot;</div>
                <div>npm run build &amp;&amp; npx cap add android</div>
                <div>cd android &amp;&amp; ./gradlew assembleRelease</div>
              </div>
            </div>
          </div>
        )}

        {/* Quick Copy / Open Direct Link Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/80 dark:border-white/8">
          <button
            type="button"
            onClick={handleCopyLink}
            className="min-h-[38px] px-3.5 rounded-xl bg-slate-100 dark:bg-white/8 hover:bg-slate-200 dark:hover:bg-white/12 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors"
          >
            {copiedUrl ? (
              <>
                <Check className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                <span>Link copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar link para instalar noutro aparelho</span>
              </>
            )}
          </button>

          <a
            href={directInstallUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[38px] px-3 rounded-xl text-xs font-medium text-indigo-600 dark:text-teal-300 hover:bg-indigo-50 dark:hover:bg-white/6 inline-flex items-center gap-1 transition-colors"
          >
            <span>Abrir direto</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
};
