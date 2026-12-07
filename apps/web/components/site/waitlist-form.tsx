"use client";

import * as React from "react";
import { CheckCircle2, Loader2, ChevronDown } from "lucide-react";
import { joinWaitlist } from "@/app/actions/waitlist";
import {
  businessTypes,
  intents,
  waitlistSchema,
  type WaitlistField,
  type WaitlistState,
} from "@/lib/waitlist-schema";
import { intentLabels, type WaitlistIntent } from "@/lib/site";
import { WAITLIST_EVENT } from "./cta-link";
import { ctaClasses } from "@/lib/cta";
import { cn } from "@/lib/utils";

const successCopy: Record<WaitlistIntent, { title: string; body: string }> = {
  "early-access": {
    title: "You're on the waitlist",
    body: "We'll email you when your early access is ready.",
  },
  demo: {
    title: "Demo request received",
    body: "We'll email you to find a time that works.",
  },
  sales: {
    title: "Message sent to sales",
    body: "Someone from our team will reply by email.",
  },
};

const submitLabel: Record<WaitlistIntent, string> = {
  "early-access": "Join the waitlist",
  demo: "Request a demo",
  sales: "Contact sales",
};

function Field({
  id,
  label,
  optional,
  error,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="flex items-baseline justify-between text-sm font-medium text-ink">
        {label}
        {optional && <span className="text-xs font-normal text-ink/45">Optional</span>}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-[13px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

const inputCls =
  "block w-full rounded-xl border border-input bg-white px-3.5 py-2.5 text-[15px] text-ink placeholder:text-ink/30 transition-[border-color,box-shadow] outline-none focus:border-violet focus:ring-4 focus:ring-violet/15 aria-[invalid=true]:border-destructive";

export function WaitlistForm() {
  const [state, formAction, pending] = React.useActionState<WaitlistState, FormData>(
    joinWaitlist,
    { status: "idle" },
  );
  const [intent, setIntent] = React.useState<WaitlistIntent>("early-access");
  const [clientErrors, setClientErrors] = React.useState<Partial<Record<WaitlistField, string>>>({});
  const [submitted, setSubmitted] = React.useState(false);
  const formRef = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    const onIntent = (e: Event) => setIntent((e as CustomEvent<WaitlistIntent>).detail);
    // Deep links such as /#book-demo or /#contact (used by the footer and
    // legal pages) preselect the matching request type.
    const fromHash = () => {
      const h = window.location.hash;
      if (h === "#book-demo") setIntent("demo");
      else if (h === "#contact") setIntent("sales");
    };
    fromHash();
    window.addEventListener(WAITLIST_EVENT, onIntent);
    window.addEventListener("hashchange", fromHash);
    return () => {
      window.removeEventListener(WAITLIST_EVENT, onIntent);
      window.removeEventListener("hashchange", fromHash);
    };
  }, []);

  const serverErrors = state.status === "error" ? state.fieldErrors ?? {} : {};
  const errors = { ...serverErrors, ...clientErrors };

  const validate = (form: HTMLFormElement) => {
    const fd = new FormData(form);
    const r = waitlistSchema.safeParse(Object.fromEntries(fd.entries()));
    if (r.success) return {};
    const out: Partial<Record<WaitlistField, string>> = {};
    for (const i of r.error.issues) {
      const k = i.path[0] as WaitlistField;
      if (!out[k]) out[k] = i.message;
    }
    return out;
  };

  const revalidate = () => {
    if (!submitted || !formRef.current) return;
    setClientErrors(validate(formRef.current));
  };

  if (state.status === "success") {
    const c = successCopy[state.intent];
    return (
      <div role="status" className="rounded-3xl border border-violet/30 bg-violet-soft p-8 text-center">
        <CheckCircle2 className="mx-auto size-10 text-violet" aria-hidden />
        <p className="mt-4 text-xl font-semibold tracking-tight text-ink">
          {state.duplicate ? "You're already on the list" : c.title}
        </p>
        <p className="mx-auto mt-2 max-w-sm text-[15px] text-graphite">
          {state.duplicate ? "We already have your request — no need to submit again." : c.body}
        </p>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      action={formAction}
      noValidate
      onSubmit={(e) => {
        setSubmitted(true);
        const errs = validate(e.currentTarget);
        setClientErrors(errs);
        if (Object.keys(errs).length) {
          e.preventDefault();
          const first = Object.keys(errs)[0];
          e.currentTarget.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
        }
      }}
      onChange={revalidate}
      className="relative space-y-5 rounded-3xl border border-rule bg-white p-6 shadow-[0_30px_80px_-40px_rgb(0_0_0/0.25)] sm:p-8"
      aria-describedby={state.status === "error" ? "waitlist-form-error" : undefined}
    >
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink">I&apos;d like to</legend>
        <div className="grid grid-cols-3 gap-1 rounded-full bg-paper p-1 ring-1 ring-rule">
          {intents.map((i) => (
            <label
              key={i}
              className={cn(
                "cursor-pointer rounded-full px-2 py-2 text-center text-[13px] font-medium transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-violet",
                intent === i ? "bg-white text-ink shadow-sm ring-1 ring-rule" : "text-graphite hover:text-ink",
              )}
            >
              <input
                type="radio"
                name="intent"
                value={i}
                checked={intent === i}
                onChange={() => setIntent(i)}
                className="sr-only"
              />
              {intentLabels[i]}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="wl-name" label="Full name" error={errors.name}>
          <input
            id="wl-name"
            name="name"
            autoComplete="name"
            className={inputCls}
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? "wl-name-error" : undefined}
            placeholder="Priya Menon"
          />
        </Field>
        <Field id="wl-email" label="Work email" error={errors.email}>
          <input
            id="wl-email"
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            className={inputCls}
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? "wl-email-error" : undefined}
            placeholder="priya@business.com"
          />
        </Field>
        <Field id="wl-business" label="Business name" optional error={errors.businessName}>
          <input
            id="wl-business"
            name="businessName"
            autoComplete="organization"
            className={inputCls}
            aria-invalid={!!errors.businessName}
            aria-describedby={errors.businessName ? "wl-business-error" : undefined}
          />
        </Field>
        <Field id="wl-type" label="Type of business" error={errors.businessType}>
          <div className="relative">
            <select
              id="wl-type"
              name="businessType"
              defaultValue=""
              className={cn(inputCls, "appearance-none pr-10 [&>option]:bg-white")}
              aria-invalid={!!errors.businessType}
              aria-describedby={errors.businessType ? "wl-type-error" : undefined}
            >
              <option value="" disabled>
                Choose one
              </option>
              {businessTypes.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-ink/40" aria-hidden />
          </div>
        </Field>
      </div>

      <Field id="wl-message" label="Anything we should know?" optional error={errors.message}>
        <textarea
          id="wl-message"
          name="message"
          rows={3}
          className={cn(inputCls, "resize-y")}
          aria-invalid={!!errors.message}
          aria-describedby={errors.message ? "wl-message-error" : undefined}
          placeholder="e.g. We run 3 cafés and want a loyalty programme."
        />
      </Field>

      {/* honeypot */}
      <div aria-hidden className="absolute -left-[9999px] size-px overflow-hidden">
        <label>
          Website
          <input type="text" name="company_website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      {state.status === "error" && (
        <p id="waitlist-form-error" role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {state.message}
        </p>
      )}

      <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center">
        <button type="submit" disabled={pending} className={cn(ctaClasses("primary", "lg"), "w-full sm:w-auto")}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {pending ? "Sending…" : submitLabel[intent]}
        </button>
        <p className="text-xs text-graphite">We&apos;ll only use your details to contact you about Engage OS.</p>
      </div>
    </form>
  );
}
