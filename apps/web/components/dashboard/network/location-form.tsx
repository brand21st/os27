"use client";

import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { LocateFixed } from "lucide-react";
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
import { useCanWrite } from "@/lib/dashboard/capabilities";
import { LocationInput, type LocationSummary } from "@/lib/dashboard/contracts";
import { useSaveLocation } from "@/lib/dashboard/network-queries";
import { FieldError, TIMEZONES } from "./shared";

function toInput(l: LocationSummary | null, businessId: string): LocationInput {
  return {
    businessId: l?.businessId ?? businessId,
    name: l?.name ?? "",
    address: l?.address ?? "",
    latitude: l?.latitude?.toString() ?? "",
    longitude: l?.longitude?.toString() ?? "",
    timezone: l?.timezone ?? "Asia/Kolkata",
  };
}

export function LocationFormSheet({
  open,
  onOpenChange,
  location,
  businesses,
  defaultBusinessId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null to create a new location */
  location: LocationSummary | null;
  businesses: { id: string; name: string }[];
  defaultBusinessId?: string;
}) {
  const save = useSaveLocation();
  const can = useCanWrite("locations");
  const [geoError, setGeoError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const fallbackBusiness = defaultBusinessId ?? (businesses.length === 1 ? businesses[0].id : "");
  const { register, control, handleSubmit, reset, setValue, formState } = useForm<LocationInput>({
    resolver: zodResolver(LocationInput),
    defaultValues: toInput(location, fallbackBusiness),
    mode: "onTouched",
  });
  const errors = formState.errors;

  // Load the selected location (or a blank form) each time the sheet opens.
  useEffect(() => {
    if (open) reset(toInput(location, fallbackBusiness));
  }, [open, location, fallbackBusiness, reset]);

  const fillCurrentPosition = () => {
    if (!("geolocation" in navigator)) {
      setGeoError("This browser can’t share its location.");
      return;
    }
    setLocating(true);
    setGeoError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setValue("latitude", pos.coords.latitude.toFixed(6), { shouldValidate: true });
        setValue("longitude", pos.coords.longitude.toFixed(6), { shouldValidate: true });
        setLocating(false);
      },
      (err) => {
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? "Location permission was denied."
            : "Couldn’t get your location.",
        );
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const onSubmit = handleSubmit((input) =>
    save.mutate({ id: location?.id, input }, { onSuccess: () => onOpenChange(false) }),
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <SheetHeader className="border-b">
          <SheetTitle>{location ? `Edit ${location.name}` : "Add a location"}</SheetTitle>
          <SheetDescription>
            Customers verify visits at a location. Coordinates are used for the campaign map and
            distance checks.
          </SheetDescription>
        </SheetHeader>
        <form
          id="location-form"
          onSubmit={onSubmit}
          noValidate
          className="flex-1 space-y-4 overflow-y-auto p-4"
        >
          <div className="space-y-1.5">
            <Label>Business</Label>
            <Controller
              control={control}
              name="businessId"
              render={({ field }) => (
                <Select
                  value={field.value || null}
                  onValueChange={(v) => field.onChange(v ?? "")}
                  items={businesses.map((b) => ({ value: b.id, label: b.name }))}
                  disabled={!!location}
                >
                  <SelectTrigger
                    className="w-full"
                    aria-label="Business"
                    aria-invalid={!!errors.businessId}
                  >
                    <SelectValue placeholder="Choose a business" />
                  </SelectTrigger>
                  <SelectContent>
                    {businesses.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {location && (
              <p className="text-xs text-muted-foreground">
                A location can’t move to another business.
              </p>
            )}
            <FieldError message={errors.businessId?.message} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="l-name">Location name</Label>
            <Input
              id="l-name"
              {...register("name")}
              aria-invalid={!!errors.name}
              placeholder="e.g. Main Street Store"
            />
            <FieldError message={errors.name?.message} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="l-address">Address</Label>
            <Input
              id="l-address"
              autoComplete="street-address"
              {...register("address")}
              aria-invalid={!!errors.address}
            />
            <FieldError message={errors.address?.message} />
          </div>
          <fieldset className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">Coordinates</legend>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="l-lat">Latitude</Label>
                <Input
                  id="l-lat"
                  inputMode="decimal"
                  {...register("latitude")}
                  aria-invalid={!!errors.latitude}
                  placeholder="11.665400"
                />
                <FieldError message={errors.latitude?.message} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="l-lng">Longitude</Label>
                <Input
                  id="l-lng"
                  inputMode="decimal"
                  {...register("longitude")}
                  aria-invalid={!!errors.longitude}
                  placeholder="76.262700"
                />
                <FieldError message={errors.longitude?.message} />
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={fillCurrentPosition}
              disabled={locating}
            >
              <LocateFixed /> {locating ? "Locating…" : "Use my current location"}
            </Button>
            {geoError && <p className="text-xs text-destructive">{geoError}</p>}
          </fieldset>
          <div className="space-y-1.5">
            <Label>Time zone</Label>
            <Controller
              control={control}
              name="timezone"
              render={({ field }) => (
                <Select value={field.value} onValueChange={(v) => v && field.onChange(v)}>
                  <SelectTrigger className="w-full" aria-label="Time zone">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TIMEZONES.map((tz) => (
                      <SelectItem key={tz} value={tz}>
                        {tz}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </div>
        </form>
        <SheetFooter className="flex-row justify-end border-t">
          {!can.allowed && (
            <p className="mr-auto self-center text-xs text-muted-foreground">{can.reason}</p>
          )}
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="location-form" disabled={!can.allowed || save.isPending}>
            {location ? "Save changes" : "Add location"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
