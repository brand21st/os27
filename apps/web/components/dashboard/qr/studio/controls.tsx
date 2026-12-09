"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "@/lib/utils";

/* Small, studio-only controls: numbered sections, bar sliders and pill toggles. */

export function StudioSection({
  index,
  title,
  defaultOpen = true,
  children,
}: {
  index: number;
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="border-b border-studio-line py-5 first:pt-1 last:border-b-0">
      <h2>
        <button
          type="button"
          className="flex w-full items-center gap-3 text-left font-mono text-xs tracking-[0.06em] uppercase"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="text-studio-muted">{String(index).padStart(2, "0")}</span>
          <span className="flex-1">{title}</span>
          <ChevronDown
            className={cn("size-4 text-studio-muted transition-transform", !open && "-rotate-90")}
          />
        </button>
      </h2>
      <div id={id} hidden={!open} className="mt-4 space-y-2">
        {children}
      </div>
    </section>
  );
}

export function StudioGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2 pt-2">
      <p className="text-sm font-medium">{label}</p>
      {children}
    </div>
  );
}

/** A filled bar with the label inside, driven by a native range input on top. */
export function BarSlider({
  label,
  value,
  min,
  max,
  step = 0.01,
  format,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <label
      className={cn(
        "relative flex h-10 items-center overflow-hidden rounded-lg bg-studio-track text-sm select-none",
        "focus-within:ring-2 focus-within:ring-studio-ink/30",
        disabled && "opacity-50",
      )}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 bg-studio-fill transition-[width] duration-75"
        style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
      />
      <span className="relative flex-1 pl-3 text-studio-ink/80">{label}</span>
      <span className="relative pr-3 font-mono text-xs tabular-nums">{format(value)}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={format(value)}
        onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0 disabled:cursor-not-allowed"
      />
    </label>
  );
}

export function Pills<T extends string | number>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("inline-flex h-10 items-center rounded-full bg-studio-track p-1", className)}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-8 flex-1 rounded-full px-3.5 font-mono text-xs tracking-[0.06em] uppercase transition-colors",
              on
                ? "bg-studio-panel text-studio-ink shadow-sm"
                : "text-studio-muted hover:text-studio-ink",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex h-10 items-center gap-3 rounded-lg bg-studio-track px-3 text-sm">
      <span className="flex-1 text-studio-ink/80">{label}</span>
      <span className="font-mono text-xs uppercase">{value}</span>
      <span
        className="relative size-6 overflow-hidden rounded-md border border-black/10"
        style={{ background: value }}
      >
        <input
          type="color"
          value={value}
          aria-label={label}
          onChange={(e) => onChange(e.target.value.toLowerCase())}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </span>
    </label>
  );
}

export const fmt = {
  times: (v: number) => `${v.toFixed(2)}×`,
  pct: (v: number) => `${Math.round(v * 100)}%`,
};
