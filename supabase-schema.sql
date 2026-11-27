create extension if not exists pgcrypto;

create type public.app_role as enum ('admin', 'customer');
create type public.order_status as enum ('pending', 'confirmed', 'dispatched', 'delivered', 'cancelled');

create table public.user_roles (
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.app_role not null default 'customer',
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);

create or replace function public.has_role(check_user_id uuid, check_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles
    where user_id = check_user_id and role = check_role
  );
$$;

revoke all on function public.has_role(uuid, public.app_role) from public;
grant execute on function public.has_role(uuid, public.app_role) to authenticated;

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  category text not null check (category in ('bedsheets', 'duvets', 'comforters', 'blankets', 'pillows', 'mattress-protectors')),
  description text check (description is null or char_length(description) <= 1000),
  image_url text not null,
  badge text check (badge is null or char_length(badge) <= 40),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  size text not null check (char_length(size) between 1 and 40),
  price_ksh integer not null check (price_ksh > 0),
  stock integer not null default 0 check (stock >= 0),
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  constraint product_variants_product_id_size_key unique (product_id, size) deferrable initially deferred
);

create table public.favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

create table public.saved_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null default 'Delivery',
  recipient_name text not null check (char_length(recipient_name) between 1 and 100),
  phone text not null check (char_length(phone) between 5 and 25),
  address_line text not null check (char_length(address_line) between 1 and 240),
  area text not null check (char_length(area) between 1 and 100),
  county text not null check (char_length(county) between 1 and 100),
  created_at timestamptz not null default now()
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text generated always as ('QBC-' || upper(substr(replace(id::text, '-', ''), 1, 8))) stored unique,
  customer_id uuid not null references auth.users(id) on delete restrict,
  recipient_name text not null check (char_length(recipient_name) between 1 and 100),
  phone text not null check (char_length(phone) between 5 and 25),
  address_line text not null check (char_length(address_line) between 1 and 240),
  area text not null check (char_length(area) between 1 and 100),
  county text not null check (char_length(county) between 1 and 100),
  notes text check (notes is null or char_length(notes) <= 500),
  payment_method text not null default 'cash_on_delivery' check (payment_method = 'cash_on_delivery'),
  status public.order_status not null default 'pending',
  total_ksh integer not null default 0 check (total_ksh >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  variant_id uuid references public.product_variants(id) on delete set null,
  product_name text not null,
  size text not null,
  unit_price_ksh integer not null check (unit_price_ksh > 0),
  quantity integer not null check (quantity > 0),
  created_at timestamptz not null default now()
);

create table public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (char_length(email) between 3 and 254),
  message text not null check (char_length(message) between 1 and 2000),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index product_variants_product_id_idx on public.product_variants(product_id);
create index orders_customer_id_created_at_idx on public.orders(customer_id, created_at desc);
create index order_items_order_id_idx on public.order_items(order_id);
create index saved_addresses_user_id_created_at_idx on public.saved_addresses(user_id, created_at desc);

alter table public.user_roles enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;
alter table public.favorites enable row level security;
alter table public.saved_addresses enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.contact_messages enable row level security;

create policy "Users can read their own role" on public.user_roles
  for select to authenticated using (user_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'));
create policy "Admins can manage roles" on public.user_roles
  for all to authenticated using (public.has_role((select auth.uid()), 'admin')) with check (public.has_role((select auth.uid()), 'admin'));

create policy "Anyone can view active products" on public.products
  for select to anon, authenticated using (is_active);
create policy "Admins can manage products" on public.products
  for all to authenticated using (public.has_role((select auth.uid()), 'admin')) with check (public.has_role((select auth.uid()), 'admin'));

create policy "Anyone can view available variants of active products" on public.product_variants
  for select to anon, authenticated using (is_available and exists (
    select 1 from public.products p where p.id = product_id and p.is_active
  ));
create policy "Admins can manage variants" on public.product_variants
  for all to authenticated using (public.has_role((select auth.uid()), 'admin')) with check (public.has_role((select auth.uid()), 'admin'));

create policy "Users manage their own favorites" on public.favorites
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Users manage their own addresses" on public.saved_addresses
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "Customers and admins can read orders" on public.orders
  for select to authenticated using (customer_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin'));
create policy "Customers and admins can read order items" on public.order_items
  for select to authenticated using (
    exists (select 1 from public.orders o where o.id = order_id and (o.customer_id = (select auth.uid()) or public.has_role((select auth.uid()), 'admin')))
  );

create policy "Anyone may submit a contact message" on public.contact_messages
  for insert to anon, authenticated with check (user_id is null or user_id = (select auth.uid()));
create policy "Admins can read contact messages" on public.contact_messages
  for select to authenticated using (public.has_role((select auth.uid()), 'admin'));
create policy "Admins can update contact messages" on public.contact_messages
  for update to authenticated using (public.has_role((select auth.uid()), 'admin')) with check (public.has_role((select auth.uid()), 'admin'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "Anyone can view product images" on storage.objects
  for select to anon, authenticated using (bucket_id = 'product-images');
create policy "Admins can upload product images" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.has_role((select auth.uid()), 'admin')
  );
create policy "Admins can update product images" on storage.objects
  for update to authenticated using (
    bucket_id = 'product-images' and public.has_role((select auth.uid()), 'admin')
  ) with check (
    bucket_id = 'product-images' and public.has_role((select auth.uid()), 'admin')
  );
create policy "Admins can delete product images" on storage.objects
  for delete to authenticated using (
    bucket_id = 'product-images' and public.has_role((select auth.uid()), 'admin')
  );

create or replace function public.place_cod_order(
  p_recipient_name text,
  p_phone text,
  p_address_line text,
  p_area text,
  p_county text,
  p_notes text,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid := auth.uid();
  v_order_id uuid;
  v_item jsonb;
  v_variant public.product_variants%rowtype;
  v_quantity integer;
  v_total integer := 0;
begin
  if v_customer_id is null then
    raise exception 'Sign in is required to place an order.';
  end if;
  if char_length(trim(p_phone)) not between 5 and 25
     or char_length(trim(p_recipient_name)) not between 1 and 100
     or char_length(trim(p_address_line)) not between 1 and 240
     or char_length(trim(p_area)) not between 1 and 100
     or char_length(trim(p_county)) not between 1 and 100
     or (p_notes is not null and char_length(p_notes) > 500) then
    raise exception 'Please check the delivery details and try again.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Your bag is empty or contains too many items.';
  end if;
  if jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'Your bag is empty or contains too many items.';
  end if;

  insert into public.orders (customer_id, recipient_name, phone, address_line, area, county, notes)
  values (v_customer_id, trim(p_recipient_name), trim(p_phone), trim(p_address_line), trim(p_area), trim(p_county), nullif(trim(coalesce(p_notes, '')), ''))
  returning id into v_order_id;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if not (v_item ? 'variant_id') or not (v_item ? 'quantity') then
      raise exception 'An item in your bag is invalid.';
    end if;
    if (v_item->>'quantity') !~ '^[1-9][0-9]*$' then
      raise exception 'An item quantity is invalid.';
    end if;
    v_quantity := (v_item->>'quantity')::integer;
    if v_quantity > 99 then
      raise exception 'An item quantity is too large.';
    end if;
    select pv.* into v_variant
    from public.product_variants pv
    join public.products p on p.id = pv.product_id
    where pv.id = (v_item->>'variant_id')::uuid and p.is_active and pv.is_available
    for update of pv;
    if not found or v_variant.stock < v_quantity then
      raise exception 'A selected size is out of stock. Please review your bag.';
    end if;
    insert into public.order_items (order_id, variant_id, product_name, size, unit_price_ksh, quantity)
    select v_order_id, v_variant.id, p.name, v_variant.size, v_variant.price_ksh, v_quantity
    from public.products p where p.id = v_variant.product_id;
    v_total := v_total + (v_variant.price_ksh * v_quantity);
    update public.product_variants set stock = stock - v_quantity, is_available = (stock - v_quantity) > 0
    where id = v_variant.id;
  end loop;

  update public.orders set total_ksh = v_total where id = v_order_id;
  return v_order_id;
end;
$$;

revoke all on function public.place_cod_order(text, text, text, text, text, text, jsonb) from public;
grant execute on function public.place_cod_order(text, text, text, text, text, text, jsonb) to authenticated;

create or replace function public.admin_update_order_status(p_order_id uuid, p_status public.order_status)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current_status public.order_status;
  v_item record;
begin
  if p_status is null then
    raise exception 'An order status is required.';
  end if;
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'Administrator access is required.';
  end if;
  select status into v_current_status
  from public.orders
  where id = p_order_id
  for update;
  if not found then
    raise exception 'Order not found.';
  end if;
  if v_current_status = 'cancelled' and p_status <> 'cancelled' then
    raise exception 'A cancelled order cannot be reopened.';
  end if;
  if v_current_status <> 'cancelled' and p_status = 'cancelled' then
    for v_item in select variant_id, quantity from public.order_items where order_id = p_order_id
    loop
      if v_item.variant_id is not null then
        update public.product_variants
        set stock = stock + v_item.quantity, is_available = true
        where id = v_item.variant_id;
      end if;
    end loop;
  end if;
  update public.orders set status = p_status, updated_at = now() where id = p_order_id;
end;
$$;

revoke all on function public.admin_update_order_status(uuid, public.order_status) from public;
grant execute on function public.admin_update_order_status(uuid, public.order_status) to authenticated;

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
     or p_category not in ('bedsheets', 'duvets', 'comforters', 'blankets', 'pillows', 'mattress-protectors')
     or char_length(coalesce(p_description, '')) > 1000
     or char_length(coalesce(p_badge, '')) > 40
     or char_length(trim(coalesce(p_image_url, ''))) < 8 then
    raise exception 'Please check the product name, category, photo, and details.';
  end if;
  if p_variants is null or jsonb_typeof(p_variants) <> 'array' then
    raise exception 'A product needs between 1 and 30 size options.';
  end if;
  if jsonb_array_length(p_variants) not between 1 and 30 then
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

  delete from public.product_variants pv
  where pv.product_id = v_product_id
    and not exists (
      select 1
      from jsonb_array_elements(p_variants) as submitted(value)
      where nullif(submitted.value->>'id', '')::uuid = pv.id
    );
  return v_product_id;
end;
$$;

revoke all on function public.admin_upsert_product(uuid, text, text, text, text, text, jsonb) from public;
grant execute on function public.admin_upsert_product(uuid, text, text, text, text, text, jsonb) to authenticated;

grant usage on schema public to anon, authenticated;
grant select on public.products, public.product_variants to anon, authenticated;
revoke select on public.product_variants from anon;
grant select (id, product_id, size, price_ksh, is_available) on public.product_variants to anon;
grant select, insert, delete on public.favorites to authenticated;
grant select, insert, delete on public.saved_addresses to authenticated;
grant select on public.orders, public.order_items to authenticated;
grant insert, select on public.contact_messages to anon, authenticated;
grant update on public.contact_messages to authenticated;
grant select, insert, update, delete on public.products, public.product_variants to authenticated;
grant select, insert, update, delete on public.user_roles to authenticated;

-- After the first customer account is created, promote it from the Supabase SQL editor:
-- insert into public.user_roles (user_id, role)
-- select id, 'admin'::public.app_role from auth.users where email = 'YOUR_ADMIN_EMAIL';
