'use strict';
// New-sale alerts to your phone: Telegram (bot token + chat id) and/or Discord (channel webhook).
// The desktop notification and sound are raised by main.js and the window.
const { PLATFORMS } = require('./model');

const DISCORD_RE = /^https:\/\/(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d+\/[\w-]+$/;
const TG_TOKEN_RE = /^\d{5,15}:[\w-]{20,80}$/;

const gbp = (p) => `£${(p / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "New sale · Shopify · £141.70 — Pokémon … ×3 (CV1015)" */
function saleText(o) {
  const items = o.lines.filter((l) => l.qty > 0).map((l) => `${l.title}${l.qty > 1 ? ` ×${l.qty}` : ''}`);
  const what = items.length > 2 ? `${items.slice(0, 2).join(', ')} +${items.length - 2} more` : items.join(', ');
  return { title: `New sale · ${(PLATFORMS[o.platform] || {}).label || o.platform} · ${gbp(o.total)}`, body: `${what || 'order'} (${o.number})` };
}

/** Text for any order event: a new sale, a refund, a return request or a cancellation. */
function eventText(o, ev = { kind: 'sale' }) {
  const label = (PLATFORMS[o.platform] || {}).label || o.platform;
  if (!ev || ev.kind === 'sale') return saleText(o);
  const items = o.lines.map((l) => `${l.title}${(l.qtyOrdered || l.qty) > 1 ? ` ×${l.qtyOrdered || l.qty}` : ''}`);
  const what = items.length > 2 ? `${items.slice(0, 2).join(', ')} +${items.length - 2} more` : items.join(', ');
  const titles = { refund: `Refund · ${label} · −${gbp(ev.amount || 0)}`, return: `Return requested · ${label}`, cancel: `Order cancelled · ${label} · ${gbp(ev.amount || 0)}` };
  return { title: titles[ev.kind] || `Update · ${label}`, body: `${what || 'order'} (${o.number})` };
}

/** settings.alerts: { telegram: { enabled, chatId }, discord: { enabled } }; secret(name). text: { title, body } (default: the sale). */
async function sendPhone(o, { settings, secret, http, log = () => {}, text = null }) {
  const { title, body } = text || saleText(o);
  const a = (settings && settings.alerts) || {};
  const jobs = [];
  if (a.telegram && a.telegram.enabled) {
    const token = secret('telegramBotToken'), chat = String(a.telegram.chatId || '').trim();
    if (TG_TOKEN_RE.test(token || '') && /^-?\d{3,20}$/.test(chat)) jobs.push(http(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', body: { chat_id: chat, text: `${title}\n${body}`, disable_web_page_preview: true }, retries: 0 }).catch((e) => log('warn', `telegram: ${e.message}`)));
    else log('warn', 'telegram alert skipped: bot token or chat id missing');
  }
  if (a.discord && a.discord.enabled) {
    const hook = secret('discordWebhook');
    if (DISCORD_RE.test(hook || '')) jobs.push(http(hook, { method: 'POST', body: { content: `**${title}**\n${body}`, allowed_mentions: { parse: [] } }, retries: 0 }).catch((e) => log('warn', `discord: ${e.message}`)));
    else log('warn', 'discord alert skipped: webhook URL missing or not a Discord webhook');
  }
  await Promise.all(jobs);
}

module.exports = { saleText, eventText, sendPhone, gbp, DISCORD_RE, TG_TOKEN_RE };
