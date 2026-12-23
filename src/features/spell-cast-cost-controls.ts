// Dynamic DOM builders for active spell-casting cost/keyword controls inside `#rules-cast-dynamic-options`.
// Extracted from spell-cast-costs.ts to keep each module concise and focused.

import type { SeatSnapshot } from '../models.ts'
import { manaCostText } from '../../shared/mana-cost.ts'
import { entwineIsOptionalCost, modeSelection } from './spell-cast-choices.ts'
import {
  buildCheckboxOption,
  buildSelectOption,
  renderCheckboxList,
  renderHybridManaControls,
  renderPhyrexianManaControls,
} from './action-declaration-pipeline.ts'
import {
  ALT_COST_CLIENT_ZONES,
  type DynamicCastControls,
  type SpellCastCostContext,
  type SpellCostFlags,
  type SpellSourceZone,
} from './spell-cast-types.ts'
import { renderAdditionalCastCosts } from './spell-cast-costs.ts'

const formatManaCost = manaCostText

function appendCheckbox(container: HTMLElement, id: string, text: string): HTMLInputElement {
  const label = document.createElement('label')
  label.id = `rules-cast-${id}-option`
  const input = document.createElement('input')
  input.type = 'checkbox'
  input.id = `rules-cast-${id}`
  label.append(input, document.createTextNode(text))
  container.append(label)
  return input
}

function appendNumberInput(
  container: HTMLElement,
  optionId: string,
  inputId: string,
  text: string,
  max: number,
): { label: HTMLLabelElement; input: HTMLInputElement } {
  const label = document.createElement('label')
  label.id = optionId
  const input = document.createElement('input')
  input.type = 'number'
  input.id = inputId
  input.min = '0'
  input.max = String(max)
  input.step = '1'
  input.value = '0'
  label.append(document.createTextNode(text), input)
  container.append(label)
  return { label, input }
}

function appendSelectFieldset(
  container: HTMLElement,
  fieldsetId: string,
  legendText: string,
  selectId: string,
  options: HTMLOptionElement[],
  opts?: { legendId?: string; ariaLabel?: string },
): HTMLSelectElement {
  const fieldset = document.createElement('fieldset')
  fieldset.id = fieldsetId
  const legend = document.createElement('legend')
  if (opts?.legendId) legend.id = opts.legendId
  legend.textContent = legendText
  const select = document.createElement('select')
  select.id = selectId
  if (opts?.ariaLabel) select.setAttribute('aria-label', opts.ariaLabel)
  select.append(...options)
  fieldset.append(legend, select)
  container.append(fieldset)
  return select
}

function appendListFieldset(
  container: HTMLElement,
  fieldsetId: string,
  legendText: string,
  listId: string,
  legendId?: string,
): { fieldset: HTMLFieldSetElement; list: HTMLDivElement } {
  const fieldset = document.createElement('fieldset')
  fieldset.id = fieldsetId
  const legend = document.createElement('legend')
  if (legendId) legend.id = legendId
  legend.textContent = legendText
  const list = document.createElement('div')
  list.id = listId
  fieldset.append(legend, list)
  container.append(fieldset)
  return { fieldset, list }
}

export function populateSpellCastCostControls(
  ctx: SpellCastCostContext,
  card: SeatSnapshot['handCards'][number],
  sourceZone: SpellSourceZone,
  normalTargetKind: string | undefined,
  flags: SpellCostFlags,
): DynamicCastControls {
  const { shell, getSeats, getTurnState, ownedSeat, getSeatDisplayName } = ctx
  const container = shell.optionsContainer
  container.replaceChildren()
  const controls: DynamicCastControls = {}
  const seat = ownedSeat()
  const turnState = getTurnState()
  const seats = getSeats()
  const spell = card.rulesSpell
  const opponents = seats.filter((candidate) => candidate.occupied && !candidate.isEliminated && candidate.id !== seat?.id)
  const ownCreatures = (seat?.battlefieldCards ?? []).filter((permanent) => /\bCreature\b/i.test(permanent.type_line) && !permanent.isFlipped)

  const syncEntwineModes = (checked: boolean) => {
    controls.modes?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((checkbox) => {
      if (checked) checkbox.checked = true
      checkbox.disabled = checked
    })
  }

  if (flags.hasDarksteelMonolithFreeCast) controls.darksteelMonolith = appendCheckbox(container, 'darksteel-monolith', ' Cast for {0} with Darksteel Monolith')
  if (flags.hasFistOfSunsAlternativeCost) controls.fistOfSuns = appendCheckbox(container, 'fist-of-suns', ' Pay {W}{U}{B}{R}{G} with Fist of Suns')
  if (spell?.kickerCost) controls.kicker = appendCheckbox(container, 'kicker', ` Pay Kicker cost (${formatManaCost(spell.kickerCost)})`)
  if (flags.hasWarpCost) controls.warp = appendCheckbox(container, 'warp', ` Cast for Warp (${formatManaCost(spell?.warpCost)})`)
  if (flags.hasReplicateCost) {
    controls.replicateCount = appendNumberInput(container, 'rules-cast-replicate-option', 'rules-cast-replicate-count', `Replicate copies (${formatManaCost(flags.effectiveReplicateCost)} each) `, 20).input
  }
  if (flags.hasMultikickerCost) {
    controls.multikickerCount = appendNumberInput(container, 'rules-cast-multikicker-option', 'rules-cast-multikicker-count', `Multikicker (${formatManaCost(flags.multikickerCost)} each) `, 20).input
  }
  if (spell?.offspringCost) controls.offspring = appendCheckbox(container, 'offspring', ` Pay Offspring cost (${formatManaCost(spell.offspringCost)})`)
  if (spell?.squadCost) {
    controls.squadCount = appendNumberInput(container, 'rules-cast-squad-option', 'rules-cast-squad-count', `Squad (${formatManaCost(spell.squadCost)} each) `, 20).input
  }
  if (spell?.bestowCost) controls.bestow = appendCheckbox(container, 'bestow', ` Cast with Bestow (${formatManaCost(spell.bestowCost)})`)

  if (card.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'assist')) {
    const { list } = appendListFieldset(container, 'rules-cast-assist-options', 'Opponent contributions for Assist', 'rules-cast-assist-players')
    list.append(...opponents.map((opponent) => {
      const label = document.createElement('label')
      const input = document.createElement('input')
      input.type = 'number'
      input.min = '0'
      input.max = '999'
      input.step = '1'
      input.value = '0'
      input.dataset.seatId = String(opponent.id)
      label.append(document.createTextNode(`${getSeatDisplayName(opponent)} generic mana `), input)
      return label
    }))
    controls.assistPlayers = list
  }

  const canSpliceOnto = (handCard: SeatSnapshot['handCards'][number]): boolean => {
    const splice = handCard.rulesSpell?.splice
    if (splice?.onto === 'instantOrSorcery') return /\b(?:Instant|Sorcery)\b/i.test(card.type_line)
    return /\bArcane\b/i.test(card.type_line)
      && Boolean(splice || handCard.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'splice onto arcane')
        && handCard.keywordCosts?.['Splice onto Arcane'])
  }
  const spliceCandidates = sourceZone === 'hand'
    ? (seat?.handCards ?? []).filter((handCard) => handCard.id !== card.id && canSpliceOnto(handCard))
    : []
  if (spliceCandidates.length > 0) {
    const { list } = appendListFieldset(container, 'rules-cast-splice-options', 'Splice onto this Arcane spell', 'rules-cast-splice-cards')
    list.append(...spliceCandidates.map((spliceCard) => {
      const spliceCost = spliceCard.rulesSpell?.splice?.cost ?? spliceCard.keywordCosts?.['Splice onto Arcane']
      const displayedCost = Array.isArray(spliceCost)
        ? spliceCost.map((cost) => formatManaCost(cost)).join(' or ')
        : formatManaCost(spliceCost)
      return buildCheckboxOption(spliceCard.id, ` ${spliceCard.name} (${displayedCost})`)
    }))
    controls.spliceCards = list
  }

  if (ALT_COST_CLIENT_ZONES.has(sourceZone) && spell?.mutateCost) {
    const label = document.createElement('label')
    label.id = 'rules-cast-mutate-option'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.id = 'rules-cast-mutate'
    const select = document.createElement('select')
    select.id = 'rules-cast-mutate-position'
    select.setAttribute('aria-label', 'Mutate merge position')
    select.append(buildSelectOption('top', 'On top'), buildSelectOption('bottom', 'On bottom'))
    label.append(checkbox, document.createTextNode(` Cast for its Mutate cost (${formatManaCost(spell.mutateCost)}) `), select)
    container.append(label)
    controls.mutate = checkbox
    controls.mutatePosition = select
  }

  if (spell?.prototypeCost) controls.prototype = appendCheckbox(container, 'prototype', ` Cast with Prototype (${formatManaCost(spell.prototypeCost)})`)
  if (spell?.morphCost) {
    const kind = card.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'megamorph') ? 'Megamorph' : 'Morph'
    controls.morph = appendCheckbox(container, 'morph', ` Cast face down with ${kind} (${formatManaCost({ generic: 3 })}; turn face up for ${formatManaCost(spell.morphCost)})`)
  }
  if (sourceZone === 'hand' && spell?.moreThanMeetsTheEyeCost) {
    controls.moreThanMeetsTheEye = appendCheckbox(container, 'more-than-meets-the-eye', ` Cast the back face with More Than Meets the Eye (${formatManaCost(spell.moreThanMeetsTheEyeCost)})`)
  }
  if (spell?.disguiseCost) {
    controls.disguise = appendCheckbox(container, 'disguise', ` Cast face down with Disguise (${formatManaCost({ generic: 3 })}; turn face up for ${formatManaCost(spell.disguiseCost)})`)
  }
  if (spell?.overloadCost) controls.overload = appendCheckbox(container, 'overload', ` Cast with Overload (${formatManaCost(spell.overloadCost)})`)

  if (spell?.variableManaCost || spell?.kickerX) {
    const hasRavenous = card.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'ravenous') === true
    const { label, input } = appendNumberInput(
      container,
      'rules-cast-x-value-option',
      'rules-cast-x-value',
      hasRavenous ? 'Ravenous X ' : 'X ',
      999,
    )
    label.hidden = !spell.variableManaCost
    controls.xValueOption = label
    controls.xValue = input
  }

  if (spell?.gift) {
    const label = document.createElement('label')
    label.id = 'rules-cast-gift-option'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.id = 'rules-cast-gift'
    const select = document.createElement('select')
    select.id = 'rules-cast-gift-recipient'
    select.setAttribute('aria-label', 'Gift recipient')
    select.disabled = true
    select.append(
      buildSelectOption('', 'Choose an opponent'),
      ...opponents.map((candidate) => buildSelectOption(String(candidate.id), getSeatDisplayName(candidate))),
    )
    checkbox.addEventListener('change', () => { select.disabled = !checkbox.checked })
    label.append(checkbox, document.createTextNode(' Promise a Gift to '), select)
    container.append(label)
    controls.gift = checkbox
    controls.giftRecipient = select
  }

  if (spell?.awakenCost) {
    const label = document.createElement('label')
    label.id = 'rules-cast-awaken-option'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.id = 'rules-cast-awaken'
    const select = document.createElement('select')
    select.id = 'rules-cast-awaken-land'
    select.setAttribute('aria-label', 'Awaken land target')
    select.dataset.separate = normalTargetKind !== undefined ? 'true' : ''
    select.disabled = true
    const awakenLandOptions = seats.filter((candidate) => candidate.id === seat?.id).flatMap((candidate) =>
      candidate.battlefieldCards
        .filter((permanent) => /\bLand\b/i.test(permanent.type_line) && !permanent.isFlipped)
        .filter((permanent) => !permanent.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'shroud'))
        .map((permanent) => buildSelectOption(permanent.id, `${permanent.name} — ${getSeatDisplayName(candidate)}`)))
    select.append(buildSelectOption('', 'Choose a land'), ...awakenLandOptions)
    checkbox.addEventListener('change', () => { select.disabled = !checkbox.checked })
    label.append(checkbox, document.createTextNode(' Cast for Awaken and target this land '), select)
    container.append(label)
    controls.awaken = checkbox
    controls.awakenLand = select
  }

  if (sourceZone === 'harmonize') {
    controls.harmonizeCreature = appendSelectFieldset(
      container,
      'rules-cast-harmonize-options',
      'Optionally tap an untapped creature you control to reduce the Harmonize cost by its power',
      'rules-cast-harmonize-creature',
      [
        buildSelectOption('', "Don't tap a creature"),
        ...ownCreatures.filter((permanent) => (permanent.rotation ?? 0) === 0)
          .map((permanent) => buildSelectOption(permanent.id, `Tap ${permanent.name} (power ${permanent.power ?? '?'})`)),
      ],
      { ariaLabel: 'Harmonize creature to tap' },
    )
  }

  if (sourceZone === 'beamMeUp') {
    const excludedBeamMeUpIds = new Set(spell?.beamMeUpExcludeCardIds ?? [])
    const beamMeUpCreatures = ownCreatures.filter((permanent) => !excludedBeamMeUpIds.has(permanent.id))
    const select = appendSelectFieldset(
      container,
      'rules-cast-beam-me-up-options',
      'Return a creature you control to its owner’s hand for Beam me up',
      'rules-cast-beam-me-up-creature',
      [
        buildSelectOption('', beamMeUpCreatures.length > 0 ? 'Choose a creature to return' : 'No eligible creature to return'),
        ...beamMeUpCreatures.map((permanent) => buildSelectOption(permanent.id, `Return ${permanent.name}`)),
      ],
      { ariaLabel: 'Beam me up creature to return' },
    )
    if (beamMeUpCreatures.length === 1) select.value = beamMeUpCreatures[0].id
    controls.beamMeUpCreature = select
  }

  if (spell?.casualty) {
    controls.casualtyCreature = appendSelectFieldset(
      container,
      'rules-cast-casualty-options',
      `Optionally sacrifice a creature with power ${spell.casualty} or greater for Casualty`,
      'rules-cast-casualty-creature',
      [
        buildSelectOption('', 'Do not pay Casualty'),
        ...ownCreatures.map((permanent) => buildSelectOption(permanent.id, `Sacrifice ${permanent.name} for Casualty`)),
      ],
      { legendId: 'rules-cast-casualty-legend' },
    )
  }

  if (spell?.conspire) {
    const { list } = appendListFieldset(container, 'rules-cast-conspire-options', 'Choose exactly two untapped creatures for Conspire', 'rules-cast-conspire-creatures')
    const spellColors = new Set((card.colors ?? []).map((color) => color.toLocaleLowerCase('en')))
    const conspireCreatures = ownCreatures.filter((permanent) =>
      (permanent.rotation ?? 0) === 0
      && (permanent.colors ?? []).some((color) => spellColors.has(color.toLocaleLowerCase('en'))))
    renderCheckboxList(
      list,
      conspireCreatures.map((permanent) => ({ value: permanent.id, label: permanent.name })),
      'You have no untapped creatures that share a color with this spell.',
    )
    controls.conspireCreatures = list
  }

  if (spell?.evokeCost) controls.evoke = appendCheckbox(container, 'evoke', ` Pay Evoke cost (${formatManaCost(spell.evokeCost)})`)
  if (spell?.blitzCost) {
    controls.blitz = appendCheckbox(container, 'blitz', ` Cast with Blitz (${formatManaCost(spell.blitzCost)}${spell.blitzLifePayment ? ` and pay ${spell.blitzLifePayment} life` : ''})`)
  }
  if (spell?.dashCost) controls.dash = appendCheckbox(container, 'dash', ` Cast with Dash (${formatManaCost(spell.dashCost)})`)
  if (spell?.spectacleCost) controls.spectacle = appendCheckbox(container, 'spectacle', ` Pay Spectacle (${formatManaCost(spell.spectacleCost)})`)
  if (spell?.surgeCost) controls.surge = appendCheckbox(container, 'surge', ` Pay Surge (${formatManaCost(spell.surgeCost)})`)
  if (sourceZone === 'hand' && spell?.freerunningCost) controls.freerunning = appendCheckbox(container, 'freerunning', ` Pay Freerunning (${formatManaCost(spell.freerunningCost)})`)
  if (sourceZone === 'hand' && spell?.prowlCost) controls.prowl = appendCheckbox(container, 'prowl', ` Pay Prowl (${formatManaCost(spell.prowlCost)})`)

  if (sourceZone === 'hand' && spell?.sneakCost) {
    const label = document.createElement('label')
    label.id = 'rules-cast-sneak-option'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.id = 'rules-cast-sneak'
    const select = document.createElement('select')
    select.id = 'rules-cast-sneak-return'
    select.setAttribute('aria-label', 'Unblocked attacker to return for Sneak')
    select.append(...(turnState.attackers ?? [])
      .filter((attack) => !(turnState.blockers ?? []).some((block) => block.attackerId === attack.cardId))
      .flatMap((attack) => (seat?.battlefieldCards ?? []).filter((permanent) => permanent.id === attack.cardId))
      .map((permanent) => buildSelectOption(permanent.id, `Return ${permanent.name}`)))
    label.append(checkbox, document.createTextNode(` Pay Sneak (${formatManaCost(spell.sneakCost)})`), select)
    container.append(label)
    controls.sneak = checkbox
    controls.sneakReturn = select
  }

  if (spell?.readAhead) {
    const label = document.createElement('label')
    label.id = 'rules-cast-read-ahead-option'
    const select = document.createElement('select')
    select.id = 'rules-cast-read-ahead-chapter'
    const finalChapter = spell.readAheadFinalChapter ?? 1
    select.append(...Array.from({ length: finalChapter }, (_, i) => buildSelectOption(String(i + 1), String(i + 1))))
    select.value = '1'
    label.append(document.createTextNode('Start this Saga at chapter '), select)
    container.append(label)
    controls.readAheadChapter = select
  }

  if (sourceZone === 'hand' && spell?.impendingCost) controls.impending = appendCheckbox(container, 'impending', ` Cast for its Impending cost (${formatManaCost(spell.impendingCost)})`)
  if (sourceZone === 'hand' && spell?.webSlingingCost) controls.webSlinging = appendCheckbox(container, 'web-slinging', ` Cast for its Web-slinging cost (${formatManaCost(spell.webSlingingCost)})`)

  if ((spell?.hybridManaSymbols?.length ?? 0) > 0) {
    const list = document.createElement('div')
    list.id = 'rules-cast-hybrid-payments'
    if (renderHybridManaControls(list, spell?.hybridManaSymbols ?? []) > 0) {
      const fieldset = document.createElement('fieldset')
      fieldset.id = 'rules-cast-hybrid-options'
      const legend = document.createElement('legend')
      legend.textContent = 'Choose how to pay each hybrid mana symbol'
      fieldset.append(legend, list)
      container.append(fieldset)
      controls.hybridPayments = list
    }
  }

  if (Object.values(spell?.phyrexianManaSymbols ?? {}).some((count) => Number.isSafeInteger(count) && count > 0)) {
    const list = document.createElement('div')
    list.id = 'rules-cast-phyrexian-payments'
    if (renderPhyrexianManaControls(list, spell?.phyrexianManaSymbols ?? {}) > 0) {
      const fieldset = document.createElement('fieldset')
      fieldset.id = 'rules-cast-phyrexian-options'
      const legend = document.createElement('legend')
      legend.textContent = 'Choose Phyrexian mana symbols to pay with life'
      fieldset.append(legend, list)
      container.append(fieldset)
      controls.phyrexianPayments = list
    }
  }

  if (spell?.entwineCost && !entwineIsOptionalCost(spell)) {
    const entwine = appendCheckbox(container, 'entwine', `Pay Entwine (${formatManaCost(spell.entwineCost)})`)
    entwine.addEventListener('change', () => syncEntwineModes(entwine.checked))
    controls.entwine = entwine
  }

  if (spell?.escalateCost) {
    const label = document.createElement('label')
    label.id = 'rules-cast-escalate-option'
    label.textContent = `Pay Escalate (${formatManaCost(spell.escalateCost)}) for each mode beyond the first`
    container.append(label)
  }

  const modes = spell?.modes ?? []
  if (modes.length > 0) {
    const modeChoice = modeSelection(spell ?? {})
    const { fieldset, list } = appendListFieldset(container, 'rules-cast-modes', modeChoice.legend, 'rules-cast-mode-options')
    list.append(...modes.map((mode, index) => {
      const label = document.createElement('label')
      const input = document.createElement('input')
      input.type = modeChoice.inputType
      input.name = 'rules-cast-mode'
      if (modeChoice.inputType === 'number') {
        input.min = '0'
        input.max = String(spell?.modeCount?.max ?? 0)
        input.step = '1'
        input.value = '0'
        input.dataset.modeIndex = String(index)
      } else {
        input.value = String(index)
      }
      label.append(input, document.createTextNode(` ${mode.label}${mode.cost ? ` (${formatManaCost(mode.cost)})` : ''}`))
      return label
    }))
    controls.modes = fieldset
    controls.modeOptions = list
  }

  if (Number.isSafeInteger(spell?.teamwork) && (spell?.teamwork ?? 0) >= 1) {
    const { list } = appendListFieldset(
      container,
      'rules-cast-teamwork-options',
      `Optionally tap creatures with total power of ${spell?.teamwork ?? '?'} or more for Teamwork`,
      'rules-cast-teamwork-creatures',
      'rules-cast-teamwork-legend',
    )
    const teamworkCreatures = ownCreatures.filter((permanent) => (permanent.rotation ?? 0) === 0)
    renderCheckboxList(list, teamworkCreatures.map((permanent) => ({ value: permanent.id, label: permanent.name })), 'You have no untapped creatures available.')
    controls.teamworkCreatures = list
  }

  if (spell?.fuseCost) controls.fuse = appendCheckbox(container, 'fuse', `Fuse both halves (+${formatManaCost(spell.fuseCost)})`)
  if (spell?.cleaveCost) controls.cleave = appendCheckbox(container, 'cleave', `Cast with Cleave (${formatManaCost(spell.cleaveCost)})`)
  if (spell?.buybackCost) controls.buyback = appendCheckbox(container, 'buyback', ` Pay Buyback (${formatManaCost(spell.buybackCost)})`)

  if (spell?.emergeCost) {
    controls.emergeCreature = appendSelectFieldset(
      container,
      'rules-cast-emerge-options',
      `Choose a creature to sacrifice for Emerge (${formatManaCost(spell.emergeCost)}), or leave unselected to pay the normal cost`,
      'rules-cast-emerge-creature',
      [
        buildSelectOption('', 'Pay normal cost'),
        ...ownCreatures.map((permanent) => buildSelectOption(permanent.id, `Sacrifice ${permanent.name} for Emerge`)),
      ],
    )
  }

  if (controls.evoke && controls.emergeCreature) {
    const evoke = controls.evoke
    const emerge = controls.emergeCreature
    evoke.addEventListener('change', () => { if (evoke.checked) emerge.value = '' })
    emerge.addEventListener('change', () => { if (emerge.value) evoke.checked = false })
  }

  if (ALT_COST_CLIENT_ZONES.has(sourceZone) && spell?.offering) {
    const offeringSubtype = spell.offeringSubtype?.toLocaleLowerCase('en')
    const offeringCreatures = ownCreatures.filter((permanent) => {
      const subtypeTokens = permanent.type_line.toLocaleLowerCase('en').split(/\s+[—-]\s+/)[1]?.split(/\s+/) ?? []
      const hasChangeling = permanent.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'changeling') === true
      return Boolean(offeringSubtype && (hasChangeling || subtypeTokens.includes(offeringSubtype)))
    })
    controls.offeringCreature = appendSelectFieldset(
      container,
      'rules-cast-offering-options',
      'Optionally sacrifice a creature for Offering',
      'rules-cast-offering-creature',
      [
        buildSelectOption('', 'Do not use Offering'),
        ...offeringCreatures.map((permanent) => buildSelectOption(permanent.id, `Sacrifice ${permanent.name} for Offering`)),
      ],
    )
  }

  if (spell?.bargain) {
    const bargainPermanents = (seat?.battlefieldCards ?? []).filter((permanent) =>
      permanent.isToken === true || /\bArtifact\b|\bEnchantment\b/i.test(permanent.type_line))
    controls.bargainPermanent = appendSelectFieldset(
      container,
      'rules-cast-bargain-options',
      'Optionally sacrifice an artifact, enchantment, or token for Bargain',
      'rules-cast-bargain-permanent',
      [
        buildSelectOption('', 'Do not Bargain'),
        ...bargainPermanents.map((permanent) => buildSelectOption(permanent.id, `Sacrifice ${permanent.name} for Bargain`)),
      ],
    )
  }

  renderAdditionalCastCosts(ctx, controls, card, syncEntwineModes)

  if (spell?.convoke || flags.hasGrantedConvoke) {
    const { list } = appendListFieldset(container, 'rules-cast-convoke-options', 'Choose creatures to tap for Convoke', 'rules-cast-convoke-creatures')
    const creatures = ownCreatures.filter((permanent) => (permanent.rotation ?? 0) === 0)
    renderCheckboxList(list, creatures.map((p) => ({ value: p.id, label: p.name })), 'You have no untapped creatures available.')
    controls.convokeCreatures = list
  }

  if (spell?.delve) {
    const { list } = appendListFieldset(container, 'rules-cast-delve-options', 'Choose cards to exile for Delve', 'rules-cast-delve-cards')
    const graveyard = (seat?.graveyardCards ?? []).filter((graveyardCard) => graveyardCard.id !== card.id)
    renderCheckboxList(list, graveyard.map((g) => ({ value: g.id, label: g.name })), 'Your graveyard has no cards to exile.')
    controls.delveCards = list
  }

  const hasGrantedImprovise = (turnState.nextSpellImprovisePermissions ?? []).some((permission) =>
    permission.controllerSeatId === seat?.id && permission.grantedAtTurnNumber === turnState.turnNumber)
  if (spell?.improvise || hasGrantedImprovise) {
    const { list } = appendListFieldset(container, 'rules-cast-improvise-options', 'Choose artifacts to tap for Improvise', 'rules-cast-improvise-artifacts')
    const artifacts = (seat?.battlefieldCards ?? []).filter((permanent) =>
      /\bArtifact\b/i.test(permanent.type_line) && !permanent.isFlipped && (permanent.rotation ?? 0) === 0)
    renderCheckboxList(list, artifacts.map((p) => ({ value: p.id, label: p.name })), 'You have no untapped artifacts available.')
    controls.improviseArtifacts = list
  }

  if (sourceZone === 'escape') {
    const fieldset = document.createElement('fieldset')
    fieldset.id = 'rules-cast-escape-options'
    const alternateEscapeCost = spell?.confessionDialEscapeCost ?? spell?.grimCaptainEscapeCost
    const alternateEscapeExileCount = spell?.confessionDialEscapeExileCount ?? spell?.grimCaptainEscapeExileCount
    const hasTwoEscapeCosts = Boolean(spell?.escapeCost && alternateEscapeCost
      && (JSON.stringify(spell.escapeCost) !== JSON.stringify(alternateEscapeCost)
        || spell.escapeExileCount !== alternateEscapeExileCount))
    if (hasTwoEscapeCosts) {
      const choiceLabel = document.createElement('label')
      choiceLabel.id = 'rules-cast-escape-cost-choice-label'
      const choiceSelect = document.createElement('select')
      choiceSelect.id = 'rules-cast-escape-cost-choice'
      choiceSelect.append(
        buildSelectOption('printed', `Printed Escape: ${formatManaCost(spell?.escapeCost)} + exile ${spell?.escapeExileCount ?? 0}`),
        buildSelectOption(
          spell?.confessionDialEscapeCost ? 'confessionDial' : 'grimCaptain',
          spell?.confessionDialEscapeCost
            ? `Confession Dial: ${formatManaCost(spell.confessionDialEscapeCost)} + exile ${spell.confessionDialEscapeExileCount ?? 3}`
            : `The Grim Captain’s Locker: ${formatManaCost(spell?.grimCaptainEscapeCost)} + exile ${spell?.grimCaptainEscapeExileCount ?? 4}`,
        ),
      )
      choiceLabel.append(document.createTextNode('Escape cost '), choiceSelect)
      fieldset.append(choiceLabel)
      controls.escapeCostChoice = choiceSelect
    }
    const legend = document.createElement('legend')
    legend.textContent = 'Choose cards to exile for Escape'
    const list = document.createElement('div')
    list.id = 'rules-cast-escape-cards'
    const graveyard = (seat?.graveyardCards ?? []).filter((graveyardCard) => graveyardCard.id !== card.id)
    renderCheckboxList(list, graveyard.map((g) => ({ value: g.id, label: g.name })))
    fieldset.append(legend, list)
    container.append(fieldset)
    controls.escapeCards = list
  }

  if (sourceZone === 'jumpStart' || sourceZone === 'retrace') {
    const discardableCards = (seat?.handCards ?? []).filter((handCard) => sourceZone !== 'retrace' || /\bLand\b/i.test(handCard.type_line))
    controls.discardCard = appendSelectFieldset(
      container,
      'rules-cast-discard-options',
      sourceZone === 'retrace' ? 'Choose a land card to discard for Retrace' : 'Choose a card to discard for Jump-start',
      'rules-cast-discard-card',
      [
        buildSelectOption('', 'Choose a card'),
        ...discardableCards.map((handCard) => buildSelectOption(handCard.id, handCard.name)),
      ],
      { legendId: 'rules-cast-discard-legend' },
    )
  }

  container.hidden = container.childElementCount === 0
  return controls
}
