/**
 * The three DynamoDB table names live in ONE module
 * (packages/app/provider/dynamodb/table-names.ts). Staging points at its own
 * tables through env vars, so a hard-coded name in app code would silently send
 * staging traffic to production.
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { resolveTableNames, DEFAULT_TABLE_NAMES } from '@my/app/provider/dynamodb/table-names'

describe('resolveTableNames', () => {
  it('defaults to the production tables when env is unset', () => {
    expect(resolveTableNames({})).toEqual({
      admin: 'tee-admin',
      schedules: 'tee-schedules',
      syncStatus: 'tee-sync-status',
    })
    expect(DEFAULT_TABLE_NAMES.admin).toBe('tee-admin')
  })

  it('reads each name from its env var', () => {
    expect(
      resolveTableNames({
        DYNAMODB_TABLE_ADMIN: 'staging-tee-admin',
        DYNAMODB_TABLE_SCHEDULES: 'staging-tee-schedules',
        DYNAMODB_TABLE_SYNC_STATUS: 'staging-tee-sync-status',
      })
    ).toEqual({
      admin: 'staging-tee-admin',
      schedules: 'staging-tee-schedules',
      syncStatus: 'staging-tee-sync-status',
    })
  })

  it('still honours the older DYNAMODB_TABLE for the admin table; the new var wins', () => {
    expect(resolveTableNames({ DYNAMODB_TABLE: 'old-name' }).admin).toBe('old-name')
    expect(resolveTableNames({ DYNAMODB_TABLE: 'old-name', DYNAMODB_TABLE_ADMIN: 'new-name' }).admin).toBe('new-name')
  })

  it('ignores blank values', () => {
    expect(resolveTableNames({ DYNAMODB_TABLE_ADMIN: '  ' }).admin).toBe('tee-admin')
  })
})

describe('no hard-coded table names in app code', () => {
  const repoRoot = resolve(__dirname, '../../..')
  const roots = ['apps/next', 'packages/app', 'packages/ui']
  // Intentionally names production tables: the config module itself, tests, one-off scripts.
  const allow = (rel: string) =>
    rel === 'packages/app/provider/dynamodb/table-names.ts' ||
    // Standalone one-off script / optimisation preset that name production tables on purpose.
    rel === 'packages/app/provider/dynamodb/setup-test-schedule.mjs' ||
    rel === 'packages/app/services/dynamodb-optimization.ts' ||
    // 'tee-admin' there is an HKDF salt for token encryption, not a table name.
    rel === 'apps/next/utils/announcements/drive-secrets.ts' ||
    rel.startsWith('apps/next/tests/') ||
    rel.startsWith('apps/next/scripts/') ||
    rel.startsWith('apps/next/e2e/') ||
    /\.(test|spec)\.[tj]sx?$/.test(rel)
  const skipDirs = new Set(['node_modules', '.next', 'dist', '.turbo', 'coverage'])
  const pattern = /['"`](tee-admin|tee-schedules|tee-sync-status)['"`]/

  function walk(dir: string, out: string[]) {
    for (const name of readdirSync(dir)) {
      if (skipDirs.has(name)) continue
      const full = join(dir, name)
      const st = statSync(full)
      if (st.isDirectory()) walk(full, out)
      else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) out.push(full)
    }
  }

  it('finds none outside the config module', () => {
    const files: string[] = []
    for (const r of roots) walk(join(repoRoot, r), files)
    const offenders: string[] = []
    for (const f of files) {
      const rel = relative(repoRoot, f)
      if (allow(rel)) continue
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const t = line.trim()
          if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) return
          if (pattern.test(line)) offenders.push(`${rel}:${i + 1}`)
        })
    }
    expect(offenders).toEqual([])
  })
})
