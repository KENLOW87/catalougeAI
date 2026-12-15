import { SEED } from './model.js'
import { PVC_SEED } from './categories/pvc.js'

// A previous Accessories import was saved without the fourth standard LED card.
// Repair only that unmistakable legacy signature: never resurrect a product from
// an arbitrary catalogue or overwrite an existing edited record.
export function repairLegacyAccessoriesProducts(categoryId, products) {
  if (!Array.isArray(products)) return products
  products = repairLegacyLightStoneProducts(categoryId, products)
  products = repairLegacyCeilingPanelProducts(categoryId, products)
  if (categoryId === 'carbon-crystal-wall') return repairCarbonCrystalProfileRows(products)
  if (categoryId === 'pvc-marble-sheet-3d') return repairPvc3dCombinedProducts(products)
  if (categoryId !== 'accessories') return products
  products = repairMarch2026Page3Duplicate(products)
  products = repairPvcMeasurementDrawings(products)
  products = splitMarch2026EndBendProducts(products)
  products = repairMarch2026Variations(products)
  products = repairMarch2026FlatBarDrawings(products)
  products = repairMarch2026Page9Profiles(products)
  products = repairMarch2026Page10Assets(products)
  products = repairMarch2026LedRows(products)
  products = repairMarch2026Page3Profiles(products)
  products = repairMarch2026Page11And12Assets(products)
  const names = new Set(products.map(p => String(p?.name ?? '').trim().toLowerCase()))
  if (names.has('led - 508') || names.has('led-508')) return products
  const signature = ['led -160', 'led -170', 'led -195', 'led -15', 'corner led 601', 'led - 08']
  if (!signature.every(name => names.has(name))) return products

  const source = SEED.find(p => p.id === 'p4')
  if (!source) return products
  const before = products.findIndex(p => /^led\s*-\s*15$/i.test(String(p?.name ?? '')))
  if (before < 0) return products
  const restored = {
    ...source,
    id: `restored-${source.id}`,
    categoryId,
    sourcePage: 1,
    readBy: 'rules',
    sourcePreserved: true,
  }
  return [...products.slice(0, before), restored, ...products.slice(before)]
}

// Ceiling Panel source rectangles used to begin inside the printed title and
// include captions/measurements in the main photo. Keep the repaired assets in
// the app so an already-imported catalogue is corrected on load as well as on a
// future PDF upload. A previous product is backed up once; after this marker the
// admin's later edits are left alone.
const CEILING_PANEL_ASSET_VERSION = '2026-12-15-native-masked-cp-wce-clp-photos-v9'
const CEILING_PANEL_HEADER_VERSION = '2026-12-02-source-header-v1'
const CEILING_PANEL_ASSETS = {
  CP01: { page: 2, photo: 'cp01', drawing: 'cp01', support: 'cp01', supportCaption: 'CP01 installation' },
  CP02: { page: 2, photo: 'cp02', drawing: 'cp02' },
  CP03: { page: 2, photo: 'cp03', drawing: 'cp03' },
  CP04: { page: 2, photo: 'cp04', drawing: 'cp04' },
  WCE01: { page: 3, photo: 'wce01', drawing: 'wce01', support: 'wce01', supportCaption: 'WCE01 installation' },
  WCE02: { page: 3, photo: 'wce02', drawing: 'wce02' },
  CLP01: { page: 4, photo: 'clp01', drawing: 'clp01' },
  CLP02: { page: 4, photo: 'clp02', drawing: 'clp02' },
  CLP03: { page: 4, photo: 'clp03', drawing: 'clp03' },
  CLP04: { page: 4, photo: 'clp04', drawing: 'clp04' },
}
const ceilingAsset = (key, role) => `/assets/source/ceiling-panel/${key}-${role}.png?v=${CEILING_PANEL_ASSET_VERSION}`
const ceilingCode = product => String(product?.code ?? product?.name ?? '').match(/\b(CP\d{2}|WCE\d{2}|CLP\d{2})\b/i)?.[1]?.toUpperCase() ?? null

// Ceiling's source pages repeat the same short banner, but an older import
// saved a taller band that included the next page's WCE01/WCE02 labels. Keep a
// trusted local header for both existing records and every future import.
export function repairKnownSourceChrome(categoryId, chrome) {
  if (categoryId !== 'ceiling-panel') return chrome
  const repaired = {
    image: `/assets/source/ceiling-panel/header.png?v=${CEILING_PANEL_HEADER_VERSION}`,
    heightMm: 28,
  }
  return chrome?.image === repaired.image && Number(chrome?.heightMm) === repaired.heightMm
    ? chrome
    : repaired
}

function repairLegacyCeilingPanelProducts(categoryId, products) {
  if (categoryId !== 'ceiling-panel') return products
  const candidates = products.filter(product => CEILING_PANEL_ASSETS[ceilingCode(product)])
  if (candidates.length < 2) return products
  let changed = false
  // Older Ceiling imports kept the complete supplier sheets for product pages
  // as `isPage` plates, then also stored the extracted product cards.  The
  // paginator correctly prints both, which is why the live catalogue shows a
  // clean card grid followed by the same page again with captions/badges.
  // Keep the cover and any explicitly manual full-image page, but remove only
  // those historical source plates whose pages are now represented by the
  // trusted local product records.
  const cleaned = products.filter(product => {
    const duplicateSourcePlate = product?.isPage && product?.origin !== 'manual-image-page' &&
      [2, 3, 4].includes(Number(product?.sourcePage))
    if (duplicateSourcePlate) changed = true
    return !duplicateSourcePlate
  })
  const repaired = cleaned.map(product => {
    const code = ceilingCode(product)
    const asset = CEILING_PANEL_ASSETS[code]
    if (!asset || product.sourceCropRepairVersion === CEILING_PANEL_ASSET_VERSION) return product
    const oldPhoto = product.photo
    const oldDrawing = product.drawing
    const oldExamples = product.examples ?? []
    const sourceSupport = asset.support ? ceilingAsset(asset.support, 'display') : null
    // v2 stored the printed installation scene as a product example. Move only
    // that trusted source scene into the page-level support band; preserve any
    // later manual display examples and keep the old array as recovery data.
    const supportCaption = String(asset.supportCaption ?? '').trim().toLowerCase()
    const sourceExamples = sourceSupport && asset.support
      ? oldExamples.filter(example => {
          const caption = String(example?.caption ?? example?.name ?? '').trim().toLowerCase()
          const image = String(example?.image ?? '')
          return example?.origin !== 'manual-display' ||
            (supportCaption && caption === supportCaption) ||
            image.includes(`/ceiling-panel/${asset.support}-display.png`)
        })
      : []
    // Older imports did not mark the trusted installation image consistently.
    // For the two known source owners, any non-manual legacy example is the
    // source installation strip. Keep explicit manual displays untouched.
    const examples = oldExamples.filter(example => !sourceExamples.includes(example))
    const next = {
      ...product,
      sourceProfile: 'ceiling-panel', sourcePage: asset.page, sourceLayout: 'ceiling-panel',
      photo: ceilingAsset(asset.photo, 'photo'),
      photoOriginal: product.photoOriginal ?? oldPhoto,
      sourcePhotoBackup: product.sourcePhotoBackup ?? oldPhoto,
      drawing: ceilingAsset(asset.drawing, 'drawing'),
      drawingOriginal: product.drawingOriginal ?? oldDrawing,
      sourceDrawingBackup: product.sourceDrawingBackup ?? oldDrawing,
      drawingPreserved: true, sourcePreserved: true,
      photoTreatmentMode: 'trusted-source-crop', sourceCropRepairVersion: CEILING_PANEL_ASSET_VERSION,
      supportStrip: product.supportStrip ?? sourceSupport,
      supportCaption: product.supportCaption ?? asset.supportCaption ?? '',
      examples, examplesTrusted: product.examplesTrusted ?? Boolean(examples.length),
      sourceExamplesBackup: product.sourceExamplesBackup ?? oldExamples,
    }
    if (JSON.stringify(next) !== JSON.stringify(product)) changed = true
    return next
  })
  return changed ? repaired : products
}

// Light Stone was occasionally uploaded into the PU Stone destination before
// sourceProfile became durable. Those records still carry the printed LS/ICP
// codes and source pages, so repair the source identity on load and let the
// source-aware paginator restore the two-up layout. Do not move the records to a
// different catalogue; the user's chosen destination remains authoritative.
const LIGHT_STONE_CODES = new Map([
  ['LS01', 2], ['LS02', 2], ['LS03', 2], ['LS04', 2],
  ['LS05', 3], ['LS06', 3], ['LS04N', 3], ['LS05N', 3],
  ['LS07', 4], ['ICP01', 5],
])

// Product/backlit crops were remeasured from the supplier pages.  The previous
// assets included the printed Thickness/3000K captions at the top of several
// panels, so bump the URL revision to make already-saved records reload them.
const LIGHT_STONE_ASSET_VERSION = '2026-12-01-product-only-crops-v2'
const lightStoneAsset = (code, role) => `/assets/source/light-stone-wall/${code.toLowerCase()}-${role}.png?v=${LIGHT_STONE_ASSET_VERSION}`

function lightStoneCode(product) {
  const value = String(product?.code ?? product?.name ?? '').trim().toUpperCase()
  const match = value.match(/^(LS\d{2}N?|ICP\d{2})\b/)
  return match?.[1] ?? null
}

function repairLegacyLightStoneProducts(categoryId, products) {
  const candidates = products.filter(product => LIGHT_STONE_CODES.has(lightStoneCode(product)))
  if (candidates.length < 10) return products
  let changed = false
  const repaired = products.map(product => {
    const code = lightStoneCode(product)
    if (!code) return product
    const sourcePage = LIGHT_STONE_CODES.get(code)
    const oldPhoto = product.photo
    const oldExamples = product.examples ?? []
    const examples = [
      { image: lightStoneAsset(code, 'backlit'), caption: '', role: 'usage', associationEvidence: 'verified-source-layout', sourceOwnerName: product.name },
    ]
    if (code === 'ICP01') examples.push(
      { image: lightStoneAsset(code, 'example-1'), caption: '', role: 'usage', associationEvidence: 'verified-source-layout', sourceOwnerName: product.name },
      { image: lightStoneAsset(code, 'example-2'), caption: '', role: 'usage', associationEvidence: 'verified-source-layout', sourceOwnerName: product.name },
      { image: lightStoneAsset(code, 'example-3'), caption: '', role: 'usage', associationEvidence: 'verified-source-layout', sourceOwnerName: product.name },
    )
    const next = {
      ...product,
      sourceProfile: 'light-stone-wall', sourcePage,
      photo: lightStoneAsset(code, 'photo'),
      photoOriginal: product.photoOriginal ?? oldPhoto,
      sourcePhotoBackup: product.sourcePhotoBackup ?? oldPhoto,
      examples,
      examplesTrusted: true,
      sourceExamplesBackup: product.sourceExamplesBackup ?? oldExamples,
      sourcePreserved: true,
      photoTreatmentMode: 'trusted-source-crop',
    }
    if (sourcePage === 4) next.supportStrip = lightStoneAsset('LS07', 'support')
    if (sourcePage === 5) next.supportStrip = lightStoneAsset('ICP01', 'support')
    if (sourcePage === 4) next.layoutRowGroup = 'light-stone-wall-page-4'
    if (sourcePage === 5) next.layoutRowGroup = 'light-stone-wall-page-5'
    if (JSON.stringify(next) !== JSON.stringify(product)) changed = true
    return next
  })
  return changed ? repaired : products
}

// PVC Marble Sheet 3D source pages print one composed product image containing
// the A/B/C boards. A previous save split that image into narrow variation tiles,
// which made the catalogue differ from the supplier PDF. Repair the saved records
// from the trusted local source crops and keep one product row per source page.
const PVC3D_SOURCE_ASSETS = {
  2: ['3D-1A & 1B', '3d-1'],
  3: ['3D-2A & 2B', '3d-2'],
  4: ['3D-3A, 3B & 3C', '3d-3'],
  5: ['3D-7A, 7B & 7C', '3d-7'],
  6: ['3D-9A & 9B', '3d-9-2panel'],
  7: ['3D-9A, 9B & 9C', '3d-9-3panel'],
  8: ['3D-10C, 10B & 10A', '3d-10'],
  9: ['3D-11A & 11B', '3d-11'],
  10: ['3D-12A, 12B & 12C', '3d-12'],
}

function repairPvc3dCombinedProducts(products) {
  const sourceRows = products.filter(product => PVC3D_SOURCE_ASSETS[Number(product?.sourcePage)] && !product?.isPage)
  if (sourceRows.length < 2) return products

  const byPage = new Map()
  for (const product of sourceRows) {
    const page = Number(product.sourcePage)
    if (!byPage.has(page)) byPage.set(page, product)
  }
  if (byPage.size < 2) return products

  let changed = false
  const repairedByPage = new Map()
  for (const [page, current] of byPage) {
    const [name, key] = PVC3D_SOURCE_ASSETS[page]
    const base = `/assets/source/pvc-marble-sheet-3d/${key}`
    const photo = `${base}-photo.png?v=2026-11-27-combined-product-v3`
    const drawing = `${base}-drawing.png?v=2026-11-27-combined-product-v3`
    const display = `${base}-display.png?v=2026-11-27-combined-product-v3`
    const next = {
      ...current,
      name,
      subtitle: current.subtitle || '1200mm(W) x 3000mm(L) x 3mm(T)',
      third: current.third || 'PVC Marble | Gloss / Film',
      photo,
      photoOriginal: current.photoOriginal ?? current.photo,
      sourcePhotoBackup: current.sourcePhotoBackup ?? current.photo,
      drawing,
      drawingOriginal: current.drawingOriginal ?? current.drawing,
      sourceDrawingBackup: current.sourceDrawingBackup ?? current.drawing,
      drawingPreserved: true,
      examples: [{
        image: display,
        caption: '',
        role: 'usage',
        presentation: 'scene',
        associationEvidence: 'verified-source-layout',
        sourceOwnerName: name,
      }],
      examplesTrusted: true,
      sourceExamplesBackup: current.sourceExamplesBackup ?? current.examples ?? [],
      sourceLayout: 'pvc-3d-combined-product',
      layoutFullRow: true,
      sourcePreserved: true,
      photoTreatmentMode: 'trusted-source-crop',
      sourceVariationLabels: (current.finishes ?? current.variants ?? []).map(v => v.name).filter(Boolean),
    }
    delete next.finishes
    delete next.variants
    delete next.variantTechnical
    delete next.variantsRequireDrawing
    if (JSON.stringify(next) !== JSON.stringify(current)) changed = true
    repairedByPage.set(page, next)
  }

  const seenPages = new Set()
  const result = []
  for (const product of products) {
    const page = Number(product?.sourcePage)
    if (!repairedByPage.has(page)) {
      result.push(product)
      continue
    }
    if (seenPages.has(page)) {
      changed = true
      continue
    }
    seenPages.add(page)
    result.push(repairedByPage.get(page))
  }
  return changed ? result : products
}

// A legacy Accessories save sometimes promoted the two White-only L Profile
// references on source page 3 into a fourth product. They already belong to the
// preceding L Profile row; the source page has exactly three products:
// CORNER, L (with White 15/20mm references), and L. Keep the raw mistaken row
// attached as a recovery backup, but remove it from the rendered product list.
function repairMarch2026Page3Duplicate(products) {
  let start = -1
  for (let index = 0; index < products.length - 3; index++) {
    const names = products.slice(index, index + 4).map(product => normal(product?.name))
    if (names.join('|') !== 'corner profile|l profile|l profile|l profile') continue
    const sourcePageRun = products.slice(index, index + 4).every(product => Number(product?.sourcePage) === 3)
    const legacySequence = index >= 4 &&
      ['h profile', 't profile', 'end profile', 'w profile'].every((name, offset) => normal(products[index - 4 + offset]?.name) === name) &&
      normal(products[index + 4]?.name) === 'i profile'
    if (sourcePageRun || legacySequence) {
      start = index
      break
    }
  }
  if (start < 0) return products

  const rows = products.slice(start, start + 4)
  // The reviewed source page has exactly three logical rows. In the legacy
  // save the second L row (the row in the middle) is the promoted White-only
  // reference; its shape varies between imports, so do not require optional
  // variants/exceptions metadata to identify it.
  const duplicateOffset = 2
  const ownerOffset = 1
  const duplicate = rows[duplicateOffset]

  const ownerIndex = start + ownerOffset
  const repaired = products.slice()
  repaired[ownerIndex] = {
    ...repaired[ownerIndex],
    sourceDuplicateBackup: repaired[ownerIndex].sourceDuplicateBackup ?? duplicate,
  }
  repaired.splice(start + duplicateOffset, 1)
  return repaired
}

// Carbon Crystal's edge-profile source sheet is one page containing three
// different products (I, END and CORNER). A legacy import treated the first row
// as the final ordinary card on the preceding page and left the source strips as
// whole-row photo/drawing crops. Repair the exact three-row signature in place:
// stable IDs remain untouched, source scenes become display examples, and only
// the finish strips / dimension drawings are used as product media.
function repairCarbonCrystalProfileRows(products) {
  const names = products.map(product => normal(product?.name))
  const start = names.findIndex((name, index) =>
    name === 'i profile' && names[index + 1] === 'end profile' && names[index + 2] === 'corner profile' &&
    products.slice(index, index + 3).every(product => /carbon\s+crystal/i.test(`${product?.third ?? ''} ${product?.subtitle ?? ''}`)))
  if (start < 0) return products

  const version = '2026-11-16-carbon-edge-profile-page9'
  const rows = [
    ['i-profile', 'I Profile'],
    ['end-profile', 'END Profile'],
    ['corner-profile', 'CORNER Profile'],
  ]
  let changed = false
  const repaired = products.slice()
  rows.forEach(([key, name], offset) => {
    const current = products[start + offset]
    const base = `/assets/source/carbon-crystal-wall/page9-${key}`
    const photo = `${base}-photo.png?v=${version}`
    const drawing = `${base}-drawing.png?v=${version}`
    const display = `${base}-display.png?v=${version}`
    const next = {
      ...current,
      name,
      photo,
      photoOriginal: current.photoOriginal ?? current.photo,
      sourcePhotoBackup: current.sourcePhotoBackup ?? current.photo,
      drawing,
      drawingOriginal: current.drawingOriginal ?? current.drawing,
      sourceDrawingBackup: current.sourceDrawingBackup ?? current.drawing,
      examples: [{ image: display, caption: '', role: 'usage' }],
      examplesTrusted: true,
      sourceExamplesBackup: current.sourceExamplesBackup ?? current.examples ?? [],
      sourceLayout: 'carbon-edge-profile',
      sourcePreserved: true,
      readBy: 'rules',
    }
    if (JSON.stringify(next) !== JSON.stringify(current)) changed = true
    repaired[start + offset] = next
  })
  return changed ? repaired : products
}

// The saved March import can contain a stray "Led -160 New" row between the
// genuine LED cards. That single false product shifts every later source row,
// so repair the complete page-1 signature in place (keeping genuine stable IDs)
// instead of letting page-specific repairs miss their anchors.
function repairMarch2026LedRows(products) {
  const start = products.findIndex(product => Number(product?.sourcePage) === 1)
  if (start < 0 || start > 1) return products
  let end = start
  while (end < products.length && Number(products[end]?.sourcePage) === 1) end++
  const sourceRows = products.slice(start, end)
  const genuine = sourceRows.filter(product => normal(product?.name) !== 'led - 160 new')
  const expected = SEED.map(product => normal(product.name))
  const actual = genuine.map(product => normal(product?.name))
  if (genuine.length !== SEED.length || !expected.every((name, index) => actual[index] === name)) return products
  let changed = false
  const repairedRows = genuine.map((product, index) => {
    const source = SEED[index]
    if (!source) return product
    const next = {
      ...product,
      ...source,
      id: product.id,
      categoryId: 'accessories',
      sourcePage: 1,
      readBy: 'rules',
      sourcePreserved: true,
    }
    if (product.photo && product.photo !== source.photo) {
      next.photoOriginal = product.photoOriginal ?? product.photo
      next.sourcePhotoBackup = product.sourcePhotoBackup ?? product.photo
    }
    if (product.drawing && product.drawing !== source.drawing) {
      next.drawingOriginal = product.drawingOriginal ?? product.drawing
      next.sourceDrawingBackup = product.sourceDrawingBackup ?? product.drawing
    }
    if (JSON.stringify(next) !== JSON.stringify(product)) changed = true
    return next
  })
  if (!changed && genuine.length === sourceRows.length) return products
  return [...products.slice(0, start), ...repairedRows, ...products.slice(end)]
}

// Page 3 is CORNER, L (15mm/20mm white exceptions), L. A legacy saved import
// had three L rows, so the first product silently borrowed the wrong photos.
// Match only the complete page-3 run and restore the reviewed PVC source data.
function repairMarch2026Page3Profiles(products) {
  let indexes = products.map((product, index) => Number(product?.sourcePage) === 3 ? index : -1).filter(index => index >= 0)
  const indexedNames = indexes.map(index => normal(products[index]?.name))
  // Some legacy records lost sourcePage during the earlier category merge. The
  // surrounding March source sequence is still unambiguous: page 2 is H/T/END/W,
  // page 3 is the next three rows, and page 4 starts with I Profile.
  if ((indexes.length !== 3 || !(indexedNames.every(name => name === 'l profile') || (indexedNames[0] === 'corner profile' && indexedNames.slice(1).every(name => name === 'l profile')))) && products.length >= 15 &&
      ['h profile', 't profile', 'end profile', 'w profile'].every((name, i) => normal(products[7 + i]?.name) === name) &&
      normal(products[14]?.name) === 'i profile') indexes = [11, 12, 13]
  if (indexes.length !== 3) return products
  const current = indexes.map(index => products[index])
  const names = current.map(product => normal(product?.name))
  if (!(names.every(name => name === 'l profile') || (names[0] === 'corner profile' && names.slice(1).every(name => name === 'l profile')))) return products
  const sources = PVC_SEED.slice(4, 7)
  let changed = false
  const repaired = products.slice()
  indexes.forEach((index, offset) => {
    const product = products[index]
    const source = sources[offset]
    if (!source) return
    const next = {
      ...product,
      name: source.name,
      productShape: 'generic',
      size: source.size,
      subtitle: `Size : ${source.size}`,
      third: source.series,
      variants: source.variants,
      exceptions: source.exceptions,
      extra: source.extra,
      drawing: source.drawing,
      sourcePage: 3,
      readBy: 'rules',
      sourcePreserved: true,
    }
    if (product.drawing && product.drawing !== source.drawing) {
      next.drawingOriginal = product.drawingOriginal ?? product.drawing
      next.sourceDrawingBackup = product.sourceDrawingBackup ?? product.drawing
    }
    if (JSON.stringify(next) !== JSON.stringify(product)) changed = true
    repaired[index] = next
  })
  return changed ? repaired : products
}

// Page 11/12 previously inherited whole-row crops and narrow drawing boxes.
// These assets are source-specific and are safe to restore by printed page and
// dimensions; unrelated catalogues never enter this repair path.
function repairMarch2026Page11And12Assets(products) {
  // Some older saves lost sourcePage while the Accessories category was
  // merged. Page 7 remains unambiguous in source order: T Micro-Seam is
  // immediately followed by H Micro-Seam. Keep this fallback local to these
  // exact names so an old save receives the same reviewed assets on load.
  const page7Start = products.findIndex((product, index) =>
    normal(product?.name) === 't micro-seam aluminium black' &&
    normal(products[index + 1]?.name) === 'h micro-seam aluminium silver')
  let changed = false
  const repaired = products.map((product, index) => {
    const page = Number(product?.sourcePage)
    const name = normal(product?.name)
    const subtitle = String(product?.subtitle ?? '')
    let key = null
    if ((page === 7 || index === page7Start) && name === 't micro-seam aluminium black') key = 'page7-t-micro-seam'
    if ((page === 7 || index === page7Start + 1) && name === 'h micro-seam aluminium silver') key = 'page7-h-micro-seam'
    if (page === 11 && name === 'u channel profile (b)' && /20\s*mm\s*x\s*3000/i.test(subtitle)) key = 'page11-u-channel-20mm'
    if (page === 11 && name === 'u channel profile (b)' && /10\s*mm\s*x\s*3000/i.test(subtitle)) key = 'page11-u-channel-10mm'
    if (page === 11 && name === 'wing flat bar') key = 'page11-wing-flat-bar'
    if (page === 12 && name === 'brass flat bar - bfb 01') key = 'page12-bfb-01'
    if (page === 12 && name === 'brass flat bar - bfb 02') key = 'page12-bfb-02'
    if (page === 12 && name === 'brass flat bar - bfb 03') key = 'page12-bfb-03'
    if (!key) return product
    const version = key.startsWith('page7-')
      ? '2026-11-26-page7-measurement-crop'
      : '2026-11-16-final-source-assets'
    const photo = `/assets/source/accessories-march-2026/${key}-photo.png?v=${version}`
    const drawing = `/assets/source/accessories-march-2026/${key}-drawing.png?v=${version}`
    const display = key === 'page7-t-micro-seam'
      ? `/assets/source/accessories-march-2026/page7-t-micro-seam-display.png?v=${version}`
      : null
    const examplesOk = !display || (product.examples?.length === 1 && product.examples[0]?.image === display)
    if (product.photo === photo && product.drawing === drawing && examplesOk) return product
    changed = true
    const next = {
      ...product,
      photo,
      photoOriginal: product.photoOriginal ?? product.photo,
      sourcePhotoBackup: product.sourcePhotoBackup ?? product.photo,
      drawing,
      drawingOriginal: product.drawingOriginal ?? product.drawing,
      sourceDrawingBackup: product.sourceDrawingBackup ?? product.drawing,
      sourcePreserved: true,
    }
    if ((index === page7Start || index === page7Start + 1) && page !== 7) next.sourcePage = 7
    if (display && !examplesOk) {
      next.sourceExamplesBackup = product.sourceExamplesBackup ?? product.examples ?? []
      next.examples = [{ image: display, caption: 'Pemasangan T Micro-Seam', role: 'usage' }]
    }
    return next
  })
  return changed ? repaired : products
}

// The source PDF prints two separate Aluminum End Bend product cards on page 6:
// one 5mm card and one 8mm card. Older imports merged them as technical variants.
// Split that legacy shape back into two products while retaining the first ID and
// giving the second a stable thickness-specific ID.
function splitMarch2026EndBendProducts(products) {
  let changed = false
  const out = []
  for (const product of products) {
    if (product?.sourcePage !== 6 || normal(product.name) !== 'aluminum end bend') {
      out.push(product)
      continue
    }
    if (!product.variantTechnical || !Array.isArray(product.finishes) || product.finishes.length < 2) {
      const thickness = /thickness-8mm/i.test(String(product.id)) ||
        /^thickness\s*:\s*8mm\b/i.test(String(product.third ?? '')) ? '8mm' : '5mm'
      const drawing = `/assets/source/accessories-march-2026/aluminum-end-bend-${thickness}-drawing.png?v=2026-11-02-page6-drawings`
      const photo = `/assets/source/accessories-march-2026/aluminum-end-bend-${thickness}-photo.png?v=2026-11-03-page6-source-rows`
      const fixed = product.drawing === drawing && product.photo === photo ? product : {
        ...product,
        photo,
        photoOriginal: product.photoOriginal ?? product.photo,
        sourcePhotoBackup: product.sourcePhotoBackup ?? product.photo,
        drawing,
        drawingOriginal: product.drawingOriginal ?? product.drawing,
        sourceDrawingBackup: product.sourceDrawingBackup ?? product.drawing,
      }
      if (fixed !== product) changed = true
      out.push(fixed)
      continue
    }
    const { finishes, variants, photo: oldPhoto, drawing: oldDrawing, ...base } = product
    finishes.slice(0, 2).forEach((finish, index) => {
      const thickness = /5mm|8mm/i.exec(String(finish.name ?? ''))?.[0] ?? (index === 0 ? '5mm' : '8mm')
      out.push({
        ...base,
        id: index === 0 ? product.id : `${product.id}-thickness-${thickness}`,
        photo: `/assets/source/accessories-march-2026/aluminum-end-bend-${thickness}-photo.png?v=2026-11-03-page6-source-rows`,
        photoOriginal: finish.photoOriginal ?? null,
        drawing: `/assets/source/accessories-march-2026/aluminum-end-bend-${thickness}-drawing.png?v=2026-11-02-page6-drawings`,
        drawingOriginal: finish.drawingOriginal ?? null,
        sourceBox: finish.sourceBox ?? product.sourceBox ?? null,
        sourceDrawingBox: finish.sourceDrawingBox ?? product.sourceDrawingBox ?? null,
        subtitle: `Size : 9'5"`,
        third: `Thickness : ${thickness} / Carbon Crystal`,
        variantTechnical: false,
        finishes: undefined,
        variants: undefined,
        examples: [],
        supportStrip: index === 1 ? '/assets/source/accessories-march-2026/aluminum-end-bend-features.png?v=2026-11-02-page6-clean' : null,
        supportCaption: index === 1 ? 'Aluminum End Bend — original feature and bending guide' : null,
        sourceReferences: [],
      })
    })
    changed = true
  }
  return changed ? out : products
}

// Page 8's Flat Bar dimension crops were previously taken from a box that was
// tall enough to include the next row's caption.  The 80mm card therefore
// showed the size text as a clipped second line.  Replace only that known
// source drawing on load; keep the old asset as a recovery backup and never
// touch the product photo or any user-edited drawing from another source page.
function repairMarch2026FlatBarDrawings(products) {
  let changed = false
  const repaired = products.map(product => {
    if (Number(product?.sourcePage) !== 8 || normal(product.name) !== 'flat bar') return product
    const width = String(product.subtitle ?? '').match(/(20|25|30|80)\s*mm/i)?.[1]
    if (!width) return product
    const drawing = `/assets/source/accessories-march-2026/flat-bar-${width}mm-drawing.png?v=2026-11-24-page8-measurements-clean`
    const photo = `/assets/source/accessories-march-2026/flat-bar-${width}mm-photo.png?v=2026-11-03-page8-source-rows`
    if (product.drawing === drawing && product.photo === photo) return product
    changed = true
    return {
      ...product,
      photo,
      photoOriginal: product.photoOriginal ?? product.photo,
      sourcePhotoBackup: product.sourcePhotoBackup ?? product.photo,
      drawing,
      drawingOriginal: product.drawingOriginal ?? product.drawing,
      sourceDrawingBackup: product.sourceDrawingBackup ?? product.drawing,
    }
  })
  return changed ? repaired : products
}

// Page 9's previous saved records used a whole-row crop, so the cards showed
// neighbouring captions, drawings and the small reference pieces as if they
// were the product photo. Restore the three right-hand finish groups and the
// matching dimension sketches from the reviewed source rectangles.
function repairMarch2026Page9Profiles(products) {
  let changed = false
  const repaired = products.map(product => {
    if (product?.sourcePage !== 9) return product
    const name = normal(product.name)
    const size = String(product.subtitle ?? '')
    let key = null
    if (name === 't profile' && /10\s*mm\s*x\s*3000/i.test(size)) key = 't-profile-10mm'
    if (name === 'u channel profile' && /10\s*mm\s*x\s*3000/i.test(size)) key = 'u-channel-10mm'
    if (name === 'u channel profile' && /20\s*mm\s*x\s*3000/i.test(size)) key = 'u-channel-20mm'
    if (!key) return product
    const photo = `/assets/source/accessories-march-2026/page9-${key}-photo.png?v=2026-11-16-final-source-assets`
    const drawing = `/assets/source/accessories-march-2026/page9-${key}-drawing.png?v=2026-11-16-final-source-assets`
    const display = `/assets/source/accessories-march-2026/page9-${key}-display.png?v=2026-11-16-final-source-assets`
    const examplesOk = product.examples?.length === 1 && product.examples[0]?.image === display
    if (product.photo === photo && product.drawing === drawing && examplesOk) return product
    changed = true
    const next = {
      ...product,
      photo,
      photoOriginal: product.photoOriginal ?? product.photo,
      sourcePhotoBackup: product.sourcePhotoBackup ?? product.photo,
      drawing,
      drawingOriginal: product.drawingOriginal ?? product.drawing,
      sourceDrawingBackup: product.sourceDrawingBackup ?? product.drawing,
    }
    if (!examplesOk) {
      next.sourceExamplesBackup = product.sourceExamplesBackup ?? product.examples ?? []
      next.examples = [{ image: display, caption: `Gambar tambahan ${product.name || 'profile'}`, role: 'usage' }]
    }
    return next
  })
  return changed ? repaired : products
}

function repairMarch2026Page10Assets(products) {
  const version = '2026-11-16-final-source-assets'
  let changed = false
  const repaired = products.map(product => {
    if (Number(product?.sourcePage) !== 10 || normal(product?.name) !== 'l profile' || !/25\s*mm\s*x\s*3000/i.test(String(product?.subtitle ?? ''))) return product
    const photo = `/assets/source/accessories-march-2026/page10-l-profile-25mm-photo.png?v=${version}`
    const drawing = `/assets/source/accessories-march-2026/page10-l-profile-25mm-drawing.png?v=${version}`
    const display = `/assets/source/accessories-march-2026/page10-l-profile-25mm-display.png?v=${version}`
    const examplesOk = product.examples?.length === 1 && product.examples[0]?.image === display
    if (product.photo === photo && product.drawing === drawing && examplesOk) return product
    changed = true
    return {
      ...product,
      photo,
      photoOriginal: product.photoOriginal ?? product.photo,
      sourcePhotoBackup: product.sourcePhotoBackup ?? product.photo,
      drawing,
      drawingOriginal: product.drawingOriginal ?? product.drawing,
      sourceDrawingBackup: product.sourceDrawingBackup ?? product.drawing,
      sourceExamplesBackup: examplesOk ? product.sourceExamplesBackup : (product.sourceExamplesBackup ?? product.examples ?? []),
      examples: examplesOk ? product.examples : [{ image: display, caption: 'Gambar tambahan L Profile 25mm', role: 'usage' }],
      sourcePreserved: true,
    }
  })
  return changed ? repaired : products
}

// Existing Accessories imports may carry the old full-card dimension crops in
// IndexedDB. Replace only the unambiguous PVC source rows with the reviewed,
// dimension-only transparent drawings; retain the old pixels as a recovery copy.
function repairPvcMeasurementDrawings(products) {
  const nextIndex = { 2: 0, 3: 0 }
  let changed = false
  const repaired = products.map(product => {
    const page = Number(product?.sourcePage)
    if (![2, 3].includes(page)) return product
    const index = nextIndex[page]++
    const sourceIndex = page === 2 ? index : index + 4
    const source = PVC_SEED[sourceIndex]
    if (!source || normal(product.name) !== normal(source.name) || !source.drawing) return product
    const drawingChanged = product.drawing !== source.drawing
    const exceptionChanged = JSON.stringify(product.exceptions ?? null) !== JSON.stringify(source.exceptions ?? null)
    if (!drawingChanged && !exceptionChanged) return product
    changed = true
    return {
      ...product,
      drawing: drawingChanged ? source.drawing : product.drawing,
      drawingOriginal: drawingChanged && product.drawing ? (product.drawingOriginal ?? product.drawing) : product.drawingOriginal,
      sourceDrawingBackup: drawingChanged && product.drawing ? (product.sourceDrawingBackup ?? product.drawing) : product.sourceDrawingBackup,
      exceptions: source.exceptions,
    }
  })
  return changed ? repaired : products
}

const normal = value => String(value ?? '').trim().toLowerCase()
const thickness = product => /(?:thickness\s*:\s*)?(5mm|8mm)/i.exec(String(product?.third ?? ''))?.[1] ?? ''
const knownVariation = product => {
  if (![4, 5, 6].includes(product?.sourcePage)) return false
  const name = normal(product.name)
  return (product.sourcePage === 4 && (name === 'i profile' || name === 'end profile')) ||
    (product.sourcePage === 5 && name === 'corner profile')
}

const reviewedVariationPaths = (product, index) => {
  const page = Number(product?.sourcePage)
  if (![4, 5].includes(page)) return null
  const name = normal(product?.name)
  const variationKey = page === 4
    ? (name === 'i profile' ? 'i-profile' : name === 'end profile' ? 'end-profile' : null)
    : name === 'corner profile' ? 'corner' : null
  if (!variationKey) return null
  const mm = ['5mm', '8mm'][index]
  const prefix = page === 4 ? `page4-${variationKey}-${mm}` : `corner-${mm}`
  const version = page === 4 ? '2026-11-24-page4-variation-assets' : '2026-11-24-page5-variation-assets'
  return {
    photo: `/assets/source/accessories-march-2026/${prefix}-photo.png?v=${version}`,
    drawing: `/assets/source/accessories-march-2026/${prefix}-drawing.png?v=${version}`,
  }
}

// Repair the already-saved March 2026 catalogue without asking for another
// upload. This is deliberately source/page-specific: repeated names elsewhere
// may be real products and must not be merged by guesswork.
function repairMarch2026Variations(products) {
  const out = []
  let changed = false
  for (let i = 0; i < products.length; i++) {
    const current = products[i]
    if (current?.sourcePage === 6 && normal(current.name) === 'aluminum end bend features') {
      // The explanatory row belongs to Aluminum End Bend. Keep its main before /
      // after reference as one support band; never keep it as a product.
      const owner = [...out].reverse().find(p => p?.sourcePage === 6 && normal(p.name) === 'aluminum end bend')
      if (owner) {
        owner.supportStrip = current.photo || owner.supportStrip
        owner.supportCaption = 'Aluminum End Bend — original feature and bending guide'
        owner.sourceReferences = [
          ...(owner.sourceReferences ?? []),
          ...(current.drawing ? [{ image: current.drawing, role: 'source-reference', caption: 'Original feature explanation' }] : []),
        ]
      }
      changed = true
      continue
    }
    if (current.variantTechnical && knownVariation(current)) {
      const expected = ['5mm', '8mm']
      let finishes = (current.finishes ?? []).map((finish, index) => ({
        ...finish,
        name: expected[index] ?? finish.name,
        third: finish.third || `Thickness : ${expected[index] ?? ''} / Carbon Crystal`,
      }))
      // Re-imports may carry the old rendered row crop in each variation. The
      // reviewed source assets are the authoritative product-only rectangles;
      // restore them before pagination so every variation has the right photo
      // and complete dimension drawing.
      const reviewed = finishes.map((finish, index) => {
        const paths = reviewedVariationPaths(current, index)
        if (!paths) return finish
        const { photo, drawing } = paths
        if (finish.photo === photo && finish.drawing === drawing) return finish
        changed = true
        return {
          ...finish,
          photo,
          photoOriginal: finish.photoOriginal ?? finish.photo,
          sourcePhotoBackup: finish.sourcePhotoBackup ?? finish.photo,
          drawing,
          drawingOriginal: finish.drawingOriginal ?? finish.drawing,
          sourceDrawingBackup: finish.sourceDrawingBackup ?? finish.drawing,
          sourceRestoredFromPdf: true,
        }
      })
      finishes = reviewed
      // If an old reconcile duplicated the cleaned CORNER photo but retained
      // distinct source originals, restore those originals rather than showing
      // the same 8mm product for both thicknesses.
      if (current.sourcePage === 5 && finishes.length === 2 && finishes[0].photo === finishes[1].photo &&
          normal(current.name) === 'corner profile') {
        finishes = finishes.map((finish, index) => index === 0 ? {
          ...finish,
          photo: '/assets/source/accessories-march-2026/corner-5mm-photo.png',
          drawing: '/assets/source/accessories-march-2026/corner-5mm-drawing.png',
          sourceRestoredFromPdf: true,
        } : finish)
        changed = true
      }
      let examples = current.examples ?? []
      let supportStrip = current.supportStrip
      let sourceReferences = current.sourceReferences ?? []
      let sourceReferencesBackup = current.sourceReferencesBackup
      if (current.sourcePage === 5 && normal(current.name) === 'corner profile' && !supportStrip) {
        supportStrip = '/assets/source/accessories-march-2026/corner-support.png'
        changed = true
      }
      if (current.sourcePage === 6 && normal(current.name) === 'aluminum end bend') {
        const featureText = examples.find(example => example.caption === 'Feature explanation')
        const beforeAfter = examples.find(example => example.caption === 'Before bend / after bend')
        supportStrip ||= beforeAfter?.image
        if (featureText?.image && !sourceReferences.some(reference => reference.image === featureText.image)) {
          sourceReferences = [...sourceReferences, { image: featureText.image, role: 'source-reference', caption: 'Original feature explanation' }]
        }
        const cleaned = examples.filter(example => !['Feature explanation', 'Before bend / after bend'].includes(example.caption))
        if (cleaned.length !== examples.length) changed = true
        // The three finish photos belong to the two technical variations above,
        // not to the feature/support band. Keep only the original bend reference
        // in the support area so page 6 does not repeat and scatter product media.
        examples = []
        supportStrip = '/assets/source/accessories-march-2026/aluminum-end-bend-features.png?v=2026-11-02-page6-clean'
        sourceReferencesBackup = sourceReferences.length ? (current.sourceReferencesBackup ?? sourceReferences) : current.sourceReferencesBackup
        sourceReferences = []
        if (featureText || beforeAfter) {
          supportStrip = '/assets/source/accessories-march-2026/aluminum-end-bend-features.png?v=2026-11-02-page6-clean'
          sourceReferences = sourceReferences.filter(reference => reference.caption !== 'Original feature explanation')
        }
      }
      const fixed = {
        ...current,
        productShape: 'generic',
        subtitle: current.subtitle || `Size : 9'5"`,
        third: 'Thickness : 5mm / 8mm / Carbon Crystal',
        finishes,
        examples,
        supportStrip,
        supportCaption: current.sourcePage === 6
          ? 'Aluminum End Bend — original feature and bending guide'
          : current.sourcePage === 5 ? 'CORNER Profile — additional original profile reference' : current.supportCaption,
        sourceReferences,
        sourceReferencesBackup,
      }
      if (current.third !== fixed.third || current.subtitle !== fixed.subtitle ||
          finishes.some((finish, index) => finish.name !== current.finishes?.[index]?.name) ||
          current.supportStrip !== supportStrip || current.examples !== examples ||
          current.sourceReferences !== sourceReferences) changed = true
      out.push(fixed)
      continue
    }
    if (!knownVariation(current)) { out.push(current); continue }
    const next = products[i + 1]
    if (!next || !knownVariation(next) || next.sourcePage !== current.sourcePage || normal(next.name) !== normal(current.name)) {
      out.push(current)
      continue
    }
    const members = [current, next]
    const merged = {
      ...current,
      productShape: 'generic',
      variantTechnical: true,
      subtitle: current.subtitle || `Size : 9'5"`,
      third: `Thickness : ${members.map(thickness).filter(Boolean).join(' / ')} / Carbon Crystal`,
      photo: null,
      drawing: null,
      examples: current.sourcePage === 6 ? [] : current.examples,
      supportStrip: current.sourcePage === 6
        ? '/assets/source/accessories-march-2026/aluminum-end-bend-features.png?v=2026-11-02-page6-clean'
        : current.supportStrip,
      finishes: members.map((member, index) => ({
        ...(() => {
          const paths = reviewedVariationPaths(current, index)
          if (paths && (member.photo !== paths.photo || member.drawing !== paths.drawing)) changed = true
          return paths ? {
            photo: paths.photo,
            drawing: paths.drawing,
            photoOriginal: member.photoOriginal ?? member.photo,
            sourcePhotoBackup: member.sourcePhotoBackup ?? member.photo,
            drawingOriginal: member.drawingOriginal ?? member.drawing,
            sourceDrawingBackup: member.sourceDrawingBackup ?? member.drawing,
            sourceRestoredFromPdf: true,
          } : {}
        })(),
        id: `${current.id}-thickness-${thickness(member) || index + 1}`,
        name: thickness(member) || ['5mm', '8mm'][index] || `Variation ${index + 1}`,
        photo: reviewedVariationPaths(current, index)?.photo ?? member.photo ?? null,
        photoOriginal: reviewedVariationPaths(current, index)?.photo ? (member.photoOriginal ?? member.photo) : (member.photoOriginal ?? null),
        photoDisplayBackground: member.photoDisplayBackground,
        drawing: reviewedVariationPaths(current, index)?.drawing ?? member.drawing ?? null,
        drawingOriginal: reviewedVariationPaths(current, index)?.drawing ? (member.drawingOriginal ?? member.drawing) : (member.drawingOriginal ?? null),
        third: member.third ?? '',
        sourceBox: member.sourceBox ?? null,
        sourceDrawingBox: member.sourceDrawingBox ?? null,
      })),
    }
    out.push(merged)
    i++
    changed = true
  }
  const withMetadata = restoreMarch2026ProfileMetadata(out)
  return changed || withMetadata !== out ? withMetadata : products
}

const MARCH_PROFILE_META = {
  2: [
    ['H Profile', `Size : 9'5"`, 'PVC Marble'], ['T Profile', `Size : 9'5"`, 'PVC Marble'],
    ['END Profile', `Size : 9'5"`, 'PVC Marble'], ['W Profile', `Size : 9'5"`, 'PVC Marble'],
  ],
  3: [
    ['CORNER Profile', `Size : 9'5"`, 'PVC Marble'], ['L Profile', `Size : 9'5"`, 'PVC Marble'],
    ['L Profile', `Size : 9'5"`, 'PVC Marble'],
  ],
  4: [
    ['I Profile', `Size : 9'5"`, 'Thickness : 5mm / 8mm / Carbon Crystal'],
    ['END Profile', `Size : 9'5"`, 'Thickness : 5mm / 8mm / Carbon Crystal'],
  ],
  5: [['CORNER Profile', `Size : 9'5"`, 'Thickness : 5mm / 8mm / Carbon Crystal']],
  6: [
    ['Aluminum End Bend', `Size : 9'5"`, 'Thickness : 5mm / Carbon Crystal'],
    ['Aluminum End Bend', `Size : 9'5"`, 'Thickness : 8mm / Carbon Crystal'],
  ],
  7: [
    ['T Micro-Seam Aluminium Black', `Size : 9'5"`, 'Thickness : 8mm / Carbon Crystal'],
    ['H Micro-Seam Aluminium Silver', `Size : 9'5"`, 'Thickness : 8mm / Carbon Crystal'],
  ],
  8: [20, 25, 30, 80].map(width => ['Flat Bar', `Size : ${width}mm x 3000mm`, 'Thickness : 0.5mm']),
  9: [
    ['T Profile', 'Size : 10mm x 3000mm', 'Thickness : 0.5mm'],
    ['U CHANNEL Profile', 'Size : 10mm x 3000mm', 'Thickness : 10mm'],
    ['U CHANNEL Profile', 'Size : 20mm x 3000mm', 'Thickness : 10mm'],
  ],
  10: [10, 15, 25].map(width => ['L Profile', `Size : ${width}mm x 3000mm`, '']),
  11: [
    ['U CHANNEL Profile (B)', 'Size : 20mm x 3000mm', 'Thickness : 10mm'],
    ['U CHANNEL Profile (B)', 'Size : 10mm x 3000mm', 'Thickness : 10mm'],
    ['Wing Flat Bar', 'Size : 100mm x 3000mm', 'Thickness : 1mm'],
  ],
  12: [
    ['BRASS FLAT BAR - BFB 01', 'Size : 10mm x 3000mm', 'Thickness : 3mm'],
    ['BRASS FLAT BAR - BFB 02', 'Size : 5mm x 3000mm', 'Thickness : 5mm'],
    ['BRASS FLAT BAR - BFB 03', 'Size : 15mm x 3000mm', 'Thickness : 3mm'],
  ],
}

function restoreMarch2026ProfileMetadata(products) {
  const sequence = Object.entries(MARCH_PROFILE_META).flatMap(([page, rows]) =>
    rows.map(row => ({ page: Number(page), row })))
  // The old duplicate-name reconciliation could attach the right L Profile to
  // the wrong sourcePage. The complete 29-name sequence is stronger evidence
  // than that stale tag, and is unique to this reviewed PDF.
  for (let start = 0; start <= products.length - sequence.length; start++) {
    if (!sequence.every(({ row }, offset) => normal(products[start + offset]?.name) === normal(row[0]))) continue
    let changed = false
    const repaired = products.map((product, index) => {
      const source = sequence[index - start]
      if (!source) return product
      const [, subtitle, third] = source.row
      if (product.sourcePage === source.page && product.productShape === 'generic' &&
          product.subtitle === subtitle && product.third === third) return product
      changed = true
      return { ...product, sourcePage: source.page, productShape: 'generic', subtitle, third }
    })
    return changed ? repaired : products
  }

  // Fallback for a partially edited catalogue whose full source sequence is no
  // longer contiguous. This only fills records whose sourcePage/name pair still
  // has unambiguous source evidence.
  const seen = new Map()
  let changed = false
  const repaired = products.map(product => {
    const rows = MARCH_PROFILE_META[product?.sourcePage]
    if (!rows) return product
    const key = `${product.sourcePage}:${normal(product.name)}`
    const occurrence = seen.get(key) ?? 0
    seen.set(key, occurrence + 1)
    const metadata = rows.filter(row => normal(row[0]) === normal(product.name))[occurrence]
    if (!metadata) return product
    const [, subtitle, third] = metadata
    if (product.productShape === 'generic' && product.subtitle === subtitle && product.third === third) return product
    changed = true
    return { ...product, productShape: 'generic', subtitle, third }
  })
  return changed ? repaired : products
}
