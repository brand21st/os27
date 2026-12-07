import { businessRoles, orgRoles } from "@engage/database";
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

export const UpdateOrganizationBody = z.object({ name });
export type UpdateOrganizationBody = z.infer<typeof UpdateOrganizationBody>;

export const OrgRole = z.enum(orgRoles);
export const BusinessRole = z.enum(businessRoles);

export const UpdateMemberBody = z
  .object({ role: OrgRole.optional(), status: z.enum(["active", "suspended"]).optional() })
  .refine((v) => v.role !== undefined || v.status !== undefined, {
    message: "Change the role or the status",
  });
export type UpdateMemberBody = z.infer<typeof UpdateMemberBody>;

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
