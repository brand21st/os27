import { businessRoles, currencies, orgRoles } from "@engage/database";
import { z } from "zod";

export const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
    "Use lowercase letters, numbers and hyphens (max 63)",
  );

const name = z.string().trim().min(1, "Enter a name").max(200);

export const CreateOrganizationBody = z.object({ name, slug });
export type CreateOrganizationBody = z.infer<typeof CreateOrganizationBody>;

/** A bare domain such as "example.com". */
const DOMAIN = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Profile fields; all optional so a client may send only what changed. */
export const UpdateOrganizationBody = z
  .object({
    name,
    slug,
    // "" clears an optional field.
    contactEmail: z.union([z.literal(""), z.email("Enter a valid email").trim().max(254)]),
    website: z.union([
      z.literal(""),
      z
        .url({ protocol: /^https?$/, error: "Enter a full address, starting with https://" })
        .trim()
        .max(500),
    ]),
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, "Use a two-letter country code"),
    timezone: z.string().trim().min(1).max(64).refine(isTimeZone, "Unknown time zone"),
    currency: z.enum(currencies),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Change at least one field" });
export type UpdateOrganizationBody = z.infer<typeof UpdateOrganizationBody>;

export const UpdateSecurityBody = z.object({
  allowedEmailDomains: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(DOMAIN, "Enter a domain like example.com, without @ or https://"),
    )
    .max(10, "10 domains at most")
    .transform((d) => [...new Set(d)]),
});
export type UpdateSecurityBody = z.infer<typeof UpdateSecurityBody>;

export const OrgRole = z.enum(orgRoles);
export const BusinessRole = z.enum(businessRoles);

/** `orgRole: null` takes the person's organisation role away; their business roles stay. */
export const UpdateMemberBody = z
  .object({
    orgRole: OrgRole.nullable().optional(),
    status: z.enum(["active", "suspended"]).optional(),
  })
  .refine((v) => v.orgRole !== undefined || v.status !== undefined, {
    message: "Change the role or the status",
  });
export type UpdateMemberBody = z.infer<typeof UpdateMemberBody>;

export const SetBusinessRoleBody = z.object({ role: BusinessRole });
export type SetBusinessRoleBody = z.infer<typeof SetBusinessRoleBody>;

export const AuditLogQuery = z.object({
  category: z.string().trim().min(1).max(40).optional(),
  before: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type AuditLogQuery = z.infer<typeof AuditLogQuery>;

export const CreateInvitationBody = z
  .object({
    email: z.email("Enter a valid email").trim().toLowerCase().max(254),
    role: z.enum([...orgRoles, ...businessRoles]),
    businessId: z.uuid().toLowerCase().nullish(),
  })
  .refine(
    (v) =>
      v.businessId
        ? (businessRoles as readonly string[]).includes(v.role)
        : (orgRoles as readonly string[]).includes(v.role),
    {
      message: "Business invitations use business roles; organization invitations use org roles",
      path: ["role"],
    },
  );
export type CreateInvitationBody = z.infer<typeof CreateInvitationBody>;

export const ListInvitationsQuery = z.object({
  status: z.enum(["pending", "accepted", "revoked", "all"]).default("pending"),
  businessId: z.uuid().toLowerCase().optional(),
});
export type ListInvitationsQuery = z.infer<typeof ListInvitationsQuery>;

export const AcceptInvitationBody = z.object({ token: z.string().min(32).max(128) });
export type AcceptInvitationBody = z.infer<typeof AcceptInvitationBody>;
