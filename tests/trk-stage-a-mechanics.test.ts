import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  cardHasRule,
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { matchesObject } from '../server/engine/filters.mjs'
import { arePermanentsPreventedFromPhasingIn } from '../server/engine/domains/zone-and-target-rules.mjs'
import { evaluateCondition, evaluateQuantity } from '../server/engine/quantities.mjs'
import { dilemmasFacedThisTurn } from '../server/engine/damage-history.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { advanceCombatStep, passPriority } from '../server/combat-rules.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  resolvePendingKeywordChoice,
} from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const CARD_NAMES = [
  'Grizzly Bears',
  'Hill Giant',
  'Sol Ring',
  'Darksteel Citadel',
  'Shock',
  'Counterspell',
  'Boros Charm',
  'Cayth, Famed Mechanist',
  'Black Market Connections',
  'Energize',
  'Scotty, Miracle Worker',
  'Seven of Nine',
  'Borg Queen, Perfection Manifest',
  'The Best of Both Worlds',
  'Ferocious Colonist',
  'Plains',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap(CARD_NAMES)
})

function putLibraryCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.mainDeck.push(card)
  seat.deckCount = seat.mainDeck.length
  return card
}

function putGraveyardCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.graveyardCards.push(card)
  seat.graveyardCount = seat.graveyardCards.length
  return card
}

function putHandCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  return card
}

function putToken(game: any, seatId: number, spec: Record<string, any>) {
  const seat = game.seats[seatId - 1]
  const token = {
    isToken: true,
    ownerSeatId: seatId,
    enteredTurnNumber: 0,
    rotation: 0,
    counters: {},
    keywords: [],
    colors: [],
    ...spec,
  }
  seat.battlefieldCards.push(token)
  seat.battlefieldCount = seat.battlefieldCards.length
  return token
}

function castCard(game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) {
  const def = getCardSpellDefinition(card)
  return castSpell(
    game.seats, game.state, seatId, card.id, def,
    targets, getBattlefieldTriggeredAbilities, choices,
  ) as any
}

describe('TRK/TRC Stage A shared mechanics & anchor cards', () => {
  describe('Assimilate (CR 701.72)', () => {
    it('The Best of Both Worlds (CR 701.72a/c): assimilates opponent nonartifact creature, buffs artifact creatures on II, and blinks assimilated Borg back under owner on III', () => {
      const game = familyTable(cards) as any
      const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
      const oppOther = game.put(2, 'Hill Giant', 'opp-giant')
      game.state.attackers = [{ cardId: oppBears.id, defendingSeatId: 1 }]

      // Cast The Best of Both Worlds -> Chapter I targets oppBears
      const castRes = game.run('The Best of Both Worlds', {}, {}, [oppBears.id])
      expect(castRes.ok).toBe(true)
      const saga = game.seats[0].battlefieldCards.find((c: any) => c.name === 'The Best of Both Worlds')
      expect(saga).toBeDefined()

      // Chapter I: seat 1 gained control of oppBears, removed from combat, +1/+1 counter, Borg Artifact Creature (no Bear), linked to saga
      expect(game.seatOf(oppBears.id)).toBe(1)
      expect(game.state.attackers).toHaveLength(0)
      expect(oppBears.plusOneCounters).toBe(1)
      expect(oppBears.assimilatedWithCardId).toBe(saga.id)

      const derivedI = deriveCardCharacteristics(oppBears, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(derivedI.typeLine).toMatch(/\bArtifact\b/)
      expect(derivedI.typeLine).toMatch(/\bCreature\b/)
      expect(derivedI.typeLine).toMatch(/\bBorg\b/)
      expect(derivedI.typeLine).not.toMatch(/\bBear\b/)
      expect(derivedI.power).toBe(3)
      expect(derivedI.toughness).toBe(3)

      const filterCtx = {
        seats: game.seats,
        turnState: game.state,
        bindings: {},
        subject: null,
        stackObject: { controllerSeatId: 1, sourceCardId: saga.id },
      }
      expect(matchesObject(filterCtx, oppBears, game.seats[0], { assimilatedWithSource: true })).toBe(true)
      expect(matchesObject(filterCtx, oppOther, game.seats[1], { assimilatedWithSource: true })).toBe(false)

      // Advance to seat 1's next precombatMain -> Chapter II (+2/+2 to artifact creatures you control until end of turn)
      putLibraryCard(game, 1, 'Plains', 'lib-1')
      putLibraryCard(game, 2, 'Plains', 'lib-2')
      game.endTurn()
      game.endTurn()
      game.step('draw', 1)
      game.drain()

      const derivedII = deriveCardCharacteristics(oppBears, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(derivedII.power).toBe(5)
      expect(derivedII.toughness).toBe(5)

      // Advance to seat 1's following precombatMain -> Chapter III blinks assimilated Borg under owner's control
      putLibraryCard(game, 1, 'Plains', 'lib-3')
      putLibraryCard(game, 2, 'Plains', 'lib-4')
      game.endTurn()
      game.endTurn()
      game.step('draw', 1)
      game.drain()

      expect(game.seatOf(oppBears.id)).toBe(2)
      const returned = game.find(oppBears.id)
      expect(returned.plusOneCounters ?? 0).toBe(0)
      expect(returned.assimilatedWithCardId).toBeUndefined()
      const derivedIII = deriveCardCharacteristics(returned, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(derivedIII.typeLine).toMatch(/\bBear\b/)
      expect(derivedIII.typeLine).not.toMatch(/\bBorg\b/)
      expect(derivedIII.power).toBe(2)
      expect(derivedIII.toughness).toBe(2)
    })

    it('Borg Queen, Perfection Manifest (CR 701.72b): assimilates opponent graveyard creature as a Borg artifact creature with +1/+1 counter and buffs artifact creatures +2/+0', () => {
      const game = familyTable(cards) as any
      const oppGiant = putGraveyardCard(game, 2, 'Hill Giant', 'opp-gy-giant')

      const res = game.run('Borg Queen, Perfection Manifest', {}, {}, [oppGiant.id])
      expect(res.ok).toBe(true)

      expect(game.seatOf(oppGiant.id)).toBe(1)
      expect(game.seats[1].graveyardCards.some((c: any) => c.id === oppGiant.id)).toBe(false)
      const assimilated = game.find(oppGiant.id)
      expect(assimilated.plusOneCounters).toBe(1)

      // 3/3 Hill Giant + 1/+1 counter + 2/+0 from Borg Queen static = 6/4 Borg Artifact Creature
      const derived = deriveCardCharacteristics(assimilated, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(derived.typeLine).toMatch(/\bArtifact\b/)
      expect(derived.typeLine).toMatch(/\bCreature\b/)
      expect(derived.typeLine).toMatch(/\bBorg\b/)
      expect(derived.typeLine).not.toMatch(/\bGiant\b/)
      expect(derived.power).toBe(6)
      expect(derived.toughness).toBe(4)
    })
  })

  describe('Beam me up (CR 702.196)', () => {
    it('Energize: casts from graveyard with printed beamMeUpCost, requires returning a controlled creature, and exiles on resolve', () => {
      const game = familyTable(cards) as any
      const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
      const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
      const energize = putGraveyardCard(game, 1, 'Energize', 'gy-energize')

      // Summary exposes printed beamMeUpCost
      const summary = getZoneSpellSummary(energize, game.seats, game.state, game.seats[0], 'graveyard')
      expect(summary?.beamMeUpCost).toEqual({ generic: 3, blue: 1 })

      // Missing creature to return is rejected
      const badNoCreature = castCard(game, 1, energize, { targetCardId: oppGiant.id }, { sourceZone: 'beamMeUp' })
      expect(badNoCreature.ok).toBe(false)

      // Opponent's creature cannot be returned
      const badOppCreature = castCard(game, 1, energize, { targetCardId: oppGiant.id }, {
        sourceZone: 'beamMeUp',
        beamMeUpReturnCardId: oppGiant.id,
      })
      expect(badOppCreature.ok).toBe(false)

      // Returning own creature succeeds, bounces opponent's creature, and exiles Energize on resolve
      const ok = castCard(game, 1, energize, { targetCardId: oppGiant.id }, {
        sourceZone: 'beamMeUp',
        beamMeUpReturnCardId: myBears.id,
      })
      expect(ok.ok).toBe(true)
      expect(game.zone(1, 'handCards')).toContain(myBears.id)
      expect(game.seatOf(myBears.id)).toBeUndefined()

      game.drain()
      expect(game.zone(2, 'handCards')).toContain(oppGiant.id)
      expect(game.zone(1, 'exileCards')).toContain(energize.id)
      expect(game.zone(1, 'graveyardCards')).not.toContain(energize.id)
    })

    it('Energize: exiles a beamed-up spell if countered while on the stack (CR 702.196a)', () => {
      const game = familyTable(cards) as any
      const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
      const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
      const energize = putGraveyardCard(game, 1, 'Energize', 'gy-energize')
      const counterspell = putHandCard(game, 2, 'Counterspell', 'opp-counter')

      const castRes = castCard(game, 1, energize, { targetCardId: oppGiant.id }, {
        sourceZone: 'beamMeUp',
        beamMeUpReturnCardId: myBears.id,
      })
      expect(castRes.ok).toBe(true)
      const energizeStackId = game.state.stack[0].id

      game.pass(1)
      const counterRes = castCard(game, 2, counterspell, { stackObjectId: energizeStackId })
      expect(counterRes.ok).toBe(true)
      game.drain()

      expect(game.zone(1, 'exileCards')).toContain(energize.id)
      expect(game.zone(1, 'graveyardCards')).not.toContain(energize.id)
      expect(game.seatOf(oppGiant.id)).toBe(2)
    })

    it('Scotty, Miracle Worker: grants beam me up during your main phase, excludes sole Scotty (CR 702.196b), and allows beaming up a Scotty when two are controlled', () => {
      const game = familyTable(cards) as any
      const scotty1 = game.put(1, 'Scotty, Miracle Worker', 'scotty-1')
      const bears = game.put(1, 'Grizzly Bears', 'my-bears')
      const shockGy = putGraveyardCard(game, 1, 'Shock', 'gy-shock')
      const bearGy = putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-bear')

      // During seat 1's main phase: instant/sorcery gets beamMeUpCost + sole Scotty excluded; creature card does not
      const shockSummary = getZoneSpellSummary(shockGy, game.seats, game.state, game.seats[0], 'graveyard')
      expect(shockSummary?.beamMeUpCost).toEqual({ red: 1 })
      expect(shockSummary?.beamMeUpExcludeCardIds).toEqual([scotty1.id])

      const bearSummary = getZoneSpellSummary(bearGy, game.seats, game.state, game.seats[0], 'graveyard')
      expect(bearSummary?.beamMeUpCost).toBeUndefined()

      // Sole Scotty cannot be returned to pay for his own granted beam me up
      const rejectSelf = castCard(game, 1, shockGy, { targetSeatId: 2 }, {
        sourceZone: 'beamMeUp',
        beamMeUpReturnCardId: scotty1.id,
      })
      expect(rejectSelf.ok).toBe(false)

      // Outside main phase (e.g. declareAttackers): not granted
      game.state.step = 'declareAttackers'
      const combatSummary = getZoneSpellSummary(shockGy, game.seats, game.state, game.seats[0], 'graveyard')
      expect(combatSummary?.beamMeUpCost).toBeUndefined()
      const rejectCombat = castCard(game, 1, shockGy, { targetSeatId: 2 }, {
        sourceZone: 'beamMeUp',
        beamMeUpReturnCardId: bears.id,
      })
      expect(rejectCombat.ok).toBe(false)

      // Back in main phase: returning Grizzly Bears succeeds, deals 2 damage, and exiles Shock
      game.state.step = 'postcombatMain'
      const castOk = castCard(game, 1, shockGy, { targetSeatId: 2 }, {
        sourceZone: 'beamMeUp',
        beamMeUpReturnCardId: bears.id,
      })
      expect(castOk.ok).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.zone(1, 'handCards')).toContain(bears.id)
      expect(game.zone(1, 'exileCards')).toContain(shockGy.id)

      // With a second Scotty on the battlefield, either Scotty may be beamed up via the other's grant
      const scotty2 = game.put(1, 'Scotty, Miracle Worker', 'scotty-2')
      const shockGy2 = putGraveyardCard(game, 1, 'Shock', 'gy-shock-2')
      const twoScottySummary = getZoneSpellSummary(shockGy2, game.seats, game.state, game.seats[0], 'graveyard')
      expect(twoScottySummary?.beamMeUpCost).toEqual({ red: 1 })
      expect(twoScottySummary?.beamMeUpExcludeCardIds).toBeUndefined()

      const castReturnScotty = castCard(game, 1, shockGy2, { targetSeatId: 2 }, {
        sourceZone: 'beamMeUp',
        beamMeUpReturnCardId: scotty2.id,
      })
      expect(castReturnScotty.ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain(scotty2.id)
      expect(game.seats[1].lifeTotal).toBe(16)
    })
  })

  describe('Face a dilemma (CR 700.17)', () => {
    it('Seven of Nine: triggers on modal spells, modal activated abilities, and modal triggers, updates quantities/conditions, and resets each turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Seven of Nine', 'seven')
      const cayth = game.put(1, 'Cayth, Famed Mechanist', 'cayth')
      cayth.enteredTurnNumber = 0
      game.put(1, 'Black Market Connections', 'bmc')
      for (let i = 1; i <= 8; i += 1) putLibraryCard(game, 1, 'Plains', `draw-${i}`)
      putLibraryCard(game, 2, 'Plains', 'opp-draw-1')

      const evalCtx = () => ({
        seats: game.seats,
        turnState: game.state,
        bindings: {},
        subject: null,
        stackObject: { controllerSeatId: 1, sourceCardId: 'seven' },
      })

      expect(dilemmasFacedThisTurn(game.state, 1)).toBe(0)
      expect(evaluateQuantity(evalCtx(), { dilemmasFacedThisTurn: 'you' })).toBe(0)
      expect(evaluateCondition(evalCtx(), { fact: 'facedDilemmaThisTurn' })).toBe(false)

      // 1. Casting a modal spell (Boros Charm, mode 0: deal 4 damage to target player)
      const handBefore = game.seats[0].handCards.length
      const charmRes = game.run('Boros Charm', { targetSeatId: 2 }, { modeIndexes: [0] })
      expect(charmRes.ok).toBe(true)
      expect(dilemmasFacedThisTurn(game.state, 1)).toBe(1)
      expect(evaluateQuantity(evalCtx(), { dilemmasFacedThisTurn: 'you' })).toBe(1)
      expect(evaluateCondition(evalCtx(), { fact: 'facedDilemmaThisTurn' })).toBe(true)
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      expect(game.seats[1].lifeTotal).toBe(16)

      // 2. Activating a modal activated ability (Cayth, Famed Mechanist: mode-1 Proliferate)
      const actRes = activateLandAbility(
        game.seats, game.state, 1, cayth.id, 0,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, 'mode-1',
      ) as any
      expect(actRes.ok, actRes.error).toBe(true)
      game.trigger(actRes.events ?? [])
      game.drain()
      expect(dilemmasFacedThisTurn(game.state, 1)).toBe(2)
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)

      const syncState = (next: any) => {
        for (const key of Object.keys(game.state)) {
          if (!Object.hasOwn(next, key)) delete game.state[key]
        }
        Object.assign(game.state, next)
      }

      // 3. Passing to seat 2's turn resets seat 1's dilemmasFacedThisTurn to 0
      Object.assign(game.state, { step: 'cleanup', prioritySeatId: game.state.activeSeatId, attackers: [], blockers: [] })
      const toTurn2 = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      expect(toTurn2.ok, toTurn2.error).toBe(true)
      syncState(toTurn2.turnState)
      expect(dilemmasFacedThisTurn(game.state, 1)).toBe(0)
      expect(evaluateCondition(evalCtx(), { fact: 'facedDilemmaThisTurn' })).toBe(false)

      // 4. Advance back to seat 1's precombatMain so Black Market Connections modal trigger fires
      Object.assign(game.state, { step: 'cleanup', prioritySeatId: game.state.activeSeatId, attackers: [], blockers: [] })
      const toTurn3 = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
      expect(toTurn3.ok, toTurn3.error).toBe(true)
      syncState(toTurn3.turnState)
      const handBeforeBmc = game.seats[0].handCards.length
      game.step('draw', 1)
      expect(game.state.pendingKeywordChoice).toBeTruthy()
      const bmcDecision = game.state.pendingKeywordChoice.decision
      const bmcFirst = bmcDecision?.options?.[0]?.value ?? bmcDecision?.options?.[0]?.id
      const bmcPicked = resolvePendingKeywordChoice(
        game.seats, game.state, 1, { value: bmcFirst }, getBattlefieldTriggeredAbilities,
      ) as any
      expect(bmcPicked.ok, bmcPicked.error).toBe(true)
      game.drain()
      expect(dilemmasFacedThisTurn(game.state, 1)).toBe(1)
      expect(game.seats[0].handCards.length).toBe(handBeforeBmc + 1)
    })
  })

  describe('TRK/TRC Authored Tokens', () => {
    it('Human token prevents permanents from phasing in', () => {
      const game = familyTable(cards) as any
      const human = putToken(game, 1, {
        id: 'tok-human',
        name: 'Human',
        type_line: 'Token Creature — Human',
        power: '0',
        toughness: '1',
        colors: ['W'],
        oracle_text: "Permanents can't phase in.",
      })
      expect(cardHasRule(human, 'permanentsCantPhaseIn', game.seats, game.state)).toBe(true)
      expect(arePermanentsPreventedFromPhasingIn(game.seats, game.state, cardHasRule)).toBe(true)
    })

    it('Neuroflux Heirloom equips for {2} and gives +1/+1', () => {
      const game = familyTable(cards) as any
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      const heirloom: any = putToken(game, 1, {
        id: 'tok-heirloom',
        name: 'Neuroflux Heirloom',
        type_line: 'Token Artifact — Equipment',
        oracle_text: 'Equipped creature gets +1/+1.\nEquip {2}',
      })

      const eqRes = activateKeywordAbility(
        game.seats, game.state, 1, heirloom.id, 'equip', bears.id, getBattlefieldTriggeredAbilities,
      ) as any
      expect(eqRes.ok, eqRes.error).toBe(true)
      game.drain()
      refreshBattlefieldRuleEffects(game.seats, game.state)

      const derived = deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(derived.power).toBe(3)
      expect(derived.toughness).toBe(3)
    })

    it('New Planet taps to add one mana of any color', () => {
      const game = familyTable(cards) as any
      const planet: any = putToken(game, 1, {
        id: 'tok-planet',
        name: 'New Planet',
        type_line: 'Token Land — Planet',
        oracle_text: '{T}: Add one mana of any color.',
      })

      const beforeBlue = game.seats[0].manaCounters.blue
      const res = game.activate(planet.id, { index: 0, color: 'blue' })
      expect(res.ok).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(beforeBlue + 1)
    })

    it("Tribble and Worm tokens have Can't block", () => {
      const game = familyTable(cards) as any
      const tribble = putToken(game, 1, {
        id: 'tok-tribble',
        name: 'Tribble',
        type_line: 'Token Creature — Tribble',
        power: '1',
        toughness: '1',
        colors: ['W'],
        oracle_text: "This token can't block.",
      })
      const worm = putToken(game, 1, {
        id: 'tok-worm',
        name: 'Worm',
        type_line: 'Token Creature — Worm',
        power: '2',
        toughness: '2',
        colors: ['G', 'R'],
        oracle_text: "This token can't block.",
      })

      refreshBattlefieldRuleEffects(game.seats, game.state)
      const tribbleDerived = deriveCardCharacteristics(tribble, game.state.continuousEffects ?? [], game.seats, game.state)
      const wormDerived = deriveCardCharacteristics(worm, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(tribbleDerived.keywords).toContain("Can't block")
      expect(wormDerived.keywords).toContain("Can't block")
    })
  })

  describe('Ferocious Colonist (TRC keyword-only creature)', () => {
    it('casts for {1}{R}, has Double strike, and gets +1/+1 per opponent attacked via Melee', () => {
      const game = familyTable(cards) as any
      game.seats.push({
        id: 3,
        name: 'Seat 3',
        resumeToken: 'seat-3',
        occupied: true,
        isEliminated: false,
        lifeTotal: 20,
        manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
        handCards: [],
        battlefieldCards: [],
        graveyardCards: [],
        exileCards: [],
        mainDeck: [],
      })
      const castRes = game.run('Ferocious Colonist')
      expect(castRes.ok).toBe(true)
      const colonist = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Ferocious Colonist')
      expect(colonist).toBeDefined()
      colonist.enteredTurnNumber = 0

      const bears = game.put(1, 'Grizzly Bears', 'ally-bears')
      bears.enteredTurnNumber = 0

      const base = deriveCardCharacteristics(colonist, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(base.keywords).toContain('Double strike')
      expect(base.power).toBe(0)
      expect(base.toughness).toBe(1)

      // Attack two distinct opponents -> Melee triggers +2/+2 (becomes 2/3)
      game.state.step = 'declareAttackers'
      game.state.attackers = [
        { cardId: colonist.id, defenderSeatId: 2 },
        { cardId: bears.id, defenderSeatId: 3 },
      ]
      const p1 = passPriority(game.seats, game.state, 1) as any
      const p2 = passPriority(game.seats, p1.turnState, 2) as any
      const p3 = passPriority(game.seats, p2.turnState, 3, getBattlefieldTriggeredAbilities) as any
      expect(p3.ok, p3.error).toBe(true)
      expect(p3.queuedTriggerCount).toBe(1)
      Object.assign(game.state, p3.turnState)
      game.drain()

      const boosted = deriveCardCharacteristics(colonist, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(boosted.power).toBe(2)
      expect(boosted.toughness).toBe(3)
    })
  })
})
