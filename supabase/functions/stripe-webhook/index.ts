// Aviso de Stripe (payment_intent.succeeded). Verifica la firma con STRIPE_WEBHOOK_SECRET, vuelve a consultar el cobro
// en Stripe y solo si se cobro completo marca el pedido como pagado. Respaldo por si el cliente cierra la app al pagar.
// Publicada en Supabase como "stripe-webhook" (verify_jwt: false, Stripe no manda sesion).
import { createClient } from 'npm:@supabase/supabase-js@2';

const enc = (s: string) => new TextEncoder().encode(s);
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const res = (msg: string, status = 200) => new Response(msg, { status });

// deno-lint-ignore no-explicit-any
async function marcarSiPagado(db: any, o: any, pi: any) {
  const centavos = Math.round(Number(o.total_final ?? o.total) * 100);
  if (pi.status !== 'succeeded' || pi.currency !== 'mxn' || pi.amount_received < centavos || String(pi.metadata?.order_id) !== String(o.id)) return '';
  const card = pi.latest_charge?.payment_method_details?.card;
  const ref = `Tarjeta ${card?.brand ? `${String(card.brand).toUpperCase()} ` : ''}•••• ${card?.last4 ?? '????'} · ${pi.id}`.slice(0, 100);
  await db.from('orders').update({ pago: 'pagado', pago_ref: ref }).eq('id', o.id).eq('pago', 'pendiente');
  return ref;
}

Deno.serve(async (req) => {
  const sk = Deno.env.get('STRIPE_SECRET_KEY'), whsec = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  if (!sk || !whsec) return res('pagos no configurados', 503);

  const payload = await req.text();
  const parts = (req.headers.get('stripe-signature') ?? '').split(',');
  const t = parts.find((p) => p.startsWith('t='))?.slice(2);
  const firmas = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!t || !firmas.length || Math.abs(Date.now() / 1000 - Number(t)) > 300) return res('firma invalida', 400);
  const key = await crypto.subtle.importKey('raw', enc(whsec), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  if (!firmas.includes(hex(await crypto.subtle.sign('HMAC', key, enc(`${t}.${payload}`))))) return res('firma invalida', 400);

  const event = JSON.parse(payload);
  if (event.type !== 'payment_intent.succeeded') return res('ignorado');
  const id = Number(event.data?.object?.metadata?.order_id);
  if (!Number.isInteger(id)) return res('sin pedido');

  const r = await fetch(`https://api.stripe.com/v1/payment_intents/${event.data.object.id}?expand[]=latest_charge`, { headers: { Authorization: `Bearer ${sk}` } });
  if (!r.ok) return res('reintentar', 502);
  const pi = await r.json();
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: o } = await db.from('orders').select('id, pago, total, total_final').eq('id', id).maybeSingle();
  if (!o || o.pago === 'pagado') return res('sin cambios');
  const ref = await marcarSiPagado(db, o, pi);
  if (!ref) console.error(`Cobro ${pi.id} no cubre el pedido ${id} o no esta aprobado`);
  return res(ref ? 'pagado' : 'sin cambios');
});
