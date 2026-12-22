import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export interface CopyCodeButtonProps {
  value: string | null | undefined;
  title?: string;
  className?: string;
  iconClassName?: string;
}

export const CopyCodeButton: React.FC<CopyCodeButtonProps> = ({
  value,
  title,
  className = 'p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0 inline-flex items-center justify-center',
  iconClassName = 'w-3.5 h-3.5',
}) => {
  const [copied, setCopied] = useState(false);
  const cleanValue = String(value ?? '').trim();
  if (!cleanValue || cleanValue === '-' || cleanValue === '—') return null;

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(cleanValue);
      } else if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = cleanValue;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={copied ? `Tersalin: ${cleanValue}` : title || `Salin ${cleanValue}`}
      aria-label={title || `Salin ${cleanValue}`}
      className={className}
    >
      {copied ? (
        <Check className={`${iconClassName} text-emerald-600`} />
      ) : (
        <Copy className={iconClassName} />
      )}
    </button>
  );
};
