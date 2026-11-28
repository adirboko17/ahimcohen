alter table public.ahim_newsletter_subscribers
  drop constraint ahim_newsletter_subscribers_coupon_code_check,
  add constraint ahim_newsletter_subscribers_coupon_code_check check (
    coupon_code ~ '^AHIM5-[A-F0-9]{16}$' or
    coupon_code ~ '^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$'
  );
