// node test.js
const assert = require('assert');
const L = require('./logic.js');

// ---------- Venta por pieza ----------
const saved = L.PRODUCTS.map(p => ({ ...p }));
const rib = L.PRODUCTS.find(p => p.id === 'ribeye'), saz = L.PRODUCTS.find(p => p.id === 'sazonador');
rib.pesos = [0.5, 0.4];                                    // el admin define 400 g y 500 g
assert.deepStrictEqual(L.sizesOf(rib), [0.4, 0.5], 'pesos ordenados');
assert.deepStrictEqual(L.sizesOf(saz), [null], 'pieza fija sin peso');
assert.strictEqual(L.cartKey('ribeye', 0.4), 'ribeye@400');
assert.deepStrictEqual(L.parseKey('ribeye@400'), { id: 'ribeye', peso: 0.4 });
assert.strictEqual(L.piecePrice(rib, 0.4), 139.6, 'precio por kg x peso de la pieza');

let cart = L.setPieces({}, 'ribeye@400', 2);
cart = L.setPieces(cart, 'sazonador', 1);
const lines = L.cartLines(cart);
assert.deepStrictEqual(lines.map(l => [l.key, l.piezas, l.qty, l.each, l.total]), [['ribeye@400', 2, 0.8, 139.6, 279.2], ['sazonador', 1, 1, 59, 59]]);
assert.strictEqual(L.cartTotal(cart), 338.2);
assert.deepStrictEqual(L.setPieces(cart, 'sazonador', 0), { 'ribeye@400': 2 }, 'en 0 se quita');
assert.deepStrictEqual(L.cartLines({ ribeye: 0.5 }), [], 'el carrito viejo por kilos no cuenta');
assert.strictEqual(L.itemLabel(lines[0]), '2 piezas de 400 g');
assert.strictEqual(L.itemLabel({ piezas: 1, peso: 1.2 }), '1 pieza de 1.2 kg');
assert.strictEqual(L.itemLabel({ qty: 0.75, unit: 'kg' }), '750 g', 'pedidos viejos por kilo se siguen leyendo');

// Tope por existencia (kg compartidos entre pesos): hay 1.3 kg de Rib Eye
rib.stock = 1.3; saz.stock = 0;
assert.strictEqual(L.maxPieces({}, 'ribeye@400'), 3, '3 x 400 g = 1.2 kg');
assert.strictEqual(L.maxPieces({ 'ribeye@400': 2 }, 'ribeye@500'), 1, 'quedan 0.5 kg para piezas de 500 g');
assert.strictEqual(L.maxPieces({}, 'sazonador'), 0, 'agotado');
assert.strictEqual(L.maxPieces({}, 'ribeye'), 0, 'por kilo sin peso no se vende');
const c2 = { 'ribeye@400': 2 };
assert.strictEqual(L.setPieces(c2, 'ribeye@500', 2), c2, 'pasarse regresa el mismo carrito');
assert.ok(L.inStock(rib) && !L.inStock(saz));
assert.deepStrictEqual(L.clampCart({ 'ribeye@400': 2, 'ribeye@500': 2, 'ribeye@450': 1, sazonador: 1, ribeye: 1, nope: 1 }),
  { cart: { 'ribeye@400': 2, 'ribeye@500': 1 }, changed: ['Rib Eye', 'Sazonador'] }, 'ajusta, quita pesos que ya no hay y el formato viejo');
assert.strictEqual(L.maxPieces({}, 'arrachera@500'), 0, 'peso que el admin no ofrece');
L.PRODUCTS.splice(0, L.PRODUCTS.length, ...saved);

assert.strictEqual(L.qtyLabel(0.75, 'kg'), '750 g');
assert.strictEqual(L.qtyLabel(1.5, 'kg'), '1.5 kg');

// ---------- Sellos: 2 de regalo, 7 = 10% en el siguiente pedido ----------
let n = 0;
const o = (total, status, redeem = false) => ({ id: ++n, created_at: `2026-01-${String(n).padStart(2, '0')}`, total, status, redeem });
const M = L.MIN_ORDER_FOR_STAMP;
assert.strictEqual(L.STAMPS_FOR_REWARD, 7);
assert.deepStrictEqual(L.stampsFromOrders([]), { stamps: 2, pending: 0, redeemOpen: false }, 'regalo de bienvenida');
assert.deepStrictEqual(L.stampsFromOrders([o(M, 'confirmado'), o(M - 1, 'confirmado'), o(String(M), 'pendiente'), o(M, 'cancelado')]), { stamps: 3, pending: 1, redeemOpen: false }, 'solo confirmados >= minimo');
assert.strictEqual(L.stampsFromOrders(Array.from({ length: 9 }, () => o(M, 'confirmado'))).stamps, 7, 'no pasa del maximo');
assert.strictEqual(L.stampsFromOrders(Array.from({ length: 5 }, () => o(M, 'confirmado'))).stamps, 7, '2 de regalo + 5 pedidos');
assert.strictEqual(L.stampsFromOrders([...Array.from({ length: 5 }, () => o(M, 'confirmado')), o(M, 'confirmado', true)]).stamps, 1, 'canjear reinicia sin regalo y el mismo pedido suma');
assert.strictEqual(L.stampsFromOrders([...Array.from({ length: 5 }, () => o(M, 'confirmado')), o(100, 'entregado', true)]).stamps, 0);
const open = L.stampsFromOrders([o(M, 'confirmado'), o(100, 'pendiente', true)]);
assert.ok(open.stamps === 3 && open.redeemOpen, 'canje pendiente no reinicia y bloquea otro canje');
assert.strictEqual(L.stampsFromOrders([o(M, 'entregado'), o(M, 'confirmado')]).stamps, 4, 'entregado tambien cuenta sello');
assert.deepStrictEqual(L.stampsFromOrders([{ ...o(M, 'confirmado'), es_prueba: true }, o(M, 'revision')]), { stamps: 2, pending: 1, redeemOpen: false }, 'prueba no cuenta; revision es pendiente');
assert.strictEqual(L.stampsFromOrders([{ ...o(M - 50, 'confirmado'), subtotal: M }]).stamps, 3, 'el sello se mide antes del descuento');

// ---------- Mensaje de WhatsApp ----------
const R = L.PRODUCTS.find(p => p.id === 'ribeye');
R.pesos = [0.4];
const pedido = { 'ribeye@400': 2, sazonador: 2 };
const full = L.orderMessage(pedido, { name: 'Ana', phone: '5512345678', address: 'Calle 1', note: 'Grueso', code: 'P-AB12CD', first: true,
  coupon: { code: 'MARQUES-AB12CD', pct: 10, until: '12 dic' } });
for (const part of ['*Pedido El Marqués Meat Boutique* #P-AB12CD\nEstado: Enviado, pendiente de confirmación', 'Rib Eye — 2 piezas de 400 g (≈ 0.8 kg) × $139.60 c/u = $279.20',
  'Sazonador — 2 piezas × $59 c/u = $118', 'Subtotal: $397.20', 'Descuento 10% (cupón MARQUES-AB12CD, vence 12 dic): -$39.72', '*Total estimado: $357.48*',
  'primera compra', 'Nombre: Ana', 'WhatsApp: 5512345678', 'Entrega: Calle 1', 'Nota: Grueso', 'el total definitivo se confirma por WhatsApp'])
  assert.ok(full.includes(part), 'mensaje incluye ' + part + '\n' + full);
const red = L.orderMessage(pedido, { redeem: true, coupon: { code: 'MARQUES-AB12CD', pct: 10 } });
assert.ok(red.includes('Descuento 10% (tarjeta de 7 sellos completa): -$39.72') && !red.includes('MARQUES-AB12CD'), 'el 10% de la tarjeta no se combina con el cupon');
assert.ok(L.orderMessage({ sazonador: 1 }).includes('Cupón: ninguno') && L.orderMessage({ sazonador: 1 }).includes('Nota: sin nota'));
assert.ok(L.whatsappURL('a b&c').endsWith('?text=a%20b%26c'));

// Panel: total recalculado con el catalogo (por pieza y pedidos viejos por kilo)
assert.strictEqual(L.recomputeTotal([{ id: 'ribeye', piezas: 2, peso: 0.4, qty: 0.8 }, { id: 'sazonador', piezas: 1, qty: 1 }]), 279.2 + 59);
assert.strictEqual(L.recomputeTotal([{ id: 'ribeye', qty: 0.5 }]), 174.5);
assert.strictEqual(L.recomputeTotal([{ id: 'nope', qty: 1 }]), null, 'corte desconocido');
assert.strictEqual(L.recomputeTotal([{ id: 'ribeye', qty: -1 }]), null, 'cantidad invalida');
L.PRODUCTS.splice(0, L.PRODUCTS.length, ...saved);

// ---------- Catalogo, inventario y cupon ----------
assert.ok(L.PHOTOS.every(id => require('fs').existsSync(`assets/cortes/${id}.jpg`)), 'cada id en PHOTOS tiene su archivo');
assert.strictEqual(L.slugify('Costilla Cargada'), 'costilla-cargada');
assert.strictEqual(L.slugify('Picaña Añeja!!'), 'picana-aneja', 'sin acentos ni simbolos');
assert.strictEqual(L.slugify('Rib Eye', ['rib-eye', 'rib-eye-2']), 'rib-eye-3', 'no repite claves');
assert.ok(/^[a-z0-9-]{2,40}$/.test(L.slugify('x'.repeat(80))) && /^[a-z0-9-]{2,40}$/.test(L.slugify('ñ')), 'cumple la regla de la base de datos');
assert.deepStrictEqual(L.productFromRow({ idproducto: 7, clave: 'ribeye', nombre: 'Rib Eye', categoria: 'Res', precio: '349.00', unidad: 'kg', activo: true, existencia: '0.750', pesos: ['0.400', '0.500'] }),
  { id: 'ribeye', dbId: 7, cat: 'Res', name: 'Rib Eye', price: 349, unit: 'kg', active: true, stock: 0.75, pesos: [0.4, 0.5] });
assert.strictEqual(L.toKg(500, 'g'), 0.5);
assert.strictEqual(L.toKg(1250, 'g'), 1.25);
assert.strictEqual(L.toKg(2.5, 'kg'), 2.5);
assert.strictEqual(L.toKg(0.4, 'g'), 0, 'menos de 1 g no cuenta');
assert.strictEqual(L.toKg('', 'kg'), 0);
const t0 = new Date(2026, 11, 5, 20, 30);                       // 5 dic 2026, 8:30 pm local
assert.strictEqual(L.localDay(t0), '2026-12-05', 'dia local, no UTC');
const exp = L.couponExpiry(t0);
assert.deepStrictEqual([exp.getDate(), exp.getMonth(), exp.getHours(), exp.getMinutes()], [12, 11, 23, 59], 'vence a los 7 dias al final del dia');
assert.ok(L.isCouponValid({ code: 'MARQUES-AB12', expires: exp.toISOString() }, t0));
assert.ok(!L.isCouponValid({ code: 'MARQUES-AB12', expires: exp.toISOString() }, new Date(2026, 11, 13, 0, 1)), 'vencido');
assert.ok(!L.isCouponValid(null) && !L.isCouponValid(''), 'sin cupon');
assert.strictEqual(L.msToMidnight(t0), 3.5 * 3600e3, 'faltan 3 h 30 min para volver a jugar');
assert.deepStrictEqual(L.applyDiscount(200, 10), { subtotal: 200, descuento: 20, total: 180 });
assert.deepStrictEqual(L.applyDiscount(72.25, 10), { subtotal: 72.25, descuento: 7.23, total: 65.02 }, 'mismo redondeo que la base de datos');
const sh = L.shortages([{ id: 'arrachera', name: 'Arrachera', qty: 2, unit: 'kg' }, { id: 'aguja', name: 'Aguja', qty: 0.25, unit: 'kg' }], { aguja: 0.25 });
assert.deepStrictEqual(sh.map(x => x.id), ['arrachera'], 'justo lo que hay si alcanza');
assert.strictEqual(L.shortageText(sh[0]), 'Inventario insuficiente: se solicitan 2 kg de Arrachera y solo hay 0 kg disponibles');
const mix = L.shortages([{ id: 'ribeye', name: 'Rib Eye', qty: 1.2, unit: 'kg' }, { id: 'ribeye', name: 'Rib Eye', qty: 1.5, unit: 'kg' }], { ribeye: 2 });
assert.deepStrictEqual(mix, [{ id: 'ribeye', name: 'Rib Eye', unit: 'kg', need: 2.7, have: 2 }], 'suma las piezas de distintos pesos del mismo corte');
assert.deepStrictEqual(L.shortages([{ id: 'ribeye', qty: 1.2, unit: 'kg' }, { id: 'ribeye', qty: 1.5, unit: 'kg' }], { ribeye: 2.7 }), [], 'justo alcanza');
assert.strictEqual(L.stockState(0, 'kg', 2), 'out');
assert.strictEqual(L.stockState(2, 'kg', 2), 'low', 'en el minimo = pocas existencias');
assert.strictEqual(L.stockState(2.25, 'kg', 2), 'ok');
assert.strictEqual(L.stockState(3, 'pz'), 'low', 'sin minimo usa 3 pz');

// Forma de pago en el mensaje
L.PRODUCTS.find(p => p.id === 'sazonador').stock = undefined;
assert.ok(L.orderMessage({ sazonador: 1 }, { pago: 'transferencia' }).includes('Pago: Transferencia'));
assert.ok(L.orderMessage({ sazonador: 1 }, { pago: 'tarjeta' }).includes('Pago: Tarjeta (pago en línea con Mercado Pago)'));
assert.ok(!L.orderMessage({ sazonador: 1 }).includes('Pago:'), 'sin forma de pago no se escribe');

console.log('ok');
