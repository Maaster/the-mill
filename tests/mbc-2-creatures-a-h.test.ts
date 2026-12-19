import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { getExtendedGoadingSeatIds } from '../server/engine/combat-restrictions.mjs'
import {
  activateKeywordAbility,
  castSpell,
  playBasicLand,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const MBC_BATCH_2_NAMES = [
  'Autumn Willow, Harmony',
  'Balefang the Unslayable',
  "Boss Uramon, Shadow's Reach",
  'Chief Magistrate of Mercadia',
  'Chira, All In',
  'Davvol, Evincar of Rath',
  "Dragon's Smile",
  'Ekthi, Contaminator Priest',
  'Elda, Conjurer of Spectacle',
  'Flitwing, Lyev Detective',
  'Glava, Five-Advents Mage',
  'Grakk the Pacifist',
  'Grandmother Goby',
  'Gustha Ebbasdotter',
  'Homer, the Hermit',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Hill Giant',
  'Serra Angel',
  'Archon of Justice',
  'Forest',
  'Island',
  'Mountain',
  'Llanowar Elves',
  'Shock',
  'Revitalize',
  'Divination',
  'Opt',
  'Sol Ring',
  'Isamaru, Hound of Konda',
  'Mistblade Shinobi',
  'Hymn to Tourach',
  'Short Sword',
  'Phyrexian Rager',
  'Raise the Alarm',
  'Endless One',
  'Anthroplasm',
  'Blaze',
  'Pacifism',
  "Tormod's Crypt",
  'Supreme Verdict',
  'Sigiled Starfish',
  'Cryptic Trilobite',
  'Hedron Crab',
  'Mind Rot',
  'Gamble',
  'Raging Goblin',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...MBC_BATCH_2_NAMES, ...SUPPORT_NAMES])
})

function putLibraryCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.mainDeck.push(card)
  seat.deckCount = seat.mainDeck.length
  return card
}

function putHandCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  return card
}

function zeroMana(game: any, seatId: number) {
  const pool = game.seats[seatId - 1].manaCounters
  for (const k of Object.keys(pool)) pool[k] = 0
}

describe('MBC Batch 2 — Creatures & Vehicle A–H (15 cards)', () => {
  it('1. Autumn Willow, Harmony: Hexproof, ETB 1/1 green Forest Dryad (summoning sickness), and +G when tapping a land creature for mana only', () => {
    const game = familyTable(cards) as any
    game.enter('Autumn Willow, Harmony', 'willow', 1)
    game.drain()

    // Hexproof: opponent cannot target Willow with Shock.
    const shockTarget = game.cast('Shock', { targetCardId: 'willow' }, {}, 2)
    expect(shockTarget.ok).toBe(false)

    // ETB created 1/1 green Forest Dryad land creature token.
    const dryads = game.tokens(1, 'Forest Dryad')
    expect(dryads).toHaveLength(1)
    const dryad = dryads[0]
    expect(game.view(dryad).typeLine).toContain('Land')
    expect(game.view(dryad).typeLine).toContain('Creature')
    expect(game.view(dryad).typeLine).toContain('Forest')
    expect(game.view(dryad).power).toBe(1)
    expect(game.view(dryad).toughness).toBe(1)

    // Summoning sickness prevents Forest Dryad from attacking on entry turn.
    game.step('beginningOfCombat', 1)
    const sickAtk: any = declareAttacker(game.seats, game.state, 1, dryad.id, 2)
    expect(sickAtk.ok).toBe(false)

    // On a later turn (no summoning sickness), tapping Forest Dryad produces {G}{G} (+1 additional {G}).
    dryad.enteredTurnNumber = game.state.turnNumber - 1
    zeroMana(game, 1)
    game.state.prioritySeatId = 1
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const dryadTap = tapBasicLandForMana(game.seats, game.state, 1, dryad.id) as any
    expect(dryadTap.ok, dryadTap.error).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(2)

    // Negative 1: regular noncreature Forest produces only {G}.
    const forest = game.put(1, 'Forest', 'plain-forest')
    forest.enteredTurnNumber = game.state.turnNumber - 1
    zeroMana(game, 1)
    const forestTap = tapBasicLandForMana(game.seats, game.state, 1, 'plain-forest') as any
    expect(forestTap.ok, forestTap.error).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(1)

    // Negative 2: nonland mana creature (Llanowar Elves) produces only {G} (game.activate refills pool to 20 -> 21, not 22).
    const elf = game.put(1, 'Llanowar Elves', 'elf')
    elf.enteredTurnNumber = game.state.turnNumber - 1
    const elfTap = game.activate('elf')
    expect(elfTap.ok, elfTap.error).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(21)
  })

  it('2. Balefang the Unslayable: cant gain life, protection from Angels & Archons, ETB tapped goaded-for-game Baneslayer Angel token for opponent', () => {
    const game = familyTable(cards) as any
    game.enter('Balefang the Unslayable', 'balefang', 1)
    game.drain() // auto-selects only opponent (seat 2)

    // Opponent created a tapped 5/5 Baneslayer Angel token with {3}{W}{W}, flying, first strike, lifelink, protection from Demons & Dragons.
    const angels = game.tokens(2, 'Baneslayer Angel')
    expect(angels).toHaveLength(1)
    const angel = angels[0]
    expect(angel.rotation).toBe(90)
    expect(angel.mana_cost).toBe('{3}{W}{W}')
    expect(angel.cmc).toBe(5)
    const angelView = game.view(angel)
    expect(angelView.power).toBe(5)
    expect(angelView.toughness).toBe(5)
    expect(angelView.keywords).toEqual(
      expect.arrayContaining(['Flying', 'First strike', 'Lifelink', 'Protection from Demons and from Dragons']),
    )

    // Token is goaded for the rest of the game (persists even after advancing turns).
    expect(angel.goadedForeverBySeatIds).toContain(1)
    expect(getExtendedGoadingSeatIds(angel, game.seats, game.state)).toContain(1)
    game.step('cleanup', 1)
    game.step('cleanup', 2)
    expect(getExtendedGoadingSeatIds(angel, game.seats, game.state)).toContain(1)

    // Players can't gain life (both seat 1 and seat 2): Revitalize gains 0 life for either player.
    const life1Before = game.seats[0].lifeTotal
    const life2Before = game.seats[1].lifeTotal
    game.run('Revitalize')
    expect(game.seats[0].lifeTotal).toBe(life1Before)
    const oppRev = game.cast('Revitalize', {}, {}, 2)
    expect(oppRev.ok, oppRev.error).toBe(true)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(life2Before)

    // Protection from Angels and Archons: Serra Angel and Archon of Justice cannot block Balefang.
    const serra = game.put(2, 'Serra Angel', 'serra')
    const archon = game.put(2, 'Archon of Justice', 'archon')
    const balefang = game.find('balefang')
    balefang.enteredTurnNumber = game.state.turnNumber - 1
    serra.enteredTurnNumber = game.state.turnNumber - 1
    archon.enteredTurnNumber = game.state.turnNumber - 1
    game.attack('balefang')
    game.state.step = 'declareBlockers'
    game.state.prioritySeatId = 2
    const blockByAngel: any = declareBlocker(game.seats, game.state, 2, 'serra', 'balefang')
    expect(blockByAngel.ok).toBe(false)
    const blockByArchon: any = declareBlocker(game.seats, game.state, 2, 'archon', 'balefang')
    expect(blockByArchon.ok).toBe(false)

    // Baneslayer Angel has protection from Demons and Dragons: Balefang (Demon Dragon) cannot block it.
    angel.rotation = 0
    angel.enteredTurnNumber = game.state.turnNumber - 1
    balefang.rotation = 0
    game.state.attackers = []
    game.state.blockers = []
    game.attackAs(2, angel.id)
    game.state.step = 'declareBlockers'
    game.state.prioritySeatId = 1
    const blockByBalefang: any = declareBlocker(game.seats, game.state, 1, 'balefang', angel.id)
    expect(blockByBalefang.ok).toBe(false)
  })

  it("3. Boss Uramon, Shadow's Reach: Shadow, attacking Ninjas/Rogues have deathtouch, and batch combat damage creates one 1/1 black Rat Rogue token", () => {
    const game = familyTable(cards) as any
    const uramon = game.put(1, "Boss Uramon, Shadow's Reach", 'uramon')
    const ninja = game.put(1, 'Mistblade Shinobi', 'ninja')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

    // Not attacking yet -> Uramon and Ninja do NOT have Deathtouch.
    expect(game.view(uramon).keywords).not.toContain('Deathtouch')
    expect(game.view(ninja).keywords).not.toContain('Deathtouch')

    // Declare Uramon (Rogue), Ninja, and Bear attacking.
    game.attack('uramon', 'ninja', 'bear')
    expect(game.view(uramon).keywords).toContain('Deathtouch')
    expect(game.view(ninja).keywords).toContain('Deathtouch')
    expect(game.view(bear).keywords).not.toContain('Deathtouch')

    // Shadow: non-shadow oppBear cannot block Uramon.
    game.state.step = 'declareBlockers'
    game.state.prioritySeatId = 2
    const blocked: any = declareBlocker(game.seats, game.state, 2, 'opp-bear', 'uramon')
    expect(blocked.ok).toBe(false)

    // Both Uramon (Rogue) and Shinobi (Ninja) deal combat damage to seat 2 -> oncePerBatch creates ONE 1/1 black Rat Rogue token!
    game.dealCombatDamage()
    game.drain()
    const rats = game.tokens(1, 'Rat Rogue')
    expect(rats).toHaveLength(1)
    expect(game.view(rats[0]).power).toBe(1)
    expect(game.view(rats[0]).toughness).toBe(1)
    expect(game.view(rats[0]).colors).toEqual(['B'])

    // Negative: only Grizzly Bears (non-Ninja/non-Rogue) dealing combat damage does NOT create a Rat Rogue.
    bear.rotation = 0
    game.endTurn()
    game.endTurn()
    game.attack('bear')
    game.dealCombatDamage()
    game.drain()
    expect(game.tokens(1, 'Rat Rogue')).toHaveLength(1)
  })

  it('4. Chief Magistrate of Mercadia: ETB becomes monarch; upkeep creates 2/1 hasty Goblin and copies all creature tokens only if monarch', () => {
    const game = familyTable(cards) as any
    game.enter('Chief Magistrate of Mercadia', 'magistrate', 1)
    game.drain()
    expect(game.state.monarchSeatId).toBe(1)

    // Put an existing 1/1 Soldier creature token and a noncreature Treasure token under seat 1's control.
    game.seats[0].battlefieldCards.push(
      {
        id: 'existing-soldier',
        name: 'Soldier',
        type_line: 'Token Creature — Soldier',
        power: '1',
        toughness: '1',
        colors: ['W'],
        keywords: [],
        isToken: true,
        ownerSeatId: 1,
      },
      {
        id: 'existing-treasure',
        name: 'Treasure',
        type_line: 'Token Artifact — Treasure',
        colors: [],
        keywords: [],
        oracle_text: '{T}, Sacrifice this token: Add one mana of any color.',
        isToken: true,
        ownerSeatId: 1,
      },
    )
    game.seats[0].battlefieldCount = game.seats[0].battlefieldCards.length

    // Upkeep while monarch: creates 2/1 red Goblin with haste, then copies each creature token once (1 Soldier -> 2, 1 Goblin -> 2; Treasure stays 1).
    game.step('untap', 1)
    game.drain()
    const goblins = game.tokens(1, 'Goblin')
    expect(goblins).toHaveLength(2)
    expect(game.view(goblins[0]).power).toBe(2)
    expect(game.view(goblins[0]).toughness).toBe(1)
    expect(game.view(goblins[0]).keywords).toContain('Haste')
    expect(game.tokens(1, 'Soldier')).toHaveLength(2)
    expect(game.tokens(1, 'Treasure')).toHaveLength(1) // noncreature token not copied

    // Upkeep while NOT monarch: creates 1 new Goblin (total 3), does NOT copy any tokens (Soldier stays 2).
    game.state.monarchSeatId = 2
    game.step('untap', 1)
    game.drain()
    expect(game.tokens(1, 'Goblin')).toHaveLength(3)
    expect(game.tokens(1, 'Soldier')).toHaveLength(2)
  })

  it('5. Chira, All In: triggers on random discard, coin flip, die roll, random target, and random mode (once per batch) -> +1/+1 counter and tapped Treasure; ignores non-random discard and opponent actions', () => {
    const game = familyTable(cards) as any
    const chira = game.put(1, 'Chira, All In', 'chira')

    // 1. Discard two cards at random (Hymn to Tourach cast by seat 2 targeting seat 1) -> once per batch!
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.state.step = 'precombatMain'
    putHandCard(game, 1, 'Forest', 'h1')
    putHandCard(game, 1, 'Island', 'h2')
    putHandCard(game, 1, 'Mountain', 'h3')
    const hymn = game.cast('Hymn to Tourach', { targetSeatId: 1 }, {}, 2)
    expect(hymn.ok, hymn.error).toBe(true)
    game.trigger(hymn.events ?? [])
    game.drain()
    expect(chira.plusOneCounters).toBe(1)
    expect(game.tokens(1, 'Treasure')).toHaveLength(1)
    expect(game.tokens(1, 'Treasure')[0].rotation).toBe(90) // tapped

    // 2. Flip a coin (seat 1).
    game.trigger([{ type: 'coin-flipped', seatId: 1, won: false }])
    game.drain()
    expect(chira.plusOneCounters).toBe(2)
    expect(game.tokens(1, 'Treasure')).toHaveLength(2)

    // 3. Roll a die (seat 1).
    game.trigger([{ type: 'dice-rolled', seatId: 1, results: [4, 6] }])
    game.drain()
    expect(chira.plusOneCounters).toBe(3)
    expect(game.tokens(1, 'Treasure')).toHaveLength(3)

    // 4. Select a target at random (seat 1).
    game.trigger([{ type: 'random-target-selected', seatId: 1, cardId: 'src' }])
    game.drain()
    expect(chira.plusOneCounters).toBe(4)
    expect(game.tokens(1, 'Treasure')).toHaveLength(4)

    // 5. Choose a mode at random (seat 1).
    game.trigger([{ type: 'mode-chosen-at-random', seatId: 1, cardId: 'src' }])
    game.drain()
    expect(chira.plusOneCounters).toBe(5)
    expect(game.tokens(1, 'Treasure')).toHaveLength(5)

    // Negative 1: non-random discard (Mind Rot) does NOT trigger Chira.
    putHandCard(game, 1, 'Forest', 'h4')
    putHandCard(game, 1, 'Island', 'h5')
    const mindRot = game.cast('Mind Rot', { targetSeatId: 1 }, {}, 2)
    expect(mindRot.ok, mindRot.error).toBe(true)
    game.trigger(mindRot.events ?? [])
    game.drain(['h4', 'h5'])
    expect(chira.plusOneCounters).toBe(5)

    // Negative 2: opponent flipping a coin or rolling a die does NOT trigger Chira.
    game.trigger([
      { type: 'coin-flipped', seatId: 2, won: true },
      { type: 'dice-rolled', seatId: 2, results: [6] },
    ])
    expect(game.stacked('chira')).toBe(0)
  })

  it('6. Davvol, Evincar of Rath: entering self does not trigger; another creature you control entering loses 1 life and adds {B}; ignores opponent creatures and noncreatures', () => {
    const game = familyTable(cards) as any
    const life0 = game.seats[0].lifeTotal
    zeroMana(game, 1)

    // Entering self does NOT trigger Davvol.
    game.enter('Davvol, Evincar of Rath', 'davvol', 1)
    expect(game.stacked('davvol')).toBe(0)
    expect(game.seats[0].lifeTotal).toBe(life0)
    expect(game.seats[0].manaCounters.black).toBe(0)

    // Another creature you control enters -> lose 1 life, add {B}.
    game.enter('Grizzly Bears', 'bear-1', 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(life0 - 1)
    expect(game.seats[0].manaCounters.black).toBe(1)

    // Negative 1: opponent's creature entering does NOT trigger.
    game.enter('Grizzly Bears', 'opp-bear', 2)
    expect(game.stacked('davvol')).toBe(0)

    // Negative 2: noncreature permanent you control entering does NOT trigger.
    game.enter('Sol Ring', 'sol', 1)
    expect(game.stacked('davvol')).toBe(0)
    expect(game.seats[0].lifeTotal).toBe(life0 - 1)
    expect(game.seats[0].manaCounters.black).toBe(1)
  })

  it("7. Dragon's Smile: Crew 3 animates to 4/5 Flying, combat damage exiles that many opponent top cards to play this turn, and static pays {0} once per your turn from exile", () => {
    const game = familyTable(cards) as any
    const smile = game.put(1, "Dragon's Smile", 'smile')
    const bear = game.put(1, 'Grizzly Bears', 'bear') // 2/2 (< 3)
    const giant = game.put(1, 'Hill Giant', 'giant') // 3/3 (>= 3)
    smile.enteredTurnNumber = game.state.turnNumber - 1

    // Starts as noncreature Artifact.
    expect(game.view(smile).typeLine).not.toContain('Creature')

    // Crew 3 with power 2 fails.
    const crewFail: any = activateKeywordAbility(
      game.seats, game.state, 1, 'smile', 'crew', undefined, getBattlefieldTriggeredAbilities as any, ['bear'],
    )
    expect(crewFail.ok).toBe(false)

    // Crew 3 with Hill Giant (power 3) succeeds -> 4/5 Artifact Creature with Flying.
    const crewOk: any = activateKeywordAbility(
      game.seats, game.state, 1, 'smile', 'crew', undefined, getBattlefieldTriggeredAbilities as any, ['giant'],
    )
    expect(crewOk.ok, crewOk.error).toBe(true)
    game.drain()
    expect(game.view(smile).typeLine).toContain('Creature')
    expect(game.view(smile).power).toBe(4)
    expect(game.view(smile).toughness).toBe(5)
    expect(game.view(smile).keywords).toContain('Flying')

    // Put 5 cards on opponent's library (top 4 will be exiled when Smile deals 4 combat damage).
    putLibraryCard(game, 2, 'Island', 'opp-bottom')
    putLibraryCard(game, 2, 'Forest', 'ex-land')
    putLibraryCard(game, 2, 'Divination', 'ex-spell-2')
    putLibraryCard(game, 2, 'Grizzly Bears', 'ex-spell-1')
    putLibraryCard(game, 2, 'Opt', 'ex-instant')

    game.attack('smile')
    game.dealCombatDamage()
    game.drain()

    // Opponent exiled 4 cards (top 4, held in seat 1's exile with landImpulsePermission), leaving opp-bottom in library.
    expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['ex-land', 'ex-spell-2', 'ex-spell-1', 'ex-instant']))
    expect(game.zone(2, 'mainDeck')).toContain('opp-bottom')

    // Controller can play an exiled land this turn.
    game.state.step = 'postcombatMain'
    game.state.prioritySeatId = 1
    const landPlay: any = playBasicLand(game.seats, game.state, 1, 'ex-land', { sourceZone: 'landImpulse' } as any)
    expect(landPlay.ok, landPlay.error).toBe(true)

    // Controller can cast the FIRST spell from exile on their turn for {0} (empty mana pool!).
    zeroMana(game, 1)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const exBear = game.seats[0].exileCards.find((c: any) => c.id === 'ex-spell-1')
    const freeCast: any = castSpell(
      game.seats, game.state, 1, 'ex-spell-1', getCardSpellDefinition(exBear),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' } as any,
    )
    expect(freeCast.ok, freeCast.error).toBe(true)
    game.drain()
    expect(game.find('ex-spell-1')).toBeDefined()

    // SECOND spell from exile on the SAME turn CANNOT be cast for free (empty mana pool fails).
    zeroMana(game, 1)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const exDiv = game.seats[0].exileCards.find((c: any) => c.id === 'ex-spell-2')
    const secondFreeCast: any = castSpell(
      game.seats, game.state, 1, 'ex-spell-2', getCardSpellDefinition(exDiv),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' } as any,
    )
    expect(secondFreeCast.ok).toBe(false)

    // On OPPONENT'S turn (yourTurnOnly: true), casting an instant from exile with empty mana pool fails!
    game.step('cleanup', 1) // now seat 2's turn
    const exOpt = putHandCard(game, 1, 'Opt', 'opp-turn-opt')
    // Move to exile with a play permission for seat 1 so we test Dragon's Smile's yourTurnOnly check cleanly.
    game.seats[0].handCards.pop()
    game.seats[0].handCount = game.seats[0].handCards.length
    exOpt.landImpulsePermission = {
      controllerSeatId: 1,
      kind: 'play',
      duration: 'game',
      grantedAtTurnNumber: game.state.turnNumber,
    }
    game.seats[0].exileCards.push(exOpt)
    game.seats[0].exileCount = game.seats[0].exileCards.length
    zeroMana(game, 1)
    game.state.prioritySeatId = 1
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const oppTurnCast: any = castSpell(
      game.seats, game.state, 1, 'opp-turn-opt', getCardSpellDefinition(exOpt),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' } as any,
    )
    expect(oppTurnCast.ok).toBe(false)
  })

  it('8. Ekthi, Contaminator Priest: buffs other Phyrexians you control (+1/+1) and gives your Equipment living weapon', () => {
    const game = familyTable(cards) as any
    const ekthi = game.put(1, 'Ekthi, Contaminator Priest', 'ekthi')
    const rager = game.put(1, 'Phyrexian Rager', 'rager') // 2/2 Phyrexian
    const bear = game.put(1, 'Grizzly Bears', 'bear') // 2/2 non-Phyrexian
    const oppRager = game.put(2, 'Phyrexian Rager', 'opp-rager')

    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(ekthi).power).toBe(3) // does not buff self
    expect(game.view(ekthi).toughness).toBe(3)
    expect(game.view(rager).power).toBe(3) // +1/+1
    expect(game.view(rager).toughness).toBe(3)
    expect(game.view(bear).power).toBe(2) // unchanged
    expect(game.view(oppRager).power).toBe(2) // opponent's Phyrexian unchanged

    // Your Equipment enters -> Living weapon triggers -> creates 0/0 black Phyrexian Germ, attaches Short Sword (+1/+1), plus Ekthi (+1/+1) = 2/2!
    const sword = game.enter('Short Sword', 'sword', 1)
    game.drain()
    const germs = game.tokens(1, 'Phyrexian Germ')
    expect(germs).toHaveLength(1)
    expect(sword.attachedToCardId).toBe(germs[0].id)
    expect(game.view(germs[0]).power).toBe(2)
    expect(game.view(germs[0]).toughness).toBe(2)

    // Negative: opponent's Equipment entering does NOT get living weapon from Ekthi.
    game.enter('Short Sword', 'opp-sword', 2)
    game.drain()
    expect(game.tokens(2, 'Phyrexian Germ')).toHaveLength(0)
  })

  it('9. Elda, Conjurer of Spectacle: grants Demonstrate to first nonlegendary creature spell each turn (ignoring legendary creatures and second nonlegendary)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Elda, Conjurer of Spectacle', 'elda')

    // Legendary creature first: does NOT get Demonstrate and does NOT consume the nonlegendary slot.
    game.run('Isamaru, Hound of Konda')
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Isamaru, Hound of Konda')).toHaveLength(1)
    expect(game.seats[1].battlefieldCards.filter((c: any) => c.name === 'Isamaru, Hound of Konda')).toHaveLength(0)

    // First nonlegendary creature spell (Grizzly Bears): gets Demonstrate! Choose 'yes' (and opponent seat 2 auto-selected).
    const firstBear = game.cast('Grizzly Bears', {}, {}, 1)
    expect(firstBear.ok, firstBear.error).toBe(true)
    game.trigger(firstBear.events ?? [])
    game.drain(['yes'])
    // Seat 1 gets original + token copy (2 Grizzly Bears); opponent seat 2 gets 1 token copy!
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')).toHaveLength(2)
    expect(game.seats[1].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')).toHaveLength(1)

    // Second nonlegendary creature spell on the SAME turn: does NOT get Demonstrate.
    const secondBear = game.castRaw(1, 'Grizzly Bears', 'second-bear-spell', {}, {})
    expect(secondBear.ok, secondBear.error).toBe(true)
    game.trigger(secondBear.events ?? [])
    game.drain() // no Demonstrate choice should be prompted
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')).toHaveLength(3)
    expect(game.seats[1].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')).toHaveLength(1)
  })

  it('10. Flitwing, Lyev Detective: Flying, optional Clue replacement for your token creation, ignored for opponents', () => {
    const game = familyTable(cards) as any
    const flitwing = game.put(1, 'Flitwing, Lyev Detective', 'flitwing')
    expect(game.view(flitwing).keywords).toContain('Flying')

    // Cast Raise the Alarm (creates two 1/1 Soldiers) -> choose 'token:0' (Clues instead).
    game.run('Raise the Alarm', {}, {}, ['token:0'])
    expect(game.tokens(1, 'Clue')).toHaveLength(2)
    expect(game.tokens(1, 'Soldier')).toHaveLength(0)

    // Cast Raise the Alarm again -> choose 'keep' (keep Soldiers).
    const r2 = game.castRaw(1, 'Raise the Alarm', 'rta-2', {}, {})
    expect(r2.ok, r2.error).toBe(true)
    game.trigger(r2.events ?? [])
    game.drain(['keep'])
    expect(game.tokens(1, 'Clue')).toHaveLength(2)
    expect(game.tokens(1, 'Soldier')).toHaveLength(2)

    // Negative: opponent casting Raise the Alarm is NOT replaced by Flitwing.
    const oppRta = game.castRaw(2, 'Raise the Alarm', 'opp-rta', {}, {})
    expect(oppRta.ok, oppRta.error).toBe(true)
    game.trigger(oppRta.events ?? [])
    game.drain()
    expect(game.tokens(2, 'Soldier')).toHaveLength(2)
    expect(game.tokens(2, 'Clue')).toHaveLength(0)
  })

  it('11. Glava, Five-Advents Mage: sets X to 5 on permanent X-spell or non-mana X-ability, sharing once-per-turn limit across both, ignoring instant/sorcery X-spells', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Glava, Five-Advents Mage', 'glava')
    const anthro = game.put(1, 'Anthroplasm', 'anthro') // {X}, {T}: Remove all +1/+1 counters and put X +1/+1 counters on it
    anthro.plusOneCounters = 2

    // Negative: sorcery with {X} (Blaze) does NOT trigger Glava.
    const blaze = game.cast('Blaze', { targetSeatId: 2 }, { xValue: 1 }, 1)
    expect(blaze.ok, blaze.error).toBe(true)
    game.trigger(blaze.events ?? [])
    expect(game.stacked('glava')).toBe(0)
    game.drain()

    // Cast permanent spell Endless One with X=1 -> Glava triggers -> DECLINE ('no') -> enters with 1 counter (and does NOT consume once-per-turn!).
    const e1 = game.castRaw(1, 'Endless One', 'endless-1', {}, { xValue: 1 })
    expect(e1.ok, e1.error).toBe(true)
    game.trigger(e1.events ?? [])
    expect(game.stacked('glava')).toBe(1)
    game.drain(['no'])
    expect(game.find('endless-1')?.plusOneCounters).toBe(1)

    // Still same turn: activate Anthroplasm's non-mana X ability with X=1 -> Glava triggers -> ACCEPT ('yes') -> X becomes 5 -> 5 +1/+1 counters!
    anthro.enteredTurnNumber = game.state.turnNumber - 1
    const act1 = game.activate('anthro', { index: 0, xValue: 1 })
    expect(act1.ok, act1.error).toBe(true)
    game.trigger(act1.events ?? [])
    expect(game.stacked('glava')).toBe(1)
    game.drain(['yes'])
    expect(anthro.plusOneCounters).toBe(5)

    // Still same turn: cast another Endless One with X=1 -> once-per-turn ALREADY USED on ability -> stays X=1 (no prompt)!
    const e2 = game.castRaw(1, 'Endless One', 'endless-2', {}, { xValue: 1 })
    expect(e2.ok, e2.error).toBe(true)
    game.trigger(e2.events ?? [])
    game.drain() // no answer needed; auto-declined because resolvedLimitTurnNumber === turnNumber
    expect(game.find('endless-2')?.plusOneCounters).toBe(1)

    // Next turn: cast Endless One with X=1 -> ACCEPT ('yes') -> X becomes 5 -> enters with 5 +1/+1 counters!
    game.step('cleanup', 1)
    game.step('cleanup', 2)
    game.state.step = 'precombatMain'
    game.mana()
    const e3 = game.castRaw(1, 'Endless One', 'endless-3', {}, { xValue: 1 })
    expect(e3.ok, e3.error).toBe(true)
    game.trigger(e3.events ?? [])
    game.drain(['yes'])
    expect(game.find('endless-3')?.plusOneCounters).toBe(5)
  })

  it("12. Grakk the Pacifist: can't attack or block; draws once per turn when casting an Aura targeting an opponent's creature (not your own)", () => {
    const game = familyTable(cards) as any
    const grakk = game.put(1, 'Grakk the Pacifist', 'grakk')
    const ownBear = game.put(1, 'Grizzly Bears', 'own-bear')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    grakk.enteredTurnNumber = game.state.turnNumber - 1
    oppBear.enteredTurnNumber = game.state.turnNumber - 1

    // Can't attack.
    game.state.step = 'declareAttackers'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const atk: any = declareAttacker(game.seats, game.state, 1, 'grakk', 2)
    expect(atk.ok).toBe(false)

    // Can't block.
    game.attackAs(2, 'opp-bear')
    game.state.step = 'declareBlockers'
    game.state.prioritySeatId = 1
    const blk: any = declareBlocker(game.seats, game.state, 1, 'grakk', 'opp-bear')
    expect(blk.ok).toBe(false)

    // Back to seat 1 main phase for Aura casts.
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.state.step = 'precombatMain'
    game.mana()
    putLibraryCard(game, 1, 'Island', 'draw-2')
    putLibraryCard(game, 1, 'Forest', 'draw-1')

    // Negative: Aura targeting YOUR OWN creature does NOT trigger Grakk (nor consume once-per-turn).
    const ownAura = game.castRaw(1, 'Pacifism', 'pac-own', { targetCardId: ownBear.id }, {})
    expect(ownAura.ok, ownAura.error).toBe(true)
    game.trigger(ownAura.events ?? [])
    expect(game.stacked('grakk')).toBe(0)
    game.drain()
    expect(game.zone(1, 'handCards')).toHaveLength(0)

    // First Aura targeting OPPONENT'S creature -> triggers Grakk -> draw 1 card!
    const oppAura1 = game.castRaw(1, 'Pacifism', 'pac-opp-1', { targetCardId: oppBear.id }, {})
    expect(oppAura1.ok, oppAura1.error).toBe(true)
    game.trigger(oppAura1.events ?? [])
    expect(game.stacked('grakk')).toBe(1)
    game.drain()
    expect(game.zone(1, 'handCards')).toContain('draw-1')

    // Second Aura targeting OPPONENT'S creature on SAME turn -> does NOT trigger (oncePerTurn).
    const oppAura2 = game.castRaw(1, 'Pacifism', 'pac-opp-2', { targetCardId: oppBear.id }, {})
    expect(oppAura2.ok, oppAura2.error).toBe(true)
    game.trigger(oppAura2.events ?? [])
    expect(game.stacked('grakk')).toBe(0)
    game.drain()
    expect(game.zone(1, 'handCards')).toHaveLength(1)
  })

  it('13. Grandmother Goby: counters your noncreature spells and creates 1/1 blue Merfolk tokens equal to mana spent (even if uncounterable; ignores creatures)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grandmother Goby', 'goby')
    putLibraryCard(game, 1, 'Forest', 'lib-1')
    putLibraryCard(game, 1, 'Island', 'lib-2')

    // Noncreature spell (Divination, 3 mana spent) -> countered (no cards drawn) + creates 3 1/1 blue Merfolk tokens!
    game.run('Divination')
    expect(game.zone(1, 'handCards')).toHaveLength(0)
    expect(game.zone(1, 'graveyardCards')).toContain('Divination-spell')
    const merfolk = game.tokens(1, 'Merfolk')
    expect(merfolk).toHaveLength(3)
    expect(game.view(merfolk[0]).power).toBe(1)
    expect(game.view(merfolk[0]).toughness).toBe(1)
    expect(game.view(merfolk[0]).colors).toEqual(['U'])

    // 0-mana noncreature spell (Tormod's Crypt) -> countered + 0 new Merfolk tokens.
    game.run("Tormod's Crypt")
    expect(game.find("Tormod's Crypt-spell")).toBeUndefined()
    expect(game.tokens(1, 'Merfolk')).toHaveLength(3)

    // Negative: creature spell (Grizzly Bears) is NOT countered and creates 0 new Merfolk tokens.
    game.run('Grizzly Bears')
    expect(game.find('Grizzly Bears-spell')).toBeDefined()
    expect(game.tokens(1, 'Merfolk')).toHaveLength(3)

    // Edge case: uncounterable noncreature spell (Supreme Verdict, 4 mana spent) -> resolves AND STILL creates 4 Merfolk tokens (before Verdict resolves on stack, wait: Goby's trigger resolves BEFORE Verdict so Verdict destroys them; test by resolving Goby's trigger first and checking 4 tokens were created!).
    const sv = game.cast('Supreme Verdict', {}, {}, 1)
    expect(sv.ok, sv.error).toBe(true)
    game.trigger(sv.events ?? [])
    // Resolve Goby's trigger (top of stack): Supreme Verdict cannot be countered (still on stack) AND 4 Merfolk tokens are created!
    game.resolve()
    expect(game.state.stack.some((s: any) => s.sourceCardId === 'Supreme Verdict-spell')).toBe(true)
    expect(game.tokens(1, 'Merfolk')).toHaveLength(7) // 3 + 4
  })

  it("14. Gustha Ebbasdotter: Protection from red; Brainstorm trigger on your first spell during each opponent's turn only", () => {
    const game = familyTable(cards) as any
    game.put(1, 'Gustha Ebbasdotter', 'gustha')
    const redGoblin = game.put(2, 'Raging Goblin', 'red-goblin')
    redGoblin.enteredTurnNumber = game.state.turnNumber - 1

    // Protection from red: opponent cannot target Gustha with Shock.
    const redTarget = game.cast('Shock', { targetCardId: 'gustha' }, {}, 2)
    expect(redTarget.ok).toBe(false)

    // Put library cards for draws.
    putLibraryCard(game, 1, 'Island', 'd-3')
    putLibraryCard(game, 1, 'Mountain', 'd-2')
    putLibraryCard(game, 1, 'Forest', 'd-1')

    // Negative: casting your first spell during YOUR OWN turn does NOT trigger Gustha.
    const ownTurnCast = game.castRaw(1, 'Shock', 'own-shock', { targetSeatId: 2 }, {})
    expect(ownTurnCast.ok, ownTurnCast.error).toBe(true)
    game.trigger(ownTurnCast.events ?? [])
    expect(game.stacked('gustha')).toBe(0)
    game.drain()

    // Switch to OPPONENT'S turn (seat 2).
    game.step('cleanup', 1)
    expect(game.state.activeSeatId).toBe(2)
    game.mana()

    // Cast first spell on opponent's turn -> Gustha triggers -> draw 3 (d-1, d-2, d-3), choose 2 (d-2, d-3) and put on top with d-3 on top!
    const oppTurnFirst = game.castRaw(1, 'Shock', 'opp-turn-shock-1', { targetSeatId: 2 }, {})
    expect(oppTurnFirst.ok, oppTurnFirst.error).toBe(true)
    game.trigger(oppTurnFirst.events ?? [])
    expect(game.stacked('gustha')).toBe(1)
    game.drain([['d-2', 'd-3'], ['d-3', 'd-2']])
    expect(game.zone(1, 'handCards')).toEqual(['d-1'])
    // Top of library is last element of mainDeck: d-3 on very top, d-2 beneath it.
    expect(game.seats[0].mainDeck.at(-1).id).toBe('d-3')
    expect(game.seats[0].mainDeck.at(-2).id).toBe('d-2')

    // Cast SECOND spell on the SAME opponent's turn -> does NOT trigger Gustha.
    const oppTurnSecond = game.castRaw(1, 'Shock', 'opp-turn-shock-2', { targetSeatId: 2 }, {})
    expect(oppTurnSecond.ok, oppTurnSecond.error).toBe(true)
    game.trigger(oppTurnSecond.events ?? [])
    expect(game.stacked('gustha')).toBe(0)
    game.drain()
  })

  it('15. Homer, the Hermit: Landfall mills any number of target players for 2x your Crabs/Lobsters/Nautiluses/Starfish/Trilobites', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Homer, the Hermit', 'homer') // Crab Druid (count = 1)
    game.put(1, 'Sigiled Starfish', 'starfish') // Starfish (count = 2)
    const trilobite = game.put(1, 'Cryptic Trilobite', 'trilobite') // Trilobite (count = 3)
    trilobite.plusOneCounters = 2
    game.put(1, 'Grizzly Bears', 'bear') // Bear (ignored)
    game.put(2, 'Hedron Crab', 'opp-crab') // Opponent's Crab (ignored)

    // Stock both libraries with 10 cards.
    for (let i = 1; i <= 10; i += 1) {
      putLibraryCard(game, 1, 'Island', `p1-${i}`)
      putLibraryCard(game, 2, 'Forest', `p2-${i}`)
    }

    // Negative: opponent's land entering does NOT trigger Homer (drain opponent's own Hedron Crab trigger cleanly).
    game.enter('Forest', 'opp-forest', 2)
    expect(game.stacked('homer')).toBe(0)
    game.drain(['2']) // Hedron Crab mills opponent 3 cards
    const p2GyBefore = game.zone(2, 'graveyardCards').length

    // Land enters under seat 1's control -> target BOTH seat 1 and seat 2 -> each mills 2 * 3 = 6 cards!
    game.enter('Forest', 'my-forest-1', 1)
    expect(game.choice()).toBeTruthy()
    game.drain([['seat:1', 'seat:2']])
    expect(game.zone(1, 'graveyardCards')).toHaveLength(6)
    expect(game.zone(2, 'graveyardCards')).toHaveLength(p2GyBefore + 6)

    // Land enters again -> choose 0 target players ([]) -> legal and nobody mills.
    game.enter('Forest', 'my-forest-2', 1)
    expect(game.choice()).toBeTruthy()
    game.drain([[]])
    expect(game.zone(1, 'graveyardCards')).toHaveLength(6)
    expect(game.zone(2, 'graveyardCards')).toHaveLength(p2GyBefore + 6)
  })
})
