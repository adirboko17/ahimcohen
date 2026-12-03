"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconCheck, IconFilter, IconFwd, IconPencil, IconTrash } from "./icons";
import { AdminBackLink } from "./AdminBackLink";
import { useSupplierFeed } from "./useSupplierFeed";
import { SupplierLocatedCatalog } from "./SupplierLocatedCatalog";
import { SupplierPublicationStatus, useSupplierPublicationProgress } from "./SupplierPublicationStatus";
import { SupplierIssueReason, SupplierIssueStatus, useSupplierIssueDecision, type SupplierIssueState } from "./SupplierIssueReview";
import { explainSupplierIssue, supplierIssueLabels, type SupplierIssueKind } from "@/lib/suppliers/issue-reasons";
import { sourceMappingSuggestion, supplierCategoryLabel, technicalSupplierCategory } from "@/lib/suppliers/category-matching";
import {
  categoryPath,
  descendants,
  formatMonitorCountdown,
  indexCollectionProgress,
  indexCollectionTotal,
  monitorStageProgress,
  pullProgress,
  supplierUrl,
  type Site,
  type CatalogBatch,
  type CatalogItem,
  type LocatedCatalogBatch,
  type PullSample,
} from "@/lib/suppliers/catalog-model";

type Collection = { id: string; title: string; paths: { parent: string; sub: string }[] };
function useAction(domain?: string) {
  const router = useRouter(),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<{ message: string; ok: boolean } | null>(null);
  async function run(action: string, data = new FormData(), next?: (reply: { domain?: string; publicationIds?: string[] }) => void) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      data.set("action", action);
      if (domain) data.set("domain", domain);
      const res = await fetch("/admin/suppliers", { method: "POST", body: data }),
        reply = await res.json();
      if (!res.ok) throw new Error(reply.message);
      setNotice({ message: reply.message, ok: true });
      if (next) next(reply);
      router.refresh();
    } catch (e) {
      setNotice({ message: e instanceof Error ? e.message : "החיבור נקטע.", ok: false });
    } finally {
      setBusy(false);
    }
  }
  return {
    router,
    busy,
    run,
    feedback: notice ? (
      <p role="status" className="admin-feedback" data-ok={notice.ok}>
        {notice.message}
      </p>
    ) : null,
  };
}
export function RemoveSupplier({ domain, pulling }: { domain: string; pulling: boolean }) {
  const action = useAction(domain);
  return (
    <div className="supplier-remove-action">
      <button type="button" className="btn supplier-remove" disabled={action.busy} title={"הסר את " + domain + " מהרשימה"}
        aria-label={"הסר את " + domain + " מהרשימה"}
        onClick={() => {
          const note = pulling ? "\nמשיכת הקטלוג הפעילה תיעצר." : "";
          if (window.confirm("להסיר את " + domain + " מרשימת האתרים?" + note +
            "\nניתן להוסיף את האתר שוב. מוצרים שכבר יובאו לשופיפיי ותור הייבוא לטיוטות יישמרו."))
            void action.run("remove");
        }}>
        {action.busy ? "מסיר…" : <IconTrash/>}
      </button>
      {action.feedback}
    </div>
  );
}
type PullStatus = Pick<Site, "run_kind" | "phase" | "state" | "pull_checked" | "pull_total" | "pull_started_at" | "pull_sampled_at" | "attempts" | "cursor_page" | "page_count" | "pull_all" | "index_group" | "platform"> &
  (Pick<Site, "categories" | "selection" | "issues"> | { indexCollections: number; retryCount: number });

function estimatedTime(seconds: number | null, step: string) {
  if (seconds === null) return "";
  if (seconds < 60) return `פחות מדקה עד סוף ${step}`;
  const minutes = Math.ceil(seconds / 60);
  return `כ־${minutes} דקות עד סוף ${step}`;
}

function usePullTiming(site: PullStatus) {
  const [observedAt, setObservedAt] = useState(0);
  const [baseline, setBaseline] = useState<(PullSample & { run: string | null }) | null>(null);
  const { phase, index_group: group, state, pull_started_at: run, pull_sampled_at: sample, pull_checked: checked } = site;
  useEffect(() => {
    if (phase === "index" && !sample) setObservedAt(Date.now());
  }, [phase, group, state, run, sample]);
  useEffect(() => {
    if (phase !== "catalog" || !sample) return;
    const sampledAt = Date.parse(sample);
    if (Number.isFinite(sampledAt)) setBaseline(previous => previous?.run === run && previous.checked <= checked
      ? previous : { run, checked, sampledAt });
  }, [phase, run, sample, checked]);

  const catalog = pullProgress(site, site.platform === "shopify" ? baseline?.run === run ? baseline : null : undefined);
  const total = "indexCollections" in site ? site.indexCollections : indexCollectionTotal(site);
  const index = phase === "index" ? indexStatus(site, total, observedAt) : null;
  return { catalog, index };
}

function indexStatus(site: PullStatus, total: number, observedAt: number) {
  const title = site.pull_all ? "מאתר מוצרים בקטלוג הספק" : "מאתר מוצרים באוספים שנבחרו";
  const collections = indexCollectionProgress(site, total, observedAt);
  const count = collections ? `נבדקו ${collections.checked} מתוך ${collections.total} אוספים` : "";
  const found = site.pull_total !== null ? `אותרו ${site.pull_total} מוצרים` : "";
  const time = collections ? estimatedTime(collections.secondsLeft, "האיתור") || "מחשב זמן משוער לאיתור" :
    "זמן השמירה יוערך לאחר ספירת המוצרים";
  return { title, count, found, time, percent: collections ? Math.round(100 * collections.checked / collections.total) : undefined };
}

const monitorDate = new Intl.DateTimeFormat("he-IL", {
  timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit",
});

function MonitorCountdown({ next }: { next: string }) {
  const [seconds, setSeconds] = useState<number | null>(null);
  useEffect(() => {
    const due = Date.parse(next);
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((due - Date.now()) / 1000));
      setSeconds(remaining);
      if (remaining === 0) clearInterval(timer);
    };
    const timer = setInterval(tick, 1000);
    tick();
    return () => clearInterval(timer);
  }, [next]);

  return <div className="supplier-monitor-countdown">
    <div>
      <span>{seconds === 0 ? "ממתין לתחילת הבדיקה" : "הבדיקה הבאה בעוד"}</span>
      <bdi dir="ltr" role="timer" aria-label="הזמן עד הבדיקה הבאה" className="supplier-monitor-clock">
        {seconds === null ? "––:––:––" : formatMonitorCountdown(seconds)}
      </bdi>
    </div>
    <time dateTime={next}>{monitorDate.format(new Date(next))}</time>
  </div>;
}

function MonitorProgress({ progress }: { progress: PullStatus }) {
  const [baseline, setBaseline] = useState<PullSample | null>(null);
  const collections = "indexCollections" in progress ? progress.indexCollections : indexCollectionTotal(progress);
  const { checked, total, percent, secondsLeft, sampledAt } = monitorStageProgress(progress, collections, baseline);
  useEffect(() => {
    if (progress.phase !== "linked" && Number.isFinite(sampledAt) && (!baseline || checked < baseline.checked))
      setBaseline({ checked, sampledAt });
  }, [progress.phase, baseline, checked, sampledAt]);
  const indexing = progress.phase === "index";
  const checkingStock = progress.phase === "linked";
  const stage = checkingStock ? "בדיקת מלאי, מידות וצבעים" : "איתור מוצרים חדשים";
  const fmt = (n: number) => n.toLocaleString("he-IL");
  const unit = indexing ? "אוספים" : "מוצרים";
  const count = total !== null ? `נבדקו ${fmt(checked)} מתוך ${fmt(total)} ${unit}` :
    indexing ? `אותרו ${fmt(progress.pull_total ?? 0)} מוצרים` :
      progress.phase === "linked" ? "ספירת המוצרים אינה זמינה כרגע" : `נבדקו ${fmt(checked)} מוצרים`;
  const time = progress.attempts > 0 && progress.state === "queued" ? "ממתין לניסיון חוזר" :
    total !== null && checked >= total ? "השלב הסתיים" :
    total === null ? "הזמן יוערך כשמספר המוצרים יהיה ידוע" :
    estimatedTime(secondsLeft, "השלב") || "אומדן הזמן יופיע אחרי מדידת הקצב";
  return <div className="supplier-monitor-progress">
    {!checkingStock && <span>בדיקת המלאי במוצרים המקושרים הסתיימה</span>}
    <strong>{stage}</strong>
    {percent !== null && <bdi className="supplier-monitor-percent">{percent}%</bdi>}
    {percent !== null && <progress aria-label={stage} max={total!} value={checked} aria-valuetext={count} />}
    <span>{count}</span>
    <small>{time}</small>
  </div>;
}

export function MonitorSettings({ domain, ready, last, next, busy, progress }: {
  domain: string; ready: boolean; last: string | null; next: string | null;
  busy: boolean; progress?: PullStatus;
}) {
  const action = useAction(domain);
  const scheduled = ready && !!next;
  return <section className="supplier-site-monitor" aria-label="בדיקות ספק">
    <header className="supplier-monitor-heading">
      <span className="supplier-monitor-icon" aria-hidden="true" />
      <h4>בדיקות ספק</h4>
      <span role="status" className="supplier-monitor-state" data-state={progress ? "checking" : scheduled ? "active" : "off"}>
        {progress ? progress.state === "queued" && !progress.attempts ? "סריקה בתור" : "בבדיקה" :
          scheduled ? "מעקב אוטומטי · פעם ביום" : ready ? "ממתין לתזמון יומי" : "ממתין למשיכת קטלוג"}
      </span>
    </header>
    {progress ? <PullProgress site={progress} /> :
      ready && next ? <MonitorCountdown key={next} next={next} /> :
        <small className="supplier-monitor-last">{ready ? "טרם נקבע מועד לבדיקה הבאה." :
          "המעקב היומי יתחיל לאחר משיכת הקטלוג הראשונה."}</small>}
    {last && <small className="supplier-monitor-last">בדיקה אחרונה · <time dateTime={last}>{monitorDate.format(new Date(last))}</time></small>}
    <div className="supplier-monitor-actions">
      <button type="button" className="btn admin-primary" disabled={!ready || busy || action.busy}
        onClick={() => void action.run("monitor-now")}>סרוק ידנית</button>
    </div>
    {action.feedback}
  </section>;
}
export function IgnoreSuggestion({domain,id}:{domain:string;id:string}) {
  const action=useAction(domain);
  return <div><button className="btn btn-line" disabled={action.busy} onClick={()=>{
    const f=new FormData(); f.set("id",id); void action.run("ignore",f);
  }}>התעלם</button>{action.feedback}</div>;
}

export function RefreshWhileBusy({ active, interval = 4000, nextAt }: { active: boolean; interval?: number; nextAt?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const refreshWhenVisible = () => { if (!document.hidden) router.refresh(); };
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      const untilDue = nextAt === undefined ? Infinity : nextAt - Date.now();
      const delay = untilDue > 0 ? Math.min(interval, untilDue) :
        untilDue >= -120_000 ? Math.min(interval, 4000) : interval;
      timer = setTimeout(() => {
        refreshWhenVisible();
        schedule();
      }, delay);
    }
    document.addEventListener("visibilitychange", refreshWhenVisible);
    schedule();
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [active, interval, nextAt, router]);
  return null;
}

export function PullProgress({ site }: { site: PullStatus }) {
  const retryCount = "retryCount" in site ? site.retryCount : site.issues.filter(issue => issue.retry === "queued").length;
  if (retryCount) return <div className="supplier-pull-progress" role="status">
    <strong>סריקה חוזרת בעקבות תקלות זמניות</strong>
    <span>{retryCount === 1 ? "נשאר מוצר אחד לבדיקה חוזרת" : `נשארו ${retryCount.toLocaleString("he-IL")} מוצרים לבדיקה חוזרת`}</span>
  </div>;
  if (site.run_kind === "monitor") return <MonitorProgress key={site.pull_started_at + site.phase} progress={site} />;
  return <CatalogPullProgress site={site} />;
}
function CatalogPullProgress({ site }: { site: PullStatus }) {
  const { catalog, index } = usePullTiming(site);
  if (site.phase === "linked" || site.phase === "index") {
    const retry = site.attempts > 0 && site.state === "queued";
    return <div className="supplier-pull-progress">
      <strong>{index?.title ?? "בודק זמינות למוצרים המקושרים לשופיפיי"}</strong>
      <progress aria-label="התקדמות הסריקה" value={index?.percent} max={100} />
      {(retry || index) && <small role="status">
        {[index?.count, index?.found, retry ? "ממתין לניסיון חוזר" : index?.time].filter(Boolean).join(" · ")}
      </small>}
    </div>;
  }
  const { percent, secondsLeft } = catalog;
  const count = site.pull_total !== null
    ? `נבדקו ${site.pull_checked} מתוך ${site.pull_total} מוצרים`
    : `נבדקו ${site.pull_checked} מוצרים` + (site.page_count ? ` · עמוד ${site.cursor_page} מתוך ${site.page_count}` : "");
  const time = estimatedTime(secondsLeft, "המשיכה");
  const detail = site.attempts > 0 && site.state === "queued" ? "ממתין לניסיון חוזר"
    : time || (site.pull_checked === 0 && site.state === "queued" ? "ממתין לתחילת המשיכה"
      : site.pull_total === null && site.pull_checked > 0 ? "מספר המוצרים הכולל עדיין לא ידוע"
      : "מחשב זמן משוער לסיום…");
  return (
    <div className="supplier-pull-progress">
      <strong>משיכת מוצרים{percent !== null && ` · ${site.pull_total === null ? "כ־" : ""}${percent}%`}</strong>
      <progress aria-label="התקדמות משיכת המוצרים" value={percent ?? undefined} max={100} />
      <small role="status">{count} · {detail}</small>
    </div>
  );
}
export function AddSupplier() {
  const action = useAction();
  return (
    <form
      className="admin-panel supplier-box"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run("discover", new FormData(e.currentTarget), (r) =>
          action.router.push(supplierUrl(r.domain, "setup")),
        );
      }}
    >
      <h2>הוסף אתר חדש</h2>
      <label>
        דומיין הספק
        <input name="domain" dir="ltr" autoComplete="off" placeholder="redback.co.il" required />
      </label>
      <small>אפשר לסרוק חנויות Shopify ו־WooCommerce עם קטלוג ציבורי.</small>
      <button className="btn admin-primary" disabled={action.busy}>
        {action.busy ? "מאתר קטגוריות…" : "סרוק"}
      </button>
      {action.busy && <progress className="supplier-discovery" aria-label="מאתר קטגוריות באתר הספק" />}
      {action.feedback}
    </form>
  );
}
export function CategorySetup({ site, collections, initialSearch = "" }: { site: Site; collections: Collection[]; initialSearch?: string }) {
  const action = useAction(site.domain);
  const pulling = site.state === "queued" || site.state === "running";
  const [all, setAll] = useState(site.pull_all),
    [picked, setPicked] = useState(() => site.selection.filter(id => site.categories.some(category => category.id === id)));
  const [search, setSearch] = useState(initialSearch);
  const [mapping, setMapping] = useState<Record<string, string[]>>(() => {
    const available = new Set(collections.map(collection => collection.id));
    return Object.fromEntries(site.categories.map(category => [category.id,
      site.mappings[category.id]?.filter(id => available.has(id)) ?? sourceMappingSuggestion(supplierCategoryLabel(category.name, category.handle), collections),
    ]));
  });
  const included = new Set(descendants(picked, site.categories));
  function toggle(id: string, enabled: boolean) {
    const next = new Set(included),
      children = descendants([id], site.categories);
    for (const child of children)
      if (enabled) next.add(child);
      else next.delete(child);
    // A deselected descendant must not be selected again through a checked parent.
    if (!enabled) for (const parent of categoryPath(id, site.categories)) next.delete(parent.id);
    setPicked([...next]);
  }
  const sorted = [...site.categories].sort((a, b) =>
    categoryPath(a.id, site.categories)
      .map((c) => c.name)
      .join("/")
      .localeCompare(
        categoryPath(b.id, site.categories)
          .map((c) => c.name)
          .join("/"),
        "he",
      ),
  );
  return (
    <section className="admin-panel supplier-box">
      <RefreshWhileBusy active={pulling} />
      {pulling && <PullProgress site={site} />}
      <div className="supplier-toolbar">
        <h2>בחירת קטגוריות</h2>
        <button className="btn btn-line" disabled={action.busy} onClick={() => action.run("discover")}>
          {action.busy ? "סורק…" : "סריקה מחדש"}
        </button>
      </div>
      <label className="supplier-check">
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
        משוך את כל הקטלוג
      </label>
      <p>בחירה בקטגוריה כוללת את תתי־הקטגוריות שלה. אפשר לשנות את אוספי היעד המוצעים לפני המשיכה.</p>
      <label>
        חיפוש קטגוריה
        <input
          type="search"
          placeholder="שם קטגוריה או תת־קטגוריה"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div className="supplier-category-list">
        {sorted
          .filter(category => !technicalSupplierCategory(category.name, category.handle) || picked.includes(category.id))
          .filter((c) =>
            categoryPath(c.id, site.categories).some((p) =>
              p.name.toLowerCase().includes(search.trim().toLowerCase()),
            ),
          )
          .map((c) => {
            const path = categoryPath(c.id, site.categories);
            return (
              <div key={c.id} className="supplier-category-row">
                <label
                  className="supplier-check"
                  style={{ paddingInlineStart: Math.min(4, path.length - 1) * 18 }}
                >
                  <input
                    type="checkbox"
                    disabled={all}
                    checked={all || included.has(c.id)}
                    onChange={(e) => toggle(c.id, e.target.checked)}
                  />
                  <span>
                    {path.length > 1 ? "↳ " : ""}
                    {c.name} {c.count >= 0 && <small>({c.count})</small>}
                  </span>
                </label>
                <select
                  aria-label={"אוסף יעד עבור " + c.name}
                  value={mapping[c.id]?.[0] || ""}
                  onChange={(e) => setMapping({ ...mapping, [c.id]: e.target.value ? [e.target.value] : [] })}
                >
                  <option value="">לפי קטגוריית האב או בחירה לפני הייבוא</option>
                  {collections.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.paths.length === 1 ? [t.paths[0].parent, t.paths[0].sub].filter(Boolean).join(" / ") : t.title}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
      </div>
      <div className="supplier-toolbar">
        <button
          className="btn btn-line"
          disabled={action.busy || !site.discovered_at}
          onClick={() => {
            const f = new FormData();
            f.set("mappings", JSON.stringify(mapping));
            void action.run("map", f);
          }}
        >
          שמור התאמות
        </button>
        <button
          className="btn admin-primary"
          disabled={
            action.busy ||
            (!all && !picked.length) ||
            !site.discovered_at ||
            ["queued", "running"].includes(site.state)
          }
          onClick={() => {
            const f = new FormData();
            f.set("all", String(all));
            picked.forEach((id) => f.append("category", id));
            f.set("mappings", JSON.stringify(mapping));
            void action.run("pull", f, () => action.router.push(supplierUrl(site.domain, "catalog")));
          }}
        >
          {all ? "משוך את כל המוצרים" : "משוך מוצרים מהקטגוריות שנבחרו"}
        </button>
      </div>
      {action.feedback}
    </section>
  );
}
type IssueDetail = { state: SupplierIssueState; siteUrl?: string };
function ReviewIssue({site,issue,image,loading,detail,disabled,onResolved}:{
  site:Site; issue:Site["issues"][number]; image?:string; loading:boolean; detail?:IssueDetail; disabled:boolean;
  onResolved:(id:string,message:string)=>void;
}) {
  const decision=useSupplierIssueDecision(site.domain,issue.id,site.pull_started_at || "",message=>onResolved(issue.id,message));
  const [failedImage,setFailedImage]=useState("");
  const state=detail?.state;
  return <li className="supplier-issue">
    <div className="supplier-issue-summary">
      <div className="supplier-issue-photo">
        {image && image !== failedImage
          ? <img src={image} alt={issue.title} width={80} height={80} loading="lazy" referrerPolicy="no-referrer"
              onError={()=>setFailedImage(image)}/>
          : <span>{loading ? "טוען תמונה…" : "אין תמונה זמינה"}</span>}
      </div>
      <div className="supplier-issue-body">
        <div className="supplier-issue-heading">
          <strong><bdi>{issue.title}</bdi></strong>
          <SupplierIssueStatus state={state}/>
        </div>
        <SupplierIssueReason message={issue.message}/>
      </div>
    </div>
    <div className="supplier-issue-actions">
      {state && state !== "missing" && <Link className="btn admin-primary" prefetch={false}
        href={supplierUrl(site.domain,"product",{item:issue.id,from:"review"})}>פרטי המוצר <IconFwd/></Link>}
      <button className="btn btn-line" disabled={disabled || !!decision.busy} onClick={()=>decision.decide("add",state)}>
        {decision.busy === "add" ? "סורק…" : "סרוק שוב ואשר"}</button>
      <button className="btn btn-line supplier-remove" disabled={disabled || !!decision.busy} onClick={()=>decision.decide("remove",state)}>
        {decision.busy === "remove" ? "מסיר…" : "הסר מהרשימה"}</button>
      <span className="supplier-issue-links">
        {detail?.siteUrl && <a href={detail.siteUrl} target="_blank" rel="noreferrer">באתר שלך ↗</a>}
        {site.platform === "woo" && <a href={`https://${site.domain}/?post_type=product&p=${encodeURIComponent(issue.id)}`} target="_blank" rel="noreferrer">בדף הספק ↗</a>}
      </span>
    </div>
    {decision.feedback}
  </li>;
}
function useIssueDetails(domain:string,ids:string) {
  const [images,setImages] = useState<Record<string,string>>({});
  const [details,setDetails] = useState<Record<string,IssueDetail>>({});
  const [status,setStatus] = useState<"loading"|"error"|"done">("loading");
  const [imagesFailed,setImagesFailed] = useState(false);
  const [attempt,setAttempt] = useState(0);
  useEffect(() => {
    if (!ids) return;
    const controller = new AbortController();
    async function load() {
      const list = ids.split(",");
      setStatus("loading");
      setImagesFailed(false);
      for (let start=0; start<list.length; start+=50) {
        const form = new FormData();
        form.set("action","issue-details");
        form.set("domain",domain);
        list.slice(start,start+50).forEach(id => form.append("item",id));
        const response = await fetch("/admin/suppliers",{method:"POST",body:form,signal:controller.signal});
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (controller.signal.aborted) return;
        setImages(previous => ({...previous,...result.images}));
        setDetails(previous => ({...previous,...result.states}));
        if (result.imagesFailed) setImagesFailed(true);
      }
      setStatus("done");
    }
    void load().catch(() => { if (!controller.signal.aborted) setStatus("error"); });
    return () => controller.abort();
  },[domain,ids,attempt]);
  return { images, details, status, imagesFailed, retry: () => setAttempt(n => n+1) };
}
function ReviewList({site,disabled}:{site:Site;disabled:boolean}) {
  const router = useRouter();
  const [resolved,setResolved] = useState<string[]>([]);
  const [filter,setFilter] = useState<SupplierIssueKind | "all">("all");
  const [bulk,setBulk] = useState<{done:number;total:number;passed:number;stop:boolean} | null>(null);
  const stopBulk = useRef(false);
  const bulkRunning = useRef(false);
  const issues = useMemo(() => site.issues.filter(issue => !resolved.includes(issue.id))
    .map(issue => ({issue, kind: explainSupplierIssue(issue.message).kind})), [site.issues,resolved]);
  const [ids] = useState(() => site.issues.map(issue => issue.id).join(","));
  const {images,details,status,imagesFailed,retry} = useIssueDetails(site.domain,ids);
  const counts = new Map<SupplierIssueKind,number>();
  for (const {kind} of issues) counts.set(kind,(counts.get(kind) ?? 0)+1);
  const current = filter === "all" || counts.has(filter) ? filter : "all";
  const shown = issues.filter(entry => current === "all" || entry.kind === current);
  const system = counts.get("system") ?? 0;
  const [notice,setNotice] = useState("");
  function onResolved(id:string,message:string) {
    const title = site.issues.find(issue => issue.id === id)?.title;
    setNotice((title ? title + " · " : "") + message);
    setResolved(previous => [...previous,id]);
    router.refresh();
  }
  async function rescanAll() {
    const ids = shown.map(entry => entry.issue.id);
    if (!ids.length || bulkRunning.current || !window.confirm(`לסרוק שוב ${ids.length} מוצרים?\nכל מוצר שהבדיקה שלו עוברת יחזור לעדכון אוטומטי וירד מהרשימה. מוצרים שעדיין יש בהם בעיה יישארו ברשימה. שום מוצר לא יוסר מהאתר.`)) return;
    stopBulk.current = false;
    bulkRunning.current = true;
    let passed = 0;
    setBulk({done:0,total:ids.length,passed:0,stop:false});
    for (const [index,id] of ids.entries()) {
      if (stopBulk.current) break;
      const form = new FormData();
      form.set("action","issue-add");
      form.set("domain",site.domain);
      form.set("id",id);
      form.set("run",site.pull_started_at || "");
      try {
        const response = await fetch("/admin/suppliers",{method:"POST",body:form});
        if (response.ok) { passed++; setResolved(previous => [...previous,id]); }
      } catch {}
      setBulk({done:index+1,total:ids.length,passed,stop:stopBulk.current});
    }
    bulkRunning.current = false;
    setBulk(previous => previous && {...previous,stop:true});
    router.refresh();
  }
  return <>
    {system > 0 && <p className="supplier-review-callout" role="note">
      <strong>{system} מוצרים ממתינים לבדיקה בעקבות תקלה טכנית.</strong>{" "}
      אפשר לנסות לסרוק אותם שוב מכאן.{" "}
      {current !== "system" && <button type="button" className="btn btn-line" onClick={()=>setFilter("system")}>הצג רק אותם</button>}
    </p>}
    {counts.size > 1 && <div className="supplier-review-filters" role="group" aria-label="סינון לפי סיבה">
      <button type="button" aria-pressed={current === "all"} onClick={()=>setFilter("all")}>הכול <span>{issues.length}</span></button>
      {[...counts].sort((a,b) => b[1]-a[1]).map(([kind,count]) =>
        <button type="button" key={kind} aria-pressed={current === kind} onClick={()=>setFilter(kind)}>
          {supplierIssueLabels[kind]} <span>{count}</span></button>)}
    </div>}
    {shown.length > 1 && <div className="supplier-review-bulk">
      {bulk && !bulk.stop
        ? <><span role="status">סורק {bulk.done} מתוך {bulk.total} · {bulk.passed} עברו את הבדיקה</span>
            <button type="button" className="btn btn-line" onClick={()=>{stopBulk.current = true;}}>עצור</button></>
        : <><button type="button" className="btn btn-line" disabled={disabled} onClick={()=>void rescanAll()}>
              סרוק שוב את כל {shown.length} המוצרים {current === "all" ? "ברשימה" : "בקבוצה"}</button>
            {bulk && <span role="status">{bulk.passed} מתוך {bulk.done} מוצרים עברו את הבדיקה וחזרו לעדכון אוטומטי.</span>}</>}
    </div>}
    {notice && <p role="status" className="admin-feedback" data-ok="true"><bdi>{notice}</bdi></p>}
    {status === "error" && <p role="status">טעינת פרטי המוצרים נכשלה.{" "}
      <button className="btn btn-line" onClick={retry}>נסה שוב</button></p>}
    {imagesFailed && <p role="status">חלק מהתמונות לא נטענו מהספק.</p>}
    {shown.length ? <ul className="supplier-issues">{shown.map(({issue}) =>
      <ReviewIssue key={issue.id} site={site} issue={issue} disabled={disabled || (!!bulk && !bulk.stop)} onResolved={onResolved}
        detail={details[issue.id]} image={issue.image || images[issue.id]} loading={status === "loading"}/>)}</ul>
      : <p role="status">כל המוצרים ברשימה טופלו.</p>}
  </>;
}
function CatalogIssues({site,disabled}:{site:Site;disabled:boolean}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [open,setOpen]=useState(false);
  useEffect(() => {
    function fromHash() {
      if (window.location.hash !== "#review-issues" || !dialog.current || dialog.current.open) return;
      dialog.current.showModal();
      setOpen(true);
    }
    fromHash();
    window.addEventListener("hashchange",fromHash);
    return () => window.removeEventListener("hashchange",fromHash);
  },[]);
  function close() {
    dialog.current?.close();
    if (window.location.hash === "#review-issues") history.replaceState(null,"",window.location.pathname + window.location.search);
  }
  return <>
    {!!site.issues.length && <button className="supplier-review-trigger" onClick={()=>{dialog.current?.showModal();setOpen(true);}}>
      <span className="supplier-review-count">{site.issues.length}</span>מוצרים דורשים בדיקה <span aria-hidden="true">←</span>
    </button>}
    <dialog ref={dialog} onClose={()=>{setOpen(false);close();}} className="supplier-dialog supplier-review-dialog" aria-labelledby="supplier-review-title">
      <header><h2 id="supplier-review-title">מוצרים שדורשים בדיקה <span className="supplier-review-count">{site.issues.length}</span></h2>
        <button className="btn btn-line" onClick={close}>סגור</button></header>
      <section className="supplier-review-intro">
        <p><strong>מה זה?</strong> בכל סריקה המערכת מעדכנת אוטומטית את המלאי והמחיר של המוצרים מהספק. כשמשהו במוצר לא ברור,
          המערכת לא מנחשת: היא עוצרת את העדכון של המוצר הזה ומעבירה אותו לכאן כדי שתחליטו. <strong>שום מוצר לא נמחק ולא ירד מהאתר.</strong></p>
        <dl className="supplier-review-legend">
          <div><dt>פרטי המוצר</dt><dd>פותח את המוצר לבדיקה בלי לשנות כלום. משם אפשר להחליט.</dd></div>
          <div><dt>סרוק שוב ואשר</dt><dd>בודק את המוצר מול הספק. אם הבדיקה עוברת, המוצר חוזר לעדכון אוטומטי ויורד מהרשימה.</dd></div>
          <div><dt>הסר מהרשימה</dt><dd>מפסיק לטפל במוצר ומסתיר אותו מקטלוג הספק. המוצר לא יורד מהאתר.</dd></div>
        </dl>
      </section>
      {disabled && <p role="status" className="supplier-review-callout">סריקת ספק פעילה כרגע. אפשר לעיין ברשימה, וההחלטות יהיו זמינות בסיום הסריקה.</p>}
      {site.issues.length ? open && <ReviewList key={site.domain + site.pull_started_at} site={site} disabled={disabled}/> :
        <p role="status">כל המוצרים ברשימה טופלו.</p>}
    </dialog>
  </>;
}
function SupplierPricing({site}:{site:Site}) {
  const action=useAction(site.domain);
  const [percent,setPercent]=useState(String(site.percent));
  const sample=Number(percent);
  return <form className="supplier-pricing" onSubmit={e=>{
    e.preventDefault();void action.run("percent",new FormData(e.currentTarget));
  }}>
    <small>האחוז חל בייבוא וכשמחיר הספק הרגיל משתנה בסריקה. מחירים ידניים ועריכות מחיר ב־Shopify נשמרים.</small>
    <div className="supplier-pricing-controls">
      <label htmlFor="supplier-percent">שינוי באחוזים</label>
      <div className="supplier-percent-field"><input id="supplier-percent" name="value" type="number" dir="ltr"
        min="-100" step="0.01" required value={percent} onChange={e=>setPercent(e.target.value)}/><span aria-hidden="true">%</span></div>
      <button className="btn btn-line" disabled={action.busy}>שמור</button>
    </div>
    {percent.trim() && Number.isFinite(sample) && sample >= -100 &&
      <small>לדוגמה, מוצר במחיר מקור של 100 ₪ יימכר ב־{priceRange(100+sample,100+sample,"ILS")}.</small>}
    {action.feedback}
  </form>;
}
function SupplierDefaultBrand({ domain, name }: { domain: string; name: string }) {
  const action = useAction(domain);
  return <details className="catalog-pricing-details">
    <summary><IconPencil />מותג ברירת מחדל <bdi>{name || "לפי המוצר"}</bdi></summary>
    <form className="supplier-pricing" onSubmit={event => {
      event.preventDefault();
      void action.run("default-brand", new FormData(event.currentTarget));
    }}>
      <small>ברירת המחדל משמשת כשאין מותג מזוהה במוצר. לספק עם כמה מותגים אפשר להשאיר את השדה ריק.</small>
      <div className="supplier-pricing-controls">
        <label htmlFor="supplier-default-brand">שם המותג</label>
        <input id="supplier-default-brand" name="brand" defaultValue={name} key={name} maxLength={150} placeholder="לדוגמה Redback" />
        <button className="btn btn-line" disabled={action.busy}>שמור</button>
      </div>
      {action.feedback}
    </form>
  </details>;
}
function priceRange(min: number | null, max: number | null, currency: string) {
  if (min === null || max === null) return "נדרש מחיר ידני";
  const format = new Intl.NumberFormat("he-IL", { style: "currency", currency });
  return min === max ? format.format(min) : format.format(min) + " – " + format.format(max);
}

function CatalogProductActions({ domain, item, href }: { domain: string; item: CatalogItem; href: string }) {
  const action = useAction(domain);
  function removeFromSite() {
    if (!window.confirm(`להסיר את „${item.title}” מהאתר?\nהמוצר יישאר ב־Shopify ותוכלו לפרסם אותו שוב.`)) return;
    const form = new FormData();
    form.set("id", item.id);
    form.set("revision", item.revision);
    void action.run("unpublish", form);
  }
  return <>
    <footer className="catalog-product-actions">
      <Link className="catalog-product-link" href={href}>
        {item.linked ? "פרטי המוצר" : "פרטים וייבוא"} <IconFwd/>
      </Link>
      {item.siteUrl && <button type="button" className="btn catalog-product-remove" disabled={action.busy}
        aria-label={"הסר מהאתר · " + item.title} onClick={removeFromSite}>
        <IconTrash/> {action.busy ? "מסיר…" : "הסר מהאתר"}
      </button>}
    </footer>
    {action.feedback}
  </>;
}

type CatalogBatchTarget = { ids: string[] } | { category: string };
type CatalogPublishRequest = { target: CatalogBatchTarget; count: number | null; error?: string };
const formatCatalogCount = new Intl.NumberFormat("he-IL");

export function CatalogList({
  site,
  initial,
  located,
  cat,
  page,
  importedOnly,
  importing,
  defaultBrand,
}: {
  site: Site;
  initial: CatalogBatch;
  located: LocatedCatalogBatch | null;
  cat: string;
  page: number;
  importedOnly: boolean;
  importing: boolean;
  defaultBrand: string;
}) {
  const feed = useSupplierFeed(site.domain, cat, initial, page, importedOnly);
  const statusParams: Record<string, string> = importedOnly ? { status: "imported" } : {};
  const pages = new Map<string,number>();
  const items = feed.batches.flatMap((batch,index) => batch.items.filter(item => {
    if (pages.has(item.id)) return false;
    pages.set(item.id,index + 1);
    return true;
  }));
  const action = useAction(site.domain),
    [checked, setChecked] = useState<string[]>([]);
  const [draftScope, setDraftScope] = useState<"selected" | "all">("selected");
  const [publishRequest, setPublishRequest] = useState<CatalogPublishRequest | null>(null);
  const [queuingPublication, setQueuingPublication] = useState(false);
  const publication = useSupplierPublicationProgress(site.domain);
  const confirmPublish = useRef<HTMLDialogElement>(null);
  const pulling = site.state === "queued" || site.state === "running";
  const monitoring = site.monitor_hours > 0 && !!site.baseline_at;
  const nextMonitor = monitoring && site.next_monitor_at ? Date.parse(site.next_monitor_at) : undefined;
  const monitorRun = site.run_kind === "monitor";
  const pending = items.some((i) => ["running", "queued"].includes(i.task || ""));
  const issues = new Set(site.issues.map(issue => issue.id));
  const enabled = new Set(items
    .filter(i => i.canPublish && !i.scanError && !issues.has(i.id) && !["running","queued"].includes(i.task || ""))
    .map(i => i.id));
  const selected = checked.filter(id => enabled.has(id));
  const selection = new Set(selected);
  const selectedDrafts = items.filter(i => selection.has(i.id) && !i.linked).map(i => i.id);
  const allAvailable = !pulling && (!!cat || items.length > 0);

  async function openPublish(target: CatalogBatchTarget) {
    const dialog = confirmPublish.current;
    if (!dialog || action.busy) return;
    const request = { target, count: "ids" in target ? target.ids.length : null };
    setPublishRequest(request);
    dialog.showModal();
    if ("ids" in target) return;
    const form = new FormData();
    form.set("action", "batch-count");
    form.set("domain", site.domain);
    form.set("category", target.category);
    try {
      const response = await fetch("/admin/suppliers", { method: "POST", body: form });
      const data = await response.json() as { count?: number; message?: string };
      const count = data.count;
      if (!response.ok || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)
        throw new Error(data.message || "ספירת מוצרי הקטלוג נכשלה.");
      setPublishRequest(previous => previous === request ? { ...request, count } : previous);
    } catch (error) {
      const message = error instanceof Error ? error.message : "ספירת מוצרי הקטלוג נכשלה.";
      setPublishRequest(previous => previous === request ? { ...request, error: message } : previous);
    }
  }

  function submitBatch(intent: "draft" | "publish", target: CatalogBatchTarget) {
    if (action.busy || ("ids" in target ? !target.ids.length : pulling)) return;
    const form = new FormData();
    form.set("intent", intent);
    if ("ids" in target) target.ids.forEach(id => form.append("item", id));
    else {
      form.set("scope", "all");
      form.set("category", target.category);
    }
    confirmPublish.current?.close();
    if (intent === "publish") setQueuingPublication(true);
    void action.run("batch", form, reply => {
      setChecked([]);
      if (reply.publicationIds?.length) publication.track(reply.publicationIds);
    }).finally(() => { if (intent === "publish") setQueuingPublication(false); });
  }
  const paths = useMemo(() => new Map(site.categories.map(c => [
    c.id, categoryPath(c.id,site.categories).map(parent => parent.name).join(" › "),
  ])),[site.categories]);
  const path = (id: string) => paths.get(id) || "";
  const publishScope = publishRequest && ("ids" in publishRequest.target ? "המוצרים שסומנו" :
    publishRequest.target.category ? "כל המוצרים בקטגוריה " + path(publishRequest.target.category) : "כל מוצרי הקטלוג");
  return (
    <section className="supplier-catalog">
      <RefreshWhileBusy active={(pulling || importing || pending || monitoring) && !feed.loading}
        interval={pulling || importing || pending ? 4000 : 60000} nextAt={nextMonitor} />
      <div className="admin-panel supplier-box catalog-overview">
        <AdminBackLink href={supplierUrl()} label="חזרה לכל האתרים" />
        <div className="catalog-identity">
          <span className="supplier-site-mark" aria-hidden="true">{site.domain.replace(/^www\./,"").charAt(0).toUpperCase()}</span>
          <div className="catalog-identity-copy">
            <h2><bdi dir="ltr">{site.domain}</bdi></h2>
            {site.state === "complete" && <p className="catalog-complete" role="status"><IconCheck/>{monitorRun ? "הסריקה הושלמה" : `המשיכה הושלמה · נשמרו ${site.pulled} מוצרים`}</p>}
            {site.state === "failed" && <p role="status">{monitorRun ? "הסריקה נעצרה" : "המשיכה נעצרה"} · נבדקו {site.pull_checked} מוצרים</p>}
          </div>
          <Link className="btn btn-line" href={supplierUrl(site.domain, "setup")}>
            <IconFilter/>קטגוריות ומשיכה
          </Link>
        </div>
        {pulling && !monitorRun && <PullProgress site={site} />}
        {site.last_error && <p role="alert">{site.last_error}</p>}
        <MonitorSettings domain={site.domain} ready={!!site.baseline_at}
          last={monitorRun && site.state === "complete" ? site.finished_at ?? site.last_monitor_ok : site.last_monitor_ok}
          next={site.next_monitor_at} busy={pulling} progress={monitorRun && pulling ? site : undefined} />
        <div className="catalog-settings">
          {site.pull_started_at && <Link className="btn btn-line" href={supplierUrl(site.domain, "category-review")} prefetch={false}>
            בדיקת קטגוריות
          </Link>}
          <details className="catalog-pricing-details">
            <summary><IconPencil/>תמחור הספק <bdi>{site.percent > 0 ? "+" : ""}{site.percent}%</bdi></summary>
            <SupplierPricing site={site} />
          </details>
          <SupplierDefaultBrand domain={site.domain} name={defaultBrand} />
          <CatalogIssues site={site} disabled={pulling}/>
        </div>
      </div>
      <div className="catalog-workspace supplier-box">
        <div className="catalog-list-heading">
          <h2>מוצרי הקטלוג</h2>
          <label className="catalog-category">
            <IconFilter/><span>קטגוריה</span>
            <select
              value={cat}
              onChange={(e) => action.router.push(supplierUrl(site.domain, "catalog", { ...statusParams, cat: e.target.value }))}
            >
              <option value="">כל המוצרים</option>
              {site.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {path(c.id)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <nav className="catalog-status-filter" aria-label="סינון לפי מצב ייבוא">
          <Link className="btn btn-line" aria-current={!importedOnly ? "page" : undefined} prefetch={false}
            href={supplierUrl(site.domain, "catalog", { cat })}>כל מוצרי הקטלוג</Link>
          <Link className="btn btn-line" aria-current={importedOnly ? "page" : undefined} prefetch={false}
            href={supplierUrl(site.domain, "catalog", { cat, status: "imported" })}>מוצרים שיובאו</Link>
        </nav>
        <SupplierPublicationStatus progress={publication.progress} failed={publication.failed} queuing={queuingPublication} />
        {importing && !publication.progress && !queuingPublication &&
          <p role="status" className="catalog-import-progress">הייבוא מתבצע. הרשימה מתעדכנת אוטומטית.</p>}
        {!importedOnly && <>
          <div className="supplier-batch-bar">
            <label className="supplier-check">
              <input
                type="checkbox"
                checked={!!enabled.size && selected.length === enabled.size}
                disabled={!enabled.size}
                ref={input => { if (input) input.indeterminate = selected.length > 0 && selected.length < enabled.size; }}
                onChange={event => {
                  setDraftScope("selected");
                  setChecked(event.target.checked ? [...enabled] : []);
                }}
              />
              בחר את המוצרים שנטענו
            </label>
            <div className="supplier-batch-buttons">
              <button type="button" className="btn admin-primary" disabled={action.busy || !selected.length}
                onClick={() => void openPublish({ ids: selected })}>פרסם את המסומנים ({selected.length})</button>
              <button type="button" className="btn btn-line" disabled={action.busy || !allAvailable}
                onClick={() => void openPublish({ category: "" })}>פרסם את כל הקטלוג</button>
              {cat && <button type="button" className="btn btn-line" disabled={action.busy || pulling || !items.length}
                onClick={() => void openPublish({ category: cat })}>פרסם את כל הקטגוריה</button>}
            </div>
            <details className="supplier-batch-drafts">
              <summary>ייבוא כטיוטות</summary>
              <div>
                <select aria-label="מוצרים לייבוא כטיוטות" value={draftScope} onChange={event => setDraftScope(event.target.value === "all" ? "all" : "selected")}>
                  <option value="selected">המסומנים ({selectedDrafts.length})</option>
                  <option value="all">{cat ? "כל המוצרים בקטגוריה" : "כל מוצרי הקטלוג"}</option>
                </select>
                <button type="button" className="btn btn-line" disabled={action.busy || (draftScope === "all" ? pulling || !items.length : !selectedDrafts.length)}
                  onClick={() => submitBatch("draft", draftScope === "all" ? { category: cat } : { ids: selectedDrafts })}>
                  הוסף לתור טיוטות
                </button>
              </div>
            </details>
          </div>
          <dialog className="supplier-dialog supplier-publish-dialog" ref={confirmPublish} aria-labelledby="supplier-publish-title"
            onClose={() => setPublishRequest(null)}>
            <header><h2 id="supplier-publish-title">פרסום באתר</h2></header>
            {publishRequest && <>
              <p><strong>{publishScope}</strong> מתוך <bdi>{site.domain}</bdi></p>
              {publishRequest.error ? <p role="alert">{publishRequest.error}</p> : publishRequest.count === null ?
                <p role="status">סופר מוצרים…</p> : <p role="status">
                  {publishRequest.count === 0 ? "אין מוצרים בתצוגה שנבחרה." :
                    publishRequest.count === 1 ? "מוצר אחד ייבדק לפרסום." : formatCatalogCount.format(publishRequest.count) + " מוצרים ייבדקו לפרסום."}
                </p>}
              {!!publishRequest.count && <p>מוצרים שמתאימים לפרסום ייכנסו לתור ויתפרסמו במחירים שהוגדרו.</p>}
              <div className="supplier-batch-buttons">
                <button type="button" autoFocus className="btn btn-line" onClick={() => confirmPublish.current?.close()}>ביטול</button>
                <button type="button" className="btn admin-primary" disabled={!publishRequest.count || action.busy ||
                  (!("ids" in publishRequest.target) && pulling)}
                  onClick={() => submitBatch("publish", publishRequest.target)}>אישור פרסום באתר</button>
              </div>
            </>}
          </dialog>
          {action.feedback}
        </>}
        {located && (located.items.length > 0 || located.more) && <SupplierLocatedCatalog key={site.pull_started_at}
          domain={site.domain} category={cat} initial={located} saved={pages} />}
        {!items.length && !located?.items.length && (
          <p className="supplier-sites-empty">
            {importedOnly
              ? cat ? "אין עדיין מוצרים שיובאו בקטגוריה הזו." : "אין עדיין מוצרים שיובאו מהספק הזה."
              : pulling
              ? "המוצרים יופיעו כאן עם התקדמות המשיכה."
              : "אין מוצרים בתצוגה זו. בחרו קטגוריות למשיכה או שנו את הסינון."}
          </p>
        )}
        <div className="catalog-product-grid">{items.map((i) => {
          const productPage = pages.get(i.id)!;
          const href = supplierUrl(site.domain, "product", {...statusParams,item:i.id,cat,page:String(productPage)});
          const categories = i.categories.map(path).filter(Boolean).join(" · ");
          const status = i.scanError || (i.task === "failed" ? i.error || "הפעולה נכשלה"
            : i.task === "queued" || i.task === "running" ? (i.intent === "publish" ? "בתור לפרסום באתר" : "בתור לייבוא כטיוטה") : "");
          return <article key={i.id} id={"catalog-item-" + i.id} className="catalog-product" data-catalog-page={productPage} data-selected={selection.has(i.id)}>
            <div className="catalog-photo">
              <Link href={href} prefetch={false} aria-label={"פרטי " + i.title}>
                {i.image ? <img loading="lazy" src={i.image} alt=""/> : <span>אין תמונת מוצר</span>}
              </Link>
              {!importedOnly && <label className="catalog-product-select">
              <input
                aria-label={"בחר " + i.title}
                type="checkbox"
                disabled={!enabled.has(i.id)}
                checked={selection.has(i.id)}
                onChange={event => {
                  setDraftScope("selected");
                  setChecked(event.target.checked ? [...selected, i.id] : selected.filter(id => id !== i.id));
                }}
              />
              </label>}
            </div>
            <div className="catalog-product-copy">
              <h3><Link href={href}><bdi>{i.title}</bdi></Link></h3>
              {i.brand && (i.brand.evidence === "missing" || i.brand.evidence === "category" ?
                <Link className="catalog-brand-alert" href={href} prefetch={false}>
                  {i.brand.name ? "בדיקת מותג · " + i.brand.name : "חסר מותג"}
                </Link> : <small>מותג · <bdi>{i.brand.name}</bdi></small>)}
              {categories && <small className="catalog-product-categories" title={categories}>{categories}</small>}
              <small className="catalog-stock" data-available={i.available > 0}>
                {i.available} מתוך {i.variants} וריאציות זמינות · {i.images} תמונות
              </small>
              {i.linked && <small className="catalog-publication-status" data-published={!!i.siteUrl}>
                {i.siteUrl ? <Link href={i.siteUrl} prefetch={false} target="_blank" rel="noreferrer" aria-label={"פורסם באתר · " + i.title}>פורסם באתר ↗</Link>
                  : i.shopifyStatus === "DRAFT" ? "טיוטה ב־Shopify"
                  : i.shopifyStatus === "ARCHIVED" ? "בארכיון ב־Shopify"
                  : i.shopifyStatus ? "יובא ל־Shopify · מוסתר מהאתר"
                  : "קישור ל־Shopify נשמר · המוצר לא נמצא"}
              </small>}
              {status && <small className="catalog-product-status">{status}</small>}
            </div>
            <div className="catalog-product-prices">
              <small>מחיר מקור <bdi>{priceRange(i.sourceMin, i.sourceMax, i.currency)}</bdi></small>
              <strong>בחנות <bdi>{priceRange(i.finalMin, i.finalMax, "ILS")}</bdi></strong>
              {!i.linked && (
                <details className="catalog-price-edit"><summary><IconPencil/>עריכת מחיר</summary>
                <form
                  className="supplier-price"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    f.set("id", i.id);
                    f.set("revision", i.revision);
                    void action.run("price", f);
                  }}
                >
                  <input
                    type="number"
                    name="value"
                    min="0"
                    step="0.01"
                    aria-label={"מחיר ידני בשקלים עבור " + i.title}
                    placeholder="מחיר ידני ₪"
                    defaultValue={i.manual ?? ""}
                  />
                  <button className="btn btn-line" disabled={action.busy}>
                    שמור
                  </button>
                </form>
                </details>
              )}
            </div>
            <CatalogProductActions domain={site.domain} item={i} href={href} />
          </article>;
        })}</div>
        <div ref={feed.sentinel} className="catalog-feed-footer">
          <span role="status">{feed.error || (feed.loading ? "טוען מוצרים…" :
            items.length && !feed.more ? "הגעת לסוף הרשימה" : "")}</span>
          {feed.loading && <span className="catalog-feed-spinner" aria-hidden="true"/>}
          {(feed.more || feed.error) && !feed.loading && <button className="btn btn-line" onClick={feed.loadMore}>
            {feed.error ? "נסה שוב" : "טען עוד מוצרים"}
          </button>}
        </div>
      </div>
    </section>
  );
}
