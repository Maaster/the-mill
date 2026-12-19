// Consolidated test suite (10 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects, getCardSpellDefinition, getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { advanceCombatStep, declareAttacker, passPriority } from '../server/combat-rules.mjs'
import { createRulesRuntimeState, resolveTopOfStack, activateLandAbility, tapBasicLandForMana, playBasicLand as __imp_playBasicLand_2, activateKeywordAbility, castSpell as __imp_castSpell_3 } from '../server/rules-engine.mjs'
import { castFromZonePermissionError } from '../server/engine/costs.mjs'
import { validateCardScriptDefinition } from '../server/engine/card-script-validator.mjs'
import { permanentFaceAbilities } from '../server/card-scripts/compile.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { countTurnHistory, recordTurnHistory } from '../server/engine/turn-history.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { cardDealtDamageThisTurn, cardWasDealtDamageBySpecThisTurn, cardWasDealtExcessDamageThisTurn, countPlayersDealtDamageBySpecThisTurn, damageDealtToCardBySpecThisTurn, lastDamageEventToPlayerThisTurn, playerWasDealtCombatDamageThisGameByName, playerWasDealtDamageBySpecThisTurn, recordDamageEvent } from '../server/engine/damage-history.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { familyTable } from './support/family-table'
import { changeLifeTotalForRules, adjustPermanentCounterForRules } from '../server/rules-state.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { applyAllLandTypes, applyBasicLandSubtypes, applyLoseAllLandTypes, applySupertypeChange } from '../server/engine/layer-helpers.mjs'
import { matchesHexproofFromQuality, matchesStructuredProtection, matchesTargetingRestriction } from '../server/engine/protection-helpers.mjs'
import { withTriggeredManaChoice } from '../server/rules-mana/triggered-mana.mjs'
import { ready } from './support/combat-table'
import { millForRules } from '../server/rules-state/rules-mill.mjs'
import { authoredByNames } from './support/authored-lookup'
const family = authoredByNames(["Glarecaster","Divine Deflection","Refraction Trap","Martyrs of Korlis","Treacherous Greed","Avenging Arrow","Obosh, the Preypiercer","Treacherous Link","Bloatfly Swarm","Dralnu, Lich Lord","Wolverine, Fierce Fighter","Well-Laid Plans"])
const __imp_family_1 = authoredByNames(["Lava Burst","Nefarious Lich","Guard Dogs","Farrel's Mantle","Rhino's Rampage","Barbarian Bully","Suffocation"])

describe("b1-engine-graveyard-cast", () => {
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([
      'Grizzly Bears', 'Lightning Bolt', 'Counterspell', 'Mountain', 'Island', 'Plains', 'Sol Ring', 'Llanowar Elves', 'Hill Giant',
    ])
  })

  function makeTable(): any {
    const copy = (name: string, id: string, ownerSeatId = 1, extra: any = {}) => ({
      ...structuredClone(cards.get(name)),
      id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra,
    })
    const seats: any[] = [1, 2].map((id) => ({
      id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 },
    }))
    const state: any = {
      ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      attackers: [], blockers: [],
    }
    const resolve = () => {
      while (state.stack.length) {
        const result: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
        if (!result.ok) throw new Error(result.error)
      }
    }
    return { seats, state, copy, resolve }
  }

  describe('B1 Phase 1 engine primitives: graveyard-cast, self-cast, static permissions, and Flashback', () => {
    it('validates castFromZones permissions and rejects malformed specs', () => {
      expect(castFromZonePermissionError({ zones: ['graveyard'] })).toBeNull()
      expect(castFromZonePermissionError({
        zones: ['graveyard', 'exile'],
        condition: { compare: { count: { types: ['Creature'], controller: 'you' } }, is: 'gte', to: 1 },
        additionalCostParts: [{ payLife: 2 }, { discard: { count: 1 } }],
        alternativeCost: { mana: { black: 2 }, parts: [{ sacrifice: { filter: { types: ['Creature'] }, count: 1 } }] },
        exileInstead: true,
        entryCounters: [{ counterType: '+1/+1', amount: 2 }, { counterType: 'finality', amount: 1 }],
      })).toBeNull()
      expect(castFromZonePermissionError({ zones: ['hand'] })).not.toBeNull()
      expect(castFromZonePermissionError({ zones: ['graveyard', 'graveyard'] })).not.toBeNull()
      expect(castFromZonePermissionError({ zones: ['graveyard'], bogus: true })).not.toBeNull()
    })

    it('casts a permanent card from graveyard or exile via castFromZones with condition, alt cost, and entry counters', () => {
      const game = makeTable()
      const def = {
        speed: 'sorcery',
        permanentType: 'creature',
        manaCost: { generic: 3, red: 1 },
        castFromZones: [{
          zones: ['graveyard', 'exile'],
          condition: { compare: { count: { types: ['Creature'], controller: 'you' } }, is: 'gte', to: 1 },
          alternativeCost: { mana: { white: 1, blue: 1, black: 1, red: 1, green: 1 } },
          entryCounters: [{ counterType: '+1/+1', amount: 2 }, { counterType: 'finality', amount: 1 }],
        }],
        instructions: [],
      }
      const card = game.copy('Grizzly Bears', 'self-gy', 1)
      game.seats[0].graveyardCards.push(card)

      // Refused when condition (control a creature) is not met.
      const failCond: any = castSpell(game.seats, game.state, 1, 'self-gy', def, {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' })
      expect(failCond.ok).toBe(false)

      // Satisfy condition and cast from graveyard: pays WUBRG, enters with counters, NOT exiled on resolve.
      game.seats[0].battlefieldCards.push(game.copy('Llanowar Elves', 'elf', 1))
      game.seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 0 }
      const okGy: any = castSpell(game.seats, game.state, 1, 'self-gy', def, {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' })
      expect(okGy.ok, okGy.error).toBe(true)
      game.resolve()
      const entered = game.seats[0].battlefieldCards.find((c: any) => c.id === 'self-gy')
      expect(entered).toBeTruthy()
      expect(getCounterAmount(entered, '+1/+1')).toBe(2)
      expect(getCounterAmount(entered, 'finality')).toBe(1)

      // Also castable from exile via the same permission.
      const exileCard = game.copy('Grizzly Bears', 'self-exile', 1)
      game.seats[0].exileCards.push(exileCard)
      game.seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 0 }
      const okEx: any = castSpell(game.seats, game.state, 1, 'self-exile', def, {}, getBattlefieldTriggeredAbilities, { sourceZone: 'exile' })
      expect(okEx.ok, okEx.error).toBe(true)
      game.resolve()
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'self-exile')).toBe(true)
    })

    it('tracks putIntoGraveyard origin zones and supports from/notFrom filters in turnHistory', () => {
      const game = makeTable()
      const fromLib = game.copy('Grizzly Bears', 'from-lib', 1)
      const fromBf = game.copy('Hill Giant', 'from-bf', 1)
      const fromHand = game.copy('Lightning Bolt', 'from-hand', 1)
      putCardIntoGraveyard(game.seats[0], fromLib, { from: 'library', seats: game.seats, turnState: game.state })
      putCardIntoGraveyard(game.seats[0], fromBf, { from: 'battlefield', seats: game.seats, turnState: game.state })
      putCardIntoGraveyard(game.seats[0], fromHand, { from: 'hand', seats: game.seats, turnState: game.state })

      const ctx = { seats: game.seats, turnState: game.state, stackObject: { controllerSeatId: 1 }, bindings: {}, subject: null }
      expect(countTurnHistory(ctx, { event: 'putIntoGraveyard', players: 'you', from: ['hand', 'library'] })).toBe(2)
      expect(countTurnHistory(ctx, { event: 'putIntoGraveyard', players: 'you', notFrom: 'battlefield' })).toBe(2)
      expect(countTurnHistory(ctx, { event: 'putIntoGraveyard', players: 'you', from: 'library' })).toBe(1)
    })

    it('supports flashSacrificeAtCleanup: cast at instant speed sacrifices at cleanup, sorcery speed stays', () => {
      const game = makeTable()
      const flashAuraDef = {
        speed: 'sorcery',
        permanentType: 'creature',
        manaCost: { generic: 1, green: 1 },
        flashSacrificeAtCleanup: true,
        instructions: [],
      }
      // Cast on opponent's turn (outside sorcery timing) -> allowed, sacrificed at cleanup!
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 1
      const instantCard = game.copy('Grizzly Bears', 'flash-cast', 1)
      game.seats[0].handCards.push(instantCard)
      const castRes: any = castSpell(game.seats, game.state, 1, 'flash-cast', flashAuraDef, {}, getBattlefieldTriggeredAbilities)
      expect(castRes.ok, castRes.error).toBe(true)
      game.resolve()
      const perm = game.seats[0].battlefieldCards.find((c: any) => c.id === 'flash-cast')
      expect(perm?.sacrificeAtNextCleanup).toBe(true)

      game.state.step = 'endStep'
      const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(adv.ok).toBe(true)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'flash-cast')).toBe(false)
      expect(game.seats[0].graveyardCards.some((c: any) => c.id === 'flash-cast')).toBe(true)
    })

    it('supports duringYourNextTurn play permission (refused current turn, usable next turn, expires after)', () => {
      const game = makeTable()
      const exiledLand = game.copy('Mountain', 'relay-mtn', 1)
      exiledLand.landImpulsePermission = {
        controllerSeatId: 1,
        sourceCardId: 'relay',
        kind: 'play',
        duration: 'duringYourNextTurn',
        grantedAtTurnNumber: 2,
      }
      game.seats[0].exileCards.push(exiledLand)

      // Same turn (turn 2): refused!
      const sameTurn: any = playBasicLand(game.seats, game.state, 1, 'relay-mtn', { sourceZone: 'landImpulse' })
      expect(sameTurn.ok).toBe(false)

      // Opponent's turn (turn 3): refused!
      game.state.turnNumber = 3
      game.state.activeSeatId = 2
      const oppTurn: any = playBasicLand(game.seats, game.state, 1, 'relay-mtn', { sourceZone: 'landImpulse' })
      expect(oppTurn.ok).toBe(false)

      // Controller's next turn (turn 4): allowed!
      game.state.turnNumber = 4
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      const nextTurn: any = playBasicLand(game.seats, game.state, 1, 'relay-mtn', { sourceZone: 'landImpulse' })
      expect(nextTurn.ok, nextTurn.error).toBe(true)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.id === 'relay-mtn')).toBe(true)
    })

    it('records attacked turnHistory even if attacker leaves battlefield', () => {
      const game = makeTable()
      const attacker = game.copy('Grizzly Bears', 'atk-bear', 1)
      game.seats[0].battlefieldCards.push(attacker)
      game.state.step = 'declareAttackers'
      const res: any = declareAttacker(game.seats, game.state, 1, 'atk-bear', 2)
      expect(res.ok, res.error).toBe(true)
      const p1: any = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
      expect(p1.ok, p1.error).toBe(true)
      const passed: any = passPriority(game.seats, p1.turnState, 2, getBattlefieldTriggeredAbilities)
      expect(passed.ok, passed.error).toBe(true)
      // Remove attacker from battlefield; history still knows a Bear attacked this turn.
      game.seats[0].battlefieldCards = []
      const ctx = { seats: game.seats, turnState: passed.turnState, stackObject: { controllerSeatId: 1, sourceCardId: 'atk-bear' }, bindings: {}, subject: null }
      expect(countTurnHistory(ctx, { event: 'attacked', players: 'you', where: { subtype: 'Bear' } })).toBe(1)
      expect(countTurnHistory(ctx, { event: 'attacked', players: 'you', where: { isSource: true } })).toBe(1)
    })

    it('validates and compiles new player statics (castWithoutPayingManaCost, playLandFromGraveyard, extended playFromTopOfLibrary & grantZoneKeyword)', () => {
      const face = {
        name: 'Test Static',
        oracleText: 'Test',
        typeLine: 'Enchantment',
        manaCost: '{2}{U}',
        permanentSpell: { permanentType: 'enchantment', manaCost: { generic: 2, blue: 1 } },
        abilities: [
          { kind: 'static', affectedPlayers: 'all', playerEffect: { castWithoutPayingManaCost: { cards: { types: ['Creature'], manaValueAtMost: 3 }, asThoughFlash: true } } },
          { kind: 'static', affectedPlayers: 'you', playerEffect: { playLandFromGraveyard: { cards: { putIntoGraveyardThisTurn: { from: 'library' } }, oncePerTurn: true, anyGraveyard: true } } },
          { kind: 'static', affectedPlayers: 'you', playerEffect: { playFromTopOfLibrary: { cards: { types: ['Creature'] }, oncePerTurn: true, asThoughFlash: true, grantHasteUntilEndOfTurn: true } } },
          { kind: 'static', affectedPlayers: 'you', playerEffect: { grantZoneKeyword: { zone: 'graveyard', cards: { subtype: 'Lesson' }, keyword: 'flashback', manaCost: { generic: 1 } } } },
        ],
      }
      expect(validateCardScriptDefinition({ name: 'Test Static', oracleText: 'Test', profile: 'a'.repeat(64), faces: [face] })).toBeNull()
      const compiled = permanentFaceAbilities(face)
      expect(compiled?.playerStatics?.length).toBe(4)
    })
  })
})

describe("b10-damage-primitives", () => {
  describe('B10 damage-history primitives', () => {
    it('tracks per-turn per-source/recipient damage history under non-enumerable Symbols', () => {
      const turnState = { turnNumber: 3 }
      recordDamageEvent(turnState, {
        sourceCardId: 'pirate-1',
        sourceName: 'Pirate One',
        sourceControllerSeatId: 0,
        sourceTypeLine: 'Creature — Human Pirate',
        sourceColors: ['R'],
        sourceIsCreature: true,
        sourceIsSpell: false,
        targetSeatId: 1,
        amount: 2,
        combatDamage: true,
        excessDamage: 0,
      })
      recordDamageEvent(turnState, {
        sourceCardId: 'bolt-1',
        sourceName: 'Lightning Bolt',
        sourceControllerSeatId: 1,
        sourceTypeLine: 'Instant',
        sourceColors: ['R'],
        sourceIsCreature: false,
        sourceIsSpell: true,
        targetCardId: 'bear-1',
        targetControllerSeatId: 0,
        amount: 3,
        combatDamage: false,
        excessDamage: 1,
      })

      // Serialized turnState snapshot must stay clean (no enumerable properties added).
      expect(Object.keys(turnState)).toEqual(['turnNumber'])
      expect(cardDealtDamageThisTurn(turnState, 'pirate-1')).toBe(true)
      expect(cardDealtDamageThisTurn(turnState, 'pirate-1', { combatOnly: true, toPlayer: true })).toBe(true)
      expect(cardDealtDamageThisTurn(turnState, 'bolt-1', { combatOnly: true })).toBe(false)
      expect(cardWasDealtExcessDamageThisTurn(turnState, 'bear-1')).toBe(true)
      expect(cardWasDealtDamageBySpecThisTurn(turnState, 'bear-1', { sourceIsSpell: true, sourceControllerSeatId: 1 })).toBe(true)
      expect(cardWasDealtDamageBySpecThisTurn(turnState, 'bear-1', { sourceSubtypes: ['Wizard'] })).toBe(false)
      expect(damageDealtToCardBySpecThisTurn(turnState, 'bear-1', { sourceControllerSeatId: 1 })).toBe(3)
      expect(countPlayersDealtDamageBySpecThisTurn(turnState, [1, 2], { combatOnly: true, sourceSubtypes: ['Pirate'] })).toBe(1)
      expect(playerWasDealtDamageBySpecThisTurn(turnState, 1, { combatOnly: true, sourceSubtypes: ['Pirate'] }, 2)).toBe(false)
      expect(lastDamageEventToPlayerThisTurn(turnState, 1, { sourceSubtypes: ['Pirate'] })?.sourceCardId).toBe('pirate-1')
      expect(playerWasDealtCombatDamageThisGameByName(turnState, 1, 'Pirate One')).toBe(true)

      // Advancing the turn clears per-turn queries while keeping per-game combat damage by name.
      turnState.turnNumber = 4
      expect(cardDealtDamageThisTurn(turnState, 'pirate-1')).toBe(false)
      expect(cardWasDealtExcessDamageThisTurn(turnState, 'bear-1')).toBe(false)
      expect(playerWasDealtCombatDamageThisGameByName(turnState, 1, 'Pirate One')).toBe(true)
    })
  })
})

describe("b10a-damage-replacement-redirection", () => {
  const OTHERS = [
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Shock', 'Lightning Bolt',
    'Forest', 'Island', 'Plains', 'Swamp', 'Mountain', 'Llanowar Elves', 'Ornithopter',
    'Juggernaut', 'Goblin Piker', 'Walking Corpse', 'Giant Growth',
  ]
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((c) => c.name), ...OTHERS])
  })

  function table(): any {
    const game = familyTable(cards)
    const hit = (sourceCardId: string, to: { seat?: number, card?: string }, amount: number, options: any = {}) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      const controllerSeatId = game.seatOf(sourceCardId) ?? options.controllerSeatId ?? 2
      const error = dealDamageForRules(
        game.seats, game.state,
        { sourceCardId, controllerSeatId, cardSnapshot: options.snapshot },
        { sourceCardId, ...(to.card ? { targetCardId: to.card } : { targetSeatId: to.seat }), ...(options.spec ?? {}) },
        events,
        () => amount,
      )
      expect(error).toBeUndefined()
      game.trigger(events)
      game.drain(options.answers ?? [])
      return events
    }
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const marked = (id: string) => game.find(id)?.damageMarked ?? 0
    const counters = (id: string, type: string) => game.find(id)?.counters?.[type] ?? (type === '+1/+1' ? game.find(id)?.plusOneCounters : 0) ?? 0
    return { ...game, hit, life, marked, counters }
  }

  describe('B10A: damage replacement, prevention, redirection & damage history (12 cards)', () => {
    it('Glarecaster redirects the next time damage would be dealt to it or you to any target, then is used up', () => {
      const g = table()
      g.put(1, 'Glarecaster', 'glare')
      g.put(2, 'Hill Giant', 'giant')
      g.act('glare', { targetSeatId: 2 })
      g.hit('giant', { seat: 1 }, 3)
      expect(g.life(1)).toBe(20)
      expect(g.life(2)).toBe(17)
      // Shield is used up — next damage hits Glarecaster normally.
      g.hit('giant', { card: 'glare' }, 2)
      expect(g.marked('glare')).toBe(2)
    })

    it('Divine Deflection shares one X pool across you and your permanents and deals that much to the chosen target', () => {
      const g = table()
      g.put(1, 'Serra Angel', 'angel')
      g.put(2, 'Hill Giant', 'giant')
      g.run('Divine Deflection', { targetSeatId: 2 }, { xValue: 4 })
      // 2 damage to you -> prevented, 2 dealt to opp, 2 left in pool.
      g.hit('giant', { seat: 1 }, 2)
      expect(g.life(1)).toBe(20)
      expect(g.life(2)).toBe(18)
      // 3 damage to your creature -> 2 prevented (1 gets through), 2 more dealt to opp.
      g.hit('giant', { card: 'angel' }, 3)
      expect(g.marked('angel')).toBe(1)
      expect(g.life(2)).toBe(16)
    })

    it('Refraction Trap prevents next 3 from chosen source and deals that much to any target; trap cost requires opponent red instant/sorcery', () => {
      const g = table()
      g.put(2, 'Hill Giant', 'giant')
      g.put(2, 'Grizzly Bears', 'bears')
      // Alternative cost unavailable before opponent casts a red instant/sorcery.
      const blocked = g.cast('Refraction Trap', { targetSeatId: 2 }, { costs: { alternative: 0 } })
      expect(blocked.ok).toBe(false)
      // Opponent casts Shock (red instant), unlocking {W} alternative cost.
      g.put(1, 'Serra Angel', 'angel')
      const shock = g.cast('Shock', { targetCardId: 'angel' }, {}, 2)
      expect(shock.ok).toBe(true)
      g.drain()
      const trap = g.cast('Refraction Trap', { targetSeatId: 2 }, { costs: { alternative: 0 } })
      expect(trap.ok).toBe(true)
      g.drain(['giant'])
      // Non-chosen source deals damage normally.
      g.hit('bears', { seat: 1 }, 2)
      expect(g.life(1)).toBe(18)
      // Chosen source's 4 damage: 3 prevented, 1 gets through, 3 dealt to opp.
      g.hit('giant', { seat: 1 }, 4)
      expect(g.life(1)).toBe(17)
      expect(g.life(2)).toBe(17)
    })

    it('Martyrs of Korlis redirects artifact damage to itself while untapped, not when tapped or from non-artifacts', () => {
      const g = table()
      const martyr = g.put(1, 'Martyrs of Korlis', 'martyr')
      g.put(2, 'Juggernaut', 'jug')
      g.put(2, 'Hill Giant', 'giant')
      g.hit('jug', { seat: 1 }, 3)
      expect(g.life(1)).toBe(20)
      expect(g.marked('martyr')).toBe(3)
      // Non-artifact damage hits you normally.
      g.hit('giant', { seat: 1 }, 2)
      expect(g.life(1)).toBe(18)
      // Tapped Martyrs doesn't redirect.
      martyr.rotation = 90
      g.hit('jug', { seat: 1 }, 2)
      expect(g.life(1)).toBe(16)
    })

    it('Treacherous Greed requires sacrificing a creature that dealt damage this turn, then draws 3 and drains 3', () => {
      const g = table()
      g.put(1, 'Grizzly Bears', 'bears')
      // Can't sacrifice a creature that hasn't dealt damage this turn.
      const fail = g.cast('Treacherous Greed', {}, { costs: { payments: [{ cardIds: ['bears'] }] } })
      expect(fail.ok).toBe(false)
      // Bears deals damage -> now legal!
      g.hit('bears', { seat: 2 }, 2)
      const handBefore = g.seats[0].handCards.length
      const ok = g.cast('Treacherous Greed', {}, { costs: { payments: [{ cardIds: ['bears'] }] } })
      expect(ok.ok, ok.error).toBe(true)
      g.drain()
      expect(g.find('bears')).toBeUndefined()
      expect(g.seats[0].handCards.length).toBe(handBefore + 3)
      expect(g.life(1)).toBe(23)
      expect(g.life(2)).toBe(15)
    })

    it('Avenging Arrow destroys a creature that dealt damage this turn and rejects one that did not', () => {
      const g = table()
      g.put(2, 'Hill Giant', 'giant')
      g.put(2, 'Grizzly Bears', 'bears')
      expect(g.cast('Avenging Arrow', { targetCardId: 'giant' }).ok).toBe(false)
      g.hit('giant', { seat: 1 }, 3)
      g.run('Avenging Arrow', { targetCardId: 'giant' })
      expect(g.find('giant')).toBeUndefined()
      expect(g.zone(2, 'graveyardCards')).toContain('giant')
    })

    it('Obosh, the Preypiercer doubles damage from odd-MV sources you control only', () => {
      const g = table()
      g.put(1, 'Obosh, the Preypiercer', 'obosh') // MV 5 (odd)
      g.put(1, 'Llanowar Elves', 'elves') // MV 1 (odd)
      g.put(1, 'Grizzly Bears', 'bears') // MV 2 (even)
      g.put(2, 'Llanowar Elves', 'oppElves') // opponent's odd
      g.hit('elves', { seat: 2 }, 1)
      expect(g.life(2)).toBe(18) // doubled to 2
      g.hit('bears', { seat: 2 }, 2)
      expect(g.life(2)).toBe(16) // not doubled
      g.hit('oppElves', { seat: 1 }, 1)
      expect(g.life(1)).toBe(19) // opponent's source not doubled
    })

    it('Treacherous Link redirects all damage dealt to enchanted creature to its controller', () => {
      const g = table()
      g.put(2, 'Hill Giant', 'giant')
      g.put(1, 'Grizzly Bears', 'bears')
      g.run('Treacherous Link', { targetCardId: 'giant' })
      g.hit('bears', { card: 'giant' }, 3)
      expect(g.marked('giant')).toBe(0)
      expect(g.life(2)).toBe(17)
    })

    it('Bloatfly Swarm enters with 5 +1/+1 counters, prevents damage while it has one, removes counters and gives each player rad counters', () => {
      const g = table()
      g.run('Bloatfly Swarm')
      const swarm = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Bloatfly Swarm')
      expect(swarm).toBeTruthy()
      expect(g.counters(swarm.id, '+1/+1')).toBe(5)
      g.put(2, 'Hill Giant', 'giant')
      g.hit('giant', { card: swarm.id }, 3)
      expect(g.marked(swarm.id)).toBe(0)
      expect(g.counters(swarm.id, '+1/+1')).toBe(2)
      expect(g.seats[0].radCounters).toBe(3)
      expect(g.seats[1].radCounters).toBe(3)
      // 4 damage with only 2 counters left: only 2 counters removed -> 2 more rad counters each.
      g.hit('giant', { card: swarm.id }, 4)
      expect(g.seats[0].radCounters).toBe(5)
      expect(g.seats[1].radCounters).toBe(5)
    })

    it('Dralnu, Lich Lord sacrifices permanents instead of taking damage and grants flashback to graveyard instant/sorcery', () => {
      const g = table()
      g.put(1, 'Dralnu, Lich Lord', 'dralnu')
      g.put(1, 'Forest', 'f1')
      g.put(1, 'Island', 'i1')
      g.put(2, 'Hill Giant', 'giant')
      g.hit('giant', { card: 'dralnu' }, 2, { answers: [['f1', 'i1']] })
      expect(g.marked('dralnu')).toBe(0)
      expect(g.find('f1')).toBeUndefined()
      expect(g.find('i1')).toBeUndefined()
      // Tap to grant flashback to Shock in graveyard.
      g.put(1, 'Shock', 'shock', 'graveyardCards')
      g.act('dralnu', { targetCardId: 'shock' })
      const gyShock = g.seats[0].graveyardCards.find((c: any) => c.id === 'shock')
      expect(gyShock?.graveyardFlashbackGrant?.grantedAtTurnNumber).toBe(g.state.turnNumber)
    })

    it('Wolverine, Fierce Fighter fights on ETB and heals all prior damage whenever damage is dealt to him', () => {
      const g = table()
      g.put(2, 'Grizzly Bears', 'bears')
      g.put(2, 'Hill Giant', 'giant')
      g.run('Wolverine, Fierce Fighter', {}, {}, [['bears']])
      const wolv = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Wolverine, Fierce Fighter')
      expect(wolv).toBeTruthy()
      expect(g.find('bears')).toBeUndefined() // 3/5 kills 2/2
      expect(g.marked(wolv.id)).toBe(2)
      // Dealing 3 more damage heals the prior 2 first -> ends with 3 marked (not 5, so survives!).
      g.hit('giant', { card: wolv.id }, 3)
      expect(g.find(wolv.id)).toBeTruthy()
      expect(g.marked(wolv.id)).toBe(3)
    })

    it('Well-Laid Plans prevents damage between creatures sharing a color, not different colors', () => {
      const g = table()
      g.put(1, 'Well-Laid Plans', 'plans')
      g.put(1, 'Grizzly Bears', 'bears') // Green
      g.put(2, 'Llanowar Elves', 'elves') // Green
      g.put(2, 'Hill Giant', 'giant') // Red
      g.hit('elves', { card: 'bears' }, 1)
      expect(g.marked('bears')).toBe(0)
      g.hit('giant', { card: 'bears' }, 1)
      expect(g.marked('bears')).toBe(1)
    })
  })
})

describe("b10d-additive-damage-cards", () => {
  const family = __imp_family_1
  const OTHERS = [
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Shock', 'Lightning Bolt',
    'Forest', 'Island', 'Plains', 'Swamp', 'Mountain', 'Llanowar Elves', 'Glarecaster',
    'Treacherous Link',
  ]
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((c) => c.name), ...OTHERS])
  })

  function table(): any {
    const game = familyTable(cards)
    const hit = (sourceCardId: string, to: { seat?: number, card?: string }, amount: number, options: any = {}) => {
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const events: any[] = []
      const controllerSeatId = game.seatOf(sourceCardId) ?? options.controllerSeatId ?? 2
      const error = dealDamageForRules(
        game.seats, game.state,
        { sourceCardId, controllerSeatId, cardSnapshot: options.snapshot },
        { sourceCardId, ...(to.card ? { targetCardId: to.card } : { targetSeatId: to.seat }), ...(options.spec ?? {}) },
        events,
        () => amount,
      )
      expect(error).toBeUndefined()
      game.trigger(events)
      game.drain(options.answers ?? [])
      return events
    }
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const marked = (id: string) => game.find(id)?.damageMarked ?? 0
    return { ...game, hit, life, marked }
  }

  describe('B10D: additive damage replacement, redirection, history & combat cards (7 cards)', () => {
    it('Lava Burst deals X damage to a creature that cannot be prevented or redirected', () => {
      const g = table()
      g.put(2, 'Serra Angel', 'angel') // 4/4
      // Attach Treacherous Link (redirects all damage dealt to enchanted creature to its controller).
      g.run('Treacherous Link', { targetCardId: 'angel' })
      // Cast Lava Burst for X=3 targeting Serra Angel -> redirection is bypassed, damage hits angel directly!
      g.run('Lava Burst', { targetCardId: 'angel' }, { xValue: 3 })
      expect(g.marked('angel')).toBe(3)
      expect(g.life(2)).toBe(20)
    })

    it('Nefarious Lich exiles graveyard cards instead of damage (or loses if unable), turns life gain into draws, and loses on LTB', () => {
      const g = table()
      g.put(1, 'Nefarious Lich', 'lich')
      g.put(2, 'Hill Giant', 'giant')
      g.put(1, 'Forest', 'g1', 'graveyardCards')
      g.put(1, 'Plains', 'g2', 'graveyardCards')
      g.put(1, 'Swamp', 'g3', 'graveyardCards')
      // 2 damage to you -> exile 2 cards from graveyard instead.
      g.hit('giant', { seat: 1 }, 2, { answers: [['g1', 'g2']] })
      expect(g.life(1)).toBe(20)
      expect(g.seats[0].exileCards.length).toBe(2)
      // Gaining 2 life -> draws 2 cards instead!
      const handBefore = g.seats[0].handCards.length
      const lifeBefore = g.life(1)
      refreshBattlefieldRuleEffects(g.seats, g.state)
      changeLifeTotalForRules(g.seats, g.state, 1, 2)
      expect(g.life(1)).toBe(lifeBefore)
      expect(g.seats[0].handCards.length).toBe(handBefore + 2)
      // 3 more damage with only 1 card in graveyard -> lose the game!
      g.hit('giant', { seat: 1 }, 3)
      expect(g.seats[0].pendingLossReason).toBe('effect')
    })

    it('Guard Dogs prevents all combat damage target creature would deal if it shares a color with chosen permanent', () => {
      const g = table()
      g.put(1, 'Guard Dogs', 'dogs')
      g.put(1, 'Grizzly Bears', 'myGreen')
      g.put(2, 'Llanowar Elves', 'oppGreen')
      g.put(2, 'Hill Giant', 'oppRed')
      // Choose myGreen (green), target oppGreen (green) -> combat damage prevented!
      g.act('dogs', { targetCardId: 'oppGreen' }, [['myGreen']])
      g.state.activeSeatId = 2
      g.state.prioritySeatId = 2
      g.attackAs(2, 'oppGreen', 'oppRed')
      g.dealCombatDamage()
      // Only Hill Giant's 3 gets through; Llanowar Elves's 1 is prevented!
      expect(g.life(1)).toBe(17)
    })

    it("Farrel's Mantle lets unblocked enchanted creature deal power+2 to another creature and assign no combat damage", () => {
      const g = table()
      g.put(1, 'Grizzly Bears', 'bears') // 2/2
      g.put(2, 'Serra Angel', 'angel') // 4/4
      g.run("Farrel's Mantle", { targetCardId: 'bears' })
      g.attack('bears')
      g.runTo('declareBlockers')
      g.pass(1)
      g.pass(2)
      g.drain(['angel', 'yes'])
      expect(g.find('angel')).toBeUndefined() // 2 + 2 = 4 kills 4/4 Serra Angel!
      g.dealCombatDamage()
      expect(g.life(2)).toBe(20) // assigns no combat damage this turn!
    })

    it("Rhino's Rampage pumps +1/+0, fights, and on excess damage triggers reflexive destroy of noncreature artifact MV <= 3", () => {
      const g = table()
      g.put(1, 'Hill Giant', 'giant') // 3/3 -> 4/3
      g.put(2, 'Grizzly Bears', 'bears') // 2/2 -> takes 4 (2 excess!)
      g.put(2, 'Sol Ring', 'ring') // noncreature artifact MV 1
      g.run("Rhino's Rampage", { targetCardId: 'giant', secondTargetCardId: 'bears' }, { hybridManaPayments: ['red'] }, [['ring']])
      expect(g.find('bears')).toBeUndefined()
      expect(g.find('ring')).toBeUndefined()
    })

    it('Barbarian Bully discards at random and gets +2/+2 unless a player takes 4 damage, once per turn', () => {
      const g = table()
      g.put(1, 'Barbarian Bully', 'bully')
      g.put(1, 'Mountain', 'm1', 'handCards')
      g.put(1, 'Mountain', 'm2', 'handCards')
      // Both players decline taking 4 -> Bully gets +2/+2!
      g.act('bully', { costPayments: [{ cardIds: ['m1'] }] }, ['no', 'no'])
      expect(g.view(g.find('bully')).power).toBe(4)
      expect(g.view(g.find('bully')).toughness).toBe(4)
      // Second activation same turn is rejected.
      expect(g.activate('bully', { costPayments: [{ cardIds: ['m2'] }] }).ok).toBe(false)
    })

    it('Suffocation can only be cast after red instant/sorcery damage, deals 4 to its controller, and draws at next upkeep', () => {
      const g = table()
      // Cannot cast before being dealt damage by a red instant/sorcery.
      expect(g.cast('Suffocation').ok).toBe(false)
      // Opponent's Lightning Bolt deals 3 to you.
      g.hit('bolt-snap', { seat: 1 }, 3, {
        controllerSeatId: 2,
        snapshot: { id: 'bolt-snap', name: 'Lightning Bolt', type_line: 'Instant', colors: ['R'] },
      })
      g.run('Suffocation')
      expect(g.life(2)).toBe(16)
    })
  })
})

describe("b11d-reveal-and-life", () => {
  const NAMES = [
    "K'rrik, Son of Yawgmoth", 'Eluge, the Shoreless Sea', 'Cemetery Prowler',
    'Martyr of Frost', 'Martyr of Bones', 'Ravenous Trap', 'Fallaji Wayfarer',
    'Doom Reigns Supreme', 'Zimone, Infinite Analyst',
    // Supporting cards
    'Grizzly Bears', 'Shock', 'Opt', 'Island', 'Plains', 'Swamp', 'Forest', 'Mountain',
    'Cancel', 'Murder', 'Dark Ritual', 'Lightning Bolt', 'Watchwolf', 'Blaze', 'Divination',
    'Mardu Heart-Piercer', 'Green Goblin, Revenant',
  ]

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setMana = (game: any, seatIndex: number, mana: Record<string, number>) => {
    game.seats[seatIndex].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }

  describe("B11D K'rrik, Son of Yawgmoth", () => {
    it('pays 2 life for each {B} in a black spell cost and puts a +1/+1 counter on K\'rrik when casting a black spell', () => {
      const game = familyTable(cards) as any
      const krrik = game.put(1, "K'rrik, Son of Yawgmoth", 'krrik')
      game.put(2, 'Grizzly Bears', 'oppBear')
      // Cast Murder ({1}{B}{B}) paying {1} + 4 life (both {B} paid with life!)
      setMana(game, 0, { colorless: 1 })
      const cast = game.castRaw(1, 'Murder', 'murder', { targetCardId: 'oppBear' }, { phyrexianLifePayments: { black: 2 } })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(16) // 20 - 4
      expect(krrik.plusOneCounters).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('oppBear')
    })
  })

  describe('B11D Eluge, the Shoreless Sea', () => {
    it('sets P/T equal to Islands, puts flood counters making lands Islands, and reduces first instant/sorcery by {U} or {1} per flooded land', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'i1')
      const plains = game.put(1, 'Plains', 'p1')
      const forest = game.put(1, 'Forest', 'f1')
      setMana(game, 0, { blue: 3, colorless: 1 })
      const cast = game.castRaw(1, 'Eluge, the Shoreless Sea', 'eluge', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['p1'])
      const eluge = game.find('eluge')
      // Island + flooded Plains -> 2 Islands -> Eluge is 2/2
      expect(deriveCardCharacteristics(plains, game.state.continuousEffects ?? [], game.seats, game.state).typeLine).toContain('Island')
      expect(deriveCardCharacteristics(eluge, game.state.continuousEffects ?? [], game.seats, game.state).power).toBe(2)
      // Put a second flood counter on Forest too (2 flooded lands -> reduces Divination {2}{U} by {U} + {1} -> costs {1}!)
      adjustPermanentCounterForRules(game.seats[0], forest, 'flood', 1, [])
      game.put(1, 'Island', 'd1', 'mainDeck')
      game.put(1, 'Plains', 'd2', 'mainDeck')
      setMana(game, 0, {})
      expect(game.castRaw(1, 'Divination', 'divFail', {}).ok).toBe(false)
      setMana(game, 0, { colorless: 1 })
      const divOk = game.castRaw(1, 'Divination', 'divOk', {})
      expect(divOk.ok, divOk.error).toBe(true)
    })
  })

  describe('B11D Cemetery Prowler', () => {
    it('exiles a card from a graveyard on ETB and reduces spells sharing a card type by {1} per shared type', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'gyBear', 'graveyardCards')
      setMana(game, 0, { green: 2, colorless: 1 })
      const cast = game.castRaw(1, 'Cemetery Prowler', 'prowler', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['2'])
      expect(game.zone(2, 'exileCards')).toContain('gyBear')
      // Creature spell Grizzly Bears ({1}{G}) shares Creature type -> costs {G} (0 mana fails)
      setMana(game, 0, {})
      expect(game.castRaw(1, 'Grizzly Bears', 'bFail', {}).ok).toBe(false)
      setMana(game, 0, { green: 1 })
      expect(game.castRaw(1, 'Grizzly Bears', 'bOk', {}).ok).toBe(true)
    })
  })

  describe('B11D Martyr of Frost & Martyr of Bones', () => {
    it('Martyr of Frost reveals X blue cards and counters target spell unless controller pays {X}', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Martyr of Frost', 'frost')
      game.put(1, 'Opt', 'blue1', 'handCards')
      game.put(1, 'Cancel', 'blue2', 'handCards')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.mana()
      const oppBear = game.castRaw(2, 'Grizzly Bears', 'oppBear', {})
      expect(oppBear.ok, oppBear.error).toBe(true)
      const stackId = game.state.stack[0].id
      // Seat 2 has only {1} mana left -> cannot pay {2}
      setMana(game, 1, { colorless: 1 })
      game.state.prioritySeatId = 1
      setMana(game, 0, { colorless: 2 })
      // Activate Martyr of Frost with X = 2, revealing blue1 and blue2
      const act = activateLandAbility(game.seats, game.state, 1, 'frost', 0, undefined, 2, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, stackId, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['blue1', 'blue2'] }])
      expect(act.ok, act.error).toBe(true)
      game.drain(['decline'])
      expect(game.zone(2, 'graveyardCards')).toContain('oppBear')
    })

    it('Martyr of Bones reveals X black cards and exiles up to X target cards from a single graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Martyr of Bones', 'bones')
      game.put(1, 'Murder', 'b1', 'handCards')
      game.put(1, 'Dark Ritual', 'b2', 'handCards')
      game.put(2, 'Island', 'gy1', 'graveyardCards')
      game.put(2, 'Plains', 'gy2', 'graveyardCards')
      setMana(game, 0, { colorless: 1 })
      const act = activateLandAbility(game.seats, game.state, 1, 'bones', 0, undefined, 2, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ['gy1', 'gy2'], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['b1', 'b2'] }])
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('gy1')
      expect(game.zone(2, 'exileCards')).toContain('gy2')
    })
  })

  describe('B11D Ravenous Trap, Fallaji Wayfarer, Doom Reigns Supreme, Zimone', () => {
    it('Ravenous Trap costs {0} only if an opponent had 3+ cards put into their graveyard this turn', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Island', 'gy1', 'graveyardCards')
      game.put(2, 'Plains', 'gy2', 'graveyardCards')
      game.put(2, 'Forest', 'gy3', 'graveyardCards')
      // Before 3 cards put into opponent graveyard: alternative cost {0} fails
      setMana(game, 0, {})
      expect(game.castRaw(1, 'Ravenous Trap', 'trapFail', { targetSeatId: 2 }, { costs: { alternative: 0 } }).ok).toBe(false)
      // Put 3 cards into seat 2's graveyard this turn via putCardIntoGraveyard
      for (const [name, id] of [['Island', 'm1'], ['Plains', 'm2'], ['Forest', 'm3']] as const) {
        const c = { ...cards.get(name), id, ownerSeatId: 2 }
        putCardIntoGraveyard(game.seats[1], c, { from: 'library', seats: game.seats, turnState: game.state })
      }
      const ok = game.castRaw(1, 'Ravenous Trap', 'trapOk', { targetSeatId: 2 }, { costs: { alternative: 0 } })
      expect(ok.ok, ok.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual([])
      expect(game.zone(2, 'exileCards').length).toBe(6)
    })

    it('Fallaji Wayfarer is all colors and gives multicolored spells you cast convoke', () => {
      const game = familyTable(cards) as any
      const wayfarer = game.put(1, 'Fallaji Wayfarer', 'wayfarer')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const chars = deriveCardCharacteristics(wayfarer, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(chars.colors.sort()).toEqual(['B', 'G', 'R', 'U', 'W'])
      // Cast Watchwolf ({G}{W}, multicolored) with {0} mana by tapping Wayfarer (white) + Bears (green) via convoke!
      setMana(game, 0, {})
      const cast = game.castRaw(1, 'Watchwolf', 'wolf', {}, { convokeCardIds: ['wayfarer', 'bears'] })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('wolf')
    })

    it('Doom Reigns Supreme drains and adds plan counters on Villain ETB, then sacrifices at 5th counter to exile 5 and offer up to 2 free casts', () => {
      const game = familyTable(cards) as any
      const doom = game.put(1, 'Doom Reigns Supreme', 'doom')
      adjustPermanentCounterForRules(game.seats[0], doom, 'plan', 4, [])
      game.put(2, 'Opt', 'opp1', 'mainDeck')
      game.put(2, 'Grizzly Bears', 'opp2', 'mainDeck')
      game.put(2, 'Island', 'opp3', 'mainDeck')
      game.put(2, 'Plains', 'opp4', 'mainDeck')
      game.put(2, 'Forest', 'opp5', 'mainDeck')
      // Cast a Villain -> triggers drain + 5th plan counter -> sacrifices Doom -> reflexive targets seat 2 -> exiles 5 -> casts opp2 free
      const cast = game.castRaw(1, 'Green Goblin, Revenant', 'goblin', {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain([undefined as any, 'decline'])
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.zone(1, 'graveyardCards')).toContain('doom')
    })

    it('Zimone reduces first X-spell each turn by +1/+1 counters on her and puts two +1/+1 counters on her when cast', () => {
      const game = familyTable(cards) as any
      const zimone = game.put(1, 'Zimone, Infinite Analyst', 'zimone')
      zimone.plusOneCounters = 3
      // Blaze ({X}{R}) with X = 3 normally costs {3}{R}; reduced by 3 -> costs {R}!
      setMana(game, 0, {})
      expect(game.castRaw(1, 'Blaze', 'bFail', { targetSeatId: 2 }, { xValue: 3 }).ok).toBe(false)
      setMana(game, 0, { red: 1 })
      const cast = game.castRaw(1, 'Blaze', 'bOk', { targetSeatId: 2 }, { xValue: 3 })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(zimone.plusOneCounters).toBe(5) // 3 + 2
    })
  })
})

describe("b12-layer-protection-helpers", () => {
  describe('B12 layer-helpers', () => {
    it('adds and removes Snow and Legendary supertypes without duplicating', () => {
      const derived = { typeLine: 'Creature — Human Soldier', keywords: [] }
      expect(applySupertypeChange(derived, { type: 'addSupertype', supertype: 'Legendary' })).toBe(true)
      expect(derived.typeLine).toBe('Legendary Creature — Human Soldier')
      expect(applySupertypeChange(derived, { type: 'addSupertype', supertype: 'Legendary' })).toBe(true)
      expect(derived.typeLine).toBe('Legendary Creature — Human Soldier')
      expect(applySupertypeChange(derived, { type: 'addSupertype', supertype: 'Snow' })).toBe(true)
      expect(derived.typeLine).toBe('Snow Legendary Creature — Human Soldier')
      expect(applySupertypeChange(derived, { type: 'removeSupertype', supertype: 'Snow' })).toBe(true)
      expect(derived.typeLine).toBe('Legendary Creature — Human Soldier')
      expect(applySupertypeChange(derived, { type: 'removeSupertype', supertype: 'Legendary' })).toBe(true)
      expect(derived.typeLine).toBe('Creature — Human Soldier')
    })

    it('overrides basic land subtypes (305.7), loses all land types, and grants all land types', () => {
      const land: any = { typeLine: 'Basic Land — Island', keywords: ['Flying'] }
      expect(applyBasicLandSubtypes(land, ['Mountain', 'Forest', 'Plains'])).toBe(true)
      expect(land.typeLine).toBe('Basic Land — Mountain Forest Plains')
      expect(land.rulesTextAbilitiesRemoved).toBe(true)
      expect(land.keywords).toEqual([])

      const desert = { typeLine: 'Land — Desert Island', keywords: [] }
      expect(applyLoseAllLandTypes(desert)).toBe(true)
      expect(desert.typeLine).toBe('Land')

      const plainLand: any = { typeLine: 'Land', keywords: [] }
      expect(applyAllLandTypes(plainLand)).toBe(true)
      expect(plainLand.allLandTypes).toBe(true)
      expect(plainLand.typeLine).toContain('Plains')
      expect(plainLand.typeLine).toContain('Desert')
      expect(plainLand.typeLine).toContain('Gate')
      expect(plainLand.typeLine).toContain("Urza's")
    })
  })

  describe('B12 protection-helpers', () => {
    const redCreature = { id: 'c1', colors: ['R'], type_line: 'Creature — Goblin', cmc: 2 }
    const blueInstant = { id: 's1', colors: ['U'], type_line: 'Instant', cmc: 1 }
    const artifact = { id: 'a1', colors: [], type_line: 'Artifact', cmc: 3 }

    it('matches structured protections (player, opponents, colors, cardTypes, manaValues, subtypes)', () => {
      expect(matchesStructuredProtection({ kind: 'player', seatId: 2 }, redCreature, null, { sourceSeatId: 2 })).toBe(true)
      expect(matchesStructuredProtection({ kind: 'player', seatId: 2 }, redCreature, null, { sourceSeatId: 1 })).toBe(false)
      expect(matchesStructuredProtection({ kind: 'opponents', ofSeatId: 1 }, redCreature, null, { sourceSeatId: 2 })).toBe(true)
      expect(matchesStructuredProtection({ kind: 'opponents', ofSeatId: 1 }, redCreature, null, { sourceSeatId: 1 })).toBe(false)
      expect(matchesStructuredProtection({ kind: 'colors', colors: ['r', 'g'] }, redCreature, null)).toBe(true)
      expect(matchesStructuredProtection({ kind: 'colors', colors: ['r', 'g'] }, blueInstant, null)).toBe(false)
      expect(matchesStructuredProtection({ kind: 'cardTypes', cardTypes: ['artifact', 'instant'] }, artifact, null)).toBe(true)
      expect(matchesStructuredProtection({ kind: 'manaValues', values: [1, 3] }, artifact, null)).toBe(true)
      expect(matchesStructuredProtection({ kind: 'manaValues', values: [1, 3] }, redCreature, null)).toBe(false)
      expect(matchesStructuredProtection({ kind: 'manaValueNot', value: 2 }, artifact, null)).toBe(true)
      expect(matchesStructuredProtection({ kind: 'manaValueNot', value: 2 }, redCreature, null)).toBe(false)
      expect(matchesStructuredProtection('salamanders', { type_line: 'Creature — Salamander Warrior', colors: ['U'] }, null)).toBe(true)
      expect(matchesStructuredProtection('werewolves', { type_line: 'Creature — Werewolf', colors: ['G'] }, null)).toBe(true)
    })

    it('matches hexproof-from qualities including card types and abilities', () => {
      expect(matchesHexproofFromQuality('artifacts', artifact, null)).toBe(true)
      expect(matchesHexproofFromQuality('creatures', redCreature, null)).toBe(true)
      expect(matchesHexproofFromQuality('creatures', blueInstant, null)).toBe(false)
      expect(matchesHexproofFromQuality('activated and triggered abilities', redCreature, null, { sourceKind: 'ability' })).toBe(true)
      expect(matchesHexproofFromQuality('activated and triggered abilities', blueInstant, null, { sourceKind: 'spell' })).toBe(false)
    })

    it('enforces spell-only and ability-only targeting restrictions', () => {
      const helpers = { findBattlefieldCard: () => null, matchesObject: () => true }
      expect(matchesTargetingRestriction({ only: 'spells' }, [], {}, 2, blueInstant, 'spell', helpers)).toBe(true)
      expect(matchesTargetingRestriction({ only: 'spells' }, [], {}, 2, redCreature, 'ability', helpers)).toBe(false)
      expect(matchesTargetingRestriction({ only: 'abilities' }, [], {}, 2, redCreature, 'ability', helpers)).toBe(true)
      expect(matchesTargetingRestriction({ only: 'abilities' }, [], {}, 2, blueInstant, 'spell', helpers)).toBe(false)
    })
  })
})

describe("b12d-protection-layers-auras", () => {
  const B12D_NAMES = [
    'Glittering Frost',
    'Final Act',
    'Steam Vines',
    'Tallowisp',
    'Primo, the Unbounded',
  ]

  const OTHERS = [
    'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Mountain', 'Plains',
    'Pacifism', 'Jace Beleren', 'Windborn Muse', 'Swords to Plowshares',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...B12D_NAMES, ...OTHERS])
  })
  const table = (): any => familyTable(cards) as any

  describe('B12D glittering frost, final act, steam vines, tallowisp, primo (5)', () => {
    it('Glittering Frost: enchanted land is snow and produces an additional mana of any color when tapped for mana', () => {
      const game = table()
      const forest = game.put(1, 'Forest', 'f')
      expect(game.view(forest).typeLine).not.toContain('Snow')
      game.run('Glittering Frost', { targetCardId: 'f' })
      expect(game.view(forest).typeLine).toContain('Snow')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const res: any = withTriggeredManaChoice(game.state, ['blue'], () => tapBasicLandForMana(game.seats, game.state, 1, 'f'))
      expect(res.ok, res.error).toBe(true)
      expect(game.seats[0].manaCounters.green).toBeGreaterThanOrEqual(1)
      expect(game.seats[0].manaCounters.blue).toBeGreaterThanOrEqual(1)
    })

    it('Final Act: modal choose one or more — destroys creatures/planeswalkers, exiles graveyards, opponents lose all counters', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Jace Beleren', 'jace')
      game.put(2, 'Hill Giant', 'gy', 'graveyardCards')
      game.seats[1].poisonCounters = 4
      game.seats[1].energyCounters = 3
      game.seats[0].poisonCounters = 2

      game.run('Final Act', {}, { modeIndexes: [0, 1, 3, 4] })
      expect(game.find('bear')).toBeUndefined()
      expect(game.find('jace')).toBeUndefined()
      expect(game.seats[1].graveyardCards.length).toBe(0)
      expect(game.seats[1].poisonCounters).toBe(0)
      expect(game.seats[1].energyCounters).toBe(0)
      expect(game.seats[0].poisonCounters).toBe(2)
    })

    it('Steam Vines: when enchanted land becomes tapped, destroys it, deals 1 to controller, and moves Steam Vines to a land of their choice', () => {
      const game = table()
      game.put(2, 'Forest', 'f1')
      game.put(2, 'Island', 'f2')
      game.put(2, 'Mountain', 'f3')
      game.run('Steam Vines', { targetCardId: 'f1' })
      const lifeBefore = game.seats[1].lifeTotal

      game.state.prioritySeatId = 2
      const tap: any = tapBasicLandForMana(game.seats, game.state, 2, 'f1')
      expect(tap.ok, tap.error).toBe(true)
      game.trigger(tap.events ?? [])
      game.drain([['f2']])
      expect(game.find('f1')).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(lifeBefore - 1)
      const vines = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Steam Vines')
      expect(vines?.attachedToCardId).toBe('f2')
    })

    it('Tallowisp: casting a Spirit searches library for an Aura card with enchant creature (rejecting enchant land Auras)', () => {
      const game = table()
      game.put(1, 'Tallowisp', 'wisp')
      game.put(1, 'Pacifism', 'pac', 'mainDeck')
      game.put(1, 'Glittering Frost', 'gf', 'mainDeck')
      game.run('Windborn Muse', {}, {}, ['yes', ['pac']])
      expect(game.zone(1, 'handCards')).toContain('pac')
      expect(game.zone(1, 'handCards')).not.toContain('gf')
    })

    it('Primo, the Unbounded: enters with twice X +1/+1 counters; base-power-0 combat damage creates Fractal with counters equal to damage', () => {
      const game = table()
      game.run('Primo, the Unbounded', {}, { xValue: 2 })
      const primo = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Primo, the Unbounded')
      expect(getCounterAmount(primo, '+1/+1')).toBe(4)

      primo.enteredTurnNumber = 0
      delete primo.controlledSinceTurnNumber
      game.state.turnNumber = (game.state.turnNumber ?? 1) + 2
      game.attack(primo.id)
      game.dealCombatDamage()
      game.drain()
      const fractal = game.tokens(1, 'Fractal')[0]
      expect(fractal).toBeTruthy()
      expect(getCounterAmount(fractal, '+1/+1')).toBe(4)
    })
  })
})

describe("b14a-play-one-of-those", () => {
  const playBasicLand = __imp_playBasicLand_2
  // B14A: "you may play one of those cards" (Unlucky Witness, Flameskull, Fire Lord Ozai).
  const NAMES = ['Unlucky Witness', 'Flameskull', 'Fire Lord Ozai', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = (): any => {
    const game = familyTable(cards) as any
    return game
  }
  // Put a card on top of `seatId`'s library (the last card is the top).
  const onTop = (game: any, seatId: number, name: string, id: string) => {
    const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0 }
    game.seats[seatId - 1].mainDeck.push(card)
    return card
  }
  const exiled = (game: any, seatId: number, id: string) => game.seats[seatId - 1].exileCards.find((card: any) => card.id === id)
  const castFromExile = (game: any, seatId: number, id: string) => {
    game.mana()
    game.state.prioritySeatId = seatId
    const card = exiled(game, seatId, id)
    return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
  }
  const playFromExile = (game: any, seatId: number, id: string) => {
    game.state.prioritySeatId = seatId
    return playBasicLand(game.seats, game.state, seatId, id, { sourceZone: 'landImpulse' }) as any
  }
  // End the turn (its cleanup ends, the next turn begins).
  const endTurn = (game: any) => {
    Object.assign(game.state, { step: 'cleanup', prioritySeatId: game.state.activeSeatId, attackers: [], blockers: [], stack: [] })
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const toMyMain = (game: any) => {
    endTurn(game); endTurn(game)
    Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, landPlayUsedThisTurn: false, landPlaysThisTurn: 0 })
  }

  describe('B14A Unlucky Witness', () => {
    it('dies: exiles the top two cards; casting one of them ends the other\'s permission', () => {
      const game = table(); game.put(1, 'Unlucky Witness', 'witness')
      onTop(game, 1, 'Mountain', 'mtn'); onTop(game, 1, 'Grizzly Bears', 'bears')
      game.kill('witness'); game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['bears', 'mtn']))
      expect(exiled(game, 1, 'bears').landImpulsePermission).toMatchObject({ kind: 'play', duration: 'untilYourNextEndStep' })
      const cast = castFromExile(game, 1, 'bears')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
      // The other card can't be played any more.
      expect(playFromExile(game, 1, 'mtn').ok).toBe(false)
      expect(exiled(game, 1, 'mtn').landImpulsePermission).toBeUndefined()
    })
    it('playing the land instead ends the spell\'s permission', () => {
      const game = table(); game.put(1, 'Unlucky Witness', 'witness')
      onTop(game, 1, 'Mountain', 'mtn'); onTop(game, 1, 'Grizzly Bears', 'bears')
      game.kill('witness'); game.drain()
      const played = playFromExile(game, 1, 'mtn')
      expect(played.ok, played.error).toBe(true)
      expect(castFromExile(game, 1, 'bears').ok).toBe(false)
    })
  })

  describe('B14A Flameskull', () => {
    it('dies: exiles itself and the top card; one of them may be played until the end of your next turn', () => {
      const game = table(); game.put(1, 'Flameskull', 'skull')
      onTop(game, 1, 'Grizzly Bears', 'bears')
      game.kill('skull'); game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['skull', 'bears']))
      expect(game.zone(1, 'graveyardCards')).not.toContain('skull')
      // On your next turn, cast Flameskull: the other card can't be cast any more.
      toMyMain(game)
      expect(game.state.turnNumber).toBe(4)
      const cast = castFromExile(game, 1, 'skull')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('skull')
      expect(castFromExile(game, 1, 'bears').ok).toBe(false)
    })
    it('if it is no longer in the graveyard, nothing is exiled; it can\'t block', () => {
      const game = table(); game.put(1, 'Flameskull', 'skull')
      onTop(game, 1, 'Grizzly Bears', 'bears')
      game.kill('skull')
      // It leaves the graveyard before the trigger resolves.
      const graveyard = game.seats[0].graveyardCards
      game.seats[0].handCards.push(...graveyard.splice(graveyard.findIndex((card: any) => card.id === 'skull'), 1))
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual([])
      expect(game.seats[0].mainDeck.at(-1).id).toBe('bears')
      const blocker = game.put(1, 'Flameskull', 'skull2')
      expect(game.view(blocker).keywords).toContain('Can\'t block')
      expect(game.view(blocker).keywords).toContain('Flying')
    })
    it('the permission ends after your next turn', () => {
      const game = table(); game.put(1, 'Flameskull', 'skull')
      onTop(game, 1, 'Grizzly Bears', 'bears')
      game.kill('skull'); game.drain()
      toMyMain(game); toMyMain(game)
      expect(castFromExile(game, 1, 'bears').ok).toBe(false)
      expect(castFromExile(game, 1, 'skull').ok).toBe(false)
    })
  })

  describe('B14A Fire Lord Ozai', () => {
    it('attacks: sacrifice another creature to add {R} equal to its power; declining adds nothing', () => {
      const game = table(); game.put(1, 'Fire Lord Ozai', 'ozai'); game.put(1, 'Hill Giant', 'giant'); ready(game, 'ozai')
      game.seats[0].manaCounters.red = 0
      game.attack('ozai'); game.drain([['giant']])
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      expect(game.seats[0].manaCounters.red).toBe(3)
      const declined = table(); declined.put(1, 'Fire Lord Ozai', 'ozai'); declined.put(1, 'Hill Giant', 'giant'); ready(declined, 'ozai')
      declined.seats[0].manaCounters.red = 0
      declined.attack('ozai'); declined.drain([[]])
      expect(declined.zone(1, 'battlefieldCards')).toContain('giant')
      expect(declined.seats[0].manaCounters.red).toBe(0)
    })
    it('{6}: exiles the top card of each opponent\'s library; one of them may be played free this turn', () => {
      const game = table(); game.put(1, 'Fire Lord Ozai', 'ozai')
      onTop(game, 2, 'Hill Giant', 'their-giant')
      game.act('ozai')
      expect(exiled(game, 1, 'their-giant')).toBeDefined()
      expect(game.seats[0].mainDeck.length).toBe(4)
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      game.state.prioritySeatId = 1
      const card = exiled(game, 1, 'their-giant')
      const cast = castSpell(game.seats, game.state, 1, 'their-giant', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('their-giant')
    })
    it('the {6} permission ends with the turn', () => {
      const game = table(); game.put(1, 'Fire Lord Ozai', 'ozai')
      onTop(game, 2, 'Hill Giant', 'their-giant')
      game.act('ozai')
      toMyMain(game)
      expect(castFromExile(game, 1, 'their-giant').ok).toBe(false)
    })
  })
})

describe("b14b-no-piece-and-will", () => {
  const castSpell = __imp_castSpell_3
  const playBasicLand = __imp_playBasicLand_2
  // B14A/B14B: Sins of the Past, Yawgmoth's Will, Gaea's Will, Magus of the Will, Hazezon, Shaper of Sand,
  // Captain N'ghathrod, Mysterio, Master of Illusion, Bridge from Below, Augur of Autumn.
  const NAMES = [
    'Sins of the Past', "Yawgmoth's Will", "Gaea's Will", 'Magus of the Will',
    'Hazezon, Shaper of Sand', "Captain N'ghathrod", 'Mysterio, Master of Illusion',
    'Bridge from Below', 'Augur of Autumn',
    'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Llanowar Elves',
    'Sol Ring', 'Island', 'Mountain', 'Sunscorched Desert', 'Plains',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = (): any => familyTable(cards) as any
  const endTurn = (game: any) => {
    Object.assign(game.state, { step: 'cleanup', prioritySeatId: game.state.activeSeatId, attackers: [], blockers: [], stack: [] })
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const castFrom = (game: any, seatId: number, card: any, sourceZone: string, targets: any = {}) => {
    game.state.prioritySeatId = seatId
    return castSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone }) as any
  }

  describe('B14A Sins of the Past', () => {
    it('casts target instant/sorcery from your graveyard free this turn, exiling both it and Sins of the Past', () => {
      const game = table()
      const bolt = game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      const bears = game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      // Non-instant/sorcery target refused.
      expect(game.cast('Sins of the Past', { targetCardId: bears.id }).ok).toBe(false)
      const cast = game.run('Sins of the Past', { targetCardId: bolt.id })
      expect(cast.ok).toBe(true)
      // Sins of the Past exiled itself.
      expect(game.zone(1, 'exileCards')).toContain('Sins of the Past-spell')
      // Cast bolt with zero mana!
      for (const c of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[c] = 0
      const freeBolt = castFrom(game, 1, bolt, 'graveyardPermission', { targetSeatId: 2 })
      expect(freeBolt.ok, freeBolt.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'exileCards')).toContain('bolt')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bolt')
    })
  })

  describe("B14A Yawgmoth's Will / Gaea's Will / Magus of the Will", () => {
    it("Yawgmoth's Will: lets you play lands and cast spells from your GY this turn, and exiles cards put into your GY", () => {
      const game = table()
      const mtn = game.put(1, 'Mountain', 'mtn', 'graveyardCards')
      const bolt = game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      const bear = game.put(1, 'Grizzly Bears', 'bear', 'battlefieldCards')
      game.run("Yawgmoth's Will")
      // Yawgmoth's Will itself was exiled instead of going to GY (its replacement is active as it finishes resolving, or after).
      const played = playBasicLand(game.seats, game.state, 1, mtn.id, { sourceZone: 'graveyard' }) as any
      expect(played.ok, played.error).toBe(true)
      expect(game.zone(1, 'battlefieldCards')).toContain('mtn')
      const castBolt = castFrom(game, 1, bolt, 'graveyardPermission', { targetSeatId: 2 })
      expect(castBolt.ok, castBolt.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(1, 'exileCards')).toContain('bolt')
      // A creature dying this turn goes to exile instead of graveyard.
      game.kill(bear.id); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('bear')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bear')
      // Permission ends next turn.
      endTurn(game); endTurn(game)
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      const bolt2 = game.put(1, 'Lightning Bolt', 'bolt2', 'graveyardCards')
      expect(castFrom(game, 1, bolt2, 'graveyardPermission', { targetSeatId: 2 }).ok).toBe(false)
    })

    it("Gaea's Will: uncastable from hand, suspends 4 for {G}, grants Will effect when cast off suspend", () => {
      const game = table()
      const gw = game.put(1, "Gaea's Will", 'gw', 'handCards')
      expect(game.castRaw(1, "Gaea's Will", 'gw-hand', {}).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
      const sus = activateKeywordAbility(game.seats, game.state, 1, gw.id, 'suspend') as any
      expect(sus.ok, sus.error).toBe(true)
      expect(game.seats[0].exileCards.find((c: any) => c.id === 'gw')).toMatchObject({ timeCounters: 4, suspendInExile: true })
      for (let i = 0; i < 4; i += 1) {
        game.state.turnNumber += 1
        game.step('untap')
        for (let g = 0; g < 20 && game.state.stack.length && !game.state.pendingKeywordChoice; g += 1) game.resolve()
      }
      const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'gw')
      const bolt = game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      const cast = castFrom(game, 1, exiled, 'effect')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.mana()
      const castBolt = castFrom(game, 1, bolt, 'graveyardPermission', { targetSeatId: 2 })
      expect(castBolt.ok, castBolt.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('bolt')
    })

    it('Magus of the Will: {2}{B}, {T}, Exile self grants Will effect this turn', () => {
      const game = table()
      const magus = game.put(1, 'Magus of the Will', 'magus'); ready(game, 'magus')
      const bolt = game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.act(magus.id)
      expect(game.zone(1, 'exileCards')).toContain('magus')
      const castBolt = castFrom(game, 1, bolt, 'graveyardPermission', { targetSeatId: 2 })
      expect(castBolt.ok, castBolt.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('bolt')
    })
  })

  describe('B14B Hazezon, Shaper of Sand', () => {
    it('lets you play Desert lands (not non-Deserts) from GY and creates two 1/1 Sand Warriors when a Desert enters', () => {
      const game = table()
      game.put(1, 'Hazezon, Shaper of Sand', 'hazezon')
      const desert = game.put(1, 'Sunscorched Desert', 'd1', 'graveyardCards')
      desert.produced_mana = ['C']
      desert.landRulesDefinition = getCardLandRulesDefinition(desert)
      const plains = game.put(1, 'Plains', 'p1', 'graveyardCards')
      // Non-Desert refused from graveyard.
      expect((playBasicLand(game.seats, game.state, 1, plains.id, { sourceZone: 'graveyard' }) as any).ok).toBe(false)
      // Desert allowed from graveyard and triggers two Sand Warrior tokens.
      const played = playBasicLand(game.seats, game.state, 1, desert.id, { sourceZone: 'graveyard' }) as any
      expect(played.ok, played.error).toBe(true)
      game.trigger([{ type: 'permanent-entered', cardId: desert.id, seatId: 1, ownerSeatId: 1, cardName: desert.name, name: desert.name, typeLine: desert.type_line, sourceZone: 'graveyard' }])
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('d1')
      expect(game.tokens(1, 'Sand Warrior').length).toBe(2)
    })
  })

  describe("B14B Captain N'ghathrod", () => {
    it('gives Horrors menace, mills on combat damage, and reanimates opponent artifact/creature milled this turn at end step', () => {
      const game = table()
      const cap = game.put(1, "Captain N'ghathrod", 'cap'); ready(game, 'cap')
      expect(game.view(cap).keywords).toContain('Menace')
      // Put a creature on top of seat 2's library so combat damage mills it.
      const oppBear = { ...structuredClone(cards.get('Grizzly Bears')), id: 'opp-bear', ownerSeatId: 2 }
      const oppRing = { ...structuredClone(cards.get('Sol Ring')), id: 'opp-ring', ownerSeatId: 2 }
      const oppBolt = { ...structuredClone(cards.get('Lightning Bolt')), id: 'opp-bolt', ownerSeatId: 2 }
      game.seats[1].mainDeck.push(oppBolt, oppRing, oppBear)
      game.attack('cap')
      game.dealCombatDamage()
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['opp-bear', 'opp-ring', 'opp-bolt']))
      // Also put a creature into seat 2's GY from hand — NOT from library, so ineligible!
      const fromHand = { ...structuredClone(cards.get('Hill Giant')), id: 'opp-hand', ownerSeatId: 2 }
      putCardIntoGraveyard(game.seats[1], fromHand, { from: 'hand', seats: game.seats, turnState: game.state })
      // End step triggers: choose opp-ring (artifact milled this turn).
      game.step('postcombatMain')
      const offered = game.offered()
      expect(offered).toContain('opp-bear')
      expect(offered).toContain('opp-ring')
      expect(offered).not.toContain('opp-bolt')
      expect(offered).not.toContain('opp-hand')
      game.drain(['opp-ring'])
      expect(game.zone(1, 'battlefieldCards')).toContain('opp-ring')
    })
  })

  describe('B14B Mysterio, Master of Illusion', () => {
    it('creates a 3/3 Illusion Villain for each nontoken Villain you control and exiles them when Mysterio leaves', () => {
      const game = table()
      // Mysterio enters (he himself is a nontoken Villain!) plus another nontoken Villain (or just Mysterio = 1, test with 2).
      const other = game.put(1, 'Mysterio, Master of Illusion', 'v1')
      other.name = 'Other Villain'
      game.enter('Mysterio, Master of Illusion', 'mysterio')
      game.drain()
      const illusions = game.tokens(1, 'Illusion Villain')
      expect(illusions.length).toBe(2)
      expect(game.view(illusions[0])).toMatchObject({ power: 3, toughness: 3 })
      // When Mysterio leaves, both tokens are exiled.
      game.kill('mysterio'); game.drain()
      expect(game.tokens(1, 'Illusion Villain').length).toBe(0)
    })
  })

  describe('B14B Bridge from Below', () => {
    it('in graveyard: creates a 2/2 Zombie when your nontoken creature dies, and exiles itself when an opponent creature dies', () => {
      const game = table()
      game.put(1, 'Bridge from Below', 'bridge', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'my-bear')
      game.kill('my-bear'); game.drain()
      expect(game.tokens(1, 'Zombie').length).toBe(1)
      // Token dying does not create a Zombie.
      const zId = game.tokens(1, 'Zombie')[0].id
      game.kill(zId); game.drain()
      expect(game.tokens(1, 'Zombie').length).toBe(0)
      // Opponent creature dying exiles Bridge from Below.
      game.put(2, 'Grizzly Bears', 'opp-bear')
      game.kill('opp-bear'); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('bridge')
      expect(game.zone(1, 'graveyardCards')).not.toContain('bridge')
    })

    it('on battlefield: does not trigger', () => {
      const game = table()
      game.put(1, 'Bridge from Below', 'bridge', 'battlefieldCards')
      game.put(1, 'Grizzly Bears', 'my-bear')
      game.kill('my-bear'); game.drain()
      expect(game.tokens(1, 'Zombie').length).toBe(0)
    })
  })

  describe('B14B Augur of Autumn', () => {
    it('lets you play lands from top, and casts creatures from top only with Coven (3+ different powers)', () => {
      const game = table()
      game.put(1, 'Augur of Autumn', 'augur') // power 2
      const mtn = { ...structuredClone(cards.get('Mountain')), id: 'top-mtn', ownerSeatId: 1 }
      game.seats[0].mainDeck.push(mtn)
      const landPlay = playBasicLand(game.seats, game.state, 1, mtn.id, { sourceZone: 'libraryTop' }) as any
      expect(landPlay.ok, landPlay.error).toBe(true)
      // Top is now a creature; only 1 creature (power 2) -> Coven NOT met.
      const bear = { ...structuredClone(cards.get('Grizzly Bears')), id: 'top-bear', ownerSeatId: 1 }
      game.seats[0].mainDeck.push(bear)
      expect(castFrom(game, 1, bear, 'libraryTop').ok).toBe(false)
      // Add power 1 (Llanowar Elves) and power 3 (Hill Giant) -> 3 distinct powers (1, 2, 3)!
      game.put(1, 'Llanowar Elves', 'elf')
      game.put(1, 'Hill Giant', 'giant')
      const castBear = castFrom(game, 1, bear, 'libraryTop')
      expect(castBear.ok, castBear.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('top-bear')
    })
  })
})

describe("b14c-zone-moves-and-no-piece", () => {
  // B14C (12 cards): Fraying Sanity, Stormfront Riders, Lord of the Void, Smirking Spelljacker,
  // Skyclave Shade, Barrin, Tolarian Archmage, Bonecache Overseer, Stonebinder's Familiar,
  // Dutiful Knowledge Seeker, Laelia, the Blade Reforged, Ketramose, the New Dawn, Discerning Taste.
  const NAMES = [
    'Fraying Sanity', 'Stormfront Riders', 'Lord of the Void', 'Smirking Spelljacker',
    'Skyclave Shade', 'Barrin, Tolarian Archmage', 'Bonecache Overseer', "Stonebinder's Familiar",
    'Dutiful Knowledge Seeker', 'Laelia, the Blade Reforged', 'Ketramose, the New Dawn', 'Discerning Taste',
    'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Lightning Bolt', 'Island', 'Mountain', 'Forest',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const table = (): any => {
    const game = familyTable(cards) as any
    for (const seat of game.seats) {
      for (let i = 0; i < 12; i += 1) {
        seat.mainDeck.push({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${i}`, ownerSeatId: seat.id })
      }
    }
    return game
  }
  const onTop = (game: any, seatId: number, name: string, id: string) => {
    const c = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0 }
    game.seats[seatId - 1].mainDeck.push(c)
    return c
  }
  const castFrom = (game: any, seatId: number, card: any, sourceZone: string, targets: any = {}, extra: any = {}) => {
    game.mana()
    game.state.prioritySeatId = seatId
    return castSpell(game.seats, game.state, seatId, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone, ...extra }) as any
  }

  describe('B14C Fraying Sanity', () => {
    it('mills enchanted player at end step equal to cards put into their GY this turn', () => {
      const game = table()
      game.run('Fraying Sanity', { targetSeatId: 2 })
      // Put 2 cards into seat 2's graveyard this turn.
      putCardIntoGraveyard(game.seats[1], { ...structuredClone(cards.get('Island')), id: 'g1', ownerSeatId: 2 }, { from: 'hand', seats: game.seats, turnState: game.state })
      putCardIntoGraveyard(game.seats[1], { ...structuredClone(cards.get('Island')), id: 'g2', ownerSeatId: 2 }, { from: 'library', seats: game.seats, turnState: game.state })
      const deckBefore = game.seats[1].mainDeck.length
      game.step('postcombatMain'); game.drain()
      expect(game.seats[1].mainDeck.length).toBe(deckBefore - 2)
    })
  })

  describe('B14C Lord of the Void', () => {
    it('exiles top 7 of damaged player library and puts a creature onto battlefield under your control', () => {
      const game = table()
      game.put(1, 'Lord of the Void', 'lord'); ready(game, 'lord')
      onTop(game, 2, 'Serra Angel', 'opp-angel')
      game.attack('lord'); game.dealCombatDamage(); game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('opp-angel')
      expect(game.seats[1].exileCards.length).toBe(6)
    })
  })

  describe('B14C Skyclave Shade', () => {
    it('enters with two +1/+1 counters when kicked; landfall on your turn lets you cast it from GY', () => {
      const game = table()
      const shade = game.put(1, 'Skyclave Shade', 'shade', 'graveyardCards')
      // Refused before landfall.
      expect(castFrom(game, 1, shade, 'graveyardPermission').ok).toBe(false)
      // Landfall on your turn grants graveyard cast permission.
      game.enter('Mountain', 'm1'); game.drain()
      const cast = castFrom(game, 1, shade, 'graveyardPermission', {}, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const bf = game.find('shade')
      expect(bf).toBeDefined()
      expect(bf.plusOneCounters).toBe(2)
      expect(game.view(bf).keywords).toContain("Can't block")
    })
  })

  describe('B14C Barrin, Tolarian Archmage', () => {
    it('bounces another creature on entry and draws at end step if a permanent returned to your hand this turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'my-bear')
      game.enter('Barrin, Tolarian Archmage', 'barrin')
      game.drain(['my-bear'])
      expect(game.zone(1, 'handCards')).toContain('my-bear')
      const handBefore = game.seats[0].handCards.length
      game.step('postcombatMain'); game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      // Negative case: without a permanent returned to hand, end step does not draw.
      const g2 = table()
      g2.put(1, 'Barrin, Tolarian Archmage', 'barrin')
      const h2 = g2.seats[0].handCards.length
      g2.step('postcombatMain'); g2.drain()
      expect(g2.seats[0].handCards.length).toBe(h2)
    })
  })

  describe('B14C Bonecache Overseer', () => {
    it('activates only if 3+ cards left your GY this turn (or Food sacrificed)', () => {
      const game = table()
      game.put(1, 'Bonecache Overseer', 'overseer'); ready(game, 'overseer')
      // Refused with 0 cards left GY.
      expect(game.activate('overseer').ok).toBe(false)
      // Exile 3 cards from GY -> 3 cards left GY this turn!
      for (let i = 1; i <= 3; i += 1) {
        game.put(1, 'Island', `gy-${i}`, 'graveyardCards')
        game.trigger([{ type: 'card-moved', cardId: `gy-${i}`, from: 'graveyard', to: 'exile', seatId: 1 }])
      }
      const handBefore = game.seats[0].handCards.length
      game.act('overseer')
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      expect(game.seats[0].lifeTotal).toBe(19)
    })
  })

  describe("B14C Stonebinder's Familiar / Dutiful Knowledge Seeker / Laelia / Ketramose", () => {
    it("Stonebinder's Familiar: gets +1/+1 counter once per turn when a card is exiled during your turn", () => {
      const game = table()
      game.put(1, "Stonebinder's Familiar", 'dog')
      game.trigger([{ type: 'card-exiled', cardId: 'x1', seatId: 1 }])
      game.drain()
      expect(game.find('dog').plusOneCounters).toBe(1)
      // Second exile same turn does not trigger again (once per turn).
      game.trigger([{ type: 'card-exiled', cardId: 'x2', seatId: 1 }])
      game.drain()
      expect(game.find('dog').plusOneCounters).toBe(1)
    })

    it('Dutiful Knowledge Seeker: {3} puts GY card on bottom of library, triggering +1/+1 counter', () => {
      const game = table()
      game.put(1, 'Dutiful Knowledge Seeker', 'fox')
      game.put(2, 'Grizzly Bears', 'opp-bear', 'graveyardCards')
      game.act('fox', { targetCardId: 'opp-bear' })
      expect(game.seats[1].mainDeck[0].id).toBe('opp-bear')
      expect(game.find('fox').plusOneCounters).toBe(1)
    })

    it('Laelia, the Blade Reforged: attack exiles top card to play and triggers +1/+1 counter', () => {
      const game = table()
      game.put(1, 'Laelia, the Blade Reforged', 'laelia'); ready(game, 'laelia')
      onTop(game, 1, 'Grizzly Bears', 'top-bear')
      game.attack('laelia'); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('top-bear')
      expect(game.find('laelia').plusOneCounters).toBe(1)
    })

    it('Ketramose, the New Dawn: draws and loses 1 life when card exiled from GY/BF during your turn', () => {
      const game = table()
      game.put(1, 'Ketramose, the New Dawn', 'ketra')
      const handBefore = game.seats[0].handCards.length
      game.trigger([{ type: 'creature-exiled', cardId: 'c1', seatId: 2 }])
      game.drain()
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      expect(game.seats[0].lifeTotal).toBe(19)
    })
  })

  describe('B14C Discerning Taste', () => {
    it('puts 1 of top 4 into hand, rest into GY, gains life equal to greatest power among creatures milled', () => {
      const game = table()
      onTop(game, 1, 'Grizzly Bears', 'c1') // 2/2
      onTop(game, 1, 'Serra Angel', 'c2')   // 4/4
      onTop(game, 1, 'Hill Giant', 'c3')    // 3/3
      onTop(game, 1, 'Mountain', 'c4')      // land
      game.run('Discerning Taste', {}, {}, [['c4']])
      expect(game.zone(1, 'handCards')).toContain('c4')
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['c1', 'c2', 'c3']))
      expect(game.seats[0].lifeTotal).toBe(24) // greatest power among c1(2), c2(4), c3(3) = 4
    })
  })
})
