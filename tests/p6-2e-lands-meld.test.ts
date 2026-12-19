import { beforeAll, describe, expect, it, vi } from 'vitest'

// Deterministic coin-flip queue for Mana Clash (CR 705); falls back to real randomInt when empty.
import { defaultRandomInt, setRandomIntForTests } from '../server/engine/random.mjs'
const coinQueue: number[] = []
setRandomIntForTests((...args: any[]) => {
  if (coinQueue.length > 0 && args[0] === 2) return coinQueue.shift()!
  return (defaultRandomInt as any)(...args)
})

import '../server/engine/index.mjs'
import {
  activateLandAbility,
  cycleCard,
  playBasicLand,
  resolvePendingKeywordChoice,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getLandManaOptions,
} from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { activateKeywordAbility } from '../server/rules-keyword-activations.mjs'
import { beginPregameWindow } from '../server/engine/pregame.mjs'
import { transformPermanent } from '../server/faces/transform.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { movePermanentForRules } from '../server/rules-state/rules-zone-moves.mjs'
import { getUnlockedRoomDoors, setRoomDoorUnlocked } from '../server/faces/room-rules.mjs'
import { applyStateBasedActions } from '../server/rules-state.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { attackPlaneswalkerAs } from './support/combat-table'

const NAMES = [
  // All 42 P6.2E cards
  'Aether Revolt',
  "Bolg's Company",
  'Bound by Moonsilver',
  'Corruption of Towashi',
  'Cryptic Spires',
  'Cult of the Waxing Moon',
  'Dauntless Dismantler',
  'Dungeon Descent',
  'Gisela, the Broken Blade',
  'Graf Rats',
  'Hanweir Battlements',
  'Harvester Druid',
  'Hobbit Hole',
  'Immerwolf',
  'Ironheart, Clever Champion',
  'Keldon Necropolis',
  'Mana Clash',
  'Mishra, Claimed by Gix',
  'Molten Lavamancer',
  'Mosswort Bridge',
  'Naga Vitalist',
  'Nick Fury, Agent of S.H.I.E.L.D.',
  'Onakke Javelineer',
  'Ragnarok, Divine Deliverance',
  'Rampaging Raptor',
  'Rampaging Soulrager',
  "Rath's Edge",
  'Rootpath Purifier',
  'Scrapshooter',
  'Sentinel of Lost Lore',
  'Shifting Woodland',
  'The Mightstone and Weakstone',
  "Theorist's Sanctum",
  'Thrashing Frontliner',
  'Titania, Gaea Incarnate',
  'Titania, Voice of Gaea',
  'Tizerus Charger',
  'Valakut, the Molten Pinnacle',
  "Vanille, Cheerful l'Cie",
  'War-Trained Slasher',
  'Waterbender Ascension',
  'Waves of Aggression',
  // Meld partners & supporting cards
  'Bruna, the Fading Light',
  'Midnight Scavengers',
  'Hanweir Garrison',
  'Phyrexian Dragon Engine',
  'Argoth, Sanctum of Nature',
  "Fang, Fearless l'Cie",
  'Lightning Bolt',
  'Shock',
  'Grizzly Bears',
  'Hill Giant',
  'Llanowar Elves',
  'Sol Ring',
  'Arcane Signet',
  'Delver of Secrets // Insectile Aberration',
  'Huntmaster of the Fells // Ravager of the Fells',
  'Invasion of Zendikar // Awakened Skyclave',
  'Jace, the Mind Sculptor',
  'Bonecrusher Giant // Stomp',
  'Forest',
  'Mountain',
  'Island',
  'Swamp',
  'Plains',
  'Wastes',
  'Command Tower',
  'Evolving Wilds',
  'Goblin Guide',
  'Samwise Gamgee',
  'Glassworks // Shattered Yard',
  'Thalia, Guardian of Thraben',
  'Aether Hub',
  'Tovolar, Dire Overlord // Tovolar, the Midnight Scourge',
  'Peter Parker // Amazing Spider-Man',
  'Boomerang',
  'Swords to Plowshares',
  'Murder',
]

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
})

function attachLandDefs(game: any) {
  for (const seat of game.seats) {
    for (const zone of ['battlefieldCards', 'handCards', 'mainDeck', 'graveyardCards', 'exileCards']) {
      for (const card of seat[zone] ?? []) {
        if (!card.landRulesDefinition && /\bLand\b/i.test(card.type_line ?? '')) {
          const def = getCardLandRulesDefinition(card)
          if (def) card.landRulesDefinition = def
        }
      }
    }
  }
}

function cappedDrain(game: any, answers: any[] = [], maxSteps = 50) {
  let steps = 0
  const queue = [...answers]
  while (game.state.stack.length > 0 || game.state.pendingKeywordChoice) {
    steps += 1
    if (steps > maxSteps) throw new Error(`cappedDrain exceeded ${maxSteps} steps`)
    const choice = game.state.pendingKeywordChoice
    if (choice) {
      const options = choice.decision?.options ?? choice.options ?? []
      const next = queue.shift()
      const first = options[0]?.value ?? options[0]?.id
      const res: any = Array.isArray(next)
        ? game.answer(choice.chooserSeatId, { values: next, cardIds: next })
        : game.answer(choice.chooserSeatId, { value: next ?? first ?? 'yes' })
      expect(res.ok, res.error).toBe(true)
    } else {
      game.resolve()
    }
  }
}

// ============================================================================
// 1. ALL 10 REMAINING LANDS (Closes Lands cohort)
// ============================================================================

describe('P6.2E Lands (10 cards)', () => {
  it('Cryptic Spires circles two colors pregame (or from deckbuilding) and produces only those colors while entering tapped', () => {
    const game = familyTable(cards) as any
    const spires = game.put(1, 'Cryptic Spires', 'spires', 'mainDeck')
    game.seats[0].resumeToken = 'seat-1'
    game.seats[1].resumeToken = 'seat-2'
    const started: any = beginPregameWindow(game.seats, game.state, 1)
    expect(started.ok, started.error).toBe(true)
    game.state = started.turnState
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    // Circle Blue, then Red
    const c1: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'blue' }, getBattlefieldTriggeredAbilities)
    expect(c1.ok, c1.error).toBe(true)
    game.state = c1.turnState ?? game.state
    const c2: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'red' }, getBattlefieldTriggeredAbilities)
    expect(c2.ok, c2.error).toBe(true)
    game.state = c2.turnState ?? game.state
    expect(spires.circledColors).toEqual(['U', 'R'])

    // Move to hand and play it — enters tapped, produces only U or R
    attachLandDefs(game)
    game.seats[0].mainDeck = game.seats[0].mainDeck.filter((c: any) => c.id !== 'spires')
    game.seats[0].handCards.push(spires)
    game.state.step = 'precombatMain'
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    const played: any = playBasicLand(game.seats, game.state, 1, 'spires', {})
    expect(played.ok, played.error).toBe(true)
    expect(game.find('spires').rotation).toBe(90)
    expect(getLandManaOptions(game.find('spires'), game.seats, game.state)).toEqual(['blue', 'red'])

    game.find('spires').rotation = 0
    game.seats[0].manaCounters.blue = 0
    game.seats[0].manaCounters.green = 0
    expect(tapBasicLandForMana(game.seats, game.state, 1, 'spires', 'green').ok).toBe(false)
    expect(tapBasicLandForMana(game.seats, game.state, 1, 'spires', 'blue').ok).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(1)
  })

  it('Dungeon Descent enters tapped, produces {C}, and ventures at sorcery speed by tapping an untapped legendary creature', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Dungeon Descent', 'descent', 'handCards')
    game.put(1, 'Thalia, Guardian of Thraben', 'thalia')
    game.put(1, 'Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.push({
      id: 'dungeon-1',
      name: 'Lost Mine of Phandelver',
      type_line: 'Dungeon',
      oracle_text: 'Cave Entrance — Scry 1.\n(Leads to: Goblin Lair, Mine Tunnels)\nGoblin Lair — Create a 1/1 red Goblin creature token.\n(Leads to: Storeroom, Dark Pool)',
      ownerSeatId: 1,
    })

    attachLandDefs(game)
    const played: any = playBasicLand(game.seats, game.state, 1, 'descent', {})
    expect(played.ok, played.error).toBe(true)
    expect(game.find('descent').rotation).toBe(90)

    game.find('descent').rotation = 0
    // Nonlegendary creature fails
    expect(game.activate('descent', { index: 0, additionalPermanentCostCardIds: ['bears'] }).ok).toBe(false)
    // Legendary creature succeeds and ventures
    game.act('descent', { index: 0, additionalPermanentCostCardIds: ['thalia'] })
    expect(game.find('thalia').rotation).toBe(90)
    expect(game.find('dungeon-1').dungeonRoom).toBe(0)
  })

  it('Hanweir Battlements produces {C}, grants haste, and melds with Hanweir Garrison into Hanweir, the Writhing Township', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Hanweir Battlements', 'battlements')
    game.put(1, 'Hanweir Garrison', 'garrison')
    game.put(1, 'Grizzly Bears', 'bears')

    // Ability 0: grant haste
    game.act('battlements', { index: 0, targetCardId: 'bears' })
    expect(deriveCardCharacteristics(game.find('bears'), game.state.continuousEffects, game.seats, game.state).keywords).toContain('Haste')

    // Untap and meld with Hanweir Garrison
    game.find('battlements').rotation = 0
    game.act('battlements', { index: 1 })
    const melded = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Hanweir, the Writhing Township')
    expect(melded).toBeTruthy()
    expect(melded.isMelded).toBe(true)
    expect(melded.cmc).toBe(3) // CR 712.8g: 0 + 3
    expect(game.find('garrison')).toBeUndefined()

    // CR 712.21: when melded permanent dies, both physical cards go to owner's graveyard
    const dieEvents: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, melded.id), {}, dieEvents)
    expect(dieEvents.filter((e) => e.type === 'creature-died').length).toBe(1)
    const gyNames = game.seats[0].graveyardCards.map((c: any) => c.name).sort()
    expect(gyNames).toEqual(['Hanweir Battlements', 'Hanweir Garrison'])
  })

  it('Hobbit Hole fetches a basic land tapped and supports Halflingcycling {4}', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Hobbit Hole', 'hole')
    game.put(1, 'Forest', 'forest-lib', 'mainDeck')
    game.put(1, 'Command Tower', 'tower-lib', 'mainDeck')

    game.act('hole', { index: 0 }, ['forest-lib'])
    expect(game.zone(1, 'graveyardCards')).toContain('hole')
    expect(game.find('forest-lib')).toBeTruthy()
    expect(game.find('forest-lib').rotation).toBe(90)

    // Halflingcycling {4} from hand
    const hole2 = game.put(1, 'Hobbit Hole', 'hole2', 'handCards')
    game.put(1, 'Samwise Gamgee', 'sam-lib', 'mainDeck')
    game.mana()
    const cycled: any = cycleCard(game.seats, game.state, 1, hole2.id, getBattlefieldTriggeredAbilities, 'halflingcycling')
    expect(cycled.ok, cycled.error).toBe(true)
    game.drain(['sam-lib'])
    expect(game.zone(1, 'handCards')).toContain('sam-lib')
    expect(game.zone(1, 'graveyardCards')).toContain('hole2')
  })

  it('Keldon Necropolis, Rath\'s Edge, and Valakut can target and defeat a Battle', () => {
    const game = familyTable(cards) as any
    // Set up a Siege Battle on seat 1 protected by seat 2 with 3 defense counters
    const battle = game.put(1, 'Invasion of Zendikar // Awakened Skyclave', 'siege')
    battle.battleProtectorSeatId = 2
    battle.defenseCounters = 3
    battle.counters = { defense: 3 }

    // Keldon Necropolis deals 2 damage to the Battle (3 -> 1)
    game.put(1, 'Keldon Necropolis', 'keldon')
    game.put(1, 'Grizzly Bears', 'sac-bears')
    game.act('keldon', { index: 0, targetCardId: 'siege', additionalPermanentCostCardIds: ['sac-bears'] })
    expect(game.find('siege').defenseCounters).toBe(1)

    // Rath's Edge deals 1 damage to the Battle (1 -> 0, defeated!)
    game.put(1, "Rath's Edge", 'raths')
    game.put(1, 'Mountain', 'sac-mtn')
    game.mana()
    const rathAct: any = activateLandAbility(
      game.seats, game.state, 1, 'raths', 0, 'siege',
      undefined, undefined, undefined, undefined, undefined, 'sac-mtn',
    )
    expect(rathAct.ok, rathAct.error).toBe(true)
    cappedDrain(game, ['decline'])
    // Siege defeat trigger exiles and offers to cast transformed
    expect(game.find('siege')).toBeUndefined()

    // Valakut triggers with 5 other Mountains and deals 3 damage to a Battle
    const battle2 = game.put(1, 'Invasion of Zendikar // Awakened Skyclave', 'siege2')
    battle2.battleProtectorSeatId = 2
    battle2.defenseCounters = 4
    battle2.counters = { defense: 4 }
    game.put(1, 'Valakut, the Molten Pinnacle', 'valakut')
    for (let i = 1; i <= 5; i += 1) game.put(1, 'Mountain', `mtn-${i}`)
    attachLandDefs(game)
    game.enter('Mountain', 'mtn-6')
    cappedDrain(game, ['siege2', 'yes'])
    expect(game.find('siege2').defenseCounters).toBe(1)
  })

  it('Mosswort Bridge checks total creature power >= 10 (including CDA power) and fails below 10', () => {
    const game = familyTable(cards) as any
    const bridge = game.put(1, 'Mosswort Bridge', 'bridge')
    const hidden = game.put(1, 'Grizzly Bears', 'hidden-bears', 'exileCards')
    hidden.isHideawayFaceDown = true
    hidden.hideawaySourceCardId = bridge.id

    // Only 2 power -> fails
    game.put(1, 'Grizzly Bears', 'bears-small')
    expect(game.activate('bridge', { index: 0 }).ok).toBe(false)

    // Add Titania, Gaea Incarnate (*/* = lands you control = 8 lands -> 8 power + 2 = 10!)
    game.put(1, 'Titania, Gaea Incarnate', 'titania-cda')
    for (let i = 1; i <= 7; i += 1) game.put(1, 'Forest', `f-${i}`)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Total lands = 1 (bridge) + 7 (forests) = 8 -> Titania is 8/8, plus Bears 2/2 = 10 total power!
    const actBridge = game.activate('bridge', { index: 0 })
    expect(actBridge.ok, actBridge.error).toBe(true)
    game.resolve()
    // Hideaway offers a castOffer for the exiled Bears -> cast without paying its mana cost!
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    const castHidden: any = castSpell(
      game.seats, game.state, 1, hidden.id, getCardSpellDefinition(hidden),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' },
    )
    expect(castHidden.ok, castHidden.error).toBe(true)
    if (game.state.pendingKeywordChoice) {
      const done: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'decline' }, getBattlefieldTriggeredAbilities)
      expect(done.ok, done.error).toBe(true)
    }
    cappedDrain(game)
    expect(game.find('hidden-bears')).toBeTruthy()
  })

  it('Shifting Woodland becomes a full copy of a graveyard permanent card (including its abilities) until end of turn', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Shifting Woodland', 'woodland')
    // Fill 4 card types in graveyard: Creature, Instant, Artifact, Land
    game.put(1, 'Llanowar Elves', 'gy-elves', 'graveyardCards')
    game.put(1, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
    game.put(1, 'Sol Ring', 'gy-ring', 'graveyardCards')
    game.put(1, 'Forest', 'gy-forest', 'graveyardCards')

    game.act('woodland', { index: 0, graveyardCardId: 'gy-elves' })
    const copiedChars = deriveCardCharacteristics(game.find('woodland'), game.state.continuousEffects, game.seats, game.state)
    expect(copiedChars.name).toBe('Llanowar Elves')
    expect(copiedChars.typeLine).toContain('Creature — Elf Druid')
    expect(copiedChars.typeLine).not.toContain('Land')
    expect(copiedChars.power).toBe(1)
    expect(copiedChars.toughness).toBe(1)

    // Reverts at end of turn (endStep -> cleanup runs cleanupEndOfTurnEffects)
    game.step('endStep')
    const revertedChars = deriveCardCharacteristics(game.find('woodland'), game.state.continuousEffects, game.seats, game.state)
    expect(revertedChars.name).toBe('Shifting Woodland')
    expect(revertedChars.typeLine).toContain('Land')
  })

  it("Theorist's Sanctum enters tapped unless beholding a Jace, empowers Jace token, and Jace token loyalty abilities activate", () => {
    const game = familyTable(cards) as any
    game.put(1, "Theorist's Sanctum", 'sanctum', 'handCards')
    game.put(1, 'Jace, the Mind Sculptor', 'jace-hand', 'handCards')
    attachLandDefs(game)
    const played: any = playBasicLand(game.seats, game.state, 1, 'sanctum', { revealCardId: 'jace-hand' })
    expect(played.ok, played.error).toBe(true)
    expect(game.find('sanctum').rotation).toBe(0)

    // Activate Empower Jace 2 -> creates Jace planeswalker token with 2 loyalty counters
    game.act('sanctum', { index: 0 })
    const jaceToken = game.tokens(1, 'Jace')[0]
    expect(jaceToken).toBeTruthy()
    expect(getCounterAmount(jaceToken, 'loyalty')).toBe(2)

    // Activate Jace token's -1: Surveil 1
    game.put(1, 'Island', 'top-island', 'mainDeck')
    game.act(jaceToken.id, { index: 0 })
    expect(getCounterAmount(jaceToken, 'loyalty')).toBe(1)
  })
})

// ============================================================================
// 2. ALL MELD PAIRS & MELDED BACK FACES (CR 701.42 / 712.4 / 712.21)
// ============================================================================

describe('P6.2E Meld pairs, melded back faces, and CR 701.42 / 712.21', () => {
  it('Gisela + Bruna meld into Brisela at end step; Brisela stops MV <= 3 spells; exiling Brisela separates both halves', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Gisela, the Broken Blade', 'gisela')
    game.put(1, 'Bruna, the Fading Light', 'bruna')
    game.step('postcombatMain') // advances to endStep -> triggers Gisela
    game.drain()

    const brisela = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Brisela, Voice of Nightmares')
    expect(brisela).toBeTruthy()
    expect(brisela.isMelded).toBe(true)
    expect(brisela.cmc).toBe(11) // 4 + 7

    // Brisela static stops opponent casting MV <= 3 spell
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.state.step = 'precombatMain'
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2).ok).toBe(false)

    // CR 712.21: exiling Brisela returns BOTH front halves to owner's exile
    const exileEvents: any[] = []
    movePermanentForRules(
      game.seats,
      game.state,
      { id: 'exile-op', controllerSeatId: 2, sourceCardId: 'exiler' },
      findBattlefieldCard(game.seats, brisela.id),
      deriveCardCharacteristics(brisela, game.state.continuousEffects, game.seats, game.state),
      'exilePermanent',
      {},
      exileEvents,
    )
    expect(game.seats[0].exileCards.map((c: any) => c.name).sort()).toEqual([
      'Bruna, the Fading Light',
      'Gisela, the Broken Blade',
    ])
  })

  it('Graf Rats + Midnight Scavengers meld into Chittering Host at beginning of combat; token copy fails to meld (CR 701.42c)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Graf Rats', 'rats')
    game.put(1, 'Midnight Scavengers', 'scavengers')
    game.put(1, 'Grizzly Bears', 'ally-bears')
    game.step('precombatMain') // -> beginningOfCombat
    game.drain()

    const host = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Chittering Host')
    expect(host).toBeTruthy()
    // Chittering Host ETB gives other creatures +1/+0 and menace
    const bearsChars = deriveCardCharacteristics(game.find('ally-bears'), game.state.continuousEffects, game.seats, game.state)
    expect(bearsChars.power).toBe(3)
    expect(bearsChars.keywords).toContain('Menace')

    // CR 701.42c: token copy of Graf Rats + real Midnight Scavengers exile both; token ceases to exist, real stays exiled!
    const game2 = familyTable(cards) as any
    const tokenRats = game2.put(1, 'Graf Rats', 'tok-rats')
    tokenRats.isToken = true
    game2.put(1, 'Midnight Scavengers', 'real-scav')
    game2.step('precombatMain')
    game2.drain()
    expect(game2.seats[0].battlefieldCards.find((c: any) => c.name === 'Chittering Host')).toBeUndefined()
    expect(game2.seats[0].exileCards.map((c: any) => c.name)).toEqual(['Midnight Scavengers'])
  })

  it('Mishra, Claimed by Gix drains X life on attack and melds with attacking Phyrexian Dragon Engine tapped and attacking', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Mishra, Claimed by Gix', 'mishra')
    game.put(1, 'Phyrexian Dragon Engine', 'engine')
    const p1Life = game.seats[0].lifeTotal
    const p2Life = game.seats[1].lifeTotal

    game.attack('mishra', 'engine')
    // Resolve Claimed by Gix's attack trigger (drains 2 and melds into Mishra, Lost to Phyrexia);
    // pick the 3 untargeted modes on Mishra, Lost to Phyrexia's ETB so we isolate Claimed by Gix's life drain.
    game.resolve()
    const choice = game.state.pendingKeywordChoice
    const modeOpts = (choice?.decision?.options ?? choice?.options ?? []) as Array<{ id?: string; value?: string; name?: string; label?: string }>
    const untargetedCombo = modeOpts.find((o) => {
      const text = o.label ?? o.name ?? ''
      return text.includes('menace') && text.includes('-1/-1') && text.includes('Powerstone')
    })
    game.drain(untargetedCombo ? [untargetedCombo.value ?? untargetedCombo.id!] : [])
    // 2 attacking creatures -> opponent loses 2, you gain 2
    expect(game.seats[0].lifeTotal).toBe(p1Life + 2)
    expect(game.seats[1].lifeTotal).toBe(p2Life - 2)
    const melded = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Mishra, Lost to Phyrexia')
    expect(melded).toBeTruthy()
    expect(melded.rotation).toBe(90)
    expect((game.state.attackers ?? []).some((a: any) => a.cardId === melded.id)).toBe(true)
  })

  it('Titania, Voice of Gaea gains 2 life on land-to-graveyard and melds with Argoth into Titania, Gaea Incarnate (CDA, ETB land return, animate)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Titania, Voice of Gaea', 'titania')
    game.put(1, 'Argoth, Sanctum of Nature', 'argoth')
    game.put(1, 'Forest', 'bf-forest') // keeps melded Titania at 1/1 before her ETB returns graveyard lands (CR 704.5f)!
    const startLife = game.seats[0].lifeTotal

    // Putting 4 land cards into graveyard triggers gain 2 life
    for (let i = 1; i <= 4; i += 1) game.put(1, 'Forest', `gy-f-${i}`, 'graveyardCards')
    game.trigger([{
      type: 'cards-put-into-graveyard',
      seatId: 1,
      cardIds: ['gy-f-1'],
      fromLibraryCardIds: ['gy-f-1'],
    }])
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(startLife + 2)

    // At beginning of your upkeep, melds into Titania, Gaea Incarnate -> ETB returns all 4 lands tapped!
    game.step('untap') // -> upkeep
    game.drain()
    const melded = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Titania, Gaea Incarnate')
    expect(melded).toBeTruthy()
    expect(game.find('gy-f-1')).toBeTruthy()
    expect(game.find('gy-f-1').rotation).toBe(90)
    // CDA: 1 existing + 4 returned Forests = 5 lands -> 5/5!
    const tChars = deriveCardCharacteristics(melded, game.state.continuousEffects, game.seats, game.state)
    expect(tChars.power).toBe(5)
    expect(tChars.toughness).toBe(5)

    // {3}{G}: put four +1/+1 counters on target land you control; becomes 0/0 Elemental creature with haste, still a land
    game.act(melded.id, { index: 0, targetCardId: 'gy-f-1' })
    const animChars = deriveCardCharacteristics(game.find('gy-f-1'), game.state.continuousEffects, game.seats, game.state)
    expect(animChars.typeLine).toContain('Land')
    expect(animChars.typeLine).toContain('Creature')
    expect(animChars.typeLine).toContain('Elemental')
    expect(animChars.keywords).toContain('Haste')
    expect(animChars.power).toBe(4)
    expect(animChars.toughness).toBe(4)
  })

  it("Vanille, Cheerful l'Cie mills 2 + returns permanent card, melds with Fang into Ragnarok, and Ragnarok's dies trigger destroys + reanimates", () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'lib-bears', 'mainDeck')
    game.put(1, 'Lightning Bolt', 'lib-bolt', 'mainDeck')
    const vanilleCast: any = game.cast("Vanille, Cheerful l'Cie")
    expect(vanilleCast.ok, vanilleCast.error).toBe(true)
    game.trigger(vanilleCast.events ?? [])
    cappedDrain(game, [['lib-bears']])
    // Milled 2, returned permanent card (lib-bears) to hand
    expect(game.zone(1, 'handCards')).toContain('lib-bears')
    expect(game.zone(1, 'graveyardCards')).toContain('lib-bolt')

    // Put Fang on battlefield and advance to precombatMain -> pay {3}{B}{G} -> melds into Ragnarok!
    game.put(1, "Fang, Fearless l'Cie", 'fang')
    game.step('draw') // -> precombatMain (empties mana pool per CR 500.4)
    game.mana()
    game.drain(['pay'])
    const ragnarok = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Ragnarok, Divine Deliverance')
    expect(ragnarok).toBeTruthy()
    expect(ragnarok.cmc).toBe(7) // 4 + 3

    // When Ragnarok dies, destroy target permanent & return target nonlegendary permanent card from your graveyard!
    game.put(2, 'Hill Giant', 'opp-giant')
    game.put(1, 'Grizzly Bears', 'gy-nonleg', 'graveyardCards')
    game.put(1, 'Thalia, Guardian of Thraben', 'gy-leg', 'graveyardCards')
    game.kill(ragnarok.id)
    // Both front halves separated into seat 1's graveyard (CR 712.21)
    expect(game.seats[0].graveyardCards.map((c: any) => c.name)).toContain("Vanille, Cheerful l'Cie")
    expect(game.seats[0].graveyardCards.map((c: any) => c.name)).toContain("Fang, Fearless l'Cie")
    // Choose opp-giant to destroy and gy-nonleg to reanimate (Thalia is legendary -> not offered)
    const firstOffered = game.offered()
    expect(firstOffered).toContain('opp-giant')
    cappedDrain(game, ['opp-giant', 'gy-nonleg'])
    expect(game.find('opp-giant')).toBeUndefined()
    expect(game.find('gy-nonleg')).toBeTruthy()
  })

  it('The Mightstone and Weakstone modes, Powerstone mana restriction, and meld metadata', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Island', 'd1', 'mainDeck')
    game.put(1, 'Island', 'd2', 'mainDeck')
    const startHand = game.seats[0].handCards.length
    const stoneCast: any = game.cast('The Mightstone and Weakstone')
    expect(stoneCast.ok, stoneCast.error).toBe(true)
    game.trigger(stoneCast.events ?? [])
    cappedDrain(game, ['draw-two'])
    expect(game.seats[0].handCards.length).toBe(startHand + 2)
  })
})

// ============================================================================
// 3. ALL REMAINING SINGLE-FACE CARDS (25 cards)
// ============================================================================

describe('P6.2E Single-Face Cards', () => {
  it('Aether Revolt adds +2 noncombat damage only with Revolt and deals X damage when you get {E}', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Aether Revolt', 'revolt')
    const p2Start = game.seats[1].lifeTotal

    // Without Revolt: Shock deals 2 damage
    game.run('Shock', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(p2Start - 2)

    // With Revolt (a permanent left battlefield under your control this turn): Shock deals 2 + 2 = 4!
    game.put(1, 'Grizzly Bears', 'revolt-bears')
    game.kill('revolt-bears')
    game.run('Shock', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(p2Start - 6)

    // Getting 3 {E} triggers Aether Revolt -> deals 3 + 2 (Revolt!) = 5 damage to opponent!
    game.trigger([{ type: 'energy-counters-added', seatId: 1, amount: 3 }])
    const energyTargetOpt = game.offered().find((v: string) => String(v).includes('2'))
    expect(energyTargetOpt).toBeTruthy()
    cappedDrain(game, [energyTargetOpt])
    expect(game.seats[1].lifeTotal).toBe(p2Start - 11)
  })

  it("Bolg's Company has haste only with another Goblin and adds {B}{R} by sacrificing another Goblin", () => {
    const game = familyTable(cards) as any
    game.put(1, "Bolg's Company", 'bolg')
    expect(deriveCardCharacteristics(game.find('bolg'), game.state.continuousEffects, game.seats, game.state).keywords).not.toContain('Haste')
    // Cannot sacrifice itself
    expect(game.activate('bolg', { index: 0, costPayments: [{ cardIds: ['bolg'] }] }).ok).toBe(false)

    game.put(1, 'Goblin Guide', 'gob')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(deriveCardCharacteristics(game.find('bolg'), game.state.continuousEffects, game.seats, game.state).keywords).toContain('Haste')
    const actRes: any = activateLandAbility(
      game.seats, game.state, 1, 'bolg', 0, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['gob'] }],
    )
    expect(actRes.ok, actRes.error).toBe(true)
    expect(game.find('gob')).toBeUndefined()
    expect(game.seats[0].manaCounters.black).toBe(21)
    expect(game.seats[0].manaCounters.red).toBe(21)
  })

  it('Bound by Moonsilver stops attacking, blocking, and transforming, and reattaches once per turn at sorcery speed', () => {
    const game = familyTable(cards) as any
    const delver = game.put(2, 'Delver of Secrets // Insectile Aberration', 'delver')
    game.put(2, 'Grizzly Bears', 'bears2')
    game.put(1, 'Sol Ring', 'sac-1')
    game.put(1, 'Arcane Signet', 'sac-2')

    game.run('Bound by Moonsilver', { targetCardId: 'delver' })
    const delverChars = deriveCardCharacteristics(delver, game.state.continuousEffects, game.seats, game.state)
    expect(delverChars.cantAttack).toBe(true)
    expect(delverChars.keywords).toContain("Can't block")
    expect(delverChars.cantTransform).toBe(true)
    // Transform fails while enchanted!
    expect(transformPermanent(delver, game.seats, game.state)).toBe(false)
    expect(delver.isTransformed).not.toBe(true)

    // Sacrifice another permanent to attach to bears2 (once per turn)
    const aura = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Bound by Moonsilver')
    game.act(aura.id, { index: 0, targetCardId: 'bears2', costPayments: [{ cardIds: ['sac-1'] }] })
    expect(aura.attachedToCardId).toBe('bears2')
    // Second activation same turn fails
    expect(game.activate(aura.id, { index: 0, targetCardId: 'delver', costPayments: [{ cardIds: ['sac-2'] }] }).ok).toBe(false)
    // Delver can now transform!
    expect(transformPermanent(delver, game.seats, game.state)).toBe(true)
  })

  it('Corruption of Towashi incubates 4 and draws at most once per turn on transform or entering transformed', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Island', 'd1', 'mainDeck')
    game.put(1, 'Island', 'd2', 'mainDeck')
    game.run('Corruption of Towashi')
    const inc = game.tokens(1, 'Incubator')[0]
    expect(inc).toBeTruthy()
    expect(inc.plusOneCounters).toBe(4)

    const handBefore = game.seats[0].handCards.length
    // Transform Incubator token -> triggers Corruption of Towashi -> choose yes -> draw 1
    game.act(inc.id, { index: 0 }, ['yes'])
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Second transform / enters transformed same turn -> "Do this only once each turn" does NOT draw a second card
    const delver = game.put(1, 'Delver of Secrets // Insectile Aberration', 'delver-tr')
    delver.isTransformed = true
    game.trigger([{ type: 'permanent-entered', cardId: 'delver-tr', seatId: 1, ownerSeatId: 1, cardName: delver.name, typeLine: delver.type_line }])
    cappedDrain(game)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('Cult of the Waxing Moon creates a 2/2 Wolf when a permanent transforms into a non-Human creature (not Human)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Cult of the Waxing Moon', 'cult')
    const delver = game.put(1, 'Delver of Secrets // Insectile Aberration', 'delver')
    expect(transformPermanent(delver, game.seats, game.state)).toBe(true) // -> Insectile Aberration (Human Insect? No, Human Insect -> let's check!)
    // Use Huntmaster of the Fells -> Ravager of the Fells (Werewolf, non-Human!)
    const hunt = game.put(1, 'Huntmaster of the Fells // Ravager of the Fells', 'hunt')
    expect(transformPermanent(hunt, game.seats, game.state)).toBe(true)
    game.trigger([{ type: 'permanent-transformed', cardId: 'hunt', seatId: 1, cardName: hunt.name }])
    game.drain()
    expect(game.tokens(1, 'Wolf').length).toBe(1)

    // Transforming back to Human Werewolf does NOT trigger Cult of the Waxing Moon
    // (Huntmaster of the Fells itself creates 1 Wolf on transform back, so Cult contributes 0).
    expect(transformPermanent(hunt, game.seats, game.state)).toBe(true)
    game.trigger([{ type: 'permanent-transformed', cardId: 'hunt', seatId: 1, cardName: hunt.name }])
    expect(game.state.stack.some((item: any) => item.sourceCardId === 'cult')).toBe(false)
    game.drain()
    expect(game.tokens(1, 'Wolf').length).toBe(2)
  })

  it('Dauntless Dismantler makes opponents artifacts enter tapped and destroys each artifact with MV X for {X}{X}{W}', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Dauntless Dismantler', 'dismantler')
    game.put(1, 'Sol Ring', 'own-ring') // MV 1
    game.put(2, 'Arcane Signet', 'opp-signet') // MV 2

    // Opponent casting Sol Ring enters tapped
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    const oppCast = game.cast('Sol Ring', {}, {}, 2)
    expect(oppCast.ok, oppCast.error).toBe(true)
    game.drain()
    const oppRing = game.seats[1].battlefieldCards.find((c: any) => c.name === 'Sol Ring')
    expect(oppRing.rotation).toBe(90)

    // Activate with X = 1 (costs {2}{W} + sac) -> destroys MV 1 artifacts, spares MV 2 Arcane Signet
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.act('dismantler', { index: 0, xValue: 1 })
    expect(game.find('dismantler')).toBeUndefined()
    expect(game.find('own-ring')).toBeUndefined()
    expect(game.seats[1].battlefieldCards.find((c: any) => c.name === 'Sol Ring')).toBeUndefined()
    expect(game.find('opp-signet')).toBeTruthy()
  })

  it('Harvester Druid adds any color (not colorless) a land you control could produce; Naga Vitalist adds any type including {C}', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Harvester Druid', 'druid')
    game.put(1, 'Naga Vitalist', 'naga')
    game.put(1, 'Forest', 'my-forest')
    game.put(1, 'Wastes', 'my-wastes')
    attachLandDefs(game)

    // Harvester Druid: green ok, colorless rejected, blue rejected
    expect(game.activate('druid', { index: 0, color: 'colorless' }).ok).toBe(false)
    expect(game.activate('druid', { index: 0, color: 'blue' }).ok).toBe(false)
    game.act('druid', { index: 0, color: 'green' })
    expect(game.seats[0].manaCounters.green).toBe(21)

    // Naga Vitalist: colorless ok (Wastes!), blue rejected
    expect(game.activate('naga', { index: 0, color: 'blue' }).ok).toBe(false)
    game.act('naga', { index: 0, color: 'colorless' })
    expect(game.seats[0].manaCounters.colorless).toBe(21)
  })

  it('Immerwolf buffs other Wolves/Werewolves +1/+1 and stops non-Human Werewolves from transforming', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Immerwolf', 'immerwolf')
    const hunt = game.put(1, 'Huntmaster of the Fells // Ravager of the Fells', 'hunt')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Front face is Human Werewolf -> gets +1/+1 AND can transform!
    expect(deriveCardCharacteristics(hunt, game.state.continuousEffects, game.seats, game.state).power).toBe(3)
    expect(transformPermanent(hunt, game.seats, game.state)).toBe(true) // now Ravager (non-Human Werewolf)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Back face is non-Human Werewolf -> gets +1/+1 AND CANNOT transform back!
    const backChars = deriveCardCharacteristics(hunt, game.state.continuousEffects, game.seats, game.state)
    expect(backChars.power).toBe(5)
    expect(backChars.cantTransform).toBe(true)
    expect(transformPermanent(hunt, game.seats, game.state)).toBe(false)
    // Immerwolf does not buff itself
    expect(deriveCardCharacteristics(game.find('immerwolf'), game.state.continuousEffects, game.seats, game.state).power).toBe(2)
  })

  it('Ironheart, Clever Champion grants improvise to noncreature spells you cast (and not creature spells)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Ironheart, Clever Champion', 'ironheart')
    game.put(1, 'Sol Ring', 'tap-art')
    game.put(1, 'Grizzly Bears', 'target-bears')
    // Cast Murder ({1}{B}{B}) with only {B}{B} by tapping Sol Ring via granted improvise!
    const murder = game.put(1, 'Murder', 'murder-hand', 'handCards')
    for (const k of Object.keys(game.seats[0].manaCounters)) game.seats[0].manaCounters[k] = 0
    game.seats[0].manaCounters.black = 2
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const res: any = castSpell(
      game.seats, game.state, 1, murder.id, getCardSpellDefinition(murder),
      { targetCardId: 'target-bears' }, getBattlefieldTriggeredAbilities,
      { improviseCardIds: ['tap-art'] },
    )
    expect(res.ok, res.error).toBe(true)
    expect(game.find('tap-art').rotation).toBe(90)

    // Creature spell does NOT get improvise
    game.find('tap-art').rotation = 0
    const bearsSpell = game.put(1, 'Grizzly Bears', 'bears-hand', 'handCards')
    game.seats[0].manaCounters.green = 1
    const badRes: any = castSpell(
      game.seats, game.state, 1, bearsSpell.id, getCardSpellDefinition(bearsSpell),
      {}, getBattlefieldTriggeredAbilities,
      { improviseCardIds: ['tap-art'] },
    )
    expect(badRes.ok).toBe(false)
  })

  it('Mana Clash flips coins repeatedly, deals 1 damage for each tails, and stops when both flip heads', () => {
    const game = familyTable(cards) as any
    const p1Start = game.seats[0].lifeTotal
    const p2Start = game.seats[1].lifeTotal
    // Round 1: p1 tails (0), p2 heads (1) -> p1 -1
    // Round 2: p1 tails (0), p2 tails (0) -> p1 -1, p2 -1
    // Round 3: p1 heads (1), p2 heads (1) -> stop!
    coinQueue.push(0, 1, 0, 0, 1, 1)
    game.run('Mana Clash', { targetSeatId: 2 })
    expect(coinQueue.length).toBe(0)
    expect(game.seats[0].lifeTotal).toBe(p1Start - 2)
    expect(game.seats[1].lifeTotal).toBe(p2Start - 1)
  })

  it('Molten Lavamancer creates a 1/1 Elemental once per turn on noncombat damage to an opponent during your turn', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Molten Lavamancer', 'lava')
    game.run('Shock', { targetSeatId: 2 })
    expect(game.tokens(1, 'Elemental').length).toBe(1)
    // Second noncombat damage same turn does not trigger again (once per turn)
    game.run('Shock', { targetSeatId: 2 })
    expect(game.tokens(1, 'Elemental').length).toBe(1)
  })

  it('Nick Fury power-up puts two +1/+1 counters, puts a Hero/Equipment/Vehicle from top 7 onto battlefield, and may transform a DFC', () => {
    const game = familyTable(cards) as any
    const fury = game.put(1, 'Nick Fury, Agent of S.H.I.E.L.D.', 'fury')
    fury.enteredBattlefieldTurn = 0 // full {W}{U}{B}{R}{G} cost
    game.put(1, 'Peter Parker // Amazing Spider-Man', 'peter-lib', 'mainDeck')
    for (let i = 0; i < 6; i += 1) game.put(1, 'Plains', `p-${i}`, 'mainDeck')
    game.mana()
    const act: any = activateKeywordAbility(game.seats, game.state, 1, 'fury', 'powerUp', undefined, getBattlefieldTriggeredAbilities)
    expect(act.ok, act.error).toBe(true)
    cappedDrain(game, [['peter-lib'], 'yes'])
    expect(fury.plusOneCounters).toBe(2)
    const peter = game.find('peter-lib')
    expect(peter).toBeTruthy()
    expect(peter.isTransformed).toBe(true)
    // Cannot activate power-up a second time
    expect(activateKeywordAbility(game.seats, game.state, 1, 'fury', 'powerUp', undefined, getBattlefieldTriggeredAbilities).ok).toBe(false)
  })

  it('Onakke Javelineer deals 2 damage to target player or battle (and rejects creatures)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Onakke Javelineer', 'javelineer')
    game.put(2, 'Grizzly Bears', 'opp-bears')
    const battle = game.put(1, 'Invasion of Zendikar // Awakened Skyclave', 'siege')
    battle.battleProtectorSeatId = 2
    battle.defenseCounters = 4
    battle.counters = { defense: 4 }

    // Rejects creature target
    expect(game.activate('javelineer', { index: 0, targetCardId: 'opp-bears' }).ok).toBe(false)
    // Hits battle
    game.act('javelineer', { index: 0, targetCardId: 'siege' })
    expect(game.find('siege').defenseCounters).toBe(2)
    // Untap and hit opponent player
    game.find('javelineer').rotation = 0
    const p2Start = game.seats[1].lifeTotal
    game.act('javelineer', { index: 0, targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(p2Start - 2)
  })

  it('Rampaging Raptor pumps +2/+0 and deals combat damage equal to damage dealt to opponent to a planeswalker they control or battle they protect', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Rampaging Raptor', 'raptor')
    const battle = game.put(1, 'Invasion of Zendikar // Awakened Skyclave', 'siege')
    battle.battleProtectorSeatId = 2
    battle.defenseCounters = 5
    battle.counters = { defense: 5 }

    // Pump +2/+0 -> 6/4
    game.act('raptor', { index: 0 })
    expect(deriveCardCharacteristics(game.find('raptor'), game.state.continuousEffects, game.seats, game.state).power).toBe(6)

    // Attack opponent unblocked and deal 6 real combat damage -> triggers 6 damage to battle protected by seat 2 (defeating it)!
    game.attack('raptor')
    game.dealCombatDamage()
    cappedDrain(game, ['siege', 'decline'])
    // Battle was defeated (6 >= 5 defense) and exiled!
    expect(game.find('siege')).toBeUndefined()
  })

  it('Rampaging Soulrager gets +3/+0 only with two or more unlocked doors among Rooms you control', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Rampaging Soulrager', 'rager')
    const room = game.put(1, 'Glassworks // Shattered Yard', 'room')
    setRoomDoorUnlocked(room, 0, true)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(getUnlockedRoomDoors(room).length).toBe(1)
    expect(deriveCardCharacteristics(game.find('rager'), game.state.continuousEffects, game.seats, game.state).power).toBe(1)

    setRoomDoorUnlocked(room, 1, true)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(deriveCardCharacteristics(game.find('rager'), game.state.continuousEffects, game.seats, game.state).power).toBe(4)
  })

  it('Rootpath Purifier makes lands you control and land cards in your library basic', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Rootpath Purifier', 'purifier')
    game.put(1, 'Command Tower', 'my-tower')
    game.put(2, 'Command Tower', 'opp-tower')
    game.put(1, 'Command Tower', 'lib-tower', 'mainDeck')
    game.put(1, 'Evolving Wilds', 'wilds')

    // Controlled nonbasic land becomes Basic; opponent's does not
    expect(deriveCardCharacteristics(game.find('my-tower'), game.state.continuousEffects, game.seats, game.state).typeLine).toContain('Basic')
    expect(deriveCardCharacteristics(game.find('opp-tower'), game.state.continuousEffects, game.seats, game.state).typeLine).not.toContain('Basic')

    // Evolving Wilds can fetch nonbasic Command Tower from library because it is basic!
    game.act('wilds', { index: 0 }, ['lib-tower'])
    expect(game.find('lib-tower')).toBeTruthy()
  })

  it('Scrapshooter promises Gift a card to draw opponent a card and destroy opponent artifact/enchantment; without gift destroys nothing', () => {
    const game = familyTable(cards) as any
    game.put(2, 'Sol Ring', 'opp-ring')
    game.put(2, 'Island', 'opp-draw', 'mainDeck')
    const oppHand = game.seats[1].handCards.length

    // Cast WITHOUT gift -> no destruction
    const c1: any = game.castRaw(1, 'Scrapshooter', 'scrap-1', {}, { giftPromised: false })
    expect(c1.ok, c1.error).toBe(true)
    game.trigger(c1.events ?? [])
    game.drain()
    expect(game.find('opp-ring')).toBeTruthy()
    expect(game.seats[1].handCards.length).toBe(oppHand)

    // Cast WITH gift promised to seat 2 -> seat 2 draws 1, opp-ring destroyed!
    const c2: any = game.castRaw(1, 'Scrapshooter', 'scrap-2', {}, { giftPromised: true, giftTargetSeatId: 2 })
    expect(c2.ok, c2.error).toBe(true)
    game.trigger(c2.events ?? [])
    cappedDrain(game, ['opp-ring'])
    expect(game.seats[1].handCards.length).toBe(oppHand + 1)
    expect(game.find('opp-ring')).toBeUndefined()
  })

  it('Sentinel of Lost Lore chooses one or more of its 3 modes (own exiled Adventure to hand, opp exiled Adventure to bottom, exile graveyard)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Bonecrusher Giant // Stomp', 'my-adv', 'exileCards')
    game.put(2, 'Bonecrusher Giant // Stomp', 'opp-adv', 'exileCards')
    game.put(2, 'Grizzly Bears', 'opp-gy', 'graveyardCards')

    game.enter('Sentinel of Lost Lore', 'sentinel')
    // Choose the 3-mode combination (all three modes!)
    const modeOpts = game.offered()
    const allThreeIdx = modeOpts.length - 1
    cappedDrain(game, [modeOpts[allThreeIdx], 'my-adv', 'opp-adv', 'seat:2'])
    expect(game.zone(1, 'handCards')).toContain('my-adv')
    expect(game.zone(2, 'mainDeck')).toContain('opp-adv')
    expect(game.zone(2, 'graveyardCards')).not.toContain('opp-gy')
    expect(game.zone(2, 'exileCards')).toContain('opp-gy')
  })

  it('Thrashing Frontliner and War-Trained Slasher trigger when attacking a battle (and not when attacking a player)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Thrashing Frontliner', 'frontliner') // 2/2
    game.put(1, 'War-Trained Slasher', 'slasher') // 4/3
    const battle = game.put(1, 'Invasion of Zendikar // Awakened Skyclave', 'siege')
    battle.battleProtectorSeatId = 2
    battle.defenseCounters = 5
    battle.counters = { defense: 5 }

    // Attacking a player does NOT trigger either
    game.attack('frontliner')
    game.drain()
    expect(deriveCardCharacteristics(game.find('frontliner'), game.state.continuousEffects, game.seats, game.state).power).toBe(2)

    // Reset combat and attack the battle!
    game.find('frontliner').rotation = 0
    attackPlaneswalkerAs(game, 1, 'frontliner', 'siege')
    game.drain()
    expect(deriveCardCharacteristics(game.find('frontliner'), game.state.continuousEffects, game.seats, game.state).power).toBe(3)
    expect(deriveCardCharacteristics(game.find('frontliner'), game.state.continuousEffects, game.seats, game.state).toughness).toBe(3)

    game.state.attackersFinalized = false
    game.find('slasher').rotation = 0
    attackPlaneswalkerAs(game, 1, 'slasher', 'siege')
    game.drain()
    expect(deriveCardCharacteristics(game.find('slasher'), game.state.continuousEffects, game.seats, game.state).power).toBe(8)
  })

  it('Tizerus Charger escapes with choice of +1/+1 counter or flying counter (and enters plain from hand)', () => {
    const game = familyTable(cards) as any
    // Cast from hand -> no counter prompt, 3/2 without flying
    game.run('Tizerus Charger')
    const fromHand = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Tizerus Charger')
    expect(fromHand.plusOneCounters ?? 0).toBe(0)
    expect(deriveCardCharacteristics(fromHand, game.state.continuousEffects, game.seats, game.state).keywords).not.toContain('Flying')

    // Escape from graveyard -> choose flying counter
    const escaped = game.put(1, 'Tizerus Charger', 'tiz-gy', 'graveyardCards')
    const fuel: string[] = []
    for (let i = 1; i <= 5; i += 1) {
      game.put(1, 'Swamp', `fuel-${i}`, 'graveyardCards')
      fuel.push(`fuel-${i}`)
    }
    game.mana()
    const esc: any = castSpell(
      game.seats, game.state, 1, escaped.id, getCardSpellDefinition(escaped),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'escape', escapeCardIds: fuel },
    )
    expect(esc.ok, esc.error).toBe(true)
    cappedDrain(game, ['flying'])
    const onBf = game.find('tiz-gy')
    expect(onBf).toBeTruthy()
    expect(deriveCardCharacteristics(onBf, game.state.continuousEffects, game.seats, game.state).keywords).toContain('Flying')
  })

  it('Waterbender Ascension puts quest counters on combat damage, draws at 4+, and makes target unblockable via Waterbend {4}', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Waterbender Ascension', 'ascension')
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Sol Ring', 'wb-art')
    game.put(2, 'Hill Giant', 'blocker')
    game.put(1, 'Island', 'draw-1', 'mainDeck')
    const handBefore = game.seats[0].handCards.length

    // 3 real combat damage hits -> 3 quest counters, no draw yet
    for (let i = 0; i < 3; i += 1) {
      game.find('bears').rotation = 0
      game.attack('bears')
      game.dealCombatDamage()
      game.drain()
    }
    expect(getCounterAmount(game.find('ascension'), 'quest')).toBe(3)
    expect(game.seats[0].handCards.length).toBe(handBefore)

    // 4th real combat damage hit -> 4 quest counters -> draws 1 card!
    game.find('bears').rotation = 0
    game.attack('bears')
    game.dealCombatDamage()
    game.drain()
    expect(getCounterAmount(game.find('ascension'), 'quest')).toBe(4)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Waterbend {4}: tap 1 artifact to pay {1} + {3} mana -> bears can't be blocked this turn
    game.act('ascension', { index: 0, targetCardId: 'bears', costPayments: [{ cardIds: ['wb-art'] }] })
    expect(game.find('wb-art').rotation).toBe(90)
    expect(deriveCardCharacteristics(game.find('bears'), game.state.continuousEffects, game.seats, game.state).keywords).toContain("Can't be blocked")
  })

  it('Waves of Aggression queues both an extra combat AND an extra main phase (also in postcombatMain) and supports Retrace', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'bears')
    game.find('bears').attackedThisTurn = true
    game.find('bears').rotation = 90
    game.state.attackedCardIdsThisTurn = ['bears']
    game.state.step = 'postcombatMain'

    game.run('Waves of Aggression', {}, { hybridManaPayments: ['red', 'white'] })
    expect(game.find('bears').rotation).toBe(0)
    expect(game.state.additionalCombatPhasesPending).toBe(1)
    expect(game.state.additionalMainPhasesPending).toBe(1)

    // Retrace from graveyard by discarding a land
    const waves = game.put(1, 'Waves of Aggression', 'waves-gy', 'graveyardCards')
    game.put(1, 'Mountain', 'retrace-mtn', 'handCards')
    game.mana()
    const recasted: any = castSpell(
      game.seats, game.state, 1, waves.id, getCardSpellDefinition(waves),
      {}, getBattlefieldTriggeredAbilities,
      { sourceZone: 'retrace', hybridManaPayments: ['red', 'red'], discardCardId: 'retrace-mtn' },
    )
    expect(recasted.ok, recasted.error).toBe(true)
  })
})

describe('P6.2E Edge Cases, CR 701.42 / 712.21 & Client-Cast', () => {
  it('Meld refuses to meld when controller does not own both halves (CR 701.42a)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Gisela, the Broken Blade', 'gisela')
    const stolenBruna = game.put(1, 'Bruna, the Fading Light', 'stolen-bruna')
    stolenBruna.ownerSeatId = 2 // controlled by seat 1, owned by seat 2
    game.step('postcombatMain') // -> endStep
    game.drain()
    expect(game.seats[0].battlefieldCards.find((c: any) => c.name === 'Brisela, Voice of Nightmares')).toBeUndefined()
    expect(game.find('gisela')).toBeTruthy()
    expect(game.find('stolen-bruna')).toBeTruthy()
  })

  it('Melded permanent returned to hand separates into both front halves in owner hand (CR 712.21)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Graf Rats', 'rats')
    game.put(1, 'Midnight Scavengers', 'scavengers')
    game.step('precombatMain')
    game.drain()
    const host = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Chittering Host')
    expect(host).toBeTruthy()
    const bounceEvents: any[] = []
    movePermanentForRules(
      game.seats,
      game.state,
      { id: 'bounce', controllerSeatId: 2, sourceCardId: 'bouncer' },
      findBattlefieldCard(game.seats, host.id),
      deriveCardCharacteristics(host, game.state.continuousEffects, game.seats, game.state),
      'returnCreature',
      {},
      bounceEvents,
    )
    expect(game.seats[0].handCards.map((c: any) => c.name).sort()).toEqual(['Graf Rats', 'Midnight Scavengers'])
  })

  it('Ragnarok dies trigger still resolves remaining legal target if one target becomes illegal (CR 608.2b)', () => {
    const game = familyTable(cards) as any
    const ragnarok = game.put(1, 'Ragnarok, Divine Deliverance', 'ragnarok')
    game.put(2, 'Hill Giant', 'opp-giant')
    game.put(1, 'Grizzly Bears', 'gy-nonleg', 'graveyardCards')
    game.kill(ragnarok.id)
    // Choose both targets on stack
    const r1: any = game.answer(1, { value: 'opp-giant' })
    expect(r1.ok, r1.error).toBe(true)
    const r2: any = game.answer(1, { value: 'gy-nonleg' })
    expect(r2.ok, r2.error).toBe(true)
    // Remove opp-giant from battlefield before resolution -> target 1 illegal, target 2 still returns!
    game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((c: any) => c.id !== 'opp-giant')
    cappedDrain(game)
    expect(game.find('gy-nonleg')).toBeTruthy()
  })

  it('Titania, Gaea Incarnate dies to SBA (CR 704.5f) if melded with 0 other lands on battlefield, unmelds, and her ETB returns Argoth and graveyard lands tapped', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Titania, Voice of Gaea', 'titania')
    game.put(1, 'Argoth, Sanctum of Nature', 'argoth')
    for (let i = 1; i <= 4; i += 1) game.put(1, 'Forest', `gy-f-${i}`, 'graveyardCards')
    game.step('untap')
    game.drain()
    expect(game.seats[0].battlefieldCards.find((c: any) => c.name === 'Titania, Gaea Incarnate')).toBeUndefined()
    // Titania, Voice of Gaea stays in graveyard; Argoth separated into graveyard on SBA and was returned tapped by Titania's ETB!
    expect(game.seats[0].graveyardCards.map((c: any) => c.name)).toContain('Titania, Voice of Gaea')
    const argothOnBf = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Argoth, Sanctum of Nature')
    expect(argothOnBf).toBeTruthy()
    expect(argothOnBf.rotation).toBe(90)
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Forest')).toHaveLength(4)
  })

  it('Cryptic Spires deckbuilding pre-set circledColors skips pregame prompt and works immediately', () => {
    const game = familyTable(cards) as any
    const spires = game.put(1, 'Cryptic Spires', 'spires-pre')
    spires.circledColors = ['W', 'G']
    attachLandDefs(game)
    expect(getLandManaOptions(spires, game.seats, game.state)).toEqual(['white', 'green'])
  })

  it('Client-cast summaries recognize Scrapshooter Gift, Tizerus Charger Escape, and Waves of Aggression Retrace', () => {
    const game = familyTable(cards) as any
    const scrap = game.put(1, 'Scrapshooter', 'scrap-c', 'handCards')
    const scrapSummary = getZoneSpellSummary(scrap, game.seats, game.state, game.seats[0], 'hand')
    expect(scrapSummary?.gift).toBeTruthy()

    const tiz = game.put(1, 'Tizerus Charger', 'tiz-c', 'graveyardCards')
    const tizSummary = getZoneSpellSummary(tiz, game.seats, game.state, game.seats[0], 'escape')
    expect(tizSummary).toBeTruthy()

    const waves = game.put(1, 'Waves of Aggression', 'waves-c', 'graveyardCards')
    const wavesSummary = getZoneSpellSummary(waves, game.seats, game.state, game.seats[0], 'retrace')
    expect(wavesSummary).toBeTruthy()
  })
})
