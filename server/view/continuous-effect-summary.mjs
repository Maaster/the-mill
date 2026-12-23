const COLOR_CODE_NAMES = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
  C: 'Colorless',
}

function formatColorList(colors) {
  if (!Array.isArray(colors) || colors.length === 0) return 'Colorless'
  return colors.map((code) => COLOR_CODE_NAMES[String(code).toUpperCase()] ?? String(code)).join(' & ')
}

function formatSignedNumber(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '+0'
  return n >= 0 ? `+${n}` : String(n)
}

function formatEffectDuration(duration) {
  switch (duration) {
    case 'untilEndOfTurn': return 'until end of turn'
    case 'untilYourNextTurn': return 'until your next turn'
    case 'untilYourNextUpkeep': return 'until your next upkeep'
    case 'untilSourceLeaves': return 'while source is on the battlefield'
    default: return undefined
  }
}

function formatProtectionQuality(quality) {
  if (typeof quality === 'string') return quality
  if (quality && typeof quality === 'object') {
    if (quality.kind === 'hasCounter' && typeof quality.counterType === 'string') {
      return `permanents with ${quality.counterType} counters on them`
    }
    if (quality.kind === 'manaValueOtherThanChosenNumber') {
      return 'each mana value other than the chosen number'
    }
    if (typeof quality.label === 'string' && quality.label.trim()) return quality.label.trim()
    if (typeof quality.text === 'string' && quality.text.trim()) return quality.text.trim()
    if (typeof quality.type === 'string' && quality.type.trim()) return quality.type.trim()
  }
  return String(quality)
}

function describeContinuousOperation(operation) {
  if (!operation || typeof operation.type !== 'string') return null
  switch (operation.type) {
    case 'setPowerToughness':
      return `Base P/T ${operation.power}/${operation.toughness}`
    case 'modifyPowerToughness':
      return `${formatSignedNumber(operation.power ?? 0)}/${formatSignedNumber(operation.toughness ?? 0)}`
    case 'switchPowerToughness':
      return 'Power and toughness switched'
    case 'removeAllAbilities':
      return 'Loses all abilities'
    case 'removeAllKeywordsAndPreventGain':
      return 'Loses all keywords'
    case 'addKeyword':
      return typeof operation.keyword === 'string' ? `Gains ${operation.keyword}` : null
    case 'addKeywords':
    case 'delveKeywords':
      return Array.isArray(operation.keywords) && operation.keywords.length > 0
        ? `Gains ${operation.keywords.join(', ')}`
        : null
    case 'removeKeyword':
      return typeof operation.keyword === 'string' ? `Loses ${operation.keyword}` : null
    case 'addProtection':
      return Array.isArray(operation.protections) && operation.protections.length > 0
        ? `Protection from ${operation.protections.map(formatProtectionQuality).join(', ')}`
        : null
    case 'addHexproofFrom':
      return Array.isArray(operation.qualities) && operation.qualities.length > 0
        ? `Hexproof from ${operation.qualities.join(', ')}`
        : null
    case 'setColors':
      return `Becomes ${formatColorList(operation.colors)}`
    case 'addColors':
      return `Also ${formatColorList(operation.colors)}`
    case 'setTypeLine':
      return typeof operation.typeLine === 'string' ? `Becomes ${operation.typeLine}` : null
    case 'replaceCardTypes':
      return Array.isArray(operation.cardTypes) && operation.cardTypes.length > 0
        ? `Type becomes ${operation.cardTypes.join(' ')}`
        : null
    case 'addCardType':
      return typeof operation.cardType === 'string' ? `Also a ${operation.cardType}` : null
    case 'removeCardTypes':
      return Array.isArray(operation.cardTypes) && operation.cardTypes.length > 0
        ? `Loses type ${operation.cardTypes.join(', ')}`
        : null
    case 'addSupertype':
      return typeof operation.supertype === 'string' ? `Becomes ${operation.supertype}` : null
    case 'removeSupertype':
      return typeof operation.supertype === 'string' ? `Loses ${operation.supertype}` : null
    case 'replaceCreatureSubtypes':
      return Array.isArray(operation.subtypes) && operation.subtypes.length > 0
        ? `Creature type becomes ${operation.subtypes.join(' ')}`
        : null
    case 'removeCreatureTypes':
      return 'Loses all creature types'
    case 'addSubtype':
    case 'addLandSubtype':
      return `Gains subtype ${operation.subtype ?? operation.landType ?? ''}`.trim()
    case 'setBasicLandType':
    case 'setBasicLandSubtype':
      return `Becomes a ${operation.landType ?? operation.subtype ?? 'basic land'}`
    case 'setBasicLandSubtypes': {
      const types = operation.landTypes ?? operation.subtypes ?? []
      return Array.isArray(types) && types.length > 0 ? `Becomes ${types.join(' ')}` : null
    }
    case 'addAllCreatureTypes':
      return 'Has all creature types'
    case 'addAllLandTypes':
      return 'Has all basic land types'
    case 'setName':
      return typeof operation.name === 'string' ? `Named "${operation.name}"` : null
    case 'copyCharacteristics':
      return `Copy of ${operation.name ?? 'another permanent'}`
    case 'prohibitAttack':
      return "Can't attack"
    case 'requireAttack':
      return 'Must attack'
    case 'preventUntap':
      return "Doesn't untap during untap step"
    case 'cantTurnFaceUp':
      return "Can't be turned face up"
    case 'cantTransform':
      return "Can't transform"
    case 'grantAbilities':
      return 'Gains granted ability'
    case 'restrictBlocking':
    case 'restrictBlockers':
      return 'Blocking restricted'
    case 'unblockableWhileDefenderControls':
    case 'unblockableIfDefenderCondition':
      return "Can't be blocked"
    case 'probeApplies':
      return null
    default: {
      if (operation.type.startsWith('modifyPowerToughness') || operation.type.startsWith('modifyPower')) {
        return 'Power/toughness modified'
      }
      if (operation.type.startsWith('setPowerToughness') || operation.type.startsWith('setBasePt') || operation.type.startsWith('setPower')) {
        return 'Base power/toughness set'
      }
      return operation.type.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (ch) => ch.toUpperCase())
    }
  }
}

function resolveEffectSourceName(effect, seats) {
  if (typeof effect?.sourceName === 'string' && effect.sourceName.trim()) return effect.sourceName.trim()
  const sourceId = effect?.sourceCardId
  if (typeof sourceId === 'string' && Array.isArray(seats)) {
    for (const seat of seats) {
      for (const zone of [seat?.battlefieldCards, seat?.graveyardCards, seat?.exileCards]) {
        const hit = zone?.find((c) => c.id === sourceId)
        if (hit?.name) return hit.name
      }
      if (seat?.commanderCard?.id === sourceId && seat.commanderCard.name) return seat.commanderCard.name
      if (seat?.partnerCommanderCard?.id === sourceId && seat.partnerCommanderCard.name) return seat.partnerCommanderCard.name
    }
  }
  return 'Active effect'
}

export function summarizeAppliedContinuousEffects(appliedEffects, seats = []) {
  if (!Array.isArray(appliedEffects) || appliedEffects.length === 0) return []
  const grouped = new Map()
  for (const entry of appliedEffects) {
    const effect = entry?.effect
    const operation = entry?.operation
    const part = describeContinuousOperation(operation)
    if (!part) continue
    const sourceCardId = typeof effect?.sourceCardId === 'string' ? effect.sourceCardId : undefined
    const sourceName = resolveEffectSourceName(effect, seats)
    const duration = formatEffectDuration(effect?.duration)
    const key = `${sourceCardId ?? ''}|${sourceName}|${duration ?? ''}`
    if (!grouped.has(key)) {
      grouped.set(key, {
        ...(sourceCardId ? { sourceCardId } : {}),
        sourceName,
        ...(duration ? { duration } : {}),
        parts: [],
      })
    }
    const bucket = grouped.get(key)
    if (!bucket.parts.includes(part)) bucket.parts.push(part)
  }
  return [...grouped.values()].map(({ parts, ...rest }) => ({
    ...rest,
    description: parts.join(' · '),
  }))
}
