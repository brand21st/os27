"use client";

import QRCode from "qrcode";
import type { QrCodeSummary, QrEcc } from "./contracts";
import { slugify } from "./contracts";

/** Quiet zone in modules. The QR spec asks for 4; 2 is enough for screen previews. */
export const PRINT_MARGIN = 4;

const cache = new Map<string, { size: number; d: string }>();

/** Encodes `value` and returns the module grid as one SVG path (1 unit per module). */
export function qrPath(value: string, ecc: QrEcc) {
  const key = `${ecc}|${value}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const { modules } = QRCode.create(value, { errorCorrectionLevel: ecc });
  const { size, data } = modules;
  let d = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (data[y * size + x]) d += `M${x} ${y}h1v1h-1z`;
    }
  }
  const out = { size, d };
  if (cache.size > 500) cache.clear();
  cache.set(key, out);
  return out;
}

export function qrSvgString(
  value: string,
  { color, ecc, margin = PRINT_MARGIN }: { color: string; ecc: QrEcc; margin?: number },
) {
  const { size, d } = qrPath(value, ecc);
  const full = size + margin * 2;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges">` +
    `<rect width="${full}" height="${full}" fill="#ffffff"/>` +
    `<path transform="translate(${margin} ${margin})" fill="${escapeAttr(color)}" d="${d}"/>` +
    `</svg>`
  );
}

function fileBase(qr: QrCodeSummary) {
  return `${slugify(qr.label) || "qr"}-${qr.code}`;
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadQrSvg(qr: QrCodeSummary) {
  const svg = qrSvgString(qr.shortUrl, qr.style);
  save(new Blob([svg], { type: "image/svg+xml" }), `${fileBase(qr)}.svg`);
}

/** Renders at 1024px (≈ 8.7 cm at 300 dpi), crisp module edges. */
export function downloadQrPng(qr: QrCodeSummary, px = 1024) {
  const { size, data } = QRCode.create(qr.shortUrl, { errorCorrectionLevel: qr.style.ecc }).modules;
  const full = size + PRINT_MARGIN * 2;
  const scale = Math.floor(px / full);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = full * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available in this browser");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = qr.style.color;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (data[y * size + x]) {
        ctx.fillRect((x + PRINT_MARGIN) * scale, (y + PRINT_MARGIN) * scale, scale, scale);
      }
    }
  }
  canvas.toBlob((blob) => blob && save(blob, `${fileBase(qr)}.png`), "image/png");
}

function escapeHtml(s: string) {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}
const escapeAttr = escapeHtml;

function contextLine(qr: QrCodeSummary) {
  return [qr.campaign?.name, qr.checkpointName ?? qr.location?.name ?? qr.business?.name]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Prints one or many codes from a hidden iframe, so the dashboard layout never leaks into
 * the printout and no pop-up window is needed. A single code prints large; many print as a
 * 3-column sheet of cut-out cards.
 */
export function printQrCodes(codes: QrCodeSummary[], images: Record<string, string> = {}) {
  if (codes.length === 0) return;
  const single = codes.length === 1;
  const cards = codes
    .map(
      (qr) => `
      <figure class="card">
        ${images[qr.id] ? `<img src="${escapeAttr(images[qr.id]!)}" alt="">` : qrSvgString(qr.shortUrl, qr.style)}
        <figcaption>
          <strong>${escapeHtml(qr.label)}</strong>
          ${contextLine(qr) ? `<span>${escapeHtml(contextLine(qr))}</span>` : ""}
          ${qr.couponCode ? `<span>Coupon ${escapeHtml(qr.couponCode)}</span>` : ""}
          <code>${escapeHtml(qr.shortUrl.replace(/^https?:\/\//, ""))}</code>
        </figcaption>
      </figure>`,
    )
    .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>QR codes</title>
    <style>
      @page { margin: 12mm; }
      * { box-sizing: border-box; }
      body { margin: 0; font-family: system-ui, sans-serif; color: #111; }
      .grid { display: grid; grid-template-columns: repeat(${single ? 1 : 3}, 1fr); gap: 8mm; }
      .card { margin: 0; padding: 6mm; border: 1px dashed #bbb; border-radius: 3mm;
              text-align: center; break-inside: avoid; ${single ? "max-width: 120mm; margin: 20mm auto;" : ""} }
      .card svg, .card img { width: 100%; height: auto; display: block; }
      figcaption { display: grid; gap: 1mm; margin-top: 3mm; font-size: ${single ? "14pt" : "9pt"}; }
      figcaption span { color: #555; }
      code { font-size: ${single ? "11pt" : "8pt"}; color: #555; }
    </style></head><body><div class="grid">${cards}</div></body></html>`;

  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    throw new Error("Printing is not available in this browser");
  }
  doc.open();
  doc.write(html);
  doc.close();
  win.addEventListener("afterprint", () => frame.remove(), { once: true });
  setTimeout(() => {
    win.focus();
    win.print();
  }, 50);
}
