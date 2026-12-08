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
import {
  ApiKeyBody,
  WebhookBody,
  WebhookPatchBody,
  WebhookTestBody,
} from "./integrations.schemas.js";
import { IntegrationsService } from "./integrations.service.js";

@ApiTags("integrations")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("api-keys")
@UseInterceptors(IdempotencyInterceptor)
export class ApiKeysController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get()
  @RequirePermissions("integrations.manage")
  @ApiOperation({ summary: "API keys, newest first. Only the public prefix is ever shown." })
  list(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.integrations.listKeys(user, tenant);
  }

  @Post()
  @RequirePermissions("integrations.manage")
  @ApiOperation({
    summary: "Create a key. The secret is returned once and never again.",
    // Up to 10 active keys per organisation (`API_KEY_LIMIT`).
    description:
      "The key acts as you, limited to its scopes, and stops working if you leave the " +
      "organisation or lose the permissions its scopes need.",
  })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: ApiKeyBody }) body: ApiKeyBody,
  ) {
    return this.integrations.createKey(user, tenant, meta, body);
  }

  @Post(":id/revoke")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("integrations.manage")
  @ApiOperation({ summary: "Revoke a key. Requests using it fail straight away." })
  revoke(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.integrations.revokeKey(user, tenant, meta, id);
  }
}

@ApiTags("integrations")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("webhooks")
@UseInterceptors(IdempotencyInterceptor)
export class WebhooksController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get()
  @RequirePermissions("integrations.manage")
  @ApiOperation({ summary: "Webhook endpoints with their last delivery." })
  list(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess) {
    return this.integrations.listWebhooks(user, tenant);
  }

  @Post()
  @RequirePermissions("integrations.manage")
  @ApiOperation({
    summary: "Add an endpoint. The signing secret is returned once.",
    description:
      "Public https URLs only. campaign.ended and customer.created aren't sent yet " +
      "(`EVENT_NOT_AVAILABLE`). Up to 5 endpoints (`WEBHOOK_LIMIT`).",
  })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: WebhookBody }) body: WebhookBody,
  ) {
    return this.integrations.createWebhook(user, tenant, meta, body);
  }

  @Get(":id")
  @RequirePermissions("integrations.manage")
  @ApiOperation({ summary: "One endpoint." })
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.integrations.getWebhook(user, tenant, id);
  }

  @Patch(":id")
  @RequirePermissions("integrations.manage")
  @ApiOperation({
    summary: "Change an endpoint, or send `{ status }` alone to turn it on or off.",
    description: "Turning an endpoint on clears its failure streak.",
  })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: WebhookPatchBody }) body: WebhookPatchBody,
  ) {
    return this.integrations.updateWebhook(user, tenant, meta, id, body);
  }

  @Delete(":id")
  @RequirePermissions("integrations.manage")
  @ApiOperation({ summary: "Delete an endpoint and its delivery history." })
  remove(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.integrations.deleteWebhook(user, tenant, meta, id);
  }

  @Post(":id/rotate-secret")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("integrations.manage")
  @ApiOperation({ summary: "Replace the signing secret. The old one stops working at once." })
  rotate(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
  ) {
    return this.integrations.rotateSecret(user, tenant, meta, id);
  }

  @Post(":id/test")
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions("integrations.manage")
  @ApiOperation({
    summary: "Queue a signed test delivery with `test: true` and empty data.",
    description: "The worker sends it once; poll the deliveries for the result.",
  })
  test(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: WebhookTestBody }) body: WebhookTestBody,
  ) {
    return this.integrations.sendTest(user, tenant, meta, id, body.event);
  }

  @Get(":id/deliveries")
  @RequirePermissions("integrations.manage")
  @ApiOperation({ summary: "The 50 most recent deliveries, newest first." })
  deliveries(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @UuidParam("id") id: string,
  ) {
    return this.integrations.deliveries(user, tenant, id);
  }
}
