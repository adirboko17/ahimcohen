const fs = require("fs");
const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter(l => l.includes("=")).map(l => {
  const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
}));
const key = env.SUPABASE_SECRET_KEY;
const headers = { apikey: key, ...(key.startsWith("eyJ") ? { Authorization: "Bearer " + key } : {}) };
(async () => {
  const url = new URL("/rest/v1/ahim_supplier_sites", env.SUPABASE_URL);
  url.search = new URLSearchParams({ select: "domain,state,run_kind,phase,monitor_hours,next_monitor_at,last_monitor_ok,pull_started_at,finished_at,last_error,attempts,issues,linked_cursor", removed_at: "is.null" });
  const rows = await (await fetch(url, { headers })).json();
  for (const r of rows) {
    const msgs = {};
    for (const i of r.issues || []) { const k = i.message.slice(0, 70); msgs[k] = (msgs[k] || 0) + 1; }
    console.log(JSON.stringify({ ...r, issues: r.issues?.length, messages: msgs }, null, 1));
  }
  const runners = new URL("/rest/v1/ahim_supplier_runners", env.SUPABASE_URL);
  runners.search = "select=shop_domain,endpoint";
  console.log(await (await fetch(runners, { headers })).json());
})();
