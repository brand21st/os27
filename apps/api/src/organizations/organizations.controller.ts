import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Put,
  Query,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import {
  AcceptInvitationBody,
  CreateInvitationBody,
  CreateOrganizationBody,
  AuditLogQuery,
  ListInvitationsQuery,
  SetBusinessRoleBody,
  UpdateMemberBody,
  UpdateOrganizationBody,
  UpdateSecurityBody,
} from "./organizations.schemas.js";
import { AuditService } from "./audit.service.js";
import { OrganizationsService } from "./organizations.service.js";
import { TeamService } from "./team.service.js";

export const OrgHeader = () =>
  ApiHeader({
    name: "X-Organization-Id",
    required: true,
    description: "Organization the request acts on.",
  });

@ApiTags("organizations")
@ApiBearerAuth()
@Controller("organizations")
@UseInterceptors(IdempotencyInterceptor)
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  @ApiOperation({ summary: "Organizations the signed-in user belongs to." })
  async list(@CurrentUser() user: AuthUser) {
    return { items: await this.organizations.listMine(user) };
  }

  @Post()
  @ApiOperation({ summary: "Create an organization. The caller becomes its owner." })
  create(
    @CurrentUser() user: AuthUser,
    @Meta() meta: RequestMeta,
    @Body({ schema: CreateOrganizationBody }) body: CreateOrganizationBody,
  ) {
    return this.organizations.create(user, meta, body);
  }

  @Get("current")
  @OrgScoped()
  @OrgHeader()
  @ApiOperation({ summary: "The organization in X-Organization-Id, with the caller's access." })
  current(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.organizations.current(user, tenant);
  }

  @Patch("current")
  @RequirePermissions("org.update")
  @OrgHeader()
  @ApiOperation({
    summary: "Update the profile: name, URL (slug), contact, country, time zone, currency.",
  })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: UpdateOrganizationBody }) body: UpdateOrganizationBody,
  ) {
    return this.organizations.update(user, tenant, meta, body);
  }

  @Patch("current/security")
  @RequirePermissions("org.update")
  @OrgHeader()
  @ApiOperation({ summary: "Limit invitations to email domains. An empty list allows any." })
  updateSecurity(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: UpdateSecurityBody }) body: UpdateSecurityBody,
  ) {
    return this.organizations.updateSecurity(user, tenant, meta, body);
  }
}

@ApiTags("audit")
@ApiBearerAuth()
@OrgHeader()
@Controller("audit-logs")
export class AuditLogsController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequirePermissions("audit.read")
  @ApiOperation({
    summary: "The organization's audit log, newest first.",
    description: "Pass `before` (the last entry's `at`, also returned as `nextBefore`) for more.",
  })
  list(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: AuditLogQuery }) query: AuditLogQuery,
  ) {
    return this.audit.list(user, tenant, query);
  }
}

@ApiTags("members")
@ApiBearerAuth()
@OrgHeader()
@Controller("members")
@UseInterceptors(IdempotencyInterceptor)
export class MembersController {
  constructor(private readonly team: TeamService) {}

  @Get()
  @RequirePermissions("members.read")
  @ApiOperation({
    summary: "Everyone on the team: one row per person, with their org and business roles.",
  })
  async list(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return { items: await this.team.list(user, tenant) };
  }

  @Get(":id")
  @RequirePermissions("members.read")
  @ApiOperation({ summary: "One team member, by user ID." })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.team.get(user, tenant, id);
  }

  @Get(":id/activity")
  @RequirePermissions("members.read")
  @ApiOperation({ summary: "Reward pickups the member confirmed at the counter." })
  activity(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.team.activity(user, tenant, id);
  }

  @Patch(":id")
  @RequirePermissions("members.manage")
  @ApiOperation({
    summary: "Give, change or remove the org role (orgRole), or suspend/reactivate (status).",
    description: "Only owners grant or take the owner role. The last active owner stays.",
  })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: UpdateMemberBody }) body: UpdateMemberBody,
  ) {
    return this.team.update(user, tenant, meta, id, body);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("members.manage")
  @ApiOperation({ summary: "Remove someone from the organization and all its businesses." })
  async remove(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    await this.team.remove(user, tenant, meta, id);
  }

  @Put(":id/businesses/:businessId")
  @RequirePermissions("members.read")
  @ApiOperation({ summary: "Give a team member access to a business, or change their role there." })
  setBusinessRole(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @UuidParam("businessId") businessId: string,
    @Body({ schema: SetBusinessRoleBody }) body: SetBusinessRoleBody,
  ) {
    return this.team.setBusinessRole(user, tenant, meta, id, businessId, body);
  }

  @Delete(":id/businesses/:businessId")
  @RequirePermissions("members.read")
  @ApiOperation({ summary: "Take a team member's access to one business away." })
  removeBusinessRole(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @UuidParam("businessId") businessId: string,
  ) {
    return this.team.removeBusinessRole(user, tenant, meta, id, businessId);
  }
}

@ApiTags("invitations")
@ApiBearerAuth()
@Controller("invitations")
@UseInterceptors(IdempotencyInterceptor)
export class InvitationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  @OrgScoped()
  @OrgHeader()
  @ApiOperation({ summary: "Invitations the caller may manage (org-wide or for their business)." })
  list(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListInvitationsQuery }) query: ListInvitationsQuery,
  ) {
    return this.organizations.invitations(user, tenant, query);
  }

  @Post()
  @OrgScoped()
  @OrgHeader()
  @ApiOperation({
    summary: "Invite someone by email to an org role, or to a business role with businessId.",
    description:
      "Returns `acceptUrl` once. Only a hash of the token is stored. Re-inviting the same " +
      "email replaces the pending invitation.",
  })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: CreateInvitationBody }) body: CreateInvitationBody,
  ) {
    return this.organizations.invite(user, tenant, meta, body);
  }

  @Post("accept")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Accept an invitation as the signed-in user (email must match and be verified).",
  })
  accept(
    @CurrentUser() user: AuthUser,
    @Meta() meta: RequestMeta,
    @Body({ schema: AcceptInvitationBody }) body: AcceptInvitationBody,
  ) {
    return this.organizations.acceptInvitation(user, meta, body);
  }

  @Post(":id/resend")
  @HttpCode(HttpStatus.OK)
  @OrgScoped()
  @OrgHeader()
  @ApiOperation({
    summary: "Send a pending invitation again with a fresh link, valid for another week.",
    description: "Returns the new `acceptUrl` once; the old link stops working.",
  })
  resend(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.organizations.resendInvitation(user, tenant, meta, id);
  }

  @Post(":id/revoke")
  @HttpCode(HttpStatus.OK)
  @OrgScoped()
  @OrgHeader()
  @ApiOperation({ summary: "Revoke a pending invitation." })
  revoke(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.organizations.revokeInvitation(user, tenant, meta, id);
  }
}
