"use client";

import Link from "next/link";
import { ArrowLeft, Check, Info } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { BUSINESS_ROLES, ORG_ROLES, PERMISSION_GROUPS, ROLES } from "@/lib/dashboard/team-roles";
import { PageHeader } from "../states";
import { RoleBadge } from "./shared";

const COLUMNS = [...ORG_ROLES, ...BUSINESS_ROLES];

export function RolesPage() {
  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/team"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Team
      </Link>
      <PageHeader
        title="Roles and permissions"
        description="What each role can do. A person has at most one organisation role, plus a role at each business they work at."
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {COLUMNS.map((r) => (
          <div key={r} className="space-y-1.5 rounded-lg border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <RoleBadge role={r} />
              <span className="text-[11px] text-muted-foreground">
                {ROLES[r].scope === "org" ? "Organisation" : "Per business"}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">{ROLES[r].summary}</p>
          </div>
        ))}
      </div>

      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Permission</TableHead>
              {COLUMNS.map((r) => (
                <TableHead key={r} className="text-center text-xs whitespace-nowrap">
                  {ROLES[r].label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {PERMISSION_GROUPS.map((g) => [
              <TableRow key={g.label} className="bg-muted/40 hover:bg-muted/40">
                <TableCell
                  colSpan={COLUMNS.length + 1}
                  className="pl-4 text-xs font-medium text-muted-foreground"
                >
                  {g.label}
                </TableCell>
              </TableRow>,
              ...g.items.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="pl-4 text-sm">
                    {p.label}
                    <span className="block font-mono text-[11px] text-muted-foreground">
                      {p.id}
                    </span>
                  </TableCell>
                  {COLUMNS.map((r) => (
                    <TableCell key={r} className="text-center">
                      {ROLES[r].permissions.includes(p.id) ? (
                        <Check
                          className="mx-auto size-4 text-emerald-600"
                          aria-label={`${ROLES[r].label}: yes`}
                        />
                      ) : (
                        <span
                          className="text-muted-foreground/40"
                          aria-label={`${ROLES[r].label}: no`}
                        >
                          —
                        </span>
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              )),
            ])}
          </TableBody>
        </Table>
      </div>

      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        Roles and their permissions are set in the database and enforced by the server on every
        request, whatever the dashboard shows. Custom roles aren’t available yet.
      </p>
    </div>
  );
}
