// Datos y reglas de negocio puras: se cargan en el navegador y en node (test.js).

const WHATSAPP = '525574580721'; // 55 7458 0721 (MX)

// Perillas del negocio: ajustar aqui sin tocar el resto.
const STAMPS_FOR_REWARD = 6;
const MIN_ORDER_FOR_STAMP = 500;           // MXN minimos para ganar un sello
const REWARD = '1/2 kg de Arrachera GRATIS';
const COUPON_PCT = 10;                     // % de descuento del cupon del juego
const COUPON_DAYS = 7;                     // dias de vigencia del cupon
// Cortes con foto en assets/cortes/<id>.jpg (800x600). Al agregar una foto, sumar su id aqui.
const PHOTOS = ['ribeye', 'arrachera', 'chistorra', 'chorizo-ar', 'chorizo-es', 'aguja', 'newyork', 'tbone', 'sirloin', 'picana', 'cowboy', 'tomahawk', 'mollejas', 'sazonador', 'asado-tira'];

const PRODUCTS = [
  { id: 'arrachera',  cat: 'Arrachera y Embutidos', name: 'Arrachera',         price: 279, unit: 'kg' },
  { id: 'chistorra',  cat: 'Arrachera y Embutidos', name: 'Chistorra',         price: 199, unit: 'kg' },
  { id: 'chorizo-ar', cat: 'Arrachera y Embutidos', name: 'Chorizo Argentino', price: 199, unit: 'kg' },
  { id: 'chorizo-es', cat: 'Arrachera y Embutidos', name: 'Chorizo Español',   price: 199, unit: 'kg' },
  { id: 'aguja',      cat: 'Cortes Finos de Res',   name: 'Aguja Norteña',     price: 289, unit: 'kg' },
  { id: 'asado-tira', cat: 'Cortes Finos de Res',   name: 'Asado de Tira',     price: 289, unit: 'kg' },
  { id: 'ribeye',     cat: 'Cortes Finos de Res',   name: 'Rib Eye',           price: 349, unit: 'kg' },
  { id: 'newyork',    cat: 'Cortes Finos de Res',   name: 'New York',          price: 349, unit: 'kg' },
  { id: 'tbone',      cat: 'Cortes Finos de Res',   name: 'T-Bone',            price: 349, unit: 'kg' },
  { id: 'sirloin',    cat: 'Cortes Finos de Res',   name: 'Sirloin',           price: 329, unit: 'kg' },
  { id: 'picana',     cat: 'Cortes Finos de Res',   name: 'Picaña',            price: 349, unit: 'kg' },
  { id: 'cowboy',     cat: 'Cortes Finos de Res',   name: 'Cowboy',            price: 389, unit: 'kg' },
  { id: 'tomahawk',   cat: 'Cortes Finos de Res',   name: 'Tomahawk',          price: 389, unit: 'kg' },
  { id: 'mollejas',   cat: 'Cortes Finos de Res',   name: 'Mollejas de Res',   price: 219, unit: 'kg' },
  { id: 'sazonador',  cat: 'Complementos',          name: 'Sazonador',         price: 59,  unit: 'pz' },
];

const step = unit => (unit === 'kg' ? 0.25 : 1);

const money = n => '$' + n.toLocaleString('es-MX', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });

const qtyLabel = (qty, unit) =>
  unit === 'pz' ? `${qty} pz` : qty < 1 ? `${qty * 1000} g` : `${qty} kg`;

// cart: { [id]: qty }
// Baja el carrito a lo que hay en existencia. Devuelve el carrito nuevo y los nombres que se ajustaron.
function clampCart(cart) {
  const out = {}, changed = [];
  for (const [id, qty] of Object.entries(cart)) {
    const p = PRODUCTS.find(x => x.id === id);
    if (!p || p.active === false) continue;          // producto suspendido: sale del carrito
    const max = maxQty(p);
    if (qty > max) { changed.push(p.name); if (max > 0) out[id] = max; } else out[id] = qty;
  }
  return { cart: out, changed };
}

function cartLines(cart) {
  return PRODUCTS.filter(p => cart[p.id] > 0).map(p => ({ ...p, qty: cart[p.id], total: Math.round(p.price * cart[p.id] * 100) / 100 }));
}

const cartTotal = cart => cartLines(cart).reduce((s, l) => s + l.total, 0);

// Lo maximo que se puede pedir de un producto: su existencia redondeada hacia abajo al paso (250 g o 1 pz).
// Sin dato de existencia (lista local de respaldo) no hay limite.
function maxQty(p) {
  if (p.stock === undefined) return Infinity;
  const s = step(p.unit);
  return Math.max(0, Math.round(Math.floor((p.stock + 1e-9) / s) * s * 100) / 100);
}

// Si al sumar se pasa de la existencia, regresa el MISMO carrito (asi la app sabe que debe avisar).
function changeQty(cart, id, dir) {
  const p = PRODUCTS.find(x => x.id === id);
  const next = Math.max(0, Math.round(((cart[id] || 0) + dir * step(p.unit)) * 100) / 100);
  if (dir > 0 && next > maxQty(p)) return cart;
  const out = { ...cart };
  if (next) out[id] = next; else delete out[id];
  return out;
}

// Sellos a partir de los pedidos guardados en Supabase (los confirma la carniceria).
// Un pedido confirmado que canjea el regalo reinicia la tarjeta; ese mismo pedido puede sumar sello.
function stampsFromOrders(orders) {
  let stamps = 0, pending = 0;
  for (const o of [...orders].sort((a, b) => (a.created_at < b.created_at ? -1 : 1))) {
    if (o.es_prueba) continue;                                            // pedidos de prueba no cuentan
    const counts = Number(o.subtotal ?? o.total) >= MIN_ORDER_FOR_STAMP;   // el descuento del cupon no quita el sello
    if (o.status === 'pendiente' || o.status === 'revision') { if (counts) pending++; continue; }
    if (o.status !== 'confirmado' && o.status !== 'entregado') continue;   // entregado = confirmado y ya en manos del cliente
    if (o.redeem) stamps = 0;
    if (counts && stamps < STAMPS_FOR_REWARD) stamps++;
  }
  return { stamps, pending };
}

// Descuento del cupon (la base de datos lo vuelve a calcular al guardar el pedido).
function applyDiscount(subtotal, pct = 0) {
  const descuento = Math.round(subtotal * pct) / 100;
  return { subtotal, descuento, total: Math.round((subtotal - descuento) * 100) / 100 };
}

// Cortes de un pedido que no alcanzan con la existencia. stock: { clave: cantidad }
const fmtNum = n => Number(n).toLocaleString('es-MX', { maximumFractionDigits: 3 });
function shortages(items, stock) {
  return (Array.isArray(items) ? items : []).filter(it => (stock[it.id] ?? 0) + 1e-9 < Number(it.qty))
    .map(it => ({ id: it.id, name: it.name, unit: it.unit === 'pz' ? 'pz' : 'kg', need: Number(it.qty), have: stock[it.id] ?? 0 }));
}
const shortageText = s => `Inventario insuficiente: se solicitan ${fmtNum(s.need)} ${s.unit} de ${s.name} y solo hay ${fmtNum(s.have)} ${s.unit} disponibles`;

// Estado de existencia: Agotado, Pocas existencias (en o bajo el minimo; sin minimo: 2 kg / 3 pz) o Disponible.
const LOW_DEFAULT = { kg: 2, pz: 3 };
const STOCK_LABEL = { ok: 'Disponible', low: 'Pocas existencias', out: 'Agotado' };
function stockState(qty, unit, minimo = 0) {
  const n = Number(qty) || 0, min = Number(minimo) > 0 ? Number(minimo) : LOW_DEFAULT[unit === 'pz' ? 'pz' : 'kg'];
  return n <= 1e-9 ? 'out' : n <= min + 1e-9 ? 'low' : 'ok';
}

// Mensaje de WhatsApp con todos los datos del pedido.
// coupon: { code, pct, until } (until = fecha de vencimiento ya escrita)
function orderMessage(cart, { name = '', phone = '', address = '', note = '', coupon = null, redeem = false, first = false, code = '' } = {}) {
  const lines = cartLines(cart).map(l => `• ${l.name} — ${qtyLabel(l.qty, l.unit)} × ${money(l.price)}/${l.unit} = ${money(l.total)}`);
  const extras = [
    first && 'Es mi primera compra (sorpresa)',
    redeem && `Canjeo mi tarjeta de lealtad: ${REWARD}`,
  ].filter(Boolean);
  const datos = [
    name && `Nombre: ${name}`,
    phone && `WhatsApp: ${phone}`,
    address && `Entrega: ${address}`,
    `Nota: ${note || 'sin nota'}`,
  ].filter(Boolean);
  const t = applyDiscount(cartTotal(cart), coupon ? coupon.pct : 0);
  const totals = coupon
    ? [`Subtotal: ${money(t.subtotal)}`, `Descuento ${coupon.pct}% (cupón ${coupon.code}${coupon.until ? `, vence ${coupon.until}` : ''}): -${money(t.descuento)}`, `*Total estimado: ${money(t.total)}*`]
    : [`*Total estimado: ${money(t.total)}*`, 'Cupón: ninguno'];
  return [`*Pedido El Marqués Meat Boutique*${code ? ` #${code}` : ''}`, 'Estado: Enviado, pendiente de confirmación', '', ...lines, '', ...totals, ...extras, '', ...datos, '',
    '_El peso final y el total definitivo se confirman por WhatsApp._'].join('\n');
}

// Para el panel: recalcula el total con los precios del catalogo (el total lo manda el navegador del cliente).
// Devuelve null si trae un corte desconocido o cantidades invalidas.
function recomputeTotal(items) {
  let sum = 0;
  for (const it of Array.isArray(items) ? items : []) {
    const p = PRODUCTS.find(x => x.id === it.id);
    const qty = Number(it.qty);
    if (!p || !(qty > 0)) return null;
    sum += p.price * qty;
  }
  return Math.round(sum * 100) / 100;
}

// Fila de la tabla productos (Supabase) -> producto de la app. "clave" es el id del carrito y de la foto.
const productFromRow = r => ({ id: r.clave, dbId: r.idproducto, cat: r.categoria, name: r.nombre, price: Number(r.precio), unit: r.unidad, active: r.activo,
  stock: r.existencia == null ? undefined : Number(r.existencia) });

// Clave para un producto nuevo a partir de su nombre ("Costilla Cargada" -> "costilla-cargada"), sin repetir las existentes.
function slugify(name, taken = []) {
  const base = String(name).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'producto';
  let clave = base.length < 2 ? base + '-1' : base;
  for (let n = 2; taken.includes(clave); n++) clave = `${base}-${n}`;
  return clave;
}

// Inventario: la base de datos guarda kilos (o piezas). Convierte lo que se capturo en gramos o kilos.
// Redondea a 3 decimales (1 g). Devuelve 0 si la cantidad no es valida.
function toKg(value, medida) {
  const n = Number(value);
  if (!(n > 0)) return 0;
  return Math.round((medida === 'g' ? n / 1000 : n) * 1000) / 1000;
}

// ---------- Juego y cupon ----------
// Dia local (no UTC) para "un intento por dia": en Mexico el dia UTC cambia a las 6 pm.
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// El cupon vence al final del dia, COUPON_DAYS dias despues de ganarlo.
function couponExpiry(now = new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() + COUPON_DAYS);
  d.setHours(23, 59, 59, 999);
  return d;
}
const isCouponValid = (c, now = new Date()) => !!(c && c.code && new Date(c.expires) >= now);
// Milisegundos que faltan para la medianoche local (cuando se puede volver a jugar).
function msToMidnight(now = new Date()) {
  const m = new Date(now);
  m.setHours(24, 0, 0, 0);
  return m - now;
}

const whatsappURL = msg => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(msg)}`;

if (typeof module !== 'undefined') module.exports = { stockState, STOCK_LABEL, PRODUCTS, PHOTOS, STAMPS_FOR_REWARD, MIN_ORDER_FOR_STAMP, REWARD, COUPON_PCT, COUPON_DAYS, localDay, couponExpiry, isCouponValid, msToMidnight, cartLines, cartTotal, changeQty, maxQty, clampCart, stampsFromOrders, applyDiscount, shortages, shortageText, fmtNum, recomputeTotal, productFromRow, slugify, toKg, orderMessage, whatsappURL, qtyLabel, money };
