import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseInterceptors,
  VERSION_NEUTRAL,
} from "@nestjs/common";
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import { ApiKeyScope } from "../auth/api-keys.js";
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
  BulkQrBody,
  CreateQrBody,
  ListQrQuery,
  QrAnalyticsQuery,
  UpdateQrBody,
} from "./qr.schemas.js";
import { QrService } from "./qr.service.js";

@ApiTags("qr-codes")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("qr-codes")
@UseInterceptors(IdempotencyInterceptor)
export class QrCodesController {
  constructor(private readonly qr: QrService) {}

  @Get()
  @ApiKeyScope("qr:read")
  @ApiOperation({ summary: "QR codes (QrCodeSummary). Stats need analytics.read or qr.manage." })
  list(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListQrQuery }) query: ListQrQuery,
  ) {
    return this.qr.list(user, tenant, query);
  }

  @Get(":id")
  @ApiKeyScope("qr:read")
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.qr.get(user, tenant, id);
  }

  @Get(":id/analytics")
  @ApiKeyScope("qr:read")
  @ApiOperation({ summary: "Daily scans, unique visitors and verified visits." })
  analytics(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
    @Query({ schema: QrAnalyticsQuery }) query: QrAnalyticsQuery,
  ) {
    return this.qr.analytics(user, tenant, id, query);
  }

  @Post()
  @RequirePermissions("qr.manage")
  @ApiOperation({ summary: "Create a code. Checkpoint codes also create their checkpoint." })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: CreateQrBody }) body: CreateQrBody,
  ) {
    return this.qr.create(user, tenant, meta, body);
  }

  @Post("bulk")
  @RequirePermissions("qr.manage")
  @ApiOperation({ summary: "Create up to 200 location or checkpoint codes at once." })
  bulk(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: BulkQrBody }) body: BulkQrBody,
  ) {
    return this.qr.bulk(user, tenant, meta, body);
  }

  @Patch(":id")
  @RequirePermissions("qr.manage")
  @ApiOperation({
    summary: "Change the label, enable/disable, or point the printed code somewhere else.",
  })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: UpdateQrBody }) body: UpdateQrBody,
  ) {
    return this.qr.update(user, tenant, meta, id, body);
  }
}

/** Printed codes encode `<SHORT_LINK_BASE_URL>/<code>`, served here outside `/api`. */
@ApiTags("short-links")
@Public()
@Controller({ path: "q", version: VERSION_NEUTRAL })
export class ShortLinkController {
  constructor(private readonly qr: QrService) {}

  @Get(":code")
  @ApiExcludeEndpoint()
  async redirect(
    @Param("code") code: string,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const userAgent = request.headers["user-agent"];
    const target = await this.qr.resolve(code, {
      ip: request.ip ?? null,
      userAgent: typeof userAgent === "string" ? userAgent.slice(0, 500) : null,
    });
    // Never cached: the destination can change after printing, and every scan must count.
    return reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .redirect(target, 302);
  }
}
