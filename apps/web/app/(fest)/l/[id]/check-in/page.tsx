import { Suspense } from "react";
import { NotHereYet } from "@/components/fest/info-pages";

export default function Page() {
  return (
    <Suspense>
      <NotHereYet kind="check-in" />
    </Suspense>
  );
}
