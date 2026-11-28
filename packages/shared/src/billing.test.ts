import { describe, expect, it } from 'vitest';
import { allocatePayment, computeConsumption, detectAnomalies, needsReview, priceConsumption, type Tariff } from './billing';

describe('computeConsumption', () => {
  it('handles normal reads and dial rollover', () => {
    expect(computeConsumption(1200, 1230, 5)).toEqual({ consumption: 30, anomalies: [] });
    expect(computeConsumption(99_950, 30, 5)).toEqual({ consumption: 80, anomalies: ['ROLLOVER'] });
    expect(computeConsumption(1230, 1200, 5)).toEqual({ consumption: 0, anomalies: ['NEGATIVE'] });
  });
});

describe('detectAnomalies', () => {
  const history = [20, 22, 18, 21];
  it('flags spikes, drops and zero', () => {
    expect(detectAnomalies(90, history)).toEqual(['HIGH']);
    expect(detectAnomalies(2, history)).toEqual(['LOW']);
    expect(detectAnomalies(0, history)).toEqual(['ZERO']);
    expect(detectAnomalies(23, history)).toEqual([]);
    expect(needsReview(['HIGH'])).toBe(true);
    expect(needsReview(['ZERO'])).toBe(false);
  });
});

describe('priceConsumption', () => {
  const tariff: Tariff = {
    category: 'RESIDENTIAL', currency: 'USD', fixedCharge: 200, minimumCharge: 500,
    blocks: [{ upTo: 10, price: 30 }, { upTo: 30, price: 50 }, { upTo: null, price: 90 }],
  };
  it('prices increasing blocks', () => {
    const r = priceConsumption(35, tariff);
    expect(r.total).toBe(200 + 10 * 30 + 20 * 50 + 5 * 90);
    expect(r.lines.map((l) => l.quantity)).toEqual([1, 10, 20, 5]);
  });
  it('applies the minimum charge', () => {
    expect(priceConsumption(2, tariff).total).toBe(500);
  });
});

describe('allocatePayment', () => {
  it('settles oldest bills first', () => {
    const r = allocatePayment(1500, [
      { id: 'b2', issueDate: '2026-02-01', balance: 1000 },
      { id: 'b1', issueDate: '2026-01-01', balance: 800 },
    ]);
    expect(r.allocations).toEqual([{ billId: 'b1', amount: 800 }, { billId: 'b2', amount: 700 }]);
    expect(r.credit).toBe(0);
  });
});
