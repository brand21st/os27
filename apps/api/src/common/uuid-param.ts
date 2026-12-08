import { NotFoundException, Param, type PipeTransform } from "@nestjs/common";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Malformed IDs are answered like unknown ones: 404, not a validation error. */
class UuidOr404Pipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (typeof value !== "string" || !UUID.test(value)) throw new NotFoundException("Not found.");
    return value.toLowerCase();
  }
}

export const UuidParam = (name: string) => Param(name, new UuidOr404Pipe());
