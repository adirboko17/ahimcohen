"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { explainSupplierIssue } from "@/lib/suppliers/issue-reasons";
import type { SupplierChangePreview } from "@/lib/suppliers/publication";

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

type ChangeReply =
  | { linked: SupplierChangePreview }
  | { catalog: { total: number; available: number } }
  | { blocked: { title: string; detail: string; technical: string } };

function ChangeGroup({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return <div className="supplier-change-group">
    <strong>{title} <span>({items.length})</span></strong>
    <ul>{items.map((item, index) => <li key={index}><bdi>{item}</bdi></li>)}</ul>
  </div>;
}

function SupplierIssueChanges({ domain, id }: { domain: string; id: string }) {
  const [reply, setReply] = useState<ChangeReply | { failed: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setReply(null);
    const form = new FormData();
    form.set("action", "issue-preview");
    form.set("domain", domain);
    form.set("id", id);
    fetch("/admin/suppliers", { method: "POST", body: form })
      .then(async response => {
        const body = await response.json();
        if (active) setReply(response.ok ? body : { failed: body.message });
      })
      .catch(() => active && setReply({ failed: "החיבור נקטע." }));
    return () => { active = false; };
  }, [domain, id, attempt]);
  const retry = <button type="button" className="btn btn-line" onClick={() => setAttempt(n => n + 1)}>בדוק שוב</button>;
  let body;
  if (!reply) body = <p role="status">משווה עכשיו מול הספק…</p>;
  else if ("failed" in reply) body = <p role="status">ההשוואה מול הספק נכשלה: {reply.failed} {retry}</p>;
  else if ("blocked" in reply) body = <>
    <p className="supplier-change-blocked"><b>הבדיקה עדיין לא תעבור:</b> {reply.blocked.title}.</p>
    <p>{reply.blocked.detail}</p>
    <p>אם אינכם צריכים את המוצר, לחצו „הסר מהרשימה”. אחרת אפשר לנסות שוב אחרי שהספק יתקן את המוצר אצלו.</p>
    <details className="supplier-issue-technical"><summary>ההודעה המקורית מהמערכת</summary><bdi dir="auto">{reply.blocked.technical}</bdi></details>
  </>;
  else if ("catalog" in reply) body = reply.catalog.total
    ? <p>המוצר יתווסף לקטלוג הספק באדמין עם {reply.catalog.total} מידות וצבעים ({reply.catalog.available} זמינות כרגע).
        הוא לא יפורסם באתר עד שתבחרו לפרסם אותו.</p>
    : <p>הספק לא מוכר את המוצר כרגע, ולכן אין מה להוסיף לקטלוג. אם אינכם צריכים אותו, לחצו „הסר מהרשימה”.</p>;
  else {
    const change = reply.linked;
    const structural = change.manual ? [] : [...change.added, ...change.renamed.map(r => r.from)];
    const none = !change.gone && !change.removed.length && !change.soldOut.length && !change.restocked.length && !structural.length;
    body = <>
      {change.gone && <p>הספק הוריד את המוצר או שכל המידות אזלו. כל {change.total} המידות יסומנו „אזל”.
        המוצר יישאר באתר ויחזור למכירה כשהספק יחזיר אותו.</p>}
      {none && <p>אין שינוי במידות, בצבעים או במלאי. הלחיצה רק תחזיר את המוצר לעדכון אוטומטי של מלאי ומחיר.</p>}
      {!change.gone && <>
        <ChangeGroup title="הספק הוריד אותן · יסומנו „אזל”" items={change.removed} />
        <ChangeGroup title="אזלו אצל הספק · יסומנו „אזל”" items={change.soldOut} />
        <ChangeGroup title="חזרו למלאי אצל הספק · יחזרו למכירה" items={change.restocked} />
        {!change.manual && <ChangeGroup title="חדשות אצל הספק · יתווספו למוצר" items={change.added} />}
        {!change.manual && <ChangeGroup title="השם השתנה אצל הספק · יעודכן" items={change.renamed.map(r => `${r.from} ← ${r.to}`)} />}
        <ChangeGroup title="הספק הוריד אותן, והן כבר מסומנות „אזל” אצלכם · אין שינוי" items={change.retired} />
      </>}
      {change.manual && <p>המידות והצבעים של המוצר מנוהלים אצלכם ידנית, ולכן יתעדכן רק המלאי של המידות שמקושרות לספק.</p>}
      {!change.live && !none && <p>המוצר לא מוצג באתר כרגע. הנתונים מהספק יישמרו, והמידות יתעדכנו בפועל כשתפרסמו אותו.</p>}
    </>;
  }
  return <div className="supplier-change-preview">
    <h4>מה ישתנה כשתלחצו „סרוק שוב ואשר”</h4>
    {body}
  </div>;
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
    {!resolved && <SupplierIssueChanges domain={domain} id={id} />}
    <details className="supplier-issue-why">
      <summary>למה המוצר נכנס לרשימה?</summary>
      <SupplierIssueReason message={issue.message} compact />
    </details>
    <p className="supplier-issue-steps">אם השינויים נראים לכם נכונים, לחצו „סרוק שוב ואשר” והם יוחלו מיד. אם אינכם צריכים את המוצר, לחצו „הסר מהרשימה”.</p>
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
