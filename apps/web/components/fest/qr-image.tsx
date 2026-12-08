"use client";

import { useMemo } from "react";
import { qrPath } from "@/lib/dashboard/qr-render";

/** A crisp, scannable QR code as inline SVG (dark modules on white with a quiet zone). */
export function QrImage({
  value,
  label,
  className,
}: {
  value: string;
  label: string;
  className?: string;
}) {
  const { size, d } = useMemo(() => qrPath(value, "M"), [value]);
  const margin = 3;
  const full = size + margin * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${full} ${full}`}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width={full} height={full} fill="#ffffff" />
      <path transform={`translate(${margin} ${margin})`} fill="#0f241a" d={d} />
    </svg>
  );
}
