// The only door to the main process: window.cv from preload.js, a fixed list of channels.
export type Platform = 'shopify' | 'ebay' | 'tiktok' | 'whatnot';
export const PLATFORM_IDS: Platform[] = ['shopify', 'ebay', 'tiktok', 'whatnot'];
export type Status = 'paid' | 'partially_refunded' | 'refunded' | 'cancelled' | 'pending';
export interface Line { sku: string | null; title: string; productRef: string | null; variantRef: string | null; qty: number; qtyOrdered: number; unitPrice: number }
export type ReturnState = 'requested' | 'open' | 'declined' | 'closed' | null;
export interface Refund { id: string; at: number; amount: number; kind: 'refund' | 'return'; lines: { i: number; qty: number; restocked: boolean }[] | null }
export interface Econ { gross: number; refunded: number; fees: number; postage: number; cogs: number; missingCost: number; profit: number; refunds: { at: number; amount: number; units: number; cogsBack: number; kind: string }[] }
export interface Order {
  key: string; platform: Platform; id: string; number: string; createdAt: number; updatedAt: number; status: Status; currency: string;
  itemsGross: number; discounts: number; shipping: number; tax: number; gross: number; total: number; refunded: number; fees: number;
  refunds: Refund[]; returnState: ReturnState; fulfilled: boolean | null;
  feesPending?: boolean; feesEstimated?: boolean; source?: string; lines: Line[]; url: string | null; cogs?: number; econ?: Econ;
}
export interface Totals {
  gross: number; refunds: number; sales: number; orders: number; units: number; returnedUnits: number; refundCount: number; openReturns: number;
  fees: number; postage: number; cogs: number; profit: number; refunded: number; missingCost: number; shippingCharged: number; feesPending: number;
}
export interface Day { day: string; sales: Partial<Record<Platform, number>>; refunds: number; profit: number; orders: number }
export interface TopProduct { key: string; name: string; sku: string | null; units: number; returned: number; revenue: number; platforms: Platform[] }
export type FeedKind = 'sale' | 'refund' | 'return' | 'cancel';
export interface FeedItem { t: number; kind?: FeedKind; key: string; platform: Platform; number: string; total: number; title: string; body: string }
export interface Connection { label: string; configured: boolean; running: boolean; lastSync: number | null; backfilled: boolean; error: string | null; orders: number; needsLogin: boolean; imported: number; lastImport: number | null }
export type Connections = Record<Platform, Connection>;
export interface RecentRefund { at: number; amount: number; kind: 'refund' | 'return'; key: string; platform: Platform; number: string; title: string; full: boolean }
export interface Dashboard { range: { from: number; to: number }; rangeName: string; recentRefunds?: RecentRefund[]; total: Totals; byPlatform: Record<Platform, Totals>; byDay: Day[]; topProducts: TopProduct[]; heat: number[][]; previous: Totals | null; feed: FeedItem[]; connections: Connections }
export interface Settings {
  shopify: { shop: string; clientId: string };
  ebay: { appId: string; ruName: string; signedInAt: number; refreshExpiresAt: number };
  tiktok: { appKey: string; serviceId: string; shopCipher: string; shopName: string; csvRates?: { commission: string; fixed: string } };
  whatnot: { rates: { commission: string; processing: string; fixed: string; vat: boolean } };
  postage: Partial<Record<Platform, string>>;
  alerts: { desktop: boolean; sound: boolean; refunds?: boolean; telegram: { enabled: boolean; chatId: string }; discord: { enabled: boolean } };
  theme?: 'dark' | 'light';
}
export interface AppState { settings: Settings; secrets: Record<string, boolean>; connections: Connections; platforms: Record<Platform, { label: string; color: string }>; version: string; dataDir: string }
export interface ProductGroup { id: string; name: string; sku: string | null; cost: number | null; members: string[] }
export interface ListingRow { ref: string; platform: Platform; sku: string | null; title: string; units: number; returned?: number; revenue: number; group?: string | null }
export interface Suggestion { ref: string; group?: string; with?: string; score: number }
export interface ProductTable { rows: ListingRow[]; groups: ProductGroup[]; suggestions: Suggestion[] }
export interface TestResult { ok: boolean; detail?: string; error?: string }
export type RangeName = 'today' | '7d' | '30d' | 'mtd' | 'ytd' | 'all';

interface Bridge { invoke<T = unknown>(channel: string, arg?: unknown): Promise<T>; on(fn: (msg: { type: string; data: unknown }) => void): () => void }
declare global { interface Window { cv: Bridge } }

/** Main-process errors arrive as "Error invoking remote method 'x': Error: message". */
export const errText = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
export const invoke = <T,>(ch: string, arg?: unknown) => window.cv.invoke<T>(ch, arg);
