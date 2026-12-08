"use client";

import type { PublicForm, PublicQuestion } from "@engage/flows";
import { CircleCheck, Star } from "lucide-react";
import { useState } from "react";
import { ApiError } from "@/lib/dashboard/api";
import { useAnswerForm } from "@/lib/fest/queries";
import { cn } from "@/lib/utils";
import { festError } from "./errors";
import { FestButton } from "./shell";

type Value = string | number | boolean | string[];

const fieldClass =
  "w-full rounded-xl border border-lichen bg-white px-3.5 py-2.5 text-[15px] text-forest outline-none focus-visible:border-moss focus-visible:ring-3 focus-visible:ring-turmeric/50 aria-invalid:border-red-600";

/**
 * A form from the journey (registration, phone, custom and profile forms, quizzes, polls and
 * surveys, or the form that starts the journey). Answers are checked and scored on the server;
 * quiz answers are never on the page.
 */
export function JourneyForm({ campaignId, form }: { campaignId: string; form: PublicForm }) {
  const answer = useAnswerForm(campaignId);
  const [values, setValues] = useState<Record<string, Value>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ score?: number; total?: number } | null>(null);
  const set = (id: string, v: Value) => {
    setValues((s) => ({ ...s, [id]: v }));
    setErrors((e) => {
      const rest = { ...e };
      delete rest[id];
      return rest;
    });
  };

  if (result) {
    return (
      <div
        className="mt-3 flex items-start gap-2 rounded-xl bg-lichen/50 px-4 py-3 text-sm text-forest"
        role="status"
      >
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden />
        <span>
          {result.total
            ? `Thanks! You got ${result.score} of ${result.total} right.`
            : "Thanks, we've got your answers."}{" "}
          Your next step will appear here in a moment.
        </span>
      </div>
    );
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const missing: Record<string, string> = {};
    for (const q of form.questions) {
      const v = values[q.id];
      const empty = v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
      if (q.required && empty) missing[q.id] = "Please answer this.";
    }
    if (Object.keys(missing).length) {
      setErrors(missing);
      return;
    }
    answer.mutate(
      { nodeId: form.nodeId, answers: values },
      {
        onSuccess: (r) => setResult({ score: r.score, total: r.total }),
        onError: (err) => {
          const details = err instanceof ApiError ? err.details : undefined;
          const fieldErrors =
            details && typeof details === "object" && "errors" in details
              ? ((details as { errors: Record<string, string> }).errors ?? {})
              : {};
          setErrors(Object.keys(fieldErrors).length ? fieldErrors : { _: festError(err) });
        },
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="mt-3 space-y-4" aria-label={form.title}>
      {form.intro ? <p className="text-sm text-forest-ink/80">{form.intro}</p> : null}
      {form.questions.map((q) => (
        <QuestionField
          key={q.id}
          formId={form.nodeId}
          question={q}
          value={values[q.id]}
          error={errors[q.id]}
          onChange={(v) => set(q.id, v)}
        />
      ))}
      {errors._ ? (
        <p className="text-sm text-red-700" role="alert">
          {errors._}
        </p>
      ) : null}
      <FestButton type="submit" className="w-full" disabled={answer.isPending}>
        {answer.isPending ? "Sending…" : form.submitLabel}
      </FestButton>
    </form>
  );
}

function QuestionField({
  formId,
  question: q,
  value,
  error,
  onChange,
}: {
  formId: string;
  question: PublicQuestion;
  value: Value | undefined;
  error?: string;
  onChange: (v: Value) => void;
}) {
  const id = `${formId}-${q.id}`;
  const errId = `${id}-error`;
  const common = {
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errId : undefined,
  } as const;
  const label = (
    <>
      {q.label}
      {!q.required ? <span className="font-normal text-forest-ink/60"> (optional)</span> : null}
    </>
  );

  let control: React.ReactNode;
  if (q.kind === "choice" || q.kind === "multi" || q.kind === "yes_no" || q.kind === "rating") {
    const options: { key: string; label: React.ReactNode; v: Value; on: boolean }[] =
      q.kind === "yes_no"
        ? [
            { key: "yes", label: "Yes", v: true, on: value === true },
            { key: "no", label: "No", v: false, on: value === false },
          ]
        : q.kind === "rating"
          ? [1, 2, 3, 4, 5].map((n) => ({
              key: String(n),
              label: (
                <span className="inline-flex items-center gap-1">
                  {n}
                  <Star className="size-3.5" aria-hidden />
                </span>
              ),
              v: n,
              on: value === n,
            }))
          : q.options.map((o) => ({
              key: o,
              label: o,
              v: o,
              on: q.kind === "multi" ? Array.isArray(value) && value.includes(o) : value === o,
            }));
    const multi = q.kind === "multi";
    return (
      <fieldset className="space-y-2" {...common}>
        <legend className="mb-2 text-sm font-semibold text-forest">{label}</legend>
        <div className={cn("flex flex-wrap gap-2", q.kind === "choice" && "flex-col")}>
          {options.map((o) => (
            <label
              key={o.key}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[15px] transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-turmeric/50",
                o.on
                  ? "border-moss bg-lichen/60 text-forest"
                  : "border-lichen bg-white text-forest-ink",
              )}
            >
              <input
                type={multi ? "checkbox" : "radio"}
                name={id}
                className="size-4 accent-moss"
                checked={o.on}
                onChange={() => {
                  if (!multi) return onChange(o.v);
                  const cur = Array.isArray(value) ? value : [];
                  onChange(o.on ? cur.filter((x) => x !== o.v) : [...cur, o.v as string]);
                }}
              />
              {o.label}
            </label>
          ))}
        </div>
        {error ? (
          <p id={errId} className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </fieldset>
    );
  }

  if (q.kind === "text" && (q.maxLength ?? 0) > 100) {
    control = (
      <textarea
        id={id}
        rows={3}
        maxLength={q.maxLength}
        className={fieldClass}
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(e.target.value)}
        {...common}
      />
    );
  } else {
    const type =
      q.kind === "number"
        ? "number"
        : q.kind === "date"
          ? "date"
          : q.kind === "phone"
            ? "tel"
            : "text";
    control = (
      <input
        id={id}
        type={type}
        inputMode={q.kind === "number" ? "decimal" : q.kind === "phone" ? "tel" : undefined}
        autoComplete={q.kind === "name" ? "name" : q.kind === "phone" ? "tel" : undefined}
        placeholder={q.kind === "phone" ? "+91 98765 43210" : undefined}
        maxLength={q.maxLength}
        className={fieldClass}
        value={typeof value === "string" || typeof value === "number" ? String(value) : ""}
        onChange={(e) => onChange(e.target.value)}
        {...common}
      />
    );
  }
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-forest">
        {label}
      </label>
      {control}
      {q.kind === "phone" ? (
        <p className="text-xs text-forest-ink/60">Include your country code.</p>
      ) : null}
      {error ? (
        <p id={errId} className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
