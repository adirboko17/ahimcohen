"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { explainSupplierIssue } from "@/lib/suppliers/issue-reasons";

export type SupplierIssueState = "live" | "hidden" | "catalog" | "missing";

const states: Record<SupplierIssueState, { label: string; note: string }> = {
  live: { label: "מוצג באתר", note: "המוצר ממשיך להימכר באתר, אבל המלאי והמחיר שלו לא מתעדכנים מהספק עד שתטפלו בו." },
  hidden: { label: "ב־Shopify · לא מוצג באתר", note: "המוצר יובא ל־Shopify, אבל הוא לא מפורסם באתר." },
  catalog: { label: "לא באתר · עדיין לא יובא", note: "המוצר נמצא רק בקטלוג הספק באדמין ועדיין לא יובא לחנות." },
  missing: { label: "לא באתר · לא נכנס לקטלוג", note: "בגלל הבעיה המוצר לא נכנס לקטלוג הספק. אפשר לבדוק אותו בדף הספק." },
};

export function SupplierIssueStatus({ state }: { state?: SupplierIssueState }) {
  if (!state) return <span className="supplier-issue-state" data-state="loading">בודק אם המוצר באתר…</span>;
  return <span className="supplier-issue-state" data-state={state} title={states[state].note}>{states[state].label}</span>;
}

export function supplierIssueStateNote(state?: SupplierIssueState) {
  return state ? states[state].note : "";
}

export function SupplierIssueReason({ message, compact }: { message: string; compact?: boolean }) {
  const reason = explainSupplierIssue(message);
  return <div className="supplier-issue-reason" data-kind={reason.kind}>
    <strong>{reason.title}</strong>
    {reason.kind !== "other" && <p>{reason.detail}</p>}
    {reason.kind === "other" && <p><bdi>{reason.detail}</bdi></p>}
    {!compact && <p className="supplier-issue-next"><b>מה לעשות:</b> {reason.next}</p>}
    {reason.kind !== "other" && <details className="supplier-issue-technical">
      <summary>ההודעה המקורית מהמערכת</summary>
      <bdi dir="auto">{reason.technical}</bdi>
    </details>}
  </div>;
}

function confirmRemoval(state?: SupplierIssueState) {
  const effect = state === "live" ? "\nהמוצר לא יורד מהאתר וממשיך להימכר."
    : state === "hidden" ? "\nהמוצר לא יימחק מ־Shopify." : "\nהמוצר לא ייובא לחנות.";
  return window.confirm("להסיר את המוצר מרשימת הבדיקה?\nהמוצר יוסר מקטלוג הספק באדמין ולא יופיע שוב ברשימה הזו." + effect);
}

export function useSupplierIssueDecision(domain: string, id: string, run: string, onDone?: (message: string) => void) {
  const router = useRouter();
  const [busy, setBusy] = useState<"" | "add" | "remove">("");
  const [notice, setNotice] = useState<{ message: string; ok: boolean } | null>(null);
  async function decide(choice: "add" | "remove", state?: SupplierIssueState) {
    if (busy || choice === "remove" && !confirmRemoval(state)) return;
    setBusy(choice);
    setNotice(null);
    const form = new FormData();
    form.set("action", "issue-" + choice);
    form.set("domain", domain);
    form.set("id", id);
    form.set("run", run);
    try {
      const response = await fetch("/admin/suppliers", { method: "POST", body: form });
      const reply = await response.json();
      setNotice({ message: reply.message, ok: response.ok });
      if (response.ok) {
        if (onDone) onDone(reply.message);
        else router.refresh();
      }
    } catch {
      setNotice({ message: "החיבור נקטע. רעננו ובדקו שוב.", ok: false });
    } finally {
      setBusy("");
    }
  }
  return {
    busy,
    decide,
    feedback: notice && <p role="status" className="admin-feedback" data-ok={notice.ok}>{notice.message}</p>,
  };
}

export function SupplierIssueDecision({ id, domain, issue, linked, live, reviewHref, onUpdated }: {
  id: string; domain: string; issue: { message: string; run: string; locked: boolean };
  linked: boolean; live: boolean; reviewHref?: string; onUpdated?: () => void;
}) {
  const router = useRouter();
  const state: SupplierIssueState = live ? "live" : linked ? "hidden" : "catalog";
  const [resolved, setResolved] = useState(false);
  const decision = useSupplierIssueDecision(domain, id, issue.run, () => {
    setResolved(true);
    onUpdated?.();
    if (reviewHref) window.setTimeout(() => router.push(reviewHref), 1800);
    else router.refresh();
  });
  return <section className="supplier-issue-panel" aria-labelledby="supplier-issue-panel-title">
    <header>
      <h3 id="supplier-issue-panel-title">המוצר הזה ממתין לבדיקה שלכם</h3>
      <SupplierIssueStatus state={state} />
    </header>
    <p>{supplierIssueStateNote(state)}</p>
    <SupplierIssueReason message={issue.message} />
    <p className="supplier-issue-steps">בדקו את פרטי המוצר בעמוד הזה מול „מוצר המקור” אצל הספק, ואז בחרו:</p>
    {issue.locked && <p role="status">סריקת ספק פעילה כרגע. ההחלטה תהיה זמינה בסיום הסריקה.</p>}
    {!resolved && <div className="supplier-issue-actions">
      <button type="button" className="btn admin-primary" disabled={issue.locked || !!decision.busy} onClick={() => decision.decide("add", state)}>
        {decision.busy === "add" ? "סורק…" : "סרוק שוב ואשר"}
      </button>
      <button type="button" className="btn btn-line supplier-remove" disabled={issue.locked || !!decision.busy}
        onClick={() => decision.decide("remove", state)}>
        {decision.busy === "remove" ? "מסיר…" : "הסר מהרשימה"}
      </button>
    </div>}
    {decision.feedback}
    {resolved && reviewHref && <small role="status">חוזרים לרשימת הבדיקה…</small>}
  </section>;
}
