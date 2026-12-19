import { describe, expect, it } from 'vitest'
import { keyboardInset } from '../features/post-doc-editor/keyboard-inset'

// The Insert panel sits on top of a phone's on-screen keyboard, not behind it.
describe('keyboardInset', () => {
  it('no keyboard: nothing covered', () => {
    expect(keyboardInset(915, 915, 0)).toBe(0)
  })
  it('keyboard open: the covered height', () => {
    expect(keyboardInset(915, 560, 0)).toBe(355)
  })
  it('keyboard open and the page scrolled within the visible area', () => {
    expect(keyboardInset(915, 560, 120)).toBe(235)
  })
  it('never negative (pinch zoom out, rounding)', () => {
    expect(keyboardInset(915, 920, 0)).toBe(0)
  })
})
