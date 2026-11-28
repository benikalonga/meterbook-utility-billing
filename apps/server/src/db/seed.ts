import { randomUUID } from 'node:crypto';
import { emit } from '../sync/engine';
import { pool, withTx } from './pool';

/** Placeholder network: 2 routes x 15 service points, illustrative tariffs (USD minor units). */
async function main(): Promise<void> {
  await withTx(async (conn) => {
    const tariffs = [
      ['RESIDENTIAL', 200, 500, [{ upTo: 10, price: 30 }, { upTo: 30, price: 55 }, { upTo: null, price: 90 }]],
      ['COMMERCIAL', 800, 1500, [{ upTo: 50, price: 70 }, { upTo: null, price: 110 }]],
      ['INDUSTRIAL', 2500, 5000, [{ upTo: null, price: 95 }]],
      ['PUBLIC', 0, 0, [{ upTo: null, price: 40 }]],
    ] as const;
    for (const [category, fixed, min, blocks] of tariffs) {
      await conn.query('INSERT IGNORE INTO tariffs VALUES (?, ?, ?, ?, ?, ?)', [category, 'USD', fixed, min, JSON.stringify(blocks), '2026-01-01']);
      await emit(conn, [{ entity: 'tariff', id: category, data: { id: category, category, currency: 'USD', fixedCharge: fixed, minimumCharge: min, blocks } }]);
    }
    for (const route of ['ROUTE_01', 'ROUTE_02']) {
      await conn.query('INSERT IGNORE INTO reading_routes VALUES (?, ?, ?)', [route, 'ZONE_A', `READING_ROUTE_${route.slice(-2)}`]);
      for (let i = 1; i <= 15; i++) {
        const n = `${route.slice(-2)}${String(i).padStart(4, '0')}`;
        const [exists] = await conn.query('SELECT id FROM service_points WHERE account_no = ?', [`ACC-${n}`]);
        if (exists) continue;
        const id = randomUUID();
        const category = i % 7 === 0 ? 'COMMERCIAL' : 'RESIDENTIAL';
        await conn.query(
          'INSERT INTO service_points (id, account_no, meter_no, holder_label, category, route_code, route_seq) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [id, `ACC-${n}`, `MTR-${n}`, `ACCOUNT_HOLDER_${n}`, category, route, i],
        );
        await emit(conn, [{ entity: 'servicePoint', id, scope: route, data: { id, accountNo: `ACC-${n}`, meterNo: `MTR-${n}`, holderLabel: `ACCOUNT_HOLDER_${n}`, category, routeCode: route, routeSeq: i, dialDigits: 5, status: 'ACTIVE' } }]);
        // Three months of history so anomaly detection has a baseline.
        let index = 1000 + i * 37;
        for (const period of ['2026-08', '2026-09', '2026-10']) {
          const consumption = 15 + ((i * 7) % 12);
          index += consumption;
          const rid = randomUUID();
          await conn.query(
            `INSERT INTO meter_readings (id, service_point_id, period, index_value, consumption, read_type, anomalies, review_status, reader_id, read_at, billed)
             VALUES (?, ?, ?, ?, ?, 'ACTUAL', '[]', 'NOT_REQUIRED', 'SEED', ?, 1)`,
            [rid, id, period, index, consumption, `${period}-25 09:00:00`],
          );
          await emit(conn, [{ entity: 'reading', id: rid, scope: route, data: { id: rid, servicePointId: id, period, value: index, consumption, readType: 'ACTUAL', anomalies: [], reviewStatus: 'NOT_REQUIRED', billed: true } }]);
        }
      }
    }
  });
  console.log('Seed complete.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
