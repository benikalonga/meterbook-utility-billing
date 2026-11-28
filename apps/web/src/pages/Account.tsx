import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { formatMinor, toMinor } from '@meterbook/shared';
import { Card, Empty, Field } from '../components/ui';
import { db } from '../db/local';
import { syncManager } from '../sync/manager';

export function Account() {
  const { id = '' } = useParams();
  const data = useLiveQuery(async () => ({
    sp: await db.servicePoints.get(id),
    bills: (await db.bills.where('servicePointId').equals(id).toArray()).sort((a, b) => b.period.localeCompare(a.period)),
    payments: await db.payments.where('servicePointId').equals(id).toArray(),
  }), [id]);
  const [amount, setAmount] = useState('');
  const [channel, setChannel] = useState('CASH');
  const [msg, setMsg] = useState<string | null>(null);
  if (!data?.sp) return <Empty>Account not on this device.</Empty>;
  const latest = data.bills[0];
  const currency = latest?.currency ?? 'USD';

  const pay = async () => {
    let minor: number;
    try { minor = toMinor(amount, currency); } catch { return setMsg('Invalid amount'); }
    const pid = crypto.randomUUID();
    await db.transaction('rw', db.payments, db.outbox, async () => {
      await db.payments.put({ id: pid, servicePointId: id, amount: minor, currency, channel, receivedAt: new Date().toISOString(), _pending: 1 });
      await syncManager.enqueue('payment', 'record', { id: pid, servicePointId: id, amount: minor, currency, channel, receivedAt: new Date().toISOString() }, { table: 'payments', id: pid });
    });
    setAmount('');
    setMsg('Payment captured - it will be allocated to the oldest open bill when synced.');
  };

  return (
    <>
      <Card title={`${data.sp.accountNo}`}>
        <p className="muted">{data.sp.holderLabel} · {data.sp.meterNo} · {data.sp.category}</p>
        {latest ? <p><strong>Balance due: {formatMinor(latest.balance, currency)}</strong> (due {latest.dueDate})</p> : <Empty>No bills yet.</Empty>}
      </Card>
      {data.bills.map((b) => (
        <Card key={b.id} title={`${b.billNo} · ${b.period}`} actions={<span className={`tag ${b.status === 'PAID' ? 'tag-ok' : 'tag-warn'}`}>{b.status}</span>}>
          <table>
            <tbody>
              {b.lines.map((l) => <tr key={l.code}><td>{l.label}</td><td className="num">{l.quantity}</td><td className="num">{formatMinor(l.amount, b.currency)}</td></tr>)}
              <tr><td>Arrears</td><td /><td className="num">{formatMinor(b.arrears, b.currency)}</td></tr>
              <tr><td>Paid</td><td /><td className="num">-{formatMinor(b.amountPaid, b.currency)}</td></tr>
            </tbody>
            <tfoot><tr><td>Balance</td><td className="num">{b.consumption} m³</td><td className="num">{formatMinor(b.balance, b.currency)}</td></tr></tfoot>
          </table>
        </Card>
      ))}
      <Card title="Record payment (cashier)">
        <div className="grid">
          <Field label={`Amount (${currency})`}><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Channel">
            <select value={channel} onChange={(e) => setChannel(e.target.value)}><option>CASH</option><option>BANK</option><option>MOBILE_MONEY</option></select>
          </Field>
        </div>
        <button className="primary" style={{ marginTop: '0.75rem' }} disabled={!amount} onClick={() => void pay()}>Capture payment</button>
        {msg && <p className="muted">{msg}</p>}
      </Card>
    </>
  );
}
