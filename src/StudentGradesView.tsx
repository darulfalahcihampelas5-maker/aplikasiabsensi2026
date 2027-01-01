import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { isWaliKelasOnly } from './roleUtils';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Plus, 
  Save, 
  Download, 
  Calendar, 
  Building2, 
  FileText, 
  CheckCircle2, 
  Trash2, 
  Search, 
  Filter, 
  Sparkles,
  Edit3,
  BookOpen,
  X,
  Printer,
  FileDown,
  UserCheck,
  Sliders,
  Eye,
  AlertCircle,
  FileSpreadsheet,
  Upload,
  Lock,
  MessageCircle,
  Copy,
  Check,
  Send,
  ChevronDown
} from 'lucide-react';
import { format } from 'date-fns';
import { id } from 'date-fns/locale/id';
import { collection, doc, getDoc, getDocs, query, where, Firestore } from 'firebase/firestore';
import { Auth } from 'firebase/auth';
import * as XLSX from 'xlsx-js-style';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { kopSuratBase64 } from './kop-surat-b64';
import { compareClasses, compareStudentsByClass } from './classSortUtils';
import { isFirestoreQuotaBlocked, markFirestoreQuotaBlocked, isQuotaError } from './firebase';
import {
  deleteSupabaseDocument,
  getCachedSyncSignature,
  getSupabaseCollectionSignature,
  getSupabaseDocument,
  getSupabaseUpdatedAt,
  hasFirestoreBackfillDone,
  markFirestoreBackfillDone,
  mergeSupabaseDocument,
  querySupabaseCollection,
  saveSupabaseDocument,
  setCachedSyncSignature
} from './supabaseService';
import {
  OfficialSignaturesData,
  getCachedOfficialSignatures,
  drawKepalaSignatureAndStampPdf,
  drawPegawaiSignaturePdf,
  processSignatureImageFile,
  savePegawaiSignatureToFirestore,
  ensureTransparentStampPng,
  enhanceSignatureClarity
} from './signatureUtils';
import SignatureExportPromptModal from './SignatureExportPromptModal';

export type SignerRoleType = 'kepala_sekolah' | 'kurikulum' | 'kesiswaan' | 'humas' | 'guru_wali' | 'guru_bk' | 'guru_bk_2' | 'none';

export interface Student {
  id: string;
  nisn: string; // Displays as "Nis" in UI as requested
  name: string;
  class: string;
  userId?: string;
}

export interface StudentAssignment {
  id: string;
  title: string;
  className: string;
  date: string;
  scores: Record<string, number | string>; // { [studentId]: score }
  userId: string;
  createdAt?: string;
}

export interface AttendanceSession {
  id: string;
  date: string;
  className: string;
  meetingNumber: number;
  records: Record<string, string>;
  userId?: string;
}

export interface ProfileRecord {
  namaGuruMapel?: string;
  nipGuruMapel?: string;
  mataPelajaran?: string;
  namaKepalaSekolah?: string;
  nipKepalaSekolah?: string;
  jabatanKepalaSekolah?: string;
  namaKurikulum?: string;
  nipKurikulum?: string;
  jabatanKurikulum?: string;
  namaKesiswaan?: string;
  nipKesiswaan?: string;
  jabatanKesiswaan?: string;
  namaHumas?: string;
  nipHumas?: string;
  jabatanHumas?: string;
  namaGuruWali?: string;
  nipGuruWali?: string;
  jabatanGuruWali?: string;
  namaBK?: string;
  nipBK?: string;
  jabatanBK?: string;
  namaBK2?: string;
  nipBK2?: string;
  mataPelajaran2?: string;
  role?: string;
  waliKelasClass?: string;
  tahunPelajaran?: string;
  semester?: string;
  weightAttendance?: number;
  weightAssignments?: number;
  weightPTS?: number;
  weightASAS?: number;
  pegawaiSignatureUrl?: string;
  [key: string]: unknown;
}

interface StudentGradesViewProps {
  classList: string[];
  students: Student[];
  attendanceSessions?: AttendanceSession[];
  profileData?: ProfileRecord;
  officialSignatures?: OfficialSignaturesData;
  activeDb?: Firestore;
  activeAuth?: Auth;
  trackOp?: (type: 'read' | 'write', count?: number) => void;
  showToast?: (message: string, type: 'success' | 'info' | 'error') => void;
  initialSubTab?: 'input' | 'preview';
  onPegawaiSignatureUpdated?: (sigUrl: string) => void;
}

const safeSetLocalStorage = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    console.warn(`LocalStorage quota exceeded for key "${key}":`, e);
  }
};

export default function StudentGradesView({
  classList,
  students,
  attendanceSessions = [],
  profileData,
  officialSignatures,
  activeDb,
  activeAuth,
  showToast,
  initialSubTab = 'input',
  onPegawaiSignatureUpdated
}: StudentGradesViewProps) {
  const effectiveOfficialSig = officialSignatures || getCachedOfficialSignatures();
  const [localPegawaiSigUrl, setLocalPegawaiSigUrl] = useState<string>(profileData?.pegawaiSignatureUrl || '');
  useEffect(() => {
    setLocalPegawaiSigUrl(profileData?.pegawaiSignatureUrl || '');
  }, [profileData?.pegawaiSignatureUrl]);
  const [transparentStampUrl, setTransparentStampUrl] = useState<string>(effectiveOfficialSig.schoolStampUrl || '');
  useEffect(() => {
    let cancelled = false;
    const raw = effectiveOfficialSig.schoolStampUrl || '';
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
  }, [effectiveOfficialSig.schoolStampUrl]);

  const [enhancedKepalaSigUrl, setEnhancedKepalaSigUrl] = useState<string>(effectiveOfficialSig.kepalaSignatureUrl || '');
  useEffect(() => {
    let cancelled = false;
    const raw = effectiveOfficialSig.kepalaSignatureUrl || '';
    if (!raw) {
      setEnhancedKepalaSigUrl('');
      return;
    }
    enhanceSignatureClarity(raw).then((clean) => {
      if (!cancelled) setEnhancedKepalaSigUrl(clean);
    });
    return () => {
      cancelled = true;
    };
  }, [effectiveOfficialSig.kepalaSignatureUrl]);

  const gradesPegawaiSigInputRef = useRef<HTMLInputElement>(null);

  const handleSelfSignatureChange = async (nextUrl: string) => {
    setLocalPegawaiSigUrl(nextUrl);
    onPegawaiSignatureUpdated?.(nextUrl);
    await savePegawaiSignatureToFirestore(activeDb, activeAuth?.currentUser?.uid, nextUrl);
  };

  const handleUploadSelfSignatureFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const pngUrl = await processSignatureImageFile(file, 500);
      await handleSelfSignatureChange(pngUrl);
      showToast?.('TTD Guru Mapel / Wali Kelas berhasil diunggah dan disimpan.', 'success');
    } catch (err) {
      showToast?.((err as Error).message || 'Gagal memproses gambar tanda tangan.', 'error');
    }
  };
  // Effective profile data from props or local storage fallback
  const effectiveProfile: ProfileRecord = useMemo(() => {
    if (profileData && (profileData.mataPelajaran || profileData.tahunPelajaran)) {
      return profileData;
    }
    try {
      const savedUser = localStorage.getItem('kaguci_active_custom_user');
      if (savedUser) {
        const parsed = JSON.parse(savedUser);
        const username = parsed.username || '';
        const savedProfile = localStorage.getItem(`kaguci_profile_${username.toLowerCase()}`);
        if (savedProfile) {
          return { ...profileData, ...JSON.parse(savedProfile) };
        }
      }
    } catch {
      // Ignore
    }
    return (profileData as ProfileRecord) || {};
  }, [profileData]);

  // Sub-menu Tab state: 'input' | 'preview'
  const [activeSubTab, setActiveSubTab] = useState<'input' | 'preview'>(initialSubTab);

  useEffect(() => {
    if (initialSubTab) {
      setActiveSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  // Task & Class Configuration panel state (1 collapsible toggle button)
  const [showTaskConfigPanel, setShowTaskConfigPanel] = useState<boolean>(false);

  // Weighting percentages & KKTP/KKM states
  const [showWeightKktpPanel, setShowWeightKktpPanel] = useState<boolean>(false);
  const [weightAttendance, setWeightAttendance] = useState<number | ''>(10);
  const [weightAssignments, setWeightAssignments] = useState<number | ''>(50);
  const [weightPTS, setWeightPTS] = useState<number | ''>(20);
  const [weightASAS, setWeightASAS] = useState<number | ''>(20);
  const [isSavingWeight, setIsSavingWeight] = useState<boolean>(false);
  const [kktpValue, setKktpValue] = useState<number | ''>(75);
  const [isKktpLocked, setIsKktpLocked] = useState<boolean>(false);
  const [isSavingKktp, setIsSavingKktp] = useState<boolean>(false);
  const isEditingKktpRef = useRef<boolean>(false);
  const effectiveKktp = useMemo(() => {
    if (kktpValue === '' || isNaN(Number(kktpValue))) return 75;
    return Number(kktpValue);
  }, [kktpValue]);

  // Firestore Assignments state
  const [assignments, setAssignments] = useState<StudentAssignment[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  // Input Nilai Form States
  const [inputDate, setInputDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [selectedClassInput, setSelectedClassInput] = useState<string>(() => {
    if (classList.length > 0) {
      const sorted = classList.slice().sort(compareClasses);
      return sorted[0];
    }
    return '';
  });
  const [newAssignmentTitle, setNewAssignmentTitle] = useState('');
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string>('');
  const [scoresInput, setScoresInput] = useState<Record<string, string>>({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [isScoresLocked, setIsScoresLocked] = useState<boolean>(false);
  const hasUnsavedChangesRef = useRef<boolean>(false);
  const loadedContextKeyRef = useRef<string>('');
  const assignmentsLoadedRef = useRef<boolean>(false);
  const seededClassesRef = useRef<Set<string>>(new Set());
  const isQuotaLimited = false;

  // Preview Nilai Filter States
  const [selectedClassPreview, setSelectedClassPreview] = useState<string>(() => {
    if (classList.length > 0) {
      const sorted = classList.slice().sort(compareClasses);
      return sorted[0];
    }
    return '';
  });
  const [assignmentFilterPreview, setAssignmentFilterPreview] = useState<string>('all');
  const [searchStudentQuery, setSearchStudentQuery] = useState<string>('');
  const [completenessFilterPreview, setCompletenessFilterPreview] = useState<'all' | 'complete' | 'incomplete'>('all');

  // Excel Export Preview Modal states
  const [isExcelPreviewModalOpen, setIsExcelPreviewModalOpen] = useState<boolean>(false);
  const [excelExportScope, setExcelExportScope] = useState<'single' | 'all'>('single');
  const [excelPreviewAllClassTarget, setExcelPreviewAllClassTarget] = useState<string>('');
  const [excelPreviewFilter, setExcelPreviewFilter] = useState<'all' | 'complete' | 'incomplete'>('all');
  const [includeStatusColInExcel, setIncludeStatusColInExcel] = useState<boolean>(false);

  // Signer states for official reports & Excel export
  const [showSignatureFormatPanel, setShowSignatureFormatPanel] = useState<boolean>(false);
  const [leftSignerRole, setLeftSignerRole] = useState<SignerRoleType>('kepala_sekolah');
  const [midSignerRole, setMidSignerRole] = useState<SignerRoleType>('none');
  const [selectedMapelForSign, setSelectedMapelForSign] = useState<string>(() => {
    return (profileData?.mataPelajaran || '').trim();
  });

  useEffect(() => {
    if (effectiveProfile?.mataPelajaran) {
      setSelectedMapelForSign((prev) => prev || effectiveProfile.mataPelajaran || '');
    }
  }, [effectiveProfile?.mataPelajaran]);

  // Print & PDF modal state (Ukuran Kertas F4)
  const [isPrintModalOpen, setIsPrintModalOpen] = useState<boolean>(false);
  const [sigPromptState, setSigPromptState] = useState<{ open: boolean; format: 'PDF' | 'Excel'; action?: 'download' | 'print' }>({
    open: false,
    format: 'PDF'
  });
  const [isExportingPDF, setIsExportingPDF] = useState<boolean>(false);
  const [printOrientationOption, setPrintOrientationOption] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [printTargetSubTab, setPrintTargetSubTab] = useState<'preview' | 'input'>('preview');

  // WhatsApp Incomplete Tasks Notification Modal state
  const [isWaModalOpen, setIsWaModalOpen] = useState<boolean>(false);
  const [waScope, setWaScope] = useState<'selected' | 'all'>('all');
  const [waSourceTab, setWaSourceTab] = useState<'input' | 'preview'>('input');
  const [waCustomMessage, setWaCustomMessage] = useState<string>('');
  const [waCopied, setWaCopied] = useState<boolean>(false);

  // Helper: Retrieve details for a given signer role
  const getSignerDetails = (role: SignerRoleType) => {
    switch (role) {
      case 'kurikulum':
        return {
          title: effectiveProfile.jabatanKurikulum || 'Wakasek Kurikulum',
          name: effectiveProfile.namaKurikulum || '(________________________)',
          nip: effectiveProfile.nipKurikulum ? `NIP. ${effectiveProfile.nipKurikulum}` : '',
          enabled: true
        };
      case 'kesiswaan':
        return {
          title: effectiveProfile.jabatanKesiswaan || 'Wakasek Kesiswaan',
          name: effectiveProfile.namaKesiswaan || '(________________________)',
          nip: effectiveProfile.nipKesiswaan ? `NIP. ${effectiveProfile.nipKesiswaan}` : '',
          enabled: true
        };
      case 'humas':
        return {
          title: effectiveProfile.jabatanHumas || 'Wakasek Humas',
          name: effectiveProfile.namaHumas || '(________________________)',
          nip: effectiveProfile.nipHumas ? `NIP. ${effectiveProfile.nipHumas}` : '',
          enabled: true
        };
      case 'guru_wali':
        return {
          title: effectiveProfile.jabatanGuruWali || 'Guru Wali',
          name: effectiveProfile.namaGuruWali || '(________________________)',
          nip: effectiveProfile.nipGuruWali ? `NIP. ${effectiveProfile.nipGuruWali}` : '',
          enabled: true
        };
      case 'guru_bk':
        return {
          title: effectiveProfile.jabatanBK || 'Guru BK',
          name: effectiveProfile.namaBK || '(________________________)',
          nip: effectiveProfile.nipBK ? `NIP. ${effectiveProfile.nipBK}` : '',
          enabled: true
        };
      case 'guru_bk_2':
        return {
          title: 'Guru BK 2',
          name: effectiveProfile.namaBK2 || '(________________________)',
          nip: effectiveProfile.nipBK2 ? `NIP. ${effectiveProfile.nipBK2}` : '',
          enabled: true
        };
      case 'none':
        return {
          title: '',
          name: '',
          nip: '',
          enabled: false
        };
      case 'kepala_sekolah':
      default:
        return {
          title: effectiveProfile.jabatanKepalaSekolah || 'Kepala Sekolah',
          name: effectiveProfile.namaKepalaSekolah || '(________________________)',
          nip: effectiveProfile.nipKepalaSekolah ? `NIP. ${effectiveProfile.nipKepalaSekolah}` : '',
          enabled: true
        };
    }
  };

  // Helper: Retrieve teacher signer info
  const getTeacherSignerInfo = (targetMapel?: string) => {
    const rawMapel = targetMapel !== undefined ? targetMapel : (selectedMapelForSign || effectiveProfile.mataPelajaran || '').trim();
    const mapel = rawMapel ? rawMapel.toUpperCase() : '';
    const teacherTitle = isWaliKelasOnly(effectiveProfile?.role)
      ? (effectiveProfile?.waliKelasClass ? `Wali Kelas ${effectiveProfile.waliKelasClass}` : 'Wali Kelas')
      : (mapel ? `Guru Mata Pelajaran ${mapel}` : 'Guru Mata Pelajaran');
    const teacherName = effectiveProfile.namaGuruMapel || '(________________________)';
    const teacherNIP = effectiveProfile.nipGuruMapel ? `NIP. ${effectiveProfile.nipGuruMapel}` : '';
    return { teacherTitle, teacherName, teacherNIP };
  };

  // Auto select default class if list changes
  useEffect(() => {
    if (classList.length > 0) {
      const sorted = classList.slice().sort(compareClasses);
      if (!selectedClassInput) setSelectedClassInput(sorted[0]);
      if (!selectedClassPreview) setSelectedClassPreview(sorted[0]);
    }
  }, [classList, selectedClassInput, selectedClassPreview]);

  // Sync Weights with Firestore & LocalStorage
  useEffect(() => {
    const uid = activeAuth?.currentUser?.uid || 'guest';
    const storageKey = `kaguci_grade_weights_${uid}`;

    const saved = localStorage.getItem(storageKey);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setWeightAttendance(parsed.attendance ?? 10);
        setWeightAssignments(parsed.assignments ?? 50);
        setWeightPTS(parsed.pts ?? 20);
        setWeightASAS(parsed.asas ?? 20);
        if (parsed.kktp !== undefined && parsed.kktp !== null && parsed.kktp !== '') {
          setKktpValue(Number(parsed.kktp));
          setIsKktpLocked(true);
        }
      } catch (e) {
        console.error('Error parsing local weights:', e);
      }
    }

    if (!activeAuth?.currentUser) return;

    let cancelled = false;
    const loadWeights = async () => {
      try {
        const sigKey = `gradeWeights_${uid}`;
        const hasLocal = Boolean(localStorage.getItem(storageKey));
        const remoteTs = await getSupabaseUpdatedAt(uid, 'gradeWeights', uid);
        if (cancelled) return;
        if (remoteTs && hasLocal && getCachedSyncSignature(sigKey) === remoteTs) {
          return;
        }
        let data = await getSupabaseDocument(uid, 'gradeWeights', uid);
        const bfKey = `gradeWeights_${uid}`;
        if (!data && activeDb && !hasFirestoreBackfillDone(bfKey) && !isFirestoreQuotaBlocked()) {
          try {
            const docSnap = await getDoc(doc(activeDb, 'gradeWeights', uid));
            markFirestoreBackfillDone(bfKey);
            if (docSnap.exists()) {
              data = docSnap.data() as Record<string, unknown>;
              void saveSupabaseDocument(uid, 'gradeWeights', uid, { ...data, userId: uid });
            }
          } catch (err) {
            if (isQuotaError(err)) markFirestoreQuotaBlocked(true);
            else console.warn('Firestore gradeWeights backfill warning:', err);
          }
        }
        if (cancelled || !data) return;
        if (remoteTs) setCachedSyncSignature(sigKey, remoteTs);
        setWeightAttendance(Number(data.attendance ?? 10));
        setWeightAssignments(Number(data.assignments ?? 50));
        setWeightPTS(Number(data.pts ?? 20));
        setWeightASAS(Number(data.asas ?? 20));
        if (
          data.kktp !== undefined &&
          data.kktp !== null &&
          data.kktp !== '' &&
          !isEditingKktpRef.current
        ) {
          setKktpValue(Number(data.kktp));
          setIsKktpLocked(true);
        }
        safeSetLocalStorage(storageKey, JSON.stringify(data));
      } catch (err) {
        console.warn('Supabase gradeWeights load warning:', err);
      }
    };

    void loadWeights();
    return () => {
      cancelled = true;
    };
  }, [activeDb, activeAuth]);

  // Sync Assignments with Supabase (primary) & LocalStorage
  useEffect(() => {
    const uid = activeAuth?.currentUser?.uid || 'guest';
    const storageKey = `kaguci_assignments_${uid}`;

    // 1. Initial local restore
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      try {
        setAssignments(JSON.parse(saved));
      } catch (e) {
        console.error('Error parsing local assignments:', e);
      }
    }

    if (!activeAuth?.currentUser) {
      assignmentsLoadedRef.current = true;
      return;
    }

    assignmentsLoadedRef.current = false;
    let cancelled = false;
    let lastFetchTime = 0;
    const loadAssignments = async (allowBackfill: boolean) => {
      const now = Date.now();
      if (now - lastFetchTime < 5000) return;
      lastFetchTime = now;
      try {
        const sigKey = `gradeAssignments_${uid}`;
        const hasLocal = Boolean(localStorage.getItem(storageKey));
        const remoteSig = await getSupabaseCollectionSignature(uid, 'gradeAssignments');
        if (cancelled) return;
        if (remoteSig && hasLocal && getCachedSyncSignature(sigKey) === remoteSig) {
          assignmentsLoadedRef.current = true;
          return;
        }

        let list = (await querySupabaseCollection(uid, 'gradeAssignments')) as unknown as StudentAssignment[];
        const bfKey = `gradeAssignments_${uid}`;
        if (list.length === 0 && allowBackfill && activeDb && !hasFirestoreBackfillDone(bfKey) && !isFirestoreQuotaBlocked()) {
          try {
            const q = query(collection(activeDb, 'gradeAssignments'), where('userId', '==', uid));
            const snapshot = await getDocs(q);
            markFirestoreBackfillDone(bfKey);
            const fallback: StudentAssignment[] = [];
            snapshot.forEach((docSnap) => {
              fallback.push({ id: docSnap.id, ...docSnap.data() } as StudentAssignment);
            });
            if (fallback.length > 0) {
              list = fallback;
              fallback.forEach((item) => {
                void saveSupabaseDocument(uid, 'gradeAssignments', item.id, item as unknown as Record<string, unknown>);
              });
            }
          } catch (err) {
            if (isQuotaError(err)) markFirestoreQuotaBlocked(true);
            else console.warn('Firestore assignments backfill warning:', err);
          }
        }
        if (cancelled) return;
        assignmentsLoadedRef.current = true;
        setAssignments(list);
        if (remoteSig) setCachedSyncSignature(sigKey, remoteSig);
        safeSetLocalStorage(storageKey, JSON.stringify(list));
      } catch (err) {
        assignmentsLoadedRef.current = true;
        console.warn('Supabase assignments load warning:', err);
      }
    };

    void loadAssignments(true);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetchTime > 300000) {
        void loadAssignments(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activeDb, activeAuth]);

  // Helper: Save weights
  const handleSaveWeights = async () => {
    const total = Number(weightAttendance || 0) + Number(weightAssignments || 0) + Number(weightPTS || 0) + Number(weightASAS || 0);
    
    if (total > 100) {
      showToast?.('Total bobot tidak boleh melebihi 100%!', 'error');
      return;
    }
    
    if (total < 100) {
      const confirmSave = window.confirm(`Total bobot saat ini adalah ${total}%. Yakin ingin menyimpan? (Idealnya 100%)`);
      if (!confirmSave) return;
    }

    setIsSavingWeight(true);
    const uid = activeAuth?.currentUser?.uid || 'guest';
    const data = {
      attendance: Number(weightAttendance || 0),
      assignments: Number(weightAssignments || 0),
      pts: Number(weightPTS || 0),
      asas: Number(weightASAS || 0),
      kktp: effectiveKktp,
      userId: uid,
      updatedAt: new Date().toISOString()
    };

    try {
      const storageKey = `kaguci_grade_weights_${uid}`;
      safeSetLocalStorage(storageKey, JSON.stringify(data));

      if (activeAuth?.currentUser) {
        const ok = await mergeSupabaseDocument(uid, 'gradeWeights', uid, data);
        if (!ok) {
          showToast?.('Bobot disimpan di perangkat ini. Gagal menyinkronkan ke Supabase — periksa koneksi & policy RLS.', 'error');
          return;
        }
      }
      showToast?.('Bobot penilaian berhasil disimpan ke Supabase!', 'success');
    } catch (err) {
      console.error('Error saving weights:', err);
      showToast?.('Gagal menyimpan bobot penilaian ke cloud, tersimpan lokal.', 'error');
    } finally {
      setIsSavingWeight(false);
    }
  };

  // Helper: Enable KKTP/KKM editing
  const handleEditKktp = () => {
    isEditingKktpRef.current = true;
    setIsKktpLocked(false);
  };

  // Helper: Save KKTP/KKM threshold
  const handleSaveKktp = async () => {
    if (kktpValue === '' || isNaN(Number(kktpValue))) {
      showToast?.('Mohon isi Nilai KKTP / KKM terlebih dahulu.', 'error');
      return;
    }
    const numericKktp = Number(kktpValue);
    if (numericKktp < 0 || numericKktp > 100) {
      showToast?.('Nilai KKTP / KKM harus di antara 0 sampai 100.', 'error');
      return;
    }

    setIsSavingKktp(true);
    const uid = activeAuth?.currentUser?.uid || 'guest';
    const storageKey = `kaguci_grade_weights_${uid}`;

    let existingLocal: Record<string, unknown> = {};
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) existingLocal = JSON.parse(raw);
    } catch {
      existingLocal = {};
    }

    const updatedPayload = {
      ...existingLocal,
      attendance: Number(weightAttendance || 0),
      assignments: Number(weightAssignments || 0),
      pts: Number(weightPTS || 0),
      asas: Number(weightASAS || 0),
      kktp: numericKktp,
      userId: uid,
      updatedAt: new Date().toISOString()
    };

    try {
      safeSetLocalStorage(storageKey, JSON.stringify(updatedPayload));
      isEditingKktpRef.current = false;
      setIsKktpLocked(true);

      if (activeAuth?.currentUser) {
        const ok = await mergeSupabaseDocument(uid, 'gradeWeights', uid, {
          kktp: numericKktp,
          userId: uid,
          updatedAt: updatedPayload.updatedAt
        });
        if (!ok) {
          showToast?.(`Nilai KKTP / KKM (${numericKktp}) disimpan di perangkat ini. Gagal menyinkronkan ke Supabase.`, 'error');
          return;
        }
      }
      showToast?.(`Nilai KKTP / KKM (${numericKktp}) berhasil disimpan ke Supabase!`, 'success');
    } catch (err) {
      console.error('Error saving KKTP:', err);
      showToast?.('Nilai KKTP / KKM tersimpan lokal, gagal sinkronisasi ke cloud.', 'error');
    } finally {
      setIsSavingKktp(false);
    }
  };

  // Logic: Ensure PTS and ASAS templates exist locally for every class (zero automatic Firestore writes on mount)
  useEffect(() => {
    if (!activeAuth?.currentUser || classList.length === 0) return;
    if (!assignmentsLoadedRef.current) return;

    const uid = activeAuth.currentUser.uid;
    const missingDocs: StudentAssignment[] = [];
    for (const className of classList) {
      const classSeedKey = `${uid}__${className}`;
      if (seededClassesRef.current.has(classSeedKey)) continue;

      const defaults = ['PTS', 'ASAS'];
      for (const title of defaults) {
        const exists = assignments.some(a => a.className === className && a.title === title);
        if (!exists) {
          const id = `${uid}_${className.replace(/\s+/g, '_')}_${title}`;
          missingDocs.push({
            id,
            title,
            className,
            date: format(new Date(), 'yyyy-MM-dd'),
            scores: {},
            userId: uid,
            createdAt: new Date().toISOString()
          });
        }
      }
      seededClassesRef.current.add(classSeedKey);
    }

    if (missingDocs.length === 0) return;

    // Keep defaults in local state & localStorage; they persist to Firestore when the user saves scores
    setAssignments(prev => {
      const existingIds = new Set(prev.map(a => a.id));
      const toAdd = missingDocs.filter(d => !existingIds.has(d.id));
      if (toAdd.length === 0) return prev;
      const merged = [...prev, ...toAdd];
      safeSetLocalStorage(`kaguci_assignments_${uid}`, JSON.stringify(merged));
      return merged;
    });
  }, [classList, assignments, activeAuth]);

  // Filtered assignments for currently selected class in Input mode
  const currentClassAssignmentsInput = useMemo(() => {
    return assignments
      .filter((a) => a.className === selectedClassInput)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [assignments, selectedClassInput]);

  // Auto pick first assignment when class changes in Input mode if none selected
  useEffect(() => {
    if (currentClassAssignmentsInput.length > 0) {
      const exists = currentClassAssignmentsInput.some((a) => a.id === selectedAssignmentId);
      if (!exists) {
        setSelectedAssignmentId(currentClassAssignmentsInput[0].id);
      }
    } else {
      setSelectedAssignmentId('');
      setScoresInput({});
    }
  }, [selectedClassInput, currentClassAssignmentsInput, selectedAssignmentId]);

  // Currently selected assignment object
  const selectedAssignmentObj = useMemo(() => {
    return assignments.find((a) => a.id === selectedAssignmentId);
  }, [assignments, selectedAssignmentId]);

  // Students in selected class (Input mode) sorted by class & name
  const studentsInInputClass = useMemo(() => {
    const classSt = students.filter((s) => s.class === selectedClassInput);
    return classSt.slice().sort(compareStudentsByClass);
  }, [students, selectedClassInput]);

  // Load scores when selected assignment or class changes (without overwriting active unsaved edits)
  useEffect(() => {
    if (!selectedAssignmentId) {
      loadedContextKeyRef.current = '';
      if (!hasUnsavedChangesRef.current) {
        setScoresInput({});
        setIsScoresLocked(false);
      }
      return;
    }

    const contextKey = `${selectedAssignmentId}__${selectedClassInput}__${studentsInInputClass.map((s) => s.id).join(',')}`;
    const isContextChanged = loadedContextKeyRef.current !== contextKey;

    // Never overwrite unsaved edits if background Firestore onSnapshot refreshes assignments
    if (!isContextChanged && hasUnsavedChangesRef.current) {
      return;
    }

    const found = assignments.find((a) => a.id === selectedAssignmentId);
    if (found) {
      const strScores: Record<string, string> = {};
      const isPtsOrAsas = found.title === 'PTS' || found.title === 'ASAS';

      studentsInInputClass.forEach((st) => {
        const existingVal = found.scores?.[st.id];
        if (existingVal !== undefined && existingVal !== null && String(existingVal).trim() !== '') {
          strScores[st.id] = String(existingVal);
        } else {
          strScores[st.id] = isPtsOrAsas ? '' : '0';
        }
      });

      setScoresInput(strScores);
      loadedContextKeyRef.current = contextKey;
      if (isContextChanged) {
        hasUnsavedChangesRef.current = false;
        setHasUnsavedChanges(false);
        const hasSavedScores = Boolean(
          found.scores &&
            Object.values(found.scores).some(
              (v) => v !== undefined && v !== null && String(v).trim() !== ''
            )
        );
        setIsScoresLocked(hasSavedScores);
      }
    } else {
      const isPtsOrAsas = selectedAssignmentObj?.title === 'PTS' || selectedAssignmentObj?.title === 'ASAS';
      const strScores: Record<string, string> = {};
      studentsInInputClass.forEach((st) => {
        strScores[st.id] = isPtsOrAsas ? '' : '0';
      });
      setScoresInput(strScores);
      loadedContextKeyRef.current = contextKey;
      if (isContextChanged) {
        hasUnsavedChangesRef.current = false;
        setHasUnsavedChanges(false);
        setIsScoresLocked(false);
      }
    }
  }, [selectedAssignmentId, selectedClassInput, assignments, studentsInInputClass, selectedAssignmentObj]);

  // Edit Assignment Modal States
  const [isEditingAssignmentModal, setIsEditingAssignmentModal] = useState(false);
  const [editAssignmentTitle, setEditAssignmentTitle] = useState('');
  const [editAssignmentDate, setEditAssignmentDate] = useState('');

  // Delete Assignment Modal States
  const [deleteConfirmAssignment, setDeleteConfirmAssignment] = useState<StudentAssignment | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleOpenEditModal = () => {
    const found = assignments.find((a) => a.id === selectedAssignmentId);
    if (!found) {
      showToast?.('Pilih tugas terlebih dahulu untuk diedit.', 'error');
      return;
    }
    setEditAssignmentTitle(found.title);
    setEditAssignmentDate(found.date || inputDate);
    setIsEditingAssignmentModal(true);
  };

  const handleSaveEditAssignment = async () => {
    if (!selectedAssignmentId) return;
    const target = assignments.find((a) => a.id === selectedAssignmentId);
    if (!target) return;

    const trimmedTitle = editAssignmentTitle.trim();
    if (!trimmedTitle) {
      showToast?.('Judul tugas tidak boleh kosong.', 'error');
      return;
    }

    const updatedDoc: StudentAssignment = {
      ...target,
      title: trimmedTitle,
      date: editAssignmentDate || target.date
    };

    setIsSaving(true);
    const uid = activeAuth?.currentUser?.uid || 'guest';
    try {
      const updatedList = assignments.map((a) => (a.id === selectedAssignmentId ? updatedDoc : a));
      setAssignments(updatedList);
      safeSetLocalStorage(`kaguci_assignments_${uid}`, JSON.stringify(updatedList));
      setIsEditingAssignmentModal(false);

      if (activeAuth?.currentUser) {
        const ok = await mergeSupabaseDocument(uid, 'gradeAssignments', selectedAssignmentId, updatedDoc as unknown as Record<string, unknown>);
        if (!ok) {
          showToast?.(`Tugas "${trimmedTitle}" disimpan di perangkat ini. Gagal menyinkronkan ke Supabase.`, 'error');
          return;
        }
      }

      showToast?.(`Tugas berhasil diperbarui menjadi "${trimmedTitle}" di Supabase!`, 'success');
    } catch (err) {
      console.error('Error editing assignment:', err);
      showToast?.('Tugas tersimpan lokal, gagal sinkronisasi ke cloud.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Handler: Save New Assignment ("Simpan Tugas Baru")
  const handleSaveNewAssignment = async () => {
    const titleTrimmed = newAssignmentTitle.trim();
    if (!titleTrimmed) {
      showToast?.('Mohon isi Judul Tugas Baru terlebih dahulu.', 'error');
      return;
    }
    if (!selectedClassInput) {
      showToast?.('Mohon pilih kelas terlebih dahulu.', 'error');
      return;
    }

    const uid = activeAuth?.currentUser?.uid || 'guest';
    const newId = `assign_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const newDoc: StudentAssignment = {
      id: newId,
      title: titleTrimmed,
      className: selectedClassInput,
      date: inputDate,
      scores: {},
      userId: uid,
      createdAt: new Date().toISOString()
    };

    setIsSaving(true);
    try {
      // Save locally first so UI & Simpan Nilai work immediately even when offline or quota-limited
      const updated = [...assignments, newDoc];
      setAssignments(updated);
      safeSetLocalStorage(`kaguci_assignments_${uid}`, JSON.stringify(updated));

      const hadTypedScoresWithoutTask = !selectedAssignmentId && hasUnsavedChangesRef.current;
      if (!hadTypedScoresWithoutTask) {
        const isPtsOrAsas = titleTrimmed === 'PTS' || titleTrimmed === 'ASAS';
        const initialScores: Record<string, string> = {};
        studentsInInputClass.forEach((st) => {
          initialScores[st.id] = isPtsOrAsas ? '' : '0';
        });
        setScoresInput(initialScores);
        hasUnsavedChangesRef.current = false;
        setHasUnsavedChanges(false);
      }
      loadedContextKeyRef.current = `${newId}__${selectedClassInput}__${studentsInInputClass.map((s) => s.id).join(',')}`;
      setSelectedAssignmentId(newId);
      setIsScoresLocked(false);
      setNewAssignmentTitle('');

      if (activeAuth?.currentUser) {
        const ok = await saveSupabaseDocument(uid, 'gradeAssignments', newId, newDoc as unknown as Record<string, unknown>);
        if (!ok) {
          showToast?.(`Tugas "${titleTrimmed}" disimpan di perangkat ini. Gagal menyinkronkan ke Supabase.`, 'error');
          return;
        }
      }

      showToast?.(`Tugas "${titleTrimmed}" berhasil disimpan ke Supabase! Silakan input dan simpan nilai siswa.`, 'success');
    } catch (err) {
      console.error('Error saving assignment:', err);
      showToast?.('Tugas disimpan secara lokal (gagal sinkronisasi ke cloud).', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Handler: Save Student Scores ("Simpan Nilai")
  const handleSaveScores = async () => {
    const uid = activeAuth?.currentUser?.uid || 'guest';
    let targetAssignment = assignments.find((a) => a.id === selectedAssignmentId);
    let activeAssignId = selectedAssignmentId;
    let createdNewInSave = false;

    // If no task is selected yet but teacher typed a new title, create & save in one step
    if (!targetAssignment) {
      const pendingTitle = newAssignmentTitle.trim();
      if (!pendingTitle) {
        showToast?.('Mohon pilih tugas atau isi Judul Tugas Baru terlebih dahulu.', 'error');
        return;
      }
      if (!selectedClassInput) {
        showToast?.('Mohon pilih kelas terlebih dahulu.', 'error');
        return;
      }
      activeAssignId = `assign_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      targetAssignment = {
        id: activeAssignId,
        title: pendingTitle,
        className: selectedClassInput,
        date: inputDate,
        scores: {},
        userId: uid,
        createdAt: new Date().toISOString()
      };
      createdNewInSave = true;
    }

    setIsSaving(true);

    const isPtsOrAsas = targetAssignment.title === 'PTS' || targetAssignment.title === 'ASAS';
    const cleanScores: Record<string, number | string> = {};
    studentsInInputClass.forEach((st) => {
      const rawVal = scoresInput[st.id];
      const val = (rawVal ?? (isPtsOrAsas ? '' : '0')).toString().trim();
      if (isPtsOrAsas && val === '') {
        cleanScores[st.id] = '';
      } else {
        const num = Number(val.replace(',', '.'));
        cleanScores[st.id] = val !== '' && !isNaN(num) ? num : 0;
      }
    });

    const updatedAssignment: StudentAssignment = {
      ...targetAssignment,
      scores: cleanScores
    };

    try {
      // Persist to local state & localStorage first so data is never lost during Firestore quota limit
      const updatedList = createdNewInSave
        ? [...assignments, updatedAssignment]
        : assignments.map((a) => (a.id === activeAssignId ? updatedAssignment : a));
      setAssignments(updatedList);
      safeSetLocalStorage(`kaguci_assignments_${uid}`, JSON.stringify(updatedList));

      if (createdNewInSave) {
        setSelectedAssignmentId(activeAssignId);
        setNewAssignmentTitle('');
      }

      loadedContextKeyRef.current = `${activeAssignId}__${selectedClassInput}__${studentsInInputClass.map((s) => s.id).join(',')}`;
      hasUnsavedChangesRef.current = false;
      setHasUnsavedChanges(false);
      setIsScoresLocked(true);

      if (activeAuth?.currentUser) {
        const ok = await mergeSupabaseDocument(uid, 'gradeAssignments', activeAssignId, updatedAssignment as unknown as Record<string, unknown>);
        if (!ok) {
          showToast?.(`Nilai "${updatedAssignment.title}" disimpan di perangkat ini. Gagal menyinkronkan ke Supabase.`, 'error');
          return;
        }
      }

      showToast?.(`Nilai siswa untuk "${updatedAssignment.title}" berhasil disimpan ke Supabase!`, 'success');
    } catch (err) {
      console.error('Error saving scores:', err);
      showToast?.('Nilai tersimpan lokal di perangkat ini (sinkronisasi cloud tertunda).', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Handler: Import Excel Grades with columns [Nama Lengkap Siswa, NIS, Nilai]
  const handleImportExcelGrades = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!selectedAssignmentId) {
      showToast?.('Pilih atau buat tugas terlebih dahulu sebelum mengimpor nilai Excel.', 'error');
      e.target.value = '';
      return;
    }

    const cleanCellText = (val: unknown): string =>
      String(val ?? '')
        .replace(/[\uFEFF\u200B\u00A0]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const normalizeNameForMatch = (val: unknown): string =>
      cleanCellText(val).toLowerCase();

    const normalizeNisForMatch = (val: unknown): string =>
      cleanCellText(val).replace(/^'+/, '').trim();

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const data = new Uint8Array(evt.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];

        // Convert to JSON array of rows
        const rawJson = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1 });
        if (!rawJson || rawJson.length === 0) {
          showToast?.('File Excel kosong atau format tidak sesuai.', 'error');
          e.target.value = '';
          return;
        }

        // Find genuine header row (requires >= 2 recognized header columns so title rows or student names like "Anisa" are never misidentified as headers)
        let headerRowIdx = -1;
        let colNameIdx = -1;
        let colNisIdx = -1;
        let colScoreIdx = -1;

        for (let i = 0; i < Math.min(25, rawJson.length); i++) {
          const row = rawJson[i];
          if (!row || !Array.isArray(row)) continue;

          let rowNameIdx = -1;
          let rowNisIdx = -1;
          let rowScoreIdx = -1;
          let nonEmptyCount = 0;

          for (let j = 0; j < row.length; j++) {
            const cellStr = cleanCellText(row[j]).toLowerCase();
            if (!cellStr) continue;
            nonEmptyCount++;

            const cleanAlpha = cellStr.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

            const isNameHeader =
              cleanAlpha === 'nama' ||
              cleanAlpha === 'nama siswa' ||
              cleanAlpha === 'nama lengkap' ||
              cleanAlpha === 'nama lengkap siswa' ||
              cleanAlpha === 'peserta didik' ||
              cleanAlpha === 'nama peserta didik' ||
              cleanAlpha === 'name' ||
              cleanAlpha === 'full name' ||
              cleanAlpha.startsWith('nama ');

            const isNisHeader =
              cleanAlpha === 'nis' ||
              cleanAlpha === 'nisn' ||
              cleanAlpha === 'nis nisn' ||
              cleanAlpha === 'no induk' ||
              cleanAlpha === 'nomor induk' ||
              cleanAlpha === 'nomor induk siswa';

            const isScoreHeader =
              cleanAlpha === 'nilai' ||
              cleanAlpha === 'score' ||
              cleanAlpha === 'skor' ||
              cleanAlpha === 'angka' ||
              cleanAlpha.startsWith('nilai ') ||
              cleanAlpha.endsWith(' nilai');

            if (isNameHeader && rowNameIdx === -1) rowNameIdx = j;
            if (isNisHeader && rowNisIdx === -1) rowNisIdx = j;
            if (isScoreHeader && rowScoreIdx === -1) rowScoreIdx = j;
          }

          const matchedHeadersCount =
            (rowNameIdx !== -1 ? 1 : 0) +
            (rowNisIdx !== -1 ? 1 : 0) +
            (rowScoreIdx !== -1 ? 1 : 0);

          if (matchedHeadersCount >= 2 && nonEmptyCount >= 2) {
            headerRowIdx = i;
            colNameIdx = rowNameIdx;
            colNisIdx = rowNisIdx;
            colScoreIdx = rowScoreIdx;
            break;
          }
        }

        // Determine column indices & starting data row
        let startDataRowIdx = 0;
        if (headerRowIdx !== -1) {
          startDataRowIdx = headerRowIdx + 1;
          if (colNameIdx === -1) colNameIdx = 0;
          // If header row has Name + NIS but score column uses custom task title (e.g. "Tugas 1"), pick next available column
          if (colScoreIdx === -1) {
            const headerRow = rawJson[headerRowIdx] || [];
            const selectedTitle = cleanCellText(selectedAssignmentObj?.title).toLowerCase();
            const titleColIdx = selectedTitle
              ? headerRow.findIndex((cell) => cleanCellText(cell).toLowerCase() === selectedTitle)
              : -1;
            if (titleColIdx !== -1 && titleColIdx !== colNameIdx && titleColIdx !== colNisIdx) {
              colScoreIdx = titleColIdx;
            } else {
              const usedCols = new Set([colNameIdx, colNisIdx].filter((idx) => idx !== -1));
              let candidate = Math.max(colNameIdx, colNisIdx, 0) + 1;
              while (usedCols.has(candidate)) candidate++;
              colScoreIdx = candidate;
            }
          }
        } else {
          // No header row found -> start reading from row 0 so the first student (nomor absen 1) is NOT skipped
          startDataRowIdx = 0;
          const firstRow = rawJson[0] || [];
          const firstCellStr = cleanCellText(firstRow[0]);
          const secondCellStr = cleanCellText(firstRow[1]);
          // Detect if column 0 is serial number (e.g. "1") and column 1 is student name
          if (firstRow.length >= 4 && /^\d+$/.test(firstCellStr) && Number(firstCellStr) === 1 && secondCellStr && !/^\d+$/.test(secondCellStr)) {
            colNameIdx = 1;
            colNisIdx = 2;
            colScoreIdx = 3;
          } else if (firstRow.length === 2) {
            colNameIdx = 0;
            colNisIdx = -1;
            colScoreIdx = 1;
          } else {
            colNameIdx = 0;
            colNisIdx = 1;
            colScoreIdx = 2;
          }
        }

        const newScoresInput = { ...scoresInput };
        let matchedCount = 0;
        const isPtsOrAsas = selectedAssignmentObj?.title === 'PTS' || selectedAssignmentObj?.title === 'ASAS';

        for (let i = startDataRowIdx; i < rawJson.length; i++) {
          const row = rawJson[i];
          if (!row || !Array.isArray(row) || row.length === 0) continue;

          const nameVal = colNameIdx !== -1 ? normalizeNameForMatch(row[colNameIdx]) : '';
          const nisVal = colNisIdx !== -1 ? normalizeNisForMatch(row[colNisIdx]) : '';
          const rawScore = colScoreIdx !== -1 ? row[colScoreIdx] : undefined;

          if (!nameVal && !nisVal) continue;

          // Match student in current class by NIS (exact or leading-zero normalized) or normalized Name
          const matchedStudent = studentsInInputClass.find((st) => {
            const stNis = normalizeNisForMatch(st.nisn);
            const stName = normalizeNameForMatch(st.name);

            if (nisVal && stNis) {
              if (stNis === nisVal) return true;
              const nisDigits = nisVal.replace(/\D/g, '').replace(/^0+/, '');
              const stNisDigits = stNis.replace(/\D/g, '').replace(/^0+/, '');
              if (nisDigits.length >= 4 && nisDigits === stNisDigits) return true;
            }
            if (nameVal && stName === nameVal) return true;
            return false;
          });

          if (matchedStudent) {
            const scoreStr = cleanCellText(rawScore).replace(',', '.');
            if (scoreStr !== '') {
              const numScore = Number(scoreStr);
              const finalScore = !isNaN(numScore) ? numScore : 0;
              newScoresInput[matchedStudent.id] = String(finalScore);
              matchedCount++;
            } else {
              newScoresInput[matchedStudent.id] = isPtsOrAsas ? '' : '0';
              matchedCount++;
            }
          }
        }

        hasUnsavedChangesRef.current = true;
        setHasUnsavedChanges(true);
        setIsScoresLocked(false);
        setScoresInput(newScoresInput);
        showToast?.(`Berhasil mengimpor nilai untuk ${matchedCount} siswa dari Excel! Klik "Simpan Nilai" untuk menyimpan ke database.`, 'success');
      } catch (err) {
        console.error('Error parsing excel grades:', err);
        showToast?.('Gagal membaca file Excel. Pastikan format kolom [Nama Lengkap Siswa, NIS, Nilai].', 'error');
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // Handler: Open Delete Assignment Confirmation Modal
  const handleOpenDeleteConfirm = (assignId: string) => {
    const found = assignments.find((a) => a.id === assignId);
    if (!found) {
      showToast?.('Pilih tugas terlebih dahulu untuk dihapus.', 'error');
      return;
    }
    setDeleteConfirmAssignment(found);
  };

  // Handler: Perform Delete Assignment
  const handleConfirmDeleteAssignment = async () => {
    if (!deleteConfirmAssignment) return;
    const target = deleteConfirmAssignment;
    const uid = activeAuth?.currentUser?.uid || 'guest';
    setIsDeleting(true);

    try {
      const updatedList = assignments.filter((a) => a.id !== target.id);
      setAssignments(updatedList);
      safeSetLocalStorage(`kaguci_assignments_${uid}`, JSON.stringify(updatedList));

      if (selectedAssignmentId === target.id) {
        setSelectedAssignmentId('');
      }
      setDeleteConfirmAssignment(null);

      if (activeAuth?.currentUser) {
        const ok = await deleteSupabaseDocument(uid, 'gradeAssignments', target.id);
        if (!ok) {
          showToast?.(`Tugas "${target.title}" dihapus di perangkat ini. Gagal menghapus dari Supabase.`, 'error');
          return;
        }
      }

      showToast?.(`Tugas "${target.title}" telah berhasil dihapus dari Supabase.`, 'info');
    } catch (err) {
      console.error('Error deleting assignment:', err);
      showToast?.('Gagal menghapus tugas dari cloud.', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // --- PREVIEW NILAI DATA COMPUTATIONS ---

  // Assignments in current Preview selected class
  const classAssignmentsPreview = useMemo(() => {
    return assignments
      .filter((a) => a.className === selectedClassPreview)
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [assignments, selectedClassPreview]);

  // Filtered assignments based on dropdown "Pilih Tugas (Filter)"
  const activeAssignmentsColumns = useMemo(() => {
    if (assignmentFilterPreview === 'all' || !assignmentFilterPreview) {
      return classAssignmentsPreview;
    }
    return classAssignmentsPreview.filter((a) => a.id === assignmentFilterPreview);
  }, [classAssignmentsPreview, assignmentFilterPreview]);

  // Students in selected preview class
  const studentsInPreviewClass = useMemo(() => {
    let list = students.filter((s) => s.class === selectedClassPreview);
    if (searchStudentQuery.trim()) {
      const q = searchStudentQuery.toLowerCase().trim();
      list = list.filter((s) => s.name.toLowerCase().includes(q) || (s.nisn && s.nisn.toLowerCase().includes(q)));
    }
    return list.slice().sort(compareStudentsByClass);
  }, [students, selectedClassPreview, searchStudentQuery]);

  // Helper: Check student grade completeness ("Sudah Lengkap" vs "Belum Lengkap")
  const getStudentCompleteness = (
    studentId: string,
    columnsToCheck: StudentAssignment[],
    forceSingleFilter?: boolean
  ) => {
    const isSingleFilter =
      forceSingleFilter !== undefined
        ? forceSingleFilter
        : assignmentFilterPreview !== 'all' && columnsToCheck.length === 1;

    let requiredAssignments = columnsToCheck;

    if (!isSingleFilter) {
      const activeOnes = columnsToCheck.filter((assign) => {
        const upperTitle = assign.title.trim().toUpperCase();
        if (upperTitle !== 'PTS' && upperTitle !== 'ASAS') {
          return true;
        }
        // Include PTS / ASAS in completeness check once at least one student in class has a recorded score
        return Object.values(assign.scores || {}).some(
          (v) => v !== undefined && v !== null && String(v).trim() !== '' && String(v).trim() !== '-'
        );
      });
      requiredAssignments = activeOnes.length > 0 ? activeOnes : columnsToCheck;
    }

    if (requiredAssignments.length === 0) {
      return {
        isComplete: true,
        missingTitles: [] as string[],
        filledCount: 0,
        requiredCount: 0,
        requiredIds: new Set<string>()
      };
    }

    const missingTitles: string[] = [];
    const requiredIds = new Set<string>(requiredAssignments.map((a) => a.id));

    requiredAssignments.forEach((assign) => {
      const rawVal = assign.scores?.[studentId];
      const strVal = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : '';
      const numVal = Number(strVal);
      // 0 (default for unsubmitted tasks/exams), blank, or '-' indicates incomplete
      const isMissing = strVal === '' || strVal === '-' || isNaN(numVal) || numVal <= 0;
      if (isMissing) {
        missingTitles.push(assign.title);
      }
    });

    return {
      isComplete: missingTitles.length === 0,
      missingTitles,
      filledCount: requiredAssignments.length - missingTitles.length,
      requiredCount: requiredAssignments.length,
      requiredIds
    };
  };

  // Completeness map and filtered lists for Preview & Excel Preview Modal
  const studentCompletenessMap = useMemo(() => {
    const map: Record<
      string,
      { isComplete: boolean; missingTitles: string[]; filledCount: number; requiredCount: number; requiredIds: Set<string> }
    > = {};
    studentsInPreviewClass.forEach((student) => {
      map[student.id] = getStudentCompleteness(student.id, activeAssignmentsColumns);
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentsInPreviewClass, activeAssignmentsColumns, assignmentFilterPreview]);

  const completeStudentsPreview = useMemo(() => {
    return studentsInPreviewClass.filter((s) => studentCompletenessMap[s.id]?.isComplete);
  }, [studentsInPreviewClass, studentCompletenessMap]);

  const incompleteStudentsPreview = useMemo(() => {
    return studentsInPreviewClass.filter((s) => !studentCompletenessMap[s.id]?.isComplete);
  }, [studentsInPreviewClass, studentCompletenessMap]);

  const filteredPreviewStudents = useMemo(() => {
    if (completenessFilterPreview === 'complete') return completeStudentsPreview;
    if (completenessFilterPreview === 'incomplete') return incompleteStudentsPreview;
    return studentsInPreviewClass;
  }, [completenessFilterPreview, studentsInPreviewClass, completeStudentsPreview, incompleteStudentsPreview]);

  const excelPreviewStudents = useMemo(() => {
    if (excelPreviewFilter === 'complete') return completeStudentsPreview;
    if (excelPreviewFilter === 'incomplete') return incompleteStudentsPreview;
    return studentsInPreviewClass;
  }, [excelPreviewFilter, studentsInPreviewClass, completeStudentsPreview, incompleteStudentsPreview]);

  const sortedClassList = useMemo(() => {
    return classList.slice().sort(compareClasses);
  }, [classList]);

  const allClassesExcelSummary = useMemo(() => {
    const classEntries = sortedClassList
      .map((cls) => {
        const clsStudents = students.filter((s) => s.class === cls).slice().sort(compareStudentsByClass);
        const clsAssignments = assignments
          .filter((a) => a.className === cls)
          .sort((a, b) => a.date.localeCompare(b.date));
        const compMap: Record<
          string,
          { isComplete: boolean; missingTitles: string[]; filledCount: number; requiredCount: number; requiredIds: Set<string> }
        > = {};
        let completeCount = 0;
        let incompleteCount = 0;
        clsStudents.forEach((student) => {
          const comp = getStudentCompleteness(student.id, clsAssignments, false);
          compMap[student.id] = comp;
          if (comp.isComplete) {
            completeCount++;
          } else {
            incompleteCount++;
          }
        });
        return {
          className: cls,
          students: clsStudents,
          assignments: clsAssignments,
          completenessMap: compMap,
          completeCount,
          incompleteCount
        };
      })
      .filter((entry) => entry.students.length > 0);

    const totalStudents = classEntries.reduce((sum, item) => sum + item.students.length, 0);
    const totalComplete = classEntries.reduce((sum, item) => sum + item.completeCount, 0);
    const totalIncomplete = classEntries.reduce((sum, item) => sum + item.incompleteCount, 0);

    return {
      entries: classEntries,
      classCount: classEntries.length,
      totalStudents,
      totalComplete,
      totalIncomplete
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedClassList, students, assignments]);

  const activeModalAllClassEntry = useMemo(() => {
    if (allClassesExcelSummary.entries.length === 0) return null;
    const found = allClassesExcelSummary.entries.find((e) => e.className === excelPreviewAllClassTarget);
    return found || allClassesExcelSummary.entries[0];
  }, [allClassesExcelSummary, excelPreviewAllClassTarget]);

  const modalPreviewStudents = useMemo(() => {
    if (excelExportScope === 'single') {
      return excelPreviewStudents;
    }
    if (!activeModalAllClassEntry) return [];
    if (excelPreviewFilter === 'complete') {
      return activeModalAllClassEntry.students.filter(
        (s) => activeModalAllClassEntry.completenessMap[s.id]?.isComplete
      );
    }
    if (excelPreviewFilter === 'incomplete') {
      return activeModalAllClassEntry.students.filter(
        (s) => !activeModalAllClassEntry.completenessMap[s.id]?.isComplete
      );
    }
    return activeModalAllClassEntry.students;
  }, [excelExportScope, excelPreviewStudents, activeModalAllClassEntry, excelPreviewFilter]);

  const modalTargetClass =
    excelExportScope === 'single' ? selectedClassPreview : activeModalAllClassEntry?.className || '';
  const modalClassAssignments =
    excelExportScope === 'single' ? classAssignmentsPreview : activeModalAllClassEntry?.assignments || [];
  const modalAssignmentsColumns =
    excelExportScope === 'single' ? activeAssignmentsColumns : activeModalAllClassEntry?.assignments || [];
  const modalCompletenessMap =
    excelExportScope === 'single' ? studentCompletenessMap : activeModalAllClassEntry?.completenessMap || {};
  const modalDownloadCount =
    excelExportScope === 'single'
      ? excelPreviewStudents.length
      : excelPreviewFilter === 'complete'
      ? allClassesExcelSummary.totalComplete
      : excelPreviewFilter === 'incomplete'
      ? allClassesExcelSummary.totalIncomplete
      : allClassesExcelSummary.totalStudents;

  // Compute incomplete students list for WhatsApp notification (supports live scoresInput on Input tab)
  const computeWaIncompleteData = (scope: 'selected' | 'all', sourceTab: 'input' | 'preview') => {
    const className = sourceTab === 'input' ? selectedClassInput : selectedClassPreview;
    const baseStudents =
      sourceTab === 'input'
        ? studentsInInputClass
        : students.filter((s) => s.class === selectedClassPreview).slice().sort(compareStudentsByClass);
    const classAssignments =
      sourceTab === 'input'
        ? currentClassAssignmentsInput
        : classAssignmentsPreview;

    const isScoreMissing = (rawVal: unknown): boolean => {
      const strVal = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : '';
      const numVal = Number(strVal);
      return strVal === '' || strVal === '-' || isNaN(numVal) || numVal <= 0;
    };

    const getEffectiveScore = (assign: StudentAssignment, studentId: string): unknown => {
      if (sourceTab === 'input' && assign.id === selectedAssignmentId && scoresInput[studentId] !== undefined) {
        return scoresInput[studentId];
      }
      return assign.scores?.[studentId];
    };

    const singleAssign =
      sourceTab === 'input'
        ? selectedAssignmentObj
        : assignmentFilterPreview !== 'all'
        ? classAssignments.find((a) => a.id === assignmentFilterPreview)
        : classAssignments[0];

    let targetAssignments: StudentAssignment[] = [];
    if (scope === 'selected' && singleAssign) {
      targetAssignments = [singleAssign];
    } else {
      const activeOnes = classAssignments.filter((assign) => {
        const upperTitle = assign.title.trim().toUpperCase();
        if (upperTitle !== 'PTS' && upperTitle !== 'ASAS') return true;
        return baseStudents.some((st) => !isScoreMissing(getEffectiveScore(assign, st.id)));
      });
      targetAssignments = activeOnes.length > 0 ? activeOnes : classAssignments;
    }

    const incompleteItems: Array<{ student: Student; missingTitles: string[] }> = [];
    baseStudents.forEach((student) => {
      if (targetAssignments.length === 0) return;
      const missingTitles: string[] = [];
      targetAssignments.forEach((assign) => {
        if (isScoreMissing(getEffectiveScore(assign, student.id))) {
          missingTitles.push(assign.title);
        }
      });
      if (missingTitles.length > 0) {
        incompleteItems.push({ student, missingTitles });
      }
    });

    return {
      className,
      singleAssign,
      targetAssignments,
      incompleteItems,
      totalStudents: baseStudents.length
    };
  };

  const buildWaFormalMessage = (scope: 'selected' | 'all', sourceTab: 'input' | 'preview'): string => {
    const { className, singleAssign, targetAssignments, incompleteItems } = computeWaIncompleteData(scope, sourceTab);
    const { teacherName, teacherTitle } = getTeacherSignerInfo();
    const mapelLabel = (selectedMapelForSign || effectiveProfile.mataPelajaran || '').trim();
    const todayFormatted = format(new Date(), 'EEEE, dd MMMM yyyy', { locale: id });

    const scopeLabel =
      scope === 'selected' && singleAssign
        ? `${singleAssign.title}${singleAssign.date ? ` (${singleAssign.date})` : ''}`
        : `Semua Tugas / Penilaian (${targetAssignments.length} tugas)`;

    const lines: string[] = [
      'Bismillah',
      "Assalamu'alaikum Warahmatullahi Wabarakatuh.",
      '',
      'Yth. Bapak/Ibu Orang Tua/Wali Siswa serta Ananda sekalian,',
      'Dengan hormat, bersama ini kami sampaikan informasi rekapitulasi siswa yang *belum melengkapi tugas/penilaian* sebagai berikut:',
      '',
      `*Kelas:* ${className || '-'}`
    ];

    if (mapelLabel) {
      lines.push(`*Mata Pelajaran:* ${mapelLabel}`);
    }
    lines.push(`*Cakupan Tugas:* ${scopeLabel}`);
    lines.push(`*Tanggal Informasi:* ${todayFormatted}`);
    lines.push('');

    if (targetAssignments.length === 0) {
      lines.push('_Belum ada tugas yang dibuat untuk kelas ini._');
    } else if (incompleteItems.length === 0) {
      lines.push('_Alhamdulillah, seluruh siswa pada kelas ini telah melengkapi tugas/penilaian._');
    } else {
      lines.push(`*Daftar Siswa Belum Lengkap (${incompleteItems.length} siswa):*`);
      incompleteItems.forEach((item, idx) => {
        const missingCount = item.missingTitles.length;
        lines.push(`${idx + 1}. ${item.student.name} (*${missingCount}* Tugas yang belum. ${item.missingTitles.join(', ')})`);
      });
    }

    lines.push('');
    lines.push('Mohon kiranya Ananda yang tercantum di atas dapat segera melengkapi dan mengumpulkan tugas/penilaian tersebut. Atas perhatian, kerja sama, dan dukungan Bapak/Ibu sekalian, kami ucapkan terima kasih.');
    lines.push('');
    lines.push("Wassalamu'alaikum Warahmatullahi Wabarakatuh.");

    const cleanTeacherName = teacherName && !teacherName.startsWith('(') ? teacherName : '';
    if (cleanTeacherName || teacherTitle) {
      lines.push('');
      lines.push('Hormat kami,');
      if (cleanTeacherName) lines.push(cleanTeacherName);
      if (teacherTitle) lines.push(teacherTitle);
    }

    return lines.join('\n');
  };

  const handleOpenWaModal = (sourceTab: 'input' | 'preview') => {
    const className = sourceTab === 'input' ? selectedClassInput : selectedClassPreview;
    if (!className) {
      showToast?.('Mohon pilih kelas terlebih dahulu.', 'error');
      return;
    }
    const hasSelected =
      sourceTab === 'input'
        ? Boolean(selectedAssignmentObj)
        : assignmentFilterPreview !== 'all';
    const defaultScope: 'selected' | 'all' = hasSelected ? 'selected' : 'all';
    setWaSourceTab(sourceTab);
    setWaScope(defaultScope);
    setWaCustomMessage(buildWaFormalMessage(defaultScope, sourceTab));
    setWaCopied(false);
    setIsWaModalOpen(true);
  };

  const handleChangeWaScope = (nextScope: 'selected' | 'all') => {
    setWaScope(nextScope);
    setWaCustomMessage(buildWaFormalMessage(nextScope, waSourceTab));
    setWaCopied(false);
  };

  const handleCopyWaMessage = async () => {
    try {
      await navigator.clipboard.writeText(waCustomMessage);
      setWaCopied(true);
      showToast?.('Pesan WhatsApp berhasil disalin.', 'success');
      setTimeout(() => setWaCopied(false), 2500);
    } catch {
      showToast?.('Tidak dapat menyalin otomatis. Silakan blok dan salin teks secara manual.', 'info');
    }
  };

  const waModalSummary = useMemo(() => {
    if (!isWaModalOpen) return null;
    return computeWaIncompleteData(waScope, waSourceTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isWaModalOpen, waScope, waSourceTab, students, assignments, scoresInput, selectedClassInput, selectedClassPreview, selectedAssignmentId, assignmentFilterPreview]);

  // Helper: Calculate attendance percentage (rounded integer, no '%' symbol, no decimals)
  const getStudentAttendanceScore = (studentId: string, className: string): number => {
    if (!attendanceSessions || attendanceSessions.length === 0) return 0;
    const classSessions = attendanceSessions.filter((s) => s.className === className);
    if (classSessions.length === 0) return 0;

    let totalRecorded = 0;
    let hadirCount = 0;

    classSessions.forEach((session) => {
      const status = session.records?.[studentId];
      if (status) {
        totalRecorded++;
        if (status === 'Hadir' || status === 'Dispen') {
          hadirCount++;
        }
      }
    });

    if (totalRecorded === 0) return 0;
    return Math.round((hadirCount / totalRecorded) * 100);
  };

  // Helper: Calculate Nilai Rapor based on weights
  const calculateRaporScore = (studentId: string, className: string, assignmentsForClass: StudentAssignment[]) => {
    const attendanceScore = getStudentAttendanceScore(studentId, className);
    
    const ptsAssign = assignmentsForClass.find(a => a.title.toUpperCase() === 'PTS');
    const asasAssign = assignmentsForClass.find(a => a.title.toUpperCase() === 'ASAS');
    const otherAssigns = assignmentsForClass.filter(a => a.title.toUpperCase() !== 'PTS' && a.title.toUpperCase() !== 'ASAS');

    const ptsScore = ptsAssign?.scores?.[studentId] ? Number(ptsAssign.scores[studentId]) : 0;
    const asasScore = asasAssign?.scores?.[studentId] ? Number(asasAssign.scores[studentId]) : 0;

    let totalOther = 0;
    let otherCount = 0;
    otherAssigns.forEach(a => {
      const s = a.scores?.[studentId];
      if (s !== undefined && s !== null && s !== '' && !isNaN(Number(s))) {
        totalOther += Number(s);
        otherCount++;
      }
    });
    const avgOther = otherCount > 0 ? totalOther / otherCount : 0;

    // Weight calculation using state
    const weightedAtt = (attendanceScore * Number(weightAttendance || 0)) / 100;
    const weightedAsgn = (avgOther * Number(weightAssignments || 0)) / 100;
    const weightedPTS = (ptsScore * Number(weightPTS || 0)) / 100;
    const weightedASAS = (asasScore * Number(weightASAS || 0)) / 100;

    return Math.round(weightedAtt + weightedAsgn + weightedPTS + weightedASAS);
  };

  // Helper: Build a styled Excel worksheet for a single class
  const buildClassExcelWorksheet = (
    targetClass: string,
    studentList: Student[],
    assignmentList: StudentAssignment[],
    options?: {
      allClassAssignmentsForRapor?: StudentAssignment[];
      completenessFilter?: 'all' | 'complete' | 'incomplete';
      includeStatusColumn?: boolean;
      includeSignatures?: boolean;
      completenessOverrideMap?: Record<
        string,
        { isComplete: boolean; missingTitles: string[]; filledCount: number; requiredCount: number; requiredIds: Set<string> }
      >;
    }
  ) => {
    const completenessFilter = options?.completenessFilter || 'all';
    const includeStatusColumn = Boolean(options?.includeStatusColumn);
    const includeSignatures = options?.includeSignatures !== false;
    const raporAssignmentsSource = options?.allClassAssignmentsForRapor || assignmentList;

    const rawMapel = (selectedMapelForSign || effectiveProfile.mataPelajaran || '').trim();
    const mapel = rawMapel ? rawMapel.toUpperCase() : '';
    const tahun = (effectiveProfile.tahunPelajaran || '').trim();
    const tanggalUpdateStr = format(new Date(), 'dd MMMM yyyy', { locale: id });

    // 1. Table Headers: with optional Status Kelengkapan, "Nilai Rapor", and "Ketuntasan (KKM)"
    const ketuntasanHeader = `Ketuntasan\n(KKM ${effectiveKktp})`;
    const tableHeaders = ['No', 'Nama Lengkap Siswa', 'Nis', 'Nilai Kehadiran'];
    assignmentList.forEach((assign) => {
      tableHeaders.push(assign.title);
    });
    if (includeStatusColumn) {
      tableHeaders.push('Status Kelengkapan');
    }
    if (assignmentList.length > 0) {
      tableHeaders.push('Nilai Rapor');
      tableHeaders.push(ketuntasanHeader);
    }

    const numCols = Math.max(tableHeaders.length, 4);

    // 2. Data Rows
    const tableDataRows = studentList.map((student, idx) => {
      const rowData: (string | number)[] = [
        idx + 1,
        student.name,
        student.nisn || '-',
        getStudentAttendanceScore(student.id, targetClass)
      ];

      assignmentList.forEach((assign) => {
        const val = assign.scores?.[student.id];
        const isPtsOrAsas = assign.title.trim().toUpperCase() === 'PTS' || assign.title.trim().toUpperCase() === 'ASAS';
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          const num = Number(val);
          if (!isNaN(num)) {
            rowData.push(num);
          } else {
            rowData.push(String(val));
          }
        } else {
          rowData.push(isPtsOrAsas ? '-' : 0);
        }
      });

      if (includeStatusColumn) {
        const comp =
          options?.completenessOverrideMap?.[student.id] ||
          getStudentCompleteness(student.id, assignmentList);
        rowData.push(
          comp.isComplete
            ? 'Sudah Lengkap'
            : `Belum Lengkap (${comp.missingTitles.length} Tugas: ${comp.missingTitles.join(', ')})`
        );
      }

      if (assignmentList.length > 0) {
        const raporScore = calculateRaporScore(student.id, targetClass, raporAssignmentsSource);
        rowData.push(raporScore);
        rowData.push(raporScore >= effectiveKktp ? 'Tuntas' : 'Belum Tuntas');
      }

      return rowData;
    });

    // 3. Official Kop Surat & Title Rows
    const filterTitleTag =
      completenessFilter === 'complete'
        ? ' (NILAI SUDAH LENGKAP)'
        : completenessFilter === 'incomplete'
        ? ' (NILAI BELUM LENGKAP)'
        : '';
    const rowTitle1 = ['PEMERINTAH PROVINSI JAWA BARAT'];
    const rowTitle2 = ['DINAS PENDIDIKAN PROVINSI JAWA BARAT'];
    const rowTitle3 = ['CABANG DINAS PENDIDIKAN WILAYAH VI'];
    const rowTitle4 = ['SMA NEGERI 1 CILILIN'];
    const rowTitle5 = ['Jalan Radio Cililin Telp. (022) 6940049 Cililin, Kab. Bandung Barat 40562'];
    const rowTitle6 = ['Website: www.sman1cililin.sch.id | Email: sman1_cililin@yahoo.co.id'];
    const rowTitle7 = [
      (mapel ? `REKAPITULASI NILAI MATA PELAJARAN ${mapel}` : 'REKAPITULASI NILAI MATA PELAJARAN') + filterTitleTag
    ];
    const rowTitle8 = [tahun ? `TAHUN PELAJARAN ${tahun}` : 'TAHUN PELAJARAN'];

    // Row 9: Split into Left: Tanggal Update Data, Right: Kelas
    const splitCol = Math.max(Math.floor(numCols / 2), 2);
    const rowTitle9 = Array(numCols).fill('');
    rowTitle9[0] = `Tanggal Update Data : ${tanggalUpdateStr}`;
    rowTitle9[splitCol] = `Kelas : ${targetClass} (${studentList.length} Siswa)`;

    // Pad title rows with empty strings so all merged cells are initialized
    for (let i = 1; i < numCols; i++) {
      rowTitle1.push('');
      rowTitle2.push('');
      rowTitle3.push('');
      rowTitle4.push('');
      rowTitle5.push('');
      rowTitle6.push('');
      rowTitle7.push('');
      rowTitle8.push('');
    }

    const emptyRow1 = Array(numCols).fill('');
    const emptyRow2 = Array(numCols).fill('');

    // 4. Symmetrical Signature Rows (Seperti Laporan Kehadiran Siswa)
    const leftSigner = getSignerDetails(leftSignerRole);
    const midSigner = getSignerDetails(midSignerRole);
    const is3Signers = leftSigner.enabled && midSigner.enabled;
    const { teacherTitle, teacherName, teacherNIP } = getTeacherSignerInfo(mapel);

    const colSpan = is3Signers
      ? Math.max(2, Math.floor(numCols / 4))
      : Math.max(2, Math.min(4, Math.floor(numCols / 3)));

    const leftStartCol = 0;
    const leftEndCol = leftStartCol + colSpan - 1;

    const rightStartCol = numCols - colSpan;
    const rightEndCol = numCols - 1;

    const midStartCol = Math.floor((numCols - colSpan) / 2);
    const midEndCol = midStartCol + colSpan - 1;

    const createSigRow = () => Array(numCols).fill('');

    const sigRow1 = createSigRow();
    if (leftSigner.enabled) sigRow1[leftStartCol] = 'Mengetahui,';
    if (is3Signers) sigRow1[midStartCol] = 'Mengetahui,';
    sigRow1[rightStartCol] = `Cililin, ${tanggalUpdateStr}`;

    const sigRow2 = createSigRow();
    if (leftSigner.enabled) sigRow2[leftStartCol] = leftSigner.title;
    if (is3Signers) sigRow2[midStartCol] = midSigner.title;
    sigRow2[rightStartCol] = teacherTitle;

    const sigRow3 = createSigRow();
    const sigRow4 = createSigRow();
    const sigRow5 = createSigRow();

    const sigRow6 = createSigRow();
    if (leftSigner.enabled) sigRow6[leftStartCol] = leftSigner.name;
    if (is3Signers) sigRow6[midStartCol] = midSigner.name;
    sigRow6[rightStartCol] = teacherName;

    const sigRow7 = createSigRow();
    if (leftSigner.enabled) sigRow7[leftStartCol] = leftSigner.nip;
    if (is3Signers) sigRow7[midStartCol] = midSigner.nip;
    sigRow7[rightStartCol] = teacherNIP;

    const emptySigSpacer1 = createSigRow();
    const emptySigSpacer2 = createSigRow();

    const aoa: (string | number)[][] = [
      rowTitle1,
      rowTitle2,
      rowTitle3,
      rowTitle4,
      rowTitle5,
      rowTitle6,
      emptyRow1,
      rowTitle7,
      rowTitle8,
      rowTitle9,
      emptyRow2,
      tableHeaders,
      ...tableDataRows,
      ...(includeSignatures
        ? [
            emptySigSpacer1,
            emptySigSpacer2,
            sigRow1,
            sigRow2,
            sigRow3,
            sigRow4,
            sigRow5,
            sigRow6,
            sigRow7
          ]
        : [])
    ];

    const worksheet = XLSX.utils.aoa_to_sheet(aoa);

    // 5. Merge Title Rows & Signature Rows across used columns for perfect symmetry
    const startDataRow = 12;
    const endDataRow = startDataRow + tableDataRows.length - 1;
    const sigStartRow = endDataRow + 3;
    const sigRowIndices = includeSignatures ? [0, 1, 2, 3, 4, 5, 6].map((offset) => sigStartRow + offset) : [];

    worksheet['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: numCols - 1 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: numCols - 1 } },
      { s: { r: 2, c: 0 }, e: { r: 2, c: numCols - 1 } },
      { s: { r: 3, c: 0 }, e: { r: 3, c: numCols - 1 } },
      { s: { r: 4, c: 0 }, e: { r: 4, c: numCols - 1 } },
      { s: { r: 5, c: 0 }, e: { r: 5, c: numCols - 1 } },
      { s: { r: 7, c: 0 }, e: { r: 7, c: numCols - 1 } },
      { s: { r: 8, c: 0 }, e: { r: 8, c: numCols - 1 } },
      { s: { r: 9, c: 0 }, e: { r: 9, c: splitCol - 1 } },
      { s: { r: 9, c: splitCol }, e: { r: 9, c: numCols - 1 } }
    ];

    const merges = worksheet['!merges'] ?? [];
    if (includeSignatures) {
      sigRowIndices.forEach((r) => {
        if (leftSigner.enabled) {
          merges.push({ s: { r, c: leftStartCol }, e: { r, c: leftEndCol } });
        }
        if (is3Signers) {
          merges.push({ s: { r, c: midStartCol }, e: { r, c: midEndCol } });
        }
        merges.push({ s: { r, c: rightStartCol }, e: { r, c: rightEndCol } });
      });
    }
    worksheet['!merges'] = merges;

    // 6. Column Widths
    worksheet['!cols'] = tableHeaders.map((header) => {
      if (header === 'No') return { wch: 6 };
      if (header === 'Nis') return { wch: 14 };
      if (header === 'Nilai Kehadiran') return { wch: 16 };
      if (header === 'Status Kelengkapan') return { wch: 28 };
      if (header === 'Nilai Rapor') return { wch: 15 };
      if (header.startsWith('Ketuntasan')) return { wch: 18 };
      if (header === 'Nama Lengkap Siswa' || header === 'Nama Siswa') return { wch: 28 };
      return { wch: 15 };
    });

    // 7. Row Heights
    worksheet['!rows'] = [
      { hpt: 20 },
      { hpt: 20 },
      { hpt: 20 },
      { hpt: 24 },
      { hpt: 16 },
      { hpt: 18 },
      { hpt: 10 },
      { hpt: 22 },
      { hpt: 20 },
      { hpt: 18 },
      { hpt: 10 },
      { hpt: 40 }
    ];

    for (let r = 0; r < tableDataRows.length; r++) {
      worksheet['!rows'].push({ hpt: 20 });
    }

    worksheet['!rows'].push(
      { hpt: 12 },
      { hpt: 12 },
      { hpt: 20 },
      { hpt: 20 },
      { hpt: 16 },
      { hpt: 16 },
      { hpt: 16 },
      { hpt: 22 },
      { hpt: 18 }
    );

    // 8. Styling Cells
    for (let c = 0; c < numCols; c++) {
      for (let r = 0; r <= 2; r++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (worksheet[ref]) {
          worksheet[ref].s = {
            font: { bold: true, sz: 13, name: 'Calibri', color: { rgb: '0F172A' } },
            alignment: { horizontal: 'center', vertical: 'center' }
          };
        }
      }

      const ref3 = XLSX.utils.encode_cell({ r: 3, c });
      if (worksheet[ref3]) {
        worksheet[ref3].s = {
          font: { bold: true, sz: 16, name: 'Calibri', color: { rgb: '0F172A' } },
          alignment: { horizontal: 'center', vertical: 'center' }
        };
      }

      const ref4 = XLSX.utils.encode_cell({ r: 4, c });
      if (worksheet[ref4]) {
        worksheet[ref4].s = {
          font: { italic: true, sz: 9.5, name: 'Calibri', color: { rgb: '334155' } },
          alignment: { horizontal: 'center', vertical: 'center' }
        };
      }

      const ref5 = XLSX.utils.encode_cell({ r: 5, c });
      if (worksheet[ref5]) {
        worksheet[ref5].s = {
          font: { sz: 9, name: 'Calibri', color: { rgb: '475569' } },
          alignment: { horizontal: 'center', vertical: 'center' },
          border: { bottom: { style: 'double', color: { rgb: '0F172A' } } }
        };
      }

      const ref7 = XLSX.utils.encode_cell({ r: 7, c });
      if (worksheet[ref7]) {
        worksheet[ref7].s = {
          font: { bold: true, sz: 14, name: 'Calibri', color: { rgb: '0F172A' } },
          alignment: { horizontal: 'center', vertical: 'center' }
        };
      }

      const ref8 = XLSX.utils.encode_cell({ r: 8, c });
      if (worksheet[ref8]) {
        worksheet[ref8].s = {
          font: { bold: true, sz: 12, name: 'Calibri', color: { rgb: '0F172A' } },
          alignment: { horizontal: 'center', vertical: 'center' }
        };
      }

      if (c < splitCol) {
        const ref9Left = XLSX.utils.encode_cell({ r: 9, c });
        if (!worksheet[ref9Left]) worksheet[ref9Left] = { t: 's', v: '' };
        worksheet[ref9Left].s = {
          font: { bold: true, sz: 10, name: 'Calibri', color: { rgb: '334155' } },
          alignment: { horizontal: 'left', vertical: 'center' }
        };
      } else {
        const ref9Right = XLSX.utils.encode_cell({ r: 9, c });
        if (!worksheet[ref9Right]) worksheet[ref9Right] = { t: 's', v: '' };
        worksheet[ref9Right].s = {
          font: { bold: true, sz: 11, name: 'Calibri', color: { rgb: '0F172A' } },
          alignment: { horizontal: 'right', vertical: 'center' }
        };
      }
    }

    const tableBorder = {
      top: { style: 'thin', color: { rgb: '000000' } },
      bottom: { style: 'thin', color: { rgb: '000000' } },
      left: { style: 'thin', color: { rgb: '000000' } },
      right: { style: 'thin', color: { rgb: '000000' } }
    };

    for (let c = 0; c < numCols; c++) {
      const ref = XLSX.utils.encode_cell({ r: 11, c });
      if (!worksheet[ref]) {
        worksheet[ref] = { t: 's', v: tableHeaders[c] || '' };
      }
      const isRaporCol = tableHeaders[c] === 'Nilai Rapor';
      worksheet[ref].s = {
        font: {
          bold: true,
          color: { rgb: isRaporCol ? '15803D' : '0F172A' },
          sz: 11,
          name: 'Calibri'
        },
        fill: { fgColor: { rgb: isRaporCol ? 'DCFCE7' : 'E2E8F0' } },
        alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
        border: tableBorder
      };
    }

    for (let r = startDataRow; r <= endDataRow; r++) {
      const studentForRow = studentList[r - startDataRow];
      const rowRaporScore =
        assignmentList.length > 0 && studentForRow
          ? calculateRaporScore(studentForRow.id, targetClass, raporAssignmentsSource)
          : 0;
      const isRowTuntas = rowRaporScore >= effectiveKktp;

      for (let c = 0; c < numCols; c++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (!worksheet[ref]) {
          worksheet[ref] = { t: 's', v: '-' };
        }

        const headerTitle = tableHeaders[c];
        const isNameCol = headerTitle === 'Nama Lengkap Siswa' || headerTitle === 'Nama Siswa';
        const isRaporCol = headerTitle === 'Nilai Rapor';
        const isKetuntasanCol = Boolean(headerTitle && headerTitle.startsWith('Ketuntasan'));
        const isStatusCol = headerTitle === 'Status Kelengkapan';

        let cellValue = worksheet[ref].v;
        if (isRaporCol) {
          cellValue = rowRaporScore;
          worksheet[ref].v = cellValue;
          worksheet[ref].t = 'n';
        } else if (isKetuntasanCol) {
          cellValue = isRowTuntas ? 'Tuntas' : 'Belum Tuntas';
          worksheet[ref].v = cellValue;
          worksheet[ref].t = 's';
        }

        const statusStr = isStatusCol ? String(cellValue || '') : '';
        const isCompleteStatus = isStatusCol && statusStr.startsWith('Sudah Lengkap');
        const isIncompleteStatus = isStatusCol && statusStr.startsWith('Belum Lengkap');

        worksheet[ref].s = {
          font: {
            bold: isRaporCol || isKetuntasanCol || isStatusCol,
            color: {
              rgb: isRaporCol
                ? isRowTuntas
                  ? '15803D'
                  : 'DC2626'
                : isKetuntasanCol
                ? isRowTuntas
                  ? '15803D'
                  : 'DC2626'
                : isCompleteStatus
                ? '15803D'
                : isIncompleteStatus
                ? 'B45309'
                : '1E293B'
            },
            sz: isRaporCol ? 14 : 10,
            name: 'Calibri'
          },
          alignment: { horizontal: isNameCol || isIncompleteStatus ? 'left' : 'center', vertical: 'center', wrapText: true },
          border: tableBorder,
          ...(isRaporCol
            ? { fill: { fgColor: { rgb: isRowTuntas ? 'F0FDF4' : 'FEF2F2' } } }
            : isKetuntasanCol
            ? { fill: { fgColor: { rgb: isRowTuntas ? 'DCFCE7' : 'FEE2E2' } } }
            : isCompleteStatus
            ? { fill: { fgColor: { rgb: 'DCFCE7' } } }
            : isIncompleteStatus
            ? { fill: { fgColor: { rgb: 'FEF3C7' } } }
            : {})
        };
      }
    }

    sigRowIndices.forEach((r, idx) => {
      const isNameRow = idx === 5;
      const isNipRow = idx === 6;
      const isTitleRow = idx === 1;

      for (let c = 0; c < numCols; c++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (!worksheet[ref]) {
          worksheet[ref] = { t: 's', v: '' };
        }
        worksheet[ref].s = {
          font: {
            name: 'Calibri',
            sz: isNipRow ? 10 : 11,
            bold: isNameRow || isTitleRow,
            underline: isNameRow,
            color: { rgb: isNipRow ? '334155' : '0F172A' }
          },
          alignment: { horizontal: 'center', vertical: 'center' }
        };
      }
    });

    const isAutoLandscape = assignmentList.length > 3 || numCols > 7;

    worksheet['!pageSetup'] = {
      orientation: isAutoLandscape ? 'landscape' : 'portrait',
      paperSize: 41,
      fitToWidth: 1,
      fitToHeight: 0,
      fitToPage: true
    };

    worksheet['!margins'] = {
      left: 0.5,
      right: 0.5,
      top: 0.6,
      bottom: 0.6,
      header: 0.3,
      footer: 0.3
    };

    worksheet['!sheetPr'] = {
      pageSetUpPr: { fitToPage: true }
    };

    return { worksheet, isAutoLandscape };
  };

  // Handler: Build and export Styled Excel Workbook for a single class
  const generateAndExportExcel = (
    targetClass: string,
    studentList: Student[],
    assignmentList: StudentAssignment[],
    options?: {
      allClassAssignmentsForRapor?: StudentAssignment[];
      completenessFilter?: 'all' | 'complete' | 'incomplete';
      includeStatusColumn?: boolean;
      includeSignatures?: boolean;
    }
  ) => {
    if (studentList.length === 0) {
      showToast?.('Tidak ada data siswa untuk diekspor.', 'error');
      return;
    }

    const completenessFilter = options?.completenessFilter || 'all';
    const { worksheet, isAutoLandscape } = buildClassExcelWorksheet(targetClass, studentList, assignmentList, options);

    const workbook = XLSX.utils.book_new();
    const cleanSheetName = `Nilai ${targetClass}`.replace(/[:\\/?*[\]]/g, '-').substring(0, 31);
    XLSX.utils.book_append_sheet(workbook, worksheet, cleanSheetName);

    const dateStr = format(new Date(), 'yyyyMMdd');
    const filterFileSuffix =
      completenessFilter === 'complete'
        ? '_Sudah_Lengkap'
        : completenessFilter === 'incomplete'
        ? '_Belum_Lengkap'
        : '';
    const filename = `Rekap_Nilai_Siswa_Kelas_${targetClass.replace(/\s+/g, '_')}${filterFileSuffix}_${dateStr}.xlsx`;
    XLSX.writeFile(workbook, filename);

    const filterLabelToast =
      completenessFilter === 'complete'
        ? ' (Sudah Lengkap)'
        : completenessFilter === 'incomplete'
        ? ' (Belum Lengkap)'
        : '';
    showToast?.(
      `Rekap nilai${filterLabelToast} kelas ${targetClass} berhasil diekspor (Format Cetak F4 ${isAutoLandscape ? 'Landscape' : 'Portrait'})!`,
      'success'
    );
  };

  // Handler: Build and export Multi-Sheet Styled Excel Workbook for ALL classes
  const generateAndExportAllClassesExcel = (options?: {
    completenessFilter?: 'all' | 'complete' | 'incomplete';
    includeStatusColumn?: boolean;
    includeSignatures?: boolean;
  }) => {
    const completenessFilter = options?.completenessFilter || 'all';
    const includeStatusColumn = Boolean(options?.includeStatusColumn);
    const includeSignatures = options?.includeSignatures !== false;

    const workbook = XLSX.utils.book_new();
    const usedSheetNames = new Set<string>();
    let exportedClassCount = 0;
    let totalExportedStudents = 0;

    allClassesExcelSummary.entries.forEach((entry) => {
      const filteredStudents =
        completenessFilter === 'complete'
          ? entry.students.filter((s) => entry.completenessMap[s.id]?.isComplete)
          : completenessFilter === 'incomplete'
          ? entry.students.filter((s) => !entry.completenessMap[s.id]?.isComplete)
          : entry.students;

      if (filteredStudents.length === 0) return;

      const { worksheet } = buildClassExcelWorksheet(entry.className, filteredStudents, entry.assignments, {
        allClassAssignmentsForRapor: entry.assignments,
        completenessFilter,
        includeStatusColumn,
        includeSignatures,
        completenessOverrideMap: entry.completenessMap
      });

      const rawBase = `Nilai ${entry.className}`.replace(/[:\\/?*[\]]/g, '-').trim() || `Kelas ${exportedClassCount + 1}`;
      let sheetName = rawBase.substring(0, 31);
      let suffixNum = 2;
      while (usedSheetNames.has(sheetName)) {
        const suffix = ` (${suffixNum})`;
        sheetName = `${rawBase.substring(0, 31 - suffix.length)}${suffix}`;
        suffixNum++;
      }
      usedSheetNames.add(sheetName);
      XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

      exportedClassCount++;
      totalExportedStudents += filteredStudents.length;
    });

    if (exportedClassCount === 0) {
      showToast?.('Tidak ada data siswa yang sesuai filter pada semua kelas untuk diekspor.', 'error');
      return;
    }

    const dateStr = format(new Date(), 'yyyyMMdd');
    const filterFileSuffix =
      completenessFilter === 'complete'
        ? '_Sudah_Lengkap'
        : completenessFilter === 'incomplete'
        ? '_Belum_Lengkap'
        : '';
    const filename = `Rekap_Nilai_Semua_Kelas${filterFileSuffix}_${dateStr}.xlsx`;
    XLSX.writeFile(workbook, filename);

    const filterLabelToast =
      completenessFilter === 'complete'
        ? ' (Sudah Lengkap)'
        : completenessFilter === 'incomplete'
        ? ' (Belum Lengkap)'
        : '';
    showToast?.(
      `Rekap nilai${filterLabelToast} untuk ${exportedClassCount} kelas (${totalExportedStudents} siswa) berhasil diekspor ke Excel!`,
      'success'
    );
  };

  // Handler: Build and export / print PDF on F4 paper with auto landscape/portrait
  const generateAndExportPDF = async (
    targetClass: string,
    studentList: Student[],
    assignmentList: StudentAssignment[],
    action: 'download' | 'print' = 'download',
    forcedOrientation?: 'auto' | 'portrait' | 'landscape',
    includeSignatures = true
  ) => {
    if (studentList.length === 0) {
      showToast?.('Tidak ada data siswa untuk dicetak.', 'error');
      return;
    }

    const rawMapel = (selectedMapelForSign || effectiveProfile.mataPelajaran || '').trim();
    const mapel = rawMapel ? rawMapel.toUpperCase() : '';
    const tahun = (effectiveProfile.tahunPelajaran || '').trim();
    const tanggalUpdateStr = format(new Date(), 'dd MMMM yyyy', { locale: id });

    const numCols = assignmentList.length + 4 + (assignmentList.length > 0 ? 2 : 0);
    const orientation = forcedOrientation && forcedOrientation !== 'auto'
      ? forcedOrientation
      : (assignmentList.length > 3 || numCols > 7 ? 'landscape' : 'portrait');
    const isLandscape = orientation === 'landscape';

    // Kertas ukuran F4: 215 mm x 330 mm
    const doc = new jsPDF({
      orientation,
      unit: 'mm',
      format: [215, 330]
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginX = 14;

    // Kop Surat Header
    const imgX = marginX;
    const imgY = 8.5; // 2 spasi dari tepi atas
    const imgWidth = pageWidth - (marginX * 2);
    const imgHeight = isLandscape ? 48 : (imgWidth * (341 / 1450));

    try {
      doc.addImage(kopSuratBase64, 'PNG', imgX, imgY, imgWidth, imgHeight);
    } catch (e) {
      console.error('Failed to add custom header image in PDF', e);
    }

    const titleY = imgY + imgHeight + 7;
    doc.setFontSize(13);
    doc.setFont('helvetica', 'bold');
    const titleText = mapel ? `REKAPITULASI NILAI MATA PELAJARAN ${mapel}` : 'REKAPITULASI NILAI MATA PELAJARAN';
    doc.text(titleText, pageWidth / 2, titleY, { align: 'center' });

    doc.setFontSize(11);
    const subTitleText = tahun ? `TAHUN PELAJARAN ${tahun}` : 'TAHUN PELAJARAN';
    doc.text(subTitleText, pageWidth / 2, titleY + 6, { align: 'center' });

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.text(`Tanggal Update Data : ${tanggalUpdateStr}`, marginX, titleY + 14);
    doc.text(`Kelas : ${targetClass}`, pageWidth - marginX, titleY + 14, { align: 'right' });

    const tableHeaders = ['No', 'Nama Lengkap Siswa', 'Nis', 'Nilai Kehadiran'];
    assignmentList.forEach((assign) => {
      tableHeaders.push(assign.title);
    });
    if (assignmentList.length > 0) {
      tableHeaders.push('Nilai Rapor');
      tableHeaders.push(`Ketuntasan (KKM ${effectiveKktp})`);
    }

    const tableBody = studentList.map((student, idx) => {
      const row: (string | number)[] = [
        idx + 1,
        student.name,
        student.nisn || '-',
        getStudentAttendanceScore(student.id, targetClass)
      ];

      assignmentList.forEach((assign) => {
        const val = assign.scores?.[student.id];
        if (val !== undefined && val !== null && val !== '') {
          const num = Number(val);
          if (!isNaN(num)) {
            row.push(num);
          } else {
            row.push(String(val));
          }
        } else {
          row.push('-');
        }
      });

      if (assignmentList.length > 0) {
        const raporScore = calculateRaporScore(student.id, targetClass, assignmentList);
        row.push(raporScore);
        row.push(raporScore >= effectiveKktp ? 'Tuntas' : 'Belum Tuntas');
      }

      return row;
    });

    const tableStartY = titleY + 18;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const columnStyles: Record<number, any> = {
      0: { halign: 'center', cellWidth: 10 },
      1: { halign: 'left', cellWidth: isLandscape ? 45 : 36 },
      2: { halign: 'center', cellWidth: 18 },
      3: { halign: 'center', cellWidth: 20 }
    };

    // Ensure all assignment and score columns are centered (Horizontally and Vertically)
    for (let i = 3; i < tableHeaders.length; i++) {
      columnStyles[i] = { halign: 'center', valign: 'middle' };
    }

    if (assignmentList.length > 0) {
      columnStyles[tableHeaders.length - 2] = {
        halign: 'center',
        valign: 'middle',
        fontStyle: 'bold'
      };
      columnStyles[tableHeaders.length - 1] = {
        halign: 'center',
        valign: 'middle',
        fontStyle: 'bold',
        cellWidth: 24
      };
    }

    const autoTableOpts = {
      startY: tableStartY,
      head: [tableHeaders],
      body: tableBody,
      theme: 'grid' as const,
      headStyles: {
        fillColor: [226, 232, 240],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        halign: 'center',
        valign: 'middle',
        fontSize: 8.5,
        lineWidth: 0.2,
        lineColor: [0, 0, 0]
      },
      styles: {
        fontSize: 8,
        cellPadding: 2,
        lineWidth: 0.2,
        lineColor: [0, 0, 0],
        textColor: [30, 41, 59],
        valign: 'middle'
      },
      columnStyles,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      didParseCell: (data: any) => {
        if (assignmentList.length > 0 && data.section === 'body') {
          const raporColIdx = tableHeaders.length - 2;
          const ketuntasanColIdx = tableHeaders.length - 1;
          const rowScore = Number(data.row.raw?.[raporColIdx] ?? 0);
          const isTuntas = rowScore >= effectiveKktp;
          if (data.column.index === raporColIdx) {
            data.cell.styles.fillColor = isTuntas ? [240, 253, 244] : [254, 242, 242];
            data.cell.styles.textColor = isTuntas ? [21, 128, 61] : [220, 38, 38];
          } else if (data.column.index === ketuntasanColIdx) {
            data.cell.styles.fillColor = isTuntas ? [220, 252, 231] : [254, 226, 226];
            data.cell.styles.textColor = isTuntas ? [21, 128, 61] : [220, 38, 38];
          }
        }
      }
    };

    if (typeof autoTable === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      autoTable(doc, autoTableOpts as any);
    } else if (typeof (doc as unknown as Record<string, unknown>).autoTable === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (doc as any).autoTable(autoTableOpts);
    }

    // Signatures
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lastTableY = (doc as any).lastAutoTable?.finalY || (tableStartY + 60);
    let sigY = lastTableY + 12;
    if (sigY + 46 > pageHeight) {
      doc.addPage();
      sigY = 25;
    }

    const leftSigner = getSignerDetails(leftSignerRole);
    const midSigner = getSignerDetails(midSignerRole);
    const is3Signers = leftSigner.enabled && midSigner.enabled;
    const { teacherTitle, teacherName, teacherNIP } = getTeacherSignerInfo(mapel);
    const pegawaiSigUrl = localPegawaiSigUrl || String(effectiveProfile.pegawaiSignatureUrl || profileData?.pegawaiSignatureUrl || '');

    const d = new Date();
    const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    const dateStr = `Cililin, ${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
    const sigImageY = sigY + 7;
    const nameY = sigY + 30.5;
    const nipY = sigY + 34.5;

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal');

    if (is3Signers) {
      const leftX = 25;
      const midX = (pageWidth / 2) - 25;
      const rightX = pageWidth - 65;

      // Kiri
      doc.text('Mengetahui,', leftX, sigY);
      doc.text(leftSigner.title, leftX, sigY + 5);
      if (includeSignatures && leftSignerRole === 'kepala_sekolah') {
        await drawKepalaSignatureAndStampPdf(doc, {
          x: leftX,
          sigImageY,
          kepalaSignatureUrl: effectiveOfficialSig.kepalaSignatureUrl,
          schoolStampUrl: effectiveOfficialSig.schoolStampUrl
        });
      }
      doc.setFont('helvetica', 'bold');
      doc.text(leftSigner.name, leftX, nameY);
      doc.setFont('helvetica', 'normal');
      if (leftSigner.nip) doc.text(leftSigner.nip, leftX, nipY);

      // Tengah
      doc.text('Mengetahui,', midX, sigY);
      doc.text(midSigner.title, midX, sigY + 5);
      if (includeSignatures && midSignerRole === 'kepala_sekolah') {
        await drawKepalaSignatureAndStampPdf(doc, {
          x: midX,
          sigImageY,
          kepalaSignatureUrl: effectiveOfficialSig.kepalaSignatureUrl,
          schoolStampUrl: effectiveOfficialSig.schoolStampUrl
        });
      }
      doc.setFont('helvetica', 'bold');
      doc.text(midSigner.name, midX, nameY);
      doc.setFont('helvetica', 'normal');
      if (midSigner.nip) doc.text(midSigner.nip, midX, nipY);

      // Kanan
      doc.text(dateStr, rightX, sigY);
      doc.text(teacherTitle, rightX, sigY + 5);
      if (includeSignatures) {
        await drawPegawaiSignaturePdf(doc, {
          x: rightX,
          sigImageY,
          pegawaiSignatureUrl: pegawaiSigUrl
        });
      }
      doc.setFont('helvetica', 'bold');
      doc.text(teacherName, rightX, nameY);
      doc.setFont('helvetica', 'normal');
      if (teacherNIP) doc.text(teacherNIP, rightX, nipY);
    } else {
      const activeLeft = leftSigner.enabled ? leftSigner : (midSigner.enabled ? midSigner : null);
      const activeLeftRole = leftSigner.enabled ? leftSignerRole : (midSigner.enabled ? midSignerRole : 'none');
      const rightX = pageWidth - 75;

      if (activeLeft) {
        const leftX = 26;
        doc.text('Mengetahui,', leftX, sigY);
        doc.text(activeLeft.title, leftX, sigY + 5);
        if (includeSignatures && activeLeftRole === 'kepala_sekolah') {
          await drawKepalaSignatureAndStampPdf(doc, {
            x: leftX,
            sigImageY,
            kepalaSignatureUrl: effectiveOfficialSig.kepalaSignatureUrl,
            schoolStampUrl: effectiveOfficialSig.schoolStampUrl
          });
        }
        doc.setFont('helvetica', 'bold');
        doc.text(activeLeft.name, leftX, nameY);
        doc.setFont('helvetica', 'normal');
        if (activeLeft.nip) doc.text(activeLeft.nip, leftX, nipY);
      }

      doc.text(dateStr, rightX, sigY);
      doc.text(teacherTitle, rightX, sigY + 5);
      if (includeSignatures) {
        await drawPegawaiSignaturePdf(doc, {
          x: rightX,
          sigImageY,
          pegawaiSignatureUrl: pegawaiSigUrl
        });
      }
      doc.setFont('helvetica', 'bold');
      doc.text(teacherName, rightX, nameY);
      doc.setFont('helvetica', 'normal');
      if (teacherNIP) doc.text(teacherNIP, rightX, nipY);
    }

    const dateFile = format(new Date(), 'yyyyMMdd');
    const fileName = `Rekap_Nilai_${targetClass.replace(/\s+/g, '_')}_F4_${dateFile}.pdf`;

    // Generate PDF and handle action
    if (action === 'print') {
      try {
        const blob = doc.output('blob');
        const url = URL.createObjectURL(blob);
        
        // Use a hidden iframe for more reliable direct printing
        const iframe = document.createElement('iframe');
        iframe.style.display = 'none';
        iframe.src = url;
        document.body.appendChild(iframe);
        
        iframe.onload = () => {
          setTimeout(() => {
            if (iframe.contentWindow) {
              iframe.contentWindow.print();
              showToast?.('Perintah cetak dikirim ke printer...', 'success');
            }
            // Cleanup after print dialog is closed or dismissed (approximate)
            setTimeout(() => {
              document.body.removeChild(iframe);
              URL.revokeObjectURL(url);
            }, 3000);
          }, 500);
        };
      } catch (err) {
        console.error('Print error:', err);
        doc.save(fileName);
        showToast?.('Gagal memproses cetak langsung. File diunduh sebagai cadangan.', 'error');
      }
    } else {
      doc.save(fileName);
      showToast?.(`File PDF ${fileName} (Ukuran F4) berhasil diunduh!`, 'success');
    }
  };

  // Handler: Open Excel Export Preview Modal before downloading (.xlsx)
  const handleExportExcelPreview = (scope: 'single' | 'all' = 'single') => {
    setExcelExportScope(scope);
    if (scope === 'all') {
      const firstValidClass =
        allClassesExcelSummary.entries.find((e) => e.className === selectedClassPreview)?.className ||
        allClassesExcelSummary.entries[0]?.className ||
        '';
      setExcelPreviewAllClassTarget(firstValidClass);
    }
    setExcelPreviewFilter(completenessFilterPreview);
    setIsExcelPreviewModalOpen(true);
  };

  // Handler: Confirm and download Excel from Preview Modal (prompts signature option)
  const runExecuteExcelExport = (includeSignatures: boolean) => {
    if (excelExportScope === 'all') {
      generateAndExportAllClassesExcel({
        completenessFilter: excelPreviewFilter,
        includeStatusColumn: includeStatusColInExcel,
        includeSignatures
      });
    } else {
      generateAndExportExcel(selectedClassPreview, excelPreviewStudents, activeAssignmentsColumns, {
        allClassAssignmentsForRapor: classAssignmentsPreview,
        completenessFilter: excelPreviewFilter,
        includeStatusColumn: includeStatusColInExcel,
        includeSignatures
      });
    }
    setIsExcelPreviewModalOpen(false);
  };

  const handleExecuteExcelExport = () => {
    setSigPromptState({ open: true, format: 'Excel' });
  };

  // Handler: Print / Download PDF (prompts signature option)
  const handleOpenPrintModal = (target: 'preview' | 'input') => {
    setPrintTargetSubTab(target);
    setIsPrintModalOpen(true);
  };

  const runExecutePDFAction = (action: 'download' | 'print', includeSignatures: boolean) => {
    setIsExportingPDF(true);
    setTimeout(async () => {
      try {
        if (printTargetSubTab === 'preview') {
          await generateAndExportPDF(
            selectedClassPreview,
            studentsInPreviewClass,
            classAssignmentsPreview,
            action,
            printOrientationOption,
            includeSignatures
          );
        } else {
          const assignmentsForClass = currentClassAssignmentsInput.slice().sort((a, b) => a.date.localeCompare(b.date));
          await generateAndExportPDF(
            selectedClassInput,
            studentsInInputClass,
            assignmentsForClass,
            action,
            printOrientationOption,
            includeSignatures
          );
        }
        setIsPrintModalOpen(false);
      } catch (err) {
        console.error('Error generating PDF:', err);
        showToast?.('Gagal memproses dokumen PDF.', 'error');
      } finally {
        setIsExportingPDF(false);
      }
    }, 400);
  };

  const handleExecutePDFAction = (action: 'download' | 'print') => {
    setSigPromptState({ open: true, format: 'PDF', action });
  };

  return (
    <div className="space-y-6">
      {isQuotaLimited && (
        <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 flex items-start gap-3 shadow-sm">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-900 space-y-1 leading-relaxed">
            <p className="font-black">Gangguan Penyimpanan Cloud — Kuota Harian Database Habis</p>
            <p className="font-medium">
              Perubahan nilai, tugas, dan bobot tetap <strong>tersimpan aman di perangkat ini</strong>, namun belum dapat dikirim ke server cloud karena kuota harian telah mencapai batas. Mohon <strong>jangan hapus cache browser</strong> hingga kuota di-reset otomatis (±14.00–15.00 WIB).
            </p>
          </div>
        </div>
      )}
      {/* Main Content Area based on activeSubTab */}
      <AnimatePresence mode="wait">
        {activeSubTab === 'input' ? (
          <motion.div
            key="subtab-input"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
            className="space-y-6"
          >
            {/* Form Control Box (1 Tombol Buka/Tutup Konfigurasi Tugas & Kelas) */}
            <div className="bg-white rounded-3xl p-4 sm:p-6 border-2 border-slate-400 shadow-sm space-y-5">
              <button
                type="button"
                onClick={() => setShowTaskConfigPanel((prev) => !prev)}
                aria-expanded={showTaskConfigPanel}
                className="w-full px-4 py-3.5 rounded-2xl bg-slate-50 hover:bg-emerald-50/70 border-2 border-slate-200 hover:border-[#8dc63f] transition-all flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-center gap-3 text-left min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-[#8dc63f]/15 text-[#7bc025] flex items-center justify-center font-bold shrink-0">
                    <BookOpen className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-black text-slate-800 truncate">
                      Konfigurasi Tugas &amp; Kelas
                    </h3>
                    <p className="text-[11px] sm:text-xs text-slate-500 font-medium truncate">
                      {selectedClassInput ? `Kelas ${selectedClassInput}` : 'Pilih kelas'}
                      {selectedAssignmentObj ? ` • ${selectedAssignmentObj.title}` : ' • Atur tanggal, kelas, tugas, bobot & KKTP'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#5a8c20] shrink-0">
                  <span className="hidden sm:inline">{showTaskConfigPanel ? 'Tutup' : 'Buka'}</span>
                  <ChevronDown
                    className={`w-5 h-5 text-slate-500 transition-transform duration-200 ${
                      showTaskConfigPanel ? 'rotate-180 text-[#5a8c20]' : ''
                    }`}
                  />
                </div>
              </button>

              {/* Form Section */}
              {showTaskConfigPanel && (
                <div className="space-y-5 pt-2 border-t-2 border-slate-100">
                {/* Row 1: Tanggal & Pilih Kelas */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {/* 1. Tanggal (Date) */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-[#8dc63f]" />
                      Tanggal Tugas
                    </label>
                    <input
                      type="date"
                      value={inputDate}
                      onChange={(e) => setInputDate(e.target.value)}
                      className="w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-slate-800 text-xs sm:text-sm focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] transition-all outline-none"
                    />
                  </div>

                  {/* 2. Pilih Kelas (Dropdown) */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-[#8dc63f]" />
                      Pilih Kelas
                    </label>
                    <select
                      value={selectedClassInput}
                      onChange={(e) => setSelectedClassInput(e.target.value)}
                      className="w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-slate-800 text-xs sm:text-sm focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] transition-all outline-none"
                    >
                      {classList.length === 0 ? (
                        <option value="">-- Belum ada kelas --</option>
                      ) : (
                        classList
                          .slice()
                          .sort(compareClasses)
                          .map((c) => (
                            <option key={c} value={c}>
                              Kelas {c}
                            </option>
                          ))
                      )}
                    </select>
                  </div>
                </div>

                {/* Row 2: Input Judul Tugas Baru & Simpan Tugas Baru (Symmetrical) */}
                <div className="space-y-1.5 pt-1">
                  <label className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5 text-[#8dc63f]" />
                    Input Judul Tugas Baru
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-stretch">
                    <input
                      type="text"
                      placeholder="Contoh: Tugas 1 Bangun Ruang / UH 1 Trigonometri"
                      value={newAssignmentTitle}
                      onChange={(e) => setNewAssignmentTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSaveNewAssignment();
                        }
                      }}
                      className="sm:col-span-2 w-full h-12 px-4 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-slate-800 text-xs sm:text-sm focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] transition-all outline-none placeholder:text-slate-400"
                    />
                    <button
                      type="button"
                      onClick={handleSaveNewAssignment}
                      disabled={isSaving}
                      className="sm:col-span-1 w-full h-12 px-4 bg-[#8dc63f] hover:bg-[#7bc025] disabled:bg-slate-300 text-white font-black text-xs sm:text-sm rounded-2xl transition-all shadow-md hover:shadow-lg active:scale-95 flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                    >
                      <Save className="w-4 h-4 shrink-0" />
                      <span>{isSaving ? 'Menyimpan...' : 'Simpan Tugas Baru'}</span>
                    </button>
                  </div>
                </div>

                {/* Row 3: Pilih Tugas Dibuat (Below Input Judul Tugas Baru) + Edit & Hapus Buttons */}
                <div className="space-y-1.5 pt-3 border-t border-slate-100">
                  <label className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-[#8dc63f]" />
                    Pilih Tugas Dibuat
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-stretch">
                    <select
                      value={selectedAssignmentId}
                      onChange={(e) => setSelectedAssignmentId(e.target.value)}
                      disabled={currentClassAssignmentsInput.length === 0}
                      className={`${
                        selectedAssignmentId ? 'sm:col-span-2' : 'sm:col-span-3'
                      } w-full h-12 min-h-[48px] px-4 py-3 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-slate-800 text-xs sm:text-sm focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] transition-all outline-none disabled:bg-slate-100 disabled:text-slate-400`}
                    >
                      {currentClassAssignmentsInput.length === 0 ? (
                        <option value="">-- Belum ada tugas dibuat untuk kelas {selectedClassInput} --</option>
                      ) : (
                        currentClassAssignmentsInput.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.title} ({a.date})
                          </option>
                        ))
                      )}
                    </select>

                    {selectedAssignmentId && (
                      <div className="sm:col-span-1 grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={handleOpenEditModal}
                          className="w-full h-12 px-3 bg-[#8dc63f] hover:bg-[#7bc025] text-white font-black text-xs sm:text-sm rounded-2xl transition-all flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer active:scale-95 shadow-md hover:shadow-lg"
                          title="Edit Judul & Tanggal Tugas"
                        >
                          <Edit3 className="w-4 h-4 text-white shrink-0" />
                          <span>Edit Tugas</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenDeleteConfirm(selectedAssignmentId)}
                          className="w-full h-12 px-3 bg-[#8dc63f] hover:bg-[#7bc025] text-white font-black text-xs sm:text-sm rounded-2xl transition-all flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer active:scale-95 shadow-md hover:shadow-lg"
                          title="Hapus Tugas Ini"
                        >
                          <Trash2 className="w-4 h-4 text-white shrink-0" />
                          <span>Hapus Tugas</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Row 4: 1 Tombol Atur Bobot & KKTP (Collapsible) */}
                <div className="pt-3 border-t border-slate-100 space-y-4">
                  <button
                    type="button"
                    onClick={() => setShowWeightKktpPanel((prev) => !prev)}
                    aria-expanded={showWeightKktpPanel}
                    className="w-full h-12 px-5 rounded-2xl bg-slate-50 hover:bg-emerald-50/70 text-slate-800 border-2 border-slate-200 hover:border-[#8dc63f] font-extrabold text-xs sm:text-sm transition-all flex items-center justify-center gap-2.5 cursor-pointer shadow-xs"
                  >
                    <Sliders className="w-4 h-4 text-[#7bc025] shrink-0" />
                    <span>
                      {showWeightKktpPanel ? 'Tutup Atur Bobot & KKTP' : 'Atur Bobot & KKTP'}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${
                        showWeightKktpPanel ? 'rotate-180 text-[#5a8c20]' : ''
                      }`}
                    />
                  </button>

                  {showWeightKktpPanel && (
                    <div className="p-4 sm:p-5 rounded-2xl bg-slate-50/70 border-2 border-slate-200/80 space-y-5">
                      {/* Konfigurasi Bobot Penilaian */}
                      <div className="space-y-3">
                        <label className="text-xs font-black text-slate-700 flex items-center gap-1.5 uppercase tracking-wider">
                          <Sliders className="w-3.5 h-3.5 text-[#8dc63f]" />
                          Konfigurasi Bobot Penilaian Rapor (%)
                        </label>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-bold text-slate-500 uppercase">Kehadiran (%)</label>
                            <input
                              type="number"
                              min="0"
                              max="100"
                              disabled={isSavingWeight}
                              value={weightAttendance}
                              onChange={(e) => setWeightAttendance(e.target.value === '' ? '' : Number(e.target.value))}
                              className="w-full p-2.5 bg-white border-2 border-slate-200 rounded-xl font-black text-slate-800 text-xs focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] outline-none transition-all disabled:bg-slate-100/50 disabled:text-slate-500"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-bold text-slate-500 uppercase">Tugas &amp; UH (%)</label>
                            <input
                              type="number"
                              min="0"
                              max="100"
                              disabled={isSavingWeight}
                              value={weightAssignments}
                              onChange={(e) => setWeightAssignments(e.target.value === '' ? '' : Number(e.target.value))}
                              className="w-full p-2.5 bg-white border-2 border-slate-200 rounded-xl font-black text-slate-800 text-xs focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] outline-none transition-all disabled:bg-slate-100/50 disabled:text-slate-500"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-bold text-slate-500 uppercase">PTS (%)</label>
                            <input
                              type="number"
                              min="0"
                              max="100"
                              disabled={isSavingWeight}
                              value={weightPTS}
                              onChange={(e) => setWeightPTS(e.target.value === '' ? '' : Number(e.target.value))}
                              className="w-full p-2.5 bg-white border-2 border-slate-200 rounded-xl font-black text-slate-800 text-xs focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] outline-none transition-all disabled:bg-slate-100/50 disabled:text-slate-500"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-bold text-slate-500 uppercase">ASAS (%)</label>
                            <input
                              type="number"
                              min="0"
                              max="100"
                              disabled={isSavingWeight}
                              value={weightASAS}
                              onChange={(e) => setWeightASAS(e.target.value === '' ? '' : Number(e.target.value))}
                              className="w-full p-2.5 bg-white border-2 border-slate-200 rounded-xl font-black text-slate-800 text-xs focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] outline-none transition-all disabled:bg-slate-100/50 disabled:text-slate-500"
                            />
                          </div>
                        </div>

                        {/* Total Bobot & Tombol Simpan Bobot sejajar presisi di bawahnya */}
                        <div className="space-y-2.5 pt-1">
                          <div
                            className={`w-full text-xs font-extrabold text-center py-2.5 px-4 rounded-xl border ${
                              Number(weightAttendance || 0) + Number(weightAssignments || 0) + Number(weightPTS || 0) + Number(weightASAS || 0) === 100
                                ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                                : 'text-rose-600 bg-rose-50 border-rose-200'
                            }`}
                          >
                            Total Bobot: {Number(weightAttendance || 0) + Number(weightAssignments || 0) + Number(weightPTS || 0) + Number(weightASAS || 0)}%{' '}
                            {Number(weightAttendance || 0) + Number(weightAssignments || 0) + Number(weightPTS || 0) + Number(weightASAS || 0) !== 100 && '(Idealnya 100%)'}
                          </div>

                          <button
                            type="button"
                            disabled={isSavingWeight}
                            onClick={handleSaveWeights}
                            className="w-full h-11 px-4 bg-[#8dc63f] hover:bg-[#7bc025] disabled:bg-slate-300 text-white text-xs sm:text-sm font-black rounded-xl transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
                          >
                            {isSavingWeight ? (
                              <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                            ) : (
                              <Save className="w-4 h-4 shrink-0" />
                            )}
                            <span>{isSavingWeight ? 'Menyimpan...' : 'Simpan Bobot'}</span>
                          </button>
                        </div>
                      </div>

                      {/* KKTP / KKM Configuration */}
                      <div className="pt-4 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                        <div className="space-y-1.5 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="text-[11px] font-black text-slate-700 uppercase tracking-wider">
                              Nilai KKTP / KKM (0–100)
                            </label>
                            {isKktpLocked && (
                              <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-extrabold rounded-md border border-emerald-200">
                                Tersimpan ({effectiveKktp})
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 font-medium">
                            Jika Nilai Rapor &ge; <b>{effectiveKktp}</b> maka <span className="text-emerald-700 font-bold">Tuntas</span>, jika di bawah <b>{effectiveKktp}</b> maka <span className="text-rose-600 font-bold">Belum Tuntas</span>.
                          </p>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            placeholder="Contoh: 75"
                            disabled={isSavingKktp || isKktpLocked}
                            value={kktpValue}
                            onChange={(e) => setKktpValue(e.target.value === '' ? '' : Number(e.target.value))}
                            className="w-full sm:w-44 p-2.5 bg-white border-2 border-slate-200 rounded-xl font-black text-slate-800 text-xs focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] outline-none transition-all disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2.5 shrink-0 sm:w-[290px]">
                          <button
                            type="button"
                            disabled={isSavingKktp || isKktpLocked}
                            onClick={handleSaveKktp}
                            className="w-full h-11 px-4 bg-[#8dc63f] hover:bg-[#7bc025] disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-black rounded-xl transition-all shadow-sm flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer active:scale-95"
                          >
                            {isSavingKktp ? (
                              <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                            ) : (
                              <Save className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{isSavingKktp ? 'Menyimpan...' : 'Simpan KKTP/KKM'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isSavingKktp || !isKktpLocked}
                            onClick={handleEditKktp}
                            className="w-full h-11 px-4 bg-amber-500 hover:bg-amber-600 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-black rounded-xl transition-all shadow-sm flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer active:scale-95"
                          >
                            <Edit3 className="w-3.5 h-3.5 shrink-0" />
                            <span>Edit</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              )}
            </div>

            {/* Table Input Nilai Box */}
            <div className="bg-white rounded-3xl p-6 sm:p-8 border-2 border-slate-400 shadow-sm space-y-6">
              <div className="flex flex-col gap-4 pb-4 border-b-2 border-slate-200">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base sm:text-lg font-black text-slate-800">
                        Tabel Input Nilai Siswa
                      </h3>
                      <span className="px-2.5 py-0.5 bg-[#8dc63f]/15 text-[#7bc025] text-[10px] font-black rounded-full uppercase tracking-wider">
                        Kelas {selectedClassInput || '-'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      {selectedAssignmentId ? (
                        <>
                          Menginput nilai untuk:{' '}
                          <span className="font-bold text-[#7bc025]">
                            {assignments.find((a) => a.id === selectedAssignmentId)?.title}
                          </span>
                        </>
                      ) : (
                        'Menampilkan daftar seluruh siswa pada kelas terpilih.'
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {hasUnsavedChanges && (
                      <span className="px-3 py-1.5 bg-amber-100 text-amber-800 text-[11px] font-extrabold rounded-xl border border-amber-200 whitespace-nowrap">
                        Ada perubahan belum disimpan
                      </span>
                    )}
                    {selectedAssignmentId && isScoresLocked && (
                      <span className="px-3 py-1.5 bg-emerald-100 text-emerald-800 text-[11px] font-extrabold rounded-xl border border-emerald-200 inline-flex items-center gap-1.5 whitespace-nowrap">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Nilai Tersimpan</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Symmetrical Action Toolbar */}
                <div
                  className={`grid gap-2.5 w-full ${
                    selectedAssignmentId && isScoresLocked
                      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
                      : 'grid-cols-1 sm:grid-cols-3'
                  }`}
                >
                  {/* WhatsApp Incomplete Tasks Button */}
                  <button
                    type="button"
                    onClick={() => handleOpenWaModal('input')}
                    disabled={studentsInInputClass.length === 0 || currentClassAssignmentsInput.length === 0}
                    className="w-full h-11 px-4 bg-[#25D366] hover:bg-[#1ebe57] disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shadow-md shadow-[#25D366]/25 active:scale-95"
                    title="Kirim informasi WhatsApp siswa yang tugasnya belum lengkap"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>Info WA Belum Lengkap</span>
                  </button>

                  {/* Import Excel Grades Button */}
                  <label
                    className="w-full h-11 px-4 bg-emerald-700 hover:bg-emerald-800 text-white font-black text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shadow-md active:scale-95"
                    title="Impor Nilai dari File Excel dengan format: Nama Lengkap Siswa, NIS, Nilai"
                  >
                    <Download className="w-4 h-4 text-white rotate-180 shrink-0" />
                    <span>Import Excel Nilai</span>
                    <input
                      type="file"
                      accept=".xlsx, .xls, .csv"
                      onChange={handleImportExcelGrades}
                      className="hidden"
                    />
                  </label>

                  {selectedAssignmentId && isScoresLocked && (
                    <button
                      type="button"
                      onClick={() => setIsScoresLocked(false)}
                      disabled={isSaving || studentsInInputClass.length === 0}
                      className="w-full h-11 px-4 bg-amber-500 hover:bg-amber-600 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black text-xs sm:text-sm rounded-xl transition-all shadow-md hover:shadow-lg active:scale-95 flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4 shrink-0" />
                      <span>Edit Nilai</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleSaveScores}
                    disabled={isSaving || studentsInInputClass.length === 0 || (Boolean(selectedAssignmentId) && isScoresLocked)}
                    className="w-full h-11 px-4 bg-[#8dc63f] hover:bg-[#7bc025] disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black text-xs sm:text-sm rounded-xl transition-all shadow-md hover:shadow-lg active:scale-95 flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                  >
                    <Save className="w-4 h-4 shrink-0" />
                    <span>{isSaving ? 'Menyimpan...' : 'Simpan Nilai'}</span>
                  </button>
                </div>
              </div>

              {/* Table rendering: ALWAYS shows student list for selected class */}
              {studentsInInputClass.length === 0 ? (
                <div className="text-center py-12 text-slate-500 italic">
                  Belum ada data siswa di kelas {selectedClassInput}. Silakan tambahkan data siswa terlebih dahulu.
                </div>
              ) : (
                <div className="space-y-4">
                  {!selectedAssignmentId && (
                    <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-2 text-xs font-bold text-amber-800">
                      <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>
                        Siswa kelas <b>{selectedClassInput}</b> siap dinilai. Ketik judul tugas baru di atas lalu klik <b>Simpan Tugas Baru</b> (atau langsung isi nilai lalu klik <b>Simpan Nilai</b>).
                      </span>
                    </div>
                  )}

                  <div className="overflow-x-auto max-h-[550px] border border-slate-300 rounded-2xl scrollbar-thin shadow-xs">
                    <table className="w-full text-left text-xs sm:text-sm border-collapse border border-slate-300">
                      <thead className="sticky top-0 bg-slate-100 z-10">
                        <tr>
                          <th className="p-3 sm:p-3.5 font-black text-slate-800 w-16 text-center border border-slate-300 bg-slate-100">No</th>
                          <th className="p-3 sm:p-3.5 font-black text-slate-800 border border-slate-300 bg-slate-100">Nama Lengkap Siswa</th>
                          <th className="p-3 sm:p-3.5 font-black text-slate-800 w-32 text-center border border-slate-300 bg-slate-100">Nis</th>
                          <th className="p-3 sm:p-3.5 font-black text-slate-800 min-w-[160px] text-center border border-slate-300 bg-slate-100">
                            {selectedAssignmentObj ? (
                              <div className="flex flex-col items-center">
                                <span className="text-slate-900 font-extrabold">{selectedAssignmentObj.title}</span>
                                <span className="text-[10px] text-slate-500 font-medium">{selectedAssignmentObj.date || inputDate}</span>
                              </div>
                            ) : (
                              <span>Nilai (0-100)</span>
                            )}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="bg-white">
                        {studentsInInputClass.map((student, idx) => {
                          const currentVal = scoresInput[student.id] ?? '';
                          return (
                            <tr key={student.id} className="hover:bg-[#8dc63f]/10 transition-colors">
                              <td className="p-3 sm:p-3.5 text-center font-bold text-slate-600 border border-slate-300">{idx + 1}</td>
                              <td className="p-3 sm:p-3.5 font-extrabold text-slate-800 border border-slate-300">{student.name}</td>
                              <td className="p-3 sm:p-3.5 font-semibold text-slate-600 text-center border border-slate-300">{student.nisn || '-'}</td>
                              <td className="p-3 sm:p-3.5 text-center border border-slate-300">
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  placeholder="0-100"
                                  disabled={isSaving || isScoresLocked}
                                  value={currentVal}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    hasUnsavedChangesRef.current = true;
                                    setHasUnsavedChanges(true);
                                    setScoresInput((prev) => ({
                                      ...prev,
                                      [student.id]: val
                                    }));
                                  }}
                                  className="w-28 p-2.5 text-center font-black bg-white border-2 border-slate-200 rounded-xl focus:border-[#8dc63f] focus:ring-2 focus:ring-[#8dc63f]/20 disabled:bg-slate-100 disabled:text-slate-500 disabled:border-slate-200 disabled:cursor-not-allowed transition-all outline-none text-slate-900"
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {studentsInInputClass.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {hasUnsavedChanges && (
                      <span className="text-xs font-extrabold text-amber-700">
                        Ada perubahan nilai yang belum disimpan.
                      </span>
                    )}
                    {selectedAssignmentId && isScoresLocked && (
                      <span className="text-xs font-extrabold text-emerald-700 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>Nilai sudah disimpan (klik Edit Nilai untuk mengubah).</span>
                      </span>
                    )}
                  </div>

                  <div
                    className={`grid gap-2.5 w-full sm:w-auto shrink-0 ${
                      selectedAssignmentId && isScoresLocked ? 'grid-cols-2 sm:min-w-[340px]' : 'grid-cols-1 sm:min-w-[200px]'
                    }`}
                  >
                    {selectedAssignmentId && isScoresLocked && (
                      <button
                        type="button"
                        onClick={() => setIsScoresLocked(false)}
                        disabled={isSaving}
                        className="w-full h-11 px-5 bg-amber-500 hover:bg-amber-600 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black text-xs sm:text-sm rounded-xl transition-all shadow-md hover:shadow-lg active:scale-95 flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                      >
                        <Edit3 className="w-4 h-4 shrink-0" />
                        <span>Edit Nilai</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleSaveScores}
                      disabled={isSaving || (Boolean(selectedAssignmentId) && isScoresLocked)}
                      className="w-full h-11 px-5 bg-[#8dc63f] hover:bg-[#7bc025] disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black text-xs sm:text-sm rounded-xl transition-all shadow-md hover:shadow-lg active:scale-95 flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{isSaving ? 'Menyimpan...' : 'Simpan Nilai Siswa'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        ) : (
          /* PREVIEW NILAI SUB-MENU */
          <motion.div
            key="subtab-preview"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
            className="space-y-6"
          >
            {/* Filter & Action Controls Bar */}
            <div className="bg-white rounded-3xl p-6 sm:p-8 border-2 border-slate-400 shadow-sm space-y-6">
              <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 pb-4 border-b-2 border-slate-200">
                <div>
                  <h3 className="text-base sm:text-lg font-black text-slate-800 flex items-center gap-2">
                    Preview & Rekapitulasi Nilai Siswa
                  </h3>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">
                    Lihat matriks nilai lengkap per kelas, filter berdasarkan tugas, atau ekspor ke file Excel.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full md:w-auto md:min-w-[460px] shrink-0">
                  {/* WhatsApp Incomplete Tasks Button */}
                  <button
                    type="button"
                    onClick={() => handleOpenWaModal('preview')}
                    disabled={studentsInPreviewClass.length === 0 || classAssignmentsPreview.length === 0}
                    className="w-full h-11 px-4 bg-[#25D366] hover:bg-[#1ebe57] disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shadow-md shadow-[#25D366]/25 active:scale-95"
                    title="Kirim informasi WhatsApp siswa yang tugasnya belum lengkap"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>Info WA</span>
                  </button>

                  {/* Export Excel Button (opens Preview Modal first) */}
                  <button
                    type="button"
                    onClick={() => handleExportExcelPreview('single')}
                    className="w-full h-11 px-4 bg-[#8dc63f] hover:bg-[#7bc025] text-white font-black text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shadow-md shadow-[#8dc63f]/30 active:scale-95"
                    title="Lihat Preview Nilai Sudah Lengkap / Belum Lengkap sebelum Ekspor Excel (.xlsx)"
                  >
                    <FileSpreadsheet className="w-4 h-4 shrink-0" />
                    <span>Eksport Excel</span>
                  </button>

                  {/* Print / PDF Button */}
                  <button
                    type="button"
                    onClick={() => handleOpenPrintModal('preview')}
                    className="w-full h-11 px-4 bg-rose-600 hover:bg-rose-700 text-white font-black text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shadow-md shadow-rose-600/30 active:scale-95"
                    title="Cetak Rekap Nilai Siswa ke Kertas F4 (PDF / Print)"
                  >
                    <Printer className="w-4 h-4 shrink-0" />
                    <span>Cetak / PDF (F4)</span>
                  </button>
                </div>
              </div>

              {/* Filters Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {/* 1. Pilih Kelas Dropdown */}
                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-[#8dc63f]" />
                    Pilih Kelas
                  </label>
                  <select
                    value={selectedClassPreview}
                    onChange={(e) => {
                      setSelectedClassPreview(e.target.value);
                      setAssignmentFilterPreview('all');
                      setCompletenessFilterPreview('all');
                    }}
                    className="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-slate-800 text-xs sm:text-sm focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] transition-all outline-none"
                  >
                    {classList.length === 0 ? (
                      <option value="">-- Belum ada kelas --</option>
                    ) : (
                      classList
                        .slice()
                        .sort(compareClasses)
                        .map((c) => (
                          <option key={c} value={c}>
                            Kelas {c}
                          </option>
                        ))
                    )}
                  </select>
                </div>

                {/* 2. Pilih Tugas (Filter) Dropdown */}
                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                    <Filter className="w-3.5 h-3.5 text-[#8dc63f]" />
                    Pilih Tugas (Filter)
                  </label>
                  <select
                    value={assignmentFilterPreview}
                    onChange={(e) => setAssignmentFilterPreview(e.target.value)}
                    className="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-slate-800 text-xs sm:text-sm focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] transition-all outline-none"
                  >
                    <option value="all">Semua Tugas ({classAssignmentsPreview.length})</option>
                    {classAssignmentsPreview.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title} ({a.date})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Search Student Filter */}
                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                    <Search className="w-3.5 h-3.5 text-[#8dc63f]" />
                    Cari Nama Siswa
                  </label>
                  <input
                    type="text"
                    placeholder="Cari nama atau Nis..."
                    value={searchStudentQuery}
                    onChange={(e) => setSearchStudentQuery(e.target.value)}
                    className="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-slate-800 text-xs sm:text-sm focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] transition-all outline-none placeholder:text-slate-400"
                  />
                </div>
              </div>

              {/* Filter Kelengkapan Nilai (1 Dropdown), Preview Ekspor Excel & Ekspor Semua Kelas */}
              {(studentsInPreviewClass.length > 0 || allClassesExcelSummary.classCount > 0) && (
                <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div className="space-y-1.5">
                    <label className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
                      <Filter className="w-3.5 h-3.5 text-[#8dc63f] shrink-0" />
                      <span>Filter Kelengkapan Nilai</span>
                    </label>
                    <select
                      value={completenessFilterPreview}
                      onChange={(e) =>
                        setCompletenessFilterPreview(e.target.value as 'all' | 'complete' | 'incomplete')
                      }
                      className="w-full h-11 px-3.5 bg-slate-50 border-2 border-slate-200 rounded-xl text-xs sm:text-sm font-extrabold text-slate-800 focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] outline-none cursor-pointer"
                    >
                      <option value="all">Semua ({studentsInPreviewClass.length} Siswa)</option>
                      <option value="complete">Sudah Lengkap ({completeStudentsPreview.length} Siswa)</option>
                      <option value="incomplete">Belum Lengkap ({incompleteStudentsPreview.length} Siswa)</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleExportExcelPreview('single')}
                    disabled={studentsInPreviewClass.length === 0}
                    className="w-full h-11 px-4 bg-emerald-50 hover:bg-emerald-100 disabled:bg-slate-100 disabled:text-slate-400 text-emerald-800 border-2 border-emerald-200 disabled:border-slate-200 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-all cursor-pointer"
                  >
                    <Eye className="w-4 h-4 shrink-0" />
                    <span>Preview Ekspor Excel</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleExportExcelPreview('all')}
                    disabled={allClassesExcelSummary.classCount === 0}
                    className="w-full h-11 px-4 bg-[#8dc63f]/15 hover:bg-[#8dc63f]/25 disabled:bg-slate-100 disabled:text-slate-400 text-[#4c7a19] border-2 border-[#8dc63f]/50 disabled:border-slate-200 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-all cursor-pointer"
                    title="Ekspor rekap nilai seluruh kelas ke dalam 1 file Excel (masing-masing kelas 1 sheet)"
                  >
                    <FileSpreadsheet className="w-4 h-4 shrink-0" />
                    <span>Ekspor Semua Kelas ({allClassesExcelSummary.classCount})</span>
                  </button>
                </div>
              )}
            </div>

            {/* Table Preview Nilai */}
            <div className="bg-white rounded-3xl p-6 sm:p-8 border-2 border-slate-400 shadow-sm space-y-4">
              {studentsInPreviewClass.length === 0 ? (
                <div className="text-center py-12 text-slate-500 italic">
                  Tidak ada data siswa ditemukan di kelas {selectedClassPreview}.
                </div>
              ) : filteredPreviewStudents.length === 0 ? (
                <div className="text-center py-12 px-4 bg-slate-50 rounded-2xl border border-dashed border-slate-300 space-y-2">
                  <p className="text-sm font-extrabold text-slate-700">
                    {completenessFilterPreview === 'incomplete'
                      ? 'Semua siswa pada filter ini nilainya sudah lengkap!'
                      : 'Belum ada siswa dengan nilai lengkap pada filter ini.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setCompletenessFilterPreview('all')}
                    className="px-4 py-1.5 bg-slate-800 text-white text-xs font-bold rounded-xl cursor-pointer hover:bg-slate-700"
                  >
                    Tampilkan Semua Siswa
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {activeAssignmentsColumns.length === 0 && (
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 bg-slate-50 border border-dashed border-slate-200 rounded-2xl">
                      <p className="text-xs font-bold text-slate-600">
                        Belum ada tugas dibuat untuk kelas {selectedClassPreview}. Kolom nilai kehadiran siswa tetap ditampilkan di bawah.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveSubTab('input')}
                        className="px-4 py-2 bg-[#8dc63f] hover:bg-[#7bc025] text-white font-black text-xs rounded-xl shadow-xs transition-all cursor-pointer shrink-0"
                      >
                        + Buat Tugas Sekarang
                      </button>
                    </div>
                  )}

                  <div className="overflow-x-auto max-h-[600px] border border-slate-300 rounded-2xl scrollbar-thin shadow-xs">
                    <table className="w-full text-left text-xs sm:text-sm border-collapse border border-slate-300">
                      <thead className="sticky top-0 bg-slate-100 z-10">
                        <tr>
                          <th className="p-3 sm:p-3.5 font-black text-slate-800 w-12 text-center border border-slate-300 bg-slate-100">
                            No
                          </th>
                          <th className="p-3 sm:p-3.5 font-black text-slate-800 min-w-[200px] border border-slate-300 bg-slate-100">
                            Nama Lengkap Siswa
                          </th>
                          <th className="p-3 sm:p-3.5 font-black text-slate-800 w-28 text-center border border-slate-300 bg-slate-100">
                            Nis
                          </th>
                          <th className="p-3 sm:p-3.5 font-black text-slate-800 text-center w-36 border border-slate-300 bg-slate-100">
                            Nilai Kehadiran
                          </th>

                          {/* Dynamic Columns for each Assignment */}
                          {activeAssignmentsColumns.map((assign) => (
                            <th
                              key={assign.id}
                              className="p-3 sm:p-3.5 font-black text-slate-800 text-center min-w-[130px] border border-slate-300 bg-slate-100"
                            >
                              <div className="flex flex-col items-center">
                                <span className="text-slate-900 font-extrabold">{assign.title}</span>
                                <span className="text-[10px] text-slate-500 font-medium mt-0.5">{assign.date}</span>
                              </div>
                            </th>
                          ))}

                          <th className="p-3 sm:p-3.5 font-black text-slate-800 text-center min-w-[140px] border border-slate-300 bg-slate-100">
                            Status Nilai
                          </th>

                          {activeAssignmentsColumns.length > 0 && (
                            <>
                              <th className="p-3 sm:p-3.5 font-black text-[#5a8c20] text-center w-28 bg-[#8dc63f]/20 border border-slate-300">
                                Nilai Rapor
                              </th>
                              <th className="p-3 sm:p-3.5 font-black text-slate-800 text-center w-36 bg-slate-100 border border-slate-300">
                                <div className="flex flex-col items-center">
                                  <span>Ketuntasan</span>
                                  <span className="text-[10px] font-bold text-slate-500">KKTP / KKM: {effectiveKktp}</span>
                                </div>
                              </th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody className="bg-white">
                        {filteredPreviewStudents.map((student, idx) => {
                          const comp = studentCompletenessMap[student.id];
                          const raporScore =
                            classAssignmentsPreview.length > 0
                              ? calculateRaporScore(student.id, selectedClassPreview, classAssignmentsPreview)
                              : 0;
                          const isTuntas = raporScore >= effectiveKktp;
                          return (
                            <tr key={student.id} className="hover:bg-slate-50/80 transition-colors">
                              <td className="p-3 sm:p-3.5 text-center font-bold text-slate-600 border border-slate-300">{idx + 1}</td>
                              <td className="p-3 sm:p-3.5 font-extrabold text-slate-800 border border-slate-300">{student.name}</td>
                              <td className="p-3 sm:p-3.5 font-semibold text-slate-600 text-center border border-slate-300">{student.nisn || '-'}</td>
                              <td className="p-3 sm:p-3.5 text-center font-bold text-slate-800 text-xs sm:text-sm border border-slate-300">
                                {getStudentAttendanceScore(student.id, selectedClassPreview)}
                              </td>

                              {/* Scores for each assignment */}
                              {activeAssignmentsColumns.map((assign) => {
                                const scoreVal = assign.scores[student.id];
                                const hasScore = scoreVal !== undefined && scoreVal !== null && String(scoreVal).trim() !== '';
                                const isPtsOrAsas = assign.title === 'PTS' || assign.title === 'ASAS';
                                const isRequiredMissing =
                                  comp?.requiredIds.has(assign.id) &&
                                  (!hasScore || String(scoreVal).trim() === '-' || Number(scoreVal) <= 0);

                                return (
                                  <td
                                    key={assign.id}
                                    className={`p-3 sm:p-3.5 text-center font-extrabold text-xs sm:text-sm border border-slate-300 ${
                                      isRequiredMissing ? 'bg-amber-50/80 text-amber-800' : 'text-slate-800'
                                    }`}
                                  >
                                    {hasScore ? (
                                      scoreVal
                                    ) : isPtsOrAsas ? (
                                      <span className={isRequiredMissing ? 'text-amber-700 font-bold' : 'text-slate-400 font-medium'}>-</span>
                                    ) : (
                                      <span className={isRequiredMissing ? 'text-amber-800 font-extrabold' : 'text-slate-800 font-extrabold'}>0</span>
                                    )}
                                  </td>
                                );
                              })}

                              {/* Status Kelengkapan Nilai */}
                              <td className="p-3 sm:p-3.5 text-center border border-slate-300">
                                {comp?.isComplete ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">
                                    <CheckCircle2 className="w-3 h-3" />
                                    Sudah Lengkap
                                  </span>
                                ) : (
                                  <div className="flex flex-col items-center gap-0.5">
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 text-[11px] font-extrabold whitespace-nowrap">
                                      <AlertCircle className="w-3 h-3 shrink-0" />
                                      Belum Lengkap ({comp?.missingTitles.length || 0} tugas)
                                    </span>
                                    {comp?.missingTitles.length > 0 && (
                                      <span className="text-[10px] font-semibold text-amber-700">
                                        {comp.missingTitles.length} Tugas yang belum: {comp.missingTitles.join(', ')}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>

                              {/* Nilai Rapor & Ketuntasan Columns */}
                              {activeAssignmentsColumns.length > 0 && (
                                <>
                                  <td
                                    className={`p-3 sm:p-3.5 text-center font-black text-xs sm:text-sm border border-slate-300 ${
                                      isTuntas
                                        ? 'text-[#15803D] bg-[#F0FDF4]'
                                        : 'text-rose-600 bg-rose-50'
                                    }`}
                                  >
                                    {raporScore}
                                  </td>
                                  <td
                                    className={`p-3 sm:p-3.5 text-center font-black text-xs border border-slate-300 ${
                                      isTuntas
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-rose-100 text-rose-700'
                                    }`}
                                  >
                                    {isTuntas ? 'Tuntas' : 'Belum Tuntas'}
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* 1 Tombol Format Tanda Tangan (Collapsible) */}
                  <div className="mt-6 pt-5 border-t border-slate-200 space-y-5">
                    <button
                      type="button"
                      onClick={() => setShowSignatureFormatPanel((prev) => !prev)}
                      aria-expanded={showSignatureFormatPanel}
                      className="w-full h-12 px-5 rounded-2xl bg-slate-50 hover:bg-emerald-50/70 text-slate-800 border-2 border-slate-200 hover:border-[#8dc63f] font-extrabold text-xs sm:text-sm transition-all flex items-center justify-center gap-2.5 cursor-pointer shadow-xs"
                    >
                      <UserCheck className="w-4 h-4 text-[#7bc025] shrink-0" />
                      <span>
                        {showSignatureFormatPanel ? 'Tutup Format Tanda Tangan' : 'Format Tanda Tangan'}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${
                          showSignatureFormatPanel ? 'rotate-180 text-[#5a8c20]' : ''
                        }`}
                      />
                    </button>

                    {showSignatureFormatPanel && (
                      <div className="space-y-6">
                        {/* Header bar of signature section */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-xl bg-[#8dc63f]/20 text-[#7bc025] flex items-center justify-center font-bold">
                              <UserCheck className="w-4 h-4" />
                            </div>
                        <div>
                          <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider">
                            Format Tanda Tangan Dokumen (Presisi &amp; Simetris)
                          </h4>
                          <p className="text-[11px] text-slate-500 font-medium">
                            Format teks tanda tangan disesuaikan dengan laporan kehadiran siswa resmi.
                          </p>
                        </div>
                      </div>

                      {/* Paper format status indicator */}
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-white rounded-xl border border-slate-200 text-slate-700 text-xs font-bold shadow-xs">
                        <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                        <span>Kertas F4 ({activeAssignmentsColumns.length > 3 ? 'Otomatis Landscape' : 'Portrait'})</span>
                      </div>
                    </div>

                    {/* Signers selection options */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50/50 p-4 rounded-2xl border border-slate-200/80">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          1. Penandatangan Kiri (Mengetahui 1)
                        </label>
                        <select
                          value={leftSignerRole}
                          onChange={(e) => setLeftSignerRole(e.target.value as SignerRoleType)}
                          className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] outline-none"
                        >
                          <option value="kepala_sekolah">🏫 Kepala Sekolah ({effectiveProfile.namaKepalaSekolah || 'Belum diisi'})</option>
                          <option value="kurikulum">📚 Wakasek Kurikulum ({effectiveProfile.namaKurikulum || 'Belum diisi'})</option>
                          <option value="kesiswaan">👥 Wakasek Kesiswaan ({effectiveProfile.namaKesiswaan || 'Belum diisi'})</option>
                          <option value="humas">🤝 Wakasek Humas ({effectiveProfile.namaHumas || 'Belum diisi'})</option>
                          <option value="guru_wali">👨‍🏫 Guru Wali ({effectiveProfile.namaGuruWali || 'Belum diisi'})</option>
                          <option value="guru_bk">🧭 Guru BK ({effectiveProfile.namaBK || 'Belum diisi'})</option>
                          {effectiveProfile.namaBK2 && (
                            <option value="guru_bk_2">🧭 Guru BK 2 ({effectiveProfile.namaBK2})</option>
                          )}
                          <option value="none">🚫 Tanpa Tanda Tangan Kiri</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center justify-between">
                          <span>2. Penandatangan Tengah (Mengetahui 2)</span>
                          <span className="text-[10px] text-slate-400 font-normal">Bila perlu 3 tanda tangan</span>
                        </label>
                        <select
                          value={midSignerRole}
                          onChange={(e) => setMidSignerRole(e.target.value as SignerRoleType)}
                          className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] outline-none"
                        >
                          <option value="none">🚫 Tanpa Tanda Tangan Tengah (Default 2 TTD)</option>
                          <option value="kurikulum">📚 Wakasek Kurikulum ({effectiveProfile.namaKurikulum || 'Belum diisi'})</option>
                          <option value="kesiswaan">👥 Wakasek Kesiswaan ({effectiveProfile.namaKesiswaan || 'Belum diisi'})</option>
                          <option value="humas">🤝 Wakasek Humas ({effectiveProfile.namaHumas || 'Belum diisi'})</option>
                          <option value="guru_bk">🧭 Guru BK ({effectiveProfile.namaBK || 'Belum diisi'})</option>
                          {effectiveProfile.namaBK2 && (
                            <option value="guru_bk_2">🧭 Guru BK 2 ({effectiveProfile.namaBK2})</option>
                          )}
                          <option value="kepala_sekolah">🏫 Kepala Sekolah ({effectiveProfile.namaKepalaSekolah || 'Belum diisi'})</option>
                        </select>
                      </div>

                      {/* Mapel selector for teacher signature */}
                      {!isWaliKelasOnly(effectiveProfile?.role) && (effectiveProfile?.mataPelajaran || effectiveProfile?.mataPelajaran2) && (
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center justify-between">
                            <span>3. Mapel untuk Tanda Tangan Guru</span>
                            {effectiveProfile?.mataPelajaran2 && (
                              <span className="text-[9px] font-extrabold text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded">2 Mapel Aktif</span>
                            )}
                          </label>
                          <select
                            value={selectedMapelForSign}
                            onChange={(e) => setSelectedMapelForSign(e.target.value)}
                            className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] outline-none"
                          >
                            {effectiveProfile.mataPelajaran && (
                              <option value={effectiveProfile.mataPelajaran}>
                                Mapel 1: {effectiveProfile.mataPelajaran}
                              </option>
                            )}
                            {effectiveProfile.mataPelajaran2 && (
                              <option value={effectiveProfile.mataPelajaran2}>
                                Mapel 2: {effectiveProfile.mataPelajaran2}
                              </option>
                            )}
                            {effectiveProfile.mataPelajaran && effectiveProfile.mataPelajaran2 && (
                              <option value={`${effectiveProfile.mataPelajaran} & ${effectiveProfile.mataPelajaran2}`}>
                                Keduanya: {effectiveProfile.mataPelajaran} &amp; {effectiveProfile.mataPelajaran2}
                              </option>
                            )}
                          </select>
                        </div>
                      )}
                    </div>

                    {/* Symmetrical Visual Signature Box */}
                    {(() => {
                      const leftSig = getSignerDetails(leftSignerRole);
                      const midSig = getSignerDetails(midSignerRole);
                      const is3Sig = leftSig.enabled && midSig.enabled;
                      const { teacherTitle, teacherName, teacherNIP } = getTeacherSignerInfo();
                      const dateNowStr = format(new Date(), 'dd MMMM yyyy', { locale: id });
                      const pegawaiSigUrl = localPegawaiSigUrl || String(effectiveProfile.pegawaiSignatureUrl || profileData?.pegawaiSignatureUrl || '');
                      const stampImgUrl = transparentStampUrl || effectiveOfficialSig.schoolStampUrl;

                      return (
                        <div className="space-y-4">
                          <div className={`p-6 sm:p-8 bg-white border-2 border-dashed border-slate-200 rounded-3xl grid gap-8 text-center text-xs ${
                            is3Sig ? 'grid-cols-1 md:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'
                          }`}>
                            {/* Kiri */}
                            {leftSig.enabled ? (
                              <div className={leftSignerRole === 'kepala_sekolah' ? 'flex flex-col items-center justify-between min-h-[160px] pl-12 sm:pl-16' : 'flex flex-col items-center justify-between min-h-[160px]'}>
                                <div className={leftSignerRole === 'kepala_sekolah' ? 'relative inline-flex flex-col text-left justify-between h-full' : 'flex flex-col items-center justify-between h-full'}>
                                  <div className="relative z-10">
                                    <p className="text-slate-600 font-medium">Mengetahui,</p>
                                    <p className="font-extrabold text-slate-800">{leftSig.title}</p>
                                  </div>
                                  <div className={`h-[84px] w-[210px] relative flex items-center mt-2 mb-1 ${leftSignerRole === 'kepala_sekolah' ? 'justify-start' : 'justify-center'}`}>
                                    {leftSignerRole === 'kepala_sekolah' && stampImgUrl && (
                                      <img
                                        src={stampImgUrl}
                                        alt="Stempel Sekolah"
                                        className="w-[84px] h-[84px] object-contain absolute -left-[42px] top-1/2 -translate-y-1/2 mix-blend-multiply opacity-100 z-20 pointer-events-none"
                                      />
                                    )}
                                    {leftSignerRole === 'kepala_sekolah' && (enhancedKepalaSigUrl || effectiveOfficialSig.kepalaSignatureUrl) ? (
                                      <img
                                        src={enhancedKepalaSigUrl || effectiveOfficialSig.kepalaSignatureUrl}
                                        alt="Tanda Tangan Kepala Sekolah"
                                        className="max-h-[76px] max-w-[195px] w-auto object-contain absolute left-0 top-1/2 -translate-y-1/2 z-10 pointer-events-none"
                                      />
                                    ) : (
                                      leftSignerRole === 'kepala_sekolah' ? (
                                        <span className="text-amber-700/80 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded text-[10px] font-bold inline-flex items-center gap-1 self-center">
                                          <Lock className="w-3 h-3" /> Khusus Admin
                                        </span>
                                      ) : (
                                        <span className="text-slate-300 italic text-[11px] self-center">(Ruang Tanda Tangan)</span>
                                      )
                                    )}
                                  </div>
                                  <div className="leading-tight relative z-10">
                                    <p className="font-black text-slate-900 underline text-sm tracking-wide">{leftSig.name}</p>
                                    {leftSig.nip ? (
                                      <p className="text-slate-600 font-semibold text-[11px] mt-[2px]">{leftSig.nip}</p>
                                    ) : (
                                      <p className="text-slate-400 text-[11px] mt-[2px]">-</p>
                                    )}
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <div className="hidden sm:block"></div>
                            )}

                            {/* Tengah (jika 3 TTD) */}
                            {is3Sig && (
                              <div className={midSignerRole === 'kepala_sekolah' ? 'flex flex-col items-center justify-between min-h-[160px] pl-12 sm:pl-16' : 'flex flex-col items-center justify-between min-h-[160px]'}>
                                <div className={midSignerRole === 'kepala_sekolah' ? 'relative inline-flex flex-col text-left justify-between h-full' : 'flex flex-col items-center justify-between h-full'}>
                                  <div className="relative z-10">
                                    <p className="text-slate-600 font-medium">Mengetahui,</p>
                                    <p className="font-extrabold text-slate-800">{midSig.title}</p>
                                  </div>
                                  <div className={`h-[84px] w-[210px] relative flex items-center mt-2 mb-1 ${midSignerRole === 'kepala_sekolah' ? 'justify-start' : 'justify-center'}`}>
                                    {midSignerRole === 'kepala_sekolah' && stampImgUrl && (
                                      <img
                                        src={stampImgUrl}
                                        alt="Stempel Sekolah"
                                        className="w-[84px] h-[84px] object-contain absolute -left-[42px] top-1/2 -translate-y-1/2 mix-blend-multiply opacity-100 z-20 pointer-events-none"
                                      />
                                    )}
                                    {midSignerRole === 'kepala_sekolah' && (enhancedKepalaSigUrl || effectiveOfficialSig.kepalaSignatureUrl) ? (
                                      <img
                                        src={enhancedKepalaSigUrl || effectiveOfficialSig.kepalaSignatureUrl}
                                        alt="Tanda Tangan Kepala Sekolah"
                                        className="max-h-[76px] max-w-[195px] w-auto object-contain absolute left-0 top-1/2 -translate-y-1/2 z-10 pointer-events-none"
                                      />
                                    ) : (
                                      midSignerRole === 'kepala_sekolah' ? (
                                        <span className="text-amber-700/80 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded text-[10px] font-bold inline-flex items-center gap-1 self-center">
                                          <Lock className="w-3 h-3" /> Khusus Admin
                                        </span>
                                      ) : (
                                        <span className="text-slate-300 italic text-[11px] self-center">(Ruang Tanda Tangan)</span>
                                      )
                                    )}
                                  </div>
                                  <div className="leading-tight relative z-10">
                                    <p className="font-black text-slate-900 underline text-sm tracking-wide">{midSig.name}</p>
                                    {midSig.nip ? (
                                      <p className="text-slate-600 font-semibold text-[11px] mt-[2px]">{midSig.nip}</p>
                                    ) : (
                                      <p className="text-slate-400 text-[11px] mt-[2px]">-</p>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* Kanan: Guru Mata Pelajaran / Wali Kelas */}
                            <div className="flex flex-col items-center justify-between min-h-[160px]">
                              <div>
                                <p className="text-slate-600 font-medium">Cililin, {dateNowStr}</p>
                                <p className="font-extrabold text-slate-800">{teacherTitle}</p>
                              </div>
                              <div className="h-[84px] relative flex items-center justify-center mt-2 mb-1">
                                {pegawaiSigUrl ? (
                                  <img
                                    src={pegawaiSigUrl}
                                    alt="Tanda Tangan Pegawai"
                                    className="max-h-[76px] max-w-[150px] object-contain relative z-10"
                                  />
                                ) : (
                                  <span className="text-slate-300 italic text-[11px]">(Ruang Tanda Tangan)</span>
                                )}
                              </div>
                              <div className="leading-tight">
                                <p className="font-black text-slate-900 underline text-sm tracking-wide">{teacherName}</p>
                                {teacherNIP ? (
                                  <p className="text-slate-600 font-semibold text-[11px] mt-[2px]">{teacherNIP}</p>
                                ) : (
                                  <p className="text-slate-400 text-[11px] mt-[2px]">-</p>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Upload TTD Guru Mapel / Wali Kelas Sendiri */}
                          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-center gap-3">
                              <div className="w-14 h-10 rounded-lg border border-slate-300 bg-white flex items-center justify-center overflow-hidden shrink-0">
                                {pegawaiSigUrl ? (
                                  <img src={pegawaiSigUrl} alt="TTD Guru" className="w-full h-full object-contain" />
                                ) : (
                                  <UserCheck className="w-4 h-4 text-slate-400" />
                                )}
                              </div>
                              <div>
                                <p className="text-xs font-bold text-slate-800">TTD Guru Mata Pelajaran / Wali Kelas (Upload Sendiri)</p>
                                <p className="text-[10.5px] text-slate-500 flex items-center gap-1">
                                  <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                                  <span>TTD Kepala Sekolah &amp; Stempel hanya dapat diisi oleh Admin.</span>
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => gradesPegawaiSigInputRef.current?.click()}
                                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                <span>{pegawaiSigUrl ? 'Ganti TTD Saya' : 'Upload TTD Saya'}</span>
                              </button>
                              {pegawaiSigUrl && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleSelfSignatureChange('');
                                    showToast?.('TTD Guru Mapel / Wali Kelas dihapus.', 'info');
                                  }}
                                  className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold cursor-pointer"
                                >
                                  Hapus
                                </button>
                              )}
                              <input
                                ref={gradesPegawaiSigInputRef}
                                type="file"
                                accept="image/png, image/jpeg"
                                onChange={handleUploadSelfSignatureFile}
                                className="hidden"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Edit Assignment Modal */}
      <AnimatePresence>
        {isEditingAssignmentModal && (
          <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsEditingAssignmentModal(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 10 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 10 }}
              className="relative bg-white rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-2xl border-2 border-slate-400 z-10 space-y-6"
            >
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center font-bold">
                    <Edit3 className="w-5 h-5" />
                  </div>
                  <h3 className="text-lg font-black text-slate-800">Edit Tugas</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsEditingAssignmentModal(false)}
                  className="p-2 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-slate-700">Tanggal Tugas</label>
                  <input
                    type="date"
                    value={editAssignmentDate}
                    onChange={(e) => setEditAssignmentDate(e.target.value)}
                    className="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-slate-800 text-xs sm:text-sm focus:border-[#8dc63f] outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold text-slate-700">Judul / Nama Tugas</label>
                  <input
                    type="text"
                    value={editAssignmentTitle}
                    onChange={(e) => setEditAssignmentTitle(e.target.value)}
                    placeholder="Masukkan judul tugas..."
                    className="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-2xl font-bold text-slate-800 text-xs sm:text-sm focus:border-[#8dc63f] outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsEditingAssignmentModal(false)}
                  className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs sm:text-sm rounded-xl transition-all cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveEditAssignment}
                  disabled={isSaving || !editAssignmentTitle.trim()}
                  className="px-6 py-2.5 bg-[#8dc63f] hover:bg-[#7bc025] disabled:bg-slate-300 text-white font-black text-xs sm:text-sm rounded-xl transition-all shadow-md active:scale-95 flex items-center gap-2 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{isSaving ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {/* Delete Assignment Confirmation Modal */}
        {deleteConfirmAssignment && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !isDeleting && setDeleteConfirmAssignment(null)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 10 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 10 }}
              className="relative bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl border-2 border-slate-400 z-10 space-y-5"
            >
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center font-bold shrink-0">
                  <Trash2 className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black text-slate-800">
                    Konfirmasi Hapus Tugas
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    Tindakan ini tidak dapat dibatalkan.
                  </p>
                </div>
              </div>

              <div className="p-4 bg-rose-50/80 border border-rose-200 rounded-2xl space-y-1">
                <p className="text-xs font-bold text-rose-900">
                  Apakah Anda yakin ingin menghapus tugas ini?
                </p>
                <p className="text-xs font-extrabold text-slate-800">
                  &ldquo;{deleteConfirmAssignment.title}&rdquo; (Kelas {deleteConfirmAssignment.className})
                </p>
                <p className="text-[11px] text-rose-700 font-medium pt-1">
                  Seluruh data nilai siswa yang tersimpan untuk tugas ini akan dihapus secara permanen.
                </p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setDeleteConfirmAssignment(null)}
                  className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold text-xs sm:text-sm rounded-xl transition-all cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={handleConfirmDeleteAssignment}
                  className="px-6 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:bg-rose-300 text-white font-black text-xs sm:text-sm rounded-xl transition-all shadow-md active:scale-95 flex items-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{isDeleting ? 'Menghapus...' : 'Ya, Hapus Tugas'}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {/* Print & PDF Export Modal (Ukuran Kertas F4) */}
        {isPrintModalOpen && (
          <div className="fixed inset-0 z-[220] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !isExportingPDF && setIsPrintModalOpen(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 10 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 10 }}
              className="relative bg-white rounded-3xl p-6 sm:p-8 max-w-xl w-full shadow-2xl border-2 border-slate-400 z-10 space-y-6"
            >
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center font-bold">
                    <Printer className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-black text-slate-800">Cetak Rekap Nilai (Kertas F4)</h3>
                    <p className="text-xs text-slate-500 font-medium">Standar tata naskah &amp; kop surat resmi sekolah</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsPrintModalOpen(false)}
                  disabled={isExportingPDF}
                  className="p-2 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Status info box */}
              {(() => {
                const targetClass = printTargetSubTab === 'preview' ? selectedClassPreview : selectedClassInput;
                const studentCount = printTargetSubTab === 'preview' ? studentsInPreviewClass.length : studentsInInputClass.length;
                const taskCount = printTargetSubTab === 'preview' ? activeAssignmentsColumns.length : currentClassAssignmentsInput.length;
                const isAutoLand = taskCount > 3;

                return (
                  <div className="space-y-4">
                    <div className="p-4 bg-slate-50 border border-slate-200/80 rounded-2xl grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                      <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                        <span className="block text-[10px] font-bold text-slate-400 uppercase">Kelas</span>
                        <span className="text-xs font-black text-slate-800">{targetClass || '-'}</span>
                      </div>
                      <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                        <span className="block text-[10px] font-bold text-slate-400 uppercase">Total Siswa</span>
                        <span className="text-xs font-black text-slate-800">{studentCount} Siswa</span>
                      </div>
                      <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                        <span className="block text-[10px] font-bold text-slate-400 uppercase">Kolom Tugas</span>
                        <span className="text-xs font-black text-slate-800">{taskCount} Tugas</span>
                      </div>
                      <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                        <span className="block text-[10px] font-bold text-slate-400 uppercase">Kertas Cetak</span>
                        <span className="text-xs font-black text-rose-700">F4 (Folio)</span>
                      </div>
                    </div>

                    {/* Auto-orientation alert notice */}
                    <div className={`p-4 rounded-2xl border text-xs leading-relaxed flex items-start gap-3 ${
                      isAutoLand ? 'bg-amber-50/80 border-amber-200 text-amber-900' : 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                    }`}>
                      <CheckCircle2 className={`w-5 h-5 shrink-0 mt-0.5 ${isAutoLand ? 'text-amber-600' : 'text-emerald-600'}`} />
                      <div>
                        <p className="font-extrabold text-[13px]">
                          {isAutoLand ? 'Posisi Otomatis: Landscape (Mendatar)' : 'Posisi Otomatis: Portrait (Tegak)'}
                        </p>
                        <p className="mt-1 font-medium opacity-90">
                          {isAutoLand
                            ? 'Karena jumlah kolom tugas lebih dari 3, posisi cetak diatur secara otomatis ke Landscape pada kertas F4 agar seluruh kolom nilai presisi, simetris, dan tidak terpotong.'
                            : 'Kolom nilai mencukupi pada posisi Portrait (tegak) pada kertas F4 dengan proporsi presisi.'}
                        </p>
                      </div>
                    </div>

                    {/* Orientation manual override selector */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-700">Pilihan Orientasi Kertas F4</label>
                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => setPrintOrientationOption('auto')}
                          className={`p-2.5 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                            printOrientationOption === 'auto'
                              ? 'bg-rose-50 border-rose-500 text-rose-700 shadow-xs'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          Otomatis ({isAutoLand ? 'Landscape' : 'Portrait'})
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrintOrientationOption('portrait')}
                          className={`p-2.5 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                            printOrientationOption === 'portrait'
                              ? 'bg-rose-50 border-rose-500 text-rose-700 shadow-xs'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          Paksa Portrait
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrintOrientationOption('landscape')}
                          className={`p-2.5 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                            printOrientationOption === 'landscape'
                              ? 'bg-rose-50 border-rose-500 text-rose-700 shadow-xs'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          Paksa Landscape
                        </button>
                      </div>
                    </div>

                    {/* Penandatangan Selectors in Modal */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-600">Tanda Tangan Kiri</label>
                        <select
                          value={leftSignerRole}
                          onChange={(e) => setLeftSignerRole(e.target.value as SignerRoleType)}
                          className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800"
                        >
                          <option value="kepala_sekolah">🏫 Kepala Sekolah</option>
                          <option value="kurikulum">📚 Wakasek Kurikulum</option>
                          <option value="kesiswaan">👥 Wakasek Kesiswaan</option>
                          <option value="humas">🤝 Wakasek Humas</option>
                          <option value="guru_wali">👨‍🏫 Guru Wali</option>
                          <option value="guru_bk">🧭 Guru BK</option>
                          {effectiveProfile.namaBK2 && (
                            <option value="guru_bk_2">🧭 Guru BK 2 ({effectiveProfile.namaBK2})</option>
                          )}
                          <option value="none">🚫 Tanpa TTD Kiri</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-600">Tanda Tangan Tengah</label>
                        <select
                          value={midSignerRole}
                          onChange={(e) => setMidSignerRole(e.target.value as SignerRoleType)}
                          className="w-full p-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800"
                        >
                          <option value="none">🚫 Tanpa TTD Tengah (2 TTD)</option>
                          <option value="kurikulum">📚 Wakasek Kurikulum</option>
                          <option value="kesiswaan">👥 Wakasek Kesiswaan</option>
                          <option value="humas">🤝 Wakasek Humas</option>
                          <option value="guru_bk">🧭 Guru BK</option>
                          {effectiveProfile.namaBK2 && (
                            <option value="guru_bk_2">🧭 Guru BK 2 ({effectiveProfile.namaBK2})</option>
                          )}
                          <option value="kepala_sekolah">🏫 Kepala Sekolah</option>
                        </select>
                      </div>

                      {/* Mapel selector for teacher signature in modal */}
                      {!isWaliKelasOnly(effectiveProfile?.role) && (effectiveProfile?.mataPelajaran || effectiveProfile?.mataPelajaran2) && (
                        <div className="space-y-1 sm:col-span-2 pt-1">
                          <label className="text-[11px] font-bold text-slate-700 flex items-center justify-between">
                            <span>Mapel untuk Tanda Tangan Guru</span>
                            {effectiveProfile?.mataPelajaran2 && (
                              <span className="text-[9px] font-extrabold text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded">2 Mapel Aktif</span>
                            )}
                          </label>
                          <select
                            value={selectedMapelForSign}
                            onChange={(e) => setSelectedMapelForSign(e.target.value)}
                            className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
                          >
                            {effectiveProfile.mataPelajaran && (
                              <option value={effectiveProfile.mataPelajaran}>
                                Mapel 1: {effectiveProfile.mataPelajaran}
                              </option>
                            )}
                            {effectiveProfile.mataPelajaran2 && (
                              <option value={effectiveProfile.mataPelajaran2}>
                                Mapel 2: {effectiveProfile.mataPelajaran2}
                              </option>
                            )}
                            {effectiveProfile.mataPelajaran && effectiveProfile.mataPelajaran2 && (
                              <option value={`${effectiveProfile.mataPelajaran} & ${effectiveProfile.mataPelajaran2}`}>
                                Keduanya: {effectiveProfile.mataPelajaran} &amp; {effectiveProfile.mataPelajaran2}
                              </option>
                            )}
                          </select>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isExportingPDF}
                  onClick={() => setIsPrintModalOpen(false)}
                  className="w-full sm:w-auto px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold text-xs sm:text-sm rounded-xl transition-all cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isExportingPDF}
                  onClick={() => handleExecutePDFAction('download')}
                  className="w-full sm:w-auto px-5 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:bg-rose-300 text-white font-black text-xs sm:text-sm rounded-xl transition-all shadow-md active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <FileDown className="w-4 h-4" />
                  <span>{isExportingPDF ? 'Memproses...' : 'Unduh PDF (Kertas F4)'}</span>
                </button>
                <button
                  type="button"
                  disabled={isExportingPDF}
                  onClick={() => handleExecutePDFAction('print')}
                  className="w-full sm:w-auto px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-300 text-white font-black text-xs sm:text-sm rounded-xl transition-all shadow-md active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>{isExportingPDF ? 'Mencetak...' : 'Cetak Langsung'}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {/* Excel Export Preview Modal (rendered via Portal to escape parent transforms/scroll) */}
      </AnimatePresence>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {isExcelPreviewModalOpen && (
              <div className="fixed inset-0 z-[990] flex items-center justify-center p-2 sm:p-4 overflow-hidden">
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setIsExcelPreviewModalOpen(false)}
                  className="absolute inset-0 bg-slate-900/65 backdrop-blur-sm"
                />
                <motion.div
                  initial={{ scale: 0.96, opacity: 0, y: 10 }}
                  animate={{ scale: 1, opacity: 1, y: 0 }}
                  exit={{ scale: 0.96, opacity: 0, y: 10 }}
                  className="relative bg-white rounded-2xl sm:rounded-3xl p-3 sm:p-5 max-w-5xl w-full max-h-[calc(100dvh-20px)] sm:max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border-2 border-slate-400 z-10 gap-2.5 sm:gap-3"
                >
              {/* Modal Header */}
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200 shrink-0">
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-[#8dc63f]/20 text-[#5a8c20] flex items-center justify-center font-bold shrink-0">
                    <FileSpreadsheet className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-lg font-black text-slate-800 truncate">
                      Preview Ekspor Excel — Rekapitulasi Nilai
                    </h3>
                    <p className="text-[11px] sm:text-xs text-slate-500 font-medium line-clamp-1 sm:line-clamp-none">
                      Periksa daftar nilai <span className="font-bold text-emerald-700">Sudah Lengkap</span> dan{' '}
                      <span className="font-bold text-amber-700">Belum Lengkap</span> sebelum mengunduh ke Excel (.xlsx).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsExcelPreviewModalOpen(false)}
                  className="p-1.5 sm:p-2 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Scope, Filter Dropdown & Quick Controls */}
              <div className="flex flex-col gap-2 bg-slate-50 p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-slate-200 shrink-0">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                  {/* Cakupan Kelas */}
                  <div className="flex items-center gap-2 w-full">
                    <Building2 className="w-4 h-4 text-[#8dc63f] shrink-0" />
                    <select
                      value={excelExportScope}
                      onChange={(e) => {
                        const nextScope = e.target.value as 'single' | 'all';
                        setExcelExportScope(nextScope);
                        if (nextScope === 'all' && !excelPreviewAllClassTarget) {
                          setExcelPreviewAllClassTarget(
                            allClassesExcelSummary.entries[0]?.className || ''
                          );
                        }
                      }}
                      className="w-full h-9 sm:h-10 px-2.5 sm:px-3 bg-white border-2 border-slate-200 rounded-xl text-xs font-extrabold text-slate-800 focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] outline-none cursor-pointer"
                    >
                      <option value="single">Kelas {selectedClassPreview || '-'} Saja</option>
                      <option value="all">
                        Semua Kelas ({allClassesExcelSummary.classCount} Kelas • {allClassesExcelSummary.totalStudents} Siswa)
                      </option>
                    </select>
                  </div>

                  {/* Filter Kelengkapan Nilai */}
                  <div className="flex items-center gap-2 w-full">
                    <Filter className="w-4 h-4 text-[#8dc63f] shrink-0" />
                    <select
                      value={excelPreviewFilter}
                      onChange={(e) =>
                        setExcelPreviewFilter(e.target.value as 'all' | 'complete' | 'incomplete')
                      }
                      className="w-full h-9 sm:h-10 px-2.5 sm:px-3 bg-white border-2 border-slate-200 rounded-xl text-xs font-extrabold text-slate-800 focus:ring-2 focus:ring-[#8dc63f]/20 focus:border-[#8dc63f] outline-none cursor-pointer"
                    >
                      {excelExportScope === 'single' ? (
                        <>
                          <option value="all">Semua Siswa ({studentsInPreviewClass.length})</option>
                          <option value="complete">Sudah Lengkap ({completeStudentsPreview.length})</option>
                          <option value="incomplete">Belum Lengkap ({incompleteStudentsPreview.length})</option>
                        </>
                      ) : (
                        <>
                          <option value="all">Semua Siswa ({allClassesExcelSummary.totalStudents})</option>
                          <option value="complete">Sudah Lengkap ({allClassesExcelSummary.totalComplete})</option>
                          <option value="incomplete">Belum Lengkap ({allClassesExcelSummary.totalIncomplete})</option>
                        </>
                      )}
                    </select>
                  </div>

                  <label className="h-9 sm:h-10 inline-flex items-center justify-center gap-2 text-xs font-bold text-slate-700 cursor-pointer select-none bg-white px-2.5 sm:px-3 rounded-xl border border-slate-200 min-w-0">
                    <input
                      type="checkbox"
                      checked={includeStatusColInExcel}
                      onChange={(e) => setIncludeStatusColInExcel(e.target.checked)}
                      className="w-4 h-4 accent-[#8dc63f] rounded cursor-pointer shrink-0"
                    />
                    <span className="truncate">Kolom &quot;Status Kelengkapan&quot;</span>
                  </label>
                </div>

                {excelExportScope === 'all' && allClassesExcelSummary.entries.length > 0 && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-200">
                    <span className="text-[11px] font-bold text-emerald-800">
                      Format Multi-Sheet: 1 file Excel berisi {allClassesExcelSummary.classCount} sheet (1 sheet per kelas).
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] font-extrabold text-slate-600 whitespace-nowrap">
                        Pratinjau Sheet:
                      </span>
                      <select
                        value={modalTargetClass}
                        onChange={(e) => setExcelPreviewAllClassTarget(e.target.value)}
                        className="h-8 sm:h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs font-extrabold text-slate-800 outline-none focus:border-[#8dc63f] cursor-pointer"
                      >
                        {allClassesExcelSummary.entries.map((entry) => (
                          <option key={entry.className} value={entry.className}>
                            Sheet: Nilai {entry.className} ({entry.students.length} Siswa)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* WYSIWYG Excel Sheet Preview */}
              <div className="flex-1 min-h-0 overflow-auto overscroll-contain bg-slate-100 p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-300 scrollbar-thin">
                {(() => {
                  const rawMapel = (selectedMapelForSign || effectiveProfile.mataPelajaran || '').trim();
                  const mapel = rawMapel ? rawMapel.toUpperCase() : '';
                  const tahun = (effectiveProfile.tahunPelajaran || '').trim();
                  const tanggalUpdateStr = format(new Date(), 'dd MMMM yyyy', { locale: id });
                  const filterTitleTag =
                    excelPreviewFilter === 'complete'
                      ? ' (NILAI SUDAH LENGKAP)'
                      : excelPreviewFilter === 'incomplete'
                      ? ' (NILAI BELUM LENGKAP)'
                      : '';
                  const leftSig = getSignerDetails(leftSignerRole);
                  const midSig = getSignerDetails(midSignerRole);
                  const is3Sig = leftSig.enabled && midSig.enabled;
                  const { teacherTitle, teacherName, teacherNIP } = getTeacherSignerInfo(mapel);

                  return (
                    <div className="bg-white border border-slate-400 shadow-md p-4 sm:p-6 min-w-[720px] mx-auto space-y-4 text-slate-900">
                      {/* Official Kop Surat */}
                      <div className="text-center pb-2 border-b-4 border-double border-slate-900 space-y-0.5">
                        <p className="text-xs font-bold tracking-wide">PEMERINTAH PROVINSI JAWA BARAT</p>
                        <p className="text-xs font-bold tracking-wide">DINAS PENDIDIKAN PROVINSI JAWA BARAT</p>
                        <p className="text-xs font-bold tracking-wide">CABANG DINAS PENDIDIKAN WILAYAH VI</p>
                        <p className="text-base font-black tracking-wider">SMA NEGERI 1 CILILIN</p>
                        <p className="text-[10px] italic text-slate-700">
                          Jalan Radio Cililin Telp. (022) 6940049 Cililin, Kab. Bandung Barat 40562
                        </p>
                        <p className="text-[10px] text-slate-600">
                          Website: www.sman1cililin.sch.id | Email: sman1_cililin@yahoo.co.id
                        </p>
                      </div>

                      {/* Title & Metadata */}
                      <div className="text-center space-y-0.5 pt-1">
                        <h4 className="text-sm font-black uppercase">
                          {(mapel ? `REKAPITULASI NILAI MATA PELAJARAN ${mapel}` : 'REKAPITULASI NILAI MATA PELAJARAN') +
                            filterTitleTag}
                        </h4>
                        <p className="text-xs font-bold">
                          {tahun ? `TAHUN PELAJARAN ${tahun}` : 'TAHUN PELAJARAN'}
                        </p>
                      </div>

                      <div className="flex items-center justify-between text-xs font-bold text-slate-700 pt-1">
                        <span>Tanggal Update Data : {tanggalUpdateStr}</span>
                        <span>
                          Kelas : {modalTargetClass || '-'} ({modalPreviewStudents.length} Siswa)
                        </span>
                      </div>

                      {/* Sheet Table Preview */}
                      {modalPreviewStudents.length === 0 ? (
                        <div className="py-12 text-center border border-dashed border-slate-300 rounded-xl bg-slate-50 space-y-2">
                          <p className="text-sm font-extrabold text-slate-700">
                            {excelPreviewFilter === 'incomplete'
                              ? 'Tidak ada siswa dengan nilai Belum Lengkap (Semua nilai siswa sudah lengkap!).'
                              : excelPreviewFilter === 'complete'
                              ? 'Belum ada siswa dengan nilai Sudah Lengkap pada filter saat ini.'
                              : 'Tidak ada data siswa untuk ditampilkan.'}
                          </p>
                          <p className="text-xs text-slate-500">
                            Pilih filter lain di atas untuk melihat data siswa yang tersedia.
                          </p>
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse border border-slate-900 text-[11px]">
                            <thead>
                              <tr className="bg-slate-200 text-slate-900 font-black text-center">
                                <th className="border border-slate-900 px-2 py-2 w-10">No</th>
                                <th className="border border-slate-900 px-2.5 py-2 text-left min-w-[180px]">
                                  Nama Lengkap Siswa
                                </th>
                                <th className="border border-slate-900 px-2 py-2 w-24">Nis</th>
                                <th className="border border-slate-900 px-2 py-2 w-24">Nilai Kehadiran</th>
                                {modalAssignmentsColumns.map((assign) => (
                                  <th key={assign.id} className="border border-slate-900 px-2 py-2 min-w-[85px]">
                                    {assign.title}
                                  </th>
                                ))}
                                {includeStatusColInExcel && (
                                  <th className="border border-slate-900 px-2 py-2 min-w-[160px]">
                                    Status Kelengkapan
                                  </th>
                                )}
                                {modalAssignmentsColumns.length > 0 && (
                                  <>
                                    <th className="border border-slate-900 px-2 py-2 w-24 bg-[#DCFCE7] text-[#15803D]">
                                      Nilai Rapor
                                    </th>
                                    <th className="border border-slate-900 px-2 py-2 w-28 bg-slate-200 text-slate-900">
                                      Ketuntasan (KKM {effectiveKktp})
                                    </th>
                                  </>
                                )}
                              </tr>
                            </thead>
                            <tbody>
                              {modalPreviewStudents.map((student, idx) => {
                                const comp = modalCompletenessMap[student.id];
                                const raporScore =
                                  modalAssignmentsColumns.length > 0
                                    ? calculateRaporScore(student.id, modalTargetClass, modalClassAssignments)
                                    : 0;
                                const isTuntas = raporScore >= effectiveKktp;
                                return (
                                  <tr key={student.id} className="hover:bg-slate-50">
                                    <td className="border border-slate-900 px-2 py-1.5 text-center font-semibold">
                                      {idx + 1}
                                    </td>
                                    <td className="border border-slate-900 px-2.5 py-1.5 font-bold text-left">
                                      {student.name}
                                    </td>
                                    <td className="border border-slate-900 px-2 py-1.5 text-center">
                                      {student.nisn || '-'}
                                    </td>
                                    <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">
                                      {getStudentAttendanceScore(student.id, modalTargetClass)}
                                    </td>

                                    {modalAssignmentsColumns.map((assign) => {
                                      const val = assign.scores?.[student.id];
                                      const isPtsOrAsas =
                                        assign.title.trim().toUpperCase() === 'PTS' ||
                                        assign.title.trim().toUpperCase() === 'ASAS';
                                      const hasScore = val !== undefined && val !== null && String(val).trim() !== '';
                                      const displayVal = hasScore ? val : isPtsOrAsas ? '-' : 0;
                                      const isMissingCell =
                                        comp?.requiredIds.has(assign.id) &&
                                        (!hasScore || String(val).trim() === '-' || Number(val) <= 0);

                                      return (
                                        <td
                                          key={assign.id}
                                          className={`border border-slate-900 px-2 py-1.5 text-center font-bold ${
                                            isMissingCell ? 'bg-amber-100 text-amber-900' : ''
                                          }`}
                                          title={
                                            isMissingCell
                                              ? `${assign.title}: Nilai belum lengkap (kosong / 0)`
                                              : undefined
                                          }
                                        >
                                          {displayVal}
                                        </td>
                                      );
                                    })}

                                    {includeStatusColInExcel && (
                                      <td
                                        className={`border border-slate-900 px-2 py-1.5 font-bold text-[10px] ${
                                          comp?.isComplete
                                            ? 'bg-emerald-50 text-emerald-800 text-center'
                                            : 'bg-amber-50 text-amber-900 text-left'
                                        }`}
                                      >
                                        {comp?.isComplete
                                          ? 'Sudah Lengkap'
                                          : `Belum Lengkap (${comp?.missingTitles.length || 0} Tugas: ${comp?.missingTitles.join(', ')})`}
                                      </td>
                                    )}

                                    {modalAssignmentsColumns.length > 0 && (
                                      <>
                                        <td
                                          className={`border border-slate-900 px-2 py-1.5 text-center font-black ${
                                            isTuntas
                                              ? 'text-[#15803D] bg-[#F0FDF4]'
                                              : 'text-[#DC2626] bg-[#FEF2F2]'
                                          }`}
                                        >
                                          {raporScore}
                                        </td>
                                        <td
                                          className={`border border-slate-900 px-2 py-1.5 text-center font-black ${
                                            isTuntas
                                              ? 'bg-[#DCFCE7] text-[#15803D]'
                                              : 'bg-[#FEE2E2] text-[#DC2626]'
                                          }`}
                                        >
                                          {isTuntas ? 'Tuntas' : 'Belum Tuntas'}
                                        </td>
                                      </>
                                    )}
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {/* Symmetrical Signatures Preview */}
                      <div
                        className={`pt-6 grid gap-6 text-center text-[11px] ${
                          is3Sig ? 'grid-cols-3' : 'grid-cols-2'
                        }`}
                      >
                        {leftSig.enabled ? (
                          <div className={leftSignerRole === 'kepala_sekolah' ? 'flex flex-col items-center justify-between min-h-[140px] pl-12 sm:pl-16' : 'flex flex-col items-center justify-between min-h-[140px]'}>
                            <div className={leftSignerRole === 'kepala_sekolah' ? 'relative inline-flex flex-col text-left justify-between h-full' : 'flex flex-col items-center justify-between h-full'}>
                              <div className="relative z-10">
                                <p>Mengetahui,</p>
                                <p className="font-bold">{leftSig.title}</p>
                              </div>
                              <div className={`h-[84px] w-[195px] relative flex items-center mt-1.5 mb-1 ${leftSignerRole === 'kepala_sekolah' ? 'justify-start' : 'justify-center'}`}>
                                {leftSignerRole === 'kepala_sekolah' && (transparentStampUrl || effectiveOfficialSig.schoolStampUrl) && (
                                  <img
                                    src={transparentStampUrl || effectiveOfficialSig.schoolStampUrl}
                                    alt="Stempel Sekolah"
                                    className="w-[84px] h-[84px] object-contain absolute -left-[42px] top-1/2 -translate-y-1/2 mix-blend-multiply opacity-100 z-20 pointer-events-none"
                                  />
                                )}
                                {leftSignerRole === 'kepala_sekolah' && (enhancedKepalaSigUrl || effectiveOfficialSig.kepalaSignatureUrl) && (
                                  <img
                                    src={enhancedKepalaSigUrl || effectiveOfficialSig.kepalaSignatureUrl}
                                    alt="Tanda Tangan Kepala Sekolah"
                                    className="max-h-[76px] max-w-[195px] w-auto object-contain absolute left-0 top-1/2 -translate-y-1/2 z-10 pointer-events-none"
                                  />
                                )}
                              </div>
                              <div className="leading-tight relative z-10">
                                <p className="font-bold underline">{leftSig.name}</p>
                                {leftSig.nip && <p className="text-[10px] text-slate-600 mt-[2px]">{leftSig.nip}</p>}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div />
                        )}

                        {is3Sig && (
                          <div className={midSignerRole === 'kepala_sekolah' ? 'flex flex-col items-center justify-between min-h-[140px] pl-12 sm:pl-16' : 'flex flex-col items-center justify-between min-h-[140px]'}>
                            <div className={midSignerRole === 'kepala_sekolah' ? 'relative inline-flex flex-col text-left justify-between h-full' : 'flex flex-col items-center justify-between h-full'}>
                              <div className="relative z-10">
                                <p>Mengetahui,</p>
                                <p className="font-bold">{midSig.title}</p>
                              </div>
                              <div className={`h-[84px] w-[195px] relative flex items-center mt-1.5 mb-1 ${midSignerRole === 'kepala_sekolah' ? 'justify-start' : 'justify-center'}`}>
                                {midSignerRole === 'kepala_sekolah' && (transparentStampUrl || effectiveOfficialSig.schoolStampUrl) && (
                                  <img
                                    src={transparentStampUrl || effectiveOfficialSig.schoolStampUrl}
                                    alt="Stempel Sekolah"
                                    className="w-[84px] h-[84px] object-contain absolute -left-[42px] top-1/2 -translate-y-1/2 mix-blend-multiply opacity-100 z-20 pointer-events-none"
                                  />
                                )}
                                {midSignerRole === 'kepala_sekolah' && (enhancedKepalaSigUrl || effectiveOfficialSig.kepalaSignatureUrl) && (
                                  <img
                                    src={enhancedKepalaSigUrl || effectiveOfficialSig.kepalaSignatureUrl}
                                    alt="Tanda Tangan Kepala Sekolah"
                                    className="max-h-[76px] max-w-[195px] w-auto object-contain absolute left-0 top-1/2 -translate-y-1/2 z-10 pointer-events-none"
                                  />
                                )}
                              </div>
                              <div className="leading-tight relative z-10">
                                <p className="font-bold underline">{midSig.name}</p>
                                {midSig.nip && <p className="text-[10px] text-slate-600 mt-[2px]">{midSig.nip}</p>}
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="flex flex-col items-center justify-between min-h-[140px]">
                          <div className="inline-flex flex-col text-left justify-between h-full">
                            <div>
                              <p>Cililin, {tanggalUpdateStr}</p>
                              <p className="font-bold">{teacherTitle}</p>
                            </div>
                            <div className="h-[84px] w-[195px] relative flex items-center justify-start mt-1.5 mb-1">
                              {(localPegawaiSigUrl || effectiveProfile.pegawaiSignatureUrl || profileData?.pegawaiSignatureUrl) && (
                                <img
                                  src={String(localPegawaiSigUrl || effectiveProfile.pegawaiSignatureUrl || profileData?.pegawaiSignatureUrl)}
                                  alt="Tanda Tangan Pegawai"
                                  className="max-h-[76px] max-w-[140px] object-contain object-left relative z-10"
                                />
                              )}
                            </div>
                            <div className="leading-tight">
                              <p className="font-bold underline">{teacherName}</p>
                              {teacherNIP && <p className="text-[10px] text-slate-600 mt-[2px]">{teacherNIP}</p>}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Modal Footer (Pinned inside viewport, responsive layout) */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-2.5 border-t border-slate-200 shrink-0 bg-white">
                <div className="text-[10px] sm:text-[11px] text-slate-500 font-semibold flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-2.5 h-2.5 rounded-xs bg-amber-100 border border-amber-400"></span>
                    <span>Kosong / 0</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-2.5 h-2.5 rounded-xs bg-[#DCFCE7] border border-[#15803D]"></span>
                    <span>Tuntas (&ge; KKM {effectiveKktp})</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-2.5 h-2.5 rounded-xs bg-[#FEE2E2] border border-[#DC2626]"></span>
                    <span>Belum Tuntas (&lt; KKM {effectiveKktp})</span>
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 w-full lg:w-auto lg:min-w-[360px]">
                  <button
                    type="button"
                    onClick={() => setIsExcelPreviewModalOpen(false)}
                    className="w-full h-10 sm:h-11 px-3 sm:px-5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center whitespace-nowrap cursor-pointer"
                  >
                    Tutup
                  </button>
                  <button
                    type="button"
                    disabled={modalDownloadCount === 0}
                    onClick={handleExecuteExcelExport}
                    className="w-full h-10 sm:h-11 px-3 sm:px-5 bg-[#8dc63f] hover:bg-[#7bc025] disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black text-[11px] sm:text-sm rounded-xl transition-all shadow-md active:scale-95 flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {excelExportScope === 'all'
                        ? `Unduh Semua Kelas (${modalDownloadCount})`
                        : `Unduh Excel ${
                            excelPreviewFilter === 'complete'
                              ? 'Lengkap'
                              : excelPreviewFilter === 'incomplete'
                              ? 'Belum Lengkap'
                              : 'Semua'
                          } (${modalDownloadCount})`}
                    </span>
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* WhatsApp Formal Notification Modal (Siswa Belum Lengkap Tugas) */}
      <AnimatePresence>
        {isWaModalOpen && (
          <div
            className="fixed inset-0 z-[999] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
            onClick={() => setIsWaModalOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl p-5 sm:p-7 max-w-2xl w-full shadow-2xl border-2 border-slate-300 space-y-5 max-h-[92vh] flex flex-col"
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-[#25D366]/15 text-[#128C7E] flex items-center justify-center shrink-0">
                    <MessageCircle className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-black text-slate-800">
                      Informasi WhatsApp — Tugas Belum Lengkap
                    </h3>
                    <p className="text-xs text-slate-500 font-medium">
                      Kelas {waModalSummary?.className || '-'} · Format formal diawali Bismillah (dapat diedit sebelum dikirim).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsWaModalOpen(false)}
                  className="p-2 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer shrink-0"
                  title="Tutup"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scope Selector & Summary */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
                <div
                  className={`grid bg-slate-100 p-1 rounded-xl gap-1 w-full sm:w-auto ${
                    waModalSummary?.singleAssign ? 'grid-cols-2 sm:min-w-[300px]' : 'grid-cols-1'
                  }`}
                >
                  {Boolean(waModalSummary?.singleAssign) && (
                    <button
                      type="button"
                      onClick={() => handleChangeWaScope('selected')}
                      className={`h-9 px-3.5 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center whitespace-nowrap cursor-pointer ${
                        waScope === 'selected'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Tugas Dipilih Saja
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleChangeWaScope('all')}
                    className={`h-9 px-3.5 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center whitespace-nowrap cursor-pointer ${
                      waScope === 'all'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Semua Tugas Kelas
                  </button>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold self-start sm:self-auto ${
                    (waModalSummary?.incompleteItems.length || 0) > 0
                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  }`}
                >
                  {(waModalSummary?.incompleteItems.length || 0) > 0 ? (
                    <>
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>{waModalSummary?.incompleteItems.length} siswa belum lengkap</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Semua siswa lengkap</span>
                    </>
                  )}
                </span>
              </div>

              {/* Editable Message Preview */}
              <div className="space-y-1.5 flex-1 min-h-0 flex flex-col">
                <label className="text-xs font-extrabold text-slate-700">
                  Preview Pesan WhatsApp
                </label>
                <textarea
                  value={waCustomMessage}
                  onChange={(e) => setWaCustomMessage(e.target.value)}
                  rows={12}
                  className="w-full flex-1 min-h-[220px] p-4 bg-slate-50 border-2 border-slate-200 rounded-2xl text-xs sm:text-sm font-medium text-slate-800 leading-relaxed focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20 resize-y"
                />
              </div>

              {/* Footer Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-200 shrink-0 w-full">
                <button
                  type="button"
                  onClick={() => setIsWaModalOpen(false)}
                  className="w-full h-11 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center whitespace-nowrap cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyWaMessage()}
                  className="w-full h-11 px-4 bg-slate-800 hover:bg-slate-900 text-white font-extrabold text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer active:scale-95"
                >
                  {waCopied ? <Check className="w-4 h-4 text-[#8dc63f] shrink-0" /> : <Copy className="w-4 h-4 shrink-0" />}
                  <span>{waCopied ? 'Tersalin!' : 'Salin Pesan'}</span>
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(waCustomMessage)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => showToast?.('Membuka WhatsApp dengan pesan yang telah disiapkan...', 'info')}
                  className="w-full h-11 px-4 bg-[#25D366] hover:bg-[#1ebe57] text-white font-black text-xs sm:text-sm rounded-xl transition-all shadow-md shadow-[#25D366]/30 flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer active:scale-95"
                >
                  <Send className="w-4 h-4 shrink-0" />
                  <span>Kirim ke WhatsApp</span>
                </a>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      <SignatureExportPromptModal
        isOpen={sigPromptState.open}
        formatLabel={sigPromptState.format}
        onClose={() => setSigPromptState((prev) => ({ ...prev, open: false }))}
        onConfirm={(includeSignatures) => {
          const fmt = sigPromptState.format;
          const act = sigPromptState.action || 'download';
          setSigPromptState((prev) => ({ ...prev, open: false }));
          if (fmt === 'Excel') {
            runExecuteExcelExport(includeSignatures);
          } else {
            runExecutePDFAction(act, includeSignatures);
          }
        }}
      />
    </div>
  );
}
