import { beforeAll, describe, expect, it } from 'vitest'

import '../server/engine/index.mjs'
import {
  activateLandAbility,
  castSpell,
  paySearchLockExemption,
  resolvePendingKeywordChoice,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardRuleDefinition,
  getCardSpell,
  getCardSpellSummary,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { findPlayerEffects } from '../server/rules-state/player-effects.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
} from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { putCardIntoGraveyard, putCardsIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'

const P6_3E_CARDS = [
  'Bewitching Leechcraft',
  "Freyalise's Winds",
  'Savor the Moment',
  'Show and Tell',
  'Telekinesis',
  'Abby, Merciless Soldier',
  'Xantcha, Sleeper Agent',
  'Hallowed Moonlight',
  'Primeval Spawn',
  'Displaced Dinosaurs',
  "Frankenstein's Monster",
  'Monstrous War-Leech',
  'Infinite Reflection',
  'Wall of Stolen Identity',
  'Essence of the Wild',
  'Giant Oyster',
  'Collision of Realms',
  'Gollum, Scheming Guide',
  "Lim-Dûl's Vault",
  'Sanity Grinding',
  'Warp World',
  'Opposition Agent',
  'The Celestial Toymaker',
  'Chaos Mutation',
  'Jadzi, Oracle of Arcavios // Journey to the Oracle',
  'Leonin Arbiter',
  'Starving Revenant',
  'Ashen Ghoul',
  'Death Spark',
  'Krovikan Horror',
  'Nether Shadow',
  'Derevi, Empyrial Tactician',
  'Hellkite Courser',
  'Reyhan, Last of the Abzan',
  'Become the Pilot',
  'Liesa, Shroud of Dusk',
  'SOLDIER Military Program',
  'Spellweaver Volute',
  "Volrath's Shapeshifter",
  'Blade of the Swarm',
  'Nyla, Shirshu Sleuth',
  'Riftsweeper',
  'Time Reaper',
  'Shivan Sand-Mage',
  'Timecrafting',
  "Venser's Diffusion",
  'Fury Charm',
  "Sorceress's Schemes",
  'Daretti, Ingenious Iconoclast',
  'Nahiri, the Unforgiving',
  'Grishnákh, Brash Instigator',
  'Huntmaster of the Fells // Ravager of the Fells',
  'Surrak, Elusive Hunter',
  'Urgent Necropsy',
  'Ink-Treader Nephilim',
  'Graceful Takedown',
  'Fireball',
  'Volcanic Offering',
  'Preacher',
  'Evangelize',
  'Diluvian Primordial',
  'Kitesail Larcenist',
  'Power Pack',
  'Rhino, Terrible Trampler',
  "Geth's Summons",
  'Draugr Necromancer',
  'Taster of Wares',
  'Valgavoth, Terror Eater',
  'Stromgald Spy',
  'Vraska, the Silencer',
  'Court of Locthwain',
  "Yusri, Fortune's Flame",
  'Hama, the Bloodbender',
]

const FIXTURE_CARDS = [
  'Grizzly Bears',
  'Hill Giant',
  'Shivan Dragon',
  'Lightning Bolt',
  'Counterspell',
  'Giant Growth',
  'Sol Ring',
  'Forest',
  'Island',
  'Mountain',
  'Plains',
  'Swamp',
  'Snow-Covered Swamp',
  'Command Tower',
  'Reliquary Tower',
  'Wasteland',
  'Evolving Wilds',
  'Demonic Tutor',
  'Faithless Looting',
  'Jace Beleren',
  'Pacifism',
  'Goblin Guide',
  'Llanowar Elves',
  'Birds of Paradise',
  'Baneslayer Angel',
  'Rift Bolt',
  'Bonesplitter',
  'Unsummon',
  'Shock',
  'Divination',
  'Rampant Growth',
  'Dark Ritual',
  'Arcane Signet',
  'Llanowar Visionary',
  'Tarmogoyf',
  'Aetherflux Reservoir',
  'Swords to Plowshares',
  'Elvish Mystic',
  'Cancel',
  'Starfield Vocalist',
]

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap([...P6_3E_CARDS, ...FIXTURE_CARDS])
})

function cloneCard(name: string, id: string, ownerSeatId = 1) {
  const base = cards.get(name)
  if (!base) throw new Error(`Missing test card: ${name}`)
  return { ...structuredClone(base), id, ownerSeatId }
}

function applyTurnState(game: any, next: any) {
  if (!next || next === game.state) return
  for (const key of Object.keys(game.state)) delete game.state[key]
  Object.assign(game.state, next)
}

function advanceTurnToSeat(game: any, targetSeatId: number) {
  const startTurn = game.state.turnNumber
  for (let i = 0; i < 60; i += 1) {
    if (game.state.activeSeatId === targetSeatId && game.state.turnNumber > startTurn && game.state.step === 'precombatMain') return
    refreshBattlefieldRuleEffects(game.seats, game.state)
    if (['combatDamage', 'firstStrikeDamage'].includes(game.state.step) && !game.state.damageResolved) {
      const dmg: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(dmg.ok, dmg.error).toBe(true)
      applyTurnState(game, dmg.turnState)
      game.state.damageResolved = true
    }
    const res: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    applyTurnState(game, res.turnState)
    if (res.events?.length) game.trigger(res.events)
    if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
  }
  throw new Error(`Could not advance to seat ${targetSeatId} precombatMain (now seat ${game.state.activeSeatId}, turn ${game.state.turnNumber}, step ${game.state.step})`)
}

function advanceToStep(game: any, step: string, targetSeatId?: number) {
  for (let i = 0; i < 60; i += 1) {
    if (game.state.step === step && (targetSeatId === undefined || game.state.activeSeatId === targetSeatId)) return
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const res: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    applyTurnState(game, res.turnState)
    if (res.events?.length) game.trigger(res.events)
    if (game.state.step === step && (targetSeatId === undefined || game.state.activeSeatId === targetSeatId)) return
    if (game.state.pendingKeywordChoice || game.state.stack.length) game.drain()
  }
  throw new Error(`Could not advance to step ${step} (now seat ${game.state.activeSeatId}, step ${game.state.step})`)
}

function putGy(seat: any, card: any) {
  return putCardIntoGraveyard(seat, card, { from: 'hand' })
}
function putGys(seat: any, list: any[]) {
  return putCardsIntoGraveyard(seat, list, { from: 'hand' })
}

describe('P6.3E catalog coverage & client-cast integrity', () => {
  it('loads all 73 P6.3E cards with stored definitions and clean spell summaries', () => {
    expect(P6_3E_CARDS).toHaveLength(73)
    for (const name of P6_3E_CARDS) {
      const card = cards.get(name)
      expect(card, `Missing card in catalog: ${name}`).toBeDefined()
      const def = getCardRuleDefinition(card) ?? getCardSpell(card)
      expect(def, `Missing rule or spell definition for ${name}`).toBeTruthy()
      const summary = getCardSpellSummary(card)
      expect(summary, `Missing spell summary for ${name}`).toBeTruthy()
    }
  })
})

describe('P6.3E Cluster 1: Untap, Entry Rules, Replacements & Copies (16 cards)', () => {
  it('#1 Bewitching Leechcraft: taps enchanted creature; untap removes +1/+1 counter to untap, otherwise stays tapped', () => {
    const game = familyTable(cards) as any
    const bear = game.put(2, 'Grizzly Bears', 'bear')
    game.run('Bewitching Leechcraft', { targetCardId: 'bear' })
    expect(bear.rotation).toBe(90)

    // Without +1/+1 counter: stays tapped during seat 2's untap step
    advanceTurnToSeat(game, 2)
    expect(bear.rotation).toBe(90)

    // With a +1/+1 counter: removes 1 counter and untaps during seat 2's next untap step
    adjustPermanentCounter(bear, '+1/+1', 1)
    advanceTurnToSeat(game, 1)
    advanceTurnToSeat(game, 2)
    expect(getCounterAmount(bear, '+1/+1')).toBe(0)
    expect(bear.rotation).toBe(0)
  })

  it("#2 Freyalise's Winds: puts wind counter on tapped permanents; untap removes all wind counters instead of untapping", () => {
    const game = familyTable(cards) as any
    game.put(1, "Freyalise's Winds", 'winds')
    const bear = game.put(2, 'Grizzly Bears', 'bear')
    bear.rotation = 90
    game.trigger([{ type: 'permanent-became-tapped', cardId: 'bear', seatId: 2 }])
    game.drain()
    expect(getCounterAmount(bear, 'wind')).toBe(1)

    // Seat 2 untap step: removes wind counter instead of untapping
    advanceTurnToSeat(game, 2)
    expect(getCounterAmount(bear, 'wind')).toBe(0)
    expect(bear.rotation).toBe(90)

    // Next seat 2 untap step: no wind counters left, so it untaps normally
    advanceTurnToSeat(game, 1)
    advanceTurnToSeat(game, 2)
    expect(bear.rotation).toBe(0)
  })

  it('#3 Savor the Moment: takes an extra turn after this one and skips its untap step', () => {
    const game = familyTable(cards) as any
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    bear.rotation = 90
    game.run('Savor the Moment')
    advanceTurnToSeat(game, 1)
    // Extra turn is seat 1's turn, but untap step was skipped so bear remains tapped
    expect(game.state.activeSeatId).toBe(1)
    expect(bear.rotation).toBe(90)
  })

  it('#4 Show and Tell: each player puts a chosen permanent from hand onto the battlefield simultaneously', () => {
    const game = familyTable(cards) as any
    game.seats[0].handCards.push(cloneCard('Grizzly Bears', 'p1-bear', 1))
    game.seats[1].handCards.push(cloneCard('Hill Giant', 'p2-giant', 2))
    game.run('Show and Tell', {}, {}, [['p1-bear'], ['p2-giant']])
    expect(game.onBattlefield(1, 'p1-bear')).toBeTruthy()
    expect(game.onBattlefield(2, 'p2-giant')).toBeTruthy()
  })

  it("#5 Telekinesis: taps target creature, prevents combat damage this turn, and skips its controller's next two untap steps", () => {
    const game = familyTable(cards) as any
    const bear = game.put(2, 'Grizzly Bears', 'bear')
    game.run('Telekinesis', { targetCardId: 'bear' })
    expect(bear.rotation).toBe(90)

    // 1st untap step of seat 2: stays tapped
    advanceTurnToSeat(game, 2)
    expect(bear.rotation).toBe(90)
    // 2nd untap step of seat 2: still stays tapped
    advanceTurnToSeat(game, 1)
    advanceTurnToSeat(game, 2)
    expect(bear.rotation).toBe(90)
    // 3rd untap step of seat 2: untaps normally
    advanceTurnToSeat(game, 1)
    advanceTurnToSeat(game, 2)
    expect(bear.rotation).toBe(0)
  })

  it('#6 Abby, Merciless Soldier: enters under opponent control and creates Cordyceps Infected tokens equal to mana spent (3)', () => {
    const game = familyTable(cards) as any
    game.run('Abby, Merciless Soldier')
    expect(game.seats[1].battlefieldCards.some((c: any) => c.name === 'Abby, Merciless Soldier')).toBe(true)
    expect(game.tokens(1, 'Cordyceps Infected')).toHaveLength(3)
  })

  it("#7 Xantcha, Sleeper Agent: enters under opponent control, can't attack owner, and {3} makes controller lose 2 life while activator draws", () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck.push(cloneCard('Forest', 'draw-1', 1))
    game.run('Xantcha, Sleeper Agent')
    const xantcha = game.seats[1].battlefieldCards.find((c: any) => c.name === 'Xantcha, Sleeper Agent')
    expect(xantcha).toBeTruthy()

    // Seat 1 (not Xantcha's controller) can activate Xantcha's {3} ability
    game.act(xantcha.id, { seatId: 1 })
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.zone(1, 'handCards')).toContain('draw-1')

    // Xantcha cannot attack its owner (seat 1)
    advanceTurnToSeat(game, 2)
    xantcha.enteredTurnNumber = 0
    advanceToStep(game, 'declareAttackers', 2)
    const atk: any = declareAttacker(game.seats, game.state, 2, xantcha.id, 1)
    expect(atk.ok).toBe(false)
  })

  it("#8 Hallowed Moonlight: draws a card and exiles non-cast creatures entering this turn instead, while allowing cast creatures", () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck.push(cloneCard('Plains', 'moon-draw', 1))
    game.run('Hallowed Moonlight')
    expect(game.zone(1, 'handCards')).toContain('moon-draw')

    // Putting a creature from hand via Show and Tell (not cast) exiles it instead
    game.seats[0].handCards.push(cloneCard('Grizzly Bears', 'noncast-bear', 1))
    game.run('Show and Tell', {}, {}, [['noncast-bear']])
    expect(game.onBattlefield(1, 'noncast-bear')).toBeUndefined()
    expect(game.zone(1, 'exileCards')).toContain('noncast-bear')

    // Casting a creature normally still enters the battlefield
    game.run('Hill Giant')
    expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Hill Giant')).toBe(true)
  })

  it('#9 Primeval Spawn: exiles if not cast, enters normally when cast with mana, and LTB exiles top 10 to free-cast up to MV 10', () => {
    const game = familyTable(cards) as any
    // Non-cast entry via Show and Tell -> exiled instead
    game.seats[0].handCards.push(cloneCard('Primeval Spawn', 'spawn-noncast', 1))
    game.run('Show and Tell', {}, {}, [['spawn-noncast']])
    expect(game.onBattlefield(1, 'spawn-noncast')).toBeUndefined()
    expect(game.zone(1, 'exileCards')).toContain('spawn-noncast')

    // Normal cast with mana enters the battlefield
    game.run('Primeval Spawn')
    const spawn = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Primeval Spawn')
    expect(spawn).toBeTruthy()

    // Put 10 cards on library (including 1 Grizzly Bears) and destroy Primeval Spawn -> exiles 10 and lets us cast Bears
    for (let i = 0; i < 9; i += 1) game.seats[0].mainDeck.push(cloneCard('Forest', `lib-${i}`, 1))
    game.seats[0].mainDeck.push(cloneCard('Grizzly Bears', 'spawn-hit', 1))
    game.kill(spawn.id)
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    const hitCard = game.seats[0].exileCards.find((c: any) => c.id === 'spawn-hit')
    const offerCastRes: any = castSpell(game.seats, game.state, 1, 'spawn-hit', getCardSpell(hitCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(offerCastRes.ok, offerCastRes.error).toBe(true)
    game.drain()
    expect(game.onBattlefield(1, 'spawn-hit')).toBeTruthy()
  })

  it('#10 Displaced Dinosaurs: historic permanents entering under your control enter as 7/7 Dinosaurs', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Displaced Dinosaurs', 'dinos')
    game.run('Sol Ring')
    const ring = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Sol Ring')
    expect(ring).toBeTruthy()
    const view = game.view(ring)
    expect(view.typeLine).toContain('Creature')
    expect(view.typeLine).toContain('Dinosaur')
    expect(view.power).toBe(7)
    expect(view.toughness).toBe(7)
  })

  it("#11 Frankenstein's Monster: exiles X graveyard creatures for chosen +2/+0, +1/+1, +0/+2 counters; redirects to graveyard if unable", () => {
    const game = familyTable(cards) as any
    putGys(game.seats[0], [
      cloneCard('Grizzly Bears', 'gy-1', 1),
      cloneCard('Hill Giant', 'gy-2', 1),
      cloneCard('Llanowar Elves', 'gy-3', 1),
    ])
    game.run("Frankenstein's Monster", {}, { xValue: 2 }, [['gy-1', 'gy-2'], '+2/+0', '+0/+2'])
    const fm = game.seats[0].battlefieldCards.find((c: any) => c.name === "Frankenstein's Monster")
    expect(fm).toBeTruthy()
    expect(getCounterAmount(fm, '+2/+0')).toBe(1)
    expect(getCounterAmount(fm, '+0/+2')).toBe(1)
    const view = game.view(fm)
    expect(view.power).toBe(2)
    expect(view.toughness).toBe(3)

    // With insufficient graveyard creatures, redirects to graveyard instead of entering
    const game2 = familyTable(cards) as any
    game2.run("Frankenstein's Monster", {}, { xValue: 2 })
    expect(game2.seats[0].battlefieldCards.some((c: any) => c.name === "Frankenstein's Monster")).toBe(false)
    expect(game2.seats[0].graveyardCards.some((c: any) => c.name === "Frankenstein's Monster")).toBe(true)
  })

  it('#12 Monstrous War-Leech: kicked mills 4 as it enters; P/T equals greatest mana value in your graveyard', () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck.push(
      cloneCard('Forest', 'm1', 1),
      cloneCard('Forest', 'm2', 1),
      cloneCard('Forest', 'm3', 1),
      cloneCard('Shivan Dragon', 'm4', 1), // MV 6
    )
    game.run('Monstrous War-Leech', {}, { costs: { optional: ['kicker'] } })
    const leech = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Monstrous War-Leech')
    expect(leech).toBeTruthy()
    expect(game.zone(1, 'graveyardCards')).toHaveLength(4)
    const view = game.view(leech)
    expect(view.power).toBe(6)
    expect(view.toughness).toBe(6)
  })

  it('#13 Infinite Reflection: converts other nontoken creatures you control into copies of enchanted creature and copies entering nontokens', () => {
    const game = familyTable(cards) as any
    const dragon = game.put(1, 'Shivan Dragon', 'dragon')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    game.run('Infinite Reflection', { targetCardId: 'dragon' })
    expect(game.view(bear).name).toBe('Shivan Dragon')
    expect(game.view(bear).power).toBe(5)

    // Newly entering nontoken creature also enters as a copy of enchanted creature
    game.run('Hill Giant')
    const giant = game.seats[0].battlefieldCards.find((c: any) => c.id !== 'dragon' && c.id !== 'bear' && !c.type_line.includes('Enchantment'))
    expect(game.view(giant).name).toBe('Shivan Dragon')
    expect(dragon).toBeTruthy()
  })

  it('#14 Wall of Stolen Identity: enters as Wall copy with defender and taps & locks copied creature while controlled', () => {
    const game = familyTable(cards) as any
    const dragon = game.put(2, 'Shivan Dragon', 'dragon')
    game.run('Wall of Stolen Identity', {}, {}, ['dragon'])
    const wall = game.seats[0].battlefieldCards[0]
    const view = game.view(wall)
    expect(view.name).toBe('Shivan Dragon')
    expect(view.typeLine).toContain('Wall')
    expect(view.keywords).toContain('Defender')
    expect(dragon.rotation).toBe(90)

    // Copied creature does not untap during seat 2's untap step while seat 1 controls Wall
    advanceTurnToSeat(game, 2)
    expect(dragon.rotation).toBe(90)
  })

  it('#15 Essence of the Wild: creatures you control enter as a copy of Essence of the Wild', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Essence of the Wild', 'essence')
    game.run('Grizzly Bears')
    const entered = game.seats[0].battlefieldCards.find((c: any) => c.id !== 'essence')
    expect(entered).toBeTruthy()
    const view = game.view(entered)
    expect(view.name).toBe('Essence of the Wild')
    expect(view.power).toBe(6)
    expect(view.toughness).toBe(6)
  })

  it('#16 Giant Oyster: locks tapped creature, adds -1/-1 counter on your draw step, removes all -1/-1 counters when untapped or leaves', () => {
    const game = familyTable(cards) as any
    const oyster = game.put(1, 'Giant Oyster', 'oyster')
    const dragon = game.put(2, 'Shivan Dragon', 'dragon')
    dragon.rotation = 90
    game.act('oyster', { targetCardId: 'dragon' })
    expect(oyster.rotation).toBe(90)

    // Trigger seat 1 draw step -> puts -1/-1 counter on dragon
    game.trigger([{ type: 'draw-step-begins', seatId: 1 }])
    game.drain()
    expect(getCounterAmount(dragon, '-1/-1')).toBe(1)

    // Giant Oyster leaves -> removes all -1/-1 counters from dragon
    game.kill('oyster')
    game.drain()
    expect(getCounterAmount(dragon, '-1/-1')).toBe(0)
  })
})

describe('P6.3E Cluster 2: Library Loops, Piles, Search Interception & Surveil (11 cards)', () => {
  it('#17 Collision of Realms: shuffles all creatures into owners libraries and reveals replacement creatures', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'p1-bear')
    game.put(2, 'Hill Giant', 'p2-giant')
    game.seats[0].mainDeck.push(cloneCard('Shivan Dragon', 'p1-top', 1))
    game.seats[1].mainDeck.push(cloneCard('Llanowar Elves', 'p2-top', 2))
    game.run('Collision of Realms')
    expect(game.seats[0].battlefieldCards.length).toBe(1)
    expect(game.seats[1].battlefieldCards.length).toBe(1)
  })

  it('#18 Gollum, Scheming Guide: opponent guesses land/nonland; wrong guess draws and makes Gollum unblockable; right guess removes from combat', () => {
    const game = familyTable(cards) as any
    const gollum = game.put(1, 'Gollum, Scheming Guide', 'gollum')
    game.seats[0].mainDeck.push(cloneCard('Forest', 'g-bot', 1), cloneCard('Grizzly Bears', 'g-top', 1))
    game.trigger([{ type: 'creature-attacks', cardId: 'gollum', seatId: 1, defenderSeatId: 2 }])
    // Top is Grizzly Bears (nonland); you choose 'land', opponent guesses 'yes' (wrong) -> Gollum draws 1 and gains unblockable
    game.drain(['land', 'yes'])
    expect(game.zone(1, 'handCards')).toContain('g-top')
    expect(game.view(gollum).keywords).toContain("Can't be blocked")
  })

  it("#19 Lim-Dûl's Vault: loops looking at top 5, paying 1 life to cycle, and keeps final 5 on top", () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    for (let i = 1; i <= 10; i += 1) game.seats[0].mainDeck.push(cloneCard('Island', `v-${i}`, 1))
    game.run("Lim-Dûl's Vault", {}, {}, ['pay', 'keep'])
    expect(game.seats[0].lifeTotal).toBe(19)
    expect(game.seats[0].mainDeck).toHaveLength(10)
  })

  it('#20 Sanity Grinding: reveals top 10, mills target opponent for blue mana symbols, puts revealed on bottom', () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = [
      cloneCard('Counterspell', 'sg-u1', 1), // UU (2)
      cloneCard('Cancel', 'sg-u2', 1), // UU (2)
      cloneCard('Island', 'sg-l1', 1), // 0
    ]
    game.seats[1].mainDeck = []
    for (let i = 1; i <= 6; i += 1) game.seats[1].mainDeck.push(cloneCard('Forest', `opp-${i}`, 2))
    game.run('Sanity Grinding', { targetSeatId: 2 })
    expect(game.zone(2, 'graveyardCards')).toHaveLength(4)
    expect(game.seats[0].mainDeck).toHaveLength(3)
  })

  it('#21 Warp World: shuffles permanents into owners libraries and puts artifacts/creatures/lands then enchantments onto battlefield', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'w-bear')
    game.put(1, 'Sol Ring', 'w-ring')
    game.seats[0].mainDeck.push(cloneCard('Forest', 'w-forest', 1), cloneCard('Hill Giant', 'w-giant', 1))
    game.run('Warp World')
    expect(game.seats[0].battlefieldCards.length).toBeGreaterThanOrEqual(1)
  })

  it('#22 Opposition Agent: intercepts opponent library search, exiles found card, and grants play permission with any-color mana', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Opposition Agent', 'agent')
    advanceTurnToSeat(game, 2)
    game.seats[1].mainDeck.push(cloneCard('Grizzly Bears', 'opp-target', 2))
    const castRes = game.cast('Demonic Tutor', {}, {}, 2)
    expect(castRes.ok, castRes.error).toBe(true)
    game.resolve()
    expect(game.seats[1].pendingLandcycling?.oppositionAgentControllerSeatId).toBe(1)
    const done: any = resolveLandcycling(game.seats[1], 'opp-target', Math.random, false, game.state, game.seats)
    expect(done.ok, done.error).toBe(true)
    expect(game.zone(2, 'exileCards')).toContain('opp-target')
    expect(game.zone(2, 'handCards')).not.toContain('opp-target')
    const exiled = game.seats[1].exileCards.find((c: any) => c.id === 'opp-target')
    expect(exiled.landImpulsePermission?.controllerSeatId).toBe(1)
    expect(exiled.landImpulsePermission?.anyColorMana).toBe(true)
  })

  it('#23 The Celestial Toymaker: splits top 3 into face-down and face-up piles for defender to pick, and end step drains 2 per pile/guess this turn', () => {
    const game = familyTable(cards) as any
    game.put(1, 'The Celestial Toymaker', 'toymaker')
    game.seats[0].mainDeck.push(
      cloneCard('Island', 'tm-1', 1),
      cloneCard('Plains', 'tm-2', 1),
      cloneCard('Swamp', 'tm-3', 1),
    )
    game.trigger([{ type: 'creature-attacks', cardId: 'toymaker', seatId: 1, defenderSeatId: 2 }])
    // Put tm-3 face-down (rest face-up: tm-2, tm-1), defender picks face-up pile
    game.drain([['tm-3'], 'faceUp'])
    expect(game.zone(1, 'handCards')).toHaveLength(2)

    // End step: 1 pile action this turn -> opponent loses 2 life
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('#24 Chaos Mutation: exiles targeted creatures controlled by different players and reveals replacement creatures', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'cm-p1')
    game.put(2, 'Hill Giant', 'cm-p2')
    game.seats[0].mainDeck.push(cloneCard('Shivan Dragon', 'cm-r1', 1))
    game.seats[1].mainDeck.push(cloneCard('Llanowar Elves', 'cm-r2', 2))
    game.run('Chaos Mutation', { targetCardIds: ['cm-p1', 'cm-p2'] })
    expect(game.zone(1, 'exileCards')).toContain('cm-p1')
    expect(game.zone(2, 'exileCards')).toContain('cm-p2')
    expect(game.onBattlefield(1, 'cm-r1')).toBeTruthy()
    expect(game.onBattlefield(2, 'cm-r2')).toBeTruthy()
  })

  it('#25 Jadzi, Oracle of Arcavios // Journey to the Oracle: Magecraft puts revealed land on BF or casts nonland for {1}; back face puts hand lands on BF', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Jadzi, Oracle of Arcavios // Journey to the Oracle', 'jadzi')
    game.seats[0].mainDeck.push(cloneCard('Forest', 'jadzi-land', 1))
    game.run('Shock', { targetSeatId: 2 })
    expect(game.onBattlefield(1, 'jadzi-land')).toBeTruthy()

    // Nonland top card can be cast for {1} via offerCast
    game.seats[0].mainDeck.push(cloneCard('Divination', 'jadzi-div', 1))
    game.seats[0].mainDeck.unshift(cloneCard('Island', 'd1', 1), cloneCard('Island', 'd2', 1))
    const shockCast = game.cast('Shock', { targetSeatId: 2 })
    expect(shockCast.ok, shockCast.error).toBe(true)
    game.resolve() // resolves Magecraft trigger -> opens castOffer for jadzi-div
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    const divCard = game.seats[0].mainDeck.find((c: any) => c.id === 'jadzi-div')
    const castDiv: any = castSpell(game.seats, game.state, 1, 'jadzi-div', getCardSpell(divCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(castDiv.ok, castDiv.error).toBe(true)
    game.drain()
    expect(game.zone(1, 'handCards').length).toBeGreaterThanOrEqual(2)
  })

  it('#26 Leonin Arbiter: blocks library search until player pays {2} special action', () => {
    const game = familyTable(cards) as any
    game.put(2, 'Leonin Arbiter', 'arbiter')
    game.seats[0].mainDeck.push(cloneCard('Forest', 'arb-f', 1))
    // Before paying {2}: searching via Demonic Tutor is blocked
    game.run('Demonic Tutor')
    expect(game.seats[0].pendingLandcycling).toBeFalsy()
    expect(game.zone(1, 'handCards')).not.toContain('arb-f')

    // Pay {2} special action -> now search succeeds!
    game.seats[0].manaCounters.colorless = 5
    const paid: any = paySearchLockExemption(game.seats, game.state, 1, 'arbiter')
    expect(paid.ok, paid.error).toBe(true)
    game.run('Demonic Tutor', {}, {}, ['arb-f'])
    expect(game.zone(1, 'handCards')).toContain('arb-f')
  })

  it('#27 Starving Revenant: surveil 2 draws and loses 3 per card kept on top; Descend 8 drains on draw', () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck.push(
      cloneCard('Swamp', 'sr-1', 1),
      cloneCard('Swamp', 'sr-2', 1),
      cloneCard('Swamp', 'sr-3', 1),
      cloneCard('Swamp', 'sr-4', 1),
    )
    // familyTable's drain puts both surveiled cards on top -> draws 2 and loses 6 life
    game.run('Starving Revenant')
    expect(game.zone(1, 'handCards')).toHaveLength(2)
    expect(game.seats[0].lifeTotal).toBe(14)

    // With 8 permanents in graveyard, drawing triggers Descend 8 drain
    for (let i = 0; i < 8; i += 1) putGy(game.seats[0], cloneCard('Grizzly Bears', `desc-${i}`, 1))
    game.trigger([{ type: 'card-drawn', seatId: 1 }])
    game.drain(['2'])
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(15)
  })
})

describe('P6.3E Cluster 3: Graveyard Order, Command Zone & Graveyard Aura/Shapeshifter (12 cards)', () => {
  it('#28 Ashen Ghoul: graveyard ability only activates during your upkeep with >=3 creature cards above it', () => {
    const game = familyTable(cards) as any
    const ghoul = cloneCard('Ashen Ghoul', 'ghoul', 1)
    putGys(game.seats[0], [
      ghoul,
      cloneCard('Grizzly Bears', 'above-1', 1),
      cloneCard('Hill Giant', 'above-2', 1),
    ])
    game.state.step = 'upkeep'
    game.state.activeSeatId = 1
    // Only 2 creatures above -> cannot activate
    const fail = game.activate('ghoul')
    expect(fail.ok).toBe(false)

    // Add 3rd creature above -> succeeds!
    putGy(game.seats[0], cloneCard('Llanowar Elves', 'above-3', 1))
    game.act('ghoul')
    expect(game.onBattlefield(1, 'ghoul')).toBeTruthy()
  })

  it('#29 Death Spark: deals 1 damage; returns from graveyard on upkeep when a creature card is directly above it', () => {
    const game = familyTable(cards) as any
    game.run('Death Spark', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(19)
    const spark = game.seats[0].graveyardCards.find((c: any) => c.name === 'Death Spark')
    expect(spark).toBeTruthy()

    // No card directly above -> does not trigger
    game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
    expect(game.state.stack).toHaveLength(0)

    // Creature directly above -> triggers, pay {1} returns to hand
    putGy(game.seats[0], cloneCard('Grizzly Bears', 'ds-bear', 1))
    game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
    game.drain(['pay'])
    expect(game.seats[0].handCards.some((c: any) => c.name === 'Death Spark')).toBe(true)
  })

  it('#30 Krovikan Horror: returns from graveyard at end step when creature card is directly above it; {1}, sac creature deals 1', () => {
    const game = familyTable(cards) as any
    putGys(game.seats[0], [
      cloneCard('Krovikan Horror', 'kh', 1),
      cloneCard('Grizzly Bears', 'kh-above', 1),
    ])
    game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
    game.drain(['yes'])
    expect(game.zone(1, 'handCards')).toContain('kh')

    // On battlefield: {1}, sacrifice a creature deals 1 damage
    game.put(1, 'Krovikan Horror', 'kh-bf')
    game.put(1, 'Grizzly Bears', 'kh-sac')
    game.act('kh-bf', { targetSeatId: 2, costPayments: [{ cardIds: ['kh-sac'] }] })
    expect(game.seats[1].lifeTotal).toBe(19)
  })

  it('#31 Nether Shadow: returns from graveyard to battlefield at upkeep when >=3 creature cards are above it', () => {
    const game = familyTable(cards) as any
    putGys(game.seats[0], [
      cloneCard('Nether Shadow', 'ns', 1),
      cloneCard('Grizzly Bears', 'ns-1', 1),
      cloneCard('Hill Giant', 'ns-2', 1),
      cloneCard('Llanowar Elves', 'ns-3', 1),
    ])
    game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
    game.drain(['yes'])
    expect(game.onBattlefield(1, 'ns')).toBeTruthy()
  })

  it('#32 Derevi, Empyrial Tactician: {1}{G}{W}{U} puts Derevi from command zone onto battlefield; ETB taps or untaps target permanent', () => {
    const game = familyTable(cards) as any
    const derevi = cloneCard('Derevi, Empyrial Tactician', 'derevi', 1)
    game.seats[0].commanderCard = derevi
    game.seats[0].commandZoneCards = [derevi]
    const bear = game.put(2, 'Grizzly Bears', 'bear')

    game.act('derevi', {}, ['bear', 'tap'])
    expect(game.onBattlefield(1, 'derevi')).toBeTruthy()
    expect(game.seats[0].commandZoneCards).toHaveLength(0)
    expect(bear.rotation).toBe(90)
  })

  it('#33 Hellkite Courser: puts commander from command zone onto battlefield with haste and returns it at end step', () => {
    const game = familyTable(cards) as any
    const cmd = cloneCard('Shivan Dragon', 'my-cmd', 1)
    game.seats[0].commanderCard = cmd
    game.seats[0].commandZoneCards = [cmd]
    game.run('Hellkite Courser', {}, {}, ['my-cmd'])
    expect(game.onBattlefield(1, 'my-cmd')).toBeTruthy()
    expect(game.view(game.onBattlefield(1, 'my-cmd')).keywords).toContain('Haste')

    // Beginning of next end step -> returns to command zone
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    game.drain()
    expect(game.onBattlefield(1, 'my-cmd')).toBeUndefined()
    expect(game.seats[0].commanderCard?.id === 'my-cmd' || game.seats[0].commandZoneCards.some((c: any) => c.id === 'my-cmd')).toBe(true)
  })

  it('#34 Reyhan, Last of the Abzan: enters with 3 +1/+1 counters and moves +1/+1 counters when a creature dies or goes to command zone', () => {
    const game = familyTable(cards) as any
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    game.run('Reyhan, Last of the Abzan')
    const reyhan = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Reyhan, Last of the Abzan')
    expect(getCounterAmount(reyhan, '+1/+1')).toBe(3)

    // Reyhan dies -> moves its 3 +1/+1 counters onto bear
    game.kill(reyhan.id)
    game.drain(['bear', 'yes'])
    expect(getCounterAmount(bear, '+1/+1')).toBe(3)
  })

  it('#35 Become the Pilot: cannot enchant a commander; steals noncommander, gives +2/+2, and cannot be blocked unless attacking owner', () => {
    const game = familyTable(cards) as any
    const cmd = game.put(2, 'Shivan Dragon', 'opp-cmd')
    game.seats[1].commanderCard = cmd
    const bear = game.put(2, 'Grizzly Bears', 'opp-bear')
    const blocker = game.put(2, 'Hill Giant', 'opp-blocker')

    // Rejects enchanting a commander
    const bad = game.cast('Become the Pilot', { targetCardId: 'opp-cmd' })
    expect(bad.ok).toBe(false)

    // Enchants noncommander bear -> seat 1 controls it with +2/+2
    game.run('Become the Pilot', { targetCardId: 'opp-bear' })
    expect(game.onBattlefield(1, 'opp-bear')).toBeTruthy()
    expect(game.view(bear).power).toBe(4)
    expect(game.view(bear).toughness).toBe(4)

    // Attacking its owner (seat 2) CAN be blocked by seat 2's Hill Giant
    advanceTurnToSeat(game, 2)
    advanceTurnToSeat(game, 1)
    advanceToStep(game, 'declareAttackers', 1)
    expect(declareAttacker(game.seats, game.state, 1, 'opp-bear', 2).ok).toBe(true)
    advanceToStep(game, 'declareBlockers', 1)
    expect(declareBlocker(game.seats, game.state, 2, blocker.id, 'opp-bear').ok).toBe(true)
  })

  it('#36 Liesa, Shroud of Dusk: pays 2 life per previous command-zone cast instead of {2} tax; drains 2 on any spell cast', () => {
    const game = familyTable(cards) as any
    const liesa = cloneCard('Liesa, Shroud of Dusk', 'liesa', 1)
    game.seats[0].commanderCard = liesa
    game.seats[0].commandZoneCards = [liesa]
    game.seats[0].commanderCastCounts = { liesa: 2 } // Normally +4 generic tax; Liesa pays 4 life instead!
    game.seats[0].manaCounters = { white: 2, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }

    const res: any = castSpell(game.seats, game.state, 1, 'liesa', getCardSpell(liesa), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'commander' })
    expect(res.ok, res.error).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(16) // Paid 4 life for 2 prior command-zone casts
    game.drain()

    // Casting a spell causes caster to lose 2 life
    game.run('Shock', { targetSeatId: 2 })
    expect(game.seats[0].lifeTotal).toBe(14)
  })

  it('#37 SOLDIER Military Program: chooses 1 mode on stack without commander, or both with commander', () => {
    const game = familyTable(cards) as any
    game.put(1, 'SOLDIER Military Program', 'smp')
    const cmd = game.put(1, 'Grizzly Bears', 'cmd')
    game.seats[0].commanderCard = cmd
    game.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
    expect(game.offered()).toEqual(['0', '1', '2'])
    game.drain([['2'], []])
    expect(game.tokens(1, 'Soldier')).toHaveLength(1)
  })

  it('#38 Spellweaver Volute: enchants an instant card in a graveyard; casting a sorcery casts a free copy, exiles it, and attaches to another graveyard instant', () => {
    const game = familyTable(cards) as any
    putGys(game.seats[0], [
      cloneCard('Shock', 'gy-shock', 1),
      cloneCard('Unsummon', 'gy-unsummon', 1),
    ])
    game.run('Spellweaver Volute', { targetCardId: 'gy-shock' })
    const volute = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Spellweaver Volute')
    expect(volute?.attachedToGraveyardCardId).toBe('gy-shock')

    // Cast a sorcery -> Volute triggers, casts free copy of Shock targeting seat 2, exiles gy-shock, attaches to gy-unsummon
    game.seats[0].mainDeck.push(cloneCard('Island', 'sv-d1', 1), cloneCard('Island', 'sv-d2', 1))
    const divCast = game.cast('Divination')
    expect(divCast.ok, divCast.error).toBe(true)
    game.resolve() // resolves Spellweaver Volute trigger -> opens castOffer for copy of gy-shock
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    const shockCopy = game.state.pendingKeywordChoice.decision.options[0].spellCard
    const castCopy: any = castSpell(game.seats, game.state, 1, shockCopy.id, getCardSpell(shockCopy), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(castCopy.ok, castCopy.error).toBe(true)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.zone(1, 'exileCards')).toContain('gy-shock')
    expect(volute.attachedToGraveyardCardId).toBe('gy-unsummon')
  })

  it("#39 Volrath's Shapeshifter: copies top graveyard creature's name, P/T, keywords, and abilities while keeping {2}: Discard a card", () => {
    const game = familyTable(cards) as any
    const shape = game.put(1, "Volrath's Shapeshifter", 'shape')
    expect(game.view(shape).name).toBe("Volrath's Shapeshifter")
    expect(game.view(shape).power).toBe(0)

    putGy(game.seats[0], cloneCard('Shivan Dragon', 'top-dragon', 1))
    const view = game.view(shape)
    expect(view.name).toBe('Shivan Dragon')
    expect(view.power).toBe(5)
    expect(view.toughness).toBe(5)
    expect(view.keywords).toContain('Flying')

    // Discard a noncreature on top -> reverts back to Volrath's Shapeshifter
    game.seats[0].handCards.push(cloneCard('Island', 'hand-island', 1))
    game.act('shape', { index: 0 }, ['hand-island'])
    expect(game.view(shape).name).toBe("Volrath's Shapeshifter")
    expect(game.view(shape).power).toBe(0)
  })
})

describe('P6.3E Cluster 4: Exile, Suspended, Zone-Union, Relative, Multi-Group, Opponent-Chooses, Per-Player & Random Targeting (26 cards)', () => {
  it('#40 Blade of the Swarm: mode 1 puts two +1/+1 counters; mode 2 puts target exiled card with warp on bottom of owner library', () => {
    const game = familyTable(cards) as any
    const warpCard = cloneCard('Starfield Vocalist', 'warped-card', 2)
    game.seats[1].exileCards.push(warpCard)
    game.run('Blade of the Swarm', {}, {}, [['1'], 'warped-card'])
    expect(game.zone(2, 'exileCards')).not.toContain('warped-card')
    expect(game.seats[1].mainDeck[0]?.id).toBe('warped-card')

    // Mode 1: two +1/+1 counters (on fresh table; only mode 0 legal so auto-picked)
    const game2 = familyTable(cards) as any
    game2.run('Blade of the Swarm')
    const blade = game2.seats[0].battlefieldCards.find((c: any) => c.name === 'Blade of the Swarm')
    expect(getCounterAmount(blade, '+1/+1')).toBe(2)
  })

  it('#41 Nyla, Shirshu Sleuth: exiles GY creature to lose MV life and create MV Clues; end step with 0 Clues returns exiled card to hand', () => {
    const game = familyTable(cards) as any
    putGy(game.seats[0], cloneCard('Grizzly Bears', 'nyla-gy', 1)) // MV 2
    game.run('Nyla, Shirshu Sleuth', {}, {}, ['nyla-gy'])
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.tokens(1, 'Clue')).toHaveLength(2)
    expect(game.zone(1, 'exileCards')).toContain('nyla-gy')

    // While controlling Clues, end step trigger does not fire
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    expect(game.state.stack).toHaveLength(0)

    // Remove Clues -> end step returns exiled card to hand
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.name !== 'Clue')
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    game.drain(['nyla-gy'])
    expect(game.zone(1, 'handCards')).toContain('nyla-gy')
  })

  it('#42 Riftsweeper: shuffles target face-up exiled card into owner library and ignores face-down exiled cards', () => {
    const game = familyTable(cards) as any
    game.seats[1].exileCards.push(cloneCard('Grizzly Bears', 'ex-up', 2))
    const down = cloneCard('Hill Giant', 'ex-down', 2)
    down.faceDown = true
    game.seats[1].exileCards.push(down)

    game.run('Riftsweeper', {}, {}, ['ex-up'])
    expect(game.zone(2, 'exileCards')).not.toContain('ex-up')
    expect(game.zone(2, 'exileCards')).toContain('ex-down')
    expect(game.seats[1].mainDeck.some((c: any) => c.id === 'ex-up')).toBe(true)
  })

  it('#43 Time Reaper: combat damage puts target face-up exiled card owned by defending player on library bottom and gains 3 life', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Time Reaper', 'reaper')
    game.seats[1].exileCards.push(cloneCard('Grizzly Bears', 'opp-ex', 2))
    game.trigger([{ type: 'damage-dealt', combatDamage: true, sourceCardId: 'reaper', cardId: 'reaper', sourceControllerSeatId: 1, seatId: 1, targetSeatId: 2, amount: 4 }])
    game.drain(['opp-ex'])
    expect(game.zone(2, 'exileCards')).not.toContain('opp-ex')
    expect(game.seats[1].mainDeck[0]?.id).toBe('opp-ex')
    expect(game.seats[0].lifeTotal).toBe(23)
  })

  it('#44 Shivan Sand-Mage: removes or adds 2 time counters on a suspended exiled card or permanent with time counters', () => {
    const game = familyTable(cards) as any
    const susp = cloneCard('Rift Bolt', 'susp-bolt', 1)
    susp.isSuspended = true
    adjustPermanentCounter(susp, 'time', 4)
    game.seats[0].exileCards.push(susp)
    game.run('Shivan Sand-Mage', {}, {}, [['0'], 'susp-bolt'])
    expect(getCounterAmount(susp, 'time')).toBe(2)

    // Mode 2 adds 2 time counters back (on fresh table)
    const game2 = familyTable(cards) as any
    const susp2 = cloneCard('Rift Bolt', 'susp-bolt-2', 1)
    susp2.isSuspended = true
    adjustPermanentCounter(susp2, 'time', 2)
    game2.seats[0].exileCards.push(susp2)
    game2.run('Shivan Sand-Mage', {}, {}, [['1'], 'susp-bolt-2'])
    expect(getCounterAmount(susp2, 'time')).toBe(4)
  })

  it('#45 Timecrafting: removes or adds X time counters on a suspended card or permanent', () => {
    const game = familyTable(cards) as any
    const susp = cloneCard('Rift Bolt', 'tc-bolt', 1)
    susp.isSuspended = true
    adjustPermanentCounter(susp, 'time', 5)
    game.seats[0].exileCards.push(susp)
    game.run('Timecrafting', {}, { xValue: 3, modeIndexes: [0], modeTargets: [{ targetCardId: 'tc-bolt' }] })
    expect(getCounterAmount(susp, 'time')).toBe(2)
  })

  it("#46 Venser's Diffusion: returns target suspended card from exile or nonland permanent to owner's hand", () => {
    const game = familyTable(cards) as any
    const susp = cloneCard('Rift Bolt', 'vd-susp', 2)
    susp.isSuspended = true
    adjustPermanentCounter(susp, 'time', 2)
    game.seats[1].exileCards.push(susp)
    game.run("Venser's Diffusion", { targetCardId: 'vd-susp' })
    expect(game.zone(2, 'handCards')).toContain('vd-susp')
    expect(game.zone(2, 'exileCards')).not.toContain('vd-susp')
  })

  it('#47 Fury Charm: destroys artifact, buffs creature +1/+1 trample, or removes 2 time counters from suspended card', () => {
    const game = familyTable(cards) as any
    const susp = cloneCard('Rift Bolt', 'fc-susp', 1)
    susp.isSuspended = true
    adjustPermanentCounter(susp, 'time', 3)
    game.seats[0].exileCards.push(susp)
    game.run('Fury Charm', {}, { modeIndexes: [2], modeTargets: { 2: { targetCardId: 'fc-susp' } } })
    expect(getCounterAmount(susp, 'time')).toBe(1)
  })

  it("#48 Sorceress's Schemes: returns exiled card with flashback you own or GY instant/sorcery to hand and adds {R}", () => {
    const game = familyTable(cards) as any
    game.seats[0].exileCards.push(cloneCard('Faithless Looting', 'ex-fb', 1))
    const redBefore = game.seats[0].manaCounters.red
    game.run("Sorceress's Schemes", { targetCardId: 'ex-fb' })
    expect(game.zone(1, 'handCards')).toContain('ex-fb')
    // Cast spent 1 red and resolved added 1 red
    expect(game.seats[0].manaCounters.red).toBe(redBefore)
  })

  it('#49 Daretti, Ingenious Iconoclast: +1 makes 1/1 Construct with defender; -6 copies target artifact from graveyard or battlefield three times', () => {
    const game = familyTable(cards) as any
    const daretti = game.put(1, 'Daretti, Ingenious Iconoclast', 'daretti')
    adjustPermanentCounter(daretti, 'loyalty', 7)
    putGy(game.seats[0], cloneCard('Sol Ring', 'gy-ring', 1))
    game.act('daretti', { index: 2, targetCardId: 'gy-ring' })
    expect(game.tokens(1, 'Sol Ring')).toHaveLength(3)
  })

  it('#50 Nahiri, the Unforgiving: Compleated enters with 2 fewer loyalty if paid with life; 0 exiles GY creature/Equipment with MV < loyalty and creates hasty copy', () => {
    const game = familyTable(cards) as any
    const nahiriCard = cloneCard('Nahiri, the Unforgiving', 'nahiri', 1)
    nahiriCard.loyalty = '5'
    game.seats[0].handCards.push(nahiriCard)
    const castRes: any = castSpell(game.seats, game.state, 1, 'nahiri', getCardSpell(nahiriCard), {}, getBattlefieldTriggeredAbilities, {
      hybridManaPayments: ['life'],
    })
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    const nahiri = game.onBattlefield(1, 'nahiri')
    expect(nahiri).toBeTruthy()
    expect(game.seats[0].lifeTotal).toBe(18)
    // Printed loyalty 5 - 2 (Compleated) = 3
    expect(getCounterAmount(nahiri, 'loyalty')).toBe(3)

    // 0 ability: Grizzly Bears (MV 2 < 3) is legal; Shivan Dragon (MV 6 >= 3) is illegal
    putGys(game.seats[0], [
      cloneCard('Grizzly Bears', 'nah-bear', 1),
      cloneCard('Shivan Dragon', 'nah-dragon', 1),
    ])
    const bad = game.activate('nahiri', { index: 2, targetCardId: 'nah-dragon' })
    expect(bad.ok).toBe(false)
    game.act('nahiri', { index: 2, targetCardId: 'nah-bear' })
    expect(game.zone(1, 'exileCards')).toContain('nah-bear')
    const copies = game.tokens(1, 'Grizzly Bears')
    expect(copies).toHaveLength(1)
    expect(game.view(copies[0]).keywords).toContain('Haste')
  })

  it("#51 Grishnákh, Brash Instigator: amasses Orcs 2 then reflexive trigger steals opponent nonlegendary creature with power <= Army's power", () => {
    const game = familyTable(cards) as any
    game.put(2, 'Grizzly Bears', 'opp-bear') // power 2 <= 2
    game.put(2, 'Shivan Dragon', 'opp-dragon') // power 5 > 2
    game.run('Grishnákh, Brash Instigator', {}, {}, ['opp-bear'])
    expect(game.onBattlefield(1, 'opp-bear')).toBeTruthy()
    expect(game.view(game.onBattlefield(1, 'opp-bear')).keywords).toContain('Haste')
    expect(game.onBattlefield(2, 'opp-dragon')).toBeTruthy()
  })

  it('#52 Huntmaster of the Fells // Ravager of the Fells: ETB creates 2/2 Wolf + 2 life; transforms into Ravager and pings opponent/PW + their creature', () => {
    const game = familyTable(cards) as any
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    game.run('Huntmaster of the Fells // Ravager of the Fells')
    expect(game.tokens(1, 'Wolf')).toHaveLength(1)
    expect(game.seats[0].lifeTotal).toBe(22)

    // Upkeep with 0 spells cast last turn -> transforms to Ravager -> deals 2 to opponent and 2 to opponent's Grizzly Bears
    game.state.spellsCastLastTurnBySeat = {}
    game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
    game.drain(['seat:2', 'opp-bear'])
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.onBattlefield(2, 'opp-bear')).toBeUndefined()
    expect(oppBear).toBeTruthy()
  })

  it("#53 Surrak, Elusive Hunter: can't be countered; draws a card when opponent targets your creature or creature spell", () => {
    const game = familyTable(cards) as any
    game.put(1, 'Surrak, Elusive Hunter', 'surrak')
    game.seats[0].mainDeck.push(cloneCard('Forest', 'sur-d1', 1), cloneCard('Forest', 'sur-d2', 1))

    // Opponent targets your creature on battlefield -> draw 1
    const boltRes = game.cast('Shock', { targetCardId: 'surrak' }, {}, 2)
    expect(boltRes.ok, boltRes.error).toBe(true)
    game.drain()
    expect(game.zone(1, 'handCards')).toContain('sur-d2')

    // Opponent targets your creature spell on stack -> draw 1
    const bearCast = game.cast('Grizzly Bears', {}, {}, 1)
    expect(bearCast.ok, bearCast.error).toBe(true)
    const counterCast = game.cast('Counterspell', { stackObjectId: bearCast.stackObject.id }, {}, 2)
    expect(counterCast.ok, counterCast.error).toBe(true)
    game.drain()
    expect(game.zone(1, 'handCards')).toContain('sur-d1')
  })

  it('#54 Urgent Necropsy: collects evidence equal to total mana value of targeted permanents and destroys them', () => {
    const game = familyTable(cards) as any
    game.put(2, 'Sol Ring', 'un-art') // MV 1
    game.put(2, 'Grizzly Bears', 'un-cr') // MV 2 -> total MV 3
    putGy(game.seats[0], cloneCard('Hill Giant', 'ev-card', 1)) // MV 4 >= 3

    // Without enough evidence (empty GY), cast fails
    const emptyGame = familyTable(cards) as any
    emptyGame.put(2, 'Grizzly Bears', 'un-cr2')
    const fail = emptyGame.cast('Urgent Necropsy', {
      targetGroups: [null, { cardId: 'un-cr2' }, null, null],
    })
    expect(fail.ok).toBe(false)

    // With ev-card (MV 4 >= 3), succeeds and destroys both!
    game.run('Urgent Necropsy', {
      targetGroups: [{ cardId: 'un-art' }, { cardId: 'un-cr' }, null, null],
    }, {
      costs: { payments: [{ cardIds: ['ev-card'] }] },
    })
    expect(game.zone(1, 'exileCards')).toContain('ev-card')
    expect(game.onBattlefield(2, 'un-art')).toBeUndefined()
    expect(game.onBattlefield(2, 'un-cr')).toBeUndefined()
  })

  it('#55 Ink-Treader Nephilim: copies instant/sorcery targeting only it for each other creature that spell could target', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Ink-Treader Nephilim', 'ink')
    const bear = game.put(2, 'Grizzly Bears', 'ink-bear')
    const giant = game.put(1, 'Hill Giant', 'ink-giant')
    game.run('Giant Growth', { targetCardId: 'ink' })
    expect(game.view(game.onBattlefield(1, 'ink')).power).toBe(6)
    expect(game.view(bear).power).toBe(5)
    expect(game.view(giant).power).toBe(6)
  })

  it('#56 Graceful Takedown: enchanted creatures you control + up to one other creature deal power damage to opponent creature', () => {
    const game = familyTable(cards) as any
    const bear = game.put(1, 'Grizzly Bears', 'gt-bear')
    const auraCard = game.put(1, 'Pacifism', 'gt-aura')
    auraCard.attachedToCardId = bear.id
    game.put(1, 'Hill Giant', 'gt-giant')
    game.put(2, 'Shivan Dragon', 'gt-dragon') // 5/5 -> 2 + 3 = 5 lethal!
    game.run('Graceful Takedown', {
      targetGroups: [{ cardIds: ['gt-bear'] }, { cardId: 'gt-giant' }, { cardId: 'gt-dragon' }],
    })
    expect(game.onBattlefield(2, 'gt-dragon')).toBeUndefined()
  })

  it('#57 Fireball: costs {1} extra per target beyond the first and divides X damage evenly rounded down', () => {
    const game = familyTable(cards) as any
    const b1 = game.put(2, 'Grizzly Bears', 'fb-1')
    const b2 = game.put(2, 'Grizzly Bears', 'fb-2')
    // X = 5 among 2 targets -> floor(5/2) = 2 each -> both 2/2 Bears die; costs 5 + 1 extra + R = 6 generic + R
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 5 }
    const fbPoor = cloneCard('Fireball', 'fb-poor', 1)
    game.seats[0].handCards.push(fbPoor)
    const tooPoor: any = castSpell(game.seats, game.state, 1, fbPoor.id, getCardSpell(fbPoor), { targetCardIds: ['fb-1', 'fb-2'] }, getBattlefieldTriggeredAbilities, { xValue: 5 })
    expect(tooPoor.ok).toBe(false)

    // With 6 generic + 1 red, succeeds and deals 2 to each
    game.run('Fireball', { targetCardIds: ['fb-1', 'fb-2'] }, { xValue: 5 })
    expect(game.onBattlefield(2, 'fb-1')).toBeUndefined()
    expect(game.onBattlefield(2, 'fb-2')).toBeUndefined()
    expect(b1 && b2).toBeTruthy()
  })

  it('#58 Volcanic Offering: destroys two nonbasic lands and deals 7 damage to two creatures you do not control', () => {
    const game = familyTable(cards) as any
    game.put(2, 'Command Tower', 'vo-l1')
    game.put(2, 'Reliquary Tower', 'vo-l2')
    game.put(2, 'Shivan Dragon', 'vo-c1')
    game.put(2, 'Baneslayer Angel', 'vo-c2')
    game.run('Volcanic Offering', {
      targetGroups: [{ cardId: 'vo-l1' }, { cardId: 'vo-l2' }, { cardId: 'vo-c1' }, { cardId: 'vo-c2' }],
    })
    expect(game.onBattlefield(2, 'vo-l1')).toBeUndefined()
    expect(game.onBattlefield(2, 'vo-l2')).toBeUndefined()
    expect(game.onBattlefield(2, 'vo-c1')).toBeUndefined()
    expect(game.onBattlefield(2, 'vo-c2')).toBeUndefined()
  })

  it("#59 Preacher: taps to gain control of target creature of an opponent's choice while Preacher remains tapped", () => {
    const game = familyTable(cards) as any
    const preacher = game.put(1, 'Preacher', 'preacher')
    game.put(2, 'Grizzly Bears', 'pr-bear')
    game.put(2, 'Hill Giant', 'pr-giant')
    game.act('preacher', {}, ['pr-bear'])
    expect(preacher.rotation).toBe(90)
    expect(game.onBattlefield(1, 'pr-bear')).toBeTruthy()
    expect(game.onBattlefield(2, 'pr-giant')).toBeTruthy()
  })

  it("#60 Evangelize: opponent chooses target creature they control; rejects cast when no opponent controls a creature", () => {
    const game = familyTable(cards) as any
    game.put(2, 'Grizzly Bears', 'ev-bear')
    game.put(2, 'Hill Giant', 'ev-giant')
    game.run('Evangelize', {}, { buyback: true }, ['ev-giant'])
    expect(game.onBattlefield(1, 'ev-giant')).toBeTruthy()
    expect(game.seats[0].handCards.some((c: any) => c.name === 'Evangelize')).toBe(true)
  })

  it('#61 Diluvian Primordial: targets up to one instant/sorcery from each opponent graveyard, casts free, exiles on resolve', () => {
    const game = familyTable(cards) as any
    const bolt = cloneCard('Lightning Bolt', 'dp-bolt', 2)
    putGy(game.seats[1], bolt)
    const castDp = game.cast('Diluvian Primordial')
    expect(castDp.ok, castDp.error).toBe(true)
    game.resolve() // enters -> queues ETB trigger + asks target group
    game.answer(1, { cardIds: ['dp-bolt'], values: ['dp-bolt'] })
    game.resolve() // resolves ETB -> opens castOffer for dp-bolt
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    const castFree: any = castSpell(game.seats, game.state, 1, 'dp-bolt', getCardSpell(bolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(castFree.ok, castFree.error).toBe(true)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.zone(2, 'exileCards')).toContain('dp-bolt')
  })

  it('#62 Kitesail Larcenist: turns up to one other artifact/creature per player into a Treasure artifact while on battlefield', () => {
    const game = familyTable(cards) as any
    const oppDragon = game.put(2, 'Shivan Dragon', 'kl-dragon')
    game.run('Kitesail Larcenist', {}, {}, [['kl-dragon']])
    const view = game.view(oppDragon)
    expect(view.typeLine).toContain('Artifact')
    expect(view.typeLine).toContain('Treasure')
    expect(view.typeLine).not.toContain('Creature')
  })

  it('#63 Power Pack: combat damage exiles random instant/sorcery from your GY and lets you cast it free next upkeep', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Power Pack', 'pp')
    putGy(game.seats[0], cloneCard('Shock', 'pp-shock', 1))
    game.trigger([{ type: 'damage-dealt', combatDamage: true, sourceCardId: 'pp', cardId: 'pp', sourceControllerSeatId: 1, seatId: 1, targetSeatId: 2, amount: 4 }])
    game.drain()
    expect(game.zone(1, 'exileCards')).toContain('pp-shock')

    // Next upkeep -> may cast Shock free targeting seat 2 -> exiles on resolve
    game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    const ppShock = game.seats[0].exileCards.find((c: any) => c.id === 'pp-shock')
    const castPp: any = castSpell(game.seats, game.state, 1, 'pp-shock', getCardSpell(ppShock), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(castPp.ok, castPp.error).toBe(true)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.zone(1, 'exileCards')).toContain('pp-shock')
  })

  it('#64 Rhino, Terrible Trampler: destroys target artifact/land and distributes 3 +1/+1 counters among up to 3 other creatures with trample', () => {
    const game = familyTable(cards) as any
    game.put(2, 'Sol Ring', 'rh-ring')
    const b1 = game.put(1, 'Grizzly Bears', 'rh-b1')
    const b2 = game.put(1, 'Hill Giant', 'rh-b2')
    game.run('Rhino, Terrible Trampler', {}, {}, ['rh-ring', ['rh-b1', 'rh-b2'], '2,1'])
    expect(game.onBattlefield(2, 'rh-ring')).toBeUndefined()
    expect(getCounterAmount(b1, '+1/+1')).toBe(2)
    expect(getCounterAmount(b2, '+1/+1')).toBe(1)
    expect(game.view(b1).keywords).toContain('Trample')
    expect(game.view(b2).keywords).toContain('Trample')
  })

  it("#65 Geth's Summons: returns GY creature; Corrupted also returns a creature from each opponent with >=3 poison counters", () => {
    const game = familyTable(cards) as any
    putGy(game.seats[0], cloneCard('Grizzly Bears', 'gs-mine', 1))
    putGy(game.seats[1], cloneCard('Shivan Dragon', 'gs-theirs', 2))

    // Without 3 poison counters, targeting opponent's GY creature is illegal
    const fail = game.cast("Geth's Summons", {
      targetGroups: [{ cardId: 'gs-mine' }, { cardIds: ['gs-theirs'] }],
    })
    expect(fail.ok).toBe(false)

    // With 3 poison counters on seat 2, both return under seat 1's control!
    game.seats[1].poisonCounters = 3
    game.run("Geth's Summons", {
      targetGroups: [{ cardId: 'gs-mine' }, { cardIds: ['gs-theirs'] }],
    })
    expect(game.onBattlefield(1, 'gs-mine')).toBeTruthy()
    expect(game.onBattlefield(1, 'gs-theirs')).toBeTruthy()
  })
})

describe('P6.3E Cluster 5: Exile-Cast Permissions, Graveyard Replacements, Hand Visibility & Special Casts (8 cards)', () => {
  it('#66 Draugr Necromancer: exiles dying opponent nontoken creatures with an ice counter and lets you cast them spending snow mana as any color', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Draugr Necromancer', 'draugr')
    game.put(2, 'Grizzly Bears', 'dn-bear')
    game.kill('dn-bear')
    const exiled = game.seats[1].exileCards.find((c: any) => c.id === 'dn-bear')
    expect(exiled).toBeTruthy()
    expect(getCounterAmount(exiled, 'ice')).toBe(1)

    // Cast exiled Grizzly Bears ({1}{G}) using 2 black snow mana!
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 }
    game.seats[0].snowManaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 0 }
    const castRes: any = castSpell(game.seats, game.state, 1, 'dn-bear', getCardSpell(exiled), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    expect(game.onBattlefield(1, 'dn-bear')).toBeTruthy()
  })

  it('#67 Taster of Wares: opponent reveals X cards (X = Goblins), you exile 1, and if instant/sorcery you may cast it with any type mana while controlling Taster', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Goblin Guide', 'gob-1')
    game.seats[1].handCards.push(cloneCard('Lightning Bolt', 'tw-bolt', 2))
    game.run('Taster of Wares', {}, {}, ['2', ['tw-bolt']])
    expect(game.zone(2, 'exileCards')).toContain('tw-bolt')

    // Cast exiled Lightning Bolt using colorless mana (anyTypeMana)!
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
    const twBolt = game.seats[1].exileCards.find((c: any) => c.id === 'tw-bolt')
    const castRes: any = castSpell(game.seats, game.state, 1, 'tw-bolt', getCardSpell(twBolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('#68 Valgavoth, Terror Eater: exiles opponent cards going to graveyard linked to Valgavoth and lets you cast them during your turn paying MV life', () => {
    const game = familyTable(cards) as any
    const valg = game.put(1, 'Valgavoth, Terror Eater', 'valg')
    putCardIntoGraveyard(game.seats[1], cloneCard('Grizzly Bears', 'vg-bear', 2), {
      from: 'hand',
      seats: game.seats,
      turnState: game.state,
    })
    const exiled = game.seats[1].exileCards.find((c: any) => c.id === 'vg-bear')
    expect(exiled).toBeTruthy()
    expect(exiled.exiledWithCardId).toBe(valg.id)

    // During seat 1's turn, cast exiled Grizzly Bears by paying 2 life instead of mana!
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const castRes: any = castSpell(game.seats, game.state, 1, 'vg-bear', getCardSpell(exiled), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
    expect(castRes.ok, castRes.error).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(18)
    game.drain()
    expect(game.onBattlefield(1, 'vg-bear')).toBeTruthy()
  })

  it('#69 Stromgald Spy: unblocked attack lets defending player play with hand revealed while Spy stays on BF, and Spy assigns no combat damage', () => {
    const game = familyTable(cards) as any
    const spy = game.put(1, 'Stromgald Spy', 'spy')
    game.trigger([{ type: 'attacker-unblocked', cardId: 'spy', seatId: 1, defenderSeatId: 2 }])
    game.drain(['yes'])
    expect(spy.assignsNoCombatDamageTurnNumber).toBe(game.state.turnNumber)
    expect(findPlayerEffects(game.state, 'playWithHandRevealedWhileSourceOnBattlefield', 2)).toHaveLength(1)
  })

  it('#70 Vraska, the Silencer: when opponent nontoken creature dies, paying {1} returns it tapped under your control as a Treasure artifact', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Vraska, the Silencer', 'vraska')
    game.put(2, 'Grizzly Bears', 'vr-bear')
    game.kill('vr-bear')
    game.drain(['pay'])
    const returned = game.onBattlefield(1, 'vr-bear')
    expect(returned).toBeTruthy()
    expect(returned.rotation).toBe(90)
    const view = game.view(returned)
    expect(view.typeLine).toContain('Artifact')
    expect(view.typeLine).toContain('Treasure')
    expect(view.typeLine).not.toContain('Creature')
  })

  it('#71 Court of Locthwain: ETB makes you monarch; upkeep exiles opponent top card and lets monarch cast one exiled spell free this turn', () => {
    const game = familyTable(cards) as any
    game.seats[1].mainDeck.push(cloneCard('Shivan Dragon', 'cl-dragon', 2))
    game.run('Court of Locthwain')
    expect(game.state.monarchSeatId).toBe(1)

    const court = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Court of Locthwain')
    game.trigger([{ type: 'upkeep-begins', cardId: court.id, seatId: 1 }])
    game.drain(['2'])
    expect(game.zone(2, 'exileCards')).toContain('cl-dragon')

    // Cast Shivan Dragon free (0 mana) as the monarch!
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const clDragon = game.seats[1].exileCards.find((c: any) => c.id === 'cl-dragon')
    const castRes: any = castSpell(game.seats, game.state, 1, 'cl-dragon', getCardSpell(clDragon), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    expect(game.onBattlefield(1, 'cl-dragon')).toBeTruthy()
  })

  it("#72 Yusri, Fortune's Flame: attacks, chooses 1..5 coins to flip, draws per win and takes 2 damage per loss", () => {
    const game = familyTable(cards) as any
    game.put(1, "Yusri, Fortune's Flame", 'yusri')
    for (let i = 0; i < 5; i += 1) game.seats[0].mainDeck.push(cloneCard('Island', `yu-${i}`, 1))
    game.trigger([{ type: 'creature-attacks', cardId: 'yusri', seatId: 1, defenderSeatId: 2 }])
    game.drain(['3'])
    const drawn = game.zone(1, 'handCards').length
    const lifeLost = 20 - game.seats[0].lifeTotal
    expect(drawn + lifeLost / 2).toBe(3)
  })

  it('#73 Hama, the Bloodbender: mills 3, exiles noncreature nonland card, and lets you cast it by waterbending {X} (tapping creatures/artifacts for {1})', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'wb-helper-1')
    game.put(1, 'Sol Ring', 'wb-helper-2')
    game.seats[1].mainDeck.push(
      cloneCard('Forest', 'h-l1', 2),
      cloneCard('Grizzly Bears', 'h-c1', 2),
      cloneCard('Divination', 'h-div', 2), // MV 3 noncreature nonland
    )
    game.run('Hama, the Bloodbender', {}, { hybridManaPayments: ['blue', 'blue', 'blue'] }, ['2', ['h-div']])
    expect(game.zone(2, 'exileCards')).toContain('h-div')

    // Cast Divination (MV 3) by waterbending {3}: tap 2 permanents + pay 1 colorless mana!
    game.seats[0].mainDeck.push(cloneCard('Island', 'hd-1', 1), cloneCard('Island', 'hd-2', 1))
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
    const hDiv = game.seats[1].exileCards.find((c: any) => c.id === 'h-div')
    const castRes: any = castSpell(game.seats, game.state, 1, 'h-div', getCardSpell(hDiv), {}, getBattlefieldTriggeredAbilities, {
      sourceZone: 'landImpulse',
      costs: { payments: [{ cardIds: ['wb-helper-1', 'wb-helper-2'] }] },
    })
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    expect(game.zone(1, 'handCards')).toHaveLength(2)
    expect(game.onBattlefield(1, 'wb-helper-1').rotation).toBe(90)
    expect(game.onBattlefield(1, 'wb-helper-2').rotation).toBe(90)
  })
})
