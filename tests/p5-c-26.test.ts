// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateLandAbility, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { table as makeTable, table } from './support/c3-table'
import { spellFixtureTable as c7Table } from './support/table-helpers'
import { attack, drain as combatDrain, dealCombatDamage, finishBlocks, ready } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c36f-authored-creatures-steps-casts", () => {
  // C36F: authored creatures that copy a triggered ability or draw from a combat step, played through the rules engine.
  const NAMES = ['Quagnoth', 'Mind Rot', 'Riders of the Mark', 'Kianne, Corrupted Memory', 'Divination', 'The Mechanist, Aerial Artisan', 'Sol Ring', 'Nimble Trapfinder', 'Alabaster Host Sanctifier', 'Ashenmoor Gouger', 'Azure Mage', 'Ran and Shaw', 'Shivan Dragon', 'Mister Fantastic', 'Arcbound Overseer', 'Grizzly Bears', 'Lightning Bolt', 'Island', 'Mountain']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function settle(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const next = queue.shift()
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        game.answer(choice.chooserSeatId, next ?? { value: options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const counters = (card: any, type: string) => getCounterAmount(card, type)
  const copyAbility = (game: any, stackObjectId: string, seatId = 1) => {
    const args: any[] = [game.seats, game.state, seatId, 'fantastic', 0]
    args[15] = stackObjectId
    return (activateLandAbility as any)(...args)
  }

  describe('C36F Mister Fantastic', () => {
    it('draws at the beginning of combat on your turn only if you cast a noncreature spell this turn', () => {
      const game = table(cards)
      game.put(1, 'Mister Fantastic', 'fantastic')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      settle(game)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      settle(game)
      game.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      settle(game)
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('copies a triggered ability you control twice for {R}{G}{W}{U} and {T}', () => {
      const game = table(cards)
      game.put(1, 'Mister Fantastic', 'fantastic')
      game.put(1, 'Arcbound Overseer', 'overseer').plusOneCounters = 6
      game.trigger([{ type: 'upkeep-begins', cardId: 'overseer', seatId: 1 }])
      expect(game.state.stack.length).toBe(1)
      const triggerId = game.state.stack[0].id
      const result = copyAbility(game, triggerId)
      expect(result.ok, result.error).toBe(true)
      expect(game.onBattlefield(1, 'fantastic').rotation).toBe(90)
      settle(game)
      expect(counters(game.onBattlefield(1, 'overseer'), '+1/+1')).toBe(9)
    })

    it('refuses a triggered ability an opponent controls, a spell, and a tapped Mister Fantastic', () => {
      const game = table(cards)
      const fantastic = game.put(1, 'Mister Fantastic', 'fantastic')
      game.put(2, 'Arcbound Overseer', 'theirs').plusOneCounters = 6
      game.trigger([{ type: 'upkeep-begins', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack.length).toBe(1)
      expect(copyAbility(game, game.state.stack[0].id).ok).toBe(false)
      const mine = table(cards)
      const tapped = mine.put(1, 'Mister Fantastic', 'fantastic')
      mine.put(1, 'Arcbound Overseer', 'overseer').plusOneCounters = 6
      mine.trigger([{ type: 'upkeep-begins', cardId: 'overseer', seatId: 1 }])
      tapped.rotation = 90
      expect(copyAbility(mine, mine.state.stack[0].id).ok).toBe(false)
      tapped.rotation = 0
      expect(fantastic.rotation).toBe(0)
      expect(mine.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      const boltId = mine.state.stack[mine.state.stack.length - 1].id
      expect(copyAbility(mine, boltId).ok).toBe(false)
    })
  })

  describe('C36F Ran and Shaw', () => {
    const graveyard = (game: any, names: string[]) => names.forEach((name, index) => game.put(1, name, `grave-${index}`, 'graveyardCards'))
    const copies = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Ran and Shaw')

    it('makes a nonlegendary token copy when cast with three or more Dragon cards in your graveyard', () => {
      const game = table(cards)
      graveyard(game, ['Shivan Dragon', 'Shivan Dragon', 'Shivan Dragon'])
      expect(game.cast(1, 'Ran and Shaw', 'ran').ok).toBe(true)
      settle(game)
      const all = copies(game)
      expect(all.length).toBe(2)
      const token = all.find((card: any) => card.id !== 'ran')
      expect(token.isToken).toBe(true)
      expect(game.view(token).typeLine).not.toContain('Legendary')
      expect(game.view(game.onBattlefield(1, 'ran')).typeLine).toContain('Legendary')
    })

    it('makes no copy with only two Dragon cards, or when it was not cast', () => {
      const two = table(cards)
      graveyard(two, ['Shivan Dragon', 'Shivan Dragon', 'Grizzly Bears'])
      expect(two.cast(1, 'Ran and Shaw', 'ran').ok).toBe(true)
      settle(two)
      expect(copies(two).length).toBe(1)
      const put = table(cards)
      graveyard(put, ['Shivan Dragon', 'Shivan Dragon', 'Shivan Dragon'])
      put.put(1, 'Ran and Shaw', 'ran')
      put.trigger([{ type: 'permanent-entered', cardId: 'ran', seatId: 1 }])
      expect(put.state.stack.length).toBe(0)
    })

    it('gives Dragons you control +2/+0 for {3}{R}, not other creatures or an opponent\'s Dragons', () => {
      const game = table(cards)
      game.put(1, 'Ran and Shaw', 'ran')
      game.put(1, 'Shivan Dragon', 'mine')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Shivan Dragon', 'theirs')
      const result = game.activate('ran', { index: 0 })
      expect(result.ok, result.error).toBe(true)
      settle(game)
      const dragon = Number(cards.get('Shivan Dragon').power)
      expect(game.view(game.onBattlefield(1, 'mine')).power).toBe(dragon + 2)
      expect(game.view(game.onBattlefield(1, 'ran')).power).toBe(Number(cards.get('Ran and Shaw').power) + 2)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(Number(cards.get('Grizzly Bears').power))
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(dragon)
    })
  })

  describe('C36F Nimble Trapfinder', () => {
    it('can\'t be blocked once another Cleric, Rogue, Warrior or Wizard entered under your control this turn', () => {
      const game = table(cards)
      game.put(1, 'Nimble Trapfinder', 'trapfinder')
      expect(game.view(game.onBattlefield(1, 'trapfinder')).keywords ?? []).not.toContain('Can\'t be blocked')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      settle(game)
      expect(game.view(game.onBattlefield(1, 'trapfinder')).keywords ?? []).not.toContain('Can\'t be blocked')
      expect(game.cast(1, 'Azure Mage', 'mage').ok).toBe(true)
      settle(game)
      expect(game.view(game.onBattlefield(1, 'trapfinder')).keywords).toContain('Can\'t be blocked')
    })

    it('does not count itself or an opponent\'s party creature', () => {
      const itself = table(cards)
      expect(itself.cast(1, 'Nimble Trapfinder', 'trapfinder').ok).toBe(true)
      settle(itself)
      expect(itself.view(itself.onBattlefield(1, 'trapfinder')).keywords ?? []).not.toContain('Can\'t be blocked')
      const theirs = table(cards)
      theirs.put(1, 'Nimble Trapfinder', 'trapfinder')
      theirs.state.activeSeatId = 2
      theirs.state.prioritySeatId = 2
      expect(theirs.cast(2, 'Azure Mage', 'mage').ok).toBe(true)
      settle(theirs)
      expect(theirs.view(theirs.onBattlefield(1, 'trapfinder')).keywords ?? []).not.toContain('Can\'t be blocked')
    })

    it('with a full party at the beginning of combat, your creatures draw a card on combat damage to a player until end of turn', () => {
      const game = table(cards)
      game.put(1, 'Nimble Trapfinder', 'trapfinder')
      game.put(1, 'Alabaster Host Sanctifier', 'cleric')
      game.put(1, 'Ashenmoor Gouger', 'warrior')
      game.put(1, 'Azure Mage', 'wizard')
      ready(game, 'trapfinder')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack.length).toBe(1)
      settle(game)
      attack(game, 'trapfinder')
      finishBlocks(game)
      dealCombatDamage(game)
      combatDrain(game)
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('does nothing at the beginning of combat without a full party', () => {
      const game = table(cards)
      game.put(1, 'Nimble Trapfinder', 'trapfinder')
      game.put(1, 'Alabaster Host Sanctifier', 'cleric')
      game.put(1, 'Azure Mage', 'wizard')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('C36F The Mechanist, Aerial Artisan', () => {
    it('makes a Clue per noncreature spell and turns an artifact token you control into a 3/1 flying Construct', () => {
      const game = table(cards)
      game.put(1, 'The Mechanist, Aerial Artisan', 'mech')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      settle(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue').length).toBe(0)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      settle(game)
      const [clue] = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')
      expect(clue).toBeTruthy()
      const result = game.activate('mech', { targetCardId: clue.id })
      expect(result.ok, result.error).toBe(true)
      settle(game)
      const view = game.view(clue)
      expect([view.power, view.toughness]).toEqual([3, 1])
      expect(view.keywords).toContain('Flying')
      expect(view.typeLine).toContain('Creature')
      expect(view.typeLine).toContain('Construct')
    })

    it('refuses a nontoken artifact, an opponent\'s artifact token and a creature that is not an artifact', () => {
      const game = table(cards)
      game.put(1, 'The Mechanist, Aerial Artisan', 'mech')
      const ring = game.put(1, 'Sol Ring', 'ring')
      const theirs = game.put(2, 'Sol Ring', 'theirs')
      theirs.isToken = true
      const mine = game.put(1, 'Sol Ring', 'mine')
      mine.isToken = true
      game.put(1, 'Grizzly Bears', 'bears').isToken = true
      for (const id of ['ring', 'theirs', 'bears']) expect(game.activate('mech', { targetCardId: id }).ok, id).toBe(false)
      expect(ring.rotation ?? 0).toBe(0)
      expect(game.activate('mech', { targetCardId: 'mine' }).ok).toBe(true)
    })
  })

  describe('C36F Kianne, Corrupted Memory', () => {
    const instantSpeed = (game: any) => { game.state.step = 'declareAttackers'; game.state.activeSeatId = 2; game.state.prioritySeatId = 1 }

    it('lets you cast noncreature spells as though they had flash while its power is even, creature spells while it is odd', () => {
      const game = table(cards)
      const kianne = game.put(1, 'Kianne, Corrupted Memory', 'kianne')
      const power = Number(cards.get('Kianne, Corrupted Memory').power)
      const evenNow = () => game.view(kianne).power % 2 === 0
      // Make the power even for this part.
      if (!evenNow()) kianne.plusOneCounters = 1
      expect(evenNow()).toBe(true)
      instantSpeed(game)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(true)
      settle(game)
      const odd = table(cards)
      const other = odd.put(1, 'Kianne, Corrupted Memory', 'kianne')
      if (odd.view(other).power % 2 === 0) other.plusOneCounters = 1
      expect(odd.view(other).power % 2).toBe(1)
      instantSpeed(odd)
      expect(odd.cast(1, 'Sol Ring', 'ring').ok).toBe(false)
      expect(odd.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      expect(power).toBeGreaterThanOrEqual(0)
    })

    it('gets a +1/+1 counter for each card you draw, and not for an opponent\'s draw', () => {
      const game = table(cards)
      game.put(1, 'Kianne, Corrupted Memory', 'kianne')
      expect(game.cast(1, 'Divination', 'divination').ok).toBe(true)
      settle(game)
      expect(game.seats[0].handCards.length).toBe(2)
      expect(game.onBattlefield(1, 'kianne').plusOneCounters).toBe(2)
      const theirs = table(cards)
      theirs.put(1, 'Kianne, Corrupted Memory', 'kianne')
      theirs.state.activeSeatId = 2
      theirs.state.prioritySeatId = 2
      expect(theirs.cast(2, 'Divination', 'divination').ok).toBe(true)
      settle(theirs)
      expect(theirs.onBattlefield(1, 'kianne').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('C36F Riders of the Mark', () => {
    const endStep = (game: any) => game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    const humans = (game: any) => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Human Soldier')

    it('costs {1} less for each Human you control', () => {
      const game = table(cards)
      game.put(1, 'Azure Mage', 'one')
      game.put(1, 'Azure Mage', 'two')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 4 }
      const cast = game.cast(1, 'Riders of the Mark', 'riders')
      expect(cast.ok, cast.error).toBe(true)
      const poor = table(cards)
      poor.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 4 }
      expect(poor.cast(1, 'Riders of the Mark', 'riders').ok).toBe(false)
    })

    it('returns to your hand at the end step after attacking and makes Human Soldiers equal to its toughness', () => {
      const game = table(cards)
      game.put(1, 'Riders of the Mark', 'riders')
      ready(game, 'riders')
      attack(game, 'riders')
      finishBlocks(game)
      dealCombatDamage(game)
      combatDrain(game)
      const toughness = game.view(game.onBattlefield(1, 'riders')).toughness
      endStep(game)
      settle(game)
      expect(game.onBattlefield(1, 'riders')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toContain('riders')
      expect(humans(game).length).toBe(toughness)
      expect(toughness).toBeGreaterThan(0)
    })

    it('does nothing when it did not attack this turn, or at an opponent\'s end step', () => {
      const game = table(cards)
      game.put(1, 'Riders of the Mark', 'riders')
      endStep(game)
      expect(game.state.stack.length).toBe(0)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      expect(game.onBattlefield(1, 'riders')).toBeTruthy()
    })
  })

  describe('C36F Quagnoth', () => {
    it('returns to your hand when a spell an opponent controls makes you discard it', () => {
      const game = table(cards)
      game.put(1, 'Quagnoth', 'quagnoth', 'handCards')
      game.put(1, 'Island', 'other', 'handCards')
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      expect(game.cast(2, 'Mind Rot', 'rot', { targetSeatId: 1 }).ok).toBe(true)
      game.resolve()
      // The server queues the triggers of the events a choice makes; the table's answer helper returns them.
      for (const id of ['quagnoth', 'other']) {
        const answered = game.answer(1, { value: id })
        game.trigger(answered.events ?? [])
      }
      settle(game)
      expect(game.ids(game.seats[0].handCards)).toEqual(['quagnoth'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['other'])
    })

    it('stays in the graveyard when you make yourself discard it', () => {
      const game = table(cards)
      game.put(1, 'Quagnoth', 'quagnoth', 'handCards')
      game.put(1, 'Island', 'other', 'handCards')
      expect(game.cast(1, 'Mind Rot', 'rot', { targetSeatId: 1 }).ok).toBe(true)
      game.resolve()
      for (const id of ['quagnoth', 'other']) {
        const answered = game.answer(1, { value: id })
        game.trigger(answered.events ?? [])
      }
      settle(game)
      expect(game.ids(game.seats[0].handCards)).toEqual([])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('quagnoth')
    })
  })
})

describe("c37b-authored-spells-counts", () => {
  // C37B: authored instants and sorceries (spellAbility): sacrificed power, excess damage, rebound, looks at the library, delirium, alternative cost, flash cost and tempting offer.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Rite of Consumption', 'Windswift Slice', 'Recurring Insight', 'Vengeful Rebirth', 'Accumulate Wisdom', 'See the Truth', 'Demonic Counsel',
      'Din of the Fireherd', 'Lavaball Trap', 'Chain Assassination', 'Flames of the Blood Hand', "Twilight's Call", 'Tempt with Immortality', 'Searing Barb',
      'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Jace Beleren', 'Forest', 'Island', 'Mountain', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring', 'Lightning Bolt', 'Shock',
      'Abyssal Specter', 'Abyssal Persecutor', 'Divination', 'Lorescale Coatl', 'Aven Windreader'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const ok = (result: any) => expect(result.ok, result.error).toBe(true)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const tokens = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const flashback = (game: any, name: string, targets: Record<string, unknown> = {}, options: Record<string, unknown> = {}) => {
    const card = { ...structuredClone(cards.get(name)), id: `${name}-gy`, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0 }
    game.seats[0].graveyardCards.push(card)
    if (options.granted) card.graveyardFlashbackGrant = { grantedAtTurnNumber: game.state.turnNumber }
    return castSpell(game.seats, game.state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard' }) as any
  }

  describe('C37B damage and sacrifice', () => {
    it('Rite of Consumption sacrifices a creature, damages a player or planeswalker by its power and gains that much life', () => {
      const player = table()
      ok(player.cast('Rite of Consumption', { targetSeatId: 2 }, { costs: { payments: [{ cardIds: ['giant-1'] }] } }))
      player.resolve()
      expect(player.ids(1)).not.toContain('giant-1')
      expect(player.seats[1].lifeTotal).toBe(17)
      expect(player.seats[0].lifeTotal).toBe(23)
      const walker = table()
      permanent(walker, 'jace-2').numberCounter = 3
      ok(walker.cast('Rite of Consumption', { targetCardId: 'jace-2' }, { costs: { payments: [{ cardIds: ['bears-1'] }] } }))
      walker.resolve()
      expect(permanent(walker, 'jace-2').numberCounter).toBe(1)
      expect(walker.seats[0].lifeTotal).toBe(22)
      expect(table().cast('Rite of Consumption', { targetSeatId: 2 }, { costs: { payments: [{ cardIds: ['forest-1'] }] } }).ok).toBe(false)
      expect(table().cast('Rite of Consumption', { targetCardId: 'bears-2' }, { costs: { payments: [{ cardIds: ['giant-1'] }] } }).ok).toBe(false)
    })

    it('Windswift Slice makes an Elf Warrior for each point of excess damage', () => {
      const wurm = table((copy, seats) => seats[0].battlefieldCards.push(copy('Craw Wurm', 'wurm-1', 1)))
      ok(wurm.cast('Windswift Slice', { targetCardId: 'wurm-1', secondTargetCardId: 'bears-2' }))
      wurm.resolve()
      expect(wurm.ids(2)).not.toContain('bears-2')
      expect(tokens(wurm, 1, 'Elf Warrior')).toHaveLength(4)
      const exact = table()
      ok(exact.cast('Windswift Slice', { targetCardId: 'bears-1', secondTargetCardId: 'bears-2' }))
      exact.resolve()
      expect(tokens(exact, 1, 'Elf Warrior')).toHaveLength(0)
      const none = table()
      ok(none.cast('Windswift Slice', { targetCardId: 'bears-1', secondTargetCardId: 'giant-2' }))
      none.resolve()
      expect(none.ids(2)).toContain('giant-2')
      expect(tokens(none, 1, 'Elf Warrior')).toHaveLength(0)
      expect(table().cast('Windswift Slice', { targetCardId: 'bears-1', secondTargetCardId: 'giant-1' }).ok).toBe(false)
    })

    it('Flames of the Blood Hand deals 4 damage to a player or planeswalker and stops that player gaining life this turn', () => {
      const player = table()
      ok(player.cast('Flames of the Blood Hand', { targetSeatId: 2 }))
      player.resolve()
      expect(player.seats[1].lifeTotal).toBe(16)
      expect(player.state.playerEffects?.some((effect: any) => effect.kind === 'cantGainLife' && effect.seatId === 2)).toBe(true)
      expect(player.state.playerEffects?.some((effect: any) => effect.kind === 'cantGainLife' && effect.seatId === 1)).toBeFalsy()
      const walker = table()
      permanent(walker, 'jace-2').numberCounter = 3
      ok(walker.cast('Flames of the Blood Hand', { targetCardId: 'jace-2' }))
      walker.resolve()
      expect(walker.ids(2)).not.toContain('jace-2')
      expect(walker.seats[1].lifeTotal).toBe(20)
      expect(walker.state.playerEffects?.some((effect: any) => effect.kind === 'cantGainLife' && effect.seatId === 2)).toBe(true)
      expect(table().cast('Flames of the Blood Hand', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Searing Barb damages any target, stops a damaged creature from blocking and incubates 1', () => {
      const creature = table()
      ok(creature.cast('Searing Barb', { targetCardId: 'giant-2' }))
      creature.resolve()
      const characteristics = deriveCardCharacteristics(permanent(creature, 'giant-2'), creature.state.continuousEffects, creature.seats, creature.state)
      expect(characteristics.keywords).toContain("Can't block")
      const incubator = tokens(creature, 1, 'Incubator')
      expect(incubator).toHaveLength(1)
      expect(incubator[0].plusOneCounters).toBe(1)
      const player = table()
      ok(player.cast('Searing Barb', { targetSeatId: 2 }))
      player.resolve()
      expect(player.seats[1].lifeTotal).toBe(18)
      expect(tokens(player, 1, 'Incubator')).toHaveLength(1)
      const walker = table()
      permanent(walker, 'jace-2').numberCounter = 3
      ok(walker.cast('Searing Barb', { targetCardId: 'jace-2' }))
      walker.resolve()
      expect(permanent(walker, 'jace-2').numberCounter).toBe(1)
    })

    it('Chain Assassination destroys a creature and draws only if another creature died this turn', () => {
      const decks = (copy: any, seats: any[]) => { seats[0].mainDeck.push(copy('Island', 'draw-1', 1)) }
      const lone = table(decks)
      ok(lone.cast('Chain Assassination', { targetCardId: 'giant-2' }))
      lone.resolve()
      expect(lone.ids(2)).not.toContain('giant-2')
      expect(lone.ids(1, 'handCards')).toEqual([])
      const second = table(decks)
      ok(second.cast('Shock', { targetCardId: 'bears-2' }))
      second.resolve()
      ok(second.cast('Chain Assassination', { targetCardId: 'giant-2' }))
      second.resolve()
      expect(second.ids(1, 'handCards')).toEqual(['draw-1'])
      expect(table(decks).cast('Chain Assassination', { targetCardId: 'ring-2' }).ok).toBe(false)
    })

    it('Lavaball Trap destroys two lands and damages every creature, for {3}{R}{R} after two opponent lands entered', () => {
      const lands = (copy: any, seats: any[]) => { seats[1].battlefieldCards.push(copy('Forest', 'forest-2b', 2)); seats[0].battlefieldCards.push(copy('Craw Wurm', 'wurm-1', 1, { toughness: '6' })) }
      const game = table(lands)
      ok(game.cast('Lavaball Trap', { targetCardIds: ['forest-2', 'forest-2b'] }))
      game.resolve()
      expect(game.ids(2)).not.toContain('forest-2')
      expect(game.ids(2)).not.toContain('forest-2b')
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(1)).not.toContain('giant-1')
      expect(game.ids(1)).toContain('wurm-1')
      expect(permanent(game, 'wurm-1').damageMarked).toBe(4)
      expect(game.ids(2)).not.toContain('bears-2')
      expect(table(lands).cast('Lavaball Trap', { targetCardIds: ['forest-2'] }).ok).toBe(false)
      const none = table(lands)
      none.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      expect(none.cast('Lavaball Trap', { targetCardIds: ['forest-2', 'forest-2b'] }, { costs: { alternative: 0 } }).ok).toBe(false)
      const one = table(lands)
      one.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      one.state.turnHistory = { turnNumber: one.state.turnNumber, entries: [{ event: 'entered', seatId: 2, cardId: 'e1', name: 'Forest', typeLine: 'Basic Land — Forest' }] }
      expect(one.cast('Lavaball Trap', { targetCardIds: ['forest-2', 'forest-2b'] }, { costs: { alternative: 0 } }).ok).toBe(false)
      const cheap = table(lands)
      cheap.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      cheap.state.turnHistory = { turnNumber: cheap.state.turnNumber, entries: [
        { event: 'entered', seatId: 2, cardId: 'e1', name: 'Forest', typeLine: 'Basic Land — Forest' }, { event: 'entered', seatId: 2, cardId: 'e2', name: 'Forest', typeLine: 'Basic Land — Forest' }] }
      const cast = cheap.cast('Lavaball Trap', { targetCardIds: ['forest-2', 'forest-2b'] }, { costs: { alternative: 0 } })
      expect(cast.ok, cast.error).toBe(true)
    })

    it("Twilight's Call returns every creature card from every graveyard to the battlefield and has a flash cost of {2}", () => {
      const graves = (copy: any, seats: any[]) => {
        seats[0].graveyardCards.push(copy('Grizzly Bears', 'gy-bears-1', 1), copy('Swamp', 'gy-swamp-1', 1))
        seats[1].graveyardCards.push(copy('Hill Giant', 'gy-giant-2', 2))
      }
      const game = table(graves)
      ok(game.cast("Twilight's Call"))
      game.resolve()
      expect(game.ids(1)).toContain('gy-bears-1')
      expect(game.ids(1)).not.toContain('gy-swamp-1')
      expect(game.ids(2)).toContain('gy-giant-2')
      expect(game.ids(1, 'graveyardCards')).toContain('gy-swamp-1')
      expect(getCardSpellDefinition(game.copy("Twilight's Call", 'x', 1))?.flashCost).toEqual({ generic: 2 })
    })

    it('Din of the Fireherd makes a 5/5 Elemental and the opponent sacrifices a creature per black and a land per red creature you control', () => {
      const colored = (copy: any, seats: any[]) => {
        seats[0].battlefieldCards.push(copy('Abyssal Specter', 'specter-1', 1))
        seats[1].battlefieldCards.push(copy('Forest', 'forest-2b', 2), copy('Forest', 'forest-2c', 2))
      }
      const game = table(colored)
      ok(game.cast('Din of the Fireherd', { targetSeatId: 2 }, { hybridManaPayments: ['black', 'black', 'red'] }))
      game.resolve(['forest-2,forest-2b'])
      expect(tokens(game, 1, 'Elemental')).toHaveLength(1)
      // Black creatures you control: Abyssal Specter and the Elemental (2); red creatures: Hill Giant and the Elemental (2).
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).not.toContain('forest-2')
      expect(game.ids(2)).not.toContain('forest-2b')
      expect(game.ids(2)).toContain('forest-2c')
      expect(game.ids(1)).toContain('giant-1')
      expect(table(colored).cast('Din of the Fireherd', { targetSeatId: 1 }, { hybridManaPayments: ['black', 'black', 'red'] }).ok).toBe(false)
    })
  })

  describe('C37B libraries and graveyard', () => {
    it('Recurring Insight draws as many cards as the target opponent has in hand and has rebound', () => {
      const decks = (copy: any, seats: any[]) => {
        seats[0].mainDeck.push(copy('Island', 'x1', 1), copy('Island', 'x2', 1), copy('Island', 'x3', 1))
        seats[1].handCards.push(copy('Island', 'h1', 2), copy('Island', 'h2', 2))
      }
      const game = table(decks)
      ok(game.cast('Recurring Insight', { targetSeatId: 2 }))
      game.resolve()
      expect(game.ids(1, 'handCards')).toHaveLength(2)
      expect(game.ids(1, 'exileCards')).toEqual(['Recurring Insight-card'])
      const empty = table(decks)
      empty.seats[1].handCards = []
      ok(empty.cast('Recurring Insight', { targetSeatId: 2 }))
      empty.resolve()
      expect(empty.ids(1, 'handCards')).toHaveLength(0)
      expect(table().cast('Recurring Insight', { targetSeatId: 1 }).ok).toBe(false)
    })

    it('Vengeful Rebirth returns a card, damages for a nonland card\'s mana value and exiles itself', () => {
      const graves = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Hill Giant', 'gy-giant', 1), copy('Forest', 'gy-forest', 1))
      const nonland = table(graves)
      ok(nonland.cast('Vengeful Rebirth', { targetCardId: 'gy-giant', secondTargetSeatId: 2 }))
      nonland.resolve()
      expect(nonland.ids(1, 'handCards')).toEqual(['gy-giant'])
      expect(nonland.seats[1].lifeTotal).toBe(16)
      expect(nonland.ids(1, 'exileCards')).toEqual(['Vengeful Rebirth-card'])
      const land = table(graves)
      ok(land.cast('Vengeful Rebirth', { targetCardId: 'gy-forest', secondTargetSeatId: 2 }))
      land.resolve()
      expect(land.ids(1, 'handCards')).toEqual(['gy-forest'])
      expect(land.seats[1].lifeTotal).toBe(20)
      const creature = table(graves)
      ok(creature.cast('Vengeful Rebirth', { targetCardId: 'gy-giant', secondTargetCardId: 'giant-2' }))
      creature.resolve()
      expect(creature.ids(2)).not.toContain('giant-2')
      expect(creature.seats[1].lifeTotal).toBe(20)
      expect(table(graves).cast('Vengeful Rebirth', { targetCardId: 'grave-2', secondTargetSeatId: 2 }).ok).toBe(false)
    })

    it('Accumulate Wisdom takes one of three cards, or all three with three Lessons in the graveyard', () => {
      const decks = (copy: any, seats: any[]) => { seats[0].mainDeck = [copy('Island', 'd1', 1), copy('Forest', 'd2', 1), copy('Mountain', 'd3', 1), copy('Swamp', 'd4', 1)] }
      const one = table(decks)
      ok(one.cast('Accumulate Wisdom'))
      one.resolve(['d3'])
      expect(one.ids(1, 'handCards')).toEqual(['d3'])
      expect(one.seats[0].mainDeck.length).toBe(3)
      expect(one.seats[0].mainDeck.slice(0, 2).map((card: any) => card.id).sort()).toEqual(['d2', 'd4'])
      expect(one.seats[0].mainDeck[2].id).toBe('d1')
      const lessons = (copy: any, seats: any[]) => {
        decks(copy, seats)
        seats[0].graveyardCards.push(...['l1', 'l2', 'l3'].map((id) => ({ ...copy('Divination', id, 1), type_line: 'Instant — Lesson' })))
      }
      const all = table(lessons)
      ok(all.cast('Accumulate Wisdom'))
      all.resolve()
      expect(all.ids(1, 'handCards')).toEqual(['d2', 'd3', 'd4'])
      const two = table((copy, seats) => { decks(copy, seats); seats[0].graveyardCards.push(...['l1', 'l2'].map((id) => ({ ...copy('Divination', id, 1), type_line: 'Instant — Lesson' }))) })
      ok(two.cast('Accumulate Wisdom'))
      two.resolve(['d2'])
      expect(two.ids(1, 'handCards')).toEqual(['d2'])
    })

    it('See the Truth takes one of three cards from hand and all three when cast from another zone', () => {
      const decks = (copy: any, seats: any[]) => { seats[0].mainDeck = [copy('Island', 'd1', 1), copy('Forest', 'd2', 1), copy('Mountain', 'd3', 1), copy('Swamp', 'd4', 1)] }
      const hand = table(decks)
      ok(hand.cast('See the Truth'))
      hand.resolve(['d2'])
      expect(hand.ids(1, 'handCards')).toEqual(['d2'])
      const other = table(decks)
      const cast = flashback(other, 'See the Truth', {}, { granted: true })
      expect(cast.ok, cast.error).toBe(true)
      other.resolve()
      expect(other.ids(1, 'handCards')).toEqual(['d2', 'd3', 'd4'])
    })

    it('Demonic Counsel searches for a Demon, or for any card with four card types in the graveyard', () => {
      const decks = (copy: any, seats: any[]) => { seats[0].mainDeck.push(copy('Abyssal Persecutor', 'demon-1', 1), copy('Grizzly Bears', 'bears-deck', 1)) }
      const demon = table(decks)
      ok(demon.cast('Demonic Counsel'))
      demon.resolve(['demon-1'])
      expect(demon.ids(1, 'handCards')).toEqual(['demon-1'])
      const types = (copy: any, seats: any[]) => {
        decks(copy, seats)
        seats[0].graveyardCards.push(copy('Grizzly Bears', 'g-c', 1), copy('Lightning Bolt', 'g-i', 1), copy('Sol Ring', 'g-a', 1), copy('Island', 'g-l', 1))
      }
      const any = table(types)
      ok(any.cast('Demonic Counsel'))
      any.resolve(['bears-deck'])
      expect(any.ids(1, 'handCards')).toEqual(['bears-deck'])
      const three = table((copy, seats) => { decks(copy, seats); seats[0].graveyardCards.push(copy('Grizzly Bears', 'g-c', 1), copy('Lightning Bolt', 'g-i', 1), copy('Sol Ring', 'g-a', 1)) })
      ok(three.cast('Demonic Counsel'))
      three.resolve(['demon-1'])
      expect(three.ids(1, 'handCards')).toEqual(['demon-1'])
    })

    it('Tempt with Immortality returns a creature for you, and one more for each opponent who also returns one', () => {
      const graves = (copy: any, seats: any[]) => {
        seats[0].graveyardCards.push(copy('Grizzly Bears', 'gy-bears-1', 1), copy('Hill Giant', 'gy-giant-1', 1))
        seats[1].graveyardCards.push(copy('Craw Wurm', 'gy-wurm-2', 2))
      }
      const accepted = table(graves)
      ok(accepted.cast('Tempt with Immortality'))
      accepted.resolve(['gy-bears-1', 'yes', 'gy-wurm-2', 'gy-giant-1'])
      expect(accepted.ids(1)).toContain('gy-bears-1')
      expect(accepted.ids(1)).toContain('gy-giant-1')
      expect(accepted.ids(2)).toContain('gy-wurm-2')
      const declined = table(graves)
      ok(declined.cast('Tempt with Immortality'))
      declined.resolve(['gy-bears-1', 'no'])
      expect(declined.ids(1)).toContain('gy-bears-1')
      expect(declined.ids(1)).not.toContain('gy-giant-1')
      expect(declined.ids(2)).not.toContain('gy-wurm-2')
    })
  })
})

describe("c37e-authored-spells-counts", () => {
  // C37E: authored instants and sorceries (spellAbility): amass followed by a count of the Army, a library search followed by domain damage, and a sacrificed-creature cost a graveyard steal, delayed returns and a delayed trigger for the rest of the turn.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Surrounded by Orcs', 'Exploding Borders', 'Desperate Plea', 'Breach the Multiverse', 'Vanish into Memory', 'Waltz of Rage', 'Psychic Theft', 'Unexpected Request', 'Lightning Bolt', 'Shock', 'Craw Wurm', 'Ajani Goldmane', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Mountain', 'Swamp', 'Plains',
      'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const ok = (result: any) => expect(result.ok, result.error).toBe(true)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const power = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state).power
  const resolveOnce = (game: any) => { const result: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities); expect(result.ok, result.error).toBe(true) }
  const answer = (game: any, reply: any) => { const result: any = resolvePendingKeywordChoice(game.seats, game.state, game.state.pendingKeywordChoice.chooserSeatId, reply); expect(result.ok, result.error).toBe(true) }
  const army = (copy: any, id: string, counters: number) => ({ ...copy('Grizzly Bears', id, 1), name: 'Orc Army', type_line: 'Token Creature — Orc Army', power: '0', toughness: '0', isToken: true, plusOneCounters: counters })

  describe('C37E amass and domain', () => {
    const library = (copy: any, seats: any[]) => { seats[1].mainDeck = Array.from({ length: 8 }, (_, index) => copy('Island', `lib-${index}`, 2)) }

    it('Surrounded by Orcs amasses Orcs 3 and mills the target player for the Army\'s power', () => {
      const none = table(library)
      ok(none.cast('Surrounded by Orcs', { targetSeatId: 2 }))
      none.resolve()
      const created = none.seats[0].battlefieldCards.filter((card: any) => /\bArmy\b/.test(card.type_line))
      expect(created).toHaveLength(1)
      expect(created[0].type_line).toMatch(/Orc/)
      expect(created[0].plusOneCounters).toBe(3)
      expect(none.seats[1].graveyardCards).toHaveLength(1 + 3)
      expect(none.seats[1].mainDeck).toHaveLength(5)
      const existing = table((copy, seats) => { library(copy, seats); seats[0].battlefieldCards.push(army(copy, 'army-1', 2)) })
      ok(existing.cast('Surrounded by Orcs', { targetSeatId: 2 }))
      existing.resolve()
      expect(permanent(existing, 'army-1').plusOneCounters).toBe(5)
      expect(power(existing, 'army-1')).toBe(5)
      expect(existing.seats[0].battlefieldCards.filter((card: any) => /\bArmy\b/.test(card.type_line))).toHaveLength(1)
      expect(existing.seats[1].graveyardCards).toHaveLength(1 + 5)
      const two = table((copy, seats) => { library(copy, seats); seats[0].battlefieldCards.push(army(copy, 'army-1', 0), army(copy, 'army-2', 4)) })
      ok(two.cast('Surrounded by Orcs', { targetSeatId: 2 }))
      two.resolve(['army-1'])
      expect(permanent(two, 'army-1').plusOneCounters).toBe(3)
      expect(permanent(two, 'army-2').plusOneCounters).toBe(4)
      expect(two.seats[1].graveyardCards).toHaveLength(1 + 3)
      const second = table((copy, seats) => { library(copy, seats); seats[0].battlefieldCards.push(army(copy, 'army-1', 0), army(copy, 'army-2', 4)) })
      ok(second.cast('Surrounded by Orcs', { targetSeatId: 2 }))
      second.resolve(['army-2'])
      expect(permanent(second, 'army-2').plusOneCounters).toBe(7)
      expect(second.seats[1].graveyardCards).toHaveLength(1 + 7)
      const yours = table(library)
      ok(yours.cast('Surrounded by Orcs', { targetSeatId: 1 }))
      yours.resolve()
      expect(yours.seats[0].graveyardCards).toHaveLength(1 + 3 + 1)
    })

    it('Exploding Borders fetches a tapped basic land, then deals damage equal to the basic land types among your lands', () => {
      const deck = (copy: any, seats: any[]) => { seats[0].mainDeck = [copy('Island', 'd-island', 1), copy('Mountain', 'd-mountain', 1), copy('Forest', 'd-forest', 1)] }
      const forest = table(deck)
      ok(forest.cast('Exploding Borders', { targetSeatId: 2 }))
      forest.resolve(['d-forest'])
      expect(forest.ids(1)).toContain('d-forest')
      expect(permanent(forest, 'd-forest').rotation).toBe(90)
      expect(forest.seats[1].lifeTotal).toBe(19)
      const mountain = table(deck)
      ok(mountain.cast('Exploding Borders', { targetSeatId: 2 }))
      mountain.resolve(['d-mountain'])
      expect(mountain.seats[1].lifeTotal).toBe(18)
      const walker = table(deck)
      permanent(walker, 'jace-2').numberCounter = 3
      ok(walker.cast('Exploding Borders', { targetCardId: 'jace-2' }))
      walker.resolve(['d-island'])
      expect(permanent(walker, 'jace-2').numberCounter).toBe(1)
      expect(walker.seats[1].lifeTotal).toBe(20)
      const several = table((copy, seats) => { deck(copy, seats); seats[0].battlefieldCards.push(copy('Swamp', 'swamp-1', 1), copy('Plains', 'plains-1', 1)) })
      ok(several.cast('Exploding Borders', { targetSeatId: 2 }))
      several.resolve(['d-island'])
      expect(several.seats[1].lifeTotal).toBe(16)
      expect(table(deck).cast('Exploding Borders', { targetCardId: 'bears-2' }).ok).toBe(false)
    })
  })

  describe('C37E sacrificed creatures', () => {
    it('Desperate Plea returns a creature card with power at most the sacrificed creature\'s and/or destroys a creature', () => {
      const graves = (copy: any, seats: any[]) => seats[0].graveyardCards.push(copy('Grizzly Bears', 'gy-bears', 1), copy('Craw Wurm', 'gy-wurm', 1))
      const cast = (game: any, indexes: number[], modeTargets: Record<number, Record<string, unknown>>) =>
        game.cast('Desperate Plea', {}, { modeIndexes: indexes, modeTargets, costs: { payments: [{ cardIds: ['giant-1'] }] } })
      const small = table(graves)
      ok(cast(small, [0], { 0: { targetCardId: 'gy-bears' } }))
      small.resolve()
      expect(small.ids(1)).toContain('gy-bears')
      expect(small.ids(1)).not.toContain('giant-1')
      const big = table(graves)
      ok(cast(big, [0], { 0: { targetCardId: 'gy-wurm' } }))
      big.resolve()
      expect(big.ids(1)).not.toContain('gy-wurm')
      expect(big.ids(1, 'graveyardCards')).toContain('gy-wurm')
      const both = table(graves)
      ok(cast(both, [0, 1], { 0: { targetCardId: 'gy-bears' }, 1: { targetCardId: 'giant-2' } }))
      both.resolve()
      expect(both.ids(1)).toContain('gy-bears')
      expect(both.ids(2)).not.toContain('giant-2')
      const destroy = table(graves)
      ok(cast(destroy, [1], { 1: { targetCardId: 'bears-2' } }))
      destroy.resolve()
      expect(destroy.ids(2)).not.toContain('bears-2')
      expect(destroy.ids(1)).not.toContain('gy-bears')
      expect(cast(table(graves), [0], { 0: { targetCardId: 'grave-2' } }).ok).toBe(false)
      expect(cast(table(graves), [1], { 1: { targetCardId: 'jace-2' } }).ok).toBe(false)
    })
  })

  describe('C37E graveyard steal', () => {
    it('Breach the Multiverse mills ten cards each, puts a chosen creature or planeswalker card from each graveyard onto the battlefield and makes your creatures Phyrexians', () => {
      const setup = (copy: any, seats: any[]) => {
        for (const seat of seats) seat.mainDeck = Array.from({ length: 12 }, (_, index) => copy('Island', `lib-${seat.id}-${index}`, seat.id))
        seats[0].graveyardCards.push(copy('Grizzly Bears', 'gy-bears-1', 1), copy('Island', 'gy-island-1', 1))
        seats[1].graveyardCards.push(copy('Hill Giant', 'gy-giant-2', 2), copy('Ajani Goldmane', 'gy-ajani-2', 2))
      }
      const game = table(setup)
      ok(game.cast('Breach the Multiverse'))
      game.resolve(['gy-giant-2'])
      expect(game.seats[0].mainDeck).toHaveLength(2)
      expect(game.seats[1].mainDeck).toHaveLength(2)
      expect(game.ids(1)).toEqual(expect.arrayContaining(['gy-bears-1', 'gy-giant-2']))
      expect(game.ids(2)).not.toContain('gy-giant-2')
      expect(game.ids(1, 'graveyardCards')).not.toContain('gy-bears-1')
      expect(game.ids(2, 'graveyardCards')).toContain('gy-ajani-2')
      for (const id of ['bears-1', 'giant-1', 'gy-bears-1', 'gy-giant-2']) {
        expect(deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state).typeLine).toMatch(/Phyrexian/)
      }
      expect(deriveCardCharacteristics(permanent(game, 'bears-2'), game.state.continuousEffects, game.seats, game.state).typeLine).not.toMatch(/Phyrexian/)
      expect(deriveCardCharacteristics(permanent(game, 'jace-1'), game.state.continuousEffects, game.seats, game.state).typeLine).not.toMatch(/Phyrexian/)
      const walker = table(setup)
      ok(walker.cast('Breach the Multiverse'))
      walker.resolve(['gy-ajani-2'])
      expect(walker.ids(1)).toContain('gy-ajani-2')
      expect(walker.ids(2, 'graveyardCards')).toContain('gy-giant-2')
    })
  })

  describe('C37E delayed return', () => {
    it('Vanish into Memory draws for the exiled creature\'s power and returns it at your next upkeep, discarding for its toughness', () => {
      const fire = (game: any, events: any[]) => {
        const before = game.state.stack.length
        queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
        return game.state.stack.length - before
      }
      const decks = (copy: any, seats: any[]) => { seats[0].mainDeck = Array.from({ length: 6 }, (_, index) => copy('Island', `draw-${index}`, 1)) }
      const game = table(decks)
      ok(game.cast('Vanish into Memory', { targetCardId: 'giant-2' }))
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2, 'exileCards')).toEqual(['giant-2'])
      expect(game.ids(1, 'handCards')).toHaveLength(3)
      expect(fire(game, [{ type: 'turn-upkeep-begins', seatId: 2 }])).toBe(0)
      expect(game.ids(2, 'exileCards')).toEqual(['giant-2'])
      expect(fire(game, [{ type: 'turn-upkeep-begins', seatId: 1 }])).toBe(1)
      game.resolve()
      expect(game.ids(2)).toContain('giant-2')
      expect(game.ids(2, 'exileCards')).toEqual([])
      expect(game.ids(1, 'handCards')).toHaveLength(0)
      expect(fire(game, [{ type: 'turn-upkeep-begins', seatId: 1 }])).toBe(0)
      const small = table(decks)
      ok(small.cast('Vanish into Memory', { targetCardId: 'bears-1' }))
      small.resolve()
      expect(small.ids(1, 'handCards')).toHaveLength(2)
      expect(fire(small, [{ type: 'turn-upkeep-begins', seatId: 1 }])).toBe(1)
      small.resolve()
      expect(small.ids(1)).toContain('bears-1')
      expect(small.ids(1, 'handCards')).toHaveLength(0)
      expect(table(decks).cast('Vanish into Memory', { targetCardId: 'ring-2' }).ok).toBe(false)
    })
  })

  describe('C37E delayed trigger for the turn', () => {
    it('Waltz of Rage damages every other creature, then exiles a card for each creature you control that dies this turn', () => {
      const decks = (copy: any, seats: any[]) => { seats[0].mainDeck = Array.from({ length: 6 }, (_, index) => copy('Island', `lib-${index}`, 1)) }
      const game = table((copy, seats) => { decks(copy, seats); seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears-1b', 1)) })
      ok(game.cast('Waltz of Rage', { targetCardId: 'giant-1' }))
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(1)).not.toContain('bears-1b')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(1)).toContain('giant-1')
      expect(permanent(game, 'giant-1').damageMarked).toBe(0)
      expect(game.ids(1, 'exileCards')).toEqual(['lib-4', 'lib-5'])
      expect(game.seats[0].mainDeck).toHaveLength(4)
      expect(game.seats[0].exileCards[0].landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play' })
      const quiet = table((copy, seats) => decks(copy, seats))
      ok(quiet.cast('Waltz of Rage', { targetCardId: 'bears-1' }))
      quiet.resolve()
      expect(quiet.ids(2)).not.toContain('bears-2')
      expect(quiet.ids(1)).toContain('giant-1')
      expect(permanent(quiet, 'giant-1').damageMarked).toBe(2)
      expect(quiet.ids(1, 'exileCards')).toEqual([])
      // A creature you control dying later this turn also triggers it.
      ok(quiet.cast('Shock', { targetCardId: 'bears-1' }))
      quiet.resolve()
      expect(quiet.ids(1)).not.toContain('bears-1')
      expect(quiet.ids(1, 'exileCards')).toHaveLength(1)
      expect(table().cast('Waltz of Rage', { targetCardId: 'bears-2' }).ok).toBe(false)
    })

    it('Psychic Theft exiles an instant or sorcery card from the revealed hand for you to cast and returns it to hand at the next end step if uncast', () => {
      const fire = (game: any, events: any[]) => {
        const before = game.state.stack.length
        queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
        return game.state.stack.length - before
      }
      const hands = (copy: any, seats: any[]) => seats[1].handCards.push(copy('Shock', 'shock-h', 2), copy('Lightning Bolt', 'bolt-h', 2), copy('Island', 'land-h', 2), copy('Grizzly Bears', 'bears-h', 2))
      const game = table(hands)
      ok(game.cast('Psychic Theft', { targetSeatId: 2 }))
      resolveOnce(game)
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.cardId ?? option.id).sort()).toEqual(['bolt-h', 'shock-h'])
      answer(game, { cardIds: ['bolt-h'] })
      game.resolve()
      expect(game.ids(2, 'exileCards')).toEqual(['bolt-h'])
      expect(game.ids(2, 'handCards')).toEqual(['bears-h', 'land-h', 'shock-h'])
      expect(game.seats[1].exileCards[0].landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', duration: 'game' })
      expect(fire(game, [{ type: 'turn-end-step-begins', seatId: 1 }])).toBe(1)
      game.resolve()
      expect(game.ids(2, 'exileCards')).toEqual([])
      expect(game.ids(2, 'handCards')).toEqual(['bears-h', 'bolt-h', 'land-h', 'shock-h'])
      const cast = table(hands)
      ok(cast.cast('Psychic Theft', { targetSeatId: 2 }))
      resolveOnce(cast)
      answer(cast, { cardIds: ['shock-h'] })
      cast.resolve()
      // The card was cast from exile: it has left exile and doesn't return.
      cast.seats[1].exileCards = cast.seats[1].exileCards.filter((card: any) => card.id !== 'shock-h')
      expect(fire(cast, [{ type: 'turn-end-step-begins', seatId: 1 }])).toBe(1)
      cast.resolve()
      expect(cast.ids(2, 'handCards')).toEqual(['bears-h', 'bolt-h', 'land-h'])
      const none = table((copy, seats) => seats[1].handCards.push(copy('Island', 'land-h', 2), copy('Grizzly Bears', 'bears-h', 2)))
      ok(none.cast('Psychic Theft', { targetSeatId: 2 }))
      none.resolve()
      expect(none.ids(2, 'exileCards')).toEqual([])
      expect(fire(none, [{ type: 'turn-end-step-begins', seatId: 1 }])).toBe(0)
    })

    it('Unexpected Request steals a creature, untaps it, gives haste and, if you attach an Equipment, unattaches it at the next end step', () => {
      const fire = (game: any, events: any[]) => {
        const before = game.state.stack.length
        queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
        return game.state.stack.length - before
      }
      const equipment = (copy: any, seats: any[]) => {
        seats[0].battlefieldCards.push(copy('Bonesplitter', 'splitter-1', 1))
        seats[1].battlefieldCards.find((card: any) => card.id === 'bears-2').rotation = 90
      }
      const game = table(equipment)
      ok(game.cast('Unexpected Request', { targetCardId: 'bears-2' }))
      resolveOnce(game)
      answer(game, { cardIds: ['splitter-1'] })
      game.resolve()
      expect(game.ids(1)).toContain('bears-2')
      expect(permanent(game, 'bears-2').rotation).toBe(0)
      expect(permanent(game, 'splitter-1').attachedToCardId).toBe('bears-2')
      expect(deriveCardCharacteristics(permanent(game, 'bears-2'), game.state.continuousEffects, game.seats, game.state).keywords).toContain('Haste')
      expect(fire(game, [{ type: 'turn-end-step-begins', seatId: 1 }])).toBe(1)
      game.resolve()
      expect(permanent(game, 'splitter-1').attachedToCardId).toBeUndefined()
      const bare = table(equipment)
      ok(bare.cast('Unexpected Request', { targetCardId: 'giant-2' }))
      resolveOnce(bare)
      answer(bare, { cardIds: [] })
      bare.resolve()
      expect(bare.ids(1)).toContain('giant-2')
      expect(permanent(bare, 'splitter-1').attachedToCardId).toBeUndefined()
      expect(fire(bare, [{ type: 'turn-end-step-begins', seatId: 1 }])).toBe(0)
      expect(table(equipment).cast('Unexpected Request', { targetCardId: 'jace-2' }).ok).toBe(false)
    })
  })
})

describe("c39a-authored-creature-abilities", () => {
  // C39A: authored creatures with corrupted, cost-change, mana, sacrifice, and blocker abilities.
  let cards: Map<string, any>
  const NAMES = ['Apostle of Invasion', 'Bonepicker Skirge', 'Sinew Dancer', 'Chittering Skitterling', "Jhoira's Familiar", 'Kydele, Chosen of Kruphix',
    'Sami, Wildcat Captain', 'Wall of Vipers', 'Tinder Wall', 'Giant Caterpillar', 'Bogardan Dragonheart', 'Temur Sabertooth',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Plains', 'Island', 'Mountain', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  const activate = (game: any, id: string, o: { index?: number, target?: string, costPayments?: any[] } = {}) =>
    activateLandAbility(game.seats, game.state, 1, id, o.index ?? 0, o.target, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, o.costPayments) as any
  const run = (game: any, id: string, o: any = {}) => {
    const activated = activate(game, id, o)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }
  const poison = (game: any, amount: number) => { game.seats[1].poisonCounters = amount }

  describe('Corrupted statics', () => {
    it('Apostle of Invasion has double strike only while an opponent has three poison counters', () => {
      const game = table()
      game.put(1, 'Apostle of Invasion', 'src')
      expect(game.view(game.onBattlefield(1, 'src')).keywords).not.toContain('Double Strike')
      poison(game, 2)
      expect(game.view(game.onBattlefield(1, 'src')).keywords).not.toContain('Double Strike')
      poison(game, 3)
      expect(game.view(game.onBattlefield(1, 'src')).keywords).toContain('Double Strike')
      poison(game, 0)
      game.seats[0].poisonCounters = 5
      expect(game.view(game.onBattlefield(1, 'src')).keywords).not.toContain('Double Strike')
    })
    it('Bonepicker Skirge has deathtouch and lifelink under the same condition', () => {
      const game = table()
      game.put(1, 'Bonepicker Skirge', 'src')
      expect(game.view(game.onBattlefield(1, 'src')).keywords).not.toContain('Deathtouch')
      poison(game, 3)
      const keywords = game.view(game.onBattlefield(1, 'src')).keywords
      expect(keywords).toContain('Deathtouch')
      expect(keywords).toContain('Lifelink')
    })
  })

  describe('Sinew Dancer', () => {
    it('taps a creature for {3}{W}, or for {W} only while an opponent has three poison counters', () => {
      const game = table()
      game.put(1, 'Sinew Dancer', 'src')
      game.put(2, 'Hill Giant', 'giant')
      dry(game, { white: 1 })
      expect(run(game, 'src', { index: 1, target: 'giant' }).ok).toBe(false)
      expect(run(game, 'src', { index: 0, target: 'giant' }).ok).toBe(false)
      poison(game, 3)
      const done = run(game, 'src', { index: 1, target: 'giant' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
    })
    it('pays {3}{W} for the unconditional ability', () => {
      const game = table()
      game.put(1, 'Sinew Dancer', 'src')
      game.put(2, 'Hill Giant', 'giant')
      dry(game, { white: 1, colorless: 3 })
      expect(run(game, 'src', { index: 0, target: 'giant' }).ok).toBe(true)
      expect(game.onBattlefield(2, 'giant').rotation).toBe(90)
    })
  })

  describe('Chittering Skitterling', () => {
    it('sacrifices an artifact or creature to draw, once each turn and only while corrupted', () => {
      const game = table()
      game.put(1, 'Chittering Skitterling', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Plains', 'plains')
      expect(run(game, 'src', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
      poison(game, 3)
      expect(run(game, 'src', { costPayments: [{ cardIds: ['plains'] }] }).ok).toBe(false)
      const before = game.seats[0].handCards.length
      const done = run(game, 'src', { costPayments: [{ cardIds: ['ring'] }] })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(before + 1)
      expect(run(game, 'src', { costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
    })
  })

  describe("Jhoira's Familiar", () => {
    it('makes historic spells cost {1} less, and no others', () => {
      const game = table()
      game.put(1, "Jhoira's Familiar", 'src')
      dry(game)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      dry(game)
      const ring = game.cast(1, 'Sol Ring', 'ring')
      expect(ring.ok, ring.error).toBe(true)
    })
  })

  const drew = (game: any, seatId: number, count: number) => {
    game.state.turnHistory = { turnNumber: game.state.turnNumber, entries: Array.from({ length: count }, (_, index) => ({ event: 'drew', seatId, cardId: `d${index}` })) }
  }

  describe('Kydele, Chosen of Kruphix', () => {
    it('adds {C} for each card you drew this turn, and none for an opponent\'s draws', () => {
      const game = table()
      game.put(1, 'Kydele, Chosen of Kruphix', 'src')
      dry(game)
      drew(game, 2, 3)
      expect(run(game, 'src').ok).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      const second = table()
      second.put(1, 'Kydele, Chosen of Kruphix', 'src')
      dry(second)
      drew(second, 1, 3)
      expect(run(second, 'src').ok).toBe(true)
      expect(second.seats[0].manaCounters.colorless).toBe(3)
      expect(run(second, 'src').ok).toBe(false)
    })
  })

  describe('Sami, Wildcat Captain', () => {
    it('gives your spells affinity for artifacts', () => {
      const game = table()
      game.put(1, 'Sami, Wildcat Captain', 'src')
      game.put(1, 'Sol Ring', 'ring')
      dry(game, { red: 1, colorless: 2 })
      const cast = game.cast(1, 'Hill Giant', 'giant')
      expect(cast.ok, cast.error).toBe(true)
      const plain = table()
      plain.put(1, 'Sami, Wildcat Captain', 'src')
      dry(plain, { red: 1, colorless: 2 })
      expect(plain.cast(1, 'Hill Giant', 'giant').ok).toBe(false)
    })
  })

  describe('Wall of Vipers', () => {
    const blocking = (game: any) => {
      game.put(1, 'Wall of Vipers', 'src')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'other')
      game.state.step = 'declareBlockers'
      game.state.activeSeatId = 2
      game.state.attackers = [{ cardId: 'giant', seatId: 2, defenderSeatId: 1 }, { cardId: 'other', seatId: 2, defenderSeatId: 1 }]
      game.state.blockers = [{ cardId: 'src', attackerId: 'giant' }]
    }
    it('destroys itself and the creature it blocks for {3}', () => {
      const game = table()
      blocking(game)
      dry(game, { colorless: 3 })
      expect(run(game, 'src', { target: 'other' }).ok).toBe(false)
      const done = run(game, 'src', { target: 'giant' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'src')).toBeUndefined()
      expect(game.onBattlefield(2, 'other')).toBeDefined()
    })
    it("can't be activated without {3}", () => {
      const game = table()
      blocking(game)
      dry(game, { colorless: 2 })
      expect(run(game, 'src', { target: 'giant' }).ok).toBe(false)
    })
  })

  describe('Tinder Wall', () => {
    it('adds {R}{R} when sacrificed', () => {
      const game = table()
      game.put(1, 'Tinder Wall', 'src')
      dry(game)
      expect(run(game, 'src', { index: 0 }).ok).toBe(true)
      expect(game.seats[0].manaCounters.red).toBe(2)
      expect(game.onBattlefield(1, 'src')).toBeUndefined()
    })
    it('deals 2 damage to the creature it is blocking for {R}', () => {
      const game = table()
      game.put(1, 'Tinder Wall', 'src')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'other')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'giant', seatId: 2, defenderSeatId: 1 }, { cardId: 'other', seatId: 2, defenderSeatId: 1 }]
      game.state.blockers = [{ cardId: 'src', attackerId: 'other' }]
      dry(game, { red: 1 })
      expect(run(game, 'src', { index: 1, target: 'giant' }).ok).toBe(false)
      const done = run(game, 'src', { index: 1, target: 'other' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(2, 'other')).toBeUndefined()
      expect(game.onBattlefield(1, 'src')).toBeUndefined()
      dry(game, { red: 0 })
    })
  })

  describe('Giant Caterpillar', () => {
    it('sacrifices itself for {G} and makes a Butterfly at the next end step', () => {
      const game = table()
      game.put(1, 'Giant Caterpillar', 'src')
      dry(game)
      expect(run(game, 'src').ok).toBe(false)
      dry(game, { green: 1 })
      const done = run(game, 'src')
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'src')).toBeUndefined()
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Butterfly')).toBe(false)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      game.resolve()
      const butterfly = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Butterfly')
      expect(butterfly).toBeDefined()
      const view = game.view(butterfly)
      expect([view.power, view.toughness]).toEqual([1, 1])
      expect(view.keywords).toContain('Flying')
    })
  })

  describe('Bogardan Dragonheart', () => {
    it('sacrifices another creature to become a 4/4 flying haste Dragon until end of turn', () => {
      const game = table()
      game.put(1, 'Bogardan Dragonheart', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(run(game, 'src', { costPayments: [{ cardIds: ['src'] }] }).ok).toBe(false)
      const done = run(game, 'src', { costPayments: [{ cardIds: ['bears'] }] })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      const view = game.view(game.onBattlefield(1, 'src'))
      expect([view.power, view.toughness]).toEqual([4, 4])
      expect(view.keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
      expect(view.typeLine).toContain('Dragon')
    })
  })

  // Answers each open choice with the next wanted value (the first option when none is left), resolving the stack.
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }

  describe('Temur Sabertooth', () => {
    it('returns another creature you control to hand and then gains indestructible', () => {
      const game = table()
      game.put(1, 'Temur Sabertooth', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      dry(game, { green: 1, colorless: 1 })
      const activated = activate(game, 'src')
      expect(activated.ok, activated.error).toBe(true)
      drain(game, ['yes', 'bears'])
      expect(game.ids(game.seats[0].handCards)).toContain('bears')
      expect(game.view(game.onBattlefield(1, 'src')).keywords).toContain('Indestructible')
    })
    it('gives no indestructible when the player declines', () => {
      const game = table()
      game.put(1, 'Temur Sabertooth', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      dry(game, { green: 1, colorless: 1 })
      expect(activate(game, 'src').ok).toBe(true)
      drain(game, ['no'])
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
      expect(game.view(game.onBattlefield(1, 'src')).keywords).not.toContain('Indestructible')
    })
    it("can't be activated without {1}{G}", () => {
      const game = table()
      game.put(1, 'Temur Sabertooth', 'src')
      dry(game, { green: 1 })
      expect(activate(game, 'src').ok).toBe(false)
    })
  })
})

describe("c39b-authored-creature-abilities", () => {
  // C39B: authored creatures with kicker, mana, counter, protection, and land-type abilities.
  let cards: Map<string, any>
  const NAMES = ['Faerie Squadron', 'Pouncing Wurm', 'Earth Rumble Wrestlers', 'Elvish Healer', 'Anthroplasm', 'Arbor Adherent', 
    'Steelswarm Operator', 'Gore Vassal', 'Kaseto, Orochi Archmage', 'Gomazoa',
    'Zuo Ci, the Mocking Sage', 'Shalai, Voice of Plenty', "Sigarda, Heron's Grace", 'Guardians of Oboro', 'Seven Dwarves',
    'Dryad of the Ilysian Grove', 'Serpent of Yawning Depths', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Akoum Hellhound', 'Rod of Ruin',
    'Forest', 'Island', 'Mountain', 'Plains', 'Swamp', 'Bonesplitter', 'Sea Drake', 'Serra Angel', 'Llanowar Elves', 'Ornithopter', 'Lightning Bolt', 'Shu Cavalry', "Abu Ja'far", 'Ambush Viper', 'Bog Serpent']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const dry = (game: any, extra: any = {}) => { game.seats[0].manaCounters = { ...none, ...extra } }
  type Options = { colors?: string[], index?: number, target?: string, x?: number, second?: string, color?: string, hybrid?: string[], targets?: string[], costPayments?: any[] }
  const activate = (game: any, id: string, o: Options = {}) => {
    const args: any[] = new Array(30).fill(undefined)
    Object.assign(args, { 17: o.colors, 5: o.target, 6: o.x, 14: o.second, 16: o.color, 18: o.hybrid, 19: o.targets, 28: o.costPayments })
    return (activateLandAbility as any)(game.seats, game.state, 1, id, o.index ?? 0, ...args.slice(5, 30)) as any
  }
  const run = (game: any, id: string, o: any = {}) => {
    const activated = activate(game, id, o)
    if (activated.ok && game.state.stack.length) game.resolve()
    return activated
  }
  const stats = (game: any, seat: number, id: string) => { const view = game.view(game.onBattlefield(seat, id)); return [view.power, view.toughness] }
  const keywords = (game: any, seat: number, id: string) => game.view(game.onBattlefield(seat, id)).keywords

  describe('Kicker creatures', () => {
    it('Faerie Squadron enters with two +1/+1 counters and flying only if kicked', () => {
      const plain = table()
      dry(plain, { blue: 1 })
      expect(plain.cast(1, 'Faerie Squadron', 'fs').ok).toBe(true)
      plain.resolve()
      expect(stats(plain, 1, 'fs')).toEqual([1, 1])
      expect(keywords(plain, 1, 'fs')).not.toContain('Flying')
      const kicked = table()
      dry(kicked, { blue: 2, colorless: 3 })
      const cast = kicked.cast(1, 'Faerie Squadron', 'fs', {}, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      kicked.resolve()
      expect(stats(kicked, 1, 'fs')).toEqual([3, 3])
      expect(keywords(kicked, 1, 'fs')).toContain('Flying')
    })
    it('Pouncing Wurm enters with three +1/+1 counters and haste only if kicked', () => {
      const plain = table()
      dry(plain, { green: 1, colorless: 3 })
      expect(plain.cast(1, 'Pouncing Wurm', 'pw').ok).toBe(true)
      plain.resolve()
      expect(stats(plain, 1, 'pw')).toEqual([3, 3])
      expect(keywords(plain, 1, 'pw')).not.toContain('Haste')
      const kicked = table()
      dry(kicked, { green: 2, colorless: 5 })
      expect(kicked.cast(1, 'Pouncing Wurm', 'pw', {}, { costs: { optional: ['kicker'] } }).ok).toBe(true)
      kicked.resolve()
      expect(stats(kicked, 1, 'pw')).toEqual([6, 6])
      expect(keywords(kicked, 1, 'pw')).toContain('Haste')
    })
  })

  describe('Earth Rumble Wrestlers', () => {
    it('gets +1/+0 and trample while you control a land creature or a land entered this turn', () => {
      const game = table()
      game.put(1, 'Earth Rumble Wrestlers', 'src')
      const base = stats(game, 1, 'src')
      expect(keywords(game, 1, 'src')).not.toContain('Trample')
      game.state.turnHistory = { turnNumber: game.state.turnNumber, entries: [{ event: 'entered', seatId: 2, cardId: 'l', name: 'Forest',
        typeLine: 'Basic Land — Forest', colors: [], isToken: false }] }
      expect(stats(game, 1, 'src')).toEqual(base)
      game.state.turnHistory = { turnNumber: game.state.turnNumber, entries: [{ event: 'entered', seatId: 1, cardId: 'l', name: 'Forest',
        typeLine: 'Basic Land — Forest', colors: [], isToken: false }] }
      expect(stats(game, 1, 'src')).toEqual([base[0] + 1, base[1]])
      expect(keywords(game, 1, 'src')).toContain('Trample')
    })
  })

  describe('Elvish Healer', () => {
    it('prevents 1 damage, or 2 to a green creature', () => {
      const game = table()
      game.put(1, 'Elvish Healer', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel')
      expect(run(game, 'src', { target: 'angel' }).ok).toBe(true)
      const shields = (game.state.replacementEffects ?? []).filter((effect: any) => effect.operation?.type === 'preventUpToAmount')
      expect(shields).toHaveLength(1)
      expect(shields[0].remainingAmount).toBe(1)
      const second = table()
      second.put(1, 'Elvish Healer', 'src')
      second.put(1, 'Grizzly Bears', 'bears')
      expect(run(second, 'src', { target: 'bears' }).ok).toBe(true)
      const green = (second.state.replacementEffects ?? []).filter((effect: any) => effect.operation?.type === 'preventUpToAmount')
      expect(green).toHaveLength(1)
      expect(green[0].remainingAmount).toBe(2)
      expect(run(second, 'src', { target: 'bears' }).ok).toBe(false)
    })
  })

  describe('Anthroplasm', () => {
    it('enters with two counters and swaps them for X counters', () => {
      const game = table()
      dry(game, { blue: 2, colorless: 2 })
      expect(game.cast(1, 'Anthroplasm', 'src').ok).toBe(true)
      game.resolve()
      expect(stats(game, 1, 'src')).toEqual([2, 2])
      game.onBattlefield(1, 'src').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      dry(game, { colorless: 5 })
      const activated = activate(game, 'src', { x: 5 })
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      expect(stats(game, 1, 'src')).toEqual([5, 5])
    })
  })

  describe('Arbor Adherent', () => {
    it('adds one mana of any color, or X of one color for the greatest toughness among your other creatures', () => {
      const game = table()
      game.put(1, 'Arbor Adherent', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel')
      game.put(2, 'Hill Giant', 'giant')
      dry(game)
      expect(run(game, 'src', { index: 1, color: 'green' }).ok).toBe(true)
      expect(game.seats[0].manaCounters.green).toBe(4)
      const first = table()
      first.put(1, 'Arbor Adherent', 'src')
      dry(first)
      expect(run(first, 'src', { index: 0, color: 'red' }).ok).toBe(true)
      expect(first.seats[0].manaCounters.red).toBe(1)
    })
  })

  describe('Steelswarm Operator', () => {
    const tapped = (index: number) => {
      const game = table()
      game.put(1, 'Steelswarm Operator', 'src')
      dry(game)
      game.put(1, 'Rod of Ruin', 'rod')
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(activate(game, 'src', { index }).ok).toBe(true)
      while (game.state.stack.length) game.resolve()
      return game
    }
    it('adds {U} for artifact spells only', () => {
      const cast = tapped(0).cast(1, 'Sol Ring', 'ring')
      expect(cast.ok, cast.error).toBe(true)
      expect(tapped(0).cast(1, 'Sea Drake', 'drake').ok).toBe(false)
    })
    it('adds {U}{U} for abilities of artifact sources only', () => {
      const game = tapped(1)
      expect(game.cast(1, 'Sol Ring', 'ring').ok).toBe(false)
      game.seats[0].manaCounters.red = 1
      const used = activateLandAbility(game.seats, game.state, 1, 'rod', 0, undefined, undefined, 2) as any
      expect(used.ok, used.error).toBe(true)
    })
  })

  describe('Gore Vassal', () => {
    it('puts a -1/-1 counter on a creature, then regenerates it only if its toughness is still 1 or more', () => {
      const game = table()
      game.put(1, 'Gore Vassal', 'src')
      game.put(2, 'Grizzly Bears', 'bears')
      const done = run(game, 'src', { target: 'bears' })
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'src')).toBeUndefined()
      expect(stats(game, 2, 'bears')).toEqual([1, 1])
      expect(game.onBattlefield(2, 'bears').regenerationShields).toBe(1)
      const small = table()
      small.put(1, 'Gore Vassal', 'src')
      small.put(2, 'Llanowar Elves', 'elves')
      expect(run(small, 'src', { target: 'elves' }).ok).toBe(true)
      expect(small.onBattlefield(2, 'elves')).toBeUndefined()
    })
  })

  describe('Kaseto, Orochi Archmage', () => {
    it("makes a creature unblockable, and gives a Snake +2/+2", () => {
      const game = table()
      game.put(1, 'Kaseto, Orochi Archmage', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      dry(game, { green: 2, blue: 2 })
      expect(run(game, 'src', { target: 'bears' }).ok).toBe(true)
      expect(keywords(game, 1, 'bears')).toContain("Can't be blocked")
      expect(stats(game, 1, 'bears')).toEqual([2, 2])
      expect(run(game, 'src', { target: 'src' }).ok).toBe(true)
      expect(keywords(game, 1, 'src')).toContain("Can't be blocked")
      const base = Number(cards.get('Kaseto, Orochi Archmage').power)
      expect(stats(game, 1, 'src')[0]).toBe(base + 2)
      dry(game, { green: 1 })
      expect(run(game, 'src', { target: 'bears' }).ok).toBe(false)
    })
  })

  describe('Gomazoa', () => {
    it("puts itself and each creature it's blocking on top of their owners' libraries", () => {
      const game = table()
      game.put(1, 'Gomazoa', 'src')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'other')
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'giant', seatId: 2, defenderSeatId: 1 }, { cardId: 'other', seatId: 2, defenderSeatId: 1 }]
      game.state.blockers = [{ cardId: 'src', attackerId: 'giant' }]
      const done = run(game, 'src')
      expect(done.ok, done.error).toBe(true)
      expect(game.onBattlefield(1, 'src')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(2, 'other')).toBeDefined()
      expect(game.ids(game.seats[0].mainDeck)).toContain('src')
      expect(game.ids(game.seats[1].mainDeck)).toContain('giant')
    })
  })

  describe('Zuo Ci, the Mocking Sage', () => {
    it("can't be blocked by creatures with horsemanship, but by others", () => {
      const game = table()
      game.put(1, 'Zuo Ci, the Mocking Sage', 'src')
      game.put(2, 'Shu Cavalry', 'horse')
      game.put(2, 'Grizzly Bears', 'bears')
      game.state.step = 'declareBlockers'
      game.state.activeSeatId = 1
      game.state.attackers = [{ cardId: 'src', seatId: 1, defenderSeatId: 2 }]
      expect(game.view(game.onBattlefield(2, 'horse')).keywords).toContain('Horsemanship')
      game.state.prioritySeatId = 2
      expect((declareBlocker(game.seats, game.state, 2, 'horse', 'src') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'src') as any).ok).toBe(true)
    })
  })

  describe('Shalai, Voice of Plenty', () => {
    it('gives you and your other creatures hexproof, not itself, and not an opponent', () => {
      const game = table()
      game.put(1, 'Shalai, Voice of Plenty', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(keywords(game, 1, 'bears')).toContain('Hexproof')
      expect(keywords(game, 1, 'src')).not.toContain('Hexproof')
      expect(keywords(game, 2, 'giant')).not.toContain('Hexproof')
      expect(game.cast(2, 'Lightning Bolt', 'bolt1', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast(2, 'Lightning Bolt', 'bolt2', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.cast(2, 'Lightning Bolt', 'bolt3', { targetCardId: 'src' }).ok).toBe(true)
    })
    it('puts a +1/+1 counter on each creature you control for {4}{G}{G}', () => {
      const game = table()
      game.put(1, 'Shalai, Voice of Plenty', 'src')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      dry(game, { green: 2, colorless: 3 })
      expect(run(game, 'src', { index: 3 }).ok).toBe(false)
      dry(game, { green: 2, colorless: 4 })
      expect(run(game, 'src').ok).toBe(true)
      expect(stats(game, 1, 'bears')).toEqual([3, 3])
      expect(stats(game, 2, 'giant')).toEqual([3, 3])
    })
  })

  describe("Sigarda, Heron's Grace", () => {
    it('gives you and Humans you control hexproof', () => {
      const game = table()
      game.put(1, "Sigarda, Heron's Grace", 'src')
      game.put(1, "Abu Ja'far", 'human')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(keywords(game, 1, 'human')).toContain('Hexproof')
      expect(keywords(game, 1, 'bears')).not.toContain('Hexproof')
      expect(game.cast(2, 'Lightning Bolt', 'bolt1', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.cast(2, 'Lightning Bolt', 'bolt2', { targetCardId: 'bears' }).ok).toBe(true)
    })
    it('exiles a graveyard card to create a Human Soldier token for {2}', () => {
      const game = table()
      game.put(1, "Sigarda, Heron's Grace", 'src')
      game.put(1, 'Grizzly Bears', 'dead', 'graveyardCards')
      dry(game, { colorless: 2 })
      const done = run(game, 'src', { costPayments: [{ cardIds: ['dead'] }] })
      expect(done.ok, done.error).toBe(true)
      expect(game.ids(game.seats[0].graveyardCards)).not.toContain('dead')
      const token = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Human Soldier')
      expect(token).toBeDefined()
      expect(stats(game, 1, token.id)).toEqual([1, 1])
      dry(game)
      game.put(1, 'Hill Giant', 'dead2', 'graveyardCards')
      expect(run(game, 'src', { costPayments: [{ cardIds: ['dead2'] }] }).ok).toBe(false)
    })
  })

  describe('Guardians of Oboro', () => {
    const attack = (game: any, id: string) => {
      game.state.step = 'declareAttackers'
      game.onBattlefield(1, id).enteredTurnNumber = 0
      game.view(game.onBattlefield(1, id))
      return (declareAttacker(game.seats, game.state, 1, id, 2) as any).ok
    }
    it('lets modified creatures you control attack despite defender', () => {
      const game = table()
      game.put(1, 'Guardians of Oboro', 'src')
      expect(attack(game, 'src')).toBe(false)
      game.onBattlefield(1, 'src').plusOneCounters = 1
      expect(attack(game, 'src')).toBe(true)
    })
  })

  describe('Seven Dwarves', () => {
    it('gets +1/+1 for each other creature named Seven Dwarves you control', () => {
      const game = table()
      game.put(1, 'Seven Dwarves', 'src')
      expect(stats(game, 1, 'src')).toEqual([2, 2])
      game.put(1, 'Seven Dwarves', 'second')
      game.put(2, 'Seven Dwarves', 'theirs')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(stats(game, 1, 'src')).toEqual([3, 3])
      game.put(1, 'Seven Dwarves', 'third')
      expect(stats(game, 1, 'src')).toEqual([4, 4])
    })
  })

  describe('Dryad of the Ilysian Grove', () => {
    it('makes your lands every basic land type, and lets you play an additional land', () => {
      const game = table()
      game.put(1, 'Dryad of the Ilysian Grove', 'src')
      game.put(1, 'Forest', 'forest')
      game.put(2, 'Forest', 'theirs')
      const typeLine = game.view(game.onBattlefield(1, 'forest')).typeLine
      for (const type of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) expect(typeLine).toContain(type)
      expect(game.view(game.onBattlefield(2, 'theirs')).typeLine).not.toContain('Island')
      game.put(1, 'Island', 'a', 'handCards')
      game.put(1, 'Plains', 'b', 'handCards')
      game.put(1, 'Mountain', 'c', 'handCards')
      expect((playBasicLand(game.seats, game.state, 1, 'a') as any).ok).toBe(true)
      expect((playBasicLand(game.seats, game.state, 1, 'b') as any).ok).toBe(true)
      expect((playBasicLand(game.seats, game.state, 1, 'c') as any).ok).toBe(false)
    })
  })

  describe('Serpent of Yawning Depths', () => {
    it("can't be blocked except by Krakens, Leviathans, Octopuses and Serpents, and neither are your others", () => {
      const game = table()
      game.put(1, 'Serpent of Yawning Depths', 'src')
      game.put(1, 'Bog Serpent', 'mine')
      game.put(2, 'Bog Serpent', 'serpent')
      game.put(2, 'Grizzly Bears', 'bears')
      game.state.step = 'declareBlockers'
      game.state.activeSeatId = 1
      game.state.attackers = [{ cardId: 'src', seatId: 1, defenderSeatId: 2 }, { cardId: 'mine', seatId: 1, defenderSeatId: 2 }]
      game.state.prioritySeatId = 2
      game.view(game.onBattlefield(1, 'src'))
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'src') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'bears', 'mine') as any).ok).toBe(false)
      expect((declareBlocker(game.seats, game.state, 2, 'serpent', 'src') as any).ok).toBe(true)
    })
  })
})
