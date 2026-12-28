/**
 * PosThermalReceiptModal — Preview + Print modal untuk POS receipt authoritative.
 *
 * Data source: fetchPosReceipt (single GET, no mutation).
 * Print isolation: React Portal → #thermal-print-target on document.body,
 *   hidden on screen, visible only during @media print (existing CSS).
 *
 * Lifecycle:
 *   - When isOpen flips to true (or orderId/propertyId changes while open):
 *     fetch authoritative receipt via fetchPosReceipt.
 *   - Stale guard: a monotonically-increasing request sequence number is
 *     captured at fetch time. If the component unmounts, orderId/propertyId
 *     changes, or modal closes before the response arrives, the stale result
 *     is silently discarded.
 *   - printedAt is captured ONCE per successful fetch for this modal session;
 *     a subsequent re-open produces a fresh timestamp.
 *   - Print: sets --thermal-width CSS var → window.print(). No popup.
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from '../../design-system/Modal';
import { useAuth } from '../auth/AuthContext';
import { fetchPosReceipt } from '../pos/posReceiptApi';
import type { PosReceiptData } from '../pos/posReceiptTypes';
import { formatPosOrderDisplayRef } from '../pos/posFormatUtils';
import { buildPosReceiptWhatsAppUrl } from '../pos/posReceiptWhatsApp';
import type { ThermalWidth } from './thermalReceiptTypes';
import PosThermalReceiptContent from './PosThermalReceiptContent';
import './thermalReceipt.css';

// ── Props ─────────────────────────────────────────────────────────────────

interface PosThermalReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  orderId: number;
  propertyId: number;
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
}

// ── Component ─────────────────────────────────────────────────────────────

export default function PosThermalReceiptModal({
  isOpen,
  onClose,
  orderId,
  propertyId,
  authFetch,
}: PosThermalReceiptModalProps) {
  const { user } = useAuth();
  const printedBy = user?.full_name || user?.username || 'Staff';

  // ── State ───────────────────────────────────────────────────────────
  const [width, setWidth] = useState<ThermalWidth>(80);
  const [receipt, setReceipt] = useState<PosReceiptData | null>(null);
  const [printedAt, setPrintedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Communication settings (runtime config for WhatsApp intro/closing).
  // Default: enabled, no custom intro/closing — mirrors the backend default
  // when no row exists in property_pos_communication_settings.
  const [commSettingsState, setCommSettings] = useState({
    whatsapp_enabled: true,
    whatsapp_intro_message: null as string | null,
    whatsapp_closing_message: null as string | null,
  });

  // ── Stale-request guard ─────────────────────────────────────────────
  // Monotonically increasing sequence. Each fetch captures the current seq;
  // when the promise resolves, only apply state if seq still matches.
  const seqRef = useRef(0);
  // Track the last fetched keys so we don't re-fetch on re-render with same keys
  const fetchedKeyRef = useRef<string | null>(null);
  const authFetchRef = useRef(authFetch);
  authFetchRef.current = authFetch;

  // Unmount safety: invalidate any in-flight fetch and clean the global
  // print-width variable even if the parent removes this component directly.
  useEffect(() => {
    return () => {
      seqRef.current += 1;
      document.documentElement.style.removeProperty('--thermal-width');
      document.getElementById('oak-thermal-print-page-style')?.remove();
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      document.getElementById('oak-thermal-print-page-style')?.remove();
      return;
    }
    document.documentElement.style.setProperty('--thermal-width', `${width}mm`);
    let styleEl = document.getElementById('oak-thermal-print-page-style') as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'oak-thermal-print-page-style';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `
      @media print {
        @page {
          size: ${width}mm auto !important;
          margin: 0mm !important;
        }
        html, body {
          width: ${width}mm !important;
          min-width: ${width}mm !important;
          max-width: ${width}mm !important;
          height: auto !important;
          min-height: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #fff !important;
          overflow: visible !important;
        }
        body > *:not(#thermal-print-target) {
          display: none !important;
        }
        #thermal-print-target {
          display: block !important;
          position: static !important;
          width: 100% !important;
          max-width: ${width}mm !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #fff !important;
          visibility: visible !important;
        }
        #thermal-print-target, #thermal-print-target * {
          visibility: visible !important;
        }
        #thermal-print-target .thermal-receipt {
          width: 100% !important;
          max-width: ${width}mm !important;
          margin: 0 !important;
          padding: 2mm 2.5mm !important;
          box-sizing: border-box !important;
        }
      }
    `;
  }, [isOpen, width]);

  // ── Fetch on open / orderId / propertyId change ────────────────────
  useEffect(() => {
    if (!isOpen) {
      // Reset when closed — fresh state next time
      setReceipt(null);
      setPrintedAt(null);
      setError(null);
      setLoading(false);
      setCommSettings({
        whatsapp_enabled: true,
        whatsapp_intro_message: null,
        whatsapp_closing_message: null,
      });
      fetchedKeyRef.current = null;
      seqRef.current += 1; // invalidate any in-flight requests
      document.documentElement.style.removeProperty('--thermal-width');
      return;
    }

    const key = `${orderId}:${propertyId}`;
    if (fetchedKeyRef.current === key && receipt !== null) {
      // Already fetched this key for this open session — skip
      return;
    }

    const mySeq = ++seqRef.current;
    setLoading(true);
    setError(null);
    fetchedKeyRef.current = key;

    const timeoutId = window.setTimeout(() => {
      if (mySeq !== seqRef.current) return;
      seqRef.current += 1;
      setLoading(false);
      setReceipt(null);
      setPrintedAt(null);
      setError('Waktu pemuatan struk habis (koneksi lambat). Silakan klik Coba Lagi.');
    }, 15000);

    fetchPosReceipt(orderId, propertyId, authFetchRef.current)
      .then((data) => {
        window.clearTimeout(timeoutId);
        // Stale guard: discard if a newer request superseded this one
        if (mySeq !== seqRef.current) return;
        setReceipt(data);
        setPrintedAt(new Date().toISOString());
      })
      .catch((err: unknown) => {
        window.clearTimeout(timeoutId);
        if (mySeq !== seqRef.current) return;
        setReceipt(null);
        setPrintedAt(null);
        setError(
          err instanceof Error ? err.message : 'Gagal memuat struk POS',
        );
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
        if (mySeq === seqRef.current) setLoading(false);
      });
  }, [isOpen, orderId, propertyId]);

  // ── Communication settings fetch (independent of receipt fetch) ──────────
  // Fires in parallel with the receipt fetch on open / propertyId change.
  // Failure (403/404/500/network/invalid payload) → keep default
  // whatsapp_enabled=true so the button stays functional (fail-open).
  // Only a valid 200 with whatsapp_enabled=false disables the button.
  const commSeqRef = useRef(0);
  useEffect(() => {
    if (!isOpen || !propertyId) {
      commSeqRef.current += 1; // invalidate
      return;
    }

    const mySeq = ++commSeqRef.current;
    let cancelled = false;

    authFetchRef.current(`/api/pos/communication-settings?property_id=${propertyId}`)
      .then((res) => {
        if (cancelled || mySeq !== commSeqRef.current) return;
        if (!res.ok) {
          // 401: auth layer handles; 403/404/500: log + fallback default
          console.warn(
            '[PosThermalReceiptModal] comm settings fetch failed:',
            res.status,
          );
          return;
        }
        return res.json().then((json: Record<string, unknown>) => {
          if (cancelled || mySeq !== commSeqRef.current) return;
          // Validate shape: only apply if all three fields have correct types
          const data = json?.data as Record<string, unknown> | null | undefined;
          if (data === null || data === undefined || typeof data !== 'object') return;
          const enabled = data.whatsapp_enabled;
          const intro = data.whatsapp_intro_message;
          const closing = data.whatsapp_closing_message;
          const validShape =
            typeof enabled === 'boolean' &&
            (intro === null || typeof intro === 'string') &&
            (closing === null || typeof closing === 'string');
          if (validShape) {
            setCommSettings({
              whatsapp_enabled: enabled,
              whatsapp_intro_message: intro,
              whatsapp_closing_message: closing,
            });
          } else {
            console.warn(
              '[PosThermalReceiptModal] comm settings payload invalid, using defaults',
            );
          }
        });
      })
      .catch((err: unknown) => {
        // Network error — fail-open: keep whatsapp_enabled=true
        if (cancelled || mySeq !== commSeqRef.current) return;
        console.warn(
          '[PosThermalReceiptModal] comm settings network error:',
          err instanceof Error ? err.message : err,
        );
      });

    return () => {
      cancelled = true;
      commSeqRef.current += 1;
    };
  }, [isOpen, propertyId]);

  // ── Handlers ──────────────────────────────────────────────────────────

  const handlePrint = useCallback(() => {
    document.documentElement.style.setProperty('--thermal-width', `${width}mm`);
    window.print();
  }, [width]);

  const handleClose = useCallback(() => {
    seqRef.current += 1; // invalidate in-flight
    onClose();
  }, [onClose]);

  const canPrint =
    !loading && !error && receipt !== null && printedAt !== null;

  // WhatsApp: nomor HANYA dari receipt.order.guest_phone (via helper).
  // URL dihitung saat receipt valid; null jika nomor tidak ada/tidak valid.
  //
  // Intro/closing custom diambil dari communication settings (GET runtime
  // config). Bila fetch gagal (403/404/500/network), fallback ke default
  // runtime: whatsapp_enabled=true, intro=null, closing=null (fail-open).
  // Hanya respons valid dengan whatsapp_enabled=false yang me-disable tombol.
  const commSettings = commSettingsState;
  const whatsappOptions = {
    intro: commSettings.whatsapp_intro_message,
    closing: commSettings.whatsapp_closing_message,
  };
  const whatsappUrl =
    receipt !== null && !loading && !error
      ? buildPosReceiptWhatsAppUrl(receipt, whatsappOptions)
      : null;
  const canWhatsApp = whatsappUrl !== null && commSettings.whatsapp_enabled;

  const whatsappTooltip = !canWhatsApp
    ? !commSettings.whatsapp_enabled
      ? 'Pengiriman WhatsApp dinonaktifkan dari Pengaturan POS'
      : 'Nomor WhatsApp pelanggan tidak tersedia atau tidak valid'
    : 'Kirim struk ke WhatsApp tamu';

  const handleWhatsApp = useCallback(() => {
    if (whatsappUrl && canWhatsApp) {
      window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
    }
  }, [whatsappUrl, canWhatsApp]);

  // ── Render ───────────────────────────────────────────────────────────

  if (!isOpen) return null;

  const subtitle = receipt
    ? `No. Order: ${receipt.order.id ? formatPosOrderDisplayRef(receipt.order.id) : receipt.order.order_number}`
    : undefined;

  const footer = (
    <div className="three-actions">
      <button
        type="button"
        onClick={handleClose}
        className="three-btn-secondary"
      >
        Tutup
      </button>
      <button
        type="button"
        onClick={handleWhatsApp}
        className="three-btn-secondary"
        disabled={!canWhatsApp}
        title={whatsappTooltip}
      >
        WhatsApp
      </button>
      <button
        type="button"
        onClick={handlePrint}
        className="three-btn-primary"
        disabled={!canPrint}
      >
        Cetak
      </button>
    </div>
  );

  // ── Portal print content ──────────────────────────────────────────────
  // Rendered to document.body, hidden on screen, visible in @media print.
  const printPortalContent = canPrint && receipt && printedAt ? (
    <div id="thermal-print-target" className="thermal-print-root">
      <PosThermalReceiptContent
        receipt={receipt}
        width={width}
        printedBy={printedBy}
        printedAt={printedAt}
      />
    </div>
  ) : null;

  return (
    <>
      {/* Screen preview modal */}
      <Modal
        isOpen={isOpen}
        onClose={handleClose}
        title="Struk POS"
        subtitle={subtitle}
        size="md"
        footer={footer}
      >
        {/* Width selector */}
        <div className="three-width-selector">
          <span className="three-width-label">Ukuran Kertas:</span>
          <span className="three-width-segment">
            <button
              type="button"
              className={`three-width-btn${width === 58 ? ' three-width-btn--active' : ''}`}
              onClick={() => setWidth(58)}
            >
              58mm
            </button>
            <button
              type="button"
              className={`three-width-btn${width === 80 ? ' three-width-btn--active' : ''}`}
              onClick={() => setWidth(80)}
            >
              80mm
            </button>
          </span>
        </div>

        {/* Loading */}
        {loading && (
          <div className="three-loading">
            <span>Memuat struk POS…</span>
          </div>
        )}

        {/* Error */}
        {!loading && error && (
          <div className="three-error">
            <span>⚠️ {error}</span>
            <button
              type="button"
              onClick={handleClose}
              className="three-btn-secondary"
            >
              Tutup
            </button>
          </div>
        )}

        {/* Retry */}
        {!loading && error && (
          <div style={{ textAlign: 'center', marginTop: 12 }}>
            <button
              type="button"
              className="three-btn-secondary"
              onClick={() => {
                fetchedKeyRef.current = null;
                setReceipt(null);
                setPrintedAt(null);
                setError(null);
                setLoading(true);
                const mySeq = ++seqRef.current;
                const retryTimeoutId = window.setTimeout(() => {
                  if (mySeq !== seqRef.current) return;
                  seqRef.current += 1;
                  setLoading(false);
                  setReceipt(null);
                  setPrintedAt(null);
                  setError('Waktu pemuatan struk habis (koneksi lambat). Silakan klik Coba Lagi.');
                }, 15000);
                fetchPosReceipt(orderId, propertyId, authFetchRef.current)
                  .then((data) => {
                    window.clearTimeout(retryTimeoutId);
                    if (mySeq !== seqRef.current) return;
                    setReceipt(data);
                    setPrintedAt(new Date().toISOString());
                  })
                  .catch((err: unknown) => {
                    window.clearTimeout(retryTimeoutId);
                    if (mySeq !== seqRef.current) return;
                    setReceipt(null);
                    setPrintedAt(null);
                    setError(
                      err instanceof Error ? err.message : 'Gagal memuat struk POS',
                    );
                  })
                  .finally(() => {
                    window.clearTimeout(retryTimeoutId);
                    if (mySeq === seqRef.current) setLoading(false);
                  });
              }}
            >
              Coba Lagi
            </button>
          </div>
        )}

        {/* Receipt preview — NO print ID here; print root is the portal */}
        {!loading && !error && receipt && printedAt && (
          <div className="three-preview-container">
            <div className="three-preview-label">Preview Struk</div>
            <div className="three-preview-wrap">
              <PosThermalReceiptContent
                receipt={receipt}
                width={width}
                printedBy={printedBy}
                printedAt={printedAt}
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Print portal: separate root attached to document.body.
          Hidden on screen (display:none by CSS). Visible only during @media print. */}
      {printPortalContent &&
        createPortal(printPortalContent, document.body)}
    </>
  );
}
