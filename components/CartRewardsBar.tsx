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
  const quote = cartQuote.quote;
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
  const allReached = !!quote && !next;
  const progressText = next
    ? `חסרים ${fmt(next.remaining)} להטבות: ${targets.map(item => item.label).join(", ")}`
    : "כל ההטבות זמינות";

  return <section className="cart-rewards" aria-label="הטבות בסל">
    <div className="cart-rewards-heading">
      <h3>הטבות בסל</h3>
      <span className="cart-rewards-message" data-complete={allReached || undefined} aria-live="polite">
        {!quote ? (cartQuote.error ? "הזכאות טרם אומתה" : "בודקים זכאות…")
          : allReached ? <><IconCheck size={13} aria-hidden="true" /> כל ההטבות זמינות</>
          : next && <>חסרים <bdi>{fmt(next.remaining)}</bdi> ליעד של <bdi>{fmt(goal)}</bdi></>}
      </span>
    </div>
    <div className="cart-rewards-meter" role={quote ? "progressbar" : undefined} aria-hidden={!quote || undefined}
      aria-label={quote ? "התקדמות למדרגת ההטבה הבאה" : undefined} aria-valuemin={quote ? start : undefined}
      aria-valuemax={quote ? goal : undefined} aria-valuenow={quote ? amount : undefined}
      aria-valuetext={quote ? progressText : undefined}>
      <span className="cart-rewards-rail">
        <span className="cart-rewards-fill" style={{ width: `${percent}%` }} />
      </span>
      <span className="cart-rewards-goal" data-reached={allReached || undefined}>
        {next ? [...new Set(targets.map(item => item.kind))].map(kind => <RewardIcon key={kind} kind={kind} />) : <IconCheck size={16} />}
      </span>
    </div>
    <ul className="cart-rewards-list" role="list" aria-live="polite">
      {[...targets, ...earned].map(item => {
        const reached = !!quote && item.reached;
        const claimed = item.kind === "gift" && cart.some(line => line.gift === item.giftId);
        const status = reached ? (item.kind === "gift" ? (claimed ? "המתנה בסל" : "לבחירה בסל") : "זמינה")
          : !quote ? <>מ־<bdi>{fmt(item.threshold)}</bdi></>
          : "ההטבה הבאה";
        return <li key={item.key} data-kind={item.kind} data-reached={reached || undefined}>
          <span className="cart-reward-icon" aria-hidden="true">{reached ? <IconCheck size={14} /> : <RewardIcon kind={item.kind} />}</span>
          <span><strong>{item.label}</strong>{status && <small> · {status}</small>}</span>
        </li>;
      })}
    </ul>
  </section>;
}
