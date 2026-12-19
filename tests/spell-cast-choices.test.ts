import { countedTargetOf } from '../src/features/declared-ability-targets.ts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import {
  allowsUntargetedMode,
  modeSelection,
  repeatedModeIndexes,
  matchesTargetRequirements,
  costPartNeedsChoice,
  costPayments,
  divideAmountText,
  dividedX,
  matchesCostFilter,
} from '../src/features/spell-cast-choices.ts'

// The cast dialog's choices for split cards and modal spells (C.35, C.38):
// the client helpers, and that what they offer for real catalog cards is
// what the server accepts.

describe('cast dialog choices', () => {
  it('offers several modes only for Spree, Escalate and Entwine', () => {
    expect(modeSelection({})).toEqual({ inputType: 'radio', legend: 'Choose one mode' })
    expect(modeSelection({ tiered: true }).inputType).toBe('radio')
    expect(modeSelection({ spree: true }).inputType).toBe('checkbox')
    expect(modeSelection({ escalateCost: { generic: 1 } }).inputType).toBe('checkbox')
    // Entwine checks every mode, so its modes stay checkboxes.
    expect(modeSelection({ entwineCost: { generic: 2 } })).toEqual({ inputType: 'checkbox',
      legend: 'Choose one mode, or pay Entwine to choose all of them' })
  })

  it('allows no target only when some modes have targets and some do not', () => {
    const mixed = { modes: [{ label: 'Destroy', targetKind: 'permanent' as const }, { label: 'Token' }] }
    expect(allowsUntargetedMode(mixed, 'permanent')).toBe(true)
    expect(allowsUntargetedMode(mixed, undefined)).toBe(false)
    expect(allowsUntargetedMode({ modes: [{ label: 'A', targetKind: 'creature' as const }] }, 'creature')).toBe(false)
    expect(allowsUntargetedMode({ modes: [{ label: 'A' }, { label: 'B' }] }, 'creature')).toBe(false)
    expect(allowsUntargetedMode(undefined, 'creature')).toBe(false)
  })

  describe('with catalog cards', () => {
    const cards = new Map<string, any>()
    beforeAll(async () => {
      const SQL = await initSqlJs()
      const database = new SQL.Database()
      try {
        for (const name of ['Abrade', 'Selesnya Charm', 'Wax // Wane']) {
          const row = database.exec('SELECT name, type_line, mana_cost, cmc, oracle_text, card_faces FROM cards WHERE name = ? LIMIT 1',
            [name])[0].values[0]
          cards.set(name, { id: 'spell', name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]),
            cmc: Number(row[3]), oracle_text: String(row[4] ?? ''), card_faces: row[5] ? JSON.parse(String(row[5])) : [],
            keywords: [], ownerSeatId: 1, colors: [] })
        }
      } finally {
        database.close()
      }
    })

    const table = (spell: any) => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 3, blue: 0, black: 0, red: 3, green: 3, colorless: 3 } }))
      seats[0].handCards.push(structuredClone(spell))
      seats[1].battlefieldCards.push(
        { id: 'bear', name: 'Test Bear', type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 2, rotation: 0, colors: [], keywords: [] },
        { id: 'aura', name: 'Aura', type_line: 'Enchantment', ownerSeatId: 2, rotation: 0, colors: [], keywords: [] })
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }

    it('gives "choose one" modal spells a single mode, as the server requires', () => {
      for (const name of ['Abrade', 'Selesnya Charm']) {
        const spell = cards.get(name)
        const summary = getCardSpellSummary(spell)
        expect(summary.modes?.length, name).toBeGreaterThan(1)
        expect(modeSelection(summary).inputType, name).toBe('radio')
        const game = table(spell)
        expect(castSpell(game.seats, game.state, 1, 'spell', getCardSpellDefinition(spell), { targetCardId: 'bear' }, [],
          { modeIndexes: [0, 1] }).ok, name).toBe(false)
      }
    })

    it('offers "no target" for Selesnya Charm but not Abrade, and the server agrees', () => {
      const charm = cards.get('Selesnya Charm')
      const charmSummary = getCardSpellSummary(charm)
      expect(allowsUntargetedMode(charmSummary, charmSummary.targetKind)).toBe(true)
      const tokenMode = charmSummary.modes.findIndex((mode: any) => !mode.targetKind)
      const game = table(charm)
      const cast = castSpell(game.seats, game.state, 1, 'spell', getCardSpellDefinition(charm), {}, [], { modeIndexes: [tokenMode] })
      expect(cast.ok, cast.error).toBe(true)

      const abradeSummary = getCardSpellSummary(cards.get('Abrade'))
      expect(allowsUntargetedMode(abradeSummary, abradeSummary.targetKind)).toBe(false)
    })

    it('casts either split half with its own summary', () => {
      const waxWane = cards.get('Wax // Wane')
      const summary = getCardSpellSummary(waxWane)
      expect(summary.splitFaces.map((face: any) => face.name)).toEqual(['Wax', 'Wane'])
      for (const [half, target] of [[0, 'bear'], [1, 'aura']] as const) {
        // The dialog then shows the chosen half's own summary.
        expect(summary.splitFaces[half].targetKind).toBe(half === 0 ? 'creature' : 'permanent')
        const game = table(waxWane)
        const cast = castSpell(game.seats, game.state, 1, 'spell', getCardSpellDefinition(waxWane, half),
          { targetCardId: target }, [], { splitFaceIndex: half })
        expect(cast.ok, cast.error).toBe(true)
      }
    })
  })
})

describe('target count choices', () => {
  it('offers checkboxes for a mode count', () => {
    expect(modeSelection({ modeCount: { min: 2, max: 2 } })).toEqual({ inputType: 'checkbox', legend: 'Choose 2 modes' })
    expect(modeSelection({ modeCount: { min: 1, max: 2 } }).legend).toBe('Choose 1 to 2 modes')
    // CM1: "choose one" with a target per mode keeps radio buttons.
    expect(modeSelection({ modeCount: { min: 1, max: 1 } })).toEqual({ inputType: 'radio', legend: 'Choose one mode' })
  })

  it('offers a count for each mode when modes may repeat (CM2)', () => {
    expect(modeSelection({ modeCount: { min: 3, max: 3, repeat: true } })).toMatchObject({ inputType: 'number' })
    expect(modeSelection({ modeCount: { min: 0, max: 4, repeat: true } }).legend).toMatch(/^Choose up to 4 modes \(you may choose the same mode more than once/)
    expect(repeatedModeIndexes([2, 0, 1])).toEqual([0, 0, 2])
    expect(repeatedModeIndexes([0, 0, 0])).toEqual([])
    expect(repeatedModeIndexes([-1, Number.NaN, 1.5, 1])).toEqual([3])
  })

  it('reads a counted target from an ability', () => {
    const instructions = [{ type: 'effectProgram', targets: [{ cardId: 'targetCard', zone: 'graveyard',
      requireCreature: true, minTargets: 0, maxTargets: 3 }] }]
    expect(countedTargetOf({ instructions } as any)).toMatchObject({ count: { min: 0, max: 3 }, zone: 'graveyard',
      requirements: { requireCreature: true } })
    expect(countedTargetOf({ instructions: [{ type: 'effectProgram', targets: [{ cardId: 'targetCard' }] }] } as any)).toBeUndefined()
  })

  it('keeps obvious misses out of the list', () => {
    const bear = { type_line: 'Creature — Bear' }
    expect(matchesTargetRequirements(bear, 1, 1, { requireCreature: true, requireController: true })).toBe(true)
    expect(matchesTargetRequirements(bear, 2, 1, { requireController: true })).toBe(false)
    expect(matchesTargetRequirements(bear, 1, 1, { requireOpponentControlled: true })).toBe(false)
    expect(matchesTargetRequirements(bear, 1, 1, { requireArtifact: true })).toBe(false)
    expect(matchesTargetRequirements({ type_line: 'Basic Land — Forest' }, 1, 1, { requireNonlandPermanent: true })).toBe(false)
  })
})

describe('dividing an amount among targets (client helpers)', () => {
  it('describes divide amounts and computes announced X from shares', () => {
    expect(divideAmountText(3)).toBe('3')
    expect(divideAmountText('X')).toBe('X')
    expect(divideAmountText({ x: true, plus: 1 })).toBe('X plus 1')
    expect(dividedX(3, [2, 1])).toBeUndefined()
    expect(dividedX('X', [2, 1])).toBe(3)
    expect(dividedX({ x: true, plus: 1 }, [2, 1])).toBe(2)
  })

  it('tells the client when players count and what is divided', () => {
    const instructions = [{ type: 'effectProgram', targets: [{ cardId: 'targetCard', seatId: 'targetSeat',
      requireAnyDamageTarget: true, minTargets: 1, maxTargets: 3, divideAmount: 3 }] }]
    expect(countedTargetOf({ instructions } as any)).toMatchObject({ count: { min: 1, max: 3 }, players: true, divideAmount: 3 })
  })
})

describe('additional costs (cast dialog helpers)', () => {
  const bear = { type_line: 'Creature — Bear', colors: ['G'] }
  const ring = { type_line: 'Artifact', colors: [] }
  const legend = { type_line: 'Legendary Creature — Goblin Warrior', colors: ['R'] }

  it('narrows the cards that may pay a part', () => {
    expect(matchesCostFilter(bear, { types: ['Creature'] })).toBe(true)
    expect(matchesCostFilter(ring, { types: ['Creature'] })).toBe(false)
    expect(matchesCostFilter(ring, { anyOf: [{ types: ['Artifact'] }, { types: ['Creature'] }] })).toBe(true)
    expect(matchesCostFilter(legend, { creatureType: 'Goblin' })).toBe(true)
    expect(matchesCostFilter(bear, { types: ['Creature'], supertypes: ['Legendary'] })).toBe(false)
    expect(matchesCostFilter(bear, { hasColor: 'U' })).toBe(false)
    expect(matchesCostFilter(ring, { not: { types: ['Artifact'] } })).toBe(false)
    expect(matchesCostFilter(bear, undefined)).toBe(true)
  })

  it('collects one payment per part, in part order', () => {
    const parts = [{ kind: 'payLife', label: 'Pay 3 life', amount: 3 },
      { kind: 'sacrifice', label: 'Sacrifice a creature', count: 1, zone: 'battlefield' as const },
      { kind: 'discard', label: 'Discard a card at random', count: 1, zone: 'hand' as const, random: true }]
    expect(parts.map(costPartNeedsChoice)).toEqual([false, true, false])
    expect(costPayments(parts, (index) => [`card-${index}`])).toEqual([{ cardIds: [] }, { cardIds: ['card-1'] }, { cardIds: [] }])
  })
})
