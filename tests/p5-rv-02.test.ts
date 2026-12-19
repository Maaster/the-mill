// Consolidated test suite (9 original files).
import '../server/engine/index.mjs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardRuleDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, passPriority } from '../server/combat-rules.mjs'
import { hasAttackerAttackedPlayerThisTurn, isFirstTapThisTurn, recordAttackerTargetThisTurn, recordPermanentTappedThisTurn } from '../server/engine/combat-restrictions.mjs'
import { countSpellsCastThisGameNamed, recordSpellCastThisGame } from '../server/engine/damage-history.mjs'
import { cardsDrawnThisTurn, noteCardDrawn } from '../server/engine/draw-replacements.mjs'
import { getEquipsActivatedThisTurn, recordEquipActivatedThisTurn } from '../server/engine/equip-and-crew-statics.mjs'
import { exilePlayStatic } from '../server/engine/exile-play-statics.mjs'
import { createContinuation, runContinuation, validateProgram } from '../server/engine/interpreter.mjs'
import { defaultRandomInt, resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { triggerModeCombinations } from '../server/engine/trigger-mode-combinations.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { deriveCardCharacteristics as __imp_0_deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { deriveCardCharacteristics as __imp_1_deriveCardCharacteristics, performStateBasedActions as __imp_3_performStateBasedActions, activateLandAbility, castSpell, choosePendingTriggerTarget, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { returnGraveyardPermanentToBattlefield } from '../server/rules-state/rules-graveyard-returns.mjs'
import { millForRules } from '../server/rules-state/rules-mill.mjs'
import { performStateBasedActions as __imp_2_performStateBasedActions, destroyPermanentForRules, performDrawEvent, recordLastKnownInformation } from '../server/rules-state.mjs'
import { attackPlaneswalkerAs, block, finishBlocks } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

describe("rv38s-round-37-second-review", () => {
  const deriveCardCharacteristics = __imp_0_deriveCardCharacteristics
  const performStateBasedActions = __imp_2_performStateBasedActions
  // RV38S: regression tests for all verified Round 37 second-review fixes.
  const NAMES = [
    'Mazzy, Truesword Paladin', 'Imaginary Threats', 'All-Out Assault', 'Swooping Pteranodon',
    'Caustic Bronco', 'Hideous Taskmaster', 'Atraxa, Grand Unifier', 'Ashiok, Nightmare Weaver',
    'The Three Seasons', 'Atemsis, All-Seeing', 'Sorin, Lord of Innistrad', 'Gyrus, Waker of Corpses',
    'Raise the Draugr', 'Powerleech', 'Fast Forward', 'Solemnity', 'One with the Kami',
    'The Scarab God', 'Lion Sash', 'Crib Swap', 'Angrath, Minotaur Pirate', 'Jace Beleren',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Holy Strength', 'Aether Spellbomb', 'Glistener Elf',
    'Island', 'Forest', 'Mountain', 'Plains', 'Swamp', 'Llanowar Elves', 'Elvish Mystic', 'Shock',
  ]
  const PW_NAMES = ['Ashiok, Nightmare Weaver', 'Sorin, Lord of Innistrad', 'Angrath, Minotaur Pirate', 'Jace Beleren']

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    const profiles = await loadCommanderCardProfiles(PW_NAMES)
    for (const profile of profiles) cards.set(profile.name, profile)
  })
  const table = () => familyTable(cards) as any

  describe('RV38S Round 37 second-review fixes', () => {
    it('Mazzy, Truesword Paladin grants castNonland (not play) permission on exiled Aura', () => {
      const game = table()
      game.put(1, 'Mazzy, Truesword Paladin', 'mazzy')
      game.put(1, 'Grizzly Bears', 'bears')
      const aura = game.put(1, 'Holy Strength', 'strength')
      aura.attachedToCardId = 'bears'
      // Two Shocks (4 damage) kill the 3/4 Bears -> SBA puts Holy Strength in graveyard -> Mazzy exiles it
      game.run('Shock', { targetCardId: 'bears' })
      game.run('Shock', { targetCardId: 'bears' })
      const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'strength')
      expect(exiled?.landImpulsePermission?.kind).toBe('castNonland')
    })

    it('Imaginary Threats dynamically prevents creatures entering later from untapping on target opponent untap step (CR 611.2c)', () => {
      const game = table()
      game.run('Imaginary Threats', { targetSeatId: 2 })
      // Creature enters tapped AFTER Imaginary Threats resolved
      const late = game.put(2, 'Grizzly Bears', 'late-bear')
      late.rotation = 90
      // Advance from seat 1 cleanup into seat 2's untap step
      game.step('cleanup', 1)
      expect(late.rotation).toBe(90)
      // Next untap step for seat 2 (seat 2 -> seat 1 -> seat 2): effect was consumed -> untaps normally
      game.step('cleanup', 2)
      game.step('cleanup', 1)
      expect(late.rotation).toBe(0)
    })

    it('All-Out Assault intervening-if does not trigger or queue untap delayed trigger outside your main phase (CR 603.4)', () => {
      const game = table()
      game.state.activeSeatId = 1
      game.state.step = 'beginningOfCombat'
      game.put(1, 'All-Out Assault', 'assault')
      const queued = game.trigger([{ type: 'permanent-entered', cardId: 'assault', seatId: 1 }])
      expect(queued).toBe(0)
      expect(game.state.delayedTriggers ?? []).toHaveLength(0)
    })

    it('Swooping Pteranodon triggers on selfEnters even if it lacks flying (CR 603.6a)', () => {
      const game = table()
      const ptera = game.put(1, 'Swooping Pteranodon', 'ptera')
      ptera.keywords = []
      game.put(2, 'Grizzly Bears', 'bear')
      const queued = game.trigger([{ type: 'permanent-entered', cardId: 'ptera', seatId: 1 }])
      expect(queued).toBe(1)
    })

    it('Caustic Bronco uses LKI saddled state if it leaves before its attack trigger resolves (CR 608.2h)', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Hill Giant', 'top-giant', 'mainDeck') // MV 4
      const bronco = game.put(1, 'Caustic Bronco', 'bronco')
      bronco.saddledTurnNumber = game.state.turnNumber
      game.trigger([{ type: 'creature-attacks', cardId: 'bronco', seatId: 1, defenderSeatId: 2 }])
      // Bronco dies before trigger resolves; record LKI and remove from battlefield
      recordLastKnownInformation(game.state, 'bronco', deriveCardCharacteristics(bronco, game.state.continuousEffects ?? [], game.seats, game.state), bronco, 1)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'bronco')
      game.drain()
      // Opponents lose 4 life (20 -> 16), controller stays at 20
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(16)
    })

    it('Hideous Taskmaster Annihilator 1 forces defending player to sacrifice even when attacking a planeswalker', () => {
      const game = table()
      game.put(2, 'Jace Beleren', 'jace')
      game.put(2, 'Grizzly Bears', 'bear')
      const giant = game.put(2, 'Hill Giant', 'giant')
      game.run('Hideous Taskmaster', {}, {}, ['giant'])
      // Giant is now controlled by seat 1 with Annihilator 1; attack seat 2's Jace
      game.trigger([{ type: 'creature-attacks', cardId: giant.id, seatId: 1, defenderSeatId: 2, targetCardId: 'jace' }])
      game.drain(['bear'])
      expect(game.zone(2, 'graveyardCards')).toContain('bear')
    })

    it('Atraxa, Grand Unifier includes Kindred among its searched card types', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Crib Swap', 'crib', 'mainDeck') // Kindred Instant
      game.put(1, 'Atraxa, Grand Unifier', 'atraxa')
      const rule = getCardRuleDefinition(game.seats[0].battlefieldCards[0])
      expect(JSON.stringify(rule)).toContain('"Kindred"')
    })

    it('Ashiok, Nightmare Weaver -X picks at most one exiled creature across all players and is mandatory when a candidate exists', () => {
      const game = table()
      const ashiok = game.put(1, 'Ashiok, Nightmare Weaver', 'ashiok')
      ashiok.loyaltyCounters = 3
      const b1 = game.put(2, 'Grizzly Bears', 'b1', 'exileCards')
      b1.exiledWithCardId = 'ashiok'
      const b2 = game.put(1, 'Grizzly Bears', 'b2', 'exileCards')
      b2.exiledWithCardId = 'ashiok'
      const act = game.activate('ashiok', { index: 1, xValue: 2 })
      expect(act.ok, act.error).toBe(true)
      game.drain(['b1'])
      // Only 1 creature enters the battlefield (not 2)
      expect(game.zone(1, 'battlefieldCards')).toContain('b1')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('b2')
    })

    it('Sorin, Lord of Innistrad -6 skips a target that became illegal before resolution (CR 608.2b)', () => {
      const game = table()
      const sorin = game.put(1, 'Sorin, Lord of Innistrad', 'sorin')
      sorin.loyaltyCounters = 6
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      const act = game.activate('sorin', { index: 2, targetCardIds: ['bear', 'giant'] })
      expect(act.ok, act.error).toBe(true)
      // Make bear illegal (Hexproof) before resolution
      bear.keywords = [...(bear.keywords ?? []), 'Hexproof']
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('bear')
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
    })

    it('Gyrus, Waker of Corpses uses LKI power when it leaves before its attack trigger resolves (CR 608.2b/h)', () => {
      const game = table()
      const gyrus = game.put(1, 'Gyrus, Waker of Corpses', 'gyrus')
      gyrus.plusOneCounters = 4 // 4/4
      game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards') // 2/2 < 4
      game.trigger([{ type: 'creature-attacks', cardId: 'gyrus', seatId: 1, defenderSeatId: 2 }])
      // Pick target while Gyrus is on battlefield (pending target choice)
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'bear', cardIds: ['bear'] }, getBattlefieldTriggeredAbilities).ok).toBe(true)
      // Now Gyrus dies before resolution -> LKI recorded and removed from battlefield
      recordLastKnownInformation(game.state, 'gyrus', deriveCardCharacteristics(gyrus, game.state.continuousEffects ?? [], game.seats, game.state), gyrus, 1)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'gyrus')
      game.drain(['yes'])
      expect(game.zone(1, 'exileCards')).toContain('bear')
    })

    it('One with the Kami triggers only once (not twice) when a legendary modified creature dies to the legend rule', () => {
      const game = table()
      const g1 = game.put(1, 'The Scarab God', 'god-1')
      g1.plusOneCounters = 1
      const g2 = game.put(1, 'The Scarab God', 'god-2')
      g2.plusOneCounters = 1
      const kami = game.put(1, 'One with the Kami', 'kami')
      kami.attachedToCardId = 'god-1'
      performStateBasedActions(game.seats, game.state)
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['god-1'], value: 'god-1' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
      game.drain()
      const spirits = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Spirit')
      // god-2 was 6/6 (5/5 + 1/+1 counter) -> 6 Spirits once, NOT 12
      expect(spirits).toHaveLength(6)
    })

    it('Raise the Draugr mode 2 still returns the remaining legal target when the first target is exiled before resolution (CR 608.2b)', () => {
      const game = table()
      game.put(1, 'Llanowar Elves', 'elf-1', 'graveyardCards')
      game.put(1, 'Elvish Mystic', 'elf-2', 'graveyardCards')
      const cast = game.cast('Raise the Draugr', { targetCardId: 'elf-1', secondTargetCardId: 'elf-2' }, { modeIndexes: [1] })
      expect(cast.ok, cast.error).toBe(true)
      // Exile elf-1 before Raise the Draugr resolves
      const elf1 = game.seats[0].graveyardCards.find((c: any) => c.id === 'elf-1')
      game.seats[0].graveyardCards = game.seats[0].graveyardCards.filter((c: any) => c.id !== 'elf-1')
      game.seats[0].exileCards.push(elf1)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('elf-2')
    })

    it('Powerleech triggers when an opponent activates a non-{T} artifact ability that sacrifices the artifact as a cost (CR 603.10)', () => {
      const game = table()
      game.put(1, 'Powerleech', 'leech')
      const bomb = game.put(2, 'Aether Spellbomb', 'bomb')
      recordLastKnownInformation(game.state, 'bomb', deriveCardCharacteristics(bomb, game.state.continuousEffects ?? [], game.seats, game.state), bomb, 2)
      game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((c: any) => c.id !== 'bomb')
      const queued = game.trigger([{ type: 'activated-ability-activated', cardId: 'bomb', seatId: 2, hasTapCost: false, sourceZone: 'battlefield' }])
      expect(queued).toBe(1)
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(21)
    })

    it('Fast Forward does not count attacking an opponent planeswalker as attacking that opponent (CR 508.5)', () => {
      const game = table()
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      bear.enteredTurnNumber = 0
      game.put(2, 'Jace Beleren', 'jace')
      attackPlaneswalkerAs(game, 1, 'bear', 'jace')
      expect(game.state.attackedOpponentsThisTurn?.bySeat?.[1] ?? []).toEqual([])
    })

    it('Solemnity prevents combat Infect poison counters and proliferate player counters', () => {
      const game = table()
      game.put(1, 'Solemnity', 'solemnity')
      const elf = game.put(2, 'Glistener Elf', 'elf')
      elf.enteredTurnNumber = 0
      game.attackAs(2, 'elf')
      game.dealCombatDamage()
      expect(game.seats[0].poisonCounters ?? 0).toBe(0)

      // Proliferate also respects Solemnity on player counters
      game.seats[0].poisonCounters = 2
      const cont = createContinuation([{ op: 'proliferate', seatIds: [1] }])
      runContinuation(
        { seats: game.seats, turnState: game.state, stackObject: { controllerSeatId: 1, sourceCardId: 'solemnity' }, events: [] },
        cont,
      )
      expect(game.seats[0].poisonCounters).toBe(2)
    })

    it('returnGraveyardPermanentToBattlefield refuses Instant/Sorcery Kindred cards (CR 304.4 / 307.4)', () => {
      const game = table()
      game.put(1, 'Crib Swap', 'crib', 'graveyardCards')
      const events: any[] = []
      returnGraveyardPermanentToBattlefield(game.seats, game.state, 'crib', game.seats[0], events)
      expect(game.zone(1, 'graveyardCards')).toContain('crib')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('crib')
    })

    it('The Scarab God copy setSubtypes retains Equipment subtype on Lion Sash (CR 205.1a / 205.3d)', () => {
      const game = table()
      game.put(1, 'The Scarab God', 'god')
      game.put(2, 'Lion Sash', 'sash', 'graveyardCards')
      const act = game.activate('god', { index: 0, targetCardId: 'sash' })
      expect(act.ok, act.error).toBe(true)
      game.drain()
      const token = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Lion Sash')
      expect(token?.type_line).toMatch(/Equipment/)
      expect(token?.type_line).toMatch(/Zombie/)
    })
  })
})

describe("rv39-round-39-merge-review", () => {
  // RV39: review of round 39's 274 new `full` names after the merge. Regression tests for the defects it found.

  const NAMES = ['Evolved Sleeper', 'Embiggen', 'Grizzly Bears', 'Hill Giant', 'Nelly Borca, Impulsive Accuser']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const look = (game: any, id: string) => game.view(game.find(id))

  // A table of four: seats 3 and 4 are copies of seat 2 without cards.
  const fourPlayers = () => {
    const game = familyTable(cards) as any
    for (const id of [3, 4]) {
      game.seats.push({ ...structuredClone(game.seats[1]), id, resumeToken: `seat-${id}`, lifeTotal: 20,
        battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [], commandZoneCards: [],
        mainDeck: Array.from({ length: 4 }, (_, index) => ({ ...structuredClone(game.seats[1].mainDeck[0]), id: `deck-${id}-${index}`, ownerSeatId: id })) })
    }
    return game
  }
  const hit = (game: any, sourceCardId: string, targetSeatId: number) => ({ type: 'damage-dealt', sourceCardId, sourceControllerSeatId: game.seatOf(sourceCardId),
    sourceIsCreature: true, targetSeatId, amount: 2, combatDamage: true })

  describe('RV39 round 39 merge review', () => {
    // "becomes" from an activated ability lasts: a `modify` without a duration ends with the turn.
    it('Evolved Sleeper: becoming a Human Cleric 2/2 lasts past the end of the turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Evolved Sleeper', 'sleeper')
      game.act('sleeper', { index: 0 })
      expect(look(game, 'sleeper')).toMatchObject({ power: 2, toughness: 2 })
      game.step('endStep'); game.endTurn()
      expect(look(game, 'sleeper')).toMatchObject({ power: 2, toughness: 2 })
    })

    it('Embiggen: a token creature counts its types, not the word "Token"', () => {
      const game = familyTable(cards) as any
      const bear = game.put(2, 'Grizzly Bears', 'bear')
      Object.assign(bear, { isToken: true, type_line: 'Token Creature — Bear', typeLine: 'Token Creature — Bear' })
      game.run('Embiggen', { targetCardId: 'bear' })
      expect(look(game, 'bear')).toMatchObject({ power: 4, toughness: 4 })
    })

    it('Balor: two modes at once keep dealDamage\'s own seat field; every combination is a valid program', () => {
      const them = { seat: { slot: 'targetSeatId' } }
      const mode = (label: string, steps: any[]) => ({ label, instructions: [{ type: 'effectProgram', label, program: steps,
        targets: [{ seatId: 'targetSeat', requireOpponent: true }], targetSeatId: 'targetSeat' }] })
      const modes = [mode('draw', [{ op: 'draw', players: them, amount: 3 }]),
        mode('damage', [{ op: 'dealDamage', amount: { handSize: them }, targetSeatId: { slot: 'targetSeatId' } }])]
      const combinations = triggerModeCombinations({ min: 1, max: 2, differentPlayers: true }, modes)
      const both = combinations.find((entry: any) => entry.instructions.length === 2)!
      expect(both.instructions[1].secondTargetSeatId).toBe('secondTargetSeat')
      expect(both.instructions[1].program[0]).toMatchObject({ targetSeatId: { slot: 'secondTargetSeatId' }, amount: { handSize: { seat: { slot: 'secondTargetSeatId' } } } })
      for (const entry of combinations) for (const instruction of entry.instructions) expect(validateProgram(instruction.program)).toBeNull()
    })

    it('Nelly Borca: one trigger for each player whose creatures dealt the damage, not one for each player dealt it', () => {
      const setup = () => {
        const game = fourPlayers()
        game.put(1, 'Nelly Borca, Impulsive Accuser', 'nelly')
        game.put(2, 'Grizzly Bears', 'b2')
        game.put(2, 'Hill Giant', 'g2')
        game.put(4, 'Grizzly Bears', 'b4')
        return game
      }
      // Seat 2's creatures hit seats 3 and 4: one controller, one trigger.
      const one = setup()
      one.trigger([hit(one, 'b2', 3), hit(one, 'g2', 4)])
      expect(one.stacked('nelly')).toBe(1)
      // Seats 2 and 4 each hit seat 3: two controllers, each draws, two triggers.
      const two = setup()
      two.trigger([hit(two, 'b2', 3), hit(two, 'b4', 3)])
      expect(two.stacked('nelly')).toBe(2)
    })
  })
})

describe("rv39s-round-38-second-review", () => {
  // RV39S: second review of round 38's 403 new `full` names. Regression tests for the defects it found.

  const NAMES = [
    'Indoraptor, the Perfect Hybrid',
    'Expedited Inheritance',
    'Path of Mettle // Metzali, Tower of Triumph',
    'Hill Giant',
    'Grizzly Bears',
    'Serra Angel',
    'Raging Goblin',
    'Forest',
    'Hercules, Olympian Hero',
    'Screaming Nemesis',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // One simultaneous damage batch: each source deals `amount` to the creature `targetCardId`.
  const batch = (game: any, targetCardId: string, hits: [string, number][]) => hits.map(([sourceCardId, amount]) => ({
    type: 'damage-dealt', sourceCardId, sourceControllerSeatId: game.seatOf(sourceCardId), sourceIsCreature: true,
    targetCardId, targetIsCreature: true, targetControllerSeatId: game.seatOf(targetCardId), amount, combatDamage: true,
  }))

  describe('RV39S round 38 second review', () => {
    it('Indoraptor: Enrage triggers once when several sources deal it damage at the same time', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Indoraptor, the Perfect Hybrid', 'indo')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'b2')
      game.trigger(batch(game, 'indo', [['b1', 2], ['b2', 3]]))
      expect(game.stacked('indo')).toBe(1)
    })

    it('Expedited Inheritance: one trigger per damaged creature, and "that many" is all the damage of the batch', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Expedited Inheritance', 'ei')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 's1')
      game.put(1, 'Serra Angel', 's2')
      game.seats[1].mainDeck = []
      for (let index = 0; index < 8; index += 1) game.put(2, 'Forest', `lib${index}`, 'mainDeck')
      game.trigger(batch(game, 'giant', [['s1', 1], ['s2', 2]]))
      expect(game.stacked('ei')).toBe(1)
      game.drain(['yes'])
      expect(game.zone(2, 'exileCards')).toHaveLength(3)
    })

    it('Path of Mettle: the attack count is part of the trigger event, not checked again as it resolves', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Path of Mettle // Metzali, Tower of Triumph', 'mettle')
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Raging Goblin', 'goblin')
      game.attack('angel', 'goblin')
      expect(game.stacked('mettle')).toBe(1)
      game.kill('goblin')
      game.drain()
      expect(game.find('mettle').isTransformed).toBe(true)
    })

    // The same batching gap swept across every `full` card with a "whenever ... is dealt damage" trigger.
    it('Hercules: "for the first time each turn" counts simultaneous damage as one time, and "that many" is its total', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hercules, Olympian Hero', 'herc')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Raging Goblin', 'b2')
      game.trigger(batch(game, 'herc', [['b1', 2], ['b2', 1]]))
      expect(game.stacked('herc')).toBe(1)
      game.drain()
      expect(game.find('herc').plusOneCounters).toBe(3)
    })

    it('Screaming Nemesis: dealt damage by two sources at once triggers once', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Screaming Nemesis', 'nem')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Raging Goblin', 'b2')
      game.trigger(batch(game, 'nem', [['b1', 2], ['b2', 1]]))
      expect(game.stacked('nem')).toBe(1)
    })
  })
})

describe("rv40-round-40-merge-review", () => {
  const NAMES = [
    'Jiang Yanggu, Alone',
    'Boros Battleshaper',
    'Arashin War Beast',
    'Grizzly Bears',
    'Jace Beleren',
    'Island',
    'Plains',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const nextStep = (game: any, step: string, activeSeatId = 1) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const res: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    for (const k of Object.keys(game.state)) delete game.state[k]
    Object.assign(game.state, res.turnState)
  }

  describe('RV40: Round 40 merge-review fixes', () => {
    it('Jiang Yanggu, Alone: does not trigger when a creature attacks a planeswalker alone, but triggers when attacking a player alone', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Jiang Yanggu, Alone', 'jiang')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'hand-card', 'handCards')
      game.put(1, 'Plains', 'top-card', 'mainDeck')
      game.put(2, 'Jace Beleren', 'jace')
      game.seats[0].battlefieldCards.find((c: any) => c.id === 'bears').summoningSickness = false

      // Attacking a planeswalker alone must NOT trigger Jiang Yanggu.
      game.state.step = 'declareAttackers'
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.state.passedPrioritySeatIds = []
      const atkPw: any = declareAttacker(game.seats, game.state, 1, 'bears', 2, undefined, undefined, 'jace')
      expect(atkPw.ok, atkPw.error).toBe(true)
      const p1Pw: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      expect(p1Pw.ok, p1Pw.error).toBe(true)
      const p2Pw: any = passPriority(game.seats, p1Pw.turnState, 2, getBattlefieldTriggeredAbilities)
      expect(p2Pw.ok, p2Pw.error).toBe(true)
      expect(p2Pw.turnState.stack.filter((s: any) => s.sourceCardId === 'jiang')).toHaveLength(0)

      // Reset combat and attack player 2 alone -> DOES trigger Jiang Yanggu.
      game.state.attackers = []
      game.state.attackersFinalized = false
      game.state.step = 'declareAttackers'
      game.state.prioritySeatId = 1
      game.state.passedPrioritySeatIds = []
      game.seats[0].battlefieldCards.find((c: any) => c.id === 'bears').rotation = 0
      const atkPlayer: any = declareAttacker(game.seats, game.state, 1, 'bears', 2)
      expect(atkPlayer.ok, atkPlayer.error).toBe(true)
      const p1Player: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      expect(p1Player.ok, p1Player.error).toBe(true)
      const p2Player: any = passPriority(game.seats, p1Player.turnState, 2, getBattlefieldTriggeredAbilities)
      expect(p2Player.ok, p2Player.error).toBe(true)
      expect(p2Player.turnState.stack.filter((s: any) => s.sourceCardId === 'jiang')).toHaveLength(1)
    })

    it('Boros Battleshaper: mustAttack and mustBlock expire at end of combat and do not persist into an extra combat phase', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Boros Battleshaper', 'boros')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Grizzly Bears', 'opp-bears')
      const bears = game.seats[0].battlefieldCards.find((c: any) => c.id === 'bears')
      bears.summoningSickness = false

      // Beginning of combat: Boros Battleshaper targets bears as first target (mustAttack/mustBlock this combat).
      nextStep(game, 'precombatMain', 1)
      game.drain(['bears', 'opp-bears'])
      expect(bears.mustAttackCombat).toBe(true)
      expect(bears.mustBlockCombat).toBe(true)

      // First combat: advancing from declareAttackers without attacking with bears is refused.
      game.state.step = 'declareAttackers'
      game.state.prioritySeatId = 1
      const refused: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(refused.ok).toBe(false)

      // Advance past endOfCombat to a second (extra) combat phase on the same turn.
      nextStep(game, 'endOfCombat', 1)
      expect(bears.mustAttackCombat).toBeUndefined()
      expect(bears.mustBlockCombat).toBeUndefined()

      // In the extra combat phase, bears is no longer forced to attack.
      game.state.step = 'declareAttackers'
      game.state.prioritySeatId = 1
      const allowed: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(allowed.ok, allowed.error).toBe(true)
    })

    it('Arashin War Beast: triggers only once when dealing combat damage to two blocking creatures simultaneously', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Arashin War Beast', 'beast')
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Grizzly Bears', 'b2')
      game.put(1, 'Island', 'top-1', 'mainDeck')
      game.put(1, 'Plains', 'top-2', 'mainDeck')

      game.state.step = 'combatDamage'
      game.state.attackers = [{ cardId: 'beast', controllerSeatId: 1, defenderSeatId: 2 }]
      game.state.blockers = [
        { cardId: 'b1', attackerId: 'beast', controllerSeatId: 2 },
        { cardId: 'b2', attackerId: 'beast', controllerSeatId: 2 },
      ]
      const events = [
        { type: 'damage-dealt', sourceCardId: 'beast', sourceControllerSeatId: 1, targetCardId: 'b1', amount: 3, combatDamage: true },
        { type: 'damage-dealt', sourceCardId: 'beast', sourceControllerSeatId: 1, targetCardId: 'b2', amount: 2, combatDamage: true },
      ]
      const queued = queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
      expect(queued).toBe(1)
      game.drain()
      const manifested = game.seats[0].battlefieldCards.filter((c: any) => c.isManifestedFaceDown)
      expect(manifested).toHaveLength(1)
    })
  })
})

describe("rv40s-round-39-second-review", () => {
  const deriveCardCharacteristics = __imp_1_deriveCardCharacteristics
  const NAMES = [
    'Foggy Swamp Visions',
    'Vedalken Orrery',
    'Hill Giant',
    'Ornithopter',
    "Fang, Roku's Companion",
    'Rysorian Badger',
    'Grizzly Bears',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('RV40S: Round 39 second-review fixes', () => {
    it('Foggy Swamp Visions: sacrifices tokens at your next end step, not an opponent end step when cast with flash', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Vedalken Orrery', 'orrery')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(1, 'Ornithopter', 'helper')

      // Seat 2's turn: seat 1 casts Foggy Swamp Visions via Vedalken Orrery.
      game.state.activeSeatId = 2
      game.state.turnNumber = 2
      game.state.step = 'postcombatMain'
      game.state.prioritySeatId = 1
      const cast = game.cast('Foggy Swamp Visions', { targetCardIds: ['giant'] }, { xValue: 1, costs: { payments: [{ cardIds: ['helper'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Hill Giant')).toHaveLength(1)

      // Opponent's end step: token must NOT be sacrificed.
      game.step('postcombatMain', 2)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Hill Giant')).toHaveLength(1)

      // Seat 1's next turn -> seat 1's end step: token IS sacrificed.
      game.state.activeSeatId = 1
      game.state.turnNumber = 3
      game.state.step = 'postcombatMain'
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Hill Giant')).toHaveLength(0)
    })

    it("Fang, Roku's Companion: keeps the Spirit subtype permanently across turns and does not return a second time on a later turn", () => {
      const game = familyTable(cards) as any
      game.put(1, "Fang, Roku's Companion", 'fang')

      // First death: returns and becomes a Spirit permanently.
      const died1 = destroyPermanentForRules(game.seats, game.state, 'fang')
      expect(died1).toBeTruthy()
      game.trigger([died1.event])
      game.drain()
      const returned = game.seats[0].battlefieldCards.find((c: any) => c.id === 'fang')
      expect(returned).toBeTruthy()
      expect(deriveCardCharacteristics(returned, game.state.continuousEffects ?? [], game.seats, game.state).typeLine).toContain('Spirit')

      // Advance past cleanup to the next turn: Spirit subtype must persist.
      game.step('endStep')
      game.drain()
      const nextTurnFang = game.seats[0].battlefieldCards.find((c: any) => c.id === 'fang')
      expect(nextTurnFang).toBeTruthy()
      expect(deriveCardCharacteristics(nextTurnFang, game.state.continuousEffects ?? [], game.seats, game.state).typeLine).toContain('Spirit')

      // Second death on the later turn: already a Spirit, so stays in graveyard.
      const died2 = destroyPermanentForRules(game.seats, game.state, 'fang')
      expect(died2).toBeTruthy()
      game.trigger([died2.event])
      game.drain()
      expect(game.seats[0].battlefieldCards.find((c: any) => c.id === 'fang')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('fang')
    })

    it('Rysorian Badger: choosing 0 targets and answering yes exiles nothing, gains no life, and still assigns normal combat damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Rysorian Badger', 'badger')
      const badger = game.seats[0].battlefieldCards.find((c: any) => c.id === 'badger')
      badger.summoningSickness = false
      game.put(2, 'Grizzly Bears', 'g1', 'graveyardCards')
      const life = [game.seats[0].lifeTotal, game.seats[1].lifeTotal]

      game.attack('badger')
      game.pass(1); game.pass(2)
      // Choose 0 targets for "up to two target creature cards", then answer 'yes' to the may prompt.
      game.answer(1, { values: [] })
      game.drain(['yes'])

      expect(game.seats[0].lifeTotal).toBe(life[0])
      expect(game.zone(2, 'graveyardCards')).toContain('g1')
      game.dealCombatDamage()
      game.drain()
      // CR 118.12: 0 cards exiled means "If you do" did not happen -> Badger still deals its 2 combat damage.
      expect(game.seats[1].lifeTotal).toBe(life[1] - 2)
    })
  })
})

describe("rv41-round-41-merge-review", () => {
  const NAMES = [
    'Weaver of Harmony',
    'Prodigal Sorcerer',
    'Seal of Fire',
    "Chandra's Incinerator",
    'Shock',
    'Demonfire',
    'Spirit of the Labyrinth',
    'Alms Collector',
    "Breathstealer's Crypt",
    'Platinum Emperion',
    'Keeper of the Light',
    "Captain N'ghathrod",
    'Kotose, the Silent Spider',
    'Shieldmage Advocate',
    'Haldan, Avid Arcanist',
    'Dryad Arbor',
    'Grizzly Bears',
    'Island',
    'Forest',
    'Mountain',
    'Plains',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const addSeat3 = (game: any) => {
    game.seats.push({
      ...structuredClone(game.seats[1]),
      id: 3,
      name: 'Seat 3',
      resumeToken: 'seat-3',
      lifeTotal: 40,
      handCards: [],
      battlefieldCards: [],
      graveyardCards: [],
      exileCards: [],
      mainDeck: [],
      commandZoneCards: [],
      sideboard: [],
      counters: {},
    })
  }

  describe('RV41: Round 41 merge-review fixes', () => {
    it('Weaver of Harmony: refuses copying an activated ability from a non-enchantment source, allows enchantment source', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Weaver of Harmony', 'weaver')
      game.put(1, 'Prodigal Sorcerer', 'tim')
      game.put(1, 'Seal of Fire', 'seal')
      for (const c of game.seats[0].battlefieldCards) c.summoningSickness = false

      // Activate Prodigal Sorcerer (non-enchantment) targeting seat 2
      const actTim: any = game.activate('tim', { targetSeatId: 2 })
      expect(actTim.ok, actTim.error).toBe(true)
      const timStackId = game.state.stack.at(-1).id

      // Weaver of Harmony MUST refuse targeting Tim's ability
      const badCopy: any = game.activate('weaver', { targetStackObjectId: timStackId })
      expect(badCopy.ok).toBe(false)

      // Activate Seal of Fire (enchantment) targeting seat 2
      const actSeal: any = game.activate('seal', { targetSeatId: 2 })
      expect(actSeal.ok, actSeal.error).toBe(true)
      const sealStackId = game.state.stack.at(-1).id

      // Weaver of Harmony MUST allow targeting Seal of Fire's ability
      const goodCopy: any = game.activate('weaver', { targetStackObjectId: sealStackId })
      expect(goodCopy.ok, goodCopy.error).toBe(true)
    })

    it("Chandra's Incinerator: trigger can only target a creature/planeswalker controlled by the damaged opponent", () => {
      const game = familyTable(cards) as any
      addSeat3(game)
      game.put(1, "Chandra's Incinerator", 'chandra')
      game.put(2, 'Grizzly Bears', 'p2-bears-1')
      game.put(2, 'Grizzly Bears', 'p2-bears-2')
      game.put(3, 'Grizzly Bears', 'p3-bears')

      // Deal noncombat damage to seat 2
      const cast: any = game.cast('Shock', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()

      // Trigger target prompt MUST only offer seat 2's creatures (not seat 3's)
      expect(game.offered()).toContain('p2-bears-1')
      expect(game.offered()).toContain('p2-bears-2')
      expect(game.offered()).not.toContain('p3-bears')
    })

    it('Demonfire: X=0 deals no damage and does NOT exile the creature if it dies later this turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'keep-not-hellbent', 'handCards')
      game.put(2, 'Grizzly Bears', 'bears')

      const cast: any = game.cast('Demonfire', { targetCardId: 'bears' }, { xValue: 0 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()

      // Destroy Grizzly Bears later this turn: it took 0 damage from Demonfire, so it must go to graveyard, not exile.
      game.kill('bears')
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      expect(game.zone(2, 'exileCards')).not.toContain('bears')
    })

    it('Spirit of the Labyrinth + Alms Collector: prohibited draw cannot be replaced by Alms Collector (CR 101.2 / 614.17c)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Spirit of the Labyrinth', 'spirit')
      game.put(1, 'Alms Collector', 'alms')
      game.put(1, 'Plains', 'p1-top', 'mainDeck')
      game.put(2, 'Island', 'p2-a', 'mainDeck')
      game.put(2, 'Forest', 'p2-b', 'mainDeck')
      game.put(2, 'Mountain', 'p2-c', 'mainDeck')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // Seat 2 draws their 1 allowed card this turn
      const d1: any = performDrawEvent(game.seats, game.state, 2, 1)
      expect(d1.ok).toBe(true)
      expect(d1.drawnCount).toBe(1)

      // Now Seat 2 would draw 2 cards; Spirit prohibits drawing, so Alms Collector must NOT replace it or draw for Seat 1
      const p1HandBefore = game.seats[0].handCards.length
      const p2HandBefore = game.seats[1].handCards.length
      const d2: any = performDrawEvent(game.seats, game.state, 2, 2)
      expect(d2.ok).toBe(true)
      expect(d2.drawnCount).toBe(0)
      expect(game.seats[0].handCards.length).toBe(p1HandBefore)
      expect(game.seats[1].handCards.length).toBe(p2HandBefore)
    })

    it("Breathstealer's Crypt + Platinum Emperion: player whose life total can't change cannot pay 3 life and must discard creature (CR 119.8)", () => {
      const game = familyTable(cards) as any
      game.put(1, "Breathstealer's Crypt", 'crypt')
      game.put(1, 'Platinum Emperion', 'emperion')
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      const res: any = performDrawEvent(game.seats, game.state, 1, 1)
      expect(res.ok, res.error).toBe(true)
      // Must NOT offer "Pay 3 life"; goes straight to discarding the drawn creature card.
      expect(game.choice()?.decision?.prompt ?? '').not.toMatch(/Pay 3 life/i)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.zone(1, 'handCards')).not.toContain('bears')
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('Keeper of the Light: life-total comparison is checked only as activated, not on resolution (CR 608.2b)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Keeper of the Light', 'klight')
      game.seats[0].battlefieldCards[0].summoningSickness = false
      game.seats[0].lifeTotal = 20
      game.seats[1].lifeTotal = 25

      const act: any = game.activate('klight', { targetSeatId: 2 })
      expect(act.ok, act.error).toBe(true)

      // In response, seat 2 drops below seat 1's life total
      game.seats[1].lifeTotal = 15
      game.drain()
      // Ability must still resolve (seat 1 gains 3 life -> 23)
      expect(game.seats[0].lifeTotal).toBe(23)
    })

    it("Captain N'ghathrod, Kotose, and Shieldmage Advocate: graveyard targets with requireOpponent reject controller's own graveyard", () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'own-gy-bears', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'opp-gy-1', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'opp-gy-2', 'graveyardCards')

      const cast: any = game.cast('Kotose, the Silent Spider')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()

      // Kotose ETB target prompt MUST only offer opponent's graveyard cards, never own graveyard
      expect(game.offered()).toContain('opp-gy-1')
      expect(game.offered()).toContain('opp-gy-2')
      expect(game.offered()).not.toContain('own-gy-bears')

      // Shieldmage Advocate: also must reject own graveyard cards
      const g2 = familyTable(cards) as any
      g2.put(1, 'Shieldmage Advocate', 'advocate')
      g2.seats[0].battlefieldCards[0].summoningSickness = false
      g2.put(1, 'Island', 'p1-gy', 'graveyardCards')
      g2.put(2, 'Plains', 'p2-gy', 'graveyardCards')
      const badAdv: any = g2.activate('advocate', { targetCardId: 'p1-gy' })
      expect(badAdv.ok).toBe(false)

      // Captain N'ghathrod: end step trigger must reject own milled creature in graveyard
      const g3 = familyTable(cards) as any
      g3.put(1, "Captain N'ghathrod", 'captain')
      g3.put(1, 'Grizzly Bears', 'own-milled', 'mainDeck')
      g3.put(2, 'Grizzly Bears', 'opp-milled-1', 'mainDeck')
      g3.put(2, 'Grizzly Bears', 'opp-milled-2', 'mainDeck')
      const ev: any[] = []
      millForRules(g3.seats, g3.seats[0], 1, ev, g3.state)
      millForRules(g3.seats, g3.seats[1], 2, ev, g3.state)
      g3.trigger(ev)
      g3.step('postcombatMain', 1)
      expect(g3.offered()).toContain('opp-milled-1')
      expect(g3.offered()).toContain('opp-milled-2')
      expect(g3.offered()).not.toContain('own-milled')
    })

    it('Haldan, Avid Arcanist: allows playing Dryad Arbor (Land Creature) with a fetch counter as a land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Haldan, Avid Arcanist', 'haldan')
      game.put(1, 'Dryad Arbor', 'arbor', 'exileCards')
      const arbor = game.seats[0].exileCards.find((c: any) => c.id === 'arbor')
      arbor.counters = { fetch: 1 }
      arbor.exiledBySeatId = 1

      // Dryad Arbor is a Land Creature: Haldan allows playing ANY land with a fetch counter
      const landGrant = exilePlayStatic(game.seats, game.state, arbor, 1, true)
      expect(landGrant).toBeTruthy()
      // But Haldan still forbids casting creature spells
      game.put(1, 'Grizzly Bears', 'exiled-bears', 'exileCards')
      const exiledBears = game.seats[0].exileCards.find((c: any) => c.id === 'exiled-bears')
      exiledBears.counters = { fetch: 1 }
      exiledBears.exiledBySeatId = 1
      expect(exilePlayStatic(game.seats, game.state, exiledBears, 1, false)).toBeNull()
    })
  })
})

describe("rv42-round-42-review-keywords", () => {
  // RV42: Round 42 merge-review fixes: turn history over a step change, "attacks if able", keyword instances.
  const NAMES = ['Grizzly Bears', 'Hill Giant', 'Goblin Brigand', 'Festival', 'Arrest', 'The Akroan War', 'Judoon Enforcers', 'Verazol, the Split Current',
    'Kavu Titan', 'Burst Lightning', 'Hunter Sliver', 'Sidewinder Sliver', 'Legion Loyalty', 'Jace Beleren', 'Topan Freeblade', 'Aragorn, Hornburg Hero',
    'Indebted Spirit', 'Disenchant', 'Island', 'Silvercoat Lion']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const third = (game: any) => {
    game.seats.push({ ...structuredClone(game.seats[1]), id: 3, name: 'Seat 3', resumeToken: 'seat-3', handCards: [], battlefieldCards: [],
      graveyardCards: [], exileCards: [], mainDeck: [], commandZoneCards: [] })
  }

  describe('RV42: turn history survives a step change', () => {
    // The game makes a new turn state at each step (`{ ...turnState }`): a hidden key would be lost there.
    it('attacked players, tapped permanents, spells cast this game, drawn cards and equips are still known', () => {
      const state: any = { turnNumber: 3 }
      recordAttackerTargetThisTurn(state, 'angel', 2)
      recordPermanentTappedThisTurn(state, 'elf')
      recordSpellCastThisGame(state, 1, 'Approach of the Second Sun')
      noteCardDrawn(state, 1)
      recordEquipActivatedThisTurn(state, 1)
      const next = { ...state }
      expect(hasAttackerAttackedPlayerThisTurn(next, 'angel', 2)).toBe(true)
      expect(hasAttackerAttackedPlayerThisTurn(next, 'angel', 3)).toBe(false)
      expect(isFirstTapThisTurn(next, 'elf')).toBe(true)
      expect(countSpellsCastThisGameNamed(next, 1, 'Approach of the Second Sun')).toBe(1)
      expect(cardsDrawnThisTurn(next, 1)).toBe(1)
      expect(getEquipsActivatedThisTurn(next, 1)).toBe(1)
      expect(JSON.stringify(next)).toBe('{"turnNumber":3}')
    })
  })

  describe('RV42: "attacks if able" when it isn\'t able', () => {
    const declare = (game: any, seatId: number) => {
      game.step('beginningOfCombat', seatId)
      expect(game.state.step).toBe('declareAttackers')
      game.state.attackers = []
    }
    // Finishing the declaration: the next step, and both players passing (the two checks of the game).
    const pass = (game: any, seatId: number): any => {
      const copy = { seats: structuredClone(game.seats), state: structuredClone(game.state) }
      const advanced: any = advanceCombatStep(copy.seats, copy.state, getBattlefieldTriggeredAbilities)
      if (!advanced.ok) return advanced
      return passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities)
    }
    it('an enchanted creature that can\'t attack is not required to; a free one is', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Goblin Brigand', 'brigand')
      declare(game, 1)
      expect(pass(game, 1).ok).toBe(false)
      game.put(2, 'Arrest', 'arrest').attachedToCardId = 'brigand'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker as any)(game.seats, game.state, 1, 'brigand', 2).ok).toBe(false)
      const passed = pass(game, 1)
      expect(passed.ok, passed.error).toBe(true)
    })
    it('Festival: creatures can\'t attack this turn, and nobody is stuck', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Goblin Brigand', 'brigand')
      game.state.playerEffects = [{ id: 'festival', kind: 'creaturesCantAttackThisTurn', seatIds: [1], turnNumber: game.state.turnNumber, expires: 'endOfTurn' }]
      declare(game, 1)
      if ((declareAttacker as any)(game.seats, game.state, 1, 'brigand', 2).ok === false) {
        const passed = pass(game, 1)
        expect(passed.ok, passed.error).toBe(true)
      }
      const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(advanced.ok, advanced.error).toBe(true)
    })
    it('Judoon Enforcers: the second required attacker can\'t attack that player, so it needn\'t', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Judoon Enforcers', 'judoon')
      game.put(1, 'Goblin Brigand', 'one')
      game.put(1, 'Goblin Brigand', 'two')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      declare(game, 1)
      expect(pass(game, 1).ok).toBe(false)
      expect((declareAttacker as any)(game.seats, game.state, 1, 'one', 2).ok).toBe(true)
      expect((declareAttacker as any)(game.seats, game.state, 1, 'two', 2).ok).toBe(false)
      const passed = pass(game, 1)
      expect(passed.ok, passed.error).toBe(true)
    })
  })

  describe('RV42: kicked spells and keyword instances', () => {
    it('Verazol triggers for a kicker paid as an optional cost, not for an unkicked spell', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Verazol, the Split Current', 'verazol').plusOneCounters = 4
      const kicked = game.cast('Kavu Titan', {}, { costs: { optional: ['kicker'] } })
      expect(kicked.ok, kicked.error).toBe(true)
      expect(game.stacked('verazol')).toBe(1)
      const plain = familyTable(cards) as any
      plain.put(1, 'Verazol, the Split Current', 'verazol').plusOneCounters = 4
      expect(plain.cast('Kavu Titan').ok).toBe(true)
      expect(plain.stacked('verazol')).toBe(0)
    })
    it('two Hunter Slivers: two provoke triggers, against a planeswalker too', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hunter Sliver', 'one'); game.put(1, 'Hunter Sliver', 'two')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Jace Beleren', 'jace')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      for (const target of [{ targetSeatId: 2 }, { targetCardId: 'jace' }]) {
        const abilities = (getBattlefieldTriggeredAbilities as any)(game.seats, [{ type: 'creature-attacks', cardId: 'one', seatId: 1, defenderSeatId: 2, ...target }], game.state)
        const provoke = abilities.filter((ability: any) => /Provoke/.test(ability.label) && ability.sourceCardId === 'one')
        expect(provoke).toHaveLength(2)
        expect((provoke[0].effect ?? provoke[0].instructions)[0].defendingSeatId).toBe(2)
      }
    })
    it('two Sidewinder Slivers: a blocking Hill Giant gets -1/-1 twice', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sidewinder Sliver', 'one'); game.put(1, 'Sidewinder Sliver', 'two')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const abilities = (getBattlefieldTriggeredAbilities as any)(game.seats,
        [{ type: 'attacker-blocked', cardId: 'one', targetCardId: 'giant', seatId: 1 }], game.state)
      expect(abilities.filter((ability: any) => /flanking/.test(ability.label) && ability.sourceCardId === 'one')).toHaveLength(2)
    })
    it('two Legion Loyalties: two myriad triggers; one: one', () => {
      for (const count of [1, 2]) {
        const game = familyTable(cards) as any
        third(game)
        for (let index = 0; index < count; index += 1) game.put(1, 'Legion Loyalty', `loyalty${index}`)
        game.put(1, 'Grizzly Bears', 'bears')
        refreshBattlefieldRuleEffects(game.seats, game.state)
        const abilities = (getBattlefieldTriggeredAbilities as any)(game.seats,
          [{ type: 'myriad-triggered', cardId: 'bears', seatId: 1, defendingSeatId: 2 }], game.state)
        expect(abilities.filter((ability: any) => /myriad/.test(ability.label))).toHaveLength(count)
      }
    })
    it('Topan Freeblade with Aragorn: two renown triggers of 1, so one counter', () => {
      const game = familyTable(cards) as any
      const freeblade = game.put(1, 'Topan Freeblade', 'freeblade')
      freeblade.keywords = ['Vigilance', 'Renown']; freeblade.keywordValues = { Renown: 1 }
      game.put(1, 'Aragorn, Hornburg Hero', 'aragorn')
      game.attack('freeblade')
      game.dealCombatDamage('firstStrikeDamage')
      game.drain()
      expect(game.find('freeblade').isRenowned).toBe(true)
      expect(game.find('freeblade').plusOneCounters).toBe(1)
    })
    it('Indebted Spirit: a bestowed Aura put into the graveyard makes a Spirit', () => {
      const game = familyTable(cards) as any
      const spirit = game.put(1, 'Indebted Spirit', 'spirit')
      Object.assign(spirit, { keywords: ['Bestow', 'Afterlife', 'Flying'], keywordValues: { Afterlife: 1 }, isBestowed: true, type_line: 'Enchantment — Aura', attachedToCardId: 'bears' })
      game.put(1, 'Grizzly Bears', 'bears')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.run('Disenchant', { targetCardId: 'spirit' }, {}, [])
      expect(game.zone(1, 'graveyardCards')).toContain('spirit')
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)
    })
  })
})

describe("rv42-round-42-review-objects", () => {
  const performStateBasedActions = __imp_3_performStateBasedActions
  // The coins of Breeches (node:crypto randomInt(2): 1 wins) are fixed per test.
  const coins = { queue: [] as number[] }
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => args.length === 1 && args[0] === 2 && coins.queue.length > 0
      ? coins.queue.shift() : (defaultRandomInt as any)(...args))
  })


  // RV42: Round 42 merge-review fixes: objects that left the battlefield (last known information, flicker, tokens), creatures that
  // die at the same time as the source of a "would die" replacement, permanents that enter without being cast.
  const NAMES = ['Grizzly Bears', 'Hill Giant', 'Goblin Brigand', 'Llanowar Elves', 'Forest', 'Island', 'Sol Ring', 'Bonesplitter', 'Ornithopter', 'Day of Judgment',
    'Cloudshift', 'Disenchant', 'Unsummon', 'Shock', 'Giant Growth', 'Opt', 'Ravenous Slime', 'Kalitas, Traitor of Ghet', 'Head of the Hunt', 'Gisa, Glorious Resurrector', 'Arsenal Thresher', 'Rescuer Sphinx',
    'Phylactery Lich', 'Reality Acid', 'Parallax Dementia', 'Loki, God of Lies', 'Disruption Aura', 'Essence Leak', 'Reins of the Vinesteed', 'Enslave',
    'Kalamax, the Stormsire', 'Stronghold Arena', 'Rapid Fire', 'Gruesome Encore', 'Dismember', 'Beastmaster Ascension', 'Moltensteel Dragon', 'Zombify', 'Breeches, the Blastmaker', 'Pacifism', 'Long River Lurker']
  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const plus = (card: any) => getCounterAmount(card, '+1/+1')
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const upkeep = (game: any, seatId: number, mana: Record<string, number>, answers: any[] = []) => {
    game.step('untap', seatId); game.seats[seatId - 1].manaCounters = { ...ZERO, ...mana }; game.drain(answers)
  }

  describe('RV42: "if it would die, exile it instead" and creatures that die together', () => {
    for (const first of [1, 2]) it(`Kalitas and an opponent's creature destroyed together (Kalitas's seat first: ${first === 1})`, () => {
      const game = table()
      const other = first === 1 ? 2 : 1
      game.put(first, 'Kalitas, Traitor of Ghet', 'kalitas'); game.put(other, 'Hill Giant', 'giant')
      game.view(game.find('kalitas'))
      game.run('Day of Judgment')
      expect(game.zone(other, 'exileCards')).toContain('giant')
      expect(game.zone(first, 'graveyardCards')).toContain('kalitas')
      expect(named(game, first, 'Zombie').length).toBe(1)
    })
    for (const first of [1, 2]) it(`the same with lethal damage (Ravenous Slime's seat ${first})`, () => {
      const game = table()
      const other = first === 1 ? 2 : 1
      game.put(first, 'Ravenous Slime', 'slime').damageMarked = 99; game.put(other, 'Hill Giant', 'giant').damageMarked = 99
      game.view(game.find('slime'))
      performStateBasedActions(game.seats, game.state)
      expect(game.zone(other, 'exileCards')).toContain('giant')
    })
    it('Ravenous Slime gets counters for an exiled token too', () => {
      const game = table()
      game.put(1, 'Ravenous Slime', 'slime'); game.put(2, 'Hill Giant', 'giant').isToken = true; game.put(2, 'Grizzly Bears', 'bears').isToken = true
      game.view(game.find('slime'))
      game.run('Shock', { targetCardId: 'bears' })
      expect(plus(game.find('slime'))).toBe(2)
      game.run('Unsummon', { targetCardId: 'giant' })
      expect(plus(game.find('slime'))).toBe(2)
    })
  })

  describe('RV42: "As this creature enters" without being cast', () => {
    const reanimate = (game: any, name: string, answers: any[]) => {
      game.put(1, name, 'it', 'graveyardCards')
      game.run('Zombify', { targetCardId: 'it' }, {}, answers)
      return game.find('it')
    }
    it('Arsenal Thresher reveals artifact cards', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'r1', 'handCards'); game.put(1, 'Bonesplitter', 'r2', 'handCards')
      expect(plus(reanimate(game, 'Arsenal Thresher', [['r1', 'r2']]))).toBe(2)
    })
    it('Rescuer Sphinx returns another permanent, never itself', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Rescuer Sphinx', 'it', 'graveyardCards')
      expect(game.cast('Zombify', { targetCardId: 'it' }).ok).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id ?? option.value)).toEqual(expect.not.arrayContaining(['it']))
      game.drain([['ring']])
      expect(game.zone(1, 'handCards')).toContain('ring')
      expect(plus(game.find('it'))).toBe(1)
    })
    it('Phylactery Lich puts its counter on an artifact and stays', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring')
      expect(reanimate(game, 'Phylactery Lich', [])).toBeTruthy()
      expect(getCounterAmount(game.find('ring'), 'phylactery')).toBe(1)
      game.drain()
      expect(game.find('it')).toBeTruthy()
    })
  })

  describe('RV42: what an Aura enchanted as it left', () => {
    it('Reality Acid as a token, and returned at once by an effect', () => {
      for (const token of [true, false]) {
        const game = table()
        game.put(2, 'Forest', 'forest'); game.put(2, 'Island', 'island')
        const acid = game.put(1, 'Reality Acid', 'acid'); acid.attachedToCardId = 'forest'; acid.isToken = token
        game.run('Disenchant', { targetCardId: 'acid' })
        expect(game.find('forest')).toBeUndefined()
        expect(game.find('island')).toBeTruthy()
      }
    })
    it('Parallax Dementia: a creature that was flickered is another object', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Parallax Dementia', 'dementia').attachedToCardId = 'bears'
      const cast = game.cast('Disenchant', { targetCardId: 'dementia' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.state.stack.length).toBe(1)
      expect(game.cast('Cloudshift', { targetCardId: 'bears' }).ok).toBe(true)
      game.drain()
      expect(game.find('bears')).toBeTruthy()
    })
    it('Enslave: the creature that left in response still deals its damage', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Enslave', { targetCardId: 'bears' })
      const life = game.seats[1].lifeTotal
      game.step('untap', 1)
      expect(game.state.stack.length).toBe(1)
      game.cast('Unsummon', { targetCardId: 'bears' })
      game.drain()
      expect(game.zone(2, 'handCards')).toContain('bears')
      expect(game.seats[1].lifeTotal).toBe(life - 1)
    })
    it('Reins of the Vinesteed reads the creature as it died (a Goblin only by its type on the battlefield)', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears'); bears.isToken = true
      game.put(1, 'Grizzly Bears', 'other'); game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Reins of the Vinesteed', 'reins').attachedToCardId = 'bears'
      game.run('Dismember', { targetCardId: 'bears' }, {}, ['yes'])
      expect(game.find('reins')?.attachedToCardId).toBe('other')
    })
  })

  describe('RV42: one object, not the card', () => {
    it('Loki: a creature that was flickered in response isn\'t the one that was targeted', () => {
      for (const flicker of [false, true]) {
        const game = table()
        game.put(1, 'Loki, God of Lies', 'loki'); game.put(2, 'Hill Giant', 'giant')
        const cast = game.cast('Giant Growth', { targetCardId: 'giant' })
        expect(cast.ok, cast.error).toBe(true)
        expect(game.state.stack.length).toBe(2)
        if (flicker) game.find('giant').battlefieldExits = 1
        game.drain()
        expect(game.seatOf('giant')).toBe(flicker ? 2 : 1)
      }
    })
    it('Gruesome Encore: a creature that left and came back isn\'t exiled at the end step', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      game.run('Gruesome Encore', { targetCardId: 'giant' })
      expect(game.seatOf('giant')).toBe(1)
      expect(Number.isSafeInteger(game.find('giant').exileAtNextEndStepTurnNumber)).toBe(true)
      game.run('Unsummon', { targetCardId: 'giant' })
      const back = [...game.seats[1].handCards, ...game.seats[0].handCards, ...game.seats[0].exileCards, ...game.seats[1].exileCards].find((card: any) => card.id === 'giant')
      expect(back.exileAtNextEndStepTurnNumber).toBeUndefined()
    })
    it('Kalamax: another instant cast in response, and Kalamax leaving while tapped, change nothing', () => {
      for (const response of ['Giant Growth', 'Unsummon']) {
        const game = table()
        game.put(1, 'Kalamax, the Stormsire', 'kalamax').rotation = 90
        game.put(2, 'Hill Giant', 'giant')
        const cast = game.cast('Shock', { targetCardId: 'giant' })
        expect(cast.ok, cast.error).toBe(true)
        expect(game.state.stack.length).toBe(2)
        const other = game.cast(response, { targetCardId: response === 'Unsummon' ? 'kalamax' : 'giant' }, {}, 2)
        expect(other.ok, other.error).toBe(true)
        for (let guard = 0; guard < 5 && game.state.stack.length > 2; guard += 1) game.resolve()
        if (response === 'Giant Growth') game.state.spellsCastThisTurn?.push({ ...game.state.spellsCastThisTurn[0], id: 'second' })
        game.resolve()
        expect(game.state.stack.some((item: any) => item.spellCopy === true)).toBe(true)
      }
    })
  })

  describe('RV42: costs and timing', () => {
    it('a permanent without a mana cost can\'t be kept by paying it (118.6); {0} can', () => {
      for (const [name, kept] of [['Ornithopter', true], ['Forest', false]] as const) {
        const game = table()
        const host = game.put(2, name, 'host')
        if (name === 'Forest') host.type_line = 'Artifact Land — Forest'
        game.put(1, 'Disruption Aura', 'aura').attachedToCardId = 'host'
        upkeep(game, 2, {}, kept ? ['pay'] : [])
        expect(Boolean(game.find('host'))).toBe(kept)
      }
    })
    it('a Phyrexian symbol is paid with its color or 2 life', () => {
      const game = table()
      game.put(2, 'Moltensteel Dragon', 'dragon') // {4}{R/P}{R/P}
      game.put(1, 'Essence Leak', 'aura').attachedToCardId = 'dragon'
      const life = game.seats[1].lifeTotal
      upkeep(game, 2, { colorless: 4, red: 1 }, ['red+life2'])
      expect(game.find('dragon')).toBeTruthy()
      expect(game.seats[1].lifeTotal).toBe(life - 2)
    })
    it('Rapid Fire can be cast before blockers are declared, not after combat', () => {
      for (const [step, ok] of [['precombatMain', true], ['declareAttackers', true], ['declareBlockers', false], ['postcombatMain', false], ['endStep', false]] as const) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.state.step = step
        expect(game.cast('Rapid Fire', { targetCardId: 'bears' }).ok, step).toBe(ok)
      }
    })
    it('a copied Aura spell may get another target (707.10c)', () => {
      const game = table()
      game.put(1, 'Breeches, the Blastmaker', 'breeches'); game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      coins.queue = [1]
      game.run('Shock', { targetSeatId: 2 })
      game.run('Pacifism', { targetCardId: 'giant' }, {}, ['ring', 'bears'])
      const hosts = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Pacifism').map((card: any) => card.attachedToCardId).sort()
      expect(hosts).toEqual(['bears', 'giant'])
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("rv42-round-42-review-pieces", () => {
  const performStateBasedActions = __imp_3_performStateBasedActions
  // RV42: Round 42 merge-review fixes: life changes in combat, targets and costs of the A11 pieces, the world rule, Auras that
  // enter without being cast, face-down permanents without a name, and choices among a whole library as searches.
  const NAMES = ['Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Plains', "Ajani's Pridemate", "Healer's Hawk", 'Exquisite Blood', 'Valgavoth, Harrower of Souls',
    'Words of War', 'Divination', 'Cloudshift', 'God-Eternal Kefnet', 'Blaze', 'Rasputin, the Oneiromancer', 'Divine Intervention', 'Power Conduit', 'Botanical Brawler',
    'Travel Preparations', 'Krovikan Vampire', 'Exalted Dragon', 'No Quarter', 'Craw Wurm', 'The First Tyrannic War', 'Endless One', 'Hardened Scales', 'Branching Evolution',
    "Sevinne's Reclamation", 'Pacifism', 'Bazaar of Wonders', 'Concordant Crossroads', 'Counterlash', 'Bonecrusher Giant // Stomp', 'Shock', 'Doubling Chant',
    'Stream of Thought', 'Stranglehold', 'Kassandra, Eagle Bearer', 'Verdant Mastery', 'The Five Doctors', 'Distant Memories', 'Mountain', 'Gisa, Glorious Resurrector', 'Fiend Hunter', 'Battering Craghorn']
  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const plus = (card: any) => getCounterAmount(card, '+1/+1')
  const topDeck = (game: any, seatId: number, name: string, id: string) => {
    const seat = game.seats[seatId - 1]
    seat.mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }); seat.deckCount = seat.mainDeck.length
  }
  const inZone = (game: any, seatId: number, zone: string, name: string, id: string) => {
    const seat = game.seats[seatId - 1]
    seat[zone].push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seatId })
  }

  describe('RV42: life lost and gained in combat', () => {
    it("each creature with lifelink is a life gain of its own (Ajani's Pridemate), and combat damage is one life loss (Exquisite Blood)", () => {
      const game = table()
      game.put(1, "Ajani's Pridemate", 'mate'); game.put(1, "Healer's Hawk", 'hawk'); game.put(1, "Healer's Hawk", 'hawk2')
      game.attack('hawk', 'hawk2')
      game.dealCombatDamage(); game.drain()
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(plus(game.find('mate'))).toBe(2)
      const blood = table()
      blood.put(1, 'Exquisite Blood', 'blood'); blood.put(1, 'Grizzly Bears', 'bears'); blood.put(1, 'Hill Giant', 'giant')
      blood.attack('bears', 'giant')
      blood.dealCombatDamage()
      expect(blood.stacked('blood')).toBe(1)
      blood.drain()
      expect(blood.seats[1].lifeTotal).toBe(15)
      expect(blood.seats[0].lifeTotal).toBe(25)
    })
  })

  describe('RV42: the A11 pieces', () => {
    it('Words of War: the target is chosen on activation; one that left and came back is not damaged, the draw is still replaced', () => {
      const game = table()
      game.put(1, 'Words of War', 'war'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('war', {}).ok).toBe(false)
      game.act('war', { targetCardId: 'bears' })
      game.run('Cloudshift', { targetCardId: 'bears' })
      const hand = game.seats[0].handCards.length
      game.run('Divination')
      expect(game.find('bears').damageMarked ?? 0).toBe(0)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it("God-Eternal Kefnet's copy costs {2} less of its total cost, {X} included", () => {
      const game = table()
      game.put(1, 'God-Eternal Kefnet', 'kefnet')
      topDeck(game, 1, 'Blaze', 'blaze')
      game.state.turnNumber += 1; game.state.cardsDrawnThisTurnBySeatId = {}
      game.step('upkeep', 1)
      game.resolve(); game.answer(1, { value: 'yes' })
      const offer = game.choice().decision.options[0]
      game.seats[0].manaCounters = { ...ZERO, red: 2 }
      const copy: any = castSpell(game.seats, game.state, 1, offer.id, offer.spellCard.rulesSpell, { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect', xValue: 3 })
      expect(copy.ok, copy.error).toBe(true)
      game.drain()
      expect(game.seats[0].manaCounters.red).toBe(0)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it("Rasputin's \"Add that much {C}\" is a mana ability", () => {
      const game = table()
      game.put(1, 'Rasputin, the Oneiromancer', 'ras').counters = { dream: 2 }
      const before = 20
      const result = game.activate('ras', { xValue: 2 })
      expect(result.ok, result.error).toBe(true)
      expect(result.manaAbilityResolved).toBe(true)
      expect(game.state.stack).toEqual([])
      expect(game.seats[0].manaCounters.colorless).toBe(before + 2)
      expect(getCounterAmount(game.find('ras'), 'dream')).toBe(0)
    })
    it('Divine Intervention: removing the last counter to pay a cost is "you remove" too', () => {
      const game = table()
      game.put(1, 'Divine Intervention', 'di').counters = { intervention: 1 }
      game.put(1, 'Power Conduit', 'conduit')
      const paid: any = activateLandAbility(game.seats, game.state, 1, 'conduit', 0, 'conduit', undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, 'di', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { intervention: 1 }, 'charge')
      expect(paid.ok, paid.error).toBe(true)
      game.trigger(paid.events); game.drain()
      expect(getCounterAmount(game.find('di'), 'intervention')).toBe(0)
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBeNull()
    })
    it('Botanical Brawler: a permanent that left and came back gets its first counters again', () => {
      const game = table()
      const brawler = game.put(1, 'Botanical Brawler', 'brawler'); game.put(1, 'Grizzly Bears', 'bears')
      brawler.plusOneCounters = 2
      const start = plus(brawler)
      game.state.turnNumber += 1
      game.run('Travel Preparations', { targetCardIds: ['bears'] })
      expect(plus(game.find('brawler'))).toBe(start + 1)
      game.run('Cloudshift', { targetCardId: 'bears' })
      game.run('Travel Preparations', { targetCardIds: ['bears'] })
      expect(plus(game.find('brawler'))).toBe(start + 2)
    })
    it('No Quarter: the blocking creature that left and came back is not destroyed', () => {
      for (const flicker of [false, true]) {
        const game = table()
        game.put(1, 'Craw Wurm', 'wurm'); game.put(2, 'No Quarter', 'quarter'); game.put(2, 'Grizzly Bears', 'bears')
        game.attack('wurm'); game.drain(); game.runTo('declareBlockers')
        block(game, 'bears', 'wurm'); finishBlocks(game)
        expect(game.stacked('quarter')).toBe(1)
        if (flicker) {
          game.find('bears').battlefieldExits = 1
        }
        game.drain()
        expect(Boolean(game.find('bears'))).toBe(flicker)
      }
    })
    it('The First Tyrannic War: counter replacements apply to the +1/+1 counters the creature enters with', () => {
      const game = table()
      game.put(1, 'Branching Evolution', 'evolution')
      for (const id of ['f1', 'f2']) game.put(1, 'Forest', id)
      inZone(game, 1, 'handCards', 'Endless One', 'endless')
      const lands = game.seats[0].battlefieldCards.filter((card: any) => /Land/.test(card.type_line)).length
      game.run('The First Tyrannic War', {}, {}, ['endless'])
      expect(plus(game.find('endless'))).toBe(lands * 2)
    })
  })

  describe('RV42: permanents that enter without being cast', () => {
    it("an Aura: its controller chooses what it enchants (Sevinne's Reclamation and Pacifism); with nothing to enchant it stays in the graveyard", () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Forest', 'forest')
      inZone(game, 1, 'graveyardCards', 'Pacifism', 'pacifism')
      game.run("Sevinne's Reclamation", { targetCardId: 'pacifism' }, {}, ['giant'])
      expect(game.find('pacifism').attachedToCardId).toBe('giant')
      const empty = table()
      for (const seat of empty.seats) seat.battlefieldCards = []
      inZone(empty, 1, 'graveyardCards', 'Pacifism', 'pacifism')
      empty.run("Sevinne's Reclamation", { targetCardId: 'pacifism' })
      performStateBasedActions(empty.seats, empty.state)
      expect(empty.find('pacifism')).toBeUndefined()
      expect(empty.zone(1, 'graveyardCards')).toContain('pacifism')
    })
  })

  describe('RV42: the world rule (704.5k)', () => {
    it('the newest world permanent stays; two that became world permanents together both go', () => {
      const game = table()
      game.put(1, 'Concordant Crossroads', 'old')
      performStateBasedActions(game.seats, game.state)
      expect(game.find('old')).toBeDefined()
      game.put(2, 'Bazaar of Wonders', 'new')
      performStateBasedActions(game.seats, game.state)
      expect(game.find('old')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('old')
      expect(game.find('new')).toBeDefined()
      const both = table()
      both.put(1, 'Concordant Crossroads', 'a'); both.put(2, 'Bazaar of Wonders', 'b')
      performStateBasedActions(both.seats, both.state)
      expect(both.find('a')).toBeUndefined()
      expect(both.find('b')).toBeUndefined()
    })
  })

  describe('RV42: names and types of spells and permanents', () => {
    it('Bazaar of Wonders: a spell cast face down has no name to share', () => {
      for (const morph of [false, true]) {
        const game = table()
        game.put(2, 'Bazaar of Wonders', 'bazaar'); inZone(game, 2, 'graveyardCards', 'Battering Craghorn', 'named')
        const result = game.cast('Battering Craghorn', {}, morph ? { morph: true } : {})
        expect(result.ok, result.error).toBe(true)
        game.trigger(result.events ?? []); game.drain()
        expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Battering Craghorn')).toBe(morph)
      }
    })
    it('Counterlash: a card of two faces may be cast only with a face that shares a type with the countered spell', () => {
      const game = table()
      inZone(game, 1, 'handCards', 'Bonecrusher Giant // Stomp', 'giant')
      game.state.activeSeatId = 2
      game.cast('Shock', { targetSeatId: 1 }, {}, 2)
      const shock = game.state.stack.at(-1).id
      game.state.prioritySeatId = 1
      game.cast('Counterlash', { targetStackObjectId: shock, stackObjectId: shock })
      game.resolve()
      expect(game.offered()).toEqual(['giant'])
      const hand = game.seats[0].handCards.find((card: any) => card.id === 'giant')
      const creature: any = castSpell(game.seats, game.state, 1, 'giant', getCardSpellDefinition(hand), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(creature.ok).toBe(false)
      expect(creature.error).toMatch(/shares no card type/)
      expect(game.zone(1, 'handCards')).toContain('giant')
    })
    it('Doubling Chant: a face-down creature has no name to search for', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      topDeck(game, 1, 'Grizzly Bears', 'second')
      Object.assign(bears, { isMorphedFaceDown: true })
      game.run('Doubling Chant')
      expect(game.find('second')).toBeUndefined()
      const open = table()
      open.put(1, 'Grizzly Bears', 'bears'); topDeck(open, 1, 'Grizzly Bears', 'second')
      open.run('Doubling Chant', {}, {}, ['second'])
      expect(open.find('second')).toBeDefined()
    })
  })

  describe('RV42: a choice among all the cards of a library is a search', () => {
    it('Distant Memories: a player who cannot search finds nothing', () => {
      for (const prohibited of [false, true]) {
        const game = table()
        if (prohibited) game.put(2, 'Stranglehold', 'stranglehold')
        topDeck(game, 1, 'Hill Giant', 'wanted')
        const cast = game.cast('Distant Memories')
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        expect(game.offered().includes('wanted')).toBe(!prohibited)
      }
    })
    it('Stream of Thought shuffles the library even with no card chosen', () => {
      const game = table()
      const before = game.seats[0].mainDeck.map((card: any) => card.id)
      for (let index = 0; index < 40; index += 1) topDeck(game, 1, 'Forest', `extra-${index}`)
      const order = game.seats[0].mainDeck.map((card: any) => card.id)
      game.run('Stream of Thought', { targetSeatId: 2 })
      const after = game.seats[0].mainDeck.map((card: any) => card.id)
      expect(after.length).toBe(before.length + 40)
      expect(after).not.toEqual(order)
    })
  })

  describe('RV42: Krovikan Vampire and objects that left', () => {
    const died = () => {
      const game = table()
      game.put(1, 'Krovikan Vampire', 'krov'); game.put(2, 'Grizzly Bears', 'bears')
      game.trigger([])
      game.state.damageSourceCardIdsByCardThisTurn = { bears: ['krov'] }
      game.kill('bears'); game.drain()
      return game
    }
    it('a card that left the graveyard and was put there again from the hand does not return', () => {
      const game = died()
      const seat = game.seats[1]
      seat.graveyardCards = seat.graveyardCards.filter((card: any) => card.id !== 'bears')
      putCardIntoGraveyard(seat, { ...structuredClone(cards.get('Grizzly Bears')), id: 'bears', ownerSeatId: 2 }, { from: 'hand', seats: game.seats, turnState: game.state })
      game.step('postcombatMain', 1); game.drain()
      expect(game.find('bears')).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
    })
    it('a returned creature that left and came back since is not sacrificed when Krovikan Vampire leaves', () => {
      for (const flicker of [false, true]) {
        const game = died()
        game.step('postcombatMain', 1); game.drain()
        expect(game.seatOf('bears')).toBe(1)
        if (flicker) game.find('bears').battlefieldExits += 1
        game.kill('krov'); game.drain()
        expect(Boolean(game.find('bears'))).toBe(flicker)
      }
    })
  })

  describe('RV42: Exalted Dragon', () => {
    it('the refused attack lists the lands that can be sacrificed; the sacrifice comes back as an event', () => {
      const game = table()
      game.put(1, 'Exalted Dragon', 'dragon'); game.put(1, 'Plains', 'plains'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Island', 'theirs')
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => ['dragon', 'plains', 'bears'].includes(card.id))
      game.step('beginningOfCombat', 1)
      Object.assign(game.state, { attackers: [], blockers: [] })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const declare = (payments?: any) => declareAttacker(game.seats, game.state, 1, 'dragon', 2, undefined, undefined, undefined, payments) as any
      expect(declare().attackSacrificeChoice).toEqual({ options: [{ id: 'plains', name: 'Plains' }], chosenCardIds: [] })
      const attacked = declare({ dragon: { sacrificeCardIds: ['plains'] } })
      expect(attacked.ok, attacked.error).toBe(true)
      expect(attacked.events.map((event: any) => event.cardId)).toContain('plains')
    })
  })

  describe('RV42: cards exiled with a permanent that left and came back', () => {
    it('a flickered Gisa no longer returns the cards the old one exiled', () => {
      for (const flicker of [false, true]) {
        const game = table()
        game.put(1, 'Gisa, Glorious Resurrector', 'gisa'); game.put(2, 'Hill Giant', 'giant')
        refreshBattlefieldRuleEffects(game.seats, game.state)
        game.kill('giant'); game.drain()
        expect(game.zone(2, 'exileCards')).toContain('giant')
        if (flicker) { game.run('Cloudshift', { targetCardId: 'gisa' }); game.drain() }
        expect(game.find('gisa')).toBeTruthy()
        game.state.turnNumber += 2
        game.step('untap', 1); game.drain()
        expect(Boolean(game.find('giant'))).toBe(!flicker)
      }
    })
    it('a flickered Fiend Hunter still returns the card the old one exiled', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.enter('Fiend Hunter', 'hunter')
      game.drain(['giant'])
      expect(game.zone(2, 'exileCards')).toContain('giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Cloudshift', { targetCardId: 'hunter' }); game.drain()
      expect(game.seatOf('giant')).toBe(2)
    })
  })
})
