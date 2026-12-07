"use client";

import Link from "next/link";
import { Panel } from "./overview/panels";

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A panel of links to related records, with a short meta line on the right. */
export function LinkList({
  title,
  icon,
  items,
  empty,
  total,
  action,
}: {
  title: string;
  icon: React.ReactNode;
  items: { key: string; href: string; name: string; meta: React.ReactNode }[];
  empty: React.ReactNode;
  /** When only some items are listed, the full count for the title. */
  total?: number;
  action?: React.ReactNode;
}) {
  return (
    <Panel title={`${title} · ${total ?? items.length}`} action={action}>
      {items.length === 0 ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0">
          {icon}
          <span>{empty}</span>
        </p>
      ) : (
        <ul className="-my-1.5 divide-y">
          {items.map((i) => (
            <li key={i.key} className="flex items-center justify-between gap-3 py-1.5 text-sm">
              <Link href={i.href} className="min-w-0 truncate font-medium hover:underline">
                {i.name}
              </Link>
              <span className="shrink-0 text-right text-xs text-muted-foreground">{i.meta}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
