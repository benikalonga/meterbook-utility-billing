import { randomUUID } from 'node:crypto';
import {
  addDays,
  allocatePayment,
  averageConsumption,
  billingRunSchema,
  computeConsumption,
  detectAnomalies,
  needsReview,
  paymentSchema,
  priceConsumption,
  readingCaptureSchema,
  readingReviewSchema,
  type Anomaly,
  type Tariff,
} from '@meterbook/shared';
import { parseJson, type Conn } from '../db/pool';
import { ConflictError, DomainError, NotFoundError, invariant } from '../errors';
import type { RequestContext } from '../http/context';
import type { Change, CommandRegistry } from '../sync/engine';

function role(ctx: RequestContext, r: string) {
  if (!ctx.roles.includes(r)) throw new DomainError(`Requires role ${r}`, 'FORBIDDEN');
}

export function readingChange(r: Record<string, any>, routeCode: string): Change {
  return {
    entity: 'reading',
    id: r.id,
    scope: routeCode,
    data: {
      id: r.id, servicePointId: r.service_point_id, period: r.period, value: r.index_value, consumption: r.consumption,
      readType: r.read_type, anomalies: parseJson(r.anomalies), reviewStatus: r.review_status, note: r.note,
      readerId: r.reader_id, readAt: r.read_at, billed: !!r.billed,
    },
  };
}

export function billChange(b: Record<string, any>, routeCode: string): Change {
  return {
    entity: 'bill',
    id: b.id,
    scope: routeCode,
    data: {
      id: b.id, billNo: b.bill_no, servicePointId: b.service_point_id, period: b.period, consumption: b.consumption, currency: b.currency,
      lines: parseJson(b.line_items), currentCharges: b.current_charges, arrears: b.arrears, amountPaid: b.amount_paid,
      totalDue: b.current_charges + b.arrears, balance: b.current_charges + b.arrears - b.amount_paid,
      issueDate: b.issue_date, dueDate: b.due_date, status: b.bill_status,
    },
  };
}

async function servicePoint(conn: Conn, id: string) {
  const [sp] = await conn.query('SELECT * FROM service_points WHERE id = ? FOR UPDATE', [id]);
  if (!sp) throw new NotFoundError('Service point');
  return sp;
}

async function history(conn: Conn, spId: string, beforePeriod: string): Promise<{ last?: { index_value: number }; consumptions: number[] }> {
  const rows = await conn.query(
    "SELECT index_value, consumption FROM meter_readings WHERE service_point_id = ? AND period < ? AND review_status <> 'REREAD' ORDER BY period DESC LIMIT 6",
    [spId, beforePeriod],
  );
  return { last: rows[0], consumptions: rows.map((r: any) => r.consumption).reverse() };
}

const readingCapture = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'READER');
  const r = readingCaptureSchema.parse(data);
  const sp = await servicePoint(conn, r.servicePointId);
  if (!ctx.scopes.includes(sp.route_code)) throw new DomainError(`Service point belongs to route ${sp.route_code}`, 'FORBIDDEN');
  invariant(sp.status === 'ACTIVE', 'Service point is disconnected');

  const [existing] = await conn.query('SELECT * FROM meter_readings WHERE service_point_id = ? AND period = ? FOR UPDATE', [sp.id, r.period]);
  if (existing && existing.billed) throw new ConflictError(`Period ${r.period} is already billed`, readingChange(existing, sp.route_code).data);
  if (existing && existing.review_status !== 'REREAD' && existing.id !== r.id) {
    throw new ConflictError('Meter already read for this period', readingChange(existing, sp.route_code).data);
  }

  const h = await history(conn, sp.id, r.period);
  const previous = h.last?.index_value ?? 0;
  let value: number;
  let consumption: number;
  let anomalies: Anomaly[];
  if (r.noAccess || r.value === null) {
    consumption = averageConsumption(h.consumptions);
    value = (previous + consumption) % 10 ** sp.dial_digits;
    anomalies = ['ESTIMATED'];
  } else {
    value = r.value;
    const c = h.last ? computeConsumption(previous, r.value, sp.dial_digits) : { consumption: 0, anomalies: [] as Anomaly[] };
    consumption = c.consumption;
    anomalies = [...c.anomalies, ...detectAnomalies(consumption, h.consumptions)];
  }
  const review = needsReview(anomalies) ? 'PENDING' : 'NOT_REQUIRED';
  const id = existing?.id ?? r.id;
  await conn.query(
    `INSERT INTO meter_readings (id, service_point_id, period, index_value, consumption, read_type, anomalies, review_status, note, reader_id, read_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE index_value = VALUES(index_value), consumption = VALUES(consumption), read_type = VALUES(read_type),
       anomalies = VALUES(anomalies), review_status = VALUES(review_status), note = VALUES(note), reader_id = VALUES(reader_id), read_at = VALUES(read_at)`,
    [id, sp.id, r.period, value, consumption, r.noAccess ? 'ESTIMATED' : 'ACTUAL', JSON.stringify(anomalies), review, r.note ?? null, ctx.actorId, r.readAt.slice(0, 23).replace('T', ' ')],
  );
  const [row] = await conn.query('SELECT * FROM meter_readings WHERE id = ?', [id]);
  const changes = [readingChange(row, sp.route_code)];
  // The device created its optimistic row under r.id; drop it if the server kept the original id.
  if (id !== r.id) changes.push({ entity: 'reading', id: r.id, op: 'delete', scope: sp.route_code, data: {} });
  return changes;
};

const readingReview = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'SUPERVISOR');
  const { id, decision, note } = readingReviewSchema.parse(data);
  const [r] = await conn.query('SELECT m.*, s.route_code FROM meter_readings m JOIN service_points s ON s.id = m.service_point_id WHERE m.id = ? FOR UPDATE', [id]);
  if (!r) throw new NotFoundError('Reading');
  invariant(r.review_status === 'PENDING', `Reading is ${r.review_status}`);
  await conn.query('UPDATE meter_readings SET review_status = ?, note = COALESCE(?, note) WHERE id = ?', [decision === 'ACCEPT' ? 'ACCEPTED' : 'REREAD', note ?? null, id]);
  const [row] = await conn.query('SELECT * FROM meter_readings WHERE id = ?', [id]);
  return [readingChange(row, r.route_code)];
};

const billingRun = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'BILLING');
  const { period, issueDate } = billingRunSchema.parse(data);
  const tariffs = new Map<string, Tariff>(
    (await conn.query('SELECT * FROM tariffs')).map((t: any) => [
      t.category,
      { category: t.category, currency: t.currency, fixedCharge: t.fixed_charge, minimumCharge: t.minimum_charge, blocks: parseJson(t.blocks) },
    ]),
  );
  const readings = await conn.query(
    `SELECT m.*, s.category, s.route_code, s.account_no, s.credit_balance FROM meter_readings m JOIN service_points s ON s.id = m.service_point_id
     WHERE m.period = ? AND m.billed = 0 AND m.review_status IN ('NOT_REQUIRED', 'ACCEPTED') FOR UPDATE`,
    [period],
  );
  const changes: Change[] = [];
  const [{ seq }] = await conn.query('SELECT COUNT(*) AS seq FROM bills');
  let n = Number(seq);
  for (const r of readings) {
    const tariff = tariffs.get(r.category);
    if (!tariff) throw new DomainError(`No tariff for ${r.category}`);
    const priced = priceConsumption(r.consumption, tariff);
    const [{ arrears }] = await conn.query(
      "SELECT CAST(COALESCE(SUM(current_charges + arrears - amount_paid), 0) AS SIGNED) AS arrears FROM bills WHERE service_point_id = ? AND bill_status IN ('OPEN', 'PARTIAL')",
      [r.service_point_id],
    );
    // Older open balances roll into the new bill as arrears; the old bills are marked CARRIED.
    await conn.query("UPDATE bills SET bill_status = 'CARRIED' WHERE service_point_id = ? AND bill_status IN ('OPEN', 'PARTIAL')", [r.service_point_id]);
    const credit = Math.min(r.credit_balance, priced.total + Number(arrears));
    const id = randomUUID();
    const billNo = `BILL-${period.replace('-', '')}-${String(++n).padStart(6, '0')}`;
    await conn.query(
      `INSERT INTO bills (id, bill_no, service_point_id, period, reading_id, consumption, currency, line_items, current_charges, arrears, amount_paid, issue_date, due_date, bill_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, billNo, r.service_point_id, period, r.id, r.consumption, tariff.currency, JSON.stringify(priced.lines), priced.total, Number(arrears), credit, issueDate, addDays(issueDate, 15),
        credit >= priced.total + Number(arrears) ? 'PAID' : credit > 0 ? 'PARTIAL' : 'OPEN'],
    );
    if (credit) await conn.query('UPDATE service_points SET credit_balance = credit_balance - ? WHERE id = ?', [credit, r.service_point_id]);
    await conn.query('UPDATE meter_readings SET billed = 1 WHERE id = ?', [r.id]);
    const [bill] = await conn.query('SELECT * FROM bills WHERE id = ?', [id]);
    const [reading] = await conn.query('SELECT * FROM meter_readings WHERE id = ?', [r.id]);
    changes.push(billChange(bill, r.route_code), readingChange(reading, r.route_code));
  }
  invariant(changes.length, `No billable readings for ${period}`);
  return changes;
};

const paymentRecord = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'CASHIER');
  const p = paymentSchema.parse(data);
  const sp = await servicePoint(conn, p.servicePointId);
  const open = await conn.query(
    "SELECT * FROM bills WHERE service_point_id = ? AND bill_status IN ('OPEN', 'PARTIAL') AND currency = ? ORDER BY issue_date FOR UPDATE",
    [sp.id, p.currency],
  );
  const { allocations, credit } = allocatePayment(
    p.amount,
    open.map((b: any) => ({ id: b.id, issueDate: b.issue_date, balance: b.current_charges + b.arrears - b.amount_paid })),
  );
  for (const a of allocations) {
    await conn.query(
      `UPDATE bills SET amount_paid = amount_paid + ?,
         bill_status = IF(amount_paid >= current_charges + arrears, 'PAID', 'PARTIAL') WHERE id = ?`,
      [a.amount, a.billId],
    );
  }
  if (credit) await conn.query('UPDATE service_points SET credit_balance = credit_balance + ? WHERE id = ?', [credit, sp.id]);
  await conn.query(
    'INSERT INTO payments (id, service_point_id, amount, currency, channel, receipt_ref, allocations, received_at, cashier_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [p.id, sp.id, p.amount, p.currency, p.channel, p.receiptRef ?? null, JSON.stringify(allocations), p.receivedAt.slice(0, 23).replace('T', ' '), ctx.actorId],
  );
  const changes: Change[] = [{ entity: 'payment', id: p.id, scope: sp.route_code, data: { ...p, allocations, credit } }];
  for (const a of allocations) {
    const [b] = await conn.query('SELECT * FROM bills WHERE id = ?', [a.billId]);
    changes.push(billChange(b, sp.route_code));
  }
  return changes;
};

export const meteringCommands: CommandRegistry = {
  'reading.capture': readingCapture,
  'reading.review': readingReview,
  'billing.run': billingRun,
  'payment.record': paymentRecord,
};
