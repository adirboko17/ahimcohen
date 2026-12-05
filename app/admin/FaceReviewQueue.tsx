"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { FaceStatus } from "@/lib/admin/face-reviews";
import { imageSources } from "@/lib/image-sources";
import styles from "./FaceReviewQueue.module.css";

export type ReviewPhoto = {
  productId: string; name: string; sku?: string; source: string; draftId?: string; knownFace: boolean; status?: FaceStatus; issue?: string;
};
const labels = { pending: "ממתינות לאישור", manual: "דורשות טיפול", candidate: "מועמדות לעריכה", approved: "פורסמו", rejected: "נדחו" };
type Filter = keyof typeof labels;

export function FaceReviewQueue({ selected, categories, photos }: {
  selected: string; categories: { key: string; label: string }[]; photos: ReviewPhoto[];
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>(photos.some(p => p.status === "pending" && !p.issue) ? "pending"
    : photos.some(p => p.issue && (!p.status || p.status === "pending")) ? "manual" : "candidate");
  const [decisions, setDecisions] = useState<Record<string, FaceStatus>>({});
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [limit, setLimit] = useState(12);
  const [detected, setDetected] = useState<Record<string, boolean>>({});
  const [progress, setProgress] = useState<{ checked: number; total: number; errors: number } | null>(null);
  const [scanning, setScanning] = useState(false);
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);
  const status = (p: ReviewPhoto): Filter | undefined => {
    const decision = p.draftId ? decisions[p.draftId] ?? p.status : undefined;
    if (p.issue && (!decision || decision === "pending")) return "manual";
    return decision ?? ((p.knownFace || detected[p.source]) ? "candidate" : undefined);
  };
  const groups: Record<Filter, ReviewPhoto[]> = { pending: [], manual: [], candidate: [], approved: [], rejected: [] };
  for (const p of photos) {
    const group = status(p);
    if (group) groups[group].push(p);
  }
  const unknown = [...new Set(photos.filter(p => !p.issue && !p.draftId && !p.knownFace && detected[p.source] === undefined).map(p => p.source))];

  async function decide(photo: ReviewPhoto, decision: "approved" | "rejected") {
    if (!photo.draftId || busy) return;
    setBusy(photo.draftId);
    setMessage("");
    try {
      const expected = status(photo) ?? "pending";
      const response = await fetch("/admin/face-reviews", { method: "POST", body: new URLSearchParams({
        id: photo.draftId, decision, expected,
      }) });
      const result = await response.json();
      if (!response.ok) throw Error(result.message ?? "ההחלטה לא נשמרה.");
      setDecisions(old => ({ ...old, [photo.draftId!]: decision }));
      setMessage(decision === "approved" ? "העריכה אושרה לפרסום באתר." : "המקור יוצג באתר.");
      router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "שמירת ההחלטה נכשלה."); }
    finally { setBusy(""); }
  }

  function scan() {
    if (worker.current || !unknown.length) return;
    setFilter("candidate");
    setMessage("");
    setScanning(true);
    setProgress({ checked: 0, total: unknown.length, errors: 0 });
    const task = new Worker("/face-review-detector/scan.js");
    worker.current = task;
    const finish = () => { task.terminate(); worker.current = null; setScanning(false); };
    task.onerror = () => { setMessage("הסריקה הופסקה. ניתן לנסות שוב."); finish(); };
    task.onmessage = ({ data }) => {
      if (data.done) { finish(); return; }
      if (!data.failed) setDetected(old => ({ ...old, [data.source]: data.face }));
      setProgress(old => old && ({ ...old, checked: old.checked + 1, errors: old.errors + Number(!!data.failed) }));
    };
    task.postMessage(unknown);
  }

  return <div className={styles.panel}>
    <div className={styles.controls}>
      <label className="field">קטגוריית מוצרים
        <select value={selected} onChange={event => router.push("/admin?" + new URLSearchParams({ tab: "face-reviews", cat: event.target.value }))}>
          {categories.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
      </label>
      {unknown.length > 0 && <button className="btn btn-line" disabled={scanning} onClick={scan}>סריקת תמונות לפנים ({unknown.length})</button>}
    </div>
    {progress && <p role="status">נבדקו {progress.checked} מתוך {progress.total} תמונות{progress.errors > 0 && " · שגיאות טעינה: " + progress.errors}</p>}
    <div className={styles.filters} aria-label="סינון תמונות">
      {(Object.keys(labels) as Filter[]).map(key => <button key={key} aria-pressed={key === filter} onClick={() => { setFilter(key); setLimit(12); }}>
        {labels[key]} ({groups[key].length})
      </button>)}
    </div>
    <p role="status" className={styles.message}>{message}</p>
    {!groups[filter].length && <p className="admin-panel admin-empty">אין תמונות בתצוגה זו.</p>}
    <div className={styles.cards}>{groups[filter].slice(0, limit).map(photo => {
      const draft = filter !== "manual" && photo.draftId && "/admin/face-reviews/image/" + photo.draftId;
      return <article key={photo.productId + photo.source} className={"admin-panel " + styles.card}>
        <header><strong>{photo.name}</strong> <small>מק״ט <bdi>{photo.sku ?? "—"}</bdi></small></header>
        <div className={styles.photos}>
          <figure><figcaption>מקור</figcaption><a href={photo.source} target="_blank" rel="noreferrer">
            <img {...imageSources(photo.source, 480)} sizes="240px" loading="lazy" alt={"צילום המקור של " + photo.name} /></a></figure>
          {draft && <figure><figcaption>לאחר החלפת פנים</figcaption><a href={draft} target="_blank" rel="noreferrer">
            <img {...imageSources(draft, 640)} sizes="240px" loading="lazy" alt={"עריכת הפנים של " + photo.name} /></a></figure>}
        </div>
        {draft ? <div className={styles.actions}>
          {filter !== "approved" && !photo.issue && <button className="btn admin-primary" disabled={!!busy} onClick={() => decide(photo, "approved")}>אישור ופרסום באתר</button>}
          {filter !== "rejected" && <button className="btn btn-line" disabled={!!busy} onClick={() => decide(photo, "rejected")}>
            {filter === "approved" ? "החזרה לתמונת המקור" : "דחייה"}</button>}
        </div> : <small>{photo.issue ?? (photo.knownFace ? "פנים מלאות · ממתינה להכנת עריכה" : "זוהו פנים בסריקה · לבדיקה לפני עריכה")}</small>}
      </article>;
    })}</div>
    {groups[filter].length > limit && <button className="btn btn-line" onClick={() => setLimit(n => n + 12)}>הצגת תמונות נוספות</button>}
  </div>;
}
