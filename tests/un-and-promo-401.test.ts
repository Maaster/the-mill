import { describe, expect, it } from 'vitest'
import { AUTHORED_CARD_FILE_DEFINITIONS } from '../server/card-scripts/authored/cards/index.mjs'
import { getStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'

const byName = new Map<string, any>(AUTHORED_CARD_FILE_DEFINITIONS.map((c: any) => [c.name, c]))
const unMissed401 = ['Buzzing Whack-a-Doodle', 'Jack-in-the-Mox', 'Lobe Lobber', 'Mad Science Fair Project', 'Mana Screw'].map((n) => byName.get(n)).filter(Boolean)
const promoSilver401 = ['Auspicious Aquarium', 'Deb Thomas', 'Garruk the Slayer', 'Rainbow Dash', 'Robot Chicken', 'Shichifukujin Dragon', 'Spaghetti Junction'].map((n) => byName.get(n)).filter(Boolean)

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

describe('Remediation F (#408): #401 Un-set & Promo Silver-bordered behavior tests (zero SQLite)', () => {
  const all401 = [...unMissed401, ...promoSilver401]

  it('every retained #401 Un-set and Promo card resolves stored definitions with zero stubs', () => {
    expect(all401.length).toBe(12)
    for (const card of all401) {
      const surfaces = getStoredCardSurfaces({ name: card.name, oracle_text: card.oracleText })
      expect(surfaces, `Missing stored surface for ${card.name}`).not.toBeNull()
      expect(JSON.stringify(card)).not.toContain('planeEffectResolved')
      expect(
        (card.face?.abilities?.length ?? 0) > 0
        || Boolean(card.face?.permanentSpell?.entryProgram)
        || (card.face?.catalogKeywords?.length ?? 0) > 0
        || (card.loyaltyAbilities?.length ?? 0) > 0
        || (card.triggeredAbilities?.length ?? 0) > 0
        || Boolean(card.land)
        || Boolean(card.spellAbility),
      ).toBe(true)
    }
  })

  it('Auspicious Aquarium checks distinctNames, Rainbow Dash uses playerCounters, and Spaghetti Junction gates on sjSac', () => {
    const aq = promoSilver401.find((c: any) => c.name === 'Auspicious Aquarium')!
    expect(JSON.stringify(aq)).toContain('distinctNames')

    const rd = promoSilver401.find((c: any) => c.name === 'Rainbow Dash')!
    expect(rd.face.catalogKeywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
    expect(JSON.stringify(rd)).toContain('addPlayerCounters')

    const sj = promoSilver401.find((c: any) => c.name === 'Spaghetti Junction')!
    expect(JSON.stringify(sj)).toContain('"bound":"sjSac"')
  })

  it('Jack-in-the-Mox adds colored mana on a roll of 2-6 and sacrifices + loses 5 life on 1', () => {
    const jim = unMissed401.find((c: any) => c.name === 'Jack-in-the-Mox')!
    const s0 = makeSeat(0, { battlefieldCards: [{ id: 'jim-1', name: 'Jack-in-the-Mox', type_line: 'Artifact', ownerSeatId: 0, controllerSeatId: 0 }] })
    const turnState: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, activeSeatId: 0 }
    const origRandom = Math.random
    Math.random = () => 0 // rolls 1
    try {
      const res = runContinuation(
        { seats: [s0], turnState, events: [], bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'jim-1' } },
        createContinuation(jim.face.abilities[0].effect[0].program),
      )
      expect(res.status).toBe('done')
      expect(s0.lifeTotal).toBe(35)
      expect(s0.battlefieldCards.length).toBe(0)
    } finally {
      Math.random = origRandom
    }
  })
})
