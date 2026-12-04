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

assert.deepStrictEqual(L.applyOrderStamp(0, L.MIN_ORDER_FOR_STAMP - 1), { stamps: 0, earned: false, rewardReady: false });
assert.deepStrictEqual(L.applyOrderStamp(5, 900), { stamps: 6, earned: true, rewardReady: true });
assert.deepStrictEqual(L.applyOrderStamp(6, 900), { stamps: 6, earned: false, rewardReady: true }, 'no pasa de 6 hasta canjear');

const msg = L.orderMessage({ arrachera: 1 }, { name: 'Ana', redeem: true });
assert.ok(msg.includes('Arrachera — 1 kg = $279') && msg.includes('Nombre: Ana') && msg.includes(L.REWARD));
assert.ok(!msg.includes('Cupón') && msg.startsWith('*Pedido El Marqués Meat Boutique*\n\n•'), 'sin campos vacios, con separadores');
assert.ok(L.orderMessage({ arrachera: 1 }, { first: true }).includes('primera compra'));
assert.ok(!msg.includes('primera compra'));
assert.ok(L.FEATURED.every(id => L.PRODUCTS.some(p => p.id === id)), 'destacados existen en catalogo');
assert.ok(L.PHOTOS.every(id => require('fs').existsSync(`assets/cortes/${id}.jpg`)), 'cada id en PHOTOS tiene su archivo');
assert.ok(L.whatsappURL('a b&c').endsWith('?text=a%20b%26c'));

console.log('ok');
