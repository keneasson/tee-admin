/** siteUrl(): the one answer to "where do links point?" (owner, 2026-11-30; ADR-0001). */
import { describe, it, expect } from 'vitest'
import { getTenantById, siteUrl } from '@my/app/config/tenants'

const tee = getTenantById('tee')
const hub = getTenantById('echadhub')

describe('siteUrl', () => {
  it("production: each brand's own site", () => {
    const env = { VERCEL_ENV: 'production', NEXT_PUBLIC_AUTH_URL: 'https://www.tee-admin.com' }
    expect(siteUrl(tee, env)).toBe('https://www.tee-admin.com')
    expect(siteUrl(hub, env)).toBe('https://echadhub.org')
  })
  it("production with no brand: this deployment's site, else the deployment's brand", () => {
    expect(siteUrl(null, { VERCEL_ENV: 'production', NEXT_PUBLIC_AUTH_URL: 'https://echadhub.org/' })).toBe('https://echadhub.org')
    expect(siteUrl(undefined, { VERCEL_ENV: 'production' })).toBe('https://www.tee-admin.com')
  })
  it('staging / previews: always this deployment, whatever the brand', () => {
    const env = { VERCEL_ENV: 'preview', NEXT_PUBLIC_AUTH_URL: 'https://staging.example.test/' }
    expect(siteUrl(tee, env)).toBe('https://staging.example.test')
    expect(siteUrl(hub, env)).toBe('https://staging.example.test')
    expect(siteUrl(null, env)).toBe('https://staging.example.test')
  })
  it('local development: the configured address, else localhost:4000 (never production)', () => {
    expect(siteUrl(hub, { NEXT_PUBLIC_AUTH_URL: 'http://localhost:3000' })).toBe('http://localhost:3000')
    expect(siteUrl(tee, {})).toBe('http://localhost:4000')
  })
})
