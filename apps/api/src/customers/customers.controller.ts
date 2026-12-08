import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, RequestMeta, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, Meta, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import { ListCustomersQuery, WithdrawConsentBody } from "./customers.schemas.js";
import { CustomersService } from "./customers.service.js";

@ApiTags("customers")
@ApiBearerAuth()
@OrgHeader()
@Controller("customers")
@UseInterceptors(IdempotencyInterceptor)
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @RequirePermissions("customers.read")
  @ApiOperation({
    summary: "Customers with points, activity and consent. Contact details are never listed.",
  })
  list(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListCustomersQuery }) query: ListCustomersQuery,
  ) {
    return this.customers.list(user, tenant, query);
  }

  @Get(":id")
  @RequirePermissions("customers.read")
  @ApiOperation({ summary: "One customer, with masked contact details and consent history." })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.customers.get(user, tenant, id);
  }

  @Get(":id/timeline")
  @RequirePermissions("customers.read")
  @ApiOperation({ summary: "Points, reward claims and consent changes, newest first." })
  timeline(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.customers.timeline(user, tenant, id);
  }

  @Post(":id/consent/withdraw")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("customers.manage")
  @ApiOperation({
    summary: "Record an opt-out the customer asked for. There is no opt-in on their behalf.",
  })
  withdrawConsent(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: WithdrawConsentBody }) body: WithdrawConsentBody,
  ) {
    return this.customers.withdrawConsent(user, tenant, meta, id, body);
  }
}
