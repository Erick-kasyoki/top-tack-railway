// "Shop on social": shows our posts (synced from Facebook / Instagram) and the catalogue, and takes orders without sign-in.
// Orders go to the same orders list as the website; ?src=instagram|facebook|whatsapp|jiji|jumia|email says where the shopper came from.
const $ = s => document.querySelector(s);
const e = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const SRC = ['instagram', 'facebook', 'whatsapp', 'jiji', 'jumia', 'email'];
const params = new URLSearchParams(location.search), src = SRC.includes(params.get('src')) ? params.get('src') : 'website';
let SITE = { name: 'Store', currency: 'KSh' }, INFO = { links: {}, posts: [] }, PR = [], cur = null;
const m = n => String(SITE.currency || 'KSh').trim() + ' ' + Number(n).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
async function api(a, body) {
  const r = await fetch('api.php?action=' + a, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({ error: 'Unexpected response from the server.' }));
  if (!r.ok) throw new Error(j.error || 'Request failed.'); return j;
}
const waLink = (p, q = 1) => INFO.wa_number ? `https://wa.me/${INFO.wa_number}?text=${encodeURIComponent(`Hi, I want to order ${q} x ${p.name || p.product_name}`)}` : '';
const LABEL = { whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook', messenger: 'Messenger', jiji: 'Jiji', jumia: 'Jumia', email: 'Email us' };
function channels() {
  const L = INFO.links, order = ['whatsapp', 'instagram', 'facebook', 'jiji', 'jumia', 'email'], rows = order.filter(k => L[k]);
  $('#chs').hidden = !rows.length;
  $('#chl').innerHTML = rows.map(k => `<a class="chb ${k}" href="${e(L[k])}" target="_blank" rel="noopener">${LABEL[k]}</a>`).join('') + (L.messenger ? `<a class="chb facebook" href="${e(L.messenger)}" target="_blank" rel="noopener">Messenger</a>` : '');
}
function posts() {
  const P = INFO.posts; $('#pst').hidden = !P.length;
  $('#pg').innerHTML = P.map(p => `<article class="pcard"><div class="im">${p.image ? `<img src="${e(p.image)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span class="tag">${e(p.channel)}</span></div><div class="bd2">
   ${p.product_name ? `<h3>${e(p.product_name)}</h3><div class="pr">${m(p.price)}</div>` : ''}<div class="cp">${e(p.caption)}</div>
   <div class="acts">${p.product_id && p.stock > 0 ? `<button class="btn2 red" data-o="${p.product_id}">Order</button>` : ''}${p.permalink ? `<a class="btn2" href="${e(p.permalink)}" target="_blank" rel="noopener">View post</a>` : ''}</div></div></article>`).join('');
}
function catalogue() {
  const q = $('#sq').value.trim().toLowerCase(), d = $('#sd2').value;
  const L = PR.filter(p => (d === 'All' || p.dept === d) && (!q || (p.name + ' ' + p.descr + ' ' + p.dept).toLowerCase().includes(q)));
  $('#cg').innerHTML = L.map(p => `<article class="pcard"><div class="im">${p.image ? `<img src="${e(p.image)}" alt="${e(p.name)}" loading="lazy" onerror="this.remove()">` : ''}</div><div class="bd2"><h3>${e(p.name)}</h3><div class="pr">${m(p.price)}</div>
   <div class="mu sm">${p.stock > 0 ? 'In stock' : 'Out of stock'}</div><div class="acts"><button class="btn2 red" data-o="${p.id}" ${p.stock > 0 ? '' : 'disabled'}>Order</button>${waLink(p) ? `<a class="btn2" href="${e(waLink(p))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</div></div></article>`).join('') || '<p class="mu">No products match.</p>';
}
function openOrder(id) {
  const p = PR.find(x => x.id == id); if (!p) return; cur = p;
  $('#on').textContent = p.name; $('#opr').textContent = m(p.price); $('#oi').src = p.image || ''; $('#oi').hidden = !p.image; $('#oe').textContent = '';
  $('#of').elements.qty.value = 1; $('#od').showModal();
}
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-o]'); if (b) openOrder(b.dataset.o);
});
$('#ox').onclick = () => $('#od').close(); $('#dx').onclick = () => $('#dn').close();
$('#sq').oninput = catalogue; $('#sd2').onchange = catalogue;
$('#of').onsubmit = async ev => {
  ev.preventDefault(); const f = ev.target.elements, btn = ev.target.querySelector('.red'); btn.disabled = true; $('#oe').textContent = '';
  try {
    const r = await api('social_order', { product_id: cur.id, qty: +f.qty.value || 1, name: f.name.value, phone: f.phone.value, address: f.address.value, note: f.note.value, src });
    try { localStorage.setItem('tt_contact', JSON.stringify({ n: f.name.value, p: f.phone.value, a: f.address.value })); } catch (x) {}
    $('#od').close(); $('#dt').textContent = `Thank you! Your order #${r.order_id} (${m(r.total)}) has been received. We will call or message you to confirm delivery.` + (r.notes && r.notes.length ? ' Note: ' + r.notes.join('; ') + '.' : ''); $('#dn').showModal();
    PR = await api('products'); catalogue();
  } catch (x) { $('#oe').textContent = x.message; } finally { btn.disabled = false; }
};
(async () => {
  try { const s = await api('site'); SITE = s; $('#sn').textContent = s.name; document.title = 'Shop on social | ' + s.name; } catch (x) {}
  try { const c = JSON.parse(localStorage.getItem('tt_contact') || 'null'); if (c) { const f = $('#of').elements; f.name.value = c.n || ''; f.phone.value = c.p || ''; f.address.value = c.a || ''; } } catch (x) {}
  try { INFO = await api('social_info'); } catch (x) {}
  try { PR = await api('products'); } catch (x) { $('#cg').innerHTML = '<p class="mu">Could not load products.</p>'; }
  $('#sd2').innerHTML = ['All', ...new Set(PR.map(p => p.dept))].map(d => `<option>${e(d)}</option>`).join('');
  channels(); posts(); catalogue();
  const want = params.get('p'); if (want) openOrder(want);
  window.addEventListener('tt:live', async () => { if (document.querySelector('dialog[open]')) return; try { INFO = await api('social_info'); PR = await api('products'); posts(); catalogue(); } catch (x) {} });
})();
