import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { crop, readImage, toBuffer } from './imageops.mjs'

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

const assets = {
  // The page chrome must stop before the first CP product badge.  Taking a
  // previously saved/derived chrome band allowed the next source row (WCE01 /
  // WCE02) to leak into page 2 above the CP cards.
  'header.png': [2, { x: 0, y: 0, w: 210, h: 28 }],
  'cp01-photo.png': [2, { x: 7, y: 52, w: 91, h: 25 }],
  'cp01-drawing.png': [2, { x: 3, y: 78, w: 99, h: 17 }],
  'cp02-photo.png': [2, { x: 107, y: 52, w: 91, h: 25 }],
  'cp02-drawing.png': [2, { x: 103, y: 78, w: 99, h: 17 }],
  'cp03-photo.png': [2, { x: 7, y: 151, w: 91, h: 29 }],
  'cp03-drawing.png': [2, { x: 3, y: 180, w: 99, h: 16 }],
  'cp04-photo.png': [2, { x: 107, y: 151, w: 91, h: 29 }],
  'cp04-drawing.png': [2, { x: 103, y: 180, w: 99, h: 16 }],
  'wce01-photo.png': [3, { x: 23, y: 61, w: 77, h: 45 }],
  'wce01-drawing.png': [3, { x: 12, y: 128, w: 80, h: 49 }],
  'wce02-photo.png': [3, { x: 113, y: 61, w: 77, h: 45 }],
  'wce02-drawing.png': [3, { x: 106, y: 161, w: 93, h: 19 }, [{ x: 147, y: 160, w: 53, h: 10 }]],
  'clp01-photo.png': [4, { x: 14, y: 62, w: 84, h: 36 }, [{ x: 78, y: 70, w: 20, h: 10, mode: 'blend' }]],
  'clp01-drawing.png': [4, { x: 8, y: 101, w: 92, h: 18 }],
  'clp02-photo.png': [4, { x: 108, y: 62, w: 88, h: 36 }, [{ x: 172, y: 70, w: 22, h: 10, mode: 'blend' }]],
  'clp02-drawing.png': [4, { x: 106, y: 101, w: 94, h: 18 }],
  'clp03-photo.png': [4, { x: 14, y: 168, w: 84, h: 36 }, [{ x: 78, y: 176, w: 20, h: 10, mode: 'blend' }]],
  'clp03-drawing.png': [4, { x: 8, y: 207, w: 92, h: 18 }],
  'clp04-photo.png': [4, { x: 108, y: 168, w: 88, h: 36 }, [{ x: 172, y: 176, w: 22, h: 10, mode: 'blend' }]],
  'clp04-drawing.png': [4, { x: 106, y: 207, w: 94, h: 18 }],
  'cp01-display.png': [2, { x: 0, y: 256, w: 210, h: 41 }],
  'wce01-display.png': [3, { x: 14, y: 188, w: 182, h: 91 }],
}

for (const [name, [pageNo, box, erasers = []]] of Object.entries(assets)) {
  await writeFile(join(outputDir, name), cut(pages[pageNo], box, erasers))
}
console.log(`Wrote ${Object.keys(assets).length} Ceiling Panel source assets to ${outputDir}`)
