// Cuentas y sellos en Supabase (proyecto el-marques). La clave publicable es segura en el navegador:
// las reglas RLS solo dejan a cada cliente ver sus datos y crear pedidos 'pendiente'.
const sb = supabase.createClient('https://sejvparxskffuxfzkodm.supabase.co', 'sb_publishable_fO0nm_pHo2SpbYjmr-sM8Q_1FHAFVLK');
// ponytail: carrito, cupon del juego y ultimo juego siguen en localStorage (no valen dinero por si solos;
// la carniceria valida el cupon al confirmar). Moverlos a Supabase si se vuelven abusables.
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('marques:' + k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem('marques:' + k, JSON.stringify(v)),
};
let cart = store.get('cart', {});
// Cupon del juego: { code, pct, expires }. El formato viejo (solo texto) se migra con la vigencia normal.
let coupon = (c => (typeof c === 'string' && c ? { code: c, pct: COUPON_PCT, expires: couponExpiry().toISOString() } : c || null))(store.get('coupon', null));
if (coupon && !isCouponValid(coupon)) coupon = null;
store.set('coupon', coupon);
// El cupon se guarda al ganarlo; solo descuenta cuando el cliente lo aplica (puede guardarlo para otro pedido).
let couponOn = !!coupon && store.get('couponOn', true);
const activeCoupon = () => (coupon && couponOn && isCouponValid(coupon) ? coupon : null);
const couponLine = () => (coupon && isCouponValid(coupon)
  ? `<span class="drawer-coupon">Cupón <b>${coupon.code}</b> · ${coupon.pct}% · vence el ${fmtDay(coupon.expires)}${couponOn ? ' · aplicado a tu pedido' : ''}</span>` : '');
let shop = {}, cartNotice = '', guestOrders = [];
const fmtDay = iso => new Date(iso).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
const couponText = c => `${c.code} (${c.pct}% de descuento, vence el ${fmtDay(c.expires)})`;
let user = null, profile = null, orderList = [], stamps = 0, pending = 0, redeemOpen = false, isAdmin = false, ordersSig = '';

const $ = s => document.querySelector(s);
const toast = (msg, ms = 2200) => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms); };
const STAR = '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/></svg>';

// ---------- Navegacion ----------
function show(id) {
  id = String(id).split(/[?&]/)[0];               // el regreso del banco (3D Secure) trae ?parametros pegados al hash
  if (isAdmin) id = 'admin';                         // la cuenta admin solo usa el Panel
  else if (!document.getElementById(id) || id === 'admin') id = 'inicio';
  if (id === 'admin') refreshAdmin();
  if (id === 'pedidos') markOrdersSeen();
  if (id === 'pedido' && !isAdmin) loadCatalog().then(render);   // existencia al dia antes de revisar el pedido
  document.querySelectorAll('.view').forEach(v => (v.hidden = v.id !== id));
  document.querySelectorAll('.topnav button, .drawer-nav button').forEach(b => {
    const on = b.dataset.go === id;
    b.classList.toggle('active', on);
    on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  });
  updatePeek();
  scrollTo(0, 0);
}
document.addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) location.hash = b.dataset.go; });
addEventListener('hashchange', () => show(location.hash.slice(1)));

// ---------- Catalogo ----------
// Tarjeta: precio por pieza, pesos que hay, lo que ya lleva y "Ver producto" (ahi elige peso y piezas).
const priceFrom = p => {
  const w = sizesOf(p);
  return p.unit === 'pz' ? `${money(p.price)} por pieza` : w.length ? `Desde ${money(piecePrice(p, w[0]))} la pieza` : `${money(p.price)} el kg`;
};
const inCart = p => cartLines(cart).filter(l => l.id === p.id).reduce((n, l) => n + l.piezas, 0);
const sinPesos = p => p.unit !== 'pz' && !sizesOf(p).length;
function cardNote(p) {
  if (sinPesos(p)) return '<div class="stock-note">Pesos de pieza por definir · pregúntanos por WhatsApp</div>';
  if (!inStock(p)) return '<div class="stock-note out">Sin existencia · pronto tendremos más</div>';
  if (p.stock !== undefined && stockState(p.stock, p.unit) === 'low') return '<div class="stock-note">Pocas existencias</div>';
  return '';
}
const noMoreMsg = (p, key) => {
  const m = maxPieces(cart, key), { peso } = parseKey(key);
  return m <= 0 ? `${p.name}${peso ? ` de ${gramsLabel(peso)}` : ''} está agotado por ahora. ¡Pronto tendremos más!`
    : `Solo hay ${piecesLabel(m)}${peso ? ` de ${gramsLabel(peso)}` : ''} de ${p.name}. ¡Pronto tendremos más!`;
};

function renderCatalog() {
  const list = PRODUCTS.filter(p => p.active !== false);
  const cats = [...new Set(list.map(p => p.cat))];
  $('#catalog').innerHTML = cats.map(cat => `<h2>${escapeHtml(cat)}</h2><div class="grid">` + list.filter(p => p.cat === cat).map(p => {
    const n = inCart(p), out = !inStock(p);
    return `<div class="product has-thumb ${out ? 'out' : ''}">
      <div class="thumb">${PHOTOS.includes(p.id) ? `<img src="assets/cortes/${p.id}.jpg" alt="${escapeHtml(p.name)}" loading="lazy">` : ''}${out && !sinPesos(p) ? '<span class="soldout">Agotado</span>' : ''}</div>
      <div><div class="name">${escapeHtml(p.name)}</div><div class="price">${priceFrom(p)}</div>
        ${p.unit === 'pz' || sinPesos(p) ? '' : `<div class="p-info"><span>Piezas de ${sizesOf(p).map(gramsLabel).join(', ')} · ${money(p.price)} el kg</span></div>`}
        ${n ? `<div class="p-info"><span class="est">En tu pedido: ${piecesLabel(n)}</span></div>` : ''}${cardNote(p)}</div>
      <button class="add" data-view="${p.id}">Ver producto</button>
    </div>`;
  }).join('') + '</div>').join('');
}

// ---------- Ver producto: peso de la pieza y cuantas piezas ----------
const pdDlg = $('#productDialog');
let pd = null;                                       // { id, peso, n }
function openProduct(id) {
  const p = PRODUCTS.find(x => x.id === id);
  if (!p) return;
  const sizes = sizesOf(p);
  const peso = sizes.find(w => cart[cartKey(id, w)]) ?? sizes.find(w => maxPieces(cart, cartKey(id, w)) > 0) ?? sizes[0] ?? null;
  pd = { id, peso, n: cart[cartKey(id, peso)] || 1 };
  renderProduct();
  if (!pdDlg.open) pdDlg.showModal();
}
function renderProduct() {
  const p = PRODUCTS.find(x => x.id === pd.id), sizes = sizesOf(p), key = cartKey(p.id, pd.peso);
  const max = sinPesos(p) ? 0 : maxPieces(cart, key), has = cart[key] || 0, each = sinPesos(p) ? 0 : piecePrice(p, pd.peso);
  pd.n = Math.max(1, Math.min(pd.n, Math.max(1, max)));
  $('#pdImg').hidden = !PHOTOS.includes(p.id);
  if (PHOTOS.includes(p.id)) { $('#pdImg').src = `assets/cortes/${p.id}.jpg`; $('#pdImg').alt = p.name; }
  $('#pdName').textContent = p.name;
  $('#pdPrice').textContent = p.unit === 'pz' ? `${money(p.price)} por pieza` : `${money(p.price)} el kg · cada pieza cuesta según su peso`;
  $('#pdSizes').innerHTML = p.unit === 'pz' ? ''
    : sizes.length ? '<span class="pd-label">Peso de la pieza</span><div class="pd-chips" role="radiogroup" aria-label="Peso de la pieza">' + sizes.map(w => {
        const m = maxPieces(cart, cartKey(p.id, w)), on = w === pd.peso;
        return `<button type="button" class="chip ${on ? 'on' : ''}" role="radio" aria-checked="${on}" data-size="${w}" ${m <= 0 ? 'disabled' : ''}>
          <b>${gramsLabel(w)}</b><span>${money(piecePrice(p, w))}</span>${m <= 0 ? '<small>Agotado</small>' : ''}</button>`;
      }).join('') + '</div>'
    : '<p class="pd-avail">Aún no definimos los pesos de pieza de este corte. Pregúntanos por WhatsApp.</p>';
  $('#pdQty').textContent = pd.n;
  $('#pdMinus').disabled = pd.n <= 1;
  $('#pdPlus').disabled = pd.n >= max;
  $('#pdAvail').textContent = sinPesos(p) ? '' : max <= 0 ? 'Agotado por ahora · ¡pronto tendremos más!'
    : max === Infinity ? '' : `Disponibles: ${piecesLabel(max)}${pd.peso ? ` de ${gramsLabel(pd.peso)}` : ''}`;
  $('#pdTotal').innerHTML = max > 0 ? `${piecesLabel(pd.n)}${pd.peso ? ` de ${gramsLabel(pd.peso)} (≈ ${fmtNum(Math.round(pd.n * pd.peso * 1000) / 1000)} kg)` : ''} · <b>${money(Math.round(each * pd.n * 100) / 100)}</b>` : '';
  $('#pdAdd').disabled = max <= 0;
  $('#pdAdd').textContent = !user ? 'Crear cuenta para pedir' : has ? 'Actualizar mi pedido' : 'Agregar al pedido';
  $('#pdRemove').hidden = !has || !user;
}
document.addEventListener('click', e => { const v = e.target.closest('[data-view]'); if (v) openProduct(v.dataset.view); });
pdDlg.addEventListener('click', e => {
  if (e.target === pdDlg || e.target.closest('[data-close]')) return pdDlg.close();
  const sz = e.target.closest('[data-size]');
  if (sz) { pd.peso = Number(sz.dataset.size); pd.n = cart[cartKey(pd.id, pd.peso)] || 1; renderProduct(); }
});
$('#pdMinus').addEventListener('click', () => { pd.n--; renderProduct(); });
$('#pdPlus').addEventListener('click', () => { pd.n++; renderProduct(); });
$('#pdAdd').addEventListener('click', () => {
  // Cuenta obligatoria para armar el pedido (la base de datos tambien rechaza pedidos sin cuenta).
  if (!user) { pdDlg.close(); return openAuth('signup', `Crea tu cuenta para armar tu pedido: te regalamos ${WELCOME_STAMPS} sellos.`); }
  const p = PRODUCTS.find(x => x.id === pd.id), key = cartKey(pd.id, pd.peso), next = setPieces(cart, key, pd.n);
  if (next === cart) return toast(noMoreMsg(p, key), 3500);
  cart = next; cartNotice = ''; store.set('cart', cart);
  pdDlg.close();
  toast(`${p.name}: ${itemLabel({ piezas: pd.n, peso: pd.peso })} en tu pedido`);
  render();
});
$('#pdRemove').addEventListener('click', () => {
  cart = setPieces(cart, cartKey(pd.id, pd.peso), 0); store.set('cart', cart);
  pdDlg.close(); toast('Quitado de tu pedido'); render();
});
// En el carrito: mas o menos piezas del mismo peso
document.addEventListener('click', e => {
  const b = e.target.closest('[data-pz]');
  if (!b) return;
  const key = b.dataset.pz, next = setPieces(cart, key, (cart[key] || 0) + Number(b.dataset.d));
  if (next === cart) return toast(noMoreMsg(PRODUCTS.find(p => p.id === parseKey(key).id), key), 3500);
  cart = next; cartNotice = ''; store.set('cart', cart);
  render();
});

// ---------- Pedido ----------
const userPhone = () => (user ? String(profile?.phone || '').replace(/\D/g, '') : '');
function updatePeek() {
  const view = document.querySelector('.view:not([hidden])')?.id;
  const hide = !cartLines(cart).length || isAdmin || view === 'pedido' || view === 'admin';
  $('#cartPeek').hidden = hide;
  document.body.classList.toggle('has-peek', !hide);
}
// Usa el 10% de su tarjeta completa (no se combina con el cupon del juego)
const useReward = () => !!user && $('#fRedeem').checked && stamps >= STAMPS_FOR_REWARD && !redeemOpen;
function renderCart() {
  const lines = cartLines(cart), redeem = useReward(), c = redeem ? null : activeCoupon();
  $('#cartEmpty').hidden = lines.length > 0;
  $('#checkout').hidden = lines.length === 0;
  $('#stockNotice').hidden = !cartNotice;
  $('#stockNotice').textContent = cartNotice;
  // Urgencia: las existencias no se apartan hasta que confirmamos el pedido.
  const isLow = l => l.stock !== undefined && stockState(l.stock, l.unit) !== 'ok';
  const low = lines.filter(isLow);
  $('#hurryNote').hidden = !lines.length;
  $('#hurryNote').innerHTML = low.length
    ? `<span><b>¡Haz tu pedido pronto!</b> Quedan pocas piezas de ${[...new Set(low.map(l => escapeHtml(l.name)))].join(', ')} y se pueden agotar.</span>`
    : '<span><b>Envía tu pedido pronto:</b> otros clientes también están pidiendo y las existencias cambian durante el día.</span>';
  $('#hurryNote').classList.toggle('urgent', low.length > 0);
  $('#cartList').innerHTML = lines.map(l => `
    <div class="product">
      <div><div class="name">${escapeHtml(l.name)}</div><div class="line-total">${itemLabel(l)} · ${money(l.each)} c/u = <b>${money(l.total)}</b></div>
        ${l.unit === 'pz' ? '' : `<div class="p-info"><span>≈ ${fmtNum(l.qty)} kg · ${money(l.price)} el kg</span></div>`}${isLow(l) ? '<div class="stock-note">Pocas existencias</div>' : ''}
        <button type="button" class="link-btn" data-view="${l.id}">Cambiar peso</button></div>
      <div class="stepper"><button data-pz="${l.key}" data-d="-1" aria-label="Una pieza menos">−</button><output>${l.piezas} pz</output><button data-pz="${l.key}" data-d="1" aria-label="Una pieza más" ${l.piezas >= maxPieces(cart, l.key) ? 'class="at-max"' : ''}>+</button></div>
    </div>`).join('');
  const total = cartTotal(cart);
  const t = applyDiscount(total, redeem ? REWARD_PCT : c ? c.pct : 0);     // la base de datos vuelve a calcular precios y descuento
  $('#cartTotal').textContent = money(t.total);
  $('#subRow').hidden = $('#discRow').hidden = !redeem && !c;
  $('#cartSubtotal').textContent = money(t.subtotal);
  $('#cartDiscount').textContent = '-' + money(t.descuento);
  $('#discLabel').textContent = redeem ? `Descuento ${REWARD_PCT}% (tarjeta de ${STAMPS_FOR_REWARD} sellos)` : c ? `Descuento ${c.pct}% (cupón ${c.code})` : '';
  const min = Number(shop.compra_minima) || 0;
  $('#minNote').hidden = !(min > 0 && total < min);
  $('#minNote').textContent = `Compra mínima ${money(min)}: te faltan ${money(Math.max(0, min - total))}.`;
  $('#rewardName').textContent = REWARD;
  $('#firstRow').hidden = !user || orderList.length > 0;
  const own = coupon && isCouponValid(coupon) ? coupon : null;
  $('#couponRow').hidden = !own;
  if (own) $('#couponRow').innerHTML = redeem
    ? `Usas el ${REWARD_PCT}% de tu tarjeta en este pedido: tu cupón <b>${own.code}</b> se guarda para otro pedido (no se combinan).`
    : couponOn
    ? `Cupón <b>${own.code}</b>: ${own.pct}% de descuento aplicado · vence el ${fmtDay(own.expires)}${Number(own.minimo) > 0 ? ` · compra mínima ${money(Number(own.minimo))}` : ''}.
       <button type="button" class="link-btn" data-coupon="off">Guardarlo para otro pedido</button>`
    : `Tienes el cupón <b>${own.code}</b> (${own.pct}%, vence el ${fmtDay(own.expires)}). <button type="button" class="btn gold small-btn" data-coupon="on">Aplicar cupón a mi pedido</button>`;
  $('#redeemRow').hidden = !user || stamps < STAMPS_FOR_REWARD || redeemOpen;
  $('#phoneRow').hidden = userPhone().length === 10;
  // Sin cuenta no se puede enviar: invitacion a entrar o registrarse
  $('#guestNote').hidden = !!user || !lines.length;
  $('#guestNote').innerHTML = `<b>Entra a tu cuenta para enviar tu pedido.</b> Si aún no tienes, créala gratis: te regalamos ${WELCOME_STAMPS} sellos y cada pedido desde ${money(MIN_ORDER_FOR_STAMP)} suma uno.
    <span class="guest-actions"><button type="button" data-auth="signup">Crear cuenta</button><button type="button" data-auth="login">Ya tengo cuenta</button></span>`;
  $('#sendOrder').hidden = !user;
  const n = lines.reduce((a, l) => a + l.piezas, 0);
  document.querySelectorAll('[data-badge]').forEach(b => { b.hidden = !n; b.textContent = n; });
  $('#topTotal').textContent = n ? money(t.total) : '';
  $('#peekText').innerHTML = `${piecesLabel(n)} · <b>${money(t.total)}</b>`;
  updatePeek();
}
$('#fRedeem').addEventListener('change', render);

const form = ['fName', 'fPhone', 'fAddress', 'fNote'];
const PAY_SHORT = { tarjeta: 'tarjeta', transferencia: 'transferencia', contraentrega: 'contra entrega' };
const payPick = () => document.querySelector('input[name="pago"]:checked')?.value || '';
document.querySelectorAll('input[name="pago"]').forEach(r => {
  r.checked = r.value === store.get('fPago', '');
  r.addEventListener('change', () => { store.set('fPago', r.value); $('#checkoutMsg').textContent = ''; });
});
form.forEach(id => { $('#' + id).value = store.get(id, ''); $('#' + id).addEventListener('input', e => { store.set(id, e.target.value); $('#checkoutMsg').textContent = ''; }); });

// Datos que se piden al revisar: nombre, WhatsApp (si no lo tenemos) y entrega. Tambien compra minima y cupon.
function checkoutError() {
  const sub = cartTotal(cart), min = Number(shop.compra_minima) || 0, c = activeCoupon();
  if (min > 0 && sub < min) return [null, `La compra mínima es de ${money(min)}. Te faltan ${money(min - sub)}.`];
  if (c && Number(c.minimo) > sub) return [null, `Tu cupón aplica en compras desde ${money(Number(c.minimo))}. Agrega más cortes o guárdalo para otro pedido.`];
  if ($('#fName').value.trim().length < 2) return ['fName', 'Escribe tu nombre para tu pedido.'];
  if (userPhone().length !== 10 && $('#fPhone').value.replace(/\D/g, '').length !== 10) return ['fPhone', 'Escribe tu WhatsApp a 10 dígitos para confirmarte el pedido.'];
  if ($('#fAddress').value.trim().length < 3) return ['fAddress', 'Escribe tu dirección de entrega o "recojo en tienda".'];
  if (!payPick()) return [null, 'Elige cómo vas a pagar: tarjeta, transferencia o contra entrega.'];
  return null;
}
const orderPhone = () => (userPhone().length === 10 ? userPhone() : $('#fPhone').value.replace(/\D/g, ''));
const reviewDlg = $('#reviewDialog'), sentDlg = $('#sentDialog');
let sending = false;

$('#sendOrder').addEventListener('click', async () => {
  const err = checkoutError();
  if (!user) return openAuth('login', 'Entra a tu cuenta para enviar tu pedido.');
  if (err) { $('#checkoutMsg').textContent = err[1]; return err[0] && $('#' + err[0]).focus(); }
  if (await loadCatalog()) return render();            // la existencia cambio: el aviso queda arriba del carrito
  openReview();
});
function openReview() {
  const lines = cartLines(cart), redeem = useReward(), c = redeem ? null : activeCoupon();
  const t = applyDiscount(cartTotal(cart), redeem ? REWARD_PCT : c ? c.pct : 0);
  const address = $('#fAddress').value.trim(), note = $('#fNote').value.trim();
  const row = (k, v) => `<div><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`;
  const disc = redeem ? `Tarjeta completa (${REWARD_PCT}%)` : c ? `Cupón ${c.code} (${c.pct}%)` : '';
  $('#reviewBody').innerHTML = `<table class="order-detail"><thead><tr><th>Corte</th><th class="num">Piezas</th><th class="num">c/u</th><th class="num">Importe</th></tr></thead><tbody>`
    + lines.map(l => `<tr><td>${escapeHtml(l.name)}</td><td class="num">${itemLabel(l)}</td><td class="num">${money(l.each)}</td><td class="num">${money(l.total)}</td></tr>`).join('')
    + `</tbody><tfoot>${disc ? `<tr class="sub"><td colspan="3">Subtotal</td><td class="num">${money(t.subtotal)}</td></tr><tr class="sub"><td colspan="3">${escapeHtml(disc)}</td><td class="num">-${money(t.descuento)}</td></tr>` : ''}
       <tr><td colspan="3">Total estimado</td><td class="num">${money(t.total)}</td></tr></tfoot></table>
    <dl class="review-data">${row('Nombre', $('#fName').value.trim())}${row('WhatsApp', orderPhone())}${row(/recoj/i.test(address) ? 'Recoger' : 'Entrega', address)}
      ${row('Nota', note || 'Sin nota')}${row('Pago', PAY_LABEL[payPick()])}${row('Descuento', redeem ? `${REWARD_PCT}% de tu tarjeta de ${STAMPS_FOR_REWARD} sellos` : c ? `Cupón ${c.code} · ${c.pct}% · vence el ${fmtDay(c.expires)}` : 'Ninguno')}</dl>
    <p class="muted small">El peso de cada pieza puede variar un poco al cortar: te confirmamos el total por WhatsApp.</p>`;
  $('#reviewOk').checked = false; $('#reviewSend').disabled = true; $('#reviewMsg').textContent = '';
  reviewDlg.showModal();
}
$('#reviewOk').addEventListener('change', e => ($('#reviewSend').disabled = !e.target.checked || sending));
$('#reviewSend').addEventListener('click', sendOrder);   // sigue siendo el clic del cliente: WhatsApp no se bloquea
for (const d of [reviewDlg, sentDlg]) d.addEventListener('click', e => {
  if (e.target === d || e.target.closest('[data-close], [data-auth]')) d.close();
});

// Codigo del pedido: se genera una vez por carrito. Si el envio se repite (doble clic, red lenta) la base de datos
// rechaza el mismo codigo y lo tomamos como ya enviado: nunca se crean dos pedidos.
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function orderCode() {
  const sig = JSON.stringify(cart), saved = store.get('pendingCode', null);
  if (saved && saved.sig === sig) return saved.code;
  const code = 'P-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), b => CODE_CHARS[b % 32]).join('');
  store.set('pendingCode', { code, sig });
  return code;
}

async function sendOrder() {
  if (sending) return;
  if (!user) { reviewDlg.close(); return openAuth('login', 'Entra a tu cuenta para enviar tu pedido.'); }
  const btn = $('#reviewSend'), msgEl = $('#reviewMsg'), redeem = useReward(), c = redeem ? null : activeCoupon();
  const first = orderList.length === 0;
  const win = window.open('about:blank', '_blank');   // se abre ya (en el clic) para que el navegador no lo bloquee
  sending = true; btn.disabled = true; btn.textContent = 'Enviando…'; msgEl.textContent = '';
  const done = err => {
    sending = false; btn.textContent = 'Enviar pedido por WhatsApp'; btn.disabled = !$('#reviewOk').checked;
    if (err) { win?.close(); msgEl.textContent = err; }
  };
  if (await loadCatalog()) { done(); win?.close(); reviewDlg.close(); return render(); }   // cambio la existencia: revisa el aviso
  if (!cartLines(cart).length) { done(); win?.close(); return reviewDlg.close(); }
  const name = $('#fName').value.trim(), phone = orderPhone(), address = $('#fAddress').value.trim(), note = $('#fNote').value.trim();
  const code = orderCode();
  const items = cartLines(cart).map(({ id, name, qty, unit, price, each, total, piezas, peso }) => ({ id, name, qty, unit, price, each, total, piezas, peso }));
  // Precios, subtotal, descuento y total los vuelve a calcular la base de datos con el catalogo.
  const order = { items, subtotal: cartTotal(cart), total: applyDiscount(cartTotal(cart), redeem ? REWARD_PCT : c ? c.pct : 0).total, coupon: c?.code ?? null,
    direccion: address.slice(0, 200), nota: note.slice(0, 300) || null, codigo: code, redeem, metodo_pago: payPick() };
  const { error } = await sb.from('orders').insert(order);
  if (error && !(error.code === '23505' && /codigo/.test(error.message))) {
    if (/Cupón/.test(error.message) && !redeem) {     // vencido, usado, de otro cliente o sin el minimo: se quita y revisa el total
      couponOn = false;
      if (!/válido desde/.test(error.message)) coupon = null;
      store.set('coupon', coupon); store.set('couponOn', couponOn); render();
      return done(`${error.message}. Lo quitamos de tu pedido: revisa el total y vuelve a enviar.`);
    }
    if (error.code === 'P0001') { loadCatalog().then(render); return done(error.message); }   // compra minima, peso que ya no hay, tarjeta...
    return done(navigator.onLine ? `No pudimos registrar tu pedido: ${error.message}. Intenta de nuevo o escríbenos por WhatsApp.`
      : 'Sin conexión a internet. Revisa tu conexión y vuelve a intentarlo.');
  }

  const pago = payPick();
  const msg = orderMessage(cart, { name, phone, address, note, code, redeem, first, pago,
    coupon: c ? { code: c.code, pct: c.pct, until: fmtDay(c.expires) } : null });
  if (win) win.location.href = whatsappURL(msg); else location.href = whatsappURL(msg);
  store.set('pendingCode', null);
  cart = {}; cartNotice = '';
  if (c) { coupon = null; couponOn = false; }
  store.set('cart', cart); store.set('coupon', coupon); store.set('couponOn', couponOn);
  $('#fRedeem').checked = false;
  done(); reviewDlg.close();
  $('#sentTitle').textContent = '¡Pedido enviado!'; $('#sentWa').textContent = 'Abrir WhatsApp otra vez';
  $('#sentBody').innerHTML = `<p class="done-code">Pedido <b>${code}</b></p>
    <p><span class="state-pill state-pendiente">Enviado, pendiente de confirmación</span></p>
    <p class="auth-lead">Te confirmamos el peso final y el total por WhatsApp. ${{ tarjeta: 'Cuando lo confirmemos, paga con tarjeta desde Mis pedidos.', transferencia: 'Cuando lo confirmemos, verás en Mis pedidos los datos para transferir.', contraentrega: 'Pagas al recibir tu pedido.' }[pago] || ''} ${redeem ? `Usaste el ${REWARD_PCT}% de tu tarjeta.` : 'Tu sello se suma cuando lo confirmemos.'}</p>`;
  $('#sentWa').href = whatsappURL(msg);
  if (!sentDlg.open) sentDlg.showModal();
  await loadAccount();
}

// ---------- Lealtad ----------
function renderLoyalty() {
  $('#howStamp').textContent = `Al crear tu cuenta te regalamos ${WELCOME_STAMPS} sellos. Cada pedido confirmado desde ${money(MIN_ORDER_FOR_STAMP)} suma uno.`;
  $('#howReward').textContent = `Con ${STAMPS_FOR_REWARD} sellos obtienes ${REWARD}. Márcalo al enviar tu pedido.`;
  $('#loyaltyRule').textContent = `${STAMPS_FOR_REWARD} sellos = ${REWARD}. Empiezas con ${WELCOME_STAMPS} de regalo.`;
  $('#stamps').innerHTML = Array.from({ length: STAMPS_FOR_REWARD }, (_, i) => i < stamps ? `<div class="stamp on">${STAR}</div>`
    : `<div class="stamp ${i === STAMPS_FOR_REWARD - 1 ? 'gift' : ''}">${i === STAMPS_FOR_REWARD - 1 ? `<b class="stamp-pct">${REWARD_PCT}%</b>` : i + 1}</div>`).join('');
  $('#rewardText').innerHTML = (!user
    ? `<span class="goldtext">Crea tu cuenta</span><br>y empieza con <b>${WELCOME_STAMPS} sellos de regalo</b>.`
    : stamps >= STAMPS_FOR_REWARD
    ? `<span class="goldtext">¡Tarjeta completa!</span><br>${redeemOpen ? 'Tu descuento ya va en un pedido por confirmar.' : `Usa tu <b>${REWARD}</b> (márcalo al enviar).`}`
    : `Te faltan <b>${STAMPS_FOR_REWARD - stamps}</b> para tu<br>${REWARD}`)
    + (user && pending ? `<span class="pending-note">${pending} ${pending === 1 ? 'sello' : 'sellos'} por confirmar</span>` : '');
  $('#accountRow').innerHTML = user
    ? `Tarjeta de <b>${escapeHtml(profile?.name || user.email)}</b> <button type="button" id="logoutBtn">Cerrar sesión</button>`
    : `<button type="button" data-auth="signup">Crea tu cuenta</button> o <button type="button" data-auth="login">inicia sesión</button> para guardar tus sellos y seguir tus pedidos.`;
  $('#loyaltyCoupon').innerHTML = coupon && isCouponValid(coupon) ? `<p class="coupon">${couponLine()} ${couponOn ? '' : '<button type="button" class="btn gold small-btn" data-coupon="on">Aplicar cupón a mi pedido</button>'}</p>` : '';
}

// ---------- Juego: El Termino Perfecto ----------
// Un intento por dia local. Se guarda { date, won, verdict } para mostrar el resultado al volver.
let running = false, pos = 0, raf, zone;
const gameKey = () => `lastGame:${user?.id}`;
const lastGame = () => store.get(gameKey(), null);
function untilTomorrow() {
  const ms = msToMidnight(), h = Math.floor(ms / 3600e3), m = Math.ceil((ms % 3600e3) / 60e3);
  return h ? `${h} h ${m} min` : `${m} min`;
}
const tomorrowName = () => { const d = new Date(); d.setDate(d.getDate() + 1); return fmtDay(d); };
function gameResult(g) {
  if (g.won && coupon && isCouponValid(coupon)) return `<div class="ticket win">
      <span class="ticket-eyebrow">¡Término perfecto! Ganaste</span>
      <strong class="ticket-pct">${coupon.pct}% de descuento</strong>
      <div class="ticket-code" aria-label="Código del cupón">${coupon.code}</div>
      <ul class="ticket-terms">
        <li>Creado el <b>${fmtDay(coupon.created || new Date())}</b> · vence el <b>${fmtDay(coupon.expires)}</b>.</li>
        <li>Compra mínima: <b>${Number(coupon.minimo) > 0 ? money(Number(coupon.minimo)) : 'sin mínimo'}</b>.</li>
        <li>Válido en <b>un solo pedido</b>; cada código es único.</li>
        <li>El ${coupon.pct}% se descuenta del total de tu pedido (lo ves en el carrito y en la revisión).</li>
        <li>Si hoy no hay el corte que quieres, tu cupón se guarda hasta que venza.</li>
      </ul>
      ${couponOn ? '<button class="btn gold" data-go="pedido">Ya está aplicado: ver mi pedido</button>' : '<button class="btn gold" data-coupon="on">Aplicar cupón a mi pedido</button>'}
    </div>`;
  if (g.won) return `<div class="ticket"><span class="ticket-eyebrow">Ya jugaste hoy</span>
      <p>Tu cupón de hoy ya se usó o venció. Vuelve el <b>${tomorrowName()}</b> por otro intento.</p>
      <p class="muted small">Puedes volver a jugar en <span data-countdown>${untilTomorrow()}</span>.</p></div>`;
  return `<div class="ticket lose">
      <span class="ticket-eyebrow">${g.verdict === 'crudo' ? 'Quedó muy crudo' : g.verdict === 'quemado' ? 'Se te quemó' : 'Esta vez no'}</span>
      <strong class="ticket-title">¡Casi lo logras!</strong>
      <p>Hoy ya usaste tu intento. Tu próximo intento es el <b>${tomorrowName()}</b>: ¡vuelve por tu 10% de descuento!</p>
      <p class="muted small">Puedes volver a jugar en <span data-countdown>${untilTomorrow()}</span>.</p>
    </div>`;
}
setInterval(() => document.querySelectorAll('[data-countdown]').forEach(e => (e.textContent = untilTomorrow())), 30e3);

function resetGame() {
  const g = lastGame(), played = g?.date === localDay();
  zone = { from: 40 + Math.random() * 12, width: 11 };
  Object.assign($('#zone').style, { left: zone.from + '%', width: zone.width + '%' });
  $('#needle').style.left = '0%';
  if (!user) {                                       // el juego es solo con cuenta
    $('#grillBtn').disabled = false; $('#grillLabel').textContent = 'Entrar';
    return ($('#gameMsg').innerHTML = `<p class="game-hint">Para jugar necesitas tu cuenta. Al crearla te regalamos <b>${WELCOME_STAMPS} sellos</b>.</p>`);
  }
  $('#grillBtn').disabled = played;
  $('#grillLabel').textContent = played ? 'Mañana' : '¡Asar!';
  if (!running) $('#gameMsg').innerHTML = played ? gameResult(g) : '<p class="game-hint">Tienes <b>1 intento</b> hoy. ¡Suerte!</p>';
}
function tick(t) {
  pos = 50 - 50 * Math.cos(t / 420);            // va y viene de crudo a quemado
  $('#needle').style.left = pos + '%';
  raf = requestAnimationFrame(tick);
}
$('#grillBtn').addEventListener('click', async () => {
  if (!user) return openAuth('signup', 'Crea tu cuenta para jugar El Término Perfecto y ganar 10% de descuento.');
  if (!running) {
    running = true; $('#grillLabel').textContent = '¡Ya!';
    $('#gameMsg').innerHTML = '<p class="game-hint">Toca otra vez cuando la aguja esté en la <b>zona dorada</b>…</p>';
    raf = requestAnimationFrame(tick);
    return;
  }
  cancelAnimationFrame(raf); running = false;
  const won = pos >= zone.from && pos <= zone.from + zone.width;
  if (won) {
    const code = 'MARQUES-' + Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '0');
    $('#grillBtn').disabled = true;
    $('#gameMsg').innerHTML = '<p class="game-hint">¡Término perfecto! Guardando tu cupón…</p>';
    const { error } = await sb.from('cupones').insert({ codigo: code });
    if (error?.code === '23505') {                 // ya gano su cupon de hoy con esta cuenta (en otro telefono)
      store.set(gameKey(), { date: localDay(), won: true, verdict: 'perfecto' });
      await loadAccount();
      return ($('#gameMsg').innerHTML = '<p class="game-hint">Ya ganaste tu cupón de hoy con esta cuenta. ¡Vuelve mañana!</p>');
    }
    if (error) {                                   // sin cupon guardado no se gasta el intento
      $('#grillBtn').disabled = false; $('#grillLabel').textContent = '¡Asar!';
      return ($('#gameMsg').innerHTML = '<p class="game-hint">¡Ganaste! Pero no pudimos guardar tu cupón. Revisa tu conexión y vuelve a intentarlo.</p>');
    }
    coupon = { code, pct: COUPON_PCT, created: new Date().toISOString(), expires: couponExpiry().toISOString(), minimo: 0 };
    couponOn = false;                              // se descuenta cuando el cliente toca "Aplicar cupón"
    store.set('coupon', coupon); store.set('couponOn', false);
  }
  const g = { date: localDay(), won, verdict: won ? 'perfecto' : pos < zone.from ? 'crudo' : 'quemado' };
  store.set(gameKey(), g);
  $('#gameMsg').innerHTML = gameResult(g);
  $('#grillBtn').disabled = true; $('#grillLabel').textContent = 'Mañana';
  if (won) toast(`¡Ganaste ${COUPON_PCT}% de descuento! Cupón ${coupon.code}`, 4000);
  render();
});

// ---------- Banners de promocion (uno por pantalla) ----------
function renderPromos() {
  const set = (k, v) => document.querySelectorAll(`[data-js="${k}"]`).forEach(e => (e.textContent = v));
  const total = cartTotal(cart);
  const need = Math.max(0, MIN_ORDER_FOR_STAMP - total);
  const left = STAMPS_FOR_REWARD - stamps;
  const ready = !!user && left <= 0;
  const sellos = n => `${n} ${n === 1 ? 'sello' : 'sellos'}`;
  const shown = user ? stamps : WELCOME_STAMPS;        // sin cuenta: los 2 de regalo que le esperan

  document.querySelectorAll('[data-js="dots"]').forEach(e => (e.innerHTML = Array.from({ length: STAMPS_FOR_REWARD },
    (_, i) => `<i class="${i < shown ? 'on' : i === shown ? 'next' : ''}"></i>`).join('')));
  document.querySelectorAll('[data-js="bar"]').forEach(e => (e.style.width = (ready ? 100 : Math.min(100, (total / MIN_ORDER_FOR_STAMP) * 100)) + '%'));

  set('topStamps', user ? `${Math.min(stamps, STAMPS_FOR_REWARD)}/${STAMPS_FOR_REWARD}` : 'Entrar');
  set('homeTitle', ready ? `¡Tu ${REWARD_PCT}% está listo!` : `Junta ${STAMPS_FOR_REWARD} sellos y gana ${REWARD_PCT}%`);
  set('homeText', !user ? `Crea tu cuenta y te regalamos ${sellos(WELCOME_STAMPS)}. Con ${STAMPS_FOR_REWARD}: ${REWARD}.`
    : ready ? `Úsalo al enviar tu próximo pedido: ${REWARD}.` : `Llevas ${sellos(stamps)}: cada pedido desde ${money(MIN_ORDER_FOR_STAMP)} suma uno. Con ${STAMPS_FOR_REWARD}: ${REWARD}.`);
  set('needTitle', !user ? `${sellos(WELCOME_STAMPS)} de regalo al crear tu cuenta` : ready ? `¡Tienes ${REWARD_PCT}% de descuento!` : need ? `Te faltan ${money(need)} para tu sello` : '¡Este pedido gana un sello!');
  set('needText', !user ? `Cada pedido desde ${money(MIN_ORDER_FOR_STAMP)} suma uno. Con ${STAMPS_FOR_REWARD} sellos: ${REWARD}.`
    : ready ? 'Márcalo al enviar tu pedido.' : `Llevas ${stamps} de ${STAMPS_FOR_REWARD} · Al completar tu tarjeta: ${REWARD}.`);
  set('lealTitle', !user ? `${sellos(WELCOME_STAMPS)} de regalo` : ready ? '¡Tarjeta completa!' : `Solo ${sellos(left)} más`);
  set('lealText', !user ? `al crear tu cuenta. Con ${STAMPS_FOR_REWARD} sellos: ${REWARD}.`
    : ready ? `Usa tu ${REWARD}.` : `y obtienes ${REWARD}. Cada pedido desde ${money(MIN_ORDER_FOR_STAMP)} suma un sello.`);
}

// ---------- Cuenta (Supabase Auth) ----------
const escapeHtml = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- Catalogo desde Supabase (si falla, se queda la lista de logic.js) ----------
async function loadCatalog() {
  const { data, error } = await sb.from('productos').select('idproducto, clave, nombre, categoria, precio, unidad, activo, existencia, pesos').order('idproducto');
  if (error || !data?.length) return false;
  PRODUCTS.splice(0, PRODUCTS.length, ...data.map(productFromRow));
  if (isAdmin) return false;
  const { cart: fixed, changed } = clampCart(cart);
  if (Object.keys(fixed).length === Object.keys(cart).length && !changed.length) return false;
  cart = fixed; store.set('cart', cart);
  cartNotice = changed.length
    ? `Ajustamos tu pedido porque cambió la existencia: ya no hay suficiente ${changed.join(', ')}. Revisa las cantidades antes de enviar.`
    : 'Ajustamos tu pedido: un producto ya no está disponible. Revisa tu pedido antes de enviar.';
  toast(cartNotice, 5000);
  return true;
}

// Cupon del cliente con cuenta: el que gano en cualquier telefono, si no se ha usado ni vencido.
function syncCoupon(rows) {
  const used = new Set(orderList.filter(o => o.coupon && o.status !== 'cancelado').map(o => o.coupon));
  if (coupon && (used.has(coupon.code) || (rows && !rows.some(r => r.codigo === coupon.code)))) { coupon = null; couponOn = false; }   // usado o de otra cuenta
  const mine = (rows || []).filter(c => !used.has(c.codigo) && new Date(c.vence) > new Date()).sort((a, b) => (a.vence < b.vence ? -1 : 1))[0];
  if (!coupon && mine) { coupon = { code: mine.codigo, pct: mine.pct, created: mine.creado, expires: mine.vence, minimo: Number(mine.minimo) || 0 }; couponOn = false; }
  store.set('coupon', coupon); store.set('couponOn', couponOn);
}

async function loadAccount() {
  const { data: { session } } = await sb.auth.getSession();
  user = session?.user ?? null;
  if (user) {
    const [p, o, cu] = await Promise.all([
      sb.from('profiles').select('name, phone').eq('id', user.id).maybeSingle(),
      sb.from('orders').select('id, codigo, user_id, items, subtotal, descuento, total, coupon, status, status_at, redeem, created_at, direccion, nota, es_prueba, metodo_pago, pago, pago_at, pago_ref, total_final'),
      sb.from('cupones').select('codigo, pct, creado, vence, minimo').eq('user_id', user.id),
    ]);
    profile = p.data; orderList = (o.data || []).filter(x => x.user_id === user.id);
    syncCoupon(cu.data);
    isAdmin = !!(await sb.from('admins').select('user_id').eq('user_id', user.id).maybeSingle()).data;
    if (profile?.name && !$('#fName').value) { $('#fName').value = profile.name; store.set('fName', profile.name); }
  } else {
    profile = null; orderList = []; isAdmin = false;
    coupon = null; couponOn = false; store.set('coupon', null);      // el cupon vive en la cuenta: vuelve al entrar
    // Invitado: ve sus pedidos de este telefono con el codigo y su WhatsApp (funcion pedidos_invitado).
    const codes = store.get('guestCodes', []), phone = store.get('guestPhone', '');
    const { data } = codes.length && phone ? await sb.rpc('pedidos_invitado', { p_codigos: codes, p_telefono: phone }) : { data: [] };
    guestOrders = data || [];
  }
  await loadCatalog();
  ({ stamps, pending, redeemOpen } = user ? stampsFromOrders(orderList) : { stamps: 0, pending: 0, redeemOpen: false });
  if (user && !isAdmin) notifyStatusChanges();
  document.querySelectorAll('[data-admin]').forEach(e => (e.hidden = !isAdmin));
  document.body.classList.toggle('admin-mode', isAdmin);
  render(); if (!running) resetGame();
  const want = isAdmin ? 'admin' : location.hash.slice(1) === 'admin' ? 'inicio' : location.hash.slice(1) || 'inicio';
  if (document.querySelector('.view:not([hidden])')?.id !== want) show(want);   // sin saltar al inicio si ya esta ahi
  else if (want === 'admin') refreshAdmin();
}
// Al volver de WhatsApp (o de otra app) se refrescan sellos: el admin pudo haber confirmado.
document.addEventListener('visibilitychange', () => { if (!document.hidden && user) loadAccount(); });
// No llamar a Supabase dentro del callback (puede trabarse): se difiere con setTimeout.
sb.auth.onAuthStateChange(() => setTimeout(loadAccount));

const dlg = $('#authDialog'), authForm = $('#authForm');
let authMode = 'signup';
function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === 'signup';
  dlg.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  dlg.querySelectorAll('[data-only="signup"]').forEach(l => (l.hidden = !signup));
  $('#authTitle').textContent = signup ? 'Crea tu cuenta' : 'Bienvenido de vuelta';
  $('#authSubmit').textContent = signup ? 'Crear cuenta' : 'Entrar';
  authForm.password.autocomplete = signup ? 'new-password' : 'current-password';
  $('#authMsg').textContent = ''; $('#authMsg').className = 'auth-msg';
}
function showPassword(on) {
  authForm.password.type = on ? 'text' : 'password';
  $('#pwEye').setAttribute('aria-pressed', on);
  $('#pwEye').setAttribute('aria-label', on ? 'Ocultar contraseña' : 'Mostrar contraseña');
  $('#pwEye .eye-off').toggleAttribute('hidden', !on);
}
$('#pwEye').addEventListener('click', () => { showPassword(authForm.password.type === 'password'); authForm.password.focus(); });
function openAuth(mode = 'signup', lead = `Crea tu cuenta para pedir, jugar y juntar sellos: te regalamos ${WELCOME_STAMPS}.`) {
  setAuthMode(mode);
  showPassword(false);
  $('#authLead').textContent = lead;
  if (!dlg.open) dlg.showModal();
}
dlg.addEventListener('click', e => {
  const m = e.target.closest('[data-mode]');
  if (m) setAuthMode(m.dataset.mode);
  if (e.target === dlg) dlg.close();                // clic fuera del cuadro
});
$('#authClose').addEventListener('click', () => dlg.close());
document.addEventListener('click', e => {
  const a = e.target.closest('[data-auth]');
  if (a) openAuth(a.dataset.auth);
  if (e.target.closest('#logoutBtn, [data-logout]')) sb.auth.signOut().then(() => toast('Sesión cerrada'));
});
$('#accountBtn').addEventListener('click', () => (user ? (location.hash = 'lealtad') : openAuth('login', 'Entra para ver tus sellos y hacer tu pedido.')));

const AUTH_ERRORS = {
  invalid_credentials: 'Correo o contraseña incorrectos.',
  user_already_exists: 'Ese correo ya tiene cuenta. Entra con "Ya tengo cuenta".',
  email_not_confirmed: 'Confirma tu correo con el enlace que te enviamos y luego entra.',
  weak_password: 'La contraseña debe tener al menos 6 caracteres.',
  over_email_send_rate_limit: 'Demasiados registros seguidos. Intenta en unos minutos.',
};
authForm.addEventListener('submit', async e => {
  e.preventDefault();
  const f = authForm, msg = $('#authMsg');
  const email = f.email.value.trim(), password = f.password.value;
  const name = f.name.value.trim(), phone = f.phone.value.replace(/\D/g, '');
  msg.className = 'auth-msg';
  if (authMode === 'signup' && name.length < 2) return (msg.textContent = 'Escribe tu nombre.');
  if (authMode === 'signup' && phone.length !== 10) return (msg.textContent = 'Tu WhatsApp debe tener 10 dígitos.');
  if (!f.email.checkValidity()) return (msg.textContent = 'Escribe un correo válido.');
  if (password.length < 6) return (msg.textContent = 'La contraseña debe tener al menos 6 caracteres.');

  $('#authSubmit').disabled = true;
  const { data, error } = authMode === 'signup'
    ? await sb.auth.signUp({ email, password, options: { data: { name, phone } } })
    : await sb.auth.signInWithPassword({ email, password });
  $('#authSubmit').disabled = false;
  if (error) return (msg.textContent = AUTH_ERRORS[error.code] || 'No se pudo completar. Intenta de nuevo.');
  if (!data.session) {                               // el proyecto pide confirmar el correo
    msg.className = 'auth-msg ok';
    return (msg.textContent = 'Te enviamos un correo para confirmar tu cuenta. Ábrelo y luego entra aquí.');
  }
  f.reset(); dlg.close();
  // El carrito y los datos de entrega se quedan (estan guardados en el telefono): solo falta enviar.
  const pendingCart = cartLines(cart).length > 0;
  toast((authMode === 'signup' ? `¡Bienvenido, ${name.split(' ')[0]}!` : '¡Hola de nuevo!') +
    (pendingCart ? ' Tu carrito sigue aquí: envía tu pedido para ganar tu sello ' : authMode === 'signup' ? ` Te regalamos ${WELCOME_STAMPS} sellos de bienvenida.` : ''), 5000);
  if (pendingCart) location.hash = 'pedido';
});

// ---------- Panel de administrador ----------
// ponytail: trae los ultimos 500 pedidos, todos los perfiles y las ultimas 100 acciones; paginar cuando haya miles.
let adminData = { orders: [], profiles: [], products: [], stock: {}, coupons: {}, audit: [] }, adminStatus = 'pendiente';
const EMPTY_LABEL = { pendiente: 'pendientes', revision: 'en revisión', confirmado: 'confirmados', entregado: 'entregados', cancelado: 'cancelados' };
const ORDER_STATE_LABEL = { pendiente: 'Pendiente', revision: 'En revisión', confirmado: 'Confirmado', entregado: 'Entregado', cancelado: 'Cancelado' };
const RANK = { pendiente: 0, revision: 1, confirmado: 2, entregado: 3, cancelado: 4 };
const fmtDate = d => new Date(d).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
const orderNo = o => (o.codigo ? o.codigo : '#' + o.id);
async function loadAdmin() {
  if (!isAdmin) return;
  $('#adminList').innerHTML = '<p class="muted">Cargando pedidos…</p>';
  const res = await Promise.all([
    sb.from('orders').select('id, user_id, items, subtotal, descuento, total, coupon, redeem, status, status_at, created_at, codigo, guest_name, guest_phone, direccion, nota, es_prueba, posible_prueba, metodo_pago, pago, pago_at, pago_ref, total_final')
      .order('created_at', { ascending: false }).limit(500),
    sb.from('profiles').select('id, name, phone'),
    sb.from('productos').select('idproducto, clave, nombre, unidad, existencia, minimo, activo'),
    sb.from('cupones').select('codigo, creado, vence, minimo'),
    sb.from('auditoria').select('id, fecha, usuario, accion, idpedido, detalle').order('id', { ascending: false }).limit(100),
  ]);
  const err = res.find(r => r.error)?.error;
  if (err) return ($('#adminList').innerHTML = `<p class="muted">No se pudieron cargar los pedidos: ${escapeHtml(err.message)}. Toca Actualizar.</p>`);
  const [o, p, pr, cu, au] = res.map(r => r.data);
  adminData = { ...adminData, orders: o, profiles: p, products: pr, stock: Object.fromEntries(pr.map(x => [x.clave, Number(x.existencia)])),
    coupons: Object.fromEntries(cu.map(c => [c.codigo, c])), audit: au };
  renderAdmin(); renderAudit();
}
// Resumen arriba del panel: pedidos por estado y productos agotados o con pocas existencias.
const SUM_LABEL = { pendiente: 'Pendientes', revision: 'En revisión', confirmado: 'Confirmados', entregado: 'Entregados', cancelado: 'Cancelados' };
function renderSummary(counts) {
  if (counts) adminData.counts = counts;
  const c = adminData.counts || {}, act = adminData.products.filter(p => p.activo);
  const st = p => stockState(p.existencia, p.unidad, p.minimo);
  const card = (attr, n, label, cls = '') => `<button type="button" class="sum-card ${cls}" ${attr}><b>${n}</b><span>${label}</span></button>`;
  $('#adminSummary').innerHTML = Object.entries(SUM_LABEL).map(([k, l]) => card(`data-sum="${k}"`, c[k] ?? 0, l, (k === 'pendiente' || k === 'revision') && c[k] ? 'hot' : '')).join('')
    + card('data-sum-stock="out"', act.filter(p => st(p) === 'out').length, 'Productos agotados', 'danger')
    + card('data-sum-stock="low"', act.filter(p => st(p) === 'low').length, 'Pocas existencias', 'warn');
}
const whoOf = x => (!x.user_id ? { name: x.guest_name, phone: x.guest_phone } : adminData.profiles.find(p => p.id === x.user_id) || {});
function renderAdmin() {
  const { orders, stock, coupons } = adminData;
  const real = orders.filter(x => !x.es_prueba);                       // los de prueba (de antes) no cuentan
  const byUser = {};
  real.forEach(x => x.user_id && (byUser[x.user_id] ||= []).push(x));
  const counts = { pendiente: 0, revision: 0, confirmado: 0, entregado: 0, cancelado: 0 };
  real.forEach(x => counts[x.status]++);
  renderSummary(counts);
  document.querySelectorAll('[data-count]').forEach(e => (e.textContent = counts[e.dataset.count] ? `(${counts[e.dataset.count]})` : ''));
  const todo = counts.pendiente + counts.revision;
  document.querySelectorAll('[data-admin-badge]').forEach(b => { b.hidden = !todo; b.textContent = todo; });

  // Lo que piden todos los pedidos por surtir: avisa cuando dos pedidos compiten por el mismo corte.
  const isOpen = x => x.status === 'pendiente' || x.status === 'revision';
  const demand = {};
  real.filter(isOpen).forEach(x => (Array.isArray(x.items) ? x.items : []).forEach(it => (demand[it.id] = (demand[it.id] || 0) + Number(it.qty))));

  // Busqueda (en todos los estados) por numero, codigo, nombre o telefono; si no, la pestaña elegida.
  const q = $('#adminSearch').value.trim().toLowerCase(), qd = /^[\d\s()+-]+$/.test(q) ? q.replace(/\D/g, '') : '';
  document.querySelectorAll('[data-status]').forEach(b => b.classList.toggle('active', !q && b.dataset.status === adminStatus));
  const match = x => { const w = whoOf(x); return String(x.id) === q.replace(/^#/, '') || (x.codigo || '').toLowerCase().includes(q)
    || (w.name || '').toLowerCase().includes(q) || (qd.length >= 3 && String(w.phone || '').includes(qd)); };
  const list = q ? real.filter(match) : real.filter(x => x.status === adminStatus);
  const byDate = (a, b) => (a.created_at < b.created_at ? -1 : 1), sort = $('#adminSort').value;
  list.sort(sort === 'antiguos' ? byDate : sort === 'recientes' ? (a, b) => byDate(b, a)
    : (a, b) => RANK[a.status] - RANK[b.status] || (RANK[a.status] < 3 ? byDate(a, b) : byDate(b, a)));   // por surtir: el que mas espera primero
  if (!list.length) return ($('#adminList').innerHTML = `<p class="empty muted">${q ? `Ningún pedido coincide con "${escapeHtml(q)}".` : `No hay pedidos ${EMPTY_LABEL[adminStatus]}.`}</p>`);
  $('#adminList').innerHTML = (q ? `<p class="search-note">${list.length} ${list.length === 1 ? 'pedido encontrado' : 'pedidos encontrados'} en todos los estados.</p>` : '') + list.map(x => {
    const guest = !x.user_id, open = isOpen(x);
    const who = whoOf(x);
    const mine = guest ? [x] : byUser[x.user_id] || [];
    const card = stampsFromOrders(mine.filter(y => y.id !== x.id));
    const first = !guest && mine.every(y => y.id === x.id || y.created_at > x.created_at);
    const sub = Number(x.subtotal ?? x.total);
    const realSub = recomputeTotal(x.items);
    const totalOk = realSub !== null && Math.abs(realSub - sub) < 0.01;
    const short = open ? shortages(x.items, stock) : [];
    const phone = String(who.phone || '').replace(/\D/g, '');
    const cup = x.coupon && coupons[x.coupon];
    const stampInfo = guest ? 'Invitado · no suma sellos'
      : sub < MIN_ORDER_FOR_STAMP ? `Sin sello (menos de ${money(MIN_ORDER_FOR_STAMP)})`
      : x.status === 'cancelado' ? 'Cancelado · sin sello' : open ? 'Sello: se gana al confirmar' : 'Sello ganado';
    const tags = [
      x.metodo_pago ? `<span class="tag ${x.pago === 'pagado' ? 'ok' : 'warn'}">Pago: ${PAY_SHORT[x.metodo_pago]} · ${x.pago === 'pagado' ? `pagado${x.pago_ref ? ` (${escapeHtml(x.pago_ref)})` : ''}` : 'pendiente'}</span>`
        : '<span class="tag">Sin forma de pago (pedido anterior)</span>',
      `<span class="tag ${guest ? '' : 'ok'}">${guest ? 'Invitado (sin cuenta)' : 'Con cuenta'}</span>`,
      `<span class="tag">${stampInfo}</span>`,
      x.redeem && (card.stamps >= STAMPS_FOR_REWARD
        ? `<span class="tag ok">Usa el ${REWARD_PCT}% de su tarjeta (${card.stamps}/${STAMPS_FOR_REWARD})</span>`
        : `<span class="tag warn">Usa el ${REWARD_PCT}% de su tarjeta con ${card.stamps}/${STAMPS_FOR_REWARD} sellos: revisa</span>`),
      x.coupon ? (cup
        ? `<span class="tag ok">Cupón ${escapeHtml(x.coupon)} · -${money(Number(x.descuento))} · vence ${fmtDay(cup.vence)}</span>`
        : `<span class="tag warn">Cupón ${escapeHtml(x.coupon)} sin registro: verifica el descuento</span>`) : '<span class="tag">Sin cupón</span>',
      first && '<span class="tag">Primera compra: sorpresa</span>',
      !totalOk && `<span class="tag warn">Los precios cambiaron desde este pedido${realSub !== null ? ` (hoy serían ${money(realSub)})` : ''}</span>`,
      open && '<span class="tag">Descuenta inventario al confirmar</span>',
    ].filter(Boolean).join('');
    const items = (Array.isArray(x.items) ? x.items : []).map(it => {
      const unit = it.unit === 'pz' ? 'pz' : 'kg', have = stock[it.id] ?? 0, need = Number(it.qty);
      const info = !open ? ''
        : have + 1e-9 < need ? `<small class="item-stock danger">Existencia: ${fmtNum(have)} ${unit}. No alcanza.</small>`
        : (demand[it.id] || 0) > have + 1e-9 ? `<small class="item-stock warn">Existencia: ${fmtNum(have)} ${unit}. Otros pedidos también lo piden (${fmtNum(demand[it.id])} ${unit} en total).</small>`
        : `<small class="item-stock ok">Existencia: ${fmtNum(have)} ${unit}</small>`;
      return `<li><span class="item-name">${escapeHtml(it.name)} — ${escapeHtml(itemLabel(it))}${it.piezas && unit === 'kg' ? ` (≈ ${fmtNum(need)} kg)` : ''}${it.each ? ` × ${money(Number(it.each))} c/u` : it.price ? ` × ${money(Number(it.price))}/${unit}` : ''}${info}</span><span>${money(Number(it.total) || 0)}</span></li>`;
    }).join('');
    const warns = short.length ? `<div class="order-warn danger"><b>No se puede surtir.</b> ${short.map(z => escapeHtml(shortageText(z))).join('<br>')}.<br>Registra una Entrada en Inventario o ponlo en revisión.</div>` : '';
    const act = (to, label, cls = 'ghost', off = false) => `<button class="btn ${cls}" data-set="${to}" data-id="${x.id}" ${off ? 'disabled title="Inventario insuficiente"' : ''}>${label}</button>`;
    const actions = {
      pendiente: act('confirmado', 'Confirmar', 'gold', short.length > 0) + act('revision', 'En revisión') + act('cancelado', 'Cancelar'),
      revision: act('confirmado', 'Confirmar', 'gold', short.length > 0) + act('pendiente', 'Regresar a pendiente') + act('cancelado', 'Cancelar'),
      confirmado: act('entregado', 'Marcar entregado', 'gold') + act('pendiente', 'Regresar a pendiente') + act('cancelado', 'Cancelar'),
      entregado: act('confirmado', 'Regresar a confirmado'),
      cancelado: act('pendiente', 'Regresar a pendiente'),
    }[x.status];
    const when = x.status !== 'pendiente' && x.status_at ? `<p class="muted small">${ORDER_STATE_LABEL[x.status]} el ${fmtDate(x.status_at)}</p>` : '';
    const disc = Number(x.descuento) > 0 ? `<span class="muted small">Subtotal ${money(sub)} · Descuento -${money(Number(x.descuento))}</span>` : '';
    return `<article class="order-card ${short.length ? 'cant' : ''}">
      <header><b class="order-id">#${x.id}${x.codigo ? ` · ${escapeHtml(x.codigo)}` : ''}</b><span class="state-pill state-${x.status}">${ORDER_STATE_LABEL[x.status]}</span><span class="muted small">${fmtDate(x.created_at)}</span></header>
      ${warns}
      <p class="who"><b>${escapeHtml(who.name || 'Sin nombre')}</b>${phone ? ` · <a href="https://wa.me/52${phone}" target="_blank" rel="noopener">WhatsApp ${escapeHtml(phone)}</a>` : ''}${guest ? '' : ` · Sellos: ${card.stamps}/${STAMPS_FOR_REWARD}`}</p>
      <p class="small"><b>Entrega:</b> ${x.direccion ? escapeHtml(x.direccion) : '<span class="muted">sin dirección</span>'}</p>
      <p class="small"><b>Nota:</b> ${x.nota ? escapeHtml(x.nota) : '<span class="muted">sin nota</span>'}</p>
      <ul class="order-items">${items}</ul>
      <div class="tags">${tags}</div>${when}
      ${x.status === 'cancelado' ? '' : `<div class="pay-admin">
        <label>Total final con envío<input type="number" min="0" step="0.01" inputmode="decimal" data-final-input="${x.id}" value="${x.total_final ?? ''}" placeholder="${Number(x.total)}" ${x.pago === 'pagado' ? 'disabled' : ''}></label>
        <button class="btn ghost" data-final="${x.id}" ${x.pago === 'pagado' ? 'disabled' : ''}>Guardar total</button>
        <button class="btn ${x.pago === 'pagado' ? 'ghost' : 'gold'}" data-paid="${x.id}" data-to="${x.pago === 'pagado' ? 'pendiente' : 'pagado'}">${x.pago === 'pagado' ? 'Deshacer pago' : 'Marcar pagado'}</button>
      </div>`}
      <footer><div class="order-total">${disc}${x.total_final != null ? `<span class="muted small">Estimado ${money(Number(x.total))} · total final con envío:</span>` : ''}<strong>${money(Number(x.total_final ?? x.total))}</strong></div><div class="order-actions">${actions}</div></footer>
    </article>`;
  }).join('');
}

// Registro de acciones importantes: quien, cuando y que cambio.
const ACCION = { cambio_estado: 'Cambio de estado', cambio_producto: 'Producto modificado', cambio_ajustes: 'Datos de la tienda',
  marcar_prueba: 'Marcado como prueba', desmarcar_prueba: 'Quitado de prueba', verificado_real: 'Verificado como real', cambio_pago: 'Pago', total_final: 'Total final' };
const FIELD = { pesos: 'pesos de pieza (kg)', precio: 'precio', nombre: 'nombre', categoria: 'categoría', unidad: 'unidad', activo: 'activo', minimo: 'mínimo', clave: 'clave',
  horarios: 'horarios', zona_entrega: 'zona de entrega', costo_envio: 'costo de envío', compra_minima: 'compra mínima', metodos_pago: 'métodos de pago', tiempo_preparacion: 'tiempo de preparación', datos_transferencia: 'datos de transferencia' };
const shortVal = v => (v === null || v === undefined || v === '' ? '—' : v === true ? 'sí' : v === false ? 'no' : String(v));
function auditDetail(a) {
  const d = a.detalle || {};
  if (a.accion === 'cambio_estado') return `${ORDER_STATE_LABEL[d.de] || d.de} → ${ORDER_STATE_LABEL[d.a] || d.a}`;
  if (a.accion === 'cambio_pago') return `${d.de} → ${d.a}${d.metodo ? ` · ${PAY_SHORT[d.metodo] || d.metodo}` : ''}${d.referencia ? ` · ${d.referencia}` : ''}`;
  if (a.accion === 'total_final') return `${d.de == null ? '—' : money(Number(d.de))} → ${d.a == null ? '—' : money(Number(d.a))}`;
  const changes = Object.entries(d).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v) && 'de' in v)
    .map(([k, v]) => `${FIELD[k] || k}: ${shortVal(v.de)} → ${shortVal(v.a)}`);
  if (changes.length) return (d.producto ? `${d.producto} · ` : '') + changes.join(', ');
  return d.estado ? `Estado: ${ORDER_STATE_LABEL[d.estado] || d.estado}` : '';
}
function renderAudit() {
  const { audit, profiles, orders } = adminData;
  const who = id => (id ? profiles.find(p => p.id === id)?.name || 'Administrador' : 'Sistema');
  const ord = id => { if (!id) return ''; const o = orders.find(x => x.id === id); return o ? orderNo(o) : '#' + id; };
  $('#auditTable').innerHTML = audit.length
    ? '<thead><tr><th>Fecha y hora</th><th>Quién</th><th>Acción</th><th>Pedido</th><th>Detalle</th></tr></thead><tbody>'
      + audit.map(a => `<tr><td class="small">${fmtDate(a.fecha)}</td><td>${escapeHtml(who(a.usuario))}</td><td>${ACCION[a.accion] || escapeHtml(a.accion)}</td><td>${escapeHtml(ord(a.idpedido))}</td><td class="small">${escapeHtml(auditDetail(a))}</td></tr>`).join('') + '</tbody>'
    : '<tbody><tr><td class="muted">Aún no hay acciones registradas.</td></tr></tbody>';
}

document.addEventListener('click', async e => {
  const sum = e.target.closest('[data-sum]');
  if (sum) { adminStatus = sum.dataset.sum; $('#adminSearch').value = ''; return adminSection === 'pedidos' ? renderAdmin() : showSection('pedidos'); }
  const sst = e.target.closest('[data-sum-stock]');
  if (sst) { stockFilter = sst.dataset.sumStock; return showSection('inventario'); }
  const tab = e.target.closest('[data-status]');
  if (tab) { adminStatus = tab.dataset.status; $('#adminSearch').value = ''; return renderAdmin(); }

  const b = e.target.closest('[data-set]');
  if (!b) return;
  const order = adminData.orders.find(o => String(o.id) === b.dataset.id), to = b.dataset.set, from = order?.status;
  const n = `pedido #${b.dataset.id}${order?.codigo ? ` (${order.codigo})` : ''}`;
  const held = st => st === 'confirmado' || st === 'entregado';      // con carne apartada del inventario
  if (to === 'confirmado' && order && !held(from)) {
    const short = shortages(order.items, adminData.stock);         // validacion antes de confirmar (la base de datos la repite)
    if (short.length) return toast(shortageText(short[0]), 7000);
    const need = {};                                               // por producto (varias piezas del mismo corte)
    (Array.isArray(order.items) ? order.items : []).forEach(it => (need[it.id] = (need[it.id] || 0) + Number(it.qty)));
    const low = Object.entries(need).map(([clave, q]) => {
      const p = adminData.products.find(x => x.clave === clave), left = p ? Math.round((Number(p.existencia) - q) * 1000) / 1000 : 0;
      return p && stockState(left, p.unidad, p.minimo) !== 'ok' ? `• ${p.nombre}: quedarán ${fmtNum(Math.max(0, left))} ${p.unidad}` : null;
    }).filter(Boolean);
    if (low.length && !confirm(`Inventario bajo: al confirmar el ${n}\n${low.join('\n')}\n\n¿Confirmar de todos modos?`)) return;
  }
  const ask = { cancelado: `¿Cancelar el ${n}?`, entregado: `¿Marcar el ${n} como entregado?`, pendiente: `¿Regresar el ${n} a pendiente?` }[to]
    || (to === 'confirmado' && from === 'entregado' ? `¿Regresar el ${n} a confirmado?` : '');
  if (ask && !confirm(ask + (held(from) && !held(to) ? '\nLa carne apartada regresa al inventario.' : ''))) return;
  b.disabled = true;
  const { data, error } = await sb.from('orders').update({ status: to }).eq('id', b.dataset.id).select('id');
  if (error || !data?.length) {
    b.disabled = false;
    return toast(error?.code === 'P0001' ? error.message : error ? `No se pudo actualizar el pedido: ${error.message}` : 'No se pudo actualizar el pedido. Toca Actualizar.', 7000);
  }
  const N = n[0].toUpperCase() + n.slice(1);
  toast(to === 'confirmado' && !held(from) ? `${N} confirmado · inventario descontado`
    : to === 'entregado' ? `${N} entregado`
    : to === 'confirmado' ? `${N} regresó a confirmado`
    : to === 'revision' ? `${N} en revisión`
    : `${N} ${to === 'cancelado' ? 'cancelado' : 'regresó a pendiente'}${held(from) ? ' · inventario devuelto' : ''}`, 3500);
  loadAdmin();
});
$('#adminRefresh').addEventListener('click', loadAdmin);
// Total final (peso real + envio) y pago recibido; queda en el registro de acciones
document.addEventListener('click', async e => {
  const fb = e.target.closest('[data-final]'), pb = e.target.closest('[data-paid]'), b = fb || pb;
  if (!b) return;
  const id = fb ? fb.dataset.final : pb.dataset.paid, o = adminData.orders.find(x => String(x.id) === id);
  let patch;
  if (fb) {
    const v = document.querySelector(`[data-final-input="${id}"]`).value.trim(), n = Number(v);
    if (v === '' || !(n > 0) || n > 100000) return toast('Escribe el total final con envío (mayor a $0).', 4000);
    if (!confirm(`¿Total final del pedido ${orderNo(o)}: ${money(n)}? Es lo que el cliente verá para pagar.`)) return;
    patch = { total_final: Math.round(n * 100) / 100 };
  } else {
    const to = pb.dataset.to;
    if (!confirm(to === 'pagado' ? `¿Marcar el pedido ${orderNo(o)} como pagado (${money(Number(o.total_final ?? o.total))}, ${PAY_SHORT[o.metodo_pago] || 'sin forma de pago'})?` : `¿Regresar el pedido ${orderNo(o)} a pago pendiente?`)) return;
    patch = { pago: to };
  }
  b.disabled = true;
  const { data, error } = await sb.from('orders').update(patch).eq('id', id).select('id');
  if (error || !data?.length) { b.disabled = false; return toast(`No se pudo guardar: ${error?.message || 'sin permiso de administrador'}`, 6000); }
  toast(fb ? `Total final de ${orderNo(o)} guardado` : patch.pago === 'pagado' ? `${orderNo(o)} marcado como pagado` : `${orderNo(o)} regresó a pago pendiente`);
  loadAdmin();
});
$('#adminSearch').addEventListener('input', renderAdmin);
$('#adminSort').addEventListener('change', renderAdmin);

// ---------- Panel: secciones ----------
let adminSection = 'pedidos';
const refreshAdmin = () => (adminSection === 'pedidos' ? loadAdmin() : loadShop().then(loadInventory));
function showSection(name) {
  adminSection = name;
  document.querySelectorAll('[data-section]').forEach(b => b.classList.toggle('active', b.dataset.section === name));
  document.querySelectorAll('[data-panel]').forEach(p => (p.hidden = p.dataset.panel !== name));
  refreshAdmin();
}

// ---------- Panel: productos e inventario ----------
let inv = { products: [], stock: {}, moves: [], profiles: [] }, stockFilter = '';
const fmtQty = (n, unit) => Number(n).toLocaleString('es-MX', unit === 'pz' ? { maximumFractionDigits: 3 } : { minimumFractionDigits: 3, maximumFractionDigits: 3 });

async function loadInventory() {
  if (!isAdmin) return;
  const pid = $('#histProduct').value;
  let mq = sb.from('movimientos').select('idmovimiento, idproducto, tipodemovimiento, cantidad, nota, fecha, usuario, motivo, idpedido, marca, marca_nota').order('idmovimiento', { ascending: false });
  // ponytail: sin filtro muestra los ultimos 200; por producto, su historial completo (hasta 2000).
  mq = pid ? mq.eq('idproducto', pid).limit(2000) : mq.limit(200);
  const res = await Promise.all([
    sb.from('productos').select('idproducto, clave, nombre, categoria, precio, unidad, activo, existencia, minimo, pesos').order('idproducto'),
    sb.from('existencias').select('idproducto, existencia'),
    mq,
    sb.from('profiles').select('id, name'),
  ]);
  const err = res.find(r => r.error)?.error;
  if (err) return toast(`No se pudo cargar el inventario: ${err.message}`, 5000);
  const [p, st, m, pf] = res.map(r => r.data);
  inv = { products: p, stock: Object.fromEntries(st.map(x => [x.idproducto, Number(x.existencia)])), moves: m, profiles: pf };
  PRODUCTS.splice(0, PRODUCTS.length, ...p.map(productFromRow));
  adminData.products = p; renderSummary();
  renderInventory();
  fillStoreForm();
}

const STATE_TAG = { ok: 'ok', low: 'warn', out: 'danger' };
function renderInventory() {
  const { products, stock, moves, profiles } = inv;
  const byId = Object.fromEntries(products.map(p => [p.idproducto, p]));
  const stateTag = p => `<span class="tag ${p.activo ? 'ok' : 'warn'}">${p.activo ? 'Activo' : 'Suspendido'}</span>`;
  const level = p => stockState(stock[p.idproducto] || 0, p.unidad, p.minimo);
  const levelTag = p => `<span class="tag ${STATE_TAG[level(p)]}">${STOCK_LABEL[level(p)]}</span>`;
  const stockCell = p => { const n = stock[p.idproducto] || 0; return `<span class="${n <= 0 ? 'qty-out' : ''}">${fmtQty(n, p.unidad)} ${p.unidad}</span>`; };
  const minCell = p => (Number(p.minimo) > 0 ? `${fmtNum(p.minimo)} ${p.unidad}` : '<span class="muted">—</span>');

  // Alerta: activos agotados o con pocas existencias
  const out = products.filter(p => p.activo && level(p) === 'out'), low = products.filter(p => p.activo && level(p) === 'low');
  const names = l => l.slice(0, 5).map(p => escapeHtml(p.nombre)).join(', ') + (l.length > 5 ? ` y ${l.length - 5} más` : '');
  document.querySelectorAll('[data-stock-alert]').forEach(el => {
    el.hidden = !out.length && !low.length;
    el.innerHTML = [out.length && `<b>${out.length} agotados:</b> ${names(out)}.`, low.length && `<b>${low.length} con pocas existencias:</b> ${names(low)}.`].filter(Boolean).join('<br>');
  });

  $('#catList').innerHTML = [...new Set(products.map(p => p.categoria))].map(c => `<option value="${escapeHtml(c)}">`).join('');
  $('#productTable').innerHTML = `<thead><tr><th class="num">ID</th><th>Producto</th><th>Categoría</th><th class="num">Precio</th><th>Piezas</th><th class="num">Existencia</th><th class="num">Mínimo</th><th>Estado</th><th>Tienda</th><th></th></tr></thead><tbody>` +
    products.map(p => `<tr class="${p.activo ? '' : 'off'}">
      <td class="num">${p.idproducto}</td><td><b>${escapeHtml(p.nombre)}</b></td><td>${escapeHtml(p.categoria)}</td>
      <td class="num">${money(Number(p.precio))}/${p.unidad}</td><td>${p.unidad === 'pz' ? 'Pieza fija' : (p.pesos || []).length ? p.pesos.map(w => gramsLabel(Number(w))).join(', ') : '<span class="tag warn">Sin pesos: no se vende</span>'}</td><td class="num">${stockCell(p)}</td><td class="num">${minCell(p)}</td><td>${levelTag(p)}</td><td>${stateTag(p)}</td>
      <td class="row-actions"><button type="button" data-edit="${p.idproducto}">Editar</button><button type="button" data-toggle="${p.idproducto}">${p.activo ? 'Suspender' : 'Activar'}</button></td></tr>`).join('') + '</tbody>';

  const sel = $('#moveForm').idproducto, keep = sel.value;
  sel.innerHTML = '<option value="">Elige un producto…</option>' + products.map(p =>
    `<option value="${p.idproducto}">${p.idproducto} · ${escapeHtml(p.nombre)} (${p.unidad})${p.activo ? '' : ' — suspendido'}</option>`).join('');
  sel.value = keep;
  syncMedida();

  // Existencias con filtro: todos, disponibles (con existencia), pocas existencias, agotados
  document.querySelectorAll('[data-stock-filter]').forEach(b => b.classList.toggle('active', b.dataset.stockFilter === stockFilter));
  const inFilter = p => !stockFilter || (stockFilter === 'ok' ? level(p) !== 'out' : level(p) === stockFilter);
  const shown = products.filter(inFilter);
  $('#stockTable').innerHTML = `<thead><tr><th class="num">idproducto</th><th>Producto</th><th class="num">Existencia</th><th>Unidad</th><th class="num">Mínimo</th><th>Estado</th><th>Tienda</th></tr></thead><tbody>` +
    (shown.length ? shown.map(p => `<tr class="${p.activo ? '' : 'off'}"><td class="num">${p.idproducto}</td><td>${escapeHtml(p.nombre)}</td><td class="num">${stockCell(p)}</td><td>${p.unidad === 'pz' ? 'Piezas' : 'Kilos'}</td><td class="num">${minCell(p)}</td><td>${levelTag(p)}</td><td>${stateTag(p)}</td></tr>`).join('')
      : '<tr><td colspan="7" class="muted">Ningún producto en este filtro.</td></tr>') + '</tbody>';

  // Carga inicial de varios productos (conserva lo que ya se escribio al refrescar)
  const prev = Object.fromEntries([...document.querySelectorAll('#bulkTable input')].map(i => [i.name, i.value]));
  $('#bulkTable').innerHTML = '<thead><tr><th>Producto</th><th class="num">Existencia actual</th><th class="num">Cantidad a cargar</th></tr></thead><tbody>' +
    products.filter(p => p.activo).map(p => `<tr><td>${escapeHtml(p.nombre)}</td><td class="num">${stockCell(p)}</td>
      <td class="num"><input class="bulk-q" name="q-${p.idproducto}" type="number" min="0" step="${p.unidad === 'pz' ? 1 : 'any'}" inputmode="decimal" value="${escapeHtml(prev['q-' + p.idproducto] || '')}" aria-label="Cantidad de ${escapeHtml(p.nombre)} en ${p.unidad}"> ${p.unidad}</td></tr>`).join('') + '</tbody>';

  const hs = $('#histProduct'), hk = hs.value;
  hs.innerHTML = '<option value="">Todos los productos (últimos 200)</option>' + products.map(p => `<option value="${p.idproducto}">${p.idproducto} · ${escapeHtml(p.nombre)} (historial completo)</option>`).join('');
  hs.value = hk;

  const MOTIVO = { normal: '', inicial: 'Inventario inicial', venta: 'Venta en tienda', pedido: 'Pedido', devolucion: 'Devolución', merma: 'Merma', ajuste: 'Ajuste manual' };
  const MARCA = { normal: 'Normal', prueba: 'Prueba', reversado: 'Reversado', revision: 'Revisión' };
  const who = id => (id ? profiles.find(x => x.id === id)?.name || 'Administrador' : '—');
  $('#moveTable').innerHTML = moves.length
    ? `<thead><tr><th>Fecha y hora</th><th class="num">idproducto</th><th>Producto</th><th>tipodemovimiento</th><th>Motivo</th><th class="num">cantidad</th><th>Quién</th><th>Nota</th><th>Cuenta en inventario</th></tr></thead><tbody>` +
      moves.map(m => { const p = byId[m.idproducto] || {}; return `<tr class="${m.marca === 'normal' ? '' : 'marked'}">
        <td class="small">${new Date(m.fecha).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}</td><td class="num">${m.idproducto}</td><td>${escapeHtml(p.nombre || '')}</td>
        <td><span class="${m.tipodemovimiento === 'Entrada' ? 't-in' : 't-out'}">${m.tipodemovimiento}</span></td>
        <td class="small">${MOTIVO[m.motivo] || ''}${m.idpedido ? ` #${m.idpedido}` : ''}</td><td class="num">${fmtQty(m.cantidad, p.unidad)} ${p.unidad || ''}</td>
        <td class="small">${escapeHtml(who(m.usuario))}</td>
        <td class="small muted">${escapeHtml(m.nota || '')}${m.marca_nota ? `<br><i>${escapeHtml(m.marca_nota)}</i>` : ''}</td>
        <td><select class="mark-select" data-mark="${m.idmovimiento}" aria-label="Marca del movimiento ${m.idmovimiento}">${Object.entries(MARCA).map(([k, v]) =>
          `<option value="${k}" ${k === m.marca ? 'selected' : ''}>${v}${k === 'normal' || k === 'revision' ? '' : ' (no cuenta)'}</option>`).join('')}</select></td></tr>`; }).join('') + '</tbody>'
    : '<tbody><tr><td class="muted">Aún no hay movimientos. Usa "Cargar inventario inicial" para registrar lo que tienes hoy.</td></tr></tbody>';
}

const productForm = $('#productForm');
function resetProductForm() {
  productForm.reset(); productForm.idproducto.value = '';
  $('#productFormTitle').textContent = 'Nuevo producto';
  $('#productSave').textContent = 'Agregar producto';
  $('#productCancel').hidden = true; $('#productMsg').textContent = '';
}
$('#productCancel').addEventListener('click', resetProductForm);
const syncPesos = () => ($('#pesosRow').hidden = productForm.unidad.value === 'pz');
productForm.unidad.addEventListener('change', syncPesos);
productForm.addEventListener('submit', async e => {
  e.preventDefault();
  const f = productForm, msg = $('#productMsg');
  const id = f.idproducto.value, nombre = f.nombre.value.trim(), categoria = f.categoria.value.trim(), precio = Number(f.precio.value), unidad = f.unidad.value;
  const minimo = f.minimo.value === '' ? 0 : Number(f.minimo.value);
  // Pesos de pieza en gramos -> kg (ej. "300, 400, 500")
  const gramos = unidad === 'pz' ? [] : f.pesos.value.split(/[\s,;]+/).filter(Boolean).map(Number);
  const pesos = [...new Set(gramos)].sort((a, b) => a - b).map(g => Math.round(g) / 1000);
  msg.className = 'auth-msg';
  if (gramos.some(g => !(g >= 50 && g <= 10000))) return (msg.textContent = 'Cada peso de pieza va en gramos, entre 50 y 10,000 (ej. 300, 400, 500).');
  if (pesos.length > 12) return (msg.textContent = 'Máximo 12 pesos de pieza por producto.');
  if (nombre.length < 2) return (msg.textContent = 'Escribe el nombre del producto.');
  if (categoria.length < 2) return (msg.textContent = 'Escribe la categoría.');
  if (f.precio.value === '' || !(precio >= 0)) return (msg.textContent = 'Escribe un precio válido.');
  if (!(minimo >= 0)) return (msg.textContent = 'La existencia mínima no puede ser negativa.');
  const row = { nombre, categoria, precio, unidad, minimo, pesos };
  $('#productSave').disabled = true;
  const { error } = id
    ? await sb.from('productos').update(row).eq('idproducto', id)
    : await sb.from('productos').insert({ ...row, clave: slugify(nombre, inv.products.map(p => p.clave)) });
  $('#productSave').disabled = false;
  if (error) return (msg.textContent = `No se pudo guardar el producto: ${error.message}`);
  toast(id ? `Producto #${id} actualizado` : `"${nombre}" agregado al catálogo`);
  if (unidad === 'kg' && !pesos.length) toast('Guardado sin pesos de pieza: los clientes aún no lo pueden pedir.', 5000);
  resetProductForm();
  loadInventory();
});

const moveForm = $('#moveForm');
function syncMedida() {
  const p = inv.products.find(x => String(x.idproducto) === moveForm.idproducto.value);
  const sel = moveForm.medida, keep = sel.value;
  sel.innerHTML = p?.unidad === 'pz'
    ? '<option value="pz">Piezas (pz)</option>'
    : '<option value="kg">Kilos (kg)</option><option value="g">Gramos (g)</option>';
  if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
  moveForm.cantidad.placeholder = sel.value === 'g' ? 'Ej. 500' : sel.value === 'pz' ? 'Ej. 10' : 'Ej. 2.5';
}
moveForm.idproducto.addEventListener('change', syncMedida);
moveForm.medida.addEventListener('change', syncMedida);
// tipo -> [tipodemovimiento, motivo, nombre]. Merma y ajuste manual (correcciones) piden nota obligatoria.
const MOVE_KIND = { inicial: ['Entrada', 'inicial', 'Inventario inicial'], entrada: ['Entrada', 'normal', 'Entrada'], venta: ['Salida', 'venta', 'Venta en tienda'],
  devolucion: ['Entrada', 'devolucion', 'Devolución'], merma: ['Salida', 'merma', 'Merma'],
  'ajuste+': ['Entrada', 'ajuste', 'Ajuste (+)'], 'ajuste-': ['Salida', 'ajuste', 'Ajuste (−)'] };
const needsNote = motivo => motivo === 'ajuste' || motivo === 'merma';
function syncNote() {
  const motivo = MOVE_KIND[moveForm.tipodemovimiento.value][1];
  $('#moveNoteLabel').textContent = needsNote(motivo) ? 'Nota (obligatoria: ¿qué pasó?)' : 'Nota (opcional)';
  moveForm.nota.placeholder = motivo === 'merma' ? 'Ej. se echó a perder, recorte, caducó' : motivo === 'ajuste' ? 'Ej. conteo físico, error de captura' : 'Ej. proveedor, factura, cliente en tienda';
}
moveForm.tipodemovimiento.addEventListener('change', syncNote);
syncNote();
$('#histProduct').addEventListener('change', loadInventory);
const MARK_LABEL = { normal: 'Normal', prueba: 'Prueba', reversado: 'Reversado', revision: 'Revisión' };
// Marcar un movimiento (prueba / reversado / revision) en lugar de borrarlo: queda en el historial con quien y cuando.
document.addEventListener('change', async e => {
  const sel = e.target.closest('[data-mark]');
  if (!sel) return;
  const m = inv.moves.find(x => String(x.idmovimiento) === sel.dataset.mark);
  const why = sel.value === 'normal' ? 'Vuelve a contar en inventario' : prompt('Nota para esta marca (obligatoria): ¿por qué?', '');
  if (!why || why.trim().length < 3) { sel.value = m.marca; return toast('Escribe una nota de al menos 3 letras.'); }
  const { error } = await sb.from('movimientos').update({ marca: sel.value, marca_nota: why.trim().slice(0, 200) }).eq('idmovimiento', m.idmovimiento);
  if (error) { sel.value = m.marca; return toast(/existencia/.test(error.message) ? 'No se puede: la existencia quedaría negativa.' : 'No se pudo marcar el movimiento.', 5000); }
  toast(`Movimiento ${m.idmovimiento} marcado como ${MARK_LABEL[sel.value]}`);
  loadInventory();
});
moveForm.addEventListener('submit', async e => {
  e.preventDefault();
  const f = moveForm, msg = $('#moveMsg');
  const p = inv.products.find(x => String(x.idproducto) === f.idproducto.value);
  const medida = f.medida.value, [tipo, motivo, label] = MOVE_KIND[f.tipodemovimiento.value], nota = f.nota.value.trim();
  const cantidad = toKg(f.cantidad.value, medida);     // la base de datos guarda kilos (o piezas)
  const asTyped = `${Number(f.cantidad.value).toLocaleString('es-MX')} ${medida}`;
  msg.className = 'auth-msg';
  if (!p) return (msg.textContent = 'Elige un producto.');
  if (!(cantidad > 0)) return (msg.textContent = medida === 'g' ? 'Escribe al menos 1 gramo.' : 'Escribe una cantidad mayor a 0.');
  if (p.unidad === 'pz' && !Number.isInteger(cantidad)) return (msg.textContent = 'Las piezas van en números enteros.');
  if (needsNote(motivo) && nota.length < 3) return (msg.textContent = 'Las mermas y los ajustes necesitan una nota (mínimo 3 letras): ¿qué pasó?');
  $('#moveSave').disabled = true;
  const { error } = await sb.from('movimientos').insert({ idproducto: p.idproducto, tipodemovimiento: tipo, cantidad, nota: nota || null, motivo });
  $('#moveSave').disabled = false;
  if (error) return (msg.textContent = error.code === 'P0001' ? error.message : `No se pudo registrar el movimiento: ${error.message}`);
  toast(`${label} de ${asTyped}${medida === 'g' ? ` (${fmtQty(cantidad, 'kg')} kg)` : ''} de ${p.nombre} registrada`, 3500);
  f.cantidad.value = ''; f.nota.value = '';
  loadInventory();
});

// Carga inicial de varios productos en un solo registro (todo o nada).
$('#bulkForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, msg = $('#bulkMsg');
  msg.className = 'auth-msg';
  const rows = inv.products.filter(p => p.activo).map(p => ({ p, v: (f.elements['q-' + p.idproducto]?.value || '').trim() })).filter(r => r.v);
  if (!rows.length) return (msg.textContent = 'Escribe la cantidad de al menos un producto.');
  const bad = rows.find(r => !(Number(r.v) > 0) || (r.p.unidad === 'pz' && !Number.isInteger(Number(r.v))));
  if (bad) return (msg.textContent = `Revisa ${bad.p.nombre}: ${bad.p.unidad === 'pz' ? 'piezas enteras mayores a 0' : 'kilos mayores a 0'}.`);
  if (!confirm(`Registrar inventario inicial (se suma a la existencia actual):\n\n${rows.map(r => `• ${r.p.nombre}: ${fmtNum(r.v)} ${r.p.unidad}`).join('\n')}`)) return;
  $('#bulkSave').disabled = true;
  const { error } = await sb.from('movimientos').insert(rows.map(r => ({ idproducto: r.p.idproducto, tipodemovimiento: 'Entrada',
    cantidad: Math.round(Number(r.v) * 1000) / 1000, nota: 'Inventario inicial', motivo: 'inicial' })));
  $('#bulkSave').disabled = false;
  if (error) return (msg.textContent = `No se registró nada: ${error.message}`);
  f.reset(); msg.textContent = '';
  toast(`Inventario inicial registrado: ${rows.length} ${rows.length === 1 ? 'producto' : 'productos'}`, 3500);
  loadInventory();
});

// Datos de la tienda (horarios, entrega, envio, compra minima, pagos, preparacion)
const STORE_FIELDS = [['horarios', 'Horario'], ['zona_entrega', 'Zona de entrega'], ['costo_envio', 'Envíos a domicilio'], ['compra_minima', 'Compra mínima'],
  ['metodos_pago', 'Métodos de pago'], ['tiempo_preparacion', 'Tiempo de preparación']];
const FORM_FIELDS = [...STORE_FIELDS, ['datos_transferencia', 'Datos para transferencia']];
async function loadShop() {
  const { data, error } = await sb.from('ajustes').select('horarios, zona_entrega, costo_envio, compra_minima, metodos_pago, tiempo_preparacion, datos_transferencia').maybeSingle();
  if (!error && data) shop = data;
  renderShop();
}
function renderShop() {
  const val = k => (k === 'compra_minima' ? (Number(shop[k]) > 0 ? money(Number(shop[k])) : '') : String(shop[k] || '').trim());
  const rows = STORE_FIELDS.filter(([k]) => val(k)).map(([k, l]) => `<div><dt>${l}</dt><dd>${escapeHtml(val(k))}</dd></div>`).join('');
  document.querySelectorAll('[data-store-info]').forEach(el => (el.innerHTML = `<h3>Información para tu pedido</h3><dl>${rows}
    <div><dt>WhatsApp</dt><dd><a href="https://wa.me/525574580721" target="_blank" rel="noopener">55 7458 0721</a></dd></div></dl>
    ${rows ? '' : '<p class="muted small">Pregúntanos por WhatsApp horarios, zona de entrega, costo de envío y formas de pago.</p>'}`));
  renderCart(); renderMyOrders();
}
function fillStoreForm() {
  const f = $('#storeForm');
  if (f.contains(document.activeElement)) return;     // no borrar lo que se esta escribiendo
  FORM_FIELDS.forEach(([k]) => (f.elements[k].value = shop[k] ?? ''));
}
$('#storeForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, msg = $('#storeMsg'), row = {};
  FORM_FIELDS.forEach(([k]) => (row[k] = k === 'compra_minima' ? Number(f.elements[k].value || 0) : f.elements[k].value.trim() || null));
  msg.className = 'auth-msg';
  if (!(row.compra_minima >= 0)) return (msg.textContent = 'La compra mínima no puede ser negativa.');
  $('#storeSave').disabled = true;
  const { data, error } = await sb.from('ajustes').update(row).eq('id', 1).select('id');
  $('#storeSave').disabled = false;
  if (error || !data?.length) return (msg.textContent = `No se pudo guardar: ${error?.message || 'sin permiso de administrador'}`);
  msg.textContent = '';
  toast('Datos de la tienda guardados: ya se muestran a los clientes');
  document.activeElement?.blur();
  await loadShop(); fillStoreForm();
});

document.addEventListener('click', async e => {
  const sec = e.target.closest('[data-section]');
  if (sec) return showSection(sec.dataset.section);
  const sf = e.target.closest('[data-stock-filter]');
  if (sf) { stockFilter = sf.dataset.stockFilter; return renderInventory(); }
  const ed = e.target.closest('[data-edit]');
  if (ed) {
    const p = inv.products.find(x => String(x.idproducto) === ed.dataset.edit);
    const f = productForm;
    f.idproducto.value = p.idproducto; f.nombre.value = p.nombre; f.categoria.value = p.categoria; f.precio.value = Number(p.precio); f.unidad.value = p.unidad; f.minimo.value = Number(p.minimo) || ''; f.pesos.value = (p.pesos || []).map(w => Math.round(Number(w) * 1000)).join(', '); syncPesos();
    $('#productFormTitle').textContent = `Editar producto #${p.idproducto}`;
    $('#productSave').textContent = 'Guardar cambios';
    $('#productCancel').hidden = false; $('#productMsg').textContent = '';
    return f.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  const tg = e.target.closest('[data-toggle]');
  if (tg) {
    const p = inv.products.find(x => String(x.idproducto) === tg.dataset.toggle);
    tg.disabled = true;
    const { error } = await sb.from('productos').update({ activo: !p.activo }).eq('idproducto', p.idproducto);
    if (error) { tg.disabled = false; return toast('No se pudo cambiar el estado.'); }
    toast(`${p.nombre} ${p.activo ? 'suspendido: ya no aparece en la tienda' : 'activado: ya aparece en la tienda'}`);
    loadInventory();
  }
});

// ---------- Mis pedidos: seguimiento (solo con cuenta) ----------
const STATUS_LABEL = { pendiente: 'Recibido', revision: 'En revisión', confirmado: 'Confirmado', entregado: 'Entregado', cancelado: 'Cancelado' };
const fmtWhen = d => new Date(d).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
function renderMyOrders() {
  // Numero de pedidos en curso: se muestra solo si hay algo nuevo desde la ultima vez que abrio el Menu o Mis pedidos.
  const activeList = orderList.filter(o => o.status === 'pendiente' || o.status === 'revision' || o.status === 'confirmado');
  const active = activeList.length;
  ordersSig = activeList.map(o => `${o.id}:${o.status}`).sort().join(',');
  const showBadge = !!user && active > 0 && ordersSig !== store.get('ordersSeen', '');
  $('#menuBadge').hidden = !showBadge; $('#menuBadge').textContent = active;
  $('#drawerLogout').hidden = !user;
  $('#drawerAccount').innerHTML = user
    ? `Hola, <b>${escapeHtml((profile?.name || user.email || '').split(' ')[0])}</b> <br><span class="muted">Tarjeta Marqués: ${Math.min(stamps, STAMPS_FOR_REWARD)} de ${STAMPS_FOR_REWARD} sellos${pending ? ` · ${pending} por confirmar` : ''}</span>`
    : `<b>Entra o crea tu cuenta</b> para juntar sellos y ver aquí el seguimiento de tus pedidos.
       <span class="guest-actions"><button type="button" data-auth="signup">Crear cuenta</button><button type="button" data-auth="login">Entrar</button></span>`;
  document.querySelectorAll('[data-orders-badge]').forEach(e => { e.hidden = !showBadge; e.textContent = active; });
  $('#drawerAccount').insertAdjacentHTML('beforeend', couponLine());
  const list = $('#myOrdersList'), shown = user ? orderList : guestOrders;
  const join = user ? '' : `<div class="empty-box"><p>${shown.length ? 'Estos son los pedidos que enviaste desde este teléfono. ' : ''}Con tu cuenta verás <b>todos tus pedidos en cualquier teléfono</b> y juntarás sellos para tu regalo.</p>
    <span class="guest-actions"><button type="button" data-auth="signup">Crear cuenta</button><button type="button" data-auth="login">Entrar</button></span></div>`;
  if (!user && !shown.length) return (list.innerHTML = join);
  if (!shown.length) return (list.innerHTML = '<div class="empty-box"><p>Aún no tienes pedidos.</p><button class="btn gold" data-go="cortes">Ver cortes</button></div>');
  const steps = ['pendiente', 'confirmado', 'entregado'];
  const open = list.querySelector('details[open]')?.dataset.id;          // mantener abierto el que estaba viendo
  list.innerHTML = join + [...shown].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 20).map(o => {
    const at = steps.indexOf(o.status === 'revision' ? 'pendiente' : o.status);
    const items = Array.isArray(o.items) ? o.items : [];
    const unit = it => (it.unit === 'pz' ? 'pz' : 'kg');
    const summary = items.map(it => `${escapeHtml(it.name)} ${escapeHtml(itemLabel(it))}`).join(' · ');
    const track = o.status === 'cancelado'
      ? `<p class="steps-cancel">Pedido cancelado · ${fmtWhen(o.status_at)}</p>`
      : `<ol class="steps">${steps.map((s, i) => `<li class="${i <= at ? 'done' : ''}${i === at ? ' now' : ''}"><span aria-hidden="true"></span>${STATUS_LABEL[s]}</li>`).join('')}</ol>`;
    const note = {
      pendiente: 'Enviado, pendiente de confirmación. Te confirmamos por WhatsApp en breve.',
      revision: 'Estamos revisando tu pedido; te escribimos por WhatsApp.',
      confirmado: `Estamos preparando tus cortes. <span class="muted">Confirmado el ${fmtWhen(o.status_at)}</span>`,
      entregado: `¡Buen provecho! <span class="muted">Entregado el ${fmtWhen(o.status_at)}</span>`,
    }[o.status];
    // Detalle: cortes con cantidad y precio, cupon, regalo, fechas y ayuda por WhatsApp
    const rows = items.map(it => {
      const q = Number(it.qty), t = Number(it.total) || 0;
      return `<tr><td>${escapeHtml(it.name)}<span class="muted small"> · ${it.each ? `${money(Number(it.each))} c/u` : `${money(Math.round((t / q) * 100) / 100 || 0)}/${unit(it)}`}</span></td><td class="num">${escapeHtml(itemLabel(it))}</td><td class="num">${money(t)}</td></tr>`;
    }).join('');
    const timeline = [
      `<li><b>Recibido</b><span>${fmtWhen(o.created_at)}</span></li>`,
      o.status !== 'pendiente' && `<li><b>${STATUS_LABEL[o.status]}</b><span>${fmtWhen(o.status_at)}</span></li>`,
    ].filter(Boolean).join('');
    const help = whatsappURL(`Hola, tengo una duda sobre mi pedido ${orderNo(o)} de El Marqués.`);
    return `<details class="my-order status-${o.status}" data-id="${o.id}" ${String(o.id) === open ? 'open' : ''}>
      <summary>
        <header><b>Pedido ${escapeHtml(orderNo(o))}</b><span>${money(Number(o.total_final ?? o.total))}</span></header>
        <p class="muted small">${fmtWhen(o.created_at)} · ${summary}</p>
        ${track}${note ? `<p class="my-order-note">${note}</p>` : ''}${payBox(o)}
        <span class="more-toggle" aria-hidden="true"></span>
      </summary>
      <div class="my-order-more">
        <table class="order-detail"><thead><tr><th>Corte</th><th class="num">Cantidad</th><th class="num">Importe</th></tr></thead>
          <tbody>${rows}</tbody>
          <tfoot>${Number(o.descuento) > 0 ? `<tr class="sub"><td colspan="2">Subtotal</td><td class="num">${money(Number(o.subtotal))}</td></tr>
            <tr class="sub"><td colspan="2">Descuento cupón</td><td class="num">-${money(Number(o.descuento))}</td></tr>` : ''}
            <tr><td colspan="2">Total estimado</td><td class="num">${money(Number(o.total))}</td></tr>${o.total_final != null ? `<tr><td colspan="2">Total final (con envío)</td><td class="num">${money(Number(o.total_final))}</td></tr>` : ''}</tfoot></table>
        ${o.direccion ? `<p class="small"><b>Entrega:</b> ${escapeHtml(o.direccion)}</p>` : ''}${o.nota ? `<p class="small"><b>Nota:</b> ${escapeHtml(o.nota)}</p>` : ''}
        ${o.es_prueba ? '<p class="detail-tag">Este pedido se marcó como prueba: no cuenta para sellos.</p>' : ''}
        <p class="muted small">El peso final puede variar un poco al cortar; te confirmamos el total por WhatsApp.</p>
        ${o.coupon ? `<p class="detail-tag">Cupón <b>${escapeHtml(o.coupon)}</b>: ${COUPON_PCT}% descontado del total.</p>` : ''}
        ${o.redeem ? `<p class="detail-tag">Usaste el <b>${REWARD_PCT}% de tu tarjeta</b> de ${STAMPS_FOR_REWARD} sellos</p>` : ''}
        ${user && !o.es_prueba && Number(o.subtotal ?? o.total) >= MIN_ORDER_FOR_STAMP && o.status !== 'cancelado' ? `<p class="detail-tag">${o.status === 'pendiente' || o.status === 'revision' ? 'Sumará 1 sello al confirmarse' : 'Sumó 1 sello a tu tarjeta'}</p>` : ''}
        <ul class="timeline">${timeline}</ul>
        <a class="btn ghost help-btn" href="${help}" target="_blank" rel="noopener">¿Dudas con este pedido? Escríbenos</a>
      </div>
    </details>`;
  }).join('');
}
// Pago de un pedido: tarjeta (Stripe) o datos de transferencia cuando ya esta confirmado; contra entrega al recibir.
function payBox(o) {
  if (o.status === 'cancelado' || !o.metodo_pago) return '';
  const total = Number(o.total_final ?? o.total), listo = o.status === 'confirmado' || o.status === 'entregado';
  if (o.pago === 'pagado') return `<p class="pay-box paid"><b>Pagado</b> · ${o.pago_ref && o.metodo_pago === 'tarjeta' ? escapeHtml(o.pago_ref.split(' · ')[0]) : PAY_SHORT[o.metodo_pago]} · ${money(total)}</p>`;
  if (o.metodo_pago === 'contraentrega') return `<p class="pay-box">Pagas al recibir: <b>${money(total)}</b>${listo ? '' : ' (total final por confirmar)'}</p>`;
  if (!listo) return `<p class="pay-box">Pago con ${PAY_SHORT[o.metodo_pago]}: podrás pagar cuando confirmemos tu total final.</p>`;
  if (o.metodo_pago === 'tarjeta') return `<div class="pay-box"><span>Total a pagar: <b>${money(total)}</b></span><button type="button" class="btn gold" data-pay="${o.id}">Pagar con tarjeta</button></div>`;
  const datos = String(shop.datos_transferencia || '').trim();
  return `<div class="pay-box"><span>Transfiere <b>${money(total)}</b></span><p class="pay-data">${datos ? escapeHtml(datos) : 'Te enviamos los datos para transferir por WhatsApp.'}</p>
    <a class="btn whatsapp" href="${whatsappURL(`Hola, envío mi comprobante de transferencia del pedido ${orderNo(o)} por ${money(total)}.`)}" target="_blank" rel="noopener">Enviar comprobante por WhatsApp</a></div>`;
}
// ---------- Pago con tarjeta (Stripe) ----------
// Los campos de la tarjeta los dibuja Stripe dentro de la app; aqui solo se recibe el resultado.
const cardDlg = $('#cardDialog');
let stripeJs = null, cardPay = null;                  // cardPay: { o, stripe, elements }
const loadStripeJs = () => (stripeJs ||= new Promise((ok, fail) => {
  const sc = document.createElement('script');
  sc.src = 'https://js.stripe.com/v3/';
  sc.onload = () => ok();
  sc.onerror = () => { stripeJs = null; fail(new Error('No se pudo cargar el pago seguro. Revisa tu conexión.')); };
  document.head.append(sc);
}));
async function pagoTarjeta(body) {
  const { data, error } = await sb.functions.invoke('pago-tarjeta', { body });
  if (error) throw new Error((error.context ? (await error.context.json().catch(() => ({}))).error : '') || 'No pudimos conectar con el pago. Intenta de nuevo.');
  return data;
}
async function openCardPay(id) {
  const o = orderList.find(x => x.id === id);
  if (!o) return;
  const total = Number(o.total_final ?? o.total);
  cardPay = null;
  $('#cardLead').innerHTML = `Pedido <b>${escapeHtml(orderNo(o))}</b> · Total <b>${money(total)}</b>`;
  $('#cardMsg').textContent = '';
  $('#cardPay').disabled = true; $('#cardPay').textContent = `Pagar ${money(total)}`;
  $('#cardElement').innerHTML = '<p class="muted small">Cargando pago seguro…</p>';
  cardDlg.showModal();
  try {
    const [d] = await Promise.all([pagoTarjeta({ id }), loadStripeJs()]);
    if (d.pagado) { cardDlg.close(); return showPaid(o, d.ref); }
    const stripe = Stripe(d.publishableKey, { locale: 'es-419' });
    const elements = stripe.elements({ clientSecret: d.clientSecret, appearance: {
      theme: 'night', variables: { colorPrimary: '#d6b25e', colorBackground: '#0d0c0f', colorText: '#f3ead8', colorDanger: '#ff9b85',
        fontFamily: 'Inter, system-ui, sans-serif', borderRadius: '12px' } } });
    $('#cardElement').innerHTML = '';
    const pe = elements.create('payment', { layout: 'tabs' });
    pe.on('ready', () => ($('#cardPay').disabled = false));
    pe.mount('#cardElement');
    cardPay = { o, stripe, elements };
  } catch (err) {
    $('#cardElement').innerHTML = '';
    $('#cardMsg').textContent = err.message;
  }
}
$('#cardForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!cardPay) return;
  const btn = $('#cardPay'), label = btn.textContent, { o, stripe, elements } = cardPay;
  btn.disabled = true; btn.textContent = 'Procesando pago…'; $('#cardMsg').textContent = '';
  const { error, paymentIntent } = await stripe.confirmPayment({ elements, redirect: 'if_required',
    confirmParams: { return_url: `${location.origin}${location.pathname}#pedidos` } });
  if (error) {                                       // tarjeta rechazada, datos incompletos, 3D Secure cancelado...
    btn.disabled = false; btn.textContent = label;
    return ($('#cardMsg').textContent = error.message || 'El pago no se aprobó. Revisa los datos o usa otra tarjeta.');
  }
  if (paymentIntent?.status === 'succeeded') {
    let ref = '';
    try { ref = (await pagoTarjeta({ id: o.id, verificar: true })).ref || ''; } catch { /* el aviso de Stripe lo marca despues */ }
    cardDlg.close(); cardPay = null;
    return showPaid(o, ref);
  }
  btn.disabled = false; btn.textContent = label;
  $('#cardMsg').textContent = 'Tu banco aún está procesando el pago. Revisa Mis pedidos en unos minutos.';
});
cardDlg.addEventListener('click', e => { if (e.target === cardDlg || e.target.closest('[data-close]')) cardDlg.close(); });
// Pago aprobado: comprobante en la app y copia por WhatsApp (recordatorio para el cliente y aviso para la carniceria)
function showPaid(o, ref) {
  const total = Number(o.total_final ?? o.total), tarjeta = String(ref || '').split(' · ')[0];
  const msg = ['*Pago con tarjeta aprobado* · El Marqués Meat Boutique', `Pedido ${orderNo(o)}`, `Monto: ${money(total)}`,
    tarjeta && `Tarjeta: ${tarjeta.replace(/^Tarjeta /, '')}`, `Fecha: ${new Date().toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}`,
    '', 'Puedes seguir tu pedido en la app, en Mis pedidos.'].filter(x => typeof x === 'string').join('\n');
  $('#sentTitle').textContent = '¡Pago aprobado!';
  $('#sentBody').innerHTML = `<p class="done-code">Pedido <b>${escapeHtml(orderNo(o))}</b></p>
    <p><span class="state-pill state-entregado">Pagado · ${money(total)}</span></p>
    <p class="auth-lead">${tarjeta ? `${escapeHtml(tarjeta)}. ` : ''}Envía la copia por WhatsApp: te queda como recordatorio y a nosotros nos llega el aviso.</p>`;
  $('#sentWa').href = whatsappURL(msg); $('#sentWa').textContent = 'Enviar copia por WhatsApp';
  if (!sentDlg.open) sentDlg.showModal();
  loadAccount();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-pay]');
  if (!b) return;
  e.preventDefault();                                // esta dentro del <summary>: no abrir/cerrar el detalle
  openCardPay(Number(b.dataset.pay));
});
if (/redirect_status=succeeded/.test(location.href)) {   // regreso de la verificacion del banco (3D Secure)
  setTimeout(() => toast('¡Pago aprobado! En unos segundos tu pedido aparecerá como pagado.', 6000), 800);
  setTimeout(() => user && loadAccount(), 6000);
}

// Avisa cuando un pedido cambio de estado desde la ultima vez que el cliente abrio la app.
function notifyStatusChanges() {
  const seen = store.get('seenStatus', {}), msgs = [];
  for (const o of orderList) {
    if (seen[o.id] && seen[o.id] !== o.status && o.status !== 'pendiente')
      msgs.push({ revision: `Estamos revisando tu pedido ${orderNo(o)}`, confirmado: `Tu pedido ${orderNo(o)} fue confirmado`, entregado: `Tu pedido ${orderNo(o)} fue entregado. ¡Buen provecho!`, cancelado: `Tu pedido ${orderNo(o)} fue cancelado` }[o.status]);
    seen[o.id] = o.status;
  }
  store.set('seenStatus', seen);
  if (msgs.length) toast(msgs.join(' · ') + ' · Míralo en Mis pedidos', 6000);
}

// ---------- Menú hamburguesa ----------
const menuDlg = $('#menuDialog');
function markOrdersSeen() { store.set('ordersSeen', ordersSig); renderMyOrders(); }
function openMenu() { renderMyOrders(); markOrdersSeen(); if (!menuDlg.open) menuDlg.showModal(); }
$('#menuBtn').addEventListener('click', openMenu);
$('#menuClose').addEventListener('click', () => menuDlg.close());
// Se cierra al tocar fuera o al elegir una opción (la navegación la hace el manejador general de data-go / data-auth).
menuDlg.addEventListener('click', e => { if (e.target === menuDlg || e.target.closest('[data-go], [data-auth], [data-logout]')) menuDlg.close(); });

document.addEventListener('click', e => {
  const b = e.target.closest('[data-coupon]');
  if (!b || !coupon) return;
  couponOn = b.dataset.coupon === 'on'; store.set('couponOn', couponOn);
  render(); resetGame();
  if (!couponOn) return toast('Guardamos tu cupón para otro pedido (mientras esté vigente).', 3500);
  toast(`Cupón aplicado: ${coupon.pct}% de descuento en tu pedido`, 3500);
  location.hash = cartLines(cart).length ? 'pedido' : 'cortes';
});

function render() { renderPromos(); renderMyOrders(); renderCatalog(); renderCart(); renderLoyalty(); }
render(); resetGame();
show(location.hash.slice(1) || 'inicio');
loadShop();
// Existencia al dia mientras la tienda esta abierta: ajusta el carrito y avisa si algo se acabo.
setInterval(() => { if (!document.hidden && !isAdmin) loadCatalog().then(render); }, 60e3);
