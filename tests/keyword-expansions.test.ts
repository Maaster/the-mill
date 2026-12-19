import { describe, expect, it } from 'vitest'
import { toStaticEffects } from '../server/engine/abilities.mjs'
import '../server/engine/index.mjs'
import { expandKeywordAbility } from '../server/engine/keyword-abilities.mjs'

function keywordRecord(value: string) {
  const [keyword, ...parameters] = value.split(':').map((part) => part.trim())
  return { kind: 'keyword' as const, keyword, ...(parameters.length ? { parameters } : {}) }
}
import { deriveCardCharacteristics, getKeywordValue, isProtectedFromCard } from '../server/rules-characteristics.mjs'

describe('keyword ability expansions', () => {
  it('expands supported static keyword records', () => {
    const ability = keywordRecord('Flying')
    expect(ability).toEqual({ kind: 'keyword', keyword: 'Flying' })
    expect(expandKeywordAbility(ability!, 'flyer')).toEqual({ kind: 'static',
      affected: { cardIds: ['flyer'] }, addKeywords: ['Flying'] })
  })

  it('converts the keyword expansion to the native static-effect shape', () => {
    const ability = keywordRecord('Vigilance')
    const { kind, ...nativeAbility } = expandKeywordAbility(ability!, 'vigilant')!
    expect(kind).toBe('static')
    expect(toStaticEffects(nativeAbility)).toEqual([{
      affected: { cardIds: ['vigilant'] }, duration: 'whileSourceOnBattlefield', layer: 'ability',
      operation: { type: 'addKeywords', keywords: ['Vigilance'] },
    }])
  })

  it('expands Toxic as a native static keyword while preserving its printed value', () => {
    const ability = keywordRecord('Toxic:2')
    expect(ability).toEqual({ kind: 'keyword', keyword: 'Toxic', parameters: ['2'] })
    const expanded = expandKeywordAbility(ability!, 'toxic-source')
    expect(expanded).toMatchObject({ kind: 'static', addKeywords: ['Toxic'] })
    const { kind: _kind, ...nativeAbility } = expanded!
    const card = { id: 'toxic-source', type_line: 'Creature — Phyrexian', keywords: [], keywordValues: { Toxic: 2 } }
    const characteristics = deriveCardCharacteristics(card, toStaticEffects(nativeAbility),
      [{ id: 1, battlefieldCards: [card] }], { turnNumber: 1 })
    expect(characteristics.keywords).toContain('Toxic')
    expect(getKeywordValue(card, 'Toxic')).toBe(2)
  })

  it('leaves unsupported keyword records on their existing path', () => {
    const ability = keywordRecord('Mobilize:2')
    expect(ability).toEqual({ kind: 'keyword', keyword: 'Mobilize', parameters: ['2'] })
    expect(expandKeywordAbility(ability!, 'mobilizer')).toBeNull()
  })

  it('expands Prowess into a triggered effect program', () => {
    const ability = keywordRecord('Prowess')
    expect(expandKeywordAbility(ability!, 'prowess-source')).toEqual({
      kind: 'triggered',
      eventType: 'noncreature-spell-cast',
      instructions: [{ type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
        power: 1, toughness: 1, duration: 'untilEndOfTurn' }] }],
    })
  })

  it('expands Exalted into an attacks-alone event program', () => {
    const ability = keywordRecord('Exalted')
    expect(expandKeywordAbility(ability!, 'exalted-source')).toEqual({
      kind: 'triggered',
      eventType: 'creature-attacks-alone',
      instructions: [{ type: 'effectProgram', eventCardId: 'eventCard',
        program: [{ op: 'modify', objects: { card: { slot: 'eventCardId' } },
          power: 1, toughness: 1, duration: 'untilEndOfTurn' }] }],
    })
  })

  it('expands Training into the native static keyword ability', () => {
    const ability = keywordRecord('Training')
    expect(ability).toEqual({ kind: 'keyword', keyword: 'Training' })
    expect(expandKeywordAbility(ability!, 'training-creature')).toEqual({
      kind: 'static', affected: { cardIds: ['training-creature'] }, addKeywords: ['Training'],
    })
  })

  it('expands Battle cry to give each other attacker +1/+0', () => {
    const ability = keywordRecord('Battle cry')
    expect(ability).toEqual({ kind: 'keyword', keyword: 'Battle cry' })
    expect(expandKeywordAbility(ability!, 'battle-cry-source', {
      type: 'creature-attacked', cardId: 'battle-cry-source',
      attackingCardIds: ['battle-cry-source', 'attacker-one', 'attacker-two'],
    })).toEqual({
      kind: 'triggered', eventType: 'creature-attacked', filterCardId: 'battle-cry-source',
      instructions: [{ type: 'effectProgram', program: [
        { op: 'modify', objects: { card: 'attacker-one' }, power: 1, toughness: 0, duration: 'untilEndOfTurn' },
        { op: 'modify', objects: { card: 'attacker-two' }, power: 1, toughness: 0, duration: 'untilEndOfTurn' },
      ] }],
    })
    expect(expandKeywordAbility(ability!, 'battle-cry-source', {
      type: 'creature-attacked', cardId: 'battle-cry-source', attackingCardIds: ['battle-cry-source'],
    })).toBeNull()
  })

  it('expands Afterlife into a death trigger that creates the printed Spirit count', () => {
    const ability = keywordRecord('Afterlife:2')
    expect(ability).toEqual({ kind: 'keyword', keyword: 'Afterlife', parameters: ['2'] })
    expect(expandKeywordAbility(ability!, 'afterlife-source')).toEqual({
      kind: 'triggered', eventType: 'creature-died', filterCardId: 'afterlife-source',
      instructions: [{ type: 'effectProgram', program: [{ op: 'createTokens', amount: 2, token: {
        name: 'Spirit', typeLine: 'Token Creature — Spirit', power: 1, toughness: 1,
        colors: ['W', 'B'], keywords: ['Flying'], oracleText: '',
      } }] }],
    })
    expect(expandKeywordAbility({ ...ability!, parameters: ['0'] }, 'afterlife-source')).toBeNull()
  })

  it('expands Undying and Persist into death triggers that return the creature with a counter', () => {
    for (const [keyword, counterType] of [['Undying', 'plusOne'], ['Persist', 'minusOne']]) {
      const ability = keywordRecord(keyword)
      expect(ability).toEqual({ kind: 'keyword', keyword })
      expect(expandKeywordAbility(ability!, 'returning-source')).toEqual({
        kind: 'triggered', eventType: 'creature-died', filterCardId: 'returning-source',
        instructions: [{ type: 'effectProgram', targetCardId: 'eventCard', program: [
          { op: 'mark', mark: 'returnedWithCounter', card: { slot: 'targetCardId' }, data: { counterType } },
        ] }],
      })
    }
  })

  it('expands Frenzy and Poisonous into their combat triggers', () => {
    const frenzy = keywordRecord('Frenzy:2')
    expect(expandKeywordAbility(frenzy!, 'frenzy-source')).toEqual({
      kind: 'triggered', eventType: 'attacker-unblocked', filterCardId: 'frenzy-source',
      instructions: [{ type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
        power: 2, duration: 'untilEndOfTurn' }] }],
    })
    const poisonous = keywordRecord('Poisonous:3')
    expect(expandKeywordAbility(poisonous!, 'poisonous-source')).toEqual({
      kind: 'triggered', eventType: 'damage-dealt', filterSourceCardId: 'poisonous-source', filterPlayerDamage: true,
      instructions: [{ type: 'effectProgram', targetSeatId: 'eventTargetSeat',
        program: [{ op: 'addPoison', players: { seat: { slot: 'targetSeatId' } }, amount: 3 }] }],
    })
    expect(expandKeywordAbility({ ...frenzy!, parameters: ['0'] }, 'frenzy-source')).toBeNull()
  })

  it('expands Fading and Vanishing into upkeep triggers that tick the source', () => {
    for (const [keyword, mark] of [['Fading', 'fadingTick'], ['Vanishing', 'vanishingTick']]) {
      const ability = keywordRecord(`${keyword}:3`)
      expect(expandKeywordAbility(ability!, 'ticking-source')).toEqual({
        kind: 'triggered', eventType: 'upkeep-begins', filterCardId: 'ticking-source',
        instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark, objects: { source: true } }] }],
      })
    }
  })

  it('expands Afflict into a blocked trigger that makes the defending player lose life', () => {
    const ability = keywordRecord('Afflict:2')
    expect(ability).toEqual({ kind: 'keyword', keyword: 'Afflict', parameters: ['2'] })
    expect(expandKeywordAbility(ability!, 'afflict-source')).toEqual({
      kind: 'triggered', eventType: 'creature-becomes-blocked', filterCardId: 'afflict-source',
      instructions: [{ type: 'effectProgram', targetSeatId: 'eventDefenderSeat',
        program: [{ op: 'loseLife', players: { seat: { slot: 'targetSeatId' } }, amount: 2 }] }],
    })
    expect(expandKeywordAbility({ ...ability!, parameters: ['not-number'] }, 'afflict-source')).toBeNull()
  })

  it('expands Bushido into block and becomes-blocked triggers', () => {
    const ability = keywordRecord('Bushido:2')
    expect(ability).toEqual({ kind: 'keyword', keyword: 'Bushido', parameters: ['2'] })
    for (const eventType of ['creature-blocks', 'creature-becomes-blocked']) {
      expect(expandKeywordAbility(ability!, 'bushido-source', { type: eventType })).toEqual({
        kind: 'triggered', eventType, filterCardId: 'bushido-source',
        instructions: [{ type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
          power: 2, toughness: 2, duration: 'untilEndOfTurn' }] }],
      })
    }
    expect(expandKeywordAbility({ ...ability!, parameters: ['0'] }, 'bushido-source',
      { type: 'creature-blocks' })).toBeNull()
  })

  it('expands Rampage using the number of blockers beyond the first', () => {
    const ability = keywordRecord('Rampage:2')
    expect(ability).toEqual({ kind: 'keyword', keyword: 'Rampage', parameters: ['2'] })
    expect(expandKeywordAbility(ability!, 'rampage-source', {
      type: 'creature-becomes-blocked', blockerCount: 3,
    })).toEqual({
      kind: 'triggered', eventType: 'creature-becomes-blocked', filterCardId: 'rampage-source',
      instructions: [{ type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
        power: 4, toughness: 4, duration: 'untilEndOfTurn' }] }],
    })
    expect(expandKeywordAbility(ability!, 'rampage-source', {
      type: 'creature-becomes-blocked', blockerCount: 1,
    })).toBeNull()
  })

  it('expands Dethrone into a trigger that adds a +1/+1 counter to the attacker', () => {
    const ability = keywordRecord('Dethrone')
    expect(expandKeywordAbility(ability!, 'dethrone-source')).toEqual({
      kind: 'triggered', eventType: 'dethrone-triggered', filterCardId: 'dethrone-source',
      instructions: [{ type: 'effectProgram', eventCardId: 'eventCard',
        program: [{ op: 'addCounters', objects: { card: { slot: 'eventCardId' } },
          counterType: '+1/+1', amount: 1 }] }],
    })
  })

  it('expands Melee using the number of different opponents attacked', () => {
    const ability = keywordRecord('Melee')
    expect(expandKeywordAbility(ability!, 'melee-source', {
      type: 'melee-triggered', opponentCount: 2,
    })).toEqual({
      kind: 'triggered', eventType: 'melee-triggered', filterCardId: 'melee-source',
      instructions: [{ type: 'effectProgram', program: [{ op: 'modify', objects: { source: true },
        power: 2, toughness: 2, duration: 'untilEndOfTurn' }] }],
    })
    expect(expandKeywordAbility(ability!, 'melee-source', {
      type: 'melee-triggered', opponentCount: 0,
    })).toBeNull()
  })

  it('expands Ingest into a combat damage trigger that exiles the damaged player’s top card', () => {
    const ability = keywordRecord('Ingest')
    expect(expandKeywordAbility(ability!, 'ingest-source')).toEqual({
      kind: 'triggered', eventType: 'damage-dealt', filterSourceCardId: 'ingest-source',
      filterPlayerDamage: true, filterCombatDamage: true,
      instructions: [{ type: 'effectProgram', targetSeatId: 'eventTargetSeat',
        program: [{ op: 'exileFromLibrary', player: { seat: { slot: 'targetSeatId' } }, reason: 'ingest' }] }],
    })
  })

  it('expands Renown into a combat damage trigger that marks its source renowned', () => {
    const ability = keywordRecord('Renown:2')
    expect(ability).toEqual({ kind: 'keyword', keyword: 'Renown', parameters: ['2'] })
    expect(expandKeywordAbility(ability!, 'renown-source')).toEqual({
      kind: 'triggered', eventType: 'damage-dealt', filterSourceCardId: 'renown-source',
      filterPlayerDamage: true, filterCombatDamage: true,
      instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'renowned',
        objects: { source: true }, amount: 2 }] }],
    })
    expect(expandKeywordAbility({ ...ability!, parameters: ['0'] }, 'renown-source')).toBeNull()
  })

  it('expands Changeling into the native all-creature-types static effect', () => {
    const ability = keywordRecord('Changeling')
    const expanded = expandKeywordAbility(ability!, 'shapeshifter')
    expect(expanded).toEqual({ kind: 'static', affected: { cardIds: ['shapeshifter'] }, allCreatureTypes: true })
    const { kind: _kind, ...nativeAbility } = expanded!
    const effects = toStaticEffects(nativeAbility)
    expect(effects).toEqual([{ affected: { cardIds: ['shapeshifter'] }, duration: 'whileSourceOnBattlefield',
      layer: 'type', operation: { type: 'addAllCreatureTypes' } }])
    const permanent = { id: 'shapeshifter', name: 'Shapeshifter', type_line: 'Creature — Shapeshifter', keywords: [], colors: [] }
    const characteristics = deriveCardCharacteristics(permanent, effects, [{ id: 1, battlefieldCards: [permanent] }],
      { turnNumber: 1 })
    expect(characteristics.allCreatureTypes).toBe(true)
  })

  it.each(['spell-cast', 'ability-targeted'] as const)('expands Ward 2 into a %s triggered payment', (type) => {
    const ability = keywordRecord('Ward:2')
    expect(expandKeywordAbility(ability!, 'ward-source', {
      type, targetCardId: 'ward-source', seatId: 2, controllerSeatId: 1, stackObjectId: 'stack-1',
    })).toEqual({ kind: 'triggered', eventType: type, filterTargetCardId: 'ward-source', filterSeatId: 2,
      instructions: [{ type: 'effectProgram', stackObjectId: 'stack-1', eventSeatId: 2, program: [{ op: 'mark',
        mark: 'wardPaymentRequested', data: { targetStackObjectId: { slot: 'stackObjectId' },
          payerSeatId: { slot: 'eventSeatId' }, amount: 2 } }] }] })
  })

  it('keeps Ward costs outside the numeric generic subset on the existing path', () => {
    const ability = keywordRecord('Ward:PayLife<2>')
    expect(expandKeywordAbility(ability!, 'ward-source', {
      type: 'spell-cast', targetCardId: 'ward-source', seatId: 2, controllerSeatId: 1, stackObjectId: 'stack-1',
    })).toBeNull()
  })

  it.each(['Menace', 'First Strike', 'Lifelink', 'Deathtouch', 'Defender',
    'Double Strike', 'Indestructible', 'Hexproof', 'Flash', 'Fear', 'Shadow', 'Shroud',
    'Horsemanship', 'Intimidate', 'Skulk', 'Devoid', 'Infect', 'Flanking', 'Wither', 'Decayed'])(
    'expands %s into a native static effect that supplies the keyword', (keyword) => {
      const ability = keywordRecord(keyword)
      const expanded = expandKeywordAbility(ability!, `source-${keyword}`)
      expect(expanded).toMatchObject({ kind: 'static',
        affected: { cardIds: [`source-${keyword}`] }, addKeywords: [keyword] })
      const { kind: _kind, ...nativeAbility } = expanded!
      const effects = toStaticEffects(nativeAbility)
      const permanent = { id: `source-${keyword}`, name: 'Keyword test', type_line: 'Creature — Human',
        keywords: [], colors: keyword === 'Devoid' ? ['U', 'R'] : [] }
      const seats = [{ id: 1, battlefieldCards: [permanent] }]
      const characteristics = deriveCardCharacteristics(permanent, effects, seats, { turnNumber: 1 })
      expect(characteristics.keywords).toContain(keyword)
      if (keyword === 'Devoid') expect(characteristics.colors).toEqual([])
    },
  )

  it.each([
    ['Island', 'Islandwalk'],
    ['Swamp', 'Swampwalk'],
    ['Forest', 'Forestwalk'],
    ['Mountain', 'Mountainwalk'],
    ['Plains', 'Plainswalk'],
  ])('expands Landwalk:%s into %s', (basicLand, keyword) => {
    const ability = keywordRecord(`Landwalk:${basicLand}`)
    expect(ability).toEqual({ kind: 'keyword', keyword: 'Landwalk', parameters: [basicLand] })
    expect(expandKeywordAbility(ability!, 'landwalker')).toEqual({ kind: 'static',
      affected: { cardIds: ['landwalker'] }, addKeywords: [keyword] })
  })

  it.each([
    ['Desert', 'Desertwalk'],
    ['Land.Legendary:Legendary land', 'Legendary landwalk'],
    ['Land.nonBasic:Nonbasic land', 'Nonbasic landwalk'],
    ['Land.Snow:snow Land', 'Snow landwalk'],
    ['Forest.Snow:snow Forest', 'Snow Forestwalk'],
    ['Plains.Snow:Snow Plains', 'Snow Plainswalk'],
    ['Swamp.Snow:snow Swamp', 'Snow Swampwalk'],
  ])('expands Landwalk:%s into %s', (qualifier, keyword) => {
    const ability = keywordRecord(`Landwalk:${qualifier}`)
    expect(expandKeywordAbility(ability!, 'landwalker')).toEqual({ kind: 'static',
      affected: { cardIds: ['landwalker'] }, addKeywords: [keyword] })
  })

  it.each([
    ['white', 'W'],
    ['blue', 'U'],
    ['black', 'B'],
    ['red', 'R'],
    ['green', 'G'],
  ])('expands Protection from %s and protects from matching sources', (color, symbol) => {
    const ability = keywordRecord(`Protection from ${color}`)
    const expanded = expandKeywordAbility(ability!, 'protected-creature')
    const keyword = `Protection from ${color[0].toUpperCase()}${color.slice(1)}`
    expect(expanded).toMatchObject({ kind: 'static', addKeywords: [keyword] })
    const { kind: _kind, ...nativeAbility } = expanded!
    const effects = toStaticEffects(nativeAbility)
    const permanent = { id: 'protected-creature', name: 'Protected creature', type_line: 'Creature — Human',
      keywords: [], colors: [] }
    const seats = [{ id: 1, battlefieldCards: [permanent] }]
    const characteristics = deriveCardCharacteristics(permanent, effects, seats, { turnNumber: 1 })
    const matchingSource = { id: 'source-spell', type_line: 'Instant', colors: [symbol] }
    expect(isProtectedFromCard(characteristics, matchingSource, { colors: [symbol], typeLine: 'Instant' })).toBe(true)
    expect(isProtectedFromCard(characteristics, matchingSource, { colors: ['G'], typeLine: 'Instant' }))
      .toBe(color === 'green')
  })

  it('expands Protection from each color and Protection from everything', () => {
    const eachColor = keywordRecord('Protection from each color')
    const everything = keywordRecord('Protection from everything')
    const colors = ['White', 'Blue', 'Black', 'Red', 'Green'].map((color) => `Protection from ${color}`)
    expect(expandKeywordAbility(eachColor!, 'all-color-protected')).toMatchObject({
      kind: 'static', affected: { cardIds: ['all-color-protected'] }, addKeywords: colors,
    })
    expect(expandKeywordAbility(everything!, 'protected-from-everything')).toMatchObject({
      kind: 'static', affected: { cardIds: ['protected-from-everything'] },
      addKeywords: ['Protection from Everything'],
    })

    const permanent = { id: 'all-color-protected', name: 'Protected creature', type_line: 'Creature — Human',
      keywords: [], colors: [] }
    const eachColorEffects = toStaticEffects({ affected: { cardIds: [permanent.id] }, addKeywords: colors })
    const characteristics = deriveCardCharacteristics(permanent, eachColorEffects,
      [{ id: 1, battlefieldCards: [permanent] }], { turnNumber: 1 })
    expect(isProtectedFromCard(characteristics, { colors: ['R'] }, { colors: ['R'], typeLine: 'Instant' })).toBe(true)

    const protectedFromEverything = { ...permanent, id: 'protected-from-everything' }
    const everythingEffects = toStaticEffects({ affected: { cardIds: [protectedFromEverything.id] },
      addKeywords: ['Protection from Everything'] })
    const everythingCharacteristics = deriveCardCharacteristics(protectedFromEverything, everythingEffects,
      [{ id: 1, battlefieldCards: [protectedFromEverything] }], { turnNumber: 1 })
    expect(isProtectedFromCard(everythingCharacteristics, { colors: [] }, { colors: [], typeLine: 'Artifact' })).toBe(true)
  })

  it.each([
    ['Artifact', 'artifacts', 'Artifact — Equipment'],
    ['Creature', 'creatures', 'Creature — Human'],
    ['Enchantment', 'enchantments', 'Enchantment — Aura'],
    ['Planeswalker', 'planeswalkers', 'Planeswalker — Jace'],
    ['Instant', 'instants', 'Instant'],
    ['Land', 'lands', 'Land — Forest'],
    ['Snow', 'snow', 'Snow Artifact'],
  ])('expands Protection:%s and protects from matching types', (parameter, quality, matchingType) => {
    const ability = keywordRecord(`Protection:${parameter}`)
    const expanded = expandKeywordAbility(ability!, 'qualified-protector')
    expect(expanded).toMatchObject({ kind: 'static', addKeywords: [`Protection from ${quality}`] })
    const { kind: _kind, ...nativeAbility } = expanded!
    const effects = toStaticEffects(nativeAbility)
    const permanent = { id: 'qualified-protector', name: 'Protector', type_line: 'Creature — Elf', keywords: [], colors: [] }
    const characteristics = deriveCardCharacteristics(permanent, effects, [{ id: 1, battlefieldCards: [permanent] }],
      { turnNumber: 1 })
    expect(isProtectedFromCard(characteristics, { type_line: matchingType }, { typeLine: matchingType, colors: [] })).toBe(true)
    expect(isProtectedFromCard(characteristics, { type_line: 'Sorcery' }, { typeLine: 'Sorcery', colors: [] })).toBe(false)
  })

  it.each([
    ['Angel', 'Angels'], ['Archon', 'Archons'], ['Assassin', 'Assassins'],
    ['Beast', 'Beasts'], ['Cleric', 'Clerics'], ['Coyote', 'Coyotes'],
    ['Demon', 'Demons'], ['Dragon', 'Dragons'], ['Elf', 'Elves'],
    ['Goblin', 'Goblins'], ['Homarid', 'Homarids'], ['Human', 'Humans'],
    ['Kavu', 'Kavus'], ['Robot', 'Robots'], ['Spirit', 'Spirits'],
    ['Vampire', 'Vampires'], ['Werewolf', 'Werewolves'], ['Wizard', 'Wizards'],
    ['Zombie', 'Zombies'],
  ])('expands Protection:%s to creature subtype protection', (parameter, quality) => {
    const ability = keywordRecord(`Protection:${parameter}`)
    const expanded = expandKeywordAbility(ability!, `protected-${parameter}`)
    expect(expanded).toMatchObject({ kind: 'static', addKeywords: [`Protection from ${quality}`] })
    const { kind: _kind, ...nativeAbility } = expanded!
    const source = { id: 'source', type_line: `Creature — ${parameter}`, keywords: [], colors: [] }
    const protectedCard = { id: `protected-${parameter}`, type_line: 'Creature — Human', keywords: [], colors: [] }
    const characteristics = deriveCardCharacteristics(protectedCard, toStaticEffects(nativeAbility),
      [{ id: 1, battlefieldCards: [source, protectedCard] }], { turnNumber: 1 })
    expect(isProtectedFromCard(characteristics, source, { typeLine: source.type_line, colors: [] })).toBe(true)
    const unrelated = { ...source, type_line: 'Creature — Warrior' }
    expect(isProtectedFromCard(characteristics, unrelated, { typeLine: unrelated.type_line, colors: [] })).toBe(false)
  })
})
