// Consolidated test suite (12 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { table as makeTable } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { offered as __imp_offered_1 } from './support/combat-table'
import { attack, dealCombatDamage, finishBlocks, runTo } from './support/combat-table'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { familyTable } from './support/family-table'
import { castSpell } from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { advanceCombatStep, beginTurn } from '../server/combat-rules.mjs'
import { authoredByNames } from './support/authored-lookup'
const family = authoredByNames(["Tin Street Hooligan","Steamcore Weird","Gruul Scrapper","Shrieking Grotesque","Ogre Savant","Revenant Patriarch"])
const misc = authoredByNames(["The Mouth of Sauron","Sycorax Commander","Earthshaker Khenra"])
const __imp_family_2 = authoredByNames(["Spectral Arcanist","Scholar of the Lost Trove","Mindclaw Shaman","Jace's Mindseeker","Breaching Dragonstorm","Scholar of Combustion","Arcane Proxy","Rona, Disciple of Gix"])
const __imp_family_3 = authoredByNames(["Young Necromancer","Dutiful Replicator","Boldwyr Heavyweights","Borderland Explorer","Claim Jumper","Cultivator Colossus"])
const __imp_family_4 = authoredByNames(["Subterfuge","Severance Priest","Rotfeaster Maggot","Wall of Mourning","Jeleva, Nephalia's Scourge"])

describe("l3d-same-name-casts", () => {
  const offered = __imp_offered_1
  // L3D: cast triggers on a spell with the same name as a card in your graveyard or exiled with the source.
  let cards: Map<string, any>
  const NAMES = ['Pyromancer Ascension', 'Circle of Confinement', 'Lightning Bolt', 'Shock', 'Vampire Interloper', 'Vampire Nighthawk', 'Hill Giant', 'Island', 'Skyfire Kirin', 'Mishra, Artificer Prodigy', 'Grizzly Bears', 'Glacial Ray', 'Sol Ring', 'Ornithopter']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  const settle = (game: any, answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const next = queue.length ? queue.shift() : undefined
        game.answer(choice.chooserSeatId, next === undefined ? { value: options.includes('no') ? 'no' : options.includes('keep') ? 'keep' : options[0] }
          : typeof next === 'object' ? next : { value: next })
      } else game.resolve()
    }
  }
  const cast = (game: any, seatId: number, name: string, id: string, targets: any = {}) => {
    const result = game.cast(seatId, name, id, targets)
    expect(result.ok, result.error).toBe(true)
    return result
  }

  describe('L3D same-name casts', () => {
    it('Pyromancer Ascension: a quest counter for a spell named like a card in your graveyard; at two, may copy', () => {
      const game = table()
      const ascension = game.put(1, 'Pyromancer Ascension', 'ascension')
      game.put(2, 'Lightning Bolt', 'their-bolt', 'graveyardCards')
      cast(game, 1, 'Lightning Bolt', 'bolt1', { targetSeatId: 2 })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Shock', 'shock', { targetSeatId: 2 })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Lightning Bolt', 'bolt2', { targetSeatId: 2 })
      expect(game.state.stack).toHaveLength(2)
      settle(game, ['yes'])
      expect(ascension.questCounters).toBe(1)
      cast(game, 1, 'Lightning Bolt', 'bolt3', { targetSeatId: 2 })
      settle(game, ['yes'])
      expect(ascension.questCounters).toBe(2)
      const life = game.seats[1].lifeTotal
      cast(game, 1, 'Shock', 'shock2', { targetSeatId: 2 })
      // The first Shock is in your graveyard now: both abilities trigger.
      expect(game.state.stack).toHaveLength(3)
      // Yes to both "may"s; the copy keeps its target.
      for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = (choice.decision?.options ?? []).map((option: any) => option.id ?? option.value)
        game.answer(1, { value: choice.decision?.type === 'yesNo' ? 'yes' : options.includes('keep') ? 'keep' : options[0] })
      }
      expect(game.seats[1].lifeTotal).toBe(life - 4)
      expect(ascension.questCounters).toBe(3)
    })
    it('Circle of Confinement exiles a creature with mana value 3 or less; gains 2 when an opponent casts a Vampire of that name', () => {
      const game = table()
      game.put(2, 'Vampire Interloper', 'interloper')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Circle of Confinement', 'circle')
      game.resolve()
      expect(offered(game)).toEqual(['interloper'])
      settle(game, ['interloper'])
      expect(game.ids(game.seats[1].exileCards)).toContain('interloper')
      game.state.activeSeatId = 2
      cast(game, 2, 'Vampire Nighthawk', 'nighthawk')
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 2, 'Vampire Interloper', 'interloper2')
      expect(game.state.stack).toHaveLength(2)
      settle(game)
      expect(game.seats[0].lifeTotal).toBe(22)
    })
    it('Skyfire Kirin may take a creature with the Spirit or Arcane spell\'s mana value until end of turn', () => {
      const game = table()
      game.put(1, 'Skyfire Kirin', 'kirin')
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      cast(game, 1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(game.state.stack).toHaveLength(1)
      settle(game)
      cast(game, 1, 'Glacial Ray', 'ray', { targetSeatId: 2 })
      expect(offered(game)).toEqual(['bears'])
      settle(game, ['bears', 'yes'])
      expect(game.onBattlefield(1, 'bears')).toBeDefined()
      expect(game.onBattlefield(2, 'giant')).toBeDefined()
    })
    it('Mishra searches the zones you choose for a card named like the artifact spell and puts it onto the battlefield', () => {
      const game = table()
      game.put(1, 'Mishra, Artificer Prodigy', 'mishra')
      game.put(1, 'Sol Ring', 'hand-ring', 'handCards')
      game.put(1, 'Sol Ring', 'deck-ring', 'mainDeck')
      game.put(1, 'Ornithopter', 'dead-thopter', 'graveyardCards')
      cast(game, 1, 'Sol Ring', 'ring')
      game.resolve()
      game.answer(1, { value: 'noLibrary' })
      expect(offered(game)).toEqual(['hand-ring', 'decline'])
      settle(game, ['hand-ring'])
      expect(game.onBattlefield(1, 'hand-ring')).toBeDefined()
      cast(game, 1, 'Ornithopter', 'thopter')
      game.resolve()
      game.answer(1, { value: 'none' })
      settle(game)
      expect(game.onBattlefield(1, 'dead-thopter')).toBeUndefined()
      cast(game, 1, 'Sol Ring', 'ring2')
      game.resolve()
      game.answer(1, { value: 'library' })
      expect(offered(game)).toContain('deck-ring')
      settle(game, ['deck-ring'])
      expect(game.onBattlefield(1, 'deck-ring')).toBeDefined()
    })
  })
})

describe("l4d-exile-returns-and-discards", () => {
  const table = makeTable
  // L4D: exiled until the next end step (Phelia's counter on the return, Identity Thief's copy), Scythe Specter's greatest discard.
  const NAMES = ['Phelia, Exuberant Shepherd', 'Identity Thief', 'Scythe Specter', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Sol Ring', 'Shivan Dragon', 'Lightning Bolt', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const pending = (game: any) => game.state.pendingKeywordChoice
  const choiceOptions = (game: any) => (pending(game)?.decision?.options ?? pending(game)?.options ?? []).map((option: any) => option.id ?? option.value)
  const answer = (game: any, value: string | string[]) => {
    expect(pending(game)).toBeTruthy()
    game.trigger(game.answer(pending(game).chooserSeatId, Array.isArray(value) ? { values: value } : { value }).events ?? [])
  }
  const settle = (game: any, answers: string[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || pending(game)); guard += 1) {
      if (!pending(game)) { game.resolve(); continue }
      const wanted = queue.shift()
      answer(game, wanted === undefined ? choiceOptions(game)[0] ?? 'yes' : wanted.includes(',') || wanted === '' ? (wanted ? wanted.split(',') : []) : wanted)
    }
  }
  // Passes priority (resolving what goes on the stack) until the turn reaches `step`.
  const passTo = (game: any, step: string) => {
    for (let guard = 0; guard < 80 && game.state.step !== step; guard += 1) {
      if (game.state.stack.length || pending(game)) settle(game)
      else runTo(game, step)
    }
  }
  const ids = (game: any, seat: number, zone = 'battlefieldCards') => game.seats[seat - 1][zone].map((card: any) => card.id)

  describe('L4D exiled until the next end step', () => {
    it('Phelia exiles another nonland permanent; it returns at the next end step, and a returned permanent of yours gives her a counter', () => {
      const game = table(cards)
      game.put(1, 'Phelia, Exuberant Shepherd', 'phelia')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Forest', 'their-forest')
      attack(game, 'phelia')
      // Nonland and other: not the Forest, not Phelia.
      expect(choiceOptions(game).sort()).toEqual(['giant', 'mine'])
      answer(game, ['mine'])
      settle(game)
      expect(ids(game, 1, 'exileCards')).toContain('mine')
      finishBlocks(game)
      passTo(game, 'endStep')
      settle(game)
      expect(ids(game, 1)).toContain('mine')
      expect(getCounterAmount(game.onBattlefield(1, 'phelia'), '+1/+1')).toBe(1)
      // An opponent's permanent returns under its owner's control: no counter.
      const theirs = table(cards)
      theirs.put(1, 'Phelia, Exuberant Shepherd', 'phelia')
      theirs.put(2, 'Hill Giant', 'giant')
      attack(theirs, 'phelia')
      answer(theirs, ['giant'])
      settle(theirs)
      expect(ids(theirs, 2, 'exileCards')).toContain('giant')
      finishBlocks(theirs)
      passTo(theirs, 'endStep')
      settle(theirs)
      expect(ids(theirs, 2)).toContain('giant')
      expect(getCounterAmount(theirs.onBattlefield(1, 'phelia'), '+1/+1')).toBe(0)
    })

    it('Identity Thief may exile another nontoken creature and becomes a copy of it until end of turn; the card returns at the next end step', () => {
      const game = table(cards)
      game.put(1, 'Identity Thief', 'thief')
      game.put(2, 'Serra Angel', 'angel')
      attack(game, 'thief')
      expect(choiceOptions(game)).toEqual(['angel'])
      answer(game, 'angel')
      settle(game, ['yes'])
      expect(ids(game, 2, 'exileCards')).toContain('angel')
      const thief = game.view(game.onBattlefield(1, 'thief'))
      expect(thief.name).toBe('Serra Angel')
      expect(Number(thief.power)).toBe(4)
      finishBlocks(game)
      passTo(game, 'endStep')
      settle(game)
      expect(ids(game, 2)).toContain('angel')
      const declined = table(cards)
      declined.put(1, 'Identity Thief', 'thief')
      declined.put(2, 'Serra Angel', 'angel')
      attack(declined, 'thief')
      answer(declined, 'angel')
      settle(declined, ['no'])
      expect(ids(declined, 2)).toContain('angel')
      expect(declined.view(declined.onBattlefield(1, 'thief')).name).toBe('Identity Thief')
    })
  })

  describe('L4D Scythe Specter', () => {
    const threePlayers = (game: any) => {
      const third = structuredClone(game.seats[1])
      Object.assign(third, { id: 3, resumeToken: 'seat-3', handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], lifeTotal: 20 })
      third.mainDeck = third.mainDeck.map((card: any, index: number) => ({ ...card, id: `deck-3-${index}`, ownerSeatId: 3 }))
      game.seats.push(third)
    }
    it('each opponent discards; only those who discarded the greatest mana value lose that much life', () => {
      const game = table(cards)
      threePlayers(game)
      game.put(1, 'Scythe Specter', 'specter')
      game.put(2, 'Shivan Dragon', 'dragon', 'handCards')
      game.put(3, 'Hill Giant', 'giant', 'handCards')
      attack(game, 'specter')
      finishBlocks(game)
      dealCombatDamage(game)
      settle(game)
      expect(ids(game, 2, 'graveyardCards')).toEqual(['dragon'])
      expect(ids(game, 3, 'graveyardCards')).toEqual(['giant'])
      // Seat 2 took 4 combat damage and discarded the greatest (6); seat 3 discarded a 4.
      expect(game.seats[1].lifeTotal).toBe(20 - 4 - 6)
      expect(game.seats[2].lifeTotal).toBe(20)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('a tie: every player who discarded the greatest mana value loses it; an empty hand discards nothing', () => {
      const game = table(cards)
      threePlayers(game)
      game.put(1, 'Scythe Specter', 'specter')
      game.put(2, 'Hill Giant', 'giant-2', 'handCards')
      game.put(3, 'Hill Giant', 'giant-3', 'handCards')
      attack(game, 'specter')
      finishBlocks(game)
      dealCombatDamage(game)
      settle(game)
      expect(game.seats[1].lifeTotal).toBe(20 - 4 - 4)
      expect(game.seats[2].lifeTotal).toBe(16)
      const empty = table(cards)
      empty.put(1, 'Scythe Specter', 'specter')
      attack(empty, 'specter')
      finishBlocks(empty)
      dealCombatDamage(empty)
      settle(empty)
      expect(empty.seats[1].lifeTotal).toBe(16)
    })
  })
})

describe("l5a-mana-spent-enters", () => {
  // L5A: enters triggers with an intervening "if {C} was spent to cast it": the trigger doesn't go on the stack without that mana.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Mountain', 'Sol Ring', 'Llanowar Elves', 'Lightning Bolt', 'Divination', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]), ...(misc as any[])].map((card) => card.name).concat(OTHERS))
  })

  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // A table where seat 1 has exactly this mana, and casts `name` with the given answers.
  function play(name: string, mana: Record<string, number>, targets: any = {}, answers: any[] = [], setup: (game: any) => void = () => {}) {
    const game = familyTable(cards)
    setup(game)
    game.seats[0].manaCounters = { ...ZERO, ...mana }
    const cast = game.castRaw(1, name, 'it', targets)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    return { game, stackedAfterResolve: game.state.stack.length, pending: () => game.state.pendingKeywordChoice }
  }
  const finish = (game: any, answers: any[] = []) => game.drain(answers)

  describe('L5A mana-spent enters triggers', () => {
    it('Tin Street Hooligan destroys a target artifact only when {G} was spent', () => {
      const paid = play('Tin Street Hooligan', { red: 1, green: 1 }, {}, [], (game) => game.put(2, 'Sol Ring', 'ring'))
      finish(paid.game)
      expect(paid.game.zone(2, 'graveyardCards')).toContain('ring')
      const unpaid = play('Tin Street Hooligan', { red: 2 }, {}, [], (game) => game.put(2, 'Sol Ring', 'ring'))
      expect(unpaid.game.state.stack.length).toBe(0)
      expect(unpaid.game.state.pendingKeywordChoice).toBeFalsy()
      expect(unpaid.game.zone(2, 'battlefieldCards')).toContain('ring')
    })

    it('Steamcore Weird deals 2 damage to any target only when {R} was spent', () => {
      const paid = play('Steamcore Weird', { blue: 1, red: 3 })
      finish(paid.game, ['2'])
      expect(paid.game.seats[1].lifeTotal).toBe(18)
      const unpaid = play('Steamcore Weird', { blue: 4 })
      expect(unpaid.game.state.stack.length).toBe(0)
      expect(unpaid.game.seats[1].lifeTotal).toBe(20)
    })

    it('Gruul Scrapper gains haste until end of turn only when {R} was spent', () => {
      const paid = play('Gruul Scrapper', { green: 1, red: 3 })
      finish(paid.game)
      expect(paid.game.view(paid.game.onBattlefield(1, 'it')).keywords).toContain('Haste')
      const unpaid = play('Gruul Scrapper', { green: 4 })
      finish(unpaid.game)
      expect(unpaid.game.view(unpaid.game.onBattlefield(1, 'it')).keywords ?? []).not.toContain('Haste')
    })

    it('Shrieking Grotesque makes a target player discard a card only when {B} was spent', () => {
      const setup = (game: any) => { game.put(2, 'Grizzly Bears', 'held', 'handCards') }
      const paid = play('Shrieking Grotesque', { white: 1, black: 2 }, {}, [], setup)
      finish(paid.game, ['2'])
      expect(paid.game.zone(2, 'graveyardCards')).toContain('held')
      const unpaid = play('Shrieking Grotesque', { white: 3 }, {}, [], setup)
      expect(unpaid.game.state.stack.length).toBe(0)
      expect(unpaid.game.zone(2, 'handCards')).toContain('held')
    })

    it('Ogre Savant returns a target creature to its owner\'s hand only when {U} was spent', () => {
      const setup = (game: any) => { game.put(2, 'Grizzly Bears', 'bears') }
      const paid = play('Ogre Savant', { red: 1, blue: 4 }, {}, [], setup)
      finish(paid.game, ['bears'])
      expect(paid.game.zone(2, 'handCards')).toContain('bears')
      const unpaid = play('Ogre Savant', { red: 5 }, {}, [], setup)
      expect(unpaid.game.state.stack.length).toBe(0)
      expect(unpaid.game.zone(2, 'battlefieldCards')).toContain('bears')
    })

    it('Revenant Patriarch makes a target player skip their next combat only when {W} was spent, and can\'t block', () => {
      const paid = play('Revenant Patriarch', { black: 1, white: 4 })
      finish(paid.game, ['2'])
      expect(JSON.stringify(paid.game.seats[1]) + JSON.stringify(paid.game.state)).toMatch(/skipNextCombatPhase/)
      expect(paid.game.view(paid.game.onBattlefield(1, 'it')).keywords).toContain("Can't block")
      const unpaid = play('Revenant Patriarch', { black: 5 })
      expect(unpaid.game.state.stack.length).toBe(0)
      expect(JSON.stringify(unpaid.game.seats[1]) + JSON.stringify(unpaid.game.state)).not.toMatch(/skipNextCombatPhase/)
    })

    it('The Mouth of Sauron mills three, then amasses Orcs by the instants and sorceries in that player\'s graveyard', () => {
      const run = (target: string) => {
        const { game } = play('The Mouth of Sauron', { blue: 1, black: 1, colorless: 3 }, {}, [], (game) => {
          game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards'); game.put(2, 'Divination', 'div', 'graveyardCards'); game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
          game.put(1, 'Island', 'mine', 'graveyardCards')
        })
        finish(game, [target])
        return game
      }
      const theirs = run('2')
      const army = theirs.seats[0].battlefieldCards.find((card: any) => /Army/.test(card.type_line))
      expect(theirs.seats[1].mainDeck.length).toBe(1)
      expect(army.plusOneCounters).toBe(2)
      // Targeting yourself counts your own graveyard (no instants or sorceries): the Army enters with no counters and dies.
      const own = run('1')
      expect(own.seats[0].battlefieldCards.some((card: any) => /Army/.test(card.type_line) && (card.plusOneCounters ?? 0) > 0)).toBe(false)
    })

    it('Sycorax Commander gives each opponent a villainous choice: discard the hand and draw one fewer, or take damage for the hand', () => {
      const hand = (game: any) => { for (const id of ['a', 'b', 'c']) game.put(2, 'Grizzly Bears', id, 'handCards') }
      const discard = play('Sycorax Commander', { black: 1, red: 1, colorless: 2 }, {}, [], hand)
      finish(discard.game, ['discard'])
      expect(discard.game.seats[1].handCards.length).toBe(2)
      expect(discard.game.zone(2, 'graveyardCards')).toHaveLength(3)
      expect(discard.game.seats[1].lifeTotal).toBe(20)
      const damage = play('Sycorax Commander', { black: 1, red: 1, colorless: 2 }, {}, [], hand)
      finish(damage.game, ['damage'])
      expect(damage.game.seats[1].lifeTotal).toBe(17)
      expect(damage.game.seats[1].handCards.length).toBe(3)
      // An empty hand: discarding draws nothing (not a negative number).
      const empty = play('Sycorax Commander', { black: 1, red: 1, colorless: 2 })
      finish(empty.game, ['discard'])
      expect(empty.game.seats[1].handCards.length).toBe(0)
    })

    it('Earthshaker Khenra stops a creature with power at most its own from blocking, and cannot target a bigger one', () => {
      const { game } = play('Earthshaker Khenra', { red: 2 }, {}, [], (game) => { game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Serra Angel', 'angel') })
      const offered = (game.state.pendingKeywordChoice?.decision?.options ?? game.state.pendingKeywordChoice?.options ?? []).map((option: any) => option.value ?? option.id)
      expect(offered).toContain('bears')
      expect(offered).not.toContain('angel')
      finish(game, ['bears'])
      expect(game.view(game.onBattlefield(2, 'bears')).keywords).toContain("Can't block")
      expect(game.view(game.onBattlefield(2, 'angel')).keywords ?? []).not.toContain("Can't block")
    })
  })
})

describe("l5b-enters-casts", () => {
  const family = __imp_family_2
  // L5B: enter triggers that cast a card without paying its mana cost, or let it be cast later.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Sol Ring', 'Lightning Bolt', 'Divination', 'Serra Angel', 'Ornithopter', 'Shivan Dragon']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
  })

  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  function play(name: string, mana: Record<string, number>, setup: (game: any) => void = () => {}, targets: any = {}, choices: any = {}) {
    const game = familyTable(cards)
    setup(game)
    game.seats[0].manaCounters = { ...ZERO, ...mana }
    const cast = game.castRaw(1, name, 'it', targets, choices)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    return game
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? game.state.pendingKeywordChoice?.options ?? []).map((option: any) => option.value ?? option.id)
  const show = (game: any) => JSON.stringify(game.state.pendingKeywordChoice)?.slice(0, 600)

  const bolt = (game: any, id = 'bolt', seat = 2, zone = 'graveyardCards') => game.put(seat, 'Lightning Bolt', id, zone)
  const ZONES = ['graveyardCards', 'handCards', 'exileCards', 'mainDeck']
  // The player casts the offered spell (the first one, or `name`) through the cast action, as the offer asks.
  function castOffered(game: any, targets: any = {}) {
    const choice = game.state.pendingKeywordChoice
    expect(choice?.decision?.type).toBe('castOffer')
    const option = choice.decision.options[0]
    const owner = game.seats.find((seat: any) => seat.id === option.seatId)
    const card = option.copy ? option.spellCard : ZONES.flatMap((zone) => owner[zone]).find((item: any) => item.id === option.id)
    const cast: any = castSpell(game.seats, game.state, choice.chooserSeatId, option.id, option.copy ? option.spellCard.rulesSpell : getCardSpellDefinition(card), targets,
      getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    game.drain()
    return cast
  }
  const decline = (game: any) => game.answer(game.state.pendingKeywordChoice.chooserSeatId, { value: 'decline' })
  // Resolve the stack and answer choices in order until a cast is offered (or nothing is left to do).
  function toOffer(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40; guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice?.decision?.type === 'castOffer') return
      if (choice) {
        const next = queue.shift() ?? (choice.decision?.options?.[0]?.value ?? choice.decision?.options?.[0]?.id)
        game.answer(choice.chooserSeatId, Array.isArray(next) ? { values: next, cardIds: next } : { value: next })
      } else if (game.state.stack.length) game.resolve()
      else return
    }
  }

  describe('L5B enter triggers that cast for free', () => {
    it('Spectral Arcanist offers only an instant or sorcery with mana value up to its Spirits, from any graveyard, and exiles it', () => {
      const game = play('Spectral Arcanist', { blue: 4 }, (g) => { bolt(g); g.put(1, 'Divination', 'div', 'graveyardCards'); g.put(1, 'Grizzly Bears', 'bears', 'graveyardCards') })
      game.resolve()
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['bolt'])
      castOffered(game, { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(2, 'exileCards')).toContain('bolt')
      expect(game.zone(2, 'graveyardCards')).not.toContain('bolt')
      // Declining the cast leaves the card where it was; with no Spirit-sized spell nothing is offered.
      const declined = play('Spectral Arcanist', { blue: 4 }, (g) => { bolt(g) })
      declined.resolve(); decline(declined)
      expect(declined.zone(2, 'graveyardCards')).toContain('bolt')
      const none = play('Spectral Arcanist', { blue: 4 }, (g) => { g.put(2, 'Divination', 'div', 'graveyardCards') })
      none.resolve()
      expect(offered(none)).toEqual([])
    })

    it('Scholar of the Lost Trove casts an artifact from your graveyard onto the battlefield, or an instant that is then exiled', () => {
      const ring = play('Scholar of the Lost Trove', { blue: 7 }, (g) => { g.put(1, 'Sol Ring', 'ring', 'graveyardCards'); g.put(1, 'Grizzly Bears', 'bears', 'graveyardCards') }, {})
      toOffer(ring, ['ring'])
      expect(ring.state.pendingKeywordChoice?.decision?.type ?? 'castOffer').toBe('castOffer')
      castOffered(ring)
      expect(ring.zone(1, 'battlefieldCards')).toContain('ring')
      const instant = play('Scholar of the Lost Trove', { blue: 7 }, (g) => { bolt(g, 'bolt', 1) })
      toOffer(instant, ['bolt'])
      castOffered(instant, { targetSeatId: 2 })
      expect(instant.seats[1].lifeTotal).toBe(17)
      expect(instant.zone(1, 'exileCards')).toContain('bolt')
      // A creature card isn't a legal target; an opponent's graveyard neither.
      const wrong = play('Scholar of the Lost Trove', { blue: 7 }, (g) => { g.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); bolt(g) })
      expect(wrong.state.stack.length).toBe(0)
    })

    it('Mindclaw Shaman casts an instant or sorcery from the opponent\'s revealed hand for free', () => {
      const game = play('Mindclaw Shaman', { red: 5 }, (g) => { bolt(g, 'bolt', 2, 'handCards'); g.put(2, 'Grizzly Bears', 'bears', 'handCards') })
      toOffer(game)
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      castOffered(game, { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(2, 'graveyardCards')).toContain('bolt')
      expect(game.zone(2, 'handCards')).toContain('bears')
    })

    it('Jace\'s Mindseeker mills five and casts an instant or sorcery from among them, not one already in the graveyard', () => {
      const game = play('Jace\'s Mindseeker', { blue: 6 }, (g) => { bolt(g, 'bolt', 2, 'mainDeck'); g.seats[1].mainDeck.reverse(); bolt(g, 'old', 2, 'graveyardCards') })
      toOffer(game)
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
      expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual(['bolt'])
      castOffered(game, { targetSeatId: 2 })
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['old', 'bolt']))
    })

    it('Breaching Dragonstorm exiles until a nonland card and casts it for free, or puts it into your hand when you don\'t', () => {
      const setup = (g: any) => { g.seats[0].mainDeck = []; g.put(1, 'Hill Giant', 'giant', 'mainDeck'); g.put(1, 'Island', 'land', 'mainDeck') }
      const cast = play('Breaching Dragonstorm', { red: 5 }, setup)
      toOffer(cast)
      expect(cast.zone(1, 'exileCards')).toContain('land')
      castOffered(cast)
      expect(cast.zone(1, 'battlefieldCards')).toContain('giant')
      const declined = play('Breaching Dragonstorm', { red: 5 }, setup)
      toOffer(declined); decline(declined); declined.drain()
      expect(declined.zone(1, 'handCards')).toContain('giant')
      expect(declined.zone(1, 'battlefieldCards')).not.toContain('giant')
      // A Dragon entering under your control returns it to hand; one an opponent controls does not.
      const dragons = play('Breaching Dragonstorm', { red: 5 }, (g) => { g.seats[0].mainDeck = [] })
      dragons.drain()
      dragons.enter('Shivan Dragon', 'theirs', 2)
      dragons.drain()
      expect(dragons.zone(1, 'battlefieldCards')).toContain('it')
      dragons.enter('Shivan Dragon', 'mine', 1)
      dragons.drain()
      expect(dragons.zone(1, 'handCards')).toContain('it')
      expect(dragons.zone(1, 'battlefieldCards')).not.toContain('it')
    })

    it('Scholar of Combustion exiles an instant or sorcery from your graveyard, or nothing, and only from your own graveyard', () => {
      const game = play('Scholar of Combustion', { red: 4 }, (g) => { bolt(g, 'bolt', 1) })
      game.drain(['bolt'])
      expect(game.zone(1, 'exileCards')).toContain('bolt')
      expect(game.seats[0].exileCards.find((card: any) => card.id === 'bolt').landImpulsePermission).toMatchObject({ kind: 'castNonland', duration: 'endOfNextTurn', controllerSeatId: 1 })
      const none = play('Scholar of Combustion', { red: 4 }, (g) => { bolt(g, 'bolt', 2) })
      none.drain()
      expect(none.zone(2, 'exileCards')).not.toContain('bolt')
    })

    it('Arcane Proxy copies an instant or sorcery with mana value at most its power, only when it was cast', () => {
      // Prototyped (2/1): mana value 1 or less.
      const prototyped = play('Arcane Proxy', { blue: 3 }, (g) => { bolt(g, 'bolt', 1); g.put(1, 'Divination', 'div', 'graveyardCards') }, {}, { prototype: true })
      toOffer(prototyped, ['bolt'])
      castOffered(prototyped, { targetSeatId: 2 })
      expect(prototyped.seats[1].lifeTotal).toBe(17)
      expect(prototyped.zone(1, 'exileCards')).toContain('bolt')
      // Not cast at all (put onto the battlefield): no trigger.
      const entered = familyTable(cards)
      bolt(entered, 'bolt', 1)
      entered.enter('Arcane Proxy', 'proxy')
      expect(entered.state.stack.length).toBe(0)
      // Cast for {7} (4/3): mana value 4 or less is allowed, so Divination is a target but a bigger spell isn't.
      const full = play('Arcane Proxy', { colorless: 7 }, (g) => { g.put(1, 'Divination', 'div', 'graveyardCards') })
      toOffer(full, ['div'])
      expect(full.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    })

    it('Rona exiles a historic card from your graveyard on request and lets you cast spells from among cards exiled with it', () => {
      const setup = (g: any) => { g.put(1, 'Sol Ring', 'ring', 'graveyardCards'); g.put(1, 'Grizzly Bears', 'bears', 'graveyardCards') }
      const game = play('Rona, Disciple of Gix', { blue: 1, black: 1, colorless: 1 }, setup)
      game.drain(['ring', 'yes'])
      expect(game.zone(1, 'exileCards')).toContain('ring')
      expect(game.seats[0].exileCards.find((card: any) => card.id === 'ring').landImpulsePermission).toMatchObject({ kind: 'castNonland', duration: 'whileYouControlSource' })
      // The activated ability exiles the top card of your library, with the same permission.
      const top = game.seats[0].mainDeck.at(-1).id
      game.find('it').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.act('it')
      expect(game.zone(1, 'exileCards')).toContain(top)
      expect(game.seats[0].exileCards.find((card: any) => card.id === top).landImpulsePermission).toMatchObject({ kind: 'castNonland' })
      // Declining leaves the card; a nonhistoric creature card is not a target.
      const declined = play('Rona, Disciple of Gix', { blue: 1, black: 1, colorless: 1 }, setup)
      declined.drain(['ring', 'no'])
      expect(declined.zone(1, 'graveyardCards')).toContain('ring')
      const none = play('Rona, Disciple of Gix', { blue: 1, black: 1, colorless: 1 }, (g) => { g.put(1, 'Grizzly Bears', 'bears', 'graveyardCards') })
      expect(none.state.stack.length).toBe(0)
    })
  })
})

describe("l5c-enters-pay-reflexive", () => {
  const family = __imp_family_3
  // L5C: enter triggers with a payment or a discard and a "when you do" reflexive trigger of their own.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Plains', 'Forest', 'Lightning Bolt', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
  })

  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  function play(name: string, mana: Record<string, number>, setup: (game: any) => void = () => {}) {
    const game = familyTable(cards)
    setup(game)
    game.seats[0].manaCounters = { ...ZERO, ...mana }
    const cast = game.castRaw(1, name, 'it', {})
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    return game
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.value ?? option.id)
  const token = (game: any, seat: number, name: string, id: string) => { const card = game.put(seat, name, id); card.isToken = true; return card }

  describe('L5C pay-then-reflexive enter triggers', () => {
    it('Young Necromancer exiles two cards from your graveyard, then returns a creature card that is still there', () => {
      const setup = (g: any) => { for (const [name, id] of [['Island', 'a'], ['Lightning Bolt', 'b'], ['Grizzly Bears', 'bears'], ['Hill Giant', 'giant']]) g.put(1, name, id, 'graveyardCards') }
      const game = play('Young Necromancer', { black: 1, colorless: 4 }, setup)
      game.resolve()
      game.answer(1, { value: 'yes' })
      game.answer(1, { values: ['a', 'b'], cardIds: ['a', 'b'] })
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['a', 'b']))
      // The reflexive trigger chooses its target now; the exiled cards are not among them.
      game.drain(['giant'])
      expect(game.zone(1, 'battlefieldCards')).toContain('giant')
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
      // Declining exiles nothing and returns nothing; with one card too few the trigger does nothing either.
      const declined = play('Young Necromancer', { black: 1, colorless: 4 }, setup)
      declined.drain(['no'])
      expect(declined.zone(1, 'exileCards')).toEqual([])
      expect(declined.zone(1, 'battlefieldCards')).not.toContain('giant')
      const few = play('Young Necromancer', { black: 1, colorless: 4 }, (g) => { g.put(1, 'Grizzly Bears', 'bears', 'graveyardCards') })
      few.drain(['yes'])
      expect(few.zone(1, 'battlefieldCards')).not.toContain('bears')
    })

    it('Dutiful Replicator: pay {1}, then copy a token you control that is not named Dutiful Replicator', () => {
      const setup = (g: any) => { token(g, 1, 'Grizzly Bears', 'tbears'); token(g, 1, 'Dutiful Replicator', 'treplicator'); token(g, 2, 'Hill Giant', 'tgiant'); g.put(1, 'Hill Giant', 'card') }
      const game = play('Dutiful Replicator', { colorless: 3 }, setup)
      game.resolve()
      game.mana()
      game.answer(1, { value: 'pay' })
      // Only your own token that isn't named Dutiful Replicator: not the Replicator token, not the opponent's, not a card.
      expect(offered(game)).toEqual(['tbears'])
      game.answer(1, { value: 'tbears' })
      game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Grizzly Bears')).toHaveLength(2)
      // Declining the payment makes no copy.
      const declined = play('Dutiful Replicator', { colorless: 3 }, setup)
      declined.resolve()
      declined.answer(1, { value: 'decline' })
      declined.drain()
      expect(declined.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Grizzly Bears')).toHaveLength(1)
      // Without a legal token nothing is put on the stack.
      const none = play('Dutiful Replicator', { colorless: 3 }, (g) => { g.put(1, 'Grizzly Bears', 'nontoken') })
      none.resolve(); none.mana(); none.answer(1, { value: 'pay' })
      expect(none.state.stack.length).toBe(0)
    })

    it('Boldwyr Heavyweights lets each opponent (not you) search for a creature card and put it onto the battlefield', () => {
      const game = play('Boldwyr Heavyweights', { red: 2, colorless: 2 }, (g) => { g.put(2, 'Hill Giant', 'giant', 'mainDeck'); g.put(1, 'Serra Angel', 'mine', 'mainDeck') })
      game.drain(['giant'])
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
      expect(game.zone(1, 'battlefieldCards')).not.toContain('mine')
      expect(game.zone(1, 'mainDeck')).toContain('mine')
      // An opponent may decline the search.
      const declined = play('Boldwyr Heavyweights', { red: 2, colorless: 2 }, (g) => { g.put(2, 'Hill Giant', 'giant', 'mainDeck') })
      declined.resolve()
      expect(resolveLandcycling(declined.seats[1], null, Math.random, false, declined.state, declined.seats).ok).toBe(true)
      expect(declined.zone(2, 'mainDeck')).toContain('giant')
    })

    it('Borderland Explorer: each player may discard, and only a player who discarded may search for a basic land', () => {
      const setup = (g: any) => { g.put(1, 'Grizzly Bears', 'mine', 'handCards'); g.put(2, 'Hill Giant', 'theirs', 'handCards'); g.put(1, 'Forest', 'forest1', 'mainDeck'); g.put(2, 'Forest', 'forest2', 'mainDeck') }
      const game = play('Borderland Explorer', { green: 1, colorless: 1 }, setup)
      game.resolve()
      game.answer(1, { value: 'mine' })
      game.answer(2, { value: 'decline' })
      game.drain(['forest1'])
      expect(game.zone(1, 'graveyardCards')).toContain('mine')
      expect(game.zone(1, 'handCards')).toContain('forest1')
      expect(game.zone(2, 'handCards')).toContain('theirs')
      expect(game.zone(2, 'handCards')).not.toContain('forest2')
    })

    it('Claim Jumper fetches Plains tapped only while an opponent controls more lands, up to twice', () => {
      const setup = (g: any) => { for (const id of ['p1', 'p2', 'p3']) g.put(1, 'Plains', id, 'mainDeck'); for (const id of ['l1', 'l2', 'l3']) g.put(2, 'Island', id) }
      const game = play('Claim Jumper', { white: 1, colorless: 2 }, setup)
      game.drain(['yes', 'p3', 'yes', 'p2'])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Plains')).toHaveLength(2)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Plains').every((card: any) => card.rotation === 90)).toBe(true)
      // Once the lands are level the second search doesn't happen.
      const level = play('Claim Jumper', { white: 1, colorless: 2 }, (g) => { for (const id of ['p1', 'p2', 'p3']) g.put(1, 'Plains', id, 'mainDeck'); g.put(2, 'Island', 'l1'); g.put(2, 'Island', 'l2') })
      level.drain(['yes', 'p3', 'yes', 'p2'].slice(0, 2))
      expect(level.seats[0].battlefieldCards.filter((card: any) => card.name === 'Plains')).toHaveLength(2)
      // No trigger without more lands on their side.
      const none = play('Claim Jumper', { white: 1, colorless: 2 }, (g) => { g.put(1, 'Plains', 'p1', 'mainDeck'); g.put(2, 'Island', 'l1'); g.put(1, 'Island', 'mine1') })
      expect(none.state.stack.length).toBe(0)
    })

    it('Cultivator Colossus puts lands from your hand onto the battlefield tapped, drawing and repeating while you do', () => {
      const game = play('Cultivator Colossus', { green: 3, colorless: 4 }, (g) => { g.put(1, 'Forest', 'f1'); g.put(1, 'Forest', 'f2'); g.put(1, 'Island', 'i1', 'handCards'); g.put(1, 'Island', 'i2', 'handCards'); g.put(1, 'Grizzly Bears', 'bears', 'handCards') })
      game.drain(['i1', 'i2', 'decline'])
      const tapped = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Island')
      expect(tapped).toHaveLength(2)
      expect(tapped.every((card: any) => card.rotation === 90)).toBe(true)
      // Two lands were drawn (one each time); the power and toughness follow the lands you control.
      expect(game.seats[0].handCards.filter((card: any) => card.name === 'Island')).toHaveLength(2)
      expect(game.view(game.onBattlefield(1, 'it')).power).toBe(4)
      // Declining at once draws nothing; a nonland card is not offered.
      const none = play('Cultivator Colossus', { green: 3, colorless: 4 }, (g) => { g.put(1, 'Forest', 'f1'); g.put(1, 'Grizzly Bears', 'bears', 'handCards') })
      expect(none.state.stack.length).toBe(1)
      none.resolve()
      expect(none.state.pendingKeywordChoice).toBeFalsy()
    })
  })
})

describe("l5d-enters-misc", () => {
  const family = __imp_family_4
  // L5D: single enter triggers: a granted combat-damage trigger, a hand exile paid back by a token, a creature card exiled for life.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Island', 'Serra Angel', 'Lightning Bolt']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
  })

  const ZERO = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  function play(name: string, mana: Record<string, number>, setup: (game: any) => void = () => {}) {
    const game = familyTable(cards)
    setup(game)
    game.seats[0].manaCounters = { ...ZERO, ...mana }
    const cast = game.castRaw(1, name, 'it', {})
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    return game
  }

  describe('L5D single enter triggers', () => {
    it('Subterfuge gives a creature flying and a draw-that-many trigger until end of turn', () => {
      const game = play('Subterfuge', { blue: 1, colorless: 4 }, (g) => { g.put(1, 'Hill Giant', 'giant').enteredTurnNumber = 0 })
      game.drain(['giant'])
      expect(game.view(game.onBattlefield(1, 'giant')).keywords).toContain('Flying')
      const before = game.seats[0].handCards.length
      game.attack('giant')
      game.dealCombatDamage()
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].handCards.length).toBe(before + 3)
      // Subterfuge itself is not the target of anything else: another creature has neither.
      expect(game.view(game.onBattlefield(1, 'it')).keywords ?? []).not.toContain('Flying')
    })

    it('Severance Priest exiles a nonland card from the revealed hand and pays an X/X Spirit to its owner when it leaves', () => {
      const setup = (g: any) => { g.put(2, 'Hill Giant', 'giant', 'handCards'); g.put(2, 'Island', 'land', 'handCards') }
      const game = play('Severance Priest', { white: 1, black: 1, green: 1 }, setup)
      game.drain(['2', ['giant']])
      expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(game.zone(2, 'handCards')).toEqual(['land'])
      game.kill('it')
      game.drain()
      const spirit = game.seats[1].battlefieldCards.find((card: any) => card.name === 'Spirit')
      expect(spirit).toBeTruthy()
      expect(game.view(spirit).power).toBe(4)
      expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Spirit')).toBe(false)
      // Choosing no card exiles nothing and leaves no token.
      const declined = play('Severance Priest', { white: 1, black: 1, green: 1 }, setup)
      declined.drain(['2', []])
      expect(declined.zone(2, 'exileCards')).toEqual([])
      declined.kill('it'); declined.drain()
      expect(declined.seats[1].battlefieldCards.some((card: any) => card.name === 'Spirit')).toBe(false)
    })

    it('Rotfeaster Maggot exiles a creature card from any graveyard and gains life equal to its toughness', () => {
      const game = play('Rotfeaster Maggot', { black: 1, colorless: 4 }, (g) => { g.put(2, 'Hill Giant', 'giant', 'graveyardCards'); g.put(1, 'Serra Angel', 'angel', 'graveyardCards'); g.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards') })
      game.drain(['giant'])
      expect(game.zone(2, 'exileCards')).toContain('giant')
      expect(game.seats[0].lifeTotal).toBe(23)
      // An instant isn't a creature card, so it isn't a target.
      const none = play('Rotfeaster Maggot', { black: 1, colorless: 4 }, (g) => { g.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards') })
      expect(none.state.stack.length).toBe(0)
    })

    it('Wall of Mourning exiles a face-down card per opponent, and at your end step with three different powers puts one into your hand', () => {
      const setup = (g: any) => { g.put(1, 'Grizzly Bears', 'bears'); g.put(1, 'Hill Giant', 'giant'); g.put(1, 'Serra Angel', 'angel') }
      const game = play('Wall of Mourning', { white: 1, colorless: 1 }, setup)
      game.drain()
      expect(game.seats[0].exileCards).toHaveLength(1)
      expect(game.seats[0].mainDeck).toHaveLength(3)
      const exiled = game.seats[0].exileCards[0].id
      game.step('postcombatMain'); game.drain()
      expect(game.zone(1, 'handCards')).toContain(exiled)
      expect(game.seats[0].exileCards).toHaveLength(0)
      // Only two different powers (the Wall's 0 and the Bears' 2): nothing goes on the stack.
      const few = play('Wall of Mourning', { white: 1, colorless: 1 }, (g) => { g.put(1, 'Grizzly Bears', 'bears') })
      few.drain()
      few.step('postcombatMain')
      expect(few.state.stack.length).toBe(0)
      expect(few.seats[0].exileCards).toHaveLength(1)
    })

    it('Jeleva exiles as many cards from each library as mana was spent, and may cast an instant or sorcery among them when it attacks', () => {
      const game = play('Jeleva, Nephalia\'s Scourge', { blue: 1, black: 1, red: 1, colorless: 1 }, (g) => { g.put(2, 'Lightning Bolt', 'bolt', 'mainDeck') })
      game.drain()
      expect(game.seats[0].exileCards).toHaveLength(4)
      expect(game.seats[1].exileCards).toHaveLength(4)
      expect(game.zone(2, 'exileCards')).toContain('bolt')
      game.find('it').enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.attack('it')
      if (game.state.stack.length && !game.state.pendingKeywordChoice) game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice?.decision?.type).toBe('castOffer')
      expect(choice.decision.options.map((option: any) => option.id)).toEqual(['bolt'])
      const card = game.seats[1].exileCards.find((item: any) => item.id === 'bolt')
      const cast: any = castSpell(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(card), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
    })
  })
})

describe("l6b-group-triggers", () => {
  // L6B: triggers on counters put on creatures, cards put into a graveyard, attackers with a count, and combat damage with the player bound.
  let cards: Map<string, any>
  const NAMES = ['The Earth King', 'Enduring Scalelord', 'Wildwood Scourge', 'Crawling Sensation', 'Moonshadow', 'Rev, Tithe Extractor', 'Venerated Rotpriest',
    'Spider-Man Noir', 'Lonis, Genetics Expert', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Forest', 'Island', 'Mountain', 'Plains', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const power = (game: any, id: string) => Number(game.view(game.find(id)).power)
  // Like game.drain, but the events of a pending choice's answer (a mill the player agreed to) trigger abilities too, as in the server.
  const drainWithEvents = (game: any, answers: string[]) => {
    const queue = [...answers]
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.value ?? option.id)
      const answered = game.answer(choice.chooserSeatId, { value: queue.shift() ?? options[0] })
      game.trigger(answered.events ?? [])
    }
  }
  const lands = (game: any, seatId: number) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => /\bLand\b/.test(card.type_line) && !card.isToken)

  describe('The Earth King', () => {
    it('creates a 4/4 Bear when it enters', () => {
      const game = table()
      game.run('The Earth King')
      const bear = game.tokens(1, 'Bear')[0]
      expect([power(game, bear.id), Number(game.view(bear).toughness)]).toEqual([4, 4])
    })
    it('fetches up to as many basic lands, tapped, as creatures with power 4 or greater attack', () => {
      const game = table()
      game.put(1, 'The Earth King', 'king')
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      for (const [id, name] of [['b1', 'Forest'], ['b2', 'Forest'], ['b3', 'Island']]) game.put(1, name, id, 'mainDeck')
      game.find('giant').plusOneCounters = 1
      game.find('bears').plusOneCounters = 2
      game.attack('giant', 'bears', 'king')
      expect(game.state.stack).toHaveLength(1)
      game.drain(['b1', 'b2'])
      const fetched = lands(game, 1).filter((card: any) => ['b1', 'b2'].includes(card.id))
      expect(fetched).toHaveLength(2)
      expect(fetched.every((card: any) => (card.rotation ?? 0) !== 0)).toBe(true)
    })
    it('does not trigger when only smaller creatures attack', () => {
      const game = table()
      game.put(1, 'The Earth King', 'king'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears', 'king')
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Enduring Scalelord', () => {
    it('may put a +1/+1 counter on itself when counters are put on another creature you control, not on itself', () => {
      const game = table()
      game.put(1, 'Enduring Scalelord', 'lord'); game.put(1, 'Spider-Man Noir', 'noir'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain(['yes'])
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(game.find('lord').plusOneCounters).toBe(1)
      const alone = table()
      alone.put(1, 'Enduring Scalelord', 'lord'); alone.put(1, 'Spider-Man Noir', 'noir')
      alone.attack('lord')
      alone.drain()
      expect(alone.find('lord').plusOneCounters).toBe(1)
      expect(alone.state.stack).toHaveLength(0)
    })
    it('may decline', () => {
      const game = table()
      game.put(1, 'Enduring Scalelord', 'lord'); game.put(1, 'Spider-Man Noir', 'noir'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain(['no'])
      expect(game.find('lord').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('Wildwood Scourge', () => {
    it('enters with X counters and grows when counters are put on another non-Hydra creature you control', () => {
      const game = table()
      game.put(1, 'Spider-Man Noir', 'noir'); game.put(1, 'Grizzly Bears', 'bears')
      game.run('Wildwood Scourge', {}, { xValue: 3 })
      const scourge = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Wildwood Scourge')
      expect(scourge.plusOneCounters).toBe(3)
      game.attack('bears')
      game.drain()
      expect(scourge.plusOneCounters).toBe(4)
    })
    it('ignores counters on a Hydra', () => {
      const game = table()
      game.put(1, 'Wildwood Scourge', 'scourge').plusOneCounters = 2
      game.put(1, 'Wildwood Scourge', 'hydra').plusOneCounters = 2
      game.put(1, 'Spider-Man Noir', 'noir')
      game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      expect(game.find('scourge').plusOneCounters).toBe(3)
      expect(game.find('hydra').plusOneCounters).toBe(3)
      const hydraOnly = table()
      hydraOnly.put(1, 'Wildwood Scourge', 'scourge').plusOneCounters = 2
      hydraOnly.put(1, 'Wildwood Scourge', 'hydra').plusOneCounters = 2
      hydraOnly.put(1, 'Spider-Man Noir', 'noir')
      hydraOnly.find('noir').rotation = 0
      hydraOnly.trigger([{ type: 'counter-added', cardId: 'hydra', seatId: 1, counterType: '+1/+1', amount: 1, putBySeatId: 1 }])
      expect(hydraOnly.state.stack).toHaveLength(0)
    })
  })

  describe('Crawling Sensation', () => {
    it('creates one Insect when lands are milled into your graveyard, and no more the same turn', () => {
      const game = table()
      game.put(1, 'Crawling Sensation', 'sensation')
      game.step('untap', 1)
      drainWithEvents(game, ['yes'])
      expect(game.zone(1, 'graveyardCards')).toHaveLength(2)
      expect(game.tokens(1, 'Insect')).toHaveLength(1)
    })
    it('creates nothing when the upkeep mill is declined or a nonland card is milled', () => {
      const declined = table()
      declined.put(1, 'Crawling Sensation', 'sensation')
      declined.step('untap', 1)
      drainWithEvents(declined, ['no'])
      expect(declined.tokens(1, 'Insect')).toHaveLength(0)
      const spell = table()
      spell.put(1, 'Crawling Sensation', 'sensation')
      spell.seats[0].mainDeck.splice(0, 4, ...['a', 'b'].map((id) => ({ ...structuredClone(cards.get('Grizzly Bears')), id, ownerSeatId: 1 })))
      spell.step('untap', 1)
      drainWithEvents(spell, ['yes'])
      expect(spell.tokens(1, 'Insect')).toHaveLength(0)
    })
  })

  describe('Moonshadow', () => {
    it('enters with six -1/-1 counters and loses one for permanent cards put into your graveyard, once for the batch', () => {
      const game = table()
      game.put(1, 'Crawling Sensation', 'sensation')
      game.run('Moonshadow')
      const shadow = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Moonshadow')
      expect(shadow.counters?.['-1/-1'] ?? shadow.minusOneCounters).toBeDefined()
      expect(power(game, shadow.id)).toBe(1)
      game.step('untap', 1)
      drainWithEvents(game, ['yes'])
      // Two lands milled together: one trigger, one counter removed.
      expect(power(game, shadow.id)).toBe(2)
    })
  })

  describe('Moonshadow without -1/-1 counters', () => {
    it('does nothing when it has no -1/-1 counter', () => {
      const game = table()
      game.put(1, 'Crawling Sensation', 'sensation')
      const shadow = game.put(1, 'Moonshadow', 'shadow')
      expect(power(game, 'shadow')).toBe(7)
      game.step('untap', 1)
      drainWithEvents(game, ['yes'])
      expect(power(game, shadow.id)).toBe(7)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(2)
    })
  })

  describe('Rev, Tithe Extractor', () => {
    it('gives a creature deathtouch when you attack, and on combat damage makes a Treasure and exiles the top card face down to cast', () => {
      const game = table()
      game.put(1, 'Rev, Tithe Extractor', 'rev'); game.put(1, 'Grizzly Bears', 'bears')
      const library = game.seats[1].mainDeck.length
      game.attack('bears')
      game.drain(['bears'])
      expect(game.view(game.find('bears')).keywords).toContain('Deathtouch')
      game.dealCombatDamage()
      game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
      expect(library - game.seats[1].mainDeck.length).toBe(1)
      expect(game.seats[0].exileCards.length + game.seats[1].exileCards.length).toBe(1)
    })
    it('does nothing when no creature deals combat damage to a player', () => {
      const game = table()
      game.put(1, 'Rev, Tithe Extractor', 'rev'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain(['bears'])
      expect(game.tokens(1, 'Treasure')).toHaveLength(0)
    })
  })

  describe('Venerated Rotpriest', () => {
    it('gives target opponent a poison counter when a spell targets a creature you control, and not for an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Venerated Rotpriest', 'priest'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      const cast = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' })
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.drain()
      expect(game.seats[1].poisonCounters).toBe(1)
      expect(game.seats[0].poisonCounters ?? 0).toBe(0)
      const none = table()
      none.put(1, 'Venerated Rotpriest', 'priest'); none.put(2, 'Hill Giant', 'giant')
      const bolt = none.castRaw(1, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' })
      none.trigger(bolt.events ?? [])
      expect(none.state.stack.filter((item: any) => item.sourceCardId === 'priest')).toHaveLength(0)
    })
  })

  describe('Lonis, Genetics Expert', () => {
    it('costs {1} and two hybrid {G/U} symbols', () => {
      const game = table()
      game.state.stack.length = 0
      const mana = { white: 0, blue: 1, black: 0, red: 0, green: 2, colorless: 0 }
      game.seats[0].manaCounters = { ...mana }
      const spell = game.castRaw(1, 'Lonis, Genetics Expert', 'lonis', {}, { hybridManaPayments: ['green', 'blue'] })
      expect(spell.ok, spell.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).reduce((a: number, b: any) => a + b, 0)).toBe(0)
    })
    it('investigates that many times when evolve puts counters on it, and puts a counter on another creature when you sacrifice a Clue', () => {
      const game = table()
      game.put(1, 'Lonis, Genetics Expert', 'lonis'); game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Hill Giant', 'giant')
      game.drain()
      expect(game.find('lonis').plusOneCounters).toBe(1)
      expect(game.tokens(1, 'Clue')).toHaveLength(1)
      // Sacrificing the Clue: a counter on another target creature, not on Lonis.
      const clue = game.tokens(1, 'Clue')[0]
      // (The activation queues the sacrifice trigger itself.)
      expect(game.activate(clue.id).ok).toBe(true)
      game.drain(['bears'])
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('does not investigate for a creature that is no bigger', () => {
      const game = table()
      game.put(1, 'Lonis, Genetics Expert', 'lonis')
      game.find('lonis').plusOneCounters = 1
      game.enter('Grizzly Bears', 'bears')
      game.drain()
      expect(game.tokens(1, 'Clue')).toHaveLength(0)
    })
  })
})

describe("l7a-beginning-of-conditions", () => {
  // L7A: "at the beginning of ..." enchantments and creatures: upkeep and end-step triggers with counts, conditions and payments.
  let cards: Map<string, any>
  const NAMES = ['Sygg, River Cutthroat', 'Spiritual Sanctuary', 'Rivalry', 'Greener Pastures', 'Queen Marchesa', 'Slaughter Pact', 'Intervention Pact', 'Pact of Negation',
    "Summoner's Pact", 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain', 'Forest', 'Plains', 'Swamp', 'Shock', 'Llanowar Elves']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: options.includes('no') || !options.length ? 'no' : options[0] })
      }
      else game.resolve()
    }
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const upkeep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'untap', seatId); drain(game, answers) }
  const endStep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'postcombatMain', seatId); drain(game, answers) }
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  const hand = (game: any, seatId: number, count: number) => { for (let i = 0; i < count; i += 1) game.put(seatId, 'Island', `h${seatId}-${i}`, 'handCards') }

  const lost = (game: any, index: number) => game.seats[index].isEliminated === true || game.seats[index].pendingLossReason !== undefined || game.state.gameOver === true
  const lands = (game: any, seatId: number, count: number) => { for (let i = 0; i < count; i += 1) game.put(seatId, 'Mountain', `land${seatId}-${i}`) }
  const yes = [{ value: 'yes' }]

  describe('L7A Sygg, River Cutthroat', () => {
    it('draws at an end step when an opponent lost 3 or more life this turn, only if you say yes', () => {
      const game = table()
      game.put(1, 'Sygg, River Cutthroat', 'sygg')
      game.state.lifeLostBySeatThisTurn = { 2: 3 }
      game.state.lifeLostTotalThisTurn = 3
      endStep(game, 2, yes)
      expect(game.seats[0].handCards).toHaveLength(1)
      endStep(game, 1, [{ value: 'no' }])
      expect(game.seats[0].handCards).toHaveLength(1)
    })
    it('does nothing for 2 life, or when only you lost the life', () => {
      const game = table()
      game.put(1, 'Sygg, River Cutthroat', 'sygg')
      game.state.lifeLostBySeatThisTurn = { 2: 2 }
      endStep(game, 2, yes)
      expect(game.seats[0].handCards).toHaveLength(0)
      game.state.lifeLostBySeatThisTurn = { 1: 5 }
      endStep(game, 1, yes)
      expect(game.seats[0].handCards).toHaveLength(0)
    })
  })

  describe('L7A Spiritual Sanctuary', () => {
    it("gains the upkeep player 1 life when they control a Plains, not otherwise or for another player's Plains", () => {
      const game = table()
      game.put(1, 'Spiritual Sanctuary', 'sanctuary')
      game.put(2, 'Plains', 'plains2')
      upkeep(game, 2)
      expect(game.seats[1].lifeTotal).toBe(21)
      upkeep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.put(1, 'Plains', 'plains1')
      upkeep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(21)
    })
  })

  describe('L7A Rivalry', () => {
    it('deals 2 to the upkeep player who controls more lands than each other player, not on a tie', () => {
      const game = table()
      game.put(1, 'Rivalry', 'rivalry')
      lands(game, 1, 2)
      lands(game, 2, 1)
      upkeep(game, 2)
      expect(game.seats[1].lifeTotal).toBe(20)
      upkeep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(18)
      lands(game, 2, 1)
      upkeep(game, 1)
      expect(game.seats[0].lifeTotal).toBe(18)
    })
  })

  describe('L7A Greener Pastures', () => {
    it('makes the upkeep player with the most lands a Saproling, and nobody on a tie', () => {
      const game = table()
      game.put(1, 'Greener Pastures', 'pastures')
      lands(game, 2, 3)
      lands(game, 1, 1)
      upkeep(game, 2)
      expect(named(game, 2, 'Saproling')).toHaveLength(1)
      expect(named(game, 1, 'Saproling')).toHaveLength(0)
      upkeep(game, 1)
      expect(named(game, 1, 'Saproling')).toHaveLength(0)
      lands(game, 1, 2)
      upkeep(game, 2)
      expect(named(game, 2, 'Saproling')).toHaveLength(1)
    })
  })

  describe('L7A Queen Marchesa', () => {
    it('makes a hasty deathtouch Assassin at your upkeep while an opponent is the monarch, and not when you are', () => {
      const game = table()
      game.put(1, 'Queen Marchesa', 'marchesa')
      game.state.monarchSeatId = 1
      upkeep(game, 1)
      expect(named(game, 1, 'Assassin')).toHaveLength(0)
      game.state.monarchSeatId = 2
      upkeep(game, 2)
      expect(named(game, 1, 'Assassin')).toHaveLength(0)
      upkeep(game, 1)
      const [token] = named(game, 1, 'Assassin')
      expect(token).toBeTruthy()
      expect(game.view(token).keywords).toEqual(expect.arrayContaining(['Deathtouch', 'Haste']))
    })
    it('makes you the monarch when it enters', () => {
      const game = table()
      { const c = game.cast(1, 'Queen Marchesa', 'marchesa'); expect(c.ok, c.error).toBe(true) }
      drain(game)
      drain(game)
      expect(game.state.monarchSeatId).toBe(1)
    })
  })

  describe('L7A Pacts', () => {
    it('Slaughter Pact destroys a nonblack creature only, and loses the game at your next upkeep unless you pay', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      { const c = game.cast(1, 'Slaughter Pact', 'pact', { targetCardId: 'bears' }); expect(c.ok, c.error).toBe(true) }
      drain(game)
      expect(game.seats[1].graveyardCards.map((card: any) => card.name)).toContain('Grizzly Bears')
      upkeep(game, 2)
      expect(lost(game, 0)).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      upkeep(game, 1, [{ value: 'decline' }])
      expect(lost(game, 0)).toBe(true)
    })
    it('paying the Pact cost at the upkeep keeps you in the game', () => {
      const game = table()
      expect(game.cast(1, 'Pact of Negation', 'pact', {}).ok).toBe(false)
      const swamp = table()
      swamp.put(2, 'Grizzly Bears', 'bears')
      { const c = swamp.cast(1, 'Slaughter Pact', 'pact', { targetCardId: 'bears' }); expect(c.ok, c.error).toBe(true) }
      drain(swamp)
      nextStep(swamp, 'untap', 1)
      swamp.seats[0].manaCounters = { white: 0, blue: 0, black: 3, red: 0, green: 0, colorless: 0 }
      drain(swamp, [{ value: 'pay' }])
      expect(lost(swamp, 0)).toBe(false)
      expect(swamp.seats[0].manaCounters.black).toBe(0)
    })
    it('Pact of Negation counters a spell and has the same upkeep payment', () => {
      const game = table()
      game.put(2, 'Shock', 'shock', 'handCards')
      game.state.prioritySeatId = 2
      game.state.activeSeatId = 2
      { const c = game.cast(2, 'Shock', 'shock2', { targetSeatId: 1 }); expect(c.ok, c.error).toBe(true) }
      const spellObject = game.state.stack.at(-1)
      const cast = game.cast(1, 'Pact of Negation', 'negation', { stackObjectId: spellObject.id })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      upkeep(game, 1, [{ value: 'decline' }])
      expect(lost(game, 0)).toBe(true)
    })
    it("Summoner's Pact finds a green creature, and Intervention Pact can be cast", () => {
      const game = table()
      game.put(1, 'Llanowar Elves', 'elves', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      { const c = game.cast(1, "Summoner's Pact", 'pact'); expect(c.ok, c.error).toBe(true) }
      game.resolve()
      expect(game.seats[0].pendingLandcycling?.candidateCardIds.sort()).toEqual(['bears', 'elves'])
      ;(resolveLandcycling as any)(game.seats[0], 'elves', undefined, false, game.state, game.seats)
      expect(game.seats[0].handCards.map((card: any) => card.name)).toContain('Llanowar Elves')
      expect(game.seats[0].handCards.map((card: any) => card.name)).not.toContain('Grizzly Bears')
      const other = table()
      { const c = other.cast(1, 'Intervention Pact', 'pact'); expect(c.ok, c.error).toBe(true) }
    })
  })
})

describe("l7b-beginning-of-choices", () => {
  // L7B: "at the beginning of ..." enchantments and creatures: upkeep and end-step triggers with counts, conditions and payments.
  let cards: Map<string, any>
  const NAMES = ['Canyon Crab', 'Inventive Wingsmith', 'Rakdos, Patron of Chaos', 'Gravestorm', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain', 'Forest', 'Plains', 'Swamp', 'Shock', 'Llanowar Elves']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: options.includes('no') || !options.length ? 'no' : options[0] })
      }
      else game.resolve()
    }
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const upkeep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'untap', seatId); drain(game, answers) }
  const endStep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'postcombatMain', seatId); drain(game, answers) }
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  const hand = (game: any, seatId: number, count: number) => { for (let i = 0; i < count; i += 1) game.put(seatId, 'Island', `h${seatId}-${i}`, 'handCards') }

  const yes = [{ value: 'yes' }]
  const names = (cards: any[]) => cards.map((card: any) => card.name)

  describe('L7B Canyon Crab', () => {
    it('loots at your end step only if you cast no spell from your hand this turn', () => {
      const quiet = table()
      quiet.put(1, 'Canyon Crab', 'crab')
      quiet.put(1, 'Swamp', 'discard-me', 'handCards')
      endStep(quiet, 1)
      expect(quiet.seats[0].handCards).toHaveLength(1)
      expect(quiet.seats[0].graveyardCards).toHaveLength(1)
      const busy = table()
      busy.put(1, 'Canyon Crab', 'crab')
      { const c = busy.cast(1, 'Shock', 'shock', { targetSeatId: 2 }); expect(c.ok, c.error).toBe(true) }
      drain(busy)
      const handBefore = busy.seats[0].handCards.length
      endStep(busy, 1)
      expect(busy.seats[0].handCards).toHaveLength(handBefore)
    })
    it('does not trigger at an opponent end step and pumps +2/-2', () => {
      const game = table()
      game.put(1, 'Canyon Crab', 'crab')
      endStep(game, 2)
      expect(game.seats[0].handCards).toHaveLength(0)
      game.seats[0].manaCounters = { white: 0, blue: 5, black: 0, red: 0, green: 0, colorless: 5 }
      game.state.prioritySeatId = 1
      game.state.activeSeatId = 1
      const activated = game.activate('crab')
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'crab')).power).toBe(2)
      expect(game.view(game.onBattlefield(1, 'crab')).toughness).toBe(3)
    })
  })

  describe('L7B Inventive Wingsmith', () => {
    it('gets one flying counter at your end step when you cast nothing from hand, and no second one', () => {
      const game = table()
      game.put(1, 'Inventive Wingsmith', 'smith')
      endStep(game, 1)
      expect(getCounterAmount(game.onBattlefield(1, 'smith'), 'flying')).toBe(1)
      endStep(game, 1)
      expect(getCounterAmount(game.onBattlefield(1, 'smith'), 'flying')).toBe(1)
    })
    it('gets none after you cast a spell from your hand, or at an opponent end step', () => {
      const game = table()
      game.put(1, 'Inventive Wingsmith', 'smith')
      { const c = game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }); expect(c.ok, c.error).toBe(true) }
      drain(game)
      endStep(game, 1)
      expect(getCounterAmount(game.onBattlefield(1, 'smith'), 'flying')).toBe(0)
      const other = table()
      other.put(1, 'Inventive Wingsmith', 'smith')
      endStep(other, 2)
      expect(getCounterAmount(other.onBattlefield(1, 'smith'), 'flying')).toBe(0)
    })
  })

  describe("L7B Rakdos, Patron of Chaos", () => {
    const setup = (permanents: number) => {
      const game = table()
      game.put(1, 'Rakdos, Patron of Chaos', 'rakdos')
      for (let i = 0; i < permanents; i += 1) game.put(2, 'Grizzly Bears', `bears${i}`)
      game.put(2, 'Island', 'island')
      return game
    }
    it('lets the opponent sacrifice two nonland permanents, and then you draw nothing', () => {
      const game = setup(3)
      endStep(game, 1, [{ value: '2' }, { value: 'sacrifice' }, { values: ['bears0', 'bears1'] }])
      expect(names(game.seats[1].graveyardCards)).toEqual(['Grizzly Bears', 'Grizzly Bears'])
      expect(game.seats[0].handCards).toHaveLength(0)
    })
    it('draws you two cards when the opponent declines, or has fewer than two such permanents', () => {
      const declined = setup(3)
      endStep(declined, 1, [{ value: '2' }, { value: 'decline' }])
      expect(declined.seats[0].handCards).toHaveLength(2)
      expect(declined.seats[1].battlefieldCards).toHaveLength(4)
      const poor = setup(1)
      endStep(poor, 1)
      expect(poor.seats[0].handCards).toHaveLength(2)
    })
  })

  describe('L7B Gravestorm', () => {
    it('lets the opponent exile a card from their graveyard instead of your draw', () => {
      const game = table()
      game.put(1, 'Gravestorm', 'storm')
      game.put(2, 'Island', 'gy', 'graveyardCards')
      upkeep(game, 1, [{ value: '2' }, { values: ['gy'] }])
      expect(game.seats[1].graveyardCards).toHaveLength(0)
      expect(game.seats[1].exileCards.map((card: any) => card.id)).toContain('gy')
      expect(game.seats[0].handCards).toHaveLength(0)
    })
    it('lets you draw when they decline or have no card, and not at their upkeep', () => {
      const game = table()
      game.put(1, 'Gravestorm', 'storm')
      game.put(2, 'Island', 'gy', 'graveyardCards')
      upkeep(game, 1, [{ value: '2' }, { values: [] }, yes[0]])
      expect(game.seats[1].graveyardCards).toHaveLength(1)
      expect(game.seats[0].handCards).toHaveLength(1)
      upkeep(game, 2)
      expect(game.seats[0].handCards).toHaveLength(1)
      const empty = table()
      empty.put(1, 'Gravestorm', 'storm')
      upkeep(empty, 1, [{ value: '2' }, yes[0]])
      expect(empty.seats[0].handCards).toHaveLength(1)
    })
  })
})

describe("l7c-beginning-of-checks", () => {
  // L7C: "at the beginning of ..." enchantments and creatures: upkeep and end-step triggers with counts, conditions and payments.
  let cards: Map<string, any>
  const NAMES = ['Ripples of Undeath', 'Hedron Alignment', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain', 'Forest', 'Plains', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: options.includes('no') || !options.length ? 'no' : options[0] })
      }
      else game.resolve()
    }
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const upkeep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'untap', seatId); drain(game, answers) }
  const endStep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'postcombatMain', seatId); drain(game, answers) }
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  const hand = (game: any, seatId: number, count: number) => { for (let i = 0; i < count; i += 1) game.put(seatId, 'Island', `h${seatId}-${i}`, 'handCards') }

  const yes = [{ value: 'yes' }]

  describe('L7C Ripples of Undeath', () => {
    it('mills three, and for {1} and 3 life puts one of them into your hand', () => {
      const game = table()
      game.put(1, 'Ripples of Undeath', 'ripples')
      game.seats[0].mainDeck = ['a', 'b', 'c', 'd'].map((id) => ({ ...structuredClone(game.seats[0].mainDeck[0]), id }))
      nextStep(game, 'draw', 1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      drain(game, [{ value: 'pay' }, { values: ['b'] }])
      expect(game.seats[0].graveyardCards).toHaveLength(2)
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['b'])
      expect(game.seats[0].lifeTotal).toBe(17)
    })
    it('keeps all three milled cards in the graveyard when you decline, and cannot pay with 2 life', () => {
      const declined = table()
      declined.put(1, 'Ripples of Undeath', 'ripples')
      nextStep(declined, 'draw', 1)
      drain(declined, [{ value: 'decline' }])
      expect(declined.seats[0].graveyardCards).toHaveLength(3)
      expect(declined.seats[0].handCards).toHaveLength(0)
      const weak = table()
      weak.put(1, 'Ripples of Undeath', 'ripples')
      weak.seats[0].lifeTotal = 2
      nextStep(weak, 'draw', 1)
      drain(weak, [{ value: 'pay' }])
      expect(weak.seats[0].graveyardCards).toHaveLength(3)
      expect(weak.seats[0].lifeTotal).toBe(2)
    })
  })

  describe('L7C Hedron Alignment', () => {
    const alignment = (game: any, zone: string, id: string) => game.put(1, 'Hedron Alignment', id, zone)
    it('wins at your upkeep with a Hedron Alignment in exile, hand, graveyard and on the battlefield', () => {
      const game = table()
      alignment(game, 'battlefieldCards', 'bf')
      alignment(game, 'handCards', 'hd')
      alignment(game, 'graveyardCards', 'gy')
      alignment(game, 'exileCards', 'ex')
      upkeep(game, 1, yes)
      expect(game.state.gameOver).toBe(true)
      expect(game.state.winnerSeatId).toBe(1)
    })
    it('does not win with a zone missing, or when you decline, or on an opponent upkeep', () => {
      const missing = table()
      alignment(missing, 'battlefieldCards', 'bf')
      alignment(missing, 'handCards', 'hd')
      alignment(missing, 'graveyardCards', 'gy')
      upkeep(missing, 1, yes)
      expect(missing.state.gameOver).not.toBe(true)
      expect(missing.state.winnerSeatId).toBeUndefined()
      const full = table()
      alignment(full, 'battlefieldCards', 'bf')
      alignment(full, 'handCards', 'hd')
      alignment(full, 'graveyardCards', 'gy')
      alignment(full, 'exileCards', 'ex')
      upkeep(full, 2, yes)
      expect(full.state.gameOver).not.toBe(true)
      upkeep(full, 1, [{ value: 'no' }])
      expect(full.state.gameOver).not.toBe(true)
    })
  })
})

describe("l7d-beginning-of-each-player", () => {
  // L7D: "at the beginning of ..." enchantments and creatures: upkeep and end-step triggers with counts, conditions and payments.
  let cards: Map<string, any>
  const NAMES = ['Keldon Twilight', 'Mist of Stagnation', 'Cabal Therapist', 'Shock', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain', 'Forest', 'Plains', 'Swamp']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: options.includes('no') || !options.length ? 'no' : options[0] })
      }
      else game.resolve()
    }
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const upkeep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'untap', seatId); drain(game, answers) }
  const endStep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'postcombatMain', seatId); drain(game, answers) }
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  const hand = (game: any, seatId: number, count: number) => { for (let i = 0; i < count; i += 1) game.put(seatId, 'Island', `h${seatId}-${i}`, 'handCards') }

  const yes = [{ value: 'yes' }]
  const names = (cards: any[]) => cards.map((card: any) => card.name)

  describe('L7D Keldon Twilight', () => {
    it('makes the ending player sacrifice a creature they controlled since the turn began when nothing attacked', () => {
      const game = table()
      game.put(1, 'Keldon Twilight', 'twilight')
      game.put(2, 'Grizzly Bears', 'old')
      endStep(game, 2, [{ values: ['old'] }])
      expect(names(game.seats[1].graveyardCards)).toEqual(['Grizzly Bears'])
      const own = table()
      own.put(1, 'Keldon Twilight', 'twilight')
      own.put(1, 'Hill Giant', 'giant')
      own.put(2, 'Grizzly Bears', 'bears')
      endStep(own, 1)
      expect(names(own.seats[0].graveyardCards)).toEqual(['Hill Giant'])
      expect(own.seats[1].graveyardCards).toHaveLength(0)
    })
    it('does nothing when a creature attacked, and ignores a creature that came this turn', () => {
      const attacked = table()
      attacked.put(1, 'Keldon Twilight', 'twilight')
      attacked.put(2, 'Grizzly Bears', 'old')
      attacked.state.attackedCreatureEntriesThisTurn = [{ cardId: 'old', seatId: 2 }]
      endStep(attacked, 2)
      expect(attacked.seats[1].graveyardCards).toHaveLength(0)
      const fresh = table()
      fresh.put(1, 'Keldon Twilight', 'twilight')
      fresh.put(2, 'Grizzly Bears', 'fresh')
      fresh.state.controlContinuityTurnNumber = fresh.state.turnNumber
      fresh.state.cardsEnteredOrChangedControlThisTurn = ['fresh']
      endStep(fresh, 2)
      expect(fresh.seats[1].graveyardCards).toHaveLength(0)
    })
  })

  describe('L7D Mist of Stagnation', () => {
    it("keeps permanents tapped in their controllers' untap steps", () => {
      const game = table()
      game.put(1, 'Mist of Stagnation', 'mist')
      game.put(2, 'Island', 'a')
      game.put(2, 'Grizzly Bears', 'bears')
      game.onBattlefield(2, 'a').rotation = 90
      game.onBattlefield(2, 'bears').rotation = 90
      refreshBattlefieldRuleEffects(game.seats, game.state)
      game.state = Object.assign(game.state, beginTurn(game.seats, game.state, 2))
      expect(game.onBattlefield(2, 'a').rotation).toBe(90)
      expect(game.onBattlefield(2, 'bears').rotation).toBe(90)
      const bare = table()
      bare.put(2, 'Island', 'a')
      bare.onBattlefield(2, 'a').rotation = 90
      bare.state = Object.assign(bare.state, beginTurn(bare.seats, bare.state, 2))
      expect(bare.onBattlefield(2, 'a').rotation).toBe(0)
    })
    it('stops untapping and lets the upkeep player untap a permanent for each card in their graveyard', () => {
      const game = table()
      game.put(1, 'Mist of Stagnation', 'mist')
      game.put(2, 'Island', 'a')
      game.put(2, 'Island', 'b')
      game.put(2, 'Island', 'c')
      for (const id of ['a', 'b', 'c']) game.onBattlefield(2, id).rotation = 90
      game.put(2, 'Island', 'gy1', 'graveyardCards')
      game.put(2, 'Island', 'gy2', 'graveyardCards')
      upkeep(game, 2, [{ values: ['a', 'c'] }])
      expect(['a', 'b', 'c'].map((id) => game.onBattlefield(2, id).rotation)).toEqual([0, 90, 0])
    })
    it('untaps nothing with an empty graveyard', () => {
      const game = table()
      game.put(1, 'Mist of Stagnation', 'mist')
      game.put(2, 'Island', 'a')
      game.onBattlefield(2, 'a').rotation = 90
      upkeep(game, 2)
      expect(game.onBattlefield(2, 'a').rotation).toBe(90)
    })
  })

  describe('L7D Cabal Therapist', () => {
    const setup = () => {
      const game = table()
      game.put(1, 'Cabal Therapist', 'therapist')
      game.put(1, 'Grizzly Bears', 'fodder')
      game.put(2, 'Shock', 'shock1', 'handCards')
      game.put(2, 'Shock', 'shock2', 'handCards')
      game.put(2, 'Island', 'island', 'handCards')
      return game
    }
    it('sacrifices a creature, then the target player discards every card with the chosen name', () => {
      const game = setup()
      nextStep(game, 'draw', 1)
      drain(game, [{ values: ['fodder'] }, { value: '2' }, { value: 'Shock' }])
      expect(names(game.seats[0].graveyardCards)).toContain('Grizzly Bears')
      expect(names(game.seats[1].graveyardCards)).toEqual(['Shock', 'Shock'])
      expect(names(game.seats[1].handCards)).toEqual(['Island'])
    })
    it('does nothing when you decline to sacrifice', () => {
      const game = setup()
      nextStep(game, 'draw', 1)
      drain(game, [{ values: [] }])
      expect(game.seats[1].handCards).toHaveLength(3)
      expect(names(game.seats[0].graveyardCards)).toEqual([])
    })
  })
})

describe("l7e-beginning-of-combat-copies", () => {
  // L7E: "at the beginning of ..." enchantments and creatures: upkeep and end-step triggers with counts, conditions and payments.
  let cards: Map<string, any>
  const NAMES = ['Deceiver of Form', 'Deepfathom Echo', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Forest']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => makeTable(cards)

  const drain = (game: any, answers: any[] = []) => {
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? []).map((option: any) => option.value)
        game.answer(choice.chooserSeatId, answers.length ? answers.shift() : { value: options.includes('no') || !options.length ? 'no' : options[0] })
      }
      else game.resolve()
    }
  }
  // Moves the game one real step on: the step's triggers go on the stack.
  const nextStep = (game: any, step: string, activeSeatId: number) => {
    game.state.step = step
    game.state.activeSeatId = activeSeatId
    game.state.prioritySeatId = activeSeatId
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const upkeep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'untap', seatId); drain(game, answers) }
  const endStep = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'postcombatMain', seatId); drain(game, answers) }
  const named = (game: any, seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  const hand = (game: any, seatId: number, count: number) => { for (let i = 0; i < count; i += 1) game.put(seatId, 'Island', `h${seatId}-${i}`, 'handCards') }

  const combat = (game: any, seatId: number, answers: any[] = []) => { nextStep(game, 'precombatMain', seatId); drain(game, answers) }
  const yes = { value: 'yes' }
  const no = { value: 'no' }

  describe('L7E Deceiver of Form', () => {
    it('turns your other creatures into copies of a revealed creature card until end of turn, and can bottom the card', () => {
      const game = table()
      game.put(1, 'Deceiver of Form', 'deceiver')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'top', 'mainDeck')
      combat(game, 1, [yes, yes])
      expect(game.view(game.onBattlefield(1, 'bears')).name).toBe('Hill Giant')
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(3)
      expect(game.view(game.onBattlefield(1, 'deceiver')).name).toBe('Deceiver of Form')
      expect(game.seats[0].mainDeck[0].id).toBe('top')
    })
    it('does nothing for a noncreature card, when declined, and on an opponent turn', () => {
      const land = table()
      land.put(1, 'Deceiver of Form', 'deceiver')
      land.put(1, 'Grizzly Bears', 'bears')
      land.put(1, 'Forest', 'top', 'mainDeck')
      combat(land, 1, [no])
      expect(land.view(land.onBattlefield(1, 'bears')).name).toBe('Grizzly Bears')
      expect(land.seats[0].mainDeck.at(-1).id).toBe('top')
      const declined = table()
      declined.put(1, 'Deceiver of Form', 'deceiver')
      declined.put(1, 'Grizzly Bears', 'bears')
      declined.put(1, 'Hill Giant', 'top', 'mainDeck')
      combat(declined, 1, [no, no])
      expect(declined.view(declined.onBattlefield(1, 'bears')).name).toBe('Grizzly Bears')
      const theirs = table()
      theirs.put(1, 'Deceiver of Form', 'deceiver')
      theirs.put(1, 'Grizzly Bears', 'bears')
      theirs.put(1, 'Hill Giant', 'top', 'mainDeck')
      combat(theirs, 2, [yes, yes])
      expect(theirs.view(theirs.onBattlefield(1, 'bears')).name).toBe('Grizzly Bears')
    })
  })

  describe('L7E Deepfathom Echo', () => {
    it('explores, then may become a copy of another creature you control', () => {
      const game = table()
      game.put(1, 'Deepfathom Echo', 'echo')
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Forest', 'top', 'mainDeck')
      combat(game, 1, [{ values: ['angel'] }])
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['top'])
      expect(game.view(game.onBattlefield(1, 'echo')).name).toBe('Serra Angel')
    })
    it('stays itself when you choose none', () => {
      const game = table()
      game.put(1, 'Deepfathom Echo', 'echo')
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Forest', 'top', 'mainDeck')
      combat(game, 1, [{ values: [] }])
      expect(game.view(game.onBattlefield(1, 'echo')).name).toBe('Deepfathom Echo')
      expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['top'])
    })
  })
})
