// Crea el cobro con tarjeta (Mercado Pago Checkout Pro) de un pedido CONFIRMADO, por su total final.
// Lo pide el dueno del pedido (o el admin). La clave de Mercado Pago vive en el secreto MP_ACCESS_TOKEN.
// Publicada en Supabase como "crear-cobro" (verify_jwt: true).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const mpToken = Deno.env.get('MP_ACCESS_TOKEN');
  if (!mpToken) return json({ error: 'El pago con tarjeta aún no está activado. Escríbenos por WhatsApp para pagar por transferencia o contra entrega.' }, 503);

  const url = Deno.env.get('SUPABASE_URL')!;
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ error: 'Entra a tu cuenta para pagar.' }, 401);

  const { id } = await req.json().catch(() => ({}));
  if (!Number.isInteger(Number(id))) return json({ error: 'Pedido inválido.' }, 400);

  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const [{ data: o }, { data: admin }] = await Promise.all([
    db.from('orders').select('id, codigo, user_id, status, metodo_pago, pago, total, total_final').eq('id', Number(id)).maybeSingle(),
    db.from('admins').select('user_id').eq('user_id', user.id).maybeSingle(),
  ]);
  if (!o || (o.user_id !== user.id && !admin)) return json({ error: 'No encontramos ese pedido.' }, 404);
  if (o.pago === 'pagado') return json({ error: 'Este pedido ya está pagado.' }, 409);
  if (o.status !== 'confirmado' && o.status !== 'entregado') return json({ error: 'Podrás pagar cuando confirmemos tu pedido y su total final.' }, 409);
  if (o.metodo_pago !== 'tarjeta') return json({ error: 'Este pedido no es para pago con tarjeta.' }, 409);

  const monto = Math.round(Number(o.total_final ?? o.total) * 100) / 100;
  if (!(monto > 0)) return json({ error: 'El pedido no tiene un total para cobrar.' }, 409);
  const site = Deno.env.get('SITE_URL') ?? 'https://gabrielgamboapad-svg.github.io/el-marques/';
  const numero = o.codigo ?? `#${o.id}`;

  const r = await fetch('https://api.mercadopago.com/checkout/preferences', {
    method: 'POST',
    headers: { Authorization: `Bearer ${mpToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: [{ id: String(o.id), title: `Pedido ${numero} · El Marqués Meat Boutique`, quantity: 1, unit_price: monto, currency_id: 'MXN' }],
      external_reference: String(o.id),
      back_urls: { success: `${site}#pedidos`, pending: `${site}#pedidos`, failure: `${site}#pedidos` },
      auto_return: 'approved',
      notification_url: `${url}/functions/v1/mp-webhook`,
      statement_descriptor: 'EL MARQUES',
    }),
  });
  const pref = await r.json().catch(() => ({}));
  if (!r.ok || !pref.init_point) {
    console.error('Mercado Pago preferencia', r.status, JSON.stringify(pref));
    return json({ error: 'Mercado Pago no respondió. Intenta en un momento o escríbenos por WhatsApp.' }, 502);
  }
  await db.from('orders').update({ pago_url: pref.init_point }).eq('id', o.id);
  return json({ url: pref.init_point });
});
