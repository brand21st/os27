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
import { CurrentUser, Meta, OrgScoped, RequirePermissions, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { UuidParam } from "../common/uuid-param.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import {
  CreateSegmentBody,
  ListSegmentsQuery,
  PreviewSegmentBody,
  UpdateSegmentBody,
} from "./segments.schemas.js";
import { SegmentsService } from "./segments.service.js";

@ApiTags("segments")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("segments")
@UseInterceptors(IdempotencyInterceptor)
export class SegmentsController {
  constructor(private readonly segments: SegmentsService) {}

  @Get()
  @RequirePermissions("org.read")
  @ApiOperation({
    summary:
      "Saved segments with their current size. Needs customers.read or campaigns.manage (flow editors pick segments).",
  })
  list(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: ListSegmentsQuery }) query: ListSegmentsQuery,
  ) {
    return this.segments.list(user, tenant, query);
  }

  @Post("preview")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("org.read")
  @ApiOperation({ summary: "How many customers a definition matches now. Counts only." })
  preview(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Body({ schema: PreviewSegmentBody }) body: PreviewSegmentBody,
  ) {
    return this.segments.preview(user, tenant, body.definition);
  }

  @Get(":id")
  @RequirePermissions("org.read")
  get(@CurrentUser() user: AuthUser, @Tenant() tenant: TenantAccess, @UuidParam("id") id: string) {
    return this.segments.get(user, tenant, id);
  }

  @Post()
  @RequirePermissions("customers.manage")
  @ApiOperation({ summary: "Save a segment." })
  create(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @Body({ schema: CreateSegmentBody }) body: CreateSegmentBody,
  ) {
    return this.segments.create(user, tenant, meta, body);
  }

  @Patch(":id")
  @RequirePermissions("customers.manage")
  @ApiOperation({ summary: "Rename, change the rules, archive or restore a segment." })
  update(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Meta() meta: RequestMeta,
    @UuidParam("id") id: string,
    @Body({ schema: UpdateSegmentBody }) body: UpdateSegmentBody,
  ) {
    return this.segments.update(user, tenant, meta, id, body);
  }
}
