import "server-only";
import { adminGraphQL } from "./admin-bundles";

export async function createNewsletterDiscount(code: string, startsAt: string, combineWithCartDiscounts = false) {
  const title = `דיוור האחים כהן – ${code}`;
  const { discountCodeBasicCreate: result } = await adminGraphQL<{
    discountCodeBasicCreate: { codeDiscountNode: { id: string } | null; userErrors: { code: string }[] };
  }>(`mutation CreateNewsletterDiscount($discount: DiscountCodeBasicInput!) {
    discountCodeBasicCreate(basicCodeDiscount: $discount) {
      codeDiscountNode { id }
      userErrors { code }
    }
  }`, {
    discount: {
      title, code, startsAt,
      context: { all: "ALL" },
      customerGets: { value: { percentage: 0.05 }, items: { all: true } },
      usageLimit: 1,
      appliesOncePerCustomer: true,
      ...(combineWithCartDiscounts && { combinesWith: { orderDiscounts: true } }),
    },
  });
  if (result.codeDiscountNode) return;

  // A concurrent signup or a retry can reach Shopify after the code was created.
  if (result.userErrors.some(error => error.code === "TAKEN" || error.code === "DUPLICATE")) {
    const { codeDiscountNodeByCode } = await adminGraphQL<{
      codeDiscountNodeByCode: { codeDiscount: { title?: string; usageLimit?: number; customerGets?: { value: { percentage?: number } } } } | null;
    }>(`query FindNewsletterDiscount($code: String!) {
      codeDiscountNodeByCode(code: $code) {
        codeDiscount {
          ... on DiscountCodeBasic {
            title usageLimit customerGets { value { ... on DiscountPercentage { percentage } } }
          }
        }
      }
    }`, { code });
    const discount = codeDiscountNodeByCode?.codeDiscount;
    if (discount?.title === title && discount.usageLimit === 1 && discount.customerGets?.value.percentage === 0.05) return;
  }
  throw new Error(`Shopify newsletter discount creation failed (${result.userErrors.map(error => error.code).join(", ")})`);
}
