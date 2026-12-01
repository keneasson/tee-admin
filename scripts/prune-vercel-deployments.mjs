#!/usr/bin/env node
/**
 * Prune Vercel deployments down to what a fix-forward team needs (owner,
 * 2026-12-01): history lives in git, we fix forward rather than revert, so the
 * only old build worth keeping is ONE production build to go back to in an
 * emergency. Deployment Storage is capped (10 GB on the free tier) and agentic
 * development builds many times a day.
 *
 * For each project it KEEPS:
 *   - the live production deployment (the project's production target),
 *   - whatever the project's own domains serve (e.g. staging.tee-admin.com),
 *   - ONE rollback: the newest ready production build older than the live one,
 *   - the newest ready staging build (echadhub's staging has no custom domain),
 *   - anything still building or queued,
 * and deletes everything else: old previews, old staging builds, failed and
 * cancelled builds, older production builds.
 *
 * Env:
 *   VERCEL_TOKEN   (required) a Vercel access token
 *   VERCEL_TEAM_ID (required) the team id (team_…)
 *   PROJECTS       default "tee-admin,echadhub"
 *   DRY_RUN        "true" to log what would be deleted without deleting
 *
 * Run locally:  DRY_RUN=true VERCEL_TOKEN=… VERCEL_TEAM_ID=team_… node scripts/prune-vercel-deployments.mjs
 */
import { pathToFileURL } from 'node:url'

const IN_FLIGHT = new Set(['BUILDING', 'QUEUED', 'INITIALIZING'])
const idOf = (d) => d.uid || d.id
const stateOf = (d) => d.state || d.readyState
const refOf = (d) => d.meta?.githubCommitRef

/**
 * The deployments to keep, each with why. Pure: no network.
 * @param {{ deployments: any[], productionId: string | null, domainDeploymentIds: string[] }} input
 * @returns {Map<string, string>} deployment id → reason kept
 */
export function selectKeep({ deployments, productionId, domainDeploymentIds }) {
  const keep = new Map()
  const add = (id, why) => {
    if (id && !keep.has(id)) keep.set(id, why)
  }
  const newestFirst = [...deployments].sort((a, b) => (b.created || 0) - (a.created || 0))

  add(productionId, 'live production')
  for (const id of domainDeploymentIds) add(id, 'served by a project domain')

  // One rollback: the newest ready production build OLDER than the live one.
  // (After a rollback the live build is not the newest; never keep the bad newer one as "rollback".)
  const live = deployments.find((d) => idOf(d) === productionId)
  const rollback = newestFirst.find(
    (d) =>
      idOf(d) !== productionId &&
      d.target === 'production' &&
      stateOf(d) === 'READY' &&
      (!live || (d.created || 0) < (live.created || 0))
  )
  if (rollback) add(idOf(rollback), 'one production build to go back to')

  const staging = newestFirst.find((d) => refOf(d) === 'staging' && stateOf(d) === 'READY')
  if (staging) add(idOf(staging), 'newest staging')

  for (const d of deployments) if (IN_FLIGHT.has(stateOf(d))) add(idOf(d), 'still building')
  return keep
}

async function main() {
  const TOKEN = process.env.VERCEL_TOKEN
  const TEAM = process.env.VERCEL_TEAM_ID
  const PROJECTS = (process.env.PROJECTS || 'tee-admin,echadhub').split(',').map((s) => s.trim()).filter(Boolean)
  const DRY_RUN = String(process.env.DRY_RUN || '').toLowerCase() === 'true'

  if (!TOKEN || !TEAM) {
    console.error('ERROR: VERCEL_TOKEN and VERCEL_TEAM_ID are required. Nothing deleted.')
    process.exit(1)
  }

  const api = async (path, method = 'GET') => {
    const url = `https://api.vercel.com${path}${path.includes('?') ? '&' : '?'}teamId=${TEAM}`
    const res = await fetch(url, { method, headers: { Authorization: `Bearer ${TOKEN}` } })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`${method} ${path} -> ${res.status} ${body.slice(0, 200)}`)
    }
    return method === 'GET' ? res.json() : {}
  }

  const pages = async (path, key) => {
    const all = []
    let until
    for (let i = 0; i < 100; i++) {
      const d = await api(`${path}${path.includes('?') ? '&' : '?'}limit=100${until ? `&until=${until}` : ''}`)
      const batch = d[key] || []
      all.push(...batch)
      until = d.pagination && d.pagination.next
      if (!until || batch.length === 0) break
    }
    return all
  }

  let deleted = 0
  let failed = 0
  let projectErrors = 0

  for (const project of PROJECTS) {
    try {
      const info = await api(`/v9/projects/${encodeURIComponent(project)}`)
      const productionId = info?.targets?.production?.id || null
      const domains = new Set((await pages(`/v9/projects/${info.id}/domains`, 'domains')).map((d) => d.name))
      // Only the project's own domains: Vercel's per-branch aliases (…-git-<branch>-…)
      // keep pointing at old previews and must not keep them alive.
      const domainDeploymentIds = (await pages(`/v4/aliases?projectId=${info.id}`, 'aliases'))
        .filter((a) => domains.has(a.alias))
        .map((a) => a.deploymentId)
      const deployments = await pages(`/v6/deployments?projectId=${info.id}`, 'deployments')

      const keep = selectKeep({ deployments, productionId, domainDeploymentIds })
      const toDelete = deployments.filter((d) => !keep.has(idOf(d)))

      console.log(`\n[${project}] total=${deployments.length} keep=${keep.size} delete=${toDelete.length}${DRY_RUN ? ' (DRY_RUN)' : ''}`)
      for (const d of deployments.filter((x) => keep.has(idOf(x)))) {
        console.log(`  keep   ${d.url}  ${refOf(d) || ''}  (${keep.get(idOf(d))})`)
      }
      for (const d of toDelete) {
        console.log(`  delete ${d.url}  ${refOf(d) || ''}  ${stateOf(d)}`)
        if (DRY_RUN) continue
        try {
          await api(`/v13/deployments/${idOf(d)}`, 'DELETE')
          deleted++
        } catch (e) {
          failed++
          console.error(`  delete failed ${idOf(d)}: ${e.message}`)
        }
      }
    } catch (e) {
      projectErrors++
      console.error(`[${project}] ERROR: ${e.message}`)
    }
  }

  console.log(`\nTOTAL ${DRY_RUN ? '(dry run, nothing deleted)' : `deleted=${deleted}`} failures=${failed} projectErrors=${projectErrors}`)
  // A project that could not be read fails the job; a single flaky delete does not.
  process.exit(projectErrors > 0 ? 1 : 0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
