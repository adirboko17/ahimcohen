"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

type Props = { children: ReactNode; className?: string; iconOnly?: boolean; onCurrentPage?: () => void };

function AccountLinkContent({ children, iconOnly }: Pick<Props, "children" | "iconOnly">) {
  const { pending } = useLinkStatus();
  if (!pending) return children;
  return <span role="status" aria-label="פותח את החשבון">{iconOnly ? "…" : "פותח את החשבון…"}</span>;
}

export function AccountLink({ children, className, iconOnly, onCurrentPage }: Props) {
  const path = usePathname();
  return <Link href="/account" className={className} aria-label={iconOnly ? "אזור אישי" : undefined}
    onNavigate={path === "/account" ? onCurrentPage : undefined}>
    <AccountLinkContent iconOnly={iconOnly}>{children}</AccountLinkContent>
  </Link>;
}
