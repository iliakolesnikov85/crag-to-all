/** Required, so a deploy to another project never aims at `crag-to-all` by default. */
function readProjectId(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  if (!value) throw new Error('PROJECT_ID must name the project whose billing cost-guard disables');
  return value;
}

/** Throws on anything but true or false, so a typo like `DRY_RUN=1` does not run live. */
function readDryRun(raw: string | undefined): boolean {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === '' || value === 'false') return false;
  if (value === 'true') return true;
  throw new Error(`DRY_RUN must be true or false, got "${raw}"`);
}

export interface GuardConfig {
  /** Project whose billing is disabled. */
  projectId: string;
  /** Read and log only. */
  dryRun: boolean;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): GuardConfig {
  return {
    projectId: readProjectId(env.PROJECT_ID),
    dryRun: readDryRun(env.DRY_RUN),
  };
}
