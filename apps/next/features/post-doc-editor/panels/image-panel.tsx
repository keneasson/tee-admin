'use client'

/**
 * The image's one setting: how the prose sits with it. Three ICON buttons, no
 * text (owner spec): the picture as a square with an X, and short bars for the
 * words — none (the image on its own line), image on the left, image on the
 * right. The tool's header already draws the title and the X, so this is the
 * whole body.
 */
import type { CSSProperties } from 'react'
import type { FlyerBlock, ImageLayout } from '@my/app/types/post'
import { imageLayoutOf } from '@my/app/utils/post-attachments'
import type { PanelProps } from './types'

const OPTIONS: Array<{ layout: ImageLayout; label: string }> = [
  { layout: 'none', label: 'No wrap' },
  { layout: 'left', label: 'Image on the left' },
  { layout: 'right', label: 'Image on the right' },
]

export function ImagePanel({ block, onChange }: PanelProps<FlyerBlock>) {
  const current = imageLayoutOf(block)
  return (
    <div role="radiogroup" aria-label="Image layout" style={rowStyle}>
      {OPTIONS.map(({ layout, label }) => {
        const selected = current === layout
        return (
          <button
            key={layout}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            title={label}
            onClick={() => onChange({ ...block, layout })}
            style={{
              ...buttonStyle,
              borderColor: selected ? 'var(--blue9)' : 'var(--borderColor)',
              background: selected ? 'var(--blue3)' : 'var(--background)',
              color: selected ? 'var(--blue11)' : 'var(--color11)',
            }}
          >
            <LayoutIcon layout={layout} />
          </button>
        )
      })}
    </div>
  )
}

/** A square with an X (the image) and text bars to its left, right, or none. */
export function LayoutIcon({ layout }: { layout: ImageLayout }) {
  const box = (x: number, size: number) => (
    <g>
      <rect x={x} y={4} width={size} height={size} rx={2} fill="none" stroke="currentColor" strokeWidth={1.6} />
      <path
        d={`M${x + 3} ${7} L${x + size - 3} ${4 + size - 3} M${x + size - 3} ${7} L${x + 3} ${4 + size - 3}`}
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
      />
    </g>
  )
  const bars = (x: number, width: number, ys: number[]) =>
    ys.map((y) => (
      <line key={`${x}-${y}`} x1={x} y1={y} x2={x + width} y2={y} stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
    ))
  return (
    <svg width={44} height={32} viewBox="0 0 44 32" aria-hidden focusable="false" data-layout={layout}>
      {layout === 'none' ? (
        <>
          {box(14, 16)}
          {bars(6, 32, [25, 29])}
        </>
      ) : layout === 'left' ? (
        <>
          {box(4, 16)}
          {bars(24, 16, [8, 13, 18, 23, 28])}
        </>
      ) : (
        <>
          {box(24, 16)}
          {bars(4, 16, [8, 13, 18, 23, 28])}
        </>
      )}
    </svg>
  )
}

const rowStyle: CSSProperties = { display: 'flex', gap: 8 }

const buttonStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 60,
  height: 46,
  borderRadius: 8,
  borderWidth: 1,
  borderStyle: 'solid',
  cursor: 'pointer',
}
