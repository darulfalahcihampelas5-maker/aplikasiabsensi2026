import { doc, getDoc, Firestore } from 'firebase/firestore';
import type { jsPDF } from 'jspdf';
import {
  handleFirestoreError,
  isFirestoreQuotaBlocked,
  isQuotaError,
  markFirestoreQuotaBlocked,
  OperationType
} from './firebase';
import {
  getCachedSyncSignature,
  getSupabaseDocument,
  getSupabaseUpdatedAt,
  hasFirestoreBackfillDone,
  markFirestoreBackfillDone,
  mergeSupabaseDocument,
  saveSupabaseDocument,
  setCachedSyncSignature
} from './supabaseService';

export interface OfficialSignaturesData {
  kepalaSignatureUrl: string;
  schoolStampUrl: string;
  updatedBy?: string;
  updatedAt?: string;
}

export const OFFICIAL_SIGNATURES_STORAGE_KEY = 'kaguci_official_signatures_cache';
export const PEGAWAI_SIGNATURE_STORAGE_PREFIX = 'kaguci_pegawai_signature_';
const MAX_FIRESTORE_IMAGE_LENGTH = 430000;

export const getCachedOfficialSignatures = (): OfficialSignaturesData => {
  try {
    const raw = localStorage.getItem(OFFICIAL_SIGNATURES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        kepalaSignatureUrl: String(parsed.kepalaSignatureUrl || ''),
        schoolStampUrl: String(parsed.schoolStampUrl || ''),
        updatedBy: parsed.updatedBy ? String(parsed.updatedBy) : undefined,
        updatedAt: parsed.updatedAt ? String(parsed.updatedAt) : undefined
      };
    }
  } catch {
    // ignore storage read error
  }
  return { kepalaSignatureUrl: '', schoolStampUrl: '' };
};

export const cacheOfficialSignatures = (data: OfficialSignaturesData): void => {
  try {
    localStorage.setItem(
      OFFICIAL_SIGNATURES_STORAGE_KEY,
      JSON.stringify({
        kepalaSignatureUrl: data.kepalaSignatureUrl || '',
        schoolStampUrl: data.schoolStampUrl || '',
        updatedBy: data.updatedBy || '',
        updatedAt: data.updatedAt || new Date().toISOString()
      })
    );
  } catch {
    // ignore storage quota error
  }
};

export const getCachedPegawaiSignature = (uidOrKey: string): string => {
  if (!uidOrKey) return '';
  try {
    return localStorage.getItem(`${PEGAWAI_SIGNATURE_STORAGE_PREFIX}${uidOrKey}`) || '';
  } catch {
    return '';
  }
};

export const cachePegawaiSignature = (uidOrKey: string, dataUrl: string): void => {
  if (!uidOrKey) return;
  try {
    if (dataUrl) {
      localStorage.setItem(`${PEGAWAI_SIGNATURE_STORAGE_PREFIX}${uidOrKey}`, dataUrl);
    } else {
      localStorage.removeItem(`${PEGAWAI_SIGNATURE_STORAGE_PREFIX}${uidOrKey}`);
    }
  } catch {
    // ignore storage quota error
  }
};

export const loadOfficialSignaturesFromFirestore = async (
  db?: Firestore
): Promise<OfficialSignaturesData | null> => {
  const sigKey = 'admin_global_official_signatures';
  const cached = getCachedOfficialSignatures();

  // 1. Primary: Check tiny updated_at timestamp (~30 bytes) before downloading base64 images
  try {
    const remoteUpdatedAt = await getSupabaseUpdatedAt('admin_global', 'school_settings', 'official_signatures');
    if (remoteUpdatedAt) {
      const cachedSig = getCachedSyncSignature(sigKey);
      if (cached && cachedSig === remoteUpdatedAt && (cached.kepalaSignatureUrl || cached.schoolStampUrl)) {
        return cached;
      }
      const supaData = await getSupabaseDocument('admin_global', 'school_settings', 'official_signatures');
      if (supaData && (supaData.kepalaSignatureUrl || supaData.schoolStampUrl)) {
        const result: OfficialSignaturesData = {
          kepalaSignatureUrl: String(supaData.kepalaSignatureUrl || ''),
          schoolStampUrl: String(supaData.schoolStampUrl || ''),
          updatedBy: supaData.updatedBy ? String(supaData.updatedBy) : undefined,
          updatedAt: supaData.updatedAt ? String(supaData.updatedAt) : undefined
        };
        cacheOfficialSignatures(result);
        setCachedSyncSignature(sigKey, remoteUpdatedAt);
        return result;
      }
    }
  } catch (err) {
    console.warn('Gagal memuat tanda tangan resmi & stempel dari Supabase:', err);
  }

  // 2. One-time fallback: if Supabase is empty, read once from Firestore and backfill to Supabase
  if (!db || isFirestoreQuotaBlocked() || hasFirestoreBackfillDone(sigKey)) return cached;
  const docPath = 'school_settings/official_signatures';
  try {
    const snap = await getDoc(doc(db, 'school_settings', 'official_signatures'));
    markFirestoreBackfillDone(sigKey);
    if (snap.exists()) {
      const data = snap.data();
      const result: OfficialSignaturesData = {
        kepalaSignatureUrl: String(data.kepalaSignatureUrl || ''),
        schoolStampUrl: String(data.schoolStampUrl || ''),
        updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
        updatedAt: data.updatedAt ? String(data.updatedAt) : undefined
      };
      cacheOfficialSignatures(result);
      // Silent backfill to Supabase so future loads never consume Firestore quota
      saveSupabaseDocument('admin_global', 'school_settings', 'official_signatures', result as unknown as Record<string, unknown>)
        .then((ok) => {
          if (ok) {
            void getSupabaseUpdatedAt('admin_global', 'school_settings', 'official_signatures').then((ts) => {
              if (ts) setCachedSyncSignature(sigKey, ts);
            });
          }
        })
        .catch(() => {});
      return result;
    }
    return cached;
  } catch (err) {
    if (isQuotaError(err)) {
      markFirestoreQuotaBlocked(true);
    } else {
      try {
        handleFirestoreError(err, OperationType.GET, docPath);
      } catch (handledErr) {
        console.warn('Gagal memuat tanda tangan resmi & stempel dari Firebase:', handledErr);
      }
    }
    return null;
  }
};

export const saveOfficialSignaturesToFirestore = async (
  _db: Firestore | undefined,
  uid: string,
  data: OfficialSignaturesData
): Promise<'ok' | 'quota' | 'timeout'> => {
  const payload: OfficialSignaturesData = {
    kepalaSignatureUrl: String(data.kepalaSignatureUrl || ''),
    schoolStampUrl: String(data.schoolStampUrl || ''),
    updatedBy: uid,
    updatedAt: new Date().toISOString()
  };

  cacheOfficialSignatures(payload);

  // Save directly to Supabase (no Firestore write quota consumed!)
  const ok = await saveSupabaseDocument(
    'admin_global',
    'school_settings',
    'official_signatures',
    payload as unknown as Record<string, unknown>
  );
  if (!ok) {
    return 'timeout';
  }
  void getSupabaseUpdatedAt('admin_global', 'school_settings', 'official_signatures').then((ts) => {
    if (ts) setCachedSyncSignature('admin_global_official_signatures', ts);
  });
  return 'ok';
};

export const compressImageFile = (
  file: File,
  maxDimension = 900,
  quality = 0.78
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const img = new window.Image();
      img.onerror = () => reject(new Error('Format gambar tidak valid.'));
      img.onload = () => {
        const renderAt = (dim: number, q: number): string => {
          const canvas = document.createElement('canvas');
          let { width, height } = img;
          if (width > dim || height > dim) {
            if (width >= height) {
              height = Math.round((height * dim) / width);
              width = dim;
            } else {
              width = Math.round((width * dim) / height);
              height = dim;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return reader.result as string;
          const isPng = file.type === 'image/png';
          if (!isPng) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
          }
          ctx.drawImage(img, 0, 0, width, height);
          return canvas.toDataURL(isPng ? 'image/png' : 'image/jpeg', q);
        };

        let out = renderAt(maxDimension, quality);
        if (out.length > MAX_FIRESTORE_IMAGE_LENGTH) {
          out = renderAt(Math.min(maxDimension, 340), 0.72);
        }
        resolve(out);
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
};

const trimmedSignatureCache = new Map<string, string>();

const cropCanvasToVisiblePixels = (canvas: HTMLCanvasElement, fallback: string): string => {
  const ctx = canvas.getContext('2d');
  if (!ctx) return fallback;
  const { width, height } = canvas;
  try {
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;
    let hasTransparency = false;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const alpha = data[idx + 3];
        if (alpha < 245) {
          hasTransparency = true;
        }
        if (alpha >= 15) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    // Only crop if the image actually has transparent borders and visible strokes
    if (!hasTransparency || maxX < minX || maxY < minY) {
      return fallback;
    }

    const pad = 2;
    const cropX = Math.max(0, minX - pad);
    const cropY = Math.max(0, minY - pad);
    const cropW = Math.min(width - cropX, maxX - minX + 1 + pad * 2);
    const cropH = Math.min(height - cropY, maxY - minY + 1 + pad * 2);

    if (cropW <= 2 || cropH <= 2) {
      return fallback;
    }

    // Skip re-encoding if already tightly cropped
    if (cropX <= 2 && cropY <= 2 && cropW >= width - 4 && cropH >= height - 4) {
      return fallback;
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = cropW;
    outCanvas.height = cropH;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) return fallback;
    outCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    return outCanvas.toDataURL('image/png');
  } catch {
    return fallback;
  }
};

export const trimSignatureWhitespace = (dataUrl: string): Promise<string> => {
  if (!dataUrl || !dataUrl.startsWith('data:image/png')) {
    return Promise.resolve(dataUrl);
  }
  const cached = trimmedSignatureCache.get(dataUrl);
  if (cached) {
    return Promise.resolve(cached);
  }

  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(dataUrl);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const cropped = cropCanvasToVisiblePixels(canvas, dataUrl);
        trimmedSignatureCache.set(dataUrl, cropped);
        resolve(cropped);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
};

const enhancedSignatureCache = new Map<string, string>();

/**
 * Mempertegas garis tanda tangan (khususnya Kepala Sekolah):
 * - Menghapus sisa background putih tipis tanpa memotong tinta warna
 * - Menaikkan ketegasan/opasitas goresan yang tipis atau semi-transparan
 * - Memperkuat kontras & kedalaman warna tinta (biru tetap biru tegas, hitam tetap hitam pekat)
 * - Menebalkan garis halus secara mulus via sub-pixel multi-pass rendering
 */
export const enhanceSignatureClarity = (dataUrl: string): Promise<string> => {
  if (!dataUrl) return Promise.resolve('');
  const cached = enhancedSignatureCache.get(dataUrl);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      try {
        const rawW = img.naturalWidth || img.width;
        const rawH = img.naturalHeight || img.height;
        if (!rawW || !rawH) {
          resolve(dataUrl);
          return;
        }

        // Upscale gambar kecil (hingga 2x, maks 960px) agar garis tetap tajam di PDF maupun preview
        const maxDim = Math.max(rawW, rawH);
        const scale = maxDim < 420 ? Math.min(2, 560 / maxDim) : maxDim > 960 ? 960 / maxDim : 1;
        const w = Math.max(1, Math.round(rawW * scale));
        const h = Math.max(1, Math.round(rawH * scale));

        const srcCanvas = document.createElement('canvas');
        srcCanvas.width = w;
        srcCanvas.height = h;
        const srcCtx = srcCanvas.getContext('2d');
        if (!srcCtx) {
          resolve(dataUrl);
          return;
        }
        srcCtx.imageSmoothingEnabled = true;
        srcCtx.imageSmoothingQuality = 'high';
        srcCtx.drawImage(img, 0, 0, w, h);

        const imgData = srcCtx.getImageData(0, 0, w, h);
        const data = imgData.data;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 8) continue;

          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC - minC;

          // Bersihkan hanya sisa background putih/abu-abu sangat terang tanpa menyentuh tinta biru/warna
          if (a > 235 && minC > 220 && sat < 24) {
            data[i + 3] = 0;
            continue;
          }

          // Naikkan ketegasan opasitas goresan yang pudar / tipis
          const boostedAlpha =
            a < 22
              ? Math.min(255, Math.round(a * 2.2))
              : Math.min(255, Math.round(a * 1.9 + 68));

          // Perdalam warna tinta sambil menjaga karakter warna aslinya
          const isBlueInk = b > r + 18 && b > g + 12;
          if (isBlueInk) {
            data[i] = Math.round(r * 0.55);
            data[i + 1] = Math.round(g * 0.62);
            data[i + 2] = Math.min(255, Math.round(b * 0.96));
          } else {
            data[i] = Math.round(r * 0.72);
            data[i + 1] = Math.round(g * 0.72);
            data[i + 2] = Math.round(b * 0.72);
          }
          data[i + 3] = boostedAlpha;
        }
        srcCtx.putImageData(imgData, 0, 0);

        // Penebalan garis halus secara mulus (sub-pixel multi-pass, tidak bergerigi)
        const pad = 2;
        const boldCanvas = document.createElement('canvas');
        boldCanvas.width = w + pad * 2;
        boldCanvas.height = h + pad * 2;
        const boldCtx = boldCanvas.getContext('2d');
        if (!boldCtx) {
          const fallbackOut = cropCanvasToVisiblePixels(srcCanvas, dataUrl);
          enhancedSignatureCache.set(dataUrl, fallbackOut);
          resolve(fallbackOut);
          return;
        }

        const rOff = Math.max(0.55, Math.min(1.1, maxDim / 520));
        const dOff = rOff * 0.72;
        const offsets: Array<[number, number, number]> = [
          [-rOff, 0, 0.42],
          [rOff, 0, 0.42],
          [0, -rOff, 0.42],
          [0, rOff, 0.42],
          [-dOff, -dOff, 0.3],
          [dOff, -dOff, 0.3],
          [-dOff, dOff, 0.3],
          [dOff, dOff, 0.3],
          [0, 0, 1]
        ];

        boldCtx.imageSmoothingEnabled = true;
        boldCtx.imageSmoothingQuality = 'high';
        for (const [ox, oy, alpha] of offsets) {
          boldCtx.globalAlpha = alpha;
          boldCtx.drawImage(srcCanvas, pad + ox, pad + oy);
        }
        boldCtx.globalAlpha = 1;

        const out = cropCanvasToVisiblePixels(boldCanvas, srcCanvas.toDataURL('image/png'));
        enhancedSignatureCache.set(dataUrl, out);
        resolve(out);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
};

const transparentStampCache = new Map<string, string>();

const stripNearWhiteToTransparentCanvas = (
  img: HTMLImageElement,
  dim: number,
  threshold = 218
): { canvas: HTMLCanvasElement; dataUrl: string } => {
  const canvas = document.createElement('canvas');
  let { width, height } = img;
  if (width > dim || height > dim) {
    if (width >= height) {
      height = Math.round((height * dim) / width);
      width = dim;
    } else {
      width = Math.round((width * dim) / height);
      height = dim;
    }
  }
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { canvas, dataUrl: '' };
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  try {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC - minC;
      if (r > threshold && g > threshold && b > threshold && sat < 26) {
        data[i + 3] = 0;
      }
    }
    ctx.putImageData(imgData, 0, 0);
  } catch {
    // Fallback if canvas pixel extraction is blocked
  }
  const rawPng = canvas.toDataURL('image/png');
  return { canvas, dataUrl: cropCanvasToVisiblePixels(canvas, rawPng) };
};

/**
 * Mempertajam & memperjelas teks serta garis stempel sekolah:
 * - Upscale gambar resolusi rendah agar huruf melingkar kecil tetap tajam di PDF & pratinjau
 * - Menghapus latar putih/abu tipis secara chroma-aware tanpa memotong huruf tipis
 * - Unsharp mask (sharpening 3x3) agar teks stempel tegas dan tidak buram (tanpa menebalkan huruf)
 * - Memperdalam kontras & saturasi tinta stempel
 */
export const ensureTransparentStampPng = (dataUrl: string): Promise<string> => {
  if (!dataUrl) return Promise.resolve('');
  const cached = transparentStampCache.get(dataUrl);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      try {
        const rawW = img.naturalWidth || img.width || 400;
        const rawH = img.naturalHeight || img.height || 400;
        const maxDim = Math.max(rawW, rawH);

        // Jaga resolusi tinggi (target 720–960px) agar teks melingkar kecil pada stempel tajam
        const scale = maxDim < 680 ? Math.min(2.2, 760 / maxDim) : maxDim > 960 ? 960 / maxDim : 1;
        const w = Math.max(1, Math.round(rawW * scale));
        const h = Math.max(1, Math.round(rawH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);

        const imgData = ctx.getImageData(0, 0, w, h);
        const src = new Uint8ClampedArray(imgData.data);
        const out = imgData.data;

        // 1. Chroma-aware background removal & per-pixel color deepening
        const pre = new Uint8ClampedArray(src.length);
        for (let i = 0; i < src.length; i += 4) {
          const r = src[i];
          const g = src[i + 1];
          const b = src[i + 2];
          const a = src[i + 3];
          if (a < 8) {
            pre[i + 3] = 0;
            continue;
          }

          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC - minC;
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;

          // Hapus latar kertas putih/abu tipis sepenuhnya
          if (minC > 218 && sat < 24) {
            pre[i + 3] = 0;
            continue;
          }

          // Bersihkan halo putih buram di tepi huruf stempel
          let nextA = a;
          if (minC > 186 && sat < 36 && luma > 192) {
            const darkness = Math.max(0, (224 - luma) / 38);
            const chromaBoost = Math.max(0, sat / 36);
            const keepRatio = Math.min(1, Math.max(darkness, chromaBoost));
            if (keepRatio < 0.18) {
              pre[i + 3] = 0;
              continue;
            }
            nextA = Math.round(a * keepRatio);
          }

          // Perdalam kontras & ketegasan tinta (ungu/violet tetap ungu cerah-tegas, warna lain dipergelap)
          const isPurple = b > g + 8 && r > g + 4;
          const isBlue = b > r + 18 && b > g + 12;
          if (isPurple) {
            pre[i] = Math.round(r * 0.78);
            pre[i + 1] = Math.round(g * 0.52);
            pre[i + 2] = Math.min(255, Math.round(b * 0.9));
          } else if (isBlue) {
            pre[i] = Math.round(r * 0.55);
            pre[i + 1] = Math.round(g * 0.62);
            pre[i + 2] = Math.min(255, Math.round(b * 0.94));
          } else {
            pre[i] = Math.round(r * 0.72);
            pre[i + 1] = Math.round(g * 0.72);
            pre[i + 2] = Math.round(b * 0.72);
          }
          pre[i + 3] = Math.min(255, Math.round(nextA * 1.4 + 28));
        }

        // 2. Unsharp mask sharpening (3x3 convolution) pada RGB & Alpha
        //    Membuat teks melingkar kecil tajam dan tegas tanpa menebalkan huruf
        const sharpAmount = 0.62;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = (y * w + x) * 4;
            if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
              out[idx] = pre[idx];
              out[idx + 1] = pre[idx + 1];
              out[idx + 2] = pre[idx + 2];
              out[idx + 3] = pre[idx + 3];
              continue;
            }

            const aC = pre[idx + 3];
            if (aC === 0) {
              out[idx + 3] = 0;
              continue;
            }

            const up = idx - w * 4;
            const dn = idx + w * 4;
            const lf = idx - 4;
            const rt = idx + 4;

            // Rata-rata tetangga yang memiliki tinta agar tepi tidak terkena halo hitam
            const nA = (pre[up + 3] + pre[dn + 3] + pre[lf + 3] + pre[rt + 3]) / 4;
            const sharpA = Math.max(0, Math.min(255, Math.round(aC + (aC - nA) * sharpAmount)));

            if (sharpA < 30) {
              out[idx + 3] = 0;
              continue;
            }

            // Sharpen RGB hanya terhadap tetangga yang opaque agar tidak timbul fringe warna
            let wSum = 0;
            let rSum = 0;
            let gSum = 0;
            let bSum = 0;
            const neighbors = [up, dn, lf, rt];
            for (const nIdx of neighbors) {
              const alphaN = pre[nIdx + 3];
              if (alphaN > 40) {
                wSum += 1;
                rSum += pre[nIdx];
                gSum += pre[nIdx + 1];
                bSum += pre[nIdx + 2];
              }
            }

            if (wSum > 0) {
              const rN = rSum / wSum;
              const gN = gSum / wSum;
              const bN = bSum / wSum;
              out[idx] = Math.max(0, Math.min(255, Math.round(pre[idx] + (pre[idx] - rN) * sharpAmount)));
              out[idx + 1] = Math.max(0, Math.min(255, Math.round(pre[idx + 1] + (pre[idx + 1] - gN) * sharpAmount)));
              out[idx + 2] = Math.max(0, Math.min(255, Math.round(pre[idx + 2] + (pre[idx + 2] - bN) * sharpAmount)));
            } else {
              out[idx] = pre[idx];
              out[idx + 1] = pre[idx + 1];
              out[idx + 2] = pre[idx + 2];
            }
            out[idx + 3] = sharpA;
          }
        }

        ctx.putImageData(imgData, 0, 0);
        const rawPng = canvas.toDataURL('image/png');
        const result = cropCanvasToVisiblePixels(canvas, rawPng) || dataUrl;
        transparentStampCache.set(dataUrl, result);
        resolve(result);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
};

export const processStampImageFile = (
  file: File,
  maxDimension = 720
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file stempel.'));
    reader.onload = () => {
      const img = new window.Image();
      img.onerror = () => reject(new Error('Format gambar stempel tidak valid.'));
      img.onload = () => {
        const renderStamp = (dim: number): string => {
          const { dataUrl } = stripNearWhiteToTransparentCanvas(img, dim, 218);
          return dataUrl || (reader.result as string);
        };

        let dataUrl = renderStamp(maxDimension);
        if (dataUrl.length > MAX_FIRESTORE_IMAGE_LENGTH) {
          dataUrl = renderStamp(560);
        }
        if (dataUrl.length > MAX_FIRESTORE_IMAGE_LENGTH) {
          dataUrl = renderStamp(440);
        }
        if (dataUrl.length > MAX_FIRESTORE_IMAGE_LENGTH) {
          dataUrl = renderStamp(340);
        }
        resolve(dataUrl);
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
};

export const savePegawaiSignatureToFirestore = async (
  _db: Firestore | undefined,
  uid: string | undefined,
  signatureUrl: string
): Promise<'ok' | 'local' | 'quota' | 'timeout'> => {
  const cleanUrl = String(signatureUrl || '');
  if (uid) {
    cachePegawaiSignature(uid, cleanUrl);
  }
  if (!uid) {
    return 'local';
  }
  // Save directly to Supabase (no Firestore write quota consumed!)
  const ok = await mergeSupabaseDocument(uid, 'users', uid, {
    pegawaiSignatureUrl: cleanUrl,
    profileData: {
      pegawaiSignatureUrl: cleanUrl
    }
  });
  return ok ? 'ok' : 'local';
};

export const processSignatureImageFile = (
  file: File,
  maxDimension = 500
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file tanda tangan.'));
    reader.onload = () => {
      const img = new window.Image();
      img.onerror = () => reject(new Error('Format gambar tanda tangan tidak valid.'));
      img.onload = () => {
        const renderTransparentPng = (dim: number): string => {
          const { dataUrl } = stripNearWhiteToTransparentCanvas(img, dim, 215);
          return dataUrl || (reader.result as string);
        };

        let dataUrl = renderTransparentPng(maxDimension);
        if (dataUrl.length > MAX_FIRESTORE_IMAGE_LENGTH) {
          dataUrl = renderTransparentPng(360);
        }
        if (dataUrl.length > MAX_FIRESTORE_IMAGE_LENGTH) {
          dataUrl = renderTransparentPng(260);
        }
        resolve(dataUrl);
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
};

export const detectPdfImageFormat = (dataUrl: string): 'PNG' | 'JPEG' => {
  if (!dataUrl) return 'JPEG';
  if (dataUrl.startsWith('data:image/png')) return 'PNG';
  return 'JPEG';
};

export const getImageDimensions = (
  dataUrl: string
): Promise<{ width: number; height: number }> => {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || 100,
        height: img.naturalHeight || 100
      });
    };
    img.onerror = () => resolve({ width: 100, height: 100 });
    img.src = dataUrl;
  });
};

export const drawKepalaSignatureAndStampPdf = async (
  doc: jsPDF,
  opts: {
    x: number;
    sigImageY: number;
    kepalaSignatureUrl?: string;
    schoolStampUrl?: string;
    maxSigWidth?: number;
    maxSigHeight?: number;
    stampWidth?: number;
    stampMaxHeight?: number;
  }
): Promise<void> => {
  const {
    x,
    sigImageY,
    kepalaSignatureUrl,
    schoolStampUrl,
    maxSigWidth = 48,
    maxSigHeight = 20,
    stampWidth = 22,
    stampMaxHeight = 20
  } = opts;

  // Pusat vertikal bersama agar stempel & tanda tangan Kepala Sekolah simetris dan sejajar,
  // serta tetap terkurung rapi di dalam area tanda tangan agar tidak pernah menutupi nama/jabatan.
  const sigCenterY = sigImageY + maxSigHeight / 2;
  const effectiveStampMaxH = Math.min(stampMaxHeight, maxSigHeight);

  // Siapkan dimensi stempel lebih dulu (menjaga rasio lingkaran asli agar tidak gepeng)
  // supaya posisi horizontal 50% kiri / 50% kanan tepat sejajar dengan teks Kepala Sekolah.
  let cleanStampUrl = '';
  let drawStampW = 0;
  let drawStampH = 0;
  if (schoolStampUrl) {
    try {
      cleanStampUrl = await ensureTransparentStampPng(schoolStampUrl);
      const dims = await getImageDimensions(cleanStampUrl);
      const stampScale = Math.min(stampWidth / dims.width, effectiveStampMaxH / dims.height);
      drawStampW = dims.width * stampScale;
      drawStampH = dims.height * stampScale;
    } catch {
      cleanStampUrl = '';
    }
  }

  const stampOffset = drawStampW > 0 ? drawStampW : stampWidth;
  const stampX = Math.max(2, x - stampOffset * 0.5);
  const sigBaseX = stampX + stampOffset * 0.5;

  // 1. Layer Bawah: Tanda Tangan Kepala Sekolah (sejajar tepat dengan tepi kiri teks nama/jabatan)
  if (kepalaSignatureUrl) {
    try {
      const cleanSigUrl = await enhanceSignatureClarity(kepalaSignatureUrl);
      const dims = await getImageDimensions(cleanSigUrl);
      const scale = Math.min(maxSigWidth / dims.width, maxSigHeight / dims.height);
      const drawW = dims.width * scale;
      const drawH = dims.height * scale;
      const drawY = sigCenterY - drawH / 2;
      doc.addImage(
        cleanSigUrl,
        detectPdfImageFormat(cleanSigUrl),
        sigBaseX,
        drawY,
        drawW,
        drawH
      );
    } catch {
      // ignore invalid signature image
    }
  }

  // 2. Layer Atas: Stempel Sekolah transparan (sejajar simetris tepat pada garis tengah TTD, di atas nama)
  if (cleanStampUrl && drawStampW > 0 && drawStampH > 0) {
    try {
      const stampTopY = Math.max(sigImageY, sigCenterY - drawStampH / 2);
      doc.addImage(
        cleanStampUrl,
        detectPdfImageFormat(cleanStampUrl),
        stampX,
        stampTopY,
        drawStampW,
        drawStampH
      );
    } catch {
      // ignore invalid stamp image
    }
  }
};

export const drawPegawaiSignaturePdf = async (
  doc: jsPDF,
  opts: {
    x: number;
    sigImageY: number;
    pegawaiSignatureUrl?: string;
    maxSigWidth?: number;
    maxSigHeight?: number;
    centerX?: number;
  }
): Promise<void> => {
  const {
    x,
    sigImageY,
    pegawaiSignatureUrl,
    maxSigWidth = 42,
    maxSigHeight = 19,
    centerX
  } = opts;

  if (!pegawaiSignatureUrl) return;
  try {
    const cleanSigUrl = await trimSignatureWhitespace(pegawaiSignatureUrl);
    const dims = await getImageDimensions(cleanSigUrl);
    const scale = Math.min(maxSigWidth / dims.width, maxSigHeight / dims.height);
    const drawW = dims.width * scale;
    const drawH = dims.height * scale;

    // Sejajarkan tanda tangan guru tepat dengan ujung kiri teks (atau centerX bila teksnya rata tengah)
    const drawX = centerX !== undefined ? centerX - drawW / 2 : x;

    const drawY = sigImageY + Math.max(0, (maxSigHeight - drawH) / 2);
    doc.addImage(
      cleanSigUrl,
      detectPdfImageFormat(cleanSigUrl),
      drawX,
      drawY,
      drawW,
      drawH
    );
  } catch {
    // ignore invalid signature image
  }
};
