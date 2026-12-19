import { hasReadAheadGrantForSagas } from '../engine/domains/combat-statics.mjs'
import { getGrantedFabricateBonus } from '../engine/domains/trigger-and-counter-statics.mjs'
import { hasCurrentKeyword, keywordInstances } from '../engine/keyword-counters.mjs'
import { giftInstruction } from '../engine/spell-cast-helpers.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getKeywordValue,
  hasLostAllAbilities,
  isCreature,
} from '../rules-characteristics.mjs'
import { drawProgram, returnPermanentProgram, sacrificeProgram, searchLibraryProgram } from '../engine/common-programs.mjs'
import {
  cardHasRule,
  extractChampionSubtype,
  extractFinalSagaChapter,
  extractGiftDefinition,
  extractPartnerWithName,
  getCardKeywordAbilityCount,
  getCardRuleDefinition,
  getCardSpell,
  getCaseRule,
  hasPrintedKeyword,
  keywordEntryAmount,
} from './surfaces.mjs'
import {
  backupProgram,
  castFromExileProgram,
  championProgram,
  exploitProgram,
  fabricateProgram,
  hauntInstruction,
  hideawayProgram,
  provokeInstruction,
  recoverProgram,
  solveCaseProgram,
  soulshiftProgram,
} from './trigger-programs.mjs'

function caseConditionIsMet(condition, seat, seats, turnState) {
  if (!condition || !seat) return false
  if (condition.type === 'controlPermanents') {
    const count = seat.battlefieldCards.filter((permanent) => {
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      if (condition.permanentType === 'artifact') return /\bArtifact\b/i.test(characteristics.typeLine)
      if (condition.permanentType === 'creature') return isCreature(permanent, characteristics)
      if (condition.permanentType === 'land') return /\bLand\b/i.test(characteristics.typeLine)
      if (condition.permanentType === 'legendary') return /\bLegendary\b/i.test(characteristics.typeLine)
      if (condition.permanentType === 'saga') return /\bSaga\b/i.test(characteristics.typeLine)
      return false
    }).length
    return Number.isSafeInteger(condition.count) && condition.count > 0 && count >= condition.count
  }
  if (condition.type === 'creatureTotalPower') {
    const totalPower = seat.battlefieldCards.reduce((total, permanent) => {
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      return isCreature(permanent, characteristics) && Number.isSafeInteger(characteristics.power)
        ? total + characteristics.power
        : total
    }, 0)
    return Number.isSafeInteger(condition.atLeast) && totalPower >= condition.atLeast
  }
  if (condition.type === 'graveyardCreatureCount') {
    const count = (seat.graveyardCards ?? []).filter((card) => /\bCreature\b/i.test(card.type_line ?? '')).length
    return Number.isSafeInteger(condition.count) && count >= condition.count
  }
  return false
}

export function collectLifecycleKeywordTriggers({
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
}, abilities) {
  if (sourceZone !== 'graveyard'
    && events.some((event) => event.type === 'creature-attacks' && event.cardId === card.id
      && Number.isSafeInteger(event.targetSeatId ?? event.defenderSeatId))
    && (hasPrintedKeyword(card, 'Provoke')
      || (sourceZone === undefined && hasCurrentKeyword(card, 'Provoke', seats, turnState)))) {
    for (const event of events) {
      // RV42: the defending player of an attack on a planeswalker or battle too (508.5); each instance triggers (702.39b).
      const defendingSeatId = event.targetSeatId ?? event.defenderSeatId
      if (event.type !== 'creature-attacks' || event.cardId !== card.id
        || !Number.isSafeInteger(defendingSeatId)) continue
      const instances = sourceZone === undefined ? Math.max(1, keywordInstances(card, 'Provoke', seats, turnState).length) : 1
      for (let index = 0; index < instances; index += 1) abilities.push({
        eventType: 'creature-attacks',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s Provoke`,
        // You may have target creature defending player controls untap and
        // block it if able.
        targetKind: 'creature',
        optionalTarget: true,
        instructions: [provokeInstruction(card.id, defendingSeatId, true)],
      })
    }
  }
  if (sourceZone !== 'graveyard'
    && events.some((event) => event.type === 'permanent-entered' && event.cardId === card.id)) {
    if (sourceZone === undefined && hasCurrentKeyword(card, 'Living weapon', seats, turnState)) {
      const derivedForLW = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState ?? {})
      const grantedCount = (derivedForLW.grantedKeywordInstances?.['living weapon'] ?? []).length
      const instances = grantedCount > 0 ? grantedCount : (hasPrintedKeyword(card, 'Living weapon') ? 0 : 1)
      for (let lwIndex = 0; lwIndex < instances; lwIndex += 1) {
        abilities.push({
          eventType: 'permanent-entered',
          filterCardId: card.id,
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          label: `${card.name}'s Living weapon`,
          instructions: [{
            type: 'effectProgram',
            label: 'Living weapon',
            program: [
              {
                op: 'createTokens',
                amount: 1,
                bind: 'livingWeaponGerm',
                token: {
                  name: 'Phyrexian Germ',
                  typeLine: 'Token Creature — Phyrexian Germ',
                  power: 0,
                  toughness: 0,
                  colors: ['B'],
                  keywords: [],
                },
              },
              { op: 'attach', equipment: { source: true }, to: { binding: 'livingWeaponGerm' } },
            ],
          }],
        })
      }
    }
    if (hasPrintedKeyword(card, 'Champion')) {
      // KT5: or the object of an imported definition's Champion (a creature, a subtype, two subtypes).
      const imported = getCardRuleDefinition(card)?.champion
      const subtype = imported ?? extractChampionSubtype(card)
      if (subtype) {
        abilities.push({
          eventType: 'permanent-entered',
          filterCardId: card.id,
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          label: `${card.name}'s Champion`,
          instructions: [{ type: 'effectProgram', program: championProgram(card.id, subtype) }],
        })
      }
    }
    if (hasPrintedKeyword(card, 'Hideaway')) {
      const matchedAmounts = [...String(card.oracle_text ?? '').matchAll(/\bhideaway\s+(\d+)\b/gi)]
        .map((match) => Number.parseInt(match[1], 10))
        .filter((value) => Number.isSafeInteger(value) && value > 0)
      const hideawayAmounts = matchedAmounts.length > 0
        ? matchedAmounts
        : [getKeywordValue(card, 'Hideaway')].filter((value) => Number.isSafeInteger(value) && value > 0)
      for (const amount of hideawayAmounts) {
        abilities.push({
          eventType: 'permanent-entered',
          filterCardId: card.id,
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          label: `${card.name}'s Hideaway`,
          instructions: [{ type: 'effectProgram', program: hideawayProgram(amount) }],
        })
      }
    }
  }
  if (sourceZone !== 'graveyard' && hasPrintedKeyword(card, 'Double team')
    && card.doubleTeamed !== true) {
    for (const event of events) {
      if (event.type !== 'creature-attacks' || event.cardId !== card.id
        || !Number.isSafeInteger(event.targetSeatId)) continue
      abilities.push({
        eventType: 'creature-attacks',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s Double team`,
        instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'doubleTeamed', card: card.id,
            data: { defendingSeatId: event.targetSeatId } }] }],
      })
    }
  }
  if (card.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'job select')
    && events.some((event) => event.type === 'permanent-entered' && event.cardId === card.id)
    && /\bEquipment\b/i.test(card.type_line ?? '')) {
    abilities.push({
      eventType: 'permanent-entered',
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s Job Select`,
      instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'jobSelectHeroCreated', card: card.id }] }],
    })
  }
  const enteredThisBatch = events.some((event) => event.type === 'permanent-entered' && event.cardId === card.id)
  if (enteredThisBatch) {
    const partnerWithName = extractPartnerWithName(card)
    if (partnerWithName) {
      abilities.push({
        eventType: 'permanent-entered',
        filterCardId: card.id,
        sourceCardId: card.id,
        controllerSeatId: seatId,
        label: `${card.name}'s Partner with ${partnerWithName}`,
        // PW1: 702.124j, "target player may put <name> into their hand from
        // their library, then shuffle": the target player chooses, searches their
        // own library, and shuffles either way.
        targetKind: 'player',
        instructions: [{
          ...searchLibraryProgram({
            seatId,
            searchKind: 'name',
            searchValue: partnerWithName,
            searchLabel: partnerWithName,
            keyword: 'Partner with',
          }),
          targets: [{ seatId: 'targetSeat' }],
          targetSeatId: 'targetSeat',
          program: [{
            do: 'may',
            chooser: { seat: { slot: 'targetSeatId' } },
            prompt: `Put ${partnerWithName.slice(0, 80)} into your hand from your library?`.slice(0, 120),
            then: [{ op: 'searchLibrary', fromInstruction: true, player: { seat: { slot: 'targetSeatId' } } }],
            else: [{ op: 'shuffle', players: { seat: { slot: 'targetSeatId' } } }],
          }],
        }],
      })
    }
  }
  if (card.giftPromised === true
    && Number.isSafeInteger(card.giftTargetSeatId)
    && events.some((event) => event.type === 'permanent-entered' && event.cardId === card.id)) {
    const gift = extractGiftDefinition(card)
    if (gift?.timing === 'enters') {
      card.giftPromisedForEntry = true
      abilities.push({
        eventType: 'permanent-entered',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s Gift`,
        instructions: [giftInstruction(gift.kind, card.giftTargetSeatId, gift.tokenName, gift.tapped)],
      })
    }
    delete card.giftPromised
    delete card.giftTargetSeatId
  }
  const sagaEvent = events.find((event) =>
    ((event.type === 'permanent-entered' || event.type === 'saga-chapter')
      && event.cardId === card.id))
  const sagaFinalChapter = definition?.sagaFinalChapter ?? extractFinalSagaChapter(card)
  if (sagaEvent && /\bSaga\b/i.test(card.type_line ?? '')
    && Number.isSafeInteger(sagaEvent.chapterNumber) && sagaEvent.chapterNumber > 0) {
    // Every chapter the number of lore counters reached triggers (714.2b): more than one when several were put on it at once. A Saga
    // with read ahead triggers only the chapter it starts with (702.155b).
    const sagaHasReadAhead = getCardSpell(card)?.readAhead === true
      || hasReadAheadGrantForSagas(seats, turnState, seatId, cardHasRule, hasLostAllAbilities)
    const first = sagaEvent.firstChapter
      ?? (sagaEvent.type === 'permanent-entered' && !sagaHasReadAhead ? 1 : sagaEvent.chapterNumber)
    const last = Math.max(first, Math.min(sagaEvent.chapterNumber, sagaFinalChapter ?? sagaEvent.chapterNumber))
    for (let chapter = first; chapter <= last; chapter += 1) {
      const chapterDefinition = definition?.sagaChapters?.find((entry) => entry.chapter === chapter)
      const instructions = Array.isArray(chapterDefinition?.instructions)
        ? structuredClone(chapterDefinition.instructions)
        : []
      // SG1: an imported Saga is sacrificed as a state-based action (714.4,
      // rules-state), not by its last chapter.
      if (chapter === sagaFinalChapter && chapterDefinition?.deferFinalSacrifice !== true
        && chapterDefinition?.stateBasedSacrifice !== true) {
        instructions.push(sacrificeProgram({ targetCardId: card.id }))
      }
      if (instructions.length > 0 || chapterDefinition?.modes?.length > 0) {
        abilities.push({
          eventType: sagaEvent.type,
          filterCardId: card.id,
          sourceCardId: card.id,
          controllerSeatId: seatId,
          label: `${card.name} chapter ${chapter}`,
          // SG1: a targeted chapter. The label names the chapter (rules-state 714.4 reads it).
          ...(chapterDefinition?.targetKind ? { targetKind: chapterDefinition.targetKind } : {}),
          ...(chapterDefinition?.modes ? { modes: structuredClone(chapterDefinition.modes) } : {}),
          ...(chapterDefinition?.modesAtRandom ? { modesAtRandom: structuredClone(chapterDefinition.modesAtRandom) } : {}),
          instructions,
        })
        // P6.5A (Historian's Boon): emit saga-final-chapter-triggered when the final chapter ability triggers.
        if (chapter === sagaFinalChapter && !events.some((e) => e?.type === 'saga-final-chapter-triggered' && e.cardId === card.id)) {
          events.push({ type: 'saga-final-chapter-triggered', seatId, cardId: card.id, cardName: card.name })
        }
      }
    }
  }
  if (events.some((event) => event.type === 'warp-expires' && event.cardId === card.id)
    && card.warpExileTurnNumber === turnState.turnNumber) {
    abilities.push({
      eventType: 'warp-expires',
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s Warp`,
      instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'warpedPermanentExiled', card: card.id }] }],
    })
  }
  if (events.some((event) => event.type === 'case-check' && event.cardId === card.id)
    && card.isCaseSolved !== true) {
    const caseRule = getCaseRule(card)
    const controller = seats.find((item) => item.id === seatId)
    if (caseRule && caseConditionIsMet(caseRule.condition, controller, seats, turnState)) {
      abilities.push({
        eventType: 'case-check',
        filterCardId: card.id,
        sourceCardId: card.id,
        controllerSeatId: seatId,
        label: `${card.name}'s solved ability`,
        instructions: [{ type: 'effectProgram',
          program: solveCaseProgram(card.id, Array.isArray(caseRule.solvedProgram) ? caseRule.solvedProgram : []) }],
      })
    }
  }
  if (card.isCaseSolved === true && Array.isArray(definition?.caseRule?.solvedAbilities)) {
    const solvedAbilities = definition.caseRule.solvedAbilities
    for (const event of events) {
      if (event.type !== 'permanent-entered' || event.seatId !== seatId) continue
      const entered = findBattlefieldCard(seats, event.cardId)
      const characteristics = entered
        ? deriveCardCharacteristics(entered.card, turnState.continuousEffects ?? [], seats, turnState)
        : null
      if (!entered || !isCreature(entered.card, characteristics)) continue
      abilities.push(...solvedAbilities.map((ability) => ({
        ...ability,
        sourceCardId: card.id,
        controllerSeatId: seatId,
        filterCardId: event.cardId,
      })))
    }
  }
  if (events.some((event) => event.type === 'storied-end-step' && event.seatId === seatId)
    && card.keywords?.some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'storied')) {
    const seat = seats.find((item) => item.id === seatId)
    const count = seat?.battlefieldCards.filter((permanent) => {
      const characteristics = deriveCardCharacteristics(permanent, turnState.continuousEffects ?? [], seats, turnState)
      return /\bArtifact\b|\bLegendary\b/i.test(characteristics.typeLine)
        || /\bSaga\b/i.test(characteristics.typeLine)
    }).length ?? 0
    if (seat && !seat.hasEnduringStory && count >= 3 && !storiedTriggerSeatIds.has(seatId)) {
      storiedTriggerSeatIds.add(seatId)
      abilities.push({
        eventType: 'storied-end-step',
        sourceCardId: card.id,
        controllerSeatId: seatId,
        label: `${card.name}'s Storied`,
        instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'enduringStory', player: { seat: seatId } }] }],
      })
    }
  }
  if (sourceZone === 'graveyard' && getCardSpell(card)?.castOptions.recover) {
    abilities.push({
      eventType: 'creature-died',
      filterOwnerSeatId: zoneSeatId,
      sourceZone,
      sourceCardId: card.id,
      sourceCardSnapshot: card,
      controllerSeatId: zoneSeatId,
      label: `${card.name}'s recover`,
      instructions: [{ type: 'effectProgram', program: recoverProgram(card) }],
    })
  }
  if (sourceZone === 'graveyard' && deathEvent?.cardId === card.id
    && !ownAbilitiesLost && hasPrintedKeyword(card, 'Soulshift')) {
    const amount = getKeywordValue(card, 'Soulshift')
    if (amount !== null) {
      for (let index = 0; index < getCardKeywordAbilityCount(card, 'Soulshift'); index += 1) {
        abilities.push({
          eventType: 'creature-died',
          filterCardId: card.id,
          sourceZone,
          sourceCardId: card.id,
          sourceCardSnapshot: card,
          controllerSeatId: seatId,
          label: `${card.name}'s Soulshift`,
          instructions: [{ type: 'effectProgram', program: soulshiftProgram(amount) }],
        })
      }
    }
  }
  let cachedHauntTriggerDef
  const getHauntTriggerDef = () => {
    if (cachedHauntTriggerDef === undefined) {
      cachedHauntTriggerDef = getCardSpell(card)?.hauntTrigger ?? definition?.hauntTrigger ?? null
    }
    return cachedHauntTriggerDef
  }
  if (deathEvent?.cardId === card.id && !ownAbilitiesLost && hasPrintedKeyword(card, 'Haunt')) {
    const hauntTriggerDef = getHauntTriggerDef()
    if (hauntTriggerDef) {
      abilities.push({
        eventType: 'creature-died',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s Haunt`,
        targetKind: 'creature',
        instructions: [{
          type: 'effectProgram',
          label: `Exile ${card.name} haunting target creature.`,
          targets: [{ cardId: 'targetCard', requireCreature: true }],
          targetCardId: 'targetCard',
          program: [{ op: 'exileHauntingTarget', cardId: card.id, targetCardId: { slot: 'targetCardId' } }],
        }],
      })
    } else {
      abilities.push({
        eventType: 'creature-died',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s Haunt`,
        instructions: [hauntInstruction(card.id)],
      })
    }
  }
  const hauntSpellEvent = sourceZone === 'graveyard'
    ? events.find((ev) => ev.type === 'haunt-spell-resolved' && ev.cardId === card.id)
    : null
  if (hauntSpellEvent && getHauntTriggerDef()) {
    abilities.push({
      eventType: 'haunt-spell-resolved',
      sourceZone: 'graveyard',
      triggerFromGraveyard: true,
      filterCardId: card.id,
      sourceCardId: card.id,
      sourceCardSnapshot: card,
      controllerSeatId: hauntSpellEvent.seatId ?? seatId,
      label: `${card.name}'s Haunt`,
      targetKind: 'creature',
      instructions: [{
        type: 'effectProgram',
        label: `Exile ${card.name} haunting target creature.`,
        targets: [{ cardId: 'targetCard', requireCreature: true }],
        targetCardId: 'targetCard',
        program: [{ op: 'exileHauntingTarget', cardId: card.id, targetCardId: { slot: 'targetCardId' } }],
      }],
    })
  }
  if (hauntEvent && getHauntTriggerDef()) {
    const ht = structuredClone(getHauntTriggerDef())
    abilities.push({
      ...ht,
      eventType: hauntEvent.type,
      sourceZone: 'exile',
      triggerFromExile: true,
      filterCardId: hauntEvent.cardId,
      sourceCardId: card.id,
      sourceCardSnapshot: card,
      controllerSeatId: card.hauntControllerSeatId ?? seatId,
      label: ht.label ?? `${card.name}'s Haunt`,
    })
  } else if (hauntEvent && Array.isArray(definition?.hauntInstructions)
    && definition.hauntInstructions.every(isValidRuleInstruction)) {
    abilities.push({
      eventType: 'creature-died',
      filterCardId: hauntEvent.cardId,
      sourceCardId: card.id,
      sourceCardSnapshot: card,
      controllerSeatId: seatId,
      label: `${card.name}'s Haunt`,
      instructions: structuredClone(definition.hauntInstructions),
    })
  }
  const alaundoEvent = sourceZone === 'exile' && Number.isSafeInteger(card.alaundoCastTriggerControllerSeatId)
    ? events.find((ev) => ev.type === 'alaundo-last-counter-removed' && ev.cardId === card.id)
    : null
  if (alaundoEvent && (card.timeCounters ?? 0) === 0) {
    abilities.push({
      eventType: 'alaundo-last-counter-removed',
      sourceZone: 'exile',
      triggerFromExile: true,
      filterCardId: card.id,
      sourceCardId: card.id,
      sourceCardSnapshot: card,
      controllerSeatId: card.alaundoCastTriggerControllerSeatId,
      label: `${card.name}: cast from exile without paying its mana cost`,
      instructions: [{ type: 'effectProgram', program: [{ do: 'if', condition: { cardIn: { card: card.id, zone: 'exile' } }, then: [
        { do: 'chooseObjects', chooser: 'you', prompt: 'The exiled card.',
          from: { cards: { zones: [{ zone: 'exile', where: { cardIds: [card.id] } }] } }, min: 0, max: 1, all: true,
          bind: 'exiledCard' },
        { do: 'offerCast', chooser: 'you',
          prompt: 'You may cast this card without paying its mana cost. If you cast a creature spell this way, it gains haste until end of turn.',
          cardsFrom: 'exiledCard', cast: { free: true, haste: true }, bind: 'castSpells' },
      ] }] }],
    })
  }
  if (reboundEvent && card.reboundDue === true) {
    abilities.push({
      eventType: 'rebound-upkeep-begins',
      filterCardId: card.id,
      sourceCardId: card.id,
      sourceCardSnapshot: card,
      controllerSeatId: card.reboundControllerSeatId ?? seatId,
      label: `${card.name}'s rebound`,
      instructions: [{ type: 'effectProgram', program: castFromExileProgram(card.id, 'reboundEnded',
          'You may cast this card from exile without paying its mana cost.', { free: true }) }],
    })
  }
  if (suspendEvent && card.suspendInExile === true
    && card.suspendControllerSeatId === suspendEvent.seatId) {
    if (suspendEvent.type === 'suspend-upkeep-begins' && card.timeCounters > 0) {
      abilities.push({
        eventType: 'suspend-upkeep-begins',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: card.suspendControllerSeatId,
        label: `${card.name}'s suspend`,
        instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'suspendCounterRemoved', card: card.id }] }],
      })
    } else if (suspendEvent.type === 'suspend-last-counter-removed' && card.timeCounters === 0) {
      abilities.push({
        eventType: 'suspend-last-counter-removed',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: card.suspendControllerSeatId,
        label: `${card.name}'s suspend`,
        instructions: [{ type: 'effectProgram', program: castFromExileProgram(card.id, 'suspendEnded',
          'You may cast the suspended card without paying its mana cost.', { free: true, haste: true }) }],
      })
    }
  }
  if (enteredThisBatch) {
    const backupAmount = getCardSpell(card)?.permanent.backup
    if (Number.isSafeInteger(backupAmount) && backupAmount > 0) {
      abilities.push({
        eventType: 'permanent-entered',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s backup`,
        isBackupAbility: true,
        // Put N +1/+1 counters on target creature. If that's another
        // creature, it gains this creature's keywords until end of turn.
        targetKind: 'creature',
        instructions: [backupProgram(backupAmount, (card.keywords ?? []).filter((keyword) =>
          typeof keyword === 'string' && keyword.toLocaleLowerCase('en') !== 'backup'))],
      })
    }
  }
  if (Number.isSafeInteger(card.blitzSacrificeTurnNumber)
    && card.blitzSacrificeTurnNumber === turnState.turnNumber
    && events.some((event) => event.type === 'end-step-begins' && event.cardId === card.id)) {
    abilities.push({
      eventType: 'end-step-begins',
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s blitz`,
      instructions: [sacrificeProgram({ targetCardId: card.id })],
    })
  }
  if (Number.isSafeInteger(card.encoreTokenTurnNumber)
    && card.encoreTokenTurnNumber === turnState.turnNumber
    && events.some((event) => event.type === 'end-step-begins' && event.cardId === card.id)) {
    abilities.push({
      eventType: 'end-step-begins',
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s encore`,
      instructions: [sacrificeProgram({ targetCardId: card.id })],
    })
  }
  if (Number.isSafeInteger(card.dashReturnTurnNumber)
    && card.dashReturnTurnNumber === turnState.turnNumber
    && events.some((event) => event.type === 'end-step-begins' && event.cardId === card.id)) {
    abilities.push({
      eventType: 'end-step-begins',
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s dash`,
      instructions: [returnPermanentProgram(card.id)],
    })
  }
  if (card.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'decayed')
    && events.some((event) => event.type === 'decayed-end-of-combat' && event.cardId === card.id)) {
    abilities.push({
      eventType: 'decayed-end-of-combat',
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s decayed`,
      instructions: [sacrificeProgram({ targetCardId: card.id })],
    })
  }
  if (deathEvent?.blitzDeathDraw === true) {
    abilities.push({
      eventType: 'creature-died',
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s blitz`,
      instructions: [drawProgram(seatId, 1)],
    })
  }
  if (Number.isSafeInteger(graveyardExitEvent?.diesExileAndGainLife) && graveyardExitEvent.diesExileAndGainLife > 0) {
    const amount = graveyardExitEvent.diesExileAndGainLife
    abilities.push({
      eventType: graveyardExitEvent.type,
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s exile and gain ${amount} life`,
      instructions: [{
        type: 'effectProgram',
        label: `Exile ${card.name} and you gain ${amount} life.`,
        program: [
          { op: 'exileGraveyardCard', card: card.id },
          { op: 'gainLife', players: 'you', amount },
        ],
      }],
    })
  }
  if (card.evokePaid === true) {
    for (const event of events) {
      if (event.type !== 'permanent-entered' || event.cardId !== card.id) continue
      abilities.push({
        eventType: 'permanent-entered',
        filterCardId: card.id,
        sourceCardId: card.id,
        controllerSeatId: seatId,
        label: `${card.name}'s evoke`,
        instructions: [sacrificeProgram({ targetCardId: card.id })],
      })
    }
  }
  if (events.some((event) => event.type === 'permanent-entered' && event.cardId === card.id)) {
    // Fabricate N: the definition's, or the catalog keyword's (KV1), plus Cayth granted fabricate 1 (P6.5A).
    const ownFabricate = definition?.fabricate || keywordEntryAmount(card, 'Fabricate')
    const grantedFabricateCount = getGrantedFabricateBonus(seats, turnState, card, seatId, {
      cardHasRule,
      hasLostAllAbilities,
      deriveCharacteristics: deriveCardCharacteristics,
    })
    if (ownFabricate) {
      abilities.push({
        eventType: 'permanent-entered',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s fabricate`,
        instructions: [{ type: 'effectProgram', program: fabricateProgram(ownFabricate, card.id) }],
      })
    }
    for (let fi = 0; fi < grantedFabricateCount; fi += 1) {
      abilities.push({
        eventType: 'permanent-entered',
        filterCardId: card.id,
        sourceCardId: card.id,
        sourceCardSnapshot: card,
        controllerSeatId: seatId,
        label: `${card.name}'s fabricate 1`,
        instructions: [{ type: 'effectProgram', program: fabricateProgram(1, card.id) }],
      })
    }
    const hasAuthoredExploitTrigger = (definition?.triggeredAbilities ?? []).some((ability) =>
      (ability.event?.type ?? ability.eventType) === 'permanent-entered'
      && (ability.effect ?? ability.instructions ?? []).some((inst) => inst?.label === 'Exploit'
        || Array.isArray(inst?.program) && inst.program.some((step) => step?.do === 'chooseObjects' && step.bind === 'exploited')))
    const hasExploit = !hasAuthoredExploitTrigger && (cardHasRule(card, 'exploit')
      || deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState).keywords.some((k) => k.toLowerCase() === 'exploit'))
    if (hasExploit) {
      abilities.push({
        eventType: 'permanent-entered',
        filterCardId: card.id,
        sourceCardId: card.id,
        controllerSeatId: seatId,
        label: `${card.name}'s exploit`,
        instructions: [{ type: 'effectProgram',
          program: exploitProgram(Array.isArray(definition?.exploitProgram) ? definition.exploitProgram : []) }],
      })
    }
  }
  const printedModular = definition?.modular
    ?? getCardSpell(card)?.permanent.modular
    ?? getKeywordValue(card, 'Modular')
  const hasPrintedModular = Boolean(printedModular
    || (card.keywords ?? []).some((k) => typeof k === 'string' && k.toLocaleLowerCase('en') === 'modular'))
  const derivedForModular = (deathEvent?.plusOneCounters > 0 && !ownAbilitiesLost)
    ? deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState)
    : null
  const grantedModularInstances = Array.isArray(derivedForModular?.grantedModularInstances)
    ? derivedForModular.grantedModularInstances.length : 0
  const modularCount = (hasPrintedModular ? 1 : 0) + grantedModularInstances
  if (modularCount > 0 && !ownAbilitiesLost && deathEvent?.plusOneCounters > 0) {
    for (let mIdx = 0; mIdx < modularCount; mIdx += 1) {
      abilities.push({
        eventType: 'creature-died',
        filterCardId: card.id,
        sourceCardId: card.id,
        controllerSeatId: seatId,
        label: `${card.name}'s modular`,
        // You may put its +1/+1 counters on target artifact creature.
        targetKind: 'creature',
        instructions: [{
          type: 'effectProgram',
          label: 'Modular',
          targetCardId: 'targetCard',
          targets: [{ cardId: 'targetCard', requireArtifactCreature: true, excludeSourceCard: true }],
          program: [{ do: 'may', chooser: 'you',
            prompt: `You may put ${deathEvent.plusOneCounters} +1/+1 counter${deathEvent.plusOneCounters === 1 ? '' : 's'} on the target artifact creature.`,
            yesLabel: 'Put the counters', noLabel: 'Decline',
            then: [{ op: 'addCounters', objects: { card: { slot: 'targetCardId' } }, counterType: '+1/+1',
              amount: deathEvent.plusOneCounters }] }],
        }],
      })
    }
  }
  if (definition?.tributeNotPaidInstructions?.length
    && events.some((event) => event.type === 'tribute-not-paid' && event.cardId === card.id)) {
    abilities.push({
      eventType: 'tribute-not-paid',
      filterCardId: card.id,
      sourceCardId: card.id,
      controllerSeatId: seatId,
      label: `${card.name}'s tribute`,
      instructions: structuredClone(definition.tributeNotPaidInstructions)
        .map((instruction) => ({
          ...instruction,
          ...(instruction.effect?.targetCardId === 'sourceCard'
            ? { effect: { ...instruction.effect, targetCardId: card.id } }
            : {}),
        })),
    })
  }
}
