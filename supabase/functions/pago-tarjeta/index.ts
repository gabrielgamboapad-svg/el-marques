// Pago con tarjeta dentro de la app (Stripe Payment Element). Publicada en Supabase como "pago-tarjeta" (verify_jwt: true).
// { id }             -> crea (o reutiliza) el cobro del pedido CONFIRMADO por su total final y devuelve clientSecret.
// { id, verificar }  -> consulta el cobro en Stripe y, si esta aprobado y cubre el total, marca el pedido como pagado.
// La app nunca ve el numero de tarjeta: lo capturan los campos de Stripe. Secretos: STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function stripe(path: string, sk: string, opts: { method?: string; form?: Record<string, string>; idem?: string } = {}) {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: opts.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${sk}`,
      ...(opts.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(opts.idem ? { 'Idempotency-Key': opts.idem } : {}),
    },
    body: opts.form ? new URLSearchParams(opts.form) : undefined,
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d?.error?.message ?? `Stripe ${r.status}`);
  return d;
}

// Marca pagado solo si Stripe dice que se cobro completo, en pesos y para este pedido.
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
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const sk = Deno.env.get('STRIPE_SECRET_KEY'), pk = Deno.env.get('STRIPE_PUBLISHABLE_KEY');
  if (!sk || !pk) return json({ error: 'El pago con tarjeta aún no está activado. Escríbenos por WhatsApp para pagar por transferencia o contra entrega.' }, 503);

  const url = Deno.env.get('SUPABASE_URL')!;
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await asUser.auth.getUser();
  if (!user) return json({ error: 'Entra a tu cuenta para pagar.' }, 401);

  const { id, verificar } = await req.json().catch(() => ({}));
  if (!Number.isInteger(Number(id))) return json({ error: 'Pedido inválido.' }, 400);

  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const [{ data: o }, { data: admin }] = await Promise.all([
    db.from('orders').select('id, codigo, user_id, status, metodo_pago, pago, pago_ref, pago_intent, total, total_final').eq('id', Number(id)).maybeSingle(),
    db.from('admins').select('user_id').eq('user_id', user.id).maybeSingle(),
  ]);
  if (!o || (o.user_id !== user.id && !admin)) return json({ error: 'No encontramos ese pedido.' }, 404);
  if (o.pago === 'pagado') return verificar ? json({ pagado: true, ref: o.pago_ref }) : json({ error: 'Este pedido ya está pagado.' }, 409);
  if (o.status !== 'confirmado' && o.status !== 'entregado') return json({ error: 'Podrás pagar cuando confirmemos tu pedido y su total final.' }, 409);
  if (o.metodo_pago !== 'tarjeta') return json({ error: 'Este pedido no es para pago con tarjeta.' }, 409);

  const centavos = Math.round(Number(o.total_final ?? o.total) * 100);
  if (centavos < 1000) return json({ error: 'El monto mínimo para pagar con tarjeta es $10.' }, 409);

  try {
    if (verificar) {
      if (!o.pago_intent) return json({ pagado: false });
      const pi = await stripe(`payment_intents/${o.pago_intent}?expand[]=latest_charge`, sk);
      const ref = await marcarSiPagado(db, o, pi);
      return json({ pagado: !!ref, ref, estado: pi.status });
    }
    if (o.pago_intent) {                              // reutiliza el cobro pendiente del mismo monto
      const pi = await stripe(`payment_intents/${o.pago_intent}?expand[]=latest_charge`, sk);
      if (pi.status === 'succeeded') return json({ pagado: true, ref: await marcarSiPagado(db, o, pi) });
      if (pi.amount === centavos && ['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(pi.status)) {
        return json({ clientSecret: pi.client_secret, publishableKey: pk });
      }
    }
    const numero = o.codigo ?? `#${o.id}`;
    const pi = await stripe('payment_intents', sk, {
      method: 'POST',
      idem: `pedido-${o.id}-${centavos}`,
      form: {
        amount: String(centavos), currency: 'mxn', 'payment_method_types[]': 'card',
        description: `Pedido ${numero} · El Marqués Meat Boutique`,
        'metadata[order_id]': String(o.id), 'metadata[codigo]': numero,
      },
    });
    await db.from('orders').update({ pago_intent: pi.id }).eq('id', o.id);
    return json({ clientSecret: pi.client_secret, publishableKey: pk });
  } catch (e) {
    console.error('Stripe', String(e));
    return json({ error: 'No pudimos conectar con el pago seguro. Intenta en un momento o escríbenos por WhatsApp.' }, 502);
  }
});
