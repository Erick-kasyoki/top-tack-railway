// Sales channels: Instagram, Facebook, WhatsApp, Gmail (email), Jiji and Jumia all feed the SAME orders table as the website.
//
//   customer messages / comments / emails  ->  ingest()  ->  makeOrder()  ->  orders (source = instagram | facebook | whatsapp | email | jiji | jumia)
//
// Inbound paths:
//   /hooks/meta     Meta webhook: WhatsApp Cloud API (texts + catalogue cart orders), Facebook Page (DMs + comments), Instagram (DMs + comments)
//   /hooks/channel  generic webhook (Zapier / Make / any forwarder) protected by a secret key
//   IMAP poller     Gmail inbox: marketplace (Jiji, Jumia) notification mails and customer order mails
//   Jumia Vendor API poller (experimental, see README-CHANNELS.md)
//   social_order    public order form on /social.html (links shared from posts, bios, WhatsApp, Jiji ads)
//   a_ch_manual     admin pastes / simulates a message from any channel
// Outbound: auto-reply to the customer on the channel they used, publish a product post to Facebook / Instagram, product feed at /catalog.csv.
import crypto from 'node:crypto';
import {
  out, post, str, int, num, money2, mbSub, isEmail, cfg, admin, nfAdd, nfMoney, mv, later, mailSend, throttle, failTry,
  makeCtx, finish, rawOut, rnd, imgOk,
} from '../core.mjs';

export const CHANNELS = {
  website: 'Website', whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook', email: 'Email', jiji: 'Jiji', jumia: 'Jumia', other: 'Other',
};
const PAYMENT = { jiji: 'Jiji (arranged with buyer)', jumia: 'Jumia (paid via Jumia)' };

// ---------------------------------------------------------------- settings (Admin > Channels; env vars work too)
export const CH_KEYS = {
  META_APP_SECRET: 200, META_VERIFY_TOKEN: 80, META_PAGE_TOKEN: 600, META_GRAPH_VERSION: 10, FB_PAGE_ID: 40, FB_PAGE_URL: 200, IG_USER_ID: 40, IG_HANDLE: 60,
  WA_TOKEN: 600, WA_PHONE_ID: 40, WA_NUMBER: 30, JIJI_URL: 300, JUMIA_URL: 300, CH_HOOK_KEY: 80,
  IMAP_HOST: 120, IMAP_PORT: 5, IMAP_USER: 120, IMAP_PASS: 200,
  JUMIA_API_BASE: 200, JUMIA_CLIENT_ID: 200, JUMIA_REFRESH_TOKEN: 800,
};
export const CH_SECRET = ['META_APP_SECRET', 'META_PAGE_TOKEN', 'WA_TOKEN', 'IMAP_PASS', 'JUMIA_REFRESH_TOKEN'];
export const chCfg = (c, k, d = '') => {
  const s = c._settings || {};
  if (Object.prototype.hasOwnProperty.call(s, k) && String(s[k]) !== '') return String(s[k]);
  return process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d;
};
const graph = c => 'https://graph.facebook.com/' + (chCfg(c, 'META_GRAPH_VERSION', 'v22.0').replace(/[^v0-9.]/g, '') || 'v22.0');
const baseUrl = c => String(cfg(c, 'SITE_URL', '')).replace(/\/$/, '') || `${c.url.protocol}//${c.url.host}`;
const digits = s => String(s || '').replace(/\D+/g, '');
const setSetting = (c, k, v) => c.run('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=EXCLUDED.v', [k, String(v)]);
const status = (c, k, v) => setSetting(c, 'ST_' + k, new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC · ' + mbSub(v, 0, 160));

async function ensureSecrets(c) { // the two shared secrets are generated once so the admin can copy them into Meta / Zapier
  for (const k of ['META_VERIFY_TOKEN', 'CH_HOOK_KEY']) if (chCfg(c, k) === '') { const v = rnd(16); await setSetting(c, k, v); c._settings[k] = v; }
}

// ---------------------------------------------------------------- reading an order out of free text
const STOP = new Set(['the', 'a', 'an', 'of', 'for', 'and', 'with', 'pcs', 'pc', 'piece', 'pieces', 'pair', 'pairs', 'pls', 'please', 'i', 'want', 'need', 'to', 'order', 'buy', 'get', 'me', 'my', 'x', 'no', 'nos', 'kindly', 'naomba', 'nataka', 'nunua', 'na', 'ya', 'kwa', 'ksh', 'kes', 'price', 'hi', 'hello', 'hallo', 'is', 'in', 'on', 'you', 'have', 'would', 'like', 'some', 'qty', 'quantity', 'size', 'sizes', 'at', 'deliver', 'delivery', 'address', 'location', 'name', 'phone', 'tel', 'mobile']);
const stem = w => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const toks = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean).map(stem);
const STRONG = /\b(i want|i need|i'd like|i would like|i will take|can i (?:get|order|buy)|want to (?:order|buy)|to order|place an? order|new order|order number|order no|order #|order id|buy|purchase|nataka|naomba|nunua|ningependa|ninaomba|interested in buying|wants to buy|is interested)\b/i;
export const hasIntent = t => STRONG.test(String(t || ''));
const PHONE = /(?:\+?254|0)[\s-]?[17]\d{2}[\s-]?\d{3}[\s-]?\d{3}\b/;

export async function loadProducts(c) {
  return (await c.all('SELECT id,name,price,stock,sku,image FROM products ORDER BY id')).map(p => {
    const t = [...new Set(toks(p.name).filter(w => !STOP.has(w)))];
    return { id: +p.id, name: p.name, price: num(p.price), stock: +p.stock, sku: String(p.sku || '').toLowerCase(), image: p.image, t };
  });
}

function qtyOf(seg) { // returns [qty, textWithoutTheQuantity]
  const pats = [/(\d{1,3})\s*(?:x|×|pcs|pc|pieces|piece|pairs|pair|nos|no\.?)(?![a-z])/i, /(?:\bx|×)\s*(\d{1,3})\b/i, /\b(?:qty|quantity|idadi)\s*[:=]?\s*(\d{1,3})\b/i, /^\s*(\d{1,3})\s+(?=[a-z])/i, /(?<!size)(?<!sizes)(?<!sz)(?<!no)(?<!model)\s(\d{1,3})\s*$/, /(?<!size\s)(?<!sizes\s)(?<!sz\s)(?<!no\s)(?<!model\s)(?<![\d.#-])\b(\d{1,3})\s+(?=[a-z])/i];
  for (const p of pats) { const m = seg.match(p); if (m) return [Math.max(1, Math.min(999, +m[1])), seg.replace(m[0], ' ')]; }
  return [1, seg];
}

export function findProduct(products, segment) {
  const raw = String(segment || '').toLowerCase();
  const idm = raw.match(/(?:#|\bid\s*[:=]?\s*)(\d{1,6})\b/);
  if (idm) { const p = products.find(x => x.id === +idm[1]); if (p) return { p, ambiguous: false }; }
  const words = raw.split(/[^a-z0-9-]+/).filter(Boolean);
  for (const w of words) { const p = w.length >= 3 && products.find(x => x.sku && x.sku === w); if (p) return { p, ambiguous: false }; }
  const st = [...new Set(toks(segment).filter(w => !STOP.has(w) && !/^\d+$/.test(w)))];
  if (!st.length) return null;
  const set = new Set(st); let best = null, tie = 0;
  for (const p of products) {
    if (!p.t.length) continue;
    const hit = p.t.filter(w => set.has(w)).length; if (!hit) continue;
    const cover = hit / p.t.length, prec = hit / st.length;
    if (!(prec >= 0.99 || cover >= 0.67)) continue;
    const score = prec * 0.6 + cover * 0.4 + (p.stock > 0 ? 0.01 : 0);
    if (!best || score > best.score + 1e-9) { best = { p, score }; tie = 1; } else if (Math.abs(score - best.score) < 1e-9) tie++;
  }
  return best ? { p: best.p, ambiguous: tie > 1 } : null;
}

// text -> { items:[{product,qty}], free:[{name,qty,price}], unmatched:[...], ambiguous:[...], phone, address }
export function parseOrder(text, products) {
  const t = String(text || '').replace(/\r/g, '');
  const res = { items: [], free: [], unmatched: [], ambiguous: [], phone: '', address: '' };
  const ph = t.match(PHONE); if (ph) res.phone = ph[0].replace(/[\s-]/g, '');
  const am = t.match(/(?:deliver(?:y)?(?:\s+(?:to|address))?|address|location|ship(?:ping)?\s+to|eneo)\s*[:\-]?\s*([^\n]{3,160})/i); if (am) res.address = am[1].trim();
  const body = (am ? t.replace(am[0], ' ') : t).replace(/(?:deliver(?:y)?(?:\s+(?:to|address))?|address|location|ship(?:ping)?\s+to|eneo|name|phone|tel|mobile|my number)\s*[:\-][^\n]*/gi, ' ').replace(PHONE, ' ');
  const segs = body.split(/[\n;]+/).flatMap(l => l.split(/,|\band\b|\bna\b|\+|&/i)).map(s => s.trim()).filter(s => s.length > 1);
  const add = (p, q, amb, seg) => { const e = res.items.find(x => x.product.id === p.id); if (e) e.qty = Math.min(999, e.qty + q); else res.items.push({ product: p, qty: q }); if (amb && !res.ambiguous.includes(p.name)) res.ambiguous.push(p.name + ' (several variants match "' + seg.slice(0, 40) + '")'); };
  for (const seg of segs) {
    const [q, rest] = qtyOf(seg), f = findProduct(products, rest);
    if (f) { add(f.p, q, f.ambiguous, seg); continue; }
    const m = seg.match(/(\d{1,3})\s*[x×]\s*(.+?)\s*(?:@|-|:|=)?\s*(?:ksh|kes|kshs)\.?\s*([\d,]+(?:\.\d+)?)/i); // "2 x Thing KSh 450" with a price: keep as a free-text line
    if (m) { res.free.push({ name: mbSub(m[2].trim(), 0, 120), qty: Math.max(1, +m[1]), price: num(m[3].replace(/,/g, '')) }); continue; }
    if (/[a-z]{3,}/i.test(seg) && !STRONG.test(seg) && toks(seg).filter(w => !STOP.has(w)).length) res.unmatched.push(seg);
  }
  return res;
}

// ---------------------------------------------------------------- customers + orders
async function channelCustomer(c, channel, key, name, phone, email) {
  const clean = mbSub(String(name || '').trim(), 0, 80);
  if (channel === 'email' && email && isEmail(email)) { // a real address: use the shopper's own account if they have one
    const u = await c.one('SELECT id,role FROM users WHERE email=?', [email.toLowerCase()]);
    if (u && u.role === 'customer') return +u.id;
  }
  const slug = String(key || phone || clean).toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 40) || rnd(4);
  const mail = channel === 'email' && email && isEmail(email) && !(await c.val('SELECT 1 FROM users WHERE email=?', [email.toLowerCase()])) ? email.toLowerCase() : `${channel}.${slug}@channel.local`;
  const u = await c.one('SELECT id,phone FROM users WHERE email=?', [mail]);
  if (u) { if (phone && !u.phone) await c.run('UPDATE users SET phone=? WHERE id=?', [mbSub(phone, 0, 40), u.id]); return +u.id; }
  // password_hash '' means this account can never sign in; it only owns the order so every existing order screen keeps working
  return +(await c.val("INSERT INTO users(email,name,phone,password_hash,role) VALUES(?,?,?,'','customer') RETURNING id", [mail, clean || (CHANNELS[channel] + ' customer'), mbSub(phone || '', 0, 40)]));
}

// o: { channel, ref, name, phone, key, email, address, note, text, items:[{product,qty}], free:[{name,qty,price}], payment }
export async function makeOrder(c, o) {
  const ch = CHANNELS[o.channel] ? o.channel : 'other', label = CHANNELS[ch];
  if (o.ref) { const d = await c.val('SELECT id FROM orders WHERE source=? AND ext_ref=?', [ch, o.ref]); if (d) return { order_id: +d, dup: true }; }
  const uidv = await channelCustomer(c, ch, o.key, o.name, o.phone, o.email);
  const lines = [], notes = []; let oid, total = 0; const left = {};
  await c.tx(async () => {
    for (const it of o.items || []) {
      const p = it.product; let q = Math.max(1, +it.qty || 1);
      const a = await c.val('UPDATE products SET stock=stock-? WHERE id=? AND stock>=? RETURNING stock', [q, p.id, q]);
      if (a !== null) { left[p.id] = +a; }
      else {
        const s = +(await c.val('SELECT stock FROM products WHERE id=?', [p.id]) ?? 0);
        if (s <= 0) { notes.push(`${p.name}: out of stock (customer asked for ${q})`); continue; }
        await c.run('UPDATE products SET stock=0 WHERE id=?', [p.id]); left[p.id] = 0; notes.push(`${p.name}: only ${s} in stock (customer asked for ${q})`); q = s;
      }
      lines.push({ product_id: p.id, name: p.name, price: p.price, qty: q });
    }
    for (const f of o.free || []) lines.push({ product_id: null, name: f.name, price: f.price, qty: f.qty });
    total = lines.reduce((s, l) => s + Math.round(l.price * 100) * l.qty, 0) / 100;
    const note = mbSub(`[${label}] ` + [o.note, ...notes, o.text ? '“' + String(o.text).replace(/\s+/g, ' ').trim() + '”' : ''].filter(Boolean).join(' | '), 0, 900);
    oid = +(await c.val('INSERT INTO orders(user_id,total,name,phone,address,note,payment,source,ext_ref) VALUES(?,?,?,?,?,?,?,?,?) RETURNING id',
      [uidv, money2(total), mbSub(o.name || label + ' customer', 0, 80), mbSub(o.phone || '', 0, 40), mbSub(o.address || 'To confirm with the customer (' + label + ')', 0, 300), note, mbSub(o.payment || PAYMENT[ch] || 'Cash on delivery', 0, 60), ch, mbSub(o.ref || '', 0, 120)]));
    for (const l of lines) {
      await c.run('INSERT INTO order_items(order_id,product_id,name,unit_price,qty) VALUES(?,?,?,?,?)', [oid, l.product_id, mbSub(l.name, 0, 160), money2(l.price), l.qty]);
      if (l.product_id) await mv(c, l.product_id, l.name, 'sale', -l.qty, left[l.product_id], l.price, oid, label + ' order #' + oid);
    }
  });
  await nfAdd(c, 'staff', null, 'order_new', `New ${label} order #${oid}`, (o.name || label + ' customer') + ' · ' + (lines.length ? nfMoney(c, total) : 'items to confirm') + (o.phone ? ' · ' + o.phone : ''), 'tab:o');
  for (const l of lines) if (l.product_id && (left[l.product_id] ?? 1) <= 0) await nfAdd(c, 'staff', null, 'stock_out', l.name + ' is now out of stock', 'Restock it in Inventory.', 'tab:i');
  later(c, () => mailStore(c, oid, label, o, lines, total, notes));
  return { order_id: oid, total, lines, notes };
}

async function mailStore(c, oid, label, o, lines, total, notes) {
  const to = String(cfg(c, 'ORDER_EMAIL', '')).split(/[,;\s]+/).filter(isEmail); if (!to.length || !String(cfg(c, 'SMTP_HOST', '')).trim()) return;
  const cur = cfg(c, 'CURRENCY', '$');
  const body = `New ${label} order #${oid}\r\n\r\nCustomer: ${o.name || '-'}\r\nPhone: ${o.phone || '-'}\r\nContact: ${o.key || o.email || '-'}\r\nSource: ${label}${o.ref ? ' (ref ' + o.ref + ')' : ''}\r\n\r\nItems:\r\n` +
    (lines.map(l => `  ${l.qty} x ${l.name} @ ${cur}${l.price.toFixed(2)}`).join('\r\n') || '  (none matched: open the order and add the items)') + `\r\n\r\nTotal: ${cur}${total.toFixed(2)}\r\n` + (notes.length ? '\r\n' + notes.join('\r\n') + '\r\n' : '') + (o.text ? `\r\nMessage:\r\n${o.text}\r\n` : '') + `\r\nManage it: ${baseUrl(c)}/admin.html\r\n`;
  await mailSend(c, to, `New ${label} order #${oid} - ${o.name || ''} - ${cur}${total.toFixed(2)}`, body);
}

// ---------------------------------------------------------------- replying on the customer's channel
async function postJson(url, body, headers = {}) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && (j.error.message || j.error)) || 'HTTP ' + r.status);
  return j;
}
export async function sendReply(c, m, text) {
  const v = graph(c);
  try {
    if (m.channel === 'whatsapp' && chCfg(c, 'WA_TOKEN') && chCfg(c, 'WA_PHONE_ID') && m.sender_id)
      await postJson(`${v}/${chCfg(c, 'WA_PHONE_ID')}/messages`, { messaging_product: 'whatsapp', to: m.sender_id, type: 'text', text: { body: text.slice(0, 1500) } }, { Authorization: 'Bearer ' + chCfg(c, 'WA_TOKEN') });
    else if ((m.channel === 'facebook' || m.channel === 'instagram') && chCfg(c, 'META_PAGE_TOKEN')) {
      const rec = m.kind === 'comment' ? { comment_id: m.ext_id } : { id: m.sender_id }; if (!rec.id && !rec.comment_id) return;
      const who = m.channel === 'instagram' ? (chCfg(c, 'IG_USER_ID') || 'me') : 'me';
      await postJson(`${v}/${who}/messages?access_token=${encodeURIComponent(chCfg(c, 'META_PAGE_TOKEN'))}`, { recipient: rec, message: { text: text.slice(0, 900) }, messaging_type: 'RESPONSE' });
    } else if (m.channel === 'email' && isEmail(m.sender_contact || '') && String(cfg(c, 'SMTP_HOST', '')).trim())
      await mailSend(c, [m.sender_contact], 'Re: ' + (m.subject || 'your order'), text);
    else return false;
    return true;
  } catch (e) { console.error(`reply on ${m.channel} failed:`, e.message); return false; }
}

// ---------------------------------------------------------------- the one entrance: every channel calls this
// m: { channel, ext_id, sender_id, sender_name, sender_contact, post_ext_id, kind: message|comment|email|catalog, body, subject, phone, order:{items:[{retailer_id,qty,price}]} , force }
export async function ingest(c, m) {
  const ch = CHANNELS[m.channel] ? m.channel : 'other', label = CHANNELS[ch];
  m.channel = ch; m.body = String(m.body || '').slice(0, 4000); m.kind = m.kind || 'message';
  if (m.ext_id && await c.val('SELECT 1 FROM channel_messages WHERE channel=? AND ext_id=?', [ch, String(m.ext_id)])) return { dup: true };
  const mid = +(await c.val('INSERT INTO channel_messages(channel,ext_id,sender_id,sender_name,sender_contact,post_ext_id,kind,body) VALUES(?,?,?,?,?,?,?,?) RETURNING id',
    [ch, String(m.ext_id || ''), mbSub(m.sender_id || '', 0, 80), mbSub(m.sender_name || '', 0, 80), mbSub(m.sender_contact || '', 0, 120), mbSub(m.post_ext_id || '', 0, 80), m.kind, mbSub((m.subject ? m.subject + '\n' : '') + m.body, 0, 4000)]));
  const products = await loadProducts(c), text = (m.subject ? m.subject + '\n' : '') + m.body;
  let items = [], free = [], notes = [], p = parseOrder(text, products);
  items = p.items; free = p.free; notes = p.ambiguous.map(a => '⚠ check variant: ' + a);

  if (m.order && Array.isArray(m.order.items)) { // WhatsApp catalogue cart: ids come from our own /catalog.csv feed
    for (const it of m.order.items) {
      const rid = String(it.retailer_id ?? ''), q = Math.max(1, Math.min(999, int(it.qty) || 1)), pr = products.find(x => String(x.id) === rid || (x.sku && x.sku === rid.toLowerCase()));
      if (pr) { const e = items.find(x => x.product.id === pr.id); if (e) e.qty += q; else items.push({ product: pr, qty: q }); }
      else free.push({ name: 'Catalogue item ' + rid, qty: q, price: num(it.price) });
    }
  }
  if (m.post_ext_id && !items.length) { // a comment such as "ORDER 2" under a post that is linked to a product
    const lp = await c.one('SELECT product_id FROM channel_posts WHERE channel=? AND ext_id=? AND product_id IS NOT NULL', [ch, m.post_ext_id]);
    const pr = lp && products.find(x => x.id === +lp.product_id);
    if (pr && (hasIntent(text) || /\b(order|nataka|naomba|inbox|dm me|i want|me please)\b/i.test(text) || /^\s*\d{1,3}\s*$/.test(text))) { const n = (text.match(/\b(\d{1,3})\b/) || [])[1]; items.push({ product: pr, qty: n ? Math.max(1, +n) : 1 }); }
  }
  if (m.kind === 'comment' && !items.length && !free.length && !hasIntent(text)) { await c.run("UPDATE channel_messages SET status='seen' WHERE id=?", [mid]); return { message_id: mid, order_id: null }; } // an ordinary comment is not an order

  const marketplace = ch === 'jiji' || ch === 'jumia';
  const wantOrder = items.length > 0 || free.length > 0 || m.force || hasIntent(text) && (marketplace || m.kind !== 'comment') || (marketplace && /\b(order|enquiry|inquiry|message from|asked about)\b/i.test(text));
  const phone = m.phone || p.phone || (ch === 'whatsapp' ? '+' + digits(m.sender_id) : '');
  const refm = text.match(/order\s*(?:number|no\.?|#|id)\s*[:#]?\s*((?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{5,24})/i);
  if (!wantOrder) {
    await nfAdd(c, 'staff', null, 'order_new', `New ${label} message`, mbSub((m.sender_name || m.sender_contact || '') + ': ' + m.body.replace(/\s+/g, ' '), 0, 200), 'tab:ch');
    if (m.kind === 'message' && !(await c.val("SELECT 1 FROM channel_messages WHERE channel=? AND sender_id=? AND kind='reply' AND created_at>datetime('now','-6 hours')", [ch, m.sender_id || '']))) {
      await c.run("INSERT INTO channel_messages(channel,sender_id,kind,body,status) VALUES(?,?,'reply','auto-reply','seen')", [ch, m.sender_id || '']);
      const t = `Hi${m.sender_name ? ' ' + m.sender_name.split(' ')[0] : ''}! Thanks for contacting ${cfg(c, 'SITE_NAME', 'us')}. To order, reply with what you want and the quantity (for example "2 x Safety Helmet"), plus your name and delivery location. You can also browse and order here: ${baseUrl(c)}/social.html`;
      later(c, () => sendReply(c, { ...m, kind: 'message' }, t));
    }
    return { message_id: mid, order_id: null };
  }
  const r = await makeOrder(c, {
    channel: ch, ref: m.ref || (marketplace || ch === 'email' ? (refm ? refm[1] : (m.ext_id ? String(m.ext_id).slice(0, 100) : '')) : (m.ext_id ? ch + ':' + m.ext_id : '')),
    name: m.sender_name || (m.sender_contact && !isEmail(m.sender_contact) ? m.sender_contact : ''), phone, key: m.sender_id || m.sender_contact, email: isEmail(m.sender_contact || '') ? m.sender_contact : '',
    address: p.address, note: [m.kind === 'comment' ? 'Ordered in a comment' : '', m.subject ? 'Subject: ' + m.subject : '', ...notes, p.unmatched.length ? 'Not recognised: ' + p.unmatched.join('; ') : ''].filter(Boolean).join(' | '),
    text: m.body, items, free,
  });
  await c.run("UPDATE channel_messages SET status='order',order_id=? WHERE id=?", [r.order_id, mid]);
  if (!r.dup && (m.kind !== 'email' || ch === 'email')) later(c, async () => {
    const t = r.lines && r.lines.length ? `Thank you${m.sender_name ? ' ' + m.sender_name.split(' ')[0] : ''}! We received your order #${r.order_id}: ` + r.lines.map(l => `${l.qty} x ${l.name}`).join(', ') + `. Total ${nfMoney(c, r.total)}.` + (r.notes.length ? ' Note: ' + r.notes.join('; ') + '.' : '') + ' We will confirm delivery details shortly.'
      : `Thank you! We received your request as order #${r.order_id}. A team member will confirm the items and price with you shortly.`;
    await sendReply(c, m, t);
  });
  return { message_id: mid, order_id: r.order_id, dup: !!r.dup };
}

// ---------------------------------------------------------------- Meta webhook payloads
function verifySig(c, secret) {
  const sig = String(c.req.headers.get('x-hub-signature-256') || '').replace(/^sha256=/, ''), raw = Buffer.from(c.raw || '');
  const good = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(sig), b = Buffer.from(good);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export async function handleMeta(c, body) {
  const done = [];
  for (const en of body.entry || []) {
    if (body.object === 'whatsapp_business_account') for (const ch of en.changes || []) {
      const v = ch.value || {}, names = {}; for (const k of v.contacts || []) names[k.wa_id] = (k.profile || {}).name || '';
      for (const msg of v.messages || []) {
        const base = { channel: 'whatsapp', ext_id: msg.id, sender_id: msg.from, sender_name: names[msg.from] || '', sender_contact: '+' + digits(msg.from), kind: 'message' };
        if (msg.type === 'text') done.push(await ingest(c, { ...base, body: (msg.text || {}).body || '' }));
        else if (msg.type === 'order') done.push(await ingest(c, { ...base, kind: 'catalog', body: (msg.order || {}).text || 'Catalogue order', order: { items: ((msg.order || {}).product_items || []).map(i => ({ retailer_id: i.product_retailer_id, qty: i.quantity, price: i.item_price })) } }));
        else if (msg.type === 'button' || msg.type === 'interactive') done.push(await ingest(c, { ...base, body: (msg.button || {}).text || ((msg.interactive || {}).button_reply || {}).title || ((msg.interactive || {}).list_reply || {}).title || '' }));
      }
    }
    else if (body.object === 'page' || body.object === 'instagram') {
      const channel = body.object === 'page' ? 'facebook' : 'instagram';
      for (const ms of en.messaging || []) {
        if (!ms.message || ms.message.is_echo || !ms.sender) continue;
        done.push(await ingest(c, { channel, ext_id: ms.message.mid, sender_id: ms.sender.id, sender_name: '', sender_contact: '', kind: 'message', body: ms.message.text || (ms.message.attachments ? '[attachment]' : '') }));
      }
      for (const ch of en.changes || []) {
        const v = ch.value || {};
        if (channel === 'facebook' && ch.field === 'feed' && v.item === 'comment' && v.verb === 'add' && v.from && String(v.from.id) !== String(en.id))
          done.push(await ingest(c, { channel, ext_id: v.comment_id, sender_id: v.from.id, sender_name: v.from.name || '', kind: 'comment', post_ext_id: v.post_id, body: v.message || '' }));
        if (channel === 'instagram' && ch.field === 'comments' && v.from && String(v.from.id) !== String(en.id))
          done.push(await ingest(c, { channel, ext_id: v.id, sender_id: v.from.id, sender_name: v.from.username || '', kind: 'comment', post_ext_id: (v.media || {}).id || '', body: v.text || '' }));
      }
    }
  }
  return done;
}

// ---------------------------------------------------------------- polled sources (network first with NO database open, then one short write)
export function snapshot(c) { const o = {}; for (const k of Object.keys(CH_KEYS)) o[k] = chCfg(c, k); o.base = baseUrl(c); return o; }

export async function fetchEmails(s) {
  if (!s.IMAP_USER || !s.IMAP_PASS) return null;
  const { ImapFlow } = await import('imapflow'), { simpleParser } = await import('mailparser');
  const cl = new ImapFlow({ host: s.IMAP_HOST || 'imap.gmail.com', port: +s.IMAP_PORT || 993, secure: true, auth: { user: s.IMAP_USER, pass: s.IMAP_PASS }, logger: false, socketTimeout: 30000 });
  cl.on('error', () => {});
  const list = [];
  await cl.connect();
  try {
    const lock = await cl.getMailboxLock('INBOX');
    try {
      const since = new Date(Date.now() - 4 * 86400000);
      const uids = (await cl.search({ since })) || [];
      for (const uid of uids.slice(-60)) {
        const msg = await cl.fetchOne(uid, { source: true, envelope: true }, { uid: true });
        if (!msg || !msg.source) continue;
        const p = await simpleParser(msg.source);
        list.push({ id: p.messageId || ('uid-' + uid), from: (p.from && p.from.value[0]) || {}, subject: p.subject || '', text: (p.text || String(p.html || '').replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').slice(0, 6000), date: p.date });
      }
    } finally { lock.release(); }
  } finally { await cl.logout().catch(() => {}); }
  return list;
}
export async function applyEmails(c, list, selfMail) {
  let made = 0, seen = 0;
  for (const e of list) {
    const addr = String(e.from.address || '').toLowerCase(), dom = addr.split('@')[1] || '';
    if (!addr || addr === String(selfMail || '').toLowerCase() || /no-?reply@(?:google|accounts\.google)|mailer-daemon|^postmaster@/.test(addr)) continue;
    const channel = /jiji\./.test(dom) || /jiji/i.test(e.subject) ? 'jiji' : /jumia\./.test(dom) ? 'jumia' : 'email';
    const r = await ingest(c, { channel, ext_id: 'mail:' + e.id, sender_id: addr, sender_name: channel === 'email' ? (e.from.name || '') : ((e.text.match(/(?:customer|buyer|client)(?:\s*name)?\s*[:\-]\s*([^\n,]{2,60})/i) || [])[1] || (CHANNELS[channel] + ' buyer')), sender_contact: addr, kind: 'email', subject: e.subject, body: e.text });
    if (r.dup) continue; seen++; if (r.order_id) made++;
  }
  return { seen, made };
}

export async function fetchJumia(s) {
  if (!s.JUMIA_CLIENT_ID || !s.JUMIA_REFRESH_TOKEN) return null;
  const base = (s.JUMIA_API_BASE || 'https://vendor-api.jumia.com').replace(/\/$/, '');
  const tk = await fetch(base + '/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: s.JUMIA_CLIENT_ID, grant_type: 'refresh_token', refresh_token: s.JUMIA_REFRESH_TOKEN }), signal: AbortSignal.timeout(20000) });
  const tj = await tk.json().catch(() => ({})); if (!tk.ok || !tj.access_token) throw new Error('Jumia sign-in failed (' + tk.status + '). Check the client id and refresh token.');
  const r = await fetch(base + '/orders?status=pending&size=50', { headers: { Authorization: 'Bearer ' + tj.access_token }, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error('Jumia orders request failed (' + r.status + ')');
  return Array.isArray(j) ? j : (j.orders || j.data || j.content || []);
}
export async function applyJumia(c, list) {
  let made = 0;
  for (const o of list) {
    const ref = String(o.number || o.orderNumber || o.id || ''); if (!ref) continue;
    const cust = o.customer || o.shippingAddress || o.address || {};
    const lines = (o.items || o.orderItems || []).map(i => `${i.quantity || i.qty || 1} x ${i.name || i.productName || i.sku || 'item'}` + (i.price || i.unitPrice ? ' KSh ' + (i.price || i.unitPrice) : '')).join('\n');
    const r = await ingest(c, { channel: 'jumia', ext_id: 'api:' + ref, ref, sender_id: String(cust.id || ref), sender_name: [cust.firstName || cust.first_name, cust.lastName || cust.last_name].filter(Boolean).join(' ') || cust.name || 'Jumia customer', phone: cust.phone || cust.mobile || '', kind: 'message', force: true, body: `Jumia order ${ref}\n` + lines + (cust.city ? '\nDeliver to: ' + [cust.address1 || cust.address, cust.city].filter(Boolean).join(', ') : '') });
    if (r.order_id && !r.dup) made++;
  }
  return made;
}

async function gget(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) }), j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || 'HTTP ' + r.status);
  return j;
}
export async function fetchPosts(s) {
  const v = 'https://graph.facebook.com/' + ((s.META_GRAPH_VERSION || 'v22.0').replace(/[^v0-9.]/g, '') || 'v22.0'), tok = encodeURIComponent(s.META_PAGE_TOKEN || ''), res = [];
  if (!tok) return null;
  if (s.FB_PAGE_ID) { const j = await gget(`${v}/${s.FB_PAGE_ID}/posts?fields=id,message,full_picture,permalink_url,created_time&limit=30&access_token=${tok}`); for (const p of j.data || []) res.push({ channel: 'facebook', ext_id: p.id, caption: p.message || '', media_url: p.full_picture || '', permalink: p.permalink_url || '', at: p.created_time }); }
  if (s.IG_USER_ID) { const j = await gget(`${v}/${s.IG_USER_ID}/media?fields=id,caption,media_url,thumbnail_url,permalink,timestamp,media_type&limit=30&access_token=${tok}`); for (const p of j.data || []) res.push({ channel: 'instagram', ext_id: p.id, caption: p.caption || '', media_url: p.media_type === 'VIDEO' ? (p.thumbnail_url || '') : (p.media_url || ''), permalink: p.permalink || '', at: p.timestamp }); }
  return res;
}
export async function applyPosts(c, list) {
  const products = await loadProducts(c); let n = 0;
  for (const p of list) {
    const have = await c.one('SELECT id,product_id FROM channel_posts WHERE channel=? AND ext_id=?', [p.channel, p.ext_id]);
    const at = p.at ? new Date(p.at).toISOString().slice(0, 19).replace('T', ' ') : null;
    if (have) { await c.run('UPDATE channel_posts SET caption=?,media_url=?,permalink=? WHERE id=?', [mbSub(p.caption, 0, 2000), mbSub(p.media_url, 0, 1000), mbSub(p.permalink, 0, 400), have.id]); continue; }
    const f = p.caption ? parseOrder(p.caption.split('\n')[0], products).items[0] : null; // a first line that names exactly one product links the post to it
    await c.run('INSERT INTO channel_posts(channel,ext_id,permalink,caption,media_url,product_id,posted_at) VALUES(?,?,?,?,?,?,?)', [p.channel, p.ext_id, mbSub(p.permalink, 0, 400), mbSub(p.caption, 0, 2000), mbSub(p.media_url, 0, 1000), f ? f.product.id : null, at]); n++;
  }
  return n;
}

// ---------------------------------------------------------------- background workers (started by server.mjs)
export function startWorkers({ serial, context }) {
  const busy = {};
  const withCtx = fn => serial(async () => { const c = await makeCtx(new Request('http://internal.local/api.php?action=bg'), context); try { return await fn(c); } finally { await finish(c, null); } });
  const job = (name, every, get, fetchFn, apply) => {
    const tick = async () => {
      if (busy[name]) return; busy[name] = true;
      try {
        const snap = await withCtx(c => snapshot(c));
        let data; try { data = await fetchFn(snap); } catch (e) { await withCtx(c => status(c, name, 'Error: ' + e.message)); return; }
        if (data === null) return;
        await withCtx(async c => { const r = await apply(c, data, snap); await status(c, name, 'OK · ' + r); });
      } catch (e) { console.error('channel job ' + name + ':', e.message); }
      finally { busy[name] = false; }
    };
    setTimeout(tick, 15000).unref(); setInterval(tick, every).unref();
  };
  job('EMAIL', 60000, null, fetchEmails, async (c, d, s) => { const r = await applyEmails(c, d, s.IMAP_USER); return `${r.seen} new mail${r.seen === 1 ? '' : 's'} checked, ${r.made} order${r.made === 1 ? '' : 's'} created`; });
  job('POSTS', 10 * 60000, null, fetchPosts, async (c, d) => `${await applyPosts(c, d)} new post(s) found`);
  job('JUMIA', 2 * 60000, null, fetchJumia, async (c, d) => `${await applyJumia(c, d)} new order(s) from Jumia`);
}

// ---------------------------------------------------------------- routes
const cutText = (s, n) => mbSub(String(s ?? '').trim(), 0, n);
const money = (c, n) => nfMoney(c, n);

function channelLinks(c) {
  const wa = digits(chCfg(c, 'WA_NUMBER')), ig = chCfg(c, 'IG_HANDLE').replace(/^@/, ''), fb = chCfg(c, 'FB_PAGE_URL');
  const url = v => (/^https?:\/\//i.test(v) ? v : v ? 'https://' + v : '');
  const fbUrl = fb ? (/^https?:\/\//i.test(fb) ? fb : 'https://facebook.com/' + fb.replace(/^\/+/, '')) : '';
  const fbName = fbUrl.replace(/\/+$/, '').split('/').pop();
  return {
    whatsapp: wa ? 'https://wa.me/' + wa : '', instagram: ig ? 'https://instagram.com/' + ig : '', facebook: fbUrl, messenger: fbName ? 'https://m.me/' + fbName : '',
    jiji: url(chCfg(c, 'JIJI_URL')), jumia: url(chCfg(c, 'JUMIA_URL')), email: cfg(c, 'SITE_EMAIL', '') ? 'mailto:' + cfg(c, 'SITE_EMAIL', '') : '',
  };
}
const ISO = { KSh: 'KES', Ksh: 'KES', KSH: 'KES', Kshs: 'KES', 'KSh.': 'KES' };

export const routes = {
  // ---------- public: the "Shop on social" page
  async social_info(c) {
    const posts = await c.all("SELECT cp.id,cp.channel,cp.permalink,cp.caption,cp.media_url,cp.product_id,p.name AS product_name,p.price,p.stock,p.image AS product_image FROM channel_posts cp LEFT JOIN products p ON p.id=cp.product_id WHERE cp.visible ORDER BY COALESCE(cp.posted_at,cp.created_at) DESC,cp.id DESC LIMIT 36");
    out({ links: channelLinks(c), wa_number: digits(chCfg(c, 'WA_NUMBER')), posts: posts.map(x => ({ id: +x.id, channel: x.channel, permalink: x.permalink, caption: x.caption, image: x.media_url || x.product_image || '', product_id: x.product_id === null ? null : +x.product_id, product_name: x.product_name, price: x.price === null ? null : num(x.price), stock: x.stock === null ? null : +x.stock })) });
  },

  // an order made from a link in a post, a bio, WhatsApp, Jiji ad ...  src says where the shopper came from
  async social_order(c) {
    post(c);
    await throttle(c, 'so:' + c.ip, 12); await failTry(c, 'so:' + c.ip);
    const nm = cutText(c.in.name, 80), ph = cutText(c.in.phone, 40), ad = cutText(c.in.address, 300), nt = cutText(c.in.note, 300), src = CHANNELS[str(c, 'src')] ? str(c, 'src') : 'website';
    if (nm === '' || digits(ph).length < 7) out({ error: 'Enter your name and a phone number we can reach.' }, 422);
    const want = Array.isArray(c.in.items) ? c.in.items : [{ product_id: c.in.product_id, qty: c.in.qty }];
    const prods = await loadProducts(c), items = [];
    for (const w of want.slice(0, 30)) { const p = prods.find(x => x.id === int(w.product_id)); if (!p) continue; const q = Math.max(1, Math.min(99, int(w.qty) || 1)), e = items.find(x => x.product.id === p.id); if (e) e.qty += q; else items.push({ product: p, qty: q }); }
    if (!items.length) out({ error: 'Choose at least one product.' }, 422);
    for (const it of items) if (it.product.stock <= 0) out({ error: it.product.name + ' is out of stock.' }, 409);
    const r = await makeOrder(c, { channel: src, name: nm, phone: ph, key: digits(ph), address: ad, note: nt, items, payment: src === 'website' || src === 'whatsapp' || src === 'instagram' || src === 'facebook' ? 'Cash on delivery' : undefined });
    out({ order_id: r.order_id, total: r.total, notes: r.notes });
  },

  // ---------- webhooks
  async hook_meta(c) {
    await ensureSecrets(c);
    if (c.method === 'GET') {
      if (c.get('hub.mode') === 'subscribe' && c.get('hub.verify_token') !== '' && c.get('hub.verify_token') === chCfg(c, 'META_VERIFY_TOKEN')) rawOut(c.get('hub.challenge'), { 'Content-Type': 'text/plain' });
      out({ error: 'Verify token does not match.' }, 403);
    }
    const secret = chCfg(c, 'META_APP_SECRET');
    if (!secret) out({ error: 'Set the Meta app secret in Admin > Channels first.' }, 403);
    if (!verifySig(c, secret)) out({ error: 'Bad signature.' }, 403);
    let body; try { body = JSON.parse(c.raw || '{}'); } catch (e) { out({ error: 'Bad JSON.' }, 400); }
    const done = await handleMeta(c, body);
    out({ ok: true, handled: done.length });
  },

  // generic webhook for Zapier / Make / a Jiji or Jumia forwarder: POST /hooks/channel?k=KEY  {channel,name,phone,text,id,email,subject}
  async hook_generic(c) {
    await ensureSecrets(c);
    const k = c.get('k') || c.req.headers.get('x-channel-key') || '';
    if (!k || k.length !== chCfg(c, 'CH_HOOK_KEY').length || !crypto.timingSafeEqual(Buffer.from(k), Buffer.from(chCfg(c, 'CH_HOOK_KEY')))) out({ error: 'Bad key.' }, 403);
    if (c.method !== 'POST') out({ error: 'POST JSON required.' }, 405);
    const I = c.in, ch = CHANNELS[String(I.channel || '').toLowerCase()] ? String(I.channel).toLowerCase() : 'other';
    const r = await ingest(c, { channel: ch, ext_id: I.id ? 'hook:' + I.id : '', ref: I.order_ref || '', sender_id: cutText(I.sender_id || I.phone || I.email, 80), sender_name: cutText(I.name, 80), sender_contact: cutText(I.email || I.phone, 120), phone: cutText(I.phone, 40), kind: 'message', subject: cutText(I.subject, 200), body: String(I.text || I.message || ''), force: I.force === true });
    out({ ok: true, ...r });
  },

  async catalog_feed(c) { // product feed for the WhatsApp catalogue / Facebook & Instagram shop (Meta Commerce Manager "scheduled feed")
    const cur = ISO[cfg(c, 'CURRENCY', 'KSh')] || String(cfg(c, 'CURRENCY', 'KES')).replace(/[^A-Za-z]/g, '').toUpperCase() || 'KES', b = baseUrl(c);
    const q = v => '"' + String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ') + '"';
    const rows = [['id', 'title', 'description', 'availability', 'condition', 'price', 'link', 'image_link', 'brand', 'google_product_category']];
    for (const p of await c.all('SELECT id,name,descr,price,stock,image,dept,sku FROM products ORDER BY id')) rows.push([p.id, p.name, p.descr || p.name, p.stock > 0 ? 'in stock' : 'out of stock', 'new', num(p.price).toFixed(2) + ' ' + cur, `${b}/social.html?p=${p.id}`, p.image ? (/^https?:/.test(p.image) ? p.image : `${b}/${p.image.replace(/^\//, '')}`) : '', cfg(c, 'SITE_NAME', 'Store'), p.dept]);
    rawOut('﻿' + rows.map(r => r.map(q).join(',')).join('\r\n'), { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
  },

  // ---------- admin
  async a_ch_status(c) {
    await admin(c); await ensureSecrets(c);
    const set = {}; for (const k of Object.keys(CH_KEYS)) set[k] = CH_SECRET.includes(k) ? '' : chCfg(c, k);
    const have = {}; for (const k of CH_SECRET) have[k] = chCfg(c, k) !== '';
    const b = baseUrl(c);
    const counts = await c.all("SELECT source,COUNT(*) AS n FROM orders WHERE created_at>datetime('now','-30 days') GROUP BY source");
    const st = {}; for (const k of ['EMAIL', 'POSTS', 'JUMIA']) st[k] = String((c._settings || {})['ST_' + k] || '');
    out({ settings: set, have, status: st, counts: Object.fromEntries(counts.map(r => [r.source, +r.n])), urls: { meta: b + '/hooks/meta', generic: b + '/hooks/channel?k=' + chCfg(c, 'CH_HOOK_KEY'), catalog: b + '/catalog.csv', social: b + '/social.html' }, channels: CHANNELS });
  },

  async a_ch_save(c) {
    post(c); await admin(c);
    const I = c.in;
    await c.tx(async () => {
      for (const [k, len] of Object.entries(CH_KEYS)) {
        if (!(k in I) || I[k] === null) continue; const v = cutText(I[k], len);
        if (CH_SECRET.includes(k) && v === '') continue; // blank secret = keep the saved one
        if (k === 'JIJI_URL' || k === 'JUMIA_URL') if (v !== '' && !/^(https?:\/\/)?[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(v)) out({ error: 'That web address does not look right.' }, 422);
        await setSetting(c, k, v);
      }
    });
    out({ ok: true });
  },

  async a_ch_messages(c) {
    await admin(c);
    const rows = await c.all("SELECT m.id,m.channel,m.sender_name,m.sender_contact,m.kind,m.body,m.order_id,m.status,to_char(m.created_at,'YYYY-MM-DD HH24:MI') AS at FROM channel_messages m WHERE m.kind<>'reply' ORDER BY m.id DESC LIMIT 100");
    out(rows.map(r => ({ ...r, id: +r.id, order_id: r.order_id === null ? null : +r.order_id })));
  },

  async a_ch_msg_order(c) { // turn an inbox message into an order (or re-read it after the catalogue changed)
    post(c); await admin(c);
    const m = await c.one('SELECT * FROM channel_messages WHERE id=?', [int(c.in.id)]); if (!m) out({ error: 'Unknown message.' }, 404);
    if (m.order_id) out({ order_id: +m.order_id });
    const p = parseOrder(m.body, await loadProducts(c));
    const r = await makeOrder(c, { channel: m.channel, name: m.sender_name, phone: p.phone, key: m.sender_id || m.sender_contact, email: isEmail(m.sender_contact) ? m.sender_contact : '', address: p.address, text: m.body, items: p.items, free: p.free, note: 'Made from the inbox by staff' });
    await c.run("UPDATE channel_messages SET status='order',order_id=? WHERE id=?", [r.order_id, m.id]);
    out({ order_id: r.order_id });
  },
  async a_ch_msg_dismiss(c) { post(c); await admin(c); await c.run("UPDATE channel_messages SET status='seen' WHERE id=?", [int(c.in.id)]); out({ ok: true }); },

  // paste a message from any channel (Jiji chat, a phone call, a screenshot you typed out ...) or simulate one to test the set-up
  async a_ch_manual(c) {
    post(c); await admin(c);
    const ch = String(c.in.channel || ''); if (!CHANNELS[ch] || ch === 'website') out({ error: 'Choose a channel.' }, 422);
    const body = String(c.in.text || '').trim(); if (body.length < 2) out({ error: 'Paste the customer’s message.' }, 422);
    const r = await ingest(c, { channel: ch, ext_id: '', sender_id: digits(c.in.phone) || cutText(c.in.name, 60), sender_name: cutText(c.in.name, 80), sender_contact: cutText(c.in.contact || (digits(c.in.phone) ? '+' + digits(c.in.phone) : ''), 120), phone: cutText(c.in.phone, 40), kind: 'message', body, force: true });
    out({ ok: true, ...r });
  },

  async a_ch_sync(c) {
    post(c); await admin(c);
    const s = snapshot(c), res = {};
    for (const [name, f, a] of [['EMAIL', fetchEmails, async d => { const r = await applyEmails(c, d, s.IMAP_USER); return `${r.seen} new mail(s), ${r.made} order(s)`; }], ['POSTS', fetchPosts, async d => `${await applyPosts(c, d)} new post(s)`], ['JUMIA', fetchJumia, async d => `${await applyJumia(c, d)} new order(s)`]]) {
      try { const d = await f(s); if (d === null) { res[name] = 'not set up'; continue; } res[name] = await a(d); await status(c, name, 'OK · ' + res[name]); }
      catch (e) { res[name] = 'Error: ' + e.message; await status(c, name, res[name]); }
    }
    out({ ok: true, result: res });
  },

  async a_ch_posts(c) {
    await admin(c);
    out(await c.all("SELECT cp.id,cp.channel,cp.permalink,cp.caption,cp.media_url,cp.product_id,cp.visible,p.name AS product_name,substr(COALESCE(cp.posted_at,cp.created_at),1,10) AS at FROM channel_posts cp LEFT JOIN products p ON p.id=cp.product_id ORDER BY COALESCE(cp.posted_at,cp.created_at) DESC,cp.id DESC LIMIT 100"));
  },
  async a_ch_post_link(c) {
    post(c); await admin(c);
    const pid = int(c.in.product_id) || null;
    if (pid && (await c.val('SELECT 1 FROM products WHERE id=?', [pid])) === null) out({ error: 'Unknown product.' }, 404);
    await c.run('UPDATE channel_posts SET product_id=?,visible=? WHERE id=?', [pid, c.in.visible === false ? false : true, int(c.in.id)]); out({ ok: true });
  },

  // post a product to Facebook / Instagram, and get ready-to-paste text for WhatsApp status and Jiji
  async a_ch_publish(c) {
    post(c); await admin(c);
    const p = await c.one('SELECT id,name,descr,price,image,stock FROM products WHERE id=?', [int(c.in.product_id)]); if (!p) out({ error: 'Choose a product.' }, 404);
    const b = baseUrl(c), want = Array.isArray(c.in.channels) ? c.in.channels : [], wa = digits(chCfg(c, 'WA_NUMBER'));
    const link = src => `${b}/social.html?p=${p.id}&src=${src}`;
    const text = src => `${p.name}\n${money(c, p.price)}${p.stock > 0 ? '' : ' (out of stock)'}\n${p.descr ? p.descr + '\n' : ''}\nHow to order:\n• Reply here / comment ORDER (add the quantity)\n` + (wa ? `• WhatsApp +${wa}\n` : '') + `• Order online: ${link(src)}`;
    const result = { texts: { whatsapp: text('whatsapp'), jiji: text('jiji'), email: text('email') } };
    const img = p.image ? (/^https?:/.test(p.image) ? p.image : `${b}/${String(p.image).replace(/^\//, '')}`) : '';
    const cap = cutText(c.in.caption, 2000);
    const v = graph(c), tok = chCfg(c, 'META_PAGE_TOKEN');
    for (const ch of want) {
      try {
        if (!tok) throw new Error('Add the Facebook / Instagram access token in Channels first.');
        if (!img) throw new Error('This product has no photo to post.');
        if (ch === 'facebook') {
          if (!chCfg(c, 'FB_PAGE_ID')) throw new Error('Add the Facebook Page id first.');
          const j = await postJson(`${v}/${chCfg(c, 'FB_PAGE_ID')}/photos`, { url: img, caption: cap || text('facebook'), access_token: tok });
          await c.run('INSERT INTO channel_posts(channel,ext_id,caption,media_url,product_id,posted_at,permalink) VALUES(?,?,?,?,?,?,?)', ['facebook', String(j.post_id || j.id), cap || text('facebook'), img, p.id, new Date().toISOString().slice(0, 19).replace('T', ' '), 'https://facebook.com/' + (j.post_id || j.id)]);
          result.facebook = 'Posted.';
        } else if (ch === 'instagram') {
          if (!chCfg(c, 'IG_USER_ID')) throw new Error('Add the Instagram account id first.');
          const cr = await postJson(`${v}/${chCfg(c, 'IG_USER_ID')}/media`, { image_url: img, caption: cap || text('instagram'), access_token: tok });
          const pub = await postJson(`${v}/${chCfg(c, 'IG_USER_ID')}/media_publish`, { creation_id: cr.id, access_token: tok });
          await c.run('INSERT INTO channel_posts(channel,ext_id,caption,media_url,product_id,posted_at) VALUES(?,?,?,?,?,?)', ['instagram', String(pub.id), cap || text('instagram'), img, p.id, new Date().toISOString().slice(0, 19).replace('T', ' ')]);
          result.instagram = 'Posted.';
        }
      } catch (e) { result[ch] = 'Not posted: ' + e.message; }
    }
    out(result);
  },
};
