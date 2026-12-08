import { Module } from "@nestjs/common";
import {
  InvitationsController,
  MembersController,
  OrganizationsController,
} from "./organizations.controller.js";
import { OrganizationsService } from "./organizations.service.js";

@Module({
  controllers: [OrganizationsController, MembersController, InvitationsController],
  providers: [OrganizationsService],
})
export class OrganizationsModule {}
