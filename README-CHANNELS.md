# Orders from WhatsApp, Facebook, Instagram and email

Every order now has a source ("via WhatsApp", "via Email" ...) shown in **Admin > Orders**, next to website orders.
Stock, notifications, invoices, quotations and sales records work the same for them.

## 1. By hand (works today, nothing to set up)
Admin > Orders > **+ New order from WhatsApp / Facebook / Instagram / email**. Pick where it came from, the customer and the products.

## 2. Automatically (needs the Railway variables below)
When a customer messages you, the message is saved. If it clearly says what they want, e.g.
"I want to order 3 overalls and 2 polo t-shirts", a **pending** order is created straight away (stock is held).
Staff then confirm it with the customer as usual. Anything unclear (e.g. "how much is a helmet?") appears at the top of
**Admin > Orders** under "Messages waiting to become orders": press **Create order** to turn it into an order, or **Dismiss**.

Product names must match the names in your catalogue (plural or singular is fine). Edit or cancel a wrong order and stock is returned.

### WhatsApp, Facebook Messenger, Instagram (Meta)
1. In developers.facebook.com create an app and add WhatsApp, Messenger and/or Instagram.
2. Add these Railway variables: `META_VERIFY_TOKEN` (any long random text you choose) and `META_APP_SECRET` (App settings > Basic > App secret).
3. In the app's Webhooks settings use **Callback URL** `https://YOUR-SITE/api.php?action=hook_meta` and the same verify token. Subscribe to `messages`.
4. Meta only sends real customer messages once your app and business are approved for live use (their rules).

### Email (Gmail, or any mailbox)
1. Add the Railway variable `EMAIL_HOOK_SECRET` (long random text).
2. Anything that can POST JSON to `https://YOUR-SITE/api.php?action=hook_email&k=YOUR_SECRET` works, with `{"from","name","subject","text","message_id"}`.
3. For Gmail, use Google Apps Script (script.google.com), paste this and add a time trigger "every 5 minutes":

```js
const URL = 'https://YOUR-SITE/api.php?action=hook_email&k=YOUR_SECRET';
function sendOrders() {
  const done = GmailApp.getUserLabelByName('sent-to-shop') || GmailApp.createLabel('sent-to-shop');
  GmailApp.search('in:inbox -label:sent-to-shop newer_than:2d').slice(0, 20).forEach(t => {
    const m = t.getMessages().pop();
    UrlFetchApp.fetch(URL, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ from: m.getFrom(), subject: m.getSubject(), text: m.getPlainBody().slice(0, 3000), message_id: m.getId() }) });
    t.addLabel(done);
  });
}
```

## 3. Posts customers can see and order from
Admin > **Social posts** > + Add post. Choose where it shows (Instagram, Facebook, WhatsApp or Jiji), write a caption, link a product
and (optionally) paste the link to the original post. On the shop, tapping that channel's round button opens a panel with those posts.
**Order this** asks for name, phone, address and quantity (no account needed) and creates an order marked "via Instagram" etc. in Admin > Orders.
All six round buttons (Email/Gmail, Jumia, Jiji, Facebook, Instagram, WhatsApp) are always visible and open this panel. If a channel has no posts yet, the panel lists your products so customers can still order, and the order is marked with that channel.
The panel's top link opens your page (set the real links in Admin > Website; until then it uses jiji.co.ke, vendorcenter.jumia.com, facebook.com and instagram.com). Email opens a Gmail compose window to your shop email.
Posts are added by you; the shop does not pull them from Instagram, Facebook or Jiji by itself (Jiji has no public feed to read).
