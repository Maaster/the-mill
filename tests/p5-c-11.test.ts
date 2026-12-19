// Consolidated test suite (10 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { resolveLandcycling, resolveInspection } from '../server/table/library-actions.mjs'
import { destroyCreatureForRules, destroyForRules } from '../server/rules-state/rules-destruction.mjs'
import { findBattlefieldCard, deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { table as __imp_table_1 } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { cycleCard } from '../server/rules-stack.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { advance as __imp_advance_2 } from './support/combat-table'
import { spellFixtureTable as c7Table } from './support/table-helpers'

describe("c40b-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C40B: authored creatures that trigger when they enter or die, played through the rules engine.
  const NAMES = ['Space Marine Scout', 'Sigil Captain', 'Refurbished Familiar', 'Iname, Death Aspect', 'Malevolent Witchkite', 'Draining Whelk',
    'Courier of Comestibles', 'Outlaw Stitcher', 'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Mausoleum Wanderer', 'Sol Ring', 'Island',
    'Plains', 'Forest', 'Bad Moon', 'Pacifism', 'Carrot Cake']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice in order; a library search takes the first candidate unless `picks` names one
  // (`''` declines).
  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 60 && !game.seats.some((seat: any) => seat.pendingInspection) && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const pick = searches.shift() ?? searching.pendingLandcycling.candidateCardIds[0]
        const found = resolveLandcycling(searching, pick === '' ? null : pick, undefined, pick === '', game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = choice.decision?.type === 'chooseObjects'
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const card = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

  describe('C40B enter triggers', () => {
    it('Space Marine Scout fetches a tapped Plains only when an opponent controls more lands', () => {
      const behind = table(cards)
      behind.put(1, 'Plains', 'plains-a', 'mainDeck'); behind.put(2, 'Forest', 'their-forest')
      castAndResolve(behind, 'Space Marine Scout', 'scout'); drain(behind, [], ['plains-a'])
      expect(behind.onBattlefield(1, 'plains-a')?.rotation).toBe(90)
      const equal = table(cards)
      equal.put(1, 'Plains', 'plains-a', 'mainDeck'); equal.put(1, 'Forest', 'mine'); equal.put(2, 'Forest', 'theirs')
      expect(equal.cast(1, 'Space Marine Scout', 'scout').ok).toBe(true)
      equal.resolve()
      expect(equal.state.stack.length).toBe(0)
      expect(equal.state.pendingKeywordChoice).toBeFalsy()
      expect(equal.onBattlefield(1, 'plains-a')).toBeUndefined()
    })

    it('Sigil Captain puts two counters on a 1/1 creature you control that enters, and on nothing else', () => {
      const game = table(cards)
      game.put(1, 'Sigil Captain', 'captain')
      castAndResolve(game, 'Llanowar Elves', 'elves'); drain(game)
      expect(game.view(game.onBattlefield(1, 'elves'))).toMatchObject({ power: 3, toughness: 3 })
      castAndResolve(game, 'Grizzly Bears', 'bears'); drain(game)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(2)
      game.put(2, 'Llanowar Elves', 'theirs'); game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
    })

    it('Refurbished Familiar makes each opponent discard, and draws a card when they have none', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'held', 'handCards')
      const before = game.seats[0].handCards.length
      castAndResolve(game, 'Refurbished Familiar', 'familiar'); drain(game)
      expect(game.seats[1].handCards.length).toBe(0)
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['held'])
      expect(game.seats[0].handCards.length).toBe(before)
      const empty = table(cards)
      castAndResolve(empty, 'Refurbished Familiar', 'familiar'); drain(empty)
      expect(empty.seats[0].handCards.length).toBe(1)
      expect(empty.seats[0].mainDeck.length).toBe(3)
    })

    it('Iname, Death Aspect puts any number of Spirit cards from the library into the graveyard', () => {
      const game = table(cards)
      game.put(1, 'Mausoleum Wanderer', 'spirit-a', 'mainDeck'); game.put(1, 'Mausoleum Wanderer', 'spirit-b', 'mainDeck'); game.put(1, 'Grizzly Bears', 'bears', 'mainDeck')
      castAndResolve(game, 'Iname, Death Aspect', 'iname'); drain(game, [], ['spirit-a', 'spirit-b', ''])
      expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['spirit-a', 'spirit-b'])
      expect(game.ids(game.seats[0].mainDeck)).toContain('bears')
    })

    it('Malevolent Witchkite sacrifices the chosen artifacts, enchantments and tokens and draws that many cards', () => {
      const game = table(cards)
      game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Pacifism', 'aura'); game.put(1, 'Grizzly Bears', 'bears')
      const token = game.put(1, 'Hill Giant', 'token'); token.isToken = true
      castAndResolve(game, 'Malevolent Witchkite', 'kite'); drain(game, ['ring,token'])
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      expect(game.onBattlefield(1, 'token')).toBeUndefined()
      expect(game.onBattlefield(1, 'aura')).toBeTruthy()
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.seats[0].handCards.length).toBe(2)
      // Sacrificing nothing draws nothing.
      const none = table(cards)
      none.put(1, 'Sol Ring', 'ring')
      castAndResolve(none, 'Malevolent Witchkite', 'kite'); drain(none, [''])
      expect(none.onBattlefield(1, 'ring')).toBeTruthy()
      expect(none.seats[0].handCards.length).toBe(0)
    })

    it('Draining Whelk counters a target spell and grows by its mana value', () => {
      const game = table(cards)
      expect(game.cast(1, 'Hill Giant', 'giant').ok).toBe(true)
      const giantSpell = game.state.stack.at(-1).id
      game.put(1, 'Draining Whelk', 'whelk')
      game.trigger([{ type: 'permanent-entered', cardId: 'whelk', seatId: 1 }])
      game.answer(1, { value: giantSpell })
      game.resolve()
      expect(game.state.stack.length).toBe(0)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['giant'])
      expect(game.view(game.onBattlefield(1, 'whelk')).power).toBe(Number(cards.get('Draining Whelk').power) + 4)
    })

    it('Courier of Comestibles fetches a Food card or else creates a Food token', () => {
      const found = table(cards)
      found.put(1, 'Carrot Cake', 'cake', 'mainDeck')
      castAndResolve(found, 'Courier of Comestibles', 'courier'); drain(found, [], ['cake'])
      expect(found.ids(found.seats[0].handCards)).toEqual(['cake'])
      expect(found.seats[0].battlefieldCards.some((c: any) => c.name === 'Food')).toBe(false)
      const declined = table(cards)
      castAndResolve(declined, 'Courier of Comestibles', 'courier'); drain(declined, [], [''])
      expect(declined.seats[0].battlefieldCards.filter((c: any) => c.name === 'Food').length).toBe(1)
      expect(declined.seats[0].handCards.length).toBe(0)
    })

    it('Outlaw Stitcher adds two counters to its Zombie Rogue for each spell cast this turn after the first', () => {
      const solo = table(cards)
      castAndResolve(solo, 'Outlaw Stitcher', 'stitcher'); drain(solo)
      const plain = solo.seats[0].battlefieldCards.find((c: any) => c.name === 'Zombie Rogue')
      expect(solo.view(plain)).toMatchObject({ power: 2, toughness: 2 })
      const busy = table(cards)
      castAndResolve(busy, 'Grizzly Bears', 'bears'); castAndResolve(busy, 'Hill Giant', 'giant')
      castAndResolve(busy, 'Outlaw Stitcher', 'stitcher'); drain(busy)
      const rogue = busy.seats[0].battlefieldCards.find((c: any) => c.name === 'Zombie Rogue')
      expect(busy.view(rogue)).toMatchObject({ power: 6, toughness: 6 })
    })
  })
})

describe("c40c-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C40C: authored creatures that trigger when they enter or die, played through the rules engine.
  const NAMES = ['Cavalier of Gales', 'Ambitious Augmenter', 'Hancock, Ghoulish Mayor', 'Thought-Stalker Warlock', 'Krenko\'s Buzzcrusher', 'Muck Drubb',
    'Grizzly Bears', 'Walking Corpse', 'Hill Giant', 'Sol Ring', 'Evolving Wilds', 'Island', 'Plains', 'Forest', 'Lightning Bolt']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice in order; a library search takes the first candidate unless `picks` names one
  // (`''` declines).
  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 60 && !game.seats.some((seat: any) => seat.pendingInspection) && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const pick = searches.shift() ?? searching.pendingLandcycling.candidateCardIds[0]
        const found = resolveLandcycling(searching, pick === '' ? null : pick, undefined, pick === '', game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = ['chooseObjects', 'orderObjects'].includes(choice.decision?.type)
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const card = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

  describe('C40C enter and die triggers', () => {
    it('Cavalier of Gales draws three, puts two cards back on top, and shuffles itself back in when it dies', () => {
      const game = table(cards)
      const deck = ['a', 'b', 'c'].map((id) => ({ ...structuredClone(cards.get('Grizzly Bears')), id: `top-${id}`, ownerSeatId: 1 }))
      game.seats[0].mainDeck.push(...deck)
      castAndResolve(game, 'Cavalier of Gales', 'cavalier'); drain(game, ['top-a,top-b', 'top-a,top-b'])
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].mainDeck.length).toBe(4 + 3 - 3 + 2)
      expect(game.ids(game.seats[0].mainDeck.slice(-2)).sort()).toEqual(['top-a', 'top-b'])
      // When it dies it is shuffled into its owner's library and the controller scries 2.
      kill(game, 'cavalier'); drain(game)
      expect(game.seats[0].graveyardCards.length).toBe(0)
      expect(game.ids(game.seats[0].mainDeck)).toContain('cavalier')
      expect(game.seats[0].pendingInspection).toBe('scry')
      const done: any = resolveInspection(game.seats[0], ['top', 'top'], [0, 1]); expect(done.ok, done.error).toBe(true)
    })

    it('Ambitious Augmenter makes a Fractal with its counters only if it had counters when it died', () => {
      const game = table(cards)
      const augmenter = game.put(1, 'Ambitious Augmenter', 'augmenter'); augmenter.plusOneCounters = 2
      kill(game, 'augmenter'); drain(game)
      const fractal = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Fractal')
      expect(fractal).toBeTruthy()
      expect(game.view(fractal)).toMatchObject({ power: 2, toughness: 2 })
      const bare = table(cards)
      bare.put(1, 'Ambitious Augmenter', 'augmenter')
      kill(bare, 'augmenter')
      expect(bare.state.stack.length).toBe(0)
      expect(bare.seats[0].battlefieldCards.length).toBe(0)
    })

    it('Hancock pumps each other Zombie and Mutant you control by the number of counters on it', () => {
      const game = table(cards)
      const hancock = game.put(1, 'Hancock, Ghoulish Mayor', 'hancock')
      game.put(1, 'Walking Corpse', 'zombie'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Walking Corpse', 'theirs')
      expect(game.view(game.onBattlefield(1, 'zombie')).power).toBe(Number(cards.get('Walking Corpse').power))
      hancock.plusOneCounters = 2
      expect(game.view(game.onBattlefield(1, 'zombie')).power).toBe(Number(cards.get('Walking Corpse').power) + 2)
      expect(game.view(game.onBattlefield(1, 'zombie')).toughness).toBe(Number(cards.get('Walking Corpse').toughness) + 2)
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(Number(cards.get('Grizzly Bears').power))
      expect(game.view(game.onBattlefield(2, 'theirs')).power).toBe(Number(cards.get('Walking Corpse').power))
      expect(game.view(hancock).power).toBe(Number(cards.get('Hancock, Ghoulish Mayor').power) + 2)
    })

    it('Thought-Stalker Warlock takes a nonland card of your choice if the opponent lost life, else they choose a discard', () => {
      const hurt = table(cards)
      hurt.put(2, 'Island', 'land', 'handCards'); hurt.put(2, 'Hill Giant', 'giant', 'handCards')
      hurt.state.lifeLostBySeatThisTurn = { 2: 3 }
      castAndResolve(hurt, 'Thought-Stalker Warlock', 'stalker'); drain(hurt, ['2', 'giant'])
      expect(hurt.ids(hurt.seats[1].graveyardCards)).toEqual(['giant'])
      expect(hurt.ids(hurt.seats[1].handCards)).toEqual(['land'])
      const calm = table(cards)
      calm.put(2, 'Island', 'land', 'handCards'); calm.put(2, 'Hill Giant', 'giant', 'handCards')
      castAndResolve(calm, 'Thought-Stalker Warlock', 'stalker'); drain(calm, ['2', 'land'])
      expect(calm.ids(calm.seats[1].graveyardCards)).toEqual(['land'])
    })

    it('Krenko\'s Buzzcrusher destroys up to one nonbasic land per player and lets those players fetch a basic land', () => {
      const game = table(cards)
      game.put(1, 'Evolving Wilds', 'my-wilds'); game.put(1, 'Island', 'my-island'); game.put(2, 'Evolving Wilds', 'their-wilds')
      game.put(1, 'Forest', 'my-forest', 'mainDeck'); game.put(2, 'Plains', 'their-plains', 'mainDeck')
      castAndResolve(game, 'Krenko\'s Buzzcrusher', 'crusher'); drain(game, ['my-wilds', 'their-wilds'], ['my-forest', 'their-plains'])
      expect(game.onBattlefield(1, 'my-wilds')).toBeUndefined()
      expect(game.onBattlefield(2, 'their-wilds')).toBeUndefined()
      expect(game.onBattlefield(1, 'my-island')).toBeTruthy()
      expect(game.onBattlefield(1, 'my-forest')?.rotation).toBe(90)
      expect(game.onBattlefield(2, 'their-plains')?.rotation).toBe(90)
      // With only basic lands nothing is destroyed and nobody searches.
      const basics = table(cards)
      basics.put(1, 'Island', 'my-island'); basics.put(2, 'Island', 'their-island'); basics.put(1, 'Forest', 'my-forest', 'mainDeck')
      castAndResolve(basics, 'Krenko\'s Buzzcrusher', 'crusher'); drain(basics)
      expect(basics.onBattlefield(1, 'my-island')).toBeTruthy()
      expect(basics.onBattlefield(1, 'my-forest')).toBeUndefined()
    })

    it('Muck Drubb redirects a spell that targets only a single creature to itself, and ignores other spells', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      const bolt = game.state.stack.at(-1).id
      game.put(1, 'Muck Drubb', 'drubb'); game.trigger([{ type: 'permanent-entered', cardId: 'drubb', seatId: 1 }])
      drain(game, [bolt])
      // The Bolt's 3 damage landed on the Drubb, not on the Bears.
      const drubb = game.onBattlefield(1, 'drubb')
      if (Number(cards.get('Muck Drubb').toughness) > 3) expect(drubb.damageMarked).toBe(3)
      else expect(game.ids(game.seats[0].graveyardCards)).toContain('drubb')
      expect(game.onBattlefield(2, 'bears')).toBeTruthy()
      expect(game.onBattlefield(2, 'bears').damageMarked).toBe(0)
      // A spell that targets a player is not a legal target, so the trigger has nothing to choose.
      const player = table(cards)
      expect(player.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      player.put(1, 'Muck Drubb', 'drubb'); player.trigger([{ type: 'permanent-entered', cardId: 'drubb', seatId: 1 }])
      expect(player.state.pendingKeywordChoice).toBeFalsy()
      expect(player.state.stack.length).toBe(1)
    })
  })
})

describe("c40d-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C40D: authored creatures that trigger when they enter or die, played through the rules engine.
  const NAMES = ['Scolding Administrator', 'Emiel the Blessed', 'The Balrog of Moria', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Silvercoat Lion', 'Island', 'Forest', 'Plains',
    'Loyal Unicorn', 'Toph, the First Metalbender', 'Sol Ring', 'Admiral Brass, Unsinkable', 'Flitting Guerrilla', 'Swab Goblin', 'Lluwen, Imperfect Naturalist']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice in order; a library search takes the first candidate unless `picks` names one
  // (`''` declines).
  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 60 && !game.seats.some((seat: any) => seat.pendingInspection) && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const pick = searches.shift() ?? searching.pendingLandcycling.candidateCardIds[0]
        const found = resolveLandcycling(searching, pick === '' ? null : pick, undefined, pick === '', game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = ['chooseObjects', 'orderObjects'].includes(choice.decision?.type)
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const castAndResolve = (game: any, name: string, id: string, choices?: any) => {
    const cast = game.cast(1, name, id, {}, choices)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const card = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

  describe('C40D triggers', () => {
    it('Scolding Administrator grows when you cast an instant or sorcery that targets a creature, and passes its counters on when it dies', () => {
      const game = table(cards)
      game.put(1, 'Scolding Administrator', 'admin'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'admin')).power).toBe(Number(cards.get('Scolding Administrator').power) + 1)
      // A spell that targets a player doesn't trigger it.
      expect(game.cast(1, 'Lightning Bolt', 'bolt-2', { targetSeatId: 2 }).ok).toBe(true)
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'admin')).power).toBe(Number(cards.get('Scolding Administrator').power) + 1)
      kill(game, 'admin'); drain(game, ['giant'])
      expect(game.view(game.onBattlefield(1, 'giant')).power).toBe(Number(cards.get('Hill Giant').power) + 1)
      // Without counters it doesn't trigger when it dies.
      const bare = table(cards)
      bare.put(1, 'Scolding Administrator', 'admin'); bare.put(1, 'Hill Giant', 'giant')
      kill(bare, 'admin')
      expect(bare.state.stack.length).toBe(0)
    })

    it('Emiel the Blessed puts a counter on a creature that enters if you pay {G/W}, two for a Unicorn, and blinks another creature', () => {
      const game = table(cards)
      game.put(1, 'Emiel the Blessed', 'emiel')
      castAndResolve(game, 'Grizzly Bears', 'bears'); drain(game, ['pay'])
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(Number(cards.get('Grizzly Bears').power) + 1)
      castAndResolve(game, 'Loyal Unicorn', 'unicorn'); drain(game, ['pay'])
      expect(game.view(game.onBattlefield(1, 'unicorn')).power).toBe(Number(cards.get('Loyal Unicorn').power) + 2)
      // Declining the payment adds nothing; an opponent's creature doesn't trigger it.
      castAndResolve(game, 'Hill Giant', 'giant'); drain(game, ['decline'])
      expect(game.view(game.onBattlefield(1, 'giant')).power).toBe(Number(cards.get('Hill Giant').power))
      game.put(2, 'Grizzly Bears', 'theirs'); game.trigger([{ type: 'permanent-entered', cardId: 'theirs', seatId: 2 }])
      expect(game.state.stack.length).toBe(0)
      // {3}: exile another creature you control and return it; the counter is gone.
      const used = game.activate('emiel', { targetCardId: 'bears' })
      expect(used.ok, used.error).toBe(true)
      drain(game, ['decline'])
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
      expect(game.view(game.onBattlefield(1, 'bears')).power).toBe(Number(cards.get('Grizzly Bears').power))
      expect(game.activate('emiel', { targetCardId: 'emiel' }).ok).toBe(false)
    })

    it('The Balrog of Moria exiles itself and one creature per opponent when it dies, and makes two Treasures when cycled', () => {
      const game = table(cards)
      game.put(1, 'The Balrog of Moria', 'balrog'); game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Silvercoat Lion', 'mine')
      kill(game, 'balrog'); drain(game, ['yes', 'giant'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['balrog'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['giant'])
      expect(game.onBattlefield(2, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      // Declined: it stays in the graveyard and nothing is exiled.
      const declined = table(cards)
      declined.put(1, 'The Balrog of Moria', 'balrog'); declined.put(2, 'Hill Giant', 'giant')
      kill(declined, 'balrog'); drain(declined, ['no'])
      expect(declined.ids(declined.seats[0].graveyardCards)).toEqual(['balrog'])
      expect(declined.onBattlefield(2, 'giant')).toBeTruthy()
      // Cycling it creates two Treasure tokens.
      const cycling = table(cards)
      const card = { ...cycling.put(1, 'The Balrog of Moria', 'balrog-hand', 'handCards'), keywordCosts: { Cycling: { generic: 3, red: 1 } } }
      cycling.seats[0].handCards[0] = card
      const cycled = cycleCard(cycling.seats, cycling.state, 1, card.id, getBattlefieldTriggeredAbilities, undefined, 0) as any
      expect(cycled.ok, cycled.error).toBe(true)
      drain(cycling)
      expect(cycling.seats[0].battlefieldCards.filter((c: any) => c.name === 'Treasure').length).toBe(2)
    })

    it('Toph makes your nontoken artifacts lands and earthbends 2 at your end step', () => {
      const game = table(cards)
      game.put(1, 'Toph, the First Metalbender', 'toph'); game.put(1, 'Sol Ring', 'ring'); game.put(2, 'Sol Ring', 'theirs'); game.put(1, 'Forest', 'forest')
      const token = game.put(1, 'Sol Ring', 'token'); token.isToken = true
      expect(String(game.view(game.onBattlefield(1, 'ring')).typeLine ?? game.view(game.onBattlefield(1, 'ring')).type_line)).toMatch(/Land/)
      expect(String(game.view(game.onBattlefield(1, 'ring')).typeLine ?? game.view(game.onBattlefield(1, 'ring')).type_line)).toMatch(/Artifact/)
      expect(String(game.view(game.onBattlefield(2, 'theirs')).typeLine ?? game.view(game.onBattlefield(2, 'theirs')).type_line)).not.toMatch(/Land/)
      expect(String(game.view(game.onBattlefield(1, 'token')).typeLine ?? game.view(game.onBattlefield(1, 'token')).type_line)).not.toMatch(/Land/)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }]); drain(game, ['forest'])
      const forest = game.view(game.onBattlefield(1, 'forest'))
      expect(forest).toMatchObject({ power: 2, toughness: 2 })
      expect(String(forest.typeLine ?? forest.type_line)).toMatch(/Creature/)
      // It does not trigger at an opponent's end step.
      const other = table(cards)
      other.put(1, 'Toph, the First Metalbender', 'toph'); other.put(1, 'Forest', 'forest')
      other.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
      expect(other.state.stack.length).toBe(0)
    })

    it('Admiral Brass mills four when it enters and returns a Pirate as a 4/4 with haste and a finality counter at the beginning of combat', () => {
      const game = table(cards)
      castAndResolve(game, 'Admiral Brass, Unsinkable', 'brass'); drain(game)
      expect(game.seats[0].mainDeck.length).toBe(0)
      expect(game.seats[0].graveyardCards.length).toBe(4)
      game.put(1, 'Swab Goblin', 'pirate', 'graveyardCards')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }]); drain(game, ['pirate', 'yes'])
      const pirate = game.onBattlefield(1, 'pirate')
      expect(pirate).toBeTruthy()
      expect(game.view(pirate)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.view(pirate).keywords ?? []).toContain('Haste')
      expect(pirate.finalityCounters ?? 0).toBeGreaterThanOrEqual(1)
      // It doesn't trigger on an opponent's turn, and a non-Pirate is not a legal target.
      const other = table(cards)
      other.put(1, 'Admiral Brass, Unsinkable', 'brass'); other.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      other.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      expect(other.state.stack.length).toBe(0)
      other.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(other.state.stack.length).toBe(0)
    })

    it('Flitting Guerrilla mills each player two cards, then you may exile it to put a creature card from your graveyard on top', () => {
      const game = table(cards)
      game.put(1, 'Flitting Guerrilla', 'guerrilla'); game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      kill(game, 'guerrilla'); drain(game, ['yes', 'bears'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['guerrilla'])
      expect(game.seats[0].mainDeck.at(-1)?.id).toBe('bears')
      expect(game.seats[1].graveyardCards.length).toBe(2)
      // Declined: it stays in the graveyard and nothing is put on top.
      const declined = table(cards)
      declined.put(1, 'Flitting Guerrilla', 'guerrilla'); declined.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      kill(declined, 'guerrilla'); drain(declined, ['no'])
      expect(declined.ids(declined.seats[0].graveyardCards)).toContain('guerrilla')
      expect(declined.seats[0].mainDeck.at(-1)?.id).not.toBe('bears')
    })

    it('Lluwen mills four and puts a milled creature or land on top; its ability makes a Worm for each land card in your graveyard', () => {
      const game = table(cards)
      const deck = ['Forest', 'Island', 'Hill Giant', 'Lightning Bolt'].map((name, index) => ({ ...structuredClone(cards.get(name)), id: `lib-${index}`, ownerSeatId: 1 }))
      game.seats[0].mainDeck.push(...deck)
      castAndResolve(game, 'Lluwen, Imperfect Naturalist', 'lluwen', { hybridManaPayments: ['black', 'green'] }); drain(game, ['lib-2'])
      expect(game.seats[0].graveyardCards.length).toBe(3)
      expect(game.seats[0].mainDeck.at(-1)?.id).toBe('lib-2')
      // Only a creature or land card may be chosen: the Lightning Bolt isn't offered.
      const offering = table(cards)
      offering.seats[0].mainDeck.push(...deck)
      castAndResolve(offering, 'Lluwen, Imperfect Naturalist', 'lluwen', { hybridManaPayments: ['black', 'green'] }); offering.resolve()
      expect((offering.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value).sort()).toEqual(['lib-0', 'lib-1', 'lib-2'])
      // {2}{B/G}{B/G}{B/G}, {T}, discard a land card: a Worm for each land card in your graveyard.
      const worms = table(cards)
      worms.put(1, 'Lluwen, Imperfect Naturalist', 'lluwen'); worms.put(1, 'Forest', 'discard-me', 'handCards')
      worms.put(1, 'Island', 'gy-land', 'graveyardCards'); worms.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      const used = worms.activate('lluwen', { index: 0, costPayments: [{ cardIds: ['discard-me'] }], hybrid: ['black', 'green', 'black'] })
      expect(used.ok, used.error).toBe(true)
      drain(worms)
      expect(worms.seats[0].battlefieldCards.filter((c: any) => c.name === 'Worm').length).toBe(2)
      // Without a land card in hand it can't be activated.
      const none = table(cards)
      none.put(1, 'Lluwen, Imperfect Naturalist', 'lluwen'); none.put(1, 'Hill Giant', 'not-a-land', 'handCards')
      expect(none.activate('lluwen', { index: 0, costPayments: [{ cardIds: ['not-a-land'] }], hybrid: ['black', 'green', 'black'] }).ok).toBe(false)
    })
  })
})

describe("c40e-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C40E: authored creatures that trigger when they enter or die, played through the rules engine.
  const NAMES = ['Charforger', 'Clackbridge Troll', 'Edea, Possessed Sorceress', 'Rooting Moloch', 'Herald of the Forgotten', 'Malboro', 'Complicate', 'Halimar Tidecaller', 'Clutch of Currents', 'Old One Eye', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Forest', 'Mountain']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice in order; a library search takes the first candidate unless `picks` names one
  // (`''` declines).
  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 60 && !game.seats.some((seat: any) => seat.pendingInspection) && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const pick = searches.shift() ?? searching.pendingLandcycling.candidateCardIds[0]
        const found = resolveLandcycling(searching, pick === '' ? null : pick, undefined, pick === '', game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        const multiple = ['chooseObjects', 'orderObjects'].includes(choice.decision?.type)
        const pick = wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes'
        const values = pick === '' ? [] : String(pick).split(',')
        const answered = game.answer(choice.chooserSeatId, multiple ? { values } : { value: pick })
        if (!answered.queuedTriggerCount) game.trigger(answered.events ?? [])
      } else game.resolve()
    }
  }
  const kill = (game: any, id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  const castAndResolve = (game: any, name: string, id: string, choices?: any) => {
    const cast = game.cast(1, name, id, {}, choices)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  const card = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

  describe('C40E triggers', () => {
    it('Charforger makes a Goblin, gains oil counters when another creature or artifact you control dies, and spends three to exile a card to play', () => {
      const game = table(cards)
      castAndResolve(game, 'Charforger', 'forger'); drain(game)
      const goblin = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Phyrexian Goblin')
      expect(goblin).toBeTruthy()
      expect(game.view(goblin)).toMatchObject({ power: 1, toughness: 1 })
      game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      const oil = () => game.onBattlefield(1, 'forger').oilCounters ?? 0
      kill(game, 'bears'); drain(game)
      expect(oil()).toBe(1)
      const events: any[] = []
      destroyForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'ring'), {}, events); game.trigger(events); drain(game)
      expect(oil()).toBe(2)
      // An opponent's creature and Charforger itself add nothing.
      kill(game, 'theirs'); drain(game)
      expect(oil()).toBe(2)
      expect(game.activate('forger').ok).toBe(false)
      kill(game, goblin.id); drain(game)
      expect(oil()).toBe(3)
      const top = game.seats[0].mainDeck.at(-1)?.id
      const used = game.activate('forger')
      expect(used.ok, used.error).toBe(true)
      drain(game)
      expect(oil()).toBe(0)
      expect(game.ids(game.seats[0].exileCards)).toEqual([top])
    })

    it('Clackbridge Troll gives an opponent three Goats and lets an opponent sacrifice a creature to tap it, gain 3 life and draw', () => {
      const game = table(cards)
      castAndResolve(game, 'Clackbridge Troll', 'troll'); drain(game, ['2'])
      const goats = game.seats[1].battlefieldCards.filter((c: any) => c.name === 'Goat')
      expect(goats.length).toBe(3)
      expect(game.view(goats[0])).toMatchObject({ power: 0, toughness: 1 })
      expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Goat')).toBe(false)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }]); drain(game, ['yes', goats[0].id])
      expect(game.seats[1].battlefieldCards.filter((c: any) => c.name === 'Goat').length).toBe(2)
      expect(game.onBattlefield(1, 'troll').rotation).toBe(90)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[0].handCards.length).toBe(1)
      // Declined: nothing happens; the trigger doesn't fire on the opponent's turn.
      const declined = table(cards)
      declined.put(1, 'Clackbridge Troll', 'troll'); declined.put(2, 'Hill Giant', 'giant')
      declined.trigger([{ type: 'beginning-of-combat', seatId: 1 }]); drain(declined, ['no'])
      expect(declined.onBattlefield(2, 'giant')).toBeTruthy()
      expect(declined.onBattlefield(1, 'troll').rotation).toBe(0)
      expect(declined.seats[0].lifeTotal).toBe(20)
      declined.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(declined.state.stack.length).toBe(0)
    })

    it('Edea steals a creature at the beginning of combat, and returns a creature you control but do not own when it dies', () => {
      const game = table(cards)
      game.put(1, 'Edea, Possessed Sorceress', 'edea')
      const giant = game.put(2, 'Hill Giant', 'giant'); giant.rotation = 90
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }]); drain(game, ['giant'])
      expect(game.onBattlefield(1, 'giant')).toBeTruthy()
      expect(game.onBattlefield(1, 'giant').rotation).toBe(0)
      expect(game.view(game.onBattlefield(1, 'giant')).keywords ?? []).toContain('Haste')
      // It doesn't trigger at the beginning of an opponent's combat.
      const other = table(cards)
      other.put(1, 'Edea, Possessed Sorceress', 'edea'); other.put(2, 'Hill Giant', 'giant')
      other.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
      expect(other.state.stack.length).toBe(0)
      // A creature you control but don't own returns to its owner and you draw; your own creature just dies.
      const stolen = table(cards)
      stolen.put(1, 'Edea, Possessed Sorceress', 'edea')
      const theirs = stolen.put(1, 'Hill Giant', 'theirs'); theirs.ownerSeatId = 2
      stolen.put(1, 'Grizzly Bears', 'mine')
      const before = stolen.seats[0].handCards.length
      kill(stolen, 'theirs'); drain(stolen)
      expect(stolen.onBattlefield(2, 'theirs')).toBeTruthy()
      expect(stolen.seats[0].handCards.length).toBe(before + 1)
      kill(stolen, 'mine'); drain(stolen)
      expect(stolen.onBattlefield(1, 'mine')).toBeUndefined()
      expect(stolen.seats[0].handCards.length).toBe(before + 1)
    })

    it('Rooting Moloch exiles a card with a cycling ability from your graveyard and lets you play it until the end of your next turn', () => {
      const game = table(cards)
      game.put(1, 'Malboro', 'malboro', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Complicate', 'theirs', 'graveyardCards')
      castAndResolve(game, 'Rooting Moloch', 'moloch')
      expect((game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.value ?? option.id)).toEqual(['malboro'])
      drain(game, ['malboro'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['malboro'])
      expect(game.seats[0].exileCards[0].landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfNextTurn' })
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['giant'])
      // Without a card with a cycling ability there is no target.
      const none = table(cards)
      none.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      castAndResolve(none, 'Rooting Moloch', 'moloch'); drain(none)
      expect(none.seats[0].exileCards.length).toBe(0)
    })

    it('Herald of the Forgotten returns any number of permanent cards with cycling abilities from your graveyard when cast', () => {
      const game = table(cards)
      game.put(1, 'Malboro', 'malboro', 'graveyardCards'); game.put(1, 'Rooting Moloch', 'moloch', 'graveyardCards')
      game.put(1, 'Complicate', 'spell', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      castAndResolve(game, 'Herald of the Forgotten', 'herald')
      expect((game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.value ?? option.id).sort()).toEqual(['malboro', 'moloch'])
      drain(game, ['malboro,moloch'])
      expect(game.onBattlefield(1, 'malboro')).toBeTruthy()
      expect(game.onBattlefield(1, 'moloch')).toBeTruthy()
      // The instant with cycling stays out of the battlefield, and the Hill Giant never was a legal target.
      expect(game.onBattlefield(1, 'spell')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toContain('giant')
      // Put onto the battlefield without being cast: no trigger.
      const other = table(cards)
      other.put(1, 'Malboro', 'malboro', 'graveyardCards'); other.put(1, 'Herald of the Forgotten', 'herald')
      other.trigger([{ type: 'permanent-entered', cardId: 'herald', seatId: 1 }])
      expect(other.state.stack.length).toBe(0)
    })

    it('Halimar Tidecaller returns a card with awaken to your hand and gives Land creatures you control flying', () => {
      const game = table(cards)
      game.put(1, 'Clutch of Currents', 'clutch', 'graveyardCards'); game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      castAndResolve(game, 'Halimar Tidecaller', 'halimar')
      expect((game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.value ?? option.id)).toEqual(['clutch'])
      drain(game, ['clutch', 'yes'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['clutch'])
      // Declined: it stays in the graveyard.
      const declined = table(cards)
      declined.put(1, 'Clutch of Currents', 'clutch', 'graveyardCards')
      castAndResolve(declined, 'Halimar Tidecaller', 'halimar'); drain(declined, ['clutch', 'no'])
      expect(declined.ids(declined.seats[0].graveyardCards)).toEqual(['clutch'])
      // Land creatures you control have flying; other creatures and an opponent's land creature don't.
      const statics = table(cards)
      statics.put(1, 'Halimar Tidecaller', 'halimar')
      const mine = statics.put(1, 'Forest', 'mine'); mine.type_line = 'Land Creature — Forest'; mine.power = '1'; mine.toughness = '1'
      const theirs = statics.put(2, 'Forest', 'theirs'); theirs.type_line = 'Land Creature — Forest'; theirs.power = '1'; theirs.toughness = '1'
      statics.put(1, 'Grizzly Bears', 'bears')
      expect(statics.view(statics.onBattlefield(1, 'mine')).keywords ?? []).toContain('Flying')
      expect(statics.view(statics.onBattlefield(2, 'theirs')).keywords ?? []).not.toContain('Flying')
      expect(statics.view(statics.onBattlefield(1, 'bears')).keywords ?? []).not.toContain('Flying')
    })

    it('Old One Eye makes a 5/5 Tyranid, gives other creatures trample, and returns from the graveyard for two discards', () => {
      const game = table(cards)
      castAndResolve(game, 'Old One Eye', 'eye'); drain(game)
      const tyranid = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Tyranid')
      expect(game.view(tyranid)).toMatchObject({ power: 5, toughness: 5 })
      expect(game.view(tyranid).keywords ?? []).toContain('Trample')
      game.put(2, 'Grizzly Bears', 'theirs'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.onBattlefield(2, 'theirs')).keywords ?? []).not.toContain('Trample')
      expect(game.view(game.onBattlefield(1, 'bears')).keywords ?? []).toContain('Trample')
      // Fast Healing: in the graveyard at the beginning of your first main phase, discard two cards to return it to your hand.
      const healing = table(cards)
      healing.put(1, 'Old One Eye', 'eye', 'graveyardCards'); healing.put(1, 'Hill Giant', 'a', 'handCards'); healing.put(1, 'Hill Giant', 'b', 'handCards')
      healing.trigger([{ type: 'first-main-phase-begins', seatId: 1 }]); drain(healing, ['yes', 'a', 'b'])
      expect(healing.ids(healing.seats[0].handCards)).toEqual(['eye'])
      expect(healing.ids(healing.seats[0].graveyardCards).sort()).toEqual(['a', 'b'])
      // With one card in hand it can't be done; on an opponent's main phase it doesn't trigger; declined it stays.
      const short = table(cards)
      short.put(1, 'Old One Eye', 'eye', 'graveyardCards'); short.put(1, 'Hill Giant', 'a', 'handCards')
      short.trigger([{ type: 'first-main-phase-begins', seatId: 1 }]); drain(short, ['yes'])
      expect(short.ids(short.seats[0].graveyardCards)).toContain('eye')
      const other = table(cards)
      other.put(1, 'Old One Eye', 'eye', 'graveyardCards')
      other.trigger([{ type: 'first-main-phase-begins', seatId: 2 }])
      expect(other.state.stack.length).toBe(0)
    })
  })
})

describe("c40f-authored-creatures-enter-die", () => {
  const table = __imp_table_1
  // C40F: authored creatures with enter and block-restriction abilities, played through the rules engine.
  const NAMES = ['Chomping Kavu', 'Bringer of the Last Gift', 'Author of Shadows', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Walking Corpse', 'Island', 'Forest']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0] ?? 'yes' })
      } else game.resolve()
    }
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)
  const advance = (game: any, step: string) => {
    game.state.step = step
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, next.turnState)
  }
  const applyTurn = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) {
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, result.turnState)
    }
    return result
  }
  const pass = (game: any, seatId: number) => applyTurn(game, passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities))
  // Declares the creatures as attackers of seat 2 in a real declare attackers step; the attack triggers go on the stack.
  const attack = (game: any, ...ids: string[]) => {
    advance(game, 'beginningOfCombat')
    expect(game.state.step).toBe('declareAttackers')
    game.state.attackers = []
    game.state.blockers = []
    for (const id of ids) {
      const declared: any = declareAttacker(game.seats, game.state, 1, id, 2)
      applyTurn(game, declared)
    }
    pass(game, 1)
    pass(game, 2)
  }
  // Passes priority for both players until the stack is empty and the turn reaches `step`, stopping at a pending choice.
  const runTo = (game: any, step: string) => {
    for (let guard = 0; guard < 60 && game.state.step !== step; guard += 1) {
      if (game.state.pendingKeywordChoice || game.state.stack.length) return
      if (game.state.step === 'combatDamage' && !game.state.damageResolved) {
        const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
        expect(damage.ok, damage.error).toBe(true)
        Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
        continue
      }
      pass(game, game.state.prioritySeatId)
    }
  }
  // Moves to the combat damage step and deals combat damage; its triggers go on the stack.
  const dealCombatDamage = (game: any) => {
    runTo(game, 'combatDamage')
    expect(game.state.step).toBe('combatDamage')
    const damage: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(damage.ok, damage.error).toBe(true)
    Object.assign(game.state, { damageResolved: true, prioritySeatId: game.state.activeSeatId, passedPrioritySeatIds: [] })
  }
  // Both players pass in the declare blockers step: attackers that were not blocked trigger.
  const finishBlocks = (game: any) => { runTo(game, 'declareBlockers'); pass(game, 1); pass(game, 2) }
  const block = (game: any, blockerId: string, attackerId: string) => {
    const blocked: any = declareBlocker(game.seats, game.state, 2, blockerId, attackerId)
    expect(blocked.ok, blocked.error).toBe(true)
  }
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])

  const castAndResolve = (game: any, name: string, id: string) => {
    const cast = game.cast(1, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  // Declares the creature as an attacker of seat 2 in a real declare attackers step and tries a block with `blockerId` of seat 2.
  const blocked = (game: any, attackerId: string, blockerId: string) => {
    attack(game, attackerId)
    runTo(game, 'declareBlockers')
    return declareBlocker(game.seats, game.state, 2, blockerId, attackerId) as any
  }

  describe('C40F enter and block restriction', () => {
    it('Chomping Kavu can\'t be blocked by creatures with power 2 or less', () => {
      const game = table(cards)
      game.put(1, 'Chomping Kavu', 'kavu'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      attack(game, 'kavu'); runTo(game, 'declareBlockers')
      const small: any = declareBlocker(game.seats, game.state, 2, 'bears', 'kavu')
      expect(small.ok).toBe(false)
      const big: any = declareBlocker(game.seats, game.state, 2, 'giant', 'kavu')
      expect(big.ok, big.error).toBe(true)
    })

    it('Chomping Kavu\'s backup puts a counter on another creature and makes it unblockable by power 2 or less until end of turn', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Walking Corpse', 'corpse'); game.put(2, 'Hill Giant', 'giant')
      castAndResolve(game, 'Chomping Kavu', 'kavu'); drain(game, ['mine'])
      expect(game.view(game.onBattlefield(1, 'mine')).power).toBe(Number(cards.get('Grizzly Bears').power) + 1)
      expect(game.view(game.onBattlefield(1, 'kavu')).power).toBe(Number(cards.get('Chomping Kavu').power))
      const small: any = (() => { attack(game, 'mine'); runTo(game, 'declareBlockers'); return declareBlocker(game.seats, game.state, 2, 'corpse', 'mine') })()
      expect(small.ok).toBe(false)
      const big: any = declareBlocker(game.seats, game.state, 2, 'giant', 'mine')
      expect(big.ok, big.error).toBe(true)
      // Backup on itself only adds the counter.
      const alone = table(cards)
      castAndResolve(alone, 'Chomping Kavu', 'kavu'); drain(alone, ['kavu'])
      expect(alone.view(alone.onBattlefield(1, 'kavu')).power).toBe(Number(cards.get('Chomping Kavu').power) + 1)
    })

    it('without backup the other creature can be blocked by a small creature', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Walking Corpse', 'corpse')
      game.put(1, 'Hill Giant', 'other')
      const result = blocked(game, 'mine', 'corpse')
      expect(result.ok, result.error).toBe(true)
    })

    it('Bringer of the Last Gift sacrifices all other creatures, then returns the creature cards that were already in graveyards', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Walking Corpse', 'old-mine', 'graveyardCards'); game.put(2, 'Walking Corpse', 'old-theirs', 'graveyardCards')
      castAndResolve(game, 'Bringer of the Last Gift', 'bringer'); drain(game)
      expect(game.onBattlefield(1, 'bringer')).toBeTruthy()
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bears'])
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['giant'])
      // The old creature cards come back under their owners' control.
      expect(game.onBattlefield(1, 'old-mine')).toBeTruthy()
      expect(game.onBattlefield(2, 'old-theirs')).toBeTruthy()
      // Put onto the battlefield without being cast: no trigger.
      const other = table(cards)
      other.put(1, 'Grizzly Bears', 'bears'); other.put(1, 'Bringer of the Last Gift', 'bringer')
      other.trigger([{ type: 'permanent-entered', cardId: 'bringer', seatId: 1 }])
      expect(other.state.stack.length).toBe(0)
      expect(other.onBattlefield(1, 'bears')).toBeTruthy()
    })

    it('Author of Shadows exiles all opponents\' graveyards and lets you cast a chosen nonland card from exile with any color of mana', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards'); game.put(2, 'Island', 'land', 'graveyardCards'); game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'mine', 'graveyardCards')
      castAndResolve(game, 'Author of Shadows', 'author')
      game.resolve()
      expect((game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value).sort()).toEqual(['bolt', 'giant'])
      drain(game, ['giant'])
      expect(game.seats[1].graveyardCards.length).toBe(0)
      expect(game.ids(game.seats[1].exileCards).sort()).toEqual(['bolt', 'giant', 'land'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['mine'])
      const chosen = game.seats[1].exileCards.find((c: any) => c.id === 'giant')
      expect(chosen.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'castNonland', duration: 'game', anyColorMana: true })
      expect(game.seats[1].exileCards.find((c: any) => c.id === 'bolt').landImpulsePermission).toBeUndefined()
    })
  })
})

describe("c42e-authored-creatures-steps-casts", () => {
  const table = __imp_table_1
  const advance = __imp_advance_2
  // C42E: authored creatures with end-step choices that depend on the life lost this turn, played through the rules engine.
  const NAMES = ['Davros, Dalek Creator', 'Mortarion, Daemon Primarch', "Amzu, Swarm's Hunger", 'Kheru Goldkeeper', 'Lightning Bolt', 'Shock', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice in order: a string is the chosen value, an object is the whole answer.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60; guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const type = choice.decision?.type
        const answer = typeof wanted === 'object' ? wanted
          : { value: type === 'payCost' ? (wanted === 'no' ? 'decline' : 'pay') : wanted ?? options[0] ?? 'yes' }
        const answered = game.answer(choice.chooserSeatId, answer)
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
  }
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const bolt = (game: any, seat: number, id: string) => {
    expect(game.cast(seat === 2 ? 1 : 2, 'Lightning Bolt', id, { targetSeatId: seat }).ok).toBe(true)
    drain(game)
  }

  describe('C42E Davros, Dalek Creator', () => {
    it('creates a 3/3 menace Dalek and makes the opponent choose: you draw, or they discard', () => {
      const draw = table(cards)
      draw.put(1, 'Davros, Dalek Creator', 'davros')
      draw.put(2, 'Grizzly Bears', 'theirs', 'handCards')
      bolt(draw, 2, 'bolt')
      advance(draw, 'postcombatMain', 1)
      drain(draw, ['draw'])
      const dalek = named(draw, 1, 'Dalek')[0]
      expect(dalek).toBeTruthy()
      expect([draw.view(dalek).power, draw.view(dalek).toughness]).toEqual([3, 3])
      expect(draw.view(dalek).keywords).toContain('Menace')
      expect(draw.seats[0].handCards.length).toBe(1)
      expect(draw.ids(draw.seats[1].handCards)).toEqual(['theirs'])
      const discard = table(cards)
      discard.put(1, 'Davros, Dalek Creator', 'davros')
      discard.put(2, 'Grizzly Bears', 'theirs', 'handCards')
      bolt(discard, 2, 'bolt')
      advance(discard, 'postcombatMain', 1)
      drain(discard, ['discard', { value: 'theirs' }])
      expect(discard.seats[0].handCards.length).toBe(0)
      expect(discard.ids(discard.seats[1].graveyardCards)).toContain('theirs')
    })

    it('does nothing when no opponent lost 3 life, or at an opponent\'s end step', () => {
      const little = table(cards)
      little.put(1, 'Davros, Dalek Creator', 'davros')
      expect(little.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(little)
      advance(little, 'postcombatMain', 1)
      drain(little)
      expect(named(little, 1, 'Dalek').length).toBe(0)
      expect(little.seats[0].handCards.length).toBe(0)
      const other = table(cards)
      other.put(1, 'Davros, Dalek Creator', 'davros')
      bolt(other, 2, 'bolt')
      advance(other, 'postcombatMain', 2)
      drain(other)
      expect(named(other, 1, 'Dalek').length).toBe(0)
    })

    it('does not count your own life loss', () => {
      const game = table(cards)
      game.put(1, 'Davros, Dalek Creator', 'davros')
      bolt(game, 1, 'bolt')
      advance(game, 'postcombatMain', 1)
      drain(game)
      expect(named(game, 1, 'Dalek').length).toBe(0)
    })
  })

  describe('C42E Mortarion, Daemon Primarch', () => {
    const run = (answers: any[], pool = 2) => {
      const game = table(cards)
      game.put(1, 'Mortarion, Daemon Primarch', 'mortarion')
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(17)
      advance(game, 'postcombatMain', 1)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: pool }
      drain(game, answers)
      return game
    }

    it('pays {X}, at most the life you lost this turn, for X 2/2 menace Astartes Warriors', () => {
      const game = run([{ value: 2 }, 'yes'])
      const tokens = named(game, 1, 'Astartes Warrior')
      expect(tokens.length).toBe(2)
      expect([game.view(tokens[0]).power, game.view(tokens[0]).toughness]).toEqual([2, 2])
      expect(game.view(tokens[0]).keywords).toContain('Menace')
      expect(game.seats[0].manaCounters.colorless).toBe(0)
    })

    it('makes nothing when you choose 0, decline the payment or can\'t pay', () => {
      expect(named(run([{ value: 0 }]), 1, 'Astartes Warrior').length).toBe(0)
      expect(named(run([{ value: 3 }, 'no']), 1, 'Astartes Warrior').length).toBe(0)
      // With too little mana the payment is offered as one that can't be paid, and declining makes nothing.
      const poor = run([{ value: 3 }, 'no'], 1)
      expect(named(poor, 1, 'Astartes Warrior').length).toBe(0)
      expect(poor.seats[0].manaCounters.colorless).toBe(1)
    })

    it('has no X to pay when you lost no life, and does nothing at an opponent\'s end step', () => {
      const none = table(cards)
      none.put(1, 'Mortarion, Daemon Primarch', 'mortarion')
      advance(none, 'postcombatMain', 1)
      drain(none)
      expect(named(none, 1, 'Astartes Warrior').length).toBe(0)
      const other = table(cards)
      other.put(1, 'Mortarion, Daemon Primarch', 'mortarion')
      expect(other.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }).ok).toBe(true)
      drain(other)
      advance(other, 'postcombatMain', 2)
      drain(other)
      expect(named(other, 1, 'Astartes Warrior').length).toBe(0)
    })
  })

  describe("C42E Amzu, Swarm's Hunger", () => {
    const renew = (extra: (game: any) => void = () => {}) => {
      const game = table(cards)
      game.put(1, "Amzu, Swarm's Hunger", 'amzu')
      game.put(1, 'Kheru Goldkeeper', 'dead', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears')
      extra(game)
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 1, red: 0, green: 1, colorless: 2 }
      const activated = game.activate('dead', { targetCardId: 'bears' })
      expect(activated.ok, activated.error).toBe(true)
      return game
    }

    it('creates a 1/1 Insect with +1/+1 counters equal to the greatest mana value of the cards that left your graveyard', () => {
      const game = renew()
      drain(game, ['yes'])
      const insects = named(game, 1, 'Insect')
      expect(insects.length).toBe(1)
      expect(getCounterAmount(insects[0], '+1/+1')).toBe(Number(4))
      expect([game.view(insects[0]).power, game.view(insects[0]).toughness]).toEqual([5, 5])
    })

    it('may be declined, and works only once each turn', () => {
      const declined = renew()
      drain(declined, ['no'])
      expect(named(declined, 1, 'Insect').length).toBe(0)
      const twice = renew()
      drain(twice, ['yes'])
      twice.trigger([{ type: 'cards-left-graveyard', seatId: 1, cardIds: ['dead'] }])
      drain(twice, ['yes'])
      expect(named(twice, 1, 'Insect').length).toBe(1)
    })

    it('gives your other Insects menace, not Amzu\'s opponents\' Insects, and ignores cards leaving an opponent\'s graveyard', () => {
      const game = renew()
      drain(game, ['yes'])
      expect(game.view(named(game, 1, 'Insect')[0]).keywords).toContain('Menace')
      const opposing = table(cards)
      opposing.put(1, "Amzu, Swarm's Hunger", 'amzu')
      const theirs = opposing.put(2, 'Grizzly Bears', 'theirs')
      theirs.type_line = 'Creature — Insect'
      expect(opposing.view(theirs).keywords ?? []).not.toContain('Menace')
      opposing.trigger([{ type: 'cards-left-graveyard', seatId: 2, cardIds: ['gone'] }])
      drain(opposing, ['yes'])
      expect(named(opposing, 1, 'Insect').length).toBe(0)
    })
  })
})

describe("c42f-authored-creatures-steps-casts", () => {
  const table = __imp_table_1
  // C42F: an authored creature that animates an artifact with counters and moves the counters of a dying artifact, played through the rules engine.
  const NAMES = ['Donatello, Mutant Mechanic', 'Krile Baldesion', 'Pacifism', 'Shock', 'Sol Ring', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice in order: a string is the chosen value, an object is the whole answer.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60; guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
  }
  const counters = (card: any, type = '+1/+1') => getCounterAmount(card, type)

  const setup = () => {
    const game = table(cards)
    const donatello = game.put(1, 'Donatello, Mutant Mechanic', 'donatello')
    donatello.enteredTurnNumber = 0
    return game
  }

  describe('C42F Donatello, Mutant Mechanic', () => {
    it('puts three +1/+1 counters on an artifact you control, which becomes a 0/0 Robot creature if it was not a creature', () => {
      const game = setup()
      const ring = game.put(1, 'Sol Ring', 'ring')
      const activated = game.activate('donatello', { targetCardId: 'ring' })
      expect(activated.ok, activated.error).toBe(true)
      drain(game)
      expect(counters(ring)).toBe(3)
      const view = game.view(ring)
      expect(view.typeLine).toContain('Creature')
      expect(view.typeLine).toContain('Robot')
      expect(view.typeLine).toContain('Artifact')
      expect([view.power, view.toughness]).toEqual([3, 3])
    })

    it('only adds counters to an artifact that is already a creature, and only at sorcery speed and on your own artifacts', () => {
      const game = setup()
      const own = game.put(1, 'Sol Ring', 'ring')
      own.type_line = 'Artifact Creature — Construct'
      own.power = '1'
      own.toughness = '1'
      expect(game.activate('donatello', { targetCardId: 'ring' }).ok).toBe(true)
      drain(game)
      expect(counters(own)).toBe(3)
      expect(game.view(own).typeLine).not.toContain('Robot')
      const theirs = setup()
      theirs.put(2, 'Sol Ring', 'ring')
      expect(theirs.activate('donatello', { targetCardId: 'ring' }).ok).toBe(false)
      const combat = setup()
      combat.put(1, 'Sol Ring', 'ring')
      combat.state.step = 'declareAttackers'
      expect(combat.activate('donatello', { targetCardId: 'ring' }).ok).toBe(false)
    })

    it('puts the counters of a dying artifact with counters on a target artifact or creature you control', () => {
      const game = setup()
      game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('donatello', { targetCardId: 'ring' }).ok).toBe(true)
      drain(game)
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'ring' }).ok).toBe(true)
      drain(game, [{ value: 'bears' }])
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      expect(counters(game.onBattlefield(1, 'bears'))).toBe(3)
    })

    it('does nothing when an artifact without counters goes to the graveyard, or one you don\'t control', () => {
      const game = setup()
      const ring = game.put(1, 'Sol Ring', 'ring')
      game.put(1, 'Grizzly Bears', 'bears')
      ring.type_line = 'Artifact Creature — Construct'
      ring.power = '1'
      ring.toughness = '1'
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'ring' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'ring')).toBeUndefined()
      expect(counters(game.onBattlefield(1, 'bears'))).toBe(0)
      const theirs = setup()
      const other = theirs.put(2, 'Sol Ring', 'ring')
      other.type_line = 'Artifact Creature — Construct'
      other.power = '1'
      other.toughness = '1'
      other.plusOneCounters = 2
      theirs.put(1, 'Grizzly Bears', 'bears')
      expect(theirs.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'ring' }).ok).toBe(true)
      drain(theirs)
      expect(counters(theirs.onBattlefield(1, 'bears'))).toBe(0)
    })
  })

  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)

  describe('C42F Krile Baldesion', () => {
    const setup = () => {
      const game = table(cards)
      game.put(1, 'Krile Baldesion', 'krile')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'theirs', 'graveyardCards')
      game.put(2, 'Hill Giant', 'target')
      return game
    }

    it('returns a creature card with the same mana value as the noncreature spell you cast, and only that one is a legal target', () => {
      const game = setup()
      expect(game.cast(1, 'Pacifism', 'pacifism', { targetCardId: 'target' }).ok).toBe(true)
      const choices = offered(game)
      expect(choices).toContain('bears')
      expect(choices).not.toContain('giant')
      expect(choices).not.toContain('theirs')
      drain(game, [{ value: 'bears' }, 'yes'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['giant'])
    })

    it('may be declined, does nothing for a creature spell or with no matching card, and works once each turn', () => {
      const declined = setup()
      expect(declined.cast(1, 'Pacifism', 'pacifism', { targetCardId: 'target' }).ok).toBe(true)
      drain(declined, [{ value: 'bears' }, 'no'])
      expect(declined.seats[0].handCards.length).toBe(0)
      const creature = setup()
      expect(creature.cast(1, 'Hill Giant', 'cast-giant').ok).toBe(true)
      drain(creature)
      expect(creature.seats[0].handCards.length).toBe(0)
      const none = setup()
      expect(none.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(none)
      expect(none.seats[0].handCards.length).toBe(0)
      const once = setup()
      once.put(1, 'Grizzly Bears', 'bears-2', 'graveyardCards')
      expect(once.cast(1, 'Pacifism', 'pacifism', { targetCardId: 'target' }).ok).toBe(true)
      drain(once, [{ value: 'bears' }, 'yes'])
      expect(once.cast(1, 'Pacifism', 'pacifism-2', { targetCardId: 'target' }).ok).toBe(true)
      drain(once, [{ value: 'bears-2' }, 'yes'])
      expect(once.seats[0].handCards.length).toBe(1)
    })
  })
})

describe("c42g-authored-creatures-steps-casts", () => {
  const table = __imp_table_1
  // C42G: an authored creature that reacts to a spell that targets it and may change that spell's target, played through the rules engine.
  const NAMES = ["Speedball, New Warrior", 'Shock', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice in order: a string is the chosen value, an object is the whole answer.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60; guard += 1) {
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answered = game.answer(choice.chooserSeatId, typeof wanted === 'object' ? wanted : { value: wanted ?? options[0] ?? 'yes' })
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
  }
  const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id ?? option.value)

  describe('C42G Speedball, New Warrior', () => {
    const base = () => Number(cards.get('Speedball, New Warrior').toughness)
    const setup = () => {
      const game = table(cards)
      const speedball = game.put(1, 'Speedball, New Warrior', 'speedball')
      game.put(2, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Shock', 'shock', { targetCardId: 'speedball' }).ok).toBe(true)
      game.resolve()
      return { game, speedball }
    }

    it('gets +2/+2 until end of turn and may keep the target, so the spell then hits it', () => {
      const { game, speedball } = setup()
      expect(game.view(speedball).power).toBe(Number(cards.get('Speedball, New Warrior').power) + 2)
      expect(game.view(speedball).toughness).toBe(base() + 2)
      expect(offered(game)).toEqual(expect.arrayContaining(['keep', 'card:bears', 'seat:1', 'seat:2']))
      drain(game, ['keep'])
      expect(speedball.damageMarked).toBe(2)
      expect(game.onBattlefield(1, 'speedball')).toBeTruthy()
    })

    it('lets you choose a new target for the spell', () => {
      const { game, speedball } = setup()
      drain(game, ['seat:2'])
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(speedball.damageMarked ?? 0).toBe(0)
      expect(game.view(speedball).power).toBe(Number(cards.get('Speedball, New Warrior').power) + 2)
    })

    it('also triggers for your own spell, and not for a spell that doesn\'t target it', () => {
      const own = table(cards)
      const speedball = own.put(1, 'Speedball, New Warrior', 'speedball')
      expect(own.cast(1, 'Shock', 'shock', { targetCardId: 'speedball' }).ok).toBe(true)
      own.resolve()
      expect(own.view(speedball).toughness).toBe(base() + 2)
      drain(own, ['keep'])
      const other = table(cards)
      const untouched = other.put(1, 'Speedball, New Warrior', 'speedball')
      other.state.activeSeatId = 2
      expect(other.cast(2, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(true)
      drain(other)
      expect(other.view(untouched).toughness).toBe(base())
      expect(other.seats[0].lifeTotal).toBe(18)
    })
  })
})

describe("c43b-authored-spells-strive-and-fights", () => {
  // C43B: authored instants and sorceries (spellAbility): strive spells with any number of targets, and counter-then-fight / bite spells with a count or condition.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Solidarity of Heroes', 'Silence the Believers', 'Hour of Need', 'Struggle for Skemfar', 'Outmuscle', 'Blizzard Brawl',
      'Duel for Dominance', 'Beastie Beatdown', 'Sound the Trumpets', 'Reject Imperfection', 'Sheoldred\'s Restoration', 'Wurmquake', 'Stain the Mind',
      'Unmoored Ego', 'Thought Hemorrhage', 'Lightning Bolt', 'Giant Growth', 'Serra Angel', 'Craw Wurm', 'Snow-Covered Forest',
      'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const ok = (result: any) => expect(result.ok, result.error).toBe(true)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const derived = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const stats = (game: any, id: string) => [derived(game, id).power, derived(game, id).toughness]
  const tokens = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const counters = (game: any, id: string) => getCounterAmount(permanent(game, id), '+1/+1')

  describe('C43B strive spells', () => {
    it('Solidarity of Heroes doubles the +1/+1 counters on each target and costs more for each target beyond the first', () => {
      const game = table((_copy, seats) => {
        seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').counters = { '+1/+1': 2 }
        seats[0].battlefieldCards.find((card: any) => card.id === 'giant-1').counters = { '+1/+1': 3 }
      })
      ok(game.cast('Solidarity of Heroes', { targetCardIds: ['bears-1', 'giant-1'] }))
      expect(game.seats[0].manaCounters.green).toBe(7)
      game.resolve()
      expect(counters(game, 'bears-1')).toBe(4)
      expect(counters(game, 'giant-1')).toBe(6)
      expect(game.cast('Solidarity of Heroes', { targetCardIds: ['jace-1'] }).ok).toBe(false)
    })

    it('Silence the Believers exiles any number of target creatures and the Auras attached to them', () => {
      const game = table()
      ok(game.cast('Silence the Believers', { targetCardIds: ['giant-2', 'bears-1'] }))
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).not.toContain('pacifism-2')
      expect(game.ids(2)).toContain('splitter-2')
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2, 'exileCards')).toEqual(expect.arrayContaining(['giant-2', 'pacifism-2']))
      expect(game.ids(2, 'graveyardCards')).not.toContain('pacifism-2')
      expect(game.ids(1)).toContain('giant-1')
    })

    it('Hour of Need exiles the targets and each one\'s controller creates a 4/4 flying Sphinx', () => {
      const game = table()
      ok(game.cast('Hour of Need', { targetCardIds: ['giant-2', 'bears-1'] }))
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(1)).not.toContain('bears-1')
      expect(tokens(game, 1, 'Sphinx')).toHaveLength(1)
      expect(tokens(game, 2, 'Sphinx')).toHaveLength(1)
      expect(stats(game, tokens(game, 2, 'Sphinx')[0].id)).toEqual([4, 4])
      expect(derived(game, tokens(game, 2, 'Sphinx')[0].id).keywords).toContain('Flying')
    })
  })

  describe('C43B fights and bites', () => {
    it('Struggle for Skemfar puts a counter on your creature and fights up to one creature you don\'t control', () => {
      const game = table()
      ok(game.cast('Struggle for Skemfar', { targetCardId: 'giant-1', secondTargetCardId: 'bears-2' }))
      game.resolve()
      expect(counters(game, 'giant-1')).toBe(1)
      expect(game.ids(2)).not.toContain('bears-2')
      expect(permanent(game, 'giant-1').damageMarked).toBe(2)
      const alone = table()
      ok(alone.cast('Struggle for Skemfar', { targetCardId: 'giant-1' }))
      alone.resolve()
      expect(counters(alone, 'giant-1')).toBe(1)
      expect(alone.ids(2)).toContain('bears-2')
      expect(alone.cast('Struggle for Skemfar', { targetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Outmuscle fights after a counter and gives indestructible only when three green mana was spent', () => {
      const game = table()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 4, colorless: 0 }
      expect(game.cast('Outmuscle', { targetCardId: 'giant-1', secondTargetCardId: 'giant-1' }).ok).toBe(false)
      ok(game.cast('Outmuscle', { targetCardId: 'giant-1', secondTargetCardId: 'giant-2' }))
      game.resolve()
      expect(counters(game, 'giant-1')).toBe(1)
      expect(game.ids(2)).not.toContain('giant-2')
      expect(derived(game, 'giant-1').keywords).toContain('Indestructible')
      const poor = table()
      poor.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 9 }
      ok(poor.cast('Outmuscle', { targetCardId: 'giant-1', secondTargetCardId: 'giant-2' }))
      poor.resolve()
      expect(derived(poor, 'giant-1').keywords).not.toContain('Indestructible')
    })

    it('Blizzard Brawl pumps your creature only with three snow permanents, then the creatures fight', () => {
      const snow = (copy: any, seats: any[]) => { for (const id of ['s1', 's2', 's3']) seats[0].battlefieldCards.push(copy('Snow-Covered Forest', id, 1)) }
      const game = table(snow)
      ok(game.cast('Blizzard Brawl', { targetCardId: 'bears-1', secondTargetCardId: 'giant-2' }))
      game.resolve()
      expect(derived(game, 'bears-1').keywords).toContain('Indestructible')
      expect(game.ids(2)).not.toContain('giant-2')
      expect(permanent(game, 'bears-1').damageMarked).toBe(3)
      expect(game.ids(1)).toContain('bears-1')
      const two = table((copy, seats) => { for (const id of ['s1', 's2']) seats[0].battlefieldCards.push(copy('Snow-Covered Forest', id, 1)) })
      ok(two.cast('Blizzard Brawl', { targetCardId: 'bears-1', secondTargetCardId: 'bears-2' }))
      two.resolve()
      expect(two.ids(1)).not.toContain('bears-1')
      expect(two.ids(2)).not.toContain('bears-2')
    })

    it('Duel for Dominance adds a counter only with three creatures of different powers', () => {
      const three = (copy: any, seats: any[]) => { seats[0].battlefieldCards.push(copy('Craw Wurm', 'wurm-1', 1)) }
      const game = table(three)
      ok(game.cast('Duel for Dominance', { targetCardId: 'bears-1', secondTargetCardId: 'bears-2' }))
      game.resolve()
      expect(counters(game, 'bears-1')).toBe(1)
      const two = table()
      ok(two.cast('Duel for Dominance', { targetCardId: 'bears-1', secondTargetCardId: 'giant-2' }))
      two.resolve()
      expect(counters(two, 'bears-1')).toBe(0)
      expect(two.ids(1)).not.toContain('bears-1')
      expect(permanent(two, 'giant-2').damageMarked).toBe(2)
    })

    it('Beastie Beatdown has your creature deal damage without taking any, with two counters under delirium', () => {
      const types = (copy: any, seats: any[]) => { seats[0].graveyardCards.push(copy('Grizzly Bears', 'g1', 1), copy('Lightning Bolt', 'g2', 1), copy('Sol Ring', 'g3', 1), copy('Forest', 'g4', 1)) }
      const game = table(types)
      ok(game.cast('Beastie Beatdown', { targetCardId: 'bears-1', secondTargetCardId: 'giant-2' }))
      game.resolve()
      expect(counters(game, 'bears-1')).toBe(2)
      expect(game.ids(2)).not.toContain('giant-2')
      expect(permanent(game, 'bears-1').damageMarked).toBe(0)
      const plain = table()
      ok(plain.cast('Beastie Beatdown', { targetCardId: 'bears-1', secondTargetCardId: 'giant-2' }))
      plain.resolve()
      expect(counters(plain, 'bears-1')).toBe(0)
      expect(permanent(plain, 'giant-2').damageMarked).toBe(2)
      expect(plain.cast('Beastie Beatdown', { targetCardId: 'bears-2', secondTargetCardId: 'giant-2' }).ok).toBe(false)
    })
  })

  describe('C43B counters, returns and named cards', () => {
    it('Sound the Trumpets counters a spell and recruits only when its mana value was 2 or less', () => {
      const hand = (copy: any, seats: any[]) => { seats[0].handCards.push(copy('Hill Giant', 'h1', 1)); seats[0].mainDeck.push(copy('Island', 'x1', 1)) }
      const cheap = table(hand)
      ok(cheap.castAs(2, 'Grizzly Bears'))
      ok(cheap.cast('Sound the Trumpets', { stackObjectId: cheap.state.stack[0].id }))
      cheap.resolve(['h1'])
      expect(cheap.ids(2, 'graveyardCards')).toContain('Grizzly Bears-card-2')
      expect(cheap.ids(1, 'graveyardCards')).toContain('h1')
      expect(tokens(cheap, 1, 'Human Soldier')).toHaveLength(1)
      const dear = table(hand)
      ok(dear.castAs(2, 'Hill Giant'))
      ok(dear.cast('Sound the Trumpets', { stackObjectId: dear.state.stack[0].id }))
      dear.resolve()
      expect(dear.ids(2, 'graveyardCards')).toContain('Hill Giant-card-2')
      expect(dear.ids(1, 'handCards')).toEqual(['h1'])
      expect(tokens(dear, 1, 'Human Soldier')).toHaveLength(0)
    })

    it('Reject Imperfection counters a spell and proliferates only when its mana value was 3 or less', () => {
      const marked = (_copy: any, seats: any[]) => { seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1').counters = { '+1/+1': 1 } }
      const cheap = table(marked)
      ok(cheap.castAs(2, 'Grizzly Bears'))
      ok(cheap.cast('Reject Imperfection', { stackObjectId: cheap.state.stack[0].id }))
      cheap.resolve(['bears-1'])
      expect(cheap.ids(2, 'graveyardCards')).toContain('Grizzly Bears-card-2')
      expect(counters(cheap, 'bears-1')).toBe(2)
      const dear = table(marked)
      ok(dear.castAs(2, 'Hill Giant'))
      ok(dear.cast('Reject Imperfection', { stackObjectId: dear.state.stack[0].id }))
      dear.resolve()
      expect(dear.ids(2, 'graveyardCards')).toContain('Hill Giant-card-2')
      expect(counters(dear, 'bears-1')).toBe(1)
    })

    it('Sheoldred\'s Restoration returns a creature, gains its mana value if kicked, otherwise loses it, and exiles itself', () => {
      const dead = (copy: any, seats: any[]) => { seats[0].graveyardCards.push(copy('Hill Giant', 'dead-1', 1)) }
      const plain = table(dead)
      expect(plain.cast('Sheoldred\'s Restoration', { targetCardId: 'grave-1' }).ok).toBe(false)
      ok(plain.cast('Sheoldred\'s Restoration', { targetCardId: 'dead-1' }))
      plain.resolve()
      expect(plain.ids(1)).toContain('dead-1')
      expect(plain.seats[0].lifeTotal).toBe(16)
      expect(plain.ids(1, 'exileCards')).toContain('Sheoldred\'s Restoration-card')
      const kicked = table(dead)
      ok(kicked.cast('Sheoldred\'s Restoration', { targetCardId: 'dead-1' }, { costs: { optional: ['kicker'] } }))
      kicked.resolve()
      expect(kicked.ids(1)).toContain('dead-1')
      expect(kicked.seats[0].lifeTotal).toBe(24)
    })

    it('Wurmquake creates an X/X Wurm with X the mana spent, and another for each opponent with three poison counters', () => {
      const game = table()
      ok(game.cast('Wurmquake'))
      game.resolve()
      const wurms = tokens(game, 1, 'Phyrexian Wurm')
      expect(wurms).toHaveLength(1)
      expect(stats(game, wurms[0].id)).toEqual([6, 6])
      expect(derived(game, wurms[0].id).keywords).toEqual(expect.arrayContaining(['Trample', 'Toxic']))
      const sick = table()
      sick.seats[1].poisonCounters = 3
      ok(sick.cast('Wurmquake'))
      sick.resolve()
      expect(tokens(sick, 1, 'Phyrexian Wurm')).toHaveLength(2)
      const three = table()
      three.seats[1].poisonCounters = 2
      ok(three.cast('Wurmquake'))
      three.resolve()
      expect(tokens(three, 1, 'Phyrexian Wurm')).toHaveLength(1)
    })

    it('Stain the Mind, Unmoored Ego and Thought Hemorrhage exile every card with the chosen name', () => {
      const named = (copy: any, seats: any[]) => {
        seats[1].handCards.push(copy('Hill Giant', 'hh1', 2), copy('Hill Giant', 'hh2', 2), copy('Grizzly Bears', 'hb', 2))
        seats[1].graveyardCards.push(copy('Hill Giant', 'hg', 2))
        seats[1].mainDeck.push(copy('Hill Giant', 'hl', 2), copy('Island', 'il', 2))
      }
      const stain = table(named)
      ok(stain.cast('Stain the Mind', { targetSeatId: 2 }))
      stain.resolve(['Hill Giant'])
      expect(stain.ids(2, 'exileCards').sort()).toEqual(['hg', 'hh1', 'hh2', 'hl'])
      expect(stain.ids(2, 'handCards')).toEqual(['hb'])
      const ego = table(named)
      expect(ego.cast('Unmoored Ego', { targetSeatId: 1 }).ok).toBe(false)
      ok(ego.cast('Unmoored Ego', { targetSeatId: 2 }))
      ego.resolve(['Hill Giant', 'hh1,hh2,hg,hl'])
      expect(ego.ids(2, 'exileCards')).toHaveLength(4)
      expect(ego.ids(2, 'handCards')).toHaveLength(3)
      const hemorrhage = table(named)
      ok(hemorrhage.cast('Thought Hemorrhage', { targetSeatId: 2 }))
      hemorrhage.resolve(['Hill Giant'])
      expect(hemorrhage.seats[1].lifeTotal).toBe(14)
      expect(hemorrhage.ids(2, 'exileCards')).toHaveLength(4)
    })
  })
})

describe("c43c-authored-spells-modes-searches-and-digs", () => {
  // C43C: authored instants and sorceries (spellAbility): commander modes, searches, library digs, mass destroy with mana and keyword-only spells.
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Will of the Mardu', 'Szat\'s Will', 'Entish Restoration', 'Enter the God-Eternals', 'Culling Ritual',
      'Dawnglow Infusion', 'Into the Time Vortex', 'Dire-Strain Rampage', 'Gather the Pack', 'Flow State', 'Perish the Thought', 'Olórin\'s Searing Light',
      'Lightning Bolt', 'Divination', 'Serra Angel', 'Craw Wurm', 'Llanowar Elves', 'Plains', 'Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Forest', 'Island', 'Swamp',
      'Mountain', 'Bonesplitter', 'Pacifism', 'Sol Ring'])
  })

  const table = (extra?: (copy: any, seats: any[]) => void) => c7Table(cards, extra)
  const ok = (result: any) => expect(result.ok, result.error).toBe(true)
  const permanent = (game: any, id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const derived = (game: any, id: string) => deriveCardCharacteristics(permanent(game, id), game.state.continuousEffects, game.seats, game.state)
  const stats = (game: any, id: string) => [derived(game, id).power, derived(game, id).toughness]
  const tokens = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const counters = (game: any, id: string) => getCounterAmount(permanent(game, id), '+1/+1')
  const commander = (_copy: any, seats: any[]) => { seats[0].commanderCard = seats[0].battlefieldCards.find((card: any) => card.id === 'bears-1') }
  const library = (names: string[]) => (copy: any, seats: any[]) => { seats[0].mainDeck = names.map((name, index) => copy(name, `lib-${index}`, 1)).reverse() }
  const spellsInGraveyard = (copy: any, seats: any[]) => { seats[0].graveyardCards.push(copy('Lightning Bolt', 'g-i', 1), copy('Divination', 'g-s', 1)) }

  describe('C43C commander modes', () => {
    it('Will of the Mardu makes a Warrior per creature a player controls, or deals damage equal to your creatures; both only with a commander', () => {
      const game = table()
      ok(game.cast('Will of the Mardu', {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 2 } } }))
      game.resolve()
      expect(tokens(game, 1, 'Warrior')).toHaveLength(2)
      expect(stats(game, tokens(game, 1, 'Warrior')[0].id)).toEqual([1, 1])
      const bite = table()
      ok(bite.cast('Will of the Mardu', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'giant-2' } } }))
      bite.resolve()
      expect(permanent(bite, 'giant-2').damageMarked).toBe(2)
      expect(table().cast('Will of the Mardu', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetSeatId: 2 }, 1: { targetCardId: 'giant-2' } } }).ok).toBe(false)
      const both = table(commander)
      ok(both.cast('Will of the Mardu', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetSeatId: 2 }, 1: { targetCardId: 'giant-2' } } }))
      both.resolve()
      expect(tokens(both, 1, 'Warrior')).toHaveLength(2)
      expect(both.ids(2)).not.toContain('giant-2')
    })

    it('Szat\'s Will makes each opponent sacrifice a creature with the greatest power, or exiles their graveyards for Thrulls', () => {
      const game = table()
      ok(game.cast('Szat\'s Will', {}, { modeIndexes: [0] }))
      game.resolve(['giant-2'])
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2)).toContain('bears-2')
      const weak = table()
      ok(weak.cast('Szat\'s Will', {}, { modeIndexes: [0] }))
      weak.resolve(['bears-2'])
      expect(weak.ids(2)).not.toContain('giant-2')
      expect(weak.ids(2)).toContain('bears-2')
      const grave = table((copy, seats) => { seats[1].graveyardCards.push(copy('Craw Wurm', 'cw', 2), copy('Grizzly Bears', 'gb', 2), copy('Lightning Bolt', 'lb', 2)) })
      ok(grave.cast('Szat\'s Will', {}, { modeIndexes: [1] }))
      grave.resolve()
      expect(grave.ids(2, 'graveyardCards')).toEqual([])
      expect(grave.ids(2, 'exileCards')).toHaveLength(4)
      expect(tokens(grave, 1, 'Thrull')).toHaveLength(6)
      expect(stats(grave, tokens(grave, 1, 'Thrull')[0].id)).toEqual([0, 1])
    })
  })

  describe('C43C searches and digs', () => {
    it('Entish Restoration sacrifices a land and searches for two basic lands, or three with a creature of power 4 or greater', () => {
      const lands = library(['Island', 'Forest', 'Swamp', 'Mountain'])
      const game = table(lands)
      ok(game.cast('Entish Restoration'))
      game.resolve(['lib-0', 'lib-1'])
      expect(game.ids(1)).not.toContain('forest-1')
      expect(game.ids(1)).toEqual(expect.arrayContaining(['lib-0', 'lib-1']))
      expect(game.ids(1)).not.toContain('lib-2')
      expect(permanent(game, 'lib-0').rotation).toBe(90)
      const big = table((copy, seats) => { lands(copy, seats); seats[0].battlefieldCards.push(copy('Craw Wurm', 'wurm-1', 1)) })
      ok(big.cast('Entish Restoration'))
      big.resolve(['lib-0', 'lib-1', 'lib-2'])
      expect(big.ids(1)).toEqual(expect.arrayContaining(['lib-0', 'lib-1', 'lib-2']))
    })

    it('Enter the God-Eternals deals 4 damage, gains that much life, mills four and amasses Zombies 4', () => {
      const game = table((copy, seats) => { seats[1].mainDeck.push(copy('Island', 'x1', 2), copy('Island', 'x2', 2), copy('Island', 'x3', 2), copy('Island', 'x4', 2), copy('Island', 'x5', 2)) })
      ok(game.cast('Enter the God-Eternals', { targetSeatId: 2, secondTargetCardId: 'giant-2' }))
      game.resolve()
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.seats[0].lifeTotal).toBe(24)
      expect(game.seats[1].mainDeck).toHaveLength(4)
      expect(tokens(game, 1, 'Zombie Army')).toHaveLength(1)
      expect(stats(game, tokens(game, 1, 'Zombie Army')[0].id)).toEqual([4, 4])
      expect(game.cast('Enter the God-Eternals', { targetSeatId: 2, secondTargetCardId: 'jace-2' }).ok).toBe(false)
    })

    it('Dire-Strain Rampage destroys a land (two basics) or another permanent (one basic) and its controller may search; flashback', () => {
      const lands = (copy: any, seats: any[]) => { seats[1].mainDeck.push(copy('Island', 'i1', 2), copy('Island', 'i2', 2), copy('Island', 'i3', 2)) }
      const land = table(lands)
      ok(land.cast('Dire-Strain Rampage', { targetCardId: 'forest-2' }))
      land.resolve(['yes', 'i1', 'i2'])
      expect(land.ids(2)).not.toContain('forest-2')
      expect(land.ids(2)).toEqual(expect.arrayContaining(['i1', 'i2']))
      expect(land.ids(2)).not.toContain('i3')
      const artifact = table(lands)
      ok(artifact.cast('Dire-Strain Rampage', { targetCardId: 'ring-2' }))
      artifact.resolve(['yes', 'i1'])
      expect(artifact.ids(2)).not.toContain('ring-2')
      expect(artifact.ids(2)).toContain('i1')
      expect(artifact.ids(2)).not.toContain('i2')
      expect(table(lands).cast('Dire-Strain Rampage', { targetCardId: 'giant-2' }).ok).toBe(false)
    })

    it('Gather the Pack puts a creature card (two with spell mastery) into your hand and the rest into your graveyard', () => {
      const top = library(['Hill Giant', 'Grizzly Bears', 'Island', 'Craw Wurm', 'Forest', 'Swamp'])
      const game = table(top)
      ok(game.cast('Gather the Pack'))
      game.resolve(['lib-1'])
      expect(game.ids(1, 'handCards')).toEqual(['lib-1'])
      expect(game.ids(1, 'graveyardCards')).toEqual(expect.arrayContaining(['lib-0', 'lib-2', 'lib-3', 'lib-4']))
      expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['lib-5'])
      const mastery = table((copy, seats) => { top(copy, seats); spellsInGraveyard(copy, seats) })
      ok(mastery.cast('Gather the Pack'))
      mastery.resolve(['lib-0,lib-3'])
      expect(mastery.ids(1, 'handCards')).toEqual(['lib-0', 'lib-3'])
    })

    it('Flow State puts one of the top three into your hand, or two with an instant and a sorcery card in your graveyard', () => {
      const top = library(['Hill Giant', 'Grizzly Bears', 'Island', 'Forest'])
      const game = table(top)
      ok(game.cast('Flow State'))
      game.resolve(['lib-1'])
      expect(game.ids(1, 'handCards')).toEqual(['lib-1'])
      expect(game.seats[0].mainDeck).toHaveLength(3)
      expect(game.seats[0].mainDeck[0].id === 'lib-2' || game.seats[0].mainDeck[0].id === 'lib-0').toBe(true)
      const both = table((copy, seats) => { top(copy, seats); spellsInGraveyard(copy, seats) })
      ok(both.cast('Flow State'))
      both.resolve(['lib-0,lib-2'])
      expect(both.ids(1, 'handCards')).toEqual(['lib-0', 'lib-2'])
      const one = table((copy, seats) => { top(copy, seats); seats[0].graveyardCards.push(copy('Lightning Bolt', 'g-i', 1)) })
      ok(one.cast('Flow State'))
      one.resolve(['lib-0'])
      expect(one.ids(1, 'handCards')).toEqual(['lib-0'])
    })

    it('Perish the Thought shuffles the chosen card from the target opponent\'s hand into their library', () => {
      const game = table((copy, seats) => { seats[1].handCards.push(copy('Hill Giant', 'h1', 2), copy('Island', 'h2', 2)) })
      expect(game.cast('Perish the Thought', { targetSeatId: 1 }).ok).toBe(false)
      ok(game.cast('Perish the Thought', { targetSeatId: 2 }))
      game.resolve(['h2'])
      expect(game.ids(2, 'handCards')).toEqual(['h1'])
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).toContain('h2')
    })
  })

  describe('C43C mass effects and keyword-only spells', () => {
    it('Culling Ritual destroys each nonland permanent with mana value 2 or less and adds mana for each', () => {
      const game = table()
      ok(game.cast('Culling Ritual'))
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.resolve()
      expect(game.ids(1)).not.toContain('bears-1')
      expect(game.ids(2)).not.toContain('bears-2')
      expect(game.ids(1)).toContain('giant-1')
      expect(game.ids(1)).toContain('forest-1')
      expect(game.ids(1)).not.toContain('ring-1')
      expect(game.ids(2)).not.toContain('splitter-2')
      expect(game.ids(2)).not.toContain('pacifism-2')
      const total = Object.values(game.seats[0].manaCounters as Record<string, number>).reduce((sum, value) => sum + value, 0)
      // Bears x2, Sol Ring x2, Bonesplitter (1) and Pacifism (2).
      expect(total).toBe(6)
    })

    it('Dawnglow Infusion gains X life for each of green and white mana spent', () => {
      const both = table()
      both.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 3, colorless: 0 }
      ok(both.cast('Dawnglow Infusion', {}, { xValue: 3, hybridManaPayments: ['green'] }))
      both.resolve()
      expect(both.seats[0].lifeTotal).toBe(26)
      const green = table()
      green.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 4, colorless: 0 }
      ok(green.cast('Dawnglow Infusion', {}, { xValue: 3, hybridManaPayments: ['green'] }))
      green.resolve()
      expect(green.seats[0].lifeTotal).toBe(23)
    })

    it('Olórin\'s Searing Light exiles the opponent\'s greatest-power creature; spell mastery deals its power to them', () => {
      const game = table()
      ok(game.cast('Olórin\'s Searing Light'))
      game.resolve(['giant-2'])
      expect(game.ids(2)).not.toContain('giant-2')
      expect(game.ids(2, 'exileCards')).toContain('giant-2')
      expect(game.seats[1].lifeTotal).toBe(20)
      const mastery = table(spellsInGraveyard)
      ok(mastery.cast('Olórin\'s Searing Light'))
      mastery.resolve(['giant-2'])
      expect(mastery.ids(2, 'exileCards')).toContain('giant-2')
      expect(mastery.seats[1].lifeTotal).toBe(17)
    })

    it('Into the Time Vortex is only cascade and rebound: it resolves and is exiled for rebound', () => {
      const game = table()
      ok(game.cast('Into the Time Vortex'))
      game.resolve()
      expect(game.ids(1, 'exileCards')).toContain('Into the Time Vortex-card')
    })
  })
})
