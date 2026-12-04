# El Marqués · Meat Boutique — app de pedidos

Web app instalable (PWA): HTML/CSS/JS sin build + Supabase para cuentas y sellos.

- **Cuentas:** el cliente se registra (nombre, WhatsApp, correo, contraseña) antes de armar su pedido.
- **Pedidos:** se guardan en Supabase como `pendiente` y se envían por WhatsApp al 55 7458 0721 con su número (`#id`).
- **Sellos:** 1 por pedido **confirmado** desde $500; con 6 se canjea el regalo.
- **Juego:** "El Término Perfecto", un intento al día; si gana, cupón de 10 %.

## Confirmar un pedido (da el sello)
Supabase → proyecto `el-marques` → Table Editor → `orders` → busca el `id` del mensaje de WhatsApp → cambia `status` a `confirmado` (o `cancelado`).
Si el cliente canjea su regalo, el pedido llega con `redeem = true`: revisa que tenga 6 sellos antes de confirmarlo.

Precios, regalo, mínimo para sello y número de WhatsApp: arriba de `logic.js`. Esquema de base de datos: `supabase/schema.sql`.

```
python -m http.server 5173   # abrir http://localhost:5173
node test.js                 # check de la lógica
```
