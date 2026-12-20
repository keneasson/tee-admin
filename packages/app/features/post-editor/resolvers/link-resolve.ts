/**
 * Pure URL helpers for the {@link LinkEditor} (Consolidated CMS 2R-2). A LinkBlock
 * stores `url` + optional `label`; the published view links to `url` with
 * `label || url` as the text. These keep the "type a bare domain, get a valid
 * link" ergonomics deterministic and unit-testable.
 */

/** True when the string looks like a URL/domain worth linking (scheme optional). */
export function looksLikeUrl(s: string): boolean {
  const t = (s ?? '').trim()
  if (!t) return false
  if (/^(https?:\/\/|mailto:)/i.test(t)) return true
  // bare domain like "example.com" or "example.com/path" (needs a dot, no spaces)
  return /^[\w-]+(\.[\w-]+)+([/?#]\S*)?$/.test(t)
}

/**
 * Normalize a user-typed URL: leave http(s)/mailto as-is, prepend `https://` to a
 * bare domain, and return '' for blank input. Does NOT validate beyond scheme —
 * the point is a forgiving author experience, not strict parsing.
 */
export function normalizeUrl(s: string): string {
  const t = (s ?? '').trim()
  if (!t) return ''
  // A scheme the author typed stands: web, email, phone call, text message.
  if (/^(https?:\/\/|mailto:|tel:|sms:)/i.test(t)) return t
  // A bare email address (a CYC, an office) becomes a mail link.
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(t)) return `mailto:${t}`
  // A bare phone number becomes a call link (a phone offers Call / Text).
  if (/^\+?[\d\s().-]{7,}$/.test(t) && (t.match(/\d/g) ?? []).length >= 7) return `tel:${t.replace(/[\s().-]/g, '')}`
  return `https://${t}`
}

/**
 * A URL as people read it: no scheme, no leading `www.`, no trailing slash
 * ("https://www.example.com/" → "example.com"). Display only; the stored value
 * stays the full normalized URL.
 */
export function trimUrlForDisplay(s: string): string {
  return (s ?? '')
    .trim()
    .replace(/^(https?:\/\/|mailto:|tel:|sms:)/i, '')
    .replace(/^www\./i, '')
    .replace(/\/+$/, '')
}


// ---- What a link points at: website, email, phone ------------------------------

export type LinkKind = 'website' | 'email' | 'phone'

/** What a stored URL is: mailto: = email, tel:/sms: = phone, anything else = website. */
export function linkKindOf(url: string | undefined): LinkKind {
  const u = (url ?? '').trim().toLowerCase()
  if (u.startsWith('mailto:')) return 'email'
  if (u.startsWith('tel:') || u.startsWith('sms:')) return 'phone'
  return 'website'
}

/** What the author sees and edits: the stored URL without its scheme (website keeps its address as typed). */
export function linkTypedValue(url: string | undefined): string {
  const u = (url ?? '').trim()
  if (/^(mailto:|tel:|sms:)/i.test(u)) return u.replace(/^(mailto:|tel:|sms:)/i, '')
  return u
}

/** The stored URL for what the author typed, given the chosen kind. Empty stays empty. */
export function buildLinkUrl(kind: LinkKind, typed: string): string {
  const t = (typed ?? '').trim()
  if (!t) return ''
  if (kind === 'email') return `mailto:${t.replace(/^mailto:/i, '')}`
  if (kind === 'phone') {
    const bare = t.replace(/^(tel:|sms:)/i, '')
    return `tel:${bare.replace(/[\s().-]/g, '')}`
  }
  return /^https?:\/\//i.test(t) ? t : `https://${t}`
}
