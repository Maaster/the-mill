// Consolidated test suite (4 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { table } from './support/c3-table'
import { advance } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c41c-authored-creatures-combat", () => {
  const NAMES = ['Grozoth', 'Herald of War', 'Cavern-Hoard Dragon', 'Norin the Wary', 'Zurgo Stormrender', 'Tiger-Tribe Hunter', 'Assaultron Dominator', 'Ainok Strike Leader', 'Merry, Esquire of Rohan', 'Hydra Trainer', 'Daxos of Meletis', 'Bonesplitter', 'Serra Angel', 'Hill Giant', 'Grizzly Bears', 'Sol Ring', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const pick = searches.shift()
        const found: any = resolveLandcycling(searching, pick === undefined ? searching.pendingLandcycling.candidateCardIds[0] : pick || null, undefined, pick === '', game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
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

  const poolOf = (counts: Partial<Record<string, number>>) => ({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...counts })

  describe('C41C searches, cost reductions and the exile-and-return trigger', () => {
    it('Grozoth searches for any number of cards with mana value 9 when it enters, and may lose defender for {4}', () => {
      const game = table(cards)
      game.seats[0].mainDeck.push(...['one', 'two'].map((id) => ({ ...structuredClone(cards.get('Grozoth')), id: `nine-${id}`, ownerSeatId: 1 })))
      const cast = game.cast(1, 'Grozoth', 'grozoth')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      drain(game, ['yes'], ['nine-one', 'nine-two'])
      expect(game.ids(game.seats[0].handCards).sort()).toEqual(['nine-one', 'nine-two'])
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('grozoth')
      // Defender: it can't attack until it loses defender.
      const idle = table(cards)
      idle.put(1, 'Grozoth', 'grozoth')
      advance(idle, 'beginningOfCombat')
      idle.state.attackers = []
      expect((declareAttacker(idle.seats, idle.state, 1, 'grozoth', 2) as any).ok).toBe(false)
      idle.seats[0].manaCounters = poolOf({ colorless: 4 })
      const done: any = idle.activate('grozoth')
      expect(done.ok, done.error).toBe(true)
      drain(idle)
      expect(idle.view(idle.onBattlefield(1, 'grozoth')).keywords).not.toContain('Defender')
    })

    it('Grozoth\'s search may be declined', () => {
      const game = table(cards)
      game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Grozoth')), id: 'nine-one', ownerSeatId: 1 })
      game.cast(1, 'Grozoth', 'grozoth')
      game.resolve()
      drain(game, ['no'])
      expect(game.seats[0].handCards.length).toBe(0)
    })

    it('Herald of War gets a counter on each attack and makes Angel and Human spells cheaper per counter', () => {
      const game = table(cards)
      const herald = game.put(1, 'Herald of War', 'herald')
      attack(game, 'herald')
      drain(game)
      expect(herald.plusOneCounters).toBe(1)
      // Serra Angel costs {3}{W}{W}; with two counters it costs {1}{W}{W}.
      const cheap = table(cards)
      cheap.put(1, 'Herald of War', 'herald').plusOneCounters = 2
      cheap.seats[0].manaCounters = poolOf({ white: 2, colorless: 1 })
      expect(cheap.cast(1, 'Serra Angel', 'angel').ok).toBe(true)
      const none = table(cards)
      none.put(1, 'Herald of War', 'herald')
      none.seats[0].manaCounters = poolOf({ white: 2, colorless: 1 })
      expect(none.cast(1, 'Serra Angel', 'angel').ok).toBe(false)
      // A creature that is neither an Angel nor a Human is not made cheaper.
      const giant = table(cards)
      giant.put(1, 'Herald of War', 'herald').plusOneCounters = 2
      giant.seats[0].manaCounters = poolOf({ red: 1, colorless: 1 })
      expect(giant.cast(1, 'Hill Giant', 'giant').ok).toBe(false)
    })

    it('Cavern-Hoard Dragon costs less per artifact the opponent with the most controls, and makes Treasures for the damaged player\'s artifacts', () => {
      const game = table(cards)
      game.put(2, 'Sol Ring', 'ring-1')
      game.put(2, 'Sol Ring', 'ring-2')
      game.seats[0].manaCounters = poolOf({ red: 2, colorless: 5 })
      const cast = game.cast(1, 'Cavern-Hoard Dragon', 'dragon')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      attack(game, 'dragon')
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game)
      const treasures = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')
      expect(treasures.length).toBe(2)
      expect(game.seats[1].lifeTotal).toBe(20 - base('Cavern-Hoard Dragon'))
      // Without artifacts it costs the full {7}{R}{R}.
      const full = table(cards)
      full.seats[0].manaCounters = poolOf({ red: 2, colorless: 5 })
      expect(full.cast(1, 'Cavern-Hoard Dragon', 'dragon').ok).toBe(false)
      // Our own artifacts do not count, and no artifacts means no Treasure.
      const own = table(cards)
      own.put(1, 'Sol Ring', 'ring-1')
      own.seats[0].manaCounters = poolOf({ red: 2, colorless: 5 })
      expect(own.cast(1, 'Cavern-Hoard Dragon', 'dragon').ok).toBe(false)
      const bare = table(cards)
      bare.put(1, 'Cavern-Hoard Dragon', 'dragon')
      attack(bare, 'dragon')
      finishBlocks(bare)
      dealCombatDamage(bare)
      drain(bare)
      expect(bare.seats[0].battlefieldCards.some((card: any) => card.name === 'Treasure')).toBe(false)
    })

    it('Norin exiles itself when a player casts a spell or a creature attacks and returns at the beginning of the next end step', () => {
      const cast = table(cards)
      cast.put(1, 'Norin the Wary', 'norin')
      cast.cast(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      drain(cast)
      expect(cast.ids(cast.seats[0].exileCards)).toContain('norin')
      advance(cast, 'postcombatMain')
      drain(cast)
      expect(cast.ids(cast.seats[0].battlefieldCards)).toContain('norin')
      expect(cast.ids(cast.seats[0].exileCards)).not.toContain('norin')
      const attacked = table(cards)
      attacked.put(2, 'Norin the Wary', 'norin')
      attacked.put(1, 'Grizzly Bears', 'bears')
      attack(attacked, 'bears')
      drain(attacked)
      expect(attacked.ids(attacked.seats[1].exileCards)).toContain('norin')
      // Nothing is cast and nobody attacks: it stays.
      const quiet = table(cards)
      quiet.put(1, 'Norin the Wary', 'norin')
      advance(quiet, 'beginningOfCombat')
      drain(quiet)
      expect(quiet.ids(quiet.seats[0].battlefieldCards)).toContain('norin')
    })
  })

  describe('C41C token departures', () => {
    it('Zurgo Stormrender draws when an attacking token leaves and drains when a token leaves otherwise', () => {
      // The commander fixture leaves out the catalog's keyword values.
      cards.get('Zurgo Stormrender').keywordValues = { Mobilize: 1 }
      const game = table(cards)
      game.put(1, 'Zurgo Stormrender', 'zurgo')
      attack(game, 'zurgo')
      drain(game)
      const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(token?.name).toBe('Warrior')
      // The attacking token dies in combat damage: draw a card.
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, token.id), {}, events)
      game.trigger(events)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[1].lifeTotal).toBe(20)
      // A token that is not attacking leaves: each opponent loses 1 life and nothing is drawn.
      const quiet = table(cards)
      quiet.put(1, 'Zurgo Stormrender', 'zurgo')
      const other = quiet.put(1, 'Grizzly Bears', 'bears')
      other.isToken = true
      const left: any[] = []
      destroyCreatureForRules(quiet.seats, quiet.state, findBattlefieldCard(quiet.seats, 'bears'), {}, left)
      quiet.trigger(left)
      drain(quiet)
      expect(quiet.seats[1].lifeTotal).toBe(19)
      expect(quiet.seats[0].handCards.length).toBe(0)
      // A nontoken creature leaving does nothing.
      const plain = table(cards)
      plain.put(1, 'Zurgo Stormrender', 'zurgo')
      plain.put(1, 'Grizzly Bears', 'bears')
      const gone: any[] = []
      destroyCreatureForRules(plain.seats, plain.state, findBattlefieldCard(plain.seats, 'bears'), {}, gone)
      plain.trigger(gone)
      drain(plain)
      expect(plain.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('C41C pack tactics, energy counters, token makers, conditional statics', () => {
    it('Tiger-Tribe Hunter may sacrifice another creature to deal damage equal to its power, only with 6 or more total attacking power', () => {
      const game = table(cards)
      game.put(1, 'Tiger-Tribe Hunter', 'hunter')
      game.put(1, 'Hill Giant', 'ally')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'victim')
      attack(game, 'hunter', 'ally')
      game.resolve()
      drain(game, ['bears', 'victim'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bears'])
      expect(game.onBattlefield(2, 'victim').damageMarked).toBe(base('Grizzly Bears'))
      // Declined: nothing is sacrificed and no damage is dealt.
      const declined = table(cards)
      declined.put(1, 'Tiger-Tribe Hunter', 'hunter')
      declined.put(1, 'Hill Giant', 'ally')
      declined.put(1, 'Grizzly Bears', 'bears')
      declined.put(2, 'Hill Giant', 'victim')
      attack(declined, 'hunter', 'ally')
      declined.resolve()
      drain(declined, [''])
      expect(declined.ids(declined.seats[0].graveyardCards)).toEqual([])
      expect(declined.onBattlefield(2, 'victim').damageMarked).toBe(0)
      // Total attacking power below 6: the trigger doesn't go on the stack.
      const weak = table(cards)
      weak.put(1, 'Tiger-Tribe Hunter', 'hunter')
      weak.put(1, 'Grizzly Bears', 'bears')
      attack(weak, 'hunter')
      expect(weak.state.stack.length).toBe(0)
      expect(base('Tiger-Tribe Hunter')).toBeLessThan(6)
    })

    it('Assaultron Dominator gives two energy and lets you pay {E} for a counter of your choice on an attacking artifact creature', () => {
      const game = table(cards)
      const cast = game.cast(1, 'Assaultron Dominator', 'dominator')
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[0].energyCounters).toBe(2)
      const attacking = table(cards)
      const dominator = attacking.put(1, 'Assaultron Dominator', 'dominator')
      attacking.seats[0].energyCounters = 2
      attack(attacking, 'dominator')
      drain(attacking, ['yes', 'first strike'])
      expect(attacking.seats[0].energyCounters).toBe(1)
      expect(dominator.firstStrikeCounters).toBe(1)
      expect(dominator.plusOneCounters ?? 0).toBe(0)
      // A creature that is not an artifact doesn't trigger it.
      const plain = table(cards)
      plain.put(1, 'Assaultron Dominator', 'dominator')
      plain.put(1, 'Grizzly Bears', 'bears')
      plain.seats[0].energyCounters = 2
      attack(plain, 'bears')
      expect(plain.state.stack.length).toBe(0)
      // No energy: nothing to pay.
      const broke = table(cards)
      broke.put(1, 'Assaultron Dominator', 'dominator')
      attack(broke, 'dominator')
      drain(broke)
      expect(broke.seats[0].energyCounters ?? 0).toBe(0)
    })

    it('Ainok Strike Leader makes a tapped and attacking Goblin for each opponent, and its sacrifice protects creature tokens', () => {
      const game = table(cards)
      game.put(1, 'Ainok Strike Leader', 'ainok')
      attack(game, 'ainok')
      drain(game)
      const goblin = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(goblin?.name).toBe('Goblin')
      expect(goblin.rotation).toBe(90)
      expect(game.state.attackers.some((entry: any) => entry.cardId === goblin.id && entry.defenderSeatId === 2)).toBe(true)
      // A different attacker that is not the commander doesn't trigger it.
      const other = table(cards)
      other.put(1, 'Ainok Strike Leader', 'ainok')
      other.put(1, 'Grizzly Bears', 'bears')
      attack(other, 'bears')
      expect(other.state.stack.length).toBe(0)
      // Sacrifice: creature tokens gain indestructible.
      const guard = table(cards)
      guard.put(1, 'Ainok Strike Leader', 'ainok')
      const token = guard.put(1, 'Grizzly Bears', 'token')
      token.isToken = true
      const plain = guard.put(1, 'Hill Giant', 'plain')
      const done: any = guard.activate('ainok')
      expect(done.ok, done.error).toBe(true)
      drain(guard)
      expect(guard.ids(guard.seats[0].graveyardCards)).toContain('ainok')
      expect(guard.view(token).keywords).toContain('Indestructible')
      expect(guard.view(plain).keywords).not.toContain('Indestructible')
    })

    it('Merry has first strike only while equipped and draws when attacking with another legendary creature', () => {
      const game = table(cards)
      const merry = game.put(1, 'Merry, Esquire of Rohan', 'merry')
      expect(game.view(merry).keywords).not.toContain('First Strike')
      game.put(1, 'Bonesplitter', 'blade').attachedToCardId = 'merry'
      expect(game.view(merry).keywords).toContain('First Strike')
      game.put(1, 'Daxos of Meletis', 'daxos')
      attack(game, 'merry', 'daxos')
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      // Merry alone, or with a nonlegendary creature, doesn't draw.
      const alone = table(cards)
      alone.put(1, 'Merry, Esquire of Rohan', 'merry')
      alone.put(1, 'Grizzly Bears', 'bears')
      attack(alone, 'merry', 'bears')
      drain(alone)
      expect(alone.seats[0].handCards.length).toBe(0)
    })

    it('Hydra Trainer may exert as it attacks to pump a creature by the counters you control, and adapts for {2}{G}', () => {
      const game = table(cards)
      const hydra = game.put(1, 'Hydra Trainer', 'hydra')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      bears.plusOneCounters = 2
      hydra.plusOneCounters = 1
      advance(game, 'beginningOfCombat')
      game.state.attackers = []
      const declared: any = declareAttacker(game.seats, game.state, 1, 'hydra', 2, undefined, undefined, undefined, undefined, true)
      applyTurn(game, declared)
      pass(game, 1)
      pass(game, 2)
      drain(game, ['bears'])
      // Three counters on permanents you control: +3/+3 (the Bears already carry their two counters).
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 2 + 3)
      expect(game.view(bears).toughness).toBe(base('Grizzly Bears', 'toughness') + 2 + 3)
      expect(game.state.attackers[0].exerted).toBe(true)
      // Not exerted: no trigger.
      const plain = table(cards)
      plain.put(1, 'Hydra Trainer', 'hydra')
      attack(plain, 'hydra')
      expect(plain.state.stack.length).toBe(0)
      // Adapt 2 only when it has no +1/+1 counters.
      const adapt = table(cards)
      const grown = adapt.put(1, 'Hydra Trainer', 'hydra')
      const first: any = adapt.activate('hydra')
      expect(first.ok, first.error).toBe(true)
      drain(adapt)
      expect(grown.plusOneCounters).toBe(2)
      const second: any = adapt.activate('hydra')
      expect(second.ok, second.error).toBe(true)
      drain(adapt)
      expect(grown.plusOneCounters).toBe(2)
    })
  })
})

describe("c41d-authored-creatures-combat", () => {
  const NAMES = ['Greasefang, Okiba Boss', 'Wildborn Preserver', 'Tainted Adversary', 'Tester of the Tangential', 'Primordial Ooze', 'Vrestin, Menoptra Leader', 'Fearless Swashbuckler', 'Sky Skiff', 'Veteran Explorer', 'Hill Giant', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const pick = searches.shift()
        const found: any = resolveLandcycling(searching, pick === undefined ? searching.pendingLandcycling.candidateCardIds[0] : pick || null, undefined, pick === '', game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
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

  const poolOf = (counts: Partial<Record<string, number>>) => ({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...counts })

  describe('C41D reanimated Vehicles, optional X payments and counters', () => {
    it('Greasefang returns a Vehicle card at the beginning of combat with haste and returns it to hand at your next end step', () => {
      const game = table(cards)
      game.put(1, 'Greasefang, Okiba Boss', 'greasefang')
      game.put(1, 'Sky Skiff', 'skiff', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      advance(game, 'precombatMain')
      expect(game.state.step).toBe('beginningOfCombat')
      drain(game, ['skiff'])
      const skiff = game.onBattlefield(1, 'skiff')
      expect(skiff).toBeTruthy()
      expect(game.view(skiff).keywords).toContain('Haste')
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bears'])
      advance(game, 'postcombatMain')
      expect(game.state.step).toBe('endStep')
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('skiff')
      expect(game.onBattlefield(1, 'skiff')).toBeFalsy()
      // Only a non-Vehicle card in the graveyard: nothing happens.
      const none = table(cards)
      none.put(1, 'Greasefang, Okiba Boss', 'greasefang')
      none.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      advance(none, 'precombatMain')
      drain(none)
      expect(none.seats[0].battlefieldCards.length).toBe(1)
    })

    it('Wildborn Preserver puts X counters on itself when you pay {X} for another non-Human creature entering', () => {
      const game = table(cards)
      const preserver = game.put(1, 'Wildborn Preserver', 'preserver')
      game.seats[0].manaCounters = poolOf({ red: 2, green: 5 })
      const cast = game.cast(1, 'Hill Giant', 'giant')
      expect(cast.ok, cast.error).toBe(true)
      game.seats[0].manaCounters = poolOf({ colorless: 3 })
      drain(game, ['3', 'pay'])
      expect(preserver.plusOneCounters).toBe(3)
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      // Choosing 0, or a Human, or the Preserver's own entry gives nothing.
      const zero = table(cards)
      const idle = zero.put(1, 'Wildborn Preserver', 'preserver')
      zero.cast(1, 'Hill Giant', 'giant')
      drain(zero, ['0', 'decline'])
      expect(idle.plusOneCounters ?? 0).toBe(0)
      const human = table(cards)
      const plain = human.put(1, 'Wildborn Preserver', 'preserver')
      human.cast(1, 'Veteran Explorer', 'human')
      drain(human)
      expect(plain.plusOneCounters ?? 0).toBe(0)
      expect(human.state.stack.length).toBe(0)
    })

    it('Tainted Adversary may pay {2}{B} any number of times for counters and twice as many decayed Zombies', () => {
      const game = table(cards)
      const cast = game.cast(1, 'Tainted Adversary', 'adversary')
      expect(cast.ok, cast.error).toBe(true)
      game.seats[0].manaCounters = poolOf({ black: 2, colorless: 4 })
      drain(game, ['2', 'pay'])
      const adversary = game.onBattlefield(1, 'adversary')
      expect(adversary.plusOneCounters).toBe(2)
      const zombies = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
      expect(zombies.length).toBe(4)
      expect(game.view(zombies[0]).keywords).toContain('Decayed')
      expect(game.view(zombies[0]).power).toBe(2)
      // Paying nothing: no counters and no tokens.
      const none = table(cards)
      none.cast(1, 'Tainted Adversary', 'adversary')
      drain(none, ['0', 'decline'])
      expect(none.seats[0].battlefieldCards.filter((card: any) => card.isToken).length).toBe(0)
      expect(none.onBattlefield(1, 'adversary').plusOneCounters ?? 0).toBe(0)
    })

    it('Tester of the Tangential moves X +1/+1 counters to another creature when you pay {X} at the beginning of combat', () => {
      const game = table(cards)
      const tester = game.put(1, 'Tester of the Tangential', 'tester')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      tester.plusOneCounters = 3
      advance(game, 'precombatMain')
      game.seats[0].manaCounters = poolOf({ colorless: 2 })
      drain(game, ['2', 'pay', 'bears'])
      expect(tester.plusOneCounters).toBe(1)
      expect(bears.plusOneCounters).toBe(2)
      // Paying nothing moves nothing.
      const none = table(cards)
      const idle = none.put(1, 'Tester of the Tangential', 'tester')
      none.put(1, 'Grizzly Bears', 'bears')
      idle.plusOneCounters = 3
      advance(none, 'precombatMain')
      drain(none, ['0', 'decline'])
      expect(idle.plusOneCounters).toBe(3)
    })

    it('Primordial Ooze grows at your upkeep, then you pay {X} for its counters or it taps and deals X damage to you', () => {
      const paid = table(cards)
      const ooze = paid.put(1, 'Primordial Ooze', 'ooze')
      ooze.plusOneCounters = 1
      advance(paid, 'untap')
      expect(paid.state.step).toBe('upkeep')
      paid.seats[0].manaCounters = poolOf({ colorless: 2 })
      drain(paid, ['pay'])
      expect(ooze.plusOneCounters).toBe(2)
      expect(paid.seats[0].lifeTotal).toBe(20)
      expect(ooze.rotation ?? 0).toBe(0)
      const unpaid = table(cards)
      const hungry = unpaid.put(1, 'Primordial Ooze', 'ooze')
      hungry.plusOneCounters = 2
      advance(unpaid, 'untap')
      drain(unpaid, ['decline'])
      expect(hungry.plusOneCounters).toBe(3)
      expect(unpaid.seats[0].lifeTotal).toBe(17)
      expect(hungry.rotation).toBe(90)
      // It must attack each combat if able.
      const attacker = table(cards)
      attacker.put(1, 'Primordial Ooze', 'ooze')
      expect(JSON.stringify(attacker.view(attacker.onBattlefield(1, 'ooze')))).toContain('mustAttack')
    })

    it('Vrestin enters with X counters and X flying Insects, and Insects that attack get a counter each', () => {
      const game = table(cards)
      const cast = game.cast(1, 'Vrestin, Menoptra Leader', 'vrestin', {}, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      const vrestin = game.onBattlefield(1, 'vrestin')
      expect(vrestin.plusOneCounters).toBe(2)
      const insects = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
      expect(insects.length).toBe(2)
      expect(game.view(insects[0]).keywords).toContain('Flying')
      expect(game.view(insects[0]).typeLine).toContain('Insect')
      // Attacking with an Insect puts a counter on each attacking Insect, not on a Bear.
      const attack2 = table(cards)
      const first = attack2.put(1, 'Vrestin, Menoptra Leader', 'vrestin')
      const bears = attack2.put(1, 'Grizzly Bears', 'bears')
      attack(attack2, 'vrestin', 'bears')
      drain(attack2)
      expect(first.plusOneCounters).toBe(1)
      expect(bears.plusOneCounters ?? 0).toBe(0)
      // No Insect attacks: nothing.
      const quiet = table(cards)
      quiet.put(1, 'Vrestin, Menoptra Leader', 'vrestin')
      quiet.put(1, 'Grizzly Bears', 'bears')
      attack(quiet, 'bears')
      expect(quiet.state.stack.length).toBe(0)
    })

    it('Fearless Swashbuckler gives your Vehicles haste and loots three when a Pirate and a Vehicle attack together', () => {
      const game = table(cards)
      game.put(1, 'Fearless Swashbuckler', 'swashbuckler')
      const skiff = game.put(1, 'Sky Skiff', 'skiff')
      skiff.isCrewedThisTurn = true
      skiff.enteredTurnNumber = game.state.turnNumber
      expect(game.view(skiff).keywords).toContain('Haste')
      attack(game, 'swashbuckler', 'skiff')
      drain(game, ['deck-1-4', 'deck-1-3'])
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].graveyardCards.length).toBe(2)
      // A Pirate alone, or a Vehicle without a Pirate, doesn't trigger it.
      const alone = table(cards)
      alone.put(1, 'Fearless Swashbuckler', 'swashbuckler')
      attack(alone, 'swashbuckler')
      expect(alone.state.stack.length).toBe(0)
      const noPirate = table(cards)
      noPirate.put(1, 'Fearless Swashbuckler', 'swashbuckler')
      const other = noPirate.put(1, 'Sky Skiff', 'skiff')
      other.isCrewedThisTurn = true
      noPirate.put(1, 'Grizzly Bears', 'bears')
      attack(noPirate, 'skiff', 'bears')
      expect(noPirate.state.stack.length).toBe(0)
    })
  })
})

describe("c41e-authored-creatures-combat", () => {
  const NAMES = ['Elder Brain', 'Nightveil Specter', 'Sludge Monster', 'Firemane Commando', 'Bello, Bard of the Brambles', 'Isperia the Inscrutable', 'Augusta, Order Returned', 'Garnet, Princess of Alexandria', 'Beatrix, Loyal General', 'The Eldest Reborn', 'Bonesplitter', 'Gilded Lotus', 'Smothering Tithe', 'Grafted Exoskeleton', 'Sol Ring', 'Serra Angel', 'Hill Giant', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = [], picks: string[] = []) {
    const queue = [...answers]
    const searches = [...picks]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling)); guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching && !game.state.pendingKeywordChoice) {
        const pick = searches.shift()
        const found: any = resolveLandcycling(searching, pick === undefined ? searching.pendingLandcycling.candidateCardIds[0] : pick || null, undefined, pick === '', game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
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

  describe('C41E hand exile, linked impulse permissions and slime counters', () => {
    it('Elder Brain exiles the attacked player\'s hand, they draw that many cards, and you may play the exiled cards', () => {
      const game = table(cards)
      game.put(1, 'Elder Brain', 'brain')
      for (const id of ['h1', 'h2', 'h3']) game.put(2, 'Grizzly Bears', id, 'handCards')
      attack(game, 'brain')
      drain(game)
      expect(game.ids(game.seats[1].exileCards).sort()).toEqual(['h1', 'h2', 'h3'])
      expect(game.seats[1].handCards.length).toBe(3)
      expect(game.ids(game.seats[1].handCards)).not.toContain('h1')
      expect(game.seats[1].exileCards[0].landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'game', anyColorMana: true })
      // An empty hand: nothing is exiled and nothing is drawn.
      const empty = table(cards)
      empty.put(1, 'Elder Brain', 'brain')
      attack(empty, 'brain')
      drain(empty)
      expect(empty.seats[1].exileCards.length).toBe(0)
      expect(empty.seats[1].handCards.length).toBe(0)
      // Another attacker does not trigger it.
      const other = table(cards)
      other.put(1, 'Elder Brain', 'brain')
      other.put(1, 'Grizzly Bears', 'bears')
      other.put(2, 'Grizzly Bears', 'h1', 'handCards')
      attack(other, 'bears')
      expect(other.state.stack.length).toBe(0)
      expect(other.seats[1].handCards.length).toBe(1)
    })

    it('Nightveil Specter exiles the top card of the damaged player\'s library and lets you play it', () => {
      const game = table(cards)
      game.put(1, 'Nightveil Specter', 'specter')
      const top = game.seats[1].mainDeck[game.seats[1].mainDeck.length - 1].id
      attack(game, 'specter')
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game)
      const exiled = game.seats[1].exileCards.concat(game.seats[0].exileCards).find((card: any) => card.id === top)
      expect(exiled.exiledWithCardId).toBe('specter')
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'whileYouControlSource' })
      expect(game.seats[1].mainDeck.length).toBe(3)
      // Blocked: no combat damage to the player, nothing is exiled.
      const blocked = table(cards)
      blocked.put(1, 'Nightveil Specter', 'specter')
      blocked.put(2, 'Serra Angel', 'angel')
      attack(blocked, 'specter')
      runTo(blocked, 'declareBlockers')
      block(blocked, 'angel', 'specter')
      dealCombatDamage(blocked)
      drain(blocked)
      expect(blocked.seats[1].mainDeck.length).toBe(4)
    })

    it('Sludge Monster puts slime counters that turn non-Horror creatures into 2/2s without abilities, but not Horrors', () => {
      const game = table(cards)
      game.put(2, 'Serra Angel', 'angel')
      const cast = game.cast(1, 'Sludge Monster', 'sludge')
      expect(cast.ok, cast.error).toBe(true)
      drain(game, ['angel'])
      const angel = game.onBattlefield(2, 'angel')
      expect(game.view(angel).power).toBe(2)
      expect(game.view(angel).toughness).toBe(2)
      expect(game.view(angel).keywords).not.toContain('Flying')
      // A Horror with a slime counter keeps its abilities and statistics.
      const horror = table(cards)
      const first = horror.put(1, 'Sludge Monster', 'first')
      const castSecond = horror.cast(1, 'Sludge Monster', 'second')
      expect(castSecond.ok, castSecond.error).toBe(true)
      drain(horror, ['first'])
      expect(horror.view(first).power).toBe(base('Sludge Monster'))
      // Attacking puts a counter too; up to one target, so no target is fine.
      const attacker = table(cards)
      attacker.put(1, 'Sludge Monster', 'sludge')
      attack(attacker, 'sludge')
      drain(attacker)
      expect(attacker.state.stack.length).toBe(0)
    })

    it('Firemane Commando draws for you attacking with two creatures, and for another player only if none attacked you', () => {
      const mine = table(cards)
      mine.put(1, 'Firemane Commando', 'commando')
      mine.put(1, 'Grizzly Bears', 'a')
      mine.put(1, 'Grizzly Bears', 'b')
      attack(mine, 'a', 'b')
      drain(mine)
      expect(mine.seats[0].handCards.length).toBe(1)
      // One attacker is not enough.
      const single = table(cards)
      single.put(1, 'Firemane Commando', 'commando')
      single.put(1, 'Grizzly Bears', 'a')
      attack(single, 'a')
      drain(single)
      expect(single.seats[0].handCards.length).toBe(0)
      // Another player attacks us with two creatures: no draw for them.
      const attacked = table(cards)
      attacked.put(2, 'Firemane Commando', 'commando')
      attacked.put(1, 'Grizzly Bears', 'a')
      attacked.put(1, 'Grizzly Bears', 'b')
      attack(attacked, 'a', 'b')
      drain(attacked)
      expect(attacked.seats[0].handCards.length).toBe(0)
      expect(attacked.seats[1].handCards.length).toBe(0)
      // They attack a third player with two creatures: they draw a card.
      const third = table(cards)
      third.seats.push({ ...structuredClone(third.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], mainDeck: [] })
      third.put(2, 'Firemane Commando', 'commando')
      third.put(1, 'Grizzly Bears', 'a')
      third.put(1, 'Grizzly Bears', 'b')
      advance(third, 'beginningOfCombat')
      third.state.attackers = []
      for (const id of ['a', 'b']) applyTurn(third, declareAttacker(third.seats, third.state, 1, id, 3) as any)
      pass(third, 1)
      pass(third, 2)
      pass(third, 3)
      drain(third)
      expect(third.seats[0].handCards.length).toBe(1)
      expect(third.seats[1].handCards.length).toBe(0)
    })

    it('Bello makes your big artifacts and enchantments 4/4 Elemental creatures during your turn only', () => {
      const game = table(cards)
      game.put(1, 'Bello, Bard of the Brambles', 'bello')
      const lotus = game.put(1, 'Gilded Lotus', 'lotus')
      const tithe = game.put(1, 'Smothering Tithe', 'tithe')
      const ring = game.put(1, 'Sol Ring', 'ring')
      const exoskeleton = game.put(1, 'Grafted Exoskeleton', 'exo')
      const theirs = game.put(2, 'Gilded Lotus', 'their-lotus')
      for (const card of [lotus, tithe]) {
        expect(game.view(card).power).toBe(4)
        expect(game.view(card).toughness).toBe(4)
        expect(game.view(card).typeLine).toContain('Creature')
        expect(game.view(card).typeLine).toContain('Elemental')
        expect(game.view(card).keywords).toEqual(expect.arrayContaining(['Indestructible', 'Haste']))
      }
      expect(game.view(ring).typeLine).not.toContain('Creature')
      expect(game.view(exoskeleton).typeLine).not.toContain('Creature')
      expect(game.view(theirs).typeLine).not.toContain('Creature')
      // On an opponent's turn they are not creatures.
      game.state.activeSeatId = 2
      expect(game.view(lotus).typeLine).not.toContain('Creature')
      // They can attack, and draw a card when they deal combat damage to a player.
      const attacker = table(cards)
      attacker.put(1, 'Bello, Bard of the Brambles', 'bello')
      attacker.put(1, 'Gilded Lotus', 'lotus')
      attack(attacker, 'lotus')
      finishBlocks(attacker)
      dealCombatDamage(attacker)
      drain(attacker)
      expect(attacker.seats[1].lifeTotal).toBe(16)
      expect(attacker.seats[0].handCards.length).toBe(1)
    })

    it('Isperia names a card, reveals the hand, and searches for a flying creature only if the named card is revealed', () => {
      const run = (name: string) => {
        const game = table(cards)
        game.put(1, 'Isperia the Inscrutable', 'isperia')
        game.put(2, 'Hill Giant', 'in-hand', 'handCards')
        game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Serra Angel')), id: 'angel', ownerSeatId: 1 })
        game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Hill Giant')), id: 'ground', ownerSeatId: 1 })
        attack(game, 'isperia')
        finishBlocks(game)
        dealCombatDamage(game)
        drain(game, [name], ['angel'])
        return game
      }
      const found = run('Hill Giant')
      expect(found.ids(found.seats[0].handCards)).toEqual(['angel'])
      // The named card isn't in their hand: no search, nothing comes to your hand.
      const missed = run('Grizzly Bears')
      expect(missed.seats[0].handCards.length).toBe(0)
    })

    it('Augusta has each player exile a graveyard card and counts the nonland ones for +1/+1 counters on an attacking creature', () => {
      const game = table(cards)
      const augusta = game.put(1, 'Augusta, Order Returned', 'augusta')
      game.put(1, 'Grizzly Bears', 'my-bears', 'graveyardCards')
      game.put(1, 'Island', 'my-island', 'graveyardCards')
      game.put(2, 'Hill Giant', 'their-giant', 'graveyardCards')
      attack(game, 'augusta')
      drain(game, ['my-bears', 'augusta'])
      expect(game.ids(game.seats[0].exileCards)).toEqual(['my-bears'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['their-giant'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['my-island'])
      expect(augusta.plusOneCounters).toBe(2)
      // Only lands exiled: no counters.
      const lands = table(cards)
      const plain = lands.put(1, 'Augusta, Order Returned', 'augusta')
      lands.put(1, 'Island', 'my-island', 'graveyardCards')
      lands.put(2, 'Island', 'their-island', 'graveyardCards')
      attack(lands, 'augusta')
      drain(lands)
      expect(lands.seats[0].graveyardCards.length + lands.seats[1].graveyardCards.length).toBe(0)
      expect(plain.plusOneCounters ?? 0).toBe(0)
      // Empty graveyards: nothing happens.
      const empty = table(cards)
      const bare = empty.put(1, 'Augusta, Order Returned', 'augusta')
      attack(empty, 'augusta')
      drain(empty)
      expect(bare.plusOneCounters ?? 0).toBe(0)
    })

    it('Garnet removes a lore counter from each chosen Saga and gets a +1/+1 counter for each', () => {
      const game = table(cards)
      const garnet = game.put(1, 'Garnet, Princess of Alexandria', 'garnet')
      const first = game.put(1, 'The Eldest Reborn', 'saga-1')
      const second = game.put(1, 'The Eldest Reborn', 'saga-2')
      const ignored = game.put(1, 'The Eldest Reborn', 'saga-3')
      first.loreCounters = 2
      second.loreCounters = 1
      ignored.loreCounters = 1
      const theirs = game.put(2, 'The Eldest Reborn', 'saga-4')
      theirs.loreCounters = 1
      attack(game, 'garnet')
      drain(game, ['saga-1,saga-2'])
      expect(first.loreCounters).toBe(1)
      expect(second.loreCounters ?? 0).toBe(0)
      expect(ignored.loreCounters).toBe(1)
      expect(theirs.loreCounters).toBe(1)
      expect(garnet.plusOneCounters).toBe(2)
      // Choosing none leaves everything as it is.
      const none = table(cards)
      const idle = none.put(1, 'Garnet, Princess of Alexandria', 'garnet')
      none.put(1, 'The Eldest Reborn', 'saga-1').loreCounters = 1
      attack(none, 'garnet')
      drain(none, [''])
      expect(none.onBattlefield(1, 'saga-1').loreCounters).toBe(1)
      expect(idle.plusOneCounters ?? 0).toBe(0)
    })

    it('Beatrix may attach any number of your Equipment to a target creature at the beginning of combat', () => {
      const game = table(cards)
      game.put(1, 'Beatrix, Loyal General', 'beatrix')
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Bonesplitter', 'blade-1')
      game.put(1, 'Bonesplitter', 'blade-2')
      game.put(2, 'Bonesplitter', 'their-blade')
      advance(game, 'precombatMain')
      expect(game.state.step).toBe('beginningOfCombat')
      drain(game, ['bears', 'blade-1,blade-2'])
      expect(game.onBattlefield(1, 'blade-1').attachedToCardId).toBe('bears')
      expect(game.onBattlefield(1, 'blade-2').attachedToCardId).toBe('bears')
      expect(game.onBattlefield(2, 'their-blade').attachedToCardId).toBeFalsy()
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 4)
      // Attaching none leaves the Equipment where it is.
      const none = table(cards)
      none.put(1, 'Beatrix, Loyal General', 'beatrix')
      none.put(1, 'Grizzly Bears', 'bears')
      none.put(1, 'Bonesplitter', 'blade')
      advance(none, 'precombatMain')
      drain(none, ['bears', ''])
      expect(none.onBattlefield(1, 'blade').attachedToCardId).toBeFalsy()
    })
  })
})

describe("c42a-authored-creatures-steps-casts", () => {
  // C42A: authored creatures that trigger on steps and casts, played through the rules engine.
  const NAMES = ['Spellgorger Weird', 'Forgotten Creation', 'Necroplasm', 'Ludevic, Necro-Alchemist', 'Tinybones, Trinket Thief',
    "Niv-Mizzet, Ghost Counsel", "G'raha Tia, Scion Reborn", 'Thalisse, Reverent Medium', 'Armory Paladin', 'Prismari Apprentice',
    'Discerning Financier', 'Keeper of the Accord', 'Braids, Conjurer Adept', 'Demonic Hordes', 'Wild Dogs', 'Kami of Transience', 'Aurora Phoenix', 'Grizzly Bears', 'Elvish Mystic', 'Hill Giant', 'Shock', 'Lightning Bolt', "Heroes' Reunion", 'Raise the Alarm',
    'Pacifism', 'Bonesplitter', 'Overrun', 'Mind Rot', 'Island', 'Forest', 'Plains', 'Mountain', 'Swamp']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  // Resolve the stack, answering each pending choice in order: a string is the chosen value, an object is the whole answer.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60; guard += 1) {
      const searching = game.seats.find((seat: any) => seat.pendingLandcycling)
      if (searching) {
        const wanted = queue.shift()
        const found: any = resolveLandcycling(searching, wanted === 'none' ? null : wanted ?? searching.pendingLandcycling.candidateCardIds[0], undefined, false, game.state, game.seats)
        expect(found.ok, found.error).toBe(true)
        continue
      }
      if (game.state.pendingKeywordChoice) {
        const choice = game.state.pendingKeywordChoice
        const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
        const wanted = queue.shift()
        const answer = typeof wanted === 'object' ? wanted : { value: wanted === 'yes' && choice.decision?.type === 'payCost' ? 'pay' : wanted === 'no' && choice.decision?.type === 'payCost' ? 'decline' : wanted ?? options[0] ?? 'yes' }
        const answered = game.answer(choice.chooserSeatId, answer)
        game.trigger(answered.events ?? [])
      } else if (game.state.stack.length) game.resolve()
      else break
    }
  }

  // Real step changes: the game moves from the step before and sends the step's events.
  const toUpkeep = (game: any, seatId = 1) => advance(game, 'untap', seatId)
  const toEndStep = (game: any, seatId = 1) => advance(game, 'postcombatMain', seatId)
  const counters = (card: any, type = '+1/+1') => getCounterAmount(card, type)
  const named = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('C42A Spellgorger Weird', () => {
    it('gets a +1/+1 counter for each noncreature spell you cast, not for a creature spell or an opponent\'s spell', () => {
      const game = table(cards)
      const weird = game.put(1, 'Spellgorger Weird', 'weird')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(counters(weird)).toBe(1)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(counters(weird)).toBe(1)
      expect(game.cast(2, 'Shock', 'shock2', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(counters(weird)).toBe(1)
      expect(game.view(weird).power).toBe(Number(cards.get('Spellgorger Weird').power) + 1)
    })
  })

  describe('C42A Forgotten Creation', () => {
    it('discards your hand and draws that many at your upkeep when you choose to', () => {
      const game = table(cards)
      game.put(1, 'Forgotten Creation', 'creation')
      for (const id of ['a', 'b', 'c']) game.put(1, 'Grizzly Bears', id, 'handCards')
      toUpkeep(game)
      drain(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(3)
      expect(game.ids(game.seats[0].handCards)).not.toContain('a')
      expect(game.seats[0].graveyardCards.length).toBe(3)
    })

    it('keeps your hand when you decline, and does nothing at an opponent\'s upkeep', () => {
      const game = table(cards)
      game.put(1, 'Forgotten Creation', 'creation')
      game.put(1, 'Grizzly Bears', 'a', 'handCards')
      toUpkeep(game)
      drain(game, ['no'])
      expect(game.ids(game.seats[0].handCards)).toEqual(['a'])
      const other = table(cards)
      other.put(1, 'Forgotten Creation', 'creation')
      other.put(1, 'Grizzly Bears', 'a', 'handCards')
      toUpkeep(other, 2)
      drain(other)
      expect(other.ids(other.seats[0].handCards)).toEqual(['a'])
      expect(other.state.pendingKeywordChoice).toBeFalsy()
    })
  })

  describe('C42A Necroplasm', () => {
    it('grows at your upkeep and at your end step destroys each creature with that mana value', () => {
      const game = table(cards)
      const ooze = game.put(1, 'Necroplasm', 'ooze')
      game.put(1, 'Elvish Mystic', 'mystic')
      game.put(2, 'Grizzly Bears', 'bears')
      toUpkeep(game)
      drain(game)
      expect(counters(ooze)).toBe(1)
      toEndStep(game)
      drain(game)
      expect(game.onBattlefield(1, 'mystic')).toBeUndefined()
      expect(game.onBattlefield(2, 'bears')).toBeTruthy()
      expect(game.onBattlefield(1, 'ooze')).toBeTruthy()
    })

    it('destroys itself when its mana value equals its counters, and does not trigger at an opponent\'s upkeep', () => {
      const game = table(cards)
      const ooze = game.put(1, 'Necroplasm', 'ooze')
      toUpkeep(game, 2)
      drain(game)
      expect(counters(ooze)).toBe(0)
      ooze.plusOneCounters = 3
      toEndStep(game)
      drain(game)
      expect(game.onBattlefield(1, 'ooze')).toBeUndefined()
    })
  })

  describe('C42A Ludevic, Necro-Alchemist', () => {
    it('lets the ending player draw at each end step when a player other than you lost life this turn', () => {
      const game = table(cards)
      game.put(2, 'Ludevic, Necro-Alchemist', 'ludevic')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      toEndStep(game)
      drain(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('does nothing when only you lost life this turn', () => {
      const game = table(cards)
      game.put(2, 'Ludevic, Necro-Alchemist', 'ludevic')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      toEndStep(game)
      drain(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(0)
    })

    it('is optional', () => {
      const game = table(cards)
      game.put(2, 'Ludevic, Necro-Alchemist', 'ludevic')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      toEndStep(game)
      drain(game, ['no'])
      expect(game.seats[0].handCards.length).toBe(0)
    })
  })

  describe('C42A Tinybones, Trinket Thief', () => {
    it('draws a card and loses 1 life at an end step after an opponent discarded, not for your own discard', () => {
      const game = table(cards)
      game.put(1, 'Tinybones, Trinket Thief', 'bones')
      for (const id of ['a', 'b']) game.put(2, 'Grizzly Bears', id, 'handCards')
      expect(game.cast(1, 'Mind Rot', 'rot', { targetSeatId: 2 }).ok).toBe(true)
      game.resolve()
      for (const id of ['a', 'b']) game.trigger(game.answer(2, { value: id }).events ?? [])
      drain(game)
      expect(game.seats[1].handCards.length).toBe(0)
      toEndStep(game)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      const own = table(cards)
      own.put(1, 'Tinybones, Trinket Thief', 'bones')
      toEndStep(own)
      drain(own)
      expect(own.seats[0].handCards.length).toBe(0)
      expect(own.seats[0].lifeTotal).toBe(20)
    })

    it('makes each opponent with no cards in hand lose 10 life', () => {
      const game = table(cards)
      game.put(1, 'Tinybones, Trinket Thief', 'bones')
      expect(game.activate('bones').ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(10)
      const full = table(cards)
      full.put(1, 'Tinybones, Trinket Thief', 'bones')
      full.put(2, 'Grizzly Bears', 'a', 'handCards')
      expect(full.activate('bones').ok).toBe(true)
      drain(full)
      expect(full.seats[1].lifeTotal).toBe(20)
    })
  })

  describe('C42A Niv-Mizzet, Ghost Counsel', () => {
    it('pays life equal to the life gained to draw that many cards, when you choose to', () => {
      const game = table(cards)
      game.put(1, 'Niv-Mizzet, Ghost Counsel', 'niv')
      for (let index = 0; index < 8; index += 1) game.put(1, 'Island', `extra-${index}`, 'mainDeck')
      expect(game.cast(1, "Heroes' Reunion", 'reunion', { targetSeatId: 1 }).ok).toBe(true)
      drain(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(7)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('drains one life with its tap ability and may then pay 1 life to draw', () => {
      const game = table(cards)
      const niv = game.put(1, 'Niv-Mizzet, Ghost Counsel', 'niv')
      niv.enteredTurnNumber = 0
      expect(game.activate('niv').ok).toBe(true)
      drain(game, ['yes'])
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.seats[0].handCards.length).toBe(1)
    })

    it('does nothing when you decline', () => {
      const game = table(cards)
      const niv = game.put(1, 'Niv-Mizzet, Ghost Counsel', 'niv')
      niv.enteredTurnNumber = 0
      expect(game.activate('niv').ok).toBe(true)
      drain(game, ['no'])
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[0].handCards.length).toBe(0)
    })
  })

  describe("C42A G'raha Tia, Scion Reborn", () => {
    it('pays life equal to the spell\'s mana value for a Hero with that many counters, once each turn', () => {
      const game = table(cards)
      game.put(1, "G'raha Tia, Scion Reborn", 'graha')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game, ['yes'])
      expect(game.seats[0].lifeTotal).toBe(19)
      const heroes = named(game, 1, 'Hero')
      expect(heroes.length).toBe(1)
      expect(counters(heroes[0])).toBe(1)
      expect(game.view(heroes[0]).power).toBe(2)
      expect(game.cast(1, 'Overrun', 'overrun').ok).toBe(true)
      drain(game, ['yes'])
      expect(named(game, 1, 'Hero').length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
    })

    it('does nothing when you decline or cast a creature spell', () => {
      const game = table(cards)
      game.put(1, "G'raha Tia, Scion Reborn", 'graha')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game, ['yes'])
      expect(named(game, 1, 'Hero').length).toBe(0)
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game, ['no'])
      expect(named(game, 1, 'Hero').length).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('C42A Thalisse, Reverent Medium', () => {
    it('creates a flying Spirit for each token you created this turn at each end step', () => {
      const game = table(cards)
      game.put(1, 'Thalisse, Reverent Medium', 'thalisse')
      expect(game.cast(1, 'Raise the Alarm', 'alarm').ok).toBe(true)
      drain(game)
      expect(named(game, 1, 'Soldier').length).toBe(2)
      toEndStep(game)
      drain(game)
      const spirits = named(game, 1, 'Spirit')
      expect(spirits.length).toBe(2)
      expect(game.view(spirits[0]).keywords).toContain('Flying')
    })

    it('makes nothing when you created no tokens, even if an opponent did', () => {
      const game = table(cards)
      game.put(1, 'Thalisse, Reverent Medium', 'thalisse')
      expect(game.cast(2, 'Raise the Alarm', 'alarm').ok).toBe(true)
      drain(game)
      toEndStep(game)
      drain(game)
      expect(named(game, 1, 'Spirit').length).toBe(0)
      expect(named(game, 2, 'Spirit').length).toBe(0)
    })
  })

  describe('C42A Armory Paladin', () => {
    it('exiles the top card of your library when you cast an Aura or Equipment spell', () => {
      const game = table(cards)
      game.put(1, 'Armory Paladin', 'paladin')
      game.put(2, 'Grizzly Bears', 'target')
      const top = game.seats[0].mainDeck.at(-1).id
      expect(game.cast(1, 'Pacifism', 'pacifism', { targetCardId: 'target' }).ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].exileCards)).toContain(top)
      const second = game.seats[0].mainDeck.at(-1).id
      expect(game.cast(1, 'Bonesplitter', 'splitter').ok).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].exileCards)).toContain(second)
    })

    it('does nothing for another kind of spell', () => {
      const game = table(cards)
      game.put(1, 'Armory Paladin', 'paladin')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].exileCards.length).toBe(0)
    })
  })

  describe('C42A Prismari Apprentice', () => {
    it('can\'t be blocked after an instant or sorcery, with a +1/+1 counter at mana value 5 or more', () => {
      const game = table(cards)
      const apprentice = game.put(1, 'Prismari Apprentice', 'apprentice')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.view(apprentice).keywords).toContain("Can't be blocked")
      expect(counters(apprentice)).toBe(0)
      expect(game.cast(1, 'Overrun', 'overrun').ok).toBe(true)
      drain(game)
      expect(counters(apprentice)).toBe(1)
    })

    it('does nothing for a creature spell', () => {
      const game = table(cards)
      const apprentice = game.put(1, 'Prismari Apprentice', 'apprentice')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(game.view(apprentice).keywords).not.toContain("Can't be blocked")
    })
  })

  describe('C42A Discerning Financier', () => {
    it('creates a Treasure at your upkeep when an opponent controls more lands than you', () => {
      const game = table(cards)
      game.put(1, 'Discerning Financier', 'financier')
      game.put(2, 'Island', 'land')
      toUpkeep(game)
      drain(game)
      expect(named(game, 1, 'Treasure').length).toBe(1)
    })

    it('creates nothing when the land counts are equal', () => {
      const game = table(cards)
      game.put(1, 'Discerning Financier', 'financier')
      game.put(1, 'Island', 'mine')
      game.put(2, 'Island', 'land')
      toUpkeep(game)
      drain(game)
      expect(named(game, 1, 'Treasure').length).toBe(0)
    })

    it('gives a Treasure you control to another player and draws you a card', () => {
      const game = table(cards)
      game.put(1, 'Discerning Financier', 'financier')
      const treasure = game.put(1, 'Island', 'treasure')
      Object.assign(treasure, { name: 'Treasure', type_line: 'Token Artifact — Treasure', isToken: true })
      expect(game.activate('financier', { targetCardId: 'treasure' }).ok).toBe(true)
      drain(game, ['2'])
      expect(game.onBattlefield(2, 'treasure')).toBeTruthy()
      expect(game.onBattlefield(1, 'treasure')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(1)
      expect(treasure).toBeTruthy()
    })
  })

  describe('C42A Keeper of the Accord', () => {
    it('makes a Soldier at an opponent\'s end step when they control more creatures than you', () => {
      const game = table(cards)
      game.put(1, 'Keeper of the Accord', 'keeper')
      game.put(2, 'Grizzly Bears', 'a')
      game.put(2, 'Hill Giant', 'b')
      toEndStep(game, 2)
      drain(game, ['no'])
      expect(named(game, 1, 'Soldier').length).toBe(1)
    })

    it('makes nothing when the creature counts are equal or at your own end step', () => {
      const game = table(cards)
      game.put(1, 'Keeper of the Accord', 'keeper')
      game.put(2, 'Grizzly Bears', 'a')
      toEndStep(game, 2)
      drain(game, ['no'])
      expect(named(game, 1, 'Soldier').length).toBe(0)
      const own = table(cards)
      own.put(1, 'Keeper of the Accord', 'keeper')
      own.put(2, 'Grizzly Bears', 'a')
      own.put(2, 'Hill Giant', 'b')
      toEndStep(own, 1)
      drain(own, ['no'])
      expect(named(own, 1, 'Soldier').length).toBe(0)
    })

    it('may fetch a basic Plains tapped when the opponent controls more lands', () => {
      const game = table(cards)
      game.put(1, 'Keeper of the Accord', 'keeper')
      game.put(2, 'Island', 'land')
      game.put(1, 'Plains', 'deck-plains', 'mainDeck')
      toEndStep(game, 2)
      drain(game, ['yes'])
      const plains = named(game, 1, 'Plains')
      expect(plains.length).toBe(1)
      expect(plains[0].rotation).toBe(90)
      const declined = table(cards)
      declined.put(1, 'Keeper of the Accord', 'keeper')
      declined.put(2, 'Island', 'land')
      declined.put(1, 'Plains', 'deck-plains', 'mainDeck')
      toEndStep(declined, 2)
      drain(declined, ['no'])
      expect(named(declined, 1, 'Plains').length).toBe(0)
    })
  })

  describe('C42A Braids, Conjurer Adept', () => {
    it('lets each player put an artifact, creature or land card from their hand onto the battlefield at their upkeep', () => {
      const game = table(cards)
      game.put(1, 'Braids, Conjurer Adept', 'braids')
      game.put(2, 'Hill Giant', 'giant', 'handCards')
      game.put(2, 'Shock', 'shock', 'handCards')
      toUpkeep(game, 2)
      drain(game, [{ value: 'giant' }])
      expect(game.onBattlefield(2, 'giant')).toBeTruthy()
      expect(game.ids(game.seats[1].handCards)).toEqual(['shock'])
    })

    it('offers no instant, and the player may decline', () => {
      const game = table(cards)
      game.put(1, 'Braids, Conjurer Adept', 'braids')
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      toUpkeep(game, 1)
      drain(game, ['decline'])
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
      expect(game.ids(game.seats[0].handCards)).toEqual(['giant'])
    })
  })

  describe('C42A Demonic Hordes', () => {
    it('destroys a target land with its tap ability', () => {
      const game = table(cards)
      const hordes = game.put(1, 'Demonic Hordes', 'hordes')
      hordes.enteredTurnNumber = 0
      game.put(2, 'Island', 'land')
      expect(game.activate('hordes', { targetCardId: 'land' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'land')).toBeUndefined()
    })

    it('keeps it untapped when you pay {B}{B}{B} at your upkeep', () => {
      const game = table(cards)
      const hordes = game.put(1, 'Demonic Hordes', 'hordes')
      game.put(1, 'Swamp', 'swamp')
      toUpkeep(game)
      game.seats[0].manaCounters.black = 3
      drain(game, ['yes'])
      expect(hordes.rotation).toBe(0)
      expect(game.seats[0].manaCounters.black).toBe(0)
      expect(game.onBattlefield(1, 'swamp')).toBeTruthy()
    })

    it('taps it and sacrifices a land chosen by an opponent when you don\'t pay', () => {
      const game = table(cards)
      const hordes = game.put(1, 'Demonic Hordes', 'hordes')
      game.put(1, 'Swamp', 'swamp')
      game.put(1, 'Forest', 'forest')
      toUpkeep(game)
      drain(game, ['no', { cardIds: ['swamp'] }])
      expect(hordes.rotation).toBe(90)
      expect(game.onBattlefield(1, 'swamp')).toBeUndefined()
      expect(game.onBattlefield(1, 'forest')).toBeTruthy()
    })
  })

  describe('C42A Wild Dogs', () => {
    it('goes to the player with the most life at your upkeep', () => {
      const game = table(cards)
      game.put(1, 'Wild Dogs', 'dogs')
      game.seats[1].lifeTotal = 25
      toUpkeep(game)
      drain(game)
      expect(game.onBattlefield(2, 'dogs')).toBeTruthy()
    })

    it('stays when you have the most life, or when life totals are tied', () => {
      const game = table(cards)
      game.put(1, 'Wild Dogs', 'dogs')
      game.seats[0].lifeTotal = 25
      toUpkeep(game)
      drain(game)
      expect(game.onBattlefield(1, 'dogs')).toBeTruthy()
      const tied = table(cards)
      tied.put(1, 'Wild Dogs', 'dogs')
      toUpkeep(tied)
      drain(tied)
      expect(tied.onBattlefield(1, 'dogs')).toBeTruthy()
    })
  })

  describe('C42A Kami of Transience', () => {
    it('gets a +1/+1 counter for each enchantment spell you cast', () => {
      const game = table(cards)
      const kami = game.put(1, 'Kami of Transience', 'kami')
      game.put(2, 'Grizzly Bears', 'target')
      expect(game.cast(1, 'Pacifism', 'pacifism', { targetCardId: 'target' }).ok).toBe(true)
      drain(game)
      expect(counters(kami)).toBe(1)
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      expect(counters(kami)).toBe(1)
    })

    it('returns from the graveyard at an end step after one of your enchantments went to your graveyard', () => {
      const game = table(cards)
      game.put(1, 'Kami of Transience', 'kami', 'graveyardCards')
      game.state.turnHistory = { turnNumber: game.state.turnNumber, entries: [{ event: 'putIntoGraveyardFromBattlefield', seatId: 1, cardId: 'ench',
        name: 'Pacifism', typeLine: 'Enchantment — Aura', colors: ['W'], manaValue: 2 }] }
      toEndStep(game)
      drain(game, ['yes'])
      expect(game.ids(game.seats[0].handCards)).toContain('kami')
    })

    it('stays in the graveyard when no enchantment of yours was put there this turn', () => {
      const game = table(cards)
      game.put(1, 'Kami of Transience', 'kami', 'graveyardCards')
      toEndStep(game)
      drain(game, ['yes'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('kami')
    })
  })

  describe('C42A Aurora Phoenix', () => {
    it('returns from the graveyard to your hand when you cast a spell with cascade', () => {
      const game = table(cards)
      game.put(1, 'Aurora Phoenix', 'phoenix', 'graveyardCards')
      expect(game.cast(1, 'Aurora Phoenix', 'second').ok).toBe(true)
      drain(game, ['no'])
      expect(game.ids(game.seats[0].handCards)).toContain('phoenix')
    })

    it('stays in the graveyard when you cast a spell without cascade or an opponent casts one', () => {
      const game = table(cards)
      game.put(1, 'Aurora Phoenix', 'phoenix', 'graveyardCards')
      expect(game.cast(1, 'Grizzly Bears', 'bears').ok).toBe(true)
      drain(game)
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Aurora Phoenix', 'other').ok).toBe(true)
      drain(game, ['no'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('phoenix')
    })
  })
})
