"use client";

import QRCode from "qrcode";
import jsQR from "jsqr";
import type { QrDesign, QrEcc } from "./contracts";

/**
 * Visual QR codes: a picture shows through the code. Function patterns (finders, timing,
 * alignment, format) are drawn solid so phones lock on; every data module becomes a small dot
 * in the dark or light colour, fainter over the marked subject so the picture stays visible.
 * Everything is drawn on a canvas in the browser; nothing is uploaded except the saved design.
 */

export const DEFAULT_DESIGN: QrDesign = {
  v: 1,
  format: "card",
  dark: "#111111",
  light: "#ffffff",
  background: "#ffffff",
  image: { zoom: 1, x: 0, y: 0, brightness: 1, contrast: 1, saturation: 1, opacity: 1 },
  subject: {
    shape: "ellipse",
    x: 0,
    y: 0.08,
    w: 0.58,
    h: 0.8,
    soft: 0.35,
    onSubject: 0.4,
    onBackground: 1,
  },
  protection: 0.5,
};

/** Visual codes always use the highest error correction: the picture costs some modules. */
export const DESIGN_ECC: QrEcc = "H";

/** Card output is about 720 px at 1×; the studio offers 1×–8×. */
export const BASE_PX = 720;
export const EXPORT_SCALES = [1, 2, 4, 6, 8] as const;

export interface DesignLayout {
  /** Modules per side of the QR symbol (e.g. 29). */
  modules: number;
  /** Modules of card around the symbol. */
  margin: number;
}

interface Matrix {
  size: number;
  dark: (x: number, y: number) => boolean;
  reserved: (x: number, y: number) => boolean;
}

const matrixCache = new Map<string, Matrix>();

export function qrMatrix(value: string, ecc: QrEcc): Matrix {
  const key = `${ecc}|${value}`;
  const hit = matrixCache.get(key);
  if (hit) return hit;
  const { modules } = QRCode.create(value, { errorCorrectionLevel: ecc });
  const { size, data } = modules;
  const reservedBits = (modules as unknown as { reservedBit: Uint8Array }).reservedBit;
  const m: Matrix = {
    size,
    dark: (x, y) => !!data[y * size + x],
    reserved: (x, y) => !!reservedBits?.[y * size + x],
  };
  if (matrixCache.size > 100) matrixCache.clear();
  matrixCache.set(key, m);
  return m;
}

export function designLayout(value: string, ecc: QrEcc, design: QrDesign): DesignLayout {
  return { modules: qrMatrix(value, ecc).size, margin: design.format === "stamp" ? 6 : 4 };
}

/** Pixel size of an export at `scale` (whole pixels per module, so edges stay crisp). */
export function exportSize(layout: DesignLayout, scale: number) {
  const total = layout.modules + layout.margin * 2;
  return Math.max(1, Math.round((BASE_PX * scale) / total)) * total;
}

function clamp(v: number, lo = 0, hi = 1) {
  return Math.min(hi, Math.max(lo, v));
}

function smoothstep(e0: number, e1: number, x: number) {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6));
  return t * t * (3 - 2 * t);
}

/** 1 inside the subject, 0 outside, soft in between. u, v are 0…1 across the code. */
export function subjectMask(s: QrDesign["subject"], u: number, v: number) {
  if (s.shape === "off") return 0;
  const rx = s.w / 2;
  const ry = s.h / 2;
  const dx = (u - (0.5 + s.x)) / rx;
  const dy = (v - (0.5 + s.y)) / ry;
  const d = s.shape === "ellipse" ? Math.hypot(dx, dy) : Math.max(Math.abs(dx), Math.abs(dy));
  const inner = 1 - clamp(s.soft) * 0.9;
  return 1 - smoothstep(inner, 1, d);
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, a: number) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

export interface RenderOptions {
  value: string;
  ecc: QrEcc;
  design: QrDesign;
  image: HTMLImageElement | ImageBitmap | null;
  /** Canvas side in px. */
  size: number;
  /** Draw the dashed subject outline (preview only). */
  outline?: boolean;
}

/** Draws the full visual code onto `ctx` (which must be `size`×`size`). */
export function renderDesign(ctx: CanvasRenderingContext2D, o: RenderOptions) {
  const { design: d, size: S } = o;
  const m = qrMatrix(o.value, o.ecc);
  const margin = d.format === "stamp" ? 6 : 4;
  const total = m.size + margin * 2;
  const u = S / total;
  const ox = margin * u;
  const qr = m.size * u;

  ctx.save();
  ctx.clearRect(0, 0, S, S);

  // Card or stamp.
  ctx.fillStyle = d.background;
  if (d.format === "stamp") {
    ctx.fillRect(0, 0, S, S);
    ctx.globalCompositeOperation = "destination-out";
    const r = u * 0.75;
    const step = u * 2.4;
    const count = Math.max(4, Math.round(S / step));
    const gap = S / count;
    for (let i = 0; i <= count; i++) {
      const p = i * gap;
      for (const [x, y] of [
        [p, 0],
        [p, S],
        [0, p],
        [S, p],
      ] as const) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalCompositeOperation = "source-over";
    // Inner frame line, like a printed stamp.
    ctx.strokeStyle = rgba(d.dark, 0.18);
    ctx.lineWidth = Math.max(1, u * 0.12);
    ctx.strokeRect(u * 2, u * 2, S - u * 4, S - u * 4);
  } else {
    const radius = u * 1.6;
    ctx.beginPath();
    ctx.roundRect(0, 0, S, S, radius);
    ctx.fill();
  }

  // Picture, cover-fitted to the code area.
  if (o.image) {
    const iw = "naturalWidth" in o.image ? o.image.naturalWidth : o.image.width;
    const ih = "naturalHeight" in o.image ? o.image.naturalHeight : o.image.height;
    if (iw > 0 && ih > 0) {
      const im = d.image;
      const cover = Math.max(qr / iw, qr / ih) * im.zoom;
      const w = iw * cover;
      const h = ih * cover;
      const x = ox + (qr - w) / 2 + ((w - qr) / 2) * im.x;
      const y = ox + (qr - h) / 2 + ((h - qr) / 2) * im.y;
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, ox, qr, qr);
      ctx.clip();
      ctx.globalAlpha = clamp(im.opacity);
      ctx.filter = `brightness(${im.brightness}) contrast(${im.contrast}) saturate(${im.saturation})`;
      ctx.drawImage(o.image, x, y, w, h);
      ctx.restore();
    }
  }

  // Modules.
  const p = clamp(d.protection);
  const dot = u * (0.28 + 0.42 * p);
  const off = (u - dot) / 2;
  for (let y = 0; y < m.size; y++) {
    for (let x = 0; x < m.size; x++) {
      const dark = m.dark(x, y);
      const px = ox + x * u;
      const py = ox + y * u;
      if (m.reserved(x, y)) {
        ctx.fillStyle = dark ? d.dark : d.light;
        // Overlap by a hair so solid patterns have no seams.
        ctx.fillRect(px, py, u + 0.5, u + 0.5);
        continue;
      }
      if (!o.image) {
        // Without a picture, light modules are just the card.
        if (!dark) continue;
      }
      const mask = subjectMask(d.subject, (x + 0.5) / m.size, (y + 0.5) / m.size);
      const strength =
        d.subject.onBackground + (d.subject.onSubject - d.subject.onBackground) * mask;
      const alpha = clamp(strength + (1 - strength) * p * 0.5);
      ctx.fillStyle = rgba(dark ? d.dark : d.light, alpha);
      ctx.fillRect(px + off, py + off, dot, dot);
    }
  }

  if (o.outline && d.subject.shape !== "off") {
    const s = d.subject;
    const cx = ox + qr * (0.5 + s.x);
    const cy = ox + qr * (0.5 + s.y);
    ctx.setLineDash([u * 0.6, u * 0.45]);
    ctx.lineWidth = Math.max(1, u * 0.1);
    ctx.strokeStyle = "rgba(17,17,17,0.75)";
    ctx.beginPath();
    if (s.shape === "ellipse")
      ctx.ellipse(cx, cy, (qr * s.w) / 2, (qr * s.h) / 2, 0, 0, Math.PI * 2);
    else ctx.rect(cx - (qr * s.w) / 2, cy - (qr * s.h) / 2, qr * s.w, qr * s.h);
    ctx.stroke();
  }
  ctx.restore();
}

/** Where the code area sits inside a canvas of side `size`, for dragging the subject. */
export function codeArea(value: string, ecc: QrEcc, design: QrDesign, size: number) {
  const { modules, margin } = designLayout(value, ecc, design);
  const u = size / (modules + margin * 2);
  return { x: margin * u, y: margin * u, size: modules * u };
}

/**
 * Renders at a modest size and reads it back with jsQR. Returns true when the code decodes to
 * `value`. Not a guarantee for print, but it catches designs no phone will read.
 */
export function checkScan(o: Omit<RenderOptions, "size" | "outline">, size = 560) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  // Scanners see a light surface around the card.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);
  const inner = document.createElement("canvas");
  inner.width = inner.height = size;
  const ictx = inner.getContext("2d");
  if (!ictx) return null;
  renderDesign(ictx, { ...o, size });
  ctx.drawImage(inner, 0, 0);
  const { data } = ctx.getImageData(0, 0, size, size);
  const result = jsQR(data, size, size, { inversionAttempts: "dontInvert" });
  return result?.data === o.value;
}

/** Contrast ratio between two colours (WCAG), used to warn about pale dark modules. */
export function contrastRatio(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = hexToRgb(hex).map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Loads a data URL (or any URL) into an image element. */
export function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("That picture couldn’t be read"));
    img.src = src;
  });
}

/**
 * Reads a picked file and downsizes it to at most `max` px on its long side, as a JPEG data
 * URL (or PNG when it has transparency), so a design stays small enough to save.
 */
export async function prepareImage(file: File, max = 900): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file");
  if (file.size > 20 * 1024 * 1024) throw new Error("That picture is over 20 MB");
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const w0 = img.naturalWidth || 1024;
    const h0 = img.naturalHeight || 1024;
    const k = Math.min(1, max / Math.max(w0, h0));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w0 * k));
    canvas.height = Math.max(1, Math.round(h0 * k));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available in this browser");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const transparent =
      file.type === "image/png" || file.type === "image/svg+xml" || file.type === "image/webp"
        ? hasAlpha(ctx, canvas.width, canvas.height)
        : false;
    let out = transparent ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.86);
    // Keep well under the 700 kB limit the API enforces.
    for (let q = 0.78; out.length > 650_000 && q > 0.4; q -= 0.12) {
      out = canvas.toDataURL("image/jpeg", q);
    }
    if (out.length > 650_000) throw new Error("That picture is too detailed. Try a smaller one.");
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function hasAlpha(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const { data } = ctx.getImageData(0, 0, w, h);
  for (let i = 3; i < data.length; i += 16) if (data[i]! < 250) return true;
  return false;
}

/** Renders the design at `scale` and saves it as a PNG. */
export async function downloadDesignPng(
  o: Omit<RenderOptions, "size" | "outline">,
  scale: number,
  fileName: string,
) {
  const layout = designLayout(o.value, o.ecc, o.design);
  const px = exportSize(layout, scale);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available in this browser");
  renderDesign(ctx, { ...o, size: px });
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
  if (!blob) throw new Error("This picture is too large for your browser. Pick a smaller size.");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** PNG data URL of the design, for printing. */
export function designDataUrl(o: Omit<RenderOptions, "size" | "outline">, px = 1200) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available in this browser");
  renderDesign(ctx, { ...o, size: px });
  return canvas.toDataURL("image/png");
}
