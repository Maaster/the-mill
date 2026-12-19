// Fast offline lookup tool for the local Magic: The Gathering Comprehensive
// Rules (`docs/reference/MagicCompRules.txt`, issue #83).
//
// Usage:
//   node scripts/cr-lookup.mjs 603.3c
//   node scripts/cr-lookup.mjs 103.6
//   node scripts/cr-lookup.mjs --search "outside the game" [--limit 15]
//   node scripts/cr-lookup.mjs --glossary "Replacement Effect"
//   node scripts/cr-lookup.mjs --toc

import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_CR_PATH,
  loadCompRules,
  lookupGlossary,
  lookupRule,
  lookupRuleById,
  parseCompRulesText,
  searchRules,
} from '../server/comp-rules.mjs'

export {
  DEFAULT_CR_PATH,
  loadCompRules,
  lookupGlossary,
  lookupRule,
  lookupRuleById,
  parseCompRulesText,
  searchRules,
}

function runCli() {
  const argv = process.argv.slice(2)
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage:\n  node scripts/cr-lookup.mjs <rule-id>           (e.g. 603.3c, 103.6, 704)\n  node scripts/cr-lookup.mjs --search <phrase> [--limit N]\n  node scripts/cr-lookup.mjs --glossary <term>\n  node scripts/cr-lookup.mjs --toc')
    return
  }

  const allowedFlags = new Set(['--toc', '--search', '--glossary', '--limit', '--help', '-h'])
  const unknownFlag = argv.find((arg) => arg.startsWith('--') && !allowedFlags.has(arg))
  if (unknownFlag) {
    console.error(`Unknown option: ${unknownFlag}`)
    process.exitCode = 1
    return
  }
  if (argv[0] !== '--search' && argv.includes('--limit')) {
    console.error('Option --limit is only valid with --search.')
    process.exitCode = 1
    return
  }
  if (argv[0].startsWith('--') && !['--toc', '--search', '--glossary'].includes(argv[0])) {
    console.error(`Unknown option: ${argv[0]}`)
    process.exitCode = 1
    return
  }

  const idx = loadCompRules()
  if (argv[0] === '--toc') {
    if (idx.effectiveLine) console.log(`${idx.effectiveLine}\n`)
    for (const s of idx.sections) console.log(s.text)
    return
  }
  if (argv[0] === '--search') {
    const limitIdx = argv.indexOf('--limit')
    const limit = limitIdx !== -1 ? Math.max(1, Number(argv[limitIdx + 1]) || 15) : 15
    const queryParts = argv.slice(1).filter((_, i) => {
      const realIdx = i + 1
      return realIdx !== limitIdx && realIdx !== limitIdx + 1
    })
    const query = queryParts.join(' ')
    const hits = searchRules(query, { limit })
    if (hits.length === 0) {
      console.log(`No rules matched "${query}".`)
      process.exitCode = 1
      return
    }
    for (const h of hits) console.log(`${h.text}\n`)
    return
  }
  if (argv[0] === '--glossary') {
    const query = argv.slice(1).join(' ')
    const hits = lookupGlossary(query)
    if (hits.length === 0) {
      console.log(`No glossary entry matched "${query}".`)
      process.exitCode = 1
      return
    }
    for (const h of hits) console.log(`${h.term}\n  ${h.definition.replace(/\n/g, '\n  ')}\n`)
    return
  }
  const hits = lookupRule(argv[0])
  if (hits.length === 0) {
    console.log(`Rule "${argv[0]}" not found.`)
    process.exitCode = 1
    return
  }
  for (const h of hits) console.log(`${h.text}\n`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli()
}
