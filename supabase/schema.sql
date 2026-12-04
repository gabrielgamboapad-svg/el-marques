-- Esquema aplicado en el proyecto Supabase "el-marques" (migracion perfiles_y_pedidos).
-- Perfiles de clientes (se crean solos al registrarse)
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '' check (char_length(name) <= 80),
  phone text not null default '' check (char_length(phone) <= 20),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "cliente ve su perfil" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "cliente edita su perfil" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (name, phone) on public.profiles to authenticated;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name, phone)
  values (new.id,
          left(coalesce(new.raw_user_meta_data ->> 'name', ''), 80),
          left(coalesce(new.raw_user_meta_data ->> 'phone', ''), 20));
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Pedidos: el cliente solo crea pedidos 'pendiente'; la carniceria los confirma desde Supabase.
-- Los sellos salen de los pedidos confirmados, asi que no se pueden inventar desde la app.
create table public.orders (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  items jsonb not null,
  total numeric(10,2) not null check (total >= 0),
  coupon text check (char_length(coupon) <= 40),
  redeem boolean not null default false,
  status text not null default 'pendiente' check (status in ('pendiente', 'confirmado', 'cancelado')),
  created_at timestamptz not null default now()
);
create index orders_user_id_idx on public.orders (user_id);
alter table public.orders enable row level security;
create policy "cliente ve sus pedidos" on public.orders for select to authenticated using ((select auth.uid()) = user_id);
create policy "cliente crea sus pedidos" on public.orders for insert to authenticated with check ((select auth.uid()) = user_id and status = 'pendiente');
revoke all on public.orders from anon, authenticated;
grant select on public.orders to authenticated;
grant insert (items, total, coupon, redeem) on public.orders to authenticated;

-- Administradores (migraciones administradores + is_admin_fuera_de_la_api)
create table public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
create policy "admin se reconoce" on public.admins for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.admins from anon, authenticated;
grant select on public.admins to authenticated;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()));
$$;
revoke execute on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated;

-- El admin ve todos los pedidos y perfiles, y solo puede cambiar el estado de un pedido.
create policy "admin ve todos los pedidos" on public.orders for select to authenticated using ((select private.is_admin()));
create policy "admin cambia estado" on public.orders for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
grant update (status) on public.orders to authenticated;
create policy "admin ve perfiles" on public.profiles for select to authenticated using ((select private.is_admin()));

-- Dar acceso al panel a una cuenta ya registrada:
-- insert into public.admins (user_id) select id from auth.users where email = 'correo@ejemplo.com';
