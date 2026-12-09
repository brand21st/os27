import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import {
  BusinessAction,
  CreateBusinessBody,
  CreateLocationBody,
  ListBusinessesQuery,
  ListLocationsQuery,
  UpdateBusinessBody,
  UpdateBusinessMemberBody,
  UpdateLocationBody,
} from "./businesses.schemas.js";
import { BusinessesService } from "./businesses.service.js";

@ApiTags("businesses")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("businesses")
@UseInterceptors(IdempotencyInterceptor)
export class BusinessesController {
  constructor(private readonly businesses: BusinessesService) {}

  @Get()
  @ApiOperation({
    summary: "Businesses in the organization (business staff see only their own).",
    description: "Archived businesses are hidden unless `status=archived`.",
  })
  list(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListBusinessesQuery }) query: ListBusinessesQuery,
  ) {
    return this.businesses.list(user, tenant, query);
  }

  @Get(":id")
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.businesses.get(user, tenant, id);
  }

  @Post()
  @RequirePermissions("businesses.manage")
  @ApiOperation({ summary: "Register a business. Send Idempotency-Key to make retries safe." })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: CreateBusinessBody }) body: CreateBusinessBody,
  ) {
    return this.businesses.create(user, tenant, meta, body);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Edit the business profile (org staff or the business owner)." })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: UpdateBusinessBody }) body: UpdateBusinessBody,
  ) {
    return this.businesses.update(user, tenant, meta, id, body);
  }

  @Post(":id/:action")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("businesses.manage")
  @ApiParam({ name: "action", enum: BusinessAction.options })
  @ApiOperation({ summary: "Approve, suspend, reactivate or archive a business." })
  transition(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Param("action") action: string,
  ) {
    const parsed = BusinessAction.safeParse(action);
    if (!parsed.success) throw new NotFoundException("Not found.");
    return this.businesses.transition(user, tenant, meta, id, parsed.data);
  }

  @Get(":id/activity")
  @ApiOperation({
    summary: "Rewards, coupons and customers across this business's locations.",
    description: "Each list shows only what the caller may read; customer names are masked.",
  })
  activity(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.businesses.activity(user, tenant, id);
  }

  @Get(":id/members")
  @ApiOperation({ summary: "People with a role at this business." })
  async members(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return { items: await this.businesses.members(user, tenant, id) };
  }

  @Patch(":id/members/:memberId")
  @ApiOperation({ summary: "Change a business member's role or suspend them." })
  updateMember(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @UuidParam("memberId") memberId: string,
    @Body({ schema: UpdateBusinessMemberBody }) body: UpdateBusinessMemberBody,
  ) {
    return this.businesses.updateMember(user, tenant, meta, id, memberId, body);
  }

  @Delete(":id/members/:memberId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Remove someone from the business." })
  async removeMember(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @UuidParam("memberId") memberId: string,
  ) {
    await this.businesses.removeMember(user, tenant, meta, id, memberId);
  }
}

@ApiTags("locations")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("locations")
@UseInterceptors(IdempotencyInterceptor)
export class LocationsController {
  constructor(private readonly businesses: BusinessesService) {}

  @Get()
  @ApiOperation({ summary: "Locations of non-archived businesses the caller can see." })
  list(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListLocationsQuery }) query: ListLocationsQuery,
  ) {
    return this.businesses.listLocations(user, tenant, query);
  }

  @Get(":id")
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.businesses.getLocation(user, tenant, id);
  }

  @Get(":id/activity")
  @ApiOperation({
    summary: "QR codes, rewards, recent pickups and coupon uses, and customers at a location.",
    description: "Each list shows only what the caller may read; customer names are masked.",
  })
  activity(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.businesses.locationActivity(user, tenant, id);
  }

  @Post()
  @ApiOperation({ summary: "Add a location (org staff, or the owner of that business)." })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: CreateLocationBody }) body: CreateLocationBody,
  ) {
    return this.businesses.createLocation(user, tenant, meta, body);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Edit a location, or set status to active/inactive." })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: UpdateLocationBody }) body: UpdateLocationBody,
  ) {
    return this.businesses.updateLocation(user, tenant, meta, id, body);
  }
}
