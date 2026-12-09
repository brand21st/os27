import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuthUser, TenantAccess } from "../auth/auth.types.js";
import { CurrentUser, OrgScoped, Tenant } from "../auth/decorators.js";
import { IdempotencyInterceptor } from "../common/idempotency.interceptor.js";
import { OrgHeader } from "../organizations/organizations.controller.js";
import {
  CheckInBody,
  CounterLocationQuery,
  MemberCode,
  MemberLookupQuery,
} from "./counter.schemas.js";
import { CounterService } from "./counter.service.js";

/*
 * Staff at a location: visits.verify org-wide, or any active role at the business that owns
 * the location. The database functions check that for each location.
 */
@ApiTags("counter")
@ApiBearerAuth()
@OrgHeader()
@OrgScoped()
@Controller("counter")
@UseInterceptors(IdempotencyInterceptor)
export class CounterController {
  constructor(private readonly counter: CounterService) {}

  @Get("visits")
  @ApiOperation({
    summary: "Visit requests waiting for staff, and ones decided in the last 12 hours.",
    description: "Only locations the caller may verify at. Customer names are masked.",
  })
  visits(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: CounterLocationQuery }) q: CounterLocationQuery,
  ) {
    return this.counter.visits(user, tenant, q.locationId);
  }

  @Get("activity")
  @ApiOperation({ summary: "Confirmations, check-ins and pickups in the last 24 hours." })
  activity(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Query({ schema: CounterLocationQuery }) q: CounterLocationQuery,
  ) {
    return this.counter.activity(user, tenant, q.locationId);
  }

  @Get("members/:code")
  @ApiOperation({ summary: "The customer behind a member code (e.g. M-7KQ2HX), to check in." })
  member(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Param("code") code: string,
    @Query({ schema: MemberLookupQuery }) q: MemberLookupQuery,
  ) {
    const parsed = MemberCode.safeParse(code);
    if (!parsed.success) {
      throw new NotFoundException("No customer has that member code.", {
        errorCode: "MEMBER_NOT_FOUND",
      });
    }
    return this.counter.member(user, tenant, parsed.data, q.locationId);
  }

  @Post("check-ins")
  @ApiOperation({ summary: "Check a customer in by member code. Once per location per day." })
  checkIn(
    @CurrentUser() user: AuthUser,
    @Tenant() tenant: TenantAccess,
    @Body({ schema: CheckInBody }) body: CheckInBody,
  ) {
    return this.counter.checkIn(user, tenant, body);
  }
}
