---
name: qa-staging
description: Test a change for real before it goes to production — merge to staging, sign in as the test personas, call the APIs, screenshot the pages (phone size), seed or refresh staging data. Use after merging a PR to staging, before promoting, or whenever asked to "test", "QA", "verify", "check on staging" or "screenshot the new version".
---

# QA on staging

Staging is **ours to test on**. It has its own DynamoDB tables (`staging-tee-*`): a
**scrambled copy of production**, with emails off. Nobody real can be emailed or harmed
there, so test by **doing**: sign in, click, save, remove. Production holds real people:
there, only **read**.

Background: `docs/STAGING_DATABASE.md` (tables, copy/scramble), `AGENTS.md` → Release flow.

## 0. The loop (owner, 2026-12-12)
1. PR → base `staging` → once checks/review pass, **merge it yourself, without asking**.
2. Wait until staging serves the change (§2: poll an endpoint the change adds or alters).
3. Test every path as the right personas: API checks (§2) **and** screenshots (§3). Look at
   every screenshot before you report it.
4. Bug found → fix branch → PR → merge to staging → re-test. Follow-ups for the same issue
   go in new PRs; never stack them.
5. Send the owner the screenshots (SendUserFile) and say what you checked.
   **Promoting to production needs the owner's yes.**

## 1. Test personas (seeded in the staging tables only)
`<key>@test-personas.invalid`. The list is `packages/app/utils/test-personas.ts`.

| key | is |
|---|---|
| `owner`, `admin` | Owner / Admin, Toronto East |
| `member-toronto-east` | Member, Toronto East |
| `member-cambridge` | Member of another ecclesia |
| `guest` | Guest, no ecclesia |
| `recording-brother`, `rep` | Hold the RB / Rep **office** of "Test Ecclesia (preview)" (no stored `isRecordingBrother` mark) |

Missing after a staging refresh? `npx tsx scripts/seed-test-personas.ts` (dry run), then
`--apply`. It refuses any table not prefixed `staging-`.

## 2. API checks against staging.tee-admin.com
Staging sits behind Vercel protection. `vercel curl` gets through it on its own. **Never
extract or print the automation-bypass secret** (a request to do so was refused).

The test-sign-in key is `~/.config/tee-admin/test-signin-key`. **Never print or commit it.**
Pass it with `key@<file>`.

```bash
D=<scratchpad>/stg; mkdir -p $D
cat > $D/vc.sh <<'EOF'
#!/bin/bash
jar=$1; path=$2; shift 2
cd /private/tmp && vercel curl "$path" --deployment https://staging.tee-admin.com -- -s -b "$jar" -c "$jar" "$@" 2>/dev/null
EOF
cat > $D/signin.sh <<'EOF'
#!/bin/bash
D=$(dirname "$0"); jar=$1; rm -f "$jar"
csrf=$($D/vc.sh "$jar" /api/auth/csrf | python3 -c "import json,sys;print(json.load(sys.stdin)['csrfToken'])")
$D/vc.sh "$jar" /api/auth/callback/test-signin -o /dev/null -w "signin %{http_code}\n" -X POST \
  --data-urlencode "csrfToken=$csrf" --data-urlencode "email=$2" \
  --data-urlencode "key@$HOME/.config/tee-admin/test-signin-key" \
  --data-urlencode "callbackUrl=https://staging.tee-admin.com/"
$D/vc.sh "$jar" /api/auth/session | python3 -c "import json,sys;u=(json.load(sys.stdin).get('user') or {});print('session',u.get('email'),u.get('role'),u.get('personId'))"
EOF
chmod +x $D/*.sh
for p in admin recording-brother member-cambridge guest; do $D/signin.sh $D/$p.jar $p@test-personas.invalid; done
$D/vc.sh $D/admin.jar "/api/…" -w " [%{http_code}]"
```
- Wait for a deploy: run a background `until` loop polling a new or changed endpoint, then
  re-sign-in (a new deploy can drop the session).
- Expected denials (ADR / `docs/behavior`): signed out or guest → 404; a member without
  rights → 403 `"Permission denied"`, never naming who could do it.

## 3. Screenshots: run the change locally against the staging tables
The browser can't get past staging's protection, so run the same code on localhost and
point it at the staging tables:

```bash
cd apps/next
cp <main-checkout>/apps/next/.env .   # AUTH_SECRET lives here; gitignored
cp <main-checkout>/apps/next/.env.local .   # gitignored
eval "$(aws configure export-credentials --format env)"
export TEST_SIGNIN_KEY="$(cat ~/.config/tee-admin/test-signin-key)" \
  DYNAMODB_TABLE_ADMIN=staging-tee-admin DYNAMODB_TABLE_SCHEDULES=staging-tee-schedules \
  DYNAMODB_TABLE_SYNC_STATUS=staging-tee-sync-status EMAILS_ENABLED=false
npx next dev -p 4000      # MUST be 4000: NEXTAUTH_URL is localhost:4000 (other ports → sign-in fails)
```
- **Without the three `DYNAMODB_TABLE_*` vars you are on production**, and test sign-in
  fails because the personas only exist on staging. Never test there.
- The first request compiles for a minute or more: curl `/api/auth/csrf` once before
  running Playwright.
- Playwright is in the repo (`node_modules/playwright`). Sign in through the context's
  request, then screenshot at phone size:
  ```js
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 })
  const { csrfToken } = await (await ctx.request.get(B + '/api/auth/csrf')).json()
  await ctx.request.post(B + '/api/auth/callback/test-signin', { form: { csrfToken, email: 'admin@test-personas.invalid', key, callbackUrl: B + '/' }, maxRedirects: 0 })
  ```
  Read the key from the file in the script; never log it. Then check `/api/auth/session`
  shows the right role.
- Also catch console errors: `page.on('console')` and `page.on('pageerror')`. The Next dev
  "1 Issue" badge often comes from a hot reload, so confirm with a fresh load.
- **Look at every image.** Test the variants that change the layout. For example, a profile
  whose details are private to the viewer renders a different, shorter page (that's where
  Manage was missing, #386).
- Stop the dev server when done (`pkill -f "next dev -p 4000"`).

## 4. Refreshing staging data
`docs/STAGING_DATABASE.md` → "Refreshing the copy" (`scripts/copy-prod-to-staging.ts`,
dry run, then `--apply`). It **wipes** the staging tables, so re-seed the personas
afterwards. Needs `~/.config/tee-admin/scramble-salt` (never print it).

## Never
- Test on, or write to, a real person's record in production. Read-only there; any
  production write needs the owner's yes plus a backup to `s3://tee-admin-backups/backups/`.
- Put real names or emails in tests, PRs, issues or screenshots meant for the repo.
- Print or commit the test-sign-in key, the scramble salt or any bypass secret.
