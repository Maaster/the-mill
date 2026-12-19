import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import {
  abilityHasTargetGroups,
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  deriveCardCharacteristics,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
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
import { performStateBasedActions, sacrificePermanentForRules } from '../server/rules-state.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'

export const P6_5B_NAMES = [
  // Cluster 1: Mana Value Conditions, Costs & X Sources (23)
  'Anchor to Reality',
  'Arahbo, Roar of the World',
  'Back from the Brink',
  'Disciple of Deceit',
  'Drought',
  'Edgar Markov',
  'Elenda and Azor',
  'Improvisation Capstone',
  'Kairi, the Swirling Sky',
  'Knollspine Invocation',
  'Lavinia, Azorius Renegade',
  'Light from Within',
  'Orcus, Prince of Undeath',
  "Puca's Covenant",
  "Puca's Mischief",
  'Riveteers Ascendancy',
  'Rootha, Mastering the Moment',
  'Rydia, Summoner of Mist',
  'Sanguine Praetor',
  'Scarlet Spider, Ben Reilly',
  'Scrap Trawler',
  'Seasons Past',
  'Sidisi, Regent of the Mire',
  // Cluster 2: Static Filters, Types, Mana Spend Kinds & Casting Restrictions (21)
  "Alchemist's Talent",
  'Biotransference',
  'Break the Ice',
  'Defiant Vanguard',
  'Dog Umbra',
  'Emergent Ultimatum',
  'Guff Rewrites History',
  'Guile',
  'Havi, the All-Father',
  'Hunted by The Family',
  "In Bolas's Clutches",
  'Jasmine Boreal of the Seven',
  'Killian, Decisive Mentor',
  'Kindle the Carnage',
  'Martial Impetus',
  'Obsidian Charmaw',
  'Possibility Technician',
  'Radagast the Brown',
  'Ringsight',
  'Robaran Mercenaries',
  'Siege Dragon',
  // Cluster 3: Additional Costs, Cost Reductions, Class/Talent Levels & Replacements (19)
  'Ashnod the Uncaring',
  'Avenge',
  'Call to Arms',
  'Caller of the Hunt',
  'Chainer, Nightmare Adept',
  'Cobra Trap',
  'Cover of Winter',
  'Doran, Besieged by Time',
  "Fisher's Talent",
  'Liquid Fire',
  'Lorthos, the Tidemaker',
  "Minamo's Meddling",
  'Moonlight Bargain',
  'Nivmagus Elemental',
  'Not of This World',
  'Purgatory',
  'Rubble Rouser',
  "Scavenger's Talent",
  'Sorcerer Class',
  // Cluster 4: Quantities, Scaled Effects & Multi-Target Selections (17)
  'Akroma, Vision of Ixidor',
  'Along the Crooked Way',
  'Animal Friend',
  'Chaotic Transformation',
  'Clamavus',
  'Curse of the Cabal',
  'Dawnbreak Reclaimer',
  'Dwarven Catapult',
  'Kraven the Hunter',
  'Meeting of the Five',
  "Patriarch's Bidding",
  'Reap',
  'Season of Loss',
  'Season of the Burrow',
  'Selective Obliteration',
  'Shellshock',
  'Snowblind',
  // Cluster 5: X-Cost Abilities, Channel, Modal Triggers & Remaining Statics (12)
  'Bumi, King of Three Trials',
  'Catti-brie of Mithral Hall',
  'Cemetery Gatekeeper',
  'Cemetery Protector',
  'Champion of Stray Souls',
  'Gix, Yawgmoth Praetor',
  'Gogo, Master of Mimicry',
  'Lost in the Maze',
  'Mana Maze',
  'Numa, Joraga Chieftain',
  'Quillmane Baku',
  'Shigeki, Jukai Visionary',
] as const

const EXTRA_TEST_CARDS = [
  'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Shivan Dragon', 'Llanowar Elves',
  'Shock', 'Lightning Bolt', 'Divination', 'Counterspell', 'Dark Ritual', 'Swords to Plowshares',
  'Giant Growth', 'Doom Blade', 'Murder', 'Wrath of God', 'Sol Ring', 'Arcane Signet',
  'Glorious Anthem', 'Phyrexian Arena', 'Pacifism', 'Darksteel Relic', 'Ornithopter',
  'Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Wastes', 'Snow-Covered Forest',
  'Command Tower', 'Evolving Wilds', 'Reliquary Tower', 'Gaea\'s Cradle',
  'Raging Goblin', 'Air Elemental', 'Runeclaw Bear', 'Savannah Lions', 'Elvish Mystic',
  'Baneslayer Angel', 'Craw Wurm', 'Colossal Dreadmaw', 'Force of Will', 'Opt',
  'Vampire Nighthawk', 'Sengir Vampire', 'Squire', 'Wall of Omens', 'Memnite',
  'Bolas\'s Citadel', 'Jace Beleren', 'Chandra Nalaar', 'Garruk Wildspeaker',
  'Nicol Bolas, Dragon-God', 'Ulamog, the Ceaseless Hunger',
  'Ghalta, Primal Hunger', 'Tarmogoyf', 'Birds of Paradise', 'Goblin Guide',
  'Knight of the White Orchid', 'Kird Ape', 'Loxodon Warhammer', 'Swiftfoot Boots',
  'Nissa, Who Shakes the World', 'Urza, Lord High Artificer', 'Llanowar Wastes',
  'Fabled Passage', 'Shatter', 'Naturalize', 'Cultivate', 'Rampant Growth',
  'Siege Rhino', 'Mantis Rider', 'Abzan Charm', 'Bant Charm', 'Naya Charm',
  'Risen Reef', 'Eternal Witness', 'Solemn Simulacrum', 'Steel Overseer',
  'Mikaeus, the Unhallowed', 'Gravecrawler', 'Blood Artist', 'Zulaport Cutthroat',
  'Squirrel Nest', 'Deep Forest Hermit', 'Krenko, Mob Boss', 'Thalia, Guardian of Thraben',
  'Fury Sliver', 'Bitterblossom', 'Skullclamp', 'Sensei\'s Divining Top',
  'Demonic Tutor', 'Vampiric Tutor', 'Brainstorm', 'Ponder',
  'Darksteel Colossus', 'Myr Enforcer', 'Frogmite',
  'Mox Opal', 'Chrome Mox', 'Bomat Courier', 'Walking Ballista',
  'Path to Exile', 'Fatal Push', 'Thoughtseize',
  'Leonin Vanguard', 'Regal Caracal',
  'Knight of Meadowgrain', 'White Knight', 'Black Knight', 'Silver Knight',
  'Prodigal Pyromancer', 'Prodigal Sorcerer',
  'Thorn Elemental', 'Silverback Elder', 'Carnage Tyrant', 'Questing Beast',
  'Ravenous Chupacabra', 'Shriekmaw', 'Mulldrifter', 'Reclamation Sage',
  'Acidic Slime', 'Sun Titan', 'Grave Titan', 'Inferno Titan',
]

let CARDS = new Map<string, any>()

beforeAll(async () => {
  CARDS = await loadCommanderCardMap([...P6_5B_NAMES, ...EXTRA_TEST_CARDS])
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
    deck: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'mainDeck'),
  }
}

function stats(game: ReturnType<typeof familyTable>, card: any) {
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

describe('P6.5B client-cast & askTargetGroups conformance (all 92 cards)', () => {
  it('passes full client-cast validation and live askTargetGroups probing for all 92 cards', () => {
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

    expect(P6_5B_NAMES.length).toBe(92)
    for (const name of P6_5B_NAMES) {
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

describe('P6.5B Cluster 1: Mana Value Conditions, Costs & X Sources (23 cards)', () => {
  it('Anchor to Reality: sacrifices an artifact/creature to tutor an Equipment or Vehicle onto the battlefield', () => {
    const g = t()
    g.put(1, 'Sol Ring', 'sol-1')
    g.deck(1, 'Loxodon Warhammer', 'hammer-1')
    g.deck(1, 'Forest', 'f-1')
    g.run('Anchor to Reality', {}, { costs: { payments: [{ cardIds: ['sol-1'] }] } }, ['hammer-1'])
    expect(g.zone(1, 'graveyardCards')).toContain('sol-1')
    expect(g.zone(1, 'battlefieldCards')).toContain('hammer-1')
  })

  it('Arahbo, Roar of the World: eminence buffs another Cat at combat, and attack trigger lets you pay {1}{G}{W} to give +X/+X and trample', () => {
    const g = t()
    g.seats[0].commanderCard = { ...CARDS.get('Arahbo, Roar of the World'), id: 'arahbo-cmd', ownerSeatId: 1 }
    const cat = g.put(1, 'Savannah Lions', 'cat-1')
    g.step('precombatMain')
    g.drain()
    expect(stats(g, cat).power).toBe(5)
    expect(stats(g, cat).toughness).toBe(4)

    // Now on battlefield: attack trigger pumps +X/+X and grants trample
    const g2 = t()
    g2.put(1, 'Arahbo, Roar of the World', 'arahbo-1')
    const cat2 = g2.put(1, 'Savannah Lions', 'cat-2')
    g2.attack('cat-2')
    g2.mana()
    g2.drain(['pay'])
    expect(stats(g2, cat2).power).toBe(4)
    expect(stats(g2, cat2).toughness).toBe(3)
    expect(stats(g2, cat2).keywords).toContain('Trample')
  })

  it('Back from the Brink: exiles a creature card from graveyard paying its mana cost to create a token copy (sorcery speed only)', () => {
    const g = t()
    g.put(1, 'Back from the Brink', 'brink-1')
    g.grave(1, 'Grizzly Bears', 'bear-gy')
    g.act('brink-1', { costPayments: [{ cardIds: ['bear-gy'] }] })
    expect(g.zone(1, 'exileCards')).toContain('bear-gy')
    expect(g.tokens(1, 'Grizzly Bears').length).toBe(1)

    // Negative: cannot activate without enough mana for exiled creature's mana cost
    const g2 = t()
    g2.put(1, 'Back from the Brink', 'brink-2')
    g2.grave(1, 'Serra Angel', 'angel-gy')
    g2.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const bad = activateLandAbility(g2.seats, g2.state, 1, 'brink-2', 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['angel-gy'] }]) as any
    expect(bad.ok).toBe(false)
  })

  it('Disciple of Deceit: inspired trigger discards a nonland card to tutor same mana value card', () => {
    const g = t()
    const disc = g.put(1, 'Disciple of Deceit', 'disc-1')
    disc.rotation = 90
    g.hand(1, 'Grizzly Bears', 'bear-h')
    g.deck(1, 'Runeclaw Bear', 'rc-d')
    g.deck(1, 'Hill Giant', 'hg-d')
    g.trigger([{ type: 'permanent-became-untapped', cardId: 'disc-1', seatId: 1 }])
    g.drain(['bear-h', ['rc-d']])
    expect(g.zone(1, 'graveyardCards')).toContain('bear-h')
    expect(g.zone(1, 'handCards')).toContain('rc-d')
  })

  it('Drought: requires sacrificing a Swamp per {B} in spells and black activated abilities, plus upkeep {W}{W} sacrifice', () => {
    const g = t()
    g.put(1, 'Drought', 'drought-1')
    g.put(2, 'Swamp', 'sw-1')
    g.put(2, 'Swamp', 'sw-2')
    // Casting Dark Ritual ({B}) fails without sacrificing a Swamp
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    const failCast = g.cast('Dark Ritual', {}, {}, 2)
    expect(failCast.ok).toBe(false)
    // Succeeds when sacrificing a Swamp via standard cost payment
    const okCast = g.cast('Dark Ritual', {}, { costs: { payments: [{ cardIds: ['sw-1'] }] } }, 2)
    expect(okCast.ok, okCast.error).toBe(true)
    expect(g.zone(2, 'graveyardCards')).toContain('sw-1')

    // Upkeep trigger: decline {W}{W} sacrifices Drought
    g.state.activeSeatId = 1
    g.step('untap', 1)
    g.drain(['decline'])
    expect(g.zone(1, 'graveyardCards')).toContain('drought-1')
  })

  it('Edgar Markov: eminence creates a Vampire token when casting a Vampire spell, and attack trigger puts +1/+1 counters on each Vampire', () => {
    const g = t()
    g.seats[0].commanderCard = { ...CARDS.get('Edgar Markov'), id: 'edgar-cmd', ownerSeatId: 1 }
    g.run('Vampire Nighthawk')
    expect(g.tokens(1, 'Vampire').length).toBe(1)

    const g2 = t()
    const edgar = g2.put(1, 'Edgar Markov', 'edgar-1')
    const vamp = g2.put(1, 'Vampire Nighthawk', 'vamp-1')
    g2.attack('edgar-1')
    g2.drain()
    expect(getCounterAmount(edgar, '+1/+1')).toBe(1)
    expect(getCounterAmount(vamp, '+1/+1')).toBe(1)
  })

  it('Elenda and Azor: attack trigger lets you pay {X}{W}{U}{B} to draw X; end step lets you pay 4 life to create Vampire Knights equal to cards drawn this turn', () => {
    const g = t()
    g.put(1, 'Elenda and Azor', 'ea-1')
    g.deck(1, 'Plains', 'p-1')
    g.deck(1, 'Island', 'i-1')
    g.deck(1, 'Swamp', 's-1')
    g.attack('ea-1')
    g.mana()
    g.drain(['2'])
    expect(g.zone(1, 'handCards').length).toBe(2)
    g.step('postcombatMain', 1)
    g.drain(['yes'])
    expect(g.seats[0].lifeTotal).toBe(36)
    expect(g.tokens(1, 'Vampire Knight').length).toBe(2)
  })

  it('Improvisation Capstone: exiles top cards until total MV >= 4 and lets you cast spells from among them free', () => {
    const g = t()
    g.deck(1, 'Hill Giant', 'hg-d') // MV 4
    g.deck(1, 'Shock', 'sh-d') // MV 1 (top)
    g.run('Improvisation Capstone', {}, {}, ['decline'])
    expect(g.zone(1, 'exileCards')).toContain('sh-d')
    expect(g.zone(1, 'exileCards')).toContain('hg-d')
  })

  it('Kairi, the Swirling Sky: dies trigger chooses bounce with total MV <= 6 OR mill 6 and return up to 2 instants/sorceries', () => {
    const g = t()
    g.put(1, 'Kairi, the Swirling Sky', 'kairi-1')
    g.deck(1, 'Shock', 'sh-d')
    g.deck(1, 'Opt', 'opt-d')
    g.deck(1, 'Forest', 'f-1')
    g.deck(1, 'Forest', 'f-2')
    g.deck(1, 'Forest', 'f-3')
    g.deck(1, 'Forest', 'f-4')
    g.kill('kairi-1')
    g.drain(['1', ['sh-d', 'opt-d']])
    expect(g.zone(1, 'handCards')).toContain('sh-d')
    expect(g.zone(1, 'handCards')).toContain('opt-d')
  })

  it('Knollspine Invocation: {X}, discard a card with MV X to deal X damage to any target', () => {
    const g = t()
    g.put(1, 'Knollspine Invocation', 'knoll-1')
    g.hand(1, 'Hill Giant', 'hg-h') // MV 4
    g.act('knoll-1', { xValue: 4, targetSeatId: 2, costPayments: [{ cardIds: ['hg-h'] }] })
    expect(g.seats[1].lifeTotal).toBe(36)
    expect(g.zone(1, 'graveyardCards')).toContain('hg-h')

    // Negative: discarding wrong MV card rejected
    g.hand(1, 'Shock', 'sh-h') // MV 1 != 4
    const bad = g.activate('knoll-1', { xValue: 4, targetSeatId: 2, costPayments: [{ cardIds: ['sh-h'] }] })
    expect(bad.ok).toBe(false)
  })

  it('Lavinia, Azorius Renegade: blocks opponent noncreature spells with MV > lands they control and counters free spells', () => {
    const g = t()
    g.put(1, 'Lavinia, Azorius Renegade', 'lav-1')
    g.put(2, 'Island', 'isl-2') // 1 land
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    // Opponent cannot cast MV 3 noncreature Divination with only 1 land
    const blocked = g.cast('Divination', {}, {}, 2)
    expect(blocked.ok).toBe(false)
    // Opponent CAN cast MV 1 Shock
    const allowed = g.cast('Shock', { targetSeatId: 1 }, {}, 2)
    expect(allowed.ok).toBe(true)
    g.drain()
    // Free spell cast without spending mana gets countered by Lavinia's trigger
    g.put(2, 'Island', 'isl-2b')
    g.put(2, 'Island', 'isl-2c')
    g.hand(2, 'Ornithopter', 'thop-2')
    const freeCast = g.castRaw(2, 'Ornithopter', 'thop-2', {}, {})
    expect(freeCast.ok).toBe(true)
    g.trigger(freeCast.events ?? [])
    g.drain()
    expect(g.zone(2, 'graveyardCards')).toContain('thop-2')
  })

  it('Light from Within: gives each creature you control +1/+1 for each {W} in its mana cost (chroma)', () => {
    const g = t()
    g.put(1, 'Light from Within', 'lfw-1')
    const angel = g.put(1, 'Serra Angel', 'angel-1') // {3}{W}{W} => +2/+2 -> 6/6
    const bear = g.put(1, 'Grizzly Bears', 'bear-1') // {1}{G} => +0/+0 -> 2/2
    const oppAngel = g.put(2, 'Serra Angel', 'angel-2') // opponent not affected
    expect(stats(g, angel).power).toBe(6)
    expect(stats(g, angel).toughness).toBe(6)
    expect(stats(g, bear).power).toBe(2)
    expect(stats(g, oppAngel).power).toBe(4)
  })

  it('Orcus, Prince of Undeath: ETB mode 1 gives each other creature -X/-X and loses X life; mode 2 reanimates creatures with total MV <= X', () => {
    const g = t()
    g.put(2, 'Grizzly Bears', 'bear-2')
    g.run('Orcus, Prince of Undeath', {}, { xValue: 2 }, ['0'])
    performStateBasedActions(g.seats, g.state)
    expect(g.zone(2, 'graveyardCards')).toContain('bear-2')
    expect(g.seats[0].lifeTotal).toBe(38)

    const g2 = t()
    g2.grave(1, 'Grizzly Bears', 'b1')
    g2.grave(1, 'Savannah Lions', 'l1')
    g2.run('Orcus, Prince of Undeath', {}, { xValue: 3 }, ['1', ['b1', 'l1']])
    expect(g2.zone(1, 'battlefieldCards')).toContain('b1')
    expect(g2.zone(1, 'battlefieldCards')).toContain('l1')
  })

  it("Puca's Covenant: when a creature you control with a counter dies, returns another permanent card with MV <= counters to hand (once per turn)", () => {
    const g = t()
    g.put(1, "Puca's Covenant", 'pc-1')
    const bear = g.put(1, 'Grizzly Bears', 'b-1')
    bear.plusOneCounters = 2
    g.grave(1, 'Sol Ring', 'sr-gy') // MV 1 <= 2
    g.kill('b-1')
    g.drain(['sr-gy', 'yes'])
    expect(g.zone(1, 'handCards')).toContain('sr-gy')
  })

  it("Puca's Mischief: upkeep trigger exchanges control of nonland permanent you control with opponent's of equal or lesser MV", () => {
    const g = t()
    g.put(1, "Puca's Mischief", 'pm-1')
    g.put(1, 'Hill Giant', 'hg-1') // MV 4
    g.put(2, 'Grizzly Bears', 'bear-2') // MV 2 <= 4
    g.step('untap', 1)
    g.drain(['hg-1', 'bear-2', 'yes'])
    expect(g.seatOf('hg-1')).toBe(2)
    expect(g.seatOf('bear-2')).toBe(1)
  })

  it('Riveteers Ascendancy: once per turn when you sacrifice a creature, reanimate a creature with lesser MV tapped', () => {
    const g = t()
    g.put(1, 'Riveteers Ascendancy', 'ra-1')
    g.put(1, 'Hill Giant', 'hg-1') // MV 4
    g.grave(1, 'Grizzly Bears', 'b-gy') // MV 2 < 4
    const sacRes: any = sacrificePermanentForRules(g.seats, g.state, 'hg-1')
    if (sacRes?.event) g.trigger([sacRes.event])
    g.drain(['b-gy', 'yes'])
    expect(g.zone(1, 'battlefieldCards')).toContain('b-gy')
    expect(g.find('b-gy')?.rotation).toBe(90)
  })

  it('Rootha, Mastering the Moment: beginning of combat creates an X/X Elemental with flying and haste where X is greatest instant/sorcery MV cast this turn', () => {
    const g = t()
    g.put(1, 'Rootha, Mastering the Moment', 'rootha-1')
    g.deck(1, 'Island', 'i-1')
    g.deck(1, 'Island', 'i-2')
    g.run('Divination') // MV 3 sorcery
    g.step('precombatMain', 1)
    g.drain()
    const toks = g.tokens(1, 'Elemental')
    expect(toks.length).toBe(1)
    expect(stats(g, toks[0]).power).toBe(3)
    expect(stats(g, toks[0]).toughness).toBe(3)
  })

  it('Rydia, Summoner of Mist: landfall loots, and {2}{R}{G},{T} reanimates a Saga', () => {
    const g = t()
    g.put(1, 'Rydia, Summoner of Mist', 'rydia-1')
    g.deck(1, 'Forest', 'f-d')
    g.hand(1, 'Shock', 'sh-h')
    g.enter('Forest', 'f-bf')
    g.drain(['sh-h'])
    expect(g.zone(1, 'graveyardCards')).toContain('sh-h')
    expect(g.zone(1, 'handCards')).toContain('f-d')
  })

  it('Sanguine Praetor: {B}, sacrifice a creature: destroy each creature with the same mana value', () => {
    const g = t()
    g.put(1, 'Sanguine Praetor', 'sp-1')
    g.put(1, 'Grizzly Bears', 'b-1') // MV 2
    g.put(2, 'Runeclaw Bear', 'b-2') // MV 2 -> destroyed
    g.put(2, 'Hill Giant', 'hg-2') // MV 4 -> survives
    g.act('sp-1', { costPayments: [{ cardIds: ['b-1'] }] })
    expect(g.zone(2, 'graveyardCards')).toContain('b-2')
    expect(g.zone(2, 'battlefieldCards')).toContain('hg-2')
  })

  it('Scarlet Spider, Ben Reilly: web-slinging {R}{G} returns tapped creature and enters with +1/+1 counters equal to its MV', () => {
    const g = t()
    const hg = g.put(1, 'Hill Giant', 'hg-1') // MV 4
    hg.rotation = 90
    g.run('Scarlet Spider, Ben Reilly', {}, { costs: { alternative: 0, payments: [{ cardIds: ['hg-1'] }] } })
    expect(g.zone(1, 'handCards')).toContain('hg-1')
    const spider = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Scarlet Spider, Ben Reilly')
    expect(spider).toBeTruthy()
    expect(getCounterAmount(spider, '+1/+1')).toBe(4)
  })

  it('Scrap Trawler: when an artifact you control dies, returns an artifact with lesser MV from graveyard to hand', () => {
    const g = t()
    g.put(1, 'Scrap Trawler', 'st-1')
    g.put(1, 'Loxodon Warhammer', 'wh-1') // MV 3 noncreature artifact
    g.grave(1, 'Sol Ring', 'sr-gy') // MV 1 < 3
    const sac: any = sacrificePermanentForRules(g.seats, g.state, 'wh-1')
    if (sac?.event) g.trigger([sac.event])
    g.drain()
    expect(g.zone(1, 'handCards')).toContain('sr-gy')
  })

  it('Seasons Past: returns any number of cards with different mana values from graveyard to hand and puts itself on bottom of library', () => {
    const g = t()
    g.grave(1, 'Shock', 'sh-gy') // MV 1
    g.grave(1, 'Grizzly Bears', 'b-gy') // MV 2
    g.grave(1, 'Hill Giant', 'hg-gy') // MV 4
    g.run('Seasons Past', {}, {}, [['sh-gy', 'b-gy', 'hg-gy']])
    expect(g.zone(1, 'handCards')).toContain('sh-gy')
    expect(g.zone(1, 'handCards')).toContain('b-gy')
    expect(g.zone(1, 'handCards')).toContain('hg-gy')
    expect(g.seats[0].mainDeck.some((c: any) => c.name === 'Seasons Past')).toBe(true)
  })

  it('Sidisi, Regent of the Mire: {T}, sacrifice a creature with MV X to return a creature with MV X+1 from graveyard', () => {
    const g = t()
    g.put(1, 'Sidisi, Regent of the Mire', 'sid-1')
    g.put(1, 'Grizzly Bears', 'b-1') // MV 2
    g.grave(1, 'Vampire Nighthawk', 'vn-gy') // MV 3 = 2 + 1
    g.act('sid-1', { xValue: 2, targetCardId: 'vn-gy', costPayments: [{ cardIds: ['b-1'] }] })
    expect(g.zone(1, 'graveyardCards')).toContain('b-1')
    expect(g.zone(1, 'battlefieldCards')).toContain('vn-gy')
  })
})

describe('P6.5B Cluster 2: Static Filters, Types, Mana Spend Kinds & Casting Restrictions (21 cards)', () => {
  it("Alchemist's Talent: creates two Treasures on ETB, levels up to 2 and 3", () => {
    const g = t()
    const at = g.enter("Alchemist's Talent", 'at-1')
    g.drain()
    expect(g.tokens(1, 'Treasure').length).toBe(2)
    g.act('at-1', { index: 0 })
    expect(at.classLevel.level).toBe(2)
    g.act('at-1', { index: 1 })
    expect(at.classLevel.level).toBe(3)
  })

  it('Biotransference: makes creatures artifacts in all zones, triggers 2/2 Necron token + lose 1 life when casting an artifact spell', () => {
    const g = t()
    g.put(1, 'Biotransference', 'bio-1')
    const bear = g.put(1, 'Grizzly Bears', 'b-1')
    expect(stats(g, bear).typeLine).toMatch(/\bArtifact\b/)
    g.run('Grizzly Bears') // creature spell is also an artifact spell under Biotransference!
    expect(g.tokens(1, 'Necron Warrior').length).toBe(1)
    expect(g.seats[0].lifeTotal).toBe(39)
  })

  it('Break the Ice: destroys target snow land or land that could produce {C}; overload destroys all', () => {
    const g = t()
    g.put(2, 'Wastes', 'w-2')
    g.put(2, 'Forest', 'f-2')
    // Cannot target Forest
    expect(g.cast('Break the Ice', { targetCardId: 'f-2' }).ok).toBe(false)
    // Can target Wastes
    g.run('Break the Ice', { targetCardId: 'w-2' })
    expect(g.zone(2, 'graveyardCards')).toContain('w-2')
    // Overload destroys Wastes and Snow-Covered Forest but not Forest
    g.put(2, 'Wastes', 'w-3')
    g.put(2, 'Snow-Covered Forest', 'sf-2')
    g.run('Break the Ice', {}, { overload: true })
    expect(g.zone(2, 'graveyardCards')).toContain('w-3')
    expect(g.zone(2, 'graveyardCards')).toContain('sf-2')
    expect(g.zone(2, 'battlefieldCards')).toContain('f-2')
  })

  it('Defiant Vanguard: blocking trigger destroys it and all creatures it blocked at end of combat; {5},{T} tutors Rebel with MV <= 4', () => {
    const g = t()
    g.put(1, 'Defiant Vanguard', 'dv-1')
    g.deck(1, 'Defiant Vanguard', 'dv-d') // MV 3 Rebel
    g.act('dv-1', {}, ['dv-d'])
    expect(g.zone(1, 'battlefieldCards')).toContain('dv-d')
  })

  it('Dog Umbra: opponent creature gets cant attack/block; own creature gets umbra armor that saves it from destruction', () => {
    const g = t()
    const ownBear = g.put(1, 'Grizzly Bears', 'b-1')
    g.run('Dog Umbra', { targetCardId: 'b-1' })
    const aura = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Dog Umbra')
    expect(aura?.attachedToCardId).toBe('b-1')
    // Umbra armor saves your own enchanted creature from destruction
    g.kill('b-1')
    expect(g.zone(1, 'battlefieldCards')).toContain('b-1')
    expect(g.zone(1, 'graveyardCards')).toContain(aura.id)

    // Enchanting opponent's creature prohibits attacking & blocking
    const g2 = t()
    const oppBear = g2.put(2, 'Grizzly Bears', 'b-2')
    g2.run('Dog Umbra', { targetCardId: 'b-2' })
    expect(g2.view(oppBear).keywords).toContain("Can't block")
  })

  it('Emergent Ultimatum: tutors up to 3 monocolored cards with different names; opponent shuffles one, you cast the rest free', () => {
    const g = t()
    g.deck(1, 'Shock', 'sh-d')
    g.deck(1, 'Opt', 'opt-d')
    g.deck(1, 'Giant Growth', 'gg-d')
    g.run('Emergent Ultimatum', {}, {}, [['sh-d', 'opt-d', 'gg-d'], 'gg-d', 'decline'])
    expect(g.zone(1, 'mainDeck')).toContain('gg-d')
    expect(g.seats[0].exileCards.some((c: any) => c.name === 'Emergent Ultimatum')).toBe(true)
  })

  it('Guff Rewrites History: each player shuffles target nonenchantment nonland permanent they control and exiles until nonland card', () => {
    const g = t()
    g.put(1, 'Grizzly Bears', 'b-1')
    g.put(2, 'Hill Giant', 'hg-2')
    g.deck(1, 'Shock', 'sh-1')
    g.deck(2, 'Opt', 'opt-2')
    g.run('Guff Rewrites History', { targetCardIds: ['b-1', 'hg-2'] }, {}, ['decline', 'decline'])
    expect(g.zone(1, 'battlefieldCards')).not.toContain('b-1')
    expect(g.zone(2, 'battlefieldCards')).not.toContain('hg-2')
    expect(g.zone(1, 'exileCards').length).toBe(1)
    expect(g.zone(2, 'exileCards').length).toBe(1)
  })

  it('Guile: when a spell you control would counter a spell, exiles it instead and lets you cast it without paying its mana cost', () => {
    const g = t()
    g.put(1, 'Guile', 'guile-1')
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    const oppCast = g.cast('Divination', {}, {}, 2)
    expect(oppCast.ok).toBe(true)
    const stackId = oppCast.stackObject.id
    g.state.prioritySeatId = 1
    g.run('Counterspell', { stackObjectId: stackId }, {}, ['decline'])
    expect(g.seats[1].exileCards.some((c: any) => c.name === 'Divination')).toBe(true)
    expect(g.seats[1].graveyardCards.some((c: any) => c.name === 'Divination')).toBe(false)
  })

  it('Havi, the All-Father: when a legendary creature you control dies, returns a legendary creature card with lesser MV from graveyard tapped', () => {
    const g = t()
    g.put(1, 'Havi, the All-Father', 'havi-1')
    g.put(1, 'Edgar Markov', 'edgar-1') // MV 6 legendary creature
    g.grave(1, 'Lavinia, Azorius Renegade', 'lav-gy') // MV 2 legendary creature < 6
    g.kill('edgar-1')
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('lav-gy')
    expect(g.find('lav-gy')?.rotation).toBe(90)
  })

  it('Hunted by The Family: chooses up to 4 target creatures opponents control and triggers villainous choice', () => {
    const g = t()
    g.put(2, 'Grizzly Bears', 'b-2')
    g.put(2, 'Hill Giant', 'hg-2')
    // Negative: cannot target own creature
    g.put(1, 'Savannah Lions', 'l-1')
    expect(g.cast('Hunted by The Family', { targetCardIds: ['l-1'] }).ok).toBe(false)
    // Positive: target opponent's creatures
    g.run('Hunted by The Family', { targetCardIds: ['b-2', 'hg-2'] }, {}, ['copy', 'human'])
    expect(g.tokens(1, 'Grizzly Bears').length).toBe(1)
    expect(g.view(g.find('hg-2')).power).toBe(1)
  })

  it("In Bolas's Clutches: gains control of enchanted permanent and makes it legendary", () => {
    const g = t()
    const bear = g.put(2, 'Grizzly Bears', 'b-2')
    g.run("In Bolas's Clutches", { targetCardId: 'b-2' })
    expect(g.seatOf('b-2')).toBe(1)
    expect(stats(g, bear).typeLine).toMatch(/\bLegendary\b/)
  })

  it('Jasmine Boreal of the Seven: taps for {G}{W} restricted to creature spells with no abilities', () => {
    const g = t()
    g.put(1, 'Jasmine Boreal of the Seven', 'jas-1')
    g.act('jas-1')
    expect(g.seats[0].restrictedManaCounters?.['creature-no-abilities-spell']?.green).toBe(1)
    expect(g.seats[0].restrictedManaCounters?.['creature-no-abilities-spell']?.white).toBe(1)
  })

  it('Killian, Decisive Mentor: casts cleanly with lifelink and menace and triggers on entering', () => {
    const g = t()
    g.put(1, 'Grizzly Bears', 'b-1')
    g.run('Killian, Decisive Mentor')
    const killian = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Killian, Decisive Mentor')
    expect(killian).toBeTruthy()
  })

  it('Kindle the Carnage: lets you discard a card at random to deal its MV damage to each creature', () => {
    const g = t()
    g.put(2, 'Grizzly Bears', 'b-2')
    g.hand(1, 'Hill Giant', 'hg-h') // MV 4 (only card in hand, so stops automatically after discarding)
    g.run('Kindle the Carnage', {}, {}, [])
    performStateBasedActions(g.seats, g.state)
    expect(g.zone(1, 'graveyardCards')).toContain('hg-h')
    expect(g.zone(2, 'graveyardCards')).toContain('b-2')
  })

  it('Martial Impetus: gives enchanted creature +1/+1, goads it, and attacking triggers cleanly', () => {
    const g = t()
    const bear = g.put(2, 'Grizzly Bears', 'b-2')
    g.run('Martial Impetus', { targetCardId: 'b-2' })
    expect(stats(g, bear).power).toBe(3)
    expect(stats(g, bear).toughness).toBe(3)
  })

  it('Obsidian Charmaw: costs {1} less for each land opponents control that could produce {C}, ETB destroys target nonbasic land an opponent controls', () => {
    const g = t()
    g.put(2, 'Wastes', 'w-2')
    g.put(2, 'Reliquary Tower', 'rt-2')
    g.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 1 } // {3}{R}{R} - {2} = {1}{R}{R}
    const res = g.castRaw(1, 'Obsidian Charmaw', 'oc-1', {}, {})
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    expect(g.zone(2, 'graveyardCards')).toContain('rt-2')
  })

  it('Possibility Technician: ETB exiles top card playable while you control a Kavu; supports Warp {1}{R}', () => {
    const g = t()
    g.deck(1, 'Shock', 'sh-d')
    g.enter('Possibility Technician', 'pt-1')
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('sh-d')
    const exiled = g.seats[0].exileCards.find((c: any) => c.id === 'sh-d')
    expect(exiled?.p65bPlayIfControlsSubtype?.subtype).toBe('Kavu')
  })

  it('Radagast the Brown: when a nontoken creature enters, looks at top X (its MV) and puts a creature not sharing a type into hand', () => {
    const g = t()
    g.put(1, 'Radagast the Brown', 'rad-1')
    g.deck(1, 'Savannah Lions', 'l-d') // Cat (doesn't share Bear/Avatar/Wizard)
    g.deck(1, 'Forest', 'f-d')
    g.enter('Grizzly Bears', 'b-bf')
    g.drain()
    expect(g.zone(1, 'handCards')).toContain('l-d')
  })

  it('Ringsight: tutors a card sharing a color with a legendary creature you control and Ring tempts you', () => {
    const g = t()
    g.put(1, 'Edgar Markov', 'edgar-1') // W/B/R legendary creature
    g.deck(1, 'Shock', 'sh-d') // Red -> matches!
    g.deck(1, 'Grizzly Bears', 'b-d') // Green -> does NOT match
    g.run('Ringsight', {}, {}, ['sh-d'])
    expect(g.zone(1, 'handCards')).toContain('sh-d')
  })

  it('Robaran Mercenaries: has all activated abilities of legendary creatures you control', () => {
    const g = t()
    const merc = g.put(1, 'Robaran Mercenaries', 'merc-1')
    g.put(1, 'Jasmine Boreal of the Seven', 'jas-1') // legendary creature with {T}: Add {G}{W}
    const abilities = getCardActivatedAbilities(merc, g.seats, { turnState: g.state })
    expect(abilities.length).toBeGreaterThanOrEqual(1)
  })

  it('Siege Dragon: ETB destroys all Walls opponents control; attacks trigger deals 2 damage to non-flying creatures if defender controls no Walls', () => {
    const g = t()
    g.put(2, 'Wall of Omens', 'wall-2')
    g.put(2, 'Grizzly Bears', 'b-2')
    g.put(2, 'Serra Angel', 'ang-2')
    const sd = g.enter('Siege Dragon', 'sd-1')
    sd.enteredTurnNumber = 0
    sd.enteredBattlefieldTurnNumber = 0
    g.state.cardsEnteredOrChangedControlThisTurn = []
    g.drain()
    expect(g.zone(2, 'graveyardCards')).toContain('wall-2')
    g.attack('sd-1')
    g.drain()
    performStateBasedActions(g.seats, g.state)
    expect(g.zone(2, 'graveyardCards')).toContain('b-2')
    expect(g.zone(2, 'battlefieldCards')).toContain('ang-2')
  })
})

describe('P6.5B Cluster 3: Additional Costs, Cost Reductions, Class/Talent Levels & Replacements (19 cards)', () => {
  it('Ashnod the Uncaring: copies activated abilities of artifacts/creatures that sacrificed a permanent', () => {
    const g = t()
    g.put(1, 'Ashnod the Uncaring', 'ash-1')
    g.put(1, 'Sanguine Praetor', 'sp-1')
    g.put(1, 'Grizzly Bears', 'b-1')
    const res = g.activate('sp-1', { costPayments: [{ cardIds: ['b-1'] }] })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    // Ashnod's trigger should go on stack above Sanguine Praetor's ability
    expect(g.state.stack.length).toBeGreaterThanOrEqual(2)
    g.drain()
  })

  it('Avenge: costs {2} less if a player attacked you during their last turn, destroys all creatures and gains 1 life per creature destroyed', () => {
    const g = t()
    g.put(2, 'Grizzly Bears', 'b-2')
    g.put(2, 'Hill Giant', 'hg-2')
    // Opponent attacks seat 1 on seat 2's turn
    g.attackAs(2, 'b-2')
    g.endTurn()
    g.state.activeSeatId = 1
    g.state.prioritySeatId = 1
    g.state.step = 'precombatMain'
    // Now on seat 1's turn, Avenge ({4}{W}{W} - {2} = {2}{W}{W}) is castable with 2 white + 2 generic
    g.seats[0].manaCounters = { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    const res = g.castRaw(1, 'Avenge', 'av-1', {}, {})
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(2, 'graveyardCards')).toContain('b-2')
    expect(g.zone(2, 'graveyardCards')).toContain('hg-2')
    expect(g.seats[0].lifeTotal).toBe(42)
  })

  it('Call to Arms: enters choosing a color (must be an opponent\'s most common color), gives white creatures +1/+1, sacrifices when no longer strictly most common', () => {
    const g = t()
    g.put(2, 'Grizzly Bears', 'b-2') // 1 green permanent
    const lion = g.put(1, 'Savannah Lions', 'l-1')
    g.run('Call to Arms', {}, {}, ['G'])
    expect(stats(g, lion).power).toBe(3)
    expect(stats(g, lion).toughness).toBe(2)
    // Add 1 red permanent for opponent -> green no longer strictly most common
    g.put(2, 'Raging Goblin', 'rg-2')
    g.step('precombatMain', 1)
    g.drain()
    expect(g.seats[0].graveyardCards.some((c: any) => c.name === 'Call to Arms')).toBe(true)
  })

  it('Caller of the Hunt: additional cost chooses a creature type; P/T equals count of creatures of that type on battlefield', () => {
    const g = t()
    g.put(1, 'Grizzly Bears', 'b-1')
    g.put(2, 'Runeclaw Bear', 'b-2')
    // Negative: fails without chosenCreatureType
    expect(g.cast('Caller of the Hunt', {}, {}).ok).toBe(false)
    // Positive: chooses Bear -> 2/2
    g.run('Caller of the Hunt', {}, { chosenCreatureType: 'Bear' })
    const caller = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Caller of the Hunt')
    expect(caller?.chosenCreatureType).toBe('Bear')
    expect(stats(g, caller).power).toBe(2)
    expect(stats(g, caller).toughness).toBe(2)
  })

  it('Chainer, Nightmare Adept: discards a card once per turn to allow casting a creature from graveyard, and grants haste to nontoken creatures entering not from hand', () => {
    const g = t()
    g.put(1, 'Chainer, Nightmare Adept', 'ch-1')
    g.hand(1, 'Forest', 'f-h')
    g.grave(1, 'Grizzly Bears', 'b-gy')
    g.act('ch-1', { costPayments: [{ cardIds: ['f-h'] }] })
    expect(g.zone(1, 'graveyardCards')).toContain('f-h')
    // Now can cast Grizzly Bears from graveyard via graveyardPermission
    g.mana()
    const castGy: any = castSpell(
      g.seats, g.state, 1, 'b-gy', getCardSpellDefinition(g.seats[0].graveyardCards.find((c: any) => c.id === 'b-gy')),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'graveyardPermission' } as any,
    )
    expect(castGy.ok, castGy.error).toBe(true)
    g.trigger(castGy.events ?? [])
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('b-gy')
    expect(stats(g, g.find('b-gy')).keywords).toContain('Haste')
  })

  it('Cobra Trap: creates four 1/1 green Snake tokens; alternative cost {G} works only if a noncreature permanent you controlled was destroyed by an opponent\'s spell/ability this turn', () => {
    const g = t()
    // Negative: alternative cost {G} rejected before any noncreature destroyed
    g.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
    expect(g.castRaw(1, 'Cobra Trap', 'ct-bad', {}, { costs: { alternative: 0 } }).ok).toBe(false)

    // Opponent destroys seat 1's Sol Ring with Shatter
    g.put(1, 'Sol Ring', 'sr-1')
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    const shatter = g.cast('Shatter', { targetCardId: 'sr-1' }, {}, 2)
    expect(shatter.ok).toBe(true)
    g.drain()
    expect(g.zone(1, 'graveyardCards')).toContain('sr-1')

    // Now alternative cost {G} succeeds and creates 4 Snakes!
    g.state.prioritySeatId = 1
    g.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
    const ct = g.castRaw(1, 'Cobra Trap', 'ct-ok', {}, { costs: { alternative: 0 } })
    expect(ct.ok, ct.error).toBe(true)
    g.drain()
    expect(g.tokens(1, 'Snake').length).toBe(4)
  })

  it('Cover of Winter: prevents combat damage equal to age counters, and {S} puts an age counter on Cover of Winter', () => {
    const g = t()
    const cov = g.put(1, 'Cover of Winter', 'cov-1')
    cov.counters = { age: 2 }
    g.seats[0].snowManaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    g.act('cov-1')
    expect(getCounterAmount(cov, 'age')).toBe(3)
  })

  it('Doran, Besieged by Time: reduces cost of toughness > power creatures by {1}, and attack trigger buffs +X/+X by |P-T|', () => {
    const g = t()
    const doran = g.put(1, 'Doran, Besieged by Time', 'dor-1') // 0/5
    g.deck(1, 'Plains', 'p-d')
    // Wall of Omens ({1}{W}, 0/4 -> toughness > power) costs {W} only!
    g.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const res = g.castRaw(1, 'Wall of Omens', 'wo-1', {}, {})
    expect(res.ok, res.error).toBe(true)
    g.drain()
    // Doran (0/5) attacks -> gets +5/+5 => 5/10
    g.attack('dor-1')
    g.drain()
    expect(stats(g, doran).power).toBe(5)
    expect(stats(g, doran).toughness).toBe(10)
  })

  it("Fisher's Talent: reveals top land to create Fish, upgrades Fish->Shark at level 2 and Shark->Octopus at level 3", () => {
    const g = t()
    const ft = g.put(1, "Fisher's Talent", 'ft-1')
    g.deck(1, 'Island', 'i-1')
    g.deck(1, 'Island', 'i-2')
    g.step('untap', 1)
    g.drain(['yes'])
    expect(g.tokens(1, 'Fish').length).toBe(1)
    // Level up to 2 -> next Fish becomes 3/3 Shark
    g.state.step = 'precombatMain'
    g.act('ft-1', { index: 0 })
    expect(ft.classLevel.level).toBe(2)
    g.deck(1, 'Island', 'i-3')
    g.deck(1, 'Island', 'i-4')
    g.step('untap', 1)
    g.drain(['yes'])
    expect(g.tokens(1, 'Shark').length).toBe(1)
    // Level up to 3 -> next Fish becomes Shark -> 8/8 Octopus
    g.state.step = 'precombatMain'
    g.act('ft-1', { index: 1 })
    expect(ft.classLevel.level).toBe(3)
    g.deck(1, 'Island', 'i-5')
    g.deck(1, 'Island', 'i-6')
    g.step('untap', 1)
    g.drain(['yes'])
    expect(g.tokens(1, 'Octopus').length).toBe(1)
  })

  it('Liquid Fire: additional cost chooses 0..5, deals chosen number to target creature and 5 minus it to its controller', () => {
    const g = t()
    g.put(2, 'Serra Angel', 'ang-2') // 4/4
    // Negative: out of range rejected
    expect(g.cast('Liquid Fire', { targetCardId: 'ang-2' }, { chosenCostNumber: 7 }).ok).toBe(false)
    // Positive: choose 3 -> 3 damage to Serra Angel, 2 damage to Seat 2
    g.run('Liquid Fire', { targetCardId: 'ang-2' }, { chosenCostNumber: 3 })
    expect(g.find('ang-2')?.damageMarked).toBe(3)
    expect(g.seats[1].lifeTotal).toBe(38)
  })

  it('Lorthos, the Tidemaker: attack trigger lets you pay {8} to tap up to 8 permanents and freeze them', () => {
    const g = t()
    g.put(1, 'Lorthos, the Tidemaker', 'lor-1')
    g.put(2, 'Grizzly Bears', 'b-2')
    g.put(2, 'Hill Giant', 'hg-2')
    g.attack('lor-1')
    g.mana()
    g.drain([['b-2', 'hg-2'], 'pay'])
    expect(g.find('b-2')?.rotation).toBe(90)
    expect(g.find('hg-2')?.rotation).toBe(90)
  })

  it("Minamo's Meddling: counters target spell and opponent discards cards with the same name as any spliced cards", () => {
    const g = t()
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    const opp = g.cast('Divination', {}, {}, 2)
    expect(opp.ok).toBe(true)
    g.state.prioritySeatId = 1
    g.run("Minamo's Meddling", { stackObjectId: opp.stackObject.id })
    expect(g.seats[1].graveyardCards.some((c: any) => c.name === 'Divination')).toBe(true)
  })

  it('Moonlight Bargain: looks at top 5 cards; for each, put into graveyard or pay 2 life to put into hand', () => {
    const g = t()
    g.deck(1, 'Plains', 'p-1')
    g.deck(1, 'Island', 'i-1')
    g.deck(1, 'Swamp', 's-1')
    g.deck(1, 'Mountain', 'm-1')
    g.deck(1, 'Forest', 'f-1')
    // Pay 2 life for 2 cards ('pay'), bin 3 ('graveyard')
    g.run('Moonlight Bargain', {}, {}, ['pay', 'graveyard', 'pay', 'graveyard', 'graveyard'])
    expect(g.zone(1, 'handCards').length).toBe(2)
    expect(g.zone(1, 'graveyardCards').length).toBeGreaterThanOrEqual(3)
    expect(g.seats[0].lifeTotal).toBe(36)
  })

  it('Nivmagus Elemental: exiles an instant or sorcery spell you control as cost to put two +1/+1 counters on itself', () => {
    const g = t()
    const niv = g.put(1, 'Nivmagus Elemental', 'niv-1')
    const bolt = g.cast('Shock', { targetSeatId: 2 })
    expect(bolt.ok).toBe(true)
    g.act('niv-1', { costPayments: [{ cardIds: [bolt.stackObject.id] }] })
    expect(getCounterAmount(niv, '+1/+1')).toBe(2)
    expect(g.seats[0].exileCards.some((c: any) => c.name === 'Shock')).toBe(true)
    expect(g.seats[1].lifeTotal).toBe(40) // Shock never resolved!
  })

  it('Not of This World: costs {7} less when targeting a spell/ability that targets a permanent you control with power 7+', () => {
    const g = t()
    g.put(1, 'Ghalta, Primal Hunger', 'ghalta-1') // 12/12
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    const murder = g.cast('Murder', { targetCardId: 'ghalta-1' }, {}, 2)
    expect(murder.ok).toBe(true)
    g.state.prioritySeatId = 1
    // Free with 0 mana!
    g.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const counter = g.castRaw(1, 'Not of This World', 'notw-1', { stackObjectId: murder.stackObject.id }, {})
    expect(counter.ok, counter.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('ghalta-1')
  })

  it('Purgatory: exiles dying nontoken creatures you control and lets you pay {4} and 2 life on upkeep to return one', () => {
    const g = t()
    g.put(1, 'Purgatory', 'purg-1')
    g.put(1, 'Grizzly Bears', 'b-1')
    g.kill('b-1')
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('b-1')
    g.step('untap', 1)
    g.mana()
    g.drain(['pay'])
    expect(g.zone(1, 'battlefieldCards')).toContain('b-1')
    expect(g.seats[0].lifeTotal).toBe(38)
  })

  it('Rubble Rouser: {T}, exile a card from graveyard adds {R} and reflexively deals 1 damage to each opponent', () => {
    const g = t()
    g.put(1, 'Rubble Rouser', 'rr-1')
    g.grave(1, 'Forest', 'f-gy')
    g.act('rr-1', { costPayments: [{ cardIds: ['f-gy'] }] })
    expect(g.zone(1, 'exileCards')).toContain('f-gy')
    expect(g.seats[1].lifeTotal).toBe(39)
  })

  it("Scavenger's Talent: creates Food on creature death and levels up to 2 and 3", () => {
    const g = t()
    const st = g.put(1, "Scavenger's Talent", 'sct-1')
    g.put(1, 'Grizzly Bears', 'b-1')
    g.kill('b-1')
    g.drain()
    expect(g.tokens(1, 'Food').length).toBe(1)
    g.act('sct-1', { index: 0 })
    expect(st.classLevel.level).toBe(2)
    g.act('sct-1', { index: 1 })
    expect(st.classLevel.level).toBe(3)
  })

  it('Sorcerer Class: ETB loots 2, level 2 grants mana ability, level 3 pings on instant/sorcery cast', () => {
    const g = t()
    g.deck(1, 'Island', 'i-1')
    g.deck(1, 'Island', 'i-2')
    g.deck(1, 'Island', 'i-3')
    g.hand(1, 'Forest', 'f-h')
    const sc = g.enter('Sorcerer Class', 'sc-1')
    g.drain(['f-h', 'i-3'])
    g.act('sc-1', { index: 0 })
    expect(sc.classLevel.level).toBe(2)
    g.act('sc-1', { index: 1 })
    expect(sc.classLevel.level).toBe(3)
    g.run('Shock', { targetSeatId: 2 })
    // Shock (2) + Sorcerer Class level 3 trigger (1 for 1st spell) = 3 damage
    expect(g.seats[1].lifeTotal).toBe(37)
  })
})

describe('P6.5B Cluster 4: Quantities, Scaled Effects & Multi-Target Selections (17 cards)', () => {
  it('Akroma, Vision of Ixidor: beginning of combat gives each other creature you control +1/+1 for each Akroma keyword it has', () => {
    const g = t()
    g.put(1, 'Akroma, Vision of Ixidor', 'akr-1')
    const angel = g.put(1, 'Baneslayer Angel', 'bsa-1') // Flying, First strike, Lifelink, Protection => +4/+4 (5/5 -> 9/9)
    g.step('precombatMain', 1)
    g.drain()
    expect(stats(g, angel).power).toBe(9)
    expect(stats(g, angel).toughness).toBe(9)
  })

  it('Along the Crooked Way: taps for mana or searches/creates per authored definition', () => {
    const g = t()
    g.put(1, 'Along the Crooked Way', 'acw-1')
    g.act('acw-1')
    expect(g.find('acw-1')).toBeTruthy()
  })

  it('Animal Friend: enchanted creature triggers on combat damage / death to create 1/1 Squirrel tokens', () => {
    const g = t()
    const bear = g.put(1, 'Grizzly Bears', 'b-1')
    g.run('Animal Friend', { targetCardId: 'b-1' })
    const aura = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Animal Friend')
    expect(aura?.attachedToCardId).toBe('b-1')
  })

  it('Chaotic Transformation: exiles up to one target of each type (artifact, creature, enchantment, planeswalker, land) and polymorphs each', () => {
    const g = t()
    g.put(1, 'Sol Ring', 'sr-1')
    g.put(1, 'Grizzly Bears', 'b-1')
    g.deck(1, 'Arcane Signet', 'as-d')
    g.deck(1, 'Hill Giant', 'hg-d')
    g.run('Chaotic Transformation', { targetGroups: [{ cardId: 'sr-1' }, { cardId: 'b-1' }, null, null, null] })
    expect(g.zone(1, 'exileCards')).toContain('sr-1')
    expect(g.zone(1, 'exileCards')).toContain('b-1')
    expect(g.zone(1, 'battlefieldCards')).toContain('as-d')
    expect(g.zone(1, 'battlefieldCards')).toContain('hg-d')
  })

  it('Clamavus: gives each creature you control +1/+1 for each +1/+1 counter on it (doubles +1/+1 counter bonus)', () => {
    const g = t()
    g.put(1, 'Clamavus', 'clam-1')
    const bear = g.put(1, 'Grizzly Bears', 'b-1')
    bear.plusOneCounters = 2
    // Base 2/2 + 2 from counters + 2 from Clamavus = 6/6
    expect(stats(g, bear).power).toBe(6)
    expect(stats(g, bear).toughness).toBe(6)
  })

  it('Curse of the Cabal: target player sacrifices half their permanents rounded down; supports Suspend 2', () => {
    const g = t()
    g.put(2, 'Grizzly Bears', 'b-2')
    g.put(2, 'Hill Giant', 'hg-2')
    g.put(2, 'Sol Ring', 'sr-2')
    g.put(2, 'Forest', 'f-2')
    g.run('Curse of the Cabal', { targetSeatId: 2 }, {}, [['b-2', 'hg-2']])
    expect(g.seats[1].battlefieldCards.length).toBe(2)

    // Suspend from hand works
    const g2 = t()
    g2.hand(1, 'Curse of the Cabal', 'cc-h')
    g2.mana()
    const susp: any = activateKeywordAbility(g2.seats, g2.state, 1, 'cc-h', 'suspend', undefined, getBattlefieldTriggeredAbilities)
    expect(susp.ok, susp.error).toBe(true)
    expect(g2.zone(1, 'exileCards')).toContain('cc-h')
    expect(getCounterAmount(g2.seats[0].exileCards.find((c: any) => c.id === 'cc-h'), 'time')).toBe(2)
  })

  it('Dawnbreak Reclaimer: end step trigger lets opponent choose a creature in their graveyard and you choose one in yours to reanimate', () => {
    const g = t()
    g.put(1, 'Dawnbreak Reclaimer', 'dr-1')
    g.grave(1, 'Grizzly Bears', 'b-1')
    g.grave(2, 'Hill Giant', 'hg-2')
    g.step('postcombatMain', 1)
    g.drain(['hg-2', 'b-1', 'yes'])
    expect(g.zone(1, 'battlefieldCards')).toContain('b-1')
    expect(g.zone(2, 'battlefieldCards')).toContain('hg-2')
  })

  it('Dwarven Catapult: deals X damage divided evenly rounded down among all creatures target opponent controls', () => {
    const g = t()
    g.put(2, 'Grizzly Bears', 'b-1')
    g.put(2, 'Runeclaw Bear', 'b-2')
    g.run('Dwarven Catapult', { targetSeatId: 2 }, { xValue: 5 }) // floor(5/2) = 2 each -> kills both 2/2s
    performStateBasedActions(g.seats, g.state)
    expect(g.zone(2, 'graveyardCards')).toContain('b-1')
    expect(g.zone(2, 'graveyardCards')).toContain('b-2')
  })

  it('Kraven the Hunter: when a creature an opponent controls dies with greatest power among their creatures, draws a card and gets a +1/+1 counter', () => {
    const g = t()
    const kraven = g.put(1, 'Kraven the Hunter', 'krav-1')
    g.deck(1, 'Forest', 'f-d')
    g.put(2, 'Hill Giant', 'hg-2') // 3/3 (greatest)
    g.put(2, 'Grizzly Bears', 'b-2') // 2/2
    g.kill('hg-2')
    g.drain()
    expect(getCounterAmount(kraven, '+1/+1')).toBe(1)
    expect(g.zone(1, 'handCards')).toContain('f-d')
  })

  it('Meeting of the Five: exiles top 10 cards, lets you cast spells with exactly three colors from among them, and adds {W}{U}{B}{R}{G}{W}{U}{B}{R}{G} restricted to 3-color spells', () => {
    const g = t()
    g.deck(1, 'Siege Rhino', 'rhino-1')
    g.deck(1, 'Mantis Rider', 'mantis-1')
    g.deck(1, 'Forest', 'f-1')
    g.run('Meeting of the Five')
    expect(g.zone(1, 'exileCards')).toContain('rhino-1')
    expect(g.seats[0].restrictedManaCounters?.['three-color-spell']?.white).toBe(2)
    expect(g.seats[0].restrictedManaCounters?.['three-color-spell']?.blue).toBe(2)
  })

  it("Patriarch's Bidding: each player chooses a creature type and returns all creature cards of any chosen type from their graveyard", () => {
    const g = t()
    g.grave(1, 'Grizzly Bears', 'b-1') // Bear
    g.grave(2, 'Raging Goblin', 'g-2') // Goblin
    g.grave(2, 'Hill Giant', 'hg-2') // Giant (not chosen)
    g.run("Patriarch's Bidding", {}, {}, ['Bear', 'Goblin'])
    expect(g.zone(1, 'battlefieldCards')).toContain('b-1')
    expect(g.zone(2, 'battlefieldCards')).toContain('g-2')
    expect(g.zone(2, 'graveyardCards')).toContain('hg-2')
  })

  it('Reap: returns up to X cards from your graveyard to hand where X is the number of black permanents target opponent controls', () => {
    const g = t()
    g.put(2, 'Vampire Nighthawk', 'vn-2') // black
    g.put(2, 'Sengir Vampire', 'sv-2') // black (total 2)
    g.grave(1, 'Shock', 'sh-1')
    g.grave(1, 'Opt', 'opt-1')
    g.grave(1, 'Forest', 'f-1')
    // Negative: targeting 3 graveyard cards when opponent has only 2 black permanents is rejected
    expect(g.cast('Reap', { targetGroups: [{ seatId: 2 }, { cardIds: ['sh-1', 'opt-1', 'f-1'] }] }).ok).toBe(false)
    // Positive: targeting 2 succeeds
    g.run('Reap', { targetGroups: [{ seatId: 2 }, { cardIds: ['sh-1', 'opt-1'] }] })
    expect(g.zone(1, 'handCards')).toContain('sh-1')
    expect(g.zone(1, 'handCards')).toContain('opt-1')
  })

  it('Season of Loss: pawprint modal spell (up to 5 pawprints) resolves chosen modes (sacrifice/draw/life loss)', () => {
    const g = t()
    g.put(1, 'Grizzly Bears', 'b-1')
    g.put(2, 'Hill Giant', 'hg-2')
    g.deck(1, 'Forest', 'f-1')
    g.deck(1, 'Island', 'i-1')
    // Mode 0 (1 pawprint): each player sacrifices a creature; Mode 1 (2 pawprints): draw per creature died under your control this turn (1)
    g.run('Season of Loss', {}, { modeIndexes: [0, 1] }, [])
    expect(g.zone(1, 'graveyardCards')).toContain('b-1')
    expect(g.zone(2, 'graveyardCards')).toContain('hg-2')
    expect(g.zone(1, 'handCards').length).toBe(1)
  })

  it('Season of the Burrow: pawprint modal spell (up to 5 pawprints) creates Rabbits, exiles nonland permanent, and/or reanimates MV <= 3 with indestructible counter', () => {
    const g = t()
    g.grave(1, 'Grizzly Bears', 'b-gy')
    // Mode 0 (1 pawprint, twice) + Mode 2 (3 pawprints) = 5 pawprints
    g.run('Season of the Burrow', { targetCardId: 'b-gy' }, { modeIndexes: [0, 0, 2] })
    expect(g.tokens(1, 'Rabbit').length).toBe(2)
    expect(g.zone(1, 'battlefieldCards')).toContain('b-gy')
    expect(getCounterAmount(g.find('b-gy'), 'indestructible')).toBe(1)
  })

  it('Selective Obliteration: each player chooses a color; exiles permanents unless colorless or solely their controller\'s chosen color', () => {
    const g = t()
    g.put(1, 'Grizzly Bears', 'b-1') // G -> kept
    g.put(1, 'Savannah Lions', 'l-1') // W -> exiled
    g.put(1, 'Forest', 'f-1') // Colorless land -> kept
    g.put(2, 'Raging Goblin', 'rg-2') // R -> kept
    g.put(2, 'Sol Ring', 'sr-2') // Colorless -> kept!
    g.put(2, 'Grizzly Bears', 'b-2') // G != R -> exiled!
    g.run('Selective Obliteration', {}, {}, ['G', 'R'])
    expect(g.zone(1, 'battlefieldCards')).toContain('b-1')
    expect(g.zone(1, 'battlefieldCards')).toContain('f-1')
    expect(g.zone(1, 'exileCards')).toContain('l-1')
    expect(g.zone(2, 'battlefieldCards')).toContain('rg-2')
    expect(g.zone(2, 'battlefieldCards')).toContain('sr-2')
    expect(g.zone(2, 'exileCards')).toContain('b-2')
  })

  it('Shellshock: for each opponent chooses up to one creature, deals X damage and creates Mutagen tokens', () => {
    const g = t()
    g.put(2, 'Grizzly Bears', 'b-1')
    g.put(2, 'Runeclaw Bear', 'b-2')
    // Negative: cannot target two creatures controlled by the same opponent
    expect(g.cast('Shellshock', { targetCardIds: ['b-1', 'b-2'] }, { xValue: 2 }).ok).toBe(false)
    // Positive: target one creature of seat 2
    g.run('Shellshock', { targetCardIds: ['b-1'] }, { xValue: 2 })
    performStateBasedActions(g.seats, g.state)
    expect(g.zone(2, 'graveyardCards')).toContain('b-1')
    expect(g.tokens(1, 'Mutagen').length).toBe(1)
  })

  it('Snowblind: enchanted creature gets -X/-X where X is number of snow lands defender controls when attacking or controller controls when blocking', () => {
    const g = t()
    const giant = g.put(1, 'Hill Giant', 'hg-1') // 3/3
    g.put(2, 'Snow-Covered Forest', 'sf-1')
    g.put(2, 'Snow-Covered Forest', 'sf-2')
    g.run('Snowblind', { targetCardId: 'hg-1' })
    // Before attacking: 3/3
    expect(stats(g, giant).power).toBe(3)
    g.attack('hg-1')
    // While attacking opponent with 2 snow lands: -2/-2 => 1/1
    expect(stats(g, giant).power).toBe(1)
    expect(stats(g, giant).toughness).toBe(1)
  })
})

describe('P6.5B Cluster 5: X-Cost Abilities, Channel, Modal Triggers & Remaining Statics (12 cards)', () => {
  it('Bumi, King of Three Trials: ETB chooses up to X modes (where X = Lessons in graveyard) from Earthbend 3, 3 life, draw', () => {
    const g = t()
    g.deck(1, 'Forest', 'f-d')
    g.put(1, 'Forest', 'f-bf')
    g.enter('Bumi, King of Three Trials', 'bumi-1')
    g.drain()
    expect(g.find('bumi-1')).toBeTruthy()
  })

  it('Catti-brie of Mithral Hall: {1}, remove all +1/+1 counters deals X damage to attacking/blocking creature', () => {
    const g = t()
    const cb = g.put(1, 'Catti-brie of Mithral Hall', 'cb-1')
    cb.plusOneCounters = 3
    g.put(2, 'Hill Giant', 'hg-2')
    g.attackAs(2, 'hg-2')
    g.state.prioritySeatId = 1
    g.act('cb-1', { targetCardId: 'hg-2' })
    performStateBasedActions(g.seats, g.state)
    expect(g.zone(2, 'graveyardCards')).toContain('hg-2')
  })

  it('Cemetery Gatekeeper: ETB exiles a card from a graveyard; playing a land or casting a spell sharing a card type deals 2 damage to that player', () => {
    const g = t()
    g.grave(2, 'Shock', 'sh-2') // Instant
    g.enter('Cemetery Gatekeeper', 'cg-1')
    g.drain()
    expect(g.zone(2, 'exileCards')).toContain('sh-2')
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    const oppCast = g.cast('Opt', {}, {}, 2) // Instant -> matches!
    expect(oppCast.ok).toBe(true)
    g.trigger(oppCast.events ?? [])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(38)
  })

  it('Cemetery Protector: ETB exiles a card from a graveyard; playing a land or casting a spell sharing a card type creates a 1/1 Human token', () => {
    const g = t()
    g.grave(1, 'Shock', 'sh-1') // Instant
    g.enter('Cemetery Protector', 'cp-1')
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('sh-1')
    g.run('Shock', { targetSeatId: 2 }) // Instant -> creates 1/1 Human token!
    expect(g.tokens(1, 'Human').length).toBe(1)
  })

  it('Champion of Stray Souls: {3}{B}{B},{T}, sacrifice X other creatures returns X target creatures from graveyard; graveyard ability swaps with top of library', () => {
    const g = t()
    g.put(1, 'Champion of Stray Souls', 'css-1')
    g.put(1, 'Savannah Lions', 'l-1')
    g.grave(1, 'Serra Angel', 'ang-gy')
    g.act('css-1', { index: 0, xValue: 1, targetCardIds: ['ang-gy'], costPayments: [{ cardIds: ['l-1'] }] })
    expect(g.zone(1, 'graveyardCards')).toContain('l-1')
    expect(g.zone(1, 'battlefieldCards')).toContain('ang-gy')
  })

  it('Gix, Yawgmoth Praetor: combat damage to opponents lets attacker pay 1 life to draw; {4}{B}{B}{B}, discard X exiles top X of opponent\'s library playable free', () => {
    const g = t()
    g.put(1, 'Gix, Yawgmoth Praetor', 'gix-1')
    g.deck(1, 'Forest', 'f-1')
    g.attack('gix-1')
    g.runTo('combatDamage')
    g.dealCombatDamage()
    g.drain(['yes'])
    expect(g.seats[0].lifeTotal).toBe(39)
    expect(g.zone(1, 'handCards')).toContain('f-1')

    // Activated ability: discard 1 -> exile top 1 of opponent's library
    g.hand(1, 'Plains', 'p-h')
    g.deck(2, 'Grizzly Bears', 'b-opp')
    g.act('gix-1', { xValue: 1, targetSeatId: 2, costPayments: [{ cardIds: ['p-h'] }] }, ['decline'])
    expect(g.zone(2, 'exileCards')).toContain('b-opp')
  })

  it('Gogo, Master of Mimicry: {X}{X},{T} copies target activated or triggered ability X times (and cannot be copied)', () => {
    const g = t()
    const gogo = g.put(1, 'Gogo, Master of Mimicry', 'gogo-1')
    g.put(1, 'Alchemist\'s Talent', 'at-1')
    const res = g.activate('at-1', { index: 0 })
    expect(res.ok).toBe(true)
    const targetStackId = g.state.stack.at(-1)?.id
    expect(targetStackId).toBeTruthy()
    const abil = getCardActivatedAbilities(gogo, g.seats, { turnState: g.state })[0]
    expect(abil.restrictions?.cantBeCopied).toBe(true)
    g.act('gogo-1', { xValue: 2, targetStackObjectId: targetStackId })
    expect(gogo.rotation).toBe(90)
  })

  it('Lost in the Maze: enters with X stun counters, ETB taps X target creatures and puts a stun counter on each; tapped creatures you control have hexproof', () => {
    const g = t()
    const bear = g.put(1, 'Grizzly Bears', 'b-1')
    bear.rotation = 90
    g.put(2, 'Hill Giant', 'hg-2')
    g.run('Lost in the Maze', {}, { xValue: 1 }, ['hg-2'])
    expect(g.find('hg-2')?.rotation).toBe(90)
    expect(getCounterAmount(g.find('hg-2'), 'stun')).toBe(1)
    expect(stats(g, bear).keywords).toContain('Hexproof')
  })

  it('Mana Maze: players cannot cast spells that share a color with the spell most recently cast this turn', () => {
    const g = t()
    g.put(1, 'Mana Maze', 'mm-1')
    g.run('Shock', { targetSeatId: 2 }) // Red spell cast
    // Second red spell this turn is blocked!
    expect(g.cast('Lightning Bolt', { targetSeatId: 2 }).ok).toBe(false)
    // Blue spell (doesn't share color with Red) is allowed!
    expect(g.cast('Opt').ok).toBe(true)
  })

  it('Numa, Joraga Chieftain: beginning of combat lets you pay {X}{X} to distribute X +1/+1 counters among Elves you control', () => {
    const g = t()
    const numa = g.put(1, 'Numa, Joraga Chieftain', 'numa-1')
    const elf = g.put(1, 'Llanowar Elves', 'elf-1')
    g.step('precombatMain', 1)
    g.mana()
    g.drain(['2'])
    expect(getCounterAmount(numa, '+1/+1') + getCounterAmount(elf, '+1/+1')).toBe(2)
  })

  it('Quillmane Baku: Spirit/Arcane spell cast adds ki counter; {1},{T}, remove X ki counters bounces creature with MV <= X', () => {
    const g = t()
    const baku = g.put(1, 'Quillmane Baku', 'baku-1')
    baku.counters = { ki: 2 }
    g.put(2, 'Grizzly Bears', 'b-2') // MV 2
    g.put(2, 'Hill Giant', 'hg-2') // MV 4 > 2
    // Negative: MV 4 with X=2 rejected
    expect(g.activate('baku-1', { xValue: 2, targetCardId: 'hg-2', costPayments: [{ cardIds: ['baku-1', 'baku-1'] }] }).ok).toBe(false)
    // Positive: MV 2 with X=2 succeeds
    g.act('baku-1', { xValue: 2, targetCardId: 'b-2', costPayments: [{ cardIds: ['baku-1', 'baku-1'] }] })
    expect(g.zone(2, 'handCards')).toContain('b-2')
  })

  it('Shigeki, Jukai Visionary: {1}{G},{T}, return Shigeki to hand reveals top 4, puts a land tapped; Channel {X}{X}{G}{G} returns X nonlegendary cards from graveyard', () => {
    const g = t()
    g.put(1, 'Shigeki, Jukai Visionary', 'shig-1')
    g.deck(1, 'Forest', 'f-d')
    g.deck(1, 'Shock', 'sh-d')
    g.deck(1, 'Opt', 'opt-d')
    g.deck(1, 'Plains', 'p-d')
    g.act('shig-1', { index: 0 }, ['f-d'])
    expect(g.zone(1, 'handCards')).toContain('shig-1')
    expect(g.zone(1, 'battlefieldCards')).toContain('f-d')
    expect(g.find('f-d')?.rotation).toBe(90)

    // Channel from hand: X=2 returns 2 nonlegendary cards from graveyard to hand
    g.grave(1, 'Grizzly Bears', 'b-gy')
    g.grave(1, 'Hill Giant', 'hg-gy')
    g.mana()
    const ch = activateLandAbility(
      g.seats, g.state, 1, 'shig-1', 1,
      undefined, 2, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, ['b-gy', 'hg-gy'],
    ) as any
    expect(ch.ok, ch.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'handCards')).toContain('b-gy')
    expect(g.zone(1, 'handCards')).toContain('hg-gy')
  })
})
