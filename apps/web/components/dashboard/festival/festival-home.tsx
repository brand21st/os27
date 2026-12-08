"use client";

import { FestivalConsole } from "./festival-console";
import { FestivalOverviewPage } from "./overview";
import { useWorkspace } from "../workspace-context";

/**
 * The festival workspace home: the demo overview (with its map, gifts, fraud and reports
 * pages) in demo mode, and the live festival console for a signed-in organisation.
 */
export function FestivalHome() {
  const { demo } = useWorkspace();
  return demo ? <FestivalOverviewPage /> : <FestivalConsole />;
}
