import sharp from 'sharp'

/** Width of the copy shown on the web page. */
export const PREVIEW_WIDTH = 1200
/** Width of the copy shown in email. */
export const EMAIL_WIDTH = 600

/** Raster types sharp can resize safely. GIF (animation) and SVG (vector) are left alone. */
const RESIZABLE = new Set(['image/jpeg', 'image/png', 'image/webp'])

/**
 * Make a resized JPEG copy of an uploaded image, `width` px wide at most.
 * Returns null when there is nothing to do or it fails — the caller then simply
 * carries on with the original (fail soft; an upload must never fail on this).
 * Smaller originals are not enlarged: null again, the original is already fine.
 */
export async function resizeImageToJpeg(
  input: Buffer,
  mimeType: string,
  width: number
): Promise<Buffer | null> {
  if (!RESIZABLE.has(mimeType)) return null
  try {
    const image = sharp(input, { failOn: 'none' }).rotate() // honour EXIF orientation
    const meta = await image.metadata()
    if (meta.width && meta.width <= width) return null
    return await image
      .resize({ width, withoutEnlargement: true })
      .flatten({ background: '#ffffff' }) // PNG transparency → white for JPEG
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer()
  } catch (error) {
    console.error('Image resize failed (continuing with the original):', error)
    return null
  }
}
