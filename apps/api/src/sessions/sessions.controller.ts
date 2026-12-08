import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type { AuthUser, RequestMeta } from "../auth/auth.types.js";
import { CurrentUser, Meta } from "../auth/decorators.js";
import { SessionsService } from "../auth/sessions.service.js";
import { UuidParam } from "../common/uuid-param.js";

const SessionHeader = (required: boolean) =>
  ApiHeader({
    name: "X-Session-Id",
    required,
    description: "The session from POST /sessions. Ended sessions get 401 SESSION_ENDED.",
  });

function currentSession(request: FastifyRequest): string {
  if (!request.sessionId) {
    throw new BadRequestException("Send X-Session-Id for this request.", {
      errorCode: "SESSION_REQUIRED",
    });
  }
  return request.sessionId;
}

/** The signed-in user's own sign-in sessions. User tokens only; API keys can't use these. */
@ApiTags("sessions")
@ApiBearerAuth()
@Controller("sessions")
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Post()
  @ApiOperation({ summary: "Record a sign-in. Send the returned id as X-Session-Id from now on." })
  start(@CurrentUser() user: AuthUser, @Meta() meta: RequestMeta, @Req() request: FastifyRequest) {
    const agent = request.headers["user-agent"];
    return this.sessions.start(user, {
      userAgent: typeof agent === "string" ? agent : null,
      ip: meta.ip,
    });
  }

  @Get()
  @SessionHeader(false)
  @ApiOperation({ summary: "Your signed-in sessions, most recently used first." })
  async list(@CurrentUser() user: AuthUser, @Req() request: FastifyRequest) {
    return { items: await this.sessions.list(user, request.sessionId) };
  }

  @Delete("current")
  @HttpCode(HttpStatus.NO_CONTENT)
  @SessionHeader(true)
  @ApiOperation({ summary: "Sign out: end the session in X-Session-Id." })
  async signOut(@CurrentUser() user: AuthUser, @Req() request: FastifyRequest) {
    await this.sessions.end(user, currentSession(request), "signed_out");
  }

  @Post("revoke-others")
  @HttpCode(HttpStatus.OK)
  @SessionHeader(true)
  @ApiOperation({ summary: "Sign out every other device; keeps the session in X-Session-Id." })
  async revokeOthers(@CurrentUser() user: AuthUser, @Req() request: FastifyRequest) {
    return { revoked: await this.sessions.endOthers(user, currentSession(request)) };
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Sign out one of your other devices." })
  async revoke(@CurrentUser() user: AuthUser, @UuidParam("id") id: string) {
    await this.sessions.end(user, id, "revoked");
  }
}
