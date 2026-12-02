import React, { useEffect, useMemo, useState } from 'react'
import Catalogue from './components/Catalogue.jsx'
import CatalogueViewer from './components/CatalogueViewer.jsx'
import ProductDialog from './components/ProductDialog.jsx'
import IngestDialog from './components/IngestDialog.jsx'
import BotPanel from './components/BotPanel.jsx'
import { addDisplayImage, removeDisplayImage, moveDisplayImage } from './lib/display-image.js'
import { addImagePage } from './lib/image-page.js'
import { applyImageRemoval } from './lib/image-removal.js'
import Dashboard from './components/Dashboard.jsx'
import {
  CATEGORIES, CATEGORY_IDS, DEFAULT_CATEGORY,
  PARENTS, DEFAULT_PARENT, getParent, parentLabel, parentOfCategory,
} from './lib/categories/index.js'
import { apiUrl } from './lib/api.js'
import { repairSourcePlacement } from './lib/repair-source-placement.js'
import { upsertSeriesProduct } from './lib/product-order.js'
import { repairLegacyAccessoriesProducts, repairKnownSourceChrome } from './lib/repair-known-source.js'
import { resolveCategory } from './lib/resolveCategory.js'
import { loadAll, saveCatalogue, saveChrome, saveAccepted, removeCatalogue, markCategoryDeleted, restoreCategory, saveCustomCategory, removeCustomCategory, clearAll, importAll } from './lib/store.js'

const parentById = id => PARENTS.find(p => p.id === id)
const LEGACY_ACCESSORIES = new Set(['accessories-led', 'pvc-marble'])
const currentCategoryId = id => LEGACY_ACCESSORIES.has(id) ? 'accessories' : id

/**
 * What the assistant says once an import has been applied.
 *
 * It names the catalogues it landed in, because routing means an upload does not
 * always go where you were standing — and if it went somewhere unexpected, the
 * sentence saying so is the cheapest possible way to notice.
 */
const summariseImport = byCat => {
  const parts = []
  let products = 0, pages = 0
  for (const [id, list] of Object.entries(byCat ?? {})) {
    const title = CATEGORIES[id]?.title ?? parentById(id)?.title ?? id
    const p = list.filter(x => !x.isPage).length
    const g = list.filter(x => x.isPage).length
    products += p; pages += g
    parts.push(`${title}: ${p} product${p === 1 ? '' : 's'}${g ? ` and ${g} kept page${g === 1 ? '' : 's'}` : ''}`)
  }
  if (!parts.length) return { id: `done-${Date.now()}`, text: 'Import applied — nothing changed.' }
  return {
    id: `done-${Date.now()}`,
    qc: true,
    text: `Imported. ${parts.join('; ')}.` +
      (products + pages ? ' I have checked the result — see below.' : ''),
  }
}

/** Every catalogue that holds products, in the order the families are published. */
const catalogueList = (byCategory, chromeByCategory, deleted = {}, custom = {}) => {
  const out = []
  const take = id => {
    if (deleted[id]) return
    const items = byCategory[id] ?? CATEGORIES[id]?.seed ?? []
    if (items.length) out.push({ category: id, products: items, chrome: chromeByCategory[id] ?? null })
  }
  for (const p of [...PARENTS, ...Object.values(custom)]) {
    if (p.children.length) p.children.forEach(take)
    else take(p.id)
  }
  return out
}

export default function App() {
  // Print mode: the PDF exporter loads this same app with ?print=1 so the export is
  // rendered by the very same components the editor uses.
  const params = new URLSearchParams(location.search)
  const print = params.get('print') === '1'

  const [categoryId, setCategoryId] = useState(() => {
    if (print && window.__CATALOGUE_CATEGORY__) return window.__CATALOGUE_CATEGORY__
    const fromUrl = params.get('category')
    if (fromUrl && (CATEGORIES[fromUrl] || parentById(fromUrl))) return currentCategoryId(fromUrl)
    try { return currentCategoryId(localStorage.getItem('geometra.activeCategory') ?? DEFAULT_CATEGORY) } catch { return DEFAULT_CATEGORY }
  })

  // Products are kept per category so switching does not disturb the other one.
  // Reading them back is asynchronous, so nothing may be SAVED until it has been
  // LOADED — see `hydrated` below.
  const [byCategory, setByCategory] = useState(() => {
    if (print && window.__CATALOGUE_DATA__) {
      return { [window.__CATALOGUE_CATEGORY__ ?? DEFAULT_CATEGORY]: window.__CATALOGUE_DATA__ }
    }
    const out = {}
    for (const id of CATEGORY_IDS) out[id] = CATEGORIES[id].seed
    for (const family of PARENTS.filter(p => p.children.length === 0)) out[family.id] ??= []
    return out
  })

  const [editing, setEditing] = useState(null)
  const [pendingProductPlacement, setPendingProductPlacement] = useState(null)
  const [highlight, setHighlight] = useState([])
  const [zoom, setZoom] = useState(0.62)
  const [busy, setBusy] = useState('')
  // A publish is in flight. The status line alone was not enough: nothing stopped
  // a second click while the first request was still running, so the same snapshot
  // could be posted two or three times over.
  const [publishing, setPublishing] = useState(false)
  // What the SERVER says is live, keyed by category id. The dashboard reads this to
  // mark each catalogue published or not; without it the only way to know was to
  // open the public site and look.
  const [publishedByCategory, setPublishedByCategory] = useState({})
  const [ingesting, setIngesting] = useState(false)
  // What the assistant says once an import it pointed the admin toward has
  // finished. Starting a job and then going silent about it is what made the bot
  // feel like a button; the outcome is reported back into the conversation.
  // Whether the admin aimed this import at a particular catalogue, or just started
  // one. It decides whether an unidentified PDF defaults to that catalogue or to a
  // new one — guessing wrong is how PU Stone ended up inside Acoustic Panel.
  const [targetChosen, setTargetChosen] = useState(false)
  const [importCategoryId, setImportCategoryId] = useState(null)
  const [botNote, setBotNote] = useState(null)
  const [showDashboard, setShowDashboard] = useState(() => {
    if (print) return false
    try { return sessionStorage.getItem('geometra.view') !== 'catalogue' } catch { return true }
  })
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (print) return false
    try { return sessionStorage.getItem('geometra.view') === 'catalogue' } catch { return false }
  })

  // The catalogue canvas owns its zoom. Intercept the browser's usual Ctrl +/-
  // shortcut while the editor is open, and keep Ctrl+mouse-wheel available for
  // the same adjustment without changing the browser window's zoom.
  useEffect(() => {
    if (print) return
    const onKeyDown = e => {
      if (!e.ctrlKey && !e.metaKey) return
      const plus = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd'
      const minus = e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract'
      const reset = e.key === '0'
      if (!plus && !minus && !reset) return
      e.preventDefault()
      setZoom(current => reset ? 0.62 : Math.min(1.2, Math.max(0.3, current + (plus ? 0.05 : -0.05))))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [print])

  const zoomWithWheel = e => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    setZoom(current => Math.min(1.2, Math.max(0.3, current + (e.deltaY < 0 ? 0.05 : -0.05))))
  }

  // Which product family is selected. Derived from the open catalogue so the two
  // never disagree; only an empty family is held on its own.
  // Page headers lifted from imported PDFs, one per catalogue.
  const [chromeByCategory, setChromeByCategory] = useState({})

  // Quality-check findings the admin has answered, per catalogue. An answered
  // check must stay answered — through a reload, an edit and the next import.
  const [acceptedByCategory, setAcceptedByCategory] = useState({})
  const [deletedCategories, setDeletedCategories] = useState({})
  // Catalogues the admin created during an import, for PDFs that belong to no
  // family the system ships with.
  const [customCategories, setCustomCategories] = useState({})

  // Nothing is written to storage until what is already stored has been read back.
  // Without this the first render would save an EMPTY catalogue over a full one —
  // which is precisely how an imported catalogue was lost once already.
  const [hydrated, setHydrated] = useState(print)

  useEffect(() => {
    if (print || !hydrated) return
    try {
      sessionStorage.setItem('geometra.view', showDashboard || deletedCategories[categoryId] ? 'dashboard' : 'catalogue')
    } catch {}
  }, [print, hydrated, showDashboard, deletedCategories, categoryId])

  useEffect(() => {
    if (print) { setHydrated(true); return }
    let alive = true
    loadAll().then(async ({ byCategory: saved, chromeByCategory: chromes, acceptedByCategory: accepted, deletedCategories: deleted, customCategories: custom, moved }) => {
      if (!alive) return
      // One-time, lossless migration from the rejected Accessories child tabs.
      // Keep every record, preserve its order and stable id, and rewrite ownership
      // so the source-aware Accessories paginator can render the whole PDF together.
      const legacy = ['accessories-led', 'pvc-marble'].flatMap(id => saved[id] ?? [])
      if (legacy.length) {
        const combined = [...(saved.accessories ?? []), ...legacy]
        const seen = new Set()
        saved.accessories = combined.filter((item, index) => {
          const key = item.id ? `id:${item.id}` : `record:${item.sourcePage ?? ''}:${item.name ?? ''}:${index}`
          if (seen.has(key)) return false
          seen.add(key)
          return true
        }).map(item => ({ ...item, categoryId: 'accessories' }))
        await saveCatalogue('accessories', saved.accessories)
        await Promise.all(['accessories-led', 'pvc-marble'].map(id => saveCatalogue(id, [])))
        saved['accessories-led'] = []
        saved['pvc-marble'] = []
        if (!chromes.accessories) chromes.accessories = chromes['accessories-led'] ?? chromes['pvc-marble'] ?? null
      }
      for (const [id,list] of Object.entries(saved)) {
        const repaired=repairLegacyAccessoriesProducts(id, repairSourcePlacement(list))
        if (repaired !== list) { await saveCatalogue(id,repaired); saved[id]=repaired }
      }
      // Known source layouts keep their trusted page chrome too.  Repair the
      // saved Ceiling header before rendering so a legacy tall band cannot leak
      // WCE labels into the CP page, and make the same rule durable for reloads.
      for (const id of new Set([...Object.keys(saved), ...Object.keys(chromes)])) {
        const repairedChrome = repairKnownSourceChrome(id, chromes[id])
        if (repairedChrome !== chromes[id]) {
          chromes[id] = repairedChrome
          await saveChrome(id, repairedChrome)
        }
      }
      if (!alive) return
      setByCategory(prev => ({ ...prev, ...saved }))
      setChromeByCategory(chromes)
      setAcceptedByCategory(accepted ?? {})
      setDeletedCategories(deleted ?? {})
      const builtInParentIds = new Set(PARENTS.map(p => p.id))
      const cleanCustom = Object.fromEntries(Object.entries(custom ?? {}).filter(([id]) => !builtInParentIds.has(id)))
      const duplicateCustomIds = Object.keys(custom ?? {}).filter(id => builtInParentIds.has(id))
      if (duplicateCustomIds.length) await Promise.all(duplicateCustomIds.map(removeCustomCategory))
      setCustomCategories(cleanCustom)
      setHydrated(true)
      if (LEGACY_ACCESSORIES.has(categoryId)) setCategoryId('accessories')
      if (moved.length) console.log(`[store] moved ${moved.length} record(s) out of localStorage into IndexedDB`)
    }).catch(e => {
      // Better to refuse to save than to save over good data with nothing.
      if (alive) setBusy(`Could not open local storage: ${e.message}. Nothing will be saved — do not import.`)
    })
    return () => { alive = false }
  }, [print])

  const [heldParentId, setHeldParentId] = useState(null)

  // A created catalogue is a family like any other — it simply was not written into
  // parents.js. Appending it here is what makes it appear on the dashboard, in the
  // category dropdown, in the assistant's list and in the combined export, without
  // any of those needing to know it was created rather than shipped.
  const allParents = useMemo(
    () => [...PARENTS, ...Object.values(customCategories)], [customCategories])

  const visibleParents = allParents.filter(p => !deletedCategories[p.id] &&
    (p.children.length === 0 || p.children.some(id => !deletedCategories[id])))

  // The catalogue that was open is remembered across reloads, and it can since have
  // been deleted — so the app would reopen a catalogue that no longer appears on the
  // dashboard. Land on the dashboard instead of inside something that is gone.
  useEffect(() => {
    if (print || !hydrated) return
    if (deletedCategories[categoryId]) {
      setShowDashboard(true)
      setSidebarOpen(false)
    }
  }, [hydrated, deletedCategories, categoryId, print])

  // The paged reader reveals highlighted products by opening their page.
  const parent = heldParentId
    ? getParent(heldParentId)
    : (parentOfCategory(categoryId) ?? parentById(categoryId) ?? customCategories[categoryId] ?? getParent(DEFAULT_PARENT))
  const parentId = parent.id
  const siblings = parent.children.filter(id => !deletedCategories[id])

  const pickParent = id => {
    const p = getParent(id)
    setHeldParentId(null)
    // A family with sub-catalogues opens the first; one without opens itself.
    setCategoryId(p.children.find(id => !deletedCategories[id]) ?? p.id)
    setShowDashboard(false)
  }

  const category = resolveCategory(categoryId, chromeByCategory[categoryId], customCategories)
  const products = byCategory[categoryId] ?? category.seed ?? []
  const setProducts = updater => setByCategory(prev => ({
    ...prev,
    [categoryId]: typeof updater === 'function' ? updater(prev[categoryId] ?? category.seed) : updater,
  }))

  useEffect(() => {
    if (print || !hydrated) return
    try { localStorage.setItem('geometra.activeCategory', categoryId) } catch {}
    // A failed save is reported. It used to be swallowed, and a full localStorage
    // silently threw away 23 imported products.
    saveCatalogue(categoryId, products).catch(e => {
      setBusy(`NOT SAVED — ${category.title}: ${e.message}`)
    })
  }, [products, categoryId, print, hydrated])

  const pages = useMemo(() => category.paginate(products), [category, products])
  const pageCount = products.length ? pages.length : 0

  // Every catalogue the assistant may be asked about by name, so "open accessories"
  // resolves to something real instead of being guessed at.
  const catalogueOptions = useMemo(() => visibleParents.flatMap(p =>
    (p.children.length ? p.children : [p.id])
      .filter(id => !deletedCategories[id])
      .map(id => ({ id, title: CATEGORIES[id]?.title ?? parentLabel(p) }))),
    [visibleParents, deletedCategories])
  const ordered = useMemo(() => category.order(products), [category, products])
  const filledCount = useMemo(
    () => catalogueList(byCategory, chromeByCategory, deletedCategories, customCategories).length, [byCategory, chromeByCategory, deletedCategories, customCategories])

  const save = p => {
    setProducts(prev => {
      if(category.isDefault)return upsertSeriesProduct(prev,p,pendingProductPlacement)
      if (prev.some(x => x.id === p.id)) return prev.map(x => (x.id === p.id ? p : x))
      // A brand-new product joins its own code group ("WB09" right after the
      // last WB*") instead of always landing at the very end. Array order IS
      // print order, so a blind append scatters a family across the catalogue —
      // WB09 would print pages away from WB01-08 if anything else followed them.
      const prefix = String(p.name ?? '').toUpperCase().match(/^([A-Z]+)\d/)?.[1]
      const lastSamePrefix = prefix &&
        [...prev].reverse().findIndex(x => String(x.name ?? '').toUpperCase().startsWith(prefix))
      if (!prefix || lastSamePrefix === -1) return [...prev, p]
      const next = [...prev]
      next.splice(prev.length - lastSamePrefix, 0, p)
      return next
    })
    setPendingProductPlacement(null)
    setEditing(null)
  }

  const remove = p => {
    if (!confirm(`Delete "${p.name}"?\n\nThe products after it shift up and the numbers close the gap.`)) return
    setProducts(prev => prev.filter(x => x.id !== p.id))
  }

  // A catalogue's public snapshot is separate from this browser's IndexedDB.
  // Delete it first, so removing a catalogue from the admin can never leave a
  // stale copy visible on the public site. A storage/network failure deliberately
  // blocks the local deletion: keeping both copies is safer than claiming that a
  // catalogue is gone while its public snapshot remains live.
  const removePublishedSnapshot = async id => {
    const res = await fetch(apiUrl(`/api/publish/${encodeURIComponent(id)}`), { method: 'DELETE' })
    if (!res.ok && res.status !== 404) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.error ?? `HTTP ${res.status}`)
    }
  }

  const removeCategory = async () => {
    if (!confirm(`Delete the whole "${category.title}" category?\n\nThis removes it from the dashboard and category tabs, as well as every product, image, drawing, imported page header, and saved quality-check answer. The built-in layout remains available in the system.`)) return
    try {
      setBusy('Removing public snapshot…')
      await removePublishedSnapshot(categoryId)
      setByCategory(prev => ({ ...prev, [categoryId]: [] }))
      setChromeByCategory(prev => {
        const next = { ...prev }
        delete next[categoryId]
        return next
      })
      setAcceptedByCategory(prev => {
        const next = { ...prev }
        delete next[categoryId]
        return next
      })
      setDeletedCategories(prev => ({ ...prev, [categoryId]: true }))
      await Promise.all([removeCatalogue(categoryId), markCategoryDeleted(categoryId)])
      setPublishedByCategory(prev => {
        const next = { ...prev }
        delete next[categoryId]
        return next
      })
      setShowDashboard(true)
      setSidebarOpen(false)
      setBusy('')
    } catch (e) {
      setBusy(`Catalogue NOT deleted — public copy is still protected: ${e.message}`)
    }
  }

  // Wipe every catalogue in this browser and start clean — e.g. before demoing
  // to a new company, so nothing from a previous session is still on screen.
  // A true reset is visually blank: category definitions remain in the code so
  // routing/layout/reference rules are not lost, but no empty category cards are
  // shown until a new import revives a recognised family.
  const resetDemo = async () => {
    if (!confirm(
      'Reset ALL catalogues for a new demo?\n\n' +
      'This clears every product, photo, drawing, imported header and quality-check ' +
      'answer in EVERY catalogue in this browser — including any catalogue created ' +
      'from an import. It also removes every published copy from the public site. ' +
      'The dashboard stays blank, ready for a fresh upload. ' +
      'This cannot be undone.'
    )) return
    setBusy('Resetting…')
    try {
      // Public snapshots live outside IndexedDB. Clear them first so a demo
      // reset cannot leave old company catalogues visible to public visitors.
      await Promise.all(Object.keys(publishedByCategory).map(removePublishedSnapshot))
      await clearAll()
      // The two bespoke categories ship with real demo products baked into the
      // code (`category.seed`) as a fallback for "nothing stored yet" — an
      // explicit empty record is what suppresses that fallback, the same way
      // `removeCatalogue` already does for a single category.
      const catalogueIds = [...new Set([...CATEGORY_IDS, ...PARENTS.filter(p => p.children.length === 0).map(p => p.id)])]
      const hidden = Object.fromEntries(catalogueIds.map(id => [id, true]))
      await Promise.all([
        ...catalogueIds.map(id => saveCatalogue(id, [])),
        ...catalogueIds.map(id => markCategoryDeleted(id)),
      ])
      const blank = {}
      for (const id of catalogueIds) blank[id] = []
      setByCategory(blank)
      setChromeByCategory({})
      setAcceptedByCategory({})
      setDeletedCategories(hidden)
      setCustomCategories({})
      setPublishedByCategory({})
      setShowDashboard(true)
      setSidebarOpen(false)
      setBusy('')
    } catch (e) {
      setBusy(`Reset failed: ${e.message}`)
    }
  }

  // Catalogue data lives in THIS browser's IndexedDB, scoped to this origin —
  // localhost and a deployed site never share it. This is the bridge: a
  // one-time download/upload of what `loadAll` returns, so the exact edited
  // catalogue (not a re-read of the source PDF) can be carried to wherever
  // the admin is opened from next.
  //
  // Scoped to ONE category by default. Every product photo is stored inline
  // as base64, so "export everything" measured at 336 MB on a real 154-product
  // catalogue set — far past the server's 300 MB upload limit and not
  // something a browser should round-trip through a file picker. One
  // catalogue at a time stays in the tens of MB.
  const exportData = async (categoryId = null) => {
    const { byCategory, chromeByCategory, acceptedByCategory, deletedCategories, customCategories } = await loadAll()
    const ids = categoryId ? [categoryId] : Object.keys(byCategory)
    const pick = map => Object.fromEntries(ids.filter(id => id in map).map(id => [id, map[id]]))
    const payload = { version: 1, exportedAt: new Date().toISOString(),
      data: { byCategory: pick(byCategory), chromeByCategory: pick(chromeByCategory),
        acceptedByCategory: pick(acceptedByCategory), deletedCategories: pick(deletedCategories),
        customCategories: categoryId ? pick(customCategories) : customCategories } }
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `geometra-catalogue-backup-${categoryId ?? 'all'}-${payload.exportedAt.slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const importData = async file => {
    let parsed
    try { parsed = JSON.parse(await file.text()) } catch { alert('This file is not valid JSON.'); return }
    const data = parsed?.data
    if (!data || typeof data !== 'object') { alert('This does not look like a GEOMETRA catalogue backup file.'); return }
    const ids = Object.keys(data.byCategory ?? {})
    if (!confirm(
      `Import ${ids.length ? ids.join(', ') : 'this backup'} into THIS browser?\n\n` +
      'Each catalogue IN THE FILE is fully replaced by what the file holds. Any ' +
      'OTHER catalogue already in this browser is left exactly as it is. This cannot be undone.'
    )) return
    setBusy('Importing…')
    try {
      await importAll(data)
      setByCategory(prev => ({ ...prev, ...data.byCategory }))
      setChromeByCategory(prev => ({ ...prev, ...data.chromeByCategory }))
      setAcceptedByCategory(prev => ({ ...prev, ...data.acceptedByCategory }))
      setDeletedCategories(prev => ({ ...prev, ...data.deletedCategories }))
      setCustomCategories(prev => ({ ...prev, ...data.customCategories }))
      setShowDashboard(true)
      setSidebarOpen(false)
      setBusy('')
    } catch (e) {
      setBusy(`Import failed: ${e.message}`)
    }
  }

  const move = (id, dir) => {
    setProducts(prev => {
      const list = category.order(prev)
      const i = list.findIndex(x => x.id === id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= list.length) return prev
      // Products of different kinds flow in separate runs; do not interleave them.
      if (category.kindOf(list[i]) !== category.kindOf(list[j])) return prev
      const next = [...list]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  }

  // The import dialog hands back a FINAL list per category — already reconciled
  // against what was here and put in the PDF's order. It is not appended: appending
  // is what produced duplicates and left a re-imported catalogue out of sequence.
  const applyImported = async (byCat, chrome, created = null) => {
    // A catalogue the admin created during review. It is an ordinary catalogue from
    // here on: listed, editable, exported, printed on the default template. Created
    // at the moment of confirmation — never while they were still deciding.
    const createdMatchesBuiltIn = created?.id && (parentById(created.id) || CATEGORIES[created.id])
    if (created?.id && !createdMatchesBuiltIn) {
      const entry = { id: created.id, title: created.title, edition: '', children: [], custom: true }
      await saveCustomCategory(entry)
      setCustomCategories(prev => ({ ...prev, [created.id]: entry }))
    } else if (createdMatchesBuiltIn) {
      // Typing the exact name of a built-in family means restore that family;
      // never create a second custom catalogue with the same id/title.
      await removeCustomCategory(created.id)
      setCustomCategories(prev => {
        const next = { ...prev }
        delete next[created.id]
        return next
      })
    }
    // A catalogue the admin had deleted (e.g. PU Stone, after an earlier import that
    // found nothing) is still a family the routing can confidently recognise. Landing
    // products on it is deliberate, not an accident, and must bring it back — or the
    // import "succeeds" into a catalogue hidden from every screen that shows one.
    const revived = Object.keys(byCat).filter(id => deletedCategories[id])
    if (revived.length) {
      setDeletedCategories(prev => {
        const next = { ...prev }
        for (const id of revived) delete next[id]
        return next
      })
      await Promise.all(revived.map(id => restoreCategory(id)))
    }

    // Persist every imported destination before closing the review. Relying on
    // the active-category React effect left a race where a quick reload killed
    // the IndexedDB write and all newly applied products disappeared.
    await Promise.all(Object.entries(byCat).map(([id, list]) => saveCatalogue(id, list)))
    setByCategory(prev => ({ ...prev, ...byCat }))
    // A header only belongs to a catalogue that has no bespoke template of its own.
    if (chrome || Object.keys(byCat).includes('ceiling-panel')) {
      for (const id of Object.keys(byCat)) {
        if (CATEGORIES[id]) continue
        const repairedChrome = repairKnownSourceChrome(id, chrome)
        setChromeByCategory(prev => ({ ...prev, [id]: repairedChrome }))
        await saveChrome(id, repairedChrome)
      }
    }
    const ids = Object.keys(byCat)
    if (ids.length && !ids.includes(categoryId)) setCategoryId(ids[0])
  }

  // One route, one renderer. A single catalogue and the combined download differ
  // only in how many catalogues go in the request.
  const runExport = async (body, filename, message) => {
    setBusy(message)
    try {
      const res = await fetch(apiUrl('/api/export'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(await res.text())
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      // The anchor must be in the document: a detached one is ignored by some browsers.
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      setBusy('')
    } catch (e) {
      setBusy(`Export failed: ${e.message}`)
    }
  }

  const exportPdf = () => runExport(
    { products, category: categoryId, chrome: chromeByCategory[categoryId] ?? null },
    `${category.title.replace(/[^\w]+/g, '-')}.pdf`,
    'Building PDF…',
  )

  // Every catalogue that has products, in one file, in publication order — rather
  // than a download per category and a manual merge afterwards.
  const exportAll = () => {
    const catalogues = catalogueList(byCategory, chromeByCategory, deletedCategories, customCategories)
    if (!catalogues.length) { setBusy('Nothing to export yet — no catalogue has products.'); return }
    const pageCount = catalogues.reduce(
      (n, c) => n + resolveCategory(c.category, c.chrome).paginate(c.products).length, 0)
    runExport(
      { catalogues },
      'GEOMETRA-Catalogue.pdf',
      `Building one PDF — ${catalogues.length} catalogues, ${pageCount} pages…`,
    )
  }

  // Ask the server what is currently published. Called on load and after every
  // publish/unpublish, so the dashboard badges reflect the server and not what this
  // browser happens to remember clicking. While loading, reconcile snapshots for
  // every catalogue this admin has already deleted. This repairs stale public
  // copies created before delete was wired to unpublish; it is intentionally one
  // pass over the server list, not a one-catalogue-at-a-time manual action.
  const refreshPublished = async () => {
    try {
      const res = await fetch(apiUrl('/api/published'))
      if (!res.ok) return
      const list = await res.json()
      if (!Array.isArray(list)) return
      const out = {}
      for (const row of list) if (row?.categoryId) out[row.categoryId] = row
      const staleIds = Object.keys(out).filter(id => deletedCategories[id])
      if (staleIds.length) {
        const results = await Promise.allSettled(staleIds.map(removePublishedSnapshot))
        const failed = []
        for (const [index, result] of results.entries()) {
          if (result.status === 'fulfilled') delete out[staleIds[index]]
          else failed.push(`${staleIds[index]}: ${result.reason?.message ?? result.reason}`)
        }
        if (failed.length) setBusy(`Public cleanup incomplete: ${failed.join(' · ')}`)
      }
      setPublishedByCategory(out)
    } catch { /* server not reachable — show no badges */ }
  }

  useEffect(() => {
    if (!print && hydrated) refreshPublished()
  }, [print, hydrated, deletedCategories])

  // Publish every non-empty browser catalogue as separate requests. Sending all
  // image-heavy catalogues in one JSON body made the Render proxy return 502
  // before the server could even start Supabase uploads. Sequential requests
  // keep each body bounded, show progress, and preserve already-published
  // catalogues if one large catalogue fails. Empty catalogues are not included.
  const publishAll = async () => {
    const catalogues = catalogueList(byCategory, chromeByCategory, deletedCategories, customCategories)
      .map(c => ({ ...c, title: resolveCategory(c.category, c.chrome, customCategories).title }))
    if (!catalogues.length) { setBusy('Nothing to publish yet — no catalogue has products.'); return }
    if (publishing) return
    setPublishing(true)
    setBusy(`Publishing 0/${catalogues.length} catalogues…`)
    try {
      const published = []
      const failed = []
      for (const [index, entry] of catalogues.entries()) {
        setBusy(`Publishing ${index + 1}/${catalogues.length}: ${entry.title}…`)
        try {
          const res = await fetch(apiUrl(`/api/publish/${encodeURIComponent(entry.category)}`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ products: entry.products, chrome: entry.chrome, title: entry.title }),
          })
          const body = await res.json().catch(() => ({}))
          if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
          published.push(entry.title)
        } catch (error) {
          failed.push(`${entry.title}: ${error.message}`)
        }
      }
      if (failed.length) {
        setBusy(`Published ${published.length}/${catalogues.length}. Failed: ${failed.join(' · ')}`)
      } else {
        setBusy(`Published ${published.length} catalogue${published.length === 1 ? '' : 's'} — live on the public site.`)
      }
      await refreshPublished()
    } catch (e) {
      setBusy(`Publish all failed: ${e.message}`)
    } finally {
      setPublishing(false)
    }
  }

  // Snapshot this catalogue's current data to the server so the public, read-only
  // site can show it — further edits here do not reach the public site until this
  // is pressed again. Same status-line pattern as export (`setBusy`), not a new one.
  const publishCategory = async () => {
    if (publishing) return
    setPublishing(true)
    setBusy(`Publishing ${category.title}…`)
    try {
      const res = await fetch(apiUrl(`/api/publish/${categoryId}`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ products, chrome: chromeByCategory[categoryId] ?? null, title: category.title }),
      })
      if (!res.ok) throw new Error(await res.text())
      setBusy(`Published ${category.title} — live on the public site.`)
      await refreshPublished()
    } catch (e) {
      setBusy(`Publish failed: ${e.message}`)
    } finally {
      setPublishing(false)
    }
  }

  const unpublishCategory = async () => {
    if (publishing) return
    setPublishing(true)
    setBusy(`Unpublishing ${category.title}…`)
    try {
      const res = await fetch(apiUrl(`/api/publish/${categoryId}`), { method: 'DELETE' })
      if (!res.ok && res.status !== 404) throw new Error(await res.text())
      setBusy(`Unpublished ${category.title} — removed from the public site.`)
      await refreshPublished()
    } catch (e) {
      setBusy(`Unpublish failed: ${e.message}`)
    } finally {
      setPublishing(false)
    }
  }

  // Print mode. The exporter always injects a LIST, so one catalogue and all of them
  // render through the same path; each catalogue is its own .cat-doc and the print
  // stylesheet breaks a page between them.
  if (print) {
    const all = window.__CATALOGUE_ALL__
    if (Array.isArray(all) && all.length) {
      return (
        <>
          {all.map((c, i) => (
            <Catalogue key={c.category ?? i} categoryId={c.category}
                       category={resolveCategory(c.category, c.chrome)} products={c.products} />
          ))}
        </>
      )
    }
    return <Catalogue categoryId={categoryId} category={category} products={products} />
  }

  return (
    <div className="shell">
      <aside className={`side no-print ${sidebarOpen ? '' : 'side--hidden'}`}>
        <div className="brand">
          <strong>GEOMETRA</strong>
          <span>Catalogue AI</span>
          <button className="side-close no-print" onClick={() => setSidebarOpen(false)} title="Hide sidebar">✕</button>
        </div>
        <button className={showDashboard ? 'primary wide' : 'wide'} onClick={() => { setShowDashboard(true); setSidebarOpen(false) }}>
          Dashboard
        </button>

        {/* Parent family, then its catalogues. A parent holds no products itself. */}
        <label className="parent-pick">
          Category
          {/* The SAME set the dashboard shows. This listed every family regardless
              of deletion, so a catalogue deleted from the dashboard was still
              offered here — and could be selected and worked in, while having no
              card. Two lists of catalogues must never disagree about what exists. */}
          <select value={parentId} onChange={e => pickParent(e.target.value)}>
            {visibleParents.map(p => (
              <option key={p.id} value={p.id}>
                {parentLabel(p)}{(p.children.length || byCategory[p.id]?.length) ? '' : ' — empty'}
              </option>
            ))}
          </select>
        </label>

        {siblings.length > 0 && (
          <div className="cats">
            {siblings.map(id => (
              <button key={id} className={`cat-tab ${id === categoryId ? 'cat-tab--on' : ''}`}
                      onClick={() => { setCategoryId(id); setShowDashboard(false) }}>
                {CATEGORIES[id].shortTitle ?? CATEGORIES[id].title}
              </button>
            ))}
          </div>
        )}

        {category.isDefault && products.length === 0 && (
          <p className="empty-parent">
            <b>{parentLabel(parent)}</b> is empty.
            <span>Go to the <b>Dashboard</b> and use <b>Upload file</b> on this catalogue.</span>
          </p>
        )}

        <>
        <div className="stats">
          <div><b>{ordered.length}</b> products</div>
          {/* Empty means no pages. `paginate` returns a blank sheet to work on, and
              counting it made the sidebar claim "1 page" for a catalogue the
              dashboard correctly called 0 — the same bug, in a second place. */}
          <div><b>{pageCount}</b> page{pageCount === 1 ? '' : 's'}</div>
        </div>

        {/* ONE place to upload: the dashboard. Scattering "Add from PDF" across the
            sidebar, the assistant and the dashboard meant the same destination bug
            had to be fixed twice in two different buttons. Existing products remain
            editable from the list; manual creation is intentionally not the normal
            workflow. */}
        <button className="wide" onClick={() => { setShowDashboard(true); setSidebarOpen(false) }}>
          Go to Dashboard to upload a file…
        </button>

        <ol className="list">
          {ordered.map((p, i) => (
            <li key={p.id} className={highlight.includes(p.id) ? 'flagged' : ''}>
              <span className="n">{i + 1}</span>
              <button className="nm" title={`Show ${p.name}`} onClick={() => setHighlight([p.id])}>
                {[p.name, p.subtitle || p.size || p.third].filter(Boolean).join(' · ')}
              </button>
              <span className="tag">{category.kindLabel(p)}</span>
              <span className="mv">
                <button onClick={() => move(p.id, -1)} title="Move up">↑</button>
                <button onClick={() => move(p.id, 1)} title="Move down">↓</button>
                <button onClick={() => setEditing(p)} title="Edit">✎</button>
                <button className="danger" onClick={() => remove(p)} title="Delete">✕</button>
              </span>
            </li>
          ))}
        </ol>

        <div className="export">
          <button className="primary wide" onClick={exportPdf}>Download PDF</button>
          <button className="wide" onClick={() => {
            if (confirm('Reset this category to the catalogue as extracted from the PDF?')) setProducts(category.seed)
          }}>Reset to original</button>
          <button className="danger wide" onClick={removeCategory}>Delete whole catalogue</button>
          {busy && <p className="busy">{busy}</p>}
        </div>

        </>

        <div className="zoom">
          <label>Zoom {Math.round(zoom * 100)}% <span>(Ctrl +/− or Ctrl + mouse wheel)</span></label>
          <input type="range" min="0.3" max="1.2" step="0.02" value={zoom}
                 onChange={e => setZoom(Number(e.target.value))} />
        </div>
      </aside>

      <main className={`canvas ${!showDashboard && products.length ? 'canvas--reader' : ''} ${sidebarOpen ? '' : 'canvas--full'}`} onWheel={zoomWithWheel}>
        {!sidebarOpen && (
          <button className="side-toggle no-print" onClick={() => setSidebarOpen(true)}>
            Categories
          </button>
        )}
        {showDashboard ? (
          <Dashboard
            parents={visibleParents}
            byCategory={byCategory}
            chromeByCategory={chromeByCategory}
            acceptedByCategory={acceptedByCategory}
            deletedCategories={deletedCategories}
            onOpen={id => { setCategoryId(id); setShowDashboard(false); setSidebarOpen(true) }}
            onImport={(id, explicit = true) => { setImportCategoryId(explicit && id ? id : null); setTargetChosen(Boolean(explicit) && Boolean(id)); setIngesting(true) }}
            onExportAll={exportAll}
            onPublishAll={publishAll}
            busy={busy}
            publishing={publishing}
            publishedByCategory={publishedByCategory}
            onResetAll={resetDemo}
            onExportData={exportData}
            onImportData={importData}
            filledCount={filledCount}
          />
        ) : products.length > 0 ? (
          <CatalogueViewer category={category} pages={pages} zoom={zoom} onZoomChange={setZoom}
                           onEdit={setEditing} onDelete={remove} highlight={highlight}
                           onPublish={publishCategory} onUnpublish={unpublishCategory} />
        ) : (
          <div className="canvas-empty">
            <h2>{parentLabel(parent)}</h2>
            <p>No products yet. Go to the <b>Dashboard</b> and use <b>Upload file</b> on this catalogue.</p>
          </div>
        )}
      </main>


      {/* The assistant sits in the corner of the app, always reachable — it is not
          a screen you navigate to.
          Every action it can take is one the admin could have clicked themselves,
          and anything that CHANGES the catalogue is proposed and waits for a click.
          The bot is never the thing that decides to delete a product. */}
      <BotPanel
        items={category.isDefault ? ordered : products}
        category={category}
        accepted={acceptedByCategory[categoryId] ?? []}
        catalogues={catalogueOptions}
        note={botNote}
        actions={{
          // A finding is always about the catalogue currently open in the bot, so
          // revealing it never needs to switch category — only to leave the
          // Dashboard (the usual place "Quality check" is run from) and open the
          // sidebar, or nothing about this is visible at all.
          onReveal: ids => { setHighlight(ids); setShowDashboard(false); setSidebarOpen(true) },
          onOpenCatalogue: id => { setCategoryId(id); setShowDashboard(false); setSidebarOpen(true) },
          // Answering a check changes no product, and it is undoable, so it takes
          // effect at once — but it is REMEMBERED, which is the whole point.
          onAccept: key => setAcceptedByCategory(prev => {
            const next = { ...prev, [categoryId]: [...new Set([...(prev[categoryId] ?? []), key])] }
            saveAccepted(categoryId, next[categoryId]).catch(e => setBusy(`Not saved: ${e.message}`))
            return next
          }),
          onUnaccept: key => setAcceptedByCategory(prev => {
            const next = { ...prev, [categoryId]: (prev[categoryId] ?? []).filter(k => k !== key) }
            saveAccepted(categoryId, next[categoryId]).catch(e => setBusy(`Not saved: ${e.message}`))
            return next
          }),
          onExport: exportPdf,
          onExportAll: exportAll,
          onImport: () => { setImportCategoryId(null); setTargetChosen(false); setIngesting(true) },
          // The file the assistant was handed goes straight through to review.
          // A code named in chat ("add PV23") is typed into the name field
          // already — the admin still supplies the photo, same as any add.
          onAddProduct: (name, photo, placement = null, requestedCategoryId = null) => {
            setPendingProductPlacement(placement)
            const startIn = (id, cat) => {
              const product = { ...cat.kinds[0].make(), ...(name ? { name } : {}) }
              const field = cat.fields(product).find(f => f.type === 'image' && f.key !== 'drawing')
              if (photo && field) product[field.key] = photo
              if (id !== categoryId) { setCategoryId(id); setShowDashboard(false); setSidebarOpen(true) }
              setEditing(product)
            }

            // A code's prefix already belongs to a family — "WB" lives in
            // Wainscoting & Mirror, "PV" in PVC Marble Sheet, and so on. Catch the
            // common slip of adding one while a DIFFERENT catalogue happens to be
            // open, rather than silently filing it in the wrong one. This is a
            // SUGGESTION, exactly like PDF-import routing (see lib/route.js) — it
            // only ever asks, never moves anything on its own.
            const prefix = String(name ?? '').toUpperCase().match(/^([A-Z]+)\d/)?.[1]
            const hasPrefix = (id) => (byCategory[id] ?? []).some(p => String(p.name ?? '').toUpperCase().startsWith(prefix))
            if (prefix && !hasPrefix(categoryId)) {
              const elseId = Object.keys(byCategory).find(id => id !== categoryId && !deletedCategories[id] && hasPrefix(id))
              if (elseId) {
                const elseTitle = CATEGORIES[elseId]?.title ?? parentById(elseId)?.title ?? customCategories[elseId]?.title ?? elseId
                if (confirm(`${prefix}-prefixed products are usually in ${elseTitle}, not ${category.title}. Add ${name} there instead?`)) {
                  startIn(elseId, resolveCategory(elseId, chromeByCategory[elseId], customCategories))
                  return
                }
              }
            }
            const requestedCategory = requestedCategoryId && requestedCategoryId !== categoryId
              ? resolveCategory(requestedCategoryId, chromeByCategory[requestedCategoryId], customCategories)
              : category
            startIn(requestedCategoryId || categoryId, requestedCategory)
          },
          onApply: act => {
            if (['removeImagePage', 'clearProductPhoto'].includes(act.type)) {
              setProducts(prev => applyImageRemoval(prev, act))
            } else if (['addImagePage', 'positionImagePage'].includes(act.type)) {
              setProducts(prev => addImagePage(prev, act))
              setHighlight([act.pageId])
              setShowDashboard(false)
            } else if (act.type === 'addDisplayImage') {
              setProducts(prev => addDisplayImage(prev, act))
            } else if (act.type === 'removeDisplayImage') {
              setProducts(prev => removeDisplayImage(prev, act))
            } else if (act.type === 'moveDisplayImage') {
              setProducts(prev => moveDisplayImage(prev, act))
            } else if (act.type === 'delete') {
              setProducts(prev => prev.filter(p => !act.ids.includes(p.id)))
            } else if (act.type === 'rename') {
              setProducts(prev => prev.map(p => (act.ids.includes(p.id) ? { ...p, name: act.value } : p)))
            } else if (act.type === 'move') {
              move(act.ids[0], act.value)
            } else if (['replacePhoto', 'removeBackground', 'adjustPhoto'].includes(act.type)) {
              setProducts(prev => prev.map(p => {
                if (!act.ids.includes(p.id)) return p
                if (act.targetItemId) {
                  return { ...p, [act.targetKey]: (p[act.targetKey] ?? []).map(it =>
                    (it.id === act.targetItemId ? { ...it, photo: act.value } : it)) }
                }
                return { ...p, [act.targetKey]: act.value }
              }))
            }
          },
        }}
      />

      {ingesting && (
        <IngestDialog
          existingByCategory={byCategory}
          intoCategory={importCategoryId}
          catalogues={catalogueOptions}
          targetChosen={targetChosen}
          onCancel={() => {
            setIngesting(false)
            setBotNote({ id: `cancel-${Date.now()}`, text: 'Import cancelled — nothing was changed.' })
          }}
          onCommit={async (byCat, chrome, created) => {
            await applyImported(byCat, chrome, created)
            setShowDashboard(false)
            setSidebarOpen(true)
            setIngesting(false)
            setBotNote(summariseImport(byCat))
          }}
        />
      )}

      {editing && (
        <ProductDialog categoryId={categoryId} category={category} initial={editing}
                       onSave={save} onCancel={() => setEditing(null)} />
      )}
    </div>
  )
}
