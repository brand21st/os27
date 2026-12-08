"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ALL_MODULES } from "@/lib/dashboard/modules";
import { ModuleUnavailable, PermissionDenied, StatePanel } from "./states";
import { useWorkspace } from "./workspace-context";

export function ModuleRoute() {
  const pathname = usePathname();
  const { viewer } = useWorkspace();
  const mod = ALL_MODULES.find((m) => pathname === m.href || pathname.startsWith(`${m.href}/`));

  if (!mod || mod.href === "/dashboard") {
    return (
      <StatePanel
        icon={<Compass />}
        title="Page not found"
        className="py-16"
        actions={
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href="/dashboard" />}
          >
            Back to overview
          </Button>
        }
      >
        There’s no dashboard page at <span className="font-mono text-xs">{pathname}</span>.
      </StatePanel>
    );
  }
  if (viewer.permissions && !viewer.permissions.includes(mod.permission)) {
    return <PermissionDenied page className="py-16" />;
  }
  if (mod.orgTypes && !mod.orgTypes.includes(viewer.orgType)) {
    return (
      <StatePanel
        icon={<Compass />}
        title={`${mod.label} isn't part of this workspace`}
        className="py-16"
      >
        It’s available to {mod.orgTypes.join(" and ")} organisations.
      </StatePanel>
    );
  }
  return <ModuleUnavailable mod={mod} />;
}
