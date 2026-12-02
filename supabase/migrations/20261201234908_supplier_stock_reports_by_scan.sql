alter table public.ahim_supplier_sites add column stock_scan_started_at timestamptz;
alter table public.ahim_supplier_stock_updates add column scan_started_at timestamptz;

update public.ahim_supplier_sites
set stock_scan_started_at = pull_started_at
where run_kind = 'monitor';

update public.ahim_supplier_stock_updates u
set scan_started_at = s.stock_scan_started_at
from public.ahim_supplier_sites s
where u.shop_domain = s.shop_domain and u.domain = s.domain and u.state = 'applied'
  and u.applied_at >= s.stock_scan_started_at and (s.finished_at is null or u.applied_at <= s.finished_at);

delete from public.ahim_supplier_stock_updates where state <> 'pending' and scan_started_at is null;

drop index public.ahim_supplier_applied_stock_updates;
create index ahim_supplier_stock_updates_by_scan
  on public.ahim_supplier_stock_updates (shop_domain, domain, scan_started_at, source_id, applied_at desc, id desc)
  where state = 'applied';

grant delete on public.ahim_supplier_stock_updates to service_role;

create function public.ahim_supplier_start_stock_report()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.run_kind = 'monitor' and new.state = 'queued'
    and new.pull_started_at is distinct from old.pull_started_at then
    new.stock_scan_started_at := new.pull_started_at;
    -- Pending rows are needed to recover writes that reached Shopify before verification finished.
    delete from public.ahim_supplier_stock_updates u
    where u.shop_domain = new.shop_domain and u.domain = new.domain and u.state <> 'pending';
  end if;
  return new;
end;
$$;
revoke all on function public.ahim_supplier_start_stock_report() from public, anon, authenticated;
create trigger ahim_supplier_start_stock_report before update of pull_started_at on public.ahim_supplier_sites
for each row execute function public.ahim_supplier_start_stock_report();

-- Workers already deployed without the new column can still record the current scan.
create function public.ahim_supplier_set_stock_scan()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.scan_started_at is null then
    select s.stock_scan_started_at into new.scan_started_at from public.ahim_supplier_sites s
    where s.shop_domain = new.shop_domain and s.domain = new.domain;
  end if;
  return new;
end;
$$;
revoke all on function public.ahim_supplier_set_stock_scan() from public, anon, authenticated;
create trigger ahim_supplier_set_stock_scan before insert on public.ahim_supplier_stock_updates
for each row execute function public.ahim_supplier_set_stock_scan();

create function public.ahim_supplier_prune_final_stock_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.state = 'discarded' or (new.state = 'applied' and not exists (
    select 1 from public.ahim_supplier_sites s
    where s.shop_domain = new.shop_domain and s.domain = new.domain
      and s.stock_scan_started_at = new.scan_started_at
  )) then
    delete from public.ahim_supplier_stock_updates where id = new.id;
  end if;
  return null;
end;
$$;
revoke all on function public.ahim_supplier_prune_final_stock_update() from public, anon, authenticated;
create trigger ahim_supplier_prune_final_stock_update after update of state on public.ahim_supplier_stock_updates
for each row when (old.state is distinct from new.state)
execute function public.ahim_supplier_prune_final_stock_update();

create or replace function public.ahim_supplier_stock_counts(p_shop text)
returns table (domain text, product_count bigint)
language sql stable security invoker set search_path = '' as $$
  select u.domain, count(distinct u.source_id)
  from public.ahim_supplier_sites s
  join public.ahim_supplier_stock_updates u on u.shop_domain = s.shop_domain and u.domain = s.domain
    and u.scan_started_at = s.stock_scan_started_at and u.state = 'applied'
  where s.shop_domain = p_shop and s.removed_at is null
  group by u.domain;
$$;

create function public.ahim_supplier_stock_report(p_shop text, p_domain text, p_supplier text, p_search text, p_limit integer, p_offset integer)
returns table (scan_started_at timestamptz, scanning boolean, total bigint, items jsonb)
language sql stable security invoker set search_path = '' as $$
  with scan as (
    select s.stock_scan_started_at, s.run_kind = 'monitor' and s.state in ('queued', 'running') as scanning
    from public.ahim_supplier_sites s
    where s.shop_domain = p_shop and s.domain = p_domain and s.removed_at is null
  ), events as (
    select u.id, u.source_id, u.title, u.handle, u.applied_at, u.changes
    from scan
    join public.ahim_supplier_stock_updates u on u.scan_started_at = scan.stock_scan_started_at
    where u.shop_domain = p_shop and u.domain = p_domain and u.state = 'applied'
  ), latest as (
    select distinct on (e.source_id) e.id, e.source_id, e.title, e.handle, e.applied_at
    from events e order by e.source_id, e.applied_at desc, e.id desc
  ), matches as (
    select l.*, coalesce(nullif(p.snapshot->'images'->>0, ''), nullif(p.draft_snapshot->'images'->>0, '')) as image
    from latest l
    left join public.ahim_supplier_previews p on p.shop_domain = p_shop and p.supplier = p_supplier and p.source_id = l.source_id
    where p_search = '' or strpos(lower(l.title), lower(p_search)) > 0
      or strpos(lower(p.snapshot->>'title'), lower(p_search)) > 0
      or exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(p.snapshot->'variants') = 'array'
          then p.snapshot->'variants' else '[]'::jsonb end) v
        where strpos(lower(v->>'sku'), lower(p_search)) > 0
      )
      or exists (
        select 1 from events e cross join lateral jsonb_array_elements(e.changes) c
        where e.source_id = l.source_id and strpos(lower(c->>'sku'), lower(p_search)) > 0
      )
  ), page as (
    select m.* from matches m order by m.applied_at desc, m.id desc limit p_limit offset p_offset
  )
  select scan.stock_scan_started_at, scan.scanning, (select count(*) from matches), coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'handle', p.handle,
      'image', p.image, 'applied_at', p.applied_at, 'changes', variants.changes) order by p.applied_at desc, p.id desc)
    from page p
    cross join lateral (
      select jsonb_agg(latest_change.payload order by latest_change.payload->>'variantId') as changes
      from (
        select distinct on (c->>'variantId') c as payload
        from events e cross join lateral jsonb_array_elements(e.changes) c
        where e.source_id = p.source_id
        order by c->>'variantId', e.applied_at desc, e.id desc
      ) latest_change
    ) variants
  ), '[]'::jsonb)
  from scan;
$$;
revoke all on function public.ahim_supplier_stock_report(text, text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.ahim_supplier_stock_report(text, text, text, text, integer, integer) to service_role;
