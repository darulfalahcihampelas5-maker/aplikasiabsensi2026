import React, { useEffect, useState } from 'react';
import {
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  MessageCircle,
  Power,
  RefreshCw,
  Save,
  ShieldCheck
} from 'lucide-react';
import {
  generateAccessCode,
  generateSixDigitPin,
  loadTeacherPresensiPin,
  savePresensiPin
} from './presensiPinService';
import { mergeSupabaseDocument } from './supabaseService';

interface PresensiPinManagerCardProps {
  teacherUid: string;
  teacherName: string;
  homeroomClass: string;
  knownAccessCode?: string;
  onAccessCodeSaved?: (code: string) => void;
  showToast: (message: string, type: 'success' | 'info' | 'error') => void;
}

export default function PresensiPinManagerCard({
  teacherUid,
  teacherName,
  homeroomClass,
  knownAccessCode,
  onAccessCodeSaved,
  showToast
}: PresensiPinManagerCardProps) {
  const [accessCode, setAccessCode] = useState(knownAccessCode || '');
  const [savedAccessCode, setSavedAccessCode] = useState(knownAccessCode || '');
  const [pin, setPin] = useState('');
  const [active, setActive] = useState(true);
  const [note, setNote] = useState('Sekretaris / Petugas Presensi Kelas');
  const [showPin, setShowPin] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [hasExisting, setHasExisting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!teacherUid) return;
    setIsLoading(true);
    loadTeacherPresensiPin(teacherUid, knownAccessCode)
      .then((rec) => {
        if (cancelled) return;
        if (rec) {
          setAccessCode(rec.accessCode);
          setSavedAccessCode(rec.accessCode);
          setPin(rec.pin);
          setActive(rec.active);
          setNote(rec.note || 'Sekretaris / Petugas Presensi Kelas');
          setHasExisting(true);
          if (rec.accessCode && rec.accessCode !== knownAccessCode) {
            onAccessCodeSaved?.(rec.accessCode);
          }
        } else {
          setAccessCode(generateAccessCode(homeroomClass));
          setPin(generateSixDigitPin());
          setActive(true);
          setHasExisting(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAccessCode((prev) => prev || generateAccessCode(homeroomClass));
          setPin((prev) => prev || generateSixDigitPin());
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teacherUid]);

  const handleSave = async (overrideActive?: boolean) => {
    if (!homeroomClass) {
      showToast('Pilih "Kelas yang Diwalikan" terlebih dahulu di form profil lalu simpan.', 'error');
      return;
    }
    const cleanCode = accessCode.toUpperCase().replace(/[^A-Z0-9-]/g, '').trim();
    const cleanPin = pin.replace(/\D/g, '').trim();
    if (cleanCode.length < 4) {
      showToast('Kode kelas minimal 4 karakter.', 'error');
      return;
    }
    if (cleanPin.length < 4 || cleanPin.length > 8) {
      showToast('PIN presensi harus 4–8 digit angka.', 'error');
      return;
    }

    const nextActive = overrideActive !== undefined ? overrideActive : active;
    setIsSaving(true);
    try {
      const ok = await savePresensiPin(
        {
          accessCode: cleanCode,
          pin: cleanPin,
          active: nextActive,
          teacherUid,
          teacherName: teacherName || 'Wali Kelas',
          className: homeroomClass,
          note: note.trim(),
          updatedAt: new Date().toISOString()
        },
        savedAccessCode
      );
      if (!ok) {
        showToast('Gagal menyimpan akses petugas presensi ke Supabase.', 'error');
        return;
      }

      // Store reference code on teacher's user profile for instant cross-device lookup
      void mergeSupabaseDocument(teacherUid, 'users', teacherUid, {
        presensiPinCode: cleanCode
      });

      setAccessCode(cleanCode);
      setSavedAccessCode(cleanCode);
      setPin(cleanPin);
      setActive(nextActive);
      setHasExisting(true);
      onAccessCodeSaved?.(cleanCode);
      showToast(
        overrideActive === false
          ? `Akses presensi siswa kelas ${homeroomClass} dinonaktifkan.`
          : overrideActive === true
          ? `Akses presensi siswa kelas ${homeroomClass} diaktifkan.`
          : `PIN petugas presensi kelas ${homeroomClass} berhasil disimpan.`,
        'success'
      );
    } catch {
      showToast('Terjadi kesalahan saat menyimpan PIN presensi.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const buildShareText = () => {
    return (
      `Bismillah.\n` +
      `Berikut akses *Mode Petugas Presensi* untuk kelas *${homeroomClass || '-'}*:\n\n` +
      `• Kode Kelas: *${accessCode}*\n` +
      `• PIN Presensi: *${pin}*\n\n` +
      `Cara masuk:\n` +
      `1. Buka aplikasi My Kaguci App\n` +
      `2. Pilih tombol *Mode Petugas Presensi (Siswa)*\n` +
      `3. Masukkan Kode Kelas & PIN di atas\n\n` +
      `Catatan: Akses ini hanya dapat mengisi presensi harian kelas ${homeroomClass || '-'} (tidak dapat membuka nilai maupun profil guru).\n` +
      `Mohon dijaga kerahasiaannya. Terima kasih.\n` +
      `— ${teacherName || 'Wali Kelas'}`
    );
  };

  const handleCopyInfo = async () => {
    try {
      await navigator.clipboard.writeText(buildShareText());
      showToast('Info Kode Kelas & PIN berhasil disalin.', 'success');
    } catch {
      showToast('Gagal menyalin otomatis. Salin secara manual dari kotak di atas.', 'info');
    }
  };

  const handleShareWa = () => {
    const url = `https://wa.me/?text=${encodeURIComponent(buildShareText())}`;
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  };

  return (
    <div className="bg-white rounded-3xl border-2 border-amber-200/80 shadow-sm p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-sm">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-black text-slate-800 flex items-center gap-2 flex-wrap">
              <span>Akses Petugas Presensi (Siswa)</span>
              {hasExisting && (
                <span
                  className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                    active
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                  }`}
                >
                  {active ? 'Aktif' : 'Nonaktif'}
                </span>
              )}
            </h3>
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
              Berikan <strong>Kode Kelas &amp; PIN</strong> ini kepada siswa bidang presensi agar tidak perlu membagikan password utama Anda. Siswa hanya bisa mengisi presensi harian kelas{' '}
              <strong>{homeroomClass || '(belum dipilih)'}</strong>.
            </p>
          </div>
        </div>

        {hasExisting && (
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSave(!active)}
            className={`h-10 px-4 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 whitespace-nowrap transition-all shrink-0 cursor-pointer disabled:opacity-50 ${
              active
                ? 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
            }`}
          >
            <Power className="w-3.5 h-3.5 shrink-0" />
            <span>{active ? 'Nonaktifkan Akses' : 'Aktifkan Akses'}</span>
          </button>
        )}
      </div>

      {!homeroomClass ? (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
          Silakan pilih <strong>Kelas yang Diwalikan</strong> pada bagian Data Profil di atas dan klik <strong>Simpan Data</strong> terlebih dahulu untuk mengaktifkan PIN presensi siswa.
        </div>
      ) : isLoading ? (
        <div className="py-6 text-center text-xs font-medium text-slate-500">
          Memuat pengaturan PIN presensi...
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                Kode Akses Kelas
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  value={accessCode}
                  onPaste={(e) => {
                    e.preventDefault();
                    const pasted = e.clipboardData.getData('text');
                    setAccessCode(pasted.toUpperCase().replace(/[^A-Z0-9-]/g, ''));
                  }}
                  onChange={(e) =>
                    setAccessCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))
                  }
                  placeholder="Contoh: XI8-A4K9"
                  className="flex-1 h-11 px-3.5 bg-slate-50 border-2 border-slate-300 rounded-xl text-sm font-mono font-black text-slate-800 uppercase tracking-wider focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(accessCode);
                      showToast('Kode Kelas disalin.', 'success');
                    } catch {
                      showToast('Gagal menyalin otomatis.', 'info');
                    }
                  }}
                  title="Salin kode kelas"
                  className="h-11 w-11 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Copy className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setAccessCode(generateAccessCode(homeroomClass))}
                  title="Acak kode kelas baru"
                  className="h-11 w-11 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                PIN Presensi (4–8 Angka)
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type={showPin ? 'text' : 'password'}
                    inputMode="numeric"
                    autoComplete="new-password"
                    autoCorrect="off"
                    spellCheck={false}
                    value={pin}
                    onPaste={(e) => {
                      e.preventDefault();
                      const pasted = e.clipboardData.getData('text');
                      setPin(pasted.replace(/\D/g, '').slice(0, 8));
                    }}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="6 digit angka"
                    className="w-full h-11 pl-3.5 pr-10 bg-slate-50 border-2 border-slate-300 rounded-xl text-sm font-mono font-black text-slate-800 tracking-[0.2em] focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 cursor-pointer"
                    title={showPin ? 'Sembunyikan PIN' : 'Lihat PIN'}
                  >
                    {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(pin);
                      showToast('PIN Presensi disalin.', 'success');
                    } catch {
                      showToast('Gagal menyalin otomatis.', 'info');
                    }
                  }}
                  title="Salin PIN"
                  className="h-11 w-11 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Copy className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPin(generateSixDigitPin());
                    setShowPin(true);
                  }}
                  title="Buat PIN acak baru"
                  className="h-11 w-11 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                Label Petugas / Catatan (Opsional)
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Contoh: Sekretaris Kelas XI 8"
                className="w-full h-11 px-3.5 bg-slate-50 border-2 border-slate-300 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSave()}
              className="w-full h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-black flex items-center justify-center gap-2 whitespace-nowrap shadow-sm transition-all disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-4 h-4 shrink-0" />
              <span>{isSaving ? 'Menyimpan...' : hasExisting ? 'Simpan Perubahan PIN' : 'Aktifkan & Simpan PIN'}</span>
            </button>
            <button
              type="button"
              disabled={!hasExisting}
              onClick={() => void handleCopyInfo()}
              className="w-full h-11 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 text-xs font-black flex items-center justify-center gap-2 whitespace-nowrap transition-all disabled:opacity-50 cursor-pointer"
            >
              <Copy className="w-4 h-4 shrink-0" />
              <span>Salin Kode &amp; PIN</span>
            </button>
            <button
              type="button"
              disabled={!hasExisting}
              onClick={handleShareWa}
              className="w-full h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 whitespace-nowrap transition-all disabled:opacity-50 cursor-pointer"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>Kirim ke WA Petugas</span>
            </button>
          </div>

          <div className="flex items-start gap-2 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              Presensi yang disimpan siswa otomatis masuk ke akun Anda dengan keterangan <strong>Petugas Presensi</strong>. Anda dapat mengganti PIN atau menonaktifkan akses kapan saja tanpa mengubah password akun utama.
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
