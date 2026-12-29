// Spell cast dialog cost state types, additional-cost rendering, flag analysis, and option reading.
// Delegates dynamic keyword control creation to spell-cast-cost-controls.ts.

import type { CastCostPart, RulesSpellSummary, SeatSnapshot, TurnState } from '../models.ts'
import { isValidManaCost, manaCostText } from '../../shared/mana-cost.ts'
import {
  applicableStaticCastOffers,
  castCostCandidates,
  costPartNeedsChoice,
  costPartZoneCards,
  costPayments,
  isFreeStaticCastOffer,
  permissionCastCosts,
  repeatedModeIndexes,
  staticCastOfferLabel,
} from './spell-cast-choices.ts'
import {
  buildCheckboxOption,
  buildSelectOption,
} from './action-declaration-pipeline.ts'
import { findCardAcrossSeats } from '../domain/card-lookup.ts'
import { createTargetGalleryCheckboxTile } from '../ui/target-gallery.ts'
import {
  ALT_COST_CLIENT_ZONES,
  type DynamicCastControls,
  type SpellCastCostContext,
  type SpellCastOptions,
  type SpellCostFlags,
  type SpellSourceZone,
} from './spell-cast-types.ts'

const formatManaCost = manaCostText

export function renderAdditionalCastCosts(
  ctx: SpellCastCostContext,
  controls: DynamicCastControls,
  card: { id: string; rulesSpell?: RulesSpellSummary; landImpulsePermission?: { free?: boolean } },
  onEntwineToggle: (checked: boolean) => void,
): void {
  const { shell, getSeats, getTurnState, ownedSeat, getSeatDisplayName, getActiveCastSourceZone, setCostPartList, getCostPartList, cardPreview } = ctx
  const activeCastSourceZone = getActiveCastSourceZone()
  const fromGraveyard = (ownedSeat()?.graveyardCards ?? []).some((candidate) => candidate.id === card.id)
  const always = card.rulesSpell?.additionalCosts ?? []
  const zoneCosts = card.rulesSpell?.selfCastZone === activeCastSourceZone ? card.rulesSpell.selfCastCosts ?? []
    : fromGraveyard && activeCastSourceZone === 'graveyard' ? card.rulesSpell?.flashbackCosts ?? []
      : permissionCastCosts(card, activeCastSourceZone)
  const staticOffers = applicableStaticCastOffers(card, activeCastSourceZone)
  const choices = card.rulesSpell?.additionalCostChoices ?? []
  const alternatives = card.rulesSpell?.alternativeCosts ?? []
  const optional = card.rulesSpell?.optionalCosts ?? []
  const lifeOffers = card.rulesSpell?.lifeCostOffers ?? []
  if (always.length === 0 && zoneCosts.length === 0 && choices.length === 0
    && alternatives.length === 0 && optional.length === 0 && lifeOffers.length === 0 && staticOffers.length === 0) {
    setCostPartList([])
    return
  }

  const fieldset = document.createElement('fieldset')
  fieldset.id = 'rules-cast-additional-costs'
  const legend = document.createElement('legend')
  legend.textContent = 'Casting costs'
  const costAlternative = document.createElement('div')
  costAlternative.id = 'rules-cast-cost-alternative'
  const costChoice = document.createElement('div')
  costChoice.id = 'rules-cast-cost-choice'
  const costOptional = document.createElement('div')
  costOptional.id = 'rules-cast-cost-optional'
  const costParts = document.createElement('div')
  costParts.id = 'rules-cast-cost-parts'
  fieldset.append(legend, costAlternative, costChoice, costOptional, costParts)
  shell.optionsContainer.append(fieldset)

  controls.additionalCosts = fieldset
  controls.costAlternative = costAlternative
  controls.costChoice = costChoice
  controls.costOptional = costOptional
  controls.costParts = costParts

  const renderParts = () => {
    const chosen = costChoice.querySelector<HTMLInputElement>('input:checked')
    const alternative = costAlternative.querySelector<HTMLInputElement>('input:checked')
    const parts: CastCostPart[] = [
      ...always,
      ...(chosen ? choices[Number(chosen.value)] ?? [] : []),
      ...(alternative && alternative.value !== '' && !alternative.dataset.staticOffer
        ? (alternatives[Number(alternative.value)] ?? []).filter((part) => part.kind !== 'mana')
        : []),
      ...optional
        .filter((cost) => costOptional.querySelector<HTMLInputElement>(`input[value="${cost.id}"]`)?.checked)
        .flatMap((cost) => cost.parts),
      ...zoneCosts,
      ...(alternative?.dataset.staticOffer
        ? staticOffers.find((offer) => offer.sourceCardId === alternative.value)?.costs ?? []
        : []),
    ]
    setCostPartList(parts)
    if (card.rulesSpell?.kickerX && !card.rulesSpell.variableManaCost && controls.xValueOption) {
      controls.xValueOption.hidden = !optional.some((cost) => /^kicker/i.test(cost.id)
        && costOptional.querySelector<HTMLInputElement>(`input[value="${cost.id}"]`)?.checked)
    }
    const seat = ownedSeat()
    costParts.replaceChildren(...getCostPartList().map((part, partIndex) => {
      const group = document.createElement('div')
      group.className = 'rules-cast-cost-part'
      group.dataset.partIndex = String(partIndex)
      const heading = document.createElement('p')
      heading.textContent = !costPartNeedsChoice(part) ? part.label
        : part.anyNumber ? `${part.label} (choose any number):` : `${part.label} (choose ${part.count}):`
      group.append(heading)
      if (part.kind === 'opponentGainsLife') {
        const select = document.createElement('select')
        select.setAttribute('aria-label', part.label)
        select.append(...getSeats()
          .filter((other) => other.occupied && !other.isEliminated && other.id !== seat?.id)
          .map((other) => buildSelectOption(String(other.id), getSeatDisplayName(other))))
        group.append(select)
      }
      if (!costPartNeedsChoice(part)) return group
      const zoneCards = costPartZoneCards(part, seat, getSeats(), card.id)
      const candidates = castCostCandidates(part, zoneCards, card.id, seat?.id)
      if (!part.anyNumber && candidates.length < (part.count ?? 1)) {
        const empty = document.createElement('p')
        empty.textContent = 'You do not have enough eligible cards to pay this.'
        group.append(empty)
      }
      const seats = getSeats()
      const turnState = getTurnState()
      const gallery = document.createElement('div')
      gallery.className = 'combat-attacker-gallery'
      let hasTile = false
      for (const candidate of candidates) {
        const found = findCardAcrossSeats(seats, candidate.id)
        const cardObj = found?.card as {
          isFlipped?: boolean
          faceDownIdentityVisible?: boolean
        } | undefined
        if (found) {
          hasTile = true
          const displayCard = cardObj?.isFlipped === true && cardObj.faceDownIdentityVisible !== true
            ? {
              id: found.card.id,
              name: found.zone === 'exile' ? 'Face-down card' : 'Face-down creature',
              type_line: found.zone === 'exile' ? '' : (found.card.type_line || 'Creature'),
              scryfall_uri: '',
              imageUrl: '/card-back.webp',
              isFlipped: true,
              ...(found.zone === 'exile' ? {} : { power: '2', toughness: '2' }),
            }
            : found.card
          const input = document.createElement('input')
          input.type = 'checkbox'
          input.value = candidate.id
          gallery.append(createTargetGalleryCheckboxTile({
            doc: document,
            input,
            card: displayCard,
            ownerLabel: getSeatDisplayName(found.seat),
            ariaLabel: displayCard.name,
            onToggle: () => {},
            cardPreview,
            seats,
            turnState,
            getSeatDisplayName,
            zoneLabel: found.zone,
          }))
        } else {
          group.append(buildCheckboxOption(candidate.id, candidate.name))
        }
      }
      if (hasTile) group.append(gallery)
      return group
    }))
  }

  if (alternatives.length || staticOffers.length) {
    const usual = staticOffers.find((offer) => isFreeStaticCastOffer(offer) && !offer.oncePerTurn)?.sourceCardId ?? ''
    const options = [
      { value: '', text: 'Pay the mana cost', fromStatic: false, checked: usual === '' },
      ...alternatives.map((parts, index) => ({
        value: String(index),
        fromStatic: false,
        checked: false,
        text: `Instead: ${parts.map((part) => part.label).join(' and ')}`,
      })),
      ...staticOffers.map((offer) => ({
        value: offer.sourceCardId,
        fromStatic: true,
        checked: offer.sourceCardId === usual,
        text: `${staticCastOfferLabel(offer, formatManaCost)}${offer.oncePerTurn ? ' (once each turn)' : ''}`,
      })),
    ]
    costAlternative.append(...options.map((option) => {
      const label = document.createElement('label')
      const radio = document.createElement('input')
      radio.type = 'radio'
      radio.name = 'rules-cast-cost-alternative'
      radio.value = option.value
      if (option.fromStatic) radio.dataset.staticOffer = 'true'
      radio.checked = option.checked
      radio.addEventListener('change', renderParts)
      label.append(radio, document.createTextNode(option.text))
      return label
    }))
  }

  costOptional.append(...optional.map((cost) => {
    const label = document.createElement('label')
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.value = cost.id
    checkbox.addEventListener('change', renderParts)
    if (cost.id === 'entwine') {
      checkbox.addEventListener('change', () => onEntwineToggle(checkbox.checked))
    }
    const name = `${cost.id.charAt(0).toUpperCase()}${cost.id.slice(1)}`
    label.append(checkbox, document.createTextNode(`Pay ${name}: ${cost.parts.map((part) => part.label.replace(/^Pay /, '')).join(' and ')}`))
    return label
  }))

  costOptional.append(...lifeOffers.map((offer) => {
    const label = document.createElement('label')
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.value = offer.sourceCardId
    checkbox.dataset.lifeCost = 'true'
    label.append(checkbox, document.createTextNode(`${offer.sourceName}: pay ${offer.life} life for one less ${offer.color} mana`))
    return label
  }))

  choices.forEach((choice, index) => {
    const label = document.createElement('label')
    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = 'rules-cast-cost-choice'
    radio.value = String(index)
    radio.checked = index === 0
    radio.addEventListener('change', renderParts)
    label.append(radio, document.createTextNode(choice.map((part) => part.label).join(' and ')))
    costChoice.append(label)
  })
  renderParts()
}

export function readSpellCastOptions(
  controls: DynamicCastControls,
  sourceZone: SpellSourceZone,
  costPartList: CastCostPart[],
): SpellCastOptions {
  const chosenCost = controls.costChoice?.querySelector<HTMLInputElement>('input:checked')
  const chosenAlternative = controls.costAlternative?.querySelector<HTMLInputElement>('input:checked')
  const checkedValues = (container: HTMLElement | undefined): string[] =>
    container ? Array.from(container.querySelectorAll<HTMLInputElement>('input:checked'), (input) => input.value) : []
  const entwineChecked = Boolean(
    controls.entwine?.checked
    || controls.costOptional?.querySelector<HTMLInputElement>('input[value="entwine"]')?.checked,
  )
  return {
    ...(controls.additionalCosts ? {
      costs: {
        ...(chosenCost ? { additionalChoice: Number(chosenCost.value) } : {}),
        ...(chosenAlternative && chosenAlternative.value !== '' && !chosenAlternative.dataset.staticOffer
          ? { alternative: Number(chosenAlternative.value) } : {}),
        optional: controls.costOptional
          ? Array.from(controls.costOptional.querySelectorAll<HTMLInputElement>('input:checked:not([data-life-cost])'), (input) => input.value)
          : [],
        ...(controls.costOptional?.querySelector('input[data-life-cost]:checked') ? {
          lifeCosts: Array.from(
            controls.costOptional.querySelectorAll<HTMLInputElement>('input[data-life-cost]:checked'),
            (input) => input.value,
          ),
        } : {}),
        payments: costPayments(
          costPartList,
          (partIndex) => Array.from(
            controls.costParts?.querySelectorAll<HTMLInputElement>(`[data-part-index="${partIndex}"] input:checked`) ?? [],
            (input) => input.value,
          ),
          (partIndex) => controls.costParts?.querySelector<HTMLSelectElement>(`[data-part-index="${partIndex}"] select`)?.value,
        ),
      },
    } : {}),
    ...(controls.additionalCosts && controls.costAlternative?.querySelector('[data-static-offer]')
      ? { useFreeCastStatic: chosenAlternative?.dataset.staticOffer ? chosenAlternative.value : false as const } : {}),
    sourceZone,
    darksteelMonolithFreeCast: controls.darksteelMonolith?.checked ?? false,
    fistOfSunsAlternativeCost: controls.fistOfSuns?.checked ?? false,
    kicker: controls.kicker?.checked ?? false,
    warp: controls.warp?.checked ?? false,
    replicateCount: controls.replicateCount ? Number(controls.replicateCount.value) : 0,
    multikickerCount: controls.multikickerCount ? Number(controls.multikickerCount.value) : 0,
    offspring: controls.offspring?.checked ?? false,
    squadCount: controls.squadCount ? Number(controls.squadCount.value) : 0,
    bestow: controls.bestow?.checked ?? false,
    assistPayments: controls.assistPlayers
      ? Array.from(
        controls.assistPlayers.querySelectorAll<HTMLInputElement>('input[type="number"]'),
        (input) => ({ seatId: Number(input.dataset.seatId), amount: Number(input.value) }),
      ).filter((contribution) => contribution.amount > 0)
      : [],
    mutate: controls.mutate?.checked ?? false,
    ...(controls.mutate?.checked && controls.mutatePosition ? { mutateTop: controls.mutatePosition.value === 'top' } : {}),
    spliceCardIds: checkedValues(controls.spliceCards),
    prototype: controls.prototype?.checked ?? false,
    morph: controls.morph?.checked ?? false,
    moreThanMeetsTheEye: controls.moreThanMeetsTheEye?.checked ?? false,
    disguise: controls.disguise?.checked ?? false,
    overload: controls.overload?.checked ?? false,
    ...(controls.xValue && !controls.xValueOption?.hidden ? { xValue: Number(controls.xValue.value) } : {}),
    ...(controls.gift ? {
      giftPromised: controls.gift.checked,
      ...(controls.gift.checked && controls.giftRecipient ? { giftTargetSeatId: Number(controls.giftRecipient.value) } : {}),
    } : {}),
    awaken: controls.awaken?.checked ?? false,
    ...(controls.awaken?.checked && controls.awakenLand?.dataset.separate === 'true' && controls.awakenLand.value
      ? { awakenTargetCardId: controls.awakenLand.value } : {}),
    ...(controls.harmonizeCreature?.value ? { harmonizeTapCardId: controls.harmonizeCreature.value } : {}),
    ...(controls.beamMeUpCreature?.value ? { beamMeUpReturnCardId: controls.beamMeUpCreature.value } : {}),
    ...(controls.casualtyCreature?.value ? { casualtySacrificeCardId: controls.casualtyCreature.value } : {}),
    conspireCardIds: checkedValues(controls.conspireCreatures),
    evoke: controls.evoke?.checked ?? false,
    blitz: controls.blitz?.checked ?? false,
    dash: controls.dash?.checked ?? false,
    spectacle: controls.spectacle?.checked ?? false,
    surge: controls.surge?.checked ?? false,
    freerunning: controls.freerunning?.checked ?? false,
    prowl: controls.prowl?.checked ?? false,
    sneak: controls.sneak?.checked ?? false,
    ...(controls.sneak?.checked && controls.sneakReturn?.value ? { sneakReturnCardId: controls.sneakReturn.value } : {}),
    ...(controls.readAheadChapter ? { readAheadChapter: Number(controls.readAheadChapter.value) } : {}),
    impending: controls.impending?.checked ?? false,
    webSlinging: controls.webSlinging?.checked ?? false,
    phyrexianLifePayments: controls.phyrexianPayments
      ? Object.fromEntries(
        Array.from(controls.phyrexianPayments.querySelectorAll<HTMLInputElement>('input[data-color]'))
          .map((input) => [input.dataset.color!, Number(input.value)]),
      )
      : {},
    hybridManaPayments: controls.hybridPayments
      ? Array.from(controls.hybridPayments.querySelectorAll<HTMLSelectElement>('select[data-hybrid-index]'), (select) => select.value)
      : [],
    entwine: entwineChecked,
    ...(controls.modes && controls.modeOptions ? {
      modeIndexes: controls.modeOptions.querySelector('input[type="number"]')
        ? repeatedModeIndexes(Array.from(
          controls.modeOptions.querySelectorAll<HTMLInputElement>('input[type="number"]'),
          (input) => Number(input.value),
        ))
        : Array.from(controls.modes.querySelectorAll<HTMLInputElement>('input:checked'), (input) => Number(input.value)),
    } : {}),
    teamworkCardIds: checkedValues(controls.teamworkCreatures),
    fuse: controls.fuse?.checked ?? false,
    cleave: controls.cleave?.checked ?? false,
    buyback: controls.buyback?.checked ?? false,
    ...(controls.emergeCreature?.value ? { emergeSacrificeCardId: controls.emergeCreature.value } : {}),
    ...(controls.bargainPermanent?.value ? { bargainSacrificeCardId: controls.bargainPermanent.value } : {}),
    ...(controls.offeringCreature?.value ? { offeringSacrificeCardId: controls.offeringCreature.value } : {}),
    convokeCardIds: checkedValues(controls.convokeCreatures),
    delveCardIds: checkedValues(controls.delveCards),
    improviseCardIds: checkedValues(controls.improviseArtifacts),
    escapeCardIds: checkedValues(controls.escapeCards),
    ...(sourceZone === 'escape' && controls.escapeCostChoice
      ? { escapeCostChoice: controls.escapeCostChoice.value as 'printed' | 'confessionDial' | 'grimCaptain' } : {}),
    ...(controls.discardCard?.value ? { discardCardId: controls.discardCard.value } : {}),
  }
}

export function analyzeSpellCostFlags(
  card: SeatSnapshot['handCards'][number],
  sourceZone: SpellSourceZone,
  seat: SeatSnapshot | undefined,
  turnState: TurnState,
): SpellCostFlags {
  const replicateCost = card.keywordCosts?.Replicate
  const hasThreefoldReplicate = seat?.hasThreefoldReplicate === true && new Set(card.colors ?? []).size === 3
  const multikickerCost = card.keywordCosts?.Multikicker
  const effectiveReplicateCost = replicateCost ?? (hasThreefoldReplicate ? { generic: 3 } : undefined)
  const hasReplicateCost = effectiveReplicateCost !== undefined && !Array.isArray(effectiveReplicateCost)
    && isValidManaCost(effectiveReplicateCost)
  const hasMultikickerCost = multikickerCost !== undefined && !Array.isArray(multikickerCost)
    && isValidManaCost(multikickerCost)
  const hasWarpCost = ALT_COST_CLIENT_ZONES.has(sourceZone) && Boolean(card.rulesSpell?.warpCost)
  const hasDarksteelMonolithFreeCast = sourceZone === 'hand'
    && seat?.canDarksteelMonolithFreeCast === true
    && (card.derivedColors ?? card.colors ?? []).length === 0
  const hasFistOfSunsAlternativeCost = ALT_COST_CLIENT_ZONES.has(sourceZone) && seat?.canFistOfSunsAlternativeCost === true
  const hasGrantedConvoke = (turnState.nextSpellConvokePermissions ?? []).some((permission) =>
    permission.controllerSeatId === seat?.id && permission.grantedAtTurnNumber === turnState.turnNumber)
  const hasOptionalCosts = Boolean(card.rulesSpell?.kickerCost
    || card.rulesSpell?.additionalCosts?.length || card.rulesSpell?.additionalCostChoices?.length
    || sourceZone === 'graveyard' && card.rulesSpell?.flashbackCosts?.length
    || card.rulesSpell?.selfCastZone === sourceZone && card.rulesSpell.selfCastCosts?.length
    || permissionCastCosts(card, sourceZone).length > 0
    || applicableStaticCastOffers(card, sourceZone).some((offer) => !isFreeStaticCastOffer(offer) || offer.oncePerTurn)
    || card.rulesSpell?.alternativeCosts?.length || card.rulesSpell?.optionalCosts?.length || card.rulesSpell?.lifeCostOffers?.length
    || hasDarksteelMonolithFreeCast || hasFistOfSunsAlternativeCost || hasWarpCost
    || hasReplicateCost || hasMultikickerCost
    || card.rulesSpell?.offspringCost || card.rulesSpell?.squadCost || card.rulesSpell?.bestowCost
    || card.rulesSpell?.moreThanMeetsTheEyeCost || card.rulesSpell?.prototypeCost
    || card.rulesSpell?.morphCost || card.rulesSpell?.disguiseCost || card.rulesSpell?.overloadCost
    || card.rulesSpell?.variableManaCost || card.rulesSpell?.gift || card.rulesSpell?.awakenCost
    || card.rulesSpell?.casualty !== undefined || card.rulesSpell?.conspire
    || card.rulesSpell?.evokeCost || card.rulesSpell?.blitzCost || card.rulesSpell?.dashCost
    || card.rulesSpell?.spectacleCost || card.rulesSpell?.surgeCost
    || card.rulesSpell?.freerunningCost || card.rulesSpell?.prowlCost || card.rulesSpell?.sneakCost
    || card.rulesSpell?.readAhead || card.rulesSpell?.webSlingingCost || card.rulesSpell?.offering
    || card.rulesSpell?.entwineCost || card.rulesSpell?.escalateCost
    || card.rulesSpell?.fuseCost || card.rulesSpell?.cleaveCost
    || (card.rulesSpell?.modes?.length ?? 0) > 0
    || card.rulesSpell?.buybackCost || card.rulesSpell?.emergeCost || card.rulesSpell?.bargain
    || card.rulesSpell?.convoke || hasGrantedConvoke || card.rulesSpell?.delve || card.rulesSpell?.improvise)
    || (card.rulesSpell?.hybridManaSymbols?.length ?? 0) > 0
    || Object.values(card.rulesSpell?.phyrexianManaSymbols ?? {}).some((count) => Number.isSafeInteger(count) && count > 0)
  const hasGraveyardCostChoice = ['escape', 'jumpStart', 'retrace', 'aftermath', 'harmonize', 'beamMeUp', 'disturb'].includes(sourceZone)
  return {
    effectiveReplicateCost: hasReplicateCost ? effectiveReplicateCost : undefined,
    multikickerCost: hasMultikickerCost ? multikickerCost : undefined,
    hasReplicateCost,
    hasMultikickerCost,
    hasWarpCost,
    hasDarksteelMonolithFreeCast,
    hasFistOfSunsAlternativeCost,
    hasGrantedConvoke,
    hasOptionalCosts,
    hasGraveyardCostChoice,
  }
}
