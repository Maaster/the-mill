import { compiled } from './support/compiled'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  cardHasRule,
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
} from '../server/card-rules.mjs'
import {
  activateLandAbility,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'

const assignedNames = [
  'Ebony Horse',
  'Galvanic Key',
  'Hematite Talisman',
  "Jandor's Saddlebags",
  'Lapis Lazuli Talisman',
  "Magewright's Stone",
  'Malachite Talisman',
  'Nacre Talisman',
  'Onyx Talisman',
  'Thousand-Year Elixir',
  'Voltaic Key',
]
let cards = new Map<string, any>()
let printings = new Map<string, Record<string, any>[]>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  try {
    const names = [...assignedNames, 'Island', 'Llanowar Elves']
      .map((name) => `'${name.replaceAll("'", "''")}'`).join(',')
    const rows = database.exec(`SELECT id,name,type_line,mana_cost,cmc,oracle_text,keywords,
      keyword_costs,keyword_values,card_faces,colors FROM cards WHERE name IN (${names}) ORDER BY name,id`)[0]?.values ?? []
    cards = new Map()
    printings = new Map()
    for (const row of rows as any[][]) {
      const [id, name, typeLine, manaCost, cmc, oracleText, keywords, keywordCosts,
        keywordValues, cardFaces, colors] = row
      const card = {
        id: String(id),
        name: String(name),
        type_line: String(typeLine ?? ''),
        mana_cost: String(manaCost ?? ''),
        cmc: Number(cmc ?? 0),
        oracle_text: String(oracleText ?? ''),
        keywords: JSON.parse(String(keywords ?? '[]')),
        keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
        keywordValues: JSON.parse(String(keywordValues ?? '{}')),
        card_faces: JSON.parse(String(cardFaces ?? '[]')),
        colors: JSON.parse(String(colors ?? '[]')),
      }
      const nameKey = card.name
      if (!cards.has(nameKey)) cards.set(nameKey, card)
      const namePrintings = printings.get(nameKey) ?? []
      namePrintings.push(card)
      printings.set(nameKey, namePrintings)
    }
  } finally {
    database.close()
  }
})

const seat = (id: number): any => ({
  id,
  resumeToken: `seat-${id}`,
  lifeTotal: 20,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 },
  battlefieldCards: [] as Record<string, any>[],
  handCards: [] as Record<string, any>[],
  graveyardCards: [] as Record<string, any>[],
  exileCards: [] as Record<string, any>[],
  mainDeck: [] as Record<string, any>[],
})
const turn = (): any => ({
  turnNumber: 1,
  activeSeatId: 1,
  prioritySeatId: 1,
  rulesEnabled: true,
  step: 'precombatMain',
  stack: [] as Record<string, any>[],
  continuousEffects: [] as Record<string, any>[],
  replacementEffects: [] as Record<string, any>[],
  attackers: [] as Record<string, any>[],
  blockers: [] as Record<string, any>[],
})
const permanent = (card: Record<string, any>, ownerSeatId: number, extra = {}): any => ({
  ...card,
  ownerSeatId,
  rotation: 0,
  ...extra,
})
// A blank creature: Llanowar Elves' catalog data without its name and rules
// text, so its own "{T}: Add {G}" (now an imported ability) does not apply.
function makeCreature(id: string, ownerSeatId: number, power = 1, overrides = {}): any {
  return permanent(cards.get('Llanowar Elves')!, ownerSeatId, {
    name: 'Test Creature',
    oracle_text: '',
    id,
    power: String(power),
    toughness: '2',
    ...overrides,
  })
}
function makeCreatureWithTapAbility(id: string, ownerSeatId: number, overrides = {}) {
  return makeCreature(id, ownerSeatId, 1, {
    temporaryActivatedAbilities: [{
      ability: {
        kind: 'ruleSequence',
        manaCost: { generic: 0 },
        tapCost: true,
        sacrificeSource: false,
        instructions: [compiled({
          type: 'addMana',
          seatId: 'controller',
          color: 'green',
          amount: 1,
        })],
      },
    }],
    ...overrides,
  })
}
function activate(seats: ReturnType<typeof seat>[], state: ReturnType<typeof turn>,
  sourceId: string, targetCardId?: string) {
  return activateLandAbility(seats, state, 1, sourceId, 0, targetCardId)
}

describe('Artifact removal and control: other removal and control', () => {
  it('audits every assigned profile and all local printings', () => {
    expect(assignedNames.every((name) => cards.has(name))).toBe(true)
    expect(cards.get('Galvanic Key')?.keywords).toContain('Flash')

    for (const name of assignedNames) {
      const card = cards.get(name)!
      const definition = getCardRuleDefinition(card)
      expect(definition, name).not.toBeNull()
      expect(printings.get(name)?.length, name).toBeGreaterThan(0)
      for (const printing of printings.get(name) ?? []) {
        expect(getCardRuleDefinition(printing), `${name} (${printing.id})`).toEqual(definition)
      }
      for (const ability of [
        ...(definition?.activatedAbilities ?? []),
        ...(definition?.triggeredAbilities ?? []),
      ]) {
        expect((ability.instructions ?? []).every(isValidRuleInstruction), name).toBe(true)
      }
    }
    for (const name of [
      'Ebony Horse',
      'Galvanic Key',
      "Jandor's Saddlebags",
      "Magewright's Stone",
      'Thousand-Year Elixir',
      'Voltaic Key',
    ]) {
      expect(getCardActivatedAbilityDefinition(cards.get(name)!)?.activatedAbilities.length, name)
        .toBeGreaterThan(0)
    }
    for (const name of [
      'Hematite Talisman',
      'Lapis Lazuli Talisman',
      'Malachite Talisman',
      'Nacre Talisman',
      'Onyx Talisman',
    ]) {
      expect(getCardRuleDefinition(cards.get(name)!)?.triggeredAbilities).toHaveLength(1)
    }
  })

  it.each([
    ['Galvanic Key', 'Voltaic Key'],
    ['Voltaic Key', 'Galvanic Key'],
  ])('%s pays its cost and untaps a target artifact', (sourceName, targetName) => {
    const controller = seat(1)
    const source = permanent(cards.get(sourceName)!, 1)
    const target = permanent(cards.get(targetName)!, 1, { rotation: 90 })
    controller.battlefieldCards.push(source, target)
    const state = turn()

    expect(activate([controller], state, source.id, target.id).ok).toBe(true)
    expect(source.rotation).toBe(90)
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(target.rotation).toBe(0)
  })

  it("untaps a creature with Jandor's Saddlebags", () => {
    const controller = seat(1)
    const saddlebags = permanent(cards.get("Jandor's Saddlebags")!, 1)
    const target = makeCreature('saddlebags-target', 1, 2, { rotation: 90 })
    controller.battlefieldCards.push(saddlebags, target)
    const state = turn()

    expect(activate([controller], state, saddlebags.id, target.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(target.rotation).toBe(0)
  })

  it("Magewright's Stone requires a creature with a tap-cost activated ability", () => {
    const controller = seat(1)
    const stone = permanent(cards.get("Magewright's Stone")!, 1)
    const noTapAbility = permanent({
      ...cards.get('Llanowar Elves')!,
      id: 'vanilla-creature',
      name: 'Vanilla Creature',
      type_line: 'Creature — Bear',
      oracle_text: '',
    }, 1, { power: '2', toughness: '2', rotation: 90 })
    const tapAbilityCreature = makeCreatureWithTapAbility(
      'tap-ability-creature', 1, { rotation: 90 },
    )
    controller.battlefieldCards.push(stone, noTapAbility, tapAbilityCreature)
    const state = turn()

    expect(activate([controller], state, stone.id, noTapAbility.id).ok).toBe(false)
    const activation = activate([controller], state, stone.id, tapAbilityCreature.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(tapAbilityCreature.rotation).toBe(0)
    expect(noTapAbility.rotation).toBe(90)
  })

  it("Magewright's Stone rechecks its target's tap-cost ability on resolution", () => {
    const controller = seat(1)
    const stone = permanent(cards.get("Magewright's Stone")!, 1)
    const target = makeCreatureWithTapAbility('temporary-tap-ability', 1, { rotation: 90 })
    controller.battlefieldCards.push(stone, target)
    const state = turn()

    expect(activate([controller], state, stone.id, target.id).ok).toBe(true)
    delete target.temporaryActivatedAbilities
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(target.rotation).toBe(90)
  })

  it('lets Thousand-Year Elixir creatures activate tap abilities as though they had haste', () => {
    const controller = seat(1)
    const elf = makeCreatureWithTapAbility(
      'summoning-sick-elf', 1, { enteredTurnNumber: 0 },
    )
    controller.battlefieldCards.push(elf)
    const state = turn()
    state.cardsEnteredOrChangedControlThisTurn = [elf.id]

    expect(activate([controller], state, elf.id).ok).toBe(false)
    const elixir = permanent(cards.get('Thousand-Year Elixir')!, 1)
    controller.battlefieldCards.push(elixir)
    expect(cardHasRule(elixir, 'creatureTapAbilitiesIgnoreSummoningSickness')).toBe(true)
    const activation = activate([controller], state, elf.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(elf.rotation).toBe(90)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(controller.manaCounters.green).toBe(1)
  })

  it('uses Thousand-Year Elixir to untap any target creature', () => {
    const controller = seat(1)
    const opponent = seat(2)
    const elixir = permanent(cards.get('Thousand-Year Elixir')!, 1)
    const target = makeCreature('opponent-creature', 2, 2, { rotation: 90 })
    controller.battlefieldCards.push(elixir)
    opponent.battlefieldCards.push(target)
    const state = turn()

    expect(activate([controller, opponent], state, elixir.id, target.id).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], state).ok).toBe(true)
    expect(target.rotation).toBe(0)
  })

  it.each([
    ['Hematite Talisman', 'red'],
    ['Lapis Lazuli Talisman', 'blue'],
    ['Malachite Talisman', 'green'],
    ['Nacre Talisman', 'white'],
    ['Onyx Talisman', 'black'],
  ])('%s triggers on a %s spell and untaps a permanent after payment', (name, color) => {
    const controller = seat(1)
    const caster = seat(2)
    const talisman = permanent(cards.get(name)!, 1)
    const target = permanent(cards.get('Island')!, 2, { rotation: 90 })
    controller.battlefieldCards.push(talisman)
    caster.battlefieldCards.push(target)
    const state = turn()
    const matchingEvent = {
      type: 'spell-cast',
      seatId: caster.id,
      spellType: 'Instant',
      spellColors: [color],
    }
    const mismatchingEvent = {
      ...matchingEvent,
      spellColors: [color === 'red' ? 'blue' : 'red'],
    }

    const mismatchingState = turn()
    const mismatchingTriggers = getBattlefieldTriggeredAbilities(
      [controller, caster], [mismatchingEvent], mismatchingState,
    )
    expect(queueTriggeredAbilities(
      [controller, caster], mismatchingState, [mismatchingEvent], mismatchingTriggers,
    )).toBe(0)
    const triggers = getBattlefieldTriggeredAbilities(
      [controller, caster], [matchingEvent], state,
    )
    expect(triggers).toHaveLength(1)
    expect(queueTriggeredAbilities([controller, caster], state, [matchingEvent], triggers)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice([controller, caster], state, controller.id, {
      value: target.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack([controller, caster], state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice([controller, caster], state, controller.id, {
      value: 'pay',
    }).ok).toBe(true)
    expect(target.rotation).toBe(0)
    expect(controller.manaCounters.colorless).toBe(17)
  })

  it('does not untap the Talisman trigger target when its controller declines payment', () => {
    const controller = seat(1)
    const caster = seat(2)
    const talisman = permanent(cards.get('Hematite Talisman')!, 1)
    const target = permanent(cards.get('Island')!, 2, { rotation: 90 })
    controller.battlefieldCards.push(talisman)
    caster.battlefieldCards.push(target)
    const state = turn()
    const event = {
      type: 'spell-cast',
      seatId: caster.id,
      spellType: 'Instant',
      spellColors: ['red'],
    }
    const triggers = getBattlefieldTriggeredAbilities([controller, caster], [event], state)

    expect(queueTriggeredAbilities([controller, caster], state, [event], triggers)).toBe(1)
    expect(resolvePendingKeywordChoice([controller, caster], state, controller.id, {
      value: target.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack([controller, caster], state).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([controller, caster], state, controller.id, {
      value: 'decline',
    }).ok).toBe(true)
    expect(target.rotation).toBe(90)
    expect(controller.manaCounters.colorless).toBe(20)
  })

  it('Ebony Horse untaps a friendly attacker and prevents damage to and from it', () => {
    const controller = seat(1)
    const opponent = seat(2)
    const horse = permanent(cards.get('Ebony Horse')!, 1)
    const attacker = makeCreature('horse-target', 1, 3, { rotation: 90 })
    const blocker = makeCreature('horse-blocker', 2, 2)
    controller.battlefieldCards.push(horse, attacker)
    opponent.battlefieldCards.push(blocker)
    const state = turn()
    state.step = 'declareBlockers'
    state.attackers.push({ cardId: attacker.id, defenderSeatId: opponent.id })
    state.blockers.push({ cardId: blocker.id, attackerId: attacker.id })

    expect(activate([controller, opponent], state, horse.id, attacker.id).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], state).ok).toBe(true)
    expect(attacker.rotation).toBe(0)
    state.step = 'combatDamage'
    expect(resolveCombatDamage([controller, opponent], state).ok).toBe(true)
    expect(attacker.damageMarked ?? 0).toBe(0)
    expect(blocker.damageMarked ?? 0).toBe(0)
  })

  it('Ebony Horse cannot target a creature that is not an attacking creature you control', () => {
    const controller = seat(1)
    const opponent = seat(2)
    const horse = permanent(cards.get('Ebony Horse')!, 1)
    const friendly = makeCreature('not-attacking', 1, 2)
    const enemy = makeCreature('enemy-attacker', 2, 2, { rotation: 90 })
    controller.battlefieldCards.push(horse, friendly)
    opponent.battlefieldCards.push(enemy)
    const state = turn()
    state.attackers.push({ cardId: enemy.id, defenderSeatId: controller.id })

    expect(activate([controller, opponent], state, horse.id, friendly.id).ok).toBe(false)
    expect(activate([controller, opponent], state, horse.id, enemy.id).ok).toBe(false)
  })
})
