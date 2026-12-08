import { z } from "zod";
import type { FlowNode } from "./graph.js";

// Phase 11: forms and questions a participant answers on their journey card. This file holds
// the settings shared by those steps, what the participant is shown (never quiz answers) and
// the server-side check of a submission. The API checks and scores answers here; the database
// stores them and emits the event the step waits for.

/** Emitted when a participant answers the step their journey is waiting at. */
export const FORM_ANSWERED_EVENT = "flow.form_answered";
/** Emitted when a participant who joined submits the "Form submitted" trigger's form. */
export const FORM_SUBMITTED_EVENT = "flow.form_submitted";
/** Emitted when a participant who joined opens the campaign's tracked link. */
export const LINK_CLICKED_EVENT = "flow.link_clicked";

/** Steps whose form a participant fills in (the trigger's form starts the journey). */
export const FORM_STEP_TYPES = [
  "trigger.form_submission",
  "customer.registration_form",
  "customer.phone",
  "customer.custom_form",
  "customer.profile",
  "engagement.quiz",
  "engagement.poll",
  "engagement.survey",
] as const;
export type FormStepType = (typeof FORM_STEP_TYPES)[number];
export const isFormStep = (type: string): type is FormStepType =>
  (FORM_STEP_TYPES as readonly string[]).includes(type);

export const QUESTION_KINDS = [
  "text",
  "number",
  "choice",
  "multi",
  "yes_no",
  "rating",
  "date",
] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export const QUESTION_KIND_LABELS: Record<QuestionKind, string> = {
  text: "Text",
  number: "Number",
  choice: "One choice",
  multi: "Several choices",
  yes_no: "Yes / no",
  rating: "Rating 1-5",
  date: "Date",
};

/** Kinds a "Customer profile" step may ask (each answer becomes one profile field). */
export const PROFILE_KINDS: QuestionKind[] = ["text", "number", "choice", "yes_no", "date"];

export const MAX_QUESTIONS = 10;
export const MAX_OPTIONS = 8;
export const TEXT_MAX = 500;
/** Answers saved as profile fields keep to the field limit. */
export const SAVED_MAX = 100;

// Same rule as profile field names in nodes.ts (kept here to avoid an import cycle).
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const QUESTION_ID = /^[a-z][a-z0-9_]{0,19}$/;

const optionText = z
  .string()
  .trim()
  .min(1, "Options can't be empty.")
  .max(60, "Keep options to 60 characters.")
  .refine((v) => !CONTROL.test(v), { message: "Use a single line of text." });

const saveAs = z.union([
  z.literal(""),
  z.string().trim().regex(KEY, "Field names use a-z, 0-9 and '_', starting with a letter."),
]);

export const Question = z
  .object({
    id: z.string().regex(QUESTION_ID),
    label: z.string().trim().min(1, "Write the question.").max(150),
    kind: z.enum(QUESTION_KINDS),
    options: z.array(optionText).max(MAX_OPTIONS),
    required: z.boolean(),
    /** Also store the answer as this profile field ("" = don't). */
    saveAs,
  })
  .superRefine((q, ctx) => {
    const choices = q.kind === "choice" || q.kind === "multi";
    if (choices && q.options.length < 2) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "Add at least two options." });
    }
    if (!choices && q.options.length) {
      ctx.addIssue({
        code: "custom",
        path: ["options"],
        message: "Only choice questions have options.",
      });
    }
    if (new Set(q.options.map((o) => o.toLowerCase())).size !== q.options.length) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "Options must be different." });
    }
  });
export type Question = z.infer<typeof Question>;

const uniqueIds = (qs: { id: string }[]) => new Set(qs.map((q) => q.id)).size === qs.length;
const uniqueSaves = (qs: { saveAs: string }[]) => {
  const keys = qs.map((q) => q.saveAs).filter(Boolean);
  return new Set(keys).size === keys.length;
};

export const questionList = (max = MAX_QUESTIONS) =>
  z
    .array(Question)
    .min(1, "Add at least one question.")
    .max(max, `Ask at most ${max} questions.`)
    .refine(uniqueIds, { message: "Each question needs its own id." })
    .refine(uniqueSaves, { message: "Each profile field can be saved by one question." });

export const QuizQuestion = z
  .object({
    id: z.string().regex(QUESTION_ID),
    label: z.string().trim().min(1, "Write the question.").max(150),
    options: z.array(optionText).min(2, "Add at least two answers.").max(6),
    /** Index of the right answer in `options`. Never sent to participants. */
    correct: z.number().int().min(0).max(5),
  })
  .refine((q) => q.correct < q.options.length, {
    message: "Choose the right answer.",
    path: ["correct"],
  })
  .refine((q) => new Set(q.options.map((o) => o.toLowerCase())).size === q.options.length, {
    message: "Answers must be different.",
    path: ["options"],
  });
export type QuizQuestion = z.infer<typeof QuizQuestion>;

export const formText = {
  title: z.string().trim().min(1, "Add a title.").max(80),
  intro: z.string().trim().max(300),
  submitLabel: z.string().trim().min(1).max(30),
};
/** How long the journey waits for an answer before "No answer". */
export const answerWait = z.number().int().min(1).max(2160);

/* ------------------------------------------------------------------ what participants see */

export type PublicQuestionKind = QuestionKind | "name" | "phone";

export interface PublicQuestion {
  id: string;
  label: string;
  kind: PublicQuestionKind;
  options: string[];
  required: boolean;
  maxLength?: number;
}

/** A form as the participant sees it. Quiz answers and profile field names are left out. */
export interface PublicForm {
  nodeId: string;
  title: string;
  intro: string;
  submitLabel: string;
  questions: PublicQuestion[];
}

const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

const NAME_Q: PublicQuestion = {
  id: "name",
  label: "Your name",
  kind: "name",
  options: [],
  required: true,
  maxLength: 80,
};
const phoneQ = (required: boolean): PublicQuestion => ({
  id: "phone",
  label: "Mobile number",
  kind: "phone",
  options: [],
  required,
  maxLength: 20,
});

function publicQuestions(node: Pick<FlowNode, "type" | "config">): PublicQuestion[] {
  const c = node.config;
  switch (node.type) {
    case "customer.registration_form": {
      const phone = str(c.phone, "off");
      return phone === "off" ? [NAME_Q] : [NAME_Q, phoneQ(phone === "required")];
    }
    case "customer.phone":
      return [phoneQ(true)];
    case "engagement.quiz":
      return arr<QuizQuestion>(c.questions).map((q) => ({
        id: q.id,
        label: q.label,
        kind: "choice",
        options: q.options,
        required: true,
      }));
    case "engagement.poll":
      return [
        {
          id: "answer",
          label: str(c.question),
          kind: "choice",
          options: arr<string>(c.options),
          required: true,
        },
      ];
    default:
      return arr<Question>(c.questions).map((q) => ({
        id: q.id,
        label: q.label,
        kind: q.kind,
        options: q.options,
        required: node.type === "customer.profile" ? true : q.required,
        ...(q.kind === "text" ? { maxLength: q.saveAs ? SAVED_MAX : TEXT_MAX } : {}),
      }));
  }
}

export function publicForm(node: FlowNode): PublicForm | null {
  if (!isFormStep(node.type)) return null;
  const c = node.config;
  return {
    nodeId: node.id,
    title: str(c.title) || node.label || "A few questions",
    intro: str(c.intro),
    submitLabel: str(c.submitLabel) || "Send",
    questions: publicQuestions(node),
  };
}

/* ------------------------------------------------------------------ checking a submission */

export type AnswerValue = string | number | boolean | string[];

export interface CheckedResponse {
  ok: true;
  /** Clean answers by question id. */
  answers: Record<string, AnswerValue>;
  /** The step's port the journey takes. */
  port: string;
  /** Profile fields to set from answers. */
  saves: { key: string; value: string }[];
  /** Contact details the participant gave (registration and phone steps). */
  contact: { name?: string; phone?: string };
  /** Quizzes: right answers and questions. */
  score: number | null;
  total: number | null;
  /** Closed answers for counting (`question=value`); free text is never in here. */
  tally: string[];
}
export type CheckResult = CheckedResponse | { ok: false; errors: Record<string, string> };

/** Normalises a mobile number to +<country><number>, or null. */
export function normalizePhone(raw: string): string | null {
  const s = raw.trim().replace(/[\s().-]/g, "");
  const intl = s.startsWith("00") ? `+${s.slice(2)}` : s;
  return /^\+[1-9][0-9]{7,14}$/.test(intl) ? intl : null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function validDate(v: string) {
  if (!DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

const empty = (v: unknown) =>
  v === undefined ||
  v === null ||
  (typeof v === "string" && v.trim() === "") ||
  (Array.isArray(v) && v.length === 0);

/** One answer, cleaned, or an error message. */
function checkAnswer(
  q: PublicQuestion,
  raw: unknown,
  savedMax: boolean,
): { value: AnswerValue } | { error: string } {
  switch (q.kind) {
    case "name":
    case "text": {
      if (typeof raw !== "string") return { error: "Enter text." };
      const v = raw.trim();
      const max = q.kind === "name" ? 80 : savedMax ? SAVED_MAX : TEXT_MAX;
      if (v.length > max) return { error: `Keep it to ${max} characters.` };
      if ((q.kind === "name" || savedMax) && CONTROL.test(v))
        return { error: "Use a single line." };
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v))
        return { error: "Remove special characters." };
      return { value: v };
    }
    case "phone": {
      const v = typeof raw === "string" ? normalizePhone(raw) : null;
      return v
        ? { value: v }
        : { error: "Enter a mobile number with its country code, like +44 7700 900123." };
    }
    case "number": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : NaN;
      if (!Number.isFinite(n) || Math.abs(n) > 1_000_000_000) return { error: "Enter a number." };
      return { value: n };
    }
    case "choice":
      return typeof raw === "string" && q.options.includes(raw)
        ? { value: raw }
        : { error: "Choose one of the options." };
    case "multi": {
      if (!Array.isArray(raw) || raw.some((x) => typeof x !== "string" || !q.options.includes(x))) {
        return { error: "Choose from the options." };
      }
      const picked = q.options.filter((o) => raw.includes(o));
      if (savedMax && picked.join(", ").length > SAVED_MAX)
        return { error: "Choose fewer options." };
      return { value: picked };
    }
    case "yes_no":
      return typeof raw === "boolean" ? { value: raw } : { error: "Choose yes or no." };
    case "rating":
      return typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= 5
        ? { value: raw }
        : { error: "Choose 1 to 5." };
    case "date":
      return typeof raw === "string" && validDate(raw)
        ? { value: raw }
        : { error: "Enter a date." };
  }
}

const asText = (v: AnswerValue) =>
  Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "yes" : "no") : String(v);

/**
 * Checks a participant's answers against the step's settings. `config` must already be valid
 * for the step (it comes from a published version).
 */
export function checkResponse(node: FlowNode, input: unknown): CheckResult {
  if (!isFormStep(node.type)) return { ok: false, errors: { _: "This step has no form." } };
  const raw =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const c = node.config;
  const questions = publicQuestions(node);
  const saveKeys = new Map<string, string>(
    node.type === "engagement.poll"
      ? str(c.saveAs)
        ? [["answer", str(c.saveAs)]]
        : []
      : arr<Question>(c.questions)
          .filter((q) => q.saveAs)
          .map((q) => [q.id, q.saveAs]),
  );

  const answers: Record<string, AnswerValue> = {};
  const errors: Record<string, string> = {};
  for (const q of questions) {
    const v = raw[q.id];
    if (empty(v)) {
      if (q.required) errors[q.id] = "Please answer this.";
      continue;
    }
    const checked = checkAnswer(q, v, saveKeys.has(q.id));
    if ("error" in checked) errors[q.id] = checked.error;
    else answers[q.id] = checked.value;
  }
  const known = new Set(questions.map((q) => q.id));
  if (Object.keys(raw).some((k) => !known.has(k))) errors._ = "Unknown question.";
  if (Object.keys(errors).length) return { ok: false, errors };

  const saves = [...saveKeys]
    .filter(([id]) => answers[id] !== undefined)
    .map(([id, key]) => ({ key, value: asText(answers[id]!) }))
    .filter((s) => s.value !== "");
  const contact: CheckedResponse["contact"] = {};
  if (typeof answers.name === "string" && node.type === "customer.registration_form") {
    contact.name = answers.name;
  }
  if (typeof answers.phone === "string") contact.phone = answers.phone;

  const tally: string[] = [];
  let score: number | null = null;
  let total: number | null = null;
  let port = node.type === "trigger.form_submission" ? "out" : "answered";

  if (node.type === "engagement.quiz") {
    const qs = arr<QuizQuestion>(c.questions);
    score = 0;
    total = qs.length;
    for (const q of qs) {
      const right = answers[q.id] === q.options[q.correct];
      if (right) score++;
      tally.push(`${q.id}=${right ? "right" : "wrong"}`);
    }
    port = score >= Number(c.passCount) ? "passed" : "failed";
  } else {
    for (const q of questions) {
      const v = answers[q.id];
      if (v === undefined) continue;
      if (q.kind === "choice" || q.kind === "yes_no" || q.kind === "rating") {
        tally.push(`${q.id}=${asText(v)}`);
      } else if (q.kind === "multi") {
        for (const o of v as string[]) tally.push(`${q.id}=${o}`);
      }
    }
    if (node.type === "engagement.poll" && c.branchByAnswer === true) {
      port = `o${arr<string>(c.options).indexOf(answers.answer as string) + 1}`;
    }
  }
  return { ok: true, answers, port, saves, contact, score, total, tally };
}
