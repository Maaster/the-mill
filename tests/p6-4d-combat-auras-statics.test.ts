import { beforeAll, describe, expect, it, vi } from 'vitest'

import { defaultRandomInt, setRandomIntForTests } from '../server/engine/random.mjs'
const queuedRandomInts: number[] = []
setRandomIntForTests((...args: any[]) => {
  if (queuedRandomInts.length > 0) return queuedRandomInts.shift()!
  return (defaultRandomInt as any)(...args)
})

import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardSpellDefinition,
  getPlayerStatics,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getStoredCardDefinition } from '../server/card-scripts/generated/index.mjs'
import { getZoneKeywordSummary, getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import {
  advanceCombatStep,
  declareAttacker,
  declareBlocker,
  passPriority,
  resolveCombatDamage,
} from '../server/combat-rules.mjs'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasCreatureSubtype,
  hasKeyword,
  isTargetableCardFrom,
} from '../server/rules-characteristics.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell, playBasicLand } from '../server/rules-engine.mjs'
import { setTransformed } from '../server/faces/transform.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'

const P6_4D_CARDS = [
  'Ballot Broker',
  'Illusion of Choice',
  'The Valeyard',
  'Tivit, Seller of Secrets',
  'Bruna, Light of Alabaster',
  'Curse of Leeches // Leeching Lurker',
  'Retether',
  'Fatal Lore',
  'Jugan, the Rising Star',
  'Yannik, Scavenging Sentinel',
  'The Ur-Dragon',
  'The Ur-Sphinx',
  'Cacophony Unleashed',
  'Veiled Serpent',
  'Codsworth, Handy Helper',
  'Cloudsteel Kirin',
  'Choco, Seeker of Paradise',
  'Canal Courier',
  'Karazikar, the Eye Tyrant',
  'Breena, the Demagogue',
  'O-Kagachi, Vengeful Kami',
  'Frontier Warmonger',
  'Thijarian Witness',
  'Jurin, Leading the Charge',
  'Jin Sakai, Ghost of Tsushima',
  'Portent Tracker',
  'Seifer, Balamb Rival',
  'Hipparion',
  'Aura Barbs',
  'Brutal Hordechief',
  'Captured by the Consulate',
  'March from Velis Vel',
  'Cankerous Thirst',
  'Creeping Dread',
  'Odric, Blood-Cursed',
  'Niv-Mizzet, Guildpact',
  'Eye of Ojer Taq // Apex Observatory',
  'Altar of the Wretched // Wretched Bonemass',
  'Hawkeye, Young Avenger',
  'Meandering Towershell',
  'Arctic Foxes',
  'Zombie Boa',
  'Iron Fist, Hero for Hire',
  'Bill Ferny, Bree Swindler',
  'Hateful Eidolon',
  'Rootwater Shaman',
  'The Blue Spirit',
  "Mangara's Equity",
  'Mistform Ultimus',
  'Bumi, Unleashed',
  'Sheltering Prayers',
  'Firkraag, Cunning Instigator',
  'Lo and Li, Twin Tutors',
  'Earthbind',
  'Varolz, the Scar-Striped',
  "Heliod's Punishment",
  'Nettlevine Blight',
  'Elrond of the White Council',
  'Mindbender Spores',
  'Tomik, Distinguished Advokist',
  'Cairn Wanderer',
  "Seer's Vision",
  'Chaos Dragon',
  'Nowhere to Run',
  'Selective Adaptation',
  'Vision Charm',
  'Rip, Spawn Hunter',
  'Avenger of the Fallen',
  'Zareth San, the Trickster',
  'Suppressor Skyguard',
  'Autumn Willow',
  'Runed Halo',
  "Danitha, Benalia's Hope",
  'Carnage, Crimson Chaos',
  'Gandalf, Westward Voyager',
  "Descendants' Fury",
  "Martyr's Bond",
  'Honest Work',
  'Concerted Effort',
  'Legerdemain',
  'Fugitive Droid',
  'Barbara Wright',
  'Prismari, the Inspiration',
  'Tapestry Warden',
  'Airtight Alibi',
  'Ms. Marvel, Kamala Khan',
  'Littjara Kinseekers',
]

const FIXTURE_CARDS = [
  ...P6_4D_CARDS,
  'Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Command Tower',
  'Snow-Covered Island', 'Snow-Covered Plains', 'Azorius Guildgate', 'Cloudpost',
  'Grizzly Bears', 'Serra Angel', 'Shivan Dragon', 'Hill Giant', 'Savannah Lions',
  'Squire', 'Llanowar Elves', 'Air Elemental', 'Colossal Dreadmaw', 'Ornithopter',
  'Memnite', 'Storm Crow', 'Suntail Hawk', 'Vampire Nighthawk', 'White Knight',
  'Black Knight', 'Wall of Omens', 'Invisible Stalker', 'Triton Shorestalker',
  'Armored Warhorse', 'Bog Wraith', 'Severed Legion', 'Baneslayer Angel',
  'Windreader Sphinx', 'Baleful Strix', 'Watchwolf', 'Goblin Electromancer',
  "Smuggler's Copter", 'Sol Ring', 'Arcane Signet', 'Glorious Anthem',
  'Pacifism', 'Rancor', 'Curse of the Bloody Tome', 'Short Sword', 'Swiftfoot Boots',
  'Bone Saw', 'Lightning Bolt', 'Shock', 'Doom Blade', 'Murder', 'Giant Growth',
  'Opt', 'Divination', 'Counterspell', 'Swords to Plowshares', 'Naturalize',
  'Brainstorm', 'Dark Ritual', 'Lightning Helix', 'Start from Scratch',
  'Environmental Sciences', 'Ayara, First of Locthwain', 'The Eldest Reborn',
  'History of Benalia', 'Invasion of Gobakhan // Lightshield Array',
  'Entropic Battlecruiser', 'Dr. Eggman', 'Gideon Jura',
]

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(FIXTURE_CARDS)
})

function addSeat(game: any, id: number, lifeTotal = 20) {
  const mk = (name: string, cid: string) => ({
    ...structuredClone(cards.get(name)),
    id: cid,
    ownerSeatId: id,
    rotation: 0,
    damageMarked: 0,
    x: 0,
    y: 0,
    enteredTurnNumber: 0,
  })
  const seat = {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal,
    occupied: true,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [1, 2, 3, 4, 5].map((i) => mk('Island', `deck-${id}-${i}`)),
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
  }
  game.seats.push(seat)
  return seat
}

function attachCard(aura: any, hostId: string) {
  aura.attachedToCardId = hostId
}

function attachToPlayer(aura: any, seatId: number) {
  aura.attachedToSeatId = seatId
}

function chars(game: any, card: any) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

function kw(game: any, card: any, keyword: string) {
  return hasKeyword(chars(game, card), keyword)
}

function sub(game: any, card: any, subtype: string) {
  return hasCreatureSubtype(card, subtype, chars(game, card))
}

function syncState(game: any, result: any) {
  if (result?.turnState && result.turnState !== game.state) {
    for (const k of Object.keys(game.state)) delete game.state[k]
    Object.assign(game.state, result.turnState)
  }
  return result
}

function stepTo(game: any, fromStep: string, activeSeatId = 1) {
  game.state.step = fromStep
  game.state.activeSeatId = activeSeatId
  game.state.prioritySeatId = activeSeatId
  game.state.passedPrioritySeatIds = []
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
  expect(adv.ok, adv.error).toBe(true)
  return syncState(game, adv)
}

function enterCombat(game: any, activeSeatId = 1) {
  delete game.state.attackersFinalized
  delete game.state.blockersFinalized
  const res = stepTo(game, 'beginningOfCombat', activeSeatId)
  game.state.attackers = []
  game.state.blockers = []
  return res
}

function atk(game: any, seatId: number, cardId: string, defenderSeatId: number, defenderCardId?: string) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const res: any = declareAttacker(game.seats, game.state, seatId, cardId, defenderSeatId, undefined, undefined, defenderCardId)
  if (res.ok) syncState(game, res)
  return res
}

function blk(game: any, seatId: number, blockerId: string, attackerId: string) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const res: any = declareBlocker(game.seats, game.state, seatId, blockerId, attackerId)
  if (res.ok) syncState(game, res)
  return res
}

function passAll(game: any) {
  for (let i = 0; i < game.seats.length; i += 1) {
    if (game.state.pendingKeywordChoice || game.state.stack.length) break
    const res: any = passPriority(game.seats, game.state, game.state.prioritySeatId, getBattlefieldTriggeredAbilities)
    if (!res.ok) return res
    syncState(game, res)
  }
  return { ok: true }
}

function toBlockers(game: any) {
  const res = passAll(game)
  expect(res.ok, res.error).toBe(true)
  return res
}

function toDamage(game: any) {
  const res = passAll(game)
  expect(res.ok, res.error).toBe(true)
  if (game.state.step === 'combatDamage' && !game.state.pendingKeywordChoice && !game.state.stack.length) {
    const dmg: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
    if (dmg.ok) syncState(game, dmg)
  }
  return res
}

function castAs(game: any, seatId: number, name: string, id: string, targets: any = {}, choices: any = {}, { keepMana = false } = {}) {
  if (!keepMana) {
    for (const color of Object.keys(game.seats[seatId - 1].manaCounters)) game.seats[seatId - 1].manaCounters[color] = 20
  }
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const spell = game.put(seatId, name, id, 'handCards')
  game.state.prioritySeatId = seatId
  return castSpell(game.seats, game.state, seatId, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices) as any
}

describe('P6.4D: Stored definitions and client-cast conformance (all 87 cards)', () => {
  it('has stored definitions and valid client-cast summaries for all 87 P6.4D cards', () => {
    expect(P6_4D_CARDS.length).toBe(87)
    const game = familyTable(cards)
    for (const name of P6_4D_CARDS) {
      const catalogCard = cards.get(name)
      expect(catalogCard, `Missing catalog entry for ${name}`).toBeTruthy()
      const stored = getStoredCardDefinition(catalogCard)
      expect(stored, `Missing stored definition for ${name}`).toBeTruthy()
      const inst = { ...structuredClone(catalogCard), id: `chk-${name}`, ownerSeatId: 1 }
      game.seats[0].handCards = [inst]
      const summary = getZoneSpellSummary(inst, game.seats, game.state, game.seats[0], 'hand')
      expect(summary, `No spell summary for ${name}`).toBeTruthy()
      const kwSummary = getZoneKeywordSummary(inst, game.seats, game.state, game.seats[0], 'hand')
      expect(kwSummary).toBeDefined()
      const acts = getCardActivatedAbilities(inst, game.seats, game.state)
      expect(Array.isArray(acts)).toBe(true)
    }
    // Check pairedTargetRequirements (Cankerous Thirst) and askTargetGroups (Legerdemain)
    const bear1 = game.put(1, 'Grizzly Bears', 'chk-b1')
    const bear2 = game.put(2, 'Grizzly Bears', 'chk-b2')
    expect(bear1 && bear2).toBeTruthy()
    const ctInst = { ...structuredClone(cards.get('Cankerous Thirst')), id: 'chk-multi-ct', ownerSeatId: 1 }
    game.seats[0].handCards = [ctInst]
    const ctSummary: any = getZoneSpellSummary(ctInst, game.seats, game.state, game.seats[0], 'hand')
    expect(ctSummary?.pairedTargetRequirements?.length).toBe(2)
    const legInst = { ...structuredClone(cards.get('Legerdemain')), id: 'chk-multi-leg', ownerSeatId: 1 }
    game.seats[0].handCards = [legInst]
    const legSummary: any = getZoneSpellSummary(legInst, game.seats, game.state, game.seats[0], 'hand')
    expect(legSummary?.targetGroups, 'Legerdemain should set targetGroups').toBe(true)
    // Check Barbara Wright grants readAhead on getZoneSpellSummary for a Saga in hand
    game.put(1, 'Barbara Wright', 'chk-barbara')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const saga = { ...structuredClone(cards.get('The Eldest Reborn')), id: 'chk-saga', ownerSeatId: 1 }
    game.seats[0].handCards = [saga]
    const sagaSummary: any = getZoneSpellSummary(saga, game.seats, game.state, game.seats[0], 'hand')
    expect(sagaSummary?.readAhead).toBe(true)
  })
})

describe('P6.4D Cluster 1: Voting, Villainous Choice & Modal/Opponent-Chooses (#1-#4, #8, #58)', () => {
  it('#1 Ballot Broker, #2 Illusion of Choice, #4 Tivit, Seller of Secrets: extra vote & choose-all-votes', () => {
    const game = familyTable(cards)
    game.put(1, 'Ballot Broker', 'broker')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Tivit enters: seat 1 has Tivit (+1) AND Ballot Broker (+1) => 3 votes total; seat 2 has 1 vote.
    game.enter('Tivit, Seller of Secrets', 'tivit', 1)
    // Answers: seat 1 votes evidence, bribery, evidence; seat 2 votes bribery
    game.drain(['evidence', 'bribery', 'evidence', 'bribery'])
    expect(game.tokens(1, 'Clue').length).toBe(2)
    expect(game.tokens(1, 'Treasure').length).toBe(2)

    // Illusion of Choice: seat 1 casts it, draws a card, and chooses seat 2's vote on next Tivit trigger!
    const handBefore = game.seats[0].handCards.length
    game.run('Illusion of Choice')
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Trigger Tivit again via combat damage; verify pending choice chooser for ALL votes is seat 1!
    game.trigger([{ type: 'damage-dealt', combat: true, combatDamage: true, sourceCardId: 'tivit', sourceSeatId: 1, targetSeatId: 2, amount: 6 }])
    const choosers: number[] = []
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      if (game.state.pendingKeywordChoice) {
        choosers.push(game.state.pendingKeywordChoice.chooserSeatId)
        game.answer(game.state.pendingKeywordChoice.chooserSeatId, { value: 'evidence' })
      } else {
        game.resolve()
      }
    }
    expect(choosers.length).toBe(4)
    expect(choosers.every((s) => s === 1)).toBe(true)
    expect(game.tokens(1, 'Clue').length).toBe(6)
  })

  it('#3 The Valeyard: opponent faces villainous choice an additional time + extra vote', () => {
    const game = familyTable(cards)
    game.put(1, 'The Valeyard', 'valeyard')
    game.put(1, 'Dr. Eggman', 'eggman')
    game.put(2, 'Plains', 'p2-h1', 'handCards')
    game.put(2, 'Plains', 'p2-h2', 'handCards')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Trigger Dr. Eggman end step: seat 2 must face villainous choice TWICE!
    game.state.step = 'postcombatMain'
    game.state.activeSeatId = 1
    const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(adv.ok, adv.error).toBe(true)
    // Seat 2 chooses 'discard' both times -> discards 2 cards
    game.drain(['discard', 'p2-h1', 'discard', 'p2-h2'])
    expect(game.zone(2, 'graveyardCards')).toContain('p2-h1')
    expect(game.zone(2, 'graveyardCards')).toContain('p2-h2')
  })

  it('#8 Fatal Lore: opponent chooses mode 1 (you draw 3) or mode 2 (destroy up to 2, cant regen, opponent draws up to 3)', () => {
    const game1 = familyTable(cards)
    const h0 = game1.seats[0].handCards.length
    game1.run('Fatal Lore', {}, { modeIndexes: [0], modeChooserSeatId: 2 })
    expect(game1.seats[0].handCards.length).toBe(h0 + 3)

    const game2 = familyTable(cards)
    const b1 = game2.put(2, 'Grizzly Bears', 'p2-b1')
    const b2 = game2.put(2, 'Hill Giant', 'p2-b2')
    const oppHandBefore = game2.seats[1].handCards.length
    game2.run('Fatal Lore', {}, { modeIndexes: [1], modeChooserSeatId: 2, modeTargets: { 1: { targetCardIds: [b1.id, b2.id] } } }, ['2'])
    expect(game2.find(b1.id)).toBeUndefined()
    expect(game2.find(b2.id)).toBeUndefined()
    expect(game2.seats[1].handCards.length).toBe(oppHandBefore + 2)
  })

  it('#58 Elrond of the White Council: fellowship steals creature with cant-attack-owner; aid puts +1/+1 counters', () => {
    const game = familyTable(cards)
    addSeat(game, 3)
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    const myBear = game.put(1, 'Grizzly Bears', 'my-bear')
    game.enter('Elrond of the White Council', 'elrond', 1)
    // Seat 1 votes aid, Seat 2 votes fellowship (chooses opp-bear), Seat 3 votes aid
    game.drain(['aid', 'fellowship', 'aid', oppBear.id])
    // Seat 1 now controls opp-bear, and my-bear + elrond + opp-bear each got 2 +1/+1 counters!
    expect(game.seatOf(oppBear.id)).toBe(1)
    expect(getCounterAmount(myBear, '+1/+1')).toBe(2)
    expect(getCounterAmount(oppBear, '+1/+1')).toBe(2)
    // Cant attack its owner (seat 2), CAN attack seat 3!
    oppBear.enteredTurnNumber = 0
    game.state.cardsEnteredOrChangedControlThisTurn = []
    game.state.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId = {}
    enterCombat(game, 1)
    const badAtk: any = atk(game, 1, oppBear.id, 2 )
    expect(badAtk.ok).toBe(false)
    const okAtk: any = atk(game, 1, oppBear.id, 3 )
    expect(okAtk.ok, okAtk.error).toBe(true)
  })
})

describe('P6.4D Cluster 2: Auras, Equipment, Attachment & Enchant-Creature Flash (#5-#7, #15-#16, #29, #31, #45-#46, #54, #56-#57, #73, #78, #85)', () => {
  it('#5 Bruna, Light of Alabaster: attaches Auras from battlefield, hand, and graveyard when attacking', () => {
    const game = familyTable(cards)
    const bruna = game.put(1, 'Bruna, Light of Alabaster', 'bruna')
    const bear = game.put(2, 'Grizzly Bears', 'bear')
    const bfAura = game.put(2, 'Pacifism', 'bf-pac')
    attachCard(bfAura, bear.id)
    const handAura = game.put(1, 'Rancor', 'hand-rancor', 'handCards')
    const gyAura = game.put(1, 'Airtight Alibi', 'gy-alibi', 'graveyardCards')
    const curseGy = game.put(1, 'Curse of the Bloody Tome', 'gy-curse', 'graveyardCards')
    bruna.enteredTurnNumber = 0
    enterCombat(game, 1)
    const atkRes: any = atk(game, 1, bruna.id, 2 )
    expect(atkRes.ok, atkRes.error).toBe(true)
    toBlockers(game)
    // Choose battlefield Aura, then hand/graveyard Auras (curse is excluded since it enchants player)
    game.drain([[bfAura.id], [handAura.id, gyAura.id]])
    expect(bfAura.attachedToCardId).toBe(bruna.id)
    expect(game.find(handAura.id)?.attachedToCardId).toBe(bruna.id)
    expect(game.find(gyAura.id)?.attachedToCardId).toBe(bruna.id)
    expect(game.zone(1, 'graveyardCards')).toContain(curseGy.id)
  })

  it('#6 Curse of Leeches // Leeching Lurker: drains enchanted player on upkeep & attaches to player when transforming back', () => {
    const game = familyTable(cards)
    const curse = game.put(1, 'Curse of Leeches // Leeching Lurker', 'curse')
    attachToPlayer(curse, 2)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Enchanted player's upkeep drains 1
    stepTo(game, 'untap', 2)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(21)

    // Transform to Leeching Lurker (back face, unattached creature), then transform back -> attaches to chosen player!
    setTransformed(curse, true)
    expect(curse.isTransformed).toBe(true)
    curse.attachedToSeatId = undefined
    setTransformed(curse, false)
    expect(curse.isTransformed).toBe(false)
    game.trigger([{ type: 'permanent-transformed', cardId: curse.id, seatId: 1 }])
    game.drain(['2'])
    expect(curse.attachedToSeatId).toBe(2)
  })

  it('#7 Retether: returns creature-enchanting Auras from graveyard and leaves player Auras behind', () => {
    const game = familyTable(cards)
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    game.put(2, 'Hill Giant', 'giant')
    const rancor = game.put(1, 'Rancor', 'gy-rancor', 'graveyardCards')
    const curse = game.put(1, 'Curse of the Bloody Tome', 'gy-curse', 'graveyardCards')
    game.run('Retether', {}, {}, [bear.id])
    expect(game.find(rancor.id)?.attachedToCardId).toBe(bear.id)
    expect(game.zone(1, 'graveyardCards')).toContain(curse.id)
  })

  it('#15 Codsworth, Handy Helper: grants Ward {2} to commanders, adds Aura/Equipment mana, and attaches Aura/Equipment', () => {
    const game = familyTable(cards)
    const codsworth = game.put(1, 'Codsworth, Handy Helper', 'codsworth')
    const cmdr = game.put(1, 'Grizzly Bears', 'cmdr')
    cmdr.isCommander = true
    const nonCmdr = game.put(1, 'Savannah Lions', 'non-cmdr')
    expect(chars(game, cmdr).grantedWardAmounts).toContain(2)
    expect(chars(game, nonCmdr).grantedWardAmounts ?? []).not.toContain(2)
    // Ability 0: restricted {W}{W} mana ability
    codsworth.enteredTurnNumber = 0
    game.act(codsworth.id, { index: 0 })
    expect(game.seats[0].restrictedManaCounters?.['any-of:subtype-spell:aura|subtype-spell:equipment']?.white).toBe(2)
    // Ability 1: attach Equipment to creature you control
    codsworth.rotation = 0
    const sword = game.put(1, 'Short Sword', 'sword')
    const actAttach: any = activateLandAbility(
      game.seats, game.state, 1, codsworth.id, 1,
      ...Array.from({ length: 25 }, () => undefined),
      [{ cardId: sword.id }, { cardId: cmdr.id }],
      true,
    )
    expect(actAttach.ok, actAttach.error).toBe(true)
    game.drain()
    expect(sword.attachedToCardId).toBe(cmdr.id)
  })

  it('#16 Cloudsteel Kirin: equipped creature gets flying, controller cant lose, opponents cant win', () => {
    const game = familyTable(cards)
    const kirin = game.put(1, 'Cloudsteel Kirin', 'kirin')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    // Unattached: no cantLoseGame
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(getPlayerStatics(game.seats, game.state, 1).cantLoseGame).toBeFalsy()
    // Attached: bear has flying, seat 1 cantLoseGame, seat 2 cantWinGame
    attachCard(kirin, bear.id)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(kw(game, bear, 'Flying')).toBe(true)
    expect(getPlayerStatics(game.seats, game.state, 1).cantLoseGame).toBe(true)
    expect(getPlayerStatics(game.seats, game.state, 2).cantWinGame).toBe(true)
  })

  it('#29 Aura Barbs: each enchantment deals 2 to controller, then each creature-attached Aura deals 2 to enchanted creature', () => {
    const game = familyTable(cards)
    game.put(1, 'Glorious Anthem', 'anthem')
    const bear = game.put(2, 'Serra Angel', 'angel')
    const pac = game.put(2, 'Pacifism', 'pac')
    attachCard(pac, bear.id)
    game.run('Aura Barbs')
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(bear.damageMarked).toBe(2)
  })

  it('#31 Captured by the Consulate: enchanted creature cant attack and redirects opponent single-target spell', () => {
    const game = familyTable(cards)
    const opp1 = game.put(2, 'Grizzly Bears', 'opp1')
    const opp2 = game.put(2, 'Hill Giant', 'opp2')
    const cap = game.put(1, 'Captured by the Consulate', 'cap')
    attachCard(cap, opp1.id)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Cant attack
    enterCombat(game, 2)
    const atkRes: any = atk(game, 2, opp1.id, 1 )
    expect(atkRes.ok).toBe(false)
    // Opponent casts Giant Growth targeting opp2 -> Captured triggers and redirects to opp1!
    game.state.step = 'precombatMain'
    game.state.activeSeatId = 2
    const res = castAs(game, 2, 'Giant Growth', 'gg', { targetCardId: opp2.id })
    expect(res.ok, res.error).toBe(true)
    game.trigger(res.events ?? [])
    game.drain()
    expect(chars(game, opp1).power).toBe(5)
    expect(chars(game, opp2).power).toBe(3)
  })

  it('#45 Hateful Eidolon: draws 1 card per Aura YOU controlled on dying enchanted creature', () => {
    const game = familyTable(cards)
    game.put(1, 'Hateful Eidolon', 'eidolon')
    const bear = game.put(2, 'Grizzly Bears', 'bear')
    const myAura1 = game.put(1, 'Pacifism', 'a1')
    const myAura2 = game.put(1, 'Airtight Alibi', 'a2')
    const oppAura = game.put(2, 'Rancor', 'a3')
    attachCard(myAura1, bear.id)
    attachCard(myAura2, bear.id)
    attachCard(oppAura, bear.id)
    const handBefore = game.seats[0].handCards.length
    game.kill(bear.id)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it('#46 Rootwater Shaman: grants flash to enchant-creature Auras but not enchant-player Auras', () => {
    const game = familyTable(cards)
    game.put(1, 'Rootwater Shaman', 'shaman')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const bear = game.put(2, 'Grizzly Bears', 'bear')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 1
    game.state.step = 'declareAttackers'
    const okRes = castAs(game, 1, 'Pacifism', 'pac', { targetCardId: bear.id })
    expect(okRes.ok, okRes.error).toBe(true)
    const badRes = castAs(game, 1, 'Curse of the Bloody Tome', 'curse', { targetSeatId: 2 })
    expect(badRes.ok).toBe(false)
  })

  it('#54 Earthbind: deals 2 damage and removes flying when entering on flyer; does nothing on non-flyer', () => {
    const game = familyTable(cards)
    const angel = game.put(2, 'Serra Angel', 'angel')
    const bear = game.put(2, 'Grizzly Bears', 'bear')
    const r1 = castAs(game, 1, 'Earthbind', 'eb-1', { targetCardId: angel.id })
    expect(r1.ok, r1.error).toBe(true)
    game.trigger(r1.events ?? [])
    game.drain()
    expect(angel.damageMarked).toBe(2)
    expect(kw(game, angel, 'Flying')).toBe(false)

    const r2 = castAs(game, 1, 'Earthbind', 'eb-2', { targetCardId: bear.id })
    expect(r2.ok, r2.error).toBe(true)
    game.trigger(r2.events ?? [])
    game.drain()
    expect(bear.damageMarked).toBe(0)
  })

  it("#56 Heliod's Punishment: enters with 4 task counters, pacifies & removes abilities, {T} removes counter and destroys at 0", () => {
    const game = familyTable(cards)
    const angel = game.put(2, 'Serra Angel', 'angel')
    game.run("Heliod's Punishment", { targetCardId: angel.id })
    const hp = game.seats[0].battlefieldCards.find((c: any) => c.name === "Heliod's Punishment")
    expect(getCounterAmount(hp, 'task')).toBe(4)
    expect(kw(game, angel, 'Flying')).toBe(false)
    // Activate granted {T} ability 4 times on angel (owned by seat 2)
    for (let i = 0; i < 4; i += 1) {
      angel.rotation = 0
      game.state.prioritySeatId = 2
      const acts = getCardActivatedAbilities(angel, game.seats, game.state)
      expect(acts.length).toBeGreaterThanOrEqual(1)
      game.act(angel.id, { seatId: 2, index: 0 })
    }
    expect(game.find(hp.id)).toBeUndefined()
    expect(kw(game, angel, 'Flying')).toBe(true)
  })

  it('#57 Nettlevine Blight: sacrifices enchanted permanent at controller end step and re-attaches to another creature or land', () => {
    const game = familyTable(cards)
    const bear = game.put(2, 'Grizzly Bears', 'bear')
    const land = game.put(2, 'Plains', 'land')
    const blight = game.put(1, 'Nettlevine Blight', 'blight')
    attachCard(blight, bear.id)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    stepTo(game, 'postcombatMain', 2)
    game.drain()
    expect(game.find(bear.id)).toBeUndefined()
    expect(blight.attachedToCardId).toBe(land.id)
  })

  it("#73 Danitha, Benalia's Hope: ETB puts Aura or Equipment from hand or graveyard attached to Danitha", () => {
    const game = familyTable(cards)
    const sword = game.put(1, 'Short Sword', 'gy-sword', 'graveyardCards')
    game.enter("Danitha, Benalia's Hope", 'danitha', 1)
    game.drain([sword.id])
    expect(game.find(sword.id)?.attachedToCardId).toBe('danitha')
  })

  it('#78 Honest Work: taps & removes counters, turns creature into 1/1 Humble Merchant Citizen with {T}: Add {C}', () => {
    const game = familyTable(cards)
    const angel = game.put(2, 'Serra Angel', 'angel')
    adjustPermanentCounter(angel, '+1/+1', 2)
    game.run('Honest Work', { targetCardId: angel.id })
    expect(angel.rotation).toBe(90)
    expect(getCounterAmount(angel, '+1/+1')).toBe(0)
    const ch = chars(game, angel)
    expect(ch.name).toBe('Humble Merchant')
    expect(ch.power).toBe(1)
    expect(ch.toughness).toBe(1)
    expect(sub(game, angel, 'Citizen')).toBe(true)
    expect(sub(game, angel, 'Angel')).toBe(false)
    expect(kw(game, angel, 'Flying')).toBe(false)
    // Tap for {C}
    angel.rotation = 0
    game.state.prioritySeatId = 2
    const beforeC = game.seats[1].manaCounters.colorless
    game.act(angel.id, { seatId: 2, index: 0 })
    expect(game.seats[1].manaCounters.colorless).toBe(beforeC + 1)
  })

  it('#85 Airtight Alibi: untaps, grants hexproof EOT, removes suspected, gives +2/+2 and prevents becoming suspected', () => {
    const game = familyTable(cards)
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    bear.rotation = 90
    game.state.continuousEffects.push({
      id: 'sus-1',
      designation: 'suspected',
      targetCardId: bear.id,
      duration: 'permanent',
      layer: 'ability',
      operation: { type: 'addKeyword', keyword: 'Menace' },
    })
    game.run('Airtight Alibi', { targetCardId: bear.id })
    expect(bear.rotation).toBe(0)
    expect((game.state.continuousEffects ?? []).some((e: any) => e.designation === 'suspected' && e.targetCardId === bear.id)).toBe(false)
    expect(kw(game, bear, 'Hexproof')).toBe(true)
    expect(chars(game, bear).power).toBe(4)
    expect(chars(game, bear).cantBecomeSuspected).toBe(true)
  })
})

describe('P6.4D Cluster 3: Divided Counters/Damage & Power-Up / Exile-Until-Leaves (#9-#10, #43)', () => {
  it('#9 Jugan, the Rising Star: distributes five +1/+1 counters among target creatures when it dies', () => {
    const game = familyTable(cards)
    const jugan = game.put(1, 'Jugan, the Rising Star', 'jugan')
    const b1 = game.put(1, 'Grizzly Bears', 'b1')
    const b2 = game.put(1, 'Hill Giant', 'b2')
    game.kill(jugan.id)
    // Choose targets (b1, b2), distribute (3 on b1, 2 on b2), then answer 'yes' to may
    const choice = game.state.pendingKeywordChoice
    expect(choice).toBeTruthy()
    game.answer(1, { cardIds: [b1.id, b2.id] })
    game.answer(1, { value: '3,2' })
    game.drain(['yes'])
    expect(getCounterAmount(b1, '+1/+1')).toBe(3)
    expect(getCounterAmount(b2, '+1/+1')).toBe(2)
  })

  it('#10 Yannik, Scavenging Sentinel: exiles another creature until Yannik leaves and distributes X +1/+1 counters', () => {
    const game = familyTable(cards)
    const giant = game.put(1, 'Hill Giant', 'giant') // power 3
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    game.enter('Yannik, Scavenging Sentinel', 'yannik', 1)
    // Partner with Nikara targets seat 1 ('1'), then Yannik exiles giant, then reflexive trigger distributes 3 onto bear, then decline Partner search ('no')
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const pending = game.state.pendingKeywordChoice
      if (pending) {
        const d = pending.decision ?? {}
        if (d.type === 'chooseOption' && (d.prompt ?? '').includes('target player')) {
          game.answer(pending.chooserSeatId, { value: '1' })
        } else if (d.type === 'yesNo') {
          game.answer(pending.chooserSeatId, { value: 'no', accepted: false })
        } else if (d.type === 'chooseObjects' && (d.options ?? []).some((o: any) => o.id === giant.id)) {
          game.answer(pending.chooserSeatId, { cardIds: [giant.id] })
        } else if (d.type === 'chooseObjects') {
          game.answer(pending.chooserSeatId, { cardIds: [bear.id] })
        } else if (d.type === 'distribute' || d.type === 'divideAmount') {
          game.answer(pending.chooserSeatId, { distribution: { [`card:${bear.id}`]: 3 } })
        } else if (d.type === 'chooseOption' && (d.options ?? []).some((o: any) => o.value === giant.id)) {
          game.answer(pending.chooserSeatId, { value: giant.id })
        } else {
          game.answer(pending.chooserSeatId, { distribution: { [`card:${bear.id}`]: 3 } })
        }
      } else {
        game.resolve()
      }
    }
    expect(game.zone(1, 'exileCards')).toContain(giant.id)
    expect(getCounterAmount(bear, '+1/+1')).toBe(3)
    // Kill Yannik -> giant returns!
    game.kill('yannik')
    game.drain()
    expect(game.find(giant.id)).toBeTruthy()
  })

  it('#43 Iron Fist, Hero for Hire: power-up costs less on entry turn, divides 5 among up to 5 targets (including 0), adds 5 counters', () => {
    const game = familyTable(cards)
    const iron = game.put(1, 'Iron Fist, Hero for Hire', 'iron')
    iron.enteredTurnNumber = game.state.turnNumber
    const b1 = game.put(2, 'Serra Angel', 'b1')
    // Activate power-up with 0 targets (divideAmongUpTo: true) -> still gets five +1/+1 counters!
    const res0: any = activateKeywordAbility(
      game.seats, game.state, 1, iron.id, 'powerUp', undefined, getBattlefieldTriggeredAbilities,
      [], undefined, [], undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [{ targets: [] }],
    )
    expect(res0.ok, res0.error).toBe(true)
    game.drain()
    expect(getCounterAmount(iron, '+1/+1')).toBe(5)
    // Once-only: second activation fails
    const resAgain: any = activateKeywordAbility(
      game.seats, game.state, 1, iron.id, 'powerUp', undefined, getBattlefieldTriggeredAbilities,
      [], undefined, [], undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [{ targets: [{ cardId: b1.id, amount: 5 }] }],
    )
    expect(resAgain.ok).toBe(false)

    // Fresh Iron Fist (in fresh table to avoid legend rule) divides 3 to b1 and 2 to seat 2
    const game2 = familyTable(cards)
    const iron2 = game2.put(1, 'Iron Fist, Hero for Hire', 'iron2')
    iron2.enteredTurnNumber = game2.state.turnNumber
    const b2 = game2.put(2, 'Serra Angel', 'b2')
    const res2: any = activateKeywordAbility(
      game2.seats, game2.state, 1, iron2.id, 'powerUp', undefined, getBattlefieldTriggeredAbilities,
      [], undefined, [], undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [{ targets: [{ cardId: b2.id, amount: 3 }, { seatId: 2, amount: 2 }] }],
    )
    expect(res2.ok, res2.error).toBe(true)
    game2.drain()
    expect(b2.damageMarked).toBe(3)
    expect(game2.seats[1].lifeTotal).toBe(18)
    expect(getCounterAmount(iron2, '+1/+1')).toBe(5)
  })
})

describe('P6.4D Cluster 4: Eminence, Attack-Batch, Extra Combat & Combat Triggers (#11-#12, #17-#25, #27, #30, #40, #44, #50, #52, #63, #68, #70, #76)', () => {
  it('#11 The Ur-Dragon: Eminence command-zone cost reduction + Dragon attack batch draws & drops permanent', () => {
    const game = familyTable(cards)
    const ur = { ...structuredClone(cards.get('The Ur-Dragon')), id: 'ur-cmd', ownerSeatId: 1, isCommander: true }
    game.seats[0].commandZoneCards = [ur]
    // Shivan Dragon costs {4}{R}{R}; with Eminence in command zone it costs {3}{R}{R}!
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 5, green: 0, colorless: 0 }
    const castRes = castAs(game, 1, 'Shivan Dragon', 'shivan-1', {}, {}, { keepMana: true })
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()

    // Now put The Ur-Dragon on battlefield too and attack with 2 Dragons
    const urBf = game.put(1, 'The Ur-Dragon', 'ur-bf')
    const d1 = game.put(1, 'Shivan Dragon', 'd1')
    const drop = game.put(1, 'Sol Ring', 'hand-ring', 'handCards')
    const handBefore = game.seats[0].handCards.length
    urBf.enteredTurnNumber = 0
    d1.enteredTurnNumber = 0
    enterCombat(game, 1)
    const a1: any = atk(game, 1, urBf.id, 2 )
    const a2: any = atk(game, 1, d1.id, 2 )
    expect(a1.ok && a2.ok).toBe(true)
    toBlockers(game)
    // Choose Sol Ring from hand to put onto battlefield
    game.drain([drop.id])
    expect(game.find(drop.id)).toBeTruthy()
    // Drew 2 cards (net +1 since drop moved to battlefield)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#12 The Ur-Sphinx: Eminence Sphinx cost reduction + Sphinx attack batch mills and offers free cast', () => {
    const game = familyTable(cards)
    const urS = { ...structuredClone(cards.get('The Ur-Sphinx')), id: 'urs-cmd', ownerSeatId: 1, isCommander: true }
    game.seats[0].commandZoneCards = [urS]
    // Windreader Sphinx costs {5}{U}{U}; with Eminence it costs {4}{U}{U} (6 blue)
    game.seats[0].manaCounters = { white: 0, blue: 6, black: 0, red: 0, green: 0, colorless: 0 }
    const castRes = castAs(game, 1, 'Windreader Sphinx', 'ws-1', {}, {}, { keepMana: true })
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()

    const sphinx = game.put(1, 'The Ur-Sphinx', 'urs-bf')
    sphinx.enteredTurnNumber = 0
    // Put Lightning Bolt on top of seat 2's library
    const bolt = { ...structuredClone(cards.get('Lightning Bolt')), id: 'opp-bolt', ownerSeatId: 2 }
    game.seats[1].mainDeck.push(bolt)
    enterCombat(game, 1)
    const a1: any = atk(game, 1, sphinx.id, 2 )
    expect(a1.ok, a1.error).toBe(true)
    toBlockers(game)
    // Decline seat 1's milled Island (if offered), cast seat 2's milled Lightning Bolt free at seat 2!
    for (let guard = 0; guard < 20 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const ch = game.state.pendingKeywordChoice
      if (ch) {
        const d = ch.decision ?? {}
        if (d.type === 'castOffer') {
          const boltOpt = (d.options ?? []).find((o: any) => o.id === 'opp-bolt')
          if (boltOpt) {
            game.state.prioritySeatId = 1
            const res: any = castSpell(game.seats, game.state, 1, 'opp-bolt', getCardSpellDefinition(bolt), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
            expect(res.ok, res.error).toBe(true)
          } else {
            game.answer(ch.chooserSeatId, { value: 'decline' })
          }
        } else if (d.type === 'yesNo') {
          game.answer(ch.chooserSeatId, { value: 'no', accepted: false })
        } else {
          const opts = d.options ?? ch.options ?? []
          game.answer(ch.chooserSeatId, { value: opts.find((o: any) => o.value === 'decline' || o.value === 'none')?.value ?? opts[0]?.value })
        }
      } else {
        game.resolve()
      }
    }
    expect(game.seats[0].graveyardCards.length).toBeGreaterThanOrEqual(1)
    expect(game.seats[1].graveyardCards.some((c: any) => c.id === 'opp-bolt')).toBe(true)
  })

  it('#17 Choco, Seeker of Paradise: Bird attack dig + Landfall +1/+0', () => {
    const game = familyTable(cards)
    const choco = game.put(1, 'Choco, Seeker of Paradise', 'choco')
    const crow = game.put(1, 'Storm Crow', 'crow')
    // Top 2 of deck: Plains (top) and Grizzly Bears (second)
    game.seats[0].mainDeck = [
      { ...structuredClone(cards.get('Island')), id: 'bot-i', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Grizzly Bears')), id: 'top-bear', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Plains')), id: 'top-plains', ownerSeatId: 1 },
    ]
    choco.enteredTurnNumber = 0
    crow.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, choco.id, 2 )
    atk(game, 1, crow.id, 2 )
    toBlockers(game)
    // Put top-bear in hand, top-plains onto battlefield tapped -> also triggers Landfall!
    const chocoAnswers: any[] = ['top-bear', ['top-plains']]
    for (let guard = 0; guard < 30 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const pending = game.state.pendingKeywordChoice
      if (pending) {
        const next = chocoAnswers.shift()
        const payload = Array.isArray(next) ? { cardIds: next } : { value: next }
        const ans: any = game.answer(pending.chooserSeatId, payload)
        if (ans?.events?.length) game.trigger(ans.events)
      } else {
        game.resolve()
      }
    }
    expect(game.zone(1, 'handCards')).toContain('top-bear')
    const plains = game.find('top-plains')
    expect(plains).toBeTruthy()
    expect(plains.rotation).toBe(90)
    expect(chars(game, choco).power).toBe(4) // 3 base + 1 landfall
  })

  it('#18 Canal Courier: ETB monarch + unblockable when attacking different player from another attacker', () => {
    const game = familyTable(cards)
    addSeat(game, 3)
    const courier = game.enter('Canal Courier', 'courier', 1)
    game.drain()
    expect(game.state.monarchSeatId).toBe(1)

    const bear = game.put(1, 'Grizzly Bears', 'bear')
    courier.enteredTurnNumber = 0
    courier.controlledSinceTurnNumber = 0
    bear.enteredTurnNumber = 0
    bear.controlledSinceTurnNumber = 0
    game.state.turnNumber += 1
    enterCombat(game, 1)
    const a1 = atk(game, 1, courier.id, 2)
    expect(a1.ok, a1.error).toBe(true)
    const a2 = atk(game, 1, bear.id, 3)
    expect(a2.ok, a2.error).toBe(true)
    toBlockers(game)
    game.drain()
    expect(kw(game, courier, "Can't be blocked")).toBe(true)
  })

  it('#19 Karazikar, the Eye Tyrant: you attack player taps & goads; opponent attacks opponent draws & loses 1 life', () => {
    const game = familyTable(cards)
    addSeat(game, 3)
    const kara = game.put(1, 'Karazikar, the Eye Tyrant', 'kara')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    kara.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, kara.id, 2 )
    toBlockers(game)
    // Choose opp-bear to tap and goad
    game.drain([oppBear.id])
    expect(oppBear.rotation).toBe(90)

    // Seat 2 attacks Seat 3 -> Seat 1 and Seat 2 each draw 1 and lose 1 life!
    const h1 = game.seats[0].handCards.length
    const h2 = game.seats[1].handCards.length
    oppBear.rotation = 0
    oppBear.enteredTurnNumber = 0
    enterCombat(game, 2)
    atk(game, 2, oppBear.id, 3 )
    toBlockers(game)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(h1 + 1)
    expect(game.seats[1].handCards.length).toBe(h2 + 1)
    expect(game.seats[0].lifeTotal).toBe(19)
    expect(game.seats[1].lifeTotal).toBe(19)
  })

  it('#20 Breena, the Demagogue: triggers only when attacked opponent has more life than another opponent', () => {
    const game = familyTable(cards)
    addSeat(game, 3, 15) // Seat 2 has 20, Seat 3 has 15
    const breena = game.put(1, 'Breena, the Demagogue', 'breena')
    game.put(1, 'Grizzly Bears', 'my-bear')
    breena.enteredTurnNumber = 0
    const hBefore = game.seats[0].handCards.length
    enterCombat(game, 1)
    expect(atk(game, 1, breena.id, 2).ok).toBe(true)
    toBlockers(game)
    game.drain([[breena.id]])
    expect(game.seats[0].handCards.length).toBe(hBefore + 1)
    expect(getCounterAmount(breena, '+1/+1')).toBe(2)

    // Negative: attacking Seat 3 (15 life < 20) does NOT trigger!
    const h2 = game.seats[0].handCards.length
    breena.rotation = 0
    enterCombat(game, 1)
    atk(game, 1, breena.id, 3 )
    toBlockers(game)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(h2)
    expect(getCounterAmount(breena, '+1/+1')).toBe(2)
  })

  it('#21 O-Kagachi, Vengeful Kami: exiles nonland permanent only if damaged player attacked you during their last turn', () => {
    const game = familyTable(cards)
    const okagachi = game.put(1, 'O-Kagachi, Vengeful Kami', 'okagachi')
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
    // Negative: seat 2 did NOT attack seat 1 last turn
    game.trigger([{ type: 'damage-dealt', combat: true, combatDamage: true, sourceCardId: okagachi.id, sourceSeatId: 1, targetSeatId: 2, amount: 6 }])
    game.drain()
    expect(game.find(oppRing.id)).toBeTruthy()

    // Now simulate seat 2 attacking seat 1 during seat 2's turn!
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.enteredTurnNumber = 0
    enterCombat(game, 2)
    atk(game, 2, oppBear.id, 1 )
    toBlockers(game)
    // End Seat 2's turn so attacked-this-turn rotates into attacked-last-turn!
    stepTo(game, 'cleanup', 2)
    // Now on seat 1's turn, trigger O-Kagachi combat damage to seat 2
    game.state.activeSeatId = 1
    game.trigger([{ type: 'damage-dealt', combat: true, combatDamage: true, sourceCardId: okagachi.id, sourceSeatId: 1, targetSeatId: 2, amount: 6 }])
    game.drain([oppRing.id])
    expect(game.zone(2, 'exileCards')).toContain(oppRing.id)
  })

  it('#22 Frontier Warmonger: creatures attacking opponent or their planeswalker gain menace EOT', () => {
    const game = familyTable(cards)
    game.put(1, 'Frontier Warmonger', 'warmonger')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    const pw = game.put(2, 'Gideon Jura', 'gideon')
    bear.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, bear.id, 2, pw.id )
    toBlockers(game)
    game.drain()
    expect(kw(game, bear, 'Menace')).toBe(true)
  })

  it('#23 Thijarian Witness: exiles & investigates when another creature dies attacking alone; ignores non-alone deaths', () => {
    const game = familyTable(cards)
    game.put(1, 'Thijarian Witness', 'witness')
    const bear = game.put(2, 'Grizzly Bears', 'bear')
    // Negative: dying in main phase does not trigger
    game.kill(bear.id)
    game.drain()
    expect(game.tokens(1, 'Clue').length).toBe(0)

    // Positive: attacking alone and dying -> exiled + Clue!
    const giant = game.put(2, 'Hill Giant', 'giant')
    giant.enteredTurnNumber = 0
    enterCombat(game, 2)
    atk(game, 2, giant.id, 1 )
    toBlockers(game)
    game.kill(giant.id)
    game.drain()
    expect(game.zone(2, 'exileCards')).toContain(giant.id)
    expect(game.tokens(1, 'Clue').length).toBe(1)
  })

  it('#24 Jurin, Leading the Charge: must be blocked + buffs attacking creatures by defending player creature count', () => {
    const game = familyTable(cards)
    const jurin = game.put(1, 'Jurin, Leading the Charge', 'jurin')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    game.put(2, 'Squire', 'o1')
    game.put(2, 'Squire', 'o2')
    game.put(2, 'Squire', 'o3')
    expect(kw(game, jurin, 'Must be blocked if able')).toBe(true)
    jurin.enteredTurnNumber = 0
    bear.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, jurin.id, 2 )
    atk(game, 1, bear.id, 2 )
    toBlockers(game)
    game.drain()
    expect(chars(game, bear).power).toBe(5) // 2 + 3
    expect(chars(game, jurin).power).toBe(7) // 4 + 3
  })

  it('#25 Jin Sakai, Ghost of Tsushima: solo attacker chooses Standoff (double strike) or Ghost (unblockable); combat damage draws', () => {
    const game = familyTable(cards)
    const jin = game.put(1, 'Jin Sakai, Ghost of Tsushima', 'jin')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    bear.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, bear.id, 2 )
    toBlockers(game)
    game.drain(['standoff'])
    expect(kw(game, bear, 'Double strike')).toBe(true)

    const hBefore = game.seats[0].handCards.length
    game.trigger([{ type: 'damage-dealt', combat: true, combatDamage: true, sourceCardId: jin.id, sourceSeatId: 1, targetSeatId: 2, amount: 2 }])
    game.drain()
    expect(game.seats[0].handCards.length).toBe(hBefore + 1)
  })

  it('#27 Seifer, Balamb Rival: attack goads defender creature; blocked by 2+ grants deathtouch', () => {
    const game = familyTable(cards)
    const seifer = game.put(1, 'Seifer, Balamb Rival', 'seifer')
    const b1 = game.put(2, 'Squire', 'b1')
    const b2 = game.put(2, 'Squire', 'b2')
    seifer.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, seifer.id, 2 )
    toBlockers(game)
    game.drain([b1.id])
    if (game.state.step === 'declareAttackers') passAll(game)
    expect(blk(game, 2, b1.id, seifer.id).ok).toBe(true)
    expect(blk(game, 2, b2.id, seifer.id).ok).toBe(true)
    toDamage(game)
    game.drain()
    expect(kw(game, seifer, 'Deathtouch')).toBe(true)
  })

  it('#30 Brutal Hordechief: attacking drains 1 life; {3}{R/W}{R/W} forces blocks and lets controller choose blockers', () => {
    const game = familyTable(cards)
    const chief = game.put(1, 'Brutal Hordechief', 'chief')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    chief.enteredTurnNumber = 0
    // Activate {3}{R/W}{R/W}
    game.act(chief.id, { index: 0, hybrid: ['red', 'white'] })
    enterCombat(game, 1)
    atk(game, 1, chief.id, 2 )
    toBlockers(game)
    game.drain()
    // Drain trigger resolved: seat 2 at 19, seat 1 at 21
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(21)
    // Advance into declareBlockers now that attack triggers resolved
    if (game.state.step === 'declareAttackers') passAll(game)
    expect(game.state.step).toBe('declareBlockers')
    // Seat 1 (NOT seat 2!) declares blockers, and skipping oppBear while able is rejected!
    const badSkip: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(badSkip.ok).toBe(false)
    const blkRes: any = blk(game, 1, oppBear.id, chief.id)
    expect(blkRes.ok, blkRes.error).toBe(true)
  })

  it('#40 Meandering Towershell: exiles when attacking and returns tapped & attacking on your next turn declare attackers', () => {
    const game = familyTable(cards)
    const turtle = game.put(1, 'Meandering Towershell', 'turtle')
    turtle.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, turtle.id, 2 )
    toBlockers(game)
    game.drain()
    expect(game.zone(1, 'exileCards')).toContain(turtle.id)

    // Advance turn number to seat 1's next turn and enter declare attackers
    game.state.turnNumber += 2
    enterCombat(game, 1)
    game.drain()
    const returned = game.find(turtle.id)
    expect(returned).toBeTruthy()
    expect(returned.rotation).toBe(90)
    expect((game.state.attackers ?? []).some((a: any) => a.cardId === turtle.id)).toBe(true)
  })

  it('#44 Bill Ferny, Bree Swindler: becomes blocked mode 1 (Treasure) and mode 2 (donate Horse, remove from combat, 3 Treasures)', () => {
    const game = familyTable(cards)
    const bill = game.put(1, 'Bill Ferny, Bree Swindler', 'bill')
    const horse = game.put(1, 'Armored Warhorse', 'horse')
    const blockerCard = game.put(2, 'Grizzly Bears', 'blk-card')
    bill.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, bill.id, 2 )
    toBlockers(game)
    blk(game, 2, blockerCard.id, bill.id)
    toDamage(game)
    // Choose mode 2 (index 1): target opponent seat 2 and target Horse
    game.drain([['1'], '2', horse.id])
    expect(game.seatOf(horse.id)).toBe(2)
    expect(game.tokens(1, 'Treasure').length).toBe(3)
    expect((game.state.attackers ?? []).some((a: any) => a.cardId === bill.id)).toBe(false)
  })

  it('#50 Bumi, Unleashed: earthbends 4 on entry; combat damage untaps lands & grants land-creature-only extra combat', () => {
    const game = familyTable(cards)
    const forest = game.put(1, 'Forest', 'my-forest')
    forest.rotation = 90
    const bear = game.put(1, 'Grizzly Bears', 'my-bear')
    bear.enteredTurnNumber = 0
    const bumi = game.enter('Bumi, Unleashed', 'bumi', 1)
    game.drain([forest.id])
    expect(getCounterAmount(forest, '+1/+1')).toBe(4)
    expect(chars(game, forest).typeLine).toContain('Creature')

    // Trigger Bumi combat damage -> untaps lands & schedules land-creature-only extra combat!
    game.state.step = 'combatDamage'
    game.state.activeSeatId = 1
    game.state.damageResolved = true
    game.trigger([{ type: 'damage-dealt', combat: true, combatDamage: true, sourceCardId: bumi.id, sourceSeatId: 1, targetSeatId: 2, amount: 5 }])
    game.drain()
    expect(forest.rotation).toBe(0)
    // Advance combatDamage -> endOfCombat -> beginningOfCombat (extra!) -> declareAttackers
    game.state.damageResolved = true
    stepTo(game, 'combatDamage', 1)
    stepTo(game, 'endOfCombat', 1)
    expect(game.state.step).toBe('beginningOfCombat')
    stepTo(game, 'beginningOfCombat', 1)
    expect(game.state.step).toBe('declareAttackers')
    // Non-land creature bear CANNOT attack, animated Forest land creature CAN attack!
    const badAtk: any = atk(game, 1, bear.id, 2 )
    expect(badAtk.ok).toBe(false)
    const okAtk: any = atk(game, 1, forest.id, 2 )
    expect(okAtk.ok, okAtk.error).toBe(true)
  })

  it('#52 Firkraag, Cunning Instigator: Dragons attacking goads; forced attacker combat damage gives counter + draw', () => {
    const game = familyTable(cards)
    addSeat(game, 3)
    const firkraag = game.put(1, 'Firkraag, Cunning Instigator', 'firkraag')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    firkraag.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, firkraag.id, 2 )
    toBlockers(game)
    game.drain([oppBear.id])

    // Seat 2's turn: oppBear is goaded (forced to attack) -> attacks Seat 3 -> deals combat damage -> Firkraag gets +1/+1 & draws!
    const hBefore = game.seats[0].handCards.length
    oppBear.enteredTurnNumber = 0
    enterCombat(game, 2)
    atk(game, 2, oppBear.id, 3 )
    toBlockers(game)
    toDamage(game)
    game.drain()
    expect(getCounterAmount(firkraag, '+1/+1')).toBe(1)
    expect(game.seats[0].handCards.length).toBe(hBefore + 1)
  })

  it('#63 Chaos Dragon: d20 roll prevents attacking highest-rolling opponent or their planeswalker this combat', () => {
    const game = familyTable(cards)
    addSeat(game, 3)
    const dragon = game.put(1, 'Chaos Dragon', 'chaos')
    const gideon = game.put(2, 'Gideon Jura', 'gideon')
    // Queue d20 rolls: Seat 1 rolls 5 (index 4), Seat 2 rolls 18 (index 17), Seat 3 rolls 10 (index 9)
    queuedRandomInts.push(4, 17, 9)
    stepTo(game, 'precombatMain', 1)
    expect(game.state.step).toBe('beginningOfCombat')
    game.drain()
    stepTo(game, 'beginningOfCombat', 1)
    expect(game.state.step).toBe('declareAttackers')
    // Cannot attack Seat 2 or Seat 2's Gideon; CAN attack Seat 3!
    expect(atk(game, 1, dragon.id, 2 ).ok).toBe(false)
    expect(atk(game, 1, dragon.id, 2, gideon.id ).ok).toBe(false)
    expect(atk(game, 1, dragon.id, 3 ).ok).toBe(true)
  })

  it('#68 Avenger of the Fallen: Mobilize X creates tapped & attacking Warriors equal to graveyard creatures, sacrificed at end step', () => {
    const game = familyTable(cards)
    const avenger = game.put(1, 'Avenger of the Fallen', 'avenger')
    game.put(1, 'Grizzly Bears', 'gy1', 'graveyardCards')
    game.put(1, 'Hill Giant', 'gy2', 'graveyardCards')
    game.put(1, 'Sol Ring', 'gy3', 'graveyardCards') // noncreature ignored
    avenger.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, avenger.id, 2 )
    toBlockers(game)
    game.drain()
    const warriors = game.tokens(1, 'Warrior')
    expect(warriors.length).toBe(2)
    expect(warriors.every((w: any) => w.rotation === 90)).toBe(true)
    // At end step, Warriors are sacrificed
    stepTo(game, 'postcombatMain', 1)
    game.drain()
    expect(game.tokens(1, 'Warrior').length).toBe(0)
  })

  it('#70 Suppressor Skyguard: prevents all combat damage to you when attacker leaves another opponent unattacked', () => {
    const game = familyTable(cards)
    addSeat(game, 3)
    game.put(1, 'Suppressor Skyguard', 'skyguard')
    const oppGiant = game.put(2, 'Hill Giant', 'giant')
    oppGiant.enteredTurnNumber = 0
    enterCombat(game, 2)
    atk(game, 2, oppGiant.id, 1 )
    toBlockers(game)
    game.drain()
    toDamage(game)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(20) // all 3 combat damage prevented!
  })

  it("#76 Descendants' Fury: combat damage batch sacrifices creature and reveals until sharing creature type", () => {
    const game = familyTable(cards)
    game.put(1, "Descendants' Fury", 'fury')
    const bear = game.put(1, 'Grizzly Bears', 'bear') // Bear
    game.seats[0].mainDeck = [
      { ...structuredClone(cards.get('Island')), id: 'd-bot', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Grizzly Bears')), id: 'd-bear2', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Plains')), id: 'd-top', ownerSeatId: 1 },
    ]
    game.trigger([{ type: 'damage-dealt', combat: true, combatDamage: true, sourceCardId: bear.id, sourceSeatId: 1, targetSeatId: 2, amount: 2 }])
    game.drain([bear.id])
    expect(game.find(bear.id)).toBeUndefined()
    expect(game.find('d-bear2')).toBeTruthy()
  })
})

describe('P6.4D Cluster 5: Blocker Restrictions, Payments, Protection, Shroud & Ward Bypass (#28, #41-#42, #51, #59-#60, #64, #71-#72)', () => {
  it('#28 Hipparion: requires {1} to block power >= 3, blocks power <= 2 freely', () => {
    const game = familyTable(cards)
    const hippo = game.put(2, 'Hipparion', 'hippo')
    const bear = game.put(1, 'Grizzly Bears', 'bear') // 2/2
    const giant = game.put(1, 'Hill Giant', 'giant') // 3/3
    bear.enteredTurnNumber = 0
    giant.enteredTurnNumber = 0
    game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    enterCombat(game, 1)
    atk(game, 1, bear.id, 2 )
    atk(game, 1, giant.id, 2 )
    toBlockers(game)
    // Blocking 3/3 without {1} fails!
    expect(blk(game, 2, hippo.id, giant.id).ok).toBe(false)
    // Blocking 2/2 with 0 mana succeeds!
    expect(blk(game, 2, hippo.id, bear.id).ok).toBe(true)
  })

  it('#41 Arctic Foxes: cant be blocked by power >= 2 when defender controls a Snow land', () => {
    const game = familyTable(cards)
    const foxes = game.put(1, 'Arctic Foxes', 'foxes')
    const bear = game.put(2, 'Grizzly Bears', 'bear') // 2/2
    const squire = game.put(2, 'Squire', 'squire') // 1/2
    game.put(2, 'Snow-Covered Island', 'snow-land')
    foxes.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, foxes.id, 2 )
    toBlockers(game)
    expect(blk(game, 2, bear.id, foxes.id).ok).toBe(false)
    expect(blk(game, 2, squire.id, foxes.id).ok).toBe(true)
  })

  it('#42 Zombie Boa: chooses a color; destroys blockers of that color this turn, ignores other colors', () => {
    const game = familyTable(cards)
    const boa = game.put(1, 'Zombie Boa', 'boa')
    const whiteBlk = game.put(2, 'Squire', 'w-blk')
    const greenBlk = game.put(2, 'Grizzly Bears', 'g-blk')
    boa.enteredTurnNumber = 0
    game.act(boa.id, { index: 0 }, ['W'])
    enterCombat(game, 1)
    atk(game, 1, boa.id, 2 )
    toBlockers(game)
    blk(game, 2, whiteBlk.id, boa.id)
    blk(game, 2, greenBlk.id, boa.id)
    toDamage(game)
    game.drain()
    expect(game.find(whiteBlk.id)).toBeUndefined()
    expect(game.find(greenBlk.id)).toBeTruthy()
  })

  it('#51 Sheltering Prayers: basic lands have shroud only while controller has <= 3 lands; nonbasics never get shroud', () => {
    const game = familyTable(cards)
    game.put(1, 'Sheltering Prayers', 'prayers')
    const p1 = game.put(1, 'Plains', 'p1')
    game.put(1, 'Island', 'p2')
    const nonbasic = game.put(1, 'Command Tower', 'ct')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(kw(game, p1, 'Shroud')).toBe(true)
    expect(kw(game, nonbasic, 'Shroud')).toBe(false)
    // 4th land removes shroud from basic lands
    game.put(1, 'Swamp', 'p4')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(kw(game, p1, 'Shroud')).toBe(false)
  })

  it('#59 Mindbender Spores: puts 4 fungus counters, keeps tapped while counters remain, removes 1 on upkeep', () => {
    const game = familyTable(cards)
    const spores = game.put(2, 'Mindbender Spores', 'spores')
    const giant = game.put(1, 'Hill Giant', 'giant')
    giant.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, giant.id, 2 )
    toBlockers(game)
    blk(game, 2, spores.id, giant.id)
    toDamage(game)
    game.drain()
    expect(getCounterAmount(giant, 'fungus')).toBe(4)
    expect(chars(game, giant).doesNotUntap).toBe(true)
    // Trigger 4 upkeeps -> removes all 4 fungus counters -> now untaps normally!
    for (let i = 0; i < 4; i += 1) {
      stepTo(game, 'untap', 1)
      game.drain()
    }
    expect(getCounterAmount(giant, 'fungus')).toBe(0)
    expect(chars(game, giant).doesNotUntap).toBeFalsy()
  })

  it('#60 Tomik, Distinguished Advokist: protects battlefield & graveyard lands from opponents and blocks opponent graveyard land plays', () => {
    const game = familyTable(cards)
    game.put(1, 'Tomik, Distinguished Advokist', 'tomik')
    const land = game.put(1, 'Plains', 'my-land')
    const gyLand = game.put(2, 'Forest', 'opp-gy-land', 'graveyardCards')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Opponent cannot play land from graveyard even if allowed
    game.state.activeSeatId = 2
    game.state.step = 'precombatMain'
    const playRes: any = playBasicLand(game.seats, game.state, 2, gyLand.id, { zone: 'graveyard' })
    expect(playRes.ok).toBe(false)
    // Opponent cannot target battlefield land (e.g. Portent Tracker untap land)
    const tracker = game.put(2, 'Portent Tracker', 'opp-tracker')
    tracker.enteredTurnNumber = 0
    const badTap = game.activate(tracker.id, { seatId: 2, index: 0, targetCardId: land.id })
    expect(badTap.ok).toBe(false)
  })

  it('#64 Nowhere to Run: Flash ETB -3/-3, bypasses opponent hexproof, suppresses opponent Ward triggers', () => {
    const game = familyTable(cards)
    const stalker = game.put(2, 'Invisible Stalker', 'stalker') // Hexproof 1/1
    const tivit = game.put(2, 'Tivit, Seller of Secrets', 'tivit') // Ward {3}
    // Without Nowhere to Run, targeting Invisible Stalker fails
    expect(castAs(game, 1, 'Lightning Bolt', 'bolt-fail', { targetCardId: stalker.id }).ok).toBe(false)
    // Cast Nowhere to Run (enchantment, ETB targets Tivit for -3/-3); Ward {3} should NOT trigger once Nowhere to Run is on battlefield!
    game.run('Nowhere to Run', {}, {}, [tivit.id])
    expect(chars(game, tivit).power).toBe(3) // 6 - 3
    // Now Seat 1 CAN target Invisible Stalker with Shock AND target Tivit with Shock without Ward triggering!
    const okStalker = castAs(game, 1, 'Shock', 'shock-stalker', { targetCardId: stalker.id })
    expect(okStalker.ok, okStalker.error).toBe(true)
    game.drain()
    expect(game.find(stalker.id)).toBeUndefined()

    const stackBefore = game.state.stack.length
    const okTivit = castAs(game, 1, 'Shock', 'shock-tivit', { targetCardId: tivit.id })
    expect(okTivit.ok, okTivit.error).toBe(true)
    game.trigger(okTivit.events ?? [])
    // Only Shock on stack — NO Ward trigger queued!
    expect(game.state.stack.length).toBe(stackBefore + 1)
  })

  it('#71 Autumn Willow: Shroud blocks everyone until {G} bypasses shroud for ONLY target player until EOT', () => {
    const game = familyTable(cards)
    const willow = game.put(1, 'Autumn Willow', 'willow')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const found = findBattlefieldCard(game.seats, willow.id)
    const ch = chars(game, willow)
    expect(isTargetableCardFrom(found, 1, ch, null, null, false, { turnState: game.state })).toBe(false)
    expect(isTargetableCardFrom(found, 2, ch, null, null, false, { turnState: game.state })).toBe(false)
    // Activate {G} targeting Seat 1
    game.act(willow.id, { index: 0, targetSeatId: 1 })
    const chAfter = chars(game, willow)
    expect(isTargetableCardFrom(found, 1, chAfter, null, null, false, { turnState: game.state })).toBe(true)
    expect(isTargetableCardFrom(found, 2, chAfter, null, null, false, { turnState: game.state })).toBe(false)
  })

  it('#72 Runed Halo: chooses card name on entry; grants protection from that card name (blocks targeting & damage)', () => {
    const game = familyTable(cards)
    game.run('Runed Halo', {}, {}, ['Lightning Bolt'])
    // Seat 2 cannot target Seat 1 with Lightning Bolt, CAN target Seat 1 with Shock!
    expect(castAs(game, 2, 'Lightning Bolt', 'bolt-blocked', { targetSeatId: 1 }).ok).toBe(false)
    const shockRes = castAs(game, 2, 'Shock', 'shock-ok', { targetSeatId: 1 })
    expect(shockRes.ok, shockRes.error).toBe(true)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(18)
  })
})

describe('P6.4D Cluster 6: Craft DFCs, Keyword Sharing, CDA, Static Filters & Misc (#13-#14, #26, #32-#39, #47-#49, #53, #55, #61-#62, #65-#67, #69, #74-#75, #77, #79-#84, #86-#87)', () => {
  it('#13 Cacophony Unleashed: cast ETB destroys nonenchantment creatures (non-cast skips wipe); enchantment ETB animates 6/6 Legendary', () => {
    const game = familyTable(cards)
    const bear = game.put(2, 'Grizzly Bears', 'bear')
    const eidolon = game.put(2, 'Hateful Eidolon', 'eidolon') // Enchantment Creature
    // Non-cast entry skips board wipe (RV42)
    game.enter('Cacophony Unleashed', 'cac-nocast', 1)
    game.drain()
    expect(game.find(bear.id)).toBeTruthy()
    expect(chars(game, game.find('cac-nocast')).power).toBe(6)
    expect(chars(game, game.find('cac-nocast')).typeLine).toContain('Legendary')

    // Cast entry destroys nonenchantment creatures, spares enchantment creatures
    game.run('Cacophony Unleashed')
    expect(game.find(bear.id)).toBeUndefined()
    expect(game.find(eidolon.id)).toBeTruthy()
  })

  it('#14 Veiled Serpent: opponent spell turns it into 4/4 Serpent that cant attack unless defender controls Island', () => {
    const game = familyTable(cards)
    const serp = game.put(1, 'Veiled Serpent', 'serp')
    serp.enteredTurnNumber = 0
    const res = castAs(game, 2, 'Opt', 'opp-opt')
    expect(res.ok, res.error).toBe(true)
    game.trigger(res.events ?? [])
    game.drain()
    const ch = chars(game, serp)
    expect(ch.power).toBe(4)
    expect(ch.toughness).toBe(4)
    expect(ch.typeLine).not.toContain('Enchantment')
    // Defender has no Island -> cannot attack; give defender an Island -> CAN attack!
    enterCombat(game, 1)
    expect(atk(game, 1, serp.id, 2 ).ok).toBe(false)
    game.put(2, 'Island', 'opp-island')
    expect(atk(game, 1, serp.id, 2 ).ok).toBe(true)
  })

  it('#26 Portent Tracker: untaps land; removes defense counter from opponent-protected battle and adds to your-protected battle', () => {
    const game = familyTable(cards)
    const tracker = game.put(1, 'Portent Tracker', 'tracker')
    const land = game.put(1, 'Forest', 'forest')
    land.rotation = 90
    tracker.enteredTurnNumber = 0
    game.act(tracker.id, { index: 0, targetCardId: land.id })
    expect(land.rotation).toBe(0)

    const battle = game.put(1, 'Invasion of Gobakhan // Lightshield Array', 'battle')
    battle.battleProtectorSeatId = 2
    adjustPermanentCounter(battle, 'defense', 3)
    tracker.rotation = 0
    game.act(tracker.id, { index: 1, targetCardId: battle.id })
    expect(getCounterAmount(battle, 'defense')).toBe(2)

    battle.battleProtectorSeatId = 1
    tracker.rotation = 0
    game.act(tracker.id, { index: 1, targetCardId: battle.id })
    expect(getCounterAmount(battle, 'defense')).toBe(3)
  })

  it('#32 March from Velis Vel: turns your lands of chosen nonbasic land type into hasty copies of target creature', () => {
    const game = familyTable(cards)
    const gate = game.put(1, 'Azorius Guildgate', 'gate')
    const angel = game.put(1, 'Serra Angel', 'angel')
    game.run('March from Velis Vel', { targetCardId: angel.id }, {}, ['Gate'])
    const ch = chars(game, gate)
    expect(ch.name).toBe('Serra Angel')
    expect(ch.power).toBe(4)
    expect(kw(game, gate, 'Haste')).toBe(true)
  })

  it('#33 Cankerous Thirst: {B} gives target 1 -3/-3, {G} gives target 2 +3/+3, {B}{G} does both', () => {
    const game = familyTable(cards)
    const angel = game.put(2, 'Serra Angel', 'angel')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    // Spend {B}{G} (3 generic paid with 1 black + 1 green + 1 colorless, hybrid paid with black)
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 2, colorless: 0 }
    const res = castAs(game, 1, 'Cankerous Thirst', 'thirst', { targetCardId: angel.id, secondTargetCardId: bear.id }, { hybridManaPayments: ['black'], colorPayments: ['black', 'green', 'green'] }, { keepMana: true })
    expect(res.ok, res.error).toBe(true)
    game.drain(['yes', 'yes'])
    expect(chars(game, angel).power).toBe(1) // 4 - 3
    expect(chars(game, bear).power).toBe(5) // 2 + 3
  })

  it('#34 Creeping Dread: simultaneous discard; opponent sharing card type loses 3 life, non-sharing loses 0', () => {
    const game = familyTable(cards)
    addSeat(game, 3)
    game.put(1, 'Creeping Dread', 'dread')
    const c1 = game.put(1, 'Grizzly Bears', 'h1', 'handCards')
    const c2 = game.put(2, 'Hill Giant', 'h2', 'handCards') // Creature -> shares!
    const c3 = game.put(3, 'Plains', 'h3', 'handCards') // Land -> does NOT share!
    stepTo(game, 'untap', 1)
    game.drain([c1.id, c2.id, c3.id])
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.seats[2].lifeTotal).toBe(20)
  })

  it('#35 Odric, Blood-Cursed: creates Blood tokens equal to distinct listed keywords among your creatures', () => {
    const game = familyTable(cards)
    game.put(1, 'Serra Angel', 'angel') // Flying, Vigilance (2)
    game.put(1, 'Vampire Nighthawk', 'hawk') // Flying (dup!), Deathtouch, Lifelink (+2 = 4)
    game.enter('Odric, Blood-Cursed', 'odric', 1)
    game.drain()
    expect(game.tokens(1, 'Blood').length).toBe(4)
  })

  it('#36 Niv-Mizzet, Guildpact: hexproof from multicolored; combat damage counts distinct two-color pairs', () => {
    const game = familyTable(cards)
    const niv = game.put(1, 'Niv-Mizzet, Guildpact', 'niv') // 5 colors (not 2!)
    game.put(1, 'Baleful Strix', 'strix') // U/B
    game.put(1, 'Watchwolf', 'wolf') // G/W
    game.put(1, 'Grizzly Bears', 'mono') // 1 color (not 2!)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Multicolored Lightning Helix CANNOT target Niv-Mizzet; monocolored Lightning Bolt CAN!
    expect(castAs(game, 2, 'Lightning Helix', 'helix-fail', { targetCardId: niv.id }).ok).toBe(false)
    expect(castAs(game, 2, 'Lightning Bolt', 'bolt-ok', { targetCardId: niv.id }).ok).toBe(true)
    game.drain()
    // Combat damage trigger -> X = 2 (U/B + G/W)
    const hBefore = game.seats[0].handCards.length
    const lifeBefore = game.seats[0].lifeTotal
    game.trigger([{ type: 'damage-dealt', combat: true, combatDamage: true, sourceCardId: niv.id, sourceSeatId: 1, targetSeatId: 2, amount: 6 }])
    game.drain(['2', '1'])
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].handCards.length).toBe(hBefore + 2)
    expect(game.seats[0].lifeTotal).toBe(lifeBefore + 2)
  })

  it('#37 Eye of Ojer Taq // Apex Observatory: taps for any color; back face chooses crafted shared type and makes next spell free', () => {
    const game = familyTable(cards)
    const eye = game.put(1, 'Eye of Ojer Taq // Apex Observatory', 'eye')
    eye.enteredTurnNumber = 0
    const beforeU = game.seats[0].manaCounters.blue
    game.act(eye.id, { index: 0, color: 'blue' })
    expect(game.seats[0].manaCounters.blue).toBe(beforeU + 1)

    // Back face with two crafted creatures exiled with it
    const ex1 = game.put(1, 'Grizzly Bears', 'ex1', 'exileCards')
    const ex2 = game.put(1, 'Hill Giant', 'ex2', 'exileCards')
    ex1.exiledWithCardId = eye.id
    ex2.exiledWithCardId = eye.id
    setTransformed(eye, true)
    eye.chosenCardType = 'Creature'
    eye.rotation = 0
    game.act(eye.id, { index: 0 })
    // Cast Colossal Dreadmaw ({4}{G}{G}) with 0 mana!
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const freeCast = castAs(game, 1, 'Colossal Dreadmaw', 'free-maw', {}, {}, { keepMana: true })
    expect(freeCast.ok, freeCast.error).toBe(true)
    game.drain()
    expect(game.find('free-maw')).toBeTruthy()
  })

  it('#38 Altar of the Wretched // Wretched Bonemass: ETB sac draws/mills X; GY return; back face CDA power & keyword sharing', () => {
    const game = familyTable(cards)
    const giant = game.put(1, 'Hill Giant', 'giant') // 3/3
    const hBefore = game.seats[0].handCards.length
    game.seats[0].mainDeck = [1, 2, 3, 4, 5, 6, 7].map((i) => ({ ...structuredClone(cards.get('Island')), id: `d-${i}`, ownerSeatId: 1 }))
    game.enter('Altar of the Wretched // Wretched Bonemass', 'altar', 1)
    game.drain([[giant.id]])
    expect(game.find(giant.id)).toBeUndefined()
    expect(game.seats[0].handCards.length).toBe(hBefore + 3)
    expect(game.seats[0].graveyardCards.length).toBeGreaterThanOrEqual(4) // giant + 3 milled

    // Graveyard return ability {2}{B}
    const altarCard = game.find('altar')
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== altarCard.id)
    putCardIntoGraveyard(game.seats[0], altarCard, { from: 'battlefield', seats: game.seats, turnState: game.state })
    game.act(altarCard.id, { index: 0 })
    expect(game.zone(1, 'handCards')).toContain(altarCard.id)

    // Back face Wretched Bonemass CDA P/T and keyword/protection sharing
    const mass = game.put(1, 'Altar of the Wretched // Wretched Bonemass', 'mass')
    setTransformed(mass, true)
    mass.craftedExits = 0
    const c1 = game.put(1, 'Serra Angel', 'c1', 'exileCards') // 4/4 Flying, Vigilance
    const c2 = game.put(1, 'White Knight', 'c2', 'exileCards') // 2/2 First strike, Protection from black
    c1.craftedIntoCardId = mass.id
    c1.craftedIntoExits = 0
    c2.craftedIntoCardId = mass.id
    c2.craftedIntoExits = 0
    const ch = chars(game, mass)
    expect(ch.power).toBe(6)
    expect(ch.toughness).toBe(6)
    expect(kw(game, mass, 'Flying')).toBe(true)
    expect(kw(game, mass, 'First strike')).toBe(true)
    expect(ch.protections).toContain('black')
  })

  it('#39 Hawkeye, Young Avenger: adds Hawkeye power to noncombat damage to opponents, leaves combat damage unchanged', () => {
    const game = familyTable(cards)
    game.put(1, 'Hawkeye, Young Avenger', 'hawkeye') // 2/3
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.run('Shock', { targetSeatId: 2 }) // 2 + 2 = 4 noncombat damage!
    expect(game.seats[1].lifeTotal).toBe(16)
    // Combat damage from bear (2/2) is NOT increased
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    bear.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, bear.id, 2)
    toBlockers(game)
    toDamage(game)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(14)
  })

  it('#47 The Blue Spirit: first creature spell has flash (second does not); nontoken creature entering during combat draws', () => {
    const game = familyTable(cards)
    game.put(1, 'The Blue Spirit', 'spirit')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 1
    game.state.step = 'declareAttackers'
    // First creature spell succeeds with flash and enters during combat -> draws 1 card!
    const hBefore = game.seats[0].handCards.length
    const first = castAs(game, 1, 'Grizzly Bears', 'b1')
    expect(first.ok, first.error).toBe(true)
    game.trigger(first.events ?? [])
    game.drain()
    expect(game.seats[0].handCards.length).toBe(hBefore + 1)
    // Second creature spell during opponent combat fails (flash only on first!)
    expect(castAs(game, 1, 'Grizzly Bears', 'b2').ok).toBe(false)
  })

  it("#48 Mangara's Equity: chooses black/red on entry; upkeep pay or sac; retaliates against chosen color damaging you or white creature", () => {
    const game = familyTable(cards)
    game.run("Mangara's Equity", {}, {}, ['R'])
    const eq = game.seats[0].battlefieldCards.find((c: any) => c.name === "Mangara's Equity")
    expect(eq.chosenColors).toContain('R')
    const redGiant = game.put(2, 'Hill Giant', 'red-giant') // Red 3/3
    const whiteKnight = game.put(1, 'White Knight', 'w-knight')
    // Red creature deals 2 damage to white creature -> Mangara's Equity deals 2 damage to red creature!
    const events: any[] = []
    dealDamageForRules(game.seats, game.state, { sourceCardId: redGiant.id, controllerSeatId: 2 }, { targetCardId: whiteKnight.id, amount: 2 }, events, () => 2)
    game.trigger(events)
    game.drain()
    expect(redGiant.damageMarked).toBe(2)
  })

  it('#49 Mistform Ultimus: is every creature type on battlefield and in other zones', () => {
    const game = familyTable(cards)
    const ult = game.put(1, 'Mistform Ultimus', 'ult')
    expect(sub(game, ult, 'Dragon')).toBe(true)
    expect(sub(game, ult, 'Elf')).toBe(true)
    const ultHand = game.put(1, 'Mistform Ultimus', 'ult-hand', 'handCards')
    expect(sub(game, ultHand, 'Goblin')).toBe(true)
  })

  it('#53 Lo and Li, Twin Tutors: ETB tutors Lesson/Noble; Noble creatures and Lesson spells have lifelink', () => {
    const game = familyTable(cards)
    const lesson = { ...structuredClone(cards.get('Start from Scratch')), id: 'lib-lesson', ownerSeatId: 1 }
    game.seats[0].mainDeck.push(lesson)
    game.enter('Lo and Li, Twin Tutors', 'loli', 1)
    game.drain(['lib-lesson'])
    expect(game.zone(1, 'handCards')).toContain('lib-lesson')
    const noble = game.put(1, 'Ayara, First of Locthwain', 'noble')
    expect(kw(game, noble, 'Lifelink')).toBe(true)
    // Cast Start from Scratch (Lesson) dealing 1 damage -> lifelink gains 1 life!
    const lifeBefore = game.seats[0].lifeTotal
    game.run('Start from Scratch', {}, { modeIndexes: [0], modeTargets: { 0: { targetSeatId: 2 } } })
    expect(game.seats[0].lifeTotal).toBe(lifeBefore + 1)
  })

  it('#55 Varolz, the Scar-Striped: grants scavenge to graveyard creatures; sacrifice another creature regenerates Varolz', () => {
    const game = familyTable(cards)
    const varolz = game.put(1, 'Varolz, the Scar-Striped', 'varolz')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    const gyGiant = game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Scavenge Hill Giant from graveyard onto Varolz (+3/+3 counters)
    const scav: any = activateKeywordAbility(game.seats, game.state, 1, gyGiant.id, 'scavenge', varolz.id, getBattlefieldTriggeredAbilities)
    expect(scav.ok, scav.error).toBe(true)
    game.drain()
    expect(game.zone(1, 'exileCards')).toContain(gyGiant.id)
    expect(getCounterAmount(varolz, '+1/+1')).toBe(3)
    // Sacrifice bear to regenerate Varolz
    game.act(varolz.id, { index: 0, costPayments: [{ cardIds: [bear.id] }] })
    expect(game.find(bear.id)).toBeUndefined()
    expect(varolz.regenerationShields).toBeGreaterThanOrEqual(1)
  })

  it('#61 Cairn Wanderer: shares listed keywords, landwalk, and protection from creature cards in any graveyard', () => {
    const game = familyTable(cards)
    const cw = game.put(1, 'Cairn Wanderer', 'cw')
    game.put(2, 'Bog Wraith', 'gy-wraith', 'graveyardCards') // Swampwalk
    game.put(2, 'White Knight', 'gy-knight', 'graveyardCards') // First strike, Protection from black
    game.put(1, 'Severed Legion', 'gy-legion', 'graveyardCards') // Fear
    const ch = chars(game, cw)
    expect(kw(game, cw, 'Swampwalk')).toBe(true)
    expect(kw(game, cw, 'First strike')).toBe(true)
    expect(kw(game, cw, 'Fear')).toBe(true)
    expect(ch.protections).toContain('black')
  })

  it("#62 Seer's Vision: opponents play with hands revealed; sacrifice at sorcery forces target player to discard chosen card", () => {
    const game = familyTable(cards)
    const sv = game.put(1, "Seer's Vision", 'sv')
    const oppCard = game.put(2, 'Lightning Bolt', 'opp-bolt', 'handCards')
    game.put(2, 'Plains', 'opp-plains', 'handCards')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(getPlayerStatics(game.seats, game.state, 2).playWithHandRevealed).toBe(true)
    game.act(sv.id, { index: 0, targetSeatId: 2 }, [[oppCard.id]])
    expect(game.find(sv.id)).toBeUndefined()
    expect(game.zone(2, 'graveyardCards')).toContain(oppCard.id)
  })

  it('#65 Selective Adaptation: reveals top 7, picks keyword matches, puts 1 on battlefield, others in hand, rest in GY', () => {
    const game = familyTable(cards)
    game.seats[0].mainDeck = [
      { ...structuredClone(cards.get('Island')), id: 'sa-1', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Plains')), id: 'sa-2', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Grizzly Bears')), id: 'sa-3', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Serra Angel')), id: 'sa-angel', ownerSeatId: 1 }, // Flying, Vigilance
      { ...structuredClone(cards.get('Colossal Dreadmaw')), id: 'sa-maw', ownerSeatId: 1 }, // Trample
      { ...structuredClone(cards.get('Swamp')), id: 'sa-6', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Forest')), id: 'sa-7', ownerSeatId: 1 },
    ]
    game.run('Selective Adaptation', {}, {}, ['sa-angel'])
    expect(game.find('sa-angel')).toBeTruthy()
    expect(game.zone(1, 'handCards')).toContain('sa-maw')
    expect(game.zone(1, 'graveyardCards')).toContain('sa-3')
  })

  it('#66 Vision Charm: mode 1 mills 4, mode 2 changes land type to basic land type EOT, mode 3 phases out artifact', () => {
    const game = familyTable(cards)
    // Mode 1: mill 4
    const deckBefore = game.seats[1].mainDeck.length
    game.run('Vision Charm', { targetSeatId: 2 }, { modeIndexes: [0] })
    expect(game.seats[1].mainDeck.length).toBe(Math.max(0, deckBefore - 4))
    // Mode 2: change Island to Swamp until EOT
    const isl = game.put(2, 'Island', 'opp-isl')
    game.run('Vision Charm', {}, { modeIndexes: [1] }, ['Island', 'Swamp'])
    expect(chars(game, isl).typeLine).toContain('Swamp')
    expect(chars(game, isl).typeLine).not.toContain('Island')
    // Mode 3: phase out artifact
    const ring = game.put(2, 'Sol Ring', 'opp-ring')
    game.run('Vision Charm', { targetCardId: ring.id }, { modeIndexes: [2] })
    expect(game.find(ring.id)).toBeUndefined()
    expect((game.seats[1].phasedOutPermanentGroups ?? []).some((g: any) => g.id === ring.id)).toBe(true)
  })

  it('#67 Rip, Spawn Hunter: Survival postcombat main (only when tapped) puts different-power creatures/Vehicles into hand', () => {
    const game = familyTable(cards)
    const rip = game.put(1, 'Rip, Spawn Hunter', 'rip') // 4/4
    game.seats[0].mainDeck = [
      { ...structuredClone(cards.get('Island')), id: 'r-land', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Grizzly Bears')), id: 'r-p2', ownerSeatId: 1 },
      { ...structuredClone(cards.get("Smuggler's Copter")), id: 'r-p3', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Savannah Lions')), id: 'r-p2-dup', ownerSeatId: 1 },
    ]
    // Untapped: does NOT trigger!
    stepTo(game, 'endOfCombat', 1)
    game.drain()
    expect(game.zone(1, 'handCards')).not.toContain('r-p2')

    // Tapped: triggers! Picks r-p2 (power 2) and r-p3 (Vehicle, power 3); cannot pick duplicate power 2
    rip.rotation = 90
    stepTo(game, 'endOfCombat', 1)
    game.drain([['r-p2', 'r-p3']])
    expect(game.zone(1, 'handCards')).toContain('r-p2')
    expect(game.zone(1, 'handCards')).toContain('r-p3')
  })

  it('#69 Zareth San, the Trickster: bounces unblocked Rogue (rejects non-Rogue) to enter attacking; combat damage reanimates opp permanent', () => {
    const game = familyTable(cards)
    const zareth = game.put(1, 'Zareth San, the Trickster', 'zareth', 'handCards')
    const rogue = game.put(1, 'Triton Shorestalker', 'rogue')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    rogue.enteredTurnNumber = 0
    bear.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, rogue.id, 2 )
    atk(game, 1, bear.id, 2 )
    toBlockers(game)
    if (game.state.step === 'declareAttackers') passAll(game)
    // Declare no blockers so rogue and bear are unblocked during declareBlockers!
    game.state.step = 'declareBlockers'
    game.state.attackersFinalized = true
    game.state.blockersFinalized = true
    game.state.prioritySeatId = 1
    // Non-Rogue bear rejected; Rogue accepted!
    game.mana()
    expect(activateKeywordAbility(game.seats, game.state, 1, zareth.id, 'ninjutsu', bear.id, getBattlefieldTriggeredAbilities).ok).toBe(false)
    const ninja: any = activateKeywordAbility(game.seats, game.state, 1, zareth.id, 'ninjutsu', rogue.id, getBattlefieldTriggeredAbilities)
    expect(ninja.ok, ninja.error).toBe(true)
    game.drain()
    expect(game.find(zareth.id)).toBeTruthy()
    expect(game.zone(1, 'handCards')).toContain(rogue.id)

    // Combat damage trigger returns permanent from seat 2's graveyard under seat 1's control
    const oppRing = game.put(2, 'Sol Ring', 'opp-gy-ring', 'graveyardCards')
    game.trigger([{ type: 'damage-dealt', combat: true, combatDamage: true, sourceCardId: zareth.id, sourceSeatId: 1, targetSeatId: 2, amount: 4 }])
    game.drain([oppRing.id, 'yes'])
    expect(game.seatOf(oppRing.id)).toBe(1)
  })

  it('#74 Carnage, Crimson Chaos: ETB returns MV <= 3 creature with must-attack and combat-damage sacrifice', () => {
    const game = familyTable(cards)
    const gyBear = game.put(1, 'Grizzly Bears', 'gy-bear', 'graveyardCards')
    game.enter('Carnage, Crimson Chaos', 'carnage', 1)
    game.drain([gyBear.id])
    expect(game.find(gyBear.id)).toBeTruthy()
    // Deals combat damage to player -> sacrifices itself!
    game.trigger([{ type: 'damage-dealt', combat: true, combatDamage: true, sourceCardId: gyBear.id, sourceSeatId: 1, targetSeatId: 2, amount: 2 }])
    game.drain()
    expect(game.find(gyBear.id)).toBeUndefined()
  })

  it('#75 Gandalf, Westward Voyager: MV >= 5 spell reveals opp top card; copies & opp draws on match, else you draw', () => {
    const game = familyTable(cards)
    game.put(1, 'Gandalf, Westward Voyager', 'gandalf')
    // Match case: cast Serra Angel (MV 5 Creature), opp top is Grizzly Bears (Creature) -> copies & opp draws!
    game.seats[1].mainDeck.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'opp-top-cr', ownerSeatId: 2 })
    const oppH = game.seats[1].handCards.length
    game.run('Serra Angel')
    expect(game.seats[1].handCards.length).toBe(oppH + 1)
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Serra Angel').length).toBe(2)

    // Non-match case: opp top is Plains (Land) -> you draw 1!
    game.seats[1].mainDeck.push({ ...structuredClone(cards.get('Plains')), id: 'opp-top-land', ownerSeatId: 2 })
    const myH = game.seats[0].handCards.length
    game.run('Colossal Dreadmaw')
    expect(game.seats[0].handCards.length).toBe(myH + 1)
  })

  it("#77 Martyr's Bond: dying nonland permanent forces each opponent to sacrifice permanent sharing a card type", () => {
    const game = familyTable(cards)
    game.put(1, "Martyr's Bond", 'bond')
    const myRing = game.put(1, 'Sol Ring', 'my-ring')
    const oppRing = game.put(2, 'Arcane Signet', 'opp-sig')
    game.put(2, 'Grizzly Bears', 'opp-bear')
    const sac = sacrificePermanentForRules(game.seats, game.state, myRing.id)
    expect(sac?.event).toBeTruthy()
    game.trigger([sac.event])
    game.drain([[oppRing.id]])
    expect(game.find(oppRing.id)).toBeUndefined()
    expect(game.find('opp-bear')).toBeTruthy()
  })

  it('#79 Concerted Effort: upkeep shares listed keywords & protection among creatures you control EOT', () => {
    const game = familyTable(cards)
    game.put(1, 'Concerted Effort', 'effort')
    game.put(1, 'White Knight', 'knight') // First strike, Protection from black
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    stepTo(game, 'untap', 1)
    game.drain()
    expect(kw(game, bear, 'First strike')).toBe(true)
    expect(chars(game, bear).protections).toContain('black')
  })

  it('#80 Legerdemain: exchanges control of artifact/creature with another sharing type; rejects non-sharing pair', () => {
    const game = familyTable(cards)
    const myBear = game.put(1, 'Grizzly Bears', 'my-bear')
    const oppBear = game.put(2, 'Hill Giant', 'opp-giant')
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
    // Non-sharing (Creature + Artifact) rejected!
    expect(castAs(game, 1, 'Legerdemain', 'leg-bad', { targetGroups: [{ cardId: myBear.id }, { cardId: oppRing.id }] }).ok).toBe(false)
    // Sharing (Creature + Creature) exchanges control!
    game.run('Legerdemain', { targetGroups: [{ cardId: myBear.id }, { cardId: oppBear.id }] })
    expect(game.seatOf(myBear.id)).toBe(2)
    expect(game.seatOf(oppBear.id)).toBe(1)
  })

  it('#81 Fugitive Droid: unblockable if artifact entered under your control this turn; {U}, sac counters spell targeting your artifact/creature', () => {
    const game = familyTable(cards)
    const droid = game.put(1, 'Fugitive Droid', 'droid')
    expect(kw(game, droid, "Can't be blocked")).toBe(false)
    game.enter('Sol Ring', 'ring', 1)
    expect(kw(game, droid, "Can't be blocked")).toBe(true)
    // Opponent casts Shock targeting droid (creature you control) -> Fugitive Droid counters it!
    const shock = castAs(game, 2, 'Shock', 'opp-shock', { targetCardId: droid.id })
    expect(shock.ok, shock.error).toBe(true)
    const stackId = game.state.stack[game.state.stack.length - 1].id
    game.state.prioritySeatId = 1
    game.act(droid.id, { index: 0, targetStackObjectId: stackId })
    expect(game.find(droid.id)).toBeUndefined()
    expect(game.state.stack.length).toBe(0)
  })

  it('#82 Barbara Wright: Sagas you control have read ahead and start at chosen chapter', () => {
    const game = familyTable(cards)
    game.put(1, 'Barbara Wright', 'barbara')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.run('History of Benalia', {}, { readAheadChapter: 2 })
    const saga = game.seats[0].battlefieldCards.find((c: any) => c.name === 'History of Benalia')
    expect(saga).toBeTruthy()
    expect(getCounterAmount(saga, 'lore')).toBe(2)
    // Only chapter II triggered (1 Knight token, NOT 2!)
    expect(game.tokens(1, 'Knight').length).toBe(1)
  })

  it('#83 Prismari, the Inspiration: Ward—Pay 5 life and grants Storm to instant/sorcery spells you cast', () => {
    const game = familyTable(cards)
    const prismari = game.put(1, 'Prismari, the Inspiration', 'prismari')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Cast Opt (spell #1), then Shock (spell #2 -> Storm creates 1 copy = 4 total damage!)
    game.run('Opt')
    game.run('Shock', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(16)
    // Opponent targets Prismari -> Ward—Pay 5 life triggers
    const bolt = castAs(game, 2, 'Lightning Bolt', 'bolt-prismari', { targetCardId: prismari.id })
    expect(bolt.ok, bolt.error).toBe(true)
    game.trigger(bolt.events ?? [])
    // Opponent pays 5 life
    game.drain(['pay'])
    expect(game.seats[1].lifeTotal).toBe(11)
  })

  it('#84 Tapestry Warden: toughness > power assigns combat damage by toughness AND stations using toughness', () => {
    const game = familyTable(cards)
    game.put(1, 'Tapestry Warden', 'warden')
    const squire = game.put(1, 'Squire', 'squire') // 1/2 (toughness > power!)
    const ship = game.put(1, 'Entropic Battlecruiser', 'ship')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Station using squire -> puts 2 charge counters (toughness) instead of 1 (power)!
    const st: any = activateKeywordAbility(game.seats, game.state, 1, ship.id, 'station', squire.id, getBattlefieldTriggeredAbilities)
    expect(st.ok, st.error).toBe(true)
    game.drain()
    expect(getCounterAmount(ship, 'charge')).toBe(2)
    // Combat damage from squire deals 2 (toughness), not 1 (power)!
    squire.rotation = 0
    squire.enteredTurnNumber = 0
    enterCombat(game, 1)
    atk(game, 1, squire.id, 2 )
    toBlockers(game)
    toDamage(game)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('#86 Ms. Marvel, Kamala Khan: no max hand size; spell targeting your creature draws & sets base power to hand size EOT', () => {
    const game = familyTable(cards)
    const ms = game.put(1, 'Ms. Marvel, Kamala Khan', 'ms')
    game.put(1, 'Plains', 'h1', 'handCards')
    game.put(1, 'Plains', 'h2', 'handCards')
    game.put(1, 'Plains', 'h3', 'handCards')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(getPlayerStatics(game.seats, game.state, 1).noMaximumHandSize).toBe(true)
    game.run('Giant Growth', { targetCardId: ms.id })
    // Drew 1 card -> 4 cards in hand -> base power 4 + 3 from Giant Growth = 7!
    expect(game.seats[0].handCards.length).toBe(4)
    expect(chars(game, ms).power).toBe(7)
  })

  it('#87 Littjara Kinseekers: enters with +1/+1 counter and scry 1 only if 3+ creatures share a creature type', () => {
    const game = familyTable(cards)
    // Only 1 other creature (2 total including Littjara) -> does NOT trigger
    game.put(1, 'Grizzly Bears', 'b1')
    const lk1 = game.enter('Littjara Kinseekers', 'lk1', 1)
    game.drain()
    expect(getCounterAmount(lk1, '+1/+1')).toBe(0)

    // Add 2nd Bear (3 Bears total with Changeling!) -> triggers!
    game.put(1, 'Grizzly Bears', 'b2')
    const lk2 = game.enter('Littjara Kinseekers', 'lk2', 1)
    game.drain()
    expect(getCounterAmount(lk2, '+1/+1')).toBe(1)
  })
})
