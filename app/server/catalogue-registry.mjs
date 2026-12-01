// THE REGISTER OF CATALOGUES THIS INSTALLATION KNOWS.
//
// One entry per supplier document the client has shown us, keyed on what the
// document IS (see catalogue-fingerprint.mjs) rather than what it is called.
// An entry says three things no amount of filename guessing can establish:
//
//   sourceProfile  which measured reader understands these pages
//   category       which catalogue its products belong to
//   expect         what a correct read of it produced the day it was registered
//
// The third is what makes this a register and not a cache. When a future
// upload of a known document reads 7 products where 31 were recorded, that is
// a regression in the reader, and it can be SAID rather than discovered weeks
// later in a published PDF.
//
// The register is data, not code. Nothing here is specific to this client: a
// different company registers its own documents and gets its own identities,
// with no new readers compiled in. That is the part of this system that is
// meant to generalise — the measured crop boxes in specs.mjs are not.
//
// Deliberately NOT in this file: anything that needs the network, a model, or
// a key. Identifying a PDF is hashing and comparison.

import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fingerprintPdf, matchFingerprint } from './catalogue-fingerprint.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const REGISTRY_PATH = join(here, '..', 'data', 'catalogue-registry.json')

const EMPTY = { version: 1, updated: null, catalogues: [] }

export async function loadRegistry(path = REGISTRY_PATH) {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8'))
    return { ...EMPTY, ...parsed, catalogues: Array.isArray(parsed.catalogues) ? parsed.catalogues : [] }
  } catch {
    // No register yet is a normal first run, not a failure. Every caller falls
    // back to the existing filename/layout detection when nothing matches, so
    // an absent file must never stop an import.
    return { ...EMPTY }
  }
}

export async function saveRegistry(registry, path = REGISTRY_PATH) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify({ ...registry, catalogues: registry.catalogues }, null, 2) + '\n')
  return path
}

/**
 * Which registered catalogue is this file?
 *
 * @returns null, or { entry, match } where match.how is 'exact' (same bytes) or
 *          'pages'/'pages-partial' (same document, re-exported). The caller is
 *          expected to repeat match.why to the user rather than assert a bare
 *          "recognised": the two are different strengths of claim.
 */
export function identifyFingerprint(probe, registry) {
  const scored = []
  for (const entry of registry?.catalogues ?? []) {
    const match = matchFingerprint(probe, entry)
    if (match) scored.push({ entry, match })
  }
  if (!scored.length) return null
  // An exact byte match outranks any number of similar-looking pages.
  scored.sort((a, b) =>
    (b.match.how === 'exact') - (a.match.how === 'exact') || b.match.score - a.match.score)
  return scored[0]
}

/**
 * Fingerprint a PDF on disk and look it up.
 *
 * The register is consulted before the fingerprint is taken, not after. Import
 * is already the slow part of this system — a 31MB catalogue costs several
 * seconds just to render for hashing — and an installation with nothing
 * registered would otherwise pay that on every single upload to learn nothing.
 * Empty register, no work.
 */
export async function identifyPdf(pdfPath, registry) {
  const loaded = registry ?? await loadRegistry()
  if (!loaded?.catalogues?.length) return null
  return identifyFingerprint(await fingerprintPdf(pdfPath), loaded)
}

/**
 * Add or update one catalogue. Re-registering the same document replaces its
 * entry instead of appending a second one — the same reconcile-don't-append
 * rule the catalogue imports themselves follow.
 */
export function upsertCatalogue(registry, entry) {
  if (!entry?.id) throw new Error('A registered catalogue needs an id.')
  const catalogues = (registry.catalogues ?? []).filter(c => c.id !== entry.id)
  catalogues.push(entry)
  catalogues.sort((a, b) => String(a.id).localeCompare(String(b.id)))
  return { ...registry, version: registry.version ?? 1, catalogues }
}

/**
 * Compare a fresh read of a registered document against what was recorded.
 *
 * Returns a list of plain-language differences, empty when the read still
 * matches. This is the whole value of recording `expect`: silence here is a
 * real statement, and a line here is a reader regression caught at import.
 */
export function compareAgainstExpectation(entry, read) {
  const out = []
  const want = entry?.expect
  if (!want || !read) return out

  if (Number.isInteger(want.products) && read.products !== want.products) {
    out.push(`${entry.title} read ${read.products} product(s); ${want.products} were recorded when it was registered.`)
  }
  if (Number.isInteger(want.keptPages) && read.keptPages !== want.keptPages) {
    out.push(`${entry.title} kept ${read.keptPages} whole page(s); ${want.keptPages} were recorded.`)
  }
  if (Array.isArray(want.names) && Array.isArray(read.names)) {
    const missing = want.names.filter(n => !read.names.includes(n))
    const added = read.names.filter(n => !want.names.includes(n))
    // Name every code that moved. A count alone ("3 differ") is the kind of
    // summary that reads as fine and hides which product went missing.
    if (missing.length) out.push(`${entry.title} no longer reads: ${missing.join(', ')}.`)
    if (added.length) out.push(`${entry.title} now also reads: ${added.join(', ')}.`)
  }
  return out
}
