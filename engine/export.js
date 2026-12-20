'use strict';
// Orders exported as a CSV the seller can open in Excel or Google Sheets.
const { PLATFORMS } = require('./model');

/** Orders -> CSV (UTF-8 with BOM for Excel). Text that a spreadsheet would run as a formula is quoted as text. */
function ordersCsv(list) {
  const cell = (v) => {
    if (typeof v === 'number') return String(v);
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const gbp = (p) => Math.round(p) / 100;
  const when = (t) => new Date(t).toLocaleString('en-GB', { timeZone: 'Europe/London' });
  const head = ['Order', 'Platform', 'Placed (UK)', 'Status', 'Items', 'Units', 'Sale £', 'Refunded £', 'Kept £', 'Fees £', 'Postage £', 'Cost of goods £', 'Profit £', 'Last refund (UK)', 'Return', 'Link'];
  const rows = list.map((o) => {
    const e = o.econ || {};
    const last = (o.refunds || []).slice(-1)[0];
    return [o.number, PLATFORMS[o.platform].label, when(o.createdAt), o.status.replace('_', ' '), o.lines.map((l) => `${l.title}${l.qtyOrdered > 1 ? ` x${l.qtyOrdered}` : ''}`).join('; '),
      o.lines.reduce((x, l) => x + (l.qtyOrdered || 0), 0), gbp(e.gross ?? o.total), gbp(o.refunded || 0), gbp(o.total), gbp(e.fees ?? o.fees), gbp(e.postage || 0), gbp(e.cogs || 0), gbp(e.profit || 0),
      last ? when(last.at) : '', o.returnState || '', o.url || ''].map(cell).join(',');
  });
  return `\uFEFF${head.map(cell).join(',')}\r\n${rows.join('\r\n')}\r\n`;
}

module.exports = { ordersCsv };
