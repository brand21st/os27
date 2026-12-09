"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { FestivalPin } from "@/lib/dashboard/contracts";

/**
 * Free OpenStreetMap vector tiles from OpenFreeMap: no API key, no usage limits,
 * and full street detail for Indian towns. Attribution comes from the style.
 */
const STYLE = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
} as const;

function subscribeTheme(cb: () => void) {
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => obs.disconnect();
}

function useDocumentTheme(): "light" | "dark" {
  return useSyncExternalStore(
    subscribeTheme,
    () => (document.documentElement.classList.contains("dark") ? "dark" : "light"),
    () => "light",
  );
}

function pinElement(p: FestivalPin, on: boolean, dim: boolean, onSelect: (id: string) => void) {
  const cps = p.checkpoints.length;
  const el = document.createElement("button");
  el.type = "button";
  el.setAttribute("aria-pressed", String(on));
  el.setAttribute("aria-label", `${p.name}, ${cps} checkpoint${cps === 1 ? "" : "s"}`);
  el.title = p.name;
  el.className = [
    "flex items-center justify-center rounded-full border-2 border-background font-semibold shadow-md",
    "text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
    cps ? "size-6 bg-primary text-primary-foreground" : "size-4 bg-muted-foreground",
    on ? "ring-4 ring-primary/30" : "",
    dim ? "opacity-35" : "",
  ].join(" ");
  if (cps) el.textContent = String(cps);
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    onSelect(p.locationId);
  });
  return el;
}

export function StreetMap({
  pins,
  selected,
  onSelect,
  scope,
}: {
  pins: FestivalPin[];
  selected: string | null;
  onSelect: (id: string) => void;
  scope: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const lib = useRef<typeof import("maplibre-gl") | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const theme = useDocumentTheme();
  const themeAtMount = useRef(theme);

  // Create the map once; maplibre touches `window`, so load it on the client only.
  useEffect(() => {
    let cancelled = false;
    import("maplibre-gl")
      .then((ml) => {
        if (cancelled || !box.current) return;
        lib.current = ml;
        const m = new ml.Map({
          container: box.current,
          style: STYLE[themeAtMount.current],
          center: [78.9629, 22.5937], // India, until the pins fit the view
          zoom: 4,
          attributionControl: { compact: true },
          cooperativeGestures: true,
        });
        m.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
        m.addControl(new ml.ScaleControl({ unit: "metric" }), "bottom-left");
        m.on("error", (e) => {
          // Tile hiccups are recoverable; only a style that never loads is fatal.
          if (!m.isStyleLoaded() && !m.loaded()) console.warn("Map error", e.error);
        });
        m.once("load", () => !cancelled && setReady(true));
        map.current = m;
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      markers.current.forEach((mk) => mk.remove());
      markers.current = [];
      map.current?.remove();
      map.current = null;
    };
  }, []);

  // Follow the dashboard's light/dark theme.
  useEffect(() => {
    if (ready && theme !== themeAtMount.current) {
      themeAtMount.current = theme;
      map.current?.setStyle(STYLE[theme]);
    }
  }, [theme, ready]);

  // Fit the view to the venues whenever the set of pins changes.
  const pinKey = pins.map((p) => `${p.locationId}:${p.latitude},${p.longitude}`).join("|");
  useEffect(() => {
    const m = map.current;
    const ml = lib.current;
    if (!ready || !m || !ml || pins.length === 0) return;
    const bounds = new ml.LngLatBounds();
    pins.forEach((p) => bounds.extend([p.longitude, p.latitude]));
    m.fitBounds(bounds, { padding: 56, maxZoom: 16, duration: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pinKey captures the pins
  }, [ready, pinKey]);

  // Draw markers; redrawn on selection or scope change (a festival has tens of venues).
  useEffect(() => {
    const m = map.current;
    const ml = lib.current;
    if (!ready || !m || !ml) return;
    markers.current.forEach((mk) => mk.remove());
    markers.current = pins.map((p) => {
      const on = selected === p.locationId;
      const dim = scope !== "all" && p.businessId !== scope;
      return new ml.Marker({ element: pinElement(p, on, dim, onSelect) })
        .setLngLat([p.longitude, p.latitude])
        .addTo(m);
    });
  }, [ready, pins, selected, scope, onSelect]);

  // Bring the picked venue into view if it's off screen.
  useEffect(() => {
    const m = map.current;
    const p = pins.find((x) => x.locationId === selected);
    if (!ready || !m || !p) return;
    if (!m.getBounds().contains([p.longitude, p.latitude])) {
      m.easeTo({ center: [p.longitude, p.latitude] });
    }
  }, [ready, selected, pins]);

  if (failed) {
    return (
      <div className="flex h-[420px] items-center justify-center rounded-md border bg-muted/30 text-sm text-muted-foreground">
        The street map couldn’t load. Check your connection and reload.
      </div>
    );
  }

  return (
    <div
      ref={box}
      role="region"
      aria-label="Street map of festival venues"
      className="h-[420px] w-full overflow-hidden rounded-md border bg-muted/30 lg:h-[520px]"
    />
  );
}
