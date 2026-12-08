import { z } from "zod";

const locationId = z.uuid().toLowerCase();

/** A member code as typed or scanned, e.g. "M-7KQ2HX" or "m7kq2hx". */
export const MemberCode = z.string().trim().min(4).max(20);

export const CounterLocationQuery = z.object({ locationId: locationId.optional() });
export type CounterLocationQuery = z.infer<typeof CounterLocationQuery>;

export const MemberLookupQuery = z.object({ locationId });
export type MemberLookupQuery = z.infer<typeof MemberLookupQuery>;

export const CheckInBody = z.object({ code: MemberCode, locationId });
export type CheckInBody = z.infer<typeof CheckInBody>;
