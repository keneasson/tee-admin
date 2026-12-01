import { describe, it, expect } from 'vitest'
import { selectKeep } from '../../../scripts/prune-vercel-deployments.mjs'

/** Fix forward (owner, 2026-12-01): keep the live builds and ONE production build to go back to. */

const dep = (uid: string, created: number, target: 'production' | null, ref: string, state = 'READY') => ({
  uid,
  created,
  target,
  state,
  meta: { githubCommitRef: ref },
})

const kept = (input: Parameters<typeof selectKeep>[0]) => [...(selectKeep(input) as Map<string, string>).keys()].sort()

describe('selectKeep', () => {
  const deployments = [
    dep('prod-new', 100, 'production', 'main'),
    dep('prod-prev', 90, 'production', 'main'),
    dep('prod-old', 80, 'production', 'main'),
    dep('staging-new', 95, null, 'staging'),
    dep('staging-old', 85, null, 'staging'),
    dep('pr-1', 97, null, 'feat/x'),
    dep('failed', 98, 'production', 'main', 'ERROR'),
    dep('cancelled', 99, null, 'staging', 'CANCELED'),
  ]

  it('keeps live production, one rollback and the newest staging; deletes the rest', () => {
    expect(kept({ deployments, productionId: 'prod-new', domainDeploymentIds: ['prod-new', 'staging-new'] })).toEqual([
      'prod-new',
      'prod-prev',
      'staging-new',
    ])
  })

  it('after a rollback, the rollback point is OLDER than the live build, never the bad newer one', () => {
    expect(kept({ deployments, productionId: 'prod-prev', domainDeploymentIds: ['prod-prev'] })).toEqual([
      'prod-old',
      'prod-prev',
      'staging-new',
    ])
  })

  it('keeps whatever a project domain serves, even when it is not the newest', () => {
    expect(kept({ deployments, productionId: 'prod-new', domainDeploymentIds: ['staging-old'] })).toContain('staging-old')
  })

  it('never deletes a build in flight', () => {
    const building = [...deployments, dep('building', 200, null, 'staging', 'BUILDING'), dep('queued', 201, 'production', 'main', 'QUEUED')]
    const k = kept({ deployments: building, productionId: 'prod-new', domainDeploymentIds: [] })
    expect(k).toContain('building')
    expect(k).toContain('queued')
  })

  it('with no production target known, still keeps one ready production build', () => {
    expect(kept({ deployments, productionId: null, domainDeploymentIds: [] })).toEqual(['prod-new', 'staging-new'])
  })
})
