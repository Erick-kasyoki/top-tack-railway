// Public, branded invoice and quotation pages: port of app/invoice.php and app/quote.php. Opened with the private link /invoice.php?t=TOKEN or /quote.php?t=TOKEN.
// Add &print=1 to open the print dialog straight away (choose "Save as PDF" as the printer).
import { cfg } from './core.mjs';
import { invLoad } from './modules/invoices.mjs';
import { qtLoad } from './modules/quotes.mjs';
import { nf } from './helpers.mjs';

const CSS = String.raw`*{box-sizing:border-box}
body{margin:0;background:#eef0f3;color:var(--tx);font:13px/1.45 "Segoe UI",system-ui,-apple-system,Roboto,Helvetica,Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bar{max-width:820px;margin:16px auto 0;padding:0 16px;display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap}
.bar button,.bar a{border:0;border-radius:999px;padding:10px 20px;font:inherit;font-weight:700;background:var(--brand);color:var(--on);cursor:pointer;text-decoration:none}
.bar a.alt{background:#fff;color:#222;border:1px solid var(--bd)}
.sheet{position:relative;max-width:820px;margin:16px auto;background:#fff;box-shadow:0 2px 14px rgba(0,0,0,.12);padding:34px 38px 26px;overflow:hidden}
.hd{display:flex;justify-content:space-between;gap:24px;align-items:flex-start}
.co img{max-height:70px;max-width:210px;display:block;margin-bottom:10px}
.co h1{margin:0 0 4px;font-size:16px;font-weight:800;letter-spacing:.2px}
.co p{margin:0;font-size:13px;line-height:1.55}
.rt{flex:0 0 300px;max-width:100%;text-align:right}
.ttl{margin:0 0 12px;font:italic 700 36px/1 Georgia,"Times New Roman",serif;color:var(--brand);letter-spacing:.5px}
.meta{width:100%;border-collapse:collapse;text-align:left}
.meta th{background:var(--brand);color:var(--on);padding:8px 12px;font-size:14px;font-weight:600;letter-spacing:0}
.meta td{background:#f1f2f4;padding:8px 12px;font-size:14px;border:0}
.sub2{margin:10px 0 0;font-weight:700;color:var(--brand)}
.refl{margin:2px 0 0;color:var(--mu)}
.cust{margin:22px 0 8px}
.cust h2{margin:0 0 2px;font-size:14px;font-weight:700}
.cust p{margin:0;white-space:pre-line;font-size:14px}
.subj{font-size:15px;font-weight:700;margin:6px 0 10px}
.ow{margin-top:10px}
table.it{width:100%;border-collapse:collapse}
.it th{padding:8px 8px;font-size:12px;font-weight:700;text-align:left;border-top:1px solid var(--bd);border-bottom:2px solid var(--brand)}
.it td{padding:8px;border-bottom:1px solid var(--bd);vertical-align:top;font-size:13px}
.it .n{text-align:right;white-space:nowrap}
.it td:nth-child(2),.it th:nth-child(2){min-width:170px}
.it tr.gt td{background:var(--soft);font-weight:800;border-bottom:0;border-top:2px solid var(--brand)}
.low{display:flex;flex-wrap:wrap;justify-content:space-between;gap:20px 30px;margin-top:14px;align-items:flex-start}
.lw{flex:1 1 300px;min-width:0}
.sec{margin-top:16px}.sec:first-child{margin-top:0}
.sec h2{margin:0 0 4px;font-size:12px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;color:var(--brand)}
.sec p{margin:0;white-space:pre-line}
.tot{flex:0 0 min(320px,100%);margin-left:auto}
.tot div{display:flex;justify-content:space-between;gap:16px;padding:6px 10px;border-bottom:1px solid var(--bd)}
.tot div:nth-child(odd){background:#f6f7f8}
.tot .g{font-weight:800;font-size:15px;background:var(--brand)!important;color:var(--on);border:0;margin-top:4px}
.tot .due{font-weight:800;border-top:2px solid var(--brand)}
.stamp{display:inline-block;margin:14px 0 0;transform:rotate(-8deg);border:4px solid #999;color:#999;font-weight:900;font-size:28px;letter-spacing:3px;padding:2px 16px;border-radius:8px;opacity:.6;white-space:nowrap}
.stamp.ok{border-color:#1b8a3a;color:#1b8a3a}.stamp.bad{border-color:#c4161c;color:#c4161c}
.pn{margin:6px 0 0;color:var(--brand);font-style:italic}
.ans{margin-top:22px;padding:16px;border:2px dashed var(--brand);border-radius:10px;text-align:center}
.ans p{margin:0 0 10px;font-weight:600}.ans button{border:0;border-radius:999px;padding:11px 24px;font:inherit;font-weight:800;cursor:pointer;margin:4px}
.ans .yes{background:#1b8a3a;color:#fff}.ans .no{background:#fff;color:#c4161c;border:1px solid #c4161c}.ans .msg{margin-top:8px;font-weight:700}
.sig{display:flex;flex-wrap:wrap;gap:18px 26px;margin-top:46px}
.sig .ca{flex:1 0 100%;font-size:11px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;margin-bottom:-6px}
.sig span{flex:1 1 120px;border-top:1px dashed #555;padding-top:4px;font-size:12px}
.foot{margin-top:24px;padding-top:10px;border-top:1px solid var(--bd);color:var(--mu);font-size:11.5px;text-align:center}
.foot p{margin:2px 0}
@media(max-width:620px){.sheet{padding:20px 16px}.hd{flex-direction:column}.rt{flex:none;width:100%;text-align:left}.ow{overflow-x:auto}.it{min-width:560px}}
@media print{@page{size:A4;margin:10mm}body{background:#fff}.bar,.ans{display:none}.sheet{margin:0;max-width:none;box-shadow:none;padding:0}tr{break-inside:avoid}}
`;
const h = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[m]));
const dfmt = s => { const d = new Date(s + 'T12:00:00Z'); return `${d.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const qty = n => String(+Number(n).toFixed(2));
const NOT_FOUND = what => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${what} not found</title><body style="font:16px system-ui;max-width:480px;margin:15vh auto;padding:0 16px"><h1>${what} not found</h1><p>This link is not valid. Please ask us for a new one.</p>`;

function head(c, title, css) {
  let brand = String(cfg(c, 'BRAND_COLOR', '#12385f')); if (!/^#[0-9a-f]{6}$/i.test(brand)) brand = '#12385f';
  const [r, g, b] = [1, 3, 5].map(i => parseInt(brand.slice(i, i + 2), 16)), on = (0.299 * r + 0.587 * g + 0.114 * b) > 160 ? '#1a1a1a' : '#ffffff';
  let logo = String(cfg(c, 'LOGO', 'img/logo.png')); if (!/^(https?:\/\/\S+|[\w./-]+)$/.test(logo)) logo = '';
  const soft = `rgb(${r + Math.round((255 - r) * .88)},${g + Math.round((255 - g) * .88)},${b + Math.round((255 - b) * .88)})`;
  return { logo, html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<link rel="icon" type="image/png" href="img/favicon.png?v=3"><link rel="shortcut icon" href="favicon.ico?v=3"><link rel="apple-touch-icon" href="img/apple-touch-icon.png?v=3">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${h(title)} · ${h(cfg(c, 'SITE_NAME', 'Store'))}</title>
<style>
:root{--brand:${h(brand)};--on:${h(on)};--tx:#222;--mu:#666;--bd:#ddd;--soft:${h(soft)}}
${css}</style></head><body>` };
}
const logoHtml = logo => (logo ? `<img src="${h(logo)}" alt="" onerror="this.remove()">` : '');
const printJs = c => (c.get('print') ? '<script>addEventListener("load",()=>setTimeout(()=>print(),400))</script>' : '');
const itemRows = (items, m, line) => items.map(i => `<tr><td>${h(i.description)}</td><td class="n">${h(qty(i.qty))}</td><td class="n">${h(m(i.unit_price))}</td><td class="n">${h(m(line(i)))}</td></tr>`).join('\n');
const lines = (o, keys) => keys.filter(k => o[k] !== '').map(k => '\n' + h(o[k])).join('');

// Splits invoice-level discount and tax across the lines (in cents) so each row shows Gross, Discount, Net, VAT and Total and the rows add up to the totals.
const split = (amts, total) => { const sum = amts.reduce((a, b) => a + b, 0); let left = total; return amts.map((a, k) => { const v = k === amts.length - 1 ? left : (sum ? Math.round(total * a / sum) : 0); left -= v; return v; }); };
const toC = v => Math.round(Number(v) * 100);
function rows(items, disc, tax) {
  const g = items.map(i => toC(i.qty * i.unit_price)), d = split(g, toC(disc)), n = g.map((x, k) => x - d[k]), t = split(n, toC(tax));
  return items.map((i, k) => ({ i, g: g[k] / 100, d: d[k] / 100, n: n[k] / 100, t: t[k] / 100, tot: (n[k] + t[k]) / 100 }));
}
const year = () => new Date().getFullYear();   // evaluated on every request, so the copyright year rolls over by itself on 1 January
const company = c => {
  const phones = [cfg(c, 'SITE_PHONE', ''), cfg(c, 'SITE_PHONE2', '')].filter(Boolean), pin = cfg(c, 'SITE_PIN', '');
  const l = [cfg(c, 'SITE_ADDRESS', ''), pin ? 'PIN: ' + pin : '', phones.length ? 'Tel: ' + phones.join(' / ') : '', cfg(c, 'SITE_EMAIL', '') ? 'Email: ' + cfg(c, 'SITE_EMAIL', '') : ''].filter(x => x !== '');
  return { phones, html: l.map(x => h(x)).join('<br>') };
};
const copyright = c => `<div class="foot"><p>&copy; ${year()} ${h(cfg(c, 'SITE_NAME', 'Store'))}. All rights reserved.</p></div>`;

export async function invoicePage(c) {
  const t = c.get('t'), inv = /^[a-f0-9]{32}$/.test(t) ? await invLoad(c, 'x.token=?', t) : null;
  if (!inv) return [404, NOT_FOUND('Invoice')];
  const cur = cfg(c, 'CURRENCY', '$'), m = n => cur + nf(n), taxName = cfg(c, 'TAX_NAME', 'Tax'), pay = cfg(c, 'PAY_INFO', '');
  const stamp = { draft: 'DRAFT', void: 'VOID', paid: 'PAID', overdue: 'OVERDUE', partial: 'PART PAID', unpaid: '' }[inv.pstatus] ?? '';
  const stampClass = inv.pstatus === 'paid' ? 'ok' : ['overdue', 'void'].includes(inv.pstatus) ? 'bad' : '';
  const { logo, html } = head(c, 'Invoice ' + inv.number, CSS), co = company(c), rs = rows(inv.items, inv.discount, inv.tax);
  return [200, html + `
<div class="bar"><a class="alt" href="./">Back to store</a><button type="button" onclick="window.print()">Download PDF / Print</button></div>
<main class="sheet">
<div class="hd">
 <div class="co">${logoHtml(logo)}<h1>${h(cfg(c, 'SITE_NAME', 'Store'))}</h1><p>${co.html}</p></div>
 <div class="rt"><h2 class="ttl">Invoice</h2>
  <table class="meta"><tr><th>Date</th><th>Invoice No</th></tr><tr><td>${h(dfmt(inv.issue_date))}</td><td>${h(inv.number)}</td></tr></table>
  <p class="refl">Due: ${h(dfmt(inv.due_date))}${inv.order_id ? ' &nbsp;|&nbsp; Order #' + (+inv.order_id) : ''}</p>
 </div>
</div>
<div class="cust"><h2>Invoice to</h2><p><b>${h(inv.customer_name)}</b>${lines(inv, ['customer_address', 'customer_phone', 'customer_email'])}</p></div>
<div class="ow"><table class="it">
 <tr><th>Prod. No</th><th>Description</th><th class="n">Qty</th><th class="n">Unit Price</th><th class="n">${h(taxName)}</th><th class="n">Amount</th></tr>
 ${rs.map(r => `<tr><td>${r.i.product_id ? +r.i.product_id : ''}</td><td>${h(r.i.description)}</td><td class="n">${h(qty(r.i.qty))}</td><td class="n">${h(nf(r.i.unit_price))}</td><td class="n">${h(nf(r.t))}</td><td class="n">${h(nf(r.tot))}</td></tr>`).join('\n ')}
 <tr class="gt"><td colspan="5">Grand Total</td><td class="n">${h(m(inv.total))}</td></tr>
</table></div>
<div class="low">
 <div class="lw">
  ${stamp ? `<div class="stamp ${stampClass}">${h(stamp)}</div>` : ''}
  ${pay !== '' && inv.status !== 'void' && inv.balance > 0 ? `<div class="sec"><h2>How to pay</h2><p>${h(pay)}</p></div>` : ''}
  ${inv.payments.length ? `<div class="sec"><h2>Payments received</h2><table class="it">${inv.payments.map(p => `<tr><td>${h(dfmt(p.paid_on))}</td><td>${h(p.method)}${p.note !== '' ? ' · ' + h(p.note) : ''}</td><td class="n">${h(m(p.amount))}</td></tr>`).join('')}</table></div>` : ''}
  ${inv.notes !== '' ? `<div class="sec"><h2>Notes</h2><p>${h(inv.notes)}</p></div>` : ''}
 </div>
 <div class="tot">
  <div><span>Gross</span><span>${h(m(inv.subtotal))}</span></div>
  <div><span>Discount</span><span>${h(m(inv.discount))}</span></div>
  <div><span>Net (EXCL ${h(taxName)})</span><span>${h(m(inv.subtotal - inv.discount))}</span></div>
  <div><span>${h(taxName)}${inv.tax_rate > 0 ? ' (' + h(qty(inv.tax_rate)) + '%)' : ''}</span><span>${h(m(inv.tax))}</span></div>
  <div class="g"><span>Amount Payable</span><span>${h(m(inv.total))}</span></div>
  ${inv.paid > 0 ? `<div><span>Paid</span><span>${h(m(inv.paid))}</span></div>` : ''}
  ${inv.status === 'sent' || inv.status === 'draft' ? `<div class="due"><span>Balance due</span><span>${h(m(inv.balance))}</span></div>` : ''}
  <p class="pn">Price in ${h(cur.trim() || 'KES')}</p>
 </div>
</div>
<div class="sig"><span>Name</span><span>Sign</span><span>Date</span></div>
${copyright(c)}
</main>
${printJs(c)}
</body></html>`];
}

export async function quotePage(c) {
  const t = c.get('t'), q = /^[a-f0-9]{32}$/.test(t) ? await qtLoad(c, 'q.token=?', t) : null;
  if (!q) return [404, NOT_FOUND('Quotation')];
  const cur = cfg(c, 'CURRENCY', '$'), m = n => cur + nf(n), taxName = cfg(c, 'TAX_NAME', 'Tax'), qs = q.qstatus, canAnswer = qs === 'sent';
  const stamp = { request: 'REQUESTED', draft: 'DRAFT', void: 'VOID', accepted: 'ACCEPTED', declined: 'DECLINED', expired: 'EXPIRED', sent: '' }[qs] ?? '';
  const stampClass = qs === 'accepted' ? 'ok' : ['declined', 'void', 'expired'].includes(qs) ? 'bad' : '';
  const { logo, html } = head(c, 'Quotation ' + q.number, CSS), co = company(c), rs = rows(q.items, q.discount, q.tax);
  const sum = rs.reduce((a, r) => ({ g: a.g + r.g, d: a.d + r.d, n: a.n + r.n, t: a.t + r.t, tot: a.tot + r.tot }), { g: 0, d: 0, n: 0, t: 0, tot: 0 });
  return [200, html + `
<div class="bar"><a class="alt" href="./">Back to store</a><button type="button" onclick="window.print()">Download PDF / Print</button></div>
<main class="sheet">
<div class="hd">
 <div class="co">${logoHtml(logo)}<h1>${h(cfg(c, 'SITE_NAME', 'Store'))}</h1><p>${co.html}</p></div>
 <div class="rt"><h2 class="ttl">Quotation</h2>
  <table class="meta"><tr><th>Date</th><th>Quote No</th></tr><tr><td>${h(dfmt(q.issue_date))}</td><td>${h(q.number)}</td></tr></table>
  <p class="refl">Valid until: ${h(dfmt(q.valid_until))}</p>
 </div>
</div>
<div class="cust"><h2>Customer</h2><p><b>${h(q.customer_name)}</b>${lines(q, ['customer_company', 'customer_address', 'customer_phone', 'customer_email'])}</p></div>
${q.subject !== '' ? `<p class="subj">${h(q.subject)}</p>` : ''}
${!q.items.length ? `<div class="sec"><h2>Your request</h2><p>${h(q.request_text)}</p><p style="margin-top:10px;color:var(--mu)">We are preparing your quotation and will contact you shortly.</p></div>` : `
<div class="ow"><table class="it">
 <tr><th>#</th><th>Description</th><th class="n">Quantity</th><th class="n">Unit Price</th><th class="n">Gross Total</th><th class="n">Discount</th><th class="n">Net (Ex. ${h(taxName)})</th><th class="n">${h(taxName)}</th><th class="n">Total</th></tr>
 ${rs.map((r, k) => `<tr><td>${k + 1}</td><td>${h(r.i.description)}</td><td class="n">${h(qty(r.i.qty))}</td><td class="n">${h(nf(r.i.unit_price))}</td><td class="n">${h(nf(r.g))}</td><td class="n">${h(nf(r.d))}</td><td class="n">${h(nf(r.n))}</td><td class="n">${h(nf(r.t))}</td><td class="n">${h(nf(r.tot))}</td></tr>`).join('\n ')}
 <tr class="gt"><td colspan="4">Total (${h(cur.trim() || 'KES')})</td><td class="n">${h(nf(sum.g))}</td><td class="n">${h(nf(sum.d))}</td><td class="n">${h(nf(sum.n))}</td><td class="n">${h(nf(sum.t))}</td><td class="n">${h(nf(sum.tot))}</td></tr>
</table></div>
<div class="low">
 <div class="lw">
  ${stamp ? `<div class="stamp ${stampClass}">${h(stamp)}</div>` : ''}
  ${q.terms !== '' ? `<div class="sec"><h2>Terms &amp; Conditions</h2><p>${h(q.terms)}</p></div>` : ''}
  ${q.notes !== '' ? `<div class="sec"><h2>Notes</h2><p>${h(q.notes)}</p></div>` : ''}
 </div>
 <div class="tot">
  <div><span>Gross</span><span>${h(m(q.subtotal))}</span></div>
  <div><span>Discount</span><span>${h(m(q.discount))}</span></div>
  <div><span>Net (EXCL ${h(taxName)})</span><span>${h(m(q.subtotal - q.discount))}</span></div>
  <div><span>${h(taxName)}${q.tax_rate > 0 ? ' (' + h(qty(q.tax_rate)) + '%)' : ''}</span><span>${h(m(q.tax))}</span></div>
  <div class="g"><span>Amount Payable</span><span>${h(m(q.total))}</span></div>
 </div>
</div>`}
${canAnswer ? `<div class="ans" id="ans"><p>Happy with this quotation? Let us know:</p>
 <button class="yes" data-d="accepted">Accept quotation</button><button class="no" data-d="declined">Decline</button><div class="msg" id="msg"></div></div>` : ''}
<div class="sig"><div class="ca">Customer acceptance</div><span>Name</span><span>Date</span><span>Sign</span><span>Stamp</span></div>
${copyright(c)}
</main>
${canAnswer ? `<script>
document.getElementById('ans').addEventListener('click',async ev=>{
 const b=ev.target.closest('button[data-d]');if(!b)return;
 if(b.dataset.d==='declined'&&!confirm('Decline this quotation?'))return;
 const msg=document.getElementById('msg');msg.textContent='Sending…';
 try{const r=await fetch('api.php?action=q_respond',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:${JSON.stringify(q.token)},decision:b.dataset.d})});
  const j=await r.json();if(!r.ok)throw new Error(j.error||'Something went wrong.');
  msg.textContent=b.dataset.d==='accepted'?'Thank you! We will contact you to confirm the order.':'Noted. Thank you for letting us know.';
  document.querySelectorAll('#ans button').forEach(x=>x.hidden=true);
 }catch(x){msg.textContent=x.message}
});
</script>` : ''}
${printJs(c)}
</body></html>`];
}
