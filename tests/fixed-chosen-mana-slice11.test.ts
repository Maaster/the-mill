import { manaOf } from './support/compiled'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  castSpell,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  getActivatedAbilityManaRestrictions,
  getManaPayment,
} from '../server/rules-mana.mjs'

const cohortNames = [
  'Marble Diamond', 'Meteorite', 'Midnight Clock', 'Misleading Signpost',
  'Mistvein Borderpost', 'Model of Unity', 'Moonsnare Prototype', 'Moss Diamond',
  'Mox Amber', 'Mox Diamond', 'Mox Jasper', 'Mox Opal', 'Murmuring Volume',
  'Myr Reservoir', 'Necklace of Girion', 'Network Terminal', 'Obelisk of Bant',
  'Obelisk of Esper', 'Obelisk of Grixis', 'Obelisk of Jund', 'Obelisk of Naya',
  'Obsidian Obelisk', 'Ojutai Monument', 'Orzhov Keyrune', 'Orzhov Signet',
  'Paradise Plume', 'Patchwork Banner', "Patriar's Seal", 'Phial of Galadriel',
  'Phyrexian Atlas',
]

const fullySupportedNames = [
  'Marble Diamond', 'Moss Diamond', 'Mox Amber', 'Mox Jasper', 'Mox Opal',
  'Obelisk of Bant', 'Obelisk of Esper', 'Obelisk of Grixis',
  'Obelisk of Jund', 'Obelisk of Naya', 'Obsidian Obelisk', 'Orzhov Signet',
]

function createSeat(): any {
  return {
    id: 1,
    resumeToken: 'seat-one',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [] as Array<Record<string, any>>,
    graveyardCards: [] as Array<Record<string, any>>,
    exileCards: [] as Array<Record<string, any>>,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {} as Record<string, Record<string, number>>,
  }
}

function createTurnState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Array<Record<string, any>>,
    continuousEffects: [],
    replacementEffects: [],
  }
}

async function readLegalProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, mana_cost, cmc, colors, keywords, keyword_values,
      keyword_costs, oracle_text, produced_mana, card_faces, legalities
    FROM cards WHERE name IN (${escapedNames})
  `)
  const profiles = new Map<string, any>()
  const oracleProfiles = new Map<string, Set<string>>()
  const printingIds = new Map<string, Set<string>>()
  try {
    for (const row of result[0]?.values ?? []) {
      const [
        id, name, typeLine, manaCost, cmc, colors, keywords, keywordValues,
        keywordCosts, oracleText, producedMana, cardFaces, legalities,
      ] = row
      if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
      const faces = JSON.parse(String(cardFaces || '[]'))
      const profile = String(oracleText || faces.map((face: { oracle_text?: string }) =>
        face.oracle_text ?? '').join(' // '))
      oracleProfiles.set(String(name), oracleProfiles.get(String(name)) ?? new Set())
      oracleProfiles.get(String(name))?.add(profile)
      printingIds.set(String(name), printingIds.get(String(name)) ?? new Set())
      printingIds.get(String(name))?.add(String(id))
      profiles.set(String(name), profiles.get(String(name)) ?? {
        id,
        name,
        type_line: typeLine,
        mana_cost: manaCost,
        cmc,
        colors: JSON.parse(String(colors || '[]')),
        keywords: JSON.parse(String(keywords || '[]')),
        keywordValues: JSON.parse(String(keywordValues || '{}')),
        keywordCosts: JSON.parse(String(keywordCosts || '{}')),
        oracle_text: oracleText,
        produced_mana: JSON.parse(String(producedMana || '[]')),
        card_faces: faces,
      })
    }
  } finally {
    database.close()
  }
  return { profiles, oracleProfiles, printingIds }
}

function manaTotal(seat: ReturnType<typeof createSeat>) {
  const unrestricted = Object.values(seat.manaCounters)
    .reduce((total: number, count: any) => total + Number(count), 0)
  const restricted = Object.values(seat.restrictedManaCounters)
    .flatMap((mana: any) => Object.values(mana))
    .reduce((total: number, count: any) => total + Number(count), 0)
  return unrestricted + restricted
}

function makePermanent(id: string, typeLine: string, colors: string[] = []): any {
  return { id, name: id, type_line: typeLine, colors, keywords: [], rotation: 0, ownerSeatId: 1 }
}

function setActivationRequirements(name: string, seat: ReturnType<typeof createSeat>) {
  if (name === 'Moonsnare Prototype') {
    seat.battlefieldCards.push(makePermanent('tap-cost', 'Artifact Creature — Construct'))
  } else if (name === 'Mox Jasper') {
    seat.battlefieldCards.push(makePermanent('dragon', 'Creature — Dragon'))
  } else if (name === 'Mox Opal') {
    seat.battlefieldCards.push(
      makePermanent('artifact-one', 'Artifact'),
      makePermanent('artifact-two', 'Artifact'),
    )
  } else if (name === 'Mox Amber') {
    seat.battlefieldCards.push(
      makePermanent('legendary-creature', 'Legendary Creature — Human', ['G']),
    )
  }
}

function manaChoiceFor(ability: Record<string, any>) {
  if (ability.manaChoice === 'sourceChosenColor') return { chosenManaColor: 'green' }
  if (ability.manaChoice === 'legendaryPermanentColor') return { chosenManaColor: 'green' }
  if (ability.manaChoice === 'color' || ability.manaChoice === 'colors') {
    return { chosenManaColor: ability.manaChoiceColors?.[0] ?? 'green' }
  }
  return {}
}

function manaChoiceOptions(ability: Record<string, any>) {
  if (ability.manaChoice === 'sourceChosenColor') return [{}]
  if (ability.manaChoice === 'color') {
    return ['white', 'blue', 'black', 'red', 'green']
      .map((chosenManaColor) => ({ chosenManaColor }))
  }
  if (ability.manaChoice === 'colors') {
    return (ability.manaChoiceColors ?? []).map((chosenManaColor: string) => ({ chosenManaColor }))
  }
  return [manaChoiceFor(ability)]
}

function activate(
  seats: ReturnType<typeof createSeat>[],
  state: ReturnType<typeof createTurnState>,
  source: Record<string, any>,
  abilityIndex: number,
  options: { chosenManaColor?: string; additionalPermanentCostCardIds?: string[] } = {},
) {
  return activateLandAbility(
    seats,
    state,
    1,
    source.id,
    abilityIndex,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.additionalPermanentCostCardIds,
    undefined,
    undefined,
    options.chosenManaColor,
  )
}

describe('fixed and chosen artifact mana slice 11', () => {
  it('audits every Commander-legal printing and distinct local Oracle profile', async () => {
    const { profiles, oracleProfiles, printingIds } = await readLegalProfiles()
    expect([...oracleProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(oracleProfiles.get(name), name).toHaveProperty('size', 1)
      expect(printingIds.get(name)?.size, name).toBeGreaterThan(0)
      const abilities = getCardActivatedAbilityDefinition(profiles.get(name))?.activatedAbilities ?? []
      expect(abilities.some((ability: Record<string, any>) => ability.manaAbility === true), name)
        .toBe(true)
    }
  })

  it('fully compiles the five color-identity Obelisks and Orzhov Signet', async () => {
    const { profiles } = await readLegalProfiles()
    for (const name of fullySupportedNames) {
      expect(getCardSpellDefinition(profiles.get(name)), name).not.toBeNull()
    }
  })

  it('casts each fully supported card for its printed generic cost', async () => {
    const { profiles } = await readLegalProfiles()
    for (const name of fullySupportedNames) {
      const seat = createSeat()
      const state = createTurnState()
      const profile = profiles.get(name)
      seat.handCards.push(profile)
      seat.manaCounters.colorless = profile.cmc
      const result = castSpell(
        [seat],
        state,
        seat.id,
        profile.id,
        getCardSpellDefinition(profile)!,
      )
      expect(result.ok, name).toBe(true)
      expect(resolveTopOfStack([seat], state).ok, name).toBe(true)
      const permanent = seat.battlefieldCards.find((card) => card.id === profile.id)
      expect(permanent, name).toBeDefined()
      if (['Marble Diamond', 'Moss Diamond', 'Obsidian Obelisk'].includes(name)) {
        expect(permanent?.rotation, name).toBe(90)
      }
    }
  })

  it('activates and resolves every mana ability with the printed output and cost', async () => {
    const { profiles } = await readLegalProfiles()
    for (const name of cohortNames) {
      const profile = profiles.get(name)
      const abilities = getCardActivatedAbilityDefinition(profile)?.activatedAbilities ?? []
      const manaAbilityIndexes = abilities.flatMap((ability: Record<string, any>, index: number) =>
        ability.manaAbility === true ? [index] : [])
      expect(manaAbilityIndexes.length, name).toBeGreaterThan(0)
      for (const abilityIndex of manaAbilityIndexes) {
        const ability = abilities[abilityIndex]
        for (const manaChoice of manaChoiceOptions(ability)) {
          const seat = createSeat()
          const state = createTurnState()
          setActivationRequirements(name, seat)
          const card = {
            ...profile,
            ownerSeatId: seat.id,
            rotation: 0,
            ...getCardActivatedAbilityDefinition(profile),
          }
          if (name === 'Paradise Plume') card.chosenManaColor = 'green'
          seat.battlefieldCards.push(card)
          seat.manaCounters.colorless = 10
          const choice = {
            ...manaChoice,
            ...(name === 'Moonsnare Prototype'
              ? { additionalPermanentCostCardIds: ['tap-cost'] }
              : {}),
          }
          const result = activate([seat], state, card, abilityIndex, choice)
          expect(result.ok, `${name} ${manaChoice.chosenManaColor ?? ''}`).toBe(true)
          // A mana ability doesn't use the stack (605.3b); Phyrexian Atlas triggers as it is tapped for mana.
          expect(state.stack, name).toHaveLength(name === 'Phyrexian Atlas' ? 1 : 0)
          while (state.stack.length > 0) expect(resolveTopOfStack([seat], state).ok, name).toBe(true)
          const manaCost = Object.values(ability.manaCost ?? {}).reduce<number>(
            (total, amount) => total + (typeof amount === 'number' ? amount : 0),
            0,
          )
          const expectedTotal = 10 - manaCost + ability.instructions
            .map(manaOf).filter(Boolean)
            .reduce((total: number, instruction: Record<string, any>) =>
              total + instruction.amount, 0)
          expect(manaTotal(seat), name).toBe(expectedTotal)
          const expectedPool = {
            white: 0,
            blue: 0,
            black: 0,
            red: 0,
            green: 0,
            colorless: 10 - manaCost,
          }
          const expectedRestricted: Record<string, Record<string, number>> = {}
          for (const instruction of ability.instructions.map(manaOf).filter(Boolean)) {
            const color = ability.manaChoice === 'sourceChosenColor'
              ? card.chosenManaColor
              : ['color', 'colors', 'legendaryPermanentColor'].includes(ability.manaChoice)
                ? choice.chosenManaColor
                : instruction.color
            const pool = instruction.spellRestriction
              ? (expectedRestricted[instruction.spellRestriction] ??= {
                white: 0,
                blue: 0,
                black: 0,
                red: 0,
                green: 0,
                colorless: 0,
              })
              : expectedPool
            pool[color] = (pool[color] ?? 0) + instruction.amount
          }
          expect(seat.manaCounters, name).toEqual(expectedPool)
          expect(seat.restrictedManaCounters, name).toEqual(expectedRestricted)
          if (name === 'Myr Reservoir') {
            expect(seat.restrictedManaCounters.myr.colorless, name).toBe(2)
          }
          if (name === 'Obsidian Obelisk' && abilityIndex === 1) {
            expect(seat.restrictedManaCounters.multicolored, name).toBeDefined()
          }
          if (name === 'Moonsnare Prototype') {
            expect(seat.battlefieldCards.find((permanent) => permanent.id === 'tap-cost')?.rotation)
              .toBe(90)
          }
        }
      }
    }
  })

  it('enforces Mox Amber, Mox Jasper, and Mox Opal choice and battlefield requirements', async () => {
    const { profiles } = await readLegalProfiles()
    const makeSource = (name: string) => {
      const seat = createSeat()
      const state = createTurnState()
      const card = {
        ...profiles.get(name),
        ownerSeatId: seat.id,
        rotation: 0,
        ...getCardActivatedAbilityDefinition(profiles.get(name)),
      }
      seat.battlefieldCards.push(card)
      return { seat, state, card }
    }

    const amber = makeSource('Mox Amber')
    expect(activate([amber.seat], amber.state, amber.card, 0, { chosenManaColor: 'green' }).ok)
      .toBe(false)
    amber.seat.battlefieldCards.push(
      makePermanent('legendary-enchantment', 'Legendary Enchantment', ['G']),
      makePermanent('ordinary-creature', 'Creature — Elf', ['G']),
    )
    expect(activate([amber.seat], amber.state, amber.card, 0, { chosenManaColor: 'green' }).ok)
      .toBe(false)
    amber.seat.battlefieldCards.push(
      makePermanent('green-legendary', 'Legendary Creature — Elf', ['G']),
    )
    expect(activate([amber.seat], amber.state, amber.card, 0, { chosenManaColor: 'black' }).ok)
      .toBe(false)
    expect(activate([amber.seat], amber.state, amber.card, 0, { chosenManaColor: 'green' }).ok)
      .toBe(true)

    const amberWalker = makeSource('Mox Amber')
    amberWalker.seat.battlefieldCards.push(
      makePermanent('blue-planeswalker', 'Legendary Planeswalker — Test', ['U']),
    )
    expect(activate(
      [amberWalker.seat],
      amberWalker.state,
      amberWalker.card,
      0,
      { chosenManaColor: 'blue' },
    ).ok).toBe(true)

    const jasper = makeSource('Mox Jasper')
    expect(activate([jasper.seat], jasper.state, jasper.card, 0, { chosenManaColor: 'blue' }).ok)
      .toBe(false)
    jasper.seat.battlefieldCards.push(makePermanent('dragon-artifact', 'Artifact — Dragon'))
    expect(activate([jasper.seat], jasper.state, jasper.card, 0, { chosenManaColor: 'blue' }).ok)
      .toBe(false)
    jasper.seat.battlefieldCards.push(makePermanent('dragon', 'Creature — Dragon'))
    expect(activate([jasper.seat], jasper.state, jasper.card, 0, { chosenManaColor: 'blue' }).ok)
      .toBe(true)

    const opal = makeSource('Mox Opal')
    expect(activate([opal.seat], opal.state, opal.card, 0, { chosenManaColor: 'red' }).ok)
      .toBe(false)
    opal.seat.battlefieldCards.push(makePermanent('non-artifact-one', 'Creature — Elf'))
    expect(activate([opal.seat], opal.state, opal.card, 0, { chosenManaColor: 'red' }).ok)
      .toBe(false)
    opal.seat.battlefieldCards.push(makePermanent('artifact-one', 'Artifact'))
    expect(activate([opal.seat], opal.state, opal.card, 0, { chosenManaColor: 'red' }).ok)
      .toBe(false)
    opal.seat.battlefieldCards.push(
      makePermanent('artifact-two', 'Artifact'),
    )
    expect(activate([opal.seat], opal.state, opal.card, 0, { chosenManaColor: 'red' }).ok)
      .toBe(true)
  })

  it("applies Mox Diamond's discard-or-graveyard entry replacement", async () => {
    const { profiles } = await readLegalProfiles()
    const profile = profiles.get('Mox Diamond')!
    const definition = getCardSpellDefinition(profile)
    expect(definition?.moxDiamondEntryReplacement).toBe(true)

    const seat = createSeat()
    const state = createTurnState()
    const mox = { ...profile, ownerSeatId: seat.id }
    const land = {
      id: 'discarded-land',
      name: 'Forest',
      ownerSeatId: seat.id,
      type_line: 'Basic Land — Forest',
      colors: [],
      keywords: [],
    }
    seat.handCards.push(mox, land)
    expect(castSpell([seat], state, seat.id, mox.id, definition!).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([seat], state, seat.id, { value: 'not-a-land' }).ok)
      .toBe(false)
    expect(resolvePendingKeywordChoice([seat], state, seat.id, { value: land.id }).ok).toBe(true)
    expect(seat.handCards.some((card) => card.id === land.id)).toBe(false)
    expect(seat.graveyardCards.some((card) => card.id === land.id)).toBe(true)
    expect(seat.handCount).toBe(seat.handCards.length)
    expect(seat.graveyardCount).toBe(seat.graveyardCards.length)
    expect(state.stack).toHaveLength(0)
    expect(seat.battlefieldCards.some((card) => card.id === mox.id)).toBe(true)

    const declinedSeat = createSeat()
    const declinedState = createTurnState()
    const declinedMox = { ...profile, id: 'declined-mox', ownerSeatId: declinedSeat.id }
    declinedSeat.handCards.push(declinedMox)
    expect(castSpell(
      [declinedSeat],
      declinedState,
      declinedSeat.id,
      declinedMox.id,
      definition!,
    ).ok).toBe(true)
    expect(resolveTopOfStack([declinedSeat], declinedState).ok).toBe(true)
    expect(declinedSeat.battlefieldCards.some((card) => card.id === declinedMox.id)).toBe(false)
    expect(declinedSeat.graveyardCards.some((card) => card.id === declinedMox.id)).toBe(true)
  })

  it('pays Moonsnare Prototype with another untapped artifact or creature', async () => {
    const { profiles } = await readLegalProfiles()
    const seat = createSeat()
    const state = createTurnState()
    const card = {
      ...profiles.get('Moonsnare Prototype'),
      ownerSeatId: seat.id,
      rotation: 0,
      ...getCardActivatedAbilityDefinition(profiles.get('Moonsnare Prototype')),
    }
    seat.battlefieldCards.push(card)
    expect(activate([seat], state, card, 0).ok).toBe(false)
    seat.battlefieldCards.push(makePermanent('enchantment', 'Enchantment'))
    expect(activate([seat], state, card, 0, {
      additionalPermanentCostCardIds: ['enchantment'],
    }).ok).toBe(false)
    seat.battlefieldCards.push(makePermanent('tap-cost', 'Artifact Creature — Construct'))
    seat.battlefieldCards.find((permanent) => permanent.id === 'tap-cost')!.rotation = 90
    expect(activate([seat], state, card, 0, {
      additionalPermanentCostCardIds: ['tap-cost'],
    }).ok).toBe(false)
    seat.battlefieldCards.find((permanent) => permanent.id === 'tap-cost')!.rotation = 0
    expect(activate([seat], state, card, 0, {
      additionalPermanentCostCardIds: ['tap-cost'],
    }).ok).toBe(true)
    expect(seat.battlefieldCards.find((permanent) => permanent.id === 'tap-cost')?.rotation)
      .toBe(90)
  })

  it('spends Myr Reservoir and Obsidian Obelisk mana only on eligible spells', async () => {
    const makeSpell = (id: string, type_line: string, colors: string[]): any => ({
      id,
      name: id,
      type_line,
      colors,
      keywords: [],
      oracle_text: '',
    })
    const myrSeat = createSeat()
    const myrState = createTurnState()
    myrSeat.restrictedManaCounters.myr = { colorless: 1 }
    const nonMyr = makeSpell('non-myr', 'Creature — Elf', ['G'])
    myrSeat.handCards.push(nonMyr)
    expect(castSpell([myrSeat], myrState, 1, nonMyr.id, {
      speed: 'sorcery',
      permanentType: 'artifact',
      manaCost: { generic: 1 },
      instructions: [],
    }).ok).toBe(false)
    myrSeat.handCards = []
    const myr = makeSpell('myr', 'Artifact Creature — Myr', [])
    myrSeat.handCards.push(myr)
    expect(castSpell([myrSeat], myrState, 1, myr.id, {
      speed: 'sorcery',
      permanentType: 'artifact',
      manaCost: { generic: 1 },
      instructions: [],
    }).ok).toBe(true)

    const multicoloredSeat = createSeat()
    const multicoloredState = createTurnState()
    multicoloredSeat.restrictedManaCounters.multicolored = { green: 1 }
    const monocolored = makeSpell('monocolored', 'Creature — Elf', ['G'])
    multicoloredSeat.handCards.push(monocolored)
    expect(castSpell([multicoloredSeat], multicoloredState, 1, monocolored.id, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 1 },
      instructions: [],
    }).ok).toBe(false)
    multicoloredSeat.handCards = []
    const multicolored = makeSpell('multicolored', 'Creature — Elf Wizard', ['G', 'U'])
    multicoloredSeat.handCards.push(multicolored)
    expect(castSpell([multicoloredSeat], multicoloredState, 1, multicolored.id, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 1 },
      instructions: [],
    }).ok).toBe(true)
  })

  it('applies Myr-only mana to activated abilities of Myr sources', () => {
    const seat = createSeat()
    seat.restrictedManaCounters.myr = { colorless: 1 }
    const myr = makePermanent('myr-source', 'Artifact — Myr')
    const myrCharacteristics = { typeLine: myr.type_line, colors: [] }
    const myrRestrictions = getActivatedAbilityManaRestrictions(myr, myrCharacteristics, seat)
    expect(myrRestrictions).toContain('myr')
    expect(getManaPayment(seat, { generic: 1 }, myrRestrictions)).not.toBeNull()

    const otherArtifact = makePermanent('other-artifact', 'Artifact')
    const otherCharacteristics = { typeLine: otherArtifact.type_line, colors: [] }
    const otherRestrictions = getActivatedAbilityManaRestrictions(
      otherArtifact,
      otherCharacteristics,
      seat,
    )
    expect(otherRestrictions).not.toContain('myr')
    expect(getManaPayment(seat, { generic: 1 }, otherRestrictions)).toBeNull()
  })
})
