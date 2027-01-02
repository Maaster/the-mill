import { findBattlefieldCard } from '../rules-characteristics.mjs'

// B24: exile and graveyard keyword pieces.
//
// Collect evidence N (701.59): exile cards with total mana value N or greater
// from your graveyard. As a cost it is the T8 cost part
// `{ exileFromGraveyard: { anyNumber: true, totalAtLeast: { stat: 'manaValue', amount } } }`;
// as an effect it is the `collectEvidence` op (ops/exile.mjs). Both report one
// `evidence-collected` event for the player ("whenever you collect evidence",
// trigger family `youCollectEvidence`).

export const isCollectEvidencePart = (part) => part?.exileFromGraveyard?.anyNumber === true
  && part.exileFromGraveyard.totalAtLeast?.stat === 'manaValue'

// The `evidence-collected` events of paid cost parts: `parts` are the cost parts,
// `paid` what payCostParts returned for them (one entry per part, in order).
export function evidenceCollectedEvents(parts, paid, seatId) {
  const evidenceParts = (parts ?? []).filter((part) => part && typeof part === 'object' && Object.keys(part)[0] === 'exileFromGraveyard')
  const paidParts = (paid ?? []).filter((entry) => entry?.kind === 'exileFromGraveyard')
  const events = []
  evidenceParts.forEach((part, index) => {
    if (!isCollectEvidencePart(part)) return
    const cards = paidParts[index]?.cards ?? []
    if (!cards.length) return
    events.push({ type: 'evidence-collected', seatId, amount: part.exileFromGraveyard.totalAtLeast.amount,
      cardIds: cards.map((card) => card.id).filter((id) => typeof id === 'string') })
  })
  return events
}

// Two costs the same card may be cast (plotted) for: a printed keyword's and a granted one's. The one that can be paid, or the
// smaller one when both or neither can (RV44).
const costTotal = (cost) => Object.values(cost ?? {}).reduce((sum, amount) => sum + (Number.isSafeInteger(amount) ? amount : 0), 0)
export function preferredCost(costs, isPayable) {
  const payable = costs.filter((entry) => isPayable(entry.manaCost))
  return (payable.length > 0 ? payable : costs).reduce((best, entry) => (best && costTotal(entry.manaCost) >= costTotal(best.manaCost) ? best : entry), null)
}

// The escape costs of a card in its owner's graveyard as [{ manaCost, exileCount, granted? }]: its own, one an effect gave it until
// end of turn, and one a permanent grants (`staticGrant`: its mana cost and three other cards; RV44).
export function escapeCostOptions(seats, turnState, card, definition, staticGrant) {
  const options = []
  if (definition?.castOptions?.escape) options.push({ manaCost: definition.castOptions.escape, exileCount: definition.castOptions.escapeExileCount })
  if (definition?.cost?.noMana === true) return options
  const effectCount = effectEscapeGrantExileCount(seats, turnState, card)
  for (const exileCount of [...(effectCount !== null ? [effectCount] : []), ...(staticGrant ? [3] : [])]) {
    options.push({ manaCost: { ...(definition?.cost?.mana ?? { generic: 0 }) }, exileCount, granted: true })
  }
  return options
}

// A card that leaves exile, cast or moved, is a new object (400.7): its counters and everything that was about the exiled card end (its link,
// the suspend, foretold and warp state, being face down and who may look at it, the permission to play it).
const EXILE_FIELDS = ['exiledWithCardId', 'exiledWithLink', 'counters', 'timeCounters', 'suspendInExile', 'suspendControllerSeatId', 'suspendReadyToCast',
  'suspendAmount', 'suspendGrantedInExile', 'isForetoldFaceDown', 'foretoldTurnNumber', 'foretoldBySeatId', 'foretoldCostReduction',
  'warpReadyTurnNumber', 'faceDown', 'isHideawayFaceDown', 'hideawaySourceCardId', 'hideawaySourceExits', 'exileViewerSeatId', 'exileViewerFollowsSource',
  'landImpulsePermission', 'airbendCastPermission', 'grantedExileActivatedAbilities',
  'returnFromExileAtNextEndStep', 'returnFromExileControllerSeatId', 'returnFromExileWith',
  'returnFromExileTapped', 'returnFromExilePlusOneCounters', 'returnFromExileGen']
export function clearExileState(card) {
  for (const field of EXILE_FIELDS) delete card[field]
}

// The total mana value of cards (a card's `cmc`).
export const totalManaValue = (cards) => cards.reduce((sum, card) => sum + (Number.isSafeInteger(card?.cmc) ? card.cmc : 0), 0)

// "Its foretell cost is its mana cost reduced by {N}": the spell's mana cost with N less generic mana (a cost reduction only
// reduces the generic part, 601.2f).
export function foretoldReducedCost(definition, reduction) {
  const mana = { ...(definition?.cost?.mana ?? definition?.manaCost ?? { generic: 0 }) }
  mana.generic = Math.max(0, (mana.generic ?? 0) - reduction)
  return mana
}

// "Plotting cards from your hand costs {2} less", "Foretelling cards from your hand costs {1} less and can be done on any
// player's turn": the player's special action statics for `action` (card-rules getPlayerStatics `specialActionCosts`).
export const specialActionStatics = (statics, action) => (statics?.specialActionCosts ?? []).filter((entry) => entry?.action === action)
export function reducedSpecialActionCost(cost, entries) {
  const reduction = entries.reduce((sum, entry) => sum + (Number.isSafeInteger(entry.generic) ? entry.generic : 0), 0)
  if (reduction <= 0) return cost
  return { ...cost, generic: Math.max(0, (cost?.generic ?? 0) - reduction) }
}

// "Target card in your graveyard gains escape until end of turn. The escape cost is equal to its mana cost plus exile N other
// cards from your graveyard" (`grantEscape`): the N of the card's grant this turn while it is in its owner's graveyard, or null.
export function effectEscapeGrantExileCount(seats, turnState, card) {
  const grant = card?.graveyardEscapeGrant
  if (!grant || grant.grantedAtTurnNumber !== turnState?.turnNumber) return null
  const owner = (seats ?? []).find((seat) => (seat.graveyardCards ?? []).some((entry) => entry.id === card.id))
  return owner && Number.isSafeInteger(grant.exileCount) ? grant.exileCount : null
}

// "Exile that spell instead of putting it into your graveyard as it resolves. If you do, it becomes plotted" / "... with a dream
// counter on it": the note `exileSpellAsResolves` (ops/exile.mjs) left on the spell, applied as rules-spell-zones exiles its card.
export function applyExileAsResolves(card, note, ownerSeatId, turnState) {
  if (!note || typeof note !== 'object') return
  if (note.plotted === true) {
    card.landImpulsePermission = { controllerSeatId: ownerSeatId, sourceCardId: card.id, kind: 'castNonland', duration: 'game', free: true,
      plotted: true, grantedAtTurnNumber: turnState?.turnNumber ?? 0 }
  }
  if (typeof note.counter === 'string') {
    const delta = Number.isSafeInteger(note.amount) && note.amount > 0 ? note.amount : 1
    card.counters = { ...(card.counters ?? {}), [note.counter]: (Number(card.counters?.[note.counter]) || 0) + delta }
  }
  if (Number.isSafeInteger(note.suspendTimeCounters) && note.suspendTimeCounters > 0) {
    putTimeCountersOnExiledCard(card, ownerSeatId, note.suspendTimeCounters, { gainsSuspend: true })
  }
}

// "Each nonland card in your hand without foretell has foretell. Its foretell cost is its mana cost reduced by {2}": the player's
// grant for this card (a nonland card without its own foretell), as { costReduction }, or null.
export function handForetellGrant(statics, card) {
  const grants = statics?.handForetellGrants ?? []
  if (!grants.length || /\bLand\b/i.test(String(card?.type_line ?? '').split('//', 1)[0])) return null
  if ((card?.keywords ?? []).some((keyword) => typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'foretell')) return null
  return { costReduction: Math.max(...grants.map((grant) => grant.costReduction ?? 0)) }
}

// The mana cost of the whole card, or null without one: a split card outside the stack has both halves' costs combined (709.4b).
// `halves` are the costs of its spells (schema form).
export function wholeCardManaCost(halves) {
  const costs = halves.filter((cost) => cost && cost.noMana !== true).map((cost) => cost.mana ?? { generic: 0 })
  return costs.length === 0 ? null : costs.reduce((sum, cost) => {
    for (const [key, value] of Object.entries(cost)) sum[key] = Array.isArray(value) ? [...(sum[key] ?? []), ...value] : Number.isSafeInteger(value) ? (sum[key] ?? 0) + value : value
    return sum
  }, {})
}

// "You may plot nonland cards from the top of your library": the top card of the player's library when it is that card and nonland.
export function plotLibraryTopCard(statics, seat, cardId) {
  if (statics?.plotFromLibraryTop !== true) return null
  const top = seat?.mainDeck?.at(-1)
  return top && top.id === cardId && !/\bLand\b/i.test(String(top.type_line ?? '').split('//', 1)[0]) ? top : null
}


// --- Merged from delayed-returns.mjs ---
// RV46S: "Exile any number of target creatures you control. Return those cards to the battlefield at the beginning of the next end
// step" is one delayed trigger that returns every card at the same time (603.7, engine/entry-batch.mjs).

// The queued trigger that returns `card`, or null when it was added to the one that returns the others of the same spell or ability.
export function delayedExileReturn(pending, card, trigger, returnStep) {
  const batch = card.returnFromExileWith
  delete card.returnFromExileWith
  const fields = JSON.stringify({ ...returnStep, card: undefined })
  const same = batch === undefined ? undefined : pending.find((entry) => RETURNS.get(entry)?.batch === batch
    && RETURNS.get(entry).fields === fields && entry.controllerSeatId === trigger.controllerSeatId)
  if (!same) {
    const queued = { ...trigger, instructions: [{ type: 'effectProgram', program: [returnStep] }] }
    RETURNS.set(queued, { batch, fields, cardIds: [card.id] })
    return queued
  }
  const { cardIds } = RETURNS.get(same)
  cardIds.push(card.id)
  const { card: _card, ...step } = returnStep
  same.label = 'Delayed return'
  same.instructions = [{ type: 'effectProgram', program: [
    { do: 'forEach', cardIds: [...cardIds], bind: 'returnedCard', body: [{ ...step, cardFrom: 'returnedCard' }] }] }]
  return null
}
const RETURNS = new WeakMap()


// --- Merged from exile-links.mjs ---
// RV43: "exiled with <this>" is about the object that exiled the card, not a later object of the same card (400.7, 607.2a): Fear of
// Abduction's exile ability that resolves after a blink belongs to the object that left. `exiledWithCardId` names the card;
// `exiledWithLink` adds which object it was (how often the card had left the battlefield), where the resolving ability knows it.
// Without a link, or for an object that isn't known, the card id alone decides. No imports.

const exitsOf = (stackObject) => stackObject?.cardSnapshot?.id === stackObject?.sourceCardId
  && Number.isSafeInteger(stackObject?.cardSnapshot?.battlefieldExits ?? 0) ? stackObject?.cardSnapshot?.battlefieldExits ?? 0 : undefined

export function noteExileLink(card, stackObject) {
  const exits = stackObject?.kind === 'spell' ? undefined : exitsOf(stackObject)
  if (exits === undefined || card.exiledWithCardId !== stackObject.sourceCardId) delete card.exiledWithLink
  else card.exiledWithLink = { cardId: card.exiledWithCardId, exits }
}

// `card` is exiled with the source of the resolving ability (or with another card, `sourceCardId`).
export function linkExiledCard(card, stackObject, sourceCardId = stackObject.sourceCardId) {
  card.exiledWithCardId = sourceCardId
  noteExileLink(card, stackObject)
}

// Whether `card` was exiled by another object of `source`, the permanent it is linked to by card id.
export const isExiledWithEarlierObject = (card, sourceCardId, sourceExits) => card.exiledWithLink?.cardId === sourceCardId
  && card.exiledWithLink.exits !== (sourceExits ?? 0)

// Whether `card` was exiled with the object whose ability is resolving (its source).
export function isExiledWithObject(card, stackObject, sourceCardId = stackObject?.sourceCardId) {
  if (typeof sourceCardId !== 'string' || card?.exiledWithCardId !== sourceCardId) return false
  if (card.exiledWithLink?.cardId !== sourceCardId || sourceCardId !== stackObject?.sourceCardId || stackObject?.kind === 'spell') return true
  const exits = exitsOf(stackObject)
  return exits === undefined || exits === card.exiledWithLink.exits
}


// --- Merged from exile-play-groups.mjs ---
// B14A: "you may play one of those cards" for cards exiled with a play
// permission (Unlucky Witness, Flameskull, Fire Lord Ozai). Every card of the
// group carries the same `oneAmongGroup` on its `landImpulsePermission`;
// playing or casting one of them ends the permissions of the others, whatever
// turn it happens in (the per-turn `maxCasts` count ends with the turn, while
// "until your next end step" or "until the end of your next turn" outlives it).
// No imports: rules-casting.mjs and rules-mana.mjs read it.

// The group of the permissions one resolving ability grants.
export function oneAmongPlayGroup(ctx) {
  return `${ctx.stackObject?.id ?? ctx.stackObject?.sourceCardId ?? ''}:${ctx.turnState?.turnNumber ?? 0}:oneAmong`
}

// After a card was played or cast with `permission`: the other cards of its
// group lose their permission.
export function endOneAmongPlayGroup(seats, permission) {
  const group = permission?.oneAmongGroup
  if (typeof group !== 'string' || !Array.isArray(seats)) return
  const nextRemaining = Number.isSafeInteger(permission?.remainingPlays) ? permission.remainingPlays - 1 : 0
  for (const seat of seats) {
    for (const card of seat.exileCards ?? []) {
      if (card.landImpulsePermission?.oneAmongGroup !== group) continue
      if (nextRemaining > 0) {
        card.landImpulsePermission.remainingPlays = nextRemaining
      } else {
        delete card.landImpulsePermission
      }
    }
  }
}

// Snapshot-safe WeakMap metadata for exile event origins and exiled card provenance (zero imports).
const EXILE_EVENT_ORIGIN = new WeakMap()
const EXILED_CARD_META = new WeakMap()

export function noteExileEventOrigin(event, from) {
  if (event && typeof event === 'object' && typeof from === 'string') EXILE_EVENT_ORIGIN.set(event, from)
  return event
}
export function getExileEventOrigin(event) {
  return event?.from ?? EXILE_EVENT_ORIGIN.get(event)
}
export function noteExiledCardMeta(card, meta) {
  if (card && typeof card === 'object' && meta) EXILED_CARD_META.set(card, { ...(EXILED_CARD_META.get(card) ?? {}), ...meta })
}
export function getExiledCardMeta(card) {
  return card ? (EXILED_CARD_META.get(card) ?? null) : null
}


// --- Merged from exile-viewers.mjs ---
// RV44S: who may look at a card exiled face down (406.3): nobody, unless an effect or rule allows it; a player who was allowed to look may
// keep looking while the card stays exiled, also when the source left or changed its controller. The effect that exiles the card notes the
// player on it (`exileViewerSeatId`); "you may look at cards exiled with <this>" is also for the source's controller now
// (`exileViewerFollowsSource`). Whoever may play the card, foretold it (702.143e) or controls the hideaway permanent (702.75a) may look too.

// `mayLook` of an exiling step: 'you' (`seatId`), or 'sourceController' for the static ability.
export const MAY_LOOK = ['you', 'sourceController']
export function noteExileViewer(card, seatId, mayLook = 'you') {
  if (!Number.isSafeInteger(seatId)) return
  card.exileViewerSeatId = seatId
  if (mayLook === 'sourceController') card.exileViewerFollowsSource = true
}

export const isFaceDownInExile = (card) => Boolean(
  card && (
    card.isForetoldFaceDown === true
    || card.isHideawayFaceDown === true
    || card.faceDown === true
    || card.exiledFaceDown === true
    || card.isFlipped === true
  ),
)

// The seats of the players who may look at a face-down card in exile.
export function exiledCardViewerSeatIds(seats, card) {
  if (card.isForetoldFaceDown === true && Number.isSafeInteger(card.foretoldBySeatId)) return [card.foretoldBySeatId]
  const isManualFlipOnly = card.isFlipped === true
    && card.faceDown !== true
    && card.exiledFaceDown !== true
    && card.isForetoldFaceDown !== true
    && card.isHideawayFaceDown !== true
  const controllerOf = (cardId) => (typeof cardId === 'string' ? findBattlefieldCard(seats, cardId)?.seat.id : undefined)
  return [...new Set([
    card.exileViewerSeatId,
    card.landImpulsePermission?.controllerSeatId,
    card.exileViewerFollowsSource === true ? controllerOf(card.exiledWithCardId) : undefined,
    card.isHideawayFaceDown === true ? controllerOf(card.hideawaySourceCardId) : undefined,
    isManualFlipOnly ? card.ownerSeatId : undefined,
  ].filter((seatId) => Number.isSafeInteger(seatId)))]
}

// Whether a face-down card in exile is hidden from each of `viewerSeatIds`.
export const isHiddenInExile = (seats, card, viewerSeatIds) => isFaceDownInExile(card)
  && !exiledCardViewerSeatIds(seats, card).some((seatId) => viewerSeatIds.includes(seatId))


// --- Merged from linked-exile-objects.mjs ---
// RV42: "cards exiled with <this>" (607.2a) belong to the object that exiled them. The link is the source's card id
// (`exiledWithCardId`), and a permanent that left the battlefield and came back is a new object with the same card id
// (400.7). So each link notes the exit count of its source, and is cut once the source is on the battlefield as another
// object and nothing of the old one (its leave trigger, a delayed trigger) is still waiting to read it.

const SOURCE_EXITS = Symbol('rv42LinkedExileSourceExits')

export function settleLinkedExile(seats, turnState) {
  const linked = seats.flatMap((seat) => (seat.exileCards ?? []).filter((card) => typeof card?.exiledWithCardId === 'string'
    && card.exiledWithCardId !== card.id))
  if (linked.length === 0) return
  const live = new Map(seats.flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => [card.id, card])))
  const waiting = (sourceId) => Boolean(turnState.pendingKeywordChoice || turnState.pendingProcedure)
    || [...(turnState.stack ?? []), ...(turnState.delayedTriggers ?? [])].some((item) => item?.sourceCardId === sourceId
      || item?.object?.sourceCardId === sourceId || item?.stackObject?.sourceCardId === sourceId)
  for (const card of linked) {
    const source = live.get(card.exiledWithCardId)
    if (!source) continue
    const exits = source.battlefieldExits ?? 0
    const noted = card[SOURCE_EXITS]
    // RV44S: the resolving ability's own note, also when its source was flickered before it resolved.
    if (isExiledWithEarlierObject(card, source.id, exits)) {
      if (waiting(source.id)) continue
      delete card.exiledWithCardId
      delete card.exiledWithLink
      delete card[SOURCE_EXITS]
    } else if (!noted || noted.sourceId !== source.id) {
      Object.defineProperty(card, SOURCE_EXITS, { value: { sourceId: source.id, exits }, enumerable: false, configurable: true })
    } else if (noted.exits !== exits && !waiting(source.id)) {
      delete card.exiledWithCardId
      delete card[SOURCE_EXITS]
    }
  }
}


// --- Merged from suspended-cards.mjs ---
// SU1: time counters on a card in exile, and suspended cards (702.62b: a card
// is suspended when it is in exile, has suspend and has a time counter on it).
// Shared by the ops that exile a card "with N time counters on it" (a
// resolving spell that exiles itself, "it gains suspend").

// Whether the card has the keyword Suspend printed (or from its catalog entry).
export function hasSuspendKeyword(card) {
  return (card?.keywords ?? []).some((keyword) => typeof keyword === 'string'
    && keyword.toLocaleLowerCase('en') === 'suspend')
}

// Put `amount` time counters on `card` (already in its owner's exile). It is
// suspended when it has suspend or gains it (`gainsSuspend`, "If it doesn't
// have suspend, it gains suspend"): its owner removes a counter at the
// beginning of their upkeep and may cast it when the last is removed.
export function putTimeCountersOnExiledCard(card, ownerSeatId, amount, { gainsSuspend = false } = {}) {
  if (!card || !Number.isSafeInteger(amount) || amount <= 0) return false
  card.timeCounters = Math.min(999, (Number.isSafeInteger(card.timeCounters) ? card.timeCounters : 0) + amount)
  const printed = hasSuspendKeyword(card)
  if (!printed && !gainsSuspend) return true
  card.suspendInExile = true
  card.suspendControllerSeatId = ownerSeatId
  card.suspendReadyToCast = false
  card.suspendGrantedInExile = !printed
  return true
}
