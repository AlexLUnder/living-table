import React, { useMemo } from 'react';
import { encodeQr, qrPathData } from '../qr';

interface QrCodeProps {
  /** Text to encode (an invite link). */
  value: string;
  /** Accessible label. */
  label: string;
  className?: string;
  /** Shown instead of the code when the text does not fit in a QR code. */
  tooLongText: string;
}

/** QR code drawn as inline SVG, generated locally (no image URL, no network). Dark on white with a quiet zone. */
export const QrCode: React.FC<QrCodeProps> = ({ value, label, className, tooLongText }) => {
  const qr = useMemo(() => encodeQr(value), [value]);
  if (!qr) {
    return <div className={`text-[11px] text-rose-300 ${className ?? ''}`}>{tooLongText}</div>;
  }
  const quiet = 4;
  const dim = qr.size + quiet * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${dim} ${dim}`}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width={dim} height={dim} fill="#ffffff" />
      <path d={qrPathData(qr, quiet)} fill="#000000" />
    </svg>
  );
};
