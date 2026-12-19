import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { activateLandAbility, castSpell, resolveTopOfStack } from '../server/rules-engine.mjs'
import {
  getCardActivatedAbilityDefinition,
  getCardKeywordAbilityCount,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'

const cohortNames = [
  'Altar of the Lost', 'Altar of the Pantheon', 'Arc Reactor', 'Arcane Signet',
  "Arcum's Astrolabe", 'Atarka Monument', 'Azorius Keyrune', 'Azorius Signet',
  'Basalt Monolith', "Bender's Waterskin", 'Bloodstone Cameo', "Bonder's Ornament",
  'Boros Keyrune', 'Boros Signet', 'Bounty Board', 'Brass Infiniscope', 'Caged Sun',
  'Carnelian Orb of Dragonkind', 'Celestial Prism', 'Charcoal Diamond',
  'Chromatic Lantern', 'Chrome Mox', 'Chronatog Totem', 'Coldsteel Heart',
  'Conversion Apparatus', 'Corrupted Grafstone', 'Coveted Jewel',
  'Crystal Skull, Isu Spyglass', 'Cursed Mirror', 'Darksteel Ingot',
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
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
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

function createArtifact(name: string, oracleText: string, keywords: string[] = []): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: 'Artifact',
    mana_cost: '{3}',
    cmc: 0,
    colors: [],
    keywords,
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: oracleText,
    card_faces: [],
    rotation: 0,
  }
  return { ...card, ...getCardActivatedAbilityDefinition(card) }
}

function activateWithChoice(
  seat: ReturnType<typeof createSeat>,
  state: ReturnType<typeof createTurnState>,
  cardId: string,
  chosenColor?: string,
  chosenColors?: string[],
) {
  return activateLandAbility(
    [seat], state, 1, cardId, 0,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, chosenColor, chosenColors,
  )
}

describe('fixed and chosen artifact mana slice 8', () => {
  it('audits all 30 names across their local Commander-legal Oracle profiles', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT id, name, type_line, mana_cost, oracle_text, keywords, card_faces, legalities
      FROM cards WHERE name IN (${escapedNames})
    `)
    const legalProfiles = new Map<string, Set<string>>()
    const legalPrintings = new Map<string, number>()
    const localCards = new Map<string, any>()
    try {
      for (const [id, name, typeLine, manaCost, oracleText, keywords, cardFaces, legalities]
        of result[0]?.values ?? []) {
        if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
        const faces = JSON.parse(String(cardFaces || '[]'))
        const profile = String(oracleText || faces.map((face: { oracle_text?: string }) =>
          face.oracle_text ?? '').join(' // '))
        legalProfiles.set(String(name), legalProfiles.get(String(name)) ?? new Set())
        legalProfiles.get(String(name))?.add(profile)
        legalPrintings.set(String(name), (legalPrintings.get(String(name)) ?? 0) + 1)
        localCards.set(String(name), localCards.get(String(name)) ?? {
          id,
          name,
          type_line: typeLine,
          mana_cost: manaCost,
          oracle_text: oracleText,
          keywords: JSON.parse(String(keywords || '[]')),
          card_faces: faces,
        })
      }
    } finally {
      database.close()
    }
    expect([...legalProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(legalPrintings.get(name), `${name} has a Commander-legal printing`).toBeGreaterThan(0)
      expect(legalProfiles.get(name), `${name} has one Oracle profile`).toHaveProperty('size', 1)
    }
    for (const name of [
      'Arc Reactor', 'Arcane Signet', 'Azorius Signet', 'Bloodstone Cameo',
      'Boros Signet', 'Celestial Prism', 'Charcoal Diamond', 'Corrupted Grafstone',
      'Darksteel Ingot',
    ]) {
      const card = localCards.get(name)
      expect(getCardActivatedAbilityDefinition(card)?.activatedAbilities, name)
        .toHaveLength(1)
      expect(getCardSpellDefinition(card), name).not.toBeNull()
    }
  })

  it('compiles fixed paired outputs, commander-identity choices, and graveyard-color choices', () => {
    expect(getCardActivatedAbilityDefinition(createArtifact(
      'Azorius Signet',
      '{1}, {T}: Add {W}{U}.',
    ))?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { generic: 1 },
      tapCost: true,
      manaAbility: true,
      instructions: [
        legacy({ type: 'addMana', color: 'white', amount: 1 }),
        legacy({ type: 'addMana', color: 'blue', amount: 1 }),
      ],
    })
    expect(getCardActivatedAbilityDefinition(createArtifact(
      'Arcane Signet',
      "{T}: Add one mana of any color in your commander's color identity.",
    ))?.activatedAbilities?.[0]).toMatchObject({
      manaChoice: 'commanderColor',
      instructions: [legacy({ type: 'addMana', color: 'white', amount: 1 })],
    })
    expect(getCardActivatedAbilityDefinition(createArtifact(
      'Corrupted Grafstone',
      '{T}: Choose a color of a card in your graveyard. Add one mana of that color.',
    ))?.activatedAbilities?.[0]).toMatchObject({
      manaChoice: 'graveyardColor',
      instructions: [legacy({ type: 'addMana', color: 'white', amount: 1 })],
    })
  })

  it('resolves Signet output only after paying its generic activation cost', () => {
    const seat = createSeat()
    const state = createTurnState()
    const signet = createArtifact('Azorius Signet', '{1}, {T}: Add {W}{U}.')
    seat.battlefieldCards.push(signet)
    seat.manaCounters.colorless = 1

    expect(activateLandAbility([seat], state, 1, signet.id, 0).ok).toBe(true)
    expect(seat.manaCounters.colorless).toBe(0)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters).toMatchObject({ white: 1, blue: 1 })
  })

  it('resolves each listed color option and pays Celestial Prism’s generic cost', () => {
    for (const [color, expectedColor] of [['black', 'black'], ['red', 'red']]) {
      const seat = createSeat()
      const state = createTurnState()
      const cameo = createArtifact('Bloodstone Cameo', '{T}: Add {B} or {R}.')
      seat.battlefieldCards.push(cameo)

      expect(activateWithChoice(seat, state, cameo.id, color).ok).toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(seat.manaCounters[expectedColor as keyof typeof seat.manaCounters]).toBe(1)
    }

    const seat = createSeat()
    const state = createTurnState()
    const prism = createArtifact('Celestial Prism', '{2}, {T}: Add one mana of any color.')
    seat.manaCounters.colorless = 2
    seat.battlefieldCards.push(prism)
    expect(activateWithChoice(seat, state, prism.id, 'green').ok).toBe(true)
    expect(seat.manaCounters.colorless).toBe(0)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.green).toBe(1)
  })

  it("restricts Arcane Signet to the commander's color identity", () => {
    const seat = createSeat()
    const state = createTurnState()
    const signet = createArtifact(
      'Arcane Signet',
      "{T}: Add one mana of any color in your commander's color identity.",
    )
    seat.commanderCard = { color_identity: ['W', 'U'] }
    seat.battlefieldCards.push(signet)

    expect(activateWithChoice(seat, state, signet.id, 'red').ok).toBe(false)
    expect(activateWithChoice(seat, state, signet.id, 'blue').ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(1)
  })

  it('restricts Corrupted Grafstone to a color among cards in its controller’s graveyard', () => {
    const seat = createSeat()
    const state = createTurnState()
    const grafstone = createArtifact(
      'Corrupted Grafstone',
      '{T}: Choose a color of a card in your graveyard. Add one mana of that color.',
    )
    seat.graveyardCards.push({ id: 'green-card', colors: ['G'] })
    seat.battlefieldCards.push(grafstone)

    expect(activateWithChoice(seat, state, grafstone.id, 'red').ok).toBe(false)
    expect(activateWithChoice(seat, state, grafstone.id, 'green').ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.green).toBe(1)
  })

  it('supports repeated colors in a mana bundle but rejects colorless choices', () => {
    const seat = createSeat()
    const state = createTurnState()
    const altar = createArtifact(
      'Two-Color Bundle',
      '{T}: Add two mana in any combination of colors.',
    )
    seat.battlefieldCards.push(altar)

    expect(activateWithChoice(seat, state, altar.id, undefined, ['colorless', 'blue']).ok)
      .toBe(false)
    expect(activateWithChoice(seat, state, altar.id, undefined, ['blue', 'blue']).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(2)
    expect(getCardActivatedAbilityDefinition(createArtifact(
      'Unsupported Colorless Bundle',
      '{T}: Add two mana in any combination of colors or colorless.',
    ))).toBeNull()
  })

  it('promotes only cards whose complete Oracle text has supported entry and mana behavior', () => {
    const cardExamples = [
      {
        name: 'Arc Reactor',
        oracleText: 'Improvise (Your artifacts can help cast this spell. Each artifact you tap after you’re done activating mana abilities pays for {1}.)\nThis artifact enters tapped.\n{T}: Add {C}{C}{C}.',
        keywords: ['Improvise'],
      },
      {
        name: 'Bloodstone Cameo',
        oracleText: '{T}: Add {B} or {R}.',
      },
      {
        name: 'Boros Signet',
        oracleText: '{1}, {T}: Add {R}{W}.',
      },
      {
        name: 'Charcoal Diamond',
        oracleText: 'This artifact enters tapped.\n{T}: Add {B}.',
      },
      {
        name: 'Darksteel Ingot',
        oracleText: 'Indestructible (Effects that say “destroy” don’t destroy this artifact.)\n{T}: Add one mana of any color.',
        keywords: ['Indestructible'],
      },
    ]
    for (const { name, oracleText, keywords = [] } of cardExamples) {
      const card = createArtifact(name, oracleText, keywords)
      expect(card.activatedAbilities).toHaveLength(1)
      expect(getCardSpellDefinition(card), name).not.toBeNull()
    }
    expect(getCardSpellDefinition(createArtifact(
      'Arc Reactor',
      'Improvise (Your artifacts can help cast this spell. Each artifact you tap after you’re done activating mana abilities pays for {1}.)\nThis artifact enters tapped.\n{T}: Add {C}{C}{C}.',
      ['Improvise'],
    ))?.entersTapped).toBe(true)
    expect(getCardKeywordAbilityCount(createArtifact(
      'Arc Reactor',
      'Improvise (Your artifacts can help cast this spell.)',
      ['Improvise'],
    ), 'Improvise')).toBe(1)
    expect(getCardKeywordAbilityCount(createArtifact(
      'Darksteel Ingot',
      'Indestructible (Effects that say “destroy” don’t destroy this artifact.)',
      ['Indestructible'],
    ), 'Indestructible')).toBe(1)
    expect(getCardSpellDefinition(createArtifact(
      'Charcoal Diamond',
      'This artifact enters tapped.\n{T}: Add {B}.',
    ))?.entersTapped).toBe(true)
  })

  it('restricts Altar of the Lost mana to Flashback spells cast from a graveyard', () => {
    const seat = createSeat()
    const state = createTurnState()
    const altar = createArtifact(
      'Altar of the Lost',
      'This artifact enters tapped.\n{T}: Add two mana in any combination of colors. Spend this mana only to cast spells with flashback from a graveyard.',
    )
    expect(altar.activatedAbilities?.[0]).toMatchObject({
      manaChoice: 'manaBundle',
      manaChoiceCount: 2,
    })
    seat.battlefieldCards.push(altar)
    expect(activateWithChoice(seat, state, altar.id, undefined, ['blue', 'green']).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.restrictedManaCounters?.['flashback-from-graveyard']).toMatchObject({
      blue: 1,
      green: 1,
    })

    const ordinarySpell = {
      id: 'ordinary-spell',
      name: 'Ordinary Spell',
      type_line: 'Instant',
      mana_cost: '{2}',
      cmc: 2,
      colors: [],
      keywords: [],
      oracle_text: 'Draw a card.',
    }
    seat.handCards.push(ordinarySpell)
    expect(castSpell([seat], state, 1, ordinarySpell.id, getCardSpellDefinition(ordinarySpell)).ok)
      .toBe(false)

    const flashbackSpell = {
      id: 'think-twice',
      name: 'Think Twice',
      ownerSeatId: 1,
      type_line: 'Instant',
      keywords: ['Flashback'],
      scryfall_uri: 'manual:Think Twice',
    }
    seat.graveyardCards.push(flashbackSpell)
    seat.manaCounters.colorless = 1
    expect(castSpell(
      [seat],
      state,
      1,
      flashbackSpell.id,
      getCardSpellDefinition(flashbackSpell),
      {},
      [],
      { sourceZone: 'graveyard' },
    ).ok).toBe(true)

  })

  it('does not guess unsupported additional activated text', () => {
    expect(getCardActivatedAbilityDefinition(createArtifact(
      'Unsupported Signet',
      '{1}, {T}: Add {W}{U} and one mana of any color.',
    ))).toBeNull()
  })
})
