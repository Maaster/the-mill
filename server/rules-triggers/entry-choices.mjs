// Entry choices ("as this enters, choose ...", copy-on-entry, Riot, Devour,
// read-ahead Sagas, unattached Auras, land entry choices, and inline loop
// entry choices).
// Tier 0 module — imports no sibling under server/rules-triggers/.
// Keeps startEntryChoices and startEntryCopyChoices together (mutually recursive).

import { registerTestResetHook } from '../util/test-reset-registry.mjs'
import { getDevourSpec, grantedRiotCount } from '../engine/domains/combat-runtime.mjs'
import { hasReadAheadGrantForSagas } from '../engine/domains/combat-statics.mjs'
import { landCopyChoiceSteps, landEntrySteps, markLandEntryAsked } from '../engine/land-entries.mjs'
import { setInlineEntryChoiceBuilder } from '../engine/interpreter.mjs'
import { canAuraEnchantPlayer, playerEnchantKind } from '../engine/auras.mjs'
import { startProcedure } from '../engine/index.mjs'
import { entryChoiceRecordSteps, renamedEntryChoiceSteps } from '../engine/player-and-venture-rules.mjs'
import { notYetEntered } from '../engine/damage-history.mjs'
import { canAuraEnchantCreature } from '../rules-permanents.mjs'
import { findBattlefieldCard, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { awaitsEntryCopyChoice, recordEntryCopyChoice } from '../rules-state.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { cardHasRule, getCardRuleDefinition, getCardSpell } from '../card-rules.mjs'

const askedEntries = new WeakSet()
const deferredEntries = new WeakMap()

// DF1: "You may have it enter as a copy of ..." on a permanent that entered
// without being cast (707.9, 614.1c). Its entry event is held back while the
// choice is asked and happens afterwards (the `heldEntryReleased` mark), so
// every enter trigger and its other entry choices see the copy. One player's
// entries at a time; the others wait. Returns true when it took the entries over.
function buildCopyChoiceSteps(seats, turnState, found, event, bindPrefix) {
  if (awaitsEntryCopyChoice(found.card)) {
    const choice = (getCardSpell(found.card)?.effect ?? []).find((instruction) => instruction?.type === 'effectProgram'
      && instruction.entersAsCopyChoice === true && Array.isArray(instruction.program))
    if (choice) {
      const steps = JSON.parse(JSON.stringify(choice.program).replaceAll('{source}', JSON.stringify(found.card.name).slice(1, -1))
        .replaceAll('"copied"', `"${bindPrefix}copied"`).replaceAll('"resolvingSpellEntersAsCopy"', '"enteredPermanentBecomesCopy"'))
      const withEntering = (step) => {
        if (step?.op === 'mark' && step.mark === 'enteredPermanentBecomesCopy') step.data = { ...(step.data ?? {}), enteringCardId: found.card.id }
        // RV45: the permanent that is entering isn't on the battlefield yet as its copy is chosen (614.12).
        if (step?.do === 'chooseObjects' && step.from && step.from.cards === undefined) step.from = { ...step.from, excludeCard: [found.card.id, ...event.enteredWith ?? []] }
        for (const nested of [step?.then, step?.else]) if (Array.isArray(nested)) nested.forEach(withEntering)
      }
      steps.forEach(withEntering)
      return steps
    }
  }
  return landCopyChoiceSteps(seats, turnState, found, event, `${bindPrefix}landcopy`)
}

function apnapSeatRank(seats, turnState) {
  const active = seats.filter((s) => s && !s.isEliminated)
  if (active.length === 0) return new Map()
  const ordered = turnState?.turnOrderReversed === true ? [...active].reverse() : active
  const startIdx = ordered.findIndex((s) => s.id === turnState?.activeSeatId)
  const rotated = startIdx >= 0 ? [...ordered.slice(startIdx), ...ordered.slice(0, startIdx)] : ordered
  return new Map(rotated.map((s, idx) => [s.id, idx]))
}

function startEntryCopyChoices(seats, turnState, events, entered) {
  const rank = apnapSeatRank(seats, turnState)
  const candidateEntries = []
  for (const event of entered) {
    if (event.copyChoiceAsked === true) continue
    const found = findBattlefieldCard(seats, event.cardId)
    const enteredWith = notYetEntered(entered, event)
    // Not part of the event for others: it is only read while the entries' choices are asked.
    if (enteredWith.length > 0) Object.defineProperty(event, 'enteredWith', { value: enteredWith, enumerable: false, configurable: true })
    if (!found || found.card.isMorphedFaceDown === true || found.card.isManifestedFaceDown === true
      || found.card.isDisguisedFaceDown === true || found.card.isCloakedFaceDown === true) continue
    if (hasLostAllAbilities(found.card, seats, turnState)) {
      recordEntryCopyChoice(found.card)
      continue
    }
    const steps = buildCopyChoiceSteps(seats, turnState, found, event, `entry${candidateEntries.length}`)
    if (!steps) continue
    candidateEntries.push({ event, card: found.card, seatId: found.seat.id, steps })
  }
  if (candidateEntries.length === 0) return false
  let controllerSeatId = candidateEntries[0].seatId
  for (const c of candidateEntries) {
    if ((rank.get(c.seatId) ?? 99) < (rank.get(controllerSeatId) ?? 99)) controllerSeatId = c.seatId
  }
  const held = candidateEntries.filter((c) => c.seatId === controllerSeatId)
  for (const event of entered) askedEntries.add(event)
  const heldEvents = new Set(held.map(({ event }) => event))
  for (let index = events.length - 1; index >= 0; index -= 1) if (heldEvents.has(events[index])) events.splice(index, 1)
  deferredEntries.set(turnState, entered.filter((event) => !heldEvents.has(event)).slice(-50))
  const program = held.flatMap(({ event, steps }) => [
    ...steps,
    { op: 'mark', mark: 'heldEntryReleased', data: { event: { ...structuredClone(event), ...(event.enteredWith ? { enteredWith: event.enteredWith } : {}) } } },
  ])
  const result = startProcedure(seats, turnState, { kind: 'entryChoice', controllerSeatId, ...(held.length === 1 ? { sourceCardId: held[0].card.id } : {}), label: held[0].card.name, program }, events)
  if (result.status === 'error') events.push(...held.map(({ event }) => ({ ...event, copyChoiceAsked: true })))
  if (result.status !== 'waiting') startEntryChoices(seats, turnState, events)
  return true
}

// T2-B2: inline entry choices inside repeat loops (Primal Surge, Eureka) so Clone / Vesuva / Echoing Deeps / land entry choices
// are asked immediately when each permanent enters rather than deferred until after the whole loop.
let inlineEntrySeq = 0

function resetInlineEntrySeqForTests() {
  inlineEntrySeq = 0
}

registerTestResetHook(resetInlineEntrySeqForTests)

export function initInlineEntryChoiceBuilder() {
  setInlineEntryChoiceBuilder((seats, turnState, allEvents, newEvents) => {
    const frames = []
    const entered = newEvents.filter((event) => event?.type === 'permanent-entered' && event.wasCast !== true && event.copyChoiceAsked !== true)
    for (const event of entered) {
      const found = findBattlefieldCard(seats, event.cardId)
      if (!found || found.card.isMorphedFaceDown === true || found.card.isManifestedFaceDown === true
        || found.card.isDisguisedFaceDown === true || found.card.isCloakedFaceDown === true) continue
      const enteredWith = notYetEntered(entered, event)
      if (enteredWith.length > 0) Object.defineProperty(event, 'enteredWith', { value: enteredWith, enumerable: false, configurable: true })
      const prefix = `loopE${++inlineEntrySeq}`
      const copySteps = buildCopyChoiceSteps(seats, turnState, found, event, prefix)
      if (copySteps) {
        askedEntries.add(event)
        const idx = allEvents.indexOf(event)
        if (idx !== -1) allEvents.splice(idx, 1)
        frames.push({
          controllerSeatId: found.seat.id,
          steps: [
            ...copySteps,
            { op: 'mark', mark: 'heldEntryReleased', data: { event: { ...structuredClone(event), ...(event.enteredWith ? { enteredWith: event.enteredWith } : {}) } } },
          ],
        })
        continue
      }
      const landSteps = landEntrySteps(seats, turnState, found, event, `${prefix}land`)
      if (landSteps.length > 0) {
        markLandEntryAsked(event)
        frames.push({ controllerSeatId: found.seat.id, steps: landSteps })
      }
    }
    return frames
  })
}

// RV42: the steps of an as-enters program for a permanent already on the battlefield: its bindings get names of their own,
// its counters go on that permanent, and the permanent itself isn't among the objects it chooses from.
export function entryProgramSteps(steps, cardId, prefix, enteredWith = [], sourceName = '', coEnteringFromHandIds = []) {
  const names = new Set()
  const collect = (value) => {
    if (Array.isArray(value)) value.forEach(collect)
    else if (value && typeof value === 'object') for (const [key, entry] of Object.entries(value)) { if (key === 'bind' && typeof entry === 'string') names.add(entry); else collect(entry) }
  }
  collect(steps)
  const rewrite = (value) => {
    if (typeof value === 'string') {
      const filled = sourceName && value.includes('{source}') ? value.replaceAll('{source}', sourceName) : value
      return names.has(filled) ? prefix + filled : filled
    }
    if (Array.isArray(value)) return value.map(rewrite)
    if (!value || typeof value !== 'object') return value
    const next = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key,
      ['op', 'do', 'mark', 'counterType', 'field', 'value', 'label', 'prompt'].includes(key) && typeof entry === 'string'
        ? (sourceName && entry.includes('{source}') ? sourceName && entry.replaceAll('{source}', sourceName) : entry)
        : rewrite(entry)]))
    if (next.op === 'addEntryCounters') return { op: 'addCounters', objects: { card: cardId }, counterType: '+1/+1', amount: next.amount }
    // B22: a number recorded as it enters goes on that permanent.
    if (next.op === 'recordEntryNumber') return { ...next, card: cardId }
    // T2-B2: a choice recorded by an entryProgram goes on that permanent.
    if (next.op === 'recordEntryChoice') return { ...next, card: cardId }
    // P6.2B: an emblem linked to the entering permanent (Tibalt, Cosmic Impostor) links to that permanent.
    if (next.op === 'grantEmblemExilePlay') return { ...next, card: cardId }
    // P6.3E: non-cast entryProgram ops targeting the entering permanent.
    if (next.op === 'setEnterController' || next.op === 'addEntryCounterChoice'
      || next.op === 'p64dChooseColorFromList' || next.op === 'p64dChooseCraftSharedCardType' || next.op === 'p64dTransformAttachPlayer') {
      return { ...next, card: cardId }
    }
    if (next.op === 'mark' && next.mark === 'handCardRevealed' && coEnteringFromHandIds.length > 0) {
      return { ...next, data: { ...(next.data ?? {}), coEnteringCardIds: coEnteringFromHandIds } }
    }
    if (next.do === 'chooseObjects' && next.from && next.from.cards === undefined) next.from = { ...next.from, excludeCard: [cardId, ...enteredWith] }
    if (next.do === 'chooseObjects' && Array.isArray(next.from?.cards?.zones) && coEnteringFromHandIds.length > 0
      && next.from.cards.zones.some((z) => z?.zone === 'hand')) {
      const extraZones = next.from.cards.zones
        .filter((z) => z?.zone === 'hand')
        .map((z) => ({
          zone: 'battlefield',
          where: { ...(z.where ?? {}), cardIds: coEnteringFromHandIds },
          ...(z.label !== undefined ? { label: z.label } : {}),
          ...(z.labelSuffix !== undefined ? { labelSuffix: z.labelSuffix } : {}),
        }))
      next.from = { ...next.from, cards: { ...next.from.cards, zones: [...next.from.cards.zones, ...extraZones] } }
    }
    return next
  }
  return rewrite(steps)
}

// The final chapter of a Saga with read ahead, or null (702.155a).
function readAheadFinalChapterOf(card, seats = null, turnState = null, seatId = null) {
  if (!/\bSaga\b/i.test(card?.type_line ?? '')) return null
  const spell = getCardSpell(card)
  if (spell?.readAhead === true && Number.isSafeInteger(spell.readAheadFinalChapter)) return spell.readAheadFinalChapter
  if (seats && turnState && Number.isSafeInteger(seatId) && hasReadAheadGrantForSagas(seats, turnState, seatId, cardHasRule, hasLostAllAbilities)) {
    return getCardRuleDefinition(card)?.sagaFinalChapter ?? 3
  }
  return null
}

// DF2: "As this enters, choose ..." of a permanent that wasn't cast (returned
// from a graveyard, blinked, put onto the battlefield): asked as it is seen to
// have entered, before its triggers' targets. A cast permanent spell asks as it
// resolves. Entering as a copy isn't covered (it would already have to be one).
export function startEntryChoices(seats, turnState, events) {
  // P6.4D (Curse of Leeches): "As this permanent transforms into Curse of Leeches, attach it to a player."
  for (const event of events) {
    if (event.type !== 'permanent-transformed' || askedEntries.has(event)) continue
    const found = findBattlefieldCard(seats, event.cardId)
    if (!found || found.card.isTransformed === true) continue
    const curseSpell = getCardSpell(found.card)
    if (curseSpell?.traits?.transformAttachToPlayer !== true && curseSpell?.permanent?.transformAttachToPlayer !== true) continue
    askedEntries.add(event)
    startProcedure(seats, turnState, {
      kind: 'entryChoice',
      controllerSeatId: found.seat.id,
      sourceCardId: found.card.id,
      label: found.card.name,
      program: [{ op: 'p64dTransformAttachPlayer', card: found.card.id }],
    }, events)
  }
  // PRE44: a Saga with read ahead that entered without being cast: its controller chooses the chapter it starts with (702.155a), so the
  // entry itself triggers no chapter; the choice does (`readAheadChosen`).
  for (const event of events) {
    if (event.type !== 'permanent-entered' || event.wasCast === true || event.chapterNumber === undefined || askedEntries.has(event)) continue
    const entered = findBattlefieldCard(seats, event.cardId)
    if (entered && readAheadFinalChapterOf(entered.card, seats, turnState, entered.seat.id) !== null) delete event.chapterNumber
  }
  // DF3: an entry seen while another choice is open waits for it.
  const entered = [...deferredEntries.get(turnState) ?? [],
    ...events.filter((event) => event.type === 'permanent-entered' && event.wasCast !== true && !askedEntries.has(event))]
  // RV44 (303.4f): a spell that entered as a copy of an Aura (its controller chooses the host now; 303.4g: with none it goes to the graveyard).
  // P6.3B (614.12 / 702.136): a cast permanent granted Riot by a static on the battlefield also gets its Riot choice(s).
  for (const event of events) {
    if (event.type !== 'permanent-entered' || event.wasCast !== true || askedEntries.has(event)) continue
    const foundCast = findBattlefieldCard(seats, event.cardId)
    const copy = foundCast?.card
    if (copy?.entersAsAuraCopy === true) {
      delete copy.entersAsAuraCopy
      event.enteredAsAuraCopy = true
      if (typeof copy.attachedToCardId !== 'string' && !Number.isSafeInteger(copy.attachedToSeatId)) {
        entered.push(event)
        continue
      }
    }
    if (foundCast && grantedRiotCount(seats, turnState, foundCast.card, foundCast.seat) > 0) {
      entered.push(event)
    }
  }
  if (entered.length === 0) return
  if (turnState.pendingKeywordChoice || turnState.pendingProcedure) {
    for (const event of entered) askedEntries.add(event)
    deferredEntries.set(turnState, entered.slice(-50))
    return
  }
  deferredEntries.delete(turnState)
  if (startEntryCopyChoices(seats, turnState, events, entered)) return
  const rank = apnapSeatRank(seats, turnState)
  const sortedEntered = [...entered].sort((a, b) => {
    const sa = findBattlefieldCard(seats, a.cardId)?.seat.id ?? a.seatId ?? 0
    const sb = findBattlefieldCard(seats, b.cardId)?.seat.id ?? b.seatId ?? 0
    return (rank.get(sa) ?? 99) - (rank.get(sb) ?? 99)
  })
  const program = []
  let controllerSeatId
  let label
  for (const event of sortedEntered) {
    askedEntries.add(event)
    const found = findBattlefieldCard(seats, event.cardId)
    const selfLostAbilities = found ? hasLostAllAbilities(found.card, seats, turnState) : false
    // RV42: "As this creature enters, <a program>" (`asEnters`) is for a token too (a copy of the card).
    const entryPrograms = found && !selfLostAbilities ? (getCardSpell(found.card)?.effect ?? []).filter((instruction) => instruction?.type === 'effectProgram' && instruction.asEnters === true) : []
    if (selfLostAbilities && found?.card?.entryProgramPending === true) found.card.entryProgramPending = false
    if (!found || found.card.isMorphedFaceDown === true || found.card.isManifestedFaceDown === true
      || found.card.isDisguisedFaceDown === true || found.card.isCloakedFaceDown === true) continue
    // RV43: for a token too (a token copy's choice is its own, 614.12 with 707.2; createCopyToken drops the original's).
    const choices = selfLostAbilities ? [] : (getCardSpell(found.card)?.effect ?? []).filter((instruction) => instruction?.type === 'effectProgram'
      && instruction.entersAsCopyChoice !== true && instruction.asEnters !== true && entryChoiceRecordSteps(instruction.program).some((step) => step.op === 'recordEntryChoice'
        // A choice recorded for this object already (it never left the battlefield) stands.
        && (found.card.battlefieldExits > 0 || found.card[step.field] === undefined)))
    // DF3: Riot of a creature that wasn't cast (702.136a), plus P6.3B granted Riot instances (702.136b / 614.12).
    const printedRiot = !selfLostAbilities && event.wasCast !== true && getCardSpell(found.card)?.permanent?.riot === true ? 1 : 0
    const rawRiotCount = printedRiot + (selfLostAbilities ? 0 : grantedRiotCount(seats, turnState, found.card, found.seat))
    const canReceiveRiotCounter = rawRiotCount > 0
      && replacedCounterAmount(seats, turnState, found.seat, found.card, '+1/+1', 1).amount > 0
    if (rawRiotCount > 0 && !canReceiveRiotCounter) {
      // CR 702.136a & CR 101.2 / 608.2d: when +1/+1 counters can't be put on the permanent (e.g. Solemnity),
      // it cannot enter with the counter and automatically gains haste.
      found.card.riotHasteUntilTurnEnd = true
    }
    const riotCount = canReceiveRiotCounter ? rawRiotCount : 0
    // P6.3B: Devour on a token or non-cast entering permanent (702.82a).
    const nonCastDevour = !selfLostAbilities && event.wasCast !== true ? getDevourSpec(found.card) : null
    // AP1: an Aura with "Enchant player" that entered without being cast (or entered as a copy of a player-enchanting Aura)
    // and isn't attached: its controller chooses a player it can enchant (303.4f);
    // with none, the state-based actions put it into its owner's graveyard.
    const playerAura = (event.wasCast !== true || event.enteredAsAuraCopy === true)
      && playerEnchantKind(found.card) !== null
      && !Number.isSafeInteger(found.card.attachedToSeatId)
      && typeof found.card.attachedToCardId !== 'string'
    const enchantablePlayers = playerAura ? seats.filter((seat) =>
      canAuraEnchantPlayer(seats, turnState, found.card, seat.id, found.seat.id)).map((seat) => seat.id) : []
    if (playerAura && enchantablePlayers.length === 0) found.card.invalidAuraAttachment = true
    // P6.5E / CR 303.4f: non-cast unattached graveyard-enchanting Aura (Animate Dead, Dance of the Dead, Spellweaver Volute).
    const gyAuraFilter = !playerAura && found.card.becameAura !== true
      && /\bAura\b/i.test((found.card.type_line ?? '').split('//', 1)[0])
      && typeof found.card.attachedToGraveyardCardId !== 'string'
      && typeof found.card.attachedToCardId !== 'string'
      && !Number.isSafeInteger(found.card.attachedToSeatId)
      ? getCardSpell(found.card)?.permanent?.enchantGraveyardCard
      : null
    const gyAuraTypes = gyAuraFilter
      ? (Array.isArray(gyAuraFilter.types) && gyAuraFilter.types.length > 0 ? gyAuraFilter.types : ['Creature', 'Instant'])
      : null
    const gyHosts = gyAuraTypes
      ? seats.flatMap((s) => s.graveyardCards ?? [])
        .filter((gyCard) => gyCard.isToken !== true
          && gyAuraTypes.some((t) => new RegExp(`\\b${t}\\b`, 'i').test((gyCard.type_line ?? '').split('//', 1)[0])))
        .map((gyCard) => gyCard.id)
      : []
    if (gyAuraFilter && gyHosts.length === 0) found.card.invalidAuraAttachment = true
    // RV42: another Aura that entered without being cast and isn't attached: its controller chooses what it enchants (303.4f).
    const unattachedAura = /\bAura\b/i.test((found.card.type_line ?? '').split('//', 1)[0]) && !playerAura && !gyAuraFilter && found.card.becameAura !== true
      && !/\bEnchant [^\n]*\bgraveyard\b/i.test(found.card.oracle_text ?? '')
      && typeof found.card.attachedToCardId !== 'string' && !Number.isSafeInteger(found.card.attachedToSeatId)
    const hosts = unattachedAura ? seats.flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({ card, seat })))
      .filter((target) => target.card.id !== found.card.id && !(event.enteredWith ?? []).includes(target.card.id)
        && canAuraEnchantCreature(found.card, target, found.seat.id, seats, turnState)).map(({ card }) => card.id) : []
    if (unattachedAura && hosts.length === 0) found.card.invalidAuraAttachment = true
    const finalChapter = event.wasCast !== true ? readAheadFinalChapterOf(found.card, seats, turnState, found.seat.id) : null
    // RV45: what the controller of a land that wasn't played decides as it enters (engine/land-entries.mjs).
    const landSteps = event.wasCast !== true ? landEntrySteps(seats, turnState, found, event, `entry${program.length}land`) : []
    const effectiveChoices = event.wasCast !== true ? choices : []
    const effectiveEntryPrograms = event.wasCast !== true ? entryPrograms : []
    if (landSteps.length === 0 && effectiveChoices.length === 0 && effectiveEntryPrograms.length === 0 && riotCount === 0 && !nonCastDevour && enchantablePlayers.length === 0 && gyHosts.length === 0 && hosts.length === 0 && finalChapter === null) continue
    if (controllerSeatId !== undefined && controllerSeatId !== found.seat.id) {
      deferredEntries.set(turnState, [...deferredEntries.get(turnState) ?? [], event])
      continue
    }
    controllerSeatId = found.seat.id
    program.push(...landSteps)
    if (nonCastDevour) {
      const bind = `entry${program.length}devour`
      program.push(
        { do: 'chooseObjects', chooser: 'you', from: { ...nonCastDevour.filter, controller: 'you', another: true, canBeSacrificed: true, ...(event.enteredWith ? { excludeCard: event.enteredWith } : {}) },
          min: 0, max: 100, bind, prompt: `${found.card.name}: Devour ${nonCastDevour.x ? 'X' : nonCastDevour.amount} — sacrifice any number of permanents.`.slice(0, 200) },
        { op: 'mark', mark: 'devourOnEntry', card: found.card.id, cardsFrom: bind },
      )
    }
    for (let r = 0; r < riotCount; r += 1) {
      const bind = `entry${program.length}riot`
      program.push({ do: 'chooseOption', chooser: 'you', bind, prompt: `${found.card.name}: choose a +1/+1 counter or haste.`.slice(0, 200),
        from: { values: [{ value: 'counter', label: 'A +1/+1 counter' }, { value: 'haste', label: 'Haste' }] } },
      { do: 'if', condition: { chosen: bind, value: 'counter' },
        then: [{ op: 'mark', mark: 'riotChosen', card: found.card.id, data: { choice: 'counter' } }],
        else: [{ op: 'mark', mark: 'riotChosen', card: found.card.id, data: { choice: 'haste' } }] })
    }
    if (finalChapter !== null) {
      const bind = `entry${program.length}chapter`
      const chapters = Array.from({ length: finalChapter }, (_, index) => index + 1)
      program.push({ do: 'chooseOption', chooser: 'you', bind, prompt: `${found.card.name}: choose a chapter to start with.`.slice(0, 200),
        from: { values: chapters.map((chapter) => ({ value: String(chapter), label: `Chapter ${chapter}` })) } },
      ...chapters.map((chapter) => ({ do: 'if', condition: { chosen: bind, value: String(chapter) },
        then: [{ op: 'mark', mark: 'readAheadChosen', card: found.card.id, data: { chapter } }] })))
    }
    if (enchantablePlayers.length > 0) {
      const bind = `entry${program.length}player`
      program.push({ do: 'choosePlayer', chooser: 'you', bind, prompt: `Choose a player for ${found.card.name} to enchant.`.slice(0, 200),
        from: { set: 'all', where: { seats: enchantablePlayers } } },
      { op: 'attachToPlayer', aura: { card: found.card.id }, player: { binding: bind } })
    }
    if (gyHosts.length > 0) {
      const bind = `entry${program.length}gyhost`
      program.push(
        { do: 'chooseObjects', chooser: 'you', min: 1, max: 1, bind,
          prompt: `Choose a card in a graveyard for ${found.card.name} to enchant.`.slice(0, 200),
          from: { cards: { zones: [{ zone: 'graveyard', where: { types: gyAuraTypes } }] } } },
        { op: 'mark', mark: 'graveyardAuraAttached', card: found.card.id, cardsFrom: bind },
      )
    }
    if (hosts.length > 0) {
      const bind = `entry${program.length}host`
      program.push({ do: 'chooseObjects', chooser: 'you', min: 1, max: 1, bind, prompt: `Choose what ${found.card.name} enchants.`.slice(0, 200),
        from: { enchantableByCard: found.card.id, ...(event.enteredWith ? { excludeCard: event.enteredWith } : {}) } },
      { op: 'attach', equipment: { card: found.card.id }, to: { binding: bind } })
    }
    label ??= found.card.name
    const fromHand = (ev) => ev.sourceZone === 'hand' || ev.enteredFromZone === 'hand' || ev[Symbol.for('mtg.enteredFromZone')] === 'hand'
    const coEnteringFromHandIds = fromHand(event)
      ? entered
        .filter((other) => fromHand(other) && typeof other.cardId === 'string' && other.cardId !== found.card.id)
        .map((other) => other.cardId)
      : []
    for (const entryProgram of effectiveEntryPrograms) {
      program.push(...entryProgramSteps(entryProgram.program, found.card.id, `entry${program.length}`, event.enteredWith, found.card.name, coEnteringFromHandIds))
    }
    for (const [index, choice] of effectiveChoices.entries()) {
      const steps = JSON.parse(JSON.stringify(choice.program).replaceAll('{source}', JSON.stringify(found.card.name).slice(1, -1)))
      const rename = `entry${program.length}x${index}`
      // A13: renamed at every depth (each player's choice is a forEach over the players).
      program.push(...renamedEntryChoiceSteps(steps, rename, found.card.id))
    }
  }
  if (program.length === 0) {
    for (const event of entered) {
      const card = findBattlefieldCard(seats, event.cardId)?.card
      if (card?.entryProgramPending === true) delete card.entryProgramPending
    }
    return
  }
  // RV43: what "as this enters" does is done: the state-based actions look at it again (awaitsEntryProgram).
  for (const event of entered) {
    const card = findBattlefieldCard(seats, event.cardId)?.card
    if (card?.entryProgramPending === true) program.push({ op: 'mark', mark: 'entryProgramDone', card: card.id })
  }
  startProcedure(seats, turnState, { kind: 'entryChoice', controllerSeatId, ...(entered.length === 1 ? { sourceCardId: entered[0].cardId } : {}), label, program }, events)
}
