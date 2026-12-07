import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteUser,
  EmailAuthProvider,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendPasswordResetEmail,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  AlertTriangle,
  Bell,
  Camera,
  Check,
  Cpu,
  Database,
  Download,
  Eye,
  Info,
  KeyRound,
  Loader2,
  LogOut,
  MessageSquarePlus,
  Palette,
  Shield,
  Trash2,
  User as UserIcon,
  Volume2,
  X,
} from 'lucide-react';
import { ttsAudio } from '../lib/audioService';
import { auth } from '../lib/firebase';
import {
  deleteAllUserConversations,
  deleteUserFirestoreAccountData,
  getFirestoreMetrics,
  updateUserPreferences,
} from '../lib/firestoreService';
import {
  clearUserConversationCaches,
  exportUserCacheAsJson,
  getUserCacheStats,
} from '../lib/localCache';
import { clearUserAiImageHistory } from '../lib/imageHistoryStore';
import { OfflineAiSettingsSection } from './OfflineAiSettingsSection';
import {
  AVAILABLE_VOICES,
  type AppSettings,
  type ChatMessage,
  type FontSizeScale,
  type GeminiVoiceName,
  type PreferredLanguage,
  type ResponseLanguage,
  type ResponseStyle,
  type ThemePreference,
} from '../types/luc';

export type SettingsTabId =
  | 'account'
  | 'personalization'
  | 'notifications'
  | 'accessibility'
  | 'voice'
  | 'offline'
  | 'privacy'
  | 'about';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab?: SettingsTabId;
  user: User;
  userDisplayName: string;
  settings: AppSettings;
  activeMessagesMap: Record<string, ChatMessage[]>;
  onUpdateSettings: (next: AppSettings) => void;
  onProfileDisplayNameUpdated: (name: string) => void;
  onRequestSignOut: () => void;
  onClearActiveStateAfterDeleteAll: () => void;
  onSyncPendingNow?: () => Promise<void>;
  isSyncingPending?: boolean;
  onClose: () => void;
}

async function resizeAvatarImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Seleciona um ficheiro de imagem válido (JPG, PNG ou WebP).');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível abrir a imagem selecionada.'));
      el.src = objectUrl;
    });
    const size = 160;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponível neste navegador.');

    const minSide = Math.min(img.width || size, img.height || size);
    const sx = Math.max(0, ((img.width || size) - minSide) / 2);
    const sy = Math.max(0, ((img.height || size) - minSide) / 2);
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const NAV_ITEMS: Array<{
  id: SettingsTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'account', label: 'Conta', icon: UserIcon },
  { id: 'personalization', label: 'Personalização', icon: Palette },
  { id: 'notifications', label: 'Notificações', icon: Bell },
  { id: 'accessibility', label: 'Acessibilidade', icon: Eye },
  { id: 'voice', label: 'Voz e áudio', icon: Volume2 },
  { id: 'offline', label: 'IA Offline', icon: Cpu },
  { id: 'privacy', label: 'Privacidade e dados', icon: Shield },
  { id: 'about', label: 'Sobre o LUC AI', icon: Info },
];

export function SettingsModal({
  isOpen,
  initialTab = 'account',
  user,
  userDisplayName,
  settings,
  activeMessagesMap,
  onUpdateSettings,
  onProfileDisplayNameUpdated,
  onRequestSignOut,
  onClearActiveStateAfterDeleteAll,
  onSyncPendingNow,
  isSyncingPending = false,
  onClose,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Account state
  const [nameInput, setNameInput] = useState(userDisplayName);
  const [savingName, setSavingName] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Voice preview state
  const [testingVoice, setTestingVoice] = useState(false);

  // Privacy actions state
  const [confirmClearAllConvs, setConfirmClearAllConvs] = useState(false);
  const [clearingAllConvs, setClearingAllConvs] = useState(false);
  const [cacheStatsNonce, setCacheStatsNonce] = useState(0);

  // Feedback form state
  const [feedbackType, setFeedbackType] = useState<'feedback' | 'bug'>('feedback');
  const [feedbackText, setFeedbackText] = useState('');
  const [sendingFeedback, setSendingFeedback] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setNameInput(userDisplayName);
      setStatusNotice(null);
      setShowDeleteConfirm(false);
      setDeleteConfirmText('');
      setDeletePassword('');
      setConfirmClearAllConvs(false);
      setCacheStatsNonce((n) => n + 1);
    }
  }, [isOpen, initialTab, userDisplayName]);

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

  const cacheStats = useMemo(() => {
    void cacheStatsNonce;
    return getUserCacheStats(user.uid);
  }, [user.uid, cacheStatsNonce]);

  const firestoreMetrics = useMemo(() => {
    void cacheStatsNonce;
    return getFirestoreMetrics();
  }, [cacheStatsNonce]);

  if (!isOpen) return null;

  const isPasswordUser = user.providerData.some((p) => p.providerId === 'password');
  const isGoogleUser = user.providerData.some((p) => p.providerId === 'google.com');

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = nameInput.trim();
    if (clean.length < 2) {
      setStatusNotice({ type: 'error', text: 'Introduz pelo menos 2 caracteres no nome.' });
      return;
    }
    setSavingName(true);
    setStatusNotice(null);
    try {
      await updateProfile(user, { displayName: clean });
      await updateUserPreferences(user.uid, { displayName: clean });
      onProfileDisplayNameUpdated(clean);
      setStatusNotice({ type: 'success', text: 'Nome do perfil atualizado com sucesso.' });
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível atualizar o nome.',
      });
    } finally {
      setSavingName(false);
    }
  };

  const handleAvatarPicked = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setStatusNotice(null);
    try {
      const dataUrl = await resizeAvatarImage(files[0]);
      onUpdateSettings({ ...settings, avatarDataUrl: dataUrl });
      setStatusNotice({ type: 'success', text: 'Fotografia de perfil atualizada.' });
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao atualizar fotografia.',
      });
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      setStatusNotice({
        type: 'error',
        text: 'A nova palavra-passe deve ter pelo menos 6 caracteres.',
      });
      return;
    }
    setChangingPassword(true);
    setStatusNotice(null);
    try {
      if (isPasswordUser && user.email) {
        if (!currentPassword) {
          throw new Error('Introduz a tua palavra-passe atual para confirmar.');
        }
        const cred = EmailAuthProvider.credential(user.email, currentPassword);
        await reauthenticateWithCredential(user, cred);
        await updatePassword(user, newPassword);
        setCurrentPassword('');
        setNewPassword('');
        setStatusNotice({ type: 'success', text: 'Palavra-passe alterada com sucesso.' });
      } else if (user.email) {
        await sendPasswordResetEmail(auth, user.email);
        setStatusNotice({
          type: 'success',
          text: 'Enviámos um link para definires ou redefinires a palavra-passe no teu email.',
        });
      }
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Não foi possível alterar a palavra-passe neste momento.',
      });
    } finally {
      setChangingPassword(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== 'ELIMINAR') {
      setStatusNotice({
        type: 'error',
        text: 'Escreve exatamente "ELIMINAR" para confirmar a eliminação permanente da conta.',
      });
      return;
    }

    setDeletingAccount(true);
    setStatusNotice(null);
    try {
      if (isPasswordUser && user.email) {
        if (!deletePassword) {
          throw new Error('Introduz a tua palavra-passe atual para confirmar a eliminação da conta.');
        }
        const cred = EmailAuthProvider.credential(user.email, deletePassword);
        await reauthenticateWithCredential(user, cred);
      } else if (isGoogleUser) {
        await reauthenticateWithPopup(user, new GoogleAuthProvider());
      }

      await deleteUserFirestoreAccountData(user.uid);
      await deleteUser(user);
      onClose();
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text:
          err instanceof Error
            ? `Não foi possível eliminar a conta: ${err.message}`
            : 'Não foi possível eliminar a conta. Verifica a tua autenticação recente.',
      });
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleToggleDeviceNotifications = async (enabled: boolean) => {
    if (!enabled) {
      onUpdateSettings({
        ...settings,
        notifications: { ...settings.notifications, deviceNotifications: false },
      });
      return;
    }

    if (typeof window === 'undefined' || !('Notification' in window)) {
      setStatusNotice({
        type: 'error',
        text: 'Este navegador não suporta notificações do dispositivo.',
      });
      return;
    }

    const permission =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();

    if (permission === 'granted') {
      onUpdateSettings({
        ...settings,
        notifications: { ...settings.notifications, deviceNotifications: true },
      });
      setStatusNotice({ type: 'success', text: 'Notificações do dispositivo ativadas.' });
    } else {
      onUpdateSettings({
        ...settings,
        notifications: { ...settings.notifications, deviceNotifications: false },
      });
      setStatusNotice({
        type: 'error',
        text: 'Permissão de notificações recusada nas definições do navegador.',
      });
    }
  };

  const handlePreviewVoice = async () => {
    if (testingVoice) {
      ttsAudio.stop();
      setTestingVoice(false);
      return;
    }
    try {
      setTestingVoice(true);
      const token = await user.getIdToken();
      const VOICE_SAMPLE_BY_LANG: Record<PreferredLanguage, string> = {
        pt: 'Olá! Eu sou o LUC AI. Esta é a tua voz selecionada.',
        en: 'Hello! I am LUC AI. Your voice settings are ready.',
        es: '¡Hola! Soy LUC AI. Tu configuración de voz está lista.',
        fr: 'Bonjour ! Je suis LUC AI. Votre voix est prête.',
        zh: '你好！我是 LUC AI。你的语音设置已就绪。',
        de: 'Hallo! Ich bin LUC AI. Deine Spracheinstellungen sind bereit.',
        it: 'Ciao! Sono LUC AI. Le tue impostazioni vocali sono pronte.',
        ja: 'こんにちは！私は LUC AI です。音声設定の準備が整いました。',
      };
      const sampleText = VOICE_SAMPLE_BY_LANG[settings.appLanguage] ?? VOICE_SAMPLE_BY_LANG.pt;

      await ttsAudio.speak(
        sampleText,
        token,
        settings.appLanguage,
        {
          onEnd: () => setTestingVoice(false),
          onError: (msg) => {
            setTestingVoice(false);
            setStatusNotice({ type: 'error', text: msg });
          },
        },
        {
          voiceName: settings.voice.voiceName,
          speechRate: settings.voice.speechRate,
        }
      );
    } catch {
      setTestingVoice(false);
    }
  };

  const handleExportHistory = () => {
    try {
      const json = exportUserCacheAsJson(user.uid, activeMessagesMap);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `luc-ai-historico-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusNotice({
        type: 'success',
        text: 'Histórico exportado em JSON para o teu dispositivo.',
      });
    } catch {
      setStatusNotice({ type: 'error', text: 'Não foi possível exportar o histórico.' });
    }
  };

  const handleClearLocalCache = () => {
    clearUserConversationCaches(user.uid);
    void clearUserAiImageHistory(user.uid);
    setCacheStatsNonce((n) => n + 1);
    setStatusNotice({
      type: 'success',
      text: 'Cache local e imagens temporárias limpas. As tuas conversas na nuvem permanecem intactas.',
    });
  };

  const handleDeleteAllConversations = async () => {
    setClearingAllConvs(true);
    setStatusNotice(null);
    try {
      await deleteAllUserConversations(user.uid);
      onClearActiveStateAfterDeleteAll();
      setConfirmClearAllConvs(false);
      setCacheStatsNonce((n) => n + 1);
      setStatusNotice({
        type: 'success',
        text: 'Todas as conversas guardadas foram eliminadas.',
      });
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao limpar conversas.',
      });
    } finally {
      setClearingAllConvs(false);
    }
  };

  const handleSendFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (feedbackText.trim().length < 5) {
      setStatusNotice({
        type: 'error',
        text: 'Escreve pelo menos 5 caracteres para enviar feedback.',
      });
      return;
    }
    setSendingFeedback(true);
    setStatusNotice(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ type: feedbackType, message: feedbackText.trim() }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Erro ao enviar mensagem.');
      }
      setFeedbackText('');
      setStatusNotice({
        type: 'success',
        text: data.message || 'Obrigado pelo teu feedback!',
      });
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível enviar o feedback.',
      });
    } finally {
      setSendingFeedback(false);
    }
  };

  const avatarSrc = settings.avatarDataUrl || user.photoURL || '';
  const userInitial = (userDisplayName || 'U').trim().charAt(0).toUpperCase();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Definições e conta do LUC AI"
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/72 backdrop-blur-xs luc-backdrop-in"
      onClick={onClose}
    >
      <div
        className="w-full h-dvh sm:h-[min(86vh,720px)] sm:max-w-4xl sm:rounded-2xl bg-white dark:bg-[#080D1F] border-0 sm:border border-slate-200 dark:border-white/12 shadow-2xl flex flex-col overflow-hidden text-slate-900 dark:text-slate-100 luc-animate-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <header className="shrink-0 px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-white/10 flex items-center justify-between bg-slate-50/90 dark:bg-[#0B1228]">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              Definições do LUC AI
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Conta, idioma, aparência, voz, privacidade e acessibilidade
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar definições"
            className="min-w-[44px] min-h-[44px] rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10 flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Body: Responsive Left Sidebar / Mobile Horizontal Tabs + Content */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          {/* Category Navigation */}
          <nav
            aria-label="Secções de definições"
            className="shrink-0 md:w-56 border-b md:border-b-0 md:border-r border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#060A18] p-2 sm:p-3 flex md:flex-col gap-1 overflow-x-auto md:overflow-y-auto"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setStatusNotice(null);
                  }}
                  className={`shrink-0 md:w-full min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-2.5 transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/6 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Scrollable Settings Panel */}
          <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-6 space-y-5">
            {statusNotice && (
              <div
                role="status"
                className={`rounded-xl px-3.5 py-2.5 text-xs sm:text-sm flex items-center justify-between gap-2 border ${
                  statusNotice.type === 'success'
                    ? 'bg-teal-500/10 border-teal-500/30 text-teal-800 dark:text-teal-200'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-800 dark:text-rose-200'
                }`}
              >
                <span>{statusNotice.text}</span>
                <button
                  type="button"
                  onClick={() => setStatusNotice(null)}
                  className="p-1 rounded-md opacity-70 hover:opacity-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* 1. CONTA */}
            {activeTab === 'account' && (
              <div className="space-y-6">
                {/* Avatar & Identity Card */}
                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-4">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Perfil do utilizador
                  </h3>

                  <div className="flex flex-wrap items-center gap-4">
                    <div className="relative w-16 h-16 rounded-2xl overflow-hidden bg-gradient-to-br from-violet-600 to-teal-500 flex items-center justify-center text-white font-display text-xl font-bold shrink-0">
                      {avatarSrc ? (
                        <img
                          src={avatarSrc}
                          alt={userDisplayName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span>{userInitial}</span>
                      )}
                    </div>

                    <div className="flex-1 min-w-[200px] space-y-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {userDisplayName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {user.email} · {user.emailVerified ? 'Email verificado' : 'Por verificar'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <input
                          ref={avatarInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            void handleAvatarPicked(e.target.files);
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => avatarInputRef.current?.click()}
                          className="min-h-[34px] px-3 rounded-lg bg-slate-200/80 dark:bg-[#141D3B] hover:bg-slate-300/80 dark:hover:bg-[#1B2750] text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          <Camera className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                          <span>Alterar foto</span>
                        </button>
                        {settings.avatarDataUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSettings({ ...settings, avatarDataUrl: '' })
                            }
                            className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-white/12 text-xs text-slate-600 dark:text-slate-300 hover:text-rose-500"
                          >
                            Remover foto
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Edit Display Name */}
                  <form onSubmit={(e) => void handleSaveName(e)} className="pt-2 space-y-2">
                    <label
                      htmlFor="settings-display-name"
                      className="block text-xs font-medium text-slate-600 dark:text-slate-300"
                    >
                      Nome de exibição
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="settings-display-name"
                        type="text"
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        maxLength={100}
                        className="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#060916] border border-slate-300 dark:border-white/12 text-sm focus:outline-none focus:border-teal-500"
                      />
                      <button
                        type="submit"
                        disabled={savingName}
                        className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60 shrink-0"
                      >
                        {savingName ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        <span>Guardar</span>
                      </button>
                    </div>
                  </form>
                </section>

                {/* Security / Password */}
                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                    <h3 className="font-display text-sm font-semibold">Segurança e palavra-passe</h3>
                  </div>

                  {isPasswordUser ? (
                    <form onSubmit={(e) => void handleChangePassword(e)} className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          placeholder="Palavra-passe atual"
                          autoComplete="current-password"
                          className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#060916] border border-slate-300 dark:border-white/12 text-xs sm:text-sm focus:outline-none focus:border-teal-500"
                        />
                        <input
                          type="password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Nova palavra-passe (mín. 6)"
                          autoComplete="new-password"
                          className="min-h-[40px] px-3 rounded-xl bg-white dark:bg-[#060916] border border-slate-300 dark:border-white/12 text-xs sm:text-sm focus:outline-none focus:border-teal-500"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={changingPassword}
                        className="min-h-[38px] px-4 rounded-xl bg-slate-900 dark:bg-[#141D3B] hover:opacity-90 text-white text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        {changingPassword && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>Atualizar palavra-passe</span>
                      </button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                      <span>A tua conta usa autenticação via Google.</span>
                      {user.email && (
                        <button
                          type="button"
                          onClick={() => void sendPasswordResetEmail(auth, user.email!).then(() => setStatusNotice({ type: 'success', text: 'Email para definir palavra-passe enviado.' })).catch((err) => setStatusNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erro ao enviar email.' }))}
                          className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-white/15 hover:bg-slate-200/60 dark:hover:bg-white/5 font-medium"
                        >
                          Enviar email de definição de senha
                        </button>
                      )}
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-200 dark:border-white/8 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap justify-between gap-2">
                    <span>Sessão ativa: {user.metadata.lastSignInTime ? new Date(user.metadata.lastSignInTime).toLocaleString('pt-PT') : 'Ativa'}</span>
                    <span>Método: {isGoogleUser ? 'Google' : 'Email e senha'}</span>
                  </div>
                </section>

                {/* Sign Out & Delete Account */}
                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold">Terminar sessão</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Mantém todas as conversas e dados guardados na tua conta.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onRequestSignOut();
                      }}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-white/15 hover:bg-slate-200/70 dark:hover:bg-white/10 text-xs sm:text-sm font-medium inline-flex items-center gap-2"
                    >
                      <LogOut className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                      <span>Terminar sessão</span>
                    </button>
                  </div>

                  <div className="pt-3 border-t border-slate-200 dark:border-white/8 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-rose-600 dark:text-rose-400">
                          Eliminar conta permanentemente
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Apaga definitivamente o teu perfil, conversas e acesso no LUC AI.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowDeleteConfirm((prev) => !prev)}
                        className="min-h-[38px] px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-semibold"
                      >
                        {showDeleteConfirm ? 'Cancelar' : 'Eliminar conta'}
                      </button>
                    </div>

                    {showDeleteConfirm && (
                      <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 space-y-3">
                        <div className="flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
                          <span>
                            Esta ação é irreversível. Todas as tuas conversas e o perfil serão removidos permanentemente. Escreve <strong>ELIMINAR</strong> abaixo para confirmar.
                          </span>
                        </div>
                        {isPasswordUser && (
                          <input
                            type="password"
                            value={deletePassword}
                            onChange={(e) => setDeletePassword(e.target.value)}
                            placeholder="Palavra-passe atual"
                            className="w-full min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#050814] border border-rose-400/40 text-xs"
                          />
                        )}
                        <input
                          type="text"
                          value={deleteConfirmText}
                          onChange={(e) => setDeleteConfirmText(e.target.value)}
                          placeholder='Escreve "ELIMINAR"'
                          className="w-full min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#050814] border border-rose-400/40 text-xs"
                        />
                        <button
                          type="button"
                          disabled={deletingAccount}
                          onClick={() => void handleDeleteAccount()}
                          className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                        >
                          {deletingAccount ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Trash2 className="w-4 h-4" />
                          )}
                          <span>Confirmar eliminação permanente</span>
                        </button>
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )}

            {/* 2. PERSONALIZAÇÃO */}
            {activeTab === 'personalization' && (
              <div className="space-y-5">
                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-4">
                  <h3 className="font-display text-sm font-semibold">Idiomas</h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                        Idioma da interface
                      </label>
                      <select
                        value={settings.appLanguage}
                        onChange={(e) => {
                          const lang = e.target.value as PreferredLanguage;
                          onUpdateSettings({ ...settings, appLanguage: lang });
                          void updateUserPreferences(user.uid, { preferredLanguage: lang }).catch(() => {});
                        }}
                        className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#060916] border border-slate-300 dark:border-white/12 text-sm"
                      >
                        <option value="pt">Português</option>
                        <option value="en">English</option>
                        <option value="es">Español</option>
                        <option value="fr">Français</option>
                        <option value="zh">中文 (Chinês)</option>
                        <option value="de">Deutsch (Alemão)</option>
                        <option value="it">Italiano</option>
                        <option value="ja">日本語 (Japonês)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                        Idioma das respostas da IA
                      </label>
                      <select
                        value={settings.responseLanguage}
                        onChange={(e) =>
                          onUpdateSettings({
                            ...settings,
                            responseLanguage: e.target.value as ResponseLanguage,
                          })
                        }
                        className="w-full min-h-[42px] px-3 rounded-xl bg-white dark:bg-[#060916] border border-slate-300 dark:border-white/12 text-sm"
                      >
                        <option value="auto">Detetar automaticamente (Recomendado)</option>
                        <option value="pt">Sempre Português</option>
                        <option value="en">Sempre English</option>
                        <option value="es">Sempre Español</option>
                        <option value="fr">Sempre Français</option>
                        <option value="zh">Sempre 中文 (Chinês)</option>
                        <option value="de">Sempre Deutsch (Alemão)</option>
                        <option value="it">Sempre Italiano</option>
                        <option value="ja">Sempre 日本語 (Japonês)</option>
                      </select>
                    </div>
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-4">
                  <h3 className="font-display text-sm font-semibold">Aparência e tema</h3>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'dark', label: 'Escuro' },
                        { id: 'light', label: 'Claro' },
                        { id: 'system', label: 'Automático' },
                      ] as Array<{ id: ThemePreference; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateSettings({ ...settings, theme: opt.id })}
                        className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-medium border transition-colors ${
                          settings.theme === opt.id
                            ? 'bg-violet-600 border-violet-500 text-white'
                            : 'bg-white dark:bg-[#060916] border-slate-300 dark:border-white/12 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-4">
                  <h3 className="font-display text-sm font-semibold">Estilo de resposta e instruções</h3>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'concise', label: 'Direto' },
                        { id: 'balanced', label: 'Equilibrado' },
                        { id: 'detailed', label: 'Detalhado' },
                      ] as Array<{ id: ResponseStyle; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateSettings({ ...settings, responseStyle: opt.id })}
                        className={`min-h-[40px] rounded-xl text-xs sm:text-sm font-medium border transition-colors ${
                          settings.responseStyle === opt.id
                            ? 'bg-teal-600 border-teal-500 text-white'
                            : 'bg-white dark:bg-[#060916] border-slate-300 dark:border-white/12 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Instruções personalizadas para o LUC AI (opcional)
                    </label>
                    <textarea
                      rows={3}
                      maxLength={600}
                      value={settings.customInstructions}
                      onChange={(e) =>
                        onUpdateSettings({ ...settings, customInstructions: e.target.value })
                      }
                      placeholder="Ex: Explica com exemplos do quotidiano, usa tópicos curtos, evita termos excessivamente técnicos..."
                      className="w-full p-3 rounded-xl bg-white dark:bg-[#060916] border border-slate-300 dark:border-white/12 text-xs sm:text-sm resize-none focus:outline-none focus:border-teal-500"
                    />
                  </div>
                </section>
              </div>
            )}

            {/* 3. NOTIFICAÇÕES */}
            {activeTab === 'notifications' && (
              <div className="space-y-4">
                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 divide-y divide-slate-200 dark:divide-white/8">
                  <div className="py-3 first:pt-0 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium">Notificações do dispositivo</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Alertar quando uma resposta longa terminar em segundo plano.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.notifications.deviceNotifications}
                      onChange={(e) => void handleToggleDeviceNotifications(e.target.checked)}
                      className="w-5 h-5 accent-violet-600"
                    />
                  </div>

                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium">Alertas de estado e quota</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Mostrar avisos claros quando o servidor estiver em pausa temporária.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.notifications.responseAlerts}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          notifications: {
                            ...settings.notifications,
                            responseAlerts: e.target.checked,
                          },
                        })
                      }
                      className="w-5 h-5 accent-violet-600"
                    />
                  </div>

                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium">Novidades e atualizações</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Informar sobre novas ferramentas educativas do LUC AI.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.notifications.productUpdates}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          notifications: {
                            ...settings.notifications,
                            productUpdates: e.target.checked,
                          },
                        })
                      }
                      className="w-5 h-5 accent-violet-600"
                    />
                  </div>

                  <div className="py-3 last:pb-0 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium">Preferências de email</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Receber resumos ocasionais e avisos importantes de conta.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.notifications.emailUpdates}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          notifications: {
                            ...settings.notifications,
                            emailUpdates: e.target.checked,
                          },
                        })
                      }
                      className="w-5 h-5 accent-violet-600"
                    />
                  </div>
                </section>
              </div>
            )}

            {/* 4. ACESSIBILIDADE */}
            {activeTab === 'accessibility' && (
              <div className="space-y-4">
                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-4">
                  <h3 className="font-display text-sm font-semibold">Tamanho do texto</h3>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        { id: 'small', label: 'Pequeno' },
                        { id: 'normal', label: 'Normal' },
                        { id: 'large', label: 'Grande' },
                        { id: 'xlarge', label: 'Muito grande' },
                      ] as Array<{ id: FontSizeScale; label: string }>
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          onUpdateSettings({
                            ...settings,
                            accessibility: { ...settings.accessibility, fontSize: item.id },
                          })
                        }
                        className={`min-h-[40px] rounded-xl text-xs sm:text-sm font-medium border transition-colors ${
                          settings.accessibility.fontSize === item.id
                            ? 'bg-violet-600 border-violet-500 text-white'
                            : 'bg-white dark:bg-[#060916] border-slate-300 dark:border-white/12'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 divide-y divide-slate-200 dark:divide-white/8">
                  <div className="py-3 first:pt-0 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium">Leitura confortável</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Aumenta o espaçamento entre linhas e parágrafos nas respostas.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.accessibility.comfortableReading}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          accessibility: {
                            ...settings.accessibility,
                            comfortableReading: e.target.checked,
                          },
                        })
                      }
                      className="w-5 h-5 accent-violet-600"
                    />
                  </div>

                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium">Alto contraste</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Reforça bordas e contraste de leitura em textos e cartões.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.accessibility.highContrast}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          accessibility: {
                            ...settings.accessibility,
                            highContrast: e.target.checked,
                          },
                        })
                      }
                      className="w-5 h-5 accent-violet-600"
                    />
                  </div>

                  <div className="py-3 last:pb-0 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium">Reduzir animações</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Minimiza transições visuais e efeitos de movimento.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.accessibility.reduceMotion}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          accessibility: {
                            ...settings.accessibility,
                            reduceMotion: e.target.checked,
                          },
                        })
                      }
                      className="w-5 h-5 accent-violet-600"
                    />
                  </div>
                </section>
              </div>
            )}

            {/* 5. VOZ E ÁUDIO */}
            {activeTab === 'voice' && (
              <div className="space-y-4">
                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium">Ativar modo de voz</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Permite conversar por microfone em tempo real e ouvir respostas.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.voice.voiceModeEnabled}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          voice: { ...settings.voice, voiceModeEnabled: e.target.checked },
                        })
                      }
                      className="w-5 h-5 accent-violet-600"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-3 border-t border-slate-200 dark:border-white/8">
                    <div>
                      <p className="text-sm font-medium">Leitura automática das respostas</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Reproduzir em voz automaticamente quando o LUC AI responder.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.voice.autoPlayResponses}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          voice: { ...settings.voice, autoPlayResponses: e.target.checked },
                        })
                      }
                      className="w-5 h-5 accent-violet-600"
                    />
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-semibold">Escolher voz do LUC AI</h3>
                    <button
                      type="button"
                      onClick={() => void handlePreviewVoice()}
                      className="min-h-[34px] px-3 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/30 text-xs font-medium text-teal-700 dark:text-teal-300 inline-flex items-center gap-1.5"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>{testingVoice ? 'Parar teste' : 'Testar voz'}</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {AVAILABLE_VOICES.map((voice) => {
                      const active = settings.voice.voiceName === voice.id;
                      return (
                        <button
                          key={voice.id}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              ...settings,
                              voice: { ...settings.voice, voiceName: voice.id as GeminiVoiceName },
                            })
                          }
                          className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                            active
                              ? 'bg-violet-600/15 border-violet-500/60'
                              : 'bg-white dark:bg-[#060916] border-slate-200 dark:border-white/10 hover:border-teal-400/40'
                          }`}
                        >
                          <div>
                            <p className="text-sm font-semibold">{voice.label}</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {voice.description}
                            </p>
                          </div>
                          {active && <Check className="w-4 h-4 text-violet-500 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>

                  <div className="pt-2">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
                      Velocidade da fala ({settings.voice.speechRate.toFixed(2)}x)
                    </label>
                    <div className="grid grid-cols-4 gap-2">
                      {[0.85, 1.0, 1.15, 1.3].map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              ...settings,
                              voice: { ...settings.voice, speechRate: rate },
                            })
                          }
                          className={`min-h-[38px] rounded-xl text-xs font-medium border ${
                            Math.abs(settings.voice.speechRate - rate) < 0.02
                              ? 'bg-teal-600 border-teal-500 text-white'
                              : 'bg-white dark:bg-[#060916] border-slate-300 dark:border-white/12'
                          }`}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>
                  </div>
                </section>
              </div>
            )}

            {/* 5b. IA OFFLINE */}
            {activeTab === 'offline' && (
              <OfflineAiSettingsSection
                uid={user.uid}
                onSyncPendingNow={onSyncPendingNow}
                isSyncingPending={isSyncingPending}
              />
            )}

            {/* 6. PRIVACIDADE E DADOS */}
            {activeTab === 'privacy' && (
              <div className="space-y-4">
                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Database className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                    <h3 className="font-display text-sm font-semibold">
                      Armazenamento local e eficiência Firestore
                    </h3>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                    <div className="rounded-xl bg-white dark:bg-[#060916] border border-slate-200 dark:border-white/8 p-3">
                      <p className="text-base font-bold tabular-nums">{cacheStats.cachedConversations}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Conversas em cache</p>
                    </div>
                    <div className="rounded-xl bg-white dark:bg-[#060916] border border-slate-200 dark:border-white/8 p-3">
                      <p className="text-base font-bold tabular-nums">{cacheStats.cachedMessages}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Mensagens em cache</p>
                    </div>
                    <div className="rounded-xl bg-white dark:bg-[#060916] border border-slate-200 dark:border-white/8 p-3">
                      <p className="text-base font-bold tabular-nums text-teal-600 dark:text-teal-400">
                        {firestoreMetrics.readsSavedByCache}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Leituras poupadas</p>
                    </div>
                    <div className="rounded-xl bg-white dark:bg-[#060916] border border-slate-200 dark:border-white/8 p-3">
                      <p className="text-base font-bold tabular-nums text-violet-600 dark:text-violet-400">
                        {Math.max(1, Math.round(cacheStats.bytesUsed / 1024))} KB
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Cache isolada</p>
                    </div>
                  </div>

                  <div className="pt-2 flex items-center justify-between gap-4 border-t border-slate-200 dark:border-white/8">
                    <div>
                      <p className="text-sm font-medium">Guardar histórico na nuvem (Firestore)</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Desativa se quiseres manter novas conversas apenas em cache local temporária.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.privacy.saveCloudHistory}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          privacy: { ...settings.privacy, saveCloudHistory: e.target.checked },
                        })
                      }
                      className="w-5 h-5 accent-violet-600"
                    />
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-3">
                  <h3 className="font-display text-sm font-semibold">Gestão dos teus dados</h3>
                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={handleExportHistory}
                      className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      <span>Exportar histórico (JSON)</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleClearLocalCache}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-white/15 hover:bg-slate-200/70 dark:hover:bg-white/10 text-xs sm:text-sm font-medium"
                    >
                      Limpar cache local
                    </button>

                    <button
                      type="button"
                      onClick={() => setConfirmClearAllConvs((prev) => !prev)}
                      className="min-h-[40px] px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs sm:text-sm font-medium inline-flex items-center gap-2"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Apagar todas as conversas</span>
                    </button>
                  </div>

                  {confirmClearAllConvs && (
                    <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-rose-800 dark:text-rose-200">
                        Tens a certeza? Todas as conversas guardadas serão removidas.
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmClearAllConvs(false)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-white/15"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={clearingAllConvs}
                          onClick={() => void handleDeleteAllConversations()}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold"
                        >
                          {clearingAllConvs ? 'A apagar...' : 'Confirmar'}
                        </button>
                      </div>
                    </div>
                  )}

                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed pt-2 border-t border-slate-200 dark:border-white/8">
                    Privacidade LUC AI: Os dados de cada conta estão isolados por UID no Firestore e na cache local. Ao terminar sessão, a cache privada deste dispositivo é apagada automaticamente.
                  </p>
                </section>
              </div>
            )}

            {/* 7. SOBRE O LUC AI */}
            {activeTab === 'about' && (
              <div className="space-y-4">
                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-bold">LUC AI</h3>
                    <span className="px-2.5 py-0.5 rounded-full bg-teal-500/15 border border-teal-500/30 text-teal-700 dark:text-teal-300 text-xs font-mono">
                      v2.0.0
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Assistente inteligente multimodal criado por <strong>Lucas Lunguenda</strong> (lucaslunguenda@gmail.com) com suporte a streaming rápido, modo de voz em tempo real, diagramas educativos e roteiros de estudo.
                  </p>
                  <div className="pt-2 text-xs text-slate-500 dark:text-slate-400 space-y-1">
                    <p><strong>Atalhos úteis:</strong> <code className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-white/10 font-mono">Ctrl+K</code> focar mensagem · <code className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-white/10 font-mono">Esc</code> sair da voz / parar geração.</p>
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0C1226] p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <MessageSquarePlus className="w-4 h-4 text-violet-500" />
                    <h3 className="font-display text-sm font-semibold">
                      Enviar feedback ou reportar problema
                    </h3>
                  </div>

                  <form onSubmit={(e) => void handleSendFeedback(e)} className="space-y-3">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setFeedbackType('feedback')}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-medium border ${
                          feedbackType === 'feedback'
                            ? 'bg-violet-600 border-violet-500 text-white'
                            : 'bg-white dark:bg-[#060916] border-slate-300 dark:border-white/12'
                        }`}
                      >
                        Sugestão / Feedback
                      </button>
                      <button
                        type="button"
                        onClick={() => setFeedbackType('bug')}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-medium border ${
                          feedbackType === 'bug'
                            ? 'bg-rose-600 border-rose-500 text-white'
                            : 'bg-white dark:bg-[#060916] border-slate-300 dark:border-white/12'
                        }`}
                      >
                        Reportar erro
                      </button>
                    </div>

                    <textarea
                      rows={3}
                      maxLength={1500}
                      value={feedbackText}
                      onChange={(e) => setFeedbackText(e.target.value)}
                      placeholder="Descreve a tua sugestão ou o problema encontrado..."
                      className="w-full p-3 rounded-xl bg-white dark:bg-[#060916] border border-slate-300 dark:border-white/12 text-xs sm:text-sm resize-none focus:outline-none focus:border-teal-500"
                    />

                    <button
                      type="submit"
                      disabled={sendingFeedback}
                      className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
                    >
                      {sendingFeedback && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>Enviar mensagem</span>
                    </button>
                  </form>
                </section>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
