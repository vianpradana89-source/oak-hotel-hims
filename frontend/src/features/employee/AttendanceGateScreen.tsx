import React, { useState, useEffect, useRef } from 'react';
import type { EmployeeAttendanceStatus } from './attendanceTypes';
import { attendanceEligibilityReasonText, isClockInDisabledByServer, normalizeAttendanceStatus } from './attendanceEligibilityUi';
import { authenticatedFetch } from '../../lib/authenticatedFetch';
import {
  EMPLOYEE_UNLINKED_MESSAGE,
  canPermitClockIn,
  formatEmployeeDeptPosition,
  type CanonicalEmployeeIdentity
} from './employeeMobileIdentity';
import {
  ATTENDANCE_CAMERA_COPY,
  applyAttendanceCameraEvent,
  attachStreamToVideo,
  canSubmitAttendanceSelfie,
  createCameraStartGuard,
  isFrontFacingStream,
  stopMediaStream,
  type AttendanceCameraPhase,
  type AttendanceCaptureSource
} from './attendanceCamera';
import './attendanceGate.css';
import {
  Camera,
  MapPin,
  Clock,
  CheckCircle,
  AlertTriangle,
  ShieldCheck,
  RefreshCw,
  UserCheck,
} from 'lucide-react';

interface AttendanceGateScreenProps {
  identity: CanonicalEmployeeIdentity;
  onAttendanceSuccess: () => void;
  onBypassForTesting?: () => void;
}

export const AttendanceGateScreen: React.FC<AttendanceGateScreenProps> = ({
  identity,
  onAttendanceSuccess,
  onBypassForTesting
}) => {
  const employeeName = identity.employeeName;
  const employeeDepartment = identity.departmentName || '';
  const propertyId = identity.propertyId;
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [statusData, setStatusData] = useState<EmployeeAttendanceStatus | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successRecorded, setSuccessRecorded] = useState(false);

  // Live Server / WIB Time simulation
  const [currentTimeWib, setCurrentTimeWib] = useState<string>('');

  // Location state
  const [locationState, setLocationState] = useState<{
    lat: number | null;
    lng: number | null;
    accuracy: number | null;
    loading: boolean;
    error: string | null;
  }>({
    lat: null,
    lng: null,
    accuracy: null,
    loading: true,
    error: null
  });

  // Photo / live-camera state
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [captureSource, setCaptureSource] = useState<AttendanceCaptureSource>(null);
  const [cameraPhase, setCameraPhase] = useState<AttendanceCameraPhase>('requesting');
  const [livePreviewMirrored, setLivePreviewMirrored] = useState(false);
  const [capturedPreviewMirrored, setCapturedPreviewMirrored] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const cameraGuardRef = useRef(createCameraStartGuard());
  const startCameraRef = useRef<() => Promise<void>>(async () => {});

  // Form reason
  const [outsideReason, setOutsideReason] = useState('');

  // Live WIB clock
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const formatted = new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        weekday: 'long',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      }).format(now);
      setCurrentTimeWib(formatted + ' WIB');
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Fetch Attendance Status
  const fetchStatus = async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const url = `/api/attendance/status?property_id=${propertyId}`;
      const res = await authenticatedFetch(url);
      const data = await res.json();
      if (res.ok && data.status === 'OK') {
        setStatusData(normalizeAttendanceStatus(data.data));
        if (data.data.has_checked_in) {
          setSuccessRecorded(true);
        }
      } else {
        setErrorMsg(data.message || 'Gagal memuat status absensi.');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Koneksi ke server gagal.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, [propertyId, identity.employeeId]);

  // Fetch Geolocation
  const requestLocation = () => {
    setLocationState(prev => ({ ...prev, loading: true, error: null }));
    if (!navigator.geolocation) {
      setLocationState({
        lat: null,
        lng: null,
        accuracy: null,
        loading: false,
        error: 'Geolocation tidak didukung oleh browser ini.'
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocationState({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
          loading: false,
          error: null
        });
      },
      (err) => {
        console.warn('Geolocation error:', err);
        setLocationState({
          lat: null,
          lng: null,
          accuracy: null,
          loading: false,
          error: 'Izin GPS ditolak atau sinyal lemah.'
        });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  };

  useEffect(() => {
    requestLocation();
  }, []);

  const clearCapturedPreview = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPhotoBlob(null);
    setPhotoPreviewUrl(null);
    setCaptureSource(null);
    setCapturedPreviewMirrored(false);
  };

  const releaseCameraStream = () => {
    const video = videoRef.current;
    if (video) {
      video.srcObject = null;
    }
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    setLivePreviewMirrored(false);
  };

  const startCamera = async () => {
    const generation = cameraGuardRef.current.next();
    releaseCameraStream();
    setCameraPhase(applyAttendanceCameraEvent(cameraPhase, 'start'));

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraPhase(applyAttendanceCameraEvent('requesting', 'fail'));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
      if (!cameraGuardRef.current.isCurrent(generation)) {
        stopMediaStream(stream);
        return;
      }

      streamRef.current = stream;
      setLivePreviewMirrored(isFrontFacingStream(stream));

      const video = videoRef.current;
      if (!video) {
        stopMediaStream(stream);
        streamRef.current = null;
        setCameraPhase(applyAttendanceCameraEvent('requesting', 'fail'));
        return;
      }

      await attachStreamToVideo(video, stream);
      if (!cameraGuardRef.current.isCurrent(generation)) {
        stopMediaStream(stream);
        return;
      }
      setCameraPhase(applyAttendanceCameraEvent('requesting', 'ready'));
    } catch (err) {
      if (!cameraGuardRef.current.isCurrent(generation)) return;
      console.warn('Camera access error:', err);
      releaseCameraStream();
      setCameraPhase(applyAttendanceCameraEvent('requesting', 'fail'));
    }
  };
  startCameraRef.current = startCamera;

  useEffect(() => {
    return () => {
      cameraGuardRef.current.invalidate();
      releaseCameraStream();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (loading || successRecorded || !canPermitClockIn(identity) || isClockInDisabledByServer(statusData?.attendance_eligibility)) return;
    void startCameraRef.current();
    return () => {
      cameraGuardRef.current.invalidate();
      const video = videoRef.current;
      if (video) video.srcObject = null;
      stopMediaStream(streamRef.current);
      streamRef.current = null;
    };
  }, [loading, successRecorded, identity.employeeId, identity.propertyId, statusData?.attendance_eligibility?.can_clock_in]);

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video || cameraPhase !== 'live') return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      const objectUrl = URL.createObjectURL(blob);
      previewUrlRef.current = objectUrl;
      setPhotoBlob(blob);
      setPhotoPreviewUrl(objectUrl);
      setCaptureSource('live');
      setCapturedPreviewMirrored(livePreviewMirrored);
      cameraGuardRef.current.invalidate();
      releaseCameraStream();
      setCameraPhase(applyAttendanceCameraEvent('live', 'capture'));
    }, 'image/jpeg', 0.85);
  };

  const handleRetake = () => {
    clearCapturedPreview();
    setCameraPhase(applyAttendanceCameraEvent(cameraPhase, 'retake'));
    void startCameraRef.current();
  };

  // Submit Check-In
  const handleCheckIn = async () => {
    if (!identity.employeeId || !identity.employeeName) {
      setErrorMsg(EMPLOYEE_UNLINKED_MESSAGE);
      return;
    }
    if (isClockInDisabledByServer(statusData?.attendance_eligibility)) {
      setErrorMsg(attendanceEligibilityReasonText(statusData?.attendance_eligibility) || 'Clock In tidak tersedia.');
      return;
    }
    try {
      setSubmitting(true);
      setErrorMsg(null);

      const settings = statusData?.settings;
      if (!canSubmitAttendanceSelfie({
        requirePhoto: Boolean(settings?.require_checkin_photo),
        photoBlob,
        captureSource
      })) {
        setErrorMsg('Foto selfie wajah wajib diambil dari kamera langsung sebelum melakukan absensi masuk.');
        setSubmitting(false);
        return;
      }

      const formData = new FormData();
      formData.append('property_id', String(propertyId));
      formData.append('attendance_type', 'CHECK_IN');

      if (locationState.lat !== null && locationState.lng !== null) {
        formData.append('latitude', String(locationState.lat));
        formData.append('longitude', String(locationState.lng));
      }
      if (locationState.accuracy !== null) {
        formData.append('location_accuracy_meters', String(locationState.accuracy));
      }
      if (outsideReason.trim()) {
        formData.append('reason', outsideReason.trim());
      }
      if (photoBlob) {
        formData.append('photo', photoBlob, 'selfie_attendance.jpg');
      }

      const res = await authenticatedFetch('/api/attendance/check-in', {
        method: 'POST',
        body: formData
      });

      const data = await res.json();
      if (res.ok && data.status === 'OK') {
        setSuccessRecorded(true);
        setTimeout(() => {
          onAttendanceSuccess();
        }, 1200);
      } else {
        setErrorMsg(data.message || 'Gagal mengirim absensi.');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Terjadi kesalahan jaringan.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!canPermitClockIn(identity)) {
    return (
      <div className="min-h-screen bg-[#1b4332] text-[#fcfbf7] flex flex-col items-center justify-center p-6 text-center">
        <AlertTriangle className="w-10 h-10 text-[#d4af37] mb-4" />
        <h2 className="text-xl font-serif font-bold text-white mb-2">Identitas Karyawan Tidak Tersedia</h2>
        <p className="text-sm text-[#fcfbf7]/80 max-w-sm">{EMPLOYEE_UNLINKED_MESSAGE}</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#1b4332] text-[#fcfbf7] flex flex-col items-center justify-center p-6">
        <RefreshCw className="w-10 h-10 animate-spin text-[#d4af37] mb-4" />
        <p className="font-serif text-lg tracking-wide">Memverifikasi Gerbang Absensi...</p>
      </div>
    );
  }

  // Already checked in or success
  if (successRecorded) {
    return (
      <div className="min-h-screen bg-[#1b4332] text-[#fcfbf7] flex flex-col items-center justify-center p-6 text-center">
        <div className="w-20 h-20 rounded-full bg-emerald-500/20 border-2 border-emerald-400 flex items-center justify-center mb-6 animate-bounce">
          <CheckCircle className="w-12 h-12 text-emerald-400" />
        </div>
        <h2 className="text-2xl font-serif font-bold text-[#d4af37] mb-2">Absensi Masuk Diterima</h2>
        <p className="text-[#fcfbf7]/90 text-sm max-w-sm mb-6">
          Selamat bertugas, <span className="font-semibold text-white">{employeeName}</span>!<br />
          Departemen: <span className="text-[#d4af37]">{employeeDepartment}</span>
        </p>
        <button
          onClick={onAttendanceSuccess}
          className="w-full max-w-xs py-3.5 px-6 rounded-xl font-bold bg-[#d4af37] text-[#1b4332] hover:bg-[#c49f2f] shadow-lg transition-all active:scale-95"
        >
          Masuk ke Dashboard Tugas
        </button>
      </div>
    );
  }

  return (
    <div className="oak-attendance-gate">
      <div className="oak-attendance-gate__header">
        <div className="oak-attendance-gate__badge">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>OAK HIMS Employee Mobile Portal</span>
        </div>
        <h1 className="oak-attendance-gate__title">Gerbang Absensi Masuk</h1>
        <p className="oak-attendance-gate__subtitle">Verifikasi kehadiran resmi sebelum memulai operasional harian</p>
      </div>

      <div className="oak-attendance-gate__card">
        <div className="oak-attendance-gate__identity">
          <div className="oak-attendance-gate__identity-copy">
            <p className="oak-attendance-gate__name">{employeeName}</p>
            <p className="oak-attendance-gate__dept">{formatEmployeeDeptPosition(identity) || '—'}</p>
          </div>
          <div className="oak-attendance-gate__time">
            <div className="oak-attendance-gate__time-row">
              <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span className="oak-attendance-gate__time-value">{currentTimeWib || 'WIB'}</span>
            </div>
            <p className="oak-attendance-gate__time-label">Waktu Resmi Server Hotel</p>
          </div>
        </div>

        <div className="oak-attendance-gate__gps">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 text-white/90 min-w-0">
              <MapPin className="w-4 h-4 text-[#d4af37] shrink-0" />
              <span className="truncate">Status Lokasi GPS</span>
            </div>
            <button
              type="button"
              onClick={requestLocation}
              className="oak-attendance-gate__gps-refresh text-[11px] text-[#d4af37] hover:underline flex items-center gap-1 shrink-0 px-1"
            >
              <RefreshCw className={`w-3 h-3 ${locationState.loading ? 'animate-spin' : ''}`} />
              Perbarui
            </button>
          </div>
          {locationState.loading ? (
            <p className="mt-1.5 text-[11px] text-white/60">Mencari koordinat lokasi saat ini...</p>
          ) : locationState.error ? (
            <p className="mt-1.5 text-[11px] text-amber-300 flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {locationState.error}
            </p>
          ) : (
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-emerald-300">
              <span className="min-w-0 truncate">Akurasi GPS: ~{locationState.accuracy} meter</span>
              <span className="shrink-0 px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-medium">GPS Terkunci</span>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-white/90">
            Foto Selfie Wajah {statusData?.settings.require_checkin_photo ? '(Wajib)' : '(Opsional)'}
          </label>

          <div className="oak-attendance-gate__selfie">
            <video
              ref={videoRef}
              playsInline
              autoPlay
              muted
              className={[
                livePreviewMirrored ? 'oak-attendance-gate__preview--mirrored' : '',
                cameraPhase === 'captured' ? 'oak-attendance-gate__video--hidden' : ''
              ].filter(Boolean).join(' ') || undefined}
            />

            {cameraPhase === 'captured' && photoPreviewUrl && (
              <img
                src={photoPreviewUrl}
                alt="Selfie preview"
                className={capturedPreviewMirrored ? 'oak-attendance-gate__preview--mirrored' : undefined}
              />
            )}

            {cameraPhase === 'requesting' && (
              <div className="oak-attendance-gate__selfie-overlay" aria-live="polite">
                <RefreshCw className="w-6 h-6 animate-spin text-[#d4af37]" />
                <p className="text-xs text-white/85">{ATTENDANCE_CAMERA_COPY.requesting}</p>
              </div>
            )}

            {(cameraPhase === 'idle' || cameraPhase === 'error') && (
              <div className="oak-attendance-gate__selfie-overlay">
                <div className="w-10 h-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center text-[#d4af37]">
                  <Camera className="w-5 h-5" />
                </div>
                <p className="text-xs text-white/85">
                  {cameraPhase === 'error' ? ATTENDANCE_CAMERA_COPY.error : 'Nyalakan kamera untuk mengambil foto kehadiran'}
                </p>
                <p className="text-[10px] text-white/50">Pastikan wajah terlihat jelas di tempat terang</p>
                <button
                  type="button"
                  onClick={() => { void startCamera(); }}
                  className="oak-attendance-gate__camera-btn py-2 px-4 rounded-xl text-xs font-semibold bg-[#d4af37] text-[#1b4332] hover:bg-[#c49f2f] shadow transition"
                >
                  {ATTENDANCE_CAMERA_COPY.retry}
                </button>
              </div>
            )}

            {cameraPhase === 'live' && (
              <button
                type="button"
                onClick={capturePhoto}
                className="oak-attendance-gate__capture"
              >
                {ATTENDANCE_CAMERA_COPY.capture}
              </button>
            )}

            {cameraPhase === 'captured' && (
              <button
                type="button"
                onClick={handleRetake}
                className="oak-attendance-gate__retake"
              >
                {ATTENDANCE_CAMERA_COPY.retake}
              </button>
            )}
          </div>
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] text-white/70">Catatan / Alasan (Opsional):</label>
          <input
            type="text"
            value={outsideReason}
            onChange={(e) => setOutsideReason(e.target.value)}
            placeholder="Contoh: Tugas luar kota / Sinyal GPS redup"
            className="oak-attendance-gate__notes rounded-xl bg-[#112d22] border border-white/10 text-white placeholder:text-white/30 focus:outline-none focus:border-[#d4af37]"
          />
        </div>

        {attendanceEligibilityReasonText(statusData?.attendance_eligibility) && (
          <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-100 text-xs">
            {attendanceEligibilityReasonText(statusData?.attendance_eligibility)}
          </div>
        )}
        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      <div className="oak-attendance-gate__actions">
        <button
          type="button"
          onClick={handleCheckIn}
          disabled={
            !canPermitClockIn(identity)
            || submitting
            || isClockInDisabledByServer(statusData?.attendance_eligibility)
            || !canSubmitAttendanceSelfie({
              requirePhoto: Boolean(statusData?.settings.require_checkin_photo),
              photoBlob,
              captureSource
            })
          }
          className={`oak-attendance-gate__submit shadow-xl transition-all flex items-center justify-center gap-2 ${
            !canPermitClockIn(identity)
            || submitting
            || isClockInDisabledByServer(statusData?.attendance_eligibility)
            || !canSubmitAttendanceSelfie({
              requirePhoto: Boolean(statusData?.settings.require_checkin_photo),
              photoBlob,
              captureSource
            })
              ? 'bg-white/20 text-white/50 cursor-not-allowed'
              : 'bg-[#d4af37] text-[#1b4332] hover:bg-[#c49f2f] active:scale-[0.98]'
          }`}
        >
          {submitting ? (
            <>
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Memproses Absensi...</span>
            </>
          ) : (
            <>
              <UserCheck className="w-5 h-5" />
              <span>KIRIM ABSENSI MASUK</span>
            </>
          )}
        </button>

        {onBypassForTesting && (
          <button
            type="button"
            onClick={onBypassForTesting}
            className="w-full py-2 text-[11px] text-white/40 hover:text-white/70 transition"
          >
            Mode Pengujian Cepat &rarr; Lewati Gerbang
          </button>
        )}
      </div>
    </div>
  );
};
