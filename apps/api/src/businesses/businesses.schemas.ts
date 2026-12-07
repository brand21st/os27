import { z } from "zod";
import { BusinessRole, slug } from "../organizations/organizations.schemas.js";

// Request shapes match apps/web/lib/dashboard/contracts.ts (BusinessInput, LocationInput payloads).

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:MM");

export const OpeningHours = z
  .array(
    z.object({
      day: z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]),
      opens: time.nullable(),
      closes: time.nullable(),
    }),
  )
  .max(7);

export const Contact = z.object({
  phone: z
    .string()
    .trim()
    .regex(/^$|^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number")
    .nullish()
    .transform((v) => (v ? v : null)),
  email: z
    .union([z.literal(""), z.email("Enter a valid email").max(254)])
    .nullish()
    .transform((v) => (v ? v.toLowerCase() : null)),
  website: z
    .union([z.literal(""), z.url({ protocol: /^https?$/, error: "Include https://" }).max(500)])
    .nullish()
    .transform((v) => (v ? v : null)),
});

const businessFields = {
  name: z.string().trim().min(1, "Enter the business name").max(200),
  category: optionalText(100),
  description: optionalText(500),
  contact: Contact.optional(),
  logoUrl: z
    .url({ protocol: /^https$/, error: "Use an https:// image URL" })
    .max(1000)
    .nullish(),
  openingHours: OpeningHours.nullish(),
};

export const CreateBusinessBody = z.object({ ...businessFields, slug });
export type CreateBusinessBody = z.infer<typeof CreateBusinessBody>;

export const UpdateBusinessBody = z
  .object({
    name: businessFields.name.optional(),
    category: businessFields.category,
    description: businessFields.description,
    contact: businessFields.contact,
    logoUrl: businessFields.logoUrl,
    openingHours: businessFields.openingHours,
  })
  .partial();
export type UpdateBusinessBody = z.infer<typeof UpdateBusinessBody>;

export const BusinessStatus = z.enum(["pending", "active", "suspended", "archived"]);

export const ListBusinessesQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: BusinessStatus.optional(),
  category: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListBusinessesQuery = z.infer<typeof ListBusinessesQuery>;

export const BusinessAction = z.enum(["approve", "suspend", "reactivate", "archive"]);
export type BusinessAction = z.infer<typeof BusinessAction>;

export const UpdateBusinessMemberBody = z
  .object({ role: BusinessRole.optional(), status: z.enum(["active", "suspended"]).optional() })
  .refine((v) => v.role !== undefined || v.status !== undefined, {
    message: "Change the role or the status",
  });
export type UpdateBusinessMemberBody = z.infer<typeof UpdateBusinessMemberBody>;

/* ---------- Locations ---------- */

const timezone = z
  .string()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Choose a valid time zone, e.g. Asia/Kolkata");

const latitude = z.number().min(-90).max(90).nullish();
const longitude = z.number().min(-180).max(180).nullish();
const bothOrNeither = (v: { latitude?: number | null; longitude?: number | null }) =>
  (v.latitude == null) === (v.longitude == null);
const coordinatesMessage = {
  message: "Enter both latitude and longitude, or neither",
  path: ["longitude"],
};

export const CreateLocationBody = z
  .object({
    businessId: z.uuid().toLowerCase(),
    name: z.string().trim().min(1, "Enter a location name").max(200),
    address: optionalText(300),
    latitude,
    longitude,
    timezone: timezone.default("Asia/Kolkata"),
  })
  .refine(bothOrNeither, coordinatesMessage);
export type CreateLocationBody = z.infer<typeof CreateLocationBody>;

export const UpdateLocationBody = z
  .object({
    name: z.string().trim().min(1).max(200),
    address: optionalText(300),
    latitude,
    longitude,
    timezone,
    status: z.enum(["active", "inactive"]),
  })
  .partial()
  .refine((v) => !("latitude" in v || "longitude" in v) || bothOrNeither(v), coordinatesMessage);
export type UpdateLocationBody = z.infer<typeof UpdateLocationBody>;

export const ListLocationsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  businessId: z.uuid().toLowerCase().optional(),
  status: z.enum(["active", "inactive"]).optional(),
});
export type ListLocationsQuery = z.infer<typeof ListLocationsQuery>;
