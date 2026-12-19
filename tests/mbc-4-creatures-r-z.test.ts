import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { declareAttacker } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateManaAbility, castSpell, playBasicLand, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const MBC_BATCH_4_NAMES = [
  'Rikala, Homarid King',
  'Sahir, Visitor in Darkness',
  'Sash and Waistcoat, Unmen',
  'Selenia, the Cursed Heart',
  'The Madcap Jester',
  'The Muckslinger Gang',
  'The Weaver King',
  "Tresserhorn's Lord, Returned",
  'Tsagan, Raider Warlord',
  'Uugguu, the Omniplasm',
  'Yume, Chronicler of Valor',
  'Zagorka, Mother of Sanctum',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Hill Giant',
  'Shock',
  'Divination',
  'Island',
  'Forest',
  'Swamp',
  'Phyrexian Arena',
  'Dauthi Horror',
  'Experiment Kraj',
  'Fact or Fiction',
  'Healing Salve',
  'Prodigal Sorcerer',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...MBC_BATCH_4_NAMES, ...SUPPORT_NAMES])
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

function zeroMana(seat: any) {
  for (const key of Object.keys(seat.manaCounters)) seat.manaCounters[key] = 0
}

function nextTurn(game: any) {
  game.state.attackers = []
  game.state.blockers = []
  game.step('endStep', game.state.activeSeatId)
  game.step('cleanup', game.state.activeSeatId)
}

function drainWithTriggers(game: any, answers: (string | string[])[] = []) {
  const queue = [...answers]
  for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
    const choice = game.state.pendingKeywordChoice
    if (!choice) {
      game.resolve()
      continue
    }
    const decision = choice.decision
    const options = decision?.options ?? choice.options ?? []
    const next = queue.shift()
    const first = options[0]?.value ?? options[0]?.id
    const payload = Array.isArray(next)
      ? { values: next, cardIds: next }
      : { value: next ?? first ?? 'yes' }
    const answered: any = resolvePendingKeywordChoice(
      game.seats, game.state, choice.chooserSeatId, payload, getBattlefieldTriggeredAbilities,
    )
    expect(answered.ok, answered.error).toBe(true)
  }
  expect(queue).toEqual([])
}

describe('MBC Batch 4 — Creatures R–Z (12 cards)', () => {
  it('Rikala, Homarid King: cycles tide counters 1->2->3->0, buffs creatures +1/+0 per tide counter, and adds extra {U} from Islands at 3+ tide counters', () => {
    const game = familyTable(cards) as any
    const rikala = game.put(1, 'Rikala, Homarid King', 'rikala')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    const island = game.put(1, 'Island', 'island')

    // Helper: advance through seat 1's upkeep trigger
    const doUpkeep = () => {
      game.state.activeSeatId = 1
      game.state.step = 'untap'
      game.step('untap', 1)
      game.drain()
    }

    // 0 tide counters -> no boost, Island adds 1 blue.
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(rikala).power).toBe(0)
    expect(game.view(bear).power).toBe(2)

    // Upkeep 1 -> 1 tide counter -> +1/+0 to creatures you control only; Island still adds 1 {U}.
    doUpkeep()
    expect(rikala.tideCounters).toBe(1)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(rikala).power).toBe(1)
    expect(game.view(bear).power).toBe(3)
    expect(game.view(bear).toughness).toBe(2)
    expect(game.view(oppBear).power).toBe(2)

    island.rotation = 0
    zeroMana(game.seats[0])
    expect(activateManaAbility(game.seats, game.state, 1, 'island', 'blue').ok).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(1)

    // Upkeep 2 -> 2 tide counters -> +2/+0; Island still adds 1 {U}.
    doUpkeep()
    expect(rikala.tideCounters).toBe(2)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(bear).power).toBe(4)

    island.rotation = 0
    zeroMana(game.seats[0])
    expect(activateManaAbility(game.seats, game.state, 1, 'island', 'blue').ok).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(1)

    // Upkeep 3 -> 3 tide counters -> +3/+0 AND Island adds {U}{U}!
    doUpkeep()
    expect(rikala.tideCounters).toBe(3)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(rikala).power).toBe(3)
    expect(game.view(bear).power).toBe(5)

    island.rotation = 0
    zeroMana(game.seats[0])
    expect(activateManaAbility(game.seats, game.state, 1, 'island', 'blue').ok).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(2)

    // Upkeep 4 -> hits 4 tide counters and removes all of them -> 0 tide counters, back to base power & 1 {U}.
    doUpkeep()
    expect(rikala.tideCounters ?? 0).toBe(0)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(rikala).power).toBe(0)
    expect(game.view(bear).power).toBe(2)

    island.rotation = 0
    zeroMana(game.seats[0])
    expect(activateManaAbility(game.seats, game.state, 1, 'island', 'blue').ok).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(1)
  })

  it('Sahir, Visitor in Darkness: Eminence pings from command zone; on battlefield grows on exact 1 damage or 1 life loss and draws only on 2nd resolution per turn', () => {
    const game = familyTable(cards) as any
    // Seed seat 1 library so draws work.
    putLibraryCard(game, 1, 'Island', 'lib-1')
    putLibraryCard(game, 1, 'Forest', 'lib-2')
    putLibraryCard(game, 1, 'Swamp', 'lib-3')

    // 1) Eminence in command zone: Sahir deals 1 damage to seat 1 at upkeep.
    const sahirCmd = { ...structuredClone(cards.get('Sahir, Visitor in Darkness')), id: 'sahir-cmd', ownerSeatId: 1 }
    game.seats[0].commanderCard = sahirCmd
    const lifeBeforeCmd = game.seats[0].lifeTotal
    game.step('untap', 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(lifeBeforeCmd - 1)
    expect(sahirCmd.plusOneCounters ?? 0).toBe(0)

    // 2) Move Sahir onto the battlefield with Prodigal Sorcerer and Phyrexian Arena.
    game.seats[0].commanderCard = null
    const sahir = game.put(1, 'Sahir, Visitor in Darkness', 'sahir')
    const tim = game.put(1, 'Prodigal Sorcerer', 'tim')
    game.put(1, 'Phyrexian Arena', 'arena')

    // Next turn upkeep: Sahir deals 1 damage to you (1st resolution -> +1/+1 counter, no draw from Sahir)
    // AND Phyrexian Arena causes you to draw 1 + lose 1 life (2nd resolution -> +1/+1 counter AND draw 1 from Sahir!).
    game.endTurn()
    game.endTurn()
    const handBeforeUpkeep = game.seats[0].handCards.length
    game.step('untap', 1)
    game.drain()
    expect(sahir.plusOneCounters).toBe(2)
    // 1 card from Phyrexian Arena + 1 card from Sahir's 2nd resolution = +2 cards.
    expect(game.seats[0].handCards.length).toBe(handBeforeUpkeep + 2)

    // 3) Shock dealing 2 damage to yourself does NOT trigger Sahir (not exactly 1).
    game.run('Shock', { targetSeatId: 1 })
    expect(sahir.plusOneCounters).toBe(2)

    // 4) 3rd exact-1 damage this turn (Prodigal Sorcerer pinging seat 1): puts 3rd +1/+1 counter, does NOT draw a 2nd time!
    tim.rotation = 0
    const handBeforeThird = game.seats[0].handCards.length
    game.act('tim', { targetSeatId: 1 })
    expect(sahir.plusOneCounters).toBe(3)
    expect(game.seats[0].handCards.length).toBe(handBeforeThird)
  })

  it('Sash and Waistcoat, Unmen: any player may manifest as a sorcery for {3}, and face-down creatures attacking opponents cannot be blocked this combat', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Sash and Waistcoat, Unmen', 'sash')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    const oppBlocker = game.put(2, 'Hill Giant', 'opp-blocker')
    putLibraryCard(game, 1, 'Forest', 'p1-top')
    putLibraryCard(game, 2, 'Island', 'p2-top')

    // Sorcery-speed restriction: cannot activate during combat.
    game.state.activeSeatId = 1
    game.state.step = 'declareAttackers'
    expect(game.activate('sash', { seatId: 1 }).ok).toBe(false)

    // Seat 1 activates during seat 1's main phase -> manifests top card of seat 1's library face down.
    game.state.step = 'precombatMain'
    game.act('sash', { seatId: 1 })
    const p1FaceDown = game.find('p1-top')
    expect(p1FaceDown).toBeTruthy()
    expect(game.seatOf('p1-top')).toBe(1)
    expect(p1FaceDown.isManifestedFaceDown).toBe(true)

    // Seat 2 (opponent) activates during seat 2's main phase -> manifests top card of seat 2's library under seat 2's control!
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.state.step = 'precombatMain'
    // Seat 1 cannot activate as sorcery on seat 2's turn.
    expect(game.activate('sash', { seatId: 1 }).ok).toBe(false)
    game.act('sash', { seatId: 2 })
    const p2FaceDown = game.find('p2-top')
    expect(p2FaceDown).toBeTruthy()
    expect(game.seatOf('p2-top')).toBe(2)
    expect(p2FaceDown.isManifestedFaceDown).toBe(true)

    // Combat on seat 1's turn: attack seat 2 with BOTH the face-down creature and face-up Grizzly Bears.
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    p1FaceDown.enteredTurnNumber = 0
    game.state.cardsEnteredOrChangedControlThisTurn = []
    game.attack('p1-top', 'bear')
    game.drain()
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Face-down attacker CANNOT be blocked this combat; face-up Bear CAN still be blocked!
    expect(canBlockAttacker(game.seats, game.state, oppBlocker, p1FaceDown, game.seats[1])).toBe(false)
    expect(canBlockAttacker(game.seats, game.state, oppBlocker, bear, game.seats[1])).toBe(true)
  })

  it("Selenia, the Cursed Heart: doubles controller's life gain, and when she dies attaches legendary Selenia's Curse doubling enchanted opponent's life loss", () => {
    const game = familyTable(cards) as any
    game.put(1, 'Selenia, the Cursed Heart', 'selenia')

    // Life gain doubling: Healing Salve (mode 0: target player gains 3 life) grants 6 life instead!
    const lifeBefore = game.seats[0].lifeTotal
    game.run('Healing Salve', { targetSeatId: 1 }, { modeIndexes: [0] })
    expect(game.seats[0].lifeTotal).toBe(lifeBefore + 6)

    // Selenia dies -> targets opponent (seat 2) -> creates legendary Aura Curse token attached to seat 2.
    game.kill('selenia')
    game.drain(['2'])
    const curses = game.tokens(1, "Selenia's Curse")
    expect(curses).toHaveLength(1)
    expect(curses[0].attachedToSeatId).toBe(2)
    expect(curses[0].type_line).toMatch(/Legendary/i)
    expect(curses[0].type_line).toMatch(/Aura Curse/i)

    // Enchanted opponent (seat 2) losing 2 life from Shock loses 4 life instead!
    const oppLifeBefore = game.seats[1].lifeTotal
    game.run('Shock', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 4)

    // Unenchanted seat 1 losing 2 life from Shock still loses only 2 life.
    const selfLifeBefore = game.seats[0].lifeTotal
    game.run('Shock', { targetSeatId: 1 })
    expect(game.seats[0].lifeTotal).toBe(selfLifeBefore - 2)
  })

  it('The Madcap Jester: attacking exiles top card of each opponent library and grants play permission until end of your next turn with mana of any type', () => {
    const game = familyTable(cards) as any
    game.put(1, 'The Madcap Jester', 'jester')
    putLibraryCard(game, 1, 'Island', 'p1-draw-1')
    putLibraryCard(game, 1, 'Island', 'p1-draw-2')
    putLibraryCard(game, 2, 'Forest', 'opp-land')
    putLibraryCard(game, 2, 'Divination', 'opp-div')

    // Attack 1: exiles opponent's top card (Divination, {2}{U}) -> triggers Madcap Jester's 2nd ability!
    game.attack('jester')
    game.drain()
    expect(game.zone(2, 'exileCards')).toContain('opp-div')

    // Advance to postcombatMain and cast opponent's Divination spending ONLY colorless mana (anyTypeMana!).
    game.state.step = 'postcombatMain'
    zeroMana(game.seats[0])
    game.seats[0].manaCounters.colorless = 3
    const exiledDiv = game.seats[1].exileCards.find((c: any) => c.id === 'opp-div')
    const castRes: any = castSpell(
      game.seats, game.state, 1, 'opp-div', getCardSpellDefinition(exiledDiv),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' } as any,
    )
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()

    // Attack 2 (next turn): exiles opponent's Forest -> seat 1 may PLAY it as a land!
    nextTurn(game)
    nextTurn(game)
    game.find('jester').rotation = 0
    game.attack('jester')
    game.drain()
    expect(game.zone(2, 'exileCards')).toContain('opp-land')

    game.state.step = 'postcombatMain'
    const landPlay: any = playBasicLand(game.seats, game.state, 1, 'opp-land', { sourceZone: 'landImpulse' } as any)
    expect(landPlay.ok, landPlay.error).toBe(true)
    expect(game.seatOf('opp-land')).toBe(1)

    // Negative check: an opponent's own exile from library does NOT trigger Madcap Jester.
    const extraCard = putLibraryCard(game, 2, 'Shock', 'opp-self-exile')
    game.seats[1].mainDeck.pop()
    game.seats[1].exileCards.push(extraCard)
    const oppSelfEvt: any = { type: 'card-exiled', seatId: 2, cardId: 'opp-self-exile', fromZone: 'library' }
    Object.defineProperty(oppSelfEvt, 'exiledBySeatId', { value: 2, enumerable: false, configurable: true })
    game.trigger([oppSelfEvt])
    expect(game.stacked('jester')).toBe(0)
  })

  it('The Muckslinger Gang: buffs other non-attacking/non-blocking creatures +3/+3 on battlefield, creature spells on stack, and owned creature cards in all non-battlefield/stack zones including command zone', () => {
    const game = familyTable(cards) as any
    const gang = game.put(1, 'The Muckslinger Gang', 'gang')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

    const handBear = putHandCard(game, 1, 'Grizzly Bears', 'hand-bear')
    const gyBear = putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-bear')
    const libBear = putLibraryCard(game, 1, 'Grizzly Bears', 'lib-bear')
    const exileBear = { ...structuredClone(cards.get('Grizzly Bears')), id: 'exile-bear', ownerSeatId: 1 }
    game.seats[0].exileCards.push(exileBear)
    const cmdBear = { ...structuredClone(cards.get('Grizzly Bears')), id: 'cmd-bear', ownerSeatId: 1 }
    game.seats[0].commanderCard = cmdBear
    const oppHandBear = putHandCard(game, 2, 'Grizzly Bears', 'opp-hand-bear')

    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Battlefield: Gang itself stays 3/3; other idle Bear gets +3/+3 (5/5); opponent's Bear stays 2/2.
    expect(game.view(gang)).toMatchObject({ power: 3, toughness: 3 })
    expect(game.view(bear)).toMatchObject({ power: 5, toughness: 5 })
    expect(game.view(oppBear)).toMatchObject({ power: 2, toughness: 2 })

    // Off-battlefield zones you own (hand, graveyard, library, exile, command zone) all get +3/+3 (5/5).
    for (const c of [handBear, gyBear, libBear, exileBear, cmdBear]) {
      const derived = deriveCardCharacteristics(c, game.state.continuousEffects, game.seats, game.state)
      expect(derived.power, c.id).toBe(5)
      expect(derived.toughness, c.id).toBe(5)
    }
    // Opponent's creature card in hand stays 2/2.
    expect(deriveCardCharacteristics(oppHandBear, game.state.continuousEffects, game.seats, game.state).power).toBe(2)

    // Creature spell you cast on the stack gets +3/+3 (5/5).
    const castRes = game.cast('Grizzly Bears')
    expect(castRes.ok, castRes.error).toBe(true)
    const stackSpell = game.state.stack.find((s: any) => s.kind === 'spell' && s.cardSnapshot?.name === 'Grizzly Bears')
    expect(stackSpell).toBeTruthy()
    const stackDerived = deriveCardCharacteristics(stackSpell.cardSnapshot, game.state.continuousEffects, game.seats, game.state, { onStack: true, stackControllerSeatId: 1 })
    expect(stackDerived.power).toBe(5)
    expect(stackDerived.toughness).toBe(5)
    game.state.stack = []

    // While attacking, Bear loses the +3/+3 (back to 2/2)!
    game.attack('bear')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(bear)).toMatchObject({ power: 2, toughness: 2 })

    // While blocking, Bear also loses the +3/+3 (back to 2/2)!
    game.state.attackers = [{ cardId: 'opp-bear', attackerSeatId: 2, defenderSeatId: 1 }]
    game.state.blockers = [{ cardId: 'bear', blockerSeatId: 1, attackerCardId: 'opp-bear' }]
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(bear)).toMatchObject({ power: 2, toughness: 2 })
  })

  it('The Weaver King: has Shadow, mills damaged player on combat damage, and puts a creature milled from each opponent library this turn onto the battlefield under your control', () => {
    const game = familyTable(cards) as any
    const weaver = game.put(1, 'The Weaver King', 'weaver')
    const nonShadow = game.put(2, 'Grizzly Bears', 'non-shadow')
    const shadowBlocker = game.put(2, 'Dauthi Horror', 'shadow-blocker')

    // Shadow evasion: cannot be blocked by non-shadow, can be blocked by shadow.
    expect(canBlockAttacker(game.seats, game.state, nonShadow, weaver, game.seats[1])).toBe(false)
    expect(canBlockAttacker(game.seats, game.state, shadowBlocker, weaver, game.seats[1])).toBe(true)

    // Put an older creature in seat 2's graveyard (NOT from library this turn).
    putGraveyardCard(game, 2, 'Grizzly Bears', 'old-gy-bear')
    // Seed seat 2's library top 3 cards (top is last element): Hill Giant + 2 Islands.
    putLibraryCard(game, 2, 'Island', 'opp-lib-1')
    putLibraryCard(game, 2, 'Hill Giant', 'opp-milled-giant')
    putLibraryCard(game, 2, 'Island', 'opp-lib-3')

    // Weaver King attacks unblocked and deals 3 combat damage to seat 2.
    game.attack('weaver')
    game.dealCombatDamage('combatDamage')
    game.drain()

    // Seat 2 milled 3 cards; Hill Giant was put onto the battlefield under SEAT 1's control; old-gy-bear stayed in seat 2's graveyard!
    expect(game.seatOf('opp-milled-giant')).toBe(1)
    expect(game.zone(2, 'graveyardCards')).toContain('old-gy-bear')
    expect(game.zone(2, 'graveyardCards')).toContain('opp-lib-1')
    expect(game.zone(2, 'graveyardCards')).toContain('opp-lib-3')
  })

  it("Tresserhorn's Lord, Returned: sacrifices self if cost declined/unpayable, keeps self if 3 creatures + 3 life + opponent draws 3 paid, and draws on every creature you sacrifice", () => {
    // Scenario A: fewer than 3 creatures -> forced to sacrifice self (indestructible doesn't stop sacrifice!), triggers draw 1.
    {
      const game = familyTable(cards) as any
      putLibraryCard(game, 1, 'Island', 'p1-l1')
      const handBefore = game.seats[0].handCards.length
      game.enter("Tresserhorn's Lord, Returned", 'lord', 1)
      game.drain(['2'])
      expect(game.zone(1, 'graveyardCards')).toContain('lord')
      expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    }

    // Scenario B: 3 other creatures + >= 3 life -> pay cost -> sacrifices 3 creatures, loses 3 life, opponent draws 3, Lord stays, seat 1 draws 3!
    {
      const game = familyTable(cards) as any
      for (let i = 1; i <= 5; i += 1) {
        putLibraryCard(game, 1, 'Island', `p1-d-${i}`)
        putLibraryCard(game, 2, 'Forest', `p2-d-${i}`)
      }
      game.put(1, 'Grizzly Bears', 'fodder-1')
      game.put(1, 'Grizzly Bears', 'fodder-2')
      game.put(1, 'Grizzly Bears', 'fodder-3')
      const p1LifeBefore = game.seats[0].lifeTotal
      const p1HandBefore = game.seats[0].handCards.length
      const p2HandBefore = game.seats[1].handCards.length

      game.enter("Tresserhorn's Lord, Returned", 'lord', 1)
      drainWithTriggers(game, ['2', 'yes', ['fodder-1', 'fodder-2', 'fodder-3']])

      expect(game.seatOf('lord')).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['fodder-1', 'fodder-2', 'fodder-3']))
      expect(game.seats[0].lifeTotal).toBe(p1LifeBefore - 3)
      expect(game.seats[1].handCards.length).toBe(p2HandBefore + 3)
      expect(game.seats[0].handCards.length).toBe(p1HandBefore + 3)
    }
  })

  it('Tsagan, Raider Warlord: starts your engines, buffs +1/+0 per creature with first/double strike on attack, and at max speed has deathtouch + grants other creatures first strike', () => {
    const game = familyTable(cards) as any
    const tsagan = game.enter('Tsagan, Raider Warlord', 'tsagan', 1)
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    game.drain()

    // Start your engines! sets seat 1's speed to 1.
    expect(game.seats[0].speed).toBe(1)

    // Before max speed: Tsagan has Double Strike (no Deathtouch); Bear has no First Strike.
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(tsagan).keywords.some((k: string) => /deathtouch/i.test(k))).toBe(false)
    expect(game.view(bear).keywords.some((k: string) => /first strike/i.test(k))).toBe(false)

    // Attack before max speed -> only 1 creature with first/double strike (Tsagan) -> +1/+0 to creatures you control.
    tsagan.enteredTurnNumber = 0
    game.state.cardsEnteredOrChangedControlThisTurn = []
    game.attack('tsagan')
    game.drain()
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(tsagan).power).toBe(2) // 1 + 1
    expect(game.view(bear).power).toBe(3) // 2 + 1

    // Reach max speed (4) on next turn -> Tsagan gains deathtouch, Bear gains first strike!
    nextTurn(game)
    nextTurn(game)
    game.seats[0].speed = 4
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(tsagan).keywords.some((k: string) => /deathtouch/i.test(k))).toBe(true)
    expect(game.view(bear).keywords.some((k: string) => /first strike/i.test(k))).toBe(true)

    // Attack at max speed -> 2 creatures with first/double strike (Tsagan + Bear) -> +2/+0!
    tsagan.rotation = 0
    game.attack('tsagan')
    game.drain()
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.view(tsagan).power).toBe(3) // 1 + 2
    expect(game.view(bear).power).toBe(4) // 2 + 2
  })

  it('Uugguu, the Omniplasm: when another nontoken Ooze dies, creates two 2/2 nonlegendary token copies; ignores tokens, non-Oozes, and itself', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Uugguu, the Omniplasm', 'uugguu')
    game.put(1, 'Experiment Kraj', 'kraj') // 4/6 Legendary Creature — Ooze Mutant
    game.put(1, 'Grizzly Bears', 'bear')

    // Non-Ooze dying does NOT trigger Uugguu.
    game.kill('bear')
    expect(game.stacked('uugguu')).toBe(0)

    // Another nontoken Legendary Ooze (4/6 Experiment Kraj) dies -> creates TWO 2/2 nonlegendary token copies!
    game.kill('kraj')
    game.drain()
    const copies = game.tokens(1, 'Experiment Kraj')
    expect(copies).toHaveLength(2)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    for (const copy of copies) {
      const view = game.view(copy)
      expect(view.power).toBe(2)
      expect(view.toughness).toBe(2)
      expect(view.typeLine).not.toMatch(/\bLegendary\b/i)
    }

    // One of those token Ooze copies dying does NOT trigger Uugguu (token: false).
    game.kill(copies[0].id)
    expect(game.stacked('uugguu')).toBe(0)

    // Uugguu itself dying does NOT trigger Uugguu (another: true).
    game.kill('uugguu')
    expect(game.stacked('uugguu')).toBe(0)
  })

  it('Yume, Chronicler of Valor: grants Assist to first spell on your turn only, and draws a card for you and the assisting player when assisted', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Yume, Chronicler of Valor', 'yume')
    for (let i = 1; i <= 6; i += 1) {
      putLibraryCard(game, 1, 'Island', `p1-y-${i}`)
      putLibraryCard(game, 2, 'Forest', `p2-y-${i}`)
    }

    // 1) First spell on seat 1's turn (Divination, {2}{U}) with assist from seat 2 paying {1}:
    game.state.activeSeatId = 1
    game.state.step = 'precombatMain'
    zeroMana(game.seats[0])
    zeroMana(game.seats[1])
    game.seats[0].manaCounters.blue = 1
    game.seats[0].manaCounters.colorless = 1
    game.seats[1].manaCounters.colorless = 1
    const div1 = putHandCard(game, 1, 'Divination', 'div-1')
    const p1HandBefore = game.seats[0].handCards.length - 1 // excluding div-1 once cast
    const p2HandBefore = game.seats[1].handCards.length

    refreshBattlefieldRuleEffects(game.seats, game.state)
    const cast1: any = castSpell(
      game.seats, game.state, 1, 'div-1', getCardSpellDefinition(div1),
      {}, getBattlefieldTriggeredAbilities, { assistPayments: [{ seatId: 2, amount: 1 }] } as any,
    )
    expect(cast1.ok, cast1.error).toBe(true)
    expect(game.seats[1].manaCounters.colorless).toBe(0)
    game.trigger(cast1.events ?? [])
    game.drain()
    // Seat 1 drew 1 (Yume) + 2 (Divination) = +3; seat 2 drew 1 (Yume)!
    expect(game.seats[0].handCards.length).toBe(p1HandBefore + 3)
    expect(game.seats[1].handCards.length).toBe(p2HandBefore + 1)

    // 2) Second spell on the same turn does NOT have Assist -> assistPayments rejected!
    game.seats[0].manaCounters.blue = 1
    game.seats[0].manaCounters.colorless = 1
    game.seats[1].manaCounters.colorless = 1
    const div2 = putHandCard(game, 1, 'Divination', 'div-2')
    const cast2: any = castSpell(
      game.seats, game.state, 1, 'div-2', getCardSpellDefinition(div2),
      {}, getBattlefieldTriggeredAbilities, { assistPayments: [{ seatId: 2, amount: 1 }] } as any,
    )
    expect(cast2.ok).toBe(false)

    // 3) Next turn (seat 2's turn): seat 1's spell does NOT have Assist (only during YOUR turns)!
    nextTurn(game)
    expect(game.state.activeSeatId).toBe(2)
    game.seats[0].manaCounters.blue = 1
    game.seats[0].manaCounters.colorless = 2
    game.seats[1].manaCounters.colorless = 1
    const fof = putHandCard(game, 1, 'Fact or Fiction', 'fof-opp-turn')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const castOppTurn: any = castSpell(
      game.seats, game.state, 1, 'fof-opp-turn', getCardSpellDefinition(fof),
      {}, getBattlefieldTriggeredAbilities, { assistPayments: [{ seatId: 2, amount: 1 }] } as any,
    )
    expect(castOppTurn.ok).toBe(false)

    // 4) Back on seat 1's next turn: casting first spell WITHOUT assist does NOT trigger Yume draw.
    nextTurn(game)
    expect(game.state.activeSeatId).toBe(1)
    game.state.step = 'precombatMain'
    game.seats[0].manaCounters.blue = 1
    game.seats[0].manaCounters.colorless = 2
    const divNoAssist = putHandCard(game, 1, 'Divination', 'div-no-assist')
    const p2HandNoAssist = game.seats[1].handCards.length
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const castNoAssist: any = castSpell(
      game.seats, game.state, 1, 'div-no-assist', getCardSpellDefinition(divNoAssist),
      {}, getBattlefieldTriggeredAbilities, {} as any,
    )
    expect(castNoAssist.ok, castNoAssist.error).toBe(true)
    game.trigger(castNoAssist.events ?? [])
    expect(game.stacked('yume')).toBe(0)
    game.drain()
    expect(game.seats[1].handCards.length).toBe(p2HandNoAssist)
  })

  it('Zagorka, Mother of Sanctum: each player may create a tapped Sanctum land token on your end step; opponents who accept cannot attack you during their next turn', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Zagorka, Mother of Sanctum', 'zagorka')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

    // Advance to seat 1's end step: BOTH seat 1 and seat 2 accept Sanctum!
    game.state.activeSeatId = 1
    game.step('postcombatMain', 1)
    game.drain(['yes', 'yes'])

    const p1Sanctums = game.tokens(1, 'Sanctum')
    const p2Sanctums = game.tokens(2, 'Sanctum')
    expect(p1Sanctums).toHaveLength(1)
    expect(p2Sanctums).toHaveLength(1)
    expect(p1Sanctums[0].rotation).toBe(90) // enters tapped
    expect(p2Sanctums[0].rotation).toBe(90)

    // Sanctum can tap for any color once untapped!
    p1Sanctums[0].rotation = 0
    zeroMana(game.seats[0])
    const tapSanctum = game.activate(p1Sanctums[0].id, { color: 'green' })
    expect(tapSanctum.ok, tapSanctum.error).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(21) // game.activate resets mana to 20, then adds 1 green

    // Advance to seat 2's next turn -> seat 2 CANNOT attack seat 1!
    nextTurn(game)
    expect(game.state.activeSeatId).toBe(2)
    game.state.step = 'declareAttackers'
    game.state.prioritySeatId = 2
    oppBear.rotation = 0
    oppBear.enteredTurnNumber = 0
    delete oppBear.controlChangedTurnNumber
    const blockedAttack: any = declareAttacker(game.seats, game.state, 2, 'opp-bear', 1)
    expect(blockedAttack.ok).toBe(false)

    // End seat 2's turn -> next seat 1 end step, seat 2 DECLINES -> on seat 2's following turn, seat 2 CAN attack seat 1!
    nextTurn(game)
    expect(game.state.activeSeatId).toBe(1)
    game.step('postcombatMain', 1)
    game.drain(['no', 'no'])
    expect(game.tokens(2, 'Sanctum')).toHaveLength(1) // still only 1

    nextTurn(game)
    expect(game.state.activeSeatId).toBe(2)
    game.state.step = 'declareAttackers'
    game.state.prioritySeatId = 2
    oppBear.rotation = 0
    const allowedAttack: any = declareAttacker(game.seats, game.state, 2, 'opp-bear', 1)
    expect(allowedAttack.ok, allowedAttack.error).toBe(true)
  })
})
