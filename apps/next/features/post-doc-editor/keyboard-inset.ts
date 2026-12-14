/**
 * How much of the bottom of the layout an on-screen keyboard covers, in CSS px.
 * Android Chrome and iOS Safari open the keyboard OVER the page: `innerHeight`
 * stays put while the visual viewport shrinks (and may scroll). Pure, tested.
 */
export function keyboardInset(innerHeight: number, viewportHeight: number, viewportOffsetTop: number): number {
  return Math.max(0, Math.round(innerHeight - viewportHeight - viewportOffsetTop))
}
