import type { Product } from "@/lib/catalog";
import { IconTag } from "./icons";

export function PromotionBadge({ kind, detail }: { kind: NonNullable<Product["promotion"]>; detail?: string }) {
  return <span className="promotion-badge">
    <IconTag size={14} />
    <span>{kind === "quantity" ? "מבצע כמות" : "מבצע"}</span>
    {detail && <bdi className="promotion-badge-detail">{detail}</bdi>}
  </span>;
}
