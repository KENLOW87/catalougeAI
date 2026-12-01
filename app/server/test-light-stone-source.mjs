import assert from 'node:assert/strict'
import { BUILTIN_SPECS } from './readers/specs.mjs'
import { sourceProfileForFilename } from './ingest.mjs'

const light = BUILTIN_SPECS.filter(spec => spec.sourceProfile === 'light-stone-wall' && !spec.sourceVariant)
assert.equal(light.length, 5, 'Light Stone must cover the cover plus four source product pages')
assert.equal(sourceProfileForFilename('Light Stone Panel (October 2026).pdf'), 'light-stone-wall')

const cover = light.find(spec => spec.id === 'light-stone-wall-cover')
assert.deepEqual(cover.nonProductPages, [1])

const pages = light.filter(spec => spec.id !== cover.id)
assert.deepEqual(pages.map(spec => spec.expectedAnchorCount), [4, 4, 1, 1])
assert.deepEqual(pages.flatMap(spec => spec.kinds[0].fields.find(f => f.key === 'name').codeByAnchor), [
  'LS01', 'LS02', 'LS03', 'LS04', 'LS05', 'LS06', 'LS04N', 'LS05N', 'LS07', 'ICP01',
])
assert.ok(pages.every(spec => spec.kinds[0].fields.find(f => f.key === 'photo').source))
assert.ok(pages.find(spec => spec.id.endsWith('-page-4')).kinds[0].supportStripByAnchor[0])
assert.equal(pages.find(spec => spec.id.endsWith('-page-5')).kinds[0].examplesByAnchor[0].length, 4)

console.log('Light Stone source reader: 5 source pages, 10 products, paired panel views and installation strips preserved.')

const feb = BUILTIN_SPECS.filter(spec => spec.sourceVariant === 'feb-2026')
assert.equal(feb.length, 3, 'Light Stone Feb 2026 must cover cover plus two source pages')
assert.deepEqual(feb.filter(spec => !spec.nonProductPages).map(spec => spec.expectedAnchorCount), [3, 1])
assert.deepEqual(feb.filter(spec => !spec.nonProductPages).flatMap(spec =>
  spec.kinds[0].fields.find(f => f.key === 'name').codeByAnchor), ['LS01', 'LS02', 'LS03', 'ICP01'])
assert.equal(feb.find(spec => spec.id.endsWith('page-2')).kinds[0].fields.find(f => f.key === 'photo').boxByAnchor[0].y, 54)
assert.equal(feb.find(spec => spec.id.endsWith('page-3')).kinds[0].fields.find(f => f.key === 'third').valueByAnchor[0], 'Thickness : 2mm')
console.log('Light Stone Feb 2026 source reader: 3 pages, 4 products, product-only measured photo boxes.')
