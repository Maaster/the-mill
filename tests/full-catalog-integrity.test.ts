import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadCatalogCards } from '../scripts/load-catalog-cards.mjs'
import { getOracleProfileHash } from '../server/card-rules/oracle-text-normalization.mjs'
import { STICKER_SHEET_BY_NAME } from '../server/engine/stickers.mjs'
import {
  getCardLandRulesDefinitions,
  getBattlefieldTriggeredAbilities,
} from '../server/card-rules.mjs'
import {
  createRulesRuntimeState,
  playBasicLand,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { getManaPayment } from '../server/rules-mana.mjs'

function createSeats() {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    handCards: [] as any[],
    handCount: 0,
    battlefieldCards: [] as any[],
    battlefieldCount: 0,
    graveyardCards: [] as any[],
    graveyardCount: 0,
    exileCards: [] as any[],
    exileCount: 0,
    mainDeck: [] as any[],
    deckCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }))
}

function createTurnState() {
  return {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 1,
    step: 'precombatMain',
    activeSeatId: 1,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
  }
}

function parseCsvFirstAndStatus(line: string): [string, string] | null {
  if (!line.trim()) return null
  const fields: string[] = []
  let i = 0
  while (i < line.length && fields.length < 4) {
    if (line[i] === '"') {
      i++
      let val = ''
      while (i < line.length) {
        if (line[i] === '"' && line[i + 1] === '"') { val += '"'; i += 2 }
        else if (line[i] === '"') { i++; break }
        else { val += line[i]; i++ }
      }
      fields.push(val)
      if (line[i] === ',') i++
    } else {
      const next = line.indexOf(',', i)
      if (next === -1) { fields.push(line.slice(i)); break }
      fields.push(line.slice(i, next))
      i = next + 1
    }
  }
  return fields.length >= 4 ? [fields[0], fields[3]] : null
}

function loadProductionStoredKeys(): Set<string> {
  const dir = join(process.cwd(), 'server', 'card-scripts', 'generated', 'data')
  const keys = new Set<string>()
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json') || file === 'tokens.json') continue
    const shard = JSON.parse(readFileSync(join(dir, file), 'utf8'))
    for (const key of Object.keys(shard)) keys.add(key)
  }
  return keys
}

function hasNonKeywordRulesText(card: any): boolean {
  const typeLine = String(card.type_line ?? '')
  if (/\bBasic\b.*\bLand\b/i.test(typeLine)) return false
  const oracle = (Array.isArray(card.card_faces) && card.card_faces.length > 0
    ? card.card_faces.map((f: any) => f.oracle_text ?? '').join('\n')
    : card.oracle_text ?? '').trim()
  const stripped = oracle.replace(/\([^()]*\)/g, '').trim()
  if (!stripped) return false
  const kwSet = new Set((card.keywords ?? []).map((k: string) => k.toLowerCase()))
  const nonKwLines = stripped.split(/\r?\n/).map((l: string) => l.trim()).filter((l: string) => {
    if (!l) return false
    const parts = l.split(/,\s*/).map((p: string) => p.trim().toLowerCase())
    return !parts.every((p: string) => kwSet.has(p) || kwSet.has(p.split(/\s+/)[0]))
  })
  return nonKwLines.length > 0
}

describe('production catalog integrity for full cards', () => {
  let catalogCards: any[] = []
  let byName = new Map<string, any>()

  beforeAll(async () => {
    catalogCards = await loadCatalogCards()
    byName = new Map<string, any>()
    for (const card of catalogCards) {
      if (!byName.has(card.name)) byName.set(card.name, card)
    }
  }, 30_000)

  it('resolves every non-vanilla full ledger card in generated/data without test fixtures', () => {
    const ledgerPath = join(process.cwd(), 'docs', 'card-coverage-ledger.csv')
    const fullNames = new Set<string>()
    for (const line of readFileSync(ledgerPath, 'utf8').split(/\r?\n/).slice(1)) {
      const parsed = parseCsvFirstAndStatus(line)
      if (parsed && parsed[1] === 'full') fullNames.add(parsed[0])
    }
    const storedKeys = loadProductionStoredKeys()

    const missing: string[] = []
    for (const name of fullNames) {
      const card = byName.get(name)
      if (!card) {
        missing.push(`${name} (missing from catalog)`)
        continue
      }
      if (/\bStickers\b/.test(String(card.type_line ?? ''))) {
        if (!STICKER_SHEET_BY_NAME.has(name)) {
          missing.push(`${name} (missing from STICKER_SHEET_BY_NAME)`)
        }
        continue
      }
      const key = `${card.name}\0${getOracleProfileHash(card)}`
      if (!storedKeys.has(key) && hasNonKeywordRulesText(card)) {
        missing.push(name)
      }
    }
    expect(missing).toEqual([])
  }, 30_000)

  it('plays real catalog Bojuka Bog, Crumbling Vestige, and Tournament Grounds', () => {

    const hydrateLand = (name: string, id: string) => {
      const card: any = { ...byName.get(name), id, ownerSeatId: 1, rotation: 0 }
      card.landRulesDefinitions = getCardLandRulesDefinitions(card)
      card.landRulesDefinition = card.landRulesDefinitions[0] ?? null
      return card
    }

    // Bojuka Bog: enters tapped, exiles target player's graveyard, taps for {B}.
    {
      const bog = hydrateLand('Bojuka Bog', 'bog-1')
      expect(bog.landRulesDefinition).toBeTruthy()
      const seats = createSeats()
      const state = createTurnState()
      seats[0].handCards.push(bog)
      seats[0].handCount = 1
      seats[1].graveyardCards.push({ id: 'gy-1', name: 'Grizzly Bears', type_line: 'Creature — Bear', ownerSeatId: 2 })
      seats[1].graveyardCount = 1

      const played = playBasicLand(seats, state, 1, 'bog-1')
      expect(played).toMatchObject({ ok: true, entersTapped: true })
      const enterEvent = {
        type: 'permanent-entered', seatId: 1, ownerSeatId: 1,
        cardId: 'bog-1', name: bog.name, typeLine: bog.type_line, enteredTapped: true,
      }
      const queued = queueTriggeredAbilities(seats, state, [enterEvent], getBattlefieldTriggeredAbilities(seats, [enterEvent], state))
      expect(queued).toBe(1)
      expect(state.pendingKeywordChoice).toBeTruthy()
      expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 2 })).toMatchObject({ ok: true })
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
      expect(seats[1].graveyardCards).toHaveLength(0)
      expect(seats[1].exileCards).toHaveLength(1)
    }

    // Crumbling Vestige: enters tapped, triggers any-color mana on enter (even untapped), taps for {C}.
    {
      const vestige = hydrateLand('Crumbling Vestige', 'vestige-1')
      expect(vestige.landRulesDefinition).toBeTruthy()
      const seats = createSeats()
      const state = createTurnState()
      seats[0].handCards.push(vestige)
      seats[0].handCount = 1

      const played = playBasicLand(seats, state, 1, 'vestige-1')
      expect(played).toMatchObject({ ok: true, entersTapped: true })
      const enterEvent = {
        type: 'permanent-entered', seatId: 1, ownerSeatId: 1,
        cardId: 'vestige-1', name: vestige.name, typeLine: vestige.type_line, enteredTapped: false,
      }
      const queued = queueTriggeredAbilities(seats, state, [enterEvent], getBattlefieldTriggeredAbilities(seats, [enterEvent], state))
      expect(queued).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities))
        .toMatchObject({ ok: true, pendingKeywordChoice: true })
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'green' })).toMatchObject({ ok: true })
      expect(seats[0].manaCounters.green).toBe(1)
    }

    // Tournament Grounds: taps for {C} unrestricted, or {R}/{W}/{B} restricted to Knight/Equipment.
    {
      const grounds = hydrateLand('Tournament Grounds', 'grounds-1')
      expect(grounds.landRulesDefinition).toBeTruthy()
      const seats = createSeats()
      const state = createTurnState()
      seats[0].battlefieldCards.push(grounds)

      const tappedColorless = tapBasicLandForMana(seats, state, 1, 'grounds-1', 'colorless')
      expect(tappedColorless).toMatchObject({ ok: true })
      expect(seats[0].manaCounters.colorless).toBe(1)

      grounds.rotation = 0
      const tappedRed = tapBasicLandForMana(seats, state, 1, 'grounds-1', 'red')
      expect(tappedRed).toMatchObject({ ok: true })
      expect(getManaPayment(seats[0], { red: 1 }, 'knight-or-equipment')).not.toBeNull()
      expect(getManaPayment(seats[0], { red: 1 }, null)).toBeNull()
    }
  })
})
