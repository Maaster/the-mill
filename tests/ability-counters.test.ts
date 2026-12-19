import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { getStoredCardDefinition } from '../server/card-scripts/generated/index.mjs'
import { getCardActivatedAbilityDefinition, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { allowsStackKind, withDeclaredTargetPicker } from '../src/features/declared-ability-targets.ts'

// Countering activated and triggered abilities (rule 701.6b) and
// "counter target spell or ability" forms (Stifle, Disallow,
// Voidslime, Tale's End, Mirrorshell Crab), plus the client picker derived
// from a declared target.

const catalog = new Map<string, any>()
beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  try {
    for (const name of ['Stifle', 'Disallow', 'Voidslime', "Tale's End", 'Mirrorshell Crab']) {
      const row = database.exec('SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1',
        [name])[0].values[0]
      catalog.set(name, { name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]),
        cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [], keywords: [], colors: ['U'] })
    }
  } finally {
    database.close()
  }
})

const manaPool = () => ({ white: 5, blue: 5, black: 5, red: 5, green: 5, colorless: 5 })
function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: manaPool() }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  return { seats, state }
}
// An opponent's triggered or activated ability on the stack: "you gain 5 life".
const abilityOnStack = (kind: 'triggeredAbility' | 'activatedAbility', extra: Record<string, unknown> = {}) => ({
  id: `${kind}-1`, kind, controllerSeatId: 2, sourceCardId: 'opponent-source', label: 'Gain 5 life',
  cardSnapshot: { id: 'opponent-source', name: 'Opponent Source', type_line: 'Artifact' }, targets: [],
  instructions: [{ type: 'effectProgram', program: [{ op: 'gainLife', players: 'you', amount: 5 }] }], ...extra,
})
const spellOnStack = (typeLine: string) => ({
  id: 'spell-1', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2, sourceCardId: 'opponent-spell',
  cardSnapshot: { id: 'opponent-spell', name: 'Opponent Spell', type_line: typeLine, ownerSeatId: 2, colors: ['R'],
    keywords: [] }, instructions: [{ type: 'effectProgram', program: [{ op: 'gainLife', players: 'you', amount: 5 }] }],
  targets: [],
})
const withCard = (name: string, id: string) => ({ ...catalog.get(name), id, ownerSeatId: 1 })

describe('countering abilities', () => {
  it('Stifle counters a triggered ability: it leaves the stack and its effect never happens', () => {
    const { seats, state } = table()
    const stifle = withCard('Stifle', 'stifle')
    seats[0].handCards.push(stifle)
    state.stack.push(abilityOnStack('triggeredAbility'))
    expect(getStoredCardDefinition(stifle)).not.toBeNull()
    const cast = castSpell(seats, state, 1, stifle.id, getCardSpellDefinition(stifle), { stackObjectId: 'triggeredAbility-1' })
    expect(cast.ok, cast.error).toBe(true)
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(state.stack).toEqual([])
    expect(seats[1].lifeTotal).toBe(20)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['stifle'])
    // Nothing moved for the ability: its source card is not in any zone.
    expect(seats[1].graveyardCards).toEqual([])
  })

  it('Stifle can target an activated ability but not a spell', () => {
    const { seats, state } = table()
    const stifle = withCard('Stifle', 'stifle')
    seats[0].handCards.push(stifle)
    state.stack.push(spellOnStack('Instant'))
    expect(castSpell(seats, state, 1, stifle.id, getCardSpellDefinition(stifle), { stackObjectId: 'spell-1' }).ok).toBe(false)
    state.stack.push(abilityOnStack('activatedAbility'))
    expect(castSpell(seats, state, 1, stifle.id, getCardSpellDefinition(stifle), { stackObjectId: 'activatedAbility-1' }).ok)
      .toBe(true)
  })

  it('Disallow and Voidslime counter a spell or an ability', () => {
    for (const name of ['Disallow', 'Voidslime']) {
      for (const target of [spellOnStack('Sorcery'), abilityOnStack('triggeredAbility')]) {
        const { seats, state } = table()
        const counter = withCard(name, 'counter-card')
        seats[0].handCards.push(counter)
        state.stack.push(target)
        const cast = castSpell(seats, state, 1, counter.id, getCardSpellDefinition(counter), { stackObjectId: target.id })
        expect(cast.ok, `${name}: ${cast.error}`).toBe(true)
        expect(resolveTopOfStack(seats, state).ok).toBe(true)
        expect(state.stack, name).toEqual([])
        expect(seats[1].lifeTotal, name).toBe(20)
        // A countered spell goes to its owner's graveyard; an ability doesn't.
        expect(seats[1].graveyardCards.map((card: any) => card.id), name)
          .toEqual(target.kind === 'spell' ? ['opponent-spell'] : [])
      }
    }
  })

  it("Tale's End counters abilities and legendary spells, not other spells", () => {
    const talesEnd = withCard("Tale's End", 'tales-end')
    const legal = (stackObject: any) => {
      const { seats, state } = table()
      state.stack.push(stackObject)
      const [declared] = getCardSpellDefinition(talesEnd).instructions[0].targets
      return isLegalTarget(seats, state, { ...declared, stackObjectId: stackObject.id }, 1, talesEnd)
    }
    expect(legal(abilityOnStack('activatedAbility'))).toBe(true)
    expect(legal(abilityOnStack('triggeredAbility'))).toBe(true)
    expect(legal(spellOnStack('Legendary Creature — Human'))).toBe(true)
    expect(legal(spellOnStack('Creature — Human'))).toBe(false)
  })

  it('leaves an ability that cannot be countered on the stack', () => {
    const { seats, state } = table()
    const stifle = withCard('Stifle', 'stifle')
    seats[0].handCards.push(stifle)
    state.stack.push(abilityOnStack('triggeredAbility', { cantBeCountered: true }))
    expect(castSpell(seats, state, 1, stifle.id, getCardSpellDefinition(stifle), { stackObjectId: 'triggeredAbility-1' }).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack.map((item: any) => item.id)).toEqual(['triggeredAbility-1'])
  })

  it("Mirrorshell Crab's Channel counters an ability unless its controller pays {3}", () => {
    const { seats, state } = table()
    const crab = withCard('Mirrorshell Crab', 'crab')
    seats[0].handCards.push(crab)
    state.stack.push(abilityOnStack('activatedAbility'))
    const [ability] = getCardActivatedAbilityDefinition(crab).activatedAbilities
    expect(ability).toMatchObject({ activationZone: 'hand', discardSource: true })
    const activated = activateLandAbility(seats, state, 1, crab.id, 0, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, 'activatedAbility-1')
    expect(activated.ok, activated.error).toBe(true)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['crab'])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    // The ability's controller declines to pay.
    const pending = state.pendingKeywordChoice
    expect(pending?.decision?.type).toBe('payCost')
    expect(resolvePendingKeywordChoice(seats, state, pending.chooserSeatId, { value: 'decline' }).ok).toBe(true)
    expect(state.stack).toEqual([])
    expect(seats[1].lifeTotal).toBe(20)
  })

  it('gives the client the stack kinds a spell may target', () => {
    expect(getCardSpellSummary(withCard('Stifle', 'stifle'))).toMatchObject({ targetKind: 'spell',
      targetStackKinds: ['activatedAbility', 'triggeredAbility'] })
    expect(getCardSpellSummary(withCard('Disallow', 'disallow'))).toMatchObject({ targetKind: 'spell',
      targetStackKinds: ['spell', 'activatedAbility', 'triggeredAbility'] })
  })
})

describe('client picker for declared ability targets', () => {
  const ability = (target: Record<string, unknown>) => ({ kind: 'ruleSequence',
    instructions: [{ type: 'effectProgram', targets: [target], program: [] }] }) as any

  it('derives the picker from the declared target', () => {
    expect(withDeclaredTargetPicker(ability({ stackObjectId: 'targetStackObjectId', zone: 'stack',
      requireStackKinds: ['spell', 'activatedAbility'] }))).toMatchObject({ targetKind: 'stackObject',
      targetStackKinds: ['spell', 'activatedAbility'] })
    expect(withDeclaredTargetPicker(ability({ stackObjectId: 'targetStackObjectId', zone: 'stack',
      requireInstantOrSorcery: true }))).toMatchObject({ targetKind: 'stackObject', targetStackKinds: ['spell'],
      targetStackFilter: 'instantSorcery' })
    expect(withDeclaredTargetPicker(ability({ cardId: 'targetCard', seatId: 'targetSeat' }))).toMatchObject({ targetKind: 'any' })
    expect(withDeclaredTargetPicker(ability({ cardId: 'targetCard', seatId: 'targetSeat',
      requirePermanent: true, requirePlaneswalker: true }))).toMatchObject({ targetKind: 'playerOrPlaneswalker' })
    expect(withDeclaredTargetPicker(ability({ cardId: 'targetCard', seatId: 'targetSeat',
      requirePermanent: true, requirePlaneswalker: true, requireOpponent: true,
      requireOpponentControlled: true }))).toMatchObject({
      targetKind: 'playerOrPlaneswalker', targetController: 'opponent',
    })
    expect(withDeclaredTargetPicker(ability({ seatId: 'targetSeat', requireOpponent: true })))
      .toMatchObject({ targetKind: 'player', targetController: 'opponent' })
    expect(withDeclaredTargetPicker(ability({ cardId: 'targetCard', requireCreature: true, requireController: true })))
      .toMatchObject({ targetFilter: 'creature', targetController: 'controller' })
    expect(withDeclaredTargetPicker(ability({ cardId: 'targetCard', requireArtifact: true })))
      .toMatchObject({ targetFilter: 'artifact' })
    expect(withDeclaredTargetPicker(ability({ cardId: 'targetCard', requireEnchantment: true })))
      .toMatchObject({ targetFilter: 'anyPermanent' })
  })

  it('leaves legacy pickers, untargeted abilities and graveyard targets alone', () => {
    const legacy = { ...ability({ cardId: 'targetCard' }), targetKind: 'creature' }
    expect(withDeclaredTargetPicker(legacy)).toBe(legacy)
    const untargeted = { kind: 'ruleSequence', instructions: [{ type: 'effectProgram', program: [] }] } as any
    expect(withDeclaredTargetPicker(untargeted)).toBe(untargeted)
    const graveyard = ability({ cardId: 'targetCard', zone: 'graveyard' })
    expect(withDeclaredTargetPicker(graveyard)).toBe(graveyard)
  })

  it('offers only allowed stack kinds', () => {
    expect(allowsStackKind(undefined, 'spell')).toBe(true)
    expect(allowsStackKind(undefined, 'triggeredAbility')).toBe(false)
    expect(allowsStackKind(['activatedAbility', 'triggeredAbility'], 'spell')).toBe(false)
    expect(allowsStackKind(['activatedAbility', 'triggeredAbility'], 'triggeredAbility')).toBe(true)
  })
})
