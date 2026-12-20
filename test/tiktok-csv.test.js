'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { importTiktokCsv, parseCsv, ukTime, estimateFees } = require('../engine/connectors/tiktok-csv');
const { SalesEngine } = require('../engine/sync');
const { Store } = require('../engine/store');
const { summarize } = require('../engine/metrics');

// Shaped like a UK Seller Center export: header, TikTok's description row, one row per product line.
const HEAD = ['Order ID', 'Order Status', 'Order Substatus', 'Cancelation/Return Type', 'SKU ID', 'Seller SKU', 'Product Name', 'Variation', 'Quantity', 'Sku Quantity of return', 'SKU Unit Original Price', 'SKU Subtotal Before Discount', 'SKU Platform Discount', 'SKU Seller Discount', 'SKU Subtotal After Discount', 'Shipping Fee After Discount', 'Original Shipping Fee', 'Shipping Fee Seller Discount', 'Shipping Fee Platform Discount', 'Taxes', 'Order Amount', 'Order Refund Amount', 'Created Time', 'Paid Time', 'Cancelled Time', 'Buyer Username', 'Recipient', 'Phone #', 'Detail Address'];
const row = (o) => HEAD.map((h) => (o[h] ?? '')).map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',');
const base = { 'Order Status': 'Completed', 'Variation': 'Default', 'Sku Quantity of return': '0', 'SKU Platform Discount': '0', 'Shipping Fee Seller Discount': '0', 'Shipping Fee Platform Discount': '0', 'Taxes': '0', 'Order Refund Amount': '0', 'Buyer Username': 'buyer_99', 'Recipient': 'Private Person', 'Phone #': '(+44)7700900000', 'Detail Address': '1 Secret Lane, "Flat 2"' };
const CSV = [
  HEAD.join(','),
  HEAD.map(() => 'Platform unique order ID.').join(','),
  row({ ...base, 'Order ID': '578000000000000001', 'SKU ID': '1729001', 'Seller SKU': 'CV-CN-30TH-BOX', 'Product Name': 'Pokemon 30th, Booster Box', 'Quantity': '2', 'SKU Unit Original Price': 'GBP 60.00', 'SKU Subtotal Before Discount': '120.00', 'SKU Seller Discount': '10.00', 'SKU Subtotal After Discount': '110.00', 'Shipping Fee After Discount': '3.99', 'Original Shipping Fee': '3.99', 'Order Amount': '113.99', 'Created Time': '01/07/2026 23:30:00' }),
  row({ ...base, 'Order ID': '578000000000000001', 'SKU ID': '1729002', 'Seller SKU': 'CV-EN-151-BB', 'Product Name': 'Pokemon 151 Bundle', 'Quantity': '1', 'SKU Unit Original Price': '30.00', 'SKU Subtotal Before Discount': '30.00', 'SKU Seller Discount': '0', 'SKU Subtotal After Discount': '30.00', 'Shipping Fee After Discount': '3.99', 'Original Shipping Fee': '3.99', 'Order Amount': '143.99', 'Created Time': '01/07/2026 23:30:00' }),
  row({ ...base, 'Order ID': '578000000000000002', 'Order Status': 'Cancelled', 'SKU ID': '1729002', 'Seller SKU': 'CV-EN-151-BB', 'Product Name': 'Pokemon 151 Bundle', 'Quantity': '1', 'SKU Unit Original Price': '30.00', 'SKU Subtotal Before Discount': '30.00', 'SKU Subtotal After Discount': '30.00', 'Original Shipping Fee': '0', 'Created Time': '15/12/2026 10:00:00', 'Cancelled Time': '15/12/2026 11:00:00' }),
  row({ ...base, 'Order ID': '578000000000000003', 'SKU ID': '1729002', 'Seller SKU': 'CV-EN-151-BB', 'Product Name': 'Pokemon 151 Bundle', 'Quantity': '1', 'SKU Unit Original Price': '30.00', 'SKU Subtotal Before Discount': '30.00', 'SKU Subtotal After Discount': '30.00', 'Original Shipping Fee': '0', 'Order Refund Amount': '30.00', 'Created Time': '16/12/2026 10:00:00' }),
].join('\r\n');

test('CSV parser: quotes, doubled quotes, commas and line breaks inside fields, BOM', () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, ""y""","line1\nline2"\n'), [['a', 'b'], ['x, "y"', 'line1\nline2']]);
});

test('UK times: the export is in UK local time, summer and winter', () => {
  assert.equal(new Date(ukTime('01/07/2026 23:30:00')).toISOString(), '2026-07-01T22:30:00.000Z');
  assert.equal(new Date(ukTime('15/12/2026 10:00:00')).toISOString(), '2026-12-15T10:00:00.000Z');
});

test('TikTok export: lines grouped per order, seller discount off, postage once, buyer columns never read', () => {
  const r = importTiktokCsv(CSV);
  assert.equal(r.orders.length, 3); assert.equal(r.skipped, 1, 'the description row');
  const [a, c, ref] = r.orders;
  assert.equal(a.total, 12000 + 3000 - 1000 + 399); assert.equal(a.status, 'paid');
  assert.deepEqual(a.lines.map((l) => [l.sku, l.qty, l.unitPrice]), [['CV-CN-30TH-BOX', 2, 6000], ['CV-EN-151-BB', 1, 3000]]);
  assert.equal(a.fees, estimateFees(a.total)); assert.equal(a.fees, Math.round(14399 * 0.09 + 50));
  assert.equal(c.status, 'cancelled'); assert.equal(c.total, 0); assert.equal(c.fees, 0);
  assert.equal(ref.status, 'refunded'); assert.equal(ref.total, 0);
  assert.doesNotMatch(JSON.stringify(r.orders), /buyer_99|Private Person|7700900000|Secret Lane/);
  assert.equal(ref.refunds.length, 1); assert.equal(ref.refunds[0].amount, 3000); assert.equal(ref.refunds[0].lines[0].qty, 1, 'a full refund returns every unit');
  const s = summarize(r.orders, {});
  assert.equal(s.total.orders, 2, 'the refunded order was a sale; the cancelled one was not');
  assert.equal(s.total.units, 4); assert.equal(s.total.returnedUnits, 1);
  assert.equal(s.total.sales, 14399, 'net of the £30 refund'); assert.equal(s.total.refunds, 3000);
});

test('TikTok export: anything else is refused with a clear message', () => {
  assert.throws(() => importTiktokCsv('Name,Email\nA,b@c.d'), /not a TikTok Shop order export/);
  assert.throws(() => importTiktokCsv(''), /empty/);
});

test('import merges by order id, never alerts, and never overwrites an order the live connection holds', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cvi-'));
  const alerts = [];
  const off = { configured: () => false };
  const e = new SalesEngine({ connectors: { shopify: off, ebay: off, tiktok: off, whatnot: off }, store: new Store(dir), settings: () => ({}), secret: () => '', http: async () => ({}), notify: () => alerts.push(1), now: () => Date.parse('2026-12-19T12:00:00Z') });
  const { orders } = importTiktokCsv(CSV);
  e.state.tiktok.orders['tiktok:578000000000000003'] = { ...orders[2], source: undefined, total: 4242 };
  const r1 = e.importOrders('tiktok', orders);
  assert.deepEqual(r1, { added: 2, updated: 0, total: 3 });
  assert.equal(e.state.tiktok.orders['tiktok:578000000000000003'].total, 4242, 'live order kept');
  const r2 = e.importOrders('tiktok', orders);
  assert.deepEqual(r2, { added: 0, updated: 2, total: 3 });
  assert.equal(alerts.length, 0);
  assert.equal(e.connectionStatus().tiktok.imported, 2);
});
