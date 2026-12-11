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

-- ===================== Inventario (migracion inventario) =====================
-- Catalogo de productos. "clave" es el id que usa la app (carrito y fotos en assets/cortes/<clave>.jpg).
-- No se borran: se suspenden (activo = false) para no perder su historial de movimientos.
create table public.productos (
  idproducto bigint generated always as identity primary key,
  clave text not null unique check (clave ~ '^[a-z0-9-]{2,40}$'),
  nombre text not null check (char_length(nombre) between 2 and 60),
  categoria text not null check (char_length(categoria) between 2 and 60),
  precio numeric(10,2) not null check (precio >= 0),
  unidad text not null check (unidad in ('kg', 'pz')),
  activo boolean not null default true,
  creado timestamptz not null default now()
);
-- (Se cargaron los 15 productos del menu: idproducto 1 = Arrachera ... 15 = Sazonador.)
alter table public.productos enable row level security;
create policy "catalogo publico" on public.productos for select to anon, authenticated using (activo);
create policy "admin ve todos los productos" on public.productos for select to authenticated using ((select private.is_admin()));
create policy "admin agrega productos" on public.productos for insert to authenticated with check ((select private.is_admin()));
create policy "admin modifica productos" on public.productos for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
revoke all on public.productos from anon, authenticated;
grant select on public.productos to anon, authenticated;
grant insert (clave, nombre, categoria, precio, unidad, activo) on public.productos to authenticated;
grant update (nombre, categoria, precio, unidad, activo) on public.productos to authenticated;

-- Movimientos (formato: idproducto, tipodemovimiento, cantidad). Historial: no se editan ni borran.
create table public.movimientos (
  idmovimiento bigint generated always as identity primary key,
  idproducto bigint not null references public.productos (idproducto),
  tipodemovimiento text not null check (tipodemovimiento in ('Entrada', 'Salida')),
  cantidad numeric(12,3) not null check (cantidad > 0),
  nota text check (char_length(nota) <= 120),
  usuario uuid default auth.uid() references auth.users (id) on delete set null,
  fecha timestamptz not null default now()
);
create index movimientos_idproducto_idx on public.movimientos (idproducto);
create index movimientos_usuario_idx on public.movimientos (usuario);
alter table public.movimientos enable row level security;
create policy "admin ve movimientos" on public.movimientos for select to authenticated using ((select private.is_admin()));
create policy "admin registra movimientos" on public.movimientos for insert to authenticated with check ((select private.is_admin()));
revoke all on public.movimientos from anon, authenticated;
grant select on public.movimientos to authenticated;
grant insert (idproducto, tipodemovimiento, cantidad, nota) on public.movimientos to authenticated;

-- No permite sacar mas de lo que hay (bloquea la fila del producto para evitar dos salidas a la vez).
create or replace function private.validar_salida()
returns trigger language plpgsql security definer set search_path = '' as $$
declare actual numeric;
begin
  if new.tipodemovimiento = 'Salida' then
    perform 1 from public.productos where idproducto = new.idproducto for update;
    select coalesce(sum(case tipodemovimiento when 'Entrada' then cantidad else -cantidad end), 0)
      into actual from public.movimientos where idproducto = new.idproducto;
    if actual < new.cantidad then
      raise exception 'Existencia insuficiente: hay %, se quieren sacar %', actual, new.cantidad using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke execute on function private.validar_salida() from public, anon, authenticated;
create trigger validar_salida before insert on public.movimientos
  for each row execute function private.validar_salida();

-- CONSULTA DE EXISTENCIAS ACTUALES: entradas - salidas por producto.
create view public.existencias with (security_invoker = true) as
select p.idproducto, p.clave, p.nombre, p.unidad, p.activo,
       coalesce(sum(case m.tipodemovimiento when 'Entrada' then m.cantidad else -m.cantidad end), 0) as existencia
from public.productos p
left join public.movimientos m on m.idproducto = p.idproducto
group by p.idproducto;
revoke all on public.existencias from anon, authenticated;
grant select on public.existencias to authenticated;
-- Uso:  select idproducto, nombre, existencia, unidad from public.existencias order by idproducto;

-- ============ Salida automatica al confirmar pedido (migracion salida_por_pedido_confirmado) ============
-- validar_salida ahora incluye el nombre del producto en el mensaje:
create or replace function private.validar_salida()
returns trigger language plpgsql security definer set search_path = '' as $$
declare actual numeric; prod text;
begin
  if new.tipodemovimiento = 'Salida' then
    select nombre into prod from public.productos where idproducto = new.idproducto for update;
    select coalesce(sum(case tipodemovimiento when 'Entrada' then cantidad else -cantidad end), 0)
      into actual from public.movimientos where idproducto = new.idproducto;
    if actual < new.cantidad then
      raise exception 'Existencia insuficiente de %: hay %, se quieren sacar %', prod, actual, new.cantidad using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

-- Al confirmar un pedido se registra una Salida por cada corte; si un pedido confirmado se cancela
-- o regresa a pendiente, se devuelve con una Entrada. Si no alcanza la existencia, no se confirma.
create or replace function private.inventario_por_pedido()
returns trigger language plpgsql security definer set search_path = '' as $$
declare it jsonb; pid bigint; qty numeric;
begin
  if new.status = old.status or (new.status <> 'confirmado' and old.status <> 'confirmado') then
    return new;
  end if;
  for it in select value from jsonb_array_elements(new.items) loop
    select idproducto into pid from public.productos where clave = it ->> 'id';
    qty := case when (it ->> 'qty') ~ '^[0-9]+(\.[0-9]+)?$' then (it ->> 'qty')::numeric end;
    continue when pid is null or qty is null or qty <= 0;
    insert into public.movimientos (idproducto, tipodemovimiento, cantidad, nota, usuario)
    values (pid,
            case when new.status = 'confirmado' then 'Salida' else 'Entrada' end,
            round(qty, 3),
            case when new.status = 'confirmado' then 'Pedido #' || new.id else 'Devolución pedido #' || new.id || ' (' || new.status || ')' end,
            auth.uid());
  end loop;
  return new;
end $$;
revoke execute on function private.inventario_por_pedido() from public, anon, authenticated;
create trigger inventario_por_pedido after update of status on public.orders
  for each row execute function private.inventario_por_pedido();

-- ============ Existencia visible en la tienda (migracion existencia_publica) ============
-- La tienda lee productos.existencia (publica) sin ver los movimientos (solo admin). La mantiene un trigger.
alter table public.productos add column existencia numeric(12,3) not null default 0 check (existencia >= 0);
create or replace function private.actualizar_existencia()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.productos
     set existencia = existencia + case new.tipodemovimiento when 'Entrada' then new.cantidad else -new.cantidad end
   where idproducto = new.idproducto;
  return new;
end $$;
revoke execute on function private.actualizar_existencia() from public, anon, authenticated;
create trigger actualizar_existencia after insert on public.movimientos
  for each row execute function private.actualizar_existencia();

-- ============ Pedidos sin cuenta (migracion pedidos_de_invitado) ============
alter table public.orders alter column user_id drop not null;
alter table public.orders add column guest_name text check (char_length(guest_name) between 2 and 80);
alter table public.orders add column guest_phone text check (guest_phone ~ '^[0-9]{10}$');
alter table public.orders add column codigo text unique check (codigo ~ '^[A-Z0-9-]{4,20}$');
alter table public.orders add constraint orders_items_limit check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 40);
alter table public.orders add constraint orders_guest_or_user check (user_id is not null or (guest_name is not null and guest_phone is not null and codigo is not null));
-- ponytail: cualquiera puede crear pedidos 'pendiente' sin cuenta (sin limite de frecuencia); el admin cancela los falsos.
create policy "invitado crea pedido" on public.orders for insert to anon
  with check (user_id is null and status = 'pendiente' and redeem = false
              and guest_name is not null and guest_phone is not null and codigo is not null);
grant insert (items, total, coupon, guest_name, guest_phone, codigo) on public.orders to anon;

-- ============ Estado entregado y seguimiento (migracion estado_entregado) ============
alter table public.orders drop constraint orders_status_check;
alter table public.orders add constraint orders_status_check check (status in ('pendiente', 'confirmado', 'entregado', 'cancelado'));
alter table public.orders add column status_at timestamptz not null default now();
create or replace function private.marcar_cambio_estado()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status then new.status_at := now(); end if;
  return new;
end $$;
revoke execute on function private.marcar_cambio_estado() from public, anon, authenticated;
create trigger marcar_cambio_estado before update of status on public.orders
  for each row execute function private.marcar_cambio_estado();
-- inventario_por_pedido: "confirmado" y "entregado" tienen la carne apartada; moverse entre ellos no toca inventario.
create or replace function private.inventario_por_pedido()
returns trigger language plpgsql security definer set search_path = '' as $$
declare it jsonb; pid bigint; qty numeric;
        antes boolean := old.status in ('confirmado', 'entregado');
        ahora boolean := new.status in ('confirmado', 'entregado');
begin
  if antes = ahora then return new; end if;
  for it in select value from jsonb_array_elements(new.items) loop
    select idproducto into pid from public.productos where clave = it ->> 'id';
    qty := case when (it ->> 'qty') ~ '^[0-9]+(\.[0-9]+)?$' then (it ->> 'qty')::numeric end;
    continue when pid is null or qty is null or qty <= 0;
    insert into public.movimientos (idproducto, tipodemovimiento, cantidad, nota, usuario)
    values (pid, case when ahora then 'Salida' else 'Entrada' end, round(qty, 3),
            case when ahora then 'Pedido #' || new.id else 'Devolución pedido #' || new.id || ' (' || new.status || ')' end,
            auth.uid());
  end loop;
  return new;
end $$;

-- ============ Revisión, pruebas y cupones (migracion revision_pruebas_cupones) ============
-- Pedidos: es_prueba (no cuenta en sellos ni inventario), posible_prueba (aviso al admin), direccion, nota,
-- subtotal/descuento y estado 'revision'. Los 4 pedidos existentes quedaron con posible_prueba = true.
alter table public.orders add column es_prueba boolean not null default false;
alter table public.orders add column posible_prueba boolean not null default false;
alter table public.orders add column direccion text check (char_length(direccion) <= 200);
alter table public.orders add column nota text check (char_length(nota) <= 300);
alter table public.orders add column subtotal numeric(10,2) check (subtotal >= 0);
alter table public.orders add column descuento numeric(10,2) not null default 0 check (descuento >= 0);
alter table public.orders drop constraint orders_status_check;
alter table public.orders add constraint orders_status_check check (status in ('pendiente', 'revision', 'confirmado', 'entregado', 'cancelado'));
grant insert (direccion, nota, subtotal) on public.orders to anon, authenticated;
grant update (es_prueba, posible_prueba) on public.orders to authenticated;

-- Cupones: codigo unico generado por la app; porcentaje (10) y vigencia (7 dias, fin de dia CDMX) los pone la BD.
create table public.cupones (
  codigo text primary key check (codigo ~ '^MARQUES-[A-Z0-9]{4,8}$'),
  pct int not null default 10 check (pct = 10),
  creado timestamptz not null default now(),
  vence timestamptz not null default ((date_trunc('day', now() at time zone 'America/Mexico_City') + interval '8 days' - interval '1 second') at time zone 'America/Mexico_City'),
  check (vence <= creado + interval '8 days')
);
-- RLS: cualquiera registra (insert codigo); solo admin lee. orders.coupon -> cupones (FK not valid por el cupon viejo del #10).
-- Indice unico parcial: un cupon solo en un pedido no cancelado. Trigger preparar_pedido (BEFORE INSERT):
-- valida cupon (existe, no vencido, no usado) y calcula descuento y total = subtotal - descuento.

-- Productos: minimo (alerta "Bajo minimo").
alter table public.productos add column minimo numeric(12,3) not null default 0 check (minimo >= 0);

-- Movimientos: motivo (normal/pedido/devolucion/ajuste; ajuste exige nota), idpedido, y marca de auditoria
-- (normal/prueba/reversado/revision) con marca_nota, marcado_por y marcado_at. Nunca se borran.
-- La existencia cuenta solo marca normal o revision (trigger actualizar_existencia recalcula; vista existencias filtra).
-- inventario_por_pedido: idempotente (compara lo que ya salio por el pedido contra lo que debe estar fuera),
-- ignora pedidos de prueba y, al marcar un pedido como prueba, marca sus movimientos como 'prueba'.
-- validar_salida: "Inventario insuficiente de X: se solicitan N kg y solo hay M kg disponibles".
-- Datos: movimientos 29, 30, 34 y 35 (pares del pedido #10 que se anulan) marcados como 'reversado'.
-- Texto completo de la migracion: Supabase -> Database -> Migrations -> revision_pruebas_cupones.

-- ============ Registro de acciones de pruebas (migracion auditoria_pruebas) ============
-- public.auditoria(id, fecha, usuario, accion, idpedido, detalle jsonb): solo lectura para admins; nadie la edita ni borra.
-- Trigger auditar_pedido (AFTER UPDATE OF es_prueba, posible_prueba; corre antes que inventario_por_pedido):
--   marcar_prueba    -> detalle.inventario_restaurado = [{producto, cantidad, unidad}]
--   desmarcar_prueba -> detalle.inventario_descontado = [{producto, cantidad, unidad}]
--   verificado_real  -> el admin quito el aviso "por verificar" (el pedido no cambia de estado)
-- Solo un admin puede cambiar es_prueba / posible_prueba (RLS "admin cambia estado"; clientes: 0 filas, sin cuenta: sin permiso).

-- ============ Limpieza (migracion limpieza_pedidos_de_prueba) ============
-- Respaldo en private.respaldo_orders_20261205 (4 pedidos) y private.respaldo_movimientos_20261205 (6 movimientos);
-- luego se borraron todos los pedidos y movimientos de prueba, existencias en 0 y numeracion desde 1.
-- La seccion "Pruebas" se quito del Panel; las columnas es_prueba / posible_prueba y la tabla auditoria siguen disponibles.

-- ============ Etapas 1-5 (migraciones etapas_movimientos_estados_registro, cupones_por_cliente_ajustes_precios,
--              seguimiento_invitado_y_estado_cupon) · 2026-12-05 ============
-- Texto completo en supabase_migrations.schema_migrations. Resumen:
-- movimientos: motivo in (normal, inicial, venta, pedido, devolucion, merma, ajuste);
--   nota obligatoria (>= 3 letras) en ajuste y merma; inicial/devolucion solo Entrada, venta/merma solo Salida.
-- orders: trigger validar_estado (BEFORE UPDATE OF status) solo permite
--   pendiente -> revision|confirmado|cancelado, revision -> pendiente|confirmado|cancelado,
--   confirmado -> entregado|pendiente|cancelado, entregado -> confirmado, cancelado -> pendiente.
-- orders: trigger auditar_estado registra cada cambio de estado en auditoria ({de, a}, usuario, fecha).
-- orders: preparar_pedido recalcula precios con el catalogo (ignora precios del navegador), rechaza productos
--   suspendidos, aplica la compra minima de ajustes, y el cupon: existe, no vencido, no usado, del mismo cliente
--   (cupones.user_id) y con su compra minima (cupones.minimo).
-- orders: authenticated puede mandar codigo (unico) -> el mismo codigo dos veces no crea dos pedidos.
-- cupones: user_id default auth.uid(), minimo; politica "cliente ve sus cupones".
-- ajustes (1 fila): horarios, zona_entrega, costo_envio, compra_minima, metodos_pago, tiempo_preparacion;
--   lectura publica, edita solo admin; cambios de ajustes y de productos se registran en auditoria
--   (cambio_ajustes / cambio_producto con {campo: {de, a}}).
-- funciones publicas: pedidos_invitado(codigos[], telefono) (seguimiento sin cuenta, requiere codigo + WhatsApp)
--   y estado_cupon(codigo).

-- ============ Venta por pieza, 7 sellos y cuenta obligatoria (migraciones piezas_siete_sellos_cuenta_obligatoria,
--              sellos_por_numero_de_pedido, inventario_suma_por_producto) ============
-- productos.pesos numeric(6,3)[]: pesos de pieza en kg (max 12, entre 0.05 y 10). Inventario sigue en kg.
-- orders: ya no hay pedidos de invitado nuevos (se quito la politica y el insert de anon; los viejos se conservan).
-- preparar_pedido: cada renglon trae piezas (1-50) y peso (uno de productos.pesos); qty = piezas x peso (kg);
--   cada = round(precio x peso, 2); total = cada x piezas. Productos 'pz': piezas sin peso.
--   redeem = tarjeta completa: exige private.sellos(user) >= 7, sin otro canje pendiente y sin cupon; descuento 10%.
-- private.sellos(uid): 2 de regalo (solo antes del primer canje) + pedidos confirmados/entregados >= $500
--   desde el ultimo canje confirmado (incluido), maximo 7. Ordenado por id de pedido.
-- cupones: solo authenticated (user_id = auth.uid()), columna dia (CDMX) y unico (user_id, dia): un cupon por dia.
-- inventario_por_pedido: suma por producto (varias piezas/pesos del mismo corte en un pedido).

-- ============ envio_con_tarifas ============
-- ajustes.costo_envio hasta 800 caracteres (varias lineas: envio gratis desde $1,000 y tarifas por distancia).

-- ============ metodos_de_pago ============
-- orders: metodo_pago (tarjeta | transferencia | contraentrega, obligatorio al crear), pago (pendiente | pagado), pago_at,
--   pago_ref (ej. "MP 123"), total_final (peso real + envio, lo pone el admin), pago_url (liga de Mercado Pago).
--   El cliente solo inserta metodo_pago; pago y total_final los cambia el admin (RLS) o la funcion mp-webhook (service role).
-- ajustes.datos_transferencia: banco, CLABE y titular (los ve el cliente cuando su pedido esta confirmado).
-- auditoria: 'cambio_pago' y 'total_final'. Edge Functions: crear-cobro (con sesion) y mp-webhook (aviso de Mercado Pago).

-- ============ pago_con_stripe ============
-- orders.pago_url -> pago_intent (id del PaymentIntent de Stripe; solo lo leen las funciones del servidor).
-- Edge Functions: pago-tarjeta (crea/verifica el cobro, con sesion) y stripe-webhook (aviso firmado de Stripe).
-- crear-cobro y mp-webhook (Mercado Pago) quedaron desactivadas (responden 410) y se pueden borrar en Supabase.
