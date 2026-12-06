"use client";

import { rewardMilestones, rewardSummary, type RewardMilestone } from "@/lib/cart-rewards";
import { fmt } from "@/lib/pricing";
import { useStore } from "@/lib/store";
import { IconCheck, IconGift, IconTag, IconTruck } from "./icons";

function RewardIcon({ kind }: { kind: RewardMilestone["kind"] }) {
  return kind === "shipping" ? <IconTruck /> : kind === "gift" ? <IconGift size={22} /> : <IconTag size={22} />;
}

const toward = (label: string) => /^\d/.test(label) ? `ל־${label}` : `ל${label}`;

export function CartRewardsBar() {
  const { cart, cartRewards, cartQuote, pricing } = useStore();
  const quote = cartQuote.quote;
  const basis = quote
    ? { subtotal: quote.subtotal, giftBasis: quote.giftBasis, total: quote.total }
    : { subtotal: pricing.total, giftBasis: pricing.total, total: pricing.total };
  const milestones = rewardMilestones(cartRewards, basis);
  if (!cart.length || !milestones.length) return null;
  const { next, earned } = rewardSummary(milestones);
  const goal = milestones.at(-1)!.threshold;
  const stops = [...new Map(milestones.map(item => [item.threshold, milestones.filter(other => other.threshold === item.threshold)])).values()];
  const message = !quote ? "ההטבות יחושבו לפי הסכום אחרי ההנחות…"
    : next ? `עוד ${fmt(next.remaining)} ${toward(next.label)}`
    : "כל הכבוד! קיבלתם את כל ההטבות בסל";

  return <div className="ship-meter cart-rewards" data-complete={!next || undefined}>
    <span className="cart-shipping-label" aria-live="polite">{next ? <RewardIcon kind={next.kind} /> : <IconCheck size={20} />}<span>{message}</span></span>
    <div className="cart-rewards-track" role="progressbar" aria-label="התקדמות להטבות הסל" aria-valuemin={0} aria-valuemax={goal}
      aria-valuenow={Math.min(goal, Math.round(basis.subtotal))} aria-valuetext={message}>
      <span className="cart-rewards-fill" style={{ width: `${quote ? Math.min(100, (basis.subtotal / goal) * 100) : 0}%` }} />
      {stops.map(items => <span key={items[0].threshold} className="cart-rewards-stop" data-reached={(!!quote && items.every(item => item.reached)) || undefined}
        style={{ insetInlineStart: `${(items[0].threshold / goal) * 100}%` }} title={`${fmt(items[0].threshold)}: ${items.map(item => item.label).join(" + ")}`}>
        <RewardIcon kind={items[0].kind} />
      </span>)}
    </div>
    {quote && earned.length > 0 && <ul className="cart-rewards-earned" aria-label="הטבות שקיבלתם">
      {earned.map(item => <li key={item.key}><IconCheck size={12} />{item.label}</li>)}
    </ul>}
  </div>;
}
