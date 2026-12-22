/**
 * ThermalMinibarReceiptModal — Modal Cetak Struk Thermal Khusus Minibar
 *
 * Isolated print via React Portal to document.body (#thermal-print-target).
 * Supports 58mm & 80mm thermal printers.
 * Clean, modern layout without signature area.
 */
import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from '../../design-system/Modal';
import { useAuth } from '../auth/AuthContext';
import type { ThermalWidth, PropertyBrandingInfo } from './thermalReceiptTypes';
import ThermalMinibarReceiptContent, { type MinibarReceiptData } from './ThermalMinibarReceiptContent';
import './thermalReceipt.css';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  receipt: MinibarReceiptData;
  property: PropertyBrandingInfo;
}

export default function ThermalMinibarReceiptModal({
  isOpen,
  onClose,
  receipt,
  property,
}: Props) {
  const { user } = useAuth();
  const printedBy = user?.full_name || user?.username || 'Front Office';

  const [width, setWidth] = useState<ThermalWidth>(80);
  const [printedAt, setPrintedAt] = useState<string>(new Date().toISOString());

  // Capture fresh print timestamp on open
  useEffect(() => {
    if (isOpen) {
      setPrintedAt(new Date().toISOString());
    }
  }, [isOpen]);

  // Handle thermal-width CSS property and @media print styling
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
          size: ${width}mm auto;
          margin: 0;
        }
      }
    `;
    return () => {
      document.getElementById('oak-thermal-print-page-style')?.remove();
    };
  }, [isOpen, width]);

  // Clean up global width variable on unmount
  useEffect(() => {
    return () => {
      document.documentElement.style.removeProperty('--thermal-width');
      document.getElementById('oak-thermal-print-page-style')?.remove();
    };
  }, []);

  const handlePrint = useCallback(() => {
    document.documentElement.style.setProperty('--thermal-width', `${width}mm`);
    window.print();
  }, [width]);

  const subtitle = `Kamar ${receipt.roomNumber || '—'} • ${receipt.guestName || 'Tamu Menginap'}`;

  const footer = (
    <div className="flex items-center justify-between w-full">
      <button
        type="button"
        onClick={onClose}
        className="px-4 py-2 text-xs font-semibold text-stone-600 hover:text-stone-900 bg-stone-100 hover:bg-stone-200 rounded-xl transition-colors cursor-pointer"
      >
        Tutup
      </button>

      <button
        type="button"
        onClick={handlePrint}
        className="px-5 py-2 text-xs font-bold text-white bg-emerald-800 hover:bg-emerald-700 rounded-xl shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
      >
        <span>🖨️</span>
        <span>Cetak Struk ({width}mm)</span>
      </button>
    </div>
  );

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Struk Konsumsi Minibar"
        subtitle={subtitle}
        size="md"
        footer={footer}
      >
        <div className="space-y-4">
          {/* Width Selector */}
          <div className="flex items-center justify-between bg-stone-50 border border-stone-200 p-2.5 rounded-xl">
            <span className="text-xs font-bold text-stone-700">Ukuran Lebar Kertas:</span>
            <div className="inline-flex rounded-lg border border-stone-300 p-0.5 bg-white shadow-2xs">
              <button
                type="button"
                onClick={() => setWidth(58)}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-colors cursor-pointer ${
                  width === 58
                    ? 'bg-emerald-800 text-white shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900 hover:bg-stone-100'
                }`}
              >
                58 mm
              </button>
              <button
                type="button"
                onClick={() => setWidth(80)}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-colors cursor-pointer ${
                  width === 80
                    ? 'bg-emerald-800 text-white shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900 hover:bg-stone-100'
                }`}
              >
                80 mm (Standar)
              </button>
            </div>
          </div>

          {/* Receipt Preview Container */}
          <div className="bg-stone-100 border border-stone-300 rounded-2xl p-4 overflow-y-auto max-h-[55vh] flex justify-center shadow-inner">
            <div className="bg-white shadow-md rounded-lg overflow-hidden border border-stone-200">
              <ThermalMinibarReceiptContent
                property={property}
                receipt={receipt}
                width={width}
                printedBy={printedBy}
                printedAt={printedAt}
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* Authoritative Print Root — Rendered via Portal to document.body, visible only in @media print */}
      {isOpen &&
        createPortal(
          <div id="thermal-print-target">
            <ThermalMinibarReceiptContent
              property={property}
              receipt={receipt}
              width={width}
              printedBy={printedBy}
              printedAt={printedAt}
            />
          </div>,
          document.body
        )}
    </>
  );
}
