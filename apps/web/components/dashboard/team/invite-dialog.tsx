"use client";

import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Building2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { InviteInput, type InviteParsed } from "@/lib/dashboard/contracts";
import { BUSINESS_ROLES, ORG_ROLES, ROLES } from "@/lib/dashboard/team-roles";
import { useInvite } from "@/lib/dashboard/team-queries";
import { FieldError } from "../network/shared";

const DEFAULTS: InviteInput = {
  email: "",
  scope: "business",
  orgRole: "org_admin",
  businessId: "",
  businessRole: "business_staff",
};

function RoleSelect({
  id,
  value,
  onChange,
  roles,
  invalid,
}: {
  id: string;
  value: string | undefined;
  onChange: (v: string) => void;
  roles: readonly (keyof typeof ROLES)[];
  invalid?: boolean;
}) {
  const items = roles.map((r) => ({ value: r, label: ROLES[r].label }));
  return (
    <Select value={value ?? ""} onValueChange={(v) => v && onChange(String(v))} items={items}>
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid}>
        <SelectValue placeholder="Choose a role" />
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

export function InviteDialog({
  open,
  onOpenChange,
  businesses,
  defaultBusinessId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  businesses: { id: string; name: string }[];
  defaultBusinessId?: string;
}) {
  const invite = useInvite();
  const { control, register, handleSubmit, reset, formState } = useForm<
    InviteInput,
    unknown,
    InviteParsed
  >({
    resolver: zodResolver(InviteInput),
    defaultValues: { ...DEFAULTS, businessId: defaultBusinessId ?? "" },
    mode: "onTouched",
  });
  const errors = formState.errors;
  const v = useWatch({ control });
  const role = v.scope === "org" ? v.orgRole : v.businessRole;
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) reset({ ...DEFAULTS, businessId: defaultBusinessId ?? "" });
  };
  const businessItems = businesses.map((b) => ({ value: b.id, label: b.name }));

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Invite a team member</DialogTitle>
          <DialogDescription>
            They get an email link that works for 7 days. They join with the access you choose here,
            and you can change it later.
          </DialogDescription>
        </DialogHeader>
        <form
          id="invite-form"
          noValidate
          className="space-y-4"
          onSubmit={handleSubmit((input) =>
            invite.mutate(input, { onSuccess: () => close(false) }),
          )}
        >
          <div className="space-y-1.5">
            <Label htmlFor="invite-email">Work email</Label>
            <Input
              id="invite-email"
              type="email"
              autoComplete="off"
              placeholder="name@business.com"
              {...register("email")}
              aria-invalid={!!errors.email}
            />
            <FieldError message={errors.email?.message} />
          </div>
          <Controller
            control={control}
            name="scope"
            render={({ field }) => (
              <RadioGroup
                value={field.value}
                onValueChange={(x) => field.onChange(String(x))}
                aria-label="Access"
                className="grid grid-cols-2 gap-2"
              >
                {(
                  [
                    ["business", "One business", Building2],
                    ["org", "Whole organisation", ShieldCheck],
                  ] as const
                ).map(([val, label, Icon]) => (
                  <label
                    key={val}
                    className="flex cursor-pointer items-center gap-2 rounded-md border p-2.5 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5"
                  >
                    <RadioGroupItem value={val} aria-label={label} />
                    <Icon className="size-3.5 text-muted-foreground" />
                    {label}
                  </label>
                ))}
              </RadioGroup>
            )}
          />
          {v.scope === "business" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="invite-business">Business</Label>
                <Controller
                  control={control}
                  name="businessId"
                  render={({ field }) => (
                    <Select
                      value={field.value ?? ""}
                      onValueChange={(x) => x && field.onChange(String(x))}
                      items={businessItems}
                    >
                      <SelectTrigger
                        id="invite-business"
                        className="w-full"
                        aria-invalid={!!errors.businessId}
                      >
                        <SelectValue placeholder="Choose a business" />
                      </SelectTrigger>
                      <SelectContent>
                        {businessItems.map((b) => (
                          <SelectItem key={b.value} value={b.value}>
                            {b.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                <FieldError message={errors.businessId?.message} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="invite-brole">Role</Label>
                <Controller
                  control={control}
                  name="businessRole"
                  render={({ field }) => (
                    <RoleSelect
                      id="invite-brole"
                      value={field.value}
                      onChange={field.onChange}
                      roles={BUSINESS_ROLES}
                      invalid={!!errors.businessRole}
                    />
                  )}
                />
                <FieldError message={errors.businessRole?.message} />
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="invite-orole">Role</Label>
              <Controller
                control={control}
                name="orgRole"
                render={({ field }) => (
                  <RoleSelect
                    id="invite-orole"
                    value={field.value}
                    onChange={field.onChange}
                    roles={ORG_ROLES}
                    invalid={!!errors.orgRole}
                  />
                )}
              />
              <FieldError message={errors.orgRole?.message} />
            </div>
          )}
          {role && (
            <p className="rounded-md bg-muted/50 p-2.5 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{ROLES[role].label}:</span>{" "}
              {ROLES[role].summary}
            </p>
          )}
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button type="submit" form="invite-form" disabled={invite.isPending}>
            {invite.isPending ? "Sending…" : "Send invite"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
