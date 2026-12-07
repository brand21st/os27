import { cn } from "@/lib/utils";

function initials(name: string) {
  const words = name
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .split(/\s+/)
    .filter(Boolean);
  return (
    words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? "?").slice(0, 2)
  ).toUpperCase();
}

/** Deterministic small tilt so stamps look hand-pressed but don't jump between renders. */
function tilt(seed: string) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return ((Math.abs(h) % 17) - 8) * 1; // -8° … 8°
}

/**
 * A passport stamp for one stall. Empty: a dashed ring with the stall's initials.
 * Stamped: a turmeric ink ring with the date, pressed at a slight angle.
 */
export function Stamp({
  name,
  stamped,
  date,
  fresh = false,
  size = 88,
}: {
  name: string;
  stamped: boolean;
  date?: string;
  fresh?: boolean;
  size?: number;
}) {
  const label = initials(name);
  const angle = tilt(name);
  if (!stamped) {
    return (
      <div
        aria-hidden
        style={{ width: size, height: size }}
        className="grid place-items-center rounded-full border-2 border-dashed border-lichen font-display text-xl font-bold text-forest/35"
      >
        {label}
      </div>
    );
  }
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 100 100"
      style={{ transform: `rotate(${angle}deg)` }}
      className={cn("text-turmeric-deep", fresh && "fest-stamp-press")}
    >
      <defs>
        <path id={`arc-${label}-${angle}`} d="M 18 50 A 32 32 0 1 1 82 50" />
      </defs>
      <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="4" />
      <circle cx="50" cy="50" r="39" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="50" cy="50" r="30" fill="var(--color-turmeric)" fillOpacity="0.18" />
      <text
        x="50"
        y="57"
        textAnchor="middle"
        fill="currentColor"
        style={{ font: "800 22px var(--font-display)" }}
      >
        {label}
      </text>
      {date ? (
        <text
          fill="currentColor"
          style={{ font: "700 8.5px var(--font-display)", letterSpacing: 1 }}
        >
          <textPath href={`#arc-${label}-${angle}`} startOffset="50%" textAnchor="middle">
            {date}
          </textPath>
        </text>
      ) : null}
    </svg>
  );
}
