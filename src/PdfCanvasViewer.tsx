import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Loader2, ZoomIn, ZoomOut, Maximize2, Move } from 'lucide-react';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

interface RenderedPdfPage {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  imageUrl: string;
}

interface PdfCanvasViewerProps {
  pdfBytes: Uint8Array | null;
  isLoading?: boolean;
  heightClassName?: string;
  initialZoom?: number;
  onPageCountChange?: (count: number) => void;
  emptyText?: string;
}

export default function PdfCanvasViewer({
  pdfBytes,
  isLoading = false,
  heightClassName = 'h-[460px] sm:h-[580px]',
  initialZoom = 100,
  onPageCountChange,
  emptyText = 'Pratinjau PDF belum tersedia.'
}: PdfCanvasViewerProps) {
  const [pages, setPages] = useState<RenderedPdfPage[]>([]);
  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [renderError, setRenderError] = useState<string>('');
  const [zoom, setZoom] = useState<number>(initialZoom);

  const viewportRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    scrollLeft: 0,
    scrollTop: 0
  });

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    if (!pdfBytes || pdfBytes.byteLength === 0) {
      setPages([]);
      setRenderError('');
      onPageCountChange?.(0);
      return;
    }

    const renderPdf = async () => {
      setIsRendering(true);
      setRenderError('');
      try {
        // Clone Uint8Array so pdf.js worker transfer doesn't detach caller's buffer
        const dataCopy = new Uint8Array(pdfBytes);
        loadingTask = pdfjsLib.getDocument({ data: dataCopy });
        const pdfDoc = await loadingTask.promise;
        if (cancelled) {
          await pdfDoc.cleanup();
          return;
        }

        const totalPages = pdfDoc.numPages;
        onPageCountChange?.(totalPages);

        const nextPages: RenderedPdfPage[] = [];
        const renderScale = 2.0; // Crisp 2x rendering so zoom & mobile stay sharp

        for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
          if (cancelled) break;
          const page = await pdfDoc.getPage(pageNum);
          const baseViewport = page.getViewport({ scale: 1 });
          const hiResViewport = page.getViewport({ scale: renderScale });

          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil(hiResViewport.width);
          canvas.height = Math.ceil(hiResViewport.height);

          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({
              canvas,
              canvasContext: ctx,
              viewport: hiResViewport
            }).promise;
          }

          if (!cancelled) {
            nextPages.push({
              pageNumber: pageNum,
              widthPt: baseViewport.width,
              heightPt: baseViewport.height,
              imageUrl: canvas.toDataURL('image/png')
            });
          }

          page.cleanup();
        }

        await pdfDoc.cleanup();

        if (!cancelled) {
          setPages(nextPages);
        }
      } catch (err) {
        if (!cancelled) {
          console.error('PdfCanvasViewer render error:', err);
          setRenderError('Gagal merender pratinjau PDF.');
          setPages([]);
        }
      } finally {
        if (!cancelled) {
          setIsRendering(false);
        }
      }
    };

    void renderPdf();

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfBytes]);

  const handleFitWidth = () => {
    const el = viewportRef.current;
    if (!el || pages.length === 0) {
      setZoom(100);
      return;
    }
    const availableWidth = Math.max(240, el.clientWidth - 36);
    const pct = Math.round((availableWidth / pages[0].widthPt) * 100);
    setZoom(Math.min(200, Math.max(35, pct)));
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = viewportRef.current;
    if (!el) return;
    setIsDragging(true);
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active) return;
    const el = viewportRef.current;
    if (!el) return;
    e.preventDefault();
    const dx = e.clientX - dragStateRef.current.startX;
    const dy = e.clientY - dragStateRef.current.startY;
    el.scrollLeft = dragStateRef.current.scrollLeft - dx;
    el.scrollTop = dragStateRef.current.scrollTop - dy;
  };

  const stopDragging = () => {
    dragStateRef.current.active = false;
    setIsDragging(false);
  };

  return (
    <div className="space-y-2.5">
      {/* Zoom & Pan Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-100/90 border border-slate-200 rounded-xl">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
          <Move className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span>Geser kiri/kanan &amp; atas/bawah untuk melihat seluruh isi PDF</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(40, z - 15))}
            className="p-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 cursor-pointer"
            title="Perkecil"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="min-w-[48px] text-center text-xs font-extrabold text-slate-800 tabular-nums">
            {zoom}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(200, z + 15))}
            className="p-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 cursor-pointer"
            title="Perbesar"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFitWidth}
            className="px-2.5 py-1 rounded-lg bg-white hover:bg-amber-50 border border-slate-200 hover:border-amber-300 text-[11px] font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
            title="Sesuaikan Lebar Layar"
          >
            <Maximize2 className="w-3 h-3 text-amber-600" />
            <span>Pas Layar</span>
          </button>
          {zoom !== 100 && (
            <button
              type="button"
              onClick={() => setZoom(100)}
              className="px-2 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-[11px] font-bold text-amber-900 cursor-pointer"
            >
              100%
            </button>
          )}
        </div>
      </div>

      {/* Scrollable & Pannable 2D Canvas Stage */}
      <div
        ref={viewportRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={stopDragging}
        onMouseLeave={stopDragging}
        className={`relative w-full ${heightClassName} overflow-auto touch-pan-x touch-pan-y select-none rounded-xl border-2 border-slate-300 bg-slate-200/80 p-3 sm:p-5 shadow-inner ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        {(isLoading || isRendering) && pages.length === 0 ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-7 h-7 animate-spin text-amber-600" />
            <span className="text-xs font-bold">Menyiapkan pratinjau PDF asli...</span>
          </div>
        ) : renderError ? (
          <div className="h-full min-h-[260px] flex items-center justify-center text-xs font-bold text-rose-600">
            {renderError}
          </div>
        ) : pages.length === 0 ? (
          <div className="h-full min-h-[260px] flex items-center justify-center text-xs font-bold text-slate-500">
            {emptyText}
          </div>
        ) : (
          <div className="inline-flex flex-col items-start sm:items-center min-w-full gap-5">
            {pages.map((page) => {
              const displayWidth = Math.round(page.widthPt * (zoom / 100));
              const displayHeight = Math.round(page.heightPt * (zoom / 100));
              return (
                <div key={page.pageNumber} className="space-y-1.5 shrink-0">
                  <div className="flex items-center justify-between text-[10.5px] font-bold text-slate-500 px-1">
                    <span>Halaman {page.pageNumber} dari {pages.length}</span>
                    <span>Ukuran Legal Landscape</span>
                  </div>
                  <div
                    className="bg-white shadow-lg border border-slate-300/90 overflow-hidden"
                    style={{
                      width: `${displayWidth}px`,
                      height: `${displayHeight}px`
                    }}
                  >
                    <img
                      src={page.imageUrl}
                      alt={`Pratinjau PDF Halaman ${page.pageNumber}`}
                      draggable={false}
                      className="w-full h-full block pointer-events-none select-none"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {(isLoading || isRendering) && pages.length > 0 && (
          <div className="sticky bottom-2 left-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/80 text-white text-[10.5px] font-bold shadow-md">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>Memperbarui PDF...</span>
          </div>
        )}
      </div>
    </div>
  );
}
