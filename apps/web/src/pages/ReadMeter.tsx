import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { averageConsumption, computeConsumption, detectAnomalies, needsReview, priceConsumption, formatMinor } from '@meterbook/shared';
import { Card, Field, Stat } from '../components/ui';
import { currentPeriod, db, readingHistory, type Reading } from '../db/local';
import { syncManager } from '../sync/manager';

export function ReadMeter() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const period = params.get('period') ?? currentPeriod();
  const nav = useNavigate();
  const data = useLiveQuery(async () => {
    const sp = await db.servicePoints.get(id);
    if (!sp) return null;
    return { sp, history: await readingHistory(id, period), current: await db.readings.where('[servicePointId+period]').equals([id, period]).first(), tariff: await db.tariffs.get(sp.category) };
  }, [id, period]);
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');

  if (!data) return <Card><p className="muted">Service point not on this device.</p></Card>;
  const { sp, history, current, tariff } = data;
  const last = history.at(-1);
  const consumptions = history.map((h) => h.consumption);
  const numeric = value === '' ? null : Number(value);
  const calc = numeric !== null && last ? computeConsumption(last.value, numeric, sp.dialDigits) : null;
  const anomalies = calc ? [...calc.anomalies, ...detectAnomalies(calc.consumption, consumptions)] : [];
  const estimate = tariff && calc ? priceConsumption(calc.consumption, tariff) : null;

  const save = async (noAccess: boolean) => {
    const readingId = current?.id ?? crypto.randomUUID();
    const consumption = noAccess ? averageConsumption(consumptions) : calc?.consumption ?? 0;
    const row: Reading = {
      id: readingId, servicePointId: sp.id, period, value: noAccess ? (last?.value ?? 0) + consumption : numeric ?? 0, consumption,
      readType: noAccess ? 'ESTIMATED' : 'ACTUAL', anomalies: noAccess ? ['ESTIMATED'] : anomalies,
      reviewStatus: !noAccess && needsReview(anomalies) ? 'PENDING' : 'NOT_REQUIRED', note, billed: false, _pending: 1,
    };
    await db.transaction('rw', db.readings, db.outbox, async () => {
      await db.readings.put(row);
      await syncManager.enqueue(
        'reading', 'capture',
        { id: readingId, servicePointId: sp.id, period, value: noAccess ? null : numeric, noAccess, readAt: new Date().toISOString(), note: note || undefined },
        current ? undefined : { table: 'readings', id: readingId },
      );
    });
    nav(-1);
  };

  return (
    <Card title={`${sp.meterNo} · ${period}`}>
      <p className="muted">{sp.accountNo} · {sp.holderLabel} · {sp.category} · {sp.dialDigits}-digit dial</p>
      <div className="grid">
        <Stat label="Previous index" value={last?.value ?? '—'} />
        <Stat label="Avg consumption" value={`${averageConsumption(consumptions)} m³`} />
      </div>
      {current?.reviewStatus === 'REREAD' && <p className="error">Supervisor requested a re-read{current.note ? `: ${current.note}` : ''}.</p>}
      <Field label="Current index (m³)">
        <input className="big-amount" inputMode="numeric" pattern="\d*" value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, sp.dialDigits))} autoFocus />
      </Field>
      {calc && (
        <div className="grid" style={{ marginTop: '0.75rem' }}>
          <Stat label="Consumption" value={`${calc.consumption} m³`} tone={anomalies.length ? 'warn' : 'ok'} />
          {estimate && tariff && <Stat label="Est. charges" value={formatMinor(estimate.total, tariff.currency)} />}
        </div>
      )}
      {anomalies.length > 0 && <p className="error">Check: {anomalies.join(', ')}{needsReview(anomalies) ? ' - will be sent for supervisor review.' : ''}</p>}
      <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. meter glass cracked" /></Field>
      <div className="row" style={{ marginTop: '0.75rem' }}>
        <button onClick={() => void save(true)} style={{ flex: 1 }}>No access</button>
        <button className="primary" disabled={numeric === null} onClick={() => void save(false)} style={{ flex: 2 }}>Save reading</button>
      </div>
    </Card>
  );
}
