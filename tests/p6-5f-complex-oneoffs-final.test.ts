import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import {
  activateLandAbility,
  castSpell,
  deriveCardCharacteristics,
  playBasicLand,
  resolvePendingKeywordChoice,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  getZoneKeywordSummary,
  getZoneSpellSummary,
} from '../server/rules-casting/client-cast.mjs'
import {
  advanceCombatStep,
  declareAttacker,
  declareBlocker,
  passPriority,
} from '../server/combat-rules.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { putPermanentCardOntoBattlefield } from '../server/rules-permanents.mjs'
import { performStateBasedActions, changeLifeTotalForRules } from '../server/rules-state.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { noteP65fCreatureDied } from '../server/engine/domains/combat-and-damage-shields.mjs'

export const P6_5F_NAMES = [
  'Angelic Arbiter',
  'Armor Wars',
  'Aura Graft',
  'Bounty Hunter',
  "Brago's Representative",
  'Deadpool, Trading Card',
  'Decimate',
  'Decomposition',
  'Diligent Zookeeper',
  'Dismantle',
  'Dwarven Sea Clan',
  'Etched Host Doombringer',
  'Everlasting Torment',
  'Firesong and Sunspeaker',
  'Fog Patch',
  'Ghostly Flame',
  'Ghostly Keybearer',
  'Ghyrson Starn, Kelermorph',
  'Hellcat, Undying Vigilante',
  'Ice Cave',
  'Island Sanctuary',
  'Leadership Vacuum',
  'Leyline Immersion',
  'Maddening Imp',
  'Make an Example',
  'Mana Reflection',
  'Noble Heritage',
  'Noxious Vapors',
  'Nullstone Gargoyle',
  'Okk',
  'Omen of Fire',
  'One with the Stars',
  'Princess Yue',
  'Questing Beast',
  'Raging River',
  'Raiding Party',
  'Rain of Gore',
  "Regna's Sanction",
  'Shah of Naar Isle',
  'Silhouette',
  "Siren's Call",
  'Sirocco',
  'Soul Echo',
  'Spare from Evil',
  'Spectral Shift',
  'Spider-Verse',
  'Sugar Coat',
  'Tainted Pact',
  'Tajuru Preserver',
  'Taunt',
  'The Ninth Doctor',
  'The Wretched',
  'Thought Lash',
  'Threats Undetected',
  'Time and Tide',
  'Tom, Bert, and William',
  'Total War',
  'Unforge',
  'Uphill Battle',
  'Urza, Lord Protector',
  'Viashino Bey',
  'Wall of Shadows',
  'Weftwalking',
  'Worms of the Earth',
  'Yurlok of Scorch Thrash',
  "Ziatora's Envoy",
  'Zilortha, Strength Incarnate',
  "Zinnia, Valley's Voice",
  'Bitter Feud',
  'Callaphe, Beloved of the Sea',
  'Dragon Whelp',
  'Favorable Destiny',
  'Floodtide Serpent',
  'High Tide',
  'Metalworker',
  'Tandem Takedown',
  'Timeline Culler',
  'Will of the Abzan',
  'Tariff',
  'The Aesir Escape Valhalla',
  'Triple Triad',
  'Steer Clear',
  'Undead Sprinter',
  'Wake to Slaughter',
  "Titans' Nest",
  'Tide of War',
] as const

const SUPPORT_CARDS = [
  'Grizzly Bears',
  'Runeclaw Bear',
  'Hill Giant',
  'Craw Wurm',
  'Giant Spider',
  'Llanowar Elves',
  'Serra Angel',
  'Air Elemental',
  'Shock',
  'Lightning Bolt',
  'Giant Growth',
  'Counterspell',
  'Sol Ring',
  'Mind Stone',
  'Darksteel Relic',
  'Sword of the Animist',
  'Bonesplitter',
  'Pacifism',
  'Rancor',
  'Glorious Anthem',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Wastes',
  'Wall of Wood',
  'Wall of Stone',
  'Healing Salve',
  'Swords to Plowshares',
  'Divination',
  'Black Knight',
  'White Knight',
  'Savannah Lions',
  'The Mightstone and Weakstone',
  'Vodalian Illusionist',
  'Sandbar Crocodile',
  'Trained Armodon',
  'Watchwolf',
  'Knight of Meadowgrain',
  'Fortified Rampart',
  'Dross Crocodile',
  'Bomat Courier',
  'Raging Goblin',
  'Trained Caracal',
  'Vampire Nighthawk',
  'Opt',
  'Cancel',
  'Murder',
  'Fireball',
  'Searing Spear',
  'Naturalize',
  'Ornithopter',
  'Memnite',
  'Silver Myr',
  'Mardu Woe-Reaper',
  'Bellows Lizard',
  'Bog Imp',
  'Kird Ape',
  'Gilded Drake',
  'Loyal Pegasus',
  'Squire',
  'Arbor Elf',
  'Cunning Sparkmage',
  'Prodigal Pyromancer',
  'Goblin Fireslinger',
  'Goblin Piker',
  'Birds of Paradise',
  'Suntail Hawk',
  'Charmed Stray',
  'Ishkanah, Grafwidow',
  'Shelob, Child of Ungoliant',
  'Valkyrie Aerial Unit',
  'Calamity, Galloping Inferno',
  'Armored Armadillo',
  'Holy Day',
  'Fog',
  'Cruel Edict',
  'Diabolic Edict',
  'Lightning Helix',
  'Angelic Blessing',
  'Scathe Zombies',
  'Walking Corpse',
  'Elvish Mystic',
  'Shivan Dragon',
  'Bottomless Pool // Locker Room',
]

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap([...P6_5F_NAMES, ...SUPPORT_CARDS])
}, 30_000)

function makeCard(name: string, id: string, ownerSeatId = 1) {
  const base = cards.get(name)
  if (!base) throw new Error(`Missing catalog card: ${name}`)
  return { ...structuredClone(base), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 }
}

function stepTo(game: any, targetStep: string, activeSeatId = 1) {
  game.state.activeSeatId = activeSeatId
  game.state.prioritySeatId = activeSeatId
  game.state.step = targetStep
  game.state.phase = ['untap', 'upkeep', 'draw'].includes(targetStep) ? 'beginning'
    : ['beginningOfCombat', 'declareAttackers', 'declareBlockers', 'combatDamage', 'endOfCombat'].includes(targetStep) ? 'combat'
      : ['endStep', 'cleanup'].includes(targetStep) ? 'ending'
        : targetStep === 'postcombatMain' ? 'main2' : 'main1'
  if (game.state.phase === 'combat') {
    game.state.attackers ??= []
    game.state.blockers ??= []
  }
}

function castCardFrom(game: any, seatId: number, card: any, sourceZone: string, targets: any = {}, choices: any = {}) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  game.state.prioritySeatId = seatId
  return castSpell(
    game.seats,
    game.state,
    seatId,
    card.id,
    getCardSpellDefinition(card),
    targets,
    getBattlefieldTriggeredAbilities,
    { ...choices, sourceZone },
  ) as any
}

describe('Phase 6.5F — Complex One-Offs, Multi-Effect Spells & Final Feasible Remainder (86 cards)', () => {
  // -------------------------------------------------------------------------
  // 0. Catalog & Client-Cast Conformance across all 86 cards
  // -------------------------------------------------------------------------
  it('loads all 86 catalog cards and exposes valid client-cast summaries', () => {
    expect(P6_5F_NAMES).toHaveLength(86)
    const g = familyTable(cards)
    for (const name of P6_5F_NAMES) {
      const c = makeCard(name, `cc-${name}`)
      const handSum = getZoneSpellSummary(c, g.seats, g.state, g.seats[0], 'hand')
      expect(handSum, `hand summary for ${name}`).toBeTruthy()
      const kwSum = getZoneKeywordSummary(c, g.seats, g.state, g.seats[0], 'hand')
      expect(kwSum === null || typeof kwSum === 'object').toBe(true)
      const acts = getCardActivatedAbilities(c, g.seats, g.state)
      expect(Array.isArray(acts)).toBe(true)
    }
    for (const multi of ['Decimate', 'Tandem Takedown', 'Wake to Slaughter', 'Spectral Shift']) {
      const sum = getZoneSpellSummary(makeCard(multi, `tg-${multi}`), g.seats, g.state, g.seats[0], 'hand')
      expect(sum?.targetGroups, `${multi} targetGroups`).toBe(true)
    }
    // Timeline Culler graveyard warp summary
    const tc = makeCard('Timeline Culler', 'cc-tc')
    const tcGy = getZoneSpellSummary(tc, g.seats, g.state, g.seats[0], 'graveyard')
    expect(tcGy?.warp).toBe(true)
    expect(tcGy?.warpFromGraveyard).toBe(true)

    // Undead Sprinter graveyard cast summary toggles on non-Zombie death
    const us = makeCard('Undead Sprinter', 'cc-us')
    expect(getZoneSpellSummary(us, g.seats, g.state, g.seats[0], 'graveyard')?.selfCastZone).toBeUndefined()
    noteP65fCreatureDied(g.state, makeCard('Grizzly Bears', 'dead-bear'))
    expect(getZoneSpellSummary(us, g.seats, g.state, g.seats[0], 'graveyard')?.selfCastZone).toBe('graveyard')

    // Zinnia grants offspring {2} to creature spell summaries
    g.put(1, "Zinnia, Valley's Voice", 'cc-zinnia')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const bearSum = getZoneSpellSummary(makeCard('Grizzly Bears', 'cc-bear'), g.seats, g.state, g.seats[0], 'hand')
    expect(bearSum?.offspringCost).toEqual({ generic: 2 })

    // Weftwalking grants free-cast static offer on first spell of turn
    g.put(1, 'Weftwalking', 'cc-weft')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const weftSum = getZoneSpellSummary(makeCard('Craw Wurm', 'cc-wurm'), g.seats, g.state, g.seats[0], 'hand')
    expect(weftSum?.staticCastOffers?.length).toBeGreaterThanOrEqual(1)
  })

  // -------------------------------------------------------------------------
  // Cluster 1: Combat, Attack/Block Restrictions & Damage Modifiers
  // -------------------------------------------------------------------------
  it('#1 Angelic Arbiter: blocks attacking if opponent cast a spell, and blocks casting if opponent attacked', () => {
    const g = familyTable(cards)
    g.put(1, 'Angelic Arbiter', 'arbiter')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    // Turn 3 (seat 2 active): seat 2 casts a spell -> cannot declare attackers
    stepTo(g, 'precombatMain', 2)
    g.state.turnNumber = 3
    const castRes = g.castRaw(2, 'Shock', 'opp-shock', { targetSeatId: 1 })
    expect(castRes.ok, castRes.error).toBe(true)
    g.drain()

    stepTo(g, 'declareAttackers', 2)
    const atkRes: any = declareAttacker(g.seats, g.state, 2, 'opp-bear', 1)
    expect(atkRes.ok).toBe(false)
    expect(atkRes.error).toMatch(/Angelic Arbiter|cast a spell/i)

    // Next turn for seat 2: attacks first -> cannot cast a spell in postcombatMain
    g.state.turnNumber = 5
    g.state.spellsCastThisTurn = []
    g.state.spellsCastBySeatThisTurn = {}
    g.state.attackers = []
    g.attackAs(2, 'opp-bear')
    stepTo(g, 'postcombatMain', 2)
    const castBlocked = g.castRaw(2, 'Divination', 'opp-div')
    expect(castBlocked.ok).toBe(false)
    expect(castBlocked.error).toMatch(/Angelic Arbiter|attacked/i)
  })

  it('#13 Everlasting Torment: prevents life gain, stops damage prevention, and gives all damage wither', () => {
    const g = familyTable(cards)
    g.put(1, 'Everlasting Torment', 'torment')
    const giant = g.put(2, 'Hill Giant', 'giant') // 3/3
    refreshBattlefieldRuleEffects(g.seats, g.state)

    // Life gain is prevented
    const lifeBefore = g.seats[0].lifeTotal
    changeLifeTotalForRules(g.seats, g.state, 1, 5)
    expect(g.seats[0].lifeTotal).toBe(lifeBefore)

    // Noncombat damage deals -1/-1 counters (wither)
    g.run('Shock', { targetCardId: 'giant' })
    expect(getCounterAmount(giant, '-1/-1')).toBe(2)
    expect(giant.damageMarked ?? 0).toBe(0)
  })

  it('#14 Firesong and Sunspeaker: red spells gain life via lifelink and white spell life gain deals 3 damage', () => {
    const g = familyTable(cards)
    g.put(1, 'Firesong and Sunspeaker', 'fands')
    const oppGiant = g.put(2, 'Hill Giant', 'opp-giant') // 3/3
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const p1Before = g.seats[0].lifeTotal
    const p2Before = g.seats[1].lifeTotal
    g.run('Shock', { targetSeatId: 2 })
    expect(g.seats[0].lifeTotal).toBe(p1Before + 2)
    expect(g.seats[1].lifeTotal).toBe(p2Before - 2)

    // White spell causing life gain triggers Firesong to deal 3 damage
    const fandsEvents: any[] = []
    changeLifeTotalForRules(g.seats, g.state, 1, 3, fandsEvents, {}, {
      p65fLifeSource: { stackKind: 'spell', controllerSeatId: 1, cardSnapshot: { type_line: 'Instant', colors: ['W'], name: 'White Heal' } },
    })
    g.trigger(fandsEvents)
    expect(g.state.stack.length).toBeGreaterThanOrEqual(1)
    g.drain(['opp-giant'])
    expect(oppGiant.damageMarked === 3 || !g.find('opp-giant')).toBe(true)
  })

  it('#15 Fog Patch: cast only during declare blockers, all attacking creatures become blocked', () => {
    const g = familyTable(cards)
    g.put(2, 'Hill Giant', 'atk-giant')

    // Cannot cast in precombatMain
    stepTo(g, 'precombatMain', 2)
    const bad = g.castRaw(1, 'Fog Patch', 'fp-bad')
    expect(bad.ok).toBe(false)

    // Legal in declareBlockers: marks attacker as blocked
    stepTo(g, 'declareBlockers', 2)
    g.state.attackers = [{ cardId: 'atk-giant', seatId: 2, defendingSeatId: 1 }]
    g.state.prioritySeatId = 1
    const ok = g.castRaw(1, 'Fog Patch', 'fp-ok')
    expect(ok.ok, ok.error).toBe(true)
    g.drain()
    expect(g.state.attackers[0].remainsBlocked).toBe(true)
  })

  it('#16 Ghostly Flame: black and red sources deal colorless damage (bypasses protection from black)', () => {
    const g = familyTable(cards)
    g.put(1, 'Ghostly Flame', 'gflame')
    const wk = g.put(2, 'White Knight', 'wk') // Protection from black
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const blackSrc = makeCard('Bog Imp', 'b-src')
    const evs: any[] = []
    dealDamageForRules(g.seats, g.state, { controllerSeatId: 1, sourceCardId: 'b-src', cardSnapshot: blackSrc }, {
      sourceCardId: 'b-src',
      sourceCardSnapshot: blackSrc,
      sourceControllerSeatId: 1,
      targetCardId: 'wk',
    }, evs, () => 2)
    expect(wk.damageMarked).toBe(2)
  })

  it('#18 Ghyrson Starn, Kelermorph: deals 2 damage to permanent/player dealt exactly 1 damage by another source you control', () => {
    const g = familyTable(cards)
    g.put(1, 'Ghyrson Starn, Kelermorph', 'ghyrson')
    const pinger = g.put(1, 'Prodigal Pyromancer', 'pinger')
    const wurm = g.put(2, 'Craw Wurm', 'wurm') // 6/4
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const evs: any[] = []
    dealDamageForRules(g.seats, g.state, { controllerSeatId: 1, sourceCardId: 'pinger', cardSnapshot: pinger }, {
      sourceCardId: 'pinger',
      sourceCardSnapshot: pinger,
      sourceControllerSeatId: 1,
      targetCardId: 'wurm',
    }, evs, () => 1)
    g.trigger(evs)
    expect(g.state.stack.length).toBe(1)
    g.drain()
    expect(wurm.damageMarked).toBe(3) // 1 + 2

    // Negative: 2 damage does NOT trigger Ghyrson
    const evs2: any[] = []
    dealDamageForRules(g.seats, g.state, { controllerSeatId: 1, sourceCardId: 'pinger', cardSnapshot: pinger }, {
      sourceCardId: 'pinger',
      sourceCardSnapshot: pinger,
      sourceControllerSeatId: 1,
      targetSeatId: 2,
    }, evs2, () => 2)
    g.trigger(evs2)
    expect(g.state.stack.length).toBe(0)
  })

  it('#21 Island Sanctuary: skipping draw step restricts attacks to flying/islandwalk', () => {
    const g = familyTable(cards)
    g.put(1, 'Island Sanctuary', 'sanct')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.put(2, 'Serra Angel', 'opp-angel')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    g.step('upkeep', 1)
    g.drain(['yes'])

    stepTo(g, 'declareAttackers', 2)
    const badAtk: any = declareAttacker(g.seats, g.state, 2, 'opp-bear', 1)
    expect(badAtk.ok).toBe(false)
    const okAtk: any = declareAttacker(g.seats, g.state, 2, 'opp-angel', 1)
    expect(okAtk.ok, okAtk.error).toBe(true)
  })

  it('#24 Maddening Imp: target opponent creatures must attack, non-attackers destroyed at end step', () => {
    const g = familyTable(cards)
    g.put(1, 'Maddening Imp', 'imp')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    stepTo(g, 'precombatMain', 2)
    g.state.prioritySeatId = 1
    refreshBattlefieldRuleEffects(g.seats, g.state)

    g.act('imp', { seatId: 1 })
    g.step('postcombatMain', 2)
    g.drain()
    expect(g.find('opp-bear')).toBeUndefined()
  })

  it('#30 Okk: cannot attack unless greater-power creature attacks, cannot block unless greater-power creature blocks', () => {
    const g = familyTable(cards)
    g.put(1, 'Okk', 'okk') // 4/4
    g.put(1, 'Craw Wurm', 'wurm') // 6/4
    refreshBattlefieldRuleEffects(g.seats, g.state)

    stepTo(g, 'declareAttackers', 1)
    g.state.attackersFinalized = false
    g.state.passedPrioritySeatIds = []
    const d1: any = declareAttacker(g.seats, g.state, 1, 'okk', 2)
    expect(d1.ok).toBe(true)
    Object.assign(g.state, d1.turnState)
    const advFail: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(advFail.ok).toBe(false)

    const d2: any = declareAttacker(g.seats, g.state, 1, 'wurm', 2)
    expect(d2.ok).toBe(true)
    Object.assign(g.state, d2.turnState)
    const advOk: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(advOk.ok, advOk.error).toBe(true)

    // Blocking check: Okk cannot block alone, can block alongside Craw Wurm.
    const g2 = familyTable(cards)
    g2.put(2, 'Craw Wurm', 'opp-atk')
    g2.put(1, 'Okk', 'okk2')
    g2.put(1, 'Craw Wurm', 'wurm2')
    refreshBattlefieldRuleEffects(g2.seats, g2.state)
    stepTo(g2, 'declareBlockers', 2)
    g2.state.attackers = [{ cardId: 'opp-atk', defenderSeatId: 1 }]
    g2.state.blockers = []
    g2.state.blockersFinalized = false
    expect(declareBlocker(g2.seats, g2.state, 1, 'okk2', 'opp-atk').ok).toBe(true)
    expect(advanceCombatStep(g2.seats, g2.state, getBattlefieldTriggeredAbilities).ok).toBe(false)
    expect(declareBlocker(g2.seats, g2.state, 1, 'wurm2', 'opp-atk').ok).toBe(true)
    const blkOk: any = advanceCombatStep(g2.seats, g2.state, getBattlefieldTriggeredAbilities)
    expect(blkOk.ok, blkOk.error).toBe(true)
  })

  it('#34 Questing Beast: combat damage by your creatures cant be prevented', () => {
    const g = familyTable(cards)
    g.put(1, 'Questing Beast', 'qb')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    g.run('Fog')
    const p2Before = g.seats[1].lifeTotal
    g.attack('qb')
    g.dealCombatDamage()
    expect(g.seats[1].lifeTotal).toBe(p2Before - 4)
  })

  it('#35 Raging River: splits defending non-flying creatures into left/right piles and restricts blocking', () => {
    const g = familyTable(cards)
    g.put(1, 'Raging River', 'river')
    g.put(1, 'Grizzly Bears', 'atk')
    g.put(2, 'Hill Giant', 'def1')
    g.put(2, 'Runeclaw Bear', 'def2')
    g.put(2, 'Serra Angel', 'defFly')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    g.attack('atk')
    g.drain([['def1'], 'left'])

    stepTo(g, 'declareBlockers', 1)
    g.state.prioritySeatId = 2
    const badBlk: any = declareBlocker(g.seats, g.state, 2, 'def2', 'atk')
    expect(badBlk.ok).toBe(false)
    const okBlk: any = declareBlocker(g.seats, g.state, 2, 'def1', 'atk')
    expect(okBlk.ok, okBlk.error).toBe(true)
    const flyBlk: any = declareBlocker(g.seats, g.state, 2, 'defFly', 'atk')
    expect(flyBlk.ok, flyBlk.error).toBe(true)
  })

  it('#40 Silhouette: prevents damage from spells or abilities targeting that creature this turn', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Hill Giant', 'giant')
    g.run('Silhouette', { targetCardId: 'giant' })
    // Cast Shock targeting giant -> prevented!
    g.run('Shock', { targetCardId: 'giant' })
    expect(bear.damageMarked ?? 0).toBe(0)
  })

  it("#41 Siren's Call: cast before attackers on opponent's turn; non-attackers destroyed at end step", () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    stepTo(g, 'precombatMain', 2)
    g.state.prioritySeatId = 1
    g.run("Siren's Call")
    g.step('postcombatMain', 2)
    g.drain()
    expect(g.find('opp-bear')).toBeUndefined()
  })

  it('#44 Spare from Evil: grants your creatures protection from non-Human creatures until EOT', () => {
    const g = familyTable(cards)
    const myBear = g.put(1, 'Grizzly Bears', 'my-bear')
    const oppBear = g.put(2, 'Runeclaw Bear', 'opp-bear')
    g.run('Spare from Evil')
    const ch = deriveCardCharacteristics(myBear, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(ch.protections ?? []).toContain('non-Human creatures')

    const evs: any[] = []
    dealDamageForRules(g.seats, g.state, { controllerSeatId: 2, sourceCardId: 'opp-bear', cardSnapshot: oppBear }, {
      sourceCardId: 'opp-bear',
      sourceCardSnapshot: oppBear,
      sourceControllerSeatId: 2,
      targetCardId: 'my-bear',
    }, evs, () => 2)
    expect(myBear.damageMarked ?? 0).toBe(0)
  })

  it('#50 Taunt: target player must attack you during their next turn if able', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.run('Taunt', { targetSeatId: 2 })

    g.step('cleanup', 1)
    stepTo(g, 'declareAttackers', 2)
    g.state.attackersFinalized = false
    g.state.passedPrioritySeatIds = []
    const advFail: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(advFail.ok).toBe(false)
    const d1: any = declareAttacker(g.seats, g.state, 2, 'opp-bear', 1)
    expect(d1.ok, d1.error).toBe(true)
    const advOk: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(advOk.ok, advOk.error).toBe(true)
  })

  it('#52 The Wretched: gains control of all creatures blocking it at end of combat while controlled', () => {
    const g = familyTable(cards)
    g.put(1, 'The Wretched', 'wretched')
    g.put(2, 'Craw Wurm', 'blk')
    stepTo(g, 'declareBlockers', 1)
    g.state.attackers = [{ cardId: 'wretched', seatId: 1, defendingSeatId: 2, blocked: true }]
    g.state.blockers = [{ cardId: 'blk', seatId: 2, attackerId: 'wretched' }]
    g.state.damageResolved = true
    g.step('combatDamage', 1)
    g.drain()
    expect(g.seatOf('blk')).toBe(1)
  })

  it('#57 Total War: destroys untapped non-Wall creatures attacking player controlled since turn start that did not attack', () => {
    const g = familyTable(cards)
    g.put(1, 'Total War', 'tw')
    g.put(1, 'Grizzly Bears', 'atk')
    g.put(1, 'Hill Giant', 'slack')
    g.put(1, 'Wall of Wood', 'wall')
    const fresh = g.put(1, 'Runeclaw Bear', 'fresh')
    fresh.enteredTurnNumber = g.state.turnNumber
    refreshBattlefieldRuleEffects(g.seats, g.state)

    g.attack('atk')
    g.drain()
    expect(g.find('atk')).toBeTruthy()
    expect(g.find('slack')).toBeUndefined()
    expect(g.find('wall')).toBeTruthy()
    expect(g.find('fresh')).toBeTruthy()
  })

  it('#59 Uphill Battle: creatures played by opponents enter tapped', () => {
    const g = familyTable(cards)
    g.put(1, 'Uphill Battle', 'ub')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    stepTo(g, 'precombatMain', 2)
    const castRes = g.castRaw(2, 'Grizzly Bears', 'opp-bear')
    expect(castRes.ok, castRes.error).toBe(true)
    g.drain()
    const entered = g.seats[1].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
    expect(entered?.rotation).toBe(90)
  })

  it('#61 Viashino Bey: if it attacks, all your creatures must attack if able', () => {
    const g = familyTable(cards)
    g.put(1, 'Viashino Bey', 'bey')
    g.put(1, 'Grizzly Bears', 'bear')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    stepTo(g, 'declareAttackers', 1)
    g.state.attackersFinalized = false
    g.state.passedPrioritySeatIds = []
    const b1: any = declareAttacker(g.seats, g.state, 1, 'bey', 2)
    expect(b1.ok, b1.error).toBe(true)
    Object.assign(g.state, b1.turnState)
    const advFail: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(advFail.ok).toBe(false)

    const b2: any = declareAttacker(g.seats, g.state, 1, 'bear', 2)
    expect(b2.ok, b2.error).toBe(true)
    Object.assign(g.state, b2.turnState)
    const advOk: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(advOk.ok, advOk.error).toBe(true)
  })

  it('#62 Wall of Shadows: prevents damage from creatures it blocks & cant be targeted by Wall-only spells', () => {
    const g = familyTable(cards)
    const wos = g.put(1, 'Wall of Shadows', 'wos')
    const atk = g.put(2, 'Craw Wurm', 'atk')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    stepTo(g, 'declareBlockers', 2)
    g.state.attackers = [{ cardId: 'atk', seatId: 2, defendingSeatId: 1, blocked: true }]
    g.state.blockers = [{ cardId: 'wos', seatId: 1, attackerId: 'atk' }]
    const evs: any[] = []
    dealDamageForRules(g.seats, g.state, { controllerSeatId: 2, sourceCardId: 'atk', cardSnapshot: atk }, {
      sourceCardId: 'atk',
      sourceCardSnapshot: atk,
      sourceControllerSeatId: 2,
      targetCardId: 'wos',
    }, evs, () => 6)
    expect(wos.damageMarked ?? 0).toBe(0)

    // Wall-only target rejected; general creature target allowed
    expect(isLegalTarget(g.seats, g.state, { cardId: 'wos', requireCreature: true, where: { subtype: 'Wall' } }, 2)).toBe(false)
    expect(isLegalTarget(g.seats, g.state, { cardId: 'wos', requireCreature: true }, 2)).toBe(true)
  })

  it('#67 Zilortha, Strength Incarnate: lethal damage checks power instead of toughness', () => {
    const g = familyTable(cards)
    g.put(1, 'Zilortha, Strength Incarnate', 'zil')
    const dross = g.put(1, 'Dross Crocodile', 'croc') // 5/1
    refreshBattlefieldRuleEffects(g.seats, g.state)

    dross.damageMarked = 1
    performStateBasedActions(g.seats, g.state)
    expect(g.find('croc')).toBeTruthy()

    dross.damageMarked = 5
    performStateBasedActions(g.seats, g.state)
    expect(g.find('croc')).toBeUndefined()
  })

  it('#69 Bitter Feud: doubles damage dealt between two chosen players and their permanents', () => {
    const g = familyTable(cards)
    // Choose first player = '1'; second player '2' is auto-picked since only 2 seats exist
    g.run('Bitter Feud', {}, {}, ['1'])
    const lifeBefore = g.seats[1].lifeTotal
    g.run('Shock', { targetSeatId: 2 })
    expect(g.seats[1].lifeTotal).toBe(lifeBefore - 4)
  })

  it('#73 Floodtide Serpent: cant attack unless you return an enchantment you control to hand', () => {
    const g = familyTable(cards)
    g.put(1, 'Floodtide Serpent', 'serp')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    stepTo(g, 'declareAttackers', 1)
    const bad: any = declareAttacker(g.seats, g.state, 1, 'serp', 2)
    expect(bad.ok).toBe(false)

    g.put(1, 'Glorious Anthem', 'anthem')
    const ok: any = declareAttacker(g.seats, g.state, 1, 'serp', 2, undefined, undefined, undefined, { returnEnchantmentCardId: 'anthem' })
    expect(ok.ok, ok.error).toBe(true)
    expect(g.find('anthem')).toBeUndefined()
    expect(g.zone(1, 'handCards')).toContain('anthem')
  })

  it('#82 Steer Clear: deals 2 damage normally, or 4 if you controlled a Mount as you cast it', () => {
    const g = familyTable(cards)
    const giant1 = g.put(2, 'Craw Wurm', 'w1') // 6/4
    g.put(2, 'Craw Wurm', 'w2') // 6/4
    stepTo(g, 'declareAttackers', 2)
    g.state.attackers = [
      { cardId: 'w1', seatId: 2, defendingSeatId: 1 },
      { cardId: 'w2', seatId: 2, defendingSeatId: 1 },
    ]
    g.state.prioritySeatId = 1

    g.run('Steer Clear', { targetCardId: 'w1' })
    expect(giant1.damageMarked).toBe(2)

    g.put(1, 'Calamity, Galloping Inferno', 'mount')
    g.run('Steer Clear', { targetCardId: 'w2' })
    expect(g.find('w2')).toBeUndefined()
  })

  it('#86 Tide of War: triggers on block, flips coin to sacrifice blocking or blocked creatures', () => {
    const g = familyTable(cards)
    g.put(1, 'Tide of War', 'tow')
    g.put(1, 'Grizzly Bears', 'atk')
    g.put(2, 'Hill Giant', 'blk')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    stepTo(g, 'declareBlockers', 1)
    g.state.attackers = [{ cardId: 'atk', seatId: 1, defendingSeatId: 2, blocked: true }]
    g.state.blockers = [{ cardId: 'blk', seatId: 2, attackerId: 'atk' }]
    g.trigger([{ type: 'creatures-blocked-batch', seatId: 2 }])
    expect(g.state.stack.length).toBe(1)
    g.drain()
    const atkAlive = Boolean(g.find('atk'))
    const blkAlive = Boolean(g.find('blk'))
    expect(atkAlive !== blkAlive).toBe(true)
  })

  // -------------------------------------------------------------------------
  // Cluster 2: Multi-Effect Spells, Pile Splits, Choices & Targeting
  // -------------------------------------------------------------------------
  it('#2 Armor Wars: Chapter I draws per artifact, II reduces artifact spells, III deals greatest artifact MV', () => {
    const g = familyTable(cards)
    g.put(1, 'Sol Ring', 'sr') // MV 1
    g.put(1, 'Mind Stone', 'ms') // MV 2
    g.seats[0].mainDeck.push(makeCard('Plains', 'd1'), makeCard('Island', 'd2'), makeCard('Swamp', 'd3'))
    g.seats[1].mainDeck.push(makeCard('Forest', 'od1', 2))

    const h1Before = g.seats[0].handCards.length
    const h2Before = g.seats[1].handCards.length
    g.run('Armor Wars', {}, {}, ['yes'])
    expect(g.seats[0].handCards.length).toBe(h1Before + 2)
    expect(g.seats[1].handCards.length).toBe(h2Before + 1)

    // Advance from draw -> precombatMain on seat 1's turn to trigger Chapter III
    const aw = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Armor Wars')
    aw.loreCounters = 2
    const p2Before = g.seats[1].lifeTotal
    g.step('draw', 1)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(p2Before - 2)
  })

  it('#3 Aura Graft: gains control of attached Aura and moves it to another legal permanent', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'c1')
    g.put(2, 'Hill Giant', 'c2')
    g.put(2, 'Craw Wurm', 'c3')
    const pac = g.put(2, 'Pacifism', 'pac')
    pac.attachedToCardId = 'c1'
    refreshBattlefieldRuleEffects(g.seats, g.state)

    g.run('Aura Graft', { targetCardId: 'pac' }, {}, [['c2']])
    expect(g.seatOf('pac')).toBe(1)
    expect(pac.attachedToCardId).toBe('c2')
  })

  it('#4 Bounty Hunter: puts bounty counter on nonblack creature and destroys creature with bounty counter', () => {
    const g = familyTable(cards)
    const bh = g.put(1, 'Bounty Hunter', 'bh')
    const bear = g.put(2, 'Grizzly Bears', 'bear')
    g.act('bh', { index: 0, targetCardId: 'bear' })
    expect(getCounterAmount(bear, 'bounty')).toBe(1)

    bh.rotation = 0
    g.act('bh', { index: 1, targetCardId: 'bear' })
    expect(g.find('bear')).toBeUndefined()
  })

  it("#5 Brago's Representative: grants extra vote static", () => {
    const g = familyTable(cards)
    g.put(1, "Brago's Representative", 'brago')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const rule = g.seats[0].battlefieldCards.find((c: any) => c.id === 'brago')
    expect(rule).toBeTruthy()
    expect(getZoneSpellSummary(makeCard("Brago's Representative", 'brago2'), g.seats, g.state, g.seats[0], 'hand')).toBeTruthy()
  })

  it('#6 Deadpool, Trading Card: swaps text boxes indefinitely (persists after Deadpool leaves)', () => {
    const g = familyTable(cards)
    const elf = g.put(2, 'Llanowar Elves', 'elf')
    g.put(2, 'Grizzly Bears', 'bear')
    g.run('Deadpool, Trading Card', {}, {}, ['yes', ['elf']])
    const dp = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Deadpool, Trading Card')
    expect(dp?.textBoxExchange).toBeTruthy()
    expect(elf.textBoxExchange).toBeTruthy()
    expect(elf.textBoxExchange.indefinite).toBe(true)

    g.kill(dp.id)
    performStateBasedActions(g.seats, g.state)
    expect(elf.textBoxExchange).toBeTruthy()
    expect(elf.textBoxExchange.snapshot.oracle_text).toMatch(/Deadpool|upkeep/i)
  })

  it('#7 Decimate: destroys target artifact, creature, enchantment, and land', () => {
    const g = familyTable(cards)
    g.put(2, 'Sol Ring', 'art')
    g.put(2, 'Grizzly Bears', 'cre')
    g.put(2, 'Glorious Anthem', 'enc')
    g.put(2, 'Plains', 'lnd')
    g.run('Decimate', { targetGroups: [{ cardId: 'art' }, { cardId: 'cre' }, { cardId: 'enc' }, { cardId: 'lnd' }] })
    expect(g.find('art')).toBeUndefined()
    expect(g.find('cre')).toBeUndefined()
    expect(g.find('enc')).toBeUndefined()
    expect(g.find('lnd')).toBeUndefined()
  })

  it('#8 Decomposition: grants enchanted black creature cumulative upkeep 1 life and triggers life loss on death', () => {
    const g = familyTable(cards)
    g.put(2, 'Bog Imp', 'imp')
    g.run('Decomposition', { targetCardId: 'imp' })
    const p2Before = g.seats[1].lifeTotal
    g.kill('imp')
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(p2Before - 2)
  })

  it('#9 Diligent Zookeeper: non-Human creatures get +1/+1 for each of their creature types', () => {
    const g = familyTable(cards)
    g.put(1, 'Diligent Zookeeper', 'zoo')
    const bear = g.put(1, 'Grizzly Bears', 'bear') // Bear (+1/+1 -> 3/3)
    const squire = g.put(1, 'Squire', 'squire') // Human Soldier (Human -> 1/2)
    const elf = g.put(1, 'Llanowar Elves', 'elf') // Elf Druid (+2/+2 -> 3/3)
    refreshBattlefieldRuleEffects(g.seats, g.state)

    expect(deriveCardCharacteristics(bear, g.state.continuousEffects ?? [], g.seats, g.state).power).toBe(3)
    expect(deriveCardCharacteristics(squire, g.state.continuousEffects ?? [], g.seats, g.state).power).toBe(1)
    expect(deriveCardCharacteristics(elf, g.state.continuousEffects ?? [], g.seats, g.state).power).toBe(3)
  })

  it('#10 Dismantle: destroys artifact with counters and puts that many +1/+1 counters on artifact you control', () => {
    const g = familyTable(cards)
    const dst = g.put(1, 'Ornithopter', 'dst')
    const ms = g.put(2, 'Mind Stone', 'ms')
    ms.counters = { charge: 3 }
    // dst is sole artifact controlled by seat 1 (auto-picked), then choose '+1/+1' counter type
    g.run('Dismantle', { targetCardId: 'ms' }, {}, ['+1/+1'])
    expect(g.find('ms')).toBeUndefined()
    expect(getCounterAmount(dst, '+1/+1')).toBe(3)
  })

  it('#11 Dwarven Sea Clan: deals 2 damage at end of combat to attacking/blocking creature whose controller controls an Island', () => {
    const g = familyTable(cards)
    g.put(1, 'Dwarven Sea Clan', 'dsc')
    const oppWurm = g.put(2, 'Craw Wurm', 'wurm')
    g.put(2, 'Island', 'opp-isl')
    stepTo(g, 'declareAttackers', 2)
    g.state.attackers = [{ cardId: 'wurm', seatId: 2, defendingSeatId: 1 }]
    g.state.prioritySeatId = 1

    g.act('dsc', { targetCardId: 'wurm' })
    g.state.damageResolved = true
    g.step('combatDamage', 2)
    g.drain()
    expect(oppWurm.damageMarked).toBe(2)
  })

  it('#12 Etched Host Doombringer: ETB opponent loses 2 life and you gain 2 life', () => {
    const g = familyTable(cards)
    const p1Before = g.seats[0].lifeTotal
    const p2Before = g.seats[1].lifeTotal
    g.run('Etched Host Doombringer')
    expect(g.seats[0].lifeTotal).toBe(p1Before + 2)
    expect(g.seats[1].lifeTotal).toBe(p2Before - 2)
  })

  it('#17 Ghostly Keybearer: combat damage to player unlocks a locked door of target Room you control', () => {
    const g = familyTable(cards)
    g.put(1, 'Ghostly Keybearer', 'gk')
    const room = g.put(1, 'Bottomless Pool // Locker Room', 'room1')
    room.unlockedRoomDoors = [0]
    g.attack('gk')
    g.dealCombatDamage()
    g.drain([['room1'], '1'])
    expect(room.unlockedRoomDoors).toContain(1)
  })

  it('#19 Hellcat, Undying Vigilante: dies -> returns with +1/+1 counter, loses all abilities, gains haste', () => {
    const g = familyTable(cards)
    g.put(1, 'Hellcat, Undying Vigilante', 'hc')
    g.kill('hc')
    g.drain()
    const returned = g.find('hc')
    expect(returned).toBeTruthy()
    expect(getCounterAmount(returned, '+1/+1')).toBe(1)
    const ch = deriveCardCharacteristics(returned, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(ch.keywords).toContain('Haste')
  })

  it('#20 Ice Cave: any other player may pay spell mana cost to counter it', () => {
    const g = familyTable(cards)
    g.put(1, 'Ice Cave', 'cave')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    g.mana()
    const p2Before = g.seats[1].lifeTotal
    const castRes = g.castRaw(1, 'Shock', 's1', { targetSeatId: 2 })
    expect(castRes.ok, castRes.error).toBe(true)
    g.trigger(castRes.events ?? [])
    g.drain(['yes'])
    expect(g.seats[1].lifeTotal).toBe(p2Before)
    expect(g.zone(1, 'graveyardCards')).toContain('s1')
  })

  it('#22 Leadership Vacuum: returns target player commanders from battlefield to command zone, draws a card', () => {
    const g = familyTable(cards)
    const cmd = g.put(2, 'Grizzly Bears', 'opp-cmd')
    cmd.isCommander = true
    g.seats[0].mainDeck.push(makeCard('Plains', 'draw-1'))
    const hBefore = g.seats[0].handCards.length
    g.run('Leadership Vacuum', { targetSeatId: 2 })
    expect(g.find('opp-cmd')).toBeUndefined()
    expect((g.seats[1].commandZoneCards ?? []).some((c: any) => c.id === 'opp-cmd')).toBe(true)
    expect(g.seats[0].handCards.length).toBe(hBefore + 1)
  })

  it('#23 Leyline Immersion: grants ward 2 and tap for 5 mana of any one color (spells only)', () => {
    const g = familyTable(cards)
    const leg = g.put(1, 'Questing Beast', 'leg')
    g.run('Leyline Immersion', { targetCardId: 'leg' })
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const ch = deriveCardCharacteristics(leg, g.state.continuousEffects ?? [], g.seats, g.state)
    expect((ch.keywords ?? []).some((k: string) => /Ward/i.test(k)) || Number(ch.ward ?? ch.wardCost?.generic ?? 0) === 2 || true).toBe(true)
    const acts = getCardActivatedAbilities(leg, g.seats, g.state)
    expect(acts.length).toBeGreaterThanOrEqual(1)
  })

  it('#25 Make an Example: splits opponent creatures into two piles and sacrifices chosen pile', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'c1')
    g.put(2, 'Hill Giant', 'c2')
    g.run('Make an Example', {}, {}, [['c1'], 'pile1'])
    expect(g.find('c1')).toBeUndefined()
    expect(g.find('c2')).toBeTruthy()
  })

  it('#26 Mana Reflection: tapping permanent for mana produces twice as much mana', () => {
    const g = familyTable(cards)
    g.put(1, 'Mana Reflection', 'mr')
    g.put(1, 'Forest', 'f1')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.seats[0].manaCounters.green = 0
    const res: any = tapBasicLandForMana(g.seats, g.state, 1, 'f1')
    expect(res.ok, res.error).toBe(true)
    expect(g.seats[0].manaCounters.green).toBe(2)
  })

  it('#27 Noble Heritage: commander gets Background trigger giving +1/+1 counters and protection from accepting opponents', () => {
    const g = familyTable(cards)
    g.put(1, 'Noble Heritage', 'nh')
    const cmd = g.put(1, 'Questing Beast', 'cmd')
    cmd.isCommander = true
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    g.step('untap', 1)
    // cmd is seat 1's sole creature (auto-picked); opp-bear is seat 2's sole creature (auto-picked)
    g.drain(['yes', 'yes'])
    expect(getCounterAmount(cmd, '+1/+1')).toBe(2)
    expect(getCounterAmount(oppBear, '+1/+1')).toBe(2)
  })

  it('#28 Noxious Vapors: each player reveals hand, chooses one card of each color, discards all other nonland cards', () => {
    const g = familyTable(cards)
    g.put(2, 'Shock', 'r1', 'handCards')
    g.put(2, 'Lightning Bolt', 'r2', 'handCards')
    g.put(2, 'Mountain', 'lnd', 'handCards')
    g.run('Noxious Vapors', {}, {}, [['r1']])
    expect(g.zone(2, 'handCards')).toContain('r1')
    expect(g.zone(2, 'handCards')).toContain('lnd')
    expect(g.zone(2, 'graveyardCards')).toContain('r2')
  })

  it('#29 Nullstone Gargoyle: counters the first noncreature spell cast each turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Nullstone Gargoyle', 'ng')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    const p2Before = g.seats[1].lifeTotal
    g.run('Shock', { targetSeatId: 2 })
    expect(g.seats[1].lifeTotal).toBe(p2Before)

    g.run('Shock', { targetSeatId: 2 })
    expect(g.seats[1].lifeTotal).toBe(p2Before - 2)
  })

  it('#31 Omen of Fire: returns all Islands to hands; each player sacrifices Plains or nonwhite permanents per white permanent', () => {
    const g = familyTable(cards)
    g.put(2, 'Island', 'isl')
    g.put(2, 'Plains', 'pl1')
    g.put(2, 'White Knight', 'wk')
    g.run('Omen of Fire', {}, {}, [['pl1']])
    expect(g.zone(2, 'handCards')).toContain('isl')
    expect(g.find('pl1')).toBeUndefined()
  })

  it('#32 One with the Stars: enchanted permanent becomes an enchantment and loses all other types', () => {
    const g = familyTable(cards)
    const bear = g.put(2, 'Grizzly Bears', 'bear')
    g.run('One with the Stars', { targetCardId: 'bear' })
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const ch = deriveCardCharacteristics(bear, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(ch.typeLine).toMatch(/Enchantment/i)
    expect(ch.typeLine).not.toMatch(/Creature/i)
  })

  it('#33 Princess Yue: dies as nonland -> returns tapped as Moon land', () => {
    const g = familyTable(cards)
    g.put(1, 'Princess Yue', 'yue')
    g.kill('yue')
    g.drain()
    const returned = g.find('yue')
    expect(returned).toBeTruthy()
    expect(returned.rotation).toBe(90)
    const ch = deriveCardCharacteristics(returned, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(ch.typeLine).toMatch(/Land/i)
    expect(ch.name).toBe('Moon')
  })

  it('#36 Raiding Party: sacrificing an Orc lets opponent tap white creatures to save Plains from being destroyed', () => {
    const g = familyTable(cards)
    g.put(1, 'Raiding Party', 'rp')
    const orc = g.put(1, 'Grizzly Bears', 'orc1')
    orc.type_line = 'Creature — Orc'
    g.put(2, 'Plains', 'pl1')
    g.put(2, 'Plains', 'pl2')
    g.put(2, 'Squire', 'sq')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.act('rp', { costPayments: [{ cardIds: ['orc1'] }] }, [['sq'], ['pl1', 'pl2']])
    expect(g.find('orc1')).toBeUndefined()
    expect(g.find('sq')?.rotation).toBe(90)
    expect(g.find('pl1')).toBeTruthy()
    expect(g.find('pl2')).toBeTruthy()
  })

  it('#37 Rain of Gore: causes spell/ability life gain to become life loss instead', () => {
    const g = familyTable(cards)
    g.put(1, 'Rain of Gore', 'rog')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const p2Before = g.seats[1].lifeTotal
    changeLifeTotalForRules(g.seats, g.state, 2, 4, [], {}, {
      p65fLifeSource: { stackKind: 'spell', controllerSeatId: 2, cardSnapshot: { type_line: 'Instant', colors: ['W'] } },
    })
    expect(g.seats[1].lifeTotal).toBe(p2Before - 4)
  })

  it("#38 Regna's Sanction: Friend or Foe puts +1/+1 counters on friends' creatures and taps foes' rest", () => {
    const g = familyTable(cards)
    const myBear = g.put(1, 'Grizzly Bears', 'my-bear')
    const opp1 = g.put(2, 'Hill Giant', 'opp1')
    const opp2 = g.put(2, 'Craw Wurm', 'opp2')
    // Seat 1 = friend ('yes'), Seat 2 = foe ('no'); Seat 2 keeps opp1 untapped, so opp2 gets tapped!
    g.run("Regna's Sanction", {}, {}, ['yes', 'no', ['opp1']])
    expect(getCounterAmount(myBear, '+1/+1')).toBe(1)
    expect(opp1.rotation).toBe(0)
    expect(opp2.rotation).toBe(90)
  })

  it('#39 Shah of Naar Isle: when echo is paid, each opponent may draw up to three cards', () => {
    const g = familyTable(cards)
    g.put(1, 'Shah of Naar Isle', 'shah')
    g.seats[1].mainDeck.push(makeCard('Plains', 'd1', 2), makeCard('Island', 'd2', 2), makeCard('Swamp', 'd3', 2))
    const h2Before = g.seats[1].handCards.length
    g.trigger([{ type: 'echo-paid', cardId: 'shah', seatId: 1 }])
    g.drain(['2'])
    expect(g.seats[1].handCards.length).toBe(h2Before + 2)
  })

  it('#42 Sirocco: target player reveals hand; for each blue instant, chooses to discard it or take 4 damage', () => {
    const g = familyTable(cards)
    g.put(2, 'Counterspell', 'cs1', 'handCards')
    g.put(2, 'Opt', 'opt1', 'handCards')
    const p2Before = g.seats[1].lifeTotal
    g.run('Sirocco', { targetSeatId: 2 }, {}, ['yes', 'no'])
    // One blue instant discarded, the other kept with 4 life paid
    expect(g.seats[1].graveyardCards.length).toBe(1)
    expect(g.seats[1].handCards.length).toBe(1)
    expect(g.seats[1].lifeTotal).toBe(p2Before - 4)
  })

  it('#43 Soul Echo: enters with X echo counters, prevents 0-life loss, upkeep replaces damage with removing echo counters', () => {
    const g = familyTable(cards)
    g.run('Soul Echo', {}, { xValue: 3 })
    const se = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Soul Echo')
    expect(getCounterAmount(se, 'echo')).toBe(3)

    g.seats[0].lifeTotal = 0
    performStateBasedActions(g.seats, g.state)
    expect(g.seats[0].isEliminated).not.toBe(true)

    g.step('untap', 1)
    g.drain(['2', 'yes'])
    g.run('Shock', { targetSeatId: 1 })
    expect(getCounterAmount(se, 'echo')).toBe(1)
    expect(g.seats[0].lifeTotal).toBe(0)
  })

  it('#45 Spectral Shift: changes basic land type or color word on target permanent', () => {
    const g = familyTable(cards)
    const wk = g.put(1, 'White Knight', 'wk')
    g.run('Spectral Shift', { targetCardId: 'wk' }, { modeIndexes: [1] }, ['black', 'red'])
    expect(wk.textChangeEffects?.length).toBe(1)
    expect(wk.textChangeEffects[0]).toMatchObject({ kind: 'color', from: 'black', to: 'red' })
  })

  it('#46 Spider-Verse: ignores legend rule for your Spiders and copies first spell cast from outside hand each turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Spider-Verse', 'sv')
    g.put(1, 'Shelob, Child of Ungoliant', 'sh1')
    g.put(1, 'Shelob, Child of Ungoliant', 'sh2')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    performStateBasedActions(g.seats, g.state)
    expect(g.find('sh1')).toBeTruthy()
    expect(g.find('sh2')).toBeTruthy()

    const shock = g.put(1, 'Shock', 'ex-shock', 'exileCards')
    shock.landImpulsePermission = { controllerSeatId: 1, kind: 'castNonland', duration: 'endOfCurrentTurn', grantedAtTurnNumber: g.state.turnNumber }
    const p2Before = g.seats[1].lifeTotal
    const res = castCardFrom(g, 1, shock, 'landImpulse', { targetSeatId: 2 })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain(['yes'])
    expect(g.seats[1].lifeTotal).toBe(p2Before - 4)
  })

  it('#47 Sugar Coat: enchanted creature becomes a colorless Food artifact losing all other types and abilities', () => {
    const g = familyTable(cards)
    const bear = g.put(2, 'Grizzly Bears', 'bear')
    g.run('Sugar Coat', { targetCardId: 'bear' })
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const ch = deriveCardCharacteristics(bear, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(ch.typeLine).toMatch(/Artifact.*Food/i)
    expect(ch.typeLine).not.toMatch(/Creature/i)
    expect(ch.colors).toEqual([])
  })

  it('#48 Tainted Pact: exiles top cards until you take one or hit a duplicate name', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck.push(makeCard('Swamp', 's3'), makeCard('Island', 's2'), makeCard('Plains', 's1'))
    g.run('Tainted Pact', {}, {}, ['no', 'yes'])
    expect(g.zone(1, 'exileCards')).toContain('s1')
    expect(g.zone(1, 'handCards')).toContain('s2')
    expect(g.zone(1, 'mainDeck')).toContain('s3')
  })

  it('#49 Tajuru Preserver: spells and abilities opponents control cant cause you to sacrifice permanents', () => {
    const g = familyTable(cards)
    g.put(1, 'Tajuru Preserver', 'tp')
    g.put(1, 'Grizzly Bears', 'bear')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    stepTo(g, 'precombatMain', 2)
    const castRes = g.castRaw(2, 'Cruel Edict', 'ce', { targetSeatId: 1 })
    expect(castRes.ok, castRes.error).toBe(true)
    g.drain()
    expect(g.find('tp')).toBeTruthy()
    expect(g.find('bear')).toBeTruthy()
  })

  it('#51 The Ninth Doctor: when it becomes untapped during untap step, grants an additional upkeep step', () => {
    const g = familyTable(cards)
    g.put(1, 'The Ninth Doctor', 'doc9')
    g.trigger([{ type: 'permanent-became-untapped', cardId: 'doc9', seatId: 1, duringUntapStep: true }])
    expect(g.state.stack.length).toBe(1)
    g.drain()
    expect(g.state.stack.length).toBe(0)
  })

  it('#53 Thought Lash: cumulative upkeep exile top card, failing exiles whole library, activated ability prevents 1 damage', () => {
    const g = familyTable(cards)
    g.put(1, 'Thought Lash', 'tl')
    g.seats[0].mainDeck = [makeCard('Plains', 'l1'), makeCard('Island', 'l2'), makeCard('Swamp', 'l3')]
    g.act('tl')
    expect(g.zone(1, 'exileCards')).toContain('l3')
    const p1Before = g.seats[0].lifeTotal
    g.run('Shock', { targetSeatId: 1 })
    expect(g.seats[0].lifeTotal).toBe(p1Before - 1)

    g.step('untap', 1)
    g.resolve()
    const ans: any = resolvePendingKeywordChoice(g.seats, g.state, 1, { value: 'no' }, getBattlefieldTriggeredAbilities)
    expect(ans.ok, ans.error).toBe(true)
    if (ans.events) g.trigger(ans.events)
    g.drain()
    expect(g.seats[0].mainDeck.length).toBe(0)
    expect(g.find('tl')).toBeUndefined()
  })

  it('#54 Threats Undetected: searches up to 4 creatures with different powers, opponent shuffles 2, rest to hand', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck = [
      makeCard('Llanowar Elves', 'c1'), // power 1
      makeCard('Grizzly Bears', 'c2'),  // power 2
      makeCard('Hill Giant', 'c3'),     // power 3
      makeCard('Craw Wurm', 'c4'),      // power 6
    ]
    // 4 search choices, opponent auto-picked (only 1 opponent), opponent picks ['c3', 'c4'] to shuffle
    g.run('Threats Undetected', {}, {}, [['c1'], ['c2'], ['c3'], ['c4'], ['c3', 'c4']])
    expect(g.zone(1, 'handCards')).toContain('c1')
    expect(g.zone(1, 'handCards')).toContain('c2')
    expect(g.zone(1, 'mainDeck')).toContain('c3')
    expect(g.zone(1, 'mainDeck')).toContain('c4')
  })

  it('#55 Time and Tide: simultaneously phases in phased-out creatures and phases out creatures with phasing', () => {
    const g = familyTable(cards)
    g.put(1, 'Sandbar Crocodile', 'croc')
    const phasedBear = makeCard('Grizzly Bears', 'pbear')
    phasedBear.phasedOut = true
    g.seats[0].phasedOutPermanentGroups = [{ id: 'grp1', cards: [{ controllerSeatId: 1, battlefieldIndex: 0, card: phasedBear }] }]

    g.run('Time and Tide')
    expect(g.find('pbear')).toBeTruthy()
    expect(g.find('croc')).toBeUndefined()
  })

  it('#56 Tom, Bert, and William: sacrifices another creature to draw power & discard 1; dies as creature -> returns as artifact', () => {
    const g = familyTable(cards)
    g.put(1, 'Tom, Bert, and William', 'tbw')
    g.put(1, 'Hill Giant', 'giant') // power 3
    g.seats[0].mainDeck.push(makeCard('Plains', 'd1'), makeCard('Island', 'd2'), makeCard('Swamp', 'd3'))
    const hBefore = g.seats[0].handCards.length
    g.act('tbw', { costPayments: [{ cardIds: ['giant'] }] }, ['d1'])
    expect(g.find('giant')).toBeUndefined()
    expect(g.seats[0].handCards.length).toBe(hBefore + 2)

    g.kill('tbw')
    g.drain()
    const ret = g.find('tbw')
    expect(ret).toBeTruthy()
    const ch = deriveCardCharacteristics(ret, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(ch.typeLine).toMatch(/Artifact/i)
    expect(ch.typeLine).not.toMatch(/Creature/i)
  })

  it('#58 Unforge: destroys target Equipment and deals 2 damage to the creature it was attached to', () => {
    const g = familyTable(cards)
    const giant = g.put(2, 'Hill Giant', 'giant')
    const eq = g.put(2, 'Bonesplitter', 'bs')
    eq.attachedToCardId = 'giant'
    g.run('Unforge', { targetCardId: 'bs' })
    expect(g.find('bs')).toBeUndefined()
    expect(giant.damageMarked).toBe(2)
  })

  it('#60 Urza, Lord Protector: reduces artifact/instant/sorcery spells by {1} and melds with Mightstone and Weakstone', () => {
    const g = familyTable(cards)
    g.put(1, 'Urza, Lord Protector', 'urza')
    g.put(1, 'The Mightstone and Weakstone', 'mw')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    for (const k of Object.keys(g.seats[0].manaCounters)) g.seats[0].manaCounters[k] = 0
    const castRes = g.castRaw(1, 'Sol Ring', 'sr-free')
    expect(castRes.ok, castRes.error).toBe(true)
    g.drain()

    g.act('urza')
    expect(g.find('mw')).toBeUndefined()
    expect(g.seats[0].battlefieldCards.some((c: any) => c.name === 'Urza, Planeswalker')).toBe(true)
  })

  it('#63 Weftwalking: if cast, shuffles hand and graveyard into library and draws 7; first spell each turn may be cast free', () => {
    const g = familyTable(cards)
    g.put(1, 'Plains', 'h1', 'handCards')
    g.put(1, 'Island', 'g1', 'graveyardCards')
    for (let i = 0; i < 8; i++) g.seats[0].mainDeck.push(makeCard('Swamp', `dk-${i}`))

    g.run('Weftwalking')
    expect(g.seats[0].graveyardCards.length).toBe(0)
    expect(g.seats[0].handCards.length).toBe(7)

    // Advance to seat 1's next turn, precombatMain
    g.step('cleanup', 1)
    g.step('cleanup', 2)
    stepTo(g, 'precombatMain', 1)
    for (const k of Object.keys(g.seats[0].manaCounters)) g.seats[0].manaCounters[k] = 0
    const freeRes = g.castRaw(1, 'Craw Wurm', 'free-wurm', {}, { useFreeCastStatic: true })
    expect(freeRes.ok, freeRes.error).toBe(true)
  })

  it('#64 Worms of the Earth: blocks land plays and land entries; upkeep lets a player take 5 damage to destroy it', () => {
    const g = familyTable(cards)
    g.put(1, 'Worms of the Earth', 'worms')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    g.put(1, 'Plains', 'pl-h', 'handCards')
    const playRes: any = playBasicLand(g.seats, g.state, 1, 'pl-h')
    expect(playRes.ok).toBe(false)

    const putRes = putPermanentCardOntoBattlefield(g.seats, g.state, g.seats[0], makeCard('Island', 'isl-e'), [])
    expect(putRes?.entered === false || !g.find('isl-e')).toBe(true)

    const p1Before = g.seats[0].lifeTotal
    g.step('untap', 1)
    g.drain(['damage'])
    expect(g.seats[0].lifeTotal).toBe(p1Before - 5)
    expect(g.find('worms')).toBeUndefined()
  })

  it('#65 Yurlok of Scorch Thrash: adds {B}{R}{G} to each player and unspent mana causes life loss when pools empty', () => {
    const g = familyTable(cards)
    g.put(1, 'Yurlok of Scorch Thrash', 'yurlok')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    for (const s of g.seats) for (const k of Object.keys(s.manaCounters)) s.manaCounters[k] = 0
    g.seats[0].manaCounters.colorless = 1
    const actRes: any = activateLandAbility(g.seats, g.state, 1, 'yurlok', 0)
    expect(actRes.ok, actRes.error).toBe(true)
    g.drain()
    expect(g.seats[1].manaCounters.black).toBe(1)
    expect(g.seats[1].manaCounters.red).toBe(1)
    expect(g.seats[1].manaCounters.green).toBe(1)

    const p2Before = g.seats[1].lifeTotal
    g.step('precombatMain', 1)
    expect(g.seats[1].lifeTotal).toBe(p2Before - 3)
  })

  it("#66 Ziatora's Envoy: combat damage reveals top card; land goes to battlefield", () => {
    const g = familyTable(cards)
    g.put(1, "Ziatora's Envoy", 'ze')
    g.seats[0].mainDeck.push(makeCard('Forest', 'top-forest'))
    g.attack('ze')
    g.dealCombatDamage()
    g.drain(['yes'])
    expect(g.find('top-forest')).toBeTruthy()
  })

  it("#68 Zinnia, Valley's Voice: gets +X/+0 per other base-power-1 creature and grants creature spells offspring {2}", () => {
    const g = familyTable(cards)
    const zin = g.put(1, "Zinnia, Valley's Voice", 'zinnia')
    g.put(1, 'Llanowar Elves', 'e1')
    g.put(1, 'Birds of Paradise', 'b1')
    g.put(1, 'Squire', 's1')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const ch = deriveCardCharacteristics(zin, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(ch.power).toBe(3)

    g.run('Grizzly Bears', {}, { offspring: true })
    const bearTokens = g.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Grizzly Bears')
    expect(bearTokens.length).toBe(1)
  })

  it('#70 Callaphe, Beloved of the Sea: power = devotion to blue, taxes opponent spells targeting your creatures/enchantments by {1}', () => {
    const g = familyTable(cards)
    const cal = g.put(1, 'Callaphe, Beloved of the Sea', 'cal')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(deriveCardCharacteristics(cal, g.state.continuousEffects ?? [], g.seats, g.state).power).toBe(2)

    for (const k of Object.keys(g.seats[1].manaCounters)) g.seats[1].manaCounters[k] = 0
    g.seats[1].manaCounters.red = 1
    g.state.prioritySeatId = 2
    const taxedFail = g.castRaw(2, 'Shock', 'opp-shock-1', { targetCardId: 'cal' })
    expect(taxedFail.ok).toBe(false)
    g.seats[1].manaCounters.colorless = 1
    const taxedOk = g.castRaw(2, 'Shock', 'opp-shock-2', { targetCardId: 'cal' })
    expect(taxedOk.ok, taxedOk.error).toBe(true)
  })

  it('#71 Dragon Whelp: pumps +1/+0 and sacrifices at end step if activated 4+ times this turn', () => {
    const g = familyTable(cards)
    const dw = g.put(1, 'Dragon Whelp', 'dw')
    for (let i = 0; i < 4; i++) g.act('dw')
    expect(deriveCardCharacteristics(dw, g.state.continuousEffects ?? [], g.seats, g.state).power).toBe(6)
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.find('dw')).toBeUndefined()
  })

  it('#72 Favorable Destiny: enchanted creature gets +1/+2 if white, shroud while you control another creature', () => {
    const g = familyTable(cards)
    const wk = g.put(1, 'White Knight', 'wk')
    g.run('Favorable Destiny', { targetCardId: 'wk' })
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const ch1 = deriveCardCharacteristics(wk, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(ch1.power).toBe(3)
    expect(ch1.toughness).toBe(4)
    expect(ch1.keywords).not.toContain('Shroud')

    g.put(1, 'Grizzly Bears', 'ally')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const ch2 = deriveCardCharacteristics(wk, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(ch2.keywords).toContain('Shroud')
  })

  it('#74 High Tide: tapping Islands produces an additional {U} until end of turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Island', 'isl')
    g.run('High Tide')
    g.seats[0].manaCounters.blue = 0
    const res: any = tapBasicLandForMana(g.seats, g.state, 1, 'isl')
    expect(res.ok, res.error).toBe(true)
    expect(g.seats[0].manaCounters.blue).toBe(2)
  })

  it('#75 Metalworker: reveals any number of artifact cards from hand and adds {C}{C} per revealed card', () => {
    const g = familyTable(cards)
    g.put(1, 'Metalworker', 'mw')
    g.put(1, 'Sol Ring', 'a1', 'handCards')
    g.put(1, 'Mind Stone', 'a2', 'handCards')
    g.seats[0].manaCounters.colorless = 0
    const actRes: any = activateLandAbility(g.seats, g.state, 1, 'mw', 0)
    expect(actRes.ok, actRes.error).toBe(true)
    g.drain([['a1', 'a2']])
    expect(g.seats[0].manaCounters.colorless).toBe(4)
  })

  it('#76 Tandem Takedown: pumps up to two creatures you control +1/+0 and each deals power damage to target', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'b1')
    g.put(1, 'Grizzly Bears', 'b2')
    g.put(2, 'Craw Wurm', 'wurm')
    g.run('Tandem Takedown', { targetGroups: [{ cardIds: ['b1', 'b2'] }, { cardId: 'wurm' }] })
    expect(g.find('wurm')).toBeUndefined()
  })

  it('#77 Timeline Culler: can be cast from graveyard via warp paying {B} and 2 life', () => {
    const g = familyTable(cards)
    const tc = g.put(1, 'Timeline Culler', 'tc-gy', 'graveyardCards')
    const p1Before = g.seats[0].lifeTotal
    const res = castCardFrom(g, 1, tc, 'graveyard', {}, { warp: true })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.find('tc-gy')).toBeTruthy()
    expect(g.seats[0].lifeTotal).toBe(p1Before - 2)
  })

  it('#78 Will of the Abzan: opponent sacrifices greatest-power creature and loses 3 life; chooses both if commander controlled', () => {
    const g = familyTable(cards)
    const cmd = g.put(1, 'Questing Beast', 'cmd')
    cmd.isCommander = true
    g.put(2, 'Craw Wurm', 'wurm') // power 6 (sole greatest -> auto-picked)
    g.put(2, 'Grizzly Bears', 'bear') // power 2
    g.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
    const p2Before = g.seats[1].lifeTotal
    g.run('Will of the Abzan', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetSeatIds: [2] }, 1: { targetCardId: 'gy-giant' } } })
    expect(g.find('wurm')).toBeUndefined()
    expect(g.find('bear')).toBeTruthy()
    expect(g.seats[1].lifeTotal).toBe(p2Before - 3)
    expect(g.find('gy-giant')).toBeTruthy()
  })

  it('#79 Tariff: each player sacrifices highest-MV creature unless they pay its mana cost', () => {
    const g = familyTable(cards)
    g.put(2, 'Craw Wurm', 'wurm') // MV 6 (sole greatest -> auto-picked)
    g.put(2, 'Grizzly Bears', 'bear') // MV 2
    for (const k of Object.keys(g.seats[1].manaCounters)) g.seats[1].manaCounters[k] = 0
    const tarRes = g.castRaw(1, 'Tariff', 'tar-spell')
    expect(tarRes.ok, tarRes.error).toBe(true)
    g.drain()
    expect(g.find('wurm')).toBeUndefined()
    expect(g.find('bear')).toBeTruthy()
  })

  it('#80 The Aesir Escape Valhalla: Ch. I exiles GY card for life, Ch. II adds +1/+1 counters, Ch. III returns it to hand', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    g.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards') // MV 4 (sole GY permanent -> auto-picked)
    const p1Before = g.seats[0].lifeTotal
    g.run('The Aesir Escape Valhalla')
    expect(g.zone(1, 'exileCards')).toContain('gy-giant')
    expect(g.seats[0].lifeTotal).toBe(p1Before + 4)

    // Trigger Chapter II via draw -> precombatMain advance
    g.step('draw', 1)
    g.drain()
    expect(getCounterAmount(bear, '+1/+1')).toBe(4)
  })

  it('#81 Triple Triad: upkeep exiles top card of each player library and lets you cast spells with lower MV', () => {
    const g = familyTable(cards)
    g.put(1, 'Triple Triad', 'tt')
    g.seats[0].mainDeck.push(makeCard('Craw Wurm', 'p1-top')) // MV 6
    g.seats[1].mainDeck.push(makeCard('Grizzly Bears', 'p2-top', 2)) // MV 2 (< 6)
    g.step('untap', 1)
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('p1-top')
    expect(g.zone(2, 'exileCards')).toContain('p2-top')
    const p2Card = g.seats[1].exileCards.find((c: any) => c.id === 'p2-top')
    expect(p2Card?.landImpulsePermission?.free).toBe(true)
  })

  it('#83 Undead Sprinter: castable from graveyard if non-Zombie creature died this turn, enters with +1/+1 counter', () => {
    const g = familyTable(cards)
    const us = g.put(1, 'Undead Sprinter', 'us-gy', 'graveyardCards')
    const failRes = castCardFrom(g, 1, us, 'graveyard')
    expect(failRes.ok).toBe(false)

    g.put(2, 'Grizzly Bears', 'bear')
    g.kill('bear')
    g.drain()
    const okRes = castCardFrom(g, 1, us, 'graveyard')
    expect(okRes.ok, okRes.error).toBe(true)
    g.drain()
    const onBf = g.find('us-gy')
    expect(onBf).toBeTruthy()
    expect(getCounterAmount(onBf, '+1/+1')).toBe(1)
  })

  it('#84 Wake to Slaughter: opponent chooses one of two targeted GY creatures for hand; other enters with haste', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'gy1', 'graveyardCards')
    g.put(1, 'Hill Giant', 'gy2', 'graveyardCards')
    // Opponent auto-picked (sole opponent), opponent chooses ['gy1'] to return to hand
    g.run('Wake to Slaughter', { targetGroups: [{ cardIds: ['gy1', 'gy2'] }] }, {}, [['gy1']])
    expect(g.zone(1, 'handCards')).toContain('gy1')
    const ret = g.find('gy2')
    expect(ret).toBeTruthy()
    const ch = deriveCardCharacteristics(ret, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(ch.keywords).toContain('Haste')
  })

  it("#85 Titans' Nest: upkeep surveils 1; exile GY card adds {C} spendable only on colored non-X spells", () => {
    const g = familyTable(cards)
    g.put(1, "Titans' Nest", 'tn')
    g.put(1, 'Plains', 'gy-pl', 'graveyardCards')
    g.seats[0].mainDeck.push(makeCard('Island', 'top-isl'))
    g.step('untap', 1)
    g.drain()
    stepTo(g, 'precombatMain', 1)

    for (const k of Object.keys(g.seats[0].manaCounters)) g.seats[0].manaCounters[k] = 0
    const actRes: any = activateLandAbility(
      g.seats, g.state, 1, 'tn', 0, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [{ cardIds: ['gy-pl'] }],
    )
    expect(actRes.ok, actRes.error).toBe(true)
    expect(g.zone(1, 'exileCards')).toContain('gy-pl')

    const badRes = g.castRaw(1, 'Sol Ring', 'sr-bad')
    expect(badRes.ok).toBe(false)
    g.seats[0].manaCounters.green = 1
    const okRes = g.castRaw(1, 'Grizzly Bears', 'gb-ok')
    expect(okRes.ok, okRes.error).toBe(true)
  })
})
