/**
 * The ONE place that names the DynamoDB tables.
 *
 * Defaults are the production tables, so behaviour is unchanged when the
 * env vars are unset. Staging (git branch `staging` on Vercel) sets the
 * DYNAMODB_TABLE_* vars to its own `staging-` tables.
 *
 * `DYNAMODB_TABLE` is the older name for the admin table and is still honoured;
 * `DYNAMODB_TABLE_ADMIN` wins if both are set.
 */
export const DEFAULT_TABLE_NAMES = {
  admin: 'tee-admin',
  schedules: 'tee-schedules',
  syncStatus: 'tee-sync-status',
} as const

export function resolveTableNames(env: Record<string, string | undefined> = process.env) {
  const pick = (value: string | undefined, fallback: string): string =>
    value && value.trim() ? value.trim() : fallback
  return {
    admin: pick(env.DYNAMODB_TABLE_ADMIN || env.DYNAMODB_TABLE, DEFAULT_TABLE_NAMES.admin),
    schedules: pick(env.DYNAMODB_TABLE_SCHEDULES, DEFAULT_TABLE_NAMES.schedules),
    syncStatus: pick(env.DYNAMODB_TABLE_SYNC_STATUS, DEFAULT_TABLE_NAMES.syncStatus),
  }
}

export const TABLE_NAMES = resolveTableNames()
