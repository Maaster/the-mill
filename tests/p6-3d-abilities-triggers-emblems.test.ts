import { beforeAll, describe, expect, it } from 'vitest'

import '../server/engine/index.mjs'
import {
  activateGuardianAngelAction,
  activateKeywordAbility,
  activateLandAbility,
  discardCirclingVultures,
  resolvePendingKeywordChoice,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { noteAttacked } from '../shared/attacked-key.ts'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
  getCardSpell,
  getCardSpellSummary,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasKeyword,
} from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { replacedCounterAmount, replacedPlayerCounterAmount } from '../server/rules-state/counter-replacements.mjs'
import { applyStaticEntryCounters } from '../server/engine/entry-counters.mjs'
import { isPeaceTalksBlockingAttack, isPeaceTalksBlockingTarget, isPlayerCantGetCounters } from '../server/engine/domains/ability-grants-and-emblems.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'

const P6_3D_CARDS = [
  'Alaundo the Seer',
  'Dread Wight',
  "Duelist's Flame",
  'Mesmeric Sliver',
  'Scriv, the Obligator',
  'Tyvar the Bellicose',
  'Absolver Thrull',
  'Benediction of Moons',
  'Cry of Contrition',
  'Orzhov Pontiff',
  'Seize the Soul',
  'Widespread Panic',
  "Hazel's Brewmaster",
  'Marvin, Murderous Mimic',
  'Rex, Cyber-Hound',
  'Scheming Fence',
  'Sharkey, Tyrant of the Shire',
  'Iroh, Tea Master',
  'Jailbreak',
  'Obscura Interceptor',
  'Overcharged Amalgam',
  'Ravener',
  'Celestial Reunion',
  "Hulk's Thunderclap",
  'Molten Exhale',
  'Suncleanser',
  "Outlaws' Merriment",
  'Parapet Thrasher',
  'Season of Gathering',
  'Season of Weaving',
  'Araumi of the Dead Tide',
  "Graywater's Fixer",
  'Kitesail Skirmisher',
  'Sliver Gravemother',
  'Atalya, Samite Master',
  'Koma, Cosmos Serpent',
  'Marath, Will of the Wild',
  'Skinshifter',
  'Idris, Soul of the TARDIS',
  'Koh, the Face Stealer',
  'Symbiote Spider-Man',
  'Cuombajj Witches',
  'Diaochan, Artful Beauty',
  'Mogg Assassin',
  'Bronze Bombshell',
  'Inferno of the Star Mounts',
  'Phyrexian Devourer',
  'Karn, Living Legacy',
  'Ob Nixilis of the Black Oath',
  'Master Chef',
  'Scion of Halaster',
  'Baron Helmut Zemo',
  'Dragonkin Berserker',
  'Sinuous Striker',
  'Sunscourge Champion',
  'Skill Borrower',
  'Braided Net // Braided Quipu',
  'Galea, Kindler of Hope',
  'Thief of Existence',
  'Karplusan Minotaur',
  'Martyrdom',
  'Vesuvan Doppelganger',
  'Evil Twin',
  'Aboleth Spawn',
  'Guardian Angel',
  'The Sea Devils',
  'Havengul Lich',
  'Necrotic Ooze',
  'Grell Philosopher',
  'Peter Parker // Amazing Spider-Man',
  'Henzie "Toolbox" Torre',
  'Hatchery Sliver',
  'Criminal Past',
  'Yixlid Jailer',
  'The Eighth Doctor',
  'Dark Intimations',
  'The Enigma Jewel // Locus of Enlightenment',
  'Blood Sun',
  'Carth the Lion',
  'Bane, Lord of Darkness',
  'Brilliant Ultimatum',
  'Circling Vultures',
  'Imodane, the Pyrohammer',
  'Peace Talks',
  'Torrent of Lava',
  'Lightning Storm',
  'Psychic Battle',
  'Hofri Ghostforge',
  'Mythos of Illuna',
  'Regenerations Restored',
  'Firebender Ascension',
]

const SUPPORT_CARDS = [
  'Grizzly Bears',
  'Hill Giant',
  'Serra Angel',
  'Shivan Dragon',
  'Llanowar Elves',
  'Prodigal Sorcerer',
  'Sol Ring',
  'Lightning Bolt',
  'Counterspell',
  'Opt',
  'Divination',
  'Shock',
  'Short Sword',
  'Pacifism',
  'Honor of the Pure',
  'Reliquary Tower',
  'Evolving Wilds',
  'Forest',
  'Island',
  'Mountain',
  'Plains',
  'Swamp',
  'Isamaru, Hound of Konda',
  'Nicol Bolas, Planeswalker',
  'Jace Beleren',
  'Elvish Visionary',
  'Metallic Sliver',
  'Dark Ritual',
  'Phyrexian Obliterator',
  'Sengir Vampire',
  'Feral Hydra',
  'Walking Ballista',
  'Cunning Sparkmage',
  'Hunted Horror',
  'Chandra, Torch of Defiance',
]

let CARDS: Map<string, any>

beforeAll(async () => {
  CARDS = await loadCommanderCardMap([...P6_3D_CARDS, ...SUPPORT_CARDS])
})

function derived(g: ReturnType<typeof familyTable>, card: any) {
  refreshBattlefieldRuleEffects(g.seats, g.state)
  return deriveCardCharacteristics(card, g.state.continuousEffects ?? [], g.seats, g.state)
}

function makeCard(name: string, id: string, ownerSeatId = 1): any {
  const base = CARDS.get(name)
  if (!base) throw new Error(`Missing test card: ${name}`)
  return { ...structuredClone(base), id, ownerSeatId }
}

function drainSafe(g: ReturnType<typeof familyTable>, answers: any[] = [], maxSteps = 50, allowUnused = false) {
  const queue = [...answers]
  for (let i = 0; i < maxSteps; i += 1) {
    if (g.state.pendingKeywordChoice) {
      const choice = g.state.pendingKeywordChoice
      const opts = choice.decision?.options ?? choice.options ?? []
      const next = queue.shift()
      const first = opts[0]?.value ?? opts[0]?.id
      const res: any = choice.decision?.type === 'castOffer'
        ? (typeof next === 'string' && next !== 'decline'
          ? (() => {
            const opt = opts.find((o: any) => o.id === next)
            const cardObj = opt?.spellCard
            const castRes: any = castSpell(g.seats, g.state, choice.chooserSeatId, next, getCardSpell(cardObj), {}, getBattlefieldTriggeredAbilities, { sourceZone: choice.decision.sourceZone })
            expect(castRes.ok, castRes.error).toBe(true)
            return castRes
          })()
          : g.answer(choice.chooserSeatId, { value: 'decline' }))
        : Array.isArray(next)
          ? g.answer(choice.chooserSeatId, { values: next, cardIds: next })
          : g.answer(choice.chooserSeatId, { value: next ?? first ?? 'yes' })
      if (res?.events?.length) g.trigger(res.events)
      continue
    }
    if ((g.state.stack ?? []).length > 0) {
      g.resolve()
      continue
    }
    break
  }
  if (!allowUnused) expect(queue).toEqual([])
}

describe('P6.3D: Triggered, Activated, Modal, Emblem, Boast/Behold/Encore & Granted Abilities (91 cards)', () => {
  it('loads stored definitions for all 91 P6.3D cards with valid client-cast summaries', () => {
    for (const name of P6_3D_CARDS) {
      const card = CARDS.get(name)
      expect(card, `missing catalog card ${name}`).toBeTruthy()
      const spell = getCardSpell(card)
      expect(spell, `missing spell definition for ${name}`).toBeTruthy()
      const summary = getCardSpellSummary(card)
      expect(summary, `missing spell summary for ${name}`).toBeTruthy()
    }
  })

  // =========================================================================
  // Cluster 1: Cards #1-#6 (Alaundo, Dread Wight, Duelist's Flame, Mesmeric Sliver, Scriv, Tyvar)
  // =========================================================================
  it('#1 Alaundo the Seer: exiles card from hand with MV time counters, ticks other exiled cards, casts when last counter removed', () => {
    const g = familyTable(CARDS)
    const alaundo = g.put(1, 'Alaundo the Seer', 'alaundo')
    alaundo.enteredTurnNumber = 0
    g.seats[0].mainDeck.push(makeCard('Forest', 'draw1', 1))
    const bolt = makeCard('Lightning Bolt', 'bolt-hand', 1)
    g.seats[0].handCards.push(bolt)
    // Pre-existing exiled card with 1 time counter and Alaundo trigger
    const preExiled = makeCard('Grizzly Bears', 'bears-ex', 1)
    preExiled.timeCounters = 1
    preExiled.alaundoCastTriggerControllerSeatId = 1
    g.seats[0].exileCards.push(preExiled)

    const actRes = g.activate('alaundo', { index: 0 })
    expect(actRes.ok, actRes.error).toBe(true)
    if (actRes.events?.length) g.trigger(actRes.events)
    drainSafe(g, [['bolt-hand'], 'bears-ex'])
    // Bolt exiled with 1 time counter; bears ticked to 0 and cast (entering battlefield with haste!)
    const exiledBolt = g.seats[0].exileCards.find((c: any) => c.id === 'bolt-hand')
    expect(exiledBolt).toBeTruthy()
    expect(getCounterAmount(exiledBolt, 'time')).toBe(1)
    expect(g.find('bears-ex')).toBeTruthy()
  })

  it('#2 Dread Wight: paralyzes blocking/blocked creature at end of combat and grants {4} counter-removal ability', () => {
    const g = familyTable(CARDS)
    const wight = g.put(1, 'Dread Wight', 'wight')
    const bear = g.put(2, 'Grizzly Bears', 'bear')
    g.state.attackers = [{ cardId: 'wight', defenderSeatId: 2 }]
    g.state.blockers = [{ cardId: 'bear', attackerCardId: 'wight', attackerId: 'wight' }]
    g.trigger([{ type: 'end-of-combat-begins', cardId: 'wight', seatId: 1 }])
    g.drain()
    expect(getCounterAmount(bear, 'paralyzation')).toBe(1)
    expect(bear.rotation).toBe(90)
    const bearAbilities = getCardActivatedAbilityDefinition(bear, g.seats, { turnState: g.state })?.activatedAbilities ?? []
    expect(bearAbilities.length).toBeGreaterThanOrEqual(1)
    // Opponent activates {4}: remove paralyzation counter
    g.state.prioritySeatId = 2
    g.act('bear', { seatId: 2, index: 0 })
    expect(getCounterAmount(bear, 'paralyzation')).toBe(0)
    // Once counter is gone, granted ability is gone
    const afterAbilities = getCardActivatedAbilityDefinition(bear, g.seats, { turnState: g.state })?.activatedAbilities ?? []
    expect(afterAbilities.length).toBe(0)
  })

  it("#3 Duelist's Flame: pumps blocked creature +X/+0, trample, and grants combat-damage dig+free-cast trigger", () => {
    const g = familyTable(CARDS)
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    const blocker = g.put(2, 'Hill Giant', 'blocker')
    g.state.step = 'declareBlockers'
    g.state.attackers = [{ cardId: 'bear', defenderSeatId: 2 }]
    g.state.blockers = [{ cardId: 'blocker', attackerCardId: 'bear', attackerId: 'bear' }]
    g.run("Duelist's Flame", { targetCardId: 'bear' }, { xValue: 3 })
    const ch = derived(g, bear)
    expect(ch.power).toBe(5)
    expect(hasKeyword(ch, 'Trample')).toBe(true)
    expect((bear.copiedTriggeredAbilities ?? []).length).toBeGreaterThanOrEqual(1)
  })

  it('#4 Mesmeric Sliver: grants ETB fateseal 1 to all Slivers', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Mesmeric Sliver', 'mesmeric')
    g.seats[1].mainDeck.push(makeCard('Forest', 'opp-bot', 2), makeCard('Swamp', 'opp-top', 2))
    g.enter('Metallic Sliver', 'met-sliv', 1)
    expect(g.state.stack.length).toBeGreaterThanOrEqual(1)
    g.drain(['yes', ['opp-top']])
    expect(g.seats[1].mainDeck[0].id).toBe('opp-top')
  })

  it('#5 Scriv, the Obligator: creates attached Contract Aura token that pumps if attacking opponent or loses 2 life otherwise', () => {
    const g = familyTable(CARDS)
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    const oppLifeBefore = g.seats[1].lifeTotal
    g.enter('Scriv, the Obligator', 'scriv', 1)
    g.drain(['opp-bear'])
    const contract = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Contract' && c.attachedToCardId === 'opp-bear')
    expect(contract).toBeTruthy()
    // Opp bear attacks seat 1 (not an opponent of seat 1 -> seat 2 loses 2 life!)
    g.state.attackers = [{ cardId: 'opp-bear', defenderSeatId: 1 }]
    g.trigger([{ type: 'creature-attacks', cardId: 'opp-bear', seatId: 2, defenderSeatId: 1 }])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(oppLifeBefore - 2)
  })

  it('#6 Tyvar the Bellicose: grants deathtouch to attacking Elves and puts +1/+1 counters when Elf mana ability resolves', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Tyvar the Bellicose', 'tyvar')
    const elf = g.put(1, 'Llanowar Elves', 'elf')
    elf.enteredTurnNumber = 0
    g.state.attackers = [{ cardId: 'elf', defenderSeatId: 2 }]
    g.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['elf'] }])
    g.drain()
    expect(hasKeyword(derived(g, elf), 'Deathtouch')).toBe(true)
    // Activate Llanowar Elves mana ability -> triggers Tyvar's manaAbilityResolved trigger -> +1/+1 counter!
    g.act('elf', { index: 0 })
    expect(getCounterAmount(elf, '+1/+1')).toBe(1)
  })

  // =========================================================================
  // Cluster 2: Cards #7-#12 (Haunt: Absolver Thrull, Benediction of Moons, Cry of Contrition, Orzhov Pontiff, Seize the Soul; Widespread Panic)
  // =========================================================================
  it('#7-#11 Haunt cycle (Absolver Thrull, Benediction of Moons, Cry of Contrition, Orzhov Pontiff, Seize the Soul): CR 702.55 haunt on death/resolution and trigger when haunted creature dies', () => {
    // #7 Absolver Thrull: destroys enchantment on ETB and again when haunted creature dies
    const g1 = familyTable(CARDS)
    const thrull = g1.put(1, 'Absolver Thrull', 'thrull')
    const host = g1.put(2, 'Grizzly Bears', 'host')
    const ench = g1.put(2, 'Honor of the Pure', 'ench')
    g1.put(2, 'Pacifism', 'ench2')
    g1.kill('thrull')
    g1.drain(['host'])
    expect(g1.seats[0].exileCards.some((c: any) => c.id === 'thrull' && c.hauntsCardId === 'host')).toBe(true)
    g1.kill('host')
    g1.drain(['ench'])
    expect(g1.find('ench')).toBeUndefined()

    // #8 Benediction of Moons: gains life per player on cast and haunts creature
    const g2 = familyTable(CARDS)
    const host2 = g2.put(2, 'Grizzly Bears', 'host2')
    const startLife = g2.seats[0].lifeTotal
    g2.run('Benediction of Moons', {}, {}, ['host2'])
    expect(g2.seats[0].lifeTotal).toBe(startLife + 2)
    expect(g2.seats[0].exileCards.some((c: any) => c.name === 'Benediction of Moons' && c.hauntsCardId === 'host2')).toBe(true)
    g2.kill('host2')
    g2.drain()
    expect(g2.seats[0].lifeTotal).toBe(startLife + 4)

    // #9 Cry of Contrition: target player discards on cast and again when haunted creature dies
    const g3 = familyTable(CARDS)
    const host3 = g3.put(2, 'Grizzly Bears', 'host3')
    g3.seats[1].handCards.push(makeCard('Swamp', 'h1', 2), makeCard('Swamp', 'h2', 2))
    const cryRes = g3.cast('Cry of Contrition', { targetSeatId: 2 })
    expect(cryRes.ok, cryRes.error).toBe(true)
    if (cryRes.events?.length) g3.trigger(cryRes.events)
    drainSafe(g3, ['h1', 'host3'])
    expect(g3.seats[1].handCards.length).toBe(1)
    g3.kill('host3')
    g3.drain(['2', 'h2'])
    expect(g3.seats[1].handCards.length).toBe(0)

    // #10 Orzhov Pontiff: modal ETB and modal haunt-dies trigger
    const g4 = familyTable(CARDS)
    const pontiff = g4.put(1, 'Orzhov Pontiff', 'pontiff')
    const host4 = g4.put(2, 'Hill Giant', 'host4')
    const ally = g4.put(1, 'Grizzly Bears', 'ally')
    g4.kill('pontiff')
    g4.drain(['host4'])
    g4.kill('host4')
    g4.drain(['0']) // mode 0: creatures you control get +1/+1
    expect(derived(g4, ally).power).toBe(3)

    // #11 Seize the Soul: destroys nonwhite nonblack creature, makes Spirit token, haunts creature
    const g5 = familyTable(CARDS)
    const victim1 = g5.put(2, 'Grizzly Bears', 'vic1')
    const victim2 = g5.put(2, 'Hill Giant', 'vic2')
    const host5 = g5.put(2, 'Shivan Dragon', 'host5')
    g5.run('Seize the Soul', { targetCardId: 'vic1' }, {}, ['host5'])
    expect(g5.find('vic1')).toBeUndefined()
    expect(g5.tokens(1, 'Spirit').length).toBe(1)
    g5.kill('host5')
    g5.drain(['vic2'])
    expect(g5.find('vic2')).toBeUndefined()
    expect(g5.tokens(1, 'Spirit').length).toBe(2)
  })

  it('#12 Widespread Panic: triggers when spell/ability causes its controller to shuffle library', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Widespread Panic', 'panic')
    g.seats[0].handCards.push(makeCard('Mountain', 'm-hand', 1), makeCard('Forest', 'f-hand', 1))
    const ev: any = { type: 'library-shuffled', seatId: 1 }
    Object.defineProperty(ev, 'sourceControllerSeatId', { value: 1, enumerable: false, configurable: true })
    g.trigger([ev])
    g.drain([['m-hand']])
    expect(g.seats[0].mainDeck.at(-1)?.id).toBe('m-hand')
    // Negative case: opponent causes seat 1 to shuffle -> does NOT trigger!
    const ev2: any = { type: 'library-shuffled', seatId: 1 }
    Object.defineProperty(ev2, 'sourceControllerSeatId', { value: 2, enumerable: false, configurable: true })
    g.trigger([ev2])
    expect(g.state.stack.length).toBe(0)
  })

  // =========================================================================
  // Cluster 3: Cards #13-#17 (Dynamic Ability Inheritance: Hazel's Brewmaster, Marvin, Rex, Scheming Fence, Sharkey)
  // =========================================================================
  it("#13-#17 Dynamic ability inheritance (Hazel's Brewmaster, Marvin, Rex, Scheming Fence, Sharkey)", () => {
    // #13 Hazel's Brewmaster: Food token inherits activated ability of exiled creature card
    const g1 = familyTable(CARDS)
    const pinger = makeCard('Prodigal Sorcerer', 'ping-gy', 2)
    g1.seats[1].graveyardCards.push(pinger)
    g1.enter("Hazel's Brewmaster", 'hazel', 1)
    g1.drain(['ping-gy'])
    const food = g1.tokens(1, 'Food')[0]
    expect(food).toBeTruthy()
    const foodAb = getCardActivatedAbilityDefinition(food, g1.seats, { turnState: g1.state })?.activatedAbilities ?? []
    expect(foodAb.length).toBeGreaterThanOrEqual(2) // Food's own gain-life + Prodigal Sorcerer's ping!

    // #14 Marvin, Murderous Mimic: inherits activated abilities of other-named creatures you control
    const g2 = familyTable(CARDS)
    const marvin = g2.put(1, 'Marvin, Murderous Mimic', 'marvin')
    marvin.enteredTurnNumber = 0
    g2.put(1, 'Prodigal Sorcerer', 'sorc')
    const marvinAb = getCardActivatedAbilityDefinition(marvin, g2.seats, { turnState: g2.state })?.activatedAbilities ?? []
    expect(marvinAb.length).toBeGreaterThanOrEqual(1)
    g2.act('marvin', { index: 0, targetSeatId: 2 })
    expect(g2.seats[1].lifeTotal).toBe(19)

    // #15 Rex, Cyber-Hound: exiles graveyard creature with brain counter and inherits its activated abilities
    const g3 = familyTable(CARDS)
    const rex = g3.put(1, 'Rex, Cyber-Hound', 'rex')
    rex.enteredTurnNumber = 0
    g3.seats[0].energyCounters = 4
    g3.seats[1].graveyardCards.push(makeCard('Prodigal Sorcerer', 'rex-gy', 2))
    g3.act('rex', { index: 0, targetCardId: 'rex-gy' })
    const exiledSorc = g3.seats[1].exileCards.find((c: any) => c.id === 'rex-gy')
    expect(getCounterAmount(exiledSorc, 'brain')).toBe(1)
    const rexAb = getCardActivatedAbilityDefinition(rex, g3.seats, { turnState: g3.state })?.activatedAbilities ?? []
    expect(rexAb.length).toBeGreaterThanOrEqual(2) // Rex's own + Prodigal Sorcerer's ping

    // #16 Scheming Fence: chooses permanent on entry, disables its activated abilities, inherits non-loyalty abilities
    const g4 = familyTable(CARDS)
    const oppRing = g4.put(2, 'Sol Ring', 'opp-ring')
    g4.run('Scheming Fence', {}, {}, [['opp-ring']])
    const fence = g4.seats[0].battlefieldCards.find((c: any) => c.name === 'Scheming Fence')
    expect(fence?.schemingFenceChosenCardId).toBe('opp-ring')
    // Opponent cannot activate Sol Ring!
    const blocked = g4.activate('opp-ring', { seatId: 2, index: 0 })
    expect(blocked.ok).toBe(false)
    // Fence has Sol Ring's ability!
    const fenceAb = getCardActivatedAbilityDefinition(fence, g4.seats, { turnState: g4.state })?.activatedAbilities ?? []
    expect(fenceAb.length).toBeGreaterThanOrEqual(1)

    // #17 Sharkey, Tyrant of the Shire: disables opponent land nonmana abilities & inherits them
    const g5 = familyTable(CARDS)
    const sharkey = g5.put(1, 'Sharkey, Tyrant of the Shire', 'sharkey')
    sharkey.enteredTurnNumber = 0
    const oppWilds = g5.put(2, 'Evolving Wilds', 'opp-wilds')
    const blockedWilds = g5.activate('opp-wilds', { seatId: 2, index: 0 })
    expect(blockedWilds.ok).toBe(false)
    const sharkeyAb = getCardActivatedAbilityDefinition(sharkey, g5.seats, { turnState: g5.state })?.activatedAbilities ?? []
    expect(sharkeyAb.length).toBeGreaterThanOrEqual(1)
  })

  // =========================================================================
  // Cluster 4: Cards #18-#22 (Reflexive & Stack Triggers: Iroh, Jailbreak, Obscura Interceptor, Overcharged Amalgam, Ravener)
  // =========================================================================
  it('#18-#22 Iroh, Jailbreak, Obscura Interceptor, Overcharged Amalgam, Ravener', () => {
    // #18 Iroh, Tea Master: ETB Food, begin combat donates permanent & creates Ally with +1/+1 counter per owned opp-controlled permanent
    const g1 = familyTable(CARDS)
    g1.put(1, 'Iroh, Tea Master', 'iroh')
    g1.enter('Iroh, Tea Master', 'iroh2', 1)
    g1.drain()
    expect(g1.tokens(1, 'Food').length).toBeGreaterThanOrEqual(1)

    // #19 Jailbreak: returns opponent graveyard permanent under their control, then reflexively returns <= MV permanent from yours
    const g2 = familyTable(CARDS)
    g2.seats[1].graveyardCards.push(makeCard('Hill Giant', 'opp-giant', 2)) // MV 4
    g2.seats[0].graveyardCards.push(makeCard('Grizzly Bears', 'my-bear', 1)) // MV 2 <= 4
    g2.run('Jailbreak', { targetCardId: 'opp-giant' }, {}, ['my-bear'])
    expect(g2.seatOf('opp-giant')).toBe(2)
    expect(g2.seatOf('my-bear')).toBe(1)

    // #20 Obscura Interceptor: connives on ETB and reflexively bounces spell on stack
    const g3 = familyTable(CARDS)
    g3.seats[0].mainDeck.push(makeCard('Island', 'draw-u', 1))
    g3.seats[0].handCards.push(makeCard('Lightning Bolt', 'disc-b', 1), makeCard('Mountain', 'disc-m', 1))
    const spellRes = g3.cast('Opt', {}, {}, 2)
    expect(spellRes.ok, spellRes.error).toBe(true)
    const divStackId = g3.state.stack[0].id
    g3.enter('Obscura Interceptor', 'obscura', 1)
    g3.drain(['disc-b', divStackId])
    expect(getCounterAmount(g3.find('obscura'), '+1/+1')).toBe(1)
    expect(g3.seats[1].handCards.some((c: any) => c.name === 'Opt')).toBe(true)

    // #21 Overcharged Amalgam: exploits creature on ETB -> counters spell on stack
    const g4 = familyTable(CARDS)
    g4.put(1, 'Grizzly Bears', 'fodder')
    const sp = g4.cast('Opt', {}, {}, 2)
    expect(sp.ok, sp.error).toBe(true)
    const targetStackId = g4.state.stack[0].id
    g4.enter('Overcharged Amalgam', 'amalgam', 1)
    drainSafe(g4, [['fodder'], targetStackId])
    expect(g4.find('fodder')).toBeUndefined()
    expect(g4.state.stack.length).toBe(0)
    expect(g4.seats[1].graveyardCards.some((c: any) => c.name === 'Opt')).toBe(true)

    // #22 Ravener: ETB forces target creature to attack target opponent this turn if able
    const g5 = familyTable(CARDS)
    const oppBear = g5.put(2, 'Grizzly Bears', 'rav-bear')
    g5.enter('Ravener', 'ravener', 1)
    g5.drain(['rav-bear', '2'])
    expect(oppBear.mustAttackThisTurnTurnNumber).toBe(g5.state.turnNumber)
    expect(oppBear.mustAttackSeatId).toBe(2)
  })

  // =========================================================================
  // Cluster 5: Cards #23-#25 (Behold: Celestial Reunion, Hulk's Thunderclap, Molten Exhale)
  // =========================================================================
  it("#23-#25 Behold cards (Celestial Reunion, Hulk's Thunderclap, Molten Exhale)", () => {
    // #23 Celestial Reunion: without behold -> puts into hand; with behold 2 Dragons -> onto battlefield!
    const g1 = familyTable(CARDS)
    g1.seats[0].mainDeck.push(makeCard('Shivan Dragon', 'lib-drag', 1))
    g1.run('Celestial Reunion', {}, { xValue: 6 }, ['lib-drag'])
    expect(g1.seats[0].handCards.some((c: any) => c.id === 'lib-drag')).toBe(true)

    const g1b = familyTable(CARDS)
    g1b.put(1, 'Shivan Dragon', 'd1')
    g1b.put(1, 'Shivan Dragon', 'd2')
    g1b.seats[0].mainDeck.push(makeCard('Shivan Dragon', 'lib-drag2', 1))
    g1b.run('Celestial Reunion', {}, { xValue: 6, celestialReunionType: 'Dragon', beheldCardIds: ['d1', 'd2'] }, ['lib-drag2'])
    expect(g1b.find('lib-drag2')).toBeTruthy()

    // #24 Hulk's Thunderclap: punch deals power damage to target creature
    const g2 = familyTable(CARDS)
    g2.put(1, 'Hill Giant', 'my-giant')
    g2.put(2, 'Grizzly Bears', 'opp-bear')
    g2.run("Hulk's Thunderclap", { targetCardId: 'my-giant', secondTargetCardId: 'opp-bear' })
    expect(g2.find('opp-bear')).toBeUndefined()

    // #25 Molten Exhale: deals 4 damage to target creature
    const g3 = familyTable(CARDS)
    g3.put(2, 'Hill Giant', 'mh-giant')
    g3.run('Molten Exhale', { targetCardId: 'mh-giant' })
    expect(g3.find('mh-giant')).toBeUndefined()
  })

  // =========================================================================
  // Cluster 6: Cards #26-#30 (Modal/Random/Pawprint: Suncleanser, Outlaws' Merriment, Parapet Thrasher, Season of Gathering, Season of Weaving)
  // =========================================================================
  it("#26-#30 Modal, Random & Pawprint (Suncleanser, Outlaws' Merriment, Parapet Thrasher, Seasons)", () => {
    // #26 Suncleanser: Mode 1 removes counters from creature & prohibits; Mode 2 removes player counters & prohibits
    const g1 = familyTable(CARDS)
    const oppBear = g1.put(2, 'Grizzly Bears', 'sc-bear')
    adjustPermanentCounter(oppBear, '+1/+1', 3)
    g1.enter('Suncleanser', 'sc1', 1)
    g1.drain(['0', 'sc-bear'])
    expect(getCounterAmount(oppBear, '+1/+1')).toBe(0)
    expect(replacedCounterAmount(g1.seats, g1.state, g1.seats[1], oppBear, '+1/+1', 2).amount).toBe(0)

    const g1b = familyTable(CARDS)
    g1b.seats[1].energyCounters = 5
    g1b.enter('Suncleanser', 'sc2', 1)
    g1b.drain(['1', '2'])
    expect(g1b.seats[1].energyCounters).toBe(0)
    expect(isPlayerCantGetCounters(g1b.seats, g1b.state, 2)).toBe(true)
    expect(replacedPlayerCounterAmount(g1b.seats, g1b.state, g1b.seats[1], 'energy', 3)).toBe(0)

    // #27 Outlaws' Merriment: creates one of 3 RW Human tokens at random on upkeep
    const g2 = familyTable(CARDS)
    g2.put(1, "Outlaws' Merriment", 'merriment')
    g2.trigger([{ type: 'upkeep-begins', cardId: 'merriment', seatId: 1 }])
    drainSafe(g2, ['2'], 50, true)
    const rwTokens = g2.seats[0].battlefieldCards.filter((c: any) => c.isToken)
    expect(rwTokens.length).toBe(1)

    // #28 Parapet Thrasher: triggers on Dragon combat damage to opponent, modes not chosen this turn
    const g3 = familyTable(CARDS)
    g3.put(1, 'Parapet Thrasher', 'thrasher')
    g3.put(2, 'Sol Ring', 'opp-art')
    g3.trigger([{ type: 'damage-dealt', sourceCardId: 'thrasher', sourceControllerSeatId: 1, targetSeatId: 2, amount: 4, combatDamage: true }])
    g3.drain(['0', 'opp-art'])
    expect(g3.find('opp-art')).toBeUndefined()

    // #29 Season of Gathering: Pawprint budget 5 allows choosing mode 0 (1P) twice + mode 2 (3P) = 5P; rejects > 5P!
    const g4 = familyTable(CARDS)
    const bear4 = g4.put(1, 'Grizzly Bears', 'gath-bear')
    g4.seats[0].mainDeck.push(
      makeCard('Forest', 'f1', 1), makeCard('Forest', 'f2', 1),
      makeCard('Forest', 'f3', 1), makeCard('Forest', 'f4', 1), makeCard('Forest', 'f5', 1),
    )
    const overBudget = g4.cast('Season of Gathering', {}, { modeIndexes: [2, 2] }) // 3+3 = 6 > 5!
    expect(overBudget.ok).toBe(false)
    const handBefore = g4.seats[0].handCards.length
    g4.run('Season of Gathering', {}, { modeIndexes: [0, 0, 2] })
    expect(getCounterAmount(bear4, '+1/+1')).toBe(2)
    expect(g4.seats[0].handCards.length).toBe(handBefore + 4) // 2/2 + two +1/+1 counters = power 4 -> drew 4!

    // #30 Season of Weaving: Pawprint budget 5 (e.g. 5x mode 0 draw OR mode 1 copy + mode 2 bounce)
    const g5 = familyTable(CARDS)
    g5.put(1, 'Grizzly Bears', 'w-bear')
    g5.seats[0].mainDeck.push(makeCard('Island', 'u1', 1), makeCard('Island', 'u2', 1))
    const hBefore = g5.seats[0].handCards.length
    g5.run('Season of Weaving', {}, { modeIndexes: [0, 0, 1] })
    expect(g5.seats[0].handCards.length).toBe(hBefore + 2)
    expect(g5.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears').length).toBe(2)
  })

  // =========================================================================
  // Cluster 7: Cards #31-#34 (Encore: Araumi, Graywater's Fixer, Kitesail Skirmisher, Sliver Gravemother)
  // =========================================================================
  it("#31-#34 Encore cards (Araumi, Graywater's Fixer, Kitesail Skirmisher, Sliver Gravemother)", () => {
    // #31 Araumi: exiles N cards (= opponents) from graveyard, grants encore = mana cost to target graveyard creature
    const g1 = familyTable(CARDS)
    const araumi = g1.put(1, 'Araumi of the Dead Tide', 'araumi')
    araumi.enteredTurnNumber = 0
    g1.seats[0].graveyardCards.push(
      makeCard('Grizzly Bears', 'ar-target', 1),
      makeCard('Swamp', 'ar-cost1', 1),
    )
    g1.act('araumi', { index: 0, targetCardId: 'ar-target', costPayments: [{ cardIds: ['ar-cost1'] }] })
    const targetCard = g1.seats[0].graveyardCards.find((c: any) => c.id === 'ar-target')
    expect(targetCard?.grantedEncoreUntilTurnNumber).toBe(g1.state.turnNumber)
    // Activate granted encore!
    g1.mana()
    const encRes: any = activateKeywordAbility(g1.seats, g1.state, 1, 'ar-target', 'encore')
    expect(encRes.ok, encRes.error).toBe(true)
    g1.drain()
    expect(g1.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'Grizzly Bears')).toBe(true)

    // #32 Graywater's Fixer: grants outlaw creatures in graveyard encore {X} = MV
    const g2 = familyTable(CARDS)
    g2.put(1, "Graywater's Fixer", 'fixer')
    g2.seats[0].graveyardCards.push(makeCard('Henzie "Toolbox" Torre', 'outlaw-gy', 1))
    g2.mana()
    const enc2: any = activateKeywordAbility(g2.seats, g2.state, 1, 'outlaw-gy', 'encore')
    expect(enc2.ok, enc2.error).toBe(true)
    g2.drain()
    expect(g2.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'Henzie "Toolbox" Torre')).toBe(true)

    // #33 Kitesail Skirmisher: attack trigger grants flying to another creature attacking same defender
    const g3 = familyTable(CARDS)
    g3.put(1, 'Kitesail Skirmisher', 'skirm')
    const buddy = g3.put(1, 'Grizzly Bears', 'buddy')
    g3.state.attackers = [
      { cardId: 'skirm', defenderSeatId: 2 },
      { cardId: 'buddy', defenderSeatId: 2 },
    ]
    g3.trigger([{ type: 'creature-attacks', cardId: 'skirm', seatId: 1, defenderSeatId: 2 }])
    g3.drain(['buddy'])
    expect(hasKeyword(derived(g3, buddy), 'Flying')).toBe(true)

    // #34 Sliver Gravemother: legend rule doesn't apply to your Slivers + Slivers in graveyard have encore {X}
    const g4 = familyTable(CARDS)
    g4.put(1, 'Sliver Gravemother', 'gm1')
    g4.put(1, 'Sliver Gravemother', 'gm2')
    performStateBasedActions(g4.seats, g4.state)
    expect(g4.find('gm1')).toBeTruthy()
    expect(g4.find('gm2')).toBeTruthy()
    g4.seats[0].graveyardCards.push(makeCard('Metallic Sliver', 'ms-gy', 1))
    g4.mana()
    const enc4: any = activateKeywordAbility(g4.seats, g4.state, 1, 'ms-gy', 'encore')
    expect(enc4.ok, enc4.error).toBe(true)
    g4.drain()
    expect(g4.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'Metallic Sliver')).toBe(true)
  })

  // =========================================================================
  // Cluster 8: Cards #35-#38 (Modal Activated: Atalya, Koma, Marath, Skinshifter)
  // =========================================================================
  it('#35-#38 Modal activated abilities (Atalya, Koma, Marath, Skinshifter)', () => {
    const actModal = (g: ReturnType<typeof familyTable>, cardId: string, modeIndex: number, opts: any = {}) => {
      g.mana()
      const res: any = activateLandAbility(
        g.seats, g.state, opts.seatId ?? 1, cardId, opts.index ?? 0,
        opts.targetCardId, opts.xValue, opts.targetSeatId,
        undefined, undefined, undefined, undefined, undefined, opts.additionalPermanentCostCardIds,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        modeIndex,
      )
      expect(res.ok, res.error).toBe(true)
      if (res.events) g.trigger(res.events)
      g.drain(opts.answers ?? [])
    }
    // #35 Atalya: mode 1 gains X life (spending only white mana on X)
    const g1 = familyTable(CARDS)
    const atalya = g1.put(1, 'Atalya, Samite Master', 'atalya')
    atalya.enteredTurnNumber = 0
    const lifeBefore = g1.seats[0].lifeTotal
    actModal(g1, 'atalya', 1, { xValue: 3 })
    expect(g1.seats[0].lifeTotal).toBe(lifeBefore + 3)

    // #36 Koma, Cosmos Serpent: creates Koma's Coil on upkeep; sacrifices Serpent to tap+disable or gain indestructible
    const g2 = familyTable(CARDS)
    const koma = g2.put(1, 'Koma, Cosmos Serpent', 'koma')
    g2.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
    g2.drain()
    const coil = g2.tokens(1, "Koma's Coil")[0]
    expect(coil).toBeTruthy()
    actModal(g2, 'koma', 1, { additionalPermanentCostCardIds: [coil.id] })
    expect(hasKeyword(derived(g2, koma), 'Indestructible')).toBe(true)

    // #37 Marath, Will of the Wild: enters with +1/+1 counters = mana spent, modal X >= 1
    const g3 = familyTable(CARDS)
    g3.run('Marath, Will of the Wild')
    const marath = g3.seats[0].battlefieldCards.find((c: any) => c.name === 'Marath, Will of the Wild')
    expect(getCounterAmount(marath, '+1/+1')).toBe(3)
    const oppLife = g3.seats[1].lifeTotal
    actModal(g3, marath.id, 1, { xValue: 2, targetSeatId: 2 })
    expect(getCounterAmount(marath, '+1/+1')).toBe(1)
    expect(g3.seats[1].lifeTotal).toBe(oppLife - 2)

    // #38 Skinshifter: {G} once per turn modal shapeshift (4/4 Rhino trample / 2/2 Bird flying / 0/8 Plant)
    const g4 = familyTable(CARDS)
    const skin = g4.put(1, 'Skinshifter', 'skin')
    actModal(g4, 'skin', 0)
    const ch = derived(g4, skin)
    expect(ch.power).toBe(4)
    expect(ch.toughness).toBe(4)
    expect(hasKeyword(ch, 'Trample')).toBe(true)
    // Second activation same turn rejected (once per turn)
    const second: any = activateLandAbility(g4.seats, g4.state, 1, 'skin', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 0)
    expect(second.ok).toBe(false)
  })

  // =========================================================================
  // Cluster 9: Cards #39-#41 (Idris, Koh, Symbiote Spider-Man)
  // =========================================================================
  it('#39-#41 Idris, Koh, Symbiote Spider-Man', () => {
    // #39 Idris: imprints artifact, gets +X/+X = MV and inherits activated abilities
    const g1 = familyTable(CARDS)
    g1.put(1, 'Sol Ring', 'idris-ring')
    g1.put(1, 'Short Sword', 'idris-sword')
    g1.enter('Idris, Soul of the TARDIS', 'idris', 1)
    g1.drain([['idris-ring']])
    const idris = g1.find('idris')
    expect(g1.find('idris-ring')).toBeUndefined()
    expect(derived(g1, idris).power).toBe(4) // 3/3 + MV 1 = 4/4
    const idrisAb = getCardActivatedAbilityDefinition(idris, g1.seats, { turnState: g1.state })?.activatedAbilities ?? []
    expect(idrisAb.length).toBeGreaterThanOrEqual(1)

    // #40 Koh, the Face Stealer: exiles creature, Pay 1 life chooses exiled card, inherits its abilities
    const g2 = familyTable(CARDS)
    const koh = g2.put(1, 'Koh, the Face Stealer', 'koh')
    koh.enteredTurnNumber = 0
    g2.put(2, 'Prodigal Sorcerer', 'koh-sorc')
    g2.trigger([{ type: 'permanent-entered', cardId: 'koh', seatId: 1, cardName: 'Koh, the Face Stealer', typeLine: koh.type_line }])
    g2.drain(['koh-sorc'])
    g2.act('koh', { index: 0 })
    expect(koh.kohChosenExiledCardId).toBe('koh-sorc')
    const kohAb = getCardActivatedAbilityDefinition(koh, g2.seats, { turnState: g2.state })?.activatedAbilities ?? []
    expect(kohAb.length).toBeGreaterThanOrEqual(2)

    // #41 Symbiote Spider-Man: graveyard Find New Host grants +1/+1 counter and combat-damage trigger
    const g3 = familyTable(CARDS)
    const bear3 = g3.put(1, 'Grizzly Bears', 'sym-bear')
    g3.seats[0].graveyardCards.push(makeCard('Symbiote Spider-Man', 'sym-gy', 1))
    g3.act('sym-gy', { index: 0, targetCardId: 'sym-bear', hybrid: ['blue'] })
    expect(getCounterAmount(bear3, '+1/+1')).toBe(1)
    expect((bear3.copiedTriggeredAbilities ?? []).length).toBeGreaterThanOrEqual(1)
  })

  // =========================================================================
  // Cluster 10: Cards #42-#45 (Opponent-Choice Targeting & State-Triggered: Cuombajj Witches, Diaochan, Mogg Assassin, Bronze Bombshell)
  // =========================================================================
  it('#42-#45 Cuombajj Witches, Diaochan, Mogg Assassin, Bronze Bombshell', () => {
    // #42 Cuombajj Witches: deals 1 to your target and 1 to opponent's target
    const g1 = familyTable(CARDS)
    const witches = g1.put(1, 'Cuombajj Witches', 'witches')
    witches.enteredTurnNumber = 0
    g1.act('witches', { index: 0, targetSeatId: 2 }, ['1'])
    expect(g1.seats[1].lifeTotal).toBe(19)
    expect(g1.seats[0].lifeTotal).toBe(19)

    // #43 Diaochan: destroys your creature and opponent's chosen creature (only before attackers on your turn)
    const g2 = familyTable(CARDS)
    const diao = g2.put(1, 'Diaochan, Artful Beauty', 'diao')
    diao.enteredTurnNumber = 0
    g2.put(2, 'Grizzly Bears', 'd-b1')
    g2.put(1, 'Hill Giant', 'd-b2')
    g2.state.step = 'precombatMain'
    g2.act('diao', { index: 0, targetCardId: 'd-b1' }, ['d-b2'])
    expect(g2.find('d-b1')).toBeUndefined()
    expect(g2.find('d-b2')).toBeUndefined()

    // #44 Mogg Assassin: opponent chooses target, flips coin, destroys one of the two
    const g3 = familyTable(CARDS)
    const mogg = g3.put(1, 'Mogg Assassin', 'mogg')
    mogg.enteredTurnNumber = 0
    g3.put(2, 'Grizzly Bears', 'm-opp')
    g3.put(1, 'Hill Giant', 'm-mine')
    g3.act('mogg', { index: 0, targetCardId: 'm-opp' }, ['m-mine'])
    const surviving = [g3.find('m-opp'), g3.find('m-mine')].filter(Boolean).length
    expect(surviving).toBe(1)

    // #45 Bronze Bombshell: state-triggered sacrifice + 7 damage when controlled by non-owner
    const g4 = familyTable(CARDS)
    const bomb = g4.put(2, 'Bronze Bombshell', 'bomb')
    bomb.ownerSeatId = 1 // seat 1 owns it, seat 2 controls it!
    performStateBasedActions(g4.seats, g4.state)
    g4.trigger([{ type: 'state-check' }])
    g4.drain()
    expect(g4.find('bomb')).toBeUndefined()
    expect(g4.seats[1].lifeTotal).toBe(13)
  })

  // =========================================================================
  // Cluster 11: Cards #46-#49 (Inferno, Phyrexian Devourer, Karn Living Legacy, Ob Nixilis Black Oath)
  // =========================================================================
  it('#46-#49 Inferno of the Star Mounts, Phyrexian Devourer, Karn Living Legacy, Ob Nixilis of the Black Oath', () => {
    // #46 Inferno of the Star Mounts: pumping to power 20 triggers 20 damage to any target!
    const g1 = familyTable(CARDS)
    const inf = g1.put(1, 'Inferno of the Star Mounts', 'inf')
    adjustPermanentCounter(inf, '+1/+1', 13) // 6 + 13 = 19 power
    g1.act('inf', { index: 0 }, ['2']) // becomes 20!
    expect(g1.seats[1].lifeTotal).toBe(0)

    // #47 Phyrexian Devourer: exile top card puts MV +1/+1 counters; power >= 7 triggers sacrifice
    const g2 = familyTable(CARDS)
    const dev = g2.put(1, 'Phyrexian Devourer', 'dev')
    g2.seats[0].mainDeck.push(makeCard('Shivan Dragon', 'top-drag', 1)) // MV 6 -> 1+6 = 7 power!
    g2.act('dev', { index: 0 })
    expect(g2.seats[0].exileCards.some((c: any) => c.id === 'top-drag')).toBe(true)
    g2.trigger([{ type: 'state-check' }])
    g2.drain()
    expect(g2.find('dev')).toBeUndefined()

    // #48 Karn, Living Legacy: +1 tapped Powerstone, -1 pay mana & look top, -7 emblem with activated ability!
    const g3 = familyTable(CARDS)
    const karn = g3.put(1, 'Karn, Living Legacy', 'karn')
    adjustPermanentCounter(karn, 'loyalty', 8)
    g3.act('karn', { index: 0 }) // +1 Powerstone
    const ps = g3.tokens(1, 'Powerstone')[0]
    expect(ps).toBeTruthy()
    expect(ps.rotation).toBe(90)
    // -7 emblem (new turn so loyalty can be activated again)
    g3.state.turnNumber += 1
    g3.state.step = 'precombatMain'
    g3.state.activeSeatId = 1
    g3.state.prioritySeatId = 1
    g3.act('karn', { index: 2 }) // -7 emblem
    expect((g3.seats[0].emblems ?? []).length).toBe(1)
    ps.rotation = 0 // untap Powerstone
    const embId = g3.seats[0].emblems[0].id
    g3.act(embId, { index: 0, targetSeatId: 2, costPayments: [{ cardIds: [ps.id] }] })
    expect(g3.seats[1].lifeTotal).toBe(19)

    // #49 Ob Nixilis of the Black Oath: +2 drain, -2 Demon + lose 2, -8 emblem with activated sac->life+draw!
    const g4 = familyTable(CARDS)
    const ob = g4.put(1, 'Ob Nixilis of the Black Oath', 'ob')
    adjustPermanentCounter(ob, 'loyalty', 10)
    g4.act('ob', { index: 2 }) // -8 emblem
    expect((g4.seats[0].emblems ?? []).length).toBe(1)
    g4.put(1, 'Hill Giant', 'ob-giant') // power 3
    g4.seats[0].mainDeck.push(makeCard('Swamp', 'd1', 1), makeCard('Swamp', 'd2', 1), makeCard('Swamp', 'd3', 1))
    const obLife = g4.seats[0].lifeTotal
    const obHand = g4.seats[0].handCards.length
    g4.mana()
    g4.act(g4.seats[0].emblems[0].id, { index: 0, costPayments: [{ cardIds: ['ob-giant'] }] })
    expect(g4.seats[0].lifeTotal).toBe(obLife + 3)
    expect(g4.seats[0].handCards.length).toBe(obHand + 3)
  })

  // =========================================================================
  // Cluster 12: Cards #50-#55 (Backgrounds, Boast, Eternalize: Master Chef, Scion of Halaster, Zemo, Dragonkin Berserker, Sinuous Striker, Sunscourge Champion)
  // =========================================================================
  it('#50-#55 Master Chef, Scion of Halaster, Baron Helmut Zemo, Dragonkin Berserker, Sinuous Striker, Sunscourge Champion', () => {
    // #50 Master Chef: Commander gets +1/+1 entry counter AND other creatures get +1/+1 while commander is on battlefield
    const g1 = familyTable(CARDS)
    g1.put(1, 'Master Chef', 'chef')
    const cmdr = makeCard('Isamaru, Hound of Konda', 'cmdr', 1)
    cmdr.isCommander = true
    g1.seats[0].battlefieldCards.push(cmdr)
    applyStaticEntryCounters(g1.seats, g1.state, g1.seats[0], cmdr)
    expect(getCounterAmount(cmdr, '+1/+1')).toBe(1)
    const other = makeCard('Grizzly Bears', 'other-c', 1)
    g1.seats[0].battlefieldCards.push(other)
    applyStaticEntryCounters(g1.seats, g1.state, g1.seats[0], other)
    expect(getCounterAmount(other, '+1/+1')).toBe(1)

    // #51 Scion of Halaster: first draw each turn replaced while commander on battlefield
    const g2 = familyTable(CARDS)
    g2.put(1, 'Scion of Halaster', 'scion')
    const cmdr2 = g2.put(1, 'Isamaru, Hound of Konda', 'cmdr2')
    cmdr2.isCommander = true
    g2.seats[0].mainDeck.push(makeCard('Swamp', 'sc-b', 1), makeCard('Island', 'sc-t', 1))
    g2.run('Opt', {}, {}, [['sc-b']]) // triggers draw -> Scion replacement!
    expect((g2.state as any)[Symbol.for('p63dScionDrawUsedTurn')]?.seats?.[1]).toBe(true)
    expect(g2.seats[0].graveyardCards.some((c: any) => c.id === 'sc-b')).toBe(true)

    // #52 Baron Helmut Zemo: connives on black spell from hand + Boast exiling 15+ B symbols copies & casts up to 3 free
    const g3 = familyTable(CARDS)
    const zemo = g3.put(1, 'Baron Helmut Zemo', 'zemo')
    noteAttacked(g3.state, zemo)
    g3.seats[0].mainDeck.push(makeCard('Swamp', 'z-draw', 1))
    g3.seats[0].handCards.push(makeCard('Lightning Bolt', 'z-disc', 1), makeCard('Swamp', 'z-keep', 1))
    g3.run('Dark Ritual', {}, {}, ['z-disc'])
    expect(getCounterAmount(zemo, '+1/+1')).toBe(1) // connived!
    // 4x Phyrexian Obliterator ({B}{B}{B}{B} each = 16 black symbols >= 15!)
    g3.seats[0].graveyardCards.push(
      makeCard('Phyrexian Obliterator', 'ob1', 1),
      makeCard('Phyrexian Obliterator', 'ob2', 1),
      makeCard('Phyrexian Obliterator', 'ob3', 1),
      makeCard('Phyrexian Obliterator', 'ob4', 1),
    )
    const boastRes: any = activateKeywordAbility(
      g3.seats, g3.state, 1, 'zemo', 'boast',
      undefined, [], [], undefined, ['ob1', 'ob2', 'ob3', 'ob4'],
    )
    expect(boastRes.ok, boastRes.error).toBe(true)
    drainSafe(g3, ['ob1', '__done__'])
    expect(g3.seats[0].battlefieldCards.some((c: any) => c.name === 'Phyrexian Obliterator')).toBe(true)

    // #53 Dragonkin Berserker: boast costs {1} less per Dragon you control; creates 5/5 Dragon
    const g4 = familyTable(CARDS)
    const berk = g4.put(1, 'Dragonkin Berserker', 'berk')
    noteAttacked(g4.state, berk)
    g4.put(1, 'Shivan Dragon', 'drg1')
    g4.put(1, 'Shivan Dragon', 'drg2')
    g4.put(1, 'Shivan Dragon', 'drg3')
    g4.put(1, 'Shivan Dragon', 'drg4') // 4 Dragons -> {4}{R} reduced to {R}!
    for (const c of Object.keys(g4.seats[0].manaCounters)) g4.seats[0].manaCounters[c] = 0
    g4.seats[0].manaCounters.red = 1
    const berkRes: any = activateKeywordAbility(g4.seats, g4.state, 1, 'berk', 'boast')
    expect(berkRes.ok, berkRes.error).toBe(true)
    g4.drain()
    expect(g4.tokens(1, 'Dragon').length).toBe(1)

    // #54 Sinuous Striker & #55 Sunscourge Champion: Eternalize requires discarding a card!
    const g5 = familyTable(CARDS)
    g5.seats[0].graveyardCards.push(makeCard('Sinuous Striker', 'ss-gy', 1))
    g5.seats[0].handCards.push(makeCard('Island', 'ss-disc', 1))
    g5.mana()
    const noDisc: any = activateKeywordAbility(g5.seats, g5.state, 1, 'ss-gy', 'eternalize')
    expect(noDisc.ok).toBe(false)
    const withDisc: any = activateKeywordAbility(g5.seats, g5.state, 1, 'ss-gy', 'eternalize', undefined, [], [], undefined, [], 'ss-disc')
    expect(withDisc.ok, withDisc.error).toBe(true)
    g5.drain()
    expect(g5.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'Sinuous Striker')).toBe(true)

    const g6 = familyTable(CARDS)
    g6.seats[0].graveyardCards.push(makeCard('Sunscourge Champion', 'sc-gy', 1))
    g6.seats[0].handCards.push(makeCard('Plains', 'sc-disc', 1))
    const lifeBefore6 = g6.seats[0].lifeTotal
    g6.mana()
    const scRes: any = activateKeywordAbility(g6.seats, g6.state, 1, 'sc-gy', 'eternalize', undefined, [], [], undefined, [], 'sc-disc')
    expect(scRes.ok, scRes.error).toBe(true)
    g6.drain()
    expect(g6.seats[0].lifeTotal).toBe(lifeBefore6 + 4) // 4/4 Eternalize token ETB gains 4 life!
  })

  // =========================================================================
  // Cluster 13: Cards #56-#65 (Skill Borrower, Braided Net, Galea, Thief of Existence, Karplusan Minotaur, Martyrdom, Vesuvan Doppelganger, Evil Twin, Aboleth Spawn, Guardian Angel)
  // =========================================================================
  it('#56-#65 Skill Borrower, Braided Net, Galea, Thief of Existence, Karplusan Minotaur, Martyrdom, Clones, Aboleth Spawn, Guardian Angel', () => {
    // #56 Skill Borrower: inherits activated abilities of top artifact/creature of library
    const g1 = familyTable(CARDS)
    const sb = g1.put(1, 'Skill Borrower', 'sb')
    sb.enteredTurnNumber = 0
    g1.seats[0].mainDeck.push(makeCard('Prodigal Sorcerer', 'sb-top', 1))
    const sbAb = getCardActivatedAbilityDefinition(sb, g1.seats, { turnState: g1.state })?.activatedAbilities ?? []
    expect(sbAb.length).toBeGreaterThanOrEqual(1)

    // #57 Braided Net // Braided Quipu: enters with 3 net counters, taps & disables activated abilities while tapped
    const g2 = familyTable(CARDS)
    g2.put(2, 'Prodigal Sorcerer', 'net-sorc')
    g2.run('Braided Net // Braided Quipu')
    const net = g2.seats[0].battlefieldCards.find((c: any) => c.name === 'Braided Net // Braided Quipu')
    expect(getCounterAmount(net, 'net')).toBe(3)
    g2.act(net.id, { index: 0, targetCardId: 'net-sorc' })
    expect(g2.find('net-sorc')?.rotation).toBe(90)
    expect(g2.activate('net-sorc', { seatId: 2, index: 0 }).ok).toBe(false)

    // #58 Galea, Kindler of Hope: casts Equipment from top of library -> enters attached to creature you control
    const g3 = familyTable(CARDS)
    g3.put(1, 'Galea, Kindler of Hope', 'galea')
    g3.put(1, 'Grizzly Bears', 'galea-bear')
    const topSword = makeCard('Short Sword', 'top-sword', 1)
    g3.seats[0].mainDeck.push(topSword)
    g3.mana()
    const castTop: any = castSpell(g3.seats, g3.state, 1, 'top-sword', getCardSpell(topSword), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'libraryTop' })
    expect(castTop.ok, castTop.error).toBe(true)
    if (castTop.events) g3.trigger(castTop.events)
    g3.drain(['galea-bear'])
    expect(g3.find('top-sword')?.attachedToCardId).toBe('galea-bear')

    // #59 Thief of Existence: cast trigger exiles opponent noncreature nonland MV<=4, grants LTB opponent draw
    const g4 = familyTable(CARDS)
    g4.put(2, 'Sol Ring', 'thief-ring')
    g4.seats[1].mainDeck.push(makeCard('Swamp', 'opp-d1', 2))
    g4.run('Thief of Existence', {}, {}, ['thief-ring'])
    expect(g4.find('thief-ring')).toBeUndefined()
    const thief = g4.seats[0].battlefieldCards.find((c: any) => c.name === 'Thief of Existence')
    expect((thief?.copiedTriggeredAbilities ?? []).length).toBeGreaterThanOrEqual(1)
    const oppHandBefore = g4.seats[1].handCards.length
    g4.kill(thief.id)
    g4.drain(['2'])
    expect(g4.seats[1].handCards.length).toBe(oppHandBefore + 1)

    // #60 Karplusan Minotaur: cumulative upkeep flip coins, triggers win/loss ping
    const g5 = familyTable(CARDS)
    g5.put(1, 'Karplusan Minotaur', 'mino')
    g5.trigger([{ type: 'coin-flipped', seatId: 1, won: true }])
    g5.drain(['2'])
    expect(g5.seats[1].lifeTotal).toBe(19)
    g5.trigger([{ type: 'coin-flipped', seatId: 1, won: false }])
    g5.drain(['1'])
    expect(g5.seats[0].lifeTotal).toBe(19)

    // #61 Martyrdom: grants {0} damage-redirection ability usable only by caster
    const g6 = familyTable(CARDS)
    const martBear = g6.put(1, 'Grizzly Bears', 'mart-bear')
    g6.run('Martyrdom', { targetCardId: 'mart-bear' })
    const martAb = getCardActivatedAbilityDefinition(martBear, g6.seats, { turnState: g6.state })?.activatedAbilities ?? []
    expect(martAb.length).toBeGreaterThanOrEqual(1)

    // #62 Vesuvan Doppelganger: enters as copy keeping original blue color
    const g7 = familyTable(CARDS)
    g7.put(2, 'Shivan Dragon', 'vd-drag')
    g7.run('Vesuvan Doppelganger', {}, {}, ['vd-drag'])
    const vd = g7.seats[0].battlefieldCards.find((c: any) => c.name === 'Shivan Dragon')
    expect(vd).toBeTruthy()
    expect(vd.colors).toEqual(['U'])

    // #63 Evil Twin: enters as copy with {U}{B}, {T}: destroy same-name creature
    const g8 = familyTable(CARDS)
    g8.put(2, 'Grizzly Bears', 'et-bear')
    g8.run('Evil Twin', {}, {}, ['et-bear'])
    const twin = g8.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
    expect(twin).toBeTruthy()
    twin.enteredTurnNumber = 0
    g8.state.cardsEnteredOrChangedControlThisTurn = []
    g8.act(twin.id, { index: 0, targetCardId: 'et-bear' })
    expect(g8.find('et-bear')).toBeUndefined()

    // #64 Aboleth Spawn: copies opponent creature ETB trigger!
    const g9 = familyTable(CARDS)
    g9.put(1, 'Aboleth Spawn', 'aboleth')
    g9.seats[0].mainDeck.push(makeCard('Island', 'ab-d1', 1))
    g9.seats[1].mainDeck.push(makeCard('Forest', 'ab-d2', 2))
    const myHand9 = g9.seats[0].handCards.length
    g9.enter('Elvish Visionary', 'opp-vis', 2)
    g9.drain(['yes'])
    expect(g9.seats[0].handCards.length).toBe(myHand9 + 1)

    // #65 Guardian Angel: prevents X damage + registers {1} special action to prevent 1 more
    const g10 = familyTable(CARDS)
    g10.run('Guardian Angel', { targetSeatId: 1 }, { xValue: 2 })
    g10.mana()
    const ga: any = activateGuardianAngelAction(g10.seats, g10.state, 1)
    expect(ga.ok, ga.error).toBe(true)
    const life10 = g10.seats[0].lifeTotal
    g10.run('Lightning Bolt', { targetSeatId: 1 }) // 3 damage prevented by 2 + 1!
    expect(g10.seats[0].lifeTotal).toBe(life10)
  })

  // =========================================================================
  // Cluster 14: Cards #66-#76 (Sea Devils, Havengul Lich, Necrotic Ooze, Grell Philosopher, Peter Parker, Henzie, Hatchery Sliver, Criminal Past, Yixlid Jailer, Eighth Doctor, Dark Intimations)
  // =========================================================================
  it('#66-#76 Sea Devils, Havengul Lich, Necrotic Ooze, Grell, Peter Parker, Henzie, Hatchery Sliver, Criminal Past, Yixlid Jailer, Eighth Doctor, Dark Intimations', () => {
    // #66 The Sea Devils: Chapter I creates 2/2 Alien Salamander token; Chapter III delayed trigger deals Salamander combat damage to target creature
    const g1 = familyTable(CARDS)
    g1.run('The Sea Devils')
    expect(g1.tokens(1, 'Alien Salamander').length).toBe(1)
    const seaDevils = g1.seats[0].battlefieldCards.find((c: any) => c.name === 'The Sea Devils')
    const sal = g1.tokens(1, 'Alien Salamander')[0]
    g1.put(2, 'Grizzly Bears', 'opp-sal-target')
    g1.trigger([{ type: 'saga-chapter', cardId: seaDevils.id, seatId: 1, chapterNumber: 3 }])
    g1.drain()
    expect((g1.state.delayedTriggers ?? []).length).toBeGreaterThanOrEqual(1)
    g1.trigger([{ type: 'damage-dealt', sourceCardId: sal.id, sourceControllerSeatId: 1, targetSeatId: 2, amount: 2, combatDamage: true }])
    g1.drain(['opp-sal-target'])
    expect(g1.find('opp-sal-target')).toBeUndefined()

    // #67 Havengul Lich: grants graveyard cast permission & delayed inherit trigger that fires on cast!
    const g2 = familyTable(CARDS)
    const lich = g2.put(1, 'Havengul Lich', 'lich')
    lich.enteredTurnNumber = 0
    const lichSorc = makeCard('Prodigal Sorcerer', 'lich-sorc', 2)
    g2.seats[1].graveyardCards.push(lichSorc)
    g2.act('lich', { index: 0, targetCardId: 'lich-sorc' })
    expect((g2.state.graveyardCastPermissions ?? []).some((p: any) => p.cardId === 'lich-sorc')).toBe(true)
    expect((g2.state.delayedTriggers ?? []).length).toBeGreaterThanOrEqual(1)
    g2.mana()
    const lichCast: any = castSpell(g2.seats, g2.state, 1, 'lich-sorc', getCardSpell(lichSorc), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyardPermission' })
    expect(lichCast.ok, lichCast.error).toBe(true)
    g2.drain()
    const lichAb = getCardActivatedAbilityDefinition(lich, g2.seats, { turnState: g2.state })?.activatedAbilities ?? []
    expect(lichAb.length).toBeGreaterThanOrEqual(2) // Lich's own + Prodigal Sorcerer's ping!

    // #68 Necrotic Ooze: inherits activated abilities of all creature cards in all graveyards
    const g3 = familyTable(CARDS)
    const ooze = g3.put(1, 'Necrotic Ooze', 'ooze')
    ooze.enteredTurnNumber = 0
    g3.seats[1].graveyardCards.push(makeCard('Prodigal Sorcerer', 'ooze-gy', 2))
    const oozeAb = getCardActivatedAbilityDefinition(ooze, g3.seats, { turnState: g3.state })?.activatedAbilities ?? []
    expect(oozeAb.length).toBeGreaterThanOrEqual(1)
    // #74 Yixlid Jailer removes graveyard abilities -> Necrotic Ooze loses them!
    g3.put(2, 'Yixlid Jailer', 'jailer')
    const oozeSuppressed = getCardActivatedAbilityDefinition(ooze, g3.seats, { turnState: g3.state })?.activatedAbilities ?? []
    expect(oozeSuppressed.length).toBe(0)

    // #69 Grell Philosopher: Horrors you control gain activated abilities of target opponent artifact until EOT
    const g4 = familyTable(CARDS)
    const grell = g4.put(1, 'Grell Philosopher', 'grell')
    const oppRing = g4.put(2, 'Sol Ring', 'grell-ring')
    g4.trigger([{ type: 'permanent-entered', cardId: 'grell', seatId: 1, cardName: 'Grell Philosopher', typeLine: grell.type_line }])
    g4.drain(['grell-ring'])
    const grellAb = getCardActivatedAbilityDefinition(grell, g4.seats, { turnState: g4.state })?.activatedAbilities ?? []
    expect(grellAb.length).toBeGreaterThanOrEqual(1)

    // #70 Peter Parker // Amazing Spider-Man: ETB Spider token, transforms, back grants web-slinging {G}{W}{U}
    const g5 = familyTable(CARDS)
    g5.run('Peter Parker // Amazing Spider-Man')
    expect(g5.tokens(1, 'Spider').length).toBe(1)
    const pp = g5.seats[0].battlefieldCards.find((c: any) => c.name === 'Peter Parker // Amazing Spider-Man')
    g5.act(pp.id, { index: 0 })
    expect(pp.isTransformed).toBe(true)

    // #71 Henzie "Toolbox" Torre: grants Blitz to MV >= 4 creatures you cast + commander-cast cost reduction
    const g6 = familyTable(CARDS)
    g6.put(1, 'Henzie "Toolbox" Torre', 'henzie')
    g6.seats[0].commanderCastCount = 2
    const hGiant = makeCard('Hill Giant', 'h-giant', 1)
    g6.seats[0].handCards.push(hGiant) // {3}{R} -> blitz reduced by 2 = {1}{R}!
    for (const c of Object.keys(g6.seats[0].manaCounters)) g6.seats[0].manaCounters[c] = 0
    g6.seats[0].manaCounters.red = 2
    const blitzCast: any = castSpell(g6.seats, g6.state, 1, 'h-giant', getCardSpell(hGiant), {}, [], { blitz: true })
    expect(blitzCast.ok, blitzCast.error).toBe(true)

    // #72 Hatchery Sliver: grants Replicate to Sliver spells you cast
    const g7 = familyTable(CARDS)
    g7.put(1, 'Hatchery Sliver', 'hatchery')
    const repSliv = makeCard('Metallic Sliver', 'rep-sliv', 1)
    g7.seats[0].handCards.push(repSliv)
    g7.mana()
    const repCast: any = castSpell(g7.seats, g7.state, 1, 'rep-sliv', getCardSpell(repSliv), {}, [], { replicateCount: 2 })
    expect(repCast.ok, repCast.error).toBe(true)
    if (repCast.events) g7.trigger(repCast.events)
    g7.drain()
    expect(g7.seats[0].battlefieldCards.filter((c: any) => c.name === 'Metallic Sliver').length).toBe(3)

    // #73 Criminal Past: commander gets menace and +X/+0 = creature cards in graveyard
    const g8 = familyTable(CARDS)
    g8.put(1, 'Criminal Past', 'crim')
    const cmdr8 = g8.put(1, 'Isamaru, Hound of Konda', 'cmdr8')
    cmdr8.isCommander = true
    g8.seats[0].graveyardCards.push(makeCard('Grizzly Bears', 'cg1', 1), makeCard('Hill Giant', 'cg2', 1))
    const ch8 = derived(g8, cmdr8)
    expect(ch8.power).toBe(4) // 2 + 2
    expect(hasKeyword(ch8, 'Menace')).toBe(true)

    // #75 The Eighth Doctor: ETB mills 3; once per turn casts historic permanent from graveyard with exile-if-LTB
    const g9 = familyTable(CARDS)
    g9.seats[0].mainDeck.push(makeCard('Forest', 'm1', 1), makeCard('Forest', 'm2', 1), makeCard('Forest', 'm3', 1))
    g9.run('The Eighth Doctor')
    expect(g9.seats[0].graveyardCards.length).toBe(3)
    const docRing = makeCard('Sol Ring', 'doc-ring', 1)
    g9.seats[0].graveyardCards.push(docRing)
    g9.mana()
    const docCast: any = castSpell(g9.seats, g9.state, 1, 'doc-ring', getCardSpell(docRing), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyardPermission' })
    expect(docCast.ok, docCast.error).toBe(true)
    g9.drain()
    expect(g9.find('doc-ring')?.leaveBattlefieldExileAsAbility).toBe(true)

    // #76 Dark Intimations: graveyard trigger when casting Bolas planeswalker exiles self & adds +1 entry loyalty!
    const g10 = familyTable(CARDS)
    g10.seats[0].graveyardCards.push(makeCard('Dark Intimations', 'dark-gy', 1))
    const bolasCard = makeCard('Nicol Bolas, Planeswalker', 'bolas-hand', 1)
    bolasCard.loyalty = '5'
    g10.seats[0].handCards.push(bolasCard)
    g10.mana()
    const bolasCast: any = castSpell(g10.seats, g10.state, 1, 'bolas-hand', getCardSpell(bolasCard), {}, getBattlefieldTriggeredAbilities)
    expect(bolasCast.ok, bolasCast.error).toBe(true)
    if (bolasCast.events?.length) g10.trigger(bolasCast.events)
    g10.drain()
    expect(g10.seats[0].exileCards.some((c: any) => c.id === 'dark-gy')).toBe(true)
    const bolas = g10.seats[0].battlefieldCards.find((c: any) => c.name === 'Nicol Bolas, Planeswalker')
    expect(getCounterAmount(bolas, 'loyalty')).toBe(6) // printed 5 + 1 = 6!
  })

  // =========================================================================
  // Cluster 15: Cards #77-#91 (Enigma Jewel, Blood Sun, Carth, Bane, Brilliant Ultimatum, Circling Vultures, Imodane, Peace Talks, Torrent of Lava, Lightning Storm, Psychic Battle, Hofri, Mythos of Illuna, Regenerations Restored, Firebender Ascension)
  // =========================================================================
  it('#77-#91 Enigma Jewel, Blood Sun, Carth, Bane, Brilliant Ultimatum, Circling Vultures, Imodane, Peace Talks, Torrent of Lava, Lightning Storm, Psychic Battle, Hofri, Mythos, Regenerations, Firebender', () => {
    // #77 The Enigma Jewel // Locus of Enlightenment: front adds {C}{C} restricted to activated abilities; back inherits crafted abilities once/turn & copies nonmana activations
    const g1 = familyTable(CARDS)
    const jewel = g1.put(1, 'The Enigma Jewel // Locus of Enlightenment', 'jewel')
    jewel.isTransformed = true
    jewel.craftedExits = jewel.battlefieldExits ?? 0
    const craftedSorc = makeCard('Prodigal Sorcerer', 'cr-sorc', 1)
    craftedSorc.craftedIntoCardId = 'jewel'
    craftedSorc.craftedIntoExits = jewel.craftedExits
    g1.seats[0].exileCards.push(craftedSorc)
    const locusAb = getCardActivatedAbilityDefinition(jewel, g1.seats, { turnState: g1.state })?.activatedAbilities ?? []
    expect(locusAb.length).toBeGreaterThanOrEqual(1)

    // #78 Blood Sun: ETB draws a card; lands lose nonmana abilities
    const g2 = familyTable(CARDS)
    g2.seats[0].mainDeck.push(makeCard('Mountain', 'bs-d', 1))
    const wilds = g2.put(2, 'Evolving Wilds', 'bs-wilds')
    const bsHand = g2.seats[0].handCards.length
    g2.run('Blood Sun')
    expect(g2.seats[0].handCards.length).toBe(bsHand + 1)
    expect(g2.activate('bs-wilds', { seatId: 2, index: 0 }).ok).toBe(false)

    // #79 Carth the Lion: loyalty abilities cost an additional +1 (so Jace Beleren -1 becomes 0!)
    const g3 = familyTable(CARDS)
    g3.put(1, 'Carth the Lion', 'carth')
    const jace = g3.put(1, 'Jace Beleren', 'jace')
    jace.numberCounter = 3
    g3.seats[0].mainDeck.push(makeCard('Island', 'j-d1', 1))
    g3.act('jace', { index: 1, targetSeatId: 1 }) // Jace -1 + Carth +1 = 0 delta -> stays at 3 loyalty!
    expect(getCounterAmount(jace, 'loyalty')).toBe(3)

    // #80 Bane, Lord of Darkness: indestructible at <= half starting life; trigger lets opp choose draw or hand drop
    const g4 = familyTable(CARDS)
    const bane = g4.put(1, 'Bane, Lord of Darkness', 'bane')
    g4.seats[0].startingLifeTotal = 40
    g4.seats[0].lifeTotal = 20 // <= 40/2
    expect(hasKeyword(derived(g4, bane), 'Indestructible')).toBe(true)
    g4.seats[0].lifeTotal = 21
    expect(hasKeyword(derived(g4, bane), 'Indestructible')).toBe(false)

    // #81 Brilliant Ultimatum: exiles top 5, opponent splits into 2 piles, caster plays/casts from chosen pile free
    const g5 = familyTable(CARDS)
    g5.seats[0].mainDeck.push(
      makeCard('Grizzly Bears', 'bu1', 1), makeCard('Forest', 'bu2', 1),
      makeCard('Island', 'bu3', 1), makeCard('Plains', 'bu4', 1), makeCard('Swamp', 'bu5', 1),
    )
    g5.run('Brilliant Ultimatum', {}, {}, [['bu1'], 'pile-one', 'bu1'])
    expect(g5.find('bu1')).toBeTruthy()

    // #82 Circling Vultures: instant-speed discard special action + upkeep exile top creature of graveyard or sacrifice
    const g6 = familyTable(CARDS)
    g6.seats[0].handCards.push(makeCard('Circling Vultures', 'cv-hand', 1))
    const discCv: any = discardCirclingVultures(g6.seats, g6.state, 1, 'cv-hand')
    expect(discCv.ok, discCv.error).toBe(true)
    expect(g6.seats[0].graveyardCards.some((c: any) => c.id === 'cv-hand')).toBe(true)

    // #83 Imodane, the Pyrohammer: single-creature-targeting instant/sorcery damage deals that much to each opponent
    const g7 = familyTable(CARDS)
    g7.put(1, 'Imodane, the Pyrohammer', 'imodane')
    g7.put(2, 'Hill Giant', 'im-giant')
    const oppLife7 = g7.seats[1].lifeTotal
    g7.run('Lightning Bolt', { targetCardId: 'im-giant' })
    expect(g7.seats[1].lifeTotal).toBe(oppLife7 - 3)

    // #84 Peace Talks: blocks attacks and targeting this turn and next turn
    const g8 = familyTable(CARDS)
    g8.run('Peace Talks')
    expect(isPeaceTalksBlockingAttack(g8.state)).toBe(true)
    expect(isPeaceTalksBlockingTarget(g8.state, 'spell')).toBe(true)

    // #85 Torrent of Lava: while on stack, creatures have {T}: prevent 1 damage from Torrent of Lava; deals X to non-flyers
    const g9 = familyTable(CARDS)
    const bear9 = g9.put(2, 'Grizzly Bears', 'tl-bear')
    const angel9 = g9.put(2, 'Serra Angel', 'tl-angel')
    const tlCast = g9.cast('Torrent of Lava', {}, { xValue: 2 })
    expect(tlCast.ok).toBe(true)
    const grantedOnStack = getCardActivatedAbilityDefinition(bear9, g9.seats, { turnState: g9.state })?.activatedAbilities ?? []
    expect(grantedOnStack.length).toBeGreaterThanOrEqual(1)
    g9.drain()
    expect(g9.find('tl-bear')).toBeUndefined()
    expect(g9.find('tl-angel')).toBeTruthy()

    // #86 Lightning Storm: deals 3 + charge counters; any player can discard land on stack to add 2 charge counters & retarget
    const g10 = familyTable(CARDS)
    const lsCast = g10.cast('Lightning Storm', { targetSeatId: 2 })
    expect(lsCast.ok).toBe(true)
    const stormStackId = g10.state.stack[0].id
    g10.seats[0].handCards.push(makeCard('Mountain', 'ls-land', 1))
    g10.act(stormStackId, { index: 0, costPayments: [{ cardIds: ['ls-land'] }] }, ['__keep__'])
    expect(g10.seats[1].lifeTotal).toBe(15) // 20 - (3 + 2) = 15!

    // #87 Psychic Battle: triggers on targeting, reveals top cards, unique highest MV changes target without re-triggering
    const g11 = familyTable(CARDS)
    g11.put(1, 'Psychic Battle', 'pb')
    g11.seats[0].mainDeck.push(makeCard('Forest', 'pb-low', 1)) // MV 0
    g11.seats[1].mainDeck.push(makeCard('Shivan Dragon', 'pb-high', 2)) // MV 6 -> seat 2 wins!
    g11.run('Lightning Bolt', { targetSeatId: 2 }, {}, ['seat:1'])
    expect(g11.seats[0].lifeTotal).toBe(17)
    expect(g11.seats[1].lifeTotal).toBe(20)

    // #88 Hofri Ghostforge: buffs Spirits +1/+1 trample haste; exiles dying nontoken creature & creates Spirit token copy returning card on LTB
    const g12 = familyTable(CARDS)
    g12.put(1, 'Hofri Ghostforge', 'hofri')
    g12.put(1, 'Grizzly Bears', 'hof-bear')
    g12.kill('hof-bear')
    g12.drain()
    expect(g12.seats[0].exileCards.some((c: any) => c.id === 'hof-bear')).toBe(true)
    const spiritCopy = g12.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Grizzly Bears')
    expect(spiritCopy).toBeTruthy()
    expect(derived(g12, spiritCopy).power).toBe(3) // 2 + 1 from Hofri!
    g12.kill(spiritCopy.id)
    g12.drain()
    expect(g12.seats[0].graveyardCards.some((c: any) => c.id === 'hof-bear')).toBe(true)

    // #89 Mythos of Illuna: creates token copy of target permanent (with fight trigger when {R}{G} spent)
    const g13 = familyTable(CARDS)
    g13.put(2, 'Shivan Dragon', 'myth-drag')
    g13.run('Mythos of Illuna', { targetCardId: 'myth-drag' })
    expect(g13.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'Shivan Dragon')).toBe(true)

    // #90 Regenerations Restored: scries 1 and gains 1 life on time counter removal; exiles and takes extra turn at 0
    const g14 = familyTable(CARDS)
    const regen = g14.put(1, 'Regenerations Restored', 'regen')
    adjustPermanentCounter(regen, 'time', 1)
    g14.seats[0].mainDeck.push(makeCard('Island', 'reg-top', 1))
    const life14 = g14.seats[0].lifeTotal
    adjustPermanentCounter(regen, 'time', -1)
    g14.trigger([{ type: 'counter-removed', cardId: 'regen', seatId: 1, counterType: 'time', amount: 1 }])
    // Controller orders simultaneous triggers (CR 603.3b): Vanishing on bottom, Regenerations Restored's trigger on top.
    g14.state.stack.reverse()
    g14.drain()
    expect(g14.seats[0].lifeTotal).toBe(life14 + 1)
    expect(g14.seats[0].exileCards.some((c: any) => c.id === 'regen')).toBe(true)
    expect((g14.state.extraTurnSeatIds ?? []).includes(1)).toBe(true)

    // #91 Firebender Ascension: ETB creates 2/2 Soldier with Firebending 1; adds quest counters on creature attack triggers and copies at 4+
    const g15 = familyTable(CARDS)
    g15.run('Firebender Ascension')
    const fbAsc = g15.seats[0].battlefieldCards.find((c: any) => c.name === 'Firebender Ascension')
    const soldier = g15.tokens(1, 'Soldier')[0]
    expect(soldier).toBeTruthy()
    expect(soldier.keywordValues?.Firebending).toBe(1)
    adjustPermanentCounter(fbAsc, 'quest', 3)
    const kite = g15.put(1, 'Kitesail Skirmisher', 'fb-kite')
    const bear15 = g15.put(1, 'Grizzly Bears', 'fb-bear')
    g15.state.attackers = [{ cardId: 'fb-kite', defenderSeatId: 2 }, { cardId: 'fb-bear', defenderSeatId: 2 }]
    g15.trigger([{ type: 'creature-attacks', cardId: 'fb-kite', seatId: 1, defenderSeatId: 2 }])
    drainSafe(g15, ['fb-bear', 'yes'])
    expect(getCounterAmount(fbAsc, 'quest')).toBe(4)
    expect(hasKeyword(derived(g15, bear15), 'Flying')).toBe(true)
  })
})
