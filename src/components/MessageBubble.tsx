import React, { Component, useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import 'katex/contrib/mhchem';
import {
  Check,
  Copy,
  Cpu,
  FileDown,
  FileText,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  RotateCcw,
  Share2,
  Square,
  ThumbsDown,
  ThumbsUp,
  Volume2,
} from 'lucide-react';
import { parseOfflineLocalAiTag } from '../lib/localAiModels';
import {
  latexToReadablePlainText,
  preprocessMarkdownAndMath,
  sanitizeMarkdownUrl,
} from '../lib/markdownMath';
import type {
  AiImageMessageMeta,
  AiVideoMessageMeta,
  GeneratedAiImageItem,
  GeneratedVisual,
  PdfDocumentData,
  PdfMessageMeta,
} from '../types/luc';
import { GeneratedImagesCard } from './GeneratedImagesCard';
import { GeneratedPdfCard } from './GeneratedPdfCard';
import { GeneratedVideoCard } from './GeneratedVideoCard';
import { LucLogo } from './LucLogo';
import { VisualDiagramCard } from './VisualDiagramCard';

interface MarkdownErrorBoundaryProps {
  fallbackText: string;
  children: React.ReactNode;
}

interface MarkdownErrorBoundaryState {
  hasError: boolean;
}

class MarkdownErrorBoundary extends Component<
  MarkdownErrorBoundaryProps,
  MarkdownErrorBoundaryState
> {
  state: MarkdownErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): MarkdownErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: MarkdownErrorBoundaryProps) {
    if (this.state.hasError && prevProps.fallbackText !== this.props.fallbackText) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
          {latexToReadablePlainText(this.props.fallbackText)}
        </div>
      );
    }
    return this.props.children;
  }
}

const REMARK_PLUGINS = [
  [remarkMath, { singleDollarTextMath: true }] as [typeof remarkMath, { singleDollarTextMath: boolean }],
  remarkGfm,
];

const REHYPE_PLUGINS = [
  [
    rehypeKatex,
    {
      strict: 'ignore',
      throwOnError: false,
      errorColor: 'currentColor',
      output: 'htmlAndMathml',
    },
  ] as [
    typeof rehypeKatex,
    {
      strict: 'ignore';
      throwOnError: false;
      errorColor: string;
      output: 'htmlAndMathml';
    },
  ],
];

interface MessageBubbleProps {
  uid?: string;
  messageId?: string;
  role: 'user' | 'model';
  content: string;
  isStreaming?: boolean;
  isSpeaking?: boolean;
  onSpeak?: (text: string, messageId?: string) => void;
  onStopSpeak?: () => void;
  onIllustrate?: (content: string) => void;
  isIllustrating?: boolean;
  onRateMessage?: (messageId: string, rating: 'up' | 'down' | null) => void;
  onUseImageAsReference?: (item: GeneratedAiImageItem, prompt: string) => void;
  onRegenerateAiImage?: (meta: AiImageMessageMeta) => void;
  onDeleteAiImageBatch?: (batchId: string) => void;
  onRegenerateAiVideo?: (meta: AiVideoMessageMeta) => void;
  onExportPdf?: (content: string) => void;
  onPreviewPdf?: (payload: {
    documentData: PdfDocumentData;
    blob: Blob;
    bytes: Uint8Array;
    pageCount: number;
    fileName: string;
  }) => void;
}

type ContentSegment =
  | { type: 'markdown'; text: string }
  | { type: 'visual'; visual: GeneratedVisual }
  | { type: 'ai-image'; meta: AiImageMessageMeta }
  | { type: 'ai-video'; meta: AiVideoMessageMeta }
  | { type: 'pdf'; meta: PdfMessageMeta };

function parseContentSegments(rawContent: string): ContentSegment[] {
  const regex = /```(luc-image|luc-ai-image|luc-ai-video|luc-pdf)\s*\n([\s\S]*?)```/g;
  const segments: ContentSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(rawContent)) !== null) {
    const preceding = rawContent.slice(lastIndex, match.index).trim();
    if (preceding) {
      segments.push({ type: 'markdown', text: preceding });
    }
    const blockKind = match[1];
    try {
      if (blockKind === 'luc-ai-image') {
        const parsed = JSON.parse(match[2]) as AiImageMessageMeta;
        if (parsed && typeof parsed.batchId === 'string' && parsed.batchId) {
          segments.push({ type: 'ai-image', meta: parsed });
        } else {
          segments.push({ type: 'markdown', text: match[0] });
        }
      } else if (blockKind === 'luc-ai-video') {
        const parsed = JSON.parse(match[2]) as AiVideoMessageMeta;
        if (parsed && typeof parsed.videoId === 'string' && parsed.videoId) {
          segments.push({ type: 'ai-video', meta: parsed });
        } else {
          segments.push({ type: 'markdown', text: match[0] });
        }
      } else if (blockKind === 'luc-pdf') {
        const parsed = JSON.parse(match[2]) as PdfMessageMeta;
        if (parsed && typeof parsed.docId === 'string' && parsed.document) {
          segments.push({ type: 'pdf', meta: parsed });
        } else {
          segments.push({ type: 'markdown', text: match[0] });
        }
      } else {
        const parsed = JSON.parse(match[2]) as GeneratedVisual;
        if (parsed && typeof parsed.svg === 'string' && parsed.svg.includes('<svg')) {
          segments.push({ type: 'visual', visual: parsed });
        } else {
          segments.push({ type: 'markdown', text: match[0] });
        }
      }
    } catch {
      segments.push({ type: 'markdown', text: match[0] });
    }
    lastIndex = match.index + match[0].length;
  }

  const trailing = rawContent.slice(lastIndex).trim();
  if (trailing) {
    segments.push({ type: 'markdown', text: trailing });
  }

  if (segments.length === 0) {
    return [{ type: 'markdown', text: rawContent }];
  }
  return segments;
}

function getCleanPlainText(rawContent: string): string {
  const { body } = parseOfflineLocalAiTag(rawContent);
  const withoutBlocks = body
    .replace(/```luc-ai-image\s*\n([\s\S]*?)```/g, (_full, jsonStr: string) => {
      try {
        const parsed = JSON.parse(jsonStr) as AiImageMessageMeta;
        return parsed.prompt ? `[Imagem IA: ${parsed.prompt}]` : '';
      } catch {
        return '';
      }
    })
    .replace(/```luc-ai-video\s*\n([\s\S]*?)```/g, (_full, jsonStr: string) => {
      try {
        const parsed = JSON.parse(jsonStr) as AiVideoMessageMeta;
        return parsed.prompt ? `[Vídeo IA: ${parsed.prompt}]` : '';
      } catch {
        return '';
      }
    })
    .replace(/```luc-pdf\s*\n([\s\S]*?)```/g, (_full, jsonStr: string) => {
      try {
        const parsed = JSON.parse(jsonStr) as PdfMessageMeta;
        return parsed.title ? `[Documento PDF: ${parsed.title}]` : '';
      } catch {
        return '';
      }
    })
    .replace(/```luc-image\s*\n([\s\S]*?)```/g, (_full, jsonStr: string) => {
      try {
        const parsed = JSON.parse(jsonStr) as GeneratedVisual;
        return parsed.title ? `[Diagrama: ${parsed.title} — ${parsed.caption}]` : '';
      } catch {
        return '';
      }
    })
    .trim();

  return latexToReadablePlainText(withoutBlocks);
}

const RATINGS_STORAGE_KEY = 'luc_ai_msg_ratings_v1';

function readStoredRating(messageId?: string): 'up' | 'down' | null {
  if (!messageId) return null;
  try {
    const raw = window.localStorage.getItem(RATINGS_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, 'up' | 'down'>;
    return map[messageId] ?? null;
  } catch {
    return null;
  }
}

function persistRating(messageId: string, rating: 'up' | 'down' | null): void {
  try {
    const raw = window.localStorage.getItem(RATINGS_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, 'up' | 'down'>) : {};
    if (rating === null) {
      delete map[messageId];
    } else {
      map[messageId] = rating;
    }
    const entries = Object.entries(map).slice(-120);
    window.localStorage.setItem(RATINGS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage limits
  }
}

function MessageBubbleComponent({
  uid = '',
  messageId,
  role,
  content,
  isStreaming = false,
  isSpeaking = false,
  onSpeak,
  onStopSpeak,
  onIllustrate,
  isIllustrating = false,
  onRateMessage,
  onUseImageAsReference,
  onRegenerateAiImage,
  onDeleteAiImageBatch,
  onRegenerateAiVideo,
  onExportPdf,
  onPreviewPdf,
}: MessageBubbleProps) {
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [copiedFull, setCopiedFull] = useState(false);
  const [sharedFeedback, setSharedFeedback] = useState(false);
  const [rating, setRating] = useState<'up' | 'down' | null>(() => readStoredRating(messageId));

  useEffect(() => {
    setRating(readStoredRating(messageId));
  }, [messageId]);

  const localAiMeta = useMemo(() => {
    if (role !== 'model') {
      return { isLocalOffline: false, modelLabel: null, body: content };
    }
    return parseOfflineLocalAiTag(content);
  }, [content, role]);

  const segments = useMemo(() => {
    if (role === 'user') return [{ type: 'markdown' as const, text: content }];
    return parseContentSegments(localAiMeta.body);
  }, [content, localAiMeta.body, role]);

  const hasVisual = segments.some(
    (s) => s.type === 'visual' || s.type === 'ai-image' || s.type === 'ai-video' || s.type === 'pdf'
  );
  const isPurePdfCard = segments.length === 1 && segments[0]?.type === 'pdf';

  const handleCopyCode = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(text);
      setTimeout(() => setCopiedCode(null), 1800);
    } catch {
      // Clipboard may be restricted
    }
  };

  const handleCopyResponse = async () => {
    const clean = getCleanPlainText(content);
    if (!clean) return;
    try {
      await navigator.clipboard.writeText(clean);
      setCopiedFull(true);
      setTimeout(() => setCopiedFull(false), 1800);
    } catch {
      // Ignore
    }
  };

  const handleShareResponse = async () => {
    const clean = getCleanPlainText(content);
    if (!clean) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: 'Resposta do LUC AI',
          text: clean.slice(0, 4000),
        });
        setSharedFeedback(true);
        setTimeout(() => setSharedFeedback(false), 1800);
        return;
      }
      await navigator.clipboard.writeText(clean);
      setSharedFeedback(true);
      setTimeout(() => setSharedFeedback(false), 1800);
    } catch {
      // User cancelled share or clipboard restricted
    }
  };

  const handleToggleRating = (next: 'up' | 'down') => {
    const updated = rating === next ? null : next;
    setRating(updated);
    if (messageId) {
      persistRating(messageId, updated);
      onRateMessage?.(messageId, updated);
    }
  };

  const userParsed = useMemo(() => {
    if (role !== 'user') return { attachments: [] as Array<{ kind: 'image' | 'file'; name: string }>, body: content };
    const match = /^\[Anexos:\s*([^\]]+)\]\s*\n?([\s\S]*)$/i.exec(content);
    if (!match) {
      return { attachments: [] as Array<{ kind: 'image' | 'file'; name: string }>, body: content };
    }
    const items = match[1]
      .split('|')
      .map((raw) => raw.trim())
      .filter(Boolean)
      .map((entry) => {
        if (entry.toLowerCase().startsWith('imagem:')) {
          return { kind: 'image' as const, name: entry.slice(7).trim() };
        }
        if (entry.toLowerCase().startsWith('ficheiro:')) {
          return { kind: 'file' as const, name: entry.slice(9).trim() };
        }
        return { kind: 'file' as const, name: entry };
      });
    return { attachments: items, body: match[2].trim() };
  }, [content, role]);

  if (role === 'user') {
    return (
      <div className="flex justify-end w-full luc-animate-in">
        <div className="max-w-[85%] sm:max-w-[74%] rounded-[24px] px-4 py-2.5 sm:px-5 sm:py-3 bg-[#EAEFFF] dark:bg-[#192347] text-slate-900 dark:text-slate-50 border border-indigo-200/70 dark:border-indigo-400/20 text-[15px] leading-relaxed whitespace-pre-wrap break-words space-y-2 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          {userParsed.attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {userParsed.attachments.map((att, idx) => (
                <span
                  key={`${att.name}_${idx}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/80 dark:bg-black/25 border border-indigo-200/80 dark:border-white/15 text-xs text-slate-800 dark:text-white/95 max-w-full"
                >
                  {att.kind === 'image' ? (
                    <ImageIcon className="w-3.5 h-3.5 text-indigo-600 dark:text-teal-300 shrink-0" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-teal-600 dark:text-teal-200 shrink-0" />
                  )}
                  <span className="truncate max-w-[200px]">{att.name}</span>
                </span>
              ))}
            </div>
          )}
          {userParsed.body && <div>{userParsed.body}</div>}
        </div>
      </div>
    );
  }

  return (
    <article className="w-full min-w-0 py-1 luc-animate-in">
      {localAiMeta.isLocalOffline && (
        <div className="flex items-center gap-1.5 mb-2 text-xs font-medium text-amber-700 dark:text-amber-300">
          <Cpu className="w-3.5 h-3.5 shrink-0" />
          <span>
            IA Local (On-Device) · {localAiMeta.modelLabel || 'Modelo offline'} · Gerado sem Internet
          </span>
        </div>
      )}

      {isStreaming && !localAiMeta.isLocalOffline && (
        <div className="flex items-center gap-2 mb-2">
          <LucLogo size={18} className="shrink-0" />
          <span className="font-display text-xs font-semibold text-indigo-600 dark:text-teal-300">
            LUC AI
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            · A responder...
          </span>
        </div>
      )}

      {/* Full-Width Open Editorial Response Content */}
      <div className="w-full min-w-0 space-y-4">
        {segments.map((seg, idx) =>
          seg.type === 'ai-image' ? (
            <GeneratedImagesCard
              key={`ai_img_${seg.meta.batchId}_${idx}`}
              uid={uid}
              meta={seg.meta}
              onUseAsReference={onUseImageAsReference}
              onRegenerate={onRegenerateAiImage}
              onDeleteBatch={onDeleteAiImageBatch}
            />
          ) : seg.type === 'ai-video' ? (
            <GeneratedVideoCard
              key={`ai_vid_${seg.meta.videoId}_${idx}`}
              uid={uid}
              meta={seg.meta}
              onRegenerate={onRegenerateAiVideo}
            />
          ) : seg.type === 'pdf' ? (
            <GeneratedPdfCard
              key={`pdf_${seg.meta.docId}_${idx}`}
              meta={seg.meta}
              onPreviewPdf={onPreviewPdf}
            />
          ) : seg.type === 'visual' ? (
            <VisualDiagramCard
              key={`vis_${idx}`}
              visual={seg.visual}
              onSpeak={
                onSpeak ? (spoken) => onSpeak(spoken, messageId) : undefined
              }
            />
          ) : (
            <div key={`md_${idx}`} className="luc-prose w-full min-w-0">
              <MarkdownErrorBoundary fallbackText={seg.text}>
                <ReactMarkdown
                  remarkPlugins={REMARK_PLUGINS}
                  rehypePlugins={REHYPE_PLUGINS}
                  urlTransform={sanitizeMarkdownUrl}
                  components={{
                    a({ href, children, ...props }) {
                      const safeHref = sanitizeMarkdownUrl(href ?? '#');
                      const isExternal =
                        safeHref.startsWith('http://') || safeHref.startsWith('https://');
                      return (
                        <a
                          href={safeHref}
                          target={isExternal ? '_blank' : undefined}
                          rel={isExternal ? 'noopener noreferrer' : undefined}
                          {...props}
                        >
                          {children}
                        </a>
                      );
                    },
                    table({ children }) {
                      return (
                        <div className="my-4 w-full overflow-x-auto rounded-2xl border border-slate-200 dark:border-white/12 bg-slate-50/70 dark:bg-[#0B1228]">
                          <table className="w-full min-w-[460px] sm:min-w-full border-collapse text-left text-xs sm:text-sm tabular-nums">
                            {children}
                          </table>
                        </div>
                      );
                    },
                    code({ className, children, ...props }) {
                      const match = /language-(\w+)/.exec(className || '');
                      const codeStr = String(children).replace(/\n$/, '');
                      const isBlock = Boolean(match) || codeStr.includes('\n');

                      if (!isBlock) {
                        return (
                          <code
                            className="px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-violet-950/60 border border-indigo-200/70 dark:border-violet-500/25 text-indigo-700 dark:text-teal-300 text-[0.85em] font-mono"
                            {...props}
                          >
                            {children}
                          </code>
                        );
                      }

                      return (
                        <div className="my-4 w-full min-w-0 rounded-2xl overflow-hidden border border-slate-200 dark:border-white/12 bg-[#070B18]">
                          <div className="flex items-center justify-between px-3.5 sm:px-4 py-2 bg-[#0E152C] border-b border-white/8">
                            <span className="text-[11px] font-mono text-teal-300 uppercase tracking-wide">
                              {match?.[1] || 'código'}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopyCode(codeStr)}
                              className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white py-1 px-2.5 rounded-lg hover:bg-white/8 transition-colors"
                            >
                              {copiedCode === codeStr ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-teal-400" />
                                  <span className="text-teal-300">Copiado</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copiar</span>
                                </>
                              )}
                            </button>
                          </div>
                          <pre className="p-3.5 sm:p-4 overflow-x-auto text-xs sm:text-[13.5px] leading-relaxed text-slate-200 font-mono">
                            <code>{codeStr}</code>
                          </pre>
                        </div>
                      );
                    },
                  }}
                >
                  {preprocessMarkdownAndMath(seg.text, isStreaming)}
                </ReactMarkdown>
              </MarkdownErrorBoundary>
            </div>
          )
        )}

        {isStreaming && (
          <span className="inline-block w-2 h-4 ml-1 align-middle bg-indigo-600 dark:bg-teal-400 rounded-xs animate-pulse" />
        )}
      </div>

      {/* Minimal Icon-First Action Row Directly Below Response */}
      {!isStreaming && (
        <div className="mt-2.5 flex flex-wrap items-center gap-0.5 text-slate-500 dark:text-slate-400">
          <button
            type="button"
            onClick={() => void handleCopyResponse()}
            aria-label="Copiar resposta"
            title={copiedFull ? 'Copiado' : 'Copiar resposta'}
            className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-white/8 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white inline-flex items-center justify-center transition-colors"
          >
            {copiedFull ? (
              <Check className="w-[17px] h-[17px] text-teal-600 dark:text-teal-400" />
            ) : (
              <Copy className="w-[17px] h-[17px]" />
            )}
          </button>

          {messageId && (
            <>
              <button
                type="button"
                onClick={() => handleToggleRating('up')}
                aria-label="Boa resposta"
                aria-pressed={rating === 'up'}
                title="Boa resposta"
                className={`w-9 h-9 rounded-full inline-flex items-center justify-center transition-colors ${
                  rating === 'up'
                    ? 'bg-indigo-50 dark:bg-teal-500/18 text-indigo-600 dark:text-teal-300'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/8'
                }`}
              >
                <ThumbsUp className="w-[17px] h-[17px]" />
              </button>
              <button
                type="button"
                onClick={() => handleToggleRating('down')}
                aria-label="Resposta pode melhorar"
                aria-pressed={rating === 'down'}
                title="Pode melhorar"
                className={`w-9 h-9 rounded-full inline-flex items-center justify-center transition-colors ${
                  rating === 'down'
                    ? 'bg-violet-50 dark:bg-violet-500/20 text-violet-600 dark:text-violet-300'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/8'
                }`}
              >
                <ThumbsDown className="w-[17px] h-[17px]" />
              </button>
            </>
          )}

          {onSpeak && (
            <>
              {isSpeaking ? (
                <>
                  <button
                    type="button"
                    onClick={onStopSpeak}
                    aria-label="Parar áudio"
                    title="Parar áudio"
                    className="w-9 h-9 rounded-full bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-300 inline-flex items-center justify-center transition-colors"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onSpeak(content, messageId)}
                    aria-label="Repetir áudio"
                    title="Repetir áudio"
                    className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-white/8 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white inline-flex items-center justify-center transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => onSpeak(content, messageId)}
                  aria-label="Ouvir resposta"
                  title="Ouvir resposta"
                  className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-white/8 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white inline-flex items-center justify-center transition-colors"
                >
                  <Volume2 className="w-[17px] h-[17px]" />
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => void handleShareResponse()}
            aria-label="Partilhar resposta"
            title={sharedFeedback ? 'Partilhado' : 'Partilhar resposta'}
            className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-white/8 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white inline-flex items-center justify-center transition-colors"
          >
            {sharedFeedback ? (
              <Check className="w-[17px] h-[17px] text-teal-600 dark:text-teal-400" />
            ) : (
              <Share2 className="w-[17px] h-[17px]" />
            )}
          </button>

          {onExportPdf && !isPurePdfCard && getCleanPlainText(content).length > 0 && (
            <button
              type="button"
              onClick={() => onExportPdf(content)}
              aria-label="Exportar resposta em PDF"
              title="Transformar esta resposta em PDF"
              className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-white/8 text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-teal-300 inline-flex items-center justify-center transition-colors"
            >
              <FileDown className="w-[17px] h-[17px]" />
            </button>
          )}

          {onIllustrate && !hasVisual && (
            <button
              type="button"
              disabled={isIllustrating}
              onClick={() => onIllustrate(content)}
              aria-label="Ilustrar resposta"
              title="Criar esquema ou ilustração educativa"
              className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-white/8 text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-violet-300 inline-flex items-center justify-center transition-colors disabled:opacity-50"
            >
              {isIllustrating ? (
                <Loader2 className="w-[17px] h-[17px] animate-spin text-indigo-600 dark:text-violet-300" />
              ) : (
                <ImagePlus className="w-[17px] h-[17px]" />
              )}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

export const MessageBubble = React.memo(
  MessageBubbleComponent,
  (prev, next) =>
    prev.uid === next.uid &&
    prev.messageId === next.messageId &&
    prev.role === next.role &&
    prev.content === next.content &&
    prev.isStreaming === next.isStreaming &&
    prev.isSpeaking === next.isSpeaking &&
    prev.isIllustrating === next.isIllustrating
);
