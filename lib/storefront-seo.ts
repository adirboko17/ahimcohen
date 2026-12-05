import { canonicalBrandName } from "./brands";
import type { Product } from "./catalog";
import { branchCity, branchStreet, supportEmail, supportPhone } from "./storefront-support";

export const storefrontOrigin = "https://www.ahim-cohen.co.il";
export const storefrontUrl = (path: string) => new URL(path, storefrontOrigin).href;
export const storefrontCanonical = (path: string) => ({ canonical: storefrontUrl(path) });
export const storefrontProductPath = (id: string) => `/p/${encodeURIComponent(id)}`;

export const aiSearchCrawlers = ["OAI-SearchBot", "Claude-SearchBot", "PerplexityBot"];

const businessId = storefrontUrl("/#business");

export const storefrontIdentity = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": storefrontUrl("/#website"),
      url: storefrontUrl("/"),
      name: "האחים כהן",
      alternateName: "Cohen Brothers",
      inLanguage: "he-IL",
      publisher: { "@id": businessId },
    },
    {
      "@type": "Store",
      "@id": businessId,
      name: "האחים כהן",
      alternateName: "Cohen Brothers",
      description: "חנות בגדי עבודה, נעלי בטיחות וציוד מיגון בבאר שבע. קנייה באתר ושירותי הדפסה ורקמה לצוותים.",
      url: storefrontUrl("/"),
      telephone: `+972${supportPhone.slice(1).replaceAll("-", "")}`,
      email: supportEmail,
      address: {
        "@type": "PostalAddress",
        streetAddress: branchStreet,
        addressLocality: branchCity,
        addressCountry: "IL",
      },
      sameAs: ["https://www.instagram.com/ahim.cohen", "https://www.facebook.com/ahimcohen100/"],
    },
  ],
};

export function productStructuredData(product: Product) {
  const url = storefrontUrl(storefrontProductPath(product.id));
  const description = product.desc?.join(" ");
  const brand = canonicalBrandName(product.brand);
  const defaultColor = product.colors[0] || "";
  const shownVariant = product.choices?.find(choice => choice.available && choice.color === defaultColor);
  const soldOut = !!product.choices?.length && product.choices.every(choice => !choice.available);
  const price = shownVariant?.price ?? product.price;
  const images = [...new Set([shownVariant?.image, ...(product.imgs ?? [])])]
    .map(image => image?.startsWith("/media/face-reviews/") ? storefrontUrl(image) : image)
    .filter((image): image is string => !!image && image.startsWith("https://"))
    .slice(0, 8);

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    "@id": `${url}#product`,
    url,
    name: product.name,
    ...(description && { description }),
    ...(images.length > 0 && { image: images }),
    ...(brand && { brand: { "@type": "Brand", name: brand } }),
    ...((shownVariant || soldOut) && Number.isFinite(price) && price > 0 && {
      offers: {
        "@type": "Offer",
        url,
        price,
        priceCurrency: "ILS",
        availability: `https://schema.org/${soldOut ? "OutOfStock" : "InStock"}`,
        seller: { "@id": businessId },
      },
    }),
  };
}
