import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Download,
  FileText,
  Share2,
  X,
} from 'lucide-react';
import {
  downloadPdfBlob,
  sharePdfBlob,
  verifyPdfBytes,
} from '../lib/pdfGenerator';
import type { PdfDocumentData } from '../types/luc';

interface PdfPreviewModalProps {
  isOpen: boolean;
  documentData: PdfDocumentData | null;
  pdfBlob: Blob | null;
  pdfBytes?: Uint8Array | null;
  pageCount: number;
  fileName: string;
  onClose: () => void;
}

export function PdfPreviewModal({
  isOpen,
  documentData,
  pdfBlob,
  pdfBytes,
  pageCount,
  fileName,
  onClose,
}: PdfPreviewModalProps) {
  const [blobUrl, setBlobUrl] = useState<string>('');
  const [downloaded, setDownloaded] = useState(false);
  const [shared, setShared] = useState(false);

  useEffect(() => {
    if (!isOpen || !pdfBlob) {
      setBlobUrl('');
      return;
    }
    const url = URL.createObjectURL(pdfBlob);
    setBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [isOpen, pdfBlob]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !documentData || !pdfBlob) return null;

  const sizeKb = Math.max(1, Math.round(pdfBlob.size / 1024));
  const integrityOk = pdfBytes ? verifyPdfBytes(pdfBytes).valid : pdfBlob.size > 400;

  const handleDownload = () => {
    downloadPdfBlob(pdfBlob, fileName);
    setDownloaded(true);
    window.setTimeout(() => setDownloaded(false), 1800);
  };

  const handleShare = async () => {
    try {
      await sharePdfBlob(pdfBlob, fileName, documentData.title);
      setShared(true);
      window.setTimeout(() => setShared(false), 1800);
    } catch {
      // Cancelled share sheet
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Pré-visualização de PDF: ${documentData.title}`}
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl h-[90vh] rounded-2xl overflow-hidden bg-white dark:bg-[#0B1126] border border-slate-200 dark:border-white/14 shadow-2xl flex flex-col"
      >
        <div className="shrink-0 px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-white/10 bg-[#F8FAFC] dark:bg-[#0E162D] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4 text-indigo-600 dark:text-teal-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                {documentData.title}
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  {pageCount} {pageCount === 1 ? 'página' : 'páginas'} · {sizeKb} KB
                </span>
                {integrityOk && (
                  <span className="inline-flex items-center gap-1 text-teal-600 dark:text-teal-300 font-medium">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>PDF verificado</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleDownload}
              className="min-h-[38px] px-3.5 rounded-xl bg-gradient-to-r from-indigo-600 to-teal-600 hover:from-indigo-500 hover:to-teal-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm"
            >
              {downloaded ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Transferido</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Descarregar PDF</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleShare()}
              className="min-h-[38px] px-3 rounded-xl bg-slate-200/80 dark:bg-white/8 hover:bg-slate-300/70 dark:hover:bg-white/14 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {shared ? (
                <>
                  <Check className="w-4 h-4 text-teal-600 dark:text-teal-300" />
                  <span>Partilhado</span>
                </>
              ) : (
                <>
                  <Share2 className="w-4 h-4" />
                  <span className="hidden sm:inline">Partilhar</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar pré-visualização"
              className="min-w-[38px] min-h-[38px] rounded-xl hover:bg-slate-200/70 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 bg-slate-100 dark:bg-[#060914] flex flex-col">
          {blobUrl ? (
            <iframe
              src={blobUrl}
              title={documentData.title}
              className="w-full h-full border-0 bg-white"
            />
          ) : (
            <div className="p-6 overflow-y-auto space-y-4 text-sm text-slate-700 dark:text-slate-200">
              {documentData.abstract && (
                <p className="p-4 rounded-xl bg-white dark:bg-[#0E162D] border border-slate-200 dark:border-white/10">
                  {documentData.abstract}
                </p>
              )}
              {documentData.sections.map((sec, idx) => (
                <div key={`${sec.heading}_${idx}`} className="space-y-2">
                  <h3 className="font-semibold text-base text-slate-900 dark:text-white">
                    {sec.heading}
                  </h3>
                  {sec.paragraphs.map((p, pIdx) => (
                    <p key={pIdx} className="leading-relaxed">
                      {p}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
