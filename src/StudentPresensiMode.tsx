import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  format,
  getDay,
  startOfMonth,
  subMonths
} from 'date-fns';
import { id as idLocale } from 'date-fns/locale/id';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  LogOut,
  MessageCircle,
  Pencil,
  RefreshCw,
  Save,
  ShieldCheck,
  Users
} from 'lucide-react';
import {
  querySupabaseCollection,
  saveSupabaseDocument
} from './supabaseService';
import {
  type PresensiPinRecord,
  verifyPresensiPin
} from './presensiPinService';
import {
  type AttendanceScope,
  getSessionScope
} from './roleUtils';

type Status = 'Hadir' | 'Sakit' | 'Izin' | 'Alpa' | 'Dispen';

interface StudentItem {
  id: string;
  name: string;
  class: string;
  nis?: string;
}

interface SessionItem {
  id: string;
  date: string;
  className: string;
  meetingNumber?: number;
  records: Record<string, Status>;
  userId?: string;
  scope?: AttendanceScope;
  recordedBy?: string;
  recordedNote?: string;
}

interface StudentPresensiModeProps {
  pinSession: PresensiPinRecord;
  onExit: () => void;
  showToast: (message: string, type: 'success' | 'info' | 'error') => void;
}

const STATUS_OPTIONS: Array<{ value: Status; short: string; activeClass: string }> = [
  { value: 'Hadir', short: 'H', activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-sm' },
  { value: 'Sakit', short: 'S', activeClass: 'bg-amber-500 text-white border-amber-500 shadow-sm' },
  { value: 'Izin', short: 'I', activeClass: 'bg-sky-500 text-white border-sky-500 shadow-sm' },
  { value: 'Alpa', short: 'A', activeClass: 'bg-rose-600 text-white border-rose-600 shadow-sm' },
  { value: 'Dispen', short: 'D', activeClass: 'bg-violet-600 text-white border-violet-600 shadow-sm' }
];

export default function StudentPresensiMode({
  pinSession,
  onExit,
  showToast
}: StudentPresensiModeProps) {
  const [date, setDate] = useState<string>(() => format(new Date(), 'yyyy-MM-dd'));
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [records, setRecords] = useState<Record<string, Status>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [hasSavedSession, setHasSavedSession] = useState(false);
  const [isEditing, setIsEditing] = useState(true);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => new Date());
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const meetingsScrollRef = useRef<HTMLDivElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isCalendarOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (calendarRef.current && !calendarRef.current.contains(e.target as Node)) {
        setIsCalendarOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isCalendarOpen]);

  const scrollToTop = () => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToBottom = () => {
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  };

  const scrollMeetingsToTop = () => {
    meetingsScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollMeetingsToBottom = () => {
    const el = meetingsScrollRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  };

  const loadClassData = async (showSpinner = true) => {
    if (showSpinner) setIsLoading(true);
    try {
      const [rawStudents, rawSessions] = await Promise.all([
        querySupabaseCollection(pinSession.teacherUid, 'students'),
        querySupabaseCollection(pinSession.teacherUid, 'attendanceSessions')
      ]);

      const targetClass = pinSession.className.trim().toLowerCase();
      const classStudents = rawStudents
        .map((r) => ({
          id: String(r.id || ''),
          name: String(r.name || ''),
          class: String(r.class || ''),
          nis: r.nis ? String(r.nis) : undefined
        }))
        .filter((s) => s.id && s.name && s.class.trim().toLowerCase() === targetClass)
        .sort((a, b) => a.name.localeCompare(b.name, 'id'));

      const classSessions = rawSessions
        .map((r) => ({
          id: String(r.id || ''),
          date: String(r.date || ''),
          className: String(r.className || ''),
          meetingNumber: typeof r.meetingNumber === 'number' ? r.meetingNumber : undefined,
          records: (r.records && typeof r.records === 'object' ? r.records : {}) as Record<string, Status>,
          userId: r.userId ? String(r.userId) : undefined,
          scope: r.scope === 'wali_kelas' || r.scope === 'mapel' ? (r.scope as AttendanceScope) : undefined,
          recordedBy: r.recordedBy ? String(r.recordedBy) : undefined,
          recordedNote: r.recordedNote ? String(r.recordedNote) : undefined
        }))
        .filter(
          (s) =>
            s.className.trim().toLowerCase() === targetClass &&
            getSessionScope(s) === 'wali_kelas'
        );

      setStudents(classStudents);
      setSessions(classSessions);
    } catch {
      showToast('Gagal memuat daftar siswa kelas. Periksa koneksi internet.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadClassData(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinSession.teacherUid, pinSession.className]);

  // Populate records when date or loaded sessions change
  useEffect(() => {
    const existing = sessions.find((s) => s.date === date);
    if (existing) {
      setRecords({ ...existing.records });
      setHasSavedSession(true);
      setIsEditing(false);
    } else {
      const defaults: Record<string, Status> = {};
      students.forEach((s) => {
        defaults[s.id] = 'Hadir';
      });
      setRecords(defaults);
      setHasSavedSession(false);
      setIsEditing(true);
    }
  }, [date, sessions, students]);

  // Helper to reliably parse YYYY-MM-DD (or fallback strings) into a timestamp for strict year/month/day sorting
  const parseSessionDateMs = (isoDate: string): number => {
    const match = String(isoDate || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) {
      return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
    }
    const parsed = Date.parse(isoDate);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  // Sorted meetings list strictly ascending by year, month, and day
  const sortedMeetings = useMemo(() => {
    const sorted = sessions
      .slice()
      .sort((a, b) => {
        const diff = parseSessionDateMs(a.date) - parseSessionDateMs(b.date);
        return diff !== 0 ? diff : a.date.localeCompare(b.date);
      });
    return sorted.map((sess, idx) => ({
      ...sess,
      displayNumber: idx + 1
    }));
  }, [sessions]);

  const recordedDateSet = useMemo(() => {
    return new Set(sessions.map((s) => s.date));
  }, [sessions]);

  const todayIso = useMemo(() => format(new Date(), 'yyyy-MM-dd'), []);

  const calendarDays = useMemo(() => {
    const start = startOfMonth(calendarMonth);
    const end = endOfMonth(calendarMonth);
    const leadingBlanks = getDay(start); // 0 = Sunday
    const days = eachDayOfInterval({ start, end });
    return { leadingBlanks, days };
  }, [calendarMonth]);

  const toggleCalendar = () => {
    if (!isCalendarOpen) {
      const match = String(date || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (match) {
        setCalendarMonth(new Date(Number(match[1]), Number(match[2]) - 1, 1));
      }
    }
    setIsCalendarOpen((prev) => !prev);
  };

  const activeMeetingNumber = useMemo(() => {
    const existing = sortedMeetings.find((s) => s.date === date);
    if (existing) return existing.displayNumber;
    const currentMs = parseSessionDateMs(date);
    // Count how many saved meetings occur strictly before the selected date
    const beforeCount = sortedMeetings.filter((s) => parseSessionDateMs(s.date) < currentMs).length;
    return beforeCount + 1;
  }, [sortedMeetings, date]);

  const formatLongIndonesianDate = (isoDate: string) => {
    try {
      const match = String(isoDate || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      const dt = match
        ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
        : new Date(`${isoDate}T00:00:00`);
      return format(dt, 'EEEE, dd MMMM yyyy', { locale: idLocale });
    } catch {
      return isoDate;
    }
  };

  const counts = useMemo(() => {
    const total = { Hadir: 0, Sakit: 0, Izin: 0, Alpa: 0, Dispen: 0 };
    students.forEach((s) => {
      const st = records[s.id];
      if (st && st in total) total[st]++;
    });
    return total;
  }, [students, records]);

  const handleMarkAllHadir = () => {
    const next: Record<string, Status> = {};
    students.forEach((s) => {
      next[s.id] = 'Hadir';
    });
    setRecords(next);
  };

  const handleSaveAttendance = async () => {
    if (students.length === 0) {
      showToast('Belum ada data siswa untuk kelas ini.', 'error');
      return;
    }
    const missing = students.some((s) => !records[s.id]);
    if (missing) {
      showToast('Mohon lengkapi status presensi seluruh siswa.', 'error');
      return;
    }

    setIsSaving(true);
    try {
      // Re-verify PIN is still active so revoked delegates cannot overwrite attendance
      const check = await verifyPresensiPin(pinSession.accessCode, pinSession.pin);
      if (!check.ok) {
        showToast(check.message, 'error');
        onExit();
        return;
      }

      const existing = sessions.find((s) => s.date === date);
      const sessionId = existing
        ? existing.id
        : `${pinSession.teacherUid}_wk_${date}_${pinSession.className}`;

      const payload: SessionItem = {
        id: sessionId,
        date,
        className: pinSession.className,
        meetingNumber: existing?.meetingNumber || activeMeetingNumber,
        records,
        userId: pinSession.teacherUid,
        scope: 'wali_kelas',
        recordedBy: 'Petugas Presensi',
        recordedNote: pinSession.note || 'Siswa Bidang Presensi'
      };

      const ok = await saveSupabaseDocument(
        pinSession.teacherUid,
        'attendanceSessions',
        sessionId,
        payload as unknown as Record<string, unknown>
      );

      if (!ok) {
        showToast('Gagal menyimpan ke server. Periksa koneksi lalu coba lagi.', 'error');
        return;
      }

      setSessions((prev) => {
        const idx = prev.findIndex((s) => s.id === sessionId);
        if (idx >= 0) {
          const copy = prev.slice();
          copy[idx] = payload;
          return copy;
        }
        return [...prev, payload];
      });
      setHasSavedSession(true);
      setIsEditing(false);
      showToast(`Presensi pertemuan ke-${payload.meetingNumber} kelas ${pinSession.className} berhasil disimpan.`, 'success');
    } catch {
      showToast('Terjadi kesalahan saat menyimpan presensi.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleShareWhatsApp = () => {
    const formattedDate = formatLongIndonesianDate(date);
    const absents = students.filter(
      (s) => records[s.id] && records[s.id] !== 'Hadir' && records[s.id] !== 'Dispen'
    );

    const headerRows: Array<[string, string]> = [
      ['Kelas', pinSession.className],
      ['Pertemuan ke', String(activeMeetingNumber)],
      ['Hari/Tanggal', formattedDate],
      ['Wali Kelas', pinSession.teacherName || '-']
    ];
    const summaryRows: Array<[string, string]> = [
      ['Hadir', `${counts.Hadir} Siswa`],
      ['Sakit', `${counts.Sakit} Siswa`],
      ['Izin', `${counts.Izin} Siswa`],
      ['Alpa', `${counts.Alpa} Siswa`],
      ['Dispen', `${counts.Dispen} Siswa`],
      ['Total Siswa', `${students.length} Siswa`]
    ];
    const footerRows: Array<[string, string]> = [
      ['Diinput oleh', pinSession.note || 'Petugas Presensi Kelas']
    ];
    // Estimate visual width in proportional WhatsApp font (Roboto/SF/Helvetica)
    // in regular-space units so colons align neatly WITHOUT any backticks/black highlight.
    const estimateVisualWidth = (text: string): number => {
      let width = 0;
      for (const ch of text) {
        if (ch === ' ') width += 1.0;
        else if ('iljI'.includes(ch)) width += 1.0;
        else if ('frt/.,'.includes(ch)) width += 1.4;
        else if ('ksz'.includes(ch)) width += 2.0;
        else if ('mw'.includes(ch)) width += 3.3;
        else if ('MW'.includes(ch)) width += 3.7;
        else if (ch >= 'A' && ch <= 'Z') {
          if (ch === 'T') width += 2.4;
          else if ('PS'.includes(ch)) width += 2.6;
          else width += 2.8;
        } else width += 2.15;
      }
      return width;
    };

    const allLabels = [
      ...headerRows.map(([k]) => k),
      ...summaryRows.map(([k]) => k),
      ...footerRows.map(([k]) => k)
    ];
    const targetWidth = Math.max(...allLabels.map(estimateVisualWidth)) + 1.5;

    const formatAlignedLines = (rows: Array<[string, string]>) =>
      rows
        .map(([label, value]) => {
          const padSpaces = Math.max(1, Math.round(targetWidth - estimateVisualWidth(label)));
          return `${label}${' '.repeat(padSpaces)}: ${value}`;
        })
        .join('\n');

    const lines: string[] = [
      'Bismillah.',
      "Assalamu'alaikum Wr. Wb.",
      '',
      'Yth. Bapak/Ibu Orang Tua/Wali Siswa',
      'dan Bapak/Ibu Guru Mata Pelajaran',
      '',
      'Berikut kami sampaikan laporan presensi harian siswa:',
      '',
      formatAlignedLines(headerRows),
      '',
      '*Ringkasan Kehadiran:*',
      formatAlignedLines(summaryRows),
      ''
    ];

    if (absents.length > 0) {
      lines.push(`*Siswa Tidak Hadir (${absents.length} Orang):*`);
      absents.forEach((s, i) => {
        lines.push(`${i + 1}. ${s.name} (${records[s.id]})`);
      });
      lines.push('');
    } else {
      lines.push('Alhamdulillah seluruh siswa hadir lengkap.');
      lines.push('');
    }

    lines.push(
      'Demikian laporan ini kami sampaikan untuk menjadi perhatian dan tindak lanjut bersama. Atas perhatian Bapak/Ibu kami ucapkan terima kasih.'
    );
    lines.push('');
    lines.push("Wassalamu'alaikum Wr. Wb.");
    lines.push(formatAlignedLines(footerRows));

    const text = lines.join('\n');
    const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  };

  const formattedDateLabel = useMemo(() => {
    try {
      return format(new Date(`${date}T00:00:00`), 'EEEE, dd MMMM yyyy', { locale: idLocale });
    } catch {
      return date;
    }
  }, [date]);

  return (
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-stone-50 font-sans relative">
      {/* Top Bar */}
      <header className="shrink-0 z-30 bg-white border-b border-slate-200 shadow-sm">
        <div className="max-w-4xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-sm">
              <ClipboardCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-black text-slate-800 truncate">
                  Presensi Kelas {pinSession.className}
                </h1>
                <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                  <ShieldCheck className="w-3 h-3" /> Mode Petugas
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                Wali Kelas: {pinSession.teacherName}
                {pinSession.note ? ` • ${pinSession.note}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onExit}
            className="h-10 px-3.5 rounded-xl bg-slate-100 hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-200 hover:border-rose-200 text-xs font-bold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Keluar</span>
          </button>
        </div>
      </header>

      {/* Scrollable Main Content */}
      <div
        ref={scrollContainerRef}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain scroll-smooth"
      >
      <main className="max-w-4xl mx-auto px-4 py-5 space-y-5">
        {/* Controls Card */}
        <section className="bg-white rounded-2xl border-2 border-slate-200 p-4 sm:p-5 shadow-sm space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div className="space-y-1.5 relative" ref={calendarRef}>
              <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#8dc63f]" />
                  Tanggal Presensi
                </span>
                {hasSavedSession ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 normal-case tracking-normal">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    Sudah Diisi
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 normal-case tracking-normal">
                    <span className="w-2 h-2 rounded-full bg-slate-300" />
                    Belum Diisi
                  </span>
                )}
              </label>

              <button
                type="button"
                onClick={toggleCalendar}
                className={`w-full h-11 px-3.5 rounded-xl border-2 text-sm font-bold flex items-center justify-between gap-2 transition-all cursor-pointer ${
                  hasSavedSession
                    ? 'bg-emerald-50/40 border-emerald-500 text-slate-800 hover:bg-emerald-50'
                    : 'bg-slate-50 border-slate-300 text-slate-800 hover:border-[#8dc63f]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      hasSavedSession ? 'bg-emerald-500' : 'bg-slate-300'
                    }`}
                  />
                  <span className="truncate">{formattedDateLabel}</span>
                </span>
                <Calendar className="w-4 h-4 text-slate-500 shrink-0" />
              </button>

              {isCalendarOpen && (
                <div className="absolute left-0 right-0 sm:right-auto sm:w-80 top-[calc(100%+6px)] z-40 bg-white rounded-2xl border-2 border-slate-200 shadow-xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setCalendarMonth((m) => subMonths(m, 1))}
                      className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                      aria-label="Bulan sebelumnya"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-sm font-black text-slate-800 capitalize">
                      {format(calendarMonth, 'MMMM yyyy', { locale: idLocale })}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCalendarMonth((m) => addMonths(m, 1))}
                      className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                      aria-label="Bulan berikutnya"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-slate-500 uppercase">
                    {['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'].map((d) => (
                      <div key={d} className="py-1">
                        {d}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-1">
                    {Array.from({ length: calendarDays.leadingBlanks }).map((_, i) => (
                      <div key={`blank-${i}`} className="h-9" />
                    ))}
                    {calendarDays.days.map((dayObj) => {
                      const iso = format(dayObj, 'yyyy-MM-dd');
                      const isSelected = iso === date;
                      const isRecorded = recordedDateSet.has(iso);
                      const isToday = iso === todayIso;
                      return (
                        <button
                          key={iso}
                          type="button"
                          onClick={() => {
                            setDate(iso);
                            setIsCalendarOpen(false);
                          }}
                          title={isRecorded ? `${format(dayObj, 'dd MMMM yyyy', { locale: idLocale })} (Sudah presensi)` : format(dayObj, 'dd MMMM yyyy', { locale: idLocale })}
                          className={`relative h-9 rounded-lg text-xs font-bold flex flex-col items-center justify-center transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-[#8dc63f] text-white shadow-sm'
                              : isRecorded
                              ? 'bg-emerald-50 text-emerald-900 hover:bg-emerald-100 border border-emerald-200'
                              : 'text-slate-700 hover:bg-slate-100'
                          } ${isToday && !isSelected ? 'ring-1 ring-amber-400' : ''}`}
                        >
                          <span className="leading-none">{format(dayObj, 'd')}</span>
                          {isRecorded && (
                            <span
                              className={`w-1.5 h-1.5 rounded-full mt-0.5 ${
                                isSelected ? 'bg-white' : 'bg-emerald-500'
                              }`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-600">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                      <span>Sudah dilakukan presensi</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDate(todayIso);
                        setCalendarMonth(startOfMonth(new Date()));
                        setIsCalendarOpen(false);
                      }}
                      className="text-[11px] font-bold text-[#6fa326] hover:text-[#57821b] cursor-pointer"
                    >
                      Hari Ini
                    </button>
                  </div>
                </div>
              )}

              <p className="text-[11px] font-medium flex items-center gap-1.5 text-slate-500">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    hasSavedSession ? 'bg-emerald-500' : 'bg-slate-300'
                  }`}
                />
                <span>
                  {hasSavedSession
                    ? 'Tanggal ini sudah dilakukan presensi'
                    : 'Tanggal ini belum ada input presensi'}
                </span>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => void loadClassData(true)}
                className="w-full h-11 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 shrink-0 ${isLoading ? 'animate-spin' : ''}`} />
                <span>Muat Ulang</span>
              </button>
              <button
                type="button"
                onClick={handleMarkAllHadir}
                disabled={students.length === 0 || !isEditing}
                className="w-full h-11 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Semua Hadir</span>
              </button>
            </div>
          </div>

          {/* Summary Strip */}
          <div className="grid grid-cols-5 gap-2 pt-3 border-t border-slate-100 text-center">
            <div className="bg-emerald-50 border border-emerald-200/70 rounded-xl py-2 px-1">
              <div className="text-base sm:text-lg font-black text-emerald-700">{counts.Hadir}</div>
              <div className="text-[10px] font-bold text-emerald-800 uppercase">Hadir</div>
            </div>
            <div className="bg-amber-50 border border-amber-200/70 rounded-xl py-2 px-1">
              <div className="text-base sm:text-lg font-black text-amber-700">{counts.Sakit}</div>
              <div className="text-[10px] font-bold text-amber-800 uppercase">Sakit</div>
            </div>
            <div className="bg-sky-50 border border-sky-200/70 rounded-xl py-2 px-1">
              <div className="text-base sm:text-lg font-black text-sky-700">{counts.Izin}</div>
              <div className="text-[10px] font-bold text-sky-800 uppercase">Izin</div>
            </div>
            <div className="bg-rose-50 border border-rose-200/70 rounded-xl py-2 px-1">
              <div className="text-base sm:text-lg font-black text-rose-700">{counts.Alpa}</div>
              <div className="text-[10px] font-bold text-rose-800 uppercase">Alpa</div>
            </div>
            <div className="bg-violet-50 border border-violet-200/70 rounded-xl py-2 px-1">
              <div className="text-base sm:text-lg font-black text-violet-700">{counts.Dispen}</div>
              <div className="text-[10px] font-bold text-violet-800 uppercase">Dispen</div>
            </div>
          </div>

          {/* Status Notice */}
          {hasSavedSession && !isEditing ? (
            <div className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                Presensi pertemuan ke-{activeMeetingNumber} sudah tersimpan (terkunci). Klik <strong>Edit</strong> untuk mengubah data.
              </span>
            </div>
          ) : (
            <div className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2 flex items-center gap-2">
              <Pencil className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Mode input aktif untuk <strong>Pertemuan Ke-{activeMeetingNumber}</strong> ({formattedDateLabel}). Klik <strong>Simpan</strong> setelah selesai.
              </span>
            </div>
          )}
        </section>

        {/* Student List */}
        <section className="bg-white rounded-2xl border-2 border-slate-200 overflow-hidden shadow-sm">
          <div className="px-4 sm:px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2 text-slate-800 font-black text-sm">
              <Users className="w-4 h-4 text-[#8dc63f]" />
              <span>Daftar Siswa ({students.length})</span>
            </div>
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              H • S • I • A • D
            </span>
          </div>

          {isLoading ? (
            <div className="py-14 text-center text-sm font-medium text-slate-500">
              Memuat daftar siswa kelas {pinSession.className}...
            </div>
          ) : students.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-2">
              <p className="text-sm font-bold text-slate-700">
                Belum ada siswa terdaftar di kelas {pinSession.className}.
              </p>
              <p className="text-xs text-slate-500">
                Minta Wali Kelas menambahkan daftar siswa kelas ini terlebih dahulu.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {students.map((student, idx) => {
                const currentStatus = records[student.id];
                return (
                  <div
                    key={student.id}
                    className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 text-xs font-black flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-800 truncate">{student.name}</p>
                        {student.nis && (
                          <p className="text-[11px] text-slate-500 font-medium">NIS: {student.nis}</p>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-5 gap-1.5 shrink-0 sm:w-[230px]">
                      {STATUS_OPTIONS.map((opt) => {
                        const isActive = currentStatus === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={!isEditing}
                            onClick={() =>
                              setRecords((prev) => ({ ...prev, [student.id]: opt.value }))
                            }
                            title={opt.value}
                            className={`h-9 rounded-lg border text-xs font-black transition-all ${
                              isActive
                                ? opt.activeClass
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                            } ${!isEditing ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'}`}
                          >
                            {opt.short}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Jumlah Pertemuan Tercatat (Own Scrollable Frame at the very bottom) */}
        <section className="bg-white rounded-2xl border-2 border-slate-200 overflow-hidden shadow-sm">
          <div className="px-4 sm:px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs sm:text-sm font-black text-slate-800 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-[#8dc63f] shrink-0" />
              <span>Jumlah Pertemuan Tercatat: {sortedMeetings.length} Pertemuan</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-amber-800 bg-amber-100 border border-amber-200 px-2.5 py-0.5 rounded-full">
                Aktif: Pertemuan Ke-{activeMeetingNumber}
              </span>
              {sortedMeetings.length > 6 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={scrollMeetingsToTop}
                    title="Gulir pertemuan ke atas"
                    aria-label="Gulir pertemuan ke atas"
                    className="w-7 h-7 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={scrollMeetingsToBottom}
                    title="Gulir pertemuan ke bawah"
                    aria-label="Gulir pertemuan ke bawah"
                    className="w-7 h-7 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="p-3.5 sm:p-4 space-y-3">
            <div className="text-xs font-semibold text-slate-600 flex items-center justify-between gap-2 flex-wrap">
              <span>Hari/Tanggal aktif:</span>
              <strong className="text-slate-800">{formattedDateLabel}</strong>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
              {sortedMeetings.length === 0 ? (
                <div className="py-6 px-4 text-center text-xs font-medium text-slate-500">
                  Belum ada riwayat pertemuan yang tersimpan.
                </div>
              ) : (
                <div
                  ref={meetingsScrollRef}
                  className="max-h-[260px] overflow-y-auto overscroll-contain scroll-smooth p-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {sortedMeetings.map((m) => {
                      const isCurrent = m.date === date;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setDate(m.date)}
                          className={`w-full h-10 px-2.5 rounded-lg border text-[11px] font-bold flex items-center gap-2 text-left transition-all cursor-pointer ${
                            isCurrent
                              ? 'bg-[#8dc63f] text-white border-[#8dc63f] shadow-xs'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50 hover:border-emerald-300'
                          }`}
                        >
                          <span
                            className={`w-8 h-6 rounded-md text-[10px] font-black flex items-center justify-center shrink-0 ${
                              isCurrent
                                ? 'bg-white/25 text-white'
                                : 'bg-slate-100 text-slate-700 border border-slate-200'
                            }`}
                          >
                            P{m.displayNumber}
                          </span>
                          <span className="truncate flex-1">{formatLongIndonesianDate(m.date)}</span>
                          <span
                            title="Sudah dilakukan presensi"
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isCurrent ? 'bg-white' : 'bg-emerald-500'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Info Banner */}
        <p className="text-center text-[11px] text-slate-500 leading-relaxed px-2 pb-2">
          Mode Petugas Presensi hanya memiliki akses untuk mencatat presensi harian kelas <strong>{pinSession.className}</strong>.
          Data nilai, laporan wali kelas, dan profil guru tetap aman dan terkunci.
        </p>
      </main>
      </div>

      {/* Quick Scroll Up/Down Buttons for long student lists */}
      {students.length > 6 && (
        <div className="fixed right-4 bottom-24 z-30 flex flex-col gap-2">
          <button
            type="button"
            onClick={scrollToTop}
            title="Gulir ke atas"
            aria-label="Gulir ke atas"
            className="w-10 h-10 rounded-full bg-white/95 hover:bg-slate-100 text-slate-700 border-2 border-slate-300 shadow-md flex items-center justify-center transition-all active:scale-95 cursor-pointer"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={scrollToBottom}
            title="Gulir ke bawah"
            aria-label="Gulir ke bawah"
            className="w-10 h-10 rounded-full bg-white/95 hover:bg-slate-100 text-slate-700 border-2 border-slate-300 shadow-md flex items-center justify-center transition-all active:scale-95 cursor-pointer"
          >
            <ArrowDown className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Bottom Action Bar */}
      <div className="shrink-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 p-3 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
        <div className="max-w-4xl mx-auto grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setIsEditing(true)}
            disabled={isEditing || !hasSavedSession || isLoading}
            className="w-full h-12 px-2 sm:px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 whitespace-nowrap transition-all disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed cursor-pointer"
          >
            <Pencil className="w-4 h-4 shrink-0" />
            <span>Edit</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSaveAttendance()}
            disabled={!isEditing || isSaving || isLoading || students.length === 0}
            className="w-full h-12 px-2 sm:px-3 rounded-xl bg-[#8dc63f] hover:bg-[#7bc025] text-white text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 whitespace-nowrap shadow-md shadow-[#8dc63f]/25 transition-all disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none disabled:cursor-not-allowed cursor-pointer"
          >
            <Save className="w-4 h-4 shrink-0" />
            <span>{isSaving ? 'Menyimpan...' : 'Simpan'}</span>
          </button>
          <button
            type="button"
            onClick={handleShareWhatsApp}
            disabled={students.length === 0}
            className="w-full h-12 px-2 sm:px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50 transition-all cursor-pointer"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span>Kirim WA</span>
          </button>
        </div>
      </div>
    </div>
  );
}
