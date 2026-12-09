// Channels tab (admin only): connect Instagram, Facebook, WhatsApp, Gmail, Jiji and Jumia so their orders land in the Orders tab.
// Uses page helpers: api. Server side: server/lib/modules/channels.mjs
(() => {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const tabs = $('#adm .tabs'); if (!tabs) return;
  const btn = document.createElement('button'); btn.className = 'chip'; btn.dataset.t = 'ch'; btn.innerHTML = 'Channels <span class="nbd" id="chb" hidden></span>';
  const o = tabs.querySelector('[data-t="o"]'); o ? o.after(btn) : tabs.append(btn);
  const panel = document.createElement('div'); panel.id = 'ch-panel'; panel.hidden = true; $('#adm').append(panel);
  const NAMES = { website: 'Website', whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook', email: 'Email', jiji: 'Jiji', jumia: 'Jumia', other: 'Other' };
  let ST = null, PRODS = [];

  const css = `<style>#ch-panel{max-width:980px}#ch-panel h3.h3{margin:26px 0 8px}#ch-panel .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}
#ch-panel .cd2{border:1px solid var(--bd);border-radius:12px;padding:10px 12px;background:var(--cd)}#ch-panel .cd2 small{display:block;color:var(--mu)}#ch-panel .cd2 b{font-size:1.4rem}
#ch-panel fieldset{border:1px solid var(--bd);border-radius:12px;margin:12px 0;padding:6px 14px 12px}#ch-panel legend{font-weight:800;padding:0 6px}
#ch-panel details{border:1px solid var(--bd);border-radius:12px;margin:10px 0;background:var(--cd)}#ch-panel summary{cursor:pointer;padding:12px 14px;font-weight:800}#ch-panel details>div{padding:0 14px 12px}
#ch-panel textarea,#ch-panel select{width:100%;font:inherit;padding:10px 12px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);color:var(--tx)}
#ch-panel code{background:var(--bg);border:1px solid var(--bd);border-radius:6px;padding:2px 6px;word-break:break-all;display:inline-block}#ch-panel .ok{color:var(--gr);font-weight:700}#ch-panel .er{color:#de1c24;font-weight:600}
#ch-panel .g2{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:0 14px}#ch-panel ol{margin:6px 0 6px 18px;padding:0}#ch-panel li{margin:3px 0}</style>`;

  const fld = (k, l, ph = '', secret = false) => `<label>${esc(l)}<input name="${k}" ${secret ? 'type="password" autocomplete="new-password"' : ''} placeholder="${esc(secret && ST.have[k] ? 'Saved. Leave blank to keep it' : ph)}" value="${secret ? '' : esc(ST.settings[k])}"></label>`;
  const stLine = (k, what) => { const v = ST.status[k]; return `<p class="hint">${esc(what)}: ${v ? (v.includes('Error') ? `<span class="er">${esc(v)}</span>` : esc(v)) : 'not checked yet'}</p>`; };

  function draw() {
    const n = ST.counts, tot = Object.values(n).reduce((a, b) => a + b, 0);
    panel.innerHTML = css + `<p class="hint">Orders from Instagram, Facebook, WhatsApp, Gmail, Jiji and Jumia are created in the <b>Orders</b> tab automatically, with the channel shown on each order, stock taken and staff notified. Customers can also see your posts and order on <a href="social.html" target="_blank" rel="noopener">${esc(ST.urls.social)}</a>: put that link in your bios, ads and WhatsApp status.</p>
<h3 class="h3">Orders by channel, last 30 days</h3><div class="cards">${Object.keys(NAMES).filter(k => n[k] || ['website', 'whatsapp', 'instagram', 'facebook', 'email', 'jiji', 'jumia'].includes(k)).map(k => `<div class="cd2"><small>${NAMES[k]}</small><b>${n[k] || 0}</b></div>`).join('')}<div class="cd2"><small>All</small><b>${tot}</b></div></div>

<h3 class="h3">Try it now</h3><p class="hint">Paste what a customer wrote on any channel. It is read exactly like a real message and becomes an order. Use it to test, or to enter an order from a Jiji chat or a phone call. Example: <i>I want 2 safety helmets and 3 reflector vests. Deliver to Westlands</i></p>
<form id="ch-test"><div class="g2"><label>Channel<select name="channel">${['whatsapp', 'instagram', 'facebook', 'email', 'jiji', 'jumia', 'other'].map(k => `<option value="${k}">${NAMES[k]}</option>`).join('')}</select></label><label>Customer name<input name="name"></label><label>Phone<input name="phone" type="tel"></label></div>
<label>Message<textarea name="text" rows="3" required></textarea></label><p id="ch-tm" role="alert"></p><button class="btn n">Create order from this message</button></form>

<h3 class="h3">Connections</h3>
<form id="ch-form">
<details open><summary>WhatsApp, Facebook and Instagram (one Meta app)</summary><div>
<ol><li>At <b>developers.facebook.com</b> create an app (type <i>Business</i>) and add the <b>WhatsApp</b>, <b>Messenger</b> and <b>Instagram</b> products.</li>
<li>In each product's <b>Webhooks</b> settings use this callback URL and verify token, then subscribe to <i>messages</i> (WhatsApp, Messenger, Instagram) plus <i>feed</i> (Page) and <i>comments</i> (Instagram):<br><code>${esc(ST.urls.meta)}</code><br>Verify token: <code>${esc(ST.settings.META_VERIFY_TOKEN)}</code></li>
<li>Paste the app secret, the access tokens and the ids below. Messages and comments with an order (for example <i>2 x Safety Helmet</i>, or <i>ORDER 3</i> under a post linked to a product) become orders and the customer gets an automatic reply.</li>
<li>Catalogue: in Meta Commerce Manager add a <b>scheduled feed</b> from <code>${esc(ST.urls.catalog)}</code>. Customers then see your products inside WhatsApp, Facebook and Instagram and their cart arrives here as an order.</li></ol>
<div class="g2">${fld('META_APP_SECRET', 'Meta app secret', '', true)}${fld('META_PAGE_TOKEN', 'Facebook Page / Instagram access token', '', true)}${fld('FB_PAGE_ID', 'Facebook Page id', '1234567890')}${fld('IG_USER_ID', 'Instagram business account id', '1784…')}${fld('WA_TOKEN', 'WhatsApp access token', '', true)}${fld('WA_PHONE_ID', 'WhatsApp phone number id', '')}${fld('WA_NUMBER', 'WhatsApp number shown to customers', '+254721373107')}${fld('IG_HANDLE', 'Instagram username', '@yourshop')}${fld('FB_PAGE_URL', 'Facebook page name or address', 'yourshop')}</div>
${stLine('POSTS', 'Posts sync (every 10 minutes)')}</div></details>

<details><summary>Gmail (customer emails, and Jiji / Jumia notification emails)</summary><div>
<ol><li>In the Gmail account: <b>Settings &gt; See all settings &gt; Forwarding and POP/IMAP &gt; Enable IMAP</b>.</li>
<li>Turn on 2-step verification, then create an <b>App password</b> at <i>myaccount.google.com/apppasswords</i>. Paste it below (not your normal password).</li>
<li>Use this same address as your seller email on <b>Jiji</b> and <b>Jumia Vendor Center</b>. Their "new order" and "buyer message" emails are read every minute and become orders (source Jiji / Jumia). An email from anyone else becomes an order only when it clearly asks for products you sell.</li></ol>
<div class="g2">${fld('IMAP_USER', 'Gmail address', 'orders@gmail.com')}${fld('IMAP_PASS', 'Gmail app password', '', true)}${fld('IMAP_HOST', 'IMAP server', 'imap.gmail.com')}</div>${stLine('EMAIL', 'Inbox check (every minute)')}</div></details>

<details><summary>Jiji and Jumia links, and the Jumia Vendor API</summary><div>
<p class="hint">Jiji has no public order API, so Jiji orders arrive through the Gmail inbox above, through the webhook below, or by pasting a chat into <i>Try it now</i>. Put your <b>Order online</b> link (<code>${esc(ST.urls.social)}?src=jiji</code>) in your Jiji adverts so buyers can order directly. The Jumia API is <b>experimental</b>: it follows Jumia's Vendor Center API and may need adjusting for your account.</p>
<div class="g2">${fld('JIJI_URL', 'Your Jiji shop address', 'jiji.co.ke/yourshop')}${fld('JUMIA_URL', 'Your Jumia shop address', 'https://www.jumia.co.ke/…')}${fld('JUMIA_CLIENT_ID', 'Jumia API client id (Vendor Center > Settings > Applications)', '')}${fld('JUMIA_REFRESH_TOKEN', 'Jumia API refresh token', '', true)}${fld('JUMIA_API_BASE', 'Jumia API address', 'https://vendor-api.jumia.com')}</div>${stLine('JUMIA', 'Jumia check (every 2 minutes)')}</div></details>

<details><summary>Anything else (Zapier, Make, a forwarder)</summary><div><p class="hint">POST JSON to this address to create an order from any app: <code>{"channel":"jiji","name":"Buyer","phone":"0712…","text":"I want 2 safety helmets","id":"unique-id"}</code></p><code>${esc(ST.urls.generic)}</code></div></details>
<p id="ch-sm" role="alert" style="font-weight:600"></p><button class="btn n">Save connections</button> <button type="button" class="btn" id="ch-sync">Check now</button></form>

<h3 class="h3">Post a product to your pages</h3><form id="ch-pub"><div class="g2"><label>Product<select name="product_id">${PRODS.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label></div>
<p><label style="display:inline-flex;gap:6px;align-items:center;margin-right:16px"><input type="checkbox" name="fb" checked style="width:auto"> Facebook Page</label><label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" name="ig" checked style="width:auto"> Instagram</label></p>
<label>Caption (optional, a standard one with price and how to order is used if empty)<textarea name="caption" rows="2"></textarea></label><p id="ch-pm" role="alert"></p><button class="btn n">Post / get text to copy</button><div id="ch-pt"></div></form>

<h3 class="h3">Posts customers can order from</h3><p class="hint">Link each post to a product: then the post shows an <b>Order</b> button on your Shop on social page and a comment such as “ORDER 2” on it becomes an order.</p><div class="ow"><table class="tb" id="ch-posts"></table></div>
<h3 class="h3">Inbox (latest messages from all channels)</h3><div class="ow"><table class="tb" id="ch-msgs"></table></div>`;
    $('#ch-form').onsubmit = save; $('#ch-test').onsubmit = test; $('#ch-pub').onsubmit = publish; $('#ch-sync').onclick = sync;
    panel.onclick = click; panel.onchange = ev => { const s = ev.target.closest('[data-pl]'); if (s) linkPost(s.dataset.pl, s.value); };
  }

  async function load() {
    try {
      [ST, PRODS] = await Promise.all([api('a_ch_status'), api('products')]);
      const f = $('#ch-form'), keep = f ? new FormData(f) : null; draw();
      await Promise.all([posts(), msgs()]);
    } catch (x) { panel.innerHTML = '<p class="er">' + esc(x.message) + '</p>'; }
  }
  async function posts() {
    const L = await api('a_ch_posts');
    $('#ch-posts').innerHTML = '<tr><th>Post</th><th>Linked product</th><th></th></tr>' + (L.map(p => `<tr><td>${p.media_url ? `<img src="${esc(p.media_url)}" alt="" style="width:46px;height:46px;object-fit:cover;border-radius:6px;vertical-align:middle;margin-right:8px">` : ''}<b>${esc(NAMES[p.channel] || p.channel)}</b> · ${esc(p.at)}<br><small>${esc((p.caption || '').slice(0, 110))}</small>${p.permalink ? ` <a href="${esc(p.permalink)}" target="_blank" rel="noopener">open</a>` : ''}</td>
      <td><select data-pl="${p.id}"><option value="0">Not linked</option>${PRODS.map(x => `<option value="${x.id}"${x.id == p.product_id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></td><td>${p.visible ? '' : '<span class="bd low">Hidden</span>'}</td></tr>`).join('') || '<tr><td colspan="3">No posts yet. Fill in the Meta details above; your Facebook and Instagram posts are fetched every 10 minutes, or press Check now. Posts you publish from here appear too.</td></tr>');
  }
  async function msgs() {
    const L = await api('a_ch_messages');
    $('#ch-msgs').innerHTML = '<tr><th>When</th><th>From</th><th>Message</th><th></th></tr>' + (L.map(m => `<tr><td>${esc(m.at)}<br><small>${esc(NAMES[m.channel] || m.channel)} · ${esc(m.kind)}</small></td><td>${esc(m.sender_name || m.sender_contact || '')}</td><td>${esc(m.body.slice(0, 220))}</td>
      <td>${m.order_id ? `<b class="ok">Order #${m.order_id}</b>` : m.status == 'seen' ? '<small>Dismissed</small>' : `<button class="xs" data-mo="${m.id}">Make order</button> <button class="xs" data-md="${m.id}">Dismiss</button>`}</td></tr>`).join('') || '<tr><td colspan="4">No messages yet.</td></tr>');
    const nw = L.filter(m => !m.order_id && m.status == 'new').length; $('#chb').hidden = !nw; $('#chb').textContent = nw;
  }
  async function click(ev) {
    const t = ev.target.closest('button'); if (!t) return;
    try {
      if (t.dataset.mo) { const r = await api('a_ch_msg_order', { id: +t.dataset.mo }); alert('Order #' + r.order_id + ' created. Open the Orders tab to add or fix the items.'); await msgs(); }
      else if (t.dataset.md) { await api('a_ch_msg_dismiss', { id: +t.dataset.md }); await msgs(); }
    } catch (x) { alert(x.message); }
  }
  async function linkPost(id, pid) { try { await api('a_ch_post_link', { id: +id, product_id: +pid }); } catch (x) { alert(x.message); } }
  async function save(ev) {
    ev.preventDefault(); const m = $('#ch-sm'), b = {}; m.className = '';
    for (const el of ev.target.elements) if (el.name) b[el.name] = el.value.trim();
    try { await api('a_ch_save', b); m.className = 'ok'; m.textContent = 'Saved.'; ST = await api('a_ch_status'); } catch (x) { m.className = 'er'; m.textContent = x.message; }
  }
  async function test(ev) {
    ev.preventDefault(); const m = $('#ch-tm'), f = ev.target.elements; m.className = '';
    try { const r = await api('a_ch_manual', { channel: f.channel.value, name: f.name.value, phone: f.phone.value, text: f.text.value }); m.className = 'ok'; m.textContent = r.order_id ? 'Order #' + r.order_id + (r.dup ? ' (already existed)' : ' created') + '. See it in the Orders tab.' : 'Saved to the inbox (no order).'; f.text.value = ''; await msgs(); }
    catch (x) { m.className = 'er'; m.textContent = x.message; }
  }
  async function sync() {
    const m = $('#ch-sm'); m.className = ''; m.textContent = 'Checking…';
    try { const r = await api('a_ch_sync', {}); m.textContent = Object.entries(r.result).map(([k, v]) => k + ': ' + v).join(' · '); ST = await api('a_ch_status'); await Promise.all([posts(), msgs()]); } catch (x) { m.className = 'er'; m.textContent = x.message; }
  }
  async function publish(ev) {
    ev.preventDefault(); const f = ev.target.elements, m = $('#ch-pm'), ch = []; m.className = '';
    if (f.fb.checked) ch.push('facebook'); if (f.ig.checked) ch.push('instagram'); m.textContent = ch.length ? 'Posting…' : '';
    try {
      const r = await api('a_ch_publish', { product_id: +f.product_id.value, channels: ch, caption: f.caption.value });
      m.textContent = ['facebook', 'instagram'].filter(k => r[k]).map(k => NAMES[k] + ': ' + r[k]).join(' · ');
      $('#ch-pt').innerHTML = [['whatsapp', 'WhatsApp status / groups'], ['jiji', 'Jiji advert'], ['email', 'Email']].map(([k, l]) => `<details><summary>Text for ${l}</summary><div><textarea rows="7" readonly>${esc(r.texts[k])}</textarea></div></details>`).join('');
      await posts();
    } catch (x) { m.className = 'er'; m.textContent = x.message; }
  }
  tabs.addEventListener('click', ev => { const b = ev.target.closest('[data-t]'); if (!b) return; panel.hidden = b.dataset.t !== 'ch'; if (b.dataset.t === 'ch') load(); });
  window.addEventListener('tt:live', () => { if (!panel.hidden && !document.querySelector('dialog[open]')) { const a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && panel.contains(a)) return; msgs().catch(() => {}); posts().catch(() => {}); } });
  setInterval(async () => { if (document.hidden || !panel.hidden) return; try { const L = await api('a_ch_messages'); const nw = L.filter(m => !m.order_id && m.status == 'new').length; $('#chb').hidden = !nw; $('#chb').textContent = nw; } catch (x) {} }, 60000);
})();
