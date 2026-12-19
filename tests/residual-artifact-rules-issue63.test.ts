import { manaOf } from './support/compiled'
import { programHasOp } from '../shared/program-inspect.ts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { hasPlayerEffect } from '../server/rules-state/player-effects.mjs'
import {
  activateLandAbility,
  castSpell,
  cycleCard,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  getLandManaAbilityOptions,
  getLandManaOptions,
} from '../server/rules-characteristics.mjs'
import { tapBasicLandForMana } from '../server/rules-mana.mjs'
import { getManaPayment } from '../server/rules-mana.mjs'
import { performDrawEvent } from '../server/rules-state.mjs'

const cardNames = [
  'All-Fates Scroll', 'Charmed Pendant', 'Chromatic Lantern', 'Chromatic Orrery',
  'Fieldmist Borderpost', 'Firewild Borderpost', 'Lantern of Revealing',
  'Mox Diamond', 'Murmuring Volume', 'Network Terminal', 'Phial of Galadriel',
  'Phyrexian Lens', "Potioner's Trove", 'Prismatic Lens', 'Pristine Talisman',
  'Rakdos Signet', 'Raugrin Crystal', 'Relic of Sauron', 'Resonating Lute',
  'Ring of the Lucii', 'Savai Crystal', 'Sceptre of Eternal Glory', 'Seashell Cameo',
  'Selesnya Signet', 'Simic Signet', "Sisay's Ring", 'Solar Array',
  'Spectral Searchlight', 'Victory Chimes', 'Zagoth Crystal',
]

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [] as Array<Record<string, any>>,
    deckCount: 0,
    handCards: [] as Array<Record<string, any>>,
    handCount: 0,
    battlefieldCards: [] as Array<Record<string, any>>,
    battlefieldCount: 0,
    graveyardCards: [] as Array<Record<string, any>>,
    graveyardCount: 0,
    exileCards: [] as Array<Record<string, any>>,
    exileCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {} as Record<string, Record<string, number>>,
  }
}

function createState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [] as number[],
    stack: [] as Array<Record<string, any>>,
    continuousEffects: [] as Array<Record<string, any>>,
    replacementEffects: [] as Array<Record<string, any>>,
  }
}

function makeArtifact(profile: Record<string, any>, seatId = 1): any {
  return {
    ...profile,
    ownerSeatId: seatId,
    rotation: 0,
    ...getCardActivatedAbilityDefinition(profile),
  }
}

function makeLand(id: string, name: string, typeLine = 'Basic Land — Forest'): any {
  return {
    id,
    name,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: '',
    colors: [],
    keywords: [],
    rotation: 0,
  }
}

function activate(
  seats: ReturnType<typeof createSeat>[],
  state: ReturnType<typeof createState>,
  actorSeatId: number,
  card: Record<string, any>,
  abilityIndex: number,
  options: {
    targetCardId?: string
    targetSeatId?: number
    discardCardId?: string
    additionalPermanentCostCardIds?: string[]
    manaColor?: string
  } = {},
) {
  return activateLandAbility(
    seats,
    state,
    actorSeatId,
    card.id,
    abilityIndex,
    options.targetCardId,
    undefined,
    options.targetSeatId,
    options.discardCardId,
    undefined,
    undefined,
    undefined,
    undefined,
    options.additionalPermanentCostCardIds,
    undefined,
    undefined,
    options.manaColor,
  )
}

async function readProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = cardNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, mana_cost, cmc, oracle_text, keywords,
      keyword_values, keyword_costs, colors, produced_mana, card_faces, legalities
    FROM cards WHERE name IN (${names})
  `)
  const profiles = new Map<string, any>()
  const legalOracleProfiles = new Map<string, Set<string>>()
  try {
    for (const row of result[0]?.values ?? []) {
      const [
        id, name, typeLine, manaCost, cmc, oracleText, keywords, keywordValues,
        keywordCosts, colors, producedMana, cardFaces, legalities,
      ] = row
      if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
      const profile = {
        id,
        name: String(name),
        type_line: typeLine,
        mana_cost: manaCost,
        cmc,
        oracle_text: oracleText,
        keywords: JSON.parse(String(keywords || '[]')),
        keywordValues: JSON.parse(String(keywordValues || '{}')),
        keywordCosts: JSON.parse(String(keywordCosts || '{}')),
        colors: JSON.parse(String(colors || '[]')),
        produced_mana: JSON.parse(String(producedMana || '[]')),
        card_faces: JSON.parse(String(cardFaces || '[]')),
      }
      const oracle = String(oracleText || '')
      legalOracleProfiles.set(profile.name, legalOracleProfiles.get(profile.name) ?? new Set())
      legalOracleProfiles.get(profile.name)?.add(oracle)
      profiles.set(profile.name, profile)
    }
  } finally {
    database.close()
  }
  return { profiles, legalOracleProfiles }
}

describe('residual artifact rules for issue 63', () => {
  it('loads every requested local profile with a spell definition and one Oracle profile', async () => {
    const { profiles, legalOracleProfiles } = await readProfiles()
    expect([...profiles.keys()].sort()).toEqual([...cardNames].sort())
    for (const name of cardNames) {
      expect(legalOracleProfiles.get(name), name).toHaveProperty('size', 1)
      expect(getCardSpellDefinition(profiles.get(name)!), name).not.toBeNull()
    }
  })

  it('casts every artifact spell profile with its printed mana cost', async () => {
    const { profiles } = await readProfiles()
    for (const name of cardNames.filter((cardName) => cardName !== 'Mox Diamond')) {
      const seat = createSeat()
      const state = createState()
      const card = {
        ...profiles.get(name)!,
        ownerSeatId: seat.id,
      }
      seat.handCards.push(card)
      for (const color of Object.keys(seat.manaCounters)) {
        seat.manaCounters[color as keyof typeof seat.manaCounters] = 20
      }
      const result = castSpell(
        [seat],
        state,
        seat.id,
        card.id,
        getCardSpellDefinition(card)!,
      )
      expect(result.ok, name).toBe(true)
      expect(seat.handCards.some((handCard) => handCard.id === card.id), name).toBe(false)
    }
  })

  it('counts differently named lands for All-Fates Scroll and mills Charmed Pendant costs', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const scroll = makeArtifact(profiles.get('All-Fates Scroll')!)
    seat.battlefieldCards.push(
      scroll,
      makeLand('forest-one', 'Forest'),
      makeLand('forest-two', 'Forest'),
      makeLand('island', 'Island', 'Basic Land — Island'),
      makeLand('mountain', 'Mountain', 'Basic Land — Mountain'),
    )
    seat.mainDeck.push(
      { id: 'draw-one', name: 'One' },
      { id: 'draw-two', name: 'Two' },
      { id: 'draw-three', name: 'Three' },
    )
    seat.deckCount = seat.mainDeck.length
    seat.manaCounters.colorless = 7
    const drawAbilityIndex = scroll.activatedAbilities.findIndex((ability: Record<string, any>) =>
      ability.instructions?.some((instruction: Record<string, any>) =>
        JSON.stringify(instruction).includes('distinctNames')))
    expect(activate([seat], state, seat.id, scroll, drawAbilityIndex).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.handCards).toHaveLength(3)
    expect(seat.deckCount).toBe(0)
    expect(seat.graveyardCards.some((card) => card.id === scroll.id)).toBe(true)
    expect(seat.battlefieldCards.some((card) => card.id === scroll.id)).toBe(false)

    const pendantSeat = createSeat()
    const pendantState = createState()
    const pendant = makeArtifact(profiles.get('Charmed Pendant')!)
    pendantSeat.battlefieldCards.push(pendant)
    pendantSeat.mainDeck.push({
      id: 'milled-card',
      name: 'Colored Cost',
      mana_cost: '{3}{W}{U}{U}{B}',
      colors: ['W', 'U', 'B'],
      type_line: 'Sorcery',
    })
    pendantSeat.deckCount = 1
    expect(activate([pendantSeat], pendantState, pendantSeat.id, pendant, 0).ok).toBe(true)
    expect(pendantSeat.mainDeck).toHaveLength(0)
    expect(pendantSeat.graveyardCards.map((card) => card.id)).toEqual(['milled-card'])
    expect(pendantSeat.battlefieldCards).toContain(pendant)
    expect(pendantState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(pendantSeat.manaCounters).toMatchObject({ white: 1, blue: 2, black: 1 })
  })

  it('grants lands any-color mana and respects Orrery payment restrictions', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const lantern = makeArtifact(profiles.get('Chromatic Lantern')!)
    const orrery = makeArtifact(profiles.get('Chromatic Orrery')!)
    const forest = makeLand('forest', 'Forest')
    seat.battlefieldCards.push(lantern, orrery, forest)

    expect(getLandManaOptions(forest, [seat], state))
      .toEqual(expect.arrayContaining(['white', 'blue', 'black', 'red', 'green']))
    seat.manaCounters.blue = 1
    expect(getManaPayment(seat, {
      generic: 0, white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0,
    })).toMatchObject({ blue: 1 })

    const restrictedSeat = createSeat()
    restrictedSeat.battlefieldCards.push(makeArtifact(profiles.get('Chromatic Orrery')!))
    restrictedSeat.restrictedManaCounters.myr = { colorless: 1 }
    expect(getManaPayment(restrictedSeat, {
      generic: 0, white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0,
    })).toBeNull()
  })

  it('resolves Chromatic Orrery mana and color-count draw modes', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const orrery = makeArtifact(profiles.get('Chromatic Orrery')!)
    seat.battlefieldCards.push(
      orrery,
      { id: 'white-permanent', name: 'White Permanent', type_line: 'Creature', colors: ['W'] },
      { id: 'blue-permanent', name: 'Blue Permanent', type_line: 'Creature', colors: ['U'] },
      { id: 'red-permanent', name: 'Red Permanent', type_line: 'Creature', colors: ['R'] },
    )
    seat.mainDeck.push(
      { id: 'orrery-one', name: 'One' },
      { id: 'orrery-two', name: 'Two' },
      { id: 'orrery-three', name: 'Three' },
    )
    seat.deckCount = seat.mainDeck.length
    const manaAbilityIndex = orrery.activatedAbilities.findIndex((ability: Record<string, any>) =>
      ability.instructions?.some((instruction: Record<string, any>) =>
        manaOf(instruction)?.amount === 5))
    expect(activate([seat], state, seat.id, orrery, manaAbilityIndex).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.colorless).toBe(5)

    orrery.rotation = 0
    const drawAbilityIndex = orrery.activatedAbilities.findIndex((ability: Record<string, any>) =>
      ability.instructions?.some((instruction: Record<string, any>) =>
        JSON.stringify(instruction).includes('distinctColors')))
    expect(activate([seat], state, seat.id, orrery, drawAbilityIndex).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.handCards).toHaveLength(3)
    expect(seat.deckCount).toBe(0)
  })

  it('pays either Borderpost alternate cost and resolves Lantern of Revealing choices', async () => {
    const { profiles } = await readProfiles()
    for (const name of ['Fieldmist Borderpost', 'Firewild Borderpost']) {
      const seat = createSeat()
      const state = createState()
      const borderpost = { ...profiles.get(name)!, ownerSeatId: seat.id }
      const basicLand = makeLand(`${name}-land`, 'Forest')
      seat.handCards.push(borderpost)
      seat.battlefieldCards.push(basicLand)
      seat.manaCounters.colorless = 1
      expect(castSpell(
        [seat],
        state,
        seat.id,
        borderpost.id,
        getCardSpellDefinition(borderpost)!,
        {},
        [],
        { borderpostAlternate: true, returnLandCardId: basicLand.id },
      ).ok).toBe(true)
      expect(seat.handCards.some((card) => card.id === basicLand.id)).toBe(true)
      expect(resolveTopOfStack([seat], state).ok).toBe(true)
      expect(seat.battlefieldCards.find((card) => card.id === borderpost.id)?.rotation).toBe(90)
    }

    const seat = createSeat()
    const state = createState()
    const lantern = makeArtifact(profiles.get('Lantern of Revealing')!)
    const basicLand = makeLand('top-land', 'Island', 'Basic Land — Island')
    const abilityIndex = lantern.activatedAbilities.findIndex((ability: Record<string, any>) =>
      ability.instructions?.some((instruction: Record<string, any>) =>
        JSON.stringify(instruction).includes('{bound:top}')))
    seat.battlefieldCards.push(lantern)
    seat.mainDeck.push(basicLand)
    seat.deckCount = 1
    seat.manaCounters.colorless = 4
    expect(activate([seat], state, seat.id, lantern, abilityIndex).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([seat], state, seat.id, {
      value: 'battlefieldTapped',
    }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seat.battlefieldCards.find((card) => card.id === basicLand.id)?.rotation).toBe(90)
  })

  it('draws and discards for Murmuring Volume and Network Terminal', async () => {
    const { profiles } = await readProfiles()
    const volumeSeat = createSeat()
    const volumeState = createState()
    const volume = makeArtifact(profiles.get('Murmuring Volume')!)
    const volumeDiscard = { id: 'volume-discard', name: 'Discarded Card', type_line: 'Sorcery' }
    volumeSeat.battlefieldCards.push(volume)
    volumeSeat.handCards.push(volumeDiscard)
    volumeSeat.mainDeck.push({ id: 'volume-draw', name: 'Drawn Card' })
    volumeSeat.deckCount = 1
    volumeSeat.manaCounters.colorless = 2
    const volumeAbilityIndex = volume.activatedAbilities.findIndex((ability: Record<string, any>) =>
      ability.discardCostCount === 1)
    expect(activate([volumeSeat], volumeState, volumeSeat.id, volume, volumeAbilityIndex, {
      discardCardId: volumeDiscard.id,
    }).ok).toBe(true)
    expect(volumeSeat.graveyardCards.some((card) => card.id === volumeDiscard.id)).toBe(true)
    expect(resolveTopOfStack([volumeSeat], volumeState).ok).toBe(true)
    expect(volumeSeat.handCards.map((card) => card.id)).toContain('volume-draw')

    const terminalSeat = createSeat()
    const terminalState = createState()
    const terminal = makeArtifact(profiles.get('Network Terminal')!)
    const otherArtifact = {
      id: 'terminal-cost',
      name: 'Other Artifact',
      type_line: 'Artifact',
      rotation: 0,
      ownerSeatId: terminalSeat.id,
    }
    const terminalDiscard = { id: 'terminal-discard', name: 'Discarded Card', type_line: 'Sorcery' }
    terminalSeat.battlefieldCards.push(terminal, otherArtifact)
    terminalSeat.handCards.push(terminalDiscard)
    terminalSeat.mainDeck.push({ id: 'terminal-draw', name: 'Drawn Card' })
    terminalSeat.deckCount = 1
    terminalSeat.manaCounters.colorless = 1
    const lootAbilityIndex = terminal.activatedAbilities.findIndex((ability: Record<string, any>) =>
      ability.instructions?.some((instruction: Record<string, any>) =>
        JSON.stringify(instruction).includes('"op":"discard"')))
    expect(activate([terminalSeat], terminalState, terminalSeat.id, terminal, lootAbilityIndex, {
      additionalPermanentCostCardIds: [otherArtifact.id],
    }).ok).toBe(true)
    expect(otherArtifact.rotation).toBe(90)
    expect(resolveTopOfStack([terminalSeat], terminalState).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([terminalSeat], terminalState, terminalSeat.id, {
      value: terminalDiscard.id,
    }).ok).toBe(true)
    expect(terminalSeat.graveyardCards.some((card) => card.id === terminalDiscard.id)).toBe(true)
    expect(terminalSeat.handCards.some((card) => card.id === 'terminal-draw')).toBe(true)
  })

  it('applies Phial replacements and grants Sunburst only to the next artifact spell', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const phial = makeArtifact(profiles.get('Phial of Galadriel')!)
    seat.battlefieldCards.push(phial)
    seat.lifeTotal = 5
    seat.mainDeck.push({ id: 'phial-one' }, { id: 'phial-two' })
    seat.deckCount = 2
    expect(performDrawEvent([seat], state, seat.id, 1, null).ok).toBe(true)
    expect(seat.handCards).toHaveLength(2)

    const talisman = makeArtifact(profiles.get('Pristine Talisman')!)
    seat.battlefieldCards.push(talisman)
    const lifeGainState = createState()
    expect(activate([seat], lifeGainState, seat.id, talisman, 0).ok).toBe(true)
    expect(lifeGainState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.lifeTotal).toBe(7)

    const highLifeSeat = createSeat()
    const highLifeState = createState()
    highLifeSeat.lifeTotal = 6
    const highLifePhial = makeArtifact(profiles.get('Phial of Galadriel')!)
    const highLifeTalisman = makeArtifact(profiles.get('Pristine Talisman')!)
    highLifeSeat.battlefieldCards.push(highLifePhial, highLifeTalisman)
    expect(activate([highLifeSeat], highLifeState, highLifeSeat.id, highLifeTalisman, 0).ok).toBe(true)
    expect(highLifeState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(highLifeSeat.lifeTotal).toBe(7)

    const solarSeat = createSeat()
    const solarState = createState()
    const solar = makeArtifact(profiles.get('Solar Array')!)
    solarSeat.battlefieldCards.push(solar)
    expect(activate([solarSeat], solarState, solarSeat.id, solar, 0, {
      manaColor: 'red',
    }).ok).toBe(true)
    expect(solarState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(hasPlayerEffect(solarState, 'nextArtifactSunburst', solarSeat.id)).toBe(true)
    solarSeat.manaCounters.white = 1
    solarSeat.manaCounters.blue = 1
    const prism = { ...profiles.get('Prismatic Lens')!, ownerSeatId: solarSeat.id }
    solarSeat.handCards.push(prism)
    expect(castSpell(
      [solarSeat],
      solarState,
      solarSeat.id,
      prism.id,
      getCardSpellDefinition(prism)!,
    ).ok).toBe(true)
    expect(hasPlayerEffect(solarState, 'nextArtifactSunburst', solarSeat.id)).toBe(false)
    expect(resolveTopOfStack([solarSeat], solarState).ok).toBe(true)
    expect(solarSeat.battlefieldCards.find((card) => card.id === prism.id)?.chargeCounters).toBe(2)
  })

  it('requires legal targets and life for Ring of the Lucii and honors Lute land grants', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const opponent = createSeat(2)
    const state = createState()
    const ring = makeArtifact(profiles.get('Ring of the Lucii')!)
    const target = {
      id: 'target-artifact',
      name: 'Target Artifact',
      type_line: 'Artifact',
      rotation: 0,
      ownerSeatId: opponent.id,
    }
    seat.battlefieldCards.push(ring)
    opponent.battlefieldCards.push(target)
    const tapAbilityIndex = ring.activatedAbilities.findIndex((ability: Record<string, any>) =>
      ability.instructions?.some((instruction: Record<string, any>) =>
        programHasOp(instruction, 'tap')))
    seat.manaCounters.colorless = 2
    seat.lifeTotal = 2
    expect(activate([seat, opponent], state, seat.id, ring, tapAbilityIndex, {
      targetCardId: 'missing-target',
    }).ok).toBe(false)
    expect(seat.lifeTotal).toBe(2)
    expect(activate([seat, opponent], state, seat.id, ring, tapAbilityIndex, {
      targetCardId: target.id,
    }).ok).toBe(true)
    expect(seat.lifeTotal).toBe(1)
    expect(resolveTopOfStack([seat, opponent], state).ok).toBe(true)
    expect(target.rotation).toBe(90)

    const luteSeat = createSeat()
    const luteState = createState()
    const lute = makeArtifact(profiles.get('Resonating Lute')!)
    const forest = makeLand('lute-forest', 'Forest')
    luteSeat.battlefieldCards.push(lute, forest)
    expect(getLandManaOptions(forest, [luteSeat], luteState)).toEqual(
      expect.arrayContaining(['white', 'blue', 'black', 'red', 'green']),
    )
    const luteOptions = getLandManaAbilityOptions(forest, [luteSeat], luteState)
    expect(luteOptions.filter((option) => !option.spellRestriction))
      .toEqual([{ colors: ['green'] }])
    const luteManaAbilityIndex = luteOptions
      .findIndex((option) => option.amount === 2
        && option.manaChoice === 'color'
        && option.spellRestriction === 'instant-or-sorcery')
    expect(luteManaAbilityIndex).toBeGreaterThanOrEqual(0)
    expect(tapBasicLandForMana(
      [luteSeat],
      luteState,
      luteSeat.id,
      forest.id,
      'blue',
      luteManaAbilityIndex,
    ).ok).toBe(true)
    expect(luteSeat.restrictedManaCounters?.['instant-or-sorcery']?.blue).toBe(2)
    expect(getManaPayment(luteSeat, {
      generic: 0, white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0,
    }, 'instant-or-sorcery')).toMatchObject({ blue: 2 })
    expect(getManaPayment(luteSeat, {
      generic: 0, white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0,
    })).toBeNull()

      const drawAbilityIndex = lute.activatedAbilities.findIndex((ability: Record<string, any>) =>
        ability.activationCondition?.minimum === 7)
      luteSeat.handCards = Array.from({ length: 6 }, (_, index) => ({ id: `hand-${index}` }))
      luteSeat.mainDeck.push({ id: 'lute-draw', name: 'Drawn Card' })
      luteSeat.deckCount = 1
      expect(activate([luteSeat], luteState, luteSeat.id, lute, drawAbilityIndex).ok).toBe(false)
      luteSeat.handCards.push({ id: 'hand-seven' })
      expect(activate([luteSeat], luteState, luteSeat.id, lute, drawAbilityIndex).ok).toBe(true)
      expect(resolveTopOfStack([luteSeat], luteState).ok).toBe(true)
      expect(luteSeat.handCards.some((card) => card.id === 'lute-draw')).toBe(true)
    })

    it('cycles all three crystals and resolves their printed mana abilities', async () => {
      const { profiles } = await readProfiles()
      for (const name of ['Raugrin Crystal', 'Savai Crystal', 'Zagoth Crystal']) {
        const seat = createSeat()
        const state = createState()
        const crystal = {
          ...profiles.get(name)!,
          ownerSeatId: seat.id,
        }
        seat.handCards.push(crystal)
        seat.mainDeck.push({ id: `${name}-draw`, name: 'Drawn Card' })
        seat.deckCount = 1
        seat.manaCounters.colorless = 2
        expect(cycleCard([seat], state, seat.id, crystal.id).ok).toBe(true)
        expect(seat.graveyardCards.some((card) => card.id === crystal.id)).toBe(true)
        expect(resolveTopOfStack([seat], state).ok).toBe(true)
        expect(seat.handCards.some((card) => card.id === `${name}-draw`)).toBe(true)
        expect(seat.deckCount).toBe(0)

        const abilitySeat = createSeat()
        const abilityState = createState()
        const artifact = makeArtifact(profiles.get(name)!)
        abilitySeat.battlefieldCards.push(artifact)
        const manaAbilityIndex = artifact.activatedAbilities.findIndex((ability: Record<string, any>) =>
          ability.manaAbility === true)
        const color = name === 'Raugrin Crystal' ? 'blue'
          : name === 'Savai Crystal' ? 'red'
            : 'green'
        expect(activate([abilitySeat], abilityState, abilitySeat.id, artifact, manaAbilityIndex, {
          manaColor: color,
        }).ok).toBe(true)
        expect(abilityState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
        expect(abilitySeat.manaCounters[color]).toBe(1)
      }
    })

    it('pays Signet costs and exercises Lens and Cameo mana choices', async () => {
      const { profiles } = await readProfiles()
      const signetOutputs: Record<string, [string, string]> = {
        'Rakdos Signet': ['black', 'red'],
        'Selesnya Signet': ['green', 'white'],
        'Simic Signet': ['green', 'blue'],
      }
      for (const [name, colors] of Object.entries(signetOutputs)) {
        const seat = createSeat()
        const state = createState()
        const signet = makeArtifact(profiles.get(name)!)
        seat.battlefieldCards.push(signet)
        seat.manaCounters.colorless = 1
        expect(activate([seat], state, seat.id, signet, 0).ok).toBe(true)
        expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
        expect(seat.manaCounters).toMatchObject({
          [colors[0]]: 1,
          [colors[1]]: 1,
          colorless: 0,
        })
      }

      for (const [name, color] of [
        ['Seashell Cameo', 'blue'],
        ['Prismatic Lens', 'green'],
        ["Sisay's Ring", 'colorless'],
      ] as const) {
        const seat = createSeat()
        const state = createState()
        const artifact = makeArtifact(profiles.get(name)!)
        seat.battlefieldCards.push(artifact)
        const abilityIndex = artifact.activatedAbilities.findIndex((ability: Record<string, any>) =>
          ability.manaAbility === true
          && (color === 'colorless'
            ? ability.instructions?.some((instruction: Record<string, any>) =>
              manaOf(instruction)?.color === color)
            : ['color', 'colors'].includes(ability.manaChoice)))
        if (name === 'Prismatic Lens') seat.manaCounters.colorless = 1
        expect(activate([seat], state, seat.id, artifact, abilityIndex, {
          manaColor: color === 'colorless' ? undefined : color,
        }).ok).toBe(true)
        expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
        expect(seat.manaCounters[color]).toBe(name === "Sisay's Ring" ? 2 : 1)
      }

      const lensSeat = createSeat()
      const lensState = createState()
      const phyrexianLens = makeArtifact(profiles.get('Phyrexian Lens')!)
      lensSeat.battlefieldCards.push(phyrexianLens)
      expect(activate([lensSeat], lensState, lensSeat.id, phyrexianLens, 0, {
        manaColor: 'green',
      }).ok).toBe(true)
      expect(lensState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(lensSeat.lifeTotal).toBe(39)
      expect(lensSeat.manaCounters.green).toBe(1)
    })
})
