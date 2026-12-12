/**
 * Alert policies whose open incident disables billing. The names match
 * `monitoring/*.json`. Another policy, or a test notification, does nothing:
 * a stray message must not take the project offline.
 */
const KILL_POLICIES: ReadonlySet<string> = new Set(['cost-guard storage egress', 'cost-guard hosting egress']);
/** The only budget amount type that is a fixed limit. "Last month's spend" moves with spending. */
const FIXED_BUDGET_TYPE = 'SPECIFIED_AMOUNT';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decodeData(data: string | undefined): unknown {
  if (!data) return undefined;
  try {
    return JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
  } catch {
    return undefined;
  }
}

/** Cloud Billing budget notification: https://cloud.google.com/billing/docs/how-to/budgets-programmatic-notifications */
function readBudget(body: Record<string, unknown>): Trigger | undefined {
  const { costAmount, budgetAmount, budgetAmountType, currencyCode } = body;
  if (typeof costAmount !== 'number' || typeof budgetAmount !== 'number') return undefined;
  return {
    kind: 'budget',
    costAmount,
    budgetAmount,
    ...(typeof budgetAmountType === 'string' ? { budgetAmountType } : {}),
    ...(typeof currencyCode === 'string' ? { currencyCode } : {}),
  };
}

/** Cloud Monitoring Pub/Sub notification, schema version 1.2. */
function readAlert(body: Record<string, unknown>): Trigger | undefined {
  const { incident } = body;
  if (!isRecord(incident) || typeof incident.state !== 'string') return undefined;
  return {
    kind: 'alert',
    open: incident.state.toLowerCase() === 'open',
    policyName: typeof incident.policy_name === 'string' ? incident.policy_name : '',
  };
}

function money(amount: number, currencyCode: string | undefined): string {
  return currencyCode ? `${amount} ${currencyCode}` : String(amount);
}

export type Trigger =
  | { kind: 'budget'; costAmount: number; budgetAmount: number; budgetAmountType?: string; currencyCode?: string }
  | { kind: 'alert'; open: boolean; policyName: string }
  | { kind: 'unknown' };

export interface Decision {
  /** True: disable billing for the project. */
  act: boolean;
  detail: string;
  /** True: a setting keeps cost-guard from ever acting on this signal. */
  misconfigured?: boolean;
}

/** Reads a Pub/Sub message's base64 `data`. */
export function parseMessage(data: string | undefined): Trigger {
  const body = decodeData(data);
  if (!isRecord(body)) return { kind: 'unknown' };
  return readBudget(body) ?? readAlert(body) ?? { kind: 'unknown' };
}

/**
 * The budget's own amount is the limit, so raising it in the console, which
 * works while billing is off, keeps a restore within the month from tripping again.
 */
export function decide(trigger: Trigger): Decision {
  switch (trigger.kind) {
    case 'budget': {
      const cost = money(trigger.costAmount, trigger.currencyCode);
      const limit = money(trigger.budgetAmount, trigger.currencyCode);
      const amountType = trigger.budgetAmountType;
      if (amountType !== undefined && amountType !== FIXED_BUDGET_TYPE) {
        return {
          act: false,
          misconfigured: true,
          detail: `Budget amount type ${amountType} is no fixed limit. Give the budget a specified amount.`,
        };
      }
      if (trigger.budgetAmount <= 0) {
        return {
          act: false,
          misconfigured: true,
          detail: `Budget amount ${limit} is no limit. Give the budget a specified amount above 0.`,
        };
      }
      if (trigger.costAmount < trigger.budgetAmount) {
        return { act: false, detail: `Budget cost ${cost} is below ${limit}.` };
      }
      return { act: true, detail: `Budget cost ${cost} reached ${limit}.` };
    }
    case 'alert': {
      if (!trigger.open) return { act: false, detail: `Alert "${trigger.policyName}" closed.` };
      if (!KILL_POLICIES.has(trigger.policyName)) {
        return { act: false, detail: `Alert "${trigger.policyName}" is not a cost-guard policy.` };
      }
      return { act: true, detail: `Alert "${trigger.policyName}" opened.` };
    }
    case 'unknown':
      return { act: false, detail: 'The message is neither a budget notification nor an alert.' };
  }
}
