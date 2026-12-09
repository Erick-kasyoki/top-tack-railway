# Sales channels (Instagram, Facebook, WhatsApp, Gmail, Jiji, Jumia)

Every channel feeds the same **Orders** tab (each order shows its channel). Set everything up in **Admin > Channels**.

| Channel | How orders arrive | Needs |
|---|---|---|
| WhatsApp | Meta webhook `/hooks/meta` (texts like "2 x Safety Helmet", and WhatsApp catalogue carts) + auto-reply | Meta app, WA token + phone id |
| Facebook / Instagram | DMs and comments via `/hooks/meta`; "ORDER 2" under a post linked to a product; posts are synced and can be published from admin | Meta app secret, page token, page id / IG id |
| Gmail | IMAP inbox read every minute | Gmail address + app password |
| Jiji | Jiji notification emails via Gmail, `/hooks/channel` webhook, or paste in "Try it now". Jiji has no public order API | Gmail set-up |
| Jumia | Jumia order emails via Gmail, or the (experimental) Vendor API poller | Gmail, or Vendor Center API client id + refresh token |
| Anything | `POST /hooks/channel?k=KEY` JSON `{channel,name,phone,text,id}` | key shown in Channels |

Customers: `/social.html` shows posts and the catalogue, with order buttons (use `?src=instagram|facebook|whatsapp|jiji|jumia` in links per platform; `?p=PRODUCT_ID` opens a product). `/catalog.csv` is the product feed for the WhatsApp / Facebook / Instagram catalogue.

Railway variables are optional (every key can also be set in Channels): `CHANNEL_WORKERS=off` disables background polling.
Existing databases upgrade themselves on first start (adds `orders.source`, `orders.ext_ref`, `channel_messages`, `channel_posts`).
