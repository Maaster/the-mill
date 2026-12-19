import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  INCLUDED_COMMANDER_BANNED_CARDS,
  classifyPhase6Exclusion,
  parseCardCoverageCsv,
} from '../scripts/seed-card-coverage-ledger.mjs'

const LEDGER_PATH = resolve(process.cwd(), 'docs', 'card-coverage-ledger.csv')

const EXCLUDED_BANNED_CARDS = [
  // Dexterity
  'Chaos Orb',
  'Falling Star',
  // Ante
  'Amulet of Quoz',
  'Bronze Tablet',
  'Contract from Below',
  'Darkpact',
  'Demonic Attorney',
  'Jeweled Bird',
  'Rebirth',
  'Tempest Efreet',
  'Timmerian Fiends',
  // Conspiracies (representative set)
  'Advantageous Proclamation',
  'Backup Plan',
  'Double Stroke',
  'Power Play',
  'Worldknit',
  // Culturally offensive banned cards
  'Cleanse',
  'Crusade',
  'Imprison',
  'Invoke Prejudice',
  'Jihad',
  'Pradesh Gypsies',
  'Stone-Throwing Devils',
]

const SAMPLE_STICKERS_TICKETS = [
  '_____ Goblin',
  'Ambassador Blorpityblorpboop',
  'Ancestral Hot Dog Minotaur',
  'Ticket Turbotubes',
  'Ticketomaton',
]

const SAMPLE_ATTRACTIONS = [
  'Bounce Chamber',
  'Command Performance',
  'Ferris Wheel',
  'Myra the Magnificent',
  'Roller Coaster',
  'Step Right Up',
]

const SAMPLE_DRAFT = [
  'Aether Searcher',
  'Agent of Acquisitions',
  'Arcane Savant',
  'Cogwork Librarian',
  'Paliano, the High City',
  'Volatile Chimera',
]

const SAMPLE_PLANECHASE = [
  'Fractured Powerstone',
  'Ichor Elixir',
  'Missy',
  'Start the TARDIS',
  'Susan Foreman',
  'TARDIS',
]

const IN_SCOPE_PHASE6_CARDS = [
  // Pregame actions
  'Chancellor of the Annex',
  'Chancellor of the Dross',
  'Clara Oswald',
  'Devourer of Destiny',
  'Faceless One',
  'Gemstone Caverns',
  'Leyline of Sanctity',
  'Providence',
  'Sphinx of Foresight',
  'The Prismatic Piper',
  // Wish / Learn ("outside the game")
  'Burning Wish',
  'Coax from the Blind Eternities',
  'Cunning Wish',
  'Divide by Zero',
  'Fae of Wishes // Granted',
  'Living Wish',
  'Wish',
  // Duskmourn Room previously mis-tagged as ticket-counter card
  'Ticket Booth // Tunnel of Hate',
]

describe('Phase 6.1A card coverage ledger universe', () => {
  const rows = parseCardCoverageCsv(readFileSync(LEDGER_PATH, 'utf8'))
  const byName = new Map(rows.map((row) => [row.card_name, row]))

  it('tracks at least the 32,154 Phase 6 baseline names with >=31,980 full and >=27 intentionally-excluded', () => {
    const fullCount = rows.filter((row) => row.coverage_status === 'full').length
    const excludedCount = rows.filter((row) => row.coverage_status === 'intentionally-excluded').length
    expect(rows.length).toBeGreaterThanOrEqual(32154)
    expect(fullCount).toBeGreaterThanOrEqual(31980)
    expect(excludedCount).toBeGreaterThanOrEqual(27)
    // Feasible denominator never shrinks below Phase 6 baseline (31,980)
    expect(rows.length - excludedCount).toBeGreaterThanOrEqual(31980)
  })

  it('includes all 38 feasible Commander-banned power/subgame cards (plus newly unbanned Griselbrand and Sylvan Primordial)', () => {
    expect(INCLUDED_COMMANDER_BANNED_CARDS.size).toBe(38)
    for (const name of [...INCLUDED_COMMANDER_BANNED_CARDS, 'Griselbrand', 'Sylvan Primordial']) {
      expect(byName.has(name), `Expected "${name}" to be tracked in the ledger`).toBe(true)
      expect((byName.get(name) as any)?.coverage_status).not.toBe('intentionally-excluded')
    }
  })

  it('keeps dexterity, ante, subgame, Conspiracy, and culturally offensive banned cards absent', () => {
    for (const name of EXCLUDED_BANNED_CARDS) {
      expect(byName.has(name), `Expected "${name}" to remain excluded from the ledger`).toBe(false)
    }
  })

  it('marks Draft cards intentionally-excluded with reasons and Stickers/Tickets/Attractions/Planechase full', () => {
    for (const name of [...SAMPLE_STICKERS_TICKETS, ...SAMPLE_ATTRACTIONS, ...SAMPLE_PLANECHASE]) {
      const row: any = byName.get(name)
      expect(row, `Expected "${name}" in ledger`).toBeTruthy()
      expect(row?.coverage_status, `Expected "${name}" to be full`).toBe('full')
    }
    for (const name of [
      ...SAMPLE_DRAFT,
    ]) {
      const row: any = byName.get(name)
      expect(row, `Expected "${name}" in ledger`).toBeTruthy()
      expect(row?.coverage_status, `Expected "${name}" to be intentionally-excluded`).toBe('intentionally-excluded')
      expect(row?.exclusion_reason.trim().length, `Expected exclusion_reason on "${name}"`).toBeGreaterThan(0)
    }
    for (const row of rows) {
      if (row.coverage_status === 'intentionally-excluded') {
        expect(row.exclusion_reason.trim().length, `Missing exclusion_reason on "${row.card_name}"`).toBeGreaterThan(0)
      }
    }
  })

  it('keeps pregame-action, Wish/Learn, and Room cards in scope (not intentionally-excluded)', () => {
    for (const name of IN_SCOPE_PHASE6_CARDS) {
      const row: any = byName.get(name)
      expect(row, `Expected "${name}" in ledger`).toBeTruthy()
      expect(row?.coverage_status, `Expected "${name}" to stay in scope`).not.toBe('intentionally-excluded')
    }
  })

  it('treats Planechase cards as in-scope in exclusion classifier', () => {
    expect(classifyPhase6Exclusion({
      name: 'Jace, the Mind Sculptor',
      type_line: 'Legendary Planeswalker — Jace',
      oracle_text: '+2: Look at the top card of target player\'s library.',
      card_faces: [],
    })).toBeNull()
    expect(classifyPhase6Exclusion({
      name: 'Ichor Elixir',
      type_line: 'Artifact',
      oracle_text: 'If you would roll one or more planar dice, instead roll that many planar dice plus one and ignore one.',
      card_faces: [],
    })).toBeNull()
  })

  it('ensures every full card has empty exclusion_reason and valid existing test_evidence file paths', () => {
    const existedCache = new Map<string, boolean>()
    const exists = (relPath: string) => {
      let hit = existedCache.get(relPath)
      if (hit === undefined) {
        hit = existsSync(resolve(process.cwd(), relPath))
        existedCache.set(relPath, hit)
      }
      return hit
    }

    const errors: string[] = []
    for (const row of rows) {
      if (row.coverage_status !== 'full') continue
      if (row.exclusion_reason.trim().length > 0) {
        errors.push(`${row.card_name}: full row has non-empty exclusion_reason "${row.exclusion_reason}"`)
      }
      if (!row.test_evidence.trim()) {
        errors.push(`${row.card_name}: full row is missing test_evidence`)
        continue
      }
      const paths = row.test_evidence.match(/tests\/[A-Za-z0-9_./-]+/g) ?? []
      for (const rawPath of paths) {
        const clean = rawPath.replace(/[.,;:)]+$/, '')
        if (!exists(clean)) {
          errors.push(`${row.card_name}: missing test_evidence path "${clean}"`)
        }
      }
    }
    expect(errors).toEqual([])
  })
})
