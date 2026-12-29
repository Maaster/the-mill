// Spell target candidate building, modal target prompts, paired targets, counted targets,
// and target division prompts. Extracted from spell-cast-controller.ts.

import type { BattlefieldCard, RulesSpellSummary, SeatSnapshot, TurnState } from '../models.ts'
import {
  allowsUntargetedMode,
  dividedX,
  matchesCostFilter,
  matchesTargetRequirements,
} from './spell-cast-choices.ts'
import {
  allowsStackKind,
  buildGraveyardTargetCandidates,
  buildPlayerTargetCandidates,
  buildStackTargetCandidates,
  canTargetBattlefieldPermanent,
  canTargetGraveyardCard,
  canTargetPlayer,
  isPermanentCurrentlyCreature,
  type SeatDisplayNameFn,
  type TargetingSourceCardLike,
} from './action-declaration-pipeline.ts'
import type {
  ModeTarget,
  SpellCastTargets,
  SpellTargetChoice,
  SpellTargetDeps,
} from './spell-cast-types.ts'

export function modeTargetOptions(
  mode: NonNullable<RulesSpellSummary['modes']>[number],
  casterSeatId: number,
  seats: readonly SeatSnapshot[],
  turnState: TurnState,
  getSeatDisplayName: SeatDisplayNameFn,
  sourceCard?: TargetingSourceCardLike,
): { label: string; target: { stackObjectId?: string; targetCardId?: string; targetSeatId?: number } }[] {
  const liveSeats = seats.filter((seat) => seat.occupied && !seat.isEliminated)
  const actorSeat = seats.find((seat) => seat.id === casterSeatId)
  const players = buildPlayerTargetCandidates(liveSeats, getSeatDisplayName, {
    excludeSeatId: mode.targetRequirements?.requireOpponent === true ? casterSeatId : undefined,
  })
    .filter(({ seat }) => canTargetPlayer(seat, actorSeat, turnState, sourceCard, 'spell'))
    .map(({ seat, label }) => ({ label, target: { targetSeatId: seat.id } }))
  if (mode.targetKind === 'player') return players
  if (mode.targetKind === 'spell') {
    const stackKinds = (mode.targetRequirements as { requireStackKinds?: string[] } | undefined)?.requireStackKinds
    return (turnState.stack ?? [])
      .filter((item) => allowsStackKind(stackKinds, item.kind))
      .map((item) => ({ label: item.label, target: { stackObjectId: item.id } }))
  }
  const graveyard = mode.targetKind === 'graveyardCard'
  const cards = liveSeats.flatMap((seat) => (graveyard ? seat.graveyardCards : seat.battlefieldCards)
    .filter((candidate) => matchesTargetRequirements(candidate, seat.id, casterSeatId, mode.targetRequirements, sourceCard?.id))
    .filter((candidate) => graveyard
      ? canTargetGraveyardCard(candidate, actorSeat, seats)
      : canTargetBattlefieldPermanent(candidate as BattlefieldCard, seat, actorSeat, turnState, true, sourceCard, 'spell', seats))
    .filter((candidate) => mode.targetKind !== 'creatureOrPlayer'
      || (!graveyard && isPermanentCurrentlyCreature(candidate as BattlefieldCard))
      || /\b(?:Planeswalker|Battle)\b/i.test(candidate.type_line))
    .map((candidate) => ({ label: `${candidate.name} — ${getSeatDisplayName(seat)}`, target: { targetCardId: candidate.id } })))
  return mode.targetKind === 'creatureOrPlayer' ? [...cards, ...players] : cards
}

export async function collectModeTargets(
  deps: Pick<SpellTargetDeps, 'shell' | 'promptDialog' | 'getSeats' | 'getTurnState' | 'getSeatDisplayName'>,
  modalCard: SeatSnapshot['handCards'][number],
  chosenModes: number[],
  casterSeatId: number,
): Promise<Record<number, ModeTarget | ModeTarget[]> | null> {
  const modeTargets: Record<number, ModeTarget | ModeTarget[]> = {}
  for (const index of chosenModes) {
    const mode = modalCard.rulesSpell?.modes?.[index]
    if (!mode?.targetKind) continue
    const modeOptions = modeTargetOptions(mode, casterSeatId, deps.getSeats(), deps.getTurnState(), deps.getSeatDisplayName, modalCard)
    const count = mode.targetCount ?? { min: 1, max: 1 }
    if (modeOptions.length < count.min || (modeOptions.length === 0 && count.min > 0)) {
      deps.shell.status.textContent = `There is no legal target for "${mode.label}".`
      return null
    }
    const optionCardIds = modeOptions.map((option) => option.target.targetCardId)
    const optionSeatIds = modeOptions.map((option) => option.target.targetSeatId)
    const optionStackObjectIds = modeOptions.map((option) => option.target.stackObjectId)
    let selection: number[]
    if (modeOptions.length === 0) {
      selection = []
    } else if (!mode.targetCount) {
      const picked = await deps.promptDialog.chooseOne(
        modalCard.name,
        `Choose a target for "${mode.label}":`,
        modeOptions.map((option) => option.label),
        { eyebrow: 'TARGETING', optionCardIds, optionSeatIds, optionStackObjectIds },
      )
      if (picked === null) return null
      selection = [picked]
    } else {
      const picked = await deps.promptDialog.chooseMany(
        modalCard.name,
        count.min === count.max
          ? `Choose ${count.min} target${count.min === 1 ? '' : 's'} for "${mode.label}":`
          : `Choose ${count.min} to ${count.max} targets for "${mode.label}":`,
        modeOptions.map((option) => option.label),
        { min: count.min, max: count.max, eyebrow: 'TARGETING', optionCardIds, optionSeatIds, optionStackObjectIds },
      )
      if (picked === null) return null
      selection = picked
    }
    const chosenTarget: ModeTarget = mode.targetCount
      ? { targetCardIds: selection.flatMap((choice) => modeOptions[choice].target.targetCardId ?? []) }
      : modeOptions[selection[0]].target
    const times = chosenModes.filter((chosen) => chosen === index).length
    if (times > 1) {
      const listed = modeTargets[index]
      modeTargets[index] = [...(Array.isArray(listed) ? listed : []), chosenTarget]
    } else {
      modeTargets[index] = chosenTarget
    }
  }
  return modeTargets
}

export async function collectSpellTargetChoices(
  deps: SpellTargetDeps,
  card: SeatSnapshot['handCards'][number],
  targetKind: string | undefined,
): Promise<{ choices: SpellTargetChoice[]; promptText: string } | null> {
  const { controls, promptDialog, getSeats, getTurnState, ownedSeat, getSeatDisplayName, showTableNotice } = deps
  const seats = getSeats()
  const turnState = getTurnState()
  const actorSeat = ownedSeat()
  const casterSeatId = actorSeat?.id
  const choices: SpellTargetChoice[] = []
  let promptText = ''

  if (targetKind === 'spell') {
    const stackKinds = card.rulesSpell?.targetStackKinds
    for (const { stackObject, label } of buildStackTargetCandidates(
      turnState.stack ?? [],
      seats,
      getSeatDisplayName,
      (item) => allowsStackKind(stackKinds, item.kind),
    )) {
      choices.push({ label, targets: { stackObjectId: stackObject.id } })
    }
    promptText = `Choose a ${stackKinds && !stackKinds.includes('spell') ? 'ability'
      : stackKinds ? 'spell or ability' : 'spell'} on the stack for ${card.name} to target.`
  } else if (targetKind === 'creatureOrPlayer' || targetKind === 'creature' || targetKind === 'player') {
    const creatureOnly = targetKind === 'creature'
    const playerOnly = targetKind === 'player'
    const targetCreatureFilter = card.rulesSpell?.targetCreatureFilter
    const targetCreaturePower = card.rulesSpell?.targetCreaturePower
    const matchesTargetCreatureFilter = (permanent: BattlefieldCard) => {
      if (targetCreatureFilter === 'tapped' && (permanent.rotation ?? 0) === 0) return false
      if (targetCreatureFilter === 'nonblack' && permanent.colors?.includes('B')) return false
      if (targetCreatureFilter === 'attacking'
        && !(turnState.attackers ?? []).some((attacker) => attacker.cardId === permanent.id)) return false
      if (targetCreatureFilter === 'powerAtLeast' || targetCreatureFilter === 'powerAtMost') {
        const power = permanent.derivedPower ?? (permanent.power !== undefined ? Number(permanent.power) : null)
        if (power === null || !Number.isSafeInteger(power)) return false
        if (targetCreatureFilter === 'powerAtLeast' && power < (targetCreaturePower ?? 0)) return false
        if (targetCreatureFilter === 'powerAtMost' && power > (targetCreaturePower ?? 0)) return false
      }
      return true
    }
    for (const seat of seats) {
      if (!seat.occupied || seat.isEliminated) continue
      if (
        !creatureOnly
        && !(card.rulesSpell?.targetController === 'opponent' && seat.id === casterSeatId)
        && canTargetPlayer(seat, actorSeat, turnState, card, 'spell')
      ) {
        choices.push({ label: `${getSeatDisplayName(seat)} (${seat.lifeTotal} life)`, targets: { targetSeatId: seat.id } })
      }
      if (playerOnly) continue
      for (const permanent of seat.battlefieldCards) {
        if (!isPermanentCurrentlyCreature(permanent) || (permanent.isFlipped && !/\bCreature\b/i.test(permanent.type_line))) continue
        if (!matchesTargetCreatureFilter(permanent)) continue
        if (card.rulesSpell?.targetController === 'opponent' && seat.id === casterSeatId) continue
        if (card.rulesSpell?.targetController === 'controller' && seat.id !== casterSeatId) continue
        if (!canTargetBattlefieldPermanent(permanent, seat, actorSeat, turnState, true, card, 'spell', seats)) continue
        choices.push({ label: `${permanent.name} — ${getSeatDisplayName(seat)}`, targets: { targetCardId: permanent.id } })
      }
    }
    const targetCreatureLabel = targetCreatureFilter === 'tapped' ? 'a tapped creature'
      : targetCreatureFilter === 'nonblack' ? 'a nonblack creature'
        : targetCreatureFilter === 'attacking' ? 'an attacking creature'
          : targetCreatureFilter === 'powerAtLeast' ? `a creature with power ${targetCreaturePower} or greater`
            : targetCreatureFilter === 'powerAtMost' ? `a creature with power ${targetCreaturePower} or less`
              : 'a creature'
    promptText = creatureOnly
      ? `Choose ${targetCreatureLabel} for ${card.name} to target.`
      : `Choose a creature or player for ${card.name} to target.`
  } else if (targetKind === 'permanent' || targetKind === 'nonlandPermanent' || targetKind === 'land') {
    const nonlandOnly = targetKind === 'nonlandPermanent'
    const targetPermanentFilter = targetKind === 'land' ? 'land' : card.rulesSpell?.targetPermanentFilter
    const matchesTargetPermanentFilter = (typeLine: string) =>
      targetPermanentFilter === undefined
      || (targetPermanentFilter === 'artifact' && /\bArtifact\b/i.test(typeLine))
      || (targetPermanentFilter === 'artifactOrCreature' && /\b(?:Artifact|Creature)\b/i.test(typeLine))
      || (targetPermanentFilter === 'enchantment' && /\bEnchantment\b/i.test(typeLine))
      || (targetPermanentFilter === 'artifactOrEnchantment' && /\b(?:Artifact|Enchantment)\b/i.test(typeLine))
      || (targetPermanentFilter === 'land' && /\bLand\b/i.test(typeLine))
      || (targetPermanentFilter === 'creatureOrPlaneswalker' && /\b(?:Creature|Planeswalker)\b/i.test(typeLine))
      || (targetPermanentFilter === 'creatureOrEnchantment' && /\b(?:Creature|Enchantment)\b/i.test(typeLine))
      || (targetPermanentFilter === 'artifactOrLand' && /\b(?:Artifact|Land)\b/i.test(typeLine))
    for (const seat of seats) {
      if (!seat.occupied || seat.isEliminated) continue
      for (const permanent of seat.battlefieldCards) {
        if (!/\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test(permanent.type_line)
          || (nonlandOnly && !permanent.isFlipped && /\bLand\b/i.test(permanent.type_line))
          || !matchesTargetPermanentFilter(permanent.type_line)) continue
        if (card.rulesSpell?.targetController === 'opponent' && seat.id === casterSeatId) continue
        if (card.rulesSpell?.targetController === 'controller' && seat.id !== casterSeatId) continue
        if (!canTargetBattlefieldPermanent(permanent, seat, actorSeat, turnState, true, card, 'spell', seats)) continue
        choices.push({ label: `${permanent.name} — ${getSeatDisplayName(seat)}`, targets: { targetCardId: permanent.id } })
      }
    }
    const targetLabel = targetPermanentFilter === 'artifact' ? 'an artifact'
      : targetPermanentFilter === 'artifactOrCreature' ? 'an artifact or creature'
        : targetPermanentFilter === 'enchantment' ? 'an enchantment'
          : targetPermanentFilter === 'artifactOrEnchantment' ? 'an artifact or enchantment'
            : targetPermanentFilter === 'land' ? 'a land'
              : targetPermanentFilter === 'creatureOrPlaneswalker' ? 'a creature or planeswalker'
                : targetPermanentFilter === 'creatureOrEnchantment' ? 'a creature or enchantment'
                  : targetPermanentFilter === 'artifactOrLand' ? 'an artifact or land'
                    : nonlandOnly ? 'a nonland permanent' : 'a permanent'
    promptText = `Choose ${targetLabel} for ${card.name} to target.`
  } else if (targetKind === 'graveyardCard') {
    for (const { card: graveyardCard, label } of buildGraveyardTargetCandidates(seats, getSeatDisplayName, {
      filter: (gCard) => canTargetGraveyardCard(gCard, actorSeat, seats),
    })) {
      choices.push({ label, targets: { targetCardId: graveyardCard.id } })
    }
  } else if (targetKind) {
    showTableNotice(`${card.name} uses a target type that the client cannot select.`)
    return null
  }

  const targetWhere = card.rulesSpell?.targetWhere
  if (targetWhere) {
    const kept = choices.filter(({ targets }) => targets.targetCardId === undefined || seats.some((seat) =>
      [...seat.battlefieldCards, ...seat.graveyardCards].some((candidate) => candidate.id === targets.targetCardId
        && matchesCostFilter(candidate, targetWhere, { sourceId: card.id, casterSeatId }))))
    choices.splice(0, choices.length, ...kept)
  }

  const pairedTargets = card.rulesSpell?.pairedTargetRequirements
  if (pairedTargets) {
    const optionsFor = (requirements: Record<string, unknown>): { id: string; seatId?: number; stackObjectId?: string; label: string }[] =>
      requirements.stackSpell === true
        ? buildStackTargetCandidates(turnState.stack ?? [], seats, getSeatDisplayName, (item) => item.kind === 'spell')
          .map(({ stackObject, label }) => ({ id: `stack:${stackObject.id}`, stackObjectId: stackObject.id, label }))
        : [
          ...seats.flatMap((seat) => (seat.occupied && !seat.isEliminated && requirements.playersOnly !== true
            ? (requirements.graveyard === true ? seat.graveyardCards : seat.battlefieldCards)
              .filter((candidate) => matchesTargetRequirements(candidate, seat.id, casterSeatId, requirements, card.id))
              .filter((candidate) => requirements.graveyard === true
                ? canTargetGraveyardCard(candidate, actorSeat, seats)
                : canTargetBattlefieldPermanent(candidate as BattlefieldCard, seat, actorSeat, turnState, true, card, 'spell', seats))
              .map((candidate) => ({
                id: candidate.id,
                label: `${candidate.name} — ${getSeatDisplayName(seat)}${requirements.graveyard === true ? "'s graveyard" : ''}`,
              }))
            : [])),
          ...(requirements.allowPlayers === true
            ? buildPlayerTargetCandidates(seats, getSeatDisplayName, {
              excludeSeatId: requirements.requireOpponent === true ? casterSeatId : undefined,
              formatLabel: (seat, displayName) => `${displayName} (${seat.lifeTotal} life)`,
            })
              .filter(({ seat }) => canTargetPlayer(seat, actorSeat, turnState, card, 'spell'))
              .map(({ seat, label }) => ({ id: `seat:${seat.id}`, seatId: seat.id, label }))
            : []),
        ]
    const picked: ({ id: string; seatId?: number; stackObjectId?: string; label: string } | undefined)[] = []
    for (const [index, requirements] of pairedTargets.entries()) {
      const options = optionsFor(requirements).filter((option) => !picked.some((chosen) => chosen?.id === option.id))
      const optional = requirements.optional === true
      if (options.length === 0 && optional) {
        picked.push(undefined)
        continue
      }
      if (options.length === 0) {
        showTableNotice(`There are not enough legal targets for ${card.name}.`)
        return null
      }
      const kickedNote = requirements.onlyIfKicked === true ? ' (only with the optional cost paid)'
        : requirements.unlessKicked === true ? ' (only without the optional cost)' : ''
      const optionCardIds = options.map((option) =>
        option.seatId === undefined && option.stackObjectId === undefined ? option.id : undefined)
      const optionSeatIds = options.map((option) => option.seatId)
      const optionStackObjectIds = options.map((option) => option.stackObjectId)
      const pickedIndex = await promptDialog.chooseOne(
        card.name,
        `Choose the ${['first', 'second', 'third'][index]} target for ${card.name}${kickedNote}:`,
        options.map((option) => option.label),
        optional
          ? { noneLabel: 'No target', eyebrow: 'TARGETING', optionCardIds, optionSeatIds, optionStackObjectIds }
          : { eyebrow: 'TARGETING', optionCardIds, optionSeatIds, optionStackObjectIds },
      )
      if (pickedIndex === null) return null
      if (optional && pickedIndex === -1) {
        picked.push(undefined)
        continue
      }
      const option = options[pickedIndex]
      if (!option) return null
      picked.push(option)
    }
    const [firstPicked, secondPicked, thirdPicked] = picked
    choices.splice(0, choices.length, {
      label: picked.filter(Boolean).map((option) => option?.label).join(', then ') || 'No targets',
      targets: {
        ...(!firstPicked ? {} : firstPicked.stackObjectId !== undefined ? { stackObjectId: firstPicked.stackObjectId }
          : firstPicked.seatId === undefined ? { targetCardId: firstPicked.id }
            : { targetSeatId: firstPicked.seatId }),
        ...(!secondPicked ? {} : secondPicked.seatId === undefined ? { secondTargetCardId: secondPicked.id }
          : { secondTargetSeatId: secondPicked.seatId }),
        ...(!thirdPicked ? {} : thirdPicked.seatId === undefined ? { thirdTargetCardId: thirdPicked.id }
          : { thirdTargetSeatId: thirdPicked.seatId }),
      },
    })
    promptText = `Confirm the targets for ${card.name}.`
  }

  const targetCount = card.rulesSpell?.targetCount
  if (targetCount) {
    const cardOptions = choices.filter(({ targets }) => seats.some((seat) =>
      [...seat.battlefieldCards, ...seat.graveyardCards].some((candidate) => candidate.id === targets.targetCardId
        && matchesTargetRequirements(candidate, seat.id, casterSeatId, card.rulesSpell?.targetRequirements))))
    const playerOptions = card.rulesSpell?.targetCountPlayers === true
      ? buildPlayerTargetCandidates(seats, getSeatDisplayName, { formatLabel: (_seat, name) => name })
        .filter(({ seat }) => canTargetPlayer(seat, actorSeat, turnState, card, 'spell'))
        .map(({ seat, label }) => ({ label, targets: { targetSeatId: seat.id } as SpellCastTargets }))
      : []
    const options = [...cardOptions, ...playerOptions]
    if (options.length < targetCount.min) {
      showTableNotice(`There are not enough legal targets for ${card.name}.`)
      return null
    }
    const targetCountX = card.rulesSpell?.targetCountX
    let selection: number[]
    if (options.length === 0) {
      selection = []
    } else {
      const question = targetCountX === 'exactly'
        ? `Choose X targets for ${card.name} (X will match the number chosen):`
        : targetCountX === 'upTo'
          ? `Choose up to X targets for ${card.name}:`
          : targetCount.min === targetCount.max
            ? `Choose ${targetCount.min} target${targetCount.min === 1 ? '' : 's'} for ${card.name}:`
            : targetCount.min === 0
              ? `Choose up to ${targetCount.max} target${targetCount.max === 1 ? '' : 's'} for ${card.name}:`
              : `Choose ${targetCount.min} to ${targetCount.max} targets for ${card.name}:`
      const picked = await promptDialog.chooseMany(
        card.name,
        question,
        options.map((option) => option.label),
        {
          min: targetCount.min,
          max: targetCount.max,
          eyebrow: 'TARGETING',
          optionCardIds: options.map((option) => option.targets.targetCardId),
          optionSeatIds: options.map((option) => option.targets.targetSeatId),
        },
      )
      if (picked === null) return null
      selection = picked
    }
    const chosen = [...selection].sort((left, right) => left - right).map((index) => options[index])
    const maxTotalManaValue = card.rulesSpell?.targetMaxTotalManaValue
    if (maxTotalManaValue !== undefined && chosen.reduce((total, option) => total + (seats
      .flatMap((seat) => [...seat.battlefieldCards, ...seat.graveyardCards])
      .find((candidate) => candidate.id === option.targets.targetCardId)?.cmc ?? 0), 0) > maxTotalManaValue) {
      showTableNotice(`Choose targets for ${card.name} with total mana value ${maxTotalManaValue} or less.`)
      return null
    }
    if (targetCountX === 'exactly' && controls.xValue && !controls.xValueOption?.hidden) controls.xValue.value = String(chosen.length)
    const targetCardIds = chosen.flatMap((option) => option.targets.targetCardId ?? [])
    const targetSeatIds = chosen.flatMap((option) => option.targets.targetSeatId ?? [])
    const divideAmount = card.rulesSpell?.targetDivideAmount
    let divisions: number[] | undefined
    if (divideAmount !== undefined && chosen.length > 1) {
      let totalToDivide: number
      if (typeof divideAmount === 'number') {
        totalToDivide = divideAmount
      } else if (divideAmount === 'X') {
        const pickedX = await promptDialog.promptNumber(
          card.name,
          `Choose a value for X (at least ${chosen.length}) to divide among the targets:`,
          { min: chosen.length, max: 999, initial: chosen.length, label: 'X', eyebrow: 'DECISION' },
        )
        if (pickedX === null) return null
        totalToDivide = pickedX
      } else if ('x' in divideAmount) {
        const minX = Math.max(0, chosen.length - divideAmount.plus)
        const pickedX = await promptDialog.promptNumber(
          card.name,
          `Choose a value for X (at least ${minX}; divides X + ${divideAmount.plus} among the targets):`,
          { min: minX, max: 999, initial: minX, label: 'X', eyebrow: 'DECISION' },
        )
        if (pickedX === null) return null
        totalToDivide = pickedX + divideAmount.plus
      } else {
        const validTotals = divideAmount.oneOf.filter((amount) => Number.isSafeInteger(amount) && amount >= chosen.length)
        if (validTotals.length === 0) {
          showTableNotice(`Cannot divide among ${chosen.length} targets for ${card.name}.`)
          return null
        }
        if (validTotals.length === 1) {
          totalToDivide = validTotals[0]
        } else {
          const pickedIndex = await promptDialog.chooseOne(
            card.name,
            `Choose the total amount to divide among the ${chosen.length} targets of ${card.name}:`,
            validTotals.map((amount) => String(amount)),
            { eyebrow: 'DECISION' },
          )
          if (pickedIndex === null) return null
          totalToDivide = validTotals[pickedIndex]
        }
      }
      const shares = await promptDialog.divide(
        card.name,
        `Divide ${totalToDivide} among the targets of ${card.name} (at least 1 each):`,
        chosen.map((option) => option.label),
        totalToDivide,
        {
          eyebrow: 'DECISION',
          optionCardIds: chosen.map((option) => option.targets.targetCardId),
          optionSeatIds: chosen.map((option) => option.targets.targetSeatId),
        },
      )
      if (shares === null) return null
      divisions = shares
      const announcedX = dividedX(divideAmount, shares)
      if (announcedX !== undefined && controls.xValue && !controls.xValueOption?.hidden) controls.xValue.value = String(announcedX)
    }
    choices.splice(0, choices.length, {
      label: `Cast with ${chosen.length} target${chosen.length === 1 ? '' : 's'}`,
      targets: { targetCardIds, ...(targetSeatIds.length ? { targetSeatIds } : {}), ...(divisions ? { divisions } : {}) },
    })
    promptText = `Confirm the targets for ${card.name}.`
  }

  if (controls.mutate && targetKind !== 'creature') {
    const ownerSeat = seats.find((seat) => seat.id === casterSeatId)
    for (const permanent of ownerSeat?.battlefieldCards ?? []) {
      if (!/\bCreature\b/i.test(permanent.type_line) || /\bHuman\b/i.test(permanent.type_line) || permanent.isFlipped) continue
      choices.push({
        label: `${permanent.name} — ${getSeatDisplayName(ownerSeat!)}`,
        targets: { targetCardId: permanent.id },
        mutate: true,
      })
    }
  }

  if (allowsUntargetedMode(card.rulesSpell, targetKind)) {
    choices.push({ label: 'No target (for a mode without a target)', targets: {} })
  }
  return { choices, promptText }
}
