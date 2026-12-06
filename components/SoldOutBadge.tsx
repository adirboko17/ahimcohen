export const SOLD_OUT_LABEL = "אזל מהמלאי";

export function SoldOutBadge() {
  return (
    <span className="sold-out-badge">
      <span className="sold-out-badge-icon" aria-hidden="true" />
      {SOLD_OUT_LABEL}
    </span>
  );
}
