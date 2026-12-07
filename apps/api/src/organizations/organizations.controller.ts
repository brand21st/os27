import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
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
  ListInvitationsQuery,
  UpdateMemberBody,
  UpdateOrganizationBody,
} from "./organizations.schemas.js";
import { OrganizationsService } from "./organizations.service.js";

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
  @ApiOperation({ summary: "Rename the organization." })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: UpdateOrganizationBody }) body: UpdateOrganizationBody,
  ) {
    return this.organizations.update(user, tenant, meta, body);
  }
}

@ApiTags("members")
@ApiBearerAuth()
@OrgHeader()
@Controller("members")
export class MembersController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  @RequirePermissions("members.read")
  @ApiOperation({ summary: "Organization members with name, email and role." })
  async list(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return { items: await this.organizations.members(user, tenant) };
  }

  @Patch(":id")
  @RequirePermissions("members.manage")
  @ApiOperation({ summary: "Change a member's role or suspend them. Only owners manage owners." })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: UpdateMemberBody }) body: UpdateMemberBody,
  ) {
    return this.organizations.updateMember(user, tenant, meta, id, body);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("members.manage")
  @ApiOperation({ summary: "Remove a member. The last owner cannot be removed." })
  async remove(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    await this.organizations.removeMember(user, tenant, meta, id);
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
