import React, { useEffect, useState } from 'react';
import { FileText, Loader2, X } from 'lucide-react';
import { authenticatedFetch } from '../../lib/authenticatedFetch';
import { fetchAuthenticatedBlobObjectUrl } from './securePrivateMedia';

const blobUrlCache = new Map<string, string>();

export interface AttachmentMiniThumbProps {
  /** Remote authenticated endpoint path (e.g. /api/transactions/:txId/attachments/:attId/file) */
  filePath?: string | null;
  /** Local File object (for newly selected files before upload) */
  localFile?: File | null;
  /** MIME type hint */
  mimeType?: string | null;
  /** Short badge label shown below/on the thumbnail (e.g. "Nota 1", "Bukti") */
  badgeLabel?: string | null;
  /** Variant color theme */
  variant?: 'emerald' | 'amber' | 'blue' | 'slate';
  /** Size preset */
  size?: 'sm' | 'md';
  /** Busy/loading state */
  busy?: boolean;
  /** Click handler to open full preview modal */
  onClick?: () => void;
  /** Optional remove handler (renders a small X button in top-right corner) */
  onRemove?: () => void;
  removeDisabled?: boolean;
  title?: string;
}

export const AttachmentMiniThumb: React.FC<AttachmentMiniThumbProps> = ({
  filePath,
  localFile,
  mimeType,
  badgeLabel,
  variant = 'emerald',
  size = 'md',
  busy = false,
  onClick,
  onRemove,
  removeDisabled = false,
  title,
}) => {
  const [srcUrl, setSrcUrl] = useState<string | null>(() =>
    filePath && blobUrlCache.has(filePath) ? blobUrlCache.get(filePath)! : null
  );
  const [loadFailed, setLoadFailed] = useState(false);

  const effectiveMime = String(mimeType || localFile?.type || '').toLowerCase();
  const isPdf = effectiveMime.includes('pdf') || String(filePath || localFile?.name || '').toLowerCase().endsWith('.pdf');

  useEffect(() => {
    setLoadFailed(false);
    if (localFile) {
      if (isPdf) {
        setSrcUrl(null);
        return;
      }
      const objUrl = URL.createObjectURL(localFile);
      setSrcUrl(objUrl);
      return () => {
        URL.revokeObjectURL(objUrl);
      };
    }

    if (!filePath || isPdf) {
      setSrcUrl(null);
      return;
    }

    const cached = blobUrlCache.get(filePath);
    if (cached) {
      setSrcUrl(cached);
      return;
    }

    let cancelled = false;
    fetchAuthenticatedBlobObjectUrl(filePath, authenticatedFetch)
      .then((url) => {
        blobUrlCache.set(filePath, url);
        if (!cancelled) setSrcUrl(url);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [filePath, localFile, isPdf]);

  const boxSizeClass = size === 'sm' ? 'w-9 h-9' : 'w-11 h-11';
  const borderClass =
    variant === 'amber'
      ? 'border-amber-300 hover:border-amber-500 bg-amber-50/60'
      : variant === 'blue'
      ? 'border-blue-300 hover:border-blue-500 bg-blue-50/60'
      : variant === 'slate'
      ? 'border-slate-300 hover:border-slate-500 bg-slate-50'
      : 'border-emerald-300 hover:border-emerald-600 bg-emerald-50/50';

  const badgeBgClass =
    variant === 'amber'
      ? 'bg-amber-800/85 text-white'
      : variant === 'blue'
      ? 'bg-blue-800/85 text-white'
      : variant === 'slate'
      ? 'bg-slate-800/85 text-white'
      : 'bg-[#1b4332]/85 text-white';

  return (
    <div className="relative inline-flex group shrink-0">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (onClick) onClick();
        }}
        disabled={busy}
        title={title || badgeLabel || 'Klik untuk memperbesar'}
        className={`relative ${boxSizeClass} rounded-lg border ${borderClass} overflow-hidden flex items-center justify-center shadow-2xs transition-all cursor-pointer focus:outline-none`}
      >
        {busy ? (
          <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
        ) : srcUrl && !loadFailed && !isPdf ? (
          <img
            src={srcUrl}
            alt={badgeLabel || 'Lampiran'}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
            onError={() => setLoadFailed(true)}
          />
        ) : (
          <FileText className="w-4 h-4 text-slate-500" />
        )}

        {badgeLabel && (
          <span
            className={`absolute inset-x-0 bottom-0 px-0.5 py-[1px] text-[8px] font-bold leading-tight text-center truncate ${badgeBgClass}`}
          >
            {badgeLabel}
          </span>
        )}
      </button>

      {onRemove && (
        <button
          type="button"
          disabled={removeDisabled}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          title="Hapus lampiran ini"
          className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center shadow-xs cursor-pointer transition-transform hover:scale-110 disabled:opacity-50"
        >
          <X className="w-2.5 h-2.5" />
        </button>
      )}
    </div>
  );
};
