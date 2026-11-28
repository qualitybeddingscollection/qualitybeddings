-- Run in Supabase SQL Editor on an existing project to enable the expanded
-- product categories and repair product variant saving and visibility.
-- This does not recreate or delete any tables and is safe to rerun.

begin;

alter table public.products
  drop constraint if exists products_category_check;

alter table public.products
  add constraint products_category_check
  check (category in ('bedsheets', 'duvets', 'comforters', 'blankets', 'pillows', 'mattress-protectors', 'door-mats', 'toilet-mats', 'carpets', 'bathrobes', 'indoor-slippers', 'duvet-covers', 'towels'));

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

create or replace function public.admin_upsert_product(
  p_product_id uuid,
  p_name text,
  p_category text,
  p_description text,
  p_image_url text,
  p_badge text,
  p_variants jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product_id uuid := p_product_id;
  v_item jsonb;
  v_variant_id uuid;
  v_size text;
  v_seen_sizes text[] := array[]::text[];
  v_price integer;
  v_stock integer;
  v_price_numeric numeric;
  v_stock_numeric numeric;
begin
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'Administrator access is required.';
  end if;
  if char_length(trim(coalesce(p_name, ''))) not between 2 and 120
     or p_category is null
     or p_category not in ('bedsheets', 'duvets', 'comforters', 'blankets', 'pillows', 'mattress-protectors', 'door-mats', 'toilet-mats', 'carpets', 'bathrobes', 'indoor-slippers', 'duvet-covers', 'towels')
     or char_length(coalesce(p_description, '')) > 1000
     or char_length(coalesce(p_badge, '')) > 40
     or char_length(trim(coalesce(p_image_url, ''))) < 8 then
    raise exception 'Please check the product name, category, photo, and details.';
  end if;
  if p_variants is null or jsonb_typeof(p_variants) <> 'array'
     or jsonb_array_length(p_variants) not between 1 and 30 then
    raise exception 'A product needs between 1 and 30 size options.';
  end if;

  if v_product_id is null then
    insert into public.products (name, category, description, image_url, badge, created_by, is_active)
    values (trim(p_name), p_category, nullif(trim(coalesce(p_description, '')), ''), trim(p_image_url), nullif(trim(coalesce(p_badge, '')), ''), auth.uid(), true)
    returning id into v_product_id;
  else
    update public.products
    set name = trim(p_name),
        category = p_category,
        description = nullif(trim(coalesce(p_description, '')), ''),
        image_url = trim(p_image_url),
        badge = nullif(trim(coalesce(p_badge, '')), ''),
        updated_at = now()
    where id = v_product_id;
    if not found then
      raise exception 'Product not found.';
    end if;
  end if;

  delete from public.product_variants pv
  where pv.product_id = v_product_id
    and not exists (
      select 1
      from jsonb_array_elements(p_variants) as submitted(value)
      where nullif(submitted.value->>'id', '')::uuid = pv.id
    );

  for v_item in select value from jsonb_array_elements(p_variants)
  loop
    if jsonb_typeof(v_item) <> 'object'
       or not (v_item ? 'size')
       or not (v_item ? 'price_ksh')
       or not (v_item ? 'stock') then
      raise exception 'A size option is missing required details.';
    end if;
    v_size := trim(v_item->>'size');
    if v_size is null or char_length(v_size) not between 1 and 40 or lower(v_size) = any(v_seen_sizes) then
      raise exception 'Size names must be unique and between 1 and 40 characters.';
    end if;
    if (v_item->>'price_ksh') !~ '^[1-9][0-9]*$'
       or (v_item->>'stock') !~ '^(0|[1-9][0-9]*)$' then
      raise exception 'Prices and stock must be whole numbers; prices must be greater than zero.';
    end if;
    v_price_numeric := (v_item->>'price_ksh')::numeric;
    v_stock_numeric := (v_item->>'stock')::numeric;
    if v_price_numeric > 2147483647 or v_stock_numeric > 2147483647 then
      raise exception 'Price or stock amount is too large.';
    end if;
    v_price := v_price_numeric::integer;
    v_stock := v_stock_numeric::integer;
    v_seen_sizes := array_append(v_seen_sizes, lower(v_size));
    v_variant_id := nullif(v_item->>'id', '')::uuid;
    if v_variant_id is null then
      insert into public.product_variants (product_id, size, price_ksh, stock, is_available)
      values (v_product_id, v_size, v_price, v_stock, v_stock > 0);
    else
      update public.product_variants
      set size = v_size, price_ksh = v_price, stock = v_stock, is_available = v_stock > 0
      where id = v_variant_id and product_id = v_product_id;
      if not found then
        raise exception 'A size option does not belong to this product.';
      end if;
    end if;
  end loop;

  return v_product_id;
end;
$$;

revoke all on function public.admin_upsert_product(uuid, text, text, text, text, text, jsonb) from public;
grant execute on function public.admin_upsert_product(uuid, text, text, text, text, text, jsonb) to authenticated;

update public.product_variants
set is_available = stock > 0
where is_available is distinct from (stock > 0);

commit;
