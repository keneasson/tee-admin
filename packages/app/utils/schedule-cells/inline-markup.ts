/**
 * Text cells keep their bold / italic / links as a few characters of markup in
 * the stored string (`**bold**`, `*italic*`, `[label](https://…)`), the same
 * lightweight syntax `AutoLinkText` already understands, so every reader of a
 * schedule row keeps working. The inline editor (Tiptap, web) speaks HTML;
 * these two functions are the whole bridge. Pure, no DOM.
 */

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c])
const unescapeHtml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

/** Stored text → HTML for the inline editor. */
export function inlineToHtml(text: string): string {
  let html = escapeHtml(text)
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  html = html.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>')
  return `<p>${html}</p>`
}

/** The inline editor's HTML → stored text. Only bold, italic and links survive. */
export function htmlToInline(html: string): string {
  let out = html
    .replace(/<\/p>\s*<p>/g, ' ')
    .replace(/<br\s*\/?>/g, ' ')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, '[$2]($1)')
    .replace(/<(strong|b)>([\s\S]*?)<\/\1>/g, '**$2**')
    .replace(/<(em|i)>([\s\S]*?)<\/\1>/g, '*$2*')
    .replace(/<\/?p>/g, '')
    .replace(/<[^>]+>/g, '')
  out = unescapeHtml(out)
  return out.trim()
}
