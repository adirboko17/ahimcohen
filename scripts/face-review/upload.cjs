// Upload one immutable review revision and both of its admin/storefront thumbnails.
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const batch = require("../../lib/admin/face-review-batch.json");

async function upload(id) {
  if (!batch.some(draft => draft.id === id || draft.previousIds?.includes(id))) {
    throw Error("Unknown review revision");
  }
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const base = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const shop = process.env.SHOPIFY_STORE_DOMAIN;
  if (!base || !key || !shop) throw Error("Missing shop or storage configuration");
  const headers = { apikey: key, ...(key.startsWith("eyJ") && { Authorization: "Bearer " + key }) };
  const bucket = "ahim-face-reviews";
  const info = await fetch(new URL("/storage/v1/bucket/" + bucket, base), { headers });
  if (!info.ok || (await info.json()).public !== false) throw Error("Private image bucket unavailable");
  for (const suffix of ["", "-320", "-640"]) {
    const name = id + suffix + ".webp";
    const bytes = await fs.readFile(path.join(__dirname, "../../assets/face-reviews", name));
    if (!suffix && !id.endsWith(createHash("sha256").update(bytes).digest("hex").slice(0, 12))) {
      throw Error("Full-size image differs from the review revision");
    }
    const object = bucket + "/" + encodeURIComponent(shop) + "/" + name;
    const upload = await fetch(new URL("/storage/v1/object/" + object, base), {
      method: "POST", body: bytes, headers: { ...headers, "Content-Type": "image/webp", "x-upsert": "false" },
    });
    // A retry can find an existing object. Verify its actual bytes in either case.
    const saved = await fetch(new URL("/storage/v1/object/authenticated/" + object, base), { headers });
    if (!saved.ok || !bytes.equals(Buffer.from(await saved.arrayBuffer()))) {
      throw Error("Image verification failed for " + name + " (upload HTTP " + upload.status + ")");
    }
  }
  console.log("Verified private review revision", id);
}

upload(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
