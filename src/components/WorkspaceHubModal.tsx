import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  LogOut,
  Mail,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  clearWorkspaceAccessToken,
  connectGoogleWorkspace,
  fetchChatMessages,
  fetchChatSpaces,
  fetchGmailMessages,
  hasWorkspaceAccessToken,
  sendChatMessage,
  sendGmailMessage,
  type ChatSpaceItem,
  type ChatSpaceMessageItem,
  type GmailSummaryItem,
} from '../lib/workspaceClient';

interface WorkspaceHubModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type WorkspaceTab = 'gmail' | 'chat';

type PendingConfirmAction =
  | { kind: 'gmail'; to: string; subject: string; body: string }
  | { kind: 'chat'; spaceName: string; spaceLabel: string; text: string };

export function WorkspaceHubModal({ isOpen, onClose }: WorkspaceHubModalProps) {
  const [authorized, setAuthorized] = useState(() => hasWorkspaceAccessToken());
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('gmail');
  const [connecting, setConnecting] = useState(false);

  const [gmailLoading, setGmailLoading] = useState(false);
  const [gmailList, setGmailList] = useState<GmailSummaryItem[]>([]);
  const [gmailQuery, setGmailQuery] = useState('');
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');

  const [chatLoading, setChatLoading] = useState(false);
  const [spaces, setSpaces] = useState<ChatSpaceItem[]>([]);
  const [selectedSpace, setSelectedSpace] = useState<ChatSpaceItem | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatSpaceMessageItem[]>([]);
  const [chatDraft, setChatDraft] = useState('');

  const [statusError, setStatusError] = useState<{
    message: string;
    setupUrl?: string;
  } | null>(null);
  const [statusSuccess, setStatusSuccess] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    setAuthorized(hasWorkspaceAccessToken());
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingConfirm) {
          setPendingConfirm(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, pendingConfirm]);

  const loadGmail = async (searchQuery?: string) => {
    setGmailLoading(true);
    setStatusError(null);
    try {
      const list = await fetchGmailMessages(searchQuery);
      setGmailList(list);
    } catch (err) {
      const typed = err as Error & { status?: number; setupUrl?: string };
      if (typed.status === 401) setAuthorized(false);
      setStatusError({ message: typed.message, setupUrl: typed.setupUrl });
    } finally {
      setGmailLoading(false);
    }
  };

  const loadSpaces = async () => {
    setChatLoading(true);
    setStatusError(null);
    try {
      const list = await fetchChatSpaces();
      setSpaces(list);
      if (list.length > 0 && !selectedSpace) {
        setSelectedSpace(list[0]);
        const msgs = await fetchChatMessages(list[0].name);
        setChatMessages(msgs);
      }
    } catch (err) {
      const typed = err as Error & { status?: number; setupUrl?: string };
      if (typed.status === 401) setAuthorized(false);
      setStatusError({ message: typed.message, setupUrl: typed.setupUrl });
    } finally {
      setChatLoading(false);
    }
  };

  const handleSelectSpace = async (space: ChatSpaceItem) => {
    setSelectedSpace(space);
    setChatLoading(true);
    setStatusError(null);
    try {
      const msgs = await fetchChatMessages(space.name);
      setChatMessages(msgs);
    } catch (err) {
      const typed = err as Error & { setupUrl?: string };
      setStatusError({ message: typed.message, setupUrl: typed.setupUrl });
    } finally {
      setChatLoading(false);
    }
  };

  const handleAuthorize = async () => {
    setConnecting(true);
    setStatusError(null);
    setStatusSuccess(null);
    try {
      await connectGoogleWorkspace();
      setAuthorized(true);
      setStatusSuccess('Google Workspace ligado em memória nesta sessão.');
      if (activeTab === 'gmail') {
        void loadGmail();
      } else {
        void loadSpaces();
      }
    } catch (err) {
      setStatusError({
        message: err instanceof Error ? err.message : 'Falha ao autorizar Google Workspace.',
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = () => {
    clearWorkspaceAccessToken();
    setAuthorized(false);
    setGmailList([]);
    setSpaces([]);
    setSelectedSpace(null);
    setChatMessages([]);
    setStatusSuccess(null);
    setStatusError(null);
  };

  const handleConfirmSend = async () => {
    if (!pendingConfirm) return;
    setSending(true);
    setStatusError(null);
    setStatusSuccess(null);
    try {
      if (pendingConfirm.kind === 'gmail') {
        await sendGmailMessage({
          to: pendingConfirm.to,
          subject: pendingConfirm.subject,
          body: pendingConfirm.body,
        });
        setEmailTo('');
        setEmailSubject('');
        setEmailBody('');
        setStatusSuccess(`Email enviado para ${pendingConfirm.to}.`);
        void loadGmail(gmailQuery.trim() || undefined);
      } else {
        await sendChatMessage({
          spaceName: pendingConfirm.spaceName,
          text: pendingConfirm.text,
        });
        setChatDraft('');
        setStatusSuccess(`Mensagem enviada em ${pendingConfirm.spaceLabel}.`);
        const msgs = await fetchChatMessages(pendingConfirm.spaceName);
        setChatMessages(msgs);
      }
      setPendingConfirm(null);
    } catch (err) {
      const typed = err as Error & { status?: number; setupUrl?: string };
      if (typed.status === 401) setAuthorized(false);
      setStatusError({ message: typed.message, setupUrl: typed.setupUrl });
      setPendingConfirm(null);
    } finally {
      setSending(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Google Workspace (Gmail e Google Chat)"
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[90vh] rounded-2xl overflow-hidden bg-white dark:bg-[#0B1126] border border-slate-200 dark:border-white/14 shadow-2xl flex flex-col"
      >
        {/* Header */}
        <div className="shrink-0 px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-white/10 bg-[#F8FAFC] dark:bg-[#0E162D] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
              Google Workspace · Gmail &amp; Google Chat
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Acesso autorizado apenas em memória durante a sessão atual, com confirmação antes de cada envio.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {authorized && (
              <button
                type="button"
                onClick={handleDisconnect}
                className="min-h-[34px] px-3 rounded-xl bg-slate-200/80 dark:bg-white/8 hover:bg-rose-500/15 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-rose-600 dark:hover:text-rose-300 inline-flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Desligar sessão</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar Google Workspace"
              className="w-9 h-9 rounded-xl hover:bg-slate-200/70 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="shrink-0 px-4 sm:px-5 py-2.5 border-b border-slate-200 dark:border-white/10 flex items-center justify-between gap-2 bg-white dark:bg-[#0B1126]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('gmail');
                setStatusError(null);
                if (authorized && gmailList.length === 0) void loadGmail();
              }}
              className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                activeTab === 'gmail'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-white/6 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/10'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Gmail</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('chat');
                setStatusError(null);
                if (authorized && spaces.length === 0) void loadSpaces();
              }}
              className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                activeTab === 'chat'
                  ? 'bg-teal-600 text-white'
                  : 'bg-slate-100 dark:bg-white/6 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/10'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Google Chat</span>
            </button>
          </div>

          {authorized && (
            <button
              type="button"
              onClick={() =>
                activeTab === 'gmail'
                  ? void loadGmail(gmailQuery.trim() || undefined)
                  : void loadSpaces()
              }
              disabled={gmailLoading || chatLoading}
              className="min-h-[34px] px-3 rounded-xl bg-slate-100 dark:bg-white/6 hover:bg-slate-200 dark:hover:bg-white/12 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${(gmailLoading || chatLoading) ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {statusSuccess && (
            <div className="rounded-xl bg-teal-500/12 border border-teal-500/30 px-3.5 py-2.5 text-xs text-teal-800 dark:text-teal-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusSuccess}</span>
            </div>
          )}

          {statusError && (
            <div className="rounded-xl bg-amber-500/12 border border-amber-500/35 px-3.5 py-3 text-xs text-amber-900 dark:text-amber-100 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <span>{statusError.message}</span>
              </div>
              {statusError.setupUrl && (
                <a
                  href={statusError.setupUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-semibold text-[11px]"
                >
                  <span>Configurar Google Chat API na Consola Cloud</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          {!authorized ? (
            <div className="rounded-2xl border border-slate-200 dark:border-white/12 bg-slate-50 dark:bg-[#0E162D] p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center mx-auto">
                <ShieldCheck className="w-6 h-6 text-indigo-600 dark:text-teal-300" />
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Ligar conta Google Workspace
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Autoriza o acesso pontual ao teu Gmail e Google Chat para consultar mensagens recentes e enviar respostas diretamente a partir do LUC AI.
                </p>
              </div>
              <button
                type="button"
                disabled={connecting}
                onClick={() => void handleAuthorize()}
                className="min-h-[42px] px-5 rounded-xl bg-gradient-to-r from-indigo-600 to-teal-600 hover:from-indigo-500 hover:to-teal-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shadow-md disabled:opacity-60"
              >
                {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                <span>{connecting ? 'A autorizar...' : 'Autorizar Google Workspace'}</span>
              </button>
            </div>
          ) : activeTab === 'gmail' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Inbox */}
              <div className="rounded-2xl border border-slate-200 dark:border-white/12 bg-slate-50/70 dark:bg-[#0E162D] p-3.5 space-y-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadGmail(gmailQuery.trim() || undefined);
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={gmailQuery}
                    onChange={(e) => setGmailQuery(e.target.value)}
                    placeholder="Pesquisar no Gmail (ex: from:maria)..."
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white dark:bg-[#070B19] border border-slate-200 dark:border-white/12 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-400"
                  />
                  <button
                    type="submit"
                    disabled={gmailLoading}
                    className="min-h-[36px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-60"
                  >
                    Ler
                  </button>
                </form>

                {gmailLoading ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>A carregar emails...</span>
                  </div>
                ) : gmailList.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    Nenhum email carregado. Clica em &ldquo;Atualizar&rdquo; para listar mensagens recentes.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                    {gmailList.map((m) => (
                      <div
                        key={m.id}
                        className="rounded-xl bg-white dark:bg-[#070B19] border border-slate-200/80 dark:border-white/10 p-3 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-medium text-indigo-700 dark:text-teal-300 truncate">
                            {m.from || 'Remetente desconhecido'}
                          </span>
                          <span className="shrink-0 truncate max-w-[120px]">{m.date}</span>
                        </div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {m.subject || '(Sem assunto)'}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                          {m.snippet}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Compose Gmail */}
              <div className="rounded-2xl border border-slate-200 dark:border-white/12 bg-slate-50/70 dark:bg-[#0E162D] p-3.5 space-y-3">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Enviar novo email
                </h3>
                <input
                  type="email"
                  value={emailTo}
                  onChange={(e) => setEmailTo(e.target.value)}
                  placeholder="Destinatário (ex: nome@empresa.com)"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#070B19] border border-slate-200 dark:border-white/12 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-400"
                />
                <input
                  type="text"
                  value={emailSubject}
                  onChange={(e) => setEmailSubject(e.target.value)}
                  placeholder="Assunto"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#070B19] border border-slate-200 dark:border-white/12 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-400"
                />
                <textarea
                  rows={6}
                  value={emailBody}
                  onChange={(e) => setEmailBody(e.target.value)}
                  placeholder="Corpo da mensagem..."
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#070B19] border border-slate-200 dark:border-white/12 text-xs text-slate-900 dark:text-white resize-none focus:outline-none focus:border-indigo-400"
                />
                <button
                  type="button"
                  disabled={!emailTo.trim() || !emailSubject.trim() || !emailBody.trim()}
                  onClick={() =>
                    setPendingConfirm({
                      kind: 'gmail',
                      to: emailTo.trim(),
                      subject: emailSubject.trim(),
                      body: emailBody.trim(),
                    })
                  }
                  className="w-full min-h-[40px] rounded-xl bg-gradient-to-r from-indigo-600 to-teal-600 hover:from-indigo-500 hover:to-teal-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Rever e enviar email</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Spaces list */}
              <div className="rounded-2xl border border-slate-200 dark:border-white/12 bg-slate-50/70 dark:bg-[#0E162D] p-3 space-y-2">
                <p className="text-xs font-semibold text-slate-900 dark:text-white px-1">
                  Espaços do Google Chat
                </p>
                {chatLoading && spaces.length === 0 ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>A carregar espaços...</span>
                  </div>
                ) : spaces.length === 0 ? (
                  <p className="py-6 text-xs text-slate-500 dark:text-slate-400 px-1">
                    Nenhum espaço encontrado. Nota: o Google Chat API requer uma conta Google Workspace empresarial ou escolar.
                  </p>
                ) : (
                  <div className="space-y-1 max-h-[340px] overflow-y-auto">
                    {spaces.map((sp) => (
                      <button
                        key={sp.name}
                        type="button"
                        onClick={() => void handleSelectSpace(sp)}
                        className={`w-full px-3 py-2 rounded-xl text-left text-xs font-medium transition-colors ${
                          selectedSpace?.name === sp.name
                            ? 'bg-teal-600 text-white'
                            : 'bg-white dark:bg-[#070B19] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/8'
                        }`}
                      >
                        <p className="truncate">{sp.displayName || sp.name}</p>
                        <p className="text-[10px] opacity-75 truncate">{sp.spaceType}</p>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Chat messages + composer */}
              <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-white/12 bg-slate-50/70 dark:bg-[#0E162D] p-3.5 flex flex-col justify-between gap-3">
                <div className="space-y-2 max-h-[290px] overflow-y-auto pr-1">
                  {selectedSpace ? (
                    chatMessages.length > 0 ? (
                      chatMessages.map((msg) => (
                        <div
                          key={msg.name}
                          className="rounded-xl bg-white dark:bg-[#070B19] border border-slate-200/80 dark:border-white/10 p-2.5 space-y-1"
                        >
                          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="font-semibold text-teal-700 dark:text-teal-300">
                              {msg.senderName || 'Utilizador'}
                            </span>
                            <span>{msg.createTime ? new Date(msg.createTime).toLocaleString() : ''}</span>
                          </div>
                          <p className="text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap">
                            {msg.text}
                          </p>
                        </div>
                      ))
                    ) : (
                      <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                        Sem mensagens recentes neste espaço.
                      </p>
                    )
                  ) : (
                    <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      Seleciona um espaço do Google Chat à esquerda.
                    </p>
                  )}
                </div>

                {selectedSpace && (
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-white/10">
                    <input
                      type="text"
                      value={chatDraft}
                      onChange={(e) => setChatDraft(e.target.value)}
                      placeholder={`Mensagem para ${selectedSpace.displayName || selectedSpace.name}...`}
                      className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white dark:bg-[#070B19] border border-slate-200 dark:border-white/12 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-teal-400"
                    />
                    <button
                      type="button"
                      disabled={!chatDraft.trim()}
                      onClick={() =>
                        setPendingConfirm({
                          kind: 'chat',
                          spaceName: selectedSpace.name,
                          spaceLabel: selectedSpace.displayName || selectedSpace.name,
                          text: chatDraft.trim(),
                        })
                      }
                      className="min-h-[38px] px-3.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Enviar</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Explicit Confirmation Modal Before External Send */}
      {pendingConfirm && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Confirmar envio no Google Workspace"
          onClick={(e) => {
            e.stopPropagation();
            if (!sending) setPendingConfirm(null);
          }}
          className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0E162D] border border-slate-200 dark:border-white/14 p-5 shadow-2xl space-y-4"
          >
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {pendingConfirm.kind === 'gmail'
                ? 'Confirmar envio de email'
                : 'Confirmar mensagem no Google Chat'}
            </h3>
            <div className="rounded-xl bg-slate-100 dark:bg-[#070B19] p-3 text-xs text-slate-700 dark:text-slate-200 space-y-1.5">
              {pendingConfirm.kind === 'gmail' ? (
                <>
                  <p>
                    <strong>Para:</strong> {pendingConfirm.to}
                  </p>
                  <p>
                    <strong>Assunto:</strong> {pendingConfirm.subject}
                  </p>
                  <p className="line-clamp-4 text-slate-600 dark:text-slate-300">
                    {pendingConfirm.body}
                  </p>
                </>
              ) : (
                <>
                  <p>
                    <strong>Espaço:</strong> {pendingConfirm.spaceLabel}
                  </p>
                  <p className="line-clamp-4 text-slate-600 dark:text-slate-300">
                    {pendingConfirm.text}
                  </p>
                </>
              )}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={sending}
                onClick={() => setPendingConfirm(null)}
                className="min-h-[38px] px-3.5 rounded-xl bg-slate-200 dark:bg-white/10 text-xs font-medium text-slate-800 dark:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => void handleConfirmSend()}
                className="min-h-[38px] px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>{sending ? 'A enviar...' : 'Confirmar envio'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
