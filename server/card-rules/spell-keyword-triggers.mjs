import { hasNowhereToRunEffect } from '../engine/domains/combat-statics.mjs'
import { isFaceDownPermanent } from '../faces/face-down-identity.mjs'
import { parseKeywordManaFallback } from '../engine/domains/ability-grants-and-emblems.mjs'
import { keywordInstances } from '../engine/keyword-counters.mjs'
import { expandKeywordAbility } from '../engine/keyword-abilities.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getKeywordValue,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'
import { drawProgram, sacrificeProgram } from '../engine/common-programs.mjs'
import {
  addManaInstruction,
  cardHasRule,
  getCardKeywordAbilityCount,
  getCardSpellDefinition,
  getCardTriggers,
} from './surfaces.mjs'
import {
  EXTORT_PROGRAM,
  GRAFT_PROGRAM,
  IMPENDING_PROGRAM,
  UNLEASH_PROGRAM,
  addPlusOneCounterProgram,
  annihilatorInstruction,
  cipherCopyProgram,
  cumulativeUpkeepProgram,
  echoInstruction,
  soulbondProgram,
} from './trigger-programs.mjs'

export function collectSpellKeywordTriggers({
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
}, abilities) {
  for (const event of events) {
    if (event.type === 'annihilator-triggered' && event.cardId === card.id && hasKeywordWithEffects('Annihilator')) {
      const amount = getKeywordValue(card, 'Annihilator')
      abilities.push({
        eventType: 'annihilator-triggered',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: event.targetSeatId,
        label: `${card.name}'s annihilator ${amount ?? '?'}`,
        instructions: [annihilatorInstruction(amount ?? 0, event.targetSeatId)],
      })
    }
    // SU1: Impending's "at the beginning of your end step, remove a time
    // counter from it" (702.176a), on its controller's end step (the
    // per-permanent upkeep event is sent only for upkeep keywords).
    if (event.type === 'turn-end-step-begins' && event.seatId === seatId && sourceZone === undefined
      && hasKeyword('Impending') && card.impendingUntilCounterless === true && card.timeCounters > 0) {
      abilities.push({
        eventType: 'turn-end-step-begins',
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s impending`,
        instructions: [{ type: 'effectProgram', program: IMPENDING_PROGRAM }],
      })
    }
    if (event.type === 'upkeep-begins' && event.seatId === seatId
      && event.cardId === card.id && (hasKeyword('Echo') || Boolean(getCardSpellDefinition(card)?.echoProgram))) {
      abilities.push({
        eventType: 'upkeep-begins',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s echo`,
        instructions: [echoInstruction(card, seats, turnState, seatId)],
      })
    }
    if (event.type === 'upkeep-begins' && event.seatId === seatId && event.cardId === card.id) {
      for (const [keyword, label] of [['Fading', 'fading'], ['Vanishing', 'vanishing']]) {
        if (!hasKeyword(keyword) || (keyword === 'Vanishing' && !(card.timeCounters > 0))) continue
        const upkeep = expandKeywordAbility({ kind: 'keyword', keyword }, card.id)
        if (upkeep?.kind !== 'triggered') continue
        const { kind, ...trigger } = upkeep
        abilities.push({ ...trigger, sourceCardId: card.id, sourceCardSnapshot: card, controllerSeatId: seatId,
          label: `${card.name}'s ${label}` })
      }
      // NK1: a cumulative upkeep that isn't mana is a trigger of the card.
      if (hasKeyword('Cumulative upkeep') && !getCardTriggers(card).some((trigger) => trigger.cumulativeUpkeepTrigger === true)) {
        abilities.push({
          eventType: 'upkeep-begins',
          filterCardId: card.id,
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          label: `${card.name}'s cumulative upkeep`,
          instructions: [{ type: 'effectProgram', program: cumulativeUpkeepProgram(
            card.keywordCosts?.['Cumulative upkeep'] ?? parseKeywordManaFallback(card.oracle_text, 'Cumulative upkeep'),
            String(card.name ?? 'This permanent').slice(0, 120)) }],
        })
      }
    }
    if (event.type === 'permanent-entered' && event.cardId === card.id && hasKeyword('Unleash')) {
      abilities.push({
        eventType: 'permanent-entered',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s unleash`,
        instructions: [{ type: 'effectProgram', targetCardId: card.id, program: UNLEASH_PROGRAM }],
      })
    }
    if (event.type === 'permanent-entered' && event.seatId === seatId
      && hasKeyword('Soulbond')) {
      const entering = findBattlefieldCard(seats, event.cardId)
      const sourceCharacteristics = deriveCardCharacteristics(
        card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      const enteringCharacteristics = entering
        ? deriveCardCharacteristics(
          entering.card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        )
        : null
      if (hasKeyword('Soulbond') && entering?.seat.id === seatId
        && card.id !== entering.card.id
        && card.pairedCardId === undefined
        && entering.card.pairedCardId === undefined
        && isCreature(card, sourceCharacteristics)
        && isCreature(entering.card, enteringCharacteristics)) {
        abilities.push({
          eventType: 'permanent-entered',
          filterCardId: event.cardId,
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          label: `${card.name}'s soulbond`,
          instructions: [{ type: 'effectProgram', program: soulbondProgram(card.id, entering.card.id) }],
        })
      } else if (event.cardId === card.id && hasKeyword('Soulbond')
        && card.pairedCardId === undefined && isCreature(card, sourceCharacteristics)) {
        abilities.push({
          eventType: 'permanent-entered',
          filterCardId: card.id,
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          label: `${card.name}'s soulbond`,
          instructions: [{ type: 'effectProgram', program: soulbondProgram(card.id) }],
        })
      }
    }
    if (event.type === 'damage-dealt' && event.sourceCardId === card.id
      && event.combatDamage === true && Number.isSafeInteger(event.targetSeatId)
      && typeof card.cipherEncodedCardId === 'string') {
      const exileSeat = seats.find((item) => (item.exileCards ?? []).some((exiled) => exiled.id === card.cipherEncodedCardId))
      const encodedCard = exileSeat?.exileCards.find((item) => item.id === card.cipherEncodedCardId)
      if (encodedCard) {
        abilities.push({
          eventType: 'damage-dealt',
          filterSourceCardId: card.id,
          filterPlayerDamage: true,
          filterCombatDamage: true,
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          label: `${card.name}'s cipher`,
          instructions: [{ type: 'effectProgram', program: cipherCopyProgram(encodedCard, exileSeat.id) }],
        })
      }
    }
    // SU1: Vanishing's "When the last is removed, sacrifice it" (702.63a) also
    // when an effect removes the last time counter (Dust of Moments, time travel).
    if (event.type === 'counter-removed' && event.cardId === card.id && sourceZone === undefined
      && String(event.counterType ?? '').toLocaleLowerCase('en') === 'time' && hasKeyword('Vanishing')
      && !(Number.isSafeInteger(card.timeCounters) && card.timeCounters > 0)) {
      abilities.push({
        eventType: 'counter-removed',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s vanishing`,
        instructions: [sacrificeProgram({ targetCardId: card.id })],
      })
    }

    if (event.type === 'end-step-begins' && event.cardId === card.id
      && card.mobilizeToken === true) {
      abilities.push({
        eventType: 'end-step-begins',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s mobilize`,
        instructions: [sacrificeProgram({ targetCardId: card.id })],
      })
    }
    if (event.type === 'unearth-expires' && event.cardId === card.id
      && card.unearthThisTurn === true) {
      abilities.push({
        eventType: 'unearth-expires',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s unearth`,
        instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'unearthedExiled', card: card.id }] }],
      })
    }
  }
  if (hasKeyword('Increment')) {
    for (const event of events) {
      if (event.type !== 'spell-cast' || !Number.isSafeInteger(event.manaSpent)) continue
      const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(card, characteristics)
        || !Number.isSafeInteger(characteristics.power)
        || !Number.isSafeInteger(characteristics.toughness)
        || (event.manaSpent <= characteristics.power && event.manaSpent <= characteristics.toughness)) continue
      abilities.push({
        eventType: 'spell-cast',
        sourceCardId: card.id,
        controllerSeatId: seatId,
        label: `${card.name}'s Increment`,
        instructions: [addPlusOneCounterProgram({ targetCardId: card.id })],
      })
    }
  }
  if (hasKeyword('Prowess')) {
    const prowess = expandKeywordAbility({ kind: 'keyword', keyword: 'Prowess' }, card.id)
    if (prowess?.kind === 'triggered') {
      const { kind, ...trigger } = prowess
      // CR 702.108b: multiple instances of prowess each trigger separately (e.g. "Prowess, prowess").
      const instances = Math.min(20, Math.max(1, getCardKeywordAbilityCount(card, 'Prowess')))
      for (let index = 0; index < instances; index += 1) {
        abilities.push({
          ...trigger,
          filterSeatId: seatId,
          sourceCardId: card.id,
          controllerSeatId: seatId,
          label: `${card.name}'s prowess`,
        })
      }
    }
  }
  if (hasKeyword('Dethrone')) {
    const dethrone = expandKeywordAbility({ kind: 'keyword', keyword: 'Dethrone' }, card.id)
    if (dethrone?.kind === 'triggered') {
      const { kind, ...trigger } = dethrone
      abilities.push({ ...trigger, sourceCardId: card.id,
        controllerSeatId: seatId, label: `${card.name}'s dethrone` })
    }
  }
  if (hasKeyword('Melee')) {
    for (const event of events) {
      if (event.type !== 'melee-triggered' || event.cardId !== card.id
        || !Number.isSafeInteger(event.opponentCount) || event.opponentCount <= 0) continue
      const melee = expandKeywordAbility({ kind: 'keyword', keyword: 'Melee' }, card.id, event)
      if (melee?.kind === 'triggered') {
        const { kind, ...trigger } = melee
        // RV43S: each instance triggers separately (702.121b).
        const instances = sourceZone === undefined ? Math.max(1, keywordInstances(card, 'Melee', seats, turnState).length) : 1
        for (let index = 0; index < instances; index += 1) abilities.push({ ...structuredClone(trigger), sourceCardId: card.id,
          controllerSeatId: seatId, label: `${card.name}'s melee` })
      }
    }
  }
  if (hasKeyword('Firebending')) {
    for (const event of events) {
      if (event.type !== 'firebending-triggered' || event.cardId !== card.id) continue
      const amount = getKeywordValue(card, 'Firebending')
      if (amount === null || amount <= 0) continue
      abilities.push({
        eventType: event.type,
        filterCardId: card.id,
        sourceCardId: card.id,
        controllerSeatId: seatId,
        label: `${card.name}'s firebending ${amount}`,
        instructions: [addManaInstruction({ seatId, color: 'red', amount, isFirebendingAbility: true })],
      })
    }
  }
  if (hasKeyword('Myriad')) {
    for (const event of events) {
      if (event.type === 'myriad-triggered' && event.cardId === card.id
        && Number.isSafeInteger(event.defendingSeatId)) {
        // RV42: each instance triggers separately (702.116b).
        const instances = sourceZone === undefined ? Math.max(1, keywordInstances(card, 'Myriad', seats, turnState).length) : 1
        for (let index = 0; index < instances; index += 1) abilities.push({
          eventType: event.type,
          filterCardId: card.id,
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          label: `${card.name}'s myriad`,
          // For each opponent other than the defending player, you may create the token, attacking that player or a planeswalker they control.
          instructions: [{ type: 'effectProgram', program: [
            { do: 'forEach', players: { set: 'opponents', seatedOnly: true, where: { excludeSeat: event.defendingSeatId } }, bind: 'myriadOpponent', body: [
              { do: 'may', chooser: 'you', prompt: 'Create a token copy of this creature, tapped and attacking {player}?', promptPlayer: 'myriadOpponent',
                yesLabel: 'Create the token', noLabel: 'Do not create it', then: [
                  { do: 'chooseObjects', chooser: 'you', bind: 'myriadWalker', min: 0, max: 1,
                    prompt: 'Choose a planeswalker that player controls for the token to attack, or none to attack the player.',
                    from: { types: ['Planeswalker'], controller: { binding: 'myriadOpponent' } } },
                  { op: 'createKeywordCopyToken', myriadOpponent: 'myriadOpponent', myriadWalker: 'myriadWalker' }] }] }] }],
        })
      }
      if (event.type === 'myriad-end-of-combat' && event.cardId === card.id
        && Number.isSafeInteger(card.myriadTokenTurnNumber)) {
        abilities.push({
          eventType: event.type,
          filterCardId: card.id,
          sourceCardId: card.id,
          controllerSeatId: seatId,
          label: `${card.name}'s myriad`,
          instructions: [{ targetCardId: card.id, type: 'effectProgram', clause: 'exileCreature', targeted: false,
            program: [{ op: 'move', objects: { card: card.id, where: { types: ['Creature'] } }, to: 'exile', creature: true }] }],
        })
      }
    }
  }
  if (getKeywordValue(card, 'Mobilize', seats, turnState) !== null) {
    for (const event of events) {
      if (event.type !== 'mobilize-triggered' || event.cardId !== card.id) continue
      const amount = getKeywordValue(card, 'Mobilize', seats, turnState)
      if (amount === null || amount <= 0 || !Number.isSafeInteger(event.targetSeatId)) continue
      abilities.push({
        eventType: event.type,
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s mobilize ${amount}`,
        instructions: [{
          type: 'effectProgram',
          program: [{
            op: 'createTokens',
            amount,
            tapped: true,
            attacking: { chosen: true },
            mobilizeToken: true,
            token: {
              name: 'Warrior',
              typeLine: 'Token Creature — Warrior',
              power: 1,
              toughness: 1,
              colors: ['R'],
              keywords: [],
            },
          }],
        }],
      })
    }
  }
  if (card.offspringPaid === true
    && events.some((event) => event.type === 'permanent-entered' && event.cardId === card.id)) {
    abilities.push({
      eventType: 'permanent-entered',
      filterCardId: card.id,
      sourceCardId: card.id,
      sourceCardSnapshot: card,
      controllerSeatId: seatId,
      label: `${card.name}'s offspring`,
      instructions: [{
        type: 'effectProgram',
        program: [
          {
            op: 'createKeywordCopyToken',
            power: '1',
            toughness: '1',
            error: 'Offspring requires a creature-card copy.',
          },
        ],
      }],
    })
    card.offspringPaid = false
  }
  // CW3: Squad's enters trigger (702.157a): a token copy for each time its
  // squad cost was paid.
  if (Number.isSafeInteger(card.squadTriggerCount) && card.squadTriggerCount > 0
    && events.some((event) => event.type === 'permanent-entered' && event.cardId === card.id)) {
    const count = Math.min(20, card.squadTriggerCount)
    delete card.squadTriggerCount
    abilities.push({
      eventType: 'permanent-entered',
      filterCardId: card.id,
      sourceCardId: card.id,
      sourceCardSnapshot: card,
      controllerSeatId: seatId,
      label: `${card.name}'s squad`,
      instructions: [{ type: 'effectProgram', program: [{ op: 'createKeywordCopyToken', count, anyPermanent: true,
        error: 'Squad requires a permanent-card copy.' }] }],
    })
  }
  if (Number.isSafeInteger(card.ravenousXValue)
    && card.ravenousXValue >= 5
    && events.some((event) => event.type === 'permanent-entered' && event.cardId === card.id)) {
    abilities.push({
      eventType: 'permanent-entered',
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s ravenous`,
      instructions: [drawProgram(seatId, 1)],
    })
    delete card.ravenousXValue
  }
  if (hasKeyword('Extort') && events.some((event) =>
    event.type === 'spell-cast' && event.seatId === seatId)) {
    abilities.push({
      eventType: 'spell-cast',
      filterSeatId: seatId,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s extort`,
      instructions: [{ type: 'effectProgram', program: EXTORT_PROGRAM }],
    })
  }
  if (hasKeyword('Graft')) {
    for (const event of events) {
      if (event.type !== 'permanent-entered' || event.cardId === card.id) continue
      const entrant = findBattlefieldCard(seats, event.cardId)
      if (!entrant || !isCreature(entrant.card, deriveCardCharacteristics(
        entrant.card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ))) continue
      abilities.push({
        eventType: 'permanent-entered',
        filterCardId: entrant.card.id,
        sourceCardId: card.id,
        controllerSeatId: seatId,
        label: `${card.name}'s graft`,
        instructions: [{ type: 'effectProgram', targetCardId: entrant.card.id, program: GRAFT_PROGRAM }],
      })
    }
  }
  if (events.some((event) => event.type === 'creature-attacks' && event.cardId === card.id)
    && hasKeywordWithEffects('Mentor')) {
    for (const event of events) {
      if (event.type !== 'creature-attacks' || event.cardId !== card.id) continue
      const source = findBattlefieldCard(seats, card.id)
      const sourcePower = source
        ? deriveCardCharacteristics(source.card, turnState.continuousEffects ?? [], seats, turnState).power
        : null
      if (!Number.isSafeInteger(sourcePower)) continue
      const candidateCardIds = (turnState.attackers ?? []).flatMap((attacker) => {
        if (attacker.cardId === card.id) return []
        const target = findBattlefieldCard(seats, attacker.cardId)
        if (!target || target.seat.id !== seatId) return []
        const power = deriveCardCharacteristics(
          target.card,
          turnState.continuousEffects ?? [],
          seats,
          turnState,
        ).power
        return Number.isSafeInteger(power) && power < sourcePower ? [target.card.id] : []
      })
      if (candidateCardIds.length === 0) continue
      abilities.push({
        eventType: 'creature-attacks',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s mentor`,
        // Put a +1/+1 counter on target attacking creature with lesser power.
        targetKind: 'creature',
        instructions: [{
          type: 'effectProgram',
          label: 'Mentor',
          targetCardId: 'targetCard',
          targets: [{ cardId: 'targetCard', requireCreature: true, requireMentorTarget: true,
            mentorSourceCardId: card.id, sourcePowerAtTrigger: sourcePower }],
          program: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } }, counterType: '+1/+1', amount: 1,
            mentorSourceCardId: card.id }],
        }],
      })
    }
  }
  if (cardHasRule(card, 'convokeCounterTrigger')) {
    for (const event of events) {
      if (event.type !== 'permanent-entered' || event.cardId !== card.id
        || !Array.isArray(event.convokeTappedCardIds) || event.convokeTappedCardIds.length === 0) continue
      const useSnapshots = Array.isArray(event.convokeTappedSnapshots) && event.convokeTappedSnapshots.length > 0
      abilities.push({
        eventType: 'permanent-entered',
        filterCardId: card.id,
        sourceCardId: card.id,
        controllerSeatId: seatId,
        label: `${card.name}'s convoke`,
        instructions: useSnapshots
          ? [{
            type: 'effectProgram',
            program: [{ op: 'addCounters', objects: { convokedThisSpell: true, where: { types: ['Creature'] } }, counterType: '+1/+1', amount: 1 }],
          }]
          : event.convokeTappedCardIds.map((targetCardId) => (addPlusOneCounterProgram({ targetCardId }))),
      })
    }
  }
  appendWardTriggers({
    abilities,
    battlefieldDerived,
    card,
    events,
    hasKeyword,
    seatId,
    seats,
    sourceZone,
    turnState,
  })
}

export function appendWardTriggers({
  abilities,
  battlefieldDerived,
  card,
  events,
  hasKeyword,
  seatId,
  seats,
  sourceZone,
  turnState,
}) {
  // SC5: the printed ward and each ward a static grants trigger separately.
  if (events.some((event) => (event.type === 'spell-cast' || event.type === 'spell-targeted' || event.type === 'ability-targeted')
    && event.targetCardId === card.id && event.seatId !== seatId && typeof event.stackObjectId === 'string')) {
    const wardDerived = battlefieldDerived
    const faceDown = isFaceDownPermanent(card)
    const grantedWardAmounts = wardDerived?.grantedWardAmounts ?? []
    const printedWard = faceDown
      ? ((card.isDisguisedFaceDown === true || card.isCloakedFaceDown === true)
        && wardDerived?.abilitiesRemoved !== true ? 2 : null)
      : (hasKeyword('Ward') ? getKeywordValue(card, 'Ward') : null)
    const wardAmounts = [...(printedWard !== null && printedWard > 0 ? [printedWard] : []), ...grantedWardAmounts]
    const nowhereSuppressesWard = wardAmounts.length > 0
      && sourceZone === undefined
      && wardDerived !== null
      && isCreature(card, wardDerived)
      && hasNowhereToRunEffect(seats, turnState, seatId, true, cardHasRule, hasLostAllAbilities)
    for (const amount of nowhereSuppressesWard ? [] : wardAmounts) {
      for (const event of events) {
        // RV43S: `spell-targeted` is reported for every target of a spell (several targets, modes, changed ones); a `spell-cast`
        // event naming its target counts only without one.
        if (!['spell-cast', 'spell-targeted', 'ability-targeted'].includes(event.type)
          || event.type === 'spell-cast' && events.some((other) => other.type === 'spell-targeted'
            && other.stackObjectId === event.stackObjectId && other.targetCardId === event.targetCardId)
          || event.targetCardId !== card.id
          || event.seatId === seatId
          || typeof event.stackObjectId !== 'string') continue
        const ward = expandKeywordAbility({ kind: 'keyword', keyword: 'Ward', parameters: [String(amount)] },
          card.id, { ...event, controllerSeatId: seatId })
        if (!ward || ward.kind !== 'triggered') continue
        const { kind: _kind, ...trigger } = ward
        abilities.push({
          ...trigger,
          sourceCardId: card.id,
          controllerSeatId: seatId,
          label: faceDown ? "Face-down creature's ward" : `${card.name}'s ward`,
        })
      }
    }
  }
}
