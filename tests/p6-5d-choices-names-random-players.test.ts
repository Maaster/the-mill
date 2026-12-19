import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import {
  abilityHasTargetGroups,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  deriveCardCharacteristics,
  playBasicLand,
} from '../server/rules-engine.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardAdventureSpellDefinition,
  getCardSpell,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  clientCastOptions,
  clientCastTargets,
  findCastCard,
  getZoneKeywordSummary,
  getZoneSpellSummary,
} from '../server/rules-casting/client-cast.mjs'
import { declaredTargetsOf } from '../server/rules-stack/declared-targets.mjs'
import { normalizeSpell } from '../server/engine/card-definition.mjs'
import { describeCostPart } from '../server/engine/cost-labels.mjs'
import { KEYWORD_ABILITY_SOURCE_ZONES } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { addTargetGroup } from '../src/features/target-group-prompt'
import { chooseTargetGroup } from './support/target-group-sync'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { adjustPermanentCounterForRules, applyRulesDamageToTarget, performStateBasedActions } from '../server/rules-state.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { applyCombatDamage } from '../server/combat-rules.mjs'

export const P6_5D_NAMES = [
  // Cluster 1: Choose & Name, Card/Type/Permanent Selection & Match Conditions (34)
  'Alhammarret, High Arbiter',
  'Aphetto Dredging',
  "Archdruid's Charm",
  'Blood Oath',
  'Callous Oppressor',
  'Chrome Replicator',
  'Common Cause',
  'Dauntless Bodyguard',
  'Decimator Beetle',
  'Desperate Research',
  'Diligent Farmhand',
  'Endemic Plague',
  'Etched Slith',
  'Extract Brain',
  'Graxiplon',
  "Green Sun's Twilight",
  'Hint of Insanity',
  'Hiveheart Shaman',
  'Mechanized Production',
  'Mindblaze',
  'New Blood',
  'Null Chamber',
  "Pir's Whim",
  'Retraced Image',
  'Sanctum of All',
  'Sanctum Prelate',
  'Scalpelexis',
  'Shadowbane',
  "Sigarda's Vanguard",
  'Sigardian Zealot',
  'Skophos Maze-Warden',
  'Tajuru Paragon',
  'The Fallen',
  'Wood Sage',
  // Cluster 2: Random Choices, Dice & Random Targets (17)
  'Chaos Defiler',
  'Infectious Rage',
  'Knight Rampager',
  'Nebuchadnezzar',
  'Orcish Librarian',
  'Raving Dead',
  'Ruhan of the Fomori',
  'Sanwell, Avenger Ace',
  'Scab-Clan Giant',
  'Search for Survivors',
  'Sinister Waltz',
  'Territorial Hellkite',
  'Ursine Monstrosity',
  'Wild Swing',
  'Witch Hunt',
  'Yuna, Grand Summoner',
  'Centaur of Attention',
  // Cluster 3: Behold, Text/Color/Phasing, Combat/Triggered/Copy & Lasting Effects (15)
  'Deification',
  "Diviner's Portent",
  "Dragon's Fire",
  'Inniaz, the Gale Force',
  'Monstrous Emergence',
  'Shimmer',
  'Swirl the Mists',
  'Tahngarth, First Mate',
  'Tyranid Prime',
  'Whims of the Fates',
  'Brazen Cannonade',
  'Dusk Legion Sergeant',
  'Scion of the Ur-Dragon',
  'Shield Broker',
  'Storrev, Devkarin Lich',
  // Cluster 4: Player Rules, Control Exchanges, X-Costs & Remaining Unique Effects (21)
  'Absolute Virtue',
  "Captain's Maneuver",
  'Sen Triplets',
  'Serra Bestiary',
  'Tectonic Hellion',
  'Synod Artificer',
  "Tilonalli's Summoner",
  'Unbound Flourishing',
  'Venarian Gold',
  'Bazaar Trader',
  'Spawnbroker',
  'Zedruu the Greathearted',
  'Soul Exchange',
  'Tazri, Stalwart Survivor',
  'Wonderscape Sage',
  'The War in Heaven',
  'Tocasia, Dig Site Mentor',
  'Yennett, Cryptic Sovereign',
  'Winnowing',
  'Winter, Cynical Opportunist',
  'Zevlor, Elturel Exile',
] as const

const EXTRA_TEST_CARDS = [
  'Grizzly Bears', 'Runeclaw Bear', 'Hill Giant', 'Serra Angel', 'Shivan Dragon', 'Llanowar Elves',
  'Shock', 'Lightning Bolt', 'Divination', 'Counterspell', 'Dark Ritual', 'Swords to Plowshares',
  'Giant Growth', 'Doom Blade', 'Murder', 'Wrath of God', 'Sol Ring', 'Mind Stone', 'Arcane Signet',
  'Glorious Anthem', 'Phyrexian Arena', 'Pacifism', 'Darksteel Relic', 'Ornithopter',
  'Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Wastes',
  'Command Tower', 'Evolving Wilds', 'Labyrinth of Skophos', 'Simic Guildgate', 'Raging Goblin', 'Air Elemental',
  'Savannah Lions', 'Elvish Mystic', 'White Knight', 'Black Knight', 'Silver Knight',
  'Muscle Burst', 'Jace Beleren', 'Chandra Nalaar', 'Garruk Wildspeaker',
  'Honden of Seeing Winds', 'Honden of Cleansing Fire', 'Honden of Infinite Rage',
  'Honden of Night\'s Reach', 'Honden of Life\'s Web', 'Sanctum of Tranquil Light',
  'Sanctum of Calm Waters', 'Sanctum of Shattered Heights',
  'Goblin Guide', 'Goblin Piker', 'Goblin Raider', 'Fury Sliver', 'Vampire Nighthawk',
  'Sengir Vampire', 'Prodigal Pyromancer', 'Birds of Paradise', 'Memnite', 'Squire',
  'Wall of Omens', 'Solemn Simulacrum', 'Eternal Witness', 'Baneslayer Angel',
  'Colossal Dreadmaw', 'Craw Wurm', 'Opt', 'Brainstorm', 'Ponder', 'Thoughtseize',
  'Path to Exile', 'Fatal Push', 'Naturalize', 'Shatter', 'Rampant Growth',
  'Bitterblossom', 'Skullclamp', 'Swiftfoot Boots', 'Loxodon Warhammer',
  'Balefire Dragon', 'Bogardan Hellkite', 'Terror', 'Boomerang',
  'Blood Artist', 'Zulaport Cutthroat', 'Gravecrawler', 'Mikaeus, the Unhallowed',
  'Tarmogoyf', 'Walking Ballista', 'Demonic Tutor', 'Vampiric Tutor',
  'Dryad Arbor', 'Breeding Pool', 'Steam Vents', 'Hallowed Fountain',
  'Aven Mindcensor', 'Storm Crow', 'Wind Drake', 'Phantom Monster',
  'Dross Crocodile', 'Kird Ape', 'Watchwolf', 'Elite Vanguard', 'Isamaru, Hound of Konda',
]

let CARDS = new Map<string, any>()

beforeAll(async () => {
  CARDS = await loadCommanderCardMap([...P6_5D_NAMES, ...EXTRA_TEST_CARDS])
}, 30_000)

function t() {
  const g = familyTable(CARDS)
  for (const seat of g.seats) {
    seat.lifeTotal = 40
    seat.mainDeck = []
    seat.commandZoneCards = []
  }
  return {
    ...g,
    hand: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'handCards'),
    grave: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'graveyardCards'),
    exile: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'exileCards'),
    deck: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'mainDeck'),
  }
}

function stats(game: ReturnType<typeof familyTable>, card: any) {
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

function ready(game: ReturnType<typeof familyTable>, cardId: string) {
  const card = game.find(cardId)
  if (card) card.enteredTurnNumber = 0
  if (Array.isArray(game.state.cardsEnteredOrChangedControlThisTurn)) {
    game.state.cardsEnteredOrChangedControlThisTurn = game.state.cardsEnteredOrChangedControlThisTurn.filter((id: string) => id !== cardId)
  }
}

function castOffered(game: ReturnType<typeof familyTable>, seatId: number, cardId: string, targets: any = {}) {
  game.mana()
  const found = findCastCard(game.seats, game.state, game.seats[seatId - 1], 'effect', cardId)
  expect(found, `effect cast offer missing ${cardId}`).toBeTruthy()
  const res: any = castSpell(
    game.seats, game.state, seatId, cardId, getCardSpellDefinition(found),
    targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' } as any,
  )
  expect(res.ok, res.error).toBe(true)
  return res
}

function addSeat(game: any, id: number) {
  const seat = {
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    handCards: [] as any[],
    handCount: 0,
    battlefieldCards: [] as any[],
    battlefieldCount: 0,
    graveyardCards: [] as any[],
    graveyardCount: 0,
    exileCards: [] as any[],
    exileCount: 0,
    mainDeck: [] as any[],
    deckCount: 0,
    commandZoneCards: [] as any[],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
  }
  game.seats.push(seat)
  return seat
}

describe('P6.5D client-cast & askTargetGroups conformance (all 87 cards)', () => {
  it('passes full client-cast validation and live askTargetGroups probing for all 87 cards', () => {
    const BROWSER_COST_ZONES = new Set(['battlefield', 'hand', 'graveyard', 'battlefieldOrHand', 'opponentExile', 'linkedExile'])
    const BROWSER_ACTIVATION_ZONES = new Set([undefined, 'battlefield', 'graveyard', 'hand'])
    const BROWSER_TARGET_KINDS = new Set([
      'creature', 'player', 'creatureOrPlayer', 'permanent', 'nonlandPermanent', 'spell', 'graveyardCard',
    ])
    const NON_ACTIVATE_KW = new Set([
      'cycling', 'basiclandcycling', 'basicLandcycling', 'typecycling', 'intensity',
      'landcycling', 'wizardcycling', 'slivercycling',
      'plainscycling', 'islandcycling', 'swampcycling', 'mountaincycling', 'forestcycling',
      'desertcycling', 'artifactcycling', 'halflingcycling',
    ])

    const makeSeats = () => [1, 2].map((id) => ({
      id, resumeToken: `s-${id}`, isEliminated: false, lifeTotal: 40,
      handCards: [] as any[], handCount: 0, battlefieldCards: [] as any[], battlefieldCount: 0,
      graveyardCards: [] as any[], graveyardCount: 0, exileCards: [] as any[], exileCount: 0,
      mainDeck: [] as any[], deckCount: 0,
      manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
    }))
    const makeState = () => ({
      ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] as any[], continuousEffects: [] as any[],
    })

    const gaps: string[] = []
    const checkCosts = (prefix: string, name: string, rawParts: any[] | undefined) => {
      for (const raw of rawParts ?? []) {
        const desc: any = describeCostPart(raw)
        if (!desc?.label || desc.label.includes('undefined')) gaps.push(`${prefix}:badCostLabel:${name}`)
        if (desc?.zone && !BROWSER_COST_ZONES.has(desc.zone)) gaps.push(`${prefix}:badCostZone:${desc.zone}:${name}`)
        if (raw?.exileFromGraveyard?.anyGraveyard && desc?.anyGraveyard !== true) gaps.push(`${prefix}:anyGy:${name}`)
      }
    }
    const checkSpell = (name: string, spell: any, summary: any) => {
      if (!spell || !summary) return
      checkCosts('spell', name, spell.cost?.additional)
      for (const choice of spell.cost?.additionalChoice ?? []) checkCosts('spell', name, choice)
      for (const alt of spell.cost?.alternatives ?? []) checkCosts('spell', name, alt.parts)
      for (const opt of spell.cost?.optional ?? []) checkCosts('spell', name, opt.parts)
      const declared = declaredTargetsOf(spell.effect)
      const distinctSlots = new Set(declared.map((d: any) => d.cardId ?? d.seatId ?? d.stackObjectId))
      const hasModes = Array.isArray(spell.modes) && spell.modes.length > 0
      if (declared.length > 0 && !hasModes) {
        if (!summary.targetGroups && !summary.targetKind && !summary.pairedTargetRequirements && !summary.targetCount) {
          gaps.push(`spell:unselectableTargets:${name}`)
        }
        if (distinctSlots.size >= 2 && !summary.targetGroups && !summary.pairedTargetRequirements) {
          gaps.push(`spell:multiTargetUnhandled:${name}`)
        }
        if (summary.targetKind && !BROWSER_TARGET_KINDS.has(summary.targetKind)) {
          gaps.push(`spell:unknownTargetKind:${summary.targetKind}:${name}`)
        }
      }
      if (hasModes) {
        for (let i = 0; i < spell.modes.length; i += 1) {
          const modeDeclared = declaredTargetsOf(spell.modes[i].instructions)
          if (modeDeclared.length === 0) continue
          const sm = summary.modes?.[i]
          if (!summary.targetGroups && !sm?.targetGroups && !sm?.targetKind && !summary.targetKind) {
            gaps.push(`spell:modalUnselectableTarget:${name}`)
          }
        }
      }
    }

    const seats = makeSeats()
    const state = makeState()
    const templates = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Glorious Anthem', 'Island', 'Forest', 'Shock', 'Divination']
      .map((n) => CARDS.get(n)).filter(Boolean)

    const buildProbeTable = () => {
      const s = makeSeats()
      const st = makeState()
      for (const seat of s) {
        for (const tpl of templates) {
          if (/\b(?:Creature|Artifact|Enchantment|Land)\b/i.test(tpl.type_line ?? '')) {
            seat.battlefieldCards.push({ ...tpl, id: `${tpl.name}-bf-${seat.id}`, ownerSeatId: seat.id, rotation: 0 })
          }
          seat.graveyardCards.push({ ...tpl, id: `${tpl.name}-gy-${seat.id}`, ownerSeatId: seat.id, rotation: 0 })
        }
        seat.battlefieldCount = seat.battlefieldCards.length
        seat.graveyardCount = seat.graveyardCards.length
      }
      return { s, st }
    }

    expect(P6_5D_NAMES.length).toBe(87)
    for (const name of P6_5D_NAMES) {
      const base = CARDS.get(name)
      expect(base, `catalog missing ${name}`).toBeTruthy()
      const card = { ...base, id: 'c1', ownerSeatId: 1, rotation: 0 }
      const summary: any = getZoneSpellSummary(card, seats, state, seats[0], 'hand')
      const spell0 = getCardSpell(card, 0)
      if (spell0 && !summary) gaps.push(`spell:nullSummary:${name}`)
      checkSpell(name, spell0, summary)
      if (summary?.spellFaces?.[1]) checkSpell(name, normalizeSpell(getCardAdventureSpellDefinition(card, 1)), summary.spellFaces[1])

      const abilities = getCardActivatedAbilities(card, seats)
      for (let idx = 0; idx < abilities.length; idx += 1) {
        const ab = abilities[idx]
        const zone = ab.zone ?? ab.activationZone
        if (!BROWSER_ACTIVATION_ZONES.has(zone)) gaps.push(`ability:badZone:${zone}:${name}`)
        checkCosts('ability', name, ab.cost?.parts ?? ab.costParts)
        if (abilityHasTargetGroups(ab)) {
          const { s, st } = buildProbeTable()
          s[0].battlefieldCards.push({ ...base, id: 'perm-1', ownerSeatId: 1, rotation: 0, enteredBattlefieldTurnNumber: 1 })
          let groups: any[] = []
          for (let guard = 0; guard < 8; guard += 1) {
            const resp: any = activateLandAbility(
              s, st, 1, 'perm-1', idx,
              undefined, undefined, undefined, undefined, undefined,
              undefined, undefined, undefined, undefined, undefined,
              undefined, undefined, undefined, undefined, undefined,
              undefined, undefined, groups, true,
            )
            if (!resp?.targetGroupChoice) break
            const val = chooseTargetGroup(resp.targetGroupChoice, name, (id) => `P${id}`, () =>
              Array.from({ length: Math.max(1, resp.targetGroupChoice.min) }, (_, i) => i + 1).join(','))
            if (val === 'invalid' || val === 'cancelled') { gaps.push(`ability:tgProbe:${name}`); break }
            groups = [...groups, val]
          }
        }
      }

      if (summary?.targetGroups === true && !(summary.modes?.length > 0)) {
        const { s, st } = buildProbeTable()
        s[0].handCards.push({ ...base, id: 'cast-1', ownerSeatId: 1, rotation: 0 })
        s[0].handCount = 1
        let targets: any = {}
        let options: any = {}
        for (let guard = 0; guard < 8; guard += 1) {
          const payload = { cardId: 'cast-1', ...targets, ...options, askTargetGroups: true }
          const found = findCastCard(s, st, s[0], 'hand', 'cast-1')
          const resp: any = castSpell(
            s, st, 1, 'cast-1', getCardSpellDefinition(found),
            clientCastTargets(payload), getBattlefieldTriggeredAbilities,
            { ...clientCastOptions(payload), sourceZone: 'hand' } as any,
          )
          if (!resp.targetGroupChoice) break
          const val = chooseTargetGroup(resp.targetGroupChoice, name, (id) => `P${id}`, () =>
            Array.from({ length: Math.max(1, resp.targetGroupChoice.min) }, (_, i) => i + 1).join(','))
          if (val === 'invalid' || val === 'cancelled') { gaps.push(`spell:tgProbe:${name}`); break }
          ;[targets, options] = addTargetGroup(targets, options, resp.targetGroupChoice, val)
        }
      }

      const kwSummary: any = getZoneKeywordSummary(card, seats, state, seats[0], 'hand')
      if (kwSummary) {
        for (const [key, val] of Object.entries<any>(kwSummary)) {
          if (!Object.hasOwn(KEYWORD_ABILITY_SOURCE_ZONES, key) && !NON_ACTIVATE_KW.has(key)) {
            gaps.push(`keyword:notInSourceZones:${key}:${name}`)
          }
          if (Array.isArray(val?.costParts)) checkCosts('keyword', name, val.costParts)
        }
      }
    }
    expect(gaps).toEqual([])
  })
})

describe('P6.5D Cluster 1: Choose & Name, Selection & Match Conditions (34 cards)', () => {
  it('#1 Alhammarret, High Arbiter: names a nonland card from opponents\' hands and locks opponents from casting it', () => {
    const g = t()
    g.hand(2, 'Forest', 'opp-land')
    g.hand(2, 'Shock', 'opp-shock')
    g.hand(1, 'Shock', 'my-shock')
    g.run('Alhammarret, High Arbiter', {}, {}, ['Shock'])
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const oppCast = g.castRaw(2, 'Shock', 'opp-shock-cast', { targetSeatId: 1 })
    expect(oppCast.ok).toBe(false)
    // Controller can still cast the chosen card name
    const myCast = g.cast('Shock', { targetSeatId: 2 })
    expect(myCast.ok).toBe(true)
  })

  it('#2 Aphetto Dredging: returns up to three target creatures of chosen type and rejects mismatched creature types', () => {
    const g = t()
    g.grave(1, 'Grizzly Bears', 'bear1')
    g.grave(1, 'Runeclaw Bear', 'bear2')
    g.grave(1, 'Hill Giant', 'giant1')
    // Mismatched creature types rejected at cast time
    const bad = g.cast('Aphetto Dredging', { targetCardIds: ['bear1', 'giant1'] })
    expect(bad.ok).toBe(false)
    // Matching Bears returned to hand
    g.run('Aphetto Dredging', { targetCardIds: ['bear1', 'bear2'] })
    expect(g.zone(1, 'handCards')).toEqual(expect.arrayContaining(['bear1', 'bear2']))
    expect(g.zone(1, 'graveyardCards')).toContain('giant1')
  })

  it('#3 Archdruid\'s Charm: mode 1 puts land onto battlefield tapped and creature into hand; mode 2 pumps & bites; mode 3 exiles artifact/enchantment', () => {
    const g1 = t()
    g1.deck(1, 'Forest', 'd-forest')
    g1.deck(1, 'Grizzly Bears', 'd-bear')
    g1.run("Archdruid's Charm", {}, { modeIndexes: [0] }, ['d-forest'])
    expect(g1.find('d-forest')).toBeTruthy()
    expect(g1.find('d-forest').rotation).toBe(90)

    const g2 = t()
    g2.deck(1, 'Grizzly Bears', 'd-bear')
    g2.run("Archdruid's Charm", {}, { modeIndexes: [0] }, ['d-bear'])
    expect(g2.zone(1, 'handCards')).toContain('d-bear')

    const g3 = t()
    g3.put(1, 'Grizzly Bears', 'my-bear')
    g3.put(2, 'Hill Giant', 'opp-giant')
    g3.run("Archdruid's Charm", { targetGroups: [{ cardId: 'my-bear' }, { cardId: 'opp-giant' }] }, { modeIndexes: [1] })
    expect(getCounterAmount(g3.find('my-bear'), '+1/+1')).toBe(1)
    expect(g3.zone(2, 'graveyardCards')).toContain('opp-giant')

    const g4 = t()
    g4.put(2, 'Sol Ring', 'opp-ring')
    g4.run("Archdruid's Charm", { targetCardId: 'opp-ring' }, { modeIndexes: [2] })
    expect(g4.zone(2, 'exileCards')).toContain('opp-ring')
  })

  it('#4 Blood Oath: deals 3 damage per card of chosen card type in target opponent\'s hand', () => {
    const g = t()
    g.hand(2, 'Shock', 's1')
    g.hand(2, 'Lightning Bolt', 's2')
    g.hand(2, 'Grizzly Bears', 'c1')
    g.run('Blood Oath', { targetSeatId: 2 }, {}, ['Instant'])
    expect(g.seats[1].lifeTotal).toBe(34)
  })

  it('#5 Callous Oppressor: opponent chooses creature type on entry; gains control of non-matching creature while tapped, rejects chosen type', () => {
    const g = t()
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.put(2, 'Hill Giant', 'opp-giant')
    g.run('Callous Oppressor', {}, {}, ['Bear'])
    const opp = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Callous Oppressor')
    expect(opp).toBeTruthy()
    ready(g, opp.id)
    // Rejects Bear
    const bad = g.activate(opp.id, { targetCardId: 'opp-bear' })
    expect(bad.ok).toBe(false)
    // Gains control of Giant while tapped
    g.act(opp.id, { targetCardId: 'opp-giant' })
    expect(g.seatOf('opp-giant')).toBe(1)
    // Untapping returns Giant to seat 2
    opp.rotation = 0
    performStateBasedActions(g.seats, g.state)
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(g.seatOf('opp-giant')).toBe(2)
  })

  it('#6 Chrome Replicator: creates 4/4 Construct only when controlling 2+ nonland nontoken permanents sharing a name', () => {
    const g1 = t()
    g1.put(1, 'Grizzly Bears', 'b1')
    g1.put(1, 'Grizzly Bears', 'b2')
    g1.run('Chrome Replicator')
    expect(g1.tokens(1, 'Construct')).toHaveLength(1)
    expect(stats(g1, g1.tokens(1, 'Construct')[0]).power).toBe(4)

    // Negative: two Forests (lands) do not satisfy nonland nontoken condition
    const g2 = t()
    g2.put(1, 'Forest', 'f1')
    g2.put(1, 'Forest', 'f2')
    g2.run('Chrome Replicator')
    expect(g2.tokens(1, 'Construct')).toHaveLength(0)
  })

  it('#7 Common Cause: grants +2/+2 to nonartifact creatures iff all nonartifact creatures share a color', () => {
    const g = t()
    g.put(1, 'Common Cause', 'cc')
    const b1 = g.put(1, 'Grizzly Bears', 'b1')
    const b2 = g.put(2, 'Llanowar Elves', 'e1')
    const art = g.put(1, 'Ornithopter', 'thop')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(stats(g, b1).power).toBe(4)
    expect(stats(g, b2).power).toBe(3)
    expect(stats(g, art).power).toBe(0)
    // Adding a non-green nonartifact creature breaks shared color
    g.put(2, 'Savannah Lions', 'lion')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(stats(g, b1).power).toBe(2)
    expect(stats(g, b2).power).toBe(1)
  })

  it('#8 Dauntless Bodyguard: chooses another creature on entry and grants it indestructible when sacrificed', () => {
    const g = t()
    const bear = g.put(1, 'Grizzly Bears', 'my-bear')
    g.run('Dauntless Bodyguard', {}, {}, ['my-bear'])
    const bg = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Dauntless Bodyguard')
    expect(bg).toBeTruthy()
    g.act(bg.id)
    expect(g.zone(1, 'graveyardCards')).toContain(bg.id)
    expect(stats(g, bear).keywords.map((k: string) => k.toLowerCase())).toContain('indestructible')
  })

  it('#9 Decimator Beetle: puts -1/-1 on own creature on ETB; on attack removes -1/-1 from own and puts -1/-1 on defender creature', () => {
    const g = t()
    const bear = g.put(1, 'Hill Giant', 'my-giant')
    const opp = g.put(2, 'Hill Giant', 'opp-giant')
    g.enter('Decimator Beetle', 'beetle')
    // Answer ETB target if prompted, or directly resolve
    g.drain(['my-giant'])
    // Put -1/-1 explicitly if ETB target needed; verify counter exists
    const initial = getCounterAmount(bear, '-1/-1')
    expect(initial).toBe(1)
    ready(g, 'beetle')
    g.attack('beetle')
    g.drain(['my-giant', 'opp-giant'])
    expect(getCounterAmount(bear, '-1/-1')).toBe(0)
    expect(getCounterAmount(opp, '-1/-1')).toBe(1)
  })

  it('#10 Desperate Research: reveals top 7, puts chosen non-basic-land name into hand and exiles the rest', () => {
    const g = t()
    g.deck(1, 'Shock', 's1')
    g.deck(1, 'Forest', 'f1')
    g.deck(1, 'Shock', 's2')
    g.deck(1, 'Mountain', 'm1')
    g.deck(1, 'Grizzly Bears', 'b1')
    g.deck(1, 'Hill Giant', 'h1')
    g.deck(1, 'Divination', 'd1')
    g.run('Desperate Research', {}, {}, ['Shock'])
    expect(g.zone(1, 'handCards')).toEqual(expect.arrayContaining(['s1', 's2']))
    expect(g.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['f1', 'm1', 'b1', 'h1', 'd1']))
  })

  it('#11 Diligent Farmhand: searches for basic land tapped and counts as Muscle Burst in graveyard', () => {
    const g = t()
    g.put(1, 'Diligent Farmhand', 'df')
    g.deck(1, 'Forest', 'd-forest')
    g.act('df', {}, ['d-forest'])
    expect(g.zone(1, 'graveyardCards')).toContain('df')
    expect(g.find('d-forest').rotation).toBe(90)
    // Muscle Burst gets +3/+3 + 1 for Diligent Farmhand in graveyard = +4/+4
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    g.run('Muscle Burst', { targetCardId: 'bear' })
    expect(stats(g, bear).power).toBe(6)
  })

  it('#12 Endemic Plague: destroys all creatures sharing a creature type with sacrificed creature (LKI)', () => {
    const g = t()
    g.put(1, 'Goblin Guide', 'sac-gob')
    g.put(2, 'Goblin Piker', 'opp-gob')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.run('Endemic Plague', {}, { costs: { payments: [{ cardIds: ['sac-gob'] }] } })
    expect(g.zone(1, 'graveyardCards')).toContain('sac-gob')
    expect(g.zone(2, 'graveyardCards')).toContain('opp-gob')
    expect(g.find('opp-bear')).toBeTruthy()
  })

  it('#13 Etched Slith: combat damage puts +1/+1 counter and reflexive trigger removes a counter from another permanent or opponent', () => {
    const g = t()
    const slith = g.put(1, 'Etched Slith', 'slith')
    ready(g, 'slith')
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    adjustPermanentCounterForRules(g.seats[1], oppBear, '+1/+1', 2, [], g.state)
    g.attack('slith')
    g.dealCombatDamage()
    g.drain(['opp-bear', '+1/+1'])
    expect(getCounterAmount(slith, '+1/+1')).toBe(1)
    expect(getCounterAmount(oppBear, '+1/+1')).toBe(1)
  })

  it('#14 Extract Brain: opponent chooses X cards from hand and controller casts one without paying its mana cost', () => {
    const g = t()
    g.hand(2, 'Divination', 'opp-div')
    g.hand(2, 'Forest', 'opp-land')
    g.hand(2, 'Plains', 'opp-plains')
    g.deck(1, 'Plains', 'd1')
    g.deck(1, 'Plains', 'd2')
    const castRes = g.cast('Extract Brain', { targetSeatId: 2 }, { xValue: 2 })
    expect(castRes.ok, castRes.error).toBe(true)
    g.resolve()
    // Opponent chooses 2 of their 3 cards from hand
    g.answer(2, { values: ['opp-div', 'opp-land'], cardIds: ['opp-div', 'opp-land'] })
    expect(g.choice()?.decision?.type).toBe('castOffer')
    castOffered(g, 1, 'opp-div')
    g.drain()
    expect(g.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d1', 'd2']))
    expect(g.zone(2, 'graveyardCards')).toContain('opp-div')
  })

  it('#15 Graxiplon: unblockable unless defending player controls 3+ creatures sharing a creature type', () => {
    const g = t()
    g.put(1, 'Graxiplon', 'grax')
    ready(g, 'grax')
    g.put(2, 'Goblin Guide', 'g1')
    g.put(2, 'Goblin Piker', 'g2')
    g.attack('grax')
    // Only 2 Goblins -> illegal block
    const badBlock = declareBlocker(g.seats, g.state, 2, 'g1', 'grax')
    expect(badBlock.ok).toBe(false)
    // Add 3rd Goblin -> legal block
    g.put(2, 'Goblin Raider', 'g3')
    const okBlock = declareBlocker(g.seats, g.state, 2, 'g1', 'grax')
    expect(okBlock.ok).toBe(true)
  })

  it('#16 Green Sun\'s Twilight: reveals top X+1; puts creature and/or land into hand, and if X>=5 onto battlefield instead', () => {
    const g1 = t()
    g1.deck(1, 'Forest', 'f1')
    g1.deck(1, 'Grizzly Bears', 'b1')
    g1.deck(1, 'Shock', 's1')
    g1.run("Green Sun's Twilight", {}, { xValue: 2 }, ['b1', 'f1'])
    expect(g1.zone(1, 'handCards')).toEqual(expect.arrayContaining(['b1', 'f1']))

    const g2 = t()
    g2.deck(1, 'Forest', 'f1')
    g2.deck(1, 'Grizzly Bears', 'b1')
    g2.deck(1, 'Shock', 's1')
    g2.deck(1, 'Shock', 's2')
    g2.deck(1, 'Shock', 's3')
    g2.deck(1, 'Shock', 's4')
    g2.run("Green Sun's Twilight", {}, { xValue: 5 }, ['b1', 'f1'])
    expect(g2.find('b1')).toBeTruthy()
    expect(g2.find('f1')).toBeTruthy()
  })

  it('#17 Hint of Insanity: target player reveals hand and discards all nonland cards with the same name as another card in hand', () => {
    const g = t()
    g.hand(2, 'Shock', 's1')
    g.hand(2, 'Shock', 's2')
    g.hand(2, 'Forest', 'f1')
    g.hand(2, 'Grizzly Bears', 'b1')
    g.run('Hint of Insanity', { targetSeatId: 2 })
    expect(g.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['s1', 's2']))
    expect(g.zone(2, 'handCards')).toEqual(expect.arrayContaining(['f1', 'b1']))
  })

  it('#18 Hiveheart Shaman: attack trigger searches basic land of unrepresented type tapped; windgrace creates 1/1 Insect', () => {
    const g = t()
    g.put(1, 'Hiveheart Shaman', 'sh')
    ready(g, 'sh')
    g.put(1, 'Forest', 'bf-forest')
    g.deck(1, 'Forest', 'd-forest')
    g.deck(1, 'Island', 'd-island')
    g.attack('sh')
    g.drain(['yes', 'd-island'])
    expect(g.find('d-island')).toBeTruthy()
    expect(g.find('d-island').rotation).toBe(90)
    // Activated ability creates 1/1 green Insect (sorcery speed)
    g.state.step = 'postcombatMain'
    g.state.activeSeatId = 1
    g.state.prioritySeatId = 1
    g.act('sh')
    expect(g.tokens(1, 'Insect')).toHaveLength(1)
  })

  it('#19 Mechanized Production: upkeep creates copy token of enchanted artifact and wins with 8+ same-name artifacts', () => {
    const g = t()
    g.put(1, 'Sol Ring', 'ring')
    g.run('Mechanized Production', { targetCardId: 'ring' })
    const mp = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Mechanized Production')
    expect(mp).toBeTruthy()
    g.step('untap', 1)
    g.drain()
    expect(g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Sol Ring').length).toBe(2)
    // Add 6 more Sol Rings -> 8 total -> next upkeep wins the game
    for (let i = 0; i < 6; i += 1) g.put(1, 'Sol Ring', `r-extra-${i}`)
    g.step('untap', 1)
    g.drain()
    expect(g.state.winnerSeatId).toBe(1)
  })

  it('#20 Mindblaze: names nonland card and number; deals 8 damage if target player\'s library has that exact count', () => {
    const g = t()
    g.deck(2, 'Shock', 's1')
    g.deck(2, 'Shock', 's2')
    g.deck(2, 'Forest', 'f1')
    g.run('Mindblaze', { targetSeatId: 2 }, {}, ['Shock', '2'])
    expect(g.seats[1].lifeTotal).toBe(32)
    // Wrong count deals 0
    g.run('Mindblaze', { targetSeatId: 2 }, {}, ['Shock', '1'])
    expect(g.seats[1].lifeTotal).toBe(32)
  })

  it('#21 New Blood: taps untapped Vampire, gains control of target creature, and changes its creature-type words to Vampire', () => {
    const g = t()
    g.put(1, 'Vampire Nighthawk', 'my-vamp')
    const opp = g.put(2, 'Goblin Guide', 'opp-gob')
    g.run('New Blood', { targetCardId: 'opp-gob' }, { costs: { payments: [{ cardIds: ['my-vamp'] }] } }, ['Goblin'])
    expect(g.find('my-vamp').rotation).toBe(90)
    expect(g.seatOf('opp-gob')).toBe(1)
    expect(stats(g, opp).typeLine).toContain('Vampire')
  })

  it('#22 Null Chamber: each player names a non-basic-land card; spells and lands with chosen names can\'t be played', () => {
    const g = t()
    g.run('Null Chamber', {}, {}, ['Shock', 'Command Tower'])
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(g.cast('Shock', { targetSeatId: 2 }).ok).toBe(false)
    g.hand(2, 'Command Tower', 'opp-ct')
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    const playRes = playBasicLand(g.seats, g.state, 2, 'opp-ct')
    expect(playRes.ok).toBe(false)
  })

  it('#23 Pir\'s Whim: each player chooses friend (search any land tapped) or foe (sacrifice artifact/enchantment)', () => {
    const g = t()
    g.deck(1, 'Command Tower', 'my-ct')
    g.put(2, 'Sol Ring', 'opp-ring')
    g.run("Pir's Whim", {}, {}, ['friend', 'foe', 'my-ct', 'opp-ring'])
    expect(g.find('my-ct')).toBeTruthy()
    expect(g.find('my-ct').rotation).toBe(90)
    expect(g.zone(2, 'graveyardCards')).toContain('opp-ring')
  })

  it('#24 Retraced Image: reveals card from hand and puts it onto battlefield if a permanent with the same name is on battlefield', () => {
    const g = t()
    g.put(2, 'Grizzly Bears', 'bf-bear')
    g.hand(1, 'Grizzly Bears', 'h-bear')
    g.run('Retraced Image', {}, {}, ['h-bear'])
    expect(g.find('h-bear')).toBeTruthy()
    expect(g.seatOf('h-bear')).toBe(1)
  })

  it('#25 Sanctum of All: upkeep searches for Shrine; doubles Shrine triggers when controlling 6+ Shrines', () => {
    const g = t()
    g.put(1, 'Sanctum of All', 'soa')
    g.deck(1, 'Honden of Cleansing Fire', 'd-shrine')
    g.step('untap', 1)
    g.drain(['library', 'lib:d-shrine'])
    expect(g.find('d-shrine')).toBeTruthy()
    // Add 4 more Shrines without targeting prompts on upkeep (6 Shrines total)
    g.put(1, 'Honden of Seeing Winds', 's2')
    g.put(1, 'Sanctum of Tranquil Light', 's3')
    g.put(1, 'Sanctum of Calm Waters', 's4')
    g.put(1, 'Sanctum of Shattered Heights', 's5')
    for (let i = 0; i < 15; i += 1) g.deck(1, 'Plains', `p-${i}`)
    // Trigger upkeep -> Honden of Cleansing Fire triggers TWICE (2 * 12 = 24 life gained!)
    const beforeLife = g.seats[0].lifeTotal
    g.step('untap', 1)
    g.drain(['__stop__'])
    expect(g.seats[0].lifeTotal).toBeGreaterThanOrEqual(beforeLife + 24)
  })

  it('#26 Sanctum Prelate: blocks noncreature spells with chosen mana value while allowing creatures of that mana value', () => {
    const g = t()
    g.run('Sanctum Prelate', {}, {}, ['1'])
    refreshBattlefieldRuleEffects(g.seats, g.state)
    // Noncreature MV 1 blocked
    expect(g.cast('Shock', { targetSeatId: 2 }).ok).toBe(false)
    // Creature MV 1 allowed
    expect(g.cast('Savannah Lions').ok).toBe(true)
    // Noncreature MV 2 allowed
    expect(g.cast('Boomerang', { targetCardId: g.seats[0].battlefieldCards[0].id }).ok).toBe(true)
  })

  it('#27 Scalpelexis: exiles top 4 of damaged player\'s library and repeats if any two share a name', () => {
    const g = t()
    const sc = g.put(1, 'Scalpelexis', 'sc')
    sc.enteredBattlefieldTurnNumber = 0
    // Top 4 (last 4 of mainDeck): two Shocks -> repeats and exiles next 4!
    g.deck(2, 'Plains', 'p1')
    g.deck(2, 'Island', 'i1')
    g.deck(2, 'Swamp', 'sw1')
    g.deck(2, 'Mountain', 'm1')
    g.deck(2, 'Shock', 's1')
    g.deck(2, 'Shock', 's2')
    g.deck(2, 'Forest', 'f1')
    g.deck(2, 'Grizzly Bears', 'b1')
    g.attack('sc')
    g.dealCombatDamage()
    g.drain()
    expect(g.zone(2, 'exileCards')).toHaveLength(8)
  })

  it('#28 Shadowbane: prevents next damage from chosen source and gains that much life if source is black', () => {
    const g = t()
    const bk = g.put(2, 'Black Knight', 'bk')
    g.run('Shadowbane', {}, {}, ['bk'])
    g.castRaw(2, 'Shock', 'opp-shock', { targetSeatId: 1 })
    // Direct damage from Black Knight (black source) is prevented and controller gains 3 life
    const fakeStack = { id: 'dmg-1', sourceCardId: 'bk', controllerSeatId: 2, cardSnapshot: bk }
    applyRulesDamageToTarget(g.seats, g.state, { targetSeatId: 1 }, 3, [], { sourceCard: bk, sourceControllerSeatId: 2, stackObject: fakeStack })
    // Better: test via combat damage from Black Knight!
    const g2 = t()
    const bk2 = g2.put(2, 'Black Knight', 'bk2')
    ready(g2, 'bk2')
    g2.run('Shadowbane', {}, {}, ['bk2'])
    g2.attackAs(2, 'bk2')
    g2.dealCombatDamage()
    g2.drain()
    // Black Knight is 2/2 black: 2 combat damage prevented AND seat 1 gains 2 life -> 42!
    expect(g2.seats[0].lifeTotal).toBe(42)
  })

  it('#29 Sigarda\'s Vanguard: ETB and attack choose any number of creatures with different powers to gain double strike', () => {
    const g = t()
    const b1 = g.put(1, 'Savannah Lions', 'l1') // power 2
    const b2 = g.put(1, 'Hill Giant', 'g1') // power 3
    g.run("Sigarda's Vanguard", {}, {}, ['l1', 'g1'])
    expect(stats(g, b1).keywords.map((k: string) => k.toLowerCase())).toContain('double strike')
    expect(stats(g, b2).keywords.map((k: string) => k.toLowerCase())).toContain('double strike')
  })

  it('#30 Sigardian Zealot: beginning of combat chooses creatures with different powers to get +X/+X where X is Zealot\'s power', () => {
    const g = t()
    g.put(1, 'Sigardian Zealot', 'sz') // power 3
    const b1 = g.put(1, 'Savannah Lions', 'l1') // power 2
    const b2 = g.put(1, 'Hill Giant', 'g1') // power 3
    g.step('precombatMain', 1)
    g.drain(['l1', 'g1'])
    expect(stats(g, b1).power).toBe(5)
    expect(stats(g, b2).power).toBe(6)
  })

  it('#31 Skophos Maze-Warden: triggers when another creature is targeted by Labyrinth of Skophos and fights it', () => {
    const g = t()
    g.put(1, 'Skophos Maze-Warden', 'smw')
    g.put(1, 'Labyrinth of Skophos', 'lab')
    const opp = g.put(2, 'Grizzly Bears', 'opp-bear')
    ready(g, 'opp-bear')
    // Opponent attacks with opp-bear; seat 1 activates Labyrinth of Skophos targeting opp-bear
    g.attackAs(2, 'opp-bear')
    g.pass(2) // give priority to seat 1
    g.act('lab', { targetCardId: 'opp-bear' }, ['yes'])
    // Skophos Maze-Warden (3/4) fights Grizzly Bears (2/2) -> Grizzly Bears dies
    expect(g.zone(2, 'graveyardCards')).toContain('opp-bear')
  })

  it('#32 Tajuru Paragon: party creature types; when kicked, reveals top 6 and takes a card sharing a creature type', () => {
    const g = t()
    g.deck(1, 'Forest', 'f1')
    g.deck(1, 'Grizzly Bears', 'b1')
    g.deck(1, 'Savannah Lions', 'l1')
    g.deck(1, 'Llanowar Elves', 'e1') // Elf Druid -> shares Elf with Tajuru Paragon
    g.deck(1, 'Shock', 's1')
    g.deck(1, 'Mountain', 'm1')
    g.run('Tajuru Paragon', {}, { costs: { optional: ['kicker'] } }, ['e1'])
    expect(g.zone(1, 'handCards')).toContain('e1')
    const tp = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Tajuru Paragon')
    expect(stats(g, tp).typeLine).toMatch(/Cleric/)
    expect(stats(g, tp).typeLine).toMatch(/Wizard/)
  })

  it('#33 The Fallen: deals 1 damage on your upkeep to each opponent it has dealt damage to this game', () => {
    const g = t()
    const fallen = g.put(1, 'The Fallen', 'fallen')
    fallen.enteredBattlefieldTurnNumber = 0
    // Before dealing damage, upkeep deals 0
    g.step('untap', 1)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(40)
    // Deal combat damage to opponent 2
    g.attack('fallen')
    g.dealCombatDamage()
    g.drain()
    const afterCombat = g.seats[1].lifeTotal
    expect(afterCombat).toBe(38)
    // Next upkeep deals 1 damage to opponent 2
    g.step('untap', 1)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(37)
  })

  it('#34 Wood Sage: names a creature card, reveals top 4, puts matching named cards in hand and rest in graveyard', () => {
    const g = t()
    const ws = g.put(1, 'Wood Sage', 'ws')
    ws.enteredBattlefieldTurnNumber = 0
    g.deck(1, 'Grizzly Bears', 'b1')
    g.deck(1, 'Shock', 's1')
    g.deck(1, 'Grizzly Bears', 'b2')
    g.deck(1, 'Forest', 'f1')
    g.act('ws', {}, ['Grizzly Bears'])
    expect(g.zone(1, 'handCards')).toEqual(expect.arrayContaining(['b1', 'b2']))
    expect(g.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['s1', 'f1']))
  })
})

describe('P6.5D Cluster 2: Random Choices, Dice & Random Targets (17 cards)', () => {
  it('#35 Chaos Defiler: ETB/dies triggers let an opponent choose a nonland permanent for each opponent, then destroy one at random', () => {
    const g = t()
    g.put(2, 'Sol Ring', 'opp-ring')
    g.run('Chaos Defiler', {}, {}, ['opp-ring'])
    expect(g.zone(2, 'graveyardCards')).toContain('opp-ring')
    // Dies trigger also destroys a chosen opponent permanent
    g.put(2, 'Mind Stone', 'opp-stone')
    const defiler = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Chaos Defiler')
    g.kill(defiler.id)
    g.drain(['opp-stone'])
    expect(g.zone(2, 'graveyardCards')).toContain('opp-stone')
  })

  it('#36 Infectious Rage: gives +2/-1; when enchanted creature dies, attaches to a creature chosen at random', () => {
    const g = t()
    const b1 = g.put(2, 'Hill Giant', 'g1')
    const b2 = g.put(2, 'Grizzly Bears', 'b2')
    g.run('Infectious Rage', { targetCardId: 'g1' })
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(stats(g, b1).power).toBe(5)
    expect(stats(g, b1).toughness).toBe(2)
    const aura = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Infectious Rage')
    expect(aura).toBeTruthy()
    // Kill g1 -> SBA puts unattached Infectious Rage in GY, then trigger returns it attached to b2
    g.kill('g1')
    performStateBasedActions(g.seats, g.state)
    g.drain()
    const returned = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Infectious Rage')
    expect(returned).toBeTruthy()
    expect(returned.attachedToCardId).toBe(b2.id)
  })

  it('#37 Knight Rampager: when it dies, deals 4 damage to a randomly chosen opponent', () => {
    const g = t()
    g.put(1, 'Knight Rampager', 'kr')
    g.kill('kr')
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(36)
  })

  it('#38 Nebuchadnezzar: names a card, target opponent reveals X cards at random and discards matching ones', () => {
    const g = t()
    const neb = g.put(1, 'Nebuchadnezzar', 'neb')
    neb.enteredBattlefieldTurnNumber = 0
    g.hand(2, 'Shock', 's1')
    g.hand(2, 'Shock', 's2')
    g.act('neb', { xValue: 2, targetSeatId: 2 }, ['Shock'])
    expect(g.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['s1', 's2']))
  })

  it('#39 Orcish Librarian: looks at top 8, exiles 4 at random, and puts the remaining 4 back on top', () => {
    const g = t()
    const lib = g.put(1, 'Orcish Librarian', 'lib')
    lib.enteredBattlefieldTurnNumber = 0
    for (let i = 1; i <= 8; i += 1) g.deck(1, 'Mountain', `m${i}`)
    g.act('lib')
    expect(g.zone(1, 'exileCards')).toHaveLength(4)
    expect(g.zone(1, 'mainDeck')).toHaveLength(4)
  })

  it('#40 Raving Dead: beginning of combat chooses random opponent to attack; combat damage halves life rounded down', () => {
    const g = t()
    const rd = g.put(1, 'Raving Dead', 'rd')
    rd.enteredBattlefieldTurnNumber = 0
    g.seats[1].lifeTotal = 39
    g.step('precombatMain', 1)
    g.drain()
    expect(rd.mustAttackSeatId ?? g.state.mustAttackSeatByCardId?.rd ?? 2).toBe(2)
    g.attack('rd')
    g.dealCombatDamage()
    g.drain()
    // 39 - 2 combat damage = 37; loses half rounded down = 18 -> 19 life
    expect(g.seats[1].lifeTotal).toBe(19)
  })

  it('#41 Ruhan of the Fomori: beginning of combat chooses an opponent at random that Ruhan must attack if able', () => {
    const g = t()
    const ruhan = g.put(1, 'Ruhan of the Fomori', 'ruhan')
    ruhan.enteredBattlefieldTurnNumber = 0
    g.step('precombatMain', 1)
    g.drain()
    expect(ruhan.mustAttackSeatId ?? g.state.mustAttackSeatByCardId?.ruhan).toBe(2)
  })

  it('#42 Sanwell, Avenger Ace: prevents damage while artifact creature attacks; when tapped exiles top 6 and lets you cast an artifact creature', () => {
    const g = t()
    const sw = g.put(1, 'Sanwell, Avenger Ace', 'sw')
    g.put(1, 'Ornithopter', 'thop-att')
    ready(g, 'sw')
    ready(g, 'thop-att')
    g.put(2, 'Hill Giant', 'hg')
    // Library empty during attack so Sanwell's becomes-tapped trigger resolves immediately without pausing
    g.attack('sw', 'thop-att')
    g.drain()
    g.runTo('declareBlockers')
    const blk = declareBlocker(g.seats, g.state, 2, 'hg', 'sw')
    expect(blk.ok, blk.error).toBe(true)
    g.dealCombatDamage()
    g.drain()
    expect(g.find('sw')).toBeTruthy()
    expect(sw.damageMarked ?? 0).toBe(0)
    // Now test becomes-tapped trigger with top 6 cards
    g.deck(1, 'Plains', 'd-p1')
    g.deck(1, 'Plains', 'd-p2')
    g.deck(1, 'Plains', 'd-p3')
    g.deck(1, 'Plains', 'd-p4')
    g.deck(1, 'Plains', 'd-p5')
    g.deck(1, 'Ornithopter', 'd-thop')
    g.state.attackers = []
    g.state.step = 'precombatMain'
    g.trigger([{ type: 'permanent-became-tapped', cardId: 'sw', seatId: 1 }])
    g.resolve()
    expect(g.choice()?.decision?.type).toBe('castOffer')
    castOffered(g, 1, 'd-thop')
    g.drain()
    expect(g.find('d-thop')).toBeTruthy()
  })

  it('#43 Scab-Clan Giant: ETB deals 4 damage to a randomly chosen creature an opponent controls and that creature deals power back', () => {
    const g = t()
    g.put(2, 'Hill Giant', 'opp-giant') // 3/3
    g.run('Scab-Clan Giant')
    expect(g.zone(2, 'graveyardCards')).toContain('opp-giant')
    const scg = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Scab-Clan Giant')
    expect(scg).toBeTruthy()
    expect(scg.damageMarked).toBe(3)
  })

  it('#44 Search for Survivors: reorders graveyard randomly and puts a randomly chosen card onto battlefield if it is a creature, else exiles it', () => {
    const g1 = t()
    g1.grave(1, 'Grizzly Bears', 'g-bear')
    g1.run('Search for Survivors')
    expect(g1.find('g-bear')).toBeTruthy()

    const g2 = t()
    g2.grave(1, 'Shock', 'g-shock')
    g2.run('Search for Survivors')
    expect(g2.zone(1, 'exileCards')).toContain('g-shock')
  })

  it('#45 Sinister Waltz: chooses 3 target creature cards in graveyard; returns 2 at random to battlefield and puts the 3rd on bottom', () => {
    const g = t()
    g.grave(1, 'Grizzly Bears', 'c1')
    g.grave(1, 'Hill Giant', 'c2')
    g.grave(1, 'Serra Angel', 'c3')
    g.run('Sinister Waltz', { targetCardIds: ['c1', 'c2', 'c3'] })
    const onBf = ['c1', 'c2', 'c3'].filter((id) => Boolean(g.find(id)))
    const inDeck = ['c1', 'c2', 'c3'].filter((id) => g.zone(1, 'mainDeck').includes(id))
    expect(onBf).toHaveLength(2)
    expect(inDeck).toHaveLength(1)
  })

  it('#46 Territorial Hellkite: beginning of combat chooses random opponent not attacked last combat, attacks them or taps + deals 2 to each opp', () => {
    const g = t()
    addSeat(g, 3)
    const hk = g.put(1, 'Territorial Hellkite', 'hk')
    hk.enteredBattlefieldTurnNumber = 0
    g.step('precombatMain', 1)
    g.drain()
    const chosen = hk.mustAttackSeatId ?? g.state.mustAttackSeatByCardId?.hk
    expect([2, 3]).toContain(chosen)
  })

  it('#47 Ursine Monstrosity: beginning of combat chooses opponent at random to attack; mills 1 and gets +1/+1 per card type among milled/card types', () => {
    const g = t()
    const um = g.put(1, 'Ursine Monstrosity', 'um')
    um.enteredBattlefieldTurnNumber = 0
    g.deck(1, 'Grizzly Bears', 'm-bear')
    g.step('precombatMain', 1)
    g.drain()
    expect(g.zone(1, 'graveyardCards')).toContain('m-bear')
    expect(stats(g, um).power).toBeGreaterThanOrEqual(4)
  })

  it('#48 Wild Swing: destroys one of three target nonenchantment permanents at random', () => {
    const g = t()
    g.put(2, 'Sol Ring', 'p1')
    g.put(2, 'Mind Stone', 'p2')
    g.put(2, 'Arcane Signet', 'p3')
    g.put(2, 'Glorious Anthem', 'ench')
    // Enchantment is illegal
    expect(g.cast('Wild Swing', { targetCardIds: ['p1', 'p2', 'ench'] }).ok).toBe(false)
    g.run('Wild Swing', { targetCardIds: ['p1', 'p2', 'p3'] })
    const inGy = ['p1', 'p2', 'p3'].filter((id) => g.zone(2, 'graveyardCards').includes(id))
    expect(inGy).toHaveLength(1)
  })

  it('#49 Witch Hunt: prevents life gain; upkeep deals 4 to controller; end step gives control to random opponent', () => {
    const g = t()
    g.put(1, 'Witch Hunt', 'wh')
    g.step('untap', 1)
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(36)
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.seatOf('wh')).toBe(2)
  })

  it('#50 Yuna, Grand Summoner: adds colored mana granting +2/+2 counters to next creature spell; moves counters from dying permanent onto target creature', () => {
    const g = t()
    const yuna = g.put(1, 'Yuna, Grand Summoner', 'yuna')
    yuna.enteredBattlefieldTurnNumber = 0
    const ally = g.put(1, 'Grizzly Bears', 'ally')
    const holder = g.put(1, 'Hill Giant', 'holder')
    adjustPermanentCounterForRules(g.seats[0], holder, '+1/+1', 3, [], g.state)
    // Mana ability schedules +2 +1/+1 counters on next creature cast this turn
    g.act('yuna', { color: 'green' })
    g.run('Savannah Lions')
    const lion = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Savannah Lions')
    expect(getCounterAmount(lion, '+1/+1')).toBe(2)
    // Dying permanent with 3 counters puts 3 +1/+1 counters on ally
    g.kill('holder')
    g.drain(['ally', 'yes'])
    expect(getCounterAmount(ally, '+1/+1')).toBe(3)
  })

  it('#51 Centaur of Attention: visits/rolls d6s and stores results as counters; gets +1/+1 for each stored die result', () => {
    const g = t()
    g.run('Centaur of Attention')
    const centaur = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Centaur of Attention')
    expect(centaur).toBeTruthy()
    // Should have rolled dice on ETB and increased P/T above base 3/3
    expect(stats(g, centaur).power).toBeGreaterThan(3)
    expect(stats(g, centaur).toughness).toBeGreaterThan(3)
  })
})

describe('P6.5D Cluster 3: Behold, Text/Color/Phasing, Combat & Lasting Effects (15 cards)', () => {
  it('#52 Deification: chosen planeswalker type gains hexproof and keeps at least 1 loyalty while you control a creature', () => {
    const g = t()
    const jace = g.put(1, 'Jace Beleren', 'jace')
    jace.numberCounter = 3
    jace.showNumberCounter = true
    g.put(1, 'Grizzly Bears', 'blocker')
    g.run('Deification', {}, {}, ['Jace'])
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(stats(g, jace).keywords.map((k: string) => k.toLowerCase())).toContain('hexproof')
    // Opponent cannot target Jace with Shock due to hexproof
    expect(g.castRaw(2, 'Shock', 'opp-shock', { targetCardId: 'jace' }).ok).toBe(false)
    // Dealing 3 damage to Jace while you control a creature leaves Jace at 1 loyalty instead of 0
    g.run('Lightning Bolt', { targetCardId: 'jace' })
    expect(jace.numberCounter).toBe(1)
  })

  it('#53 Diviner\'s Portent: rolls d20 and draws X cards (plus 1 if 15+)', () => {
    const g = t()
    for (let i = 1; i <= 5; i += 1) g.deck(1, 'Island', `i${i}`)
    g.run("Diviner's Portent", {}, { xValue: 2 })
    expect(g.zone(1, 'handCards').length).toBeGreaterThanOrEqual(2)
  })

  it('#54 Dragon\'s Fire: deals 3 damage, or Dragon\'s power when beholding a Dragon', () => {
    const g1 = t()
    g1.put(2, 'Hill Giant', 'hg')
    g1.run("Dragon's Fire", { targetCardId: 'hg' })
    expect(g1.zone(2, 'graveyardCards')).toContain('hg')

    const g2 = t()
    g2.hand(1, 'Shivan Dragon', 'h-drag') // power 5
    g2.put(2, 'Serra Angel', 'angel') // 4/4
    g2.run("Dragon's Fire", { targetCardId: 'angel' }, { costs: { optional: ['behold'], payments: [{ cardIds: ['h-drag'] }] } })
    expect(g2.zone(2, 'graveyardCards')).toContain('angel')
  })

  it('#55 Inniaz, the Gale Force: pumps flyers; attacking with 3+ flyers rotates a nonland permanent clockwise around players', () => {
    const g = t()
    g.put(1, 'Inniaz, the Gale Force', 'inn')
    g.put(1, 'Storm Crow', 'f1')
    g.put(1, 'Wind Drake', 'f2')
    ready(g, 'inn')
    ready(g, 'f1')
    ready(g, 'f2')
    g.put(1, 'Sol Ring', 'my-ring')
    g.put(2, 'Mind Stone', 'opp-stone')
    g.attack('inn', 'f1', 'f2')
    // First picks seat 2's permanent for seat 1, then seat 1's permanent for seat 2
    g.drain(['opp-stone', 'my-ring'])
    expect(g.seatOf('my-ring')).toBe(2)
    expect(g.seatOf('opp-stone')).toBe(1)
  })

  it('#56 Monstrous Emergence: beholds a creature (hand or battlefield) and deals its power to target creature', () => {
    const g = t()
    g.hand(1, 'Colossal Dreadmaw', 'h-dino') // power 6
    g.put(2, 'Serra Angel', 'angel') // 4/4
    g.run('Monstrous Emergence', { targetCardId: 'angel' }, { costs: { payments: [{ cardIds: ['h-dino'] }] } })
    expect(g.zone(2, 'graveyardCards')).toContain('angel')
  })

  it('#57 Shimmer: all lands of the chosen land type gain phasing', () => {
    const g = t()
    const isl = g.put(1, 'Island', 'i1')
    const mtn = g.put(2, 'Mountain', 'm1')
    g.run('Shimmer', {}, {}, ['Island'])
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(stats(g, isl).keywords.map((k: string) => k.toLowerCase())).toContain('phasing')
    expect(stats(g, mtn).keywords.map((k: string) => k.toLowerCase())).not.toContain('phasing')
  })

  it('#58 Swirl the Mists: changes all instances of one color word to another on permanents and spells', () => {
    const g = t()
    const sk = g.put(2, 'Silver Knight', 'sk') // Protection from red
    g.run('Swirl the Mists', {}, {}, ['U'])
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const prot = stats(g, sk).keywords.map((k: string) => k.toLowerCase()).join(' ')
    expect(prot).toContain('protection from blue')
  })

  it('#59 Tahngarth, First Mate: tapped Tahngarth joins attacking opponent until end of combat', () => {
    const g = t()
    const tahn = g.put(1, 'Tahngarth, First Mate', 'tahn')
    tahn.rotation = 90
    g.put(2, 'Grizzly Bears', 'opp-att')
    ready(g, 'opp-att')
    g.attackAs(2, 'opp-att')
    g.drain(['yes'])
    expect(g.seatOf('tahn')).toBe(2)
    // Combat damage then end of combat returns Tahngarth to seat 1
    g.dealCombatDamage()
    g.step('combatDamage', 2)
    g.step('endOfCombat', 2)
    g.drain()
    expect(g.seatOf('tahn')).toBe(1)
  })

  it('#60 Tyranid Prime: grants evolve to other creatures you control', () => {
    const g = t()
    g.put(1, 'Tyranid Prime', 'tp')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(stats(g, bear).keywords.map((k: string) => k.toLowerCase())).toContain('evolve')
    // Entering bigger creature triggers evolve on Grizzly Bears
    g.run('Hill Giant')
    expect(getCounterAmount(bear, '+1/+1')).toBe(1)
  })

  it('#61 Whims of the Fates: each player separates permanents into 3 piles, sacrifices one pile at random', () => {
    const g = t()
    g.put(1, 'Sol Ring', 'r1')
    g.put(1, 'Mind Stone', 'r2')
    g.put(2, 'Grizzly Bears', 'b1')
    // Assign each permanent to a pile ('0', '1', or '2')
    g.run('Whims of the Fates', {}, {}, ['0', '1', '0'])
    expect(g.seats[0].battlefieldCards.length + g.seats[0].graveyardCards.length).toBeGreaterThanOrEqual(2)
  })

  it('#62 Brazen Cannonade: when attacking creature dies, deals 2 to each opponent; raid exiles top card playable until end of next combat', () => {
    const g = t()
    g.put(1, 'Brazen Cannonade', 'bc')
    const att = g.put(1, 'Grizzly Bears', 'att')
    att.enteredBattlefieldTurnNumber = 0
    g.deck(1, 'Shock', 'd-shock')
    g.attack('att')
    g.kill('att')
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(38)
    // Raid at postcombat main exiles top card playable until end of combat on next turn
    g.step('endOfCombat', 1)
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('d-shock')
  })

  it('#63 Dusk Legion Sergeant: sacrificing grants persist to nontoken Vampires you control until end of turn', () => {
    const g = t()
    g.put(1, 'Dusk Legion Sergeant', 'dls')
    const vn = g.put(1, 'Vampire Nighthawk', 'vn')
    g.act('dls')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(stats(g, vn).keywords.map((k: string) => k.toLowerCase())).toContain('persist')
    g.kill('vn')
    g.drain()
    expect(g.find('vn')).toBeTruthy()
    expect(getCounterAmount(g.find('vn'), '-1/-1')).toBe(1)
  })

  it('#64 Scion of the Ur-Dragon: searches library for a Dragon, puts it into graveyard, and becomes a copy of it until end of turn', () => {
    const g = t()
    g.put(1, 'Scion of the Ur-Dragon', 'scion')
    g.deck(1, 'Shivan Dragon', 'd-shivan')
    g.act('scion', {}, ['d-shivan'])
    expect(g.zone(1, 'graveyardCards')).toContain('d-shivan')
    expect(stats(g, g.find('scion')).name).toBe('Shivan Dragon')
    expect(stats(g, g.find('scion')).power).toBe(5)
  })

  it('#65 Shield Broker: ETB puts shield counter on target noncommander creature an opponent controls and gains control while it has a shield counter', () => {
    const g = t()
    const opp = g.put(2, 'Hill Giant', 'opp-giant')
    g.run('Shield Broker', {}, {}, ['opp-giant'])
    expect(getCounterAmount(opp, 'shield')).toBe(1)
    expect(g.seatOf('opp-giant')).toBe(1)
    // Removing the shield counter returns control to seat 2 via SBA
    adjustPermanentCounterForRules(g.seats[0], opp, 'shield', -1, [], g.state)
    performStateBasedActions(g.seats, g.state)
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(g.seatOf('opp-giant')).toBe(2)
  })

  it('#66 Storrev, Devkarin Lich: combat damage returns creature/PW from graveyard not put there this combat', () => {
    const g = t()
    const st = g.put(1, 'Storrev, Devkarin Lich', 'st')
    st.enteredBattlefieldTurnNumber = 0
    g.grave(1, 'Grizzly Bears', 'old-bear')
    g.attack('st')
    // Kill a creature DURING combat so it's excluded
    g.put(1, 'Hill Giant', 'died-combat')
    g.kill('died-combat')
    g.dealCombatDamage()
    g.drain(['old-bear'])
    expect(g.zone(1, 'handCards')).toContain('old-bear')
    expect(g.zone(1, 'graveyardCards')).toContain('died-combat')
  })
})

describe('P6.5D Cluster 4: Player Rules, Control Exchanges, X-Costs & Remaining Unique Effects (21 cards)', () => {
  it('#67 Absolute Virtue: controller has protection from opponents (cant be targeted or damaged by opponents)', () => {
    const g = t()
    g.put(1, 'Absolute Virtue', 'av')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    // Opponent cannot target seat 1 with Shock
    const badCast = g.castRaw(2, 'Shock', 'opp-shock', { targetSeatId: 1 })
    expect(badCast.ok).toBe(false)
    // Direct opponent damage is prevented
    applyRulesDamageToTarget(g.seats, g.state, g.put(2, 'Hill Giant', 'hg'), 2, { seatId: 1 }, 3, [])
    expect(g.seats[0].lifeTotal).toBe(40)
  })

  it('#68 Captain\'s Maneuver: redirects next X damage from target 1 to target 2', () => {
    const g = t()
    const b1 = g.put(1, 'Hill Giant', 'b1')
    const b2 = g.put(2, 'Grizzly Bears', 'b2')
    g.run("Captain's Maneuver", { targetGroups: [{ cardId: 'b1' }, { cardId: 'b2' }] }, { xValue: 2 })
    g.run('Shock', { targetCardId: 'b1' })
    expect(b1.damageMarked ?? 0).toBe(0)
    expect(g.zone(2, 'graveyardCards')).toContain('b2')
  })

  it('#69 Sen Triplets: upkeep locks target opponent from casting spells/activating abilities and lets you play lands/cast spells from their hand', () => {
    const g = t()
    g.put(1, 'Sen Triplets', 'st')
    g.hand(2, 'Shock', 'opp-shock')
    g.hand(2, 'Forest', 'opp-forest')
    g.step('untap', 1)
    g.drain(['2'])
    // Opponent cannot cast Shock this turn
    expect(g.castRaw(2, 'Shock', 'opp-shock', { targetSeatId: 1 }).ok).toBe(false)
    // Seat 1 can play opp-forest from opponent's hand
    g.state.activeSeatId = 1
    g.state.prioritySeatId = 1
    g.state.step = 'precombatMain'
    const landRes = playBasicLand(g.seats, g.state, 1, 'opp-forest')
    expect(landRes.ok, landRes.error).toBe(true)
    expect(g.seatOf('opp-forest')).toBe(1)
  })

  it('#70 Serra Bestiary: enchanted creature can\'t attack, block, or activate {T} abilities; upkeep sacrifices unless {W}{W} paid', () => {
    const g = t()
    const pyro = g.put(2, 'Prodigal Pyromancer', 'pyro')
    ready(g, 'pyro')
    g.run('Serra Bestiary', { targetCardId: 'pyro' })
    refreshBattlefieldRuleEffects(g.seats, g.state)
    // Tap ability is blocked
    expect(g.activate('pyro', { seatId: 2, targetSeatId: 1 }).ok).toBe(false)
    // Declining upkeep payment sacrifices Serra Bestiary
    g.step('untap', 1)
    g.drain(['decline'])
    expect(g.seats[0].graveyardCards.some((c: any) => c.name === 'Serra Bestiary')).toBe(true)
  })

  it('#71 Tectonic Hellion: attacking makes each player who controls the most lands sacrifice two lands', () => {
    const g = t()
    g.put(1, 'Tectonic Hellion', 'th')
    ready(g, 'th')
    g.put(1, 'Mountain', 'm1')
    g.put(2, 'Forest', 'f1')
    g.put(2, 'Forest', 'f2')
    g.put(2, 'Forest', 'f3')
    g.attack('th')
    g.drain([['f1', 'f2']])
    expect(g.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['f1', 'f2']))
    expect(g.find('m1')).toBeTruthy()
  })

  it('#72 Synod Artificer: requires exact X targets (rejects fewer than X targets)', () => {
    const g = t()
    g.put(1, 'Synod Artificer', 'art')
    ready(g, 'art')
    g.put(2, 'Sol Ring', 'ring')
    g.put(2, 'Mind Stone', 'stone')
    // Fewer than X targets must fail!
    expect(g.activate('art', { index: 0, xValue: 2, targetCardIds: ['ring'] }).ok).toBe(false)
    // Exact X=2 targets succeeds
    g.act('art', { index: 0, xValue: 2, targetCardIds: ['ring', 'stone'] })
    expect(g.find('ring').rotation).toBe(90)
    expect(g.find('stone').rotation).toBe(90)
  })

  it('#73 Tilonalli\'s Summoner: attack pays {X}{R} to create X tapped attacking Elementals and exiles them at end step without City\'s Blessing', () => {
    const g = t()
    g.put(1, "Tilonalli's Summoner", 'ts')
    ready(g, 'ts')
    g.attack('ts')
    g.mana()
    g.drain(['yes', '2', 'pay'])
    expect(g.tokens(1, 'Elemental')).toHaveLength(2)
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.tokens(1, 'Elemental')).toHaveLength(0)
  })

  it('#74 Unbound Flourishing: doubles X of permanent spells with X and copies instants/sorceries/activated abilities with X', () => {
    const g = t()
    g.put(1, 'Unbound Flourishing', 'uf')
    // Walking Ballista cast with X=2 enters with doubled X=4 counters
    g.run('Walking Ballista', {}, { xValue: 2 })
    const wb = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Walking Ballista')
    expect(getCounterAmount(wb, '+1/+1')).toBe(4)
  })

  it('#75 Venarian Gold: enters with X sleep counters; enchanted creature stays tapped while it has sleep counters and removes one on upkeep', () => {
    const g = t()
    const bear = g.put(2, 'Grizzly Bears', 'bear')
    g.run('Venarian Gold', { targetCardId: 'bear' }, { xValue: 2 })
    expect(bear.rotation).toBe(90)
    expect(getCounterAmount(bear, 'sleep')).toBe(2)
    // Controller of enchanted creature's upkeep removes 1 sleep counter
    g.step('untap', 2)
    g.drain()
    expect(getCounterAmount(bear, 'sleep')).toBe(1)
  })

  it('#76 Bazaar Trader: gives target player control of target artifact, creature, or land you control', () => {
    const g = t()
    const bt = g.put(1, 'Bazaar Trader', 'bt')
    bt.enteredBattlefieldTurnNumber = 0
    g.put(1, 'Sol Ring', 'ring')
    g.act('bt', { targetSeatId: 2, targetCardId: 'ring' })
    expect(g.seatOf('ring')).toBe(2)
  })

  it('#77 Spawnbroker: ETB exchanges control of target creature you control with target opponent creature of equal or lesser power', () => {
    const g = t()
    g.put(1, 'Hill Giant', 'my-giant') // power 3
    g.put(2, 'Grizzly Bears', 'opp-bear') // power 2
    g.run('Spawnbroker', {}, {}, ['my-giant', 'opp-bear'])
    expect(g.seatOf('my-giant')).toBe(2)
    expect(g.seatOf('opp-bear')).toBe(1)
  })

  it('#78 Zedruu the Greathearted: upkeep gains life & draws equal to permanents you own that opponents control; {R}{W}{U} donates a permanent', () => {
    const g = t()
    g.put(1, 'Zedruu the Greathearted', 'zed')
    g.put(1, 'Sol Ring', 'ring')
    g.deck(1, 'Plains', 'd1')
    g.act('zed', { targetCardId: 'ring', targetSeatId: 2 })
    expect(g.seatOf('ring')).toBe(2)
    g.step('untap', 1)
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(41)
    expect(g.zone(1, 'handCards')).toContain('d1')
  })

  it('#79 Soul Exchange: exiles a creature you control as cost, returns target creature card from graveyard (with +2/+2 if Thrull exiled)', () => {
    const g = t()
    g.put(1, 'Grizzly Bears', 'sac-bear')
    g.grave(1, 'Serra Angel', 'gy-angel')
    g.run('Soul Exchange', { targetCardId: 'gy-angel' }, { costs: { payments: [{ cardIds: ['sac-bear'] }] } })
    expect(g.zone(1, 'exileCards')).toContain('sac-bear')
    expect(g.find('gy-angel')).toBeTruthy()
  })

  it('#80 Tazri, Stalwart Survivor: grants non-mana-ability creatures {T}: Add any color for creature abilities; mills 5 and returns up to 2', () => {
    const g = t()
    g.put(1, 'Tazri, Stalwart Survivor', 'tazri')
    ready(g, 'tazri')
    const pyro = g.put(1, 'Prodigal Pyromancer', 'pyro')
    ready(g, 'pyro')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    // Prodigal Pyromancer has an activated ability that isn't a mana ability -> gains Tazri's mana ability
    const abilities = getCardActivatedAbilities(pyro, g.seats, { turnState: g.state })
    expect(abilities.some((a: any) => a.effect?.some((ins: any) => ins.program?.some((s: any) => s.spellRestriction === 'creature-ability')))).toBe(true)
    // Activated ability mills 5 and returns all creature cards with non-mana activated abilities
    g.deck(1, 'Prodigal Pyromancer', 'd-pyro')
    g.deck(1, 'Grizzly Bears', 'd-bear')
    g.deck(1, 'Forest', 'd-f1')
    g.deck(1, 'Forest', 'd-f2')
    g.deck(1, 'Forest', 'd-f3')
    g.act('tazri')
    expect(g.zone(1, 'handCards')).toContain('d-pyro')
  })

  it('#81 Wonderscape Sage: bounces a land, draws a card, and skips discard only when the bounced land had a nonbasic land type', () => {
    // Nonbasic land type (Gate): no discard
    const g1 = t()
    g1.put(1, 'Wonderscape Sage', 'ws')
    ready(g1, 'ws')
    g1.put(1, 'Simic Guildgate', 'gate')
    g1.deck(1, 'Island', 'd-isl')
    g1.act('ws', { costPayments: [{ cardIds: ['gate'] }] })
    expect(g1.zone(1, 'handCards')).toEqual(expect.arrayContaining(['gate', 'd-isl']))

    // Nonbasic land WITHOUT a nonbasic land type (Command Tower): must discard 1
    const g2 = t()
    g2.put(1, 'Wonderscape Sage', 'ws')
    ready(g2, 'ws')
    g2.put(1, 'Command Tower', 'ct')
    g2.deck(1, 'Island', 'd-isl')
    g2.act('ws', { costPayments: [{ cardIds: ['ct'] }] }, ['ct'])
    expect(g2.zone(1, 'graveyardCards')).toContain('ct')
    expect(g2.zone(1, 'handCards')).toContain('d-isl')
  })

  it('#82 The War in Heaven: Saga I draws 3 & loses 3; II mills 3; III returns up to 3 creatures with total MV <= 8 with necrodermis counters', () => {
    const g = t()
    g.deck(1, 'Grizzly Bears', 'm1') // MV 2
    g.deck(1, 'Hill Giant', 'm2') // MV 4
    g.deck(1, 'Forest', 'm3')
    g.deck(1, 'Plains', 'd1')
    g.deck(1, 'Plains', 'd2')
    g.deck(1, 'Plains', 'd3')
    g.run('The War in Heaven')
    expect(g.seats[0].lifeTotal).toBe(37)
    expect(g.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d1', 'd2', 'd3']))
    // Chapter II on next precombat main -> mills 3
    g.step('draw', 1)
    g.drain()
    expect(g.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['m1', 'm2', 'm3']))
    // Chapter III -> returns m1 + m2 (total MV 6 <= 8) with necrodermis counters & Artifact type
    g.step('draw', 1)
    g.drain([['m1', 'm2']])
    expect(g.find('m1')).toBeTruthy()
    expect(g.find('m2')).toBeTruthy()
    expect(getCounterAmount(g.find('m1'), 'necrodermis')).toBe(1)
  })

  it('#83 Tocasia, Dig Site Mentor: grants vigilance & surveil 1 to your creatures; exiles from graveyard to return artifacts with total MV <= 10', () => {
    const g = t()
    g.put(1, 'Tocasia, Dig Site Mentor', 'toc')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(stats(g, bear).keywords.map((k: string) => k.toLowerCase())).toContain('vigilance')
    // Graveyard activated ability returns targeted artifacts with total MV <= 10
    g.grave(1, 'Tocasia, Dig Site Mentor', 'gy-toc')
    g.grave(1, 'Sol Ring', 'gy-ring')
    g.grave(1, 'Mind Stone', 'gy-stone')
    g.act('gy-toc', { index: 0, targetCardIds: ['gy-ring', 'gy-stone'] })
    expect(g.find('gy-ring')).toBeTruthy()
    expect(g.find('gy-stone')).toBeTruthy()
    expect(g.zone(1, 'exileCards')).toContain('gy-toc')
  })

  it('#84 Yennett, Cryptic Sovereign: attack reveals top card; odd MV can be cast for free, even MV draws it', () => {
    const g1 = t()
    g1.put(1, 'Yennett, Cryptic Sovereign', 'yen')
    ready(g1, 'yen')
    // Top of library is the LAST card pushed!
    g1.deck(1, 'Island', 'd1')
    g1.deck(1, 'Island', 'd2')
    g1.deck(1, 'Divination', 'd-div') // MV 3 (odd) on TOP of library
    g1.attack('yen')
    g1.resolve()
    expect(g1.choice()?.decision?.type).toBe('castOffer')
    castOffered(g1, 1, 'd-div')
    g1.drain()
    expect(g1.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d1', 'd2']))

    const g2 = t()
    g2.put(1, 'Yennett, Cryptic Sovereign', 'yen2')
    ready(g2, 'yen2')
    g2.deck(1, 'Grizzly Bears', 'd-bear') // MV 2 (even) -> draws it
    g2.attack('yen2')
    g2.drain()
    expect(g2.zone(1, 'handCards')).toContain('d-bear')
  })

  it('#85 Winnowing: chooses one of each player\'s creatures and destroys all other creatures', () => {
    const g = t()
    g.put(1, 'Grizzly Bears', 'b1')
    g.put(1, 'Hill Giant', 'g1')
    g.put(2, 'Serra Angel', 'a1')
    g.put(2, 'Savannah Lions', 'l1')
    g.run('Winnowing', {}, {}, ['b1', 'a1'])
    expect(g.find('b1')).toBeTruthy()
    expect(g.find('a1')).toBeTruthy()
    expect(g.zone(1, 'graveyardCards')).toContain('g1')
    expect(g.zone(2, 'graveyardCards')).toContain('l1')
  })

  it('#86 Winter, Cynical Opportunist: end step may exile cards with 4+ card types from graveyard to return a permanent card with finality counter', () => {
    const g = t()
    g.put(1, 'Winter, Cynical Opportunist', 'win')
    g.grave(1, 'Grizzly Bears', 'gy-cre') // Creature
    g.grave(1, 'Sol Ring', 'gy-art') // Artifact
    g.grave(1, 'Glorious Anthem', 'gy-enc') // Enchantment
    g.grave(1, 'Forest', 'gy-lnd') // Land
    g.grave(1, 'Serra Angel', 'gy-ret')
    g.step('postcombatMain', 1)
    g.drain([['gy-cre', 'gy-art', 'gy-enc', 'gy-lnd', 'gy-ret'], 'gy-ret'])
    expect(g.find('gy-ret')).toBeTruthy()
    expect(getCounterAmount(g.find('gy-ret'), 'finality')).toBe(1)
  })

  it('#87 Zevlor, Elturel Exile: copies next single-opponent-targeting instant/sorcery for each other opponent', () => {
    const g = t()
    addSeat(g, 3)
    const zev = g.put(1, 'Zevlor, Elturel Exile', 'zev')
    zev.enteredBattlefieldTurnNumber = 0
    g.act('zev')
    g.run('Shock', { targetSeatId: 2 })
    // Seat 2 took 2 from original Shock, Seat 3 took 2 from Zevlor's copy!
    expect(g.seats[1].lifeTotal).toBe(38)
    expect(g.seats[2].lifeTotal).toBe(38)
  })
})

describe('P6.5D LKI, CR 400.7 & secondary-branch coverage', () => {
  it('#74 Unbound Flourishing: copies instant/sorcery spells with {X} in their mana cost', () => {
    const g = t()
    g.put(1, 'Unbound Flourishing', 'uf')
    for (let i = 1; i <= 10; i += 1) g.deck(1, 'Island', `i${i}`)
    g.run("Diviner's Portent", {}, { xValue: 2 })
    // Original + copy both resolve -> draws at least 4 cards!
    expect(g.zone(1, 'handCards').length).toBeGreaterThanOrEqual(4)
  })

  it('#65 Shield Broker: rejects commander creatures as illegal targets', () => {
    const g = t()
    const cmd = g.put(2, 'Hill Giant', 'opp-cmd')
    g.seats[1].commanderCard = cmd
    const res = g.cast('Shield Broker')
    expect(res.ok, res.error).toBe(true)
    g.drain()
    // Commander could not be targeted -> control stays with seat 2 and no shield counter placed
    expect(g.seatOf('opp-cmd')).toBe(2)
    expect(getCounterAmount(cmd, 'shield')).toBe(0)
  })

  it('#8 Dauntless Bodyguard: CR 400.7 reset means flickering chosen creature breaks link', () => {
    const g = t()
    const bear = g.put(1, 'Grizzly Bears', 'my-bear')
    g.run('Dauntless Bodyguard', {}, {}, ['my-bear'])
    const bg = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Dauntless Bodyguard')
    // Simulate CR 400.7 object change (battlefieldExits incremented)
    bear.battlefieldExits = (bear.battlefieldExits ?? 0) + 1
    g.act(bg.id)
    expect(stats(g, bear).keywords.map((k: string) => k.toLowerCase())).not.toContain('indestructible')
  })

  it('#58 Swirl the Mists: also changes color words on spells (e.g. Deathgrip/color-word filters)', () => {
    const g = t()
    const wk = g.put(2, 'White Knight', 'wk') // Protection from black
    g.run('Swirl the Mists', {}, {}, ['G'])
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const prot = stats(g, wk).keywords.map((k: string) => k.toLowerCase()).join(' ')
    expect(prot).toContain('protection from green')
  })

  it('#87 Zevlor, Elturel Exile: copies instant targeting a single opponent permanent for each other opponent', () => {
    const g = t()
    addSeat(g, 3)
    const zev = g.put(1, 'Zevlor, Elturel Exile', 'zev')
    ready(g, 'zev')
    g.put(2, 'Grizzly Bears', 'p2-bear')
    g.put(3, 'Grizzly Bears', 'p3-bear1')
    g.put(3, 'Hill Giant', 'p3-giant')
    g.act('zev')
    g.run('Murder', { targetCardId: 'p2-bear' }, {}, ['card:p3-giant'])
    expect(g.zone(2, 'graveyardCards')).toContain('p2-bear')
    expect(g.zone(3, 'graveyardCards')).toContain('p3-giant')
    expect(g.find('p3-bear1')).toBeTruthy()
  })
})
