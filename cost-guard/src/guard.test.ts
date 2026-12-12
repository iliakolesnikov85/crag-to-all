import { beforeEach, describe, expect, it } from 'vitest';
import type { GuardConfig } from './config';
import { GoogleApiError, type GoogleApi, type HttpMethod } from './googleApi';
import { runGuard, type GuardDeps } from './guard';
import type { Log, Severity } from './log';

const BILLING_URL = 'https://cloudbilling.googleapis.com/v1/projects/demo/billingInfo';
const PERMISSIONS_URL = 'https://cloudresourcemanager.googleapis.com/v1/projects/demo:testIamPermissions';
const UNLINK_PERMISSION = 'resourcemanager.projects.deleteBillingAssignment';
const ACCOUNT = 'billingAccounts/000000-000000-000000';
const NOW = Date.parse('2026-12-11T12:00:00Z');
const JUST_NOW = '2026-12-11T11:59:30Z';

interface Call {
  method: HttpMethod;
  url: string;
  body?: unknown;
}

interface Entry {
  severity: Severity;
  message: string;
}

/** The Cloud Billing API and the project's permission check for one project, in memory. */
class FakeBillingApi implements GoogleApi {
  readonly calls: Call[] = [];
  account = ACCOUNT;
  granted: string[] = [UNLINK_PERMISSION];
  failure: Error | undefined;
  permissionCheckFailure: Error | undefined;

  async request<T>(method: HttpMethod, url: string, body?: unknown): Promise<T> {
    this.calls.push({ method, url, ...(body === undefined ? {} : { body }) });
    if (this.failure) throw this.failure;
    if (method === 'POST' && url === PERMISSIONS_URL) {
      if (this.permissionCheckFailure) throw this.permissionCheckFailure;
      const asked = (body as { permissions: string[] }).permissions;
      const permissions = asked.filter((permission) => this.granted.includes(permission));
      // Like the real API, which leaves the field out when none is held.
      return (permissions.length ? { permissions } : {}) as T;
    }
    if (url !== BILLING_URL) throw new GoogleApiError(404, `${method} ${url}: not found`);
    if (method === 'PUT') this.account = (body as { billingAccountName: string }).billingAccountName;
    return { name: 'projects/demo/billingInfo', billingAccountName: this.account, billingEnabled: this.account !== '' } as T;
  }
}

function encode(body: unknown): string {
  return Buffer.from(JSON.stringify(body)).toString('base64');
}

function budget(costAmount: number): string {
  return encode({ costAmount, budgetAmount: 10, costIntervalStart: '2026-12-01T08:00:00Z', currencyCode: 'USD' });
}

function alert(policyName: string, state = 'open'): string {
  return encode({ version: '1.2', incident: { policy_name: policyName, state } });
}

describe('runGuard', () => {
  let api: FakeBillingApi;
  let entries: Entry[];
  const log: Log = (severity, message) => entries.push({ severity, message });
  const deps = (config: Partial<GuardConfig> = {}): GuardDeps => ({
    api,
    config: { projectId: 'demo', dryRun: false, ...config },
    log,
    now: () => NOW,
  });
  const run = (data: string | undefined, config: Partial<GuardConfig> = {}) =>
    runGuard(deps(config), { data, publishTime: JUST_NOW });
  const puts = () => api.calls.filter((call) => call.method === 'PUT');

  beforeEach(() => {
    api = new FakeBillingApi();
    entries = [];
  });

  it('disables billing on an open cost-guard alert and logs the account to link again', async () => {
    await run(alert('cost-guard storage egress'));

    expect(puts()).toEqual([{ method: 'PUT', url: BILLING_URL, body: { billingAccountName: '' } }]);
    expect(api.account).toBe('');
    expect(entries).toContainEqual({ severity: 'ERROR', message: expect.stringContaining(ACCOUNT) });
  });

  it('disables billing once the budget cost reaches the budget amount', async () => {
    await run(budget(10));

    expect(api.account).toBe('');
  });

  it('does not unlink again when billing is already disabled', async () => {
    api.account = '';

    await run(alert('cost-guard hosting egress'));

    expect(api.calls).toEqual([{ method: 'GET', url: BILLING_URL }]);
    expect(entries.at(-1)?.message).toContain('already disabled');
  });

  it('skips a message published over an hour ago, so a leftover cannot undo a restore', async () => {
    await runGuard(deps(), { data: alert('cost-guard storage egress'), publishTime: '2026-12-11T10:30:00Z' });

    expect(api.calls).toEqual([]);
    expect(entries.at(-1)).toEqual({ severity: 'WARNING', message: expect.stringContaining('published 90 minutes ago') });
  });

  it('acts on a message published within the hour, and on one with no readable publish time', async () => {
    for (const publishTime of ['2026-12-11T11:05:00Z', undefined, 'not a time']) {
      api.account = ACCOUNT;

      await runGuard(deps(), { data: alert('cost-guard storage egress'), publishTime });

      expect(api.account).toBe('');
    }
  });

  it('only reads in a dry run, and confirms that a live run may unlink', async () => {
    await run(alert('cost-guard storage egress'), { dryRun: true });

    expect(puts()).toEqual([]);
    expect(api.account).toBe(ACCOUNT);
    expect(api.calls).toContainEqual({ method: 'POST', url: PERMISSIONS_URL, body: { permissions: [UNLINK_PERMISSION] } });
    expect(entries.at(-1)).toEqual({
      severity: 'WARNING',
      message: expect.stringMatching(/Dry run: would disable billing for demo .*holds resourcemanager/),
    });
  });

  it('reports in a dry run that a live run would fail without the unlink permission', async () => {
    api.granted = [];

    await run(alert('cost-guard storage egress'), { dryRun: true });

    expect(puts()).toEqual([]);
    expect(entries.at(-1)).toEqual({ severity: 'ERROR', message: expect.stringContaining('A live run would fail') });
  });

  it('still reports a dry run when the permission check fails', async () => {
    api.permissionCheckFailure = new GoogleApiError(403, 'Cloud Resource Manager API has not been used');

    await expect(run(alert('cost-guard storage egress'), { dryRun: true })).resolves.toBeUndefined();
    expect(entries.at(-1)).toEqual({ severity: 'WARNING', message: expect.stringContaining('Could not check') });
  });

  it('calls no API for a message that does not call for a shutdown', async () => {
    for (const data of [budget(9.99), alert('cost-guard storage egress', 'closed'), alert('Uptime check'), undefined]) {
      await run(data);
    }

    expect(api.calls).toEqual([]);
    expect(entries.every((entry) => entry.severity === 'INFO')).toBe(true);
  });

  it('warns about a budget that can never shut the project down', async () => {
    await run(encode({ costAmount: 50, budgetAmount: 40, budgetAmountType: 'LAST_MONTH_COST' }));

    expect(api.calls).toEqual([]);
    expect(entries.at(-1)).toEqual({ severity: 'WARNING', message: expect.stringContaining('no fixed limit') });
  });

  it('rejects when the Billing API fails, so Pub/Sub retries', async () => {
    api.failure = new GoogleApiError(403, 'PUT billingInfo failed with 403: permission denied');

    await expect(run(alert('cost-guard storage egress'))).rejects.toThrow('403');
    expect(entries.at(-1)).toEqual({ severity: 'ERROR', message: expect.stringContaining('Pub/Sub retries') });
  });
});
