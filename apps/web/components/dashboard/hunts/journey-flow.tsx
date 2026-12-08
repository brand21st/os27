"use client";

import "@xyflow/react/dist/style.css";

import { useMemo, useState } from "react";
import { useWatch, type Control, type UseFormSetValue } from "react-hook-form";
import {
  Background,
  BaseEdge,
  ConnectionLineType,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  ReactFlowProvider,
  Position,
  ReactFlow,
  getBezierPath,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeChangeset,
  type NodeProps,
} from "@xyflow/react";
import { Flag, Globe, LayoutGrid, MapPin, Pencil, Plus, Trash2, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { HuntCheckpointInput, HuntInput, HuntInputParsed } from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";
import { NEW_CHECKPOINT, type LocationOption } from "./journey-editor";
import {
  ROW_GAP,
  cpId,
  cpIndex,
  indexesAfterInsert,
  indexesAfterRemove,
  journeyLayout,
  orderAfterConnect,
  remapPositions,
} from "./journey-flow-layout";

type Ctl = Control<HuntInput, unknown, HuntInputParsed>;
type XY = { x: number; y: number };

const NODE_WIDTH = 240;

type StepData = {
  role: "start" | "checkpoint" | "finish";
  index: number;
  title: string;
  subtitle: string;
  kind?: "physical" | "digital";
  points?: number;
  invalid?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
};
type StepNode = Node<StepData, "step">;

type RouteData = { onInsert?: (at: XY) => void };
type RouteEdge = Edge<RouteData, "route">;

const handleClass =
  "!size-3 !border-2 !border-background !bg-primary transition-transform hover:!scale-150";

function StepNodeView({ data, selected }: NodeProps<StepNode>) {
  const Icon =
    data.role === "start"
      ? Flag
      : data.role === "finish"
        ? Trophy
        : data.kind === "digital"
          ? Globe
          : MapPin;
  const label =
    data.role === "start"
      ? "Start"
      : data.role === "finish"
        ? "Finish"
        : `Checkpoint ${data.index + 1}`;
  return (
    <div
      className={cn(
        "relative rounded-lg border bg-card px-3 py-2 text-card-foreground shadow-sm transition-shadow hover:shadow-md",
        data.role === "checkpoint"
          ? "cursor-grab active:cursor-grabbing"
          : "border-l-4 border-l-primary",
        selected && "ring-2 ring-primary",
        data.invalid && "border-destructive",
      )}
      style={{ width: NODE_WIDTH }}
    >
      {data.role !== "start" && (
        <Handle type="target" position={Position.Top} className={handleClass} />
      )}
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
        {data.points !== undefined && (
          <span className="ml-auto normal-case tracking-normal">{data.points} pts</span>
        )}
      </div>
      <div className="mt-0.5 truncate text-sm font-medium">{data.title}</div>
      <div
        className={cn(
          "truncate text-xs",
          data.invalid ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {data.subtitle}
      </div>
      {selected && data.role === "checkpoint" && (
        <div className="nodrag absolute -right-3 top-1/2 flex -translate-y-1/2 flex-col gap-1">
          <button
            type="button"
            aria-label={`Edit checkpoint ${data.index + 1}`}
            title="Edit"
            onClick={(e) => {
              e.stopPropagation();
              data.onEdit?.();
            }}
            className="flex size-6 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm hover:text-foreground"
          >
            <Pencil className="size-3" />
          </button>
          <button
            type="button"
            aria-label={`Delete checkpoint ${data.index + 1}`}
            title="Delete"
            onClick={(e) => {
              e.stopPropagation();
              data.onDelete?.();
            }}
            className="flex size-6 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm hover:text-destructive"
          >
            <Trash2 className="size-3" />
          </button>
        </div>
      )}
      {data.role !== "finish" && (
        <Handle type="source" position={Position.Bottom} className={handleClass} />
      )}
    </div>
  );
}

/** A smooth connector with a "+" in the middle that inserts a stop there. */
function RouteEdgeView({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
  data,
}: EdgeProps<RouteEdge>) {
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={24} />
      {data?.onInsert && (
        <EdgeLabelRenderer>
          <button
            type="button"
            aria-label="Insert a checkpoint here"
            title="Insert a checkpoint here"
            onClick={() => data.onInsert?.({ x: labelX, y: labelY })}
            className="nodrag nopan absolute flex size-5 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm transition hover:scale-125 hover:border-primary hover:text-primary"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: "all",
            }}
          >
            <Plus className="size-3" />
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes = { step: StepNodeView };
const edgeTypes = { route: RouteEdgeView };

function Toolbar({
  order,
  onOrder,
  onAdd,
  onTidy,
}: {
  order: "sequential" | "any";
  onOrder: (o: "sequential" | "any") => void;
  onAdd: (kind: "physical" | "digital") => void;
  onTidy: () => void;
}) {
  const flow = useReactFlow();
  const refit = () =>
    requestAnimationFrame(() => void flow.fitView({ padding: 0.15, duration: 300 }));
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div
        role="group"
        aria-label="Route order"
        className="inline-flex rounded-md border bg-background p-0.5 shadow-sm"
      >
        {(
          [
            ["sequential", "In order"],
            ["any", "Any order"],
          ] as const
        ).map(([v, label]) => (
          <Button
            key={v}
            type="button"
            size="sm"
            variant={order === v ? "secondary" : "ghost"}
            aria-pressed={order === v}
            onClick={() => onOrder(v)}
          >
            {label}
          </Button>
        ))}
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="bg-background shadow-sm"
        onClick={() => {
          onAdd("physical");
          refit();
        }}
      >
        <MapPin /> Add stop
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="bg-background shadow-sm"
        onClick={() => {
          onAdd("digital");
          refit();
        }}
      >
        <Globe /> Add online step
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => {
          onTidy();
          refit();
        }}
      >
        <LayoutGrid /> Tidy up
      </Button>
    </div>
  );
}

/**
 * The journey as an editable flow: Start → checkpoints → Finish. Move stops freely, draw
 * connectors between them to set the route, and use the "+" on a connector to insert a
 * stop. Double-click a stop (or its pencil) to edit it in the list view.
 */
export function JourneyFlow({
  control,
  setValue,
  locations,
  onEdit,
}: {
  control: Ctl;
  setValue: UseFormSetValue<HuntInput>;
  locations: LocationOption[];
  onEdit: (index: number) => void;
}) {
  const [checkpoints, orderValue, rewardOn, rewardText, bonus] = useWatch({
    control,
    name: [
      "checkpoints",
      "rules.order",
      "reward.enabled",
      "reward.description",
      "rules.completionBonus",
    ],
  });
  const list = useMemo(() => checkpoints ?? [], [checkpoints]);
  const order: "sequential" | "any" = orderValue === "any" ? "any" : "sequential";

  /** Hand-placed positions by checkpoint index; others use the automatic layout. */
  const [placed, setPlaced] = useState<Record<number, XY>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const auto = useMemo(() => journeyLayout(list.length), [list.length]);
  const positions = useMemo(
    () => list.map((_, i) => placed[i] ?? auto.checkpoints[i]!),
    [list, placed, auto],
  );

  // Start sits above and Finish below the stops, centred on them, wherever they are moved.
  const ends = useMemo(() => {
    if (positions.length === 0) return { start: auto.start, finish: auto.finish };
    const xs = positions.map((p) => p.x);
    const ys = positions.map((p) => p.y);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2;
    return {
      start: { x, y: Math.min(...ys) - ROW_GAP },
      finish: { x, y: Math.max(...ys) + ROW_GAP },
    };
  }, [positions, auto]);

  const dirty = { shouldDirty: true } as const;

  const writeList = (
    next: HuntCheckpointInput[],
    oldIndexFor: (number | undefined)[],
    extra?: Record<number, XY>,
  ) => {
    setPlaced((p) => ({ ...remapPositions(p, oldIndexFor), ...extra }));
    setSelected(new Set());
    setValue("checkpoints", next, dirty);
  };

  const connect = (c: Pick<Connection, "source" | "target">) => {
    if (order === "any") setValue("rules.order", "sequential", dirty);
    const next = orderAfterConnect(list.length, c.source, c.target);
    if (next)
      writeList(
        next.map((from) => list[from]!),
        next,
      );
  };

  const insertAt = (at: number, kind: "physical" | "digital", where?: XY) => {
    const next = [...list.slice(0, at), { ...NEW_CHECKPOINT[kind] }, ...list.slice(at)];
    const fallback = positions[list.length - 1];
    const p =
      where ??
      (fallback ? { x: fallback.x, y: fallback.y + ROW_GAP } : journeyLayout(1).checkpoints[0]!);
    writeList(next, indexesAfterInsert(list.length, at), { [at]: p });
  };

  const remove = (indexes: number[]) => {
    const gone = new Set(indexes);
    const kept = indexesAfterRemove(list.length, gone);
    writeList(
      kept.map((i) => list[i]!),
      kept,
    );
  };

  const nodes: StepNode[] = [
    {
      id: "start",
      type: "step",
      position: ends.start,
      draggable: false,
      deletable: false,
      selected: false,
      data: {
        role: "start",
        index: -1,
        title:
          order === "sequential"
            ? "Players follow the route in order"
            : "Players visit stops in any order",
        subtitle: `${list.length} ${list.length === 1 ? "checkpoint" : "checkpoints"}`,
      },
    },
    ...list.map<StepNode>((c, i) => ({
      id: cpId(i),
      type: "step",
      position: positions[i]!,
      selected: selected.has(cpId(i)),
      data: {
        role: "checkpoint",
        index: i,
        kind: c.kind,
        points: Number(c.points) || 0,
        title: c.name || "Untitled checkpoint",
        subtitle:
          c.kind === "digital"
            ? c.verification === "quiz"
              ? "Online quiz"
              : "Secret code"
            : (locations.find((l) => l.id === c.locationId)?.name ?? "Choose a location"),
        invalid: c.kind === "physical" && !locations.some((l) => l.id === c.locationId),
        onEdit: () => onEdit(i),
        onDelete: () => remove([i]),
      },
    })),
    {
      id: "finish",
      type: "step",
      position: ends.finish,
      draggable: false,
      deletable: false,
      selected: false,
      data: {
        role: "finish",
        index: -1,
        title: rewardOn && rewardText ? rewardText : "Finish",
        subtitle: `+${Number(bonus) || 0} completion bonus`,
      },
    },
  ];

  const marker = { type: MarkerType.ArrowClosed, width: 18, height: 18 };
  const style = { strokeWidth: 2 };
  const ids = list.map((_, i) => cpId(i));
  const halfWidth = NODE_WIDTH / 2;
  const edges: RouteEdge[] =
    order === "sequential" || ids.length === 0
      ? ["start", ...ids, "finish"].slice(1).map((target, i, rest) => {
          const source = i === 0 ? "start" : rest[i - 1]!;
          return {
            id: `${source}->${target}`,
            type: "route",
            source,
            target,
            animated: true,
            deletable: false,
            style,
            markerEnd: marker,
            data: {
              onInsert: (p: XY) => insertAt(i, "physical", { x: p.x - halfWidth, y: p.y - 30 }),
            },
          };
        })
      : ids.flatMap((id) => {
          // Any order: every stop is reachable from the start and leads to the finish.
          const dashed = { ...style, strokeDasharray: "5 5", opacity: 0.6 };
          return [
            {
              id: `start->${id}`,
              type: "route" as const,
              source: "start",
              target: id,
              deletable: false,
              reconnectable: false,
              style: dashed,
              markerEnd: marker,
            },
            {
              id: `${id}->finish`,
              type: "route" as const,
              source: id,
              target: "finish",
              deletable: false,
              reconnectable: false,
              style: dashed,
              markerEnd: marker,
            },
          ];
        });

  const onNodesChange = (changes: NodeChangeset<StepNode>) => {
    const moved = changes.getByType("position").filter((c) => c.position);
    if (moved.length) {
      setPlaced((p) => {
        const next = { ...p };
        for (const c of moved) {
          const i = cpIndex(c.id);
          if (i !== null) next[i] = c.position!;
        }
        return next;
      });
    }
    const sel = changes.getByType("select");
    if (sel.length) {
      setSelected((s) => {
        const next = new Set(s);
        for (const c of sel) {
          if (c.selected) next.add(c.id);
          else next.delete(c.id);
        }
        return next;
      });
    }
  };

  return (
    <ReactFlowProvider>
      <div className="space-y-2">
        <Toolbar
          order={order}
          onOrder={(o) => setValue("rules.order", o, dirty)}
          onAdd={(kind) => insertAt(list.length, kind)}
          onTidy={() => setPlaced({})}
        />
        <div className="h-[34rem] overflow-hidden rounded-lg border bg-muted/30">
          <ReactFlow<StepNode, RouteEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onNodeDoubleClick={(_, node) => {
              if (node.data.role === "checkpoint") onEdit(node.data.index);
            }}
            onNodesDelete={(deleted) =>
              remove(deleted.flatMap((n) => (n.data.role === "checkpoint" ? [n.data.index] : [])))
            }
            onConnect={connect}
            onReconnect={(_, c) => connect(c)}
            isValidConnection={(c) =>
              c.source !== c.target &&
              c.target !== "start" &&
              c.source !== "finish" &&
              !(c.source === "start" && c.target === "finish")
            }
            edgesReconnectable={order === "sequential"}
            connectionLineType={ConnectionLineType.Bezier}
            connectionLineStyle={{ strokeWidth: 2, strokeDasharray: "6 4" }}
            connectionRadius={36}
            deleteKeyCode={["Delete", "Backspace"]}
            forceColorMode="light"
            fitView
            fitViewOptions={{ padding: 0.15 }}
            minZoom={0.3}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={20} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <p className="text-xs text-muted-foreground">
          Drag stops anywhere. Draw a connector from one stop&apos;s bottom dot to another to set
          the route, or drag an arrow&apos;s end to a different stop. Use + on an arrow to insert a
          stop. Double-click a stop to edit it; select it and press Delete to remove it.
        </p>
      </div>
    </ReactFlowProvider>
  );
}
