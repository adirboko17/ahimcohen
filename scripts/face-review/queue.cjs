// Add a prepared photo to the existing admin queue. Decisions are stored separately.
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const sharp = require("sharp");
const { setTimeout: delay } = require("node:timers/promises");

async function replaceJson(temporary, destination, value) {
  await fs.writeFile(temporary, JSON.stringify(value, null, 2) + "\n");
  for (let attempt = 0; ; attempt++) {
    try { return await fs.rename(temporary, destination); }
    catch (error) {
      if (attempt >= 5 || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
      await delay(60 * 2 ** attempt);
    }
  }
}

async function queue(metadataFile, photoFile, reason) {
  const root = path.resolve(__dirname, "../..");
  const manifest = path.join(root, "lib/admin/face-review-batch.json");
  const assets = path.join(root, "assets/face-reviews");
  const metadata = JSON.parse(await fs.readFile(metadataFile, "utf8"));
  const fields = ["productId", "source", "group", "subcategory", "name", "sku"];
  const row = Object.fromEntries(fields.map(key => [key, metadata[key]]));
  row.sku ??= "";
  if (fields.some(key => typeof row[key] !== "string") || !row.productId || !row.source)
    throw Error("Missing catalog metadata for review");
  const hold = photoFile === "--hold";
  if (hold && !reason) throw Error("Missing reason for individual review");
  const bytes = hold ? undefined : await fs.readFile(photoFile);
  if (!hold && (await sharp(bytes).metadata()).format !== "webp") throw Error("Expected a prepared WebP draft");
  const digest = value => createHash("sha256").update(value).digest("hex").slice(0, 12);
  const lock = manifest + ".lock";
  const handle = await fs.open(lock, "wx");
  const pending = manifest + "." + randomUUID();
  try {
    const rows = JSON.parse(await fs.readFile(manifest, "utf8"));
    const index = rows.findIndex(r => r.productId === row.productId && r.source === row.source);
    const old = rows[index];
    if (old?.sourceProductId) row.sourceProductId = old.sourceProductId;
    if (metadata.id && metadata.id !== old?.id) throw Error("The review revision changed during preparation");
    const issueFile = path.join(root, "lib/admin/face-review-issues.json");
    const issues = JSON.parse(await fs.readFile(issueFile, "utf8"));
    const remaining = issues.filter(item => item.productId !== row.productId || item.source !== row.source);
    if (hold) {
      remaining.push({productId: row.productId, source: row.source, draftId: old?.id ?? null, reason});
      await replaceJson(pending, issueFile, remaining);
      return "Held for individual review";
    }
    const prefix = old ? old.id.slice(0, old.id.lastIndexOf("-")) : "photo-" + digest(JSON.stringify([row.productId, row.source]));
    row.id = prefix + "-" + digest(bytes);
    if (old?.id === row.id) {
      if (remaining.length !== issues.length) {
        await replaceJson(pending, issueFile, remaining);
      }
      return row.id;
    }
    if (old?.previousIds?.includes(row.id)) throw Error("This draft matches a retired revision");
    if (old) row.previousIds = [old.id, ...(old.previousIds ?? [])].filter(id => id !== row.id);
    // Write complete immutable assets before making the revision visible.
    await fs.mkdir(assets, {recursive: true});
    await fs.writeFile(path.join(assets, row.id + ".webp"), bytes);
    for (const width of [320, 640]) {
      await sharp(bytes).resize({width, withoutEnlargement: true}).webp({lossless: true})
        .toFile(path.join(assets, row.id + "-" + width + ".webp"));
    }
    if (old) rows[index] = row;
    else rows.push(row);
    await replaceJson(pending, manifest, rows);
    if (remaining.length !== issues.length) await replaceJson(pending, issueFile, remaining);
    return row.id;
  } finally {
    await handle.close();
    await fs.rm(pending, {force: true});
    await fs.unlink(lock);
  }
}

if (require.main === module) queue(...process.argv.slice(2)).then(console.log).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
