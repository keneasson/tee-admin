/**
 * Scrambling copy: production DynamoDB -> staging DynamoDB (#351).
 *
 *   eval "$(aws configure export-credentials --format env)"; export AWS_REGION=ca-central-1
 *   npx tsx scripts/copy-prod-to-staging.ts            # dry run: counts only
 *   npx tsx scripts/copy-prod-to-staging.ts --apply    # wipe + write staging tables
 *
 * SAFETY
 *  - Production is only SCANNED. Every write targets a table whose name starts with
 *    `staging-` and differs from every source name; anything else aborts before reading.
 *  - Nothing real is ever printed: only counts and key PREFIXES (the upper-case record
 *    type), never values.
 *  - Fake values are HMAC-SHA256(secret salt, real value), so the same real value always
 *    maps to the same fake one (GSIs, references, the schedule <-> directory match line
 *    up). The salt lives in ~/.config/tee-admin/scramble-salt (never committed/printed).
 *
 * WHAT HAPPENS TO DATA (see docs/STAGING_DATABASE.md)
 *  - SCRAMBLED: person names (+ name tokens/projections/keys), emails anywhere (values AND
 *    keys, -> <hash>@example.com), phones (-> same area code, 555-01NN), street addresses +
 *    postal codes of people, free-text notes, names inside schedule cells.
 *  - KEPT: ids, roles, flags, dates, ecclesia names/cities/halls, hymns, topics, readings,
 *    links, and EVERYTHING belonging to the test personas / test ecclesia.
 *  - DROPPED: login codes, sessions, verification/reset/magic-link/OTP tokens, password
 *    hashes, OAuth/API secrets, pending heads-up tokens, edit-request tokens.
 */
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  DynamoDBClient,
  ScanCommand,
  BatchWriteItemCommand,
  type AttributeValue,
} from '@aws-sdk/client-dynamodb'
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb'

// ---------------------------------------------------------------- tables + guard
const SOURCES = { admin: 'tee-admin', schedules: 'tee-schedules', syncStatus: 'tee-sync-status' } as const
const TARGETS = { admin: 'staging-tee-admin', schedules: 'staging-tee-schedules', syncStatus: 'staging-tee-sync-status' } as const
const KEYS = {
  admin: ['pkey', 'skey'],
  schedules: ['PK', 'SK'],
  syncStatus: ['PK', 'SK'],
} as const
type TableKey = keyof typeof SOURCES

function assertSafeTargets() {
  const sources = new Set<string>(Object.values(SOURCES))
  for (const t of Object.values(TARGETS)) {
    if (!t.startsWith('staging-') || sources.has(t)) {
      throw new Error('REFUSING: every target table must start with "staging-" and differ from every source table.')
    }
  }
}

const APPLY = process.argv.includes('--apply')
const client = new DynamoDBClient({ region: process.env.AWS_REGION || 'ca-central-1' })

// ---------------------------------------------------------------- deterministic fakes
const SALT = (() => {
  try {
    return readFileSync(join(homedir(), '.config/tee-admin/scramble-salt'), 'utf8').trim()
  } catch {
    throw new Error('Missing ~/.config/tee-admin/scramble-salt (create with: openssl rand -hex 32 > it; chmod 600)')
  }
})()
const h = (ns: string, v: string) => createHmac('sha256', SALT).update(`${ns}:${v}`).digest()
const u32 = (ns: string, v: string) => h(ns, v).readUInt32BE(0)

// Invented, deliberately unusual names so they never coincide with real people.
const FIRST = ['Aspen','Birch','Clover','Dawn','Ember','Fable','Garnet','Harbor','Indigo','Juniper','Kestrel','Laurel','Meadow','Nimbus','Opal','Pebble','Quill','Rowan','Sage','Thistle','Umber','Velvet','Willow','Yarrow','Zephyr','Alder','Briar','Cedar','Dune','Fern','Gale','Haven','Iris','Jade','Lark','Maple','Nova','Orchid','Poppy','Reed','Sorrel','Tamsin','Vale','Wren','Aurelia','Basil','Cobalt','Daphne','Elm','Flint','Gable','Hazel','Ivory','Jasper','Kite','Linden','Moss','Nettle','Olive','Pine','Quartz','Rook','Slate','Tansy','Ulmus','Vesper','Wisp','Xanthe','Yew','Zinnia','Amber','Bramble','Coral','Dapple','Ebony','Finch','Ginger','Heron','Ilex','Jonquil','Kelp','Lotus','Marlow','Nutmeg','Osprey','Primrose','Rue','Sparrow','Teal','Umbra','Violet','Wheat','Ximena','Yarrowe','Zeal']
const LAST = ['Ashford','Brookfield','Cobbleton','Dunmore','Eastwick','Fairbanks','Glenwood','Hartley','Ironside','Jarrow','Kingsley','Larkspur','Moorcroft','Northcott','Oakhurst','Pemberton','Quarrington','Ravenscroft','Stonebridge','Thornbury','Underhill','Valemont','Westbrook','Yardley','Zellwood','Aldergrove','Bexley','Calloway','Dunsford','Elmhurst','Fenwick','Grantham','Hollis','Inglewood','Kettleby','Lockridge','Marsden','Netherby','Orrington','Pickering-Vale','Redfield','Sutcliffe','Tamworth','Upton-Reeve','Vickery','Wexcombe','Yorkley','Abbotsley','Burnside','Cranmere','Dalgarno','Everleigh','Fallowfield','Greystone','Haverlock','Islebrook','Juniper-Hale','Kirkwall','Lowther','Mayfield','Norbury','Oldcastle','Penhallow','Queensmere','Rosemont','Selkirk','Trevanion','Ullswater','Verdant','Whitlow','Yeoman','Ambleside','Bramwell','Corbridge','Dovedale','Eskdale','Foxcroft','Garsdale','Hebden','Ingleby','Kelsall','Langdale','Merrow','Nithsdale','Oxenholme','Penrith-Moor','Rydal','Stainmore','Thirlmere','Wasdale']

const lower = (s: string) => s.toLowerCase()
function matchCase(model: string, out: string): string {
  if (model && model === model.toUpperCase() && /[A-Z]/.test(model)) return out.toUpperCase()
  if (model && model === model.toLowerCase()) return out.toLowerCase()
  return out
}
const fakeFirstTok = (t: string) => FIRST[u32('first', lower(t)) % FIRST.length]
const fakeLastTok = (t: string) => LAST[u32('last', lower(t)) % LAST.length]
/** Map each alphabetic run (so hyphenated / spaced names stay consistent) with `f`. */
function mapParts(s: string, f: (tok: string) => string): string {
  return s.replace(/[A-Za-z][A-Za-z'’]*/g, (m) => matchCase(m, f(m)))
}
const fakeFirst = (s: string) => mapParts(s, fakeFirstTok)
const fakeLast = (s: string) => mapParts(s, fakeLastTok)

const HONORIFICS = new Set(['bro', 'bro.', 'brother', 'sis', 'sis.', 'sister', 'dr', 'dr.', 'mr', 'mr.', 'mrs', 'mrs.', 'ms', 'ms.', 'and', 'or', 'the', 'of', 'family', 'tbd', 'tba', 'na', 'n/a', 'none', 'no', 'class', 'cancelled', 'canceled', 'visitor', 'visiting', 'speaker', 'youtube', 'zoom', 'hall', 'sound', 'all', 'various'])

// ---------------------------------------------------------------- email / phone
const EMAIL_RE = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
const PHONE_RE = /(?<![\w.-])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![\w-])/g

function keepEmail(e: string): boolean {
  const l = lower(e)
  return l.endsWith('.invalid') || l.endsWith('@example.com')
}
const fakeEmail = (e: string) => (keepEmail(e) ? e : `p${h('email', lower(e)).toString('hex').slice(0, 12)}@example.com`)
/** Run f on the text between emails; emails themselves are faked. */
function withoutEmails(s: string, f: (x: string) => string): string {
  let last = 0
  let res = ''
  for (const m of s.matchAll(EMAIL_RE)) {
    res += f(s.slice(last, m.index)) + fakeEmail(m[0])
    last = (m.index ?? 0) + m[0].length
  }
  return res + f(s.slice(last))
}
const scrubEmails = (s: string) => s.replace(EMAIL_RE, (m) => fakeEmail(m))

function fakePhoneDigits(digits: string): string {
  const last10 = digits.slice(-10)
  const area = last10.slice(0, 3)
  const nn = String(u32('phone', last10) % 100).padStart(2, '0')
  return (digits.length === 11 ? '1' : '') + area + '555' + '01' + nn
}
function fakePhoneMatch(m: string): string {
  const digits = m.replace(/\D/g, '')
  if (digits.length < 10) return m
  const nd = fakePhoneDigits(digits)
  let k = 0
  return m.replace(/\d/g, () => nd[k++])
}
const scrubPhones = (s: string) => s.replace(PHONE_RE, fakePhoneMatch)
/** A field that IS a phone number, in whatever format. */
function fakePhoneField(s: string): string {
  const digits = s.replace(/\D/g, '')
  if (!digits) return s
  if (digits.length >= 10) return fakePhoneMatch(s)
  return '555-01' + String(u32('phone', digits) % 100).padStart(2, '0')
}

// ---------------------------------------------------------------- address
const fakeStreet = (s: string) => {
  const n = u32('street', lower(s))
  return `${100 + (n % 900)} ${LAST[(n >>> 8) % LAST.length]} Street`
}
const fakePostal = (s: string) => {
  const b = h('postal', lower(s))
  const L = 'ABCEGHJKLMNPRSTVXY'
  return `${L[b[0] % L.length]}${b[1] % 10}${L[b[2] % L.length]} ${b[3] % 10}${L[b[4] % L.length]}${b[5] % 10}`
}

// ---------------------------------------------------------------- groups
const bare = (s: unknown) => {
  const str = String(s ?? '')
  const p = str.split('#')[0]
  if (str.includes('#')) return /^[A-Z_0-9]+$/.test(p) ? p : '<untagged>'
  return /^[A-Z_0-9]+$/.test(str) ? str : '<untagged>'
}
const groupOf = (it: Record<string, any>, t: TableKey) => `${bare(it[KEYS[t][0]])}|${bare(it[KEYS[t][1]])}`

const DROP_GROUPS = new Set([
  'TOKEN|TOKEN', 'RESET_TOKEN|RESET_TOKEN', 'VERIFY_TOKEN|VERIFY_TOKEN', 'USER|SESSION', 'USER|ACCOUNT', 'USER|OAUTH',
  'PERSON|TOKEN', 'RB_CONFIRM|TOKEN', 'EXHORTER_HEADSUP|PENDING', 'USER|EDIT_REQUEST',
])
const DROP_ATTRS = new Set([
  'hashedPassword', 'otpCode', 'tokenValue', 'token', 'approvalToken', 'verificationToken', 'verificationTokenExpiry',
  'access_token', 'id_token', 'refresh_token', 'refreshToken', 'accessToken', 'sessionToken', 'connectionToken',
  'googleId', 'image', 'providerAccountId', 'password', 'secret', 'apiKey',
])
const FIRST_FIELDS = new Set(['firstName', 'fname', 'preferredFirstName'])
const LAST_FIELDS = new Set(['lastName', 'lname', 'preferredLastName'])
const FULLNAME_FIELDS = new Set(['displayName', 'recipientName', 'requesterName', 'nomineeName', 'nominatedByName', 'recordingBrotherName', 'targetName'])
const PLACEHOLDER_FIELDS = new Set(['note', 'message', 'reason', 'currentValue', 'suggestedValue'])
const PHONE_FIELDS = new Set(['number', 'primaryPhone', 'phone', 'phoneDigits'])
const STREET_FIELDS = new Set(['street1', 'street2'])
const TEXT_FIELDS = new Set(['description', 'details', 'title', 'subject', 'body', 'display', 'htmlContent', 'searchableContent', 'theme', 'text', 'content', 'children', 'venueName'])
const KEY_ATTRS = new Set(['pkey', 'skey', 'gsi1pk', 'gsi1sk', 'gsi2pk', 'gsi2sk', 'gsi3pk', 'gsi3sk', 'gsi4pk', 'gsi4sk', 'PK', 'SK', 'GSI1PK', 'GSI1SK', 'GSI2PK', 'GSI2SK'])
/** Whole-cell values that are not a person: left as they are. */
const PLACEHOLDERS = new Set(['', 'tba', 'tbd', 'tbc', 'visiting', 'visitor', 'visitors', 'none', 'n/a', 'na', 'no', 'all', 'ask', 'various', 'cancelled', 'canceled', 'no class', 'no meeting', '-', '--', '?', 'tba.', 'open'])
const isPlaceholder = (v: string) => PLACEHOLDERS.has(v.trim().toLowerCase())
// Schedule cells that are NOT people; everything else under `data` is scrambled as a name.
const SCHEDULE_NONPERSON = new Set(['Date', 'Holidays and Special Events', 'Topic', 'VideoURL', 'Reading 1', 'Reading 2', 'YouTube', 'Hymn slide deck', 'Activities'])

// ---------------------------------------------------------------- run
type Item = Record<string, any>
const out = (m: string) => console.log(m)

async function scanAll(table: string): Promise<Item[]> {
  const items: Item[] = []
  let key: Record<string, AttributeValue> | undefined
  do {
    const r = await client.send(new ScanCommand({ TableName: table, ExclusiveStartKey: key }))
    key = r.LastEvaluatedKey
    for (const raw of r.Items || []) items.push(unmarshall(raw))
  } while (key)
  return items
}

interface PersonCtx { first: Set<string>; last: Set<string>; map: Map<string, string> }

async function main() {
  assertSafeTargets()

  out(`Mode: ${APPLY ? 'APPLY (writes staging- tables only)' : 'DRY RUN (no writes)'}`)
  const src: Record<TableKey, Item[]> = {
    admin: await scanAll(SOURCES.admin),
    schedules: await scanAll(SOURCES.schedules),
    syncStatus: await scanAll(SOURCES.syncStatus),
  }

  // ---- pass 1: test personas / test ecclesia (kept untouched) and real name vocabulary
  const testPersonIds = new Set<string>()
  const testEcclesiaIds = new Set<string>()
  for (const it of src.admin) {
    if (it.skey === 'PROFILE' && it.isTestPersona === true && typeof it.personId === 'string') testPersonIds.add(it.personId)
    if (it.isTest === true && typeof it.ecclesiaId === 'string') testEcclesiaIds.add(it.ecclesiaId)
  }
  const persons = new Map<string, PersonCtx>()
  const realFirst = new Set<string>()
  const realLast = new Set<string>()
  const publicWords = new Set<string>()
  const toks = (s: unknown) => (typeof s === 'string' ? s.split(/[^A-Za-z'’]+/).filter((x) => x.length > 0).map(lower) : [])
  for (const it of src.admin) {
    if (it.pkey?.startsWith?.('ECCLESIA#')) for (const w of [...toks(it.name), ...toks(it.city), ...toks(it.venue)]) publicWords.add(w)
    if (it.pkey?.startsWith?.('ECCLESIA_ID#')) for (const w of [...toks(it.name), ...toks(it.city)]) publicWords.add(w)
    if (it.pkey?.startsWith?.('LOCATION#')) for (const w of toks(it.locationName)) publicWords.add(w)
    if (it.skey?.startsWith?.('ADDRESS#')) for (const w of [...toks(it.city), ...toks(it.province)]) publicWords.add(w)
    const id = typeof it.pkey === 'string' && it.pkey.startsWith('PERSON#') ? it.pkey.slice(7) : null
    if (!id || testPersonIds.has(id)) continue
    if (it.skey !== 'PROFILE' && it.skey !== 'CARD') continue
    const ctx = persons.get(id) || { first: new Set<string>(), last: new Set<string>(), map: new Map<string, string>() }
    for (const f of [it.firstName, it.preferredFirstName]) for (const t of toks(f)) ctx.first.add(t)
    for (const f of [it.lastName, it.preferredLastName]) for (const t of toks(f)) ctx.last.add(t)
    for (const t of toks(it.displayName)) if (!ctx.first.has(t) && !ctx.last.has(t)) ctx.first.add(t)
    persons.set(id, ctx)
  }
  const addVocab = (first: unknown, last: unknown) => {
    for (const t of toks(first)) realFirst.add(t)
    for (const t of toks(last)) realLast.add(t)
  }
  for (const [, ctx] of persons) {
    for (const t of ctx.first) { realFirst.add(t); ctx.map.set(t, lower(fakeFirstTok(t))) }
    for (const t of ctx.last) { if (!ctx.first.has(t)) { realLast.add(t); ctx.map.set(t, lower(fakeLastTok(t))) } else realLast.add(t) }
  }
  for (const it of src.schedules) if (it.PK === 'DIRECTORY#MEMBERS') addVocab(it.firstName, it.lastName)
  for (const it of src.admin) {
    if (it.pkey?.startsWith?.('USER#') && (it.fname || it.firstName)) addVocab(it.fname || it.firstName, it.lname || it.lastName)
    if (Array.isArray(it.speakers)) for (const s of it.speakers) addVocab(s?.firstName, s?.lastName)
  }
  const fakeVocab = new Set([...FIRST, ...LAST].flatMap((x) => toks(x)))
  for (const w of HONORIFICS) publicWords.add(w)
  // tokens we are willing to replace inside free text
  const freeTextTokens = new Map<string, 'first' | 'last'>()
  for (const t of realFirst) if (t.length >= 3 && !publicWords.has(t)) freeTextTokens.set(t, 'first')
  for (const t of realLast) if (t.length >= 3 && !publicWords.has(t)) freeTextTokens.set(t, realFirst.has(t) ? 'first' : 'last')

  const scrubText = (s: string): string =>
    scrubPhones(scrubEmails(s)).replace(/[A-Za-z][A-Za-z'’]*/g, (m) => {
      const role = freeTextTokens.get(lower(m.replace(/['’]s$/i, '')))
      if (!role) return m
      return matchCase(m, role === 'first' ? fakeFirstTok(m) : fakeLastTok(m))
    })

  /** "Jane Q Smith", "Bro Al Smith & Pat Smith": every non-honorific word scrambled by position. */
  /** Initials / very short names: a fake of the SAME length that never equals the real one. */
  const fakeShort = (m: string): string => {
    const len = m.length
    for (const f of [fakeFirstTok(m), fakeLastTok(m)]) {
      const c = matchCase(m, f.slice(0, len))
      if (lower(c) !== lower(m)) return c
    }
    const next = String.fromCharCode(((lower(m).charCodeAt(0) - 97 + 1) % 26) + 97)
    return matchCase(m, next + lower(m).slice(1))
  }
  const scrubPersonCell = (s: string): string => {
    if (isPlaceholder(s)) return s
    const words = [...s.matchAll(/[A-Za-z][A-Za-z'’]*/g)]
    const lastIdx = words.length - 1
    let i = -1
    return scrubPhones(scrubEmails(s)).replace(/[A-Za-z][A-Za-z'’]*/g, (m) => {
      i++
      if (HONORIFICS.has(lower(m))) return m
      const known = freeTextTokens.get(lower(m))
      if (!known && m.length <= 3) return fakeShort(m)
      const role = known ?? (i === lastIdx && words.length > 1 ? 'last' : 'first')
      return matchCase(m, role === 'last' ? fakeLastTok(m) : fakeFirstTok(m))
    })
  }
  const fakeFullName = (s0: string, ctx?: PersonCtx): string => withoutEmails(s0, (s) => fakeFullNamePlain(s, ctx))
  const fakeFullNamePlain = (s: string, ctx?: PersonCtx): string => {
    const words = [...s.matchAll(/[A-Za-z][A-Za-z'’]*/g)]
    let i = -1
    return s.replace(/[A-Za-z][A-Za-z'’]*/g, (m) => {
      i++
      const t = lower(m)
      let role: 'first' | 'last'
      if (ctx && ctx.last.has(t) && !ctx.first.has(t)) role = 'last'
      else if (ctx && ctx.first.has(t)) role = 'first'
      else role = i === words.length - 1 && words.length > 1 ? 'last' : 'first'
      return matchCase(m, role === 'last' ? fakeLastTok(m) : fakeFirstTok(m))
    })
  }

  const dirMemberKey = (v: string): string => {
    const parts = v.split('#')
    if (parts[0] === 'MEMBER' && parts.length >= 4) {
      return [parts[0], matchCase(parts[1], fakeFirstTok(parts[1])), matchCase(parts[2], fakeLastTok(parts[2])), ...parts.slice(3)].join('#')
    }
    return v
  }
  const SK_LIKE = new Set(['sourceSK', 'targetSK', 'newSK', 'directorySK', 'mergedFrom'])
  /** Names embedded as plain text (no role information): replace known real tokens. */
  const replaceNameTokens = (s: string): string =>
    s.replace(/[A-Za-z][A-Za-z'’]*/g, (m) => {
      const role = freeTextTokens.get(lower(m.replace(/['’]s$/i, '')))
      return role ? matchCase(m, role === 'first' ? fakeFirstTok(m) : fakeLastTok(m)) : m
    })

  // ---- key-string scrambling
  const personKeyMap = (ctx: PersonCtx | undefined, s: string, prefixOf?: string): string => {
    if (!ctx) return s
    return s
      .split('#')
      .map((seg, idx, arr) => {
        const l = lower(seg)
        const hit = ctx.map.get(l)
        if (hit) return matchCase(seg, hit)
        // punctuation / spaces / several words inside one segment: map each alphabetic run
        const runs = seg.replace(/[A-Za-z][A-Za-z'’]*/g, (m) => {
          const f = ctx.map.get(lower(m))
          return f ? matchCase(m, f) : m
        })
        if (runs !== seg) return runs
        if (prefixOf && idx === arr.length - 1 && l.length > 0) {
          const full = ctx.map.get(lower(prefixOf))
          if (full && lower(prefixOf).startsWith(l)) return full.slice(0, l.length)
        }
        return seg
      })
      .join('#')
  }
  const scrubKey = (attr: string, s: string, item: Item, t: TableKey): string => {
    let v = s
    const pid = typeof item.pkey === 'string' && item.pkey.startsWith('PERSON#') ? item.pkey.slice(7) : null
    const ctx = pid ? persons.get(pid) : undefined
    if (ctx) {
      if (attr === 'gsi2sk' || attr === 'gsi3sk' || attr === 'gsi4sk') v = personKeyMap(ctx, v)
      if (attr === 'gsi3pk' && v.startsWith('NAME#')) v = personKeyMap(ctx, v)
      if (attr === 'skey' && v.startsWith('NAMETOK#')) {
        const tok = v.slice(8)
        v = `NAMETOK#${matchCase(tok, ctx.map.get(lower(tok)) ?? lower(fakeFirstTok(tok)))}`
      }
      if (attr === 'gsi3pk' && item.skey?.startsWith?.('NAMETOK#')) {
        const tok = item.skey.slice(8)
        v = personKeyMap(ctx, v, tok)
      }
    }
    if (t === 'schedules' && item.PK === 'DIRECTORY#MEMBERS' && attr === 'SK' && v.startsWith('MEMBER#')) {
      v = dirMemberKey(v)
    }
    if (item.pkey?.startsWith?.('SEND#') && attr === 'skey' && v.startsWith('RECIPIENT#')) {
      // "RECIPIENT#<display name> <email>" form
      v = v.replace(/^RECIPIENT#([^<]*?)\s*<([^>]+)>/, (_m, name: string, email: string) => `RECIPIENT#${fakeFullName(name)} <${email}>`)
    }
    return scrubPhones(scrubEmails(v))
  }

  // ---- item transform
  const isKept = (it: Item): boolean => {
    const pk = String(it.pkey ?? it.PK ?? '')
    if (pk.startsWith('PERSON#') && testPersonIds.has(pk.slice(7))) return true
    if (pk === 'AUDIT#TEST_SIGNIN') return true
    if (it.isTest === true) return true
    for (const id of testEcclesiaIds) if (pk === `ECCLESIA_ID#${id}` || pk === `ECCLESIA_SCHEDULES#${id}`) return true
    return false
  }

  function transform(it: Item, t: TableKey): Item | null {
    const g = groupOf(it, t)
    if (DROP_GROUPS.has(g)) return null
    if (isKept(it)) return it
    const personScoped = String(it.pkey ?? it.PK ?? '').startsWith('PERSON#') || String(it.pkey ?? '').startsWith('USER#') || it.PK === 'DIRECTORY#MEMBERS'
    const pid = typeof it.pkey === 'string' && it.pkey.startsWith('PERSON#') ? it.pkey.slice(7) : null
    const ctx = pid ? persons.get(pid) : undefined
    const isSchedule = t === 'schedules' && g === 'SCHEDULE|DATE'

    const walk = (v: any, name: string, parent: string, depth: number): any => {
      if (v === null || v === undefined) return v
      if (v instanceof Set) return new Set([...v].map((x) => walk(x, name, parent, depth)))
      if (Array.isArray(v)) return v.map((x) => walk(x, name, parent, depth))
      if (typeof v === 'object') {
        const o: Item = {}
        for (const [k, x] of Object.entries(v)) {
          if (DROP_ATTRS.has(k)) continue
          o[k] = walk(x, k, name, depth + 1)
        }
        return o
      }
      if (typeof v !== 'string') return v
      if (depth === 0 && KEY_ATTRS.has(name)) return scrubKey(name, v, it, t)
      if (!v) return v
      if (PLACEHOLDER_FIELDS.has(name)) return '[scrubbed]'
      if (FIRST_FIELDS.has(name)) return withoutEmails(v, fakeFirst)
      if (LAST_FIELDS.has(name)) return withoutEmails(v, fakeLast)
      if (FULLNAME_FIELDS.has(name) || (name === 'name' && personScoped)) return fakeFullName(v, ctx)
      if (name === 'tokens' && g === 'PERSON|NAMETOK') return matchCase(v, ctx?.map.get(lower(v)) ?? lower(fakeFirstTok(v)))
      if (PHONE_FIELDS.has(name)) return fakePhoneField(scrubEmails(replaceNameTokens(v)))
      if (SK_LIKE.has(name)) return scrubPhones(scrubEmails(replaceNameTokens(dirMemberKey(v))))
      if (/^[^<@]+\s*<[^>]+@[^>]+>$/.test(v)) return fakeFullName(v, ctx)
      if (personScoped || parent === 'profile') {
        if (STREET_FIELDS.has(name) || name === 'address') return scrubEmails(fakeStreet(v))
        if (name === 'postalCode') return fakePostal(v)
      }
      if (isSchedule && parent === 'data' && !SCHEDULE_NONPERSON.has(name)) return scrubPersonCell(v)
      if (TEXT_FIELDS.has(name) || (isSchedule && parent === 'data')) return scrubText(v)
      return scrubPhones(scrubEmails(v))
    }
    const res: Item = {}
    for (const [k, v] of Object.entries(it)) {
      if (DROP_ATTRS.has(k)) continue
      res[k] = walk(v, k, '', 0)
    }
    return res
  }

  // ---- transform everything (in memory)
  const result: Record<TableKey, Item[]> = { admin: [], schedules: [], syncStatus: [] }
  const stats = new Map<string, { in: number; out: number; dropped: number; kept: number }>()
  for (const t of ['admin', 'schedules', 'syncStatus'] as TableKey[]) {
    const seen = new Map<string, Item>()
    let collisions = 0
    for (const it of src[t]) {
      const g = `${t}:${groupOf(it, t)}`
      const s = stats.get(g) || { in: 0, out: 0, dropped: 0, kept: 0 }
      s.in++
      const o = transform(it, t)
      if (!o) s.dropped++
      else {
        if (o === it) s.kept++
        s.out++
        const k = `${o[KEYS[t][0]]}\u0000${o[KEYS[t][1]]}`
        if (seen.has(k)) collisions++
        seen.set(k, o)
      }
      stats.set(g, s)
    }
    result[t] = [...seen.values()]
    if (collisions) out(`note: ${collisions} key collision(s) in ${t} (merged, last wins)`)
  }

  // source person cells by item key, to compare cell-for-cell after the copy
  const realPersonCells = new Map<string, Item>()
  for (const it of src.schedules) {
    if (groupOf(it, 'schedules') === 'SCHEDULE|DATE' && it.data && typeof it.data === 'object') realPersonCells.set(`${it.PK}\u0000${it.SK}`, it.data as Item)
  }

  // ---- self-check: nothing real may remain
  const failures = new Map<string, number>()
  const flag = (g: string, why: string) => failures.set(`${g} ${why}`, (failures.get(`${g} ${why}`) || 0) + 1)
  const testVocab = new Set<string>()
  const nameLeakTokens = new Set([...realFirst, ...realLast].filter((x) => x.length >= 4 && !publicWords.has(x) && !fakeVocab.has(x)))
  // Collect [attribute name, string] pairs; the attribute NAME (schema, not data) is what we report.
  const strings = (v: any, attr: string, acc: Array<[string, string]>) => {
    if (typeof v === 'string') acc.push([attr, v])
    else if (v instanceof Set) v.forEach((x) => strings(x, attr, acc))
    else if (Array.isArray(v)) v.forEach((x) => strings(x, attr, acc))
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { acc.push([`${attr}.<key>`, k]); strings(x, k, acc) }
  }
  for (const t of ['admin', 'schedules', 'syncStatus'] as TableKey[]) {
    for (const it of result[t]) {
      const g = `${t}:${groupOf(it, t)}`
      const all: Array<[string, string]> = []
      for (const [a, v] of Object.entries(it)) strings(v, a, all)
      const kept = isKept(it)
      for (const [attr, s] of all) {
        for (const m of s.matchAll(EMAIL_RE)) {
          const l = lower(m[0])
          if (!(l.endsWith('.invalid') || l.endsWith('@example.com'))) flag(g, `REAL-LOOKING EMAIL in ${attr}`)
        }
        for (const m of s.matchAll(PHONE_RE)) {
          const d = m[0].replace(/\D/g, '').slice(-10)
          if (d.slice(3, 6) !== '555') flag(g, `REAL-LOOKING PHONE in ${attr}`)
        }
        if (!kept) {
          for (const w of s.toLowerCase().split(/[^a-z'’]+/)) {
            if (w.length >= 4 && nameLeakTokens.has(w.replace(/['’]s$/, ''))) {
              flag(g, `REAL NAME TOKEN in ${attr}`)
              if (process.env.SCRAMBLE_DEBUG) {
                const pid = String(it.pkey).slice(7)
                const c = persons.get(pid)
                const segs = s.split('#')
                const si = segs.findIndex((x) => lower(x).includes(w))
                console.log(`  debug ${g} ${attr}: seg#${si}/${segs.length} len=${w.length} segLen=${segs[si]?.length} ctx=${c ? 'yes' : 'no'} inFirst=${c?.first.has(w)} inLast=${c?.last.has(w)} inMap=${c?.map.has(w)} realFirst=${realFirst.has(w)} realLast=${realLast.has(w)}`)
              }
              break
            }
          }
        }
      }
      if (g === 'schedules:SCHEDULE|DATE' && it.data) {
        for (const [k, v] of Object.entries(it.data as Item)) {
          if (SCHEDULE_NONPERSON.has(k) || typeof v !== 'string' || isPlaceholder(v)) continue
          const before = realPersonCells.get(`${it.PK}\u0000${it.SK}`)?.[k]
          if (typeof before === 'string' && lower(before.trim()) === lower(v.trim())) flag(g, `PERSON CELL UNCHANGED in data.${k}`)
        }
      }
      for (const a of Object.keys(it)) if (DROP_ATTRS.has(a)) flag(g, `SECRET ATTR ${a}`)
    }
  }
  void testVocab

  // ---- report (counts + record-type prefixes only)
  out('\nCounts per record type (table:KEYPREFIX|SORTPREFIX): in -> out  [dropped, kept-as-is]')
  for (const [g, s] of [...stats].sort()) {
    if (g.includes(':LOCATION|')) continue
    out(`  ${g.padEnd(46)} ${String(s.in).padStart(5)} -> ${String(s.out).padStart(5)}  [dropped ${s.dropped}, kept ${s.kept}]`)
  }
  const locs = [...stats].filter(([g]) => g.includes(':LOCATION|')).reduce((a, [, s]) => a + s.in, 0)
  out(`  admin:LOCATION|*  ${locs} -> ${locs}`)
  out(`\nTest personas kept unchanged: ${testPersonIds.size}; test ecclesias: ${testEcclesiaIds.size}`)
  out(`Totals: ${Object.entries(result).map(([t, a]) => `${t} ${src[t as TableKey].length} -> ${a.length}`).join(', ')}`)

  if (failures.size) {
    out('\nSELF-CHECK FAILED (record type + reason, with counts; values are never shown):')
    for (const [k, n] of [...failures].sort()) out(`  ${k}  x${n}`)
    throw new Error('Self-check failed; nothing was written.')
  }
  out('\nSelf-check passed: no real-looking email/phone, no real name tokens, no secret attributes in the output.')

  if (!APPLY) {
    out('\nDry run complete. Re-run with --apply to write the staging tables.')
    return
  }

  // ---- apply: clear then write, staging- tables only
  assertSafeTargets()
  for (const t of ['admin', 'schedules', 'syncStatus'] as TableKey[]) {
    const target = TARGETS[t]
    if (!target.startsWith('staging-')) throw new Error('refusing to write a non-staging table')
    const [pk, sk] = KEYS[t]
    const existing = await scanKeys(target, pk, sk)
    await batch(target, existing.map((k) => ({ DeleteRequest: { Key: marshall(k) } })))
    await batch(target, result[t].map((it) => ({ PutRequest: { Item: marshall(it, { removeUndefinedValues: true, convertClassInstanceToMap: true }) } })))
    out(`wrote ${result[t].length} item(s) to ${target} (cleared ${existing.length} first)`)
  }
}

async function scanKeys(table: string, pk: string, sk: string): Promise<Item[]> {
  const keys: Item[] = []
  let key: Record<string, AttributeValue> | undefined
  do {
    const r = await client.send(
      new ScanCommand({ TableName: table, ExclusiveStartKey: key, ProjectionExpression: '#p, #s', ExpressionAttributeNames: { '#p': pk, '#s': sk } })
    )
    key = r.LastEvaluatedKey
    for (const raw of r.Items || []) keys.push(unmarshall(raw))
  } while (key)
  return keys
}

async function batch(table: string, reqs: any[]) {
  if (!table.startsWith('staging-')) throw new Error('refusing to write a non-staging table')
  for (let i = 0; i < reqs.length; i += 25) {
    let pending: any[] = reqs.slice(i, i + 25)
    let attempt = 0
    while (pending.length) {
      const r = await client.send(new BatchWriteItemCommand({ RequestItems: { [table]: pending } }))
      pending = r.UnprocessedItems?.[table] || []
      if (pending.length) await new Promise((res) => setTimeout(res, 200 * ++attempt))
      if (attempt > 12) throw new Error('too many unprocessed items')
    }
  }
}

main().catch((e) => {
  console.error(`ERROR: ${e?.message || e}`)
  process.exit(1)
})
