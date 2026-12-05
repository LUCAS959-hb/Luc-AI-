import React, { useState } from 'react';
import {
  Check,
  Download,
  Eye,
  FileText,
  Loader2,
  Share2,
} from 'lucide-react';
import {
  downloadPdfBlob,
  generatePdfBlob,
  sharePdfBlob,
} from '../lib/pdfGenerator';
import type { PdfDocumentData, PdfMessageMeta } from '../types/luc';

interface GeneratedPdfCardProps {
  meta: PdfMessageMeta;
  onPreviewPdf?: (payload: {
    documentData: PdfDocumentData;
    blob: Blob;
    bytes: Uint8Array;
    pageCount: number;
    fileName: string;
  }) => void;
}

const TYPE_LABELS: Record<string, string> = {
  academic: 'Trabalho Académico',
  report: 'Relatório Técnico',
  summary: 'Síntese / Resumo',
  general: 'Documento PDF',
};

export function GeneratedPdfCard({ meta, onPreviewPdf }: GeneratedPdfCardProps) {
  const [busyAction, setBusyAction] = useState<'preview' | 'download' | 'share' | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [shared, setShared] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const buildFreshPdf = async () => {
    const result = await generatePdfBlob(meta.document);
    return result;
  };

  const handlePreview = async () => {
    setErrorMsg(null);
    setBusyAction('preview');
    try {
      const built = await buildFreshPdf();
      if (onPreviewPdf) {
        onPreviewPdf({
          documentData: meta.document,
          blob: built.blob,
          bytes: built.bytes,
          pageCount: built.pageCount,
          fileName: built.fileName || meta.fileName,
        });
      } else {
        downloadPdfBlob(built.blob, built.fileName || meta.fileName);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao abrir PDF.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownload = async () => {
    setErrorMsg(null);
    setBusyAction('download');
    try {
      const built = await buildFreshPdf();
      downloadPdfBlob(built.blob, built.fileName || meta.fileName);
      setDownloaded(true);
      window.setTimeout(() => setDownloaded(false), 1800);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao transferir PDF.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleShare = async () => {
    setErrorMsg(null);
    setBusyAction('share');
    try {
      const built = await buildFreshPdf();
      await sharePdfBlob(built.blob, built.fileName || meta.fileName, meta.title);
      setShared(true);
      window.setTimeout(() => setShared(false), 1800);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao partilhar PDF.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const sizeKb = Math.max(1, Math.round((meta.sizeBytes || 2048) / 1024));
  const sectionCount = meta.document?.sections?.length ?? 0;

  return (
    <div className="my-2 rounded-2xl overflow-hidden border border-indigo-200 dark:border-indigo-400/25 bg-[#F8FAFF] dark:bg-[#081026] shadow-sm">
      <div className="px-4 py-3 border-b border-indigo-100 dark:border-white/10 bg-white dark:bg-[#0D1631] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600/15 to-teal-500/20 border border-indigo-400/30 flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5 text-indigo-600 dark:text-teal-300" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
              {meta.title}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {TYPE_LABELS[meta.documentType] ?? 'Documento PDF'} · {meta.pageCount}{' '}
              {meta.pageCount === 1 ? 'página' : 'páginas'} · {sectionCount}{' '}
              {sectionCount === 1 ? 'secção' : 'secções'} · {sizeKb} KB
            </p>
          </div>
        </div>
        <span className="shrink-0 px-2 py-0.5 rounded-md bg-teal-500/15 text-teal-700 dark:text-teal-300 text-[10px] font-semibold uppercase tracking-wide">
          PDF
        </span>
      </div>

      {meta.document?.abstract && (
        <div className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3 border-b border-slate-200/70 dark:border-white/6">
          {meta.document.abstract}
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-2 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      <div className="px-3.5 py-2.5 flex flex-wrap items-center gap-2 bg-slate-50/70 dark:bg-[#0A122B]">
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handlePreview()}
          className="min-h-[36px] px-3.5 rounded-xl bg-gradient-to-r from-indigo-600 to-teal-600 hover:from-indigo-500 hover:to-teal-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-all disabled:opacity-60"
        >
          {busyAction === 'preview' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Eye className="w-3.5 h-3.5" />
          )}
          <span>Visualizar PDF</span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleDownload()}
          className="min-h-[36px] px-3 rounded-xl bg-white dark:bg-white/8 hover:bg-slate-100 dark:hover:bg-white/14 border border-slate-200 dark:border-white/12 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
        >
          {busyAction === 'download' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : downloaded ? (
            <Check className="w-3.5 h-3.5 text-teal-600 dark:text-teal-300" />
          ) : (
            <Download className="w-3.5 h-3.5 text-indigo-600 dark:text-violet-300" />
          )}
          <span>{downloaded ? 'Guardado' : 'Descarregar'}</span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleShare()}
          className="min-h-[36px] px-3 rounded-xl bg-white dark:bg-white/8 hover:bg-slate-100 dark:hover:bg-white/14 border border-slate-200 dark:border-white/12 text-slate-800 dark:text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
        >
          {busyAction === 'share' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : shared ? (
            <Check className="w-3.5 h-3.5 text-teal-600 dark:text-teal-300" />
          ) : (
            <Share2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-300" />
          )}
          <span>{shared ? 'Partilhado' : 'Partilhar'}</span>
        </button>
      </div>
    </div>
  );
}
