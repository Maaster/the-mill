import { describe, expect, it } from 'vitest'
import { AUTHORED_CARD_FILE_DEFINITIONS } from '../server/card-scripts/authored/cards/index.mjs'
import { getStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'

const WAVE2_NAMES = [
  'Box of Free-Range Goblins', 'Chittering Doom', 'Crow Storm', 'Fruitcake Elemental',
  'Ground Pounder', 'Hammer Helper', 'Hammer Jammer', 'Steel Squirrel', 'Time Out',
  'Willing Test Subject', 'As Luck Would Have It', 'Earl of Squirrel', 'Hydradoodle',
  'Clambassadors', 'Denied!', 'Elvish Impersonators', 'Goblin Tutor', 'Incoming!',
  'Infernal Spawn of Evil', 'Inhumaniac', 'Jumbo Imp', 'Mine, Mine, Mine!', 'Organ Harvest',
  'Paper Tiger', 'Poultrygeist', 'Rock Lobster', 'Scissors Lizard', 'Temp of the Damned',
  "Urza's Science Fair Project", 'Form of the Squirrel', 'Goblin Secret Agent', 'Mise',
  'Six-y Beast', 'The Fallen Apart', 'Togglodyte',
]
const byName = new Map<string, any>(AUTHORED_CARD_FILE_DEFINITIONS.map((c: any) => [c.name, c]))
const unUstHho = ['Box of Free-Range Goblins', 'Chittering Doom', 'Crow Storm', 'Fruitcake Elemental', 'Ground Pounder', 'Hammer Helper', 'Hammer Jammer', 'Steel Squirrel', 'Time Out', 'Willing Test Subject'].map((n) => byName.get(n)).filter(Boolean)
const allWave2 = WAVE2_NAMES.map((n) => byName.get(n)).filter(Boolean)

function makeSeat(id: number, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    resumeToken: `tok-${id}`,
    playerName: `Player ${id}`,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    landManaProvenance: [],
    mainDeck: [],
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    phasedOutPermanentGroups: [],
    ...overrides,
  }
}

describe('Remediation F (#408): Wave 2 Silver-bordered & Acorn behavior tests (zero SQLite)', () => {
  it('every retained Wave 2 card resolves stored definitions with zero empty non-vanilla shells and zero planeEffectResolved', () => {
    expect(allWave2.length).toBe(WAVE2_NAMES.length)
    for (const card of allWave2) {
      const surfaces = getStoredCardSurfaces({ name: card.name, oracle_text: card.oracleText })
      expect(surfaces, `Missing stored surface for ${card.name}`).not.toBeNull()
      const json = JSON.stringify(card)
      expect(json).not.toContain('planeEffectResolved')
      const faces = card.faces ?? (card.face ? [card.face] : [])
      expect(faces.length).toBeGreaterThan(0)
      for (const f of faces) {
        const hasBehavior = (f.abilities?.length ?? 0) > 0
          || Boolean(f.permanentSpell?.entryProgram)
          || Boolean(f.permanentSpell?.asEntersRollD6TwiceForPT)
          || (f.catalogKeywords?.length ?? 0) > 0
        expect(hasBehavior, `${card.name} has empty non-vanilla face`).toBe(true)
      }
    }
  })

  it('Hammer Jammer, Jumbo Imp, Hydradoodle, and Six-y Beast use entryProgram (avoiding 0/0 SBA death)', () => {
    for (const name of ['Hammer Jammer', 'Jumbo Imp', 'Hydradoodle', 'Six-y Beast']) {
      const card: any = allWave2.find((c: any) => c.name === name)
      expect(card, `Missing ${name}`).toBeDefined()
      expect(card!.face?.permanentSpell?.entryProgram, `${name} must use entryProgram`).toBeDefined()
    }
  })

  it('Time Out binds toRoll and places target creature beneath top X cards of owner library', () => {
    const timeOut = unUstHho.find((c: any) => c.name === 'Time Out')!
    const prog = timeOut.face.abilities[0].effect[0].program
    expect(JSON.stringify(prog)).toContain('"libraryDepth":{"boundNumber":"toRoll"}')
  })

  it('Crow Storm creates 1/2 blue Bird tokens with Flying when executed', () => {
    const crowStorm = unUstHho.find((c: any) => c.name === 'Crow Storm')!
    const s0 = makeSeat(0)
    const turnState: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, activeSeatId: 0 }
    const events: any[] = []
    const res = runContinuation(
      { seats: [s0], turnState, events, bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'cs-1' } },
      createContinuation(crowStorm.face.abilities[0].effect[0].program),
    )
    expect(res.status).toBe('done')
    expect(s0.battlefieldCards.length).toBe(1)
    expect(s0.battlefieldCards[0].name).toBe('Storm Crow')
    expect(s0.battlefieldCards[0].keywords).toContain('Flying')
  })
})
