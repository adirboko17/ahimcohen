// Whole discount percentage between two prices in agorot. A selling price rounded
// to the nearest agora still counts as its intended percentage (279.90 at 15% off
// is 237.92); anything else rounds down to avoid overstating the saving.
export function wholeDiscountPercent(regular: number, selling: number) {
  if (!(regular > 0) || !(selling < regular)) return 0;
  const nearest = Math.round((regular - selling) * 100 / regular);
  if (Math.abs(regular * (100 - nearest) - selling * 100) <= 50) return nearest;
  return Math.floor((regular - selling) * 100 / regular);
}
