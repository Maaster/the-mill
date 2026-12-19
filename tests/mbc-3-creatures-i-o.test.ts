import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { advanceCombatStep, declareBlocker } from '../server/combat-rules.mjs'
import {
  activateKeywordAbility,
  castSpell,
  performStateBasedActions,
} from '../server/rules-engine.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { destroyPermanentForRules, exilePermanentForRules } from '../server/rules-state.mjs'
import { browserCast } from './support/table-helpers'
import { block, finishBlocks, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const MBC_NAMES = [
  'Istvan, Butcher of Eln',
  'Itazura, Lingering Wick',
  'Jabs, Mistress of Mockery',
  'Jandor, Fortuned Traveler',
  'Joven and Chandler',
  'Kuroki, Thief of Talents',
  'Lyna, Veil of Vengeance',
  'Massimo, the Magician',
  'Matoc, Lavamancer',
  'Meatsqueak, Hoard Lord',
  'Miss Highwater',
  'Nephilim Epochal',
  'Nivea, Beloved Battlemage',
  'Olag and Miau, New Friends',
  'Olinda the Oblivious',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Hill Giant',
  'Lightning Bolt',
  'Shock',
  'Opt',
  'Divination',
  'Pyroclasm',
  'Sol Ring',
  'Gilded Lotus',
  'Glorious Anthem',
  'Forest',
  'Mountain',
  'Island',
  'Plains',
  'Swamp',
  'Timber Wolves',
  'Savannah Lions',
  'Walking Corpse',
  'Glint-Eye Nephilim',
  'Dune-Brood Nephilim',
  'Watchwolf',
  'Memnite',
  'Prodigal Pyromancer',
  'Soul Warden',
  'Squire',
  'Squirrel Mob',
  'Solemn Simulacrum',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...MBC_NAMES, ...SUPPORT_NAMES])
})

function putLibraryCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.mainDeck.push(card)
  seat.deckCount = seat.mainDeck.length
  return card
}

function putGraveyardCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.graveyardCards.push(card)
  seat.graveyardCount = seat.graveyardCards.length
  return card
}

function putHandCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  return card
}

function addThirdSeat(game: any) {
  const base = structuredClone(game.seats[1])
  base.id = 3
  base.playerName = 'Player 3'
  base.lifeTotal = 40
  base.handCards = []
  base.handCount = 0
  base.battlefieldCards = []
  base.battlefieldCount = 0
  base.graveyardCards = []
  base.graveyardCount = 0
  base.exileCards = []
  base.exileCount = 0
  base.mainDeck = []
  base.deckCount = 0
  base.counters = {}
  game.seats.push(base)
  return base
}

describe('MBC Batch 3 (15 creatures: I–O)', () => {
  // 1. Istvan, Butcher of Eln
  it('Istvan, Butcher of Eln: must attack, prevents damage from creatures (not spells), and grows +2/+2 when opponent creature dies', () => {
    const game = familyTable(cards) as any
    const istvan = game.put(1, 'Istvan, Butcher of Eln', 'istvan')
    game.put(2, 'Hill Giant', 'giant') // 3/3
    game.put(2, 'Prodigal Pyromancer', 'pinger') // {T}: 1 damage
    game.put(1, 'Grizzly Bears', 'my-bear')

    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(istvan).mustAttack).toBe(true)

    // Advancing out of declareAttackers without attacking with Istvan is rejected.
    game.step('beginningOfCombat', 1)
    expect(game.state.step).toBe('declareAttackers')
    const skipped: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(skipped.ok).toBe(false)

    // Attack with Istvan; Hill Giant blocks -> creature combat damage to Istvan is prevented (Istvan survives 3 damage).
    game.attack('istvan')
    block(game, 'giant', 'istvan', 2)
    game.dealCombatDamage()
    expect(game.find('istvan')).toBeDefined()
    expect(istvan.damageMarked ?? 0).toBe(0)

    // Noncombat damage from a creature (Prodigal Pyromancer) is ALSO prevented.
    game.state.step = 'postcombatMain'
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.act('pinger', { seatId: 2, targetCardId: 'istvan' })
    expect(istvan.damageMarked ?? 0).toBe(0)

    // Own creature dying does NOT trigger Istvan.
    game.kill('my-bear')
    game.drain()
    expect(getCounterAmount(istvan, '+1/+1')).toBe(0)

    // Opponent creature dying puts two +1/+1 counters on Istvan (now 3/5).
    game.kill('giant')
    game.drain()
    expect(getCounterAmount(istvan, '+1/+1')).toBe(2)
    expect(game.view(istvan).power).toBe(3)
    expect(game.view(istvan).toughness).toBe(5)

    // Noncreature spell damage (Lightning Bolt, 3 damage) is NOT prevented.
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.run('Lightning Bolt', { targetCardId: 'istvan' })
    expect(istvan.damageMarked).toBe(3)
  })

  // 2. Itazura, Lingering Wick
  it('Itazura, Lingering Wick: exiles top 3, opponents secretly bid, highest takes damage & may cast one free, controller puts an uncast one in hand', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    game.put(1, 'Itazura, Lingering Wick', 'itazura')
    // Top 3 of seat 1's library (mainDeck.at(-1) is top).
    putLibraryCard(game, 1, 'Forest', 'lib-forest')
    putLibraryCard(game, 1, 'Lightning Bolt', 'lib-bolt')
    putLibraryCard(game, 1, 'Divination', 'lib-div')
    // Extra cards in seat 3's library for Divination draw.
    putLibraryCard(game, 3, 'Island', 's3-1')
    putLibraryCard(game, 3, 'Island', 's3-2')

    game.step('untap', 1)
    expect(game.state.step).toBe('upkeep')
    expect(game.stacked('itazura')).toBe(1)

    // Resolve trigger: seat 2 chooses 2, seat 3 chooses 5 -> seat 3 is uniquely highest -> takes 5 damage and gets castOffer!
    game.resolve()
    expect(game.choice()?.decision?.type).toBe('chooseNumber')
    expect(game.choice().chooserSeatId).toBe(2)
    game.answer(2, { value: '2', number: 2 })
    expect(game.choice()?.decision?.type).toBe('chooseNumber')
    expect(game.choice().chooserSeatId).toBe(3)
    game.answer(3, { value: '5', number: 5 })

    // Seat 3 automatically chosen (only highest) -> dealt 5 damage (40 -> 35) and offered free cast from exiled 3.
    expect(game.seats[2].lifeTotal).toBe(35)
    expect(game.seats[1].lifeTotal).toBe(20)
    expect(game.choice()?.decision?.type).toBe('castOffer')
    expect(game.choice().chooserSeatId).toBe(3)

    // Seat 3 casts Divination for free.
    const castRes = browserCast(game, 3, 'lib-div', 'effect')
    expect(castRes.ok, castRes.error).toBe(true)

    // Next decision: seat 1 chooses 1 of the remaining uncast exiled cards (lib-bolt or lib-forest) to put into hand.
    expect(game.choice()?.decision?.type).toBe('chooseObjects')
    expect(game.choice().chooserSeatId).toBe(1)
    const remainingIds = game.offered()
    expect(remainingIds).toContain('lib-bolt')
    expect(remainingIds).toContain('lib-forest')
    expect(remainingIds).not.toContain('lib-div')
    game.answer(1, { values: ['lib-bolt'], cardIds: ['lib-bolt'] })
    game.drain()

    expect(game.zone(1, 'handCards')).toContain('lib-bolt')
    expect(game.zone(1, 'exileCards')).toContain('lib-forest')
    // Seat 3 drew 2 cards from free Divination.
    expect(game.seats[2].handCards.length).toBe(2)
  })

  it('Itazura, Lingering Wick: tie-break lets controller choose which tied opponent takes damage and gets the cast offer', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    game.put(1, 'Itazura, Lingering Wick', 'itazura')
    putLibraryCard(game, 1, 'Forest', 't-forest')
    putLibraryCard(game, 1, 'Mountain', 't-mtn')
    putLibraryCard(game, 1, 'Shock', 't-shock')

    game.step('untap', 1)
    game.resolve()
    game.answer(2, { value: '4', number: 4 })
    game.answer(3, { value: '4', number: 4 })

    // Tie at 4 -> seat 1 chooses between seat 2 and seat 3.
    expect(game.choice()?.decision?.type).toBe('choosePlayer')
    expect(game.choice().chooserSeatId).toBe(1)
    game.answer(1, { seatId: 2, value: '2' })

    expect(game.seats[1].lifeTotal).toBe(16)
    expect(game.seats[2].lifeTotal).toBe(40)
    // Seat 2 declines casting Shock.
    expect(game.choice()?.decision?.type).toBe('castOffer')
    expect(game.choice().chooserSeatId).toBe(2)
    game.answer(2, { cardId: null, value: 'decline' })

    // Seat 1 picks t-shock into hand.
    expect(game.choice()?.decision?.type).toBe('chooseObjects')
    game.answer(1, { values: ['t-shock'], cardIds: ['t-shock'] })
    game.drain()
    expect(game.zone(1, 'handCards')).toContain('t-shock')
  })

  // 3. Jabs, Mistress of Mockery
  it('Jabs, Mistress of Mockery: doubles triggers of permanents you control but do not own, not owned or opponent-controlled permanents', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Jabs, Mistress of Mockery', 'jabs')

    // Soul Warden controlled by seat 1 and owned by seat 2 (stolen).
    const stolenWarden = game.put(1, 'Soul Warden', 'stolen-warden')
    stolenWarden.ownerSeatId = 2

    // Soul Warden controlled by seat 1 and owned by seat 1 (owned).
    const ownWarden = game.put(1, 'Soul Warden', 'own-warden')
    ownWarden.ownerSeatId = 1

    // Soul Warden controlled by seat 2 and owned by seat 1 (opponent controls it).
    const oppWarden = game.put(2, 'Soul Warden', 'opp-warden')
    oppWarden.ownerSeatId = 1

    refreshBattlefieldRuleEffects(game.seats, game.state)
    const p1Before = game.seats[0].lifeTotal
    const p2Before = game.seats[1].lifeTotal

    game.enter('Grizzly Bears', 'bear', 1)
    expect(game.stacked('stolen-warden')).toBe(2) // doubled!
    expect(game.stacked('own-warden')).toBe(1) // NOT doubled (owned by controller)
    expect(game.stacked('opp-warden')).toBe(1) // NOT doubled (controlled by opponent)

    game.drain()
    expect(game.seats[0].lifeTotal).toBe(p1Before + 3) // 2 + 1
    expect(game.seats[1].lifeTotal).toBe(p2Before + 1)
  })

  // 4. Jandor, Fortuned Traveler
  it('Jandor, Fortuned Traveler: grants Mount + saddle 2 to Beast/Camel/Horse/Elephant/Wolf you control, and buffs/draws/Food when saddled creature attacks', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Jandor, Fortuned Traveler', 'jandor')
    const wolf = game.put(1, 'Timber Wolves', 'wolf') // 1/1 Wolf
    const bear = game.put(1, 'Grizzly Bears', 'bear') // 2/2 Bear (NOT one of the 5 types)
    const oppWolf = game.put(2, 'Timber Wolves', 'opp-wolf') // opponent's Wolf
    putLibraryCard(game, 1, 'Forest', 'draw-1')
    putLibraryCard(game, 1, 'Forest', 'draw-2')

    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(wolf).typeLine).toMatch(/\bMount\b/)
    expect(game.view(bear).typeLine).not.toMatch(/\bMount\b/)
    expect(game.view(oppWolf).typeLine).not.toMatch(/\bMount\b/)

    // Bear cannot activate Saddle.
    const bearSaddle: any = activateKeywordAbility(
      game.seats, game.state, 1, 'bear', 'saddle', undefined, getBattlefieldTriggeredAbilities as any, ['wolf'],
    )
    expect(bearSaddle.ok).toBe(false)

    // Attack with unsaddled wolf first -> does NOT trigger Jandor.
    game.attack('wolf')
    expect(game.stacked('jandor')).toBe(0)
    game.drain()

    // Reset combat & untap for next main phase; saddle the wolf using Grizzly Bears (power 2 >= saddle 2)!
    wolf.rotation = 0
    bear.rotation = 0
    game.state.step = 'precombatMain'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    const saddled: any = activateKeywordAbility(
      game.seats, game.state, 1, 'wolf', 'saddle', undefined, getBattlefieldTriggeredAbilities as any, ['bear'],
    )
    expect(saddled.ok, saddled.error).toBe(true)
    game.drain()
    expect(wolf.saddledTurnNumber).toBe(game.state.turnNumber)

    // Attack with saddled wolf -> Jandor triggers: +2/+2 until EOT (3/3), draw 1 card, create 1 Food token!
    const handBefore = game.seats[0].handCards.length
    game.attack('wolf')
    expect(game.stacked('jandor')).toBe(1)
    game.drain()
    expect(game.view(wolf).power).toBe(3)
    expect(game.view(wolf).toughness).toBe(3)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    expect(game.tokens(1, 'Food')).toHaveLength(1)
  })

  // 5. Joven and Chandler
  it('Joven and Chandler: gains +1/+1 counters equal to MV of artifact put into graveyard from battlefield, and steals/untaps/hastes target artifact until EOT', () => {
    const game = familyTable(cards) as any
    const jc = game.put(1, 'Joven and Chandler', 'jc')
    game.put(2, 'Gilded Lotus', 'lotus') // MV 5 artifact
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring') // MV 1 artifact
    oppRing.rotation = 90
    game.put(1, 'Solemn Simulacrum', 'my-golem') // MV 4 artifact creature

    // Steal opponent's tapped Sol Ring until EOT -> gains control, untaps, gains Haste.
    game.act('jc', { targetCardId: 'opp-ring' })
    expect(game.seatOf('opp-ring')).toBe(1)
    expect(oppRing.rotation ?? 0).toBe(0)
    expect(game.view(oppRing).keywords).toContain('Haste')

    // Exile an artifact -> does NOT trigger Joven and Chandler (not put into graveyard).
    const exileRes: any = exilePermanentForRules(game.seats, game.state, 'my-golem')
    game.trigger([exileRes.event])
    expect(game.stacked('jc')).toBe(0)

    // Destroy opponent's Gilded Lotus (MV 5) -> put into graveyard -> 5 +1/+1 counters on Joven and Chandler!
    const destroyed: any = destroyPermanentForRules(game.seats, game.state, 'lotus')
    game.trigger(destroyed?.event ? [destroyed.event] : [])
    expect(game.stacked('jc')).toBe(1)
    game.drain()
    expect(getCounterAmount(jc, '+1/+1')).toBe(5)
    expect(game.view(jc).power).toBe(8)
    expect(game.view(jc).toughness).toBe(8)

    // End of turn -> stolen Sol Ring returns to seat 2 and loses Haste.
    game.step('endStep', 1)
    expect(game.seatOf('opp-ring')).toBe(2)
    expect(game.view(oppRing).keywords).not.toContain('Haste')
  })

  // 6. Kuroki, Thief of Talents
  it('Kuroki, Thief of Talents: has Menace; on end step opponent declining draw 4 gives +2/+2 counters; accepting lets controller cast a spell from their hand free', () => {
    const game = familyTable(cards) as any
    const kuroki = game.put(1, 'Kuroki, Thief of Talents', 'kuroki')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(kuroki).keywords).toContain('Menace')

    // Populate seat 2's library and seat 1's library.
    putLibraryCard(game, 2, 'Forest', 's2-1')
    putLibraryCard(game, 2, 'Forest', 's2-2')
    putLibraryCard(game, 2, 'Forest', 's2-3')
    putLibraryCard(game, 2, 'Divination', 's2-div')
    putLibraryCard(game, 1, 'Island', 's1-1')
    putLibraryCard(game, 1, 'Island', 's1-2')

    // End step 1: opponent declines drawing 4 -> Kuroki gets two +1/+1 counters.
    game.step('postcombatMain', 1)
    expect(game.state.step).toBe('endStep')
    expect(game.stacked('kuroki')).toBe(1)
    game.drain(['2', 'no'])
    expect(getCounterAmount(kuroki, '+1/+1')).toBe(2)
    expect(game.seats[1].handCards).toHaveLength(0)

    // End step 2: opponent accepts drawing 4 -> draws 4 (including Divination), seat 1 looks and casts Divination for free!
    game.step('postcombatMain', 1)
    if (game.choice()?.chooserSeatId === 1) game.answer(1, { value: '2' })
    if (!game.choice()) game.resolve()
    // Opponent decides yes to draw 4.
    expect(game.choice()?.decision?.type).toBe('yesNo')
    expect(game.choice().chooserSeatId).toBe(2)
    game.answer(2, { value: 'yes' })
    expect(game.seats[1].handCards).toHaveLength(4)

    // Controller looks at opponent's hand.
    expect(game.choice()?.decision?.type).toBe('look')
    expect(game.choice().chooserSeatId).toBe(1)
    game.answer(1, { value: 'done' })

    // Controller is offered to cast a spell from opponent's hand without paying its mana cost.
    expect(game.choice()?.decision?.type).toBe('castOffer')
    expect(game.choice().chooserSeatId).toBe(1)
    const castFree = browserCast(game, 1, 's2-div', 'effect')
    expect(castFree.ok, castFree.error).toBe(true)
    game.drain()

    // Seat 1 drew 2 cards from opponent's Divination, Divination went to seat 2's graveyard, Kuroki still has only 2 counters.
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.zone(2, 'graveyardCards')).toContain('s2-div')
    expect(getCounterAmount(kuroki, '+1/+1')).toBe(2)
  })

  // 7. Lyna, Veil of Vengeance
  it('Lyna, Veil of Vengeance: draws when shadow creature deals combat damage to a player, and puts a shadow counter on another creature at sorcery speed', () => {
    const game = familyTable(cards) as any
    const lyna = game.put(1, 'Lyna, Veil of Vengeance', 'lyna')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    putLibraryCard(game, 1, 'Plains', 'lib-1')
    putLibraryCard(game, 1, 'Plains', 'lib-2')
    putLibraryCard(game, 1, 'Plains', 'lib-3')

    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(lyna).keywords).toContain('Shadow')
    expect(game.view(bear).keywords).not.toContain('Shadow')

    // Cannot target Lyna herself ("another target creature").
    expect(game.activate('lyna', { targetCardId: 'lyna' }).ok).toBe(false)

    // Cannot activate during opponent's turn (sorcery speed only).
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 1
    expect(game.activate('lyna', { targetCardId: 'bear' }).ok).toBe(false)

    // Attack with Lyna (shadow) and Bear (no shadow) -> only Lyna triggers draw (1 card).
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    const hand0 = game.seats[0].handCards.length
    game.attack('lyna', 'bear')
    game.dealCombatDamage()
    expect(game.stacked('lyna')).toBe(1)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(hand0 + 1)

    // Main phase: put a shadow counter on Grizzly Bears -> Bear gains Shadow (NOT Wraith!).
    game.state.step = 'postcombatMain'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.act('lyna', { targetCardId: 'bear' })
    expect(getCounterAmount(bear, 'shadow')).toBe(1)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(bear).keywords).toContain('Shadow')
    expect(game.view(bear).typeLine).not.toMatch(/\bWraith\b/)

    // Next combat: Bear with shadow counter deals combat damage -> Lyna triggers and draws a card!
    bear.rotation = 0
    const hand1 = game.seats[0].handCards.length
    game.attack('bear')
    game.dealCombatDamage()
    expect(game.stacked('lyna')).toBe(1)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(hand1 + 1)
  })

  // 8. Massimo, the Magician
  it('Massimo, the Magician: exiles up to one 1-MV instant/sorcery on ETB, grants combat-damage copy+free-cast to that creature even after Massimo leaves', () => {
    const game = familyTable(cards) as any
    putGraveyardCard(game, 1, 'Lightning Bolt', 'gy-bolt') // MV 1 Instant
    putGraveyardCard(game, 1, 'Opt', 'gy-opt') // MV 1 Instant
    putGraveyardCard(game, 1, 'Divination', 'gy-div') // MV 3 Sorcery (illegal!)
    putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-bear') // Creature (illegal!)
    putLibraryCard(game, 1, 'Island', 'lib-1')
    putLibraryCard(game, 1, 'Island', 'lib-2')

    // Massimo enters -> only gy-bolt and gy-opt are legal targets (not gy-div or gy-bear).
    const massimo = game.enter('Massimo, the Magician', 'massimo', 1)
    expect(game.stacked('massimo')).toBe(1)
    const etbChoices = game.offered()
    expect(etbChoices).toContain('gy-bolt')
    expect(etbChoices).toContain('gy-opt')
    expect(etbChoices).not.toContain('gy-div')
    expect(etbChoices).not.toContain('gy-bear')

    // Choose gy-bolt for Massimo.
    game.answer(1, { values: ['gy-bolt'], cardIds: ['gy-bolt'] })
    game.drain()
    expect(game.zone(1, 'exileCards')).toContain('gy-bolt')

    // Another creature (Grizzly Bears) enters -> choose gy-opt for Grizzly Bears.
    const bear = game.enter('Grizzly Bears', 'bear', 1)
    game.answer(1, { values: ['gy-opt'], cardIds: ['gy-opt'] })
    game.drain()
    expect(game.zone(1, 'exileCards')).toContain('gy-opt')

    // A third creature enters with 0 targets chosen -> gains nothing.
    const squire = game.enter('Squire', 'squire', 1)
    if (game.choice()) game.answer(1, { values: [], cardIds: [] })
    game.drain()

    // Massimo deals combat damage -> copies gy-bolt and casts free copy at seat 2!
    const p2Before = game.seats[1].lifeTotal
    ready(game, 'massimo')
    game.attack('massimo')
    game.dealCombatDamage()
    game.resolve()
    expect(game.choice()?.decision?.type).toBe('castOffer')
    const boltCopy = browserCast(game, 1, game.choice().decision.options[0].id, 'effect', { targetSeatId: 2 })
    expect(boltCopy.ok, boltCopy.error).toBe(true)
    game.drain()
    // 3 combat damage from Massimo + 3 damage from Lightning Bolt copy = 6 total!
    expect(game.seats[1].lifeTotal).toBe(p2Before - 6)
    // Original gy-bolt stays in exile.
    expect(game.zone(1, 'exileCards')).toContain('gy-bolt')

    // Now remove Massimo from the battlefield! Bear STILL keeps its granted ability and copies gy-opt!
    game.kill('massimo')
    game.drain()
    expect(game.find('massimo')).toBeUndefined()

    const handBefore = game.seats[0].handCards.length
    ready(game, 'bear')
    ready(game, 'squire')
    game.attack('bear', 'squire')
    game.dealCombatDamage()
    // Only bear triggers (squire chose 0 targets so gained nothing).
    expect(game.stacked('bear')).toBe(1)
    expect(game.stacked('squire')).toBe(0)
    game.resolve()
    expect(game.choice()?.decision?.type).toBe('castOffer')
    const optCopy = browserCast(game, 1, game.choice().decision.options[0].id, 'effect')
    expect(optCopy.ok, optCopy.error).toBe(true)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })

  // 9. Matoc, Lavamancer
  it('Matoc, Lavamancer: triggers once per source when any target took exactly 2 damage (not 1 or 3 or opponent source), exiles top card playable until end of next turn, and {R},{T} pings any other target', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Matoc, Lavamancer', 'matoc')
    game.put(2, 'Hill Giant', 'opp-giant-1')
    game.put(2, 'Hill Giant', 'opp-giant-2')
    putGraveyardCard(game, 1, 'Mountain', 'gy-1')
    putGraveyardCard(game, 1, 'Mountain', 'gy-2')
    putLibraryCard(game, 1, 'Shock', 'lib-bottom')
    putLibraryCard(game, 1, 'Opt', 'lib-top-2')
    putLibraryCard(game, 1, 'Shock', 'lib-top-1')

    // Cannot target Matoc itself ("any other target").
    expect(game.activate('matoc', {
      targetCardId: 'matoc',
      costPayments: [{ cardIds: ['gy-1', 'gy-2'] }],
    }).ok).toBe(false)

    // Activate Matoc targeting seat 2 -> exiles gy-1 & gy-2, deals 2 damage -> triggers Matoc -> exiles lib-top-1!
    const p2Before = game.seats[1].lifeTotal
    game.act('matoc', {
      targetSeatId: 2,
      costPayments: [{ cardIds: ['gy-1', 'gy-2'] }],
    })
    expect(game.seats[1].lifeTotal).toBe(p2Before - 2)
    expect(game.zone(1, 'exileCards')).toContain('gy-1')
    expect(game.zone(1, 'exileCards')).toContain('gy-2')
    expect(game.zone(1, 'exileCards')).toContain('lib-top-1')

    // Check play permission persists through opponent's turn into seat 1's next turn!
    game.step('cleanup', 1) // seat 2's turn
    game.step('cleanup', 2) // seat 1's next turn
    game.state.step = 'precombatMain'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.mana()
    const exiledShock = game.seats[0].exileCards.find((c: any) => c.id === 'lib-top-1')
    const castNextTurn: any = castSpell(
      game.seats, game.state, 1, 'lib-top-1', getCardSpellDefinition(exiledShock),
      { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' } as any,
    )
    expect(castNextTurn.ok, castNextTurn.error).toBe(true)
    game.drain() // Shock resolves -> deals 2 damage -> exiles lib-top-2!
    expect(game.zone(1, 'exileCards')).toContain('lib-top-2')

    // Pyroclasm deals 2 damage to TWO creatures simultaneously -> triggers Matoc ONCE (not 0 and not 2)!
    const exileBeforePyro = game.seats[0].exileCards.length
    game.run('Pyroclasm')
    expect(game.seats[0].exileCards.length).toBe(exileBeforePyro + 1)

    // 3 damage (Lightning Bolt) -> does NOT trigger Matoc!
    putLibraryCard(game, 1, 'Mountain', 'lib-guard')
    const exileBeforeBolt = game.seats[0].exileCards.length
    game.run('Lightning Bolt', { targetSeatId: 2 })
    expect(game.seats[0].exileCards.length).toBe(exileBeforeBolt)

    // Opponent's Shock (2 damage from opponent's source) -> does NOT trigger Matoc!
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    const oppCast = game.cast('Shock', { targetSeatId: 1 }, {}, 2)
    expect(oppCast.ok, oppCast.error).toBe(true)
    game.drain()
    expect(game.seats[0].exileCards.length).toBe(exileBeforeBolt)
  })

  // 10. Meatsqueak, Hoard Lord
  it('Meatsqueak, Hoard Lord: creates Food once per turn on another creature death, and buffs Squirrels +3/+3 per 7 Foods', () => {
    const game = familyTable(cards) as any
    const squeak = game.put(1, 'Meatsqueak, Hoard Lord', 'squeak') // 2/3 Squirrel
    const mob = game.put(1, 'Squirrel Mob', 'mob') // 2/2 Squirrel (+1/+1 for each other Squirrel -> 3/3)
    const bear = game.put(1, 'Grizzly Bears', 'bear') // 2/2 Bear
    game.put(2, 'Squire', 'opp-1')
    game.put(2, 'Squire', 'opp-2')
    game.put(2, 'Squire', 'opp-3')

    // First death this turn -> creates 1 Food.
    game.kill('opp-1')
    expect(game.stacked('squeak')).toBe(1)
    game.drain()
    expect(game.tokens(1, 'Food')).toHaveLength(1)

    // Second death SAME turn -> does NOT trigger again (oncePerTurn).
    game.kill('opp-2')
    expect(game.stacked('squeak')).toBe(0)

    // Next turn -> triggers again!
    game.step('cleanup', 1)
    game.kill('opp-3')
    expect(game.stacked('squeak')).toBe(1)
    game.drain()
    expect(game.tokens(1, 'Food')).toHaveLength(2)

    // Helper to add Food tokens directly to test thresholds: 6 -> +0/+0, 7 -> +3/+3, 13 -> +3/+3, 14 -> +6/+6.
    const addFood = (n: number) => {
      for (let i = 0; i < n; i += 1) {
        game.seats[0].battlefieldCards.push({
          id: `food-${game.seats[0].battlefieldCards.length}-${i}`,
          name: 'Food',
          type_line: 'Token Artifact — Food',
          isToken: true,
          ownerSeatId: 1,
          colors: [],
          keywords: [],
        })
      }
      game.seats[0].battlefieldCount = game.seats[0].battlefieldCards.length
      refreshBattlefieldRuleEffects(game.seats, game.state)
    }

    // 2 + 4 = 6 Foods -> floor(6/7) = 0 -> +0/+0.
    addFood(4)
    expect(game.view(squeak).power).toBe(2)
    expect(game.view(squeak).toughness).toBe(3)
    expect(game.view(bear).power).toBe(2)

    // +1 = 7 Foods -> floor(7/7) = 1 -> +3/+3 to Squirrels only!
    addFood(1)
    expect(game.view(squeak).power).toBe(5)
    expect(game.view(squeak).toughness).toBe(6)
    expect(game.view(mob).power).toBe(6) // 2 + 1 (other squirrel) + 3
    expect(game.view(bear).power).toBe(2) // non-Squirrel unaffected

    // +6 = 13 Foods -> still +3/+3.
    addFood(6)
    expect(game.view(squeak).power).toBe(5)

    // +1 = 14 Foods -> floor(14/7) = 2 -> +6/+6!
    addFood(1)
    expect(game.view(squeak).power).toBe(8)
    expect(game.view(squeak).toughness).toBe(9)
  })

  // 11. Miss Highwater
  it('Miss Highwater: has Menace, deals combat damage -> player without contract counter may wheel & get contract counter -> on loss controller copies their artifacts & creatures', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const mh = game.put(1, 'Miss Highwater', 'mh')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(mh).keywords).toContain('Menace')

    // Seat 2 has 2 cards in hand, 10 in library, plus an artifact, a creature, and an enchantment.
    putHandCard(game, 2, 'Forest', 's2-h1')
    putHandCard(game, 2, 'Mountain', 's2-h2')
    for (let i = 0; i < 10; i += 1) putLibraryCard(game, 2, 'Plains', `s2-lib-${i}`)
    game.put(2, 'Sol Ring', 'opp-ring')
    game.put(2, 'Grizzly Bears', 'opp-bear')
    game.put(2, 'Glorious Anthem', 'opp-anthem')

    // First combat hit -> seat 2 declines -> no discard, no contract counter.
    game.attack('mh')
    if (game.state.prioritySeatId === 3) game.pass(3)
    game.dealCombatDamage()
    expect(game.stacked('mh')).toBe(1)
    game.drain(['no'])
    expect(game.seats[1].handCards).toHaveLength(2)
    expect(getCounterAmount(game.seats[1], 'contract')).toBe(0)

    // Second combat hit -> seat 2 accepts -> discards hand (2), draws 7, gets 1 contract counter!
    mh.rotation = 0
    game.attack('mh')
    if (game.state.prioritySeatId === 3) game.pass(3)
    game.dealCombatDamage()
    expect(game.stacked('mh')).toBe(1)
    game.drain(['yes'])
    expect(game.seats[1].graveyardCards).toHaveLength(2)
    expect(game.seats[1].handCards).toHaveLength(7)
    expect(getCounterAmount(game.seats[1], 'contract')).toBe(1)

    // Third combat hit -> seat 2 ALREADY has a contract counter -> does NOT trigger!
    mh.rotation = 0
    game.attack('mh')
    if (game.state.prioritySeatId === 3) game.pass(3)
    game.dealCombatDamage()
    expect(game.stacked('mh')).toBe(0)

    // Seat 2 loses the game (life <= 0 -> SBA) -> delayed trigger fires and creates token copies of Sol Ring & Grizzly Bears (NOT Glorious Anthem)!
    game.seats[1].lifeTotal = 0
    const sba: any = performStateBasedActions(game.seats, game.state)
    game.trigger(sba.events ?? [])
    game.drain()

    expect(game.tokens(1, 'Sol Ring')).toHaveLength(1)
    expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(1)
    expect(game.tokens(1, 'Glorious Anthem')).toHaveLength(0)
  })

  it('Miss Highwater: if contract counter is removed before player loses, delayed trigger does NOT create copies', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    game.put(1, 'Miss Highwater', 'mh')
    for (let i = 0; i < 8; i += 1) putLibraryCard(game, 2, 'Plains', `s2-lib-${i}`)
    game.put(2, 'Sol Ring', 'opp-ring')

    game.attack('mh')
    if (game.state.prioritySeatId === 3) game.pass(3)
    game.dealCombatDamage()
    game.drain(['yes'])
    expect(getCounterAmount(game.seats[1], 'contract')).toBe(1)

    // Remove the contract counter before seat 2 loses.
    adjustPermanentCounter(game.seats[1], 'contract', -1)
    expect(getCounterAmount(game.seats[1], 'contract')).toBe(0)

    game.seats[1].lifeTotal = 0
    const sba: any = performStateBasedActions(game.seats, game.state)
    game.trigger(sba.events ?? [])
    game.drain()

    expect(game.tokens(1, 'Sol Ring')).toHaveLength(0)
  })

  // 12. Nephilim Epochal
  it('Nephilim Epochal: casts with 4 hybrid symbols, tutors Nephilim on ETB, buffs +1/+1 per other Nephilim, and cannot be blocked by monocolored creatures', () => {
    const game = familyTable(cards) as any
    putLibraryCard(game, 1, 'Glint-Eye Nephilim', 'lib-neph')
    putLibraryCard(game, 1, 'Grizzly Bears', 'lib-bear')

    // Cast Nephilim Epochal paying hybrid {U}{R}{G}{W} (4 mana total).
    for (const c of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[c] = 0
    game.seats[0].manaCounters.blue = 1
    game.seats[0].manaCounters.red = 1
    game.seats[0].manaCounters.green = 1
    game.seats[0].manaCounters.white = 1
    const castRes = game.castRaw(1, 'Nephilim Epochal', 'epochal', {}, { hybridManaPayments: ['blue', 'red', 'green', 'white'] })
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain(['lib-neph'])

    const epochal = game.find('epochal')
    expect(epochal).toBeDefined()
    expect(game.zone(1, 'handCards')).toContain('lib-neph')

    // Alone (1 Nephilim): 4/4 (+0/+0).
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(epochal).power).toBe(4)
    expect(game.view(epochal).toughness).toBe(4)

    // Add 1 other Nephilim (2 total) + a non-Nephilim Bear -> each Nephilim gets +1/+1, Bear unaffected!
    const glint = game.put(1, 'Glint-Eye Nephilim', 'glint') // 2/2
    const bear = game.put(1, 'Grizzly Bears', 'my-bear') // 2/2
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(epochal).power).toBe(5)
    expect(game.view(epochal).toughness).toBe(5)
    expect(game.view(glint).power).toBe(3)
    expect(game.view(glint).toughness).toBe(3)
    expect(game.view(bear).power).toBe(2)

    // Add a 3rd Nephilim -> +2/+2 each!
    game.put(1, 'Dune-Brood Nephilim', 'dune')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(epochal).power).toBe(6)
    expect(game.view(epochal).toughness).toBe(6)

    // Blocking check: monocolored Grizzly Bears CANNOT block; multicolored Watchwolf & colorless Memnite CAN block!
    game.put(2, 'Grizzly Bears', 'mono-blocker') // 1 color (G)
    game.put(2, 'Watchwolf', 'multi-blocker') // 2 colors (G, W)
    game.put(2, 'Memnite', 'colorless-blocker') // 0 colors
    ready(game, 'epochal')
    game.attack('epochal')

    const monoBlock: any = declareBlocker(game.seats, game.state, 2, 'mono-blocker', 'epochal')
    expect(monoBlock.ok).toBe(false)

    const multiBlock: any = declareBlocker(game.seats, game.state, 2, 'multi-blocker', 'epochal')
    expect(multiBlock.ok, multiBlock.error).toBe(true)

    const colorlessBlock: any = declareBlocker(game.seats, game.state, 2, 'colorless-blocker', 'epochal')
    expect(colorlessBlock.ok, colorlessBlock.error).toBe(true)
  })

  // 13. Nivea, Beloved Battlemage
  it('Nivea, Beloved Battlemage: optionally untaps & removes blocked creature from combat, and sacrifices to create Akroma, Angel of Wrath token', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Nivea, Beloved Battlemage', 'nivea')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    game.put(2, 'Hill Giant', 'giant') // 3/3 would kill bear if not removed!

    // Attack with Bear; Giant blocks -> accept Nivea trigger -> Bear untaps and leaves combat (survives!).
    game.attack('bear')
    block(game, 'giant', 'bear', 2)
    finishBlocks(game)
    expect(game.stacked('nivea')).toBe(1)
    game.drain(['yes'])
    expect(bear.rotation ?? 0).toBe(0)
    expect(game.state.attackers.some((a: any) => a.cardId === 'bear')).toBe(false)
    game.dealCombatDamage()
    expect(game.find('bear')).toBeDefined()

    // Activate {5}{W}{W}{W}, Sacrifice Nivea -> creates Akroma, Angel of Wrath token!
    game.state.step = 'postcombatMain'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.act('nivea')
    expect(game.find('nivea')).toBeUndefined()
    const akromas = game.tokens(1, 'Akroma, Angel of Wrath')
    expect(akromas).toHaveLength(1)
    const akroma = akromas[0]
    expect(akroma.mana_cost).toBe('{5}{W}{W}{W}')
    expect(akroma.cmc).toBe(8)
    const view = game.view(akroma)
    expect(view.typeLine).toMatch(/Legendary/)
    expect(view.typeLine).toMatch(/Angel/)
    expect(view.power).toBe(6)
    expect(view.toughness).toBe(6)
    for (const kw of ['Flying', 'First strike', 'Vigilance', 'Trample', 'Haste', 'Protection from black and from red']) {
      expect(view.keywords).toContain(kw)
    }
    // Verify real protection from red: Lightning Bolt cannot target Akroma token!
    expect(game.cast('Lightning Bolt', { targetCardId: akroma.id }).ok).toBe(false)
  })

  // 14. Olag and Miau, New Friends
  it('Olag and Miau, New Friends: buffs Cat when another Zombie enters, buffs Zombie when another Cat enters, and drains for tapped Cats and/or Zombies (counting Zombie Cat once)', () => {
    const game = familyTable(cards) as any
    const om = game.enter('Olag and Miau, New Friends', 'om', 1)
    // Entering itself does NOT trigger "another Zombie" / "another Cat".
    expect(game.stacked('om')).toBe(0)

    // Another Zombie enters -> puts +1/+1 counter on target Cat (Olag and Miau itself!).
    const zombie = game.enter('Walking Corpse', 'z1', 1)
    expect(game.stacked('om')).toBe(1)
    game.drain(['om'])
    expect(getCounterAmount(om, '+1/+1')).toBe(1)

    // Another Cat enters -> puts +1/+1 counter on target Zombie (Walking Corpse!).
    const cat = game.enter('Savannah Lions', 'c1', 1)
    expect(game.stacked('om')).toBe(1)
    game.drain(['z1'])
    expect(getCounterAmount(zombie, '+1/+1')).toBe(1)

    // Add an untapped Cat and a tapped non-Cat/non-Zombie Bear.
    game.put(1, 'Savannah Lions', 'c2-untapped')
    const bear = game.put(1, 'Grizzly Bears', 'tapped-bear')
    om.rotation = 90 // tapped Zombie Cat (counts ONCE!)
    zombie.rotation = 90 // tapped Zombie
    cat.rotation = 90 // tapped Cat
    bear.rotation = 90 // tapped Bear (does NOT count)

    const p2Before = game.seats[1].lifeTotal
    game.step('postcombatMain', 1)
    expect(game.state.step).toBe('endStep')
    expect(game.stacked('om')).toBe(1)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(p2Before - 3)
  })

  // 15. Olinda the Oblivious
  it('Olinda the Oblivious: puts odor counter on up to one odorless creature per opponent on ETB/attack, grants persistent 2-life upkeep loss even after Olinda leaves, stops when counter removed', () => {
    const game = familyTable(cards) as any
    addThirdSeat(game)
    const opp2a = game.put(2, 'Grizzly Bears', 'opp2-a')
    const opp2b = game.put(2, 'Hill Giant', 'opp2-b')
    const opp3a = game.put(3, 'Squire', 'opp3-a')

    // Olinda enters -> choose one creature from seat 2 (opp2-a) and one from seat 3 (opp3-a).
    const olinda = game.enter('Olinda the Oblivious', 'olinda', 1)
    expect(game.stacked('olinda')).toBe(1)
    game.drain([['opp2-a', 'opp3-a']])
    expect(getCounterAmount(opp2a, 'odor')).toBe(1)
    expect(getCounterAmount(opp2b, 'odor')).toBe(0)
    expect(getCounterAmount(opp3a, 'odor')).toBe(1)

    // Olinda attacks -> opp2-a and opp3-a already have odor counters so ONLY opp2-b is offered!
    ready(game, 'olinda')
    game.attack('olinda')
    // On a 3-seat table, seat 3 also passes priority to finalize declareAttackers and queue attack triggers.
    if (game.state.prioritySeatId === 3) game.pass(3)
    expect(game.stacked('olinda')).toBe(1)
    expect(game.offered()).toEqual(['opp2-b'])
    game.drain([['opp2-b']])
    expect(getCounterAmount(opp2b, 'odor')).toBe(1)

    // Kill Olinda! Creatures continue to smell after Olinda has left the battlefield!
    game.kill('olinda')
    game.drain()
    expect(game.find('olinda')).toBeUndefined()

    // Seat 2's upkeep -> both opp2-a and opp2-b trigger (2 + 2 = 4 life lost)!
    const p2Before = game.seats[1].lifeTotal
    game.step('untap', 2)
    expect(game.state.step).toBe('upkeep')
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(p2Before - 4)

    // Seat 3's upkeep -> opp3-a triggers (2 life lost)!
    const p3Before = game.seats[2].lifeTotal
    game.step('untap', 3)
    expect(game.state.step).toBe('upkeep')
    game.drain()
    expect(game.seats[2].lifeTotal).toBe(p3Before - 2)

    // Remove odor counter from opp3-a -> next upkeep of seat 3 loses 0 life!
    adjustPermanentCounter(opp3a, 'odor', -1)
    expect(getCounterAmount(opp3a, 'odor')).toBe(0)
    const p3AfterRemove = game.seats[2].lifeTotal
    game.step('untap', 3)
    game.drain()
    expect(game.seats[2].lifeTotal).toBe(p3AfterRemove)
  })
})
