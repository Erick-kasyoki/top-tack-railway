// Orders that arrive on WhatsApp, Facebook, Instagram or email become real orders in the system.
//   * Staff can capture one by hand (a_order_create) or turn an incoming message into an order from the Inbox.
//   * Meta (WhatsApp Cloud API, Facebook Messenger, Instagram DMs) call hook_meta; email is pushed to hook_email.
//   * A message that clearly names products and a quantity becomes a PENDING order straight away (stock is held, staff confirm it
//     like any other order). Anything unclear lands in the Inbox for staff to turn into an order.
// Secrets come from Railway variables (META_VERIFY_TOKEN, META_APP_SECRET, EMAIL_HOOK_SECRET). See README-CHANNELS.md.
import crypto from 'node:crypto';
import { out, rawOut, post, str, int, num, mbSub, money2, staff, admin, uid, mv, nfAdd, nfMoney, notifyOrder, later, throttle, failTry } from '../core.mjs';

const env = (k, d = '') => String(process.env[k] ?? d).trim();
export const CHANNELS = { whatsapp: 'WhatsApp', facebook: 'Facebook', instagram: 'Instagram', email: 'Email', phone: 'Phone call', jiji: 'Jiji', jumia: 'Jumia' };
const POST_CH = ['instagram', 'facebook', 'whatsapp', 'jiji', 'jumia', 'email'];
const okUrl = u => u === '' || /^https:\/\/[^\s"'<>]+$/i.test(u);
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };

// The orders table needs a customer. People who order through a chat get a customer record (no password, so it cannot be signed into).
async function customerFor(c, channel, sender, name, phone) {
  const ph = String(phone || '').trim();
  if (ph.replace(/\D/g, '').length >= 7) {
    const u = await c.val("SELECT id FROM users WHERE role='customer' AND phone=? ORDER BY id LIMIT 1", [ph]);
    if (u !== null) return +u;
  }
  const key = crypto.createHash('sha1').update(channel + '|' + (sender || ph || name)).digest('hex').slice(0, 16);
  const email = `${channel}-${key}@orders.invalid`;
  const u = await c.val('SELECT id FROM users WHERE email=?', [email]);
  if (u !== null) return +u;
  return +(await c.val("INSERT INTO users(email,name,phone,password_hash,role) VALUES(?,?,?,'','customer') RETURNING id", [email, mbSub(name || CHANNELS[channel] + ' customer', 0, 120), mbSub(ph, 0, 40)]));
}

// Creates the order the same way the website checkout does: stock is taken, the sale is recorded, staff are notified.
export async function placeOrder(c, o) {
  const want = new Map();
  for (const it of o.items || []) { const id = int(it.product_id), q = int(it.qty); if (!id || q < 1 || q > 10000) out({ error: 'Check the products and quantities.' }, 422); want.set(id, (want.get(id) || 0) + q); }
  if (!want.size) out({ error: 'Add at least one product.' }, 422);
  const lines = [];
  for (const [id, qty] of want) {
    const p = await c.one('SELECT id,name,price FROM products WHERE id=?', [id]);
    if (!p) out({ error: 'Unknown product.' }, 422);
    lines.push({ id: +p.id, name: p.name, price: num(p.price), qty });
  }
  const total = lines.reduce((s, l) => s + l.qty * l.price, 0), label = CHANNELS[o.channel] || o.channel;
  const user = await customerFor(c, o.channel, o.sender, o.name, o.phone);
  const left = {}; let oid;
  await c.tx(async () => {
    for (const r of lines) {
      const a = await c.val('UPDATE products SET stock=stock-? WHERE id=? AND stock>=? RETURNING stock', [r.qty, r.id, r.qty]);
      if (a === null) out({ error: r.name + ' doesn’t have enough stock for that quantity.' }, 409);
      left[r.id] = +a;
    }
    oid = +(await c.val('INSERT INTO orders(user_id,total,name,phone,address,note,payment,channel) VALUES(?,?,?,?,?,?,?,?) RETURNING id',
      [user, money2(total), mbSub(o.name || label + ' customer', 0, 120), mbSub(o.phone || '', 0, 40) || '-', mbSub(o.address || 'To confirm', 0, 300), mbSub(o.note || '', 0, 500), mbSub(o.payment || 'To confirm', 0, 60), o.channel]));
    for (const r of lines) {
      await c.run('INSERT INTO order_items(order_id,product_id,name,unit_price,qty) VALUES(?,?,?,?,?)', [oid, r.id, r.name, money2(r.price), r.qty]);
      await mv(c, r.id, r.name, 'sale', -r.qty, left[r.id], r.price, oid, label + ' order #' + oid, o.by || null);
    }
  });
  await nfAdd(c, 'staff', null, 'order_new', `New ${label} order #${oid}`, `${o.name || label + ' customer'} · ${nfMoney(c, total)}`, 'tab:o');
  for (const r of lines) if ((left[r.id] ?? 1) <= 0) await nfAdd(c, 'staff', null, 'stock_out', r.name + ' is now out of stock', 'Restock it in Inventory.', 'tab:i');
  later(c, () => notifyOrder(c, oid));
  return { order_id: oid, total };
}

// ---------- reading an order out of a chat message ----------
const stem = w => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const toks = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).map(stem);
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12 };
const INTENT = /\b(order|buy|need|want|send|deliver|purchase|get me|i'?ll take|looking to get|kindly supply|supply)\b/i;
export function parseOrder(text, prods) {
  if (!INTENT.test(String(text))) return [];
  let t = ' ' + toks(text).join(' ') + ' ';
  const cand = prods.map(p => ({ p, n: toks(p.name).join(' ') })).filter(x => x.n.length >= 4).sort((a, b) => b.n.length - a.n.length);
  const found = [];
  for (const { p, n } of cand) {
    const at = t.indexOf(' ' + n + ' '); if (at < 0) continue;
    const before = t.slice(0, at).trim().split(' ').slice(-2).join(' '), after = t.slice(at + n.length + 2).trim().split(' ').slice(0, 2).join(' ');
    let q = 1, m;
    if ((m = before.match(/(?:^|\s)(\d{1,4})(?:x|pcs|pc|pairs|pair|of)?$/)) || (m = before.match(/(?:^|\s)(\d{1,4}) (?:x|pcs|pc|pairs|pair|of)$/))) q = +m[1];
    else if ((m = before.match(/(?:^|\s)(one|two|three|four|five|six|seven|eight|nine|ten|dozen)$/))) q = WORDS[m[1]];
    else if ((m = after.match(/^(?:x|qty|quantity)\s?(\d{1,4})/))) q = +m[1];
    found.push({ product_id: +p.id, qty: Math.max(1, Math.min(1000, q)), name: p.name });
    t = t.slice(0, at) + ' ' + '_ '.repeat(n.split(' ').length) + t.slice(at + n.length + 2); // that part of the message is used up
  }
  return found;
}
const phoneIn = s => { const m = String(s).replace(/[\s\-().]/g, '').match(/(?:\+?254|0)[17]\d{8}/); return m ? m[0] : ''; };

async function inboxAdd(c, m) {
  if (m.ext_id && (await c.val('SELECT id FROM inbox WHERE channel=? AND ext_id=?', [m.channel, m.ext_id])) !== null) return null; // the sender's app retried: already have it
  return +(await c.val('INSERT INTO inbox(channel,ext_id,sender,sender_name,phone,subject,body) VALUES(?,?,?,?,?,?,?) RETURNING id',
    [m.channel, m.ext_id || '', mbSub(m.sender || '', 0, 200), mbSub(m.sender_name || '', 0, 120), mbSub(m.phone || '', 0, 40), mbSub(m.subject || '', 0, 200), mbSub(m.body || '', 0, 4000)]));
}
// Files an incoming message; when it clearly is an order, the order is created too.
export async function capture(c, m) {
  const id = await inboxAdd(c, m); if (id === null) return;
  const label = CHANNELS[m.channel], text = [m.subject, m.body].filter(Boolean).join(' ');
  const items = parseOrder(text, await c.all('SELECT id,name FROM products'));
  if (items.length) {
    try {
      const phone = m.phone || phoneIn(text);
      const r = await placeOrder(c, { channel: m.channel, sender: m.sender, name: m.sender_name, phone, items,
        note: mbSub(`Captured from ${label}${m.sender ? ' (' + m.sender + ')' : ''}. Check it with the customer. Message: ${text.replace(/\s+/g, ' ')}`, 0, 500) });
      await c.run("UPDATE inbox SET order_id=?,status='ordered' WHERE id=?", [r.order_id, id]);
      return;
    } catch (e) { if (!(e && e.message === 'out')) console.error('auto order failed:', e); } // e.g. out of stock: leave it for staff
  }
  await nfAdd(c, 'staff', null, 'inbox_new', `New ${label} message`, mbSub((m.sender_name || m.sender || '') + ': ' + text.replace(/\s+/g, ' '), 0, 120), 'tab:o');
}

export const routes = {
  // ---------- the posts customers see when they open our Instagram / Facebook / WhatsApp / Jiji panel ----------
  async posts(c) {
    const r = await c.all(`SELECT p.id,p.channel,p.caption,p.image,p.url,p.product_id,pr.name AS pname,pr.price::float8 AS price,pr.stock,pr.image AS pimage,pr.emoji
      FROM posts p LEFT JOIN products pr ON pr.id=p.product_id WHERE p.active ORDER BY p.id DESC LIMIT 60`);
    out(r.map(x => ({ id: +x.id, channel: x.channel, caption: x.caption, url: x.url, image: x.image || x.pimage || '', emoji: x.emoji || '📦', product_id: x.product_id === null ? null : +x.product_id, name: x.pname, price: x.price, stock: x.stock === null ? 0 : +x.stock })));
  },
  // A customer orders from a post. No account needed; the order appears in Admin > Orders as "via <channel>".
  async quick_order(c) {
    post(c);
    if (str(c, 'website') !== '') out({ ok: true }); // hidden trap field: only robots fill it
    await throttle(c, 'qo:' + c.ip, 12); await failTry(c, 'qo:' + c.ip);
    const channel = POST_CH.includes(str(c, 'channel')) ? str(c, 'channel') : 'whatsapp';
    const name = str(c, 'name'), phone = str(c, 'phone'), address = str(c, 'address');
    if (name === '' || phone.replace(/\D/g, '').length < 7 || address === '') out({ error: 'Enter your name, phone number and delivery address.' }, 422);
    const pid = int(c.in.product_id), qty = Math.max(1, Math.min(999, int(c.in.qty) || 1));
    const p = await c.one('SELECT name FROM products WHERE id=?', [pid]); if (!p) out({ error: 'That product is no longer available.' }, 404);
    const post_ = int(c.in.post_id) ? await c.val('SELECT caption FROM posts WHERE id=?', [int(c.in.post_id)]) : null;
    const r = await placeOrder(c, { channel, sender: phone, name, phone, address, items: [{ product_id: pid, qty }],
      note: mbSub(post_ ? `Ordered from our ${CHANNELS[channel]} post: ${String(post_).replace(/\s+/g, ' ')}` : `Ordered through our ${CHANNELS[channel]} button on the website`, 0, 500) });
    out({ order_id: r.order_id, total: r.total });
  },
  async a_posts(c) {
    await admin(c);
    out(await c.all('SELECT p.id,p.channel,p.caption,p.image,p.url,p.product_id,p.active,pr.name AS pname FROM posts p LEFT JOIN products pr ON pr.id=p.product_id ORDER BY p.id DESC LIMIT 200'));
  },
  async a_post_save(c) {
    post(c); await admin(c);
    const id = int(c.in.id), channel = str(c, 'channel'), url = str(c, 'url'), image = str(c, 'image'), pid = int(c.in.product_id);
    if (!POST_CH.includes(channel)) out({ error: 'Choose Instagram, Facebook, WhatsApp, Jiji, Jumia or Email.' }, 422);
    if (!okUrl(url)) out({ error: 'The link to the original post must start with https://' }, 422);
    if (image !== '' && !/^(https:\/\/[^\s"'<>]+|img\/[\w\-./]+)$/i.test(image)) out({ error: 'The picture must be an https:// link or a file in the img folder.' }, 422);
    if (pid && (await c.val('SELECT id FROM products WHERE id=?', [pid])) === null) out({ error: 'Unknown product.' }, 422);
    const caption = mbSub(str(c, 'caption'), 0, 600), act = c.in.active === false || c.in.active === 0 || c.in.active === '0' ? 0 : 1;
    if (caption === '' && !pid) out({ error: 'Write a caption or pick a product.' }, 422);
    if (id) await c.run('UPDATE posts SET channel=?,caption=?,image=?,url=?,product_id=?,active=? WHERE id=?', [channel, caption, image, url, pid || null, act, id]);
    else await c.run('INSERT INTO posts(channel,caption,image,url,product_id,active) VALUES(?,?,?,?,?,?)', [channel, caption, image, url, pid || null, act]);
    out({ ok: true });
  },
  async a_post_delete(c) {
    post(c); await admin(c);
    await c.run('DELETE FROM posts WHERE id=?', [int(c.in.id)]);
    out({ ok: true });
  },

  // ---------- staff: capture an order by hand (optionally from an Inbox message) ----------
  async a_order_create(c) {
    post(c); await staff(c);
    const I = c.in, channel = str(c, 'channel');
    if (!CHANNELS[channel]) out({ error: 'Choose where the order came from.' }, 422);
    if (str(c, 'name') === '') out({ error: 'Enter the customer’s name.' }, 422);
    const me = await uid(c);
    const r = await placeOrder(c, { channel, name: str(c, 'name'), phone: str(c, 'phone'), address: str(c, 'address'), note: str(c, 'note'), payment: str(c, 'payment'), items: Array.isArray(I.items) ? I.items : [], by: me, sender: str(c, 'phone') });
    const iid = int(I.inbox_id); if (iid) await c.run("UPDATE inbox SET order_id=?,status='ordered' WHERE id=?", [r.order_id, iid]);
    out(r);
  },
  async a_inbox(c) {
    await staff(c);
    out(await c.all("SELECT id,channel,sender,sender_name,phone,subject,body,to_char(created_at,'YYYY-MM-DD HH24:MI') AS at FROM inbox WHERE status='new' ORDER BY id DESC LIMIT 100"));
  },
  async a_inbox_done(c) {
    post(c); await staff(c);
    await c.run("UPDATE inbox SET status='done' WHERE id=? AND status='new'", [int(c.in.id)]);
    out({ ok: true });
  },

  // ---------- Meta: WhatsApp Cloud API, Facebook Messenger, Instagram DMs ----------
  async hook_meta(c) {
    const token = env('META_VERIFY_TOKEN'), secret = env('META_APP_SECRET');
    if (c.method === 'GET') { // Meta checks the address once when you save the webhook
      if (token && c.get('hub.mode') === 'subscribe' && safeEq(c.get('hub.verify_token'), token)) rawOut(c.get('hub.challenge'), { 'Content-Type': 'text/plain' });
      out({ error: 'Rejected' }, 403);
    }
    if (c.method !== 'POST') out({ error: 'POST required' }, 405);
    if (!secret) out({ error: 'META_APP_SECRET is not set.' }, 503);
    const want = 'sha256=' + crypto.createHmac('sha256', secret).update(c.rawBody || '').digest('hex');
    if (!safeEq(c.req.headers.get('x-hub-signature-256') || '', want)) out({ error: 'Bad signature' }, 403);
    const B = c.in, msgs = [];
    if (B.object === 'whatsapp_business_account') {
      for (const en of B.entry || []) for (const ch of en.changes || []) {
        const v = ch.value || {}, names = {};
        for (const k of v.contacts || []) names[k.wa_id] = k.profile?.name || '';
        for (const m of v.messages || []) msgs.push({ channel: 'whatsapp', ext_id: m.id, sender: m.from, sender_name: names[m.from] || '', phone: '+' + m.from, body: m.text?.body || m.button?.text || m.interactive?.button_reply?.title || `[${m.type || 'message'}]` });
      }
    } else if (B.object === 'page' || B.object === 'instagram') {
      const channel = B.object === 'page' ? 'facebook' : 'instagram';
      for (const en of B.entry || []) for (const ev of en.messaging || []) {
        if (!ev.message || ev.message.is_echo) continue;
        msgs.push({ channel, ext_id: ev.message.mid, sender: String(ev.sender?.id || ''), sender_name: '', phone: '', body: ev.message.text || '[attachment]' });
      }
    }
    for (const m of msgs.slice(0, 50)) { try { await capture(c, m); } catch (e) { console.error('meta message failed:', e); } }
    out({ ok: true }); // always 200, or Meta keeps retrying
  },

  // ---------- email: any service that can POST JSON ({from, name, subject, text}) works. See README-CHANNELS.md ----------
  async hook_email(c) {
    const secret = env('EMAIL_HOOK_SECRET');
    if (!secret || !safeEq(c.get('k'), secret)) out({ error: 'Rejected' }, 403);
    if (c.method !== 'POST') out({ error: 'POST required' }, 405);
    const I = c.in, from = String(I.from ?? '').trim();
    if (from === '' && String(I.text ?? '').trim() === '') out({ error: 'Empty message.' }, 422);
    await capture(c, { channel: 'email', ext_id: String(I.message_id ?? '').slice(0, 200), sender: mbSub(from, 0, 200), sender_name: mbSub(String(I.name ?? '').trim() || from.replace(/<.*>/, '').trim(), 0, 120),
      subject: String(I.subject ?? ''), body: String(I.text ?? '') });
    out({ ok: true });
  },
};
