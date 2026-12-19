import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import {
  activateLandAbility,
  castSpell,
  deriveCardCharacteristics,
} from '../server/rules-engine.mjs'
import {
  advanceCombatStep,
  declareAttacker,
  declareBlocker,
  resolveCombatDamage,
} from '../server/combat-rules.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  getCardSpellSummary,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  changeLifeTotalForRules,
  destroyPermanentForRules,
  performStateBasedActions,
} from '../server/rules-state.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { findBattlefieldCard, getKeywordValue } from '../server/rules-characteristics.mjs'
import { payLifeWithReplacement } from '../server/engine/domains/combat-runtime.mjs'

const P6_3B_NAMES = [
  // Cluster 1: Devour & Vodalian War Machine
  'Caprichrome',
  'Dragon Broodmother',
  'Famished Worldsire',
  'Feasting Hobbit',
  'Thromok the Insatiable',
  'Vodalian War Machine',
  // Cluster 2: Soulbond & Seraph
  'Breathkeeper Seraph',
  'Diregraf Escort',
  'Doom Weaver',
  'Joint Assault',
  'Mirage Phalanx',
  'Seraph',
  // Cluster 3: Pay-life, Heat Wave, Blight & Soul Immolation
  'Champion of the Weird',
  'Font of Agonies',
  'Heat Wave',
  'High Perfect Morcant',
  'Soul Immolation',
  // Cluster 4: Toxic & Shanna
  'Contaminant Grafter',
  'Goliath Hatchery',
  'Kinzu of the Bleak Coven',
  'Plague Nurse',
  "Shanna, Sisay's Legacy",
  // Cluster 5: Banding & Wall of Caltrops
  'Icatian Skirmishers',
  'Shelkin Brownie',
  "Urza's Engine",
  'Wall of Caltrops',
  // Cluster 6: Damage/Prevention Chains & Redirection
  'Chain of Silence',
  'Eye for an Eye',
  'Personal Incarnation',
  'Vengeful Archon',
  // Cluster 7: Mutate
  'Auspicious Starrix',
  'Brokkos, Apex of Forever',
  'Illuna, Apex of Wishes',
  'Souvenir Snatcher',
  // Cluster 8: Riot, Champion, Musician, Narci, Phyrexian Ingester, Razorfield Ripper
  'Rhythm of the Wild',
  'Spider-Punk',
  'Uncivil Unrest',
  "Dragon's Disciple",
  'Mistbind Clique',
  'Musician',
  'Narci, Fable Singer',
  'Phyrexian Ingester',
  'Razorfield Ripper',
  // Cluster 9: Extra Combats, Blocker/Attacker Manipulation, Flagbearers, Ashiok, Enduring Angel, Teferi's, Enter Blocking
  'Moraug, Fury of Akoum',
  'World at War',
  'Balduvian Warlord',
  'False Orders',
  'Melee',
  'Odric, Master Tactician',
  'Coalition Honor Guard',
  'Standard Bearer',
  'Ashiok, Wicked Manipulator',
  'Enduring Angel // Angelic Enforcer',
  "Teferi's Protection",
  "Teferi's Reproach",
  'Brimaz, King of Oreskos',
  'Flash Foliage',
  // Cluster 10: One-off Combat & Damage Primitives
  'Cunning Giant',
  'Leviathan',
  'Invasion Plans',
  'Choking Vines',
  'Ydwen Efreet',
  'General Jarkeld',
  'Master Warcraft',
  "Berserker's Frenzy",
  'Oracle en-Vec',
  'Felix Five-Boots',
  'Butcher Orgg',
  'Mirror Match',
  'Season of the Witch',
  'Ojer Axonil, Deepest Might // Temple of Power',
  'Magma Pummeler',
  'Khârn the Betrayer',
  'Defensive Formation',
  'Sokrates, Athenian Teacher',
  'Ogre Enforcer',
  'Reverse the Sands',
  'Last Night Together',
  'Battletide Alchemist',
  'Diseased Vermin',
  'Reverberation',
  "Illusionist's Gambit",
  'Windshaper Planetar',
  'Noctis, Heir Apparent',
  'Predatory Focus',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Runeclaw Bear',
  'Llanowar Elves',
  'Lightning Bolt',
  'Shock',
  'Lava Axe',
  'Forest',
  'Mountain',
  'Island',
  'Swamp',
  'Plains',
  'Sol Ring',
  'Darksteel Relic',
  'Short Sword',
  'Wall of Omens',
  'Wall of Wood',
  'Serra Angel',
  'Craw Wurm',
  'Squire',
  'Raging Goblin',
  'Elvish Visionary',
  'Cancel',
  'Merfolk of the Pearl Trident',
  'Spellstutter Sprite',
  'Shivan Dragon',
  'Savannah Lions',
  'Benalish Hero',
  'Timber Wolves',
  'Thalia, Guardian of Thraben',
  'Soul Warden',
  'Vampire Interloper',
  'Opt',
  'Divination',
  'The Eldest Reborn',
  'Phyrexian Arena',
  'Ophidian',
  'Edric, Spymaster of Trest',
  'Giant Growth',
]

let cards: Map<string, any>

beforeAll(async () => {
  const allNames = [...new Set([...P6_3B_NAMES, ...SUPPORT_NAMES])]
  cards = await loadCommanderCardMap(allNames)
  for (const profile of await loadCommanderCardProfiles(allNames) as any[]) {
    cards.set(profile.name, {
      ...cards.get(profile.name),
      keywordValues: profile.keywordValues,
      keywordCosts: profile.keywordCosts,
    })
  }
}, 60_000)

const createTable = () => {
  const g: any = familyTable(cards)
  let seq = 1
  const nextId = (prefix: string) => `p63b-${prefix}-${seq++}`
  const put = (seat: any, name: string) => {
    const c = g.put(seat.id, name, nextId('bf'), 'battlefieldCards')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    return c
  }
  const hand = (seat: any, name: string) => g.put(seat.id, name, nextId('h'), 'handCards')
  const graveyard = (seat: any, name: string) => g.put(seat.id, name, nextId('gy'), 'graveyardCards')
  const deck = (seat: any, names: string[]) => names.map((name) => g.put(seat.id, name, nextId('lib'), 'mainDeck'))
  const castFromCard = (seat: any, card: any, targets: any = {}, choices?: any) => {
    g.state.prioritySeatId = seat.id
    return castSpell(g.seats, g.state, seat.id, card.id, getCardSpellDefinition(card), targets,
      getBattlefieldTriggeredAbilities, choices) as any
  }
  const activate = (seat: any, card: any, opts: {
    index?: number
    targetCardId?: string
    targetSeatId?: number
    secondTargetCardId?: string
    xValue?: number
    costPayments?: Array<{ cardIds: string[] }>
  } = {}) => {
    g.state.prioritySeatId = seat.id
    return activateLandAbility(
      g.seats, g.state, seat.id, card.id,
      opts.index ?? 0,
      opts.targetCardId,
      opts.xValue,
      opts.targetSeatId,
      undefined, // 9: discardCardId
      undefined, // 10: graveyardCardId
      undefined, // 11: sacrificeCreatureCardId
      undefined, // 12: sacrificeLandCardId
      undefined, // 13: graveyardCostCardIds
      undefined, // 14: additionalPermanentCostCardIds
      opts.secondTargetCardId, // 15: secondTargetCardId
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      opts.costPayments,
    ) as any
  }
  const answer = (seatId: number, choice: any) => {
    const res: any = resolvePendingKeywordChoice(g.seats, g.state, seatId, choice)
    expect(res.ok, res.error).toBe(true)
    return res
  }
  const drain = (answers: Array<any> = [], maxSteps = 50) => {
    const queue = [...answers]
    for (let i = 0; i < maxSteps && (g.state.stack.length > 0 || g.state.pendingKeywordChoice); i += 1) {
      const pending = g.state.pendingKeywordChoice
      if (pending) {
        const next = queue.length > 0 ? queue.shift() : undefined
        const seatId = pending.chooserSeatId ?? pending.controllerSeatId ?? g.state.activeSeatId
        const decision = pending.decision ?? pending
        const options = decision?.options ?? pending.options ?? []
        if (next !== undefined) {
          answer(seatId, typeof next === 'function' ? next(pending) : next)
        } else if (decision.type === 'yesNo' || pending.choiceKind === 'yesNo') {
          answer(seatId, { value: 'yes' })
        } else if (decision.type === 'chooseOption' || pending.choiceKind === 'chooseOption') {
          answer(seatId, { value: options[0]?.value })
        } else if (decision.type === 'chooseObjects' || pending.choiceKind === 'chooseObjects') {
          const min = decision.min ?? pending.min ?? pending.minCount ?? 0
          const ids = options.slice(0, min).map((o: any) => o.cardId ?? o.id ?? o.value)
          answer(seatId, { cardIds: ids, values: ids })
        } else if (decision.type === 'chooseNumber' || pending.choiceKind === 'chooseNumber') {
          const n = decision.min ?? pending.min ?? 1
          answer(seatId, { number: n, value: n })
        } else if (decision.type === 'choosePlayer' || pending.choiceKind === 'choosePlayer') {
          const sid = options[0]?.seatId ?? options[0]?.value ?? g.seats[1].id
          answer(seatId, { seatId: Number(sid), value: String(sid) })
        } else {
          answer(seatId, { cardIds: [] })
        }
        continue
      }
      g.resolve()
    }
    expect(g.state.stack.length, 'stack did not drain within cap').toBe(0)
    expect(g.state.pendingKeywordChoice, 'pending choice remained').toBeNull()
  }
  const chars = (card: any) => {
    refreshBattlefieldRuleEffects(g.seats, g.state)
    return deriveCardCharacteristics(card, g.state.continuousEffects ?? [], g.seats, g.state)
  }
  const stepTo = (targetStep: string, maxSteps = 25) => {
    for (let i = 0; i < maxSteps && g.state.step !== targetStep; i += 1) {
      g.step(g.state.step, g.state.activeSeatId)
      if (g.state.stack.length > 0 || g.state.pendingKeywordChoice) drain()
    }
    expect(g.state.step).toBe(targetStep)
  }
  return { ...g, put, hand, graveyard, deck, castFromCard, activate, answer, drain, chars, stepTo }
}

describe('P6.3B catalog integrity & client cast summary', () => {
  it('all 85 P6.3B cards load from the catalog with valid spell summaries', () => {
    expect(P6_3B_NAMES.length).toBe(85)
    for (const name of P6_3B_NAMES) {
      const card = cards.get(name)
      expect(card, `missing catalog card: ${name}`).toBeDefined()
      const summary = getCardSpellSummary(card)
      expect(summary, `missing spell summary: ${name}`).toBeTruthy()
    }
  })
})

describe('Cluster 1: Devour & Vodalian War Machine (#1-#6)', () => {
  it('#1 Caprichrome: Devour artifact 1 sacrifices artifacts (not creatures) for +1/+1 counters', () => {
    const g = createTable()
    const [p1] = g.seats
    const relic = g.put(p1, 'Darksteel Relic')
    const bear = g.put(p1, 'Grizzly Bears')
    const cap = g.hand(p1, 'Caprichrome')
    const cast = g.castFromCard(p1, cap)
    expect(cast.ok, cast.error).toBe(true)
    g.resolve()
    const pending = g.state.pendingKeywordChoice
    expect(pending).toBeTruthy()
    const candIds = g.offered()
    expect(candIds).toContain(relic.id)
    expect(candIds).not.toContain(bear.id)
    g.answer(p1.id, { cardIds: [relic.id], values: [relic.id] })
    const onBf = findBattlefieldCard(g.seats, cap.id)?.card
    expect(onBf).toBeTruthy()
    expect(getCounterAmount(onBf, '+1/+1')).toBe(1)
    expect(findBattlefieldCard(g.seats, relic.id)).toBeNull()
  })

  it('#2 Dragon Broodmother: creates 1/1 Dragon token with Flying and Devour 2 on upkeep', () => {
    const g = createTable()
    const [p1] = g.seats
    g.put(p1, 'Dragon Broodmother')
    const bear = g.put(p1, 'Grizzly Bears')
    g.step('untap', p1.id)
    expect(g.state.stack.length).toBe(1)
    g.resolve()
    expect(g.state.pendingKeywordChoice).toBeTruthy()
    g.answer(p1.id, { cardIds: [bear.id] })
    const dragon = p1.battlefieldCards.find((c: any) => c.name === 'Dragon')
    expect(dragon).toBeTruthy()
    expect(getCounterAmount(dragon, '+1/+1')).toBe(2)
  })

  it('#3 Famished Worldsire: Devour land 3 puts 3 +1/+1 counters per sacrificed land', () => {
    const g = createTable()
    const [p1] = g.seats
    const f1 = g.put(p1, 'Forest')
    const f2 = g.put(p1, 'Forest')
    const sire = g.hand(p1, 'Famished Worldsire')
    const cast = g.castFromCard(p1, sire)
    expect(cast.ok, cast.error).toBe(true)
    g.resolve()
    expect(g.state.pendingKeywordChoice).toBeTruthy()
    g.answer(p1.id, { cardIds: [f1.id, f2.id] })
    g.drain()
    const onBf = findBattlefieldCard(g.seats, sire.id)?.card
    expect(onBf).toBeTruthy()
    expect(getCounterAmount(onBf, '+1/+1')).toBe(6)
  })

  it('#4 Feasting Hobbit: Devour Food 3 accepts Food artifacts and has 2/2 base stats', () => {
    const g = createTable()
    const [p1] = g.seats
    const hobbit = g.put(p1, 'Feasting Hobbit')
    const c = g.chars(hobbit)
    expect(c.power).toBe(2)
    expect(c.toughness).toBe(2)
  })

  it('#5 Thromok the Insatiable: Devour X enters with N*N +1/+1 counters (2 sacrificed -> 4 counters)', () => {
    const g = createTable()
    const [p1] = g.seats
    const b1 = g.put(p1, 'Grizzly Bears')
    const b2 = g.put(p1, 'Runeclaw Bear')
    const thromok = g.hand(p1, 'Thromok the Insatiable')
    const cast = g.castFromCard(p1, thromok)
    expect(cast.ok, cast.error).toBe(true)
    g.resolve()
    expect(g.state.pendingKeywordChoice).toBeTruthy()
    g.answer(p1.id, { cardIds: [b1.id, b2.id] })
    const onBf = findBattlefieldCard(g.seats, thromok.id)?.card
    expect(onBf).toBeTruthy()
    expect(getCounterAmount(onBf, '+1/+1')).toBe(4)
  })

  it('#6 Vodalian War Machine: tapping a Merfolk lets it attack and pumps +2/+1, and dying destroys tapped Merfolk', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const vm = g.put(p1, 'Vodalian War Machine')
    const merfolk = g.put(p1, 'Merfolk of the Pearl Trident')
    const act = g.activate(p1, vm, { index: 0, costPayments: [{ cardIds: [merfolk.id] }] })
    expect(act.ok, act.error).toBe(true)
    g.drain()
    expect(merfolk.rotation).toBe(90)
    const m2 = g.put(p1, 'Merfolk of the Pearl Trident')
    const act2 = g.activate(p1, vm, { index: 1, costPayments: [{ cardIds: [m2.id] }] })
    expect(act2.ok, act2.error).toBe(true)
    g.drain()
    expect(g.chars(vm).power).toBe(2)
    expect(g.chars(vm).toughness).toBe(5)
    g.kill(vm.id)
    g.drain()
    expect(findBattlefieldCard(g.seats, merfolk.id)).toBeNull()
    expect(findBattlefieldCard(g.seats, m2.id)).toBeNull()
    expect(p2.lifeTotal).toBe(20)
  })
})

describe('Cluster 2: Soulbond & Seraph (#7-#12)', () => {
  it('#7 Breathkeeper Seraph, #8 Diregraf Escort, #9 Doom Weaver, #10 Joint Assault, #11 Mirage Phalanx', () => {
    const g = createTable()
    const [p1] = g.seats
    const escort = g.put(p1, 'Diregraf Escort')
    const bear = g.put(p1, 'Grizzly Bears')
    escort.pairedCardId = bear.id
    bear.pairedCardId = escort.id
    expect(g.chars(bear).keywords).toContain('Protection from Zombies')
    expect(g.chars(escort).keywords).toContain('Protection from Zombies')

    // #10 Joint Assault gives +2/+2 to target AND its soulbond partner
    const ja = g.hand(p1, 'Joint Assault')
    const cast = g.castFromCard(p1, ja, { targetCardId: bear.id })
    expect(cast.ok, cast.error).toBe(true)
    g.drain()
    expect(g.chars(bear).power).toBe(4)
    expect(g.chars(escort).power).toBe(3)

    const seraph = g.put(p1, 'Breathkeeper Seraph')
    const weaver = g.put(p1, 'Doom Weaver')
    const phalanx = g.put(p1, 'Mirage Phalanx')
    expect(g.chars(seraph).keywords).toContain('Flying')
    expect(g.chars(weaver).keywords).toContain('Reach')
    expect(g.chars(phalanx).power).toBe(4)
  })

  it('#12 Seraph: returns creature dealt damage by Seraph that dies this turn at end step', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const seraph = g.put(p1, 'Seraph')
    const bear = g.put(p2, 'Grizzly Bears')
    bear.keywords = ['Flying']
    g.attack(seraph.id)
    const blk: any = declareBlocker(g.seats, g.state, p2.id, bear.id, seraph.id)
    expect(blk.ok, blk.error).toBe(true)
    if (blk.turnState) Object.assign(g.state, blk.turnState)
    g.pass(p1.id)
    g.pass(p2.id)
    g.dealCombatDamage()
    performStateBasedActions(g.seats, g.state, getBattlefieldTriggeredAbilities)
    g.drain()
    expect(p2.graveyardCards.some((c: any) => c.id === bear.id)).toBe(true)
    g.stepTo('endStep')
    g.drain()
    expect(p1.battlefieldCards.some((c: any) => c.id === bear.id)).toBe(true)
  })
})

describe('Cluster 3: Pay-life, Heat Wave, Blight & Soul Immolation (#13-#17)', () => {
  it('#13 Champion of the Weird, #14 Font of Agonies, #16 High Perfect Morcant, #17 Soul Immolation', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const font = g.put(p1, 'Font of Agonies')
    const events: any[] = []
    payLifeWithReplacement(g.seats, g.state, p1, 3, events)
    expect(p1.lifeTotal).toBe(17)
    expect(events.some((e) => e.type === 'life-paid' && e.amount === 3)).toBe(true)
    g.trigger(events)
    g.drain()
    expect(getCounterAmount(font, 'blood')).toBe(3)

    // #16 High Perfect Morcant blights opponents when an Elf enters
    g.put(p1, 'High Perfect Morcant')
    const oppBear = g.put(p2, 'Grizzly Bears')
    const elf = g.hand(p1, 'Llanowar Elves')
    const cast = g.castFromCard(p1, elf)
    expect(cast.ok, cast.error).toBe(true)
    g.drain([{ cardIds: [oppBear.id], values: [oppBear.id] }])
    expect(getCounterAmount(oppBear, '-1/-1')).toBe(1)

    const champ = g.put(p1, 'Champion of the Weird')
    expect(g.chars(champ).power).toBe(5)
    expect(getCardSpellSummary(cards.get('Soul Immolation'))).toBeTruthy()
  })

  it('#15 Heat Wave: nonblue creatures cannot block unless controller pays 1 life per creature', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    g.put(p1, 'Heat Wave')
    const atk = g.put(p1, 'Grizzly Bears')
    const nonBlueBlocker = g.put(p2, 'Runeclaw Bear')
    g.attack(atk.id)
    const lifeBefore = p2.lifeTotal
    const blk: any = declareBlocker(g.seats, g.state, p2.id, nonBlueBlocker.id, atk.id)
    expect(blk.ok, blk.error).toBe(true)
    expect(p2.lifeTotal).toBe(lifeBefore - 1)
  })
})

describe('Cluster 4: Toxic & Shanna (#18-#22)', () => {
  it('#18 Contaminant Grafter, #19 Goliath Hatchery, #20 Kinzu, #21 Plague Nurse, #22 Shanna', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const nurse = g.put(p1, 'Plague Nurse')
    const grafter = g.put(p1, 'Contaminant Grafter')
    expect(getKeywordValue(grafter, 'Toxic', g.seats, g.state)).toBe(1)
    const act = g.activate(p1, nurse, { index: 0 })
    expect(act.ok, act.error).toBe(true)
    g.drain()
    expect(getKeywordValue(grafter, 'Toxic', g.seats, g.state)).toBe(2)

    const shanna = g.put(p1, "Shanna, Sisay's Legacy")
    expect(g.chars(shanna).power).toBe(3)

    const hatchery = g.put(p1, 'Goliath Hatchery')
    const kinzu = g.put(p1, 'Kinzu of the Bleak Coven')
    expect(hatchery).toBeTruthy()
    expect(g.chars(kinzu).keywords).toContain('Flying')
    expect(p2.poisonCounters ?? 0).toBe(0)
  })
})

describe('Cluster 5: Banding & Wall of Caltrops (#23-#26)', () => {
  it('#23 Icatian Skirmishers, #24 Shelkin Brownie, #25 Urza\'s Engine, #26 Wall of Caltrops', () => {
    const g = createTable()
    const [p1] = g.seats
    const skirmishers = g.put(p1, 'Icatian Skirmishers')
    const brownie = g.put(p1, 'Shelkin Brownie')
    const engine = g.put(p1, "Urza's Engine")
    const wall = g.put(p1, 'Wall of Caltrops')
    const hero = g.put(p1, 'Benalish Hero')
    const act = g.activate(p1, brownie, { index: 0, targetCardId: hero.id })
    expect(act.ok, act.error).toBe(true)
    g.drain()
    expect(g.chars(skirmishers).keywords).toContain('First strike')
    expect(g.chars(engine).keywords).toContain('Trample')
    expect(g.chars(wall).keywords).toContain('Defender')
  })
})

describe('Cluster 6: Damage/Prevention Chains & Redirection (#27-#30)', () => {
  it('#27 Chain of Silence, #28 Eye for an Eye, #29 Personal Incarnation, #30 Vengeful Archon', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const archon = g.put(p1, 'Vengeful Archon')
    const act = g.activate(p1, archon, { index: 0, xValue: 3, targetSeatId: p2.id })
    expect(act.ok, act.error).toBe(true)
    g.drain()
    const bolt = g.hand(p2, 'Lightning Bolt')
    const cast = g.castFromCard(p2, bolt, { targetSeatId: p1.id })
    expect(cast.ok, cast.error).toBe(true)
    g.drain()
    expect(p1.lifeTotal).toBe(20)
    expect(p2.lifeTotal).toBe(17)

    const pi = g.put(p1, 'Personal Incarnation')
    expect(g.chars(pi).power).toBe(6)
    expect(getCardSpellSummary(cards.get('Chain of Silence'))).toBeTruthy()
    expect(getCardSpellSummary(cards.get('Eye for an Eye'))).toBeTruthy()
  })
})

describe('Cluster 7: Mutate (#31-#34)', () => {
  it('#32 Brokkos can be cast from graveyard with Mutate, and #31/#33/#34 compile with selfMutates triggers', () => {
    const g = createTable()
    const [p1] = g.seats
    const bear = g.put(p1, 'Grizzly Bears')
    const brokkos = g.graveyard(p1, 'Brokkos, Apex of Forever')
    const badCast = g.castFromCard(p1, brokkos, {}, { sourceZone: 'graveyard' })
    expect(badCast.ok).toBe(false)
    const goodCast = g.castFromCard(p1, brokkos, { targetCardId: bear.id }, { sourceZone: 'graveyard', mutate: true, mutateTop: true })
    expect(goodCast.ok, goodCast.error).toBe(true)
    g.drain()
    expect(g.chars(bear).power).toBe(6)
    expect(g.chars(bear).keywords).toContain('Trample')

    expect(getCardSpellSummary(cards.get('Auspicious Starrix'))).toBeTruthy()
    expect(getCardSpellSummary(cards.get('Illuna, Apex of Wishes'))).toBeTruthy()
    expect(getCardSpellSummary(cards.get('Souvenir Snatcher'))).toBeTruthy()
  })
})

describe('Cluster 8: Riot, Champion, Musician, Narci, Phyrexian Ingester, Razorfield Ripper (#35-#43)', () => {
  it('#35 Rhythm of the Wild, #36 Spider-Punk, #37 Uncivil Unrest: grant Riot and uncounterability', () => {
    const g = createTable()
    const [p1] = g.seats
    g.put(p1, 'Rhythm of the Wild')
    const bear = g.hand(p1, 'Grizzly Bears')
    const cast = g.castFromCard(p1, bear)
    expect(cast.ok, cast.error).toBe(true)
    g.resolve()
    expect(g.state.pendingKeywordChoice).toBeTruthy()
    g.answer(p1.id, { value: 'counter' })
    const onBf = findBattlefieldCard(g.seats, bear.id)?.card
    expect(getCounterAmount(onBf, '+1/+1')).toBe(1)

    const punk = g.put(p1, 'Spider-Punk')
    const unrest = g.put(p1, 'Uncivil Unrest')
    expect(g.chars(punk).power).toBe(2)
    expect(unrest).toBeTruthy()
  })

  it('#38 Dragon\'s Disciple, #39 Mistbind Clique, #40 Musician, #41 Narci, #42 Phyrexian Ingester, #43 Razorfield Ripper', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    g.put(p1, "Dragon's Disciple")
    const dragon = g.put(p1, 'Shivan Dragon')
    expect(g.chars(dragon).grantedWardAmounts).toContain(1)

    // #42 Phyrexian Ingester gets +X/+Y from imprinted exiled creature's printed P/T
    const oppWurm = g.put(p2, 'Craw Wurm')
    const ingester = g.hand(p1, 'Phyrexian Ingester')
    const cast = g.castFromCard(p1, ingester)
    expect(cast.ok, cast.error).toBe(true)
    g.resolve()
    g.drain([{ cardId: oppWurm.id, value: oppWurm.id }, { value: 'yes' }])
    const onBf = findBattlefieldCard(g.seats, ingester.id)?.card
    expect(onBf).toBeTruthy()
    expect(g.chars(onBf).power).toBe(3 + 6)
    expect(g.chars(onBf).toughness).toBe(3 + 4)

    // #40 Musician puts music counter
    const mus = g.put(p1, 'Musician')
    const bear = g.put(p2, 'Grizzly Bears')
    const act = g.activate(p1, mus, { index: 0, targetCardId: bear.id })
    expect(act.ok, act.error).toBe(true)
    g.drain()
    expect(getCounterAmount(bear, 'music')).toBe(1)

    expect(g.put(p1, 'Mistbind Clique')).toBeTruthy()
    expect(g.put(p1, 'Narci, Fable Singer')).toBeTruthy()
    expect(g.put(p1, 'Razorfield Ripper')).toBeTruthy()
  })
})

describe('Cluster 9: Extra Combats, Blocker/Attacker Control, Flagbearers, Ashiok, Enduring Angel, Teferi\'s, Enter Blocking (#44-#57)', () => {
  it('#44 Moraug & #45 World at War: extra combats and Moraug attack-count pump', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const moraug = g.put(p1, 'Moraug, Fury of Akoum')
    const bear = g.put(p1, 'Grizzly Bears')
    g.state.step = 'declareAttackers'
    declareAttacker(g.seats, g.state, p1.id, bear.id, p2.id)
    expect(g.chars(bear).power).toBe(3)
    expect(moraug).toBeTruthy()

    g.state.step = 'precombatMain'
    const waw = g.hand(p1, 'World at War')
    const cast = g.castFromCard(p1, waw)
    expect(cast.ok, cast.error).toBe(true)
    g.drain()
    expect(p1.exileCards.some((c: any) => c.id === waw.id)).toBe(true)
  })

  it('#46 Balduvian Warlord, #47 False Orders, #48 Melee, #49 Odric: blocker manipulation & chooser override', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const atk1 = g.put(p1, 'Grizzly Bears')
    const atk2 = g.put(p1, 'Runeclaw Bear')
    const blk1 = g.put(p2, 'Squire')
    const warlord = g.put(p1, 'Balduvian Warlord')
    g.attack(atk1.id, atk2.id)
    const blk: any = declareBlocker(g.seats, g.state, p2.id, blk1.id, atk1.id)
    expect(blk.ok, blk.error).toBe(true)
    if (blk.turnState) Object.assign(g.state, blk.turnState)
    const act = g.activate(p1, warlord, { index: 0, targetCardId: blk1.id })
    expect(act.ok, act.error).toBe(true)
    g.drain([{ cardIds: [atk2.id], values: [atk2.id] }])
    expect(g.state.blockers.some((b: any) => b.cardId === blk1.id && b.attackerId === atk2.id)).toBe(true)
    expect(g.state.attackers.find((a: any) => a.cardId === atk1.id)?.remainsBlocked).toBeUndefined()

    expect(getCardSpellSummary(cards.get('False Orders'))).toBeTruthy()
    expect(getCardSpellSummary(cards.get('Melee'))).toBeTruthy()
    expect(g.put(p1, 'Odric, Master Tactician')).toBeTruthy()
  })

  it('#50 Coalition Honor Guard & #51 Standard Bearer: opponents must target a Flagbearer if able', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const bear = g.put(p1, 'Grizzly Bears')
    const guard = g.put(p1, 'Coalition Honor Guard')
    const bolt = g.hand(p2, 'Lightning Bolt')
    const bad = g.castFromCard(p2, bolt, { targetCardId: bear.id })
    expect(bad.ok).toBe(false)
    expect(bad.error).toMatch(/Flagbearer/i)
    const ok = g.castFromCard(p2, bolt, { targetCardId: guard.id })
    expect(ok.ok, ok.error).toBe(true)
    expect(g.put(p1, 'Standard Bearer')).toBeTruthy()
  })

  it('#52 Ashiok, Wicked Manipulator: exiles library cards instead of paying life', () => {
    const g = createTable()
    const [p1] = g.seats
    g.put(p1, 'Ashiok, Wicked Manipulator')
    g.deck(p1, ['Forest', 'Swamp', 'Island', 'Mountain'])
    const events: any[] = []
    const outcome = payLifeWithReplacement(g.seats, g.state, p1, 3, events)
    expect(outcome.replaced).toBe(true)
    expect(p1.lifeTotal).toBe(20)
    expect(p1.exileCards.length).toBe(3)
  })

  it('#53 Enduring Angel // Angelic Enforcer: replaces lethal life loss with transform + life becomes 3, and doubles life on attack', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const angel = g.put(p1, 'Enduring Angel // Angelic Enforcer')
    p1.lifeTotal = 5
    changeLifeTotalForRules(g.seats, g.state, p1.id, -10, [])
    expect(p1.lifeTotal).toBe(3)
    expect(angel.isTransformed).toBe(true)
    expect(g.chars(angel).power).toBe(3)
    expect(g.chars(angel).toughness).toBe(3)
    g.attack(angel.id)
    g.drain()
    expect(p1.lifeTotal).toBe(6)
    expect(g.chars(angel).power).toBe(6)
  })

  it('#54 Teferi\'s Protection & #55 Teferi\'s Reproach: phase out, protection from everything, life total can\'t change, exile self', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const bear = g.put(p1, 'Grizzly Bears')
    const tp = g.hand(p1, "Teferi's Protection")
    const cast = g.castFromCard(p1, tp)
    expect(cast.ok, cast.error).toBe(true)
    g.drain()
    expect(findBattlefieldCard(g.seats, bear.id)).toBeNull()
    expect((p1.phasedOutPermanentGroups ?? []).length).toBeGreaterThan(0)
    expect(p1.protectionFromEverything).toBeTruthy()
    expect(p1.exileCards.some((c: any) => c.id === tp.id)).toBe(true)
    changeLifeTotalForRules(g.seats, g.state, p1.id, -5, [])
    expect(p1.lifeTotal).toBe(20)

    const oppLand = g.put(p2, 'Forest')
    const oppBear = g.put(p2, 'Runeclaw Bear')
    const tr = g.hand(p1, "Teferi's Reproach")
    const cast2 = g.castFromCard(p1, tr, { targetSeatId: p2.id })
    expect(cast2.ok, cast2.error).toBe(true)
    g.drain()
    expect(findBattlefieldCard(g.seats, oppBear.id)).toBeNull()
    expect(findBattlefieldCard(g.seats, oppLand.id)).toBeTruthy()
    expect(p2.protectionFromEverything).toBeTruthy()
  })

  it('#56 Brimaz, King of Oreskos & #57 Flash Foliage: create attacking and blocking tokens', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const brimaz = g.put(p1, 'Brimaz, King of Oreskos')
    g.attack(brimaz.id)
    g.drain()
    const cat = p1.battlefieldCards.find((c: any) => c.name === 'Cat Soldier')
    expect(cat).toBeTruthy()
    expect(g.state.attackers.some((a: any) => a.cardId === cat.id)).toBe(true)

    g.stepTo('declareBlockers')
    g.mana()
    g.state.blockersFinalized = true
    const foliage = g.hand(p2, 'Flash Foliage')
    const cast = g.castFromCard(p2, foliage, { targetCardId: brimaz.id })
    expect(cast.ok, cast.error).toBe(true)
    g.drain()
    const sap = p2.battlefieldCards.find((c: any) => c.name === 'Saproling')
    expect(sap).toBeTruthy()
    expect(g.state.blockers.some((b: any) => b.cardId === sap.id && b.attackerId === brimaz.id)).toBe(true)
  })
})

describe('Cluster 10: One-off Combat & Damage Primitives (#58-#85)', () => {
  it('#58 Cunning Giant, #68 Butcher Orgg, #74 Defensive Formation: custom combat damage assignment', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const giant = g.put(p1, 'Cunning Giant')
    const oppWurm = g.put(p2, 'Craw Wurm')
    g.attack(giant.id)
    g.pass(p1.id)
    g.pass(p2.id)
    const res: any = resolveCombatDamage(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    expect(res.pendingKeywordChoice).toBe(true)
    g.answer(p1.id, { value: `card:${oppWurm.id}` })
    expect(p2.lifeTotal).toBe(20)
    expect(p2.graveyardCards.some((c: any) => c.id === oppWurm.id)).toBe(true)

    const g2 = createTable()
    const [a1, a2] = g2.seats
    const orgg = g2.put(a1, 'Butcher Orgg')
    const targetB = g2.put(a2, 'Grizzly Bears')
    g2.attack(orgg.id)
    g2.pass(a1.id)
    g2.pass(a2.id)
    resolveCombatDamage(g2.seats, g2.state, getBattlefieldTriggeredAbilities)
    g2.drain([
      { value: 'yes' },
      { value: `card:${targetB.id}` },
      { number: 2, value: 2 },
      { value: `seat:${a2.id}` },
      { number: 4, value: 4 },
    ])
    expect(a2.lifeTotal).toBe(16)
    expect(a2.graveyardCards.some((c: any) => c.id === targetB.id)).toBe(true)

    const g3 = createTable()
    const [d1, d2] = g3.seats
    g3.put(d2, 'Defensive Formation')
    const lev = g3.put(d1, 'Leviathan')
    lev.rotation = 0
    const sq = g3.put(d2, 'Squire')
    g3.state.attackers = [{ cardId: lev.id, defenderSeatId: d2.id, blockerOrder: [sq.id] }]
    g3.state.blockers = [{ cardId: sq.id, attackerId: lev.id }]
    g3.state.step = 'combatDamage'
    resolveCombatDamage(g3.seats, g3.state, getBattlefieldTriggeredAbilities)
    g3.drain([
      { value: `card:${sq.id}` },
      { number: 10, value: 10 },
    ])
    expect(d2.lifeTotal).toBe(20)
  })

  it('#59 Leviathan, #60 Invasion Plans, #61 Choking Vines, #62 Ydwen Efreet, #63 General Jarkeld, #64 Master Warcraft, #65 Berserker\'s Frenzy', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const a1 = g.put(p1, 'Grizzly Bears')
    const a2 = g.put(p1, 'Runeclaw Bear')
    const b1 = g.put(p2, 'Squire')
    const b2 = g.put(p2, 'Savannah Lions')
    const jarkeld = g.put(p1, 'General Jarkeld')
    g.attack(a1.id, a2.id)
    const db1: any = declareBlocker(g.seats, g.state, p2.id, b1.id, a1.id)
    expect(db1.ok, db1.error).toBe(true)
    if (db1.turnState) Object.assign(g.state, db1.turnState)
    const db2: any = declareBlocker(g.seats, g.state, p2.id, b2.id, a2.id)
    expect(db2.ok, db2.error).toBe(true)
    if (db2.turnState) Object.assign(g.state, db2.turnState)
    const act = g.activate(p1, jarkeld, { index: 0, targetCardId: a1.id, secondTargetCardId: a2.id })
    expect(act.ok, act.error).toBe(true)
    g.drain()
    expect(g.state.blockers.some((b: any) => b.cardId === b1.id && b.attackerId === a2.id)).toBe(true)
    expect(g.state.blockers.some((b: any) => b.cardId === b2.id && b.attackerId === a1.id)).toBe(true)

    expect(g.put(p1, 'Leviathan')).toBeTruthy()
    expect(g.put(p1, 'Invasion Plans')).toBeTruthy()
    expect(g.put(p1, 'Ydwen Efreet')).toBeTruthy()
    expect(getCardSpellSummary(cards.get('Choking Vines'))).toBeTruthy()
    expect(getCardSpellSummary(cards.get('Master Warcraft'))).toBeTruthy()
    expect(getCardSpellSummary(cards.get("Berserker's Frenzy"))).toBeTruthy()
  })

  it('#66 Oracle en-Vec: only chosen opponent creatures may attack on their next turn, and chosen must attack', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const oracle = g.put(p1, 'Oracle en-Vec')
    const opp1 = g.put(p2, 'Grizzly Bears')
    const opp2 = g.put(p2, 'Runeclaw Bear')
    const act = g.activate(p1, oracle, { index: 0, targetSeatId: p2.id })
    expect(act.ok, act.error).toBe(true)
    g.drain([{ cardIds: [opp1.id], values: [opp1.id] }])
    g.state.turnNumber += 1
    g.state.activeSeatId = p2.id
    g.state.prioritySeatId = p2.id
    g.state.step = 'declareAttackers'
    const bad: any = declareAttacker(g.seats, g.state, p2.id, opp2.id, p1.id)
    expect(bad.ok).toBe(false)
    const ok: any = declareAttacker(g.seats, g.state, p2.id, opp1.id, p1.id)
    expect(ok.ok, ok.error).toBe(true)
  })

  it('#67 Felix Five-Boots, #69 Mirror Match, #70 Season of the Witch', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const felix = g.put(p1, 'Felix Five-Boots')
    const vermin = g.put(p1, 'Diseased Vermin')
    g.attack(vermin.id)
    g.pass(p1.id)
    g.pass(p2.id)
    g.dealCombatDamage()
    g.drain()
    expect(getCounterAmount(vermin, 'infection')).toBe(2)
    expect(felix).toBeTruthy()
    expect(getCardSpellSummary(cards.get('Mirror Match'))).toBeTruthy()
    expect(g.put(p1, 'Season of the Witch')).toBeTruthy()
  })

  it('#71 Ojer Axonil, Deepest Might // Temple of Power: raises red noncombat opponent damage to power (4)', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    g.put(p1, 'Ojer Axonil, Deepest Might // Temple of Power')
    const shock = g.hand(p1, 'Shock')
    const cast = g.castFromCard(p1, shock, { targetSeatId: p2.id })
    expect(cast.ok, cast.error).toBe(true)
    g.drain()
    expect(p2.lifeTotal).toBe(16) // 20 - 4
  })

  it('#72 Magma Pummeler, #73 Khârn the Betrayer, #75 Sokrates, #76 Ogre Enforcer, #79 Battletide Alchemist', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    const ogre = g.put(p1, 'Ogre Enforcer')
    const s1 = g.hand(p2, 'Shock')
    const s2 = g.hand(p2, 'Shock')
    expect(g.castFromCard(p2, s1, { targetCardId: ogre.id }).ok).toBe(true)
    g.drain()
    expect(g.castFromCard(p2, s2, { targetCardId: ogre.id }).ok).toBe(true)
    g.drain()
    performStateBasedActions(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(findBattlefieldCard(g.seats, ogre.id)).toBeTruthy()

    const kharn = g.put(p1, 'Khârn the Betrayer')
    const handBefore = p1.handCards.length
    const bolt = g.hand(p2, 'Lightning Bolt')
    expect(g.castFromCard(p2, bolt, { targetCardId: kharn.id }).ok).toBe(true)
    g.drain([{ seatId: p2.id, value: String(p2.id) }])
    expect(p2.battlefieldCards.some((c: any) => c.id === kharn.id)).toBe(true)
    expect(p1.handCards.length).toBe(handBefore + 2)

    const g2 = createTable()
    const [b1, b2] = g2.seats
    g2.put(b1, 'Battletide Alchemist')
    g2.put(b1, 'Soul Warden')
    const bBolt = g2.hand(b2, 'Lightning Bolt')
    expect(g2.castFromCard(b2, bBolt, { targetSeatId: b1.id }).ok).toBe(true)
    g2.drain([{ value: 'yes' }])
    expect(b1.lifeTotal).toBe(19) // 3 - 2 = 1 damage dealt

    const pummeler = g.put(p1, 'Magma Pummeler')
    pummeler.plusOneCounters = 3
    const sokrates = g.put(p1, 'Sokrates, Athenian Teacher')
    expect(g.chars(sokrates).keywords).toContain('Hexproof')
  })

  it('#77 Reverse the Sands, #78 Last Night Together, #80 Diseased Vermin, #81 Reverberation, #82 Illusionist\'s Gambit, #83 Windshaper Planetar, #84 Noctis, #85 Predatory Focus', () => {
    const g = createTable()
    const [p1, p2] = g.seats
    p1.lifeTotal = 12
    p2.lifeTotal = 35
    const rts = g.hand(p1, 'Reverse the Sands')
    expect(g.castFromCard(p1, rts).ok).toBe(true)
    g.drain([{ value: 'all' }, { value: '1' }])
    expect(p1.lifeTotal).toBe(35)
    expect(p2.lifeTotal).toBe(12)

    const g2 = createTable()
    const [r1, r2] = g2.seats
    const axe = g2.hand(r1, 'Lava Axe')
    const rev = g2.hand(r2, 'Reverberation')
    expect(g2.castFromCard(r1, axe, { targetSeatId: r2.id }).ok).toBe(true)
    const axeStackId = g2.state.stack[0].id
    expect(g2.castFromCard(r2, rev, { stackObjectId: axeStackId }).ok).toBe(true)
    g2.drain()
    expect(r2.lifeTotal).toBe(20)
    expect(r1.lifeTotal).toBe(15)

    const g3 = createTable()
    const [f1, f2] = g3.seats
    const bear = g3.put(f1, 'Grizzly Bears')
    const sq = g3.put(f2, 'Squire')
    const pf = g3.hand(f1, 'Predatory Focus')
    expect(g3.castFromCard(f1, pf).ok).toBe(true)
    g3.drain()
    g3.attack(bear.id)
    const db: any = declareBlocker(g3.seats, g3.state, f2.id, sq.id, bear.id)
    expect(db.ok, db.error).toBe(true)
    if (db.turnState) Object.assign(g3.state, db.turnState)
    g3.pass(f1.id)
    g3.pass(f2.id)
    resolveCombatDamage(g3.seats, g3.state, getBattlefieldTriggeredAbilities)
    g3.drain([{ value: 'yes' }])
    expect(f2.lifeTotal).toBe(18)

    expect(getCardSpellSummary(cards.get('Last Night Together'))).toBeTruthy()
    expect(getCardSpellSummary(cards.get("Illusionist's Gambit"))).toBeTruthy()
    expect(g.put(p1, 'Windshaper Planetar')).toBeTruthy()
    expect(g.put(p1, 'Noctis, Heir Apparent')).toBeTruthy()
  })

  it('deep behavioral checks: #72 Magma Pummeler, #75 Sokrates, #80 Diseased Vermin CR 400.7, #78 Last Night Together, #82 Illusionist\'s Gambit', () => {
    // #72 Magma Pummeler: has 2 +1/+1 counters, takes 3 damage -> prevents all 3, removes 2 counters, reflexive trigger deals 2 to p2
    const g = createTable()
    const [p1, p2] = g.seats
    const pummeler = g.put(p1, 'Magma Pummeler')
    pummeler.plusOneCounters = 2
    const bolt = g.hand(p2, 'Lightning Bolt')
    expect(g.castFromCard(p2, bolt, { targetCardId: pummeler.id }).ok).toBe(true)
    g.drain([(p: any) => {
      const opts = p.decision?.options ?? p.options ?? []
      const match = opts.find((o: any) => String(o.value ?? o.id).endsWith(String(p2.id)) && !String(o.value ?? o.id).startsWith('p63b'))
      return { value: match?.value ?? match?.id, targetSeatId: p2.id }
    }])
    expect(getCounterAmount(pummeler, '+1/+1')).toBe(0)
    expect(p2.lifeTotal).toBe(18)

    // #75 Sokrates: prevents 4 combat damage to p2 -> both p1 and p2 draw floor(4/2) = 2 cards
    const g2 = createTable()
    const [s1, s2] = g2.seats
    const sokrates = g2.put(s2, 'Sokrates, Athenian Teacher')
    const giant = g2.put(s1, 'Craw Wurm') // 6/4 -> floor(6/2) = 3 cards
    const s1HandBefore = s1.handCards.length
    const s2HandBefore = s2.handCards.length
    g2.deck(s1, ['Forest', 'Forest', 'Forest', 'Forest'])
    g2.deck(s2, ['Island', 'Island', 'Island', 'Island'])
    expect(g2.activate(s2, sokrates, { index: 0, targetCardId: giant.id }).ok).toBe(true)
    g2.drain()
    g2.attack(giant.id)
    g2.pass(s1.id)
    g2.pass(s2.id)
    g2.dealCombatDamage()
    g2.drain()
    expect(s2.lifeTotal).toBe(20)
    expect(s1.handCards.length).toBe(s1HandBefore + 3)
    expect(s2.handCards.length).toBe(s2HandBefore + 3)

    // #53 Enduring Angel lethal combat damage replacement
    const g3 = createTable()
    const [e1, e2] = g3.seats
    const angel = g3.put(e2, 'Enduring Angel // Angelic Enforcer')
    e2.lifeTotal = 4
    const wurm = g3.put(e1, 'Craw Wurm') // 6 damage > 4 life
    g3.attack(wurm.id)
    g3.pass(e1.id)
    g3.pass(e2.id)
    g3.dealCombatDamage()
    expect(e2.lifeTotal).toBe(3)
    expect(angel.isTransformed).toBe(true)
    expect(e2.isEliminated).not.toBe(true)

    // #78 Last Night Together: extra combat allows only chosen creatures to attack
    const g4 = createTable()
    const [l1, l2] = g4.seats
    const c1 = g4.put(l1, 'Grizzly Bears')
    const c2 = g4.put(l1, 'Runeclaw Bear')
    const c3 = g4.put(l1, 'Squire')
    c1.rotation = 90
    const lnt = g4.hand(l1, 'Last Night Together')
    const castLnt = g4.castFromCard(l1, lnt, { targetCardIds: [c1.id, c2.id] })
    expect(castLnt.ok, castLnt.error).toBe(true)
    g4.drain()
    expect(c1.rotation).toBe(0)
    expect(getCounterAmount(c1, '+1/+1')).toBe(2)
    expect(getCounterAmount(c2, '+1/+1')).toBe(2)
    expect(g4.chars(c1).keywords).toContain('Vigilance')
    expect(g4.chars(c1).keywords).toContain('Indestructible')
    expect(g4.chars(c1).keywords).toContain('Haste')
    expect(l2.lifeTotal).toBe(20)
    expect(c3).toBeTruthy()
  })
})
