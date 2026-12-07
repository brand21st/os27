import { z } from "zod";

export const businessTypes = [
  "Retail store",
  "Restaurant or café",
  "E-commerce brand",
  "Shopping mall",
  "Events or festival",
  "Agency",
  "Enterprise",
  "Other",
] as const;

export const intents = ["early-access", "demo", "sales"] as const;

export const waitlistSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Enter your name (at least 2 characters).")
    .max(120, "Name must be 120 characters or fewer."),
  email: z
    .string()
    .trim()
    .min(1, "Enter your work email.")
    .max(254, "Email is too long.")
    .email("Enter a valid email address, like name@business.com."),
  businessName: z
    .string()
    .trim()
    .max(160, "Business name must be 160 characters or fewer.")
    .optional()
    .or(z.literal("")),
  businessType: z.enum(businessTypes, { message: "Choose the type of business." }),
  intent: z.enum(intents),
  message: z
    .string()
    .trim()
    .max(1000, "Keep your message under 1,000 characters.")
    .optional()
    .or(z.literal("")),
});

export type WaitlistInput = z.infer<typeof waitlistSchema>;
export type WaitlistField = keyof WaitlistInput;

export type WaitlistState =
  | { status: "idle" }
  | { status: "success"; intent: WaitlistInput["intent"]; duplicate?: boolean }
  | {
      status: "error";
      message: string;
      fieldErrors?: Partial<Record<WaitlistField, string>>;
    };
