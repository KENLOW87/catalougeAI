// Reader dispatcher.
//
// Every layout is a spec and one engine reads them all. A page is tried against
// each known layout and the best match wins; only a page no layout recognises
// falls through to the AI reader.

import { findAnchors, readWithSpec } from './spec.mjs'
import { BUILTIN_SPECS } from './specs.mjs'
import {fixedLayoutMatches} from './fixed-layout-match.mjs'

/** Every text field a layout claims to read, across all of its product kinds. */
const textFields = spec => {
  const fields = spec?.kinds ? spec.kinds.flatMap(k => k.fields ?? []) : (spec?.fields ?? [])
  const byKey = new Map()
  for (const f of fields.filter(f => f.type === 'text')) if (!byKey.has(f.key)) byKey.set(f.key, f)
  return [...byKey.values()]
}

/**
 * A rule read is only trusted when it produced usable products. A layout that
 * matches but yields empty names is worse than no match, because it would quietly
 * import junk.
 *
 * A NAME ALONE IS NOT ENOUGH. The PVC Marble layout matched the catalogue's cover —
 * one big photograph — and read a product called "NN 7" off it: four characters, so
 * the name test passed, and a junk product went into the catalogue. Every other
 * field it claims to read came back empty (`size: ""`, `series: ""`, unnamed
 * finishes), which is what actually distinguishes a mismatch from a real page.
 *
 * So the layout must also DELIVER the fields it declares. One product reading
 * properly is enough — pages have their oddities — but if the best product on the
 * page fills fewer than half the text fields, the layout did not match this page.
 */
export function ruleReadIsUsable(result, spec) {
  if (!result?.products?.length) return false
  const named = result.products.filter(p => (p.name ?? '').trim().length >= 2)
  if (named.length < Math.ceil(result.products.length * 0.6)) return false

  const fields = textFields(spec)
  if (fields.length < 2) return true          // nothing else was promised
  // A field counts as "delivered" only once it clears its OWN minimum length — not
  // merely non-empty. A mismatched page can land a stray OCR fragment in a box by
  // sheer position; a field's own `minChars` (default 1, i.e. today's "non-empty"
  // behaviour) lets a spec say what its real content actually looks like.
  //
  // Length alone is not reliable either — a long enough fragment of the WRONG page's
  // own text ("Bena." from a Ceiling-style catalogue's caption) can clear a 4-char
  // floor by pure chance. `matches` lets a field also require its content to look
  // like what it is: PVC Marble's "series" box prints the literal word "PVC Marble"
  // on every real page, so nothing else should ever satisfy it.
  const clears = (f, v) => v.length >= (f.minChars ?? 1) && (!f.matches || f.matches.test(v))
  const filled = p => fields.filter(f => clears(f, String(p[f.key] ?? '').trim())).length / fields.length
  // A spec can also demand a stricter bar than "half the fields filled" — PVC
  // Marble's badge colour is close enough to another catalogue's that a mismatched
  // page can still land text in every box by sheer position, just not the right
  // text (a Ceiling Panel page read "(Ceiling)" into the "size" field — non-empty,
  // wrong). Defaults to 0.5 so every other spec keeps today's behaviour exactly.
  return Math.max(...result.products.map(filled)) >= (spec?.minFill ?? 0.5)
}

// A mixed page can be read once by the generic card reader and once by a
// page-specific augment (for example CW02-CW04). Prefer the augment's exact
// values instead of importing the same physical card twice. Codes are compared
// in a forgiving way because OCR may omit a leading zero (CW4 vs CW04).
const productKey = name => {
  const s = String(name ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  const code = s.match(/^([A-Z]{1,5})0*(\d+)$/)
  return code ? `${code[1]}${Number(code[2])}` : s
}

function mergeAugmentProducts(base, extras) {
  const merged = [...base]
  for (const extra of extras) {
    const key = productKey(extra.name)
    const at = key ? merged.findIndex(p => productKey(p.name) === key) : -1
    if (at >= 0) merged[at] = extra
    else merged.push(extra)
  }
  return merged.sort((a,b)=>{
    if(!a.__sourceAnchor||!b.__sourceAnchor)return 0
    const dy=a.__sourceAnchor.y-b.__sourceAnchor.y
    return Math.abs(dy)<.018?a.__sourceAnchor.x-b.__sourceAnchor.x:dy
  })
}

/**
 * Picks the layout that best fits this page and reads it.
 * @returns { spec, products, warnings } or { spec: null } when nothing matches
 */
export async function readWithRules(page, onProgress = () => {}, pageNo = null, {sourceImage=page, sourceProfile=null, sourceVariant=null}={}) {
  // Record what EVERY layout made of the page, including the ones that found
  // nothing. When a read fails, "no layout matched" on its own is useless — the
  // counts say whether the page was not recognised at all, or recognised and then
  // read badly, which are different problems with different fixes.
  const report = []

  // The Wainscoting source has three intentional non-product spreads: cover,
  // quality comparison, and installation. They are already preserved as whole
  // pages by ingest; do not spend a paid vision call asking whether their
  // lifestyle photos are products.
  // Carbon Crystal is the first source profile whose entire product range is
  // intentionally isolated from the generic readers. Existing Wainscoting and
  // Accessories specs predate sourceProfile metadata and must keep their
  // established mixed-spec dispatch until they are migrated explicitly.
  const sourceScopedProfiles = new Set([
    'accessories-march', 'carbon-crystal-wall', 'pvc-foam-board',
    'pvc-marble-sheet-grid', 'pvc-marble-sheet-3d', 'acoustic-panel',
    'acoustic-panel-2024', 'ceiling-panel', 'light-stone-wall', 'wainscoting',
  ])
  // Some legacy source specs predate sourceProfile metadata. Keep their exact
  // family prefixes as a local compatibility map, otherwise a recognised
  // Wainscoting/Accessories/Light Stone PDF falls back to trying every reader
  // (and running unnecessary OCR) on every page.
  const profileSpec = {
    'accessories-march': id => id === 'accessories-led' || id.startsWith('accessories-march-'),
    'light-stone-wall': id => id.startsWith('light-stone-wall-'),
    'wainscoting': id => id.startsWith('wainscoting-'),
  }[sourceProfile]
  const familySpecs = sourceScopedProfiles.has(sourceProfile)
    ? BUILTIN_SPECS.filter(s => s.sourceProfile === sourceProfile || profileSpec?.(s.id))
    : BUILTIN_SPECS
  // A family can have multiple measured supplier editions.  Once ingest has
  // identified an edition, only that edition's specs may compete; otherwise a
  // three-page Light Stone PDF can be read by the older five-page template.
  const availableSpecs = sourceVariant
    ? familySpecs.filter(s => s.sourceVariant === sourceVariant)
    : familySpecs.filter(s => !s.sourceVariant)

  // Several known families use page 1 as cover/materials, so page number alone
  // cannot choose which non-product fingerprint to trust. Try every matching
  // cover spec and keep the first one whose local evidence fits the rendered
  // page; otherwise a Light Stone cover could fall through to the generic photo
  // grid simply because an earlier catalogue also reserves page 1.
  const noProductSpecs = availableSpecs.filter(s => s.nonProductPages?.includes(pageNo))
  for (const noProduct of noProductSpecs) {
    if (await fixedLayoutMatches(sourceImage, noProduct, pageNo)) {
      return { spec: noProduct, products: [], anchors: [], warnings: [], report,
        noProducts: true, localEvidence: true }
    }
  }

  // Specific layouts first, then the shape-based fallback. A layout that keys off a
  // distinctive mark is always a better answer than one that keys off "looks like a
  // photo", so the fallback only gets a turn when nothing specific fits.
  const rounds = [
    availableSpecs.filter(s => !s.fallback && !s.augment),
    availableSpecs.filter(s => s.fallback && !s.augment),
  ]

  for (const round of rounds) {
    const candidates = []
    for (const spec of round) {
      try {
        if(spec.nonProductPages)continue
        if(spec.anchor?.type==='fixed' && !(spec.sourceProfile && spec.sourceProfile === sourceProfile) &&
          !await fixedLayoutMatches(sourceImage,spec,pageNo))continue
        const anchors = findAnchors(page, { ...spec.anchor, pageNo })
        report.push({ title: spec.title, found: anchors.length })
        if (anchors.length) candidates.push({ spec, count: anchors.length })
      } catch (e) {
        // One bad layout must not break the others, but say so rather than hiding it.
        report.push({ title: spec.title, found: 0, error: String(e.message ?? e) })
      }
    }
    // More anchors means a better fit — a layout matching one stray mark loses to
    // one that finds a whole page of products.
    candidates.sort((a, b) => (b.spec.sourcePriority ?? 0) - (a.spec.sourcePriority ?? 0) || b.count - a.count)

    for (const { spec, count } of candidates) {
      onProgress(`Recognised the "${spec.title}" layout (${count} products) — reading it locally…`)
      const entry = report.find(r => r.title === spec.title)
      try {
        const result = await readWithSpec(page, { ...spec, anchor: { ...spec.anchor, pageNo } })
        if (spec.expectedAnchorCount != null && count !== spec.expectedAnchorCount) {
          entry.read = `found ${count} source rows; expected ${spec.expectedAnchorCount}. The page is kept for review.`
          continue
        }
        if (ruleReadIsUsable(result, spec)) {
          const augmentProducts = []
          for (const extra of availableSpecs.filter(s => s.augment)) {
            if(extra.anchor?.type==='fixed' && !(extra.sourceProfile && extra.sourceProfile === sourceProfile) &&
              !await fixedLayoutMatches(sourceImage,extra,pageNo))continue
            const extraAnchors = findAnchors(page, { ...extra.anchor, pageNo })
            if (!extraAnchors.length) continue
            const extraResult = await readWithSpec(page, { ...extra, anchor: { ...extra.anchor, pageNo } })
            if (ruleReadIsUsable(extraResult, extra)) augmentProducts.push(...extraResult.products)
          }
          return {
            spec,
            ...result,
            // This is deliberate evidence that a page-specific reader found
            // real products. The ingest layer must not send the page to a paid
            // vision fallback merely because decorative photos inflated the
            // generic anchor count.
            localEvidence: augmentProducts.length > 0,
            products: mergeAugmentProducts(result.products, augmentProducts),
          }
        }
        entry.read = `${result.products.length} read, but the layout's own fields came back empty`
      } catch (e) {
        entry.read = `failed: ${String(e.message ?? e)}`
      }
    }
  }

  return { spec: null, report }
}

/** One line a human can act on, for when nothing matched. */
export function describeReport(report = []) {
  if (!report.length) return 'no layouts were tried'
  return report
    .map(r => `${r.title}: ${r.error ? `error — ${r.error}` : `${r.found} found${r.read ? `, ${r.read}` : ''}`}`)
    .join(' · ')
}

export { BUILTIN_SPECS }
