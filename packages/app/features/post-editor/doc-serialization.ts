/**
 * Document ⇄ Blocks serialization — the CRUX of the document-canvas editor
 * (Consolidated CMS Phase 2R-1, keystone; epic #131).
 *
 * The document-canvas editor (Lexical) is only a *container* for the SAME unified
 * Post model: a `Post.blocks[]` is an ordered list, so a document is an ordered
 * sequence of (prose → {@link TextBlock}) and (widget → a typed {@link Block}).
 * This module is the clean bijection between the two:
 *
 *  - {@link docToBlocks}: walks a Lexical editor-state JSON tree (`{ root: … }`).
 *    A run of prose (paragraph/heading nodes) collapses into ONE markdown
 *    TextBlock; each decorator node (`type: 'post-block'`) becomes its typed
 *    Block. ORDER IS PRESERVED.
 *  - {@link blocksToDocState}: the inverse — a *plain* TextBlock explodes back
 *    into paragraph/heading nodes; a typed Block (and a TextBlock that carries a
 *    per-block `visibility` override or is flagged `containsPii`) becomes a
 *    `post-block` decorator node. Produces a `{ root: … }` editor-state JSON
 *    string-ready for Lexical's `initialConfig.editorState`.
 *
 * WHY metadata-bearing text is a decorator, not bare prose (a PII leak fix):
 * bare paragraph/heading nodes are Lexical's BUILT-IN nodes — they have no place
 * to hold a per-block `visibility`/`containsPii`/`id`, and Lexical strips any
 * extra fields on the first reconcile. A members-only obituary/testimony text
 * block exploded into bare prose therefore lost its `visibility` gate (and its
 * `containsPii` flag) on every keystroke round-trip and silently became public.
 * A `post-block` decorator node carries the FULL typed block as its payload —
 * which Lexical preserves verbatim — so any text block with non-inheritable
 * metadata rides there, exactly like every other typed block, and round-trips
 * losslessly. Plain prose (no override, not PII) stays editable bare text.
 *
 * PURE + DEPENDENCY-LIGHT ON PURPOSE. It imports ONLY types + the pure `genId`
 * helper — never Lexical, never Tamagui — so the round-trip is unit-testable in
 * a plain node vitest environment (no `@tamagui/lucide-icons` mount, no DOM).
 * Lexical exposes its editor state as JSON, so we walk the JSON rather than a
 * live editor.
 *
 * WEB-ONLY feature module: lives under apps/next (a DOM rich-text editor cannot
 * live in the cross-platform packages/ui). This file itself is platform-neutral,
 * but it is a private implementation detail of the web editor.
 */

import type { Block, TextBlock } from '@my/app/types/post'
import { genId } from '@my/ui/src/post-editor/post-reducer'
import { findMarkers, markerFor, segmentBody } from './inline-markers'

// ---- Node type discriminators (mirror Lexical's serialized `type` field) ----
export const POST_BLOCK_TYPE = 'post-block'
const PARAGRAPH_TYPE = 'paragraph'
const HEADING_TYPE = 'heading'
const TEXT_TYPE = 'text'
const ROOT_TYPE = 'root'

// Lexical text-format bitmask (subset we round-trip): see lexical's FORMAT flags.
const IS_BOLD = 1
const IS_ITALIC = 2

// ---- Serialized shapes ------------------------------------------------------
// Local mirrors of Lexical's SerializedNode shapes. Kept here (not imported from
// lexical) so this module has no runtime lexical dependency. Extra fields Lexical
// emits are tolerated on read and defaulted on write.

export interface SerializedTextNode {
  type: typeof TEXT_TYPE
  text: string
  format: number
  detail: number
  mode: 'normal'
  style: string
  version: 1
}

/** A paragraph's children: text runs, plus inline `post-block` decorators. */
export interface SerializedLineBreakNode {
  type: 'linebreak'
  version: 1
}

export type SerializedInlineChild = SerializedTextNode | SerializedPostBlockNode | SerializedLineBreakNode

export interface SerializedParagraphNode {
  type: typeof PARAGRAPH_TYPE
  children: SerializedInlineChild[]
  direction: 'ltr' | null
  format: ''
  indent: 0
  textFormat: 0
  textStyle: ''
  version: 1
}

export interface SerializedHeadingNode {
  type: typeof HEADING_TYPE
  tag: 'h1' | 'h2' | 'h3'
  children: SerializedTextNode[]
  direction: 'ltr' | null
  format: ''
  indent: 0
  version: 1
}

export interface SerializedPostBlockNode {
  type: typeof POST_BLOCK_TYPE
  block: Block
  /**
   * True when this decorator sits INSIDE a paragraph — i.e. the value is a
   * phrase in the author's sentence rather than a standalone element. Derived
   * from position at serialization time, never stored on the Block itself:
   * layout is a consequence of where the marker sits, not a field somebody sets.
   */
  inline?: boolean
  version: 1
}

export type SerializedTopNode =
  | SerializedParagraphNode
  | SerializedHeadingNode
  | SerializedPostBlockNode

export interface SerializedDocState {
  root: {
    type: typeof ROOT_TYPE
    children: SerializedTopNode[]
    direction: 'ltr' | null
    format: ''
    indent: 0
    version: 1
  }
}

// ---- Inline markdown ⇄ text-node marks --------------------------------------

function textNode(text: string, format: number): SerializedTextNode {
  return { type: TEXT_TYPE, text, format, detail: 0, mode: 'normal', style: '', version: 1 }
}

/**
 * Render a run of serialized inline children back to markdown (bold/italic
 * marks). An inline `post-block` decorator becomes its `{{kind:id}}` marker and
 * its carried block is pushed to `collected` — this is what lets a typed value
 * keep its exact place in the author's own words instead of being torn out onto
 * a line of its own.
 */
function renderInline(children: unknown, collected?: Block[]): string {
  if (!Array.isArray(children)) return ''
  return children
    .map((n) => {
      // A soft line break (Shift+Enter, or a pasted signature) keeps its place.
      if (n && (n as { type?: string }).type === 'linebreak') return '\n'
      const node = n as SerializedPostBlockNode
      if (node && node.type === POST_BLOCK_TYPE && node.block) {
        collected?.push(node.block)
        return markerFor(node.block)
      }
      if (!n || typeof (n as SerializedTextNode).text !== 'string') return ''
      let s = (n as SerializedTextNode).text
      const f = typeof (n as SerializedTextNode).format === 'number' ? (n as SerializedTextNode).format : 0
      if (f & IS_ITALIC) s = `*${s}*`
      if (f & IS_BOLD) s = `**${s}**`
      return s
    })
    .join('')
}

/** Parse an inline markdown string into serialized text nodes (bold/italic). */
function parseInline(md: string): SerializedTextNode[] {
  const nodes: SerializedTextNode[] = []
  // ***bold+italic*** | **bold** | *italic*  (non-greedy, no nested markers).
  const re = /\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|\*([^*]+)\*/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(md)) !== null) {
    if (m.index > last) nodes.push(textNode(md.slice(last, m.index), 0))
    if (m[1] !== undefined) nodes.push(textNode(m[1], IS_BOLD | IS_ITALIC))
    else if (m[2] !== undefined) nodes.push(textNode(m[2], IS_BOLD))
    else nodes.push(textNode(m[3]!, IS_ITALIC))
    last = re.lastIndex
  }
  if (last < md.length) nodes.push(textNode(md.slice(last), 0))
  if (nodes.length === 0) nodes.push(textNode('', 0))
  return nodes
}

// ---- Prose block ⇄ paragraph/heading nodes ----------------------------------

function paragraphNode(children: SerializedInlineChild[]): SerializedParagraphNode {
  return {
    type: PARAGRAPH_TYPE,
    children,
    direction: 'ltr',
    format: '',
    indent: 0,
    textFormat: 0,
    textStyle: '',
    version: 1,
  }
}

function headingNode(level: number, children: SerializedTextNode[]): SerializedHeadingNode {
  const tag = (level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3') as SerializedHeadingNode['tag']
  return { type: HEADING_TYPE, tag, children, direction: 'ltr', format: '', indent: 0, version: 1 }
}

/**
 * A TextBlock's markdown body → the paragraph/heading nodes it represents.
 *
 * Defensive on `body`: the type says `string`, but stored posts can carry
 * `body: null` (the `convertEmptyValues` corruption described in
 * `normalize-post.ts`). `normalizePost` repairs that at the read boundary, so
 * this guard is belt-and-braces — a malformed block anywhere else must degrade
 * to an empty paragraph, never white-screen the whole editor (#214).
 */
function textBlockToNodes(
  body: string,
  inlineById?: Map<string, Block>,
  consumed?: Set<string>
): SerializedTopNode[] {
  const nodes: SerializedTopNode[] = []
  for (const raw of (typeof body === 'string' ? body : '').split(/\n{2,}/)) {
    const chunk = raw.trim()
    if (!chunk) continue
    const h = /^(#{1,3})\s+(.*)$/.exec(chunk)
    if (h && !chunk.includes('\n')) {
      nodes.push(headingNode(h[1].length, parseInline(h[2])))
    } else {
      // A single newline inside a paragraph is a line break, not a space:
      // "Love in Christ," / name / group stay on their own lines.
      const children: SerializedInlineChild[] = []
      chunk.split('\n').forEach((line, i) => {
        if (i > 0) children.push({ type: 'linebreak', version: 1 })
        children.push(...inlineChildren(line, inlineById, consumed))
      })
      nodes.push(paragraphNode(children))
    }
  }
  if (nodes.length === 0) nodes.push(paragraphNode([textNode('', 0)]))
  return nodes
}

/**
 * One paragraph's markdown → its children, with `{{kind:id}}` markers expanded
 * into INLINE `post-block` decorator nodes sitting between the text runs. This
 * is what keeps "First class starts at {{time:t2}}" a single flowing sentence
 * instead of three stacked siblings (design §2.2, revised).
 *
 * A marker whose block is missing (deleted, or redacted away) simply collapses —
 * never a literal `{{…}}` leaking into the document.
 */
function inlineChildren(
  markdown: string,
  inlineById?: Map<string, Block>,
  consumed?: Set<string>
): SerializedInlineChild[] {
  if (!inlineById || inlineById.size === 0) return parseInline(markdown)

  const out: SerializedInlineChild[] = []
  for (const seg of segmentBody(markdown)) {
    if (seg.type === 'text') {
      if (seg.text) out.push(...parseInline(seg.text))
      continue
    }
    const block = inlineById.get(seg.marker.id)
    if (!block) continue
    consumed?.add(block.id)
    // `inline` must be set here: without it the loaded node becomes a <div> and
    // breaks the author's line in two.
    out.push({ type: POST_BLOCK_TYPE, block, inline: true, version: 1 })
  }
  if (out.length === 0) out.push(textNode('', 0))
  return out
}

/** One prose node → its markdown string (for {@link docToBlocks} accumulation). */
function proseNodeToMarkdown(
  node: SerializedParagraphNode | SerializedHeadingNode,
  collected?: Block[]
): string {
  if (node.type === HEADING_TYPE) {
    const level = node.tag === 'h1' ? 1 : node.tag === 'h2' ? 2 : 3
    return `${'#'.repeat(level)} ${renderInline(node.children, collected)}`
  }
  return renderInline(node.children, collected)
}

// ---- The bijection ----------------------------------------------------------

interface LooseNode {
  type?: string
  block?: Block
  children?: unknown
  tag?: string
}

function childrenOf(state: unknown): LooseNode[] {
  const s = state as { root?: { children?: unknown }; children?: unknown } | null
  const children = s?.root?.children ?? s?.children
  return Array.isArray(children) ? (children as LooseNode[]) : []
}

/**
 * Walk a Lexical editor-state JSON (`{ root: { children } }`) into ordered Blocks.
 * Consecutive prose nodes collapse into ONE markdown TextBlock; each `post-block`
 * decorator node yields its carried typed Block *verbatim* — including a TextBlock
 * carried there for its `visibility`/`containsPii` metadata, whose fields ride
 * through unchanged (this is the read half of the PII-leak fix: those overrides
 * live on the decorator payload, never on bare prose). Empty/whitespace-only prose
 * is dropped (so editor spacer paragraphs never become phantom TextBlocks). Order
 * is preserved exactly.
 */
export function docToBlocks(state: unknown): Block[] {
  const out: Block[] = []
  let run: string[] = []
  // Blocks found INSIDE the current prose run (inline decorators). They are
  // emitted right after the TextBlock that references them, so `Post.blocks[]`
  // keeps document order and every existing extractor still sees them.
  let inlineRun: Block[] = []

  // A prose run is genuine plain text typed in the canvas: it carries no per-block
  // metadata, so it defaults to `containsPii: false` and NO `visibility` (absent ⇒
  // inherit the post's reach, NOT forced public). Any text block WITH an override
  // is not here — it arrives via the `post-block` branch below, fields intact.
  const flush = () => {
    const body = run.filter((s) => s.trim().length > 0).join('\n\n')
    const inline = inlineRun
    run = []
    inlineRun = []
    if (body.length === 0) {
      // Prose gone but its inline values survive — keep them rather than lose data.
      out.push(...inline)
      return
    }
    out.push({ id: genId(), kind: 'text', body, containsPii: false } satisfies TextBlock)
    out.push(...inline)
  }

  for (const child of childrenOf(state)) {
    if (child.type === POST_BLOCK_TYPE && child.block) {
      flush()
      out.push(child.block)
    } else if (child.type === PARAGRAPH_TYPE || child.type === HEADING_TYPE) {
      run.push(
        proseNodeToMarkdown(
          child as unknown as SerializedParagraphNode | SerializedHeadingNode,
          inlineRun
        )
      )
    }
    // Unknown node kinds are ignored (defensive against future Lexical nodes).
  }
  flush()
  return out
}

/**
 * True when a TextBlock carries per-block metadata that bare paragraph/heading
 * nodes cannot hold: an explicit {@link Visibility} override, or a `containsPii`
 * flag. Such a block MUST ride as a `post-block` decorator node (whose payload
 * Lexical preserves verbatim) instead of exploding into bare prose — otherwise
 * the override is silently dropped on the round-trip and the block leaks (see the
 * module header). A plain text block (no override, not PII) stays editable prose.
 */
function textBlockNeedsWrapper(block: TextBlock): boolean {
  return block.visibility !== undefined || block.containsPii === true
}

/**
 * The inverse: ordered Blocks → a Lexical editor-state JSON. A *plain* TextBlock
 * explodes back into paragraph/heading nodes; every other Block kind — and a
 * TextBlock that {@link textBlockNeedsWrapper} (a `visibility` override or
 * `containsPii`) — becomes a `post-block` decorator node carrying the full typed
 * block, so its metadata round-trips losslessly. A trailing empty paragraph is
 * appended when the document is empty or ends on a decorator node, so the caret
 * always has editable prose to land in (and it is dropped again by
 * {@link docToBlocks}, keeping the round-trip stable).
 */
export function blocksToDocState(blocks: Block[]): SerializedDocState {
  // A block is placed by the PROSE, not by a field on itself: if some text
  // block's body carries `{{kind:id}}`, the block is emitted there. Everything
  // else keeps a top-level slot, which is exactly today's behaviour — so posts
  // authored before markers existed round-trip unchanged.
  const referenced = new Set<string>()
  for (const b of blocks) {
    if (b.kind === 'text' && typeof b.body === 'string') {
      for (const mk of findMarkers(b.body)) referenced.add(mk.id)
    }
  }
  const byId = new Map(blocks.map((b) => [b.id, b] as const))
  const consumed = new Set<string>()

  const children: SerializedTopNode[] = []
  for (const block of blocks) {
    if (referenced.has(block.id)) continue // emitted at its marker
    if (block.kind === 'text' && !textBlockNeedsWrapper(block)) {
      children.push(...textBlockToNodes(block.body, byId, consumed))
    } else {
      children.push({ type: POST_BLOCK_TYPE, block, version: 1 })
    }
  }

  // A marker can name a block that no longer exists; conversely a referenced
  // block whose host prose was deleted would vanish. Re-append the survivors at
  // top level so nothing is ever silently lost.
  for (const id of referenced) {
    const block = byId.get(id)
    if (block && !consumed.has(id)) children.push({ type: POST_BLOCK_TYPE, block, version: 1 })
  }
  const last = children[children.length - 1]
  if (!last || last.type === POST_BLOCK_TYPE) {
    children.push(paragraphNode([textNode('', 0)]))
  }
  return {
    root: { type: ROOT_TYPE, children, direction: 'ltr', format: '', indent: 0, version: 1 },
  }
}

/**
 * PURE model of the armed-tool insert: drop a `post-block` decorator node into a
 * root child list at `index`. This is the exact state transition the live
 * {@link ArmedToolPlugin} performs (`$insertNodeToNearestRoot`) — factored out so
 * "arming a tool + clicking inserts the right kind at the right position" is
 * unit-testable without mounting Lexical.
 */
export function insertBlockNodeAt(
  children: SerializedTopNode[],
  index: number,
  block: Block
): SerializedTopNode[] {
  const node: SerializedPostBlockNode = { type: POST_BLOCK_TYPE, block, version: 1 }
  const clamped = Math.max(0, Math.min(index, children.length))
  return [...children.slice(0, clamped), node, ...children.slice(clamped)]
}
