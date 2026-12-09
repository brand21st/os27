import { Body, Controller, Get, Put, UseInterceptors } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import { LoyaltyProgramBody } from "./loyalty.schemas.js";
import { LoyaltyService } from "./loyalty.service.js";

@ApiTags("loyalty")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("loyalty")
@UseInterceptors(IdempotencyInterceptor)
export class LoyaltyController {
  constructor(private readonly loyalty: LoyaltyService) {}

  @Get("program")
  @RequirePermissions("rewards.read")
  @ApiOperation({
    summary: "The loyalty programme with member counts per tier, or null if not set up.",
  })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.loyalty.get(user, tenant);
  }

  @Put("program")
  @RequirePermissions("rewards.manage")
  @ApiOperation({
    summary: "Create or replace the programme settings.",
    description:
      "Tiers are recalculated from the points ledger at once; past ledger entries are never changed.",
  })
  save(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: LoyaltyProgramBody }) body: LoyaltyProgramBody,
  ) {
    return this.loyalty.save(user, tenant, meta, body);
  }
}
