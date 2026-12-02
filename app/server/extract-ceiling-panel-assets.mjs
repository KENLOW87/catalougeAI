import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { crop, keepLargestBlob, readImage, toBuffer, trimTransparent, whiteToTransparent } from './imageops.mjs'

const [page2Path, page3Path, page4Path] = process.argv.slice(2)
if (!page2Path || !page3Path || !page4Path) {
  throw new Error('Usage: node server/extract-ceiling-panel-assets.mjs page-2.png page-3.png page-4.png')
}

const outputDir = resolve('public/assets/source/ceiling-panel')
await mkdir(outputDir, { recursive: true })
const pages = { 2: readImage(page2Path), 3: readImage(page3Path), 4: readImage(page4Path) }

const whiteOut = (image, box) => {
  const out = { width: image.width, height: image.height, data: Buffer.from(image.data) }
  const x0 = Math.max(0, Math.round(box.x)), y0 = Math.max(0, Math.round(box.y))
  const x1 = Math.min(out.width, Math.round(box.x + box.w)), y1 = Math.min(out.height, Math.round(box.y + box.h))
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * out.width + x) * 4
    out.data[i] = out.data[i + 1] = out.data[i + 2] = 255
    out.data[i + 3] = 255
  }
  return out
}

const blendOut = (image, box) => {
  const out = { width: image.width, height: image.height, data: Buffer.from(image.data) }
  const x0 = Math.max(0, Math.round(box.x)), y0 = Math.max(0, Math.round(box.y))
  const x1 = Math.min(out.width, Math.round(box.x + box.w)), y1 = Math.min(out.height, Math.round(box.y + box.h))
  const left = Math.max(0, x0 - 2), right = Math.min(out.width - 1, x1 + 1)
  for (let y = y0; y < y1; y++) {
    const li = (y * out.width + left) * 4
    const ri = (y * out.width + right) * 4
    for (let x = x0; x < x1; x++) {
      const t = (x - x0) / Math.max(1, x1 - x0 - 1)
      const i = (y * out.width + x) * 4
      out.data[i] = Math.round(out.data[li] * (1 - t) + out.data[ri] * t)
      out.data[i + 1] = Math.round(out.data[li + 1] * (1 - t) + out.data[ri + 1] * t)
      out.data[i + 2] = Math.round(out.data[li + 2] * (1 - t) + out.data[ri + 2] * t)
      out.data[i + 3] = 255
    }
  }
  return out
}

const cut = (page, box, erasers = []) => {
  const mm = page.width / 210
  let image = crop(page, box.x * mm, box.y * mm, box.w * mm, box.h * mm)
  for (const erase of erasers) {
    const localBox = {
      x: erase.x * mm - box.x * mm, y: erase.y * mm - box.y * mm,
      w: erase.w * mm, h: erase.h * mm,
    }
    image = erase.mode === 'blend' ? blendOut(image, localBox) : whiteOut(image, localBox)
  }
  return toBuffer(image)
}

// These source boxes contain only the photographed item, not a usage scene or
// a technical reference. Turn the supplier's white paper into transparency and
// trim to the actual product silhouette; never force the result into a square.
const productCut = (page, box, { keepLargest = false, erasers = [] } = {}) => {
  let image = readImage(cut(page, box, erasers))
  // CLP source rectangles include the supplier's small "New" badge. Isolate
  // the actual board before making the white paper transparent so that the
  // badge cannot survive as a detached fragment in the product asset.
  if (keepLargest) image = keepLargestBlob(image, { white: 244, closeRadius: 5 })
  return toBuffer(trimTransparent(whiteToTransparent(image, 247), { pad: 3 }))
}

const assets = {
  // The page chrome must stop before the first CP product badge.  Taking a
  // previously saved/derived chrome band allowed the next source row (WCE01 /
  // WCE02) to leak into page 2 above the CP cards.
  'header.png': [2, { x: 0, y: 0, w: 210, h: 28 }],
  'cp01-photo.png': [2, { x: 7, y: 52, w: 91, h: 25 }, [], { product: true }],
  'cp01-drawing.png': [2, { x: 3, y: 78, w: 99, h: 17 }],
  'cp02-photo.png': [2, { x: 107, y: 52, w: 91, h: 25 }, [], { product: true }],
  'cp02-drawing.png': [2, { x: 103, y: 78, w: 99, h: 17 }],
  'cp03-photo.png': [2, { x: 7, y: 151, w: 91, h: 29 }, [], { product: true }],
  'cp03-drawing.png': [2, { x: 3, y: 180, w: 99, h: 16 }],
  'cp04-photo.png': [2, { x: 107, y: 151, w: 91, h: 29 }, [], { product: true }],
  'cp04-drawing.png': [2, { x: 103, y: 180, w: 99, h: 16 }],
  'wce01-photo.png': [3, { x: 23, y: 61, w: 77, h: 45 }, [], { product: true }],
  'wce01-drawing.png': [3, { x: 12, y: 128, w: 80, h: 49 }],
  'wce02-photo.png': [3, { x: 113, y: 61, w: 77, h: 45 }, [], { product: true }],
  'wce02-drawing.png': [3, { x: 106, y: 161, w: 93, h: 19 }, [{ x: 147, y: 160, w: 53, h: 10 }]],
  // The old CLP rectangles started inside the angled board and ended before
  // its far edge.  They also blended the printed New badge into the product,
  // leaving a visible smear.  These boxes cover the complete board only;
  // the lower H/End profile references remain in the drawing crop.
  'clp01-photo.png': [4, { x: 10, y: 59, w: 92, h: 46 }, [{ x: 80, y: 73, w: 16, h: 10, mode: 'blend' }], { product: true, keepLargest: true }],
  'clp01-drawing.png': [4, { x: 7, y: 106, w: 95, h: 24 }],
  'clp02-photo.png': [4, { x: 104, y: 59, w: 96, h: 46 }, [{ x: 182, y: 73, w: 16, h: 10, mode: 'blend' }], { product: true, keepLargest: true }],
  'clp02-drawing.png': [4, { x: 103, y: 106, w: 97, h: 24 }],
  'clp03-photo.png': [4, { x: 10, y: 165, w: 92, h: 46 }, [{ x: 80, y: 185, w: 16, h: 10, mode: 'blend' }], { product: true, keepLargest: true }],
  'clp03-drawing.png': [4, { x: 7, y: 212, w: 95, h: 24 }],
  'clp04-photo.png': [4, { x: 104, y: 165, w: 96, h: 46 }, [{ x: 182, y: 185, w: 16, h: 10, mode: 'blend' }], { product: true, keepLargest: true }],
  'clp04-drawing.png': [4, { x: 103, y: 212, w: 97, h: 24 }],
  'cp01-display.png': [2, { x: 0, y: 256, w: 210, h: 41 }],
  'wce01-display.png': [3, { x: 14, y: 188, w: 182, h: 91 }],
}

for (const [name, [pageNo, box, erasers = [], options = {}]] of Object.entries(assets)) {
  let image = options.product
    ? readImage(productCut(pages[pageNo], box, { keepLargest: options.keepLargest, erasers }))
    : readImage(cut(pages[pageNo], box, erasers))
  await writeFile(join(outputDir, name), toBuffer(image))
}
console.log(`Wrote ${Object.keys(assets).length} Ceiling Panel source assets to ${outputDir}`)
