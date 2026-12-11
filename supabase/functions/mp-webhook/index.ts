// Aviso de pago de Mercado Pago. No confia en el aviso: consulta el pago en Mercado Pago con la clave secreta
// y solo si esta aprobado y cubre el total del pedido lo marca como pagado. Firma opcional con MP_WEBHOOK_SECRET.
// Publicada en Supabase como "mp-webhook" (verify_jwt: false, Mercado Pago no manda sesion).
import { createClient } from 'npm:@supabase/supabase-js@2';

const enc = (s: string) => new TextEncoder().encode(s);
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const ok = (msg: string) => new Response(msg, { status: 200 });

async function firmaValida(req: Request, dataId: string, secret: string) {
  const parts = Object.fromEntries((req.headers.get('x-signature') ?? '').split(',').map((p) => p.trim().split('=').map((x) => x.trim())));
  if (!parts.ts || !parts.v1) return false;
  const manifest = `id:${dataId.toLowerCase()};request-id:${req.headers.get('x-request-id') ?? ''};ts:${parts.ts};`;
  const key = await crypto.subtle.importKey('raw', enc(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc(manifest))) === parts.v1;
}

Deno.serve(async (req) => {
  const mpToken = Deno.env.get('MP_ACCESS_TOKEN');
  if (!mpToken) return new Response('pagos no configurados', { status: 503 });

  const u = new URL(req.url);
  const body = await req.json().catch(() => ({}));
  const type = u.searchParams.get('type') ?? u.searchParams.get('topic') ?? body?.type ?? body?.topic;
  const dataId = String(u.searchParams.get('data.id') ?? u.searchParams.get('id') ?? body?.data?.id ?? '');
  if (type !== 'payment' || !/^\d+$/.test(dataId)) return ok('ignorado');

  const secret = Deno.env.get('MP_WEBHOOK_SECRET');
  if (secret && !(await firmaValida(req, dataId, secret))) return new Response('firma invalida', { status: 401 });

  // La verdad la tiene Mercado Pago
  const r = await fetch(`https://api.mercadopago.com/v1/payments/${dataId}`, { headers: { Authorization: `Bearer ${mpToken}` } });
  if (r.status === 404) return ok('pago no encontrado');
  if (!r.ok) return new Response('reintentar', { status: 502 });
  const p = await r.json();
  if (p.status !== 'approved') return ok(`estado ${p.status}`);

  const id = Number(p.external_reference);
  if (!Number.isInteger(id)) return ok('sin pedido');
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: o } = await db.from('orders').select('id, pago, total, total_final').eq('id', id).maybeSingle();
  if (!o || o.pago === 'pagado') return ok('sin cambios');
  const monto = Number(o.total_final ?? o.total);
  if (p.currency_id !== 'MXN' || Number(p.transaction_amount) + 0.009 < monto) {
    console.error(`Pago ${p.id} de ${p.transaction_amount} ${p.currency_id} no cubre el pedido ${id} (${monto})`);
    return ok('monto no coincide');
  }
  const { error } = await db.from('orders').update({ pago: 'pagado', pago_ref: `MP ${p.id}` }).eq('id', id).eq('pago', 'pendiente');
  if (error) return new Response('reintentar', { status: 500 });
  return ok('pagado');
});
