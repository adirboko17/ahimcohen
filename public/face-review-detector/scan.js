// JSFeat 4c7b336, MIT. Run detection locally in a worker so category review stays responsive.
self.window = self;
importScripts("jsfeat-min.js", "frontalface.js");

async function hasFace(source) {
  const url = new URL(source, self.location.origin);
  if (url.hostname === "cdn.shopify.com") url.searchParams.set("width", "360");
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw Error("Image unavailable");
  const image = await createImageBitmap(await response.blob());
  const scale = Math.min(1, 320 / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const context = new OffscreenCanvas(width, height).getContext("2d");
  try { context.drawImage(image, 0, 0, width, height); } finally { image.close(); }
  const gray = new jsfeat.matrix_t(width, height, jsfeat.U8C1_t);
  jsfeat.imgproc.grayscale(context.getImageData(0, 0, width, height).data, width, height, gray);
  jsfeat.imgproc.equalize_histogram(gray, gray);
  const integralSize = (width + 1) * (height + 1);
  const sum = new Int32Array(integralSize);
  const squared = new Float64Array(integralSize);
  jsfeat.imgproc.compute_integral_image(gray, sum, squared, null);
  const hits = jsfeat.haar.detect_multi_scale(sum, squared, null, null, width, height, jsfeat.haar.frontalface, 1.18, 1);
  return jsfeat.haar.group_rectangles(hits, 3).length > 0;
}

self.onmessage = async ({ data: sources }) => {
  for (const source of sources) {
    try { self.postMessage({ source, face: await hasFace(source) }); }
    catch { self.postMessage({ source, failed: true }); }
  }
  self.postMessage({ done: true });
};
