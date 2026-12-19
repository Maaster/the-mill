import { beforeAll, describe, expect, it } from 'vitest'
import { getStoredCardDefinition } from '../server/card-scripts/generated/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { activateLandAbility, discardMadnessCard, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { resolveWardPayment } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { declareBlocker } from '../server/combat-rules.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { triggerTargetView } from './support/trigger-targets'

// Phase 5, stage 1: one focused behavior test per effect-engine mapping family
// that had none. Each runs a real
// catalog card through its imported definition and checks the outcome,
// including what the family must reject.

const NAMES = [
  'Bloodpyre Elemental', 'Burning Oil', 'Aerial Predation', 'Azorius Knight-Arbiter', 'Battle Sliver',
  'Electrostatic Infantry', 'Cremate', 'Deadly Derision', 'Annihilate', 'Aysen Bureaucrats', 'Call to Mind',
  "Eriette's Lullaby", 'Anguished Unmaking', 'Defenestrate', 'Collar the Culprit', 'Mogg Sentry',
  'Phantom General', 'Temporal Manipulation', 'Aladdin',
  'Artful Maneuver', 'Alms of the Vein', 'Dwarven Reinforcements', 'Into Thin Air', 'Elvish Regrower', 'An-Havva Inn',
  'Go for the Throat', 'Abyssal Specter', 'Putrefy', 'Mossdog', 'Storm Herd', 'Ancestral Tribute', 'Refurbish',
  'Curiosity', 'Strangling Soot', 'Pillage', 'Emergency Weld', 'Tyranid Invasion', 'Mortify', "Wit's End",
  'Asphyxiate', 'Dogged Hunter', 'Medusa, Inhuman Queen', 'Straw Golem', 'Seafloor Oracle', 'Angelic Cub',
  'Keiga, the Tide Star', 'Chatterstorm', 'Grapeshot', 'Seedglaive Mentor', 'Mindscour Dragon', 'Kjeldoran Javelineer',
  'Sardian Cliffstomper', 'Illusionary Armor', 'Fateful Discovery', 'Nexus Wardens', "Ajani's Welcome",
  'Eternal of Harsh Truths', "Enchantress's Presence", 'Vedalken Archmage', 'Jori En, Ruin Diver', 'Soul Warden',
  'Dark Prophecy', 'Golgari Germination', 'Moonlit Wake', 'Malakir Cullblade',
  'Shadowstorm Vizier', 'Gilded Light', 'Lunk Errant', 'Stampede Rider', 'Blightning', 'Rakdos Ickspitter',
  'Erudite Wizard', 'Windcaller Aven', 'Stoic Champion', 'Nath of the Gilt-Leaf', 'Tanufel Rimespeaker', 'Stormkeld Prowler',
  'Teeming Dragonstorm', 'Archmage Emeritus', 'Hotfoot Gnome', 'Keen-Eyed Raven',
  'Dwarven Miner', 'Bramblecrush', 'Tunnel', 'Deadeye Duelist',
  'Mind Games', 'Spin Out', 'Turn to Dust', 'Chandler', 'Saving Grasp', "Hero's Demise", 'Cast Down', 'Epic Downfall',
  'Smother', 'Dark Betrayal', 'Sunlance', 'Northern Paladin', "Ozai's Cruelty", 'Mind Sculpt', 'Déjà Vu', 'Cartographer', 'Four Knocks', 'Avaricious Dragon', 'Call the Bloodline', 'Bog Gnarr', 'Insight', 'Zuko, Avatar Hunter',
  'Vega, the Watcher', 'Gloryscale Viashino', 'Sky Scourer', 'Imperial Subduer', 'Lys Alana Huntmaster', 'Lava Flow', 'Creeping Mold', 'Balduvian Conjurer', 'Utvara Hellkite', 'Glaze Fiend', 'Oculus',
  'Rewards of Diversity', 'Cabal Slaver', 'Coastal Piracy', 'Elder Mastery', 'Ezio, Blade of Vengeance', 'Zeriam, Golden Wind',
  'Loki, God of Mischief',
]
let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
})

function card(name: string, id: string, ownerSeatId = 1, extra: Record<string, unknown> = {}) {
  const base = cards.get(name)
  if (!base) throw new Error(`Missing catalog card: ${name}`)
  const result = { ...structuredClone(base), id, ownerSeatId, rotation: 0, ...extra }
  expect(getStoredCardDefinition(result), `${name} has a stored definition`).not.toBeNull()
  return result
}

function permanent(id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) {
  return { id, name: id, type_line: 'Creature — Bear', ownerSeatId, power: '2', toughness: '2', rotation: 0,
    colors: ['G'], keywords: [], ...extra }
}

const ALL_MANA = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }

function game({ activeSeatId = 1, prioritySeatId = activeSeatId, step = 'precombatMain', ...rest }: Record<string, any> = {}) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => ({ id: `deck-${id}-${index}`, name: 'Filler', type_line: 'Land', ownerSeatId: id })),
    manaCounters: { ...ALL_MANA } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step, activeSeatId,
    prioritySeatId, passedPrioritySeatIds: [], stack: [], ...rest }
  return { seats, state }
}
type Game = ReturnType<typeof game>

function cast(g: Game, seatId: number, spell: any, options: Record<string, unknown> = {}) {
  g.seats[seatId - 1].handCards.push(spell)
  const result = castSpell(g.seats, g.state, seatId, spell.id, getCardSpellDefinition(spell), options)
  if (!result.ok) g.seats[seatId - 1].handCards.splice(g.seats[seatId - 1].handCards.indexOf(spell), 1)
  return result
}

function resolveTop(g: Game) {
  const result = resolveTopOfStack(g.seats, g.state)
  expect(result.ok, result.error).toBe(true)
  performStateBasedActions(g.seats, g.state)
  return result
}

function answer(g: Game, seatId: number, response: Record<string, unknown>) {
  const result = resolvePendingKeywordChoice(g.seats, g.state, seatId, response)
  expect(result.ok, result.error).toBe(true)
  return result
}

// A spell-cast event as rules-casting.mjs builds it: the type line as typeLine and spellType.
const spellCast = (cardId: string, seatId: number, typeLine: string) =>
  ({ type: 'spell-cast', cardId, seatId, typeLine, spellType: typeLine })

const ids = (cardsList: any[]) => cardsList.map((entry: any) => entry.id)
const fire = (g: Game, events: Record<string, unknown>[]) =>
  queueTriggeredAbilities(g.seats, g.state, events, getBattlefieldTriggeredAbilities)

describe('effect-engine mapping families', () => {
  it('limits an imported "activate only as a sorcery" ability to its controller\'s main phase with an empty stack (Bloodpyre Elemental)', () => {
    const setup = (options: Record<string, unknown>) => {
      const g = game(options)
      g.seats[0].battlefieldCards.push(card('Bloodpyre Elemental', 'pyre'))
      g.seats[1].battlefieldCards.push(permanent('target', 2, { toughness: '4' }))
      return g
    }
    const opponentsTurn = setup({ activeSeatId: 2, prioritySeatId: 1 })
    expect(activateLandAbility(opponentsTurn.seats, opponentsTurn.state, 1, 'pyre', 0, 'target').ok).toBe(false)
    const combat = setup({ step: 'declareAttackers' })
    expect(activateLandAbility(combat.seats, combat.state, 1, 'pyre', 0, 'target').ok).toBe(false)
    const withStack = setup({})
    withStack.state.stack.push({ id: 'pending', kind: 'spell', controllerSeatId: 2, cardSnapshot: permanent('spell', 2) })
    expect(activateLandAbility(withStack.seats, withStack.state, 1, 'pyre', 0, 'target').ok).toBe(false)

    const g = setup({})
    const activation = activateLandAbility(g.seats, g.state, 1, 'pyre', 0, 'target')
    expect(activation.ok, activation.error).toBe(true)
    expect(ids(g.seats[0].graveyardCards)).toEqual(['pyre'])
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['target'])
  })

  it('targets only an attacking or blocking creature with an imported spell (Burning Oil)', () => {
    const g = game({ activeSeatId: 2, prioritySeatId: 1, step: 'declareBlockers',
      attackers: [{ cardId: 'attacker', defenderSeatId: 1 }], blockers: [{ cardId: 'blocker', attackerCardId: 'attacker' }] })
    g.seats[1].battlefieldCards.push(permanent('attacker', 2), permanent('idle', 2))
    g.seats[0].battlefieldCards.push(permanent('blocker', 1, { toughness: '3' }))
    expect(cast(g, 1, card('Burning Oil', 'oil-1'), { targetCardId: 'idle' }).ok).toBe(false)
    const attacking = cast(g, 1, card('Burning Oil', 'oil-1'), { targetCardId: 'attacker' })
    expect(attacking.ok, attacking.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['attacker'])
    g.state.prioritySeatId = 1
    const blocking = cast(g, 1, card('Burning Oil', 'oil-2'), { targetCardId: 'blocker' })
    expect(blocking.ok, blocking.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[0].graveyardCards)).toContain('blocker')
  })

  it('targets only a creature with the required keyword (Aerial Predation)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('walker', 2), permanent('flier', 2, { keywords: ['Flying'] }))
    expect(cast(g, 1, card('Aerial Predation', 'predation'), { targetCardId: 'walker' }).ok).toBe(false)
    const result = cast(g, 1, card('Aerial Predation', 'predation'), { targetCardId: 'flier' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['flier'])
    expect(g.seats[0].lifeTotal).toBe(22)
  })

  it('makes its source unblockable through an imported static ability (Azorius Knight-Arbiter)', () => {
    const g = game({ step: 'declareBlockers', prioritySeatId: 2,
      attackers: [{ cardId: 'arbiter', defenderSeatId: 2 }, { cardId: 'bear', defenderSeatId: 2 }], blockers: [] })
    g.seats[0].battlefieldCards.push(card('Azorius Knight-Arbiter', 'arbiter'), permanent('bear', 1))
    g.seats[1].battlefieldCards.push(permanent('blocker-1', 2), permanent('blocker-2', 2))
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(declareBlocker(g.seats, g.state, 2, 'blocker-1', 'arbiter').ok).toBe(false)
    expect(declareBlocker(g.seats, g.state, 2, 'blocker-2', 'bear')).toEqual({ ok: true })
  })

  it('applies an imported static bonus only to creatures of its subtype that its controller controls (Battle Sliver)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Battle Sliver', 'battle-sliver'),
      permanent('my-sliver', 1, { type_line: 'Creature — Sliver' }), permanent('my-bear', 1))
    g.seats[1].battlefieldCards.push(permanent('their-sliver', 2, { type_line: 'Creature — Sliver' }))
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const power = (seat: number, id: string) => deriveCardCharacteristics(
      g.seats[seat - 1].battlefieldCards.find((entry: any) => entry.id === id), g.state.continuousEffects, g.seats, g.state).power
    expect(power(1, 'battle-sliver')).toBe(5)
    expect(power(1, 'my-sliver')).toBe(4)
    expect(power(1, 'my-bear')).toBe(2)
    expect(power(2, 'their-sliver')).toBe(2)
  })

  it('fires an imported trigger only for instant and sorcery spells its controller casts (Electrostatic Infantry)', () => {
    const g = game()
    const infantry = card('Electrostatic Infantry', 'infantry')
    g.seats[0].battlefieldCards.push(infantry)
    expect(fire(g, [spellCast('creature-spell', 1, 'Creature — Bear')])).toBe(0)
    expect(fire(g, [spellCast('their-sorcery', 2, 'Sorcery')])).toBe(0)
    expect(fire(g, [spellCast('my-instant', 1, 'Instant')])).toBe(1)
    resolveTop(g)
    expect(fire(g, [spellCast('my-sorcery', 1, 'Sorcery')])).toBe(1)
    resolveTop(g)
    expect(infantry.plusOneCounters).toBe(2)
  })

  it('exiles a target card from any graveyard with an imported spell (Cremate)', () => {
    const g = game()
    g.seats[1].graveyardCards.push(permanent('dead-bear', 2))
    const result = cast(g, 1, card('Cremate', 'cremate'), { targetCardId: 'dead-bear' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(g.seats[1].graveyardCards).toEqual([])
    expect(ids(g.seats[1].exileCards)).toEqual(['dead-bear'])
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('targets only a creature or planeswalker with an imported spell (Deadly Derision)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(
      permanent('relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }),
      permanent('walker', 2, { type_line: 'Legendary Planeswalker — Jace', power: undefined, toughness: undefined, loyalty: '3', numberCounter: 3 }),
    )
    expect(cast(g, 1, card('Deadly Derision', 'derision-1'), { targetCardId: 'relic' }).ok).toBe(false)
    const result = cast(g, 1, card('Deadly Derision', 'derision-1'), { targetCardId: 'walker' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['walker'])
    expect(g.seats[0].battlefieldCards.map((entry: any) => entry.name)).toEqual(['Treasure'])
  })

  it('targets only a nonblack creature with an imported spell (Annihilate)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('black', 2, { colors: ['B'] }), permanent('green', 2))
    expect(cast(g, 1, card('Annihilate', 'annihilate'), { targetCardId: 'black' }).ok).toBe(false)
    const result = cast(g, 1, card('Annihilate', 'annihilate'), { targetCardId: 'green' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['green'])
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('targets only a creature with power at most the limit with an imported ability (Aysen Bureaucrats)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Aysen Bureaucrats', 'bureaucrats'))
    g.seats[1].battlefieldCards.push(permanent('big', 2, { power: '3' }), permanent('small', 2))
    expect(activateLandAbility(g.seats, g.state, 1, 'bureaucrats', 0, 'big').ok).toBe(false)
    const activation = activateLandAbility(g.seats, g.state, 1, 'bureaucrats', 0, 'small')
    expect(activation.ok, activation.error).toBe(true)
    resolveTop(g)
    expect(g.seats[1].battlefieldCards.find((entry: any) => entry.id === 'small').rotation).toBe(90)
  })

  it('targets only an instant or sorcery card in its controller\'s graveyard (Call to Mind)', () => {
    const g = game()
    g.seats[0].graveyardCards.push(permanent('dead-bear', 1), { id: 'old-bolt', name: 'Old Bolt', type_line: 'Instant', ownerSeatId: 1 })
    g.seats[1].graveyardCards.push({ id: 'their-bolt', name: 'Their Bolt', type_line: 'Instant', ownerSeatId: 2 })
    expect(cast(g, 1, card('Call to Mind', 'call'), { targetCardId: 'dead-bear' }).ok).toBe(false)
    expect(cast(g, 1, card('Call to Mind', 'call'), { targetCardId: 'their-bolt' }).ok).toBe(false)
    const result = cast(g, 1, card('Call to Mind', 'call'), { targetCardId: 'old-bolt' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[0].handCards)).toEqual(['old-bolt'])
  })

  it('targets only a tapped creature with an imported spell (Eriette\'s Lullaby)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('awake', 2), permanent('sleeping', 2, { rotation: 90 }))
    expect(cast(g, 1, card("Eriette's Lullaby", 'lullaby'), { targetCardId: 'awake' }).ok).toBe(false)
    const result = cast(g, 1, card("Eriette's Lullaby", 'lullaby'), { targetCardId: 'sleeping' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['sleeping'])
    expect(g.seats[0].lifeTotal).toBe(22)
  })

  it('targets only a nonland permanent with an imported spell (Anguished Unmaking)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('land', 2, { type_line: 'Land', power: undefined, toughness: undefined }),
      permanent('relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }))
    expect(cast(g, 1, card('Anguished Unmaking', 'unmaking'), { targetCardId: 'land' }).ok).toBe(false)
    const result = cast(g, 1, card('Anguished Unmaking', 'unmaking'), { targetCardId: 'relic' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].exileCards)).toEqual(['relic'])
    expect(g.seats[0].lifeTotal).toBe(17)
  })

  it('targets only a creature without flying with an imported spell (Defenestrate)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('flier', 2, { keywords: ['Flying'] }), permanent('walker', 2))
    expect(cast(g, 1, card('Defenestrate', 'defenestrate'), { targetCardId: 'flier' }).ok).toBe(false)
    const result = cast(g, 1, card('Defenestrate', 'defenestrate'), { targetCardId: 'walker' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['walker'])
  })

  it('targets only a creature with toughness at least the limit with an imported spell (Collar the Culprit)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('small', 2, { toughness: '3' }), permanent('big', 2, { toughness: '4' }))
    expect(cast(g, 1, card('Collar the Culprit', 'collar'), { targetCardId: 'small' }).ok).toBe(false)
    const result = cast(g, 1, card('Collar the Culprit', 'collar'), { targetCardId: 'big' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['big'])
  })

  it('fires an imported trigger only for spells an opponent casts (Mogg Sentry)', () => {
    const g = game()
    const sentry = card('Mogg Sentry', 'sentry')
    g.seats[0].battlefieldCards.push(sentry)
    expect(fire(g, [spellCast('mine', 1, 'Instant')])).toBe(0)
    expect(fire(g, [spellCast('theirs', 2, 'Creature — Bear')])).toBe(1)
    resolveTop(g)
    expect(deriveCardCharacteristics(sentry, g.state.continuousEffects, g.seats, g.state)).toMatchObject({ power: 3, toughness: 3 })
  })

  it('applies an imported static bonus only to creature tokens its controller controls (Phantom General)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Phantom General', 'general'),
      permanent('my-token', 1, { isToken: true }), permanent('my-card', 1))
    g.seats[1].battlefieldCards.push(permanent('their-token', 2, { isToken: true }))
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const stats = (seat: number, id: string) => deriveCardCharacteristics(
      g.seats[seat - 1].battlefieldCards.find((entry: any) => entry.id === id), g.state.continuousEffects, g.seats, g.state)
    expect(stats(1, 'my-token')).toMatchObject({ power: 3, toughness: 3 })
    expect(stats(1, 'my-card')).toMatchObject({ power: 2, toughness: 2 })
    expect(stats(2, 'their-token')).toMatchObject({ power: 2, toughness: 2 })
  })

  it('gives its caster an extra turn with an imported spell (Temporal Manipulation)', () => {
    const g = game()
    const result = cast(g, 1, card('Temporal Manipulation', 'manipulation'))
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(g.state.extraTurnSeatIds).toEqual([1])
  })

  it('gains control of a target artifact for as long as its controller controls the source (Aladdin)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Aladdin', 'aladdin'))
    g.seats[1].battlefieldCards.push(permanent('relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }),
      permanent('bear', 2))
    expect(activateLandAbility(g.seats, g.state, 1, 'aladdin', 0, 'bear').ok).toBe(false)
    const activation = activateLandAbility(g.seats, g.state, 1, 'aladdin', 0, 'relic')
    expect(activation.ok, activation.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[0].battlefieldCards)).toContain('relic')
    expect(g.seats[0].battlefieldCards.find((entry: any) => entry.id === 'relic'))
      .toMatchObject({ controlLinkedSourceCardId: 'aladdin', controlLinkedOriginalControllerSeatId: 2 })
  })

  it('exiles an imported Rebound spell cast from hand as it resolves (Artful Maneuver)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(permanent('bear', 1))
    const result = cast(g, 1, card('Artful Maneuver', 'maneuver'), { targetCardId: 'bear' })
    expect(result.ok, result.error).toBe(true)
    expect(g.state.stack[0].reboundOnResolve).toBe(true)
    resolveTop(g)
    expect(deriveCardCharacteristics(g.seats[0].battlefieldCards[0], g.state.continuousEffects, g.seats, g.state))
      .toMatchObject({ power: 4, toughness: 4 })
    expect(g.seats[0].exileCards).toContainEqual(expect.objectContaining({ id: 'maneuver', reboundDue: true }))
    expect(g.seats[0].graveyardCards).toEqual([])
  })

  it('casts an imported spell for its Madness cost after it is discarded (Alms of the Vein)', () => {
    const g = game()
    const alms = card('Alms of the Vein', 'alms')
    g.seats[0].handCards.push(alms)
    g.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 0 }
    expect(discardMadnessCard(g.seats[0], alms.id, g.state)).toMatchObject({ ok: true })
    const result = castSpell(g.seats, g.state, 1, alms.id, getCardSpellDefinition(alms), { targetSeatId: 2 }, [],
      { sourceZone: 'madness' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(g.seats.map((seat: any) => seat.lifeTotal)).toEqual([23, 17])
    expect(g.seats[0].manaCounters.black).toBe(0)
  })

  it('foretells an imported spell and casts it later for its Foretell cost (Dwarven Reinforcements)', () => {
    const g = game()
    const reinforcements = card('Dwarven Reinforcements', 'reinforcements')
    g.seats[0].handCards.push(reinforcements)
    g.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    expect(activateKeywordAbility(g.seats, g.state, 1, reinforcements.id, 'foretell').ok).toBe(true)
    expect(g.seats[0].exileCards[0]).toMatchObject({ id: reinforcements.id, isForetoldFaceDown: true })
    g.state.turnNumber += 1
    g.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 }
    const result = castSpell(g.seats, g.state, 1, reinforcements.id, getCardSpellDefinition(reinforcements), {}, [],
      { sourceZone: 'foretell' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(g.seats[0].battlefieldCards.map((entry: any) => entry.name)).toEqual(['Dwarf Berserker', 'Dwarf Berserker'])
  })

  it('reduces an imported spell\'s cost by Affinity for artifacts (Into Thin Air)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(...Array.from({ length: 5 }, (_, index) =>
      permanent(`relic-${index}`, 1, { type_line: 'Artifact', power: undefined, toughness: undefined, rotation: 90 })))
    g.seats[1].battlefieldCards.push(permanent('their-relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }))
    g.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
    const result = cast(g, 1, card('Into Thin Air', 'thin-air'), { targetCardId: 'their-relic' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].handCards)).toEqual(['their-relic'])
  })

  it('targets only a permanent card in its controller\'s graveyard with an imported enters trigger (Elvish Regrower)', () => {
    const g = game()
    g.seats[0].graveyardCards.push({ id: 'old-spell', name: 'Old Spell', type_line: 'Sorcery', ownerSeatId: 1 },
      permanent('old-bear', 1))
    const result = cast(g, 1, card('Elvish Regrower', 'regrower'))
    expect(result.ok, result.error).toBe(true)
    const entered = resolveTopOfStack(g.seats, g.state)
    fire(g, entered.events ?? [])
    expect(triggerTargetView(g.state)).toMatchObject({ targetKind: 'graveyardCard', candidateCards: [{ id: 'old-bear' }] })
    answer(g, 1, { value: 'old-bear' })
    resolveTop(g)
    expect(ids(g.seats[0].handCards)).toEqual(['old-bear'])
  })

  it('adds a fixed amount to a counted quantity in an imported spell (An-Havva Inn)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(permanent('my-green', 1))
    g.seats[1].battlefieldCards.push(permanent('their-green', 2), permanent('their-red', 2, { colors: ['R'] }))
    const result = cast(g, 1, card('An-Havva Inn', 'inn'))
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(g.seats[0].lifeTotal).toBe(23)
  })

  it('targets only a nonartifact creature with an imported spell (Go for the Throat)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('golem', 2, { type_line: 'Artifact Creature — Golem' }), permanent('bear', 2))
    expect(cast(g, 1, card('Go for the Throat', 'throat'), { targetCardId: 'golem' }).ok).toBe(false)
    const result = cast(g, 1, card('Go for the Throat', 'throat'), { targetCardId: 'bear' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['bear'])
  })

  it('fires an imported trigger when its source deals damage to a player (Abyssal Specter)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Abyssal Specter', 'specter'), permanent('bear', 1))
    g.seats[1].battlefieldCards.push(permanent('their-bear', 2))
    g.seats[1].handCards.push({ id: 'their-card', name: 'Their Card', type_line: 'Instant', ownerSeatId: 2 })
    expect(fire(g, [{ type: 'damage-dealt', sourceCardId: 'bear', targetSeatId: 2, amount: 2, combatDamage: true }])).toBe(0)
    expect(fire(g, [{ type: 'damage-dealt', sourceCardId: 'specter', targetCardId: 'their-bear', amount: 2, combatDamage: true }])).toBe(0)
    expect(fire(g, [{ type: 'damage-dealt', sourceCardId: 'specter', targetSeatId: 2, amount: 2, combatDamage: true }])).toBe(1)
    const resolved = resolveTopOfStack(g.seats, g.state)
    expect(resolved.ok, resolved.error).toBe(true)
    answer(g, 2, { value: 'their-card' })
    expect(g.seats[1].handCards).toEqual([])
    expect(ids(g.seats[1].graveyardCards)).toEqual(['their-card'])
  })

  it('targets only an artifact or creature with an imported spell (Putrefy)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('land', 2, { type_line: 'Land', power: undefined, toughness: undefined }),
      permanent('relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }))
    expect(cast(g, 1, card('Putrefy', 'putrefy'), { targetCardId: 'land' }).ok).toBe(false)
    const result = cast(g, 1, card('Putrefy', 'putrefy'), { targetCardId: 'relic' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['relic'])
  })

  it('fires an imported trigger only when an opponent\'s spell or ability targets its source (Mossdog)', () => {
    const g = game()
    const mossdog = card('Mossdog', 'mossdog')
    g.seats[0].battlefieldCards.push(mossdog)
    const targeted = (seatId: number) => ({ type: 'spell-targeted', cardId: 'mossdog', targetCardId: 'mossdog', seatId,
      spellCardId: `spell-${seatId}`, spellType: 'Instant', stackObjectId: `stack-${seatId}` })
    expect(fire(g, [targeted(1)])).toBe(0)
    expect(fire(g, [targeted(2)])).toBe(1)
    resolveTop(g)
    expect(mossdog.plusOneCounters).toBe(1)
  })

  it('uses its controller\'s life total as an imported quantity (Storm Herd)', () => {
    const g = game()
    g.seats[0].lifeTotal = 3
    const result = cast(g, 1, card('Storm Herd', 'herd'))
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(g.seats[0].battlefieldCards.map((entry: any) => entry.name)).toEqual(['Pegasus', 'Pegasus', 'Pegasus'])
  })

  it('uses its controller\'s graveyard size as an imported quantity (Ancestral Tribute)', () => {
    const g = game()
    g.seats[0].graveyardCards.push(permanent('a', 1), permanent('b', 1), permanent('c', 1))
    g.seats[1].graveyardCards.push(permanent('d', 2))
    const result = cast(g, 1, card('Ancestral Tribute', 'tribute'))
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(g.seats[0].lifeTotal).toBe(26)
  })

  it('returns a target artifact card from its controller\'s graveyard to the battlefield (Refurbish)', () => {
    const g = game()
    g.seats[0].graveyardCards.push(permanent('old-bear', 1),
      permanent('old-relic', 1, { type_line: 'Artifact', power: undefined, toughness: undefined }))
    expect(cast(g, 1, card('Refurbish', 'refurbish'), { targetCardId: 'old-bear' }).ok).toBe(false)
    const result = cast(g, 1, card('Refurbish', 'refurbish'), { targetCardId: 'old-relic' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[0].battlefieldCards)).toEqual(['old-relic'])
  })

  it('fires an imported Aura trigger when the enchanted creature damages an opponent (Curiosity)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(permanent('bear', 1), permanent('other', 1),
      card('Curiosity', 'curiosity', 1, { attachedToCardId: 'bear' }))
    expect(fire(g, [{ type: 'damage-dealt', sourceCardId: 'other', targetSeatId: 2, amount: 2 }])).toBe(0)
    expect(fire(g, [{ type: 'damage-dealt', sourceCardId: 'bear', targetSeatId: 1, amount: 2 }])).toBe(0)
    expect(fire(g, [{ type: 'damage-dealt', sourceCardId: 'bear', targetSeatId: 2, amount: 2 }])).toBe(1)
    resolveTopOfStack(g.seats, g.state)
    answer(g, 1, { value: 'yes' })
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('targets only a creature with toughness at most the limit with an imported spell (Strangling Soot)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('big', 2, { toughness: '4' }), permanent('small', 2, { toughness: '3' }))
    expect(cast(g, 1, card('Strangling Soot', 'soot'), { targetCardId: 'big' }).ok).toBe(false)
    const result = cast(g, 1, card('Strangling Soot', 'soot'), { targetCardId: 'small' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['small'])
  })

  it('targets only an artifact or land with an imported spell (Pillage)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('bear', 2), permanent('land', 2, { type_line: 'Land', power: undefined, toughness: undefined }))
    expect(cast(g, 1, card('Pillage', 'pillage'), { targetCardId: 'bear' }).ok).toBe(false)
    const result = cast(g, 1, card('Pillage', 'pillage'), { targetCardId: 'land' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['land'])
  })

  it('targets only an artifact or creature card in its controller\'s graveyard (Emergency Weld)', () => {
    const g = game()
    g.seats[0].graveyardCards.push({ id: 'old-spell', name: 'Old Spell', type_line: 'Sorcery', ownerSeatId: 1 },
      permanent('old-bear', 1))
    expect(cast(g, 1, card('Emergency Weld', 'weld'), { targetCardId: 'old-spell' }).ok).toBe(false)
    const result = cast(g, 1, card('Emergency Weld', 'weld'), { targetCardId: 'old-bear' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[0].handCards)).toEqual(['old-bear'])
    expect(g.seats[0].battlefieldCards.map((entry: any) => entry.name)).toEqual(['Soldier'])
  })

  it('counts its controller\'s opponents as an imported quantity (Tyranid Invasion)', () => {
    const g = game()
    const result = cast(g, 1, card('Tyranid Invasion', 'invasion'))
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(g.seats[0].battlefieldCards.map((entry: any) => entry.name)).toEqual(['Tyranid Warrior'])
  })

  it('targets only a creature or enchantment with an imported spell (Mortify)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }),
      permanent('aura', 2, { type_line: 'Enchantment', power: undefined, toughness: undefined }))
    expect(cast(g, 1, card('Mortify', 'mortify'), { targetCardId: 'relic' }).ok).toBe(false)
    const result = cast(g, 1, card('Mortify', 'mortify'), { targetCardId: 'aura' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['aura'])
  })

  it('makes the target player discard their hand with an imported spell (Wit\'s End)', () => {
    const g = game()
    g.seats[1].handCards.push({ id: 'a', name: 'A', type_line: 'Instant', ownerSeatId: 2 },
      { id: 'b', name: 'B', type_line: 'Land', ownerSeatId: 2 })
    const result = cast(g, 1, card("Wit's End", 'wits-end'), { targetSeatId: 2 })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(g.seats[1].handCards).toEqual([])
    expect(ids(g.seats[1].graveyardCards).sort()).toEqual(['a', 'b'])
  })

  it('targets only an untapped creature with an imported spell (Asphyxiate)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('tapped', 2, { rotation: 90 }), permanent('untapped', 2))
    expect(cast(g, 1, card('Asphyxiate', 'asphyxiate'), { targetCardId: 'tapped' }).ok).toBe(false)
    const result = cast(g, 1, card('Asphyxiate', 'asphyxiate'), { targetCardId: 'untapped' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['untapped'])
  })

  it('targets only a creature token with an imported ability (Dogged Hunter)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Dogged Hunter', 'hunter'))
    g.seats[1].battlefieldCards.push(permanent('card', 2), permanent('token', 2, { isToken: true }))
    expect(activateLandAbility(g.seats, g.state, 1, 'hunter', 0, 'card').ok).toBe(false)
    const activation = activateLandAbility(g.seats, g.state, 1, 'hunter', 0, 'token')
    expect(activation.ok, activation.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].battlefieldCards)).toEqual(['card'])
  })

  it('fires an imported trigger when any player casts a noncreature spell (Medusa, Inhuman Queen)', () => {
    const g = game()
    const medusa = card('Medusa, Inhuman Queen', 'medusa')
    g.seats[0].battlefieldCards.push(medusa)
    expect(fire(g, [spellCast('bear', 2, 'Creature — Bear')])).toBe(0)
    expect(fire(g, [spellCast('theirs', 2, 'Enchantment')])).toBe(1)
    resolveTop(g)
    expect(fire(g, [spellCast('mine', 1, 'Instant')])).toBe(1)
    resolveTop(g)
    expect(medusa.plusOneCounters).toBe(2)
  })

  it('fires an imported trigger only for creature spells an opponent casts (Straw Golem)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Straw Golem', 'golem'))
    expect(fire(g, [spellCast('mine', 1, 'Creature — Bear')])).toBe(0)
    expect(fire(g, [spellCast('theirs', 2, 'Instant')])).toBe(0)
    expect(fire(g, [spellCast('their-bear', 2, 'Creature — Bear')])).toBe(1)
    resolveTop(g)
    expect(ids(g.seats[0].graveyardCards)).toEqual(['golem'])
  })

  it('fires an imported trigger when a creature of its subtype that its controller controls deals combat damage to a player (Seafloor Oracle)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Seafloor Oracle', 'oracle'),
      permanent('merfolk', 1, { type_line: 'Creature — Merfolk' }), permanent('bear', 1))
    g.seats[1].battlefieldCards.push(permanent('their-merfolk', 2, { type_line: 'Creature — Merfolk' }))
    const damage = (sourceCardId: string, extra = {}) =>
      ({ type: 'damage-dealt', sourceCardId, targetSeatId: 2, amount: 1, combatDamage: true, ...extra })
    expect(fire(g, [damage('bear')])).toBe(0)
    expect(fire(g, [damage('their-merfolk', { targetSeatId: 1 })])).toBe(0)
    expect(fire(g, [damage('merfolk', { combatDamage: false })])).toBe(0)
    expect(fire(g, [damage('merfolk')])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported "first time each turn" trigger only once per turn (Angelic Cub)', () => {
    const g = game()
    const cub = card('Angelic Cub', 'cub')
    g.seats[0].battlefieldCards.push(cub)
    const targeted = (n: number) => ({ type: 'spell-targeted', cardId: 'cub', targetCardId: 'cub', seatId: 2,
      spellCardId: `spell-${n}`, spellType: 'Instant', stackObjectId: `stack-${n}` })
    expect(fire(g, [targeted(1)])).toBe(1)
    resolveTop(g)
    expect(fire(g, [targeted(2)])).toBe(0)
    expect(cub.plusOneCounters).toBe(1)
  })

  it('gives control of a target creature with an imported dies trigger (Keiga, the Tide Star)', () => {
    const g = game()
    g.seats[0].graveyardCards.push(card('Keiga, the Tide Star', 'keiga'))
    g.seats[1].battlefieldCards.push(permanent('their-bear', 2))
    expect(fire(g, [{ type: 'creature-died', cardId: 'keiga', seatId: 1, ownerSeatId: 1 }])).toBe(1)
    answer(g, 1, { value: 'their-bear' })
    resolveTop(g)
    expect(ids(g.seats[0].battlefieldCards)).toEqual(['their-bear'])
    expect(g.seats[1].battlefieldCards).toEqual([])
  })

  it('copies an imported Storm spell once for each spell cast before it this turn (Chatterstorm)', () => {
    const g = game()
    const filler = { speed: 'instant', manaCost: { generic: 0 }, instructions: [] }
    for (const id of ['first', 'second']) {
      g.seats[0].handCards.push({ id, name: `Filler ${id}`, type_line: 'Instant', ownerSeatId: 1 })
      expect(castSpell(g.seats, g.state, 1, id, filler).ok).toBe(true)
      resolveTop(g)
    }
    const chatterstorm = card('Chatterstorm', 'chatterstorm')
    g.seats[0].handCards.push(chatterstorm)
    const result = castSpell(g.seats, g.state, 1, chatterstorm.id, getCardSpellDefinition(chatterstorm), {},
      getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    expect(result.queuedTriggerCount).toBe(1)
    while (g.state.stack.length > 0) resolveTop(g)
    expect(g.seats[0].battlefieldCards.map((entry: any) => entry.name)).toEqual(['Squirrel', 'Squirrel', 'Squirrel'])
  })

  it('copies a targeted imported Storm spell with its target (Grapeshot)', () => {
    const g = game()
    const filler = { speed: 'instant', manaCost: { generic: 0 }, instructions: [] }
    g.seats[0].handCards.push({ id: 'first', name: 'Filler', type_line: 'Instant', ownerSeatId: 1 })
    expect(castSpell(g.seats, g.state, 1, 'first', filler).ok).toBe(true)
    resolveTop(g)
    const grapeshot = card('Grapeshot', 'grapeshot')
    g.seats[0].handCards.push(grapeshot)
    const result = castSpell(g.seats, g.state, 1, grapeshot.id, getCardSpellDefinition(grapeshot), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    expect(result.queuedTriggerCount).toBe(1)
    // ED4: the Storm copy may take a new target (702.40a); it keeps the opponent.
    while (g.state.stack.length > 0) {
      if (g.state.pendingKeywordChoice) expect(resolvePendingKeywordChoice(g.seats, g.state, 1, { value: 'keep' }).ok).toBe(true)
      else resolveTop(g)
    }
    expect(g.seats[1].lifeTotal).toBe(18)
  })

  it('fires an imported Valiant trigger the first time each turn a spell or ability its controller controls targets it (Seedglaive Mentor)', () => {
    const g = game()
    const mentor = card('Seedglaive Mentor', 'mentor')
    g.seats[0].battlefieldCards.push(mentor)
    const targeted = (seatId: number, n: number) => ({ type: 'spell-targeted', cardId: 'mentor', targetCardId: 'mentor',
      seatId, spellCardId: `spell-${n}`, spellType: 'Instant', stackObjectId: `stack-${n}` })
    expect(fire(g, [targeted(2, 1)])).toBe(0)
    expect(fire(g, [targeted(1, 2)])).toBe(1)
    resolveTop(g)
    expect(fire(g, [targeted(1, 3)])).toBe(0)
    expect(mentor.plusOneCounters).toBe(1)
  })

  it('fires an imported trigger when its source deals combat damage to an opponent (Mindscour Dragon)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Mindscour Dragon', 'dragon'))
    expect(fire(g, [{ type: 'damage-dealt', sourceCardId: 'dragon', targetSeatId: 2, amount: 4 }])).toBe(0)
    expect(fire(g, [{ type: 'damage-dealt', sourceCardId: 'dragon', targetSeatId: 2, amount: 4, combatDamage: true }])).toBe(1)
    answer(g, 1, { value: '2' })
    resolveTop(g)
    expect(g.seats[1].graveyardCards).toHaveLength(4)
  })

  it('uses the number of counters of a kind on its source as an imported quantity (Kjeldoran Javelineer)', () => {
    const g = game({ activeSeatId: 2, prioritySeatId: 1, step: 'declareBlockers',
      attackers: [{ cardId: 'attacker', defenderSeatId: 1 }], blockers: [] })
    g.seats[0].battlefieldCards.push(card('Kjeldoran Javelineer', 'javelineer', 1, { counters: { age: 2 } }))
    g.seats[1].battlefieldCards.push(permanent('attacker', 2, { toughness: '3' }))
    const activation = activateLandAbility(g.seats, g.state, 1, 'javelineer', 0, 'attacker')
    expect(activation.ok, activation.error).toBe(true)
    resolveTopOfStack(g.seats, g.state)
    expect(g.seats[1].battlefieldCards.find((entry: any) => entry.id === 'attacker').damageMarked).toBe(2)
  })

  it('applies an imported static only while all of its conditions hold (Sardian Cliffstomper)', () => {
    const power = (mountains: number, activeSeatId: number) => {
      const g = game({ activeSeatId })
      const stomper = card('Sardian Cliffstomper', 'stomper')
      g.seats[0].battlefieldCards.push(stomper, ...Array.from({ length: mountains }, (_, index) =>
        permanent(`mountain-${index}`, 1, { type_line: 'Basic Land — Mountain', power: undefined, toughness: undefined })))
      refreshBattlefieldRuleEffects(g.seats, g.state)
      return deriveCardCharacteristics(stomper, g.state.continuousEffects, g.seats, g.state).power
    }
    // A 0/4: +X/+0 for X Mountains, only on its controller's turn with four or more.
    expect(power(4, 1)).toBe(4)
    expect(power(5, 1)).toBe(5)
    expect(power(3, 1)).toBe(0)
    expect(power(4, 2)).toBe(0)
  })

  it('fires an imported Aura trigger when the enchanted creature becomes a target (Illusionary Armor)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(permanent('bear', 1), permanent('other', 1),
      card('Illusionary Armor', 'armor', 1, { attachedToCardId: 'bear' }))
    const targeted = (cardId: string) => ({ type: 'spell-targeted', cardId, targetCardId: cardId, seatId: 2,
      spellCardId: 'spell', spellType: 'Instant', stackObjectId: 'stack' })
    expect(fire(g, [targeted('other')])).toBe(0)
    expect(fire(g, [targeted('bear')])).toBe(1)
    resolveTop(g)
    expect(ids(g.seats[0].graveyardCards)).toEqual(['armor'])
  })

  it('fires an imported trigger when an artifact its controller controls enters, its own entry included (Fateful Discovery)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Fateful Discovery', 'discovery'),
      permanent('relic', 1, { type_line: 'Artifact', power: undefined, toughness: undefined }), permanent('bear', 1))
    g.seats[1].battlefieldCards.push(permanent('their-relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }))
    const entered = (cardId: string, seatId: number, typeLine: string) => ({ type: 'permanent-entered', cardId, seatId, typeLine })
    expect(fire(g, [entered('bear', 1, 'Creature — Bear')])).toBe(0)
    expect(fire(g, [entered('their-relic', 2, 'Artifact')])).toBe(0)
    expect(fire(g, [entered('relic', 1, 'Artifact')])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported Constellation trigger when an enchantment its controller controls enters (Nexus Wardens)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Nexus Wardens', 'wardens'),
      permanent('aura', 1, { type_line: 'Enchantment', power: undefined, toughness: undefined }))
    g.seats[1].battlefieldCards.push(permanent('their-aura', 2, { type_line: 'Enchantment', power: undefined, toughness: undefined }))
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'their-aura', seatId: 2, typeLine: 'Enchantment' }])).toBe(0)
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'aura', seatId: 1, typeLine: 'Enchantment' }])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].lifeTotal).toBe(22)
  })

  it('fires an imported trigger when a creature its controller controls enters (Ajani\'s Welcome)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card("Ajani's Welcome", 'welcome'), permanent('bear', 1),
      permanent('land', 1, { type_line: 'Land', power: undefined, toughness: undefined }))
    g.seats[1].battlefieldCards.push(permanent('their-bear', 2))
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'land', seatId: 1, typeLine: 'Land' }])).toBe(0)
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'their-bear', seatId: 2, typeLine: 'Creature — Bear' }])).toBe(0)
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'bear', seatId: 1, typeLine: 'Creature — Bear' }])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].lifeTotal).toBe(21)
  })

  it('fires an imported trigger when its source attacks and isn\'t blocked (Eternal of Harsh Truths)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Eternal of Harsh Truths', 'eternal'), permanent('bear', 1))
    expect(fire(g, [{ type: 'attacker-unblocked', cardId: 'bear', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])).toBe(0)
    expect(fire(g, [{ type: 'attacker-unblocked', cardId: 'eternal', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported trigger only for enchantment spells its controller casts (Enchantress\'s Presence)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card("Enchantress's Presence", 'presence'))
    expect(fire(g, [spellCast('bear', 1, 'Creature — Bear')])).toBe(0)
    expect(fire(g, [spellCast('their-aura', 2, 'Enchantment — Aura')])).toBe(0)
    expect(fire(g, [spellCast('aura', 1, 'Enchantment — Aura')])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported trigger only for artifact spells its controller casts (Vedalken Archmage)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Vedalken Archmage', 'archmage'))
    expect(fire(g, [spellCast('instant', 1, 'Instant')])).toBe(0)
    expect(fire(g, [spellCast('their-relic', 2, 'Artifact')])).toBe(0)
    expect(fire(g, [spellCast('golem', 1, 'Artifact Creature — Golem')])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported trigger only for its controller\'s second spell each turn (Jori En, Ruin Diver)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Jori En, Ruin Diver', 'jori'))
    const nth = (cardId: string, seatId: number, n: number) => ({ ...spellCast(cardId, seatId, 'Instant'), spellNumberThisTurn: n })
    expect(fire(g, [nth('first', 1, 1)])).toBe(0)
    expect(fire(g, [nth('their-second', 2, 2)])).toBe(0)
    expect(fire(g, [nth('second', 1, 2)])).toBe(1)
    resolveTop(g)
    expect(fire(g, [nth('third', 1, 3)])).toBe(0)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported trigger when another creature enters under any player\'s control (Soul Warden)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Soul Warden', 'warden'), permanent('land', 1, { type_line: 'Land', power: undefined, toughness: undefined }))
    g.seats[1].battlefieldCards.push(permanent('their-bear', 2))
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'warden', seatId: 1, typeLine: 'Creature — Human Cleric' }])).toBe(0)
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'land', seatId: 1, typeLine: 'Land' }])).toBe(0)
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'their-bear', seatId: 2, typeLine: 'Creature — Bear' }])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].lifeTotal).toBe(21)
  })

  it('fires an imported trigger when a creature its controller controls dies (Dark Prophecy)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Dark Prophecy', 'prophecy'))
    expect(fire(g, [{ type: 'creature-died', cardId: 'their-bear', seatId: 2, ownerSeatId: 2, typeLine: 'Creature — Bear' }])).toBe(0)
    expect(fire(g, [{ type: 'creature-died', cardId: 'my-token', seatId: 1, ownerSeatId: 1, typeLine: 'Creature — Bear', isToken: true }])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
    expect(g.seats[0].lifeTotal).toBe(19)
  })

  it('fires an imported trigger only when a nontoken creature its controller controls dies (Golgari Germination)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Golgari Germination', 'germination'))
    expect(fire(g, [{ type: 'creature-died', cardId: 'my-token', seatId: 1, ownerSeatId: 1, typeLine: 'Creature — Saproling', isToken: true }])).toBe(0)
    expect(fire(g, [{ type: 'creature-died', cardId: 'their-bear', seatId: 2, ownerSeatId: 2, typeLine: 'Creature — Bear' }])).toBe(0)
    expect(fire(g, [{ type: 'creature-died', cardId: 'my-bear', seatId: 1, ownerSeatId: 1, typeLine: 'Creature — Bear' }])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].battlefieldCards.map((entry: any) => entry.name)).toContain('Saproling')
  })

  it('fires an imported trigger when any creature dies (Moonlit Wake)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Moonlit Wake', 'wake'))
    expect(fire(g, [{ type: 'creature-died', cardId: 'their-bear', seatId: 2, ownerSeatId: 2, typeLine: 'Creature — Bear' }])).toBe(1)
    resolveTop(g)
    expect(fire(g, [{ type: 'creature-died', cardId: 'my-bear', seatId: 1, ownerSeatId: 1, typeLine: 'Creature — Bear' }])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].lifeTotal).toBe(22)
  })

  it('fires an imported trigger only when a creature an opponent controls dies (Malakir Cullblade)', () => {
    const g = game()
    const cullblade = card('Malakir Cullblade', 'cullblade')
    g.seats[0].battlefieldCards.push(cullblade)
    expect(fire(g, [{ type: 'creature-died', cardId: 'my-bear', seatId: 1, ownerSeatId: 1, typeLine: 'Creature — Bear' }])).toBe(0)
    expect(fire(g, [{ type: 'creature-died', cardId: 'their-bear', seatId: 2, ownerSeatId: 2, typeLine: 'Creature — Bear' }])).toBe(1)
    resolveTop(g)
    expect(cullblade.plusOneCounters).toBe(1)
  })

  it('fires an imported "cycle or discard" trigger once for a discard and once for a cycle (Shadowstorm Vizier)', () => {
    const g = game()
    const vizier = card('Shadowstorm Vizier', 'vizier')
    g.seats[0].battlefieldCards.push(vizier)
    expect(fire(g, [{ type: 'card-discarded', cardId: 'their-card', seatId: 2 }])).toBe(0)
    expect(fire(g, [{ type: 'card-discarded', cardId: 'my-card', seatId: 1 }])).toBe(1)
    resolveTop(g)
    // Cycling discards the card (702.29a): one trigger, not two.
    // With its catalog Cycling cost, as a deck import gives the card (server/deck-cards.mjs).
    const gildedLight = { ...structuredClone(cards.get('Gilded Light')), id: 'gilded-light', ownerSeatId: 1,
      keywordCosts: { Cycling: { generic: 2 } } }
    g.seats[0].handCards.push(gildedLight)
    const cycled = cycleCard(g.seats, g.state, 1, gildedLight.id, getBattlefieldTriggeredAbilities, 'cycling')
    expect(cycled.ok, cycled.error).toBe(true)
    expect(cycled.queuedTriggerCount).toBe(1)
    while (g.state.stack.length > 0) resolveTop(g)
    // A 1/3 with +1/+1 twice.
    expect(deriveCardCharacteristics(vizier, g.state.continuousEffects, g.seats, g.state)).toMatchObject({ power: 3, toughness: 5 })
  })

  it('fires an imported trigger only when its source attacks alone (Lunk Errant)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Lunk Errant', 'lunk'), permanent('bear', 1))
    expect(fire(g, [{ type: 'creature-attacks', cardId: 'lunk', seatId: 1, attackIndex: 0, attackCount: 2, defenderSeatId: 2 }])).toBe(0)
    expect(fire(g, [{ type: 'creature-attacks-alone', cardId: 'bear', seatId: 1 }])).toBe(0)
    expect(fire(g, [{ type: 'creature-attacks-alone', cardId: 'lunk', seatId: 1 }])).toBe(1)
    resolveTop(g)
    expect(deriveCardCharacteristics(g.seats[0].battlefieldCards[0], g.state.continuousEffects, g.seats, g.state))
      .toMatchObject({ power: 5, toughness: 5, keywords: expect.arrayContaining(['Trample']) })
  })

  it('fires an imported trigger when a Dragon its controller controls attacks (Utvara Hellkite)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Utvara Hellkite', 'hellkite'), permanent('bear', 1),
      permanent('drake', 1, { type_line: 'Creature — Dragon' }))
    g.seats[1].battlefieldCards.push(permanent('their-dragon', 2, { type_line: 'Creature — Dragon' }))
    const attacks = (cardId: string, seatId: number) =>
      ({ type: 'creature-attacks', cardId, seatId, attackIndex: 0, attackCount: 1, defenderSeatId: 3 - seatId })
    expect(fire(g, [attacks('bear', 1)])).toBe(0)
    expect(fire(g, [attacks('their-dragon', 2)])).toBe(0)
    expect(fire(g, [attacks('drake', 1)])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].battlefieldCards.filter((entry: any) => entry.name === 'Dragon')).toHaveLength(1)
  })

  it('fires an imported trigger when another artifact its controller controls enters (Glaze Fiend)', () => {
    const g = game()
    const fiend = card('Glaze Fiend', 'fiend')
    g.seats[0].battlefieldCards.push(fiend, permanent('relic', 1, { type_line: 'Artifact', power: undefined, toughness: undefined }))
    g.seats[1].battlefieldCards.push(permanent('their-relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }))
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'fiend', seatId: 1, typeLine: 'Artifact Creature — Illusion' }])).toBe(0)
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'their-relic', seatId: 2, typeLine: 'Artifact' }])).toBe(0)
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'relic', seatId: 1, typeLine: 'Artifact' }])).toBe(1)
    resolveTop(g)
    expect(deriveCardCharacteristics(fiend, g.state.continuousEffects, g.seats, g.state)).toMatchObject({ power: 2, toughness: 3 })
  })

  it('lets the controller of a dying imported creature draw when it chooses to (Oculus)', () => {
    const g = game()
    g.seats[0].graveyardCards.push(card('Oculus', 'oculus'))
    expect(fire(g, [{ type: 'creature-died', cardId: 'oculus', seatId: 1, ownerSeatId: 1, typeLine: 'Creature — Homunculus' }])).toBe(1)
    resolveTopOfStack(g.seats, g.state)
    answer(g, 1, { value: 'yes' })
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported trigger at the beginning of each combat while its condition holds (Stampede Rider)', () => {
    const g = game({ activeSeatId: 2 })
    const rider = card('Stampede Rider', 'rider')
    g.seats[0].battlefieldCards.push(rider)
    expect(fire(g, [{ type: 'beginning-of-combat', seatId: 2 }])).toBe(0)
    g.seats[0].battlefieldCards.push(permanent('big', 1, { power: '4' }))
    expect(fire(g, [{ type: 'beginning-of-combat', seatId: 2 }])).toBe(1)
    resolveTop(g)
    expect(deriveCardCharacteristics(rider, g.state.continuousEffects, g.seats, g.state).power).toBe(Number(rider.power) + 1)
  })

  it('makes the targeted player, or the targeted planeswalker\'s controller, discard once (Blightning)', () => {
    const atPlayer = game()
    atPlayer.seats[1].handCards.push(...['a', 'b', 'c'].map((id) => ({ id, name: id, type_line: 'Instant', ownerSeatId: 2 })))
    const cast1 = cast(atPlayer, 1, card('Blightning', 'blightning'), { targetSeatId: 2 })
    expect(cast1.ok, cast1.error).toBe(true)
    resolveTopOfStack(atPlayer.seats, atPlayer.state)
    while (atPlayer.state.pendingKeywordChoice) {
      answer(atPlayer, 2, { value: atPlayer.state.pendingKeywordChoice.decision.options[0].value })
    }
    expect(atPlayer.seats[1].lifeTotal).toBe(17)
    expect(atPlayer.seats[1].handCards).toHaveLength(1)

    const atWalker = game()
    atWalker.seats[1].battlefieldCards.push(permanent('walker', 2, { type_line: 'Legendary Planeswalker — Jace',
      power: undefined, toughness: undefined, loyalty: '5', numberCounter: 5 }))
    atWalker.seats[1].handCards.push(...['a', 'b', 'c'].map((id) => ({ id, name: id, type_line: 'Instant', ownerSeatId: 2 })))
    const cast2 = cast(atWalker, 1, card('Blightning', 'blightning'), { targetCardId: 'walker' })
    expect(cast2.ok, cast2.error).toBe(true)
    resolveTopOfStack(atWalker.seats, atWalker.state)
    while (atWalker.state.pendingKeywordChoice) {
      answer(atWalker, 2, { value: atWalker.state.pendingKeywordChoice.decision.options[0].value })
    }
    expect(atWalker.seats[1].lifeTotal).toBe(20)
    expect(atWalker.seats[1].handCards).toHaveLength(1)
  })

  it('makes the damaged creature\'s controller lose life (Rakdos Ickspitter)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Rakdos Ickspitter', 'ickspitter'))
    g.seats[1].battlefieldCards.push(permanent('bear', 2))
    const activation = activateLandAbility(g.seats, g.state, 1, 'ickspitter', 0, 'bear')
    expect(activation.ok, activation.error).toBe(true)
    resolveTop(g)
    expect(g.seats[1].lifeTotal).toBe(19)
    expect(g.seats[0].lifeTotal).toBe(20)
  })

  it('fires an imported trigger on its controller\'s second card drawn each turn only (Erudite Wizard)', () => {
    const g = game()
    const wizard = card('Erudite Wizard', 'wizard')
    g.seats[0].battlefieldCards.push(wizard)
    expect(fire(g, [{ type: 'card-drawn', cardId: 'their-1', seatId: 2 }])).toBe(0)
    expect(fire(g, [{ type: 'card-drawn', cardId: 'their-2', seatId: 2 }])).toBe(0)
    expect(fire(g, [{ type: 'card-drawn', cardId: 'my-1', seatId: 1 }])).toBe(0)
    expect(fire(g, [{ type: 'card-drawn', cardId: 'my-2', seatId: 1 }])).toBe(1)
    resolveTop(g)
    expect(fire(g, [{ type: 'card-drawn', cardId: 'my-3', seatId: 1 }])).toBe(0)
    expect(wizard.plusOneCounters).toBe(1)
  })

  it('fires an imported "when you cycle this card" trigger from the graveyard (Windcaller Aven)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(permanent('bear', 1))
    // With its catalog Cycling cost, as a deck import gives the card (server/deck-cards.mjs).
    const aven = card('Windcaller Aven', 'aven', 1, { keywordCosts: { Cycling: { blue: 1 } } })
    g.seats[0].handCards.push(aven)
    const cycled = cycleCard(g.seats, g.state, 1, aven.id, getBattlefieldTriggeredAbilities, 'cycling')
    expect(cycled.ok, cycled.error).toBe(true)
    expect(cycled.queuedTriggerCount).toBe(1)
    answer(g, 1, { value: 'bear' })
    while (g.state.stack.length > 0) resolveTop(g)
    expect(deriveCardCharacteristics(g.seats[0].battlefieldCards[0], g.state.continuousEffects, g.seats, g.state).keywords)
      .toContain('Flying')
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported trigger whenever any player cycles a card (Stoic Champion)', () => {
    const g = game()
    const champion = card('Stoic Champion', 'champion')
    g.seats[0].battlefieldCards.push(champion)
    expect(fire(g, [{ type: 'card-cycled', cardId: 'theirs', seatId: 2 }])).toBe(1)
    resolveTop(g)
    expect(fire(g, [{ type: 'card-discarded', cardId: 'discarded', seatId: 2 }])).toBe(0)
    expect(deriveCardCharacteristics(champion, g.state.continuousEffects, g.seats, g.state))
      .toMatchObject({ power: Number(champion.power) + 2, toughness: Number(champion.toughness) + 2 })
  })

  it('fires an imported trigger only when an opponent discards a card (Nath of the Gilt-Leaf)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Nath of the Gilt-Leaf', 'nath'))
    expect(fire(g, [{ type: 'card-discarded', cardId: 'mine', seatId: 1 }])).toBe(0)
    expect(fire(g, [{ type: 'card-discarded', cardId: 'theirs', seatId: 2 }])).toBe(1)
    resolveTopOfStack(g.seats, g.state)
    answer(g, 1, { value: 'yes' })
    expect(g.seats[0].battlefieldCards.map((entry: any) => entry.name)).toContain('Elf Warrior')
  })

  it('fires an imported trigger only for its controller\'s spells with mana value 4 or more (Tanufel Rimespeaker)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Tanufel Rimespeaker', 'rimespeaker'))
    const cast = (cardId: string, seatId: number, manaValue: number) => ({ ...spellCast(cardId, seatId, 'Sorcery'), manaValue })
    expect(fire(g, [cast('three', 1, 3)])).toBe(0)
    expect(fire(g, [cast('their-four', 2, 4)])).toBe(0)
    expect(fire(g, [cast('four', 1, 4)])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported trigger only for its controller\'s spells with mana value 5 or more (Stormkeld Prowler)', () => {
    const g = game()
    const prowler = card('Stormkeld Prowler', 'prowler')
    g.seats[0].battlefieldCards.push(prowler)
    const cast = (cardId: string, manaValue: number) => ({ ...spellCast(cardId, 1, 'Sorcery'), manaValue })
    expect(fire(g, [cast('four', 4)])).toBe(0)
    expect(fire(g, [cast('five', 5)])).toBe(1)
    resolveTop(g)
    expect(prowler.plusOneCounters).toBe(2)
  })

  it('fires an imported trigger when a Dragon its controller controls enters (Teeming Dragonstorm)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Teeming Dragonstorm', 'dragonstorm'), permanent('bear', 1),
      permanent('drake', 1, { type_line: 'Creature — Dragon' }))
    g.seats[1].battlefieldCards.push(permanent('their-dragon', 2, { type_line: 'Creature — Dragon' }))
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'bear', seatId: 1, typeLine: 'Creature — Bear' }])).toBe(0)
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'their-dragon', seatId: 2, typeLine: 'Creature — Dragon' }])).toBe(0)
    expect(fire(g, [{ type: 'permanent-entered', cardId: 'drake', seatId: 1, typeLine: 'Creature — Dragon' }])).toBe(1)
    resolveTop(g)
    expect(ids(g.seats[0].handCards)).toEqual(['dragonstorm'])
  })

  it('fires an imported Magecraft trigger when its controller casts or copies an instant or sorcery (Archmage Emeritus)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Archmage Emeritus', 'archmage'))
    const copied = (seatId: number, spellType: string) => ({ type: 'spell-copied', seatId, sourceCardId: 'spell',
      stackObjectId: `copy-${seatId}-${spellType}`, targetCardIds: [], spellType, spellColors: [] })
    expect(fire(g, [spellCast('bear', 1, 'Creature — Bear')])).toBe(0)
    expect(fire(g, [spellCast('their-instant', 2, 'Instant')])).toBe(0)
    expect(fire(g, [copied(2, 'Sorcery')])).toBe(0)
    expect(fire(g, [spellCast('instant', 1, 'Instant')])).toBe(1)
    resolveTop(g)
    expect(fire(g, [copied(1, 'Sorcery')])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(2)
  })

  it('targets only another creature with an imported "another target creature" ability (Hotfoot Gnome)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Hotfoot Gnome', 'gnome'), permanent('bear', 1))
    expect(activateLandAbility(g.seats, g.state, 1, 'gnome', 0, 'gnome').ok).toBe(false)
    const activation = activateLandAbility(g.seats, g.state, 1, 'gnome', 0, 'bear')
    expect(activation.ok, activation.error).toBe(true)
    resolveTop(g)
    expect(deriveCardCharacteristics(g.seats[0].battlefieldCards[1], g.state.continuousEffects, g.seats, g.state).keywords)
      .toContain('Haste')
  })

  it('offers only other creatures to an imported "another target creature" trigger (Keen-Eyed Raven)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(permanent('bear', 1))
    const result = cast(g, 1, card('Keen-Eyed Raven', 'raven'))
    expect(result.ok, result.error).toBe(true)
    const entered = resolveTopOfStack(g.seats, g.state)
    fire(g, entered.events ?? [])
    expect(triggerTargetView(g.state)?.candidateCards.map((entry: any) => entry.id)).toEqual(['bear'])
    answer(g, 1, { value: 'bear' })
    resolveTop(g)
    expect(g.seats[0].battlefieldCards.find((entry: any) => entry.id === 'bear').plusOneCounters).toBe(1)
  })

  it('targets only a nonbasic land with an imported ability (Dwarven Miner)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Dwarven Miner', 'miner'))
    g.seats[1].battlefieldCards.push(permanent('forest', 2, { type_line: 'Basic Land — Forest', power: undefined, toughness: undefined }),
      permanent('dual', 2, { type_line: 'Land — Forest Island', power: undefined, toughness: undefined }))
    expect(activateLandAbility(g.seats, g.state, 1, 'miner', 0, 'forest').ok).toBe(false)
    const activation = activateLandAbility(g.seats, g.state, 1, 'miner', 0, 'dual')
    expect(activation.ok, activation.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['dual'])
  })

  it('targets only a noncreature permanent with an imported spell (Bramblecrush)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('bear', 2),
      permanent('relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }))
    expect(cast(g, 1, card('Bramblecrush', 'bramblecrush'), { targetCardId: 'bear' }).ok).toBe(false)
    const result = cast(g, 1, card('Bramblecrush', 'bramblecrush'), { targetCardId: 'relic' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['relic'])
  })

  it('targets only a creature of the required type with an imported spell (Tunnel)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('bear', 2),
      permanent('wall', 2, { type_line: 'Creature — Wall', keywords: ['Defender'], toughness: '4' }))
    expect(cast(g, 1, card('Tunnel', 'tunnel'), { targetCardId: 'bear' }).ok).toBe(false)
    const result = cast(g, 1, card('Tunnel', 'tunnel'), { targetCardId: 'wall' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['wall'])
  })

  it('deals damage to a target opponent with an imported ability (Deadeye Duelist)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Deadeye Duelist', 'duelist'))
    expect(activateLandAbility(g.seats, g.state, 1, 'duelist', 0, undefined, undefined, 1).ok).toBe(false)
    const activation = activateLandAbility(g.seats, g.state, 1, 'duelist', 0, undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    resolveTop(g)
    expect(g.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 19])
  })

  it('targets only an artifact, creature or land with an imported spell (Mind Games)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('aura', 2, { type_line: 'Enchantment', power: undefined, toughness: undefined }),
      permanent('land', 2, { type_line: 'Land', power: undefined, toughness: undefined }))
    expect(cast(g, 1, card('Mind Games', 'mind-games'), { targetCardId: 'aura' }).ok).toBe(false)
    const result = cast(g, 1, card('Mind Games', 'mind-games'), { targetCardId: 'land' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(g.seats[1].battlefieldCards.find((entry: any) => entry.id === 'land').rotation).toBe(90)
  })

  it('targets only a creature or Vehicle with an imported spell (Spin Out)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }),
      permanent('vehicle', 2, { type_line: 'Artifact — Vehicle', power: '3', toughness: '3' }))
    expect(cast(g, 1, card('Spin Out', 'spin-out'), { targetCardId: 'relic' }).ok).toBe(false)
    const result = cast(g, 1, card('Spin Out', 'spin-out'), { targetCardId: 'vehicle' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['vehicle'])
  })

  it('targets only an Equipment with an imported spell (Turn to Dust)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }),
      permanent('sword', 2, { type_line: 'Artifact — Equipment', power: undefined, toughness: undefined }))
    expect(cast(g, 1, card('Turn to Dust', 'dust'), { targetCardId: 'relic' }).ok).toBe(false)
    const result = cast(g, 1, card('Turn to Dust', 'dust'), { targetCardId: 'sword' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['sword'])
  })

  it('targets only an artifact creature with an imported ability (Chandler)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Chandler', 'chandler'))
    g.seats[1].battlefieldCards.push(permanent('bear', 2), permanent('golem', 2, { type_line: 'Artifact Creature — Golem' }))
    expect(activateLandAbility(g.seats, g.state, 1, 'chandler', 0, 'bear').ok).toBe(false)
    const activation = activateLandAbility(g.seats, g.state, 1, 'chandler', 0, 'golem')
    expect(activation.ok, activation.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['golem'])
  })

  it('targets only a creature its caster owns with an imported spell (Saving Grasp)', () => {
    const g = game()
    // A creature the caster owns but the opponent controls, and one the opponent owns.
    g.seats[1].battlefieldCards.push(permanent('stolen', 1), permanent('theirs', 2))
    expect(cast(g, 1, card('Saving Grasp', 'grasp'), { targetCardId: 'theirs' }).ok).toBe(false)
    const result = cast(g, 1, card('Saving Grasp', 'grasp'), { targetCardId: 'stolen' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[0].handCards)).toContain('stolen')
  })

  it('targets only a legendary creature with an imported spell (Hero\'s Demise)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('bear', 2), permanent('hero', 2, { type_line: 'Legendary Creature — Human' }))
    expect(cast(g, 1, card("Hero's Demise", 'demise'), { targetCardId: 'bear' }).ok).toBe(false)
    const result = cast(g, 1, card("Hero's Demise", 'demise'), { targetCardId: 'hero' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['hero'])
  })

  it('targets only a nonlegendary creature with an imported spell (Cast Down)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('hero', 2, { type_line: 'Legendary Creature — Human' }), permanent('bear', 2))
    expect(cast(g, 1, card('Cast Down', 'cast-down'), { targetCardId: 'hero' }).ok).toBe(false)
    const result = cast(g, 1, card('Cast Down', 'cast-down'), { targetCardId: 'bear' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['bear'])
  })

  it('targets only a creature with mana value at least the limit with an imported spell (Epic Downfall)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('cheap', 2, { cmc: 2 }), permanent('big', 2, { cmc: 5 }))
    expect(cast(g, 1, card('Epic Downfall', 'downfall'), { targetCardId: 'cheap' }).ok).toBe(false)
    const result = cast(g, 1, card('Epic Downfall', 'downfall'), { targetCardId: 'big' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].exileCards)).toEqual(['big'])
  })

  it('targets only a creature with mana value at most the limit on the battlefield (Smother)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('big', 2, { cmc: 5 }), permanent('cheap', 2, { cmc: 3 }))
    expect(cast(g, 1, card('Smother', 'smother'), { targetCardId: 'big' }).ok).toBe(false)
    const result = cast(g, 1, card('Smother', 'smother'), { targetCardId: 'cheap' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['cheap'])
  })

  it('targets only a creature of the required color with an imported spell (Dark Betrayal)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('green', 2), permanent('black', 2, { colors: ['B'] }))
    expect(cast(g, 1, card('Dark Betrayal', 'betrayal'), { targetCardId: 'green' }).ok).toBe(false)
    const result = cast(g, 1, card('Dark Betrayal', 'betrayal'), { targetCardId: 'black' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['black'])
  })

  it('targets only a creature without the excluded color with an imported spell (Sunlance)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('white', 2, { colors: ['W'] }), permanent('green', 2))
    expect(cast(g, 1, card('Sunlance', 'sunlance'), { targetCardId: 'white' }).ok).toBe(false)
    const result = cast(g, 1, card('Sunlance', 'sunlance'), { targetCardId: 'green' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['green'])
  })

  it('targets only a permanent of the required color with an imported ability (Northern Paladin)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Northern Paladin', 'paladin'))
    g.seats[1].battlefieldCards.push(permanent('green', 2),
      permanent('black-relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined, colors: ['B'] }))
    expect(activateLandAbility(g.seats, g.state, 1, 'paladin', 0, 'green').ok).toBe(false)
    const activation = activateLandAbility(g.seats, g.state, 1, 'paladin', 0, 'black-relic')
    expect(activation.ok, activation.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['black-relic'])
  })

  it('deals damage to a target player who then discards with an imported spell (Ozai\'s Cruelty)', () => {
    const g = game()
    g.seats[1].handCards.push(...['a', 'b', 'c'].map((id) => ({ id, name: id, type_line: 'Instant', ownerSeatId: 2 })))
    const result = cast(g, 1, card("Ozai's Cruelty", 'cruelty'), { targetSeatId: 2 })
    expect(result.ok, result.error).toBe(true)
    resolveTopOfStack(g.seats, g.state)
    while (g.state.pendingKeywordChoice) answer(g, 2, { value: g.state.pendingKeywordChoice.decision.options[0].value })
    expect(g.seats[1].lifeTotal).toBe(18)
    expect(g.seats[1].handCards).toHaveLength(1)
  })

  it('makes a target opponent mill with an imported spell (Mind Sculpt)', () => {
    const g = game()
    expect(cast(g, 1, card('Mind Sculpt', 'sculpt'), { targetSeatId: 1 }).ok).toBe(false)
    const result = cast(g, 1, card('Mind Sculpt', 'sculpt'), { targetSeatId: 2 })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(g.seats[1].graveyardCards).toHaveLength(5)
    expect(g.seats[1].mainDeck).toHaveLength(0)
  })

  it('targets only a sorcery card in its controller\'s graveyard with an imported spell (Déjà Vu)', () => {
    const g = game()
    g.seats[0].graveyardCards.push({ id: 'old-instant', name: 'Old Instant', type_line: 'Instant', ownerSeatId: 1 },
      { id: 'old-sorcery', name: 'Old Sorcery', type_line: 'Sorcery', ownerSeatId: 1 })
    expect(cast(g, 1, card('Déjà Vu', 'deja-vu'), { targetCardId: 'old-instant' }).ok).toBe(false)
    const result = cast(g, 1, card('Déjà Vu', 'deja-vu'), { targetCardId: 'old-sorcery' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[0].handCards)).toEqual(['old-sorcery'])
  })

  it('targets only a land card in its controller\'s graveyard with an imported trigger (Cartographer)', () => {
    const g = game()
    g.seats[0].graveyardCards.push(permanent('old-bear', 1),
      { id: 'old-land', name: 'Old Land', type_line: 'Land', ownerSeatId: 1 })
    const result = cast(g, 1, card('Cartographer', 'cartographer'))
    expect(result.ok, result.error).toBe(true)
    const entered = resolveTopOfStack(g.seats, g.state)
    fire(g, entered.events ?? [])
    expect(triggerTargetView(g.state)?.candidateCards.map((entry: any) => entry.id)).toEqual(['old-land'])
    answer(g, 1, { value: 'old-land' })
    resolveTopOfStack(g.seats, g.state)
    answer(g, 1, { value: 'yes' })
    expect(ids(g.seats[0].handCards)).toEqual(['old-land'])
  })

  it('fires an imported trigger at the beginning of its controller\'s precombat main phase (Four Knocks)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Four Knocks', 'knocks'))
    expect(fire(g, [{ type: 'first-main-phase-begins', seatId: 2 }])).toBe(0)
    expect(fire(g, [{ type: 'first-main-phase-begins', seatId: 1 }])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported trigger at the beginning of its controller\'s draw step (Avaricious Dragon)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Avaricious Dragon', 'dragon'))
    expect(fire(g, [{ type: 'draw-step-begins', seatId: 2 }])).toBe(0)
    expect(fire(g, [{ type: 'draw-step-begins', seatId: 1 }])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('lets an imported "activate only once each turn" ability be activated once per turn (Call the Bloodline)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Call the Bloodline', 'bloodline'))
    g.seats[0].handCards.push(...['a', 'b'].map((id) => ({ id, name: id, type_line: 'Instant', ownerSeatId: 1 })))
    const first = activateLandAbility(g.seats, g.state, 1, 'bloodline', 0, undefined, undefined, undefined, 'a')
    expect(first.ok, first.error).toBe(true)
    resolveTop(g)
    expect(g.seats[0].battlefieldCards.map((entry: any) => entry.name)).toContain('Vampire Knight')
    expect(activateLandAbility(g.seats, g.state, 1, 'bloodline', 0, undefined, undefined, undefined, 'b').ok).toBe(false)
  })

  it('fires an imported trigger when a player casts a spell of its color, through a real cast (Bog Gnarr)', () => {
    const g = game()
    const gnarr = card('Bog Gnarr', 'gnarr')
    g.seats[0].battlefieldCards.push(gnarr)
    const filler = { speed: 'instant', manaCost: { generic: 0 }, instructions: [] }
    g.seats[1].handCards.push({ id: 'green-spell', name: 'Green Spell', type_line: 'Instant', colors: ['G'], ownerSeatId: 2 },
      { id: 'black-spell', name: 'Black Spell', type_line: 'Instant', colors: ['B'], ownerSeatId: 2 })
    g.state.prioritySeatId = 2
    const green = castSpell(g.seats, g.state, 2, 'green-spell', filler, {}, getBattlefieldTriggeredAbilities)
    expect(green.ok, green.error).toBe(true)
    expect(green.queuedTriggerCount ?? 0).toBe(0)
    g.state.prioritySeatId = 2
    const black = castSpell(g.seats, g.state, 2, 'black-spell', filler, {}, getBattlefieldTriggeredAbilities)
    expect(black.ok, black.error).toBe(true)
    expect(black.queuedTriggerCount).toBe(1)
    resolveTop(g)
    expect(deriveCardCharacteristics(gnarr, g.state.continuousEffects, g.seats, g.state))
      .toMatchObject({ power: Number(gnarr.power) + 2, toughness: Number(gnarr.toughness) + 2 })
  })

  it('fires an imported trigger only when an opponent casts a spell of its color (Insight)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Insight', 'insight'))
    const colored = (seatId: number, color: string) => ({ ...spellCast(`spell-${seatId}-${color}`, seatId, 'Instant'),
      spellColors: [color] })
    expect(fire(g, [colored(1, 'G')])).toBe(0)
    expect(fire(g, [colored(2, 'R')])).toBe(0)
    expect(fire(g, [colored(2, 'G')])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported trigger only when its controller casts a spell of its color (Zuko, Avatar Hunter)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Zuko, Avatar Hunter', 'zuko'))
    const colored = (seatId: number, color: string) => ({ ...spellCast(`spell-${seatId}-${color}`, seatId, 'Instant'),
      spellColors: [color] })
    expect(fire(g, [colored(2, 'R')])).toBe(0)
    expect(fire(g, [colored(1, 'U')])).toBe(0)
    expect(fire(g, [colored(1, 'R')])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].battlefieldCards.map((entry: any) => entry.name)).toContain('Soldier')
  })

  it('fires an imported trigger only for its controller\'s spells cast from outside the hand (Vega, the Watcher)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Vega, the Watcher', 'vega'))
    expect(fire(g, [{ ...spellCast('from-hand', 1, 'Instant'), sourceZone: 'hand' }])).toBe(0)
    expect(fire(g, [{ ...spellCast('their-flashback', 2, 'Instant'), sourceZone: 'graveyard' }])).toBe(0)
    expect(fire(g, [{ ...spellCast('flashback', 1, 'Instant'), sourceZone: 'graveyard' }])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported trigger only for multicolored spells its controller casts (Gloryscale Viashino)', () => {
    const g = game()
    const viashino = card('Gloryscale Viashino', 'viashino')
    g.seats[0].battlefieldCards.push(viashino)
    const colored = (seatId: number, colors: string[]) => ({ ...spellCast(`spell-${seatId}-${colors.join('')}`, seatId, 'Instant'),
      spellColors: colors })
    expect(fire(g, [colored(1, ['R'])])).toBe(0)
    expect(fire(g, [colored(2, ['R', 'G'])])).toBe(0)
    expect(fire(g, [colored(1, ['R', 'G'])])).toBe(1)
    resolveTop(g)
    expect(deriveCardCharacteristics(viashino, g.state.continuousEffects, g.seats, g.state).power).toBe(Number(viashino.power) + 3)
  })

  it('fires an imported trigger only for colorless spells its controller casts (Sky Scourer)', () => {
    const g = game()
    const sentinel = card('Sky Scourer', 'sentinel')
    g.seats[0].battlefieldCards.push(sentinel)
    const colored = (seatId: number, colors: string[]) => ({ ...spellCast(`spell-${seatId}-${colors.join('')}`, seatId, 'Artifact'),
      spellColors: colors })
    expect(fire(g, [colored(1, ['U'])])).toBe(0)
    expect(fire(g, [colored(2, [])])).toBe(0)
    expect(fire(g, [colored(1, [])])).toBe(1)
    resolveTop(g)
    expect(deriveCardCharacteristics(sentinel, g.state.continuousEffects, g.seats, g.state).power).toBe(Number(sentinel.power) + 1)
  })

  it('fires an imported trigger when a Samurai or Warrior its controller controls attacks alone (Imperial Subduer)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Imperial Subduer', 'subduer'), permanent('bear', 1),
      permanent('warrior', 1, { type_line: 'Creature — Human Warrior' }))
    g.seats[1].battlefieldCards.push(permanent('their-bear', 2))
    expect(fire(g, [{ type: 'creature-attacks-alone', cardId: 'bear', seatId: 1 }])).toBe(0)
    expect(fire(g, [{ type: 'creature-attacks-alone', cardId: 'warrior', seatId: 1 }])).toBe(1)
    answer(g, 1, { value: 'their-bear' })
    resolveTop(g)
    expect(g.seats[1].battlefieldCards[0].rotation).toBe(90)
  })

  it('fires an imported trigger when its controller casts an Elf spell (Lys Alana Huntmaster)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Lys Alana Huntmaster', 'huntmaster'))
    expect(fire(g, [spellCast('goblin', 1, 'Creature — Goblin')])).toBe(0)
    expect(fire(g, [spellCast('their-elf', 2, 'Creature — Elf Druid')])).toBe(0)
    expect(fire(g, [spellCast('elf', 1, 'Creature — Elf Druid')])).toBe(1)
    resolveTopOfStack(g.seats, g.state)
    answer(g, 1, { value: 'yes' })
    expect(g.seats[0].battlefieldCards.map((entry: any) => entry.name)).toContain('Elf Warrior')
  })

  it('targets only a creature or land with an imported spell (Lava Flow)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('relic', 2, { type_line: 'Artifact', power: undefined, toughness: undefined }),
      permanent('land', 2, { type_line: 'Land', power: undefined, toughness: undefined }))
    expect(cast(g, 1, card('Lava Flow', 'lava-flow'), { targetCardId: 'relic' }).ok).toBe(false)
    const result = cast(g, 1, card('Lava Flow', 'lava-flow'), { targetCardId: 'land' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['land'])
  })

  it('targets only an artifact, enchantment or land with an imported spell (Creeping Mold)', () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('bear', 2),
      permanent('aura', 2, { type_line: 'Enchantment', power: undefined, toughness: undefined }))
    expect(cast(g, 1, card('Creeping Mold', 'mold'), { targetCardId: 'bear' }).ok).toBe(false)
    const result = cast(g, 1, card('Creeping Mold', 'mold'), { targetCardId: 'aura' })
    expect(result.ok, result.error).toBe(true)
    resolveTop(g)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['aura'])
  })

  it('targets only a snow land with an imported ability (Balduvian Conjurer)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Balduvian Conjurer', 'conjurer'),
      permanent('forest', 1, { type_line: 'Basic Land — Forest', power: undefined, toughness: undefined }),
      permanent('snow', 1, { type_line: 'Basic Snow Land — Forest', power: undefined, toughness: undefined }))
    expect(activateLandAbility(g.seats, g.state, 1, 'conjurer', 0, 'forest').ok).toBe(false)
    const activation = activateLandAbility(g.seats, g.state, 1, 'conjurer', 0, 'snow')
    expect(activation.ok, activation.error).toBe(true)
    resolveTop(g)
    const snow = g.seats[0].battlefieldCards.find((entry: any) => entry.id === 'snow')
    expect(deriveCardCharacteristics(snow, g.state.continuousEffects, g.seats, g.state)).toMatchObject({ power: 2, toughness: 2 })
  })

  it('fires an imported trigger only for multicolored spells an opponent casts (Rewards of Diversity)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Rewards of Diversity', 'rewards'))
    const colored = (seatId: number, colors: string[]) => ({ ...spellCast(`spell-${seatId}-${colors.join('')}`, seatId, 'Instant'),
      spellColors: colors })
    expect(fire(g, [colored(2, ['W'])])).toBe(0)
    expect(fire(g, [colored(1, ['W', 'U'])])).toBe(0)
    expect(fire(g, [colored(2, ['W', 'U'])])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].lifeTotal).toBe(24)
  })

  it('fires an imported trigger when any Goblin deals combat damage to a player, and that player discards (Cabal Slaver)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Cabal Slaver', 'slaver'), permanent('bear', 1),
      permanent('goblin', 1, { type_line: 'Creature — Goblin' }))
    g.seats[1].battlefieldCards.push(permanent('their-goblin', 2, { type_line: 'Creature — Goblin Warrior' }))
    g.seats[0].handCards.push({ id: 'my-card', name: 'Mine', type_line: 'Instant', ownerSeatId: 1 })
    g.seats[1].handCards.push({ id: 'their-card', name: 'Theirs', type_line: 'Instant', ownerSeatId: 2 })
    const damage = (sourceCardId: string, targetSeatId: number, extra = {}) =>
      ({ type: 'damage-dealt', sourceCardId, targetSeatId, amount: 1, combatDamage: true, ...extra })
    expect(fire(g, [damage('bear', 2)])).toBe(0)
    expect(fire(g, [damage('goblin', 2, { combatDamage: false })])).toBe(0)
    const discardFor = (seatId: number) => {
      resolveTopOfStack(g.seats, g.state)
      while (g.state.pendingKeywordChoice) answer(g, seatId, { value: g.state.pendingKeywordChoice.decision.options[0].value })
    }
    expect(fire(g, [damage('goblin', 2)])).toBe(1)
    discardFor(2)
    expect(ids(g.seats[1].graveyardCards)).toEqual(['their-card'])
    // An opponent's Goblin counts too, and the damaged player discards.
    expect(fire(g, [damage('their-goblin', 1)])).toBe(1)
    discardFor(1)
    expect(ids(g.seats[0].graveyardCards)).toEqual(['my-card'])
  })

  it('fires an imported optional trigger when a creature its controller controls deals combat damage to an opponent (Coastal Piracy)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Coastal Piracy', 'piracy'), permanent('bear', 1))
    g.seats[1].battlefieldCards.push(permanent('their-bear', 2))
    const damage = (sourceCardId: string, targetSeatId: number, extra = {}) =>
      ({ type: 'damage-dealt', sourceCardId, targetSeatId, amount: 2, combatDamage: true, ...extra })
    expect(fire(g, [damage('their-bear', 1)])).toBe(0)
    expect(fire(g, [damage('bear', 2, { combatDamage: false })])).toBe(0)
    expect(fire(g, [damage('bear', 2)])).toBe(1)
    resolveTopOfStack(g.seats, g.state)
    answer(g, 1, { value: 'yes' })
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('fires an imported Aura trigger when the enchanted creature deals any damage to a player (Elder Mastery)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(permanent('bear', 1), permanent('other', 1),
      card('Elder Mastery', 'mastery', 1, { attachedToCardId: 'bear' }))
    g.seats[1].handCards.push(...['a', 'b', 'c'].map((id) => ({ id, name: id, type_line: 'Instant', ownerSeatId: 2 })))
    expect(fire(g, [{ type: 'damage-dealt', sourceCardId: 'other', targetSeatId: 2, amount: 2 }])).toBe(0)
    expect(fire(g, [{ type: 'damage-dealt', sourceCardId: 'bear', targetCardId: 'their-bear', amount: 2 }])).toBe(0)
    // Noncombat damage counts.
    expect(fire(g, [{ type: 'damage-dealt', sourceCardId: 'bear', targetSeatId: 2, amount: 2 }])).toBe(1)
    resolveTopOfStack(g.seats, g.state)
    while (g.state.pendingKeywordChoice) answer(g, 2, { value: g.state.pendingKeywordChoice.decision.options[0].value })
    expect(g.seats[1].graveyardCards).toHaveLength(2)
    expect(g.seats[1].handCards).toHaveLength(1)
  })

  it('fires an imported trigger when a creature of its subtype that its controller controls deals combat damage to a player (Ezio, Blade of Vengeance)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Ezio, Blade of Vengeance', 'ezio'), permanent('bear', 1),
      permanent('assassin', 1, { type_line: 'Creature — Human Assassin' }))
    g.seats[1].battlefieldCards.push(permanent('their-assassin', 2, { type_line: 'Creature — Assassin' }))
    const damage = (sourceCardId: string, extra = {}) =>
      ({ type: 'damage-dealt', sourceCardId, targetSeatId: 2, amount: 1, combatDamage: true, ...extra })
    expect(fire(g, [damage('bear')])).toBe(0)
    expect(fire(g, [damage('their-assassin', { targetSeatId: 1 })])).toBe(0)
    expect(fire(g, [damage('assassin', { combatDamage: false })])).toBe(0)
    expect(fire(g, [damage('assassin')])).toBe(1)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
  })

  it('creates a token when a creature of its subtype that its controller controls deals combat damage to a player (Zeriam, Golden Wind)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Zeriam, Golden Wind', 'zeriam'), permanent('bear', 1))
    g.seats[1].battlefieldCards.push(permanent('their-griffin', 2, { type_line: 'Creature — Griffin' }))
    const damage = (sourceCardId: string, extra = {}) =>
      ({ type: 'damage-dealt', sourceCardId, targetSeatId: 2, amount: 1, combatDamage: true, ...extra })
    expect(fire(g, [damage('bear')])).toBe(0)
    expect(fire(g, [damage('their-griffin', { targetSeatId: 1 })])).toBe(0)
    expect(fire(g, [damage('zeriam')])).toBe(1)
    resolveTop(g)
    const griffins = g.seats[0].battlefieldCards.filter((entry: any) => entry.name === 'Griffin')
    expect(griffins).toHaveLength(1)
    expect([Number(griffins[0].power), Number(griffins[0].toughness)]).toEqual([2, 2])
    expect(griffins[0].type_line ?? griffins[0].typeLine).toBe('Creature — Griffin')
  })
})

// #338: a triggered ability that targets as it is put on the stack reports
// `ability-targeted`, so "becomes the target of a spell or ability" sees it.
describe('triggered abilities that target report it (#338)', () => {
  // Keiga's dies trigger targets a creature as it goes on the stack.
  function keigaDies(g: Game, targetId: string) {
    g.seats[0].graveyardCards.push(card('Keiga, the Tide Star', 'keiga'))
    expect(fire(g, [{ type: 'creature-died', cardId: 'keiga', seatId: 1, ownerSeatId: 1 }])).toBe(1)
    const answered = resolvePendingKeywordChoice(g.seats, g.state, 1, { value: targetId }, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    return answered
  }

  it("triggers Ward when an opponent's triggered ability targets the permanent, and counters it unpaid", () => {
    const g = game()
    g.seats[1].battlefieldCards.push(permanent('ward', 2, { keywords: ['Ward'], keywordValues: { Ward: 2 } }))
    keigaDies(g, 'ward')
    expect(g.state.stack.map((item: any) => item.label)).toHaveLength(2)
    resolveTopOfStack(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(g.state.pendingWardPayment).toMatchObject({ payerSeatId: 1, amount: 2 })
    expect(resolveWardPayment(g.seats, g.state, 1, false)).toMatchObject({ ok: true, paid: false,
      counteredKind: 'triggeredAbility' })
    expect(g.state.stack).toEqual([])
    expect(ids(g.seats[1].battlefieldCards)).toEqual(['ward'])
  })

  it("does not trigger Ward for its controller's own triggered ability", () => {
    const g = game()
    g.seats[0].battlefieldCards.push(permanent('ward', 1, { keywords: ['Ward'], keywordValues: { Ward: 2 } }))
    keigaDies(g, 'ward')
    expect(g.state.stack).toHaveLength(1)
  })

  it("triggers Valiant when its controller's triggered ability targets it (Seedglaive Mentor)", () => {
    const g = game()
    const mentor = card('Seedglaive Mentor', 'mentor')
    g.seats[0].battlefieldCards.push(mentor)
    keigaDies(g, 'mentor')
    expect(g.state.stack).toHaveLength(2)
    resolveTop(g)
    expect(mentor.plusOneCounters).toBe(1)
  })

  it('triggers Loki when a triggered ability its controller controls targets a permanent, once each turn (Loki, God of Mischief)', () => {
    const g = game()
    g.seats[0].battlefieldCards.push(card('Loki, God of Mischief', 'loki'))
    g.seats[1].battlefieldCards.push(permanent('their-bear', 2), permanent('their-other', 2))
    keigaDies(g, 'their-bear')
    expect(g.state.stack).toHaveLength(2)
    resolveTop(g)
    expect(g.seats[0].handCards).toHaveLength(1)
    // Once each turn: a second targeting trigger doesn't draw again.
    g.seats[0].graveyardCards = []
    resolveTop(g)
    keigaDies(g, 'their-other')
    expect(g.state.stack).toHaveLength(1)
  })

  it("doesn't trigger Loki for an opponent's triggered ability", () => {
    const g = game()
    g.seats[1].battlefieldCards.push(card('Loki, God of Mischief', 'loki', 2), permanent('their-bear', 2))
    keigaDies(g, 'their-bear')
    expect(g.state.stack).toHaveLength(1)
  })
})
