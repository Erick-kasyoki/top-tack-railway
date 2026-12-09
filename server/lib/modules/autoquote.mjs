// Automatic quotations: every confirmed order and every recorded sale gets a quotation that appears in the Quotations tab by itself.
//   order confirmed (or dispatched / delivered)  -> quotation "Quotation for order #<id>", status accepted
//   sale recorded in the shop (POS)              -> quotation "Quotation for sale <receipt>", status accepted
//   order cancelled / sale cancelled             -> that quotation is voided
//   order edited after confirmation              -> the quotation lines and totals follow the order
// The quotation is found again by its notes text (the same text the manual "Quotation for sale" button uses), so nothing is ever created twice
// and no database change is needed. Every entry point is safe to call repeatedly and never throws: a problem here must not break an order or a sale.
import { cfg, num, mbSub, todayStr, nfAdd, nfMoney } from '../core.mjs';
import { addDays } from '../helpers.mjs';
import { qtCreate, qtTerms } from './quotes.mjs';
import { docItems } from './invoices.mjs';

const cents = v => Math.round(num(v) * 100);
const noteOrder = id => 'Quotation for order #' + id;
const noteSale = no => 'Quotation for sale ' + no;
const sig = items => items.map(i => `${i.description}:${+i.qty}:${cents(i.unit_price)}`).join('|');

// Creates the quotation if missing, keeps it in step with the document if it exists, voids it when the document is cancelled.
async function put(c, note, doc, by) {
  const q = await c.one('SELECT id,number,status,invoice_id,total FROM quotations WHERE notes=? ORDER BY id LIMIT 1', [note]);
  if (doc.cancelled) {
    if (q && q.status !== 'void' && q.invoice_id === null) await c.run("UPDATE quotations SET status='void',updated_at=now() WHERE id=?", [q.id]);
    return null;
  }
  if (!doc.items.length) return null;
  if (!q) {
    const today = todayStr(c), days = Math.max(1, +cfg(c, 'QUOTE_VALID_DAYS', 30) || 30);
    let made;
    await c.tx(async () => {
      made = await qtCreate(c, { ...doc.head, subject: note, issue_date: today, valid_until: addDays(today, days), notes: note, terms: qtTerms(c),
        discount: doc.discount, subtotal: doc.subtotal, tax: doc.tax, total: doc.total, tax_rate: doc.tax_rate, items: doc.items }, 'accepted', by || null);
      await c.run('UPDATE quotations SET responded_at=now() WHERE id=?', [made.id]);
    });
    await nfAdd(c, 'staff', null, 'quote_new', 'Quotation ' + made.number + ' created automatically', doc.head.customer_name + ' · ' + nfMoney(c, doc.total / 100), 'tab:q');
    return made;
  }
  // already there: follow later edits unless it has become an invoice or was voided by hand
  if (q.invoice_id !== null || q.status === 'void') return q;
  const old = (await c.all('SELECT description,qty,unit_price FROM quotation_items WHERE quotation_id=? ORDER BY position,id', [q.id])).map(i => ({ description: i.description, qty: +i.qty, unit_price: +i.unit_price }));
  if (cents(q.total) !== doc.total || sig(old) !== sig(doc.items)) await c.tx(async () => {
    await c.run('UPDATE quotations SET customer_name=?,customer_phone=?,customer_address=?,tax_rate=?,discount=?,subtotal=?,tax=?,total=?,updated_at=now() WHERE id=?',
      [doc.head.customer_name, doc.head.customer_phone, doc.head.customer_address, doc.tax_rate, (doc.discount / 100).toFixed(2), (doc.subtotal / 100).toFixed(2), (doc.tax / 100).toFixed(2), (doc.total / 100).toFixed(2), q.id]);
    await c.run('DELETE FROM quotation_items WHERE quotation_id=?', [q.id]); await docItems(c, 'quotation_items', 'quotation_id', q.id, doc.items);
  });
  return q;
}

export async function quoteForOrder(c, oid, by = null) {
  try {
    const o = await c.one('SELECT o.id,o.status,o.name,o.phone,o.address,o.total,u.email FROM orders o LEFT JOIN users u ON u.id=o.user_id WHERE o.id=?', [oid]);
    if (!o) return null;
    if (o.status === 'pending') return null; // only confirmed orders (or later) get a quotation
    const items = (await c.all('SELECT product_id,name,qty,unit_price FROM order_items WHERE order_id=? ORDER BY id', [oid]))
      .map(i => ({ product_id: i.product_id === null ? null : +i.product_id, description: mbSub(i.name, 0, 200), qty: +i.qty, unit_price: num(i.unit_price) }));
    const sub = items.reduce((a, i) => a + cents(i.qty * i.unit_price), 0);
    return await put(c, noteOrder(oid), { cancelled: o.status === 'cancelled', items, subtotal: sub, discount: 0, tax: 0, tax_rate: 0, total: sub,   // shop prices already include everything
      head: { customer_name: mbSub(o.name, 0, 120), customer_company: '', customer_email: o.email || '', customer_phone: mbSub(o.phone || '', 0, 40), customer_address: mbSub(o.address || '', 0, 300) } }, by);
  } catch (e) { console.error('autoquote order', oid, e); return null; }
}

// An order was deleted: its quotation must not stay behind as a live "accepted" quote for an order that no longer exists.
// Quotations already turned into an invoice are left alone (the invoice owns them now).
export async function voidOrderQuote(c, oid) {
  try {
    await c.run("UPDATE quotations SET status='void',updated_at=now() WHERE notes=? AND status<>'void' AND invoice_id IS NULL", [noteOrder(oid)]);
  } catch (e) { console.error('autoquote void order', oid, e); }
}

export async function quoteForSale(c, sid, by = null) {
  try {
    const s = await c.one('SELECT id,receipt_no,idem_key,status,customer_name,customer_phone,subtotal,discount,tax_rate,tax,total FROM sales WHERE id=?', [sid]);
    if (!s || String(s.idem_key).startsWith('order-')) return null; // a sale made from an online order is covered by that order's quotation
    const items = (await c.all('SELECT product_id,name,qty,unit_price FROM sale_items WHERE sale_id=? ORDER BY id', [sid]))
      .map(i => ({ product_id: i.product_id === null ? null : +i.product_id, description: mbSub(i.name, 0, 200), qty: +i.qty, unit_price: num(i.unit_price) }));
    return await put(c, noteSale(s.receipt_no), { cancelled: s.status === 'cancelled', items, subtotal: cents(s.subtotal), discount: cents(s.discount), tax: cents(s.tax), tax_rate: num(s.tax_rate), total: cents(s.total),
      head: { customer_name: s.customer_name || 'Walk-in customer', customer_company: '', customer_email: '', customer_phone: s.customer_phone || '', customer_address: '' } }, by);
  } catch (e) { console.error('autoquote sale', sid, e); return null; }
}

// Fills in quotations for confirmed orders and sales that were made before this feature (or by any other route). Cheap when nothing is missing.
export async function quoteBackfill(c) {
  try {
    const os = await c.all("SELECT o.id FROM orders o WHERE o.status IN('confirmed','dispatched','delivered') AND NOT EXISTS(SELECT 1 FROM quotations q WHERE q.notes='Quotation for order #'||o.id) ORDER BY o.id LIMIT 100");
    for (const r of os) await quoteForOrder(c, +r.id);
    const ss = await c.all("SELECT s.id FROM sales s WHERE s.status<>'cancelled' AND s.idem_key NOT LIKE 'order-%' AND NOT EXISTS(SELECT 1 FROM quotations q WHERE q.notes='Quotation for sale '||s.receipt_no) ORDER BY s.id LIMIT 100");
    for (const r of ss) await quoteForSale(c, +r.id);
  } catch (e) { console.error('autoquote backfill', e); }
}
