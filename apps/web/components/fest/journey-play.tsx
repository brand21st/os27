"use client";

import type { PublicGame, PublicLocation } from "@engage/flows";
import { CircleCheck, Gift, LocateFixed, MapPin } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useCheckLocation, usePlayGame, useRefreshJourney } from "@/lib/fest/queries";
import { cn } from "@/lib/utils";
import { festError } from "./errors";
import { FestButton } from "./shell";

// Phase 12: games and location checks on the journey card. The prize is drawn on the server
// before anything spins or is scratched; the animation only shows the result.

type Result = { won: boolean; prize: string | null };

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function ResultLine({ result, loseLabel }: { result: Result; loseLabel: string }) {
  return (
    <div
      className="mt-3 flex items-start gap-2 rounded-xl bg-lichen/50 px-4 py-3 text-sm text-forest"
      role="status"
    >
      {result.won ? (
        <Gift className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
      ) : (
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
      )}
      <span>
        {result.won ? (
          <>
            You won <strong>{result.prize}</strong>!
          </>
        ) : (
          loseLabel
        )}{" "}
        Your next step will appear here in a moment.
      </span>
    </div>
  );
}

export function JourneyGame({ campaignId, game }: { campaignId: string; game: PublicGame }) {
  return game.kind === "spin" ? (
    <SpinWheel campaignId={campaignId} game={game} />
  ) : (
    <ScratchCard campaignId={campaignId} game={game} />
  );
}

const SEGMENT_FILLS = ["#173a2a", "#e8a317", "#2f6b47", "#d6e0d0"];
const SEGMENT_TEXT = ["#eef2ea", "#0f241a", "#eef2ea", "#0f241a"];

function SpinWheel({ campaignId, game }: { campaignId: string; game: PublicGame }) {
  const play = usePlayGame(campaignId);
  const refresh = useRefreshJourney(campaignId);
  const [angle, setAngle] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Segments: each prize, then "no prize". Equal sizes: the wheel doesn't show the odds.
  const segments = [...game.prizes, game.loseLabel];
  const size = 360 / segments.length;

  const spin = () => {
    setError(null);
    play.mutate(game.nodeId, {
      onSuccess: (r) => {
        setResult(r);
        const index =
          r.won && r.prize ? Math.max(segments.indexOf(r.prize), 0) : segments.length - 1;
        // Land the middle of the segment under the pointer at the top.
        const target = 360 * 5 + (360 - (index * size + size / 2));
        if (reducedMotion()) {
          setAngle(target);
          setShown(true);
          refresh();
        } else {
          setAngle(target);
        }
      },
      onError: (err) => setError(festError(err)),
    });
  };

  const r = 120;
  const point = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [r + r * Math.cos(rad), r + r * Math.sin(rad)];
  };
  return (
    <div className="mt-3">
      {game.intro ? <p className="text-sm text-forest-ink/80">{game.intro}</p> : null}
      <div className="relative mx-auto mt-3 w-60">
        <div
          className="absolute top-[-6px] left-1/2 z-10 h-0 w-0 -translate-x-1/2 border-x-[10px] border-t-[16px] border-x-transparent border-t-turmeric-deep"
          aria-hidden
        />
        <svg
          viewBox="0 0 240 240"
          className="size-60 drop-shadow-sm"
          style={{
            transform: `rotate(${angle}deg)`,
            transition:
              angle && !reducedMotion()
                ? "transform 4s cubic-bezier(0.17, 0.67, 0.2, 1)"
                : undefined,
          }}
          onTransitionEnd={() => {
            setShown(true);
            refresh();
          }}
          role="img"
          aria-label={`Prize wheel: ${segments.join(", ")}`}
        >
          {segments.map((label, i) => {
            const [x1, y1] = point(i * size);
            const [x2, y2] = point((i + 1) * size);
            const mid = i * size + size / 2;
            const large = size > 180 ? 1 : 0;
            return (
              <g key={i}>
                <path
                  d={
                    segments.length === 1
                      ? `M ${r} 0 A ${r} ${r} 0 1 1 ${r - 0.01} 0 Z`
                      : `M ${r} ${r} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`
                  }
                  fill={SEGMENT_FILLS[i % SEGMENT_FILLS.length]}
                  stroke="#eef2ea"
                  strokeWidth={2}
                />
                <text
                  x={r}
                  y={28}
                  transform={`rotate(${mid} ${r} ${r})`}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={600}
                  fill={SEGMENT_TEXT[i % SEGMENT_TEXT.length]}
                >
                  {label.length > 16 ? `${label.slice(0, 15)}…` : label}
                </text>
              </g>
            );
          })}
          <circle cx={r} cy={r} r={14} fill="#eef2ea" stroke="#173a2a" strokeWidth={3} />
        </svg>
      </div>
      {result && shown ? (
        <ResultLine result={result} loseLabel={game.loseLabel} />
      ) : (
        <FestButton className="mt-4 w-full" disabled={play.isPending || !!result} onClick={spin}>
          {result ? "Spinning…" : play.isPending ? "Drawing…" : "Spin the wheel"}
        </FestButton>
      )}
      {error ? (
        <p className="mt-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ScratchCard({ campaignId, game }: { campaignId: string; game: PublicGame }) {
  const play = usePlayGame(campaignId);
  const refresh = useRefreshJourney(campaignId);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    ctx.fillStyle = "#e8a317";
    ctx.fillRect(0, 0, el.width, el.height);
    ctx.fillStyle = "#0f241a";
    ctx.font = "600 18px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Scratch here", el.width / 2, el.height / 2 + 6);
  }, []);

  const reveal = () => setRevealed(true);
  // Once the card is uncovered and the result is in, the journey moves on.
  const refreshed = useRef(false);
  useEffect(() => {
    if (revealed && result && !refreshed.current) {
      refreshed.current = true;
      refresh();
    }
  }, [revealed, result, refresh]);
  const begin = () => {
    if (started.current) return;
    started.current = true;
    setError(null);
    play.mutate(game.nodeId, {
      onSuccess: setResult,
      onError: (err) => {
        started.current = false;
        setError(festError(err));
      },
    });
  };
  const scratch = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.buttons !== 1 && e.pointerType === "mouse") return;
    begin();
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    const box = el.getBoundingClientRect();
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(
      ((e.clientX - box.left) / box.width) * el.width,
      ((e.clientY - box.top) / box.height) * el.height,
      22,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    // Revealed once about half the card is scratched off (and the result is in).
    const data = ctx.getImageData(0, 0, el.width, el.height).data;
    let clear = 0;
    for (let i = 3; i < data.length; i += 64) if (data[i] === 0) clear++;
    if (result && clear / (data.length / 64) > 0.5) reveal();
  };

  return (
    <div className="mt-3">
      {game.intro ? <p className="text-sm text-forest-ink/80">{game.intro}</p> : null}
      <div className="relative mx-auto mt-3 h-36 w-full max-w-xs overflow-hidden rounded-2xl bg-mist">
        <div
          className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center text-forest"
          aria-hidden={!revealed}
        >
          {result ? (
            result.won ? (
              <>
                <Gift className="size-6 text-moss" aria-hidden />
                <p className="mt-1 font-display text-lg font-extrabold">{result.prize}</p>
              </>
            ) : (
              <p className="font-display text-base font-bold">{game.loseLabel}</p>
            )
          ) : (
            <p className="text-sm text-forest-ink/60">…</p>
          )}
        </div>
        {!revealed ? (
          <canvas
            ref={canvas}
            width={320}
            height={144}
            className="absolute inset-0 size-full touch-none"
            aria-hidden
            onPointerDown={scratch}
            onPointerMove={scratch}
          />
        ) : null}
      </div>
      {revealed && result ? (
        <ResultLine result={result} loseLabel={game.loseLabel} />
      ) : (
        <FestButton
          variant="quiet"
          className="mt-2 w-full"
          disabled={play.isPending}
          onClick={() => {
            begin();
            reveal();
          }}
        >
          {play.isPending ? "Drawing…" : "Reveal without scratching"}
        </FestButton>
      )}
      {revealed && !result && play.isPending ? (
        <p className="mt-2 text-center text-sm text-forest-ink/70" role="status">
          Drawing your card…
        </p>
      ) : null}
      {error ? (
        <p className="mt-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const distance = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);

export function JourneyLocation({
  campaignId,
  location,
}: {
  campaignId: string;
  location: PublicLocation;
}) {
  const check = useCheckLocation(campaignId);
  const [locating, setLocating] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(
    null,
  );
  const supported = typeof navigator !== "undefined" && "geolocation" in navigator;

  const share = () => {
    setMessage(null);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        check.mutate(
          {
            nodeId: location.nodeId,
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy),
          },
          {
            onSuccess: (r) =>
              setMessage(
                r.status === "near"
                  ? { tone: "ok", text: "You're here! Your next step will appear in a moment." }
                  : {
                      tone: "warn",
                      text: `You seem to be about ${distance(r.distance ?? 0)} away. Get within ${distance(location.radiusMeters)} and try again.`,
                    },
              ),
            onError: (err) => setMessage({ tone: "error", text: festError(err) }),
          },
        );
      },
      (err) => {
        setLocating(false);
        setMessage({
          tone: "error",
          text:
            err.code === err.PERMISSION_DENIED
              ? "Location is blocked for this site. Allow it in your browser settings, then try again."
              : "We couldn't get your location. Check that location is on and try again.",
        });
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  };

  return (
    <div className="mt-3 space-y-3">
      {location.intro ? <p className="text-sm text-forest-ink/80">{location.intro}</p> : null}
      <p className="flex items-start gap-1.5 text-xs text-forest-ink/60">
        <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Your position is used once for this check and isn&apos;t stored.
      </p>
      {message?.tone === "ok" ? null : (
        <FestButton
          className="w-full"
          disabled={!supported || locating || check.isPending}
          onClick={share}
        >
          <LocateFixed className="size-4" aria-hidden />
          {locating ? "Finding you…" : check.isPending ? "Checking…" : "Share my location"}
        </FestButton>
      )}
      {!supported ? (
        <p className="text-sm text-red-700">This browser can&apos;t share a location.</p>
      ) : null}
      {message ? (
        <p
          className={cn(
            "rounded-xl px-4 py-3 text-sm",
            message.tone === "ok" && "bg-lichen/50 text-forest",
            message.tone === "warn" && "bg-turmeric/20 text-forest",
            message.tone === "error" && "bg-red-50 text-red-800",
          )}
          role={message.tone === "error" ? "alert" : "status"}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
