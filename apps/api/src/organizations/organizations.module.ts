import { Module } from "@nestjs/common";
import { AuditService } from "./audit.service.js";
import {
  AuditLogsController,
  InvitationsController,
  MembersController,
  OrganizationsController,
} from "./organizations.controller.js";
import { OrganizationsService } from "./organizations.service.js";
import { TeamService } from "./team.service.js";

@Module({
  controllers: [
    OrganizationsController,
    MembersController,
    InvitationsController,
    AuditLogsController,
  ],
  providers: [OrganizationsService, TeamService, AuditService],
})
export class OrganizationsModule {}
