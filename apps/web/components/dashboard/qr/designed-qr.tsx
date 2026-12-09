"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { QrDesign, QrEcc } from "@/lib/dashboard/contracts";
import { loadImage, renderDesign } from "@/lib/dashboard/qr-design";

/** A studio design drawn on a canvas, for the detail page. */
export function DesignedQr({
  value,
  ecc,
  design,
  imageUrl,
  className,
  title,
}: {
  value: string;
  ecc: QrEcc;
  design: QrDesign;
  imageUrl: string | null;
  className?: string;
  title?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState<{ url: string; img: HTMLImageElement } | null>(null);
  const image = imageUrl && loaded?.url === imageUrl ? loaded.img : null;

  useEffect(() => {
    let live = true;
    if (!imageUrl) return;
    loadImage(imageUrl).then(
      (img) => live && setLoaded({ url: imageUrl, img }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [imageUrl]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const px = 720;
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext("2d");
    if (ctx) renderDesign(ctx, { value, ecc, design, image, size: px });
  }, [value, ecc, design, image]);

  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={title ?? `QR code for ${value}`}
      className={cn("aspect-square h-auto", className)}
    />
  );
}
