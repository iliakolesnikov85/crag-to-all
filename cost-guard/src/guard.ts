import type { GuardConfig } from './config';
import type { GoogleApi } from './googleApi';
import type { Log } from './log';
import { decide, parseMessage } from './trigger';

const BILLING_API = 'https://cloudbilling.googleapis.com/v1';
const RESOURCE_MANAGER_API = 'https://cloudresourcemanager.googleapis.com/v1';
/** Setting a project's billing account to none needs this permission on the project. */
const UNLINK_PERMISSION = 'resourcemanager.projects.deleteBillingAssignment';
/**
 * An open incident notifies again every 30 minutes and budget notifications
 * come several times a day, so an older message is a leftover, such as one
 * Pub/Sub still retries from before a shutdown. Acting on it would undo a restore.
 */
const MAX_MESSAGE_AGE_MS = 60 * 60 * 1000;

/** https://cloud.google.com/billing/docs/reference/rest/v1/ProjectBillingInfo */
interface ProjectBillingInfo {
  billingAccountName?: string;
  billingEnabled?: boolean;
}

/** https://cloud.google.com/resource-manager/reference/rest/v1/projects/testIamPermissions */
interface TestIamPermissionsResponse {
  permissions?: string[];
}

function billingInfoUrl(projectId: string): string {
  return `${BILLING_API}/projects/${encodeURIComponent(projectId)}/billingInfo`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Milliseconds since Pub/Sub accepted the message, or undefined when its time is missing or unreadable. */
function messageAgeMs(publishTime: string | undefined, now: number): number | undefined {
  const published = publishTime ? Date.parse(publishTime) : Number.NaN;
  return Number.isNaN(published) ? undefined : now - published;
}

/** True when the function's own account holds the permission a live run needs. */
async function canUnlink(api: GoogleApi, projectId: string): Promise<boolean> {
  const url = `${RESOURCE_MANAGER_API}/projects/${encodeURIComponent(projectId)}:testIamPermissions`;
  const result = await api.request<TestIamPermissionsResponse>('POST', url, { permissions: [UNLINK_PERMISSION] });
  return result.permissions?.includes(UNLINK_PERMISSION) ?? false;
}

/** Logs what a live run would do, and whether it would be allowed to. */
async function logDryRun(api: GoogleApi, log: Log, projectId: string, account: string, detail: string): Promise<void> {
  const fields = { projectId, account };
  const plan = `${detail} Dry run: would disable billing for ${projectId} (${account}).`;
  let allowed: boolean;
  try {
    allowed = await canUnlink(api, projectId);
  } catch (error) {
    log('WARNING', `${plan} Could not check ${UNLINK_PERMISSION}: ${errorText(error)}`, fields);
    return;
  }
  if (allowed) {
    log('WARNING', `${plan} The service account holds ${UNLINK_PERMISSION}.`, fields);
  } else {
    log('ERROR', `${plan} A live run would fail: the service account lacks ${UNLINK_PERMISSION}.`, fields);
  }
}

/** Unlinks the project from its billing account, unless it is unlinked already. */
async function disableBilling(api: GoogleApi, config: GuardConfig, log: Log, detail: string): Promise<void> {
  const { projectId, dryRun } = config;
  const url = billingInfoUrl(projectId);
  const info = await api.request<ProjectBillingInfo>('GET', url);
  const account = info.billingAccountName ?? '';
  if (!info.billingEnabled) {
    log('INFO', `${detail} Billing for ${projectId} is already disabled.`, { projectId });
    return;
  }
  if (dryRun) {
    await logDryRun(api, log, projectId, account, detail);
    return;
  }
  await api.request<ProjectBillingInfo>('PUT', url, { billingAccountName: '' });
  // ERROR, so Error Reporting and log alerts show it. The account is the one to link again on restore.
  log('ERROR', `${detail} Disabled billing for ${projectId}. It was linked to ${account}. See cost-guard/README.md, Restore.`, {
    projectId,
    account,
  });
}

/** One Pub/Sub message, as Eventarc delivers it. */
export interface GuardMessage {
  /** Base64 JSON body. */
  data?: string;
  /** RFC 3339 time at which Pub/Sub accepted the message. */
  publishTime?: string;
}

export interface GuardDeps {
  api: GoogleApi;
  config: GuardConfig;
  log: Log;
  /** Current time, in milliseconds since the epoch. */
  now: () => number;
}

/**
 * Handles one Pub/Sub message: a budget notification or a Cloud Monitoring
 * incident. Rejects when a Billing API call failed, so Pub/Sub retries. Each
 * run reads the billing state first, so a retry or a repeat message is safe,
 * and a message over an hour old is skipped, so a leftover cannot undo a restore.
 */
export async function runGuard(deps: GuardDeps, message: GuardMessage): Promise<void> {
  const { api, config, log, now } = deps;
  const decision = decide(parseMessage(message.data));
  if (!decision.act) {
    log(decision.misconfigured ? 'WARNING' : 'INFO', decision.detail);
    return;
  }
  const age = messageAgeMs(message.publishTime, now());
  if (age !== undefined && age > MAX_MESSAGE_AGE_MS) {
    const minutes = Math.round(age / 60_000);
    log('WARNING', `${decision.detail} Skipped: the message was published ${minutes} minutes ago. A cause that lasts sends a new one.`, {
      publishTime: message.publishTime,
    });
    return;
  }
  try {
    await disableBilling(api, config, log, decision.detail);
  } catch (error) {
    log('ERROR', `${decision.detail} Could not disable billing for ${config.projectId}. Pub/Sub retries the message.`, {
      projectId: config.projectId,
      error: errorText(error),
    });
    throw error;
  }
}
