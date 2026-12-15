// Content-aware product card layout.
//
// Each card picks its own layout from WHAT it contains and the SHAPE of its
// product photo, instead of from hardcoded per-catalogue/per-page rules:
//
//   photo                    -> product only
//   photo-drawing            -> product + dimension drawing
//   photo-display            -> product + display/installation image(s)
//   photo-drawing-display    -> product + drawing + display
//
// Orientation comes from the photo's aspect ratio. A wide photo (a ceiling
// plank, a profile strip) stacks its companions BELOW it so it can use the full
// card width; a tall/square photo puts them BESIDE it. Three or more display
// images form a gallery, which always runs full width under the product.
//
// Track sizes are minmax(0, auto) / minmax(0, Nfr): every image can grow to its
// natural size but shrinks before it would overflow the card's row.

export const MODES = {
  PHOTO: 'photo',
  PHOTO_DRAWING: 'photo-drawing',
  PHOTO_DISPLAY: 'photo-display',
  FULL: 'photo-drawing-display',
}

export const WIDE_RATIO = 1.4   // width / height at or above this counts as "wide"
export const GALLERY_MIN = 3    // this many display images form a gallery row

export function pickMode({ hasDrawing = false, displayCount = 0 } = {}) {
  if (hasDrawing && displayCount > 0) return MODES.FULL
  if (hasDrawing) return MODES.PHOTO_DRAWING
  if (displayCount > 0) return MODES.PHOTO_DISPLAY
  return MODES.PHOTO
}

/** Columns for the display images: a gallery spreads up to 4 across. */
export function displayColumns(displayCount) {
  if (!displayCount) return 0
  return displayCount >= GALLERY_MIN ? Math.min(4, displayCount) : Math.min(2, displayCount)
}

const AUTO = 'minmax(0, auto)'
const FR = (n = 1) => `minmax(0, ${n}fr)`

/**
 * @param {object} c
 * @param {boolean} c.hasDrawing
 * @param {number}  c.displayCount
 * @param {number|null} c.photoRatio  width/height of the product photo, null if unknown
 * @returns {{ mode, orientation, gallery, areas, columns, rows }}
 */
export function pickLayout({ hasDrawing = false, displayCount = 0, photoRatio = null } = {}) {
  const mode = pickMode({ hasDrawing, displayCount })
  // Unknown ratio: assume wide — most catalogue product shots are landscape.
  const orientation = (photoRatio ?? WIDE_RATIO) >= WIDE_RATIO ? 'wide' : 'tall'
  const wide = orientation === 'wide'
  const gallery = displayCount >= GALLERY_MIN

  let areas, columns, rows
  switch (mode) {
    case MODES.PHOTO:
      areas = '"photo"'; columns = FR(); rows = FR()
      break
    case MODES.PHOTO_DRAWING:
      if (wide) { areas = '"photo" "drawing"'; columns = FR(); rows = `${AUTO} ${AUTO}` }
      else { areas = '"photo drawing"'; columns = `${FR(1.4)} ${FR()}`; rows = FR() }
      break
    case MODES.PHOTO_DISPLAY:
      if (wide || gallery) { areas = '"photo" "display"'; columns = FR(); rows = `${FR(1.6)} ${FR()}` }
      else { areas = '"photo display"'; columns = `${FR()} ${FR()}`; rows = FR() }
      break
    case MODES.FULL:
      if (gallery) {
        if (wide) { areas = '"photo" "drawing" "display"'; columns = FR(); rows = `${AUTO} ${AUTO} ${FR()}` }
        else { areas = '"photo drawing" "display display"'; columns = `${FR(1.3)} ${FR()}`; rows = `${FR(1.6)} ${FR()}` }
      } else if (wide) { areas = '"photo photo" "drawing display"'; columns = `${FR()} ${FR()}`; rows = `${AUTO} ${FR()}` }
      else { areas = '"photo drawing" "photo display"'; columns = `${FR(1.3)} ${FR()}`; rows = `${FR()} ${FR()}` }
      break
  }
  return { mode, orientation, gallery, areas, columns, rows }
}
