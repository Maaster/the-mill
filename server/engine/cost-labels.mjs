// Descriptions of cost parts (engine/costs.mjs) for the client's cast dialog:
// the kind, how many objects, from which zone, a label, and the filter (which
// the client uses only to narrow its list; the server checks the payment).
// No imports, so card-rules can use it without a module cycle.

const ZONES = { sacrifice: 'battlefield', tapUntapped: 'battlefield', returnToHand: 'battlefield', discard: 'hand', exileFromHand: 'hand', putOnLibraryFromHand: 'hand', putOnLibraryBottomFromGraveyard: 'graveyard', putOpponentExiledIntoGraveyard: 'opponentExile', putLinkedExiledIntoGraveyard: 'linkedExile', putCounter: 'battlefield',
  exileFromGraveyard: 'graveyard', behold: 'battlefieldOrHand', exilePermanent: 'battlefield', untapTapped: 'battlefield',
  reveal: 'hand', removeCounters: 'battlefield', waterbend: 'battlefield' }
const VERBS = { sacrifice: 'Sacrifice', tapUntapped: 'Tap', returnToHand: 'Return', discard: 'Discard', exileFromHand: 'Exile', putOnLibraryFromHand: 'Put', putOnLibraryBottomFromGraveyard: 'Put', putOpponentExiledIntoGraveyard: 'Put', putLinkedExiledIntoGraveyard: 'Put', putCounter: 'Put',
  exileFromGraveyard: 'Exile', behold: 'Behold', exilePermanent: 'Exile', untapTapped: 'Untap', reveal: 'Reveal' }
const NUMBERS = ['a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const COLORS = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }

function flattenAllOfFilter(one) {
  if (!one || !Array.isArray(one.allOf)) return one
  const merged = { ...one }
  delete merged.allOf
  for (const part of one.allOf) {
    if (!part || typeof part !== 'object') continue
    if (Array.isArray(part.types)) merged.types = [...new Set([...(merged.types ?? []), ...part.types])]
    if (Array.isArray(part.anyTypes)) merged.anyTypes = [...new Set([...(merged.anyTypes ?? []), ...part.anyTypes])]
    if (Array.isArray(part.supertypes)) merged.supertypes = [...new Set([...(merged.supertypes ?? []), ...part.supertypes])]
    for (const k of ['creatureType', 'subtype', 'hasColor', 'colorless', 'not']) {
      if (part[k] !== undefined && merged[k] === undefined) merged[k] = part[k]
    }
  }
  return merged
}

function noun(rawFilter, count, fallback, anyNumber = false, asCard = false) {
  const filter = flattenAllOfFilter(rawFilter)
  const pluralize = (word) => (word.endsWith('s') ? word : `${word}s`)
  const words = (rawOne) => {
    const one = flattenAllOfFilter(rawOne)
    const types = one?.types ?? []
    const anyTypes = one?.anyTypes ?? []
    const adjectives = [...(one?.supertypes ?? []).map((type) => type.toLowerCase()),
      ...(one?.hasColor ? [COLORS[one.hasColor]] : []), ...(one?.colorless === true ? ['colorless'] : []), ...(one?.not?.types ?? []).map((type) => `non${type.toLowerCase()}`)]
    const anyTypesBase = anyTypes.length > 0
      ? anyTypes.map((type) => (count === 1 && !anyNumber && count !== 'X' ? type.toLowerCase() : pluralize(type.toLowerCase()))).join(count === 1 && !anyNumber && count !== 'X' ? ' or ' : ' and/or ')
      : null
    const base = one?.creatureType ?? one?.subtype ?? anyTypesBase ?? (types.length ? types.map((type) => type.toLowerCase()).join(' ') : fallback)
    // RV45: "a Dragon card", "any number of white cards".
    return [...adjectives, base, ...(asCard && base !== 'card' ? ['card'] : [])].join(' ')
  }
  const text = filter?.anyOf ? filter.anyOf.map(words).join(' or ') : words(filter)
  // PZ5: "any number of red cards".
  if (count === 'X') return `X ${pluralize(text)}`
  if (anyNumber) return `any number of ${pluralize(text)}`
  if (count === 1) return `${/^[aeiou]/i.test(text) ? 'an' : 'a'} ${text}`
  return `${NUMBERS[count - 1] ?? count} ${pluralize(text)}`
}

function manaText(mana) {
  const symbols = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', colorless: 'C' }
  return `${mana.generic ? `{${mana.generic}}` : ''}${Object.entries(symbols)
    .map(([key, symbol]) => `{${symbol}}`.repeat(mana[key] ?? 0)).join('')}` || '{0}'
}

export function describeCostPart(part) {
  const [kind] = Object.keys(part ?? {})
  const value = part?.[kind]
  if (kind === 'mana') return { kind, mana: { ...value }, label: `Pay ${manaText(value)}` }
  if (kind === 'opponentGainsLife') return { kind, amount: value, label: `Have an opponent gain ${value} life` }
  if (kind === 'othersGainLife') return { kind, amount: value, label: `Have each other player gain ${value} life` }
  if (kind === 'mill') return { kind, amount: value, label: `Mill ${value} card${value === 1 ? '' : 's'}` }
  if (kind === 'exileTopLibrary') return { kind, amount: value, label: `Exile the top ${value === 1 ? 'card' : `${value} cards`} of your library` }
  if (kind === 'rollDie') return { kind, sides: value.sides, label: `Roll a d${value.sides}` }
  if (kind === 'forage') return { kind, label: 'Forage (exile three cards from your graveyard or sacrifice a Food)' }
  if (kind === 'exileSpell') return { kind, count: value?.count ?? 1, label: 'Exile an instant or sorcery spell you control' }
  if (kind === 'unattachEquipmentFromSource') return { kind, count: 1, zone: 'battlefield', label: 'Unattach an Equipment from this permanent' }
  if (kind === 'payLife' && value && typeof value === 'object') return { kind, label: `Pay ${value.each} life for each ${value.perSourceCounter} counter on this permanent` }
  if (kind === 'payLife') return { kind, amount: value, label: value === 'half' ? 'Pay half your life, rounded up' : `Pay ${value} life` }
  if (kind === 'putCounter') return { kind, count: value.count, zone: 'battlefield', label: value.amount > 1 ? `Put ${value.amount} ${value.counterType} counters on a creature you control` : `Put a ${value.counterType} counter on a creature you control`,
    ...(value.filter && Object.keys(value.filter).length ? { filter: structuredClone(value.filter) } : {}) }
  if (kind === 'removeCounters') {
    const type = value.counterType ?? (Array.isArray(value.counterTypes) ? value.counterTypes.join(' or ') : '')
    const counters = `${value.anyNumber === true ? 'any number of' : value.count === 1 ? 'a' : NUMBERS[value.count - 1] ?? value.count}${type ? ` ${type}` : ''} counter${value.count === 1 ? '' : 's'}`
    const holders = noun(value.filter, value.among === true ? 2 : 1, 'permanent').replace(/^two /, '')
    return { kind, ...(value.anyNumber === true || !Number.isSafeInteger(value.count) ? { anyNumber: true } : { count: value.count }), zone: 'battlefield',
      ...(value.includeSuspendedExile === true ? { includeSuspendedExile: true } : {}),
      label: `Remove ${counters} from ${value.among === true ? `among ${holders}` : holders} you control`,
      ...(value.filter && Object.keys(value.filter).length ? { filter: structuredClone(value.filter) } : {}) }
  }
  // B3: up to N helpers; the rest is paid with mana.
  if (kind === 'waterbend') {
    return { kind, anyNumber: true, zone: 'battlefield', label: `Waterbend {${value.count}}: tap up to ${value.count} untapped artifacts and creatures you control to help pay`,
      filter: { anyOf: [{ types: ['Artifact'] }, { types: ['Creature'] }] } }
  }
  const fallback = ZONES[kind] === 'battlefield' ? 'permanent' : 'card'
  // B19: "Sacrifice all creatures you control", "Discard your hand" (no choice); "Sacrifice half the lands you control, rounded up".
  if (value?.all === true || value?.half === true) {
    const plural = noun(value.filter, 2, fallback).replace(/^two /, '')
    const label = kind === 'discard' && !value.filter ? 'Discard your hand'
      : value.all === true ? `${VERBS[kind]} all ${plural}${kind === 'discard' ? ' in your hand' : ' you control'}`
        : `${VERBS[kind]} half the ${plural} you control, rounded up`
    return value.all === true ? { kind, label } : { kind, anyNumber: true, zone: ZONES[kind], label,
      ...(value.filter && Object.keys(value.filter).length ? { filter: structuredClone(value.filter) } : {}) }
  }
  const random = kind === 'discard' && value.random === true
  // RV45: "Tap enchanted creature" (of an Aura or Equipment): that permanent only.
  const named = value.filter?.equippedBySource === true ? 'the permanent this is attached to'
    : noun(value.filter, value.count, fallback, value.anyNumber === true, kind === 'reveal')
  // "Tap an untapped artifact you control", "Tap four untapped creatures you control".
  const object = value.filter?.equippedBySource === true ? named : kind === 'tapUntapped' && value.anyNumber === true
    ? `${named.replace(/^any number of /, 'any number of untapped ')} you control`
    : kind === 'tapUntapped'
    ? `${named.replace(/^(an?|\S+) /, (_, word) => `${/^an?$/.test(word) ? 'an' : word} untapped `)} you control`
    : kind === 'untapTapped' ? `${named.replace(/^(any number of|\S+) /, '$1 tapped ')} you control`
    : named
  const label = `${VERBS[kind]} ${object}${random ? ' at random'
    : kind === 'putOnLibraryFromHand' ? ' from your hand on top of your library'
    : kind === 'putOnLibraryBottomFromGraveyard' ? ' from your graveyard on the bottom of your library'
    : kind === 'putOpponentExiledIntoGraveyard' ? " an opponent owns from exile into that player's graveyard"
    : kind === 'putLinkedExiledIntoGraveyard' ? ` exiled with this permanent into ${value.count === 1 ? "its owner's graveyard" : "their owners' graveyards"}`
    : ['exileFromHand', 'reveal'].includes(kind) ? ' from your hand' : kind === 'exileFromGraveyard' ? ' from your graveyard' : kind === 'exilePermanent' ? ' you control'
      : kind === 'returnToHand' ? ` you control to ${value.count === 1 ? "its owner's hand" : "their owners' hands"}`
        // EJ1: "Behold a Dragon (one you control or one in your hand)", "... and exile it".
        : kind === 'behold' ? ` (${value.count === 1 ? 'one' : 'ones'} you control or in your hand)${value.exile === true ? ' and exile it' : ''}` : ''}`
    // RV44: "Collect evidence 10", "Tap any number of untapped creatures you control with total power 10 or greater".
    + (value.sharesCreatureType === true ? ' that share a creature type' : '')
    + (Number.isSafeInteger(value.filter?.power?.gte) ? ` with power ${value.filter.power.gte} or greater` : '')
    + (value.totalAtLeast?.stat === 'cardTypes' ? ` with ${value.totalAtLeast.amount} or more card types among them` : value.totalAtLeast ? ` with total ${value.totalAtLeast.stat === 'manaValue' ? 'mana value' : value.totalAtLeast.stat} ${value.totalAtLeast.amount} or greater` : '')
  // XC1: "discard X cards": the client lets any number be chosen; the server checks it against X.
  return { kind, ...(value.anyNumber === true || value.count === 'X' ? { anyNumber: true } : { count: value.count }), zone: ZONES[kind], label,
    ...(random ? { random: true } : {}),
    ...(kind === 'exileFromGraveyard' && value.anyGraveyard === true ? { anyGraveyard: true } : {}),
    ...(value.filter && Object.keys(value.filter).length ? { filter: structuredClone(value.filter) } : {}) }
}

// B19: the Defilers' optional life payments a permanent spell may take as it is cast: one offer for each static
// `spellLifeCost` on a permanent `seatId` controls whose color the spell has ({ sourceCardId, life, color }). The caster
// chooses the offers by source id (`choices.costs.lifeCosts`); each one paid takes one mana of its color off the spell's
// cost (only that color's mana).
export function spellLifeCostOffers(seats, seatId, spellCharacteristics, getCardRuleDefinition) {
  const seat = seats.find((candidate) => candidate.id === seatId)
  const typeLine = String(spellCharacteristics?.typeLine ?? '').split('//', 1)[0]
  if (!seat || !/\b(Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/.test(typeLine.split(/\s+[—-]\s+/, 1)[0])) return []
  const colors = new Set((spellCharacteristics?.colors ?? []).map((color) => String(color).toUpperCase()))
  return (seat.battlefieldCards ?? []).flatMap((permanent) => (getCardRuleDefinition(permanent)?.spellLifeCosts ?? [])
    .filter((offer) => colors.has(offer.color))
    .map((offer) => ({ sourceCardId: permanent.id, life: offer.life, color: COLORS[offer.color] })))
}
