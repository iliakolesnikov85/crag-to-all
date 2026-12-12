import { describe, expect, it } from 'vitest';
import { decide, parseMessage } from './trigger';

function encode(body: unknown): string {
  return Buffer.from(JSON.stringify(body)).toString('base64');
}

function budget(costAmount: number, budgetAmount = 10, budgetAmountType = 'SPECIFIED_AMOUNT'): string {
  return encode({
    budgetDisplayName: 'crag-to-all',
    costAmount,
    costIntervalStart: '2026-12-01T08:00:00Z',
    budgetAmount,
    budgetAmountType,
    currencyCode: 'USD',
  });
}

function incident(policyName: string, state: string): string {
  return encode({ version: '1.2', incident: { incident_id: 'i1', policy_name: policyName, state } });
}

describe('parseMessage', () => {
  it('reads a budget notification', () => {
    expect(parseMessage(budget(12.5))).toEqual({
      kind: 'budget',
      costAmount: 12.5,
      budgetAmount: 10,
      budgetAmountType: 'SPECIFIED_AMOUNT',
      currencyCode: 'USD',
    });
  });

  it('reads a Monitoring incident', () => {
    expect(parseMessage(incident('cost-guard storage egress', 'open'))).toEqual({
      kind: 'alert',
      open: true,
      policyName: 'cost-guard storage egress',
    });
  });

  it('marks empty, non-JSON and unrelated messages unknown', () => {
    expect(parseMessage(undefined)).toEqual({ kind: 'unknown' });
    expect(parseMessage(Buffer.from('not json').toString('base64'))).toEqual({ kind: 'unknown' });
    expect(parseMessage(encode({ hello: 'world' }))).toEqual({ kind: 'unknown' });
    expect(parseMessage(encode([1, 2]))).toEqual({ kind: 'unknown' });
    expect(parseMessage(encode({ costAmount: 12 }))).toEqual({ kind: 'unknown' });
  });
});

describe('decide', () => {
  it('does nothing while the budget cost is below the budget amount', () => {
    expect(decide(parseMessage(budget(9.99)))).toEqual({ act: false, detail: 'Budget cost 9.99 USD is below 10 USD.' });
  });

  it('disables billing once the budget cost reaches the budget amount', () => {
    for (const cost of [10, 250]) {
      expect(decide(parseMessage(budget(cost)))).toEqual({ act: true, detail: `Budget cost ${cost} USD reached 10 USD.` });
    }
  });

  it('follows a raised budget amount, so a restore within the month holds', () => {
    expect(decide(parseMessage(budget(12, 30)))).toMatchObject({ act: false });
  });

  it('never acts on a budget with no amount, and flags the setting', () => {
    expect(decide(parseMessage(budget(5, 0)))).toMatchObject({
      act: false,
      misconfigured: true,
      detail: expect.stringContaining('no limit'),
    });
  });

  it('never acts on a budget whose amount follows last month, and flags the setting', () => {
    expect(decide(parseMessage(budget(5, 5, 'LAST_MONTH_COST')))).toEqual({
      act: false,
      misconfigured: true,
      detail: 'Budget amount type LAST_MONTH_COST is no fixed limit. Give the budget a specified amount.',
    });
  });

  it('treats a budget notification with no amount type as a specified amount', () => {
    expect(decide(parseMessage(encode({ costAmount: 11, budgetAmount: 10 })))).toMatchObject({ act: true });
  });

  it('disables billing on an open incident of either cost-guard alert', () => {
    expect(decide(parseMessage(incident('cost-guard storage egress', 'open')))).toEqual({
      act: true,
      detail: 'Alert "cost-guard storage egress" opened.',
    });
    expect(decide(parseMessage(incident('cost-guard hosting egress', 'OPEN')))).toMatchObject({ act: true });
  });

  it('ignores closed incidents, other policies and test notifications', () => {
    expect(decide(parseMessage(incident('cost-guard storage egress', 'closed')))).toMatchObject({ act: false });
    expect(decide(parseMessage(incident('Test policy', 'open')))).toMatchObject({ act: false });
    expect(decide({ kind: 'unknown' })).toMatchObject({ act: false });
  });

  it('ignores policies named like built-in object keys', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(decide(parseMessage(incident(name, 'open')))).toMatchObject({ act: false });
    }
  });
});
