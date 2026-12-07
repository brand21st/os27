import { Suspense } from "react";
import { ModuleRoute } from "@/components/dashboard/module-route";

/**
 * Routes for modules whose UI isn't built yet. The client component looks the path up in the
 * module registry and renders the honest "not available" state, or a 404 state for unknown paths.
 */
export default function PlannedModulePage() {
  return (
    <Suspense>
      <ModuleRoute />
    </Suspense>
  );
}
