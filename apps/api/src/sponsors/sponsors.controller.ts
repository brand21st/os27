import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import { SponsorBody, SponsorPackageBody } from "./sponsors.schemas.js";
import { SponsorsService } from "./sponsors.service.js";

@ApiTags("sponsors")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("sponsors")
@UseInterceptors(IdempotencyInterceptor)
export class SponsorsController {
  constructor(private readonly sponsors: SponsorsService) {}

  @Get()
  @RequirePermissions("sponsors.read")
  @ApiOperation({ summary: "Sponsors with their package, placements, contributions and rewards." })
  list(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.sponsors.list(user, tenant);
  }

  @Post()
  @RequirePermissions("sponsors.manage")
  @ApiOperation({
    summary: "Add a sponsor.",
    description: "An active sponsor on a package takes one of its slots (`PACKAGE_FULL`).",
  })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: SponsorBody }) body: SponsorBody,
  ) {
    return this.sponsors.create(user, tenant, meta, body);
  }

  @Get(":id")
  @RequirePermissions("sponsors.read")
  @ApiOperation({ summary: "One sponsor." })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.sponsors.get(user, tenant, id);
  }

  @Patch(":id")
  @RequirePermissions("sponsors.manage")
  @ApiOperation({
    summary: "Save a sponsor. Placements and contributions are replaced by the lists sent.",
  })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: SponsorBody }) body: SponsorBody,
  ) {
    return this.sponsors.update(user, tenant, meta, id, body);
  }

  @Delete(":id")
  @RequirePermissions("sponsors.manage")
  @ApiOperation({ summary: "Delete a prospect. Others are marked ended to keep the record." })
  remove(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.sponsors.remove(user, tenant, meta, id);
  }

  @Get(":id/report")
  @RequirePermissions("sponsors.read")
  @ApiOperation({
    summary: "Aggregate report for one sponsor.",
    description: "No customer-level data. Counts under the privacy threshold come back as null.",
  })
  report(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.sponsors.report(user, tenant, id);
  }
}

@ApiTags("sponsors")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("sponsor-packages")
@UseInterceptors(IdempotencyInterceptor)
export class SponsorPackagesController {
  constructor(private readonly sponsors: SponsorsService) {}

  @Get()
  @RequirePermissions("sponsors.read")
  @ApiOperation({ summary: "Sponsorship packages, with how many active sponsors each has." })
  list(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.sponsors.packages(user, tenant);
  }

  @Post()
  @RequirePermissions("sponsors.manage")
  @ApiOperation({ summary: "Create a package." })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: SponsorPackageBody }) body: SponsorPackageBody,
  ) {
    return this.sponsors.createPackage(user, tenant, meta, body);
  }

  @Patch(":id")
  @RequirePermissions("sponsors.manage")
  @ApiOperation({
    summary: "Edit a package.",
    description: "Slots can't go below its active sponsors (`PACKAGE_SLOTS_IN_USE`).",
  })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: SponsorPackageBody }) body: SponsorPackageBody,
  ) {
    return this.sponsors.updatePackage(user, tenant, meta, id, body);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("sponsors.manage")
  @ApiOperation({ summary: "Delete a package no sponsor is on (`PACKAGE_IN_USE`)." })
  remove(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.sponsors.removePackage(user, tenant, meta, id);
  }
}
