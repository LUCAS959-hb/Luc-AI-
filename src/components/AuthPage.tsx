import React, { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  User as UserIcon,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { InstallAppModal } from './InstallAppModal';
import { LucLogo } from './LucLogo';
import { PWAInstallButton } from './PWAInstallButton';

type AuthMode = 'login' | 'register' | 'reset';

function mapFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (code) {
    case 'auth/invalid-email':
      return 'O endereço de email introduzido não é válido.';
    case 'auth/user-disabled':
      return 'Esta conta foi desativada. Contacta o suporte.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Email ou palavra-passe incorretos. Verifica os teus dados e tenta novamente.';
    case 'auth/email-already-in-use':
      return 'Já existe uma conta registada com este email. Tenta iniciar sessão.';
    case 'auth/weak-password':
      return 'A palavra-passe é demasiado fraca. Utiliza pelo menos 6 caracteres.';
    case 'auth/too-many-requests':
      return 'Demasiadas tentativas seguidas. Aguarda alguns minutos antes de tentar novamente.';
    case 'auth/network-request-failed':
      return 'Sem ligação à internet. Verifica a tua rede e tenta novamente.';
    case 'auth/popup-closed-by-user':
      return 'A janela de autenticação Google foi fechada antes de concluir.';
    case 'auth/popup-blocked':
      return 'O navegador bloqueou a janela Google. A redirecionar ou permite popups para entrar.';
    case 'auth/unauthorized-domain':
      return 'Este domínio ainda não está autorizado na Consola do Firebase (Authentication > Settings > Authorized domains). Adiciona o endereço público atual da aplicação.';
    case 'auth/operation-not-allowed':
      return 'O método Email/Palavra-passe ainda não está ativado na Consola do Firebase (Authentication > Sign-in method > Email/Password). Podes ativá-lo na Consola ou entrar com Google abaixo.';
    default:
      return error instanceof Error
        ? `Não foi possível concluir a autenticação (${error.message}).`
        : 'Ocorreu um erro inesperado durante a autenticação.';
  }
}

export function AuthPage() {
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [installModalOpen, setInstallModalOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('install') === '1';
  });

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const validateEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const cleanEmail = email.trim();
    if (!validateEmail(cleanEmail)) {
      setErrorMsg('Introduz um endereço de email válido.');
      return;
    }

    if (mode === 'reset') {
      setLoading(true);
      try {
        await sendPasswordResetEmail(auth, cleanEmail);
        setSuccessMsg(
          'Enviámos um link de recuperação para o teu email. Verifica a caixa de entrada e a pasta de spam.'
        );
      } catch (err) {
        setErrorMsg(mapFirebaseAuthError(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (password.length < 6) {
      setErrorMsg('A palavra-passe deve ter pelo menos 6 caracteres.');
      return;
    }

    if (mode === 'register' && name.trim().length < 2) {
      setErrorMsg('Introduz o teu nome (mínimo 2 caracteres).');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      } else {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        if (name.trim()) {
          await updateProfile(cred.user, { displayName: name.trim() });
        }
        await sendEmailVerification(cred.user);
      }
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void getRedirectResult(auth).catch((err) => {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code) {
        setErrorMsg(mapFirebaseAuthError(err));
      }
    });
  }, []);

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setGoogleLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'auth/popup-blocked') {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          setErrorMsg(mapFirebaseAuthError(redirectErr));
        }
      } else {
        setErrorMsg(mapFirebaseAuthError(err));
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-[#040712] text-slate-100 flex flex-col items-center justify-center px-4 py-8 relative overflow-hidden">
      {/* Subtle geometric dark navy ambient glow */}
      <div
        className="pointer-events-none absolute -top-36 left-1/2 -translate-x-1/2 w-[540px] h-[340px] rounded-full opacity-30 blur-3xl"
        style={{
          background: 'radial-gradient(circle, rgba(124,58,237,0.55) 0%, rgba(45,212,191,0.2) 55%, transparent 75%)',
        }}
      />

      <div className="w-full max-w-[420px] relative z-10 luc-animate-in">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center mb-7">
          <div className="mb-3 p-3 rounded-2xl bg-[#0B1228] border border-violet-500/25 shadow-lg shadow-violet-950/40">
            <LucLogo size={48} />
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            LUC AI
          </h1>
          <p className="mt-1 text-sm text-teal-400/90 font-medium">por Lucas Lunguenda</p>
        </div>

        {/* Auth Card */}
        <div className="bg-[#0A1022]/95 border border-white/10 rounded-2xl p-6 sm:p-7 shadow-2xl shadow-black/60 backdrop-blur-md luc-glow-border">
          {mode !== 'reset' ? (
            <div
              role="tablist"
              aria-label="Modo de autenticação"
              className="grid grid-cols-2 gap-1.5 p-1 bg-[#060916] border border-white/8 rounded-xl mb-6"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                onClick={() => switchMode('login')}
                className={`min-h-[42px] rounded-lg text-sm font-medium transition-all whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-md shadow-violet-900/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                onClick={() => switchMode('register')}
                className={`min-h-[42px] rounded-lg text-sm font-medium transition-all whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-md shadow-violet-900/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Criar conta
              </button>
            </div>
          ) : (
            <div className="mb-5">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="inline-flex items-center gap-1.5 text-sm text-teal-400 hover:text-teal-300 font-medium min-h-[40px]"
              >
                <ArrowLeft className="w-4 h-4" />
                Voltar ao início de sessão
              </button>
              <h2 className="font-display text-lg font-semibold text-white mt-1">
                Recuperar palavra-passe
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Indica o teu email para receberes as instruções de redefinição.
              </p>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs sm:text-sm leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              className="mb-4 flex items-start gap-2.5 p-3.5 rounded-xl bg-teal-500/10 border border-teal-500/30 text-teal-200 text-xs sm:text-sm leading-relaxed"
            >
              <CheckCircle2 className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {mode === 'register' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Nome completo
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="O teu nome"
                    maxLength={100}
                    className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#070B19] border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400/70 focus:ring-2 focus:ring-teal-400/20 transition-colors"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300 mb-1.5">
                Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="exemplo@email.com"
                  maxLength={320}
                  className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#070B19] border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400/70 focus:ring-2 focus:ring-teal-400/20 transition-colors"
                />
              </div>
            </div>

            {mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300">
                    Palavra-passe
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      className="text-xs text-teal-400 hover:text-teal-300 transition-colors py-1"
                    >
                      Esqueceu-se da palavra-passe?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    className="w-full min-h-[46px] pl-10 pr-12 rounded-xl bg-[#070B19] border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400/70 focus:ring-2 focus:ring-teal-400/20 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ocultar palavra-passe' : 'Mostrar palavra-passe'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-slate-200 rounded-lg"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading || googleLoading}
              className="w-full min-h-[48px] mt-2 rounded-xl bg-gradient-to-r from-violet-600 via-purple-600 to-violet-700 hover:from-violet-500 hover:to-purple-500 text-white font-semibold text-sm shadow-lg shadow-violet-900/40 transition-all active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {mode === 'login'
                  ? 'Entrar no LUC AI'
                  : mode === 'register'
                    ? 'Criar conta'
                    : 'Enviar email de recuperação'}
              </span>
            </button>
          </form>

          {mode !== 'reset' && (
            <>
              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-white/10" />
                <span className="text-xs text-slate-400">ou</span>
                <div className="h-px flex-1 bg-white/10" />
              </div>

              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={loading || googleLoading}
                className="w-full min-h-[46px] rounded-xl bg-[#0D142B] hover:bg-[#131C3A] border border-white/12 text-slate-100 text-sm font-medium transition-colors flex items-center justify-center gap-2.5 disabled:opacity-60"
              >
                {googleLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-teal-400" />
                ) : (
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M12 5c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.77 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.91 6.16-4.91z"
                    />
                    <path
                      fill="#4285F4"
                      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.86 3c2.26-2.09 3.56-5.17 3.56-8.82z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-2.86 0-5.29-2.31-6.16-4.91H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                  </svg>
                )}
                <span>Continuar com Google</span>
              </button>
            </>
          )}
        </div>

        <div className="mt-4">
          <PWAInstallButton
            variant="auth"
            onOpenInstallModal={() => setInstallModalOpen(true)}
          />
        </div>

        <p className="mt-5 text-center text-xs text-slate-500">
          Assistente criado por Lucas Lunguenda
        </p>
      </div>

      <InstallAppModal
        isOpen={installModalOpen}
        onClose={() => setInstallModalOpen(false)}
      />
    </div>
  );
}

interface EmailVerificationGateProps {
  user: User;
  onVerified: () => Promise<void>;
}

export function EmailVerificationGate({ user, onVerified }: EmailVerificationGateProps) {
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCheck = async () => {
    setChecking(true);
    setError(null);
    setMessage(null);
    try {
      await user.reload();
      await onVerified();
      if (!auth.currentUser?.emailVerified) {
        setError('O teu email ainda não aparece como verificado. Clica no link enviado para a tua caixa de entrada.');
      }
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    setResending(true);
    setError(null);
    setMessage(null);
    try {
      await sendEmailVerification(user);
      setMessage('Enviámos um novo email de verificação. Verifica também a pasta de spam.');
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-[#050814] text-slate-100 flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-[420px] bg-[#0B1124] border border-white/10 rounded-2xl p-6 sm:p-7 shadow-2xl">
        <div className="flex flex-col items-center text-center mb-5">
          <LucLogo size={44} className="mb-3" />
          <h1 className="font-display text-xl font-bold text-white">Verifica o teu email</h1>
          <p className="mt-2 text-sm text-slate-300 leading-relaxed">
            Para proteger a tua conta e os teus dados, enviámos um link de confirmação para{' '}
            <span className="text-teal-400 font-medium">{user.email}</span>.
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs">
            {error}
          </div>
        )}

        {message && (
          <div className="mb-4 p-3 rounded-xl bg-teal-500/10 border border-teal-500/30 text-teal-200 text-xs">
            {message}
          </div>
        )}

        <div className="space-y-3">
          <button
            type="button"
            onClick={handleCheck}
            disabled={checking}
            className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            <span>Já verifiquei o email</span>
          </button>

          <button
            type="button"
            onClick={handleResend}
            disabled={resending}
            className="w-full min-h-[44px] rounded-xl bg-[#0F1730] hover:bg-[#162042] border border-white/10 text-slate-200 text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {resending && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Reenviar email de verificação</span>
          </button>

          <button
            type="button"
            onClick={() => signOut(auth)}
            className="w-full min-h-[44px] rounded-xl text-slate-400 hover:text-white text-sm transition-colors"
          >
            Sair / Usar outra conta
          </button>
        </div>
      </div>
    </div>
  );
}
