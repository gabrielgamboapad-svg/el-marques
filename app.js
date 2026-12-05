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
const fmtDay = iso => new Date(iso).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
const couponText = c => `${c.code} (${c.pct}% de descuento, vence el ${fmtDay(c.expires)})`;
let user = null, profile = null, orderList = [], stamps = 0, pending = 0, isAdmin = false;

const $ = s => document.querySelector(s);
const toast = (msg, ms = 2200) => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms); };
const STAR = '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/></svg>';

// ---------- Navegacion ----------
function show(id) {
  if (isAdmin) id = 'admin';                         // la cuenta admin solo usa el Panel
  else if (!document.getElementById(id) || id === 'admin') id = 'inicio';
  if (id === 'admin') refreshAdmin();
  document.querySelectorAll('.view').forEach(v => (v.hidden = v.id !== id));
  document.querySelectorAll('.topnav button, .drawer-nav button').forEach(b => b.classList.toggle('active', b.dataset.go === id));
  scrollTo(0, 0);
}
document.addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) location.hash = b.dataset.go; });
addEventListener('hashchange', () => show(location.hash.slice(1)));

// ---------- Catalogo ----------
// Aviso de existencia en la tarjeta: agotado, lo maximo ya esta en el carrito, o quedan pocos.
const LOW_STOCK = { kg: 2, pz: 3 };
function stockNote(p) {
  const max = maxQty(p);
  if (max <= 0) return '<div class="stock-note out">Sin existencia · pronto tendremos más</div>';
  if (cart[p.id] >= max) return `<div class="stock-note">Es todo lo que hay por ahora (${qtyLabel(max, p.unit)})</div>`;
  if (max <= LOW_STOCK[p.unit]) return `<div class="stock-note">¡Quedan ${qtyLabel(max, p.unit)}!</div>`;
  return '';
}
const noMoreMsg = p => maxQty(p) <= 0
  ? `${p.name} está agotado por ahora. ¡Pronto tendremos más!`
  : `Solo hay ${qtyLabel(maxQty(p), p.unit)} de ${p.name} en existencia. ¡Pronto tendremos más!`;

function renderCatalog() {
  const list = PRODUCTS.filter(p => p.active !== false);
  const cats = [...new Set(list.map(p => p.cat))];
  $('#catalog').innerHTML = cats.map(cat => `<h2>${escapeHtml(cat)}</h2><div class="grid">` + list.filter(p => p.cat === cat).map(p => `
    <div class="product has-thumb ${maxQty(p) <= 0 ? 'out' : ''}">
      <div class="thumb">${PHOTOS.includes(p.id) ? `<img src="assets/cortes/${p.id}.jpg" alt="${escapeHtml(p.name)}" loading="lazy">` : ''}${maxQty(p) <= 0 ? '<span class="soldout">Agotado</span>' : ''}</div>
      <div><div class="name">${escapeHtml(p.name)}</div><div class="price">${money(p.price)} / ${p.unit}</div>${stockNote(p)}</div>
      ${cart[p.id]
        ? `<div class="stepper"><button data-q="${p.id}" data-d="-1" aria-label="Menos">−</button><output>${qtyLabel(cart[p.id], p.unit)}</output><button data-q="${p.id}" data-d="1" aria-label="Más" ${cart[p.id] >= maxQty(p) ? 'class="at-max"' : ''}>+</button></div>`
        : maxQty(p) <= 0 ? '<button class="add" disabled>Agotado</button>' : `<button class="add" data-q="${p.id}" data-d="1">Agregar</button>`}
    </div>`).join('') + '</div>').join('');
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-q]');
  if (!b) return;
  const wasNew = !cart[b.dataset.q];
  const next = changeQty(cart, b.dataset.q, +b.dataset.d);
  if (next === cart) return toast(noMoreMsg(PRODUCTS.find(p => p.id === b.dataset.q)), 3500);
  cart = next;
  store.set('cart', cart);
  if (wasNew) toast('Agregado a tu pedido');
  render();
});

// ---------- Pedido ----------
function renderCart() {
  const lines = cartLines(cart);
  $('#cartEmpty').hidden = lines.length > 0;
  $('#checkout').hidden = lines.length === 0;
  // Urgencia: las existencias no se apartan hasta que confirmamos el pedido.
  const isLow = l => maxQty(l) <= LOW_STOCK[l.unit];
  const low = lines.filter(isLow);
  $('#hurryNote').hidden = !lines.length;
  $('#hurryNote').innerHTML = low.length
    ? `<span class="hurry-ico" aria-hidden="true">⏳</span><span><b>¡Haz tu pedido pronto!</b> Quedan pocas existencias de ${low.map(l => `${escapeHtml(l.name)} (${qtyLabel(maxQty(l), l.unit)})`).join(', ')} y se pueden agotar.</span>`
    : '<span class="hurry-ico" aria-hidden="true">⏳</span><span><b>Envía tu pedido pronto:</b> otros clientes también están pidiendo y las existencias cambian durante el día.</span>';
  $('#hurryNote').classList.toggle('urgent', low.length > 0);
  $('#cartList').innerHTML = lines.map(l => `
    <div class="product">
      <div><div class="name">${escapeHtml(l.name)}</div><div class="line-total">${money(l.price)}/${l.unit} · ${money(l.total)}</div>${isLow(l) ? `<div class="stock-note">¡Quedan ${qtyLabel(maxQty(l), l.unit)}!</div>` : ''}</div>
      <div class="stepper"><button data-q="${l.id}" data-d="-1" aria-label="Menos">−</button><output>${qtyLabel(l.qty, l.unit)}</output><button data-q="${l.id}" data-d="1" aria-label="Más">+</button></div>
    </div>`).join('');
  const total = cartTotal(cart);
  const t = applyDiscount(total, coupon ? coupon.pct : 0);     // la base de datos vuelve a calcular el descuento
  $('#cartTotal').textContent = money(t.total);
  $('#subRow').hidden = $('#discRow').hidden = !coupon;
  $('#cartSubtotal').textContent = money(t.subtotal);
  $('#cartDiscount').textContent = '-' + money(t.descuento);
  $('#discLabel').textContent = coupon ? `Descuento ${coupon.pct}% (cupón ${coupon.code})` : '';
  $('#redeemRow').hidden = stamps < STAMPS_FOR_REWARD;
  $('#rewardName').textContent = REWARD;
  $('#firstRow').hidden = !user || orderList.length > 0;
  $('#couponRow').hidden = !coupon;
  if (coupon) $('#couponRow').innerHTML = `🔥 Cupón del juego <b>${coupon.code}</b>: ${coupon.pct}% de descuento · vence el ${fmtDay(coupon.expires)}. Ya está descontado del total.`;
  $('#redeemRow').hidden = !user || stamps < STAMPS_FOR_REWARD;
  $('#phoneRow').hidden = !!user;
  $('#guestNote').hidden = !!user || !lines.length;
  $('#guestNote').innerHTML = `<b>⚠ Estás pidiendo sin cuenta:</b> ${total >= MIN_ORDER_FOR_STAMP ? 'este pedido <b>no sumará su sello</b>' : 'tus pedidos <b>no suman sellos</b>'} para tu regalo de ${escapeHtml(REWARD)} y <b>no podrás ver el seguimiento</b> de tu pedido (cuando lo confirmemos y cuando se entregue).
    <span class="guest-actions"><button type="button" data-auth="signup">Crear cuenta gratis</button><button type="button" data-auth="login">Ya tengo cuenta</button></span>`;
  const n = lines.length;
  document.querySelectorAll('[data-badge]').forEach(b => { b.hidden = !n; b.textContent = n; });
  $('#topTotal').textContent = n ? money(t.total) : '';
  $('#cartPeek').hidden = !n;
  $('#peekText').innerHTML = `${n} ${n === 1 ? 'corte' : 'cortes'} · <b>${money(t.total)}</b>`;
}

const form = ['fName', 'fPhone', 'fAddress', 'fNote'];
form.forEach(id => { $('#' + id).value = store.get(id, ''); $('#' + id).addEventListener('input', e => { store.set(id, e.target.value); $('#checkoutMsg').textContent = ''; }); });

// Los datos se piden hasta enviar: nombre, WhatsApp (si no tiene cuenta) y entrega.
function checkoutError() {
  if ($('#fName').value.trim().length < 2) return ['fName', 'Escribe tu nombre para tu pedido.'];
  if (!user && $('#fPhone').value.replace(/\D/g, '').length !== 10) return ['fPhone', 'Escribe tu WhatsApp a 10 dígitos para confirmarte el pedido.'];
  if ($('#fAddress').value.trim().length < 3) return ['fAddress', 'Escribe tu dirección de entrega o "recojo en tienda".'];
  return null;
}
const guestDlg = $('#guestDialog');
$('#sendOrder').addEventListener('click', () => {
  const err = checkoutError();
  if (err) { $('#checkoutMsg').textContent = err[1]; return $('#' + err[0]).focus(); }
  if (user) return sendOrder();
  const total = cartTotal(cart);
  $('#guestLead').innerHTML = total >= MIN_ORDER_FOR_STAMP
    ? `Si envías sin registrarte <b>perderás el sello de este pedido</b> (con ${STAMPS_FOR_REWARD} sellos te llevas ${escapeHtml(REWARD)}) y <b>no recibirás el seguimiento</b> de cuándo se confirma y se entrega. Crear tu cuenta toma menos de un minuto.`
    : `Sin cuenta <b>no juntas sellos</b> para tu regalo de ${escapeHtml(REWARD)} y <b>no recibirás el seguimiento</b> de cuándo se confirma y se entrega tu pedido. Crear tu cuenta toma menos de un minuto.`;
  guestDlg.showModal();
});
$('#guestSend').addEventListener('click', () => { guestDlg.close(); sendOrder(); });   // sigue siendo el clic del cliente: WhatsApp no se bloquea
$('#guestSignup').addEventListener('click', () => { guestDlg.close(); openAuth('signup', 'Crea tu cuenta y este pedido sumará su sello. Tu carrito se queda guardado.'); });
$('#guestLogin').addEventListener('click', () => { guestDlg.close(); openAuth('login', 'Entra y envía tu pedido para sumar tu sello.'); });
guestDlg.addEventListener('click', e => { if (e.target === guestDlg) guestDlg.close(); });

async function sendOrder() {
  const btn = $('#sendOrder');
  const redeem = !!user && $('#fRedeem').checked && stamps >= STAMPS_FOR_REWARD;
  const first = !!user && orderList.length === 0;
  const win = window.open('about:blank', '_blank');   // se abre ya (en el clic) para que el navegador no lo bloquee
  btn.disabled = true;
  if (await loadCatalog()) { btn.disabled = false; win?.close(); render(); return; }   // la existencia cambio: que revise su pedido
  if (!cartLines(cart).length) { btn.disabled = false; win?.close(); return; }
  const items = cartLines(cart).map(({ id, name, qty, unit, total }) => ({ id, name, qty, unit, total }));
  const name = $('#fName').value.trim(), phone = $('#fPhone').value.replace(/\D/g, '');
  let code, error;
  // El total y el descuento los recalcula la base de datos; aqui van subtotal, direccion y nota para el panel.
  const order = { items, subtotal: cartTotal(cart), total: applyDiscount(cartTotal(cart), coupon ? coupon.pct : 0).total, coupon: coupon?.code ?? null,
    direccion: $('#fAddress').value.trim().slice(0, 200), nota: $('#fNote').value.trim().slice(0, 300) || null };
  if (user) {
    let data;
    ({ data, error } = await sb.from('orders').insert({ ...order, redeem }).select('id').single());
    code = data?.id;
  } else {
    // El invitado no puede leer su pedido de vuelta: la app genera el codigo que va en el mensaje.
    code = 'W-' + Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '0');
    ({ error } = await sb.from('orders').insert({ ...order, guest_name: name, guest_phone: phone, codigo: code }));
  }
  btn.disabled = false;
  if (error) {
    win?.close();
    if (/Cupón/.test(error.message)) {          // cupon ya usado, vencido o invalido: se quita y el cliente revisa el total
      coupon = null; store.set('coupon', null); render();
      return toast(`${error.message}: lo quitamos de tu pedido. Revisa el total y vuelve a enviar.`, 6000);
    }
    return toast('No pudimos registrar tu pedido. Intenta de nuevo.', 3500);
  }

  const msg = orderMessage(cart, { name, phone: user ? '' : phone, address: $('#fAddress').value.trim(), note: $('#fNote').value.trim(),
    coupon: coupon ? { code: coupon.code, pct: coupon.pct, until: fmtDay(coupon.expires) } : null, redeem, first, code });
  if (win) win.location.href = whatsappURL(msg); else location.href = whatsappURL(msg);
  cart = {}; coupon = null;
  store.set('cart', cart); store.set('coupon', coupon);
  $('#fRedeem').checked = false;
  if (user) {
    await loadAccount();
    toast(redeem ? '¡Pedido enviado! Disfruta tu regalo 🎁' : '¡Pedido enviado! Tu sello se suma al confirmarlo ⭐', 3500);
    location.hash = 'pedidos';                       // ahi ve el seguimiento de su pedido
  } else {
    render();
    toast('¡Pedido enviado! Te confirmamos por WhatsApp. Crea tu cuenta para seguir tus pedidos y ganar sellos.', 5000);
    location.hash = 'inicio';
  }
}

// ---------- Lealtad ----------
function renderLoyalty() {
  $('#howStamp').textContent = `Cada pedido desde ${money(MIN_ORDER_FOR_STAMP)} suma un sello a tu tarjeta.`;
  $('#howReward').textContent = `Con ${STAMPS_FOR_REWARD} sellos te llevas: ${REWARD}.`;
  $('#loyaltyRule').textContent = `Gana un sello en cada pedido desde ${money(MIN_ORDER_FOR_STAMP)}. Al completar ${STAMPS_FOR_REWARD} sellos te llevas un regalo.`;
  $('#stamps').innerHTML = Array.from({ length: STAMPS_FOR_REWARD }, (_, i) =>
    i < stamps ? `<div class="stamp on">${STAR}</div>` : `<div class="stamp ${i === STAMPS_FOR_REWARD - 1 ? 'gift' : ''}">${i === STAMPS_FOR_REWARD - 1 ? '🎁' : i + 1}</div>`).join('');
  $('#rewardText').innerHTML = (stamps >= STAMPS_FOR_REWARD
    ? `<span class="goldtext">¡Tarjeta completa!</span><br>Canjea <b>${REWARD}</b> en tu próximo pedido.`
    : `Te faltan <b>${STAMPS_FOR_REWARD - stamps}</b> para tu regalo:<br>${REWARD}`)
    + (pending ? `<span class="pending-note">⏳ ${pending} ${pending === 1 ? 'sello' : 'sellos'} por confirmar</span>` : '');
  $('#accountRow').innerHTML = user
    ? `Tarjeta de <b>${escapeHtml(profile?.name || user.email)}</b> <button type="button" id="logoutBtn">Cerrar sesión</button>`
    : `<button type="button" data-auth="signup">Crea tu cuenta</button> o <button type="button" data-auth="login">inicia sesión</button> para guardar tus sellos y seguir tus pedidos.`;
}

// ---------- Juego: El Termino Perfecto ----------
// Un intento por dia local. Se guarda { date, won, verdict } para mostrar el resultado al volver.
let running = false, pos = 0, raf, zone;
const lastGame = () => { const g = store.get('lastGame', null); return typeof g === 'string' ? { date: g, won: !!coupon } : g; };
function untilTomorrow() {
  const ms = msToMidnight(), h = Math.floor(ms / 3600e3), m = Math.ceil((ms % 3600e3) / 60e3);
  return h ? `${h} h ${m} min` : `${m} min`;
}
const tomorrowName = () => { const d = new Date(); d.setDate(d.getDate() + 1); return fmtDay(d); };
function gameResult(g) {
  if (g.won && coupon) return `<div class="ticket win">
      <span class="ticket-eyebrow">🥩 ¡Término perfecto! Ganaste</span>
      <strong class="ticket-pct">${coupon.pct}% de descuento</strong>
      <div class="ticket-code" aria-label="Código del cupón">${coupon.code}</div>
      <ul class="ticket-terms">
        <li>📅 Vence el <b>${fmtDay(coupon.expires)}</b>.</li>
        <li>🛒 Válido en <b>un solo pedido</b>; se agrega solo a tu próximo pedido en la app.</li>
        <li>💬 Si pides directo por WhatsApp, escribe el código <b>${coupon.code}</b> en tu mensaje.</li>
        <li>✅ El 10% se descuenta del total de tu pedido (lo ves en el carrito).</li>
        <li>🔒 Cada cupón es único y se usa una sola vez.</li>
      </ul>
      <button class="btn gold" data-go="cortes">Usar en mi pedido</button>
    </div>`;
  if (g.won) return `<div class="ticket"><span class="ticket-eyebrow">Ya jugaste hoy</span>
      <p>Tu cupón de hoy ya se usó o venció. Vuelve el <b>${tomorrowName()}</b> por otro intento.</p>
      <p class="muted small">Puedes volver a jugar en <span data-countdown>${untilTomorrow()}</span>.</p></div>`;
  return `<div class="ticket lose">
      <span class="ticket-eyebrow">${g.verdict === 'crudo' ? '🥶 Quedó muy crudo' : g.verdict === 'quemado' ? '🔥 Se te quemó' : 'Esta vez no'}</span>
      <strong class="ticket-title">¡Casi lo logras!</strong>
      <p>Hoy ya usaste tu intento. Vuelve el <b>${tomorrowName()}</b> y gana tu 10% de descuento.</p>
      <p class="muted small">Puedes volver a jugar en <span data-countdown>${untilTomorrow()}</span>.</p>
    </div>`;
}
setInterval(() => document.querySelectorAll('[data-countdown]').forEach(e => (e.textContent = untilTomorrow())), 30e3);

function resetGame() {
  const g = lastGame(), played = g?.date === localDay();
  zone = { from: 40 + Math.random() * 12, width: 11 };
  Object.assign($('#zone').style, { left: zone.from + '%', width: zone.width + '%' });
  $('#needle').style.left = '0%';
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
    if (error) {                                   // sin cupon guardado no se gasta el intento
      $('#grillBtn').disabled = false; $('#grillLabel').textContent = '¡Asar!';
      return ($('#gameMsg').innerHTML = '<p class="game-hint">¡Ganaste! Pero no pudimos guardar tu cupón. Revisa tu conexión y vuelve a intentarlo.</p>');
    }
    coupon = { code, pct: COUPON_PCT, expires: couponExpiry().toISOString() };
    store.set('coupon', coupon);
  }
  const g = { date: localDay(), won, verdict: won ? 'perfecto' : pos < zone.from ? 'crudo' : 'quemado' };
  store.set('lastGame', g);
  $('#gameMsg').innerHTML = gameResult(g);
  $('#grillBtn').disabled = true; $('#grillLabel').textContent = 'Mañana';
  if (won) toast(`¡Ganaste ${COUPON_PCT}% de descuento! Cupón ${coupon.code}`, 4000);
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

  set('topStamps', user ? `${Math.min(stamps, STAMPS_FOR_REWARD)}/${STAMPS_FOR_REWARD}` : 'Entrar');
  set('homeTitle', ready ? '¡Tu regalo está listo!' : `Junta ${STAMPS_FOR_REWARD} sellos y gana`);
  set('homeText', ready ? `Canjea ${REWARD} en tu próximo pedido.` : `${REWARD}. Llevas ${sellos(stamps)}: cada pedido desde ${money(MIN_ORDER_FOR_STAMP)} suma uno.`);
  set('needTitle', ready ? '¡Tienes un regalo por canjear!' : need ? `Te faltan ${money(need)} para tu sello` : '¡Este pedido gana un sello!');
  set('needText', ready ? `Márcalo al enviar tu pedido: ${REWARD}.` : `Llevas ${stamps} de ${STAMPS_FOR_REWARD} · Al completar tu tarjeta: ${REWARD}.`);
  set('lealTitle', ready ? '¡Tarjeta completa!' : `Solo ${sellos(left)} más`);
  set('lealText', ready ? `Canjea ${REWARD} en tu próximo pedido.` : `y te llevas ${REWARD}. Cada pedido desde ${money(MIN_ORDER_FOR_STAMP)} suma un sello.`);
}

// ---------- Cuenta (Supabase Auth) ----------
const escapeHtml = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- Catalogo desde Supabase (si falla, se queda la lista de logic.js) ----------
async function loadCatalog() {
  const { data, error } = await sb.from('productos').select('idproducto, clave, nombre, categoria, precio, unidad, activo, existencia').order('idproducto');
  if (error || !data?.length) return false;
  PRODUCTS.splice(0, PRODUCTS.length, ...data.map(productFromRow));
  if (isAdmin) return false;
  const { cart: fixed, changed } = clampCart(cart);
  if (Object.keys(fixed).length === Object.keys(cart).length && !changed.length) return false;
  cart = fixed; store.set('cart', cart);
  toast(changed.length ? `Ajustamos tu pedido: ya no hay suficiente ${changed.join(', ')}. ¡Pronto tendremos más!` : 'Actualizamos tu pedido: un producto ya no está disponible.', 5000);
  return true;
}

async function loadAccount() {
  const { data: { session } } = await sb.auth.getSession();
  user = session?.user ?? null;
  if (user) {
    const [p, o] = await Promise.all([
      sb.from('profiles').select('name, phone').eq('id', user.id).maybeSingle(),
      sb.from('orders').select('id, user_id, items, subtotal, descuento, total, coupon, status, status_at, redeem, created_at, direccion, nota, es_prueba'),
    ]);
    profile = p.data; orderList = (o.data || []).filter(x => x.user_id === user.id);
    isAdmin = !!(await sb.from('admins').select('user_id').eq('user_id', user.id).maybeSingle()).data;
    if (profile?.name && !$('#fName').value) { $('#fName').value = profile.name; store.set('fName', profile.name); }
  } else { profile = null; orderList = []; isAdmin = false; }
  await loadCatalog();
  ({ stamps, pending } = stampsFromOrders(orderList));
  if (user && !isAdmin) notifyStatusChanges();
  document.querySelectorAll('[data-admin]').forEach(e => (e.hidden = !isAdmin));
  document.body.classList.toggle('admin-mode', isAdmin);
  render();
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
function openAuth(mode = 'signup', lead = 'Regístrate para hacer tu pedido y guardar tus sellos.') {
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
    (pendingCart ? ' Tu carrito sigue aquí: envía tu pedido para ganar tu sello ⭐' : authMode === 'signup' ? ' Ya puedes juntar sellos ⭐' : ''), 5000);
  if (pendingCart) location.hash = 'pedido';
});

// ---------- Panel de administrador ----------
// ponytail: trae los ultimos 500 pedidos y todos los perfiles; paginar cuando haya miles.
let adminData = { orders: [], profiles: [], stock: {}, coupons: {} }, adminStatus = 'pendiente';
const EMPTY_LABEL = { pendiente: 'pendientes', revision: 'en revisión', confirmado: 'confirmados', entregado: 'entregados', cancelado: 'cancelados', prueba: 'de prueba' };
const ORDER_STATE_LABEL = { pendiente: 'Pendiente', revision: 'En revisión', confirmado: 'Confirmado', entregado: 'Entregado', cancelado: 'Cancelado' };
async function loadAdmin() {
  if (!isAdmin) return;
  $('#adminList').innerHTML = '<p class="muted">Cargando pedidos…</p>';
  const [o, p, st, cu, au] = await Promise.all([
    sb.from('orders').select('id, user_id, items, subtotal, descuento, total, coupon, redeem, status, status_at, created_at, codigo, guest_name, guest_phone, direccion, nota, es_prueba, posible_prueba')
      .order('created_at', { ascending: false }).limit(500),
    sb.from('profiles').select('id, name, phone'),
    sb.from('existencias').select('clave, existencia'),
    sb.from('cupones').select('codigo, vence'),
    sb.from('auditoria').select('id, fecha, usuario, accion, idpedido, detalle').order('id', { ascending: false }).limit(100),
  ]);
  if (o.error || p.error || st.error || cu.error || au.error) return ($('#adminList').innerHTML = '<p class="muted">No se pudieron cargar los pedidos. Toca Actualizar.</p>');
  adminData = { orders: o.data, profiles: p.data, stock: Object.fromEntries(st.data.map(x => [x.clave, Number(x.existencia)])),
    coupons: Object.fromEntries(cu.data.map(c => [c.codigo, c])), audit: au.data };
  renderAdmin();
  renderTests();
}
function renderAdmin() {
  const { orders, profiles, stock, coupons } = adminData;
  const real = orders.filter(x => !x.es_prueba);                       // los de prueba van aparte y no cuentan
  const byUser = {};
  real.forEach(x => x.user_id && (byUser[x.user_id] ||= []).push(x));
  const counts = { pendiente: 0, revision: 0, confirmado: 0, entregado: 0, cancelado: 0, prueba: orders.length - real.length };
  real.forEach(x => counts[x.status]++);
  document.querySelectorAll('[data-count]').forEach(e => (e.textContent = counts[e.dataset.count] ? `(${counts[e.dataset.count]})` : ''));
  const todo = counts.pendiente + counts.revision;
  document.querySelectorAll('[data-admin-badge]').forEach(b => { b.hidden = !todo; b.textContent = todo; });
  document.querySelectorAll('[data-status]').forEach(b => b.classList.toggle('active', b.dataset.status === adminStatus));

  // Lo que piden todos los pedidos por surtir: avisa cuando dos pedidos compiten por el mismo corte.
  const isOpen = x => x.status === 'pendiente' || x.status === 'revision';
  const demand = {};
  real.filter(isOpen).forEach(x => (Array.isArray(x.items) ? x.items : []).forEach(it => (demand[it.id] = (demand[it.id] || 0) + Number(it.qty))));

  // Antes de confirmar, el inventario real tiene que estar cargado.
  const zero = PRODUCTS.filter(p => p.active !== false && (stock[p.id] ?? 0) <= 0);
  $('#ordersStockNote').hidden = !zero.length;
  $('#ordersStockNote').innerHTML = `<b>⚠ ${zero.length} ${zero.length === 1 ? 'producto activo tiene' : 'productos activos tienen'} existencia 0 en el sistema.</b>
    Corrige el inventario real en <button type="button" class="link-btn" data-section="inventario">Inventario</button> (Entradas o Ajustes) antes de confirmar pedidos.`;

  const list = real.filter(x => x.status === adminStatus);
  if (!list.length) return ($('#adminList').innerHTML = `<p class="empty muted">No hay pedidos ${EMPTY_LABEL[adminStatus]}.</p>`);
  const fmtDate = d => new Date(d).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
  $('#adminList').innerHTML = list.map(x => {
    const guest = !x.user_id, open = isOpen(x);
    const who = guest ? { name: x.guest_name, phone: x.guest_phone } : profiles.find(p => p.id === x.user_id) || {};
    const mine = guest ? [x] : byUser[x.user_id] || [];
    const card = stampsFromOrders(mine.filter(y => y.id !== x.id));
    const first = !guest && !x.es_prueba && mine.every(y => y.id === x.id || y.created_at > x.created_at);
    const sub = Number(x.subtotal ?? x.total);
    const realSub = recomputeTotal(x.items);
    const totalOk = realSub !== null && Math.abs(realSub - sub) < 0.01;
    const short = open && !x.es_prueba ? shortages(x.items, stock) : [];
    const phone = String(who.phone || '').replace(/\D/g, '');
    const cup = x.coupon && coupons[x.coupon];
    const stampInfo = x.es_prueba ? 'Prueba · no suma sellos' : guest ? 'Invitado · no suma sellos'
      : sub < MIN_ORDER_FOR_STAMP ? `No suma sello (menos de ${money(MIN_ORDER_FOR_STAMP)})`
      : x.status === 'cancelado' ? 'Cancelado · sin sello' : open ? 'Suma 1 sello al confirmar' : 'Sumó 1 sello';
    const tags = [
      `<span class="tag ${guest ? '' : 'ok'}">${guest ? '👤 Invitado (sin cuenta)' : '🪪 Con cuenta'}</span>`,
      `<span class="tag">⭐ ${stampInfo}</span>`,
      x.redeem && (card.stamps >= STAMPS_FOR_REWARD
        ? `<span class="tag ok">🎁 Canjea regalo · tiene ${card.stamps}/${STAMPS_FOR_REWARD}</span>`
        : `<span class="tag warn">⚠ Pide regalo pero solo tiene ${card.stamps}/${STAMPS_FOR_REWARD} sellos</span>`),
      x.coupon && (cup
        ? `<span class="tag ok">🎟️ Cupón ${escapeHtml(x.coupon)} · -${money(Number(x.descuento))} · vence ${fmtDay(cup.vence)}</span>`
        : `<span class="tag warn">⚠ Cupón ${escapeHtml(x.coupon)} sin registro (de antes del sistema de cupones): verifica el descuento</span>`),
      first && '<span class="tag">⭐ Primera compra: sorpresa</span>',
      !totalOk && `<span class="tag warn">⚠ El subtotal no coincide con el catálogo${realSub !== null ? ` (${money(realSub)})` : ''}</span>`,
      open && !x.es_prueba && '<span class="tag">📦 Descuenta inventario al confirmar</span>',
    ].filter(Boolean).join('');
    const items = (Array.isArray(x.items) ? x.items : []).map(it => {
      const unit = it.unit === 'pz' ? 'pz' : 'kg', have = stock[it.id] ?? 0, need = Number(it.qty);
      const info = !open || x.es_prueba ? ''
        : have + 1e-9 < need ? ` <span class="tag danger">hay ${fmtNum(have)} ${unit}</span>`
        : (demand[it.id] || 0) > have + 1e-9 ? ` <span class="tag warn">hay ${fmtNum(have)} ${unit} · otros pedidos también lo piden (${fmtNum(demand[it.id])} ${unit} en total)</span>`
        : ` <span class="tag ok">hay ${fmtNum(have)} ${unit}</span>`;
      return `<li><span>${escapeHtml(it.name)} — ${escapeHtml(qtyLabel(need, unit))}${info}</span><span>${money(Number(it.total) || 0)}</span></li>`;
    }).join('');
    const warns = [
      short.length && `<div class="order-warn danger"><b>⛔ No se puede surtir.</b> ${short.map(z => escapeHtml(shortageText(z))).join('<br>')}.<br>Registra una Entrada en Inventario o ponlo en revisión.</div>`,
    ].filter(Boolean).join('');
    const act = (to, label, cls = 'ghost', off = false) => `<button class="btn ${cls}" data-set="${to}" data-id="${x.id}" ${off ? 'disabled title="Inventario insuficiente"' : ''}>${label}</button>`;
    const actions = x.es_prueba ? '' : {
      pendiente: act('confirmado', 'Confirmar', 'gold', short.length > 0) + act('revision', 'En revisión') + act('cancelado', 'Cancelar'),
      revision: act('confirmado', 'Confirmar', 'gold', short.length > 0) + act('pendiente', 'Regresar a pendiente') + act('cancelado', 'Cancelar'),
      confirmado: act('entregado', '✓ Marcar entregado', 'gold') + act('pendiente', 'Regresar a pendiente') + act('cancelado', 'Cancelar'),
      entregado: act('confirmado', 'Regresar a confirmado'),
      cancelado: act('pendiente', 'Regresar a pendiente'),
    }[x.status];
    const when = x.status !== 'pendiente' && x.status_at ? `<p class="muted small">${ORDER_STATE_LABEL[x.status]} el ${fmtDate(x.status_at)}</p>` : '';
    const disc = Number(x.descuento) > 0 ? `<span class="muted small">Subtotal ${money(sub)} · Descuento -${money(Number(x.descuento))}</span>` : '';
    return `<article class="order-card ${short.length ? 'cant' : ''} ${x.es_prueba ? 'is-test' : ''}">
      <header><b class="order-id">#${x.id}${x.codigo ? ` · ${escapeHtml(x.codigo)}` : ''}</b><span class="state-pill state-${x.status}">${x.es_prueba ? '🧪 Prueba · ' : ''}${ORDER_STATE_LABEL[x.status]}</span><span class="muted small">${fmtDate(x.created_at)}</span></header>
      ${warns}
      <p class="who"><b>${escapeHtml(who.name || 'Sin nombre')}</b>${phone ? ` · <a href="https://wa.me/52${phone}" target="_blank" rel="noopener">WhatsApp ${escapeHtml(phone)}</a>` : ''}${guest ? '' : ` · ⭐ ${card.stamps}/${STAMPS_FOR_REWARD}`}</p>
      ${x.direccion ? `<p class="small">📍 ${escapeHtml(x.direccion)}</p>` : ''}${x.nota ? `<p class="small">📝 ${escapeHtml(x.nota)}</p>` : ''}
      <ul class="order-items">${items}</ul>
      <div class="tags">${tags}</div>${when}
      <footer><div class="order-total">${disc}<strong>${money(Number(x.total))}</strong></div><div class="order-actions">${actions}</div></footer>
    </article>`;
  }).join('');
}
document.addEventListener('click', async e => {
  const tab = e.target.closest('[data-status]');
  if (tab) { adminStatus = tab.dataset.status; return renderAdmin(); }

  // Prueba / real (seccion Pruebas): no cambia el estado del pedido. Si el pedido tiene carne apartada,
  // marcarlo como prueba REGRESA inventario y desmarcarlo lo vuelve a DESCONTAR: se pide una confirmacion adicional.
  const fl = e.target.closest('[data-flag]');
  if (fl) return flagOrder(fl.dataset.id, fl.dataset.flag, fl);
  if (e.target.closest('#markOrderBtn')) {
    const id = $('#markOrder').value;
    return id ? flagOrder(id, 'prueba', $('#markOrderBtn')) : toast('Elige un pedido.');
  }

  const b = e.target.closest('[data-set]');
  if (!b) return;
  const order = adminData.orders.find(o => String(o.id) === b.dataset.id), to = b.dataset.set, n = `Pedido #${b.dataset.id}`;
  if (to === 'confirmado' && order && (order.status === 'pendiente' || order.status === 'revision')) {
    const short = shortages(order.items, adminData.stock);         // validacion antes de confirmar (la base de datos la repite)
    if (short.length) return toast(shortageText(short[0]), 7000);
  }
  b.disabled = true;
  const { data, error } = await sb.from('orders').update({ status: to }).eq('id', b.dataset.id).select('id');
  if (error || !data?.length) {
    b.disabled = false;
    return toast(error && /Inventario insuficiente/.test(error.message) ? error.message : 'No se pudo actualizar el pedido.', 7000);
  }
  const from = order?.status;
  const held = st => st === 'confirmado' || st === 'entregado';      // con carne apartada del inventario
  toast(to === 'confirmado' && !held(from) ? `${n} confirmado ⭐ · inventario descontado`
    : to === 'entregado' ? `${n} entregado ✓`
    : to === 'confirmado' ? `${n} regresó a confirmado`
    : to === 'revision' ? `${n} en revisión`
    : `${n} ${to === 'cancelado' ? 'cancelado' : 'regresó a pendiente'}${held(from) ? ' · inventario devuelto' : ''}`, 3500);
  loadAdmin();
});
$('#adminRefresh').addEventListener('click', loadAdmin);

async function flagOrder(id, kind, btn) {
  const x = adminData.orders.find(o => String(o.id) === String(id));
  if (!x) return;
  const state = ORDER_STATE_LABEL[x.status].toLowerCase();
  const held = x.status === 'confirmado' || x.status === 'entregado';
  const qty = (Array.isArray(x.items) ? x.items : []).map(it => `• ${fmtNum(it.qty)} ${it.unit === 'pz' ? 'pz' : 'kg'} de ${it.name}`).join('\n');
  let patch;
  if (kind === 'real') {
    if (!confirm(`¿Ya comprobaste por WhatsApp que el pedido #${id} es real?\n\nSolo se quita el aviso. El pedido sigue ${state}: no se confirma ni se cancela.`)) return;
    patch = { posible_prueba: false };
  } else if (kind === 'prueba') {
    if (!confirm(`¿Marcar el pedido #${id} como PRUEBA?\n\nDeja de contar en ventas y sellos. No se borra nada y se puede deshacer.`)) return;
    if (held && !confirm(`CONFIRMACIÓN ADICIONAL\n\nEl pedido #${id} está ${state}, así que se van a REGRESAR al inventario:\n${qty}\n\nEsto cambia la existencia real y queda registrado con tu usuario. ¿Continuar?`)) return;
    patch = { es_prueba: true, posible_prueba: false };
  } else {
    if (!confirm(`¿Regresar el pedido #${id} a pedidos reales (${state})?`)) return;
    if (held && !confirm(`CONFIRMACIÓN ADICIONAL\n\nSe van a DESCONTAR del inventario:\n${qty}\n\nQueda registrado con tu usuario. ¿Continuar?`)) return;
    patch = { es_prueba: false };
  }
  if (btn) btn.disabled = true;
  const { data, error } = await sb.from('orders').update(patch).eq('id', id).select('id');
  if (btn) btn.disabled = false;
  if (error || !data?.length) return toast(/existencia/.test(error?.message || '') ? 'No se puede: el inventario quedaría negativo.' : 'No se pudo actualizar el pedido.', 5000);
  toast(kind === 'real' ? `Pedido #${id} verificado como real` : kind === 'prueba' ? `Pedido #${id} marcado como prueba${held ? ' · inventario restaurado' : ''}` : `Pedido #${id} regresó a pedidos reales${held ? ' · inventario descontado' : ''}`, 4000);
  loadAdmin();
}

// ---------- Panel: seccion Pruebas ----------
const AUDIT_LABEL = { marcar_prueba: 'Marcó como prueba', desmarcar_prueba: 'Regresó a pedidos reales', verificado_real: 'Verificó como real' };
function renderTests() {
  const { orders, profiles, audit = [] } = adminData;
  const fmtDate = d => new Date(d).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
  const who = x => (x.user_id ? (profiles.find(p => p.id === x.user_id) || {}).name || 'Cliente' : `${x.guest_name || 'Invitado'} (invitado)`);
  const line = x => (Array.isArray(x.items) ? x.items : []).map(it => `${escapeHtml(it.name)} ${qtyLabel(Number(it.qty), it.unit === 'pz' ? 'pz' : 'kg')}`).join(' · ');
  const card = (x, buttons) => `<article class="test-card">
      <header><b>#${x.id}${x.codigo ? ` · ${escapeHtml(x.codigo)}` : ''}</b><span class="state-pill state-${x.status}">${ORDER_STATE_LABEL[x.status]}</span></header>
      <p class="small"><b>${escapeHtml(who(x))}</b> · ${fmtDate(x.created_at)} · ${money(Number(x.total))}</p>
      <p class="muted small">${line(x)}</p>
      <div class="warn-actions">${buttons}</div>
    </article>`;
  const verify = orders.filter(x => x.posible_prueba && !x.es_prueba);
  $('#verifyList').innerHTML = verify.length ? verify.map(x => card(x,
    `<button type="button" data-flag="real" data-id="${x.id}">Es real (ya lo comprobé)</button><button type="button" data-flag="prueba" data-id="${x.id}">Es prueba</button>`)).join('')
    : '<p class="muted small">No hay pedidos por verificar.</p>';
  const tests = orders.filter(x => x.es_prueba);
  $('#testList').innerHTML = tests.length ? tests.map(x => card(x, `<button type="button" data-flag="noprueba" data-id="${x.id}">No es prueba</button>`)).join('')
    : '<p class="muted small">No hay pedidos marcados como prueba.</p>';
  const sel = $('#markOrder'), keep = sel.value;
  sel.innerHTML = '<option value="">Elige un pedido…</option>' + orders.filter(x => !x.es_prueba).map(x =>
    `<option value="${x.id}">#${x.id} · ${escapeHtml(who(x))} · ${ORDER_STATE_LABEL[x.status]} · ${money(Number(x.total))}</option>`).join('');
  sel.value = keep;
  const qtyList = l => (l || []).map(z => `${fmtNum(z.cantidad)} ${z.unidad} de ${escapeHtml(z.producto)}`).join(', ');
  $('#auditTable').innerHTML = audit.length
    ? `<thead><tr><th>Fecha</th><th>Quién</th><th>Acción</th><th class="num">Pedido</th><th>Inventario</th></tr></thead><tbody>` + audit.map(a => {
        const d = a.detalle || {};
        const invTxt = d.inventario_restaurado ? (d.inventario_restaurado.length ? `Regresó ${qtyList(d.inventario_restaurado)}` : 'Sin cambios')
          : d.inventario_descontado ? (d.inventario_descontado.length ? `Descontó ${qtyList(d.inventario_descontado)}` : 'Sin cambios') : '—';
        return `<tr><td class="small">${fmtDate(a.fecha)}</td><td>${escapeHtml((profiles.find(p => p.id === a.usuario) || {}).name || 'Admin')}</td>
          <td>${AUDIT_LABEL[a.accion] || a.accion}</td><td class="num">#${a.idpedido}</td><td class="small">${invTxt}</td></tr>`;
      }).join('') + '</tbody>'
    : '<tbody><tr><td class="muted">Aún no hay acciones registradas.</td></tr></tbody>';
}

// ---------- Panel: secciones ----------
let adminSection = 'pedidos';
const refreshAdmin = () => (adminSection === 'pedidos' || adminSection === 'pruebas' ? loadAdmin() : loadInventory());
function showSection(name) {
  adminSection = name;
  document.querySelectorAll('[data-section]').forEach(b => b.classList.toggle('active', b.dataset.section === name));
  document.querySelectorAll('[data-panel]').forEach(p => (p.hidden = p.dataset.panel !== name));
  refreshAdmin();
}

// ---------- Panel: productos e inventario ----------
let inv = { products: [], stock: {}, moves: [] };
const fmtQty = (n, unit) => Number(n).toLocaleString('es-MX', unit === 'pz' ? { maximumFractionDigits: 3 } : { minimumFractionDigits: 3, maximumFractionDigits: 3 });

async function loadInventory() {
  if (!isAdmin) return;
  const pid = $('#histProduct').value;
  let mq = sb.from('movimientos').select('idmovimiento, idproducto, tipodemovimiento, cantidad, nota, fecha, motivo, idpedido, marca, marca_nota').order('idmovimiento', { ascending: false });
  // ponytail: sin filtro muestra los ultimos 200; por producto, su historial completo (hasta 2000).
  mq = pid ? mq.eq('idproducto', pid).limit(2000) : mq.limit(200);
  const [p, st, m] = await Promise.all([
    sb.from('productos').select('idproducto, clave, nombre, categoria, precio, unidad, activo, existencia, minimo').order('idproducto'),
    sb.from('existencias').select('idproducto, existencia'),
    mq,
  ]);
  if (p.error || st.error || m.error) return toast('No se pudo cargar el inventario.');
  inv = { products: p.data, stock: Object.fromEntries(st.data.map(x => [x.idproducto, Number(x.existencia)])), moves: m.data };
  PRODUCTS.splice(0, PRODUCTS.length, ...p.data.map(productFromRow));
  renderInventory();
}

function renderInventory() {
  const { products, stock, moves } = inv;
  const byId = Object.fromEntries(products.map(p => [p.idproducto, p]));
  const stateTag = p => `<span class="tag ${p.activo ? 'ok' : 'warn'}">${p.activo ? 'Activo' : 'Suspendido'}</span>`;
  const level = p => { const n = stock[p.idproducto] || 0, min = Number(p.minimo) || 0; return n <= 0 ? 'out' : n < min ? 'low' : 'ok'; };
  const levelTag = p => ({ out: '<span class="tag danger">Agotado</span>', low: '<span class="tag warn">Bajo mínimo</span>', ok: '<span class="tag ok">OK</span>' })[level(p)];
  const stockCell = p => { const n = stock[p.idproducto] || 0; return `<span class="${n <= 0 ? 'qty-out' : ''}">${fmtQty(n, p.unidad)} ${p.unidad}</span>`; };
  const minCell = p => (Number(p.minimo) > 0 ? `${fmtNum(p.minimo)} ${p.unidad}` : '<span class="muted">—</span>');

  // Alerta: activos sin existencia o por debajo del minimo
  const out = products.filter(p => p.activo && level(p) === 'out'), low = products.filter(p => p.activo && level(p) === 'low');
  const names = l => l.slice(0, 5).map(p => escapeHtml(p.nombre)).join(', ') + (l.length > 5 ? ` y ${l.length - 5} más` : '');
  document.querySelectorAll('[data-stock-alert]').forEach(el => {
    el.hidden = !out.length && !low.length;
    el.innerHTML = [out.length && `<b>⚠ ${out.length} sin existencia:</b> ${names(out)}.`, low.length && `<b>⚠ ${low.length} por debajo del mínimo:</b> ${names(low)}.`].filter(Boolean).join('<br>');
  });

  $('#catList').innerHTML = [...new Set(products.map(p => p.categoria))].map(c => `<option value="${escapeHtml(c)}">`).join('');
  $('#productTable').innerHTML = `<thead><tr><th class="num">ID</th><th>Producto</th><th>Categoría</th><th class="num">Precio</th><th class="num">Existencia</th><th class="num">Mínimo</th><th>Alerta</th><th>Estado</th><th></th></tr></thead><tbody>` +
    products.map(p => `<tr class="${p.activo ? '' : 'off'}">
      <td class="num">${p.idproducto}</td><td><b>${escapeHtml(p.nombre)}</b></td><td>${escapeHtml(p.categoria)}</td>
      <td class="num">${money(Number(p.precio))}/${p.unidad}</td><td class="num">${stockCell(p)}</td><td class="num">${minCell(p)}</td><td>${levelTag(p)}</td><td>${stateTag(p)}</td>
      <td class="row-actions"><button type="button" data-edit="${p.idproducto}">Editar</button><button type="button" data-toggle="${p.idproducto}">${p.activo ? 'Suspender' : 'Activar'}</button></td></tr>`).join('') + '</tbody>';

  const sel = $('#moveForm').idproducto, keep = sel.value;
  sel.innerHTML = '<option value="">Elige un producto…</option>' + products.map(p =>
    `<option value="${p.idproducto}">${p.idproducto} · ${escapeHtml(p.nombre)} (${p.unidad})${p.activo ? '' : ' — suspendido'}</option>`).join('');
  sel.value = keep;
  syncMedida();

  $('#stockTable').innerHTML = `<thead><tr><th class="num">idproducto</th><th>Producto</th><th class="num">Existencia</th><th>Unidad</th><th class="num">Mínimo</th><th>Alerta</th><th>Estado</th></tr></thead><tbody>` +
    products.map(p => `<tr class="${p.activo ? '' : 'off'}"><td class="num">${p.idproducto}</td><td>${escapeHtml(p.nombre)}</td><td class="num">${stockCell(p)}</td><td>${p.unidad === 'pz' ? 'Piezas' : 'Kilos'}</td><td class="num">${minCell(p)}</td><td>${levelTag(p)}</td><td>${stateTag(p)}</td></tr>`).join('') + '</tbody>';

  const hs = $('#histProduct'), hk = hs.value;
  hs.innerHTML = '<option value="">Todos los productos (últimos 200)</option>' + products.map(p => `<option value="${p.idproducto}">${p.idproducto} · ${escapeHtml(p.nombre)} (historial completo)</option>`).join('');
  hs.value = hk;

  const MOTIVO = { normal: '', pedido: 'Pedido', devolucion: 'Devolución', ajuste: 'Ajuste' };
  const MARCA = { normal: 'Normal', prueba: 'Prueba', reversado: 'Reversado', revision: 'Revisión' };
  $('#moveTable').innerHTML = moves.length
    ? `<thead><tr><th class="num">idproducto</th><th>Producto</th><th>tipodemovimiento</th><th class="num">cantidad</th><th>Motivo</th><th>Fecha</th><th>Nota</th><th>Cuenta en inventario</th></tr></thead><tbody>` +
      moves.map(m => { const p = byId[m.idproducto] || {}; return `<tr class="${m.marca === 'normal' ? '' : 'marked'}"><td class="num">${m.idproducto}</td><td>${escapeHtml(p.nombre || '')}</td>
        <td><span class="${m.tipodemovimiento === 'Entrada' ? 't-in' : 't-out'}">${m.tipodemovimiento}</span></td><td class="num">${fmtQty(m.cantidad, p.unidad)}</td>
        <td class="small">${MOTIVO[m.motivo] || ''}${m.idpedido ? ` #${m.idpedido}` : ''}</td>
        <td class="small">${new Date(m.fecha).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}</td>
        <td class="small muted">${escapeHtml(m.nota || '')}${m.marca_nota ? `<br><i>${escapeHtml(m.marca_nota)}</i>` : ''}</td>
        <td><select class="mark-select" data-mark="${m.idmovimiento}" aria-label="Marca del movimiento ${m.idmovimiento}">${Object.entries(MARCA).map(([k, v]) =>
          `<option value="${k}" ${k === m.marca ? 'selected' : ''}>${k === 'normal' || k === 'revision' ? '✓ ' : '✗ '}${v}</option>`).join('')}</select></td></tr>`; }).join('') + '</tbody>'
    : '<tbody><tr><td class="muted">Aún no hay movimientos. Registra la existencia inicial de cada producto como una Entrada.</td></tr></tbody>';
}

const productForm = $('#productForm');
function resetProductForm() {
  productForm.reset(); productForm.idproducto.value = '';
  $('#productFormTitle').textContent = 'Nuevo producto';
  $('#productSave').textContent = 'Agregar producto';
  $('#productCancel').hidden = true; $('#productMsg').textContent = '';
}
$('#productCancel').addEventListener('click', resetProductForm);
productForm.addEventListener('submit', async e => {
  e.preventDefault();
  const f = productForm, msg = $('#productMsg');
  const id = f.idproducto.value, nombre = f.nombre.value.trim(), categoria = f.categoria.value.trim(), precio = Number(f.precio.value), unidad = f.unidad.value;
  const minimo = f.minimo.value === '' ? 0 : Number(f.minimo.value);
  msg.className = 'auth-msg';
  if (nombre.length < 2) return (msg.textContent = 'Escribe el nombre del producto.');
  if (categoria.length < 2) return (msg.textContent = 'Escribe la categoría.');
  if (f.precio.value === '' || !(precio >= 0)) return (msg.textContent = 'Escribe un precio válido.');
  if (!(minimo >= 0)) return (msg.textContent = 'La existencia mínima no puede ser negativa.');
  const row = { nombre, categoria, precio, unidad, minimo };
  $('#productSave').disabled = true;
  const { error } = id
    ? await sb.from('productos').update(row).eq('idproducto', id)
    : await sb.from('productos').insert({ ...row, clave: slugify(nombre, inv.products.map(p => p.clave)) });
  $('#productSave').disabled = false;
  if (error) return (msg.textContent = 'No se pudo guardar el producto. Intenta de nuevo.');
  toast(id ? `Producto #${id} actualizado` : `"${nombre}" agregado al catálogo`);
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
const MOVE_KIND = { entrada: ['Entrada', 'normal', 'Entrada'], salida: ['Salida', 'normal', 'Salida'], devolucion: ['Entrada', 'devolucion', 'Devolución'],
  'ajuste+': ['Entrada', 'ajuste', 'Ajuste (+)'], 'ajuste-': ['Salida', 'ajuste', 'Ajuste (−)'] };
moveForm.tipodemovimiento.addEventListener('change', () => {
  const ajuste = MOVE_KIND[moveForm.tipodemovimiento.value][1] === 'ajuste';
  $('#moveNoteLabel').textContent = ajuste ? 'Nota (obligatoria: ¿por qué se ajusta?)' : 'Nota (opcional)';
  moveForm.nota.placeholder = ajuste ? 'Ej. conteo físico, merma, error de captura' : 'Ej. existencia inicial, venta en tienda, merma';
});
$('#histProduct').addEventListener('change', loadInventory);
// Marcar un movimiento (prueba / reversado / revision) en lugar de borrarlo: queda en el historial con quien y cuando.
document.addEventListener('change', async e => {
  const sel = e.target.closest('[data-mark]');
  if (!sel) return;
  const m = inv.moves.find(x => String(x.idmovimiento) === sel.dataset.mark);
  const why = sel.value === 'normal' ? 'Vuelve a contar en inventario' : prompt('Nota para esta marca (obligatoria): ¿por qué?', '');
  if (!why || why.trim().length < 3) { sel.value = m.marca; return toast('Escribe una nota de al menos 3 letras.'); }
  const { error } = await sb.from('movimientos').update({ marca: sel.value, marca_nota: why.trim().slice(0, 200) }).eq('idmovimiento', m.idmovimiento);
  if (error) { sel.value = m.marca; return toast(/existencia/.test(error.message) ? 'No se puede: la existencia quedaría negativa.' : 'No se pudo marcar el movimiento.', 5000); }
  toast(`Movimiento ${m.idmovimiento} marcado como ${sel.options[sel.selectedIndex].text.slice(2)}`);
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
  if (motivo === 'ajuste' && nota.length < 3) return (msg.textContent = 'Los ajustes necesitan una nota: ¿por qué se ajusta?');
  $('#moveSave').disabled = true;
  const { error } = await sb.from('movimientos').insert({ idproducto: p.idproducto, tipodemovimiento: tipo, cantidad, nota: nota || null, motivo });
  $('#moveSave').disabled = false;
  if (error) return (msg.textContent = /Inventario insuficiente/.test(error.message) ? error.message : 'No se pudo registrar el movimiento. Intenta de nuevo.');
  toast(`${label} de ${asTyped}${medida === 'g' ? ` (${fmtQty(cantidad, 'kg')} kg)` : ''} de ${p.nombre} registrada`, 3500);
  f.cantidad.value = ''; f.nota.value = '';
  loadInventory();
});

document.addEventListener('click', async e => {
  const sec = e.target.closest('[data-section]');
  if (sec) return showSection(sec.dataset.section);
  const ed = e.target.closest('[data-edit]');
  if (ed) {
    const p = inv.products.find(x => String(x.idproducto) === ed.dataset.edit);
    const f = productForm;
    f.idproducto.value = p.idproducto; f.nombre.value = p.nombre; f.categoria.value = p.categoria; f.precio.value = Number(p.precio); f.unidad.value = p.unidad; f.minimo.value = Number(p.minimo) || '';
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
  const active = orderList.filter(o => o.status === 'pendiente' || o.status === 'confirmado').length;
  $('#menuBadge').hidden = !user || !active; $('#menuBadge').textContent = active;
  $('#drawerLogout').hidden = !user;
  $('#drawerAccount').innerHTML = user
    ? `Hola, <b>${escapeHtml((profile?.name || user.email || '').split(' ')[0])}</b> 👋<br><span class="muted">Tarjeta Marqués: ⭐ ${Math.min(stamps, STAMPS_FOR_REWARD)} de ${STAMPS_FOR_REWARD} sellos${pending ? ` · ⏳ ${pending} por confirmar` : ''}</span>`
    : `<b>Entra o crea tu cuenta</b> para juntar sellos y ver aquí el seguimiento de tus pedidos.
       <span class="guest-actions"><button type="button" data-auth="signup">Crear cuenta</button><button type="button" data-auth="login">Entrar</button></span>`;
  document.querySelectorAll('[data-orders-badge]').forEach(e => { e.hidden = !user || !active; e.textContent = active; });
  const list = $('#myOrdersList');
  if (!user) return (list.innerHTML = `<div class="empty-box"><p>Con tu cuenta verás aquí <b>cuándo confirmamos y entregamos</b> cada pedido, y juntarás sellos para tu regalo.</p>
    <span class="guest-actions"><button type="button" data-auth="signup">Crear cuenta</button><button type="button" data-auth="login">Entrar</button></span></div>`);
  if (!orderList.length) return (list.innerHTML = '<div class="empty-box"><p>Aún no tienes pedidos.</p><button class="btn gold" data-go="cortes">Ver cortes</button></div>');
  const steps = ['pendiente', 'confirmado', 'entregado'];
  const open = list.querySelector('details[open]')?.dataset.id;          // mantener abierto el que estaba viendo
  list.innerHTML = [...orderList].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 20).map(o => {
    const at = steps.indexOf(o.status === 'revision' ? 'pendiente' : o.status);
    const items = Array.isArray(o.items) ? o.items : [];
    const unit = it => (it.unit === 'pz' ? 'pz' : 'kg');
    const summary = items.map(it => `${escapeHtml(it.name)} ${qtyLabel(Number(it.qty), unit(it))}`).join(' · ');
    const track = o.status === 'cancelado'
      ? `<p class="steps-cancel">Pedido cancelado · ${fmtWhen(o.status_at)}</p>`
      : `<ol class="steps">${steps.map((s, i) => `<li class="${i <= at ? 'done' : ''}${i === at ? ' now' : ''}"><span aria-hidden="true"></span>${STATUS_LABEL[s]}</li>`).join('')}</ol>`;
    const note = {
      pendiente: 'Recibimos tu pedido. Te confirmamos por WhatsApp en breve.',
      revision: 'Estamos revisando tu pedido; te escribimos por WhatsApp.',
      confirmado: `Estamos preparando tus cortes. <span class="muted">Confirmado el ${fmtWhen(o.status_at)}</span>`,
      entregado: `¡Buen provecho! 🥩 <span class="muted">Entregado el ${fmtWhen(o.status_at)}</span>`,
    }[o.status];
    // Detalle: cortes con cantidad y precio, cupon, regalo, fechas y ayuda por WhatsApp
    const rows = items.map(it => {
      const q = Number(it.qty), t = Number(it.total) || 0;
      return `<tr><td>${escapeHtml(it.name)}<span class="muted small"> · ${money(Math.round((t / q) * 100) / 100 || 0)}/${unit(it)}</span></td><td class="num">${escapeHtml(qtyLabel(q, unit(it)))}</td><td class="num">${money(t)}</td></tr>`;
    }).join('');
    const timeline = [
      `<li><b>Recibido</b><span>${fmtWhen(o.created_at)}</span></li>`,
      o.status !== 'pendiente' && `<li><b>${STATUS_LABEL[o.status]}</b><span>${fmtWhen(o.status_at)}</span></li>`,
    ].filter(Boolean).join('');
    const help = whatsappURL(`Hola, tengo una duda sobre mi pedido #${o.id} de El Marqués.`);
    return `<details class="my-order status-${o.status}" data-id="${o.id}" ${String(o.id) === open ? 'open' : ''}>
      <summary>
        <header><b>Pedido #${o.id}</b><span>${money(Number(o.total))}</span></header>
        <p class="muted small">${fmtWhen(o.created_at)} · ${summary}</p>
        ${track}${note ? `<p class="my-order-note">${note}</p>` : ''}
        <span class="more-toggle" aria-hidden="true"></span>
      </summary>
      <div class="my-order-more">
        <table class="order-detail"><thead><tr><th>Corte</th><th class="num">Cantidad</th><th class="num">Importe</th></tr></thead>
          <tbody>${rows}</tbody>
          <tfoot>${Number(o.descuento) > 0 ? `<tr class="sub"><td colspan="2">Subtotal</td><td class="num">${money(Number(o.subtotal))}</td></tr>
            <tr class="sub"><td colspan="2">Descuento cupón</td><td class="num">-${money(Number(o.descuento))}</td></tr>` : ''}
            <tr><td colspan="2">Total estimado</td><td class="num">${money(Number(o.total))}</td></tr></tfoot></table>
        ${o.direccion ? `<p class="small">📍 ${escapeHtml(o.direccion)}</p>` : ''}${o.nota ? `<p class="small">📝 ${escapeHtml(o.nota)}</p>` : ''}
        ${o.es_prueba ? '<p class="detail-tag">🧪 Este pedido se marcó como prueba: no cuenta para sellos.</p>' : ''}
        <p class="muted small">El peso final puede variar un poco al cortar; te confirmamos el total por WhatsApp.</p>
        ${o.coupon ? `<p class="detail-tag">🎟️ Cupón <b>${escapeHtml(o.coupon)}</b>: ${COUPON_PCT}% descontado del total.</p>` : ''}
        ${o.redeem ? `<p class="detail-tag">🎁 Canjeaste tu regalo: <b>${escapeHtml(REWARD)}</b></p>` : ''}
        ${!o.es_prueba && Number(o.subtotal ?? o.total) >= MIN_ORDER_FOR_STAMP && o.status !== 'cancelado' ? `<p class="detail-tag">⭐ ${o.status === 'pendiente' || o.status === 'revision' ? 'Sumará 1 sello al confirmarse' : 'Sumó 1 sello a tu tarjeta'}</p>` : ''}
        <ul class="timeline">${timeline}</ul>
        <a class="btn ghost help-btn" href="${help}" target="_blank" rel="noopener">¿Dudas con este pedido? Escríbenos</a>
      </div>
    </details>`;
  }).join('');
}
// Avisa cuando un pedido cambio de estado desde la ultima vez que el cliente abrio la app.
function notifyStatusChanges() {
  const seen = store.get('seenStatus', {}), msgs = [];
  for (const o of orderList) {
    if (seen[o.id] && seen[o.id] !== o.status && o.status !== 'pendiente')
      msgs.push({ revision: `🔎 Estamos revisando tu pedido #${o.id}`, confirmado: `✅ Tu pedido #${o.id} fue confirmado`, entregado: `🎉 Tu pedido #${o.id} fue entregado. ¡Buen provecho!`, cancelado: `Tu pedido #${o.id} fue cancelado` }[o.status]);
    seen[o.id] = o.status;
  }
  store.set('seenStatus', seen);
  if (msgs.length) toast(msgs.join(' · ') + ' · Míralo en Mis pedidos', 6000);
}

// ---------- Menú hamburguesa ----------
const menuDlg = $('#menuDialog');
function openMenu() { renderMyOrders(); if (!menuDlg.open) menuDlg.showModal(); }
$('#menuBtn').addEventListener('click', openMenu);
$('#menuClose').addEventListener('click', () => menuDlg.close());
// Se cierra al tocar fuera o al elegir una opción (la navegación la hace el manejador general de data-go / data-auth).
menuDlg.addEventListener('click', e => { if (e.target === menuDlg || e.target.closest('[data-go], [data-auth], [data-logout]')) menuDlg.close(); });

function render() { renderPromos(); renderMyOrders(); renderCatalog(); renderCart(); renderLoyalty(); }
render(); resetGame();
show(location.hash.slice(1) || 'inicio');
