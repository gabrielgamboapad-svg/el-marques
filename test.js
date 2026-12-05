// node test.js
const assert = require('assert');
const L = require('./logic.js');

let cart = {};
cart = L.changeQty(cart, 'ribeye', 1);
cart = L.changeQty(cart, 'ribeye', 1);          // 0.5 kg
cart = L.changeQty(cart, 'sazonador', 1);       // 1 pz
assert.deepStrictEqual(cart, { ribeye: 0.5, sazonador: 1 });
assert.strictEqual(L.cartTotal(cart), 349 * 0.5 + 59);
cart = L.changeQty(L.changeQty(cart, 'sazonador', -1), 'sazonador', -1);
assert.deepStrictEqual(cart, { ribeye: 0.5 }, 'no negativos, se elimina en 0');

assert.strictEqual(L.qtyLabel(0.75, 'kg'), '750 g');
assert.strictEqual(L.qtyLabel(1.5, 'kg'), '1.5 kg');

const o = (day, total, status, redeem = false) => ({ created_at: `2026-01-${String(day).padStart(2, '0')}`, total, status, redeem });
const M = L.MIN_ORDER_FOR_STAMP;
assert.deepStrictEqual(L.stampsFromOrders([]), { stamps: 0, pending: 0 });
assert.deepStrictEqual(L.stampsFromOrders([o(2, M, 'confirmado'), o(1, M - 1, 'confirmado'), o(3, String(M), 'pendiente'), o(4, M, 'cancelado')]), { stamps: 1, pending: 1 }, 'solo confirmados >= minimo; total puede venir como texto');
assert.strictEqual(L.stampsFromOrders(Array.from({ length: 9 }, (_, i) => o(i + 1, M, 'confirmado'))).stamps, L.STAMPS_FOR_REWARD, 'no pasa del maximo');
assert.strictEqual(L.stampsFromOrders([...Array.from({ length: 6 }, (_, i) => o(i + 1, M, 'confirmado')), o(7, M, 'confirmado', true)]).stamps, 1, 'canjear reinicia y el mismo pedido suma');
assert.strictEqual(L.stampsFromOrders([o(1, M, 'confirmado'), o(2, 100, 'pendiente', true)]).stamps, 1, 'canje pendiente no reinicia');
assert.strictEqual(L.stampsFromOrders([o(1, M, 'entregado'), o(2, M, 'confirmado')]).stamps, 2, 'entregado tambien cuenta sello');

const msg = L.orderMessage({ arrachera: 1 }, { name: 'Ana', redeem: true });
assert.ok(msg.includes('Arrachera — 1 kg × $279/kg = $279') && msg.includes('Nombre: Ana') && msg.includes(L.REWARD));
assert.ok(msg.includes('Cupón: ninguno') && msg.startsWith('*Pedido El Marqués Meat Boutique*\nEstado: Enviado, pendiente de confirmación\n\n•'), 'estado, separadores y cupon explicito');
assert.ok(L.orderMessage({ arrachera: 1 }, { first: true }).includes('primera compra'));
assert.ok(!msg.includes('primera compra'));
assert.ok(L.PHOTOS.every(id => require('fs').existsSync(`assets/cortes/${id}.jpg`)), 'cada id en PHOTOS tiene su archivo');
assert.ok(L.orderMessage({ arrachera: 1 }, { code: 42 }).startsWith('*Pedido El Marqués Meat Boutique* #42\n'), 'numero de pedido en el mensaje');
assert.strictEqual(L.recomputeTotal([{ id: 'ribeye', qty: 0.5 }, { id: 'sazonador', qty: 1 }]), 349 * 0.5 + 59);
assert.strictEqual(L.recomputeTotal([{ id: 'nope', qty: 1 }]), null, 'corte desconocido');
assert.strictEqual(L.recomputeTotal([{ id: 'ribeye', qty: -1 }]), null, 'cantidad invalida');
assert.strictEqual(L.slugify('Costilla Cargada'), 'costilla-cargada');
assert.strictEqual(L.slugify('Picaña Añeja!!'), 'picana-aneja', 'sin acentos ni simbolos');
assert.strictEqual(L.slugify('Rib Eye', ['rib-eye', 'rib-eye-2']), 'rib-eye-3', 'no repite claves');
assert.ok(/^[a-z0-9-]{2,40}$/.test(L.slugify('x'.repeat(80))) && /^[a-z0-9-]{2,40}$/.test(L.slugify('ñ')), 'cumple la regla de la base de datos');
assert.deepStrictEqual(L.productFromRow({ idproducto: 7, clave: 'ribeye', nombre: 'Rib Eye', categoria: 'Res', precio: '349.00', unidad: 'kg', activo: true, existencia: '0.750' }),
  { id: 'ribeye', dbId: 7, cat: 'Res', name: 'Rib Eye', price: 349, unit: 'kg', active: true, stock: 0.75 });

// Tope por existencia: hay 0.6 kg de Rib Eye -> se pueden pedir 500 g (pasos de 250 g), no 750 g
const saved = L.PRODUCTS.map(p => ({ ...p }));
const rib = L.PRODUCTS.find(p => p.id === 'ribeye'), saz = L.PRODUCTS.find(p => p.id === 'sazonador');
rib.stock = 0.6; saz.stock = 0;
assert.strictEqual(L.maxQty(rib), 0.5);
assert.strictEqual(L.maxQty(saz), 0, 'agotado');
assert.strictEqual(L.maxQty({ unit: 'kg' }), Infinity, 'sin dato de existencia no limita');
let c2 = L.changeQty(L.changeQty({}, 'ribeye', 1), 'ribeye', 1);
assert.deepStrictEqual(c2, { ribeye: 0.5 });
assert.strictEqual(L.changeQty(c2, 'ribeye', 1), c2, 'pasarse regresa el mismo carrito');
assert.strictEqual(L.changeQty({}, 'sazonador', 1).sazonador, undefined, 'agotado no se agrega');
assert.deepStrictEqual(L.changeQty(c2, 'ribeye', -1), { ribeye: 0.25 }, 'quitar siempre se puede');
assert.deepStrictEqual(L.clampCart({ ribeye: 1, sazonador: 2, arrachera: 1, nope: 1 }), { cart: { ribeye: 0.5, arrachera: 1 }, changed: ['Rib Eye', 'Sazonador'] });
L.PRODUCTS.splice(0, L.PRODUCTS.length, ...saved);

assert.strictEqual(L.toKg(500, 'g'), 0.5);
assert.strictEqual(L.toKg(1250, 'g'), 1.25);
assert.strictEqual(L.toKg(2.5, 'kg'), 2.5);
assert.strictEqual(L.toKg(3, 'pz'), 3);
assert.strictEqual(L.toKg(0.4, 'g'), 0, 'menos de 1 g no cuenta');
assert.strictEqual(L.toKg('', 'kg'), 0);
// Juego / cupon
const t0 = new Date(2026, 11, 5, 20, 30);                       // 5 dic 2026, 8:30 pm local
assert.strictEqual(L.localDay(t0), '2026-12-05', 'dia local, no UTC');
const exp = L.couponExpiry(t0);
assert.deepStrictEqual([exp.getDate(), exp.getMonth(), exp.getHours(), exp.getMinutes()], [12, 11, 23, 59], 'vence a los 7 dias al final del dia');
assert.ok(L.isCouponValid({ code: 'MARQUES-AB12', expires: exp.toISOString() }, t0));
assert.ok(!L.isCouponValid({ code: 'MARQUES-AB12', expires: exp.toISOString() }, new Date(2026, 11, 13, 0, 1)), 'vencido');
assert.ok(!L.isCouponValid(null) && !L.isCouponValid(''), 'sin cupon');
assert.strictEqual(L.msToMidnight(t0), 3.5 * 3600e3, 'faltan 3 h 30 min para volver a jugar');
assert.ok(L.orderMessage({ arrachera: 1 }, { phone: '5512345678', code: 'W-AB12CD' }).includes('WhatsApp: 5512345678'));
// Pruebas / revision / descuento en sellos
assert.deepStrictEqual(L.stampsFromOrders([{ ...o(1, M, 'confirmado'), es_prueba: true }, o(2, M, 'revision')]), { stamps: 0, pending: 1 }, 'prueba no cuenta; revision es pendiente');
assert.strictEqual(L.stampsFromOrders([{ ...o(1, M - 50, 'confirmado'), subtotal: M }]).stamps, 1, 'el sello se mide antes del descuento');
// Cupon: descuento y mensaje
assert.deepStrictEqual(L.applyDiscount(200, 10), { subtotal: 200, descuento: 20, total: 180 });
assert.deepStrictEqual(L.applyDiscount(72.25, 10), { subtotal: 72.25, descuento: 7.23, total: 65.02 }, 'mismo redondeo que la base de datos');
const mc = L.orderMessage({ arrachera: 1 }, { coupon: { code: 'MARQUES-AB12CD', pct: 10, until: '12 dic' } });
assert.ok(mc.includes('Subtotal: $279') && mc.includes('Descuento 10% (cupón MARQUES-AB12CD, vence 12 dic): -$27.90') && mc.includes('*Total estimado: $251.10*'), mc);
// Inventario insuficiente
const sh = L.shortages([{ id: 'arrachera', name: 'Arrachera', qty: 2, unit: 'kg' }, { id: 'aguja', name: 'Aguja', qty: 0.25, unit: 'kg' }], { aguja: 0.25 });
assert.deepStrictEqual(sh.map(x => x.id), ['arrachera'], 'justo lo que hay si alcanza');
assert.strictEqual(L.shortageText(sh[0]), 'Inventario insuficiente: se solicitan 2 kg de Arrachera y solo hay 0 kg disponibles');
assert.ok(L.whatsappURL('a b&c').endsWith('?text=a%20b%26c'));


// Etapas: estado de existencia y mensaje completo de WhatsApp
assert.strictEqual(L.stockState(0, 'kg', 2), 'out');
assert.strictEqual(L.stockState(2, 'kg', 2), 'low', 'en el minimo = pocas existencias');
assert.strictEqual(L.stockState(2.25, 'kg', 2), 'ok');
assert.strictEqual(L.stockState(3, 'pz'), 'low', 'sin minimo usa 3 pz');
const full = L.orderMessage({ arrachera: 1, sazonador: 2 }, { name: 'Ana', phone: '5512345678', address: 'Calle 1', note: 'Grueso', code: 'W-AB12CD',
  coupon: { code: 'MARQUES-AB12CD', pct: 10, until: '12 dic' } });
for (const part of ['#W-AB12CD', 'Sazonador — 2 pz × $59/pz = $118', 'Subtotal: $397', '-$39.70', 'Total estimado: $357.30', 'Nombre: Ana',
  'WhatsApp: 5512345678', 'Entrega: Calle 1', 'Nota: Grueso', 'MARQUES-AB12CD', 'peso final y el total definitivo se confirman por WhatsApp'])
  assert.ok(full.includes(part), 'mensaje incluye ' + part);

console.log('ok');
