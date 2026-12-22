import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { allStoredCardSurfaces, getStoredCardDefinition, getStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardRuleDefinition, getCardSpellDefinition, getCardSpellSummary, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { performStateBasedActions, validContinuousEffect } from '../server/rules-state.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority } from '../server/combat-rules.mjs'
import { answerProliferate } from './support/table-helpers'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'

const beeSting = {
  name: 'Bee Sting',
  type_line: 'Sorcery',
  mana_cost: '{3}{G}',
  oracle_text: 'Bee Sting deals 2 damage to any target.',
  card_faces: [],
}

const shock = {
  name: 'Shock',
  type_line: 'Instant',
  mana_cost: '{R}',
  oracle_text: 'Shock deals 2 damage to any target.',
  card_faces: [],
}

const midnightHaunting = {
  name: 'Midnight Haunting',
  type_line: 'Instant',
  mana_cost: '{2}{W}',
  oracle_text: 'Create two 1/1 white Spirit creature tokens with flying.',
  card_faces: [],
}

const bestialMenace = {
  name: 'Bestial Menace',
  type_line: 'Sorcery',
  mana_cost: '{3}{G}{G}',
  oracle_text: 'Create a 1/1 green Snake creature token, a 2/2 green Wolf creature token, and a 3/3 green Elephant creature token.',
  card_faces: [],
}

const fugue = {
  name: 'Fugue',
  type_line: 'Sorcery',
  mana_cost: '{3}{B}{B}',
  oracle_text: 'Target player discards three cards.',
  card_faces: [],
}

const goblinLore = {
  name: 'Goblin Lore',
  type_line: 'Sorcery',
  mana_cost: '{1}{R}',
  oracle_text: 'Draw four cards, then discard three cards at random.',
  card_faces: [],
}

const courageInCrisis = {
  name: 'Courage in Crisis',
  type_line: 'Sorcery',
  mana_cost: '{1}{G}',
  oracle_text: 'Put a +1/+1 counter on target creature, then proliferate. (Choose any number of permanents and/or players, then give each another counter of each kind already there.)',
  card_faces: [],
}

const witsEnd = {
  name: "Wit's End",
  type_line: 'Sorcery',
  mana_cost: '{2}{B}{B}',
  oracle_text: 'Target player discards their hand.',
  card_faces: [],
}

const heroesReunion = {
  name: "Heroes' Reunion",
  type_line: 'Instant',
  mana_cost: '{G}{W}',
  oracle_text: 'Target player gains 7 life.',
  card_faces: [],
}

const ancestralRecall = {
  name: 'Ancestral Recall',
  type_line: 'Instant',
  mana_cost: '{U}',
  oracle_text: 'Target player draws three cards.',
  card_faces: [],
}

const glimpseTheUnthinkable = {
  name: 'Glimpse the Unthinkable',
  type_line: 'Sorcery',
  mana_cost: '{U}{B}',
  oracle_text: 'Target player mills ten cards.',
  card_faces: [],
}

const timeStretch = {
  name: 'Time Stretch',
  type_line: 'Sorcery',
  mana_cost: '{8}{U}{U}',
  oracle_text: 'Target player takes two extra turns after this one.',
  card_faces: [],
}

const aetherize = {
  name: 'Aetherize', type_line: 'Instant', mana_cost: '{3}{U}',
  oracle_text: "Return all attacking creatures to their owner's hand.", card_faces: [],
}

const evacuation = {
  name: 'Evacuation', type_line: 'Instant', mana_cost: '{3}{U}{U}',
  oracle_text: "Return all creatures to their owners' hands.", card_faces: [],
}

const strengthOfThePack = {
  name: 'Strength of the Pack',
  type_line: 'Sorcery',
  mana_cost: '{4}{G}{G}',
  oracle_text: 'Put two +1/+1 counters on each creature you control.',
  card_faces: [],
}

const aimHigh = {
  name: 'Aim High',
  type_line: 'Instant',
  mana_cost: '{1}{G}',
  oracle_text: 'Untap target creature. It gets +2/+2 and gains reach until end of turn.',
  card_faces: [],
}

const actOfTreason = {
  name: 'Act of Treason',
  type_line: 'Sorcery',
  mana_cost: '{2}{R}',
  oracle_text: 'Gain control of target creature until end of turn. Untap that creature. It gains haste until end of turn. (It can attack and {T} this turn.)',
  card_faces: [],
}

const jukaiNaturalist = {
  name: 'Jukai Naturalist',
  type_line: 'Enchantment Creature — Human Monk',
  mana_cost: '{G}{W}',
  oracle_text: 'Lifelink\nEnchantment spells you cast cost {1} less to cast.',
  card_faces: [],
}

describe('Stored card spell runtime behavior (part 3)', () => {
  it('fires an imported self-becomes-blocked trigger once with multiple blockers', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Deeproot Warrior'])[0]?.values[0]
    if (!row) throw new Error('Missing catalog card: Deeproot Warrior')
    const warrior = {
      id: 'deeproot-warrior', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0,
    }
    database.close()

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    const blocker = { id: 'blocker', name: 'Blocker', type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId: 2, colors: [], keywords: [], rotation: 0 }
    const secondBlocker = { ...blocker, id: 'second-blocker' }
    seats[0].battlefieldCards.push(warrior)
    seats[1].battlefieldCards.push(blocker, secondBlocker)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2,
      step: 'declareBlockers', activeSeatId: 1, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [],
      attackers: [{ cardId: warrior.id, defenderSeatId: 2 }], blockers: [] }

    expect(declareBlocker(seats, state, 2, blocker.id, warrior.id)).toEqual({ ok: true })
    expect(declareBlocker(seats, state, 2, secondBlocker.id, warrior.id)).toEqual({ ok: true })
    const firstPass = passPriority(seats, state, 2, getBattlefieldTriggeredAbilities)
    const advanced = passPriority(seats, firstPass.turnState, 1, getBattlefieldTriggeredAbilities)
    expect(advanced).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(advanced.turnState.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, advanced.turnState).ok).toBe(true)
    expect(deriveCardCharacteristics(warrior, advanced.turnState.continuousEffects, seats, advanced.turnState))
      .toMatchObject({ power: 3, toughness: 3 })
  })

  it('checks an imported trigger\'s "if" condition when it fires and when it resolves', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`, [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    }
    const elder = catalogCard('Lagonna-Band Elder', 'elder')
    const berserker = catalogCard('Keldon Berserker', 'berserker')
    database.close()
    const enchantment = { id: 'aura', name: 'Test Enchantment', type_line: 'Enchantment', ownerSeatId: 1, rotation: 0,
      colors: [], keywords: [], oracle_text: '' }
    const table = (cards: any[]): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
      seats[0].battlefieldCards.push(...structuredClone(cards))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }
    const fire = (seats: any[], state: any, events: Record<string, unknown>[]) =>
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)
    const entered = { type: 'permanent-entered', cardId: 'elder', seatId: 1, scryfallUri: 'test' }

    // Lagonna-Band Elder: "if you control an enchantment, you gain 3 life".
    const without = table([elder])
    expect(fire(without.seats, without.state, [entered])).toBe(0)
    const withEnchantment = table([elder, enchantment])
    expect(fire(withEnchantment.seats, withEnchantment.state, [entered])).toBe(1)
    expect(resolveTopOfStack(withEnchantment.seats, withEnchantment.state).ok).toBe(true)
    expect(withEnchantment.seats[0].lifeTotal).toBe(23)
    // The condition is checked again on resolution: the enchantment left.
    const gone = table([elder, enchantment])
    expect(fire(gone.seats, gone.state, [entered])).toBe(1)
    gone.seats[0].battlefieldCards = gone.seats[0].battlefieldCards.filter((card: any) => card.id !== 'aura')
    expect(resolveTopOfStack(gone.seats, gone.state).ok).toBe(true)
    expect(gone.seats[0].lifeTotal).toBe(20)

    // Keldon Berserker: "if you control no untapped lands".
    const attack = { type: 'creature-attacks', cardId: 'berserker', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }
    const land = (rotation: number): any => ({ id: 'land', name: 'Mountain', type_line: 'Basic Land — Mountain', ownerSeatId: 1,
      rotation, colors: [], keywords: [], oracle_text: '' })
    const untapped = table([berserker, land(0)])
    expect(fire(untapped.seats, untapped.state, [attack])).toBe(0)
    const tapped = table([berserker, land(90)])
    expect(fire(tapped.seats, tapped.state, [attack])).toBe(1)
    expect(resolveTopOfStack(tapped.seats, tapped.state).ok).toBe(true)
    expect(deriveCardCharacteristics(tapped.seats[0].battlefieldCards[0], tapped.state.continuousEffects,
      tapped.seats, tapped.state)).toMatchObject({ power: 5 })
  })

  it('fires imported dies, attacks, upkeep, and optional triggers', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`, [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    }
    const shieldmate = catalogCard('Beskir Shieldmate', 'shieldmate')
    const feralProwler = catalogCard('Feral Prowler', 'feral-prowler')
    const cockroaches = catalogCard('Endless Cockroaches', 'cockroaches')
    const veteran = catalogCard('Benalish Veteran', 'veteran')
    const ferventCharge = catalogCard('Fervent Charge', 'fervent-charge')
    const agents = catalogCard('Agents of S.H.I.E.L.D.', 'agents')
    const bear = catalogCard('Grizzly Bears', 'bear')
    const bard = catalogCard('Bard, Heir of Girion', 'bard')
    const heritage = catalogCard("Duelist's Heritage", 'heritage')
    const djinn = catalogCard('Benthic Djinn', 'djinn')
    const mantra = catalogCard("Ajani's Mantra", 'mantra')
    const drawnCard = catalogCard('Plains', 'drawn-plains')
    database.close()
    const table = (): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))

      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }
    const fire = (seats: any[], state: any, events: Record<string, unknown>[]) =>
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)

    // Beskir Shieldmate dies (a real destroy): its trigger fires from the graveyard.
    const dies = table()
    dies.seats[0].battlefieldCards.push(structuredClone(shieldmate))
    const events: Record<string, unknown>[] = []
    expect(executeRuleInstruction(dies.seats, dies.state, { id: 'kill', kind: 'spell', controllerSeatId: 2,
      sourceCardId: 'kill-source', instructions: [], targets: [] },
    { type: 'effectProgram', program: [{ op: 'destroy', objects: { card: 'shieldmate' } }] }, events)).toBeNull()
    expect(dies.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['shieldmate'])
    expect(fire(dies.seats, dies.state, events)).toBe(1)
    expect(resolveTopOfStack(dies.seats, dies.state).ok).toBe(true)
    expect(dies.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Human Warrior'])

    // Feral Prowler's trigger draws for its last controller, not its owner.
    const stolenProwler = structuredClone(feralProwler)
    const controllerDraw = table()
    controllerDraw.seats[1].battlefieldCards.push(stolenProwler)
    controllerDraw.seats[1].mainDeck.push({ ...structuredClone(drawnCard), id: 'controller-draw',
      ownerSeatId: 2 })
    const prowlerEvents: Record<string, unknown>[] = []
    expect(getStoredCardDefinition(stolenProwler)).not.toBeNull()
    expect(executeRuleInstruction(controllerDraw.seats, controllerDraw.state,
      { id: 'kill-prowler', kind: 'spell', controllerSeatId: 1, sourceCardId: 'kill-source',
        instructions: [], targets: [] },
      { type: 'effectProgram', program: [{ op: 'destroy', objects: { card: stolenProwler.id } }] },
      prowlerEvents)).toBeNull()
    expect(controllerDraw.seats[0].graveyardCards.map((card: any) => card.id)).toContain(stolenProwler.id)
    expect(queueTriggeredAbilities(controllerDraw.seats, controllerDraw.state, prowlerEvents,
      getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(controllerDraw.seats, controllerDraw.state).ok).toBe(true)
    expect(controllerDraw.seats[0].handCards).toEqual([])
    expect(controllerDraw.seats[1].handCards.map((card: any) => card.id)).toEqual(['controller-draw'])

    // Endless Cockroaches returns itself from the graveyard to its owner's hand.
    const returnsToHand = table()
    returnsToHand.seats[0].battlefieldCards.push(structuredClone(cockroaches))
    const returnEvents: Record<string, unknown>[] = []
    expect(getStoredCardDefinition(cockroaches)).not.toBeNull()
    expect(executeRuleInstruction(returnsToHand.seats, returnsToHand.state,
      { id: 'kill-cockroaches', kind: 'spell', controllerSeatId: 2,
        sourceCardId: 'kill-source', instructions: [], targets: [] },
      { type: 'effectProgram', program: [{ op: 'destroy', objects: { card: 'cockroaches' } }] },
      returnEvents)).toBeNull()
    expect(returnsToHand.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['cockroaches'])
    expect(fire(returnsToHand.seats, returnsToHand.state, returnEvents)).toBe(1)
    expect(resolveTopOfStack(returnsToHand.seats, returnsToHand.state).ok).toBe(true)
    expect(returnsToHand.seats[0].handCards.map((card: any) => card.id)).toContain('cockroaches')
    expect(returnsToHand.seats[0].graveyardCards).toEqual([])

    // Benalish Veteran attacks: it gets +1/+1.
    const attacks = table()
    attacks.seats[0].battlefieldCards.push(structuredClone(veteran))
    expect(fire(attacks.seats, attacks.state, [{ type: 'creature-attacks', cardId: 'veteran', seatId: 1,
      defenderSeatId: 2, targetSeatId: 2 }])).toBe(1)
    expect(resolveTopOfStack(attacks.seats, attacks.state).ok).toBe(true)
    expect(deriveCardCharacteristics(attacks.seats[0].battlefieldCards[0], attacks.state.continuousEffects,
      attacks.seats, attacks.state)).toMatchObject({ power: 3, toughness: 3 })

    // Fervent Charge triggers for another creature you control, not an opponent's.
    const alliedAttack = table()
    alliedAttack.seats[0].battlefieldCards.push(structuredClone(ferventCharge), structuredClone(bear))
    expect(fire(alliedAttack.seats, alliedAttack.state, [{ type: 'creature-attacks', cardId: 'bear', seatId: 1,
      defenderSeatId: 2, targetSeatId: 2 }])).toBe(1)
    expect(resolveTopOfStack(alliedAttack.seats, alliedAttack.state).ok).toBe(true)
    expect(deriveCardCharacteristics(alliedAttack.seats[0].battlefieldCards[1], alliedAttack.state.continuousEffects,
      alliedAttack.seats, alliedAttack.state)).toMatchObject({ power: 4, toughness: 4 })
    const opponentAttack = table()
    opponentAttack.seats[0].battlefieldCards.push(structuredClone(ferventCharge))
    opponentAttack.seats[1].battlefieldCards.push({ ...structuredClone(bear), id: 'opponent-bear', ownerSeatId: 2 })
    expect(fire(opponentAttack.seats, opponentAttack.state, [{ type: 'creature-attacks',
      cardId: 'opponent-bear', seatId: 2, defenderSeatId: 1, targetSeatId: 1 }])).toBe(0)

    // Agents of S.H.I.E.L.D. requires the distinct solo-attacker event.
    const notAlone = table()
    notAlone.seats[0].battlefieldCards.push(structuredClone(agents), structuredClone(bear))
    expect(fire(notAlone.seats, notAlone.state, [{ type: 'creature-attacks', cardId: 'bear', seatId: 1,
      defenderSeatId: 2, targetSeatId: 2, attackCount: 2 }])).toBe(0)
    const alone = table()
    alone.seats[0].battlefieldCards.push(structuredClone(agents), structuredClone(bear))
    expect(fire(alone.seats, alone.state, [
      { type: 'creature-attacks', cardId: 'bear', seatId: 1, defenderSeatId: 2, targetSeatId: 2, attackCount: 1 },
      { type: 'creature-attacks-alone', cardId: 'bear', seatId: 1 },
    ])).toBe(1)
    expect(resolveTopOfStack(alone.seats, alone.state).ok).toBe(true)
    expect(deriveCardCharacteristics(alone.seats[0].battlefieldCards[1], alone.state.continuousEffects,
      alone.seats, alone.state)).toMatchObject({ power: 3, toughness: 3 })

    // Bard triggers only for its controller's attacker-declaration event.
    const bardAttack = table()
    bardAttack.seats[0].battlefieldCards.push(structuredClone(bard))
    bardAttack.seats[0].mainDeck.push(structuredClone(drawnCard))
    const opponentAttacks = { type: 'attackers-declared', seatId: 2, defenderSeatId: 1 }
    expect(fire(bardAttack.seats, bardAttack.state, [opponentAttacks])).toBe(0)
    const youAttack = { type: 'attackers-declared', seatId: 1, defenderSeatId: 2 }
    expect(fire(bardAttack.seats, bardAttack.state, [youAttack])).toBe(1)
    expect(resolveTopOfStack(bardAttack.seats, bardAttack.state).ok).toBe(true)
    expect(bardAttack.seats[0].handCards.map((card: any) => card.id)).toContain('drawn-plains')

    // Duelist's Heritage listens to any player's attacker-declaration event.
    const heritageAttack = table()
    const attackingVeteran = { ...structuredClone(veteran), id: 'attacking-veteran', ownerSeatId: 2 }
    heritageAttack.seats[0].battlefieldCards.push(structuredClone(heritage))
    heritageAttack.seats[1].battlefieldCards.push(attackingVeteran)
    heritageAttack.state.attackers = [{ cardId: attackingVeteran.id, defenderSeatId: 1 }]
    expect(fire(heritageAttack.seats, heritageAttack.state, [opponentAttacks])).toBe(1)
    expect(triggerTargetView(heritageAttack.state)).toMatchObject({
      targetKind: 'creature', candidateCards: [{ id: 'attacking-veteran', seatId: 2 }],
    })

    // Benthic Djinn: the engine emits its upkeep event (it has an upkeep
    // trigger), and only its own event triggers it.
    const upkeep = table()
    upkeep.seats[0].battlefieldCards.push(structuredClone(djinn), structuredClone({ ...mantra, id: 'other-upkeep' }))
    expect(getCardRuleDefinition(djinn)?.triggeredAbilities?.some((ability: any) => ability.eventType === 'upkeep-begins')).toBe(true)
    expect(fire(upkeep.seats, upkeep.state, [{ type: 'upkeep-begins', cardId: 'other-upkeep', seatId: 1 }])).toBe(1)
    upkeep.state.stack = []
    upkeep.state.pendingKeywordChoice = null
    upkeep.state.pendingProcedure = null
    expect(fire(upkeep.seats, upkeep.state, [{ type: 'upkeep-begins', cardId: 'djinn', seatId: 1 }])).toBe(1)
    expect(resolveTopOfStack(upkeep.seats, upkeep.state).ok).toBe(true)
    expect(upkeep.seats[0].lifeTotal).toBe(18)

    // Ajani's Mantra: "you may gain 1 life" asks, and declining does nothing.
    for (const [answer, life] of [['decline', 20], ['do', 21]] as const) {
      const optional = table()
      optional.seats[0].battlefieldCards.push(structuredClone(mantra))
      expect(fire(optional.seats, optional.state, [{ type: 'upkeep-begins', cardId: 'mantra', seatId: 1 }])).toBe(1)
      expect(resolveTopOfStack(optional.seats, optional.state).ok).toBe(true)
      const pending = optional.state.pendingKeywordChoice
      expect(pending).toMatchObject({ kind: 'effect-decision', chooserSeatId: 1 })
      expect(pending.decision).toMatchObject({ type: 'yesNo', yesLabel: 'Do it', noLabel: 'Decline' })
      expect(resolvePendingKeywordChoice(optional.seats, optional.state, 1, { value: answer === 'do' ? 'yes' : 'no' }).ok).toBe(true)
      expect(optional.seats[0].lifeTotal).toBe(life)
    }
  })

  it('fires an imported self-blocks trigger only for its source and resolves the effect', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = 'Giant Badger' LIMIT 1`)[0].values[0]
    database.close()
    const badger: any = { id: 'badger', name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]),
      cmc: Number(row[3]), oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')),
      power: String(row[6]), toughness: String(row[7]), card_faces: [], ownerSeatId: 1, rotation: 0, colors: [] }
    expect(getStoredCardDefinition(badger)).not.toBeNull()
    expect(getCardRuleDefinition(badger)?.triggeredAbilities).toContainEqual(
      expect.objectContaining({ eventType: 'creature-blocks', filterCardId: 'sourceCard' }))
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(badger)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const fire = (cardId: string) => queueTriggeredAbilities(seats, state,
      [{ type: 'creature-blocks', cardId, seatId: 1 }], getBattlefieldTriggeredAbilities)

    expect(fire('another-blocker')).toBe(0)
    expect(fire(badger.id)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(badger, state.continuousEffects, seats, state)).toMatchObject({ power: 4, toughness: 4 })
  })

  it('resolves an imported combat-damage trigger for the damage source controller', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string, ownerSeatId: number) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`, [name])[0]?.values[0]
      if (!row) throw new Error(`Missing catalog card: ${name}`)
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId, rotation: 0, colors: [], tokens: [] }
    }
    const edric = catalogCard('Edric, Spymaster of Trest', 'edric', 1)
    const creature: any = catalogCard('Grizzly Bears', 'damage-source', 2)
    const drawnCard = catalogCard('Plains', 'source-controller-draw', 2)
    const harridan = catalogCard('Tyranid Harridan', 'harridan', 1)
    database.close()

    const seats = (): any => [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] })) as any[]
    const state = (): any => ({ ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }) as any

    expect(getStoredCardDefinition(edric)).not.toBeNull()
    const edricSeats = seats()
    edricSeats[0].battlefieldCards.push(edric)
    edricSeats[1].battlefieldCards.push(creature)
    edricSeats[1].mainDeck.push(drawnCard)
    const edricState = state()
    expect(queueTriggeredAbilities(edricSeats, edricState, [{ type: 'damage-dealt', sourceCardId: creature.id,
      sourceControllerSeatId: 2, targetSeatId: 3, amount: 2, combatDamage: true }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(edricSeats, edricState)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(edricState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 2 })
    expect(resolvePendingKeywordChoice(edricSeats, edricState, 2, { value: 'yes' }).ok).toBe(true)
    expect(edricSeats[0].handCards).toEqual([])
    expect(edricSeats[1].handCards.map((card: any) => card.id)).toEqual(['source-controller-draw'])

    expect(getStoredCardDefinition(harridan)).not.toBeNull()
    const tyranidSeats = seats()
    tyranidSeats[0].battlefieldCards.push(harridan)
    const otherCreature = { ...structuredClone(creature), id: 'other-creature', ownerSeatId: 1,
      type_line: 'Creature — Elf' }
    const tyranid = { ...structuredClone(creature), id: 'tyranid-source', ownerSeatId: 1,
      type_line: 'Creature — Tyranid' }
    tyranidSeats[0].battlefieldCards.push(otherCreature, tyranid)
    const tyranidState = state()
    const damage = (sourceCardId: string) => queueTriggeredAbilities(tyranidSeats, tyranidState,
      [{ type: 'damage-dealt', sourceCardId, sourceControllerSeatId: 1, targetSeatId: 2,
        amount: 2, combatDamage: true }], getBattlefieldTriggeredAbilities)
    expect(damage(otherCreature.id)).toBe(0)
    expect(damage(tyranid.id)).toBe(1)
    expect(resolveTopOfStack(tyranidSeats, tyranidState).ok).toBe(true)
    expect(tyranidSeats[0].battlefieldCards.map((card: any) => card.name)).toContain('Tyranid Gargoyle')
  })

  it('resolves an imported fixed-mana upkeep sacrifice choice', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`)
    statement.bind(['Child of Gaea'])
    statement.step()
    const row = statement.get()
    statement.free()
    database.close()
    const child: any = { id: 'child-of-gaea', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, rotation: 0, colors: [] }
    expect(getStoredCardDefinition(child)).not.toBeNull()
    expect(getCardRuleDefinition(child)?.triggeredAbilities).toContainEqual(
      expect.objectContaining({ eventType: 'upkeep-begins', filterCardId: 'sourceCard' }))

    const resolveUpkeep = (answer: string) => {
      const source = structuredClone(child)
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: id === 1 ? 2 : 0, colorless: 0 } }))
      seats[0].battlefieldCards.push(source)
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

      expect(queueTriggeredAbilities(seats, state,
        [{ type: 'upkeep-begins', cardId: source.id, seatId: 1 }], getBattlefieldTriggeredAbilities)).toBe(1)
      expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
      expect(state.pendingKeywordChoice).toMatchObject({
        kind: 'effect-decision',
        chooserSeatId: 1,
        decision: { type: 'payCost', mana: { generic: 0, green: 2 } },
      })
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: answer }).ok).toBe(true)
      return seats[0]
    }

    const paid = resolveUpkeep('pay')
    expect(paid.manaCounters.green).toBe(0)
    expect(paid.battlefieldCards.map((card: any) => card.id)).toContain('child-of-gaea')
    expect(paid.graveyardCards).toEqual([])

    const declined = resolveUpkeep('decline')
    expect(declined.manaCounters.green).toBe(2)
    expect(declined.battlefieldCards).toEqual([])
    expect(declined.graveyardCards.map((card: any) => card.id)).toContain('child-of-gaea')
  })

  it('fires an imported noncreature graveyard trigger for a sacrificed permanent', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords
      FROM cards WHERE name = ? LIMIT 1`)
    statement.bind(['Hatching Plans'])
    statement.step()
    const row = statement.get()
    statement.free()
    database.close()
    const block: any = { id: 'hatching-plans', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), card_faces: [], ownerSeatId: 1, rotation: 0, colors: [] }
    expect(getStoredCardDefinition(block)).not.toBeNull()
    expect(getCardRuleDefinition(block)?.triggeredAbilities).toContainEqual(
      expect.objectContaining({ eventType: 'permanent-sacrificed', filterCardId: 'sourceCard',
        filterDestination: 'graveyard', triggerFromGraveyard: true }))

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(block)
    seats[0].mainDeck.push(...[1, 2, 3].map((id) =>
      ({ id: `drawn-card-${id}`, name: `Drawn Card ${id}`, type_line: 'Sorcery', ownerSeatId: 1 })))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const events: Record<string, unknown>[] = []
    expect(executeRuleInstruction(seats, state, { id: 'sacrifice-block', kind: 'ability',
      controllerSeatId: 1, sourceCardId: block.id, instructions: [], targets: [] },
    { type: 'effectProgram', program: [{ op: 'sacrifice', objects: { source: true } }] }, events)).toBeNull()
    expect(events).toContainEqual(expect.objectContaining({
      type: 'permanent-sacrificed', cardId: block.id, destination: 'graveyard',
    }))
    expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id).sort()).toEqual([
      'drawn-card-1', 'drawn-card-2', 'drawn-card-3',
    ])
  })

  it("fires the secondary imported dies trigger for Stitcher's Supplier", async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`)
    statement.bind(["Stitcher's Supplier"])
    statement.step()
    const row = statement.get()
    statement.free()
    database.close()
    const supplier: any = { id: 'supplier', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, rotation: 0, colors: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(supplier)
    seats[0].mainDeck.push(...[1, 2, 3].map((id) => ({ id: `library-${id}`, name: `Library ${id}`,
      type_line: 'Sorcery', ownerSeatId: 1 })))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const events: Record<string, unknown>[] = []

    expect(getStoredCardDefinition(supplier)).not.toBeNull()
    expect(getCardRuleDefinition(supplier)?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'permanent-entered', filterCardId: 'sourceCard' }),
      expect.objectContaining({ eventType: 'creature-died', filterCardId: 'sourceCard' }),
    ]))
    expect(executeRuleInstruction(seats, state, { id: 'destroy', kind: 'spell', controllerSeatId: 2,
      sourceCardId: 'destroy-source', instructions: [], targets: [] },
    { type: 'effectProgram', program: [{ op: 'destroy', objects: { card: supplier.id } }] }, events)).toBeNull()
    expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].mainDeck).toHaveLength(0)
    expect(seats[0].graveyardCards).toHaveLength(4)
  })

  it('fires an imported self-tap trigger only when its source becomes tapped', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Vampire Envoy'])[0].values[0]
    database.close()
    const envoy: any = { id: 'vampire-envoy', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, rotation: 90 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(envoy)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(envoy)).not.toBeNull()
    expect(flatBattlefieldTriggers(seats, [], state)).toMatchObject([{
      eventType: 'permanent-became-tapped', filterCardId: envoy.id,
    }])
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-became-tapped', cardId: 'another-permanent', seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(0)
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-became-tapped', cardId: envoy.id, seatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(21)
  })

  it('fires imported Ally entry triggers for the source and other Allies you control', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Chasm Guide'])[0].values[0]
    database.close()
    const guide: any = { id: 'chasm-guide', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, rotation: 0 }

    expect(getStoredCardDefinition(guide)).not.toBeNull()
    const firesFor = (cardId: string, seatId: number, typeLine: string) => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
      seats[0].battlefieldCards.push(structuredClone(guide))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return queueTriggeredAbilities(seats, state, [{
        type: 'permanent-entered', cardId, seatId, typeLine,
      }], getBattlefieldTriggeredAbilities)
    }

    expect(firesFor(guide.id, 1, guide.type_line)).toBe(1)
    expect(firesFor('another-ally', 1, 'Creature — Human Ally')).toBe(1)
    expect(firesFor('another-creature', 1, 'Creature — Bear')).toBe(0)
    expect(firesFor('opponent-ally', 2, 'Creature — Human Ally')).toBe(0)
  })

  it('activates imported mana abilities like legacy permanent mana abilities (Gold Myr, Maraleaf Pixie)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`, [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId: 1, colors: [], rotation: 0, enteredTurnNumber: 0 }
    }
    const myr = catalogCard('Gold Myr', 'myr')
    const pixie = catalogCard('Maraleaf Pixie', 'pixie')
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(myr, pixie)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const activate = (cardId: string, color?: string) => activateLandAbility(seats, state, 1, cardId, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, color)

    // A mana ability resolves at once, without the stack (605.3b).
    expect(activate('myr')).toMatchObject({ ok: true, manaAbilityResolved: true })
    expect(state.stack).toEqual([])
    expect(seats[0].manaCounters.white).toBe(1)
    expect(seats[0].battlefieldCards[0].rotation).not.toBe(0)

    expect(activate('pixie', 'red').ok).toBe(false)
    expect(activate('pixie', 'blue').ok).toBe(true)
    expect(state.stack).toEqual([])
    expect(seats[0].manaCounters).toMatchObject({ white: 1, blue: 1, red: 0 })
  })

  it('applies imported static abilities as continuous effects (Elesh Norn, Goblin War Drums)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`, [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    }
    const norn = catalogCard('Elesh Norn, Grand Cenobite', 'norn')
    const drums = catalogCard('Goblin War Drums', 'drums')
    database.close()
    const bear = (id: string, ownerSeatId: number) => ({ id, name: 'Test Bear', type_line: 'Creature — Bear',
      ownerSeatId, power: '2', toughness: '2', rotation: 0, colors: [], keywords: [], oracle_text: '' })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(norn, drums, bear('mine', 1))
    seats[1].battlefieldCards.push(bear('theirs', 2))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    refreshBattlefieldRuleEffects(seats, state)
    const view = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    expect(view(seats[0].battlefieldCards[2])).toMatchObject({ power: 4, toughness: 4 })
    expect(view(seats[0].battlefieldCards[2]).keywords).toContain('Menace')
    expect(view(norn)).toMatchObject({ power: 4, toughness: 7 })
    expect(view(seats[1].battlefieldCards[0])).toMatchObject({ power: 0, toughness: 0 })
    expect(view(seats[1].battlefieldCards[0]).keywords).not.toContain('Menace')

    // Honor of the Pure: only white creatures you control get +1/+1.
    const honorSQL = await initSqlJs()
    const honorDatabase = new honorSQL.Database()
    const honorRow = honorDatabase.exec("SELECT name, type_line, mana_cost, oracle_text FROM cards WHERE name = 'Honor of the Pure' LIMIT 1")[0].values[0]
    honorDatabase.close()
    const honorSeats: any[] = [{ id: 1, resumeToken: 'seat-1', lifeTotal: 20, handCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      battlefieldCards: [{ id: 'honor', name: String(honorRow[0]), type_line: String(honorRow[1]), mana_cost: String(honorRow[2]),
        oracle_text: String(honorRow[3]), card_faces: [], keywords: [], ownerSeatId: 1, colors: ['W'], rotation: 0 },
      { ...bear('white', 1), colors: ['W'] }, { ...bear('green', 1), colors: ['G'] }] }]
    const honorState: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, activeSeatId: 1, stack: [] }
    refreshBattlefieldRuleEffects(honorSeats, honorState)
    const honorView = (index: number) => deriveCardCharacteristics(honorSeats[0].battlefieldCards[index],
      honorState.continuousEffects, honorSeats, honorState)
    expect(honorView(1)).toMatchObject({ power: 3, toughness: 3 })
    expect(honorView(2)).toMatchObject({ power: 2, toughness: 2 })
  })

  it('applies imported Sliver statics to matching creatures on both sides', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness, colors
      FROM cards WHERE name = ? LIMIT 1`, ['Muscle Sliver'])[0].values[0]
    const muscle = { id: 'muscle-sliver', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      colors: JSON.parse(String(row[8] ?? '[]')), card_faces: [], tokens: [], ownerSeatId: 1, rotation: 0 }
    database.close()

    const testSliver = (id: string, ownerSeatId: number) => ({ id, name: 'Test Sliver',
      type_line: 'Creature — Sliver', power: '1', toughness: '1', ownerSeatId, rotation: 0,
      colors: [], keywords: [] })
    const bear = { id: 'bear', name: 'Test Bear', type_line: 'Creature — Bear', power: '2', toughness: '2',
      ownerSeatId: 1, rotation: 0, colors: [], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    const friendlySliver = testSliver('friendly-sliver', 1)
    const opposingSliver = testSliver('opposing-sliver', 2)
    seats[0].battlefieldCards.push(muscle, friendlySliver, bear)
    seats[1].battlefieldCards.push(opposingSliver)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(muscle)).not.toBeNull()
    refreshBattlefieldRuleEffects(seats, state)
    const view = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    expect(view(muscle)).toMatchObject({ power: 2, toughness: 2 })
    expect(view(friendlySliver)).toMatchObject({ power: 2, toughness: 2 })
    expect(view(opposingSliver)).toMatchObject({ power: 2, toughness: 2 })
    expect(view(bear)).toMatchObject({ power: 2, toughness: 2 })
  })

  it('updates imported static power/toughness from live battlefield counts (All That Glitters)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, colors, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`)
      statement.bind([name])
      if (!statement.step()) throw new Error(`Missing catalog card: ${name}`)
      const row = statement.get()
      statement.free()
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), colors: JSON.parse(String(row[5] ?? '[]')),
        keywords: JSON.parse(String(row[6] ?? '[]')), power: String(row[7]), toughness: String(row[8]),
        card_faces: [], ownerSeatId: 1, rotation: 0 }
    }
    const glitters: any = catalogCard('All That Glitters', 'all-that-glitters')
    const bears = catalogCard('Grizzly Bears', 'grizzly-bears')
    const artifact = catalogCard('Sol Ring', 'sol-ring')
    const enchantment = catalogCard('Holy Strength', 'holy-strength')
    database.close()
    glitters.attachedToCardId = bears.id
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(glitters, bears, artifact)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(glitters)).not.toBeNull()
    refreshBattlefieldRuleEffects(seats, state)
    const characteristics = () => deriveCardCharacteristics(bears, state.continuousEffects, seats, state)
    expect(characteristics()).toMatchObject({ power: 4, toughness: 4 })

    seats[0].battlefieldCards.push(enchantment)
    refreshBattlefieldRuleEffects(seats, state)
    expect(characteristics()).toMatchObject({ power: 5, toughness: 5 })
  })

  it('enforces blocker power restrictions during combat', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string, ownerSeatId: number) => {
      const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`)
      statement.bind([name])
      if (!statement.step()) throw new Error(`Missing catalog card: ${name}`)
      const row = statement.get()
      statement.free()
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId, colors: [], rotation: 0 }
    }
    const wolf = catalogCard("Arlinn's Wolf", 'wolf', 1)
    const smallBlocker = { id: 'small-blocker', name: 'Small Blocker', type_line: 'Creature — Bear',
      ownerSeatId: 2, power: '2', toughness: '2', rotation: 0, colors: [], keywords: [] }
    const largeBlocker = { id: 'large-blocker', name: 'Large Blocker', type_line: 'Creature — Ogre',
      ownerSeatId: 2, power: '3', toughness: '3', rotation: 0, colors: [], keywords: [] }
    database.close()

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(wolf)
    seats[1].battlefieldCards.push(smallBlocker, largeBlocker)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'declareBlockers',
      activeSeatId: 1, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [],
      attackers: [{ cardId: wolf.id, defenderSeatId: 2 }], blockers: [] }
    refreshBattlefieldRuleEffects(seats, state)

    const restriction = state.continuousEffects.find((effect: any) =>
      effect.sourceCardId === wolf.id && effect.operation?.type === 'restrictBlockers')
    expect(restriction).toBeDefined()
    expect(validContinuousEffect(restriction)).toBe(true)
    expect(validContinuousEffect({ ...restriction, operation: { ...restriction.operation, unknown: true } })).toBe(false)
    expect(declareBlocker(seats, state, 2, smallBlocker.id, wolf.id)).toMatchObject({
      ok: false, error: 'That attacker cannot be blocked by creatures with power 2 or less.',
    })
    expect(declareBlocker(seats, state, 2, largeBlocker.id, wolf.id)).toEqual({ ok: true })
  })

  it('enforces imported global-subtype and conditional CantBlock statics during combat', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string, ownerSeatId: number) => {
      const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`)
      statement.bind([name])
      if (!statement.step()) throw new Error(`Missing catalog card: ${name}`)
      const row = statement.get()
      statement.free()
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId, colors: [], rotation: 0 }
    }
    const raptor = catalogCard('Frenetic Raptor', 'raptor', 1)
    const brawler = catalogCard('Felhide Brawler', 'brawler', 1)
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    const battlefieldCreature = (id: string, typeLine: string, ownerSeatId: number) => ({
      id, name: id, type_line: typeLine, ownerSeatId, power: '2', toughness: '2', rotation: 0, colors: [], keywords: [],
    })
    const attacker = battlefieldCreature('attacker', 'Creature — Human', 1)
    const beastBlocker = battlefieldCreature('beast-blocker', 'Creature — Beast', 2)
    const humanBlocker = battlefieldCreature('human-blocker', 'Creature — Human', 2)
    seats[0].battlefieldCards.push(raptor, attacker)
    seats[1].battlefieldCards.push(beastBlocker, humanBlocker)
    const subtypeState: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'declareBlockers', activeSeatId: 1, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [],
      attackers: [{ cardId: attacker.id, defenderSeatId: 2 }], blockers: [] }
    refreshBattlefieldRuleEffects(seats, subtypeState)
    const subtypeEffect = subtypeState.continuousEffects.find((effect: any) =>
      effect.sourceCardId === raptor.id && effect.requiredSubtype === 'Beast')
    expect(subtypeEffect).toMatchObject({ targetSelector: 'allCreatures', requiredSubtype: 'Beast',
      operation: { type: 'addKeyword', keyword: "Can't block" } })
    expect(validContinuousEffect(subtypeEffect)).toBe(true)
    expect(declareBlocker(seats, subtypeState, 2, beastBlocker.id, attacker.id)).toMatchObject({
      ok: false, error: 'This creature cannot block this turn.',
    })
    expect(declareBlocker(seats, subtypeState, 2, humanBlocker.id, attacker.id)).toEqual({ ok: true })

    const opposingAttacker = battlefieldCreature('opposing-attacker', 'Creature — Human', 2)
    seats[0].battlefieldCards.push(brawler)
    seats[1].battlefieldCards.push(opposingAttacker)
    const conditionState: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'declareBlockers', activeSeatId: 2, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [],
      attackers: [{ cardId: opposingAttacker.id, defenderSeatId: 1 }], blockers: [] }
    refreshBattlefieldRuleEffects(seats, conditionState)
    expect(declareBlocker(seats, conditionState, 1, brawler.id, opposingAttacker.id)).toMatchObject({
      ok: false, error: 'This creature cannot block this turn.',
    })
    seats[0].battlefieldCards.push(battlefieldCreature('another-minotaur', 'Creature — Minotaur', 1))
    refreshBattlefieldRuleEffects(seats, conditionState)
    expect(declareBlocker(seats, conditionState, 1, brawler.id, opposingAttacker.id)).toEqual({ ok: true })
  })

  it('applies imported static abilities only while their conditions hold', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string, ownerSeatId = 1) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`, [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId, colors: [], rotation: 0 }
    }
    const engineer = catalogCard('Aerial Engineer', 'engineer')
    const glory = catalogCard('Glory of Warfare', 'glory')
    const chaser = catalogCard('Boggart Sprite-Chaser', 'chaser')
    const cohort = { ...catalogCard('Ashenmoor Cohort', 'cohort'), colors: ['B'] }
    const kirdApe = catalogCard('Kird Ape', 'ape')
    const artillerist = catalogCard('Ainok Artillerist', 'artillerist')
    database.close()
    const permanent = (id: string, typeLine: string, extra: Record<string, unknown> = {}): any => ({ id, name: 'Test Permanent',
      type_line: typeLine, ownerSeatId: 1, power: '2', toughness: '2', rotation: 0, colors: [], keywords: [], oracle_text: '', ...extra })
    const board = (cards: any[], activeSeatId = 1) => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
      seats[0].battlefieldCards.push(...cards)
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId, prioritySeatId: activeSeatId, passedPrioritySeatIds: [], stack: [] }
      refreshBattlefieldRuleEffects(seats, state)
      return (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    }

    // Aerial Engineer: +2/+0 and flying as long as you control an artifact.
    expect(board([engineer])(engineer)).toMatchObject({ power: 2, toughness: 4 })
    expect(board([engineer])(engineer).keywords).not.toContain('Flying')
    const withArtifact = board([engineer, permanent('relic', 'Artifact')])(engineer)
    expect(withArtifact).toMatchObject({ power: 4, toughness: 4 })
    expect(withArtifact.keywords).toContain('Flying')

    // Glory of Warfare: +2/+0 during your turn, +0/+2 during other turns.
    const bear = permanent('bear', 'Creature — Bear')
    expect(board([glory, bear], 1)(bear)).toMatchObject({ power: 4, toughness: 2 })
    expect(board([glory, bear], 2)(bear)).toMatchObject({ power: 2, toughness: 4 })

    // Boggart Sprite-Chaser counts a changeling as a Faerie.
    expect(board([chaser])(chaser)).toMatchObject({ power: 1, toughness: 2 })
    const changeling = permanent('shapeshifter', 'Creature — Shapeshifter', { keywords: ['Changeling'] })
    expect(board([chaser, changeling])(chaser)).toMatchObject({ power: 2, toughness: 3 })

    // Ainok Artillerist gains reach only while its source has a +1/+1 counter.
    expect(board([artillerist])(artillerist).keywords).not.toContain('Reach')
    const counteredArtillerist = { ...artillerist, plusOneCounters: 1 }
    expect(board([counteredArtillerist])(counteredArtillerist).keywords).toContain('Reach')

    // Ashenmoor Cohort needs another black creature; it does not count itself.
    expect(board([cohort])(cohort)).toMatchObject({ power: 4, toughness: 3 })
    expect(board([cohort, permanent('rat', 'Creature — Rat', { colors: ['B'] })])(cohort)).toMatchObject({ power: 5, toughness: 4 })

    // Kird Ape: a Forest (a land subtype) you control.
    expect(board([kirdApe, permanent('forest', 'Basic Land — Forest')])(kirdApe)).toMatchObject({ power: 2, toughness: 3 })
    expect(board([kirdApe, permanent('mountain', 'Basic Land — Mountain')])(kirdApe)).toMatchObject({ power: 1, toughness: 1 })

    // A condition survives state validation (saved games keep the effect).
    const conditional = { id: 'effect', ...getStoredCardSurfaces(engineer).rule.continuousEffects[0],
      sourceCardId: 'engineer', controllerSeatId: 1 }
    expect(conditional.when).toEqual({ exists: { types: ['Artifact'], controller: 'you' } })
    expect(validContinuousEffect(conditional)).toBe(true)
    expect(validContinuousEffect({ ...conditional, when: { exists: { nonsense: true } } })).toBe(false)
  })

  it('resolves conditional steps of imported spells (Chilling Trap, Stolen Vitality)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec('SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1', [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: [], card_faces: [], ownerSeatId: 1, colors: [] }
    }
    const trap = catalogCard('Chilling Trap', 'trap')
    const vitality = catalogCard('Stolen Vitality', 'vitality')
    database.close()
    const table = (activeSeatId = 1, extra: any[] = []): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [],
        mainDeck: [{ id: `deck-${id}`, name: 'Filler', type_line: 'Land', ownerSeatId: id }],
        manaCounters: { white: 0, blue: 1, black: 0, red: 2, green: 0, colorless: 0 } }))
      seats[0].battlefieldCards.push({ id: 'bear', name: 'Test Bear', type_line: 'Creature — Bear', power: '2', toughness: '2',
        ownerSeatId: 1, rotation: 0, colors: [], keywords: [] }, ...extra)
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }
    const cast = (game: ReturnType<typeof table>, card: any) => {
      game.seats[0].handCards.push(card)
      const result = castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), { targetCardId: 'bear' })
      expect(result.ok, result.error).toBe(true)
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      return deriveCardCharacteristics(game.seats[0].battlefieldCards[0], game.state.continuousEffects, game.seats, game.state)
    }

    // Chilling Trap draws a card only if you control a Wizard.
    const noWizard = table()
    expect(cast(noWizard, trap)).toMatchObject({ power: -2 })
    expect(noWizard.seats[0].handCards).toHaveLength(0)
    const wizard = table(1, [{ id: 'wizard', name: 'Test Wizard', type_line: 'Creature — Human Wizard', power: '1',
      toughness: '1', ownerSeatId: 1, rotation: 0, colors: [], keywords: [] }])
    cast(wizard, trap)
    expect(wizard.seats[0].handCards).toHaveLength(1)

    // Stolen Vitality: trample on your turn, first strike otherwise (instant on an opponent's turn).
    const mine = cast(table(1), vitality)
    expect(mine).toMatchObject({ power: 5, toughness: 3 })
    expect(mine.keywords).toContain('Trample')
    expect(mine.keywords).not.toContain('First Strike')
    const theirs = cast(table(2), vitality)
    expect(theirs.keywords).toContain('First Strike')
    expect(theirs.keywords).not.toContain('Trample')
  })

  it('casts imported Auras and equips imported Equipment (Holy Strength, Bonesplitter)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec('SELECT name, type_line, mana_cost, cmc, oracle_text, keywords FROM cards WHERE name = ? LIMIT 1', [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    }
    const strength = catalogCard('Holy Strength', 'strength')
    const splitter = catalogCard('Bonesplitter', 'splitter')
    database.close()
    const bear = (id: string, ownerSeatId: number) => ({ id, name: 'Test Bear', type_line: 'Creature — Bear', power: '2',
      toughness: '2', ownerSeatId, rotation: 0, colors: [], keywords: [], oracle_text: '' })
    const table = (): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }))
      seats[0].battlefieldCards.push(bear('mine', 1), { id: 'land', name: 'Plains', type_line: 'Basic Land — Plains',
        ownerSeatId: 1, rotation: 0, colors: [], keywords: [], oracle_text: '' })
      seats[1].battlefieldCards.push(bear('theirs', 2))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }
    const view = (game: ReturnType<typeof table>, card: any) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      return deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)
    }

    // Holy Strength enchants a creature (any controller's) and gives it +1/+2.
    const definition = getCardSpellDefinition(strength)
    expect(definition).toMatchObject({ permanentType: 'enchantment', aura: true, targetKind: 'creature' })
    const aura = table()
    aura.seats[0].handCards.push(structuredClone(strength))
    expect(castSpell(aura.seats, aura.state, 1, 'strength', definition, { targetCardId: 'land' }).ok).toBe(false)
    const cast = castSpell(aura.seats, aura.state, 1, 'strength', definition, { targetCardId: 'theirs' })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(aura.seats, aura.state).ok).toBe(true)
    const enchanting = aura.seats[0].battlefieldCards.find((card: any) => card.id === 'strength')
    expect(enchanting.attachedToCardId).toBe('theirs')
    expect(view(aura, aura.seats[1].battlefieldCards[0])).toMatchObject({ power: 3, toughness: 4 })
    expect(view(aura, aura.seats[0].battlefieldCards[0])).toMatchObject({ power: 2, toughness: 2 })
    // The Aura goes to the graveyard when the creature leaves.
    aura.seats[1].battlefieldCards = []
    performStateBasedActions(aura.seats, aura.state)
    expect(aura.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['strength'])

    // Bonesplitter: Equip {1} attaches it to a creature you control; +2/+0.
    const equipment = table()
    equipment.seats[0].battlefieldCards.push(structuredClone(splitter))
    expect(view(equipment, equipment.seats[0].battlefieldCards[0])).toMatchObject({ power: 2 })
    expect(activateKeywordAbility(equipment.seats, equipment.state, 1, 'splitter', 'equip', 'theirs').ok).toBe(false)
    const equip = activateKeywordAbility(equipment.seats, equipment.state, 1, 'splitter', 'equip', 'mine')
    expect(equip.ok, equip.error).toBe(true)
    expect(equipment.seats[0].manaCounters.colorless + equipment.seats[0].manaCounters.white).toBe(3)
    expect(resolveTopOfStack(equipment.seats, equipment.state).ok).toBe(true)
    expect(view(equipment, equipment.seats[0].battlefieldCards[0])).toMatchObject({ power: 4, toughness: 2 })
    expect(view(equipment, equipment.seats[1].battlefieldCards[0])).toMatchObject({ power: 2 })
  })

  it('casts imported modal spells with the chosen mode and its target (Abrade, Selesnya Charm)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec('SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1', [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: [], card_faces: [], ownerSeatId: 1, colors: [] }
    }
    const abrade = catalogCard('Abrade', 'abrade')
    const charm = catalogCard('Selesnya Charm', 'charm')
    const lightOfHope = catalogCard('Light of Hope', 'light-of-hope')
    database.close()
    const table = (spell: any): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 2, blue: 0, black: 0, red: 2, green: 2, colorless: 2 } }))
      seats[0].handCards.push(structuredClone(spell))
      seats[1].battlefieldCards.push(
        { id: 'bear', name: 'Test Bear', type_line: 'Creature — Bear', power: '2', toughness: '3', ownerSeatId: 2, rotation: 0, colors: [], keywords: [] },
        { id: 'relic', name: 'Relic', type_line: 'Artifact', ownerSeatId: 2, rotation: 0, colors: [], keywords: [] })
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }
    expect(getCardSpellDefinition(abrade).modes).toHaveLength(2)
    expect(getCardSpellDefinition(lightOfHope).modes).toHaveLength(3)
    const cast = (spell: any, targets: any, modeIndexes?: number[]) => {
      const game = table(spell)
      const result = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), targets, [],
        modeIndexes ? { modeIndexes } : {})
      if (result.ok) expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      return { ...game, result }
    }
    // Abrade: 3 damage to target creature, or destroy target artifact.
    const damage = cast(abrade, { targetCardId: 'bear' }, [0])
    expect(damage.result.ok, damage.result.error).toBe(true)
    expect(damage.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
    const destroy = cast(abrade, { targetCardId: 'relic' }, [1])
    expect(destroy.result.ok, destroy.result.error).toBe(true)
    expect(destroy.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['relic'])
    // The target must suit the chosen mode, and exactly one mode is chosen.
    expect(cast(abrade, { targetCardId: 'bear' }, [1]).result).toMatchObject({ ok: false, error: 'That is not a legal target for this spell.' })
    expect(cast(abrade, { targetCardId: 'relic' }, [0]).result).toMatchObject({ ok: false })
    expect(cast(abrade, { targetCardId: 'bear' }).result).toMatchObject({ ok: false })
    expect(cast(abrade, { targetCardId: 'bear' }, [0, 1]).result).toMatchObject({ ok: false })

    // Selesnya Charm's token mode takes no target.
    const token = cast(charm, {}, [2])
    expect(token.result.ok, token.result.error).toBe(true)
    expect(token.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Knight'])
    expect(cast(charm, { targetCardId: 'bear' }, [2]).result).toMatchObject({ ok: false, error: 'This spell does not accept a target.' })

    const lifeGain = cast(lightOfHope, {}, [0])
    expect(lifeGain.result.ok, lifeGain.result.error).toBe(true)
    expect(lifeGain.seats[0].lifeTotal).toBe(24)

    // The client picks targets by a derived kind; the token mode has none.
    expect(getCardSpellSummary(abrade)).toMatchObject({ targetKind: 'permanent',
      modes: [{ label: expect.stringContaining('3 damage'), targetKind: 'creature' }, { targetKind: 'permanent' }] })
    expect(getCardSpellSummary(charm).modes[2].targetKind).toBeUndefined()
    // Non-modal imported spells get a client kind too (Bee Sting: any target).
    expect(getCardSpellSummary(beeSting)).toMatchObject({ targetKind: 'creatureOrPlayer' })
  })

  it('resolves an imported sacrifice choice on a creature that enters', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Accursed Centaur'])[0].values[0]
    database.close()
    const centaur = { id: 'accursed-centaur', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: ['B'] }
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 1 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: id === 1 ? 1 : 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(centaur)
    seats[0].battlefieldCards.push(bear)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(centaur)).not.toBeNull()
    const cast = castSpell(seats, state, 1, centaur.id, getCardSpellDefinition(centaur), {})
    expect(cast.ok, cast.error).toBe(true)
    const entered = resolveTopOfStack(seats, state)
    expect(entered.ok).toBe(true)
    expect(queueTriggeredAbilities(seats, state, entered.events ?? [], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: 1, decision: { type: 'chooseObjects', min: 1, max: 1 },
    })

    const choice = resolvePendingKeywordChoice(seats, state, 1, { values: [bear.id] })
    expect(choice.ok, choice.error).toBe(true)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toContain(bear.id)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain(centaur.id)
  })

  it('runs an imported follow-up damage step against its controller', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Lava Hounds'])[0].values[0]
    database.close()
    const hounds = { id: 'lava-hounds', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: ['R'], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: id === 1 ? 2 : 0, green: 0, colorless: id === 1 ? 2 : 0 } }))
    seats[0].handCards.push(hounds)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(hounds)).not.toBeNull()
    const cast = castSpell(seats, state, 1, hounds.id, getCardSpellDefinition(hounds), {})
    expect(cast.ok, cast.error).toBe(true)
    const entered = resolveTopOfStack(seats, state)
    expect(entered.ok).toBe(true)
    expect(queueTriggeredAbilities(seats, state, entered.events ?? [], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(16)
    expect(seats[1].lifeTotal).toBe(20)
  })

  it('fires imported draw triggers only for cards drawn by their controller', () => {
    const oak = { id: 'burlfist-oak', name: 'Burlfist Oak', type_line: 'Creature — Treefolk',
      mana_cost: '{2}{G}{G}', oracle_text: 'Whenever you draw a card, this creature gets +2/+2 until end of turn.',
      card_faces: [],
      power: '2', toughness: '3', ownerSeatId: 1, colors: ['G'], keywords: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(oak)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardSurfaces(oak)?.rule?.triggeredAbilities).toEqual(
      expect.arrayContaining([expect.objectContaining({ eventType: 'card-drawn' })]),
    )
    expect(queueTriggeredAbilities(seats, state, [
      { type: 'card-drawn', seatId: 2, cardId: 'opponent-draw' },
    ], getBattlefieldTriggeredAbilities)).toBe(0)
    expect(queueTriggeredAbilities(seats, state, [
      { type: 'card-drawn', seatId: 1, cardId: 'controller-draw' },
    ], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(oak, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 5 })
  })

  it('fires imported end step, combat, damage, landfall, and creature-enters triggers', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`, [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    }
    const lore = catalogCard('Demonic Lore', 'lore')
    const glitterfang = catalogCard('Glitterfang', 'glitterfang')
    const harpy = catalogCard('Mindwrack Harpy', 'harpy')
    const thief = catalogCard('Scroll Thief', 'thief')
    const mission = catalogCard('Reconnaissance Mission', 'mission')
    const lynx = catalogCard('Steppe Lynx', 'lynx')
    const healer = catalogCard('Healer of the Pride', 'healer')
    const vampireSpawn = catalogCard('Vampire Spawn', 'vampire-spawn')
    const altisaur = catalogCard('Curious Altisaur', 'altisaur')
    const researchThief = catalogCard('Research Thief', 'research-thief')
    const thirst = catalogCard('Necromantic Thirst', 'thirst')
    const arasta = catalogCard('Arasta of the Endless Web', 'arasta')
    const contemplation = catalogCard('Contemplation', 'contemplation')
    const looter = catalogCard('Looter il-Kor', 'looter')
    const hypnotic = catalogCard('Hypnotic Specter', 'hypnotic')
    const gremlin = catalogCard('Blisterspit Gremlin', 'gremlin')
    const creeper = catalogCard('Blind Creeper', 'creeper')
    const drake = catalogCard('Stormchaser Drake', 'drake')
    database.close()
    const table = (card: any, activeSeatId = 1): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
        handCards: [{ id: `hand-${id}`, name: 'Filler', type_line: 'Land', ownerSeatId: id }],
        battlefieldCards: [], graveyardCards: [], exileCards: [],
        mainDeck: Array.from({ length: 5 }, (_, index) => ({ id: `deck-${id}-${index}`, name: 'Filler', type_line: 'Land', ownerSeatId: id })) }))
      seats[0].battlefieldCards.push(structuredClone(card))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
        activeSeatId, prioritySeatId: activeSeatId, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }
    const fire = (game: ReturnType<typeof table>, events: Record<string, unknown>[]) =>
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities)
    const resolve1 = (game: ReturnType<typeof table>) => expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)

    // Vampire Spawn: each opponent loses life and its controller gains life.
    const spawn = table(vampireSpawn)
    expect(fire(spawn, [{ type: 'permanent-entered', cardId: 'vampire-spawn', seatId: 1,
      typeLine: vampireSpawn.type_line }])).toBe(1)
    resolve1(spawn)
    expect(spawn.seats.map((seat: any) => seat.lifeTotal)).toEqual([22, 18])

    // Demonic Lore: at the beginning of your end step, lose 2 life per card in hand.
    const mine = table(lore)
    expect(fire(mine, [{ type: 'turn-end-step-begins', seatId: 1 }])).toBe(1)
    resolve1(mine)
    expect(mine.seats[0].lifeTotal).toBe(18)
    const theirs = table(lore, 2)
    expect(fire(theirs, [{ type: 'turn-end-step-begins', seatId: 2 }])).toBe(0)

    const returnToHand = table(glitterfang)
    expect(fire(returnToHand, [{ type: 'turn-end-step-begins', seatId: 1 }])).toBe(1)
    resolve1(returnToHand)
    expect(returnToHand.seats[0].battlefieldCards.some((card: any) => card.id === 'glitterfang')).toBe(false)
    expect(returnToHand.seats[0].handCards.some((card: any) => card.id === 'glitterfang')).toBe(true)

    // Mindwrack Harpy: at the beginning of combat on your turn, each player mills three.
    const combat = table(harpy)
    expect(fire(combat, [{ type: 'beginning-of-combat', seatId: 1 }])).toBe(1)
    resolve1(combat)
    expect(combat.seats.map((seat: any) => seat.graveyardCards.length)).toEqual([3, 3])
    expect(fire(table(harpy, 2), [{ type: 'beginning-of-combat', seatId: 2 }])).toBe(0)

    // Scroll Thief: combat damage to a player draws a card; other damage does not.
    const damage = table(thief)
    expect(fire(damage, [{ type: 'damage-dealt', sourceCardId: 'thief', targetSeatId: 2, amount: 1, combatDamage: true }])).toBe(1)
    resolve1(damage)
    expect(damage.seats[0].handCards).toHaveLength(2)
    expect(fire(table(thief), [{ type: 'damage-dealt', sourceCardId: 'thief', targetSeatId: 2, amount: 1 }])).toBe(0)
    expect(fire(table(thief), [{ type: 'damage-dealt', sourceCardId: 'other', targetSeatId: 2, amount: 1, combatDamage: true }])).toBe(0)

    // Research Thief: combat damage from an artifact creature you control qualifies.
    const research = table(researchThief)
    research.seats[0].battlefieldCards.push({ id: 'artifact-creature', name: 'Artifact Creature',
      type_line: 'Artifact Creature — Thopter', ownerSeatId: 1, power: '1', toughness: '1',
      rotation: 0, colors: [], keywords: [] })
    expect(fire(research, [{ type: 'damage-dealt', sourceCardId: 'artifact-creature', targetSeatId: 2,
      amount: 1, combatDamage: true }])).toBe(1)
    resolve1(research)
    expect(research.seats[0].handCards).toHaveLength(2)

    // Reconnaissance Mission: combat damage from any creature you control qualifies.
    const ally = { id: 'ally', name: 'Ally', type_line: 'Creature — Rogue', ownerSeatId: 1,
      power: '2', toughness: '2', rotation: 0, colors: [], keywords: [] }
    const missionDamage = table(mission)
    missionDamage.seats[0].battlefieldCards.push(ally)
    expect(fire(missionDamage, [{ type: 'damage-dealt', sourceCardId: 'ally', targetSeatId: 2,
      amount: 1, combatDamage: true }])).toBe(1)
    expect(resolveTopOfStack(missionDamage.seats, missionDamage.state).ok).toBe(true)
    expect(missionDamage.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo' })
    expect(resolvePendingKeywordChoice(missionDamage.seats, missionDamage.state, 1, { value: 'yes' }).ok).toBe(true)
    expect(missionDamage.seats[0].handCards).toHaveLength(2)
    const opponentDamage = table(mission)
    opponentDamage.seats[1].battlefieldCards.push({ ...ally, id: 'opponent-creature', ownerSeatId: 2 })
    expect(fire(opponentDamage, [{ type: 'damage-dealt', sourceCardId: 'opponent-creature',
      targetSeatId: 1, amount: 1, combatDamage: true }])).toBe(0)
    const noncombatDamage = table(mission)
    noncombatDamage.seats[0].battlefieldCards.push(ally)
    expect(fire(noncombatDamage, [{ type: 'damage-dealt', sourceCardId: 'ally',
      targetSeatId: 2, amount: 1 }])).toBe(0)

    // Steppe Lynx: a land you control entering, not an opponent's land or a creature.
    const entered = (cardId: string, seatId: number, typeLine: string) =>
      ({ type: 'permanent-entered', cardId, seatId, scryfallUri: 'test', typeLine })
    const landfall = table(lynx)
    expect(fire(landfall, [entered('plains', 1, 'Basic Land — Plains')])).toBe(1)
    resolve1(landfall)
    expect(deriveCardCharacteristics(landfall.seats[0].battlefieldCards[0], landfall.state.continuousEffects,
      landfall.seats, landfall.state)).toMatchObject({ power: 2, toughness: 3 })
    expect(fire(table(lynx), [entered('plains', 2, 'Basic Land — Plains')])).toBe(0)
    expect(fire(table(lynx), [entered('bear', 1, 'Creature — Bear')])).toBe(0)

    // Healer of the Pride: another creature you control entering, not itself.
    const enters = table(healer)
    expect(fire(enters, [entered('bear', 1, 'Creature — Bear')])).toBe(1)
    resolve1(enters)
    expect(enters.seats[0].lifeTotal).toBe(22)
    expect(fire(table(healer), [entered('healer', 1, 'Creature — Human Cleric')])).toBe(0)
    expect(fire(table(healer), [entered('bear', 2, 'Creature — Bear')])).toBe(0)

    // Contemplation: casting any spell you control gains 1 life.
    const spellCast = table(contemplation)
    expect(getStoredCardDefinition(contemplation)).not.toBeNull()
    expect(fire(spellCast, [{ type: 'spell-cast', cardId: 'own-sorcery', seatId: 1,
      spellType: 'Sorcery' }])).toBe(1)
    resolve1(spellCast)
    expect(spellCast.seats[0].lifeTotal).toBe(21)
    expect(fire(table(contemplation), [{ type: 'spell-cast', cardId: 'opponent-sorcery', seatId: 2,
      spellType: 'Sorcery' }])).toBe(0)

    // Curious Altisaur: only combat damage from a Dinosaur you control qualifies.
    const dinosaurDamage = table(altisaur)
    dinosaurDamage.seats[0].battlefieldCards.push({ id: 'dinosaur', name: 'Dinosaur', type_line: 'Creature — Dinosaur',
      ownerSeatId: 1, power: '3', toughness: '3', rotation: 0, colors: [], keywords: [] })
    expect(fire(dinosaurDamage, [{ type: 'damage-dealt', sourceCardId: 'dinosaur', targetSeatId: 2,
      amount: 1, combatDamage: true }])).toBe(1)
    resolve1(dinosaurDamage)
    expect(dinosaurDamage.seats[0].handCards).toHaveLength(2)
    const noncombatDinosaurDamage = table(altisaur)
    noncombatDinosaurDamage.seats[0].battlefieldCards.push({ id: 'dinosaur', name: 'Dinosaur',
      type_line: 'Creature — Dinosaur', ownerSeatId: 1, power: '3', toughness: '3', rotation: 0, colors: [], keywords: [] })
    expect(fire(noncombatDinosaurDamage, [{ type: 'damage-dealt', sourceCardId: 'dinosaur', targetSeatId: 2,
      amount: 1 }])).toBe(0)
    const opponentDinosaurDamage = table(altisaur)
    opponentDinosaurDamage.seats[1].battlefieldCards.push({ id: 'opponent-dinosaur', name: 'Dinosaur',
      type_line: 'Creature — Dinosaur', ownerSeatId: 2, power: '3', toughness: '3', rotation: 0, colors: [], keywords: [] })
    expect(fire(opponentDinosaurDamage, [{ type: 'damage-dealt', sourceCardId: 'opponent-dinosaur', targetSeatId: 1,
      amount: 1, combatDamage: true }])).toBe(0)

    // Necromantic Thirst: damage from the creature it enchants qualifies, not another source.
    const enchantedDamage = table(thirst)
    enchantedDamage.seats[0].battlefieldCards[0].attachedToCardId = 'enchanted'
    enchantedDamage.seats[0].battlefieldCards.push({ id: 'enchanted', name: 'Creature', type_line: 'Creature — Human',
      ownerSeatId: 1, power: '2', toughness: '2', rotation: 0, colors: [], keywords: [] })
    expect(fire(enchantedDamage, [{ type: 'damage-dealt', sourceCardId: 'enchanted', targetSeatId: 2,
      amount: 1, combatDamage: true }])).toBe(1)
    expect(fire(table(thirst), [{ type: 'damage-dealt', sourceCardId: 'other', targetSeatId: 2,
      amount: 1, combatDamage: true }])).toBe(0)

    // Arasta of the Endless Web: an opponent's instant or sorcery, not your spell or their creature.
    const opponentSpell = table(arasta)
    expect(fire(opponentSpell, [{ type: 'spell-cast', cardId: 'opponent-instant', seatId: 2,
      spellType: 'Instant' }])).toBe(1)
    resolve1(opponentSpell)
    expect(opponentSpell.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spider')).toHaveLength(1)
    expect(fire(table(arasta), [{ type: 'spell-cast', cardId: 'own-instant', seatId: 1,
      spellType: 'Instant' }])).toBe(0)
    expect(fire(table(arasta), [{ type: 'spell-cast', cardId: 'opponent-creature', seatId: 2,
      spellType: 'Creature' }])).toBe(0)

    // Blisterspit Gremlin: only your noncreature spells qualify.
    expect(fire(table(gremlin), [{ type: 'spell-cast', cardId: 'own-sorcery', seatId: 1,
      spellType: 'Sorcery' }])).toBe(1)
    expect(fire(table(gremlin), [{ type: 'spell-cast', cardId: 'own-creature', seatId: 1,
      spellType: 'Creature' }])).toBe(0)
    expect(fire(table(gremlin), [{ type: 'spell-cast', cardId: 'opponent-instant', seatId: 2,
      spellType: 'Instant' }])).toBe(0)

    // Blind Creeper: a spell cast by either player qualifies, including creature spells.
    const ownCreatureSpell = table(creeper)
    expect(fire(ownCreatureSpell, [{ type: 'spell-cast', cardId: 'own-creature', seatId: 1,
      spellType: 'Creature' }])).toBe(1)
    resolve1(ownCreatureSpell)
    expect(deriveCardCharacteristics(ownCreatureSpell.seats[0].battlefieldCards[0],
      ownCreatureSpell.state.continuousEffects, ownCreatureSpell.seats, ownCreatureSpell.state))
      .toMatchObject({ power: 2, toughness: 2 })
    expect(fire(table(creeper), [{ type: 'spell-cast', cardId: 'opponent-instant', seatId: 2,
      spellType: 'Instant' }])).toBe(1)

    // Stormchaser Drake: only a spell you control targeting this creature qualifies.
    const targetedByYourSpell = table(drake)
    expect(fire(targetedByYourSpell, [{ type: 'spell-targeted', cardId: 'drake', targetCardId: 'drake',
      seatId: 1, spellCardId: 'your-spell', spellType: 'Sorcery' }])).toBe(1)
    resolve1(targetedByYourSpell)
    expect(targetedByYourSpell.seats[0].handCards).toHaveLength(2)
    expect(fire(table(drake), [{ type: 'spell-targeted', cardId: 'drake', targetCardId: 'drake',
      seatId: 2, spellCardId: 'opponent-spell', spellType: 'Sorcery' }])).toBe(0)
    expect(fire(table(drake), [{ type: 'spell-targeted', cardId: 'other', targetCardId: 'other',
      seatId: 1, spellCardId: 'your-spell', spellType: 'Sorcery' }])).toBe(0)

    // Looter il-Kor: damage to an opponent qualifies, but damage to you does not.
    expect(fire(table(looter), [{ type: 'damage-dealt', sourceCardId: 'looter',
      targetSeatId: 2, amount: 1 }])).toBe(1)
    expect(fire(table(looter), [{ type: 'damage-dealt', sourceCardId: 'looter',
      targetSeatId: 1, amount: 1 }])).toBe(0)
    expect(fire(table(looter), [{ type: 'damage-dealt', sourceCardId: 'other',
      targetSeatId: 2, amount: 1 }])).toBe(0)

    // Hypnotic Specter: the player it damages discards, not its controller.
    const specterDamage = table(hypnotic)
    expect(getStoredCardDefinition(hypnotic)).not.toBeNull()
    expect(fire(specterDamage, [{ type: 'damage-dealt', sourceCardId: 'hypnotic',
      targetSeatId: 2, amount: 1 }])).toBe(1)
    resolve1(specterDamage)
    expect(specterDamage.seats[0].handCards).toHaveLength(1)
    expect(specterDamage.seats[1].handCards).toHaveLength(0)
  })

  it('casts an imported planeswalker and activates its loyalty abilities (Jace Beleren)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec('SELECT name, type_line, mana_cost, cmc, oracle_text, loyalty FROM cards WHERE name = ? LIMIT 1', [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), loyalty: String(row[5]), keywords: [], card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    }
    const jace = catalogCard('Jace Beleren', 'jace')
    const gauntlet = catalogCard('Ichormoon Gauntlet', 'gauntlet')
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: Array.from({ length: 30 }, (_, index) => ({ id: `deck-${id}-${index}`, name: 'Filler', type_line: 'Land', ownerSeatId: id })),
      manaCounters: { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 1 } }))
    seats[0].handCards.push(structuredClone(jace))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const cast = castSpell(seats, state, 1, 'jace', getCardSpellDefinition(jace), {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const walker = () => seats[0].battlefieldCards.find((card: any) => card.id === 'jace')
    expect(walker().numberCounter).toBe(3)

    // [+2]: each player draws a card; one loyalty ability per turn.
    const plus = activateLandAbility(seats, state, 1, 'jace', 0)
    expect(plus.ok, plus.error).toBe(true)
    expect(walker().numberCounter).toBe(5)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats.map((seat: any) => seat.handCards.length)).toEqual([1, 1])
    expect(activateLandAbility(seats, state, 1, 'jace', 1, undefined, undefined, 2).ok).toBe(false)

    // Next turn, [−1] targets a player; [−10] needs ten loyalty.
    state.turnNumber = 3
    expect(activateLandAbility(seats, state, 1, 'jace', 2, undefined, undefined, 2))
      .toMatchObject({ ok: false, error: 'That ability requires 10 loyalty counters.' })
    const minus = activateLandAbility(seats, state, 1, 'jace', 1, undefined, undefined, 2)
    expect(minus.ok, minus.error).toBe(true)
    expect(walker().numberCounter).toBe(4)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats.map((seat: any) => seat.handCards.length)).toEqual([1, 2])

    // A [0] loyalty ability (granted by Ichormoon Gauntlet) can be activated.
    state.turnNumber = 5
    seats[0].battlefieldCards.push(structuredClone(gauntlet))
    const granted = getCardActivatedAbilityDefinition(walker(), seats)?.activatedAbilities ?? []
    const zeroIndex = granted.findIndex((ability: any) => ability.loyaltyCost === 0)
    expect(zeroIndex).toBeGreaterThanOrEqual(0)
    const zero = activateLandAbility(seats, state, 1, 'jace', zeroIndex)
    expect(zero.ok, zero.error).toBe(true)
    expect(walker().numberCounter).toBe(4)
  })

  it('casts either half of an imported split card (Wax // Wane)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec('SELECT name, type_line, mana_cost, cmc, oracle_text, card_faces FROM cards WHERE name = ? LIMIT 1', ['Wax // Wane'])[0].values[0]
    database.close()
    const waxWane = { id: 'split', name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
      oracle_text: String(row[4] ?? ''), card_faces: JSON.parse(String(row[5])), keywords: [], ownerSeatId: 1, colors: [] }
    const table = (): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 1, blue: 0, black: 0, red: 0, green: 1, colorless: 0 } }))
      seats[0].handCards.push(structuredClone(waxWane))
      seats[1].battlefieldCards.push(
        { id: 'bear', name: 'Test Bear', type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 2, rotation: 0, colors: [], keywords: [] },
        { id: 'aura', name: 'Aura', type_line: 'Enchantment', ownerSeatId: 2, rotation: 0, colors: [], keywords: [] })
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }
    const wax = getCardSpellDefinition(waxWane, 0)
    const wane = getCardSpellDefinition(waxWane, 1)
    expect(wax).toMatchObject({ speed: 'instant', manaCost: { green: 1 }, splitSpell: true, splitFaceIndex: 0 })
    expect(wane).toMatchObject({ speed: 'instant', manaCost: { white: 1 }, splitSpell: true, splitFaceIndex: 1 })

    // Wax: target creature gets +2/+2; it costs only {G}.
    const first = table()
    const castWax = castSpell(first.seats, first.state, 1, 'split', wax, { targetCardId: 'bear' }, [], { splitFaceIndex: 0 })
    expect(castWax.ok, castWax.error).toBe(true)
    expect(first.seats[0].manaCounters).toMatchObject({ green: 0, white: 1 })
    expect(resolveTopOfStack(first.seats, first.state).ok).toBe(true)
    expect(deriveCardCharacteristics(first.seats[1].battlefieldCards[0], first.state.continuousEffects, first.seats, first.state))
      .toMatchObject({ power: 4, toughness: 4 })
    expect(first.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['split'])

    // Wane: destroy target enchantment, not a creature.
    const second = table()
    expect(castSpell(second.seats, second.state, 1, 'split', wane, { targetCardId: 'bear' }, [], { splitFaceIndex: 1 }).ok).toBe(false)
    const castWane = castSpell(second.seats, second.state, 1, 'split', wane, { targetCardId: 'aura' }, [], { splitFaceIndex: 1 })
    expect(castWane.ok, castWane.error).toBe(true)
    expect(resolveTopOfStack(second.seats, second.state).ok).toBe(true)
    expect(second.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['aura'])

    // The half chosen must match the definition.
    expect(castSpell(table().seats, table().state, 1, 'split', wane, { targetCardId: 'aura' }, [], { splitFaceIndex: 0 }))
      .toMatchObject({ ok: false, error: 'Choose a half of this split card to cast.' })
    expect(castSpell(table().seats, table().state, 1, 'split', wax, { targetCardId: 'bear' }))
      .toMatchObject({ ok: false, error: 'Choose a half of this split card to cast.' })

    // The client gets each half's summary.
    expect(getCardSpellSummary(waxWane)).toMatchObject({ splitFaces: [
      { name: 'Wax', speed: 'instant', targetKind: 'creature' }, { name: 'Wane', speed: 'instant', targetKind: 'permanent' }] })
  })

  it('resolves Shock from its stored spell definition', () => {
    expect(getCardSpellDefinition(shock)?.instructions).toHaveLength(1)
  })

  it('loads fixed-token profiles as engine token creation programs', () => {
    expect(getCardSpellDefinition(midnightHaunting)?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      program: [{ op: 'createTokens', amount: 2, token: {
        name: 'Spirit', typeLine: 'Creature — Spirit', power: 1, toughness: 1, colors: ['W'], keywords: ['Flying'],
      } }],
    })
  })

  it('loads the fixed multi-token profile as three native token steps', () => {
    expect(getCardSpellDefinition(bestialMenace)?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      program: [
        { op: 'createTokens', amount: 1, token: { name: 'Snake', power: 1, toughness: 1 } },
        { op: 'createTokens', amount: 1, token: { name: 'Wolf', power: 2, toughness: 2 } },
        { op: 'createTokens', amount: 1, token: { name: 'Elephant', power: 3, toughness: 3 } },
      ],
    })
  })

  it('loads Aetherize and Evacuation as filtered mass creature returns', () => {
    expect(getCardSpellDefinition(aetherize)?.instructions[0]).toMatchObject({
      type: 'effectProgram', program: [{ op: 'move',
        objects: { all: { types: ['Creature'], attacking: true } }, to: 'hand', creature: true }],
    })
    expect(getCardSpellDefinition(evacuation)?.instructions[0]).toMatchObject({
      type: 'effectProgram', program: [{ op: 'move',
        objects: { all: { types: ['Creature'] } }, to: 'hand', creature: true }],
    })
  })

  it('loads targeted player-chosen discard as a declared player target', () => {
    expect(getCardSpellDefinition(fugue)?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      targets: [{ seatId: 'targetSeat', requirePlayer: true }],
      targetSeatId: 'targetSeat',
      program: [{ op: 'discard', player: { seat: { slot: 'targetSeatId' } }, count: 3 }],
    })
  })

  it('resolves Goblin Lore with three random discards from its draw', () => {
    const spell = { ...goblinLore, id: 'goblin-lore', ownerSeatId: 1, colors: ['R'], keywords: [] }
    const library = [1, 2, 3, 4].map((id) => ({ id: `library-${id}`, name: `Library ${id}`,
      type_line: 'Sorcery', ownerSeatId: 1 }))
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: id === 1 ? 1 : 0, green: 0, colorless: id === 1 ? 1 : 0 } }))
    seats[0].handCards.push(spell)
    seats[0].mainDeck.push(...library)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const definition = getCardSpellDefinition(spell)

    expect(getCardSpellDefinition(spell)?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      program: [
        { op: 'draw', players: 'you', amount: 4 },
        { op: 'discard', player: 'you', count: 3, random: true },
      ],
    })
    if (!definition) throw new Error('Goblin Lore should have an imported spell definition')
    expect(castSpell(seats, state, 1, spell.id, definition, {}).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].mainDeck).toHaveLength(0)
    expect(seats[0].handCards).toHaveLength(1)
    expect(seats[0].graveyardCards).toHaveLength(4)
  })

  it('resolves an imported Proliferate follow-up for a permanent and a player', () => {
    const spell = { ...courageInCrisis, id: 'courage', ownerSeatId: 1, colors: ['G'], keywords: [] }
    const creature: any = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', power: '2', toughness: '2',
      ownerSeatId: 1 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      poisonCounters: id === 2 ? 1 : 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: id === 1 ? 1 : 0,
        colorless: id === 1 ? 2 : 0 } }))
    seats[0].handCards.push(spell)
    seats[0].battlefieldCards.push(creature)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const definition = getCardSpellDefinition(spell)

    expect(getCardSpellDefinition(spell)).not.toBeNull()
    if (!definition) throw new Error('Courage in Crisis should have an imported spell definition')
    const cast = castSpell(seats, state, 1, spell.id, definition, { targetCardId: creature.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: 1, decision: { type: 'chooseObjects', min: 0, max: 1 },
    })
    expect(answerProliferate(seats, state, 1, [creature.id], [2])).toBe(true)
    expect(creature.plusOneCounters).toBe(2)
    expect(seats[1].poisonCounters).toBe(2)
  })

  it('resolves Deduce by drawing a card and creating a Clue from Investigate', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords
      FROM cards WHERE name = ? LIMIT 1`, ['Deduce'])[0].values[0]
    database.close()
    const spell = { id: 'deduce', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), card_faces: [], ownerSeatId: 1, colors: [] }
    const drawnCard = { id: 'drawn', name: 'Drawn Card', type_line: 'Sorcery', ownerSeatId: 1 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: id === 1 ? 1 : 0, black: 0, red: 0, green: 0,
        colorless: id === 1 ? 2 : 0 } }))
    seats[0].handCards.push(spell)
    seats[0].mainDeck.push(drawnCard)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const definition = getCardSpellDefinition(spell)

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    if (!definition) throw new Error('Deduce should have an imported spell definition')
    const cast = castSpell(seats, state, 1, spell.id, definition, {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].mainDeck).toHaveLength(0)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['drawn'])
    expect(seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Clue'])
  })

  it('restricts an imported discard trigger to opponents and resolves their choice', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Corrupt Court Official'])[0].values[0]
    database.close()
    const official = { id: 'official', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    const discardedCard = { id: 'opponent-card', name: 'Filler', type_line: 'Land', ownerSeatId: 2 }
    seats[0].battlefieldCards.push(official)
    seats[1].handCards.push(discardedCard)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(official)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [{ type: 'permanent-entered', cardId: official.id, seatId: 1,
      typeLine: official.type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({ targetKind: 'player', candidateSeatIds: [2] })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: '2' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      chooserSeatId: 2, decision: { type: 'chooseOption', options: [{ value: discardedCard.id }] },
    })
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: discardedCard.id }).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual([discardedCard.id])
  })

  it('loads targeted hand discard as a native discardHand program', () => {
    expect(getCardSpellDefinition(witsEnd)?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      targets: [{ seatId: 'targetSeat', requirePlayer: true }],
      targetSeatId: 'targetSeat',
      program: [{ op: 'discardHand', player: { seat: { slot: 'targetSeatId' } } }],
    })
  })

  it('loads targeted player life gain through the engine seat slot', () => {
    expect(getCardSpellDefinition(heroesReunion)?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      targets: [{ seatId: 'targetSeat', requirePlayer: true }],
      targetSeatId: 'targetSeat',
      program: [{ op: 'gainLife', players: { seat: { slot: 'targetSeatId' } }, amount: 7 }],
    })
  })

  it('loads targeted draw through the engine seat slot', () => {
    expect(getCardSpellDefinition(ancestralRecall)?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      targets: [{ seatId: 'targetSeat', requirePlayer: true }],
      targetSeatId: 'targetSeat',
      program: [{ op: 'draw', players: { seat: { slot: 'targetSeatId' } }, amount: 3 }],
    })
  })

  it('loads targeted mill through the engine seat slot', () => {
    expect(getCardSpellDefinition(glimpseTheUnthinkable)?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      targets: [{ seatId: 'targetSeat', requirePlayer: true }],
      targetSeatId: 'targetSeat',
      program: [{ op: 'mill', players: { seat: { slot: 'targetSeatId' } }, amount: 10 }],
    })
  })

  it('resolves imported Mental Note by milling and drawing for its caster', () => {
    const spell: any = { id: 'mental-note', name: 'Mental Note', type_line: 'Instant', mana_cost: '{U}', cmc: 1,
      oracle_text: 'Mill two cards.\nDraw a card.', card_faces: [], ownerSeatId: 1, colors: ['U'], keywords: [] }
    const library = ['drawn', 'milled-two', 'milled-one'].map((id) => ({ id, name: id, type_line: 'Sorcery' }))
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(spell)
    seats[0].mainDeck.push(...library)
    seats[0].manaCounters.blue = 1
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const definition = getCardSpellDefinition(spell)

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    expect(definition?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      program: [{ op: 'mill', players: 'you', amount: 2 }, { op: 'draw', players: 'you', amount: 1 }],
    })
    const cast = castSpell(seats, state, 1, spell.id, definition)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards.map((card: any) => card.id))
      .toEqual(expect.arrayContaining(['milled-one', 'milled-two']))
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['drawn'])
    expect(seats[1].graveyardCards).toHaveLength(0)
  })

  it('resolves imported Chill of Foreboding for each player', () => {
    const spell: any = { id: 'chill-of-foreboding', name: 'Chill of Foreboding', type_line: 'Sorcery',
      mana_cost: '{2}{U}', cmc: 3,
      oracle_text: 'Each player mills five cards.\nFlashback {7}{U} (You may cast this card from your graveyard for its flashback cost. Then exile it.)',
      card_faces: [], ownerSeatId: 1, colors: ['U'], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: Array.from({ length: 5 }, (_, index) => ({ id: `seat-${id}-card-${index}`, type_line: 'Sorcery' })),
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(spell)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 2
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const definition = getCardSpellDefinition(spell)

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    expect(definition?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      program: [{ op: 'mill', players: 'all', amount: 5 }],
    })
    const cast = castSpell(seats, state, 1, spell.id, definition)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards.map((card: any) => card.id))
      .toEqual(expect.arrayContaining([...Array.from({ length: 5 }, (_, index) => `seat-1-card-${index}`), spell.id]))
    expect(seats[1].graveyardCards.map((card: any) => card.id))
      .toEqual(expect.arrayContaining(Array.from({ length: 5 }, (_, index) => `seat-2-card-${index}`)))
    expect(seats.map((seat) => seat.mainDeck)).toEqual([[], []])
  })

  it('loads each targeted extra turn as a separate engine step', () => {
    expect(getCardSpellDefinition(timeStretch)?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      targets: [{ seatId: 'targetSeat', requirePlayer: true }],
      targetSeatId: 'targetSeat',
      program: [
        { op: 'extraTurn', players: { seat: { slot: 'targetSeatId' } } },
        { op: 'extraTurn', players: { seat: { slot: 'targetSeatId' } } },
      ],
    })
  })

  it('loads global creature counter placement as a filtered engine operation', () => {
    expect(getCardSpellDefinition(strengthOfThePack)?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      program: [{ op: 'addCounters', objects: { all: { types: ['Creature'], controller: 'you' } },
        counterType: '+1/+1', amount: 2 }],
    })
  })
})

