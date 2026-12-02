import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { readImage, toBuffer, trimTransparent } from './imageops.mjs'

// pdfimages writes an embedded RGB object followed by its soft mask. The
// rendered page also contains titles and badges, so keep the supplier's
// transparent product object instead of trying to crop those labels away.
const [nativeDirArg, outputDirArg] = process.argv.slice(2)
if (!nativeDirArg || !outputDirArg) {
  throw new Error('Usage: node server/extract-ceiling-panel-native-assets.mjs native-dir output-dir')
}

const nativeDir = resolve(nativeDirArg)
const outputDir = resolve(outputDirArg)
await mkdir(outputDir, { recursive: true })

const mergeMasked = async (imageName, maskName, outputName) => {
  const image = readImage(await readFile(join(nativeDir, imageName)))
  const mask = readImage(await readFile(join(nativeDir, maskName)))
  if (image.width !== mask.width || image.height !== mask.height) {
    throw new Error(`${imageName} and ${maskName} have different dimensions`)
  }
  const out = { width: image.width, height: image.height, data: Buffer.from(image.data) }
  for (let p = 0; p < out.data.length; p += 4) {
    out.data[p + 3] = mask.data[p]
  }
  await writeFile(join(outputDir, outputName), toBuffer(trimTransparent(out, { pad: 3 })))
}

// Page 4 object order: CLP02, CLP01, CLP03, CLP04. The remaining objects are
// the separate H/End profile references used by the dimension crop.
for (const [index, code] of [[1, 'clp02'], [3, 'clp01'], [5, 'clp03'], [7, 'clp04']]) {
  await mergeMasked(`img-${String(index).padStart(3, '0')}.png`,
    `img-${String(index + 1).padStart(3, '0')}.png`, `${code}-photo.png`)
}
console.log(`Wrote native Ceiling Panel product photos to ${outputDir}`)
