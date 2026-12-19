import { deriveCardCharacteristics, findBattlefieldCard } from '../rules-characteristics.mjs'
import { collectLifecycleKeywordTriggers } from './lifecycle-keyword-triggers.mjs'
import { collectSpellKeywordTriggers } from './spell-keyword-triggers.mjs'
import { collectCombatKeywordTriggers } from './combat-keyword-triggers.mjs'

export function collectKeywordTriggers({
  seats,
  events,
  turnState,
  storiedTriggerSeatIds,
  card,
  seatId,
  zoneSeatId,
  sourceZone,
  definition,
  deathEvent,
  graveyardExitEvent,
  reboundEvent,
  suspendEvent,
  hauntEvent,
  ownAbilitiesLost,
}) {
  const abilities = []
  collectLifecycleKeywordTriggers({
    seats,
    events,
    turnState,
    storiedTriggerSeatIds,
    card,
    seatId,
    zoneSeatId,
    sourceZone,
    definition,
    deathEvent,
    graveyardExitEvent,
    reboundEvent,
    suspendEvent,
    hauntEvent,
    ownAbilitiesLost,
  }, abilities)
  // A permanent's keywords as they currently are: granted keywords trigger,
  // removed ones do not.
  const isOnBattlefield = sourceZone === undefined && Boolean(findBattlefieldCard(seats, card.id))
  const battlefieldDerived = isOnBattlefield
    ? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    : null
  const keywords = battlefieldDerived
    ? battlefieldDerived.keywords
    // T2D (603.10a): a creature that died is looked at as it last existed on the battlefield, so a keyword a static ability granted it
    // (Mikaeus's undying) counts; the printed keywords stay.
    : [...(ownAbilitiesLost ? [] : card.keywords ?? []), ...(deathEvent?.cardId === card.id
      ? (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === card.id)?.characteristics?.keywords ?? [] : [])]
  const hasKeyword = (keyword) => keywords.some((candidate) =>
    typeof candidate === 'string' && candidate.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en'))
  const hasKeywordWithEffects = (keyword) => hasKeyword(keyword)
    || (sourceZone === undefined && !isOnBattlefield
      && deriveCardCharacteristics(
        card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).keywords.some((candidate) =>
        candidate.toLocaleLowerCase('en') === keyword.toLocaleLowerCase('en')))
  collectSpellKeywordTriggers({
    seats,
    events,
    turnState,
    card,
    seatId,
    sourceZone,
    definition,
    ownAbilitiesLost,
    isOnBattlefield,
    battlefieldDerived,
    keywords,
    hasKeyword,
    hasKeywordWithEffects,
  }, abilities)
  collectCombatKeywordTriggers({
    seats,
    events,
    turnState,
    card,
    seatId,
    zoneSeatId,
    sourceZone,
    deathEvent,
    ownAbilitiesLost,
    isOnBattlefield,
    battlefieldDerived,
    keywords,
    hasKeyword,
    hasKeywordWithEffects,
  }, abilities)
  return abilities
}
