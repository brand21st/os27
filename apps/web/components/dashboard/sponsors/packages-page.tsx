"use client";

import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  PLACEMENT_KINDS,
  type SponsorPackage,
  SponsorPackageInput,
  type SponsorPackageInputParsed,
} from "@/lib/dashboard/contracts";
import {
  useDeletePackage,
  useSavePackage,
  useSponsorPackages,
} from "@/lib/dashboard/sponsor-queries";
import { FieldError } from "../network/shared";
import { EmptyState, QueryErrorState } from "../states";
import { PLACEMENT, SponsorsHeader, rupees } from "./shared";

function PackageForm({ pkg, onDone }: { pkg: SponsorPackage | null; onDone: () => void }) {
  const save = useSavePackage();
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<SponsorPackageInput, unknown, SponsorPackageInputParsed>({
    resolver: zodResolver(SponsorPackageInput),
    defaultValues: {
      name: pkg?.name ?? "",
      price: pkg?.price ?? 0,
      slots: pkg?.slots === null || !pkg ? "" : String(pkg.slots),
      benefits: pkg?.benefits.join("\n") ?? "",
      placements: pkg?.placements ?? [],
    },
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={handleSubmit((input) => save.mutate({ id: pkg?.id, input }, { onSuccess: onDone }))}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem_6rem]">
        <div className="space-y-1.5">
          <Label htmlFor="pk-name">Name</Label>
          <Input id="pk-name" {...register("name")} aria-invalid={!!errors.name} />
          <FieldError message={errors.name?.message} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pk-price">Price (₹)</Label>
          <Input
            id="pk-price"
            type="number"
            min={0}
            {...register("price")}
            aria-invalid={!!errors.price}
          />
          <FieldError message={errors.price?.message} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pk-slots">Slots</Label>
          <Input
            id="pk-slots"
            inputMode="numeric"
            placeholder="No limit"
            {...register("slots")}
            aria-invalid={!!errors.slots}
          />
        </div>
      </div>
      <FieldError message={errors.slots?.message} />
      <div className="space-y-1.5">
        <Label htmlFor="pk-benefits">What’s included (one per line)</Label>
        <Textarea
          id="pk-benefits"
          rows={4}
          {...register("benefits")}
          aria-invalid={!!errors.benefits}
        />
        <FieldError message={errors.benefits?.message} />
      </div>
      <Controller
        control={control}
        name="placements"
        render={({ field }) => (
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Placements</legend>
            <ul className="grid gap-1 sm:grid-cols-2">
              {PLACEMENT_KINDS.map((k) => (
                <li key={k}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                    <Checkbox
                      checked={field.value.includes(k)}
                      onCheckedChange={(on) =>
                        field.onChange(
                          on ? [...field.value, k] : field.value.filter((x) => x !== k),
                        )
                      }
                    />
                    {PLACEMENT[k].label}
                    {!PLACEMENT[k].measurable && (
                      <span className="text-xs text-muted-foreground">not counted</span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
            <FieldError message={errors.placements?.message} />
          </fieldset>
        )}
      />
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : pkg ? "Save changes" : "Create package"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function PackagesPage() {
  const can = useCanWrite("sponsors");
  const { data, error, isPending, refetch } = useSponsorPackages();
  const del = useDeletePackage();
  const [editing, setEditing] = useState<SponsorPackage | "new" | null>(null);
  const [removing, setRemoving] = useState<SponsorPackage | null>(null);

  const create = (
    <Button size="sm" disabled={!can.allowed} title={can.reason} onClick={() => setEditing("new")}>
      <Plus /> New package
    </Button>
  );

  return (
    <div className="space-y-5">
      <SponsorsHeader
        title="Sponsors"
        description="The packages you offer sponsors, what each includes and how many are left."
        actions={create}
      />
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/sponsor-packages"
          onRetry={() => refetch()}
          className="py-16"
        />
      ) : data.length === 0 ? (
        <EmptyState className="py-16" title="No packages yet" actions={create}>
          Set out what a sponsor gets at each price, like a title partner, gold and community.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.map((p) => (
            <li key={p.id} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-medium">{p.name}</h2>
                  <p className="text-lg font-semibold tabular-nums">{rupees(p.price)}</p>
                </div>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {p.slots === null
                    ? `${p.sold} active · no limit`
                    : `${p.sold} of ${p.slots} taken`}
                </span>
              </div>
              {p.benefits.length > 0 && (
                <ul className="space-y-1 text-sm">
                  {p.benefits.map((b, i) => (
                    <li key={i} className="flex gap-2">
                      <Check className="mt-0.5 size-3.5 shrink-0 text-primary" /> {b}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">
                {p.placements.map((k) => PLACEMENT[k].label).join(" · ")}
              </p>
              <div className="mt-auto flex gap-2 border-t pt-3">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!can.allowed}
                  title={can.reason}
                  onClick={() => setEditing(p)}
                >
                  <Pencil /> Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!can.allowed}
                  title={can.reason}
                  onClick={() => setRemoving(p)}
                >
                  <Trash2 /> Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {editing === "new" ? "New package" : `Edit ${editing.name}`}
              </DialogTitle>
              <DialogDescription>
                Changing a package doesn’t change contracts already agreed.
              </DialogDescription>
            </DialogHeader>
            <PackageForm pkg={editing === "new" ? null : editing} onDone={() => setEditing(null)} />
          </DialogContent>
        </Dialog>
      )}
      {removing && (
        <Dialog open onOpenChange={(o) => !o && setRemoving(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Delete {removing.name}?</DialogTitle>
              <DialogDescription>
                Only packages no sponsor is on can be deleted. Sponsors keep their contracts either
                way.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button
                variant="destructive"
                disabled={del.isPending}
                onClick={() => del.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
              >
                {del.isPending ? "Deleting…" : "Delete"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
