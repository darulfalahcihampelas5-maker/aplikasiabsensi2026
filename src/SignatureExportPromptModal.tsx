import React from 'react';
import { createPortal } from 'react-dom';
import { FileCheck2, PenLine, X } from 'lucide-react';

interface SignatureExportPromptModalProps {
  isOpen: boolean;
  formatLabel: 'PDF' | 'Excel';
  onConfirm: (includeSignatures: boolean) => void;
  onClose: () => void;
}

/**
 * Reusable pre-export confirmation dialog asking whether saved signatures
 * (TTD Kepala Sekolah / Stempel / TTD Guru atau Wali Kelas) should be placed
 * directly on the exported PDF or Excel document.
 */
export default function SignatureExportPromptModal({
  isOpen,
  formatLabel,
  onConfirm,
  onClose
}: SignatureExportPromptModalProps) {
  if (!isOpen || typeof document === 'undefined') return null;

  const isExcel = formatLabel === 'Excel';

  return createPortal(
    <div
      className="fixed inset-0 z-[1050] bg-slate-900/55 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-md rounded-3xl shadow-2xl border-2 border-slate-200 overflow-hidden max-h-[calc(100dvh-24px)] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <PenLine className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-800">
                Cantumkan Tanda Tangan?
              </h3>
              <p className="text-[11px] font-semibold text-slate-500">
                Konfirmasi sebelum ekspor {formatLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <p className="text-sm text-slate-600 leading-relaxed">
            {isExcel ? (
              <>
                Apakah Anda ingin menyertakan <strong>blok tanda tangan</strong> pada file <strong>Excel</strong> ini, atau mengekspor tabel saja tanpa blok tanda tangan?
              </>
            ) : (
              <>
                Apakah Anda ingin mencantumkan <strong>tanda tangan &amp; stempel yang sudah tersimpan</strong> langsung pada dokumen <strong>PDF</strong> ini? Pilih <strong>Tidak</strong> jika dokumen akan ditandatangani secara manual.
              </>
            )}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onConfirm(true)}
              className="w-full py-3.5 px-4 rounded-2xl bg-[#8dc63f] hover:bg-[#7cb62e] text-white font-black text-xs sm:text-sm flex flex-col items-center justify-center gap-1 shadow-md shadow-[#8dc63f]/25 transition-all active:scale-[0.98] cursor-pointer"
            >
              <FileCheck2 className="w-5 h-5 shrink-0" />
              <span>Ya, Cantumkan TTD</span>
              <span className="text-[10px] font-semibold text-white/90">
                {isExcel ? 'Dengan blok tanda tangan' : 'TTD & stempel otomatis'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onConfirm(false)}
              className="w-full py-3.5 px-4 rounded-2xl bg-white hover:bg-slate-50 text-slate-800 border-2 border-slate-300 hover:border-slate-400 font-black text-xs sm:text-sm flex flex-col items-center justify-center gap-1 transition-all active:scale-[0.98] cursor-pointer"
            >
              <PenLine className="w-5 h-5 text-slate-500 shrink-0" />
              <span>Tidak, Kosongkan</span>
              <span className="text-[10px] font-semibold text-slate-500">
                {isExcel ? 'Tanpa blok tanda tangan' : 'Ruang kosong tanda tangan manual'}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-bold transition-colors cursor-pointer"
          >
            Batal
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
