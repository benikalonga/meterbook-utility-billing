import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { formatMinor } from '@meterbook/shared';
import { Card, Field, Stat } from '../components/ui';
import { currentPeriod, db } from '../db/local';
import { syncManager } from '../sync/manager';

export function Billing() {
  const [period, setPeriod] = useState(currentPeriod());
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const stats = useLiveQuery(async () => {
    const readings = await db.readings.where('period').equals(period).toArray();
    const bills = await db.bills.where('period').equals(period).toArray();
    return {
      ready: readings.filter((r) => !r.billed && (r.reviewStatus === 'NOT_REQUIRED' || r.reviewStatus === 'ACCEPTED')).length,
      blocked: readings.filter((r) => r.reviewStatus === 'PENDING' || r.reviewStatus === 'REREAD').length,
      billed: bills.length,
      total: bills.reduce((a, b) => a + b.currentCharges, 0),
    };
  }, [period]);

  return (
    <Card title="Billing run (billing office)">
      <div className="grid">
        <Field label="Period"><input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
        <Field label="Issue date"><input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} /></Field>
      </div>
      <div className="grid" style={{ marginTop: '0.75rem' }}>
        <Stat label="Ready to bill" value={stats?.ready ?? 0} tone="ok" />
        <Stat label="Blocked by review" value={stats?.blocked ?? 0} tone="warn" />
        <Stat label="Bills issued" value={stats?.billed ?? 0} />
        <Stat label="Charges issued" value={formatMinor(stats?.total ?? 0, 'USD')} />
      </div>
      <button className="primary" style={{ marginTop: '0.75rem' }} disabled={!stats?.ready} onClick={() => void syncManager.enqueue('billing', 'run', { period, issueDate })}>
        Issue bills for {period}
      </button>
      <p className="muted">Bills are generated server-side from accepted readings using increasing-block tariffs; unpaid balances roll forward as arrears and existing credit is applied automatically.</p>
    </Card>
  );
}
