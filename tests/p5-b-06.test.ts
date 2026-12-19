// Consolidated test suite (23 original files).
import '../server/engine/index.mjs'
import { describe, beforeAll, expect, it } from 'vitest'
import { drainStack as drain, activateGroups, addSeat } from './support/table-helpers'
import { toEndStep } from './support/combat-table'
import { table as __imp_table_1 } from './support/c3-table'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects, getPlayerStatics, getCardSpell } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority } from '../server/combat-rules.mjs'
import { advance, finishBlocks } from './support/combat-table'
import { familyTable } from './support/family-table'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { setClassLevel } from '../shared/class-level.ts'
import { castSpell, performStateBasedActions } from '../server/rules-engine.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'

describe("b21a-granted-triggers", () => {
  const table = __imp_table_1
  // B21A: granted triggered abilities (GT4: a granted leaves-the-battlefield trigger looks back at the permanent's last known information).
  const NAMES = ['Treacherous Werewolf', 'Treacherous Vampire', 'Jaxis, the Troublemaker', 'Murder', 'Island', 'Grizzly Bears', 'Hill Giant',
    'Lightning Bolt', 'Cloudshift']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    // loadCommanderCardMap leaves out keyword costs: Jaxis's printed Blitz {1}{R}.
    cards.get('Jaxis, the Troublemaker').keywordCosts = { Blitz: { generic: 1, red: 1 } }
  })

  const fillGraveyard = (game: any, count: number) => { for (let i = 0; i < count; i += 1) game.put(1, 'Island', `gy-${i}`, 'graveyardCards') }
  describe('B21A Treacherous Werewolf', () => {
    it('with seven cards in your graveyard it is 4/4 and its controller loses 4 life when it dies', () => {
      const game = table(cards)
      const wolf = game.put(1, 'Treacherous Werewolf', 'wolf')
      fillGraveyard(game, 7)
      expect(game.view(wolf).power).toBe(4)
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'wolf' }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].graveyardCards.some((card: any) => card.id === 'wolf')).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(16)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('without threshold it has no dies trigger (six cards), and dying to damage with threshold still triggers', () => {
      const game = table(cards)
      game.put(1, 'Treacherous Werewolf', 'wolf')
      fillGraveyard(game, 6)
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'wolf' }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
      // A second Werewolf, now with seven other cards there, dies to lethal damage (state-based action).
      game.put(1, 'Island', 'gy-extra', 'graveyardCards')
      const second = game.put(1, 'Treacherous Werewolf', 'wolf-2')
      second.damageMarked = 3
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'wolf-2' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'wolf-2')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(16)
    })
    it('a Werewolf that was flickered is a new object and still has the threshold trigger (static, not a one-time grant)', () => {
      const game = table(cards)
      game.put(1, 'Treacherous Werewolf', 'wolf')
      fillGraveyard(game, 7)
      expect(game.cast(1, 'Cloudshift', 'shift', { targetCardId: 'wolf' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'wolf')).toBeTruthy()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'wolf' }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(16)
    })
  })

  describe('B21A Treacherous Vampire', () => {
    it('sacrificed on attack (no card exiled) with threshold: its controller loses 6 life', () => {
      const game = table(cards)
      const vampire = game.put(1, 'Treacherous Vampire', 'vamp')
      fillGraveyard(game, 7)
      expect(game.view(vampire).power).toBe(6)
      expect(game.view(vampire).keywords).toContain('Flying')
      game.trigger([{ type: 'creature-attacks', cardId: 'vamp', seatId: 1, defenderSeatId: 2 }])
      drain(game, ['decline'])
      expect(game.onBattlefield(1, 'vamp')).toBeUndefined()
      expect(game.seats[0].lifeTotal).toBe(14)
    })
    it('exiling a card from the graveyard on block keeps it; below threshold its death costs no life', () => {
      const game = table(cards)
      game.put(1, 'Treacherous Vampire', 'vamp')
      fillGraveyard(game, 1)
      game.trigger([{ type: 'creature-blocks', cardId: 'vamp', seatId: 1, attackerCardId: 'x' }])
      drain(game, ['gy-0'])
      expect(game.onBattlefield(1, 'vamp')).toBeTruthy()
      expect(game.ids(game.seats[0].exileCards)).toEqual(['gy-0'])
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'vamp' }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('B21A Jaxis, the Troublemaker', () => {
    it('{R}, {T}, discard: a hasty token copy of another creature you control that draws a card when it dies', () => {
      const game = table(cards)
      game.put(1, 'Jaxis, the Troublemaker', 'jaxis')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.put(1, 'Island', 'discard-me', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      // Not itself, not an opponent's creature.
      expect(game.activate('jaxis', { targetCardId: 'jaxis', discardCard: 'discard-me' }).ok).toBe(false)
      expect(game.activate('jaxis', { targetCardId: 'their-bears', discardCard: 'discard-me' }).ok).toBe(false)
      const activated = game.activate('jaxis', { targetCardId: 'giant', discardCard: 'discard-me' })
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters.red).toBe(0)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['discard-me'])
      expect(game.onBattlefield(1, 'jaxis').rotation).toBe(90)
      drain(game)
      const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken && card.name === 'Hill Giant')
      expect(token).toBeTruthy()
      expect(game.view(token).keywords).toContain('Haste')
      // The token dies: its controller draws a card.
      const hand = game.seats[0].handCards.length
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: token.id }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      // The original Hill Giant has no such ability.
      expect(game.cast(2, 'Murder', 'murder-2', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
    it('the token is sacrificed at the next end step and draws a card; only as a sorcery', () => {
      const game = table(cards)
      game.put(1, 'Jaxis, the Troublemaker', 'jaxis')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'c1', 'handCards')
      game.put(1, 'Island', 'c2', 'handCards')
      game.state.step = 'beginningOfCombat'
      expect(game.activate('jaxis', { targetCardId: 'bears', discardCard: 'c1' }).ok).toBe(false)
      game.state.step = 'precombatMain'
      expect(game.activate('jaxis', { targetCardId: 'bears', discardCard: 'c1' }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(1)
      const hand = game.seats[0].handCards.length
      toEndStep(game)
      drain(game)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
    })
    it('cast for its blitz cost {1}{R}: haste, then sacrificed at the end step and draws a card', () => {
      const game = table(cards)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
      const cast = game.cast(1, 'Jaxis, the Troublemaker', 'jaxis', {}, { blitz: true })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.view(game.onBattlefield(1, 'jaxis')).keywords).toContain('Haste')
      const hand = game.seats[0].handCards.length
      toEndStep(game)
      drain(game)
      expect(game.onBattlefield(1, 'jaxis')).toBeUndefined()
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })
})

describe("b21b-relative-targets", () => {
  const table = __imp_table_1
  // B21B: targets relative to another object.
  const NAMES = ['Victimize', 'Serra Angel', 'Soul of Shandalar', 'Pawpatch Recruit', 'Barrin\'s Spite', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island', 'Jace Beleren', 'Murder']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    cards.get('Pawpatch Recruit').keywordCosts = { Offspring: { generic: 2 } }
  })
  describe('B21B Soul of Shandalar', () => {
    it('{3}{R}{R}: 3 damage to a player and 3 to a creature that player controls; not a creature of another player', () => {
      const game = table(cards)
      game.put(1, 'Soul of Shandalar', 'soul')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'mine')
      expect(game.view(game.onBattlefield(1, 'soul')).keywords).toContain('First strike')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      expect(activateGroups(game, 1, 'soul', 0, [{ seatId: 2 }, { cardId: 'mine' }]).ok).toBe(false)
      const activated = activateGroups(game, 1, 'soul', 0, [{ seatId: 2 }, { cardId: 'giant' }])
      expect(activated.ok, activated.error).toBe(true)
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      // Unpaid: no mana left.
      expect(activateGroups(game, 1, 'soul', 0, [{ seatId: 2 }, null]).ok).toBe(false)
    })
    it('targets a planeswalker and a creature its controller controls; up to one creature may be none', () => {
      const game = table(cards)
      game.put(1, 'Soul of Shandalar', 'soul')
      const jace = game.put(2, 'Jace Beleren', 'jace')
      jace.numberCounter = 5
      game.put(2, 'Grizzly Bears', 'bears')
      expect(activateGroups(game, 1, 'soul', 0, [{ cardId: 'jace' }, { cardId: 'bears' }]).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'jace')?.numberCounter ?? 0).toBe(2)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
      expect(activateGroups(game, 1, 'soul', 0, [{ seatId: 2 }, null]).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
    })
    it('the creature target became illegal (changed controller): the player is still dealt damage (608.2b)', () => {
      const game = table(cards)
      game.put(1, 'Soul of Shandalar', 'soul')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(activateGroups(game, 1, 'soul', 0, [{ seatId: 2 }, { cardId: 'bears' }]).ok).toBe(true)
      const bears = game.seats[1].battlefieldCards.pop()
      game.seats[0].battlefieldCards.push(bears)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.onBattlefield(1, 'bears')).toBeTruthy()
    })
    it('{3}{R}{R}, exile it from your graveyard: it deals the damage from exile', () => {
      const game = table(cards)
      game.put(1, 'Soul of Shandalar', 'soul', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      const activated = activateGroups(game, 1, 'soul', 1, [{ seatId: 2 }, { cardId: 'bears' }])
      expect(activated.ok, activated.error).toBe(true)
      expect(game.ids(game.seats[0].exileCards)).toEqual(['soul'])
      expect(game.seats[0].manaCounters.red + game.seats[0].manaCounters.colorless).toBe(0)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.onBattlefield(2, 'bears')).toBeUndefined()
    })
  })

  describe('B21B Pawpatch Recruit', () => {
    it('an opponent targets a creature you control: a +1/+1 counter on another creature you control, not that one', () => {
      const game = table(cards)
      game.put(1, 'Pawpatch Recruit', 'recruit')
      game.put(1, 'Hill Giant', 'giant')
      expect(game.view(game.onBattlefield(1, 'recruit')).keywords).toContain('Trample')
      game.state.prioritySeatId = 2
      expect(game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' }).ok).toBe(true)
      // The trigger's target: the Giant (the targeted creature) is refused.
      const choice = game.state.pendingKeywordChoice
      expect(choice).toBeTruthy()
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.value ?? option.id)
      expect(options).toContain('recruit')
      expect(options).not.toContain('giant')
      drain(game, ['recruit'])
      expect(game.onBattlefield(1, 'recruit').plusOneCounters ?? 0).toBe(1)
      expect(game.onBattlefield(1, 'giant')).toBeUndefined()
    })
    it('your own spell targeting your creature, or an opponent targeting their own creature, does nothing', () => {
      const game = table(cards)
      game.put(1, 'Pawpatch Recruit', 'recruit')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' }).ok).toBe(true)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(game.cast(2, 'Murder', 'murder', { targetCardId: 'bears' }).ok).toBe(true)
      expect(game.state.stack).toHaveLength(1)
      drain(game)
      expect(game.onBattlefield(1, 'recruit').plusOneCounters ?? 0).toBe(0)
    })
    it('cast with offspring {2}: a 1/1 token copy enters too', () => {
      const game = table(cards)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 2 }
      const cast = game.cast(1, 'Pawpatch Recruit', 'recruit', {}, { offspring: true })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      drain(game)
      const token = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(token).toBeTruthy()
      expect(game.view(token).power).toBe(1)
    })
  })

  describe('B21B Barrin\'s Spite', () => {
    it('two creatures of one player: that player sacrifices the one they choose, the other returns to its owner\'s hand', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Hill Giant', 'mine')
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 1, red: 0, green: 0, colorless: 2 }
      // Controlled by different players: refused.
      expect(game.cast(1, 'Barrin\'s Spite', 'spite-0', { targetGroups: [{ cardId: 'bears' }, { cardId: 'mine' }] }).ok).toBe(false)
      expect(game.cast(1, 'Barrin\'s Spite', 'spite-1', { targetGroups: [{ cardId: 'bears' }, { cardId: 'bears' }] }).ok).toBe(false)
      const cast = game.cast(1, 'Barrin\'s Spite', 'spite', { targetGroups: [{ cardId: 'bears' }, { cardId: 'giant' }] })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount: any) => amount === 0)).toBe(true)
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice?.chooserSeatId).toBe(2)
      drain(game, [{ values: ['giant'] }])
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
      expect(game.seats[1].handCards.map((card: any) => card.id)).toEqual(['bears'])
    })
    it('one target became illegal (left): the other is sacrificed and nothing returns', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Barrin\'s Spite', 'spite', { targetGroups: [{ cardId: 'bears' }, { cardId: 'giant' }] }).ok).toBe(true)
      const bears = game.seats[1].battlefieldCards.shift()
      game.seats[1].handCards.push(bears)
      drain(game)
      expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
      expect(game.seats[1].handCards.map((card: any) => card.id)).toEqual(['bears'])
    })
  })

  describe('B21B Victimize', () => {
    it('two target creature cards in your graveyard return tapped when you sacrifice a creature', () => {
      const game = table(cards)
      game.put(1, 'Grizzly Bears', 'fodder')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards')
      game.put(1, 'Island', 'gy-island', 'graveyardCards')
      game.put(2, 'Hill Giant', 'their-giant', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }
      expect(game.cast(1, 'Victimize', 'v0', { targetCardId: 'gy-giant', secondTargetCardId: 'their-giant' }).ok).toBe(false)
      expect(game.cast(1, 'Victimize', 'v1', { targetCardId: 'gy-giant', secondTargetCardId: 'gy-island' }).ok).toBe(false)
      expect(game.cast(1, 'Victimize', 'v2', { targetCardId: 'gy-giant', secondTargetCardId: 'gy-giant' }).ok).toBe(false)
      const cast = game.cast(1, 'Victimize', 'v3', { targetCardId: 'gy-giant', secondTargetCardId: 'gy-angel' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
      drain(game)
      expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('fodder')
      expect(game.onBattlefield(1, 'gy-giant')?.rotation).toBe(90)
      expect(game.onBattlefield(1, 'gy-angel')?.rotation).toBe(90)
    })
    it('with no creature to sacrifice, nothing returns', () => {
      const game = table(cards)
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      game.put(1, 'Serra Angel', 'gy-angel', 'graveyardCards')
      expect(game.cast(1, 'Victimize', 'v', { targetCardId: 'gy-giant', secondTargetCardId: 'gy-angel' }).ok).toBe(true)
      drain(game)
      expect(game.onBattlefield(1, 'gy-giant')).toBeUndefined()
      expect(game.onBattlefield(1, 'gy-angel')).toBeUndefined()
    })
  })
})

describe("b21e-other-names", () => {
  // B21E: further names of the B21 list.
  const NAMES = ['Kamiz, Obscura Oculus', 'Lightning Bolt', 'Sculpted Sunburst', 'Reign of the Pit', 'Setessan Tactics', 'Serra Angel', 'Veteran Brawlers', 'Torment of Venom', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Island', 'Forest']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  describe('B21E Torment of Venom', () => {
    const setup = () => {
      const game: any = familyTable(cards)
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Sol Ring', 'ring')
      game.put(2, 'Forest', 'land')
      game.put(2, 'Island', 'card', 'handCards')
      return game
    }
    it('three -1/-1 counters; its controller sacrifices another nonland permanent (not the land, not the creature)', () => {
      const game = setup()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Torment of Venom', 'torment', { targetCardId: 'giant' })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      game.answer(2, { value: 'sacrifice' })
      // The only other nonland permanent is the Sol Ring (the land and the target creature can't be chosen).
      game.drain()
      expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['ring', 'giant']))
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('discards a card instead, or loses 3 life', () => {
      const discard = setup()
      discard.run('Torment of Venom', { targetCardId: 'giant' }, {}, ['discard', 'card'])
      expect(discard.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['card']))
      expect(discard.seats[1].lifeTotal).toBe(20)
      const life = setup()
      life.run('Torment of Venom', { targetCardId: 'giant' }, {}, ['life'])
      expect(life.seats[1].lifeTotal).toBe(17)
      expect(life.find('ring')).toBeTruthy()
      // A 2/2 dies to the counters; a discard with an empty hand means losing the life.
      const empty = setup()
      empty.seats[1].handCards = []
      empty.put(2, 'Grizzly Bears', 'bears')
      empty.run('Torment of Venom', { targetCardId: 'bears' }, {}, ['discard'])
      expect(empty.seats[1].lifeTotal).toBe(17)
      expect(empty.find('bears')).toBeUndefined()
      // Choosing to sacrifice with only the land and the target creature: the life is lost, the land stays.
      const lands = setup()
      lands.seats[1].battlefieldCards = lands.seats[1].battlefieldCards.filter((card: any) => card.id !== 'ring')
      lands.run('Torment of Venom', { targetCardId: 'giant' }, {}, ['sacrifice'])
      expect(lands.seats[1].lifeTotal).toBe(17)
      expect(lands.find('land')).toBeTruthy()
    })
  })

  describe('B21E Veteran Brawlers', () => {
    it('can\'t attack a defending player who controls an untapped land; can once it is tapped', () => {
      const paid: any = familyTable(cards)
      paid.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
      const cast = paid.castRaw(1, 'Veteran Brawlers', 'brawlers')
      expect(cast.ok, cast.error).toBe(true)
      expect(paid.seats[0].manaCounters.red + paid.seats[0].manaCounters.colorless).toBe(0)
      paid.drain()
      expect(paid.find('brawlers')).toBeTruthy()
      const game: any = familyTable(cards)
      game.put(1, 'Veteran Brawlers', 'brawlers')
      const land = game.put(2, 'Forest', 'their-land')
      game.put(1, 'Forest', 'my-land')
      advance(game, 'beginningOfCombat', 1)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect((declareAttacker(game.seats, game.state, 1, 'brawlers', 2) as any).ok).toBe(false)
      land.rotation = 90
      refreshBattlefieldRuleEffects(game.seats, game.state)
      // Your own untapped land doesn't matter for attacking.
      const declared: any = declareAttacker(game.seats, game.state, 1, "brawlers", 2)
      expect(declared.ok, declared.error).toBe(true)
    })
    it('can\'t block while you control an untapped land; can when all your lands are tapped', () => {
      const blocked: any = familyTable(cards)
      blocked.put(1, 'Grizzly Bears', 'attacker')
      blocked.put(2, 'Veteran Brawlers', 'brawlers')
      const land = blocked.put(2, 'Forest', 'their-land')
      blocked.attack('attacker')
      refreshBattlefieldRuleEffects(blocked.seats, blocked.state)
      expect((declareBlocker(blocked.seats, blocked.state, 2, 'brawlers', 'attacker', { probe: true }) as any).ok).toBe(false)
      land.rotation = 90
      refreshBattlefieldRuleEffects(blocked.seats, blocked.state)
      expect((declareBlocker(blocked.seats, blocked.state, 2, 'brawlers', 'attacker') as any).ok).toBe(true)
    })
  })

  describe('B21E Setessan Tactics', () => {
    it('strive {G} per extra target: two creatures get +1/+1 and a tap-to-fight ability until end of turn', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Serra Angel', 'angel')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 }
      expect(game.castRaw(1, 'Setessan Tactics', 'short', { targetCardIds: ['bears', 'giant'] }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 1 }
      const cast = game.castRaw(1, 'Setessan Tactics', 'tactics', { targetCardIds: ['bears', 'giant'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.green + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain()
      expect(game.view(game.find('bears')).power).toBe(3)
      expect(game.view(game.find('giant')).power).toBe(4)
      // The Giant (4/4 now) fights the Angel (4/4): both die; not itself.
      expect(game.activate('giant', { targetCardId: 'giant' }).ok).toBe(false)
      const fought = game.activate('giant', { targetCardId: 'angel' })
      expect(fought.ok, fought.error).toBe(true)
      expect(game.find('giant').rotation).toBe(90)
      game.drain()
      expect(game.find('angel')).toBeUndefined()
      expect(game.find('giant')).toBeUndefined()
    })
    it('the granted ability and the bonus end with the turn; an untargeted creature has neither', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'other')
      game.put(2, 'Serra Angel', 'angel')
      game.run('Setessan Tactics', { targetCardIds: ['bears'] })
      expect(game.activate('other', { targetCardId: 'angel' }).ok).toBe(false)
      Object.assign(game.state, { step: 'endStep', prioritySeatId: 1, attackers: [], blockers: [] })
      const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(advanced.ok, advanced.error).toBe(true)
      Object.assign(game.state, advanced.turnState)
      expect(game.view(game.find('bears')).power).toBe(2)
      const next: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      Object.assign(game.state, next.turnState, { prioritySeatId: 1 })
      expect(game.state.turnNumber).toBeGreaterThan(2)
      expect(game.activate('bears', { targetCardId: 'angel' }).ok).toBe(false)
    })
  })

  describe('B21E Reign of the Pit', () => {
    it('each player sacrifices a creature of their choice; an X/X flying Demon where X is their total power (3 + 4)', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Hill Giant', 'my-giant')
      game.put(1, 'Grizzly Bears', 'my-bears')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 4 }
      const cast = game.castRaw(1, 'Reign of the Pit', 'pit')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.black + game.seats[0].manaCounters.colorless).toBe(0)
      game.drain([['my-giant'], ['angel']])
      expect(game.find('my-giant')).toBeUndefined()
      expect(game.find('angel')).toBeUndefined()
      expect(game.find('my-bears')).toBeTruthy()
      expect(game.find('their-bears')).toBeTruthy()
      const demon = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(game.view(demon).power).toBe(3 + 4)
      expect(game.view(demon).toughness).toBe(7)
      expect(game.view(demon).keywords).toContain('Flying')
    })
    it('a player without creatures sacrifices nothing; X counts only what was sacrificed', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.run('Reign of the Pit')
      expect(game.find('their-bears')).toBeUndefined()
      const demon = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect(game.view(demon).power).toBe(2)
    })
  })

  describe('B21E Sculpted Sunburst', () => {
    it('{3}{W}{W}: you choose a 3-power creature; each opponent keeps one with equal or lesser power; every other creature is exiled', () => {
      const game: any = familyTable(cards)
      addSeat(game, cards)
      game.put(1, 'Hill Giant', 'my-giant')
      game.put(1, 'Grizzly Bears', 'my-bears')
      game.put(2, 'Serra Angel', 'angel')
      game.put(2, 'Grizzly Bears', 'their-bears')
      game.put(3, 'Hill Giant', 'third-giant')
      game.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      const cast = game.castRaw(1, 'Sculpted Sunburst', 'sunburst')
      expect(cast.ok, cast.error).toBe(true)
      expect(game.seats[0].manaCounters.white + game.seats[0].manaCounters.colorless).toBe(0)
      game.resolve()
      game.drain(['my-giant'])
      expect(game.find('my-giant')).toBeTruthy()
      expect(game.find('my-bears')).toBeUndefined()
      // Seat 2 could only keep the Bears (the 4-power Angel is more than 3); seat 3 keeps its Giant (equal power).
      expect(game.find('their-bears')).toBeTruthy()
      expect(game.find('angel')).toBeUndefined()
      expect(game.find('third-giant')).toBeTruthy()
    })
    it('no creature of yours: nothing is exiled', () => {
      const game: any = familyTable(cards)
      game.put(2, 'Serra Angel', 'angel')
      game.run('Sculpted Sunburst')
      expect(game.find('angel')).toBeTruthy()
    })
  })

  describe('B21E Kamiz, Obscura Oculus', () => {
    it('{1}{W}{U}{B}: whenever you attack, an attacking creature can\'t be blocked and connives; another with lesser power gains double strike', () => {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 0, green: 0, colorless: 1 }
      const cast = game.castRaw(1, 'Kamiz, Obscura Oculus', 'kamiz')
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((amount: any) => amount === 0)).toBe(true)
      game.drain()
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Island', 'top', 'mainDeck')
      game.put(1, 'Lightning Bolt', 'spell', 'handCards')
      game.attack('giant', 'bears', 'angel')
      // The target, then the discard (a nonland card: a +1/+1 counter); the Giant has 4 power now, so only the Bears has lesser power.
      game.drain(['giant', 'spell'])
      expect(game.view(game.find('giant')).keywords).toContain("Can't be blocked")
      expect(game.find('giant').plusOneCounters).toBe(1)
      expect(game.view(game.find('bears')).keywords).toContain('Double strike')
      expect(game.view(game.find('angel')).keywords).not.toContain('Double strike')
    })
    it('a land discarded: no counter; a creature with equal or greater power can\'t be chosen', () => {
      const game: any = familyTable(cards)
      game.put(1, 'Kamiz, Obscura Oculus', 'kamiz')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Serra Angel', 'angel')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'top', 'mainDeck')
      game.put(1, 'Forest', 'land', 'handCards')
      game.attack('giant', 'angel', 'bears')
      game.drain(['giant', 'land'])
      expect(game.find('giant').plusOneCounters ?? 0).toBe(0)
      // Only the Bears (2) has lesser power than the 3-power Giant: chosen automatically.
      expect(game.view(game.find('bears')).keywords).toContain('Double strike')
      expect(game.view(game.find('angel')).keywords).not.toContain('Double strike')
    })
  })
})

describe("b22a-token-creation-replacements", () => {
  // B22A: token-creation replacements (614.1a): bonus tokens for any token, for artifact tokens, and for tokens of a subtype.
  const NAMES = ['Stridehangar Automaton', 'Peregrin Took', 'Tippy-Toe, Terrific Partner', 'Quina, Qu Gourmet', 'Xorn', 'Bilbo, Fellow Conspirator',
    'Raise the Alarm', 'Big Score', 'Bake into a Pie', 'Parallel Lives', 'Grizzly Bears', 'Island', 'Revitalize']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const count = (game: any, name: string, seatId = 1) => game.tokens(seatId, name).length

  describe('B22A token-creation replacements', () => {
    it('Stridehangar Automaton adds one Thopter to artifact tokens only, and Thopters you control get +1/+1', () => {
      const game = table()
      game.put(1, 'Stridehangar Automaton', 'auto')
      game.run('Raise the Alarm')
      expect(count(game, 'Soldier')).toBe(2)
      expect(count(game, 'Thopter')).toBe(0)
      game.put(1, 'Island', 'discard', 'handCards')
      game.run('Big Score', {}, { costs: { payments: [{ cardIds: ['discard'] }] } })
      expect(count(game, 'Treasure')).toBe(2)
      expect(count(game, 'Thopter')).toBe(1)
      const thopter = game.tokens(1, 'Thopter')[0]
      expect([game.view(thopter).power, game.view(thopter).toughness].map(Number)).toEqual([2, 2])
      expect(game.view(thopter).keywords).toContain('Flying')
      // An opponent's tokens are not affected, and their Thopters don't get +1/+1.
      game.state.activeSeatId = 2; game.state.prioritySeatId = 2
      game.put(2, 'Island', 'discard2', 'handCards')
      const cast = game.castRaw(2, 'Big Score', 'score2', {}, { costs: { payments: [{ cardIds: ['discard2'] }] } })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(count(game, 'Treasure', 2)).toBe(2)
      expect(count(game, 'Thopter', 2)).toBe(0)
    })

    it('Peregrin Took adds one Food to each creation of one or more tokens; a doubler applies to the Food too; three Foods draw a card', () => {
      const game = table()
      game.put(1, 'Peregrin Took', 'took')
      game.run('Raise the Alarm')
      expect(count(game, 'Soldier')).toBe(2)
      expect(count(game, 'Food')).toBe(1)
      game.put(1, 'Parallel Lives', 'lives')
      game.run('Raise the Alarm')
      expect(count(game, 'Soldier')).toBe(6)
      expect(count(game, 'Food')).toBe(3)
      for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
      const foods = game.tokens(1, 'Food').map((card: any) => card.id)
      expect(game.activate('took', { costPayments: [{ cardIds: foods.slice(0, 2) }] }).ok).toBe(false)
      const hand = game.seats[0].handCards.length
      game.act('took', { costPayments: [{ cardIds: foods }] })
      expect(count(game, 'Food')).toBe(0)
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })

    it('Tippy-Toe adds one Food; at your end step it draws only if you gained life this turn (also after a step change)', () => {
      const game = table()
      game.put(1, 'Tippy-Toe, Terrific Partner', 'tippy')
      for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
      game.run('Raise the Alarm')
      expect(count(game, 'Food')).toBe(1)
      const hand = game.seats[0].handCards.length
      game.step('postcombatMain')
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand)
      const other = table()
      other.put(1, 'Tippy-Toe, Terrific Partner', 'tippy')
      for (const id of ['d1', 'd2']) other.put(1, 'Island', id, 'mainDeck')
      other.put(2, 'Grizzly Bears', 'bears')
      other.run('Revitalize')
      expect(other.seats[0].lifeTotal).toBe(23)
      const before = other.seats[0].handCards.length
      other.step('postcombatMain')
      other.drain()
      expect(other.seats[0].handCards.length).toBe(before + 1)
    })

    it('Quina adds a 1/1 green Frog; {2} and a Frog sacrificed put a +1/+1 counter on Quina', () => {
      const game = table()
      game.put(1, 'Quina, Qu Gourmet', 'quina')
      game.run('Raise the Alarm')
      expect(count(game, 'Frog')).toBe(1)
      const frog = game.tokens(1, 'Frog')[0]
      expect(game.view(frog).colors).toEqual(['G'])
      expect(game.activate('quina', { costPayments: [{ cardIds: [game.tokens(1, 'Soldier')[0].id] }] }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      game.act('quina', { costPayments: [{ cardIds: [frog.id] }] })
      expect(game.find('quina').plusOneCounters).toBe(1)
      expect(count(game, 'Frog')).toBe(0)
    })

    it('Xorn adds one Treasure to Treasure tokens only (two Xorns: two more)', () => {
      const game = table()
      game.put(1, 'Xorn', 'xorn')
      game.run('Raise the Alarm')
      expect(count(game, 'Treasure')).toBe(0)
      game.put(1, 'Island', 'discard', 'handCards')
      game.run('Big Score', {}, { costs: { payments: [{ cardIds: ['discard'] }] } })
      expect(count(game, 'Treasure')).toBe(3)
      game.put(1, 'Xorn', 'xorn2')
      game.put(1, 'Island', 'discard2', 'handCards')
      game.run('Big Score', {}, { costs: { payments: [{ cardIds: ['discard2'] }] } })
      expect(count(game, 'Treasure')).toBe(3 + 4)
    })

    it('Bilbo: a Food token comes with a Treasure token; other tokens do not', () => {
      const game = table()
      game.put(1, 'Bilbo, Fellow Conspirator', 'bilbo')
      game.run('Raise the Alarm')
      expect(count(game, 'Treasure')).toBe(0)
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Bake into a Pie', { targetCardId: 'bears' })
      expect(count(game, 'Food')).toBe(1)
      expect(count(game, 'Treasure')).toBe(1)
      // With Parallel Lives applied first: two Foods, each with a Treasure.
      game.put(1, 'Parallel Lives', 'lives')
      game.put(2, 'Grizzly Bears', 'bears2')
      game.run('Bake into a Pie', { targetCardId: 'bears2' })
      expect(count(game, 'Food')).toBe(3)
      expect(count(game, 'Treasure')).toBeGreaterThanOrEqual(3)
    })
  })
})

describe("b22aa-gaeas-liege", () => {
  // B22AA: Gaea's Liege.
  const NAMES = ["Gaea's Liege", 'Forest', 'Island', 'Grizzly Bears']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }
  const subtypes = (game: any, id: string) => String(game.view(game.find(id)).typeLine).split(' — ')[1] ?? ''

  describe("B22AA Gaea's Liege", () => {
    it('counts your Forests; attacking, the Forests of the defending player', () => {
      const game = table()
      game.put(1, "Gaea's Liege", 'liege')
      for (const id of ['f1', 'f2', 'f3']) game.put(1, 'Forest', id)
      game.put(2, 'Forest', 'theirs')
      game.put(2, 'Island', 'island')
      expect(pt(game, 'liege')).toEqual([3, 3])
      game.attack('liege')
      expect(pt(game, 'liege')).toEqual([1, 1])
    })
    it('{T}: a land becomes a Forest until the Liege leaves the battlefield (then counted too)', () => {
      const game = table()
      game.put(1, "Gaea's Liege", 'liege')
      game.put(1, 'Forest', 'f1')
      game.put(1, 'Island', 'island')
      game.act('liege', { targetCardId: 'island' })
      expect(subtypes(game, 'island')).toBe('Forest')
      expect(pt(game, 'liege')).toEqual([2, 2])
      game.kill('liege'); game.drain()
      expect(subtypes(game, 'island')).toBe('Island')
    })
  })
})

describe("b22ab-ultron", () => {
  // B22AB: Ultron, Artificial Malevolence.
  const NAMES = ['Ultron, Artificial Malevolence', 'Sol Ring', 'Ornithopter', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, card: any) => { const view = game.view(card); return [Number(view.power), Number(view.toughness)] }

  describe('B22AB Ultron, Artificial Malevolence', () => {
    it('pays {2}: a token copy of the artifact; a noncreature token is also a 2/2 Robot Villain creature', () => {
      const game = table()
      game.put(1, 'Ultron, Artificial Malevolence', 'ultron')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      game.enter('Sol Ring', 'ring')
      game.drain(['pay'])
      const token = game.tokens(1, 'Sol Ring')[0]
      expect(token).toBeTruthy()
      expect(game.seats[0].manaCounters.colorless).toBe(1)
      expect(String(game.view(token).typeLine)).toMatch(/Artifact.*Creature|Creature.*Artifact/)
      expect(String(game.view(token).typeLine)).toMatch(/Robot Villain/)
      expect(pt(game, token)).toEqual([2, 2])
    })
    it('a creature token stays as it is; declining makes no token; a token artifact entering does not trigger', () => {
      const game = table()
      game.put(1, 'Ultron, Artificial Malevolence', 'ultron')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 }
      game.enter('Ornithopter', 'thopter')
      game.drain(['pay'])
      const token = game.tokens(1, 'Ornithopter')[0]
      expect(pt(game, token)).toEqual([0, 2])
      expect(String(game.view(token).typeLine)).not.toMatch(/Robot/)
      game.enter('Sol Ring', 'ring')
      game.drain(['decline'])
      expect(game.tokens(1, 'Sol Ring')).toHaveLength(0)
    })
  })
})

describe("b22b-power-above-base", () => {
  // B22B: "power greater than its base power" (powerGreaterThanBase): a +1/+1 counter or a pump raises power above the base; a
  // base-power setting doesn't.
  const NAMES = ['Baird, Argivian Recruiter', 'Kutzil, Malamet Exemplar', 'Ms. Marvel, Elastic Ally', 'Grizzly Bears', 'Hill Giant', 'Giant Growth',
    'Island', 'Shock']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const deck = (game: any) => { for (const id of ['d1', 'd2', 'd3', 'd4']) game.put(1, 'Island', id, 'mainDeck') }
  const hit = (game: any, ...ids: string[]) => { game.attack(...ids); game.drain(); finishBlocks(game); game.drain(); game.dealCombatDamage(); game.drain() }

  describe('B22B power greater than base power', () => {
    it('Baird makes a Soldier at your end step only while you control a creature with power above its base power', () => {
      const game = table()
      game.put(1, 'Baird, Argivian Recruiter', 'baird')
      game.put(1, 'Grizzly Bears', 'bears')
      game.step('postcombatMain'); game.drain()
      expect(game.tokens(1, 'Soldier')).toHaveLength(0)
      const other = table()
      other.put(1, 'Baird, Argivian Recruiter', 'baird')
      other.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      other.step('postcombatMain'); other.drain()
      expect(other.tokens(1, 'Soldier')).toHaveLength(1)
    })

    it('Kutzil: opponents can\'t cast spells during your turn; one draw for a batch of pumped attackers, none for unpumped ones', () => {
      const game = table()
      deck(game)
      game.put(1, 'Kutzil, Malamet Exemplar', 'kutzil')
      game.put(2, 'Island', 'x', 'handCards')
      const blocked = game.castRaw(2, 'Shock', 'shock', { targetCardId: 'kutzil' })
      expect(blocked.ok).toBe(false)
      const bears = game.put(1, 'Grizzly Bears', 'bears'); bears.plusOneCounters = 1
      game.put(1, 'Hill Giant', 'giant').plusOneCounters = 2
      const hand = game.seats[0].handCards.length
      hit(game, 'bears', 'giant')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
      expect(game.seats[1].lifeTotal).toBe(20 - 3 - 5)
      const plain = table()
      deck(plain)
      plain.put(1, 'Kutzil, Malamet Exemplar', 'kutzil')
      plain.put(1, 'Grizzly Bears', 'bears')
      const before = plain.seats[0].handCards.length
      hit(plain, 'bears')
      expect(plain.seats[0].handCards.length).toBe(before)
      // On the opponent's turn they may cast spells.
      const theirs = table()
      theirs.put(1, 'Kutzil, Malamet Exemplar', 'kutzil')
      Object.assign(theirs.state, { activeSeatId: 2, prioritySeatId: 2 })
      expect(theirs.castRaw(2, 'Shock', 'shock', { targetCardId: 'kutzil' }).ok).toBe(true)
    })

    it('Ms. Marvel pumps a target as she enters; draws once each turn for pumped creatures dealing combat damage', () => {
      const game = table()
      deck(game)
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Hill Giant', 'giant')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Ms. Marvel, Elastic Ally', 'marvel', {}, { hybridManaPayments: ['white'] })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((n) => n === 0)).toBe(true)
      game.drain(['bears'])
      expect(Number(game.view(game.find('bears')).power)).toBe(4)
      game.find('giant').plusOneCounters = 1
      const hand = game.seats[0].handCards.length
      hit(game, 'bears', 'giant')
      expect(game.seats[0].handCards.length).toBe(hand + 1)
    })
  })
})

describe("b22c-mana-value-base-pt", () => {
  // B22C: base power and toughness equal to the object's own mana value (layer 7b), with counters and pumps on top (7c).
  const NAMES = ['Opalescence', 'March of the Machines', 'Starfield of Nyx', 'Animate Artifact', 'Sol Ring', 'Ornithopter', 'Pacifism',
    'Glorious Anthem', 'Bad Moon', 'Honor of the Pure', 'Giant Growth', 'Grizzly Bears', 'Worn Powerstone', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }
  const isCreature = (game: any, id: string) => /\bCreature\b/.test(game.view(game.find(id)).type_line ?? game.view(game.find(id)).typeLine ?? '')

  describe('B22C mana value base P/T', () => {
    it('Opalescence: each other non-Aura enchantment is a creature with base P/T equal to its mana value; not itself, not an Aura', () => {
      const game = table()
      game.put(1, 'Opalescence', 'opal')
      game.put(1, 'Glorious Anthem', 'anthem')
      game.put(2, 'Bad Moon', 'moon')
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('Pacifism', { targetCardId: 'bears' })
      expect(isCreature(game, 'anthem')).toBe(true)
      // Glorious Anthem (MV 3) pumps itself: 3/3 base +1/+1.
      expect(pt(game, 'anthem')).toEqual([4, 4])
      expect(pt(game, 'moon')).toEqual([3, 3])
      expect(isCreature(game, 'opal')).toBe(false)
      expect(isCreature(game, 'Pacifism-spell')).toBe(false)
      // A +1/+1 counter applies on top of the base (7c).
      game.find('moon').plusOneCounters = 2
      expect(pt(game, 'moon')).toEqual([5, 5])
    })

    it('March of the Machines: noncreature artifacts are creatures with P/T equal to mana value; a creature artifact keeps its own', () => {
      const game = table()
      game.put(1, 'March of the Machines', 'march')
      game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Worn Powerstone', 'stone')
      game.put(1, 'Ornithopter', 'thopter')
      expect(isCreature(game, 'ring')).toBe(true)
      expect(pt(game, 'ring')).toEqual([1, 1])
      expect(pt(game, 'stone')).toEqual([3, 3])
      expect(pt(game, 'thopter')).toEqual([0, 2])
      game.run('Giant Growth', { targetCardId: 'ring' })
      expect(pt(game, 'ring')).toEqual([4, 4])
    })

    it('Starfield of Nyx: only with five or more enchantments, only yours and not itself; the upkeep return is optional', () => {
      const game = table()
      game.put(1, 'Starfield of Nyx', 'field')
      for (const [name, id] of [['Glorious Anthem', 'a'], ['Bad Moon', 'b'], ['Honor of the Pure', 'c']]) game.put(1, name, id)
      game.put(2, 'Bad Moon', 'moon')
      expect(isCreature(game, 'a')).toBe(false)
      game.put(1, 'Glorious Anthem', 'ret', 'graveyardCards')
      game.step('untap')
      game.drain(['ret', 'yes'])
      expect(game.find('ret')).toBeTruthy()
      // Five enchantments now: the other non-Aura ones you control are creatures.
      expect(isCreature(game, 'a')).toBe(true)
      expect(isCreature(game, 'ret')).toBe(true)
      expect(isCreature(game, 'field')).toBe(false)
      expect(isCreature(game, 'moon')).toBe(false)
      // Honor of the Pure (MV 2), white: two Glorious Anthems and itself.
      expect(pt(game, 'c')).toEqual([2 + 2 + 1, 2 + 2 + 1])
      // An Aura returned with nothing to enchant stays in the graveyard (303.4g); declining returns nothing.
      const aura = table()
      aura.put(1, 'Starfield of Nyx', 'field')
      aura.put(1, 'Pacifism', 'pac', 'graveyardCards')
      aura.put(1, 'Honor of the Pure', 'hon', 'graveyardCards')
      aura.step('untap'); aura.drain(['pac', 'yes'])
      expect(aura.zone(1, 'graveyardCards')).toContain('pac')
      aura.step('untap'); aura.drain(['hon', 'no'])
      expect(aura.zone(1, 'graveyardCards')).toContain('hon')
    })

    it('Animate Artifact: a noncreature artifact becomes an artifact creature with P/T equal to its mana value; a creature is unchanged', () => {
      const game = table()
      game.put(1, 'Worn Powerstone', 'stone')
      game.put(1, 'Ornithopter', 'thopter')
      game.put(1, 'Grizzly Bears', 'bears')
      expect(game.cast('Animate Artifact', { targetCardId: 'bears' }).ok).toBe(false)
      game.run('Animate Artifact', { targetCardId: 'stone' })
      expect(isCreature(game, 'stone')).toBe(true)
      expect(pt(game, 'stone')).toEqual([3, 3])
      const other = table()
      other.put(1, 'Ornithopter', 'thopter')
      other.run('Animate Artifact', { targetCardId: 'thopter' })
      expect(pt(other, 'thopter')).toEqual([0, 2])
    })
  })
})

describe("b22d-band-together", () => {
  // B22D: Band Together.
  const NAMES = ['Band Together', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Craw Wurm', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const castIt = (game: any, targets: any) => {
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 2 }
    return game.castRaw(1, 'Band Together', 'spell', targets, {})
  }

  describe('B22D Band Together', () => {
    it('two creatures you control each deal damage equal to their power to another creature (2 + 2 kill a 3/3); {2}{G} is paid', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Grizzly Bears', 'bears2'); game.put(2, 'Hill Giant', 'giant')
      const result = castIt(game, { targetCardId: 'giant', secondTargetCardId: 'bears', thirdTargetCardId: 'bears2' })
      expect(result.ok, result.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((n) => n === 0)).toBe(true)
      game.trigger(result.events ?? []); game.drain()
      expect(game.find('giant')).toBeUndefined()
    })
    it('the other creature may be your own, but not one of the two; the two must be yours; unpaid it fails', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Craw Wurm', 'wurm')
      const own = castIt(game, { targetCardId: 'wurm', secondTargetCardId: 'bears' })
      expect(own.ok, own.error).toBe(true)
      game.trigger(own.events ?? []); game.drain()
      expect(game.find('wurm').damageMarked).toBe(2)
      const same = table()
      same.put(1, 'Serra Angel', 'angel')
      expect(castIt(same, { targetCardId: 'angel', secondTargetCardId: 'angel' }).ok).toBe(false)
      const theirs = table()
      theirs.put(2, 'Serra Angel', 'angel'); theirs.put(2, 'Hill Giant', 'giant')
      expect(castIt(theirs, { targetCardId: 'giant', secondTargetCardId: 'angel' }).ok).toBe(false)
      const poor = table()
      poor.put(1, 'Serra Angel', 'angel'); poor.put(2, 'Hill Giant', 'giant')
      poor.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      expect(poor.castRaw(1, 'Band Together', 'spell', { targetCardId: 'giant', secondTargetCardId: 'angel' }, {}).ok).toBe(false)
    })
  })
})

describe("b22e-enter-as-copy-exceptions", () => {
  // B22E: enter as a copy with exceptions (707.9b): Spark Double, Estrid's Invocation.
  const NAMES = ['Spark Double', "Estrid's Invocation", 'Vesuvan Doppelganger', 'Band Together', 'Isamaru, Hound of Konda', 'Grizzly Bears', 'Hill Giant',
    'Glorious Anthem', 'Serra Angel', 'Lightning Bolt', 'Island', 'Giant Growth', 'Oblivion Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }

  describe('B22E enter as a copy with exceptions', () => {
    it('Spark Double copies a creature you control, not legendary, with one more +1/+1 counter; not the pump or counters of the original', () => {
      const game = table()
      const isamaru = game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
      isamaru.plusOneCounters = 2
      game.put(2, 'Hill Giant', 'giant')
      game.run('Giant Growth', { targetCardId: 'isamaru' })
      const cast = game.cast('Spark Double')
      expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? [])
      game.resolve()
      expect(game.offered()).toEqual(['isamaru'])
      game.drain(['isamaru'])
      const double = game.find('Spark Double-spell')
      expect(double.name).toBe('Isamaru, Hound of Konda')
      expect(game.view(double).type_line ?? double.type_line).not.toMatch(/Legendary/)
      // Both stay: the copy isn't legendary (no legend rule).
      expect(game.find('isamaru')).toBeTruthy()
      expect(pt(game, 'Spark Double-spell')).toEqual([3, 3])
    })

    it("Spark Double may decline (a 0/0 Illusion dies) and can't copy an opponent's creature", () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      const cast = game.cast('Spark Double')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.offered()).toEqual([])
    })

    it("Estrid's Invocation copies an enchantment you control and flickers itself at your upkeep (a new object, it may copy again)", () => {
      const game = table()
      game.put(1, 'Glorious Anthem', 'anthem')
      game.put(1, 'Grizzly Bears', 'bears')
      const cast = game.cast("Estrid's Invocation")
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.drain(['anthem'])
      const invocation = game.find("Estrid's Invocation-spell")
      expect(invocation.name).toBe('Glorious Anthem')
      expect(pt(game, 'bears')).toEqual([4, 4])
      game.step('untap')
      game.drain(['yes', 'anthem'])
      const back = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Glorious Anthem')
      expect(back).toHaveLength(2)
      expect(pt(game, 'bears')).toEqual([4, 4])
      // Declining keeps it where it is.
      game.step('untap')
      game.drain(['no'])
      expect(game.find("Estrid's Invocation-spell")).toBeTruthy()
    })
  })
})

describe("b22f-trench-gorger", () => {
  // B22F: Trench Gorger.
  const NAMES = ['Trench Gorger', 'Island', 'Forest', 'Grizzly Bears', 'Giant Growth']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }
  const setup = () => {
    const game = table()
    game.seats[0].mainDeck = []
    for (const [name, id] of [['Island', 'i1'], ['Forest', 'f1'], ['Grizzly Bears', 'bears'], ['Island', 'i2']]) game.put(1, name, id, 'mainDeck')
    game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 6 }
    const cast = game.castRaw(1, 'Trench Gorger', 'gorger', {}, {})
    expect(cast.ok, cast.error).toBe(true)
    expect(Object.values(game.seats[0].manaCounters).every((n) => n === 0)).toBe(true)
    game.resolve()
    return game
  }
  const find = (game: any, ids: (string | null)[]) => {
    for (const id of ids) {
      const done: any = (resolveLandcycling as any)(game.seats[0], id, Math.random, false, game.state, game.seats)
      expect(done.ok, done.error).toBe(true)
    }
  }

  describe('B22F Trench Gorger', () => {
    it('exiles the lands found and has base P/T equal to their number; counters and pumps still apply on top', () => {
      const game = setup()
      game.resolve()
      game.answer(1, { value: 'yes' })
      expect(JSON.stringify(game.seats[0].pendingLandcycling?.candidateCardIds ?? [])).not.toContain('bears')
      find(game, ['i1', 'f1', null])
      game.drain()
      expect(game.zone(1, 'exileCards').sort()).toEqual(['f1', 'i1'])
      expect(pt(game, 'gorger')).toEqual([2, 2])
      game.find('gorger').plusOneCounters = 1
      expect(pt(game, 'gorger')).toEqual([3, 3])
      game.run('Giant Growth', { targetCardId: 'gorger' })
      expect(pt(game, 'gorger')).toEqual([6, 6])
      expect(game.view(game.find('gorger')).keywords).toContain('Trample')
    })
    it('declining keeps it 6/6; three lands make it 3/3', () => {
      const game = setup()
      game.drain(['no'])
      expect(pt(game, 'gorger')).toEqual([6, 6])
      expect(game.zone(1, 'exileCards')).toEqual([])
      const three = table()
      three.seats[0].mainDeck = []
      for (const [name, id] of [['Island', 'i1'], ['Forest', 'f1'], ['Island', 'i2']]) three.put(1, name, id, 'mainDeck')
      three.enter('Trench Gorger', 'gorger')
      three.resolve()
      three.answer(1, { value: 'yes' })
      find(three, ['i1', 'f1', 'i2'])
      three.drain()
      expect(pt(three, 'gorger')).toEqual([3, 3])
    })
  })
})

describe("b22g-minion-of-the-wastes", () => {
  // B22G: Minion of the Wastes (an as-enters life payment recorded on the permanent, read by its power and toughness).
  const NAMES = ['Minion of the Wastes', 'Giant Growth', 'Unsummon', 'Reanimate', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }

  describe('B22G Minion of the Wastes', () => {
    it('pays the chosen life as it enters ({3}{B}{B}{B} paid) and is that big; trample', () => {
      const game = table()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 3, red: 0, green: 0, colorless: 3 }
      const cast = game.castRaw(1, 'Minion of the Wastes', 'minion', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((n) => n === 0)).toBe(true)
      game.drain(['7'])
      expect(game.seats[0].lifeTotal).toBe(13)
      expect(pt(game, 'minion')).toEqual([7, 7])
      expect(game.view(game.find('minion')).keywords).toContain('Trample')
      game.run('Giant Growth', { targetCardId: 'minion' })
      expect(pt(game, 'minion')).toEqual([10, 10])
    })
    it('paying 0 life makes a 0/0 that dies; more life than you have is not offered', () => {
      const game = table()
      game.seats[0].lifeTotal = 3
      const cast = game.cast('Minion of the Wastes')
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.choice().decision).toMatchObject({ type: 'chooseNumber', max: 3 })
      game.drain(['0'])
      expect(game.seats[0].lifeTotal).toBe(3)
      expect(game.find('Minion of the Wastes-spell')).toBeUndefined()
    })
    it('entering without being cast still asks, and a returned Minion pays again (a new object)', () => {
      const game = table()
      game.put(1, 'Minion of the Wastes', 'minion', 'graveyardCards')
      game.run('Reanimate', { targetCardId: 'minion' }, {}, ['4'])
      // Reanimate: 6 life (its mana value), then 4 paid.
      expect(game.seats[0].lifeTotal).toBe(10)
      expect(pt(game, 'minion')).toEqual([4, 4])
      game.run('Unsummon', { targetCardId: 'minion' })
      expect(game.zone(1, 'handCards')).toContain('minion')
      const cast = game.castRaw(1, 'Minion of the Wastes', 'minion2', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain(['2'])
      expect(pt(game, 'minion2')).toEqual([2, 2])
    })
  })
})

describe("b22h-ratonhnhaketon", () => {
  // B22H: Ratonhnhaké꞉ton.
  const NAMES = ['Ratonhnhaké꞉ton', 'Bonesplitter', 'Shock', 'Grizzly Bears', 'Island', 'Sol Ring']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const name = 'Ratonhnhaké꞉ton'

  describe('B22H Ratonhnhaké꞉ton', () => {
    it('has hexproof and can\'t be blocked until it has dealt damage; then an Assassin with menace gets a returned Equipment', () => {
      const game = table()
      game.put(1, name, 'raton')
      game.put(1, 'Bonesplitter', 'splitter', 'graveyardCards')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'bears')
      const view = game.view(game.find('raton'))
      expect(view.keywords).toEqual(expect.arrayContaining(['Hexproof', "Can't be blocked"]))
      game.put(2, 'Island', 'x', 'handCards')
      expect(game.castRaw(2, 'Shock', 'shock', { targetCardId: 'raton' }).ok).toBe(false)
      game.attack('raton'); game.drain(); finishBlocks(game); game.drain()
      game.dealCombatDamage()
      expect(game.seats[1].lifeTotal).toBe(17)
      game.drain(['splitter'])
      const assassin = game.tokens(1, 'Assassin')[0]
      expect(assassin).toBeTruthy()
      expect(game.view(assassin).keywords).toContain('Menace')
      expect(game.find('splitter').attachedToCardId).toBe(assassin.id)
      expect(Number(game.view(assassin).power)).toBe(3)
      // It has dealt damage: no hexproof any more.
      expect(game.view(game.find('raton')).keywords).not.toContain('Hexproof')
    })
    it('with no Equipment card in your graveyard it still makes the Assassin', () => {
      const game = table()
      game.put(1, name, 'raton')
      game.put(1, 'Sol Ring', 'ring', 'graveyardCards')
      game.attack('raton'); game.drain(); finishBlocks(game); game.drain()
      game.dealCombatDamage(); game.drain()
      expect(game.tokens(1, 'Assassin')).toHaveLength(1)
      expect(game.zone(1, 'graveyardCards')).toContain('ring')
    })
  })
})

describe("b22i-meek-attack", () => {
  // B22I: Meek Attack.
  const NAMES = ['Meek Attack', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('B22I Meek Attack', () => {
    it('{1}{R}: puts a creature with total power and toughness 5 or less onto the battlefield with haste, sacrificed at the next end step', () => {
      const game = table()
      game.put(1, 'Meek Attack', 'meek')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      game.put(1, 'Serra Angel', 'angel', 'handCards')
      const activated = game.activate('meek')
      expect(activated.ok, activated.error).toBe(true)
      // {1}{R} paid from 20 of each.
      expect(game.seats[0].manaCounters.red).toBe(19)
      expect(Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0)).toBe(118)
      game.resolve()
      expect(game.offered()).toEqual(expect.arrayContaining(['bears']))
      expect(game.offered()).not.toContain('giant')
      expect(game.offered()).not.toContain('angel')
      game.drain(['bears'])
      expect(game.find('bears')).toBeTruthy()
      expect(game.view(game.find('bears')).keywords).toContain('Haste')
      game.step('postcombatMain'); game.drain()
      expect(game.find('bears')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
    it('may decline: nothing enters', () => {
      const game = table()
      game.put(1, 'Meek Attack', 'meek')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      game.act('meek', {}, ['decline'])
      expect(game.zone(1, 'handCards')).toContain('bears')
    })
  })
})

describe("b22j-animate-with-cda", () => {
  // B22J: animate with a characteristic-defining power and toughness (counted continuously).
  const NAMES = ["Beorn's Hospitality", 'Myth Realized', 'Druid Class', 'Grizzly Bears', 'Forest', 'Island', 'Divination', 'Giant Growth']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }
  const typeLine = (game: any, id: string) => { const view = game.view(game.find(id)); return view.type_line ?? view.typeLine }
  const spent = (game: any) => 120 - Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B22J animate with a characteristic-defining P/T', () => {
    it("Beorn's Hospitality: landfall puts a +1/+1 counter on a creature you control; {5}{G}{G} makes it a Bear with P/T equal to your lands, for good", () => {
      const game = table()
      game.put(1, "Beorn's Hospitality", 'beorn')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Forest', 'f1'); game.put(1, 'Forest', 'f2')
      game.enter('Forest', 'f3')
      game.drain(['bears'])
      expect(game.find('bears').plusOneCounters).toBe(1)
      const activated = game.activate('beorn')
      expect(activated.ok, activated.error).toBe(true)
      expect(spent(game)).toBe(7)
      game.resolve()
      expect(typeLine(game, 'beorn')).toMatch(/Enchantment Creature — Bear/)
      expect(pt(game, 'beorn')).toEqual([3, 3])
      game.put(1, 'Forest', 'f4')
      expect(pt(game, 'beorn')).toEqual([4, 4])
      game.step('postcombatMain'); game.drain(); game.step('endStep'); game.drain()
      expect(pt(game, 'beorn')).toEqual([4, 4])
    })

    it('Myth Realized: lore counters from noncreature spells and {2}{W}; {W} animates it until end of turn with P/T equal to its lore counters', () => {
      const game = table()
      game.put(1, 'Myth Realized', 'myth')
      for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Island', id, 'mainDeck')
      game.run('Divination')
      expect(game.find('myth').counters?.lore ?? game.find('myth').loreCounters).toBe(1)
      game.put(1, 'Grizzly Bears', 'bears')
      const lore = game.activate('myth', { index: 0 })
      expect(lore.ok, lore.error).toBe(true)
      expect(spent(game)).toBe(3)
      game.resolve()
      const animated = game.activate('myth', { index: 1 })
      expect(animated.ok, animated.error).toBe(true)
      expect(spent(game)).toBe(1)
      game.resolve()
      expect(typeLine(game, 'myth')).toMatch(/Creature — Monk Avatar/)
      expect(pt(game, 'myth')).toEqual([2, 2])
      game.act('myth', { index: 0 })
      expect(pt(game, 'myth')).toEqual([3, 3])
      game.step('postcombatMain'); game.drain(); game.step('endStep'); game.drain()
      expect(typeLine(game, 'myth')).not.toMatch(/Creature/)
    })

    it('Druid Class: landfall gains 1 life; level 2 plays an additional land; level 3 animates a land you control with haste, P/T equal to your lands', () => {
      const game = table()
      game.put(1, 'Druid Class', 'druid')
      setClassLevel(game.find('druid'), 1)
      game.put(1, 'Forest', 'f1'); game.put(1, 'Forest', 'f2')
      game.enter('Forest', 'f3'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(21)
      const statics = () => { refreshBattlefieldRuleEffects(game.seats, game.state); return getPlayerStatics(game.seats, game.state, 1) as any }
      expect(statics().additionalLandPlays ?? 0).toBe(0)
      expect(game.activate('druid', { index: 1 }).ok).toBe(false)
      game.act('druid', { index: 0 })
      expect(statics().additionalLandPlays).toBe(1)
      game.act('druid', { index: 1 }, ['f1'])
      const land = game.find('f1')
      expect(typeLine(game, 'f1')).toMatch(/Land Creature|Creature.*Land|Land.*Creature/)
      expect(game.view(land).keywords).toContain('Haste')
      expect(pt(game, 'f1')).toEqual([3, 3])
      game.put(1, 'Forest', 'f4')
      expect(pt(game, 'f1')).toEqual([4, 4])
    })
  })
})

describe("b22k-graveyard-copy-x", () => {
  // B22K: becoming a copy of a creature card in your graveyard with mana value X, keeping "this ability".
  const NAMES = ['Lazav, the Multifarious', 'Likeness Looter', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }
  const spent = (game: any) => 120 - Object.values(game.seats[0].manaCounters).reduce((sum: number, n: any) => sum + n, 0)

  describe('B22K graveyard copies for X', () => {
    it('Lazav surveils 1 as it enters; {X} copies a card of mana value X, named Lazav, legendary, and keeps the ability', () => {
      const game = table()
      game.put(1, 'Island', 'top', 'mainDeck')
      game.enter('Lazav, the Multifarious', 'lazav')
      game.drain()
      expect(game.zone(1, 'mainDeck')).toContain('top')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(2, 'Serra Angel', 'angel', 'graveyardCards')
      expect(game.activate('lazav', { index: 0, xValue: 2, targetCardId: 'giant' }).ok).toBe(false)
      expect(game.activate('lazav', { index: 0, xValue: 5, targetCardId: 'angel' }).ok).toBe(false)
      const result = game.activate('lazav', { index: 0, xValue: 2, targetCardId: 'bears' })
      expect(result.ok, result.error).toBe(true)
      expect(spent(game)).toBe(2)
      game.resolve()
      const lazav = game.find('lazav')
      expect(lazav.name).toBe('Lazav, the Multifarious')
      expect(game.view(lazav).type_line ?? lazav.type_line).toMatch(/Legendary Creature — Bear/)
      expect(pt(game, 'lazav')).toEqual([2, 2])
      // Still has the ability: become the Hill Giant (X = 4).
      const again = game.activate('lazav', { index: 0, xValue: 4, targetCardId: 'giant' })
      expect(again.ok, again.error).toBe(true)
      game.resolve()
      expect(pt(game, 'lazav')).toEqual([3, 3])
      expect(game.find('lazav').name).toBe('Lazav, the Multifarious')
    })

    it('Likeness Looter loots for {T}; {X} at sorcery speed copies a graveyard card with flying and this ability', () => {
      const game = table()
      game.put(1, 'Likeness Looter', 'looter')
      for (const id of ['d1', 'd2']) game.put(1, 'Island', id, 'mainDeck')
      game.act('looter', { index: 0 }, ['d2'])
      expect(game.find('looter').rotation).toBe(90)
      expect(game.seats[0].graveyardCards).toHaveLength(1)
      game.find('looter').rotation = 0
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      const result = game.activate('looter', { index: 1, xValue: 4, targetCardId: 'giant' })
      expect(result.ok, result.error).toBe(true)
      game.resolve()
      const looter = game.find('looter')
      expect(looter.name).toBe('Hill Giant')
      expect(game.view(looter).keywords).toContain('Flying')
      expect(pt(game, 'looter')).toEqual([3, 3])
      // Not at instant speed.
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      Object.assign(game.state, { step: 'upkeep' })
      expect(game.activate('looter', { index: 1, xValue: 2, targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})

describe("b22l-token-copy-triggers", () => {
  // B22L: Kambal, Profiteering Mayor; Sandstorm Crasher.
  const NAMES = ['Kambal, Profiteering Mayor', 'Sandstorm Crasher', 'Raise the Alarm', 'Big Score', 'Grizzly Bears', 'Serra Angel', 'Island', 'Parallel Lives']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('B22L token copies from triggers', () => {
    it('Kambal copies each token of an opponent\'s batch, tapped, once each turn; your tokens drain each opponent', () => {
      const game = table()
      game.put(1, 'Kambal, Profiteering Mayor', 'kambal')
      Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 2 })
      const cast = game.castRaw(2, 'Raise the Alarm', 'alarm', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      game.drain()
      const copies = game.tokens(1, 'Soldier')
      expect(copies).toHaveLength(2)
      expect(copies.every((token: any) => token.rotation === 90)).toBe(true)
      // Your tokens entering (the copies) drain: one batch, one trigger.
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
      // Only once each turn.
      const again = game.castRaw(2, 'Raise the Alarm', 'alarm2', {}, {})
      expect(again.ok, again.error).toBe(true)
      game.drain()
      expect(game.tokens(1, 'Soldier')).toHaveLength(2)
      expect(game.tokens(2, 'Soldier')).toHaveLength(4)
    })

    it('Kambal: your own tokens are not copied, they drain each opponent', () => {
      const game = table()
      game.put(1, 'Kambal, Profiteering Mayor', 'kambal')
      game.run('Raise the Alarm')
      expect(game.tokens(1, 'Soldier')).toHaveLength(2)
      expect(game.seats[1].lifeTotal).toBe(19)
    })

    it('Sandstorm Crasher exerted: a tapped and attacking copy of target creature you control, sacrificed at the next end step', () => {
      const game = table()
      game.put(1, 'Sandstorm Crasher', 'crasher')
      game.put(1, 'Serra Angel', 'angel')
      Object.assign(game.state, { activeSeatId: 1, turnNumber: 3, step: 'declareAttackers', attackers: [], blockers: [] })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const declared: any = declareAttacker(game.seats, game.state, 1, 'crasher', 2, undefined, undefined, undefined, undefined, true)
      expect(declared.ok, declared.error).toBe(true)
      for (const seatId of [1, 2]) {
        const passed: any = passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities)
        expect(passed.ok, passed.error).toBe(true)
        for (const key of Object.keys(game.state)) delete game.state[key]
        Object.assign(game.state, passed.turnState)
      }
      game.drain(['angel'])
      const token = game.tokens(1, 'Serra Angel')[0]
      expect(token).toBeTruthy()
      expect(token.rotation).toBe(90)
      expect((game.state.attackers ?? []).some((entry: any) => entry.cardId === token.id)).toBe(true)
      expect(game.find('crasher').doesNotUntapNextTurn).toBe(true)
      game.step('postcombatMain'); game.drain()
      expect(game.tokens(1, 'Serra Angel')).toHaveLength(0)
    })

    it('Sandstorm Crasher not exerted: no token', () => {
      const game = table()
      game.put(1, 'Sandstorm Crasher', 'crasher')
      game.put(1, 'Serra Angel', 'angel')
      Object.assign(game.state, { activeSeatId: 1, turnNumber: 3, step: 'declareAttackers', attackers: [], blockers: [] })
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const declared: any = declareAttacker(game.seats, game.state, 1, 'crasher', 2, undefined, undefined, undefined, undefined, false)
      expect(declared.ok, declared.error).toBe(true)
      expect(game.tokens(1, 'Serra Angel')).toHaveLength(0)
    })
  })
})

describe("b22m-token-copies-with-triggers", () => {
  // B22M: token copies with an added triggered ability (Face Yourself, Kindle the Inner Flame).
  const NAMES = ['Face Yourself', 'Kindle the Inner Flame', 'Grizzly Bears', 'Serra Angel', 'Fire Elemental', 'Air Elemental', 'Earth Elemental', 'Island', 'Jace Beleren']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('B22M token copies with an added trigger', () => {
    it('Face Yourself copies each creature the target player controls, with haste; sacrificed at the end step without a planeswalker', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'angel')
      game.put(1, 'Air Elemental', 'mine')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 5 }
      const cast = game.castRaw(1, 'Face Yourself', 'face', { targetSeatId: 2 }, {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      const bears = game.tokens(1, 'Grizzly Bears')
      const angels = game.tokens(1, 'Serra Angel')
      expect(bears).toHaveLength(1)
      expect(angels).toHaveLength(1)
      expect(game.tokens(1, 'Air Elemental')).toHaveLength(0)
      expect(game.view(bears[0]).keywords).toContain('Haste')
      game.step('postcombatMain'); game.drain()
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(0)
      expect(game.tokens(1, 'Serra Angel')).toHaveLength(0)
      expect(game.find('mine')).toBeTruthy()
      // With a planeswalker, the tokens stay.
      const walker = table()
      walker.put(2, 'Grizzly Bears', 'bears')
      walker.put(1, 'Jace Beleren', 'jace').counters = { loyalty: 3 }
      walker.run('Face Yourself', { targetSeatId: 2 })
      walker.step('postcombatMain'); walker.drain()
      expect(walker.tokens(1, 'Grizzly Bears')).toHaveLength(1)
    })

    it('Kindle the Inner Flame: a hasty copy sacrificed at the end step; flashback {1}{R} beholding three Elementals', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Kindle the Inner Flame', { targetCardId: 'bears' })
      const token = game.tokens(1, 'Grizzly Bears')[0]
      expect(game.view(token).keywords).toContain('Haste')
      game.step('postcombatMain'); game.drain()
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(0)
      expect(game.find('bears')).toBeTruthy()
      // Flashback: {1}{R} and three Elementals beheld (two you control, one revealed from hand).
      const kindle = game.seats[0].graveyardCards.find((card: any) => card.name === 'Kindle the Inner Flame')
      expect(kindle).toBeTruthy()
      Object.assign(game.state, { step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 })
      game.put(1, 'Fire Elemental', 'e1'); game.put(1, 'Air Elemental', 'e2'); game.put(1, 'Earth Elemental', 'e3', 'handCards')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
      const fewer = castSpell(game.seats, game.state, 1, kindle.id, getCardSpell(kindle), { targetCardId: 'bears' }, getBattlefieldTriggeredAbilities,
        { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['e1', 'e2'] }] } }) as any
      expect(fewer.ok).toBe(false)
      const fb = castSpell(game.seats, game.state, 1, kindle.id, getCardSpell(kindle), { targetCardId: 'bears' }, getBattlefieldTriggeredAbilities,
        { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['e1', 'e2', 'e3'] }] } }) as any
      expect(fb.ok, fb.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((n) => n === 0)).toBe(true)
      game.trigger(fb.events ?? []); game.drain()
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(1)
      expect(game.zone(1, 'exileCards')).toContain(kindle.id)
    })
  })
})

describe("b22n-angelic-aberration", () => {
  // B22N: Angelic Aberration.
  const NAMES = ['Angelic Aberration', 'Llanowar Elves', 'Wall of Omens', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any

  describe('B22N Angelic Aberration', () => {
    it('sacrifices creatures with base power or toughness 1 or less (counters do not matter) and makes that many 4/4 Angels', () => {
      const game = table()
      game.put(1, 'Llanowar Elves', 'elves').plusOneCounters = 3
      game.put(1, 'Wall of Omens', 'wall')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Llanowar Elves', 'theirs')
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      const cast = game.castRaw(1, 'Angelic Aberration', 'aberration', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      game.resolve(); game.resolve()
      const offered = game.offered()
      expect(offered).toEqual(expect.arrayContaining(['elves', 'wall']))
      expect(offered).not.toContain('bears')
      expect(offered).not.toContain('theirs')
      game.drain([['elves', 'wall']])
      const angels = game.tokens(1, 'Eldrazi Angel')
      expect(angels).toHaveLength(2)
      expect(game.view(angels[0]).keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
      expect(game.view(angels[0]).colors).toEqual([])
      expect(game.zone(1, 'graveyardCards').sort()).toEqual(['elves', 'wall'])
    })
    it('sacrificing none makes none', () => {
      const game = table()
      game.put(1, 'Llanowar Elves', 'elves')
      game.enter('Angelic Aberration', 'aberration')
      game.drain([[]])
      expect(game.tokens(1, 'Eldrazi Angel')).toHaveLength(0)
      expect(game.find('elves')).toBeTruthy()
    })
  })
})

describe("b22o-endless-evil", () => {
  // B22O: Endless Evil.
  const NAMES = ['Endless Evil', 'Grizzly Bears', 'Hill Giant', 'Gravecrawler', 'Phyrexian Rager', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, card: any) => { const view = game.view(card); return [Number(view.power), Number(view.toughness)] }

  describe('B22O Endless Evil', () => {
    it('each upkeep makes a 1/1 token copy of the enchanted creature (not the pump or counters); {2}{U} paid', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant').plusOneCounters = 2
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Endless Evil', { targetCardId: 'bears' }).ok).toBe(false)
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 }
      const cast = game.castRaw(1, 'Endless Evil', 'evil', { targetCardId: 'giant' }, {})
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      game.step('untap'); game.drain()
      const tokens = game.tokens(1, 'Hill Giant')
      expect(tokens).toHaveLength(1)
      expect(pt(game, tokens[0])).toEqual([1, 1])
      game.step('untap'); game.drain()
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(2)
    })
    it('returns to its owner\'s hand when the enchanted creature dies if it was a Horror; not otherwise', () => {
      const game = table()
      game.put(1, 'Gravecrawler', 'zombie')
      game.put(1, 'Endless Evil', 'evil').attachedToCardId = 'zombie'
      game.kill('zombie'); game.drain()
      expect(game.zone(1, 'handCards')).not.toContain('evil')
      const horror = table()
      horror.put(1, 'Phyrexian Rager', 'rager')
      horror.put(1, 'Endless Evil', 'evil').attachedToCardId = 'rager'
      horror.kill('rager')
      const sba: any = performStateBasedActions(horror.seats, horror.state)
      horror.trigger(sba?.events ?? [])
      expect(horror.zone(1, 'graveyardCards')).toContain('evil')
      horror.drain()
      expect(horror.zone(1, 'handCards')).toContain('evil')
    })
  })
})

describe("b22p-card-copy-type-exceptions", () => {
  // B22P: token copies of cards with replaced card types or an added Food ability.
  const NAMES = ['Myrkul, Lord of Bones', 'Brenard, Ginger Sculptor', 'Grizzly Bears', 'Hill Giant', 'Parallel Lives', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const typeLine = (game: any, card: any) => { const view = game.view(card); return view.type_line ?? view.typeLine }
  const pt = (game: any, card: any) => { const view = game.view(card); return [Number(view.power), Number(view.toughness)] }

  describe('B22P card copies with replaced types', () => {
    it('Myrkul: a nontoken creature of yours that dies may be exiled for an enchantment token copy (a token doubler applies)', () => {
      const game = table()
      game.put(1, 'Myrkul, Lord of Bones', 'myrkul')
      game.put(1, 'Grizzly Bears', 'bears')
      game.kill('bears'); game.drain(['yes'])
      expect(game.zone(1, 'exileCards')).toContain('bears')
      const token = game.tokens(1, 'Grizzly Bears')[0]
      expect(typeLine(game, token)).toBe('Token Enchantment')
      // Declining leaves the card in the graveyard; two copies with Parallel Lives.
      game.put(1, 'Hill Giant', 'giant')
      game.kill('giant'); game.drain(['no'])
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
      game.put(1, 'Parallel Lives', 'lives')
      game.put(1, 'Grizzly Bears', 'bears2')
      game.kill('bears2'); game.drain(['yes'])
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(3)
    })
    it('Myrkul has indestructible only at half your starting life or less; an opponent\'s creature dying does nothing', () => {
      const game = table()
      const myrkul = game.put(1, 'Myrkul, Lord of Bones', 'myrkul')
      game.seats[0].startingLifeTotal = 40
      game.seats[0].lifeTotal = 21
      expect(game.view(myrkul).keywords).not.toContain('Indestructible')
      game.seats[0].lifeTotal = 20
      expect(game.view(myrkul).keywords).toContain('Indestructible')
      game.put(2, 'Grizzly Bears', 'theirs')
      game.kill('theirs'); game.drain()
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(0)
    })
    it('Brenard: the copy is a 1/1 Food Golem artifact creature (+2/+2 and trample from Brenard) with the Food ability', () => {
      const game = table()
      game.put(1, 'Brenard, Ginger Sculptor', 'brenard')
      game.put(1, 'Hill Giant', 'giant')
      game.kill('giant'); game.drain(['yes'])
      const token = game.tokens(1, 'Hill Giant')[0]
      expect(typeLine(game, token)).toMatch(/\bArtifact\b/)
      expect(typeLine(game, token)).toMatch(/\bCreature\b.* — Giant Food Golem$/)
      expect(pt(game, token)).toEqual([3, 3])
      expect(game.view(token).keywords).toContain('Trample')
      // Summoning sick this turn ({T} in the cost); a turn later it can be used.
      expect(game.activate(token.id, { index: 0 }).ok).toBe(false)
      token.enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = (game.state.cardsEnteredOrChangedControlThisTurn ?? []).filter((entry: string) => entry !== token.id)
      const life = game.seats[0].lifeTotal
      game.act(token.id, { index: 0 })
      expect(game.seats[0].lifeTotal).toBe(life + 3)
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(0)
    })
  })
})

describe("b22q-hour-of-eternity", () => {
  // B22Q: Hour of Eternity.
  const NAMES = ['Hour of Eternity', 'Serra Angel', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const pt = (game: any, card: any) => { const view = game.view(card); return [Number(view.power), Number(view.toughness)] }

  describe('B22Q Hour of Eternity', () => {
    it('X = 2 ({X}{X}{U}{U}{U} = 7 mana): exiles exactly two creature cards and makes 4/4 black Zombie copies keeping their abilities', () => {
      const game = table()
      game.put(1, 'Serra Angel', 'angel', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      game.seats[0].manaCounters = { white: 0, blue: 3, black: 0, red: 0, green: 0, colorless: 4 }
      expect(game.castRaw(1, 'Hour of Eternity', 'hour', { targetCardIds: ['angel'] }, { xValue: 2 }).ok).toBe(false)
      expect(game.castRaw(1, 'Hour of Eternity', 'hour2', { targetCardIds: ['angel', 'theirs'] }, { xValue: 2 }).ok).toBe(false)
      const cast = game.castRaw(1, 'Hour of Eternity', 'hour3', { targetCardIds: ['angel', 'bears'] }, { xValue: 2 })
      expect(cast.ok, cast.error).toBe(true)
      expect(Object.values(game.seats[0].manaCounters).every((n) => n === 0)).toBe(true)
      game.drain()
      expect(game.zone(1, 'exileCards').sort()).toEqual(['angel', 'bears'])
      const angel = game.tokens(1, 'Serra Angel')[0]
      expect(angel).toBeTruthy()
      expect(pt(game, angel)).toEqual([4, 4])
      expect(game.view(angel).colors).toEqual(['B'])
      expect(game.view(angel).type_line ?? angel.type_line).toMatch(/Creature — Zombie$/)
      expect(game.view(angel).keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(1)
      expect(game.zone(1, 'graveyardCards')).toContain('giant')
    })
  })
})

describe("b22r-shelob-child-of-ungoliant", () => {
  // B22R: Shelob, Child of Ungoliant.
  const NAMES = ['Shelob, Child of Ungoliant', 'Giant Spider', 'Hill Giant', 'Grizzly Bears', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards) as any
  const hit = (game: any, source: string, controllerSeatId: number, target: string, amount: number) => {
    const events: any[] = []
    dealDamageForRules(game.seats, game.state, { sourceCardId: source, controllerSeatId }, { targetCardId: target }, events, () => amount)
    const sba: any = performStateBasedActions(game.seats, game.state)
    game.trigger([...events, ...(sba?.events ?? [])])
    game.drain()
  }

  describe('B22R Shelob, Child of Ungoliant', () => {
    it('other Spiders have deathtouch and ward {2}; a creature a Spider damaged this turn that dies becomes a Food artifact copy', () => {
      const game = table()
      game.put(1, 'Shelob, Child of Ungoliant', 'shelob')
      game.put(1, 'Giant Spider', 'spider')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.view(game.find('spider')).keywords).toContain('Deathtouch')
      expect(game.view(game.find('spider')).grantedWardAmounts).toEqual([2])
      expect(game.view(game.find('giant')).grantedWardAmounts).toBeUndefined()
      expect(game.view(game.find('shelob')).grantedWardAmounts).toBeUndefined()
      hit(game, 'spider', 1, 'giant', 2)
      expect(game.find('giant')).toBeUndefined()
      const food = game.tokens(1, 'Hill Giant')[0]
      expect(food).toBeTruthy()
      const view = game.view(food)
      expect(view.type_line ?? food.type_line).toBe('Token Artifact — Food')
      // The Food ability works ({2}, {T}, sacrifice): it isn't a creature, so it can be tapped at once.
      const life = game.seats[0].lifeTotal
      game.act(food.id, { index: 0 })
      expect(game.seats[0].lifeTotal).toBe(life + 3)
      expect(game.tokens(1, 'Hill Giant')).toHaveLength(0)
    })
    it('a creature damaged only by a non-Spider dies without a copy', () => {
      const game = table()
      game.put(1, 'Shelob, Child of Ungoliant', 'shelob')
      game.put(1, 'Hill Giant', 'mygiant')
      game.put(2, 'Grizzly Bears', 'bears')
      hit(game, 'mygiant', 1, 'bears', 3)
      expect(game.find('bears')).toBeUndefined()
      expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(0)
    })
  })
})
