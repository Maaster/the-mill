// Permanent-scoped marks (ctx, card, step, seat) applied to each permanent in `objects`.

import { replacedCounterAmount } from '../../../rules-state/counter-replacements.mjs'
import { noteAttacked } from '../../../../shared/attacked-key.ts'
import { blockRequirementExits, currentBlockRequirements } from '../../combat-restrictions.mjs'
import { noteTemporaryControl } from '../../../rules-state/control-effects.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasCreatureSubtype, isCreature } from '../../../rules-characteristics.mjs'
import { adjustPermanentCounter, getCounterAmount, getPermanentCounterTypes } from '../../../rules-state/rules-counters.mjs'
import { exilePermanentForRules, getRuntimeArray, sacrificePermanentForRules, untapPermanentForRules } from '../../../rules-state.mjs'
import { shuffleCards } from '../../../table/library-actions.mjs'
import { getUnlockedRoomDoors, setRoomDoorUnlocked } from '../../../faces/room-rules.mjs'
import { moveCardToHand } from '../../../table/card-movement.mjs'
import { clearAttachedEquipmentModifiers, findAvailableBattlefieldPosition } from '../../../rules-permanents.mjs'
import { randomUUID } from 'node:crypto'
import { randomInt } from '../../random.mjs'
import { evaluateQuantity } from '../../quantities.mjs'
import { resolvePlayer } from '../../refs.mjs'
import { string } from '../../schema.mjs'
import { LAND_CARD, turn, sourceId, addToList, isLinkedToSourceExile, unlinkExiledCard } from './shared.mjs'
import { markAbilityDoneThisTurn, markSourceFlag } from '../../domains/multiface-and-rooms.mjs'
import { cardHasRule } from '../../../card-rules/surfaces.mjs'

function cumulativeUpkeepEvent(ctx, card, paid) {
  const seat = ctx.seats.find((candidate) => (candidate.battlefieldCards ?? []).some((entry) => entry.id === card.id))
  const paidSym = ctx.bindings?.[Symbol.for('p64b.lastPayCostMana')]
  const manaPaid = paid && paidSym ? { ...paidSym } : undefined
  ctx.events.push({ type: paid ? 'cumulative-upkeep-paid' : 'cumulative-upkeep-not-paid', cardId: card.id, cardName: card.name,
    seatId: seat?.id ?? ctx.stackObject?.controllerSeatId, ageCounters: Number.isSafeInteger(card.ageCounters) ? card.ageCounters : 0,
    ...(manaPaid ? { manaPaid } : {}) })
}

export const PERMANENT_MARKS = {
  // P6.2C: per-object flag on a permanent (cleared on transform/leave; Huatli ch. II, Jin-Gitaxias ch. I).
  sourceFlagSet: (ctx, card, step) => {
    markSourceFlag(card, step.value ?? step.data?.flag)
    return undefined
  },
  // P6.2C: "Do this only once each turn" marker for optional abilities (The Sensational She-Hulk).
  abilityDoneThisTurn: (ctx) => {
    markAbilityDoneThisTurn(ctx.turnState, ctx.stackObject)
    return undefined
  },
  // Nine-Ringed Bo: this creature is exiled instead if it would die this turn.
  exileIfWouldDieUntilTurn: (ctx, card) => {
    card.exileIfWouldDieUntilTurn = turn(ctx)
    return undefined
  },
  // The permanent gains landwalk of each basic land type (and Desert) of the
  // land bound to data.landBinding, until end of turn.
  landwalkOfBoundLandTypes: (ctx, card, step, seat) => {
    const typeLine = ctx.bindings?.[step.data?.landBinding]?.typeLine
    const subtypes = typeof typeLine === 'string' ? typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '' : ''
    const landwalks = subtypes.split(/\s+/).filter(Boolean).map((subtype) => `${subtype.toLocaleLowerCase('en')}walk`)
      .filter((keyword) => ['plainswalk', 'islandwalk', 'swampwalk', 'mountainwalk', 'forestwalk', 'desertwalk'].includes(keyword))
    for (const keyword of landwalks) {
      getRuntimeArray(ctx.turnState, 'continuousEffects').push({ id: randomUUID(), targetCardId: card.id,
        controllerSeatId: seat?.id ?? ctx.stackObject.controllerSeatId, duration: 'untilEndOfTurn', layer: 'ability',
        operation: { type: 'addKeyword', keyword } })
    }
    return undefined
  },
  // All counters of data.counterType are removed from the permanent (no event).
  allCountersOfTypeRemoved: (ctx, card, step) => {
    const amount = getCounterAmount(card, step.data?.counterType)
    if (amount > 0) adjustPermanentCounter(card, step.data.counterType, -amount)
  },
  nextInstantSorceryCopy: (ctx, card) => { card.nextInstantSorceryCopyTurnNumber = turn(ctx) },
  vorpalSwordAbility: (ctx, card) => { card.vorpalSwordAbilityTurnNumber = turn(ctx) },
  mindStoneHarnessed: (ctx, card) => { card.mindStoneHarnessed = true },
  // Provoke: this creature untaps and must block the attacker (data.attacker,
  // data.defendingSeatId) if able.
  provoked: (ctx, card, step) => {
    untapPermanentForRules(card, findBattlefieldCard(ctx.seats, card.id)?.seat.id, ctx.events)
    const requirements = getRuntimeArray(ctx.turnState, 'provokeBlockRequirements')
    const { attacker, defendingSeatId } = step.data ?? {}
    if (!currentBlockRequirements(ctx.seats, ctx.turnState).some((item) => item.attackerCardId === attacker && item.blockerCardId === card.id
      && item.defendingSeatId === defendingSeatId)) {
      requirements.push({ attackerCardId: attacker, blockerCardId: card.id, defendingSeatId,
        ...blockRequirementExits(findBattlefieldCard(ctx.seats, attacker)?.card, card) })
    }
  },
  // The creature is attacking the player whose seat is `value`.
  // The defending player is `value` (a seat id) or `player`.
  joinedAttack: (ctx, card, step) => {
    const defenderSeatId = step.player !== undefined ? resolvePlayer(ctx, step.player)?.id : Number(step.value)
    if (!Number.isSafeInteger(defenderSeatId)) return
    ctx.turnState.attackers ??= []
    if (!ctx.turnState.attackers.some((attacker) => attacker.cardId === card.id)) {
      ctx.turnState.attackers.push({ cardId: card.id, defenderSeatId })
    }
    noteAttacked(ctx.turnState, card)
  },
  // A Jace token's loyalty: value 'set' sets it to amount, otherwise amount
  // is added (at most 999).
  jaceLoyalty: (ctx, card, step) => {
    const amount = evaluateQuantity(ctx, step.amount ?? 0)
    const current = Number.isSafeInteger(card.numberCounter) ? card.numberCounter : Number.parseInt(card.loyalty ?? '0', 10)
    const next = step.value === 'set' ? amount : (Number.isSafeInteger(current) ? current : 0) + amount
    if (!Number.isSafeInteger(next) || next < 0 || next > 999) return 'The chosen Jace token has an invalid loyalty total.'
    card.numberCounter = next
    card.showNumberCounter = true
    return undefined
  },
  // A Room's door `value` (its index) is locked if unlocked, else unlocked.
  roomDoorToggled: (ctx, card, step, seat) => {
    const doorIndex = Number(step.value)
    const wasUnlocked = getUnlockedRoomDoors(card).includes(doorIndex)
    if (setRoomDoorUnlocked(card, doorIndex, !wasUnlocked) && !wasUnlocked) {
      ctx.events.push({ type: 'room-door-unlocked', cardId: card.id, seatId: seat.id, doorIndex })
    }
  },
  // Cipher: the resolving spell is encoded on this creature and exiled as it
  // resolves.
  cipherEncoded: (ctx, card) => {
    if (!ctx.stackObject.cardSnapshot) return
    card.cipherEncodedCardId = ctx.stackObject.cardSnapshot.id
    ctx.stackObject.exileOnResolve = true
  },
  // Soulbond: this creature and the unpaired creature named by `card` pair.
  soulbondPaired: (ctx, card, step) => {
    const partner = findBattlefieldCard(ctx.seats, step.card)
    if (!partner || partner.card.pairedCardId !== undefined || card.pairedCardId !== undefined) return
    card.pairedCardId = partner.card.id
    partner.card.pairedCardId = card.id
  },
  // Cumulative upkeep: one more age counter (at most 999).
  ageCounterAdded: (ctx, card) => {
    card.ageCounters = Math.min(999, (Number.isSafeInteger(card.ageCounters) ? card.ageCounters : 0) + 1)
  },
  // B16: its cumulative upkeep was paid or not ("Whenever you pay this enchantment's cumulative upkeep";
  // trigger-families/cumulative-upkeep-payment.mjs). The event names the permanent and its controller.
  cumulativeUpkeepPaid: (ctx, card) => cumulativeUpkeepEvent(ctx, card, true),
  cumulativeUpkeepNotPaid: (ctx, card) => cumulativeUpkeepEvent(ctx, card, false),
  // Echo was paid or the permanent sacrificed: it is no longer due.
  echoResolved: (ctx, card) => { card.echoDue = false },
  echoPaid: (ctx, card, _step, seat) => {
    ctx.events.push({
      type: 'echo-paid',
      cardId: card.id,
      seatId: seat?.id ?? ctx.stackObject.controllerSeatId,
    })
  },
  soulStoneHarnessed: (ctx, card) => { card.soulStoneHarnessed = true },
  delifsCubeUnblocked: (ctx, card) => {
    card.delifsCubeSourceCardId = sourceId(ctx)
    card.delifsCubeTurnNumber = turn(ctx)
  },
  treasureOnCombatDamage: (ctx, card) => { card.landGrantedTreasureTriggerTurnNumber = turn(ctx) },
  firebending: (ctx, card, step) => { card.landGrantedFirebendingUntilEndOfTurn = evaluateQuantity(ctx, step.amount) },
  // B3: "Until your next upkeep, <permanent> can't phase out" (read by server/rules-phasing.mjs `canPhaseOut`): a lock
  // of the ability's controller; `canPhaseOutAgain`, from a delayed trigger at that player's next upkeep, removes that
  // player's locks except one made during this upkeep (which lasts until the following one).
  cantPhaseOut: (ctx, card) => {
    card.cantPhaseOutLocks = [...(Array.isArray(card.cantPhaseOutLocks) ? card.cantPhaseOutLocks : []),
      { seatId: ctx.stackObject.controllerSeatId, turnNumber: turn(ctx), step: ctx.turnState.step }].slice(-20)
  },
  canPhaseOutAgain: (ctx, card) => {
    if (!Array.isArray(card.cantPhaseOutLocks)) return
    card.cantPhaseOutLocks = card.cantPhaseOutLocks.filter((lock) => lock.seatId !== ctx.stackObject.controllerSeatId
      || lock.turnNumber === turn(ctx) && lock.step === 'upkeep')
    if (card.cantPhaseOutLocks.length === 0) delete card.cantPhaseOutLocks
  },
  sagaLandAbility: (ctx, card, step) => addToList(card, 'sagaGrantedLandAbilities', step.value),
  subtype: (ctx, card, step) => addToList(card, 'permanentSubtypes', step.value, { ignoreCase: true }),
  combatDamageDraw: (ctx, card, step) => {
    card.herdHeirloomCombatDrawUntilTurnNumber = turn(ctx)
    card.herdHeirloomCombatDrawCount = step.value === 'counterKinds'
      ? getPermanentCounterTypes(card).length
      : step.amount === undefined ? 1 : evaluateQuantity(ctx, step.amount)
  },
  landDestructionShield: (ctx, card) => {
    card.pyramidsProtectionEffects ??= []
    card.pyramidsProtectionEffects.push({ sourceCardId: sourceId(ctx), turnNumber: turn(ctx) })
  },
  mustAttackThisTurn: (ctx, card) => { card.mustAttackThisTurnTurnNumber = turn(ctx) },
  // L8A: "unattach it" for an Equipment of any player (Tamiyo's Compleation).
  unattached: (ctx, card) => {
    if (!card.attachedToCardId || !/\bEquipment\b/i.test(card.type_line ?? '')) return
    ctx.events.push({ type: 'equipment-became-unattached', cardId: card.id, targetCardId: card.attachedToCardId })
    clearAttachedEquipmentModifiers(ctx.seats, card)
    delete card.attachedToCardId
    delete card.attachedPowerBonus
    delete card.attachedToughnessBonus
    delete card.attachedBecomesCreature
  },
  // The ability's controller unattaches this permanent.
  detached: (ctx, card, step, seat) => {
    if (seat.id !== ctx.stackObject.controllerSeatId || !card.attachedToCardId) return
    if (/\bEquipment\b/i.test(card.type_line ?? '')) {
      ctx.events.push({ type: 'equipment-became-unattached', cardId: card.id, targetCardId: card.attachedToCardId })
    }
    clearAttachedEquipmentModifiers(ctx.seats, card)
    delete card.attachedToCardId
    delete card.attachedPowerBonus
    delete card.attachedToughnessBonus
    delete card.attachedBecomesCreature
  },
  hasteBlockingRestriction: (ctx, card) => { card.hasteBlockingRestrictionTurnNumber = turn(ctx) },
  // Runesword: the creature's damage and regeneration rules this turn.
  runeswordEffect: (ctx, card) => {
    card.runeswordEffectTurnNumber = turn(ctx)
  },
  // Cyclopean Tomb: remove all mire counters; data.tombCardId stops tracking
  // the land for that Tomb's cleanup.
  mireCountersRemoved: (ctx, card, step, seat) => {
    const amount = getCounterAmount(card, 'mire')
    if (amount <= 0) return
    adjustPermanentCounter(card, 'mire', -amount)
    ctx.events.push({ type: 'counter-removed', cardId: card.id, seatId: seat.id, counterType: 'mire', amount, remaining: 0 })
  },
  // Component Pouch: roll a d20; 1-9 adds one component counter, 10-20 two.
  componentPouchRoll: (ctx, card) => {
    const roll = randomInt(20) + 1
    const amount = roll <= 9 ? 1 : 2
    adjustPermanentCounter(card, 'component', amount)
    ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: ctx.stackObject.controllerSeatId,
      counterType: 'component', amount, remaining: getCounterAmount(card, 'component'), roll })
  },
  // A random card exiled with this permanent returns to its owner's hand.
  randomLinkedExileToHand: (ctx, card) => {
    const linked = ctx.seats.flatMap((owner) => (owner.exileCards ?? []).map((entry) => ({ owner, entry })))
      .filter(({ entry }) => isLinkedToSourceExile(ctx, entry, card.id, card))
    if (linked.length === 0) return undefined
    const { owner, entry } = linked[randomInt(linked.length)]
    const cardOwner = ctx.seats.find((seat) => seat.id === (entry.ownerSeatId ?? owner.id) && !seat.isEliminated)
    if (!cardOwner) return 'The exiled card owner is no longer in the game.'
    const moved = moveCardToHand(ctx.seats, { id: entry.id, targetSeatId: cardOwner.id })
    if (!moved.ok) return moved.error
    delete entry.faceDown
    unlinkExiledCard(entry)
    ctx.events.push({ type: 'card-moved', seatId: cardOwner.id, cardId: entry.id, cardName: entry.name,
      fromZone: 'exile', toZone: 'hand', sourceCardId: card.id })
    return undefined
  },
  // The source Fortification becomes attached to this land (both controlled
  // by the ability's controller).
  fortified: (ctx, card, step, seat) => {
    const fortification = findBattlefieldCard(ctx.seats, sourceId(ctx))
    if (!fortification || fortification.seat.id !== ctx.stackObject.controllerSeatId
      || seat.id !== ctx.stackObject.controllerSeatId
      || !/\bFortification\b/i.test(fortification.card.type_line ?? '') || !LAND_CARD.test(card.type_line ?? '')) return
    fortification.card.attachedToCardId = card.id
    fortification.card.attachedToLand = true
    if (step.value === 'indestructible') fortification.card.grantsAttachedLandIndestructible = true
  },
  // An Incubator token you control transforms into a 0/0 Phyrexian artifact creature.
  incubatorTransformed: (ctx, card, step, seat) => {
    if (card.name !== 'Incubator' || card.isToken !== true || seat.id !== ctx.stackObject.controllerSeatId
      || !/\bIncubator\b/i.test(card.type_line ?? '')) return
    if (deriveCardCharacteristics(card, ctx.turnState?.continuousEffects ?? [], ctx.seats, ctx.turnState).cantTransform === true) return
    for (const ev of ctx.events ?? []) {
      if (ev?.type === 'permanent-entered' && ev.cardId === card.id && ev.preTransformTypeLine === undefined) {
        Object.defineProperty(ev, 'preTransformTypeLine', { value: card.type_line, enumerable: false, configurable: true })
      }
    }
    card.type_line = 'Token Artifact Creature — Phyrexian'
    card.power = '0'
    card.toughness = '0'
    card.isTransformed = true
    ctx.events.push({ type: 'permanent-transformed', cardId: card.id, seatId: seat.id, cardName: card.name })
  },
  // The Irencrag becomes Everflame, Heroes' Legacy.
  irencragTransformed: (ctx, card) => {
    if (cardHasRule(card, 'transformsIntoEverflame', ctx.seats, ctx.turnState) !== true) return
    card.name = 'Everflame, Heroes\' Legacy'
    card.type_line = 'Legendary Artifact — Equipment'
    card.oracle_text = 'Equipped creature gets +3/+3.\nEquip {3}'
    card.mana_cost = ''
    card.cmc = 0
    card.keywords = []
    card.colors = []
    card.isTransformed = false
    card.irencragTransformed = true
  },
  // The Aura becomes attached to the permanent named by data.targetCardId
  // (checked by the lowering).
  auraMoved: (ctx, card, step, seat) => {
    card.attachedToCardId = step.data.targetCardId
    ctx.events.push({ type: 'aura-attached', cardId: card.id, seatId: seat.id, targetCardId: step.data.targetCardId })
  },
  // One counter of `value` type without a counter event (Hankyu's aim counter).
  counterAddedQuietly: (ctx, card, step) => { adjustPermanentCounter(card, step.value, 1) },
  // O23E: a permanent "becomes an Aura enchantment" (a Licid): the flag the `becameAura` filter reads, the type change that goes with it
  // (a static of the card) and the attachment rules of Auras (rules-state: 303.4, 704.5m) follow; `auraEnded` ends the effect.
  becameAura: (ctx, card) => { card.becameAura = true },
  auraEnded: (ctx, card) => { delete card.becameAura },
  // A Case becomes solved.
  caseSolved: (ctx, card, step, seat) => {
    card.isCaseSolved = true
    ctx.events.push({ type: 'case-solved', cardId: card.id, seatId: seat.id })
  },
  // Cyclopean Tomb: a mire counter on a non-Swamp land, tracked by the source.
  mireCounterPlaced: (ctx, card, step, seat) => {
    const source = findBattlefieldCard(ctx.seats, sourceId(ctx))
    if (!source || !LAND_CARD.test(card.type_line ?? '') || hasCreatureSubtype(card, 'Swamp')) return
    const amount = adjustPermanentCounter(card, 'mire', 1)
    if (amount <= 0) return
    source.card.cyclopeanTombTrackedLandIds ??= []
    if (!source.card.cyclopeanTombTrackedLandIds.includes(card.id)) source.card.cyclopeanTombTrackedLandIds.push(card.id)
    ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: seat.id, counterType: 'mire', amount })
  },
  // Renown N: a creature that isn't renowned gets N +1/+1 counters and
  // becomes renowned.
  renowned: (ctx, card, step, seat) => {
    if (card.isRenowned === true) return
    card.isRenowned = true
    const amount = step.amount === undefined ? 0 : evaluateQuantity(ctx, step.amount)
    if (amount > 0) {
      card.plusOneCounters = Math.min(999, (Number.isSafeInteger(card.plusOneCounters) ? card.plusOneCounters : 0) + amount)
      card.showPlusOneCounters = true
      ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: seat.id, counterType: '+1/+1', amount })
    }
    ctx.events.push({ type: 'renowned', cardId: card.id, seatId: seat.id })
  },
  // Populate: a copy of a token you control.
  populated: (ctx, card, step, seat) => {
    if (seat.id !== ctx.stackObject.controllerSeatId || card.isToken !== true) {
      return 'The chosen token is no longer under your control.'
    }
    const position = findAvailableBattlefieldPosition(seat)
    const copy = structuredClone(card)
    copy.id = randomUUID()
    copy.ownerSeatId = seat.id
    copy.isToken = true
    copy.plusOneCounters = 0
    copy.minusOneCounters = 0
    copy.showPlusOneCounters = false
    copy.damageMarked = 0
    copy.rotation = 0
    copy.x = position.x
    copy.y = position.y
    seat.battlefieldCards.push(copy)
    ctx.events.push({ type: 'token-created', seatId: seat.id, cardId: copy.id, cardName: copy.name })
    return undefined
  },
  // A shield counter moves from the source to this creature.
  shieldCounterFromSource: (ctx, card, step, seat) => {
    const source = findBattlefieldCard(ctx.seats, sourceId(ctx))
    const sourceCounters = Number.isSafeInteger(source?.card.shieldCounters) ? source.card.shieldCounters : 0
    if (!source || sourceCounters <= 0 || sourceCounters >= 999) return
    source.card.shieldCounters = sourceCounters - 1
    if (source.card.shieldCounters === 0) delete source.card.shieldCounters
    card.shieldCounters = (Number.isSafeInteger(card.shieldCounters) ? card.shieldCounters : 0) + 1
    ctx.events.push(
      { type: 'counter-removed', cardId: source.card.id, seatId: source.seat.id, counterType: 'shield', amount: 1 },
      { type: 'counter-added', cardId: card.id, seatId: seat.id, counterType: 'shield', amount: 1 },
    )
  },
  // A nonflying creature attacking the controller becomes tapped and doesn't
  // untap while data.sourceCardId stays tapped.
  tappedWhileSourceTapped: (ctx, card, step) => {
    const attack = (ctx.turnState.attackers ?? []).find((entry) => entry.cardId === card.id
      && entry.defenderSeatId === ctx.stackObject.controllerSeatId)
    if (!attack) return
    const characteristics = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    if (!isCreature(card, characteristics)
      || characteristics.keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'flying')) return
    card.rotation = 90
    const source = findBattlefieldCard(ctx.seats, step.data?.sourceCardId ?? sourceId(ctx))
    if (source?.card.rotation === 90) {
      card.doesNotUntapWhileSourceTappedCardIds = [...new Set([...(card.doesNotUntapWhileSourceTappedCardIds ?? []),
        source.card.id])]
    }
  },
  // +X/+0 until end of turn, where X is how many times this activated
  // ability of the source has resolved this turn.
  powerPerResolution: (ctx, card) => {
    const source = findBattlefieldCard(ctx.seats, sourceId(ctx))
    if (!source) return
    if (source.card.activatedAbilityResolutionTurnNumber !== turn(ctx)) {
      source.card.activatedAbilityResolutionTurnNumber = turn(ctx)
      source.card.activatedAbilityResolutionCountsByIndex = {}
    }
    const abilityIndex = Number.isSafeInteger(ctx.stackObject.activatedAbilityIndex) ? ctx.stackObject.activatedAbilityIndex : 0
    source.card.activatedAbilityResolutionCountsByIndex ??= {}
    const count = (source.card.activatedAbilityResolutionCountsByIndex[abilityIndex] ?? 0) + 1
    source.card.activatedAbilityResolutionCountsByIndex[abilityIndex] = count
    ctx.turnState.continuousEffects ??= []
    ctx.turnState.continuousEffects.push({ id: randomUUID(), targetCardId: card.id, duration: 'untilEndOfTurn',
      layer: 'powerToughnessModify', operation: { type: 'modifyPowerToughness', power: count, toughness: 0 },
      timestamp: ctx.turnState.nextEffectTimestamp ?? 1 })
    ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
  },
  requiemMonolithDamageTrigger: (ctx, card) => { card.requiemMonolithDamageTriggerTurnNumber = turn(ctx) },
  // Activated abilities of this permanent can't be activated this turn (Trickbind).
  activatedAbilitiesDisabledThisTurn: (ctx, card) => {
    card.activatedAbilitiesDisabledTurnNumber = turn(ctx)
  },
  // The player (`player`) gains control of this permanent until end of turn
  // (value 'untap': it untaps).
  controlChangedUntilEndOfTurn: (ctx, card, step, seat) => {
    const recipient = resolvePlayer(ctx, step.player)
    if (!recipient || seat.id === recipient.id) return
    noteTemporaryControl(card, seat.id, recipient.id, turn(ctx))
    seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(card), 1)
    seat.battlefieldCount = seat.battlefieldCards.length
    recipient.battlefieldCards ??= []
    recipient.battlefieldCards.push(card)
    recipient.battlefieldCount = recipient.battlefieldCards.length
    if (step.value === 'untap') untapPermanentForRules(card, recipient.id, ctx.events)
  },
  // Sacrifice this permanent at the next end step (for the ability's controller).
  sacrificeAtNextEndStep: (ctx, card) => {
    card.sacrificeAtNextEndStepTurnNumber = turn(ctx)
    card.sacrificeAtNextEndStepControllerSeatId = ctx.stackObject.controllerSeatId
    card.sacrificeAtNextEndStepSourceCardId = sourceId(ctx)
  },
  // Kimoyo Beads records a chosen mode.
  kimoyoModeChosen: (ctx, card, step) => {
    card.kimoyoBeadsChosenModes = [...(Array.isArray(card.kimoyoBeadsChosenModes) ? card.kimoyoBeadsChosenModes : []),
      step.value]
  },
  // Kimoyo Beads' Prime Bead: exile it, then return it under its owner's
  // control (as a new object, so its chosen modes reset).
  kimoyoPrimeBlink: (ctx, card, step, seat) => {
    if (cardHasRule(card, 'kimoyoPrimeBlink', ctx.seats, ctx.turnState) !== true) return
    const owner = ctx.seats.find((item) => item.id === card.ownerSeatId) ?? seat
    const exiled = exilePermanentForRules(ctx.seats, ctx.turnState, card.id)
    if (!exiled) return
    ctx.events.push(exiled.event)
    const exileZone = ctx.seats.find((item) => item.exileCards?.some((entry) => entry.id === card.id))
    const index = exileZone?.exileCards?.findIndex((entry) => entry.id === card.id) ?? -1
    if (index < 0) return
    const [returned] = exileZone.exileCards.splice(index, 1)
    exileZone.exileCount = exileZone.exileCards.length
    delete returned.kimoyoBeadsChosenModes
    owner.battlefieldCards ??= []
    owner.battlefieldCards.push(returned)
    owner.battlefieldCount = owner.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: returned.id, seatId: owner.id, ownerSeatId: owner.id,
      cardName: returned.name, typeLine: returned.type_line, sourceZone: 'exile' })
  },
  // Monument to Perfection becomes a creature (its definition reads the flag).
  monumentAnimated: (ctx, card) => {
    card.monumentToPerfectionAnimated = true
    ctx.events.push({ type: 'permanent-characteristics-changed', cardId: card.id,
      seatId: ctx.stackObject.controllerSeatId, reason: 'Monument to Perfection' })
  },
  // Mangara's Tome: the face-down cards exiled with this permanent, shuffled.
  linkedExilePileShuffled: (ctx, card) => {
    card.mangaraTomeExilePileCardIds = ctx.seats.flatMap((seat) => seat.exileCards ?? [])
      .filter((entry) => isLinkedToSourceExile(ctx, entry, card.id, card) && entry.faceDown === true)
      .map((entry) => entry.id)
    shuffleCards(card.mangaraTomeExilePileCardIds)
  },
  // The counters on a card snapshot (data) are put on this permanent.
  countersFromSnapshot: (ctx, card, step, seat) => {
    const snapshot = step.data
    if (!snapshot || typeof snapshot !== 'object') return
    for (const counterType of getPermanentCounterTypes(snapshot)) {
      const raw = getCounterAmount(snapshot, counterType)
      const placed = raw > 0 ? replacedCounterAmount(ctx.seats, ctx.turnState, seat, card, counterType, raw, { putterSeatId: seat.id }).amount : 0
      const added = placed > 0 ? adjustPermanentCounter(card, counterType, placed) : 0
      if (added > 0) {
        ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: seat.id, counterType, amount: added,
          remaining: getCounterAmount(card, counterType) })
      }
    }
  },
  // The source (Acidic Dagger) records the creature it targeted.
  acidicDaggerTarget: (ctx, card) => {
    const source = findBattlefieldCard(ctx.seats, sourceId(ctx))
    if (!source) return
    source.card.acidicDaggerTargetCreatureId = card.id
    source.card.acidicDaggerTargetCreatureTurnNumber = turn(ctx)
  },
  cantBeBlockedBySeat: (ctx, card, step) => {
    const seat = resolvePlayer(ctx, step.player)
    if (!seat) return
    const current = card.cantBeBlockedBySeatIdsUntilTurn
    card.cantBeBlockedBySeatIdsUntilTurn = {
      turnNumber: turn(ctx),
      seatIds: [...new Set([...(current?.turnNumber === turn(ctx) ? current.seatIds : []), seat.id])],
    }
  },
  persistUntilEndOfTurn: (ctx, card) => {
    const keywords = card.keywords ?? []
    if (keywords.some((keyword) => keyword.toLocaleLowerCase('en') === 'persist')) return
    card.keywords = [...keywords, 'Persist']
    card.temporaryKeywordGrants ??= []
    card.temporaryKeywordGrants.push({ keyword: 'Persist', turnNumber: turn(ctx) })
  },

  // Counter bookkeeping with the legacy semantics.
  impendingCounterRemoved: (ctx, card, step, seat) => {
    if (card.impendingUntilCounterless !== true || !Number.isSafeInteger(card.timeCounters) || card.timeCounters <= 0) {
      return
    }
    card.timeCounters -= 1
    ctx.events.push({ type: 'counter-removed', cardId: card.id, seatId: seat.id, counterType: 'time', amount: 1, remaining: card.timeCounters })
    if (card.timeCounters === 0) delete card.impendingUntilCounterless
  },
  vanishingTick: (ctx, card, step, seat) => {
    if (!Number.isSafeInteger(card.timeCounters) || card.timeCounters <= 0) return
    card.timeCounters -= 1
    // RV45: the tick removes a time counter like any effect does ("whenever a time counter is removed from this", 702.63a; the
    // sacrifice "when the last is removed" reads the same event).
    ctx.events.push({ type: 'counter-removed', cardId: card.id, seatId: seat.id, counterType: 'time', amount: 1, remaining: card.timeCounters })
  },
  fadingTick: (ctx, card, step, seat) => {
    const counters = Number.isSafeInteger(card.fadeCounters) ? card.fadeCounters : 0
    if (counters > 0) {
      card.fadeCounters = counters - 1
      ctx.events.push({ type: 'counter-removed', cardId: card.id, seatId: seat.id, counterType: 'fade', amount: 1, remaining: card.fadeCounters })
      return
    }
    const sacrificed = sacrificePermanentForRules(ctx.seats, ctx.turnState, card.id)
    if (sacrificed) ctx.events.push(sacrificed.event)
  },
  // A flood counter on a land that is not an Island (Quicksilver Fountain).
  floodCounter: (ctx, card, step, seat) => {
    const typeLine = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      .typeLine
    // A3C: `value: 'additive'` ("that land is an Island in addition to its other types for as long as it has a flood counter": any land).
    const additive = step.value === 'additive'
    if (!LAND_CARD.test(typeLine) || !additive && /\bIsland\b/i.test(typeLine.split(/\s+[—-]/, 2)[1] ?? '')) return
    if (!(card.floodCounters > 0)) { if (additive) card.floodAddsIsland = true; else delete card.floodAddsIsland }
    // RV45: through the counter replacements (Doubling Season, 614.1a).
    const amount = adjustPermanentCounter(card, 'flood', replacedCounterAmount(ctx.seats, ctx.turnState, seat, card, 'flood', 1,
      { putterSeatId: ctx.stackObject?.controllerSeatId }).amount)
    if (amount > 0) ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: seat.id, counterType: 'flood', amount })
  },
  // A rope counter on a creature the ability's controller controls.
  ropeCounter: (ctx, card, step, seat) => {
    if (seat.id !== ctx.stackObject.controllerSeatId) return
    const added = adjustPermanentCounter(card, 'rope', 1)
    if (added > 0) {
      ctx.events.push({ type: 'counter-added', cardId: card.id, seatId: seat.id, counterType: 'rope', amount: added,
        remaining: getCounterAmount(card, 'rope') })
    }
  },
}
