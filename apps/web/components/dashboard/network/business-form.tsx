"use client";

import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { BUSINESS_CATEGORIES, BusinessInput, slugify } from "@/lib/dashboard/contracts";
import { useCreateBusiness } from "@/lib/dashboard/network-queries";
import { FieldError } from "./shared";

const EMPTY: BusinessInput = {
  name: "",
  slug: "",
  category: "",
  description: "",
  contact: { phone: "", email: "", website: "" },
};

export function BusinessFormSheet({
  open,
  onOpenChange,
  isFestival,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isFestival: boolean;
}) {
  const create = useCreateBusiness();
  const can = useCanWrite("businesses");
  const [slugEdited, setSlugEdited] = useState(false);
  const { register, control, handleSubmit, setValue, reset, setError, formState } =
    useForm<BusinessInput>({
      resolver: zodResolver(BusinessInput),
      defaultValues: EMPTY,
      mode: "onTouched",
    });
  const errors = formState.errors;

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      reset(EMPTY);
      setSlugEdited(false);
    }
  };

  const onSubmit = handleSubmit((input) =>
    create.mutate(input, {
      onSuccess: () => close(false),
      onError: (e) => {
        if (/slug/i.test(e.message)) setError("slug", { message: e.message });
      },
    }),
  );

  const nameField = register("name");

  return (
    <Sheet open={open} onOpenChange={close}>
      <SheetContent
        side="right"
        className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <SheetHeader className="border-b">
          <SheetTitle>{isFestival ? "Onboard a merchant" : "Add a business"}</SheetTitle>
          <SheetDescription>
            {isFestival
              ? "Add a participating business to this festival. You can add its locations and staff next."
              : "Add a business to this organisation. You can add its locations and staff next."}
          </SheetDescription>
        </SheetHeader>
        <form
          id="business-form"
          onSubmit={onSubmit}
          noValidate
          className="flex-1 space-y-4 overflow-y-auto p-4"
        >
          <div className="space-y-1.5">
            <Label htmlFor="b-name">Business name</Label>
            <Input
              id="b-name"
              {...nameField}
              onChange={(e) => {
                void nameField.onChange(e);
                if (!slugEdited)
                  setValue("slug", slugify(e.target.value), {
                    shouldValidate: formState.isSubmitted,
                  });
              }}
              aria-invalid={!!errors.name}
              autoComplete="organization"
            />
            <FieldError message={errors.name?.message} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="b-slug">URL name</Label>
            <div className="flex items-center rounded-lg border focus-within:ring-3 focus-within:ring-ring/50">
              <span className="pl-2.5 text-sm text-muted-foreground">…/b/</span>
              <Input
                id="b-slug"
                {...register("slug", { onChange: () => setSlugEdited(true) })}
                aria-invalid={!!errors.slug}
                className="border-0 pl-0.5 font-mono text-sm focus-visible:ring-0"
              />
            </div>
            <FieldError message={errors.slug?.message} />
          </div>
          <div className="space-y-1.5">
            <Label>Category</Label>
            <Controller
              control={control}
              name="category"
              render={({ field }) => (
                <Select value={field.value || null} onValueChange={(v) => field.onChange(v ?? "")}>
                  <SelectTrigger
                    className="w-full"
                    aria-label="Category"
                    aria-invalid={!!errors.category}
                    onBlur={field.onBlur}
                  >
                    <SelectValue placeholder="Choose a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {BUSINESS_CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            <FieldError message={errors.category?.message} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="b-desc">
              Description <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="b-desc"
              rows={3}
              {...register("description")}
              aria-invalid={!!errors.description}
            />
            <FieldError message={errors.description?.message} />
          </div>
          <fieldset className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">
              Contact <span className="font-normal text-muted-foreground">(optional)</span>
            </legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="b-phone">Phone</Label>
                <Input
                  id="b-phone"
                  type="tel"
                  autoComplete="tel"
                  {...register("contact.phone")}
                  aria-invalid={!!errors.contact?.phone}
                />
                <FieldError message={errors.contact?.phone?.message} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="b-email">Email</Label>
                <Input
                  id="b-email"
                  type="email"
                  autoComplete="email"
                  {...register("contact.email")}
                  aria-invalid={!!errors.contact?.email}
                />
                <FieldError message={errors.contact?.email?.message} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="b-web">Website</Label>
              <Input
                id="b-web"
                type="url"
                placeholder="https://"
                {...register("contact.website")}
                aria-invalid={!!errors.contact?.website}
              />
              <FieldError message={errors.contact?.website?.message} />
            </div>
          </fieldset>
          <p className="text-xs text-muted-foreground">
            Logo upload and opening hours arrive with the business profile API (M3).
          </p>
        </form>
        <SheetFooter className="flex-row justify-end border-t">
          {!can.allowed && (
            <p className="mr-auto self-center text-xs text-muted-foreground">{can.reason}</p>
          )}
          <Button type="button" variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button type="submit" form="business-form" disabled={!can.allowed || create.isPending}>
            {isFestival ? "Add merchant" : "Add business"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
