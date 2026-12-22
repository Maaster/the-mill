// Grounded card inspector and Oracle-text lookup tools for the Rules Judge Bot.

import { isFaceDownInExile } from '../engine/exile-and-escape-helpers.mjs'
import { deriveCardCharacteristics } from '../rules-characteristics.mjs'
import { summarizeAppliedContinuousEffects } from '../table-view.mjs'
import {
  canViewerSeeBattlefieldCardIdentity,
  canViewerSeeExileCardIdentity,
  canViewerSeeLocatedCard,
  findCardInGame,
  HIDDEN_OR_NOT_FOUND_REASON,
  isPublicScope,
} from './visibility.mjs'

function formatCatalogCard(catalogCard) {
  if (!catalogCard) return null
  const faces = Array.isArray(catalogCard.card_faces) && catalogCard.card_faces.length > 0
    ? catalogCard.card_faces.map((f) => ({
        name: f.name,
        manaCost: f.mana_cost ?? undefined,
        typeLine: f.type_line ?? undefined,
        oracleText: f.oracle_text ?? undefined,
        ...(f.power !== undefined && f.toughness !== undefined ? { pt: `${f.power}/${f.toughness}` } : {}),
        ...(f.loyalty !== undefined ? { loyalty: f.loyalty } : {}),
        ...(f.defense !== undefined ? { defense: f.defense } : {}),
      }))
    : undefined
  return {
    name: catalogCard.name,
    manaCost: catalogCard.mana_cost ?? undefined,
    cmc: catalogCard.cmc ?? undefined,
    typeLine: catalogCard.type_line ?? undefined,
    oracleText: catalogCard.oracle_text ?? undefined,
    ...(catalogCard.power !== undefined && catalogCard.power !== null && catalogCard.toughness !== undefined && catalogCard.toughness !== null ? { pt: `${catalogCard.power}/${catalogCard.toughness}` } : {}),
    ...(catalogCard.loyalty !== undefined && catalogCard.loyalty !== null ? { loyalty: catalogCard.loyalty } : {}),
    ...(catalogCard.defense !== undefined && catalogCard.defense !== null ? { defense: catalogCard.defense } : {}),
    keywords: Array.isArray(catalogCard.keywords) && catalogCard.keywords.length > 0 ? catalogCard.keywords : undefined,
    colors: Array.isArray(catalogCard.colors) && catalogCard.colors.length > 0 ? catalogCard.colors : undefined,
    ...(faces ? { faces } : {}),
  }
}

function findLinkedCards(seats, turnState, viewerSeatId, sourceCard) {
  if (!sourceCard?.id) return []
  const linked = []
  for (const seat of seats ?? []) {
    // Attached permanents (auras/equipment/fortifications)
    for (const perm of seat.battlefieldCards ?? []) {
      if (perm.attachedToCardId === sourceCard.id) {
        const visible = canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, perm)
        linked.push({
          relation: 'attached_to_this',
          id: perm.id,
          name: visible ? perm.name : 'Face-down permanent',
          ...(visible ? {} : { hidden: true, faceDown: true }),
          zone: 'battlefield',
        })
      }
      if (sourceCard.attachedToCardId && perm.id === sourceCard.attachedToCardId) {
        const visible = canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, perm)
        linked.push({
          relation: 'this_attached_to',
          id: perm.id,
          name: visible ? perm.name : 'Face-down permanent',
          ...(visible ? {} : { hidden: true, faceDown: true }),
          zone: 'battlefield',
        })
      }
      if (sourceCard.pairedCardId && perm.id === sourceCard.pairedCardId) {
        const visible = canViewerSeeBattlefieldCardIdentity(seats, turnState, viewerSeatId, seat, perm)
        linked.push({
          relation: 'soulbond_paired',
          id: perm.id,
          name: visible ? perm.name : 'Face-down permanent',
          ...(visible ? {} : { hidden: true, faceDown: true }),
          zone: 'battlefield',
        })
      }
    }
    // Linked exiled cards (Hideaway, Oblivion Ring / exiledWithCardId)
    for (const ex of seat.exileCards ?? []) {
      const isHideawayLink = ex.hideawaySourceCardId === sourceCard.id
      const isExileLink = ex.exiledWithCardId === sourceCard.id
      if (!isHideawayLink && !isExileLink) continue
      const visible = canViewerSeeExileCardIdentity(seats, turnState, viewerSeatId, ex)
      linked.push({
        relation: isHideawayLink ? 'hideaway_exiled_card' : 'exiled_with_this',
        id: ex.id,
        name: visible ? ex.name : 'Face-down exiled card',
        hidden: !visible,
        faceDown: isFaceDownInExile(ex),
        zone: 'exile',
      })
    }
  }
  return linked
}

export function inspectCardForJudge({
  seats = [],
  turnState = {},
  viewerSeatId = null,
  cardCatalog = null,
  cardId,
} = {}) {
  const located = findCardInGame(seats, turnState, cardId)
  if (!located) {
    return { found: false, visible: false, error: HIDDEN_OR_NOT_FOUND_REASON }
  }
  const access = canViewerSeeLocatedCard(seats, turnState, viewerSeatId, located)
  if (!access.visible) {
    if (located.zone === 'hand' || located.zone === 'sideboard' || located.zone === 'libraryTop') {
      return {
        found: false,
        visible: false,
        error: access.reason,
      }
    }
    return {
      found: true,
      visible: false,
      scope: isPublicScope(viewerSeatId) ? 'public' : 'private',
      zone: located.zone,
      error: access.reason,
    }
  }

  const { card, seat, zone, stackObject } = located
  const cardName = card?.name ?? stackObject?.label ?? 'Unknown card'
  const catalogCard = cardCatalog?.findPlayableCardByName?.(cardName) ?? null
  const printed = formatCatalogCard(catalogCard) ?? {
    name: cardName,
    manaCost: card?.mana_cost ?? undefined,
    typeLine: card?.type_line ?? undefined,
    oracleText: card?.oracle_text ?? undefined,
    ...(card?.power !== undefined && card?.toughness !== undefined ? { pt: `${card.power}/${card.toughness}` } : {}),
    ...(card?.loyalty !== undefined ? { loyalty: card.loyalty } : {}),
    ...(card?.defense !== undefined ? { defense: card.defense } : {}),
    keywords: Array.isArray(card?.keywords) && card.keywords.length > 0 ? card.keywords : undefined,
  }

  let derived = null
  let activeEffects = []
  if (zone === 'battlefield' && card && turnState?.rulesEnabled !== false) {
    try {
      const applied = []
      const d = deriveCardCharacteristics(card, turnState?.continuousEffects ?? [], seats, turnState, { collectAppliedEffects: applied })
      derived = {
        name: d.name,
        typeLine: d.typeLine,
        ...(d.power !== null && d.toughness !== null ? { pt: `${d.power}/${d.toughness}`, power: d.power, toughness: d.toughness } : {}),
        colors: d.colors ?? [],
        keywords: d.keywords ?? [],
        abilitiesRemoved: Boolean(d.abilitiesRemoved),
        doesNotUntap: Boolean(d.doesNotUntap),
      }
      activeEffects = summarizeAppliedContinuousEffects(applied, seats)
    } catch {
      derived = null
    }
  }

  const linkedCards = card ? findLinkedCards(seats, turnState, viewerSeatId, card) : []

  return {
    found: true,
    visible: true,
    scope: isPublicScope(viewerSeatId) ? 'public' : 'private',
    id: card?.id ?? stackObject?.id ?? cardId,
    name: cardName,
    zone,
    ownerSeatId: seat?.id ?? null,
    ownerName: seat?.playerName ?? (seat ? `Player ${seat.id}` : null),
    ...(zone === 'battlefield' && card ? {
      tapped: (card.rotation ?? 0) !== 0,
      damageMarked: card.damageMarked ?? 0,
      namedCard: card.namedCard ?? undefined,
      chosenCreatureType: card.chosenCreatureType ?? undefined,
      chosenColor: card.chosenColor ?? undefined,
    } : {}),
    printed,
    ...(derived ? { derived } : {}),
    ...(activeEffects.length > 0 ? { activeEffects } : {}),
    ...(linkedCards.length > 0 ? { linkedCards } : {}),
  }
}

export function lookupCardOracleForJudge(cardCatalog, queryName) {
  const query = String(queryName ?? '').trim()
  if (!query) return { found: false, error: 'Card name is required.' }
  if (!cardCatalog) return { found: false, error: 'Card catalog is not available.' }

  let card = cardCatalog.findPlayableCardByName?.(query) ?? null
  if (!card && typeof cardCatalog.findCardsByNameFragment === 'function') {
    const hits = cardCatalog.findCardsByNameFragment(query)
    if (Array.isArray(hits) && hits.length > 0) {
      const lower = query.toLowerCase()
      card = hits.find((h) => h.name?.toLowerCase() === lower)
        ?? hits.find((h) => h.name?.toLowerCase().startsWith(lower))
        ?? hits[0]
    }
  }

  if (!card) {
    return { found: false, error: `No card matching "${query}" was found in the local card catalog.` }
  }
  return {
    found: true,
    card: formatCatalogCard(card),
  }
}
