-- Run once in Supabase SQL Editor to repair existing product stock visibility.
-- Availability in this store is derived from stock: positive stock is sellable.

begin;

create or replace function public.sync_product_variant_availability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.is_available := new.stock > 0;
  return new;
end;
$$;

drop trigger if exists product_variants_sync_availability on public.product_variants;

create trigger product_variants_sync_availability
  before insert or update of stock on public.product_variants
  for each row execute function public.sync_product_variant_availability();

update public.product_variants
set is_available = stock > 0
where is_available is distinct from (stock > 0);

commit;
