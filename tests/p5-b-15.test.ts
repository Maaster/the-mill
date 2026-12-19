// Consolidated test suite (23 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it, afterEach, vi } from 'vitest'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { clientCastOptions, clientCastTargets, findCastCard } from '../server/rules-casting/client-cast.mjs'
import { castSpell, activateKeywordAbility, activateLandAbility, createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { castSpell as __imp_castSpell_1 } from '../server/rules-casting.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'

describe("b31p-pirated-copy", () => {
  // B31P (round 47): Pirated Copy (B31's `sameNameAsSource` filter).
  const NAMES = ['Pirated Copy', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  describe('B31P Pirated Copy', () => {
    it('{4}{U}: enters as a copy (a Pirate too); it and another creature with its name each draw a card on combat damage; another name does not', () => {
      const game: any = familyTable(cards)
      game.seats[0].mainDeck = []
      for (let index = 0; index < 5; index += 1) game.put(1, 'Island', `lib-${index}`, 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 3 }
      expect(game.castRaw(1, 'Pirated Copy', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 4 }
      const cast: any = game.castRaw(1, 'Pirated Copy', 'copy')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.drain(['bears'])
      const copy = game.find('copy')
      expect(copy.name).toBe('Grizzly Bears')
      expect(String(game.view(copy).typeLine ?? copy.type_line)).toMatch(/Pirate/)
      copy.enteredTurnNumber = -1
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.attack('bears', 'copy', 'giant')
      game.runTo('combatDamage')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(13)
      expect(game.zone(1, 'handCards').filter((id: string) => id.startsWith('lib-'))).toHaveLength(2)
    })
    it('declining the copy leaves a 0/0 that dies; no trigger', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      const cast: any = game.cast('Pirated Copy')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.drain([[]] as any)
      expect(game.zone(1, 'graveyardCards')).toContain('Pirated Copy-spell')
    })
  })
})

describe("b31q-knight-of-new-alara", () => {
  // B31Q (round 47): Knight of New Alara (B31's `colorCountOf` subject quantity).
  const NAMES = ['Knight of New Alara', 'Grizzly Bears', 'Kitchen Finks', 'Sprouting Thrinax', 'Bloodbraid Elf']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }

  describe('B31Q Knight of New Alara', () => {
    it('each other multicolored creature you control gets +1/+1 per color (two and three); not itself, a mono creature or an opponent\'s', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none, green: 1, white: 1, colorless: 2 }
      const cast: any = game.castRaw(1, 'Knight of New Alara', 'knight')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.white + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      game.put(1, 'Kitchen Finks', 'finks')
      game.put(1, 'Sprouting Thrinax', 'thrinax')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Bloodbraid Elf', 'their-elf')
      expect(pt(game, 'finks')).toEqual([5, 4])
      expect(pt(game, 'thrinax')).toEqual([6, 6])
      expect(pt(game, 'bears')).toEqual([2, 2])
      expect(pt(game, 'knight')).toEqual([2, 2])
      expect(pt(game, 'their-elf')).toEqual([3, 2])
    })
  })
})

describe("b31r-psychic-rebuttal", () => {
  // B31R (round 47): Psychic Rebuttal.
  const NAMES = ['Psychic Rebuttal', 'Lightning Bolt', 'Divination', 'Shock', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  function clientCast(g: any, seatId: number, cardId: string, extra: any = {}) {
    const payload = { cardId, ...extra, askTargetGroups: true }
    g.state.prioritySeatId = seatId
    const card = findCastCard(g.seats, g.state, g.seats[seatId - 1], 'hand', cardId)
    return castSpell(g.seats, g.state, seatId, cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any) as any
  }
  const opponentBolt = (game: any, targets: any) => {
    game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
    game.state.activeSeatId = 2
    const cast = clientCast(game, 2, 'bolt', targets)
    expect(cast.ok, cast.error).toBe(true)
    return game.state.stack.at(-1)
  }

  describe('B31R Psychic Rebuttal', () => {
    it('{1}{U}: counters an instant that targets you; with spell mastery you may copy it (yours, new target: the opponent)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Divination', 'g1', 'graveyardCards')
      game.put(1, 'Shock', 'g2', 'graveyardCards')
      const bolt = opponentBolt(game, { targetSeatId: 1 })
      game.put(1, 'Psychic Rebuttal', 'rebuttal', 'handCards')
      game.seats[0].manaCounters = { ...none, blue: 1 }
      expect(clientCast(game, 1, 'rebuttal', { stackObjectId: bolt.id }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, blue: 1, colorless: 1 }
      const cast = clientCast(game, 1, 'rebuttal', { stackObjectId: bolt.id })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.blue + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      game.answer(1, { value: 'yes' })
      const copy = game.state.stack.find((item: any) => item.spellCopy === true)
      expect(copy?.controllerSeatId).toBe(1)
      for (let guard = 0; guard < 10 && (game.state.stack.length || game.choice()); guard += 1) {
        const choice = game.choice()
        if (!choice) { game.resolve(); continue }
        const options = game.offered()
        game.answer(choice.chooserSeatId, { value: options.find((value: any) => String(value) === '2') ?? options.find((value: any) => String(value).includes('2')) ?? options[0], seatId: 2, targetSeatId: 2 })
      }
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(2, 'graveyardCards')).toContain('bolt')
    })
    it('without spell mastery: countered, no copy; a spell that does not target you can\'t be targeted', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      const atBears = opponentBolt(game, { targetCardId: 'bears' })
      game.put(1, 'Psychic Rebuttal', 'rebuttal', 'handCards')
      expect(clientCast(game, 1, 'rebuttal', { stackObjectId: atBears.id }).ok).toBe(false)
      const other: any = familyTable(cards)
      other.put(1, 'Divination', 'g1', 'graveyardCards')
      const bolt = opponentBolt(other, { targetSeatId: 1 })
      other.put(1, 'Psychic Rebuttal', 'rebuttal', 'handCards')
      expect(clientCast(other, 1, 'rebuttal', { stackObjectId: bolt.id }).ok).toBe(true)
      other.drain()
      expect(other.seats[0].lifeTotal).toBe(20)
      expect(other.seats[1].lifeTotal).toBe(20)
      expect(other.state.stack).toHaveLength(0)
    })
  })
})

describe("b31s-granted-statics", () => {
  // B31S (round 47): Arterial Alchemy, Sedge Sliver (granted statics written as Dan Lewis's).
  const NAMES = ['Arterial Alchemy', 'Sedge Sliver', 'Grizzly Bears', 'Swamp', 'Forest', 'Lightning Bolt', 'Muscle Sliver', 'Sliver Hive']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const addSeat3 = (game: any) => {
    game.seats.push({ id: 3, resumeToken: 'seat-3', lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [],
      exileCards: [], mainDeck: [], manaCounters: { ...none }, commanderDamage: {} })
  }
  const pt = (game: any, id: string) => { refreshBattlefieldRuleEffects(game.seats, game.state); const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }

  describe('B31S Arterial Alchemy', () => {
    it('{2}{R}: a Blood token for each opponent (two); Blood tokens are Equipment with equip {2} and +2/+0', () => {
      const game: any = familyTable(cards)
      addSeat3(game)
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 1 }
      expect(game.castRaw(1, 'Arterial Alchemy', 'short').ok).toBe(false)
      game.seats[0].manaCounters = { ...none, red: 1, colorless: 2 }
      const cast: any = game.castRaw(1, 'Arterial Alchemy', 'alchemy')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const blood = game.tokens(1, 'Blood')
      expect(blood).toHaveLength(2)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(String(game.view(blood[0]).typeLine ?? blood[0].type_line)).toMatch(/Equipment/)
      game.seats[0].manaCounters = { ...none, colorless: 1 }
      expect((activateKeywordAbility(game.seats, game.state, 1, blood[0].id, 'equip', 'bears') as any).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, colorless: 2 }
      const equipped: any = activateKeywordAbility(game.seats, game.state, 1, blood[0].id, 'equip', 'bears')
      expect(equipped.ok, equipped.error).toBe(true)
      game.drain()
      expect(pt(game, 'bears')).toEqual([4, 2])
    })
    it('an opponent\'s Blood token is not an Equipment', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Arterial Alchemy', 'alchemy')
      const theirs = game.put(2, 'Grizzly Bears', 'their-blood')
      Object.assign(theirs, { name: 'Blood', type_line: 'Token Artifact — Blood', isToken: true })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(String(game.view(theirs).typeLine ?? theirs.type_line)).not.toMatch(/Equipment/)
    })
  })

  describe('B31S Sedge Sliver', () => {
    it('Sliver creatures get +1/+1 while their controller controls a Swamp; all Slivers have {B}: regenerate', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Sedge Sliver', 'sedge')
      game.put(2, 'Muscle Sliver', 'their-sliver')
      // Muscle Sliver gives every Sliver +1/+1.
      expect(pt(game, 'sedge')).toEqual([3, 3])
      game.put(1, 'Swamp', 'swamp')
      expect(pt(game, 'sedge')).toEqual([4, 4])
      // The opponent's Sliver: its controller has no Swamp.
      expect(pt(game, 'their-sliver')).toEqual([2, 2])
      game.put(2, 'Swamp', 'their-swamp')
      expect(pt(game, 'their-sliver')).toEqual([3, 3])
      // {B}: regenerate, on the opponent's Sliver too.
      game.state.prioritySeatId = 2
      game.seats[1].manaCounters = { ...none, colorless: 1 }
      expect((activateLandAbility as any)(game.seats, game.state, 2, 'their-sliver', 0).ok).toBe(false)
      game.seats[1].manaCounters = { ...none, black: 1 }
      const regen: any = (activateLandAbility as any)(game.seats, game.state, 2, 'their-sliver', 0)
      expect(regen.ok, regen.error).toBe(true)
      expect(game.seats[1].manaCounters.black).toBe(0)
      game.drain()
      game.kill('their-sliver')
      game.drain()
      expect(game.find('their-sliver')).toBeTruthy()
    })
  })
})

describe("b3a-waterbend", () => {
  // B3A: waterbend — activated "Waterbend {N}:" abilities and the shared `waterbend` cost part (spells' additional costs, face abilities).
  const NAMES = ['Water Tribe Rallier', 'Flexible Waterbender', 'North Pole Patrol', 'Watery Grasp', "Aang's Iceberg", 'Benevolent River Spirit',
    'Water Whip', "Waterbender's Restoration", 'Grizzly Bears', 'Hill Giant', 'Ornithopter', 'Island', 'Serra Angel', 'Sol Ring', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const spent = (game: any, seat = 0) => 120 - (Object.values(game.seats[seat].manaCounters) as number[]).reduce((total, value) => total + value, 0)
  const ready = (game: any, name: string, id: string, seatId = 1) => { const card = game.put(seatId, name, id); card.enteredTurnNumber = -3; return card }
  const library = (game: any, seatId: number, names: string[]) => {
    // The first name is the top card (the end of `mainDeck`).
    game.seats[seatId - 1].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: seatId, rotation: 0 })).reverse()
  }

  describe('B3A Water Tribe Rallier', () => {
    it('waterbend {5}: look at the top four, put a creature with power 3 or less into your hand, the rest on the bottom', () => {
      const game = fresh()
      ready(game, 'Water Tribe Rallier', 'rallier'); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Ornithopter', 'thopter')
      library(game, 1, ['Hill Giant', 'Serra Angel', 'Island', 'Grizzly Bears', 'Island'])
      const result = game.activate('rallier', { additionalPermanentCostCardIds: ['b1', 'thopter', 'rallier'] })
      expect(result.ok, result.error).toBe(true)
      // Three helpers (a summoning-sick creature may help: not a {T} cost) pay {3} of the {5}.
      expect(spent(game)).toBe(2)
      expect(game.find('thopter').rotation).toBe(90)
      game.drain([['lib-0']])
      // Hill Giant (power 3) is put into the hand; Serra Angel (power 4) can't be chosen.
      expect(game.zone(1, 'handCards')).toEqual(['lib-0'])
      expect(game.zone(1, 'mainDeck')).toHaveLength(4)
      expect(game.zone(1, 'mainDeck').at(-1)).toBe('lib-4')
    })
    it('a power-4 creature is not offered, and more helpers than {5} are refused', () => {
      const game = fresh()
      ready(game, 'Water Tribe Rallier', 'rallier')
      for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) game.put(1, 'Ornithopter', id)
      expect(game.activate('rallier', { additionalPermanentCostCardIds: ['a', 'b', 'c', 'd', 'e', 'f'] }).ok).toBe(false)
      library(game, 1, ['Serra Angel', 'Island', 'Island', 'Island'])
      const result = game.activate('rallier', {})
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(5)
      game.drain()
      expect(game.zone(1, 'handCards')).toEqual([])
    })
  })

  describe('B3A Flexible Waterbender', () => {
    it('waterbend {3}: base power and toughness 5/2 until end of turn', () => {
      const game = fresh()
      const bender = ready(game, 'Flexible Waterbender', 'bender'); game.put(1, 'Ornithopter', 'thopter')
      expect(game.view(bender).keywords).toContain('Vigilance')
      const result = game.activate('bender', { additionalPermanentCostCardIds: ['thopter'] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(2)
      game.drain()
      expect(game.view(bender).power).toBe(5)
      expect(game.view(bender).toughness).toBe(2)
    })
  })

  describe('B3A North Pole Patrol', () => {
    it('{T}: untap another target permanent you control (not itself)', () => {
      const game = fresh()
      ready(game, 'North Pole Patrol', 'patrol'); const ring = game.put(1, 'Sol Ring', 'ring'); ring.rotation = 90
      expect(game.activate('patrol', { index: 0, targetCardId: 'patrol' }).ok).toBe(false)
      game.act('patrol', { index: 0, targetCardId: 'ring' })
      expect(game.find('ring').rotation).toBe(0)
      expect(game.find('patrol').rotation).toBe(90)
    })
    it('waterbend {3}, {T}: tap target creature an opponent controls; helpers pay {1} each and it can\'t help pay with its own {T}', () => {
      const game = fresh()
      ready(game, 'North Pole Patrol', 'patrol'); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Sol Ring', 'ring'); game.put(2, 'Hill Giant', 'giant')
      expect(game.activate('patrol', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['patrol'] }] }).ok).toBe(false)
      expect(game.activate('patrol', { index: 1, targetCardId: 'b1' }).ok).toBe(false)
      const result = game.activate('patrol', { index: 1, targetCardId: 'giant', costPayments: [{ cardIds: ['b1', 'ring'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(1)
      expect(game.find('b1').rotation).toBe(90)
      expect(game.find('ring').rotation).toBe(90)
      game.drain()
      expect(game.find('giant').rotation).toBe(90)
    })
  })

  describe('B3A Watery Grasp', () => {
    it("enchanted creature doesn't untap; waterbend {5}: its owner shuffles it into their library", () => {
      const game = fresh()
      const giant = game.put(2, 'Hill Giant', 'giant'); giant.rotation = 90
      const grasp = game.put(1, 'Watery Grasp', 'grasp'); grasp.attachedToCardId = 'giant'
      game.put(1, 'Ornithopter', 'thopter')
      game.step('cleanup', 2)
      expect(game.find('giant').rotation).toBe(90)
      Object.assign(game.state, { activeSeatId: 1, step: 'precombatMain', prioritySeatId: 1 })
      const deckBefore = game.zone(2, 'mainDeck').length
      const result = game.activate('grasp', { costPayments: [{ cardIds: ['thopter'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(4)
      game.drain()
      expect(game.find('giant')).toBeFalsy()
      expect(game.zone(2, 'mainDeck')).toContain('giant')
      expect(game.zone(2, 'mainDeck')).toHaveLength(deckBefore + 1)
    })
  })

  describe("B3A Aang's Iceberg", () => {
    it('enters: exile up to one other target nonland permanent until it leaves; waterbend {3}: sacrifice it, then scry 2 (the card returns)', () => {
      const game = fresh()
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Ornithopter', 'h1'); game.put(1, 'Grizzly Bears', 'h2')
      game.enter("Aang's Iceberg", 'iceberg')
      game.drain(['giant'])
      expect(game.find('giant')).toBeFalsy()
      expect(game.zone(2, 'exileCards')).toContain('giant')
      const result = game.activate('iceberg', { costPayments: [{ cardIds: ['h1', 'h2'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(1)
      game.drain()
      expect(game.find('iceberg')).toBeFalsy()
      expect(game.zone(1, 'graveyardCards')).toContain('iceberg')
      expect(game.find('giant')).toBeTruthy()
    })
    it('up to one: it may exile nothing, and a land or itself can\'t be chosen', () => {
      const game = fresh()
      game.put(2, 'Island', 'land')
      game.enter("Aang's Iceberg", 'iceberg')
      game.drain()
      expect(game.find('land')).toBeTruthy()
      expect(game.find('iceberg')).toBeTruthy()
    })
  })

  describe('B3A Benevolent River Spirit', () => {
    it('as an additional cost, waterbend {5}: helpers pay {1} each, the rest is mana; it enters and scries 2', () => {
      const game = fresh()
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Ornithopter', 'thopter')
      const result = game.cast('Benevolent River Spirit', {}, { costs: { payments: [{ cardIds: ['b1', 'thopter'] }] } })
      expect(result.ok, result.error).toBe(true)
      // {U}{U} plus {3} of the waterbend {5}.
      expect(spent(game)).toBe(5)
      expect(game.find('b1').rotation).toBe(90)
      game.resolve()
      expect(game.find('Benevolent River Spirit-spell')).toBeTruthy()
      expect(game.state.stack.at(-1)?.kind).toBe('triggeredAbility')
    })
    it('a tapped permanent or an opponent\'s creature can\'t help pay', () => {
      const game = fresh()
      const bears = game.put(1, 'Grizzly Bears', 'b1'); bears.rotation = 90; game.put(2, 'Hill Giant', 'giant')
      expect(game.cast('Benevolent River Spirit', {}, { costs: { payments: [{ cardIds: ['b1'] }] } }).ok).toBe(false)
      expect(game.cast('Benevolent River Spirit', {}, { costs: { payments: [{ cardIds: ['giant'] }] } }).ok).toBe(false)
      const result = game.cast('Benevolent River Spirit', {}, {})
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(7)
    })
  })

  describe('B3A Water Whip', () => {
    it('waterbend {5}: return up to two target creatures to their owners\' hands, draw two cards', () => {
      const game = fresh()
      for (const id of ['h1', 'h2', 'h3']) game.put(1, 'Ornithopter', id)
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel')
      const result = game.run('Water Whip', { targetCardIds: ['giant', 'angel'] }, { costs: { payments: [{ cardIds: ['h1', 'h2', 'h3'] }] } })
      expect(result.ok).toBe(true)
      expect(spent(game)).toBe(4)
      expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['giant', 'angel']))
      expect(game.zone(1, 'handCards')).toHaveLength(2)
    })
  })

  describe("B3A Waterbender's Restoration", () => {
    it('waterbend {X}: exile X target creatures you control, returned at the beginning of the next end step', () => {
      const game = fresh()
      game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Hill Giant', 'g1'); game.put(1, 'Ornithopter', 'helper')
      const result = game.run("Waterbender's Restoration", { targetCardIds: ['b1', 'g1'] }, { xValue: 2, costs: { payments: [{ cardIds: ['helper'] }] } })
      expect(result.ok).toBe(true)
      // {U}{U} plus {1} of the waterbend {2}.
      expect(spent(game)).toBe(3)
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['b1', 'g1']))
      game.step('postcombatMain')
      game.drain()
      expect(game.find('b1')).toBeTruthy()
      expect(game.find('g1')).toBeTruthy()
    })
    it('X target creatures must be exactly X, and creatures an opponent controls can\'t be chosen', () => {
      const game = fresh()
      game.put(1, 'Grizzly Bears', 'b1'); game.put(2, 'Hill Giant', 'giant')
      expect(game.cast("Waterbender's Restoration", { targetCardIds: ['giant'] }, { xValue: 1 }).ok).toBe(false)
      expect(game.cast("Waterbender's Restoration", { targetCardIds: ['b1'] }, { xValue: 2 }).ok).toBe(false)
    })
  })
})

describe("b3a-where-targets", () => {
  const castSpell = __imp_castSpell_1
  // B3A: a Destroy or Pump target read as an object filter on the permanent:
  // "destroy target monocolored creature" (Ultimate Price), "destroy target
  // creature that isn't enchanted" (Brainspoil), "destroy all creatures with no
  // counters on them" (Damning Verdict), "creatures that aren't enchanted"
  // (Winds of Rath). One matching and one non-matching permanent in each.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Ultimate Price', 'Brainspoil', 'Damning Verdict', 'Winds of Rath', 'Grizzly Bears',
      'Kitchen Finks', 'Ornithopter', 'Pacifism', 'Hill Giant'])
  })

  function table() {
    const copy = (name: string, id: string, extra: any = {}) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 2,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears'), copy('Kitchen Finks', 'finks'), copy('Ornithopter', 'thopter'))
    const cast = (name: string, targets: any) => {
      const spell = { ...structuredClone(cards.get(name)), id: name, ownerSeatId: 1 }
      seats[0].handCards.push(spell)
      const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
      if (!response.ok) return response
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      return response
    }
    const ids = () => seats[1].battlefieldCards.map((card: any) => card.id).sort()
    return { seats, state, cast, ids, copy }
  }

  describe('a destroy filter on the permanent (B3A)', () => {
    it('destroys a monocolored creature only (Ultimate Price)', () => {
      const game = table()
      expect(game.cast('Ultimate Price', { targetCardId: 'finks' }).ok).toBe(false)
      expect(game.cast('Ultimate Price', { targetCardId: 'thopter' }).ok).toBe(false)
      expect(game.ids()).toEqual(['bears', 'finks', 'thopter'])
      expect(game.cast('Ultimate Price', { targetCardId: 'bears' }).ok).toBe(true)
      expect(game.ids()).toEqual(['finks', 'thopter'])
    })

    it('cannot target an enchanted creature (Brainspoil)', () => {
      const game = table()
      game.seats[1].battlefieldCards.push(game.copy('Pacifism', 'pacifism', { attachedToCardId: 'bears' }))
      expect(game.cast('Brainspoil', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast('Brainspoil', { targetCardId: 'finks' }).ok).toBe(true)
      expect(game.ids()).toEqual(['bears', 'pacifism', 'thopter'])
    })

    it('destroys only creatures with no counters on them (Damning Verdict)', () => {
      const game = table()
      game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', { counters: { '+1/+1': 1 } }))
      expect(game.cast('Damning Verdict', {}).ok).toBe(true)
      expect(game.ids()).toEqual(['giant'])
    })

    it('destroys only creatures that are not enchanted (Winds of Rath)', () => {
      const game = table()
      game.seats[1].battlefieldCards.push(game.copy('Pacifism', 'pacifism', { attachedToCardId: 'bears' }))
      expect(game.cast('Winds of Rath', {}).ok).toBe(true)
      expect(game.ids()).toEqual(['bears', 'pacifism'])
    })
  })
})

describe("b3b-named-and-counter-filters", () => {
  // B3B: "if you control another creature named X" (Faerie Miscreant) and "put a
  // +1/+1 counter on each other creature you control named X" (Charmed Stray):
  // the name filter counts only creatures with that name.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Faerie Miscreant', 'Charmed Stray', 'Grizzly Bears'])
  })

  function table(extra: string[]) {
    const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: [{ id: 'lib-1', name: 'Grizzly Bears' }],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    extra.forEach((name, index) => seats[0].battlefieldCards.push(copy(name, `other-${index}`)))
    seats[0].battlefieldCards.push(copy('Charmed Stray', 'stray'), copy('Faerie Miscreant', 'faerie'))
    const enters = (id: string) => {
      const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
      queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
      while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
    }
    return { seats, state, enters, hand: () => seats[0].handCards.length + seats[0].mainDeck.length }
  }

  describe('a creature name as a filter (B3B)', () => {
    it('counts only the creatures with that name (Faerie Miscreant)', () => {
      const alone = table([])
      alone.seats[0].battlefieldCards = alone.seats[0].battlefieldCards.filter((card: any) => card.id !== 'stray')
      alone.enters('faerie')
      expect(alone.seats[0].handCards).toHaveLength(0)
      const twin = table(['Faerie Miscreant'])
      twin.seats[0].battlefieldCards = twin.seats[0].battlefieldCards.filter((card: any) => card.id !== 'stray')
      twin.enters('faerie')
      expect(twin.seats[0].handCards).toHaveLength(1)
    })

    it('puts a counter on each other creature with its name, not on others (Charmed Stray)', () => {
      const game = table(['Charmed Stray', 'Grizzly Bears'])
      game.enters('stray')
      const counters = (id: string) => getCounterAmount(game.seats[0].battlefieldCards.find((card: any) => card.id === id), '+1/+1')
      expect(counters('other-0')).toBe(1)
      expect(counters('other-1')).toBe(0)
      expect(counters('stray')).toBe(0)
    })
  })
})

describe("b3b-phasing", () => {
  // B3B: phasing triggers ("whenever this phases in / out", "whenever another Spirit you control phases in") on the
  // untap step's phasing and the phaseOut op (B3's `permanent-phased-in` / `permanent-phased-out` reports).
  const NAMES = ['Shimmering Efreet', 'Warping Wurm', "Teferi's Imp", 'King of the Oathbreakers', 'Grizzly Bears', 'Hill Giant', 'Island',
    'Shock', 'Giant Growth', 'Spectral Sailor', 'Holy Strength']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const phased = (game: any, seatId: number) => (game.seats[seatId - 1].phasedOutPermanentGroups ?? []).flatMap((group: any) => group.cards.map((entry: any) => entry.card.id))
  // Seat 1's next untap step (its phasing happens there; the triggers wait for the upkeep, 503.1).
  const untapStep = (game: any) => { game.step('cleanup', 2); expect(game.state.step).toBe('untap'); game.step('untap', 1); expect(game.state.step).toBe('upkeep') }

  describe('B3B Shimmering Efreet', () => {
    it('phases out in its untap step; when it phases in, target creature phases out (and phases in at its controller\'s untap step)', () => {
      const game = fresh()
      game.put(1, 'Shimmering Efreet', 'efreet'); game.put(2, 'Hill Giant', 'giant')
      untapStep(game)
      expect(game.find('efreet')).toBeFalsy()
      expect(phased(game, 1)).toEqual(['efreet'])
      expect(game.state.stack).toHaveLength(0)
      untapStep(game)
      expect(game.find('efreet')).toBeTruthy()
      game.drain(['giant'])
      expect(game.find('giant')).toBeFalsy()
      expect(phased(game, 2)).toEqual(['giant'])
      // The Hill Giant phases in during its controller's untap step.
      game.step('cleanup', 1); game.step('untap', 2)
      expect(game.find('giant')).toBeTruthy()
    })
  })

  describe('B3B Warping Wurm', () => {
    it('at your upkeep it phases out unless you pay {2}{G}{U}; when it phases in it gets a +1/+1 counter', () => {
      const game = fresh()
      game.put(1, 'Grizzly Bears', 'bears')
      const wurm = game.put(1, 'Warping Wurm', 'wurm')
      wurm.keywords = (wurm.keywords ?? []).filter((keyword: string) => keyword !== 'Phasing')
      game.step('cleanup', 2); game.step('untap', 1)
      game.mana()
      game.drain(['decline'])
      expect(game.find('wurm')).toBeFalsy()
      // Its phasing-in at the next untap step puts a counter on it.
      untapStep(game)
      expect(game.find('wurm')).toBeTruthy()
      game.mana()
      game.drain(['pay'])
      expect(game.find('wurm').counters?.['+1/+1'] ?? game.find('wurm').plusOneCounters).toBe(1)
    })
    it('paying {2}{G}{U} keeps it on the battlefield', () => {
      const game = fresh()
      const wurm = game.put(1, 'Warping Wurm', 'wurm')
      wurm.keywords = (wurm.keywords ?? []).filter((keyword: string) => keyword !== 'Phasing')
      game.step('cleanup', 2); game.step('untap', 1)
      game.mana()
      game.drain(['pay'])
      expect(game.find('wurm')).toBeTruthy()
    })
  })

  describe("B3B Teferi's Imp", () => {
    it('whenever it phases out, discard a card; whenever it phases in, draw a card', () => {
      const game = fresh()
      game.put(1, "Teferi's Imp", 'imp'); game.put(1, 'Island', 'held', 'handCards')
      untapStep(game)
      expect(game.find('imp')).toBeFalsy()
      game.drain(['held'])
      expect(game.zone(1, 'graveyardCards')).toContain('held')
      expect(game.zone(1, 'handCards')).toEqual([])
      const library = game.zone(1, 'mainDeck').length
      untapStep(game)
      expect(game.find('imp')).toBeTruthy()
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      expect(game.zone(1, 'mainDeck')).toHaveLength(library - 1)
    })
  })

  describe('B3B King of the Oathbreakers', () => {
    it('when it or another Spirit you control becomes the target of a spell, it phases out; when it phases in, a tapped 1/1 flying Spirit', () => {
      const game = fresh()
      game.put(1, 'King of the Oathbreakers', 'king'); game.put(1, 'Spectral Sailor', 'sailor'); game.put(1, 'Grizzly Bears', 'bears')
      const shock = game.cast('Shock', { targetCardId: 'sailor' }, {}, 2)
      expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? [])
      game.drain()
      expect(game.find('sailor')).toBeFalsy()
      expect(phased(game, 1)).toContain('sailor')
      // A non-Spirit targeted doesn't phase out.
      game.run('Giant Growth', { targetCardId: 'bears' })
      expect(game.find('bears')).toBeTruthy()
      untapStep(game)
      expect(game.find('sailor')).toBeTruthy()
      game.drain()
      const tokens = game.tokens(1, 'Spirit')
      expect(tokens).toHaveLength(1)
      expect(tokens[0].rotation).toBe(90)
    })
    it('the King itself phases out when targeted by a spell, and makes a token when it phases in', () => {
      const game = fresh()
      game.put(1, 'King of the Oathbreakers', 'king')
      const shock = game.cast('Shock', { targetCardId: 'king' }, {}, 2)
      expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? [])
      game.drain()
      expect(game.find('king')).toBeFalsy()
      untapStep(game)
      game.drain()
      expect(game.find('king')).toBeTruthy()
      expect(game.tokens(1, 'Spirit')).toHaveLength(1)
    })
  })
})

describe("b3c-d20-tables", () => {
  // B3C: d20 result tables (the rollDie op rolls with Math.random; each test fixes the roll).
  const NAMES = ['Revivify', 'Loathsome Troll', 'Aberrant Mind Sorcerer', 'Mathise, Surge Channeler', 'Grizzly Bears', 'Hill Giant', 'Island',
    'Shock', 'Divination', 'Lightning Bolt', 'Opt']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })
  const fresh = () => familyTable(cards) as any
  // The d20 shows `value` (Math.floor(random * 20) + 1).
  const d20 = (value: number) => vi.spyOn(Math, 'random').mockReturnValue((value - 1) / 20 + 0.001)
  // Two creatures that died this turn (put into the graveyard from the battlefield).
  const twoDied = (game: any) => { game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Hill Giant', 'g1'); game.kill('b1'); game.kill('g1'); game.put(1, 'Grizzly Bears', 'old', 'graveyardCards') }

  describe('B3C Revivify', () => {
    it('1—14 (12 + 2 that died this turn): those creature cards return to your hand; one that was already there stays', () => {
      const game = fresh(); twoDied(game)
      d20(12)
      game.run('Revivify')
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['b1', 'g1']))
      expect(game.zone(1, 'graveyardCards')).toContain('old')
    })
    it('15+ (13 + 2 that died this turn): they return to the battlefield', () => {
      const game = fresh(); twoDied(game)
      d20(13)
      game.run('Revivify')
      expect(game.find('b1')).toBeTruthy()
      expect(game.find('g1')).toBeTruthy()
      expect(game.zone(1, 'graveyardCards')).toEqual(['old', 'Revivify-spell'])
    })
  })

  describe('B3C Loathsome Troll', () => {
    const troll = (game: any) => game.put(1, 'Loathsome Troll', 'troll', 'graveyardCards')
    it('{3}{G}, only from your graveyard: 1—9 on top of your library', () => {
      const game = fresh(); troll(game)
      d20(9)
      game.act('troll')
      expect(game.zone(1, 'mainDeck').at(-1)).toBe('troll')
    })
    it('10—19: return it to your hand', () => {
      const game = fresh(); troll(game)
      d20(19)
      game.act('troll')
      expect(game.zone(1, 'handCards')).toEqual(['troll'])
    })
    it('20: return it to the battlefield tapped', () => {
      const game = fresh(); troll(game)
      d20(20)
      game.act('troll')
      expect(game.find('troll')?.rotation).toBe(90)
    })
    it("can't be activated from the battlefield", () => {
      const game = fresh(); game.put(1, 'Loathsome Troll', 'troll')
      expect(game.activate('troll').ok).toBe(false)
    })
  })

  describe('B3C Aberrant Mind Sorcerer', () => {
    it('enters: target instant or sorcery card in your graveyard; 10—20 it returns to your hand', () => {
      const game = fresh(); game.put(1, 'Divination', 'div', 'graveyardCards')
      d20(10)
      game.enter('Aberrant Mind Sorcerer', 'sorcerer')
      game.drain(['div'])
      expect(game.zone(1, 'handCards')).toEqual(['div'])
    })
    it('1—9: you may put it on top of your library (yes and no)', () => {
      const game = fresh(); game.put(1, 'Divination', 'div', 'graveyardCards')
      d20(9)
      game.enter('Aberrant Mind Sorcerer', 'sorcerer')
      game.drain(['div', 'yes'])
      expect(game.zone(1, 'mainDeck').at(-1)).toBe('div')
      const declined = fresh(); declined.put(1, 'Divination', 'div', 'graveyardCards')
      d20(1)
      declined.enter('Aberrant Mind Sorcerer', 'sorcerer')
      declined.drain(['div', 'no'])
      expect(declined.zone(1, 'graveyardCards')).toEqual(['div'])
    })
    it('a creature card is not a legal target', () => {
      const game = fresh(); game.put(1, 'Grizzly Bears', 'bear', 'graveyardCards')
      game.enter('Aberrant Mind Sorcerer', 'sorcerer')
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(['bear'])
    })
  })

  describe('B3C Mathise, Surge Channeler', () => {
    it('a spell with mana value 3 or more: 1-9 each player draws a card', () => {
      const game = fresh(); game.put(1, 'Mathise, Surge Channeler', 'mathise')
      d20(5)
      game.run('Divination')
      // Divination's two cards and Mathise's one; the opponent draws one.
      expect(game.zone(1, 'handCards')).toHaveLength(3)
      expect(game.zone(2, 'handCards')).toHaveLength(1)
    })
    it('10-19: you draw a card', () => {
      const game = fresh(); game.put(1, 'Mathise, Surge Channeler', 'mathise')
      d20(15)
      game.run('Divination')
      expect(game.zone(1, 'handCards')).toHaveLength(3)
      expect(game.zone(2, 'handCards')).toHaveLength(0)
    })
    it('20: copy that spell', () => {
      const game = fresh(); game.put(1, 'Mathise, Surge Channeler', 'mathise')
      for (let index = 0; index < 4; index += 1) game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: `extra-${index}`, ownerSeatId: 1 })
      d20(20)
      game.run('Divination')
      expect(game.zone(1, 'handCards')).toHaveLength(4)
    })
    it('a spell with mana value less than 3 does not trigger it', () => {
      const game = fresh(); game.put(1, 'Mathise, Surge Channeler', 'mathise'); game.put(2, 'Hill Giant', 'giant')
      d20(5)
      game.run('Shock', { targetCardId: 'giant' })
      expect(game.zone(2, 'handCards')).toHaveLength(0)
    })
  })
})

describe("b3d-firebending-x", () => {
  const castSpell = __imp_castSpell_1
  // B3D: "Firebending X" (X read as the attack trigger resolves) and a conditional firebending 2.
  const NAMES = ['Fire Nation Cadets', 'Zuko, Firebending Master', 'Sun Warriors', 'Fire Lord Zuko', 'Firebending Student', 'Grizzly Bears',
    'Hill Giant', 'Island', 'Shock', 'Water Whip', 'Giant Growth', "Waterbender's Restoration"]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const ready = (game: any, name: string, id: string, seatId = 1) => { const card = game.put(seatId, name, id); card.enteredTurnNumber = -3; return card }
  const red = (game: any) => game.seats[0].manaCounters.red
  // Attack with the creature and resolve its attack triggers; the red mana added (firebending mana, kept until end of combat).
  const attackFor = (game: any, id: string) => {
    game.seats[0].manaCounters.red = 0
    game.attack(id)
    game.drain()
    return { added: red(game), firebending: game.seats[0].firebendingManaCounters?.red ?? 0 }
  }

  describe('B3D Fire Nation Cadets', () => {
    it('firebending 2 only while there is a Lesson card in your graveyard', () => {
      const game = fresh(); ready(game, 'Fire Nation Cadets', 'cadets')
      expect(attackFor(game, 'cadets').added).toBe(0)
      const lesson = fresh(); ready(lesson, 'Fire Nation Cadets', 'cadets'); lesson.put(1, 'Water Whip', 'whip', 'graveyardCards')
      expect(attackFor(lesson, 'cadets')).toEqual({ added: 2, firebending: 2 })
    })
    it('{2}: +1/+0 until end of turn', () => {
      const game = fresh(); const cadets = ready(game, 'Fire Nation Cadets', 'cadets')
      game.act('cadets')
      expect(game.view(cadets).power).toBe(2)
      expect(game.view(cadets).toughness).toBe(2)
    })
  })

  describe('B3D Zuko, Firebending Master', () => {
    it('a spell cast during combat gives an experience counter; firebending X is the experience counters (two)', () => {
      const game = fresh(); ready(game, 'Zuko, Firebending Master', 'zuko'); game.put(2, 'Hill Giant', 'giant')
      game.run('Shock', { targetCardId: 'giant' })
      // Not during combat: no counter.
      expect(game.seats[0].experienceCounters ?? 0).toBe(0)
      game.seats[0].experienceCounters = 1
      game.state.step = 'declareBlockers'
      game.run('Giant Growth', { targetCardId: 'zuko' })
      expect(game.seats[0].experienceCounters).toBe(2)
      game.state.step = 'precombatMain'
      expect(attackFor(game, 'zuko').added).toBe(2)
    })
  })

  describe('B3D Sun Warriors', () => {
    it('firebending X is the number of creatures you control (three); {5}: a 1/1 white Ally', () => {
      const game = fresh(); ready(game, 'Sun Warriors', 'warriors')
      game.act('warriors')
      expect(game.tokens(1, 'Ally')).toHaveLength(1)
      game.put(1, 'Grizzly Bears', 'bears')
      expect(attackFor(game, 'warriors').added).toBe(3)
    })
  })

  describe('B3D Fire Lord Zuko', () => {
    it("firebending X is its power (two); a spell cast from exile puts a +1/+1 counter on each creature you control", () => {
      const game = fresh(); const lord = ready(game, 'Fire Lord Zuko', 'lord'); const bears = game.put(1, 'Grizzly Bears', 'bears')
      expect(attackFor(game, 'lord').added).toBe(2)
      Object.assign(game.state, { step: 'precombatMain', attackers: [], blockers: [] })
      game.put(1, 'Hill Giant', 'exiled', 'exileCards')
      game.seats[0].exileCards[0].landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'lord', kind: 'play', duration: 'endOfTurn', grantedAtTurnNumber: game.state.turnNumber }
      game.mana()
      const cast = castSpell(game.seats, game.state, 1, 'exiled', getCardSpellDefinition(game.seats[0].exileCards[0]), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
      expect(cast.ok, cast.error).toBe(true)
      // The cast trigger resolves first (+1/+1 on Zuko and the Bears); the Giant entered from the stack, not from exile.
      game.drain()
      expect(game.view(lord).power).toBe(3)
      expect(game.view(bears).power).toBe(3)
      expect(game.view(game.find('exiled')).power).toBe(3)
    })
    it('a permanent you control entering from exile puts a +1/+1 counter on each creature you control', () => {
      const game = fresh(); const lord = ready(game, 'Fire Lord Zuko', 'lord'); game.put(1, 'Grizzly Bears', 'bears')
      game.run("Waterbender's Restoration", { targetCardIds: ['bears'] }, { xValue: 1 })
      game.step('postcombatMain')
      game.drain()
      expect(game.find('bears')).toBeTruthy()
      expect(game.view(lord).power).toBe(3)
      expect(game.view(game.find('bears')).power).toBe(3)
    })
    it('a permanent that enters from your hand does not trigger it', () => {
      const game = fresh(); const lord = ready(game, 'Fire Lord Zuko', 'lord')
      game.enter('Grizzly Bears', 'bears')
      game.drain()
      expect(game.view(lord).power).toBe(2)
    })
  })

  describe('B3D Firebending Student', () => {
    it("firebending X is this creature's power as the trigger resolves (prowess makes it 2)", () => {
      const game = fresh(); const student = ready(game, 'Firebending Student', 'student'); game.put(2, 'Hill Giant', 'giant')
      game.run('Shock', { targetCardId: 'giant' })
      expect(game.view(student).power).toBe(2)
      expect(attackFor(game, 'student').added).toBe(2)
    })
  })
})

describe("b3e-waterbend-and-airbend", () => {
  const castSpell = __imp_castSpell_1
  // B3E: optional waterbend costs (B3's waterbend cost part in an optional cost) and the airbend creatures.
  const NAMES = ['Ruinous Waterbending', 'Spirit Water Revival', 'Katara, Seeking Revenge', 'Aang, Airbending Master', 'Appa, Steadfast Guardian',
    'Grizzly Bears', 'Hill Giant', 'Ornithopter', 'Island', 'Water Whip', 'Sol Ring', 'Serra Angel', 'Unsummon']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const spent = (game: any) => 120 - (Object.values(game.seats[0].manaCounters) as number[]).reduce((total, value) => total + value, 0)
  const deck = (game: any, count: number) => { game.seats[0].mainDeck = Array.from({ length: count }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 })) }
  const paid = (ids: string[]) => ({ costs: { optional: ['waterbend'], payments: [{ cardIds: ids }] } })

  describe('B3E Ruinous Waterbending', () => {
    it('without the waterbend: all creatures get -2/-2, and no life for the deaths', () => {
      const game = fresh(); game.put(1, 'Grizzly Bears', 'b1'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'b2')
      game.run('Ruinous Waterbending')
      expect(spent(game)).toBe(3)
      expect(game.find('b1')).toBeFalsy()
      expect(game.view(game.find('giant')).power).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('waterbend {4} paid (two helpers, {2} mana): whenever a creature dies this turn, you gain 1 life (two deaths: 2 life)', () => {
      const game = fresh(); game.put(1, 'Ornithopter', 'h1'); game.put(1, 'Hill Giant', 'h2'); game.put(2, 'Grizzly Bears', 'b2'); game.put(2, 'Grizzly Bears', 'b3')
      game.run('Ruinous Waterbending', {}, paid(['h1', 'h2']))
      expect(spent(game)).toBe(5)
      expect(game.find('b2')).toBeFalsy()
      expect(game.find('b3')).toBeFalsy()
      // The Ornithopter (0/2) dies too: three deaths.
      expect(game.seats[0].lifeTotal).toBe(23)
    })
  })

  describe('B3E Spirit Water Revival', () => {
    it('without the waterbend: draw two cards, and it is exiled', () => {
      const game = fresh(); deck(game, 10)
      game.run('Spirit Water Revival')
      expect(game.zone(1, 'handCards')).toHaveLength(2)
      expect(game.zone(1, 'exileCards')).toContain('Spirit Water Revival-spell')
      expect(game.seats[0].noMaximumHandSize ?? false).not.toBe(true)
    })
    it('waterbend {6} paid: shuffle your graveyard into your library, draw seven, no maximum hand size', () => {
      const game = fresh(); deck(game, 3)
      game.put(1, 'Grizzly Bears', 'gy1', 'graveyardCards'); game.put(1, 'Hill Giant', 'gy2', 'graveyardCards'); game.put(1, 'Island', 'gy3', 'graveyardCards'); game.put(1, 'Island', 'gy4', 'graveyardCards')
      game.put(1, 'Ornithopter', 'h1'); game.put(1, 'Sol Ring', 'h2')
      game.run('Spirit Water Revival', {}, paid(['h1', 'h2']))
      expect(spent(game)).toBe(7)
      expect(game.zone(1, 'handCards')).toHaveLength(7)
      expect(game.zone(1, 'graveyardCards')).toEqual([])
      expect(game.zone(1, 'exileCards')).toContain('Spirit Water Revival-spell')
    })
  })

  describe('B3E Katara, Seeking Revenge', () => {
    it('cast without the waterbend: enters, draw a card, then discard a card; +1/+1 for each Lesson card in your graveyard (two)', () => {
      const game = fresh(); deck(game, 4)
      game.put(1, 'Water Whip', 'l1', 'graveyardCards'); game.put(1, 'Ruinous Waterbending', 'l2', 'graveyardCards')
      const cast = game.cast('Katara, Seeking Revenge', {}, { hybridManaPayments: ['black'] })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const katara = game.find('Katara, Seeking Revenge-spell')
      expect(game.view(katara).power).toBe(5)
      expect(game.zone(1, 'handCards')).toHaveLength(0)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(3)
    })
    it('with waterbend {2} paid: draw a card and keep it', () => {
      const game = fresh(); deck(game, 4); game.put(1, 'Ornithopter', 'h1')
      const cast = game.cast('Katara, Seeking Revenge', {}, { hybridManaPayments: ['blue'], ...paid(['h1']) })
      expect(cast.ok, cast.error).toBe(true)
      expect(spent(game)).toBe(5)
      game.drain()
      expect(game.zone(1, 'handCards')).toHaveLength(1)
      expect(game.view(game.find('Katara, Seeking Revenge-spell')).power).toBe(3)
    })
  })

  describe('B3E Aang, Airbending Master', () => {
    it('enters: airbend another target creature (exiled, castable for {2}); not itself', () => {
      const game = fresh(); game.put(2, 'Serra Angel', 'angel')
      game.enter('Aang, Airbending Master', 'aang')
      game.drain(['angel'])
      expect(game.find('angel')).toBeFalsy()
      expect(game.zone(2, 'exileCards')).toContain('angel')
      expect(game.find('aang')).toBeTruthy()
    })
    it('one or more of your creatures leaving without dying: one experience counter; your upkeep makes that many Allies (two)', () => {
      const game = fresh(); game.put(1, 'Aang, Airbending Master', 'aang'); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Hill Giant', 'g1'); game.put(1, 'Grizzly Bears', 'b2')
      game.run('Unsummon', { targetCardId: 'b1' })
      expect(game.seats[0].experienceCounters).toBe(1)
      game.kill('b2')
      game.drain()
      expect(game.seats[0].experienceCounters).toBe(1)
      game.run('Unsummon', { targetCardId: 'g1' })
      expect(game.seats[0].experienceCounters).toBe(2)
      game.step('untap')
      game.drain()
      expect(game.tokens(1, 'Ally')).toHaveLength(2)
    })
  })

  describe('B3E Appa, Steadfast Guardian', () => {
    it('enters: airbend any number (two) of other nonland permanents you control; whenever you cast a spell from exile, a 1/1 Ally', () => {
      const game = fresh(); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Island', 'land'); game.put(2, 'Hill Giant', 'giant')
      game.enter('Appa, Steadfast Guardian', 'appa')
      game.drain([['b1', 'ring']])
      expect(game.find('b1')).toBeFalsy()
      expect(game.find('ring')).toBeFalsy()
      expect(game.find('land')).toBeTruthy()
      expect(game.find('giant')).toBeTruthy()
      game.mana()
      const bears = game.seats[0].exileCards.find((card: any) => card.id === 'b1')
      const cast = castSpell(game.seats, game.state, 1, 'b1', getCardSpellDefinition(bears), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'airbend' }) as any
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Ally')).toHaveLength(1)
      expect(game.find('b1')).toBeTruthy()
    })
    it("an opponent's permanent can't be chosen", () => {
      const game = fresh(); game.put(2, 'Hill Giant', 'giant')
      game.enter('Appa, Steadfast Guardian', 'appa')
      game.drain()
      expect(game.find('giant')).toBeTruthy()
    })
  })
})

describe("b3f-cant-phase-out", () => {
  // B3F: "until your next upkeep, ... can't phase out" (the cantPhaseOut lock) and Ertai's Familiar's phase-out trigger.
  const NAMES = ["Ertai's Familiar", 'Spatial Binding', 'Shimmering Efreet', 'Hill Giant', 'Island', 'Unsummon', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const deck = (game: any, count: number) => { game.seats[0].mainDeck = Array.from({ length: count }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 })) }
  // Seat 1's next untap step and upkeep.
  const nextTurn = (game: any) => { game.step('cleanup', 2); game.step('untap', 1) }

  describe("B3F Ertai's Familiar", () => {
    it('when it phases out in your untap step, mill three cards', () => {
      const game = fresh(); deck(game, 6); game.put(1, "Ertai's Familiar", 'familiar')
      nextTurn(game)
      expect(game.find('familiar')).toBeFalsy()
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toHaveLength(3)
    })
    it('when it leaves the battlefield, mill three cards', () => {
      const game = fresh(); deck(game, 6); game.put(1, "Ertai's Familiar", 'familiar')
      game.run('Unsummon', { targetCardId: 'familiar' })
      expect(game.zone(1, 'graveyardCards')).toHaveLength(4)
    })
    it("{U}: until your next upkeep it can't phase out (it stays through that untap step), then it phases out again the turn after", () => {
      const game = fresh(); deck(game, 9); game.put(1, "Ertai's Familiar", 'familiar')
      game.act('familiar')
      expect(game.find('familiar').cantPhaseOutLocks).toHaveLength(1)
      nextTurn(game)
      expect(game.find('familiar')).toBeTruthy()
      game.drain()
      // The upkeep released the lock; nothing was milled.
      expect(game.find('familiar').cantPhaseOutLocks).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toHaveLength(0)
      nextTurn(game)
      expect(game.find('familiar')).toBeFalsy()
    })
  })

  describe('B3F Spatial Binding', () => {
    // The Efreet's "whenever this creature phases in, target creature phases out", targeting the Giant.
    const efreetPhasesIn = (game: any) => {
      game.trigger([{ type: 'permanent-phased-in', cardId: 'efreet', seatId: 1, ownerSeatId: 1, name: 'Shimmering Efreet', typeLine: game.find('efreet').type_line }])
      game.drain(['giant'])
    }
    it("pay 1 life: until your next upkeep target permanent can't phase out; after that upkeep it can", () => {
      const game = fresh(); game.put(1, 'Spatial Binding', 'binding'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Shimmering Efreet', 'efreet')
      game.act('binding', { targetCardId: 'giant' })
      expect(game.seats[0].lifeTotal).toBe(19)
      efreetPhasesIn(game)
      expect(game.find('giant')).toBeTruthy()
      // The opponent's turn: still locked.
      game.step('cleanup', 1); game.step('untap', 2); game.drain()
      efreetPhasesIn(game)
      expect(game.find('giant')).toBeTruthy()
      // Your next upkeep releases it (the Efreet itself phases out in your untap step; put it back to retarget).
      game.step('cleanup', 2); game.step('untap', 1); game.drain()
      expect(game.find('giant').cantPhaseOutLocks).toBeUndefined()
    })
    it('without the lock the Giant phases out', () => {
      const game = fresh(); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Shimmering Efreet', 'efreet')
      efreetPhasesIn(game)
      expect(game.find('giant')).toBeFalsy()
    })
  })
})

describe("b3g-roll-and-resolution-waterbend", () => {
  // B3G: Iron Mastiff (a d20 per attacked player, the highest kept) and "unless you waterbend {2}" on resolution.
  const NAMES = ['Iron Mastiff', 'Waterbending Lesson', 'Grizzly Bears', 'Ornithopter', 'Island', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })
  const fresh = () => familyTable(cards) as any
  const d20 = (...values: number[]) => { const spy = vi.spyOn(Math, 'random'); for (const value of values) spy.mockReturnValueOnce((value - 1) / 20 + 0.001); return spy }
  const ready = (game: any, name: string, id: string) => { const card = game.put(1, name, id); card.enteredTurnNumber = -3; return card }

  describe('B3G Iron Mastiff', () => {
    it('1—9: it deals damage equal to its power to you', () => {
      const game = fresh(); ready(game, 'Iron Mastiff', 'mastiff')
      d20(9)
      game.attack('mastiff'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(16)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('10—19: to defending player', () => {
      const game = fresh(); ready(game, 'Iron Mastiff', 'mastiff')
      d20(10)
      game.attack('mastiff'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[1].lifeTotal).toBe(16)
    })
    it('20: to each opponent', () => {
      const game = fresh(); ready(game, 'Iron Mastiff', 'mastiff')
      d20(20)
      game.attack('mastiff'); game.drain()
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('one player attacked: one d20 is rolled (the second value is never used)', () => {
      const game = fresh(); ready(game, 'Iron Mastiff', 'mastiff')
      const spy = d20(3, 20)
      game.attack('mastiff'); game.drain()
      expect(spy).toHaveBeenCalledTimes(1)
      expect(game.seats[0].lifeTotal).toBe(16)
    })
  })

  describe('B3G Waterbending Lesson', () => {
    const deck = (game: any) => { game.seats[0].mainDeck = Array.from({ length: 6 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${index}`, ownerSeatId: 1 })) }
    it('draw three, then waterbend {2} with one helper and {1}: no discard', () => {
      const game = fresh(); deck(game); game.put(1, 'Ornithopter', 'h1')
      game.run('Waterbending Lesson', {}, {}, ['yes', ['h1'], 'pay'])
      expect(game.zone(1, 'handCards')).toHaveLength(3)
      expect(game.find('h1').rotation).toBe(90)
      // {3}{U} and {1} of the waterbend.
      expect(120 - (Object.values(game.seats[0].manaCounters) as number[]).reduce((t, v) => t + v, 0)).toBe(5)
    })
    it('two helpers pay all of {2}', () => {
      const game = fresh(); deck(game); game.put(1, 'Ornithopter', 'h1'); game.put(1, 'Grizzly Bears', 'h2')
      game.run('Waterbending Lesson', {}, {}, ['yes', ['h1', 'h2'], 'pay'])
      expect(game.zone(1, 'handCards')).toHaveLength(3)
      expect(game.find('h2').rotation).toBe(90)
    })
    it('declining: draw three, then discard a card (and no helper is tapped)', () => {
      const game = fresh(); deck(game); game.put(1, 'Ornithopter', 'h1')
      game.run('Waterbending Lesson', {}, {}, ['no', 'lib-5'])
      expect(game.zone(1, 'handCards')).toHaveLength(2)
      expect(game.find('h1').rotation).toBe(0)
    })
    it('choosing helpers but not paying the rest: discard, helpers stay untapped', () => {
      const game = fresh(); deck(game); game.put(1, 'Ornithopter', 'h1')
      game.run('Waterbending Lesson', {}, {}, ['yes', ['h1'], 'decline', 'lib-5'])
      expect(game.zone(1, 'handCards')).toHaveLength(2)
      expect(game.find('h1').rotation).toBe(0)
    })
  })
})

describe("b3h-earthbend-and-genesis", () => {
  // B3H: Toph, Hardheaded Teacher and Majestic Genesis.
  const NAMES = ['Toph, Hardheaded Teacher', 'Majestic Genesis', 'Divination', 'Water Whip', 'Island', 'Forest', 'Grizzly Bears', 'Hill Giant',
    'Craw Wurm', 'Shock', 'Opt', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const counters = (card: any) => card.plusOneCounters ?? card.counters?.['+1/+1'] ?? 0

  describe('B3H Toph, Hardheaded Teacher', () => {
    it('enters: you may discard a card; if you do, return the targeted instant or sorcery card to your hand', () => {
      const game = fresh(); game.put(1, 'Divination', 'div', 'graveyardCards'); game.put(1, 'Island', 'held', 'handCards')
      game.enter('Toph, Hardheaded Teacher', 'toph')
      game.drain(['div', 'held'])
      expect(game.zone(1, 'handCards')).toEqual(['div'])
      expect(game.zone(1, 'graveyardCards')).toContain('held')
    })
    it('without a discard, nothing returns', () => {
      const game = fresh(); game.put(1, 'Divination', 'div', 'graveyardCards')
      game.enter('Toph, Hardheaded Teacher', 'toph')
      game.drain(['div'])
      expect(game.zone(1, 'graveyardCards')).toEqual(['div'])
    })
    it('whenever you cast a spell, earthbend 1 (a Lesson: one more counter)', () => {
      const game = fresh(); game.put(1, 'Toph, Hardheaded Teacher', 'toph'); const land = game.put(1, 'Forest', 'land'); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Shock', { targetCardId: 'bears' }, {}, ['land'])
      expect(counters(game.find('land'))).toBe(1)
      expect(game.view(land).typeLine).toContain('Creature')
      expect(game.view(land).power).toBe(1)
      const lesson = fresh(); lesson.put(1, 'Toph, Hardheaded Teacher', 'toph'); lesson.put(1, 'Forest', 'land')
      for (const id of ['h1', 'h2', 'h3', 'h4', 'h5']) lesson.put(1, 'Sol Ring', id)
      lesson.run('Water Whip', { targetCardIds: [] }, { costs: { payments: [{ cardIds: ['h1', 'h2', 'h3', 'h4', 'h5'] }] } }, ['land'])
      expect(counters(lesson.find('land'))).toBe(2)
    })
  })

  describe('B3H Majestic Genesis', () => {
    it('X = your commander\'s mana value (6): reveal six, put any number of permanent cards onto the battlefield, the rest on the bottom', () => {
      const game = fresh()
      game.seats[0].commanderCard = { ...cards.get('Craw Wurm'), id: 'cmd1', ownerSeatId: 1, isCommander: true }; game.seats[0].commanderIds = ['cmd1']
      const names = ['Grizzly Bears', 'Shock', 'Hill Giant', 'Island', 'Opt', 'Sol Ring', 'Forest']
      game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 })).reverse()
      game.run('Majestic Genesis', {}, {}, [['lib-0', 'lib-2', 'lib-5']])
      expect(game.find('lib-0')).toBeTruthy()
      expect(game.find('lib-2')).toBeTruthy()
      expect(game.find('lib-5')).toBeTruthy()
      // Shock, Island and Opt go to the bottom; the seventh card (Forest) stays on top.
      expect(game.zone(1, 'mainDeck').at(-1)).toBe('lib-6')
      expect(game.zone(1, 'mainDeck')).toHaveLength(4)
    })
    it('a nonpermanent card can\'t be put onto the battlefield; without a commander X is 0', () => {
      const game = fresh()
      game.seats[0].mainDeck = ['Shock', 'Grizzly Bears'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 })).reverse()
      game.run('Majestic Genesis')
      expect(game.zone(1, 'mainDeck')).toHaveLength(2)
      expect(game.find('lib-1')).toBeFalsy()
    })
  })
})

describe("b3i-laezels-acrobatics", () => {
  // B3I: Lae'zel's Acrobatics.
  const NAMES = ["Lae'zel's Acrobatics", 'Grizzly Bears', 'Hill Giant', 'Island', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })
  const fresh = () => familyTable(cards) as any
  const d20 = (value: number) => vi.spyOn(Math, 'random').mockReturnValue((value - 1) / 20 + 0.001)
  const board = () => {
    const game = fresh(); game.put(1, 'Grizzly Bears', 'b1'); game.put(1, 'Hill Giant', 'g1'); game.put(2, 'Llanowar Elves', 'elves')
    game.put(1, 'Grizzly Bears', 'token').isToken = true
    return game
  }

  describe("B3I Lae'zel's Acrobatics", () => {
    it('1—9: your nontoken creatures (two) are exiled and return at the beginning of the next end step; a token and an opponent\'s creature stay', () => {
      const game = board()
      d20(9)
      const cast = game.cast("Lae'zel's Acrobatics")
      expect(cast.ok, cast.error).toBe(true)
      const resolved = game.resolve()
      expect((resolved.events ?? []).filter((event: any) => event.type === 'permanent-entered')).toEqual([])
      game.drain()
      expect(game.find('b1')).toBeFalsy()
      expect(game.find('g1')).toBeFalsy()
      expect(game.find('token')).toBeTruthy()
      expect(game.find('elves')).toBeTruthy()
      game.step('postcombatMain')
      game.drain()
      expect(game.find('b1')).toBeTruthy()
      expect(game.find('g1')).toBeTruthy()
    })
    it('10—20: they return at once, are exiled again and return at the next end step', () => {
      const game = board()
      d20(10)
      const cast = game.cast("Lae'zel's Acrobatics")
      expect(cast.ok, cast.error).toBe(true)
      const resolved = game.resolve()
      // They entered the battlefield in between (a new object each), then were exiled again.
      const entered = (resolved.events ?? []).filter((event: any) => event.type === 'permanent-entered').map((event: any) => event.cardId)
      expect(entered).toEqual(expect.arrayContaining(['b1', 'g1']))
      game.drain()
      expect(game.find('b1')).toBeFalsy()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['b1', 'g1']))
      game.step('postcombatMain')
      game.drain()
      expect(game.find('b1')).toBeTruthy()
      expect(game.find('g1')).toBeTruthy()
    })
  })
})

describe("b3j-critical-hit", () => {
  // B3J: Critical Hit (a natural 20 rolled by you returns it from your graveyard).
  const NAMES = ['Critical Hit', 'Loathsome Troll', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })
  const fresh = () => familyTable(cards) as any
  const d20 = (value: number) => vi.spyOn(Math, 'random').mockReturnValue((value - 1) / 20 + 0.001)

  describe('B3J Critical Hit', () => {
    it('target creature gains double strike until end of turn', () => {
      const game = fresh(); const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.run('Critical Hit', { targetCardId: 'bears' })
      expect(game.view(bears).keywords).toContain('Double strike')
    })
    it('a natural 20 you roll returns it from your graveyard to your hand', () => {
      const game = fresh(); game.put(1, 'Critical Hit', 'hit', 'graveyardCards'); game.put(1, 'Loathsome Troll', 'troll', 'graveyardCards')
      d20(20)
      game.act('troll')
      expect(game.zone(1, 'handCards')).toContain('hit')
    })
    it('a 19 does not, and an opponent\'s natural 20 does not', () => {
      const game = fresh(); game.put(1, 'Critical Hit', 'hit', 'graveyardCards'); game.put(1, 'Loathsome Troll', 'troll', 'graveyardCards')
      d20(19)
      game.act('troll')
      expect(game.zone(1, 'graveyardCards')).toContain('hit')
      const theirs = fresh(); theirs.put(1, 'Critical Hit', 'hit', 'graveyardCards'); theirs.put(2, 'Loathsome Troll', 'troll', 'graveyardCards')
      d20(20)
      theirs.state.prioritySeatId = 2; theirs.state.activeSeatId = 2
      theirs.act('troll', { seatId: 2 })
      expect(theirs.zone(1, 'graveyardCards')).toContain('hit')
    })
  })
})

describe("b3k-phase-out-effects", () => {
  // B3K: March of Swirling Mist and Out of Time.
  const NAMES = ['March of Swirling Mist', 'Out of Time', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Air Elemental', 'Llanowar Elves']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const phased = (game: any, seatId: number) => (game.seats[seatId - 1].phasedOutPermanentGroups ?? []).map((group: any) => group.id)

  describe('B3K March of Swirling Mist', () => {
    it('up to X (two) target creatures phase out; each blue card exiled from hand pays {2}', () => {
      const game = fresh(); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Grizzly Bears', 'bears')
      game.put(1, 'Air Elemental', 'u1', 'handCards'); game.put(1, 'Grizzly Bears', 'green', 'handCards')
      game.seats[0].manaCounters = { ...EMPTY, blue: 1 }
      // X = 2: {2}{U}; a green card can't be exiled for it.
      expect(game.castRaw(1, 'March of Swirling Mist', 'm1', { targetCardIds: ['giant', 'angel'] }, { xValue: 2, costs: { payments: [{ cardIds: ['green'] }] } }).ok).toBe(false)
      expect(game.castRaw(1, 'March of Swirling Mist', 'm2', { targetCardIds: ['giant', 'angel', 'bears'] }, { xValue: 2, costs: { payments: [{ cardIds: ['u1'] }] } }).ok).toBe(false)
      const cast = game.castRaw(1, 'March of Swirling Mist', 'm3', { targetCardIds: ['giant', 'angel'] }, { xValue: 2, costs: { payments: [{ cardIds: ['u1'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(phased(game, 2)).toEqual(['giant', 'angel'])
      expect(game.find('bears')).toBeTruthy()
      expect(game.zone(1, 'exileCards')).toContain('u1')
    })
  })

  describe('B3K Out of Time', () => {
    it('enters: untap all creatures and phase them out until it leaves; a time counter for each (three); vanishing sacrifices it and they return', () => {
      const game = fresh(); const bears = game.put(1, 'Grizzly Bears', 'bears'); bears.rotation = 90; game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Llanowar Elves', 'elves')
      game.enter('Out of Time', 'oot')
      game.drain()
      expect(game.find('bears')).toBeFalsy()
      expect(game.find('giant')).toBeFalsy()
      const oot = game.find('oot')
      expect(oot.timeCounters).toBe(3)
      // They don't phase in during their controllers' untap steps while it's on the battlefield.
      game.step('cleanup', 1); game.step('untap', 2); game.drain()
      expect(game.find('giant')).toBeFalsy()
      for (let turn = 0; turn < 3; turn += 1) { game.step('cleanup', 2); game.step('untap', 1); game.drain() }
      expect(game.find('oot')).toBeFalsy()
      expect(game.find('bears')).toBeTruthy()
      expect(game.find('bears').rotation).toBe(0)
      expect(game.find('giant')).toBeTruthy()
    })
    it('with no creatures it gets no time counters', () => {
      const game = fresh()
      game.enter('Out of Time', 'oot')
      game.drain()
      expect(game.find('oot')?.timeCounters ?? 0).toBe(0)
    })
  })
})

describe("b3l-katara-water-tribes-hope", () => {
  // B3L: Katara, Water Tribe's Hope (waterbend {X} as an activated cost).
  const NAMES = ["Katara, Water Tribe's Hope", 'Grizzly Bears', 'Ornithopter', 'Island', 'Hill Giant']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const spent = (game: any) => 120 - (Object.values(game.seats[0].manaCounters) as number[]).reduce((total, value) => total + value, 0)

  describe("B3L Katara, Water Tribe's Hope", () => {
    it('enters: a 1/1 white Ally; vigilance', () => {
      const game = fresh()
      const katara = game.enter("Katara, Water Tribe's Hope", 'katara')
      game.drain()
      expect(game.tokens(1, 'Ally')).toHaveLength(1)
      expect(game.view(katara).keywords).toContain('Vigilance')
    })
    it('waterbend {X} (X = 4, two helpers and {2}): creatures you control have base power and toughness 4/4 until end of turn', () => {
      const game = fresh(); game.put(1, "Katara, Water Tribe's Hope", 'katara'); const bears = game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Ornithopter', 'thopter')
      const theirs = game.put(2, 'Hill Giant', 'giant')
      const result = game.activate('katara', { xValue: 4, costPayments: [{ cardIds: ['bears', 'thopter'] }] })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(2)
      expect(game.find('bears').rotation).toBe(90)
      game.drain()
      expect(game.view(bears).power).toBe(4)
      expect(game.view(game.find('katara')).toughness).toBe(4)
      expect(game.view(theirs).power).toBe(3)
    })
    it("X can't be 0, more helpers than X are refused, and it can't be activated during an opponent's turn", () => {
      const game = fresh(); game.put(1, "Katara, Water Tribe's Hope", 'katara'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Ornithopter', 'thopter')
      expect(game.activate('katara', { xValue: 0 }).ok).toBe(false)
      expect(game.activate('katara', { xValue: 1, costPayments: [{ cardIds: ['bears', 'thopter'] }] }).ok).toBe(false)
      game.state.activeSeatId = 2
      expect(game.activate('katara', { xValue: 2 }).ok).toBe(false)
    })
  })
})

describe("b3m-journey-to-the-lost-city", () => {
  // B3M: Journey to the Lost City.
  const NAMES = ['Journey to the Lost City', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Shock', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })
  const fresh = () => familyTable(cards) as any
  const d20 = (value: number) => vi.spyOn(Math, 'random').mockReturnValue((value - 1) / 20 + 0.001)
  // The first name is the top card.
  const library = (game: any, names: string[]) => {
    game.seats[0].mainDeck = names.map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 })).reverse()
  }
  const upkeep = (game: any) => { game.step('cleanup', 2); game.step('untap', 1) }
  const counters = (card: any) => card?.plusOneCounters ?? 0

  describe('B3M Journey to the Lost City', () => {
    it('your upkeep: exile the top four; 1—9 you may put a land card from among them onto the battlefield', () => {
      const game = fresh(); game.put(1, 'Journey to the Lost City', 'journey')
      library(game, ['Forest', 'Grizzly Bears', 'Shock', 'Hill Giant', 'Island'])
      upkeep(game)
      d20(9)
      game.drain([['lib-0']])
      expect(game.find('lib-0')).toBeTruthy()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['lib-1', 'lib-2', 'lib-3']))
      expect(game.zone(1, 'mainDeck')).toEqual(['lib-4'])
    })
    it('10—19: a 2/2 Wolf with a +1/+1 counter for each creature card among them (two)', () => {
      const game = fresh(); game.put(1, 'Journey to the Lost City', 'journey')
      library(game, ['Forest', 'Grizzly Bears', 'Shock', 'Hill Giant'])
      upkeep(game)
      d20(15)
      game.drain()
      const wolf = game.tokens(1, 'Wolf')[0]
      expect(counters(wolf)).toBe(2)
      expect(game.view(wolf).power).toBe(4)
    })
    it('20: every permanent card exiled with it (from this and an earlier upkeep) enters, an instant stays, and it is sacrificed', () => {
      const game = fresh(); game.put(1, 'Journey to the Lost City', 'journey')
      library(game, ['Forest', 'Grizzly Bears', 'Shock', 'Hill Giant', 'Island', 'Grizzly Bears', 'Shock', 'Shock'])
      upkeep(game)
      d20(15)
      game.drain()
      vi.restoreAllMocks()
      upkeep(game)
      d20(20)
      game.drain()
      for (const id of ['lib-0', 'lib-1', 'lib-3', 'lib-4', 'lib-5']) expect(game.find(id)).toBeTruthy()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['lib-2', 'lib-6', 'lib-7']))
      expect(game.find('journey')).toBeFalsy()
      expect(game.zone(1, 'graveyardCards')).toContain('journey')
    })
  })
})

describe("b3n-eelectrocute", () => {
  const castSpell = __imp_castSpell_1
  // B3N: Eelectrocute (cast from your graveyard as long as you've rolled a 6 this turn).
  const NAMES = ['Eelectrocute', 'Monoxa, Midway Manager', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })
  const fresh = () => familyTable(cards) as any
  // A d6 showing `value`.
  const d6 = (value: number) => vi.spyOn(Math, 'random').mockReturnValue((value - 1) / 6 + 0.001)
  const castFromGraveyard = (game: any, targets: any) => {
    game.mana()
    const card = game.seats[0].graveyardCards.find((item: any) => item.id === 'eel')
    game.state.prioritySeatId = 1
    return castSpell(game.seats, game.state, 1, 'eel', getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
  }

  describe('B3N Eelectrocute', () => {
    it('deals 2 damage to any target (a player too)', () => {
      const game = fresh(); game.put(2, 'Grizzly Bears', 'bears')
      game.run('Eelectrocute', { targetCardId: 'bears' })
      expect(game.find('bears')).toBeFalsy()
      game.run('Eelectrocute', { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(18)
    })
    it('after you rolled a 6 this turn it can be cast from your graveyard, and is then exiled', () => {
      const game = fresh(); game.put(1, 'Monoxa, Midway Manager', 'monoxa'); game.put(1, 'Eelectrocute', 'eel', 'graveyardCards')
      expect(castFromGraveyard(game, { targetSeatId: 2 }).ok).toBe(false)
      d6(6)
      game.act('monoxa')
      vi.restoreAllMocks()
      const cast = castFromGraveyard(game, { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.zone(1, 'exileCards')).toContain('eel')
    })
    it('a 5 is not enough, and a 6 rolled on an earlier turn does not count', () => {
      const game = fresh(); game.put(1, 'Monoxa, Midway Manager', 'monoxa'); game.put(1, 'Eelectrocute', 'eel', 'graveyardCards')
      d6(5)
      game.act('monoxa')
      expect(castFromGraveyard(game, { targetSeatId: 2 }).ok).toBe(false)
      d6(6)
      game.act('monoxa')
      game.state.turnNumber += 1
      expect(castFromGraveyard(game, { targetSeatId: 2 }).ok).toBe(false)
    })
  })
})

describe("b3o-farideh-devils-chosen", () => {
  // B3O: Farideh, Devil's Chosen.
  const NAMES = ["Farideh, Devil's Chosen", 'Loathsome Troll', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })
  const fresh = () => familyTable(cards) as any
  const d20 = (value: number) => vi.spyOn(Math, 'random').mockReturnValue((value - 1) / 20 + 0.001)

  describe("B3O Farideh, Devil's Chosen", () => {
    it('whenever you roll a die: flying and menace until end of turn; a 10 or higher also draws a card', () => {
      const game = fresh(); const farideh = game.put(1, "Farideh, Devil's Chosen", 'farideh'); game.put(1, 'Loathsome Troll', 'troll', 'graveyardCards')
      const hand = game.zone(1, 'handCards').length
      d20(10)
      game.act('troll')
      expect(game.view(farideh).keywords).toEqual(expect.arrayContaining(['Flying', 'Menace']))
      expect(game.zone(1, 'handCards').length).toBe(hand + 2)
    })
    it('a 9: flying and menace, no card', () => {
      const game = fresh(); const farideh = game.put(1, "Farideh, Devil's Chosen", 'farideh'); game.put(1, 'Loathsome Troll', 'troll', 'graveyardCards')
      d20(9)
      game.act('troll')
      expect(game.view(farideh).keywords).toEqual(expect.arrayContaining(['Flying', 'Menace']))
      expect(game.zone(1, 'handCards')).toEqual([])
    })
    it("an opponent's roll does not trigger it", () => {
      const game = fresh(); const farideh = game.put(1, "Farideh, Devil's Chosen", 'farideh'); game.put(2, 'Loathsome Troll', 'troll', 'graveyardCards')
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      d20(15)
      game.act('troll', { seatId: 2 })
      expect(game.view(farideh).keywords).not.toContain('Flying')
    })
  })
})

describe("b3p-song-of-inspiration", () => {
  // B3P: Song of Inspiration.
  const NAMES = ['Song of Inspiration', 'Hill Giant', 'Serra Angel', 'Grizzly Bears', 'Divination', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  afterEach(() => { vi.restoreAllMocks() })
  const fresh = () => familyTable(cards) as any
  const d20 = (value: number) => vi.spyOn(Math, 'random').mockReturnValue((value - 1) / 20 + 0.001)
  const graveyard = (game: any) => { game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, 'Serra Angel', 'angel', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards') }

  describe('B3P Song of Inspiration', () => {
    it('two targets (mana value 4 + 5 = 9): 6 + 9 = 15: both return and you gain 9 life', () => {
      const game = fresh(); graveyard(game)
      d20(6)
      game.run('Song of Inspiration', { targetCardIds: ['giant', 'angel'] })
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['giant', 'angel']))
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      expect(game.seats[0].lifeTotal).toBe(29)
    })
    it('5 + 9 = 14: they return, no life', () => {
      const game = fresh(); graveyard(game)
      d20(5)
      game.run('Song of Inspiration', { targetCardIds: ['giant', 'angel'] })
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['giant', 'angel']))
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('an instant card is not a legal target; no targets: nothing returns', () => {
      const game = fresh(); game.put(1, 'Divination', 'div', 'graveyardCards')
      expect(game.cast('Song of Inspiration', { targetCardIds: ['div'] }).ok).toBe(false)
      d20(20)
      game.run('Song of Inspiration', { targetCardIds: [] })
      expect(game.zone(1, 'graveyardCards')).toContain('div')
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })
})

describe("b3q-foggy-swamp-visions", () => {
  // B3Q: Foggy Swamp Visions.
  const NAMES = ['Foggy Swamp Visions', 'Hill Giant', 'Serra Angel', 'Grizzly Bears', 'Divination', 'Ornithopter', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const fresh = () => familyTable(cards) as any
  const spent = (game: any) => 120 - (Object.values(game.seats[0].manaCounters) as number[]).reduce((total, value) => total + value, 0)

  describe('B3Q Foggy Swamp Visions', () => {
    it('waterbend {X} (X = 2, one helper): exile two creature cards from graveyards, a token copy of each, sacrificed at your next end step', () => {
      const game = fresh(); game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Serra Angel', 'angel', 'graveyardCards'); game.put(1, 'Ornithopter', 'helper')
      game.run('Foggy Swamp Visions', { targetCardIds: ['giant', 'angel'] }, { xValue: 2, costs: { payments: [{ cardIds: ['helper'] }] } })
      // {1}{B}{B} and {1} of the waterbend {2}.
      expect(spent(game)).toBe(4)
      expect(game.zone(1, 'exileCards')).toContain('giant')
      expect(game.zone(2, 'exileCards')).toContain('angel')
      const copies = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
      expect(copies.map((card: any) => card.name).sort()).toEqual(['Hill Giant', 'Serra Angel'])
      game.step('postcombatMain')
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toEqual([])
    })
    it('exactly X targets, and a noncreature card is not a legal target', () => {
      const game = fresh(); game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, 'Divination', 'div', 'graveyardCards')
      expect(game.cast('Foggy Swamp Visions', { targetCardIds: ['div'] }, { xValue: 1 }).ok).toBe(false)
      expect(game.cast('Foggy Swamp Visions', { targetCardIds: ['giant'] }, { xValue: 2 }).ok).toBe(false)
    })
  })
})
