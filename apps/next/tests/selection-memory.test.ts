import { describe, it, expect } from 'vitest'
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  $createRangeSelection,
  createEditor,
} from 'lexical'
import { $nextMemory, $restoreRange, type RangeMemory } from '../features/post-doc-editor/selection-memory'

function setup() {
  const editor = createEditor({ onError: (e) => { throw e } })
  let textKey = ''
  editor.update(() => {
    const p = $createParagraphNode()
    const t = $createTextNode('Join us at Cambridge Ecclesia today')
    textKey = t.getKey()
    p.append(t)
    $getRoot().clear().append(p)
  }, { discrete: true })
  return { editor, textKey }
}

function select(editor: ReturnType<typeof createEditor>, key: string, from: number, to: number) {
  editor.update(() => {
    const sel = $createRangeSelection()
    sel.anchor.set(key, from, 'text')
    sel.focus.set(key, to, 'text')
    $setSelection(sel)
  }, { discrete: true })
}

describe('selection memory', () => {
  it('remembers a real selection and restores it after it is lost', () => {
    const { editor, textKey } = setup()
    select(editor, textKey, 11, 29)
    let memory: RangeMemory | null = null
    editor.getEditorState().read(() => {
      const next = $nextMemory()
      if ('set' in next) memory = next.set
    })
    expect(memory).not.toBeNull()

    editor.update(() => $setSelection(null), { discrete: true })
    let restored = ''
    editor.update(() => {
      expect($getSelection()).toBeNull()
      const sel = $restoreRange(memory as unknown as RangeMemory)
      restored = sel && $isRangeSelection(sel) ? sel.getTextContent() : ''
    }, { discrete: true })
    expect(restored).toBe('Cambridge Ecclesia')
  })

  it('a collapsed caret clears the memory; no selection keeps it', () => {
    const { editor, textKey } = setup()
    select(editor, textKey, 5, 5)
    editor.getEditorState().read(() => expect($nextMemory()).toEqual({ clear: true }))
    editor.update(() => $setSelection(null), { discrete: true })
    editor.getEditorState().read(() => expect($nextMemory()).toEqual({ keep: true }))
  })

  it('does not restore words that are gone', () => {
    const { editor, textKey } = setup()
    select(editor, textKey, 11, 29)
    let memory: RangeMemory | null = null
    editor.getEditorState().read(() => {
      const next = $nextMemory()
      if ('set' in next) memory = next.set
    })
    editor.update(() => $getRoot().clear(), { discrete: true })
    editor.update(() => {
      expect($restoreRange(memory as unknown as RangeMemory)).toBeNull()
    }, { discrete: true })
  })
})
