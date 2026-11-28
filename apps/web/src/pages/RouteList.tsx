import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, Empty, Stat } from '../components/ui';
import { currentPeriod, db } from '../db/local';
import { useSession } from '../sync/session';

export function RouteList() {
  const { scope } = useSession();
  const routes = scope.split(',').filter(Boolean);
  const [period, setPeriod] = useState(currentPeriod());
  const [filter, setFilter] = useState<'ALL' | 'TODO' | 'DONE'>('TODO');
  const data = useLiveQuery(async () => {
    const sps = (await db.servicePoints.where('routeCode').anyOf(routes).toArray()).sort((a, b) => a.routeCode.localeCompare(b.routeCode) || a.routeSeq - b.routeSeq);
    const readings = await db.readings.where('period').equals(period).toArray();
    const byPoint = new Map(readings.map((r) => [r.servicePointId, r]));
    return sps.map((sp) => ({ sp, reading: byPoint.get(sp.id) }));
  }, [scope, period], []);

  const done = data.filter((d) => d.reading && d.reading.reviewStatus !== 'REREAD').length;
  const visible = data.filter((d) => filter === 'ALL' || (filter === 'DONE') === !!(d.reading && d.reading.reviewStatus !== 'REREAD'));

  return (
    <>
      <Card title={`Route ${routes.join(', ') || '—'}`} actions={<input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} style={{ width: 'auto' }} />}>
        <div className="grid">
          <Stat label="Read" value={`${done} / ${data.length}`} tone={done === data.length && data.length ? 'ok' : undefined} />
          <Stat label="Flagged" value={data.filter((d) => d.reading?.reviewStatus === 'PENDING').length} tone="warn" />
          <Stat label="Re-read requested" value={data.filter((d) => d.reading?.reviewStatus === 'REREAD').length} tone="danger" />
        </div>
        <progress max={data.length || 1} value={done} style={{ width: '100%', marginTop: '0.75rem' }} />
      </Card>
      <Card
        actions={
          <div className="row">
            {(['TODO', 'DONE', 'ALL'] as const).map((f) => (
              <button key={f} className={filter === f ? 'primary' : ''} onClick={() => setFilter(f)}>{f}</button>
            ))}
          </div>
        }
      >
        {visible.length === 0 && <Empty>{data.length ? 'Nothing here.' : 'No service points synced for this route yet.'}</Empty>}
        <ul className="list">
          {visible.map(({ sp, reading }) => (
            <li key={sp.id}>
              <div>
                <strong>#{sp.routeSeq} · {sp.meterNo}</strong>
                <p className="muted">{sp.accountNo} · {sp.category}</p>
              </div>
              <div className="row">
                {reading && <span className={`tag ${reading.reviewStatus === 'PENDING' || reading.reviewStatus === 'REREAD' ? 'tag-warn' : 'tag-ok'}`}>{reading.reviewStatus === 'REREAD' ? 'RE-READ' : reading.readType}{reading._pending ? ' •' : ''}</span>}
                <Link to={`/read/${sp.id}?period=${period}`}><button className={reading ? '' : 'primary'}>{reading ? 'Edit' : 'Read'}</button></Link>
                <Link to={`/account/${sp.id}`}><button>Bills</button></Link>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
