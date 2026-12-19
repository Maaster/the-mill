// Batch records: one file per batch in docs/batches/, collected into the
// shared docs, so parallel batches never edit the same document.
//
// A batch file, docs/batches/YYYY-MM-DD-<code>-<slug>.md:
//
//   # 2026-11-20 — Phase 5, stage 3, batch AA1: AnimateAll with fixed values
//
//   ## Log
//   <progress-log entry: bullets>
//
//   ## Supported rules: <section heading>
//   <the supported-rules section text>
//
//   ## Manual game tests: <group heading>
//   - **Card.** What to do.
//       - Expected: what should happen.
//
// The Log section is required; the other two are optional. The generated
// regions (between the batches:start / batches:end markers) are:
//   docs/effect-engine-design.md  every Log, oldest first, at the end of the progress log;
//   docs/supported-rules.md       every Supported rules section, newest first, at the top;
//   docs/manual-game-tests.md     every manual test, numbered after the hand-written ones.
//
// Usage: node scripts/docs-batches.mjs [--check]
//   --check exits 1, writing nothing, when a region is out of date.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
export const BATCHES_DIR = 'docs/batches'
const START = '<!-- batches:start (generated from docs/batches/ by `npm run docs:batches`; edit those files, not this region) -->'
const END = '<!-- batches:end -->'
const FILE_NAME = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/

// The batch files, oldest first (by file name), parsed into their sections.
export function readBatches(root = projectRoot) {
  const dir = join(root, BATCHES_DIR)
  const files = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith('.md') && file !== 'README.md').sort() : []
  return files.map((file) => {
    if (!FILE_NAME.test(file)) throw new Error(`${BATCHES_DIR}/${file}: name it YYYY-MM-DD-<code>-<slug>.md (lower case)`)
    const text = readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n')
    const title = /^# (.+)\n/.exec(text)?.[1]
    if (!title) throw new Error(`${BATCHES_DIR}/${file}: the first line must be "# <title>"`)
    const sections = {}
    for (const part of text.split(/^## /m).slice(1)) {
      const [heading, ...body] = part.split('\n')
      const [kind, name] = heading.split(/:\s+(.*)/s)
      const key = { Log: 'log', 'Supported rules': 'rules', 'Manual game tests': 'manual' }[kind.trim()]
      if (!key) throw new Error(`${BATCHES_DIR}/${file}: unknown section "## ${heading}"`)
      if (key !== 'log' && !name) throw new Error(`${BATCHES_DIR}/${file}: "## ${kind}" needs a heading: "## ${kind}: <heading>"`)
      sections[key] = { heading: name?.trim(), body: body.join('\n').trim() }
    }
    if (!sections.log?.body) throw new Error(`${BATCHES_DIR}/${file}: a "## Log" section is required`)
    return { file, title, ...sections }
  })
}

function replaceRegion(document, path, content) {
  const start = document.indexOf(START)
  const end = document.indexOf(END)
  if (start < 0 || end < start) throw new Error(`${path}: the batches:start / batches:end markers are missing`)
  return `${document.slice(0, start + START.length)}\n${content ? `\n${content}\n` : ''}\n${document.slice(end)}`
}

// The highest item number outside the generated region.
function lastManualNumber(document) {
  const outside = document.slice(0, document.indexOf(START)) + document.slice(document.indexOf(END))
  return Math.max(0, ...[...outside.matchAll(/^(\d+)\. /gm)].map((match) => Number(match[1])))
}

// Each target document with its region regenerated.
export function renderBatchDocs(root = projectRoot, batches = readBatches(root)) {
  const read = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n')
  const log = batches.map((batch) => `### ${batch.title}\n\n${batch.log.body}`).join('\n\n')
  const rules = [...batches].reverse().filter((batch) => batch.rules)
    .map((batch) => `## ${batch.rules.heading}\n\n${batch.rules.body}`).join('\n\n')
  const manualPath = 'docs/manual-game-tests.md'
  const manualDocument = read(manualPath)
  let number = lastManualNumber(manualDocument)
  const manual = batches.filter((batch) => batch.manual).map((batch) => {
    const items = batch.manual.body.replace(/^- /gm, () => `${number += 1}. `)
    return `## ${batch.manual.heading}\n\n${items}`
  }).join('\n\n')
  return {
    'docs/effect-engine-design.md': replaceRegion(read('docs/effect-engine-design.md'), 'docs/effect-engine-design.md', log),
    'docs/supported-rules.md': replaceRegion(read('docs/supported-rules.md'), 'docs/supported-rules.md', rules),
    [manualPath]: replaceRegion(manualDocument, manualPath, manual),
  }
}

// The documents whose region is out of date.
export function staleBatchDocs(root = projectRoot) {
  const rendered = renderBatchDocs(root)
  return Object.keys(rendered).filter((path) =>
    readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n') !== rendered[path])
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.includes('--check')) {
    const stale = staleBatchDocs()
    if (stale.length) {
      console.error(`Out of date (run npm run docs:batches): ${stale.join(', ')}`)
      process.exit(1)
    }
  } else {
    for (const [path, text] of Object.entries(renderBatchDocs())) writeFileSync(join(projectRoot, path), text)
  }
}
