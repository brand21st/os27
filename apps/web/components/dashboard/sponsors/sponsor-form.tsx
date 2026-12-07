"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, Handshake, Lock, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  PLACEMENT_KINDS,
  type Sponsor,
  SponsorInput,
  type SponsorInputParsed,
} from "@/lib/dashboard/contracts";
import { useCampaigns } from "@/lib/dashboard/queries";
import {
  sponsorToInput,
  useSaveSponsor,
  useSponsor,
  useSponsorPackages,
} from "@/lib/dashboard/sponsor-queries";
import { FieldError } from "../network/shared";
import { DemoBadge, QueryErrorState, StatePanel } from "../states";
import { useWorkspace } from "../workspace-context";
import { PLACEMENT, STATUS_LABEL, rupees } from "./shared";

const NONE = "none";

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border bg-card">
      <header className="border-b px-4 py-3">
        <h2 className="text-sm font-medium">{title}</h2>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </header>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}

function Pick({
  id,
  value,
  onChange,
  items,
  label,
  invalid,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  items: { value: string; label: string }[];
  label?: string;
  invalid?: boolean;
}) {
  return (
    <Select
      value={value || null}
      onValueChange={(v) => v !== null && onChange(String(v))}
      items={items}
    >
      <SelectTrigger id={id} aria-label={label} className="w-full" aria-invalid={invalid}>
        <SelectValue placeholder="Choose…" />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Form({ sponsor }: { sponsor: Sponsor | null }) {
  const { demo } = useWorkspace();
  const router = useRouter();
  const save = useSaveSponsor();
  const packages = useSponsorPackages();
  const campaigns = useCampaigns({ status: "all", q: "", page: 1, pageSize: 100 });
  const {
    register,
    control,
    handleSubmit,
    setValue,
    getValues,
    formState: { errors },
  } = useForm<SponsorInput, unknown, SponsorInputParsed>({
    resolver: zodResolver(SponsorInput),
    defaultValues: sponsorToInput(sponsor),
  });
  const placements = useFieldArray({ control, name: "placements" });
  const contributions = useFieldArray({ control, name: "contributions" });
  const packageId = useWatch({ control, name: "packageId" });
  const pkg = packages.data?.find((p) => p.id === packageId);

  const packageItems = [
    { value: NONE, label: "No package" },
    ...(packages.data ?? []).map((p) => ({
      value: p.id,
      label: `${p.name} · ${rupees(p.price)}${
        p.slots !== null ? ` · ${Math.max(0, p.slots - p.sold)} left` : ""
      }`,
    })),
  ];
  const campaignItems = (campaigns.data?.items ?? []).map((c) => ({
    value: c.id,
    label: c.name,
  }));
  const kindItems = PLACEMENT_KINDS.map((k) => ({ value: k, label: PLACEMENT[k].label }));

  const back = sponsor ? `/dashboard/sponsors/${sponsor.id}` : "/dashboard/sponsors";
  const submit = handleSubmit(
    (input) =>
      save.mutate(
        { id: sponsor?.id, input },
        { onSuccess: (s) => router.push(`/dashboard/sponsors/${s.id}`) },
      ),
    () => toast.error("Some fields need attention"),
  );

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <Link
        href={back}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> {sponsor ? sponsor.name : "Sponsors"}
      </Link>
      <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
        {sponsor ? "Edit sponsor" : "Add a sponsor"} {demo && <DemoBadge />}
      </h1>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-5">
          <Section title="Profile">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sp-name">Name</Label>
                <Input id="sp-name" {...register("name")} aria-invalid={!!errors.name} />
                <FieldError message={errors.name?.message} />
                {sponsor && sponsor.rewards.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Funded rewards are matched on this name. Renaming unlinks them until their
                    sponsor is updated too.
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sp-web">Website</Label>
                <Input
                  id="sp-web"
                  placeholder="https://"
                  {...register("website")}
                  aria-invalid={!!errors.website}
                />
                <FieldError message={errors.website?.message} />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="sp-cname">Contact name</Label>
                <Input
                  id="sp-cname"
                  {...register("contactName")}
                  aria-invalid={!!errors.contactName}
                />
                <FieldError message={errors.contactName?.message} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sp-cemail">Email</Label>
                <Input
                  id="sp-cemail"
                  type="email"
                  {...register("contactEmail")}
                  aria-invalid={!!errors.contactEmail}
                />
                <FieldError message={errors.contactEmail?.message} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sp-cphone">Phone</Label>
                <Input
                  id="sp-cphone"
                  type="tel"
                  {...register("contactPhone")}
                  aria-invalid={!!errors.contactPhone}
                />
                <FieldError message={errors.contactPhone?.message} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sp-notes">Notes (staff only)</Label>
              <Textarea id="sp-notes" rows={2} {...register("notes")} />
              <FieldError message={errors.notes?.message} />
            </div>
          </Section>

          <Section
            title="Brand placements"
            description="Where the sponsor’s brand appears. Only in-app placements can be counted."
          >
            {placements.fields.length === 0 ? (
              <p className="text-sm text-muted-foreground">No placements yet.</p>
            ) : (
              <ul className="space-y-2">
                {placements.fields.map((f, i) => (
                  <li key={f.id} className="space-y-1">
                    <div className="flex items-start gap-2">
                      <div className="w-48 shrink-0">
                        <Controller
                          control={control}
                          name={`placements.${i}.kind`}
                          render={({ field }) => (
                            <Pick
                              value={field.value}
                              onChange={field.onChange}
                              items={kindItems}
                              label={`Placement ${i + 1} type`}
                            />
                          )}
                        />
                      </div>
                      <Input
                        aria-label={`Placement ${i + 1} description`}
                        placeholder="Where exactly"
                        {...register(`placements.${i}.label`)}
                        aria-invalid={!!errors.placements?.[i]?.label}
                      />
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        className="mt-0.5"
                        aria-label={`Remove placement ${i + 1}`}
                        onClick={() => placements.remove(i)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                    <FieldError message={errors.placements?.[i]?.label?.message} />
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={placements.fields.length >= 20}
                onClick={() => placements.append({ kind: "app_logo", label: "" })}
              >
                <Plus /> Add placement
              </Button>
              {pkg && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const have = new Set(getValues("placements").map((p) => p.kind));
                    const add = pkg.placements.filter((k) => !have.has(k));
                    if (!add.length) return toast.info("All of the package’s placements are here");
                    setValue(
                      "placements",
                      [
                        ...getValues("placements"),
                        ...add.map((k) => ({ kind: k, label: PLACEMENT[k].label })),
                      ],
                      { shouldDirty: true },
                    );
                  }}
                >
                  Add the {pkg.name} placements
                </Button>
              )}
            </div>
          </Section>

          <Section
            title="Campaign contributions"
            description="Cash or in-kind support for specific campaigns. In-kind uses the agreed value."
          >
            {contributions.fields.length === 0 ? (
              <p className="text-sm text-muted-foreground">No contributions yet.</p>
            ) : (
              <ul className="space-y-3">
                {contributions.fields.map((f, i) => {
                  const e = errors.contributions?.[i];
                  return (
                    <li key={f.id} className="space-y-1">
                      <div className="grid items-start gap-2 sm:grid-cols-[1fr_8rem_7rem_1fr_auto]">
                        <Controller
                          control={control}
                          name={`contributions.${i}.campaignId`}
                          render={({ field }) => (
                            <Pick
                              value={field.value}
                              onChange={field.onChange}
                              items={campaignItems}
                              label={`Contribution ${i + 1} campaign`}
                              invalid={!!e?.campaignId}
                            />
                          )}
                        />
                        <Controller
                          control={control}
                          name={`contributions.${i}.kind`}
                          render={({ field }) => (
                            <Pick
                              value={field.value}
                              onChange={field.onChange}
                              items={[
                                { value: "cash", label: "Cash" },
                                { value: "in_kind", label: "In kind" },
                              ]}
                              label={`Contribution ${i + 1} type`}
                            />
                          )}
                        />
                        <Input
                          type="number"
                          min={0}
                          aria-label={`Contribution ${i + 1} amount in rupees`}
                          placeholder="₹"
                          {...register(`contributions.${i}.amount`)}
                          aria-invalid={!!e?.amount}
                        />
                        <Input
                          aria-label={`Contribution ${i + 1} note`}
                          placeholder="What it pays for"
                          {...register(`contributions.${i}.note`)}
                        />
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="mt-0.5"
                          aria-label={`Remove contribution ${i + 1}`}
                          onClick={() => contributions.remove(i)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                      <FieldError message={e?.campaignId?.message ?? e?.amount?.message} />
                    </li>
                  );
                })}
              </ul>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={contributions.fields.length >= 20}
              onClick={() =>
                contributions.append({ campaignId: "", kind: "cash", amount: 0, note: "" })
              }
            >
              <Plus /> Add contribution
            </Button>
          </Section>
        </div>

        <div className="space-y-5 xl:sticky xl:top-20">
          <Section title="Contract">
            <div className="space-y-1.5">
              <Label htmlFor="sp-status">Status</Label>
              <Controller
                control={control}
                name="status"
                render={({ field }) => (
                  <Pick
                    id="sp-status"
                    value={field.value}
                    onChange={field.onChange}
                    items={(["prospect", "active", "ended"] as const).map((s) => ({
                      value: s,
                      label: STATUS_LABEL[s],
                    }))}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sp-pkg">Package</Label>
              <Controller
                control={control}
                name="packageId"
                render={({ field }) => (
                  <Pick
                    id="sp-pkg"
                    value={field.value || NONE}
                    onChange={(v) => {
                      field.onChange(v === NONE ? "" : v);
                      const p = packages.data?.find((x) => x.id === v);
                      if (p && !getValues("contractValue"))
                        setValue("contractValue", String(p.price), { shouldDirty: true });
                    }}
                    items={packageItems}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sp-value">Contract value (₹)</Label>
              <Input
                id="sp-value"
                inputMode="numeric"
                placeholder="Not agreed yet"
                {...register("contractValue")}
                aria-invalid={!!errors.contractValue}
              />
              <FieldError message={errors.contractValue?.message} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label htmlFor="sp-start">Starts</Label>
                <Input
                  id="sp-start"
                  type="date"
                  {...register("startsAt")}
                  aria-invalid={!!errors.startsAt}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sp-end">Ends</Label>
                <Input
                  id="sp-end"
                  type="date"
                  {...register("endsAt")}
                  aria-invalid={!!errors.endsAt}
                />
              </div>
            </div>
            <FieldError message={errors.startsAt?.message ?? errors.endsAt?.message} />
          </Section>
          <div className="flex flex-col gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : sponsor ? "Save changes" : "Add sponsor"}
            </Button>
            <Button variant="outline" nativeButton={false} render={<Link href={back} />}>
              Cancel
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}

export function SponsorForm() {
  const params = useParams<{ id?: string }>();
  const can = useCanWrite("sponsors");
  const existing = useSponsor(params.id ?? "");
  if (!can.allowed)
    return (
      <StatePanel icon={<Lock />} title="Sponsors can’t be changed yet" className="py-16">
        {can.reason}
      </StatePanel>
    );
  if (!params.id) return <Form sponsor={null} />;
  if (existing.isPending) return <Skeleton className="h-96" />;
  if (existing.error)
    return (
      <QueryErrorState
        error={existing.error}
        endpoint="GET /api/v1/sponsors/:id"
        onRetry={() => existing.refetch()}
        className="py-16"
      />
    );
  if (!existing.data)
    return (
      <StatePanel icon={<Handshake />} title="Sponsor not found" className="py-16">
        It may have been deleted, or it belongs to another organisation.
      </StatePanel>
    );
  return <Form key={existing.data.id} sponsor={existing.data} />;
}
