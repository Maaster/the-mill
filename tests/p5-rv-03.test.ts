// Consolidated test suite (10 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardLandRulesDefinition, getCardSpellDefinition, getCardSpellSummary, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSourceLabel, CLIENT_CAST_OPTIONS, clientCastOptions, clientCastTargets, exilePlaySeatIds, findCastCard, findKeywordAbilityCard, getZoneKeywordSummary, getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { setClassLevel } from '../shared/class-level.ts'
import { recordDamageEvent } from '../server/engine/damage-history.mjs'
import { exiledCardViewerSeatIds, noteExileViewer } from '../server/engine/exile-and-escape-helpers.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { castSpell as __imp_1_castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { castSpell as __imp_0_castSpell, activateKeywordAbility, cycleCard, getCyclingOffer, performStateBasedActions, resolvePendingKeywordChoice, resolveTopOfStack, tapBasicLandForMana } from '../server/rules-engine.mjs'
import { moveCardToCommandZone, moveCardToExile } from '../server/table/card-movement.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { withTriggeredManaChoice } from '../server/rules-mana/triggered-mana.mjs'
import { applicableStaticCastOffers, costPayments, isFreeStaticCastOffer, staticCastOfferLabel } from '../src/features/spell-cast-choices'
import { activateGroups, activatePlayers, addSeat } from './support/table-helpers'
import { castOfferTable as b24Table } from './support/family-table'
import { attackPlaneswalkerAs, block } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { readFileSync } from 'node:fs'

describe("rv42s-round-42-second-review", () => {
  // RV42S: Round 42 second merge-review fixes (#44 A11–B16: 6 defects; #46 B17–B18: 12 defects).
  const NAMES = [
    'The Akroan War', 'Angel of Destiny', 'Krovikan Vampire', 'Heart of Bogardan', 'Rest in Peace',
    'Coils of the Medusa', 'One Last Job', 'Pacifism', 'Grizzly Bears', 'Hill Giant',
    'Frontline Heroism', 'Giant Growth', 'Assassinate', 'Bioshift',
    "Tishana's Tidebinder", "Teferi's Response", 'Prodigal Sorcerer', 'Bill Potts', 'Stifle',
    'Loki, God of Lies', 'Counterbore', 'Stranglehold', 'Spelltwine', 'Lightning Bolt', 'Divination',
    'Archive Trap', 'Wan Shi Tong, Librarian', 'Quiet Speculation', 'Boreas Charger', 'Plains', 'Forest',
    'Doubling Chant', 'Soul Warden', 'Llanowar Greenwidow', 'Dress Down', 'Shock',
  ]
  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Heart of Bogardan').keywordCosts = { 'Cumulative upkeep': { ...ZERO, generic: 2 } }
  })
  const table = () => familyTable(cards) as any
  const flicker = (card: any) => { card.battlefieldExits = (card.battlefieldExits ?? 0) + 1 }
  const toGraveyard = (game: any, seat: number, name: string, id: string) => {
    const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seat }
    game.seats[seat - 1].graveyardCards.push(card)
    game.seats[seat - 1].graveyardCount = game.seats[seat - 1].graveyardCards.length
    return card
  }
  const toLibrary = (game: any, seat: number, entries: [string, string][]) => {
    game.seats[seat - 1].mainDeck = entries.map(([name, id]) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat }))
    game.seats[seat - 1].deckCount = game.seats[seat - 1].mainDeck.length
  }

  describe('RV42S (#44 A11–B16): 6 defects fixed', () => {
    it('The Akroan War: flickering the Saga before Chapter I resolves prevents stealing (CR 400.7, 611.2b)', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('The Akroan War', {}, {}, 1).ok).toBe(true)
      game.resolve()
      game.answer(1, { value: 'bears' })
      const saga = game.seats[0].battlefieldCards.find((c: any) => c.name === 'The Akroan War')
      expect(saga).toBeDefined()
      flicker(saga)
      game.drain()
      expect(game.zone(2, 'battlefieldCards')).toContain('bears')
    })

    it('Angel of Destiny: flickering after attacking clears its attack history (CR 400.7)', () => {
      const game = table()
      game.seats[0].lifeTotal = 40
      const angel = game.put(1, 'Angel of Destiny', 'angel')
      angel.enteredTurnNumber = 0
      game.state.step = 'declareAttackers'
      expect(declareAttacker(game.seats, game.state, 1, 'angel', 2).ok).toBe(true)
      flicker(angel)
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.seats[1].isEliminated).not.toBe(true)
    })

    it('Krovikan Vampire: flickering victim prevents returning at end step (CR 400.7)', () => {
      const game = table()
      const vamp = game.put(1, 'Krovikan Vampire', 'vamp')
      const victim = game.put(2, 'Hill Giant', 'giant')
      recordDamageEvent(game.state, {
        sourceCardId: 'vamp', sourceExits: 0, sourceName: 'Krovikan Vampire', sourceControllerSeatId: 1,
        sourceTypeLine: vamp.type_line, sourceColors: ['B'], sourceIsCreature: true, sourceIsSpell: false,
        targetCardId: 'giant', targetExits: 0, targetControllerSeatId: 2, amount: 2, combatDamage: false, excessDamage: 0,
      })
      flicker(victim)
      victim.damageMarked = 99
      performStateBasedActions(game.seats, game.state)
      game.step('postcombatMain', 1)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).not.toContain('giant')
    })

    it('Heart of Bogardan: declining cumulative upkeep under Rest in Peace still triggers from exile (CR 603.10a)', () => {
      const game = table()
      game.put(2, 'Rest in Peace', 'rip')
      const heart = game.put(1, 'Heart of Bogardan', 'heart')
      heart.ageCounters = 2
      game.step('untap', 1)
      game.seats[0].manaCounters = { ...ZERO }
      game.resolve()
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'decline' }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      expect(game.zone(1, 'exileCards')).toContain('heart')
      expect(game.state.stack.some((item: any) => item.sourceCardId === 'heart')).toBe(true)
    })

    it('Coils of the Medusa: flickering Coils onto another creature before resolution still destroys blockers of original host (CR 400.7, 608.2h)', () => {
      const game = table()
      const a1 = game.put(1, 'Grizzly Bears', 'a1'); a1.enteredTurnNumber = 0
      const a2 = game.put(1, 'Hill Giant', 'a2'); a2.enteredTurnNumber = 0
      game.put(2, 'Grizzly Bears', 'b1')
      game.put(2, 'Hill Giant', 'b2')
      const coils = game.put(1, 'Coils of the Medusa', 'coils')
      coils.attachedToCardId = 'a1'
      game.state.step = 'declareAttackers'
      expect(declareAttacker(game.seats, game.state, 1, 'a1', 2).ok).toBe(true)
      expect(declareAttacker(game.seats, game.state, 1, 'a2', 2).ok).toBe(true)
      game.state.step = 'declareBlockers'
      game.state.blockers = [
        { cardId: 'b1', attackerId: 'a1', seatId: 2 },
        { cardId: 'b2', attackerId: 'a2', seatId: 2 },
      ]
      const act = game.activate('coils', { seatId: 1, index: 0 })
      expect(act.ok, act.error).toBe(true)
      // Simulate Coils returning to battlefield attached to a2 with incremented battlefieldExits.
      const returned = { ...structuredClone(cards.get('Coils of the Medusa')), id: 'coils', ownerSeatId: 1, attachedToCardId: 'a2', battlefieldExits: 1 }
      game.seats[0].battlefieldCards.push(returned)
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('b1')
      expect(game.zone(2, 'battlefieldCards')).toContain('b2')
    })

    it('One Last Job (mode 3): restricts Aura attachment choice to creatures it can legally enchant (CR 303.4f)', () => {
      const game = table()
      const proWhite = game.put(1, 'Grizzly Bears', 'proWhite')
      proWhite.keywords = ['Protection from white']
      game.put(1, 'Hill Giant', 'legal')
      toGraveyard(game, 1, 'Pacifism', 'pacifism')
      const cast = game.cast('One Last Job', {}, { modeIndexes: [2], modeTargets: { 2: { targetCardId: 'pacifism' } } }, 1)
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.find('pacifism')?.attachedToCardId).toBe('legal')
    })
  })

  describe('RV42S (#46 B17–B18): 12 defects fixed', () => {
    it('Frontline Heroism: copy keeps original target when Soldier token is an illegal target (CR 707.10c)', () => {
      const game = table()
      game.put(1, 'Frontline Heroism', 'hero')
      const tapped = game.put(1, 'Grizzly Bears', 'tappedBear')
      tapped.rotation = 90
      const cast = game.cast('Assassinate', { targetCardId: 'tappedBear' }, {}, 1)
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      const copy = game.state.stack.find((item: any) => item.spellCopy === true)
      expect(copy).toBeDefined()
      expect(copy.targets[0].cardId).toBe('tappedBear')
    })

    it('Bioshift: stealing target 1 before resolution makes target 2 illegal (CR 608.2b)', () => {
      const game = table()
      const c1 = game.put(1, 'Grizzly Bears', 'c1')
      c1.plusOneCounters = 2
      game.put(1, 'Hill Giant', 'c2')
      const cast = game.cast('Bioshift', { targetGroups: [{ cardId: 'c1' }, { cardId: 'c2' }] }, { hybridManaPayments: ['blue'] }, 1)
      expect(cast.ok, cast.error).toBe(true)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== 'c1')
      game.seats[1].battlefieldCards.push(c1)
      game.drain()
      expect(c1.plusOneCounters).toBe(2)
      expect(game.find('c2').plusOneCounters ?? 0).toBe(0)
    })

    it("Tishana's Tidebinder: leaving battlefield before ETB resolves counters ability without stripping abilities (CR 611.2b)", () => {
      const game = table()
      const pinger = game.put(2, 'Prodigal Sorcerer', 'pinger')
      pinger.enteredTurnNumber = 0
      game.state.prioritySeatId = 2
      const act = game.activate('pinger', { seatId: 2, index: 0, targetSeatId: 1 })
      expect(act.ok, act.error).toBe(true)
      const abilityId = game.state.stack.at(-1).id
      game.state.prioritySeatId = 1
      expect(game.cast("Tishana's Tidebinder", {}, {}, 1).ok).toBe(true)
      game.resolve()
      game.answer(1, { value: abilityId })
      const tb = game.seats[0].battlefieldCards.find((c: any) => c.name === "Tishana's Tidebinder")
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== tb.id)
      tb.battlefieldExits = 1
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(deriveCardCharacteristics(pinger, game.state.continuousEffects ?? [], game.seats, game.state).abilitiesRemoved).not.toBe(true)
    })

    it("Teferi's Response / Tidebinder: flickering the permanent whose ability is countered protects the new object (CR 400.7)", () => {
      const game = table()
      const pinger = game.put(2, 'Prodigal Sorcerer', 'pinger')
      pinger.enteredTurnNumber = 0
      game.state.prioritySeatId = 2
      const act = game.activate('pinger', { seatId: 2, index: 0, targetSeatId: 1 })
      expect(act.ok, act.error).toBe(true)
      const abilityId = game.state.stack.at(-1).id
      game.state.prioritySeatId = 1
      expect(game.cast("Tishana's Tidebinder", {}, {}, 1).ok).toBe(true)
      game.resolve()
      game.answer(1, { value: abilityId })
      flicker(pinger)
      game.drain()
      expect(deriveCardCharacteristics(pinger, game.state.continuousEffects ?? [], game.seats, game.state).abilitiesRemoved).not.toBe(true)
    })

    it('Bill Potts: copies an activated ability via LKI even if that ability was countered before resolution (CR 707.10)', () => {
      const game = table()
      game.put(1, 'Bill Potts', 'bill')
      const pinger = game.put(1, 'Prodigal Sorcerer', 'pinger')
      pinger.enteredTurnNumber = 0
      const act = game.activate('pinger', { seatId: 1, index: 0, targetCardId: 'bill' })
      expect(act.ok, act.error).toBe(true)
      game.trigger(act.events ?? [])
      const abilityId = game.state.stack[0].id
      game.state.prioritySeatId = 2
      const stifle = game.cast('Stifle', { targetStackObjectId: abilityId, stackObjectId: abilityId }, {}, 2)
      expect(stifle.ok, stifle.error).toBe(true)
      game.resolve() // Stifle counters pinger's ability
      expect(game.state.stack.some((item: any) => item.id === abilityId)).toBe(false)
      game.resolve() // Bill Potts's trigger resolves and copies the countered ability via LKI
      expect(game.state.stack.length).toBe(1)
    })

    it('Loki, God of Lies: still gains control if the targeted creature stops being a creature before resolution (CR 700.7)', () => {
      const game = table()
      game.put(1, 'Loki, God of Lies', 'loki')
      const target = game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Giant Growth', { targetCardId: 'bears' }, {}, 1).ok).toBe(true)
      target.type_line = 'Artifact'
      game.resolve()
      expect(game.zone(1, 'battlefieldCards')).toContain('bears')
    })

    it('Counterbore: respects Stranglehold (skips library)', () => {
      const game = table()
      game.put(2, 'Stranglehold', 'strangle')
      toLibrary(game, 2, [['Lightning Bolt', 'lib-bolt']])
      toGraveyard(game, 2, 'Lightning Bolt', 'gy-bolt')
      game.state.prioritySeatId = 2
      expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(true)
      const boltId = game.state.stack.at(-1).id
      game.state.prioritySeatId = 1
      const cb = game.cast('Counterbore', { targetStackObjectId: boltId, stackObjectId: boltId }, {}, 1)
      expect(cb.ok, cb.error).toBe(true)
      game.drain()
      expect(game.zone(2, 'exileCards')).toContain('gy-bolt')
      expect(game.zone(2, 'mainDeck')).toContain('lib-bolt')
    })

    it('Spelltwine: controller can choose to cast the opponent copy first', () => {
      const game = table()
      toGraveyard(game, 1, 'Lightning Bolt', 'bolt')
      toGraveyard(game, 2, 'Divination', 'div')
      expect(game.cast('Spelltwine', { targetCardId: 'bolt', secondTargetCardId: 'div' }, {}, 1).ok).toBe(true)
      game.resolve()
      expect(game.choice()?.decision?.type).toBe('chooseOption')
      game.answer(1, { value: 'theirsFirst' })
      const opt = game.choice().decision.options[0]
      expect(opt.spellCard.name).toBe('Divination')
    })

    it('Archive Trap & Wan Shi Tong: opponent searching YOUR library does not count as searching THEIR library', () => {
      const game = table()
      game.put(1, 'Wan Shi Tong, Librarian', 'wan')
      toLibrary(game, 1, [['Lightning Bolt', 'b1'], ['Forest', 'f1']])
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      const cast = game.cast('Quiet Speculation', { targetSeatId: 1 }, {}, 2)
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('wan').plusOneCounters ?? 0).toBe(0)
      game.state.prioritySeatId = 1
      const blueBefore = game.seats[0].manaCounters.blue
      const trapCast = game.cast('Archive Trap', { targetSeatId: 2 }, { alternativeCostId: 'archiveTrap' }, 1)
      // Alternative cost {0} is unavailable, so either cast fails or full {3}{U}{U} is paid (not {0}).
      expect(trapCast.ok === false || game.seats[0].manaCounters.blue < blueBefore).toBe(true)
    })

    it('Boreas Charger: land difference of 4 clamps searchDestinationIndex so table-store accepts state', () => {
      const game = table()
      game.put(1, 'Boreas Charger', 'charger')
      for (let i = 0; i < 4; i++) game.put(2, 'Forest', `f${i}`)
      toLibrary(game, 1, [['Plains', 'p1'], ['Plains', 'p2'], ['Plains', 'p3'], ['Plains', 'p4']])
      expect(game.cast('Shock', { targetCardId: 'charger' }, {}, 1).ok).toBe(true)
      game.resolve() // Shock kills 2/1 Boreas Charger, triggering its LTB
      game.resolve() // Resolve LTB trigger -> sets pendingLandcycling
      expect(game.seats[0].pendingLandcycling).toBeTruthy()
      for (const id of ['p1', 'p2', 'p3']) {
        const res: any = resolveLandcycling(game.seats[0], id, undefined, false, game.state, game.seats)
        expect(res.ok, res.error).toBe(true)
      }
      expect(game.seats[0].pendingLandcycling.searchDestinationIndex).toBe(1)
      expect(game.seats[0].pendingLandcycling.searchDestinationIndex).toBeLessThanOrEqual(game.seats[0].pendingLandcycling.searchDestinations.length)
      const res4: any = resolveLandcycling(game.seats[0], 'p4', undefined, false, game.state, game.seats)
      expect(res4.ok, res4.error).toBe(true)
      expect(game.zone(1, 'battlefieldCards')).toContain('p1')
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['p2', 'p3', 'p4']))
    })

    it('Doubling Chant: enters all found creatures simultaneously so mutual ETBs see each other', () => {
      const game = table()
      game.put(1, 'Soul Warden', 'w1')
      game.put(1, 'Grizzly Bears', 'b1')
      toLibrary(game, 1, [['Soul Warden', 'w2'], ['Grizzly Bears', 'b2']])
      expect(game.cast('Doubling Chant', {}, {}, 1).ok).toBe(true)
      game.resolve()
      const ans1: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { values: ['w2'], cardIds: ['w2'] }, getBattlefieldTriggeredAbilities)
      expect(ans1.ok, ans1.error).toBe(true)
      const ans2: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { values: ['b2'], cardIds: ['b2'] }, getBattlefieldTriggeredAbilities)
      expect(ans2.ok, ans2.error).toBe(true)
      game.drain()
      // w1 sees w2 and b2 (+2); w2 enters simultaneously with b2 so w2 sees b2 (+1) => total +3 life.
      expect(game.seats[0].lifeTotal).toBe(23)
    })

    it('Llanowar Greenwidow: losing all abilities removes its granted leave-battlefield exile replacement (CR 613.1f)', () => {
      const game = table()
      toGraveyard(game, 1, 'Llanowar Greenwidow', 'widow')
      game.seats[0].manaCounters.green = 10
      expect(game.activate('widow', { seatId: 1, index: 0 }).ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('widow')
      expect(game.cast('Dress Down', {}, {}, 1).ok).toBe(true)
      game.drain()
      game.find('widow').damageMarked = 99
      performStateBasedActions(game.seats, game.state)
      expect(game.zone(1, 'graveyardCards')).toContain('widow')
      expect(game.zone(1, 'exileCards')).not.toContain('widow')
    })
  })
})

describe("rv43-cost-choices-for-the-client", () => {
  // RV43: the cast dialog and the card menu get what they need for Round 43's costs (Kicker {X}, the Defilers, "have an opponent
  // gain 3 life", granted / {0} / life / sacrifice / hybrid cycling).
  const NAMES = ['Defiler of Dreams', 'Phantom Monster', 'Opt', 'Thieving Skydiver', 'Invigorate', 'Street Wraith', 'Edge of Autumn',
    'Deadshot Minotaur', 'Tectonic Reformation', 'Homing Sliver', 'Muscle Sliver', 'Gavi, Nest Warden', 'Forest', 'Grizzly Bears', 'Coveted Prize']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const hand = (game: any, name: string, id: string) => { game.put(1, name, id, 'handCards'); return game.seats[0].handCards.find((card: any) => card.id === id) }
  const summary = (game: any, card: any): any => getCardSpellSummary(card, game.seats, game.state, 1)
  const offer = (game: any, card: any): any => getCyclingOffer(game.seats, game.state, game.seats[0], card)

  describe('RV43 cost choices for the client', () => {
    it('the Defilers: a permanent spell of the color lists the life payment, an instant does not', () => {
      const game = familyTable(cards) as any
      const monster = hand(game, 'Phantom Monster', 'monster')
      expect(summary(game, monster).lifeCostOffers).toBeUndefined()
      game.put(1, 'Defiler of Dreams', 'defiler')
      expect(summary(game, monster).lifeCostOffers).toEqual([{ sourceCardId: 'defiler', sourceName: 'Defiler of Dreams', life: 2, color: 'blue' }])
      expect(summary(game, hand(game, 'Opt', 'opt')).lifeCostOffers).toBeUndefined()
    })

    it('Kicker {X} is announced to the dialog', () => {
      const game = familyTable(cards) as any
      expect(summary(game, hand(game, 'Thieving Skydiver', 'skydiver')).kickerX).toBe(true)
    })

    it('the chosen opponent of "have an opponent gain 3 life" is sent with the payment', () => {
      const game = familyTable(cards) as any
      const parts = summary(game, hand(game, 'Invigorate', 'invigorate')).alternativeCosts[0]
      expect(parts[0].kind).toBe('opponentGainsLife')
      expect(costPayments(parts, () => [], () => '3')).toEqual([{ cardIds: [], seatId: 3 }])
      expect(costPayments(parts, () => [])).toEqual([{ cardIds: [] }])
    })

    it('cycling offers: life, sacrifice, hybrid, granted; none for a card without cycling', () => {
      const game = familyTable(cards) as any
      const forest = hand(game, 'Forest', 'forest')
      expect(offer(game, forest)).toBeNull()
      expect(offer(game, hand(game, 'Street Wraith', 'wraith'))).toEqual({ label: 'Cycle (pay 2 life)', ability: 'cycling' })
      expect(offer(game, hand(game, 'Edge of Autumn', 'edge'))).toEqual({ label: 'Cycle (sacrifice a land)', ability: 'cycling', sacrifice: 'Land' })
      expect(offer(game, hand(game, 'Deadshot Minotaur', 'minotaur'))).toEqual({ label: 'Cycle ({R/G})', ability: 'cycling' })
      game.put(1, 'Tectonic Reformation', 'reformation')
      expect(offer(game, forest)).toEqual({ label: 'Cycle ({R})', ability: 'cycling' })
      game.put(1, 'Homing Sliver', 'homing')
      const sliver = hand(game, 'Muscle Sliver', 'muscle')
      // Granted slivercycling is in the keyword summary the menu already reads.
      expect(offer(game, sliver)).toBeNull()
      expect((getCardKeywordAbilitySummary(sliver, game.seats) as any).slivercycling.manaCost).toEqual({ generic: 3 })
      game.state.prioritySeatId = 1
      const cycled: any = cycleCard(game.seats, game.state, 1, 'muscle', getBattlefieldTriggeredAbilities, 'slivercycling', undefined, {})
      expect(cycled.ok, cycled.error).toBe(true)
      game.put(1, 'Gavi, Nest Warden', 'gavi')
      expect(offer(game, forest).label).toBe('Cycle ({R})')
    })

    it('Gavi: the first cycling each turn is offered for {0}', () => {
      const game = familyTable(cards) as any
      const wraith = hand(game, 'Street Wraith', 'wraith')
      game.put(1, 'Gavi, Nest Warden', 'gavi')
      expect(offer(game, wraith)).toEqual({ label: 'Cycle (pay {0} instead of its cost)' })
      expect(offer(game, hand(game, 'Grizzly Bears', 'bears'))).toBeNull()
    })
  })
})

describe("rv43-round-43-review-cards", () => {
  // RV43: Round 43 merge-review fixes: entering without a cast, Auras with nothing to enchant (303.4g), costs, cycling rules, the
  // initiative and the monarch, and single cards.
  const NAMES = ['Shimatsu the Bloodcloaked', 'Songbirds\' Blessing', 'Armored Skyhunter', 'Vault 101: Birthday Party', 'Animate Artifact', 'Holy Strength', 'Replenish', 'Magmatic Hellkite', 'Doubling Season',
    'Azorius Guildgate', 'Azorius Chancery', 'Soulblast', 'Char-Rumbler', 'Invigorate', 'Erebos, God of the Dead', 'White Plume Adventurer', 'Custodi Lich', 'Shock', 'Depthshaker Titan', 'Darksteel Citadel', 'Bonesplitter', 'Sol Ring',
    'Striped Riverwinder', 'Rhet-Tomb Mystic', 'Ash Barrens', 'Tectonic Reformation', 'Humility', 'Fluctuator', 'Lavabrink Venturer', 'Heat Ray', 'Gorex, the Tombshell', 'Vorinclex, Voice of Hunger',
    'Selvala, Heart of the Wilds', 'Ornithopter', 'Canoptek Wraith', 'Ulamog\'s Despoiler', 'Liberated Livestock', 'Cloudshift', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Striped Riverwinder').keywordCosts = { Cycling: { generic: 4 } }
  })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => familyTable(cards) as any
  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const library = (game: any, seatId: number, entries: string[][]) => {
    game.seats[seatId - 1].mainDeck = entries.map(([name, id]) => { const card = game.put(seatId, name, id, 'mainDeck'); game.seats[seatId - 1].mainDeck.pop(); return card })
  }
  const cycle = (game: any, id: string, ability = 'cycling') => {
    game.state.prioritySeatId = 1
    return cycleCard(game.seats, game.state, 1, id, getBattlefieldTriggeredAbilities, ability, 0, {}) as any
  }

  describe('RV43 entering without being cast', () => {
    it('Shimatsu flickered asks what to sacrifice before state-based actions see a 0/0', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Forest', 'b')
      game.put(1, 'Shimatsu the Bloodcloaked', 'shimatsu').counters = { '+1/+1': 1 }
      game.run('Cloudshift', { targetCardId: 'shimatsu' }, {}, [['a', 'b']])
      expect(game.find('shimatsu')).toBeTruthy()
      expect(getCounterAmount(game.find('shimatsu'), '+1/+1')).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['a', 'b']))
    })
  })

  describe('RV43 an Aura with nothing to enchant stays where it is (303.4g)', () => {
    it('Songbirds\' Blessing: it goes to your hand', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Songbirds\' Blessing', 'blessing').attachedToCardId = 'bears'
      library(game, 1, [['Island', 'below'], ['Animate Artifact', 'aura'], ['Island', 'top']])
      game.attack('bears'); game.drain(['battlefield'])
      expect(game.zone(1, 'handCards')).toContain('aura')
      expect(game.zone(1, 'mainDeck')).toEqual(['top', 'below'])
    })
    it('Armored Skyhunter: it goes to the bottom of the library with the rest', () => {
      const game = table()
      game.put(1, 'Armored Skyhunter', 'sky')
      library(game, 1, [['Island', 'deep'], ['Animate Artifact', 'aura'], ...[1, 2, 3, 4, 5].map((index) => ['Island', `i${index}`])])
      game.attack('sky'); game.drain([['aura']])
      expect(game.zone(1, 'mainDeck').at(-1)).toBe('deep')
      expect(game.zone(1, 'mainDeck').length).toBe(7)
      expect(game.zone(1, 'mainDeck')).toContain('aura')
    })
    it('Vault 101: it stays in hand; Replenish leaves it in the graveyard', () => {
      const game = table()
      game.put(1, 'Animate Artifact', 'aura', 'handCards')
      game.run('Vault 101: Birthday Party')
      // (the Food is an artifact)
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.name !== 'Food')
      game.step('draw'); game.drain([['aura']])
      expect(game.zone(1, 'handCards')).toContain('aura')
      const other = table()
      other.put(1, 'Animate Artifact', 'aura', 'graveyardCards')
      const cast = ok(other.cast('Replenish')); other.trigger(cast.events ?? [])
      const resolved = other.resolve()
      expect((resolved.events ?? []).filter((event: any) => event.type === 'permanent-entered')).toEqual([])
      other.drain()
      expect(other.zone(1, 'graveyardCards')).toContain('aura')
    })
  })

  describe('RV43 costs', () => {
    it('Soulblast adds up the power of all the creatures (-1 and 3 is 2)', () => {
      const game = table()
      game.put(1, 'Char-Rumbler', 'rumbler'); game.put(1, 'Hill Giant', 'giant')
      game.run('Soulblast', { targetSeatId: 2 }, { costs: {} })
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('Invigorate: an empty seat can\'t be the opponent, nor a player who can\'t gain life (119.7)', () => {
      const setup = () => {
        const game = table()
        addSeat(game, cards)
        game.put(1, 'Forest', 'forest'); game.put(1, 'Grizzly Bears', 'bears')
        return game
      }
      const game = setup()
      delete game.seats[1].resumeToken
      ok(game.cast('Invigorate', { targetCardId: 'bears' }, { costs: { alternative: 0 } }))
      expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20, 23])
      const none = setup()
      none.put(1, 'Erebos, God of the Dead', 'erebos')
      expect(none.cast('Invigorate', { targetCardId: 'bears' }, { costs: { alternative: 0 } }).ok).toBe(false)
    })
  })

  describe('RV43 cycling granted to cards in hand', () => {
    it('a card with its own cycling can use the cheaper granted one (Rhet-Tomb Mystic)', () => {
      const game = table()
      game.put(1, 'Rhet-Tomb Mystic', 'mystic'); game.put(1, 'Striped Riverwinder', 'wind', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY, blue: 1, colorless: 1 }
      expect(cycle(game, 'wind').ok).toBe(false)
      ok(cycle(game, 'wind', 'granted-cycling')); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('wind')
    })
    it('a card with typecycling only (Ash Barrens) has the granted cycling', () => {
      const game = table()
      game.put(1, 'Tectonic Reformation', 'tectonic'); game.put(1, 'Ash Barrens', 'barrens', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY, red: 1 }
      ok(cycle(game, 'barrens')); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('barrens')
    })
    it('Humility takes the ability that grants it', () => {
      const game = table()
      game.put(1, 'Rhet-Tomb Mystic', 'mystic'); game.put(2, 'Humility', 'humility'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(cycle(game, 'bears').ok).toBe(false)
    })
    it('a cost reduction (Fluctuator) doesn\'t change the card', () => {
      const game = table()
      game.put(1, 'Fluctuator', 'fluctuator')
      const card = game.put(1, 'Striped Riverwinder', 'wind', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY }
      expect(cycle(game, 'wind').ok).toBe(false)
      expect(card.keywordCosts.Cycling).toEqual({ generic: 4 })
    })
  })

  describe('RV43 the initiative and the monarch', () => {
    it('taking the initiative again ventures again (726.5)', () => {
      const game = table()
      game.enter('White Plume Adventurer', 'first'); game.drain()
      const room = () => game.seats[0].battlefieldCards.find((card: any) => card.isSystemDungeon).dungeonRoom
      const before = room()
      game.enter('White Plume Adventurer', 'second'); game.drain()
      expect(game.state.initiativeSeatId).toBe(1)
      expect(room()).not.toBe(before)
    })
    it('combat damage to the player with the initiative takes it', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.state.initiativeSeatId = 2
      game.attack('bears'); game.dealCombatDamage(); game.drain()
      expect(game.state.initiativeSeatId).toBe(1)
    })
    it('the monarch leaves the game on your turn: you become the monarch and Custodi Lich triggers (725.4)', () => {
      const game = table()
      const third = addSeat(game, cards)
      game.put(1, 'Custodi Lich', 'lich'); game.put(2, 'Grizzly Bears', 'theirs')
      game.state.monarchSeatId = 3
      third.lifeTotal = 2
      game.run('Shock', { targetSeatId: 3 }, {}, ['2'])
      expect(game.state.monarchSeatId).toBe(1)
      expect(game.zone(2, 'graveyardCards')).toContain('theirs')
    })
  })

  describe('RV43 single cards', () => {
    it('Canoptek Wraith controlled by another player can\'t be sacrificed for its trigger', () => {
      const game = table()
      game.put(1, 'Canoptek Wraith', 'wraith'); game.put(1, 'Forest', 'forest')
      game.attack('wraith'); game.dealCombatDamage()
      const mine = game.seats[0].battlefieldCards
      game.seats[1].battlefieldCards.push(...mine.splice(mine.findIndex((card: any) => card.id === 'wraith'), 1))
      game.drain()
      expect(game.seatOf('wraith')).toBe(2)
    })
    it('Ulamog\'s Despoiler: with one card in exile nothing is put into the graveyard', () => {
      const game = table()
      game.put(2, 'Island', 'only', 'exileCards')
      game.run('Ulamog\'s Despoiler')
      expect(game.zone(2, 'exileCards')).toEqual(['only'])
      expect(game.view(game.find('Ulamog\'s Despoiler-spell'))).toMatchObject({ power: 5, toughness: 5 })
    })
    it('Liberated Livestock with Doubling Season: an Aura for each of the six tokens', () => {
      const game = table()
      game.put(1, 'Doubling Season', 'season'); game.put(1, 'Liberated Livestock', 'livestock')
      for (let index = 0; index < 6; index += 1) game.put(1, 'Holy Strength', `hs-${index}`, 'handCards')
      game.kill('livestock')
      game.drain([0, 1, 2, 3, 4, 5].map((index) => [`hs-${index}`]))
      const hosts = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Holy Strength').map((card: any) => card.attachedToCardId)
      expect(new Set(hosts).size).toBe(6)
    })
    it('Magmatic Hellkite: counter replacements apply to the stun counter', () => {
      const game = table()
      game.put(2, 'Azorius Guildgate', 'gate'); game.put(2, 'Doubling Season', 'season')
      game.enter('Magmatic Hellkite', 'hellkite'); game.drain(['gate'])
      const found = game.seats[1].battlefieldCards.find((card: any) => card.id.startsWith('deck-2'))
      expect(getCounterAmount(found, 'stun')).toBe(2)
    })
    it('Depthshaker Titan: a land stays a land (205.1b); an Equipment that became a creature is unattached (301.5c)', () => {
      const game = table()
      game.put(1, 'Darksteel Citadel', 'citadel'); game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Bonesplitter', 'bone').attachedToCardId = 'giant'
      game.enter('Depthshaker Titan', 'titan'); game.drain([['citadel', 'bone']])
      const types = game.view(game.find('citadel')).typeLine
      expect(types).toMatch(/Land/); expect(types).toMatch(/Artifact/); expect(types).toMatch(/Creature/)
      performStateBasedActions(game.seats, game.state)
      expect(game.find('bone').attachedToCardId).toBeUndefined()
    })
    it('Lavabrink Venturer: X counts for a spell\'s mana value (202.3e)', () => {
      const game = table()
      game.enter('Lavabrink Venturer', 'venturer'); game.drain(['Even'])
      expect(game.cast('Heat Ray', { targetCardId: 'venturer' }, { xValue: 1 }, 2).ok).toBe(false)
      expect(game.cast('Heat Ray', { targetCardId: 'venturer' }, { xValue: 2 }, 2).ok).toBe(true)
    })
    it('Gorex controlled by an opponent returns a card to its owner\'s hand', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'g1', 'graveyardCards')
      ok(game.cast('Gorex, the Tombshell', {}, { costs: { payments: [{ cardIds: ['g1'] }] } })); game.drain()
      const mine = game.seats[0].battlefieldCards
      const [gorex] = mine.splice(mine.findIndex((card: any) => card.name === 'Gorex, the Tombshell'), 1)
      game.seats[1].battlefieldCards.push(gorex)
      game.state.cardsEnteredOrChangedControlThisTurn = []; gorex.enteredTurnNumber = 0
      game.attackAs(2, gorex.id); game.drain()
      expect(game.zone(1, 'handCards')).toContain('g1')
    })
    it('Vorinclex with a land that makes two types: you choose which type to add', () => {
      for (const color of ['white', 'blue']) {
        const game = table()
        game.put(1, 'Vorinclex, Voice of Hunger', 'vorinclex');
        const chancery = game.put(1, 'Azorius Chancery', 'chancery')
        chancery.landRulesDefinition = getCardLandRulesDefinition(chancery)
        game.seats[0].manaCounters = { ...EMPTY }
        refreshBattlefieldRuleEffects(game.seats, game.state)
        ok(withTriggeredManaChoice(game.state, [color], () => tapBasicLandForMana(game.seats, game.state, 1, 'chancery')))
        expect(game.seats[0].manaCounters).toMatchObject({ white: color === 'white' ? 2 : 1, blue: color === 'blue' ? 2 : 1 })
      }
    })
    it('Selvala: with no other creature left, the entered 0-power creature\'s controller may draw', () => {
      const game = table()
      const selvala = game.put(1, 'Selvala, Heart of the Wilds', 'selvala')
      game.enter('Ornithopter', 'thopter')
      const mine = game.seats[0].battlefieldCards
      mine.splice(mine.indexOf(selvala), 1)
      game.seats[0].graveyardCards.push(selvala)
      const hand = game.seats[0].handCards.length
      game.drain(['yes'])
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })
})

describe("rv43-round-43-review-copies", () => {
  const castSpell = __imp_0_castSpell
  // RV43: Round 43 merge-review fixes: copies of spells and permanents (707.2, 707.10), token doublers, "as this enters" choices of tokens.
  const NAMES = ['Fling', 'Devouring Greed', 'Reverberate', 'Craw Wurm', 'Kami of the Hunt', 'Gatekeeper of Malakir', 'Cackling Counterpart', 'Lavabrink Venturer', 'Kiki-Jiki, Mirror Breaker',
    'Parallel Lives', 'Clone', 'Giant Growth', 'Nalfeshnee', 'Smuggler\'s Copter', 'Ambush Viper', 'Grizzly Bears', 'Hill Giant', 'Island', 'Glorious Anthem', 'Setessan Tactics']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  // Cast with the cost payments, then copy the spell on the stack with Reverberate.
  const castAndCopy = (game: any, name: string, paid: string[]) => {
    ok(game.cast(name, { targetSeatId: 2 }, { costs: { payments: [{ cardIds: paid }] } }))
    ok(game.cast('Reverberate', { stackObjectId: game.state.stack.find((item: any) => item.sourceName === name || item.label === name || item.cardSnapshot?.name === name)?.id ?? game.state.stack[0].id }))
    game.drain()
  }
  const castFromExile = (game: any, name: string, id: string) => {
    const card = game.put(1, name, id, 'exileCards')
    card.landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'x', kind: 'castNonland', duration: 'endOfCurrentTurn', grantedAtTurnNumber: game.state.turnNumber }
    game.mana()
    game.state.prioritySeatId = 1
    const cast = ok(castSpell(game.seats, game.state, 1, id, getCardSpellDefinition(card) as any, {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' } as any))
    game.trigger(cast.events ?? [])
    game.drain()
  }

  describe('RV43 copies of spells use the costs paid for the original (707.10)', () => {
    it('Fling copied with Reverberate: the copy deals the sacrificed creature\'s power too', () => {
      const game = table()
      game.put(1, 'Craw Wurm', 'wurm')
      castAndCopy(game, 'Fling', ['wurm'])
      expect(game.seats[1].lifeTotal).toBe(8)
    })
    it('Devouring Greed with one Spirit, copied: 4 life twice', () => {
      const game = table()
      game.put(1, 'Kami of the Hunt', 'spirit')
      castAndCopy(game, 'Devouring Greed', ['spirit'])
      expect([game.seats[0].lifeTotal, game.seats[1].lifeTotal]).toEqual([28, 12])
    })
  })

  describe('RV43 token copies have only the copiable values (707.2)', () => {
    it('a token copy of a kicked Gatekeeper of Malakir isn\'t kicked', () => {
      const game = table()
      for (const id of ['b1', 'b2', 'b3']) game.put(2, 'Grizzly Bears', id)
      game.run('Gatekeeper of Malakir', {}, { costs: { optional: ['kicker'] } }, ['2'])
      expect(game.zone(2, 'battlefieldCards').length).toBe(2)
      game.run('Cackling Counterpart', { targetCardId: 'Gatekeeper of Malakir-spell' })
      // (a kicked token would ask for a player, then that player sacrifices a creature)
      expect(game.tokens(1, 'Gatekeeper of Malakir').length).toBe(1)
      expect(game.zone(1, 'battlefieldCards').length).toBe(2)
      expect(game.zone(2, 'battlefieldCards').length).toBe(2)
    })
    it('a token copy of Lavabrink Venturer asks for its own odd or even', () => {
      const game = table()
      game.enter('Lavabrink Venturer', 'venturer'); game.drain(['Even'])
      game.run('Cackling Counterpart', { targetCardId: 'venturer' }, {}, ['Odd'])
      expect(game.tokens(1, 'Lavabrink Venturer')[0].chosenOption).toBe('Odd')
      expect(game.find('venturer').chosenOption).toBe('Even')
    })
    it('a copy of Kiki-Jiki\'s temporary token isn\'t sacrificed with it, and has no granted ability', () => {
      const game = table()
      game.put(1, 'Kiki-Jiki, Mirror Breaker', 'kiki'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Setessan Tactics', { targetCardIds: ['bears'] })
      expect(game.find('bears').temporaryActivatedAbilities?.length ?? 0).toBeGreaterThan(0)
      game.act('kiki', { targetCardId: 'bears' })
      const first = game.tokens(1, 'Grizzly Bears')[0]
      expect(first.temporaryActivatedAbilities).toBeUndefined()
      game.run('Cackling Counterpart', { targetCardId: first.id })
      expect(game.tokens(1, 'Grizzly Bears').length).toBe(2)
      game.step('postcombatMain'); game.drain()
      expect(game.tokens(1, 'Grizzly Bears').length).toBe(1)
    })
    it('Kiki-Jiki\'s token under another player\'s control isn\'t sacrificed (701.21a)', () => {
      const game = table()
      game.put(1, 'Kiki-Jiki, Mirror Breaker', 'kiki'); game.put(1, 'Grizzly Bears', 'bears')
      game.act('kiki', { targetCardId: 'bears' })
      const [token] = game.seats[0].battlefieldCards.splice(game.seats[0].battlefieldCards.findIndex((card: any) => card.isToken), 1)
      game.seats[1].battlefieldCards.push(token)
      game.step('postcombatMain'); game.drain()
      expect(game.seatOf(token.id)).toBe(2)
    })
    it('Parallel Lives doubles a token copy', () => {
      const game = table()
      game.put(1, 'Parallel Lives', 'lives'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Cackling Counterpart', { targetCardId: 'bears' })
      expect(game.tokens(1, 'Grizzly Bears').length).toBe(2)
    })
    it('Clone copies the printed 2/2, not Giant Growth or Glorious Anthem', () => {
      const game = table()
      game.put(2, 'Glorious Anthem', 'anthem'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Giant Growth', { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).power).toBe(6)
      game.run('Clone', {}, {}, ['bears'])
      expect(game.find('Clone-spell').name).toBe('Grizzly Bears')
      expect(game.view(game.find('Clone-spell'))).toMatchObject({ power: 2, toughness: 2 })
    })
  })

  describe('RV43 Nalfeshnee', () => {
    it('the copy of a noncreature permanent spell has haste too', () => {
      const game = table()
      game.put(1, 'Nalfeshnee', 'nalf')
      castFromExile(game, 'Smuggler\'s Copter', 'copter')
      expect(game.view(game.tokens(1, 'Smuggler\'s Copter')[0]).keywords).toContain('Haste')
    })
    it('a copy made during an end step is sacrificed at the next one', () => {
      const game = table()
      game.put(1, 'Nalfeshnee', 'nalf')
      game.state.step = 'endStep'
      castFromExile(game, 'Ambush Viper', 'viper')
      expect(game.tokens(1, 'Ambush Viper').length).toBe(1)
      game.state.turnNumber += 1
      game.step('postcombatMain', 2); game.drain()
      expect(game.tokens(1, 'Ambush Viper').length).toBe(0)
      expect(game.find('viper')).toBeTruthy()
    })
  })
})

describe("rv43-round-43-review-objects", () => {
  const castSpell = __imp_0_castSpell
  // RV43: Round 43 merge-review fixes: permanents that leave together, objects that left and came back (400.7), delayed sacrifices (701.21a),
  // effects that lock their objects (611.2c), granted triggers (several instances).
  const NAMES = ['Treacherous Werewolf', 'Wrath of God', 'Pyroclasm', 'Endless Whispers', 'Planar Cleansing', 'Harmonic Sliver', 'Sol Ring', 'Mind Stone', 'Gatekeeper of Malakir', 'Murder', 'Cloudshift',
    'Ashnod\'s Intervention', 'Makeshift Mannequin', 'Fear of Abduction', 'Barbarian Guides', 'Delighted Halfling', 'Isamaru, Hound of Konda', 'Counterspell', 'Boomerang', 'Okoye, Mighty and Adored',
    'Sneak Attack', 'Depthshaker Titan', 'Terminal Velocity', 'Vampire Nighthawk', 'Serra Angel', 'Infest', 'Masked Bandits', 'Doomed Traveler', 'Young Wolf', 'Weatherseed Treefolk', 'Grizzly Bears', 'Hill Giant', 'Island', 'Swamp']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const fillGraveyard = (game: any, count: number) => { for (let index = 0; index < count; index += 1) game.put(1, 'Island', `gy-${index}`, 'graveyardCards') }
  const steal = (game: any, id: string) => {
    const cardsOf = game.seats[0].battlefieldCards
    game.seats[1].battlefieldCards.push(...cardsOf.splice(cardsOf.findIndex((card: any) => card.id === id), 1))
  }
  const endStep = (game: any) => { game.step('postcombatMain'); game.drain() }

  describe('RV43 permanents that leave the battlefield together (603.10a, 704.3)', () => {
    it('two Treacherous Werewolves with six cards in the graveyard, Wrath of God: neither had threshold', () => {
      const game = table()
      fillGraveyard(game, 6)
      game.put(1, 'Treacherous Werewolf', 'w1'); game.put(1, 'Treacherous Werewolf', 'w2')
      game.run('Wrath of God')
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['w1', 'w2']))
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('two Werewolves with lethal damage: the first one\'s death doesn\'t save the second', () => {
      const game = table()
      fillGraveyard(game, 5)
      game.put(1, 'Treacherous Werewolf', 'w1'); game.put(1, 'Treacherous Werewolf', 'w2')
      game.run('Pyroclasm')
      expect([game.find('w1'), game.find('w2')]).toEqual([undefined, undefined])
    })
    it('Planar Cleansing: Endless Whispers destroyed beside Grizzly Bears still gives them its ability, in either order', () => {
      for (const order of [['whispers', 'bears'], ['bears', 'whispers']]) {
        const game = table()
        for (const id of order) game.put(1, id === 'bears' ? 'Grizzly Bears' : 'Endless Whispers', id)
        game.run('Planar Cleansing')
        expect(game.zone(1, 'graveyardCards')).toContain('bears')
        endStep(game)
        expect(game.seatOf('bears')).toBe(2)
      }
    })
  })

  describe('RV43 several instances of a granted trigger', () => {
    it('a second Harmonic Sliver has the ability twice: two artifacts are destroyed', () => {
      const game = table()
      game.put(1, 'Harmonic Sliver', 'first')
      game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Mind Stone', 'stone')
      game.enter('Harmonic Sliver', 'second')
      game.drain(['ring', 'stone'])
      expect(game.zone(2, 'graveyardCards').sort()).toEqual(['ring', 'stone'])
    })
  })

  describe('RV43 a permanent that left before its trigger resolved', () => {
    const kicked = () => {
      const game = table()
      for (const id of ['b1', 'b2', 'b3']) game.put(2, 'Grizzly Bears', id)
      const cast = ok(game.cast('Gatekeeper of Malakir', {}, { costs: { optional: ['kicker'] } }))
      game.trigger(cast.events ?? [])
      game.resolve()
      if (game.choice()) game.answer(1, { value: '2' })
      expect(game.state.stack.length).toBe(1)
      return game
    }
    it('Gatekeeper of Malakir killed in response was kicked (608.2h)', () => {
      const game = kicked()
      ok(game.cast('Murder', { targetCardId: 'Gatekeeper of Malakir-spell' }, {}, 2)); game.drain()
      expect(game.zone(2, 'battlefieldCards').length).toBe(2)
    })
    it('flickered in response: the old trigger still works, the new object wasn\'t kicked', () => {
      const game = kicked()
      game.run('Cloudshift', { targetCardId: 'Gatekeeper of Malakir-spell' })
      expect(game.find('Gatekeeper of Malakir-spell')).toBeTruthy()
      expect(game.zone(2, 'battlefieldCards').length).toBe(2)
    })
    it('lifelink: Terminal Velocity\'s Vampire Nighthawk deals its damage after it left; you gain that life', () => {
      const game = table()
      game.put(1, 'Vampire Nighthawk', 'hawk', 'handCards'); game.put(2, 'Serra Angel', 'angel')
      game.run('Terminal Velocity', {}, {}, ['hawk'])
      ok(game.cast('Murder', { targetCardId: 'hawk' }, {}, 2)); game.drain()
      expect(game.find('angel')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(23)
    })
  })

  describe('RV43 an object that left and came back is a new one (400.7)', () => {
    it('Ashnod\'s Intervention: reanimated and dead again before the trigger resolves, the card stays in the graveyard', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Ashnod\'s Intervention', { targetCardId: 'bears' })
      game.kill('bears')
      expect(game.state.stack.length).toBe(1)
      ok(game.cast('Makeshift Mannequin', { targetCardId: 'bears' })); game.resolve()
      expect(game.find('bears')).toBeTruthy()
      game.kill('bears'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
    it('Endless Whispers: the card reanimated and dead again without Whispers isn\'t returned at the end step', () => {
      const game = table()
      game.put(1, 'Endless Whispers', 'whispers'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Murder', { targetCardId: 'bears' }, {}, ['2'])
      ok(game.cast('Boomerang', { targetCardId: 'whispers' })); game.drain()
      game.run('Makeshift Mannequin', { targetCardId: 'bears' })
      game.kill('bears')
      endStep(game)
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
    it('Fear of Abduction flickered in response to its trigger: each object returns only the card it exiled', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears')
      game.enter('Fear of Abduction', 'fear')
      game.answer(1, { value: 'giant' })
      ok(game.cast('Cloudshift', { targetCardId: 'fear' })); game.resolve()
      game.drain(['bears'])
      expect(game.zone(2, 'exileCards').sort()).toEqual(['bears', 'giant'])
      game.kill('fear'); game.drain()
      expect(game.zone(2, 'handCards')).toEqual(['bears'])
      expect(game.zone(2, 'exileCards')).toEqual(['giant'])
    })
    it('Barbarian Guides: a flickered creature isn\'t returned to hand at the end step', () => {
      const game = table()
      game.put(1, 'Barbarian Guides', 'guides'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Swamp', 'swamp')
      game.act('guides', { targetCardId: 'bears' }, ['Swamp'])
      game.run('Cloudshift', { targetCardId: 'bears' })
      endStep(game)
      expect(game.find('bears')).toBeTruthy()
    })
    it('Okoye: the counted creature, flickered, is another creature: no double strike', () => {
      const game = table()
      game.put(1, 'Okoye, Mighty and Adored', 'okoye'); game.put(1, 'Grizzly Bears', 'bears')
      game.state.monarchSeatId = 2
      game.step('precombatMain'); game.drain(['bears'])
      game.run('Cloudshift', { targetCardId: 'bears' })
      game.find('bears').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.attack('bears'); game.drain()
      expect(game.state.attackers.map((attacker: any) => attacker.cardId)).toEqual(['bears'])
      expect(game.view(game.find('bears')).keywords).not.toContain('Double strike')
    })
    it('Delighted Halfling: only the spell cast with its mana can\'t be countered, not the card cast again', () => {
      const game = table()
      game.put(1, 'Delighted Halfling', 'halfling')
      ok(game.activate('halfling', { index: 1, color: 'white' })); game.drain()
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      const isamaru = game.put(1, 'Isamaru, Hound of Konda', 'isamaru', 'handCards')
      const cast = () => ok(castSpell(game.seats, game.state, 1, 'isamaru', getCardSpellDefinition(isamaru) as any, {}, getBattlefieldTriggeredAbilities))
      const counter = () => { ok(game.cast('Counterspell', { stackObjectId: game.state.stack[0].id }, {}, 2)); game.drain() }
      cast(); counter()
      expect(game.find('isamaru')).toBeTruthy()
      ok(game.cast('Boomerang', { targetCardId: 'isamaru' }, {}, 2)); game.drain()
      expect(game.zone(1, 'handCards')).toContain('isamaru')
      game.mana(); game.state.prioritySeatId = 1
      cast(); counter()
      expect(game.zone(1, 'graveyardCards')).toContain('isamaru')
    })
    it('Masked Bandits: exiled again after it left exile, it can\'t be cast from there', () => {
      const game = table()
      game.put(1, 'Island', 'land'); game.put(1, 'Masked Bandits', 'bandits', 'handCards')
      const result = ok(game.activate('bandits', { targetCardId: 'land', costPayments: [{ cardIds: ['bandits'] }] }))
      game.trigger(result.events ?? []); game.drain()
      const cast = () => {
        game.mana()
        const card = game.seats[0].exileCards.find((item: any) => item.id === 'bandits')
        return castSpell(game.seats, game.state, 1, 'bandits', getCardSpellDefinition(card) as any, {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' } as any) as any
      }
      putCardIntoGraveyard(game.seats[0], game.seats[0].exileCards.pop(), { from: 'exile', seats: game.seats, turnState: game.state } as any)
      expect(game.zone(1, 'graveyardCards')).toContain('bandits')
      ok(moveCardToExile(game.seats, { id: 'bandits', targetSeatId: 1, sourceZone: 'graveyard', sourceSeatId: 1 } as any))
      expect(cast().ok).toBe(false)
    })
  })

  describe('RV43 a leave trigger belongs to the player who last controlled the permanent (603.3a, 603.10a)', () => {
    const dies = (name: string) => {
      const game = table()
      game.put(2, name, 'taken').ownerSeatId = 1
      game.run('Murder', { targetCardId: 'taken' })
      return game
    }
    it('Doomed Traveler you own but an opponent controls: the opponent gets the Spirit', () => {
      const game = dies('Doomed Traveler')
      expect([game.tokens(1, 'Spirit').length, game.tokens(2, 'Spirit').length]).toEqual([0, 1])
      expect(game.zone(1, 'graveyardCards')).toContain('taken')
    })
    it('undying and "return it to its owner\'s hand" still return the card to its owner', () => {
      expect(dies('Young Wolf').seatOf('taken')).toBe(1)
      expect(dies('Weatherseed Treefolk').zone(1, 'handCards')).toContain('taken')
    })
  })

  describe('RV43 a delayed "sacrifice it" takes only a permanent its controller still controls (701.21a)', () => {
    it('Sneak Attack: the creature another player took stays', () => {
      const game = table()
      game.put(1, 'Sneak Attack', 'sneak'); game.put(1, 'Hill Giant', 'giant', 'handCards'); game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.act('sneak', {}, ['giant']); game.act('sneak', {}, ['bears'])
      steal(game, 'giant')
      endStep(game)
      expect(game.seatOf('giant')).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
    it('Depthshaker Titan: the animated artifact another player took stays', () => {
      const game = table()
      game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Mind Stone', 'stone')
      game.enter('Depthshaker Titan', 'titan'); game.drain([['ring', 'stone']])
      steal(game, 'ring')
      endStep(game)
      expect(game.seatOf('ring')).toBe(2)
      expect(game.zone(1, 'graveyardCards')).toContain('stone')
    })
  })

  describe('RV43 one-shot effects on "all creatures" (611.2c)', () => {
    it('Infest doesn\'t shrink a creature that enters later this turn', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.run('Infest')
      expect(game.view(game.find('giant'))).toMatchObject({ power: 1, toughness: 1 })
      game.run('Grizzly Bears')
      expect(game.view(game.find('Grizzly Bears-spell'))).toMatchObject({ power: 2, toughness: 2 })
    })
  })
})

describe("rv43s-round-43-second-review-a", () => {
  const castSpell = __imp_1_castSpell
  // RV43S: the second review of round 43. Every test failed on the code before it.
  const NAMES = ['Sanctifier en-Vec', 'Hill Giant', 'Grizzly Bears', 'Wrath of God', 'Rest in Peace', 'Planar Cleansing', "Kaervek's Spite", 'Wheel of Sun and Moon',
    'Disenchant', 'Orcish Conscripts', 'Lure', 'Elvish Archdruid', 'Llanowar Elves', 'Soulblast', 'Flamehold Grappler', 'Galvanic Iteration', 'Shock', 'Counterspell',
    'Overmaster', 'Bonecrusher Giant // Stomp', 'Delighted Halfling', 'Isamaru, Hound of Konda', 'Choreographed Sparks', 'Electroduplicate', 'Humility',
    "Ulamog's Despoiler", 'Opt', 'Twincast', 'Tornado', 'Island', 'Clone']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const refresh = (game: any) => refreshBattlefieldRuleEffects(game.seats, game.state)
  const options = (game: any) => (game.choice()?.decision?.options ?? []) as any[]

  describe('RV43S: permanents that leave together, and where they go (614.12)', () => {
    it('Sanctifier en-Vec dies with red creatures: all of them are exiled, in any order, for every player', () => {
      for (const first of [true, false]) {
        const game = table()
        if (first) game.put(1, 'Sanctifier en-Vec', 'sanctifier')
        game.put(1, 'Hill Giant', 'giant')
        if (!first) game.put(1, 'Sanctifier en-Vec', 'sanctifier')
        game.put(2, 'Hill Giant', 'theirs')
        game.put(2, 'Grizzly Bears', 'bears')
        game.run('Wrath of God')
        expect(game.zone(1, 'exileCards')).toContain('giant')
        expect(game.zone(2, 'exileCards')).toContain('theirs')
        expect(game.zone(2, 'graveyardCards')).toContain('bears')
        expect(game.zone(1, 'graveyardCards')).toContain('sanctifier')
      }
    })
    it('... by state-based actions, and sacrificed for one cost', () => {
      const game = table()
      game.put(1, 'Sanctifier en-Vec', 'sanctifier').damageMarked = 2
      game.put(2, 'Hill Giant', 'theirs').damageMarked = 3
      performStateBasedActions(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(game.zone(2, 'exileCards')).toContain('theirs')
      const cost = table()
      cost.put(1, 'Sanctifier en-Vec', 'sanctifier')
      cost.put(1, 'Hill Giant', 'giant')
      cost.run("Kaervek's Spite", { targetSeatId: 2 }, { costs: {} })
      expect(cost.zone(1, 'exileCards')).toContain('giant')
    })
    it('Rest in Peace destroyed with a creature: the creature is exiled', () => {
      const game = table()
      game.put(1, 'Rest in Peace', 'peace')
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Planar Cleansing')
      expect(game.zone(1, 'exileCards')).toContain('bears')
    })
    it('Wheel of Sun and Moon on its owner: the Wheel goes to the library too, and what is destroyed with it', () => {
      for (const spell of ['Disenchant', 'Planar Cleansing']) {
        const game = table()
        game.put(1, 'Wheel of Sun and Moon', 'wheel').attachedToSeatId = 1
        game.put(1, 'Grizzly Bears', 'bears')
        game.run(spell, spell === 'Disenchant' ? { targetCardId: 'wheel' } : {})
        expect(game.zone(1, 'mainDeck')).toContain('wheel')
        if (spell === 'Planar Cleansing') expect(game.zone(1, 'mainDeck')).toContain('bears')
      }
    })
    it('Soulblast: each sacrificed creature counts with the power it had before any of them left (608.2h)', () => {
      const game = table()
      game.put(1, 'Elvish Archdruid', 'druid')
      game.put(1, 'Llanowar Elves', 'one')
      game.put(1, 'Llanowar Elves', 'two')
      game.run('Soulblast', { targetSeatId: 2 }, { costs: {} })
      expect(game.seats[1].lifeTotal).toBe(14)
    })
  })

  describe('RV43S: Orcish Conscripts and requirements (508.1d, 509.1c)', () => {
    it('goaded with too few others: no attack is required; with two others it is', () => {
      for (const others of [0, 1, 2]) {
        const game = table()
        game.put(1, 'Orcish Conscripts', 'orcs').goadedBySeatIds = [2]
        for (let index = 0; index < others; index += 1) game.put(1, 'Grizzly Bears', `bears${index}`)
        game.step('beginningOfCombat')
        Object.assign(game.state, { attackers: [], blockers: [] })
        refresh(game)
        game.state.step = 'declareAttackers'
        const result: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect([others, result.ok]).toEqual([others, others < 2])
      }
    })
    it('Lure with no other creature that could block: no block is required', () => {
      const game = table()
      game.put(2, 'Orcish Conscripts', 'orcs')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Lure', 'lure').attachedToCardId = 'bears'
      game.attack('bears')
      game.runTo('declareBlockers')
      refresh(game)
      ok(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities))
    })
  })

  describe('RV43S: copies of spells (707.2, 707.10)', () => {
    it('"copy the next spell": the copy is made though the spell was countered (Flamehold Grappler, Galvanic Iteration)', () => {
      for (const copier of ['Flamehold Grappler', 'Galvanic Iteration']) {
        const game = table()
        game.run(copier)
        const cast = ok(game.cast('Shock', { targetSeatId: 2 }))
        game.trigger(cast.events ?? [])
        const spell = game.state.stack.find((item: any) => item.kind === 'spell')
        ok(game.cast('Counterspell', { stackObjectId: spell.id }, {}, 2))
        game.drain()
        expect([copier, game.seats[1].lifeTotal]).toEqual([copier, 18])
      }
    })
    it('a copy of an "any target" spell may go from a player to a creature and back (707.10c)', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      ok(game.cast('Shock', { targetSeatId: 2 }))
      ok(game.cast('Twincast', { stackObjectId: game.state.stack.at(-1).id }))
      game.resolve(); game.resolve()
      expect(options(game).map((option) => option.value)).toEqual(expect.arrayContaining(['keep', 'card:bears']))
      ok(game.answer(1, { value: 'card:bears' }))
      game.drain()
      expect(game.find('bears')).toBeFalsy()
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('"can\'t be countered" from the mana (Delighted Halfling) is not copied', () => {
      const game = table()
      game.put(1, 'Delighted Halfling', 'halfling')
      ok(game.activate('halfling', { index: 1, color: 'white' }))
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 0
      const isamaru = game.put(1, 'Isamaru, Hound of Konda', 'isamaru', 'handCards')
      game.state.prioritySeatId = 1
      refresh(game)
      ok(castSpell(game.seats, game.state, 1, 'isamaru', getCardSpellDefinition(isamaru) as any, {}, getBattlefieldTriggeredAbilities as any, {}))
      const spell = game.state.stack.at(-1)
      ok(game.cast('Choreographed Sparks', {}, { modeIndexes: [1], modeTargets: { 1: { stackObjectId: spell.id } } }))
      game.resolve()
      const copy = game.state.stack.find((item: any) => item.spellCopy)
      ok(game.cast('Counterspell', { stackObjectId: copy.id }, {}, 2))
      game.resolve()
      expect(game.state.stack.map((item: any) => item.id)).toEqual([spell.id])
      ok(game.cast('Counterspell', { stackObjectId: spell.id }, {}, 2))
      game.resolve()
      expect(game.state.stack.map((item: any) => item.id)).toEqual([spell.id])
    })
    it('a token with "At the beginning of the end step, sacrifice this token" stays while it has no abilities (613.1f)', () => {
      for (const humility of [true, false]) {
        const game = table()
        game.put(1, 'Hill Giant', 'giant')
        game.run('Electroduplicate', { targetCardId: 'giant' })
        const other = table()
        ok(other.cast('Hill Giant'))
        ok(other.cast('Choreographed Sparks', {}, { modeIndexes: [1], modeTargets: { 1: { stackObjectId: other.state.stack.at(-1).id } } }))
        other.drain()
        for (const item of [game, other]) {
          expect(item.tokens(1, 'Hill Giant').length).toBe(1)
          if (humility) item.put(2, 'Humility', 'humility')
          refresh(item)
          item.step('postcombatMain')
          item.drain()
          expect(item.tokens(1, 'Hill Giant').length).toBe(humility ? 1 : 0)
        }
      }
    })
  })

  describe('RV43S: single causes', () => {
    it('Overmaster: a creature card with an instant Adventure, cast as the creature, isn\'t the next instant or sorcery (715.3)', () => {
      const game = table()
      game.run('Overmaster')
      game.run('Bonecrusher Giant // Stomp')
      ok(game.cast('Shock', { targetSeatId: 2 }))
      ok(game.cast('Counterspell', { stackObjectId: game.state.stack.at(-1).id }, {}, 2))
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it("Ulamog's Despoiler: a card an opponent exiled face down is listed without its name (406.3)", () => {
      const game = table()
      game.put(2, 'Hill Giant', 'down1', 'exileCards').faceDown = true
      game.put(2, 'Shock', 'down2', 'exileCards').faceDown = true
      game.put(2, 'Opt', 'up', 'exileCards')
      ok(game.cast("Ulamog's Despoiler"))
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(JSON.stringify(game.choice())).toContain('Opt')
      expect(JSON.stringify(game.choice())).not.toMatch(/Hill Giant|Shock/)
    })
  })
})

describe("rv43s-round-43-second-review-b", () => {
  const NAMES = [
    "Flicker", "Tornado", "Linessa, Zephyr Mage", "Rings of Brighthearth", "Boreal Druid", "Nightveil Specter", "Stormscale Anarch", "Rest in Peace",
    "Atlantis Attacks", "Grizzly Bears", "Hill Giant", "Craw Wurm", "Island", "Shock", "Cloudshift", "Rimefeather Owl", "Storvald, Frost Giant Jarl",
    "Sefris of the Hidden Ways", "Clone", "Selvala, Heart of the Wilds", "Nahiri's Wrath"]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const steal = (game: any, id: string, from = 1, to = 2) => {
    const c = game.seats[from - 1].battlefieldCards
    game.seats[to - 1].battlefieldCards.push(...c.splice(c.findIndex((card: any) => card.id === id), 1))
  }

  const tap = (game: any, seatId: number, id: string) => { refreshBattlefieldRuleEffects(game.seats, game.state); game.state.prioritySeatId = seatId
    const p = game.find(id)
    const r: any = /\bLand\b/.test(p.type_line) ? tapBasicLandForMana(game.seats, game.state, seatId, id, undefined, undefined) : game.activate(id, { seatId }); game.trigger(r.events ?? []); return r }
  describe('RV43S: second review of round 43 (wards, once each turn, snow mana, copied abilities)', () => {
    const once = (g: any) => g.state.stack.length
    it('keyword ward triggers for a spell with a list of targets (702.21a): Storvald', () => {
      cards.get('Storvald, Frost Giant Jarl').keywordValues = { Ward: 3 }
      const g = table(); g.put(2, 'Storvald, Frost Giant Jarl', 's1'); g.put(2, 'Grizzly Bears', 'b'); g.put(1, 'Hill Giant', 'c1', 'handCards'); g.put(1, 'Hill Giant', 'c2', 'handCards'); g.mana(); refreshBattlefieldRuleEffects(g.seats, g.state)
      const r = g.castRaw(1, "Nahiri's Wrath", 'nw', { targetCardIds: ['s1', 'b'] }, { xValue: 2, costs: { payments: [{ cardIds: ['c1', 'c2'] }] } }); expect(r.ok, r.error).toBe(true); g.trigger(r.events ?? [])
      expect(g.state.stack.length).toBe(3) // the spell, two ward triggers
    })
    it('keyword ward triggers for a target of a modal spell: Storvald and Atlantis Attacks', () => {
      cards.get('Storvald, Frost Giant Jarl').keywordValues = { Ward: 3 }
      const g = table(); g.put(2, 'Storvald, Frost Giant Jarl', 's1'); const r = g.cast('Atlantis Attacks', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardIds: ['s1'] } } }); expect(r.ok, r.error).toBe(true); g.trigger(r.events ?? [])
      expect(g.state.stack.length).toBe(2)
    })
    it('once each turn: a new object may activate again (400.7): Tornado flickered', () => {
      const g = table(); g.put(1, 'Tornado', 't'); g.put(2, 'Island', 'a'); g.put(2, 'Island', 'b'); g.act('t', { targetCardId: 'a' }); g.run('Flicker', { targetCardId: 't' })
      expect(g.activate('t', { targetCardId: 'b' }).error ?? 'ok').toBe('ok')
    })
    it('once each turn: a new object may trigger again (400.7): Sefris and Varis flickered', () => {
      const g = table(); g.put(1, 'Sefris of the Hidden Ways', 's'); g.put(1, 'Grizzly Bears', 'a'); g.put(1, 'Grizzly Bears', 'b'); g.kill('a'); expect(once(g)).toBe(1); g.state.stack = []; g.run('Cloudshift', { targetCardId: 's' }); g.kill('b')
      expect(once(g)).toBe(1)
    })
    it('Stormscale Anarch: a multicolored card discarded into exile still makes it 4 damage (608.2h)', () => {
      const g = table(); g.put(1, 'Stormscale Anarch', 'src'); g.put(1, 'Nightveil Specter', 'a', 'handCards'); g.put(2, 'Rest in Peace', 'rip'); g.act('src', { targetSeatId: 2 })
      expect(g.seats[1].lifeTotal).toBe(16)
    })
    it('Rimefeather Owl: a land that is snow from an ice counter makes snow mana (107.4h)', () => {
      const g = table(); g.put(1, 'Rimefeather Owl', 'owl'); g.put(1, 'Island', 'i').counters = { ice: 1 }; for (const k in g.seats[0].manaCounters) g.seats[0].manaCounters[k] = 0; g.seats[0].snowManaCounters = {}
      expect(tap(g, 1, 'i').ok).toBe(true); expect(g.seats[0].snowManaCounters.blue).toBe(1)
    })
    it('Boreal Druid (a snow creature) makes snow mana, which pays {S} (107.4h)', () => {
      const g = table(); g.put(1, 'Boreal Druid', 'bd'); g.seats[0].snowManaCounters = {}; expect(tap(g, 1, 'bd').ok).toBe(true); expect(g.seats[0].snowManaCounters.colorless ?? 0).toBe(1)
    })
    it('Selvala: the player who controls the creature as the trigger resolves may draw', () => {
      const g = table(); g.put(1, 'Selvala, Heart of the Wilds', 'sel'); g.enter('Craw Wurm', 'w', 2); steal(g, 'w', 2, 1); g.resolve()
      expect(g.choice()?.chooserSeatId).toBe(1)
    })
    it('a copied activated ability keeps its target: Rings of Brighthearth and Stormscale Anarch, Linessa', () => {
      const g = table(); g.put(1, 'Rings of Brighthearth', 'rings'); g.put(1, 'Stormscale Anarch', 'src'); g.put(1, 'Shock', 'a', 'handCards'); const r = g.activate('src', { targetSeatId: 2 }); expect(r.ok, r.error).toBe(true); g.resolve(); g.answer(1, { value: 'pay' }); g.resolve()
      expect(g.offered()).toContain('keep')
    })
    it('a copied activated ability keeps its target: Linessa', () => {
      const g = table(); g.put(1, 'Rings of Brighthearth', 'rings'); g.put(1, 'Linessa, Zephyr Mage', 'l'); g.put(2, 'Grizzly Bears', 'x'); g.put(2, 'Grizzly Bears', 'y'); const r = g.activate('l', { targetCardId: 'x', xValue: 2 }); expect(r.ok, r.error).toBe(true); g.resolve(); g.answer(1, { value: 'pay' }); g.resolve()
      expect(g.offered()).toEqual(['keep', 'y'])
    })
  })
})

describe("rv43s-round-43-second-review-c", () => {
  const castSpell = __imp_1_castSpell
  const NAMES = [
    "Benalish Commander", "Opt", "Grizzly Bears", "Hill Giant", "Barrin's Spite", "Iron Monger, Sadistic Tycoon", "Rest in Peace", "Glassdust Hulk",
    "Soul of Shandalar", "Jace Beleren", "Unsummon", "Reverberate", "Greymond, Avacyn's Stalwart", "Last Light of Durin's Day", "Mountain",
    "Nimble Obstructionist", "Resounding Wave", "Homing Sliver", "Depthshaker Titan", "Yidaro, Wandering Monster", "Elvish Visionary",
    "Striped Riverwinder", "Woodland Changeling", "Raffine's Informant"]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES)
    const kc = (n: string, v: any) => { cards.get(n).keywordCosts = v }
    kc('Nimble Obstructionist', { Cycling: { generic: 2, blue: 1 } }); kc('Resounding Wave', { Cycling: { generic: 5, white: 1, blue: 1, black: 1 } }); kc('Yidaro, Wandering Monster', { Cycling: { generic: 1, red: 1 } }); kc('Striped Riverwinder', { Cycling: { blue: 1 } }); kc('Glassdust Hulk', { Cycling: { generic: 1 } }); kc('Homing Sliver', { Slivercycling: { generic: 3 } }) })
  const table = () => familyTable(cards) as any
  const P = (...a: any[]) => console.log('P:', ...a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)))
  const ok = (r: any) => { expect(r.ok, r.error).toBe(true); return r }
  function dr(g: any, answers: any[] = [], log = false) {
    const q = [...answers]
    for (let i = 0; i < 80 && (g.state.stack.length || g.choice() || g.seats.some((s: any) => s.pendingLandcycling || s.pendingInspection)); i++) {
      let lib = false
      for (const s of g.seats) if (s.pendingLandcycling) { const n = q.shift(); const r: any = resolveLandcycling(s, n === undefined ? s.pendingLandcycling.candidateCardIds[0] ?? null : n, Math.random, false, g.state, g.seats); ok(r); g.trigger(r.events ?? []); lib = true }
      for (const s of g.seats) if (s.pendingInspection) { const c = s.pendingInspectionCount ?? 1; const r: any = resolveInspection(s, Array.from({ length: c }, () => 'top'), Array.from({ length: c }, (_, i) => i)); ok(r); delete g.state.pendingInspectionSeatId; lib = true }
      if (lib) continue
      const c = g.choice()
      if (!c) { g.resolve(); continue }
      const o = (c.decision?.options ?? c.options ?? []).map((x: any) => x.value ?? x.id ?? x.seatId ?? x)
      if (log) P('  choice seat', c.chooserSeatId, c.decision?.prompt ?? c.kind, o)
      const n = q.shift()
      const r = Array.isArray(n) ? g.answer(c.chooserSeatId, { values: n, cardIds: n }) : g.answer(c.chooserSeatId, { value: n ?? o[0] ?? 'yes', ...(c.decision?.type === 'choosePlayer' ? { seatId: n ?? c.decision.options[0]?.seatId ?? c.decision.options[0] } : {}) })
      g.trigger(r.events ?? [])
    }
    if (q.length) P('  LEFT', q)
  }
  const castR = (g: any, name: string, t: any = {}, seat = 1, ch: any = {}) => { g.state.prioritySeatId = seat; const r = ok(g.cast(name, t, ch, seat)); g.trigger(r.events ?? []); g.resolve(); return r }
  const st = (g: any) => g.seats.map((s: any) => ({ L: s.lifeTotal, H: g.ids(s.handCards), B: s.battlefieldCards.map((c: any) => c.name + (c.isToken ? '*' : '')), G: g.ids(s.graveyardCards), X: g.ids(s.exileCards) }))
  const steal = (g: any, id: string, to = 2) => { const from = g.seats.find((s: any) => s.battlefieldCards.some((c: any) => c.id === id)); const i = from.battlefieldCards.findIndex((c: any) => c.id === id); const [c] = from.battlefieldCards.splice(i, 1); c.ownerSeatId ??= from.id; g.seats[to - 1].battlefieldCards.push(c); return c }
  const cyc = (g: any, id: string, kind = 'cycling', seat = 1) => { g.mana(); ref(g); g.state.prioritySeatId = seat; const r: any = cycleCard(g.seats, g.state, seat, id, getBattlefieldTriggeredAbilities, kind, 0, {}); if (!r.ok) P('cycle failed', id, r.error); return r }
  const ref = (g: any) => refreshBattlefieldRuleEffects(g.seats, g.state)
  const G = (f: (g: any) => void) => () => { const g = table(); f(g) }

  // three-player attack: pairs [id, defender]
  const atk3 = (g: any, pairs: any[], seat = 1) => { g.step('beginningOfCombat', seat); g.state.attackers = []; g.state.blockers = []
    for (const [id, d] of pairs) { const r: any = ok(declareAttacker(g.seats, g.state, seat, id, d)); if (r.turnState && r.turnState !== g.state) { for (const k of Object.keys(g.state)) delete g.state[k]; Object.assign(g.state, r.turnState) } }
    for (let i = 0; i < g.seats.length; i++) g.pass(g.state.prioritySeatId) }
  // RV43S, the second review of round 43: subtype filters and changelings, cycle triggers from exile, melee, connive, targets that
  // depend on one another. Every test failed on the code before it.
  it('D1 subtype filter ignores changelings: Greymond', () => {
    const g = table(); g.put(1, "Greymond, Avacyn's Stalwart", 'gr').chosenOption = 'First strike and lifelink'; g.put(1, 'Woodland Changeling', 'w')
    expect(g.view(g.find('w')).keywords).toContain('Lifelink')
  })
  it('D1 Iron Monger', () => {
    const h = table(); h.put(1, 'Iron Monger, Sadistic Tycoon', 'iron'); h.put(1, 'Woodland Changeling', 'w'); const q = ok(h.cast("Raffine's Informant")); h.trigger(q.events ?? []); dr(h); expect(h.find('w').plusOneCounters).toBe(1)
  })
  it('D1 Last Light library and hand', () => {
    const h = table(); h.put(1, "Last Light of Durin's Day", 'light').counters = { quest: 5 }; h.put(1, 'Woodland Changeling', 'w', 'mainDeck'); h.enter('Mountain', 'm6'); h.resolve(); h.answer(1, { value: 'library' }); expect(h.seats[0].pendingLandcycling?.candidateCardIds).toEqual(['w'])
  })
  it('D1 another card: Benalish Commander counts Soldiers', () => {
    const h = table(); const b = h.put(1, 'Benalish Commander', 'b'); h.put(1, 'Woodland Changeling', 'w'); expect(h.view(b).power).toBe(2)
  })
  for (const [n, t] of [['Nimble Obstructionist', 3], ['Resounding Wave', 2]] as any) it('D2 cycle trigger with Rest in Peace: ' + n, () => {
    const g = table(); g.put(2, 'Rest in Peace', 'rip'); g.put(2, 'Hill Giant', 'x'); g.put(1, n, 'n', 'handCards'); if (t === 3) g.enter('Elvish Visionary', 'v', 2)
    cyc(g, 'n'); expect(g.state.stack.length).toBe(t)
  })
  it('D3 two Depthshaker Titans: two melee triggers', () => {
    const g = table(); g.put(1, 'Depthshaker Titan', 't1'); g.put(1, 'Depthshaker Titan', 't2'); ref(g); g.attack('t1'); dr(g); expect(g.view(g.find('t1')).power).toBe(7)
  })
  it('D4 Iron Monger: the conniving creature left before the trigger resolved', () => {
    const g = table(); g.put(1, 'Iron Monger, Sadistic Tycoon', 'iron'); const r = ok(g.cast("Raffine's Informant")); g.trigger(r.events ?? []); g.resolve(); castR(g, 'Unsummon', { targetCardId: "Raffine's Informant-spell" }, 2); dr(g); expect(g.find('iron').plusOneCounters).toBe(1)
  })
  it("D5 Barrin's Spite: one creature changed controller, both targets are illegal", () => {
    for (const id of ['x', 'y']) { const g = table(); g.put(2, 'Grizzly Bears', 'x'); g.put(2, 'Hill Giant', 'y')
      ok(g.cast('Barrin\'s Spite', { targetGroups: [{ cardId: 'x' }, { cardId: 'y' }] })); steal(g, id, 1); dr(g)
      expect([id, !!g.find('x'), !!g.find('y')]).toEqual([id, true, true]) }
  })
  it('D5 Soul of Shandalar: the planeswalker changed controller, the creature is an illegal target', () => {
    const g = table(); addSeat(g, cards); g.put(1, 'Soul of Shandalar', 'soul'); g.put(2, 'Jace Beleren', 'jace').numberCounter = 5; g.put(2, 'Hill Giant', 'giant')
    ok(activateGroups(g, 1, 'soul', 0, [{ cardId: 'jace' }, { cardId: 'giant' }])); steal(g, 'jace', 3); dr(g); expect(g.find('jace').numberCounter).toBe(2); expect(g.find('giant')).toBeTruthy()
  })
  it("D6 a copy of Barrin's Spite can't end with two creatures of different players", () => {
    const g = table(); addSeat(g, cards); g.put(2, 'Grizzly Bears', 'a'); g.put(2, 'Grizzly Bears', 'b'); g.put(3, 'Grizzly Bears', 'c'); g.put(3, 'Grizzly Bears', 'd')
    ok(g.cast("Barrin's Spite", { targetGroups: [{ cardId: 'a' }, { cardId: 'b' }] })); g.state.prioritySeatId = 1; ok(g.cast('Reverberate', { stackObjectId: g.state.stack.at(-1).id })); g.resolve(); g.resolve()
    g.answer(1, { value: 'c' }); g.resolve(); expect(g.offered()).toContain('d'); expect(g.offered()).not.toContain('keep')
  })
})

describe("rv44-client-cast-and-keyword-requests", () => {
  const castSpell = __imp_0_castSpell
  const NAMES = ['Ancestral Vision', 'Conspiracy Unraveler', "Desdemona, Freedom's Edge", "Djinn of Fool's Fall", 'Fblthp, Lost on the Range', 'Blaze', 'Grizzly Bears',
    'Hill Giant', 'Island', 'Lunar Hatchling', 'Omniscience', 'Primal Prayers', 'Rogue Class', 'Saw It Coming', 'Serra Angel', 'Think Twice', 'Woe Strider',
    'Street Wraith', 'Anointed Procession', 'Angel of Sanctions', 'Dream Devourer', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => b24Table(cards) as any
  const spell = (g: any, id: string, zone: string, seatId = 1): any => {
    const seat = g.seats[seatId - 1]
    const card = [...g.seats.flatMap((entry: any) => [...entry.handCards, ...entry.graveyardCards, ...entry.exileCards, ...entry.mainDeck])].find((entry) => entry.id === id)
    return getZoneSpellSummary(card, g.seats, g.state, seat, zone)
  }
  // The request of a client, as the server handles it.
  const request = (g: any, seatId: number, payload: any): any => {
    const seat = g.seats[seatId - 1]; g.state.prioritySeatId = seatId
    const card = findCastCard(g.seats, g.state, seat, payload.sourceZone ?? 'hand', payload.cardId)
    if (!card) return { ok: false, error: 'The card was not found.' }
    return castSpell(g.seats, g.state, seatId, payload.cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: payload.sourceZone ?? 'hand' } as any)
  }

  describe('RV44: cast requests of the client', () => {
    it('the server takes every option the client may send, and none that only the rules may set', () => {
      const source = readFileSync('src/features/spell-cast-types.ts', 'utf8').replaceAll('\r\n', '\n')
      const type = source.slice(source.indexOf('type SpellCastOptions = {'))
      const sent = [...type.slice(0, type.indexOf('\n  }\n')).matchAll(/^ {4}(\w+)\??:/gm)].map((match) => match[1]).filter((name) => name !== 'sourceZone')
      expect(sent.length).toBeGreaterThan(40)
      const taken = new Set<string>(CLIENT_CAST_OPTIONS as readonly string[])
      expect(sent.filter((name) => !taken.has(name))).toEqual([])
      const all = clientCastOptions({ castWithoutPayingManaCost: true, ignoreTiming: true, xValue: 3, costs: { alternative: 0 }, useFreeCastStatic: false, kicker: null })
      expect(all).toEqual({ xValue: 3, costs: { alternative: 0 }, useFreeCastStatic: false })
    })
    it('X arrives with the request', () => {
      const g = T(); g.put(1, 'Blaze', 'f', 'handCards')
      const cast = request(g, 1, { cardId: 'f', targetSeatId: 2, xValue: 4 }); expect(cast.ok, cast.error).toBe(true); g.drain()
      expect(g.seats[1].lifeTotal).toBe(16)
    })
    it('a card in another player\'s exile is found for the player who may play it', () => {
      const g = T(); setClassLevel(g.put(1, 'Rogue Class', 'class'), 3); Object.assign(g.put(2, 'Hill Giant', 'h', 'exileCards'), { exiledWithCardId: 'class' })
      const card = g.seats[1].exileCards[0]
      expect(exilePlaySeatIds(g.seats, g.state, card)).toEqual([1])
      noteExileViewer(card, 1, 'you'); expect(exiledCardViewerSeatIds(g.seats, { ...card, faceDown: true })).toEqual([1])
      const cast = request(g, 1, { cardId: 'h', sourceZone: 'landImpulse' }); expect(cast.ok, cast.error).toBe(true); g.drain(); expect(g.seatOf('h')).toBe(1)
      expect([castSourceLabel('landImpulse'), castSourceLabel('escape'), castSourceLabel('libraryTop'), castSourceLabel(undefined)]).toEqual(['exile', 'graveyard', 'library', 'hand'])
    })
    it('a face-down exiled card is shown to nobody, not even its owner, unless a player may look at it (406.3)', () => {
      const g = T(); g.put(2, 'Hill Giant', 'h', 'exileCards'); const card = g.seats[1].exileCards[0]
      expect(exiledCardViewerSeatIds(g.seats, { ...card, faceDown: true })).toEqual([]); expect(exilePlaySeatIds(g.seats, g.state, card)).toEqual([])
      expect(exiledCardViewerSeatIds(g.seats, { ...card, isForetoldFaceDown: true, foretoldBySeatId: 1 })).toEqual([1])
    })
  })

  describe('RV44: static alternative costs', () => {
    it('each is offered with its cost, and the chosen one or none is used', () => {
      const g = T(); g.put(1, 'Conspiracy Unraveler', 'u'); g.put(1, 'Primal Prayers', 'p'); g.seats[0].energyCounters = 3
      for (const id of ['a', 'b']) g.put(1, 'Serra Angel', id, 'graveyardCards')
      const card = { rulesSpell: spell(g, g.put(1, 'Grizzly Bears', 'bears', 'handCards').id, 'hand') }
      const offers = applicableStaticCastOffers(card, 'hand')
      expect(offers.map((offer) => [offer.sourceCardId, offer.energy ?? 0, offer.costs?.length ?? 0, isFreeStaticCastOffer(offer)])).toEqual([['u', 0, 1, false], ['p', 1, 0, false]])
      expect(staticCastOfferLabel(offers[1], () => '')).toBe('Primal Prayers: instead, pay 1 energy')
      expect(offers[0].costs?.[0].label).toBe('Exile any number of cards from your graveyard with total mana value 10 or greater')
      const none = request(g, 1, { cardId: 'bears', useFreeCastStatic: false }); expect(none.ok, none.error).toBe(true); g.drain()
      expect(g.seats[0].energyCounters).toBe(3); expect(g.seats[0].graveyardCards.length).toBe(2)
      g.put(1, 'Grizzly Bears', 'second', 'handCards')
      const energy = request(g, 1, { cardId: 'second', useFreeCastStatic: 'p' }); expect(energy.ok, energy.error).toBe(true); g.drain(); expect(g.seats[0].energyCounters).toBe(2)
      g.put(1, 'Grizzly Bears', 'third', 'handCards')
      const evidence = request(g, 1, { cardId: 'third', useFreeCastStatic: 'u', costs: { payments: [{ cardIds: ['a', 'b'] }] } })
      expect(evidence.ok, evidence.error).toBe(true); expect(g.seats[0].graveyardCards.length).toBe(0); expect(g.seats[0].exileCards.length).toBe(2)
    })
    it('none is offered for a cast that already has an alternative cost', () => {
      const g = T(); g.put(1, 'Conspiracy Unraveler', 'u'); g.put(1, 'Think Twice', 'tt', 'graveyardCards')
      const card = { rulesSpell: spell(g, 'tt', 'graveyard') }
      expect(card.rulesSpell.staticCastOffers).toHaveLength(1)
      expect(applicableStaticCastOffers(card, 'graveyard')).toEqual([]); expect(applicableStaticCastOffers(card, 'foretell')).toEqual([])
      expect(applicableStaticCastOffers({ ...card, landImpulsePermission: { free: true } }, 'landImpulse')).toEqual([]); expect(applicableStaticCastOffers(card, 'landImpulse')).toHaveLength(1)
    })
    it('a static for spells cast from hand is offered there only', () => {
      const g = T(); g.put(1, 'Omniscience', 'o'); const card = { rulesSpell: spell(g, g.put(1, 'Hill Giant', 'h', 'handCards').id, 'hand') }
      const offers = applicableStaticCastOffers(card, 'hand'); expect(offers.map(isFreeStaticCastOffer)).toEqual([true])
      expect(staticCastOfferLabel(offers[0], () => '')).toBe('Omniscience: cast without paying the mana cost'); expect(applicableStaticCastOffers(card, 'libraryTop')).toEqual([])
    })
  })

  describe('RV44: keyword abilities and graveyard costs the client shows', () => {
    it('a card is found in the zone its keyword ability works from', () => {
      const g = T(); g.put(1, "Djinn of Fool's Fall", 'dj', 'handCards'); g.put(1, 'Angel of Sanctions', 'an', 'graveyardCards')
      const find = (name: string, id: string) => { const found = findKeywordAbilityCard(g.seats, g.state, g.seats[0], name, id); return [found.zone, found.card?.id ?? null] }
      expect(find('plot', 'dj')).toEqual(['hand', 'dj']); expect(find('embalm', 'an')).toEqual(['graveyard', 'an']); expect(find('embalm', 'dj')).toEqual(['graveyard', null])
      const plotted: any = activateKeywordAbility(g.seats, g.state, 1, 'dj', 'plot', undefined, getBattlefieldTriggeredAbilities); expect(plotted.ok, plotted.error).toBe(true)
    })
    it('the top card of the library may be plotted for Fblthp, unless it has no mana cost', () => {
      const g = T(); g.put(1, 'Fblthp, Lost on the Range', 'fb'); g.put(1, 'Hill Giant', 'h', 'mainDeck')
      const top = () => g.seats[0].mainDeck.at(-1)
      expect(findKeywordAbilityCard(g.seats, g.state, g.seats[0], 'plot', 'h').card?.id).toBe('h')
      expect(getZoneKeywordSummary(top(), g.seats, g.state, g.seats[0], 'libraryTop')).toMatchObject({ plot: { manaCost: { red: 1, generic: 3 } } })
      g.put(1, 'Ancestral Vision', 'av', 'mainDeck'); expect(getZoneKeywordSummary(top(), g.seats, g.state, g.seats[0], 'libraryTop')).toBeNull()
    })
    it('Dream Devourer: a granted foretell is shown', () => {
      const g = T(); g.put(1, 'Dream Devourer', 'dd'); const bears = g.put(1, 'Grizzly Bears', 'b', 'handCards')
      expect(getZoneKeywordSummary(bears, g.seats, g.state, g.seats[0], 'hand')).toMatchObject({ foretell: { manaCost: { generic: 2 } } })
    })
    it('Desdemona: the printed and the granted escape cost are both listed', () => {
      const g = T(); g.put(1, "Desdemona, Freedom's Edge", 'des'); g.put(1, 'Woe Strider', 'ws', 'graveyardCards')
      expect(spell(g, 'ws', 'graveyard').escapeOptions).toBeUndefined(); g.attack('des'); g.drain(['ws'])
      expect(spell(g, 'ws', 'graveyard').escapeOptions.map((option: any) => option.exileCount).sort()).toEqual([2, 4])
    })
  })
})

describe("rv44-round-44-review-cards", () => {
  const castSpell = __imp_0_castSpell
  const NAMES = [
    'Allure of the Unknown', 'Bounty of the Hunt', 'Doubling Season', 'Reanimate', 'Servant of the Scale',
    'Act of Treason', 'Batterskull', "Beorn's Hospitality", 'Cackling Counterpart', 'Clone', 'Colossal Dreadmaw', 'Copy Enchantment',
    'Disenchant', 'Dollhouse of Horrors', 'Dreadhorde Invasion', 'Druid Class', "Estrid's Invocation", 'Forest', 'Giant Growth',
    'Glorious Anthem', 'Grizzly Bears', 'Hill Giant', 'Humility', 'Isamaru, Hound of Konda', 'Island', 'Jace Beleren', 'Kutzil, Malamet Exemplar',
    'Minion of the Wastes', 'Ms. Marvel, Elastic Ally', 'Murder', 'Myth Realized', "Necromancer's Magemark", 'Opalescence', 'Ornithopter',
    'Pacifism', 'Palace Jailer', 'Peregrin Took', 'Platinum Emperion', 'Quina, Qu Gourmet', 'Ratonhnhaké꞉ton', 'Reunion of the House',
    'Serra Angel', 'Shivan Dragon', 'Sol Ring', 'Sower of Discord', 'Spark Double', 'Starfield of Nyx', 'Stridehangar Automaton',
    'Swords to Plowshares', 'Tarmogoyf', 'The Super Hero Civil War', 'Tippy-Toe, Terrific Partner', 'Undercellar Sweep', 'Unsummon',
    'Village Messenger // Moonrise Intruder', 'Wrath of God',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const toks = (g: any, seatId = 1): string[] => g.seats[seatId - 1].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name)
  const stats = (g: any, id: string) => { const view = g.view(g.find(id)); return [view.power, view.toughness] }
  const life = (g: any) => g.seats.map((seat: any) => seat.lifeTotal)

  describe('RV44: the cards of the A13 and B22 packages', () => {
    for (const [name, token] of [['Peregrin Took', 'Food'], ['Tippy-Toe, Terrific Partner', 'Food'], ['Quina, Qu Gourmet', 'Frog']]) {
      it(`${name}: a token copy brings the additional token`, () => {
        const g = T(); g.put(1, name, 'x'); g.put(1, 'Grizzly Bears', 'bears'); g.run('Cackling Counterpart', { targetCardId: 'bears' })
        expect(toks(g).sort()).toEqual([token, 'Grizzly Bears'].sort())
      })
    }
    it('Stridehangar Automaton: a token copy of an artifact brings an additional Thopter', () => {
      const g = T(); g.put(1, 'Stridehangar Automaton', 'x'); g.put(1, 'Ornithopter', 'o'); g.run('Cackling Counterpart', { targetCardId: 'o' })
      expect(toks(g).sort()).toEqual(['Ornithopter', 'Thopter'])
    })
    it('Peregrin Took: living weapon and amass tokens bring a Food', () => {
      const g = T(); g.put(1, 'Peregrin Took', 'p'); g.cast('Batterskull'); g.drain(); expect(toks(g).sort()).toEqual(['Food', 'Germ'])
      const h = T(); h.put(1, 'Peregrin Took', 'p'); h.put(1, 'Dreadhorde Invasion', 'd'); h.step('untap'); h.drain(); expect(toks(h).sort()).toEqual(['Food', 'Zombie Army'])
    })
    for (const name of ['Kutzil, Malamet Exemplar', 'Ms. Marvel, Elastic Ally']) for (const how of ['growth', 'counter']) {
      it(`${name}: a creature that dies in the combat where it dealt damage is seen with its last power (${how})`, () => {
        const g = T(); g.put(1, name, 'k'); const d = g.put(1, 'Colossal Dreadmaw', 'd'); if (how === 'counter') d.plusOneCounters = 3
        g.put(2, 'Hill Giant', 'b'); g.attack('d'); g.runTo('declareBlockers'); block(g, 'b', 'd')
        if (how === 'growth') g.run('Giant Growth', { targetCardId: 'd' })
        g.find('d').damageMarked = 6; const before = g.seats[0].handCards.length; g.dealCombatDamage(); g.drain()
        expect(g.find('d')).toBeUndefined(); expect(g.seats[0].handCards.length - before).toBe(1)
      })
    }
    it('Sower of Discord: damage dealt as it dies in combat still costs the other chosen player life', () => {
      const g = T(); g.put(1, 'Sower of Discord', 's').chosenPlayerSeatIds = [1, 2]; g.put(1, 'Hill Giant', 'h'); g.put(2, 'Shivan Dragon', 'b')
      g.find('s').damageMarked = 2; g.attack('s', 'h'); g.runTo('declareBlockers'); block(g, 'b', 's'); g.dealCombatDamage(); g.drain()
      expect(g.find('s')).toBeUndefined(); expect(life(g)).toEqual([17, 17])
    })
    it('Undercellar Sweep: attacking a planeswalker is not attacking the player who has the initiative', () => {
      const g = T(); g.put(1, 'Undercellar Sweep', 's'); g.put(1, 'Grizzly Bears', 'b'); const j = g.put(2, 'Jace Beleren', 'j')
      j.loyaltyCounters = 3; j.counters = { loyalty: 3 }; g.state.initiativeSeatId = 2; attackPlaneswalkerAs(g, 1, 'b', 'j'); g.drain()
      expect(toks(g)).toEqual([])
    })
    it('Palace Jailer: a card that left exile and is exiled again by something else stays there', () => {
      const g = T(); g.put(2, 'Grizzly Bears', 'bears'); g.enter('Palace Jailer', 'jailer'); g.drain(['bears'])
      g.seats[1].battlefieldCards.push(g.seats[1].exileCards.splice(0, 1)[0]); g.run('Swords to Plowshares', { targetCardId: 'bears' })
      g.trigger([{ type: 'monarch-changed', seatId: 2 }]); expect(g.zone(2, 'battlefieldCards')).toEqual([]); expect(g.zone(2, 'exileCards')).toEqual(['bears'])
    })
    it('Palace Jailer: a commander cast again after its exile is not returned from a later exile', () => {
      const g = T(); g.put(2, 'Isamaru, Hound of Konda', 'isa'); g.enter('Palace Jailer', 'j'); g.drain(['isa']); expect(g.zone(2, 'exileCards')).toEqual(['isa'])
      const moved: any = moveCardToCommandZone(g.seats, { id: 'isa', targetSeatId: 2, zone: 'commander' }); expect(moved.ok, moved.error).toBe(true)
      Object.assign(g.state, { activeSeatId: 2, prioritySeatId: 2 }); g.mana()
      const cast: any = castSpell(g.seats, g.state, 2, 'isa', getCardSpellDefinition(g.seats[1].commanderCard), {}, getBattlefieldTriggeredAbilities as any, { sourceZone: 'commander' })
      expect(cast.ok, cast.error).toBe(true); g.drain(); g.state.activeSeatId = 1; g.cast('Swords to Plowshares', { targetCardId: 'isa' })
      resolveTopOfStack(g.seats, g.state, getBattlefieldTriggeredAbilities as any)
      if (g.state.pendingKeywordChoice?.kind === 'effect-decision' && g.state.pendingKeywordChoice?.chooserSeatId === 2) {
        resolvePendingKeywordChoice(g.seats, g.state, 2, { value: 'leave' }, getBattlefieldTriggeredAbilities as any)
      }
      g.trigger([{ type: 'monarch-changed', seatId: 2, previousSeatId: 1 }]); expect(g.zone(2, 'exileCards')).toEqual(['isa'])
    })
    it('Reunion of the House: total power counts a card whose power is counted', () => {
      const g = T(); for (const [name, id] of [['Tarmogoyf', 'goyf'], ['Colossal Dreadmaw', 'd'], ['Hill Giant', 'h'], ['Sol Ring', 'r'], ['Island', 'i'], ['Pacifism', 'p'], ['Wrath of God', 'w']]) g.put(1, name, id, 'graveyardCards')
      const cast = g.cast('Reunion of the House', { targetCardIds: ['goyf', 'd', 'h'] }); expect(cast.ok).toBe(false)
      expect(g.cast('Reunion of the House', { targetCardIds: ['d', 'h'] }).ok).toBe(true)
    })
    it("Necromancer's Magemark: what returns to hand is the card itself, not the copy it was", () => {
      for (const way of ['Murder', 'damage']) {
        const g = T(); g.put(2, 'Hill Giant', 'hg'); g.cast('Clone'); g.drain(['hg']); g.put(1, "Necromancer's Magemark", 'mm').attachedToCardId = 'Clone-spell'
        if (way === 'Murder') g.run('Murder', { targetCardId: 'Clone-spell' })
        else { g.find('Clone-spell').damageMarked = 9; refreshBattlefieldRuleEffects(g.seats, g.state); performStateBasedActions(g.seats, g.state, getBattlefieldTriggeredAbilities) }
        expect(g.zone(1, 'handCards')).toEqual(['Clone-spell']); expect(g.seats[0].handCards[0].name).toBe('Clone')
      }
    })
    it("Necromancer's Magemark: counters, marks and the back face stay behind", () => {
      for (const way of ['Murder', 'Wrath of God']) {
        const g = T(); Object.assign(g.put(1, 'Village Messenger // Moonrise Intruder', 'l'), { isTransformed: true, isMonstrous: true, hasDealtDamage: true, goadedBySeatIds: [2], plusOneCounters: 2 })
        g.put(1, "Necromancer's Magemark", 'mm').attachedToCardId = 'l'; g.run(way, way === 'Murder' ? { targetCardId: 'l' } : {})
        const card = g.seats[0].handCards.find((entry: any) => entry.id === 'l')
        expect([card.isTransformed, card.isMonstrous, card.hasDealtDamage, card.goadedBySeatIds, card.plusOneCounters].map(Boolean)).toEqual([false, false, false, false, false])
      }
    })
    it('Ratonhnhaké꞉ton is a new object after it leaves the battlefield', () => {
      for (const [way, targets] of [['Murder', {}], ['Unsummon', {}]] as any) {
        const g = T(); g.put(1, 'Ratonhnhaké꞉ton', 'r').hasDealtDamage = true; if (way === 'Murder') g.put(1, "Necromancer's Magemark", 'mm').attachedToCardId = 'r'
        expect(g.view(g.find('r')).keywords).not.toContain('Hexproof'); g.run(way, { ...targets, targetCardId: 'r' })
        const card = g.seats[0].handCards.pop(); g.seats[0].battlefieldCards.push(card); expect(g.view(card).keywords).toContain('Hexproof')
      }
    })
    for (const name of ["Estrid's Invocation", 'Copy Enchantment']) {
      it(`${name}: a copy of an Aura asks what it enchants`, () => {
        const g = T(); g.put(2, 'Serra Angel', 'sa'); g.put(1, 'Pacifism', 'p').attachedToCardId = 'sa'; g.put(2, 'Hill Giant', 'hg')
        g.cast(name); g.drain(['p', 'hg']); performStateBasedActions(g.seats, g.state, getBattlefieldTriggeredAbilities)
        expect(g.find(`${name}-spell`)?.attachedToCardId).toBe('hg')
      })
    }
    it('Spark Double: a copy of a planeswalker enters', () => {
      const g = T(); g.run('Jace Beleren'); g.cast('Spark Double'); g.drain(['Jace Beleren-spell']); expect(g.find('Spark Double-spell')?.name).toBe('Jace Beleren')
    })
    it('Humility with Opalescence: power and toughness by timestamp, abilities gone', () => {
      for (const order of [['Opalescence', 'Humility'], ['Humility', 'Opalescence']]) {
        const g = T(); g.put(1, 'Serra Angel', 'b'); for (const name of order) g.run(name)
        expect(stats(g, 'b')).toEqual([1, 1]); expect(g.view(g.find('b')).keywords).toEqual([]); expect(stats(g, 'Humility-spell')).toEqual(order[1] === 'Humility' ? [1, 1] : [4, 4])
      }
    })
    it('Humility with Starfield of Nyx and five enchantments', () => {
      const g = T(); g.put(1, 'Starfield of Nyx', 's'); for (let i = 0; i < 4; i += 1) g.put(1, 'Glorious Anthem', 'ga' + i)
      g.put(1, 'Humility', 'h'); g.put(2, 'Serra Angel', 'a'); expect(stats(g, 'a')).toEqual([1, 1])
    })
    it("a later effect that sets power and toughness applies over Opalescence (Myth Realized, Beorn's Hospitality)", () => {
      const g = T(); g.put(1, 'Opalescence', 'o'); g.put(1, 'Myth Realized', 'm').loreCounters = 5; expect(stats(g, 'm')).toEqual([1, 1])
      g.act('m', { index: 1 }); expect(stats(g, 'm')).toEqual([5, 5])
      const h = T(); for (const id of ['f1', 'f2', 'f3']) h.put(1, 'Forest', id); h.put(1, "Beorn's Hospitality", 'b'); h.put(1, 'Opalescence', 'o')
      expect(stats(h, 'b')).toEqual([2, 2]); h.act('b', {}); expect(stats(h, 'b')).toEqual([3, 3])
    })
    it("a creature that counts \"lands you control\" counts its new controller's (Beorn's Hospitality, Druid Class)", () => {
      const g = T(); g.put(1, 'Forest', 'f1'); g.put(1, 'Forest', 'f2'); g.put(2, 'Island', 'i1'); g.put(1, "Beorn's Hospitality", 'b'); g.act('b', {})
      g.state.activeSeatId = 2; expect(g.cast('Act of Treason', { targetCardId: 'b' }, {}, 2).ok).toBe(true); g.resolve(); expect(stats(g, 'b')).toEqual([1, 1])
      const h = T(); setClassLevel(h.put(1, 'Druid Class', 'c'), 2); h.put(1, 'Forest', 'f1'); h.put(1, 'Forest', 'f2'); h.put(2, 'Island', 'i1')
      h.activate('c', { index: 1 }); h.resolve(); h.drain(['f1']); expect(stats(h, 'f1')).toEqual([2, 2]); h.run('Disenchant', { targetCardId: 'c' })
      h.seats[1].battlefieldCards.push(h.seats[0].battlefieldCards.splice(h.seats[0].battlefieldCards.findIndex((card: any) => card.id === 'f1'), 1)[0])
      h.put(2, 'Island', 'i2'); h.put(2, 'Island', 'i3'); expect(stats(h, 'f1')).toEqual([4, 4])
    })
    it('Minion of the Wastes: no life can be paid while your life total cannot change', () => {
      const g = T(); g.put(1, 'Platinum Emperion', 'pe'); g.cast('Minion of the Wastes'); g.resolve()
      expect(g.choice()).toBeFalsy(); g.drain(); expect(life(g)).toEqual([20, 20])
    })
    it('The Super Hero Civil War: targets over the total mana value are refused and asked again', () => {
      const g = T(); g.put(2, 'Grizzly Bears', 'b'); g.put(2, 'Hill Giant', 'h'); g.put(2, 'Serra Angel', 'sa'); g.cast('The Super Hero Civil War'); g.resolve()
      if (!g.choice()) g.resolve()
      expect(() => g.answer(1, { values: ['h', 'sa'], cardIds: ['h', 'sa'] })).toThrow(/6 or less/); expect(g.choice()).toBeTruthy()
      g.answer(1, { values: ['b', 'h'], cardIds: ['b', 'h'] }); g.drain(); expect([g.seatOf('b'), g.seatOf('h')]).toEqual([1, 1])
    })
    it('a 0/0 creature put onto the battlefield gets its entry counters before it can die', () => {
      const g = T(); g.put(1, 'Servant of the Scale', 's', 'graveyardCards'); g.run('Reanimate', { targetCardId: 's' })
      expect(g.find('s')).toBeDefined(); expect(stats(g, 's')).toEqual([1, 1])
    })
    it('Bounty of the Hunt removes as many counters as it put, with Doubling Season', () => {
      const g = T(); g.put(1, 'Doubling Season', 'd'); g.put(1, 'Hill Giant', 'h'); g.run('Bounty of the Hunt', { targetCardIds: ['h'], divisions: [3] })
      expect(getCounterAmount(g.find('h'), '+1/+1')).toBe(6); g.step('endStep', 1); g.drain(); expect(getCounterAmount(g.find('h'), '+1/+1')).toBe(0)
    })
    it('Allure of the Unknown: the cards are revealed before an opponent is chosen', () => {
      const g = T(); addSeat(g, cards); for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) g.put(1, 'Hill Giant', id, 'mainDeck')
      expect(g.cast('Allure of the Unknown').ok).toBe(true); g.resolve()
      expect(g.choice()?.decision?.prompt).toBe('Choose an opponent to exile a nonland card from among them.')
      expect(JSON.stringify(g.state.stack[0])).toContain('"type":"card-revealed"')
    })
    it('Dollhouse of Horrors: the token is the 0/0 Construct with its bonus, and keeps the copied abilities', () => {
      const g = T(); g.put(1, 'Dollhouse of Horrors', 'd'); g.put(1, 'Serra Angel', 'angel', 'graveyardCards'); g.put(1, 'Ornithopter', 'o')
      g.act('d', { graveyardCardId: 'angel' }); const token = g.seats[0].battlefieldCards.find((card: any) => card.isToken)
      const constructs = g.seats[0].battlefieldCards.filter((card: any) => /Construct/.test(card.type_line)).length
      const view = g.view(token); expect(view.typeLine).toMatch(/Artifact Creature — .*Construct/); expect([view.power, view.toughness]).toEqual([constructs, constructs]); expect(view.keywords).toContain('Flying')
    })
  })
})
