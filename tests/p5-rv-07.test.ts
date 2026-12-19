// Consolidated test suite (4 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition, getCardRuleDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { clientCastOptions, clientCastTargets, findCastCard, getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { declareAttacker, passPriority } from '../server/combat-rules.mjs'
import { currentBlockRequirements } from '../server/engine/combat-restrictions.mjs'
import { coloredManaSymbolsOf } from '../server/engine/counter-helpers.mjs'
import { canUseFirstEquipFree, getGrantedCrewValues } from '../server/engine/equip-and-crew-statics.mjs'
import { matchesObject } from '../server/engine/filters.mjs'
import { currentManaValue, printedManaCost } from '../server/engine/object-characteristics.mjs'
import { preferredPermission } from '../server/engine/spell-cast-helpers.mjs'
import { graveyardCastStatic } from '../server/rules-casting/graveyard-cast-statics.mjs'
import { deriveCardCharacteristics, getLandManaAbilityOptions } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell, tapBasicLandForMana } from '../server/rules-engine.mjs'
import { cycleCard, getCyclingOffer } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { getPublicStackObject, getPublicTurnState } from '../server/table-view.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { permissionCastCosts } from '../src/features/spell-cast-choices'
import { blinkPermanentForTest } from './support/table-helpers'
import { advance, block } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("rv46s-p2-review", () => {
  // RV46R-P2: second review of round 46, packet 2.

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Phyrexian Unlife', 'Hill Giant', 'The Last Ronin', 'Cloudshift', 'Patron of the Nezumi', 'Cruel Celebrant', 'Jace Beleren',
      'Lightning Bolt', 'Vizier of the Menagerie', 'Hopeful Eidolon', 'Animal Attendant', 'Grizzly Bears', 'Whipcorder', "Vincent's Limit Break", 'Serra Angel',
      'Frogify', 'Murder', 'Midnight Arsonist', 'Caged Sun', 'Doubling Cube', 'Extraplanar Lens', 'Forsaken Monument', 'Vampire Nighthawk', 'Adarkar Valkyrie',
      'Battle Cry', 'Searing Blood', 'Blood Artist', 'Zulaport Cutthroat', 'Raggadragga, Goreguts Boss', 'Cryptolith Rite', 'Rest in Peace', 'Hardened Scales', 'Gilanra, Caller of Wirewood',
      'Carnelian Orb of Dragonkind', 'Shivan Dragon', 'Fire // Ice', 'Supernatural Stamina', 'Doomed Traveler', 'Young Wolf', 'Arm with Aether',
      'Crypt Ghast', 'Ornithopter', 'Double Major', 'Counterspell', 'Opal Palace', "Guildmages' Forum", 'Colossal Dreadmaw', 'Kozilek, Butcher of Truth'])
  })
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const table = () => familyTable(cards) as any
  const cast = (game: any, seat: number, name: string, id: string, targets: any = {}, choices: any = {}) => {
    game.mana()
    const result = game.castRaw(seat, name, id, targets, choices)
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
  }
  const where = (game: any, id: string) => game.seats.flatMap((seat: any) => ['handCards', 'battlefieldCards', 'graveyardCards', 'exileCards']
    .filter((zone) => (seat[zone] ?? []).some((card: any) => card.id === id)).map((zone) => `${seat.id}:${zone}`)).join()
  const stateBased = (game: any) => { game.trigger((performStateBasedActions(game.seats, game.state) as any).events); game.drain() }
  const tapAttendant = (game: any, color?: string) => {
    game.state.prioritySeatId = 1
    const args: any[] = new Array(25).fill(undefined)
    args[11] = color
    const tapped = (activateLandAbility as any)(game.seats, game.state, 1, 'attendant', 0, ...args)
    expect(tapped.ok, tapped.error).toBe(true)
  }

  // The mana of any color of a land whose second ability costs {1}.
  const tapPalace = (game: any) => {
    const land = game.find('attendant')
    land.landRulesDefinition = getCardLandRulesDefinition(land)
    const options = getLandManaAbilityOptions(land, game.seats, game.state) as any[]
    const index = options.findIndex((option) => JSON.stringify(option).toLowerCase().includes('green'))
    game.state.prioritySeatId = 1
    const tapped = (tapBasicLandForMana as any)(game.seats, game.state, 1, 'attendant', 'green', index)
    expect(tapped.ok, tapped.error).toBe(true)
  }

  describe('RV46S packet 2', () => {
    it('1. Phyrexian Unlife: combat damage at less than 1 life gives poison counters (120.3b)', () => {
      const game = table()
      game.put(2, 'Phyrexian Unlife', 'unlife')
      game.seats[1].lifeTotal = -1
      game.put(1, 'Hill Giant', 'giant')
      game.attack('giant')
      game.dealCombatDamage()
      expect([game.seats[1].lifeTotal, game.seats[1].poisonCounters ?? 0]).toEqual([-1, 3])
    })

    it('2. The Last Ronin III: an attacker that left and came back is a new object (400.7)', () => {
      const game = table()
      game.put(1, 'The Last Ronin', 'ronin').loreCounters = 2
      game.put(1, 'Hill Giant', 'giant')
      game.step('draw')
      game.drain()
      game.attack('giant')
      expect(game.state.stack).toHaveLength(1)
      cast(game, 1, 'Cloudshift', 'cloudshift', { targetCardId: 'giant' })
      game.drain()
      expect(getCounterAmount(game.find('giant'), '+1/+1')).toBe(0)
    })

    it('3a. Patron of the Nezumi: an opposing planeswalker with loyalty 0 is put into a graveyard (704.5i)', () => {
      const game = table()
      game.put(1, 'Patron of the Nezumi', 'patron')
      game.put(2, 'Jace Beleren', 'jace').numberCounter = 3
      cast(game, 1, 'Lightning Bolt', 'bolt', { targetCardId: 'jace' })
      game.drain()
      stateBased(game)
      expect(where(game, 'jace')).toBe('2:graveyardCards')
      expect(game.seats[1].lifeTotal).toBe(19)
    })

    it('3b. Cruel Celebrant: your planeswalker with loyalty 0 dies (700.4, 704.5i)', () => {
      const game = table()
      game.put(1, 'Cruel Celebrant', 'celebrant')
      game.put(1, 'Jace Beleren', 'jace').numberCounter = 3
      cast(game, 2, 'Lightning Bolt', 'bolt', { targetCardId: 'jace' })
      game.drain()
      stateBased(game)
      expect(where(game, 'jace')).toBe('1:graveyardCards')
      expect(game.seats[0].lifeTotal).toBe(21)
    })

    it('4. Vizier of the Menagerie: a bestowed spell is not a creature spell (702.103b)', () => {
      const game = table()
      game.put(1, 'Vizier of the Menagerie', 'vizier')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Hopeful Eidolon', 'eidolon', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY, blue: 4 }
      game.state.prioritySeatId = 1
      const sent = { cardId: 'eidolon', bestow: true, targetCardId: 'giant', askTargetGroups: true }
      const card = findCastCard(game.seats, game.state, game.seats[0], 'hand', 'eidolon')
      const result = castSpell(game.seats, game.state, 1, 'eidolon', getCardSpellDefinition(card), clientCastTargets(sent), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(sent), sourceZone: 'hand' } as any) as any
      expect(result.ok).toBe(false)
    })

    it('5. Animal Attendant: two activations paying for one spell give two counters', () => {
      const game = table()
      game.put(1, 'Animal Attendant', 'attendant')
      game.seats[0].manaCounters = { ...EMPTY }
      tapAttendant(game, 'green')
      game.find('attendant').rotation = 0
      tapAttendant(game, 'green')
      const result = game.castRaw(1, 'Grizzly Bears', 'bears')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.find('bears').plusOneCounters).toBe(2)
    })

    it('6. Animal Attendant: a face-down Human card is a non-Human creature spell (708.4)', () => {
      const game = table()
      game.put(1, 'Animal Attendant', 'attendant')
      const whipcorder = game.put(1, 'Whipcorder', 'whipcorder', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY, colorless: 2 }
      tapAttendant(game, 'green')
      const result = castSpell(game.seats, game.state, 1, 'whipcorder', getCardSpellDefinition(whipcorder), {}, getBattlefieldTriggeredAbilities,
        { sourceZone: 'hand', morph: true } as any) as any
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      game.drain()
      expect(game.find('whipcorder').plusOneCounters).toBe(1)
    })

    it('7. Animal Attendant: "enters with an additional counter" does not use the stack (614.1c)', () => {
      const game = table()
      game.put(1, 'Animal Attendant', 'attendant')
      game.seats[0].manaCounters = { ...EMPTY, colorless: 1 }
      tapAttendant(game, 'green')
      const result = game.castRaw(1, 'Grizzly Bears', 'bears')
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      expect(game.state.stack).toHaveLength(1)
    })

    it("8. Vincent's Limit Break: a creature that lost all abilities afterwards does not return (613.7, 603.10a)", () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel')
      cast(game, 1, "Vincent's Limit Break", 'vincent', {}, { modeIndexes: [2], modeTargets: { 2: { targetCardId: 'angel' } } })
      game.drain()
      cast(game, 2, 'Frogify', 'frogify', { targetCardId: 'angel' }, { ignoreTiming: true })
      game.drain()
      expect(game.view(game.find('angel')).power).toBe(1)
      cast(game, 2, 'Murder', 'murder', { targetCardId: 'angel' })
      game.drain()
      expect(where(game, 'angel')).toBe('1:graveyardCards')
    })

    it('9. Midnight Arsonist: triggered mana abilities and Doubling Cube are mana abilities (605.1a, 605.1b)', () => {
      const game = table()
      const names = ['Caged Sun', 'Doubling Cube', 'Extraplanar Lens', 'Forsaken Monument']
      for (const name of names) game.put(2, name, name)
      const ctx = { seats: game.seats, turnState: game.state, bindings: {}, subject: null, stackObject: { controllerSeatId: 1 } } as any
      expect(names.filter((name) => matchesObject(ctx, game.find(name), game.seats[1], { hasManaAbility: false } as any))).toEqual([])
    })
  })

  describe('RV46R packet 2: more of each finding', () => {
    const put = (game: any, seat: number, name: string, id: string, zone = 'battlefieldCards') => game.put(seat, name, id, zone)
    const plain = (game: any, mana: Record<string, number>) => { game.seats[0].manaCounters = { ...EMPTY, ...mana } }
    const castPaid = (game: any, name: string, id: string, choices: any = {}, targets: any = {}) => {
      const result = game.castRaw(1, name, id, targets, choices)
      expect(result.ok, result.error).toBe(true)
      game.trigger(result.events ?? [])
      return result
    }

    it('1. lifelink still gains, and the damaged player has not lost life this turn', () => {
      const game = table()
      put(game, 2, 'Phyrexian Unlife', 'unlife')
      game.seats[1].lifeTotal = 0
      put(game, 1, 'Vampire Nighthawk', 'hawk')
      game.attack('hawk')
      game.dealCombatDamage()
      expect([game.seats[1].lifeTotal, game.seats[1].poisonCounters, game.seats[0].lifeTotal]).toEqual([0, 2, 22])
      expect(JSON.stringify(game.state.lifeLostThisTurnBySeatId ?? game.state.lifeLostBySeatThisTurn ?? {})).not.toContain('"2"')
    })

    it('2. The Last Ronin III: the attacker that stayed gets its counters', () => {
      const game = table()
      put(game, 1, 'The Last Ronin', 'ronin').loreCounters = 2
      put(game, 1, 'Hill Giant', 'giant')
      game.step('draw')
      game.drain()
      game.attack('giant')
      game.drain()
      expect(getCounterAmount(game.find('giant'), '+1/+1')).toBe(3)
    })

    it('2. Battle Cry: a blocker flickered in response gets nothing; one that stayed gets +0/+1', () => {
      for (const flicker of [true, false]) {
        const game = table()
        put(game, 1, 'Grizzly Bears', 'bears')
        put(game, 2, 'Hill Giant', 'giant')
        cast(game, 1, 'Battle Cry', 'cry')
        game.drain()
        game.trigger([{ type: 'creature-blocks', cardId: 'giant', seatId: 2, attackerId: 'bears' }])
        expect(game.state.stack).toHaveLength(1)
        if (flicker) cast(game, 2, 'Cloudshift', 'cloudshift', { targetCardId: 'giant' })
        game.drain()
        expect(game.view(game.find('giant')).toughness).toBe(flicker ? 3 : 4)
      }
    })

    it('2. Adarkar Valkyrie follows the creature into the graveyard; Searing Blood deals its damage', () => {
      const game = table()
      put(game, 1, 'Adarkar Valkyrie', 'valkyrie')
      put(game, 2, 'Hill Giant', 'giant')
      game.act('valkyrie', { targetCardId: 'giant' })
      cast(game, 2, 'Murder', 'murder', { targetCardId: 'giant' })
      game.drain()
      expect(where(game, 'giant')).toBe('1:battlefieldCards')
      put(game, 2, 'Grizzly Bears', 'bears')
      cast(game, 1, 'Searing Blood', 'blood', { targetCardId: 'bears' })
      game.drain()
      stateBased(game)
      expect(where(game, 'bears')).toBe('2:graveyardCards')
      expect(game.seats[1].lifeTotal).toBe(17)
    })

    it('3. a planeswalker that is a creature dies once, two planeswalkers at once each count, and each left once', () => {
      const game = table()
      put(game, 1, 'Cruel Celebrant', 'celebrant')
      put(game, 1, 'Zulaport Cutthroat', 'cutthroat')
      const walker = put(game, 1, 'Jace Beleren', 'walker')
      Object.assign(walker, { type_line: 'Legendary Planeswalker Creature — Jace', power: '3', toughness: '3', numberCounter: 0 })
      stateBased(game)
      expect(where(game, 'walker')).toBe('1:graveyardCards')
      expect(game.seats[0].lifeTotal).toBe(22)
      expect(game.seats[0].graveyardCards.find((card: any) => card.id === 'walker').battlefieldExits).toBe(1)
      put(game, 1, 'Jace Beleren', 'j1').numberCounter = 0
      put(game, 1, 'Jace Beleren', 'j2').numberCounter = 0
      stateBased(game)
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(where(game, 'j2')).toBe('1:graveyardCards')
    })

    it('3. together with a creature; with Rest in Peace it is exiled and nothing died', () => {
      const game = table()
      put(game, 1, 'Cruel Celebrant', 'celebrant').damageMarked = 2
      put(game, 1, 'Jace Beleren', 'jace').numberCounter = 0
      stateBased(game)
      expect(game.seats[0].lifeTotal).toBe(22)
      const exiled = table()
      put(exiled, 1, 'Cruel Celebrant', 'celebrant')
      put(exiled, 2, 'Rest in Peace', 'rest')
      put(exiled, 1, 'Jace Beleren', 'jace').numberCounter = 0
      stateBased(exiled)
      expect(where(exiled, 'jace')).toBe('1:exileCards')
      expect(exiled.seats[0].lifeTotal).toBe(20)
    })

    it('4. mana for creature spells only does not pay for a bestowed spell; it pays for the creature', () => {
      for (const bestow of [true, false]) {
        const game = table()
        put(game, 1, 'Hill Giant', 'giant')
        put(game, 1, 'Hopeful Eidolon', 'eidolon', 'handCards')
        game.seats[0].manaCounters = { ...EMPTY }
        game.seats[0].restrictedManaCounters = { creature: { ...EMPTY, white: 4 } }
        const result = castSpell(game.seats, game.state, 1, 'eidolon', getCardSpellDefinition(game.seats[0].handCards[0]), bestow ? { targetCardId: 'giant' } : {},
          getBattlefieldTriggeredAbilities, { sourceZone: 'hand', ...(bestow ? { bestow: true } : {}) } as any) as any
        expect(result.ok, result.error).toBe(!bestow)
      }
    })

    it('4. half of a split card is judged by itself: Fire is no multicolored spell (709.3b)', () => {
      const game = table()
      put(game, 2, 'Grizzly Bears', 'bears')
      plain(game, {})
      game.seats[0].restrictedManaCounters = { multicolored: { ...EMPTY, red: 2 } }
      const fire = put(game, 1, 'Fire // Ice', 'fire', 'handCards')
      const result = castSpell(game.seats, game.state, 1, 'fire', getCardSpellDefinition(fire), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities,
        { sourceZone: 'hand', splitFaceIndex: 0, targetDivision: [2], targetGroups: [[{ targetSeatId: 2, amount: 2 }]] } as any) as any
      expect(result.ok).toBe(false)
    })

    it('4. a face-down Dragon is no Dragon spell; a face-up one is (Carnelian Orb gives haste to Dragons only)', () => {
      for (const [name, haste] of [['Shivan Dragon', true], ['Hill Giant', false]] as const) {
        const game = table()
        put(game, 1, 'Carnelian Orb of Dragonkind', 'attendant')
        plain(game, { red: 1, colorless: 4 })
        tapAttendant(game)
        castPaid(game, name, 'spell')
        expect(game.state.stack).toHaveLength(1)
        game.drain()
        expect(game.view(game.find('spell')).keywords.includes('Haste')).toBe(haste)
      }
    })

    it('5. all the mana of one activation counts once', () => {
      const game = table()
      plain(game, { green: 2 })
      const effect = { type: 'spellRider', where: { types: ['Creature'] }, label: 'rider', entryCounters: 1 }
      game.seats[0].landManaProvenance = [0, 1].map(() => ({ color: 'green', sourceCardId: 'x', sourceCardName: 'X', sourceSeatId: 1, effect, activation: 1 }))
      castPaid(game, 'Grizzly Bears', 'bears')
      game.drain()
      expect(game.find('bears').plusOneCounters).toBe(1)
    })

    it('5. Opal Palace: the commander enters with a counter for each time it was cast, this one included, without the stack', () => {
      const game = table()
      put(game, 1, 'Opal Palace', 'attendant')
      const commander = Object.assign(put(game, 1, 'Grizzly Bears', 'cmd', 'mainDeck'), { isCommander: true })
      game.seats[0].mainDeck = []
      game.seats[0].commanderCard = commander
      game.seats[0].commanderIds = ['cmd']
      game.seats[0].commanderCastCounts = { cmd: 1 }
      plain(game, { green: 5 })
      tapPalace(game)
      game.state.prioritySeatId = 1
      const result = (castSpell as any)(game.seats, game.state, 1, 'cmd', getCardSpellDefinition(commander), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'commander' })
      expect(result.ok, result.error).toBe(true)
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(getCounterAmount(game.find('cmd'), '+1/+1')).toBe(2)
    })

    it("5. Guildmages' Forum: a multicolored creature spell enters with a counter, another creature without", () => {
      for (const [name, counters] of [['Raggadragga, Goreguts Boss', 1], ['Hill Giant', 0]] as const) {
        const game = table()
        put(game, 1, "Guildmages' Forum", 'attendant')
        plain(game, { green: 1, red: 4 })
        tapPalace(game)
        castPaid(game, name, 'spell')
        expect(game.state.stack).toHaveLength(1)
        game.drain()
        expect(getCounterAmount(game.find('spell'), '+1/+1')).toBe(counters)
      }
    })

    it('5. Gilanra: "when you spend this mana" stays a trigger, one for each activation', () => {
      const game = table()
      put(game, 1, 'Gilanra, Caller of Wirewood', 'attendant')
      for (let index = 0; index < 4; index += 1) put(game, 1, 'Hill Giant', `lib-${index}`, 'mainDeck')
      plain(game, { colorless: 4 })
      tapAttendant(game)
      game.find('attendant').rotation = 0
      tapAttendant(game)
      castPaid(game, 'Colossal Dreadmaw', 'dreadmaw')
      expect(game.state.stack).toHaveLength(3)
      game.drain()
      expect(game.seats[0].handCards).toHaveLength(2)
    })

    it('7. the counter goes through Hardened Scales as the creature enters; a countered spell takes it along', () => {
      const game = table()
      put(game, 1, 'Animal Attendant', 'attendant')
      put(game, 1, 'Hardened Scales', 'scales')
      plain(game, { colorless: 1 })
      tapAttendant(game, 'green')
      castPaid(game, 'Grizzly Bears', 'bears')
      game.drain()
      expect(game.find('bears').plusOneCounters).toBe(2)
      const other = table()
      put(other, 1, 'Animal Attendant', 'attendant')
      plain(other, { colorless: 1 })
      tapAttendant(other, 'green')
      const { stackObject } = castPaid(other, 'Grizzly Bears', 'bears')
      cast(other, 2, 'Counterspell', 'counter', { stackObjectId: stackObject.id })
      other.drain()
      expect(where(other, 'bears')).toBe('1:graveyardCards')
      const again = other.seats[0].graveyardCards.splice(0, 1)[0]
      other.seats[0].handCards.push(again)
      plain(other, { green: 2 })
      other.state.prioritySeatId = 1
      const recast = castSpell(other.seats, other.state, 1, 'bears', getCardSpellDefinition(again), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'hand' } as any) as any
      expect(recast.ok, recast.error).toBe(true)
      other.drain()
      expect(other.find('bears').plusOneCounters ?? 0).toBe(0)
    })

    it('7. a copy of the spell does not have the counter', () => {
      const game = table()
      put(game, 1, 'Animal Attendant', 'attendant')
      plain(game, { colorless: 1 })
      tapAttendant(game, 'green')
      const { stackObject } = castPaid(game, 'Grizzly Bears', 'bears')
      cast(game, 1, 'Double Major', 'major', { stackObjectId: stackObject.id })
      game.drain()
      const bears = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Grizzly Bears')
      expect(bears.map((card: any) => [card.isToken === true, card.plusOneCounters ?? 0]).sort()).toEqual([[false, 1], [true, 0]])
    })

    it("8. a grant after the loss stays (Supernatural Stamina), also on the battlefield (Arm with Aether)", () => {
      const game = table()
      put(game, 1, 'Serra Angel', 'angel')
      cast(game, 2, 'Frogify', 'frogify', { targetCardId: 'angel' }, { ignoreTiming: true })
      game.drain()
      cast(game, 1, 'Supernatural Stamina', 'stamina', { targetCardId: 'angel' })
      game.drain()
      cast(game, 2, 'Murder', 'murder', { targetCardId: 'angel' })
      game.drain()
      expect(where(game, 'angel')).toBe('1:battlefieldCards')
      for (const lossFirst of [true, false]) {
        const combat = table()
        put(combat, 1, 'Serra Angel', 'angel')
        put(combat, 2, 'Hill Giant', 'giant')
        const steps = [() => cast(combat, 2, 'Frogify', 'frogify', { targetCardId: 'angel' }, { ignoreTiming: true }), () => cast(combat, 1, 'Arm with Aether', 'arm')]
        for (const step of lossFirst ? steps : steps.reverse()) { step(); combat.drain() }
        combat.trigger([{ type: 'damage-dealt', sourceCardId: 'angel', sourceControllerSeatId: 1, targetSeatId: 2, amount: 1, combat: true, isCombatDamage: true }])
        expect(combat.state.stack).toHaveLength(lossFirst ? 1 : 0)
      }
    })

    it('8. a creature that lost its abilities has no "dies" ability or undying of its own (603.10a)', () => {
      for (const name of ['Doomed Traveler', 'Young Wolf', 'Blood Artist']) {
        const game = table()
        put(game, 1, name, 'victim')
        cast(game, 2, 'Frogify', 'frogify', { targetCardId: 'victim' }, { ignoreTiming: true })
        game.drain()
        cast(game, 2, 'Murder', 'murder', { targetCardId: 'victim' })
        game.drain()
        expect(game.seats[0].battlefieldCards).toHaveLength(0)
        expect(game.seats[0].lifeTotal).toBe(20)
      }
    })

    it('8. "put into a graveyard from anywhere" is the card\'s ability in the graveyard and still triggers', () => {
      const game = table()
      put(game, 1, 'Kozilek, Butcher of Truth', 'kozilek')
      put(game, 1, 'Grizzly Bears', 'old', 'graveyardCards')
      cast(game, 2, 'Frogify', 'frogify', { targetCardId: 'kozilek' }, { ignoreTiming: true })
      game.drain()
      cast(game, 2, 'Murder', 'murder', { targetCardId: 'kozilek' })
      game.drain()
      expect(where(game, 'old')).not.toBe('1:graveyardCards')
    })

    it('9. Crypt Ghast has a mana ability, Ornithopter none, and a permanent that lost its abilities none', () => {
      const game = table()
      const ctx = { seats: game.seats, turnState: game.state, bindings: {}, subject: null, stackObject: { controllerSeatId: 1 } } as any
      const has = (id: string) => { game.trigger([]); return matchesObject(ctx, game.find(id), game.seats[0], { hasManaAbility: true } as any) }
      put(game, 1, 'Crypt Ghast', 'ghast')
      put(game, 1, 'Ornithopter', 'thopter')
      put(game, 1, 'Animal Attendant', 'attendant')
      expect([has('ghast'), has('thopter'), has('attendant')]).toEqual([true, false, true])
      cast(game, 2, 'Frogify', 'f1', { targetCardId: 'ghast' }, { ignoreTiming: true })
      game.drain()
      cast(game, 2, 'Frogify', 'f2', { targetCardId: 'attendant' }, { ignoreTiming: true })
      game.drain()
      expect([has('ghast'), has('attendant')]).toEqual([false, false])
    })
    it('9. Raggadragga counts granted mana abilities and stops for a creature that lost its own', () => {
      const game = table()
      put(game, 1, 'Raggadragga, Goreguts Boss', 'boss')
      put(game, 1, 'Animal Attendant', 'attendant')
      put(game, 1, 'Hill Giant', 'giant')
      const powers = () => { game.trigger([]); return ['attendant', 'giant'].map((id) => game.view(game.find(id)).power) }
      expect(powers()).toEqual([4, 3])
      cast(game, 2, 'Frogify', 'frogify', { targetCardId: 'attendant' }, { ignoreTiming: true })
      game.drain()
      expect(powers()).toEqual([1, 3])
      put(game, 1, 'Cryptolith Rite', 'rite')
      expect(powers()[1]).toBe(5)
    })
  })
})

describe("rv46s-p3-review", () => {
  // RV46R-P3: the second review of packet 3 of round 46; each test failed before the fix in docs/batches/2026-12-13-rv46r-p3-second-review.md.

  const NAMES = ['Leonin Shikari', 'Bonesplitter', "Kenrith's Transformation", 'Grizzly Bears', 'Phosphorescent Feast', 'Beanstalk Giant // Fertile Footsteps', 'Forgotten Ancient', 'Hardened Scales',
    'Midnight Ritual', 'Peregrin Took', 'Celebrate the Harvest', "Cosi's Trickster", 'Forest', 'Island', "Fortune's Favor", "Sauron's Ransom", 'Nettling Imp', 'Raging Goblin', 'Pendrell Flux',
    'Kotori, Pilot Prodigy', 'Forge Anew', 'Fire // Ice', 'Delver of Secrets // Insectile Aberration', 'Bioshift', 'Goldberry, River-Daughter', 'Slippery Bogbonder', 'Doubling Season', 'Solemnity',
    'Curse of the Swine', 'Hour of Need', 'Rampage of the Clans', 'Terastodon', 'Descent of the Dragons', 'Rally the Horde', 'Sol Ring', 'Hill Giant', 'Mountain',
    'Realms Uncharted', "Firemind's Foresight", 'Psychogenic Probe', 'Enlightened Tutor', 'Cultivate', 'Swamp', 'Plains', 'Lightning Bolt', 'Shock', 'Atris, Oracle of Half-Truths', 'Curator of Destinies', 'Riddles in the Dark',
    'Juggernaut', 'Hunt Down', 'Wall of Wood']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('RV46R-P3 (second review of round 46, packet 3)', () => {
    it('1 Leonin Shikari that lost all abilities gives no instant-speed equip (613.1f)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Leonin Shikari', 'shikari'); game.put(1, 'Bonesplitter', 'sword'); game.put(1, 'Grizzly Bears', 'bears')
      game.run("Kenrith's Transformation", { targetCardId: 'shikari' })
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 1, step: 'declareAttackers' })
      expect((activateKeywordAbility(game.seats, game.state, 1, 'sword', 'equip', 'bears') as any).ok).toBe(false)
    })
    it('1 a permanent that lost all abilities grants no crew and no free equip (613.1f)', () => {
      const game: any = familyTable(cards)
      const kotori = game.put(1, 'Kotori, Pilot Prodigy', 'kotori'); game.put(1, 'Forge Anew', 'forge'); game.put(1, 'Bonesplitter', 'sword')
      const vehicle = { id: 'van', name: 'Van', type_line: 'Artifact — Vehicle', rotation: 0, keywords: [] }
      game.seats[0].battlefieldCards.push(vehicle)
      const crew = () => getGrantedCrewValues(game.seats, game.state, 1, vehicle, getCardRuleDefinition)
      const free = () => canUseFirstEquipFree(game.seats, game.state, 1, getCardRuleDefinition)
      expect([crew().length > 0, free()]).toEqual([true, true])
      game.run("Kenrith's Transformation", { targetCardId: kotori.id })
      game.state.continuousEffects = [...(game.state.continuousEffects ?? []), { id: 'lose', timestamp: 900, targetCardId: 'forge', duration: 'permanent', layer: 'ability', operation: { type: 'removeAllAbilities' } }]
      expect([crew(), free()]).toEqual([[], false])
    })
    it('2 Phosphorescent Feast: an Adventure card in hand has only its own mana cost (715.4): Beanstalk Giant {6}{G} gives 2 life', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Beanstalk Giant // Fertile Footsteps', 'giant', 'handCards')
      game.run('Phosphorescent Feast', {}, {}, [['giant']])
      expect(game.seats[0].lifeTotal).toBe(22)
    })
    it('3 Forgotten Ancient: counters moved are put on the creature (122.5), so Hardened Scales adds one', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Forgotten Ancient', 'ancient').plusOneCounters = 3
      game.put(1, 'Hardened Scales', 'scales'); game.put(1, 'Grizzly Bears', 'bears')
      game.step('untap', 1)
      game.drain(['bears', 'ancient\0+1/+1', 'ancient\0+1/+1', 'ancient\0+1/+1'])
      expect([game.find('ancient').plusOneCounters ?? 0, game.find('bears').plusOneCounters]).toEqual([0, 4])
    })
    it('4 Midnight Ritual creates its Zombies in one event (614.1): Peregrin Took adds one Food, not one for each', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Peregrin Took', 'took')
      for (const id of ['g1', 'g2']) game.put(1, 'Grizzly Bears', id, 'graveyardCards')
      game.run('Midnight Ritual', { targetCardIds: ['g1', 'g2'] }, { xValue: 2 })
      expect([game.tokens(1, 'Zombie').length, game.tokens(1, 'Food').length]).toEqual([2, 1])
    })
    // Both players lose two objects where the card allows it; each player's tokens are one creation, so Took adds one Food.
    const both = { targetCardIds: ['m1', 'm2', 't1'] }
    const EACH_CONTROLLER: [string, string, string, any, any][] = [
      ['Curse of the Swine', 'Grizzly Bears', 'Boar', both, { xValue: 3 }], ['Hour of Need', 'Grizzly Bears', 'Sphinx', both, {}],
      ['Descent of the Dragons', 'Grizzly Bears', 'Dragon', both, {}], ['Rampage of the Clans', 'Sol Ring', 'Centaur', {}, {}], ['Terastodon', 'Sol Ring', 'Elephant', null, {}]]
    for (const [name, victim, token, targets, choices] of EACH_CONTROLLER) it(`4 ${name}: each player's tokens are created in one event`, () => {
      const game: any = familyTable(cards)
      game.put(1, 'Peregrin Took', 'took'); game.put(2, 'Peregrin Took', 'took2')
      game.put(1, victim, 'm1'); game.put(1, victim, 'm2'); game.put(2, victim, 't1')
      if (targets === null) game.run(name, {}, choices, [['m1', 'm2', 't1'], 'yes'])
      else game.run(name, targets, choices)
      expect([game.find('m1'), game.find('m2'), game.find('t1')]).toEqual([undefined, undefined, undefined])
      expect([1, 2].map((seat) => [game.tokens(seat, token).length, game.tokens(seat, 'Food').length])).toEqual([[2, 1], [1, 1]])
    })
    it('4 Rally the Horde creates its Warriors together; Hour of Need and Descent of the Dragons may have no target', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Peregrin Took', 'took')
      // The top of the library is the end: three nonlands, then a land last.
      game.seats[0].mainDeck = ['Forest', 'Shock', 'Sol Ring', 'Shock', 'Sol Ring', 'Shock'].map((card, index) => ({ ...cards.get(card), id: `lib-${index}` }))
      game.run('Rally the Horde')
      expect([game.tokens(1, 'Warrior').length, game.tokens(1, 'Food').length]).toEqual([5, 1])
      for (const name of ['Hour of Need', 'Descent of the Dragons']) game.run(name, { targetCardIds: [] })
      expect(game.tokens(1, 'Food')).toHaveLength(1)
    })
    it('5 Celebrate the Harvest: the search shuffles the library (701.24), so Cosi\'s Trickster triggers', () => {
      const game: any = familyTable(cards)
      game.put(2, "Cosi's Trickster", 'trick'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Forest', 'forest', 'mainDeck')
      expect(game.cast('Celebrate the Harvest').ok).toBe(true)
      game.resolve()
      const found: any = resolveLandcycling(game.seats[0], 'forest', Math.random, false, game.state, game.seats)
      expect(found.ok, found.error).toBe(true)
      game.trigger(found.events)
      game.drain()
      expect(game.find('trick').plusOneCounters ?? 0).toBe(1)
    })
    for (const name of ["Fortune's Favor", "Sauron's Ransom"]) it(`6 ${name}: the choice of a pile shows the cards of the face-up pile`, () => {
      const game: any = familyTable(cards)
      expect(game.cast(name, name === "Fortune's Favor" ? { targetSeatId: 2 } : {}).ok).toBe(true)
      game.resolve()
      for (let guard = 0; guard < 6 && !game.offered().includes('face-up'); guard += 1) {
        const [first] = game.offered()
        game.answer(game.choice().chooserSeatId, { value: first, cardIds: [first], values: [first] })
      }
      expect(game.choice().chooserSeatId).toBe(1)
      expect(game.choice().decision.options.find((option: any) => option.value === 'face-up').label).toContain('Island')
    })
    it('7 Nettling Imp: a creature that left and came back (with haste) is not forced to attack (400.7)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Nettling Imp', 'imp'); game.put(2, 'Raging Goblin', 'goblin')
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 1, step: 'upkeep' })
      game.act('imp', { targetCardId: 'goblin' })
      blinkPermanentForTest(game, 'goblin')
      game.attackAs(2) // no attackers declared: allowed
    })
    it('7 Hunt Down: the requirement to block names two objects; neither is bound after it left and came back (400.7)', () => {
      for (const gone of ['goblin', 'wall', null]) {
        const game: any = familyTable(cards)
        game.put(1, 'Raging Goblin', 'goblin'); game.put(2, 'Wall of Wood', 'wall')
        expect(game.cast('Hunt Down', { targetCardId: 'wall', secondTargetCardId: 'goblin' }).ok).toBe(true)
        game.drain()
        if (gone) blinkPermanentForTest(game, gone)
        expect(currentBlockRequirements(game.seats, game.state)).toHaveLength(gone ? 0 : 1)
      }
    })
    it('7 Juggernaut: a requirement printed on the card still applies after it left and came back', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Juggernaut', 'jug')
      blinkPermanentForTest(game, 'jug')
      game.state.turnNumber += 2 // its controller's next turn: no longer summoning sick
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(() => game.attackAs(1)).toThrow(/must attack/)
    })
    it('8 Pendrell Flux: a face-down creature has no mana cost (708.2a), which can\'t be paid (118.6): it is sacrificed', () => {
      const game: any = familyTable(cards)
      Object.assign(game.put(1, 'Grizzly Bears', 'bears'), { isMorphedFaceDown: true, isFlipped: true })
      game.run('Pendrell Flux', { targetCardId: 'bears' })
      game.step('untap', 1)
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      expect(game.choice()?.decision?.type ?? 'nothing asked').toBe('nothing asked')
      expect(game.find('bears')).toBeUndefined()
    })
    it('2 the mana cost a card has: an Adventurer its own, a split card both halves, a double-faced card its front, a face-down permanent none', () => {
      const cost = (name: string, fields = {}) => printedManaCost({ ...cards.get(name), ...fields })
      expect(cost('Beanstalk Giant // Fertile Footsteps')).toBe('{6}{G}')
      expect(coloredManaSymbolsOf([cards.get('Fire // Ice')], 'R') + coloredManaSymbolsOf([cards.get('Fire // Ice')], 'U')).toBe(2)
      expect([cost('Delver of Secrets // Insectile Aberration'), cost('Delver of Secrets // Insectile Aberration', { isTransformed: true })]).toEqual(['{U}', ''])
      expect([cost('Grizzly Bears', { isMorphedFaceDown: true }), currentManaValue({ ...cards.get('Grizzly Bears'), isMorphedFaceDown: true })]).toEqual(['', 0])
    })
    it('3 the counters chosen are placed once: Hardened Scales adds one for Bioshift, Goldberry and Slippery Bogbonder', () => {
      const shift: any = familyTable(cards)
      shift.put(1, 'Hardened Scales', 'scales'); shift.put(1, 'Hill Giant', 'giant').plusOneCounters = 3; shift.put(1, 'Grizzly Bears', 'bears')
      expect(shift.cast('Bioshift', { targetGroups: [{ cardId: 'giant' }, { cardId: 'bears' }] }, { hybridManaPayments: ['blue'] }).ok).toBe(true)
      shift.drain(['giant\0+1/+1', 'giant\0+1/+1', 'done'])
      expect([shift.find('giant').plusOneCounters, shift.find('bears').plusOneCounters]).toEqual([1, 3])

      const gold: any = familyTable(cards)
      gold.put(1, 'Hardened Scales', 'scales'); gold.put(1, 'Goldberry, River-Daughter', 'gold').plusOneCounters = 2; gold.put(1, 'Grizzly Bears', 'bears')
      gold.act('gold', { targetCardId: 'bears', index: 1 }, ['gold\0+1/+1', 'gold\0+1/+1'])
      expect([gold.find('gold').plusOneCounters ?? 0, gold.find('bears').plusOneCounters]).toEqual([0, 3])

      const bog: any = familyTable(cards)
      bog.put(1, 'Hardened Scales', 'scales'); bog.put(1, 'Grizzly Bears', 'recv')
      for (const id of ['d1', 'd2']) bog.put(1, 'Hill Giant', id).plusOneCounters = 1
      bog.run('Slippery Bogbonder', {}, {}, ['recv', 'd1\0+1/+1', 'd2\0+1/+1'])
      expect([bog.find('d1').plusOneCounters ?? 0, bog.find('d2').plusOneCounters ?? 0, bog.find('recv').plusOneCounters]).toEqual([0, 0, 3])
    })
    it('3 the order of two replacements of the placement is asked, and a counter that can\'t be put isn\'t removed (122.5)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hardened Scales', 'scales'); game.put(1, 'Doubling Season', 'season')
      game.put(1, 'Hill Giant', 'giant').plusOneCounters = 2; game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Bioshift', { targetGroups: [{ cardId: 'giant' }, { cardId: 'bears' }] }, { hybridManaPayments: ['blue'] }).ok).toBe(true)
      game.resolve()
      for (const value of ['giant\0+1/+1', 'giant\0+1/+1']) game.answer(1, { value })
      expect(game.choice().decision.type).toBe('orderObjects')
      const order = game.offered()
      game.answer(1, { values: order, cardIds: order })
      expect(game.choice()).toBeFalsy()
      expect([5, 6]).toContain(game.find('bears').plusOneCounters)
      expect(game.find('giant').plusOneCounters ?? 0).toBe(0)

      const none: any = familyTable(cards)
      none.put(1, 'Solemnity', 'solemnity'); none.put(1, 'Hill Giant', 'giant').plusOneCounters = 2; none.put(1, 'Grizzly Bears', 'bears')
      expect(none.cast('Bioshift', { targetGroups: [{ cardId: 'giant' }, { cardId: 'bears' }] }, { hybridManaPayments: ['blue'] }).ok).toBe(true)
      none.drain()
      expect([none.find('giant').plusOneCounters, none.find('bears').plusOneCounters ?? 0]).toEqual([2, 0])
    })
    it('3 Forgotten Ancient: each creature gets its counters in one placement, so it is offered once', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Forgotten Ancient', 'ancient').plusOneCounters = 3
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.step('untap', 1)
      game.resolve()
      game.answer(1, { values: ['bears'], cardIds: ['bears'] })
      game.answer(1, { value: 'ancient\0+1/+1' }); game.answer(1, { value: 'done' })
      expect(game.offered()).toContain('giant')
      expect(game.offered()).not.toContain('bears')
    })
    const tutor = (name: string, library: [string, string][], targets = {}) => {
      const game: any = familyTable(cards)
      game.put(2, "Cosi's Trickster", 'trick'); game.put(2, 'Psychogenic Probe', 'probe')
      for (const [card, id] of library) game.put(1, card, id, 'mainDeck')
      const cast = game.cast(name, targets)
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      return game
    }
    // Search choices (a card, null: fail to find, or 'decline'), then the rest; what one shuffle does: a counter and 2 damage.
    const finish = (game: any, picks: (string | null)[], answers: any[] = []) => {
      for (const pick of picks) {
        const found: any = resolveLandcycling(game.seats[0], pick === 'decline' ? null : pick, Math.random, pick === 'decline', game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
      }
      if (answers.length > 0) {
        game.resolve()
        const [cardIds] = answers
        const done: any = game.answer(game.choice().chooserSeatId, { values: cardIds, cardIds })
        game.trigger(done.events ?? [])
      }
      game.drain()
      return [game.find('trick').plusOneCounters ?? 0, 20 - game.seats[0].lifeTotal]
    }
    it('5 a search is one shuffle: found, failed to find, or a further card declined', () => {
      const lands: [string, string][] = [['Forest', 'f1'], ['Island', 'i1'], ['Plains', 'p1']]
      expect(finish(tutor('Enlightened Tutor', [['Sol Ring', 'ring'], ['Forest', 'f1']]), ['ring'])).toEqual([1, 2])
      expect(finish(tutor('Enlightened Tutor', [['Sol Ring', 'ring'], ['Forest', 'f1']]), [null])).toEqual([1, 2])
      const one = tutor('Realms Uncharted', lands)
      expect(finish(one, ['f1', 'decline'], [['f1']])).toEqual([1, 2])
      expect(one.zone(1, 'mainDeck')).not.toContain('f1') // the card found is still one of the cards found
    })
    it('5 a search with a shuffle step of its own (cards put on top until then), or more searches before "then shuffle", counts once', () => {
      const lands: [string, string][] = [['Forest', 'f1'], ['Island', 'i1'], ['Plains', 'p1'], ['Swamp', 's1'], ['Mountain', 'm1']]
      expect(finish(tutor('Realms Uncharted', lands), ['f1', 'i1', 'p1', 's1'], [['f1', 'i1']])).toEqual([1, 2])
      expect(finish(tutor("Firemind's Foresight", [['Lightning Bolt', 'bolt'], ['Forest', 'f1']]), [])).toEqual([1, 2])
    })
    const PILES: [string, number, number][] = [["Fortune's Favor", 4, 1], ["Sauron's Ransom", 4, 1], ['Atris, Oracle of Half-Truths', 3, 1], ['Curator of Destinies', 5, 2], ['Riddles in the Dark', 4, 2]]
    for (const [name, size, picker] of PILES) it(`6 ${name}: the face-down pile shows only its number of cards, and no hidden card reaches the public state`, () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck.push(...['Sol Ring', 'Shock', 'Cultivate', 'Swamp', 'Plains'].slice(0, size).map((card) => ({ ...cards.get(card), id: `top-${card}` })))
      expect(game.cast(name, ["Fortune's Favor"].includes(name) ? { targetSeatId: 2 } : {}).ok).toBe(true)
      for (let guard = 0; guard < 9 && !game.offered().includes('face-up'); guard += 1) {
        if (!game.choice()) { game.resolve(); continue }
        const all = game.offered(); const looked = game.choice().decision.options.every((option: any) => String(option.id ?? option.cardId ?? option.value).startsWith('top-'))
        const pick = looked && /face-up pile/.test(game.choice().decision.prompt ?? '') ? [all.find((id: string) => id === 'top-Sol Ring')] : looked ? all : [all[0]]
        game.answer(game.choice().chooserSeatId, { value: pick[0], cardIds: pick, values: pick })
      }
      expect(game.choice().chooserSeatId).toBe(picker)
      expect(game.choice().decision.options.map((option: any) => option.label)).toEqual(['The face-up pile: Sol Ring', `The face-down pile: ${size - 1} cards`])
      const visible = JSON.stringify([getPublicTurnState(game.state), game.state.stack.map(getPublicStackObject)].map((part: any) => ({ ...part, stack: undefined })))
      expect(visible).not.toMatch(/Shock|Cultivate|top-Swamp/)
      expect(JSON.stringify(game.choice())).not.toMatch(/Shock|Cultivate|top-Swamp/)
    })
  })
})

describe("rv47-p1-review", () => {
  // Round 47, review packet 1: confirmed defects, one test each, and cards that shared their cause.

  const INVASION = 'Invasion of Zendikar // Awakened Skyclave'
  const OJER = 'Ojer Kaslem, Deepest Growth // Temple of Cultivation'
  const NAMES = ['Debt of Loyalty', 'Matopi Golem', 'Archon of Coronation', 'War Tax', 'Traveling Chocobo', 'Valley Questcaller', 'Popular Entertainer', 'Progenitor Mimic', 'Emperor of Bones',
    INVASION, 'Lightning Bolt', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Forest', 'Cloudshift', 'Doom Blade', 'Rabbit Battery', 'Storm Crow', 'Colossal Dreadmaw',
    'Worship', 'Panharmonicon', 'Soul Warden', 'Curiosity', 'Sword of Fire and Ice', 'Buster Sword', 'Spiteful Shadows', 'Gruff Triplets', 'Life of the Party', 'The Notary Hobbits',
    OJER, 'Ceremonial Knife', "Banshee's Blade", 'Holy Avenger', 'Lost Jitte', "Umezawa's Jitte", 'Quintessential Katana', 'Sword of Hours', 'Arm-Mounted Anchor', 'The Aetherspark',
    'Quilled Greatwurm', 'Five-Alarm Fire', 'Justice', 'Jocasta, Automaton Avenger']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const applyTurn = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) {
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, result.turnState)
    }
  }

  describe('RV47 packet 1', () => {
    it('Debt of Loyalty: lethal damage, regenerated: the creature changes sides once and nothing else leaves the battlefield', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Forest', 'forest')
      game.run('Debt of Loyalty', { targetCardId: 'giant' })
      game.run('Lightning Bolt', { targetCardId: 'giant' })
      expect(game.zone(1, 'battlefieldCards')).toEqual(['giant'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(['bears', 'forest'])
    })

    it('Matopi Golem: a regeneration shield does not follow the permanent through a flicker (400.7)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Matopi Golem', 'golem')
      game.act('golem')
      game.run('Cloudshift', { targetCardId: 'golem' })
      game.run('Doom Blade', { targetCardId: 'golem' })
      expect(game.find('golem')).toBeFalsy()
      expect(game.zone(1, 'graveyardCards')).toContain('golem')
    })

    it('Archon of Coronation: combat damage that causes no life loss is not "lost life this turn" (119.3, 120.3a)', () => {
      const game = familyTable(cards) as any
      game.enter('Archon of Coronation', 'archon')
      game.drain()
      game.put(2, 'Hill Giant', 'giant')
      game.attackAs(2, 'giant')
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.state.lifeLostSeatIdsThisTurn ?? []).toEqual([])
      expect(game.state.lifeLostBySeatThisTurn?.[1] ?? 0).toBe(0)
    })

    it('War Tax: attacking a battle is taxed too ("creatures can\'t attack unless ...", 508.1d)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'War Tax', 'tax')
      game.put(1, 'Grizzly Bears', 'bears')
      Object.assign(game.put(1, INVASION, 'battle'), { defenseCounters: 3, battleProtectorSeatId: 2 })
      game.state.prioritySeatId = 2
      game.act('tax', { seatId: 2, xValue: 1 })
      advance(game, 'beginningOfCombat', 1)
      Object.assign(game.state, { attackers: [], blockers: [] })
      const pool = (colorless: number) => { game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless } }
      const attackBattle = () => declareAttacker(game.seats, game.state, 1, 'bears', 2, undefined, undefined, 'battle') as any
      pool(0)
      expect(attackBattle().ok).toBe(false)
      pool(1)
      expect(attackBattle().ok).toBe(true)
    })

    it('Traveling Chocobo: "one or more ... enter" triggers an additional time when any of those entering is a Bird, in any order (603.2d)', () => {
      const triggers = (names: string[]) => {
        const game = familyTable(cards) as any
        game.put(1, 'Traveling Chocobo', 'chocobo')
        game.put(1, 'Valley Questcaller', 'questcaller')
        game.trigger(names.map((name, index) => ({ type: 'permanent-entered', cardId: `new-${index}`, seatId: 1, ownerSeatId: 1, cardName: name, name,
          typeLine: game.put(1, name, `new-${index}`).type_line, sourceZone: 'hand' })))
        return game.stacked('questcaller')
      }
      expect(triggers(['Storm Crow', 'Rabbit Battery'])).toBe(2)
      expect(triggers(['Rabbit Battery', 'Storm Crow'])).toBe(2)
    })

    it('Popular Entertainer: the commander that deals trample damage and dies at the same time still triggers (603.2, 603.10)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Popular Entertainer', 'entertainer')
      game.put(1, 'Colossal Dreadmaw', 'commander').damageMarked = 4
      game.seats[0].commanderCard = { id: 'commander' }
      game.put(2, 'Grizzly Bears', 'blocker')
      game.put(2, 'Hill Giant', 'giant')
      advance(game, 'beginningOfCombat', 1)
      Object.assign(game.state, { attackers: [], blockers: [] })
      applyTurn(game, declareAttacker(game.seats, game.state, 1, 'commander', 2))
      for (const seatId of [1, 2]) applyTurn(game, passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities))
      game.runTo('declareBlockers')
      block(game, 'blocker', 'commander')
      game.dealCombatDamage()
      expect(game.find('commander')).toBeFalsy()
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.stacked('commander')).toBe(1)
    })

    it('Progenitor Mimic: killed in response to its upkeep trigger, the token copy of it is still created (608.2h)', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      expect(game.castRaw(1, 'Progenitor Mimic', 'mimic').ok).toBe(true)
      game.resolve()
      game.drain(['giant'])
      game.step('untap')
      expect(game.stacked('mimic')).toBe(1)
      game.run('Doom Blade', { targetCardId: 'mimic' })
      expect(game.find('mimic')).toBeFalsy()
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(1)
    })

    it('Emperor of Bones: the returned creature, flickered before the end step, is another object and is not sacrificed (400.7)', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Emperor of Bones', 'emperor')
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      advance(game, 'precombatMain', 1)
      game.drain()
      game.act('emperor')
      game.drain()
      expect(game.seatOf('angel')).toBe(1)
      game.run('Cloudshift', { targetCardId: 'angel' })
      game.step('postcombatMain')
      game.drain()
      expect(game.seatOf('angel')).toBe(1)
    })

    it('Debt of Loyalty: through "destroy" as well the creature regenerates, then changes sides', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Debt of Loyalty', { targetCardId: 'giant' })
      game.run('Doom Blade', { targetCardId: 'giant' })
      expect(game.zone(1, 'battlefieldCards')).toEqual(['giant'])
      expect(game.zone(2, 'battlefieldCards')).toEqual(['bears'])
    })

    it('Worship: the life lost this turn is the life really lost, not the damage', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Worship', 'worship')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.seats[0].lifeTotal = 2
      game.attackAs(2, 'giant')
      game.dealCombatDamage()
      expect(game.seats[0].lifeTotal).toBe(1)
      expect(game.state.lifeLostBySeatThisTurn?.[1]).toBe(1)
    })

    it('Panharmonicon: an opponent\'s creature entering causes the trigger an additional time too', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Panharmonicon', 'pan')
      game.put(1, 'Soul Warden', 'warden')
      const bears = game.put(2, 'Grizzly Bears', 'bears')
      game.trigger([{ type: 'permanent-entered', cardId: 'bears', seatId: 2, ownerSeatId: 2, cardName: bears.name, name: bears.name, typeLine: bears.type_line, sourceZone: 'hand' }])
      expect(game.stacked('warden')).toBe(2)
    })

    // The Dreadmaw (6/6 trample) attacks with `attachments` on it, and is blocked by Grizzly Bears; it dies if it was damaged before.
    const dreadmawAttack = (damageMarked: number, attachments: string[], attacker = 'Colossal Dreadmaw', changes: object = {}, step?: string) => {
      const game = familyTable(cards) as any
      Object.assign(game.put(1, attacker, 'dreadmaw'), { damageMarked, ...changes })
      for (const name of attachments) {
        const put = game.put(1, name, name)
        if (/Aura|Equipment/.test(put.type_line)) put.attachedToCardId = 'dreadmaw'
      }
      game.put(2, 'Grizzly Bears', 'blocker')
      advance(game, 'beginningOfCombat', 1)
      Object.assign(game.state, { attackers: [], blockers: [] })
      applyTurn(game, declareAttacker(game.seats, game.state, 1, 'dreadmaw', 2))
      for (const seatId of [1, 2]) applyTurn(game, passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities))
      game.drain()
      game.runTo('declareBlockers')
      block(game, 'blocker', 'dreadmaw')
      game.dealCombatDamage(...(step ? [step] : []))
      return game
    }
    for (const [fate, damageMarked] of [['dies of the same damage', 4], ['survives', 0]] as const) {
      it(`what is attached to a creature that deals damage and ${fate} triggers once (Aura, Equipment, granted ability)`, () => {
        for (const name of ['Curiosity', 'Sword of Fire and Ice', 'Buster Sword', 'Spiteful Shadows']) {
          const game = dreadmawAttack(damageMarked, [name])
          expect(Boolean(game.find('dreadmaw')), name).toBe(damageMarked === 0)
          expect(game.stacked(name) + game.stacked('dreadmaw') + (game.state.pendingKeywordChoice?.sourceCardId === name && game.stacked(name) === 0 ? 1 : 0), name).toBe(1)
        }
      })
    }

    // RV47 (603.2c): "whenever ... deals combat damage" names no recipient: one trigger for the damage to the blocker and to the player.
    for (const name of ['Ceremonial Knife', "Banshee's Blade", 'Lost Jitte', "Umezawa's Jitte", 'Quintessential Katana', 'Sword of Hours', 'The Aetherspark']) {
      it(`${name}: damage to a blocker and a player at the same time is one trigger`, () => {
        const game = dreadmawAttack(0, [name])
        expect(game.seats[1].lifeTotal).toBeLessThan(20)
        expect(game.stacked(name) + game.stacked('dreadmaw')).toBe(1)
      })
    }

    it('Holy Avenger (double strike): one trigger for the first-strike damage and one for the regular damage', () => {
      const game = dreadmawAttack(0, ['Holy Avenger'], 'Colossal Dreadmaw', { keywords: ['Trample', 'Double strike'] }, 'firstStrikeDamage')
      expect(game.state.step).toBe('firstStrikeDamage')
      expect(game.stacked('Holy Avenger')).toBe(1)
      game.drain()
      expect(game.stacked('Holy Avenger')).toBe(0)
      game.dealCombatDamage()
      expect(game.state.step).toBe('combatDamage')
      expect(game.stacked('Holy Avenger')).toBe(1)
    })

    it('"that many" is all the damage dealt at that time (The Aetherspark, Quilled Greatwurm, Justice)', () => {
      const spark = dreadmawAttack(0, ['The Aetherspark'])
      spark.find('The Aetherspark').numberCounter = 4
      spark.drain()
      expect(spark.find('The Aetherspark').numberCounter).toBe(10)

      const wurm = dreadmawAttack(0, ['Quilled Greatwurm'])
      expect(wurm.stacked('Quilled Greatwurm')).toBe(1)
      wurm.drain()
      expect(wurm.find('dreadmaw').plusOneCounters).toBe(6)

      const justice = dreadmawAttack(0, ['Justice', 'Five-Alarm Fire'], 'Colossal Dreadmaw', { colors: ['R'] })
      expect(justice.stacked('Justice')).toBe(1)
      expect(justice.stacked('Five-Alarm Fire')).toBe(1)
      justice.drain()
      expect(justice.seats[0].lifeTotal).toBe(14)
    })

    it('Arm-Mounted Anchor: only combat damage to a player', () => {
      const combatDamageTo = (recipient: object) => {
        const game = familyTable(cards) as any
        game.put(1, 'Colossal Dreadmaw', 'dreadmaw')
        game.put(1, 'Arm-Mounted Anchor', 'anchor').attachedToCardId = 'dreadmaw'
        game.put(2, 'Grizzly Bears', 'bears')
        game.trigger([{ type: 'damage-dealt', sourceCardId: 'dreadmaw', sourceControllerSeatId: 1, amount: 2, combatDamage: true, ...recipient }])
        return game.stacked('anchor')
      }
      expect(combatDamageTo({ targetCardId: 'bears', seatId: 2 })).toBe(0)
      expect(combatDamageTo({ targetSeatId: 2, seatId: 2 })).toBe(1)
    })

    it('Jocasta: only your commander\'s combat damage to a player puts a counter on her', () => {
      const counters = (commander: boolean) => {
        const game = familyTable(cards) as any
        game.put(1, 'Jocasta, Automaton Avenger', 'jocasta')
        const giant = game.put(1, 'Hill Giant', 'giant')
        if (commander) { giant.isCommander = true; game.seats[0].commanderCard = giant }
        game.attack('giant')
        game.dealCombatDamage()
        game.drain()
        return game.find('jocasta').plusOneCounters ?? 0
      }
      expect(counters(false)).toBe(0)
      expect(counters(true)).toBe(1)
    })

    it('a creature with a dies trigger as well: its own damage trigger and the dies trigger both happen', () => {
      const game = dreadmawAttack(4, [], OJER)
      expect(game.find('dreadmaw')).toBeFalsy()
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.stacked('dreadmaw')).toBe(2)
    })

    for (const [name, tokens] of [['Gruff Triplets', 2], ['Life of the Party', 1], ['The Notary Hobbits', 2]] as const) {
      it(`${name}: killed in response to its enter trigger, the copies are still created (608.2h)`, () => {
        const game = familyTable(cards) as any
        expect(game.castRaw(1, name, 'original').ok).toBe(true)
        game.resolve()
        expect(game.stacked('original')).toBe(1)
        game.run('Doom Blade', { targetCardId: 'original' })
        game.drain()
        expect(game.find('original')).toBeFalsy()
        expect(game.tokens(name === 'Life of the Party' ? 2 : 1, name)).toHaveLength(tokens)
      })
    }
  })
})

describe("rv47-p2-review", () => {
  // RV47, packet 2: first review of round 47 (Into the Pit, Rampaging War Mammoth, Endless Ranks of HYDRA, Fork).
  const NAMES = ['Into the Pit', 'Future Sight', 'Mystic Forge', "Bolas's Citadel", 'Grizzly Bears', 'Ornithopter', 'Island', 'Rampaging War Mammoth',
    'Endless Ranks of HYDRA', 'Ajani Goldmane', 'Raised by Giants', "Smuggler's Copter", 'Peregrin Took', 'Fork', 'Conspiracy Unraveler', 'Hill Giant', 'Fire // Ice', 'Ghostfire Slice', 'Paladin en-Vec',
    'Falco Spara, Pactweaver', 'Maestros Ascendancy', 'Kotis, Sibsig Champion', 'Festival of Embers', 'Noctis, Prince of Lucis', 'Assemble the Players',
    "Yawgmoth's Agenda", 'Karador, Ghost Chieftain', 'Lightning Bolt', 'Shark Typhoon', 'Webstrike Elite', "Valor's Flagship", "Vault 11: Voter's Dilemma",
    'Wear // Tear', 'Smoky Lounge // Misty Salon', 'Bonecrusher Giant // Stomp', 'Valakut Awakening // Valakut Stoneforge']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function clientCast(g: any, cardId: string, sourceZone = 'hand', extra: any = {}) {
    const payload = { cardId, ...extra, askTargetGroups: true }
    g.state.prioritySeatId = 1
    const card = findCastCard(g.seats, g.state, g.seats[0], sourceZone, cardId)
    return castSpell(g.seats, g.state, 1, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone } as any) as any
  }
  const castHalf = (g: any, cardId: string, splitFaceIndex: number, targets: any) => {
    const card = g.seats[0].handCards.find((item: any) => item.id === cardId)
    g.state.prioritySeatId = 1
    return castSpell(g.seats, g.state, 1, cardId, (getCardSpellDefinition as any)(card, splitFaceIndex), targets, getBattlefieldTriggeredAbilities,
      { splitFaceIndex, sourceZone: 'hand' } as any) as any
  }
  const ZONES = ['battlefieldCards', 'handCards', 'graveyardCards', 'exileCards', 'mainDeck']
  const at = (g: any, id: string) => g.seats.flatMap((seat: any) => ZONES.flatMap((zone) => seat[zone] ?? [])).find((card: any) => card.id === id)
  const zoneOf = (g: any, id: string) => ZONES.find((zone) => g.seats.some((seat: any) => (seat[zone] ?? []).some((card: any) => card.id === id)))
  const libraryTop = (g: any, name: string) => { g.seats[0].mainDeck = []; return g.put(1, name, 'top', 'mainDeck') }
  // Fork the top spell, keep the copy's target and resolve the copy only.
  const forkAndResolveCopy = (g: any) => {
    const forked = clientCast(g, 'fork', 'hand', { stackObjectId: g.state.stack.at(-1).id })
    expect(forked.ok, forked.error).toBe(true)
    g.resolve()
    const copied = () => g.state.stack.some((item: any) => item.spellCopy)
    expect(copied()).toBe(true)
    for (let guard = 0; guard < 10 && copied(); guard += 1) {
      if (g.choice()) g.answer(1, { value: g.offered().includes('keep') ? 'keep' : g.offered()[0] }); else g.resolve()
    }
    expect(copied()).toBe(false)
  }

  describe('RV47 packet 2', () => {
    it('1. Into the Pit: the cast dialog is told that a nonland permanent is sacrificed (601.2b)', () => {
      const g: any = familyTable(cards)
      g.put(1, 'Into the Pit', 'pit')
      const summary: any = getZoneSpellSummary(libraryTop(g, 'Grizzly Bears'), g.seats, g.state, g.seats[0], 'libraryTop')
      expect(permissionCastCosts({ rulesSpell: summary }, 'libraryTop')).toHaveLength(1)
      expect(permissionCastCosts({ rulesSpell: summary }, 'hand')).toHaveLength(0)
      const unpaid = clientCast(g, 'top', 'libraryTop')
      expect(unpaid.ok).toBe(false)
      const cast = clientCast(g, 'top', 'libraryTop', { costs: { payments: [{ cardIds: ['pit'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(zoneOf(g, 'pit')).toBe('graveyardCards')
    })
    it('1b. Falco Spara, Maestros Ascendancy, Kotis, Festival of Embers, Noctis: the dialog offers the cost and the cast pays it', () => {
      const cases: any[] = [
        ['Falco Spara, Pactweaver', 'Grizzly Bears', 'mainDeck', 'libraryTop', ['bear'], (g: any) => { at(g, 'bear').counters = { '+1/+1': 1 } },
          (g: any) => expect(at(g, 'bear').counters?.['+1/+1'] ?? 0).toBe(0)],
        ['Maestros Ascendancy', 'Lightning Bolt', 'graveyardCards', 'graveyardPermission', ['bear'], undefined,
          (g: any) => expect(zoneOf(g, 'bear')).toBe('graveyardCards')],
        ['Kotis, Sibsig Champion', 'Grizzly Bears', 'graveyardCards', 'graveyardPermission', ['a', 'b', 'c'], undefined,
          (g: any) => expect(['a', 'b', 'c'].map((id) => zoneOf(g, id))).toEqual(['exileCards', 'exileCards', 'exileCards'])],
        ['Festival of Embers', 'Lightning Bolt', 'graveyardCards', 'graveyardPermission', [], undefined, (g: any, life: number) => expect(g.seats[0].lifeTotal).toBe(life - 1)],
        ['Noctis, Prince of Lucis', 'Ornithopter', 'graveyardCards', 'graveyardPermission', [], undefined, (g: any, life: number) => expect(g.seats[0].lifeTotal).toBe(life - 3)],
      ]
      for (const [source, spell, zone, sourceZone, cardIds, prepare, check] of cases) {
        const g: any = familyTable(cards)
        g.seats[0].mainDeck = []
        g.put(1, source, 'source')
        g.put(1, 'Grizzly Bears', 'bear')
        for (const id of ['a', 'b', 'c']) g.put(1, 'Island', id, 'graveyardCards')
        prepare?.(g)
        const card = g.put(1, spell, 'cast', zone)
        const life = g.seats[0].lifeTotal
        const summary: any = getZoneSpellSummary(card, g.seats, g.state, g.seats[0], zone === 'mainDeck' ? 'libraryTop' : 'graveyard')
        expect.soft(permissionCastCosts({ rulesSpell: summary }, sourceZone), source).toHaveLength(1)
        const cast = clientCast(g, 'cast', sourceZone, { costs: { payments: [{ cardIds }] }, ...(spell === 'Lightning Bolt' ? { targetSeatId: 2 } : {}) })
        expect.soft(cast.ok, `${source}: ${cast.error}`).toBe(true)
        check(g, life)
        if (cardIds.length > 0) continue
        // Life needs no choice: a cast that sends no payment isn't refused and pays it too.
        g.state.stack = []
        g.put(1, spell, 'again', zone)
        expect.soft(clientCast(g, 'again', sourceZone, spell === 'Lightning Bolt' ? { targetSeatId: 2 } : {}).ok, source).toBe(true)
        expect.soft(g.seats[0].lifeTotal, source).toBe(life - (source === 'Festival of Embers' ? 2 : 6))
      }
    })
    it('1c. a permission without an additional cost: nothing is offered, and the spell of the other is cast without it', () => {
      const g: any = familyTable(cards)
      g.put(1, 'Kotis, Sibsig Champion', 'kotis')
      g.put(1, "Yawgmoth's Agenda", 'agenda')
      const card = g.put(1, 'Grizzly Bears', 'cast', 'graveyardCards')
      const summary: any = getZoneSpellSummary(card, g.seats, g.state, g.seats[0], 'graveyard')
      expect(permissionCastCosts({ rulesSpell: summary }, 'graveyardPermission')).toHaveLength(0)
      expect(clientCast(g, 'cast', 'graveyardPermission').ok).toBe(true)
      // Kotis's once-per-turn permission is still there.
      g.put(1, 'Grizzly Bears', 'second', 'graveyardCards')
      g.seats[0].battlefieldCards = g.seats[0].battlefieldCards.filter((item: any) => item.id !== 'agenda')
      expect((graveyardCastStatic as any)(g.seats, g.state, at(g, 'second'), 1)?.sourceCardId).toBe('kotis')
    })
    it('2. Into the Pit: a spell castable from the library top by another permission needs no sacrifice (601.3, 118.8)', () => {
      for (const other of ['Future Sight', 'Mystic Forge', "Bolas's Citadel"]) {
        const g: any = familyTable(cards)
        g.put(1, 'Into the Pit', 'pit')
        g.put(1, other, 'other')
        libraryTop(g, 'Ornithopter')
        const cast = clientCast(g, 'top', 'libraryTop')
        expect.soft(cast.ok, `${other}: ${cast.error}`).toBe(true)
        expect.soft(zoneOf(g, 'pit'), other).toBe('battlefieldCards')
        expect.soft(getZoneSpellSummary(cards.get('Ornithopter'), g.seats, g.state, g.seats[0], 'libraryTop')?.permissionCosts, other).toBeUndefined()
      }
    })
    it('2b. a payment chooses the permission with the cost: the spell then isn\'t cast with Bolas\'s Citadel (it costs its mana, no life)', () => {
      const g: any = familyTable(cards)
      g.put(1, 'Into the Pit', 'pit')
      g.put(1, "Bolas's Citadel", 'other')
      libraryTop(g, 'Grizzly Bears')
      const life = g.seats[0].lifeTotal
      const cast = clientCast(g, 'top', 'libraryTop', { costs: { payments: [{ cardIds: ['pit'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(zoneOf(g, 'pit')).toBe('graveyardCards')
      expect(g.seats[0].lifeTotal).toBe(life)
    })
    it('2c. a once-per-turn permission isn\'t used up beside an unlimited one (library top, graveyard)', () => {
      for (const other of ['Future Sight', "Bolas's Citadel"]) {
        const g: any = familyTable(cards)
        g.put(1, 'Assemble the Players', 'assemble')
        g.put(1, other, 'other')
        libraryTop(g, 'Grizzly Bears')
        expect.soft(clientCast(g, 'top', 'libraryTop').ok, other).toBe(true)
        expect.soft(g.state.topOfLibraryPlayUses ?? [], other).toEqual([])
      }
      const alone: any = familyTable(cards)
      alone.put(1, 'Assemble the Players', 'assemble')
      libraryTop(alone, 'Grizzly Bears')
      expect(clientCast(alone, 'top', 'libraryTop').ok).toBe(true)
      expect(alone.state.topOfLibraryPlayUses).toHaveLength(1)
      const g: any = familyTable(cards)
      g.put(1, 'Karador, Ghost Chieftain', 'karador')
      g.put(1, "Yawgmoth's Agenda", 'agenda')
      g.put(1, 'Grizzly Bears', 'cast', 'graveyardCards')
      expect(clientCast(g, 'cast', 'graveyardPermission').ok).toBe(true)
      expect((g.state.graveyardCastPermissionUses ?? []).map((use: any) => use.sourceCardId)).not.toContain('karador')
    })
    it('2e. the payment of an alternative cost another permanent offers isn\'t one for the permission (Conspiracy Unraveler)', () => {
      const g: any = familyTable(cards)
      g.put(1, 'Into the Pit', 'pit')
      g.put(1, 'Future Sight', 'other')
      g.put(1, 'Conspiracy Unraveler', 'unraveler')
      const evidence = ['a', 'b', 'c', 'd', 'e'].map((id) => g.put(1, 'Grizzly Bears', id, 'graveyardCards').id)
      libraryTop(g, 'Hill Giant')
      const cast = clientCast(g, 'top', 'libraryTop', { useFreeCastStatic: 'unraveler', costs: { payments: [{ cardIds: evidence }] } })
      expect(cast.ok, cast.error).toBe(true)
      expect(zoneOf(g, 'pit')).toBe('battlefieldCards')
    })
    it('2d. the order of permissions: flash when needed, then the cost paid or not, then free of mana, then unlimited', () => {
      const cost = { id: 'cost', additionalCostParts: [{ payLife: 1 }] }
      const limited = { id: 'limited', oncePerTurn: true }
      const free = { id: 'free', oncePerTurn: true, free: true }
      const flash = { id: 'flash', oncePerTurn: true, asThoughFlash: true }
      const plain = { id: 'plain' }
      const pick = (grants: any[], options: any = {}) => (preferredPermission as any)(grants, options)?.id
      expect(pick([cost, limited, plain])).toBe('plain')
      expect(pick([cost, limited])).toBe('limited')
      expect(pick([plain, cost], { paid: true })).toBe('cost')
      expect(pick([plain, free])).toBe('free')
      expect(pick([plain, flash])).toBe('plain')
      expect(pick([plain, flash], { needsFlash: true })).toBe('flash')
      expect(pick([])).toBeUndefined()
    })
    it('3. Rampaging War Mammoth: the browser is offered cycling {X}{2}{R} with the catalog\'s card data (702.29a)', () => {
      const g: any = familyTable(cards)
      const mammoth = g.put(1, 'Rampaging War Mammoth', 'mammoth', 'handCards')
      // The cycle menu item is enabled by a stored cost or by the server's offer (table-controller.ts, cycleCardMenuItem).
      const stored = Object.keys(mammoth.keywordCosts?.Cycling ?? {}).length > 0
      expect(stored || Boolean((getCyclingOffer as any)(g.seats, g.state, g.seats[0], mammoth))).toBe(true)
    })
    it('3b. the four cards with cycling {X}: the offer names the cost and asks for X, and the cycling takes it', () => {
      const labels: any = { 'Rampaging War Mammoth': 'Cycle ({X}{2}{R})', 'Shark Typhoon': 'Cycle ({X}{1}{U})', 'Webstrike Elite': 'Cycle ({X}{G}{G})', "Valor's Flagship": 'Cycle ({X}{2}{W})' }
      for (const [name, label] of Object.entries(labels)) {
        const g: any = familyTable(cards)
        const card = g.put(1, name, 'cycled', 'handCards')
        expect.soft((getCyclingOffer as any)(g.seats, g.state, g.seats[0], card), name).toEqual({ label, ability: 'cycling', x: true })
        g.state.prioritySeatId = 1
        const cycled: any = (cycleCard as any)(g.seats, g.state, 1, 'cycled', getBattlefieldTriggeredAbilities, 'cycling', 2)
        expect.soft(cycled.ok, `${name}: ${cycled.error}`).toBe(true)
        expect.soft(zoneOf(g, 'cycled'), name).toBe('graveyardCards')
      }
    })
    it('4. Endless Ranks of HYDRA: a planeswalker, Background or Vehicle commander entering triggers it too (903.3)', () => {
      for (const commander of ['Ajani Goldmane', 'Raised by Giants', "Smuggler's Copter"]) {
        const g: any = familyTable(cards)
        g.put(1, 'Endless Ranks of HYDRA', 'ranks', 'graveyardCards')
        g.seats[0].commanderCard = { id: 'commander' }
        g.enter(commander, 'commander')
        expect.soft(g.stacked('ranks'), commander).toBe(1)
      }
    })
    it('5. Endless Ranks of HYDRA: the Villains are created together (614.1: Peregrin Took adds one Food)', () => {
      const g: any = familyTable(cards)
      g.seats.push({ ...structuredClone(g.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [], mainDeck: [] })
      g.put(1, 'Peregrin Took', 'took')
      g.run('Endless Ranks of HYDRA')
      expect(g.tokens(1, 'Villain')).toHaveLength(2)
      expect(g.tokens(1, 'Food')).toHaveLength(1)
    })
    it('5b. Vault 11: Voter\'s Dilemma: the Human Soldiers are created together too', () => {
      const g: any = familyTable(cards)
      g.seats.push({ ...structuredClone(g.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [], mainDeck: [] })
      g.put(1, 'Peregrin Took', 'took')
      g.put(1, "Vault 11: Voter's Dilemma", 'vault', 'handCards')
      expect(clientCast(g, 'vault').ok).toBe(true)
      g.drain()
      expect(g.tokens(1, 'Human Soldier')).toHaveLength(2)
      expect(g.tokens(1, 'Food')).toHaveLength(1)
    })
    it('6. Fork: the copy of a spell with devoid is red (707.9b): protection from red stops it', () => {
      const g: any = familyTable(cards)
      g.put(2, 'Paladin en-Vec', 'paladin')
      g.put(1, 'Ghostfire Slice', 'slice', 'handCards')
      g.put(1, 'Fork', 'fork', 'handCards')
      expect(clientCast(g, 'slice', 'hand', { targetCardId: 'paladin' }).ok).toBe(true)
      forkAndResolveCopy(g)
      expect(g.seatOf('paladin')).toBe(2)
    })
    it('7. Fork: the copy of a split half (Ice) is red: protection from red stops it', () => {
      const g: any = familyTable(cards)
      g.put(2, 'Paladin en-Vec', 'paladin')
      g.put(1, 'Fire // Ice', 'split', 'handCards')
      g.put(1, 'Fork', 'fork', 'handCards')
      expect(castHalf(g, 'split', 1, { targetCardId: 'paladin' }).ok).toBe(true)
      forkAndResolveCopy(g)
      expect(g.find('paladin').rotation).toBe(0)
    })
    it('8. (cause of 7, every split card) Fire is red: it can\'t target a creature with protection from red (709.3b, 702.16b)', () => {
      const g: any = familyTable(cards)
      g.put(2, 'Paladin en-Vec', 'paladin')
      g.put(1, 'Fire // Ice', 'split', 'handCards')
      expect(castHalf(g, 'split', 0, { targetCardIds: ['paladin'], divisions: [2] }).ok).toBe(false)
    })
    it('8b. a half has its own color, a fused spell both, the card both again afterwards; Rooms, Adventures and modal faces (709.3b, 709.4b, 709.5)', () => {
      const g: any = familyTable(cards)
      const colors = (card: any) => [...(deriveCardCharacteristics as any)(card, [], g.seats, g.state).colors].sort().join('')
      const top = () => g.state.stack.at(-1).cardSnapshot
      g.put(2, 'Grizzly Bears', 'bear')
      const split = g.put(1, 'Fire // Ice', 'split', 'handCards')
      expect(colors(split)).toBe('RU')
      expect(castHalf(g, 'split', 1, { targetCardId: 'bear' }).ok).toBe(true)
      expect(colors(top())).toBe('U')
      g.resolve()
      expect(colors(at(g, 'split'))).toBe('RU')
      expect(at(g, 'split').printedCardColors).toBeUndefined()

      const wear = g.put(1, 'Wear // Tear', 'wear', 'handCards')
      g.put(2, 'Ornithopter', 'thopter')
      g.put(2, 'Future Sight', 'sight')
      g.state.prioritySeatId = 1
      const fused: any = castSpell(g.seats, g.state, 1, 'wear', (getCardSpellDefinition as any)(wear, 0), { targetCardId: 'thopter', secondTargetCardId: 'sight' },
        getBattlefieldTriggeredAbilities, { splitFaceIndex: 0, fuse: true, sourceZone: 'hand' } as any)
      expect(fused.ok, fused.error).toBe(true)
      expect(colors(top())).toBe('RW')
      g.resolve()

      const room = g.put(1, 'Smoky Lounge // Misty Salon', 'room', 'handCards')
      expect(colors(room)).toBe('RU')
      g.state.prioritySeatId = 1
      const cast: any = castSpell(g.seats, g.state, 1, 'room', (getCardSpellDefinition as any)(room, 1), {}, getBattlefieldTriggeredAbilities,
        { roomDoorIndex: 1, sourceZone: 'hand' } as any)
      expect(cast.ok, cast.error).toBe(true)
      expect(colors(top())).toBe('U')
      g.resolve()
      expect(zoneOf(g, 'room')).toBe('battlefieldCards')
      expect(colors(at(g, 'room'))).toBe('U')
      at(g, 'room').unlockedRoomDoors = [0, 1]
      expect(colors(at(g, 'room'))).toBe('RU')
      delete at(g, 'room').unlockedRoomDoors
      expect(colors(at(g, 'room'))).toBe('')

      // A spell an effect made another color has that color, also with devoid.
      expect(colors({ ...cards.get('Ghostfire Slice'), colors: ['U'], printedSpellColors: [] })).toBe('U')
      expect(colors(cards.get('Bonecrusher Giant // Stomp'))).toBe('R')
      expect(colors(cards.get('Valakut Awakening // Valakut Stoneforge'))).toBe('R')
      expect(colors({ ...cards.get('Valakut Awakening // Valakut Stoneforge'), isTransformed: true })).toBe('')
    })
    it('8c. Ice is blue, not red: it can target a creature with protection from red and not one with protection from blue', () => {
      const g: any = familyTable(cards)
      g.put(1, 'Fire // Ice', 'split', 'handCards')
      g.put(2, 'Grizzly Bears', 'bear').keywords = ['Protection from blue']
      expect(castHalf(g, 'split', 1, { targetCardId: 'bear' }).ok).toBe(false)
      expect(castHalf(g, 'split', 0, { targetCardIds: ['bear'], divisions: [2] }).ok).toBe(true)
    })
  })
})
