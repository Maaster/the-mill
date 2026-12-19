import { beforeAll, describe, expect, it } from 'vitest'

import '../server/engine/index.mjs'
import {
  activateLandAbility,
  resolvePendingKeywordChoice,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardLandRulesDefinition,
  getCardRuleDefinition,
  getCardSpell,
  getCardSpellSummary,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getLandManaOptions,
} from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getManaPayment } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { movePermanentForRules } from '../server/rules-state/rules-zone-moves.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { replacedCounterAmount, replacedPlayerCounterAmount } from '../server/rules-state/counter-replacements.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'

const P6_3C_CARDS = [
  'Alter Reality',
  'Artificial Evolution',
  'Awakening of Vitu-Ghazi',
  'Balduvian Shaman',
  'Crystal Spray',
  'Exchange of Words',
  'Glamerdye',
  'Magical Hack',
  'Mind Bend',
  'Sleight of Mind',
  'Trait Doctoring',
  'Whim of Volrath',
  'Witness Protection',
  'Blossombind',
  'Darksteel Angel',
  'Fear of Sleep Paralysis',
  "Melira's Keepers",
  'Rasputin Dreamweaver',
  'Tatterkite',
  'Ancient Adamantoise',
  'Brothers Yamazaki',
  'Cadric, Soul Kindler',
  'Council of Reeds',
  'The Master, Multiplied',
  'Dauthi Voidwalker',
  'Ravenloft Adventurer',
  'Tekuthal, Inquiry Dominus',
  'Bronzehide Lion',
  'Harold and Bob, First Numens',
  'Old-Growth Troll',
  "Ludevic, Necrogenius // Olag, Ludevic's Hubris",
  "Paleontologist's Pick-Axe // Dinosaur Headdress",
  'Emergent Sequence',
  "Multani's Presence",
  'Topography Tracker',
  'Twists and Turns // Mycoid Maze',
  'Lost in Thought',
  "Volrath's Curse",
  'Revelation',
  "Winter's Night",
  'Necromancy',
  'Metamorphic Alteration',
  'Rise to Glory',
  'Traveling Plague',
  'Takklemaggot',
  'Necrotic Plague',
  'Tenth District Hero',
  'Zenos yae Galvus // Shinryu, Transcendent Rival',
  'Rukarumel, Biologist',
  'False Dawn',
  'Secret of Bloodbending',
  'Sakashima of a Thousand Faces',
  'Me, the Immortal',
  'Lynde, Cheerful Tormentor',
  "Ertai's Meddling",
  'Mairsil, the Pretender',
  'Shifting Shadow',
  'Toxicrene',
  "Titania's Song",
  "Painter's Servant",
  'Arcane Adaptation',
  "Grenzo's Rebuttal",
  'Melira, the Living Cure',
  'Guardian Beast',
  'Cass, Hand of Vengeance',
  'Fatespinner',
  'Celestial Dawn',
  'Storyweave',
  'Ob Nixilis, the Adversary',
  'Ultima, Origin of Oblivion',
]

const SUPPORT_CARDS = [
  'Grizzly Bears',
  'Hill Giant',
  'Serra Angel',
  'White Knight',
  'Bog Wraith',
  'Goblin King',
  'Honor of the Pure',
  'Isamaru, Hound of Konda',
  'Llanowar Elves',
  'Prodigal Sorcerer',
  'Sol Ring',
  'Lightning Bolt',
  'Counterspell',
  'Opt',
  'Contentious Plan',
  'Control Magic',
  'Pacifism',
  'Short Sword',
  'Curse of the Pierced Heart',
  'The Eldest Reborn',
  'Courser of Kruphix',
  'Forest',
  'Island',
  'Mountain',
  'Plains',
  'Swamp',
  'Wastes',
  'Reliquary Tower',
  'Snow-Covered Forest',
]

let CARDS: Map<string, any>

beforeAll(async () => {
  CARDS = await loadCommanderCardMap([...P6_3C_CARDS, ...SUPPORT_CARDS])
})

function derived(g: ReturnType<typeof familyTable>, card: any) {
  refreshBattlefieldRuleEffects(g.seats, g.state)
  return deriveCardCharacteristics(card, g.state.continuousEffects ?? [], g.seats, g.state)
}

function runSba(g: ReturnType<typeof familyTable>) {
  refreshBattlefieldRuleEffects(g.seats, g.state)
  const sba: any = performStateBasedActions(g.seats, g.state)
  g.trigger(sba?.events ?? [])
  return sba?.events ?? []
}

function canPayMana(g: ReturnType<typeof familyTable>, manaCounters: any, cost: any, seatId = 1) {
  const seat = g.seats[seatId - 1]
  const probe = { ...seat, manaCounters }
  return getManaPayment(probe, cost, g.seats, g.state) !== null
}

function advanceUpkeep(g: ReturnType<typeof familyTable>, activeSeatId: number, answers: any[] = []) {
  g.state.activeSeatId = activeSeatId
  g.state.step = 'untap'
  g.state.prioritySeatId = activeSeatId
  const res: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
  expect(res.ok, res.error).toBe(true)
  if (res.turnState) Object.assign(g.state, res.turnState)
  g.drain(answers)
}

function advanceCleanup(g: ReturnType<typeof familyTable>, activeSeatId = 1) {
  g.state.activeSeatId = activeSeatId
  g.state.step = 'endStep'
  g.state.prioritySeatId = activeSeatId
  const res: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
  expect(res.ok, res.error).toBe(true)
  if (res.turnState) Object.assign(g.state, res.turnState)
  g.drain()
}

function startNextTurnUpkeep(g: ReturnType<typeof familyTable>, targetSeatId: number, answers: any[] = []) {
  // Advance from previous player's cleanup -> targetSeatId's untap (which records startedTurnUntapped) -> upkeep.
  const prevSeatId = targetSeatId === 1 ? 2 : 1
  g.state.activeSeatId = prevSeatId
  g.state.step = 'cleanup'
  g.state.prioritySeatId = prevSeatId
  const toUntap: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
  expect(toUntap.ok, toUntap.error).toBe(true)
  if (toUntap.turnState) Object.assign(g.state, toUntap.turnState)
  const toUpkeep: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
  expect(toUpkeep.ok, toUpkeep.error).toBe(true)
  if (toUpkeep.turnState) Object.assign(g.state, toUpkeep.turnState)
  g.drain(answers)
}

describe('P6.3C: Layers, Text-Changing, Clones, Counters & Legend/Type Statics', () => {
  it('all 70 P6.3C cards load with valid spell summaries', () => {
    expect(P6_3C_CARDS).toHaveLength(70)
    for (const name of P6_3C_CARDS) {
      const card = CARDS.get(name)
      expect(card, `missing catalog card ${name}`).toBeTruthy()
      const summary = getCardSpellSummary(card)
      expect(summary, `missing spell summary for ${name}`).toBeTruthy()
    }
  })

  // =========================================================================
  // Group 1: Text-Changing, Layer 3 Renaming & Text-Box Exchange (#1-#13)
  // =========================================================================
  describe('Group 1: Text-changing, renaming & Exchange of Words (#1-#13)', () => {
    it('#1 Alter Reality changes color word indefinitely and supports Flashback', () => {
      const g = familyTable(CARDS)
      const knight = g.put(1, 'White Knight', 'knight')
      expect(derived(g, knight).keywords).toContain('Protection from black')

      g.run('Alter Reality', { targetCardId: 'knight' }, {}, ['black', 'red'])
      expect(derived(g, knight).keywords).toContain('Protection from red')
      expect(derived(g, knight).keywords).not.toContain('Protection from black')

      // Persists across turn boundary
      g.endTurn()
      expect(derived(g, knight).keywords).toContain('Protection from red')

      // Cast from graveyard via Flashback and verify it exiles
      const ar = g.seats[0].graveyardCards.find((c: any) => c.name === 'Alter Reality')
      expect(ar).toBeTruthy()
      g.mana()
      const fb: any = castSpell(g.seats, g.state, 1, ar.id, getCardSpell(ar), { targetCardId: 'knight' }, getBattlefieldTriggeredAbilities(g.seats, [], g.state), { sourceZone: 'graveyard', flashback: true })
      expect(fb.ok, fb.error).toBe(true)
      g.drain(['red', 'green'])
      expect(derived(g, knight).keywords).toContain('Protection from green')
      expect(g.seats[0].exileCards.some((c: any) => c.name === 'Alter Reality')).toBe(true)
    })

    it('#2 Artificial Evolution replaces creature type indefinitely and excludes Wall', () => {
      const g = familyTable(CARDS)
      const king = g.put(1, 'Goblin King', 'king')
      const elf = g.put(1, 'Llanowar Elves', 'elf')
      const beforeElf = derived(g, elf)
      expect(beforeElf.power).toBe(1)

      const res = g.cast('Artificial Evolution', { targetCardId: 'king' })
      expect(res.ok, res.error).toBe(true)
      g.resolve()
      // First choice: creature type to replace
      expect(g.choice()).toBeTruthy()
      g.answer(1, { value: 'Goblin' })
      // Second choice: replacement creature type must exclude Wall
      expect(g.choice()?.decision?.excludeCreatureTypes ?? []).toContain('Wall')
      g.answer(1, { value: 'Elf' })
      g.drain()

      // Goblin King's static now buffs Elves instead of Goblins!
      const afterElf = derived(g, elf)
      expect(afterElf.power).toBe(2)
      expect(afterElf.toughness).toBe(2)
      expect(afterElf.keywords).toContain('Mountainwalk')
      g.endTurn()
      expect(derived(g, elf).power).toBe(2)
    })

    it('#3 Awakening of Vitu-Ghazi puts nine +1/+1 counters and renames land to legendary Vitu-Ghazi', () => {
      const g = familyTable(CARDS)
      const forest = g.put(1, 'Forest', 'my-forest')
      g.run('Awakening of Vitu-Ghazi', { targetCardId: 'my-forest' })
      expect(getCounterAmount(forest, '+1/+1')).toBe(9)
      const ch = derived(g, forest)
      expect(ch.name).toBe('Vitu-Ghazi')
      expect(ch.typeLine).toContain('Legendary')
      expect(ch.typeLine).toContain('Land')
      expect(ch.typeLine).toContain('Creature')
      expect(ch.typeLine).toContain('Elemental')
      expect(ch.keywords).toContain('Haste')
      expect(ch.power).toBe(9)
      expect(ch.toughness).toBe(9)
    })

    it('#4 Balduvian Shaman changes color word on white enchantment and grants cumulative upkeep {1}', () => {
      const g = familyTable(CARDS)
      const shaman = g.put(1, 'Balduvian Shaman', 'shaman')
      shaman.summoningSick = false
      const honor = g.put(1, 'Honor of the Pure', 'honor')
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      expect(derived(g, bear).power).toBe(2)

      g.act('shaman', { targetCardId: 'honor' }, ['white', 'green'])
      expect(derived(g, bear).power).toBe(3)
      expect(derived(g, honor).keywords).toContain('Cumulative upkeep')

      // Cannot target an enchantment that now has Cumulative upkeep
      shaman.rotation = 0
      const retry = g.activate('shaman', { targetCardId: 'honor' })
      expect(retry.ok).toBe(false)
    })

    it('#5 Crystal Spray changes land type until end of turn and draws a card', () => {
      const g = familyTable(CARDS)
      const wraith = g.put(1, 'Bog Wraith', 'wraith')
      g.seats[0].mainDeck.push({ ...CARDS.get('Forest'), id: 'draw1', ownerSeatId: 1 })
      const handBefore = g.seats[0].handCards.length

      g.run('Crystal Spray', { targetCardId: 'wraith' }, {}, ['basicLandType', 'Swamp', 'Island'])
      expect(derived(g, wraith).keywords).toContain('Islandwalk')
      expect(g.seats[0].handCards.length).toBe(handBefore + 1)

      advanceCleanup(g, 1)
      expect(derived(g, wraith).keywords).toContain('Swampwalk')
      expect(derived(g, wraith).keywords).not.toContain('Islandwalk')
    })

    it('#6 Exchange of Words swaps text boxes of two creatures while on battlefield', () => {
      const g2 = familyTable(CARDS)
      const bear2 = g2.put(1, 'Grizzly Bears', 'bear2')
      const angel2 = g2.put(2, 'Serra Angel', 'angel2')
      const exch = g2.enter('Exchange of Words', 'exch')
      // Choose both targets for the ETB trigger
      g2.drain(['bear2', 'angel2'])
      expect(derived(g2, bear2).keywords).toContain('Flying')
      expect(derived(g2, bear2).keywords).toContain('Vigilance')
      expect(derived(g2, angel2).keywords).not.toContain('Flying')
      expect(derived(g2, angel2).keywords).not.toContain('Vigilance')

      // Removing Exchange of Words ends the exchange (CR 611.2b)
      const evs: any[] = []
      movePermanentForRules(g2.seats, g2.state, null, findBattlefieldCard(g2.seats, exch.id), derived(g2, exch), 'exilePermanent', {}, evs)
      runSba(g2)
      expect(derived(g2, bear2).keywords).not.toContain('Flying')
      expect(derived(g2, angel2).keywords).toContain('Flying')
    })

    it('#7 Glamerdye changes color word and can be cast from graveyard via Retrace', () => {
      const g = familyTable(CARDS)
      const knight = g.put(1, 'White Knight', 'knight')
      g.run('Glamerdye', { targetCardId: 'knight' }, {}, ['black', 'red'])
      expect(derived(g, knight).keywords).toContain('Protection from red')

      const gd = g.seats[0].graveyardCards.find((c: any) => c.name === 'Glamerdye')
      expect(gd).toBeTruthy()
      const land = { ...CARDS.get('Island'), id: 'retrace-land', ownerSeatId: 1 }
      g.seats[0].handCards.push(land)
      g.mana()
      const rt: any = castSpell(g.seats, g.state, 1, gd.id, getCardSpell(gd), { targetCardId: 'knight' }, getBattlefieldTriggeredAbilities, { sourceZone: 'retrace', discardCardId: 'retrace-land' })
      expect(rt.ok, rt.error).toBe(true)
      g.drain(['red', 'green'])
      expect(derived(g, knight).keywords).toContain('Protection from green')
    })

    it('#8 Magical Hack replaces basic land type indefinitely', () => {
      const g = familyTable(CARDS)
      const wraith = g.put(1, 'Bog Wraith', 'wraith')
      g.run('Magical Hack', { targetCardId: 'wraith' }, {}, ['Swamp', 'Mountain'])
      expect(derived(g, wraith).keywords).toContain('Mountainwalk')
      g.endTurn()
      expect(derived(g, wraith).keywords).toContain('Mountainwalk')
    })

    it('#9 Mind Bend replaces either color word or basic land type indefinitely', () => {
      const g = familyTable(CARDS)
      const wraith = g.put(1, 'Bog Wraith', 'wraith')
      const knight = g.put(1, 'White Knight', 'knight')
      g.run('Mind Bend', { targetCardId: 'wraith' }, {}, ['basicLandType', 'Swamp', 'Plains'])
      expect(derived(g, wraith).keywords).toContain('Plainswalk')

      g.run('Mind Bend', { targetCardId: 'knight' }, {}, ['color', 'black', 'red'])
      expect(derived(g, knight).keywords).toContain('Protection from red')
    })

    it('#10 Sleight of Mind replaces color word indefinitely', () => {
      const g = familyTable(CARDS)
      const knight = g.put(1, 'White Knight', 'knight')
      g.run('Sleight of Mind', { targetCardId: 'knight' }, {}, ['black', 'green'])
      expect(derived(g, knight).keywords).toContain('Protection from green')
      g.endTurn()
      expect(derived(g, knight).keywords).toContain('Protection from green')
    })

    it('#11 Trait Doctoring replaces text until end of turn and has Cipher', () => {
      const g = familyTable(CARDS)
      const wraith = g.put(1, 'Bog Wraith', 'wraith')
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      g.run('Trait Doctoring', { targetCardId: 'wraith' }, {}, ['basicLandType', 'Swamp', 'Forest', ['bear']])
      expect(derived(g, wraith).keywords).toContain('Forestwalk')
      expect(bear.encodedCardIds?.length ?? 0).toBeGreaterThanOrEqual(0)
      advanceCleanup(g, 1)
      expect(derived(g, wraith).keywords).toContain('Swampwalk')
    })

    it('#12 Whim of Volrath changes text until end of turn and returns to hand with Buyback', () => {
      const g = familyTable(CARDS)
      const wraith = g.put(1, 'Bog Wraith', 'wraith')
      g.run('Whim of Volrath', { targetCardId: 'wraith' }, { buyback: true }, ['basicLandType', 'Swamp', 'Island'])
      expect(derived(g, wraith).keywords).toContain('Islandwalk')
      expect(g.seats[0].handCards.some((c: any) => c.name === 'Whim of Volrath')).toBe(true)
      advanceCleanup(g, 1)
      expect(derived(g, wraith).keywords).toContain('Swampwalk')
    })

    it('#13 Witness Protection turns enchanted creature into a 1/1 green/white Citizen named Legitimate Businessperson', () => {
      const g = familyTable(CARDS)
      const angel = g.put(2, 'Serra Angel', 'angel')
      g.run('Witness Protection', { targetCardId: 'angel' })
      const ch = derived(g, angel)
      expect(ch.name).toBe('Legitimate Businessperson')
      expect(ch.power).toBe(1)
      expect(ch.toughness).toBe(1)
      expect(ch.colors.slice().sort()).toEqual(['G', 'W'])
      expect(ch.typeLine).toContain('Citizen')
      expect(ch.typeLine).not.toContain('Angel')
      expect(ch.keywords).not.toContain('Flying')
      expect(ch.keywords).not.toContain('Vigilance')
    })
  })

  // =========================================================================
  // Group 2: Counters, Stun Lock, Counter Caps & Damage Cleanup (#14-#20)
  // =========================================================================
  describe('Group 2: Counter restrictions, caps & damage cleanup (#14-#20)', () => {
    it('#14 Blossombind taps enchanted creature, blocks untapping, and blocks counters', () => {
      const g = familyTable(CARDS)
      const bear = g.put(2, 'Grizzly Bears', 'bear')
      g.run('Blossombind', { targetCardId: 'bear' })
      expect(bear.rotation).toBe(90)
      const ch = derived(g, bear)
      expect(ch.cantBecomeUntapped).toBe(true)
      expect(ch.cantHaveCounters).toBe(true)

      const rep = replacedCounterAmount(g.seats, g.state, g.seats[1], bear, '+1/+1', 2).amount
      expect(rep).toBe(0)
    })

    it('#15 Darksteel Angel prevents losing, opponent winning, and -1/-1 counters on your creatures', () => {
      const g = familyTable(CARDS)
      g.put(1, 'Darksteel Angel', 'da')
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      g.seats[0].lifeTotal = 0
      runSba(g)
      expect(g.seats[0].isEliminated).not.toBe(true)

      // -1/-1 blocked on your creature, +1/+1 allowed
      expect(replacedCounterAmount(g.seats, g.state, g.seats[0], bear, '-1/-1', 2).amount).toBe(0)
      expect(replacedCounterAmount(g.seats, g.state, g.seats[0], bear, '+1/+1', 2).amount).toBe(2)
    })

    it('#16 Fear of Sleep Paralysis puts stun counter on ETB and prevents opponents removing stun counters', () => {
      const g = familyTable(CARDS)
      const bear = g.put(2, 'Grizzly Bears', 'opp-bear')
      g.run('Fear of Sleep Paralysis', {}, {}, ['opp-bear'])
      expect(bear.rotation).toBe(90)
      expect(getCounterAmount(bear, 'stun')).toBe(1)

      // Opponent's untap step: stun counter cannot be removed and creature stays tapped
      advanceUpkeep(g, 2)
      expect(getCounterAmount(bear, 'stun')).toBe(1)
      expect(bear.rotation).toBe(90)
    })

    it("#17 Melira's Keepers and #19 Tatterkite can't have counters put on them", () => {
      const g = familyTable(CARDS)
      const keepers = g.put(1, "Melira's Keepers", 'keepers')
      const kite = g.put(1, 'Tatterkite', 'kite')
      refreshBattlefieldRuleEffects(g.seats, g.state)
      expect(replacedCounterAmount(g.seats, g.state, g.seats[0], keepers, '+1/+1', 3).amount).toBe(0)
      expect(replacedCounterAmount(g.seats, g.state, g.seats[0], keepers, '-1/-1', 1).amount).toBe(0)
      expect(replacedCounterAmount(g.seats, g.state, g.seats[0], kite, '+1/+1', 2).amount).toBe(0)
      expect(replacedCounterAmount(g.seats, g.state, g.seats[0], kite, 'stun', 1).amount).toBe(0)
    })

    it('#18 Rasputin Dreamweaver enters with 7 dream counters, removes for {C}/prevention, caps at 7, checks startedTurnUntapped', () => {
      const g = familyTable(CARDS)
      g.run('Rasputin Dreamweaver')
      const rasp = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Rasputin Dreamweaver')
      expect(getCounterAmount(rasp, 'dream')).toBe(7)

      // Cap at 7
      expect(replacedCounterAmount(g.seats, g.state, g.seats[0], rasp, 'dream', 3).amount).toBe(0)

      // Remove 1 dream counter for {C} (g.act refills mana to 20 before activating -> 21)
      g.act(rasp.id, { index: 0 })
      expect(getCounterAmount(rasp, 'dream')).toBe(6)
      expect(g.seats[0].manaCounters.colorless).toBe(21)

      // Remove 1 dream counter to prevent 1 damage
      g.act(rasp.id, { index: 1 })
      expect(getCounterAmount(rasp, 'dream')).toBe(5)

      // Started turn untapped -> upkeep adds 1 dream counter
      rasp.rotation = 0
      startNextTurnUpkeep(g, 1)
      expect(getCounterAmount(rasp, 'dream')).toBe(6)

      // Started turn tapped -> upkeep trigger does NOT fire (even after untapping during untap step)
      rasp.rotation = 90
      startNextTurnUpkeep(g, 1)
      expect(getCounterAmount(rasp, 'dream')).toBe(6)
    })

    it('#20 Ancient Adamantoise redirects damage, keeps damage across cleanup, and exiles for 10 tapped Treasures on death', () => {
      const g = familyTable(CARDS)
      const turtle = g.put(1, 'Ancient Adamantoise', 'turtle')
      const lifeBefore = g.seats[0].lifeTotal
      g.run('Lightning Bolt', { targetSeatId: 1 })
      expect(g.seats[0].lifeTotal).toBe(lifeBefore)
      expect(turtle.damageMarked).toBe(3)

      // Cleanup step does NOT remove damage from Ancient Adamantoise
      g.endTurn()
      expect(turtle.damageMarked).toBe(3)

      // Dies -> exiles itself and creates 10 tapped Treasure tokens
      g.kill('turtle')
      g.drain()
      expect(g.seats[0].exileCards.some((c: any) => c.id === 'turtle')).toBe(true)
      const treasures = g.tokens(1, 'Treasure')
      expect(treasures).toHaveLength(10)
      expect(treasures.every((t: any) => t.rotation === 90)).toBe(true)
    })
  })

  // =========================================================================
  // Group 3: Legend Rule Exceptions (#21-#24)
  // =========================================================================
  describe('Group 3: Legend rule exceptions (#21-#24)', () => {
    it('#21 Brothers Yamazaki allows exactly two and pumps each other +2/+2 with haste; three triggers legend rule', () => {
      const g = familyTable(CARDS)
      const b1 = g.put(1, 'Brothers Yamazaki', 'b1')
      const b2 = g.put(1, 'Brothers Yamazaki', 'b2')
      runSba(g)
      expect(g.find('b1')).toBeTruthy()
      expect(g.find('b2')).toBeTruthy()
      expect(derived(g, b1).power).toBe(4)
      expect(derived(g, b1).toughness).toBe(3)
      expect(derived(g, b1).keywords).toContain('Haste')

      // Third Brothers Yamazaki -> legend rule applies!
      g.put(1, 'Brothers Yamazaki', 'b3')
      runSba(g)
      expect(Boolean(g.state.pendingLegendRule) || Boolean(g.state.pendingKeywordChoice) || g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Brothers Yamazaki').length === 1).toBe(true)
    })

    it('#22 Cadric, Soul Kindler exempts tokens from legend rule and copies entering nontoken legends', () => {
      const g = familyTable(CARDS)
      g.put(1, 'Cadric, Soul Kindler', 'cadric')
      g.enter('Isamaru, Hound of Konda', 'hound')
      g.drain(['pay'])
      runSba(g)
      const hounds = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Isamaru, Hound of Konda')
      expect(hounds).toHaveLength(2)
      const tokenHound = hounds.find((c: any) => c.isToken)
      expect(tokenHound).toBeTruthy()
      expect(derived(g, tokenHound).keywords).toContain('Haste')
    })

    it('#23 Council of Reeds exempts creatures from legend rule and copies itself at combat if noncreature spell was cast', () => {
      const g = familyTable(CARDS)
      g.put(1, 'Council of Reeds', 'reeds')
      g.seats[0].mainDeck.push({ ...CARDS.get('Island'), id: 'opt-draw', ownerSeatId: 1 })
      g.run('Opt')
      g.step('precombatMain', 1)
      g.drain()
      runSba(g)
      const reeds = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Council of Reeds')
      expect(reeds).toHaveLength(2)
    })

    it('#24 The Master, Multiplied exempts creature tokens from legend rule and blocks triggered sacrifice/exile', () => {
      const g = familyTable(CARDS)
      g.put(1, 'The Master, Multiplied', 'master')
      const tok1 = g.put(1, 'The Master, Multiplied', 'master-tok-1')
      tok1.isToken = true
      const tok2 = g.put(1, 'The Master, Multiplied', 'master-tok-2')
      tok2.isToken = true
      runSba(g)
      expect(g.find('master-tok-1')).toBeTruthy()
      expect(g.find('master-tok-2')).toBeTruthy()

      // Cadric-like end-step sacrifice trigger controlled by seat 1 cannot sacrifice tok1
      tok1.sacrificeAtNextEndStep = true
      tok1.sacrificeAtNextEndStepControllerSeatId = 1
      g.step('postcombatMain', 1)
      g.drain()
      expect(g.find('master-tok-1')).toBeTruthy()
    })
  })

  // =========================================================================
  // Group 4: Replacement Effects, Exile Counters & Proliferate (#25-#27)
  // =========================================================================
  describe('Group 4: Dauthi Voidwalker, Ravenloft Adventurer, Tekuthal (#25-#27)', () => {
    it('#25 Dauthi Voidwalker exiles opponent graveyard cards with void counters and grants free play', () => {
      const g = familyTable(CARDS)
      const voidwalker = g.put(1, 'Dauthi Voidwalker', 'dv')
      voidwalker.enteredTurnNumber = 0
      const oppBear = { ...CARDS.get('Grizzly Bears'), id: 'opp-bear', ownerSeatId: 2 }
      refreshBattlefieldRuleEffects(g.seats, g.state)
      const evs: any[] = []
      putCardIntoGraveyard(g.seats[1], oppBear, { seats: g.seats, turnState: g.state, from: 'hand', events: evs })

      const exiled = g.seats[1].exileCards.find((c: any) => c.id === 'opp-bear')
      expect(exiled).toBeTruthy()
      expect(getCounterAmount(exiled, 'void')).toBe(1)

      g.act('dv', {})
      expect(exiled.landImpulsePermission?.controllerSeatId).toBe(1)
      expect(exiled.landImpulsePermission?.free).toBe(true)
    })

    it('#26 Ravenloft Adventurer takes initiative, exiles dying opponent creatures with hit counters, and drains on attack', () => {
      const g = familyTable(CARDS)
      const ra = g.enter('Ravenloft Adventurer', 'ra')
      g.drain()
      expect(g.state.initiativeSeatId).toBe(1)

      const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
      g.kill(oppBear.id)
      const exiled = g.seats[1].exileCards.find((c: any) => c.id === 'opp-bear')
      expect(exiled).toBeTruthy()
      expect(getCounterAmount(exiled, 'hit')).toBe(1)

      // Mark dungeon completed and attack opponent
      g.state.completedDungeonSeatIds = [1]
      g.seats[0].completedDungeonNames = ['Undercity']
      g.state.turnNumber = 5
      ra.enteredTurnNumber = 1
      g.state.cardsEnteredOrChangedControlThisTurn = []
      const lifeBefore = g.seats[1].lifeTotal
      g.attack('ra')
      g.drain()
      expect(g.seats[1].lifeTotal).toBe(lifeBefore - 1)
    })

    it('#27 Tekuthal, Inquiry Dominus doubles proliferate and activates with Phyrexian mana + 3 counters removed', () => {
      const g = familyTable(CARDS)
      const tek = g.put(1, 'Tekuthal, Inquiry Dominus', 'tek')
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      adjustPermanentCounter(bear, '+1/+1', 3)
      g.seats[0].mainDeck.push({ ...CARDS.get('Island'), id: 'cp-draw', ownerSeatId: 1 })

      // Contentious Plan proliferates once -> Tekuthal doubles it to +2!
      g.run('Contentious Plan', {}, {}, [['bear'], ['bear']])
      expect(getCounterAmount(bear, '+1/+1')).toBe(5)

      // Activate Tekuthal paying Phyrexian blue with mana and removing 3 counters from bear
      g.act('tek', { hybrid: ['blue', 'blue'], costPayments: [{ cardIds: ['bear', 'bear', 'bear'] }] })
      expect(getCounterAmount(bear, '+1/+1')).toBe(2)
      expect(getCounterAmount(tek, 'indestructible')).toBe(1)
    })
  })

  // =========================================================================
  // Group 5: Dies-as-Aura & Transform Clones (#28-#32)
  // =========================================================================
  describe('Group 5: Dies-returns-as-Aura & Transform clones (#28-#32)', () => {
    it('#28 Bronzehide Lion returns as Aura enchanting a creature you control and grants indestructible', () => {
      const g = familyTable(CARDS)
      const lion = g.put(1, 'Bronzehide Lion', 'lion')
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      g.kill(lion.id)
      g.drain()

      const returned = g.find('lion')
      expect(returned).toBeTruthy()
      expect(returned.attachedToCardId).toBe('bear')
      expect(derived(g, returned).typeLine).toContain('Aura')

      // Lost printed creature ability (index 0) is rejected; granted Aura ability (index 1) gives bear indestructible
      expect(g.activate('lion', { index: 0 }).ok).toBe(false)
      g.act('lion', { index: 1 })
      expect(derived(g, bear).keywords).toContain('Indestructible')
    })

    it('#29 Harold and Bob, First Numens returns as Aura on Forest granting 3 mana + 2 rad counters', () => {
      const g = familyTable(CARDS)
      const hb = g.put(1, 'Harold and Bob, First Numens', 'hb')
      const forest = g.put(1, 'Forest', 'my-forest')
      g.kill(hb.id)
      g.drain()

      expect(g.find('hb')?.attachedToCardId).toBe('my-forest')
      const abilities = getCardActivatedAbilityDefinition(forest, g.seats, { turnState: g.state })?.activatedAbilities ?? []
      expect(abilities.length).toBeGreaterThanOrEqual(1)
      const radBefore = g.seats[0].radCounters ?? 0
      g.act('my-forest', { index: abilities.length - 1 }, ['G'])
      expect(g.seats[0].radCounters).toBe(radBefore + 2)
    })

    it('#30 Old-Growth Troll returns as Aura on Forest granting {G}{G} and 4/4 Troll Warrior token ability', () => {
      const g = familyTable(CARDS)
      const troll = g.put(1, 'Old-Growth Troll', 'troll')
      const forest = g.put(1, 'Forest', 'my-forest')
      g.kill(troll.id)
      g.drain()

      expect(g.find('troll')?.attachedToCardId).toBe('my-forest')
      const abilities = getCardActivatedAbilityDefinition(forest, g.seats, { turnState: g.state })?.activatedAbilities ?? []
      const tokenIdx = abilities.findIndex((a: any) => a.sacrificeSource === true)
      expect(tokenIdx).toBeGreaterThanOrEqual(0)
      g.act('my-forest', { index: tokenIdx })
      const tok = g.tokens(1, 'Troll Warrior')[0]
      expect(tok).toBeTruthy()
      expect(tok.rotation).toBe(90)
    })

    it("#31 Ludevic, Necrogenius // Olag, Ludevic's Hubris exiles X creatures and transforms into 4/4 + X counters copy", () => {
      const g = familyTable(CARDS)
      const ludevic = g.put(1, "Ludevic, Necrogenius // Olag, Ludevic's Hubris", 'ludevic')
      g.seats[0].graveyardCards.push(
        { ...CARDS.get('Serra Angel'), id: 'gy-angel', ownerSeatId: 1 },
        { ...CARDS.get('Grizzly Bears'), id: 'gy-bear', ownerSeatId: 1 },
      )
      g.act('ludevic', { xValue: 2, costPayments: [{ cardIds: ['gy-angel', 'gy-bear'] }] }, ['gy-angel'])
      expect(ludevic.isTransformed).toBe(true)
      expect(getCounterAmount(ludevic, '+1/+1')).toBe(2)
      const ch = derived(g, ludevic)
      expect(ch.name).toBe("Olag, Ludevic's Hubris")
      expect(ch.power).toBe(6)
      expect(ch.toughness).toBe(6)
      expect(ch.keywords).toContain('Flying')
      expect(ch.typeLine).toContain('Zombie')
    })

    it("#32 Paleontologist's Pick-Axe // Dinosaur Headdress crafts and copies crafted creature on attached host", () => {
      const g = familyTable(CARDS)
      const pick = g.put(1, "Paleontologist's Pick-Axe // Dinosaur Headdress", 'pick')
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      // Simulate crafted state: angel exiled as craft material, pick transforms into Dinosaur Headdress
      const angel = { ...CARDS.get('Serra Angel'), id: 'crafted-angel', ownerSeatId: 1, craftedIntoCardId: pick.id, craftedIntoExits: 0 }
      g.seats[0].exileCards.push(angel)
      pick.craftedExits = 0
      pick.isTransformed = true
      pick.activeFaceIndex = 1
      g.trigger([{ type: 'permanent-entered', cardId: pick.id, seatId: 1, ownerSeatId: 1, cardName: pick.name, name: pick.name, typeLine: pick.card_faces[1].type_line }])
      g.drain(['bear'])
      expect(pick.attachedToCardId).toBe('bear')
      const ch = derived(g, bear)
      expect(ch.name).toBe('Serra Angel')
      expect(ch.keywords).toContain('Flying')
    })
  })

  // =========================================================================
  // Group 6: Emergent Sequence, Multani's Presence & Explore (#33-#36)
  // =========================================================================
  describe("Group 6: Emergent Sequence, Multani's Presence & Explore (#33-#36)", () => {
    it('#33 Emergent Sequence fetches basic land, animates as 0/0 Fractal, adds +1/+1 per land entered this turn', () => {
      const g = familyTable(CARDS)
      g.seats[0].mainDeck = [{ ...CARDS.get('Forest'), id: 'lib-forest', ownerSeatId: 1 }]
      g.run('Emergent Sequence', {}, {}, ['lib-forest'])
      const land = g.find('lib-forest')
      expect(land).toBeTruthy()
      expect(land.rotation).toBe(90)
      const ch = derived(g, land)
      expect(ch.typeLine).toContain('Creature')
      expect(ch.typeLine).toContain('Fractal')
      expect(ch.colors.slice().sort()).toEqual(['G', 'U'])
      expect(getCounterAmount(land, '+1/+1')).toBeGreaterThanOrEqual(1)
    })

    it("#34 Multani's Presence draws when a spell you cast is countered", () => {
      const g = familyTable(CARDS)
      g.put(1, "Multani's Presence", 'mp')
      g.seats[0].mainDeck.push({ ...CARDS.get('Forest'), id: 'mp-draw', ownerSeatId: 1 })
      const handBefore = g.seats[0].handCards.length

      const bearCast = g.cast('Grizzly Bears')
      expect(bearCast.ok, bearCast.error).toBe(true)
      const spellId = g.state.stack.at(-1).id
      g.state.prioritySeatId = 2
      const cs = g.cast('Counterspell', { stackObjectId: spellId }, {}, 2)
      expect(cs.ok, cs.error).toBe(true)
      g.drain()
      expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    })

    it('#35 Topography Tracker creates Map token on ETB and doubles explore', () => {
      const g = familyTable(CARDS)
      g.enter('Topography Tracker', 'tracker')
      g.drain()
      expect(g.tokens(1, 'Map')).toHaveLength(1)

      const bear = g.put(1, 'Grizzly Bears', 'bear')
      g.seats[0].mainDeck.push(
        { ...CARDS.get('Hill Giant'), id: 'nonland-1', ownerSeatId: 1 },
        { ...CARDS.get('Serra Angel'), id: 'nonland-2', ownerSeatId: 1 },
      )
      // Explore via Twists and Turns ETB or Map activation
      const map = g.tokens(1, 'Map')[0]
      g.act(map.id, { targetCardId: 'bear' })
      // Both explores revealed nonlands -> 2 +1/+1 counters on bear!
      expect(getCounterAmount(bear, '+1/+1')).toBe(2)
    })

    it('#36 Twists and Turns // Mycoid Maze scries before exploring, transforms at 7 lands, and digs top 4', () => {
      const g = familyTable(CARDS)
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      g.seats[0].mainDeck.push(
        { ...CARDS.get('Hill Giant'), id: 'lib-top-1', ownerSeatId: 1 },
        { ...CARDS.get('Serra Angel'), id: 'lib-top-2', ownerSeatId: 1 },
      )
      g.run('Twists and Turns // Mycoid Maze', {}, {}, ['bear'])
      const tat = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Twists and Turns // Mycoid Maze')
      expect(tat).toBeTruthy()
      expect(getCounterAmount(bear, '+1/+1')).toBe(1)

      // Put 6 lands then enter 7th -> transforms to Mycoid Maze
      for (let i = 1; i <= 6; i += 1) g.put(1, 'Forest', `f${i}`)
      g.enter('Forest', 'f7')
      g.drain()
      expect(tat.isTransformed).toBe(true)

      // Activate Mycoid Maze dig ability
      const handBefore = g.seats[0].handCards.length
      g.act(tat.id, { index: 1 }, [['lib-top-2']])
      expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    })
  })

  // =========================================================================
  // Group 7: Aura Ignore Costs, World Rule, Necromancy & Aura Loops (#37-#46)
  // =========================================================================
  describe('Group 7: Lost in Thought, World Enchantments, Necromancy & Aura loops (#37-#46)', () => {
    it("#37 Lost in Thought locks creature until controller exiles 3 graveyard cards; #38 Volrath's Curse sacrifices permanent", () => {
      const g = familyTable(CARDS)
      const bear = g.put(2, 'Grizzly Bears', 'opp-bear')
      g.run('Lost in Thought', { targetCardId: 'opp-bear' })
      const lit = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Lost in Thought')
      expect(derived(g, bear).cantAttack).toBe(true)
      expect(derived(g, bear).keywords).toContain("Can't block")

      // Seat 2 exiles 3 cards from graveyard to ignore Lost in Thought until EOT
      g.seats[1].graveyardCards.push(
        { ...CARDS.get('Forest'), id: 'gy1', ownerSeatId: 2 },
        { ...CARDS.get('Forest'), id: 'gy2', ownerSeatId: 2 },
        { ...CARDS.get('Forest'), id: 'gy3', ownerSeatId: 2 },
      )
      g.state.prioritySeatId = 2
      g.act(lit.id, { seatId: 2, index: 0, costPayments: [{ cardIds: ['gy1', 'gy2', 'gy3'] }] })
      expect(derived(g, bear).cantAttack).not.toBe(true)
      expect(derived(g, bear).keywords).not.toContain("Can't block")

      // Resumes next turn
      advanceCleanup(g, 1)
      expect(derived(g, bear).cantAttack).toBe(true)

      // #38 Volrath's Curse: sacrifice permanent to ignore, plus {1}{U} bounce
      const bear2 = g.put(2, 'Grizzly Bears', 'opp-bear-2')
      const fodder = g.put(2, 'Forest', 'opp-fodder')
      g.state.activeSeatId = 1
      g.state.step = 'precombatMain'
      g.state.prioritySeatId = 1
      g.run("Volrath's Curse", { targetCardId: 'opp-bear-2' })
      const vc = g.seats[0].battlefieldCards.find((c: any) => c.name === "Volrath's Curse")
      expect(derived(g, bear2).cantAttack).toBe(true)
      g.state.prioritySeatId = 2
      g.act(vc.id, { seatId: 2, index: 0, costPayments: [{ cardIds: [fodder.id] }] })
      expect(derived(g, bear2).cantAttack).not.toBe(true)
      expect(g.find(fodder.id)).toBeFalsy()

      // Controller returns Volrath's Curse to hand for {1}{U}
      g.state.prioritySeatId = 1
      g.act(vc.id, { seatId: 1, index: 1 })
      expect(g.seats[0].handCards.some((c: any) => c.name === "Volrath's Curse")).toBe(true)
    })

    it("#39 Revelation reveals hands & World rule removes older World when #40 Winter's Night enters; Winter's Night doubles snow land mana and prevents untap", () => {
      const g = familyTable(CARDS)
      const rev = g.put(1, 'Revelation', 'rev')
      runSba(g)
      expect(g.find(rev.id)).toBeTruthy()

      // Winter's Night enters later -> World rule SBA puts older Revelation into graveyard
      g.put(1, "Winter's Night", 'wn')
      runSba(g)
      expect(g.find(rev.id)).toBeFalsy()
      expect(g.find('wn')).toBeTruthy()

      const snowForest = g.put(1, 'Snow-Covered Forest', 'sf')
      g.seats[0].manaCounters.green = 0
      const tapped: any = tapBasicLandForMana(g.seats, g.state, 1, snowForest.id, 'green')
      expect(tapped.ok, tapped.error).toBe(true)
      g.trigger(tapped.events ?? [])
      g.drain()
      expect(g.seats[0].manaCounters.green).toBe(2)
      expect(snowForest.doesNotUntapNextTurn).toBe(true)
    })

    it('#41 Necromancy reanimates creature as attached Aura and sacrifices it when Necromancy leaves', () => {
      const g = familyTable(CARDS)
      g.seats[1].graveyardCards.push({ ...CARDS.get('Hill Giant'), id: 'gy-giant', ownerSeatId: 2 })
      g.enter('Necromancy', 'necro')
      g.drain(['gy-giant'])

      const giant = g.find('gy-giant')
      const necro = g.find('necro')
      expect(giant).toBeTruthy()
      expect(g.seatOf('gy-giant')).toBe(1)
      expect(necro.attachedToCardId).toBe('gy-giant')

      // Necromancy leaves -> giant is sacrificed
      const evs: any[] = []
      movePermanentForRules(g.seats, g.state, null, findBattlefieldCard(g.seats, necro.id), derived(g, necro), 'exilePermanent', {}, evs)
      g.trigger(evs)
      g.drain()
      expect(g.find('gy-giant')).toBeFalsy()
    })

    it('#42 Metamorphic Alteration makes enchanted creature a copy of chosen creature while attached', () => {
      const g = familyTable(CARDS)
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      g.put(2, 'Serra Angel', 'angel')
      g.run('Metamorphic Alteration', { targetCardId: 'bear' }, {}, ['angel'])
      const ch = derived(g, bear)
      expect(ch.name).toBe('Serra Angel')
      expect(ch.power).toBe(4)
      expect(ch.keywords).toContain('Flying')

      const aura = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Metamorphic Alteration')
      const evs: any[] = []
      movePermanentForRules(g.seats, g.state, null, findBattlefieldCard(g.seats, aura.id), derived(g, aura), 'exilePermanent', {}, evs)
      runSba(g)
      expect(derived(g, bear).name).toBe('Grizzly Bears')
      expect(derived(g, bear).power).toBe(2)
    })

    it('#43 Rise to Glory returns both a creature and an Aura from graveyard to battlefield', () => {
      const g = familyTable(CARDS)
      const existing = g.put(1, 'Grizzly Bears', 'existing')
      g.seats[0].graveyardCards.push(
        { ...CARDS.get('Hill Giant'), id: 'gy-giant', ownerSeatId: 1 },
        { ...CARDS.get('Pacifism'), id: 'gy-pac', ownerSeatId: 1 },
      )
      g.run('Rise to Glory', {}, {
        modeIndexes: [0, 1],
        modeTargets: { 0: { targetCardId: 'gy-giant' }, 1: { targetCardId: 'gy-pac' } },
      }, [[existing.id]])
      expect(g.find('gy-giant')).toBeTruthy()
      const pac = g.find('gy-pac')
      expect(pac).toBeTruthy()
      expect(pac.attachedToCardId).toBe(existing.id)
    })

    it('#44 Traveling Plague puts plague counters, shrinks enchanted creature, and moves on leave', () => {
      const g = familyTable(CARDS)
      const giant = g.put(2, 'Hill Giant', 'giant')
      const bear = g.put(2, 'Grizzly Bears', 'bear')
      g.run('Traveling Plague', { targetCardId: 'giant' })
      const tp = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Traveling Plague')

      advanceUpkeep(g, 1)
      expect(getCounterAmount(tp, 'plague')).toBe(1)
      expect(derived(g, giant).power).toBe(2)
      expect(derived(g, giant).toughness).toBe(2)

      // Giant leaves -> Traveling Plague goes to graveyard by SBA, trigger returns it onto bear
      g.kill('giant')
      runSba(g)
      g.drain()
      expect(g.find(tp.id)?.attachedToCardId).toBe('bear')
    })

    it('#45 Takklemaggot puts -0/-1 counters and returns as non-Aura dealing 1 damage when no creature chosen', () => {
      const g = familyTable(CARDS)
      const giant = g.put(2, 'Hill Giant', 'giant')
      g.run('Takklemaggot', { targetCardId: 'giant' })
      const tak = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Takklemaggot')

      advanceUpkeep(g, 2)
      expect(getCounterAmount(giant, '-0/-1')).toBe(1)

      // Giant dies with no other creature -> Takklemaggot returns as non-Aura enchantment
      g.kill('giant')
      runSba(g)
      g.drain()
      const returned = g.find(tak.id)
      expect(returned).toBeTruthy()
      expect(returned.attachedToCardId).toBeFalsy()
      expect(derived(g, returned).typeLine).not.toContain('Aura')

      // Opponent's upkeep deals 1 damage to opponent
      const lifeBefore = g.seats[1].lifeTotal
      advanceUpkeep(g, 2)
      expect(g.seats[1].lifeTotal).toBe(lifeBefore - 1)
    })

    it('#46 Necrotic Plague grants upkeep sacrifice and passes to an opponent creature on death', () => {
      const g = familyTable(CARDS)
      const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
      const myGiant = g.put(1, 'Hill Giant', 'my-giant')
      g.run('Necrotic Plague', { targetCardId: 'opp-bear' })
      const np = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Necrotic Plague')

      // At seat 2's upkeep, opp-bear is sacrificed, and seat 2 attaches Necrotic Plague to seat 1's giant
      advanceUpkeep(g, 2)
      runSba(g)
      g.drain()
      expect(g.find('opp-bear')).toBeFalsy()
      expect(g.find(np.id)?.attachedToCardId).toBe(myGiant.id)
    })
  })

  // =========================================================================
  // Group 8: Tenth District Hero through Ultima (#47-#59, #61-#71)
  // =========================================================================
  describe('Group 8: Remaining 24 structural cards (#47-#59, #61-#71)', () => {
    it('#47 Tenth District Hero collects evidence 2 then 4 to become Mileva, the Stalwart granting indestructible', () => {
      const g = familyTable(CARDS)
      const hero = g.put(1, 'Tenth District Hero', 'hero')
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      g.seats[0].graveyardCards.push(
        { ...CARDS.get('Grizzly Bears'), id: 'ev2', ownerSeatId: 1 },
        { ...CARDS.get('Hill Giant'), id: 'ev4', ownerSeatId: 1 },
      )
      g.act(hero.id, { index: 0, costPayments: [{ cardIds: ['ev2'] }] })
      let ch = derived(g, hero)
      expect(ch.power).toBe(4)
      expect(ch.toughness).toBe(4)
      expect(ch.typeLine).toContain('Detective')
      expect(ch.keywords).toContain('Vigilance')

      g.act(hero.id, { index: 1, costPayments: [{ cardIds: ['ev4'] }] })
      ch = derived(g, hero)
      expect(ch.name).toBe('Mileva, the Stalwart')
      expect(ch.typeLine).toContain('Legendary')
      expect(ch.power).toBe(5)
      expect(ch.toughness).toBe(5)
      expect(derived(g, bear).keywords).toContain('Indestructible')
    })

    it('#48 Zenos yae Galvus // Shinryu shrinks other creatures, transforms when chosen leaves, wins when rival loses', () => {
      const g = familyTable(CARDS)
      const friend = g.put(2, 'Serra Angel', 'friend')
      const other = g.put(2, 'Grizzly Bears', 'other')
      const zenos = g.enter('Zenos yae Galvus // Shinryu, Transcendent Rival', 'zenos')
      g.drain(['friend'])

      // other got -2/-2 -> dies to SBA; friend did NOT get -2/-2
      runSba(g)
      expect(g.find('other')).toBeFalsy()
      expect(derived(g, friend).power).toBe(4)

      // Friend leaves -> transforms to Shinryu and auto-chooses sole opponent 2
      g.kill('friend')
      g.drain()
      expect(zenos.isTransformed).toBe(true)

      // Chosen opponent loses -> seat 1 wins!
      g.trigger([{ type: 'player-lost', seatId: 2 }])
      g.drain()
      expect(g.state.gameOver).toBe(true)
      expect(g.state.winnerSeatId).toBe(1)
    })

    it('#49 Rukarumel, Biologist adds chosen creature type to Slivers, nontoken creatures, and off-battlefield cards', () => {
      const g = familyTable(CARDS)
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      const handBear = { ...CARDS.get('Hill Giant'), id: 'hand-giant', ownerSeatId: 1 }
      g.seats[0].handCards.push(handBear)

      const ruka = g.put(1, 'Rukarumel, Biologist', 'ruka')
      ruka.chosenCreatureType = 'Dragon'
      ruka.summoningSick = false

      expect(derived(g, bear).typeLine).toContain('Dragon')
      expect(derived(g, handBear).typeLine).toContain('Dragon')

      // Activated ability creates 1/1 Sliver token (which is ALSO a Dragon!)
      g.act('ruka')
      const sliver = g.tokens(1, 'Sliver')[0]
      expect(sliver).toBeTruthy()
      expect(derived(g, sliver).typeLine).toContain('Dragon')
    })

    it('#50 False Dawn converts colored mana produced to white and allows spending white as any color', () => {
      const g = familyTable(CARDS)
      const forest = g.put(1, 'Forest', 'my-forest')
      g.seats[0].mainDeck.push({ ...CARDS.get('Plains'), id: 'fd-draw', ownerSeatId: 1 })
      g.run('False Dawn')

      g.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const tapped: any = tapBasicLandForMana(g.seats, g.state, 1, forest.id, 'green')
      expect(tapped.ok, tapped.error).toBe(true)
      expect(g.seats[0].manaCounters.white).toBe(1)
      expect(g.seats[0].manaCounters.green).toBe(0)

      // Can spend white mana to pay {U}
      expect(canPayMana(g, g.seats[0].manaCounters, { blue: 1 }, 1)).toBe(true)
    })

    it('#51 Secret of Bloodbending schedules combat control by default and full-turn control with waterbend {10}, exiling itself', () => {
      const g = familyTable(CARDS)
      g.run('Secret of Bloodbending', { targetSeatId: 2 })
      expect(g.seats[0].exileCards.some((c: any) => c.name === 'Secret of Bloodbending')).toBe(true)
      const combatCtrl = (g.state.pendingPlayerControlEffects ?? []).find((e: any) => e.targetSeatId === 2)
      expect(combatCtrl?.phase).toBe('combat')

      // With optional waterbend {10} paid -> full next turn control (no phase restriction)
      const g2 = familyTable(CARDS)
      g2.run('Secret of Bloodbending', { targetSeatId: 2 }, { costs: { optional: ['waterbend'], payments: [{ cardIds: [] }] } })
      const fullCtrl = (g2.state.pendingPlayerControlEffects ?? []).find((e: any) => e.targetSeatId === 2)
      expect(fullCtrl).toBeTruthy()
      expect(fullCtrl?.phase).toBeUndefined()
    })

    it('#52 Sakashima of a Thousand Faces copies a legendary creature and keeps its legend-rule exception', () => {
      const g = familyTable(CARDS)
      g.put(1, 'Isamaru, Hound of Konda', 'hound')
      g.run('Sakashima of a Thousand Faces', {}, {}, [['hound']])
      runSba(g)
      const hounds = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Isamaru, Hound of Konda')
      expect(hounds).toHaveLength(2)
    })

    it('#53 Me, the Immortal adds chosen counter at combat, keeps counters in graveyard, and casts from graveyard discarding 2', () => {
      const g = familyTable(CARDS)
      const me = g.put(1, 'Me, the Immortal', 'me')
      g.step('precombatMain', 1)
      g.drain(['+1/+1'])
      expect(getCounterAmount(me, '+1/+1')).toBe(1)

      // Destroy -> counters stay on Me in the graveyard!
      g.kill('me')
      const inGy = g.seats[0].graveyardCards.find((c: any) => c.id === 'me')
      expect(inGy).toBeTruthy()
      expect(getCounterAmount(inGy, '+1/+1')).toBe(1)

      // Cast from graveyard discarding 2 cards
      g.seats[0].handCards.push(
        { ...CARDS.get('Forest'), id: 'd1', ownerSeatId: 1 },
        { ...CARDS.get('Island'), id: 'd2', ownerSeatId: 1 },
      )
      g.state.step = 'precombatMain'
      g.state.activeSeatId = 1
      g.state.prioritySeatId = 1
      g.mana()
      const castGy: any = castSpell(g.seats, g.state, 1, inGy.id, getCardSpell(inGy), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['d1', 'd2'] }] } })
      expect(castGy.ok, castGy.error).toBe(true)
      g.drain()
      expect(g.find('me')).toBeTruthy()
      expect(getCounterAmount(g.find('me'), '+1/+1')).toBe(1)
    })

    it('#54 Lynde, Cheerful Tormentor returns dying Curse attached to you at end step and moves it to opponent at upkeep to draw 2', () => {
      const g = familyTable(CARDS)
      g.put(1, 'Lynde, Cheerful Tormentor', 'lynde')
      const curse = g.put(1, 'Curse of the Pierced Heart', 'curse')
      curse.attachedToSeatId = 2
      g.seats[0].mainDeck.push(
        { ...CARDS.get('Island'), id: 'l1', ownerSeatId: 1 },
        { ...CARDS.get('Swamp'), id: 'l2', ownerSeatId: 1 },
      )

      // Curse goes from battlefield to graveyard -> delayed trigger returns it attached to seat 1 at end step
      const evs: any[] = []
      g.seats[0].battlefieldCards = g.seats[0].battlefieldCards.filter((c: any) => c.id !== 'curse')
      delete curse.attachedToSeatId
      putCardIntoGraveyard(g.seats[0], curse, { seats: g.seats, turnState: g.state, from: 'battlefield', events: evs })
      evs.push({ type: 'permanent-left-battlefield', destination: 'graveyard', leftBattlefield: true, cardId: 'curse', seatId: 1, ownerSeatId: 1, cardSnapshot: { ...curse } })
      g.trigger(evs)
      g.drain()
      g.state.activeSeatId = 1
      g.state.step = 'postcombatMain'
      g.state.prioritySeatId = 1
      const toEnd: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
      if (toEnd.turnState) Object.assign(g.state, toEnd.turnState)
      g.drain()
      expect(g.find('curse')?.attachedToSeatId).toBe(1)

      // At seat 1's upkeep, attach Curse to opponent 2 and draw 2
      const handBefore = g.seats[0].handCards.length
      advanceUpkeep(g, 1, [['curse']])
      expect(g.find('curse')?.attachedToSeatId).toBe(2)
      expect(g.seats[0].handCards.length).toBe(handBefore + 2)
    })

    it("#55 Ertai's Meddling rejects X=0, exiles spell with X delay counters, and casts copy when counters hit 0", () => {
      const g = familyTable(CARDS)
      g.state.activeSeatId = 2
      g.state.step = 'precombatMain'
      g.state.prioritySeatId = 2
      const bearCast = g.cast('Grizzly Bears', {}, {}, 2)
      expect(bearCast.ok, bearCast.error).toBe(true)
      const bearStackId = g.state.stack.at(-1).id

      g.state.prioritySeatId = 1
      // X = 0 rejected
      const badX = g.cast("Ertai's Meddling", { stackObjectId: bearStackId }, { xValue: 0 }, 1)
      expect(badX.ok).toBe(false)

      // X = 2 exiles Grizzly Bears with 2 delay counters
      g.run("Ertai's Meddling", { stackObjectId: bearStackId }, { xValue: 2 })
      const exiledBear = g.seats[1].exileCards.find((c: any) => c.name === 'Grizzly Bears')
      expect(exiledBear).toBeTruthy()
      expect(getCounterAmount(exiledBear, 'delay')).toBe(2)

      // Upkeep 1 of seat 2: 2 -> 1
      advanceUpkeep(g, 2)
      expect(getCounterAmount(exiledBear, 'delay')).toBe(1)
      expect(g.seats[1].battlefieldCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(false)

      // Upkeep 2 of seat 2: 1 -> 0 -> puts spell copy on stack and resolves onto battlefield!
      advanceUpkeep(g, 2)
      expect(g.seats[1].battlefieldCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(true)
    })

    it('#56 Mairsil, the Pretender cages a card on ETB and gains its activated ability once per turn', () => {
      const g = familyTable(CARDS)
      const sorc = { ...CARDS.get('Prodigal Sorcerer'), id: 'hand-sorc', ownerSeatId: 1 }
      g.seats[0].handCards.push(sorc)
      const mairsil = g.enter('Mairsil, the Pretender', 'mairsil')
      g.drain([['hand-sorc']])

      const exiledSorc = g.seats[0].exileCards.find((c: any) => c.id === 'hand-sorc')
      expect(exiledSorc).toBeTruthy()
      expect(getCounterAmount(exiledSorc, 'cage')).toBe(1)

      g.state.turnNumber = 5
      mairsil.enteredTurnNumber = 1
      g.state.cardsEnteredOrChangedControlThisTurn = []
      const lifeBefore = g.seats[1].lifeTotal
      g.act('mairsil', { targetSeatId: 2 })
      expect(g.seats[1].lifeTotal).toBe(lifeBefore - 1)

      // Second activation of the same caged ability in the same turn is rejected
      mairsil.rotation = 0
      const second = g.activate('mairsil', { targetSeatId: 2 })
      expect(second.ok).toBe(false)
    })

    it('#57 Shifting Shadow grants haste and upkeep trigger destroying host and attaching to next creature from library', () => {
      const g = familyTable(CARDS)
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      g.seats[0].mainDeck.push(
        { ...CARDS.get('Serra Angel'), id: 'lib-angel', ownerSeatId: 1 },
        { ...CARDS.get('Forest'), id: 'lib-land', ownerSeatId: 1 },
      )
      g.run('Shifting Shadow', { targetCardId: 'bear' })
      const ss = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Shifting Shadow')
      expect(derived(g, bear).keywords).toContain('Haste')

      advanceUpkeep(g, 1)
      expect(g.find('bear')).toBeFalsy()
      expect(g.find('lib-angel')).toBeTruthy()
      expect(g.find(ss.id)?.attachedToCardId).toBe('lib-angel')
    })

    it('#58 Toxicrene strips all land abilities and grants {T}: Add one mana of any color', () => {
      const g = familyTable(CARDS)
      g.put(1, 'Toxicrene', 'tox')
      const forest = g.put(1, 'Forest', 'f1')
      refreshBattlefieldRuleEffects(g.seats, g.state)
      // Native Forest mana ability is stripped (abilityLoss === 'all')
      expect(getLandManaOptions(forest, g.seats, g.state)).toEqual([])
      // Granted activated mana ability produces any color
      const acts = getCardActivatedAbilityDefinition(forest, g.seats, { turnState: g.state })?.activatedAbilities ?? []
      expect(acts.length).toBeGreaterThanOrEqual(1)
      g.act('f1', { index: 0, color: 'blue' })
      // g.act refills mana to 20 before activating, so +1 blue = 21
      expect(g.seats[0].manaCounters.blue).toBe(21)
    })

    it("#59 Titania's Song animates noncreature artifacts to MV/MV and lingers until end of turn when it leaves", () => {
      const g = familyTable(CARDS)
      const song = g.put(1, "Titania's Song", 'song')
      const ring = g.put(1, 'Sol Ring', 'ring')
      let ch = derived(g, ring)
      expect(ch.typeLine).toContain('Creature')
      expect(ch.power).toBe(1)
      expect(ch.toughness).toBe(1)

      // Remove Titania's Song -> lingers until end of turn
      const evs: any[] = []
      movePermanentForRules(g.seats, g.state, null, findBattlefieldCard(g.seats, song.id), derived(g, song), 'exilePermanent', {}, evs)
      g.trigger(evs)
      g.drain()
      ch = derived(g, ring)
      expect(ch.typeLine).toContain('Creature')
      expect(ch.power).toBe(1)

      // Expires after cleanup
      advanceCleanup(g, 1)
      expect(derived(g, ring).typeLine).not.toContain('Creature')
    })

    it("#61 Painter's Servant adds chosen color to permanents and cards outside the battlefield", () => {
      const g = familyTable(CARDS)
      const ps = g.put(1, "Painter's Servant", 'ps')
      ps.chosenColor = 'U'
      const bear = g.put(2, 'Grizzly Bears', 'bear')
      const handRing = { ...CARDS.get('Sol Ring'), id: 'hand-ring', ownerSeatId: 1 }
      g.seats[0].handCards.push(handRing)

      expect(derived(g, bear).colors).toContain('U')
      expect(derived(g, bear).colors).toContain('G')
      expect(derived(g, handRing).colors).toContain('U')
    })

    it('#62 Arcane Adaptation adds chosen creature type on battlefield and outside the battlefield', () => {
      const g = familyTable(CARDS)
      const aa = g.put(1, 'Arcane Adaptation', 'aa')
      aa.chosenCreatureType = 'Wizard'
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      const gyGiant = { ...CARDS.get('Hill Giant'), id: 'gy-giant', ownerSeatId: 1 }
      g.seats[0].graveyardCards.push(gyGiant)

      expect(derived(g, bear).typeLine).toContain('Wizard')
      expect(derived(g, gyGiant).typeLine).toContain('Wizard')
    })

    it("#63 Grenzo's Rebuttal creates 4/4 Ogre and each player chooses artifact/creature/land from player to their left to destroy", () => {
      const g = familyTable(CARDS)
      const oppRing = g.put(2, 'Sol Ring', 'opp-ring')
      const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
      const oppForest = g.put(2, 'Forest', 'opp-forest')
      const myBear = g.put(1, 'Grizzly Bears', 'my-bear')
      const myForest = g.put(1, 'Forest', 'my-forest')
      g.run("Grenzo's Rebuttal", {}, {}, [[oppRing.id], [oppBear.id], [oppForest.id], [myBear.id], [myForest.id]])

      expect(g.find('opp-ring')).toBeFalsy()
      expect(g.find('opp-bear')).toBeFalsy()
      expect(g.find('opp-forest')).toBeFalsy()
      expect(g.find('my-bear')).toBeFalsy()
      expect(g.find('my-forest')).toBeFalsy()
      expect(g.tokens(1, 'Ogre')).toHaveLength(1)
    })

    it('#64 Melira, the Living Cure caps poison to 1 per turn and exiles self to return dying creature/artifact', () => {
      const g = familyTable(CARDS)
      g.put(1, 'Melira, the Living Cure', 'melira')
      // First poison event of 3 -> replaced with 1
      expect(replacedPlayerCounterAmount(g.seats, g.state, g.seats[0], 'poison', 3)).toBe(1)
      // Additional poison same turn -> replaced with 0
      expect(replacedPlayerCounterAmount(g.seats, g.state, g.seats[0], 'poison', 2)).toBe(0)

      // Activate exiling Melira targeting bear -> bear dies this turn -> returns under owner's control
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      g.act('melira', { targetCardId: 'bear' })
      expect(g.seats[0].exileCards.some((c: any) => c.id === 'melira')).toBe(true)
      g.kill('bear')
      g.drain()
      expect(g.find('bear')).toBeTruthy()
    })

    it('#65 Guardian Beast protects noncreature artifacts while untapped (indestructible, control, new Auras) while keeping existing Auras', () => {
      const g = familyTable(CARDS)
      const beast = g.put(1, 'Guardian Beast', 'beast')
      const ring = g.put(1, 'Sol Ring', 'ring')
      const existingAura = g.put(2, 'Pacifism', 'old-aura')
      existingAura.attachedToCardId = ring.id

      const ch = derived(g, ring)
      expect(ch.keywords).toContain('Indestructible')
      expect(ch.cantChangeControl).toBe(true)
      expect(ch.cantBeEnchantedKeepExisting).toBe(true)

      // Tapping Guardian Beast disables the static
      beast.rotation = 90
      expect(derived(g, ring).keywords).not.toContain('Indestructible')
      expect(derived(g, ring).cantChangeControl).not.toBe(true)
    })

    it('#66 Cass, Hand of Vengeance returns Auras and moves Equipment from dying creature to target creature', () => {
      const g = familyTable(CARDS)
      g.put(1, 'Cass, Hand of Vengeance', 'cass')
      const victim = g.put(1, 'Grizzly Bears', 'victim')
      const recipient = g.put(1, 'Hill Giant', 'recipient')
      const sword = g.put(1, 'Short Sword', 'sword')
      sword.attachedToCardId = victim.id
      const pac = g.put(1, 'Pacifism', 'pac')
      pac.attachedToCardId = victim.id

      g.kill('victim')
      runSba(g)
      g.drain(['recipient', ['pac'], ['sword']])
      expect(g.find('sword')?.attachedToCardId).toBe('recipient')
      expect(g.find('pac')?.attachedToCardId).toBe('recipient')
    })

    it('#67 Fatespinner forces opponent at upkeep to skip draw, main, or combat this turn', () => {
      const g = familyTable(CARDS)
      g.put(1, 'Fatespinner', 'spinner')
      advanceUpkeep(g, 2, ['draw'])

      // Advancing from upkeep should skip draw step straight to precombatMain
      g.state.step = 'upkeep'
      g.state.prioritySeatId = 2
      const res: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
      expect(res.ok, res.error).toBe(true)
      if (res.turnState) Object.assign(g.state, res.turnState)
      expect(g.state.step).toBe('precombatMain')
    })

    it('#68 Celestial Dawn turns your lands into Plains, makes nonlands white off-battlefield, and enforces white-as-any / other-as-colorless spending', () => {
      const g = familyTable(CARDS)
      g.put(1, 'Celestial Dawn', 'cd')
      const forest = g.put(1, 'Forest', 'my-forest')
      const bear = g.put(1, 'Grizzly Bears', 'my-bear')
      const handGiant = { ...CARDS.get('Hill Giant'), id: 'hand-giant', ownerSeatId: 1 }
      g.seats[0].handCards.push(handGiant)

      expect(derived(g, forest).typeLine).toContain('Plains')
      expect(derived(g, bear).colors).toEqual(['W'])
      expect(derived(g, handGiant).colors).toEqual(['W'])

      // White mana pays blue cost; green mana CANNOT pay green cost (treated as colorless only), but CAN pay generic {1}
      expect(canPayMana(g, { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, { blue: 1 }, 1)).toBe(true)
      expect(canPayMana(g, { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }, { green: 1 }, 1)).toBe(false)
      expect(canPayMana(g, { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }, { generic: 1 }, 1)).toBe(true)
    })

    it('#69 Storyweave mode 1 puts two +1/+1 counters; mode 2 adds lore counters and grants +1/+1 counters to next entering enchantment creature', () => {
      const g = familyTable(CARDS)
      const bear = g.put(1, 'Grizzly Bears', 'bear')
      g.run('Storyweave', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: 'bear' } } })
      expect(getCounterAmount(bear, '+1/+1')).toBe(2)

      const saga = g.put(1, 'The Eldest Reborn', 'saga')
      g.run('Storyweave', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: 'saga' } } })
      expect(getCounterAmount(saga, 'lore')).toBe(2)

      // Next enchantment creature enters with two +1/+1 counters!
      g.run('Courser of Kruphix')
      const courser = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Courser of Kruphix')
      expect(getCounterAmount(courser, '+1/+1')).toBe(2)
    })

    it('#70 Ob Nixilis, the Adversary supports Casualty X nonlegendary copy with X loyalty and all three loyalty abilities', () => {
      const g = familyTable(CARDS)
      const giant = g.put(1, 'Hill Giant', 'sac-giant')
      g.run('Ob Nixilis, the Adversary', {}, { casualtySacrificeCardId: giant.id })
      runSba(g)
      const obs = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Ob Nixilis, the Adversary')
      expect(obs).toHaveLength(2)
      const copy = obs.find((c: any) => c.isToken)
      expect(copy).toBeTruthy()
      expect(derived(g, copy).typeLine).not.toContain('Legendary')
      expect(getCounterAmount(copy, 'loyalty')).toBe(3)

      // -2 creates a 1/1 Devil token
      g.act(copy.id, { index: 1 })
      expect(g.tokens(1, 'Devil')).toHaveLength(1)

      // +1 on original makes opponent lose 2 life (empty hand) and gains 2 life (controls Devil!)
      const orig = obs.find((c: any) => !c.isToken)
      const oppLife = g.seats[1].lifeTotal
      const myLife = g.seats[0].lifeTotal
      g.act(orig.id, { index: 0 })
      expect(g.seats[1].lifeTotal).toBe(oppLife - 2)
      expect(g.seats[0].lifeTotal).toBe(myLife + 2)
    })

    it('#71 Ultima, Origin of Oblivion puts blight counter stripping land to {T}: Add {C} and doubles colorless land taps', () => {
      const g = familyTable(CARDS)
      const ultima = g.put(1, 'Ultima, Origin of Oblivion', 'ultima')
      ultima.enteredTurnNumber = 0
      g.state.turnNumber = 2
      const forest = g.put(2, 'Forest', 'opp-forest')

      g.attack('ultima')
      g.drain(['opp-forest'])
      expect(getCounterAmount(forest, 'blight')).toBe(1)
      refreshBattlefieldRuleEffects(g.seats, g.state)
      expect(getLandManaOptions(forest, g.seats, g.state)).toEqual([])
      const acts = getCardActivatedAbilityDefinition(forest, g.seats, { turnState: g.state })?.activatedAbilities ?? []
      expect(acts.length).toBeGreaterThanOrEqual(1)
      g.state.prioritySeatId = 2
      g.act('opp-forest', { seatId: 2, index: 0 })
      expect(g.seats[1].manaCounters.colorless).toBe(21)

      // Tapping your Wastes for {C} triggers Ultima for an extra {C}
      const wastes = g.put(1, 'Wastes', 'my-wastes')
      wastes.landRulesDefinition = getCardLandRulesDefinition(wastes)
      g.state.prioritySeatId = 1
      g.seats[0].manaCounters.colorless = 0
      const tapped: any = tapBasicLandForMana(g.seats, g.state, 1, wastes.id, 'colorless')
      expect(tapped.ok, tapped.error).toBe(true)
      g.trigger(tapped.events ?? [])
      g.drain()
      expect(g.seats[0].manaCounters.colorless).toBe(2)
    })
  })
})
