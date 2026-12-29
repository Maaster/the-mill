// Client-side target legality checks mirroring server/rules-targeting/target-legality-battlefield-and-players.mjs
// using server-projected characteristics and shields on BattlefieldCard, SeatSnapshot, and TurnState.

import type { BattlefieldCard, SeatSnapshot, TurnState } from '../models.ts'
import { matchesCostFilter } from './spell-cast-choices.ts'

export type TargetingSourceKind = 'spell' | 'activatedAbility' | 'triggeredAbility'

export type TargetingSourceCardLike = {
  id?: string
  name?: string
  type_line?: string
  colors?: string[]
  derivedColors?: string[]
  cmc?: number
  keywords?: string[]
  isToken?: boolean
  isCommander?: boolean
  rotation?: number
  power?: string
  toughness?: string
  derivedPower?: number
  derivedToughness?: number
  ownerSeatId?: number
  isRingBearer?: boolean
  enteredTurnNumber?: number
  wasCast?: boolean
  castTurnNumber?: number
}

const COLOR_NAME_TO_LETTER: Record<string, string> = {
  white: 'w',
  blue: 'u',
  black: 'b',
  red: 'r',
  green: 'g',
  w: 'w',
  u: 'u',
  b: 'b',
  r: 'r',
  g: 'g',
}

const CARD_TYPE_PATTERNS: Record<string, RegExp> = {
  artifacts: /\bArtifact\b/i,
  artifact: /\bArtifact\b/i,
  creatures: /\bCreature\b/i,
  creature: /\bCreature\b/i,
  enchantments: /\bEnchantment\b/i,
  enchantment: /\bEnchantment\b/i,
  planeswalkers: /\bPlaneswalker\b/i,
  planeswalker: /\bPlaneswalker\b/i,
  instants: /\bInstant\b/i,
  instant: /\bInstant\b/i,
  lands: /\bLand\b/i,
  land: /\bLand\b/i,
  sorceries: /\bSorcery\b/i,
  sorcery: /\bSorcery\b/i,
  battles: /\bBattle\b/i,
  battle: /\bBattle\b/i,
  kindred: /\b(?:Kindred|Tribal)\b/i,
  tribal: /\b(?:Kindred|Tribal)\b/i,
}

export function isPermanentCurrentlyCreature(permanent: Pick<BattlefieldCard, 'type_line' | 'impendingUntilCounterless' | 'timeCounters'>): boolean {
  if (permanent.impendingUntilCounterless === true && (permanent.timeCounters ?? 0) > 0) {
    return false
  }
  return /\bCreature\b/i.test(permanent.type_line ?? '')
}

function normalizedSourceColors(sourceCard: TargetingSourceCardLike | undefined): Set<string> {
  const raw = sourceCard?.derivedColors ?? sourceCard?.colors ?? []
  const out = new Set<string>()
  for (const entry of raw) {
    const mapped = COLOR_NAME_TO_LETTER[String(entry ?? '').trim().toLocaleLowerCase('en')]
    if (mapped) out.add(mapped)
  }
  return out
}

function sourceHasSubtype(sourceCard: TargetingSourceCardLike, subtype: string): boolean {
  const target = subtype.trim()
  if (!target) return false
  const typeLine = sourceCard.type_line ?? ''
  const [types = '', subtypes = ''] = typeLine.split(/\s+[—-]\s+/, 2)
  const hasChangeling = (sourceCard.keywords ?? []).some((kw) => /^changeling$/i.test(kw))
  if (hasChangeling && /\b(?:Creature|Kindred|Tribal)\b/i.test(types)) return true
  return new RegExp(`\\b${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(subtypes)
}

function matchesAnyColor(sourceCard: TargetingSourceCardLike | undefined, shieldColors: readonly string[] | undefined): boolean {
  if (!sourceCard || !shieldColors || shieldColors.length === 0) return false
  const srcColors = normalizedSourceColors(sourceCard)
  if (srcColors.size === 0) return false
  return shieldColors.some((c) => {
    const mapped = COLOR_NAME_TO_LETTER[String(c ?? '').trim().toLocaleLowerCase('en')]
    return Boolean(mapped && srcColors.has(mapped))
  })
}

function matchesProtectionEntry(
  entry: unknown,
  sourceCard: TargetingSourceCardLike,
  actorSeatId: number | undefined,
  sourceKind: TargetingSourceKind,
  turnState: TurnState,
): boolean {
  const typeLine = sourceCard.type_line ?? ''
  const colors = normalizedSourceColors(sourceCard)
  if (typeof entry === 'string') {
    const quality = entry.toLocaleLowerCase('en').trim()
    if (quality === 'everything') return true
    if (quality === 'creatures' || quality === 'creature') return /\bCreature\b/i.test(typeLine)
    if (quality === 'non-human creatures' || quality === 'non-human creature') {
      return /\bCreature\b/i.test(typeLine) && !sourceHasSubtype(sourceCard, 'Human')
    }
    if (quality === 'non-spirit creatures') {
      return /\bCreature\b/i.test(typeLine) && !sourceHasSubtype(sourceCard, 'Spirit')
    }
    if (Object.prototype.hasOwnProperty.call(CARD_TYPE_PATTERNS, quality)) {
      return CARD_TYPE_PATTERNS[quality]!.test(typeLine)
    }
    if (quality === 'snow') return /\bSnow\b/i.test(typeLine)
    if (quality === 'arcane') return /\bArcane\b/i.test(typeLine)
    if (quality === 'multicolored') return colors.size >= 2
    if (quality === 'monocolored') return colors.size === 1
    if (quality === 'colorless') return colors.size === 0
    if (quality === 'spells') return sourceKind === 'spell'
    if (quality === 'spells that are one or more colors') return sourceKind === 'spell' && colors.size >= 1
    if (quality === 'spells and from permanents that were cast this turn') {
      return sourceKind === 'spell'
        || (sourceCard.enteredTurnNumber === turnState.turnNumber && sourceCard.wasCast === true)
        || sourceCard.castTurnNumber === turnState.turnNumber
    }
    if (quality === 'permanents that were cast this turn') {
      return (sourceCard.enteredTurnNumber === turnState.turnNumber && sourceCard.wasCast === true)
        || sourceCard.castTurnNumber === turnState.turnNumber
    }
    const colorLetter = COLOR_NAME_TO_LETTER[quality]
    if (colorLetter) return colors.has(colorLetter)
    const singular = quality.endsWith('ves')
      ? `${quality.slice(0, -3)}f`
      : quality.endsWith('s')
        ? quality.slice(0, -1)
        : quality
    if (/^[a-z][a-z'-]{1,30}$/.test(singular)) {
      if (sourceHasSubtype(sourceCard, singular) || sourceHasSubtype(sourceCard, quality)) return true
    }
    return false
  }

  if (!entry || typeof entry !== 'object') return false
  const spec = entry as Record<string, unknown>
  if (spec.kind === 'player') {
    return typeof spec.seatId === 'number' && actorSeatId === spec.seatId
  }
  if (spec.kind === 'opponents') {
    return typeof spec.ofSeatId === 'number' && actorSeatId !== undefined && actorSeatId !== spec.ofSeatId
  }
  if (spec.kind === 'opponentsCreatures') {
    return typeof spec.ofSeatId === 'number'
      && actorSeatId !== undefined
      && actorSeatId !== spec.ofSeatId
      && /\bCreature\b/i.test(typeLine)
  }
  if (spec.kind === 'cardName') {
    return typeof spec.name === 'string'
      && (sourceCard.name ?? '').trim().toLocaleLowerCase('en') === spec.name.trim().toLocaleLowerCase('en')
  }
  if (spec.kind === 'colors' && Array.isArray(spec.colors)) {
    return matchesAnyColor(sourceCard, spec.colors as string[])
  }
  if (spec.kind === 'cardTypes' && Array.isArray(spec.cardTypes)) {
    return spec.cardTypes.some((ct) => {
      const key = String(ct ?? '').toLocaleLowerCase('en')
      return CARD_TYPE_PATTERNS[key]?.test(typeLine) ?? false
    })
  }
  if (spec.kind === 'creatureSubtype' && typeof spec.subtype === 'string') {
    return sourceHasSubtype(sourceCard, spec.subtype)
  }
  if (spec.kind === 'creatureOfSubtype' && typeof spec.subtype === 'string') {
    return /\bCreature\b/i.test(typeLine) && sourceHasSubtype(sourceCard, spec.subtype)
  }
  if (spec.kind === 'manaValues' && Array.isArray(spec.values)) {
    return typeof sourceCard.cmc === 'number' && spec.values.includes(sourceCard.cmc)
  }
  if (spec.kind === 'manaValueNot' && typeof spec.value === 'number') {
    return typeof sourceCard.cmc === 'number' && sourceCard.cmc !== spec.value
  }
  if (spec.kind === 'spellsAndCastThisTurn') {
    return sourceKind === 'spell'
      || sourceCard.castTurnNumber === turnState.turnNumber
      || (sourceCard.enteredTurnNumber === turnState.turnNumber && sourceCard.wasCast === true)
  }
  if (spec.kind === 'nameStartingLetters' && Array.isArray(spec.letters)) {
    const first = (sourceCard.name ?? '').trim()[0]?.toLocaleLowerCase('en')
    return Boolean(first && spec.letters.includes(first))
  }
  if (spec.kind === 'filter' && spec.filter && typeof spec.filter === 'object' && sourceCard.type_line) {
    return matchesCostFilter(
      {
        ...sourceCard,
        type_line: sourceCard.type_line,
        colors: sourceCard.derivedColors ?? sourceCard.colors,
      },
      spec.filter as Record<string, unknown>,
      {
        sourceId: typeof spec.sourceCardId === 'string' ? spec.sourceCardId : undefined,
        casterSeatId: typeof spec.controllerSeatId === 'number' ? spec.controllerSeatId : undefined,
        controllerSeatId: actorSeatId,
      },
    )
  }
  return false
}

function matchesHexproofFromQuality(
  quality: string,
  sourceCard: TargetingSourceCardLike,
  sourceKind: TargetingSourceKind,
): boolean {
  const normalized = quality.toLocaleLowerCase('en').trim()
  if (normalized === 'activated and triggered abilities') {
    return sourceKind !== 'spell'
  }
  const colors = normalizedSourceColors(sourceCard)
  if (normalized === 'each color') return colors.size > 0
  if (normalized === 'monocolored') return colors.size === 1
  if (normalized === 'multicolored') return colors.size >= 2
  const colorLetter = COLOR_NAME_TO_LETTER[normalized]
  if (colorLetter) return colors.has(colorLetter)
  const typeLine = sourceCard.type_line ?? ''
  if (Object.prototype.hasOwnProperty.call(CARD_TYPE_PATTERNS, normalized)) {
    return CARD_TYPE_PATTERNS[normalized]!.test(typeLine)
  }
  return false
}

export function canActorIgnoreOpponentHexproof(
  actorSeat: SeatSnapshot | undefined,
  turnState: TurnState,
  actorSeatId: number,
  targetSeatId: number,
  targetIsCreature: boolean,
): boolean {
  if (targetSeatId === actorSeatId) return false
  if (targetIsCreature && actorSeat?.canIgnoreOpponentHexproof === true) return true
  if (!targetIsCreature && actorSeat?.canIgnoreOpponentNoncreatureHexproof === true) return true
  // Fallback for synthetic unit-test TurnState snapshots that bypass server/table-view.mjs.
  return (turnState.continuousEffects ?? []).some((effect) =>
    effect.controllerSeatId === actorSeatId
    && (effect.duration === 'untilEndOfTurn' || effect.duration === 'whileSourceOnBattlefield')
    && effect.operation?.type === 'ignoreOpponentHexproofForTargeting'
    && (targetIsCreature || (effect.operation as { includeNoncreature?: boolean }).includeNoncreature === true))
}

export function canTargetBattlefieldPermanent(
  permanent: BattlefieldCard,
  targetSeat: SeatSnapshot,
  actorSeat: SeatSnapshot | undefined,
  turnState: TurnState,
  creatureOnlyHexproofBypass = false,
  sourceCard?: TargetingSourceCardLike,
  sourceKind: TargetingSourceKind = 'spell',
  seats?: readonly SeatSnapshot[],
): boolean {
  if (permanent.cantBeTargeted === true) return false
  if (turnState.peaceTalksActive === true && (sourceKind === 'spell' || sourceKind === 'activatedAbility')) {
    return false
  }
  const actorSeatId = actorSeat?.id
  if (
    /\bLand\b/i.test(permanent.type_line ?? '')
    && seats?.some((s) => s.id !== actorSeatId && !s.isEliminated && s.controlsTomikLandShield === true)
  ) {
    return false
  }

  const keywords = permanent.keywords ?? []
  if (keywords.some((keyword) => keyword.toLowerCase() === 'shroud') && permanent.shroudBypassedForViewer !== true) {
    return false
  }

  if (sourceCard) {
    if (
      typeof permanent.protectionFromManaValueAtMost === 'number'
      && typeof sourceCard.cmc === 'number'
      && sourceCard.cmc <= permanent.protectionFromManaValueAtMost
    ) {
      return false
    }
    const keywordProtections = keywords
      .filter((kw) => typeof kw === 'string' && /^protection from /i.test(kw))
      .flatMap((kw) => kw.slice('protection from '.length).split(/,? (?:and )?from /))
    for (const quality of keywordProtections) {
      if (matchesProtectionEntry(quality, sourceCard, actorSeatId, sourceKind, turnState)) {
        return false
      }
    }
    for (const entry of permanent.protections ?? []) {
      if (matchesProtectionEntry(entry, sourceCard, actorSeatId, sourceKind, turnState)) {
        return false
      }
    }
    if (permanent.cantBeTargetedBy && permanent.cantBeTargetedBy.length > 0) {
      const effectiveKind = sourceKind === 'spell' ? 'spells' : 'abilities'
      const blocked = permanent.cantBeTargetedBy.some((restriction) => {
        if (restriction.opponentsOnly && actorSeatId !== undefined && actorSeatId === restriction.controllerSeatId) {
          return false
        }
        if (restriction.only && restriction.only !== effectiveKind) return false
        if (!restriction.sourceFilter) return true
        if (!sourceCard.type_line) return false
        return matchesCostFilter(
          {
            ...sourceCard,
            type_line: sourceCard.type_line,
            colors: sourceCard.derivedColors ?? sourceCard.colors,
          },
          restriction.sourceFilter,
          {
            sourceId: restriction.sourceCardId,
            casterSeatId: restriction.controllerSeatId,
            controllerSeatId: actorSeatId,
          },
        )
      })
      if (blocked) return false
    }
  }

  const isCreature = isPermanentCurrentlyCreature(permanent)
  if (
    sourceKind === 'spell'
    && isCreature
    && matchesAnyColor(sourceCard, targetSeat.creaturesCantBeTargetedByColorSpells)
  ) {
    return false
  }

  const canBypassHexproof = actorSeatId !== undefined
    && (!creatureOnlyHexproofBypass || isCreature)
    && (canActorIgnoreOpponentHexproof(actorSeat, turnState, actorSeatId, targetSeat.id, isCreature)
      || (isCreature && targetSeat.creaturesIgnoreHexproof === true))

  if (targetSeat.id !== actorSeatId && !canBypassHexproof) {
    const hasPlainHexproof = keywords.some((keyword) => keyword.toLowerCase() === 'hexproof')
    if (hasPlainHexproof) return false
    if (sourceCard) {
      if ((permanent.hexproofFrom ?? []).some((q) => matchesHexproofFromQuality(q, sourceCard, sourceKind))) {
        return false
      }
      if (matchesAnyColor(sourceCard, targetSeat.playerHexproofFromColors)) {
        return false
      }
    }
  }

  return true
}

export function canTargetPlayer(
  targetSeat: SeatSnapshot,
  actorSeat: SeatSnapshot | undefined,
  turnState: TurnState,
  sourceCard?: TargetingSourceCardLike,
  sourceKind: TargetingSourceKind = 'spell',
): boolean {
  if (!targetSeat.occupied || targetSeat.isEliminated) return false
  if (turnState.peaceTalksActive === true && (sourceKind === 'spell' || sourceKind === 'activatedAbility')) {
    return false
  }
  if (targetSeat.playerHasShroud === true) return false
  const actorSeatId = actorSeat?.id
  if (targetSeat.playerProtectionFromOpponents === true && actorSeatId !== undefined && targetSeat.id !== actorSeatId) {
    return false
  }
  if (sourceCard && (targetSeat.playerProtections ?? []).some((entry) =>
    matchesProtectionEntry(entry, sourceCard, actorSeatId, sourceKind, turnState))) {
    return false
  }
  if (targetSeat.id !== actorSeatId && actorSeat?.canIgnoreOpponentPlayerHexproof !== true) {
    if (targetSeat.playerHasHexproof === true) return false
    if (sourceCard) {
      if ((targetSeat.playerHexproofFrom ?? []).some((q) => matchesHexproofFromQuality(q, sourceCard, sourceKind))) {
        return false
      }
      if (matchesAnyColor(sourceCard, targetSeat.playerHexproofFromColors)) {
        return false
      }
    }
  }
  return true
}

export function canTargetGraveyardCard(
  card: { type_line?: string },
  actorSeat: SeatSnapshot | undefined,
  seats: readonly SeatSnapshot[],
): boolean {
  if (
    /\bLand\b/i.test(card.type_line ?? '')
    && seats.some((s) => s.id !== actorSeat?.id && !s.isEliminated && s.controlsTomikLandShield === true)
  ) {
    return false
  }
  return true
}
