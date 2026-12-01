// Teach this installation the catalogues it will be given.
//
//   node server/register-catalogues.mjs <folder-or-single.pdf> [--dry-run] [--force]
//
// For every PDF in the folder it: takes the document's fingerprint, reads it
// with the ordinary local readers, and records what came out. The result is
// app/data/catalogue-registry.json — after which those documents are
// recognised by their pages, under any filename, and can never again be filed
// under a family that merely shares a word with them.
//
// WHAT IS RECORDED IS WHAT HAPPENED, not what should have happened. A document
// no reader understood is registered with sourceProfile null and reported as
// such. A document whose products the readers could not place is registered
// with category null and reported. Writing a plausible guess into the register
// would be worse than leaving it out: a guess here becomes the thing every
// future upload is measured against.
//
// NEVER makes a paid request. The AI fallback is force-disabled below before
// the ingest module is loaded, so running this over a folder of large
// catalogues cannot cost anything, whatever the environment happens to have in
// it. That is not a precaution to remove later.

// Must happen before ./ingest.mjs is imported: hasCredentials() reads it.
delete process.env.CATALOGUE_ENABLE_AI_FALLBACK
delete process.env.GEMINI_API_KEY
delete process.env.GOOGLE_API_KEY

const { readdir, readFile } = await import('node:fs/promises')
const { join, basename, dirname } = await import('node:path')
const { fingerprintPdf } = await import('./catalogue-fingerprint.mjs')
const { loadRegistry, saveRegistry, upsertCatalogue, REGISTRY_PATH } = await import('./catalogue-registry.mjs')
const { ingestPdf, sourceProfileForCategory } = await import('./ingest.mjs')
const { suggestDestination, suggestedCatalogue } = await import('../src/lib/route.js')
const { PARENTS, parentLabel } = await import('../src/lib/categories/parents.js')

const folder = process.argv[2]
const dryRun = process.argv.includes('--dry-run')
const force = process.argv.includes('--force')
if (!folder) {
  console.error('Usage: node server/register-catalogues.mjs <folder-of-pdfs> [--dry-run] [--force]')
  process.exit(1)
}

/** "Light Stone Panel (October 2026).pdf" -> "October 2026", or null. */
const editionFromFilename = name => {
  const inside = name.match(/\(([^)]*)\)/g)?.map(s => s.slice(1, -1).trim()) ?? []
  const dated = inside.find(s => /\b(19|20)\d{2}\b/.test(s))
  return dated ? dated.replace(/\s+/g, ' ') : null
}

const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// A single PDF is accepted as well as a folder. Reading one large catalogue
// can take ten minutes or more, so being able to register them one at a time —
// and resume — is the difference between a job that finishes and a job that
// has to start over every time something interrupts it.
const single = folder.toLowerCase().endsWith('.pdf')
const root = single ? dirname(folder) : folder
const files = single
  ? [basename(folder)]
  : (await readdir(folder)).filter(n => n.toLowerCase().endsWith('.pdf')).sort()
if (!files.length) {
  console.error(`No PDFs in ${folder}`)
  process.exit(1)
}

let registry = await loadRegistry()
const rows = []

for (const name of files) {
  const path = join(root, name)
  process.stdout.write(`${name} … `)

  const fingerprint = await fingerprintPdf(path)
  const bytes = await readFile(path)

  // Registering a folder is slow — reading thirteen large catalogues takes
  // tens of minutes — so a document already registered is skipped. This
  // matters more than it looks: the first version of this tool saved once at
  // the end, and when the run was killed on the last and largest file, twelve
  // finished catalogues went with it. Use --force to re-read anyway.
  const already = registry.catalogues.find(c => c.sha256 === fingerprint.sha256)
  if (already && !force) {
    console.log(`already registered as ${already.id} (--force to re-read)`)
    rows.push({ name, entry: already, skipped: true })
    continue
  }

  let result
  try {
    result = await ingestPdf(bytes, () => {}, null, () => false, name, bytes.length)
  } catch (error) {
    console.log(`could not be read: ${error.message}`)
    rows.push({ name, error: error.message })
    continue
  }

  const all = result.products ?? []
  const products = all.filter(p => !p.isPage)
  const keptPages = all.filter(p => p.isPage)

  // The layout that read the pages is the only trustworthy statement of which
  // reader and which catalogue this document belongs to. Fall back to the
  // filename ONLY to label a document no layout claimed, and mark it unsure.
  const profiles = [...new Set(products.map(p => p.sourceProfile).filter(Boolean))]
  const categories = [...new Set(products.map(p => p.categoryFromSpec).filter(Boolean))]
  const byName = suggestedCatalogue(suggestDestination('', products.map(p => p.name), null, name), null)

  const category = categories[0] ?? (byName.confident ? byName.id : null)
  // Record the reader the import ACTUALLY used. ingestPdf reports it, which
  // beats reconstructing it from the products: the Wainscoting and Accessories
  // specs declare no `sourceProfile` of their own, so reconstruction returned
  // null for documents that were genuinely read with a profile forced — and a
  // register entry saying null takes that reader away on the next upload.
  const sourceProfile = result.sourceProfile
    ?? profiles[0]
    ?? (categories[0] ? sourceProfileForCategory(categories[0]) : null)
  const parent = PARENTS.find(p => p.id === category)
  const edition = editionFromFilename(name)
  const title = parent ? parent.title : basename(name, '.pdf')

  const entry = {
    id: category ? `${category}${edition ? '-' + slug(edition) : ''}` : slug(basename(name, '.pdf')),
    title: parent ? parentLabel(parent) : title,
    edition,
    category,
    sourceProfile,
    // How the two fields above were arrived at, so a surprising entry can be
    // argued with instead of merely trusted.
    decidedBy: categories.length ? 'the layout that read the pages'
      : byName.confident ? `the filename (${byName.why?.[0] ?? 'name match'}) — no layout claimed it`
      : 'nothing: neither a layout nor the filename identified this document',
    ...fingerprint,
    expect: {
      products: products.length,
      keptPages: keptPages.length,
      names: products.map(p => p.name),
    },
    registeredFrom: name,
    registeredAt: new Date().toISOString().slice(0, 10),
  }

  if (categories.length > 1) entry.note = `More than one layout claimed this document: ${categories.join(', ')}.`
  registry = upsertCatalogue(registry, entry)
  rows.push({ name, entry, products: products.length, keptPages: keptPages.length })
  console.log(`${products.length} product(s), ${keptPages.length} kept page(s) -> ` +
    `${category ?? 'UNPLACED'} / ${entry.sourceProfile ?? 'no reader'}`)

  // Write after every catalogue, not once at the end. Each entry costs minutes
  // of rendering; losing the lot to an interruption on the last file is not a
  // risk worth taking to save a few file writes.
  if (!dryRun) {
    registry.updated = new Date().toISOString().slice(0, 10)
    await saveRegistry(registry)
  }
}

console.log('')
const unplaced = rows.filter(r => r.entry && !r.entry.category)
const unread = rows.filter(r => r.entry && !r.entry.sourceProfile)
const failed = rows.filter(r => r.error)
console.log(`${rows.length - failed.length} catalogue(s) fingerprinted.`)
if (unread.length) console.log(`No deterministic reader: ${unread.map(r => r.name).join(', ')}`)
if (unplaced.length) console.log(`No catalogue could be established: ${unplaced.map(r => r.name).join(', ')}`)
if (failed.length) console.log(`Failed outright: ${failed.map(r => r.name).join(', ')}`)

if (dryRun) {
  console.log('\n--dry-run: nothing written.')
} else {
  registry.updated = new Date().toISOString().slice(0, 10)
  console.log(`\nWritten: ${await saveRegistry(registry)} (${registry.catalogues.length} registered)`)
}
