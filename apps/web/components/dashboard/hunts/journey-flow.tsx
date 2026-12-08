"use client";

import "@xyflow/react/dist/style.css";

import { useMemo, useState } from "react";
import { useWatch, type Control, type UseFormSetValue } from "react-hook-form";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeChangeset,
  type NodeProps,
} from "@xyflow/react";
import { Flag, Globe, MapPin, Trophy } from "lucide-react";
import type { HuntInput, HuntInputParsed } from "@/lib/dashboard/contracts";
import { cn } from "@/lib/utils";
import type { LocationOption } from "./journey-editor";
import { flowOrderFromPositions, journeyLayout } from "./journey-flow-layout";

type Ctl = Control<HuntInput, unknown, HuntInputParsed>;
type XY = { x: number; y: number };

type StepData = {
  role: "start" | "checkpoint" | "finish";
  index: number;
  title: string;
  subtitle: string;
  kind?: "physical" | "digital";
  points?: number;
  invalid?: boolean;
};
type StepNode = Node<StepData, "step">;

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
        "w-60 rounded-lg border bg-card px-3 py-2 text-card-foreground shadow-sm",
        data.role === "checkpoint" ? "cursor-grab" : "border-l-4 border-l-primary",
        selected && "ring-2 ring-primary",
        data.invalid && "border-destructive",
      )}
    >
      {data.role !== "start" && (
        <Handle type="target" position={Position.Top} isConnectable={false} />
      )}
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
        {data.points !== undefined && (
          <span className="ml-auto normal-case tracking-normal">{data.points} pts</span>
        )}
      </div>
      <div className="mt-0.5 truncate text-sm font-medium">{data.title}</div>
      <div className="truncate text-xs text-muted-foreground">{data.subtitle}</div>
      {data.role !== "finish" && (
        <Handle type="source" position={Position.Bottom} isConnectable={false} />
      )}
    </div>
  );
}

const nodeTypes = { step: StepNodeView };

/**
 * The journey as a flow: Start → checkpoints → Finish. Drag a checkpoint above or below
 * another to reorder it; click one to edit it in the list view.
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
  const [checkpoints, order, rewardOn, rewardText, bonus] = useWatch({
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
  const [dragging, setDragging] = useState<Record<string, XY>>({});

  const layout = useMemo(() => journeyLayout(list.length), [list.length]);

  const nodes: StepNode[] = useMemo(
    () => [
      {
        id: "start",
        type: "step",
        position: layout.start,
        draggable: false,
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
        id: `cp-${i}`,
        type: "step",
        position: dragging[`cp-${i}`] ?? layout.checkpoints[i]!,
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
        },
      })),
      {
        id: "finish",
        type: "step",
        position: layout.finish,
        draggable: false,
        data: {
          role: "finish",
          index: -1,
          title: rewardOn && rewardText ? rewardText : "Finish",
          subtitle: `+${Number(bonus) || 0} completion bonus`,
        },
      },
    ],
    [list, layout, dragging, locations, order, rewardOn, rewardText, bonus],
  );

  const edges: Edge[] = useMemo(() => {
    const ids = list.map((_, i) => `cp-${i}`);
    const style = { strokeWidth: 1.5 };
    const marker = { type: MarkerType.ArrowClosed };
    if (ids.length === 0)
      return [{ id: "s-f", source: "start", target: "finish", style, markerEnd: marker }];
    if (order === "sequential") {
      const chain = ["start", ...ids, "finish"];
      return chain.slice(1).map((t, i) => ({
        id: `${chain[i]}-${t}`,
        source: chain[i]!,
        target: t,
        animated: true,
        style,
        markerEnd: marker,
      }));
    }
    // Any order: every stop is reachable from the start and leads to the finish.
    const dashed = { ...style, strokeDasharray: "4 4" };
    return ids.flatMap((id) => [
      { id: `start-${id}`, source: "start", target: id, style: dashed, markerEnd: marker },
      { id: `${id}-finish`, source: id, target: "finish", style: dashed, markerEnd: marker },
    ]);
  }, [list, order]);

  const onNodesChange = (changes: NodeChangeset<StepNode>) => {
    const moved = changes.getByType("position").filter((c) => c.position);
    if (moved.length) {
      setDragging((d) => ({ ...d, ...Object.fromEntries(moved.map((c) => [c.id, c.position!])) }));
    }
  };

  const onDragStop = (_: unknown, node: StepNode) => {
    const final = { ...dragging, [node.id]: node.position };
    const ys = list.map((_, i) => (final[`cp-${i}`] ?? layout.checkpoints[i]!).y);
    const next = flowOrderFromPositions(ys);
    setDragging({});
    if (next.some((from, to) => from !== to)) {
      setValue(
        "checkpoints",
        next.map((from) => list[from]!),
        { shouldDirty: true },
      );
    }
  };

  return (
    <div className="space-y-2">
      <div className="h-[32rem] overflow-hidden rounded-lg border bg-muted/30">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onNodeDragStop={onDragStop}
          onNodeClick={(_, node) => {
            if (node.data.role === "checkpoint") onEdit(node.data.index);
          }}
          forceColorMode="light"
          nodesConnectable={false}
          deleteKeyCode={null}
          fitView
          fitViewOptions={{ padding: 0.15 }}
          minZoom={0.3}
          proOptions={{ hideAttribution: true }}
        >
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      <p className="text-xs text-muted-foreground">
        Drag a checkpoint above or below another to change the order. Click one to edit it.
      </p>
    </div>
  );
}
