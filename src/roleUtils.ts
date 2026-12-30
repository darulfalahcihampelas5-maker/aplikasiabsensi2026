export const ROLE_GURU_MAPEL = 'Guru Mapel';
export const ROLE_DUAL = 'Guru Mapel & Wali Kelas';

/**
 * Legacy constant retained solely to read/migrate older saved profiles.
 * Standalone "Wali Kelas" accounts are normalized to ROLE_DUAL so every
 * teacher profile uses only the two active roles:
 *   1. Guru Mata Pelajaran (ROLE_GURU_MAPEL)
 *   2. Guru Mapel & Wali Kelas (ROLE_DUAL)
 */
export const ROLE_WALI_KELAS = 'Wali Kelas';

export type TeacherRoleValue =
  | typeof ROLE_GURU_MAPEL
  | typeof ROLE_DUAL;

export type AttendanceScope = 'mapel' | 'wali_kelas';

/**
 * Normalizes any raw/legacy role string into one of the two supported roles.
 */
export function normalizeTeacherRole(role?: string | null): TeacherRoleValue {
  const r = String(role || '').trim();
  if (r === ROLE_DUAL || r === ROLE_WALI_KELAS) {
    return ROLE_DUAL;
  }
  return ROLE_GURU_MAPEL;
}

export function hasWaliKelasRole(role?: string | null): boolean {
  return normalizeTeacherRole(role) === ROLE_DUAL;
}

export function hasGuruMapelRole(role?: string | null): boolean {
  const normalized = normalizeTeacherRole(role);
  return normalized === ROLE_GURU_MAPEL || normalized === ROLE_DUAL;
}

export function isDualRole(role?: string | null): boolean {
  return normalizeTeacherRole(role) === ROLE_DUAL;
}

/**
 * Standalone Wali Kelas role has been merged into ROLE_DUAL ("Guru Mapel & Wali Kelas").
 * Retained for compatibility across views.
 */
export function isWaliKelasOnly(role?: string | null): boolean {
  const normalized = normalizeTeacherRole(role);
  return normalized !== ROLE_GURU_MAPEL && normalized !== ROLE_DUAL;
}

export function getRoleDisplayLabel(role?: string | null): string {
  if (normalizeTeacherRole(role) === ROLE_DUAL) {
    return 'Guru Mapel & Wali Kelas';
  }
  return 'Guru Mata Pelajaran';
}

/**
 * Determines whether an attendance session belongs to Guru Mapel ('mapel')
 * or Wali Kelas / Petugas Presensi ('wali_kelas').
 * Backwards-compatible with older records without an explicit `scope` field.
 */
export function getSessionScope(session?: {
  scope?: string | null;
  recordedBy?: string | null;
  id?: string | null;
}): AttendanceScope {
  if (session?.scope === 'wali_kelas') return 'wali_kelas';
  if (session?.scope === 'mapel') return 'mapel';
  if (session?.recordedBy === 'Petugas Presensi') return 'wali_kelas';
  if (session?.id && String(session.id).includes('_wk_')) return 'wali_kelas';
  return 'mapel';
}
