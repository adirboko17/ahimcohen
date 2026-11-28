create table public.ahim_newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  shop_domain text not null,
  email text not null check (email = lower(email) and char_length(email) between 3 and 254),
  consent_text text not null,
  created_at timestamptz not null default now(),
  consented_at timestamptz not null default now(),
  unsubscribed_at timestamptz,
  coupon_code text not null check (coupon_code ~ '^AHIM5-[A-F0-9]{16}$'),
  coupon_ready_at timestamptz,
  coupon_sent_at timestamptz,
  unsubscribe_token uuid not null unique default gen_random_uuid(),
  unique (shop_domain, email),
  unique (shop_domain, coupon_code),
  check (coupon_sent_at is null or coupon_ready_at is not null)
);
create index ahim_newsletter_subscribers_recent
  on public.ahim_newsletter_subscribers (shop_domain, consented_at desc, id desc);
alter table public.ahim_newsletter_subscribers enable row level security;
revoke all on table public.ahim_newsletter_subscribers from public, anon, authenticated;
grant select, insert, update on table public.ahim_newsletter_subscribers to service_role;

create function public.ahim_subscribe_newsletter(p_shop text, p_email text, p_consent text, p_code text)
returns setof public.ahim_newsletter_subscribers
language sql volatile security invoker set search_path = '' as $$
  insert into public.ahim_newsletter_subscribers as subscriber (shop_domain, email, consent_text, coupon_code)
  values (p_shop, p_email, p_consent, p_code)
  on conflict (shop_domain, email) do update set
    consented_at = case when subscriber.unsubscribed_at is not null then now() else subscriber.consented_at end,
    consent_text = case when subscriber.unsubscribed_at is not null then excluded.consent_text else subscriber.consent_text end,
    unsubscribed_at = null
  returning subscriber.*;
$$;
revoke all on function public.ahim_subscribe_newsletter(text, text, text, text) from public, anon, authenticated;
grant execute on function public.ahim_subscribe_newsletter(text, text, text, text) to service_role;

create table public.ahim_admin_emails (
  id uuid primary key default gen_random_uuid(),
  shop_domain text not null,
  kind text not null check (kind in ('quote', 'supplier-digest')),
  reference text not null,
  payload jsonb,
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (shop_domain, kind, reference),
  check (
    (kind = 'quote' and payload is null and reference ~ '^[0-9a-f]{64}$') or
    (kind = 'supplier-digest' and payload is not null and jsonb_typeof(payload) = 'object')
  )
);
create index ahim_admin_emails_due on public.ahim_admin_emails (shop_domain, available_at, id) where sent_at is null;
alter table public.ahim_admin_emails enable row level security;
revoke all on table public.ahim_admin_emails from public, anon, authenticated;
grant select, insert, update on table public.ahim_admin_emails to service_role;

create function public.ahim_claim_admin_emails(p_shop text, p_quote text default null)
returns setof public.ahim_admin_emails
language sql volatile security invoker set search_path = '' as $$
  with due as (
    select e.id from public.ahim_admin_emails e
    where e.shop_domain = p_shop and e.sent_at is null and e.available_at <= now()
      and (p_quote is null or (e.kind = 'quote' and e.reference = p_quote))
    order by e.available_at, e.id
    limit 3 for update skip locked
  )
  update public.ahim_admin_emails e
  set attempts = e.attempts + 1,
      available_at = now() + least(120, 5 * power(2, least(e.attempts, 5))::integer) * interval '1 minute'
  from due where e.id = due.id
  returning e.*;
$$;
revoke all on function public.ahim_claim_admin_emails(text, text) from public, anon, authenticated;
grant execute on function public.ahim_claim_admin_emails(text, text) to service_role;

alter table public.ahim_supplier_runners add column admin_email_enabled boolean not null default false;
alter table public.ahim_supplier_previews add column first_detected_at timestamptz;
create index ahim_supplier_first_detections
  on public.ahim_supplier_previews (shop_domain, supplier, first_detected_at) where first_detected_at is not null;

create function public.ahim_record_supplier_detection() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.review_state = 'pending' then
    new.first_detected_at = now();
  end if;
  return new;
end;
$$;
revoke all on function public.ahim_record_supplier_detection() from public, anon, authenticated;
create trigger ahim_record_supplier_detection before insert on public.ahim_supplier_previews
for each row execute function public.ahim_record_supplier_detection();

create function public.ahim_queue_supplier_digests(p_now timestamptz) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  local_now timestamp := p_now at time zone 'Asia/Jerusalem';
  report_date date := local_now::date;
  report_end timestamp := report_date + time '18:00';
  week_start timestamptz := (report_end - interval '7 days') at time zone 'Asia/Jerusalem';
  week_end timestamptz := report_end at time zone 'Asia/Jerusalem';
begin
  if extract(isodow from local_now) <> 4 or local_now < report_end then
    return;
  end if;

  insert into public.ahim_admin_emails (shop_domain, kind, reference, payload)
  select r.shop_domain, 'supplier-digest', to_char(report_date, 'YYYY-MM-DD'),
    jsonb_build_object('start', week_start, 'end', week_end, 'scanned', d.scanned, 'suppliers', d.suppliers)
  from public.ahim_supplier_runners r
  cross join lateral (
    select count(*) filter (where s.last_monitor_ok >= week_start and s.last_monitor_ok < week_end) as scanned,
      coalesce(jsonb_agg(jsonb_build_object('domain', s.domain, 'discovered', p.discovered, 'pending', p.pending)
        order by p.pending desc, p.discovered desc, s.domain) filter (where p.discovered > 0 or p.pending > 0), '[]'::jsonb) as suppliers
    from public.ahim_supplier_sites s
    cross join lateral (
      select count(*) filter (where x.first_detected_at >= week_start and x.first_detected_at < week_end) as discovered,
        count(*) filter (where x.review_state = 'pending' and x.shopify_product_id is null) as pending
      from public.ahim_supplier_previews x
      where x.shop_domain = s.shop_domain and x.supplier = case when s.domain = 'redback.co.il' then 'redback' else s.domain end
        and ((x.first_detected_at >= week_start and x.first_detected_at < week_end)
          or (x.review_state = 'pending' and x.shopify_product_id is null))
    ) p
    where s.shop_domain = r.shop_domain and s.removed_at is null
  ) d
  where r.admin_email_enabled and not exists (
    select 1 from public.ahim_admin_emails e
    where e.shop_domain = r.shop_domain and e.kind = 'supplier-digest' and e.reference = to_char(report_date, 'YYYY-MM-DD')
  )
  on conflict (shop_domain, kind, reference) do nothing;
end;
$$;
revoke all on function public.ahim_queue_supplier_digests(timestamptz) from public, anon, authenticated;

-- The existing supplier worker uses a single-use token for each wake, including email-only wakes.
select cron.schedule('ahim-wake-supplier-workers', '* * * * *', $job$
  select public.ahim_queue_supplier_digests(now());
  with due as materialized (
    select r.shop_domain, gen_random_uuid()::text as token from public.ahim_supplier_runners r
    where (r.expires_at is null or r.expires_at < now()) and (
      exists (select 1 from public.ahim_supplier_sites s where s.shop_domain = r.shop_domain
        and s.removed_at is null and s.state in ('queued', 'running') and (s.lease_until is null or s.lease_until < now()))
      or exists (select 1 from public.ahim_supplier_imports i where i.shop_domain = r.shop_domain
        and i.state in ('queued', 'running') and i.available_at <= now())
      or (r.admin_email_enabled and exists (select 1 from public.ahim_admin_emails e
        where e.shop_domain = r.shop_domain and e.sent_at is null and e.available_at <= now()))
    )
  ), issued as (
    update public.ahim_supplier_runners r set token_hash = encode(sha256(convert_to(d.token, 'UTF8')), 'hex'),
      expires_at = now() + interval '90 seconds' from due d where r.shop_domain = d.shop_domain
    returning r.endpoint, d.token
  )
  select net.http_post(url := endpoint, headers := jsonb_build_object('Authorization', 'Bearer ' || token),
    body := '{}'::jsonb, timeout_milliseconds := 280000) from issued;
$job$);
