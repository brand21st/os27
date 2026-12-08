"use client";

import {
  categoryLabels,
  defaultRegistry,
  nodeCategories,
  type NodeDefinition,
} from "@engage/flows";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { StepIcon } from "./flow-icons";
import { CATEGORY_STYLE } from "./flow-model";

export const DRAG_TYPE = "application/x-engage-step";

/** Searchable step library. Live steps can be dragged (or clicked) onto the canvas. */
export function NodeLibrary({
  onAdd,
  disabled,
  hasTrigger,
}: {
  onAdd: (type: string) => void;
  disabled: boolean;
  hasTrigger: boolean;
}) {
  const [q, setQ] = useState("");
  const [showPlanned, setShowPlanned] = useState(false);
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const match = (d: NodeDefinition) =>
      !needle || `${d.title} ${d.description} ${d.category}`.toLowerCase().includes(needle);
    return nodeCategories
      .map((category) => ({
        category,
        live: defaultRegistry
          .all()
          .filter((d) => d.category === category && d.availability === "live" && match(d)),
        planned: defaultRegistry
          .all()
          .filter((d) => d.category === category && d.availability === "planned" && match(d)),
      }))
      .filter((g) => g.live.length > 0 || (showPlanned && g.planned.length > 0));
  }, [q, showPlanned]);

  return (
    <aside
      className="flex h-full w-64 shrink-0 flex-col border-r bg-card"
      aria-label="Step library"
    >
      <div className="space-y-2 border-b p-3">
        <p className="text-sm font-semibold">Steps</p>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search steps"
            className="pl-8"
            aria-label="Search steps"
          />
        </div>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-3">
        {groups.length === 0 && (
          <p className="text-xs text-muted-foreground">No steps match “{q}”.</p>
        )}
        {groups.map((g) => (
          <section key={g.category}>
            <h3 className="mb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              {categoryLabels[g.category]}
            </h3>
            <ul className="space-y-1">
              {g.live.map((d) => {
                const blocked = disabled || (d.category === "trigger" && hasTrigger);
                return (
                  <li key={d.type}>
                    <button
                      type="button"
                      draggable={!blocked}
                      disabled={blocked}
                      onDragStart={(e) => {
                        e.dataTransfer.setData(DRAG_TYPE, d.type);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onClick={() => onAdd(d.type)}
                      title={
                        d.category === "trigger" && hasTrigger
                          ? "A flow has one trigger"
                          : d.description
                      }
                      className="flex w-full cursor-grab items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 text-left text-[13px] hover:border-border hover:bg-muted active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span
                        className={cn(
                          "grid size-6 shrink-0 place-items-center rounded-md",
                          CATEGORY_STYLE[d.category].chip,
                        )}
                      >
                        <StepIcon name={d.icon} category={d.category} className="size-3.5" />
                      </span>
                      <span className="truncate">{d.title}</span>
                    </button>
                  </li>
                );
              })}
              {showPlanned &&
                g.planned.map((d) => (
                  <li
                    key={d.type}
                    className="flex items-center gap-2 px-2 py-1.5 text-[13px] text-muted-foreground"
                    title={d.description}
                  >
                    <span className="grid size-6 shrink-0 place-items-center rounded-md bg-muted">
                      <StepIcon name={d.icon} category={d.category} className="size-3.5" />
                    </span>
                    <span className="flex-1 truncate">{d.title}</span>
                    {d.availability === "planned" && (
                      <span className="shrink-0 rounded bg-amber-500/10 px-1 text-[10px] font-semibold text-amber-700">
                        P{d.phase}
                      </span>
                    )}
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
      <label className="flex items-center gap-2 border-t p-3 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={showPlanned}
          onChange={(e) => setShowPlanned(e.target.checked)}
        />
        Show steps coming later
      </label>
    </aside>
  );
}
