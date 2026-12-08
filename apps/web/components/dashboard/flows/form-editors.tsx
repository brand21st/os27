"use client";

import {
  ATTRIBUTE_KEY,
  MAX_QUESTIONS,
  PROFILE_KINDS,
  QUESTION_KINDS,
  QUESTION_KIND_LABELS,
  type Question,
  type QuestionKind,
  type QuizQuestion,
} from "@engage/flows";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// Step settings for phase 11 form steps: answer options and questions (forms, profile
// questions, quizzes and surveys).

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** One row per option; at least `min`, at most `max`. */
export function OptionsEditor({
  value,
  min = 2,
  max,
  disabled,
  label,
  correct,
  onCorrect,
  onChange,
}: {
  value: unknown;
  min?: number;
  max: number;
  disabled: boolean;
  /** Accessible name prefix, e.g. "Question 1 option". */
  label: string;
  /** Quizzes: the index of the right answer, chosen with a radio button per row. */
  correct?: number;
  onCorrect?: (i: number) => void;
  /** `removed`: the index of the option just removed, if any. */
  onChange: (options: string[], removed?: number) => void;
}) {
  const options = strings(value);
  const set = (i: number, text: string) => onChange(options.map((o, j) => (j === i ? text : o)));
  const remove = (i: number) =>
    onChange(
      options.filter((_, j) => j !== i),
      i,
    );
  const group = `${label}-correct`.replace(/\s+/g, "-");
  return (
    <div className="space-y-1.5">
      <ul className="space-y-1.5">
        {options.map((o, i) => (
          <li key={i} className="flex items-center gap-1.5">
            {onCorrect && (
              <input
                type="radio"
                name={group}
                className="size-4 shrink-0 accent-emerald-600"
                checked={correct === i}
                disabled={disabled}
                aria-label={`${label} ${i + 1} is the right answer`}
                onChange={() => onCorrect(i)}
              />
            )}
            <Input
              value={o}
              maxLength={60}
              disabled={disabled}
              placeholder={`Option ${i + 1}`}
              aria-label={`${label} ${i + 1}`}
              aria-invalid={!o.trim() || undefined}
              onChange={(e) => set(i, e.target.value)}
            />
            <Button
              size="icon-sm"
              variant="ghost"
              disabled={disabled || options.length <= min}
              aria-label={`Remove ${label.toLowerCase()} ${i + 1}`}
              onClick={() => remove(i)}
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || options.length >= max}
        onClick={() => onChange([...options, ""])}
      >
        <Plus /> Add option
      </Button>
    </div>
  );
}

export type QuestionsVariant = "form" | "profile" | "quiz" | "survey";

/** The next free question id: q1, q2… */
function nextId(used: { id: string }[]) {
  const ids = new Set(used.map((q) => q.id));
  for (let n = 1; ; n++) if (!ids.has(`q${n}`)) return `q${n}`;
}

const sanitizeKey = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .slice(0, 40);

/**
 * The questions of a form step. Profile questions always save their answer to a profile
 * field; quiz questions are multiple choice with one right answer (never shown to
 * participants).
 */
export function QuestionsEditor({
  variant,
  value,
  disabled,
  onChange,
}: {
  variant: QuestionsVariant;
  value: unknown;
  disabled: boolean;
  onChange: (questions: unknown[]) => void;
}) {
  const max = variant === "profile" ? 5 : MAX_QUESTIONS;
  const list = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
  const patch = (i: number, p: Record<string, unknown>) =>
    onChange(list.map((q, j) => (j === i ? { ...q, ...p } : q)));
  const move = (i: number, by: number) => {
    const next = [...list];
    const [q] = next.splice(i, 1);
    next.splice(i + by, 0, q!);
    onChange(next);
  };
  const add = () => {
    const id = nextId(list as { id: string }[]);
    const q: Question | QuizQuestion =
      variant === "quiz"
        ? { id, label: "", options: ["", ""], correct: 0 }
        : {
            id,
            label: "",
            kind: variant === "survey" ? "rating" : "text",
            options: [],
            required: true,
            saveAs: "",
          };
    onChange([...list, q]);
  };
  const kinds: readonly QuestionKind[] = variant === "profile" ? PROFILE_KINDS : QUESTION_KINDS;

  return (
    <div className="space-y-2">
      <ol className="space-y-2" aria-label="Questions">
        {list.map((q, i) => {
          const n = i + 1;
          const kind = (q.kind as QuestionKind) ?? "text";
          const saveAs = typeof q.saveAs === "string" ? q.saveAs : "";
          return (
            <li key={String(q.id ?? i)} className="space-y-1.5 rounded-lg border p-2">
              <div className="flex items-center gap-1">
                <span className="text-xs font-medium text-muted-foreground">Question {n}</span>
                <span className="flex-1" />
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={disabled || i === 0}
                  aria-label={`Move question ${n} up`}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={disabled || i === list.length - 1}
                  aria-label={`Move question ${n} down`}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={disabled || list.length <= 1}
                  aria-label={`Remove question ${n}`}
                  onClick={() => onChange(list.filter((_, j) => j !== i))}
                >
                  <X />
                </Button>
              </div>
              <Input
                value={typeof q.label === "string" ? q.label : ""}
                maxLength={150}
                disabled={disabled}
                placeholder="Write the question"
                aria-label={`Question ${n}`}
                aria-invalid={!String(q.label ?? "").trim() || undefined}
                onChange={(e) => patch(i, { label: e.target.value })}
              />

              {variant === "quiz" ? (
                <>
                  <p className="text-[11px] text-muted-foreground">
                    Answers (choose the right one)
                  </p>
                  <OptionsEditor
                    value={q.options}
                    max={6}
                    disabled={disabled}
                    label={`Question ${n} answer`}
                    correct={typeof q.correct === "number" ? q.correct : 0}
                    onCorrect={(c) => patch(i, { correct: c })}
                    onChange={(options, removed) => {
                      // Keep the right answer on the same option when another one is removed.
                      const was = Number(q.correct) || 0;
                      const c = removed !== undefined && removed < was ? was - 1 : was;
                      patch(i, { options, correct: Math.min(c, Math.max(options.length - 1, 0)) });
                    }}
                  />
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <select
                      className={selectClass}
                      value={kind}
                      disabled={disabled}
                      aria-label={`Question ${n} type`}
                      onChange={(e) => {
                        const k = e.target.value as QuestionKind;
                        const choices = k === "choice" || k === "multi";
                        const had = strings(q.options);
                        patch(i, {
                          kind: k,
                          options: choices ? (had.length ? had : ["", ""]) : [],
                        });
                      }}
                    >
                      {kinds.map((k) => (
                        <option key={k} value={k}>
                          {QUESTION_KIND_LABELS[k]}
                        </option>
                      ))}
                    </select>
                    {variant !== "profile" && (
                      <label className="flex shrink-0 items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          className="size-3.5"
                          checked={q.required === true}
                          disabled={disabled}
                          onChange={(e) => patch(i, { required: e.target.checked })}
                        />
                        Required
                      </label>
                    )}
                  </div>
                  {(kind === "choice" || kind === "multi") && (
                    <OptionsEditor
                      value={q.options}
                      max={8}
                      disabled={disabled}
                      label={`Question ${n} option`}
                      onChange={(options) => patch(i, { options })}
                    />
                  )}
                  <Input
                    value={saveAs}
                    maxLength={40}
                    disabled={disabled}
                    className="font-mono text-xs"
                    placeholder={
                      variant === "profile" ? "profile_field" : "Save as profile field (optional)"
                    }
                    aria-label={`Question ${n} profile field`}
                    aria-invalid={
                      (saveAs !== "" && !ATTRIBUTE_KEY.test(saveAs)) ||
                      (variant === "profile" && !saveAs) ||
                      undefined
                    }
                    onChange={(e) => patch(i, { saveAs: sanitizeKey(e.target.value) })}
                  />
                </>
              )}
            </li>
          );
        })}
      </ol>
      <Button size="sm" variant="outline" disabled={disabled || list.length >= max} onClick={add}>
        <Plus /> Add question
      </Button>
      <p className={cn("text-[11px] text-muted-foreground")}>
        {variant === "quiz"
          ? "Answers are checked on the server; participants never see which one is right."
          : variant === "profile"
            ? "Each answer is saved to the profile field you name, for If / Else rules and webhooks."
            : "Answers saved as profile fields can be used in If / Else rules. Free-text answers are shown only to people who can see customers."}
      </p>
    </div>
  );
}
