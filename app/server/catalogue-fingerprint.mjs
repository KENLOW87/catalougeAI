// WHAT A CATALOGUE PDF *IS*, independently of what it is called.
//
// Until now an upload was identified by its filename. That is the one piece of
// evidence a supplier PDF does not reliably carry: the same document arrives as
// "Light Stone Panel (October 2026).pdf", as "WhatsApp-0032.pdf", and as
// whatever Downloads renamed it on the third save. Worse, a filename can
// actively lie about the family — "Light Stone Panel (October 2026).pdf" was
// read correctly by the Light Stone reader and then filed under PU Stone,
// because the word "stone" matched that family's name.
//
// A fingerprint is taken from the pages themselves, so renaming cannot touch it:
//
//   sha256      the exact bytes. Re-uploading the same file is then a certainty,
//               not an inference.
//   pageHashes  one perceptual hash per page. These survive re-export, re-
//               compression and a change of PDF producer, because they describe
//               what a page LOOKS like rather than how it was encoded.
//   pages/pageSize  a cheap pre-filter.
//
// Perceptual hashing here is the ordinary difference hash: render small, go
// grayscale, then record for each pixel whether its right-hand neighbour is
// brighter. It is deliberately crude, and that is the point — two exports of
// one catalogue always agree, while two different catalogues never do.
//
// No AI, no network, no paid call. Rendering is poppler, already a dependency
// of every ingest.

import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { popplerTool } from './poppler.mjs'

const run = promisify(execFile)

// 9x8 gives 8 comparisons per row: 64 bits, one per pixel pair.
const HASH_W = 9, HASH_H = 8
export const HASH_BITS = (HASH_W - 1) * HASH_H

/** A difference hash of one rendered page, as a 16-character hex string. */
export async function pageHash(png) {
  const { data } = await sharp(png)
    .greyscale()
    .resize(HASH_W, HASH_H, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  let bits = ''
  for (let y = 0; y < HASH_H; y++) {
    for (let x = 0; x < HASH_W - 1; x++) {
      bits += data[y * HASH_W + x] < data[y * HASH_W + x + 1] ? '1' : '0'
    }
  }
  return BigInt('0b' + bits).toString(16).padStart(HASH_BITS / 4, '0')
}

/** How many of the 64 bits two page hashes disagree on. Lower is more alike. */
export function hashDistance(a, b) {
  if (!a || !b || a.length !== b.length) return HASH_BITS
  let d = 0
  let x = BigInt('0x' + a) ^ BigInt('0x' + b)
  while (x) { d += Number(x & 1n); x >>= 1n }
  return d
}

/**
 * Read a PDF's identity.
 *
 * Rendering is at 20 DPI: a page is then about 170px wide, far more than a 9x8
 * hash needs, and it keeps a 21-page catalogue under a second.
 */
export async function fingerprintPdf(pdfPath) {
  const bytes = await readFile(pdfPath)
  const sha256 = createHash('sha256').update(bytes).digest('hex')

  let pages = 0
  let pageSize = ''
  try {
    const { stdout } = await run(popplerTool('pdfinfo'), [pdfPath])
    pages = Number(stdout.match(/^Pages:\s*(\d+)/m)?.[1] ?? 0)
    pageSize = (stdout.match(/^Page size:\s*([\d.]+ x [\d.]+)/m)?.[1] ?? '').trim()
  } catch {
    // pdfinfo is a convenience here, not a dependency — the page hashes below
    // already carry the page count. A long-running Windows server is known to
    // lose its poppler spawns, and a fingerprint must never become the thing
    // that breaks an import.
  }

  const dir = await mkdtemp(join(tmpdir(), 'catalogue-fp-'))
  const pageHashes = []
  try {
    await run(popplerTool('pdftoppm'), ['-r', '20', '-png', pdfPath, join(dir, 'p')])
    const files = (await readdir(dir))
      .filter(n => n.endsWith('.png'))
      .sort((a, b) => Number(a.match(/(\d+)\.png$/)?.[1] ?? 0) - Number(b.match(/(\d+)\.png$/)?.[1] ?? 0))
    for (const f of files) pageHashes.push(await pageHash(await readFile(join(dir, f))))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }

  return { sha256, pages: pages || pageHashes.length, pageSize, pageHashes }
}

// A page counts as "the same page" below this many differing bits out of 64,
// and a document is the same document when most of its pages are. Both numbers
// are measured against the client's own thirteen catalogues by
// test-catalogue-fingerprint.mjs, which fails if the gap between "same page"
// and "different page" ever closes. Do not nudge them by feel.
export const SAME_PAGE_BITS = 10
export const SAME_DOC_RATIO = 0.6

/**
 * Does this fingerprint describe the document a registry entry was taken from?
 *
 * Returns null, or { how, score, why }. Never a bare boolean: "the bytes are
 * identical" and "seven of nine pages look alike" are different claims, and a
 * review screen that reported them the same way would be lying by omission.
 */
export function matchFingerprint(probe, entry) {
  if (!probe || !entry) return null
  if (probe.sha256 && probe.sha256 === entry.sha256) {
    return { how: 'exact', score: 1, why: 'this is byte-for-byte the file already registered' }
  }

  const a = probe.pageHashes ?? []
  const b = entry.pageHashes ?? []
  // A different page count is a different document. Catalogues grow an edition
  // at a time, and guessing across that boundary is exactly the kind of
  // confident wrongness this module exists to end.
  if (!a.length || !b.length || a.length !== b.length) return null

  let same = 0
  for (let i = 0; i < a.length; i++) if (hashDistance(a[i], b[i]) <= SAME_PAGE_BITS) same++
  const score = same / a.length
  if (score < SAME_DOC_RATIO) return null

  return {
    how: score === 1 ? 'pages' : 'pages-partial',
    score,
    why: `${same} of ${a.length} pages are visually identical to the registered ${entry.title ?? entry.id}`,
  }
}
