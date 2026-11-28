import type { Table } from 'dexie';
import type { Anomaly, BillLine, Category, CurrencyCode, Tariff } from '@meterbook/shared';
import { BASE_STORES, BaseDb, type Pending } from './base';

export interface ServicePoint {
  id: string;
  accountNo: string;
  meterNo: string;
  holderLabel: string;
  category: Category;
  routeCode: string;
  routeSeq: number;
  dialDigits: number;
  status: 'ACTIVE' | 'DISCONNECTED';
}
export interface Reading extends Pending {
  id: string;
  servicePointId: string;
  period: string;
  value: number;
  consumption: number;
  readType: 'ACTUAL' | 'ESTIMATED';
  anomalies: Anomaly[];
  reviewStatus: 'NOT_REQUIRED' | 'PENDING' | 'ACCEPTED' | 'REREAD';
  note?: string | null;
  billed: boolean;
}
export interface Bill {
  id: string;
  billNo: string;
  servicePointId: string;
  period: string;
  consumption: number;
  currency: CurrencyCode;
  lines: BillLine[];
  currentCharges: number;
  arrears: number;
  amountPaid: number;
  totalDue: number;
  balance: number;
  issueDate: string;
  dueDate: string;
  status: 'OPEN' | 'PARTIAL' | 'PAID' | 'CARRIED';
}
export interface Payment extends Pending { id: string; servicePointId: string; amount: number; currency: CurrencyCode; channel: string; receivedAt: string }
export interface TariffRow extends Tariff { id: string }

class MeterDb extends BaseDb {
  declare tariffs: Table<TariffRow, string>;
  declare servicePoints: Table<ServicePoint, string>;
  declare readings: Table<Reading, string>;
  declare bills: Table<Bill, string>;
  declare payments: Table<Payment, string>;

  constructor() {
    super('meterbook');
    this.version(1).stores({
      ...BASE_STORES,
      tariffs: 'id',
      servicePoints: 'id, routeCode, accountNo, [routeCode+routeSeq]',
      readings: 'id, servicePointId, period, [servicePointId+period], reviewStatus',
      bills: 'id, servicePointId, period',
      payments: 'id, servicePointId',
    });
  }
}

export const db = new MeterDb();

export const ENTITY_TABLES: Record<string, string> = {
  tariff: 'tariffs',
  servicePoint: 'servicePoints',
  reading: 'readings',
  bill: 'bills',
  payment: 'payments',
};

export const currentPeriod = () => new Date().toISOString().slice(0, 7);

/** Previous accepted readings for a service point, oldest first. */
export async function readingHistory(servicePointId: string, beforePeriod: string): Promise<Reading[]> {
  const all = await db.readings.where('servicePointId').equals(servicePointId).toArray();
  return all.filter((r) => r.period < beforePeriod && r.reviewStatus !== 'REREAD').sort((a, b) => a.period.localeCompare(b.period));
}
