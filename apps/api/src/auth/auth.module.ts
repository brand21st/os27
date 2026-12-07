import { Global, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AccessService } from "./access.service.js";
import { AuthGuard } from "./auth.guard.js";
import { TokenVerifier, tokenKeysProvider } from "./token-verifier.js";

@Global()
@Module({
  providers: [
    tokenKeysProvider(),
    TokenVerifier,
    AccessService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AccessService, TokenVerifier],
})
export class AuthModule {}
