"use client";

import "@xyflow/react/dist/style.css";

import {
  defaultRegistry,
  type FlowGraph,
  type FlowIssue,
  flowTemplates,
  validateFlow,
} from "@engage/flows";
import {
  addEdge,
  Background,
  type Connection,
  Controls,
  type Edge,
  EdgeChangeset,
  MiniMap,
  NodeChangeset,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CircleDashed,
  LayoutGrid,
  Loader2,
  Redo2,
  Rocket,
  Route,
  ShieldCheck,
  Sparkles,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/dashboard/api";
import { useCampaign } from "@/lib/dashboard/campaign-queries";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  type CampaignFlow,
  useCampaignFlow,
  useFlowAiStatus,
  usePublishFlow,
  useSaveFlow,
} from "@/lib/dashboard/flow-queries";
import { useFlowStats } from "@/lib/dashboard/flow-journeys";
import {
  useDecideRecommendation,
  useRecommendations,
} from "@/lib/dashboard/recommendation-queries";
import { cn } from "@/lib/utils";
import { useResolvedTheme } from "../providers";
import { DemoBadge, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { FlowStepNode } from "./flow-node";
import {
  autoLayout,
  def,
  edgeStyle,
  isTrigger,
  newId,
  portsOf,
  type StepNode,
  toCanvas,
  toGraph,
} from "./flow-model";
import { DRAG_TYPE, NodeLibrary } from "./node-library";
import { AiAssistant } from "./ai-assistant";
import { AiWizard } from "./ai-wizard";
import { IssueLine, NodeSettings } from "./node-settings";

const nodeTypes = { step: FlowStepNode };
const AUTOSAVE_MS = 1500;
const HISTORY_LIMIT = 100;

type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";
interface Snapshot {
  nodes: StepNode[];
  edges: Edge[];
}

export function FlowEditorPage() {
  const { id } = useParams<{ id: string }>();
  const campaign = useCampaign(id);
  const flow = useCampaignFlow(id);
  const [reloads, setReloads] = useState(0);

  if (campaign.isPending || flow.isPending) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-10 w-80" />
        <Skeleton className="h-[70vh] w-full" />
      </div>
    );
  }
  if (campaign.isError || flow.isError) {
    return (
      <div className="p-6">
        <QueryErrorState
          error={campaign.error ?? flow.error}
          onRetry={() => {
            void campaign.refetch();
            void flow.refetch();
          }}
        />
      </div>
    );
  }
  return (
    <ReactFlowProvider>
      <Editor
        // Only an explicit reload (after a conflict) remounts the editor with the server's
        // draft; our own saves update the cache too and must not wipe history or selection.
        key={reloads}
        campaignId={id}
        campaignName={campaign.data.name}
        archived={campaign.data.status === "archived"}
        initial={flow.data}
        onReload={async () => {
          await flow.refetch();
          setReloads((n) => n + 1);
        }}
      />
    </ReactFlowProvider>
  );
}

function Editor({
  campaignId,
  campaignName,
  archived,
  initial,
  onReload,
}: {
  campaignId: string;
  campaignName: string;
  archived: boolean;
  initial: CampaignFlow;
  onReload: () => Promise<void>;
}) {
  const { demo, permissions } = useWorkspace();
  const colorMode = useResolvedTheme();
  const can = useCanWrite("flows");
  const readOnly = archived || !can.allowed;
  const rf = useReactFlow();
  const save = useSaveFlow(campaignId);
  const publish = usePublishFlow(campaignId);

  const start = useMemo(() => toCanvas(initial.graph, []), [initial.graph]);
  const [nodes, setNodes] = useState<StepNode[]>(start.nodes);
  const [edges, setEdges] = useState<Edge[]>(start.edges);
  const [revision, setRevision] = useState(initial.revision);
  const [server, setServer] = useState(initial);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showIssues, setShowIssues] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [showStats, setShowStats] = useState(true);
  const [chooseTemplate, setChooseTemplate] = useState(initial.revision === 0 && !readOnly);
  const [aiWizard, setAiWizard] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const ai = useFlowAiStatus();

  // Applying an AI recommendation: open the assistant with its change, and record the decision
  // only once the resulting draft has been saved.
  const recommendationId = useSearchParams().get("recommendation");
  const recommendations = useRecommendations(recommendationId ? campaignId : undefined);
  const recommendation = recommendations.data?.recommendations.find(
    (r) => r.id === recommendationId && r.status === "open" && r.changeInstruction,
  );
  const decide = useDecideRecommendation(campaignId);
  const pendingRecommendation = useRef<string | null>(null);
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!recommendation || readOnly || !ai.available) return;
    if (openedFor.current === recommendation.id) return;
    openedFor.current = recommendation.id;
    setAssistantOpen(true);
  }, [recommendation, readOnly, ai.available]);
  const history = useRef<{ past: Snapshot[]; future: Snapshot[] }>({ past: [], future: [] });
  const [historySize, setHistorySize] = useState({ past: 0, future: 0 });
  const lastConfigEdit = useRef<{ id: string; at: number } | null>(null);

  const stats = useFlowStats(campaignId, server.publishedVersion !== null && showStats);
  const graph = useMemo(() => toGraph(nodes, edges), [nodes, edges]);
  const validation = useMemo(() => validateFlow(graph, { forPublish: true }), [graph]);
  const issuesByNode = useMemo(() => {
    const map = new Map<string, FlowIssue[]>();
    for (const i of validation.issues)
      if (i.nodeId) map.set(i.nodeId, [...(map.get(i.nodeId) ?? []), i]);
    return map;
  }, [validation]);
  const errors = validation.issues.filter((i) => i.level === "error");

  const displayNodes = useMemo(
    () =>
      nodes.map((n) => ({
        ...n,
        data: {
          ...n.data,
          issues: issuesByNode.get(n.id) ?? [],
          stats: showStats ? stats.data?.nodes[n.id] : undefined,
          messages: showStats ? stats.data?.messages?.[n.id] : undefined,
          rewards: showStats ? stats.data?.rewards?.[n.id] : undefined,
        },
      })),
    [nodes, issuesByNode, stats.data, showStats],
  );
  const selected = displayNodes.find((n) => n.id === selectedId) ?? null;
  const hasTrigger = nodes.some((n) => isTrigger(n.data.type));

  /* ---------- history ---------- */

  const clean = (s: Snapshot): Snapshot => ({
    nodes: s.nodes.map((n) => ({ ...n, selected: false, dragging: false })),
    edges: s.edges.map((e) => ({ ...e, selected: false })),
  });
  const remember = useCallback(() => {
    const h = history.current;
    h.past.push(clean({ nodes, edges }));
    if (h.past.length > HISTORY_LIMIT) h.past.shift();
    h.future = [];
    setHistorySize({ past: h.past.length, future: h.future.length });
  }, [nodes, edges]);

  const markDirty = useCallback(() => setSaveState((s) => (s === "conflict" ? s : "dirty")), []);

  const undo = useCallback(() => {
    const h = history.current;
    const prev = h.past.pop();
    if (!prev) return;
    h.future.push(clean({ nodes, edges }));
    setNodes(prev.nodes);
    setEdges(prev.edges);
    markDirty();
    setHistorySize({ past: h.past.length, future: h.future.length });
  }, [nodes, edges, markDirty]);

  const redo = useCallback(() => {
    const h = history.current;
    const next = h.future.pop();
    if (!next) return;
    h.past.push(clean({ nodes, edges }));
    setNodes(next.nodes);
    setEdges(next.edges);
    markDirty();
    setHistorySize({ past: h.past.length, future: h.future.length });
  }, [nodes, edges, markDirty]);

  /* ---------- canvas changes ---------- */

  const onNodesChange = useCallback(
    (changeset: NodeChangeset<StepNode>) => {
      // React Flow 13 hands over a changeset; a read-only canvas keeps only selection and sizes.
      let changes = changeset.toArray();
      if (readOnly) changes = changes.filter((c) => c.type === "select" || c.type === "dimensions");
      const allowed = new NodeChangeset<StepNode>(changes);
      setNodes((ns) => allowed.applyTo(ns));
      if (
        changes.some((c) => c.type === "position" && !c.dragging) ||
        changes.some((c) => c.type === "remove")
      ) {
        markDirty();
      }
      for (const c of changes) {
        if (c.type === "select" && c.selected) setSelectedId(c.id);
        if (c.type === "remove" && c.id === selectedId) setSelectedId(null);
      }
    },
    [readOnly, markDirty, selectedId],
  );

  const onEdgesChange = useCallback(
    (changeset: EdgeChangeset) => {
      let changes = changeset.toArray();
      if (readOnly) changes = changes.filter((c) => c.type === "select");
      const allowed = new EdgeChangeset(changes);
      setEdges((es) => allowed.applyTo(es));
      if (changes.some((c) => c.type === "remove")) markDirty();
    },
    [readOnly, markDirty],
  );

  const isValidConnection = useCallback(
    (c: Connection | Edge) => {
      if (c.source === c.target) return false;
      const target = nodes.find((n) => n.id === c.target);
      if (!target || isTrigger(target.data.type)) return false;
      const source = nodes.find((n) => n.id === c.source);
      const sd = source && def(source.data.type);
      return !(sd?.availability === "live" && sd.terminal);
    },
    [nodes],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      if (readOnly) return;
      remember();
      const port = c.sourceHandle ?? "out";
      setEdges((es) =>
        addEdge(
          { ...c, id: newId(`e_${c.source}_${port}`, new Set(es.map((e) => e.id))), ...edgeStyle },
          // One connection per path: reconnecting a path replaces its old target.
          es.filter((e) => !(e.source === c.source && (e.sourceHandle ?? "out") === port)),
        ),
      );
      markDirty();
    },
    [readOnly, remember, markDirty],
  );

  const addStep = useCallback(
    (type: string, position?: { x: number; y: number }) => {
      const d = defaultRegistry.live(type);
      if (!d || readOnly) return;
      if (d.category === "trigger" && hasTrigger) return;
      remember();
      const taken = new Set(nodes.map((n) => n.id));
      const id = newId(type.split(".")[1]!, taken);
      const at =
        position ??
        (() => {
          const sel = nodes.find((n) => n.id === selectedId);
          if (sel) return { x: sel.position.x, y: sel.position.y + 150 };
          const lowest = nodes.reduce((m, n) => Math.max(m, n.position.y), -150);
          return { x: 0, y: lowest + 150 };
        })();
      const node: StepNode = {
        id,
        type: "step",
        position: at,
        selected: true,
        data: {
          type,
          typeVersion: d.version,
          config: structuredClone(d.defaults) as Record<string, unknown>,
          issues: [],
        },
      };
      setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), node]);
      // Connect from the selected step's first free path, when there is one.
      const sel = nodes.find((n) => n.id === selectedId);
      if (sel && !position && d.category !== "trigger") {
        const sd = def(sel.data.type);
        const ports = sd?.availability === "live" && !sd.terminal ? portsOf(sel.data) : [];
        const free = ports.find(
          (p) => !edges.some((e) => e.source === sel.id && (e.sourceHandle ?? "out") === p.id),
        );
        if (free) {
          setEdges((es) => [
            ...es,
            {
              id: newId(`e_${sel.id}_${free.id}`, new Set(es.map((e) => e.id))),
              source: sel.id,
              sourceHandle: free.id,
              target: id,
              ...edgeStyle,
            },
          ]);
        }
      }
      setSelectedId(id);
      markDirty();
    },
    [readOnly, hasTrigger, remember, nodes, edges, selectedId, markDirty],
  );

  const updateSelected = useCallback(
    (patch: { label?: string; config?: Record<string, unknown> }) => {
      if (!selectedId || readOnly) return;
      // Typing in one field is one undo step, not one per keystroke.
      const last = lastConfigEdit.current;
      if (!last || last.id !== selectedId || Date.now() - last.at > 800) remember();
      lastConfigEdit.current = { id: selectedId, at: Date.now() };
      setNodes((ns) =>
        ns.map((n) =>
          n.id === selectedId
            ? {
                ...n,
                data: {
                  ...n.data,
                  ...("label" in patch ? { label: patch.label } : {}),
                  ...(patch.config ? { config: patch.config } : {}),
                },
              }
            : n,
        ),
      );
      markDirty();
    },
    [selectedId, readOnly, remember, markDirty],
  );

  const deleteSelected = useCallback(() => {
    const ids = new Set(nodes.filter((n) => n.selected || n.id === selectedId).map((n) => n.id));
    if (ids.size === 0 || readOnly) return;
    remember();
    setNodes((ns) => ns.filter((n) => !ids.has(n.id)));
    setEdges((es) => es.filter((e) => !ids.has(e.source) && !ids.has(e.target)));
    setSelectedId(null);
    markDirty();
  }, [nodes, selectedId, readOnly, remember, markDirty]);

  const duplicateSelected = useCallback(() => {
    const chosen = nodes.filter(
      (n) => (n.selected || n.id === selectedId) && !isTrigger(n.data.type),
    );
    if (chosen.length === 0 || readOnly) return;
    remember();
    const taken = new Set(nodes.map((n) => n.id));
    const map = new Map<string, string>();
    const copies = chosen.map((n) => {
      const id = newId(n.id.replace(/_\d+$/, ""), taken);
      taken.add(id);
      map.set(n.id, id);
      return {
        ...structuredClone(n),
        id,
        selected: true,
        position: { x: n.position.x + 40, y: n.position.y + 40 },
      };
    });
    // Keep connections between copied steps.
    const copiedEdges = edges
      .filter((e) => map.has(e.source) && map.has(e.target))
      .map((e) => ({
        ...e,
        id: `${e.id}_copy_${Date.now().toString(36)}`,
        source: map.get(e.source)!,
        target: map.get(e.target)!,
      }));
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), ...copies]);
    setEdges((es) => [...es, ...copiedEdges]);
    setSelectedId(copies[0]!.id);
    markDirty();
  }, [nodes, edges, selectedId, readOnly, remember, markDirty]);

  const layout = useCallback(() => {
    if (readOnly) return;
    remember();
    setNodes((ns) => autoLayout(ns, edges));
    markDirty();
    requestAnimationFrame(() => void rf.fitView({ padding: 0.2, duration: 300 }));
  }, [readOnly, remember, edges, markDirty, rf]);

  const applyTemplate = (g: FlowGraph) => {
    remember();
    const c = toCanvas(g, []);
    setNodes(c.nodes);
    setEdges(c.edges);
    setChooseTemplate(false);
    setAiWizard(false);
    setSelectedId(null);
    markDirty();
    requestAnimationFrame(() => void rf.fitView({ padding: 0.2 }));
  };

  const applyAiEdit = (g: FlowGraph) => {
    if (readOnly) return;
    remember();
    const c = toCanvas(g, []);
    setNodes(c.nodes);
    setEdges(c.edges);
    setSelectedId(null);
    markDirty();
    requestAnimationFrame(() => void rf.fitView({ padding: 0.2, duration: 300 }));
  };

  /* ---------- drag from the library ---------- */

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      const type = e.dataTransfer.getData(DRAG_TYPE);
      if (!type) return;
      e.preventDefault();
      addStep(type, rf.screenToFlowPosition({ x: e.clientX - 112, y: e.clientY - 24 }));
    },
    [addStep, rf],
  );

  /* ---------- saving ---------- */

  const saveNow = useCallback(async () => {
    if (readOnly || save.isPending) return;
    setSaveState("saving");
    try {
      const result = await save.mutateAsync({ revision, graph });
      setRevision(result.revision);
      setServer(result);
      // Changes made while the request was in flight stay dirty.
      setSaveState((s) => (s === "saving" ? "saved" : s));
      const applied = pendingRecommendation.current;
      if (applied) {
        pendingRecommendation.current = null;
        decide.mutate(
          { id: applied, decision: "applied" },
          {
            onSuccess: () =>
              toast.success("Recommendation applied as a draft. Publish when you’re ready."),
          },
        );
      }
    } catch (e) {
      setSaveState(
        e instanceof ApiError && e.code === "FLOW_REVISION_CONFLICT" ? "conflict" : "error",
      );
    }
  }, [readOnly, save, revision, graph, decide]);

  useEffect(() => {
    if (saveState !== "dirty") return;
    const t = setTimeout(() => void saveNow(), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [saveState, graph, saveNow]);

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (saveState === "dirty" || saveState === "saving") e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [saveState]);

  /* ---------- keyboard ---------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable=true]")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveNow();
      } else if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicateSelected();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, saveNow, duplicateSelected]);

  const focusNode = (id: string) => {
    const n = nodes.find((x) => x.id === id);
    if (!n) return;
    setSelectedId(id);
    setNodes((ns) => ns.map((x) => ({ ...x, selected: x.id === id })));
    void rf.setCenter(n.position.x + 112, n.position.y + 40, { zoom: 1.1, duration: 300 });
  };

  const live = server.publishedVersion !== null;
  const seesJourneys =
    demo || permissions.has("campaigns.manage") || permissions.has("analytics.read");
  const canPublish =
    !readOnly && saveState === "saved" && validation.ok && (server.hasUnpublishedChanges || !live);

  return (
    <div className="flex h-[calc(100dvh-8rem)] min-h-[560px] flex-col overflow-hidden rounded-xl border bg-background">
      {/* Top bar */}
      <header className="flex flex-wrap items-center gap-2 border-b bg-card px-3 py-2">
        <Button
          size="icon-sm"
          variant="ghost"
          nativeButton={false}
          render={<Link href={`/dashboard/campaigns/${campaignId}`} />}
          aria-label="Back to campaign"
        >
          <ArrowLeft />
        </Button>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{campaignName}</p>
          <p className="text-[11px] text-muted-foreground">
            Journey flow · {live ? `Live: version ${server.publishedVersion}` : "Not published yet"}
            {live && server.hasUnpublishedChanges && " · draft has changes"}
          </p>
        </div>
        {demo && <DemoBadge label="Demo — saved in this browser" />}
        <SaveStatus
          state={saveState}
          readOnly={readOnly}
          onRetry={() => void saveNow()}
          onReload={() => void onReload()}
        />
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={undo}
            disabled={readOnly || historySize.past === 0}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={redo}
            disabled={readOnly || historySize.future === 0}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
          >
            <Redo2 />
          </Button>
          <Button
            size="sm"
            variant={assistantOpen ? "secondary" : "ghost"}
            onClick={() => setAssistantOpen((v) => !v)}
            disabled={!ai.available || readOnly}
            aria-pressed={assistantOpen}
            title={
              readOnly
                ? (can.reason ?? "This campaign can’t be edited")
                : (ai.reason ?? "Change the flow by describing it")
            }
          >
            <Sparkles /> AI assistant
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={layout}
            disabled={readOnly || nodes.length === 0}
            title="Tidy up the layout"
          >
            <LayoutGrid /> Auto layout
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowIssues((v) => !v)}
            className={cn(errors.length > 0 && "border-destructive/50 text-destructive")}
            aria-expanded={showIssues}
          >
            {errors.length > 0 ? <AlertCircle /> : <ShieldCheck />}
            {errors.length > 0 ? `${errors.length} to fix` : "Ready to publish"}
          </Button>
          {live && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setShowStats((v) => !v)}
              aria-pressed={showStats}
            >
              {showStats ? "Hide" : "Show"} live counts
            </Button>
          )}
          {live && seesJourneys && (
            <Button
              size="sm"
              variant="ghost"
              nativeButton={false}
              render={<Link href={`/dashboard/campaigns/${campaignId}/flow/journeys`} />}
            >
              <Route /> Journeys
            </Button>
          )}
          <Button
            size="sm"
            disabled={!canPublish || publish.isPending}
            onClick={() => setConfirmPublish(true)}
            title={
              readOnly
                ? (can.reason ?? "This campaign can’t be edited")
                : saveState !== "saved"
                  ? "Wait for your changes to save"
                  : !validation.ok
                    ? "Fix the problems first"
                    : live && !server.hasUnpublishedChanges
                      ? "This version is already live"
                      : undefined
            }
          >
            {publish.isPending ? <Loader2 className="animate-spin" /> : <Rocket />}
            {live ? "Publish changes" : "Publish"}
          </Button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <NodeLibrary onAdd={(t) => addStep(t)} disabled={readOnly} hasTrigger={hasTrigger} />

        <div
          className="relative min-w-0 flex-1"
          onDragOver={(e) => e.preventDefault()}
          onDrop={onDrop}
        >
          <ReactFlow<StepNode>
            // React Flow 13 follows the system theme by default; follow the dashboard's instead.
            forceColorMode={colorMode}
            nodes={displayNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            onNodeDragStart={() => !readOnly && remember()}
            onBeforeDelete={async () => {
              if (readOnly) return false;
              remember();
              return true;
            }}
            onPaneClick={() => setSelectedId(null)}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            elementsSelectable
            selectionOnDrag
            panOnDrag={[1, 2]}
            panOnScroll
            multiSelectionKeyCode={["Shift", "Meta", "Control"]}
            deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            minZoom={0.2}
            maxZoom={2}
            proOptions={{ hideAttribution: true }}
            defaultEdgeOptions={edgeStyle}
          >
            <Background gap={20} size={1} />
            <Controls showInteractive={false} position="bottom-right" />
            <MiniMap pannable zoomable position="bottom-left" className="!rounded-lg !border" />
          </ReactFlow>

          {nodes.length === 0 && !chooseTemplate && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <div className="rounded-xl border border-dashed bg-card/80 p-6 text-center text-sm text-muted-foreground">
                <CircleDashed className="mx-auto mb-2 size-6" />
                Drag a trigger from the left to start the journey.
              </div>
            </div>
          )}

          {showIssues && (
            <div className="absolute top-3 left-3 z-10 w-80 rounded-xl border bg-card p-3 shadow-lg">
              <p className="mb-2 text-sm font-semibold">
                {validation.issues.length === 0 ? "No problems found" : "Checks before publishing"}
              </p>
              {validation.issues.length === 0 ? (
                <p className="text-xs text-muted-foreground">Every step is set up and connected.</p>
              ) : (
                <ul className="max-h-72 space-y-1.5 overflow-y-auto">
                  {validation.issues.map((i, n) => (
                    <IssueLine
                      key={n}
                      issue={i}
                      onSelect={i.nodeId ? () => focusNode(i.nodeId!) : undefined}
                    />
                  ))}
                </ul>
              )}
            </div>
          )}

          {chooseTemplate && (
            <div className="absolute inset-0 z-20 grid place-items-center bg-background/70 backdrop-blur-sm">
              <div className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl border bg-card p-6 shadow-xl">
                {aiWizard ? (
                  <AiWizard
                    campaignId={campaignId}
                    onUse={applyTemplate}
                    onBack={() => setAiWizard(false)}
                  />
                ) : (
                  <>
                    <h2 className="text-lg font-semibold">How should this journey start?</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Pick a starting point. You can change every step afterwards.
                    </p>
                    <div className="mt-4 grid gap-3">
                      <button
                        type="button"
                        onClick={() => setAiWizard(true)}
                        disabled={!ai.available}
                        className="rounded-xl border border-violet/40 bg-violet-soft/30 p-4 text-left transition-colors enabled:hover:border-violet enabled:hover:bg-violet-soft/60 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <p className="flex items-center gap-1.5 text-sm font-semibold">
                          <Sparkles className="size-4 text-violet" /> Describe it and let AI draft
                          it
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {ai.reason ??
                            "Say what should happen in your own words. You review the draft before using it."}
                        </p>
                      </button>
                      {flowTemplates.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => applyTemplate(t.graph)}
                          className="rounded-xl border p-4 text-left transition-colors hover:border-violet hover:bg-violet-soft/40"
                        >
                          <p className="text-sm font-semibold">{t.name}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{t.description}</p>
                          <p className="mt-2 text-[11px] text-muted-foreground">
                            {t.graph.nodes.length} steps
                          </p>
                        </button>
                      ))}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mt-3"
                      onClick={() => setChooseTemplate(false)}
                    >
                      Keep the current flow
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {assistantOpen ? (
          <AiAssistant
            campaignId={campaignId}
            graph={graph}
            readOnly={readOnly}
            key={recommendation?.id ?? "assistant"}
            seed={
              recommendation
                ? { title: recommendation.title, instruction: recommendation.changeInstruction! }
                : undefined
            }
            onApply={(g) => {
              if (recommendation) pendingRecommendation.current = recommendation.id;
              applyAiEdit(g);
            }}
            onClose={() => setAssistantOpen(false)}
          />
        ) : (
          selected && (
            <NodeSettings
              key={selected.id}
              campaignId={campaignId}
              node={selected}
              readOnly={readOnly}
              onChange={updateSelected}
              onDelete={deleteSelected}
              onDuplicate={duplicateSelected}
              onClose={() => setSelectedId(null)}
            />
          )
        )}
      </div>

      <Dialog open={confirmPublish} onOpenChange={setConfirmPublish}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {live
                ? `Publish version ${(server.publishedVersion ?? 0) + 1}?`
                : "Publish this journey?"}
            </DialogTitle>
            <DialogDescription>
              {live
                ? "New participants start on the new version. People already in a journey finish on the version they started."
                : "Everyone who joins the campaign from now on follows this journey."}
              {demo
                ? " Demo mode: this only marks the version as live in this browser."
                : " Points and tags it gives are real."}
            </DialogDescription>
          </DialogHeader>
          {validation.issues.length > 0 && (
            <ul className="max-h-40 space-y-1 overflow-y-auto">
              {validation.issues.map((i, n) => (
                <IssueLine key={n} issue={i} />
              ))}
            </ul>
          )}
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
            <Button
              disabled={publish.isPending}
              onClick={async () => {
                try {
                  const result = await publish.mutateAsync(revision);
                  setServer(result);
                  setConfirmPublish(false);
                } catch {
                  // The toast explains; issues stay visible on the canvas.
                }
              }}
            >
              <Rocket /> Publish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SaveStatus({
  state,
  readOnly,
  onRetry,
  onReload,
}: {
  state: SaveState;
  readOnly: boolean;
  onRetry: () => void;
  onReload: () => void;
}) {
  if (readOnly) return <span className="text-xs text-muted-foreground">View only</span>;
  const base = "inline-flex items-center gap-1 text-xs";
  switch (state) {
    case "saved":
      return (
        <span className={cn(base, "text-muted-foreground")} role="status">
          <Check className="size-3.5" /> Saved
        </span>
      );
    case "dirty":
      return (
        <span className={cn(base, "text-muted-foreground")} role="status">
          Unsaved changes
        </span>
      );
    case "saving":
      return (
        <span className={cn(base, "text-muted-foreground")} role="status">
          <Loader2 className="size-3.5 animate-spin" /> Saving…
        </span>
      );
    case "error":
      return (
        <span className={cn(base, "text-destructive")} role="alert">
          Couldn’t save.{" "}
          <button type="button" className="underline" onClick={onRetry}>
            Try again
          </button>
        </span>
      );
    case "conflict":
      return (
        <span className={cn(base, "text-destructive")} role="alert">
          Someone else saved this flow.{" "}
          <button type="button" className="underline" onClick={onReload}>
            Load their version
          </button>
        </span>
      );
  }
}
