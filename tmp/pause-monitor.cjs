const fs = require("fs");
const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter(l => l.includes("=")).map(l => {
  const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
}));
const key = env.SUPABASE_SECRET_KEY;
const headers = { apikey: key, ...(key.startsWith("eyJ") ? { Authorization: "Bearer " + key } : {}),
  "Content-Type": "application/json", Prefer: "return=representation" };
(async () => {
  const url = new URL("/rest/v1/ahim_supplier_sites", env.SUPABASE_URL);
  url.search = new URLSearchParams({
    run_kind: "eq.monitor", state: "in.(queued,running)", select: "domain,state,next_monitor_at",
  });
  const response = await fetch(url, { method: "PATCH", headers,
    body: JSON.stringify({ state: "idle", lease: null, lease_until: null }) });
  console.log(response.status, await response.json());
})();
