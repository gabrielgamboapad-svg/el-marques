# El Marqués · Meat Boutique — app de pedidos

Web app instalable (PWA): HTML/CSS/JS sin build + Supabase para cuentas y sellos.

- **Sin cuenta:** cualquiera arma su carrito y envía su pedido dando nombre, WhatsApp y entrega al enviar. Se le avisa que sin cuenta no suma sellos.
- **Cuentas (opcional):** con cuenta (nombre, WhatsApp, correo, contraseña) junta sellos y ve su tarjeta.
- **Pedidos:** se guardan en Supabase como `pendiente` y se envían por WhatsApp al 55 7458 0721 con su número (`#id`).
- **Sellos:** 1 por pedido **confirmado** desde $500; con 6 se canjea el regalo.
- **Juego:** "El Término Perfecto", un intento por día (día local). Si gana: cupón de 10 % con código y vence en 7 días (`COUPON_PCT`, `COUPON_DAYS` en `logic.js`); se agrega solo al siguiente pedido. Si pierde: le dice cuándo puede volver a jugar.

## Panel de administrador (confirmar y entregar pedidos)
Estados: **Pendiente → Confirmado → Entregado** (o Cancelado). Al confirmar se descuenta inventario; marcar entregado no lo vuelve a descontar. Los clientes con cuenta ven el seguimiento en **Pedido → Mis pedidos**; los invitados no.

Las cuentas en la tabla `admins` solo ven el **Panel** (sin tienda, sellos ni juego) y un botón de cerrar sesión: pedidos pendientes, confirmados y cancelados, con
el WhatsApp del cliente, sus sellos, cupón, primera compra y avisos si el total no coincide con el catálogo
o si pide su regalo sin tener 6 sellos. **Confirmar** le da el sello al cliente.

Dar acceso a una cuenta ya registrada (Supabase → SQL Editor):
```sql
insert into public.admins (user_id) select id from auth.users where email = 'correo@ejemplo.com';
```

## Pedidos de prueba y revisión
- Estados: **Pendiente → (En revisión) → Confirmado → Entregado**, o Cancelado.
- No deja **confirmar** si no alcanza el inventario (aviso en la tarjeta y botón bloqueado; la base de datos también lo impide).
- **Pruebas** (sección aparte del Panel, solo admin): verificar pedidos hechos durante las pruebas, marcar o desmarcar pedidos de prueba y ver el **registro de acciones** (quién, cuándo y cuánto inventario se movió). Si el pedido ya tenía carne apartada se pide una **confirmación adicional** antes de mover inventario. Un pedido de prueba no cuenta en sellos ni inventario; nada se borra.
- La vista de Pedidos (confirmar/entregar) no tiene opciones de prueba y avisa si hay productos con existencia 0.

## Inventario (Panel → Productos / Inventario)
- **Productos** (tabla `productos`): agregar, editar, activar o suspender. Un producto suspendido no aparece en la tienda pero conserva su historial. La tienda carga el catálogo desde aquí.
- **Movimientos** (tabla `movimientos`: `idproducto`, `tipodemovimiento` = Entrada/Salida, `cantidad`). La cantidad se captura en kilos o gramos (se guarda en kg); piezas para productos por pieza. La existencia inicial se registra como una Entrada. No se puede sacar más de lo que hay.
- **Pedidos e inventario:** al **confirmar** un pedido se registra una Salida por cada corte (nota "Pedido #id"); si no alcanza la existencia, no deja confirmar. Si un pedido confirmado se cancela o regresa a pendiente, se devuelve con una Entrada.
- **En la tienda:** sin existencia el corte sale **Agotado**; no se puede pedir más de lo que hay (avisa "Solo hay 500 g… ¡Pronto tendremos más!"), y con poca existencia muestra "¡Quedan 1.5 kg!". Si la existencia baja mientras el cliente arma su pedido, se ajusta al enviarlo.
- **Existencias actuales** (vista `existencias`):
```sql
select idproducto, nombre, existencia, unidad from public.existencias order by idproducto;
```

Regalo, mínimo para sello y número de WhatsApp: arriba de `logic.js` (los productos de `logic.js` solo se usan si no carga la base de datos). Esquema de base de datos: `supabase/schema.sql`.

```
python -m http.server 5173   # abrir http://localhost:5173
node test.js                 # check de la lógica
```
