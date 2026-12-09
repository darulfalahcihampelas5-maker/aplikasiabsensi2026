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
          if (!ctx) {
            return reader.result as string;
          }
          ctx.drawImage(img, 0, 0, width, height);
          try {
            const imgData = ctx.getImageData(0, 0, width, height);
            const data = imgData.data;
            for (let i = 0; i < data.length; i += 4) {
              const r = data[i];
              const g = data[i + 1];
              const b = data[i + 2];
              if (r > 215 && g > 215 && b > 215) {
                data[i + 3] = 0;
              }
            }
            ctx.putImageData(imgData, 0, 0);
          } catch {
            // Fallback if canvas pixel extraction is blocked
          }
          return canvas.toDataURL('image/png');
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
    maxSigWidth = 42,
    maxSigHeight = 19,
    stampWidth = 24,
    stampMaxHeight = 22
  } = opts;

  if (schoolStampUrl) {
    try {
      const dims = await getImageDimensions(schoolStampUrl);
      const stampH = Math.min(stampMaxHeight, (dims.height * stampWidth) / dims.width);
      // Stempel digeser setengah bagian ke sebelah kiri area TTD Kepala Sekolah
      doc.addImage(
        schoolStampUrl,
        detectPdfImageFormat(schoolStampUrl),
        x - 6,
        sigImageY - 1.5,
        stampWidth,
        stampH
      );
    } catch {
      // ignore invalid stamp image
    }
  }

  if (kepalaSignatureUrl) {
    try {
      const dims = await getImageDimensions(kepalaSignatureUrl);
      const drawW = maxSigWidth;
      const drawH = Math.min(maxSigHeight, (dims.height * drawW) / dims.width);
      // TTD Kepala Sekolah diposisikan di sebelah kanan stempel agar tidak tumpang tindih
      doc.addImage(
        kepalaSignatureUrl,
        detectPdfImageFormat(kepalaSignatureUrl),
        x + 15,
        sigImageY,
        drawW,
        drawH
      );
    } catch {
      // ignore invalid signature image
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
  }
): Promise<void> => {
  const {
    x,
    sigImageY,
    pegawaiSignatureUrl,
    maxSigWidth = 42,
    maxSigHeight = 19
  } = opts;

  if (!pegawaiSignatureUrl) return;
  try {
    const dims = await getImageDimensions(pegawaiSignatureUrl);
    const drawW = maxSigWidth;
    const drawH = Math.min(maxSigHeight, (dims.height * drawW) / dims.width);
    doc.addImage(
      pegawaiSignatureUrl,
      detectPdfImageFormat(pegawaiSignatureUrl),
      x + 1,
      sigImageY,
      drawW,
      drawH
    );
  } catch {
    // ignore invalid signature image
  }
};
