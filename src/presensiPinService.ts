import {
  deleteSupabaseDocument,
  getSupabaseDocument,
  querySupabaseCollection,
  saveSupabaseDocument
} from './supabaseService';

export const PRESENSI_PIN_OWNER = 'admin_global';
export const PRESENSI_PIN_COLLECTION = 'presensi_pins';

export interface PresensiPinRecord {
  accessCode: string;
  pin: string;
  active: boolean;
  teacherUid: string;
  teacherName: string;
  className: string;
  note?: string;
  updatedAt: string;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeAccessCode(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .trim();
}

export function generateAccessCode(className: string): string {
  const cleanClass = String(className || 'KLS')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 5) || 'KLS';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return `${cleanClass}-${suffix}`;
}

export function generateSixDigitPin(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return String(num);
}

export async function savePresensiPin(
  record: PresensiPinRecord,
  previousAccessCode?: string
): Promise<boolean> {
  const code = normalizeAccessCode(record.accessCode);
  if (!code || !record.pin || !record.teacherUid || !record.className) return false;

  const payload: PresensiPinRecord = {
    accessCode: code,
    pin: String(record.pin).trim(),
    active: Boolean(record.active),
    teacherUid: record.teacherUid,
    teacherName: String(record.teacherName || '').trim(),
    className: String(record.className || '').trim(),
    note: String(record.note || '').trim(),
    updatedAt: new Date().toISOString()
  };

  const ok = await saveSupabaseDocument(
    PRESENSI_PIN_OWNER,
    PRESENSI_PIN_COLLECTION,
    code,
    payload as unknown as Record<string, unknown>
  );

  // If teacher rotated the access code, remove the old code so old delegates can't keep using it
  const prev = previousAccessCode ? normalizeAccessCode(previousAccessCode) : '';
  if (ok && prev && prev !== code) {
    void deleteSupabaseDocument(PRESENSI_PIN_OWNER, PRESENSI_PIN_COLLECTION, prev);
  }
  return ok;
}

export async function loadTeacherPresensiPin(
  teacherUid: string,
  knownAccessCode?: string
): Promise<PresensiPinRecord | null> {
  if (!teacherUid) return null;

  if (knownAccessCode) {
    const code = normalizeAccessCode(knownAccessCode);
    const doc = await getSupabaseDocument(PRESENSI_PIN_OWNER, PRESENSI_PIN_COLLECTION, code);
    if (doc && String(doc.teacherUid || '') === teacherUid) {
      return {
        accessCode: String(doc.accessCode || code),
        pin: String(doc.pin || ''),
        active: Boolean(doc.active),
        teacherUid: String(doc.teacherUid || teacherUid),
        teacherName: String(doc.teacherName || ''),
        className: String(doc.className || ''),
        note: String(doc.note || ''),
        updatedAt: String(doc.updatedAt || '')
      };
    }
  }

  // Fallback scan by teacherUid (handles cross-device reload before users/{uid} cache updates)
  const rows = await querySupabaseCollection(PRESENSI_PIN_OWNER, PRESENSI_PIN_COLLECTION);
  const matched = rows
    .filter((r) => String(r.teacherUid || '') === teacherUid)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0];

  if (!matched) return null;
  return {
    accessCode: String(matched.accessCode || matched.id || ''),
    pin: String(matched.pin || ''),
    active: Boolean(matched.active),
    teacherUid: String(matched.teacherUid || teacherUid),
    teacherName: String(matched.teacherName || ''),
    className: String(matched.className || ''),
    note: String(matched.note || ''),
    updatedAt: String(matched.updatedAt || '')
  };
}

export async function verifyPresensiPin(
  rawCode: string,
  rawPin: string
): Promise<{ ok: true; record: PresensiPinRecord } | { ok: false; message: string }> {
  const code = normalizeAccessCode(rawCode);
  const pin = String(rawPin || '').trim();

  if (!code || !pin) {
    return { ok: false, message: 'Kode kelas dan PIN wajib diisi.' };
  }

  const doc = await getSupabaseDocument(PRESENSI_PIN_OWNER, PRESENSI_PIN_COLLECTION, code);
  if (!doc) {
    return { ok: false, message: 'Kode kelas tidak ditemukan. Periksa kembali kode dari Wali Kelas.' };
  }

  if (!doc.active) {
    return { ok: false, message: 'Akses presensi untuk kelas ini sedang dinonaktifkan oleh Wali Kelas.' };
  }

  if (String(doc.pin || '').trim() !== pin) {
    return { ok: false, message: 'PIN presensi salah. Silakan coba lagi.' };
  }

  const record: PresensiPinRecord = {
    accessCode: String(doc.accessCode || code),
    pin: String(doc.pin || pin),
    active: true,
    teacherUid: String(doc.teacherUid || ''),
    teacherName: String(doc.teacherName || 'Wali Kelas'),
    className: String(doc.className || ''),
    note: String(doc.note || ''),
    updatedAt: String(doc.updatedAt || '')
  };

  if (!record.teacherUid || !record.className) {
    return { ok: false, message: 'Konfigurasi akses kelas belum lengkap. Hubungi Wali Kelas.' };
  }

  return { ok: true, record };
}
