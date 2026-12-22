// Clone/copy, imprint, augment, specialize, and craft marks.

import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasCreatureSubtype,
  isCreature,
} from '../../../rules-characteristics.mjs'
import { findAvailableBattlefieldPosition, returnAugmentCardToHand } from '../../../rules-permanents.mjs'
import { exilePermanentForRules, getRuntimeArray } from '../../../rules-state.mjs'
import { returnExiledCardToBattlefield } from '../../../rules-state/rules-linked-exile.mjs'
import { moveCardToExile } from '../../../table/card-movement.mjs'
import { copiableCharacteristics } from '../../copy-exceptions.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { string } from '../../schema.mjs'
import { randomUUID } from 'node:crypto'

export const COPY_AND_IMPRINT_MARKS = {
  // Machine God's Effigy: the spell's card becomes a copy of the creature
  // named by `card` (not a creature, an artifact, with "{T}: Add {U}.").
  effigyCopiedCreature: (ctx, step) => {
    if (step.card === 'decline') return undefined
    const target = findBattlefieldCard(ctx.seats, step.card)
    const copy = ctx.stackObject.cardSnapshot
    if (!target || !copy) return undefined
    const faceIndex = Number.isSafeInteger(target.card.specializeFaceIndex) ? target.card.specializeFaceIndex
      : target.card.isTransformed === true ? 1 : 0
    const face = target.card.card_faces?.[faceIndex]
    const [cardTypes, subtypeLine = ''] = (face?.type_line ?? target.card.type_line ?? '').split(/\s+[—-]\s+/, 2)
    const types = cardTypes.split(/\s+/).filter((type) => type.toLocaleLowerCase('en') !== 'creature')
    if (!types.some((type) => type.toLocaleLowerCase('en') === 'artifact')) types.push('Artifact')
    const oracle = face?.oracle_text ?? target.card.oracle_text ?? ''
    copy.name = face?.name ?? target.card.name
    copy.type_line = `${types.join(' ')}${subtypeLine ? ` — ${subtypeLine}` : ''}`
    copy.mana_cost = face?.mana_cost ?? target.card.mana_cost
    copy.cmc = target.card.cmc
    copy.colors = structuredClone(face?.colors ?? target.card.colors ?? [])
    copy.keywords = structuredClone(face?.keywords ?? target.card.keywords ?? [])
    copy.keywordValues = structuredClone(target.card.keywordValues ?? {})
    copy.keywordCosts = structuredClone(target.card.keywordCosts ?? {})
    copy.power = face?.power ?? target.card.power
    copy.toughness = face?.toughness ?? target.card.toughness
    copy.oracle_text = `${oracle}${oracle ? '\n' : ''}{T}: Add {U}.`
    if (Array.isArray(target.card.tokens)) copy.tokens = structuredClone(target.card.tokens)
    else delete copy.tokens
    copy.machineGodEffigyCopied = true
    for (const field of ['card_faces', 'specializeFaceIndex', 'isTransformed']) delete copy[field]
    return undefined
  },
  // Imposter Mech: the spell's card becomes a copy of the opponent's creature
  // named by `card`, as an artifact Vehicle with "Crew 3".
  imposterMechCopiedCreature: (ctx, step) => {
    if (step.card === 'decline') return undefined
    const target = findBattlefieldCard(ctx.seats, step.card)
    const copy = ctx.stackObject.cardSnapshot
    if (!target || !copy) return undefined
    const faceIndex = Number.isSafeInteger(target.card.specializeFaceIndex) ? target.card.specializeFaceIndex
      : target.card.isTransformed === true ? 1 : 0
    const face = target.card.card_faces?.[faceIndex]
    const [types] = (face?.type_line ?? target.card.type_line ?? '').split(/\s+[—-]\s+/, 2)
    const artifactTypes = types.split(/\s+/).filter((type) => type.toLocaleLowerCase('en') === 'artifact')
    if (artifactTypes.length === 0) artifactTypes.push('Artifact')
    const oracle = face?.oracle_text ?? target.card.oracle_text ?? ''
    copy.name = face?.name ?? target.card.name
    copy.type_line = `${artifactTypes.join(' ')} — Vehicle`
    copy.mana_cost = face?.mana_cost ?? target.card.mana_cost
    copy.cmc = target.card.cmc
    copy.colors = structuredClone(face?.colors ?? target.card.colors ?? [])
    copy.keywords = structuredClone(face?.keywords ?? target.card.keywords ?? [])
    copy.keywordValues = structuredClone(target.card.keywordValues ?? {})
    copy.keywordCosts = structuredClone(target.card.keywordCosts ?? {})
    copy.power = face?.power ?? target.card.power
    copy.toughness = face?.toughness ?? target.card.toughness
    copy.oracle_text = `${oracle}${oracle ? '\n' : ''}Crew 3`
    copy.imposterMechCopied = true
    for (const field of ['card_faces', 'specializeFaceIndex', 'isTransformed']) delete copy[field]
    return undefined
  },
  // Cursed Mirror: it becomes a copy of the creature named by `card`, with
  // haste, until end of turn.
  cursedMirrorCopiedCreature: (ctx, step) => {
    if (step.card === 'decline') return undefined
    const { seats, turnState, stackObject } = ctx
    const target = findBattlefieldCard(seats, step.card)
    if (!target) return undefined
    const characteristics = deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
    if (!isCreature(target.card, characteristics)) return undefined
    const copiable = copiableCharacteristics(seats, turnState, target.card)
    getRuntimeArray(turnState, 'continuousEffects').push({ id: randomUUID(), targetCardId: stackObject.sourceCardId,
      duration: 'untilEndOfTurn', layer: 'copy',
      operation: { type: 'copyCharacteristics', typeLine: copiable.typeLine, power: copiable.power ?? 0,
        toughness: copiable.toughness ?? 0, colors: copiable.colors ?? [],
        keywords: [...new Set([...(copiable.keywords ?? []), 'Haste'])],
        allCreatureTypes: copiable.allCreatureTypes === true },
      timestamp: turnState.nextEffectTimestamp ?? 1 })
    turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
    return undefined
  },
  // Nexus of Becoming: exile the artifact or creature card named by `card`
  // from hand and create a 3/3 Golem artifact creature token copy of it.
  nexusCopyCreated: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const handIndex = controller?.handCards?.findIndex((card) => card.id === step.card) ?? -1
    const sourceCard = handIndex >= 0 ? controller.handCards[handIndex] : null
    if (!controller || !sourceCard) return undefined
    const characteristics = deriveCardCharacteristics(sourceCard, turnState.continuousEffects ?? [], seats, turnState)
    const baseTypeLine = characteristics.typeLine
    const [baseTypes, baseSubtypes = ''] = baseTypeLine.split(/\s+[—-]\s+/, 2)
    if (!/\b(?:Artifact|Creature)\b/i.test(baseTypes)) return undefined
    sourceCard.ownerSeatId ??= controller.id
    const moved = moveCardToExile(seats, {
      id: sourceCard.id,
      sourceZone: 'hand',
      sourceSeatId: controller.id,
      targetSeatId: controller.id,
    })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-exiled', seatId: controller.id, cardId: sourceCard.id,
      cardName: sourceCard.name, sourceCardId: stackObject.sourceCardId })
    const typeNames = new Set(baseTypes.trim().split(/\s+/))
    typeNames.add('Artifact')
    typeNames.add('Creature')
    const subtypes = new Set(baseSubtypes.trim().split(/\s+/).filter(Boolean))
    subtypes.add('Golem')
    const position = findAvailableBattlefieldPosition(controller)
    const token = { ...structuredClone(sourceCard), id: randomUUID(), ownerSeatId: controller.id,
      type_line: `Token ${[...typeNames].join(' ')} — ${[...subtypes].join(' ')}`,
      power: 3, toughness: 3, colors: [], isToken: true, isFlipped: false,
      isTransformed: false, isMorphedFaceDown: false, isDisguisedFaceDown: false,
      isCloakedFaceDown: false, isManifestedFaceDown: false, isRenowned: false,
      isMonstrous: false, rotation: 0, damageMarked: 0, deathtouchDamageMarked: false,
      enteredTurnNumber: turnState.turnNumber, x: position.x, y: position.y }
    for (const field of Object.keys(token)) {
      if (/Counters$/.test(field) && Number.isSafeInteger(token[field])) delete token[field]
    }
    for (const field of ['plusOneCounters', 'minusOneCounters', 'counters', 'attachedToCardId',
      'attachedToSeatId', 'attacking', 'blocking', 'faceDown', 'isFaceDown']) delete token[field]
    controller.battlefieldCards ??= []
    controller.battlefieldCards.push(token)
    controller.battlefieldCount = controller.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: token.id, seatId: controller.id,
      cardName: token.name, typeLine: token.type_line, scryfallUri: token.scryfall_uri },
    { type: 'token-created', cardId: token.id, seatId: controller.id, cardName: token.name })
    return undefined
  },
  // Prototype Portal: exile the artifact card named by `card` from hand,
  // imprinted on the source.
  prototypePortalImprinted: (ctx, step) => {
    const { seats, stackObject } = ctx
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)?.card
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const handIndex = controller?.handCards?.findIndex((card) => card.id === step.card) ?? -1
    const selected = handIndex >= 0 ? controller.handCards[handIndex] : null
    if (!source || !controller || !selected
      || !/\bArtifact\b/i.test((selected.type_line ?? '').split('//', 1)[0])) return undefined
    selected.ownerSeatId ??= controller.id
    selected.exiledWithCardId = source.id
    const moved = moveCardToExile(seats, {
      id: selected.id,
      sourceZone: 'hand',
      sourceSeatId: controller.id,
      targetSeatId: controller.id,
    })
    if (!moved.ok) return moved.error
    source.imprintedCardId = selected.id
    ctx.events.push({ type: 'card-exiled', seatId: controller.id, cardId: selected.id,
      cardName: selected.name, sourceCardId: source.id })
    return undefined
  },
  // Augment: the spell's card joins the Host named by `card`; if that is no
  // longer a Host creature you control, the card returns to its owner's hand.
  augmentedHost: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const target = findBattlefieldCard(seats, step.card)
    const characteristics = target
      ? deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState) : null
    if (!target || target.seat.id !== stackObject.controllerSeatId || !isCreature(target.card, characteristics)
      || !hasCreatureSubtype(target.card, 'Host', characteristics)) {
      returnAugmentCardToHand(seats, stackObject)
      return undefined
    }
    const component = structuredClone(stackObject.cardSnapshot)
    component.ownerSeatId = Number.isSafeInteger(component.ownerSeatId) ? component.ownerSeatId : stackObject.ownerSeatId
    delete component.augmentStack
    target.card.augmentStack ??= []
    target.card.augmentStack.push(component)
    delete stackObject.augmentFromHand
    ctx.events.push({ type: 'permanent-augmented', cardId: target.card.id, seatId: target.seat.id,
      componentCardId: component.id, componentCardName: component.name })
    return undefined
  },
  // Specialize: the permanent named by `card` takes face data.faceIndex.
  specialized: (ctx, step) => {
    const data = step.data ?? {}
    const source = findBattlefieldCard(ctx.seats, step.card)
    if (!source || source.card.specializePending !== true || source.seat.id !== ctx.stackObject.controllerSeatId
      || data.faceIndex >= (source.card.card_faces?.length ?? 0)) return undefined
    source.card.specializeFaceIndex = data.faceIndex
    delete source.card.specializePending
    const face = source.card.card_faces[data.faceIndex]
    for (const key of ['name', 'type_line', 'oracle_text', 'power', 'toughness']) {
      if (typeof face[key] === 'string') source.card[key] = face[key]
    }
    if (Array.isArray(face.colors)) source.card.colors = [...face.colors]
    if (Array.isArray(face.keywords)) source.card.keywords = [...face.keywords]
    if (face.keywordValues && typeof face.keywordValues === 'object') source.card.keywordValues = structuredClone(face.keywordValues)
    if (face.keywordCosts && typeof face.keywordCosts === 'object') source.card.keywordCosts = structuredClone(face.keywordCosts)
    const faceImageUrl = face.image_uris?.grid ?? face.image_uris?.normal ?? face.image_uris?.jpeg
    if (typeof faceImageUrl === 'string') source.card.imageUrl = faceImageUrl
    ctx.events.push({ type: 'permanent-specialized', cardId: source.card.id, seatId: source.seat.id, color: data.color,
      faceIndex: data.faceIndex })
    return undefined
  },
  // Craft: the permanent named by `card` transforms.
  crafted: (ctx, step) => {
    const source = findBattlefieldCard(ctx.seats, step.card)
    if (!source || (source.card.card_faces?.length ?? 0) < 2) return undefined
    source.card.isTransformed = true
    ctx.events.push({ type: 'permanent-transformed', cardId: source.card.id, seatId: source.seat.id, cardName: source.card.name })
    return undefined
  },
  // B2: Craft (702.167a): the card named by `card`, exiled as the cost, returns to the
  // battlefield transformed under its owner's control (a new object); the materials
  // still in exile (data.materialIds) are the exiled cards used to craft it (702.167c).
  craftReturned: (ctx, step) => {
    const { seats, turnState } = ctx
    const exileSeat = seats.find((seat) => seat.exileCards?.some((card) => card.id === step.card))
    const card = exileSeat?.exileCards.find((item) => item.id === step.card)
    if (!exileSeat || !card || (card.card_faces?.length ?? 0) < 2) return undefined
    const owner = seats.find((seat) => seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id))
    if (!owner || owner.isEliminated) return undefined
    const error = returnExiledCardToBattlefield(seats, turnState, exileSeat, card, owner, false, ctx.events, 0, true)
    if (error) return error
    const returned = owner.battlefieldCards.find((item) => item.id === card.id)
    if (!returned) return undefined
    returned.craftedExits = returned.battlefieldExits ?? 0
    const materialIds = new Set(Array.isArray(step.data?.materialIds) ? step.data.materialIds : [])
    for (const seat of seats) {
      for (const material of seat.exileCards ?? []) {
        if (!materialIds.has(material.id)) continue
        material.craftedIntoCardId = returned.id
        material.craftedIntoExits = returned.craftedExits
      }
    }
    return undefined
  },
  // Extraplanar Lens: the controller's land named by `card` is exiled,
  // linked to the source, which records the land's name.
  landImprintedFromBattlefield: (ctx, step) => {
    const { seats, stackObject } = ctx
    const target = findBattlefieldCard(seats, step.card)
    if (!target || target.seat.id !== stackObject.controllerSeatId || !/\bLand\b/i.test(target.card.type_line ?? '')) {
      return undefined
    }
    const owner = seats.find((seat) => seat.id === (Number.isSafeInteger(target.card.ownerSeatId)
      ? target.card.ownerSeatId : target.seat.id) && !seat.isEliminated)
    if (!owner) return 'The owner of the land to imprint is no longer at the table.'
    const landName = target.card.name
    // The common battlefield exile (counters, attachments, tokens, events).
    const exiled = exilePermanentForRules(seats, ctx.turnState, target.card.id)
    if (!exiled) return undefined
    const exiledCard = seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === target.card.id)
    if (exiledCard && exiledCard.isToken !== true) linkExiledCard(exiledCard, stackObject)
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)?.card
    if (source) source.extraplanarLensImprintedLandName = landName
    ctx.events.push({ ...exiled.event, sourceCardId: stackObject.sourceCardId })
    return undefined
  },
  // Imprint: the hand card named by `card` is exiled, linked to the source.
  // With data.recordOnSource, the source records the imprinted card and its
  // colors. 'decline' does nothing.
  cardImprintedFromHand: (ctx, step) => {
    if (step.card === 'decline') return undefined
    const { seats, stackObject } = ctx
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const card = controller?.handCards?.find((item) => item.id === step.card)
    if (!card) return 'The chosen card is no longer in your hand.'
    const owner = seats.find((seat) => seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controller.id))
    if (!owner) return 'The chosen card owner is no longer at the table.'
    const moved = moveCardToExile(seats, { id: card.id, sourceZone: 'hand', sourceSeatId: controller.id, targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    linkExiledCard(card, stackObject)
    if (step.data?.recordOnSource === true) {
      const source = findBattlefieldCard(seats, stackObject.sourceCardId)?.card
        ?? (stackObject.cardSnapshot?.id === stackObject.sourceCardId ? stackObject.cardSnapshot : null)
      if (source) {
        source.imprintedCardId = card.id
        source.imprintedCardColors = [...(card.colors ?? [])]
      }
    }
    ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: card.id, sourceCardId: stackObject.sourceCardId })
    return undefined
  },
}
