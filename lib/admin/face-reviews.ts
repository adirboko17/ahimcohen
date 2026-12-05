import batch from "./face-review-batch.json";
import issues from "./face-review-issues.json";
import type { Product } from "../catalog";

export type FaceStatus = "pending" | "approved" | "rejected";
export type FaceDecisions = Record<string, Exclude<FaceStatus, "pending">>;
type FaceDraft = (typeof batch)[number] & { previousIds?: string[] };
export const faceDrafts: FaceDraft[] = batch;
export function matchesReviewProduct(row: { productId: string; sourceProductId?: string }, id: string) {
  return row.productId === id || row.sourceProductId === id;
}

type Issue = { productId: string; sourceProductId?: string; source: string; draftId: string | null; reason: string };
export function preparationIssue(productId: string, source: string, draftId?: string) {
  return (issues as Issue[]).find(issue => matchesReviewProduct(issue, productId) && issue.source === source
    && issue.draftId === (draftId ?? null))?.reason;
}
export const faceImageUrl = (id: string) => "/media/face-reviews/" + encodeURIComponent(id);

export function approvedRevision(draft: FaceDraft, decisions: FaceDecisions = {}) {
  for (const id of [draft.id, ...(draft.previousIds ?? [])]) {
    if (decisions[id]) return decisions[id] === "approved" ? id : undefined;
  }
}

export function productPhotoUrls(product: Product) {
  return new Set([
    ...(product.imgs ?? []), ...Object.values(product.colorGalleries ?? {}).flat(),
    ...((product.choices ?? []).map(choice => choice.image)), product.saleVariant?.image,
  ].filter((url): url is string => !!url));
}

export function applyApprovedFaces(products: Product[], decisions: FaceDecisions = {}) {
  const byProduct = new Map<string, Map<string, string>>();
  for (const draft of faceDrafts) {
    const id = approvedRevision(draft, decisions);
    if (!id) continue;
    for (const productId of [draft.productId, draft.sourceProductId]) {
      if (!productId) continue;
      const photos = byProduct.get(productId) ?? new Map<string, string>();
      photos.set(draft.source, faceImageUrl(id));
      byProduct.set(productId, photos);
    }
  }
  if (!byProduct.size) return products;
  return products.map(product => {
    const photos = byProduct.get(product.id);
    if (!photos) return product;
    const replace = (url: string) => photos.get(url) ?? url;
    return { ...product,
      imgs: product.imgs?.map(replace),
      colorGalleries: product.colorGalleries && Object.fromEntries(Object.entries(product.colorGalleries)
        .map(([color, gallery]) => [color, gallery.map(replace)])),
      choices: product.choices?.map(choice => choice.image && photos.has(choice.image)
        ? { ...choice, image: replace(choice.image) } : choice),
      saleVariant: product.saleVariant?.image ? { ...product.saleVariant, image: replace(product.saleVariant.image) } : product.saleVariant,
    };
  });
}
