import { useLiveQuery } from 'dexie-react-hooks';
import { Card, Empty } from '../components/ui';
import { db } from '../db/local';
import { syncManager } from '../sync/manager';

export function Review() {
  const items = useLiveQuery(async () => {
    const flagged = await db.readings.where('reviewStatus').equals('PENDING').toArray();
    return Promise.all(flagged.map(async (r) => ({ r, sp: await db.servicePoints.get(r.servicePointId) })));
  }, [], []);

  const decide = async (id: string, decision: 'ACCEPT' | 'REREAD') => {
    await db.readings.update(id, { reviewStatus: decision === 'ACCEPT' ? 'ACCEPTED' : 'REREAD', _pending: 1 });
    await syncManager.enqueue('reading', 'review', { id, decision });
  };

  return (
    <Card title="Flagged readings (supervisor)">
      {items.length === 0 && <Empty>No readings awaiting review.</Empty>}
      <ul className="list">
        {items.map(({ r, sp }) => (
          <li key={r.id}>
            <div>
              <strong>{sp?.meterNo ?? r.servicePointId} · {r.period}</strong>
              <p className="muted">index {r.value} · {r.consumption} m³ · {r.anomalies.join(', ')} {r.note ? `· "${r.note}"` : ''}</p>
            </div>
            <div className="row">
              <button onClick={() => void decide(r.id, 'REREAD')}>Re-read</button>
              <button className="primary" onClick={() => void decide(r.id, 'ACCEPT')}>Accept</button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
