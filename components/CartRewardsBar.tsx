"use client";

import { rewardMilestones, rewardSummary, type RewardMilestone } from "@/lib/cart-rewards";
import { fmt } from "@/lib/pricing";
import { useStore } from "@/lib/store";
import { IconCheck, IconGift, IconTag, IconTruck } from "./icons";

function RewardIcon({ kind }: { kind: RewardMilestone["kind"] }) {
  return kind === "shipping" ? <IconTruck /> : kind === "gift" ? <IconGift size={18} /> : <IconTag size={18} />;
}

export function CartRewardsBar() {
  const { cart, cartRewards, cartQuote } = useStore();
  const quote = cartQuote.quote ?? cartQuote.previousQuote;
  const refreshing = !!cartQuote.previousQuote;
  const basis = quote
    ? { subtotal: quote.subtotal, giftBasis: quote.giftBasis, total: quote.total }
    : { subtotal: 0, giftBasis: 0, total: 0 };
  const milestones = rewardMilestones(cartRewards, basis);
  if (!cart.length || !milestones.length) return null;
  const { next, targets, earned } = rewardSummary(milestones);
  const goal = next?.threshold ?? milestones[milestones.length - 1].threshold;
  const start = milestones.findLast(item => item.reached && item.threshold < goal)?.threshold ?? 0;
  const amount = next ? Math.max(start, Math.round((goal - next.remaining) * 100) / 100) : goal;
  const percent = (amount - start) / (goal - start) * 100;
  const later = new Map<number, string[]>();
  for (const item of milestones) {
    if (!item.reached && !targets.includes(item)) {
      later.set(item.threshold, [...(later.get(item.threshold) ?? []), item.label]);
    }
  }

  return <section className="cart-rewards" aria-label="הטבות בסל" aria-busy={cartQuote.pending || undefined}
    data-updating={refreshing || undefined}>
    <div className="cart-rewards-next" aria-live="polite">
      {!quote ? <div className="cart-rewards-heading">
        <h3>הטבות בסל</h3>
        {cartQuote.error && <span>הזכאות טרם אומתה</span>}
      </div> : next ? <>
        <div className="cart-rewards-heading">
          <h3>{targets.length > 1 ? "ההטבות הבאות" : "ההטבה הבאה"}</h3>
          <span className="cart-rewards-remaining">חסרים <bdi>{fmt(next.remaining)}</bdi></span>
        </div>
        <div className="cart-rewards-target">
          <strong>{targets.map(item => item.label).join(" + ")}</strong>
          <span>בקנייה מ־<bdi>{fmt(goal)}</bdi></span>
        </div>
        <div className="cart-rewards-meter" role="progressbar" aria-label="התקדמות למדרגת ההטבה הבאה"
          aria-valuemin={start} aria-valuemax={goal} aria-valuenow={amount}
          aria-valuetext={`חסרים ${fmt(next.remaining)} להטבות: ${targets.map(item => item.label).join(", ")}`}>
          <span className="cart-rewards-rail">
            <span className="cart-rewards-fill" style={{ width: `${percent}%` }} />
          </span>
          <span className="cart-rewards-goal" aria-hidden="true">
            {[...new Set(targets.map(item => item.kind))].map(kind => <RewardIcon key={kind} kind={kind} />)}
          </span>
        </div>
      </> : <h3 className="cart-rewards-complete"><IconCheck size={16} aria-hidden="true" /> כל ההטבות זמינות</h3>}
    </div>
    {quote && earned.length > 0 && <div className="cart-rewards-earned" aria-live="polite">
      {next && <h4>כבר זכאים</h4>}
      <ul className="cart-rewards-list" role="list" aria-label="הטבות שכבר זמינות">
        {earned.map(item => {
          const gift = item.kind === "gift";
          const claimed = gift && cart.some(line => line.gift === item.giftId);
          return <li key={item.key} data-kind={item.kind} data-reached="true">
            {gift && !claimed ? <IconGift size={14} aria-hidden="true" /> : <IconCheck size={14} aria-hidden="true" />}
            <span>{item.label}{gift && <small>{claimed ? " · המתנה בסל" : " · לבחירה בסל"}</small>}</span>
          </li>;
        })}
      </ul>
    </div>}
    {quote && later.size > 0 && <details className="cart-rewards-later">
      <summary>הטבות בהמשך</summary>
      <ul>
        {[...later].map(([threshold, labels]) => <li key={threshold}>
          <span>{labels.join(" + ")}</span><bdi>{fmt(threshold)}</bdi>
        </li>)}
      </ul>
    </details>}
  </section>;
}
