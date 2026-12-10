import { doc, getDoc, setDoc, Firestore } from 'firebase/firestore';
import type { jsPDF } from 'jspdf';
import {
  handleFirestoreError,
  isFirestoreQuotaBlocked,
  isQuotaError,
  markFirestoreQuotaBlocked,
  notifyQuotaExceeded,
  OperationType
} from './firebase';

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
  db: Firestore
): Promise<OfficialSignaturesData | null> => {
  if (isFirestoreQuotaBlocked()) return null;
  const docPath = 'school_settings/official_signatures';
  try {
    const snap = await getDoc(doc(db, 'school_settings', 'official_signatures'));
    if (snap.exists()) {
      const data = snap.data();
      const result: OfficialSignaturesData = {
        kepalaSignatureUrl: String(data.kepalaSignatureUrl || ''),
        schoolStampUrl: String(data.schoolStampUrl || ''),
        updatedBy: data.updatedBy ? String(data.updatedBy) : undefined,
        updatedAt: data.updatedAt ? String(data.updatedAt) : undefined
      };
      cacheOfficialSignatures(result);
      return result;
    }
    return null;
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
  db: Firestore,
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

  if (isFirestoreQuotaBlocked()) {
    notifyQuotaExceeded({ path: 'school_settings/official_signatures' });
    return 'quota';
  }

  try {
    const res = await Promise.race([
      setDoc(doc(db, 'school_settings', 'official_signatures'), payload).then(() => 'ok' as const),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 6000))
    ]);
    if (res === 'timeout') {
      notifyQuotaExceeded({ path: 'school_settings/official_signatures', reason: 'timeout' });
      return 'timeout';
    }
    return 'ok';
  } catch (err) {
    if (isQuotaError(err)) {
      notifyQuotaExceeded({ path: 'school_settings/official_signatures' });
      return 'quota';
    }
    handleFirestoreError(err, OperationType.WRITE, 'school_settings/official_signatures');
    throw err;
  }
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

const transparentStampCache = new Map<string, string>();

const stripNearWhiteToTransparentCanvas = (
  img: HTMLImageElement,
  dim: number,
  threshold = 212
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
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  try {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r > threshold && g > threshold && b > threshold) {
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

export const ensureTransparentStampPng = (dataUrl: string): Promise<string> => {
  if (!dataUrl) return Promise.resolve('');
  const cached = transparentStampCache.get(dataUrl);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || 400;
        const h = img.naturalHeight || img.height || 400;
        const { dataUrl: out } = stripNearWhiteToTransparentCanvas(img, Math.max(w, h), 212);
        const result = out || dataUrl;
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
  maxDimension = 400
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file stempel.'));
    reader.onload = () => {
      const img = new window.Image();
      img.onerror = () => reject(new Error('Format gambar stempel tidak valid.'));
      img.onload = () => {
        const renderStamp = (dim: number): string => {
          const { dataUrl } = stripNearWhiteToTransparentCanvas(img, dim, 212);
          return dataUrl || (reader.result as string);
        };

        let dataUrl = renderStamp(maxDimension);
        if (dataUrl.length > MAX_FIRESTORE_IMAGE_LENGTH) {
          dataUrl = renderStamp(300);
        }
        if (dataUrl.length > MAX_FIRESTORE_IMAGE_LENGTH) {
          dataUrl = renderStamp(220);
        }
        resolve(dataUrl);
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
};

export const savePegawaiSignatureToFirestore = async (
  db: Firestore | undefined,
  uid: string | undefined,
  signatureUrl: string
): Promise<'ok' | 'local' | 'quota' | 'timeout'> => {
  const cleanUrl = String(signatureUrl || '');
  if (uid) {
    cachePegawaiSignature(uid, cleanUrl);
  }
  if (!db || !uid) {
    return 'local';
  }
  if (isFirestoreQuotaBlocked()) {
    notifyQuotaExceeded({ path: `users/${uid}` });
    return 'quota';
  }
  try {
    const res = await Promise.race([
      setDoc(
        doc(db, 'users', uid),
        {
          pegawaiSignatureUrl: cleanUrl,
          profileData: {
            pegawaiSignatureUrl: cleanUrl
          }
        },
        { merge: true }
      ).then(() => 'ok' as const),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 6000))
    ]);
    if (res === 'timeout') {
      notifyQuotaExceeded({ path: `users/${uid}`, reason: 'timeout' });
      return 'timeout';
    }
    return 'ok';
  } catch (err) {
    if (isQuotaError(err)) {
      markFirestoreQuotaBlocked(true);
      notifyQuotaExceeded({ path: `users/${uid}` });
      return 'quota';
    }
    console.warn('Gagal menyimpan TTD Pegawai ke Firebase:', err);
    return 'local';
  }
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
    maxSigWidth = 40,
    maxSigHeight = 17.5,
    stampWidth = 24,
    stampMaxHeight = 22
  } = opts;

  // 1. Layer Bawah: Tanda Tangan Kepala Sekolah (posisi diturunkan sedikit mendekati nama)
  if (kepalaSignatureUrl) {
    try {
      const cleanSigUrl = await trimSignatureWhitespace(kepalaSignatureUrl);
      const dims = await getImageDimensions(cleanSigUrl);
      const effectiveMaxH = Math.min(maxSigHeight, 16.5);
      const scale = Math.min(maxSigWidth / dims.width, effectiveMaxH / dims.height);
      const drawW = dims.width * scale;
      const drawH = dims.height * scale;
      const drawY = Math.max(sigImageY + 1.5, sigImageY + 18 - drawH);
      // TTD Kepala Sekolah digeser lebih ke kiri sehingga sedikit menempel dengan stempel
      doc.addImage(
        cleanSigUrl,
        detectPdfImageFormat(cleanSigUrl),
        x + 7,
        drawY,
        drawW,
        drawH
      );
    } catch {
      // ignore invalid signature image
    }
  }

  // 2. Layer Atas: Stempel Sekolah transparan (digeser ke kiri & berada di atas layer TTD Kepala Sekolah)
  if (schoolStampUrl) {
    try {
      const cleanStampUrl = await ensureTransparentStampPng(schoolStampUrl);
      const dims = await getImageDimensions(cleanStampUrl);
      const stampH = Math.min(stampMaxHeight, (dims.height * stampWidth) / dims.width);
      doc.addImage(
        cleanStampUrl,
        detectPdfImageFormat(cleanStampUrl),
        x - 6,
        sigImageY - 1.5,
        stampWidth,
        stampH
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
    const drawX =
      centerX !== undefined
        ? centerX - drawW / 2
        : x + Math.max(0, (44 - drawW) / 2);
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
