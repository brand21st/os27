import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ApiKeyScope } from "../auth/api-keys.js";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import {
  AnalyticsQuery,
  CouponBody,
  CouponCode,
  CouponLookupQuery,
  CouponStatusBody,
  IssueCodesBody,
  ListCodesQuery,
  ListCouponsQuery,
  RedeemCouponBody,
} from "./coupons.schemas.js";
import { CouponsService } from "./coupons.service.js";

@ApiTags("coupons")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("coupons")
@UseInterceptors(IdempotencyInterceptor)
export class CouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Get()
  @RequirePermissions("rewards.read")
  @ApiOperation({ summary: "Coupons with how many codes were issued, used and expired." })
  list(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListCouponsQuery }) query: ListCouponsQuery,
  ) {
    return this.coupons.list(user, tenant, query);
  }

  @Post()
  @RequirePermissions("rewards.manage")
  @ApiOperation({
    summary: "Create a shared code, or a batch of single-use codes from a prefix.",
    description: "A code or prefix can't be reused until its coupon ends (`CODE_TAKEN`).",
  })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: CouponBody }) body: CouponBody,
  ) {
    return this.coupons.create(user, tenant, meta, body);
  }

  @Get(":id")
  @RequirePermissions("rewards.read")
  @ApiOperation({ summary: "One coupon." })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.coupons.get(user, tenant, id);
  }

  @Get(":id/codes")
  @RequirePermissions("rewards.read")
  @ApiOperation({
    summary: "Single-use codes with who used them where; for a shared code, each use.",
  })
  codes(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Query({ schema: ListCodesQuery }) query: ListCodesQuery,
  ) {
    return this.coupons.codes(user, tenant, id, query);
  }

  @Post(":id/codes")
  @RequirePermissions("rewards.manage")
  @ApiOperation({ summary: "Add single-use codes (up to 5,000 at a time)." })
  issueCodes(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: IssueCodesBody }) body: IssueCodesBody,
  ) {
    return this.coupons.issueCodes(user, tenant, meta, id, body);
  }

  @Get(":id/codes/export")
  @RequirePermissions("rewards.read")
  @ApiOperation({ summary: "Every code with its status, as CSV (`{ csv }`)." })
  exportCodes(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.coupons.exportCodes(user, tenant, id);
  }

  @Get(":id/analytics")
  @RequirePermissions("rewards.read")
  @ApiOperation({ summary: "Uses per day (organisation time zone) and per location." })
  analytics(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Query({ schema: AnalyticsQuery }) query: AnalyticsQuery,
  ) {
    return this.coupons.analytics(user, tenant, id, query);
  }

  @Post(":id/status")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("rewards.manage")
  @ApiOperation({
    summary: "Pause, resume or end a coupon.",
    description: "Ending is final and voids unused single-use codes.",
  })
  setStatus(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: CouponStatusBody }) body: CouponStatusBody,
  ) {
    return this.coupons.setStatus(user, tenant, meta, id, body);
  }
}

/*
 * Staff at a location: redemptions.verify org-wide, or a role at the business that owns the
 * location. The database functions check that for each location.
 */
@ApiTags("counter")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("counter")
@UseInterceptors(IdempotencyInterceptor)
export class CouponCounterController {
  constructor(private readonly coupons: CouponsService) {}

  @Get("coupons/:code")
  @ApiKeyScope("coupons:redeem")
  @ApiOperation({
    summary: "The coupon behind a code typed at the counter, and why it can't be used, if so.",
  })
  lookup(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Param("code") code: string,
    @Query({ schema: CouponLookupQuery }) q: CouponLookupQuery,
  ) {
    const parsed = CouponCode.safeParse(code);
    if (!parsed.success) {
      throw new NotFoundException("No coupon has that code.", { errorCode: "COUPON_NOT_FOUND" });
    }
    return this.coupons.lookup(user, tenant, parsed.data, q.locationId);
  }

  @Post("coupon-redemptions")
  @ApiKeyScope("coupons:redeem")
  @ApiOperation({
    summary: "Accept a coupon code at a location. A single-use code works once.",
    description:
      "Shared codes need the customer's `memberCode`, so the per-customer limit holds " +
      "(`MEMBER_REQUIRED`).",
  })
  redeem(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Body({ schema: RedeemCouponBody }) body: RedeemCouponBody,
  ) {
    return this.coupons.redeem(user, tenant, body);
  }
}
