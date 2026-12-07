import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import {
  CurrentUser,
  Meta,
  OrgScoped,
  Public,
  RequirePermissions,
  Tenant,
} from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import {
  AdjustPointsBody,
  CancelClaimBody,
  InventoryBody,
  LedgerLimitQuery,
  ListClaimsQuery,
  ListLedgerQuery,
  ListRedemptionsQuery,
  ListRewardsQuery,
  LookupClaimQuery,
  RedeemBody,
  RewardBody,
  RewardStatusBody,
} from "./rewards.schemas.js";
import { RewardsService } from "./rewards.service.js";
import { WalletService } from "./wallet.service.js";

@ApiTags("rewards")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("rewards")
@UseInterceptors(IdempotencyInterceptor)
export class RewardsController {
  constructor(private readonly rewards: RewardsService) {}

  @Get()
  @RequirePermissions("rewards.read")
  @ApiOperation({ summary: "Rewards with stock counts. `?q&type&status`." })
  list(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListRewardsQuery }) query: ListRewardsQuery,
  ) {
    return this.rewards.list(user, tenant, query);
  }

  @Get("claims")
  @RequirePermissions("rewards.read")
  @ApiOperation({ summary: "Claims, newest first. `?q&status&rewardId&page&pageSize`." })
  claims(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListClaimsQuery }) query: ListClaimsQuery,
  ) {
    return this.rewards.claims(user, tenant, query);
  }

  @Get("redemptions")
  @RequirePermissions("rewards.read")
  @ApiOperation({
    summary: "Redeemed claims, newest first. `?rewardId&locationId` (`online` = no location).",
  })
  redemptions(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListRedemptionsQuery }) query: ListRedemptionsQuery,
  ) {
    return this.rewards.redemptions(user, tenant, query);
  }

  @Get("eligibility-options")
  @RequirePermissions("rewards.read")
  @ApiOperation({ summary: "Campaigns and hunts for the eligibility rule builder." })
  eligibilityOptions(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.rewards.eligibilityOptions(user, tenant);
  }

  @Post("claims/:id/cancel")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("rewards.manage")
  @ApiOperation({
    summary: "Cancel an unredeemed claim: refunds its points and returns the stock.",
  })
  cancelClaim(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Body({ schema: CancelClaimBody }) body: CancelClaimBody,
  ) {
    return this.rewards.cancelClaim(user, tenant, id, body.reason);
  }

  @Get(":id")
  @RequirePermissions("rewards.read")
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.rewards.get(user, tenant, id);
  }

  @Post()
  @RequirePermissions("rewards.manage")
  @ApiOperation({ summary: "Create a reward (as a draft)." })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: RewardBody }) body: RewardBody,
  ) {
    return this.rewards.create(user, tenant, meta, body);
  }

  @Patch(":id")
  @RequirePermissions("rewards.manage")
  @ApiOperation({ summary: "Save the reward form. Stock can't drop below what's claimed." })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: RewardBody }) body: RewardBody,
  ) {
    return this.rewards.update(user, tenant, meta, id, body);
  }

  @Post(":id/status")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("rewards.manage")
  @ApiOperation({ summary: "Activate, pause, archive, or return an unclaimed reward to draft." })
  setStatus(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: RewardStatusBody }) body: RewardStatusBody,
  ) {
    return this.rewards.setStatus(user, tenant, meta, id, body);
  }

  @Post(":id/inventory")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("rewards.manage")
  @ApiOperation({ summary: "Add (`change` > 0) or remove stock, with a reason." })
  adjustInventory(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: InventoryBody }) body: InventoryBody,
  ) {
    return this.rewards.adjustInventory(user, tenant, meta, id, body);
  }
}

@ApiTags("points")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("points")
@UseInterceptors(IdempotencyInterceptor)
export class PointsController {
  constructor(private readonly rewards: RewardsService) {}

  @Get("ledger")
  @RequirePermissions("rewards.read")
  @ApiOperation({ summary: "Points ledger, newest first. `?q&reason&customerId&page&pageSize`." })
  ledger(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListLedgerQuery }) query: ListLedgerQuery,
  ) {
    return this.rewards.ledger(user, tenant, query);
  }

  @Post("adjustments")
  @RequirePermissions("rewards.manage")
  @ApiOperation({
    summary: "Add or remove a customer's points with a note. Balances never go below zero.",
  })
  adjust(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: AdjustPointsBody }) body: AdjustPointsBody,
  ) {
    return this.rewards.adjustPoints(user, tenant, meta, body);
  }
}

/** Staff at a location: find and redeem a customer's claim. */
@ApiTags("redemptions")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("redemptions")
@UseInterceptors(IdempotencyInterceptor)
export class RedemptionsController {
  constructor(private readonly wallet: WalletService) {}

  @Get("lookup")
  @ApiOperation({
    summary: "Staff: the claim behind a scanned token or a typed staff code (`?token` or `?code`).",
  })
  lookup(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: LookupClaimQuery }) query: LookupClaimQuery,
  ) {
    return this.wallet.lookup(user, tenant, query);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Staff: redeem a claim once, by token or staff code, at a location.",
    description:
      "Allowed for `redemptions.verify` holders and staff of the business that owns the " +
      "location. Pickup rewards need `locationId` and must be collected where the reward says.",
  })
  redeem(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Body({ schema: RedeemBody }) body: RedeemBody,
  ) {
    return this.wallet.redeem(user, tenant, body);
  }
}

/** Customer routes: signed in, no organization header. */
@ApiTags("wallet")
@ApiBearerAuth()
@Controller()
@UseInterceptors(IdempotencyInterceptor)
export class WalletController {
  constructor(private readonly wallet: WalletService) {}

  @Get("public/campaigns/:id/rewards")
  @Public()
  @ApiOperation({ summary: "Rewards a published campaign offers. No sign-in needed." })
  publicRewards(@UuidParam("id") id: string) {
    return this.wallet.campaignRewards(null, id);
  }

  @Get("me/campaigns/:id/rewards")
  @ApiOperation({ summary: "The campaign's rewards with the caller's eligibility and balance." })
  myRewards(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    return this.wallet.campaignRewards(user, id);
  }

  @Post("rewards/:id/claim")
  @ApiOperation({
    summary: "Claim a reward. Spends its points and returns the redemption token once.",
  })
  claim(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    return this.wallet.claim(user, id);
  }

  @Get("me/wallets")
  @ApiOperation({ summary: "The caller's points balance in each organization." })
  wallets(@CurrentUser() user: AuthUser) {
    return this.wallet.wallets(user);
  }

  @Get("me/wallets/:orgId/ledger")
  @ApiOperation({ summary: "The caller's points history in one organization." })
  ledger(
    @CurrentUser() user: AuthUser,
    @UuidParam("orgId") orgId: string,
    @Query({ schema: LedgerLimitQuery }) query: LedgerLimitQuery,
  ) {
    return this.wallet.ledger(user, orgId, query.limit);
  }

  @Get("me/reward-claims")
  @ApiOperation({ summary: "The caller's reward claims, with staff codes for open ones." })
  myClaims(@CurrentUser() user: AuthUser) {
    return this.wallet.myClaims(user);
  }

  @Post("me/reward-claims/:id/token")
  @ApiOperation({ summary: "A new redemption token for an open claim; the old one stops working." })
  rotate(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    return this.wallet.rotateToken(user, id);
  }
}
