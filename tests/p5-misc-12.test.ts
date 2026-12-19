// Consolidated test suite (10 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, getCardRuleDefinition, getCardSpellDefinition, getPlayerStatics, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { AUTHORED_CARD_DEFINITIONS } from '../server/card-scripts/authored/index.mjs'
import { mergeCardSurfaces } from '../server/card-scripts/generated/merge.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { castDuringMainPhase } from '../server/engine/cast-history.mjs'
import { evaluateCondition } from '../server/engine/quantities.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { resolvePendingKeywordChoice as __imp_0_resolvePendingKeywordChoice, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice as __imp_1_resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { clearCardAttachments, performStateBasedActions } from '../server/rules-state.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { authoredByNames } from './support/authored-lookup'
import { table as baseTable, table } from './support/c3-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("aa1a-tribute", () => {
  const resolvePendingKeywordChoice = __imp_0_resolvePendingKeywordChoice
  // AA1A: Tribute creatures. The opponent decides as the creature enters; the not-paid trigger is queued only when they declined.
  const TRIBUTE = ['Snake of the Golden Grove', 'Nessian Demolok', 'Siren of the Fanged Coast', 'Thunder Brute', 'Pharagax Giant',
    'Shrike Harpy', 'Ornitharch', 'Flame-Wreathed Phoenix', 'Oracle of Bones', 'Nessian Wilds Ravager']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap([...TRIBUTE, 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Island', 'Forest', 'Mountain', 'Plains', 'Swamp', 'Runeclaw Bear'].filter((name) => name !== 'Runeclaw Bear'))
  })

  // Answer pending choices in order ('yes'/'no' to a yes/no, a value otherwise); resolve the stack otherwise.
  function drain(game: any, answers: any[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice?.decision?.type === 'castOffer' && queue.length === 0) return
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.length ? queue.shift() : undefined
        const answer = wanted === undefined ? { value: options[0]?.value ?? options[0]?.id ?? 'yes' }
          : typeof wanted === 'string' && wanted.includes(',') ? { values: wanted.split(',') } : { value: wanted }
        // The entering creature's triggers are collected as the answer resolves, so pass the trigger source.
        const answered: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, answer, getBattlefieldTriggeredAbilities)
        expect(answered.ok, answered.error).toBe(true)
      } else game.resolve()
    }
  }

  // Cast `name` for seat 1 and resolve it; the opponent (seat 2) answers the tribute question with `pay`.
  function castTribute(game: any, name: string, pay: boolean, rest: any[] = []) {
    game.cast(1, name, 'tribute')
    game.resolve()
    // With one opponent the choice of opponent may be skipped; the opponent then answers the yes/no question.
    if (game.state.pendingKeywordChoice?.decision?.type === 'choosePlayer') game.answer(1, { value: String(game.state.pendingKeywordChoice.decision.options[0].seatId) })
    expect(game.state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 2, decision: { type: 'yesNo' } })
    drain(game, [pay ? 'yes' : 'no', ...rest])
  }
  const onField = (game: any, id: string) => game.onBattlefield(1, id) ?? game.onBattlefield(2, id)
  const counters = (card: any) => card?.plusOneCounters ?? 0

  describe('AA1A Tribute', () => {
    it.each([['Snake of the Golden Grove', 3], ['Nessian Demolok', 3], ['Siren of the Fanged Coast', 3], ['Thunder Brute', 3], ['Pharagax Giant', 2],
      ['Shrike Harpy', 2], ['Ornitharch', 2], ['Flame-Wreathed Phoenix', 2], ['Oracle of Bones', 2], ['Nessian Wilds Ravager', 6]])(
      '%s: when the opponent pays tribute it gets the counters and the trigger is not queued', (name, amount) => {
        const game = table(cards)
        game.put(2, 'Grizzly Bears', 'bear')
        game.put(2, 'Island', 'land2')
        game.put(1, 'Hill Giant', 'mine')
        castTribute(game, name, true)
        expect(counters(onField(game, 'tribute'))).toBe(amount)
        expect(game.state.stack.length).toBe(0)
        expect(game.state.pendingKeywordChoice).toBeFalsy()
        // Nothing of the declined branch happened.
        expect(game.seats[0].lifeTotal).toBe(20)
        expect(game.seats[1].lifeTotal).toBe(20)
        expect(game.onBattlefield(2, 'bear')).toBeTruthy()
        expect(game.onBattlefield(2, 'land2')).toBeTruthy()
        expect(game.onBattlefield(1, 'mine')).toBeTruthy()
      })

    it('Snake of the Golden Grove: you gain 4 life when tribute is declined', () => {
      const game = table(cards)
      castTribute(game, 'Snake of the Golden Grove', false)
      expect(counters(onField(game, 'tribute'))).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(24)
    })

    it('Nessian Demolok: destroys a noncreature permanent, never a creature', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Island', 'land2')
      castTribute(game, 'Nessian Demolok', false, ['land2'])
      expect(game.onBattlefield(2, 'land2')).toBeUndefined()
      expect(game.onBattlefield(2, 'bear')).toBeTruthy()
    })

    it('Siren of the Fanged Coast: gains control of the target creature', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bear')
      castTribute(game, 'Siren of the Fanged Coast', false, ['bear'])
      expect(game.onBattlefield(1, 'bear')).toBeTruthy()
      expect(game.onBattlefield(2, 'bear')).toBeUndefined()
    })

    it('Thunder Brute: gains haste until end of turn when tribute is declined, not otherwise', () => {
      const declined = table(cards)
      castTribute(declined, 'Thunder Brute', false)
      expect(declined.view(onField(declined, 'tribute')).keywords).toContain('Haste')
      const paid = table(cards)
      castTribute(paid, 'Thunder Brute', true)
      expect(paid.view(onField(paid, 'tribute')).keywords ?? []).not.toContain('Haste')
    })

    it('Pharagax Giant: deals 5 damage to each opponent when tribute is declined', () => {
      const game = table(cards)
      castTribute(game, 'Pharagax Giant', false)
      expect(game.seats[1].lifeTotal).toBe(15)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('Shrike Harpy: the targeted opponent sacrifices a creature of their choice', () => {
      const game = table(cards)
      game.put(2, 'Grizzly Bears', 'bear')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Hill Giant', 'mine')
      castTribute(game, 'Shrike Harpy', false, [undefined, 'giant'])
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.onBattlefield(2, 'bear')).toBeTruthy()
      expect(game.onBattlefield(1, 'mine')).toBeTruthy()
    })

    it('Ornitharch: creates two 1/1 white Birds with flying when tribute is declined', () => {
      const game = table(cards)
      castTribute(game, 'Ornitharch', false)
      const birds = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Bird')
      expect(birds.length).toBe(2)
      expect(game.view(birds[0])).toMatchObject({ power: 1, toughness: 1 })
      expect(game.view(birds[0]).keywords).toContain('Flying')
    })

    it('Flame-Wreathed Phoenix: gains haste and returns to hand when it dies, if tribute was declined', () => {
      const game = table(cards)
      castTribute(game, 'Flame-Wreathed Phoenix', false)
      const phoenix = onField(game, 'tribute')
      expect(game.view(phoenix).keywords).toContain('Haste')
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'tribute')
      game.seats[0].graveyardCards.push(phoenix)
      game.trigger([{ type: 'creature-died', cardId: 'tribute', seatId: 1, typeLine: 'Creature' }])
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('tribute')
    })

    it('Flame-Wreathed Phoenix: does not return to hand when tribute was paid', () => {
      const game = table(cards)
      castTribute(game, 'Flame-Wreathed Phoenix', true)
      const phoenix = onField(game, 'tribute')
      game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'tribute')
      game.seats[0].graveyardCards.push(phoenix)
      game.trigger([{ type: 'creature-died', cardId: 'tribute', seatId: 1, typeLine: 'Creature' }])
      drain(game)
      expect(game.ids(game.seats[0].handCards)).not.toContain('tribute')
      expect(game.ids(game.seats[0].graveyardCards)).toContain('tribute')
    })

    it('Oracle of Bones: may cast an instant or sorcery from hand for free, only an instant or sorcery', () => {
      const game = table(cards)
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      game.put(1, 'Hill Giant', 'giantHand', 'handCards')
      castTribute(game, 'Oracle of Bones', false)
      const choice = game.state.pendingKeywordChoice
      expect(choice?.decision?.type).toBe('castOffer')
      expect(choice.decision.options.map((option: any) => option.id)).toEqual(['bolt'])
      expect(game.ids(game.seats[0].handCards)).toContain('giantHand')
    })

    it('Nessian Wilds Ravager: may fight another target creature, and the fight is optional', () => {
      const fought = table(cards)
      fought.put(2, 'Grizzly Bears', 'bear')
      castTribute(fought, 'Nessian Wilds Ravager', false, ['bear', 'yes'])
      // The 6-power Ravager kills the bear; the bear's 2 damage stays marked on the Ravager.
      expect(fought.onBattlefield(2, 'bear')).toBeUndefined()
      expect(fought.onBattlefield(1, 'tribute').damageMarked).toBe(2)
      const declined = table(cards)
      declined.put(2, 'Grizzly Bears', 'bear')
      castTribute(declined, 'Nessian Wilds Ravager', false, ['bear', 'no'])
      expect(declined.onBattlefield(2, 'bear').damageMarked).toBe(0)
      expect(declined.onBattlefield(1, 'tribute').damageMarked).toBe(0)
    })
  })
})

describe("aa1b-adamant", () => {
  // AA1B: Adamant. The condition is the mana spent on this cast: three of one color (or three of the same color for a creature, or
  // three colorless), "instead" replaces the first effect and "also" adds to it.
  const NAMES = ['Unexplained Vision', 'Clockwork Servant', 'Slaying Fire', 'Rally for the Throne', 'Silverflame Ritual', 'Searing Barrage',
    'Foreboding Fruit', "Cauldron's Gift", 'Turn into a Pumpkin', 'Once and Future', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Mountain', 'Plains', 'Swamp']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  // A table where seat 1 has exactly this mana (so the payment is known).
  function withMana(mana: Partial<typeof none>) {
    const game = table(cards)
    game.seats[0].manaCounters = { ...none, ...mana }
    return game
  }
  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, wanted?.includes(',') ? { values: wanted.split(',') } : { value: wanted ?? options[0]?.value ?? options[0]?.id ?? 'yes' })
      } else game.resolve()
    }
  }
  function castAndResolve(game: any, name: string, id: string, targets: any = {}, answers: string[] = []) {
    const cast = game.cast(1, name, id, targets)
    expect(cast.ok, cast.error).toBe(true)
    drain(game, answers)
  }
  const tokens = (game: any, name: string) => game.seats[0].battlefieldCards.filter((card: any) => card.name === name)

  describe('AA1B Adamant', () => {
    it('Unexplained Vision draws three; scry 3 only with three blue mana spent', () => {
      for (const [mana, scries] of [[{ blue: 3, red: 2 }, true], [{ blue: 2, red: 3 }, false]] as const) {
        const game = withMana(mana)
        game.seats[0].mainDeck = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...structuredClone(cards.get('Island')), id, ownerSeatId: 1 }))
        game.cast(1, 'Unexplained Vision', 'vision')
        game.resolve()
        expect(game.seats[0].handCards.length).toBe(3)
        expect(Boolean(game.seats[0].pendingInspection)).toBe(scries)
      }
    })

    it('Clockwork Servant draws only when three mana of the same color was spent (a trigger condition, not queued otherwise)', () => {
      const same = withMana({ green: 3 })
      castAndResolve(same, 'Clockwork Servant', 'servant')
      expect(same.seats[0].handCards.length).toBe(1)
      const mixed = withMana({ green: 2, red: 1 })
      mixed.cast(1, 'Clockwork Servant', 'servant')
      mixed.resolve()
      expect(mixed.state.stack.length).toBe(0)
      expect(mixed.seats[0].handCards.length).toBe(0)
      expect(mixed.onBattlefield(1, 'servant')).toBeTruthy()
    })

    it('Slaying Fire deals 3 damage, or 4 instead with three red mana spent', () => {
      const plain = withMana({ red: 1, blue: 2 })
      castAndResolve(plain, 'Slaying Fire', 'fire', { targetSeatId: 2 })
      expect(plain.seats[1].lifeTotal).toBe(17)
      const adamant = withMana({ red: 3 })
      castAndResolve(adamant, 'Slaying Fire', 'fire', { targetSeatId: 2 })
      expect(adamant.seats[1].lifeTotal).toBe(16)
    })

    it('Rally for the Throne gains life for each creature you control (the new Humans included) only with three white mana', () => {
      const adamant = withMana({ white: 3 })
      adamant.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(adamant, 'Rally for the Throne', 'rally')
      expect(tokens(adamant, 'Human').length).toBe(2)
      expect(adamant.seats[0].lifeTotal).toBe(23)
      const plain = withMana({ white: 1, blue: 2 })
      castAndResolve(plain, 'Rally for the Throne', 'rally')
      expect(tokens(plain, 'Human').length).toBe(2)
      expect(plain.seats[0].lifeTotal).toBe(20)
    })

    it('Silverflame Ritual puts a counter on each of your creatures; vigilance only with three white mana, and not for their creatures', () => {
      const adamant = withMana({ white: 4 })
      const mine = adamant.put(1, 'Grizzly Bears', 'mine'); const theirs = adamant.put(2, 'Hill Giant', 'theirs')
      castAndResolve(adamant, 'Silverflame Ritual', 'ritual')
      expect(mine.plusOneCounters).toBe(1)
      expect(theirs.plusOneCounters ?? 0).toBe(0)
      expect(adamant.view(mine).keywords).toContain('Vigilance')
      expect(adamant.view(theirs).keywords ?? []).not.toContain('Vigilance')
      const plain = withMana({ white: 1, blue: 3 })
      const bears = plain.put(1, 'Grizzly Bears', 'mine')
      castAndResolve(plain, 'Silverflame Ritual', 'ritual')
      expect(bears.plusOneCounters).toBe(1)
      expect(plain.view(bears).keywords ?? []).not.toContain('Vigilance')
    })

    it('Searing Barrage deals 5 to the creature, and 3 to its controller only with three red mana; it needs a creature target', () => {
      const adamant = withMana({ red: 5 })
      adamant.put(2, 'Hill Giant', 'giant')
      castAndResolve(adamant, 'Searing Barrage', 'barrage', { targetCardId: 'giant' })
      expect(adamant.onBattlefield(2, 'giant')).toBeUndefined()
      expect(adamant.seats[1].lifeTotal).toBe(17)
      const plain = withMana({ red: 2, blue: 3 })
      plain.put(2, 'Hill Giant', 'giant')
      castAndResolve(plain, 'Searing Barrage', 'barrage', { targetCardId: 'giant' })
      expect(plain.seats[1].lifeTotal).toBe(20)
      const land = withMana({ red: 5 })
      land.put(2, 'Island', 'island')
      expect(land.cast(1, 'Searing Barrage', 'barrage', { targetCardId: 'island' }).ok).toBe(false)
    })

    it('Foreboding Fruit: the target player draws two and loses 2; a Food token only with three black mana', () => {
      const adamant = withMana({ black: 3 })
      castAndResolve(adamant, 'Foreboding Fruit', 'fruit', { targetSeatId: 1 })
      expect(adamant.seats[0].handCards.length).toBe(2)
      expect(adamant.seats[0].lifeTotal).toBe(18)
      expect(tokens(adamant, 'Food').length).toBe(1)
      const plain = withMana({ black: 1, blue: 2 })
      castAndResolve(plain, 'Foreboding Fruit', 'fruit', { targetSeatId: 2 })
      expect(plain.seats[1].handCards.length).toBe(2)
      expect(plain.seats[1].lifeTotal).toBe(18)
      expect(tokens(plain, 'Food').length).toBe(0)
    })

    it('Turn into a Pumpkin bounces a nonland permanent and draws; Food only with three blue mana; a land is not a legal target', () => {
      const adamant = withMana({ blue: 4 })
      adamant.put(2, 'Hill Giant', 'giant')
      castAndResolve(adamant, 'Turn into a Pumpkin', 'pumpkin', { targetCardId: 'giant' })
      expect(adamant.ids(adamant.seats[1].handCards)).toContain('giant')
      expect(adamant.seats[0].handCards.length).toBe(1)
      expect(tokens(adamant, 'Food').length).toBe(1)
      const plain = withMana({ blue: 1, red: 3 })
      plain.put(2, 'Hill Giant', 'giant')
      castAndResolve(plain, 'Turn into a Pumpkin', 'pumpkin', { targetCardId: 'giant' })
      expect(tokens(plain, 'Food').length).toBe(0)
      const land = withMana({ blue: 4 })
      land.put(2, 'Island', 'island')
      expect(land.cast(1, 'Turn into a Pumpkin', 'pumpkin', { targetCardId: 'island' }).ok).toBe(false)
    })

    it("Cauldron's Gift mills four only with three black mana, then may return a creature (milled ones too) with an extra counter", () => {
      const adamant = withMana({ black: 5 })
      // The top of the library is the end of the array: the Hill Giant is milled.
      adamant.seats[0].mainDeck = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...structuredClone(cards.get(id === 'e' ? 'Hill Giant' : 'Island')), id, ownerSeatId: 1 }))
      adamant.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      adamant.cast(1, "Cauldron's Gift", 'gift')
      adamant.resolve()
      expect(adamant.seats[0].graveyardCards.length).toBe(5)
      // The milled Hill Giant is a legal choice.
      expect(adamant.state.pendingKeywordChoice?.decision?.options.map((option: any) => option.id)).toEqual(expect.arrayContaining(['bears', 'e']))
      drain(adamant, ['e'])
      expect(adamant.onBattlefield(1, 'e').plusOneCounters).toBe(1)
      const plain = withMana({ black: 1, blue: 4 })
      plain.seats[0].mainDeck = ['a', 'b'].map((id) => ({ ...structuredClone(cards.get('Island')), id, ownerSeatId: 1 }))
      plain.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      plain.cast(1, "Cauldron's Gift", 'gift')
      plain.resolve()
      expect(plain.seats[0].mainDeck.length).toBe(2)
      drain(plain, ['bears'])
      expect(plain.onBattlefield(1, 'bears').plusOneCounters).toBe(1)
      // "May": no creature card is returned when none is chosen.
      const declined = withMana({ black: 5 })
      declined.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      declined.cast(1, "Cauldron's Gift", 'gift')
      declined.resolve()
      game_answerNone(declined)
      expect(declined.onBattlefield(1, 'bears')).toBeUndefined()
    })

    it('Once and Future returns one card and puts another on top of your library, or returns both with three green mana; it exiles itself', () => {
      const plain = withMana({ green: 1, blue: 3 })
      plain.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); plain.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      castAndResolve(plain, 'Once and Future', 'future', { targetCardId: 'bears', secondTargetCardId: 'giant' })
      expect(plain.ids(plain.seats[0].handCards)).toEqual(['bears'])
      expect(plain.seats[0].mainDeck.at(-1).id).toBe('giant')
      expect(plain.ids(plain.seats[0].exileCards)).toContain('future')
      const adamant = withMana({ green: 4 })
      adamant.put(1, 'Grizzly Bears', 'bears', 'graveyardCards'); adamant.put(1, 'Hill Giant', 'giant', 'graveyardCards')
      castAndResolve(adamant, 'Once and Future', 'future', { targetCardId: 'bears', secondTargetCardId: 'giant' })
      expect(adamant.ids(adamant.seats[0].handCards).sort()).toEqual(['bears', 'giant'])
      expect(adamant.ids(adamant.seats[0].exileCards)).toContain('future')
      // The second target is optional.
      const one = withMana({ green: 4 })
      one.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      castAndResolve(one, 'Once and Future', 'future', { targetCardId: 'bears' })
      expect(one.ids(one.seats[0].handCards)).toEqual(['bears'])
      // The same card can't be both targets.
      const same = withMana({ green: 4 })
      same.put(1, 'Grizzly Bears', 'bears', 'graveyardCards')
      expect(same.cast(1, 'Once and Future', 'future', { targetCardId: 'bears', secondTargetCardId: 'bears' }).ok).toBe(false)
    })
  })

  function game_answerNone(game: any) {
    const choice = game.state.pendingKeywordChoice
    expect(choice?.decision?.type).toBeDefined()
    game.answer(choice.chooserSeatId, { values: [] })
    drain(game)
  }
})

describe("aa1b-radiance", () => {
  // AA1B: Radiance. The target is the only thing targeted; the others are found as it resolves; a colorless target affects only itself;
  // an illegal target does nothing.
  const SPELLS = ['Leave No Trace', 'Wojek Siren', 'Surge of Zeal', 'Rally the Righteous', 'Incite Hysteria', 'Bathe in Light', 'Brightflame']
  const NAMES = [...SPELLS, 'Wojek Embermage', 'Wojek Apothecary', 'Grizzly Bears', 'Hill Giant', 'Pacifism', 'Island', 'Sol Ring', 'Shifting Sky']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (choice) {
        const options = choice.decision?.options ?? choice.options ?? []
        const wanted = queue.shift()
        game.answer(choice.chooserSeatId, { value: wanted ?? options[0]?.value ?? 'yes' })
      } else game.resolve()
    }
  }
  // The board: the target `rg` (red-green, seat 2), `red` (seat 1), `green` (seat 2), `hexproof` (green, seat 2), `wb` and a colorless creature.
  function board() {
    const game = table(cards)
    const make = (id: string, seat: number, colors: string[], extra: Record<string, unknown> = {}) => {
      const card = game.put(seat, 'Grizzly Bears', id)
      Object.assign(card, { colors, toughness: '9', ...extra })
      return card
    }
    make('rg', 2, ['R', 'G']); make('red', 1, ['R']); make('green', 2, ['G']); make('hexproof', 2, ['G'], { keywords: ['Hexproof'] })
    make('wb', 2, ['W', 'B']); make('plain', 2, [], { type_line: 'Artifact Creature — Construct' })
    return game
  }
  const stats = (game: any, id: string) => { const view = game.view(game.onBattlefield(1, id) ?? game.onBattlefield(2, id)); return [view.power, view.toughness] }
  const keywords = (game: any, id: string) => game.view(game.onBattlefield(1, id) ?? game.onBattlefield(2, id)).keywords ?? []
  const damage = (game: any, id: string) => (game.onBattlefield(1, id) ?? game.onBattlefield(2, id))?.damageMarked ?? 0
  const cast = (game: any, name: string, target: string, choices?: any) => {
    const result = game.cast(1, name, 'spell', { targetCardId: target }, choices)
    expect(result.ok, result.error).toBe(true)
    drain(game)
  }
  // Everyone that shares red or green with the target, hexproof included; not WB nor colorless; the opponent's and your own.
  const SHARERS = ['rg', 'red', 'green', 'hexproof']
  const OTHERS = ['wb', 'plain']

  describe('AA1B Radiance', () => {
    it('Wojek Siren gives +1/+1 to the target and each other creature sharing a color, hexproof ones included', () => {
      const game = board()
      cast(game, 'Wojek Siren', 'rg')
      for (const id of SHARERS) expect(stats(game, id)).toEqual([3, 10])
      for (const id of OTHERS) expect(stats(game, id)).toEqual([2, 9])
    })

    it('a colorless target is the only creature affected', () => {
      const game = board()
      cast(game, 'Wojek Siren', 'plain')
      expect(stats(game, 'plain')).toEqual([3, 10])
      for (const id of [...SHARERS, 'wb']) expect(stats(game, id)).toEqual([2, 9])
    })

    it('Surge of Zeal gives haste to the group', () => {
      const game = board()
      cast(game, 'Surge of Zeal', 'red')
      expect(keywords(game, 'red')).toContain('Haste')
      expect(keywords(game, 'rg')).toContain('Haste')
      expect(keywords(game, 'green')).not.toContain('Haste')
      expect(keywords(game, 'wb')).not.toContain('Haste')
    })

    it('Rally the Righteous untaps and gives +2/+0 to the group', () => {
      const game = board()
      for (const id of [...SHARERS, ...OTHERS]) (game.onBattlefield(1, id) ?? game.onBattlefield(2, id))  .rotation = 90
      cast(game, 'Rally the Righteous', 'green')
      for (const id of ['green', 'rg', 'hexproof']) {
        expect(stats(game, id)).toEqual([4, 9])
        expect(game.onBattlefield(2, id).rotation).toBe(0)
      }
      expect(stats(game, 'red')).toEqual([2, 9])
      expect(game.onBattlefield(1, 'red').rotation).toBe(90)
      expect(game.onBattlefield(2, 'wb').rotation).toBe(90)
    })

    it('Incite Hysteria makes the group unable to block', () => {
      const game = board()
      cast(game, 'Incite Hysteria', 'rg')
      for (const id of SHARERS) expect(keywords(game, id)).toContain("Can't block")
      for (const id of OTHERS) expect(keywords(game, id)).not.toContain("Can't block")
    })

    it('Bathe in Light gives the chosen color of protection to the group', () => {
      const game = board()
      game.cast(1, 'Bathe in Light', 'spell', { targetCardId: 'rg' })
      game.resolve()
      expect(game.state.pendingKeywordChoice?.decision?.prompt).toContain('color')
      drain(game, ['W'])
      for (const id of SHARERS) expect(keywords(game, id)).toContain('Protection from white')
      for (const id of OTHERS) expect(keywords(game, id)).not.toContain('Protection from white')
    })

    it('Leave No Trace destroys the target enchantment and each other enchantment sharing a color', () => {
      const game = table(cards)
      const make = (id: string, seat: number, colors: string[], typeLine = 'Enchantment') => {
        const card = game.put(seat, 'Pacifism', id)
        Object.assign(card, { colors, type_line: typeLine })
      }
      make('ench-w', 2, ['W']); make('ench-wu', 1, ['W', 'U']); make('ench-u', 2, ['U']); make('ench-b', 2, ['B']); make('ench-none', 2, [])
      game.put(2, 'Grizzly Bears', 'bears')
      game.cast(1, 'Leave No Trace', 'spell', { targetCardId: 'ench-w' })
      drain(game)
      expect(game.onBattlefield(2, 'ench-w')).toBeUndefined()
      expect(game.onBattlefield(1, 'ench-wu')).toBeUndefined()
      expect(game.onBattlefield(2, 'ench-u')).toBeTruthy()
      expect(game.onBattlefield(2, 'ench-b')).toBeTruthy()
      expect(game.onBattlefield(2, 'bears')).toBeTruthy()
      // A creature is not a legal target.
      const bad = table(cards)
      bad.put(2, 'Grizzly Bears', 'bears')
      expect(bad.cast(1, 'Leave No Trace', 'spell', { targetCardId: 'bears' }).ok).toBe(false)
    })

    it('DF5: Leave No Trace finds the group before it destroys any of it (Shifting Sky makes all of them black)', () => {
      const game = table(cards)
      Object.assign(game.put(2, 'Shifting Sky', 'sky'), { chosenManaColor: 'black' })
      for (const [id, colors] of [['ench-w', ['W']], ['ench-r', ['R']]] as const) Object.assign(game.put(2, 'Pacifism', id), { colors, type_line: 'Enchantment' })
      // All three are black (the static applied, as in a running game).
      expect(game.view(game.onBattlefield(2, 'sky')).colors).toEqual(['B'])
      game.cast(1, 'Leave No Trace', 'spell', { targetCardId: 'ench-w' })
      drain(game)
      for (const id of ['sky', 'ench-w', 'ench-r']) expect(game.onBattlefield(2, id), id).toBeUndefined()
    })

    it('Brightflame deals X damage to the group and gains life equal to the damage dealt', () => {
      const game = board()
      game.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 2, green: 0, colorless: 3 }
      cast(game, 'Brightflame', 'rg', { xValue: 3 })
      for (const id of SHARERS) expect(damage(game, id)).toBe(3)
      for (const id of OTHERS) expect(damage(game, id)).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(32)
    })

    it('an illegal target does nothing (the target is gone as the spell resolves)', () => {
      const game = board()
      game.cast(1, 'Wojek Siren', 'spell', { targetCardId: 'rg' })
      game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((card: any) => card.id !== 'rg')
      drain(game)
      for (const id of ['red', 'green', 'hexproof', 'wb']) expect(stats(game, id)).toEqual([2, 9])
    })

    it('Wojek Embermage taps to deal 1 damage to the target and each other creature sharing a color', () => {
      const game = board()
      game.put(1, 'Wojek Embermage', 'mage')
      game.onBattlefield(1, 'mage').enteredTurnNumber = 0
      const result = game.activate('mage', { targetCardId: 'rg' })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      for (const id of SHARERS) expect(damage(game, id)).toBe(1)
      for (const id of OTHERS) expect(damage(game, id)).toBe(0)
      expect(game.onBattlefield(1, 'mage').rotation).toBe(90)
    })

    it('Wojek Apothecary taps to prevent the next 1 damage to the target and each other creature sharing a color', () => {
      const game = board()
      game.put(1, 'Wojek Apothecary', 'apothecary')
      const result = game.activate('apothecary', { targetCardId: 'green' })
      expect(result.ok, result.error).toBe(true)
      drain(game)
      const shields = game.state.replacementEffects.filter((effect: any) => effect.operation?.type === 'preventUpToAmount')
      expect(shields.map((effect: any) => effect.targetCardId).sort()).toEqual(['green', 'hexproof', 'rg'])
      expect(shields.every((effect: any) => effect.remainingAmount === 1)).toBe(true)
    })
  })
})

describe("aa1c-addendum", () => {
  // AA1C: Addendum. "If you cast this spell during your main phase" is a fact of the cast: your own turn, a main phase; it is false in
  // another step, during an opponent's main phase, and for a copy.
  const NAMES = ["Sphinx's Insight", "Arrester's Admonition", 'Precognitive Perception', 'Summary Judgment', "Arrester's Zeal", 'Code of Constraint',
    "Sentinel's Mark", 'Unbreakable Formation', 'Emergency Powers', 'Grizzly Bears', 'Hill Giant', 'Island', 'Plains', 'Forest', 'Mountain', 'Swamp']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  type Phase = 'main' | 'postcombatMain' | 'combat' | 'opponentMain'
  function setup(phase: Phase) {
    const game = table(cards)
    if (phase === 'postcombatMain') game.state.step = 'postcombatMain'
    if (phase === 'combat') game.state.step = 'declareAttackers'
    if (phase === 'opponentMain') game.state.activeSeatId = 2
    return game
  }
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
  function cast(game: any, name: string, targets: any = {}, answers: string[] = []) {
    const result = game.cast(1, name, 'spell', targets)
    expect(result.ok, result.error).toBe(true)
    drain(game, answers)
  }
  const MAIN: Phase[] = ['main', 'postcombatMain']
  const NOT_MAIN: Phase[] = ['combat', 'opponentMain']

  describe('AA1C Addendum', () => {
    it("Sphinx's Insight draws two; it gains 2 life only when cast in your main phase", () => {
      for (const phase of [...MAIN, ...NOT_MAIN]) {
        const game = setup(phase)
        cast(game, "Sphinx's Insight")
        expect(game.seats[0].handCards.length).toBe(2)
        expect(game.seats[0].lifeTotal).toBe(MAIN.includes(phase) ? 22 : 20)
      }
    })

    it("Arrester's Admonition returns the creature; it draws only when cast in your main phase", () => {
      for (const phase of [...MAIN, ...NOT_MAIN]) {
        const game = setup(phase)
        game.put(2, 'Hill Giant', 'giant')
        cast(game, "Arrester's Admonition", { targetCardId: 'giant' })
        expect(game.ids(game.seats[1].handCards)).toEqual(['giant'])
        expect(game.seats[0].handCards.length).toBe(MAIN.includes(phase) ? 1 : 0)
      }
    })

    it('Precognitive Perception draws three; in your main phase it scries 3 first, then draws three', () => {
      const plain = setup('combat')
      cast(plain, 'Precognitive Perception')
      expect(plain.seats[0].handCards.length).toBe(3)
      expect(plain.seats[0].pendingInspection ?? null).toBeNull()
      const game = setup('main')
      game.seats[0].mainDeck = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ ...structuredClone(cards.get('Island')), id, ownerSeatId: 1 }))
      game.cast(1, 'Precognitive Perception', 'spell')
      game.resolve()
      // The scry is pending and nothing has been drawn yet.
      expect(game.seats[0].pendingInspection).toBeTruthy()
      expect(game.seats[0].handCards.length).toBe(0)
      // Put the three scried cards on the bottom: the three cards drawn afterwards are the ones below them.
      const scried = game.seats[0].mainDeck.slice(-3).map((card: any) => card.id)
      const done: any = resolveInspection(game.seats[0], ['bottom', 'bottom', 'bottom'], [0, 1, 2])
      expect(done.ok, done.error).toBe(true)
      game.state.pendingInspectionSeatId = null
      drain(game)
      expect(game.seats[0].handCards.length).toBe(3)
      for (const id of scried) expect(game.ids(game.seats[0].handCards)).not.toContain(id)
    })

    it('Summary Judgment deals 3 damage to a tapped creature, 5 instead in your main phase, and needs a tapped creature', () => {
      for (const phase of [...MAIN, ...NOT_MAIN]) {
        const game = setup(phase)
        game.put(2, 'Hill Giant', 'giant').rotation = 90
        game.onBattlefield(2, 'giant').toughness = '9'
        cast(game, 'Summary Judgment', { targetCardId: 'giant' })
        expect(game.onBattlefield(2, 'giant').damageMarked).toBe(MAIN.includes(phase) ? 5 : 3)
      }
      const untapped = setup('main')
      untapped.put(2, 'Hill Giant', 'giant')
      expect(untapped.cast(1, 'Summary Judgment', 'spell', { targetCardId: 'giant' }).ok).toBe(false)
    })

    it("Arrester's Zeal gives +2/+2; flying only when cast in your main phase", () => {
      for (const phase of [...MAIN, ...NOT_MAIN]) {
        const game = setup(phase)
        const bears = game.put(1, 'Grizzly Bears', 'bears')
        cast(game, "Arrester's Zeal", { targetCardId: 'bears' })
        expect([game.view(bears).power, game.view(bears).toughness]).toEqual([4, 4])
        expect(game.view(bears).keywords ?? []).toEqual(MAIN.includes(phase) ? expect.arrayContaining(['Flying']) : expect.not.arrayContaining(['Flying']))
      }
    })

    it('Code of Constraint gives -4/-0 and draws; in your main phase it taps the creature and it skips its next untap', () => {
      for (const phase of [...MAIN, ...NOT_MAIN]) {
        const game = setup(phase)
        const giant = game.put(2, 'Hill Giant', 'giant')
        cast(game, 'Code of Constraint', { targetCardId: 'giant' })
        expect(game.view(giant).power).toBe(-1)
        expect(game.seats[0].handCards.length).toBe(1)
        expect(giant.rotation === 90).toBe(MAIN.includes(phase))
        expect(giant.doesNotUntapNextTurn === true).toBe(MAIN.includes(phase))
      }
    })

    it('Unbreakable Formation gives your creatures indestructible; in your main phase also a counter and vigilance', () => {
      for (const phase of [...MAIN, ...NOT_MAIN]) {
        const game = setup(phase)
        const mine = game.put(1, 'Grizzly Bears', 'mine'); const theirs = game.put(2, 'Hill Giant', 'theirs')
        cast(game, 'Unbreakable Formation')
        expect(game.view(mine).keywords).toContain('Indestructible')
        expect(game.view(theirs).keywords ?? []).not.toContain('Indestructible')
        const main = MAIN.includes(phase)
        expect(mine.plusOneCounters ?? 0).toBe(main ? 1 : 0)
        expect(game.view(mine).keywords.includes('Vigilance')).toBe(main)
        expect(theirs.plusOneCounters ?? 0).toBe(0)
      }
    })

    it('Emergency Powers shuffles hands and graveyards away, draws seven, exiles itself; in your main phase you may put in a permanent with mana value 7 or less', () => {
      for (const phase of [...MAIN, ...NOT_MAIN]) {
        const game = setup(phase)
        for (const seat of game.seats) seat.mainDeck = Array.from({ length: 20 }, (_, index) => ({ ...structuredClone(cards.get('Island')), id: `lib-${seat.id}-${index}`, ownerSeatId: seat.id }))
        game.put(2, 'Hill Giant', 'g2', 'graveyardCards')
        game.put(1, 'Hill Giant', 'held', 'handCards')
        const result = game.cast(1, 'Emergency Powers', 'spell')
        expect(result.ok, result.error).toBe(true)
        game.resolve()
        if (MAIN.includes(phase)) {
          // Seven fresh cards: the offer is for the Island lands in hand (mana value 0, a permanent).
          expect(game.state.pendingKeywordChoice?.decision?.options?.length).toBeGreaterThan(0)
          if (phase === 'main') {
            // Putting a card in: it enters the battlefield from hand.
            const offered = game.state.pendingKeywordChoice.decision.options[0]
            drain(game, [offered.value ?? offered.id])
            expect(game.seats[0].battlefieldCards.length).toBe(1)
            expect(game.seats[0].handCards.length).toBe(6)
            continue
          }
          drain(game, ['decline'])
        } else expect(game.state.pendingKeywordChoice).toBeFalsy()
        drain(game)
        expect(game.seats[0].handCards.length).toBe(7)
        expect(game.seats[1].handCards.length).toBe(7)
        expect(game.seats[1].graveyardCards.length).toBe(0)
        expect(game.ids(game.seats[0].exileCards)).toContain('spell')
      }
    })

    it("Sentinel's Mark gives +1/+2 and vigilance; lifelink for the turn only when cast in your main phase, and not when it enters otherwise", () => {
      for (const phase of [...MAIN, ...NOT_MAIN]) {
        const game = setup(phase)
        const bears = game.put(1, 'Grizzly Bears', 'bears')
        cast(game, "Sentinel's Mark", { targetCardId: 'bears' })
        expect([game.view(bears).power, game.view(bears).toughness]).toEqual([3, 4])
        expect(game.view(bears).keywords).toContain('Vigilance')
        expect(game.view(bears).keywords.includes('Lifelink')).toBe(MAIN.includes(phase))
      }
      // An Aura put onto the battlefield without being cast has no cast to be in a main phase.
      const put = setup('main')
      put.put(1, 'Grizzly Bears', 'bears')
      const aura = put.put(1, "Sentinel's Mark", 'aura')
      aura.attachedToCardId = 'bears'
      put.trigger([{ type: 'permanent-entered', cardId: 'aura', seatId: 1 }])
      drain(put)
      expect(put.view(put.onBattlefield(1, 'bears')).keywords ?? []).not.toContain('Lifelink')
    })

    it('the fact is false for a copy of the spell and for a permanent that was not cast this visit', () => {
      const entry = { cardId: 'x', mainPhase: true }
      const spell = { kind: 'spell', sourceCardId: 'x' }
      const ctx = (stackObject: any, battlefield: any[] = []) => ({ stackObject, turnState: { spellsCastThisTurn: [entry] }, seats: [{ id: 1, battlefieldCards: battlefield }] })
      expect(castDuringMainPhase(ctx(spell))).toBe(true)
      expect(castDuringMainPhase(ctx({ ...spell, spellCopy: true }))).toBe(false)
      const trigger = { kind: 'triggeredAbility', sourceCardId: 'x' }
      expect(castDuringMainPhase(ctx(trigger, [{ id: 'x', castManaSpent: { exits: 0 } }]))).toBe(true)
      expect(castDuringMainPhase(ctx(trigger, [{ id: 'x', castManaSpent: { exits: 0 }, battlefieldExits: 1 }]))).toBe(false)
      expect(castDuringMainPhase(ctx(trigger, [{ id: 'x' }]))).toBe(false)
      expect(evaluateCondition(ctx(spell) as any, { castDuringYourMainPhase: true })).toBe(true)
    })
  })
})

describe("ag1-granted-abilities", () => {
  // AG1: permanents that gain an activated or triggered ability until end of turn.
  const NAMES = ['Banishing Knack', 'Retraction Helix', 'Brawl', 'Dead Before Sunrise', 'Divergent Growth', "Firja's Retribution", 'Flame Fusillade',
    'Furystoke Giant', 'Gruesome Slaughter', 'Lightning Volley', 'Lorehold Apprentice', 'Psychic Trance', 'Rain of Filth', 'Resuscitate', 'Shoving Match',
    'Showstopper', 'Defiling Tears', 'Greater Stone Spirit', 'Dragonrage', 'Glorious Sunrise', 'Iron Fist, Living Weapon', 'Grizzly Bears',
    'Hill Giant', 'Serra Angel', 'Sol Ring', 'Island', 'Forest', 'Elite Vanguard', 'Glory Seeker', 'Prodigal Sorcerer', 'Ornithopter', 'Divination',
    'Giant Growth', 'Goblin Piker', 'Cabal Therapist', 'Frostwielder', 'Will-o\'-the-Wisp', 'Marsh Flitter', 'Nightshade Assassin', 'Dauthi Cutthroat', 'Lantern Spirit', 'Wind Drake']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table() {
    const game = baseTable(cards)
    const drain = (answers: string[] = []) => {
      const queue = [...answers]
      for (let guard = 0; guard < 40 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = choice.decision?.options ?? []
        game.answer(choice.chooserSeatId, { value: queue.shift() ?? options[0]?.value ?? options[0]?.id })
      }
      expect(queue).toEqual([])
    }
    const run = (name: string, targets: any = {}, answers: string[] = []) => {
      for (const color of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[color] = 9
      const cast = game.cast(1, name, `${name}-spell`, targets)
      expect(cast.ok, cast.error).toBe(true)
      drain(answers)
    }
    const act = (id: string, options: any = {}, answers: string[] = []) => {
      const activated = game.activate(id, options)
      expect(activated.ok, activated.error).toBe(true)
      drain(answers)
    }
    const find = (id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
    const count = (id: string) => ((getCardActivatedAbilities(find(id), game.seats) ?? []) as any[]).length
    const kill = (id: string) => {
      const events: any[] = []
      destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
      game.trigger(events)
    }
    return { ...game, drain, run, act, find, count, kill }
  }

  describe('AG1 activated abilities', () => {
    it('the target gains the ability until end of turn (Banishing Knack, Retraction Helix)', () => {
      for (const name of ['Banishing Knack', 'Retraction Helix']) {
        const game = table()
        game.put(1, 'Grizzly Bears', 'bears')
        game.put(1, 'Hill Giant', 'giant')
        game.put(2, 'Sol Ring', 'ring')
        game.put(2, 'Island', 'land')
        expect(game.count('bears')).toBe(0)
        game.run(name, { targetCardId: 'bears' })
        expect(game.count('giant')).toBe(0)
        expect(game.activate('bears', { targetCardId: 'land' }).ok).toBe(false)
        game.act('bears', { targetCardId: 'ring' })
        expect(game.ids(game.seats[1].handCards)).toEqual(['ring'])
        expect(game.find('bears').rotation).toBe(90)
        expect(game.activate('bears', { targetCardId: 'giant' }).ok).toBe(false)
      }
    })
    it('is gone on the next turn', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.run('Lightning Volley')
      expect(game.count('bears')).toBe(1)
      Object.assign(game.state, { step: 'cleanup', activeSeatId: 1, prioritySeatId: 1, attackers: [], blockers: [] })
      const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(advanced.ok, advanced.error).toBe(true)
      expect(game.count('bears')).toBe(0)
    })
    it('a permanent that left and returned is a new object', () => {
      const game = table()
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      game.run('Lightning Volley')
      bears.battlefieldExits = 1
      expect(game.count('bears')).toBe(0)
    })
    it('deals damage equal to its power (Brawl: all creatures; Gruesome Slaughter: colorless; Dead Before Sunrise: outlaws, +1/+0)', () => {
      const brawl = table()
      brawl.put(1, 'Hill Giant', 'giant')
      brawl.put(2, 'Serra Angel', 'angel')
      brawl.put(2, 'Grizzly Bears', 'bears')
      brawl.run('Brawl')
      expect([brawl.count('giant'), brawl.count('angel'), brawl.count('bears')]).toEqual([1, 1, 1])
      brawl.act('giant', { targetCardId: 'angel' })
      expect(brawl.find('angel').damageMarked).toBe(3)
      const gruesome = table()
      gruesome.put(1, 'Ornithopter', 'thopter')
      gruesome.put(1, 'Hill Giant', 'giant')
      gruesome.run('Gruesome Slaughter')
      expect([gruesome.count('thopter'), gruesome.count('giant')]).toEqual([1, 0])
      const outlaws = table()
      outlaws.put(1, 'Nightshade Assassin', 'assassin')
      outlaws.put(1, 'Hill Giant', 'giant')
      outlaws.put(2, 'Serra Angel', 'angel')
      const before = outlaws.view(outlaws.find('assassin')).power
      outlaws.run('Dead Before Sunrise')
      expect(outlaws.view(outlaws.find('assassin')).power).toBe(before + 1)
      expect(outlaws.count('giant')).toBe(0)
      outlaws.act('assassin', { targetCardId: 'angel' })
      expect(outlaws.find('angel').damageMarked).toBe(before + 1)
    })
    it('deals 1 or 2 damage to any target (Flame Fusillade, Lightning Volley, Furystoke Giant)', () => {
      const fusillade = table()
      fusillade.put(1, 'Island', 'land')
      fusillade.run('Flame Fusillade')
      const shot: any = fusillade.activate('land', { targetCardId: undefined })
      expect(shot.ok).toBe(false)
      fusillade.put(2, 'Grizzly Bears', 'bears')
      fusillade.act('land', { index: 0, targetCardId: 'bears' })
      expect(fusillade.find('bears').damageMarked).toBe(1)
      const giant = table()
      giant.put(1, 'Grizzly Bears', 'bears')
      giant.put(2, 'Hill Giant', 'target')
      giant.run('Furystoke Giant')
      expect([giant.count('bears'), giant.count('Furystoke Giant-spell')]).toEqual([1, 0])
      giant.act('bears', { targetCardId: 'target' })
      expect(giant.find('target').damageMarked).toBe(2)
    })
    it('taps a creature (Shoving Match), regenerates (Resuscitate), counters (Psychic Trance)', () => {
      const shove = table()
      shove.put(1, 'Grizzly Bears', 'bears')
      shove.put(2, 'Serra Angel', 'angel')
      shove.run('Shoving Match')
      shove.act('bears', { targetCardId: 'angel' })
      expect(shove.find('angel').rotation).toBe(90)
      const resuscitate = table()
      resuscitate.put(1, 'Grizzly Bears', 'bears')
      resuscitate.put(2, 'Hill Giant', 'theirs')
      resuscitate.run('Resuscitate')
      expect(resuscitate.count('theirs')).toBe(0)
      resuscitate.act('bears')
      resuscitate.kill('bears')
      expect(resuscitate.find('bears')).toBeTruthy()
      const trance = table()
      trance.put(1, 'Prodigal Sorcerer', 'wizard')
      trance.put(1, 'Grizzly Bears', 'bears')
      trance.run('Psychic Trance')
      expect([trance.count('wizard'), trance.count('bears')]).toEqual([2, 0])
    })
    it('mana abilities for lands (Divergent Growth, Rain of Filth, Glorious Sunrise)', () => {
      const growth = table()
      growth.put(1, 'Island', 'land')
      growth.put(2, 'Forest', 'theirs')
      growth.run('Divergent Growth')
      growth.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const made: any = growth.activate('land', { color: 'red' })
      expect(made.ok, made.error).toBe(true)
      growth.drain()
      expect(growth.seats[0].manaCounters.red).toBe(1)
      const filth = table()
      filth.put(1, 'Island', 'land')
      filth.run('Rain of Filth')
      filth.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const paid: any = filth.activate('land')
      expect(paid.ok, paid.error).toBe(true)
      filth.drain()
      expect(filth.seats[0].manaCounters.black).toBe(1)
      expect(filth.ids(filth.seats[0].graveyardCards)).toContain('land')
      const sunrise = table()
      sunrise.put(1, 'Glorious Sunrise', 'sunrise')
      sunrise.put(1, 'Island', 'land')
      sunrise.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      sunrise.drain(['1', 'land'])
      sunrise.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const three: any = sunrise.activate('land')
      expect(three.ok, three.error).toBe(true)
      sunrise.drain()
      expect(sunrise.seats[0].manaCounters.green).toBe(3)
    })
    it('the other modes of Glorious Sunrise', () => {
      const game = table()
      game.put(1, 'Glorious Sunrise', 'sunrise')
      game.put(1, 'Hill Giant', 'giant')
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['0'])
      expect(game.view(game.find('giant')).power).toBe(4)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['2'])
      expect(game.seats[0].handCards).toHaveLength(1)
      game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
      game.drain(['3'])
      expect(game.seats[0].lifeTotal).toBe(23)
    })
    it('firebreathing (Greater Stone Spirit, Dragonrage) and Defiling Tears', () => {
      const spirit = table()
      spirit.put(1, 'Greater Stone Spirit', 'spirit')
      spirit.put(1, 'Grizzly Bears', 'bears')
      spirit.act('spirit', { targetCardId: 'bears' })
      spirit.act('bears')
      expect([spirit.view(spirit.find('bears')).power, spirit.view(spirit.find('bears')).toughness]).toEqual([3, 4])
      const rage = table()
      rage.put(1, 'Grizzly Bears', 'bears')
      rage.put(1, 'Hill Giant', 'home')
      rage.state.attackers = [{ cardId: 'bears', defenderSeatId: 2, seatId: 1 }]
      rage.run('Dragonrage')
      expect(rage.count('home')).toBe(0)
      rage.act('bears')
      expect(rage.view(rage.find('bears')).power).toBe(3)
      const tears = table()
      tears.put(2, 'Hill Giant', 'giant')
      tears.run('Defiling Tears', { targetCardId: 'giant' })
      const view = tears.view(tears.find('giant'))
      expect([view.power, view.toughness, view.colors]).toEqual([4, 2, ['B']])
      expect(tears.count('giant')).toBe(1)
    })
    it('a trigger grants it (Lorehold Apprentice, Iron Fist)', () => {
      const apprentice = table()
      apprentice.put(1, 'Lorehold Apprentice', 'apprentice')
      apprentice.put(1, 'Lantern Spirit', 'spirit')
      apprentice.run('Divination')
      expect(apprentice.count('apprentice')).toBe(0)
      const index = apprentice.count('spirit') - 1
      apprentice.act('spirit', { index })
      expect(apprentice.seats[1].lifeTotal).toBe(19)
      const fist = table()
      fist.put(1, 'Iron Fist, Living Weapon', 'fist')
      fist.put(2, 'Serra Angel', 'angel')
      fist.run('Divination')
      expect(fist.count('fist')).toBe(0)
      fist.run('Giant Growth', { targetCardId: 'fist' })
      expect(fist.count('fist')).toBe(1)
      expect(fist.activate('fist', { targetCardId: 'fist' }).ok).toBe(false)
      const power = fist.view(fist.find('fist')).power
      fist.act('fist', { targetCardId: 'angel' })
      expect(fist.find('angel')?.damageMarked ?? power).toBe(power)
    })
    it("Firja's Retribution: an Angel, then Angels destroy lesser creatures, then double strike", () => {
      const game = table()
      game.put(1, "Firja's Retribution", 'saga').loreCounters = 1
      const chapter = (number: number) => { game.trigger([{ type: 'saga-chapter', cardId: 'saga', seatId: 1, chapterNumber: number }]); game.drain() }
      chapter(1)
      const angel = game.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect([game.view(angel).power, game.view(angel).keywords]).toEqual([4, expect.arrayContaining(['Flying', 'Vigilance'])])
      game.put(2, 'Grizzly Bears', 'bears')
      game.put(2, 'Serra Angel', 'serra')
      chapter(2)
      expect(game.activate(angel.id, { targetCardId: 'serra' }).ok).toBe(false)
      game.find(angel.id).enteredTurnNumber = 0
      game.state.cardsEnteredOrChangedControlThisTurn = []
      game.act(angel.id, { targetCardId: 'bears' })
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bears'])
      chapter(3)
      expect(game.view(game.seats[0].battlefieldCards.find((card: any) => card.isToken)).keywords).toContain('Double Strike')
    })
  })

  describe('AG1 triggered abilities', () => {
    it('a dies trigger (Showstopper)', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.run('Showstopper')
      game.kill('bears')
      game.drain(['giant'])
      expect(game.find('giant').damageMarked).toBe(2)
      game.kill('giant')
      expect(game.state.stack).toEqual([])
    })
  })
})

describe("ap1a-player-auras", () => {
  const family = authoredByNames(["Curse of Death's Hold","Curse of Exhaustion","Curse of the Nightly Hunt","Curse of Predation","Curse of the Forsaken","Curse of the Bloody Tome","Psychic Possession","Curse of Oblivion","Curse of Stalked Prey","Trespasser's Curse","Curse of Bloodletting","Curse of Verbosity","Curse of Vitality","Curse of Conformity","Grievous Wound","Curse of the Pierced Heart","Curse of Clinging Webs","Curse of Disturbance","Curse of Thirst","Curse of Shaken Faith","Curse of Shallow Graves","Torment of Scarabs","Curse of Chaos","Cruel Reality","Curse of Bounty","Archnemesis","Curse of Obsession","Curse of the Restless Dead","Curse of Opulence","Curse of Fool's Wisdom","Tenuous Truce","Curse of Silence","Curse of Hospitality","Curse of Echoes"])

  // AP1A: Auras attached to a player: casting one at a player, the attachment and its state-based actions, entering without
  // being cast, "enchanted player" in statics, player statics, triggers and replacements, and the cards that use them.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest', 'Mountain', 'Island', 'Jace Beleren', 'Lightning Bolt', 'Shock', 'Divination',
    'Thrun, the Last Troll', 'Sol Ring', 'Ornithopter', 'Healing Salve', 'Animate Dead', 'Teferi\'s Protection', 'Fork', 'Aegis of the Gods', 'Inspiration']
  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS])
  })

  function table() {
    const game = familyTable(cards)
    const sba = () => { refreshBattlefieldRuleEffects(game.seats, game.state); performStateBasedActions(game.seats, game.state) }
    // Seat 1 casts the Aura at a player (seat 2 by default).
    const curse = (name: string, seatId = 2, answers: any[] = []) => { game.run(name, { targetSeatId: seatId }, {}, answers); sba(); return `${name}-spell` }
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const hand = (seatId: number) => game.seats[seatId - 1].handCards.length
    const size = (id: string) => { const view = game.view(game.find(id)); return [view.power, view.toughness] }
    const upkeep = (seatId: number, answers: any[] = []) => { game.step('untap', seatId); game.drain(answers) }
    return { ...game, sba, curse, life, hand, size, upkeep }
  }

  describe('AP1 the attachment', () => {
    it('an Enchant player Aura targets a player and resolves attached to that player', () => {
      const game = table()
      const id = game.curse('Curse of Death\'s Hold')
      expect(game.find(id).attachedToSeatId).toBe(2)
      expect(game.find(id).attachedToCardId).toBeUndefined()
      // It needs a player, not a permanent.
      game.put(2, 'Grizzly Bears', 'bears')
      expect(game.cast('Curse of Death\'s Hold', { targetCardId: 'bears' }).ok).toBe(false)
      expect(game.cast('Curse of Death\'s Hold', {}).ok).toBe(false)
      // Its controller may enchant themself.
      const own = table(); expect(own.find(own.curse('Curse of Vitality', 1)).attachedToSeatId).toBe(1)
    })
    it('Enchant opponent: only an opponent, checked again as it resolves', () => {
      const game = table()
      expect(game.cast('Psychic Possession', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.find(game.curse('Psychic Possession', 2)).attachedToSeatId).toBe(2)
      const stack = table()
      expect(stack.cast('Archnemesis', { targetSeatId: 2 }).ok).toBe(true)
      expect(stack.state.stack[0].targets).toEqual([{ seatId: 2, requireOpponent: true }])
    })
    it('a player with hexproof can\'t be targeted, but an Aura already attached stays', () => {
      const game = table()
      const id = game.curse('Curse of Vitality')
      game.put(2, 'Aegis of the Gods', 'aegis'); game.sba()
      expect(game.find(id)?.attachedToSeatId).toBe(2)
      expect(game.cast('Curse of Death\'s Hold', { targetSeatId: 2 }).ok).toBe(false)
    })
    it('state-based actions: a player who left the game, protection from everything, an opponent who became its controller', () => {
      const left = table(); const id = left.curse('Curse of Vitality')
      left.seats[1].isEliminated = true; left.sba()
      expect(left.zone(1, 'graveyardCards')).toContain(id)
      const warded = table(); const other = warded.curse('Curse of Vitality')
      warded.seats[1].protectionFromEverything = { activeFromTurnNumber: 0 }; warded.sba()
      expect(warded.zone(1, 'graveyardCards')).toContain(other)
      const switched = table(); const possession = switched.curse('Psychic Possession')
      // Its controller becomes the enchanted player (704.5m).
      switched.seats[1].battlefieldCards.push(...switched.seats[0].battlefieldCards.splice(switched.seats[0].battlefieldCards.findIndex((card: any) => card.id === possession), 1))
      switched.sba()
      expect(switched.zone(1, 'graveyardCards')).toContain(possession)
      // An Enchant player Aura may stay on its own controller.
      const mine = table(); const vitality = mine.curse('Curse of Vitality')
      mine.seats[1].battlefieldCards.push(...mine.seats[0].battlefieldCards.splice(mine.seats[0].battlefieldCards.findIndex((card: any) => card.id === vitality), 1))
      mine.sba(); expect(mine.find(vitality)?.attachedToSeatId).toBe(2)
    })
    it('leaving the battlefield clears the attachment', () => {
      const game = table(); const id = game.curse('Curse of Vitality')
      const card = game.find(id)
      clearCardAttachments(game.seats, id)
      expect(card.attachedToSeatId).toBeUndefined()
    })
    it('entering without being cast: its controller chooses a player; Enchant opponent with no opponent goes to the graveyard', () => {
      const game = table()
      game.enter('Curse of Death\'s Hold', 'entered')
      game.drain(['2'])
      expect(game.find('entered').attachedToSeatId).toBe(2)
      const opponent = table()
      opponent.enter('Psychic Possession', 'possession')
      opponent.drain()
      expect(opponent.find('possession').attachedToSeatId).toBe(2)
      const alone = table(); alone.seats[1].isEliminated = true
      alone.enter('Psychic Possession', 'lonely'); alone.drain(); alone.sba()
      expect(alone.zone(1, 'graveyardCards')).toContain('lonely')
    })
  })

  describe('AP1 statics', () => {
    it('Curse of Death\'s Hold: creatures enchanted player controls get -1/-1, not yours', () => {
      const game = table(); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      game.curse('Curse of Death\'s Hold')
      expect(game.size('giant')).toEqual([2, 2]); expect(game.size('bears')).toEqual([2, 2])
    })
    it('Curse of Conformity: nonlegendary creatures are 3/3 with no creature types', () => {
      const game = table(); game.put(2, 'Serra Angel', 'angel'); game.put(2, 'Thrun, the Last Troll', 'thrun'); game.put(1, 'Grizzly Bears', 'bears')
      game.curse('Curse of Conformity')
      expect(game.size('angel')).toEqual([3, 3]); expect(game.view(game.find('angel')).typeLine).not.toContain('Angel')
      expect(game.size('thrun')).toEqual([4, 4]); expect(game.size('bears')).toEqual([2, 2])
    })
    it('Curse of the Nightly Hunt: they must attack', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.curse('Curse of the Nightly Hunt')
      expect(game.view(game.find('bears')).mustAttack).toBe(true)
      expect(game.view(game.find('giant')).mustAttack).not.toBe(true)
    })
    it('Curse of Exhaustion: one spell each turn; Grievous Wound: can\'t gain life', () => {
      const game = table(); game.curse('Curse of Exhaustion')
      expect(getPlayerStatics(game.seats, game.state, 2).spellsEachTurnLimit).toBe(1)
      expect(getPlayerStatics(game.seats, game.state, 1).spellsEachTurnLimit ?? null).toBe(null)
      const wound = table(); wound.curse('Grievous Wound')
      expect(getPlayerStatics(wound.seats, wound.state, 2).cantGainLife).toBe(true)
      expect(getPlayerStatics(wound.seats, wound.state, 1).cantGainLife).not.toBe(true)
    })
    it('Psychic Possession: you skip your draw step', () => {
      const game = table(); game.curse('Psychic Possession')
      expect(getPlayerStatics(game.seats, game.state, 1).skipDrawStep).toBe(true)
      expect(getPlayerStatics(game.seats, game.state, 2).skipDrawStep).not.toBe(true)
    })
    it('Curse of Bloodletting: damage to enchanted player is doubled, not to you', () => {
      const game = table(); game.curse('Curse of Bloodletting')
      game.run('Lightning Bolt', { targetSeatId: 2 }); expect(game.life(2)).toBe(14)
      game.run('Lightning Bolt', { targetSeatId: 1 }); expect(game.life(1)).toBe(17)
    })
  })

  describe('AP1 step triggers', () => {
    it('Curse of the Bloody Tome: on enchanted player\'s upkeep only', () => {
      const game = table(); game.curse('Curse of the Bloody Tome')
      game.upkeep(1); expect(game.zone(2, 'graveyardCards').length).toBe(0)
      game.upkeep(2); expect(game.zone(2, 'graveyardCards').length).toBe(2)
    })
    it('Curse of Oblivion: that player exiles two cards of their graveyard', () => {
      const game = table(); for (const id of ['a', 'b', 'c']) game.put(2, 'Forest', id, 'graveyardCards')
      game.curse('Curse of Oblivion'); game.upkeep(2, [['a', 'c']])
      expect(game.zone(2, 'exileCards')).toEqual(['a', 'c']); expect(game.zone(2, 'graveyardCards')).toEqual(['b'])
    })
    it('Curse of Thirst: damage for each Curse attached to them', () => {
      const game = table(); game.curse('Curse of Thirst'); game.curse('Curse of Vitality'); game.curse('Curse of Oblivion', 1)
      game.upkeep(2); expect(game.life(2)).toBe(18)
    })
    it('Curse of the Pierced Heart: that player, or a planeswalker they control', () => {
      const game = table(); game.curse('Curse of the Pierced Heart'); game.upkeep(2); expect(game.life(2)).toBe(19)
      const walker = table(); walker.put(2, 'Jace Beleren', 'jace').numberCounter = 3; walker.curse('Curse of the Pierced Heart')
      walker.upkeep(2, [['jace']]); expect(walker.life(2)).toBe(20); expect(walker.find('jace').numberCounter).toBe(2)
    })
    it('Cruel Reality: sacrifice a creature or planeswalker, or lose 5 life', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant'); game.curse('Cruel Reality'); game.upkeep(2, [['bears']])
      expect(game.zone(2, 'graveyardCards')).toContain('bears'); expect(game.life(2)).toBe(20)
      game.upkeep(2); expect(game.zone(2, 'graveyardCards')).toContain('giant')
      game.upkeep(2); expect(game.life(2)).toBe(15)
    })
    it('Torment of Scarabs: sacrifice, discard, or lose 3', () => {
      const game = table(); game.put(2, 'Sol Ring', 'ring'); game.put(2, 'Forest', 'land'); game.put(2, 'Island', 'card', 'handCards')
      game.curse('Torment of Scarabs')
      game.upkeep(2, ['sacrifice']); expect(game.zone(2, 'graveyardCards')).toEqual(['ring']); expect(game.life(2)).toBe(20)
      game.upkeep(2, ['discard']); expect(game.zone(2, 'graveyardCards')).toContain('card'); expect(game.life(2)).toBe(20)
      game.upkeep(2, ['discard']); expect(game.life(2)).toBe(17)
      game.upkeep(2, ['life']); expect(game.life(2)).toBe(14)
    })
    it('Curse of Obsession: two additional cards in their draw step, discard the hand at their end step', () => {
      const game = table(); game.curse('Curse of Obsession')
      game.step('upkeep', 2); game.drain()
      expect(game.hand(2)).toBe(3)
      game.step('upkeep', 1); game.drain(); expect(game.hand(1)).toBe(1)
      game.step('postcombatMain', 2); game.drain()
      expect(game.hand(2)).toBe(0)
    })
  })

  describe('AP1 action triggers', () => {
    it('Psychic Possession and Curse of Fool\'s Wisdom: whenever enchanted player draws', () => {
      const game = table(); game.curse('Psychic Possession'); game.curse('Curse of Fool\'s Wisdom')
      game.run('Divination'); expect(game.hand(1)).toBe(2); expect(game.life(1)).toBe(20)
      game.run('Inspiration', { targetSeatId: 2 }, {}, ['yes', 'no'])
      expect(game.life(2)).toBe(16); expect(game.life(1)).toBe(24); expect(game.hand(1)).toBe(3)
    })
    it('Curse of Shaken Faith: their spells other than the first each turn', () => {
      const game = table(); game.curse('Curse of Shaken Faith')
      const casts = () => { const result = game.cast('Shock', { targetSeatId: 1 }, {}, 2); game.trigger(result.events ?? []); game.drain() }
      casts(); expect(game.life(2)).toBe(20)
      casts(); expect(game.life(2)).toBe(18)
    })
    it('Trespasser\'s Curse and Curse of the Restless Dead: their creatures and lands entering', () => {
      const game = table(); game.curse('Trespasser\'s Curse'); game.curse('Curse of the Restless Dead')
      game.enter('Grizzly Bears', 'bears', 2); game.drain(); expect([game.life(2), game.life(1)]).toEqual([19, 21])
      game.enter('Grizzly Bears', 'mine', 1); game.drain(); expect(game.life(1)).toBe(21)
      game.enter('Forest', 'forest', 2); game.drain()
      expect(game.tokens(1, 'Zombie').map((token: any) => token.keywords)).toEqual([['Decayed']])
    })
    it('Curse of Clinging Webs: their nontoken creature dies', () => {
      const game = table(); game.put(2, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); game.curse('Curse of Clinging Webs')
      game.kill('bears'); game.drain()
      expect(game.zone(2, 'exileCards')).toEqual(['bears']); expect(game.tokens(1, 'Spider').length).toBe(1)
      game.kill('giant'); game.drain(); expect(game.tokens(1, 'Spider').length).toBe(1)
    })
    it('Grievous Wound: once for each batch of damage', () => {
      const game = table(); game.curse('Grievous Wound')
      game.run('Shock', { targetSeatId: 2 })
      expect(game.life(2)).toBe(9)
      game.run('Shock', { targetSeatId: 1 }); expect(game.life(1)).toBe(18)
    })
  })

  describe('AP1 attack triggers', () => {
    const attackBoard = () => { const game = table(); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant'); return game }
    it('Curse of Predation and Curse of the Forsaken: each creature attacking enchanted player', () => {
      const game = attackBoard(); game.curse('Curse of Predation'); game.curse('Curse of the Forsaken')
      game.attack('bears', 'giant'); game.drain()
      expect(game.find('bears').plusOneCounters).toBe(1); expect(game.find('giant').plusOneCounters).toBe(1)
      expect(game.life(1)).toBe(22)
      const away = attackBoard(); away.curse('Curse of Predation', 1); away.attack('bears'); away.drain()
      expect(away.find('bears').plusOneCounters ?? 0).toBe(0)
    })
    it('Curse of Stalked Prey: combat damage to enchanted player', () => {
      const game = attackBoard(); game.curse('Curse of Stalked Prey')
      game.attack('bears'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.find('bears').plusOneCounters).toBe(1)
    })
    it('is attacked: Verbosity, Vitality, Disturbance, Opulence, Bounty (you, and each opponent attacking that player)', () => {
      const game = attackBoard(); for (const name of ['Curse of Verbosity', 'Curse of Vitality', 'Curse of Disturbance', 'Curse of Opulence', 'Curse of Bounty']) game.curse(name)
      game.put(1, 'Sol Ring', 'ring').rotation = 90
      game.attack('bears'); game.drain()
      expect(game.hand(1)).toBe(1); expect(game.life(1)).toBe(22)
      expect(game.tokens(1, 'Zombie').length).toBe(1); expect(game.tokens(1, 'Gold').length).toBe(1)
      expect(game.find('ring').rotation).toBe(0)
      // Seat 2's Curse on seat 1, attacked by seat 2's opponent (seat 1): both get it.
      const theirs = attackBoard(); theirs.put(2, 'Curse of Vitality', 'vitality').attachedToSeatId = 2
      theirs.attack('bears'); theirs.drain()
      expect([theirs.life(1), theirs.life(2)]).toEqual([22, 22])
      const none = attackBoard(); none.curse('Curse of Vitality', 1); none.attack('bears'); none.drain(); expect(none.life(1)).toBe(20)
    })
    it('a player attacks enchanted player: Shallow Graves and Chaos ask the attacking player', () => {
      const game = attackBoard(); game.curse('Curse of Shallow Graves'); game.curse('Curse of Chaos')
      game.put(1, 'Island', 'card', 'handCards')
      game.attack('bears', 'giant'); game.drain(['yes', 'card', 'yes'])
      expect(game.tokens(1, 'Zombie').map((token: any) => token.rotation)).toEqual([90])
      expect(game.zone(1, 'graveyardCards')).toContain('card'); expect(game.hand(1)).toBe(1)
      const declined = attackBoard(); declined.curse('Curse of Shallow Graves'); declined.attack('bears'); declined.drain(['no'])
      expect(declined.tokens(1, 'Zombie').length).toBe(0)
    })
    it('Archnemesis: you attack enchanted player; a player attacks you, you may move it', () => {
      const game = attackBoard(); const id = game.curse('Archnemesis')
      game.attack('bears'); game.drain()
      expect([game.life(2), game.life(1), game.hand(1)]).toEqual([18, 22, 1])
      expect(game.find(id).attachedToSeatId).toBe(2)
      // A third player: Archnemesis on seat 3; seat 2 attacks you, and you may move it to seat 2.
      const third = (game: any) => game.seats.push({ ...structuredClone(game.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [] })
      const moved = table(); third(moved)
      moved.put(2, 'Grizzly Bears', 'theirs'); moved.put(1, 'Archnemesis', 'nemesis').attachedToSeatId = 3
      // The event combat sends for seat 2's attack on you (getCombatTriggerEvents).
      moved.trigger([{ type: 'attackers-declared-one-target', seatId: 2, attackerCardIds: ['theirs'], defenderSeatId: 1, targetSeatId: 1 }]); moved.drain(['yes'])
      expect(moved.find('nemesis').attachedToSeatId).toBe(2)
      const kept = table(); third(kept)
      kept.put(2, 'Grizzly Bears', 'theirs'); kept.put(1, 'Archnemesis', 'nemesis').attachedToSeatId = 3
      // The event combat sends for seat 2's attack on you (getCombatTriggerEvents).
      kept.trigger([{ type: 'attackers-declared-one-target', seatId: 2, attackerCardIds: ['theirs'], defenderSeatId: 1, targetSeatId: 1 }]); kept.drain(['no'])
      expect(kept.find('nemesis').attachedToSeatId).toBe(3)
    })
  })
})

describe("ap1b-player-auras", () => {
  const family = authoredByNames(["Curse of Death's Hold","Curse of Exhaustion","Curse of the Nightly Hunt","Curse of Predation","Curse of the Forsaken","Curse of the Bloody Tome","Psychic Possession","Curse of Oblivion","Curse of Stalked Prey","Trespasser's Curse","Curse of Bloodletting","Curse of Verbosity","Curse of Vitality","Curse of Conformity","Grievous Wound","Curse of the Pierced Heart","Curse of Clinging Webs","Curse of Disturbance","Curse of Thirst","Curse of Shaken Faith","Curse of Shallow Graves","Torment of Scarabs","Curse of Chaos","Cruel Reality","Curse of Bounty","Archnemesis","Curse of Obsession","Curse of the Restless Dead","Curse of Opulence","Curse of Fool's Wisdom","Tenuous Truce","Curse of Silence","Curse of Hospitality","Curse of Echoes"])

  // AP1B: Auras attached to a player whose triggers name attacks on their planeswalkers, cost changes for the enchanted player,
  // creatures attacking the enchanted player, and spells the enchanted player casts that others copy.
  const OTHERS = ['Grizzly Bears', 'Hill Giant', 'Jace Beleren', 'Lightning Bolt', 'Shock', 'Island', 'Forest', 'Divination']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap([...(family as any[]).map((card) => card.name), ...OTHERS]) })

  function table() {
    const game = familyTable(cards)
    const sba = () => { refreshBattlefieldRuleEffects(game.seats, game.state); performStateBasedActions(game.seats, game.state) }
    const curse = (name: string, seatId = 2, answers: any[] = []) => { game.run(name, { targetSeatId: seatId }, {}, answers); sba(); return `${name}-spell` }
    const life = (seatId: number) => game.seats[seatId - 1].lifeTotal
    const hand = (seatId: number) => game.seats[seatId - 1].handCards.length
    return { ...game, sba, curse, life, hand }
  }

  describe('AP1B Tenuous Truce', () => {
    it('at enchanted opponent\'s end step, you and that player each draw', () => {
      const game = table(); game.curse('Tenuous Truce')
      game.step('postcombatMain', 1); game.drain(); expect([game.hand(1), game.hand(2)]).toEqual([0, 0])
      game.step('postcombatMain', 2); game.drain(); expect([game.hand(1), game.hand(2)]).toEqual([1, 1])
    })
    it('sacrificed when you attack them or their planeswalker, or they attack you', () => {
      const mine = table(); const id = mine.curse('Tenuous Truce'); mine.put(1, 'Grizzly Bears', 'bears')
      mine.attack('bears'); mine.drain(); expect(mine.zone(1, 'graveyardCards')).toContain(id)
      const theirs = table(); const truce = theirs.curse('Tenuous Truce'); theirs.put(2, 'Grizzly Bears', 'theirs')
      theirs.attackAs(2, 'theirs'); theirs.drain(); expect(theirs.zone(1, 'graveyardCards')).toContain(truce)
      // Their planeswalker: the event combat sends for an attack on it.
      const walker = table(); const kept = walker.curse('Tenuous Truce'); walker.put(2, 'Jace Beleren', 'jace'); walker.put(1, 'Grizzly Bears', 'bears')
      walker.trigger([{ type: 'attackers-declared-one-target', seatId: 1, attackerCardIds: ['bears'], defenderSeatId: 2, targetCardId: 'jace' }]); walker.drain()
      expect(walker.zone(1, 'graveyardCards')).toContain(kept)
      // A Truce on your opponent doesn't care about another player's attacks on someone else.
      const other = table(); const stays = other.curse('Tenuous Truce'); other.put(1, 'Grizzly Bears', 'bears')
      other.seats.push({ ...structuredClone(other.seats[1]), id: 3, resumeToken: 'seat-3', battlefieldCards: [], handCards: [] })
      other.trigger([{ type: 'attackers-declared-one-target', seatId: 3, attackerCardIds: ['x'], defenderSeatId: 1, targetSeatId: 1 }]); other.drain()
      expect(other.find(stays)).toBeDefined()
    })
  })

  describe('AP1B Curse of Silence', () => {
    it('names a card; that player\'s spells with the name cost {2} more; you may sacrifice it to draw', () => {
      const game = table(); const id = game.curse('Curse of Silence', 2, ['Shock'])
      expect(game.find(id).chosenCardName).toBe('Shock')
      // Seat 2 with only {R}{R}: Shock costs {2}{R} now.
      for (const color of Object.keys(game.seats[1].manaCounters)) game.seats[1].manaCounters[color] = 0
      game.seats[1].manaCounters.red = 2
      game.put(2, 'Shock', 'shock', 'handCards'); game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
      game.state.step = 'precombatMain'
      const cast = (id: string, name: string) => game.castRaw(2, name, id, { targetSeatId: 1 }, {})
      expect(cast('shock', 'Shock').ok).toBe(false)
      game.seats[1].manaCounters.red = 3
      const shock = cast('shock2', 'Shock'); expect(shock.ok, shock.error).toBe(true)
      game.trigger(shock.events ?? []); game.drain(['yes'])
      expect(game.zone(1, 'graveyardCards')).toContain(id); expect(game.hand(1)).toBe(1)
      // Your own Shock isn't taxed.
      const mine = table(); mine.curse('Curse of Silence', 2, ['Shock'])
      for (const color of Object.keys(mine.seats[0].manaCounters)) mine.seats[0].manaCounters[color] = 0
      mine.seats[0].manaCounters.red = 1
      expect(mine.castRaw(1, 'Shock', 'mine', { targetSeatId: 2 }, {}).ok).toBe(true)
    })
    it('a spell with another name doesn\'t trigger it; declining keeps it', () => {
      const game = table(); const id = game.curse('Curse of Silence', 2, ['Shock'])
      game.seats[1].manaCounters.red = 9
      const bolt = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }, {}); expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain()
      expect(game.find(id)).toBeDefined()
      const shock = game.castRaw(2, 'Shock', 'shock', { targetSeatId: 1 }, {}); game.trigger(shock.events ?? []); game.drain(['no'])
      expect(game.find(id)).toBeDefined(); expect(game.hand(1)).toBe(0)
    })
  })

  describe('AP1B Curse of Hospitality', () => {
    it('creatures attacking enchanted player have trample; combat damage exiles their top card for the attacker to play', () => {
      const game = table(); game.curse('Curse of Hospitality'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      game.seats[1].mainDeck.push({ ...structuredClone(cards.get('Forest')), id: 'top', ownerSeatId: 2 })
      expect(game.view(game.find('giant')).keywords).not.toContain('Trample')
      game.attack('giant'); game.drain()
      expect(game.view(game.find('giant')).keywords).toContain('Trample')
      expect(game.view(game.find('bears')).keywords).not.toContain('Trample')
      game.dealCombatDamage(); game.drain()
      expect(game.zone(2, 'exileCards')).toEqual(['top'])
      const exiled = game.seats[1].exileCards[0]
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfCurrentTurn', anyColorMana: true })
      // On your own side it does nothing.
      const own = table(); own.curse('Curse of Hospitality', 1); own.put(1, 'Hill Giant', 'giant'); own.attack('giant'); own.drain()
      expect(own.view(own.find('giant')).keywords).not.toContain('Trample')
    })
  })

  describe('AP1B Curse of Echoes', () => {
    it('each other player may copy the enchanted player\'s instant or sorcery', () => {
      const game = table(); game.curse('Curse of Echoes')
      game.seats[1].manaCounters.red = 9
      const shock = game.castRaw(2, 'Shock', 'shock', { targetSeatId: 1 }, {}); expect(shock.ok, shock.error).toBe(true)
      // You copy it and change the copy's target to the caster.
      game.trigger(shock.events ?? []); game.drain(['yes', '2'])
      expect([game.life(1), game.life(2)]).toEqual([18, 18])
      const kept = table(); kept.curse('Curse of Echoes'); kept.seats[1].manaCounters.red = 9
      const again = kept.castRaw(2, 'Shock', 'shock', { targetSeatId: 1 }, {}); kept.trigger(again.events ?? []); kept.drain(['no'])
      expect([kept.life(1), kept.life(2)]).toEqual([18, 20])
      // Your own spell doesn't.
      const mine = table(); mine.curse('Curse of Echoes'); mine.run('Shock', { targetSeatId: 2 })
      expect(mine.life(2)).toBe(18)
    })
  })
})

describe("as2-authored-spell-surfaces", () => {
  // AS2: an authored script gives an instant or sorcery its spell
  // (`spellAbility`, the imported form; server/card-scripts/generated/merge.mjs).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Vraska\'s Contempt', 'Introduction to Annihilation', 'Early Harvest',
      'Grizzly Bears', 'Jace Beleren', 'Forest', 'Tranquil Thicket', 'Island'])
  })

  // Each seat controls a Grizzly Bears, a Jace Beleren, two tapped Forests and a
  // tapped Tranquil Thicket (a nonbasic land).
  function table() {
    const copy = (name: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) => ({
      ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0,
      enteredTurnNumber: 0, ...extra })
    const tapped = { rotation: 90 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
      battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id), copy('Jace Beleren', `jace-${id}`, id, { counters: { loyalty: 3 } }),
        copy('Forest', `forest-a-${id}`, id, tapped), copy('Forest', `forest-b-${id}`, id, tapped),
        copy('Tranquil Thicket', `thicket-${id}`, id, tapped)],
      graveyardCards: [], exileCards: [], mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const cast = (name: string, targets: Record<string, unknown>) => {
      const card = copy(name, `${name}-card`, 1)
      seats[0].handCards.push(card)
      return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
    }
    const resolve = () => { while (state.stack.length && !state.pendingKeywordChoice) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
    const exiled = (seat: number) => seats[seat - 1].exileCards.map((card: any) => card.id).sort()
    const isTapped = (seat: number, id: string) => seats[seat - 1].battlefieldCards.find((card: any) => card.id === id)?.rotation !== 0
    return { seats, state, cast, resolve, exiled, isTapped }
  }

  describe('authored instant and sorcery spells (AS2)', () => {
    it('stores the authored spell with its speed and cost', () => {
      expect(getCardSpellDefinition(cards.get('Vraska\'s Contempt'))).toMatchObject({ speed: 'instant',
        manaCost: { generic: 2, black: 2 } })
      expect(getCardSpellDefinition(cards.get('Introduction to Annihilation'))).toMatchObject({ speed: 'sorcery',
        manaCost: { generic: 5 } })
    })

    it('exiles a creature or a planeswalker and gains 2 life (Vraska\'s Contempt)', () => {
      for (const target of ['bears-2', 'jace-2']) {
        const game = table()
        const cast = game.cast('Vraska\'s Contempt', { targetCardId: target })
        expect(cast.ok, cast.error).toBe(true)
        game.resolve()
        expect(game.exiled(2)).toEqual([target])
        expect(game.seats[0].lifeTotal).toBe(22)
      }
      expect(table().cast('Vraska\'s Contempt', { targetCardId: 'forest-a-2' }).ok).toBe(false)
    })

    it('exiles a nonland permanent and its controller draws (Introduction to Annihilation)', () => {
      const game = table()
      const cast = game.cast('Introduction to Annihilation', { targetCardId: 'jace-2' })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect(game.exiled(2)).toEqual(['jace-2'])
      // Its controller draws the top card of their library (the last in mainDeck).
      expect(game.seats[1].handCards.map((card: any) => card.id)).toEqual(['deck-2-3'])
      expect(game.seats[0].handCards).toEqual([])
      expect(table().cast('Introduction to Annihilation', { targetCardId: 'thicket-2' }).ok).toBe(false)
    })

    it('untaps only the basic lands the target player controls (Early Harvest)', () => {
      const game = table()
      const cast = game.cast('Early Harvest', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)
      game.resolve()
      expect([game.isTapped(2, 'forest-a-2'), game.isTapped(2, 'forest-b-2'), game.isTapped(2, 'thicket-2')])
        .toEqual([false, false, true])
      expect(game.isTapped(1, 'forest-a-1')).toBe(true)
    })
  })
})

describe("as3-authored-faces", () => {
  // AS3: an authored card written as a whole imported face (`face`;
  // server/card-scripts/generated/merge.mjs).
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(['Conquer', 'Fractured Sanity', 'Tome Anima', 'Forest', 'Island'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) => ({
      ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
      battlefieldCards: [copy('Forest', `forest-${id}`, id)], graveyardCards: [], exileCards: [],
      mainDeck: Array.from({ length: 20 }, (_, index) => copy('Island', `deck-${id}-${index}`, id)),
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const cast = (name: string, targets: Record<string, unknown> = {}) => {
      const card = copy(name, `${name}-card`, 1)
      seats[0].handCards.push(card)
      return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
    }
    const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true) }
    return { seats, state, copy, cast, resolve }
  }

  describe('authored cards as imported faces (AS3)', () => {
    it('runs an authored static ability: Conquer controls the enchanted land', () => {
      const game = table()
      expect(game.cast('Conquer', { targetCardId: 'forest-2' }).ok).toBe(true)
      game.resolve()
      expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('forest-2')
      expect(game.seats[1].battlefieldCards).toEqual([])
    })

    it('runs a spell and its own trigger: Fractured Sanity mills fourteen, or four when cycled', () => {
      const cast = table()
      expect(cast.cast('Fractured Sanity').ok).toBe(true)
      cast.resolve()
      expect([cast.seats[0].mainDeck.length, cast.seats[1].mainDeck.length]).toEqual([20, 6])

      const cycled = table()
      const card = cycled.copy('Fractured Sanity', 'sanity', 1, { keywordCosts: { Cycling: { generic: 1, blue: 1 } } })
      cycled.seats[0].handCards.push(card)
      expect((cycleCard(cycled.seats, cycled.state, 1, card.id, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      cycled.resolve()
      expect([cycled.seats[0].mainDeck.length, cycled.seats[1].mainDeck.length]).toEqual([19, 16])
    })

    it('stores a conditional static ability (Tome Anima)', () => {
      expect(getCardRuleDefinition(cards.get('Tome Anima'))?.continuousEffects).toMatchObject([
        { layer: 'ability', operation: { type: 'addKeyword', keyword: 'Can\'t be blocked' } }])
    })

    it('refuses a face the validator refuses, and other fields beside it', () => {
      const tome = AUTHORED_CARD_DEFINITIONS.find((definition: any) => definition.name === 'Tome Anima') as any
      const card = cards.get('Tome Anima')
      const face = tome.face
      try {
        tome.face = { ...face, abilities: [{ kind: 'static', affected: 'self', unknownField: true }] }
        expect(() => mergeCardSurfaces(card, undefined)).toThrow('Authored card Tome Anima')
        tome.face = face
        tome.entryCounters = []
        expect(() => mergeCardSurfaces(card, undefined)).toThrow('remove `entryCounters`')
      } finally {
        tome.face = face
        delete tome.entryCounters
      }
    })
  })
})

describe("as4-typed-discard", () => {
  const resolvePendingKeywordChoice = __imp_1_resolvePendingKeywordChoice
  // AS4: "sacrifice it unless you discard a <kind> card".
  let cards: Map<string, any>
  const NAMES = ['Fallow Wurm', 'Thundering Wurm', 'Hidden Horror', 'Mercenary Knight', 'Drekavac', 'Cursed Monstrosity', 'Pack Guardian']

  beforeAll(async () => {
    cards = await loadCommanderCardMap([...NAMES, 'Grizzly Bears', 'Island', 'Murder', 'Giant Growth'])
  })

  function table() {
    const copy = (name: string, id: string, ownerSeatId: number) => ({
      ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [copy('Grizzly Bears', `hand-creature-${id}`, id), copy('Island', `hand-land-${id}`, id)], battlefieldCards: [],
      graveyardCards: [], exileCards: [], mainDeck: [copy('Island', `deck-${id}`, id)],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    const cast = (name: string, targets: Record<string, unknown> = {}) => {
      const card = copy(name, `${name}-card`, 1)
      seats[0].handCards.push(card)
      const result = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
      expect(result.ok, result.error).toBe(true)
      return card
    }
    // Resolve; each time a choice comes up, take the given card ids.
    const resolve = (choices: string[][] = []) => {
      const queue = [...choices]
      for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
        const pending = state.pendingKeywordChoice
        if (pending) {
          const answer = resolvePendingKeywordChoice(seats, state, 1, { cardIds: queue.shift() ?? [] }) as any
          expect(answer.ok, answer.error).toBe(true)
        } else {
          const result = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any
          expect(result.ok, result.error).toBe(true)
        }
      }
    }
    const ids = (zone: string, seat = 1) => seats[seat - 1][zone].map((card: any) => card.id)
    return { seats, state, cast, resolve, ids }
  }

  describe('typed discards (AS4)', () => {
    it.each([['Fallow Wurm', 'hand-land-1'], ['Thundering Wurm', 'hand-land-1'], ['Hidden Horror', 'hand-creature-1'],
      ['Mercenary Knight', 'hand-creature-1'], ['Drekavac', 'hand-land-1']])('%s stays when you discard %s, and is sacrificed otherwise', (name, discard) => {
      const kept = table()
      const card = kept.cast(name)
      kept.resolve([[discard]])
      expect(kept.ids('battlefieldCards')).toEqual([card.id])
      expect(kept.ids('graveyardCards')).toEqual([discard])

      const declined = table()
      declined.cast(name)
      declined.resolve([[]])
      expect(declined.ids('battlefieldCards')).toEqual([])
      expect(declined.ids('graveyardCards')).toEqual([card.id])

      // Without a card of that kind it is sacrificed.
      const without = table()
      without.seats[0].handCards = without.seats[0].handCards.filter((item: any) => item.id !== discard)
      without.cast(name)
      without.resolve([[]])
      expect(without.ids('battlefieldCards')).toEqual([])
      expect(without.ids('handCards')).toHaveLength(1)
    })

    it('Cursed Monstrosity asks each time it becomes the target of a spell', () => {
      const game = table()
      const card = game.cast('Cursed Monstrosity')
      game.resolve()
      expect(game.ids('battlefieldCards')).toEqual([card.id])
      game.cast('Giant Growth', { targetCardId: card.id })
      game.resolve([['hand-land-1']])
      expect(game.ids('battlefieldCards')).toEqual([card.id])
      game.cast('Giant Growth', { targetCardId: card.id })
      game.resolve([[]])
      expect(game.ids('battlefieldCards')).toEqual([])
    })

    it('Pack Guardian makes a Wolf only for a discarded land', () => {
      const game = table()
      game.cast('Pack Guardian')
      game.resolve([['hand-land-1']])
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toMatchObject([{ name: 'Wolf', power: 2, toughness: 2 }])
      const declined = table()
      const card = declined.cast('Pack Guardian')
      declined.resolve([[]])
      expect(declined.ids('battlefieldCards')).toEqual([card.id])
      expect(declined.ids('handCards')).toHaveLength(2)
    })
  })
})
