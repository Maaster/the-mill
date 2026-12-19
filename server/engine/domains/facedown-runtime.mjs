import { randomUUID } from 'node:crypto'
import { getCardSpell } from '../../card-rules.mjs'
import { expireCopyLayers } from '../../card-rules/card-copy.mjs'
import { getCounterAmount } from '../../rules-state/rules-counters.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../rules-characteristics.mjs'
import { becomeCopy } from '../ops/become-copy.mjs'

// Face-down helpers, custom face-down forms (Cyberman, Forest land, Magar 3/3 puppet),
// as-turned-face-up programs (Aquamorph Entity, Gift of Doom, Vesuvan Shapeshifter),
// next-entering-as-copy replacement (Mystic Reflection), battlefield-graveyard exile-return
// (Cosmic Intervention), multi-stack retargeting (Boltbender), name-based spell countering
// (Grimoire Thief), creator counter lookup (Gutter Grime), and token-linked exile (Timothar).

export const CUSTOM_FACE_DOWN_FLAGS = Object.freeze([
  'isCybershipCybermanFaceDown',
  'isForestLandFaceDown',
  'isMagarFaceDown',
  'isArtifactCreature55FaceDown',
])

export function clearCustomFaceDownFlags(card) {
  if (!card || typeof card !== 'object') return
  for (const flag of CUSTOM_FACE_DOWN_FLAGS) delete card[flag]
  delete card.magarNotedName
  delete card.magarNotedCardSnapshot
}

export function expireFaceDownCopyLayers(card) {
  expireCopyLayers(card, (until) => until?.untilTurnedFaceDown === true)
}

// Track turned-face-up events already asked so recursive procedures don't re-run them.
const askedTurnedFaceUp = new WeakSet()

// Runs `turnedFaceUpProgram` (or `entryProgram` with `alsoOnTurnFaceUp: true`) when a permanent
// is turned face up, both via special action (Morph/Disguise/Manifest/Cloak) and via `turnFaceUp`.
export function startTurnedFaceUpPrograms(seats, turnState, events, startProcedureFn) {
  if (!Array.isArray(events) || events.length === 0 || typeof startProcedureFn !== 'function') return false
  const turned = events.filter((event) => event?.type === 'permanent-turned-face-up'
    && typeof event.cardId === 'string' && !askedTurnedFaceUp.has(event))
  if (turned.length === 0) return false
  const program = []
  let controllerSeatId
  let sourceCardId
  let label
  for (const event of turned) {
    askedTurnedFaceUp.add(event)
    const found = findBattlefieldCard(seats, event.cardId)
    if (!found) continue
    const spell = getCardSpell(found.card)
    const instructions = (spell?.effect ?? []).filter((instruction) => instruction?.type === 'effectProgram'
      && (instruction.asTurnedFaceUp === true || (instruction.asEnters === true && instruction.alsoOnTurnFaceUp === true)))
    if (instructions.length === 0) continue
    controllerSeatId ??= found.seat.id
    sourceCardId ??= found.card.id
    label ??= instructions[0].label ?? `${found.card.name} turned face up`
    found.card.entryProgramPending = true
    const attachCard = (node) => {
      if (Array.isArray(node)) return node.map(attachCard)
      if (!node || typeof node !== 'object') return node
      const out = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, attachCard(v)]))
      if (out.op === 'recordEntryNumber' && out.card === undefined) out.card = found.card.id
      return out
    }
    for (const instruction of instructions) {
      program.push(...attachCard(structuredClone(instruction.program)))
    }
    program.push({ op: 'mark', mark: 'entryProgramDone', card: found.card.id })
  }
  if (program.length === 0) return false
  startProcedureFn(seats, turnState, {
    kind: 'turnedFaceUpChoice',
    controllerSeatId,
    sourceCardId,
    label,
    program,
  }, events)
  return true
}

// One-shot turn-scoped "The next time one or more creatures or planeswalkers enter this turn,
// they enter as copies of the chosen creature" (Mystic Reflection, CR 614.1c / 707.2).
// Stored under an enumerable Symbol on turnState so `{ ...turnState }` keeps it across steps
// while JSON migration snapshots stay unchanged.
const NEXT_ENTERING_AS_COPY = Symbol.for('mtg.p62fNextEnteringAsCopy')

export function recordNextEnteringAsCopy(turnState, sourceCardId, controllerSeatId, targetCard) {
  if (!turnState || !Object.isExtensible(turnState) || !targetCard) return
  const current = turnState[NEXT_ENTERING_AS_COPY]
  const list = current && current.turnNumber === turnState.turnNumber && Array.isArray(current.entries)
    ? [...current.entries] : []
  list.push({
    sourceCardId,
    controllerSeatId,
    snapshot: structuredClone(targetCard),
  })
  turnState[NEXT_ENTERING_AS_COPY] = { turnNumber: turnState.turnNumber, entries: list.slice(-16) }
}

export function consumeNextEnteringAsCopy(seats, turnState, enteredEvents) {
  const bucket = turnState?.[NEXT_ENTERING_AS_COPY]
  if (!bucket || bucket.turnNumber !== turnState.turnNumber || !Array.isArray(bucket.entries) || bucket.entries.length === 0) {
    return
  }
  if (!Array.isArray(enteredEvents) || enteredEvents.length === 0) return
  const matching = []
  for (const event of enteredEvents) {
    if (event?.type !== 'permanent-entered' || typeof event.cardId !== 'string') continue
    const found = findBattlefieldCard(seats, event.cardId)
    if (!found) continue
    const chars = deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], seats, turnState)
    const tl = chars.typeLine ?? found.card.type_line ?? ''
    if (!/\b(?:Creature|Planeswalker)\b/i.test(tl.split(/\s+[—-]\s+/, 1)[0])) continue
    matching.push(found)
  }
  if (matching.length === 0) return
  // Consume the earliest active replacement for this batch of entering permanents.
  const [entry, ...rest] = bucket.entries
  if (rest.length > 0) turnState[NEXT_ENTERING_AS_COPY] = { turnNumber: turnState.turnNumber, entries: rest }
  else delete turnState[NEXT_ENTERING_AS_COPY]
  const copyEvents = []
  const ctx = {
    seats,
    turnState,
    events: copyEvents,
    bindings: {},
    subject: null,
    stackObject: { controllerSeatId: entry.controllerSeatId, sourceCardId: entry.sourceCardId },
  }
  for (const { card, seat } of matching) {
    // Store snapshot temporarily in bindings and invoke becomeCopy cleanly without mutating original.
    const original = structuredClone(entry.snapshot)
    // Apply copy via becomeCopy using a synthetic battlefield-snapshot helper.
    const origCardId = original.id
    // Temporarily place snapshot into LKI lookup so becomeCopy with anyZone:'lastKnown' copies it cleanly.
    turnState.lastKnownInformation ??= []
    turnState.lastKnownInformation.push({ cardId: origCardId, card: original })
    becomeCopy.execute(ctx, {
      op: 'becomeCopy',
      card: origCardId,
      anyZone: 'lastKnown',
      objects: { card: card.id },
    })
    turnState.lastKnownInformation.pop()
    // Sync event metadata so downstream ETB checks see the copied identity.
    const event = enteredEvents.find((item) => item?.cardId === card.id)
    if (event) {
      event.cardName = card.name
      event.typeLine = card.type_line
    }
  }
}

// Registers a next-end-step return delayed trigger for a nontoken permanent exiled by a
// `battlefieldGraveyardExileReturn` replacement (Cosmic Intervention).
export function registerBattlefieldGraveyardExileReturn(seats, turnState, card, ownerSeatId, sourceCardId) {
  if (!turnState || !card || card.isToken === true) return
  turnState.delayedTriggers ??= []
  if (turnState.delayedTriggers.length >= 200) return
  const cardId = card.id
  turnState.delayedTriggers.push({
    id: randomUUID(),
    controllerSeatId: ownerSeatId,
    sourceCardId: sourceCardId ?? null,
    sourceName: 'Battlefield exile return',
    label: `Return ${card.name ?? 'exiled card'} to the battlefield under its owner's control at the beginning of the next end step.`,
    when: { events: ['turn-end-step-begins'] },
    program: [
      { op: 'returnExiledToBattlefield', cardFrom: 'exiledReturnCard', under: 'owner' },
    ],
    bindings: {
      exiledReturnCard: [{ cardId, seatId: ownerSeatId }],
    },
    createdTurnNumber: turnState.turnNumber ?? 1,
  })
}

// Evaluates counters of `counterType` on the battlefield permanent that created the source token
// (respecting CR 400.7 via `createdByExits`), e.g. Gutter Grime's Ooze token CDA.
export function evaluateCreatorCounters(ctx, counterType) {
  const sourceId = ctx.subject?.card?.id ?? ctx.stackObject?.sourceCardId
  const source = ctx.subject?.card ?? (typeof sourceId === 'string' ? findBattlefieldCard(ctx.seats, sourceId)?.card : null)
  if (!source || typeof source.createdByCardId !== 'string') return 0
  const creator = findBattlefieldCard(ctx.seats, source.createdByCardId)?.card
  if (!creator) return 0
  if (Number.isSafeInteger(source.createdByExits) && (creator.battlefieldExits ?? 0) !== source.createdByExits) return 0
  return getCounterAmount(creator, counterType)
}
