// Pure engine builders converting declarative activated and triggered ability
// definitions into the runtime rule-definition shape. Kept inside server/engine/
// so runtime ops never depend on server/card-scripts/imported/ or load active.json.

export { triggerTargetKind, triggeredAbility } from './trigger-builders.mjs'

// SW38 (CR 601.2d / 115.6): a target with a positive `divideAmount` requires at
// least 1 target (each target must receive at least 1 of the divided amount).
export function withDividedMinTargets(value) {
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const updated = withDividedMinTargets(item)
      if (updated !== item) changed = true
      return updated
    })
    return changed ? next : value
  }
  if (!value || typeof value !== 'object') return value
  let changed = false
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    const updated = withDividedMinTargets(entry)
    if (updated !== entry) changed = true
    out[key] = updated
  }
  const hasDivideAmount = (Number.isInteger(out.divideAmount) && out.divideAmount > 0)
    || (out.divideAmount !== null && typeof out.divideAmount === 'object' && !Array.isArray(out.divideAmount))
  if (hasDivideAmount && out.divideAmongUpTo !== true && out.divideUpTo !== true && !(Number.isInteger(out.minTargets) && out.minTargets >= 1)) {
    out.minTargets = 1
    changed = true
  }
  return changed ? out : value
}

const COLOR_LETTERS = Object.freeze({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' })

// A permanent's activated abilities in the rule-definition shape card-rules
// uses (`kind: 'ruleSequence'`).
export function activatedAbility(ability) {
  if (ability.mana) {
    const { colors: listed, amount, spellRestriction, choice, each, onlyColorsAmong, combination, spendEffect } = ability.mana
    const colors = listed ?? ['white']
    return {
      kind: 'ruleSequence',
      manaCost: structuredClone(ability.cost.manaCost ?? { generic: 0 }),
      ...(ability.cost.manaX ? { manaCostX: true } : {}),
      ...(ability.cost.xMultiplier !== undefined ? { manaCostXMultiplier: ability.cost.xMultiplier } : {}),
      tapCost: ability.cost.tap === true,
      ...(ability.cost.exert === true ? { exertCost: true } : {}),
      ...(ability.cost.life !== undefined ? { lifeCost: ability.cost.life } : {}),
      sacrificeSource: ability.cost.sacrificeSelf === true,
      ...(ability.exileSource === true ? { exileSource: true } : {}),
      ...(ability.oncePerTurn === true ? { oncePerTurn: true } : {}),
      ...(ability.onlyOncePerObject === true ? { onlyOncePerObject: true } : {}),
      ...(Number.isSafeInteger(ability.maxPerTurn) && ability.maxPerTurn >= 2 ? { maxPerTurn: ability.maxPerTurn } : {}),
      ...(ability.costParts ? { costParts: structuredClone(ability.costParts) } : {}),
      ...(ability.restriction ? { activationRestriction: structuredClone(ability.restriction) } : {}),
      ...(ability.exhaust === true ? { exhaustAbility: true } : {}),
      ...(ability.additionalPermanentCost
        ? { additionalPermanentCost: structuredClone(ability.additionalPermanentCost),
          allowSourceAdditionalCost: ability.allowSourceAdditionalCost !== false } : {}),
      ...(ability.cost.discardCostCount !== undefined ? { discardCostCount: ability.cost.discardCostCount } : {}),
      ...(ability.cost.removeCounter ? { removeCounterCost: structuredClone(ability.cost.removeCounter) } : {}),
      ...(ability.cost.minimumX !== undefined ? { minimumX: ability.cost.minimumX } : {}),
      ...(ability.cost.addCounter ? { addCounterCost: structuredClone(ability.cost.addCounter) } : {}),
      manaAbility: true,
      ...(combination === true ? { manaChoice: 'manaBundle', manaChoiceColors: [...colors], manaChoiceCount: structuredClone(amount) }
        : each === true ? { ...(spellRestriction ? { manaRestriction: spellRestriction } : {}) }
        : choice !== undefined ? { manaChoice: choice }
        : colors.length === 5 ? { manaChoice: 'color' }
        : colors.length > 1 ? { manaChoice: 'colors', manaChoiceColors: [...colors] } : {}),
      instructions: onlyColorsAmong ? [{ type: 'effectProgram', label: 'For each color among those permanents, add one mana of that color.',
        program: colors.map((color) => ({ do: 'if', condition: { exists: { ...structuredClone(onlyColorsAmong), hasColor: COLOR_LETTERS[color] } },
          then: [{ op: 'addMana', player: 'you', color, amount: 1, ...(spellRestriction ? { spellRestriction } : {}) }] })) }]
      : combination === true ? [{ type: 'effectProgram', mana: { seatId: 'controller', color: colors[0], amount: 1, ...(spellRestriction ? { spellRestriction } : {}) }, program: [{ op: 'addMana', fromMana: true }] }]
      : amount === 0 ? structuredClone(ability.effect ?? [])
      : each === true ? colors.map((color) => ({ type: 'effectProgram', mana: { seatId: 'controller', color, amount: 1,
        ...(spellRestriction ? { spellRestriction } : {}) }, program: [{ op: 'addMana', fromMana: true }] }))
      : [{ type: 'effectProgram', mana: { seatId: 'controller', color: colors[0], amount: structuredClone(amount),
        ...(amount?.kind === 'sourceCounterCount' ? { sourceCardId: 'sourceCard' } : {}),
        ...(spellRestriction ? { spellRestriction } : {}),
        ...(spendEffect ? { spendEffect: structuredClone(spendEffect) } : {}) }, program: [{ op: 'addMana', fromMana: true }] },
      ...(ability.effect ? structuredClone(ability.effect) : [])],
    }
  }
  return {
    kind: 'ruleSequence',
    ...(ability.activationZone ? { activationZone: ability.activationZone } : {}),
    sacrificeSource: ability.cost.sacrificeSelf === true,
    ...(ability.exileSource === true ? { exileSource: true } : {}),
    ...(ability.discardSource === true ? { discardSource: true } : {}),
    ...(ability.revealSource === true ? { revealSource: true } : {}),
    ...(ability.activationXFromLinkedExiledMv === true ? { activationXFromLinkedExiledMv: true } : {}),
    ...(ability.cantBeCopied === true ? { cantBeCopied: true } : {}),
    ...(ability.additionalPermanentCost
      ? { additionalPermanentCost: structuredClone(ability.additionalPermanentCost),
        allowSourceAdditionalCost: ability.allowSourceAdditionalCost !== false } : {}),
    ...(ability.oncePerTurn === true ? { oncePerTurn: true } : {}),
    ...(ability.onlyOncePerObject === true ? { onlyOncePerObject: true } : {}),
    ...(Number.isSafeInteger(ability.maxPerTurn) && ability.maxPerTurn >= 2 ? { maxPerTurn: ability.maxPerTurn } : {}),
    ...(ability.anyPlayer === true ? { anyPlayerMayActivate: true } : {}),
    ...(ability.opponentsOnly === true ? { opponentsOnlyMayActivate: true } : {}),
    ...(ability.onlyEnchantedCreatureController === true ? { onlyEnchantedCreatureController: true } : {}),
    ...(ability.witheringWispsSnowSwampLimit === true ? { witheringWispsSnowSwampLimit: true } : {}),
    ...(ability.requireSuspended === true ? { requireSuspended: true } : {}),
    ...(ability.exhaust === true ? { exhaustAbility: true } : {}),
    ...(ability.cost.life !== undefined ? { lifeCost: ability.cost.life } : {}),
    ...(ability.cost.energy !== undefined ? { energyCost: ability.cost.energy } : {}),
    ...(ability.cost.energyX === true ? { energyCostX: true } : {}),
    ...(ability.cost.manaCost ? { manaCost: structuredClone(ability.cost.manaCost) } : {}),
    ...(ability.cost.manaX ? { manaCostX: true } : {}),
    ...(ability.cost.minimumX !== undefined ? { minimumX: ability.cost.minimumX } : {}),
    ...(ability.cost.xColor ? { manaCostXColor: ability.cost.xColor } : {}),
    ...(ability.cost.xMultiplier !== undefined ? { manaCostXMultiplier: ability.cost.xMultiplier } : {}),
    ...(ability.cost.reductionPerArtifact !== undefined ? { genericCostReductionPerArtifact: ability.cost.reductionPerArtifact } : {}),
    ...(ability.cost.reductionCount !== undefined ? { genericCostReductionCount: structuredClone(ability.cost.reductionCount) } : {}),
    ...(ability.cost.reductions !== undefined ? { costReductions: structuredClone(ability.cost.reductions) } : {}),
    ...(ability.cost.reductionIfAllTargetsYouControl !== undefined ? { reductionIfAllTargetsYouControl: ability.cost.reductionIfAllTargetsYouControl } : {}),
    ...(ability.cost.genericPerPlusOneCounter === true ? { genericPerPlusOneCounter: true } : {}),
    ...(ability.cost.genericPerSleightCounter === true ? { genericPerSleightCounter: true } : {}),
    ...(ability.cost.manaCostFromEnchantedCreature === true ? { manaCostFromEnchantedCreature: true } : {}),
    ...(ability.cost.removeCounter ? { removeCounterCost: structuredClone(ability.cost.removeCounter) } : {}),
    ...(ability.cost.removeAllCounters ? { removeAllCountersCost: structuredClone(ability.cost.removeAllCounters) } : {}),
    ...(ability.cost.addCounter ? { addCounterCost: structuredClone(ability.cost.addCounter) } : {}),
    ...(ability.cost.untapSource ? { untapSource: true } : {}),
    ...(ability.cost.returnSourceToHand ? { returnSourceToHand: true } : {}),
    ...(ability.cost.putSourceOnLibraryBottom ? { putSourceOnLibraryBottom: true } : {}),
    ...(ability.cost.unattachEquipment ? { unattachEquipmentSource: true } : {}),
    ...(ability.cost.returnEquipmentToHand ? { returnEquipmentSourceToHand: true } : {}),
    ...(ability.cost.hybridMana ? { hybridManaSymbols: structuredClone(ability.cost.hybridMana) } : {}),
    ...(ability.cost.phyrexianMana ? { hybridManaSymbols: ability.cost.phyrexianMana.map((color) => [color, 'life']),
      phyrexianHybridMana: true } : {}),
    ...(ability.cost.loyalty !== undefined ? { manaCost: {}, loyaltyCost: ability.cost.loyalty,
      ...(ability.cost.loyaltyX === true ? { loyaltyCostX: true } : {}) } : {}),
    tapCost: ability.cost.tap === true,
    ...(ability.cost.exert === true ? { exertCost: true } : {}),
    ...(ability.cost.discardCostCount !== undefined ? { discardCostCount: ability.cost.discardCostCount } : {}),
    ...(ability.costParts ? { costParts: structuredClone(ability.costParts) } : {}),
    ...(ability.cost.exileTopLibraryCost === true ? { exileTopCardsCost: 1 } : {}),
    ...(ability.sorcerySpeed ? { sorcerySpeed: true } : {}),
    ...(ability.restriction ? { activationRestriction: structuredClone(ability.restriction) } : {}),
    ...(ability.opponentChoosesTarget === true ? {
      opponentChoosesTarget: true,
      ...(ability.opponentChoiceFilter ? { opponentChoiceFilter: ability.opponentChoiceFilter } : {}),
      ...(ability.opponentChoiceFromFirstTargetController === true ? { opponentChoiceFromFirstTargetController: true } : {}),
    } : {}),
    ...(Array.isArray(ability.modes) && ability.modes.length > 0 ? {
      chooseModeOnActivation: true,
      activationModes: ability.modes.map((mode, idx) => ({
        id: `mode-${idx}`,
        label: mode.label,
        ...(Array.isArray(mode.targets) ? { targets: structuredClone(mode.targets) } : {}),
        instructions: structuredClone(mode.effect),
      })),
    } : {}),
    instructions: structuredClone(ability.effect),
  }
}
