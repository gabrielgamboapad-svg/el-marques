// ponytail: estado solo en localStorage del cliente (sellos y cupones se pueden manipular o perder al borrar datos).
// Suficiente para arrancar; mover a un backend con cuenta por telefono cuando el programa de lealtad tenga volumen.
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('marques:' + k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem('marques:' + k, JSON.stringify(v)),
};
let cart = store.get('cart', {});
let stamps = store.get('stamps', 0);
let coupon = store.get('coupon', '');
let orders = store.get('orders', 0);

const $ = s => document.querySelector(s);
const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200); };
const STAR = '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/></svg>';

// ---------- Navegacion ----------
function show(id) {
  if (!document.getElementById(id)) id = 'inicio';
  document.querySelectorAll('.view').forEach(v => (v.hidden = v.id !== id));
  document.querySelectorAll('.tabs button, .topnav button').forEach(b => b.classList.toggle('active', b.dataset.go === id));
  scrollTo(0, 0);
}
document.addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) location.hash = b.dataset.go; });
addEventListener('hashchange', () => show(location.hash.slice(1)));

// ---------- Catalogo ----------
function renderCatalog() {
  const cats = [...new Set(PRODUCTS.map(p => p.cat))];
  $('#catalog').innerHTML = cats.map(cat => `<h2>${cat}</h2><div class="grid">` + PRODUCTS.filter(p => p.cat === cat).map(p => `
    <div class="product has-thumb">
      <div class="thumb">${PHOTOS.includes(p.id) ? `<img src="assets/cortes/${p.id}.jpg" alt="${p.name}" loading="lazy">` : ''}</div>
      <div><div class="name">${p.name}</div><div class="price">${money(p.price)} / ${p.unit}</div></div>
      ${cart[p.id]
        ? `<div class="stepper"><button data-q="${p.id}" data-d="-1" aria-label="Menos">−</button><output>${qtyLabel(cart[p.id], p.unit)}</output><button data-q="${p.id}" data-d="1" aria-label="Más">+</button></div>`
        : `<button class="add" data-q="${p.id}" data-d="1">Agregar</button>`}
    </div>`).join('') + '</div>').join('');
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-q]');
  if (!b) return;
  const wasNew = !cart[b.dataset.q];
  cart = changeQty(cart, b.dataset.q, +b.dataset.d);
  store.set('cart', cart);
  if (wasNew) toast('Agregado a tu pedido');
  render();
});

function renderWeek() {
  $('#weekList').innerHTML = FEATURED.map(id => PRODUCTS.find(p => p.id === id)).map(p => `
    <li><button data-q="${p.id}" data-d="1" aria-label="Agregar 250 g de ${p.name}">
      <span class="n">${p.name}</span>
      <span class="p ${cart[p.id] ? 'in' : ''}">${cart[p.id] ? '✓ ' + qtyLabel(cart[p.id], p.unit) + ' · +250 g' : money(p.price) + '/kg  ＋'}</span>
    </button></li>`).join('') + '<li class="more"><button data-go="cortes">y más…</button></li>';
}

// ---------- Pedido ----------
function renderCart() {
  const lines = cartLines(cart);
  $('#cartEmpty').hidden = lines.length > 0;
  $('#checkout').hidden = lines.length === 0;
  $('#cartList').innerHTML = lines.map(l => `
    <div class="product">
      <div><div class="name">${l.name}</div><div class="line-total">${money(l.price)}/${l.unit} · ${money(l.total)}</div></div>
      <div class="stepper"><button data-q="${l.id}" data-d="-1" aria-label="Menos">−</button><output>${qtyLabel(l.qty, l.unit)}</output><button data-q="${l.id}" data-d="1" aria-label="Más">+</button></div>
    </div>`).join('');
  const total = cartTotal(cart);
  $('#cartTotal').textContent = money(total);
  $('#redeemRow').hidden = stamps < STAMPS_FOR_REWARD;
  $('#rewardName').textContent = REWARD;
  $('#firstRow').hidden = orders > 0;
  $('#couponRow').hidden = !coupon;
  $('#couponRow').innerHTML = `🔥 Cupón del juego <b>${coupon}</b>: 10% de descuento (se aplica al confirmar).`;
  const n = lines.length;
  document.querySelectorAll('[data-badge]').forEach(b => { b.hidden = !n; b.textContent = n; });
  $('#topTotal').textContent = n ? money(total) : '';
  $('#cartPeek').hidden = !n;
  $('#peekText').innerHTML = `${n} ${n === 1 ? 'corte' : 'cortes'} · <b>${money(total)}</b>`;
}

const form = ['fName', 'fAddress', 'fNote'];
form.forEach(id => { $('#' + id).value = store.get(id, ''); $('#' + id).addEventListener('input', e => store.set(id, e.target.value)); });

$('#sendOrder').addEventListener('click', () => {
  const total = cartTotal(cart);
  const redeem = $('#fRedeem').checked;
  const msg = orderMessage(cart, { name: $('#fName').value.trim(), address: $('#fAddress').value.trim(), note: $('#fNote').value.trim(), coupon, redeem, first: orders === 0 });
  window.open(whatsappURL(msg), '_blank');

  const r = applyOrderStamp(redeem ? 0 : stamps, total);
  stamps = r.stamps;
  cart = {}; coupon = ''; orders++;
  store.set('orders', orders); store.set('stamps', stamps); store.set('cart', cart); store.set('coupon', coupon);
  $('#fRedeem').checked = false;
  render();
  toast(r.earned ? '¡Ganaste un sello! ⭐' : '¡Pedido enviado!');
  location.hash = r.earned ? 'lealtad' : 'inicio';
});

// ---------- Lealtad ----------
function renderLoyalty() {
  $('#howStamp').textContent = `Cada pedido desde ${money(MIN_ORDER_FOR_STAMP)} suma un sello a tu tarjeta.`;
  $('#howReward').textContent = `Con ${STAMPS_FOR_REWARD} sellos te llevas: ${REWARD}.`;
  $('#loyaltyRule').textContent = `Gana un sello en cada pedido desde ${money(MIN_ORDER_FOR_STAMP)}. Al completar ${STAMPS_FOR_REWARD} sellos te llevas un regalo.`;
  $('#stamps').innerHTML = Array.from({ length: STAMPS_FOR_REWARD }, (_, i) =>
    i < stamps ? `<div class="stamp on">${STAR}</div>` : `<div class="stamp ${i === STAMPS_FOR_REWARD - 1 ? 'gift' : ''}">${i === STAMPS_FOR_REWARD - 1 ? '🎁' : i + 1}</div>`).join('');
  $('#rewardText').innerHTML = stamps >= STAMPS_FOR_REWARD
    ? `<span class="goldtext">¡Tarjeta completa!</span><br>Canjea <b>${REWARD}</b> en tu próximo pedido.`
    : `Te faltan <b>${STAMPS_FOR_REWARD - stamps}</b> para tu regalo:<br>${REWARD}`;
}

// ---------- Juego: El Termino Perfecto ----------
const today = () => new Date().toISOString().slice(0, 10);
let running = false, pos = 0, raf, zone;
function resetGame() {
  const played = store.get('lastGame', '') === today();
  zone = { from: 40 + Math.random() * 12, width: 11 };
  Object.assign($('#zone').style, { left: zone.from + '%', width: zone.width + '%' });
  $('#needle').style.left = '0%';
  $('#grillBtn').disabled = played;
  $('#grillLabel').textContent = played ? 'Mañana' : '¡Asar!';
  if (played && !running) $('#gameMsg').innerHTML = coupon ? `Tu cupón: <b>${coupon}</b>` : 'Ya jugaste hoy. ¡Vuelve mañana!';
}
function tick(t) {
  pos = 50 - 50 * Math.cos(t / 420);            // va y viene de crudo a quemado
  $('#needle').style.left = pos + '%';
  raf = requestAnimationFrame(tick);
}
$('#grillBtn').addEventListener('click', () => {
  if (!running) {
    running = true; $('#grillLabel').textContent = '¡Ya!'; $('#gameMsg').textContent = 'Espera el término medio…';
    raf = requestAnimationFrame(tick);
    return;
  }
  cancelAnimationFrame(raf); running = false;
  store.set('lastGame', today());
  if (pos >= zone.from && pos <= zone.from + zone.width) {
    coupon = 'MARQUES-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    store.set('coupon', coupon);
    $('#gameMsg').innerHTML = `¡Término perfecto! 🥩<br>Cupón 10%: <b>${coupon}</b><br><span class="muted small">Se agrega solo a tu próximo pedido.</span>`;
  } else {
    $('#gameMsg').textContent = pos < zone.from ? 'Muy crudo… ¡vuelve mañana!' : 'Se te quemó… ¡vuelve mañana!';
  }
  $('#grillBtn').disabled = true; $('#grillLabel').textContent = 'Mañana';
  renderCart();
});

// ---------- Banners de promocion (uno por pantalla) ----------
function renderPromos() {
  const set = (k, v) => document.querySelectorAll(`[data-js="${k}"]`).forEach(e => (e.textContent = v));
  const total = cartTotal(cart);
  const need = Math.max(0, MIN_ORDER_FOR_STAMP - total);
  const left = STAMPS_FOR_REWARD - stamps;
  const ready = left <= 0;
  const sellos = n => `${n} ${n === 1 ? 'sello' : 'sellos'}`;

  document.querySelectorAll('[data-js="dots"]').forEach(e => (e.innerHTML = Array.from({ length: STAMPS_FOR_REWARD },
    (_, i) => `<i class="${i < stamps ? 'on' : i === stamps ? 'next' : ''}"></i>`).join('')));
  document.querySelectorAll('[data-js="bar"]').forEach(e => (e.style.width = (ready ? 100 : Math.min(100, (total / MIN_ORDER_FOR_STAMP) * 100)) + '%'));

  set('topStamps', `${Math.min(stamps, STAMPS_FOR_REWARD)}/${STAMPS_FOR_REWARD}`);
  set('homeTitle', ready ? '¡Tu regalo está listo!' : `Junta ${STAMPS_FOR_REWARD} sellos y gana`);
  set('homeText', ready ? `Canjea ${REWARD} en tu próximo pedido.` : `${REWARD}. Llevas ${sellos(stamps)}: cada pedido desde ${money(MIN_ORDER_FOR_STAMP)} suma uno.`);
  set('needTitle', ready ? '¡Tienes un regalo por canjear!' : need ? `Te faltan ${money(need)} para tu sello` : '¡Este pedido gana un sello!');
  set('needText', ready ? `Márcalo al enviar tu pedido: ${REWARD}.` : `Llevas ${stamps} de ${STAMPS_FOR_REWARD} · Al completar tu tarjeta: ${REWARD}.`);
  set('lealTitle', ready ? '¡Tarjeta completa!' : `Solo ${sellos(left)} más`);
  set('lealText', ready ? `Canjea ${REWARD} en tu próximo pedido.` : `y te llevas ${REWARD}. Cada pedido desde ${money(MIN_ORDER_FOR_STAMP)} suma un sello.`);
}

function render() { renderPromos(); renderWeek(); renderCatalog(); renderCart(); renderLoyalty(); }
render(); resetGame();
show(location.hash.slice(1) || 'inicio');
