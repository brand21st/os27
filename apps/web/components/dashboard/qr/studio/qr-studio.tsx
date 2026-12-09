"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  Download,
  ImageUp,
  Loader2,
  Pencil,
  RotateCcw,
  Save,
  TriangleAlert,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { slugify, type QrCodeDetail, type QrDesign } from "@/lib/dashboard/contracts";
import {
  checkScan,
  codeArea,
  contrastRatio,
  DEFAULT_DESIGN,
  DESIGN_ECC,
  designLayout,
  downloadDesignPng,
  EXPORT_SCALES,
  exportSize,
  loadImage,
  prepareImage,
  renderDesign,
} from "@/lib/dashboard/qr-design";
import { useQrCode, useUpdateQr } from "@/lib/dashboard/qr-queries";
import { DemoBadge, QueryErrorState } from "../../states";
import { useWorkspace } from "../../workspace-context";
import { EditDestinationDialog } from "../destination-dialog";
import { RenameQrDialog } from "../rename-dialog";
import { QR_TYPES, shortLinkText } from "../shared";
import { BarSlider, ColorField, fmt, Pills, StudioGroup, StudioSection } from "./controls";

type ScanState = "checking" | "ok" | "fail" | "unknown";

export function QrStudio() {
  const { id } = useParams<{ id: string }>();
  const { data: qr, error, isPending, refetch } = useQrCode(id);

  const back = (
    <Link
      href={`/dashboard/qr/${id}`}
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-3.5" /> {qr?.label ?? "QR code"}
    </Link>
  );

  if (isPending) {
    return (
      <div className="space-y-5">
        {back}
        <Skeleton className="h-[640px] rounded-3xl" />
      </div>
    );
  }
  if (error || !qr) {
    return (
      <div className="space-y-5">
        {back}
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/qr-codes/:id"
          onRetry={() => refetch()}
          className="py-16"
        />
      </div>
    );
  }
  // Re-mount when the saved design changes underneath (e.g. after Save), so state starts fresh.
  return (
    <div className="space-y-5">
      {back}
      <Studio key={qr.id} qr={qr} />
    </div>
  );
}

function Studio({ qr }: { qr: QrCodeDetail }) {
  const { demo } = useWorkspace();
  const can = useCanWrite("qr");
  const save = useUpdateQr({ successMessage: (c) => `Design saved for ${c.label}` });

  const [design, setDesign] = useState<QrDesign>(() => qr.design ?? DEFAULT_DESIGN);
  const [imageUrl, setImageUrl] = useState<string | null>(qr.designImage);
  const [loaded, setLoaded] = useState<{ url: string; img: HTMLImageElement } | null>(null);
  const image = imageUrl && loaded?.url === imageUrl ? loaded.img : null;
  const [saved, setSaved] = useState({ design: qr.design, image: qr.designImage });
  const [outline, setOutline] = useState(true);
  const [scale, setScale] = useState<(typeof EXPORT_SCALES)[number]>(4);
  const [scanResult, setScanResult] = useState<{ key: string; state: ScanState } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [editingDest, setEditingDest] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const value = qr.shortUrl;
  const ecc = DESIGN_ECC;
  const layout = designLayout(value, ecc, design);

  const dirty =
    JSON.stringify(design) !== JSON.stringify(saved.design ?? DEFAULT_DESIGN) ||
    imageUrl !== saved.image ||
    saved.design === null;

  // Decode the picture whenever it changes.
  useEffect(() => {
    let live = true;
    if (!imageUrl) return;
    loadImage(imageUrl).then(
      (img) => live && setLoaded({ url: imageUrl, img }),
      () => live && toast.error("That picture couldn’t be read"),
    );
    return () => {
      live = false;
    };
  }, [imageUrl]);

  // Warn before leaving with unsaved work.
  useEffect(() => {
    if (!dirty || saved.design === null) return;
    const onLeave = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [dirty, saved.design]);

  // Scan check, debounced: render small and read it back. "checking" until it matches.
  const scanKey = `${value}|${JSON.stringify(design)}|${image?.src.length ?? 0}|${image?.src.slice(-32) ?? ""}`;
  const scan: ScanState = scanResult?.key === scanKey ? scanResult.state : "checking";
  useEffect(() => {
    const t = setTimeout(() => {
      let state: ScanState;
      try {
        const ok = checkScan({ value, ecc, design, image });
        state = ok === null ? "unknown" : ok ? "ok" : "fail";
      } catch {
        state = "unknown";
      }
      setScanResult({ key: scanKey, state });
    }, 280);
    return () => clearTimeout(t);
  }, [scanKey, value, ecc, design, image]);

  const set = useCallback(<K extends keyof QrDesign>(key: K, v: QrDesign[K]) => {
    setDesign((d) => ({ ...d, [key]: v }));
  }, []);
  const setImg = (patch: Partial<QrDesign["image"]>) =>
    setDesign((d) => ({ ...d, image: { ...d.image, ...patch } }));
  const setSubject = (patch: Partial<QrDesign["subject"]>) =>
    setDesign((d) => ({ ...d, subject: { ...d.subject, ...patch } }));

  async function pickFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      setImageUrl(await prepareImage(file));
      setImg({ zoom: 1, x: 0, y: 0 });
    } catch (e) {
      toast.error("Couldn’t use that picture", {
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  }

  function onSave() {
    save.mutate(
      {
        id: qr.id,
        update: {
          design,
          ecc,
          ...(imageUrl !== saved.image ? { designImage: imageUrl } : {}),
        },
      },
      { onSuccess: () => setSaved({ design, image: imageUrl }) },
    );
  }

  function onRemoveDesign() {
    save.mutate(
      { id: qr.id, update: { design: null, designImage: null, ecc: "M" } },
      {
        onSuccess: () => {
          setSaved({ design: null, image: null });
          setDesign(DEFAULT_DESIGN);
          setImageUrl(null);
        },
      },
    );
  }

  async function onDownload() {
    try {
      await downloadDesignPng(
        { value, ecc, design, image },
        scale,
        `${slugify(qr.label) || "qr"}-${qr.code}@${scale}x.png`,
      );
    } catch (e) {
      toast.error("Download failed", { description: e instanceof Error ? e.message : undefined });
    }
  }

  const lowContrast = contrastRatio(design.dark, design.light) < 3;
  const px = exportSize(layout, scale);

  return (
    <div className="rounded-[28px] bg-studio-page p-2 text-studio-ink sm:p-3">
      <div className="grid overflow-hidden rounded-3xl bg-studio-panel lg:grid-cols-[minmax(300px,360px)_1fr]">
        {/* ---------- Controls ---------- */}
        <aside className="m-2 rounded-2xl bg-studio-side px-5 py-4 lg:max-h-[calc(100dvh-9rem)] lg:overflow-y-auto">
          <h1 className="sr-only">Design {qr.label}</h1>

          <StudioSection index={1} title="Content">
            <div className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium">Name</span>
                <button
                  type="button"
                  onClick={() => setRenaming(true)}
                  disabled={!can.allowed}
                  className="inline-flex items-center gap-1 font-mono text-[11px] tracking-[0.06em] text-studio-muted uppercase hover:text-studio-ink disabled:opacity-50"
                >
                  <Pencil className="size-3" /> Rename
                </button>
              </div>
              <p className="flex h-10 items-center truncate rounded-lg bg-studio-track px-4 text-sm">
                {qr.label}
              </p>

              <div className="flex items-baseline justify-between gap-2 pt-1">
                <span className="text-sm font-medium">Link</span>
                <span className="font-mono text-xs text-studio-muted">
                  {layout.modules}×{layout.modules}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRenaming(true)}
                disabled={!can.allowed}
                title="Change the short link"
                className="flex h-10 w-full items-center gap-2 rounded-lg bg-studio-track px-4 text-left font-mono text-sm hover:bg-studio-fill/60 disabled:cursor-not-allowed"
              >
                <span className="min-w-0 flex-1 truncate">{shortLinkText(qr.shortUrl)}</span>
                <Pencil className="size-3.5 shrink-0 text-studio-muted" />
              </button>
              {qr.previousShortUrls.length > 0 && (
                <p className="text-xs text-studio-muted">
                  Still working:{" "}
                  {qr.previousShortUrls.map((u) => shortLinkText(u).split("/").pop()).join(", ")}
                </p>
              )}

              <div className="flex items-baseline justify-between gap-2 pt-1">
                <span className="text-sm font-medium">Opens</span>
                {qr.type !== "checkpoint" && (
                  <button
                    type="button"
                    onClick={() => setEditingDest(true)}
                    disabled={!can.allowed}
                    className="inline-flex items-center gap-1 font-mono text-[11px] tracking-[0.06em] text-studio-muted uppercase hover:text-studio-ink disabled:opacity-50"
                  >
                    <Pencil className="size-3" /> Change
                  </button>
                )}
              </div>
              <p className="rounded-lg bg-studio-track px-4 py-2.5 text-sm break-all">
                {qr.destination.kind === "default" ? (
                  <>
                    {QR_TYPES[qr.type].lands[0]!.toUpperCase() + QR_TYPES[qr.type].lands.slice(1)}
                  </>
                ) : (
                  <span className="font-mono text-xs">{qr.destination.url}</span>
                )}
              </p>
              <p className="text-xs text-studio-muted">
                The code holds the short link, so you can change where it opens after printing.
              </p>
            </div>
          </StudioSection>

          <StudioSection index={2} title="Image">
            <div
              role="button"
              tabIndex={0}
              aria-label="Choose a picture"
              onClick={() => fileRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                void pickFile(e.dataTransfer.files[0]);
              }}
              className={cn(
                "relative grid cursor-pointer place-items-center gap-1 rounded-xl bg-studio-track px-4 py-8 text-center transition-colors",
                "focus-visible:ring-2 focus-visible:ring-studio-ink/30 focus-visible:outline-none",
                dragOver && "bg-studio-fill",
              )}
            >
              {imageUrl ? (
                <div className="flex w-full items-center gap-3 text-left">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imageUrl} alt="" className="size-14 rounded-lg object-cover" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">Picture added</p>
                    <p className="text-xs text-studio-muted">Click or drop to replace</p>
                  </div>
                  <button
                    type="button"
                    aria-label="Remove image"
                    onClick={(e) => {
                      e.stopPropagation();
                      setImageUrl(null);
                    }}
                    className="grid size-8 place-items-center rounded-full bg-studio-panel hover:bg-studio-fill"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              ) : (
                <>
                  <span className="mb-2 grid size-8 place-items-center rounded-lg bg-studio-panel shadow-sm">
                    {busy ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <ImageUp className="size-4" />
                    )}
                  </span>
                  <span className="text-sm font-medium">Drag an image here</span>
                  <span className="text-sm text-studio-muted">
                    or click to browse · PNG, JPG, SVG…
                  </span>
                </>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => {
                  void pickFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </div>
            <BarSlider
              label="Zoom"
              value={design.image.zoom}
              min={1}
              max={4}
              format={fmt.times}
              onChange={(v) => setImg({ zoom: v })}
              disabled={!imageUrl}
            />
            <BarSlider
              label="Position X"
              value={design.image.x}
              min={-1}
              max={1}
              format={fmt.pct}
              onChange={(v) => setImg({ x: v })}
              disabled={!imageUrl}
            />
            <BarSlider
              label="Position Y"
              value={design.image.y}
              min={-1}
              max={1}
              format={fmt.pct}
              onChange={(v) => setImg({ y: v })}
              disabled={!imageUrl}
            />
            <BarSlider
              label="Brightness"
              value={design.image.brightness}
              min={0}
              max={2}
              format={fmt.times}
              onChange={(v) => setImg({ brightness: v })}
              disabled={!imageUrl}
            />
            <BarSlider
              label="Contrast"
              value={design.image.contrast}
              min={0}
              max={2}
              format={fmt.times}
              onChange={(v) => setImg({ contrast: v })}
              disabled={!imageUrl}
            />
            <BarSlider
              label="Saturation"
              value={design.image.saturation}
              min={0}
              max={2}
              format={fmt.times}
              onChange={(v) => setImg({ saturation: v })}
              disabled={!imageUrl}
            />
            <BarSlider
              label="Opacity"
              value={design.image.opacity}
              min={0}
              max={1}
              format={fmt.pct}
              onChange={(v) => setImg({ opacity: v })}
              disabled={!imageUrl}
            />
          </StudioSection>

          <StudioSection index={3} title="Subject">
            <p className="text-sm text-studio-muted">
              Mark the part of your image that matters most. The dots get lighter there, so it stays
              visible. Drag the outline on the preview to move it.
            </p>
            <StudioGroup label="Area">
              <Pills
                label="Subject area"
                className="flex w-full"
                value={design.subject.shape}
                onChange={(v) => setSubject({ shape: v })}
                options={[
                  { value: "ellipse", label: "Ellipse" },
                  { value: "rect", label: "Rectangle" },
                  { value: "off", label: "Off" },
                ]}
              />
              <label className="flex items-center justify-between gap-2 pt-1 text-sm">
                <span>
                  Show outline{" "}
                  <span className="ml-1 font-mono text-[10px] tracking-[0.06em] text-studio-muted uppercase">
                    Preview only
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={outline}
                  onChange={(e) => setOutline(e.target.checked)}
                  className="size-4 accent-studio-ink"
                />
              </label>
            </StudioGroup>
            {design.subject.shape !== "off" && (
              <>
                <StudioGroup label="Position">
                  <BarSlider
                    label="Horizontal"
                    value={design.subject.x}
                    min={-0.5}
                    max={0.5}
                    format={fmt.pct}
                    onChange={(v) => setSubject({ x: v })}
                  />
                  <BarSlider
                    label="Vertical"
                    value={design.subject.y}
                    min={-0.5}
                    max={0.5}
                    format={fmt.pct}
                    onChange={(v) => setSubject({ y: v })}
                  />
                </StudioGroup>
                <StudioGroup label="Size">
                  <BarSlider
                    label="Width"
                    value={design.subject.w}
                    min={0.05}
                    max={1}
                    format={fmt.pct}
                    onChange={(v) => setSubject({ w: v })}
                  />
                  <BarSlider
                    label="Height"
                    value={design.subject.h}
                    min={0.05}
                    max={1}
                    format={fmt.pct}
                    onChange={(v) => setSubject({ h: v })}
                  />
                  <BarSlider
                    label="Soft edge"
                    value={design.subject.soft}
                    min={0}
                    max={1}
                    format={fmt.pct}
                    onChange={(v) => setSubject({ soft: v })}
                  />
                </StudioGroup>
              </>
            )}
            <StudioGroup label="Dots">
              {design.subject.shape !== "off" && (
                <BarSlider
                  label="On the subject"
                  value={design.subject.onSubject}
                  min={0}
                  max={1}
                  format={fmt.pct}
                  onChange={(v) => setSubject({ onSubject: v })}
                />
              )}
              <BarSlider
                label="On the background"
                value={design.subject.onBackground}
                min={0}
                max={1}
                format={fmt.pct}
                onChange={(v) => setSubject({ onBackground: v })}
              />
              <BarSlider
                label="Scan protection"
                value={design.protection}
                min={0}
                max={1}
                format={fmt.pct}
                onChange={(v) => set("protection", v)}
              />
            </StudioGroup>
          </StudioSection>

          <StudioSection index={4} title="Colours" defaultOpen={false}>
            <ColorField label="Dark dots" value={design.dark} onChange={(v) => set("dark", v)} />
            <ColorField label="Light dots" value={design.light} onChange={(v) => set("light", v)} />
            <ColorField
              label="Card"
              value={design.background}
              onChange={(v) => set("background", v)}
            />
            {lowContrast && (
              <p className="flex gap-1.5 text-xs text-amber-700 dark:text-amber-300">
                <TriangleAlert className="mt-px size-3.5 shrink-0" />
                Dark and light dots are too close. Phones need strong contrast.
              </p>
            )}
            <button
              type="button"
              onClick={() =>
                setDesign((d) => ({
                  ...d,
                  dark: DEFAULT_DESIGN.dark,
                  light: DEFAULT_DESIGN.light,
                  background: DEFAULT_DESIGN.background,
                }))
              }
              className="inline-flex items-center gap-1 pt-1 font-mono text-[11px] tracking-[0.06em] text-studio-muted uppercase hover:text-studio-ink"
            >
              <RotateCcw className="size-3" /> Default colours
            </button>
          </StudioSection>
        </aside>

        {/* ---------- Preview ---------- */}
        <section className="flex min-w-0 flex-col gap-4 p-4 sm:p-6" aria-label="Preview">
          <div className="flex items-center justify-between gap-3">
            <strong className="font-mono text-xs font-normal tracking-[0.06em] uppercase">
              Preview
            </strong>
            <div className="flex items-center gap-2">
              {demo && <DemoBadge />}
              <ScanBadge state={scan} />
            </div>
          </div>

          <Preview
            value={value}
            design={design}
            image={image}
            outline={outline}
            onMoveSubject={(x, y) => setSubject({ x, y })}
          />

          {scan === "fail" && (
            <p className="flex gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              This code is hard to read. Raise Scan protection, raise the dots on the subject, or
              lower the image opacity.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Pills
              label="Format"
              value={design.format}
              onChange={(v) => set("format", v)}
              options={[
                { value: "card", label: "Card" },
                { value: "stamp", label: "Stamp" },
              ]}
            />
            <Pills
              label="PNG size"
              value={scale}
              onChange={setScale}
              options={EXPORT_SCALES.map((s) => ({ value: s, label: `${s}×` }))}
            />
            <span
              className="font-mono text-xs text-studio-muted"
              title="Size of the PNG you will download"
            >
              {px.toLocaleString("en-US")} × {px.toLocaleString("en-US")} px
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-studio-ink px-6 font-mono text-xs tracking-[0.06em] text-studio-panel uppercase hover:opacity-90"
            >
              <Download className="size-3.5" /> Download PNG
            </button>
            <Button
              className="h-10 rounded-full px-5"
              onClick={onSave}
              disabled={!can.allowed || save.isPending || !dirty}
              title={can.allowed ? undefined : can.reason}
            >
              {save.isPending ? <Loader2 className="animate-spin" /> : <Save />}
              {dirty ? "Save design" : "Saved"}
            </Button>
            {saved.design !== null && (
              <Button
                variant="ghost"
                className="h-10 rounded-full"
                onClick={onRemoveDesign}
                disabled={!can.allowed || save.isPending}
              >
                Use plain code
              </Button>
            )}
          </div>
          <p className="text-xs text-studio-muted">
            Always test the printed code with two different phones before printing many copies.
          </p>
        </section>
      </div>

      <RenameQrDialog qr={renaming ? qr : null} onOpenChange={setRenaming} />
      <EditDestinationDialog qr={editingDest ? qr : null} onOpenChange={setEditingDest} />
    </div>
  );
}

function ScanBadge({ state }: { state: ScanState }) {
  const map = {
    checking: { icon: <Loader2 className="size-3 animate-spin" />, text: "Checking", cls: "" },
    ok: {
      icon: <Check className="size-3" />,
      text: "Scans",
      cls: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200",
    },
    fail: {
      icon: <TriangleAlert className="size-3" />,
      text: "Hard to read",
      cls: "bg-amber-500/15 text-amber-900 dark:text-amber-200",
    },
    unknown: { icon: null, text: "Not checked", cls: "" },
  }[state];
  return (
    <span
      role="status"
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full bg-studio-track px-3 font-mono text-[11px] tracking-[0.06em] uppercase",
        map.cls,
      )}
    >
      {map.icon}
      {map.text}
    </span>
  );
}

function Preview({
  value,
  design,
  image,
  outline,
  onMoveSubject,
}: {
  value: string;
  design: QrDesign;
  image: HTMLImageElement | null;
  outline: boolean;
  onMoveSubject: (x: number, y: number) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [side, setSide] = useState(0);
  const drag = useRef<{ x0: number; y0: number; sx: number; sy: number; area: number } | null>(
    null,
  );

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = e!.contentRect.width;
      setSide(Math.min(w, 640));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || side === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = Math.round(side * dpr);
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const raf = requestAnimationFrame(() =>
      renderDesign(ctx, { value, ecc: DESIGN_ECC, design, image, size: px, outline }),
    );
    return () => cancelAnimationFrame(raf);
  }, [side, value, design, image, outline]);

  const movable = design.subject.shape !== "off";
  const area = useMemo(() => codeArea(value, DESIGN_ECC, design, side), [value, design, side]);

  return (
    <div
      ref={wrapRef}
      className="grid w-full place-items-center rounded-2xl bg-studio-side/60 p-4 sm:p-8"
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Preview of your QR code"
        style={{ width: side, height: side, touchAction: movable ? "none" : undefined }}
        className={cn("max-w-full drop-shadow-sm", movable && "cursor-move")}
        onPointerDown={(e) => {
          if (!movable) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x0: e.clientX,
            y0: e.clientY,
            sx: design.subject.x,
            sy: design.subject.y,
            area: area.size || 1,
          };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const clamp = (v: number) => Math.max(-0.5, Math.min(0.5, v));
          onMoveSubject(
            clamp(d.sx + (e.clientX - d.x0) / d.area),
            clamp(d.sy + (e.clientY - d.y0) / d.area),
          );
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      />
    </div>
  );
}
