# eBay account-deletion endpoint

eBay won't let a Production keyset call its APIs until it either has a Marketplace Account Deletion
endpoint or claims an exemption. This is the endpoint: a free Cloudflare Worker (`worker.js`) that answers
eBay's verification challenge and acknowledges deletion notices. The dashboard stores no eBay user data, so
there is nothing to delete.

1. Make a free account at dash.cloudflare.com. Open **Workers & Pages › Create › Create Worker**, name it
   `cv-ebay` and press **Deploy**. Note its address, e.g. `https://cv-ebay.<you>.workers.dev`.
2. **Edit code**, replace everything with `worker.js`, then **Deploy**.
3. **Settings › Variables and Secrets › Add**:
   - `ENDPOINT` (Text): the address from step 1, exactly as you will type it into eBay (no trailing `/`).
   - `VERIFICATION_TOKEN` (Secret): 32–80 letters, numbers, `_` or `-`. Make one in PowerShell:
     `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 48 | % {[char]$_})`
   Then deploy again.
4. In eBay Developers › Alerts & Notifications (Production), choose **Marketplace Account Deletion**, enter the
   same address and token, press **Save**. eBay checks the endpoint straight away. Then **Send Test
   Notification**. The "Non Compliant" label goes once both succeed.
