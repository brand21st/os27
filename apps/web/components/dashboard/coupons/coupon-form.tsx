"use client";

import { useRouter } from "next/navigation";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { CouponInput, type CouponInputParsed } from "@/lib/dashboard/contracts";
import { useCreateCoupon } from "@/lib/dashboard/coupon-queries";
import { FieldError } from "../network/shared";
import { useQrOptions } from "../qr/qr-form";
import { FilterSelect } from "../rewards/shared";
import { discountText } from "./shared";

const DEFAULTS: CouponInput = {
  name: "",
  kind: "single_use",
  code: "",
  quantity: 100,
  discountKind: "percent",
  discountValue: 10,
  minSpend: 0,
  scope: "all",
  businessIds: [],
  campaignId: "",
  validFrom: "",
  validUntil: "",
  limited: true,
  usageLimit: 500,
  perCustomer: 1,
};

function Choice({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; help: string }[];
  label: string;
}) {
  return (
    <RadioGroup
      value={value}
      onValueChange={(v) => onChange(String(v))}
      aria-label={label}
      className="grid gap-2 sm:grid-cols-2"
    >
      {options.map((o) => (
        <label
          key={o.value}
          className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5"
        >
          <RadioGroupItem value={o.value} className="mt-0.5" aria-label={o.label} />
          <span>
            <span className="block font-medium">{o.label}</span>
            <span className="block text-xs text-muted-foreground">{o.help}</span>
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}

function Form({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const create = useCreateCoupon();
  const can = useCanWrite("coupons");
  const opts = useQrOptions();
  const form = useForm<CouponInput, unknown, CouponInputParsed>({
    resolver: zodResolver(CouponInput),
    defaultValues: DEFAULTS,
    mode: "onTouched",
  });
  const { control, register, handleSubmit, formState } = form;
  const errors = formState.errors;
  const v = useWatch({ control });
  const single = v.kind === "single_use";

  const submit = handleSubmit((input) =>
    create.mutate(input, {
      onSuccess: (c) => {
        onDone();
        router.push(`/dashboard/coupons/${c.id}`);
      },
    }),
  );

  return (
    <>
      <form
        id="coupon-form"
        onSubmit={submit}
        noValidate
        className="flex-1 space-y-5 overflow-y-auto p-4"
      >
        <div className="space-y-1.5">
          <Label htmlFor="c-name">Name</Label>
          <Input
            id="c-name"
            placeholder="e.g. Flyer codes for the night market"
            {...register("name")}
            aria-invalid={!!errors.name}
          />
          <p className="text-xs text-muted-foreground">For your team. Customers see the code.</p>
          <FieldError message={errors.name?.message} />
        </div>

        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-medium">Kind</legend>
          <Controller
            control={control}
            name="kind"
            render={({ field }) => (
              <Choice
                label="Kind"
                value={field.value}
                onChange={field.onChange}
                options={[
                  {
                    value: "single_use",
                    label: "Single-use codes",
                    help: "A batch of unique codes. Each works once. Good for flyers and handouts.",
                  },
                  {
                    value: "shared",
                    label: "One shared code",
                    help: "One code for everyone, like a poster or social post, with limits.",
                  },
                ]}
              />
            )}
          />
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="c-code">{single ? "Code prefix" : "Code"}</Label>
            <Input
              id="c-code"
              className="font-mono uppercase"
              placeholder={single ? "SPICE" : "LANTERN10"}
              {...register("code")}
              aria-invalid={!!errors.code}
            />
            <p className="text-xs text-muted-foreground">
              {single
                ? `Codes look like ${(v.code || "SPICE").toUpperCase()}-7KQ2MX. The random part is made by the server.`
                : "Letters, numbers and dashes. Not case-sensitive."}
            </p>
            <FieldError message={errors.code?.message} />
          </div>
          {single ? (
            <div className="space-y-1.5">
              <Label htmlFor="c-qty">How many codes</Label>
              <Input
                id="c-qty"
                type="number"
                min={1}
                {...register("quantity")}
                aria-invalid={!!errors.quantity}
              />
              <p className="text-xs text-muted-foreground">You can add more later.</p>
              <FieldError message={errors.quantity?.message} />
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="c-per">Uses per customer</Label>
              <Input
                id="c-per"
                type="number"
                min={1}
                {...register("perCustomer")}
                aria-invalid={!!errors.perCustomer}
              />
              <FieldError message={errors.perCustomer?.message} />
            </div>
          )}
        </div>
        {!single && (
          <div className="space-y-2">
            <Controller
              control={control}
              name="limited"
              render={({ field }) => (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-medium">Limit total uses</span>
                  <Switch checked={field.value} onCheckedChange={field.onChange} />
                </label>
              )}
            />
            {v.limited && (
              <div className="space-y-1.5">
                <Input
                  type="number"
                  min={1}
                  className="sm:w-40"
                  aria-label="Total uses"
                  {...register("usageLimit")}
                  aria-invalid={!!errors.usageLimit}
                />
                <FieldError message={errors.usageLimit?.message} />
              </div>
            )}
          </div>
        )}

        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-medium">Discount</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <Controller
              control={control}
              name="discountKind"
              render={({ field }) => (
                <FilterSelect
                  label="Discount kind"
                  value={field.value}
                  onChange={field.onChange}
                  items={[
                    { value: "percent", label: "Percent off" },
                    { value: "amount", label: "Amount off (₹)" },
                  ]}
                  className="h-9 w-full"
                />
              )}
            />
            <div>
              <Input
                type="number"
                min={0}
                aria-label="Discount value"
                {...register("discountValue")}
                aria-invalid={!!errors.discountValue}
              />
              <FieldError message={errors.discountValue?.message} />
            </div>
            <Input
              type="number"
              min={0}
              aria-label="Minimum spend in rupees (0 for none)"
              placeholder="Min spend ₹"
              {...register("minSpend")}
            />
          </div>
          <p className="text-xs text-primary">
            {discountText({
              kind: v.discountKind ?? "percent",
              value: Number(v.discountValue) || 0,
              minSpend: Number(v.minSpend) || null,
            })}
          </p>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-medium">Where it works</legend>
          <Controller
            control={control}
            name="scope"
            render={({ field }) => (
              <Choice
                label="Where it works"
                value={field.value}
                onChange={field.onChange}
                options={[
                  { value: "all", label: "Every business", help: "Including ones added later." },
                  { value: "some", label: "Chosen businesses", help: "Only the ones you tick." },
                ]}
              />
            )}
          />
          {v.scope === "some" && (
            <Controller
              control={control}
              name="businessIds"
              render={({ field }) => (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {opts.businesses.map((b) => (
                    <li key={b.id}>
                      <label className="flex cursor-pointer items-center gap-2.5 rounded-md border p-2.5 text-sm has-data-checked:border-primary has-data-checked:bg-primary/5">
                        <Checkbox
                          checked={field.value.includes(b.id)}
                          onCheckedChange={(on) =>
                            field.onChange(
                              on ? [...field.value, b.id] : field.value.filter((x) => x !== b.id),
                            )
                          }
                        />
                        {b.name}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            />
          )}
          <FieldError message={errors.businessIds?.message} />
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Campaign</Label>
            <Controller
              control={control}
              name="campaignId"
              render={({ field }) => (
                <FilterSelect
                  label="Campaign"
                  value={field.value || "_"}
                  onChange={(x) => field.onChange(x === "_" ? "" : x)}
                  items={[
                    { value: "_", label: "None" },
                    ...opts.campaigns.map((c) => ({ value: c.id, label: c.name })),
                  ]}
                  className="h-9 w-full"
                />
              )}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-from">Valid from</Label>
            <Input id="c-from" type="date" {...register("validFrom")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-until">Valid until</Label>
            <Input
              id="c-until"
              type="date"
              {...register("validUntil")}
              aria-invalid={!!errors.validUntil}
            />
            <FieldError message={errors.validUntil?.message} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Coupons that come with a reward are created on the reward, not here.
        </p>
      </form>
      <SheetFooter className="flex-row justify-end border-t">
        {!can.allowed && (
          <p className="mr-auto self-center text-xs text-muted-foreground">{can.reason}</p>
        )}
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" form="coupon-form" disabled={!can.allowed || create.isPending}>
          {create.isPending ? "Creating…" : "Create coupon"}
        </Button>
      </SheetFooter>
    </>
  );
}

export function CreateCouponSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
      >
        <SheetHeader className="border-b">
          <SheetTitle>Create a coupon</SheetTitle>
          <SheetDescription>
            Codes are checked by the server at the till. A single-use code can only be redeemed
            once.
          </SheetDescription>
        </SheetHeader>
        {open && <Form onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}
