"use client";

import { useEffect, useState } from "react";
import {
  Controller,
  useFieldArray,
  useWatch,
  type Control,
  type FieldErrors,
  type UseFormRegister,
  type UseFormSetValue,
} from "react-hook-form";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Globe,
  GripVertical,
  MapPin,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import type {
  DigitalVerification,
  HuntCheckpointInput,
  HuntInput,
  HuntInputParsed,
  PhysicalVerification,
} from "@/lib/dashboard/contracts";
import { FieldError } from "../network/shared";
import { OptionSelect } from "../qr/qr-form";
import { DIGITAL_VERIFICATION, PHYSICAL_VERIFICATION } from "./shared";

export type LocationOption = { id: string; name: string; hint?: string; businessId: string };

type Ctl = Control<HuntInput, unknown, HuntInputParsed>;

export const NEW_CHECKPOINT: Record<"physical" | "digital", HuntCheckpointInput> = {
  physical: {
    kind: "physical",
    name: "",
    clue: "",
    points: 100,
    locationId: "",
    verification: "rotating_qr",
    question: "",
    answer: "",
  },
  digital: {
    kind: "digital",
    name: "",
    clue: "",
    points: 50,
    locationId: "",
    verification: "quiz",
    question: "",
    answer: "",
  },
};

function VerificationChoice<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (v: T) => void;
  options: Record<T, { label: string; help: string }>;
  label: string;
}) {
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as T)} aria-label={label}>
      {(Object.keys(options) as T[]).map((k) => (
        <label
          key={k}
          className="flex cursor-pointer items-start gap-2 rounded-md border p-2 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5"
        >
          <RadioGroupItem value={k} className="mt-0.5" aria-label={options[k].label} />
          <span>
            <span className="block font-medium">{options[k].label}</span>
            <span className="block text-xs text-muted-foreground">{options[k].help}</span>
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}

function CheckpointBody({
  index,
  control,
  register,
  errors,
  setValue,
  locations,
}: {
  index: number;
  control: Ctl;
  register: UseFormRegister<HuntInput>;
  errors: FieldErrors<HuntInput>["checkpoints"];
  setValue: UseFormSetValue<HuntInput>;
  locations: LocationOption[];
}) {
  const e = Array.isArray(errors) ? errors[index] : undefined;
  const [kind, verification] = useWatch({
    control,
    name: [`checkpoints.${index}.kind`, `checkpoints.${index}.verification`],
  });
  const id = (f: string) => `cp-${index}-${f}`;

  const switchKind = (k: "physical" | "digital") => {
    setValue(`checkpoints.${index}.kind`, k, { shouldDirty: true });
    setValue(`checkpoints.${index}.verification`, NEW_CHECKPOINT[k].verification, {
      shouldDirty: true,
    });
    if (k === "digital") setValue(`checkpoints.${index}.locationId`, "", { shouldDirty: true });
  };

  return (
    <div className="space-y-4 border-t p-3">
      <RadioGroup
        value={kind}
        onValueChange={(v) => switchKind(v as "physical" | "digital")}
        aria-label="Checkpoint type"
        className="grid-cols-2"
      >
        {(
          [
            ["physical", MapPin, "In person", "At a participating location"],
            ["digital", Globe, "Online", "A quiz or a secret code"],
          ] as const
        ).map(([k, Icon, title, help]) => (
          <label
            key={k}
            className="flex cursor-pointer items-start gap-2 rounded-md border p-2 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5"
          >
            <RadioGroupItem value={k} className="mt-0.5" aria-label={title} />
            <span>
              <span className="flex items-center gap-1 font-medium">
                <Icon className="size-3.5 text-muted-foreground" /> {title}
              </span>
              <span className="block text-xs text-muted-foreground">{help}</span>
            </span>
          </label>
        ))}
      </RadioGroup>

      <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
        <div className="space-y-1.5">
          <Label htmlFor={id("name")}>Name</Label>
          <Input
            id={id("name")}
            {...register(`checkpoints.${index}.name`)}
            aria-invalid={!!e?.name}
          />
          <FieldError message={e?.name?.message} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("points")}>Points</Label>
          <Input
            id={id("points")}
            type="number"
            min={0}
            {...register(`checkpoints.${index}.points`)}
            aria-invalid={!!e?.points}
          />
          <FieldError message={e?.points?.message} />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={id("clue")}>Clue</Label>
        <Textarea
          id={id("clue")}
          rows={2}
          {...register(`checkpoints.${index}.clue`)}
          aria-invalid={!!e?.clue}
        />
        <p className="text-xs text-muted-foreground">Shown to players before they find it.</p>
        <FieldError message={e?.clue?.message} />
      </div>

      {kind === "physical" ? (
        <>
          <div className="space-y-1.5">
            <Label>Location</Label>
            <Controller
              control={control}
              name={`checkpoints.${index}.locationId`}
              render={({ field }) => (
                <OptionSelect
                  label="Location"
                  value={field.value}
                  onChange={field.onChange}
                  options={locations}
                  placeholder={
                    locations.length ? "Choose a location" : "Choose participating businesses first"
                  }
                  invalid={!!e?.locationId}
                />
              )}
            />
            <FieldError message={e?.locationId?.message} />
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Verification</p>
            <Controller
              control={control}
              name={`checkpoints.${index}.verification`}
              render={({ field }) => (
                <VerificationChoice<PhysicalVerification>
                  label="Verification"
                  value={field.value}
                  onChange={field.onChange}
                  options={PHYSICAL_VERIFICATION}
                />
              )}
            />
            <FieldError message={e?.verification?.message} />
          </div>
        </>
      ) : (
        <>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Verification</p>
            <Controller
              control={control}
              name={`checkpoints.${index}.verification`}
              render={({ field }) => (
                <VerificationChoice<DigitalVerification>
                  label="Verification"
                  value={field.value}
                  onChange={field.onChange}
                  options={DIGITAL_VERIFICATION}
                />
              )}
            />
          </div>
          {verification === "quiz" && (
            <div className="space-y-1.5">
              <Label htmlFor={id("question")}>Question</Label>
              <Input
                id={id("question")}
                {...register(`checkpoints.${index}.question`)}
                aria-invalid={!!e?.question}
              />
              <FieldError message={e?.question?.message} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={id("answer")}>
              {verification === "quiz" ? "Answer" : "Secret code"}
            </Label>
            <Input
              id={id("answer")}
              autoComplete="off"
              {...register(`checkpoints.${index}.answer`)}
              aria-invalid={!!e?.answer}
            />
            <p className="text-xs text-muted-foreground">
              Checked on the server, ignoring case and spaces. Never sent to players.
            </p>
            <FieldError message={e?.answer?.message} />
          </div>
        </>
      )}
    </div>
  );
}

export function JourneyEditor({
  control,
  register,
  errors,
  setValue,
  locations,
  focus,
}: {
  control: Ctl;
  register: UseFormRegister<HuntInput>;
  errors: FieldErrors<HuntInput>;
  setValue: UseFormSetValue<HuntInput>;
  locations: LocationOption[];
  /** Open and scroll to this checkpoint; `nonce` lets the same index be focused again. */
  focus?: { index: number; nonce: number } | null;
}) {
  const { fields, append, remove, move } = useFieldArray({
    control,
    name: "checkpoints",
    keyName: "key",
  });
  const values = useWatch({ control, name: "checkpoints" });
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const [announce, setAnnounce] = useState("");
  const cpErrors = errors.checkpoints;

  // Open a focused checkpoint during render (like pendingOpen below), then scroll to it.
  const [handledFocus, setHandledFocus] = useState<number | null>(null);
  const focusKey = focus ? fields[focus.index]?.key : undefined;
  if (focus && focusKey && handledFocus !== focus.nonce) {
    setHandledFocus(focus.nonce);
    setOpen((s) => new Set(s).add(focusKey));
  }
  useEffect(() => {
    if (focus) {
      document
        .getElementById(`checkpoint-${focus.index}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [focus]);

  const toggle = (key: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  const moveTo = (from: number, to: number) => {
    if (to < 0 || to >= fields.length || from === to) return;
    move(from, to);
    setAnnounce(`Moved ${values?.[from]?.name || "checkpoint"} to position ${to + 1}`);
  };

  const add = (kind: "physical" | "digital") => {
    append({ ...NEW_CHECKPOINT[kind] });
    // The new field's key only exists after render; open it by index on the next pass.
    setPendingOpen(fields.length);
  };
  const [pendingOpen, setPendingOpen] = useState<number | null>(null);
  if (pendingOpen !== null && fields[pendingOpen]) {
    setOpen((s) => new Set(s).add(fields[pendingOpen].key));
    setPendingOpen(null);
  }

  return (
    <div className="space-y-3">
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      {fields.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No checkpoints yet. Add in-person stops at participating locations, and online steps like
          a quiz.
        </p>
      ) : (
        <ol className="space-y-2">
          {fields.map((f, i) => {
            const v = values?.[i];
            const isOpen = open.has(f.key);
            const hasError = Array.isArray(cpErrors) && !!cpErrors[i];
            const locName = locations.find((l) => l.id === v?.locationId)?.name;
            return (
              <li
                key={f.key}
                id={`checkpoint-${i}`}
                onDragOver={(e) => {
                  if (!drag) return;
                  e.preventDefault();
                  if (drag.over !== i) setDrag({ ...drag, over: i });
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (drag) moveTo(drag.from, i);
                  setDrag(null);
                }}
                className={cn(
                  "rounded-lg border bg-card transition-shadow",
                  hasError && "border-destructive/60",
                  drag?.over === i && drag.from !== i && "ring-2 ring-primary/50",
                  drag?.from === i && "opacity-50",
                )}
              >
                <div className="flex items-center gap-1.5 p-2">
                  <span
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      setDrag({ from: i, over: i });
                    }}
                    onDragEnd={() => setDrag(null)}
                    className="cursor-grab rounded p-1 text-muted-foreground hover:bg-muted active:cursor-grabbing"
                    title="Drag to reorder"
                    aria-hidden
                  >
                    <GripVertical className="size-4" />
                  </span>
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                    {i + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => toggle(f.key)}
                    aria-expanded={isOpen}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {v?.kind === "digital" ? (
                      <Globe className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <MapPin className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {v?.name || (
                          <span className="text-muted-foreground">Untitled checkpoint</span>
                        )}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {v?.kind === "digital"
                          ? DIGITAL_VERIFICATION[v.verification as DigitalVerification]?.label
                          : (locName ?? "No location yet")}
                        {" · "}
                        {Number(v?.points) || 0} pts
                      </span>
                    </span>
                    {hasError && (
                      <span className="inline-flex items-center gap-1 text-xs text-destructive">
                        <AlertCircle className="size-3.5" /> Needs attention
                      </span>
                    )}
                    <ChevronDown
                      className={cn("size-4 shrink-0 transition-transform", isOpen && "rotate-180")}
                    />
                  </button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={i === 0}
                    onClick={() => moveTo(i, i - 1)}
                    aria-label={`Move ${v?.name || "checkpoint"} up`}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={i === fields.length - 1}
                    onClick={() => moveTo(i, i + 1)}
                    aria-label={`Move ${v?.name || "checkpoint"} down`}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => {
                      remove(i);
                      setAnnounce(`Removed ${v?.name || "checkpoint"}`);
                    }}
                    aria-label={`Remove ${v?.name || "checkpoint"}`}
                  >
                    <Trash2 />
                  </Button>
                </div>
                {(isOpen || hasError) && (
                  <CheckpointBody
                    index={i}
                    control={control}
                    register={register}
                    errors={cpErrors}
                    setValue={setValue}
                    locations={locations}
                  />
                )}
              </li>
            );
          })}
        </ol>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => add("physical")}>
          <MapPin /> Add in-person checkpoint
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => add("digital")}>
          <Globe /> Add online checkpoint
        </Button>
      </div>
      {!Array.isArray(cpErrors) && cpErrors?.message && <FieldError message={cpErrors.message} />}
    </div>
  );
}
