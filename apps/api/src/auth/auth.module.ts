import { Global, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AccessService } from "./access.service.js";
import { ApiKeyAuthenticator } from "./api-keys.js";
import { AuthGuard } from "./auth.guard.js";
import { SessionsService } from "./sessions.service.js";
import { TokenVerifier, tokenKeysProvider } from "./token-verifier.js";

@Global()
@Module({
  providers: [
    tokenKeysProvider(),
    TokenVerifier,
    AccessService,
    ApiKeyAuthenticator,
    SessionsService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AccessService, TokenVerifier, SessionsService],
})
export class AuthModule {}
