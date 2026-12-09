// Paid order -> sale, automatically.
// One sale (idem_key "order-<id>") always mirrors its order:
//   order paid and not cancelled  -> an active sale with the same lines, total and a payment row
//   payment taken back / order cancelled / order deleted -> that sale is cancelled (and shows as cancelled in reports)
// The function is idempotent: calling it again with nothing changed writes nothing, so it can be called from every place that touches an order.
// Stock is NOT deducted again: an online order already took its stock at checkout. The sale lines remember that (stock_taken) so a later return can restock them.
import { cfg, num, mbSub, nfAdd, nfMoney, tillNo } from '../core.mjs';

const cents = v => Math.round(num(v) * 100);
const dmoney = c => (c / 100).toFixed(2);
const prefix = c => String(cfg(c, 'SALE_PREFIX', 'RCT-')).replace(/[^A-Za-z0-9-]/g, '') || 'RCT-';
const key = oid => 'order-' + oid;
const METHODS = ['M-Pesa', 'Cash', 'Bank transfer', 'Card'];

function methodFor(c, o, asked) {
  if (METHODS.includes(asked)) return asked;
  if (String(o.payment) === 'M-Pesa') return 'M-Pesa';
  return tillNo(c) !== '' ? 'M-Pesa' : 'Cash'; // the till number is what customers are told to pay to
}
const sig = rows => rows.map(r => `${r.product_id ?? 0}:${+r.qty}:${cents(r.unit_price)}`).sort().join('|');

// opts: { by: user id who confirmed it, method, ref, deleted, keepStock }
export async function orderSaleSync(c, oid, opts = {}) {
  const o = await c.one('SELECT id,user_id,total,status,name,phone,payment,assigned_to,paid_by,paid_at IS NOT NULL AS paid FROM orders WHERE id=?', [oid]);
  const sale = await c.one('SELECT id,receipt_no,status,total,returned,paid,method FROM sales WHERE idem_key=?', [key(oid)]);
  const want = !!o && !opts.deleted && !!o.paid && o.status !== 'cancelled';

  if (!want) {
    if (!sale || sale.status === 'cancelled') return null;
    const why = opts.deleted ? 'Order #' + oid + ' was deleted' : (o && o.status === 'cancelled' ? 'Order #' + oid + ' was cancelled' : 'Payment for order #' + oid + ' was taken back');
    const stockBack = (opts.deleted && !opts.keepStock) || (o && o.status === 'cancelled'); // those paths already put the stock back
    await c.tx(async () => {
      await c.run("UPDATE sales SET status='cancelled',returned=total,paid=0,cancel_reason=? WHERE id=?", [mbSub(why, 0, 300), sale.id]);
      await c.run('UPDATE sale_items SET returned_qty=qty,returned_net=net,restocked=' + (stockBack ? 'stock_taken' : '0') + ' WHERE sale_id=?', [sale.id]);
      await c.run('INSERT INTO sale_audit(sale_id,user_id,action,detail) VALUES(?,?,?,?)', [sale.id, opts.by || null, 'cancelled', mbSub('Automatic: ' + why, 0, 500)]);
    });
    await nfAdd(c, 'staff', null, 'sale_cancel', 'Sale ' + sale.receipt_no + ' cancelled', why, 'tab:sl');
    return { cancelled: sale.id };
  }

  const items = await c.all('SELECT i.product_id,i.name,i.qty,i.unit_price,COALESCE(p.sku,\'\') AS sku FROM order_items i LEFT JOIN products p ON p.id=i.product_id WHERE i.order_id=? ORDER BY i.id', [oid]);
  if (!items.length) return null;
  const totalC = cents(o.total), method = methodFor(c, o, opts.method), by = opts.by || (o.paid_by !== null ? +o.paid_by : null) || (o.assigned_to !== null ? +o.assigned_to : null);

  const put = async sid => {
    for (const r of items) {
      const g = cents(r.unit_price) * +r.qty;
      await c.run('INSERT INTO sale_items(sale_id,product_id,name,sku,unit_price,qty,discount,net,stock_taken) VALUES(?,?,?,?,?,?,?,?,?)',
        [sid, r.product_id, r.name, r.sku, dmoney(cents(r.unit_price)), +r.qty, '0.00', dmoney(g), r.product_id === null ? 0 : +r.qty]);
    }
    await c.run('INSERT INTO sale_payments(sale_id,amount,method,reference,user_id) VALUES(?,?,?,?,?)', [sid, dmoney(totalC), method, mbSub(opts.ref || '', 0, 80), by]);
  };

  if (!sale) {
    let sid, no;
    await c.tx(async () => {
      no = prefix(c) + String(+(await c.val('SELECT COALESCE(MAX(id),0)+1 FROM sales'))).padStart(6, '0');
      await c.run('INSERT INTO sales(receipt_no,idem_key,cashier_id,customer_name,customer_phone,subtotal,discount,tax_rate,tax,total,paid,method,note,oversold) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [no, key(oid), by, mbSub(o.name, 0, 120), mbSub(o.phone, 0, 40), dmoney(totalC), '0.00', '0.00', '0.00', dmoney(totalC), dmoney(totalC), method, 'Online order #' + oid, 0]);
      sid = +(await c.val('SELECT last_insert_rowid()'));
      await put(sid);
      await c.run('INSERT INTO sale_audit(sale_id,user_id,action,detail) VALUES(?,?,?,?)', [sid, by, 'created', mbSub(`${no}: recorded automatically from paid online order #${oid}, total ${dmoney(totalC)} by ${method}` + (opts.ref ? ` (${opts.ref})` : ''), 0, 500)]);
    });
    await nfAdd(c, 'staff', null, 'sale_new', 'Sale ' + no + ' recorded', 'Order #' + oid + ' · ' + nfMoney(c, o.total) + ' · ' + method, 'tab:sl');
    return { created: sid, receipt_no: no };
  }

  // The sale exists. Bring it back / up to date only while no admin return has touched it.
  if (cents(sale.returned) > 0 && sale.status !== 'cancelled') return null;
  const have = await c.all('SELECT product_id,qty,unit_price FROM sale_items WHERE sale_id=?', [sale.id]);
  if (sale.status === 'completed' && cents(sale.total) === totalC && sig(have) === sig(items)) return null; // already in step: write nothing
  await c.tx(async () => {
    await c.run('DELETE FROM sale_items WHERE sale_id=?', [sale.id]);
    await c.run('DELETE FROM sale_payments WHERE sale_id=?', [sale.id]);
    await c.run("UPDATE sales SET status='completed',cancel_reason='',returned=0,subtotal=?,total=?,paid=?,method=?,customer_name=?,customer_phone=? WHERE id=?",
      [dmoney(totalC), dmoney(totalC), dmoney(totalC), method, mbSub(o.name, 0, 120), mbSub(o.phone, 0, 40), sale.id]);
    await put(sale.id);
    await c.run('INSERT INTO sale_audit(sale_id,user_id,action,detail) VALUES(?,?,?,?)', [sale.id, by, sale.status === 'cancelled' ? 'reinstated' : 'updated', mbSub(`Automatic: order #${oid} is paid again / was edited. Total ${dmoney(totalC)} by ${method}`, 0, 500)]);
  });
  await nfAdd(c, 'staff', null, 'sale_new', 'Sale ' + sale.receipt_no + (sale.status === 'cancelled' ? ' reinstated' : ' updated'), 'Order #' + oid + ' · ' + nfMoney(c, o.total), 'tab:sl');
  return { updated: sale.id };
}

// Never lets a problem with the sale record break taking a payment.
export async function safeSync(c, oid, opts) {
  try { return await orderSaleSync(c, oid, opts); }
  catch (e) { console.error('auto-sale for order #' + oid + ' failed:', e.message); return null; }
}

// Paid orders that have no sale yet (orders paid before this feature existed). Cheap when there is nothing to do.
export async function syncPaidOrders(c, max = 40) {
  try {
    const ids = await c.all("SELECT o.id FROM orders o WHERE o.paid_at IS NOT NULL AND o.status<>'cancelled' AND NOT EXISTS(SELECT 1 FROM sales s WHERE s.idem_key='order-'||o.id) ORDER BY o.id LIMIT " + (+max || 40));
    for (const r of ids) await orderSaleSync(c, +r.id);
  } catch (e) { console.error('sync paid orders:', e.message); }
}
