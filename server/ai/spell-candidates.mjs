// Multi-zone, multi-face, optional-cost, alternate-cost, and multi-target
// spell-casting candidate generator for `candidate-actions.mjs`.
// Preserves fast 1-candidate-per-spell deterministic behavior by default while
// fanning out bounded high-leverage variants when `options.expandCandidates === true`.

import {
  estimateTotalAvailableMana,
  parseManaCostString,
  solveManaForCost,
} from './mana-solver.mjs'
import {
  hasKeyword,
  isArtifact,
  isCreature,
  isEnchantment,
  isLand,
  isPlaneswalker,
  isSorcerySpeedWindow,
  isStackEmpty,
} from './ai-card-helpers.mjs'
import { analyzeCardSemantics } from './card-semantics.mjs'
import {
  buildAdditionalCostPayments,
  mergeManaCosts,
  planSpellCast,
  planSpellCastVariants,
} from './spell-casting-planner.mjs'

function getFlashbackCost(card, summary, turnState) {
  if (summary?.flashbackCost !== undefined) return summary.flashbackCost
  if (card?.graveyardFlashbackGrant?.grantedAtTurnNumber === turnState?.turnNumber
    && card.graveyardFlashbackGrant.manaCost !== undefined) {
    return card.graveyardFlashbackGrant.manaCost
  }
  const kwCost = card?.keywordCosts?.Flashback ?? card?.keywordCosts?.flashback
  if (kwCost !== undefined) return kwCost
  const text = [
    card?.oracle_text,
    ...(card?.card_faces ?? []).map((f) => f?.oracle_text),
  ].filter((v) => typeof v === 'string').join('\n')
  const match = text.match(/\bFlashback\b(?:—|-|\s+)([^\n(]+)/i)
  if (match) {
    const symbols = match[1].trim().match(/\{[^}]+\}/g)
    if (symbols && symbols.length > 0) return symbols.join('')
  }
  return card?.mana_cost ?? ''
}

function pickBargainFodder(seat, sourceCardId) {
  const bf = (seat?.battlefieldCards ?? []).filter((c) => {
    if (!c || c.id === sourceCardId || c.isFlipped) return false
    if (seat.commanderCard?.id === c.id || seat.partnerCommanderCard?.id === c.id) return false
    return c.isToken === true || isArtifact(c) || isEnchantment(c)
  })
  if (bf.length === 0) return null
  // Prefer non-creature utility tokens (Treasure/Clue/Food/Blood/Map), then small tokens, then cheap non-mana trinkets
  const score = (c) => {
    if (c.isToken && !isCreature(c)) return 0
    if (c.isToken) return 1 + Math.max(0, Number(c.power ?? 1))
    const isManaRock = (c.landManaAbilityOptions?.length ?? 0) > 0 || (c.landManaOptions?.length ?? 0) > 0
    if (isManaRock) return 12 + Number(c.cmc ?? 2)
    return 4 + Number(c.cmc ?? 2)
  }
  bf.sort((a, b) => score(a) - score(b))
  // Avoid sacrificing high-value non-tokens
  return score(bf[0]) <= 7 ? bf[0] : null
}

function pickEscapeExileCardIds(seat, sourceCardId, exileCount) {
  if (!Number.isSafeInteger(exileCount) || exileCount <= 0) return []
  const pool = (seat?.graveyardCards ?? []).filter((c) => c && c.id !== sourceCardId)
  if (pool.length < exileCount) return null
  const score = (c) => {
    const rs = c.rulesSpell
    const hasGyUse = Boolean(rs?.flashback || rs?.escapeCost || rs?.disturb || rs?.selfCastZone === 'graveyard' || c.rulesKeywordAbilities?.unearth)
    return (hasGyUse ? 10 : 0) + Number(c.cmc ?? 0) * 0.1
  }
  pool.sort((a, b) => score(a) - score(b))
  return pool.slice(0, exileCount).map((c) => c.id)
}

function pickDelveCardIds(seat, sourceCardId, maxDelve) {
  if (maxDelve <= 0) return []
  const pool = (seat?.graveyardCards ?? []).filter((c) => {
    if (!c || c.id === sourceCardId) return false
    const rs = c.rulesSpell
    return !(rs?.flashback || rs?.escapeCost || rs?.disturb || rs?.selfCastZone === 'graveyard')
  })
  return pool.slice(0, maxDelve).map((c) => c.id)
}

function pickHandDiscardFodder(seat, sourceCardId, { requireLand = false, minHandSize = 3 } = {}) {
  const hand = (seat?.handCards ?? []).filter((c) => c && c.id !== sourceCardId)
  if (hand.length < minHandSize) return null
  const eligible = requireLand ? hand.filter((c) => isLand(c)) : hand
  if (eligible.length === 0) return null
  const score = (c) => {
    const rs = c.rulesSpell
    if (!requireLand && (rs?.flashback || rs?.madness || rs?.escapeCost || rs?.disturb)) return -2
    if (isLand(c)) return 0
    return 3 + Number(c.cmc ?? 0) * 0.2
  }
  eligible.sort((a, b) => score(a) - score(b))
  return eligible[0]
}

function getFaceDownCastMode(card, summary) {
  if (summary?.castOnlyFaceDown === true) return 'disguise'
  const hasMorph = Boolean(summary?.morphCost || card?.rulesKeywordAbilities?.morph || hasKeyword(card, 'Morph') || hasKeyword(card, 'Megamorph'))
  if (hasMorph) return 'morph'
  const hasDisguise = Boolean(summary?.disguiseCost || card?.rulesKeywordAbilities?.disguise || hasKeyword(card, 'Disguise'))
  if (hasDisguise) return 'disguise'
  return null
}

function computeBaseCastWeight(card, sourceZone, plannedSummary, stackEmpty) {
  if (sourceZone === 'commander') return 40
  if (isCreature(card)) return 35
  if (isArtifact(card) || isPlaneswalker(card) || isEnchantment(card)) return 30
  if (plannedSummary?.speed === 'instant' && stackEmpty) return 12
  return 25
}

function collectZoneSpellEntries(seats, turnState, seat) {
  const entries = []

  for (const card of seat.handCards ?? []) {
    const hasFaceDown = getFaceDownCastMode(card, card.rulesSpell) !== null
    if (card.rulesSpell || hasFaceDown) {
      entries.push({ card, sourceZone: 'hand', extraGeneric: 0 })
    }
  }

  if (seat.commanderCard?.rulesSpell) {
    const casts = Math.max(
      Number(seat.commanderCount ?? 0),
      Number(seat.commanderCastCounts?.[seat.commanderCard.id] ?? 0),
      Number(seat.commanderCard.battlefieldExits ?? 0),
    )
    entries.push({
      card: seat.commanderCard,
      sourceZone: 'commander',
      extraGeneric: 2 * casts,
    })
  }
  if (seat.partnerCommanderCard?.rulesSpell) {
    const casts = Math.max(
      Number(seat.partnerCount ?? 0),
      Number(seat.commanderCastCounts?.[seat.partnerCommanderCard.id] ?? 0),
      Number(seat.partnerCommanderCard.battlefieldExits ?? 0),
    )
    entries.push({
      card: seat.partnerCommanderCard,
      sourceZone: 'commander',
      extraGeneric: 2 * casts,
    })
  }

  for (const card of seat.graveyardCards ?? []) {
    const rs = card.rulesSpell
    const hasFlashback = Boolean(
      rs?.flashback
      || hasKeyword(card, 'Flashback')
      || card.graveyardFlashbackGrant?.grantedAtTurnNumber === turnState.turnNumber,
    )
    if (!rs && !hasFlashback) continue

    if (rs?.graveyardCastPermitted) {
      entries.push({ card, sourceZone: 'graveyardPermission', extraGeneric: 0 })
    } else if (rs?.selfCastZone === 'graveyard') {
      const payments = Array.isArray(rs.selfCastCosts) && rs.selfCastCosts.length > 0
        ? buildAdditionalCostPayments(seat, card.id, rs.selfCastCosts)
        : undefined
      if (payments !== null) {
        entries.push({
          card,
          sourceZone: 'graveyard',
          extraGeneric: 0,
          overrideCost: rs.selfCastCost,
          ...(payments ? { extraPayload: { costs: { payments } } } : {}),
        })
      }
    } else if (hasFlashback) {
      const fbPayments = Array.isArray(rs?.flashbackCosts) && rs.flashbackCosts.length > 0
        ? buildAdditionalCostPayments(seat, card.id, rs.flashbackCosts)
        : undefined
      if (fbPayments !== null) {
        entries.push({
          card,
          sourceZone: 'graveyard',
          extraGeneric: 0,
          overrideCost: getFlashbackCost(card, rs, turnState),
          summaryFallback: rs ?? { speed: /\bInstant\b/i.test(card.type_line ?? '') ? 'instant' : 'sorcery', flashback: true },
          ...(fbPayments ? { extraPayload: { costs: { payments: fbPayments } } } : {}),
        })
      }
    } else if (rs?.disturb && rs.disturbCost) {
      entries.push({
        card,
        sourceZone: 'disturb',
        extraGeneric: 0,
        overrideCost: rs.disturbCost,
      })
    } else if (rs?.escapeCost && Number.isSafeInteger(rs.escapeExileCount)) {
      const escapeCardIds = pickEscapeExileCardIds(seat, card.id, rs.escapeExileCount)
      if (escapeCardIds) {
        entries.push({
          card,
          sourceZone: 'escape',
          extraGeneric: 0,
          overrideCost: rs.escapeCost,
          extraPayload: { escapeCardIds },
        })
      }
    } else if (rs?.aftermathCost && Array.isArray(rs.splitFaces) && rs.splitFaces[1]) {
      entries.push({
        card,
        sourceZone: 'aftermath',
        extraGeneric: 0,
        overrideCost: rs.aftermathCost,
        extraPayload: { splitFaceIndex: 1 },
      })
    } else if (rs?.retrace) {
      const landDiscard = pickHandDiscardFodder(seat, card.id, { requireLand: true, minHandSize: 2 })
      if (landDiscard) {
        entries.push({
          card,
          sourceZone: 'retrace',
          extraGeneric: 0,
          extraPayload: { discardCardId: landDiscard.id },
        })
      }
    } else if (rs?.jumpStart) {
      const discard = pickHandDiscardFodder(seat, card.id, { requireLand: false, minHandSize: 3 })
      if (discard) {
        entries.push({
          card,
          sourceZone: 'jumpStart',
          extraGeneric: 0,
          extraPayload: { discardCardId: discard.id },
        })
      }
    }
  }

  for (const owner of seats) {
    for (const card of owner.exileCards ?? []) {
      const rs = card.rulesSpell
      if (!rs) continue

      if (owner.id === seat.id && card.airbendCastPermission?.ownerSeatId === seat.id) {
        entries.push({ card, sourceZone: 'airbend', extraGeneric: 0, overrideCost: { generic: 2 } })
        continue
      }
      if (owner.id === seat.id
        && card.isForetoldFaceDown === true
        && card.foretoldBySeatId === seat.id
        && Number.isSafeInteger(card.foretoldTurnNumber)
        && (turnState.turnNumber ?? 0) > card.foretoldTurnNumber) {
        const reducedCost = Number.isSafeInteger(card.foretoldCostReduction)
          ? mergeManaCosts(card.mana_cost ?? '', null, { genericReduction: card.foretoldCostReduction }).cost
          : undefined
        entries.push({
          card,
          sourceZone: 'foretell',
          extraGeneric: 0,
          overrideCost: rs.foretellCost ?? reducedCost ?? card.mana_cost,
        })
        continue
      }
      if (owner.id === seat.id
        && Number.isSafeInteger(card.warpReadyTurnNumber)
        && (turnState.turnNumber ?? 0) >= card.warpReadyTurnNumber
        && (card.ownerSeatId === undefined || card.ownerSeatId === seat.id)) {
        entries.push({ card, sourceZone: 'warp', extraGeneric: 0 })
        continue
      }
      if (owner.id === seat.id && turnState.activeSeatId === seat.id && card.ubaMaskPermissionTurnNumber === turnState.turnNumber) {
        entries.push({ card, sourceZone: 'ubaMask', extraGeneric: 0 })
        continue
      }
      if (rs.selfCastZone === 'exile' && owner.id === seat.id) {
        entries.push({ card, sourceZone: 'exile', extraGeneric: 0, overrideCost: rs.selfCastCost })
        continue
      }
      const hasLandImpulse = card.landImpulsePermission?.controllerSeatId === seat.id
      const hasExilePlay = Array.isArray(card.exilePlaySeatIds) && card.exilePlaySeatIds.includes(seat.id)
      if ((hasLandImpulse || hasExilePlay) && !isLand(card)) {
        const isFreePermission = card.landImpulsePermission?.free === true
        entries.push({
          card,
          sourceZone: hasLandImpulse ? 'landImpulse' : 'exile',
          // Note: when server table-view sets exilePlaySeatIds via exilePlayStatic, server accepts 'landImpulse';
          // unit tests without landImpulsePermission may check sourceZone 'exile' or 'landImpulse'.
          // When landImpulsePermission is absent and selfCastZone !== 'exile', server castSpell expects 'landImpulse'.
          serverSourceZone: (hasLandImpulse || rs.selfCastZone !== 'exile') ? 'landImpulse' : 'exile',
          extraGeneric: 0,
          free: isFreePermission,
        })
      }
    }
  }

  if (seat.canPlayTopCard && seat.libraryTopCard?.rulesSpell) {
    entries.push({ card: seat.libraryTopCard, sourceZone: 'libraryTop', extraGeneric: 0 })
  }
  if (seat.canPlayFromSideboard) {
    for (const card of seat.sideboardCards ?? []) {
      if (card.rulesSpell && !isLand(card)) {
        entries.push({ card, sourceZone: 'sideboard', extraGeneric: 0 })
      }
    }
  }

  return entries
}

export function getCastSpellActions(seats, turnState, seat, rng, failedKeys, options = {}) {
  const actions = []
  const expand = options.expandCandidates === true
  const maxVariantsPerSpell = Math.max(1, Number(options.maxVariantsPerSpell ?? 4))
  const stackEmpty = isStackEmpty(turnState)
  const canSorcery = isSorcerySpeedWindow(turnState, seat.id, { requirePriority: false })
  const maxMana = estimateTotalAvailableMana(seats, seat, turnState)

  const entries = collectZoneSpellEntries(seats, turnState, seat)

  const pushAction = ({
    card,
    sourceZone,
    payloadSourceZone = sourceZone,
    actionKey,
    planned,
    labelSuffix = '',
    weightBoost = 0,
    variantMeta = null,
  }) => {
    if (failedKeys.has(actionKey)) return false
    const baseWeight = computeBaseCastWeight(card, sourceZone, planned.summary, stackEmpty)
    const semantics = analyzeCardSemantics(card)
    actions.push({
      kind: 'cast-spell',
      event: 'cast-rule-spell',
      payload: {
        cardId: card.id,
        ...(payloadSourceZone !== 'hand' ? { sourceZone: payloadSourceZone } : {}),
        ...planned.initialTargets,
        ...planned.castOptions,
      },
      manaPlan: planned.manaPlan,
      actionKey,
      cardId: card.id,
      cardName: card.name,
      sourceZone: payloadSourceZone,
      semantics,
      ...(variantMeta ? { variantMeta } : {}),
      label: `Cast ${card.name}${labelSuffix} (${payloadSourceZone})`,
      weight: Math.max(1, baseWeight + weightBoost),
    })
    return true
  }

  for (const entry of entries) {
    const {
      card,
      sourceZone,
      serverSourceZone,
      extraGeneric,
      overrideCost,
      extraPayload,
      free = false,
      summaryFallback,
    } = entry
    const payloadZone = serverSourceZone ?? sourceZone
    const rawSummary = card.rulesSpell ?? summaryFallback
    const faceDownMode = sourceZone === 'hand' ? getFaceDownCastMode(card, rawSummary) : null

    // 1. Primary face / cost casts
    const canCastPrimaryNormal = Boolean(rawSummary)
      && !(rawSummary.noManaCost && !overrideCost && !free)
      && !rawSummary.castOnlyFaceDown

    if (canCastPrimaryNormal) {
      let primaryCostInput = overrideCost ?? card.mana_cost ?? ''
      let delvePayload = null

      // Support Delve discount when normal mana falls short
      if (!free && rawSummary.delve === true && (seat.graveyardCards?.length ?? 0) > 0) {
        const baseCheck = parseManaCostString(typeof primaryCostInput === 'string' ? primaryCostInput : '', { extraGeneric })
        const baseGeneric = typeof primaryCostInput === 'string' ? (baseCheck.cost.generic ?? 0) : Number(primaryCostInput?.generic ?? 0)
        if (baseGeneric > 0 && !solveManaForCost(seats, seat, primaryCostInput, { extraGeneric, turnState }).canPay) {
          const delveIds = pickDelveCardIds(seat, card.id, baseGeneric)
          if (delveIds.length > 0) {
            primaryCostInput = mergeManaCosts(primaryCostInput, null, { extraGeneric, genericReduction: delveIds.length }).cost
            delvePayload = { delveCardIds: delveIds }
          }
        }
      }

      const mergedExtraPayload = (extraPayload || delvePayload)
        ? { ...(extraPayload ?? {}), ...(delvePayload ?? {}) }
        : null
      const effectiveExtraGeneric = delvePayload ? 0 : extraGeneric

      if (!expand) {
        const legacyKey = `cast:${sourceZone}:${card.id}`
        if (!failedKeys.has(legacyKey)) {
          const planned = planSpellCast({
            seats,
            turnState,
            seat,
            card,
            summary: rawSummary,
            manaCostInput: primaryCostInput,
            sourceCardId: card.id,
            extraGeneric: effectiveExtraGeneric,
            free,
            requireTiming: true,
            canSorcery,
            stackEmpty,
            extraPayload: mergedExtraPayload,
            maxMana,
            rng,
          })
          if (planned) {
            pushAction({ card, sourceZone, payloadSourceZone: payloadZone, actionKey: legacyKey, planned })
          }
        }
      } else {
        let emittedForCard = 0
        const emitVariants = (costInput, subPayload, prefix, labelSuffix = '', weightBoost = 0, meta = null, cap = maxVariantsPerSpell) => {
          const remaining = maxVariantsPerSpell - emittedForCard
          if (remaining <= 0 && prefix === '') return
          const variants = planSpellCastVariants({
            seats,
            turnState,
            seat,
            card,
            summary: rawSummary,
            manaCostInput: costInput,
            sourceCardId: card.id,
            extraGeneric: subPayload?.delveCardIds ? 0 : extraGeneric,
            free,
            requireTiming: true,
            canSorcery,
            stackEmpty,
            extraPayload: subPayload,
            maxMana,
            maxVariants: Math.min(cap, Math.max(1, remaining)),
            variantPrefix: prefix,
            rng,
          })
          for (const v of variants) {
            const actionKey = `cast:${payloadZone}:${card.id}:${v.variantSuffix}`
            if (pushAction({
              card,
              sourceZone,
              payloadSourceZone: payloadZone,
              actionKey,
              planned: v,
              labelSuffix,
              weightBoost,
              variantMeta: { ...meta, variantSuffix: v.variantSuffix, xValue: v.xValue },
            })) {
              if (prefix === '') emittedForCard += 1
            }
          }
        }

        // Base cast variants (multi-target / modal / X breakpoints)
        emitVariants(primaryCostInput, mergedExtraPayload, '', '', 0, { mode: 'base' }, maxVariantsPerSpell)

        // Optional / Additional / Alternate cost variants (in hand or commander where legal)
        if (!free && (sourceZone === 'hand' || sourceZone === 'commander')) {
          const baseCost = overrideCost ?? card.mana_cost ?? ''

          // Kicker (`kickerCost`)
          if (rawSummary.kickerCost) {
            const kickedCost = mergeManaCosts(baseCost, rawSummary.kickerCost).cost
            emitVariants(kickedCost, { ...(extraPayload ?? {}), kicker: true }, 'kicker', ' [Kicked]', 6, { mode: 'kicker', kicked: true }, 2)
          }

          // Structured `optionalCosts` (`costs: { optional: [id], payments }`)
          if (Array.isArray(rawSummary.optionalCosts)) {
            for (const opt of rawSummary.optionalCosts) {
              if (!opt?.id || (opt.id === 'kicker' && rawSummary.kickerCost)) continue
              const parts = Array.isArray(opt.parts) ? opt.parts : []
              const manaParts = parts.map((p) => p?.mana).filter(Boolean)
              const allNonManaParts = [
                ...(rawSummary.additionalCosts ?? []),
                ...parts.filter((p) => !p?.mana),
              ]
              const payments = allNonManaParts.length > 0
                ? buildAdditionalCostPayments(seat, card.id, allNonManaParts)
                : []
              if (payments === null) continue
              const optCost = mergeManaCosts(baseCost, manaParts).cost
              const costsObj = {
                optional: [opt.id],
                ...(payments.length > 0 ? { payments } : {}),
              }
              emitVariants(optCost, { ...(extraPayload ?? {}), costs: costsObj }, `opt-${opt.id}`, ` [${opt.id}]`, 5, { mode: opt.id, optionalCostId: opt.id }, 2)
            }
          }

          // Offspring (`offspringCost`)
          if (rawSummary.offspringCost && isCreature(card)) {
            const offspringCost = mergeManaCosts(baseCost, rawSummary.offspringCost).cost
            emitVariants(offspringCost, { ...(extraPayload ?? {}), offspring: true }, 'offspring', ' [Offspring]', 7, { mode: 'offspring', offspring: true }, 1)
          }

          // Bargain (`bargain`)
          if (rawSummary.bargain === true) {
            const fodder = pickBargainFodder(seat, card.id)
            if (fodder) {
              emitVariants(
                primaryCostInput,
                { ...(mergedExtraPayload ?? {}), bargainSacrificeCardId: fodder.id },
                `bargain-${fodder.id}`,
                ` [Bargain: ${fodder.name}]`,
                5,
                { mode: 'bargain', bargainSacrificeCardId: fodder.id },
                2,
              )
            }
          }

          // Entwine (`entwineCost`)
          if (rawSummary.entwineCost && Array.isArray(rawSummary.modes) && rawSummary.modes.length > 1) {
            const entwineCost = mergeManaCosts(baseCost, rawSummary.entwineCost).cost
            emitVariants(entwineCost, { ...(extraPayload ?? {}), entwine: true }, 'entwine', ' [Entwine]', 8, { mode: 'entwine', entwine: true }, 1)
          }

          // Overload (`overloadCost`)
          if (rawSummary.overloadCost && sourceZone === 'hand') {
            emitVariants(rawSummary.overloadCost, { ...(extraPayload ?? {}), overload: true }, 'overload', ' [Overload]', 9, { mode: 'overload', overload: true }, 1)
          }

          // Hand-only alternative keyword costs (Evoke, Dash, Blitz, Warp, Impending, Prototype)
          if (sourceZone === 'hand') {
            const altKeywordSpecs = [
              ['evoke', rawSummary.evokeCost, 'Evoke', 2],
              ['dash', rawSummary.dashCost, 'Dash', 2],
              ['blitz', rawSummary.blitzCost, 'Blitz', 3],
              ['warp', rawSummary.warpCost, 'Warp', 2],
              ['impending', rawSummary.impendingCost, 'Impending', 2],
              ['prototype', rawSummary.prototypeCost, 'Prototype', 2],
            ]
            for (const [flagName, altCost, labelName, boost] of altKeywordSpecs) {
              if (!altCost) continue
              emitVariants(altCost, { ...(extraPayload ?? {}), [flagName]: true }, flagName, ` [${labelName}]`, boost, { mode: flagName, [flagName]: true }, 1)
            }
          }
        }
      }
    }

    // 2. Adventure / Omen / Vengeance spell face (`adventureFaceIndex: 1`)
    const advSummary = rawSummary?.spellFaces?.[1] ?? rawSummary?.adventureFace
    if (advSummary) {
      const isVengeance = advSummary.vengeance === true
      const advZoneLegal = isVengeance ? sourceZone === 'graveyard' : (sourceZone === 'hand' || sourceZone === 'commander')
      if (advZoneLegal) {
        const advCost = advSummary.manaCostText ?? advSummary.manaCost ?? rawSummary?.vengeanceCost ?? card.card_faces?.[1]?.mana_cost ?? ''
        if (!expand) {
          const advKey = `cast:${payloadZone}:${card.id}:adventure`
          if (!failedKeys.has(advKey)) {
            const planned = planSpellCast({
              seats,
              turnState,
              seat,
              card,
              summary: advSummary,
              manaCostInput: advCost,
              sourceCardId: card.id,
              extraGeneric,
              requireTiming: true,
              canSorcery,
              stackEmpty,
              extraPayload: { adventureFaceIndex: 1 },
              maxMana,
              rng,
            })
            if (planned) {
              pushAction({
                card,
                sourceZone,
                payloadSourceZone: payloadZone,
                actionKey: advKey,
                planned,
                labelSuffix: ` (${advSummary.name ?? 'Adventure'})`,
                variantMeta: { mode: 'adventure', adventureFaceIndex: 1 },
              })
            }
          }
        } else {
          const advVariants = planSpellCastVariants({
            seats,
            turnState,
            seat,
            card,
            summary: advSummary,
            manaCostInput: advCost,
            sourceCardId: card.id,
            extraGeneric,
            requireTiming: true,
            canSorcery,
            stackEmpty,
            extraPayload: { adventureFaceIndex: 1 },
            maxMana,
            maxVariants: 2,
            variantPrefix: 'adventure',
            rng,
          })
          for (const v of advVariants) {
            pushAction({
              card,
              sourceZone,
              payloadSourceZone: payloadZone,
              actionKey: `cast:${payloadZone}:${card.id}:${v.variantSuffix}`,
              planned: v,
              labelSuffix: ` (${advSummary.name ?? 'Adventure'})`,
              variantMeta: { mode: 'adventure', adventureFaceIndex: 1, variantSuffix: v.variantSuffix },
            })
          }
        }
      }
    }

    // 3. MDFC back-face non-land spell (`modalBackFace: true`)
    const backSummary = rawSummary?.modalBackFace
    if (backSummary && typeof backSummary === 'object' && ['hand', 'commander', 'landImpulse', 'airbend'].includes(payloadZone)) {
      const backCost = backSummary.manaCostText ?? card.card_faces?.[1]?.mana_cost ?? ''
      if (!expand) {
        const backKey = `cast:${payloadZone}:${card.id}:modal-back`
        if (!failedKeys.has(backKey)) {
          const planned = planSpellCast({
            seats,
            turnState,
            seat,
            card,
            summary: backSummary,
            manaCostInput: backCost,
            sourceCardId: card.id,
            extraGeneric,
            requireTiming: true,
            canSorcery,
            stackEmpty,
            extraPayload: { modalBackFace: true },
            maxMana,
            rng,
          })
          if (planned) {
            pushAction({
              card,
              sourceZone,
              payloadSourceZone: payloadZone,
              actionKey: backKey,
              planned,
              labelSuffix: ` (${backSummary.name ?? 'Back Face'})`,
              variantMeta: { mode: 'modalBackFace', modalBackFace: true },
            })
          }
        }
      } else {
        const backVariants = planSpellCastVariants({
          seats,
          turnState,
          seat,
          card,
          summary: backSummary,
          manaCostInput: backCost,
          sourceCardId: card.id,
          extraGeneric,
          requireTiming: true,
          canSorcery,
          stackEmpty,
          extraPayload: { modalBackFace: true },
          maxMana,
          maxVariants: 2,
          variantPrefix: 'modal-back',
          rng,
        })
        for (const v of backVariants) {
          pushAction({
            card,
            sourceZone,
            payloadSourceZone: payloadZone,
            actionKey: `cast:${payloadZone}:${card.id}:${v.variantSuffix}`,
            planned: v,
            labelSuffix: ` (${backSummary.name ?? 'Back Face'})`,
            variantMeta: { mode: 'modalBackFace', modalBackFace: true, variantSuffix: v.variantSuffix },
          })
        }
      }
    }

    // 4. Face-down Morph / Megamorph / Disguise cast from hand (`{3}`)
    if (faceDownMode && (rawSummary?.castOnlyFaceDown === true || expand) && !rawSummary?.targetKind) {
      const timingOk = canSorcery || rawSummary?.speed === 'instant' || rawSummary?.flash === true || hasKeyword(card, 'Flash')
      const fdKey = rawSummary?.castOnlyFaceDown === true && !expand
        ? `cast:hand:${card.id}`
        : `cast:hand:${card.id}:facedown`
      if (timingOk && !failedKeys.has(fdKey)) {
        const solved = solveManaForCost(seats, seat, { generic: 3 }, { turnState })
        if (solved.canPay) {
          pushAction({
            card,
            sourceZone: 'hand',
            payloadSourceZone: 'hand',
            actionKey: fdKey,
            planned: {
              summary: { speed: 'sorcery' },
              castOptions: { [faceDownMode]: true, askTargetGroups: true },
              initialTargets: {},
              manaPlan: solved.selections,
              xValue: 0,
            },
            labelSuffix: ` [Face-down ${faceDownMode}]`,
            weightBoost: rawSummary?.castOnlyFaceDown ? 0 : -4,
            variantMeta: { mode: 'faceDown', faceDown: true, faceDownKeyword: faceDownMode },
          })
        }
      }
    }
  }

  return actions
}
