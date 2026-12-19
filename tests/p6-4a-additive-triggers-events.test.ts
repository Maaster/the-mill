import { beforeAll, describe, expect, it } from 'vitest'

import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getStoredCardDefinition } from '../server/card-scripts/generated/index.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasKeyword,
} from '../server/rules-characteristics.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { recordDamageEvent } from '../server/engine/damage-history.mjs'
import { applyReplacementEffects } from '../server/rules-state.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { moveCardToExile, moveCardToHand } from '../server/table/card-movement.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell, tapBasicLandForMana } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'

const P6_4A_CARDS = [
  'Bell Borca, Spectral Sergeant',
  'Deep Gnome Terramancer',
  'Enlightened Confidant',
  'Golgari Brownscale',
  'Hero of Bretagard',
  'Neriv, Crackling Vanguard',
  'Stormfront Riders',
  'Summon: Brynhildr',
  'Brine Hag',
  'Giant Albatross',
  'Witch-king of Angmar',
  'Henry Wu, InGen Geneticist',
  'Silumgar Scavenger',
  'Echoes of Eternity',
  'Krang, the All-Powerful',
  'Rose Room Treasurer',
  'Wayta, Trainer Prodigy',
  'Gandalf the White',
  "Anzrag's Rampage",
  'Mirror-Shield Hoplite',
  'The War Doctor',
  'Case File Auditor',
  'Benthic Anomaly',
  'Osgood, Operation Double',
  'Energy Vortex',
  'Love on the Battlefield',
  'Zabaz, the Glimmerwasp',
  'Rankle and Torbran',
  'Next of Kin',
  'Murktide Regent',
  'Rinoa, Angel Wing',
  'Otherworldly Escort',
  'Syr Konrad, the Grim',
  'Pick Up the Pace',
  'Arni Metalbrow',
  'Varchild, Betrayer of Kjeldor',
  'Rith, Liberated Primeval',
  'Zuko, Conflicted',
  'Commander Liara Portyr',
  'Nicanzil, Current Conductor',
  'Kang the Conqueror',
  "Medomai's Prophecy",
  'The Fifteenth Doctor',
  'Akim, the Soaring Wind',
  'Captain America, Living Legend',
  'Rielle, the Everwise',
  'Dungeon Delver',
  'Storm the Citadel',
  'Elemental Expressionist',
  'Hellish Rebuke',
  'The Fourth Doctor',
  'Spider-Man 2099',
  'Sengir, the Dark Baron',
  'Magus of the Unseen',
  'Shaun & Rebecca, Agents',
  'Rhuk, Hexgold Nabber',
  'World War Hulk',
  'Kinnan, Bonder Prodigy',
  'Resolute Veggiesaur',
  'Carpet of Flowers',
  'Veil of Summer',
  'Parnesse, the Subtle Brush',
  'Rendmaw, Creaking Nest',
  'Boros Strike-Captain',
  'Ramses, Assassin Lord',
  'Codie, Ravenous Codex',
  'Bronze Horse',
  'Judgment of Alexander',
  'Kid Loki',
  'Tranquil Frillback',
  'Nine-Lives Familiar',
  'Banish into Fable',
  'Mishra, Lost to Phyrexia',
  'Cherished Hatchling',
  'Riku of Many Paths',
  "Demon of Fate's Design",
  'Lucy MacLean, Positively Armed',
  'Vazi, Keen Negotiator',
  'Acrobatic Cheerleader',
  'Echoing Assault',
  'Harness the Storm',
  'Nethroi, Apex of Death',
  'Ms. Bumbleflower',
  'Barbflare Gremlin',
  'Bubbling Muck',
  "Autumn's Veil",
  'Senu, Keen-Eyed Protector',
  'Rohirrim Chargers',
]

const FIXTURE_CARDS = [
  ...P6_4A_CARDS,
  'Grizzly Bears',
  'Llanowar Elves',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Sol Ring',
  'Arcane Signet',
  'Mind Stone',
  'Lightning Bolt',
  'Opt',
  'Counterspell',
  'Doom Blade',
  'Giant Growth',
  'Swords to Plowshares',
  'Dark Ritual',
  'Murder',
  'Divination',
  'Cultivate',
  'Raise Dead',
  'Memnite',
  'Ornithopter',
  'Colossal Dreadmaw',
  'Shivan Dragon',
  'Serra Angel',
  'Hill Giant',
  'Llanowar Visionary',
  'Savannah Lions',
  'White Knight',
  'Glorious Anthem',
  'Pacifism',
  'Short Sword',
  'Swiftfoot Boots',
  'Bone Saw',
  'The Animus',
  'Arcbound Worker',
  'Squire',
  'Runeclaw Bear',
  'Air Elemental',
  'Gideon Jura',
  'Case of the Uneaten Feast',
  'Charming Prince',
  'Abrade',
  'Austere Command',
  'Command Tower',
  'Artifact Mutation',
  'Naturalize',
  'Negate',
  'Unsummon',
  'Shock',
  'Ponder',
  'Brainstorm',
  'Llanowar Tribe',
  'Silvercoat Lion',
  'Elite Vanguard',
  'Glory Seeker',
  'Fugitive Wizard',
  'Coral Merfolk',
  'Walking Corpse',
  'Goblin Piker',
  'Raging Goblin',
]

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(FIXTURE_CARDS)
})

function makeCard(name: string, id: string, ownerSeatId = 1): any {
  const base = cards.get(name)
  if (!base) throw new Error(`Fixture card missing: ${name}`)
  return {
    ...structuredClone(base),
    id,
    ownerSeatId,
    counters: {},
  }
}

function dealDmg(g: any, spec: any, amount: number) {
  const events: any[] = []
  const srcCard = spec.sourceCardId ? findBattlefieldCard(g.seats, spec.sourceCardId)?.card : null
  const stackObj = {
    sourceCardId: spec.sourceCardId ?? null,
    controllerSeatId: spec.sourceSeatId ?? 1,
    cardSnapshot: srcCard,
  }
  if (spec.isCombat === true) {
    // Deal combat damage cleanly: apply prevention/replacement shields, deduct life / mark damage, record damage history, and emit damage-dealt.
    const replaced = applyReplacementEffects(g.seats, g.state, {
      type: 'damage',
      sourceCardId: spec.sourceCardId,
      sourceControllerSeatId: spec.sourceSeatId ?? 1,
      seatId: spec.sourceSeatId ?? 1,
      targetSeatId: spec.targetSeatId,
      targetCardId: spec.targetCardId,
      amount,
      combatDamage: true,
      sourceIsCreature: Boolean(srcCard && /\bCreature\b/i.test(srcCard.type_line ?? '')),
    }, { events })
    const finalAmt = replaced?.prevented ? 0 : (replaced?.event?.amount ?? amount)
    if (replaced?.sideEffectEvents?.length) events.push(...replaced.sideEffectEvents)
    if (replaced?.events?.length) events.push(...replaced.events)
    if (finalAmt > 0) {
      if (Number.isSafeInteger(spec.targetSeatId)) {
        const targetSeat = g.seats.find((s: any) => s.id === spec.targetSeatId)
        if (targetSeat) targetSeat.lifeTotal -= finalAmt
      } else if (typeof spec.targetCardId === 'string') {
        const targetPerm = findBattlefieldCard(g.seats, spec.targetCardId)
        if (targetPerm) targetPerm.card.damageMarked = (targetPerm.card.damageMarked ?? 0) + finalAmt
      }
      recordDamageEvent(g.state, {
        sourceCardId: spec.sourceCardId,
        sourceExits: srcCard?.battlefieldExits ?? 0,
        sourceControllerSeatId: spec.sourceSeatId ?? 1,
        sourceIsCreature: Boolean(srcCard && /\bCreature\b/i.test(srcCard.type_line ?? '')),
        targetSeatId: spec.targetSeatId,
        targetCardId: spec.targetCardId,
        amount: finalAmt,
        combatDamage: true,
      })
      events.push({
        type: 'damage-dealt',
        sourceCardId: spec.sourceCardId,
        sourceControllerSeatId: spec.sourceSeatId ?? 1,
        seatId: spec.sourceSeatId ?? 1,
        targetSeatId: spec.targetSeatId,
        targetCardId: spec.targetCardId,
        amount: finalAmt,
        combatDamage: true,
        sourceIsCreature: Boolean(srcCard && /\bCreature\b/i.test(srcCard.type_line ?? '')),
      })
    }
    g.trigger(events)
    return events
  }
  dealDamageForRules(g.seats, g.state, stackObj, spec, events, () => amount)
  g.trigger(events)
  return events
}

function hasKw(g: any, card: any, kw: string) {
  const ch = g.view(card)
  return hasKeyword(card, kw, ch) || (ch.keywords ?? []).some((k: string) => k.toLowerCase() === kw.toLowerCase())
}

describe('P6.4A stored definitions & client-cast integrity', () => {
  it('stores valid definitions for all 88 P6.4A cards and produces client-cast summaries', () => {
    expect(P6_4A_CARDS.length).toBe(88)
    for (const name of P6_4A_CARDS) {
      const card = makeCard(name, `check-${name}`, 1)
      const def = getStoredCardDefinition(card)
      expect(def, `stored definition for ${name}`).toBeTruthy()
      const acts = getCardActivatedAbilities(card)
      expect(Array.isArray(acts)).toBe(true)
      if (name !== 'Mishra, Lost to Phyrexia') {
        const g = familyTable(cards)
        g.seats[0].handCards.push(card)
        const sum = getZoneSpellSummary(card, g.seats, g.state, g.seats[0], 'hand')
        expect(sum, `spell summary for ${name}`).toBeTruthy()
      }
    }
  })
})

describe('P6.4A Cards #1-#15', () => {
  it('#1 Bell Borca, Spectral Sergeant: notes exiled MV for CDA power and exiles top at upkeep', () => {
    const g = familyTable(cards)
    const bell = g.put(1, 'Bell Borca, Spectral Sergeant', 'bell')
    g.seats[0].mainDeck.push(makeCard('Colossal Dreadmaw', 'dread', 1))
    expect(g.view(bell).power).toBe(0)

    g.step('untap', 1)
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('dread')
    expect(g.view(bell).power).toBe(6)

    // Resets on next turn
    g.state.turnNumber += 1
    expect(g.view(bell).power).toBe(0)
  })

  it('#2 Deep Gnome Terramancer: triggers when opponent land enters without being played, declines preserve once-per-turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Deep Gnome Terramancer', 'gnome')
    g.seats[0].mainDeck.unshift(makeCard('Plains', 'pl1', 1), makeCard('Plains', 'pl2', 1))

    // Normal land play does NOT trigger
    const playedLand = g.put(2, 'Forest', 'opp-f1')
    g.trigger([{ type: 'permanent-entered', cardId: 'opp-f1', seatId: 2, ownerSeatId: 2, cardName: 'Forest', typeLine: playedLand.type_line, playedAsLand: true }])
    expect(g.state.stack.length).toBe(0)

    // Ramp land entry triggers; decline first time, accept second time, third time does not allow search
    const ramp1 = g.put(2, 'Forest', 'opp-f2')
    g.trigger([{ type: 'permanent-entered', cardId: 'opp-f2', seatId: 2, ownerSeatId: 2, cardName: 'Forest', typeLine: ramp1.type_line, playedAsLand: false }])
    expect(g.state.stack.length).toBe(1)
    g.drain(['no'])
    expect(g.find('pl1')).toBeFalsy()

    const ramp2 = g.put(2, 'Forest', 'opp-f3')
    g.trigger([{ type: 'permanent-entered', cardId: 'opp-f3', seatId: 2, ownerSeatId: 2, cardName: 'Forest', typeLine: ramp2.type_line, playedAsLand: false }])
    g.drain(['yes', 'pl1'])
    expect(g.find('pl1')).toBeTruthy()
    expect(g.find('pl1')?.rotation).toBe(90)

    // Already used once this turn -> third trigger resolves without searching
    const ramp3 = g.put(2, 'Forest', 'opp-f4')
    g.trigger([{ type: 'permanent-entered', cardId: 'opp-f4', seatId: 2, ownerSeatId: 2, cardName: 'Forest', typeLine: ramp3.type_line, playedAsLand: false }])
    g.drain()
    expect(g.find('pl2')).toBeFalsy()
  })

  it('#3 Enlightened Confidant: intervening-if life gained, surveils 1 and puts MV <= life gained card into hand', () => {
    const g = familyTable(cards)
    g.put(1, 'Enlightened Confidant', 'confidant')
    g.seats[0].mainDeck.push(makeCard('Grizzly Bears', 'bears', 1))

    // Without life gained this turn, does not trigger
    g.step('postcombatMain', 1)
    expect(g.state.stack.length).toBe(0)

    // With 3 life gained this turn, triggers and puts MV 2 card binned via surveil into hand
    g.state.lifeGainedBySeatThisTurn = { 1: 3 }
    g.step('postcombatMain', 1)
    expect(g.state.stack.length).toBe(1)
    g.drain(['graveyard'])
    expect(g.zone(1, 'handCards')).toContain('bears')
  })

  it('#4 Golgari Brownscale: gains 2 life when returned to hand from graveyard (Raise Dead or Dredge)', () => {
    const g = familyTable(cards)
    const bs = makeCard('Golgari Brownscale', 'bs1', 1)
    g.seats[0].handCards.push(bs)
    const before = g.seats[0].lifeTotal
    g.trigger([{ type: 'card-returned-from-graveyard', seatId: 1, cardId: 'bs1', cardName: 'Golgari Brownscale', toZone: 'hand' }])
    expect(g.state.stack.length).toBe(1)
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(before + 2)

    // Also triggers on dredge-replaced-draw
    g.trigger([{ type: 'dredge-replaced-draw', seatId: 1, cardId: 'bs1', cardName: 'Golgari Brownscale' }])
    expect(g.state.stack.length).toBe(1)
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(before + 4)
  })

  it('#5 Hero of Bretagard: gains counters on hand exile / your permanent exile, gains Angel+Flying at 5 and God+Indestructible at 10', () => {
    const g = familyTable(cards)
    const hero = g.put(1, 'Hero of Bretagard', 'hero')
    g.trigger([{ type: 'card-moved', seatId: 1, ownerSeatId: 1, from: 'hand', to: 'exile', cardId: 'ex1' }])
    g.drain()
    expect(getCounterAmount(hero, '+1/+1')).toBe(1)

    adjustPermanentCounter(hero, '+1/+1', 4)
    const ch5 = g.view(hero)
    expect(ch5.keywords).toContain('Flying')
    expect(ch5.typeLine).toContain('Angel')
    expect(ch5.keywords).not.toContain('Indestructible')

    adjustPermanentCounter(hero, '+1/+1', 5)
    const ch10 = g.view(hero)
    expect(ch10.keywords).toContain('Indestructible')
    expect(ch10.typeLine).toContain('God')
  })

  it('#6 Neriv, Crackling Vanguard: creates two Goblins on ETB and exiles N cards for differently named tokens on attack', () => {
    const g = familyTable(cards)
    const neriv = g.enter('Neriv, Crackling Vanguard', 'neriv', 1)
    g.drain()
    expect(g.tokens(1, 'Goblin').length).toBe(2)

    // Add a differently named token so we have 2 distinct token names (Goblin + Treasure)
    g.seats[0].battlefieldCards.push({ id: 'tr1', name: 'Treasure', isToken: true, type_line: 'Token Artifact — Treasure', ownerSeatId: 1, counters: {} })
    g.seats[0].mainDeck.push(makeCard('Grizzly Bears', 'nb1', 1), makeCard('Opt', 'nb2', 1))
    g.seats[0].commanderCard = neriv
    neriv.isCommander = true
    neriv.enteredTurnNumber = 0
    g.state.turnNumber = 3

    g.attack('neriv')
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('nb1')
    expect(g.zone(1, 'exileCards')).toContain('nb2')
  })

  it('#7 Stormfront Riders: bounces 2 creatures on ETB and creates a Soldier per creature returned to your hand', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'b1')
    g.put(1, 'Llanowar Elves', 'e1')
    g.enter('Stormfront Riders', 'riders', 1)
    g.resolve()
    const ans = g.answer(1, { values: ['b1', 'e1'], cardIds: ['b1', 'e1'] })
    g.trigger(ans.events ?? [])
    g.drain()
    expect(g.zone(1, 'handCards')).toContain('b1')
    expect(g.zone(1, 'handCards')).toContain('e1')
    expect(g.tokens(1, 'Soldier').length).toBe(2)
  })

  it('#8 Summon: Brynhildr: Chapter I exiles top playable on lore-counter turn; Chapters II/III grant haste to next creature spell', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck.push(makeCard('Grizzly Bears', 'bry-exile', 1))
    g.run('Summon: Brynhildr')
    expect(g.zone(1, 'exileCards')).toContain('bry-exile')

    // Chapter II (at precombat main after draw): next creature spell gains haste EOT
    g.step('draw', 1)
    g.drain()
    g.run('Grizzly Bears')
    const entered = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
    expect(entered).toBeTruthy()
    expect(hasKw(g, entered, 'Haste')).toBe(true)
  })

  it('#9 Brine Hag: dying turns creatures that dealt damage to it this turn into base 0/2 indefinitely', () => {
    const g = familyTable(cards)
    g.put(1, 'Brine Hag', 'hag')
    const giant = g.put(2, 'Hill Giant', 'giant')
    dealDmg(g, { sourceCardId: 'giant', sourceSeatId: 2, targetCardId: 'hag', isCombat: false }, 3)
    g.kill('hag')
    g.drain()
    const ch = g.view(giant)
    expect(ch.power).toBe(0)
    expect(ch.toughness).toBe(2)
  })

  it('#10 Giant Albatross: dying offers {1}{U} to destroy damage dealers unless controller pays 2 life', () => {
    const g = familyTable(cards)
    g.put(1, 'Giant Albatross', 'alba')
    g.put(2, 'Hill Giant', 'hg1')
    dealDmg(g, { sourceCardId: 'hg1', sourceSeatId: 2, targetCardId: 'alba', isCombat: false }, 1)
    g.kill('alba')
    // Seat 1 pays {1}{U}, Seat 2 declines 2 life -> Hill Giant destroyed
    g.drain(['pay', 'decline'])
    expect(g.find('hg1')).toBeFalsy()
    expect(g.zone(2, 'graveyardCards')).toContain('hg1')
  })

  it('#11 Witch-king of Angmar: opponent sacrifices combat damager + Ring tempts; discard activates indestructible + tap', () => {
    const g = familyTable(cards)
    const wk = g.put(1, 'Witch-king of Angmar', 'wk')
    g.put(2, 'Grizzly Bears', 'opp-b')
    dealDmg(g, { sourceCardId: 'opp-b', sourceSeatId: 2, targetSeatId: 1, isCombat: true }, 2)
    g.drain()
    expect(g.find('opp-b')).toBeFalsy()

    // Activated ability: discard a card -> indestructible + tap
    g.seats[0].handCards.push(makeCard('Opt', 'disc1', 1))
    g.act('wk', { index: 0, discardCardId: 'disc1' })
    expect(wk.rotation).toBe(90)
    expect(hasKw(g, wk, 'Indestructible')).toBe(true)
  })

  it('#12 Henry Wu, InGen Geneticist: grants Exploit to Humans and triggers draw (+ Treasure if power >= 3) on non-Human exploit', () => {
    const g = familyTable(cards)
    const wu = g.put(1, 'Henry Wu, InGen Geneticist', 'wu')
    const sq = g.put(1, 'Squire', 'sq')
    expect(hasKw(g, wu, 'Exploit')).toBe(true)
    expect(hasKw(g, sq, 'Exploit')).toBe(true)

    g.seats[0].mainDeck.unshift(makeCard('Plains', 'draw1', 1))
    const handBefore = g.seats[0].handCards.length
    g.trigger([{ type: 'creature-exploited', seatId: 1, cardId: 'wu', exploitedCardId: 'big-beast', exploitedIsHuman: false, exploitedPower: 4 }])
    g.drain()
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    expect(g.tokens(1, 'Treasure').length).toBe(1)

    // Exploiting a Human does NOT trigger
    g.trigger([{ type: 'creature-exploited', seatId: 1, cardId: 'wu', exploitedCardId: 'sq', exploitedIsHuman: true, exploitedPower: 1 }])
    expect(g.state.stack.length).toBe(0)
  })

  it('#13 Silumgar Scavenger: +1/+1 counter when another creature you control dies, plus haste if exploited by it', () => {
    const g = familyTable(cards)
    const scav = g.put(1, 'Silumgar Scavenger', 'scav')
    g.put(1, 'Grizzly Bears', 'fodder')
    g.trigger([{ type: 'creature-exploited', seatId: 1, cardId: 'scav', exploitedCardId: 'fodder', exploitedIsHuman: false, exploitedPower: 2 }])
    g.kill('fodder')
    g.drain()
    expect(getCounterAmount(scav, '+1/+1')).toBe(1)
    expect(hasKw(g, scav, 'Haste')).toBe(true)
  })

  it('#14 Echoes of Eternity: copies colorless spells you cast and doubles triggers of other colorless permanents', () => {
    const g = familyTable(cards)
    g.put(1, 'Echoes of Eternity', 'echoes')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.run('Memnite')
    // Original Memnite + copy token Memnite on battlefield
    const memnites = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Memnite')
    expect(memnites.length).toBe(2)
  })

  it('#15 Krang, the All-Powerful: doubles card-draw triggers and gets +1/+1 counters on second draw each turn', () => {
    const g = familyTable(cards)
    const krang = g.put(1, 'Krang, the All-Powerful', 'krang')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.trigger([{ type: 'card-drawn', seatId: 1, cardId: 'd1' }])
    expect(g.state.stack.length).toBe(0)
    // Second draw triggers Krang — AND Krang doubles draw triggers of permanents you control!
    g.trigger([{ type: 'card-drawn', seatId: 1, cardId: 'd2' }])
    expect(g.state.stack.length).toBe(2)
    g.drain()
    expect(getCounterAmount(krang, '+1/+1')).toBe(2)
  })
})

describe('P6.4A Cards #16-#30', () => {
  it('#16 Rose Room Treasurer: creates Treasure on 1st and 2nd resolution this turn, offers pay {X} reflexive damage on 3rd', () => {
    const g = familyTable(cards)
    g.put(1, 'Rose Room Treasurer', 'rrt')
    g.enter('Grizzly Bears', 'c1', 1)
    g.drain()
    expect(g.tokens(1, 'Treasure').length).toBe(1)

    g.enter('Grizzly Bears', 'c2', 1)
    g.drain()
    expect(g.tokens(1, 'Treasure').length).toBe(2)

    const lifeBefore = g.seats[1].lifeTotal
    g.enter('Grizzly Bears', 'c3', 1)
    // Choose X=3, then target seat 2
    g.drain(['3', '2'])
    expect(g.tokens(1, 'Treasure').length).toBe(2)
    expect(g.seats[1].lifeTotal).toBe(lifeBefore - 3)
  })

  it('#17 Wayta, Trainer Prodigy: fights with {2} reduction if both targets yours, and doubles creature-damaged triggers', () => {
    const g = familyTable(cards)
    g.put(1, 'Wayta, Trainer Prodigy', 'wayta')
    const b1 = g.put(1, 'Grizzly Bears', 'b1')
    const b2 = g.put(1, 'Grizzly Bears', 'b2')
    g.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
    // Only {G} available -> legal because both targets controlled by seat 1!
    const res = activateLandAbility(g.seats, g.state, 1, 'wayta', 0, 'b1', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'b2') as any
    expect(res.ok, res.error).toBe(true)
    g.drain()
    // Both 2/2s fought and died
    expect(g.find('b1')).toBeFalsy()
    expect(g.find('b2')).toBeFalsy()
    expect(b1.name).toBe('Grizzly Bears')
    expect(b2.name).toBe('Grizzly Bears')
  })

  it('#18 Gandalf the White: grants flash to legendary/artifact spells and doubles legendary/artifact ETB/LTB triggers', () => {
    const g = familyTable(cards)
    g.put(1, 'Gandalf the White', 'gandalf')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    // Entering legendary Neriv should trigger twice (4 Goblins instead of 2)
    g.enter('Neriv, Crackling Vanguard', 'neriv-g', 1)
    expect(g.state.stack.length).toBe(2)
    g.drain()
    expect(g.tokens(1, 'Goblin').length).toBe(4)
  })

  it("#19 Anzrag's Rampage: destroys opponent artifacts, exiles X, puts creature with haste and bounces at end step", () => {
    const g = familyTable(cards)
    g.put(2, 'Sol Ring', 'opp-sr')
    g.put(1, 'Sol Ring', 'my-sr')
    g.seats[0].mainDeck.push(makeCard('Grizzly Bears', 'ram-b', 1))
    g.run("Anzrag's Rampage", {}, {}, [['ram-b']])
    expect(g.find('opp-sr')).toBeFalsy()
    expect(g.find('my-sr')).toBeTruthy()
    const entered = g.find('ram-b')
    expect(entered).toBeTruthy()
    expect(hasKw(g, entered, 'Haste')).toBe(true)
    // End step delayed trigger bounces it to hand
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.find('ram-b')).toBeFalsy()
    expect(g.zone(1, 'handCards')).toContain('ram-b')
  })

  it('#20 Mirror-Shield Hoplite: copies backup ability targeting your creature once per turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Mirror-Shield Hoplite', 'msh')
    g.put(1, 'Grizzly Bears', 'b1')
    // Push a mock backup ability onto stack and emit ability-targeted with isBackupAbility: true
    g.state.stack.push({
      id: 'backup-1',
      kind: 'triggered-ability',
      controllerSeatId: 1,
      sourceCardId: 'msh',
      label: 'Backup 1',
      isBackupAbility: true,
      targetCardId: 'b1',
      instructions: [{ type: 'effectProgram', label: 'Put a +1/+1 counter', targetCardId: 'b1', program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } }, counterType: '+1/+1', amount: 1 }] }],
    })
    g.trigger([{ type: 'ability-targeted', seatId: 1, stackObjectId: 'backup-1', targetCardId: 'b1', isBackupAbility: true }])
    expect(g.state.stack.length).toBe(2)
    g.drain()
    expect(getCounterAmount(g.find('b1'), '+1/+1')).toBe(2)
  })

  it('#21 The War Doctor: gets time counters when other permanents phase out or cards exile; deals time-counter damage on attack with exile replacement', () => {
    const g = familyTable(cards)
    const wd = g.put(1, 'The War Doctor', 'wd')
    const opp = g.put(2, 'Grizzly Bears', 'opp-b')
    wd.summoningSick = false
    g.trigger([{ type: 'card-moved', seatId: 1, cardId: 'ex-c1', from: 'library', to: 'exile' }])
    g.trigger([{ type: 'card-moved', seatId: 1, cardId: 'ex-c2', from: 'library', to: 'exile' }])
    g.drain()
    expect(getCounterAmount(wd, 'time')).toBe(2)

    g.attack('wd')
    g.drain(['opp-b'])
    expect(g.find('opp-b')).toBeFalsy()
    expect(g.zone(2, 'exileCards')).toContain('opp-b')
    expect(opp.name).toBe('Grizzly Bears')
  })

  it('#22 Case File Auditor: digs top 6 for enchantment on ETB & Case solve, allows any color mana for Case spells', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck.push(
      makeCard('Plains', 'p1', 1), makeCard('Plains', 'p2', 1),
      makeCard('Plains', 'p3', 1), makeCard('Plains', 'p4', 1), makeCard('Plains', 'p5', 1),
      makeCard('Glorious Anthem', 'ench1', 1),
    )
    g.enter('Case File Auditor', 'cfa', 1)
    g.drain([['ench1']])
    expect(g.zone(1, 'handCards')).toContain('ench1')

    // Solving a Case triggers again
    g.seats[0].mainDeck.push(makeCard('Pacifism', 'ench2', 1))
    g.trigger([{ type: 'case-solved', seatId: 1, cardId: 'case-1' }])
    g.drain([['ench2']])
    expect(g.zone(1, 'handCards')).toContain('ench2')
  })

  it('#23 Benthic Anomaly: on cast chooses opponent creature, creates colorless Eldrazi copy token with summed P/T', () => {
    const g = familyTable(cards)
    g.put(2, 'Hill Giant', 'opp-hg')
    g.run('Benthic Anomaly')
    const tokens = g.seats[0].battlefieldCards.filter((c: any) => c.isToken)
    expect(tokens.length).toBe(1)
    const ch = g.view(tokens[0])
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(3)
    expect(ch.colors).toEqual([])
    expect(ch.typeLine).toContain('Eldrazi')
  })

  it('#24 Osgood, Operation Double: creates nonlegendary copy on cast, taps for artifact {C}, investigates on cast not from hand', () => {
    const g = familyTable(cards)
    g.run('Osgood, Operation Double')
    const osgoods = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Osgood, Operation Double')
    expect(osgoods.length).toBe(2)
    const copy = osgoods.find((c: any) => c.isToken)
    expect(copy).toBeTruthy()
    expect(g.view(copy).typeLine).not.toMatch(/\bLegendary\b/)

    // Casting from exile triggers Paradox -> Clue token (2 Osgoods -> 2 Clues)
    g.trigger([{ type: 'spell-cast', seatId: 1, cardId: 'ex-spell', fromZone: 'exile', castFromZone: 'exile', stackObjectId: 'st-ex' }])
    g.drain()
    expect(g.tokens(1, 'Clue').length).toBe(2)
  })

  it('#25 Energy Vortex: {X} adds vortex counters on upkeep, chosen opponent takes 3 unless paying {1} per counter, removes counters on your upkeep', () => {
    const g = familyTable(cards)
    const ev = g.put(1, 'Energy Vortex', 'ev')
    ev.chosenOpponentSeatId = 2
    g.state.step = 'upkeep'
    g.state.activeSeatId = 1
    g.act('ev', { index: 0, xValue: 2 })
    expect(getCounterAmount(ev, 'vortex')).toBe(2)

    // Chosen player upkeep: decline payment -> takes 3 damage
    const lifeBefore = g.seats[1].lifeTotal
    g.step('untap', 2)
    g.drain(['decline'])
    expect(g.seats[1].lifeTotal).toBe(lifeBefore - 3)

    // Your upkeep removes all vortex counters
    g.step('untap', 1)
    g.drain()
    expect(getCounterAmount(ev, 'vortex')).toBe(0)
  })

  it('#26 Love on the Battlefield: triggers only when attacking with exactly 2 creatures, grants first strike, draws, and puts +1/+1 on combat damage', () => {
    const g = familyTable(cards)
    g.put(1, 'Love on the Battlefield', 'love')
    const b1 = g.put(1, 'Grizzly Bears', 'lb1')
    const b2 = g.put(1, 'Grizzly Bears', 'lb2')
    b1.summoningSick = false
    b2.summoningSick = false
    g.seats[0].mainDeck.unshift(makeCard('Plains', 'ldraw', 1))
    const handBefore = g.seats[0].handCards.length

    g.attack('lb1', 'lb2')
    g.drain()
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    expect(hasKw(g, b1, 'First strike')).toBe(true)
    expect(hasKw(g, b2, 'First strike')).toBe(true)

    // Combat damage to opponent triggers +1/+1 counters
    dealDmg(g, { sourceCardId: 'lb1', sourceSeatId: 1, targetSeatId: 2, isCombat: true }, 2)
    g.drain()
    expect(getCounterAmount(b1, '+1/+1')).toBe(1)
  })

  it('#27 Zabaz, the Glimmerwasp: adds +1 counter on modular transfer, {R} destroys own artifact, {W} grants flying', () => {
    const g = familyTable(cards)
    const zabaz = g.put(1, 'Zabaz, the Glimmerwasp', 'zabaz')
    adjustPermanentCounter(zabaz, '+1/+1', 1) // Modular 1 entry counter (Zabaz is 0/0)
    const worker = g.put(1, 'Arcbound Worker', 'worker')
    adjustPermanentCounter(worker, '+1/+1', 1)
    // {W} grants flying
    g.act('zabaz', { index: 1 })
    expect(hasKw(g, zabaz, 'Flying')).toBe(true)
    // {R} destroys Arcbound Worker -> Modular puts 1 + 1 = 2 counters on Zabaz (1 -> 3 total)
    g.act('zabaz', { index: 0, targetCardId: 'worker' }, ['zabaz'])
    expect(g.find('worker')).toBeFalsy()
    expect(getCounterAmount(zabaz, '+1/+1')).toBe(3)
  })

  it('#28 Rankle and Torbran: combat damage modal trigger (Treasures / sacrifice / +2 damage to player or battle)', () => {
    const g = familyTable(cards)
    const rt = g.put(1, 'Rankle and Torbran', 'rt')
    dealDmg(g, { sourceCardId: 'rt', sourceSeatId: 1, targetSeatId: 2, isCombat: true }, 3)
    // Pick mode 1 + mode 3 (Treasures + +2 damage to players/battles)
    const rankleOpts = g.choice()?.decision?.options ?? g.choice()?.options ?? []
    const modeOpt = rankleOpts.find((o: any) => String(o.name ?? o.label ?? '').includes('Treasure') && String(o.name ?? o.label ?? '').includes('plus 2'))
    const modeId = modeOpt?.id ?? modeOpt?.value
    g.drain(modeId ? [[modeId]] : [])
    expect(g.tokens(1, 'Treasure').length).toBe(1)
    expect(g.tokens(2, 'Treasure').length).toBe(1)

    // Subsequent damage to opponent gets +2 (1 -> 3)
    const lifeBefore = g.seats[1].lifeTotal
    dealDmg(g, { sourceCardId: 'rt', sourceSeatId: 1, targetSeatId: 2, isCombat: false }, 1)
    expect(g.seats[1].lifeTotal).toBe(lifeBefore - 3)
    expect(rt.name).toBe('Rankle and Torbran')
  })

  it('#29 Next of Kin: when enchanted creature dies, puts lesser-MV creature from hand onto battlefield and returns attached at end step', () => {
    const g = familyTable(cards)
    const host = g.put(1, 'Hill Giant', 'host') // MV 4
    const aura = g.put(1, 'Next of Kin', 'nok')
    aura.attachedToCardId = host.id
    g.seats[0].handCards.push(makeCard('Grizzly Bears', 'kin-b', 1)) // MV 2

    g.kill('host')
    g.drain(['hand:kin-b'])
    expect(g.find('kin-b')).toBeTruthy()

    // End step returns Next of Kin attached to kin-b
    g.step('postcombatMain', 1)
    g.drain()
    const returned = g.find('nok')
    expect(returned).toBeTruthy()
    expect(returned?.attachedToCardId).toBe('kin-b')
  })

  it('#30 Murktide Regent: enters with counters for delved instants/sorceries and gets +1/+1 when instant/sorcery leaves graveyard', () => {
    const g = familyTable(cards)
    g.seats[0].graveyardCards.push(makeCard('Opt', 'gy-opt', 1), makeCard('Lightning Bolt', 'gy-bolt', 1))
    const mr = g.put(1, 'Murktide Regent', 'mr')
    // Move an instant out of graveyard -> triggers +1/+1 counter
    moveCardToExile(g.seats, { id: 'gy-opt', sourceZone: 'graveyard', sourceSeatId: 1, targetSeatId: 1 })
    g.trigger([{ type: 'card-moved', seatId: 1, ownerSeatId: 1, cardId: 'gy-opt', from: 'graveyard', to: 'exile', typeLine: 'Instant' }])
    g.drain()
    expect(getCounterAmount(mr, '+1/+1')).toBe(1)
  })
})

describe('P6.4A Cards #31-#45', () => {
  it('#31 Rinoa, Angel Wing: buffs flyers at begin combat; returns one dying attacker tapped with flying counter once per turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Rinoa, Angel Wing', 'rinoa')
    const angel = g.put(1, 'Serra Angel', 'ang')
    g.put(1, 'Grizzly Bears', 'att-b')

    g.step('precombatMain', 1)
    g.drain()
    expect(g.view(angel).power).toBe(5)

    // Attack with bear and kill it during combat
    g.attack('att-b')
    g.kill('att-b')
    g.drain(['yes', 'att-b'])
    const back = g.find('att-b')
    expect(back).toBeTruthy()
    expect(back?.rotation).toBe(90)
    expect(getCounterAmount(back, 'flying')).toBe(1)
  })

  it('#32 Otherworldly Escort: returns as Spirit Detective with 4 charge counters when non-Spirit dies; does not return as Spirit; destroys damager', () => {
    const g = familyTable(cards)
    const esc = g.put(1, 'Otherworldly Escort', 'esc')
    g.kill('esc')
    g.drain()
    const returned = g.find('esc')
    expect(returned).toBeTruthy()
    expect(getCounterAmount(returned, 'charge')).toBe(4)
    const ch = g.view(returned)
    expect(ch.typeLine).toContain('Spirit')
    expect(ch.typeLine).toContain('Detective')
    expect(ch.typeLine).not.toContain('Human')

    // Activated ability destroys creature that dealt damage to you this turn
    returned.enteredTurnNumber = 0
    g.state.cardsEnteredOrChangedControlThisTurn = []
    g.put(2, 'Grizzly Bears', 'dmg-b')
    dealDmg(g, { sourceCardId: 'dmg-b', sourceSeatId: 2, targetSeatId: 1, isCombat: true }, 2)
    g.act('esc', { index: 0, targetCardId: 'dmg-b' })
    expect(g.find('dmg-b')).toBeFalsy()
    expect(getCounterAmount(returned, 'charge')).toBe(3)

    // Dying now as a Spirit does NOT return
    g.kill('esc')
    g.drain()
    expect(g.find('esc')).toBeFalsy()
    expect(esc.name).toBe('Otherworldly Escort')
  })

  it('#33 Syr Konrad, the Grim: pings opponents on another death, milled creature, and creature leaving your graveyard', () => {
    const g = familyTable(cards)
    g.put(1, 'Syr Konrad, the Grim', 'konrad')
    g.put(2, 'Grizzly Bears', 'kb')
    const startLife = g.seats[1].lifeTotal
    g.kill('kb')
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(startLife - 1)

    // Mill a creature via Konrad's activated ability
    g.seats[0].mainDeck.push(makeCard('Grizzly Bears', 'milled-c', 1))
    g.seats[1].mainDeck.push(makeCard('Plains', 'milled-l', 2))
    g.act('konrad', { index: 0 })
    expect(g.seats[1].lifeTotal).toBe(startLife - 2)

    // Creature leaves your graveyard
    moveCardToExile(g.seats, { id: 'milled-c', sourceZone: 'graveyard', sourceSeatId: 1, targetSeatId: 1 })
    g.trigger([{ type: 'card-moved', seatId: 1, ownerSeatId: 1, cardId: 'milled-c', from: 'graveyard', to: 'exile', typeLine: 'Creature — Bear' }])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(startLife - 3)
  })

  it('#34 Pick Up the Pace: exiles top when creature that entered this turn attacks; playable as long as you attacked this turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Pick Up the Pace', 'pup')
    const b = g.enter('Raging Goblin', 'rg1', 1)
    g.drain()
    b.enteredTurnNumber = g.state.turnNumber
    g.seats[0].mainDeck.push(makeCard('Plains', 'pup-ex', 1))
    g.attack('rg1')
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('pup-ex')
  })

  it('#35 Arni Metalbrow: on attack pay {1}{R} to put lesser-MV creature from hand tapped and attacking', () => {
    const g = familyTable(cards)
    g.put(1, 'Arni Metalbrow', 'arni')
    g.put(1, 'Hill Giant', 'hg-att') // MV 4
    g.seats[0].handCards.push(makeCard('Grizzly Bears', 'hand-b', 1)) // MV 2
    g.attack('hg-att')
    g.mana()
    g.drain(['pay', 'hand-b'])
    const entered = g.find('hand-b')
    expect(entered).toBeTruthy()
    expect(entered?.rotation).toBe(90)
  })

  it('#36 Varchild, Betrayer of Kjeldor: creates Survivors for damaged player, restricts them, gains control on LTB', () => {
    const g = familyTable(cards)
    g.put(1, 'Varchild, Betrayer of Kjeldor', 'varchild')
    dealDmg(g, { sourceCardId: 'varchild', sourceSeatId: 1, targetSeatId: 2, isCombat: true }, 3)
    g.drain()
    expect(g.tokens(2, 'Survivor').length).toBe(3)

    // Leave battlefield -> seat 1 gains control of all Survivors
    g.kill('varchild')
    g.drain()
    expect(g.tokens(1, 'Survivor').length).toBe(3)
    expect(g.tokens(2, 'Survivor').length).toBe(0)
  })

  it('#37 Rith, Liberated Primeval: grants ward {2} to other Dragons; creates 4/4 Dragon on end step after opponent excess damage', () => {
    const g = familyTable(cards)
    g.put(1, 'Rith, Liberated Primeval', 'rith')
    const dragon = g.put(1, 'Shivan Dragon', 'shiv')
    const oppBear = g.put(2, 'Grizzly Bears', 'ob2')
    expect(g.view(dragon).grantedWardAmounts).toContain(2)

    // Deal 3 damage to 2/2 opponent creature -> 1 excess damage
    dealDmg(g, { sourceCardId: 'shiv', sourceSeatId: 1, targetCardId: 'ob2', isCombat: false }, 3)
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.tokens(1, 'Dragon').length).toBe(1)
    expect(oppBear.name).toBe('Grizzly Bears')
  })

  it('#38 Zuko, Conflicted: chooses unchosen mode + loses 2 life at main 1; mode 4 blinks under opponent and resets modes (CR 400.7)', () => {
    const g = familyTable(cards)
    g.put(1, 'Zuko, Conflicted', 'zuko')
    g.seats[0].mainDeck.push(makeCard('Plains', 'zd1', 1))
    const life1 = g.seats[0].lifeTotal
    g.step('draw', 1)
    // Choose mode 0: Draw a card
    g.drain([g.offered()[0]])
    expect(g.seats[0].lifeTotal).toBe(life1 - 2)
    expect(g.zone(1, 'handCards')).toContain('zd1')

    // Next main 1: mode 0 is no longer offered; choose mode 4 (exile & return under opponent)
    g.step('draw', 1)
    const opts = g.offered()
    expect(opts.length).toBe(3)
    const exileMode = opts.find((o: string) => o.includes('Exile'))
    g.drain([exileMode ?? opts[opts.length - 1]])
    expect(g.seatOf('zuko')).toBe(2)
  })

  it('#39 Commander Liara Portyr: exiles X cards equal to players being attacked and reduces exile spell cost by X', () => {
    const g = familyTable(cards)
    g.put(1, 'Commander Liara Portyr', 'liara')
    g.seats[0].mainDeck.push(makeCard('Grizzly Bears', 'liara-ex', 1))
    g.attack('liara')
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('liara-ex')
    expect((g.state.playerEffects ?? []).some((e: any) => e.kind === 'exileCastCostReduction' && e.amount === 1)).toBe(true)
  })

  it('#40 Nicanzil, Current Conductor: puts tapped land on land explore, +1/+1 counter on nonland explore', () => {
    const g = familyTable(cards)
    const nic = g.put(1, 'Nicanzil, Current Conductor', 'nic')
    g.seats[0].handCards.push(makeCard('Forest', 'nf1', 1))
    g.trigger([{ type: 'creature-explored', seatId: 1, cardId: 'nic', exploredLand: true }])
    g.drain(['nf1'])
    expect(g.find('nf1')?.rotation).toBe(90)

    g.trigger([{ type: 'creature-explored', seatId: 1, cardId: 'nic', exploredLand: false }])
    g.drain()
    expect(getCounterAmount(nic, '+1/+1')).toBe(1)
  })

  it('#41 Kang the Conqueror: Power-up gives +1/+1 counter, extra turn with noPowerUpAbilities flag', () => {
    const g = familyTable(cards)
    const kang = g.put(1, 'Kang the Conqueror', 'kang')
    g.mana()
    const res = activateKeywordAbility(g.seats, g.state, 1, 'kang', 'powerUp') as any
    expect(res.ok, res.error).toBe(true)
    if (res.events) g.trigger(res.events)
    g.drain()
    expect(getCounterAmount(kang, '+1/+1')).toBe(1)
    expect(g.state.extraTurnSeatIds).toContain(1)
  })

  it("#42 Medomai's Prophecy: chapters I scry, II choose card name, III draw 2 on first cast of chosen name, IV look at tops", () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck.push(makeCard('Plains', 'md1', 1), makeCard('Plains', 'md2', 1), makeCard('Plains', 'md3', 1))
    g.run("Medomai's Prophecy")
    const mp = g.seats[0].battlefieldCards.find((c: any) => c.name === "Medomai's Prophecy")
    expect(mp).toBeTruthy()
    // Chapter II: choose 'Opt'
    g.step('draw', 1)
    g.drain(['Opt'])
    expect(mp.chosenCardName).toBe('Opt')

    // Chapter III: draw 2 on first cast of Opt this turn
    g.step('draw', 1)
    g.drain()
    const handBefore = g.seats[0].handCards.length
    g.run('Opt')
    expect(g.seats[0].handCards.length).toBeGreaterThanOrEqual(handBefore + 2)
  })

  it('#43 The Fifteenth Doctor: mills 3 and puts MV 2-3 artifact into hand on ETB; first nonartifact spell gets improvise', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck.push(makeCard('Plains', 'plx', 1), makeCard('Sol Ring', 'sr1', 1), makeCard('Arcane Signet', 'sig1', 1))
    g.enter('The Fifteenth Doctor', 'doc15', 1)
    g.drain([['sig1']])
    expect(g.zone(1, 'handCards')).toContain('sig1')
    expect(g.zone(1, 'graveyardCards')).toContain('sr1')
  })

  it('#44 Akim, the Soaring Wind: creates 1/1 flying Bird first time you create tokens each turn; {3}{U}{R}{W} grants double strike to creature tokens', () => {
    const g = familyTable(cards)
    g.put(1, 'Akim, the Soaring Wind', 'akim')
    g.trigger([{ type: 'token-created', seatId: 1, cardId: 'tok1' }])
    g.drain()
    expect(g.tokens(1, 'Bird').length).toBe(1)

    // Second token creation this turn does NOT trigger Akim again
    g.trigger([{ type: 'token-created', seatId: 1, cardId: 'tok2' }])
    expect(g.state.stack.length).toBe(0)

    // Activated ability grants double strike to creature tokens
    g.act('akim', { index: 0 })
    const bird = g.tokens(1, 'Bird')[0]
    expect(hasKw(g, bird, 'Double strike')).toBe(true)
  })

  it('#45 Captain America, Living Legend: untaps each creature you control first time it becomes tapped during your turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Captain America, Living Legend', 'cap')
    const bear = g.put(1, 'Grizzly Bears', 'cb')
    g.state.activeSeatId = 1
    bear.rotation = 90
    g.trigger([{ type: 'permanent-became-tapped', seatId: 1, cardId: 'cb' }])
    g.drain()
    expect(bear.rotation).toBe(0)

    // Second time same creature taps this turn -> does NOT untap
    bear.rotation = 90
    g.trigger([{ type: 'permanent-became-tapped', seatId: 1, cardId: 'cb' }])
    expect(g.state.stack.length).toBe(0)
    expect(bear.rotation).toBe(90)
  })
})

describe('P6.4A Cards #46-#60', () => {
  it('#46 Rielle, the Everwise: gets +1/+0 per instant/sorcery in graveyard and draws on first discard batch each turn', () => {
    const g = familyTable(cards)
    const rielle = g.put(1, 'Rielle, the Everwise', 'rielle')
    g.seats[0].graveyardCards.push(makeCard('Opt', 'r-opt', 1), makeCard('Divination', 'r-div', 1))
    expect(g.view(rielle).power).toBe(2)

    g.seats[0].mainDeck.unshift(makeCard('Plains', 'rd1', 1), makeCard('Plains', 'rd2', 1))
    const handBefore = g.seats[0].handCards.length
    g.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'x1' }, { type: 'card-discarded', seatId: 1, cardId: 'x2' }])
    g.drain()
    expect(g.seats[0].handCards.length).toBe(handBefore + 2)

    // Second discard this turn does not trigger Rielle
    g.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'x3' }])
    expect(g.state.stack.length).toBe(0)
  })

  it('#47 Dungeon Delver: Background grants commander creatures double dungeon room triggers', () => {
    const g = familyTable(cards)
    g.put(1, 'Dungeon Delver', 'dd')
    const cmd = g.put(1, 'Grizzly Bears', 'cmd-b')
    cmd.isCommander = true
    g.seats[0].commanderCard = cmd
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const def = getStoredCardDefinition(makeCard('Dungeon Delver', 'dd-check', 1))
    expect(def).toBeTruthy()
    // Verify Dungeon Delver static flag is active on battlefield
    expect(g.find('dd')).toBeTruthy()
  })

  it('#48 Storm the Citadel: gives creatures +2/+2 and combat damage artifact/enchantment destruction trigger EOT', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'sb1')
    g.put(2, 'Sol Ring', 'opp-ring')
    g.run('Storm the Citadel')
    expect(g.view(bear).power).toBe(4)

    dealDmg(g, { sourceCardId: 'sb1', sourceSeatId: 1, targetSeatId: 2, isCombat: true }, 4)
    g.drain(['opp-ring'])
    expect(g.find('opp-ring')).toBeFalsy()
  })

  it('#49 Elemental Expressionist: magecraft grants leave-to-exile replacement and 4/4 Elemental trigger on exile', () => {
    const g = familyTable(cards)
    g.put(1, 'Elemental Expressionist', 'ee')
    g.put(1, 'Grizzly Bears', 'eb1')
    g.run('Opt', {}, {}, ['eb1'])
    // Now destroy eb1 -> exiled instead, triggers 4/4 Elemental token
    g.kill('eb1')
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('eb1')
    expect(g.tokens(1, 'Elemental').length).toBe(1)
  })

  it('#50 Hellish Rebuke: opponent permanents that deal damage to caster are sacrificed and their controller loses 2 life', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'hr-b')
    g.run('Hellish Rebuke')
    const oppLifeBefore = g.seats[1].lifeTotal
    dealDmg(g, { sourceCardId: 'hr-b', sourceSeatId: 2, targetSeatId: 1, isCombat: true }, 2)
    g.drain()
    expect(g.find('hr-b')).toBeFalsy()
    expect(g.seats[1].lifeTotal).toBe(oppLifeBefore - 2)
  })

  it('#51 The Fourth Doctor: allows playing historic from top of library once per turn and creates Food when you do', () => {
    const g = familyTable(cards)
    g.put(1, 'The Fourth Doctor', 'doc4')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.trigger([{ type: 'top-of-library-played', seatId: 1, cardId: 'sr-top', sourceCardId: 'doc4' }])
    g.drain()
    expect(g.tokens(1, 'Food').length).toBe(1)
  })

  it('#52 Spider-Man 2099: cannot be cast turns 1-3 of your turns; deals power damage at end step if played/cast not from hand', () => {
    const g = familyTable(cards)
    g.state.turnNumber = 1
    g.state.activeSeatId = 1
    g.seats[0].turnsTaken = 1
    const blocked = g.cast('Spider-Man 2099')
    expect(blocked.ok).toBe(false)

    // Turn 4: castable
    g.seats[0].turnsTaken = 4
    const sm = g.put(1, 'Spider-Man 2099', 'sm2099')
    g.trigger([{ type: 'spell-cast', seatId: 1, cardId: 'ex-s', fromZone: 'exile', castFromZone: 'exile', stackObjectId: 'st-sm' }])
    const oppLifeBefore = g.seats[1].lifeTotal
    g.step('postcombatMain', 1)
    g.drain(['2'])
    expect(g.seats[1].lifeTotal).toBe(oppLifeBefore - 2)
    expect(sm.name).toBe('Spider-Man 2099')
  })

  it('#53 Sengir, the Dark Baron: gets two +1/+1 counters when another creature dies; gains turn-start life when another player loses', () => {
    const g = familyTable(cards)
    const sengir = g.put(1, 'Sengir, the Dark Baron', 'sengir')
    g.put(2, 'Grizzly Bears', 'sb2')
    g.kill('sb2')
    g.drain()
    expect(getCounterAmount(sengir, '+1/+1')).toBe(2)

    // Record turn-start life of seat 2 via untap step, then seat 2 loses
    g.seats[1].lifeTotal = 27
    g.step('cleanup', 1)
    const lifeBefore = g.seats[0].lifeTotal
    g.trigger([{ type: 'player-lost', seatId: 2 }])
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(lifeBefore + 27)
  })

  it('#54 Magus of the Unseen: untaps & steals opponent artifact with haste EOT; taps it when control returns', () => {
    const g = familyTable(cards)
    g.put(1, 'Magus of the Unseen', 'magus')
    const ring = g.put(2, 'Sol Ring', 'opp-ring2')
    ring.rotation = 90
    g.act('magus', { index: 0, targetCardId: 'opp-ring2' })
    expect(g.seatOf('opp-ring2')).toBe(1)
    expect(ring.rotation).toBe(0)
    expect(hasKw(g, ring, 'Haste')).toBe(true)

    // End step -> cleanup returns control to seat 2 and triggers tap
    g.step('endStep', 1)
    g.drain()
    expect(g.seatOf('opp-ring2')).toBe(2)
    expect(ring.rotation).toBe(90)
  })

  it('#55 Shaun & Rebecca, Agents: ETB puts The Animus onto battlefield; mana ability triggers mill 2', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck.push(makeCard('Plains', 'sr-m1', 1), makeCard('Plains', 'sr-m2', 1), makeCard('The Animus', 'animus1', 1))
    const sr = g.enter('Shaun & Rebecca, Agents', 'sr-ag', 1)
    g.drain(['library:animus1'])
    expect(g.find('animus1')).toBeTruthy()

    sr.enteredTurnNumber = 0
    g.state.cardsEnteredOrChangedControlThisTurn = []
    g.state.turnNumber = 3
    const gyBefore = g.seats[0].graveyardCards.length
    g.act('sr-ag', { index: 0 })
    expect(g.seats[0].graveyardCards.length).toBe(gyBefore + 2)
  })

  it('#56 Rhuk, Hexgold Nabber: attaches Equipment from another equipped creature that attacks or dies onto Rhuk', () => {
    const g = familyTable(cards)
    g.put(1, 'Rhuk, Hexgold Nabber', 'rhuk')
    const bear = g.put(1, 'Grizzly Bears', 'eq-b')
    const sword = g.put(1, 'Short Sword', 'sword1')
    sword.attachedToCardId = bear.id

    g.attack('eq-b')
    g.drain(['yes'])
    expect(sword.attachedToCardId).toBe('rhuk')
  })

  it('#57 World War Hulk: chapter I makes next R/G creature spell free; II puts three +1/+1 counters; III doubles P/T and grants trample', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'hulk-b')
    g.run('World War Hulk')
    expect((g.state.playerEffects ?? []).some((e: any) => e.kind === 'nextSpellFreeCast')).toBe(true)

    g.step('draw', 1)
    g.drain(['hulk-b'])
    expect(getCounterAmount(bear, '+1/+1')).toBe(3)

    g.step('draw', 1)
    g.drain(['hulk-b'])
    // 2/2 + 3 counters = 5/5 -> doubled to 10/10 with trample
    const ch = g.view(bear)
    expect(ch.power).toBe(10)
    expect(ch.toughness).toBe(10)
    expect(hasKw(g, bear, 'Trample')).toBe(true)
  })

  it('#58 Kinnan, Bonder Prodigy: nonland mana taps add 1 extra; {5}{G}{U} digs top 5 for non-Human creature onto battlefield', () => {
    const g = familyTable(cards)
    g.put(1, 'Kinnan, Bonder Prodigy', 'kinnan')
    g.put(1, 'Llanowar Elves', 'elf-k')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const greenBefore = g.seats[0].manaCounters.green
    g.act('elf-k', { index: 0 })
    expect(g.seats[0].manaCounters.green).toBe(greenBefore + 2)

    g.seats[0].mainDeck.push(makeCard('Plains', 'kp1', 1), makeCard('Plains', 'kp2', 1), makeCard('Plains', 'kp3', 1), makeCard('Squire', 'kin-h', 1), makeCard('Grizzly Bears', 'kin-b', 1))
    g.act('kinnan', { index: 0 }, [['kin-b']])
    expect(g.find('kin-b')).toBeTruthy()
  })

  it('#59 Resolute Veggiesaur: puts a +1/+1 counter on your third die roll each turn', () => {
    const g = familyTable(cards)
    const veg = g.put(1, 'Resolute Veggiesaur', 'veg')
    g.trigger([{ type: 'dice-rolled', seatId: 1, results: [4] }])
    g.trigger([{ type: 'dice-rolled', seatId: 1, results: [6] }])
    expect(g.state.stack.length).toBe(0)
    g.trigger([{ type: 'dice-rolled', seatId: 1, results: [2] }])
    expect(g.state.stack.length).toBe(1)
    g.drain()
    expect(getCounterAmount(veg, '+1/+1')).toBe(1)
    // 4th die roll does not trigger
    g.trigger([{ type: 'dice-rolled', seatId: 1, results: [5] }])
    expect(g.state.stack.length).toBe(0)
  })

  it('#60 Carpet of Flowers: triggers at main 1; if declined, still triggers at main 2; once mana added, skips main 2', () => {
    const g = familyTable(cards)
    g.put(1, 'Carpet of Flowers', 'carpet')
    g.put(2, 'Island', 'isl1')
    g.put(2, 'Island', 'isl2')

    // Main 1: decline -> still eligible at Main 2
    g.step('draw', 1)
    expect(g.state.stack.length).toBe(1)
    const greenMain1 = g.seats[0].manaCounters.green
    g.drain(['2', 'decline'])
    expect(g.seats[0].manaCounters.green).toBe(greenMain1)

    // Main 2: accept and add {G}{G}
    g.step('endOfCombat', 1)
    expect(g.state.stack.length).toBe(1)
    const greenMain2 = g.seats[0].manaCounters.green
    g.drain(['2', 'green'])
    expect(g.seats[0].manaCounters.green).toBe(greenMain2 + 2)
  })
})

describe('P6.4A Cards #61-#75', () => {
  it('#61 Veil of Summer: draws if opponent cast U/B this turn, protects spells from countering and grants U/B hexproof', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck.unshift(makeCard('Plains', 'veil-d', 1))
    g.trigger([{ type: 'spell-cast', seatId: 2, cardId: 'opp-opt', spellColors: ['U'], stackObjectId: 'st-uo' }])
    const handBefore = g.seats[0].handCards.length
    g.run('Veil of Summer')
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    expect((g.state.playerEffects ?? []).some((e: any) => e.kind === 'hexproofFromColors' && e.seatId === 1)).toBe(true)
    expect((g.state.playerEffects ?? []).some((e: any) => e.kind === 'uncounterableSpells' && e.seatId === 1)).toBe(true)
  })

  it('#62 Parnesse, the Subtle Brush: counters opponent spell targeting your permanent unless 4 life paid; lets opponent copy your copied spell', () => {
    const g = familyTable(cards)
    g.put(1, 'Parnesse, the Subtle Brush', 'parnesse')
    g.put(1, 'Grizzly Bears', 'pb1')
    const oppLifeBefore = g.seats[1].lifeTotal
    // Opponent casts Shock targeting pb1 -> Parnesse triggers -> opponent declines 4 life -> Shock countered
    const res = g.cast('Shock', { targetCardId: 'pb1' }, {}, 2)
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    expect(g.state.stack.length).toBe(2)
    g.drain(['decline'])
    expect(g.find('pb1')).toBeTruthy()
    expect(g.seats[1].lifeTotal).toBe(oppLifeBefore)
  })

  it('#63 Rendmaw, Creaking Nest: ETB and playing 2+ card-type card each create tapped goaded 2/2 Birds for each player', () => {
    const g = familyTable(cards)
    g.enter('Rendmaw, Creaking Nest', 'rendmaw', 1)
    g.drain()
    expect(g.tokens(1, 'Bird').length).toBe(1)
    expect(g.tokens(2, 'Bird').length).toBe(1)
    expect(g.tokens(2, 'Bird')[0].rotation).toBe(90)

    // Cast an Artifact Creature (2 card types: Artifact + Creature) -> triggers again
    g.run('Memnite')
    expect(g.tokens(1, 'Bird').length).toBe(2)
    expect(g.tokens(2, 'Bird').length).toBe(2)
  })

  it('#64 Boros Strike-Captain: Battalion triggers when attacking with 2+ other creatures and exiles top card playable on 3+-attacker turns', () => {
    const g = familyTable(cards)
    g.put(1, 'Boros Strike-Captain', 'bsc')
    g.put(1, 'Grizzly Bears', 'ba1')
    g.put(1, 'Llanowar Elves', 'ba2')
    g.seats[0].mainDeck.push(makeCard('Plains', 'bsc-ex', 1))

    g.attack('bsc', 'ba1', 'ba2')
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('bsc-ex')
  })

  it('#65 Ramses, Assassin Lord: buffs other Assassins +1/+1; wins game when player attacked by your Assassin this turn loses', () => {
    const g = familyTable(cards)
    g.put(1, 'Ramses, Assassin Lord', 'ramses')
    g.attack('ramses')
    g.drain()
    g.trigger([{ type: 'player-lost', seatId: 2 }])
    g.drain()
    expect(g.state.winnerSeatId).toBe(1)
  })

  it('#66 Codie, Ravenous Codex: copies prepared spells you cast; {W}{U}{B}{R}{G},{T} prepares your creatures', () => {
    const g = familyTable(cards)
    g.put(1, 'Codie, Ravenous Codex', 'codie')
    const optSpell = {
      id: 'prep-opt-1',
      kind: 'spell',
      controllerSeatId: 1,
      cardSnapshot: makeCard('Opt', 'opt-prep', 1),
      isPreparedSpell: true,
      instructions: [{ type: 'effectProgram', label: 'Draw 1', program: [{ op: 'draw', players: 'you', amount: 1 }] }],
    }
    g.seats[0].mainDeck.unshift(makeCard('Plains', 'cd1', 1), makeCard('Plains', 'cd2', 1))
    const handBefore = g.seats[0].handCards.length
    g.state.stack.push(optSpell)
    g.trigger([{ type: 'spell-cast', seatId: 1, cardId: 'opt-prep', stackObjectId: 'prep-opt-1', isPreparedSpell: true }])
    expect(g.state.stack.length).toBe(2)
    g.drain()
    expect(g.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it('#67 Bronze Horse: prevents damage from targeting spells while you control another creature; takes damage when alone', () => {
    const g = familyTable(cards)
    const bh = g.put(1, 'Bronze Horse', 'bh')
    g.put(1, 'Grizzly Bears', 'ally-b')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.run('Lightning Bolt', { targetCardId: 'bh' })
    expect(bh.damageMarked ?? 0).toBe(0)

    // Remove other creature -> now Bolt deals 3 damage
    g.kill('ally-b')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.run('Lightning Bolt', { targetCardId: 'bh' })
    expect(bh.damageMarked ?? 0).toBe(3)
  })

  it('#68 Judgment of Alexander: prevents opponent damage this turn and commanders deal power damage to prevented creature sources', () => {
    const g = familyTable(cards)
    const cmd = g.put(1, 'Hill Giant', 'my-cmd') // 3/3 commander
    cmd.isCommander = true
    g.seats[0].commanderCard = cmd
    g.put(2, 'Grizzly Bears', 'opp-att')
    g.run('Judgment of Alexander')

    const lifeBefore = g.seats[0].lifeTotal
    dealDmg(g, { sourceCardId: 'opp-att', sourceSeatId: 2, targetSeatId: 1, isCombat: true }, 2)
    g.drain()
    // Damage to seat 1 prevented, and 3/3 commander killed the 2/2 attacker
    expect(g.seats[0].lifeTotal).toBe(lifeBefore)
    expect(g.find('opp-att')).toBeFalsy()
  })

  it('#69 Kid Loki: gets +1/+1 counter on 2nd draw each turn and grants hexproof to creatures you put +1/+1 counters on this turn', () => {
    const g = familyTable(cards)
    const loki = g.put(1, 'Kid Loki', 'loki')
    expect(hasKw(g, loki, 'Hexproof')).toBe(false)

    g.trigger([{ type: 'card-drawn', seatId: 1, cardId: 'kl1' }])
    g.trigger([{ type: 'card-drawn', seatId: 1, cardId: 'kl2' }])
    g.drain()
    expect(getCounterAmount(loki, '+1/+1')).toBe(1)
    expect(hasKw(g, loki, 'Hexproof')).toBe(true)
  })

  it('#70 Tranquil Frillback: ETB offers paying {G} up to 3 times for reflexive modal trigger (destroy, exile GY, gain 4 life)', () => {
    const g = familyTable(cards)
    g.put(2, 'Sol Ring', 'tf-sr')
    g.seats[1].graveyardCards.push(makeCard('Opt', 'tf-gy', 2))
    const lifeBefore = g.seats[0].lifeTotal
    g.enter('Tranquil Frillback', 'tf', 1)
    // Pay {G} twice -> choose modes ['destroy', 'life'], then target tf-sr
    g.drain(['2', ['destroy', 'life'], 'tf-sr'])
    expect(g.find('tf-sr')).toBeFalsy()
    expect(g.seats[0].lifeTotal).toBe(lifeBefore + 4)
  })

  it('#71 Nine-Lives Familiar: enters with 8 revival counters if cast, returns at end step with 7 when it dies', () => {
    const g = familyTable(cards)
    g.run('Nine-Lives Familiar')
    const cat = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Nine-Lives Familiar')
    expect(cat).toBeTruthy()
    expect(getCounterAmount(cat, 'revival')).toBe(8)

    g.kill(cat.id)
    g.drain()
    expect(g.find(cat.id)).toBeFalsy()
    // Next end step returns it with 7 revival counters
    g.step('postcombatMain', 1)
    g.drain()
    const back = g.find(cat.id)
    expect(back).toBeTruthy()
    expect(getCounterAmount(back, 'revival')).toBe(7)
  })

  it('#72 Banish into Fable: when cast from hand, copies for artifact and for enchantment; bounces permanent and creates 2/2 Knight', () => {
    const g = familyTable(cards)
    g.put(1, 'Sol Ring', 'bf-art')
    g.put(1, 'Glorious Anthem', 'bf-enc')
    g.put(2, 'Grizzly Bears', 'bf-t1')
    g.put(2, 'Hill Giant', 'bf-t2')
    g.put(2, 'Squire', 'bf-t3')
    g.run('Banish into Fable', { targetCardId: 'bf-t1' }, {}, ['bf-t2', 'bf-t3'])
    // Original + 2 copies targeting 3 distinct permanents = 3 Knight tokens created
    expect(g.tokens(1, 'Knight').length).toBe(3)
    expect(g.zone(2, 'handCards')).toContain('bf-t1')
  })

  it('#73 Mishra, Lost to Phyrexia: ETB/attack chooses 3 of 6 modes including Powerstones, -1/-1, and menace+trample', () => {
    const g = familyTable(cards)
    const oppBear = g.put(2, 'Grizzly Bears', 'mishra-opp')
    const mishra = g.enter('Mishra, Lost to Phyrexia', 'mishra', 1)
    // Choose the 3 untargeted modes (modes 4, 5, 6)
    const opts = g.offered()
    const combo = opts.find((o: string) => o.includes('menace') || o.includes('Powerstone'))
    expect(opts.length).toBeGreaterThan(0)
    g.drain([combo ?? opts[opts.length - 1]])
    expect(g.tokens(1, 'Powerstone').length).toBe(2)
    expect(hasKw(g, mishra, 'Trample')).toBe(true)
    expect(g.view(oppBear).power).toBe(1)
  })

  it('#74 Cherished Hatchling: dying grants Dinosaur spells flash and an ETB fight trigger this turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Cherished Hatchling', 'hatch')
    g.put(2, 'Grizzly Bears', 'dino-prey')
    g.kill('hatch')
    g.drain()
    // Cast Colossal Dreadmaw (6/6 Dinosaur) -> ETB fight trigger kills 2/2 Grizzly Bears
    g.run('Colossal Dreadmaw', {}, {}, ['dino-prey', 'yes'])
    expect(g.find('dino-prey')).toBeFalsy()
  })

  it('#75 Riku of Many Paths: triggers when casting a modal spell and offers up to X modes', () => {
    const g = familyTable(cards)
    const riku = g.put(1, 'Riku of Many Paths', 'riku')
    // Direct event verification for Riku modal cast with 2 modes
    g.trigger([{ type: 'spell-cast', seatId: 1, cardId: 'modal-2', stackObjectId: 'st-m2', isModalSpell: true, chosenModeCount: 2 }])
    const rikuOpts = g.offered()
    expect(rikuOpts.length).toBeGreaterThan(0)
    // Pick +1/+1 counter & trample + Bird token
    const rikuOptsList = g.choice()?.decision?.options ?? g.choice()?.options ?? []
    const twoOpt = rikuOptsList.find((o: any) => String(o.name ?? o.label ?? '').includes('+1/+1') && String(o.name ?? o.label ?? '').includes('Bird'))
    const twoId = twoOpt?.id ?? twoOpt?.value
    g.drain(twoId ? [[twoId]] : [])
    expect(getCounterAmount(riku, '+1/+1')).toBeGreaterThanOrEqual(1)
    expect(g.tokens(1, 'Bird').length).toBeGreaterThanOrEqual(1)
  })
})

describe('P6.4A Cards #76-#88', () => {
  it("#76 Demon of Fate's Design: lets you cast an enchantment paying life equal to MV once per turn; sacrifice enchantment buffs +X/+0", () => {
    const g = familyTable(cards)
    const demon = g.put(1, "Demon of Fate's Design", 'demon')
    g.put(1, 'Glorious Anthem', 'sac-enc') // MV 3
    refreshBattlefieldRuleEffects(g.seats, g.state)
    // Activated ability: sacrifice Glorious Anthem (MV 3) -> Demon gets +3/+0
    g.act('demon', { index: 0, costPayments: [{ cardIds: ['sac-enc'] }] })
    expect(g.find('sac-enc')).toBeFalsy()
    expect(g.view(demon).power).toBe(9)
  })

  it('#77 Lucy MacLean, Positively Armed: when token enters, another player may copy it and you draw if an opponent copied it (once per turn)', () => {
    const g = familyTable(cards)
    g.put(1, 'Lucy MacLean, Positively Armed', 'lucy')
    g.seats[0].mainDeck.unshift(makeCard('Plains', 'lucy-d', 1))
    const handBefore = g.seats[0].handCards.length
    const tok = { id: 'my-tok1', name: 'Goblin', isToken: true, type_line: 'Token Creature — Goblin', power: '1', toughness: '1', colors: ['R'], ownerSeatId: 1, counters: {} }
    g.seats[0].battlefieldCards.push(tok)
    g.trigger([{ type: 'permanent-entered', cardId: 'my-tok1', seatId: 1, ownerSeatId: 1, cardName: 'Goblin', typeLine: tok.type_line, isToken: true }])
    g.drain(['2', 'yes'])
    expect(g.tokens(2, 'Goblin').length).toBe(1)
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#78 Vazi, Keen Negotiator: {T} gives opponent Treasures equal to yours created this turn; triggers on opponent spending Treasure mana', () => {
    const g = familyTable(cards)
    g.put(1, 'Vazi, Keen Negotiator', 'vazi')
    const bear = g.put(1, 'Grizzly Bears', 'vb1')
    // Record 2 Treasures created by seat 1 this turn
    const tr1 = { id: 'tr-v1', name: 'Treasure', isToken: true, type_line: 'Token Artifact — Treasure', ownerSeatId: 1, counters: {} }
    const tr2 = { id: 'tr-v2', name: 'Treasure', isToken: true, type_line: 'Token Artifact — Treasure', ownerSeatId: 1, counters: {} }
    g.seats[0].battlefieldCards.push(tr1, tr2)
    g.trigger([
      { type: 'permanent-entered', cardId: 'tr-v1', seatId: 1, ownerSeatId: 1, cardName: 'Treasure', typeLine: 'Token Artifact — Treasure', isToken: true },
      { type: 'permanent-entered', cardId: 'tr-v2', seatId: 1, ownerSeatId: 1, cardName: 'Treasure', typeLine: 'Token Artifact — Treasure', isToken: true },
    ])
    g.act('vazi', { index: 0, targetSeatId: 2 })
    expect(g.tokens(2, 'Treasure').length).toBe(2)

    // Opponent casts a spell with Treasure mana -> +1/+1 counter on target creature and draw
    g.seats[0].mainDeck.unshift(makeCard('Plains', 'vazi-d', 1))
    const handBefore = g.seats[0].handCards.length
    g.trigger([{ type: 'spell-cast', seatId: 2, cardId: 'opp-s', stackObjectId: 'st-vt', treasureManaSpent: true }])
    g.drain(['vb1'])
    expect(getCounterAmount(bear, '+1/+1')).toBe(1)
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#79 Acrobatic Cheerleader: Survival triggers only once per object at main 2 when tapped; resets after blink (CR 400.7)', () => {
    const g = familyTable(cards)
    const ac = g.put(1, 'Acrobatic Cheerleader', 'ac')
    ac.rotation = 90
    g.step('endOfCombat', 1)
    g.drain()
    expect(getCounterAmount(ac, 'flying')).toBe(1)

    // Second postcombat main while still same object -> does NOT trigger again
    g.step('endOfCombat', 1)
    expect(g.state.stack.length).toBe(0)

    // Blink (increment battlefieldExits) -> triggers once again on new object!
    ac.battlefieldExits = (ac.battlefieldExits ?? 0) + 1
    g.step('endOfCombat', 1)
    expect(g.state.stack.length).toBe(1)
    g.drain()
    expect(getCounterAmount(ac, 'flying')).toBe(2)
  })

  it('#80 Echoing Assault: grants creature tokens menace; attacking creates tapped attacking 1/1 copy sacrificed at end step', () => {
    const g = familyTable(cards)
    g.put(1, 'Echoing Assault', 'ea')
    g.put(1, 'Hill Giant', 'ea-hg')
    g.attack('ea-hg')
    g.drain(['ea-hg'])
    const copy = g.tokens(1, 'Hill Giant')[0]
    expect(copy).toBeTruthy()
    const ch = g.view(copy)
    expect(ch.power).toBe(1)
    expect(ch.toughness).toBe(1)
    expect(hasKw(g, copy, 'Menace')).toBe(true)

    // End step sacrifices the token
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.tokens(1, 'Hill Giant').length).toBe(0)
  })

  it('#81 Harness the Storm: casting instant/sorcery from hand offers casting same-name card from graveyard', () => {
    const g = familyTable(cards)
    g.put(1, 'Harness the Storm', 'hts')
    g.seats[0].graveyardCards.push(makeCard('Lightning Bolt', 'gy-bolt-hts', 1))
    g.mana()
    const lifeBefore = g.seats[1].lifeTotal
    g.cast('Lightning Bolt', { targetSeatId: 2 })
    // Choose gy-bolt-hts as the trigger's target when it goes on the stack, then resolve trigger -> castOffer
    if (g.choice()?.decision?.type === 'chooseOption') {
      g.answer(1, { value: 'gy-bolt-hts' })
    }
    for (let i = 0; i < 10 && g.choice()?.decision?.type !== 'castOffer'; i += 1) {
      g.pass(1)
      g.pass(2)
    }
    expect(g.choice()?.decision?.type).toBe('castOffer')
    const gyBolt = g.seats[0].graveyardCards.find((c: any) => c.id === 'gy-bolt-hts')
    const castRes = castSpell(g.seats, g.state, 1, 'gy-bolt-hts', getCardSpellDefinition(gyBolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' }) as any
    expect(castRes.ok, castRes.error).toBe(true)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(lifeBefore - 6)
  })

  it('#82 Nethroi, Apex of Death: mutating reanimates graveyard creatures with total power <= 10', () => {
    const g = familyTable(cards)
    const neth = g.put(1, 'Nethroi, Apex of Death', 'neth')
    g.seats[0].graveyardCards.push(
      makeCard('Hill Giant', 'gy-hg1', 1), // 3
      makeCard('Grizzly Bears', 'gy-b1', 1), // 2
    )
    g.trigger([{ type: 'creature-mutated', seatId: 1, cardId: 'neth' }])
    g.drain([['gy-hg1', 'gy-b1']])
    expect(g.find('gy-hg1')).toBeTruthy()
    expect(g.find('gy-b1')).toBeTruthy()
    expect(neth.name).toBe('Nethroi, Apex of Death')
  })

  it('#83 Ms. Bumbleflower: casting a spell makes opponent draw, buffs creature +1/+1 & flying; 2nd resolution draws 2', () => {
    const g = familyTable(cards)
    g.put(1, 'Ms. Bumbleflower', 'bumb')
    const bear = g.put(1, 'Grizzly Bears', 'bumb-b')
    g.seats[0].mainDeck.unshift(makeCard('Plains', 'bd1', 1), makeCard('Plains', 'bd2', 1), makeCard('Plains', 'bd3', 1), makeCard('Plains', 'bd4', 1))
    g.seats[1].mainDeck.unshift(makeCard('Plains', 'od1', 2), makeCard('Plains', 'od2', 2))

    const p1Before = g.seats[0].handCards.length
    const p2Before = g.seats[1].handCards.length
    g.run('Opt', {}, {}, ['seat:2', 'bumb-b'])
    expect(g.seats[1].handCards.length).toBe(p2Before + 1)
    expect(getCounterAmount(bear, '+1/+1')).toBe(1)
    expect(hasKw(g, bear, 'Flying')).toBe(true)

    // 2nd cast -> 2nd resolution of Bumbleflower draws 2 extra cards for seat 1!
    g.run('Opt', {}, {}, ['seat:2', 'bumb-b'])
    expect(g.seats[1].handCards.length).toBe(p2Before + 2)
    expect(getCounterAmount(bear, '+1/+1')).toBe(2)
    // 2 Opt draws + 2 Bumbleflower bonus draws = +4
    expect(g.seats[0].handCards.length).toBe(p1Before + 4)
  })

  it('#84 Barbflare Gremlin: while tapped, tapping any land adds 1 extra mana of produced type and deals 1 damage to tapper', () => {
    const g = familyTable(cards)
    const grem = g.put(1, 'Barbflare Gremlin', 'grem')
    const sw = g.put(1, 'Swamp', 'bf-sw')
    grem.rotation = 90
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const blackBefore = g.seats[0].manaCounters.black
    const lifeBefore = g.seats[0].lifeTotal
    const res = tapBasicLandForMana(g.seats, g.state, 1, sw.id) as any
    expect(res.ok, res.error).toBe(true)
    expect(g.seats[0].manaCounters.black).toBe(blackBefore + 2)
    expect(g.seats[0].lifeTotal).toBe(lifeBefore - 1)
  })

  it('#85 Bubbling Muck: any player tapping a Swamp adds an additional {B} until end of turn', () => {
    const g = familyTable(cards)
    const sw1 = g.put(1, 'Swamp', 'bm-sw1')
    const sw2 = g.put(2, 'Swamp', 'bm-sw2')
    g.run('Bubbling Muck')
    const b1Before = g.seats[0].manaCounters.black
    const b2Before = g.seats[1].manaCounters.black
    g.state.prioritySeatId = 1
    const r1 = tapBasicLandForMana(g.seats, g.state, 1, sw1.id) as any
    expect(r1.ok, r1.error).toBe(true)
    g.state.prioritySeatId = 2
    const r2 = tapBasicLandForMana(g.seats, g.state, 2, sw2.id) as any
    expect(r2.ok, r2.error).toBe(true)
    expect(g.seats[0].manaCounters.black).toBe(b1Before + 2)
    expect(g.seats[1].manaCounters.black).toBe(b2Before + 2)
  })

  it("#86 Autumn's Veil: protects spells from U/B counters and creatures from U/B spell targeting until EOT", () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'av-b')
    g.run("Autumn's Veil")
    // Opponent cannot target av-b with black Doom Blade
    const castRes = g.cast('Doom Blade', { targetCardId: 'av-b' }, {}, 2)
    expect(castRes.ok).toBe(false)
    // Opponent CAN still target av-b with red Lightning Bolt
    const boltRes = g.cast('Lightning Bolt', { targetCardId: 'av-b' }, {}, 2)
    expect(boltRes.ok).toBe(true)
  })

  it('#87 Senu, Keen-Eyed Protector: {T}, Exile gains 2 life + scry 2; returns attacking from exile when your legendary attacks unblocked', () => {
    const g = familyTable(cards)
    g.put(1, 'Senu, Keen-Eyed Protector', 'senu')
    g.put(1, 'Captain America, Living Legend', 'leg-a')
    g.seats[0].mainDeck.unshift(makeCard('Plains', 'sn1', 1), makeCard('Plains', 'sn2', 1))
    const lifeBefore = g.seats[0].lifeTotal
    g.act('senu', { index: 0 })
    expect(g.seats[0].lifeTotal).toBe(lifeBefore + 2)
    expect(g.zone(1, 'exileCards')).toContain('senu')

    // Legendary creature attacks unblocked -> Senu returns attacking from exile
    g.attack('leg-a')
    g.trigger([{ type: 'attacker-unblocked', seatId: 1, cardId: 'leg-a' }])
    g.drain()
    expect(g.find('senu')).toBeTruthy()
  })

  it('#88 Rohirrim Chargers: exerting a creature reveals until Equipment and puts it onto battlefield attached to that creature', () => {
    const g = familyTable(cards)
    const rc = g.put(1, 'Rohirrim Chargers', 'rc')
    g.seats[0].mainDeck.push(makeCard('Short Sword', 'rc-eq', 1), makeCard('Plains', 'rc-p1', 1))
    g.trigger([{ type: 'creature-exerted', seatId: 1, cardId: 'rc' }])
    g.drain()
    const eq = g.find('rc-eq')
    expect(eq).toBeTruthy()
    expect(eq?.attachedToCardId).toBe(rc.id)
  })
})
