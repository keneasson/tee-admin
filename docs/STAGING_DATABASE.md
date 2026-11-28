# Staging database (#351)

`staging.tee-admin.com` (Vercel Preview, git branch `staging`) reads and writes its OWN
DynamoDB tables, holding a scrambled copy of production. Production and every other
preview keep using the production tables.

| Production        | Staging                   |
| ----------------- | ------------------------- |
| `tee-admin`       | `staging-tee-admin`       |
| `tee-schedules`   | `staging-tee-schedules`   |
| `tee-sync-status` | `staging-tee-sync-status` |

Same keys and GSIs (cloned from `DescribeTable` of production), on-demand billing, TTL on `ttl`.

## How the app picks the tables

`packages/app/provider/dynamodb/table-names.ts` is the ONE place that names them. It reads
`DYNAMODB_TABLE_ADMIN` (the older `DYNAMODB_TABLE` still works), `DYNAMODB_TABLE_SCHEDULES`
and `DYNAMODB_TABLE_SYNC_STATUS`, defaulting to the production names, so production is
unchanged when they are unset. Vercel Preview has the three vars scoped to git branch
`staging` only. A test fails if a table name is hard-coded anywhere else in app code.

## Refreshing the copy

```bash
eval "$(aws configure export-credentials --format env)"; export AWS_REGION=ca-central-1
aws sts get-caller-identity            # must be account 911911532459
npx tsx scripts/create-staging-tables.ts            # once; idempotent
npx tsx scripts/copy-prod-to-staging.ts             # dry run: counts per record type only
npx tsx scripts/copy-prod-to-staging.ts --apply     # clears the staging tables, then writes
```

- Production is only **read** (Scan). The script refuses to run unless every target starts
  with `staging-` and differs from every source table.
- `--apply` first empties the staging tables, so anything written on staging is lost.
- The script never prints real data: counts and record-type prefixes only.
- Needs the secret salt at `~/.config/tee-admin/scramble-salt` (`openssl rand -hex 32`, chmod 600).
  Keep it the same between refreshes so the same real person always becomes the same fake one.
  Never commit or print it.
- It fails (and writes nothing) if its self-check finds a real-looking email, a phone whose
  exchange is not 555, a real name token, or a secret attribute left in the output.

## What happens to the data

**Scrambled** (HMAC of the real value + salt, so the mapping is stable and references line up)
- Person names: first/last/preferred/display names, name tokens and the name parts of
  index keys (CARD, NAMETOK, GSI sort keys); fakes come from a built-in list of invented names.
- Emails, everywhere including inside keys (`EMAIL#...`, GSI values): become
  `p<hash>@example.com`. `example.com` is on the send guard, so nothing can ever be mailed to one.
- Phones: same area code, exchange 555, line 0100-0199.
- People's street addresses and postal codes (city/province kept).
- Free-text notes, messages, reasons and edit-request values: replaced with `[scrubbed]`.
- Names inside schedule cells (presider, speaker, exhorter, readers, ...) use the same name
  mapping as the directory, so the schedule still matches.

**Kept as is**: ids/UUIDs, roles, flags, dates, ecclesia names, cities and halls, locations,
hymns, topics, readings, links, feature flags, mailing-list definitions, and everything
belonging to the test personas (`@test-personas.invalid`) and the test ecclesia.

**Dropped**: login codes and tokens (`TOKEN#`, `RESET_TOKEN#`, `VERIFY_TOKEN#`, person tokens,
RB confirmation tokens), sessions, OAuth accounts/tokens, edit requests, pending exhorter
heads-up links, and any password hash or API secret attribute.

Staging people sign in only as the test personas.

## Keeping staging off the live Google Sheets

Two switches, both default ON (production unchanged), both set to `off` on Preview for git
branch `staging` only:

- `SCHEDULE_SHEETS_FALLBACK=off`: `/api/schedule/[type]` and `/api/directory` normally read the
  live Sheet when the stored data is more than an hour or two old. Copied sync-status is always
  old, so staging would otherwise show real names. With the switch off they serve the stored
  data even if stale (a 503 if there is none) and never read a Sheet.
- `SCHEDULE_SHEETS_SYNC=off`: `/api/sheets/webhook`, `/api/webhook` and
  `/api/cron/schedule-sources` return 403 instead of writing into the tables, so a sheet sync
  can never put real names into the staging tables.

## Known limits

- Names of visiting speakers that appear only inside free text (event/news/newsletter prose)
  and are not in the directory are not recognised; schedule cells are scrambled word by word
  regardless. Fine for testing; do not treat staging as anonymised for publication.
- Uploads (S3) are not separated yet.
