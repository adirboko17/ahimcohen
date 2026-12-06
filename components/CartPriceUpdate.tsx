export function CartPriceUpdate({ pending }: { pending: boolean }) {
  return <span className="cart-price-update" role="status">
    {pending && <span>מעדכנים סכום</span>}
  </span>;
}
