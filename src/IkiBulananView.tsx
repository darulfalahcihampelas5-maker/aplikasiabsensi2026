import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  FileText,
  Printer,
  Save,
  RotateCcw,
  Plus,
  Trash2,
  Sparkles,
  Upload,
  CheckSquare,
  Square,
  Building2,
  UserCheck,
  Award,
  ClipboardList,
  Eye,
  Edit3,
  Columns,
  ArrowLeft,
  X,
  CheckCircle2,
  RefreshCw,
  Download,
  Users,
  GraduationCap,
  ChevronDown,
  ChevronUp,
  Link2,
  ExternalLink,
  Lock,
  Unlock,
  Loader2,
  FolderOpen,
  Cloud,
  Calendar
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  where,
  Firestore
} from 'firebase/firestore';
import { Auth } from 'firebase/auth';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { kopSuratBase64 } from './kop-surat-b64';
import {
  handleFirestoreError,
  isFirestoreQuotaBlocked,
  isQuotaError,
  markFirestoreQuotaBlocked,
  notifyQuotaExceeded,
  OperationType,
  QUOTA_EXCEEDED_SAVE_MESSAGE
} from './firebase';
import {
  OfficialSignaturesData,
  getCachedOfficialSignatures,
  loadOfficialSignaturesFromFirestore,
  saveOfficialSignaturesToFirestore,
  cachePegawaiSignature,
  compressImageFile,
  processSignatureImageFile,
  processStampImageFile,
  ensureTransparentStampPng,
  savePegawaiSignatureToFirestore,
  trimSignatureWhitespace,
  drawKepalaSignatureAndStampPdf,
  drawPegawaiSignaturePdf,
  getImageDimensions,
  detectPdfImageFormat
} from './signatureUtils';

export interface IkiStudent {
  id: string;
  nisn: string;
  name: string;
  class: string;
  userId?: string;
}

export interface IkiAttendanceSession {
  id: string;
  date: string;
  className: string;
  meetingNumber: number;
  records: Record<string, string>;
  userId?: string;
}

export interface IkiStudentAssignment {
  id: string;
  title: string;
  className: string;
  date: string;
  scores: Record<string, number | string>;
  userId?: string;
}

export interface UploadedDocumentFile {
  id: string;
  title: string;
  description: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  dataUrl: string;
  uploadedAt: string;
}

export interface IkiProfileKop {
  useCustomKop: boolean;
  // Data Instansi
  cabangDinas: string;
  namaSekolah: string;
  alamatSekolah: string;
  kontakSekolah: string;
  logoPemprov: string;
  logoSekolah: string;
  // Data Pegawai
  namaPegawai: string;
  nipPegawai: string;
  pangkatGolongan: string;
  jabatan: 'Guru Mata Pelajaran' | 'Guru BK' | 'Tenaga Kependidikan' | 'Struktural';
  mapelTugasTambahan: string;
  // Data Atasan Penilai
  namaAtasan: string;
  nipAtasan: string;
  jabatanAtasan: string;
  kotaTtd: string;
  tanggalTtd: string;
  kepalaSignatureUrl?: string;
  pegawaiSignatureUrl?: string;
  schoolStampUrl?: string;
}

export interface DriveEvidenceLink {
  id: string;
  label: string;
  url: string;
}

export interface RhkRow {
  id: string;
  sourceKey?: 'skbm' | 'modul' | 'presensi' | 'nilai' | 'custom';
  rhk: string;
  iki: string;
  satuan: 'JP' | 'Siswa' | 'Dokumen' | 'Kegiatan' | 'Persen';
  target: number | '';
  realisasi: number | '';
  driveUrl?: string;
  driveLabel?: string;
  extraDriveLinks?: DriveEvidenceLink[];
}

export interface EvidencePhoto {
  id: string;
  dataUrl: string;
  caption: string;
  fileName: string;
}

export interface ChecklistItem {
  id: string;
  label: string;
  checked: boolean;
  driveUrl?: string;
}

export interface IkiMonthlyDraft {
  bulan: string;
  tahun: string;
  gradeScope: 'auto' | 'month' | 'all';
  rhkRows: RhkRow[];
  uraianKegiatan: string;
  kendala: string;
  solusi: string;
  photos: EvidencePhoto[];
  modulAjarFiles: UploadedDocumentFile[];
  skbmFiles: UploadedDocumentFile[];
  checklist: ChecklistItem[];
  savedAt?: string;
}

interface IkiBulananViewProps {
  profileData?: {
    namaGuruMapel?: string;
    nipGuruMapel?: string;
    mataPelajaran?: string;
    mataPelajaran2?: string;
    namaKepalaSekolah?: string;
    nipKepalaSekolah?: string;
    jabatanKepalaSekolah?: string;
    pegawaiSignatureUrl?: string;
  };
  activeUserFullname?: string;
  classList?: string[];
  students?: IkiStudent[];
  attendanceSessions?: IkiAttendanceSession[];
  activeDb?: Firestore;
  activeAuth?: Auth;
  isAdmin?: boolean;
  officialSignatures?: OfficialSignaturesData;
  onOfficialSignaturesUpdated?: (updated: OfficialSignaturesData) => void;
  onPegawaiSignatureUpdated?: (sigUrl: string) => void;
  showToast?: (message: string, type: 'success' | 'info' | 'error') => void;
  onBack?: () => void;
}

const MONTHS_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember'
];

const SATUAN_OPTIONS: RhkRow['satuan'][] = ['JP', 'Siswa', 'Dokumen', 'Kegiatan', 'Persen'];

const JABATAN_OPTIONS: IkiProfileKop['jabatan'][] = [
  'Guru Mata Pelajaran',
  'Guru BK',
  'Tenaga Kependidikan',
  'Struktural'
];

const PROFILE_STORAGE_KEY = 'kaguci_iki_profile_kop_v1';
const DRAFT_STORAGE_KEY = 'kaguci_iki_monthly_draft_v1';

const getDraftDocId = (uid: string, tahun: string, bulan: string): string => {
  const monthIdx = Math.max(0, MONTHS_ID.indexOf(bulan));
  const monthNum = String(monthIdx + 1).padStart(2, '0');
  const cleanYear = /^\d{4}$/.test((tahun || '').trim())
    ? tahun.trim()
    : String(new Date().getFullYear());
  return `${uid}_${cleanYear}_${monthNum}`;
};

export interface SavedIkiFirebaseDraft extends IkiMonthlyDraft {
  id: string;
  userId?: string;
  updatedAt?: string;
}

const formatIndoTimestampLabel = (iso?: string): string => {
  if (!iso) return '-';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return dt.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return iso;
  }
};

const createDefaultChecklist = (): ChecklistItem[] => [
  { id: 'chk_skbm', label: 'SKBM (Surat Keputusan Pembagian Tugas Mengajar)', checked: true, driveUrl: '' },
  { id: 'chk_presensi', label: 'Rekap Daftar Hadir Siswa', checked: true, driveUrl: '' },
  { id: 'chk_nilai', label: 'Rekap Daftar Nilai Siswa & Analisis Evaluasi', checked: true, driveUrl: '' },
  { id: 'chk_modul', label: 'Modul Ajar / RPP Perangkat Pembelajaran', checked: true, driveUrl: '' },
  { id: 'chk_jurnal', label: 'Jurnal Mengajar / Agenda Harian', checked: true, driveUrl: '' },
  { id: 'chk_foto', label: 'Dokumentasi Foto Kegiatan Pembelajaran', checked: false, driveUrl: '' }
];

const createEmptyRhkRow = (): RhkRow => ({
  id: `rhk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  sourceKey: 'custom',
  rhk: '',
  iki: '',
  satuan: 'Kegiatan',
  target: 1,
  realisasi: 1,
  driveUrl: '',
  driveLabel: '',
  extraDriveLinks: []
});

const normalizeDriveUrl = (raw: string): string => {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
};

const isValidHttpUrl = (raw: string): boolean => {
  const normalized = normalizeDriveUrl(raw);
  if (!normalized) return false;
  try {
    const parsed = new URL(normalized);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const getRowDriveLinks = (row: RhkRow): DriveEvidenceLink[] => {
  const links: DriveEvidenceLink[] = [];
  if (row.driveUrl && row.driveUrl.trim() !== '') {
    links.push({
      id: `${row.id}_primary`,
      label: (row.driveLabel || '').trim() || 'Link Google Drive',
      url: normalizeDriveUrl(row.driveUrl)
    });
  }
  if (Array.isArray(row.extraDriveLinks)) {
    row.extraDriveLinks.forEach((item) => {
      if (item.url && item.url.trim() !== '') {
        links.push({
          id: item.id,
          label: (item.label || '').trim() || `Link Lampiran #${links.length + 1}`,
          url: normalizeDriveUrl(item.url)
        });
      }
    });
  }
  return links;
};

const getFormattedTodayIndonesian = () => {
  const now = new Date();
  const day = now.getDate();
  const month = MONTHS_ID[now.getMonth()];
  const year = now.getFullYear();
  return `${day} ${month} ${year}`;
};

const getTemplateByJabatan = (
  jabatan: IkiProfileKop['jabatan'],
  mapel: string,
  bulan: string,
  tahun: string
): {
  uraianKegiatan: string;
  kendala: string;
  solusi: string;
} => {
  const mapelLabel = mapel.trim() ? mapel.trim() : 'Mata Pelajaran Diampu';

  if (jabatan === 'Guru BK') {
    return {
      uraianKegiatan: `Pada bulan ${bulan} ${tahun}, pelaksanaan layanan Bimbingan dan Konseling berjalan dengan tertib sesuai program kerja serta SKBM yang berlaku. Kegiatan meliputi layanan bimbingan klasikal dan kelompok di kelas binaan, layanan konseling individual bagi peserta didik, pemantauan rekap daftar hadir siswa, penyusunan perangkat layanan, serta pelaporan hasil pendampingan siswa.`,
      kendala:
        'Sebagian peserta didik masih merasa ragu untuk datang berkonsultasi secara sukarela, serta adanya keterbatasan waktu tatap muka di luar jam pelajaran efektif.',
      solusi:
        'Melakukan pendekatan proaktif melalui observasi kelas bersama wali kelas, menyediakan jadwal konsultasi fleksibel, serta memaksimalkan komunikasi positif dengan orang tua/wali siswa.'
    };
  }

  if (jabatan === 'Tenaga Kependidikan') {
    return {
      uraianKegiatan: `Selama bulan ${bulan} ${tahun}, tugas ketatausahaan dan pelayanan administrasi sekolah telah dilaksanakan dengan baik, mencakup pengelolaan surat masuk/keluar, pengarsipan digital SKBM dan dokumen sekolah, pemutakhiran data administrasi siswa dan GTK, serta pelayanan dokumen akademik bagi seluruh warga sekolah.`,
      kendala:
        'Terdapat beberapa kelengkapan berkas administrasi yang memerlukan verifikasi ulang dari unit terkait serta lonjakan permintaan surat keterangan pada minggu tertentu.',
      solusi:
        'Menyusun skala prioritas penyelesaian berkas harian, memperkuat pengarsipan digital terstruktur, dan melakukan koordinasi berkala dengan bagian terkait agar kelengkapan dokumen lebih cepat terpenuhi.'
    };
  }

  if (jabatan === 'Struktural') {
    return {
      uraianKegiatan: `Pada bulan ${bulan} ${tahun}, pelaksanaan fungsi manajerial, koordinasi lintas bidang, pengendalian pelaksanaan SKBM, monitoring rekap presensi dan penilaian siswa, serta evaluasi program kerja satuan pendidikan berjalan sesuai rencana.`,
      kendala:
        'Penyesuaian jadwal agenda kedinasan yang padat sehingga beberapa kegiatan supervisi internal perlu dijadwalkan ulang.',
      solusi:
        'Menerapkan pendelegasian tugas yang terukur kepada koordinator pelaksana dan mengoptimalkan pelaporan progres secara daring agar monitoring tetap berjalan tepat waktu.'
    };
  }

  return {
    uraianKegiatan: `Pada bulan ${bulan} ${tahun}, kegiatan belajar mengajar mata pelajaran ${mapelLabel} telah dilaksanakan sesuai SKBM dan Modul Ajar / RPP Perangkat Pembelajaran yang telah disusun. Seluruh pertemuan tatap muka tercatat melalui aplikasi presensi siswa (Rekap Daftar Hadir Siswa) dan hasil asesmen/tugas terinput ke dalam Rekap Daftar Nilai Siswa disertai umpan balik perbaikan bagi peserta didik.`,
    kendala:
      'Masih ditemukan beberapa peserta didik yang mengalami keterlambatan pengumpulan tugas serta adanya variasi daya serap materi dan tingkat kehadiran pada pertemuan tertentu.',
    solusi:
      'Melaksanakan kegiatan remedial dan pendampingan belajar secara terstruktur bagi siswa yang belum mencapai KKTP/KKM, mengoptimalkan media pembelajaran pada Modul Ajar, serta berkoordinasi dengan wali kelas untuk memantau kehadiran siswa.'
  };
};

interface ComputedAppMetrics {
  monthPrefix: string;
  // Attendance
  monthlySessionsCount: number;
  overallSessionsCount: number;
  attendanceClassesCount: number;
  hadirEffective: number;
  sakit: number;
  izin: number;
  alpa: number;
  totalAttendanceRecords: number;
  attendanceRate: number;
  // Grades
  gradeScopeUsed: 'month' | 'all';
  assignmentsCount: number;
  monthlyAssignmentsCount: number;
  overallAssignmentsCount: number;
  gradedClassesCount: number;
  filledGradeEntries: number;
  expectedGradeEntries: number;
  gradeCompletenessPct: number;
  avgGradeScore: number;
}

export default function IkiBulananView({
  profileData,
  activeUserFullname,
  classList = [],
  students = [],
  attendanceSessions = [],
  activeDb,
  activeAuth,
  isAdmin = false,
  officialSignatures,
  onOfficialSignaturesUpdated,
  onPegawaiSignatureUpdated,
  showToast,
  onBack
}: IkiBulananViewProps) {
  const defaultMapel = [profileData?.mataPelajaran, profileData?.mataPelajaran2]
    .filter((v) => v && v.trim() !== '')
    .join(' / ');

  const currentUid = activeAuth?.currentUser?.uid || 'guest';
  const profileStorageKey = `kaguci_iki_profile_kop_${currentUid}`;
  const profileLockStorageKey = `kaguci_iki_profile_locked_${currentUid}`;

  const [profileKop, setProfileKop] = useState<IkiProfileKop>(() => {
    const cachedOfficial = officialSignatures || getCachedOfficialSignatures();
    const base: IkiProfileKop = {
      useCustomKop: false,
      cabangDinas: 'Wilayah VI',
      namaSekolah: 'SMA NEGERI 1 CILILIN',
      alamatSekolah: 'Jalan Radio Cililin Telp. (022) 6940049 Cililin, Kab. Bandung Barat 40562',
      kontakSekolah: 'Website: www.sman1cililin.sch.id | Email: sman1_cililin@yahoo.co.id',
      logoPemprov: '',
      logoSekolah: '/school_logo.png',
      namaPegawai: profileData?.namaGuruMapel || activeUserFullname || '',
      nipPegawai: profileData?.nipGuruMapel || '',
      pangkatGolongan: 'Penata / III.c',
      jabatan: 'Guru Mata Pelajaran',
      mapelTugasTambahan: defaultMapel || '',
      namaAtasan: profileData?.namaKepalaSekolah || '',
      nipAtasan: profileData?.nipKepalaSekolah || '',
      jabatanAtasan: profileData?.jabatanKepalaSekolah || 'Kepala Sekolah',
      kotaTtd: 'Cililin',
      tanggalTtd: getFormattedTodayIndonesian(),
      kepalaSignatureUrl: cachedOfficial.kepalaSignatureUrl || '',
      pegawaiSignatureUrl: profileData?.pegawaiSignatureUrl || '',
      schoolStampUrl: cachedOfficial.schoolStampUrl || ''
    };

    try {
      const saved =
        localStorage.getItem(profileStorageKey) || localStorage.getItem(PROFILE_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...base,
          ...parsed,
          useCustomKop: parsed.useCustomKop ?? false,
          namaPegawai: parsed.namaPegawai || base.namaPegawai,
          nipPegawai: parsed.nipPegawai || base.nipPegawai,
          mapelTugasTambahan: parsed.mapelTugasTambahan || base.mapelTugasTambahan,
          namaAtasan: parsed.namaAtasan || base.namaAtasan,
          nipAtasan: parsed.nipAtasan || base.nipAtasan,
          kepalaSignatureUrl: cachedOfficial.kepalaSignatureUrl || parsed.kepalaSignatureUrl || '',
          schoolStampUrl: cachedOfficial.schoolStampUrl || parsed.schoolStampUrl || '',
          pegawaiSignatureUrl: parsed.pegawaiSignatureUrl || profileData?.pegawaiSignatureUrl || ''
        };
      }
    } catch {
      // Ignore storage read failure
    }
    return base;
  });

  const [trimmedKepalaSigUrl, setTrimmedKepalaSigUrl] = useState<string>(
    profileKop.kepalaSignatureUrl || ''
  );
  const [trimmedPegawaiSigUrl, setTrimmedPegawaiSigUrl] = useState<string>(
    profileKop.pegawaiSignatureUrl || ''
  );
  const [transparentStampUrl, setTransparentStampUrl] = useState<string>(
    profileKop.schoolStampUrl || ''
  );

  useEffect(() => {
    let cancelled = false;
    const raw = profileKop.kepalaSignatureUrl || '';
    if (!raw) {
      setTrimmedKepalaSigUrl('');
      return;
    }
    trimSignatureWhitespace(raw).then((clean) => {
      if (!cancelled) setTrimmedKepalaSigUrl(clean);
    });
    return () => {
      cancelled = true;
    };
  }, [profileKop.kepalaSignatureUrl]);

  useEffect(() => {
    let cancelled = false;
    const raw = profileKop.pegawaiSignatureUrl || '';
    if (!raw) {
      setTrimmedPegawaiSigUrl('');
      return;
    }
    trimSignatureWhitespace(raw).then((clean) => {
      if (!cancelled) setTrimmedPegawaiSigUrl(clean);
    });
    return () => {
      cancelled = true;
    };
  }, [profileKop.pegawaiSignatureUrl]);

  useEffect(() => {
    let cancelled = false;
    const raw = profileKop.schoolStampUrl || '';
    if (!raw) {
      setTransparentStampUrl('');
      return;
    }
    ensureTransparentStampPng(raw).then((clean) => {
      if (!cancelled) setTransparentStampUrl(clean);
    });
    return () => {
      cancelled = true;
    };
  }, [profileKop.schoolStampUrl]);

  const [isProfileLocked, setIsProfileLocked] = useState<boolean>(() => {
    try {
      const locked = localStorage.getItem(profileLockStorageKey);
      if (locked !== null) return locked === 'true';
    } catch {
      // Ignore
    }
    return false;
  });
  const [isSavingProfile, setIsSavingProfile] = useState<boolean>(false);
  const [profileCloudStatus, setProfileCloudStatus] = useState<string>('');

  const [draft, setDraft] = useState<IkiMonthlyDraft>(() => {
    const now = new Date();
    const fallback: IkiMonthlyDraft = {
      bulan: MONTHS_ID[now.getMonth()],
      tahun: String(now.getFullYear()),
      gradeScope: 'auto',
      rhkRows: [],
      uraianKegiatan: '',
      kendala: '',
      solusi: '',
      photos: [],
      modulAjarFiles: [],
      skbmFiles: [],
      checklist: createDefaultChecklist()
    };

    try {
      const saved = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...fallback,
          ...parsed,
          gradeScope: parsed.gradeScope || 'auto',
          rhkRows: Array.isArray(parsed.rhkRows) ? parsed.rhkRows : [],
          photos: Array.isArray(parsed.photos) ? parsed.photos : [],
          modulAjarFiles: Array.isArray(parsed.modulAjarFiles) ? parsed.modulAjarFiles : [],
          skbmFiles: Array.isArray(parsed.skbmFiles) ? parsed.skbmFiles : [],
          checklist:
            Array.isArray(parsed.checklist) && parsed.checklist.length > 0
              ? parsed.checklist
              : fallback.checklist
        };
      }
    } catch {
      // Ignore storage read failure
    }
    return fallback;
  });

  // Load Student Assignments (Input Nilai Siswa) from LocalStorage + read-only Firestore snapshot
  const [assignments, setAssignments] = useState<IkiStudentAssignment[]>(() => {
    const uid = activeAuth?.currentUser?.uid || 'guest';
    try {
      const raw =
        localStorage.getItem(`kaguci_assignments_${uid}`) ||
        localStorage.getItem('kaguci_assignments_guest');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore
    }
    return [];
  });

  useEffect(() => {
    const uid = activeAuth?.currentUser?.uid || 'guest';
    try {
      const raw =
        localStorage.getItem(`kaguci_assignments_${uid}`) ||
        localStorage.getItem('kaguci_assignments_guest');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setAssignments(parsed);
      }
    } catch {
      // Ignore
    }

    if (!activeDb || !activeAuth?.currentUser || isFirestoreQuotaBlocked()) {
      return;
    }

    const q = query(collection(activeDb, 'gradeAssignments'), where('userId', '==', uid));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list: IkiStudentAssignment[] = [];
        snapshot.forEach((docSnap) => {
          list.push({ id: docSnap.id, ...docSnap.data() } as IkiStudentAssignment);
        });
        setAssignments(list);
        try {
          localStorage.setItem(`kaguci_assignments_${uid}`, JSON.stringify(list));
        } catch {
          // Ignore quota error on cache update
        }
      },
      (err) => {
        console.warn('IKI Bulanan read-only assignments listener warning:', err);
      }
    );

    return () => unsubscribe();
  }, [activeDb, activeAuth]);

  const [activeEditorTab, setActiveEditorTab] = useState<'profil' | 'laporan' | 'bukti'>('laporan');
  const [viewMode, setViewMode] = useState<'split' | 'editor' | 'preview'>('split');
  const [previewSubMode, setPreviewSubMode] = useState<'pdf' | 'html'>('pdf');
  const [previewPdfUrl, setPreviewPdfUrl] = useState<string | null>(null);
  const [previewFileName, setPreviewFileName] = useState<string>('Laporan_IKI_Bulanan.pdf');
  const [previewPageCount, setPreviewPageCount] = useState<number>(1);
  const [isGeneratingPdfPreview, setIsGeneratingPdfPreview] = useState<boolean>(false);
  const previewPdfBlobUrlRef = useRef<string | null>(null);

  const [savedFirebaseDrafts, setSavedFirebaseDrafts] = useState<SavedIkiFirebaseDraft[]>(() => {
    const uid = activeAuth?.currentUser?.uid || 'guest';
    try {
      const raw = localStorage.getItem(`kaguci_iki_drafts_list_${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore cache read failure
    }
    return [];
  });
  const [isLoadingFirebaseDrafts, setIsLoadingFirebaseDrafts] = useState<boolean>(false);
  const [isSavingDraft, setIsSavingDraft] = useState<boolean>(false);
  const [showSavedDraftsModal, setShowSavedDraftsModal] = useState<boolean>(false);
  const [deletingDraftId, setDeletingDraftId] = useState<string | null>(null);

  const [newChecklistLabel, setNewChecklistLabel] = useState('');
  const [showResetConfirmModal, setShowResetConfirmModal] = useState(false);
  const [lastSavedNotice, setLastSavedNotice] = useState<string>('');
  const [storageWarning, setStorageWarning] = useState<string>('');

  const [openQuickPick, setOpenQuickPick] = useState<{
    uraian: boolean;
    kendala: boolean;
    solusi: boolean;
  }>({
    uraian: true,
    kendala: false,
    solusi: false
  });
  const [quickPickSearch, setQuickPickSearch] = useState<{
    uraian: string;
    kendala: string;
    solusi: string;
  }>({
    uraian: '',
    kendala: '',
    solusi: ''
  });

  const pemprovLogoInputRef = useRef<HTMLInputElement>(null);
  const sekolahLogoInputRef = useRef<HTMLInputElement>(null);
  const kepalaSigInputRef = useRef<HTMLInputElement>(null);
  const pegawaiSigInputRef = useRef<HTMLInputElement>(null);
  const schoolStampInputRef = useRef<HTMLInputElement>(null);

  const handleUploadSignatureOrStamp = async (
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'kepalaSignatureUrl' | 'pegawaiSignatureUrl' | 'schoolStampUrl'
  ) => {
    if ((field === 'kepalaSignatureUrl' || field === 'schoolStampUrl') && !isAdmin) {
      e.target.value = '';
      showToast?.('Tanda Tangan Kepala Sekolah dan Stempel hanya dapat diisi oleh Admin.', 'error');
      return;
    }
    if ((field === 'kepalaSignatureUrl' || field === 'schoolStampUrl') && isProfileLocked) {
      e.target.value = '';
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const processed =
        field === 'schoolStampUrl'
          ? await processStampImageFile(file, 400)
          : await processSignatureImageFile(file, 500);
      setProfileKop((prev) => ({ ...prev, [field]: processed }));
      if (field === 'pegawaiSignatureUrl') {
        const uid = activeAuth?.currentUser?.uid;
        onPegawaiSignatureUpdated?.(processed);
        await savePegawaiSignatureToFirestore(activeDb, uid, processed);
        if (activeDb && uid && !isFirestoreQuotaBlocked()) {
          setDoc(
            doc(activeDb, 'iki_profiles', uid),
            {
              pegawaiSignatureUrl: processed,
              updatedAt: new Date().toISOString()
            },
            { merge: true }
          ).catch(() => {});
        }
        showToast?.('TTD Guru Mapel / Wali Kelas berhasil diunggah dan disimpan.', 'success');
      } else {
        showToast?.(
          'Berkas tanda tangan / stempel (latar transparan) berhasil diperbarui. Klik Simpan.',
          'success'
        );
      }
    } catch (err) {
      showToast?.((err as Error).message || 'Gagal mengunggah file tanda tangan/stempel.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  // Compute real live metrics from Presensi & Input Nilai Siswa
  const appMetrics: ComputedAppMetrics = useMemo(() => {
    const monthIndex = Math.max(0, MONTHS_ID.indexOf(draft.bulan));
    const monthNumStr = String(monthIndex + 1).padStart(2, '0');
    const monthPrefix = `${draft.tahun}-${monthNumStr}`;

    // 1. Rekap Daftar Hadir Siswa
    const monthlySessions = attendanceSessions.filter((s) =>
      (s.date || '').startsWith(monthPrefix)
    );
    let hadirEffective = 0;
    let sakit = 0;
    let izin = 0;
    let alpa = 0;
    const attendanceClassSet = new Set<string>();

    monthlySessions.forEach((session) => {
      if (session.className) attendanceClassSet.add(session.className);
      Object.values(session.records || {}).forEach((status) => {
        if (status === 'Hadir' || status === 'Dispen') hadirEffective += 1;
        else if (status === 'Sakit') sakit += 1;
        else if (status === 'Izin') izin += 1;
        else if (status === 'Alpa') alpa += 1;
      });
    });

    const totalAttendanceRecords = hadirEffective + sakit + izin + alpa;
    const attendanceRate =
      totalAttendanceRecords > 0
        ? Math.round((hadirEffective / totalAttendanceRecords) * 1000) / 10
        : 0;

    // 2. Rekap Daftar Nilai Siswa
    const monthlyAssignments = assignments.filter((a) =>
      (a.date || '').startsWith(monthPrefix)
    );
    const gradeScopeUsed: 'month' | 'all' =
      draft.gradeScope === 'month'
        ? 'month'
        : draft.gradeScope === 'all'
        ? 'all'
        : monthlyAssignments.length > 0
        ? 'month'
        : 'all';

    const targetAssignments = gradeScopeUsed === 'month' ? monthlyAssignments : assignments;
    const gradedClassSet = new Set<string>();
    let filledGradeEntries = 0;
    let expectedGradeEntries = 0;
    let totalScoreSum = 0;
    let numericScoreCount = 0;

    targetAssignments.forEach((assign) => {
      if (assign.className) gradedClassSet.add(assign.className);
      const classStudents = students.filter((st) => st.class === assign.className);
      const scoreObj = assign.scores || {};
      const recordedKeys = Object.keys(scoreObj);
      const expectedForThis = classStudents.length > 0 ? classStudents.length : recordedKeys.length;
      expectedGradeEntries += expectedForThis;

      Object.values(scoreObj).forEach((val) => {
        if (val !== '' && val !== null && val !== undefined) {
          filledGradeEntries += 1;
          const num = Number(val);
          if (!Number.isNaN(num)) {
            totalScoreSum += num;
            numericScoreCount += 1;
          }
        }
      });
    });

    const gradeCompletenessPct =
      expectedGradeEntries > 0
        ? Math.min(100, Math.round((filledGradeEntries / expectedGradeEntries) * 1000) / 10)
        : filledGradeEntries > 0
        ? 100
        : 0;

    const avgGradeScore =
      numericScoreCount > 0 ? Math.round((totalScoreSum / numericScoreCount) * 10) / 10 : 0;

    return {
      monthPrefix,
      monthlySessionsCount: monthlySessions.length,
      overallSessionsCount: attendanceSessions.length,
      attendanceClassesCount: attendanceClassSet.size,
      hadirEffective,
      sakit,
      izin,
      alpa,
      totalAttendanceRecords,
      attendanceRate,
      gradeScopeUsed,
      assignmentsCount: targetAssignments.length,
      monthlyAssignmentsCount: monthlyAssignments.length,
      overallAssignmentsCount: assignments.length,
      gradedClassesCount: gradedClassSet.size,
      filledGradeEntries,
      expectedGradeEntries,
      gradeCompletenessPct,
      avgGradeScore
    };
  }, [attendanceSessions, assignments, students, draft.bulan, draft.tahun, draft.gradeScope]);

  // Helper to construct the 4 required standard RHK rows synced with live app data
  const buildCanonicalRhkRows = (existingRows: RhkRow[] = draft.rhkRows): RhkRow[] => {
    const mapelLabel = profileKop.mapelTugasTambahan.trim() || 'Mata Pelajaran Diampu';
    const existingMap = new Map(existingRows.map((r) => [r.id, r]));

    const preserveDrive = (id: string) => {
      const prev = existingMap.get(id);
      return {
        driveUrl: prev?.driveUrl || '',
        driveLabel: prev?.driveLabel || '',
        extraDriveLinks: Array.isArray(prev?.extraDriveLinks) ? prev.extraDriveLinks : []
      };
    };

    const skbmPrev = existingMap.get('rhk_auto_skbm');
    const skbmLinksCount = skbmPrev ? getRowDriveLinks(skbmPrev).length : 0;
    const skbmSummary =
      skbmLinksCount > 0
        ? `Bukti SKBM terlampir (${skbmLinksCount} link Google Drive)`
        : 'Tempelkan link Google Drive SKBM pada bukti lampiran indikator';

    const modulPrev = existingMap.get('rhk_auto_modul');
    const modulLinksCount = modulPrev ? getRowDriveLinks(modulPrev).length : 0;

    return [
      {
        id: 'rhk_auto_skbm',
        sourceKey: 'skbm',
        rhk: `Terlaksananya kegiatan belajar mengajar (KBM) ${mapelLabel} sesuai SKBM`,
        iki: `Keterlaksanaan pembelajaran sesuai pembagian tugas mengajar (${skbmSummary})`,
        satuan: 'JP',
        target: skbmPrev?.target ?? 96,
        realisasi: skbmPrev?.realisasi ?? 96,
        ...preserveDrive('rhk_auto_skbm')
      },
      {
        id: 'rhk_auto_modul',
        sourceKey: 'modul',
        rhk: `Tersusunnya Modul Ajar / RPP Perangkat Pembelajaran ${mapelLabel}`,
        iki:
          modulLinksCount > 0
            ? `Tersedianya dokumen Modul Ajar / RPP Perangkat Pembelajaran (${modulLinksCount} link Google Drive terlampir)`
            : `Tersedianya dokumen Modul Ajar / RPP Perangkat Pembelajaran ${mapelLabel} (bukti link Google Drive)`,
        satuan: 'Dokumen',
        target: modulPrev?.target ?? Math.max(1, modulLinksCount),
        realisasi: modulPrev?.realisasi ?? Math.max(1, modulLinksCount),
        ...preserveDrive('rhk_auto_modul')
      },
      {
        id: 'rhk_auto_presensi',
        sourceKey: 'presensi',
        rhk: `Rekap Daftar Hadir Siswa — Pemantauan dan rekapitulasi presensi siswa bulan ${draft.bulan} ${draft.tahun}`,
        iki:
          appMetrics.totalAttendanceRecords > 0
            ? `Persentase kehadiran siswa dari Presensi Aplikasi (${appMetrics.hadirEffective}/${appMetrics.totalAttendanceRecords} hadir pada ${appMetrics.monthlySessionsCount} pertemuan di ${appMetrics.attendanceClassesCount} kelas; S:${appMetrics.sakit}, I:${appMetrics.izin}, A:${appMetrics.alpa})`
            : `Persentase kehadiran siswa dari Presensi Aplikasi (0 pertemuan tercatat pada bulan ${draft.bulan} ${draft.tahun})`,
        satuan: 'Persen',
        target: 100,
        realisasi: appMetrics.attendanceRate,
        ...preserveDrive('rhk_auto_presensi')
      },
      {
        id: 'rhk_auto_nilai',
        sourceKey: 'nilai',
        rhk: `Rekap Daftar Nilai Siswa — Pelaksanaan asesmen dan rekapitulasi nilai siswa (${
          appMetrics.gradeScopeUsed === 'month'
            ? `Bulan ${draft.bulan} ${draft.tahun}`
            : 'Data Input Nilai Siswa Aktif'
        })`,
        iki:
          appMetrics.assignmentsCount > 0
            ? `Persentase kelengkapan input nilai siswa (${appMetrics.filledGradeEntries}/${appMetrics.expectedGradeEntries} nilai tercatat pada ${appMetrics.assignmentsCount} penilaian di ${appMetrics.gradedClassesCount} kelas, rata-rata nilai: ${appMetrics.avgGradeScore})`
            : `Persentase kelengkapan input nilai siswa (Belum ada penilaian pada ${
                appMetrics.gradeScopeUsed === 'month'
                  ? `bulan ${draft.bulan} ${draft.tahun}`
                  : 'aplikasi'
              })`,
        satuan: 'Persen',
        target: 100,
        realisasi: appMetrics.gradeCompletenessPct,
        ...preserveDrive('rhk_auto_nilai')
      }
    ];
  };

  // Keep canonical auto-synced rows (SKBM, Modul Ajar, Presensi, Nilai) continuously updated in MATRIKS RHK & IKI
  useEffect(() => {
    setDraft((prev) => {
      const canonical = buildCanonicalRhkRows(prev.rhkRows);
      const canonicalById = new Map(canonical.map((r) => [r.id, r]));

      // Remove legacy placeholder rows if upgrading from initial draft
      const cleanedExisting = prev.rhkRows.filter(
        (r) => r.id !== 'rhk_init_1' && r.id !== 'rhk_init_2'
      );

      if (cleanedExisting.length === 0) {
        return {
          ...prev,
          rhkRows: canonical
        };
      }

      let changed = cleanedExisting.length !== prev.rhkRows.length;
      const existingMap = new Map(cleanedExisting.map((r) => [r.id, r]));
      const nextRows: RhkRow[] = [];

      const hasAnyAutoRow = cleanedExisting.some((r) =>
        ['rhk_auto_skbm', 'rhk_auto_modul', 'rhk_auto_presensi', 'rhk_auto_nilai'].includes(r.id)
      );

      if (!hasAnyAutoRow) {
        changed = true;
        nextRows.push(...canonical, ...cleanedExisting);
      } else {
        for (const row of cleanedExisting) {
          const fresh = canonicalById.get(row.id);
          if (fresh) {
            if (row.id === 'rhk_auto_presensi' || row.id === 'rhk_auto_nilai') {
              const updatedRow: RhkRow = {
                ...row,
                sourceKey: fresh.sourceKey,
                rhk: fresh.rhk,
                iki: fresh.iki,
                realisasi: fresh.realisasi
              };
              if (
                updatedRow.rhk !== row.rhk ||
                updatedRow.iki !== row.iki ||
                updatedRow.realisasi !== row.realisasi
              ) {
                changed = true;
              }
              nextRows.push(updatedRow);
            } else if (row.id === 'rhk_auto_modul' || row.id === 'rhk_auto_skbm') {
              const updatedRow: RhkRow = {
                ...row,
                sourceKey: fresh.sourceKey,
                iki: fresh.iki
              };
              if (updatedRow.iki !== row.iki) {
                changed = true;
              }
              nextRows.push(updatedRow);
            } else {
              nextRows.push(row);
            }
          } else {
            nextRows.push(row);
          }
        }
      }

      // Auto-check checklist statuses if indicator has Drive link or live app data
      const skbmRow = nextRows.find((r) => r.id === 'rhk_auto_skbm');
      const modulRow = nextRows.find((r) => r.id === 'rhk_auto_modul');
      const presensiRow = nextRows.find((r) => r.id === 'rhk_auto_presensi');
      const nilaiRow = nextRows.find((r) => r.id === 'rhk_auto_nilai');

      const updatedChecklist = prev.checklist.map((chk) => {
        const lower = chk.label.toLowerCase();
        if (chk.driveUrl && chk.driveUrl.trim() !== '' && !chk.checked) {
          changed = true;
          return { ...chk, checked: true };
        }
        if (lower.includes('skbm') && skbmRow && getRowDriveLinks(skbmRow).length > 0 && !chk.checked) {
          changed = true;
          return { ...chk, checked: true };
        }
        if (
          lower.includes('modul ajar') &&
          modulRow &&
          getRowDriveLinks(modulRow).length > 0 &&
          !chk.checked
        ) {
          changed = true;
          return { ...chk, checked: true };
        }
        if (
          lower.includes('daftar hadir') &&
          (appMetrics.monthlySessionsCount > 0 || (presensiRow && getRowDriveLinks(presensiRow).length > 0)) &&
          !chk.checked
        ) {
          changed = true;
          return { ...chk, checked: true };
        }
        if (
          lower.includes('daftar nilai') &&
          (appMetrics.assignmentsCount > 0 || (nilaiRow && getRowDriveLinks(nilaiRow).length > 0)) &&
          !chk.checked
        ) {
          changed = true;
          return { ...chk, checked: true };
        }
        return chk;
      });

      if (!changed) return prev;
      return {
        ...prev,
        rhkRows: existingMap.size === 0 && !hasAnyAutoRow ? canonical : nextRows,
        checklist: updatedChecklist
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    appMetrics,
    profileKop.mapelTugasTambahan,
    draft.bulan,
    draft.tahun
  ]);

  // Sync official signatures & pegawai signature from parent props
  useEffect(() => {
    if (officialSignatures) {
      setProfileKop((prev) => ({
        ...prev,
        kepalaSignatureUrl: officialSignatures.kepalaSignatureUrl || (isAdmin ? prev.kepalaSignatureUrl : ''),
        schoolStampUrl: officialSignatures.schoolStampUrl || (isAdmin ? prev.schoolStampUrl : '')
      }));
    }
  }, [officialSignatures, isAdmin]);

  useEffect(() => {
    if (profileData?.pegawaiSignatureUrl && !profileKop.pegawaiSignatureUrl) {
      setProfileKop((prev) => ({ ...prev, pegawaiSignatureUrl: profileData.pegawaiSignatureUrl || '' }));
    }
  }, [profileData?.pegawaiSignatureUrl, profileKop.pegawaiSignatureUrl]);

  // Load Profil & Kop Instansi once from Firebase Firestore (permanent cross-device storage)
  useEffect(() => {
    const uid = activeAuth?.currentUser?.uid;
    if (!activeDb || !uid || isFirestoreQuotaBlocked()) return;

    let cancelled = false;
    const loadProfileFromFirestore = async () => {
      const docPath = `iki_profiles/${uid}`;
      try {
        const [snap, official] = await Promise.all([
          getDoc(doc(activeDb, 'iki_profiles', uid)),
          loadOfficialSignaturesFromFirestore(activeDb)
        ]);
        if (cancelled) return;
        if (official) {
          onOfficialSignaturesUpdated?.(official);
        }
        if (snap.exists()) {
          const data = snap.data();
          const effKepala =
            official?.kepalaSignatureUrl || (isAdmin ? String(data.kepalaSignatureUrl || '') : '');
          const effStamp =
            official?.schoolStampUrl || (isAdmin ? String(data.schoolStampUrl || '') : '');
          const hydrated: IkiProfileKop = {
            useCustomKop: Boolean(data.useCustomKop ?? false),
            cabangDinas: String(data.cabangDinas || 'Wilayah VI'),
            namaSekolah: String(data.namaSekolah || 'SMA NEGERI 1 CILILIN'),
            alamatSekolah: String(data.alamatSekolah || ''),
            kontakSekolah: String(data.kontakSekolah || ''),
            logoPemprov: String(data.logoPemprov || ''),
            logoSekolah: String(data.logoSekolah ?? '/school_logo.png'),
            namaPegawai: String(data.namaPegawai || ''),
            nipPegawai: String(data.nipPegawai || ''),
            pangkatGolongan: String(data.pangkatGolongan || 'Penata / III.c'),
            jabatan: JABATAN_OPTIONS.includes(data.jabatan) ? data.jabatan : 'Guru Mata Pelajaran',
            mapelTugasTambahan: String(data.mapelTugasTambahan || ''),
            namaAtasan: String(data.namaAtasan || ''),
            nipAtasan: String(data.nipAtasan || ''),
            jabatanAtasan: String(data.jabatanAtasan || 'Kepala Sekolah'),
            kotaTtd: String(data.kotaTtd || 'Cililin'),
            tanggalTtd: String(data.tanggalTtd || getFormattedTodayIndonesian()),
            kepalaSignatureUrl: effKepala,
            pegawaiSignatureUrl: String(data.pegawaiSignatureUrl || profileData?.pegawaiSignatureUrl || ''),
            schoolStampUrl: effStamp
          };
          setProfileKop(hydrated);
          if (hydrated.pegawaiSignatureUrl) {
            cachePegawaiSignature(uid, hydrated.pegawaiSignatureUrl);
            onPegawaiSignatureUpdated?.(hydrated.pegawaiSignatureUrl);
          }
          const lockedVal = data.isLocked !== undefined ? Boolean(data.isLocked) : true;
          setIsProfileLocked(lockedVal);
          setProfileCloudStatus('Tersinkronisasi dengan Firebase');
          try {
            localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(hydrated));
            localStorage.setItem(`kaguci_iki_profile_kop_${uid}`, JSON.stringify(hydrated));
            localStorage.setItem(`kaguci_iki_profile_locked_${uid}`, String(lockedVal));
          } catch {
            // Ignore local cache quota issues
          }
        } else if (official) {
          setProfileKop((prev) => ({
            ...prev,
            kepalaSignatureUrl: official.kepalaSignatureUrl || prev.kepalaSignatureUrl || '',
            schoolStampUrl: official.schoolStampUrl || prev.schoolStampUrl || ''
          }));
        }
      } catch (err) {
        if (isQuotaError(err)) {
          markFirestoreQuotaBlocked(true);
        } else {
          try {
            handleFirestoreError(err, OperationType.GET, docPath);
          } catch (handledErr) {
            console.warn('Gagal memuat Profil & Kop IKI dari Firebase:', handledErr);
          }
        }
      }
    };

    loadProfileFromFirestore();
    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDb, activeAuth, isAdmin]);

  // Persist Profil & Kop Instansi to LocalStorage cache
  useEffect(() => {
    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profileKop));
      localStorage.setItem(profileStorageKey, JSON.stringify(profileKop));
    } catch (e) {
      console.warn('Gagal menyimpan profil IKI ke LocalStorage:', e);
    }
  }, [profileKop, profileStorageKey]);

  // Handler: Simpan Profil & Kop permanently to Firebase & lock fields
  const handleSaveProfileKop = async () => {
    const uid = activeAuth?.currentUser?.uid;
    setIsSavingProfile(true);
    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profileKop));
      localStorage.setItem(profileStorageKey, JSON.stringify(profileKop));
      localStorage.setItem(profileLockStorageKey, 'true');
      if (uid) {
        cachePegawaiSignature(uid, profileKop.pegawaiSignatureUrl || '');
      }
    } catch {
      // Ignore localStorage limits
    }

    onPegawaiSignatureUpdated?.(profileKop.pegawaiSignatureUrl || '');

    if (!activeDb || !uid) {
      setIsProfileLocked(true);
      setIsSavingProfile(false);
      setProfileCloudStatus('Tersimpan di perangkat');
      showToast?.('Profil & Kop berhasil disimpan dan dikunci di perangkat ini.', 'success');
      return;
    }

    if (isFirestoreQuotaBlocked()) {
      setIsProfileLocked(true);
      setIsSavingProfile(false);
      setProfileCloudStatus('Tersimpan lokal (kuota cloud penuh)');
      notifyQuotaExceeded({ path: `iki_profiles/${uid}` });
      showToast?.(QUOTA_EXCEEDED_SAVE_MESSAGE, 'info');
      return;
    }

    const payload = {
      useCustomKop: Boolean(profileKop.useCustomKop),
      cabangDinas: String(profileKop.cabangDinas || ''),
      namaSekolah: String(profileKop.namaSekolah || ''),
      alamatSekolah: String(profileKop.alamatSekolah || ''),
      kontakSekolah: String(profileKop.kontakSekolah || ''),
      logoPemprov: String(profileKop.logoPemprov || ''),
      logoSekolah: String(profileKop.logoSekolah || ''),
      namaPegawai: String(profileKop.namaPegawai || ''),
      nipPegawai: String(profileKop.nipPegawai || ''),
      pangkatGolongan: String(profileKop.pangkatGolongan || ''),
      jabatan: JABATAN_OPTIONS.includes(profileKop.jabatan)
        ? profileKop.jabatan
        : 'Guru Mata Pelajaran',
      mapelTugasTambahan: String(profileKop.mapelTugasTambahan || ''),
      namaAtasan: String(profileKop.namaAtasan || ''),
      nipAtasan: String(profileKop.nipAtasan || ''),
      jabatanAtasan: String(profileKop.jabatanAtasan || ''),
      kotaTtd: String(profileKop.kotaTtd || ''),
      tanggalTtd: String(profileKop.tanggalTtd || ''),
      kepalaSignatureUrl: isAdmin ? String(profileKop.kepalaSignatureUrl || '') : '',
      pegawaiSignatureUrl: String(profileKop.pegawaiSignatureUrl || ''),
      schoolStampUrl: isAdmin ? String(profileKop.schoolStampUrl || '') : '',
      isLocked: true,
      userId: uid,
      updatedAt: new Date().toISOString()
    };

    try {
      const saveTasks: Promise<unknown>[] = [
        setDoc(doc(activeDb, 'iki_profiles', uid), payload),
        setDoc(
          doc(activeDb, 'users', uid),
          { pegawaiSignatureUrl: payload.pegawaiSignatureUrl },
          { merge: true }
        ).catch(() => {})
      ];

      if (isAdmin) {
        const officialPayload: OfficialSignaturesData = {
          kepalaSignatureUrl: String(profileKop.kepalaSignatureUrl || ''),
          schoolStampUrl: String(profileKop.schoolStampUrl || ''),
          updatedBy: uid,
          updatedAt: new Date().toISOString()
        };
        onOfficialSignaturesUpdated?.(officialPayload);
        saveTasks.push(saveOfficialSignaturesToFirestore(activeDb, uid, officialPayload));
      }

      const result = await Promise.race([
        Promise.all(saveTasks).then(() => 'ok' as const),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 6000))
      ]);

      setIsProfileLocked(true);
      if (result === 'timeout') {
        notifyQuotaExceeded({ path: `iki_profiles/${uid}`, reason: 'timeout' });
        setProfileCloudStatus('Tersimpan lokal (koneksi cloud lambat)');
        showToast?.(QUOTA_EXCEEDED_SAVE_MESSAGE, 'info');
      } else {
        setProfileCloudStatus('Tersimpan permanen di Firebase');
        showToast?.(
          'Profil, Kop & Tanda Tangan berhasil disimpan secara permanen di Firebase dan dikunci!',
          'success'
        );
      }
    } catch (err) {
      if (isQuotaError(err)) {
        setIsProfileLocked(true);
        notifyQuotaExceeded({ path: `iki_profiles/${uid}` });
        setProfileCloudStatus('Tersimpan lokal (kuota cloud habis)');
        showToast?.(QUOTA_EXCEEDED_SAVE_MESSAGE, 'info');
      } else {
        showToast?.(
          'Gagal menyimpan Profil & Kop ke Firebase. Periksa koneksi atau izin akun.',
          'error'
        );
        handleFirestoreError(err, OperationType.WRITE, `iki_profiles/${uid}`);
      }
    } finally {
      setIsSavingProfile(false);
    }
  };

  // Handler: Enable editing of Profil & Kop
  const handleEditProfileKop = () => {
    setIsProfileLocked(false);
    try {
      localStorage.setItem(profileLockStorageKey, 'false');
    } catch {
      // Ignore
    }
    showToast?.('Mode Edit aktif. Silakan ubah data Profil & Kop lalu klik Simpan.', 'info');
  };

  // Auto-persist monthly draft to LocalStorage cache
  useEffect(() => {
    const uid = activeAuth?.currentUser?.uid || 'guest';
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
      localStorage.setItem(`kaguci_iki_draft_active_${uid}`, JSON.stringify(draft));
      setStorageWarning('');
    } catch (e) {
      console.warn('Gagal menyimpan draft IKI ke LocalStorage:', e);
      setStorageWarning(
        'Kapasitas penyimpanan browser hampir penuh. Kurangi ukuran/jumlah file lampiran atau foto agar perubahan tetap tersimpan.'
      );
    }
  }, [draft, activeAuth]);

  // Load permanently saved drafts from Firebase Firestore
  const fetchSavedDraftsFromFirebase = async (autoHydrateIfFresh = false) => {
    const uid = activeAuth?.currentUser?.uid;
    if (!activeDb || !uid || isFirestoreQuotaBlocked()) return;

    setIsLoadingFirebaseDrafts(true);
    try {
      const q = query(collection(activeDb, 'iki_drafts'), where('userId', '==', uid), limit(50));
      const snap = await getDocs(q);
      const list: SavedIkiFirebaseDraft[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() as Omit<SavedIkiFirebaseDraft, 'id'>;
        list.push({
          id: docSnap.id,
          userId: data.userId,
          bulan: data.bulan || MONTHS_ID[new Date().getMonth()],
          tahun: data.tahun || String(new Date().getFullYear()),
          gradeScope: data.gradeScope || 'auto',
          rhkRows: Array.isArray(data.rhkRows) ? data.rhkRows : [],
          uraianKegiatan: String(data.uraianKegiatan || ''),
          kendala: String(data.kendala || ''),
          solusi: String(data.solusi || ''),
          photos: Array.isArray(data.photos) ? data.photos : [],
          modulAjarFiles: Array.isArray(data.modulAjarFiles) ? data.modulAjarFiles : [],
          skbmFiles: Array.isArray(data.skbmFiles) ? data.skbmFiles : [],
          checklist:
            Array.isArray(data.checklist) && data.checklist.length > 0
              ? data.checklist
              : createDefaultChecklist(),
          savedAt: data.savedAt || '',
          updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : ''
        });
      });

      list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      setSavedFirebaseDrafts(list);
      try {
        localStorage.setItem(`kaguci_iki_drafts_list_${uid}`, JSON.stringify(list));
      } catch {
        // Ignore localStorage quota error
      }

      if (autoHydrateIfFresh && list.length > 0) {
        setDraft((prev) => {
          const hasLocalManualEdits =
            Boolean(prev.savedAt) ||
            prev.uraianKegiatan.trim() !== '' ||
            prev.kendala.trim() !== '' ||
            prev.solusi.trim() !== '' ||
            prev.rhkRows.some((r) => Boolean(r.driveUrl?.trim()));
          if (hasLocalManualEdits) return prev;

          const currentPeriodId = getDraftDocId(uid, prev.tahun, prev.bulan);
          const matched = list.find((d) => d.id === currentPeriodId) || list[0];
          if (!matched) return prev;

          setLastSavedNotice(
            `Draft ${matched.bulan} ${matched.tahun} dimuat dari Firebase (${matched.savedAt || formatIndoTimestampLabel(matched.updatedAt)})`
          );
          return {
            bulan: matched.bulan,
            tahun: matched.tahun,
            gradeScope: matched.gradeScope,
            rhkRows: matched.rhkRows,
            uraianKegiatan: matched.uraianKegiatan,
            kendala: matched.kendala,
            solusi: matched.solusi,
            photos: matched.photos,
            modulAjarFiles: matched.modulAjarFiles,
            skbmFiles: matched.skbmFiles,
            checklist: matched.checklist,
            savedAt: matched.savedAt
          };
        });
      }
    } catch (err) {
      if (isQuotaError(err)) {
        markFirestoreQuotaBlocked(true);
      } else {
        console.warn('Gagal memuat daftar draft IKI dari Firebase:', err);
      }
    } finally {
      setIsLoadingFirebaseDrafts(false);
    }
  };

  useEffect(() => {
    fetchSavedDraftsFromFirebase(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDb, activeAuth?.currentUser?.uid]);

  // Manual sync button: restore & update all 4 canonical rows while preserving Drive links & custom rows
  const handleSyncAppDataToMatrix = () => {
    setDraft((prev) => {
      const canonical = buildCanonicalRhkRows(prev.rhkRows);
      const customRows = prev.rhkRows.filter(
        (r) =>
          !['rhk_auto_skbm', 'rhk_auto_modul', 'rhk_auto_presensi', 'rhk_auto_nilai'].includes(r.id)
      );
      return {
        ...prev,
        rhkRows: [...canonical, ...customRows]
      };
    });
    showToast?.(
      `Data Presensi (${appMetrics.monthlySessionsCount} sesi) & Nilai (${appMetrics.assignmentsCount} penilaian) berhasil disinkronkan ke Matriks RHK & IKI!`,
      'success'
    );
  };

  // Calculate percentage per row & overall average
  const getRowPercentage = (row: RhkRow): number => {
    const t = Number(row.target || 0);
    const r = Number(row.realisasi || 0);
    if (t <= 0) return 0;
    const pct = (r / t) * 100;
    return Math.round(pct * 10) / 10;
  };

  const averageCapaian = useMemo(() => {
    if (draft.rhkRows.length === 0) return 0;
    const total = draft.rhkRows.reduce((sum, row) => sum + getRowPercentage(row), 0);
    return Math.round((total / draft.rhkRows.length) * 10) / 10;
  }, [draft.rhkRows]);

  const yearOptions = useMemo(() => {
    const current = new Date().getFullYear();
    const list: string[] = [];
    for (let y = current - 2; y <= current + 3; y++) {
      list.push(String(y));
    }
    return list;
  }, []);

  // Handlers: Logo uploads (for custom Kop mode)
  const handleUploadLogo = async (
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'logoPemprov' | 'logoSekolah'
  ) => {
    if (isProfileLocked) {
      e.target.value = '';
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 360, 0.85);
      setProfileKop((prev) => ({ ...prev, [field]: compressed }));
      showToast?.('Logo berhasil diperbarui. Jangan lupa klik Simpan agar tersimpan permanen.', 'success');
    } catch (err) {
      showToast?.((err as Error).message || 'Gagal mengunggah logo.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  // Handlers: RHK Rows
  const handleAddRhkRow = () => {
    setDraft((prev) => ({
      ...prev,
      rhkRows: [...prev.rhkRows, createEmptyRhkRow()]
    }));
  };

  const handleRemoveRhkRow = (rowId: string) => {
    setDraft((prev) => {
      if (prev.rhkRows.length <= 1) {
        showToast?.('Minimal harus ada 1 baris RHK / IKI.', 'info');
        return prev;
      }
      return {
        ...prev,
        rhkRows: prev.rhkRows.filter((r) => r.id !== rowId)
      };
    });
  };

  const handleUpdateRhkRow = <K extends keyof RhkRow>(rowId: string, field: K, value: RhkRow[K]) => {
    setDraft((prev) => ({
      ...prev,
      rhkRows: prev.rhkRows.map((row) => (row.id === rowId ? { ...row, [field]: value } : row))
    }));
  };

  // Handler: Isi Template Otomatis (Preserves live Presensi/Nilai & Drive links + fills narrative)
  const handleFillAutoTemplate = () => {
    const tpl = getTemplateByJabatan(
      profileKop.jabatan,
      profileKop.mapelTugasTambahan,
      draft.bulan,
      draft.tahun
    );
    setDraft((prev) => {
      const canonical = buildCanonicalRhkRows(prev.rhkRows);
      const customRows = prev.rhkRows.filter(
        (r) =>
          !['rhk_auto_skbm', 'rhk_auto_modul', 'rhk_auto_presensi', 'rhk_auto_nilai'].includes(r.id)
      );
      return {
        ...prev,
        rhkRows: [...canonical, ...customRows],
        uraianKegiatan: tpl.uraianKegiatan,
        kendala: tpl.kendala,
        solusi: tpl.solusi
      };
    });
    showToast?.(
      `Template narasi & matriks RHK (${profileKop.jabatan}) berhasil diisi dengan data Presensi & Nilai aplikasi!`,
      'success'
    );
  };

  // Handlers: Google Drive Evidence Links per Indicator
  const handleAddExtraDriveLink = (rowId: string) => {
    setDraft((prev) => ({
      ...prev,
      rhkRows: prev.rhkRows.map((row) => {
        if (row.id !== rowId) return row;
        const currentExtra = Array.isArray(row.extraDriveLinks) ? row.extraDriveLinks : [];
        return {
          ...row,
          extraDriveLinks: [
            ...currentExtra,
            {
              id: `drv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              label: '',
              url: ''
            }
          ]
        };
      })
    }));
  };

  const handleUpdateExtraDriveLink = (
    rowId: string,
    linkId: string,
    field: 'label' | 'url',
    value: string
  ) => {
    setDraft((prev) => ({
      ...prev,
      rhkRows: prev.rhkRows.map((row) => {
        if (row.id !== rowId) return row;
        const currentExtra = Array.isArray(row.extraDriveLinks) ? row.extraDriveLinks : [];
        return {
          ...row,
          extraDriveLinks: currentExtra.map((item) =>
            item.id === linkId ? { ...item, [field]: value } : item
          )
        };
      })
    }));
  };

  const handleRemoveExtraDriveLink = (rowId: string, linkId: string) => {
    setDraft((prev) => ({
      ...prev,
      rhkRows: prev.rhkRows.map((row) => {
        if (row.id !== rowId) return row;
        const currentExtra = Array.isArray(row.extraDriveLinks) ? row.extraDriveLinks : [];
        return {
          ...row,
          extraDriveLinks: currentExtra.filter((item) => item.id !== linkId)
        };
      })
    }));
  };

  // Handlers: Checklist + optional Drive URL per checklist item
  const handleToggleChecklist = (itemId: string) => {
    setDraft((prev) => ({
      ...prev,
      checklist: prev.checklist.map((c) => (c.id === itemId ? { ...c, checked: !c.checked } : c))
    }));
  };

  const handleUpdateChecklistDriveUrl = (itemId: string, url: string) => {
    setDraft((prev) => ({
      ...prev,
      checklist: prev.checklist.map((c) =>
        c.id === itemId ? { ...c, driveUrl: url, checked: url.trim() ? true : c.checked } : c
      )
    }));
  };

  const handleAddChecklistItem = () => {
    const trimmed = newChecklistLabel.trim();
    if (!trimmed) return;
    setDraft((prev) => ({
      ...prev,
      checklist: [
        ...prev.checklist,
        {
          id: `chk_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          label: trimmed,
          checked: true,
          driveUrl: ''
        }
      ]
    }));
    setNewChecklistLabel('');
  };

  const handleRemoveChecklistItem = (itemId: string) => {
    setDraft((prev) => ({
      ...prev,
      checklist: prev.checklist.filter((c) => c.id !== itemId)
    }));
  };

  // Handler: Simpan Draft secara permanen ke Firebase Firestore (+ cache lokal)
  const handleSaveDraft = async () => {
    const uid = activeAuth?.currentUser?.uid;
    const nowIso = new Date().toISOString();
    const savedAtLabel = `${new Date().toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    })}, ${new Date().toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit'
    })} WIB`;
    const updatedDraft: IkiMonthlyDraft = { ...draft, savedAt: savedAtLabel };

    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profileKop));
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(updatedDraft));
      if (uid) {
        localStorage.setItem(`kaguci_iki_draft_active_${uid}`, JSON.stringify(updatedDraft));
      }
      setDraft(updatedDraft);
      setStorageWarning('');
    } catch {
      setStorageWarning(
        'Kapasitas penyimpanan lokal penuh. Mengutamakan penyimpanan permanen ke Firebase.'
      );
    }

    if (!activeDb || !uid) {
      setLastSavedNotice(`Draft tersimpan di perangkat (${savedAtLabel})`);
      showToast?.(
        `Draft Laporan IKI Bulan ${draft.bulan} ${draft.tahun} tersimpan di browser.`,
        'success'
      );
      return;
    }

    if (isFirestoreQuotaBlocked()) {
      setLastSavedNotice(`Tersimpan lokal (${savedAtLabel}) · kuota cloud penuh`);
      notifyQuotaExceeded({ path: `iki_drafts/${getDraftDocId(uid, draft.tahun, draft.bulan)}` });
      showToast?.(QUOTA_EXCEEDED_SAVE_MESSAGE, 'info');
      return;
    }

    const draftDocId = getDraftDocId(uid, draft.tahun, draft.bulan);
    const cloudPayload = {
      userId: uid,
      bulan: MONTHS_ID.includes(draft.bulan) ? draft.bulan : MONTHS_ID[new Date().getMonth()],
      tahun: /^\d{4}$/.test((draft.tahun || '').trim())
        ? draft.tahun.trim()
        : String(new Date().getFullYear()),
      gradeScope: (['auto', 'month', 'all'] as const).includes(draft.gradeScope)
        ? draft.gradeScope
        : 'auto',
      rhkRows: draft.rhkRows.slice(0, 100),
      uraianKegiatan: (draft.uraianKegiatan || '').slice(0, 20000),
      kendala: (draft.kendala || '').slice(0, 20000),
      solusi: (draft.solusi || '').slice(0, 20000),
      photos: (draft.photos || []).slice(0, 30),
      modulAjarFiles: (draft.modulAjarFiles || []).slice(0, 20),
      skbmFiles: (draft.skbmFiles || []).slice(0, 20),
      checklist: (draft.checklist || []).slice(0, 50),
      savedAt: savedAtLabel,
      updatedAt: nowIso
    };

    const payloadByteSize = new Blob([JSON.stringify(cloudPayload)]).size;
    if (payloadByteSize > 940000) {
      showToast?.(
        'Ukuran total foto/file lampiran pada draft melebihi batas dokumen cloud (940 KB). Gunakan link Google Drive untuk file besar agar draft tersimpan permanen di Firebase.',
        'error'
      );
      return;
    }

    setIsSavingDraft(true);
    try {
      const saveResult = await Promise.race([
        setDoc(doc(activeDb, 'iki_drafts', draftDocId), cloudPayload).then(() => 'ok' as const),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 6000))
      ]);

      if (saveResult === 'timeout') {
        notifyQuotaExceeded({ path: `iki_drafts/${draftDocId}`, reason: 'timeout' });
        setLastSavedNotice(`Tersimpan lokal (${savedAtLabel}) · koneksi cloud lambat`);
        showToast?.(QUOTA_EXCEEDED_SAVE_MESSAGE, 'info');
      } else {
        const nextEntry: SavedIkiFirebaseDraft = {
          ...cloudPayload,
          id: draftDocId
        };
        setSavedFirebaseDrafts((prev) => {
          const updatedList = [nextEntry, ...prev.filter((d) => d.id !== draftDocId)].sort(
            (a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')
          );
          try {
            localStorage.setItem(`kaguci_iki_drafts_list_${uid}`, JSON.stringify(updatedList));
          } catch {
            // Ignore local cache quota error
          }
          return updatedList;
        });
        setLastSavedNotice(`Tersimpan permanen di Firebase (${savedAtLabel})`);
        showToast?.(
          `Draft Laporan IKI Bulan ${cloudPayload.bulan} ${cloudPayload.tahun} berhasil disimpan permanen di Firebase!`,
          'success'
        );
      }
    } catch (err) {
      if (isQuotaError(err)) {
        notifyQuotaExceeded({ path: `iki_drafts/${draftDocId}` });
        setLastSavedNotice(`Tersimpan lokal (${savedAtLabel}) · kuota cloud penuh`);
        showToast?.(QUOTA_EXCEEDED_SAVE_MESSAGE, 'info');
      } else {
        showToast?.('Gagal menyimpan draft ke Firebase. Periksa koneksi atau izin akun.', 'error');
        handleFirestoreError(err, OperationType.WRITE, `iki_drafts/${draftDocId}`);
      }
    } finally {
      setIsSavingDraft(false);
    }
  };

  // Handler: Ambil & Edit Draft Tersimpan dari Firebase
  const handleLoadDraftFromFirebase = (saved: SavedIkiFirebaseDraft) => {
    setDraft({
      bulan: saved.bulan,
      tahun: saved.tahun,
      gradeScope: saved.gradeScope || 'auto',
      rhkRows: Array.isArray(saved.rhkRows) ? saved.rhkRows : [],
      uraianKegiatan: saved.uraianKegiatan || '',
      kendala: saved.kendala || '',
      solusi: saved.solusi || '',
      photos: Array.isArray(saved.photos) ? saved.photos : [],
      modulAjarFiles: Array.isArray(saved.modulAjarFiles) ? saved.modulAjarFiles : [],
      skbmFiles: Array.isArray(saved.skbmFiles) ? saved.skbmFiles : [],
      checklist:
        Array.isArray(saved.checklist) && saved.checklist.length > 0
          ? saved.checklist
          : createDefaultChecklist(),
      savedAt: saved.savedAt || ''
    });
    setLastSavedNotice(
      `Draft ${saved.bulan} ${saved.tahun} dibuka dari Firebase (${saved.savedAt || formatIndoTimestampLabel(saved.updatedAt)})`
    );
    setShowSavedDraftsModal(false);
    setActiveEditorTab('laporan');
    showToast?.(
      `Draft Laporan IKI Bulan ${saved.bulan} ${saved.tahun} berhasil dimuat. Silakan edit dan simpan kembali kapan saja.`,
      'success'
    );
  };

  // Handler: Hapus Draft dari Firebase
  const handleDeleteDraftFromFirebase = async (draftId: string, label: string) => {
    const uid = activeAuth?.currentUser?.uid;
    if (!activeDb || !uid) return;
    setDeletingDraftId(draftId);
    try {
      await deleteDoc(doc(activeDb, 'iki_drafts', draftId));
      setSavedFirebaseDrafts((prev) => {
        const updatedList = prev.filter((d) => d.id !== draftId);
        try {
          localStorage.setItem(`kaguci_iki_drafts_list_${uid}`, JSON.stringify(updatedList));
        } catch {
          // Ignore
        }
        return updatedList;
      });
      showToast?.(`Draft ${label} berhasil dihapus dari Firebase.`, 'info');
    } catch (err) {
      if (isQuotaError(err)) {
        notifyQuotaExceeded({ path: `iki_drafts/${draftId}` });
        showToast?.(QUOTA_EXCEEDED_SAVE_MESSAGE, 'info');
      } else {
        showToast?.('Gagal menghapus draft dari Firebase.', 'error');
        handleFirestoreError(err, OperationType.DELETE, `iki_drafts/${draftId}`);
      }
    } finally {
      setDeletingDraftId(null);
    }
  };

  // Handler: Reset Form Bulanan
  const handleConfirmResetMonthly = () => {
    const now = new Date();
    const fresh: IkiMonthlyDraft = {
      bulan: MONTHS_ID[now.getMonth()],
      tahun: String(now.getFullYear()),
      gradeScope: 'auto',
      rhkRows: [],
      uraianKegiatan: '',
      kendala: '',
      solusi: '',
      photos: [],
      modulAjarFiles: [],
      skbmFiles: [],
      checklist: createDefaultChecklist()
    };
    setDraft(fresh);
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(fresh));
    } catch {
      // Ignore
    }
    setShowResetConfirmModal(false);
    setLastSavedNotice('');
    showToast?.(
      'Form laporan bulanan berhasil direset. Data Profil & Kop Instansi tetap tersimpan.',
      'info'
    );
  };

  const checkedAttachments = useMemo(
    () => draft.checklist.filter((c) => c.checked),
    [draft.checklist]
  );

  const totalDriveLinksCount = useMemo(() => {
    const rowCount = draft.rhkRows.reduce((sum, row) => sum + getRowDriveLinks(row).length, 0);
    const chkCount = draft.checklist.filter((c) => (c.driveUrl || '').trim() !== '').length;
    return rowCount + chkCount;
  }, [draft.rhkRows, draft.checklist]);

  // Image attachments (preserved only if legacy uploaded photos exist in older drafts)
  const imageDocsForAttachmentPage = useMemo(() => {
    const items: { id: string; dataUrl: string; caption: string }[] = [];
    draft.photos.forEach((p, idx) => {
      items.push({
        id: p.id,
        dataUrl: p.dataUrl,
        caption: `Gambar ${idx + 1}. ${p.caption || 'Dokumentasi Kegiatan'}`
      });
    });
    return items;
  }, [draft.photos]);

  // Helper strict text wrapper so long URLs/tokens never overflow A4 width in jsPDF or autoTable
  const wrapTextStrictly = (pdfDoc: jsPDF, text: string, maxW: number): string[] => {
    const rawLines = (text || '').split('\n');
    const result: string[] = [];
    rawLines.forEach((raw) => {
      const firstPass = pdfDoc.splitTextToSize(raw || ' ', maxW) as string[];
      firstPass.forEach((segment) => {
        if (pdfDoc.getTextWidth(segment) <= maxW + 0.2) {
          result.push(segment);
        } else {
          let buf = '';
          for (const ch of segment) {
            const candidate = buf + ch;
            if (pdfDoc.getTextWidth(candidate) > maxW && buf.length > 0) {
              result.push(buf);
              buf = ch;
            } else {
              buf = candidate;
            }
          }
          if (buf) result.push(buf);
        }
      });
    });
    return result.length > 0 ? result : [''];
  };

  // Single source of truth: build actual A4 PDF document for live Preview, Print, and Download
  const buildIkiPdfDocument = async (): Promise<{
    doc: jsPDF;
    fileName: string;
    pageCount: number;
  }> => {
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4'
    });

    const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
    const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
    const marginX = 16;
    const marginBottom = 18;
    const contentWidth = pageWidth - marginX * 2; // 178mm
    let cursorY = 12;

    const ensurePageSpace = (neededMm: number) => {
      if (cursorY + neededMm > pageHeight - marginBottom) {
        doc.addPage();
        cursorY = 16;
      }
    };

    // 1. KOP SURAT
    if (!profileKop.useCustomKop) {
      try {
        const kopHeight = contentWidth * (341 / 1450);
        doc.addImage(kopSuratBase64, 'PNG', marginX, cursorY, contentWidth, kopHeight);
        cursorY += kopHeight + 5;
      } catch {
        cursorY += 4;
      }
    } else {
      const kopStartY = cursorY;
      const logoBoxSize = 18;
      if (profileKop.logoPemprov) {
        try {
          const dims = await getImageDimensions(profileKop.logoPemprov);
          const scale = Math.min(logoBoxSize / dims.width, logoBoxSize / dims.height);
          const drawW = dims.width * scale;
          const drawH = dims.height * scale;
          doc.addImage(
            profileKop.logoPemprov,
            detectPdfImageFormat(profileKop.logoPemprov),
            marginX + (logoBoxSize - drawW) / 2,
            kopStartY + (logoBoxSize - drawH) / 2,
            drawW,
            drawH
          );
        } catch {
          // Skip invalid logo
        }
      }
      if (profileKop.logoSekolah) {
        try {
          const dims = await getImageDimensions(profileKop.logoSekolah);
          const scale = Math.min(logoBoxSize / dims.width, logoBoxSize / dims.height);
          const drawW = dims.width * scale;
          const drawH = dims.height * scale;
          doc.addImage(
            profileKop.logoSekolah,
            detectPdfImageFormat(profileKop.logoSekolah),
            pageWidth - marginX - logoBoxSize + (logoBoxSize - drawW) / 2,
            kopStartY + (logoBoxSize - drawH) / 2,
            drawW,
            drawH
          );
        } catch {
          // Skip invalid logo
        }
      }

      const textCenterX = pageWidth / 2;
      const textMaxW = contentWidth - 42;
      doc.setFont('times', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.setFontSize(10.5);
      doc.text('PEMERINTAH DAERAH PROVINSI JAWA BARAT', textCenterX, kopStartY + 3.5, {
        align: 'center'
      });
      doc.text('DINAS PENDIDIKAN', textCenterX, kopStartY + 8, { align: 'center' });
      const cabangText = `CABANG DINAS PENDIDIKAN ${(profileKop.cabangDinas || 'WILAYAH VI').toUpperCase()}`;
      const cabangLines = wrapTextStrictly(doc, cabangText, textMaxW);
      let kopTextY = kopStartY + 12.5;
      cabangLines.forEach((cl) => {
        doc.text(cl, textCenterX, kopTextY, { align: 'center' });
        kopTextY += 4.3;
      });

      doc.setFontSize(12);
      const schoolLines = wrapTextStrictly(
        doc,
        (profileKop.namaSekolah || 'NAMA UNIT KERJA / SEKOLAH').toUpperCase(),
        textMaxW
      );
      schoolLines.forEach((sl) => {
        doc.text(sl, textCenterX, kopTextY + 0.5, { align: 'center' });
        kopTextY += 4.6;
      });

      doc.setFont('times', 'normal');
      doc.setFontSize(8.5);
      const addrLines = wrapTextStrictly(doc, profileKop.alamatSekolah || '-', textMaxW);
      let addrY = kopTextY + 0.5;
      addrLines.forEach((line) => {
        doc.text(line, textCenterX, addrY, { align: 'center' });
        addrY += 3.6;
      });
      if (profileKop.kontakSekolah) {
        const kontakLines = wrapTextStrictly(doc, profileKop.kontakSekolah, textMaxW);
        kontakLines.forEach((kl) => {
          doc.text(kl, textCenterX, addrY, { align: 'center' });
          addrY += 3.6;
        });
      }
      const lineY = Math.max(kopStartY + 25, addrY + 1);
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.8);
      doc.line(marginX, lineY, pageWidth - marginX, lineY);
      doc.setLineWidth(0.25);
      doc.line(marginX, lineY + 1.2, pageWidth - marginX, lineY + 1.2);
      cursorY = lineY + 6;
    }

    // 2. JUDUL LAPORAN
    doc.setFont('times', 'bold');
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(11.5);
    const reportTitle = 'LAPORAN CAPAIAN INDIKATOR KINERJA INDIVIDU (IKI) BULANAN';
    doc.text(reportTitle, pageWidth / 2, cursorY, { align: 'center' });
    const titleWidth = doc.getTextWidth(reportTitle);
    doc.setLineWidth(0.35);
    doc.line(
      pageWidth / 2 - titleWidth / 2,
      cursorY + 1,
      pageWidth / 2 + titleWidth / 2,
      cursorY + 1
    );
    cursorY += 5.5;
    doc.setFontSize(10.5);
    doc.text(
      `PERIODE: BULAN ${draft.bulan.toUpperCase()} TAHUN ${draft.tahun}`,
      pageWidth / 2,
      cursorY,
      { align: 'center' }
    );
    cursorY += 7;

    // 3. IDENTITAS PEGAWAI ASN
    doc.setFont('times', 'bold');
    doc.setFontSize(10);
    doc.text('I. IDENTITAS PEGAWAI ASN', marginX, cursorY);
    cursorY += 2.5;

    const identityRows = [
      [
        'Nama Lengkap & Gelar',
        profileKop.namaPegawai || '................................................'
      ],
      ['NIP / NI PPPK', profileKop.nipPegawai || '................................................'],
      ['Pangkat / Golongan', profileKop.pangkatGolongan || '-'],
      ['Jabatan', profileKop.jabatan],
      ['Mata Pelajaran / Tugas Tambahan', profileKop.mapelTugasTambahan || '-'],
      [
        'Unit Kerja',
        `${profileKop.namaSekolah || '-'} (Cabang Dinas Pendidikan ${
          profileKop.cabangDinas || 'Wilayah VI'
        })`
      ]
    ];

    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX },
      tableWidth: contentWidth,
      body: identityRows,
      theme: 'grid',
      styles: {
        font: 'times',
        fontSize: 9.5,
        cellPadding: { top: 1.8, right: 2.5, bottom: 1.8, left: 2.5 },
        lineColor: [0, 0, 0],
        lineWidth: 0.2,
        textColor: [0, 0, 0],
        valign: 'middle',
        overflow: 'linebreak'
      },
      columnStyles: {
        0: { cellWidth: 60, fontStyle: 'bold', fillColor: [248, 250, 252] },
        1: { cellWidth: contentWidth - 60 }
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      didParseCell: (data: any) => {
        if (data.row.index === 0 && data.column.index === 1) {
          data.cell.styles.fontStyle = 'bold';
        }
      }
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 35) + 6;

    // 4. MATRIKS CAPAIAN RHK & IKI BULANAN (Strictly constrained to 178mm A4 contentWidth)
    ensurePageSpace(25);
    doc.setFont('times', 'bold');
    doc.setFontSize(10);
    doc.text('II. MATRIKS CAPAIAN RENCANA HASIL KERJA (RHK) & IKI BULANAN', marginX, cursorY);
    cursorY += 2.5;

    doc.setFont('times', 'normal');
    doc.setFontSize(8.8);
    const rhkTableBody = draft.rhkRows.map((row, idx) => [
      String(idx + 1),
      wrapTextStrictly(doc, row.rhk || '-', 45).join('\n'),
      wrapTextStrictly(doc, row.iki || '-', 51).join('\n'),
      row.satuan,
      String(row.target === '' ? 0 : row.target),
      String(row.realisasi === '' ? 0 : row.realisasi),
      `${getRowPercentage(row)}%`
    ]);

    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX },
      tableWidth: contentWidth,
      rowPageBreak: 'avoid',
      head: [
        [
          'No',
          'Rencana Hasil Kerja (RHK)',
          'Indikator Kinerja Individu (IKI)',
          'Satuan',
          'Target',
          'Realisasi',
          'Capaian'
        ]
      ],
      body: [
        ...rhkTableBody,
        [
          {
            content: `Rata-Rata Capaian Kinerja Bulan ${draft.bulan} ${draft.tahun}`,
            colSpan: 6,
            styles: { halign: 'right', fontStyle: 'bold', fillColor: [241, 245, 249] }
          },
          {
            content: `${averageCapaian}%`,
            styles: { halign: 'center', fontStyle: 'bold', fillColor: [241, 245, 249] }
          }
        ]
      ],
      theme: 'grid',
      headStyles: {
        font: 'times',
        fontSize: 8.6,
        fontStyle: 'bold',
        fillColor: [226, 232, 240],
        textColor: [0, 0, 0],
        lineColor: [0, 0, 0],
        lineWidth: 0.2,
        halign: 'center',
        valign: 'middle',
        cellPadding: 1.8,
        overflow: 'linebreak'
      },
      styles: {
        font: 'times',
        fontSize: 8.6,
        cellPadding: { top: 1.8, right: 1.8, bottom: 1.8, left: 1.8 },
        lineColor: [0, 0, 0],
        lineWidth: 0.2,
        textColor: [0, 0, 0],
        valign: 'top',
        overflow: 'linebreak'
      },
      columnStyles: {
        0: { cellWidth: 9, halign: 'center' },
        1: { cellWidth: 49 },
        2: { cellWidth: 55 },
        3: { cellWidth: 18, halign: 'center' },
        4: { cellWidth: 14, halign: 'center' },
        5: { cellWidth: 16, halign: 'center' },
        6: { cellWidth: 17, halign: 'center', fontStyle: 'bold' }
      }
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 50) + 6;

    // 5. LAPORAN PELAKSANAAN TUGAS
    ensurePageSpace(20);
    doc.setFont('times', 'bold');
    doc.setFontSize(10);
    doc.text('III. LAPORAN PELAKSANAAN TUGAS', marginX, cursorY);
    cursorY += 5;

    const narrativeSections = [
      {
        heading: 'A. Uraian Pelaksanaan Kegiatan:',
        body:
          draft.uraianKegiatan.trim() ||
          '- Belum ada uraian pelaksanaan kegiatan yang diisi.'
      },
      {
        heading: 'B. Kendala yang Dihadapi:',
        body:
          draft.kendala.trim() || '- Tidak ada kendala berarti selama pelaksanaan kegiatan.'
      },
      {
        heading: 'C. Solusi / Tindak Lanjut:',
        body:
          draft.solusi.trim() || '- Melanjutkan program kerja dan evaluasi secara berkala.'
      }
    ];

    narrativeSections.forEach((sec) => {
      ensurePageSpace(12);
      doc.setFont('times', 'bold');
      doc.setFontSize(9.5);
      doc.text(sec.heading, marginX + 2, cursorY);
      cursorY += 4.2;

      doc.setFont('times', 'normal');
      doc.setFontSize(9.5);
      const wrappedLines = wrapTextStrictly(doc, sec.body, contentWidth - 4);
      wrappedLines.forEach((line) => {
        ensurePageSpace(5);
        doc.text(line, marginX + 2, cursorY);
        cursorY += 4.1;
      });
      cursorY += 2;
    });

    // 6. DAFTAR LAMPIRAN BUKTI DUKUNG PER INDIKATOR (Link Google Drive Bisa Diklik di PDF)
    const drawClickableDriveUrl = (
      labelText: string,
      rawUrl: string,
      startX: number,
      maxW: number
    ) => {
      const cleanUrl = normalizeDriveUrl(rawUrl);
      if (!cleanUrl) return;
      const cleanLabel = labelText.trim();
      if (cleanLabel) {
        doc.setFont('times', 'normal');
        doc.setFontSize(8.8);
        doc.setTextColor(51, 65, 85);
        const lblLines = wrapTextStrictly(doc, `${cleanLabel}:`, maxW);
        lblLines.forEach((ll) => {
          ensurePageSpace(4.5);
          doc.text(ll, startX, cursorY);
          cursorY += 3.8;
        });
      }
      doc.setFont('times', 'normal');
      doc.setFontSize(8.8);
      doc.setTextColor(29, 78, 216);
      const urlLines = wrapTextStrictly(doc, cleanUrl, maxW);
      urlLines.forEach((uLine) => {
        ensurePageSpace(4.5);
        doc.textWithLink(uLine, startX, cursorY, { url: cleanUrl });
        const linkW = Math.min(maxW, doc.getTextWidth(uLine));
        doc.setDrawColor(29, 78, 216);
        doc.setLineWidth(0.2);
        doc.line(startX, cursorY + 0.6, startX + linkW, cursorY + 0.6);
        cursorY += 4.1;
      });
      doc.setTextColor(0, 0, 0);
      doc.setDrawColor(0, 0, 0);
    };

    ensurePageSpace(18);
    cursorY += 1.5;
    doc.setFont('times', 'bold');
    doc.setFontSize(10);
    doc.text('IV. DAFTAR LAMPIRAN BUKTI DUKUNG', marginX, cursorY);
    cursorY += 5;

    // A. Bukti Lampiran per Indikator (Link Google Drive)
    doc.setFont('times', 'bold');
    doc.setFontSize(9.5);
    doc.text('A. Bukti Lampiran per Indikator (Tautan Google Drive):', marginX + 2, cursorY);
    cursorY += 4.5;

    draft.rhkRows.forEach((row, idx) => {
      const indicatorTitle = `${idx + 1}. ${row.rhk || `Indikator #${idx + 1}`}`;
      doc.setFont('times', 'bold');
      doc.setFontSize(9.2);
      doc.setTextColor(0, 0, 0);
      const titleLines = wrapTextStrictly(doc, indicatorTitle, contentWidth - 6);
      titleLines.forEach((tl) => {
        ensurePageSpace(5);
        doc.text(tl, marginX + 3, cursorY);
        cursorY += 4;
      });

      const rowLinks = getRowDriveLinks(row);
      if (rowLinks.length === 0) {
        ensurePageSpace(4.5);
        doc.setFont('times', 'italic');
        doc.setFontSize(8.8);
        doc.setTextColor(100, 116, 139);
        doc.text('- Belum ada link Google Drive yang dilampirkan.', marginX + 7, cursorY);
        cursorY += 4.2;
        doc.setTextColor(0, 0, 0);
      } else {
        rowLinks.forEach((lnk) => {
          drawClickableDriveUrl(lnk.label, lnk.url, marginX + 7, contentWidth - 10);
        });
      }
      cursorY += 1;
    });

    // B. Daftar Checklist Dokumen Pendukung
    if (checkedAttachments.length > 0) {
      ensurePageSpace(10);
      cursorY += 1.5;
      doc.setFont('times', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(0, 0, 0);
      doc.text('B. Dokumen Pendukung Terlampir:', marginX + 2, cursorY);
      cursorY += 4.5;

      checkedAttachments.forEach((item) => {
        const lower = item.label.toLowerCase();
        let detailSuffix = '';
        if (lower.includes('daftar hadir')) {
          detailSuffix = ` (Data Presensi Aplikasi: ${appMetrics.monthlySessionsCount} sesi, kehadiran ${appMetrics.attendanceRate}%)`;
        } else if (lower.includes('daftar nilai')) {
          detailSuffix = ` (Data Input Nilai Aplikasi: ${appMetrics.assignmentsCount} penilaian, rata-rata ${appMetrics.avgGradeScore})`;
        }
        const fullText = `•  ${item.label}${detailSuffix}`;
        doc.setFont('times', 'normal');
        doc.setFontSize(9.2);
        doc.setTextColor(0, 0, 0);
        const lines = wrapTextStrictly(doc, fullText, contentWidth - 6);
        lines.forEach((line) => {
          ensurePageSpace(4.5);
          doc.text(line, marginX + 3, cursorY);
          cursorY += 4.1;
        });
        if (item.driveUrl && item.driveUrl.trim() !== '') {
          drawClickableDriveUrl('Link Drive', item.driveUrl, marginX + 7, contentWidth - 10);
        }
      });
    }

    // 7. BLOK PENGESAHAN TANDA TANGAN (Presisi & Simetris di dalam margin A4)
    cursorY += 6;
    ensurePageSpace(50);

    const sigBoxWidth = 68; // Lebar kotak tanda tangan kiri & kanan sama persis
    const leftSigX = marginX + 12; // 28mm (menyisakan ruang agar stempel -6mm tetap di dalam A4)
    const rightSigX = pageWidth - marginX - sigBoxWidth; // 126mm (sejajar margin kanan 194mm)
    const rightCenterX = rightSigX + sigBoxWidth / 2; // 160mm (titik tengah simetris kolom Pegawai)

    doc.setFont('times', 'bold');
    doc.setFontSize(9.8);
    const leftTitleLines = wrapTextStrictly(
      doc,
      profileKop.jabatanAtasan || 'Kepala Sekolah',
      sigBoxWidth
    );
    const rightTitleLines = wrapTextStrictly(doc, 'Pegawai yang Melaporkan,', sigBoxWidth);
    const maxTitleLines = Math.max(leftTitleLines.length, rightTitleLines.length, 1);

    doc.setFont('times', 'normal');
    doc.setFontSize(9.8);
    const kotaTanggalLines = wrapTextStrictly(
      doc,
      `${profileKop.kotaTtd || 'Cililin'}, ${
        profileKop.tanggalTtd || getFormattedTodayIndonesian()
      }`,
      sigBoxWidth
    );
    doc.text('Mengetahui,', leftSigX, cursorY);
    kotaTanggalLines.forEach((line, i) => {
      doc.text(line, rightCenterX, cursorY + i * 4.2, { align: 'center' });
    });

    cursorY += Math.max(kotaTanggalLines.length, 1) * 4.2 + 0.5;
    doc.setFont('times', 'bold');
    leftTitleLines.forEach((line, i) => {
      doc.text(line, leftSigX, cursorY + i * 4.2);
    });
    rightTitleLines.forEach((line, i) => {
      doc.text(line, rightCenterX, cursorY + i * 4.2, { align: 'center' });
    });

    const sigImageY = cursorY + maxTitleLines * 4.2 + 1;

    // Kepala Sekolah + Stempel: stempel di kiri, TTD Kepala Sekolah digeser ke kiri & sedikit menempel stempel
    await drawKepalaSignatureAndStampPdf(doc, {
      x: leftSigX,
      sigImageY,
      kepalaSignatureUrl: profileKop.kepalaSignatureUrl,
      schoolStampUrl: profileKop.schoolStampUrl,
      maxSigWidth: 40,
      maxSigHeight: 19,
      stampWidth: 25,
      stampMaxHeight: 22
    });

    // Pegawai yang Melaporkan: TTD PNG tepat di tengah-tengah simetris dengan teks di atas & bawahnya
    await drawPegawaiSignaturePdf(doc, {
      x: rightSigX,
      sigImageY,
      pegawaiSignatureUrl: profileKop.pegawaiSignatureUrl,
      maxSigWidth: 42,
      maxSigHeight: 19,
      centerX: rightCenterX
    });

    const nameY = sigImageY + 20;
    const namaAtasanStr = profileKop.namaAtasan || '(__________________________________)';
    const namaPegawaiStr = profileKop.namaPegawai || '(__________________________________)';

    doc.setFont('times', 'bold');
    doc.setFontSize(9.5);
    const atasanNameLines = wrapTextStrictly(doc, namaAtasanStr, sigBoxWidth);
    const pegawaiNameLines = wrapTextStrictly(doc, namaPegawaiStr, sigBoxWidth);

    doc.setLineWidth(0.3);
    atasanNameLines.forEach((line, i) => {
      const yLine = nameY + i * 4.3;
      doc.text(line, leftSigX, yLine);
      const lineW = Math.min(sigBoxWidth, doc.getTextWidth(line));
      doc.line(leftSigX, yLine + 0.8, leftSigX + lineW, yLine + 0.8);
    });

    pegawaiNameLines.forEach((line, i) => {
      const yLine = nameY + i * 4.3;
      doc.text(line, rightCenterX, yLine, { align: 'center' });
      const lineW = Math.min(sigBoxWidth, doc.getTextWidth(line));
      doc.line(rightCenterX - lineW / 2, yLine + 0.8, rightCenterX + lineW / 2, yLine + 0.8);
    });

    const maxNameLines = Math.max(atasanNameLines.length, pegawaiNameLines.length, 1);
    const nipY = nameY + maxNameLines * 4.3 + 0.5;
    doc.setFont('times', 'normal');
    doc.setFontSize(9.2);
    const nipAtasanLines = wrapTextStrictly(
      doc,
      `NIP. ${profileKop.nipAtasan || '__________________________'}`,
      sigBoxWidth
    );
    const nipPegawaiLines = wrapTextStrictly(
      doc,
      `NIP. ${profileKop.nipPegawai || '__________________________'}`,
      sigBoxWidth
    );
    nipAtasanLines.forEach((line, i) => {
      doc.text(line, leftSigX, nipY + i * 4);
    });
    nipPegawaiLines.forEach((line, i) => {
      doc.text(line, rightCenterX, nipY + i * 4, { align: 'center' });
    });

    // 8. HALAMAN LAMPIRAN FOTO / DOKUMEN GAMBAR (Page 2+)
    if (imageDocsForAttachmentPage.length > 0) {
      const cardsPerRow = 2;
      const cardGap = 6;
      const cardWidth = (contentWidth - cardGap) / cardsPerRow;
      const cardImageHeight = 56;
      const cardHeight = 76;

      const renderAttachmentHeader = () => {
        doc.addPage();
        let attY = 16;
        doc.setFont('times', 'bold');
        doc.setFontSize(11);
        doc.text('LAMPIRAN DOKUMENTASI BUKTI DUKUNG KEGIATAN', pageWidth / 2, attY, {
          align: 'center'
        });
        attY += 5;
        doc.setFontSize(9.5);
        const subTitle = `LAPORAN IKI BULAN ${draft.bulan.toUpperCase()} TAHUN ${draft.tahun} — ${
          profileKop.namaSekolah || 'UNIT KERJA'
        }`;
        wrapTextStrictly(doc, subTitle, contentWidth).forEach((line) => {
          doc.text(line, pageWidth / 2, attY, { align: 'center' });
          attY += 4.3;
        });
        doc.setFont('times', 'normal');
        doc.setFontSize(9);
        const empTitle = `Pegawai: ${profileKop.namaPegawai || '-'} (NIP. ${
          profileKop.nipPegawai || '-'
        })`;
        wrapTextStrictly(doc, empTitle, contentWidth).forEach((line) => {
          doc.text(line, pageWidth / 2, attY, { align: 'center' });
          attY += 4;
        });
        attY += 1;
        doc.setLineWidth(0.5);
        doc.line(marginX, attY, pageWidth - marginX, attY);
        return attY + 6;
      };

      let attCursorY = renderAttachmentHeader();

      for (let i = 0; i < imageDocsForAttachmentPage.length; i += 2) {
        if (attCursorY + cardHeight > pageHeight - marginBottom) {
          attCursorY = renderAttachmentHeader();
        }

        for (let col = 0; col < 2; col++) {
          const item = imageDocsForAttachmentPage[i + col];
          if (!item) continue;
          const cardX = marginX + col * (cardWidth + cardGap);
          doc.setDrawColor(0, 0, 0);
          doc.setLineWidth(0.25);
          doc.rect(cardX, attCursorY, cardWidth, cardHeight);

          try {
            const dims = await getImageDimensions(item.dataUrl);
            const innerW = cardWidth - 6;
            const innerH = cardImageHeight;
            const scale = Math.min(innerW / dims.width, innerH / dims.height);
            const drawW = dims.width * scale;
            const drawH = dims.height * scale;
            doc.addImage(
              item.dataUrl,
              detectPdfImageFormat(item.dataUrl),
              cardX + 3 + (innerW - drawW) / 2,
              attCursorY + 3 + (innerH - drawH) / 2,
              drawW,
              drawH
            );
          } catch {
            // Skip unreadable image
          }

          doc.setFont('times', 'bold');
          doc.setFontSize(8.5);
          const capLines = wrapTextStrictly(
            doc,
            item.caption || 'Dokumentasi Kegiatan',
            cardWidth - 6
          ).slice(0, 2);
          capLines.forEach((cl, lineIdx) => {
            doc.text(cl, cardX + cardWidth / 2, attCursorY + cardImageHeight + 8 + lineIdx * 4, {
              align: 'center'
            });
          });
        }

        attCursorY += cardHeight + 6;
      }
    }

    const safeNama = (profileKop.namaPegawai || 'Pegawai').replace(/[^a-zA-Z0-9]+/g, '_');
    const fileName = `Laporan_IKI_Bulanan_${draft.bulan}_${draft.tahun}_${safeNama}.pdf`;
    const pageCount = doc.getNumberOfPages();
    return { doc, fileName, pageCount };
  };

  // Refresh live A4 PDF Preview blob URL
  const refreshPdfPreview = async () => {
    setIsGeneratingPdfPreview(true);
    try {
      const { doc, fileName, pageCount } = await buildIkiPdfDocument();
      const blob = doc.output('blob');
      const nextUrl = URL.createObjectURL(blob);
      if (previewPdfBlobUrlRef.current) {
        URL.revokeObjectURL(previewPdfBlobUrlRef.current);
      }
      previewPdfBlobUrlRef.current = nextUrl;
      setPreviewPdfUrl(nextUrl);
      setPreviewFileName(fileName);
      setPreviewPageCount(pageCount);
    } catch (err) {
      console.error('Live A4 PDF preview failed:', err);
    } finally {
      setIsGeneratingPdfPreview(false);
    }
  };

  // Debounced auto-update of live A4 PDF Preview whenever preview pane is visible
  useEffect(() => {
    if (viewMode === 'editor' || previewSubMode !== 'pdf') return;
    const timer = setTimeout(() => {
      refreshPdfPreview();
    }, 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    viewMode,
    previewSubMode,
    draft,
    profileKop,
    averageCapaian,
    appMetrics,
    checkedAttachments
  ]);

  // Revoke blob URL on unmount
  useEffect(() => {
    return () => {
      if (previewPdfBlobUrlRef.current) {
        URL.revokeObjectURL(previewPdfBlobUrlRef.current);
        previewPdfBlobUrlRef.current = null;
      }
    };
  }, []);

  // Handler: Generate real A4 PDF via jsPDF + autoTable for Simpan PDF or Cetak
  const handlePrintOrSavePdf = async (action: 'save' | 'print') => {
    try {
      const { doc, fileName } = await buildIkiPdfDocument();

      if (action === 'save') {
        doc.save(fileName);
        showToast?.(`File PDF "${fileName}" berhasil diunduh!`, 'success');
        return;
      }

      // Action === 'print': Cetak PDF melalui hidden iframe (kompatibel di dalam preview iframe & browser)
      try {
        const blob = doc.output('blob');
        const url = URL.createObjectURL(blob);
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = '0';
        iframe.src = url;
        document.body.appendChild(iframe);

        iframe.onload = () => {
          setTimeout(() => {
            try {
              if (iframe.contentWindow) {
                iframe.contentWindow.focus();
                iframe.contentWindow.print();
                showToast?.('Dialog cetak PDF sedang dibuka...', 'success');
              } else {
                throw new Error('Print frame unavailable');
              }
            } catch {
              doc.save(fileName);
              showToast?.(
                'Browser/preview membatasi dialog cetak langsung. File PDF otomatis diunduh agar siap dicetak.',
                'info'
              );
            }
            setTimeout(() => {
              if (iframe.parentNode) {
                iframe.parentNode.removeChild(iframe);
              }
              URL.revokeObjectURL(url);
            }, 4000);
          }, 400);
        };
      } catch {
        doc.save(fileName);
        showToast?.(
          'Gagal membuka dialog cetak langsung. File PDF diunduh sebagai cadangan.',
          'info'
        );
      }
    } catch (err) {
      console.error('PDF generation failed:', err);
      showToast?.('Gagal membuat file PDF. Mencoba cetak halaman...', 'error');
      window.print();
    }
  };

  // Rich quick-pick options tailored for Guru Mata Pelajaran
  const guruNarrativePresets = useMemo(() => {
    const mapelLabel = profileKop.mapelTugasTambahan.trim() || 'Mata Pelajaran Diampu';
    const b = draft.bulan;
    const t = draft.tahun;

    return {
      uraian: [
        {
          id: 'u_kbm_skbm',
          label: 'Pelaksanaan KBM Reguler sesuai SKBM & Jadwal',
          text: `Melaksanakan kegiatan belajar mengajar (KBM) tatap muka mata pelajaran ${mapelLabel} pada bulan ${b} ${t} secara tertib sesuai SKBM dan jadwal kurikulum sekolah.`
        },
        {
          id: 'u_modul_ajar',
          label: 'Penyusunan & Penerapan Modul Ajar / RPP',
          text: `Menyusun, memperbarui, dan mengimplementasikan Modul Ajar / RPP Perangkat Pembelajaran ${mapelLabel} sesuai Alur Tujuan Pembelajaran (ATP) Kurikulum Merdeka.`
        },
        {
          id: 'u_diferensiasi',
          label: 'Pembelajaran Berdiferensiasi & Apersepsi Kontekstual',
          text: `Menerapkan pembelajaran berdiferensiasi disertai apersepsi kontekstual untuk menyesuaikan gaya belajar dan kesiapan peserta didik pada materi ${mapelLabel}.`
        },
        {
          id: 'u_pjbl_diskusi',
          label: 'Model Pembelajaran Aktif (PjBL / PBL / Diskusi Kelompok)',
          text: `Menggunakan model pembelajaran aktif berbasis proyek (PjBL), pemecahan masalah (PBL), diskusi kelompok, dan presentasi untuk melatih nalar kritis dan kolaborasi siswa.`
        },
        {
          id: 'u_praktik',
          label: 'Kegiatan Praktikum / Demonstrasi / Unjuk Kerja',
          text: `Menyelenggarakan kegiatan praktik, demonstrasi, dan unjuk kerja keterampilan mata pelajaran ${mapelLabel} untuk memperkuat pemahaman aplikatif peserta didik.`
        },
        {
          id: 'u_media_digital',
          label: 'Pemanfaatan Media Pembelajaran Interaktif & TIK',
          text: `Memanfaatkan media pembelajaran digital interaktif (salindia presentasi, video pembelajaran, LKPD digital, dan kuis daring) guna meningkatkan motivasi belajar siswa.`
        },
        {
          id: 'u_presensi',
          label: 'Pencatatan & Rekap Daftar Hadir Siswa',
          text: `Melakukan pencatatan presensi kehadiran peserta didik pada setiap pertemuan tatap muka serta menyusun Rekap Daftar Hadir Siswa melalui aplikasi presensi.`
        },
        {
          id: 'u_asesmen_formatif',
          label: 'Pelaksanaan Asesmen Formatif & Penilaian Harian',
          text: `Melaksanakan asesmen formatif awal/proses, penugasan terstruktur, serta ulangan/penilaian harian (PH) guna memantau perkembangan kompetensi peserta didik.`
        },
        {
          id: 'u_sumatif_pts_asas',
          label: 'Penyusunan Soal & Pelaksanaan PTS / ASAS',
          text: `Menyusun kisi-kisi, naskah soal, rubrik penilaian, serta melaksanakan Penilaian Tengah Semester (PTS) / Asesmen Sumatif Akhir Semester (ASAS) secara objektif.`
        },
        {
          id: 'u_rekap_nilai',
          label: 'Koreksi, Penginputan & Analisis Ketuntasan Nilai (KKTP)',
          text: `Mengoreksi hasil evaluasi siswa, menginput nilai ke Rekap Daftar Nilai Siswa, dan menganalisis ketercapaian ketuntasan belajar berdasarkan ambang KKTP/KKM.`
        },
        {
          id: 'u_remedial_pengayaan',
          label: 'Program Remedial & Pengayaan Peserta Didik',
          text: `Menyelenggarakan pembelajaran remedial dan tugas penguatan bagi peserta didik yang belum mencapai KKTP/KKM serta memberikan pengayaan bagi siswa yang telah tuntas.`
        },
        {
          id: 'u_jurnal',
          label: 'Pengisian Jurnal Mengajar & Agenda Kelas',
          text: `Mendokumentasikan seluruh aktivitas KBM, pokok bahasan materi, serta catatan kejadian kelas ke dalam jurnal mengajar harian secara rutin.`
        },
        {
          id: 'u_p5_literasi',
          label: 'Penguatan Literasi, Numerasi & Karakter (P5)',
          text: `Mengintegrasikan penguatan budaya literasi, numerasi, dan pembinaan karakter Profil Pelajar Pancasila (P5) dalam proses pembelajaran ${mapelLabel}.`
        },
        {
          id: 'u_koordinasi',
          label: 'Koordinasi Akademik dengan Wali Kelas & Guru BK',
          text: `Melakukan koordinasi aktif bersama wali kelas, Guru BK, dan orang tua/wali terkait perkembangan belajar, ketuntasan tugas, serta kedisiplinan kehadiran siswa.`
        },
        {
          id: 'u_mgmp',
          label: 'Pengembangan Keprofesian Berkelanjutan (MGMP / Kombel)',
          text: `Mengikuti forum MGMP / Komunitas Belajar (Kombel) dan refleksi praktik mengajar guna meningkatkan kualitas perangkat ajar dan metode evaluasi.`
        }
      ],
      kendala: [
        {
          id: 'k_telat_tugas',
          label: 'Keterlambatan Pengumpulan Tugas Siswa',
          text: `Sebagian peserta didik masih mengalami keterlambatan dalam mengumpulkan tugas terstruktur, LKPD, maupun proyek mata pelajaran ${mapelLabel}.`
        },
        {
          id: 'k_daya_serap',
          label: 'Variasi Daya Serap & Kemampuan Awal Siswa',
          text: `Adanya perbedaan kemampuan awal, gaya belajar, dan daya serap materi antar peserta didik sehingga memerlukan penyesuaian tempo pembelajaran.`
        },
        {
          id: 'k_absen_sia',
          label: 'Ketidakhadiran Siswa (Sakit / Izin / Alpa)',
          text: `Beberapa peserta didik berhalangan hadir (sakit, izin, atau tanpa keterangan) pada pertemuan tertentu sehingga tertinggal penjelasan materi pokok.`
        },
        {
          id: 'k_dispen_kegiatan',
          label: 'Siswa Mengikuti Dispensasi / Lomba / Agenda Sekolah',
          text: `Sejumlah siswa mendapat dispensasi kegiatan ekstrakurikuler, perlombaan, atau kepanitiaan OSIS saat jam KBM berlangsung.`
        },
        {
          id: 'k_fokus_disiplin',
          label: 'Konsentrasi Belajar & Kedisiplinan di Kelas',
          text: `Masih ditemukan beberapa peserta didik yang kurang fokus selama KBM, mengantuk pada jam siang, atau lupa membawa perlengkapan belajar.`
        },
        {
          id: 'k_sarana_tek',
          label: 'Keterbatasan Sarana Praktik / Jaringan / Proyektor',
          text: `Terdapat kendala teknis sarana pembelajaran seperti keterbatasan perangkat praktik, koneksi internet yang fluktuatif, atau penggunaan LCD proyektor secara bergantian.`
        },
        {
          id: 'k_nilai_kktp',
          label: 'Sebagian Nilai Asesmen Di Bawah KKTP / KKM',
          text: `Hasil asesmen formatif maupun sumatif menunjukkan masih adanya peserta didik yang memperoleh nilai di bawah standar ketuntasan (KKTP/KKM) pada topik tertentu.`
        },
        {
          id: 'k_jadwal_libur',
          label: 'Penyesuaian Jam Efektif karena Libur / Rapat Dinas',
          text: `Adanya hari libur nasional, rapat dinas sekolah, atau kegiatan sekolah insidental yang mengurangi alokasi jam tatap muka di beberapa kelas.`
        },
        {
          id: 'k_literasi_gawai',
          label: 'Rendahnya Kebiasaan Membaca & Penyalahgunaan Gawai',
          text: `Sebagian siswa masih kurang teliti membaca instruksi soal/modul secara mandiri dan cenderung menyalin jawaban secara instan tanpa memahami konsep.`
        },
        {
          id: 'k_waktu_praktik',
          label: 'Keterbatasan Durasi Waktu Praktikum & Presentasi',
          text: `Durasi jam pelajaran terasa padat saat seluruh kelompok siswa harus melaksanakan praktik langsung dan mempresentasikan hasil kerja di kelas.`
        },
        {
          id: 'k_motivasi',
          label: 'Rendahnya Partisipasi Aktif Siswa dalam Diskusi',
          text: `Beberapa peserta didik masih pasif saat sesi tanya jawab dan diskusi kelompok karena kurang percaya diri mengemukakan pendapat.`
        },
        {
          id: 'k_adaptasi_materi',
          label: 'Kesulitan Memahami Materi Prasyarat / Lanjutan',
          text: `Peserta didik mengalami kesulitan pada materi yang membutuhkan penguasaan konsep prasyarat dari pertemuan atau jenjang sebelumnya.`
        },
        {
          id: 'k_sinkron_tugas',
          label: 'Bentrok Jadwal Pengumpulan Tugas Lintas Mata Pelajaran',
          text: `Tingginya beban tugas siswa dari berbagai mata pelajaran dalam pekan yang sama memengaruhi ketepatan waktu penyelesaian tugas ${mapelLabel}.`
        },
        {
          id: 'k_kondusif',
          label: 'Tidak Ada Kendala Berarti (KBM Kondusif)',
          text: `Secara umum pelaksanaan pembelajaran berjalan lancar dan kondusif; hanya terdapat kendala teknis ringan yang dapat ditangani langsung saat KBM.`
        }
      ],
      solusi: [
        {
          id: 's_remedial',
          label: 'Melaksanakan Program Remedial & Klinik Belajar',
          text: `Menyelenggarakan pembelajaran remedial terstruktur, pembahasan ulang soal esensial, dan latihan terbimbing bagi siswa yang belum mencapai KKTP/KKM.`
        },
        {
          id: 's_diferensiasi_tutor',
          label: 'Pembelajaran Berdiferensiasi & Tutor Sebaya',
          text: `Menerapkan strategi pembelajaran berdiferensiasi dan membentuk kelompok tutor sebaya agar siswa yang cepat menguasai materi dapat membimbing rekannya.`
        },
        {
          id: 's_tagihan_tugas',
          label: 'Penjadwalan Ulang Tagihan & Pendampingan Tugas',
          text: `Memberikan tenggat waktu susulan yang terukur, daftar cek tugas belum lengkap, dan pendampingan pengerjaan tugas langsung di kelas.`
        },
        {
          id: 's_koordinasi_bk',
          label: 'Koordinasi Intensif dengan Wali Kelas & Guru BK',
          text: `Berkoordinasi secara berkala dengan wali kelas dan Guru BK untuk menindaklanjuti peserta didik yang sering tidak hadir atau memiliki hambatan belajar.`
        },
        {
          id: 's_materi_digital',
          label: 'Berbagi Modul Ringkas & Rekaman Materi Digital',
          text: `Membagikan ringkasan materi, salindia ajar, dan panduan tugas dalam format digital agar siswa yang izin/sakit/dispensasi tetap dapat mengikuti pelajaran.`
        },
        {
          id: 's_metode_interaktif',
          label: 'Variasi Media Visual, Kuis Interaktif & Ice Breaking',
          text: `Mengombinasikan media pembelajaran visual, kuis interaktif, dan aktivitas ice breaking di sela KBM untuk menjaga konsentrasi serta antusiasme siswa.`
        },
        {
          id: 's_kesepakatan_kelas',
          label: 'Penguatan Kesepakatan Kelas & Disiplin Positif',
          text: `Menegakkan kembali kesepakatan kelas terkait penggunaan gawai, kesiapan alat belajar, dan ketepatan waktu pengumpulan tugas secara persuasif.`
        },
        {
          id: 's_manajemen_praktik',
          label: 'Pengaturan Rotasi Kelompok & Efisiensi Alat Praktik',
          text: `Membagi kelompok praktik secara proporsional serta menyiapkan lembar kerja dan peralatan sebelum KBM dimulai agar waktu pembelajaran lebih efektif.`
        },
        {
          id: 's_verifikasi_lisan',
          label: 'Verifikasi Pemahaman Lisan & Refleksi Singkat',
          text: `Menerapkan tanya jawab lisan singkat dan penulisan refleksi mandiri di akhir sesi agar siswa benar-benar memahami materi dan tidak sekadar menyalin.`
        },
        {
          id: 's_komunikasi_ortu',
          label: 'Pelibatan & Komunikasi Positif dengan Orang Tua/Wali',
          text: `Menyampaikan informasi progres nilai dan kehadiran siswa kepada orang tua/wali melalui wali kelas untuk memperkuat dukungan belajar di rumah.`
        },
        {
          id: 's_jam_pengganti',
          label: 'Optimalisasi Penugasan Mandiri saat Hari Efektif Berkurang',
          text: `Memberikan penugasan terarah berbasis LKPD dan memadatkan poin materi esensial agar target ATP tetap tercapai meski ada hari libur/agenda dinas.`
        },
        {
          id: 's_apresiasi',
          label: 'Pemberian Apresiasi & Umpan Balik Membangun',
          text: `Memberikan apresiasi, poin keaktifan, dan umpan balik konstruktif secara rutin untuk menumbuhkan rasa percaya diri siswa dalam berdiskusi.`
        },
        {
          id: 's_review_prasyarat',
          label: 'Pengulangan Singkat Materi Prasyarat (Scaffolding)',
          text: `Melakukan penguatan konsep prasyarat selama 10–15 menit di awal pertemuan (scaffolding) sebelum masuk ke materi inti yang lebih kompleks.`
        },
        {
          id: 's_evaluasi_modul',
          label: 'Refleksi Bulanan & Pemutakhiran Perangkat Ajar',
          text: `Melakukan evaluasi capaian pembelajaran bulanan untuk menyempurnakan Modul Ajar / RPP serta instrumen penilaian pada periode bulan berikutnya.`
        }
      ]
    };
  }, [profileKop.mapelTugasTambahan, draft.bulan, draft.tahun]);

  const toggleQuickPickOption = (
    field: 'uraianKegiatan' | 'kendala' | 'solusi',
    optionText: string
  ) => {
    setDraft((prev) => {
      const current = prev[field] || '';
      const lines = current
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
      const alreadyExists = lines.some(
        (line) => line === optionText || line === `- ${optionText}` || line.includes(optionText)
      );

      let nextValue = '';
      if (alreadyExists) {
        const remaining = lines.filter(
          (line) => !(line === optionText || line === `- ${optionText}` || line.includes(optionText))
        );
        nextValue = remaining.join('\n');
      } else {
        nextValue = [...lines, `- ${optionText}`].join('\n');
      }

      return {
        ...prev,
        [field]: nextValue
      };
    });
  };

  const renderDriveLinksEditor = (row: RhkRow, idx: number, compact = false) => {
    const extraLinks = Array.isArray(row.extraDriveLinks) ? row.extraDriveLinks : [];
    const primaryUrlValid = isValidHttpUrl(row.driveUrl || '');
    const primaryNormalized = normalizeDriveUrl(row.driveUrl || '');

    return (
      <div
        className={`${
          compact ? 'pt-2.5 border-t border-slate-200' : 'p-4 rounded-2xl border border-slate-200 bg-slate-50/70'
        } space-y-2.5`}
      >
        {!compact && (
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800">
                <span>Indikator #{idx + 1}</span>
                {getRowDriveLinks(row).length > 0 && (
                  <span className="text-[11px] font-bold text-emerald-700">
                    · {getRowDriveLinks(row).length} Link Drive terpasang
                  </span>
                )}
              </div>
              <p className="text-xs font-semibold text-slate-700 mt-0.5 leading-snug">
                {row.rhk || 'Indikator RHK belum diisi'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleAddExtraDriveLink(row.id)}
              className="px-2.5 py-1.5 rounded-lg bg-[#8dc63f] hover:bg-[#7bc025] text-white text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah Link</span>
            </button>
          </div>
        )}

        {compact && (
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-extrabold text-emerald-700 flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5" />
              <span>Link Bukti Dukung Google Drive</span>
            </label>
            <button
              type="button"
              onClick={() => handleAddExtraDriveLink(row.id)}
              className="text-[11px] font-bold text-emerald-700 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>Tambah Link Lain</span>
            </button>
          </div>
        )}

        {/* Primary Drive Link Row */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
          <div className="sm:col-span-4">
            <input
              type="text"
              value={row.driveLabel || ''}
              onChange={(e) => handleUpdateRhkRow(row.id, 'driveLabel', e.target.value)}
              placeholder="Label (mis. SKBM / Modul / Rekap)"
              className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-[11px] font-semibold text-slate-800 focus:border-emerald-600 outline-none"
            />
          </div>
          <div className="sm:col-span-8 flex items-center gap-1.5">
            <input
              type="url"
              value={row.driveUrl || ''}
              onChange={(e) => handleUpdateRhkRow(row.id, 'driveUrl', e.target.value)}
              placeholder="Tempel link Google Drive (https://drive.google.com/...)"
              className="flex-1 min-w-0 px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-[11px] font-medium text-slate-800 focus:border-emerald-600 outline-none"
            />
            {primaryUrlValid && (
              <a
                href={primaryNormalized}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shrink-0"
                title="Buka & Uji Link Google Drive"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Buka</span>
              </a>
            )}
            {(row.driveUrl || '').trim() !== '' && (
              <button
                type="button"
                onClick={() => handleUpdateRhkRow(row.id, 'driveUrl', '')}
                className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                title="Hapus Link"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Additional Drive Links for this indicator */}
        {extraLinks.map((extra, eIdx) => {
          const extraValid = isValidHttpUrl(extra.url);
          const extraNorm = normalizeDriveUrl(extra.url);
          return (
            <div key={extra.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center pt-1">
              <div className="sm:col-span-4">
                <input
                  type="text"
                  value={extra.label}
                  onChange={(e) =>
                    handleUpdateExtraDriveLink(row.id, extra.id, 'label', e.target.value)
                  }
                  placeholder={`Keterangan link #${eIdx + 2}`}
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-[11px] font-semibold text-slate-800 focus:border-emerald-600 outline-none"
                />
              </div>
              <div className="sm:col-span-8 flex items-center gap-1.5">
                <input
                  type="url"
                  value={extra.url}
                  onChange={(e) =>
                    handleUpdateExtraDriveLink(row.id, extra.id, 'url', e.target.value)
                  }
                  placeholder="Tempel link Google Drive tambahan..."
                  className="flex-1 min-w-0 px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-[11px] font-medium text-slate-800 focus:border-emerald-600 outline-none"
                />
                {extraValid && (
                  <a
                    href={extraNorm}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shrink-0"
                    title="Buka & Uji Link Google Drive"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Buka</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => handleRemoveExtraDriveLink(row.id, extra.id)}
                  className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                  title="Hapus Link Tambahan"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="min-h-full bg-slate-50 font-sans text-slate-800 print:bg-white">

      {/* Top Action & Header Bar (Uniform with My Kaguci App Theme, Hidden on Print) */}
      <div className="max-w-[1520px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6 lg:pt-8 space-y-4 print:hidden">
        <div className="bg-white rounded-[2rem] border-2 border-slate-300 shadow-sm p-4 sm:p-6 space-y-4">
          {/* Title Row */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition-colors shrink-0 cursor-pointer"
                  title="Kembali ke Beranda"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
              )}
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 border-2 border-emerald-200 flex items-center justify-center shrink-0">
                <Award className="w-6 h-6 text-[#8dc63f]" />
              </div>
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl lg:text-3xl font-black tracking-tight text-slate-800 truncate">
                  IKI Bulanan ASN Jawa Barat
                </h1>
                {lastSavedNotice && (
                  <p className="text-xs text-emerald-700 font-bold mt-0.5 truncate">
                    {lastSavedNotice}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Primary Toolbar Controls: Symmetrical, Equal-Height Grid */}
          <div className="bg-slate-100 p-2 rounded-2xl border-2 border-slate-200 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 items-stretch">
            <button
              type="button"
              onClick={() => setViewMode('editor')}
              className={`w-full h-11 px-2.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer border ${
                viewMode === 'editor'
                  ? 'bg-[#8dc63f] text-white border-[#8dc63f] shadow-md shadow-[#8dc63f]/30'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5 shrink-0" />
              <span>Editor</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`hidden lg:flex w-full h-11 px-2.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer border ${
                viewMode === 'split'
                  ? 'bg-[#8dc63f] text-white border-[#8dc63f] shadow-md shadow-[#8dc63f]/30'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Columns className="w-3.5 h-3.5 shrink-0" />
              <span>Split</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`w-full h-11 px-2.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer border ${
                viewMode === 'preview'
                  ? 'bg-[#8dc63f] text-white border-[#8dc63f] shadow-md shadow-[#8dc63f]/30'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Eye className="w-3.5 h-3.5 shrink-0" />
              <span>Pratinjau A4</span>
            </button>

            <button
              type="button"
              disabled={isSavingDraft}
              onClick={handleSaveDraft}
              className="w-full h-11 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-[11px] sm:text-xs transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
            >
              {isSavingDraft ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Save className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isSavingDraft ? 'Menyimpan...' : 'Simpan Draft'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSavedDraftsModal(true);
                fetchSavedDraftsFromFirebase(false);
              }}
              className="w-full h-11 px-2.5 rounded-xl bg-white hover:bg-emerald-50 text-emerald-700 font-bold text-[11px] sm:text-xs transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer border border-emerald-200"
            >
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
              <span>Draft ({savedFirebaseDrafts.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setShowResetConfirmModal(true)}
              className="w-full h-11 px-2.5 rounded-xl bg-white hover:bg-rose-50 text-rose-600 font-bold text-[11px] sm:text-xs transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer border border-rose-200"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>Reset Form</span>
            </button>

            <button
              type="button"
              onClick={() => handlePrintOrSavePdf('print')}
              className="w-full h-11 px-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-[11px] sm:text-xs transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span>Cetak</span>
            </button>

            <button
              type="button"
              onClick={() => handlePrintOrSavePdf('save')}
              className="w-full h-11 px-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-[11px] sm:text-xs transition-colors flex items-center justify-center gap-1.5 shadow-xs whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Simpan PDF</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Workspace */}
      <div className="max-w-[1520px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 print:p-0 print:max-w-none">
        {storageWarning && (
          <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold print:hidden">
            {storageWarning}
          </div>
        )}

        <div
          className={`grid gap-6 items-start print:block ${
            viewMode === 'split' ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'
          }`}
        >
          {/* LEFT PANEL: WORKFLOW FORM EDITOR (Hidden on Print) */}
          <div
            className={`print:hidden space-y-5 ${
              viewMode === 'preview'
                ? 'hidden'
                : viewMode === 'split'
                ? 'lg:col-span-5 xl:col-span-5'
                : 'max-w-4xl mx-auto w-full'
            }`}
          >
            {/* 3-Step Workflow Tabs: Aligned, Equal-Height, Crisp & Complete Labels */}
            <div className="bg-slate-100 rounded-2xl border-2 border-slate-200 p-2 grid grid-cols-3 gap-2 items-stretch shadow-sm">
              <button
                type="button"
                onClick={() => setActiveEditorTab('profil')}
                className={`w-full h-full min-h-[70px] py-2.5 px-2 sm:px-3 rounded-xl transition-all flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer border ${
                  activeEditorTab === 'profil'
                    ? 'bg-[#8dc63f] text-white border-[#8dc63f] shadow-md shadow-[#8dc63f]/30'
                    : 'bg-white text-slate-600 border-slate-200/80 hover:border-emerald-300 hover:text-slate-900'
                }`}
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span
                    className={`w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center ${
                      activeEditorTab === 'profil'
                        ? 'bg-white/25 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    1
                  </span>
                  <Building2 className="w-4 h-4 shrink-0" />
                </div>
                <span className="text-[11px] sm:text-xs font-extrabold leading-tight">
                  Profil Pengguna &amp; Kop Surat
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveEditorTab('laporan')}
                className={`w-full h-full min-h-[70px] py-2.5 px-2 sm:px-3 rounded-xl transition-all flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer border ${
                  activeEditorTab === 'laporan'
                    ? 'bg-[#8dc63f] text-white border-[#8dc63f] shadow-md shadow-[#8dc63f]/30'
                    : 'bg-white text-slate-600 border-slate-200/80 hover:border-emerald-300 hover:text-slate-900'
                }`}
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span
                    className={`w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center ${
                      activeEditorTab === 'laporan'
                        ? 'bg-white/25 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    2
                  </span>
                  <ClipboardList className="w-4 h-4 shrink-0" />
                </div>
                <span className="text-[11px] sm:text-xs font-extrabold leading-tight">
                  Laporan IKI Bulanan
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveEditorTab('bukti')}
                className={`w-full h-full min-h-[70px] py-2.5 px-2 sm:px-3 rounded-xl transition-all flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer border ${
                  activeEditorTab === 'bukti'
                    ? 'bg-[#8dc63f] text-white border-[#8dc63f] shadow-md shadow-[#8dc63f]/30'
                    : 'bg-white text-slate-600 border-slate-200/80 hover:border-emerald-300 hover:text-slate-900'
                }`}
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span
                    className={`w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center ${
                      activeEditorTab === 'bukti'
                        ? 'bg-white/25 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    3
                  </span>
                  <Link2 className="w-4 h-4 shrink-0" />
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none ${
                      activeEditorTab === 'bukti'
                        ? 'bg-white text-emerald-700'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {totalDriveLinksCount}
                  </span>
                </div>
                <span className="text-[11px] sm:text-xs font-extrabold leading-tight">
                  Bukti Lampiran Link Drive
                </span>
              </button>
            </div>

            {/* TAB 1: PENGATURAN PROFIL & KOP INSTANSI */}
            {activeEditorTab === 'profil' && (
              <div className="bg-white rounded-2xl border-2 border-slate-300 p-5 sm:p-6 space-y-6 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
                  <div>
                    <h2 className="text-lg font-bold text-slate-800 tracking-tight">
                      Pengaturan Profil &amp; Kop Instansi
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {isProfileLocked
                        ? 'Data tersimpan permanen dan terkunci. Klik Edit untuk mengubah data.'
                        : 'Klik Simpan untuk mengunci input dan menyimpan permanen ke Firebase.'}
                    </p>
                    {profileCloudStatus && (
                      <p className="text-[11px] font-bold text-emerald-700 mt-1 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{profileCloudStatus}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-[11px] font-bold flex items-center gap-1 mr-1 ${
                        isProfileLocked ? 'text-emerald-700' : 'text-amber-600'
                      }`}
                    >
                      {isProfileLocked ? (
                        <>
                          <Lock className="w-3.5 h-3.5" />
                          <span>Terkunci</span>
                        </>
                      ) : (
                        <>
                          <Unlock className="w-3.5 h-3.5" />
                          <span>Mode Edit</span>
                        </>
                      )}
                    </span>

                    <button
                      type="button"
                      onClick={handleEditProfileKop}
                      disabled={!isProfileLocked || isSavingProfile}
                      className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors flex items-center gap-1.5 border cursor-pointer ${
                        isProfileLocked
                          ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300'
                          : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                      }`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleSaveProfileKop}
                      disabled={isProfileLocked || isSavingProfile}
                      className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-colors flex items-center gap-1.5 shadow-xs cursor-pointer ${
                        !isProfileLocked
                          ? 'bg-[#8dc63f] hover:bg-[#7bc025] text-white'
                          : 'bg-slate-200 text-slate-500 cursor-not-allowed shadow-none'
                      }`}
                    >
                      {isSavingProfile ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>{isSavingProfile ? 'Menyimpan...' : 'Simpan'}</span>
                    </button>
                  </div>
                </div>

                {/* Data Instansi & Pilihan Kop Surat */}
                <div className="space-y-4">
                  <h3 className="text-xs font-extrabold text-emerald-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-[#8dc63f]" />
                    <span>A. Kop Surat &amp; Data Instansi</span>
                  </h3>

                  {/* Selector Kop Surat Resmi Bawaan vs Kop Kustom */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={isProfileLocked}
                      onClick={() => setProfileKop((p) => ({ ...p, useCustomKop: false }))}
                      className={`p-3 rounded-xl border-2 text-left transition-colors ${
                        isProfileLocked ? 'opacity-75 cursor-not-allowed' : 'cursor-pointer'
                      } ${
                        !profileKop.useCustomKop
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <p className="text-xs font-extrabold">Kop Surat Resmi Sekolah (Bawaan)</p>
                      <p
                        className={`text-[11px] mt-0.5 ${
                          !profileKop.useCustomKop ? 'text-emerald-50' : 'text-slate-500'
                        }`}
                      >
                        Menggunakan Kop Surat yang sudah ada di aplikasi.
                      </p>
                    </button>
                    <button
                      type="button"
                      disabled={isProfileLocked}
                      onClick={() => setProfileKop((p) => ({ ...p, useCustomKop: true }))}
                      className={`p-3 rounded-xl border-2 text-left transition-colors ${
                        isProfileLocked ? 'opacity-75 cursor-not-allowed' : 'cursor-pointer'
                      } ${
                        profileKop.useCustomKop
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <p className="text-xs font-extrabold">Kop Surat Kustom (Edit Manual)</p>
                      <p
                        className={`text-[11px] mt-0.5 ${
                          profileKop.useCustomKop ? 'text-emerald-50' : 'text-slate-500'
                        }`}
                      >
                        Ubah teks instansi &amp; upload logo Pemprov/Sekolah sendiri.
                      </p>
                    </button>
                  </div>

                  {!profileKop.useCustomKop ? (
                    <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                      <p className="text-[11px] font-bold text-slate-600">
                        Pratinjau Kop Surat Resmi yang Digunakan:
                      </p>
                      <div className="bg-white p-2 rounded-lg border border-slate-200">
                        <img
                          src={kopSuratBase64}
                          alt="Kop Surat Resmi Sekolah"
                          className="w-full h-auto object-contain"
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div className="space-y-1">
                          <label className="text-xs font-bold text-slate-700">
                            Cabang Dinas Pendidikan Wilayah
                          </label>
                          <input
                            type="text"
                            disabled={isProfileLocked}
                            value={profileKop.cabangDinas}
                            onChange={(e) =>
                              setProfileKop((p) => ({ ...p, cabangDinas: e.target.value }))
                            }
                            placeholder="Contoh: Wilayah VI"
                            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-bold text-slate-700">
                            Nama Unit Kerja / Sekolah
                          </label>
                          <input
                            type="text"
                            disabled={isProfileLocked}
                            value={profileKop.namaSekolah}
                            onChange={(e) =>
                              setProfileKop((p) => ({ ...p, namaSekolah: e.target.value }))
                            }
                            placeholder="Contoh: SMA Negeri 1 Cililin"
                            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700">
                          Alamat Lengkap Instansi
                        </label>
                        <input
                          type="text"
                          disabled={isProfileLocked}
                          value={profileKop.alamatSekolah}
                          onChange={(e) =>
                            setProfileKop((p) => ({ ...p, alamatSekolah: e.target.value }))
                          }
                          placeholder="Jalan, Kecamatan, Kabupaten/Kota, Kode Pos"
                          className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700">
                          Telepon / Website / Email
                        </label>
                        <input
                          type="text"
                          disabled={isProfileLocked}
                          value={profileKop.kontakSekolah}
                          onChange={(e) =>
                            setProfileKop((p) => ({ ...p, kontakSekolah: e.target.value }))
                          }
                          placeholder="Telp. ... | Email: ..."
                          className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                        />
                      </div>

                      {/* Upload Logo Pemprov & Logo Sekolah */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-700">Logo Pemprov Jabar</span>
                            {profileKop.logoPemprov && !isProfileLocked && (
                              <button
                                type="button"
                                onClick={() => setProfileKop((p) => ({ ...p, logoPemprov: '' }))}
                                className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-lg border border-slate-300 bg-white flex items-center justify-center overflow-hidden shrink-0">
                              {profileKop.logoPemprov ? (
                                <img
                                  src={profileKop.logoPemprov}
                                  alt="Logo Pemprov Jabar"
                                  className="w-full h-full object-contain"
                                />
                              ) : (
                                <Building2 className="w-5 h-5 text-slate-400" />
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={isProfileLocked}
                              onClick={() => pemprovLogoInputRef.current?.click()}
                              className="flex-1 py-2 px-3 rounded-lg bg-white border border-slate-300 hover:border-emerald-600 text-xs font-bold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed"
                            >
                              <Upload className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Upload Logo</span>
                            </button>
                            <input
                              ref={pemprovLogoInputRef}
                              type="file"
                              disabled={isProfileLocked}
                              accept="image/png, image/jpeg"
                              onChange={(e) => handleUploadLogo(e, 'logoPemprov')}
                              className="hidden"
                            />
                          </div>
                        </div>

                        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-700">Logo Sekolah</span>
                            {profileKop.logoSekolah && !isProfileLocked && (
                              <button
                                type="button"
                                onClick={() => setProfileKop((p) => ({ ...p, logoSekolah: '' }))}
                                className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-lg border border-slate-300 bg-white flex items-center justify-center overflow-hidden shrink-0">
                              {profileKop.logoSekolah ? (
                                <img
                                  src={profileKop.logoSekolah}
                                  alt="Logo Sekolah"
                                  className="w-full h-full object-contain"
                                />
                              ) : (
                                <Award className="w-5 h-5 text-slate-400" />
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={isProfileLocked}
                              onClick={() => sekolahLogoInputRef.current?.click()}
                              className="flex-1 py-2 px-3 rounded-lg bg-white border border-slate-300 hover:border-emerald-600 text-xs font-bold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed"
                            >
                              <Upload className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Upload Logo</span>
                            </button>
                            <input
                              ref={sekolahLogoInputRef}
                              type="file"
                              disabled={isProfileLocked}
                              accept="image/png, image/jpeg"
                              onChange={(e) => handleUploadLogo(e, 'logoSekolah')}
                              className="hidden"
                            />
                          </div>
                        </div>
                      </div>
                    </>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        Unit Kerja (Untuk Tabel Identitas)
                      </label>
                      <input
                        type="text"
                        disabled={isProfileLocked}
                        value={profileKop.namaSekolah}
                        onChange={(e) =>
                          setProfileKop((p) => ({ ...p, namaSekolah: e.target.value }))
                        }
                        placeholder="SMA Negeri 1 Cililin"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        Cabang Dinas Pendidikan
                      </label>
                      <input
                        type="text"
                        disabled={isProfileLocked}
                        value={profileKop.cabangDinas}
                        onChange={(e) =>
                          setProfileKop((p) => ({ ...p, cabangDinas: e.target.value }))
                        }
                        placeholder="Wilayah VI"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                      />
                    </div>
                  </div>
                </div>

                {/* Data Pegawai */}
                <div className="space-y-4 pt-4 border-t border-slate-200">
                  <h3 className="text-xs font-extrabold text-emerald-700 uppercase tracking-wider flex items-center gap-1.5">
                    <UserCheck className="w-4 h-4 text-[#8dc63f]" />
                    <span>B. Data Pegawai ASN Pelapor</span>
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">Nama Lengkap &amp; Gelar</label>
                      <input
                        type="text"
                        disabled={isProfileLocked}
                        value={profileKop.namaPegawai}
                        onChange={(e) => setProfileKop((p) => ({ ...p, namaPegawai: e.target.value }))}
                        placeholder="Contoh: Agan Parta, S.Kom."
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">NIP / NI PPPK</label>
                      <input
                        type="text"
                        disabled={isProfileLocked}
                        value={profileKop.nipPegawai}
                        onChange={(e) => setProfileKop((p) => ({ ...p, nipPegawai: e.target.value }))}
                        placeholder="Contoh: 198501012010011001"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 font-mono tabular-nums focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">Pangkat / Golongan</label>
                      <input
                        type="text"
                        disabled={isProfileLocked}
                        list="pangkat-golongan-list"
                        value={profileKop.pangkatGolongan}
                        onChange={(e) =>
                          setProfileKop((p) => ({ ...p, pangkatGolongan: e.target.value }))
                        }
                        placeholder="Contoh: Penata / III.c"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                      />
                      <datalist id="pangkat-golongan-list">
                        <option value="Penata Muda / III.a" />
                        <option value="Penata Muda Tk. I / III.b" />
                        <option value="Penata / III.c" />
                        <option value="Penata Tk. I / III.d" />
                        <option value="Pembina / IV.a" />
                        <option value="Pembina Tk. I / IV.b" />
                        <option value="Ahli Pertama / Gol. IX (PPPK)" />
                        <option value="Ahli Muda / Gol. X (PPPK)" />
                      </datalist>
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">Jabatan</label>
                      <select
                        disabled={isProfileLocked}
                        value={profileKop.jabatan}
                        onChange={(e) =>
                          setProfileKop((p) => ({
                            ...p,
                            jabatan: e.target.value as IkiProfileKop['jabatan']
                          }))
                        }
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                      >
                        {JABATAN_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">
                      Mata Pelajaran / Tugas Tambahan
                    </label>
                    <input
                      type="text"
                      disabled={isProfileLocked}
                      value={profileKop.mapelTugasTambahan}
                      onChange={(e) =>
                        setProfileKop((p) => ({ ...p, mapelTugasTambahan: e.target.value }))
                      }
                      placeholder="Contoh: Informatika / Wali Kelas XI"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                    />
                  </div>
                </div>

                {/* Data Atasan Penilai */}
                <div className="space-y-4 pt-4 border-t border-slate-200">
                  <h3 className="text-xs font-extrabold text-emerald-700 uppercase tracking-wider flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-amber-500" />
                    <span>C. Data Atasan Penilai &amp; Pengesahan</span>
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        Nama Lengkap &amp; Gelar Kepala Sekolah / Atasan
                      </label>
                      <input
                        type="text"
                        disabled={isProfileLocked}
                        value={profileKop.namaAtasan}
                        onChange={(e) => setProfileKop((p) => ({ ...p, namaAtasan: e.target.value }))}
                        placeholder="Nama lengkap & gelar atasan"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">NIP Atasan</label>
                      <input
                        type="text"
                        disabled={isProfileLocked}
                        value={profileKop.nipAtasan}
                        onChange={(e) => setProfileKop((p) => ({ ...p, nipAtasan: e.target.value }))}
                        placeholder="NIP Kepala Sekolah / Atasan"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 font-mono tabular-nums focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">Jabatan Atasan</label>
                      <input
                        type="text"
                        disabled={isProfileLocked}
                        value={profileKop.jabatanAtasan}
                        onChange={(e) =>
                          setProfileKop((p) => ({ ...p, jabatanAtasan: e.target.value }))
                        }
                        placeholder="Contoh: Kepala Sekolah"
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700">Kota</label>
                        <input
                          type="text"
                          disabled={isProfileLocked}
                          value={profileKop.kotaTtd}
                          onChange={(e) => setProfileKop((p) => ({ ...p, kotaTtd: e.target.value }))}
                          placeholder="Cililin"
                          className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700">Tanggal TTD</label>
                        <input
                          type="text"
                          disabled={isProfileLocked}
                          value={profileKop.tanggalTtd}
                          onChange={(e) =>
                            setProfileKop((p) => ({ ...p, tanggalTtd: e.target.value }))
                          }
                          placeholder="30 November 2026"
                          className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* D. UPLOAD TANDA TANGAN & STEMPEL SEKOLAH */}
                <div className="space-y-4 pt-4 border-t border-slate-200">
                  <h3 className="text-xs font-extrabold text-emerald-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Award className="w-4 h-4 text-[#8dc63f]" />
                    <span>D. Berkas Tanda Tangan &amp; Stempel Sekolah (Opsional untuk Cetak PDF)</span>
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {/* Tanda Tangan Kepala Sekolah (Admin Only) */}
                    <div className={`p-3.5 rounded-xl border space-y-2.5 ${isAdmin ? 'border-slate-200 bg-slate-50/70' : 'border-slate-200 bg-slate-100/80 opacity-85'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-700 flex items-center gap-1">
                          {!isAdmin && <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
                          <span>Tandatangan Kepala Sekolah</span>
                        </span>
                        {isAdmin ? (
                          profileKop.kepalaSignatureUrl && !isProfileLocked && (
                            <button
                              type="button"
                              onClick={() => setProfileKop((p) => ({ ...p, kepalaSignatureUrl: '' }))}
                              className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                            >
                              Hapus
                            </button>
                          )
                        ) : (
                          <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded border border-amber-200">
                            Khusus Admin
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="w-16 h-12 rounded-lg border border-slate-300 bg-white flex items-center justify-center overflow-hidden shrink-0">
                          {profileKop.kepalaSignatureUrl ? (
                            <img
                              src={profileKop.kepalaSignatureUrl}
                              alt="TTD Kepala Sekolah"
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <FileText className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={!isAdmin || isProfileLocked}
                          onClick={() => kepalaSigInputRef.current?.click()}
                          className="flex-1 py-2 px-3 rounded-lg bg-white border border-slate-300 hover:border-emerald-600 text-xs font-bold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer disabled:bg-slate-200/70 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed"
                        >
                          <Upload className="w-3.5 h-3.5 text-emerald-600" />
                          <span>{isAdmin ? 'Upload TTD' : 'Terkunci'}</span>
                        </button>
                        <input
                          ref={kepalaSigInputRef}
                          type="file"
                          disabled={!isAdmin || isProfileLocked}
                          accept="image/png, image/jpeg"
                          onChange={(e) => handleUploadSignatureOrStamp(e, 'kepalaSignatureUrl')}
                          className="hidden"
                        />
                      </div>
                      {!isAdmin && (
                        <p className="text-[10px] text-slate-500 font-medium leading-tight">
                          Hanya dapat diisi atau diubah oleh Admin.
                        </p>
                      )}
                    </div>

                    {/* Stempel Sekolah (Admin Only) */}
                    <div className={`p-3.5 rounded-xl border space-y-2.5 ${isAdmin ? 'border-slate-200 bg-slate-50/70' : 'border-slate-200 bg-slate-100/80 opacity-85'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-700 flex items-center gap-1">
                          {!isAdmin && <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
                          <span>Stempel Sekolah / Unit Kerja</span>
                        </span>
                        {isAdmin ? (
                          profileKop.schoolStampUrl && !isProfileLocked && (
                            <button
                              type="button"
                              onClick={() => setProfileKop((p) => ({ ...p, schoolStampUrl: '' }))}
                              className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                            >
                              Hapus
                            </button>
                          )
                        ) : (
                          <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded border border-amber-200">
                            Khusus Admin
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="w-16 h-12 rounded-lg border border-slate-300 bg-white flex items-center justify-center overflow-hidden shrink-0">
                          {profileKop.schoolStampUrl ? (
                            <img
                              src={profileKop.schoolStampUrl}
                              alt="Stempel Sekolah"
                              className="w-full h-full object-contain mix-blend-multiply"
                            />
                          ) : (
                            <Building2 className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={!isAdmin || isProfileLocked}
                          onClick={() => schoolStampInputRef.current?.click()}
                          className="flex-1 py-2 px-3 rounded-lg bg-white border border-slate-300 hover:border-emerald-600 text-xs font-bold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer disabled:bg-slate-200/70 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed"
                        >
                          <Upload className="w-3.5 h-3.5 text-emerald-600" />
                          <span>{isAdmin ? 'Upload Stempel' : 'Terkunci'}</span>
                        </button>
                        <input
                          ref={schoolStampInputRef}
                          type="file"
                          disabled={!isAdmin || isProfileLocked}
                          accept="image/png, image/jpeg"
                          onChange={(e) => handleUploadSignatureOrStamp(e, 'schoolStampUrl')}
                          className="hidden"
                        />
                      </div>
                      {!isAdmin && (
                        <p className="text-[10px] text-slate-500 font-medium leading-tight">
                          Hanya dapat diisi atau diubah oleh Admin.
                        </p>
                      )}
                    </div>

                    {/* Tanda Tangan Guru Mapel / Wali Kelas (Upload Sendiri) */}
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-700">TTD Guru Mapel / Wali Kelas</span>
                        {profileKop.pegawaiSignatureUrl && (
                          <button
                            type="button"
                            onClick={async () => {
                              setProfileKop((p) => ({ ...p, pegawaiSignatureUrl: '' }));
                              onPegawaiSignatureUpdated?.('');
                              const uid = activeAuth?.currentUser?.uid;
                              await savePegawaiSignatureToFirestore(activeDb, uid, '');
                              if (activeDb && uid && !isFirestoreQuotaBlocked()) {
                                setDoc(
                                  doc(activeDb, 'iki_profiles', uid),
                                  { pegawaiSignatureUrl: '', updatedAt: new Date().toISOString() },
                                  { merge: true }
                                ).catch(() => {});
                              }
                              showToast?.('TTD Guru Mapel / Wali Kelas dihapus.', 'info');
                            }}
                            className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                          >
                            Hapus
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="w-16 h-12 rounded-lg border border-slate-300 bg-white flex items-center justify-center overflow-hidden shrink-0">
                          {profileKop.pegawaiSignatureUrl ? (
                            <img
                              src={profileKop.pegawaiSignatureUrl}
                              alt="TTD Guru Mapel / Wali Kelas"
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <UserCheck className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => pegawaiSigInputRef.current?.click()}
                          className="flex-1 py-2 px-3 rounded-lg bg-white border border-slate-300 hover:border-emerald-600 text-xs font-bold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5 text-emerald-600" />
                          <span>{profileKop.pegawaiSignatureUrl ? 'Ganti TTD' : 'Upload TTD'}</span>
                        </button>
                        <input
                          ref={pegawaiSigInputRef}
                          type="file"
                          accept="image/png, image/jpeg"
                          onChange={(e) => handleUploadSignatureOrStamp(e, 'pegawaiSignatureUrl')}
                          className="hidden"
                        />
                      </div>
                      <p className="text-[10px] text-slate-500 font-medium leading-tight">
                        Dapat diunggah langsung oleh Guru Mapel / Wali Kelas &amp; tersimpan otomatis.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Bottom Action Footer: Edit & Simpan Permanen ke Firebase */}
                <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-[11px] font-medium text-slate-500">
                    {isProfileLocked
                      ? 'Input dalam kondisi terkunci agar data profil & kop tetap aman.'
                      : 'Pastikan seluruh data Profil & Kop sudah sesuai sebelum menekan Simpan.'}
                  </p>
                  <div className="flex items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleEditProfileKop}
                      disabled={!isProfileLocked || isSavingProfile}
                      className={`px-4 py-2.5 rounded-xl text-xs font-extrabold transition-colors flex items-center gap-1.5 border cursor-pointer ${
                        isProfileLocked
                          ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300'
                          : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                      }`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit Profil &amp; Kop</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleSaveProfileKop}
                      disabled={isProfileLocked || isSavingProfile}
                      className={`px-5 py-2.5 rounded-xl text-xs font-extrabold transition-colors flex items-center gap-1.5 shadow-sm cursor-pointer ${
                        !isProfileLocked
                          ? 'bg-[#8dc63f] hover:bg-[#7bc025] text-white'
                          : 'bg-slate-200 text-slate-500 cursor-not-allowed shadow-none'
                      }`}
                    >
                      {isSavingProfile ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>{isSavingProfile ? 'Menyimpan...' : 'Simpan Permanen'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: FORM INPUT LAPORAN IKI BULANAN */}
            {activeEditorTab === 'laporan' && (
              <div className="bg-white rounded-2xl border-2 border-slate-300 p-5 sm:p-6 space-y-6 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
                  <div>
                    <h2 className="text-lg font-bold text-slate-800 tracking-tight">
                      Form Input Laporan IKI Bulanan
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Data Presensi &amp; Input Nilai Siswa otomatis masuk ke Matriks RHK &amp; IKI.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleFillAutoTemplate}
                    className="px-3.5 py-2 rounded-xl bg-[#8dc63f] hover:bg-[#7bc025] text-white text-xs font-extrabold transition-colors flex items-center justify-center gap-1.5 shadow-xs whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 text-white" />
                    <span>Isi Template Otomatis</span>
                  </button>
                </div>

                {/* Periode Bulan & Tahun */}
                <div className="grid grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Periode Bulan</label>
                    <select
                      value={draft.bulan}
                      onChange={(e) => setDraft((p) => ({ ...p, bulan: e.target.value }))}
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:border-emerald-600 focus:bg-white outline-none"
                    >
                      {MONTHS_ID.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">Tahun</label>
                    <select
                      value={draft.tahun}
                      onChange={(e) => setDraft((p) => ({ ...p, tahun: e.target.value }))}
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 tabular-nums focus:border-emerald-600 focus:bg-white outline-none"
                    >
                      {yearOptions.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Firebase Cloud Draft Status & Quick Load Bar */}
                {(() => {
                  const uid = activeAuth?.currentUser?.uid;
                  const targetDocId = uid ? getDraftDocId(uid, draft.tahun, draft.bulan) : '';
                  const matchingCloudDraft = targetDocId
                    ? savedFirebaseDrafts.find((d) => d.id === targetDocId)
                    : undefined;
                  return (
                    <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Cloud className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold text-slate-800">
                            {matchingCloudDraft
                              ? `Draft ${draft.bulan} ${draft.tahun} Tersimpan di Firebase`
                              : 'Penyimpanan Draft Permanen Firebase'}
                          </p>
                          <p className="text-[11px] text-slate-600 leading-snug">
                            {matchingCloudDraft
                              ? `Terakhir disimpan: ${
                                  matchingCloudDraft.savedAt ||
                                  formatIndoTimestampLabel(matchingCloudDraft.updatedAt)
                                }.`
                              : 'Klik "Simpan Draft" untuk menyimpan permanen ke Firebase agar bisa diambil & diedit kapan saja.'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {matchingCloudDraft && (
                          <button
                            type="button"
                            onClick={() => handleLoadDraftFromFirebase(matchingCloudDraft)}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Muat Draft Ini</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setShowSavedDraftsModal(true);
                            fetchSavedDraftsFromFirebase(false);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Semua Draft ({savedFirebaseDrafts.length})</span>
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* Live Summary Card: Data Aplikasi (Presensi, Nilai, Modul Ajar, SKBM) */}
                <div className="p-4 rounded-2xl border border-emerald-200 bg-slate-50 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                        <RefreshCw className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Integrasi Data Aplikasi ({draft.bulan} {draft.tahun})</span>
                      </p>
                      <p className="text-[10.5px] text-slate-500 mt-0.5">
                        Terhubung ke {classList.length} kelas &amp; {students.length} siswa terdaftar
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSyncAppDataToMatrix}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Sinkronkan ke Matriks RHK</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-sky-700">
                        <Users className="w-3.5 h-3.5" />
                        <span>Presensi Siswa</span>
                      </div>
                      <p className="text-sm font-black text-slate-900 tabular-nums">
                        {appMetrics.attendanceRate}% Hadir
                      </p>
                      <p className="text-[10.5px] text-slate-500 leading-tight">
                        {appMetrics.monthlySessionsCount} pertemuan ({appMetrics.hadirEffective}/{appMetrics.totalAttendanceRecords} catatan)
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700">
                          <GraduationCap className="w-3.5 h-3.5" />
                          <span>Input Nilai Siswa</span>
                        </div>
                      </div>
                      <p className="text-sm font-black text-slate-900 tabular-nums">
                        {appMetrics.gradeCompletenessPct}% Terinput
                      </p>
                      <p className="text-[10.5px] text-slate-500 leading-tight">
                        {appMetrics.assignmentsCount} tugas/evaluasi · Rata-rata: {appMetrics.avgGradeScore}
                      </p>
                    </div>
                  </div>

                  {/* Sumber Filter Nilai + Quick Status File SKBM & Modul Ajar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200">
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <span className="font-bold text-slate-600">Cakupan Nilai:</span>
                      <select
                        value={draft.gradeScope}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            gradeScope: e.target.value as IkiMonthlyDraft['gradeScope']
                          }))
                        }
                        className="px-2 py-1 rounded-lg bg-white border border-slate-300 text-[11px] font-bold text-slate-800 outline-none focus:border-emerald-600"
                      >
                        <option value="auto">
                          Otomatis ({appMetrics.monthlyAssignmentsCount > 0 ? 'Bulan Terpilih' : 'Semua Data Nilai'})
                        </option>
                        <option value="month">
                          Khusus Bulan {draft.bulan} ({appMetrics.monthlyAssignmentsCount})
                        </option>
                        <option value="all">
                          Semua Data Input Nilai ({appMetrics.overallAssignmentsCount})
                        </option>
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveEditorTab('bukti')}
                      className="text-[11px] font-extrabold text-emerald-700 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Link2 className="w-3 h-3" />
                      <span>Kelola Link Drive Bukti ({totalDriveLinksCount} terlampir)</span>
                    </button>
                  </div>
                </div>

                {/* Tabel Dinamis RHK & IKI */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-extrabold text-emerald-700 uppercase tracking-wider">
                        Matriks Rencana Hasil Kerja (RHK) &amp; IKI
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Rata-rata capaian saat ini:{' '}
                        <span className="font-extrabold text-emerald-700 tabular-nums">{averageCapaian}%</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddRhkRow}
                      className="px-3 py-1.5 rounded-lg bg-[#8dc63f] hover:bg-[#7bc025] text-white text-xs font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tambah Baris</span>
                    </button>
                  </div>

                  <div className="space-y-3">
                    {draft.rhkRows.map((row, idx) => {
                      const pct = getRowPercentage(row);
                      const sourceLabel =
                        row.sourceKey === 'presensi'
                          ? 'Tersinkron Presensi Aplikasi'
                          : row.sourceKey === 'nilai'
                          ? 'Tersinkron Input Nilai Siswa'
                          : row.sourceKey === 'modul'
                          ? 'Terkait Modul Ajar / RPP'
                          : row.sourceKey === 'skbm'
                          ? 'Terkait SKBM Mengajar'
                          : '';

                      return (
                        <div
                          key={row.id}
                          className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-extrabold text-slate-800">
                                Indikator #{idx + 1}
                              </span>
                              {sourceLabel && (
                                <span className="text-[10px] font-bold text-emerald-700">
                                  · {sourceLabel}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-3">
                              <span
                                className={`text-xs font-extrabold tabular-nums ${
                                  pct >= 100
                                    ? 'text-emerald-700'
                                    : pct >= 75
                                    ? 'text-amber-600'
                                    : 'text-rose-600'
                                }`}
                              >
                                Capaian: {pct}%
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRemoveRhkRow(row.id)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                title="Hapus Baris RHK/IKI"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <div className="space-y-2">
                            <div>
                              <label className="text-[11px] font-bold text-slate-600">Uraian RHK</label>
                              <textarea
                                rows={2}
                                value={row.rhk}
                                onChange={(e) => handleUpdateRhkRow(row.id, 'rhk', e.target.value)}
                                placeholder="Tuliskan Rencana Hasil Kerja..."
                                className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-800 focus:border-emerald-600 outline-none resize-y"
                              />
                            </div>
                            <div>
                              <label className="text-[11px] font-bold text-slate-600">
                                Indikator Kinerja Individu (IKI)
                              </label>
                              <textarea
                                rows={2}
                                value={row.iki}
                                onChange={(e) => handleUpdateRhkRow(row.id, 'iki', e.target.value)}
                                placeholder="Tuliskan ukuran keberhasilan / indikator..."
                                className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-800 focus:border-emerald-600 outline-none resize-y"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-2.5">
                            <div>
                              <label className="text-[11px] font-bold text-slate-600">Satuan</label>
                              <select
                                value={row.satuan}
                                onChange={(e) =>
                                  handleUpdateRhkRow(
                                    row.id,
                                    'satuan',
                                    e.target.value as RhkRow['satuan']
                                  )
                                }
                                className="mt-1 w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 focus:border-emerald-600 outline-none"
                              >
                                {SATUAN_OPTIONS.map((s) => (
                                  <option key={s} value={s}>
                                    {s}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="text-[11px] font-bold text-slate-600">Target</label>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={row.target}
                                onChange={(e) =>
                                  handleUpdateRhkRow(
                                    row.id,
                                    'target',
                                    e.target.value === '' ? '' : Number(e.target.value)
                                  )
                                }
                                className="mt-1 w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 tabular-nums focus:border-emerald-600 outline-none"
                              />
                            </div>
                            <div>
                              <label className="text-[11px] font-bold text-slate-600">Realisasi</label>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={row.realisasi}
                                onChange={(e) =>
                                  handleUpdateRhkRow(
                                    row.id,
                                    'realisasi',
                                    e.target.value === '' ? '' : Number(e.target.value)
                                  )
                                }
                                className="mt-1 w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 tabular-nums focus:border-emerald-600 outline-none"
                              />
                            </div>
                          </div>

                          {/* Inline Google Drive Link Input per Indicator */}
                          {renderDriveLinksEditor(row, idx, true)}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Form Narasi Pelaksanaan Kegiatan */}
                <div className="space-y-5 pt-4 border-t border-slate-200">
                  <div>
                    <h3 className="text-xs font-extrabold text-emerald-700 uppercase tracking-wider">
                      Narasi Pelaksanaan, Kendala &amp; Solusi
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Klik opsi cepat guru mata pelajaran di bawah untuk menambahkan/menghapus poin otomatis, atau ketik/edit manual langsung pada kotak teks.
                    </p>
                  </div>

                  {(
                    [
                      {
                        key: 'uraian' as const,
                        field: 'uraianKegiatan' as const,
                        title: 'Uraian Pelaksanaan Kegiatan',
                        placeholder:
                          'Pilih dari daftar opsi cepat di atas atau ketik manual ringkasan kegiatan KBM, presensi, asesmen, dan perangkat ajar...',
                        rows: 5,
                        presets: guruNarrativePresets.uraian,
                        accentBorder: 'border-sky-200',
                        accentText: 'text-sky-700'
                      },
                      {
                        key: 'kendala' as const,
                        field: 'kendala' as const,
                        title: 'Kendala yang Dihadapi',
                        placeholder:
                          'Pilih dari daftar opsi kendala di atas atau tuliskan manual hambatan teknis/non-teknis selama KBM...',
                        rows: 4,
                        presets: guruNarrativePresets.kendala,
                        accentBorder: 'border-amber-200',
                        accentText: 'text-amber-700'
                      },
                      {
                        key: 'solusi' as const,
                        field: 'solusi' as const,
                        title: 'Solusi / Tindak Lanjut',
                        placeholder:
                          'Pilih dari daftar opsi solusi di atas atau tuliskan manual langkah perbaikan dan tindak lanjut...',
                        rows: 4,
                        presets: guruNarrativePresets.solusi,
                        accentBorder: 'border-emerald-200',
                        accentText: 'text-emerald-700'
                      }
                    ] as const
                  ).map((section) => {
                    const currentVal = draft[section.field] || '';
                    const searchQuery = quickPickSearch[section.key].trim().toLowerCase();
                    const filteredPresets = searchQuery
                      ? section.presets.filter(
                          (p) =>
                            p.label.toLowerCase().includes(searchQuery) ||
                            p.text.toLowerCase().includes(searchQuery)
                        )
                      : section.presets;
                    const selectedCount = section.presets.filter((p) =>
                      currentVal.includes(p.text)
                    ).length;
                    const isOpen = openQuickPick[section.key];

                    return (
                      <div
                        key={section.key}
                        className={`p-3.5 rounded-2xl border ${section.accentBorder} bg-slate-50/70 space-y-2.5`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-xs font-extrabold text-slate-800">
                            {section.title}
                          </label>
                          <div className="flex items-center gap-2">
                            {currentVal.trim() !== '' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft((p) => ({ ...p, [section.field]: '' }))
                                }
                                className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                              >
                                Bersihkan
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setOpenQuickPick((prev) => ({
                                  ...prev,
                                  [section.key]: !prev[section.key]
                                }))
                              }
                              className={`px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:border-emerald-600 text-[11px] font-bold ${section.accentText} flex items-center gap-1 cursor-pointer`}
                            >
                              <span>
                                Pilihan Cepat ({section.presets.length} Opsi
                                {selectedCount > 0 ? ` · ${selectedCount} dipilih` : ''})
                              </span>
                              {isOpen ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="bg-white rounded-xl border border-slate-200 p-2.5 space-y-2">
                            <input
                              type="text"
                              value={quickPickSearch[section.key]}
                              onChange={(e) =>
                                setQuickPickSearch((prev) => ({
                                  ...prev,
                                  [section.key]: e.target.value
                                }))
                              }
                              placeholder={`Cari pilihan cepat ${section.title.toLowerCase()}...`}
                              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-medium text-slate-800 focus:border-emerald-600 focus:bg-white outline-none"
                            />
                            <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                              {filteredPresets.length === 0 ? (
                                <p className="text-[11px] text-slate-500 text-center py-3">
                                  Tidak ada opsi yang cocok dengan pencarian Anda.
                                </p>
                              ) : (
                                filteredPresets.map((opt) => {
                                  const isSelected = currentVal.includes(opt.text);
                                  return (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      onClick={() =>
                                        toggleQuickPickOption(section.field, opt.text)
                                      }
                                      className={`w-full text-left p-2.5 rounded-lg border transition-colors flex items-start gap-2 cursor-pointer ${
                                        isSelected
                                          ? 'bg-emerald-50/80 border-emerald-600 text-slate-900'
                                          : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100 text-slate-700'
                                      }`}
                                    >
                                      {isSelected ? (
                                        <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                                      ) : (
                                        <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <p className="text-[11px] font-extrabold text-slate-800 leading-snug">
                                          {opt.label}
                                        </p>
                                        <p className="text-[11px] text-slate-600 leading-snug mt-0.5">
                                          {opt.text}
                                        </p>
                                      </div>
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        )}

                        <textarea
                          rows={section.rows}
                          value={currentVal}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, [section.field]: e.target.value }))
                          }
                          placeholder={section.placeholder}
                          className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 leading-relaxed focus:border-emerald-600 outline-none resize-y"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 3: BUKTI LAMPIRAN LINK GOOGLE DRIVE PER INDIKATOR & CHECKLIST */}
            {activeEditorTab === 'bukti' && (
              <div className="bg-white rounded-2xl border-2 border-slate-300 p-5 sm:p-6 space-y-6 shadow-sm">
                <div className="pb-4 border-b border-slate-200">
                  <h2 className="text-lg font-bold text-slate-800 tracking-tight">
                    Bukti Lampiran Link Google Drive
                  </h2>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Tempelkan tautan (link) Google Drive untuk masing-masing indikator kinerja di bawah ini tanpa perlu mengunggah file. Link otomatis tampil di Daftar Lampiran dan bisa diklik langsung saat dicetak ke PDF.
                  </p>
                </div>

                {/* A. Daftar Link Google Drive per Indikator RHK & IKI */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-extrabold text-emerald-700 uppercase tracking-wider flex items-center gap-1.5">
                      <Link2 className="w-4 h-4 text-[#8dc63f]" />
                      <span>A. Link Google Drive per Indikator RHK &amp; IKI</span>
                    </h3>
                    <span className="text-[11px] font-bold text-slate-500">
                      Pastikan akses Drive diset &quot;Siapa saja yang memiliki link&quot;
                    </span>
                  </div>

                  <div className="space-y-3">
                    {draft.rhkRows.map((row, idx) => (
                      <React.Fragment key={`tab3_${row.id}`}>
                        {renderDriveLinksEditor(row, idx, false)}
                      </React.Fragment>
                    ))}
                  </div>
                </div>

                {/* B. Checklist Lampiran Dokumen Pendukung & Link Drive Opsional */}
                <div className="space-y-3 pt-4 border-t border-slate-200">
                  <h3 className="text-xs font-extrabold text-emerald-700 uppercase tracking-wider">
                    B. Daftar Checklist Dokumen Pendukung &amp; Link Tambahan
                  </h3>

                  <div className="space-y-2.5">
                    {draft.checklist.map((item) => {
                      const itemUrlValid = isValidHttpUrl(item.driveUrl || '');
                      return (
                        <div
                          key={item.id}
                          className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => handleToggleChecklist(item.id)}
                              className="flex items-center gap-2.5 text-left flex-1 cursor-pointer"
                            >
                              {item.checked ? (
                                <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400 shrink-0" />
                              )}
                              <span
                                className={`text-xs font-semibold ${
                                  item.checked ? 'text-slate-900' : 'text-slate-500'
                                }`}
                              >
                                {item.label}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveChecklistItem(item.id)}
                              className="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                              title="Hapus item checklist"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5 pl-6">
                            <input
                              type="url"
                              value={item.driveUrl || ''}
                              onChange={(e) =>
                                handleUpdateChecklistDriveUrl(item.id, e.target.value)
                              }
                              placeholder="Opsional: tempel link Google Drive dokumen pendukung ini..."
                              className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-[11px] font-medium text-slate-800 focus:border-emerald-600 outline-none"
                            />
                            {itemUrlValid && (
                              <a
                                href={normalizeDriveUrl(item.driveUrl || '')}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shrink-0"
                                title="Buka Link Google Drive"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Buka</span>
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Add custom checklist item */}
                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      value={newChecklistLabel}
                      onChange={(e) => setNewChecklistLabel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddChecklistItem();
                        }
                      }}
                      placeholder="Tambah nama dokumen lampiran lainnya..."
                      className="flex-1 px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:border-emerald-600 focus:bg-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddChecklistItem}
                      className="px-3.5 py-2 rounded-xl bg-[#8dc63f] hover:bg-[#7bc025] text-white text-xs font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Tambah</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT PANEL: LIVE TRUE A4 PDF PREVIEW & ZERO-OVERFLOW FALLBACK */}
          <div
            className={`iki-print-container ${
              viewMode === 'editor'
                ? 'hidden print:block'
                : viewMode === 'split'
                ? 'lg:col-span-7 xl:col-span-7'
                : 'max-w-[960px] mx-auto w-full'
            }`}
          >
            {/* Preview Info & Mode Switch Strip (Hidden on Print) */}
            <div className="bg-white rounded-2xl border-2 border-slate-200 px-3.5 py-2.5 mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden shadow-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Eye className="w-4 h-4 text-emerald-600 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-slate-800 truncate">
                    Pratinjau Dokumen Resmi A4
                  </p>
                  <p className="text-[10.5px] font-semibold text-slate-500">
                    Periode: {draft.bulan} {draft.tahun} · {previewPageCount} Halaman A4 (210×297 mm)
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setPreviewSubMode('pdf')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-all cursor-pointer ${
                      previewSubMode === 'pdf'
                        ? 'bg-[#8dc63f] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    PDF Asli (A4)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewSubMode('html')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-all cursor-pointer ${
                      previewSubMode === 'html'
                        ? 'bg-[#8dc63f] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Lembar Cetak
                  </button>
                </div>

                {previewSubMode === 'pdf' && (
                  <button
                    type="button"
                    onClick={refreshPdfPreview}
                    disabled={isGeneratingPdfPreview}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 cursor-pointer disabled:opacity-50"
                    title="Muat Ulang Pratinjau PDF A4"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isGeneratingPdfPreview ? 'animate-spin' : ''}`}
                    />
                  </button>
                )}
              </div>
            </div>

            {/* TRUE A4 PDF VIEWER MODE (Matches actual Simpan PDF / Cetak output 1:1) */}
            {previewSubMode === 'pdf' && (
              <div className="print:hidden space-y-2.5">
                {/* Mobile browser inline PDF helper banner */}
                <div className="sm:hidden px-3 py-2 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between gap-2 text-[11px] text-amber-900">
                  <span className="font-semibold">
                    Jika PDF tidak tampil di browser HP:
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewSubMode('html')}
                      className="font-extrabold underline text-emerald-800 cursor-pointer"
                    >
                      Lihat Lembar
                    </button>
                    {previewPdfUrl && (
                      <a
                        href={previewPdfUrl}
                        download={previewFileName}
                        className="font-extrabold underline text-amber-900"
                      >
                        Unduh PDF
                      </a>
                    )}
                  </div>
                </div>

                <div className="relative bg-slate-200/80 rounded-2xl border-2 border-slate-300 shadow-inner overflow-hidden min-h-[680px] xl:min-h-[780px] flex flex-col">
                  {isGeneratingPdfPreview && (
                    <div className="absolute top-3 right-3 z-20 px-2.5 py-1.5 rounded-lg bg-slate-900/85 text-white text-[11px] font-bold flex items-center gap-1.5 shadow">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Memperbarui PDF A4...</span>
                    </div>
                  )}

                  {previewPdfUrl ? (
                    <object
                      data={previewPdfUrl}
                      type="application/pdf"
                      className="w-full flex-1 min-h-[680px] xl:min-h-[780px] bg-slate-100"
                    >
                      <iframe
                        src={previewPdfUrl}
                        className="w-full flex-1 min-h-[680px] xl:min-h-[780px] border-0 bg-slate-100"
                        title="Pratinjau PDF Asli Ukuran A4"
                      />
                      <div className="p-6 text-center space-y-3 bg-white">
                        <p className="text-xs font-bold text-slate-700">
                          Browser Anda tidak mendukung pratinjau PDF langsung di dalam bingkai ini.
                        </p>
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => handlePrintOrSavePdf('save')}
                            className="px-4 py-2 rounded-xl bg-amber-500 text-white text-xs font-bold cursor-pointer"
                          >
                            Unduh PDF A4
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewSubMode('html')}
                            className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                          >
                            Buka Tampilan Lembar Cetak
                          </button>
                        </div>
                      </div>
                    </object>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-2">
                      <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
                      <p className="text-xs font-bold text-slate-600">
                        Menyiapkan pratinjau dokumen PDF A4...
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* A4 Sheet HTML View (Shown when previewSubMode === 'html' or during browser print) */}
            <div
              className={`${
                previewSubMode === 'pdf' ? 'hidden print:block' : 'block'
              } space-y-6 print:space-y-0 overflow-x-auto pb-4 print:pb-0 print:overflow-visible`}
            >
              {/* PAGE 1: OFFICIAL REPORT */}
              <div
                className="iki-a4-page bg-white border border-slate-300 shadow-lg mx-auto p-6 sm:p-10 text-slate-950 box-border overflow-hidden w-full"
                style={{
                  maxWidth: '210mm',
                  minHeight: '297mm',
                  fontFamily: '"Times New Roman", Georgia, serif'
                }}
              >
                {/* KOP SURAT: Default menggunakan Kop Surat Resmi yang Sudah Ada (kopSuratBase64) */}
                {!profileKop.useCustomKop ? (
                  <div className="mb-3">
                    <img
                      src={kopSuratBase64}
                      alt="Kop Surat Resmi Sekolah"
                      className="w-full h-auto object-contain block mx-auto"
                    />
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3 pb-3 border-b-[3px] border-double border-black">
                    <div className="w-16 h-16 sm:w-20 sm:h-20 flex items-center justify-center shrink-0">
                      {profileKop.logoPemprov ? (
                        <img
                          src={profileKop.logoPemprov}
                          alt="Logo Pemprov Jabar"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <div className="w-14 h-14 border border-dashed border-slate-300 rounded flex items-center justify-center text-[9px] text-center text-slate-400 font-sans leading-tight p-1 print:border-transparent print:text-transparent">
                          Logo Pemprov
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0 text-center leading-tight break-words [overflow-wrap:anywhere]">
                      <p className="text-[11px] sm:text-[13px] font-bold uppercase tracking-wide">
                        PEMERINTAH DAERAH PROVINSI JAWA BARAT
                      </p>
                      <p className="text-[11px] sm:text-[13px] font-bold uppercase tracking-wide">
                        DINAS PENDIDIKAN
                      </p>
                      <p className="text-[11px] sm:text-[13px] font-bold uppercase tracking-wide">
                        CABANG DINAS PENDIDIKAN {profileKop.cabangDinas || 'WILAYAH VI'}
                      </p>
                      <p className="text-[14px] sm:text-[16px] font-black uppercase tracking-wider mt-0.5">
                        {profileKop.namaSekolah || 'NAMA UNIT KERJA / SEKOLAH'}
                      </p>
                      <p className="text-[9.5px] sm:text-[10.5px] mt-0.5">
                        {profileKop.alamatSekolah}
                      </p>
                      <p className="text-[9px] sm:text-[10px]">{profileKop.kontakSekolah}</p>
                    </div>

                    <div className="w-16 h-16 sm:w-20 sm:h-20 flex items-center justify-center shrink-0">
                      {profileKop.logoSekolah ? (
                        <img
                          src={profileKop.logoSekolah}
                          alt="Logo Sekolah"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <div className="w-14 h-14 border border-dashed border-slate-300 rounded flex items-center justify-center text-[9px] text-center text-slate-400 font-sans leading-tight p-1 print:border-transparent print:text-transparent">
                          Logo Sekolah
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* JUDUL LAPORAN */}
                <div className="text-center mt-4 mb-4">
                  <h2 className="text-[13px] sm:text-[14px] font-bold uppercase underline underline-offset-4">
                    LAPORAN CAPAIAN INDIKATOR KINERJA INDIVIDU (IKI) BULANAN
                  </h2>
                  <p className="text-[11.5px] sm:text-[12px] font-bold mt-1">
                    PERIODE: BULAN {draft.bulan.toUpperCase()} TAHUN {draft.tahun}
                  </p>
                </div>

                {/* TABEL IDENTITAS PEGAWAI */}
                <div className="mb-4 iki-avoid-break">
                  <p className="text-[11.5px] font-bold mb-1.5">I. IDENTITAS PEGAWAI ASN</p>
                  <table className="w-full table-fixed text-[11px] sm:text-[11.5px] border-collapse border border-black">
                    <tbody>
                      <tr>
                        <td className="border border-black px-2.5 py-1.5 font-bold w-[35%] bg-slate-50 print:bg-transparent break-words">
                          Nama Lengkap &amp; Gelar
                        </td>
                        <td className="border border-black px-2.5 py-1.5 font-bold w-[65%] break-words [overflow-wrap:anywhere]">
                          {profileKop.namaPegawai || '................................................'}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-black px-2.5 py-1.5 font-bold bg-slate-50 print:bg-transparent break-words">
                          NIP / NI PPPK
                        </td>
                        <td className="border border-black px-2.5 py-1.5 tabular-nums break-words">
                          {profileKop.nipPegawai || '................................................'}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-black px-2.5 py-1.5 font-bold bg-slate-50 print:bg-transparent break-words">
                          Pangkat / Golongan
                        </td>
                        <td className="border border-black px-2.5 py-1.5 break-words">
                          {profileKop.pangkatGolongan || '-'}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-black px-2.5 py-1.5 font-bold bg-slate-50 print:bg-transparent break-words">
                          Jabatan
                        </td>
                        <td className="border border-black px-2.5 py-1.5 break-words">
                          {profileKop.jabatan}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-black px-2.5 py-1.5 font-bold bg-slate-50 print:bg-transparent break-words">
                          Mata Pelajaran / Tugas Tambahan
                        </td>
                        <td className="border border-black px-2.5 py-1.5 break-words">
                          {profileKop.mapelTugasTambahan || '-'}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-black px-2.5 py-1.5 font-bold bg-slate-50 print:bg-transparent break-words">
                          Unit Kerja
                        </td>
                        <td className="border border-black px-2.5 py-1.5 break-words">
                          {profileKop.namaSekolah || '-'} (Cabang Dinas Pendidikan{' '}
                          {profileKop.cabangDinas || 'Wilayah VI'})
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* TABEL MATRIKS CAPAIAN KINERJA (Table-fixed inside A4 bounds) */}
                <div className="mb-4">
                  <p className="text-[11.5px] font-bold mb-1.5">
                    II. MATRIKS CAPAIAN RENCANA HASIL KERJA (RHK) &amp; IKI BULANAN
                  </p>
                  <table className="iki-print-table w-full table-fixed text-[10px] sm:text-[10.5px] border-collapse border border-black">
                    <thead>
                      <tr className="bg-slate-200 font-bold text-center">
                        <th className="border border-black px-1 py-2 w-[6%]">No</th>
                        <th className="border border-black px-1.5 py-2 text-left w-[26%]">
                          Rencana Hasil Kerja (RHK)
                        </th>
                        <th className="border border-black px-1.5 py-2 text-left w-[28%]">
                          Indikator Kinerja Individu (IKI)
                        </th>
                        <th className="border border-black px-1 py-2 w-[11%]">Satuan</th>
                        <th className="border border-black px-1 py-2 w-[9%]">Target</th>
                        <th className="border border-black px-1 py-2 w-[10%]">Realisasi</th>
                        <th className="border border-black px-1 py-2 w-[10%]">Capaian</th>
                      </tr>
                    </thead>
                    <tbody>
                      {draft.rhkRows.map((row, idx) => {
                        const pct = getRowPercentage(row);
                        return (
                          <tr key={row.id}>
                            <td className="border border-black px-1 py-1.5 text-center align-top tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="border border-black px-1.5 py-1.5 align-top leading-snug break-words [overflow-wrap:anywhere]">
                              {row.rhk || '-'}
                            </td>
                            <td className="border border-black px-1.5 py-1.5 align-top leading-snug break-words [overflow-wrap:anywhere]">
                              {row.iki || '-'}
                            </td>
                            <td className="border border-black px-1 py-1.5 text-center align-top break-words">
                              {row.satuan}
                            </td>
                            <td className="border border-black px-1 py-1.5 text-center align-top tabular-nums">
                              {row.target === '' ? 0 : row.target}
                            </td>
                            <td className="border border-black px-1 py-1.5 text-center align-top tabular-nums">
                              {row.realisasi === '' ? 0 : row.realisasi}
                            </td>
                            <td className="border border-black px-1 py-1.5 text-center font-bold align-top tabular-nums">
                              {pct}%
                            </td>
                          </tr>
                        );
                      })}
                      <tr className="bg-slate-100 font-bold">
                        <td colSpan={6} className="border border-black px-2 py-1.5 text-right break-words">
                          Rata-Rata Capaian Kinerja Bulan {draft.bulan} {draft.tahun}
                        </td>
                        <td className="border border-black px-1 py-1.5 text-center tabular-nums">
                          {averageCapaian}%
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* POIN URAIAN, KENDALA, SOLUSI */}
                <div className="mb-4 space-y-2.5 text-[11px] sm:text-[11.5px] leading-relaxed">
                  <p className="font-bold">III. LAPORAN PELAKSANAAN TUGAS</p>
                  <div className="pl-2 space-y-2">
                    <div className="iki-avoid-break">
                      <p className="font-bold">A. Uraian Pelaksanaan Kegiatan:</p>
                      <p className="text-justify whitespace-pre-line break-words [overflow-wrap:anywhere] mt-0.5">
                        {draft.uraianKegiatan.trim() ||
                          '- Belum ada uraian pelaksanaan kegiatan yang diisi.'}
                      </p>
                    </div>
                    <div className="iki-avoid-break">
                      <p className="font-bold">B. Kendala yang Dihadapi:</p>
                      <p className="text-justify whitespace-pre-line break-words [overflow-wrap:anywhere] mt-0.5">
                        {draft.kendala.trim() ||
                          '- Tidak ada kendala berarti selama pelaksanaan kegiatan.'}
                      </p>
                    </div>
                    <div className="iki-avoid-break">
                      <p className="font-bold">C. Solusi / Tindak Lanjut:</p>
                      <p className="text-justify whitespace-pre-line break-words [overflow-wrap:anywhere] mt-0.5">
                        {draft.solusi.trim() || '- Melanjutkan program kerja dan evaluasi secara berkala.'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* DAFTAR LAMPIRAN BUKTI DUKUNG PER INDIKATOR (Link Google Drive Klikable) */}
                <div className="mb-6 text-[11px] sm:text-[11.5px] space-y-2.5">
                  <p className="font-bold">IV. DAFTAR LAMPIRAN BUKTI DUKUNG</p>

                  <div className="pl-2 space-y-2">
                    <p className="font-bold text-[11px]">
                      A. Bukti Lampiran per Indikator (Tautan Google Drive):
                    </p>
                    <ol className="pl-5 list-decimal space-y-1.5">
                      {draft.rhkRows.map((row, idx) => {
                        const rowLinks = getRowDriveLinks(row);
                        return (
                          <li key={`att_row_${row.id}`} className="iki-avoid-break break-words">
                            <p className="font-semibold leading-snug break-words">
                              {row.rhk || `Indikator #${idx + 1}`}
                            </p>
                            {rowLinks.length === 0 ? (
                              <p className="text-[10.5px] italic text-slate-500 mt-0.5">
                                - Belum ada link Google Drive yang dilampirkan.
                              </p>
                            ) : (
                              <div className="mt-0.5 space-y-0.5">
                                {rowLinks.map((lnk) => (
                                  <div key={lnk.id} className="text-[10.5px] leading-snug break-words">
                                    <span className="font-medium text-slate-700">
                                      {lnk.label}:{' '}
                                    </span>
                                    <a
                                      href={lnk.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-[#1D4ED8] underline break-all hover:text-[#1E3A8A]"
                                    >
                                      {lnk.url}
                                    </a>
                                  </div>
                                ))}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                  </div>

                  {checkedAttachments.length > 0 && (
                    <div className="pl-2 pt-1 space-y-1 iki-avoid-break">
                      <p className="font-bold text-[11px]">B. Dokumen Pendukung Terlampir:</p>
                      <ul className="pl-6 list-disc space-y-1">
                        {checkedAttachments.map((item) => {
                          const lower = item.label.toLowerCase();
                          let detailSuffix = '';
                          if (lower.includes('daftar hadir')) {
                            detailSuffix = ` (Data Presensi Aplikasi: ${appMetrics.monthlySessionsCount} sesi, kehadiran ${appMetrics.attendanceRate}%)`;
                          } else if (lower.includes('daftar nilai')) {
                            detailSuffix = ` (Data Input Nilai Aplikasi: ${appMetrics.assignmentsCount} penilaian, rata-rata ${appMetrics.avgGradeScore})`;
                          }
                          const itemUrl =
                            item.driveUrl && item.driveUrl.trim() !== ''
                              ? normalizeDriveUrl(item.driveUrl)
                              : '';
                          return (
                            <li key={item.id} className="break-words">
                              <span className="font-semibold">{item.label}</span>
                              {detailSuffix && (
                                <span className="text-[10.5px] text-slate-800">{detailSuffix}</span>
                              )}
                              {itemUrl && (
                                <div className="text-[10.5px] leading-snug mt-0.5">
                                  <span className="font-medium text-slate-700">Link Drive: </span>
                                  <a
                                    href={itemUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[#1D4ED8] underline break-all hover:text-[#1E3A8A]"
                                  >
                                    {itemUrl}
                                  </a>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>

                {/* BLOK PENGESAHAN TANDA TANGAN (Simetris & Presisi Di Dalam Batas A4) */}
                <div className="iki-avoid-break pt-4 mt-2 grid grid-cols-2 gap-6 text-[11px] sm:text-[11.5px] leading-snug">
                  <div className="flex justify-start pl-4 sm:pl-6 min-w-0">
                    <div className="w-full max-w-[235px] text-left flex flex-col relative">
                      <div className="min-h-[38px]">
                        <p>Mengetahui,</p>
                        <p className="font-bold break-words">
                          {profileKop.jabatanAtasan || 'Kepala Sekolah'}
                        </p>
                      </div>
                      <div className="h-20 relative flex items-end py-1">
                        {trimmedKepalaSigUrl && (
                          <img
                            src={trimmedKepalaSigUrl}
                            alt="Tanda Tangan Kepala Sekolah"
                            className="max-h-[64px] max-w-[140px] object-contain absolute left-7 bottom-0.5 z-10"
                          />
                        )}
                        {(transparentStampUrl || profileKop.schoolStampUrl) && (
                          <img
                            src={transparentStampUrl || profileKop.schoolStampUrl}
                            alt="Stempel Sekolah"
                            className="max-h-20 max-w-[88px] object-contain absolute -left-6 top-0 mix-blend-multiply opacity-95 z-20 pointer-events-none"
                          />
                        )}
                      </div>
                      <p className="font-bold underline underline-offset-2 decoration-1 break-words">
                        {profileKop.namaAtasan || '(__________________________________)'}
                      </p>
                      <p className="tabular-nums mt-0.5 break-words">
                        NIP. {profileKop.nipAtasan || '__________________________'}
                      </p>
                    </div>
                  </div>

                  <div className="flex justify-end pr-1 sm:pr-2 min-w-0">
                    <div className="w-full max-w-[235px] text-center flex flex-col items-center">
                      <div className="min-h-[38px] w-full">
                        <p className="break-words">
                          {profileKop.kotaTtd || 'Cililin'},{' '}
                          {profileKop.tanggalTtd || getFormattedTodayIndonesian()}
                        </p>
                        <p className="font-bold">Pegawai yang Melaporkan,</p>
                      </div>
                      <div className="h-20 w-full relative flex items-center justify-center py-1">
                        {trimmedPegawaiSigUrl && (
                          <img
                            src={trimmedPegawaiSigUrl}
                            alt="Tanda Tangan Pegawai"
                            className="max-h-18 max-w-[145px] object-contain mx-auto relative z-10"
                          />
                        )}
                      </div>
                      <p className="font-bold underline underline-offset-2 decoration-1 break-words">
                        {profileKop.namaPegawai || '(__________________________________)'}
                      </p>
                      <p className="tabular-nums mt-0.5 break-words">
                        NIP. {profileKop.nipPegawai || '__________________________'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* PAGE 2 (HALAMAN LAMPIRAN BUKTI DUKUNG FOTO & BERKAS GAMBAR) */}
              {imageDocsForAttachmentPage.length > 0 && (
                <div
                  className="iki-a4-page iki-page-break bg-white border border-slate-300 shadow-lg mx-auto p-6 sm:p-10 text-slate-950 box-border overflow-hidden w-full"
                  style={{
                    maxWidth: '210mm',
                    minHeight: '297mm',
                    fontFamily: '"Times New Roman", Georgia, serif'
                  }}
                >
                  <div className="text-center pb-3 mb-5 border-b-2 border-black">
                    <h3 className="text-[13px] sm:text-[14px] font-bold uppercase">
                      LAMPIRAN DOKUMENTASI BUKTI DUKUNG KEGIATAN
                    </h3>
                    <p className="text-[11px] font-bold mt-0.5">
                      LAPORAN IKI BULAN {draft.bulan.toUpperCase()} TAHUN {draft.tahun} —{' '}
                      {profileKop.namaSekolah || 'UNIT KERJA'}
                    </p>
                    <p className="text-[10.5px] mt-0.5">
                      Pegawai: {profileKop.namaPegawai || '-'} (NIP. {profileKop.nipPegawai || '-'})
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 print:grid-cols-2">
                    {imageDocsForAttachmentPage.map((item) => (
                      <div
                        key={item.id}
                        className="iki-avoid-break border border-black p-2.5 flex flex-col bg-white"
                      >
                        <div className="w-full h-48 sm:h-52 bg-slate-50 flex items-center justify-center overflow-hidden border border-slate-200 mb-2">
                          <img
                            src={item.dataUrl}
                            alt={item.caption}
                            className="w-full h-full object-contain"
                          />
                        </div>
                        <p className="text-[10.5px] text-center font-bold leading-snug break-words">
                          {item.caption}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Saved Cloud Drafts Modal (Firebase Permanent Draft Manager) */}
      {showSavedDraftsModal && (
        <div className="fixed inset-0 z-[225] flex items-center justify-center p-4 print:hidden">
          <div
            onClick={() => setShowSavedDraftsModal(false)}
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-xs"
          />
          <div className="relative bg-white rounded-2xl p-5 sm:p-6 max-w-2xl w-full shadow-2xl border border-slate-200 z-10 flex flex-col max-h-[85vh]">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0">
                  <Cloud className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Daftar Draft Tersimpan Permanen (Firebase)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Pilih draft bulan sebelumnya untuk diambil, dibuka kembali ke editor, diedit, atau dicetak ke PDF kapan saja.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => fetchSavedDraftsFromFirebase(false)}
                  disabled={isLoadingFirebaseDrafts}
                  className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer disabled:opacity-50"
                  title="Muat ulang daftar dari Firebase"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${isLoadingFirebaseDrafts ? 'animate-spin' : ''}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setShowSavedDraftsModal(false)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  title="Tutup"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto py-4 space-y-2.5">
              {isLoadingFirebaseDrafts && savedFirebaseDrafts.length === 0 ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500">
                  <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
                  <span className="text-xs font-semibold">Memuat daftar draft dari Firebase...</span>
                </div>
              ) : savedFirebaseDrafts.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-2 bg-slate-50 rounded-2xl border border-dashed border-slate-300">
                  <FolderOpen className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="text-sm font-bold text-slate-700">
                    Belum ada draft yang disimpan di Firebase
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Klik tombol <strong>Simpan Draft</strong> pada toolbar di atas untuk menyimpan laporan bulan aktif ke Firebase secara permanen.
                  </p>
                </div>
              ) : (
                savedFirebaseDrafts.map((item) => {
                  const isCurrentPeriod =
                    item.bulan === draft.bulan && item.tahun === draft.tahun;
                  const rowsCount = Array.isArray(item.rhkRows) ? item.rhkRows.length : 0;
                  const linksCount =
                    (Array.isArray(item.rhkRows)
                      ? item.rhkRows.reduce((sum, r) => sum + getRowDriveLinks(r).length, 0)
                      : 0) +
                    (Array.isArray(item.checklist)
                      ? item.checklist.filter((c) => (c.driveUrl || '').trim() !== '').length
                      : 0);
                  const avgPct =
                    rowsCount > 0
                      ? Math.round(
                          (item.rhkRows.reduce((s, r) => s + getRowPercentage(r), 0) / rowsCount) *
                            10
                        ) / 10
                      : 0;

                  return (
                    <div
                      key={item.id}
                      className={`p-3.5 rounded-xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isCurrentPeriod
                          ? 'border-emerald-300 bg-emerald-50/60'
                          : 'border-slate-200 bg-slate-50/70 hover:bg-white'
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                            <Calendar className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>
                              {item.bulan} {item.tahun}
                            </span>
                          </span>
                          {isCurrentPeriod && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                              Periode Aktif
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-semibold text-slate-600">
                          {rowsCount} RHK · Rata-rata Capaian {avgPct}% · {linksCount} Link Drive
                        </p>
                        <p className="text-[10.5px] text-slate-500">
                          Disimpan: {item.savedAt || formatIndoTimestampLabel(item.updatedAt)}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleLoadDraftFromFirebase(item)}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-xs"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Buka &amp; Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={deletingDraftId === item.id}
                          onClick={() =>
                            handleDeleteDraftFromFirebase(item.id, `${item.bulan} ${item.tahun}`)
                          }
                          className="p-2 rounded-xl bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-300 text-slate-500 hover:text-rose-600 cursor-pointer disabled:opacity-50"
                          title="Hapus Draft Permanen"
                        >
                          {deletingDraftId === item.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Trash2 className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>Disimpan aman pada akun Firebase Anda ({savedFirebaseDrafts.length} draft).</span>
              <button
                type="button"
                onClick={() => setShowSavedDraftsModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Monthly Confirmation Modal */}
      {showResetConfirmModal && (
        <div className="fixed inset-0 z-[220] flex items-center justify-center p-4 print:hidden">
          <div
            onClick={() => setShowResetConfirmModal(false)}
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-xs"
          />
          <div className="relative bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl border border-slate-200 z-10 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <RotateCcw className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Reset Form Laporan Bulanan?
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Tindakan ini akan mereset narasi kegiatan dan tautan link Google Drive bukti lampiran untuk memulai laporan bulan baru (data Presensi &amp; Nilai dari aplikasi akan disinkronkan ulang). Data{' '}
                  <strong>Profil &amp; Kop Instansi</strong> serta draft yang sudah disimpan di Firebase tetap aman.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowResetConfirmModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmResetMonthly}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Ya, Reset Form Bulanan</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}