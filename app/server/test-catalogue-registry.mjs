import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  hashDistance, matchFingerprint, SAME_PAGE_BITS, SAME_DOC_RATIO, HASH_BITS,
} from './catalogue-fingerprint.mjs'
import {
  loadRegistry, saveRegistry, upsertCatalogue, identifyFingerprint, compareAgainstExpectation,
} from './catalogue-registry.mjs'

// Identifying a catalogue is hashing and comparison. If this test ever needs a
// network, something has been wired in that does not belong.
let network = 0
globalThis.fetch = async () => { network++; throw new Error('Network forbidden in registry test') }

const hex = bits => BigInt('0b' + bits).toString(16).padStart(HASH_BITS / 4, '0')
const zero = hex('0'.repeat(HASH_BITS))
const flip = n => hex('1'.repeat(n) + '0'.repeat(HASH_BITS - n))

// --- distance ---------------------------------------------------------------
assert.equal(hashDistance(zero, zero), 0)
assert.equal(hashDistance(zero, flip(5)), 5)
assert.equal(hashDistance(zero, null), HASH_BITS, 'a missing hash is maximally far, never accidentally near')
assert.equal(hashDistance(zero, 'abc'), HASH_BITS, 'a malformed hash must not compare as similar')

// --- exact bytes outrank everything ----------------------------------------
{
  const probe = { sha256: 'aa', pageHashes: [zero] }
  const entry = { id: 'x', title: 'X', sha256: 'aa', pageHashes: [flip(40)] }
  const m = matchFingerprint(probe, entry)
  assert.equal(m.how, 'exact')
  assert.equal(m.score, 1)
  assert.match(m.why, /byte-for-byte/)
}

// --- a re-export: same pages, different bytes ------------------------------
{
  const probe = { sha256: 'aa', pageHashes: [zero, zero, zero] }
  const entry = { id: 'x', title: 'Light Stone Wall Panel', sha256: 'bb', pageHashes: [zero, flip(2), zero] }
  const m = matchFingerprint(probe, entry)
  assert.equal(m.how, 'pages', 'small per-page drift is the same document re-exported')
  assert.match(m.why, /3 of 3 pages/)
  assert.match(m.why, /Light Stone Wall Panel/, 'say WHICH document was recognised')
}

// --- a different document ---------------------------------------------------
{
  const far = flip(SAME_PAGE_BITS + 1)
  assert.equal(
    matchFingerprint({ sha256: 'aa', pageHashes: [far, far, far] },
                     { id: 'x', sha256: 'bb', pageHashes: [zero, zero, zero] }),
    null, 'pages that differ beyond the threshold are not the same document')
}

// --- a different page count is a different document ------------------------
// Catalogues grow an edition at a time. Matching across that boundary is
// exactly the confident wrongness this module exists to end.
assert.equal(
  matchFingerprint({ sha256: 'aa', pageHashes: [zero, zero] },
                   { id: 'x', sha256: 'bb', pageHashes: [zero, zero, zero] }),
  null, 'a 2-page file is not a 3-page catalogue, however alike the pages look')

// --- the majority threshold is real ----------------------------------------
{
  const far = flip(SAME_PAGE_BITS + 1)
  // 3 of 5 alike = 0.6, exactly at the bar, and must pass.
  const atBar = matchFingerprint(
    { sha256: 'a', pageHashes: [zero, zero, zero, far, far] },
    { id: 'x', sha256: 'b', pageHashes: [zero, zero, zero, zero, zero] })
  assert.ok(atBar, `${SAME_DOC_RATIO} of pages alike must count as the same document`)
  assert.equal(atBar.how, 'pages-partial', 'a partial match must not be reported as a whole one')
  // 2 of 5 = 0.4, below it.
  assert.equal(matchFingerprint(
    { sha256: 'a', pageHashes: [zero, zero, far, far, far] },
    { id: 'x', sha256: 'b', pageHashes: [zero, zero, zero, zero, zero] }), null)
}

// --- picking between entries ------------------------------------------------
{
  const registry = { catalogues: [
    { id: 'similar', title: 'Similar', sha256: 'zz', pageHashes: [zero, zero] },
    { id: 'identical', title: 'Identical', sha256: 'aa', pageHashes: [flip(30), flip(30)] },
  ] }
  const hit = identifyFingerprint({ sha256: 'aa', pageHashes: [zero, zero] }, registry)
  assert.equal(hit.entry.id, 'identical', 'byte-identical wins over merely similar-looking')
  assert.equal(hit.match.how, 'exact')
}
assert.equal(identifyFingerprint({ sha256: 'q', pageHashes: [zero] }, { catalogues: [] }), null,
  'an empty register identifies nothing; it must not throw or guess')

// --- the register reconciles, it does not append ---------------------------
// Same rule the catalogue imports follow: re-registering a document replaces
// its entry. Appending would leave two answers for one document.
{
  let r = { version: 1, catalogues: [] }
  r = upsertCatalogue(r, { id: 'light-stone-wall-october-2026', title: 'old', sha256: '1' })
  r = upsertCatalogue(r, { id: 'light-stone-wall-october-2026', title: 'new', sha256: '2' })
  r = upsertCatalogue(r, { id: 'ceiling-panel-december-2025', title: 'other', sha256: '3' })
  assert.equal(r.catalogues.length, 2)
  assert.equal(r.catalogues.find(c => c.id === 'light-stone-wall-october-2026').title, 'new')
  assert.deepEqual(r.catalogues.map(c => c.id).slice().sort(), r.catalogues.map(c => c.id),
    'entries stay sorted so the file diffs cleanly')
  assert.throws(() => upsertCatalogue(r, { title: 'no id' }), /needs an id/)
}

// --- a missing register is a normal first run ------------------------------
{
  const dir = mkdtempSync(join(tmpdir(), 'catalogue-registry-'))
  try {
    const empty = await loadRegistry(join(dir, 'nothing-here.json'))
    assert.deepEqual(empty.catalogues, [], 'no register yet must never stop an import')

    const path = join(dir, 'registry.json')
    await saveRegistry(upsertCatalogue(empty, { id: 'a', title: 'A', sha256: 'x' }), path)
    assert.equal((await loadRegistry(path)).catalogues[0].id, 'a', 'what is written comes back')

    writeFileSync(path, '{ this is not json')
    assert.deepEqual((await loadRegistry(path)).catalogues, [],
      'a corrupt register degrades to no register, never to a crashed import')
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

// --- recording what a correct read produced --------------------------------
// This is the whole point of `expect`: a reader regression on a KNOWN document
// is reported at import, not discovered later in a published PDF.
{
  const entry = { id: 'ls', title: 'Light Stone Wall Panel',
    expect: { products: 10, keptPages: 1, names: ['LS01', 'LS02', 'LS07', 'ICP01'] } }

  assert.deepEqual(
    compareAgainstExpectation(entry, { products: 10, keptPages: 1, names: ['LS01', 'LS02', 'LS07', 'ICP01'] }),
    [], 'an unchanged read says nothing; silence here has to mean something')

  const drift = compareAgainstExpectation(entry,
    { products: 8, keptPages: 1, names: ['LS01', 'LS02', 'LS99'] })
  assert.equal(drift.length, 3, 'the count changed, two codes vanished and one appeared: say all three')
  assert.match(drift[0], /read 8 product\(s\); 10 were recorded/)
  // Naming the codes matters more than counting them: "3 differ" reads as fine
  // and hides which product went missing.
  assert.match(drift[1], /no longer reads: LS07, ICP01/)
  assert.match(drift[2], /now also reads: LS99/)

  const added = compareAgainstExpectation(entry,
    { products: 10, keptPages: 1, names: ['LS01', 'LS02', 'LS07', 'ICP01', 'LS08'] })
  assert.match(added.join(' '), /now also reads: LS08/)

  assert.deepEqual(compareAgainstExpectation({ id: 'x' }, { products: 1 }), [],
    'an entry with nothing recorded cannot disagree with anything')
}

assert.equal(network, 0, 'identifying a catalogue must never call out')
console.log('Catalogue register verified: exact bytes outrank lookalikes, re-exports of one document ' +
  'still match, a different page count never does, the register reconciles instead of appending, ' +
  'a missing or corrupt file degrades to no register, and a changed read of a known document is ' +
  'reported by product code. No network calls.')
