# Celestial Vault Sales

A desktop dashboard for Celestial Vault's sales on **Shopify, eBay, TikTok Shop and Whatnot**: live totals,
profit after fees, postage and item costs, and an alert for every new sale. Electron, Windows-first, data
kept on your PC.

## Status

| Stage | What | State |
|---|---|---|
| 1 | App, tray, alerts (desktop, sound, Telegram, Discord), products and costs, **Shopify** | done |
| 2 | **eBay** (sign-in window, orders, fees) | done |
| 3 | **TikTok Shop**: Seller Center CSV import (estimated fees); live API once you have Partner Center | done |
| 4 | **Whatnot** (personal access token, orders, estimated fees) | done |
| 5 | Push a SKU to your listings on every platform (with confirmation) | next |

## Run it

```powershell
cd $HOME
git clone https://github.com/alexhappydays/celestialvault_dashboard
cd celestialvault_dashboard
npm.cmd install
npm.cmd start
```

Closing the window keeps it running in the system tray, so it can keep alerting. To stop it, use **Quit** on
the tray icon.

## Connect Shopify

Since 1 January 2026, Shopify no longer lets you create new custom apps in the store admin. New custom apps
are made in the Dev Dashboard.

1. In Shopify admin go to **Settings › Apps › Develop apps**, then open the **Dev Dashboard**. Create an app
   called `Celestial Vault Sales`.
2. Give it the scopes `read_orders`, `read_all_orders` and `read_products`. Release a version, then install it
   on your store.
3. In the app's **Settings › Protected customer data access › Manage**, select Level 1 **Customer data**
   only (no names, emails, phones or addresses). Shopify blocks order access without it.
4. In the dashboard, go to **Connections › Shopify**. Enter your `…myshopify.com` address and the app's
   **Client ID** and **Client secret**, then press **Save & connect**.

The app swaps the ID and secret for short-lived access tokens itself (Shopify's client-credentials grant).
The first sync loads your whole order history.

## Connect eBay

1. On [eBay Developers › Application Keys](https://developer.ebay.com/my/keys) use the **Production** keyset.
   If eBay says it isn't enabled, complete its "Marketplace account deletion" step first.
2. Next to the Production App ID open **User Tokens › Get a Token from eBay via Your Application › Add eBay
   Redirect URL**. Set the auth accepted URL to `https://www.celestialvault.co.uk/ebay-connected` and the
   declined URL to `https://www.celestialvault.co.uk/ebay-declined`, tick **OAuth Enabled**, save.
   Those pages never need to exist: the app catches eBay's redirect before it loads.
3. In **Connections › eBay** enter the App ID, Cert ID and RuName and press **Sign in with eBay**. Sign in
   in the window that opens and press **Agree**.

The app asks only for read access to orders (`sell.fulfillment.readonly`). The sign-in lasts about 18
months; when eBay ends it, the app says so and **Sign in again** fixes it. eBay keeps two years of orders.

## Connect TikTok Shop

**Without Partner Center (no registered company):** in Seller Center open **Orders**, pick a date range, press
**Export** and choose **CSV**. In **Connections › TikTok Shop** press **Import orders** and choose the file.
Importing again updates orders already in the app. Fees are estimated at UK standard rates (9% of the sale
including postage, plus £0.50 per self-shipped order); change them on the card if yours differ.

**With Partner Center (live):**


1. In [TikTok Shop Partner Center](https://partner.tiktokshop.com/) open **App & Service** and your
   **Seller in-house** app (create one, signed in with the shop's admin email, if you haven't).
2. Under **API scopes** add **Order Information** and **Finance Information**. Set the redirect URL to
   `https://www.celestialvault.co.uk/tiktok-connected` (it never needs to exist).
3. In **Connections › TikTok Shop** enter the App Key, App Secret and Service ID (or paste the app's
   authorisation link), press **Authorise on TikTok**, log in and press **Authorise**.

TikTok only reports fees once it settles an order, a few days after delivery. Until then the order counts
in sales without fees, and the Overview says how many are waiting. The app checks again every few hours.

## Connect Whatnot

1. Signed in as the account owner, open [Whatnot › Developer › Personal access tokens](https://www.whatnot.com/dashboard/developer?tab=tokens)
   and press **Generate new token**.
2. Name it `Celestial Vault Sales`, pick an expiry, and tick only **Orders: read**. Copy the token
   (`wn_pat_tk_…`) straight away: Whatnot shows it once.
3. Paste it in **Connections › Whatnot** and press **Save & connect**.

Whatnot's API doesn't report fees, so the app estimates them with UK standard rates (6.67% commission on
the sale price, 2.42% + £0.25 processing on the order total, VAT on both). Change them on the Whatnot card
if yours differ (a VAT number, a promotion, a sales tier). Your Whatnot statement has the exact figures.

## What the numbers mean

- **Sales:** what buyers paid and kept, after refunds and cancellations. It includes postage they paid.
- **Fees:** platform and payment fees. Shopify keeps its fee when you refund, so refunded orders still count
  their fee. eBay fees are the order's marketplace fees as eBay reports them.
- **eBay sale price:** items − discounts + postage the buyer paid. Taxes and buyer fees that eBay collects
  and keeps are left out.
- **Profit:** sales − fees − your postage cost per order (set in Settings) − item costs (set in Products).
  If some units have no cost entered yet, the app says so.
- **Days:** UK time (Europe/London), including the clock changes.

## Security

- **Keys:** platform keys, tokens and webhook URLs are encrypted with Windows' own key store (Electron
  safeStorage). They are never shown again, logged, or sent anywhere except the platform they belong to.
- **Read-only:** the app only reads from the platforms. SKU pushing (stage 5) will ask before every change.
- **Window lockdown:** the window is sandboxed with a strict content security policy and a fixed list of
  actions. Links open in your browser only for known platform sites.

## Develop

The window is React + TypeScript + Tailwind (shadcn layout: `ui/src/components/ui`), built by Vite from `ui/`
into `renderer/`, which Electron loads from disk. `npm start` builds then launches.

```
npm run build       # build the window
npm run typecheck   # TypeScript
npm test            # unit and wiring tests (no network)
node tools/render-icons.js <playwright>   # re-render assets/*.png from icon.svg / tray.svg
```

Rules for the window: it talks to the main process only through `window.cv` (the channels in `preload.js`);
no `dangerouslySetInnerHTML`, no inline `<style>` (the CSP blocks it), and inputs keep their own draft so a
live refresh never wipes what you are typing.

`test/fixtures/shopify-orders.json` holds Celestial Vault's real Shopify orders as of 18 Dec 2026, without
customer details. The totals tests check against it: £1,129.50 from 11 orders, and £49.39 in fees.
