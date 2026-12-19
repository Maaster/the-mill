// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat, declareAttacker, declareBlocker, passPriority } from '../server/combat-rules.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { activateLandAbility, castSpell as castSpellAnsweringOffers } from '../server/rules-engine.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { table } from './support/c3-table'
import { advance, attack, attackAs, block, dealCombatDamage, drain, finishBlocks, runTo, settleBlocks, settleToEndOfCombat } from './support/combat-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("c46a-authored-creatures-enter-die", () => {
  // C46A: authored creatures that trigger when something enters, dies or leaves, played through the rules engine.
  const NAMES = ['Mob Lookout', 'Foe-liage', 'Decorated Champion', 'Dream Beavers', 'Thrasher Brute', 'Offalsnout', 'Bog Badger', 'Arbaaz Mir',
    'Giott, King of the Dwarves', 'Persuasive Interrogators', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Mountain', 'Sol Ring', 'Bonesplitter',
    'Axgard Cavalry', 'Isamaru, Hound of Konda', 'Llanowar Elves', 'Vogar, Necropolis Tyrant', 'Squealing Devil', 'Akroan Horse',
    'Clandestine Meddler', 'Rune-Brand Juggler']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
  })

  function drain(game: any, answers: string[] = []) {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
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
  const castAndResolve = (game: any, name: string, id: string, seatId = 1) => {
    const cast = game.cast(seatId, name, id)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
  }
  // A land or other permanent put onto the battlefield (the table has no land-play handler; the game sends this event).
  const entered = (game: any, id: string, seatId = 1) => game.trigger([{ type: 'permanent-entered', cardId: id, seatId }])

  const applyTurn = (game: any, result: any) => {
    expect(result.ok, result.error).toBe(true)
    if (result.turnState && result.turnState !== game.state) {
      for (const key of Object.keys(game.state)) delete game.state[key]
      Object.assign(game.state, result.turnState)
    }
    return result
  }
  // A real step change: `step` begins for `seatId`'s turn and its triggers are queued.
  const advance = (game: any, step: string, seatId = 1) => {
    game.state.step = step
    game.state.activeSeatId = seatId
    game.state.prioritySeatId = seatId
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return applyTurn(game, advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities))
  }
  const pass = (game: any, seatId: number) => applyTurn(game, passPriority(game.seats, game.state, seatId, getBattlefieldTriggeredAbilities))
  // Declares the creatures as attackers of seat 2 in a real declare attackers step; the attack triggers go on the stack.
  const attack = (game: any, ...ids: string[]) => {
    advance(game, 'beginningOfCombat')
    expect(game.state.step).toBe('declareAttackers')
    game.state.attackers = []; game.state.blockers = []
    for (const id of ids) applyTurn(game, declareAttacker(game.seats, game.state, 1, id, 2))
    pass(game, 1); pass(game, 2)
  }
  const base = (name: string) => Number(cards.get(name).power)
  const names = (game: any, seat = 0) => game.seats[seat].battlefieldCards.map((card: any) => card.name)
  const grown = (game: any, card: any) => game.view(card).power - base(card.name)

  describe('C46A enter, leave and die triggers', () => {
    it('Mob Lookout makes a creature you control connive: a nonland discard gives a +1/+1 counter, a land discard does not', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant', 'handCards')
      const cast = game.cast(1, 'Mob Lookout', 'lookout', {}, { hybridManaPayments: ['blue'] }); expect(cast.ok, cast.error).toBe(true); game.resolve(); drain(game, ['bears', 'giant'])
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['giant'])
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 1)
      const land = table(cards)
      const second = land.put(1, 'Grizzly Bears', 'bears'); land.put(1, 'Island', 'hand-island', 'handCards')
      const castLand = land.cast(1, 'Mob Lookout', 'lookout', {}, { hybridManaPayments: ['black'] }); expect(castLand.ok, castLand.error).toBe(true); land.resolve(); drain(land, ['bears', 'hand-island'])
      expect(land.view(second).power).toBe(base('Grizzly Bears'))
      // An opponent's creature is not a legal target.
      const theirs = table(cards)
      const giant = theirs.put(2, 'Hill Giant', 'giant'); theirs.put(1, 'Grizzly Bears', 'bears')
      const castTheirs = theirs.cast(1, 'Mob Lookout', 'lookout', {}, { hybridManaPayments: ['blue'] }); expect(castTheirs.ok, castTheirs.error).toBe(true); theirs.resolve()
      const offered = (theirs.state.pendingKeywordChoice?.decision?.options ?? theirs.state.pendingKeywordChoice?.options ?? []).map((option: any) => option.value ?? option.id)
      expect(offered).toContain('bears'); expect(offered).not.toContain('giant')
      drain(theirs, ['bears'])
      expect(theirs.view(giant).power).toBe(base('Hill Giant'))
    })

    it('Foe-liage grows when any land enters during your turn, and not during an opponent\'s turn', () => {
      const game = table(cards)
      const foe = game.put(1, 'Foe-liage', 'foe'); game.put(1, 'Forest', 'mine'); game.put(2, 'Island', 'theirs')
      entered(game, 'mine'); drain(game)
      expect(grown(game, foe)).toBe(1)
      entered(game, 'theirs', 2); drain(game)
      expect(grown(game, foe)).toBe(2)
      game.state.activeSeatId = 2
      game.put(2, 'Island', 'theirs-two'); game.put(1, 'Forest', 'mine-two')
      entered(game, 'theirs-two', 2); entered(game, 'mine-two')
      expect(game.state.stack.length).toBe(0)
      expect(grown(game, foe)).toBe(2)
    })

    it('Decorated Champion grows for another Warrior you control, not for itself, a non-Warrior or an opponent\'s Warrior', () => {
      const game = table(cards)
      const champion = game.put(1, 'Decorated Champion', 'champion')
      entered(game, 'champion'); expect(game.state.stack.length).toBe(0)
      game.put(1, 'Grizzly Bears', 'bears'); entered(game, 'bears'); expect(game.state.stack.length).toBe(0)
      game.put(2, 'Decorated Champion', 'theirs'); entered(game, 'theirs', 2); expect(game.state.stack.length).toBe(0)
      castAndResolve(game, 'Thrasher Brute', 'brute'); drain(game)
      expect(grown(game, champion)).toBe(1)
    })

    it('Dream Beavers drains each opponent for 1 and scries 1', () => {
      const game = table(cards)
      castAndResolve(game, 'Dream Beavers', 'beavers')
      for (let guard = 0; guard < 6 && !game.seats[0].pendingInspection; guard += 1) game.resolve()
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(21)
      expect(game.seats[0].pendingInspection).toBe('scry')
    })

    it('Thrasher Brute drains a target opponent when it or another Warrior you control enters', () => {
      const game = table(cards)
      castAndResolve(game, 'Thrasher Brute', 'brute'); drain(game)
      expect(game.seats[1].lifeTotal).toBe(19); expect(game.seats[0].lifeTotal).toBe(21)
      castAndResolve(game, 'Decorated Champion', 'champion'); drain(game)
      expect(game.seats[1].lifeTotal).toBe(18); expect(game.seats[0].lifeTotal).toBe(22)
      // A non-Warrior and an opponent's Warrior do nothing.
      game.put(1, 'Grizzly Bears', 'bears'); entered(game, 'bears'); expect(game.state.stack.length).toBe(0)
      game.put(2, 'Decorated Champion', 'theirs'); entered(game, 'theirs', 2); expect(game.state.stack.length).toBe(0)
    })

    it('Offalsnout exiles a target card from a graveyard when it leaves the battlefield, and is sacrificed when evoked', () => {
      const game = table(cards)
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards'); game.put(1, 'Offalsnout', 'snout')
      kill(game, 'snout'); drain(game, ['giant'])
      expect(game.ids(game.seats[1].exileCards)).toEqual(['giant'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['snout'])
      const evoke = table(cards)
      evoke.put(2, 'Grizzly Bears', 'bears', 'graveyardCards')
      const cast = evoke.cast(1, 'Offalsnout', 'snout', {}, { evoke: true })
      expect(cast.ok, cast.error).toBe(true)
      evoke.resolve(); drain(evoke, ['bears'])
      expect(evoke.onBattlefield(1, 'snout')).toBeUndefined()
      expect(evoke.ids(evoke.seats[1].exileCards)).toEqual(['bears'])
    })

    it('Bog Badger gives your creatures menace only when it was kicked', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears'); const giant = game.put(2, 'Hill Giant', 'giant')
      castAndResolve(game, 'Bog Badger', 'plain'); drain(game)
      expect(game.view(bears).keywords ?? []).not.toContain('Menace')
      const kicked = table(cards)
      const mine = kicked.put(1, 'Grizzly Bears', 'bears'); const theirs = kicked.put(2, 'Hill Giant', 'giant')
      const cast = kicked.cast(1, 'Bog Badger', 'badger', {}, { costs: { optional: ['kicker'] } })
      expect(cast.ok, cast.error).toBe(true)
      kicked.resolve(); drain(kicked)
      expect(kicked.view(mine).keywords ?? []).toContain('Menace')
      expect(kicked.view(theirs).keywords ?? []).not.toContain('Menace')
      expect(giant).toBeTruthy()
    })

    it('Arbaaz Mir pings each opponent for nontoken historic permanents you control, itself included', () => {
      const game = table(cards)
      castAndResolve(game, 'Arbaaz Mir', 'mir'); drain(game)
      expect(game.seats[1].lifeTotal).toBe(19); expect(game.seats[0].lifeTotal).toBe(21)
      castAndResolve(game, 'Sol Ring', 'ring'); drain(game)
      expect(game.seats[1].lifeTotal).toBe(18)
      castAndResolve(game, 'Isamaru, Hound of Konda', 'isamaru'); drain(game)
      expect(game.seats[1].lifeTotal).toBe(17); expect(game.seats[0].lifeTotal).toBe(23)
      // A plain creature, a historic token and an opponent's historic permanent do nothing.
      game.put(1, 'Grizzly Bears', 'bears'); entered(game, 'bears'); expect(game.state.stack.length).toBe(0)
      const token = game.put(1, 'Sol Ring', 'token-ring'); token.isToken = true; entered(game, 'token-ring'); expect(game.state.stack.length).toBe(0)
      game.put(2, 'Sol Ring', 'theirs'); entered(game, 'theirs', 2); expect(game.state.stack.length).toBe(0)
    })

    it('Giott lets you rummage when it, another Dwarf or an Equipment you control enters; you must discard to draw', () => {
      const game = table(cards)
      game.put(1, 'Hill Giant', 'giant', 'handCards')
      castAndResolve(game, 'Giott, King of the Dwarves', 'giott'); drain(game, ['giant'])
      expect(game.ids(game.seats[0].graveyardCards)).toEqual(['giant'])
      expect(game.seats[0].handCards.length).toBe(1)
      castAndResolve(game, 'Bonesplitter', 'split'); drain(game, ['decline'])
      expect(game.seats[0].handCards.length).toBe(1)
      castAndResolve(game, 'Axgard Cavalry', 'cavalry'); drain(game, [game.seats[0].handCards[0].id])
      expect(game.seats[0].graveyardCards.length).toBe(2)
      // A creature that is neither a Dwarf nor an Equipment, and an opponent's Dwarf, do nothing.
      game.put(1, 'Grizzly Bears', 'bears'); entered(game, 'bears'); expect(game.state.stack.length).toBe(0)
      game.put(2, 'Axgard Cavalry', 'theirs'); entered(game, 'theirs', 2); expect(game.state.stack.length).toBe(0)
    })

    it('Persuasive Interrogators investigates, and gives an opponent two poison counters whenever you sacrifice a Clue', () => {
      const game = table(cards)
      castAndResolve(game, 'Persuasive Interrogators', 'interrogators'); drain(game)
      const clue = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Clue')
      expect(clue).toBeTruthy()
      const sac = game.activate(clue.id, { index: 0 })
      expect(sac.ok, sac.error).toBe(true); drain(game)
      expect(game.seats[1].poisonCounters).toBe(2)
      expect(game.seats[0].poisonCounters ?? 0).toBe(0)
      // Without Persuasive Interrogators on the battlefield, sacrificing a Clue gives no poison counter.
      const bare = table(cards)
      const loose = bare.put(1, 'Sol Ring', 'clue'); loose.name = 'Clue'; loose.type_line = 'Token Artifact — Clue'; loose.oracle_text = '{2}, Sacrifice this token: Draw a card.'
      const gone = bare.activate('clue', { index: 0 })
      if (gone.ok) drain(bare)
      expect(bare.seats[1].poisonCounters ?? 0).toBe(0)
    })
    it('Vogar grows when another creature dies during your turn only, and draws a card for each +1/+1 counter when it dies', () => {
      const game = table(cards)
      const vogar = game.put(1, 'Vogar, Necropolis Tyrant', 'vogar'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      kill(game, 'bears'); drain(game)
      expect(game.view(vogar).power).toBe(base('Vogar, Necropolis Tyrant') + 1)
      kill(game, 'giant'); drain(game)
      expect(game.view(vogar).power).toBe(base('Vogar, Necropolis Tyrant') + 2)
      // During an opponent's turn nothing happens.
      game.state.activeSeatId = 2
      game.put(1, 'Llanowar Elves', 'elves'); kill(game, 'elves')
      expect(game.state.stack.length).toBe(0)
      expect(game.view(vogar).power).toBe(base('Vogar, Necropolis Tyrant') + 2)
      game.state.activeSeatId = 1
      const handBefore = game.seats[0].handCards.length
      kill(game, 'vogar'); drain(game)
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
      // With no counters it draws nothing.
      const bare = table(cards)
      bare.put(1, 'Vogar, Necropolis Tyrant', 'vogar'); kill(bare, 'vogar'); drain(bare)
      expect(bare.seats[0].handCards.length).toBe(0)
    })

    it('Squealing Devil lets you pay {X} for +X/+0 on a target creature, and is sacrificed unless {B} was spent', () => {
      const game = table(cards)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 1, green: 0, colorless: 0 }
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(game, 'Squealing Devil', 'devil')
      expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
      drain(game, ['bears', '1', 'pay'])
      expect(game.onBattlefield(1, 'devil')).toBeTruthy()
      expect(game.view(bears).power).toBe(base('Grizzly Bears') + 1)
      // Without black mana it is sacrificed; paying nothing gives no bonus.
      const plain = table(cards)
      plain.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 4 }
      const mine = plain.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(plain, 'Squealing Devil', 'devil'); drain(plain, ['bears', '0'])
      expect(plain.onBattlefield(1, 'devil')).toBeUndefined()
      expect(plain.view(mine).power).toBe(base('Grizzly Bears'))
    })

    it('Akroan Horse goes to an opponent, who gets a Soldier at your upkeep: each opponent of its controller makes one', () => {
      const game = table(cards)
      castAndResolve(game, 'Akroan Horse', 'horse'); drain(game)
      expect(game.onBattlefield(1, 'horse')).toBeUndefined()
      expect(game.onBattlefield(2, 'horse')).toBeTruthy()
      advance(game, 'untap', 2); drain(game)
      expect(names(game, 0)).toContain('Soldier')
      expect(names(game, 1)).not.toContain('Soldier')
      // At the original owner's upkeep nothing happens: it is not their permanent any more.
      const other = table(cards)
      castAndResolve(other, 'Akroan Horse', 'horse'); drain(other)
      advance(other, 'untap', 1)
      expect(other.state.stack.length).toBe(0)
      expect(names(other, 1)).not.toContain('Soldier')
    })

    it('Clandestine Meddler suspects another creature you control and surveils when a suspected creature attacks', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears')
      castAndResolve(game, 'Clandestine Meddler', 'meddler'); drain(game, ['bears'])
      expect(game.view(bears).keywords ?? []).toContain('Menace')
      attack(game, 'bears')
      for (let guard = 0; guard < 10 && !game.seats[0].pendingInspection; guard += 1) game.resolve()
      expect(game.seats[0].pendingInspection).toBe('surveil')
      // The Meddler itself isn't suspected; its attack alone doesn't surveil.
      const plain = table(cards)
      plain.put(1, 'Clandestine Meddler', 'meddler')
      attack(plain, 'meddler')
      expect(plain.state.stack.length).toBe(0)
      expect(plain.seats[0].pendingInspection ?? null).toBeNull()
    })

    it('Rune-Brand Juggler suspects a creature you control, and sacrifices a suspected creature to give -5/-5', () => {
      const game = table(cards)
      const bears = game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      castAndResolve(game, 'Rune-Brand Juggler', 'juggler'); drain(game, ['bears'])
      expect(game.view(bears).keywords ?? []).toContain('Menace')
      const activated = game.activate('juggler', { index: 0, targetCardId: 'giant', costPayments: [{ cardIds: ['bears'] }] })
      expect(activated.ok, activated.error).toBe(true); drain(game)
      expect(game.onBattlefield(1, 'bears')).toBeUndefined()
      // Hill Giant (3/3) dies to -5/-5.
      expect(game.onBattlefield(2, 'giant')).toBeUndefined()
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['giant'])
      // No suspected creature, nothing to sacrifice.
      const bare = table(cards)
      bare.put(1, 'Rune-Brand Juggler', 'juggler'); bare.put(1, 'Grizzly Bears', 'bears'); bare.put(2, 'Hill Giant', 'giant')
      expect(bare.activate('juggler', { index: 0, targetCardId: 'giant', costPayments: [{ cardIds: ['bears'] }] }).ok).toBe(false)
    })
  })
})

describe("c47a-authored-creatures-combat", () => {
  // C47A: authored creatures with attack, block and unblocked triggers.
  const NAMES = ['Patron of the Kitsune', 'Ma Chao, Western Warrior', "Yuan Shao's Infantry", 'Port Inspector', 'Cave Tiger', 'Patron of the Akki', 'Slaughter Singer',
    'Treefolk Mystic', 'Stinkdrinker Bandit', 'Deathgazer', 'Dread Specter', 'Gorgon Recluse', 'Rock Basilisk', 'Engulfing Slagwurm',
    'Corrosive Ooze', 'Ghost Hounds', 'Grizzly Bears', 'Hill Giant', 'Walking Corpse', 'Savannah Lions', 'Fortified Rampart', 'Branchblight Stalker',
    'Pacifism', 'Bonesplitter', 'Bane Alley Blackguard', 'Island']
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES.filter((name) => name !== 'Island').concat(['Island']))
    for (const name of ['Patron of the Kitsune', 'Ma Chao, Western Warrior', 'Gorgon Recluse', 'Branchblight Stalker', 'Slaughter Singer']) {
      const face = cards.get(name)
      expect(face, name).toBeTruthy()
    }
  })

  const stats = (game: any, id: string, seat = 1) => { const v = game.view(game.onBattlefield(seat, id)); return [v.power, v.toughness] }
  const blockedBy = (game: any, attackers: string[], blockers: [string, string][]) => {
    attack(game, ...attackers)
    runTo(game, 'declareBlockers')
    for (const [blocker, attacker] of blockers) block(game, blocker, attacker)
  }
  const canBlock = (game: any, attackerId: string, blockerId: string) =>
    (declareBlocker(game.seats, game.state, 2, blockerId, attackerId, { probe: true }) as any).ok === true

  describe('Patron of the Kitsune', () => {
    it('lets its controller gain 1 life whenever any creature attacks, and decline', () => {
      const game = table(cards)
      game.put(1, 'Patron of the Kitsune', 'patron')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'bears')
      expect(game.state.stack.length).toBe(1)
      drain(game, ['yes'])
      expect(game.seats[0].lifeTotal).toBe(21)
      const declined = table(cards)
      declined.put(1, 'Patron of the Kitsune', 'patron')
      declined.put(1, 'Grizzly Bears', 'bears')
      attack(declined, 'bears')
      drain(declined, ['no'])
      expect(declined.seats[0].lifeTotal).toBe(20)
    })

    it('has no trigger without an attacking creature', () => {
      const game = table(cards)
      game.put(1, 'Patron of the Kitsune', 'patron')
      advance(game, 'beginningOfCombat')
      expect(game.state.stack.length).toBe(0)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Ma Chao and Yuan Shao\'s Infantry', () => {
    it.each([['Ma Chao, Western Warrior', 'chao'], ["Yuan Shao's Infantry", 'infantry']])('%s can\'t be blocked when it attacks alone, not otherwise', (name, id) => {
      const alone = table(cards)
      alone.put(1, name, id)
      alone.put(2, 'Savannah Lions', 'lions')
      attack(alone, id)
      drain(alone)
      expect(alone.view(alone.onBattlefield(1, id)).keywords).toContain("Can't be blocked")
      runTo(alone, 'declareBlockers')
      expect(canBlock(alone, id, 'lions')).toBe(false)
      const together = table(cards)
      together.put(1, name, id)
      together.put(1, 'Grizzly Bears', 'bears')
      together.put(2, 'Savannah Lions', 'lions')
      attack(together, id, 'bears')
      drain(together)
      expect(together.view(together.onBattlefield(1, id)).keywords).not.toContain("Can't be blocked")
    })
  })

  describe('Port Inspector', () => {
    it('asks whether to look at the defending player\'s hand when it becomes blocked, and not when unblocked', () => {
      const game = table(cards)
      game.put(1, 'Port Inspector', 'inspector')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'handbears', 'handCards')
      blockedBy(game, ['inspector'], [['giant', 'inspector']])
      runTo(game, 'combatDamage')
      expect(game.state.step).toBe('declareBlockers')
      expect(game.state.stack.length).toBe(1)
      game.resolve()
      game.answer(1, { value: 'yes' })
      const looked = game.state.pendingKeywordChoice
      expect(looked.decision.type).toBe('look')
      expect(looked.decision.cards.map((card: any) => card.id)).toEqual(['handbears'])
      drain(game, ['done'])
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.state.stack.length).toBe(0)
      const declined = table(cards)
      declined.put(1, 'Port Inspector', 'inspector')
      declined.put(2, 'Hill Giant', 'giant')
      blockedBy(declined, ['inspector'], [['giant', 'inspector']])
      runTo(declined, 'combatDamage')
      drain(declined, ['no'])
      expect(declined.state.pendingKeywordChoice).toBeFalsy()
      const unblocked = table(cards)
      unblocked.put(1, 'Port Inspector', 'inspector')
      attack(unblocked, 'inspector')
      runTo(unblocked, 'declareBlockers')
      expect(unblocked.state.stack.length).toBe(0)
      expect(unblocked.state.pendingKeywordChoice).toBeFalsy()
    })
  })

  describe('Cave Tiger', () => {
    it('gets +1/+1 for each creature that blocks it', () => {
      const game = table(cards)
      game.put(1, 'Cave Tiger', 'tiger')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      blockedBy(game, ['tiger'], [['giant', 'tiger'], ['bears', 'tiger']])
      settleBlocks(game)
      expect(stats(game, 'tiger')).toEqual([Number(cards.get('Cave Tiger').power) + 2, Number(cards.get('Cave Tiger').toughness) + 2])
      const unblocked = table(cards)
      unblocked.put(1, 'Cave Tiger', 'tiger')
      attack(unblocked, 'tiger')
      settleBlocks(unblocked)
      expect(stats(unblocked, 'tiger')).toEqual([Number(cards.get('Cave Tiger').power), Number(cards.get('Cave Tiger').toughness)])
    })
  })

  describe('Patron of the Akki', () => {
    it('gives creatures its controller controls +2/+0 when it attacks, not the other side\'s', () => {
      const game = table(cards)
      game.put(1, 'Patron of the Akki', 'patron')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'patron')
      drain(game)
      expect(stats(game, 'bears')[0]).toBe(Number(cards.get('Grizzly Bears').power) + 2)
      expect(stats(game, 'patron')[0]).toBe(Number(cards.get('Patron of the Akki').power) + 2)
      expect(stats(game, 'giant', 2)[0]).toBe(Number(cards.get('Hill Giant').power))
      const other = table(cards)
      other.put(1, 'Patron of the Akki', 'patron')
      other.put(1, 'Grizzly Bears', 'bears')
      attack(other, 'bears')
      drain(other)
      expect(stats(other, 'bears')[0]).toBe(Number(cards.get('Grizzly Bears').power))
    })
  })

  describe('Slaughter Singer', () => {
    it('gives another attacking creature with toxic +1/+1, but not one without toxic or itself', () => {
      const game = table(cards)
      game.put(1, 'Slaughter Singer', 'singer')
      game.put(1, 'Branchblight Stalker', 'thopter')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'thopter', 'bears', 'singer')
      drain(game)
      expect(stats(game, 'thopter')).toEqual([Number(cards.get('Branchblight Stalker').power) + 1, Number(cards.get('Branchblight Stalker').toughness) + 1])
      expect(stats(game, 'bears')[0]).toBe(Number(cards.get('Grizzly Bears').power))
      expect(stats(game, 'singer')[0]).toBe(Number(cards.get('Slaughter Singer').power))
    })
  })

  describe('Treefolk Mystic', () => {
    it('destroys the Auras on the creature it blocks and on the creature that blocks it', () => {
      const blocking = table(cards)
      blocking.put(2, 'Treefolk Mystic', 'mystic')
      const aura = blocking.put(1, 'Pacifism', 'aura')
      blocking.put(1, 'Grizzly Bears', 'bears')
      aura.attachedToCardId = 'bears'
      const bears = blocking.onBattlefield(1, 'bears')
      expect(bears).toBeTruthy()
      blockedBy(blocking, ['bears'], [['mystic', 'bears']])
      settleBlocks(blocking)
      expect(blocking.ids(blocking.seats[0].graveyardCards)).toContain('aura')
      const blocked = table(cards)
      blocked.put(1, 'Treefolk Mystic', 'mystic')
      const mine = blocked.put(1, 'Pacifism', 'mineaura')
      blocked.put(2, 'Grizzly Bears', 'bears')
      const theirs = blocked.put(2, 'Pacifism', 'aura')
      theirs.attachedToCardId = 'bears'
      mine.attachedToCardId = 'mystic'
      blockedBy(blocked, ['mystic'], [['bears', 'mystic']])
      settleBlocks(blocked)
      expect(blocked.ids(blocked.seats[1].graveyardCards)).toContain('aura')
      expect(blocked.ids(blocked.seats[0].battlefieldCards)).toContain('mineaura')
    })
  })

  describe('Stinkdrinker Bandit', () => {
    it('pumps a Rogue that attacks and isn\'t blocked, and no other creature or a blocked Rogue', () => {
      const game = table(cards)
      game.put(1, 'Bane Alley Blackguard', 'rogue')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Stinkdrinker Bandit', 'bandit')
      attack(game, 'rogue', 'bears')
      runTo(game, 'declareBlockers')
      expect(game.state.stack.length).toBe(0)
      settleBlocks(game)
      const rogue = cards.get('Bane Alley Blackguard')
      expect(stats(game, 'rogue')).toEqual([Number(rogue.power) + 2, Number(rogue.toughness) + 1])
      expect(stats(game, 'bears')[0]).toBe(Number(cards.get('Grizzly Bears').power))
      const blocked = table(cards)
      blocked.put(1, 'Bane Alley Blackguard', 'rogue')
      blocked.put(1, 'Stinkdrinker Bandit', 'bandit')
      blocked.put(2, 'Hill Giant', 'giant')
      blockedBy(blocked, ['rogue'], [['giant', 'rogue']])
      settleBlocks(blocked)
      expect(stats(blocked, 'rogue')[0]).toBe(Number(rogue.power))
    })
  })

  describe('Block-and-destroy creatures', () => {
    it.each([['Deathgazer', 'gazer'], ['Dread Specter', 'gazer'], ['Gorgon Recluse', 'gazer']])('%s destroys a nonblack creature at end of combat, whichever way it is blocked', (name, id) => {
      const asBlocker = table(cards)
      asBlocker.put(2, name, id)
      asBlocker.put(1, 'Grizzly Bears', 'bears')
      blockedBy(asBlocker, ['bears'], [[id, 'bears']])
      settleBlocks(asBlocker)
      expect(asBlocker.ids(asBlocker.seats[0].battlefieldCards)).toContain('bears')
      settleToEndOfCombat(asBlocker)
      expect(asBlocker.ids(asBlocker.seats[0].graveyardCards)).toContain('bears')
      const blocked = table(cards)
      blocked.put(1, name, id)
      blocked.put(2, 'Savannah Lions', 'lions')
      blockedBy(blocked, [id], [['lions', id]])
      settleBlocks(blocked)
      settleToEndOfCombat(blocked)
      expect(blocked.ids(blocked.seats[1].graveyardCards)).toContain('lions')
      const black = table(cards)
      black.put(1, name, id)
      black.put(2, 'Walking Corpse', 'corpse')
      blockedBy(black, [id], [['corpse', id]])
      settleBlocks(black)
      expect(black.state.stack.length).toBe(0)
    })

    it('Rock Basilisk spares a Wall', () => {
      const game = table(cards)
      game.put(1, 'Rock Basilisk', 'basilisk')
      game.put(2, 'Fortified Rampart', 'wall')
      game.put(2, 'Savannah Lions', 'lions')
      blockedBy(game, ['basilisk'], [['wall', 'basilisk'], ['lions', 'basilisk']])
      settleBlocks(game)
      settleToEndOfCombat(game)
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('wall')
      expect(game.ids(game.seats[1].graveyardCards)).toContain('lions')
    })

    it('Engulfing Slagwurm destroys the creature at once and gains life equal to its toughness', () => {
      const game = table(cards)
      game.put(1, 'Engulfing Slagwurm', 'wurm')
      game.put(2, 'Hill Giant', 'giant')
      blockedBy(game, ['wurm'], [['giant', 'wurm']])
      settleBlocks(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('giant')
      expect(game.seats[0].lifeTotal).toBe(20 + Number(cards.get('Hill Giant').toughness))
    })

    it('Corrosive Ooze destroys the Equipment on an equipped creature at end of combat, only when that creature is equipped', () => {
      const game = table(cards)
      game.put(1, 'Corrosive Ooze', 'ooze')
      game.put(2, 'Hill Giant', 'bears')
      const equipment = game.put(2, 'Bonesplitter', 'sword')
      equipment.attachedToCardId = 'bears'
      blockedBy(game, ['ooze'], [['bears', 'ooze']])
      settleBlocks(game)
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('sword')
      settleToEndOfCombat(game)
      expect(game.ids(game.seats[1].graveyardCards)).toContain('sword')
      const bare = table(cards)
      bare.put(1, 'Corrosive Ooze', 'ooze')
      bare.put(2, 'Hill Giant', 'bears')
      bare.put(2, 'Bonesplitter', 'sword')
      blockedBy(bare, ['ooze'], [['bears', 'ooze']])
      settleBlocks(bare)
      settleToEndOfCombat(bare)
      expect(bare.ids(bare.seats[1].battlefieldCards)).toContain('sword')
    })

    it('Ghost Hounds gains first strike against a white creature only', () => {
      const game = table(cards)
      game.put(2, 'Ghost Hounds', 'hounds')
      game.put(1, 'Savannah Lions', 'lions')
      blockedBy(game, ['lions'], [['hounds', 'lions']])
      settleBlocks(game)
      expect(game.view(game.onBattlefield(2, 'hounds')).keywords).toContain('First strike')
      const green = table(cards)
      green.put(2, 'Ghost Hounds', 'hounds')
      green.put(1, 'Grizzly Bears', 'bears')
      blockedBy(green, ['bears'], [['hounds', 'bears']])
      settleBlocks(green)
      expect(green.view(green.onBattlefield(2, 'hounds')).keywords).not.toContain('First strike')
    })
  })
})

describe("c47b-authored-creatures-damage-and-steps", () => {
  // C47B: authored creatures with activation, damage, block and combat-damage triggers.
  const NAMES = ["Cosi's Trickster", 'Hakbal of the Surging Soul', 'Walker of Secret Ways', 'Bebop, Skull & Crossbones', 'Star Athlete', 'Wizened Mentor', 'Greatbow Doyen', 'Ohabi Caleria', 'Shape Stealer', 'Raphael, Tag Team Tough', 'Goblin Snowman', 'Blinkmoth Nexus', 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const stats = (game: any, id: string, seat = 1) => { const v = game.view(game.onBattlefield(seat, id)); return [v.power, v.toughness] }
  const names = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const blockedBy = (game: any, attackers: string[], blockers: [string, string][]) => {
    attack(game, ...attackers)
    runTo(game, 'declareBlockers')
    for (const [blocker, attacker] of blockers) block(game, blocker, attacker)
  }

  describe('Wizened Mentor', () => {
    it('creates a Zombie when an opponent activates a non-mana ability, once each turn, never for its controller\'s own ability', () => {
      const game = table(cards)
      game.put(2, 'Wizened Mentor', 'mentor')
      game.put(1, 'Blinkmoth Nexus', 'nexus')
      expect(names(game, 2, 'Zombie').length).toBe(0)
      expect(game.activate('nexus', { index: 0 }).ok).toBe(true)
      drain(game)
      expect(names(game, 2, 'Zombie').length).toBe(1)
      expect(game.activate('nexus', { index: 0 }).ok).toBe(true)
      drain(game)
      expect(names(game, 2, 'Zombie').length).toBe(1)
      const own = table(cards)
      own.put(1, 'Wizened Mentor', 'mentor')
      own.put(1, 'Blinkmoth Nexus', 'nexus')
      expect(own.activate('nexus', { index: 0 }).ok).toBe(true)
      drain(own)
      expect(names(own, 1, 'Zombie').length).toBe(0)
    })
  })

  describe('Greatbow Doyen and Ohabi Caleria', () => {
    it('Greatbow Doyen gives other Archers +1/+1 and has an Archer\'s damage to a creature hit that creature\'s controller too', () => {
      const game = table(cards)
      game.put(1, 'Greatbow Doyen', 'doyen')
      game.put(1, 'Ohabi Caleria', 'ohabi')
      game.put(2, 'Hill Giant', 'giant')
      expect(stats(game, 'ohabi')).toEqual([base('Ohabi Caleria') + 1, base('Ohabi Caleria', 'toughness') + 1])
      expect(stats(game, 'doyen')).toEqual([base('Greatbow Doyen'), base('Greatbow Doyen', 'toughness')])
      blockedBy(game, ['ohabi'], [['giant', 'ohabi']])
      settleBlocks(game)
      dealCombatDamage(game)
      const dealt = base('Ohabi Caleria') + 1
      drain(game, ['decline'])
      expect(game.seats[1].lifeTotal).toBe(20 - dealt)
    })

    it('Greatbow Doyen does nothing for damage to a player or by a creature that is not an Archer', () => {
      const game = table(cards)
      game.put(1, 'Greatbow Doyen', 'doyen')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      blockedBy(game, ['bears'], [['giant', 'bears']])
      settleBlocks(game)
      dealCombatDamage(game)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(20)
      const unblocked = table(cards)
      unblocked.put(1, 'Greatbow Doyen', 'doyen')
      attack(unblocked, 'doyen')
      finishBlocks(unblocked)
      dealCombatDamage(unblocked)
      drain(unblocked)
      expect(unblocked.seats[1].lifeTotal).toBe(20 - base('Greatbow Doyen'))
    })

    it('Ohabi Caleria lets you pay {2} to draw when an Archer you control damages a creature, and not when you decline', () => {
      const game = table(cards)
      game.put(1, 'Ohabi Caleria', 'ohabi')
      game.put(2, 'Hill Giant', 'giant')
      blockedBy(game, ['ohabi'], [['giant', 'ohabi']])
      settleBlocks(game)
      dealCombatDamage(game)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const handBefore = game.seats[0].handCards.length
      drain(game, ['pay'])
      expect(game.seats[0].manaCounters.colorless).toBe(0)
      expect(game.seats[0].mainDeck.length).toBe(3)
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
      const declined = table(cards)
      declined.put(1, 'Ohabi Caleria', 'ohabi')
      declined.put(2, 'Hill Giant', 'giant')
      blockedBy(declined, ['ohabi'], [['giant', 'ohabi']])
      settleBlocks(declined)
      dealCombatDamage(declined)
      drain(declined, ['decline'])
      expect(declined.seats[0].handCards.length).toBe(0)
    })

    it('Ohabi Caleria untaps your Archers in each other player\'s untap step, and not other creatures', () => {
      const game = table(cards)
      game.put(1, 'Ohabi Caleria', 'ohabi')
      game.put(1, 'Grizzly Bears', 'bears')
      game.onBattlefield(1, 'ohabi').rotation = 90
      game.onBattlefield(1, 'bears').rotation = 90
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.state.step = 'end'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const next: any = advanceTurnWithCombat(game.seats, game.state)
      expect(next.activeSeatId).toBe(2)
      expect(game.onBattlefield(1, 'ohabi').rotation).toBe(0)
      expect(game.onBattlefield(1, 'bears').rotation).toBe(90)
    })
  })

  describe('Shape Stealer', () => {
    it('gets the base power and toughness of the creature it blocks or is blocked by until end of turn', () => {
      const blocking = table(cards)
      blocking.put(2, 'Shape Stealer', 'stealer')
      blocking.put(1, 'Hill Giant', 'giant')
      blockedBy(blocking, ['giant'], [['stealer', 'giant']])
      settleBlocks(blocking)
      expect(stats(blocking, 'stealer', 2)).toEqual([base('Hill Giant'), base('Hill Giant', 'toughness')])
      const blocked = table(cards)
      blocked.put(1, 'Shape Stealer', 'stealer')
      blocked.put(2, 'Hill Giant', 'giant')
      blockedBy(blocked, ['stealer'], [['giant', 'stealer']])
      settleBlocks(blocked)
      expect(stats(blocked, 'stealer')).toEqual([base('Hill Giant'), base('Hill Giant', 'toughness')])
      const unblocked = table(cards)
      unblocked.put(1, 'Shape Stealer', 'stealer')
      attack(unblocked, 'stealer')
      finishBlocks(unblocked)
      drain(unblocked)
      expect(stats(unblocked, 'stealer')).toEqual([base('Shape Stealer'), base('Shape Stealer', 'toughness')])
    })
  })

  describe('Raphael, Tag Team Tough', () => {
    it('untaps attacking creatures and queues an additional combat when it first deals combat damage to a player, only once a turn', () => {
      const game = table(cards)
      game.put(1, 'Raphael, Tag Team Tough', 'raphael')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'raphael', 'bears')
      finishBlocks(game)
      expect(game.onBattlefield(1, 'bears').rotation).toBe(90)
      dealCombatDamage(game)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(20 - base('Raphael, Tag Team Tough') - base('Grizzly Bears'))
      expect(game.onBattlefield(1, 'bears').rotation).toBe(0)
      expect(game.onBattlefield(1, 'raphael').rotation).toBe(0)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
    })

    it('does nothing when it is blocked', () => {
      const game = table(cards)
      game.put(1, 'Raphael, Tag Team Tough', 'raphael')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      blockedBy(game, ['raphael'], [['giant', 'raphael'], ['bears', 'raphael']])
      settleBlocks(game)
      dealCombatDamage(game)
      drain(game)
      expect(game.state.additionalCombatPhasesPending ?? 0).toBe(0)
    })
  })

  describe('Goblin Snowman', () => {
    it('prevents combat damage to and by it when it blocks, and pings a creature it is blocking by tapping', () => {
      const game = table(cards)
      game.put(2, 'Goblin Snowman', 'snowman')
      game.put(1, 'Hill Giant', 'giant')
      blockedBy(game, ['giant'], [['snowman', 'giant']])
      settleBlocks(game)
      settleToEndOfCombat(game)
      expect(game.ids(game.seats[1].battlefieldCards)).toContain('snowman')
      expect(game.onBattlefield(2, 'snowman').damageMarked ?? 0).toBe(0)
      expect(game.onBattlefield(1, 'giant').damageMarked ?? 0).toBe(0)
    })

    it('can ping only a creature it is blocking', () => {
      const game = table(cards)
      game.put(1, 'Goblin Snowman', 'snowman')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'bears')
      attackAs(game, 2, 'giant', 'bears')
      runTo(game, 'declareBlockers')
      block(game, 'snowman', 'giant', 1)
      settleBlocks(game)
      game.state.prioritySeatId = 1
      const bad: any = game.activate('snowman', { targetCardId: 'bears' })
      expect(bad.ok).toBe(false)
      const good: any = game.activate('snowman', { targetCardId: 'giant' })
      expect(good.ok, good.error).toBe(true)
      drain(game)
      expect(game.onBattlefield(2, 'giant').damageMarked).toBe(1)
      expect(game.onBattlefield(2, 'bears').damageMarked ?? 0).toBe(0)
    })
  })

  describe('Hakbal of the Surging Soul', () => {
    const library = (game: any, ...names: string[]) => {
      game.seats[0].mainDeck = [...names].reverse().map((name, index) => ({ ...structuredClone(cards.get(name)), id: `top-${index}`, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 }))
    }
    it('has each Merfolk you control explore at the beginning of combat on your turn, and not another creature or an opponent\'s turn', () => {
      const game = table(cards)
      game.put(1, 'Hakbal of the Surging Soul', 'hakbal')
      game.put(1, 'Grizzly Bears', 'bears')
      library(game, 'Island', 'Hill Giant')
      advance(game, 'precombatMain')
      drain(game)
      // Hakbal explores and reveals the land (to hand); the Bears are not a Merfolk and don't explore.
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].mainDeck.length).toBe(1)
      const two = table(cards)
      two.put(1, 'Hakbal of the Surging Soul', 'hakbal')
      two.put(1, "Cosi's Trickster", 'trickster')
      library(two, 'Island', 'Island', 'Hill Giant')
      advance(two, 'precombatMain')
      drain(two)
      expect(two.seats[0].handCards.length).toBe(2)
      expect(two.seats[0].mainDeck.length).toBe(1)
      const spell = table(cards)
      spell.put(1, 'Hakbal of the Surging Soul', 'hakbal')
      library(spell, 'Hill Giant', 'Island')
      advance(spell, 'precombatMain')
      spell.resolve()
      expect(spell.seats[0].pendingInspection).toBe('explore')
      expect(resolveInspection(spell.seats[0], ['top'], [0]).ok).toBe(true)
      delete spell.state.pendingInspectionSeatId
      drain(spell)
      expect(stats(spell, 'hakbal')).toEqual([base('Hakbal of the Surging Soul') + 1, base('Hakbal of the Surging Soul', 'toughness') + 1])
      expect(spell.seats[0].mainDeck.at(-1).name).toBe('Hill Giant')
      const other = table(cards)
      other.put(1, 'Hakbal of the Surging Soul', 'hakbal')
      library(other, 'Island')
      advance(other, 'precombatMain', 2)
      drain(other)
      expect(other.ids(other.seats[0].handCards)).toEqual([])
    })

    it('may put a land from your hand onto the battlefield when it attacks, and draws a card if you do not', () => {
      const game = table(cards)
      game.put(1, 'Hakbal of the Surging Soul', 'hakbal')
      game.put(1, 'Island', 'handland', 'handCards')
      attack(game, 'hakbal')
      drain(game, ['handland'])
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('handland')
      const declined = table(cards)
      declined.put(1, 'Hakbal of the Surging Soul', 'hakbal')
      declined.put(1, 'Island', 'handland', 'handCards')
      attack(declined, 'hakbal')
      drain(declined, ['decline'])
      expect(declined.ids(declined.seats[0].battlefieldCards)).not.toContain('handland')
      expect(declined.seats[0].handCards.length).toBe(2)
      const none = table(cards)
      none.put(1, 'Hakbal of the Surging Soul', 'hakbal')
      attack(none, 'hakbal')
      drain(none)
      expect(none.seats[0].handCards.length).toBe(1)
    })
  })

  describe('Walker of Secret Ways', () => {
    it('looks at the damaged player\'s hand on combat damage, and not when blocked', () => {
      const game = table(cards)
      game.put(1, 'Walker of Secret Ways', 'walker')
      game.put(2, 'Grizzly Bears', 'handbears', 'handCards')
      attack(game, 'walker')
      finishBlocks(game)
      dealCombatDamage(game)
      game.resolve()
      const looked = game.state.pendingKeywordChoice
      expect(looked.decision.type).toBe('look')
      expect(looked.decision.cards.map((card: any) => card.id)).toEqual(['handbears'])
      drain(game, ['done'])
      const blocked = table(cards)
      blocked.put(1, 'Walker of Secret Ways', 'walker')
      blocked.put(2, 'Hill Giant', 'giant')
      blockedBy(blocked, ['walker'], [['giant', 'walker']])
      settleBlocks(blocked)
      dealCombatDamage(blocked)
      expect(blocked.state.stack.length).toBe(0)
    })

    it('returns a Ninja you control to hand only on your turn, never another creature', () => {
      const game = table(cards)
      game.put(1, 'Walker of Secret Ways', 'walker')
      game.put(1, 'Grizzly Bears', 'bears')
      expect((game.activate('walker', { targetCardId: 'bears' }) as any).ok).toBe(false)
      const good: any = game.activate('walker', { targetCardId: 'walker' })
      expect(good.ok, good.error).toBe(true)
      drain(game)
      expect(game.ids(game.seats[0].handCards)).toContain('walker')
      const theirTurn = table(cards)
      theirTurn.put(1, 'Walker of Secret Ways', 'walker')
      theirTurn.state.activeSeatId = 2
      theirTurn.state.prioritySeatId = 1
      expect((theirTurn.activate('walker', { targetCardId: 'walker' }) as any).ok).toBe(false)
    })
  })

  describe('Bebop, Skull & Crossbones', () => {
    it('may draw as many cards as it has counters and lose that much life, when it deals combat damage to a player', () => {
      const game = table(cards)
      const bebop = game.put(1, 'Bebop, Skull & Crossbones', 'bebop')
      bebop.plusOneCounters = 2
      attack(game, 'bebop')
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game, ['yes'])
      expect(game.seats[0].handCards.length).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(18)
      const declined = table(cards)
      declined.put(1, 'Bebop, Skull & Crossbones', 'bebop').plusOneCounters = 2
      attack(declined, 'bebop')
      finishBlocks(declined)
      dealCombatDamage(declined)
      drain(declined, ['no'])
      expect(declined.seats[0].handCards.length).toBe(0)
      expect(declined.seats[0].lifeTotal).toBe(20)
    })

    it('does nothing when it is blocked', () => {
      const game = table(cards)
      game.put(1, 'Bebop, Skull & Crossbones', 'bebop').plusOneCounters = 1
      game.put(2, 'Hill Giant', 'giant')
      blockedBy(game, ['bebop'], [['giant', 'bebop']])
      settleBlocks(game)
      dealCombatDamage(game)
      expect(game.state.stack.length).toBe(0)
    })
  })

  describe('Star Athlete', () => {
    const attackWith = () => {
      const game = table(cards)
      game.put(1, 'Star Athlete', 'athlete')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Island', 'land')
      attack(game, 'athlete')
      return game
    }

    it('has the target\'s controller sacrifice it or take 5 damage', () => {
      const sacrifice = attackWith()
      drain(sacrifice, ['giant', 'yes'])
      expect(sacrifice.ids(sacrifice.seats[1].graveyardCards)).toContain('giant')
      expect(sacrifice.seats[1].lifeTotal).toBe(20)
      const damage = attackWith()
      drain(damage, ['giant', 'no'])
      expect(damage.ids(damage.seats[1].battlefieldCards)).toContain('giant')
      expect(damage.seats[1].lifeTotal).toBe(15)
    })

    it('never targets a land, and does nothing when no target is chosen', () => {
      const game = attackWith()
      const options = (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.value ?? option.id)
      expect(options).toEqual(['athlete', 'giant'])
      game.answer(1, { values: [] })
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(20)
      expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['giant', 'land'])
    })
  })
})

describe("c47c-authored-creatures-activations-and-damage", () => {
  // C47C: authored creatures that trigger on activated abilities, damage, counters and the end step.
  const NAMES = ['Marisi, Breaker of the Coil', 'Gandalf, Party Guest', 'Baral, Chief of Compliance', 'Lightning Bolt', 'Divination', 'Herald of Anafenza', 'Ceaseless Searblades', 'Runic Armasaur', 'Crackdown Construct', 'Master of Barbs', 'Mindblade Render', 'Shalai and Hallar', 'Regna, the Redeemer',
    'Flamekin Brawler', 'Adarkar Sentinel', 'Blinkmoth Nexus', 'Shield of the Ages', 'Elvish Warrior', 'Battlegrowth', 'Shock', "Angel's Mercy", 'Grizzly Bears', 'Hill Giant', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const stats = (game: any, id: string, seat = 1) => { const v = game.view(game.onBattlefield(seat, id)); return [v.power, v.toughness] }
  const names = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)
  const activate = (game: any, id: string, answers: string[] = [], index = 0) => { const result: any = game.activate(id, { index }); expect(result.ok, result.error).toBe(true); drain(game, answers) }

  describe('Herald of Anafenza', () => {
    it('creates a Warrior when you activate its outlast ability, not for another permanent\'s ability', () => {
      const game = table(cards)
      game.put(1, 'Herald of Anafenza', 'herald')
      game.put(1, 'Blinkmoth Nexus', 'nexus')
      activate(game, 'nexus')
      expect(names(game, 1, 'Warrior').length).toBe(0)
      game.seats[0].manaCounters = { white: 3, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      activate(game, 'herald')
      expect(names(game, 1, 'Warrior').length).toBe(1)
      expect(game.onBattlefield(1, 'herald').plusOneCounters).toBe(1)
    })
  })

  describe('Ceaseless Searblades', () => {
    it('gets +1/+0 when you activate an ability of an Elemental, and not for another creature', () => {
      const game = table(cards)
      game.put(1, 'Ceaseless Searblades', 'searblades')
      game.put(1, 'Flamekin Brawler', 'brawler')
      game.put(1, 'Adarkar Sentinel', 'sentinel')
      activate(game, 'sentinel')
      expect(stats(game, 'searblades')[0]).toBe(base('Ceaseless Searblades'))
      activate(game, 'brawler')
      expect(stats(game, 'searblades')[0]).toBe(base('Ceaseless Searblades') + 1)
      activate(game, 'brawler')
      expect(stats(game, 'searblades')[0]).toBe(base('Ceaseless Searblades') + 2)
    })
  })

  describe('Runic Armasaur', () => {
    it('lets you draw when an opponent activates a non-mana ability of a creature or land, not for other permanents or your own', () => {
      const game = table(cards)
      game.put(2, 'Runic Armasaur', 'armasaur')
      game.put(1, 'Blinkmoth Nexus', 'nexus')
      game.put(1, 'Adarkar Sentinel', 'sentinel')
      // An artifact that is neither a creature nor a land: no trigger.
      game.put(1, 'Shield of the Ages', 'shield')
      activate(game, 'shield', ['yes'])
      expect(game.seats[1].handCards.length).toBe(0)
      activate(game, 'nexus', ['yes'])
      expect(game.seats[1].handCards.length).toBe(1)
      activate(game, 'sentinel', ['yes'])
      expect(game.seats[1].handCards.length).toBe(2)
      activate(game, 'sentinel', ['no'])
      expect(game.seats[1].handCards.length).toBe(2)
      const own = table(cards)
      own.put(1, 'Runic Armasaur', 'armasaur')
      own.put(1, 'Blinkmoth Nexus', 'nexus')
      activate(own, 'nexus', ['yes'])
      expect(own.seats[0].handCards.length).toBe(0)
    })
  })

  describe('Crackdown Construct', () => {
    it('gets +1/+1 when you activate a non-mana ability of an artifact or creature, not of a land', () => {
      const game = table(cards)
      game.put(1, 'Crackdown Construct', 'construct')
      game.put(1, 'Blinkmoth Nexus', 'nexus')
      game.put(1, 'Adarkar Sentinel', 'sentinel')
      activate(game, 'nexus')
      expect(stats(game, 'construct')).toEqual([base('Crackdown Construct'), base('Crackdown Construct', 'toughness')])
      activate(game, 'sentinel')
      expect(stats(game, 'construct')).toEqual([base('Crackdown Construct') + 1, base('Crackdown Construct', 'toughness') + 1])
      game.put(1, 'Shield of the Ages', 'shield')
      activate(game, 'shield')
      expect(stats(game, 'construct')).toEqual([base('Crackdown Construct') + 2, base('Crackdown Construct', 'toughness') + 2])
    })
  })

  describe('Master of Barbs', () => {
    it('gives creatures you control +1/+0 when an opponent is dealt noncombat damage, not combat damage, damage to a creature or to you', () => {
      const game = table(cards)
      game.put(1, 'Master of Barbs', 'barbs')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Shock', 'shock1', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      expect(game.cast(1, 'Shock', 'shock2', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(stats(game, 'bears')[0]).toBe(base('Grizzly Bears'))
      expect(game.cast(1, 'Shock', 'shock3', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(stats(game, 'bears')[0]).toBe(base('Grizzly Bears') + 1)
      expect(stats(game, 'barbs')[0]).toBe(base('Master of Barbs') + 1)
      const combat = table(cards)
      combat.put(1, 'Master of Barbs', 'barbs')
      combat.put(1, 'Grizzly Bears', 'bears')
      attack(combat, 'bears')
      finishBlocks(combat)
      dealCombatDamage(combat)
      drain(combat)
      expect(stats(combat, 'barbs')[0]).toBe(base('Master of Barbs'))
    })
  })

  describe('Mindblade Render', () => {
    it('draws a card and loses 1 life once when Warriors deal combat damage to opponents, not for other creatures', () => {
      const game = table(cards)
      game.put(1, 'Mindblade Render', 'render')
      game.put(1, 'Elvish Warrior', 'warrior')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'render', 'warrior', 'bears')
      finishBlocks(game)
      dealCombatDamage(game)
      expect(game.state.stack.length).toBe(1)
      drain(game)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(game.seats[0].lifeTotal).toBe(19)
      const other = table(cards)
      other.put(1, 'Mindblade Render', 'render')
      other.put(1, 'Grizzly Bears', 'bears')
      attack(other, 'bears')
      finishBlocks(other)
      dealCombatDamage(other)
      drain(other)
      expect(other.seats[0].handCards.length).toBe(0)
      const blocked = table(cards)
      blocked.put(1, 'Mindblade Render', 'render')
      blocked.put(2, 'Hill Giant', 'giant')
      attack(blocked, 'render')
      runTo(blocked, 'declareBlockers')
      block(blocked, 'giant', 'render')
      settleBlocks(blocked)
      dealCombatDamage(blocked)
      drain(blocked)
      expect(blocked.seats[0].handCards.length).toBe(0)
    })
  })

  describe('Shalai and Hallar', () => {
    it('deals damage equal to the +1/+1 counters put on a creature you control to target opponent, not for an opponent\'s creature', () => {
      const game = table(cards)
      game.put(1, 'Shalai and Hallar', 'shalai')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Battlegrowth', 'growth1', { targetCardId: 'bears' }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.cast(1, 'Battlegrowth', 'growth2', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
  })

  describe('Regna, the Redeemer', () => {
    it('creates two Warriors at the beginning of an end step if you gained life this turn, and none otherwise', () => {
      const game = table(cards)
      game.put(1, 'Regna, the Redeemer', 'regna')
      expect(game.cast(1, "Angel's Mercy", 'mercy').ok).toBe(true)
      drain(game)
      game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(game)
      expect(names(game, 1, 'Warrior').length).toBe(2)
      const none = table(cards)
      none.put(1, 'Regna, the Redeemer', 'regna')
      none.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
      drain(none)
      expect(names(none, 1, 'Warrior').length).toBe(0)
    })
  })

  describe('Marisi, Breaker of the Coil', () => {
    it('stops opponents casting spells during combat, but not before combat or its controller', () => {
      const game = table(cards)
      game.put(1, 'Marisi, Breaker of the Coil', 'marisi')
      game.state.step = 'declareAttackers'
      expect(game.cast(2, 'Shock', 'theirs', { targetSeatId: 1 }).ok).toBe(false)
      expect(game.cast(1, 'Shock', 'mine', { targetSeatId: 2 }).ok).toBe(true)
      game.state.step = 'precombatMain'
      expect(game.cast(2, 'Shock', 'theirs2', { targetSeatId: 1 }).ok).toBe(true)
    })

    it('goads each creature a player controls when a creature you control deals combat damage to them', () => {
      const game = table(cards)
      game.put(1, 'Marisi, Breaker of the Coil', 'marisi')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'wall')
      attack(game, 'bears')
      finishBlocks(game)
      dealCombatDamage(game)
      drain(game)
      expect(game.onBattlefield(2, 'giant').goadedBySeatIds).toEqual([1])
      expect(game.onBattlefield(2, 'wall').goadedBySeatIds).toEqual([1])
      expect(game.onBattlefield(1, 'bears').goadedBySeatIds ?? []).toEqual([])
      const blocked = table(cards)
      blocked.put(1, 'Marisi, Breaker of the Coil', 'marisi')
      blocked.put(1, 'Grizzly Bears', 'bears')
      blocked.put(2, 'Hill Giant', 'giant')
      attack(blocked, 'bears')
      runTo(blocked, 'declareBlockers')
      block(blocked, 'giant', 'bears')
      settleBlocks(blocked)
      dealCombatDamage(blocked)
      drain(blocked)
      expect(blocked.onBattlefield(2, 'giant').goadedBySeatIds ?? []).toEqual([])
    })
  })

  describe('Gandalf, Party Guest', () => {
    const offered = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? []).map((option: any) => option.id)
    const begin = (game: any) => { advance(game, 'precombatMain'); game.resolve() }
    it('offers instants and sorceries with mana value up to twice your legendary Wizards, and casts one for free', () => {
      const game = table(cards)
      game.put(1, 'Gandalf, Party Guest', 'gandalf')
      game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      game.put(1, 'Divination', 'divination', 'handCards')
      game.put(1, 'Grizzly Bears', 'bears', 'handCards')
      begin(game)
      expect(offered(game)).toEqual(['bolt'])
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const card = game.seats[0].handCards.find((item: any) => item.id === 'bolt')
      const cast: any = castSpellAnsweringOffers(game.seats, game.state, 1, 'bolt', getCardSpellDefinition(card), { targetSeatId: 2 }, [], { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      const more = table(cards)
      more.put(1, 'Gandalf, Party Guest', 'gandalf')
      more.put(1, 'Baral, Chief of Compliance', 'baral')
      more.put(1, 'Divination', 'divination', 'handCards')
      begin(more)
      expect(offered(more)).toEqual(['divination'])
    })

    it('offers nothing on an opponent\'s turn or with no legal spell in hand', () => {
      const game = table(cards)
      game.put(1, 'Gandalf, Party Guest', 'gandalf')
      game.put(1, 'Divination', 'divination', 'handCards')
      begin(game)
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      const theirs = table(cards)
      theirs.put(1, 'Gandalf, Party Guest', 'gandalf')
      theirs.put(1, 'Lightning Bolt', 'bolt', 'handCards')
      advance(theirs, 'precombatMain', 2)
      expect(theirs.state.stack.length).toBe(0)
    })
  })
})

describe("c47c-authored-creatures-steps-and-casts", () => {
  // C47C: authored creatures with cast, damage, life gain and attack triggers.
  const NAMES = ["Cosi's Trickster", "Joven's Ferrets", 'Sokka, Swordmaster', 'Ironsoul Enforcer', 'Soldier of Fortune', 'Bonesplitter', 'Bloodvial Purveyor', 'Syr Carah, the Bold', 'Amalia Benavides Aguirre', 'The Meep', "Angel's Mercy", 'Grizzly Bears', 'Hill Giant', 'Shock', 'Lightning Bolt', 'Island']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const base = (name: string, stat = 'power') => Number(cards.get(name)[stat])
  const stats = (game: any, id: string, seat = 1) => { const v = game.view(game.onBattlefield(seat, id)); return [v.power, v.toughness] }
  const names = (game: any, seat: number, name: string) => game.seats[seat - 1].battlefieldCards.filter((card: any) => card.name === name)

  describe('Bloodvial Purveyor', () => {
    it('gives an opponent a Blood token for each spell they cast, and pumps by the Blood tokens defending player controls when it attacks', () => {
      const game = table(cards)
      game.put(1, 'Bloodvial Purveyor', 'purveyor')
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Shock', 'shock1', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(game.cast(2, 'Shock', 'shock2', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(names(game, 2, 'Blood').length).toBe(2)
      expect(names(game, 1, 'Blood').length).toBe(0)
      game.state.activeSeatId = 1
      attack(game, 'purveyor')
      drain(game)
      expect(stats(game, 'purveyor')[0]).toBe(base('Bloodvial Purveyor') + 2)
    })

    it('makes no Blood token for its controller\'s own spell, and gets no bonus with no Blood tokens', () => {
      const game = table(cards)
      game.put(1, 'Bloodvial Purveyor', 'purveyor')
      expect(game.cast(1, 'Shock', 'shock', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(names(game, 1, 'Blood').length + names(game, 2, 'Blood').length).toBe(0)
      attack(game, 'purveyor')
      drain(game)
      expect(stats(game, 'purveyor')[0]).toBe(base('Bloodvial Purveyor'))
    })
  })

  describe('Syr Carah, the Bold', () => {
    it('exiles the top card to play when it or your instant or sorcery damages a player, not for damage to a creature or an opponent\'s spell', () => {
      const game = table(cards)
      game.put(1, 'Syr Carah, the Bold', 'carah')
      expect((game.activate('carah', { index: 0 }) as any).ok).toBe(false)
      const ping: any = activateLandAbility(game.seats, game.state, 1, 'carah', 0, undefined, undefined, 2)
      expect(ping.ok, ping.error).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(19)
      expect(game.seats[0].exileCards.length).toBe(1)
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 }).ok).toBe(true)
      drain(game)
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(game.seats[0].exileCards.length).toBe(2)
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Shock', 'shock', { targetCardId: 'giant' }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].exileCards.length).toBe(2)
      game.state.activeSeatId = 2
      expect(game.cast(2, 'Shock', 'theirs', { targetSeatId: 1 }).ok).toBe(true)
      drain(game)
      expect(game.seats[0].exileCards.length).toBe(2)
    })
  })

  describe('Amalia Benavides Aguirre', () => {
    // Gains 7 life with a spell: the spell resolves and Amalia's trigger goes on the stack.
    const lifegain = (game: any) => {
      expect(game.cast(1, "Angel's Mercy", 'mercy').ok).toBe(true)
      game.resolve()
    }
    it('explores when you gain life: a land goes to your hand, anything else gives it a +1/+1 counter', () => {
      const game = table(cards)
      game.put(1, 'Amalia Benavides Aguirre', 'amalia')
      lifegain(game)
      drain(game)
      expect(game.seats[0].lifeTotal).toBe(27)
      expect(game.seats[0].handCards.length).toBe(1)
      expect(stats(game, 'amalia')).toEqual([base('Amalia Benavides Aguirre'), base('Amalia Benavides Aguirre', 'toughness')])
      const spell = table(cards)
      spell.put(1, 'Amalia Benavides Aguirre', 'amalia')
      spell.seats[0].mainDeck = [{ ...structuredClone(cards.get('Hill Giant')), id: 'top', ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 }]
      lifegain(spell)
      spell.resolve()
      expect(spell.seats[0].pendingInspection).toBe('explore')
      expect(resolveInspection(spell.seats[0], ['top'], [0]).ok).toBe(true)
      delete spell.state.pendingInspectionSeatId
      drain(spell)
      expect(stats(spell, 'amalia')).toEqual([base('Amalia Benavides Aguirre') + 1, base('Amalia Benavides Aguirre', 'toughness') + 1])
        })

    it('destroys all other creatures when its power is exactly 20 after exploring, and not at 19', () => {
      const wipe = table(cards)
      wipe.put(1, 'Amalia Benavides Aguirre', 'amalia').plusOneCounters = 20 - base('Amalia Benavides Aguirre') - 1
      wipe.put(2, 'Hill Giant', 'giant')
      wipe.seats[0].mainDeck = [{ ...structuredClone(cards.get('Hill Giant')), id: 'top', ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 }]
      lifegain(wipe)
      wipe.resolve()
      expect(resolveInspection(wipe.seats[0], ['top'], [0]).ok).toBe(true)
      delete wipe.state.pendingInspectionSeatId
      drain(wipe)
      expect(stats(wipe, 'amalia')[0]).toBe(20)
      expect(wipe.ids(wipe.seats[1].battlefieldCards)).not.toContain('giant')
      expect(wipe.ids(wipe.seats[0].battlefieldCards)).toEqual(['amalia'])
      const short = table(cards)
      short.put(1, 'Amalia Benavides Aguirre', 'amalia').plusOneCounters = 20 - base('Amalia Benavides Aguirre') - 2
      short.put(2, 'Hill Giant', 'giant')
      short.seats[0].mainDeck = [{ ...structuredClone(cards.get('Hill Giant')), id: 'top', ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 }]
      lifegain(short)
      short.resolve()
      expect(resolveInspection(short.seats[0], ['top'], [0]).ok).toBe(true)
      delete short.state.pendingInspectionSeatId
      drain(short)
      expect(short.ids(short.seats[1].battlefieldCards)).toContain('giant')
    })
  })

  describe('The Meep', () => {
    it('may sacrifice another creature when it attacks to make your creatures X/X, X the sacrificed creature\'s mana value', () => {
      const game = table(cards)
      game.put(1, 'The Meep', 'meep')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'meep')
      drain(game, ['giant'])
      expect(game.ids(game.seats[0].graveyardCards)).toContain('giant')
      const mv = 4
      expect(stats(game, 'meep')).toEqual([mv, mv])
      expect(stats(game, 'bears')).toEqual([mv, mv])
    })

    it('does nothing when you sacrifice nothing', () => {
      const game = table(cards)
      game.put(1, 'The Meep', 'meep')
      game.put(1, 'Hill Giant', 'giant')
      attack(game, 'meep')
      expect(game.state.stack.length).toBe(1)
      game.resolve()
      game.answer(1, { values: [] })
      drain(game)
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('giant')
      expect(stats(game, 'meep')).toEqual([base('The Meep'), base('The Meep', 'toughness')])
    })
  })

  describe("Cosi's Trickster", () => {
    const shuffle = (game: any, targetSeatId: number) => {
      game.put(1, 'Soldier of Fortune', 'soldier')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'soldier', 0, undefined, undefined, targetSeatId)
      expect(activated.ok, activated.error).toBe(true)
      game.onBattlefield(1, 'soldier').enteredTurnNumber = 0
    }
    it('may put a +1/+1 counter on itself when an opponent shuffles their library, not when its controller does', () => {
      const game = table(cards)
      game.put(2, "Cosi's Trickster", 'trickster')
      shuffle(game, 1)
      drain(game, ['yes'])
      expect(stats(game, 'trickster', 2)).toEqual([base("Cosi's Trickster") + 1, base("Cosi's Trickster", 'toughness') + 1])
      const own = table(cards)
      own.put(2, "Cosi's Trickster", 'trickster')
      shuffle(own, 2)
      drain(own, ['yes'])
      expect(stats(own, 'trickster', 2)).toEqual([base("Cosi's Trickster"), base("Cosi's Trickster", 'toughness')])
      const declined = table(cards)
      declined.put(2, "Cosi's Trickster", 'trickster')
      shuffle(declined, 1)
      drain(declined, ['no'])
      expect(stats(declined, 'trickster', 2)[0]).toBe(base("Cosi's Trickster"))
    })
  })

  describe("Joven's Ferrets", () => {
    const blockedBy = (game: any, blockers: [string, string][]) => {
      attack(game, 'ferrets')
      drain(game)
      runTo(game, 'declareBlockers')
      for (const [blocker, attacker] of blockers) block(game, blocker, attacker)
      settleBlocks(game)
    }
    it('gets +0/+2 when it attacks, and at end of combat taps the creatures that blocked it so they stay tapped through their next untap step', () => {
      const game = table(cards)
      game.put(1, "Joven's Ferrets", 'ferrets')
      game.put(2, 'Grizzly Bears', 'blocker')
      game.put(2, 'Hill Giant', 'bystander')
      // The Ferrets survive the 2 damage of the blocking Bears (toughness 1 + 2).
      blockedBy(game, [['blocker', 'ferrets']])
      expect(stats(game, 'ferrets')).toEqual([base("Joven's Ferrets"), base("Joven's Ferrets", 'toughness') + 2])
      settleToEndOfCombat(game)
      expect(game.onBattlefield(2, 'blocker').rotation).toBe(90)
      expect(game.onBattlefield(2, 'bystander').rotation).toBe(0)
      game.state.activeSeatId = 1
      game.state.step = 'end'
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const next: any = advanceTurnWithCombat(game.seats, game.state)
      expect(next.activeSeatId).toBe(2)
      expect(game.onBattlefield(2, 'blocker').rotation).toBe(90)
    })

    it('taps nothing when it is not blocked', () => {
      const game = table(cards)
      game.put(1, "Joven's Ferrets", 'ferrets')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'ferrets')
      finishBlocks(game)
      settleToEndOfCombat(game)
      expect(game.onBattlefield(2, 'giant').rotation).toBe(0)
    })
  })

  describe('Sokka, Swordmaster', () => {
    const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    it('makes Equipment spells cost {1} less for each Ally you control, and no other spell', () => {
      const game = table(cards)
      game.put(1, 'Sokka, Swordmaster', 'sokka')
      game.seats[0].manaCounters = { ...none }
      expect(game.cast(1, 'Bonesplitter', 'sword').ok).toBe(true)
      const bears = table(cards)
      bears.put(1, 'Sokka, Swordmaster', 'sokka')
      bears.seats[0].manaCounters = { ...none, green: 1 }
      expect(bears.cast(1, 'Grizzly Bears', 'bears').ok).toBe(false)
      const without = table(cards)
      without.seats[0].manaCounters = { ...none }
      expect(without.cast(1, 'Bonesplitter', 'sword').ok).toBe(false)
    })

    it('attaches up to one target Equipment you control to itself at the beginning of combat on your turn', () => {
      const game = table(cards)
      game.put(1, 'Sokka, Swordmaster', 'sokka')
      game.put(1, 'Bonesplitter', 'sword')
      advance(game, 'precombatMain')
      drain(game, ['sword'])
      expect(game.onBattlefield(1, 'sword').attachedToCardId).toBe('sokka')
      const none2 = table(cards)
      none2.put(1, 'Sokka, Swordmaster', 'sokka')
      none2.put(1, 'Bonesplitter', 'sword')
      advance(none2, 'precombatMain')
      none2.answer(1, { values: [] })
      drain(none2)
      expect(none2.onBattlefield(1, 'sword').attachedToCardId).toBeFalsy()
      const theirs = table(cards)
      theirs.put(1, 'Sokka, Swordmaster', 'sokka')
      theirs.put(1, 'Bonesplitter', 'sword')
      advance(theirs, 'precombatMain', 2)
      drain(theirs)
      expect(theirs.onBattlefield(1, 'sword').attachedToCardId).toBeFalsy()
    })
  })

  describe('Ironsoul Enforcer', () => {
    it('returns an artifact card from your graveyard when it or a commander you control attacks alone, not when another creature does or it attacks with others', () => {
      const game = table(cards)
      game.put(1, 'Ironsoul Enforcer', 'enforcer')
      game.put(1, 'Bonesplitter', 'sword', 'graveyardCards')
      attack(game, 'enforcer')
      drain(game, ['sword'])
      expect(game.ids(game.seats[0].battlefieldCards)).toContain('sword')
      const commander = table(cards)
      commander.put(1, 'Ironsoul Enforcer', 'enforcer')
      commander.seats[0].commanderCard = commander.put(1, 'Grizzly Bears', 'cmdr')
      commander.put(1, 'Bonesplitter', 'sword', 'graveyardCards')
      attack(commander, 'cmdr')
      drain(commander, ['sword'])
      expect(commander.ids(commander.seats[0].battlefieldCards)).toContain('sword')
      const other = table(cards)
      other.put(1, 'Ironsoul Enforcer', 'enforcer')
      other.put(1, 'Grizzly Bears', 'bears')
      other.put(1, 'Bonesplitter', 'sword', 'graveyardCards')
      attack(other, 'bears')
      drain(other)
      expect(other.ids(other.seats[0].graveyardCards)).toContain('sword')
      const together = table(cards)
      together.put(1, 'Ironsoul Enforcer', 'enforcer')
      together.put(1, 'Grizzly Bears', 'bears')
      together.put(1, 'Bonesplitter', 'sword', 'graveyardCards')
      attack(together, 'enforcer', 'bears')
      drain(together)
      expect(together.ids(together.seats[0].graveyardCards)).toContain('sword')
    })
  })
})
