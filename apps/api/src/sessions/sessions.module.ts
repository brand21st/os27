import { Module } from "@nestjs/common";
import { SessionsController } from "./sessions.controller.js";

/** SessionsService lives in the global AuthModule because the auth guard uses it too. */
@Module({ controllers: [SessionsController] })
export class SessionsModule {}
