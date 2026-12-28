import { printedManaCost } from '../engine/object-characteristics.mjs'
import { ruleOfActive } from '../engine/card-definition.mjs'
import {
  getGrantedEncoreSummary,
  parseKeywordManaFallback,
} from '../engine/domains/ability-grants-and-emblems.mjs'
import { getGrantedEncoreP65a } from '../engine/domains/trigger-and-counter-statics.mjs'
import { exhaustReusable, grantedNinjutsu, powerUpAvailable } from '../engine/keyword-action-costs.mjs'
import { twoTypeCyclingSearch } from '../engine/player-and-venture-rules.mjs'
import {
  isCreateTokensInstruction,
  isDealDamageToEachOpponentInstruction,
} from '../../shared/program-inspect.ts'
import { matchesObject } from '../engine/filters.mjs'
import {
  deriveCardCharacteristics,
  evaluateSourceCondition,
  findBattlefieldCard,
  getCardIntensity,
  getKeywordValue,
  hasCreatureSubtype,
  hasLostAllAbilities,
  isValidKeywordCosts,
} from '../rules-characteristics.mjs'
import { craftKeywordAbility } from '../engine/craft.mjs'
import { graveyardKeywordGrants } from '../rules-casting/graveyard-cast-statics.mjs'
import {
  cardHasRule,
  getCardLandRulesDefinition,
  getCardRuleDefinition,
  getCardSpell,
  hasKeyword,
  parseFixedManaCost,
  textFactsOf,
} from './surfaces.mjs'

export { getCardSpellSummary } from './spell-summaries.mjs'

export function getCardKeywordAbilitySummary(card, seats = [], turnState = undefined) {
  const ruleDefinition = getCardRuleDefinition(card)
  if (card?.isMorphedFaceDown === true || card?.isDisguisedFaceDown === true
    || card?.isCloakedFaceDown === true || card?.isManifestedFaceDown === true) {
    const summary = {}
    const spellDefinition = getCardSpell(card)
    const morphCost = spellDefinition?.castOptions?.morph
    const isMegamorph = hasKeyword(card, 'Megamorph')
    if (morphCost && card.keywords?.some((keyword) => typeof keyword === 'string'
      && ['morph', 'megamorph'].includes(keyword.toLocaleLowerCase('en')))) {
      summary.morph = {
        keyword: isMegamorph ? 'Megamorph' : 'Morph',
        sourceZone: 'battlefield',
        manaCost: morphCost,
        ...(isMegamorph ? { megamorph: true } : {}),
        ...(spellDefinition?.castOptions?.morphX ? { x: true } : {}),
        ...(spellDefinition?.castOptions?.morphXMultiplier !== undefined ? { xMultiplier: spellDefinition.castOptions.morphXMultiplier } : {}),
        ...(spellDefinition?.castOptions?.morphCostParts ? { costParts: structuredClone(spellDefinition.castOptions.morphCostParts) } : {}),
      }
    }
    const definedDisguiseCost = spellDefinition?.castOptions?.disguise
    const disguiseCost = (Array.isArray(definedDisguiseCost?.hybrid) ? definedDisguiseCost : null)
      ?? card.keywordCosts?.Disguise
      ?? definedDisguiseCost
      ?? getCardLandRulesDefinition(card)?.disguiseCost
    const hasPrintedOrActiveDisguise = Boolean(disguiseCost && (card.isDisguisedFaceDown === true || hasKeyword(card, 'Disguise')))
    if (hasPrintedOrActiveDisguise) {
      summary.disguise = {
        keyword: 'Disguise',
        sourceZone: 'battlefield',
        manaCost: disguiseCost,
        ...(spellDefinition?.castOptions?.disguiseX === true ? { x: true, xMultiplier: spellDefinition.castOptions.disguiseXMultiplier ?? 1 } : {}),
        ...(spellDefinition?.castOptions?.disguiseCostReduction !== undefined
          ? { costReduction: structuredClone(spellDefinition.castOptions.disguiseCostReduction) } : {}),
      }
    }
    if (card.isCloakedFaceDown === true || card.isManifestedFaceDown === true) {
      const typeLine = card.card_faces?.[0]?.type_line ?? card.type_line?.split('//')[0] ?? ''
      const manaCost = parseFixedManaCost(card.mana_cost)
      if (/\bCreature\b/i.test(typeLine) && manaCost) {
        const turnFaceUpEntry = { keyword: 'Turn face up', sourceZone: 'battlefield', manaCost }
        if (hasPrintedOrActiveDisguise) summary.turnFaceUp = turnFaceUpEntry
        else summary.disguise = turnFaceUpEntry
      }
    }
    return Object.keys(summary).length > 0 ? summary : null
  }
  const definitions = ruleDefinition?.keywordAbilities ?? {}
  const hasSlivercyclingGrant = seats.some((seat) =>
    seat.battlefieldCards?.some((battlefieldCard) => battlefieldCard.isFlipped !== true
      && cardHasRule(battlefieldCard, 'grantsSlivercycling')))
  const hasSliverSubtype = hasCreatureSubtype(card, 'Sliver')
  const grantDefinition = {
    keyword: 'Slivercycling',
    sourceZone: 'hand',
    manaCost: { generic: 3 },
    searchKind: 'subtype',
    searchValue: 'Sliver',
    searchLabel: 'Sliver',
  }
  const summary = {}
  if (hasKeyword(card, 'Intensity')) {
    summary.intensity = {
      keyword: 'Intensity',
      sourceZone: 'battlefield',
      amount: getCardIntensity(card),
    }
  }
  for (const [ability, definition] of Object.entries(definitions)) {
    if (ability === 'exhaust') continue
    if (!['equip', 'crew'].includes(ability)
      && !card?.keywords?.some((keyword) =>
        typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === definition.keyword.toLocaleLowerCase('en'))) {
      continue
    }
    if (definition.requiresSlivercyclingGrant && !hasSlivercyclingGrant) continue
    const amount = ability === 'scavenge'
      ? typeof card.power === 'string' && /^-?\d+$/.test(card.power) ? Number(card.power) : null
      : Number.isSafeInteger(definition.amount)
        ? definition.amount
        : getKeywordValue(card, definition.keyword)
    summary[ability] = {
      ...definition,
      ...(Number.isSafeInteger(amount) && amount >= 0 ? { amount } : {}),
    }
  }
  if (card?.isFlipped !== true && /\bArtifact\b/i.test((card?.type_line ?? '').split('—', 1)[0])
    && /\bVehicle\b/i.test(card?.type_line ?? '')) {
    const crew = textFactsOf(card).crew
      ?? (Number.isSafeInteger(getKeywordValue(card, 'Crew')) ? { amount: getKeywordValue(card, 'Crew') } : null)
    if (crew) {
      summary.crew = {
        ...(summary.crew ?? {}),
        keyword: 'Crew',
        sourceZone: 'battlefield',
        amount: crew.amount,
        manaCost: {},
        ...(crew.oncePerTurn ? { oncePerTurn: true } : {}),
      }
    }
  }
  if (summary.powerUp) {
    summary.powerUp.used = !powerUpAvailable(seats, findBattlefieldCard(seats, card?.id)?.seat.id, card, ruleOfActive(seats, turnState, 'keywordActionCostRules'), turnState)
  }
  const granted = grantedNinjutsu(seats, card, ruleOfActive(seats, turnState, 'keywordActionCostRules'))
  if (granted && !summary.ninjutsu) summary.ninjutsu = granted
  else if (granted) {
    const total = (cost) => Object.values(cost).reduce((sum, amount) => sum + (Number(amount) || 0), 0)
    const [first, other] = [summary.ninjutsu.manaCost, granted.manaCost].sort((left, right) => total(left) - total(right))
    summary.ninjutsu = { ...summary.ninjutsu, manaCost: first, otherManaCosts: [other] }
  }
  if (!summary.equip && Array.isArray(seats) && seats.length > 0 && card
    && /\bArtifact\b/i.test(card.type_line ?? '') && !/\bEquipment\b/i.test(card.type_line ?? '')) {
    const derivedForEquip = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
    if (Number.isSafeInteger(derivedForEquip?.bludgeonBrawlEquipCost)) {
      summary.equip = {
        keyword: 'Equip',
        sourceZone: 'battlefield',
        sorcerySpeed: true,
        manaCost: { generic: derivedForEquip.bludgeonBrawlEquipCost },
      }
    }
  }
  const printedSaddle = hasKeyword(card, 'Saddle') ? getKeywordValue(card, 'Saddle') : null
  const saddleOwnerSeat = seats.find((candidate) => (candidate.battlefieldCards ?? []).some((item) => item.id === card?.id))
  const grantedSaddles = []
  if (saddleOwnerSeat && turnState) {
    for (const perm of saddleOwnerSeat.battlefieldCards ?? []) {
      if (hasLostAllAbilities(perm, seats, turnState)) continue
      for (const entry of getCardRuleDefinition(perm)?.grantSaddles ?? []) {
        const ctx = { seats, turnState, events: [], bindings: {}, subject: null, stackObject: { controllerSeatId: saddleOwnerSeat.id, sourceCardId: perm.id } }
        if (entry.condition !== undefined && evaluateSourceCondition(entry.condition, seats, turnState, saddleOwnerSeat.id, perm.id) !== true) continue
        if (entry.filter !== undefined && !matchesObject(ctx, card, saddleOwnerSeat, entry.filter)) continue
        if (Number.isSafeInteger(entry.amount) && entry.amount >= 1) grantedSaddles.push(entry.amount)
      }
    }
  }
  const saddleCandidates = [
    ...(Number.isSafeInteger(printedSaddle) && printedSaddle > 0 ? [printedSaddle] : []),
    ...grantedSaddles,
  ]
  if (saddleCandidates.length > 0) {
    summary.saddle = {
      keyword: 'Saddle',
      sourceZone: 'battlefield',
      amount: Math.min(...saddleCandidates),
      sorcerySpeed: true,
    }
  }
  for (const [ability, keyword] of [
    ['auraSwap', 'Aura Swap'],
    ['reconfigure', 'Reconfigure'],
  ]) {
    const manaCost = card?.keywordCosts?.[keyword]
    if (hasKeyword(card, keyword) && manaCost && !Array.isArray(manaCost)) {
      summary[ability] = {
        keyword,
        sourceZone: 'battlefield',
        manaCost: { ...manaCost },
        ...(ability === 'reconfigure' ? { sorcerySpeed: true } : {}),
      }
    }
  }
  if (hasKeyword(card, 'Transmute')) {
    const manaCost = card.keywordCosts?.Transmute
    if (manaCost && !Array.isArray(manaCost) && isValidKeywordCosts({ Transmute: manaCost })) {
      summary.transmute = {
        keyword: 'Transmute',
        sourceZone: 'hand',
        manaCost: { ...manaCost },
        sorcerySpeed: true,
      }
    }
  }
  if (!summary.foretell && hasKeyword(card, 'Foretell') && getCardSpell(card)?.castOptions.foretell) {
    summary.foretell = { keyword: 'Foretell', sourceZone: 'hand', manaCost: { generic: 2 } }
  }
  if (!summary.plot && hasKeyword(card, 'Plot') && getCardSpell(card)?.castOptions.plot) {
    summary.plot = { keyword: 'Plot', sourceZone: 'hand', manaCost: { ...getCardSpell(card).castOptions.plot }, sorcerySpeed: true }
  }
  if (hasKeyword(card, 'Augment')) {
    const manaCost = card.keywordCosts?.Augment
    summary.augment = {
      keyword: 'Augment',
      sourceZone: 'hand',
      ...(manaCost && !Array.isArray(manaCost) ? { manaCost: { ...manaCost } } : {}),
      sorcerySpeed: true,
    }
  }
  const forecast = ruleDefinition?.forecast
  if (hasKeyword(card, 'Forecast') && Array.isArray(forecast?.instructions) && !(summary.forecast && definitions.forecast)) {
    summary.forecast = {
      keyword: 'Forecast',
      sourceZone: 'hand',
      manaCost: card.keywordCosts?.Forecast,
      instructions: structuredClone(forecast.instructions),
      ...(forecast.targetKind ? { targetKind: forecast.targetKind } : {}),
      ...(forecast.requiresUntappedTarget === true ? { requiresUntappedTarget: true } : {}),
    }
  }
  if (hasKeyword(card, 'Specialize')) {
    const manaCost = card.keywordCosts?.Specialize
    const specializeFaceIndexes = getCardRuleDefinition(card)?.specializeFaceIndexes
    summary.specialize = {
      keyword: 'Specialize',
      sourceZone: 'battlefield',
      ...(manaCost && !Array.isArray(manaCost) ? { manaCost: { ...manaCost } } : {}),
      ...(specializeFaceIndexes ? { specializeFaceIndexes } : {}),
      used: Number.isSafeInteger(card.specializeFaceIndex) || card.specializePending === true,
      sorcerySpeed: true,
    }
  }
  const cyclingSearches = new Map([
    ['affinitycycling', ['affinitycycling', 'card-type', 'Artifact', 'artifact']],
    ['basic landcycling', ['basiclandcycling', 'basic-land', 'Basic Land', 'basic land']],
    ['landcycling', ['landcycling', 'card-type', 'Land', 'land']],
    ['plainscycling', ['plainscycling', 'land-subtype', 'Plains', 'Plains']],
    ['islandcycling', ['islandcycling', 'land-subtype', 'Island', 'Island']],
    ['swampcycling', ['swampcycling', 'land-subtype', 'Swamp', 'Swamp']],
    ['mountaincycling', ['mountaincycling', 'land-subtype', 'Mountain', 'Mountain']],
    ['forestcycling', ['forestcycling', 'land-subtype', 'Forest', 'Forest']],
    ['wizardcycling', ['wizardcycling', 'subtype', 'Wizard', 'Wizard']],
    ['slivercycling', ['slivercycling', 'subtype', 'Sliver', 'Sliver']],
    ['halflingcycling', ['halflingcycling', 'subtype', 'Halfling', 'Halfling']],
  ])
  for (const keyword of card?.keywords ?? []) {
    if (typeof keyword !== 'string') continue
    const cyclingSearch = cyclingSearches.get(keyword.toLocaleLowerCase('en'))
    if (!cyclingSearch) continue
    const ability0 = cyclingSearch[0]
    const [ability, searchKind, searchValue, searchLabel] = ability0 === 'landcycling' && twoTypeCyclingSearch(card)
      ? [ability0, ...Object.values(twoTypeCyclingSearch(card))] : cyclingSearch
    if (summary[ability]) continue
    const manaCost = card.keywordCosts?.[keyword]
    if (!manaCost || typeof manaCost !== 'object') continue
    summary[ability] = {
      keyword,
      sourceZone: 'hand',
      manaCost: { ...manaCost },
      searchKind,
      searchValue,
      searchLabel,
    }
  }
  if (card?.ghostArkUnearthGrantedThisTurn === true || card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'unearth')) {
    const unearthEnergy = getCardSpell(card)?.traits?.unearthEnergyCost ?? getCardSpell(card)?.permanent?.unearthEnergyCost
    summary.unearth = {
      keyword: 'Unearth',
      sourceZone: 'graveyard',
      manaCost: Number.isSafeInteger(unearthEnergy) && unearthEnergy > 0
        ? { generic: 0 }
        : card.ghostArkUnearthGrantedThisTurn === true
          ? { generic: 3 } : card.keywordCosts?.Unearth,
      ...(Number.isSafeInteger(unearthEnergy) && unearthEnergy > 0 ? { energyCost: unearthEnergy } : {}),
      sorcerySpeed: true,
    }
  }
  if (card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'encore')) {
    summary.encore = {
      keyword: 'Encore',
      sourceZone: 'graveyard',
      manaCost: card.keywordCosts?.Encore,
      sorcerySpeed: true,
    }
  } else if (Array.isArray(seats) && seats.length > 0 && card?.id) {
    const gyOwner = seats.find((s) => (s.graveyardCards ?? []).some((c) => c.id === card.id))
    if (gyOwner) {
      const grantedEncore = getGrantedEncoreSummary(card, gyOwner.id, seats, turnState, {
        cardHasRule,
        hasLostAllAbilities,
        getCardSpell,
      }) ?? getGrantedEncoreP65a(card, gyOwner.id, seats, turnState, {
        cardHasRule,
        hasLostAllAbilities,
        getCardSpell,
      })
      if (grantedEncore) summary.encore = grantedEncore
    }
  }
  if (card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'regenerate')) {
    const regenerateCosts = card.keywordCosts?.Regenerate
    const manaCosts = Array.isArray(regenerateCosts) ? regenerateCosts : undefined
    summary.regenerate = {
      keyword: 'Regenerate',
      sourceZone: 'battlefield',
      ...(manaCosts ? { manaCosts } : { manaCost: regenerateCosts }),
    }
  }
  const exhaustDefinitions = Array.isArray(definitions.exhaust)
    ? definitions.exhaust
    : definitions.exhaust ? [definitions.exhaust] : []
  const exhaustCosts = Array.isArray(card?.keywordCosts?.Exhaust)
    ? card.keywordCosts.Exhaust
    : card?.keywordCosts?.Exhaust ? [card.keywordCosts.Exhaust] : []
  if (exhaustDefinitions.length > 0 && card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'exhaust')) {
    const usedIndexes = Array.isArray(card.exhaustUsedAbilityIndexes)
      ? card.exhaustUsedAbilityIndexes
      : []
    const reusable = usedIndexes.length > 0 && turnState !== undefined
      && exhaustReusable(seats, turnState, findBattlefieldCard(seats, card.id)?.seat.id, ruleOfActive(seats, turnState, 'keywordActionCostRules'))
    summary.exhaust = exhaustDefinitions.flatMap((definition, abilityIndex) => {
      const manaCost = exhaustCosts[abilityIndex] ?? definition.manaCost
      if (!manaCost || !Array.isArray(definition.instructions)) return []
      return [{
        ...definition,
        keyword: 'Exhaust',
        sourceZone: 'battlefield',
        manaCost,
        abilityIndex,
        used: !reusable && usedIndexes.includes(abilityIndex),
      }]
    })
  }
  for (const [ability, keyword] of [['embalm', 'Embalm'], ['eternalize', 'Eternalize']]) {
    if (!card?.keywords?.some((item) =>
      typeof item === 'string' && item.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))) {
      continue
    }
    summary[ability] = {
      keyword,
      sourceZone: 'graveyard',
      manaCost: card.keywordCosts?.[keyword] ?? parseKeywordManaFallback(card.oracle_text, keyword),
      sorcerySpeed: true,
    }
  }
  if (card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'affinitycycling')) {
    summary.affinitycycling = {
      keyword: 'Affinitycycling',
      sourceZone: 'hand',
      manaCost: card.keywordCosts?.Affinitycycling ?? { generic: 1 },
      searchKind: 'card-type',
      searchValue: 'Artifact',
      searchLabel: 'artifact',
    }
  }
  if (card?.isToken === true && /\bArtifact\b/i.test(card.type_line ?? '')
    && /\bClue\b/i.test(card.type_line ?? '')) {
    summary.clue = {
      keyword: 'Clue',
      sourceZone: 'battlefield',
      manaCost: { generic: 2 },
      sacrificeSource: true,
    }
  }
  if (card?.isToken === true && /\bArtifact\b/i.test(card.type_line ?? '')
    && /\bBlood\b/i.test(card.type_line ?? '')) {
    summary.blood = {
      keyword: 'Blood',
      sourceZone: 'battlefield',
      manaCost: { generic: 1 },
      tapSource: true,
      sacrificeSource: true,
      discardCardCount: 1,
    }
  }
  if (card?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'station')) {
    summary.station = {
      keyword: 'Station',
      sourceZone: 'battlefield',
      amount: getKeywordValue(card, 'Station'),
      sorcerySpeed: true,
    }
  }
  if (hasKeyword(card, 'Commander ninjutsu') && card.keywordCosts?.['Commander ninjutsu']) {
    summary.commanderNinjutsu = {
      keyword: 'Commander ninjutsu',
      sourceZone: 'commander',
      manaCost: { ...card.keywordCosts['Commander ninjutsu'] },
    }
  }
  if (hasKeyword(card, 'Level Up')) {
    const manaCost = card.keywordCosts?.['Level up'] ?? card.keywordCosts?.['Level Up']
    if (manaCost && !Array.isArray(manaCost)) {
      summary.levelUp = {
        keyword: 'Level Up',
        sourceZone: 'battlefield',
        manaCost: { ...manaCost },
        sorcerySpeed: true,
      }
    }
  }
  if (hasKeyword(card, 'Suspend')) {
    const printed = textFactsOf(card).suspend
    const line = /(?:^|\n)Suspend (\d+)—((?:\{[^}]+\})+)/.exec(String(card.oracle_text ?? ''))
    const lineCost = line ? parseFixedManaCost(line[2]) : null
    const manaCost = card.keywordCosts?.Suspend ?? lineCost ?? printed?.manaCost
    const amount = getKeywordValue(card, 'Suspend') ?? printed?.amount ?? (line ? Number(line[1]) : null)
    const xLine = /(?:^|\n)Suspend X—\{X\}((?:\{[^}]+\})+)\. X can't be 0\./.exec(String(card.oracle_text ?? ''))
    const xCost = xLine ? parseFixedManaCost(xLine[1]) : null
    if (xCost) {
      summary.suspend = { keyword: 'Suspend', sourceZone: 'hand', manaCost: { ...xCost }, amountX: true,
        sorcerySpeed: !/\bInstant\b/i.test(String(card.type_line ?? '').split('//', 1)[0]) && !hasKeyword(card, 'Flash') }
    } else if (manaCost && Number.isSafeInteger(amount) && amount > 0) {
      summary.suspend = {
        keyword: 'Suspend',
        sourceZone: 'hand',
        manaCost: { ...manaCost },
        amount,
        sorcerySpeed: !/\bInstant\b/i.test(String(card.type_line ?? '').split('//', 1)[0]) && !hasKeyword(card, 'Flash'),
      }
    }
  }
  if (hasKeyword(card, 'Craft') && card.keywordCosts?.Craft
    && !Array.isArray(card.keywordCosts.Craft)) {
    const craft = textFactsOf(card).craft
    if (craft) {
      summary.craft = {
        keyword: 'Craft',
        sourceZone: 'battlefield',
        manaCost: { ...card.keywordCosts.Craft },
        sorcerySpeed: true,
        ...craft,
      }
    }
  }
  const craftAbility = summary.craft ? null : craftKeywordAbility(card, textFactsOf(card).craft)
  if (craftAbility) summary.craft = craftAbility
  if (hasSlivercyclingGrant && hasSliverSubtype) summary.slivercycling = grantDefinition
  if (!summary.unearth) {
    const [grant] = graveyardKeywordGrants(seats, turnState ?? {}, card, 'unearth')
    if (grant) summary.unearth = { keyword: 'Unearth', sourceZone: 'graveyard', manaCost: { ...grant.manaCost }, sorcerySpeed: true }
  }
  // P6.4D (Varolz, the Scar-Striped): "Each creature card in your graveyard has scavenge. The scavenge cost is equal to its mana cost."
  if (!summary.scavenge) {
    const [grant] = graveyardKeywordGrants(seats, turnState ?? {}, card, 'scavenge')
    if (grant) {
      const mc = parseFixedManaCost(printedManaCost(card))
      const amount = typeof card.power === 'string' && /^-?\d+$/.test(card.power) ? Number(card.power) : (Number.isSafeInteger(card.power) ? card.power : 0)
      if (mc) summary.scavenge = { keyword: 'Scavenge', sourceZone: 'graveyard', manaCost: { ...mc }, sorcerySpeed: true, amount: Math.max(0, amount) }
    }
  }
  if (!summary.ninjutsu && ruleDefinition?.rogueNinjutsuCost) {
    summary.ninjutsu = {
      keyword: 'Ninjutsu',
      sourceZone: 'hand',
      manaCost: { ...ruleDefinition.rogueNinjutsuCost },
      returnSubtype: 'Rogue',
    }
  }
  return Object.keys(summary).length > 0 ? summary : null
}

function findProgramStep(instructions, op) {
  const visit = (value) => {
    if (Array.isArray(value)) {
      for (const entry of value) {
        const found = visit(entry)
        if (found) return found
      }
      return null
    }
    if (!value || typeof value !== 'object') return null
    if (value.op === op) return value
    return visit(Object.values(value))
  }
  for (const instruction of instructions ?? []) {
    if (instruction?.type !== 'effectProgram') continue
    const found = visit(instruction.program)
    if (found) return found
  }
  return null
}

function firstInstructionLabel(ability) {
  if (!Array.isArray(ability?.instructions)) return undefined
  for (const instruction of ability.instructions) {
    if (typeof instruction?.label === 'string' && instruction.label !== '') {
      return instruction.label
    }
  }
  return undefined
}

function summarizeSingleInstruction(instruction) {
  if (!instruction || typeof instruction !== 'object') return undefined
  if (instruction.type === 'effectProgram' && Array.isArray(instruction.program)) {
    const inspectStep = findProgramStep([instruction], 'inspectLibrary')
    if (inspectStep) {
      const count = Number.isSafeInteger(inspectStep.count) ? inspectStep.count : (Number.isSafeInteger(instruction.count) ? instruction.count : 1)
      if (inspectStep.mode === 'reorder') return `Reorder top ${count} of library`
      if (inspectStep.mode === 'scry') return `Scry ${count}`
      if (inspectStep.mode === 'surveil') return `Surveil ${count}`
      return `Look at top ${count} of library`
    }
    const animateStep = findProgramStep([instruction], 'animate')
    if (animateStep) {
      const pt = animateStep.powerToughnessPerArtifact === true
        ? '*/*'
        : (typeof animateStep.power === 'number' && typeof animateStep.toughness === 'number'
          ? `${animateStep.power}/${animateStep.toughness}`
          : '')
      const subtypes = Array.isArray(animateStep.subtypes) && animateStep.subtypes.length > 0
        ? animateStep.subtypes.join(' ')
        : (typeof animateStep.subtype === 'string' ? animateStep.subtype : '')
      const kws = Array.isArray(animateStep.addKeywords) && animateStep.addKeywords.length > 0
        ? ` with ${animateStep.addKeywords.map((k) => String(k).toLowerCase()).join(', ')}`
        : ''
      const kindNoun = animateStep.addArtifact === true && !subtypes ? 'artifact creature' : 'creature'
      const parts = [pt, subtypes, kindNoun].filter(Boolean).join(' ')
      return `Become ${/^[aeiou]/i.test(parts) ? 'an' : 'a'} ${parts}${kws}`
    }
    if (findProgramStep([instruction], 'copyGrantingEquipment')) {
      return 'Create a token copy of this Equipment'
    }
    const moveStep = findProgramStep([instruction], 'move')
    if (moveStep?.objects?.source === true && moveStep.to === 'library') {
      return moveStep.libraryPosition === 'bottom' ? 'put on bottom of library' : 'put on top of library'
    }
    if (moveStep?.objects?.source === true && moveStep.to === 'hand') {
      return "return to owner's hand"
    }
    const drawStep = findProgramStep([instruction], 'draw')
    if (drawStep && instruction.program.length === 1 && instruction.label === 'Draw cards.') {
      if (drawStep.amount === 1) return 'Draw a card'
      if (Number.isSafeInteger(drawStep.amount) && drawStep.amount > 1) return `Draw ${drawStep.amount} cards`
    }
  }
  if (typeof instruction.label === 'string' && instruction.label.trim() !== '') {
    return instruction.label.trim()
  }
  if (instruction.type === 'effectProgram' && Array.isArray(instruction.program)) {
    const drawStep = findProgramStep([instruction], 'draw')
    if (drawStep) {
      return Number.isSafeInteger(drawStep.amount) && drawStep.amount > 1
        ? `Draw ${drawStep.amount} cards`
        : 'Draw a card'
    }
    const dmgStep = findProgramStep([instruction], 'dealDamage')
    if (dmgStep) {
      const amt = Number.isSafeInteger(dmgStep.amount) ? dmgStep.amount : 'X'
      return `Deal ${amt} damage`
    }
    const gainStep = findProgramStep([instruction], 'gainLife')
    if (gainStep) {
      const amt = Number.isSafeInteger(gainStep.amount) ? gainStep.amount : 'X'
      return `Gain ${amt} life`
    }
    const millStep = findProgramStep([instruction], 'mill')
    if (millStep) {
      const amt = Number.isSafeInteger(millStep.amount) ? millStep.amount : 'X'
      return `Mill ${amt} card${amt === 1 ? '' : 's'}`
    }
    if (findProgramStep([instruction], 'searchLibrary')) return 'Search your library'
    if (findProgramStep([instruction], 'transform')) return 'Transform'
    if (findProgramStep([instruction], 'destroy')) return 'Destroy target'
    if (findProgramStep([instruction], 'exile')) return 'Exile target'
    if (findProgramStep([instruction], 'tap')) return 'Tap target'
    const modStep = findProgramStep([instruction], 'modify')
    if (modStep) {
      if (modStep.switchPowerToughness === true) return 'Switch power and toughness'
      if (typeof modStep.power === 'number' && typeof modStep.toughness === 'number') {
        const p = modStep.power >= 0 ? `+${modStep.power}` : String(modStep.power)
        const t = modStep.toughness >= 0 ? `+${modStep.toughness}` : String(modStep.toughness)
        return `Get ${p}/${t}`
      }
      if (Array.isArray(modStep.addKeywords) && modStep.addKeywords.length > 0) {
        return `Gain ${modStep.addKeywords.join(', ')}`
      }
    }
  }
  return undefined
}

export function describeActivatedAbilityLabel(ability, card = undefined) {
  if (typeof ability?.label === 'string' && ability.label.trim().length > 0) return ability.label
  const instructions = Array.isArray(ability?.instructions) ? ability.instructions : []
  if (instructions.length > 1) {
    const parts = instructions.map(summarizeSingleInstruction).filter(Boolean)
    if (parts.length > 1) {
      return parts
        .map((part, idx) => {
          const cleaned = part.replace(/\.$/, '')
          return idx === 0 ? cleaned : cleaned.charAt(0).toLowerCase() + cleaned.slice(1)
        })
        .join(', ')
    }
  }
  // Prefer the authored instruction label whenever a program has multiple steps (e.g. createTokens + addCounters).
  const firstLabel = firstInstructionLabel(ability)
  const prog = instructions.find((inst) => inst?.type === 'effectProgram' && Array.isArray(inst.program))?.program
  if (firstLabel && Array.isArray(prog) && prog.length > 1) return firstLabel
  if (findProgramStep(instructions, 'createTokens')?.token?.name === 'Clue') {
    return 'Investigate'
  }
  if (findProgramStep(instructions, 'fight')) return 'Fight creatures'
  if (findProgramStep(instructions, 'destroy')?.objects?.all?.manaValueIsBound === 'manaValue') {
    return 'Destroy nonland permanents by mana value'
  }
  if (findProgramStep(instructions, 'destroy')?.objects?.all?.notBound === 'saved') {
    return 'Destroy all but two creatures'
  }
  if (instructions.some((instruction) => isDealDamageToEachOpponentInstruction(instruction))) {
    return 'Damage each opponent'
  }
  if (findProgramStep(instructions, 'proliferate')) return 'Proliferate'
  if (findProgramStep(instructions, 'removeCounters')?.counterTypeFrom === 'movedCounter') {
    return 'Move a counter'
  }
  if (findProgramStep(instructions, 'extraTurn')) return 'Take an extra turn'
  if (ability?.removeCounterCost?.counterType === 'any') {
    return `Remove ${ability.removeCounterCost.amount === 1 ? 'a counter' : `${ability.removeCounterCost.amount} counters`}`
  }
  if (ability?.removeCounterCost) {
    const removesX = ability.removeCounterCost.amount === 'x' && ability.removeCounterCost.counterType !== 'any'
    return `Remove ${removesX ? 'X' : ability.removeCounterCost.amount} ${ability.removeCounterCost.counterType} counter${ability.removeCounterCost.amount === 1 ? '' : 's'}`
  }
  const counterStep = findProgramStep(instructions, 'addCounters')
  if (counterStep) return `Add a ${String(counterStep.counterType ?? '')} counter`
  if (findProgramStep(instructions, 'addEnergy')) return 'Get an energy counter'
  if (findProgramStep(instructions, 'designate')?.designation === 'prepared') {
    return 'Prepare a target creature'
  }
  if (findProgramStep(instructions, 'regenerate')) return 'Regenerate a target creature'
  if (instructions.some((instruction) =>
    instruction?.type === 'effectProgram' && Array.isArray(instruction.program)
    && instruction.program.some((step) => step?.op === 'removeFromCombat'))) {
    return 'Remove an attacking or blocking creature from combat'
  }
  if (findProgramStep(instructions, 'preventDamage')) {
    return 'Prevent damage to a legendary creature'
  }
  const replacementEffect = findProgramStep(instructions, 'addReplacement')?.effect
  if (replacementEffect?.combatDamageOnly === true && replacementEffect.damageSourceCardId !== undefined) {
    return 'Prevent an attacker’s combat damage'
  }
  if (replacementEffect?.damageToOrByCardId !== undefined) return 'Untap and protect an attacking creature'
  if (replacementEffect?.damageSourceCardId === 'sourceCard') return 'Prevent damage from this artifact'
  if (replacementEffect?.damageSourceCardId !== undefined) return 'Prevent all damage from a chosen source'
  if (JSON.stringify(instructions).includes('"bind":"landType"')) {
    return 'Choose a basic land type for a target land'
  }
  if (findProgramStep(instructions, 'untap')) {
    return ability.targetFilter === 'permanent' ? 'Untap a legendary permanent' : `Untap a target ${ability.targetSubtype ?? 'creature'}`
  }
  if (instructions.some((instruction) => isCreateTokensInstruction(instruction))) {
    const instruction = instructions.find((item) => isCreateTokensInstruction(item))
    return `Create ${instruction?.count === 3 ? 'three ' : 'a '}${instruction?.tokenName ?? 'token'} token${instruction?.count === 3 ? 's' : ''}`
  }
  if (findProgramStep(instructions, 'exileTopForPlay') !== null) {
    return 'Use a Junk token'
  }
  if (firstLabel) {
    // When `card` is provided (live view projection), polish generic single-draw compiler labels.
    if (card && firstLabel === 'Draw cards.' && instructions.length === 1) {
      const drawStep = findProgramStep(instructions, 'draw')
      if (drawStep?.amount === 1) return 'Draw a card'
      if (Number.isSafeInteger(drawStep?.amount) && drawStep.amount > 1) return `Draw ${drawStep.amount} cards`
    }
    return firstLabel
  }
  if (instructions.length === 1) {
    const single = summarizeSingleInstruction(instructions[0])
    if (single) return single
  }
  if (ability?.chooseModeOnActivation === true && Array.isArray(ability?.activationModes) && ability.activationModes.length > 0) {
    return `Choose mode (${ability.activationModes.map((m) => m.label.replace(/\.$/, '')).slice(0, 2).join(' / ')})`
  }
  if (card?.oracle_text) {
    const oracleLines = String(card.oracle_text).replace(/\([^)]*\)/g, '').split('\n').map((l) => l.trim())
    const colonLines = oracleLines.filter((line) => line.includes(':') && !/^(?:Add\b|\{T\}:\s*Add\b)/i.test(line.split(':', 2)[1]?.trim() ?? ''))
    if (colonLines.length === 1) {
      const effectText = colonLines[0].split(':').slice(1).join(':').trim().replace(/\.$/, '')
      if (effectText) return effectText
    }
  }
  return 'Activate ability'
}
