// Datos y reglas de negocio puras: se cargan en el navegador y en node (test.js).

const WHATSAPP = '525574580721'; // 55 7458 0721 (MX)

// Perillas del negocio: ajustar aqui sin tocar el resto.
const STAMPS_FOR_REWARD = 7;
const WELCOME_STAMPS = 2;                  // sellos de regalo al crear la cuenta
const MIN_ORDER_FOR_STAMP = 500;           // MXN minimos para ganar un sello
const REWARD_PCT = 10;                     // tarjeta completa: % de descuento en el siguiente pedido
const REWARD = '10% de descuento en tu siguiente pedido';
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

// ---------- Venta por pieza ----------
// Los productos por kilo se venden en piezas de los pesos que define el admin (p.pesos, en kg);
// el inventario sigue en kg. Los productos 'pz' (ej. sazonador) son piezas sin peso.
// carrito: { 'ribeye@400': 2 piezas, 'sazonador': 1 pieza }
const gramsLabel = kg => (kg < 1 ? `${Math.round(kg * 1000)} g` : `${fmtNum(kg)} kg`);
const cartKey = (id, peso) => (peso ? `${id}@${Math.round(peso * 1000)}` : id);
function parseKey(key) {
  const [id, g] = String(key).split('@');
  return { id, peso: g ? Number(g) / 1000 : null };
}
const sizesOf = p => (p.unit === 'pz' ? [null] : [...(p.pesos || [])].sort((a, b) => a - b));
const piecePrice = (p, peso) => (p.unit === 'pz' ? p.price : Math.round(p.price * peso * 100) / 100);
const piecesLabel = n => `${n} ${n === 1 ? 'pieza' : 'piezas'}`;

function cartLines(cart) {
  const order = id => PRODUCTS.findIndex(p => p.id === id);
  return Object.entries(cart).map(([key, piezas]) => {
    const { id, peso } = parseKey(key), p = PRODUCTS.find(x => x.id === id);
    if (!p || !(piezas > 0) || (p.unit !== 'pz' && !peso)) return null;   // corte desconocido o carrito viejo por kilos
    const each = piecePrice(p, peso);
    return { ...p, key, peso, piezas, each, qty: p.unit === 'pz' ? piezas : Math.round(piezas * peso * 1000) / 1000,
      total: Math.round(each * piezas * 100) / 100 };
  }).filter(Boolean).sort((a, b) => order(a.id) - order(b.id) || (a.peso || 0) - (b.peso || 0));
}

const cartTotal = cart => Math.round(cartLines(cart).reduce((s, l) => s + l.total, 0) * 100) / 100;

// Cuantas piezas de ese peso se pueden pedir: lo que queda de existencia (en kg) despues de las otras
// piezas del mismo corte que ya estan en el carrito. Sin dato de existencia no hay limite.
function maxPieces(cart, key) {
  const { id, peso } = parseKey(key), p = PRODUCTS.find(x => x.id === id);
  if (!p || p.active === false) return 0;
  if (p.unit === 'pz' ? peso : !sizesOf(p).some(w => Math.abs(w - peso) < 1e-6)) return 0;   // peso que el admin no ofrece
  if (p.stock === undefined) return Infinity;
  const used = cartLines(cart).filter(l => l.id === id && l.key !== key).reduce((s, l) => s + l.qty, 0);
  return Math.max(0, Math.min(50, Math.floor((p.stock - used + 1e-9) / (p.unit === 'pz' ? 1 : peso))));
}
const inStock = p => sizesOf(p).some(w => maxPieces({}, cartKey(p.id, w)) > 0);

// Pone n piezas de ese peso. Si pasa de lo disponible regresa el MISMO carrito (la app avisa).
function setPieces(cart, key, n) {
  if (n > maxPieces(cart, key)) return cart;
  const out = { ...cart };
  if (n > 0) out[key] = n; else delete out[key];
  return out;
}

// Baja el carrito a lo que hay. Quita cortes suspendidos, pesos que ya no se ofrecen y el formato viejo por kilos.
function clampCart(cart) {
  const out = {}, changed = [];
  for (const [key, n] of Object.entries(cart)) {
    const { id, peso } = parseKey(key), p = PRODUCTS.find(x => x.id === id);
    const offered = p && (p.unit === 'pz' ? !peso : sizesOf(p).some(w => Math.abs(w - peso) < 1e-6));
    if (!p || p.active === false || !offered) { if (p && peso) changed.push(p.name); continue; }
    const max = maxPieces(out, key);
    if (n > max) { changed.push(p.name); if (max > 0) out[key] = max; } else out[key] = n;
  }
  return { cart: out, changed: [...new Set(changed)] };
}

// Texto de un renglon de pedido: "2 piezas de 400 g" (o "750 g" en pedidos viejos por kilo).
const itemLabel = it => (Number(it.piezas) > 0
  ? `${piecesLabel(Number(it.piezas))}${Number(it.peso) > 0 ? ` de ${gramsLabel(Number(it.peso))}` : ''}`
  : qtyLabel(Number(it.qty), it.unit === 'pz' ? 'pz' : 'kg'));

// Sellos a partir de los pedidos guardados en Supabase (los confirma la carniceria).
// Un pedido confirmado que canjea el regalo reinicia la tarjeta; ese mismo pedido puede sumar sello.
// Al crear la cuenta se regalan WELCOME_STAMPS (solo en la primera tarjeta). Mismo calculo que private.sellos en la base de datos.
function stampsFromOrders(orders) {
  let stamps = WELCOME_STAMPS, pending = 0, redeemOpen = false;
  const order = o => o.id ?? o.created_at;
  for (const o of [...orders].sort((a, b) => (order(a) < order(b) ? -1 : 1))) {
    if (o.es_prueba) continue;                                            // pedidos de prueba no cuentan
    const counts = Number(o.subtotal ?? o.total) >= MIN_ORDER_FOR_STAMP;   // el descuento del cupon no quita el sello
    if (o.status === 'pendiente' || o.status === 'revision') { if (counts) pending++; if (o.redeem) redeemOpen = true; continue; }
    if (o.status !== 'confirmado' && o.status !== 'entregado') continue;   // entregado = confirmado y ya en manos del cliente
    if (o.redeem) stamps = 0;
    if (counts && stamps < STAMPS_FOR_REWARD) stamps++;
  }
  return { stamps, pending, redeemOpen };
}

// Descuento del cupon (la base de datos lo vuelve a calcular al guardar el pedido).
function applyDiscount(subtotal, pct = 0) {
  const descuento = Math.round(subtotal * pct) / 100;
  return { subtotal, descuento, total: Math.round((subtotal - descuento) * 100) / 100 };
}

// Cortes de un pedido que no alcanzan con la existencia. stock: { clave: cantidad }
const fmtNum = n => Number(n).toLocaleString('es-MX', { maximumFractionDigits: 3 });
// Suma por producto: un pedido puede traer varias piezas (pesos) del mismo corte.
function shortages(items, stock) {
  const need = {}, info = {};
  for (const it of Array.isArray(items) ? items : []) {
    need[it.id] = (need[it.id] || 0) + Number(it.qty);
    info[it.id] = { name: it.name, unit: it.unit === 'pz' ? 'pz' : 'kg' };
  }
  return Object.keys(need).filter(id => (stock[id] ?? 0) + 1e-9 < need[id])
    .map(id => ({ id, ...info[id], need: Math.round(need[id] * 1000) / 1000, have: stock[id] ?? 0 }));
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
// coupon: { code, pct, until } (until = fecha de vencimiento ya escrita). redeem: usa el 10% de su tarjeta completa
// (no se combina con el cupon).
// Formas de pago. Tarjeta y transferencia se pagan cuando la carniceria confirma el total final (peso real + envio).
const PAY_LABEL = { tarjeta: 'Tarjeta (pago en línea con Mercado Pago)', transferencia: 'Transferencia', contraentrega: 'Contra entrega (pago al recibir)' };
function orderMessage(cart, { name = '', phone = '', address = '', note = '', coupon = null, redeem = false, first = false, code = '', pago = '' } = {}) {
  const lines = cartLines(cart).map(l => `• ${l.name} — ${itemLabel(l)}${l.unit === 'pz' ? '' : ` (≈ ${fmtNum(l.qty)} kg)`} × ${money(l.each)} c/u = ${money(l.total)}`);
  const extras = [first && 'Es mi primera compra (sorpresa)'].filter(Boolean);
  const datos = [
    name && `Nombre: ${name}`,
    phone && `WhatsApp: ${phone}`,
    address && `Entrega: ${address}`,
    `Nota: ${note || 'sin nota'}`,
    pago && `Pago: ${PAY_LABEL[pago] || pago}`,
  ].filter(Boolean);
  const pct = redeem ? REWARD_PCT : coupon ? coupon.pct : 0;
  const t = applyDiscount(cartTotal(cart), pct);
  const totals = redeem
    ? [`Subtotal: ${money(t.subtotal)}`, `Descuento ${REWARD_PCT}% (tarjeta de ${STAMPS_FOR_REWARD} sellos completa): -${money(t.descuento)}`, `*Total estimado: ${money(t.total)}*`]
    : coupon
    ? [`Subtotal: ${money(t.subtotal)}`, `Descuento ${coupon.pct}% (cupón ${coupon.code}${coupon.until ? `, vence ${coupon.until}` : ''}): -${money(t.descuento)}`, `*Total estimado: ${money(t.total)}*`]
    : [`*Total estimado: ${money(t.total)}*`, 'Cupón: ninguno'];
  return [`*Pedido El Marqués Meat Boutique*${code ? ` #${code}` : ''}`, 'Estado: Enviado, pendiente de confirmación', '', ...lines, '', ...totals, ...extras, '', ...datos, '',
    '_El peso de cada pieza puede variar un poco: el total definitivo se confirma por WhatsApp._'].join('\n');
}

// Para el panel: recalcula el total con los precios del catalogo (el total lo manda el navegador del cliente).
// Devuelve null si trae un corte desconocido o cantidades invalidas.
function recomputeTotal(items) {
  let sum = 0;
  for (const it of Array.isArray(items) ? items : []) {
    const p = PRODUCTS.find(x => x.id === it.id);
    const qty = Number(it.qty), piezas = Number(it.piezas), peso = Number(it.peso);
    if (!p || !(qty > 0)) return null;
    sum += piezas > 0 ? (peso > 0 ? Math.round(p.price * peso * 100) / 100 : p.price) * piezas : p.price * qty;
  }
  return Math.round(sum * 100) / 100;
}

// Fila de la tabla productos (Supabase) -> producto de la app. "clave" es el id del carrito y de la foto.
const productFromRow = r => ({ id: r.clave, dbId: r.idproducto, cat: r.categoria, name: r.nombre, price: Number(r.precio), unit: r.unidad, active: r.activo,
  stock: r.existencia == null ? undefined : Number(r.existencia), pesos: (r.pesos || []).map(Number) });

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

if (typeof module !== 'undefined') module.exports = { PAY_LABEL, WELCOME_STAMPS, REWARD_PCT, gramsLabel, cartKey, parseKey, sizesOf, piecePrice, maxPieces, inStock, setPieces, itemLabel, stockState, STOCK_LABEL, PRODUCTS, PHOTOS, STAMPS_FOR_REWARD, MIN_ORDER_FOR_STAMP, REWARD, COUPON_PCT, COUPON_DAYS, localDay, couponExpiry, isCouponValid, msToMidnight, cartLines, cartTotal, clampCart, stampsFromOrders, applyDiscount, shortages, shortageText, fmtNum, recomputeTotal, productFromRow, slugify, toKg, orderMessage, whatsappURL, qtyLabel, money };
