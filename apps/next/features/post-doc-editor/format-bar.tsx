'use client'

/**
 * The formatting bar above the page, like Google Docs: bold, italic, undo, redo.
 * Bold and italic are stored as ** and * (the same markers the published page
 * and the email already read). Buttons keep the author's selection: a tap on
 * the bar must not move focus out of the document.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import {
  $getSelection,
  $isRangeSelection,
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  COMMAND_PRIORITY_LOW,
  FORMAT_TEXT_COMMAND,
  REDO_COMMAND,
  UNDO_COMMAND,
} from 'lexical'
import { Bold, Italic, Undo2, Redo2 } from '@tamagui/lucide-icons'

function BarButton({
  label,
  active,
  disabled,
  onPress,
  children,
}: {
  label: string
  active?: boolean
  disabled?: boolean
  onPress: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      // Keep the selection: pressing a button would otherwise take focus.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
      style={{
        width: 30,
        height: 30,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: 'none',
        borderRadius: 6,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.35 : 1,
        background: active ? 'var(--blue4)' : 'transparent',
        color: 'inherit',
      }}
    >
      {children}
    </button>
  )
}

export function FormatBar() {
  const [editor] = useLexicalComposerContext()
  const [bold, setBold] = useState(false)
  const [italic, setItalic] = useState(false)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)

  useEffect(() => {
    const unregisterUpdates = editor.registerUpdateListener(({ editorState }) => {
      editorState.read(() => {
        const sel = $getSelection()
        if ($isRangeSelection(sel)) {
          setBold(sel.hasFormat('bold'))
          setItalic(sel.hasFormat('italic'))
        }
      })
    })
    const unregisterUndo = editor.registerCommand(
      CAN_UNDO_COMMAND,
      (v: boolean) => (setCanUndo(v), false),
      COMMAND_PRIORITY_LOW
    )
    const unregisterRedo = editor.registerCommand(
      CAN_REDO_COMMAND,
      (v: boolean) => (setCanRedo(v), false),
      COMMAND_PRIORITY_LOW
    )
    return () => {
      unregisterUpdates()
      unregisterUndo()
      unregisterRedo()
    }
  }, [editor])

  return (
    <div
      role="toolbar"
      aria-label="Text formatting"
      style={{ display: 'flex', gap: 2, padding: '4px 0 8px', alignItems: 'center' }}
    >
      <BarButton label="Undo" disabled={!canUndo} onPress={() => editor.dispatchCommand(UNDO_COMMAND, undefined)}>
        <Undo2 size={16} />
      </BarButton>
      <BarButton label="Redo" disabled={!canRedo} onPress={() => editor.dispatchCommand(REDO_COMMAND, undefined)}>
        <Redo2 size={16} />
      </BarButton>
      <span style={{ width: 1, height: 18, background: 'var(--borderColor)', margin: '0 6px' }} />
      <BarButton label="Bold (Ctrl+B)" active={bold} onPress={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'bold')}>
        <Bold size={16} />
      </BarButton>
      <BarButton label="Italic (Ctrl+I)" active={italic} onPress={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'italic')}>
        <Italic size={16} />
      </BarButton>
    </div>
  )
}
