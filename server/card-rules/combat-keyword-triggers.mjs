import { keywordCounterInstances, keywordInstances, lastKnownGrantedKeywordValue } from '../engine/keyword-counters.mjs'
import { expandKeywordAbility } from '../engine/keyword-abilities.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, getKeywordValue, isCreature } from '../rules-characteristics.mjs'
import { collectLifecycleKeywordTriggers } from './lifecycle-keyword-triggers.mjs'
import { collectSpellKeywordTriggers } from './spell-keyword-triggers.mjs'
import { hasPrintedKeyword, isPermanentActiveFaceUp } from './surfaces.mjs'
import { addPlusOneCounterProgram, evolveProgram, flankingProgram } from './trigger-programs.mjs'

export function collectCombatKeywordTriggers({
  seats,
  events,
  turnState,
  card,
  seatId,
  sourceZone,
  deathEvent,
  ownAbilitiesLost,
  isOnBattlefield,
  battlefieldDerived,
  hasKeyword,
}, abilities) {
  if (hasKeyword('Poisonous')) {
    const amount = getKeywordValue(card, 'Poisonous', seats, turnState)
    const poisonous = amount === null ? null
      : expandKeywordAbility({ kind: 'keyword', keyword: 'Poisonous', parameters: [String(amount)] }, card.id)
    if (poisonous?.kind === 'triggered') {
      const { kind, ...trigger } = poisonous
      abilities.push({ ...trigger, controllerSeatId: seatId, sourceCardId: card.id, label: `${card.name}'s poisonous` })
    }
  }
  if (hasKeyword('Renown') && card.isRenowned !== true) {
    const amounts = sourceZone === undefined && findBattlefieldCard(seats, card.id)
      ? keywordInstances(card, 'Renown', seats, turnState, getKeywordValue(card, 'Renown')) : [getKeywordValue(card, 'Renown')]
    for (const amount of amounts) {
      if (amount === null) continue
      const renown = expandKeywordAbility({ kind: 'keyword', keyword: 'Renown', parameters: [String(amount)] }, card.id)
      if (renown?.kind === 'triggered') {
        const { kind, ...trigger } = renown
        abilities.push({ ...trigger, sourceCardId: card.id, controllerSeatId: seatId, label: `${card.name}'s renown` })
      }
    }
  }
  if (hasKeyword('Ingest')) {
    const ingest = expandKeywordAbility({ kind: 'keyword', keyword: 'Ingest' }, card.id)
    if (ingest?.kind === 'triggered') {
      const { kind, ...trigger } = ingest
      abilities.push({ ...trigger, sourceCardId: card.id, controllerSeatId: seatId, label: `${card.name}'s ingest` })
    }
  }
  if (hasKeyword('Frenzy')) {
    const amount = getKeywordValue(card, 'Frenzy', seats, turnState)
    const frenzy = amount === null ? null
      : expandKeywordAbility({ kind: 'keyword', keyword: 'Frenzy', parameters: [String(amount)] }, card.id)
    if (frenzy?.kind === 'triggered') {
      const { kind, ...trigger } = frenzy
      abilities.push({ ...trigger, sourceCardId: card.id, controllerSeatId: seatId, label: `${card.name}'s frenzy` })
    }
  }
  if (hasKeyword('Afflict')) {
    const amount = getKeywordValue(card, 'Afflict', seats, turnState)
    if (amount !== null && amount > 0) {
      const afflict = expandKeywordAbility({ kind: 'keyword', keyword: 'Afflict', parameters: [String(amount)] }, card.id)
      if (afflict?.kind === 'triggered') {
        const { kind, ...trigger } = afflict
        abilities.push({ ...trigger, sourceCardId: card.id, controllerSeatId: seatId, label: `${card.name}'s afflict` })
      }
    }
  }
  if (hasKeyword('Bushido')) {
    const amount = getKeywordValue(card, 'Bushido', seats, turnState)
    if (amount !== null) {
      for (const eventType of ['creature-blocks', 'creature-becomes-blocked']) {
        const bushido = expandKeywordAbility({ kind: 'keyword', keyword: 'Bushido',
          parameters: [String(amount)] }, card.id, { type: eventType })
        if (bushido?.kind === 'triggered') {
          const { kind, ...trigger } = bushido
          abilities.push({ ...trigger, sourceCardId: card.id, controllerSeatId: seatId, label: `${card.name}'s bushido` })
        }
      }
    }
  }
  if (hasKeyword('Rampage')) {
    for (const event of events) {
      if (event.type !== 'creature-becomes-blocked' || event.cardId !== card.id) continue
      const amount = getKeywordValue(card, 'Rampage', seats, turnState)
      if (amount === null) continue
      const rampage = expandKeywordAbility({ kind: 'keyword', keyword: 'Rampage',
        parameters: [String(amount)] }, card.id, event)
      if (rampage?.kind === 'triggered') {
        const { kind, ...trigger } = rampage
        abilities.push({ ...trigger, sourceCardId: card.id, controllerSeatId: seatId, label: `${card.name}'s rampage` })
      }
    }
  }
  if (!deathEvent && hasKeyword('Evolve')) {
    const source = findBattlefieldCard(seats, card.id)
    for (const event of events) {
      if (event.type !== 'permanent-entered' || event.seatId !== seatId || event.cardId === card.id) continue
      const entrant = findBattlefieldCard(seats, event.cardId)
      if (!source || !entrant) continue
      const sourceCharacteristics = deriveCardCharacteristics(source.card, turnState.continuousEffects ?? [], seats, turnState)
      const entrantCharacteristics = deriveCardCharacteristics(entrant.card, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(source.card, sourceCharacteristics) || !isCreature(entrant.card, entrantCharacteristics)) continue
      const greaterPower = sourceCharacteristics.power !== null
        && entrantCharacteristics.power !== null
        && entrantCharacteristics.power > sourceCharacteristics.power
      const greaterToughness = sourceCharacteristics.toughness !== null
        && entrantCharacteristics.toughness !== null
        && entrantCharacteristics.toughness > sourceCharacteristics.toughness
      if (!greaterPower && !greaterToughness) continue
      abilities.push({
        eventType: 'permanent-entered',
        filterCardId: entrant.card.id,
        filterSeatId: seatId,
        sourceCardId: card.id,
        controllerSeatId: seatId,
        label: `${card.name}'s evolve`,
        instructions: [{ type: 'effectProgram', program: evolveProgram(card.id, entrant.card.id,
          entrantCharacteristics.power, entrantCharacteristics.toughness) }],
      })
    }
  }
  if (deathEvent && !deathEvent.isToken && hasKeyword('Undying')
    && deathEvent.plusOneCounters === 0) {
    const undying = expandKeywordAbility({ kind: 'keyword', keyword: 'Undying' }, card.id)
    if (undying?.kind === 'triggered') {
      const { kind, ...trigger } = undying
      abilities.push({ ...trigger, sourceCardId: card.id, controllerSeatId: seatId, label: `${card.name}'s undying` })
    }
  }
  if (deathEvent && !deathEvent.isToken && hasKeyword('Persist')
    && deathEvent.minusOneCounters === 0) {
    const persist = expandKeywordAbility({ kind: 'keyword', keyword: 'Persist' }, card.id)
    if (persist?.kind === 'triggered') {
      const { kind, ...trigger } = persist
      abilities.push({ ...trigger, sourceCardId: card.id, controllerSeatId: seatId, label: `${card.name}'s persist` })
    }
  }
  const afterlifeEvent = deathEvent ?? (hasKeyword('Afterlife') ? events.find((event) => event.cardId === card.id
    && ['permanent-destroyed', 'permanent-sacrificed', 'permanent-left-battlefield', 'aura-put-into-graveyard'].includes(event.type)
    && (event.destination === 'graveyard' || event.type === 'aura-put-into-graveyard')) : undefined)
  if (afterlifeEvent && hasKeyword('Afterlife')) {
    const granted = lastKnownGrantedKeywordValue(turnState, card.id, 'Afterlife')
    const amount = (getKeywordValue(card, 'Afterlife') ?? 0) + granted
    const spiritToken = granted > 0 || card.tokens?.find((token) => token.name === 'Spirit')
    if (amount > 0 && spiritToken) {
      const afterlife = expandKeywordAbility({ kind: 'keyword', keyword: 'Afterlife',
        parameters: [String(amount)] }, card.id)
      if (afterlife?.kind === 'triggered') {
        const { kind, ...trigger } = afterlife
        abilities.push({ ...trigger, eventType: afterlifeEvent.type, sourceCardId: card.id, sourceCardSnapshot: card,
          controllerSeatId: seatId, label: `${card.name}'s afterlife` })
      }
    }
  }
  if (isPermanentActiveFaceUp(card)) {
    const exaltedCounters = sourceZone === undefined && isOnBattlefield && battlefieldDerived?.abilitiesRemoved !== true
      ? keywordCounterInstances(card, 'Exalted')
      : 0
    if (hasKeyword('Exalted') || exaltedCounters > 0) {
      const grantedExalted = sourceZone === undefined && isOnBattlefield
        ? (battlefieldDerived?.grantedExaltedCount ?? 0) + exaltedCounters
        : 0
      const hasOwnExalted = hasKeyword('Exalted')
        && !ownAbilitiesLost
        && battlefieldDerived?.abilitiesRemoved !== true
        && battlefieldDerived?.rulesTextAbilitiesRemoved !== true
        && (hasPrintedKeyword(card, 'Exalted')
          || (Array.isArray(card.card_faces)
            && card.card_faces[card.isTransformed === true ? 1 : 0]?.keywords?.some((k) =>
              typeof k === 'string' && k.toLocaleLowerCase('en') === 'exalted'))
          || grantedExalted === 0)
      const totalExalted = Math.min((hasOwnExalted ? 1 : 0) + (events.some((event) => event.type === 'creature-attacks-alone') ? grantedExalted : 0), 20)
      for (let index = 0; index < totalExalted; index += 1) {
        const exalted = expandKeywordAbility({ kind: 'keyword', keyword: 'Exalted' }, card.id)
        if (exalted?.kind !== 'triggered') continue
        const { kind, ...trigger } = exalted
        abilities.push({ ...trigger, filterSeatId: seatId, sourceCardId: card.id,
          controllerSeatId: seatId, label: `${card.name}'s exalted` })
      }
    }
  }
  if (hasKeyword('Battle cry')) {
    for (const event of events) {
      if (event.type !== 'creature-attacked' || event.cardId !== card.id) continue
      const battleCry = expandKeywordAbility({ kind: 'keyword', keyword: 'Battle cry' }, card.id, event)
      if (battleCry?.kind === 'triggered') {
        const { kind, ...trigger } = battleCry
        abilities.push({ ...trigger, sourceCardId: card.id, controllerSeatId: seatId, label: `${card.name}'s battle cry` })
      }
    }
  }
  if (hasKeyword('Flanking')) {
    const instances = sourceZone === undefined ? Math.max(1, keywordInstances(card, 'Flanking', seats, turnState).length) : 1
    for (let index = 0; index < instances; index += 1) abilities.push({
      eventType: 'attacker-blocked',
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s flanking`,
      instructions: [flankingProgram()],
    })
  }
  if (hasKeyword('Training')) {
    abilities.push({
      eventType: 'training-triggered',
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s training`,
      instructions: [addPlusOneCounterProgram({ targetCardId: 'eventCard' })],
    })
  }
}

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
  const isOnBattlefield = sourceZone === undefined && Boolean(findBattlefieldCard(seats, card.id))
  const battlefieldDerived = isOnBattlefield
    ? deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    : null
  const keywords = battlefieldDerived
    ? battlefieldDerived.keywords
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
