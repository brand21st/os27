"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { ApiError, apiFetch } from "./api";
import type {
  BusinessRole,
  InviteParsed,
  MemberActivity,
  MemberStatus,
  OrgRole,
  TeamInvite,
  TeamMember,
} from "./contracts";
import {
  demoMember,
  demoMemberActivity,
  demoTeam,
  inviteDemo,
  removeDemoMember,
  resendDemoInvite,
  revokeDemoInvite,
  setDemoBusinessRole,
  setDemoMemberStatus,
  setDemoOrgRole,
} from "./demo-team";

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };

function useMode() {
  const { demo, org, user } = useWorkspace();
  return {
    demo,
    orgKey: demo ? (org?.id ?? "demo") : "live",
    orgId: org?.id ?? "",
    you: user ? `${user.firstName} ${user.lastName}` : "You",
  };
}

const notFound = () => new ApiError("not-implemented", "Member not found", 404, "NOT_FOUND");

export interface Team {
  members: TeamMember[];
  invites: TeamInvite[];
}

export function useTeam() {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["team", orgKey],
    queryFn: async (): Promise<Team> => {
      if (demo) return delay(demoTeam(orgId));
      const [members, invites] = await Promise.all([
        apiFetch<{ items: TeamMember[] }>("/members"),
        apiFetch<{ items: TeamInvite[] }>("/invitations"),
      ]);
      return { members: members.items, invites: invites.items };
    },
  });
}

export function useMember(id: string) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["team", orgKey, "member", id],
    queryFn: () => {
      if (!demo) return apiFetch<TeamMember>(`/members/${encodeURIComponent(id)}`);
      const m = demoMember(orgId, id);
      if (!m) throw notFound();
      return delay(m);
    },
  });
}

export function useMemberActivity(id: string) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["team", orgKey, "member", id, "activity"],
    queryFn: () =>
      demo
        ? delay(demoMemberActivity(orgId, id), 350)
        : apiFetch<MemberActivity>(`/members/${encodeURIComponent(id)}/activity`),
  });
}

/** Shared plumbing: refresh the team, toast, and surface the API's refusal as-is. */
function useTeamMutation<V, R>(
  run: (v: V, ctx: ReturnType<typeof useMode>) => Promise<R>,
  success: (r: R, v: V) => string,
  failure: string,
) {
  const mode = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => run(v, mode),
    onSuccess: (r, v) => {
      qc.invalidateQueries({ queryKey: ["team"] });
      qc.invalidateQueries({ queryKey: ["audit-log"] });
      toast.success(success(r, v), mode.demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error(failure, { description: e.message }),
  });
}

/** Runs a demo write; refusals become rejected promises, like an API 409/422 would. */
const demoRun = <R>(fn: () => R) => {
  try {
    return delay(fn());
  } catch (e) {
    return Promise.reject(e);
  }
};

export function useInvite() {
  return useTeamMutation(
    (input: InviteParsed, { demo, orgId, you }) =>
      demo
        ? demoRun(() => inviteDemo(orgId, input, you))
        : apiFetch<TeamInvite>("/invitations", {
            method: "POST",
            body: JSON.stringify(input),
            headers: { "Idempotency-Key": crypto.randomUUID() },
          }),
    (i) => `Invite sent to ${i.email}`,
    "Couldn’t send the invite",
  );
}

export function useResendInvite() {
  return useTeamMutation(
    (id: string, { demo, orgId }) =>
      demo
        ? demoRun(() => resendDemoInvite(orgId, id))
        : apiFetch<TeamInvite>(`/invitations/${encodeURIComponent(id)}/resend`, {
            method: "POST",
          }),
    (i) => `Invite resent to ${i.email}`,
    "Couldn’t resend the invite",
  );
}

export function useRevokeInvite() {
  return useTeamMutation(
    (invite: TeamInvite, { demo, orgId }) =>
      demo
        ? demoRun(() => revokeDemoInvite(orgId, invite.id))
        : apiFetch<TeamInvite>(`/invitations/${encodeURIComponent(invite.id)}/revoke`, {
            method: "POST",
          }),
    (_r, i) => `Invite to ${i.email} revoked`,
    "Couldn’t revoke the invite",
  );
}

export function useSetOrgRole() {
  return useTeamMutation(
    (v: { member: TeamMember; role: OrgRole | null }, { demo, orgId }) =>
      demo
        ? demoRun(() => setDemoOrgRole(orgId, v.member.id, v.role))
        : apiFetch<TeamMember>(`/members/${encodeURIComponent(v.member.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ orgRole: v.role }),
          }),
    (m) => `${m.name}’s role updated`,
    "Couldn’t change the role",
  );
}

export function useSetBusinessRole() {
  return useTeamMutation(
    (
      v: { member: TeamMember; business: { id: string; name: string }; role: BusinessRole | null },
      { demo, orgId },
    ) =>
      demo
        ? demoRun(() => setDemoBusinessRole(orgId, v.member.id, v.business.id, v.role))
        : apiFetch<TeamMember>(
            `/members/${encodeURIComponent(v.member.id)}/businesses/${encodeURIComponent(v.business.id)}`,
            v.role
              ? { method: "PUT", body: JSON.stringify({ role: v.role }) }
              : { method: "DELETE" },
          ),
    (m, v) =>
      !v.role
        ? `${m.name} removed from ${v.business.name}`
        : v.member.businesses.some((b) => b.id === v.business.id)
          ? `${m.name}’s role at ${v.business.name} updated`
          : `${m.name} now has access to ${v.business.name}`,
    "Couldn’t change business access",
  );
}

export function useSetMemberStatus() {
  return useTeamMutation(
    (v: { member: TeamMember; status: MemberStatus }, { demo, orgId }) =>
      demo
        ? demoRun(() => setDemoMemberStatus(orgId, v.member.id, v.status))
        : apiFetch<TeamMember>(`/members/${encodeURIComponent(v.member.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ status: v.status }),
          }),
    (m) => (m.status === "suspended" ? `${m.name} suspended` : `${m.name} reactivated`),
    "Couldn’t update the member",
  );
}

export function useRemoveMember() {
  return useTeamMutation(
    (member: TeamMember, { demo, orgId }) =>
      demo
        ? demoRun(() => removeDemoMember(orgId, member.id))
        : apiFetch<TeamMember>(`/members/${encodeURIComponent(member.id)}`, { method: "DELETE" }),
    (_r, m) => `${m.name} removed from the team`,
    "Couldn’t remove the member",
  );
}
