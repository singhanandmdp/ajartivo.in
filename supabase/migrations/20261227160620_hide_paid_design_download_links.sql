-- AJartivo security hardening: public design catalogue and account data grants.
-- Applied to Supabase project hlmyjnslyijgdrfuktun on 2026-12-27.

begin;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated;

drop view if exists public.designs_public;
drop function if exists public.get_free_design_download_link(uuid);

create or replace function private.get_free_design_download_link(p_design_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select d.download_link
  from public.designs as d
  where d.id = p_design_id
    and coalesce(d.is_free, false) = true
  limit 1;
$$;

revoke all on function private.get_free_design_download_link(uuid) from public;
grant execute on function private.get_free_design_download_link(uuid) to anon, authenticated;

create view public.designs_public
with (security_invoker = true, security_barrier = true)
as
select
  d.id,
  d.title,
  d.description,
  d.price,
  d.is_premium,
  d.created_at,
  private.get_free_design_download_link(d.id) as download_link,
  d.image_url,
  d.is_paid,
  d.tags,
  d.category,
  d.downloads,
  d.is_free,
  d.slug
from public.designs as d;

revoke select on table public.designs from anon, authenticated;
grant select (
  id, title, description, price, is_premium, created_at,
  image_url, is_paid, tags, category, downloads, is_free, slug
) on table public.designs to anon, authenticated;
grant select on table public.designs_public to anon, authenticated;

revoke select on table
  public.profiles,
  public.orders,
  public.purchases,
  public.user_subscriptions,
  public.user_usage
from anon;

commit;
