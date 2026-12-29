// Target candidate building and target-selection prompts for activated abilities.
// Extracted from ability-activation-controller.ts.

import type { SeatSnapshot, TurnState } from '../models.ts'
import type { ActivationDialog } from '../ui/prompt-dialog.ts'
import { attackedThisTurn } from '../../shared/attacked-key.ts'
import { matchesCostFilter, matchesTargetRequirements } from './spell-cast-choices.ts'
import {
  allowsStackKind,
  canTargetBattlefieldPermanent,
  canTargetGraveyardCard,
  canTargetPlayer,
  isPermanentCurrentlyCreature,
  seatLabelForId,
  type SeatDisplayNameFn,
  type TargetingSourceCardLike,
} from './action-declaration-pipeline.ts'
import type { LandActivatedAbility } from './ability-labels.ts'

export { allowsStackKind }

type DeclaredTarget = Record<string, unknown>
type StackKind = NonNullable<LandActivatedAbility['targetStackKinds']>[number]

export function declaredTargetOf(ability: Pick<LandActivatedAbility, 'instructions'>): DeclaredTarget | undefined {
  for (const instruction of ability.instructions ?? []) {
    const targets = (instruction as { targets?: unknown }).targets
    if (Array.isArray(targets) && targets.length > 0 && targets[0] && typeof targets[0] === 'object') {
      return targets[0] as DeclaredTarget
    }
  }
  return undefined
}

export function countedTargetOf(ability: Pick<LandActivatedAbility, 'instructions' | 'targetDivideAmount'>) {
  const target = declaredTargetOf(ability)
  if (typeof target?.maxTargets !== 'number' || target.xTargets !== undefined) return undefined
  const divideAmount = typeof target.divideAmount === 'number' ? target.divideAmount : ability.targetDivideAmount
  return {
    count: { min: divideAmount === 0 ? 0 : Number(target.minTargets ?? 0), max: divideAmount === 0 ? 0 : target.maxTargets },
    zone: target.zone === 'graveyard' ? 'graveyard' as const : 'battlefield' as const,
    requirements: target,
    players: target.seatId === 'targetSeat',
    ...(divideAmount !== undefined ? { divideAmount } : {}),
  }
}

const PERMANENT_FILTERS: [string, NonNullable<LandActivatedAbility['targetFilter']>][] = [
  ['requireAnyDamageTarget', 'anyDamageTarget'],
  ['requireCreatureOrPlaneswalker', 'creatureOrPlaneswalker'],
  ['requirePlaneswalker', 'planeswalker'],
  ['requireCreatureOrEnchantment', 'creatureOrEnchantment'],
  ['requireArtifactOrEnchantment', 'artifactOrEnchantment'],
  ['requireArtifactOrCreature', 'artifactOrCreature'],
  ['requireCreatureOrArtifact', 'artifactOrCreature'],
  ['requireArtifactOrLand', 'artifactOrLand'],
  ['requireNonlandPermanent', 'nonlandPermanent'],
  ['requireArtifact', 'artifact'],
  ['requireLand', 'land'],
]

function permanentFilter(target: DeclaredTarget): NonNullable<LandActivatedAbility['targetFilter']> {
  for (const [requirement, filter] of PERMANENT_FILTERS) if (target[requirement] === true) return filter
  return target.requireCreature === true ? 'creature' : 'anyPermanent'
}

const STACK_KINDS = new Set<StackKind>(['spell', 'activatedAbility', 'triggeredAbility'])

export function withDeclaredTargetPicker(ability: LandActivatedAbility): LandActivatedAbility {
  if (ability.targetKind || ability.targetFilter || ability.targetPlayerChoice) return ability
  const target = declaredTargetOf(ability)
  if (!target || target.zone === 'graveyard' || target.zone === 'exile') return ability
  if (typeof target.stackObjectId === 'string') {
    const kinds = (Array.isArray(target.requireStackKinds) ? target.requireStackKinds : ['spell'])
      .filter((kind): kind is StackKind => STACK_KINDS.has(kind as StackKind))
    return {
      ...ability,
      targetKind: 'stackObject',
      targetStackKinds: kinds,
      ...(target.requireInstantOrSorcery === true ? { targetStackFilter: 'instantSorcery' as const } : {}),
      ...(target.requirePermanentSpell === true ? { targetStackFilter: 'permanentSpell' as const } : {}),
      ...(target.requireController === true ? { targetStackController: 'controller' as const } : {}),
    }
  }
  const controller = target.requireController === true ? { targetController: 'controller' as const }
    : target.requireOpponentControlled === true || target.requireOpponent === true
      ? { targetController: 'opponent' as const } : {}
  if (typeof target.cardId === 'string' && typeof target.seatId === 'string') {
    return { ...ability, targetKind: target.requirePlaneswalker === true ? 'playerOrPlaneswalker' : 'any', ...controller }
  }
  if (typeof target.seatId === 'string') return { ...ability, targetKind: 'player', ...controller }
  if (typeof target.cardId === 'string') {
    return {
      ...ability,
      targetFilter: permanentFilter(target),
      ...controller,
      ...(target.where && typeof target.where === 'object' ? { targetWhere: target.where as Record<string, unknown> } : {}),
      ...(target.requireAttacking === true ? { targetMustBeAttacking: true } : {}),
      ...(target.requireBlocking === true ? { targetMustBeBlocking: true } : {}),
    }
  }
  return ability
}

export type ActivateLandAbilityFn = (
  cardId: string,
  abilityIndex: number,
  targetCardId?: string,
  ability?: LandActivatedAbility,
  targetSeatId?: number,
  targetStackObjectId?: string,
  selectedXValue?: number,
  selectedTargetSeatIdsInput?: number[],
  selectedDamageTargetSeatId?: number,
  selectedDamageSourceCardId?: string,
  selectedTargetCardIdsInput?: string[],
  targetDivisions?: number[],
) => Promise<void>

type AbilityTargetChooserDeps = {
  activationDialog: ActivationDialog
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  getSeatDisplayName: SeatDisplayNameFn
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  activateLandAbilityRequest: ActivateLandAbilityFn
}

function getStackObjectManaValue(stackObject: {
  cardSnapshot?: { cmc?: number } | null
  xValue?: number
}): number | null {
  const baseManaValue = stackObject.cardSnapshot?.cmc
  const spellXValue = stackObject.xValue ?? 0
  return typeof baseManaValue === 'number' && Number.isSafeInteger(baseManaValue)
    && Number.isSafeInteger(spellXValue) && spellXValue >= 0
    && Number.isSafeInteger(baseManaValue + spellXValue)
    ? baseManaValue + spellXValue
    : null
}

export function createAbilityTargetChooser(deps: AbilityTargetChooserDeps) {
  const {
    activationDialog,
    getSeats,
    getTurnState,
    ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    activateLandAbilityRequest,
  } = deps

  function findSourceCard(cardId: string): TargetingSourceCardLike | undefined {
    for (const seat of getSeats()) {
      const hit = [...seat.battlefieldCards, ...seat.handCards, ...seat.graveyardCards, ...seat.exileCards]
        .find((c) => c.id === cardId)
      if (hit) return hit
    }
    return undefined
  }

  function canTargetPermanent(
    permanent: SeatSnapshot['battlefieldCards'][number],
    targetSeat: SeatSnapshot,
    sourceCardId?: string,
  ): boolean {
    const seats = getSeats()
    const actorSeat = ownedSeat() ?? seats.find((item) => item.isMine)
    const sourceCard = sourceCardId ? findSourceCard(sourceCardId) : undefined
    return canTargetBattlefieldPermanent(
      permanent,
      targetSeat,
      actorSeat,
      getTurnState(),
      false,
      sourceCard,
      'activatedAbility',
      seats,
    )
  }

  function canTargetSeat(targetSeat: SeatSnapshot, sourceCardId?: string): boolean {
    const seats = getSeats()
    const actorSeat = ownedSeat() ?? seats.find((item) => item.isMine)
    const sourceCard = sourceCardId ? findSourceCard(sourceCardId) : undefined
    return canTargetPlayer(targetSeat, actorSeat, getTurnState(), sourceCard, 'activatedAbility')
  }

  async function chooseCountedAbilityTargets(
    cardId: string,
    cardName: string,
    abilityIndex: number,
    ability: LandActivatedAbility | undefined,
    countedTarget: NonNullable<ReturnType<typeof countedTargetOf>>,
  ): Promise<void> {
    const seats = getSeats()
    const actorSeat = ownedSeat() ?? seats.find((item) => item.isMine)
    const casterSeatId = actorSeat?.id
    const liveSeats = seats.filter((seat) => seat.occupied && !seat.isEliminated)
    const options: { id?: string; seatId?: number; label: string }[] = [
      ...liveSeats.flatMap((seat) =>
        (countedTarget.zone === 'graveyard' ? seat.graveyardCards : seat.battlefieldCards)
          .filter((candidate) => matchesTargetRequirements(candidate, seat.id, casterSeatId, countedTarget.requirements, cardId))
          .filter((candidate) => countedTarget.zone === 'graveyard'
            ? canTargetGraveyardCard(candidate, actorSeat, seats)
            : canTargetPermanent(candidate as SeatSnapshot['battlefieldCards'][number], seat, cardId))
          .map((candidate) => ({ id: candidate.id, label: `${candidate.name} — ${getSeatDisplayName(seat)}` }))),
      ...(countedTarget.players
        ? liveSeats
          .filter((seat) => canTargetSeat(seat, cardId))
          .map((seat) => ({ seatId: seat.id, label: getSeatDisplayName(seat) }))
        : []),
    ]
    if (options.length < countedTarget.count.min) {
      showTableNotice(`There are not enough legal targets for ${cardName}.`)
      return
    }
    if (!activationDialog.isOpen) activationDialog.open?.(cardName, 'TARGETING')
    const selection = options.length === 0 ? [] : await activationDialog.ask({
      kind: 'many',
      eyebrow: 'TARGETING',
      question: countedTarget.count.min === countedTarget.count.max
        ? `Choose ${countedTarget.count.min} targets:`
        : `Choose ${countedTarget.count.min} to ${countedTarget.count.max} targets:`,
      options: options.map((option) => option.label),
      optionCardIds: options.map((option) => option.id),
      optionSeatIds: options.map((option) => option.seatId),
      min: countedTarget.count.min,
      max: Math.min(countedTarget.count.max, options.length),
    })
    if (selection === null) return
    const chosen = selection.map((index) => options[index])
    let divisions: number[] | undefined
    if (countedTarget.divideAmount !== undefined && chosen.length > 1) {
      const shares = await activationDialog.ask({
        kind: 'divide',
        eyebrow: 'DECISION',
        question: `Divide ${countedTarget.divideAmount} among the targets (at least 1 each):`,
        amount: countedTarget.divideAmount,
        labels: chosen.map((option) => option.label),
        optionCardIds: chosen.map((option) => option.id),
        optionSeatIds: chosen.map((option) => option.seatId),
      })
      if (shares === null) return
      divisions = shares
    }
    const seatIds = chosen.flatMap((option) => option.seatId ?? [])
    await activateLandAbilityRequest(
      cardId, abilityIndex, undefined, ability, undefined, undefined, undefined,
      seatIds.length ? seatIds : undefined, undefined, undefined,
      chosen.flatMap((option) => option.id ?? []), divisions,
    )
  }

  async function chooseDeclaredGraveyardTarget(
    cardId: string,
    cardName: string,
    abilityIndex: number,
    ability: LandActivatedAbility | undefined,
    declaredTarget: NonNullable<ReturnType<typeof declaredTargetOf>>,
  ): Promise<void> {
    const seats = getSeats()
    const actorSeat = ownedSeat() ?? seats.find((item) => item.isMine)
    const casterSeatId = actorSeat?.id
    const options = seats.filter((seat) => seat.occupied).flatMap((seat) => seat.graveyardCards
      .filter((candidate) => candidate.isToken !== true
        && !(declaredTarget.excludeSourceCard === true && candidate.id === cardId)
        && matchesTargetRequirements(candidate, seat.id, casterSeatId, declaredTarget, cardId)
        && canTargetGraveyardCard(candidate, actorSeat, seats))
      .map((candidate) => ({ id: candidate.id, label: `${candidate.name} — ${getSeatDisplayName(seat)}'s graveyard` })))
    if (options.length === 0) {
      showTableNotice(`There are no legal graveyard cards for ${cardName} to target.`)
      return
    }
    if (!activationDialog.isOpen) activationDialog.open?.(cardName, 'TARGETING')
    const chosen = await activationDialog.ask({
      kind: 'one',
      eyebrow: 'TARGETING',
      question: 'Choose a card in a graveyard to target:',
      options: options.map((option) => option.label),
      optionCardIds: options.map((option) => option.id),
    })
    if (chosen === null) return
    await activateLandAbilityRequest(cardId, abilityIndex, options[chosen].id, ability)
  }

  async function chooseLandAbilityTarget(
    cardId: string,
    abilityIndex: number,
    ability: LandActivatedAbility,
    cardName: string,
  ): Promise<void> {
    if (ability.targetCount === 'x' && ability.targetFilter === 'land') {
      const candidates = getSeats().flatMap((seat) => seat.battlefieldCards
        .filter((permanent) => /\bLand\b/i.test(permanent.type_line) && canTargetPermanent(permanent, seat, cardId))
        .map((card) => ({ seat, card })))
      const maximumX = Math.min(999, candidates.length)
      if (!activationDialog.isOpen) activationDialog.open(cardName, 'DECISION')
      const xValue = await activationDialog.ask({
        kind: 'number',
        eyebrow: 'DECISION',
        question: 'Choose X. The ability targets exactly X lands.',
        min: 0,
        max: maximumX,
        initial: maximumX > 0 ? 1 : 0,
      })
      if (xValue === null) return
      let selectedTargetCardIds: string[] = []
      if (xValue > 0) {
        const indexes = await activationDialog.ask({
          kind: 'many',
          eyebrow: 'TARGETING',
          question: `Choose ${xValue} lands to target:`,
          options: candidates.map(({ seat, card }) => `${card.name} — ${getSeatDisplayName(seat)}`),
          optionCardIds: candidates.map(({ card }) => card.id),
          min: xValue,
          max: xValue,
        })
        if (indexes === null) return
        selectedTargetCardIds = indexes.map((index) => candidates[index].card.id)
      }
      await activateLandAbilityRequest(
        cardId, abilityIndex, undefined, ability, undefined, undefined,
        xValue, undefined, undefined, undefined, selectedTargetCardIds,
      )
      return
    }
    if (ability.targetPlayerChoice === 'anyNumber' || ability.targetPlayerChoice === 'exactlyTwo') {
      const candidates = getSeats().filter((seat) => canTargetSeat(seat, cardId))
      const exactlyTwo = ability.targetPlayerChoice === 'exactlyTwo'
      if (exactlyTwo && candidates.length < 2) {
        showTableNotice(`There are not enough legal player targets for ${cardName}.`)
        return
      }
      if (!activationDialog.isOpen) activationDialog.open(cardName, 'TARGETING')
      const indexes = await activationDialog.ask({
        kind: 'many',
        eyebrow: 'TARGETING',
        question: exactlyTwo ? 'Choose two players to target:' : 'Choose any number of players whose graveyards to exile:',
        options: candidates.map((seat) => getSeatDisplayName(seat)),
        optionSeatIds: candidates.map((seat) => seat.id),
        min: exactlyTwo ? 2 : 0,
        max: exactlyTwo ? 2 : candidates.length,
      })
      if (indexes === null) return
      const selectedTargetSeatIds = indexes.map((index) => candidates[index].id)
      await activateLandAbilityRequest(cardId, abilityIndex, undefined, ability, undefined, undefined, undefined, selectedTargetSeatIds)
      return
    }

    const targetsAny = ability.targetKind === 'any' || ability.targetKind === 'anyDamageTarget'
    const declaredTarget = declaredTargetOf(ability)
    const targetsPlayerOrPlaneswalker = ability.targetKind === 'playerOrPlaneswalker'
    const choosesDamageSource = ability.chooseDamageSource === true
    const choosesSeparateDamageSource = ability.chooseDamageSourceSeparately === true
    const chooseSeparateDamageSource = async (): Promise<string | undefined> => {
      if (!choosesSeparateDamageSource) return undefined
      const sources = [
        ...getSeats().flatMap((seat) => seat.battlefieldCards.map((card) => ({
          id: card.id,
          stackObjectId: undefined as string | undefined,
          label: `${card.name} — ${getSeatDisplayName(seat)}`,
        }))),
        ...(getTurnState().stack ?? []).flatMap((stackObject) =>
          stackObject.cardSnapshot?.id
            ? [{ id: stackObject.cardSnapshot.id, stackObjectId: stackObject.id, label: `${stackObject.cardSnapshot.name ?? stackObject.label} — stack` }]
            : []),
      ]
      const uniqueSources = [...new Map(sources.map((source) => [source.id, source])).values()]
      if (!activationDialog.isOpen) activationDialog.open(cardName, 'DECISION')
      const index = await activationDialog.ask({
        kind: 'one',
        eyebrow: 'DECISION',
        question: 'Choose the damage source:',
        options: uniqueSources.map((source) => source.label),
        optionCardIds: uniqueSources.map((source) => source.id),
        optionStackObjectIds: uniqueSources.map((source) => source.stackObjectId),
      })
      return index === null ? undefined : uniqueSources[index].id
    }
    if (choosesSeparateDamageSource && !ability.targetKind && !ability.targetFilter && !ability.targetPlayerChoice) {
      const chosenSourceId = await chooseSeparateDamageSource()
      if (chosenSourceId) {
        await activateLandAbilityRequest(cardId, abilityIndex, undefined, ability, undefined, undefined, undefined, undefined, undefined, chosenSourceId)
      }
      return
    }

    const seats = getSeats()
    const turnState = getTurnState()
    const mySeatId = seats.find((seat) => seat.isMine)?.id
    const targetsPlayer = ability.targetKind === 'player'
      || ability.targetKind === 'playerChoice'
      || targetsPlayerOrPlaneswalker || targetsAny
    const spellCandidates = ability.targetKind === 'source'
      ? (turnState.stack ?? []).filter((stackObject) => typeof stackObject.cardSnapshot?.id === 'string')
      : ability.targetKind === 'spell'
        ? (turnState.stack ?? []).filter((stackObject) =>
          stackObject.kind === 'spell'
          && stackObject.controllerSeatId === mySeatId
          && /\b(?:Instant|Sorcery)\b/i.test(stackObject.cardSnapshot?.type_line ?? ''))
        : []
    const stackObjectCandidates = ability.targetKind === 'stackObject'
      ? (turnState.stack ?? []).filter((stackObject) => {
        const manaValue = ability.targetStackFilter === 'singlePlayerTargetingController'
          ? getStackObjectManaValue(stackObject)
          : null
        return (!ability.targetStackKinds || allowsStackKind(ability.targetStackKinds, stackObject.kind))
          && (ability.targetStackController !== 'controller' || stackObject.controllerSeatId === mySeatId)
          && (ability.targetStackFilter === 'singlePlayerTargetingController'
            ? stackObject.kind === 'spell'
              && stackObject.targets?.length === 1
              && (stackObject.targets[0].seatId ?? stackObject.targets[0].targetSeatId) === mySeatId
              && manaValue !== null
              && Number.isSafeInteger(manaValue * (ability.targetStackManaValueXMultiplier ?? 1))
              && manaValue * (ability.targetStackManaValueXMultiplier ?? 1) <= 999
            : ability.targetStackFilter === 'activatedOrTriggeredAbility'
              ? ['activatedAbility', 'triggeredAbility'].includes(stackObject.kind)
              : ability.targetStackFilter === 'triggeredAbility'
                ? stackObject.kind === 'triggeredAbility'
                : ability.targetStackFilter === 'noncreatureSpell'
                  ? stackObject.kind === 'spell' && !/\bCreature\b/i.test(stackObject.cardSnapshot?.type_line ?? '')
                  : ability.targetStackFilter === 'permanentSpell'
                    ? stackObject.kind === 'spell' && Boolean(stackObject.permanentType)
                    : ability.targetStackFilter === 'instantSorcery'
                      ? stackObject.kind === 'spell' && /\b(?:Instant|Sorcery)\b/i.test(stackObject.cardSnapshot?.type_line ?? '')
                      : true)
      })
      : []

    const targetType = targetsAny ? 'creature, planeswalker, battle, or player'
      : choosesDamageSource ? 'damage source'
      : targetsPlayerOrPlaneswalker ? 'player or planeswalker'
      : ability.targetKind === 'playerChoice' ? 'player to receive mana'
      : ability.targetKind === 'player' ? 'player'
      : ability.targetKind === 'spell' ? 'instant or sorcery spell you control'
      : ability.targetKind === 'stackObject'
        ? ability.targetStackFilter === 'singlePlayerTargetingController' ? 'single-target spell targeting you'
          : ability.targetStackFilter === 'activatedOrTriggeredAbility' ? 'activated or triggered ability'
          : ability.targetStackFilter === 'permanentSpell' ? 'permanent spell'
          : ability.targetStackKinds && !ability.targetStackKinds.includes('spell') ? 'activated or triggered ability'
          : ability.targetStackKinds && ability.targetStackKinds.length > 1 ? 'spell or ability on the stack'
          : 'spell on the stack'
      : ability.targetManaValueEqualsX ? 'nontoken artifact you control'
      : ability.targetArtifact && ability.targetNoncreature ? 'noncreature artifact'
      : ability.targetFilter === 'artifact' ? 'Artifact'
      : ability.targetFilter === 'enchantment' ? 'Enchantment'
      : ability.targetFilter === 'anyDamageTarget' ? 'creature, planeswalker, or battle'
      : ability.targetFilter === 'artifactCreatureOrPlaneswalker' ? 'artifact, creature, or planeswalker'
      : ability.targetFilter === 'creatureOrPlaneswalker' ? 'creature or planeswalker'
      : ability.targetFilter === 'planeswalker' ? 'planeswalker'
      : ability.targetFilter === 'creatureOrEnchantment' ? 'creature or enchantment'
      : ability.targetFilter === 'artifactOrCreature' ? 'artifact or creature'
      : ability.targetFilter === 'vehicle' ? 'Vehicle'
      : ability.targetFilter === 'artifactOrEnchantment' ? 'artifact or enchantment'
      : ability.targetFilter === 'nonlandPermanent' ? 'nonland permanent'
      : ability.targetFilter === 'permanent' ? 'permanent you control'
      : ability.targetFilter === 'anyPermanent' ? 'permanent'
      : ability.targetFilter === 'room' ? 'Room you control'
      : ability.targetFilter === 'land' || ability.targetFilter === 'nonbasic-land' ? 'Land' : 'Creature'

    const candidates = ['player', 'playerChoice', 'spell', 'stackObject'].includes(ability.targetKind ?? '')
      ? []
      : seats.filter((seat) => seat.occupied && !seat.isEliminated).flatMap((seat) => seat.battlefieldCards
        .filter((permanent) => {
          const typeLine = permanent.type_line ?? ''
          const isCreature = isPermanentCurrentlyCreature(permanent)
          const matches = choosesDamageSource ? true
            : targetsAny || ability.targetFilter === 'anyDamageTarget' ? isCreature || /\b(?:Planeswalker|Battle)\b/i.test(typeLine)
            : targetsPlayerOrPlaneswalker ? /\bPlaneswalker\b/i.test(typeLine)
            : ability.targetFilter === 'artifact' ? /\bArtifact\b/i.test(typeLine)
            : ability.targetFilter === 'enchantment' ? /\bEnchantment\b/i.test(typeLine)
            : ability.targetFilter === 'room'
              ? seat.isMine && permanent.card_faces?.length === 2
                && permanent.card_faces.every((face) => /\bRoom\b/i.test(face.type_line ?? ''))
            : ability.targetFilter === 'artifactCreatureOrPlaneswalker' ? isCreature || /\b(?:Artifact|Planeswalker)\b/i.test(typeLine)
            : ability.targetFilter === 'creatureOrPlaneswalker' ? isCreature || /\bPlaneswalker\b/i.test(typeLine)
            : ability.targetFilter === 'planeswalker' ? /\bPlaneswalker\b/i.test(typeLine)
            : ability.targetFilter === 'creatureOrEnchantment' ? isCreature || /\bEnchantment\b/i.test(typeLine)
            : ability.targetFilter === 'vehicle' ? /\bVehicle\b/i.test(typeLine)
            : ability.targetFilter === 'artifactOrEnchantment' ? /\b(?:Artifact|Enchantment)\b/i.test(typeLine)
            : ability.targetFilter === 'artifactOrCreature' ? isCreature || /\bArtifact\b/i.test(typeLine)
            : ability.targetFilter === 'nonlandPermanent' ? /\b(?:Artifact|Battle|Creature|Enchantment|Planeswalker)\b/i.test(typeLine)
            : ability.targetFilter === 'permanent' || ability.targetFilter === 'anyPermanent'
              ? /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(typeLine)
            : ability.targetFilter === 'land' || ability.targetFilter === 'nonbasic-land' ? /\bLand\b/i.test(typeLine)
            : isCreature
          const [cardTypes] = typeLine.split('—', 1)
          const subtypeLine = typeLine.split('—', 2)[1] ?? ''
          const power = typeof permanent.derivedPower === 'number' ? permanent.derivedPower : Number(permanent.power)
          const toughness = typeof permanent.derivedToughness === 'number' ? permanent.derivedToughness : Number(permanent.toughness)
          return matches
            && (ability.targetFilter !== 'nonbasic-land' || !/\bBasic\b/i.test(cardTypes))
            && (!ability.targetLegendary || /\bLegendary\b/i.test(cardTypes))
            && (!ability.targetSubtype || new RegExp(`\\b${ability.targetSubtype}\\b`, 'i').test(subtypeLine))
            && (!ability.targetSubtypes || ability.targetSubtypes.some((subtype) => new RegExp(`\\b${subtype}\\b`, 'i').test(subtypeLine)))
            && (!ability.targetKeyword || permanent.keywords?.some((k) => k.toLocaleLowerCase('en') === ability.targetKeyword?.toLocaleLowerCase('en')))
            && (!ability.targetFlying || permanent.keywords?.some((k) => k.toLocaleLowerCase('en') === 'flying'))
            && (!ability.targetMustNotHaveFlying || !permanent.keywords?.some((k) => k.toLocaleLowerCase('en') === 'flying'))
            && (!ability.targetArtifact || /\bArtifact\b/i.test(typeLine))
            && (!ability.targetMustBeSnow || /\bSnow\b/i.test(cardTypes))
            && (!ability.targetMustBeNonSnow || !/\bSnow\b/i.test(cardTypes))
            && (!ability.targetMustBeBasic || /\bBasic\b/i.test(cardTypes))
            && (!ability.targetNonToken || permanent.isToken !== true)
            && (!ability.targetManaValueEqualsX || (typeof permanent.cmc === 'number' && Number.isSafeInteger(permanent.cmc) && permanent.cmc >= 0))
            && (!ability.targetNoncreature || !/\bCreature\b/i.test(typeLine))
            && (!ability.targetHasAnyCounter
              || Object.entries(permanent).some(([key, value]) => /Counters$/.test(key) && typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
              || Object.values(permanent.counters ?? {}).some((value) => Number.isSafeInteger(value) && value > 0))
            && (!ability.targetController
              || (ability.targetController === 'controller' && seat.isMine)
              || (ability.targetController === 'opponent' && (!seat.isMine || targetsPlayerOrPlaneswalker)))
            && (ability.targetOwner !== 'controller' || (Number.isSafeInteger(permanent.ownerSeatId) ? permanent.ownerSeatId : seat.id) === mySeatId)
            && (!ability.targetMustBeAttacking || (turnState.attackers ?? []).some((a) => a.cardId === permanent.id))
            && (!ability.targetAttackedThisTurn || attackedThisTurn(turnState, permanent))
            && (!ability.targetMustHavePreparedKeyword || permanent.keywords?.some((k) => k.toLocaleLowerCase('en') === 'prepared'))
            && (!ability.targetMustBeAttackingController || (turnState.attackers ?? []).some((a) => a.cardId === permanent.id && a.defenderSeatId === mySeatId))
            && (!ability.targetMustBeBlocking || (turnState.blockers ?? []).some((b) => b.cardId === permanent.id))
            && (!ability.targetMustBeAttackingOrBlocking
              || (turnState.attackers ?? []).some((a) => a.cardId === permanent.id)
              || (turnState.blockers ?? []).some((b) => b.cardId === permanent.id))
            && (ability.targetPower === undefined || power === ability.targetPower)
            && (ability.targetToughness === undefined || toughness === ability.targetToughness)
            && (ability.targetPowerMax === undefined || power <= ability.targetPowerMax)
            && (!ability.targetWhere || matchesCostFilter(permanent, ability.targetWhere, { sourceId: cardId, casterSeatId: mySeatId, controllerSeatId: seat.id }))
            && (!declaredTarget || matchesTargetRequirements(permanent, seat.id, mySeatId, declaredTarget, cardId))
            && (choosesDamageSource || canTargetPermanent(permanent, seat, cardId))
        })
        .map((card) => ({ seatName: getSeatDisplayName(seat), card })))

    const playerCandidates = targetsPlayer
      ? seats.filter((seat) => seat.occupied && !seat.isEliminated
        && (ability.targetController !== 'opponent' || !seat.isMine)
        && (ability.targetKind === 'playerChoice' || canTargetSeat(seat, cardId)))
      : []

    if (!candidates.length && !playerCandidates.length && !spellCandidates.length
      && !stackObjectCandidates.length && ability.optionalTarget !== true) {
      showTableNotice(`There are no legal ${targetType.toLocaleLowerCase('en')} targets for ${cardName}.`)
      return
    }

    const question = choosesDamageSource ? 'Choose a source of damage to prevent this turn.'
      : ability.targetKind === 'playerChoice'
        ? ability.opponentChoosesCreatureTarget === true ? 'Choose an opponent to choose a creature they control.' : 'Choose a player to add {C}.'
      : ability.targetKind === 'spell' ? 'Choose an instant or sorcery spell you control to copy.'
      : ability.targetKind === 'stackObject' ? `Choose a ${targetType.toLocaleLowerCase('en')} to target.`
      : targetsAny ? 'Choose a creature, planeswalker, battle, or player to target.'
      : targetsPlayerOrPlaneswalker ? 'Choose a player or planeswalker to target.'
      : `Choose a ${targetType.toLocaleLowerCase('en')} to target.`

    const choices: { label: string; cardId?: string; seatId?: number; stackObjectId?: string; run: () => Promise<void> }[] = []
    for (const { seatName, card } of candidates) {
      choices.push({
        label: `${card.name} — ${seatName}`,
        cardId: card.id,
        run: async () => {
          const chosenSourceId = await chooseSeparateDamageSource()
          if (choosesSeparateDamageSource && !chosenSourceId) return
          await activateLandAbilityRequest(
            cardId, abilityIndex, card.id, ability, undefined, undefined,
            ability.targetManaValueEqualsX ? card.cmc : undefined, undefined, undefined, chosenSourceId,
          )
        },
      })
    }
    for (const seat of playerCandidates) {
      choices.push({
        label: `${getSeatDisplayName(seat)} — player`,
        seatId: seat.id,
        run: async () => {
          if (ability.additionalDamageTarget !== true) {
            const chosenSourceId = await chooseSeparateDamageSource()
            if (choosesSeparateDamageSource && !chosenSourceId) return
            await activateLandAbilityRequest(cardId, abilityIndex, undefined, ability, seat.id, undefined, undefined, undefined, undefined, chosenSourceId)
            return
          }
          const damageTargets: { label: string; cardId?: string; seatId?: number }[] = seats.flatMap((targetSeat) => [
            ...targetSeat.battlefieldCards
              .filter((permanent) => (isPermanentCurrentlyCreature(permanent) || /\b(?:Battle|Planeswalker)\b/i.test(permanent.type_line ?? ''))
                && canTargetPermanent(permanent, targetSeat, cardId))
              .map((permanent) => ({ label: `${permanent.name} — ${getSeatDisplayName(targetSeat)}`, cardId: permanent.id })),
            ...(canTargetSeat(targetSeat, cardId) ? [{ label: `${getSeatDisplayName(targetSeat)} — player`, seatId: targetSeat.id }] : []),
          ])
          if (damageTargets.length === 0) {
            showTableNotice(`There are no legal damage targets for ${cardName}.`)
            return
          }
          const damageTargetIndex = await activationDialog.ask({
            kind: 'one',
            eyebrow: 'TARGETING',
            question: 'Choose a separate target for 3 damage:',
            options: damageTargets.map((target) => target.label),
            optionCardIds: damageTargets.map((target) => target.cardId),
            optionSeatIds: damageTargets.map((target) => target.seatId),
          })
          if (damageTargetIndex === null) return
          const damageChoice = damageTargets[damageTargetIndex]
          await activateLandAbilityRequest(cardId, abilityIndex, damageChoice.cardId, ability, seat.id, undefined, undefined, undefined, damageChoice.seatId)
        },
      })
    }
    for (const stackObject of spellCandidates) {
      choices.push({
        label: `${stackObject.cardSnapshot?.name ?? stackObject.label} — ${choosesDamageSource ? 'source' : 'spell'}`,
        stackObjectId: stackObject.id,
        run: () => activateLandAbilityRequest(
          cardId, abilityIndex, choosesDamageSource ? stackObject.cardSnapshot?.id : undefined,
          ability, undefined, choosesDamageSource ? undefined : stackObject.id,
        ),
      })
    }
    for (const stackObject of stackObjectCandidates) {
      choices.push({
        label: `${stackObject.label} — ${seatLabelForId(seats, stackObject.controllerSeatId, getSeatDisplayName)}`,
        stackObjectId: stackObject.id,
        run: () => {
          const manaValue = getStackObjectManaValue(stackObject)
          const xValue = ability.targetStackManaValueXMultiplier !== undefined && manaValue !== null
            ? manaValue * ability.targetStackManaValueXMultiplier
            : undefined
          return activateLandAbilityRequest(cardId, abilityIndex, undefined, ability, undefined, stackObject.id, xValue)
        },
      })
    }

    const stepEyebrow = choosesDamageSource || ability.targetKind === 'playerChoice' ? 'DECISION' : 'TARGETING'
    if (!activationDialog.isOpen) activationDialog.open?.(cardName, stepEyebrow)
    const chosen = await activationDialog.ask({
      kind: 'one',
      eyebrow: stepEyebrow,
      question,
      options: choices.map((choice) => choice.label),
      optionCardIds: choices.map((choice) => choice.cardId),
      optionSeatIds: choices.map((choice) => choice.seatId),
      optionStackObjectIds: choices.map((choice) => choice.stackObjectId),
      ...(ability.optionalTarget === true ? { noneLabel: 'Activate without a target' } : {}),
    })
    if (chosen === null) return
    if (chosen === -1) await activateLandAbilityRequest(cardId, abilityIndex, undefined, ability)
    else await choices[chosen].run()
  }

  return {
    chooseLandAbilityTarget,
    chooseCountedAbilityTargets,
    chooseDeclaredGraveyardTarget,
  }
}
