import {
  Body,
  Controller,
  createParamDecorator,
  type ExecutionContext,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  UnauthorizedException,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import { BillingDetailsBody, ChangePlanBody, VerifyCheckoutBody } from "./billing.schemas.js";
import { BillingService } from "./billing.service.js";

/**
 * The caller's own InsForge access token, forwarded to InsForge's payments routes so the
 * database checks billing.manage again there. API keys never reach these routes: no key scope
 * grants a billing permission.
 */
const AccessToken = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const header = ctx.switchToHttp().getRequest<FastifyRequest>().headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) throw new UnauthorizedException("Sign in to continue.");
  return token;
});

@ApiTags("billing")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("billing")
@UseInterceptors(IdempotencyInterceptor)
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  @RequirePermissions("billing.read")
  @ApiOperation({
    summary: "Plan, subscription state, usage, billing details and invoices.",
    description:
      "`ready` is false until Razorpay is connected (`RAZORPAY_ENVIRONMENT`) and at least one " +
      "plan is linked to an active Razorpay plan; `setupNote` says which.",
  })
  overview(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.billing.overview(user, tenant);
  }

  @Get("plans")
  @RequirePermissions("billing.read")
  @ApiOperation({
    summary: "Plans on offer, with prices read from Razorpay (null = not on sale).",
  })
  plans(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.billing.plans(user, tenant);
  }

  @Post("subscription")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("billing.manage")
  @ApiOperation({
    summary: "Subscribe, switch plan at the end of the period, or keep the current plan.",
    description:
      "Returns `{ billing, checkout }`. When `checkout` is set, open Razorpay Checkout with it " +
      "and send its result to `POST /billing/subscription/verify`; nothing is charged before " +
      "that. Switches always start when the paid period ends. Sending the current plan drops a " +
      "scheduled switch, or keeps a cancelled subscription going after it ends.",
  })
  change(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @AccessToken() token: string,
    @Body({ schema: ChangePlanBody }) body: ChangePlanBody,
  ) {
    return this.billing.changePlan(user, tenant, meta, token, body);
  }

  @Post("subscription/verify")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("billing.manage")
  @ApiOperation({
    summary: "Confirm a completed Razorpay Checkout.",
    description:
      "InsForge checks Razorpay's signature. For a plan switch the old subscription is then set " +
      "to end with its paid period. Webhooks keep the state current from here.",
  })
  verify(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @AccessToken() token: string,
    @Body({ schema: VerifyCheckoutBody }) body: VerifyCheckoutBody,
  ) {
    return this.billing.verify(user, tenant, meta, token, body);
  }

  @Post("subscription/cancel")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("billing.manage")
  @ApiOperation({
    summary: "Stop renewing at the end of the paid period.",
    description:
      "Razorpay can't undo this. To keep going afterwards, send the current plan to " +
      "`POST /billing/subscription`, which starts a new subscription from the period end.",
  })
  cancel(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @AccessToken() token: string,
  ) {
    return this.billing.cancel(user, tenant, meta, token);
  }

  @Patch("details")
  @RequirePermissions("billing.manage")
  @ApiOperation({ summary: "Legal name, invoice email, GSTIN and billing address." })
  details(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: BillingDetailsBody }) body: BillingDetailsBody,
  ) {
    return this.billing.saveDetails(user, tenant, meta, body);
  }
}
