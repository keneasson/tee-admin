'use client'

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import type { CellType } from '@my/app/config/schedule-fields'
import {
  checkCell,
  copyText,
  type CellValue,
  type MeetingCell,
  type PersonCell,
  type PlaceCell,
} from '@my/app/utils/schedule-cells/cell-types'
import { htmlToInline, inlineToHtml } from '@my/app/utils/schedule-cells/inline-markup'
import type { ScheduleEditorApi } from '@my/app/features/schedule-editor'

/**
 * Inline editors for the schedule grid's cell types (docs/NATIVE_SCHEDULE_EDITOR.md §4).
 * Web only (DOM inputs, Tiptap). Each editor reports ONE of: commit(value, move),
 * cancel(). `move` is where the selection goes next: 'down' (Enter), 'right'
 * (Tab), 'left' (Shift+Tab) or 'stay'.
 */

export type Move = 'down' | 'right' | 'left' | 'stay'

export interface EditorProps {
  type: CellType
  value: CellValue
  /** Typing on a selected cell REPLACES what is in it: the first character typed. */
  initialText?: string
  api: ScheduleEditorApi
  ecclesia: string
  onCommit: (value: CellValue, move: Move) => void
  onCancel: () => void
}

const field: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '6px 8px',
  font: 'inherit',
  border: '2px solid var(--blue9, #2563eb)',
  borderRadius: 4,
  background: 'var(--background, #fff)',
  color: 'var(--color, #111)',
}

const popover: CSSProperties = {
  position: 'absolute',
  top: '100%',
  left: 0,
  zIndex: 30,
  minWidth: 260,
  maxWidth: 360,
  background: 'var(--background, #fff)',
  color: 'var(--color, #111)',
  border: '1px solid var(--borderColor, #ccc)',
  borderRadius: 6,
  boxShadow: '0 6px 20px rgba(0,0,0,.18)',
  padding: 4,
}

function moveFor(e: { key: string; shiftKey: boolean }): Move | null {
  if (e.key === 'Enter') return 'down'
  if (e.key === 'Tab') return e.shiftKey ? 'left' : 'right'
  return null
}

export function CellEditor(props: EditorProps) {
  switch (props.type) {
    case 'person':
      return <PersonEditor {...props} />
    case 'place':
      return <PlaceEditor {...props} />
    case 'text':
      return <InlineTextEditor {...props} />
    case 'meeting':
      return <MeetingEditor {...props} />
    default:
      return <SimpleEditor {...props} />
  }
}

/** passage / hymn / link: a plain input with the cell type's check shown as you type. */
function SimpleEditor({ type, value, initialText, onCommit, onCancel }: EditorProps) {
  const [text, setText] = useState(initialText ?? copyText(type, value))
  const [problem, setProblem] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    if (initialText === undefined) ref.current?.select()
  }, [initialText])

  const commit = (move: Move) => {
    const checked = checkCell(type, text)
    if (!checked.ok) return setProblem(checked.message)
    onCommit(checked.value, move)
  }
  const onKeyDown = (e: ReactKeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') return onCancel()
    const m = moveFor(e)
    if (m) {
      e.preventDefault()
      commit(m)
    }
  }
  return (
    <div style={{ position: 'relative' }}>
      <input
        ref={ref}
        value={text}
        inputMode={type === 'hymn' ? 'text' : undefined}
        placeholder={type === 'passage' ? 'Rom 8:1-17' : type === 'link' ? 'https://' : type === 'hymn' ? '123' : ''}
        aria-label="Edit cell"
        aria-invalid={problem ? true : undefined}
        onChange={(e) => {
          setText(e.target.value)
          setProblem(null)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => commit('stay')}
        style={field}
      />
      {problem ? (
        <div role="alert" style={{ ...popover, minWidth: 220, color: 'var(--red10, #b91c1c)', padding: 6, fontSize: 13 }}>
          {problem}
        </div>
      ) : null}
    </div>
  )
}

/** Text cells: a small Tiptap editor (bold, italic and links only), one line. */
function InlineTextEditor({ value, initialText, onCommit, onCancel }: EditorProps) {
  const initial = initialText ?? (typeof value === 'string' ? value : '')
  const done = useRef(false)
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        blockquote: false,
        codeBlock: false,
        code: false,
        strike: false,
        horizontalRule: false,
        underline: false,
        hardBreak: false,
        link: { openOnClick: false, autolink: true, protocols: ['http', 'https'] },
      }),
    ],
    content: initialText !== undefined ? `<p>${initialText.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)}</p>` : inlineToHtml(initial),
    editorProps: {
      attributes: { 'aria-label': 'Edit cell', style: 'outline:none;min-height:1.4em;' },
      handleKeyDown: (_view, e) => {
        if (e.key === 'Escape') {
          done.current = true
          onCancel()
          return true
        }
        const m = moveFor(e)
        if (m) {
          e.preventDefault()
          finish(m)
          return true
        }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault()
          const url = window.prompt('Link address (https://…)')
          if (url && /^https?:\/\//i.test(url)) editor?.chain().focus().setLink({ href: url }).run()
          return true
        }
        e.stopPropagation()
        return false
      },
    },
    onBlur: () => finish('stay'),
  })
  const finish = (move: Move) => {
    if (done.current) return
    done.current = true
    const text = editor ? htmlToInline(editor.getHTML()) : initial
    onCommit(text === '' ? null : text, move)
  }
  useEffect(() => {
    editor?.commands.focus(initialText !== undefined ? 'end' : 'all')
  }, [editor, initialText])
  return (
    <div style={{ ...field, padding: '4px 8px' }} onKeyDown={(e) => e.stopPropagation()}>
      <EditorContent editor={editor} />
      <div style={{ fontSize: 11, opacity: 0.6 }}>Bold ⌘B · italic ⌘I · link ⌘K</div>
    </div>
  )
}

type Candidate = { personId: string; displayName: string; ecclesia?: string }

/** person: type a name and pick from people; or add a visiting brother. */
function PersonEditor({ value, initialText, api, ecclesia, onCommit, onCancel }: EditorProps) {
  const current = (value as PersonCell | null) ?? null
  const [text, setText] = useState(initialText ?? current?.name ?? '')
  const [results, setResults] = useState<Candidate[]>([])
  const [hint, setHint] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const [adding, setAdding] = useState(false)
  const [visitor, setVisitor] = useState({ firstName: '', lastName: '', ecclesia: '', email: '' })
  const [problem, setProblem] = useState<string | null>(null)
  const seq = useRef(0)
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)

  useEffect(() => {
    ref.current?.focus()
    if (initialText === undefined) ref.current?.select()
  }, [initialText])

  // Search as you type; for a name that is "Not matched", start with the resolver's suggestions.
  useEffect(() => {
    const q = text.trim()
    if (q.length < 2) {
      setResults([])
      return
    }
    const mine = ++seq.current
    const t = setTimeout(async () => {
      const [found, resolved] = await Promise.all([api.searchPeople(q), api.resolveName(q)])
      if (mine !== seq.current) return
      const list: Candidate[] = found.ok ? [...found.data.candidates] : []
      if (resolved.ok) {
        const r = resolved.data as any
        const extra: Candidate[] = r.candidates ?? r.suggestions ?? (r.status === 'matched' ? [{ personId: r.personId, displayName: r.displayName }] : [])
        for (const c of extra) if (!list.some((x) => x.personId === c.personId)) list.unshift(c)
        if (r.status === 'typo') setHint('Did you mean one of these?')
        else if (r.status === 'ambiguous') setHint('More than one person has that name. Pick one.')
        else setHint(null)
      }
      setResults(list.slice(0, 8))
      setActive(0)
    }, 200)
    return () => clearTimeout(t)
  }, [text, api])

  const finish = (v: PersonCell | null, move: Move) => {
    if (done.current) return
    done.current = true
    onCommit(v, move)
  }
  const pick = (c: Candidate, move: Move = 'down') => finish({ name: c.displayName, personId: c.personId }, move)
  const typed = (move: Move) => {
    const name = text.trim()
    // Unchanged text keeps the existing link (and any pick behind it).
    if (current && name === current.name) return finish(current, move)
    finish(name === '' ? null : { name }, move)
  }

  const onKeyDown = (e: ReactKeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      done.current = true
      return onCancel()
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      return setActive((a) => Math.min(a + 1, Math.max(results.length - 1, 0)))
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      return setActive((a) => Math.max(a - 1, 0))
    }
    const m = moveFor(e)
    if (m) {
      e.preventDefault()
      // Enter on a list picks the highlighted person; Tab (or Enter with no list) keeps what was typed.
      if (e.key === 'Enter' && results[active] && text.trim() !== (current?.name ?? '')) return pick(results[active], m)
      typed(m)
    }
  }

  const saveVisitor = async () => {
    const v = visitor
    if (!v.firstName.trim() || !v.lastName.trim() || !v.ecclesia.trim()) {
      return setProblem('First name, last name and ecclesia are needed.')
    }
    const res = await api.addVisitor({
      firstName: v.firstName.trim(),
      lastName: v.lastName.trim(),
      ecclesia: v.ecclesia.trim(),
      ...(v.email.trim() ? { email: v.email.trim() } : {}),
    })
    if (!res.ok) return setProblem(res.error.error || 'Could not add them.')
    finish({ name: res.data.displayName, personId: res.data.personId }, 'down')
  }

  if (adding) {
    return (
      <div style={{ position: 'relative' }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { done.current = true; onCancel() } }}>
        <div style={{ ...popover, position: 'static', padding: 8, display: 'grid', gap: 6 }}>
          <strong style={{ fontSize: 13 }}>Add a visiting brother</strong>
          {(['firstName', 'lastName', 'ecclesia', 'email'] as const).map((k) => (
            <input
              key={k}
              aria-label={k === 'firstName' ? 'First name' : k === 'lastName' ? 'Last name' : k === 'ecclesia' ? 'Their ecclesia' : 'Email (optional)'}
              placeholder={k === 'firstName' ? 'First name' : k === 'lastName' ? 'Last name' : k === 'ecclesia' ? 'Their ecclesia' : 'Email (optional)'}
              value={visitor[k]}
              autoFocus={k === 'firstName'}
              onChange={(e) => setVisitor((s) => ({ ...s, [k]: e.target.value }))}
              onKeyDown={(e) => { if (e.key === 'Enter') void saveVisitor() }}
              style={{ ...field, border: '1px solid var(--borderColor, #ccc)' }}
            />
          ))}
          {problem ? <div role="alert" style={{ color: 'var(--red10, #b91c1c)', fontSize: 13 }}>{problem}</div> : null}
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={() => void saveVisitor()}>Add and pick</button>
            <button type="button" onClick={() => { done.current = true; onCancel() }}>Cancel</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={{ position: 'relative' }}>
      <input
        ref={ref}
        value={text}
        role="combobox"
        aria-expanded={results.length > 0}
        aria-label="Person"
        placeholder="Type a name"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={(e) => {
          // Clicking a result or the add button must not count as leaving.
          if (e.relatedTarget && (e.currentTarget.parentElement as HTMLElement).contains(e.relatedTarget as Node)) return
          setTimeout(() => typed('stay'), 120)
        }}
        style={field}
      />
      <div style={popover} role="listbox" onMouseDown={(e) => e.preventDefault()}>
        {hint ? <div style={{ fontSize: 12, padding: '4px 8px', opacity: 0.8 }}>{hint}</div> : null}
        {results.map((c, i) => (
          <div
            key={c.personId}
            role="option"
            aria-selected={i === active}
            onMouseEnter={() => setActive(i)}
            onClick={() => pick(c)}
            style={{ padding: '6px 8px', cursor: 'pointer', borderRadius: 4, display: 'flex', justifyContent: 'space-between', gap: 8, background: i === active ? 'var(--blue3, #dbeafe)' : 'transparent' }}
          >
            <span>{c.displayName}</span>
            {c.ecclesia ? <span style={{ fontSize: 12, opacity: 0.7 }}>{c.ecclesia}</span> : null}
          </div>
        ))}
        <div
          role="option"
          aria-selected={false}
          onClick={() => {
            const [first, ...rest] = text.trim().split(/\s+/)
            setVisitor((v) => ({ ...v, firstName: first ?? '', lastName: rest.join(' ') }))
            setAdding(true)
          }}
          style={{ padding: '6px 8px', cursor: 'pointer', borderTop: results.length ? '1px solid var(--borderColor, #ddd)' : undefined }}
        >
          ＋ Add a visiting brother
        </div>
      </div>
    </div>
  )
}

/** place: pick an ecclesia (its hall address comes from the directory) or type an address. */
function PlaceEditor({ value, initialText, onCommit, onCancel }: EditorProps) {
  const current = (value as PlaceCell | null) ?? null
  const [text, setText] = useState(initialText ?? current?.text ?? '')
  const [results, setResults] = useState<Array<{ ecclesiaId?: string; name: string; city?: string }>>([])
  const [active, setActive] = useState(-1)
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    ref.current?.focus()
    if (initialText === undefined) ref.current?.select()
  }, [initialText])
  useEffect(() => {
    const q = text.trim()
    if (q.length < 2) return setResults([])
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/ecclesia/search?q=${encodeURIComponent(q)}&limit=6`, { cache: 'no-store' })
        const json = await res.json()
        setResults(Array.isArray(json?.data) ? json.data : [])
      } catch {
        setResults([])
      }
    }, 200)
    return () => clearTimeout(t)
  }, [text])

  const finish = (v: PlaceCell | null, move: Move) => {
    if (done.current) return
    done.current = true
    onCommit(v, move)
  }
  const typed = (move: Move) => {
    const t = text.trim()
    if (current && t === current.text) return finish(current, move)
    finish(t === '' ? null : { text: t }, move)
  }
  return (
    <div style={{ position: 'relative' }}>
      <input
        ref={ref}
        value={text}
        aria-label="Place"
        placeholder="An ecclesia, or an address"
        onChange={(e) => { setText(e.target.value); setActive(-1) }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape') { done.current = true; return onCancel() }
          if (e.key === 'ArrowDown') { e.preventDefault(); return setActive((a) => Math.min(a + 1, results.length - 1)) }
          if (e.key === 'ArrowUp') { e.preventDefault(); return setActive((a) => Math.max(a - 1, -1)) }
          const m = moveFor(e)
          if (!m) return
          e.preventDefault()
          if (active >= 0 && results[active]) {
            const r = results[active]
            return finish({ text: r.name, ecclesiaId: r.ecclesiaId }, m)
          }
          typed(m)
        }}
        onBlur={(e) => {
          if (e.relatedTarget && (e.currentTarget.parentElement as HTMLElement).contains(e.relatedTarget as Node)) return
          setTimeout(() => typed('stay'), 120)
        }}
        style={field}
      />
      {results.length > 0 ? (
        <div style={popover} role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {results.map((r, i) => (
            <div
              key={r.name}
              role="option"
              aria-selected={i === active}
              onClick={() => finish({ text: r.name, ecclesiaId: r.ecclesiaId }, 'down')}
              style={{ padding: '6px 8px', cursor: 'pointer', borderRadius: 4, background: i === active ? 'var(--blue3, #dbeafe)' : 'transparent' }}
            >
              {r.name}
              {r.city ? <span style={{ fontSize: 12, opacity: 0.7 }}>{`  ${r.city}`}</span> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** meeting: a Zoom / Meet / Teams link, with an optional meeting ID and passcode. */
function MeetingEditor({ value, initialText, onCommit, onCancel }: EditorProps) {
  const cur = (value as MeetingCell | null) ?? null
  const [url, setUrl] = useState(initialText ?? cur?.url ?? '')
  const [meetingId, setMeetingId] = useState(cur?.meetingId ?? '')
  const [passcode, setPasscode] = useState(cur?.passcode ?? '')
  const [problem, setProblem] = useState<string | null>(null)
  const done = useRef(false)
  const commit = (move: Move) => {
    const checked = checkCell('meeting', { url, meetingId, passcode })
    if (!checked.ok) return setProblem(checked.message)
    if (done.current) return
    done.current = true
    onCommit(checked.value, move)
  }
  const keys = (e: ReactKeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') { done.current = true; return onCancel() }
    if (e.key === 'Enter') { e.preventDefault(); commit('down') }
  }
  const input = (label: string, v: string, set: (s: string) => void, auto = false) => (
    <input aria-label={label} placeholder={label} value={v} autoFocus={auto} onChange={(e) => { set(e.target.value); setProblem(null) }} onKeyDown={keys} style={{ ...field, border: '1px solid var(--borderColor, #ccc)' }} />
  )
  return (
    <div style={{ position: 'relative' }}>
      <div style={{ ...popover, position: 'static', padding: 8, display: 'grid', gap: 6 }}>
        {input('Meeting link (Zoom, Meet, Teams)', url, setUrl, true)}
        {input('Meeting ID (optional)', meetingId, setMeetingId)}
        {input('Passcode (optional)', passcode, setPasscode)}
        {problem ? <div role="alert" style={{ color: 'var(--red10, #b91c1c)', fontSize: 13 }}>{problem}</div> : null}
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" onClick={() => commit('stay')}>Save</button>
          <button type="button" onClick={() => { done.current = true; onCancel() }}>Cancel</button>
        </div>
      </div>
    </div>
  )
}
