import { z } from 'zod';
import { CURRENCY_CODES, type CurrencyCode } from './money';
import { idSchema, isoDateSchema } from './sync';

export const CATEGORIES = ['RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'PUBLIC'] as const;
export type Category = (typeof CATEGORIES)[number];

export type Anomaly = 'NEGATIVE' | 'ROLLOVER' | 'ZERO' | 'HIGH' | 'LOW' | 'ESTIMATED';

export interface TariffBlock {
  /** Upper bound in m³ for this block; null = everything above. */
  upTo: number | null;
  /** Price per m³ in minor units. */
  price: number;
}
export interface Tariff {
  category: Category;
  currency: CurrencyCode;
  fixedCharge: number;
  minimumCharge: number;
  blocks: TariffBlock[];
}

export const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const readingCaptureSchema = z.object({
  id: idSchema,
  servicePointId: idSchema,
  period: periodSchema,
  value: z.number().int().nonnegative().nullable(),
  noAccess: z.boolean().default(false),
  readAt: z.string().datetime(),
  note: z.string().max(200).optional(),
}).refine((r) => r.noAccess || r.value !== null, 'A value is required unless the meter was not accessible');
export type ReadingCapture = z.infer<typeof readingCaptureSchema>;

export const readingReviewSchema = z.object({ id: idSchema, decision: z.enum(['ACCEPT', 'REREAD']), note: z.string().max(200).optional() });
export const billingRunSchema = z.object({ period: periodSchema, issueDate: isoDateSchema });
export const paymentSchema = z.object({
  id: idSchema,
  servicePointId: idSchema,
  amount: z.number().int().positive(),
  currency: z.enum(CURRENCY_CODES as [CurrencyCode, ...CurrencyCode[]]),
  channel: z.enum(['CASH', 'BANK', 'MOBILE_MONEY']),
  receivedAt: z.string().datetime(),
  receiptRef: z.string().regex(/^[A-Z0-9_-]{3,32}$/).optional(),
});

export interface ConsumptionResult {
  consumption: number;
  anomalies: Anomaly[];
}

/**
 * Consumption between two index values, handling dial rollover: a 5-digit
 * meter reading 99 950 then 00 030 consumed 80 m³, not -99 920.
 */
export function computeConsumption(previous: number, current: number, dialDigits: number): ConsumptionResult {
  if (current >= previous) return { consumption: current - previous, anomalies: [] };
  const max = 10 ** dialDigits;
  const rolled = max - previous + current;
  // Only plausible as a rollover when the previous index was close to the dial maximum.
  if (previous >= max * 0.9 && rolled < max * 0.1) return { consumption: rolled, anomalies: ['ROLLOVER'] };
  return { consumption: 0, anomalies: ['NEGATIVE'] };
}

export function averageConsumption(history: number[]): number {
  const last = history.slice(-6);
  return last.length ? Math.round(last.reduce((a, b) => a + b, 0) / last.length) : 0;
}

/** Flag readings that deviate from the account's recent behaviour. */
export function detectAnomalies(consumption: number, history: number[], minAbsolute = 10): Anomaly[] {
  const avg = averageConsumption(history);
  const out: Anomaly[] = [];
  if (consumption === 0 && avg > 0) out.push('ZERO');
  if (history.length >= 3 && consumption > avg * 3 && consumption - avg >= minAbsolute) out.push('HIGH');
  if (history.length >= 3 && consumption > 0 && consumption < avg * 0.2 && avg - consumption >= minAbsolute) out.push('LOW');
  return out;
}

/** Readings needing supervisor review before billing. */
export function needsReview(anomalies: Anomaly[]): boolean {
  return anomalies.some((a) => a === 'NEGATIVE' || a === 'HIGH' || a === 'ROLLOVER');
}

export interface BillLine {
  code: string;
  label: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

/** Increasing-block tariff: each m³ is priced at the rate of the block it falls in. */
export function priceConsumption(consumption: number, tariff: Tariff): { lines: BillLine[]; total: number } {
  const lines: BillLine[] = [{ code: 'FIXED', label: 'Fixed service charge', quantity: 1, unitPrice: tariff.fixedCharge, amount: tariff.fixedCharge }];
  let lower = 0;
  tariff.blocks.forEach((b, i) => {
    const upper = b.upTo ?? Number.POSITIVE_INFINITY;
    const qty = Math.max(0, Math.min(consumption, upper) - lower);
    if (qty > 0) {
      lines.push({ code: `BLOCK_${i + 1}`, label: `${lower}-${b.upTo ?? '∞'} m³`, quantity: qty, unitPrice: b.price, amount: qty * b.price });
    }
    lower = upper;
  });
  let total = lines.reduce((a, l) => a + l.amount, 0);
  if (total < tariff.minimumCharge) {
    lines.push({ code: 'MIN_TOPUP', label: 'Minimum charge adjustment', quantity: 1, unitPrice: tariff.minimumCharge - total, amount: tariff.minimumCharge - total });
    total = tariff.minimumCharge;
  }
  return { lines, total };
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface OpenBill {
  id: string;
  issueDate: string;
  balance: number;
}

/** Apply a payment to the oldest open bills first; any excess becomes credit. */
export function allocatePayment(amount: number, bills: OpenBill[]): { allocations: Array<{ billId: string; amount: number }>; credit: number } {
  let left = amount;
  const allocations: Array<{ billId: string; amount: number }> = [];
  for (const b of [...bills].sort((a, c) => a.issueDate.localeCompare(c.issueDate))) {
    if (left <= 0) break;
    const take = Math.min(left, b.balance);
    if (take > 0) {
      allocations.push({ billId: b.id, amount: take });
      left -= take;
    }
  }
  return { allocations, credit: left };
}
