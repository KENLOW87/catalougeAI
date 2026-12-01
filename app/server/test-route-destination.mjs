import assert from 'node:assert/strict'
import { suggestDestination, suggestedCatalogue, layoutDestination } from '../src/lib/route.js'

// Where an uploaded PDF lands. Two independent decisions are tested here:
//
//   1. the NAME guess (suggestDestination) — all the evidence there is for a PDF
//      no reader recognised;
//   2. the LAYOUT decision (layoutDestination) — what a measured built-in reader
//      already knows, which must outrank the name guess.
//
// Both regressions below actually shipped. Ten Light Stone products and the
// cover imported into PU Stone from a correctly-read PDF.

let network = 0
globalThis.fetch = async () => { network++; throw new Error('Network forbidden in routing test') }

const where = (filename, names = [], header = '', open = 'pu-stone') =>
  suggestedCatalogue(suggestDestination(header, names, open, filename), open)

// --- 1. the regression ------------------------------------------------------
// "PU Stone" was identified by the single word "stone": words() dropped any
// two-character token without a digit, so "PU" vanished. Every filename
// containing "stone" then matched 100% of that family's words.
{
  const d = where('Light Stone Panel (October 2026).pdf', ['LS01 - White Crystal', 'ICP01 - Opal Ice'])
  assert.equal(d.id, 'light-stone-wall',
    'A Light Stone filename must not be claimed by PU Stone on the word "stone" alone')
  assert.ok(d.confident, 'Light Stone is named outright in the filename; that is not a guess')
}

// --- 2. no regression the other way ----------------------------------------
// The fix must not cost PU Stone its own detection: both its words are present.
{
  const d = where('PU Stone ( Jan 2026 ).pdf', ['PU01', 'PU02'])
  assert.equal(d.id, 'pu-stone', 'A real PU Stone file must still reach PU Stone')
  assert.ok(d.confident)
}

// --- 3. every family still finds itself by name ----------------------------
for (const [filename, expected] of [
  ['PVC Marble Sheet 3D (September 2025).pdf', 'pvc-marble-sheet-3d'],
  ['PVC Marble Sheet (Jan 2026).pdf',          'pvc-marble-sheet'],
  ['Acoustic Panel (August 2025).pdf',         'acoustic-panel'],
  ['Carbon Crystal Wall Panel (Jan 2026).pdf', 'carbon-crystal-wall'],
  ['Ceiling Panel (December 2025).pdf',        'ceiling-panel'],
  ['PVC Foam Board (April 2026).pdf',          'pvc-foam-board'],
  ['Wainscoting & Mirror (Jan 2026).pdf',      'wainscoting-mirror'],
  ['WPC Fluted Wall Panel (Jan 2026).pdf',     'wpc-fluted-wall'],
  ['MDF Wave Panel (September 2025).pdf',      'mdf-wave-panel'],
  ['Light Stone Wall Panel (Feb 2026).pdf',    'light-stone-wall'],
]) {
  const d = where(filename)
  assert.equal(d.id, expected, filename + ' must route to ' + expected + ', got ' + d.id)
  assert.ok(d.confident, filename + ' names its family outright')
}

// --- 4. honest uncertainty --------------------------------------------------
// A renamed file carries no evidence, and the two PVC Rattan Webbing editions
// share a title. Neither may be resolved by guessing; both fall back to the
// catalogue the admin had open, and say so.
for (const filename of ['WhatsApp-0032.pdf', 'scan_001.pdf', 'PVC Rattan Webbing.pdf']) {
  const d = where(filename, [], '', 'accessories')
  assert.equal(d.confident, false, filename + ' carries no decisive evidence and must not claim confidence')
  assert.equal(d.id, 'accessories', filename + ' must fall back to the open catalogue')
}

// --- 5. the layout outranks the name ---------------------------------------
// This is the fix that matters: the reader already knew. Even a filename that
// confidently names the WRONG family cannot move products a named layout read.
{
  const read = [
    { name: 'LS01 - White Crystal', readBy: 'rules', categoryFromSpec: 'light-stone-wall' },
    { name: 'LS02 - Celeste Gold',  readBy: 'rules', categoryFromSpec: 'light-stone-wall' },
    { name: 'ICP01 - Opal Ice',     readBy: 'rules', categoryFromSpec: 'light-stone-wall' },
    { name: 'Page 1', isPage: true, readBy: 'page' },
  ]
  assert.equal(where('PU Stone ( Jan 2026 ).pdf', []).id, 'pu-stone',
    'guard: the name guess alone would say PU Stone here')

  const d = layoutDestination(read)
  assert.equal(d.id, 'light-stone-wall', 'the layout that read the pages decides')
  assert.ok(d.confident)
  assert.match(d.why[0], /built-in Light Stone Wall Panel .*reader/,
    'the review screen must say the LAYOUT matched, never claim the filename did')
  assert.match(d.why[0], /3 products/, 'say how much was read on that evidence')
  assert.equal(d.disagreement, null)
}

// --- 6. nothing recognised -> no layout opinion ----------------------------
// layoutDestination must stay silent for AI/page/photo-grid reads, or it would
// override the name guess with nothing at all.
for (const read of [
  [],
  [{ name: 'ZX77', readBy: 'vision' }],
  [{ name: 'Page 1', isPage: true, readBy: 'page' }],
  [{ name: 'X', readBy: 'rules' }],   // generic photo-grid: no category of its own
]) {
  assert.equal(layoutDestination(read), null,
    'only a layout that states its own catalogue may outrank the filename')
}

// --- 7. two layouts in one PDF ---------------------------------------------
// Legitimate, but the single destination shown cannot be the whole truth, so it
// must be reported rather than silently resolved.
{
  const d = layoutDestination([
    { categoryFromSpec: 'light-stone-wall' },
    { categoryFromSpec: 'light-stone-wall' },
    { categoryFromSpec: 'ceiling-panel' },
  ])
  assert.equal(d.id, 'light-stone-wall', 'the layout that read the most products wins')
  assert.deepEqual(d.votes, { 'light-stone-wall': 2, 'ceiling-panel': 1 })
  assert.match(d.disagreement, /more than one known layout/)
  assert.match(d.disagreement, /keep their own layout's catalogue/)
}

assert.equal(network, 0, 'routing is word comparison; it must never call out')
console.log('Routing verified: "PU" is no longer erased from PU Stone, all 10 named families ' +
  'route to themselves, renamed/ambiguous files stay honestly unsure, and a built-in layout ' +
  'that read the pages outranks the filename (with multi-layout disagreement reported). No network calls.')
