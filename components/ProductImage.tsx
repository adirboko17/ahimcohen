import type { ComponentPropsWithRef } from "react";
import { imageSources } from "@/lib/image-sources";

type Props = Omit<ComponentPropsWithRef<"img">, "src" | "srcSet"> & { src?: string; maxWidth?: number };

export function ProductImage({ src, alt, maxWidth = 960, sizes = "(max-width: 767px) 50vw, (max-width: 1023px) 33vw, 360px", loading = "lazy", decoding = "async", ...props }: Props) {
  return <img {...imageSources(src, maxWidth)} {...props} alt={alt} sizes={sizes} loading={loading} decoding={decoding} />;
}

function matchGalleryBackground(image: HTMLImageElement | null) {
  if (!image) return;
  const sample = () => {
    if (!image.naturalWidth) return;
    try {
      const canvas = document.createElement("canvas");
      const size = 32;
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(image, 0, 0, size, size);
      const pixels = ctx.getImageData(0, 0, size, size).data;
      const portrait = image.naturalWidth < image.naturalHeight;
      const edges: number[][] = [[], []];
      for (let i = 0; i < size; i++) {
        for (const edge of [0, 1]) {
          const j = edge * (size - 1);
          edges[edge].push(4 * (portrait ? i * size + j : j * size + i));
        }
      }
      // Ignore clothing and other outliers. Both edges must share a dominant shade.
      const offsets = edges.flat();
      const rgb = [0, 1, 2].map(channel =>
        offsets.map(i => pixels[i + channel]).sort((a, b) => a - b)[size]);
      const matches = (i: number) => pixels[i + 3] === 255 &&
        rgb.every((value, channel) => Math.abs(pixels[i + channel] - value) <= 18);
      if (edges.every(edge => edge.filter(matches).length > size / 2)) {
        image.style.backgroundColor = `rgb(${rgb.join(",")})`;
      }
    } catch {
      // Unreadable images keep the gallery's neutral background.
    }
  };
  if (image.complete) sample();
  else image.addEventListener("load", sample, { once: true });
  return () => image.removeEventListener("load", sample);
}

export function GalleryImage({ src, ...props }: Props) {
  const shopify = src?.startsWith("https://cdn.shopify.com/");
  return <ProductImage key={src} src={src} {...props} crossOrigin={shopify ? "anonymous" : undefined}
    ref={shopify || src?.startsWith("/") ? matchGalleryBackground : undefined} />;
}
