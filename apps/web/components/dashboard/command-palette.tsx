"use client";

import { useRouter } from "next/navigation";
import { useCommandState } from "cmdk";
import { FlaskConical, Moon, Plus, Sun, Monitor, LayoutTemplate, ListChecks } from "lucide-react";
import {
  CommandDialog,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { visibleGroups } from "@/lib/dashboard/modules";
import { PREF, usePreference, type ThemePreference } from "@/lib/dashboard/preferences";
import { useWorkspace } from "./workspace-context";

/** Tells screen readers how many matches there are as the search changes. */
function ResultCount() {
  const search = useCommandState((s) => s.search);
  const count = useCommandState((s) => s.filtered.count);
  return (
    <p role="status" className="sr-only">
      {search ? (count === 0 ? "No results" : `${count} result${count === 1 ? "" : "s"}`) : ""}
    </p>
  );
}

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const router = useRouter();
  const { viewer, demo, setDemo } = useWorkspace();
  const [, setTheme] = usePreference<ThemePreference>(PREF.theme, "light");
  const groups = visibleGroups(viewer);

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search Engage OS"
      description="Jump to a page or run a command"
    >
      <Command>
        <CommandInput placeholder="Search pages and commands…" />
        <ResultCount />
        <CommandList>
          <CommandEmpty>No results.</CommandEmpty>
          <CommandGroup heading="Actions">
            <CommandItem onSelect={() => run(() => router.push("/dashboard/campaigns/create"))}>
              <Plus /> Create campaign
            </CommandItem>
            <CommandItem onSelect={() => run(() => router.push("/dashboard/campaigns/templates"))}>
              <LayoutTemplate /> Browse campaign templates
            </CommandItem>
            <CommandItem
              value="Getting started set-up onboarding checklist"
              onSelect={() => run(() => router.push("/dashboard/getting-started"))}
            >
              <ListChecks /> Getting started
            </CommandItem>
            <CommandItem onSelect={() => run(() => setDemo(!demo))}>
              <FlaskConical /> {demo ? "Turn off demo mode" : "Turn on demo mode"}
            </CommandItem>
          </CommandGroup>
          <CommandSeparator />
          {groups.map((g) => (
            <CommandGroup key={g.id} heading={g.label}>
              {g.modules.map((mod) => {
                const Icon = mod.icon;
                return (
                  <CommandItem
                    key={mod.id}
                    value={`${mod.label} ${g.label} ${(mod.keywords ?? []).join(" ")}`}
                    onSelect={() => run(() => router.push(mod.href))}
                  >
                    <Icon /> {mod.label}
                    {mod.status === "planned" && <CommandShortcut>Soon</CommandShortcut>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          ))}
          <CommandSeparator />
          <CommandGroup heading="Theme">
            <CommandItem onSelect={() => run(() => setTheme("light"))}>
              <Sun /> Light theme
            </CommandItem>
            <CommandItem onSelect={() => run(() => setTheme("dark"))}>
              <Moon /> Dark theme
            </CommandItem>
            <CommandItem onSelect={() => run(() => setTheme("system"))}>
              <Monitor /> System theme
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
