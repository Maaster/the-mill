// Native card-script compiler: compiles validated face/ability card-script
// definitions (server/card-scripts/authored/) into the runtime surface shape
// merged by server/card-scripts/generated/merge.mjs.

import { getOracleProfileHash } from '../card-rules/oracle-text-normalization.mjs'
import {
  applyCardTextFacts,
  buildBackFaceTextFacts,
  isLandCard,
  normalizeMergedSurfaces,
} from './generated/surface-normalization.mjs'
import { manaValueOf } from '../faces/spell-faces.mjs'
import { toReplacementEffects } from '../engine/abilities.mjs'
import { activatedAbility, triggeredAbility, withDividedMinTargets } from '../engine/ability-builders.mjs'
export { activatedAbility, triggeredAbility }
import { entersAsCopyProgram, entryCardNameChoiceSteps, entryChoiceSteps } from '../engine/common-programs.mjs'
import { overloadEffect } from '../engine/overload.mjs'
import {
  FACE_STATIC_RULE_FLAGS,
  IMPORTED_KEYWORD_ABILITIES,
  RULE_KINDS,
  STATIC_BOOLEAN_RULE_FLAGS,
} from './generated/rule-flag-tables.mjs'
export { FACE_STATIC_RULE_FLAGS }

// A split card's two halves are each an instant or sorcery with one spell
// ability; the cast chooses one (choices.splitFaceIndex).
export function isSplitDefinition(definition) {
  return definition?.faces.length === 2 && definition.faces.every((face) => !face.permanentSpell
    && face.abilities.length === 1 && face.abilities[0].kind === 'spell')
    && !/\b(?:Adventure|Omen)\b/.test(definition.faces[1].typeLine ?? '')
}

// MF1: a permanent face (or P6.2D: sorcery/instant with an Adventure) and an instant or sorcery face cast instead of it
// (Adventure, Omen). MF3: or a prepare spell, a copy of which is cast while the
// permanent is prepared.
export function isSpellFaceDefinition(definition) {
  return definition?.faces.length === 2
    && (Boolean(definition.faces[0].permanentSpell)
      || (/\b(?:Adventure|Omen)\b/.test(definition.faces[1].typeLine ?? '')
        && definition.faces[0].abilities.length === 1 && definition.faces[0].abilities[0].kind === 'spell'))
    && /^(?:Instant|Sorcery)\b/.test(definition.faces[1].typeLine)
    && definition.faces[1].abilities.length === 1 && definition.faces[1].abilities[0].kind === 'spell'
}

// MF2: a permanent or a spell with a land on its back; the land is the stored `land` surface.
export function isLandBackDefinition(definition) {
  return definition?.faces.length === 2 && definition.faces[1].typeLine === 'Land' && definition.faces[1].abilities.length === 0
}

// TD1: a transforming double-faced card: two permanent faces (a modal card with
// two permanent faces isn't imported).
export function isTransformDefinition(definition) {
  return definition?.faces.length === 2 && definition.faces.every((face) => Boolean(face.permanentSpell))
}

// TF2A: the same for a definition in the imported form (an authored two-faced card's; generated/merge.mjs).
export function backFaceOfDefinition(definition) {
  if (!isTransformDefinition(definition)) return null
  return { abilities: permanentFaceAbilities(definition.faces[1]), spell: permanentSpellFromFace(definition.faces[1]) }
}

const COST_LETTERS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }
// The spell faces of a spell-face definition (Adventure, Omen, Prepare), by face index.
export function spellFacesOfDefinition(definition) {
  if (!isSpellFaceDefinition(definition)) return null
  const face = definition.faces[1]
  const spell = spellFromAbility(face.abilities[0], face.typeLine)
  if (!spell) return null
  const symbols = face.manaCost
  return [null, { ...spell, adventureSpell: true, adventureManaValue: manaValueOf(symbols),
    adventureColors: Object.values(COST_LETTERS).filter((letter) => new RegExp(`\\{[^}]*${letter}[^}]*\\}`).test(symbols)) }]
}

// TF2A: the spell of a definition in the imported form (an authored two-faced card's; generated/merge.mjs).
export function spellOfDefinition(definition, card, faceIndex = 0) {
  if (isSpellFaceDefinition(definition) || isTransformDefinition(definition)) {
    if (faceIndex !== 0) return null
    const face = definition.faces[0]
    return face.permanentSpell ? permanentSpellFromFace(face) : spellFromAbility(face.abilities[0], face.typeLine)
  }
  if (isSplitDefinition(definition)) {
    if (faceIndex !== 0 && faceIndex !== 1) return null
    const half = definition.faces[faceIndex]
    const spell = spellFromAbility(half.abilities[0], half.typeLine)
    if (!spell) return null
    // EK4: an Aftermath half is cast only from its owner's graveyard, with its
    // own cost and effect (castSpell's 'aftermath' zone), then exiled.
    const aftermath = half.abilities[0].aftermath === true ? { aftermathSpell: true,
      aftermathCost: structuredClone(spell.manaCost), aftermathInstructions: structuredClone(spell.instructions) } : {}
    // Fuse: the first half may be cast with the second (both from the hand).
    const other = definition.faces[1].abilities[0]
    const fuse = faceIndex === 0 && half.abilities[0].fuse === true
      ? { fuseCost: structuredClone(other.manaCost), fuseInstructions: fusedHalfInstructions(half.abilities[0].effect, other.effect) } : {}
    return { ...spell, splitSpell: true, splitFaceIndex: faceIndex, ...aftermath, ...fuse }
  }
  if (!definition || (definition.faces.length !== 1 && !(faceIndex === 0 && isLandBackDefinition(definition)))) return null
  const face = definition.faces[0]
  // A permanent: the imported definition supplies the permanent spell.
  if (face.permanentSpell) return permanentSpellFromFace(face)
  const ability = face.abilities.find((candidate) => candidate.kind === 'spell')
  if (!ability) return null
  return spellFromAbility(ability, isLandBackDefinition(definition) ? face.typeLine
    : typeof card.type_line === 'string' ? card.type_line : '')
}

// TF1B: a fused split spell's second half (702.102d). When each half declares
// one target, the second half's is the spell's second paired target
// (`secondTargetCard` / `secondTargetSeat`, declared-targets.mjs): its
// instructions name that target in their target fields, as an instruction
// about the second target of a two-target spell does (rules-casting).
const declaredTargetsOf = (effect) => (effect ?? []).filter((instruction) => instruction?.type === 'effectProgram')
  .flatMap((instruction) => instruction.targets ?? [])
const FUSE_CARD_SLOTS = ['targetCard', 'secondTargetCard', 'thirdTargetCard', 'fourthTargetCard', 'fifthTargetCard']
const FUSE_SEAT_SLOTS = ['targetSeat', 'secondTargetSeat']
const FUSE_SLOT_TO_FIELD = {
  targetCard: 'targetCardId',
  secondTargetCard: 'secondTargetCardId',
  thirdTargetCard: 'thirdTargetCardId',
  fourthTargetCard: 'fourthTargetCardId',
  fifthTargetCard: 'fifthTargetCardId',
  targetSeat: 'targetSeatId',
  secondTargetSeat: 'secondTargetSeatId',
}
function rewriteSlotRefs(value, fieldMap) {
  if (Array.isArray(value)) return value.map((item) => rewriteSlotRefs(item, fieldMap))
  if (!value || typeof value !== 'object') return value
  if (typeof value.slot === 'string' && Object.hasOwn(fieldMap, value.slot)) {
    return { ...value, slot: fieldMap[value.slot] }
  }
  const out = {}
  for (const [k, v] of Object.entries(value)) out[k] = rewriteSlotRefs(v, fieldMap)
  return out
}
function fusedHalfInstructions(firstEffect, secondEffect) {
  const instructions = structuredClone(secondEffect)
  const firstTargets = declaredTargetsOf(firstEffect)
  const secondTargets = declaredTargetsOf(secondEffect)
  if (firstTargets.length === 0 || secondTargets.length === 0) return instructions
  if (firstTargets.length === 1 && secondTargets.length === 1) {
    const SLOTS = { targetCard: 'secondTargetCard', targetSeat: 'secondTargetSeat' }
    return instructions.map((instruction) => instruction?.type !== 'effectProgram' ? instruction : {
      ...instruction,
      ...(instruction.targets ? { targets: instruction.targets.map((target) => ({ ...target,
        ...(target.cardId ? { cardId: SLOTS[target.cardId] ?? target.cardId } : {}),
        ...(target.seatId ? { seatId: SLOTS[target.seatId] ?? target.seatId } : {}) })) } : {}),
      ...(instruction.targetCardId ? { targetCardId: SLOTS[instruction.targetCardId] ?? instruction.targetCardId } : {}),
      ...(instruction.targetSeatId ? { targetSeatId: SLOTS[instruction.targetSeatId] ?? instruction.targetSeatId } : {}),
    })
  }
  // P6.2D (702.102d): fused split spells with 3+ total targets (e.g. Double Jump // Flying Kick, Flesh // Blood)
  // remap the second half's target slots into unused slots so target groups carry every half's targets cleanly.
  const usedCardSlots = new Set(firstTargets.map((t) => t.cardId).filter(Boolean))
  const usedSeatSlots = new Set(firstTargets.map((t) => t.seatId).filter(Boolean))
  const freeCardSlots = FUSE_CARD_SLOTS.filter((s) => !usedCardSlots.has(s))
  const freeSeatSlots = FUSE_SEAT_SLOTS.filter((s) => !usedSeatSlots.has(s))
  const slotMap = {}
  for (const target of secondTargets) {
    if (target.cardId && !Object.hasOwn(slotMap, target.cardId)) {
      slotMap[target.cardId] = freeCardSlots.shift() ?? target.cardId
    }
    if (target.seatId && !Object.hasOwn(slotMap, target.seatId)) {
      slotMap[target.seatId] = usedSeatSlots.has(target.seatId) ? (freeSeatSlots.shift() ?? target.seatId) : target.seatId
    }
  }
  const fieldMap = {}
  for (const [oldSlot, newSlot] of Object.entries(slotMap)) {
    if (FUSE_SLOT_TO_FIELD[oldSlot] && FUSE_SLOT_TO_FIELD[newSlot]) {
      fieldMap[FUSE_SLOT_TO_FIELD[oldSlot]] = FUSE_SLOT_TO_FIELD[newSlot]
    }
  }
  return instructions.map((instruction) => {
    if (instruction?.type !== 'effectProgram') return instruction
    const remapped = { ...instruction }
    if (Array.isArray(remapped.targets)) {
      remapped.targets = remapped.targets.map((target) => ({
        ...target,
        targetGroup: true,
        ...(target.cardId ? { cardId: slotMap[target.cardId] ?? target.cardId } : {}),
        ...(target.seatId ? { seatId: slotMap[target.seatId] ?? target.seatId } : {}),
      }))
    }
    for (const oldField of Object.keys(fieldMap)) {
      if (instruction[oldField] !== undefined) delete remapped[oldField]
    }
    for (const [oldField, newField] of Object.entries(fieldMap)) {
      if (instruction[oldField] !== undefined) {
        const oldVal = instruction[oldField]
        remapped[newField] = slotMap[oldVal] ?? oldVal
      }
    }
    if (Array.isArray(remapped.program)) {
      remapped.program = rewriteSlotRefs(remapped.program, fieldMap)
    }
    return remapped
  })
}

// A permanent's spell from its imported face. AS3: also an authored card's (generated/merge.mjs).
export function permanentSpellFromFace(face) {
  return {
    speed: 'sorcery',
    permanentType: face.permanentSpell.permanentType,
    manaCost: structuredClone(face.permanentSpell.manaCost),
    // Hybrid symbols ({W/U}, {2/W}; HM1): the cast chooses how each is paid.
    ...(face.permanentSpell.hybridMana ? { hybridManaSymbols: structuredClone(face.permanentSpell.hybridMana) } : {}),
    // KC1: Phyrexian symbols, payable with 2 life each.
    ...(face.permanentSpell.phyrexianMana ? { phyrexianManaSymbols: structuredClone(face.permanentSpell.phyrexianMana) } : {}),
    // An Aura targets the creature it will enchant (rules-instructions
    // attaches it on entry).
    ...(face.permanentSpell.enchant === 'creature' ? { targetKind: 'creature', aura: true } : {}),
    // TA6: "Enchant creature you control": a creature its caster controls.
    ...(face.permanentSpell.enchant === 'creatureYouControl'
      ? { targetKind: 'creature', aura: true, targetController: 'controller' } : {}),
    // TA4: "Enchant land".
    ...(face.permanentSpell.enchant === 'land' ? { targetKind: 'land', aura: true } : {}),
    // AU1: "Enchant <any permanent filter>".
    ...(typeof face.permanentSpell.enchant === 'object'
      ? { targetKind: 'permanent', aura: true, targetPermanentWhere: structuredClone(face.permanentSpell.enchant.where) } : {}),
    // AP1: "Enchant player" / "Enchant opponent": the Aura targets the player it will enchant.
    ...(face.permanentSpell.enchant === 'player' || face.permanentSpell.enchant === 'opponent'
      ? { targetKind: 'player', aura: true, ...(face.permanentSpell.enchant === 'opponent' ? { targetController: 'opponent' } : {}) } : {}),
    // SN5: "Enchant artifact" / "Enchant artifact or creature": a permanent of that kind.
    ...(face.permanentSpell.enchant === 'artifact' || face.permanentSpell.enchant === 'artifactOrCreature'
      ? { targetKind: 'permanent', aura: true, targetPermanentFilter: face.permanentSpell.enchant } : {}),
    ...Object.fromEntries(['cantBeCountered', 'entersTapped', 'entersPrepared', 'doesNotUntapDuringUntapStep', 'mayChooseNotToUntap', 'skipTurnToUntap', 'riot', 'devourX']
      .filter((fact) => face.permanentSpell[fact] === true).map((fact) => [fact, true])),
    ...(Number.isSafeInteger(face.permanentSpell.devour) ? { devour: face.permanentSpell.devour } : {}),
    ...(face.permanentSpell.devourFilter ? { devourFilter: structuredClone(face.permanentSpell.devourFilter) } : {}),
    // "Enters with N counters" (EC1).
    ...(face.permanentSpell.entryCounters ? { entryCounters: structuredClone(face.permanentSpell.entryCounters) } : {}),
    // "Affinity for artifacts" (AF1).
    ...(face.permanentSpell.affinityFor ? { affinityFor: face.permanentSpell.affinityFor } : {}),
    // TC8: "Offspring {cost}" (the engine's Offspring cast option).
    ...(face.permanentSpell.offspring ? { offspringCost: structuredClone(face.permanentSpell.offspring) } : {}),
    // P6.3C: "Casualty X" on planeswalker/permanent spells (Ob Nixilis, the Adversary).
    ...(face.permanentSpell.casualty !== undefined ? { casualty: face.permanentSpell.casualty } : {}),
    // P6.3E: entry replacement & commander tax fields.
    ...(face.permanentSpell.exileIfNotCastOrNoManaSpent === true ? { exileIfNotCastOrNoManaSpent: true } : {}),
    ...(face.permanentSpell.entersUnderOpponentControl === true ? { entersUnderOpponentControl: true } : {}),
    ...(face.permanentSpell.commanderTaxPaidWithLife === true ? { commanderTaxPaidWithLife: true } : {}),
    ...(face.permanentSpell.compleated === true ? { compleated: true } : {}),
    ...(face.permanentSpell.enchantGraveyardCard ? {
      aura: true,
      targetKind: 'graveyardCard',
      targetPermanentWhere: structuredClone(face.permanentSpell.enchantGraveyardCard),
      enchantGraveyardCard: structuredClone(face.permanentSpell.enchantGraveyardCard),
    } : {}),
    // CW3: "Squad {cost}" (the engine's Squad cast option).
    ...(face.permanentSpell.squad ? { squadCost: structuredClone(face.permanentSpell.squad) } : {}),
    // CW6 / D1: "Morph {cost}" (the engine's Morph cast option and turning face up).
    ...(face.permanentSpell.morph ? { morphCost: structuredClone(face.permanentSpell.morph) } : {}),
    ...(face.permanentSpell.morphX ? { morphX: true } : {}),
    ...(face.permanentSpell.morphXMultiplier !== undefined ? { morphXMultiplier: face.permanentSpell.morphXMultiplier } : {}),
    // FD1: "Morph—<a cost that isn't mana>" (cost parts paid as it is turned face up).
    ...(face.permanentSpell.morphCostParts ? { morphCostParts: structuredClone(face.permanentSpell.morphCostParts) } : {}),
    // KE1: "Madness {cost}" (the engine's Madness cast option).
    ...(face.permanentSpell.madness ? { madnessCost: structuredClone(face.permanentSpell.madness) } : {}),
    // KL1: "Mayhem {cost}" (the engine's Mayhem cast option).
    ...(face.permanentSpell.mayhem ? { mayhemCost: structuredClone(face.permanentSpell.mayhem) } : {}),
    // KT4: "Warp {cost}" (the engine's Warp cast option).
    ...(face.permanentSpell.warp ? { warpCost: structuredClone(face.permanentSpell.warp) } : {}),
    // KW7: "Emerge {cost}", "Spectacle {cost}", "Surge {cost}" (the engine's cast options).
    ...Object.fromEntries(['emerge', 'spectacle', 'surge'].filter((key) => face.permanentSpell[key])
      .map((key) => [`${key}Cost`, structuredClone(face.permanentSpell[key])])),
    // SU1: "Impending N—{cost}" (the engine's Impending cast option).
    ...(face.permanentSpell.impending ? { impendingCost: structuredClone(face.permanentSpell.impending.cost),
      impendingAmount: face.permanentSpell.impending.amount } : {}),
    // KW6: "Foretell {cost}" (the engine's Foretell action and cast from exile).
    ...(face.permanentSpell.foretell ? { foretellCost: structuredClone(face.permanentSpell.foretell) } : {}),
    // KT6: "Blitz {cost}" (the engine's Blitz cast option).
    ...(face.permanentSpell.multikicker ? { multikickerInstructions: [] } : {}),
    ...(face.permanentSpell.bestow ? { bestowCost: structuredClone(face.permanentSpell.bestow) } : {}),
    ...(face.permanentSpell.blitz ? { blitzCost: structuredClone(face.permanentSpell.blitz) } : {}),
    // KT8 / D1: "Disguise {cost}" (with optional quantity cost reduction).
    ...(face.permanentSpell.disguise ? { disguiseCost: structuredClone(face.permanentSpell.disguise) } : {}),
    ...(face.permanentSpell.disguiseX ? { disguiseX: true } : {}),
    ...(face.permanentSpell.disguiseXMultiplier !== undefined ? { disguiseXMultiplier: face.permanentSpell.disguiseXMultiplier } : {}),
    ...(face.permanentSpell.disguiseCostReduction !== undefined ? { disguiseCostReduction: structuredClone(face.permanentSpell.disguiseCostReduction) } : {}),
    // DF7: "Mutate {cost}" written in the definition (hybrid symbols the catalog can't hold); else the catalog cost.
    ...(face.permanentSpell.mutate ? { mutateCost: structuredClone(face.permanentSpell.mutate) } : {}),
    // FD1: "As this creature is turned face up, put N counters on it."
    ...(face.permanentSpell.turnedFaceUpCounters ? { turnedFaceUpCounters: structuredClone(face.permanentSpell.turnedFaceUpCounters) } : {}),
    // ED5: "Prototype {cost} — P/T" (the engine's Prototype cast option; 718.3b: the
    // prototyped permanent's colors are its prototype cost's).
    ...(face.permanentSpell.prototype ? { prototypeCost: structuredClone(face.permanentSpell.prototype.cost),
      prototypePower: face.permanentSpell.prototype.power, prototypeToughness: face.permanentSpell.prototype.toughness,
      prototypeColors: [...face.permanentSpell.prototype.colors] } : {}),
    // B29: "You can't spend mana to cast this spell" (rules-casting).
    ...(face.permanentSpell.cantSpendMana === true ? { cantSpendMana: true } : {}),
    // B29: "<Subtype> offering" (the engine's Offering cast option; rules-casting reads `offeringSubtype`).
    ...(face.permanentSpell.offeringSubtype ? { offering: true, offeringSubtype: face.permanentSpell.offeringSubtype } : {}),
    // ED6: "Sneak {cost}" and "Freerunning {cost}" on a creature spell.
    ...(face.permanentSpell.sneak ? { sneakCost: structuredClone(face.permanentSpell.sneak) } : {}),
    ...(face.permanentSpell.freerunning ? { freerunningCost: structuredClone(face.permanentSpell.freerunning) } : {}),
    // B16: an Echo cost that isn't mana, as the program that pays it or sacrifices the permanent (card-rules.mjs echoInstruction).
    ...(face.permanentSpell.echoProgram ? { echoProgram: structuredClone(face.permanentSpell.echoProgram) } : {}),
    // W1H: "Read ahead" on a Saga (the engine's Read ahead cast option; its value is the final chapter).
    ...(face.permanentSpell.readAhead ? { readAhead: true, readAheadFinalChapter: face.permanentSpell.readAhead } : {}),
    // KL2: "Prowl {cost}" on a creature spell.
    ...(face.permanentSpell.prowl ? { prowlCost: structuredClone(face.permanentSpell.prowl),
      prowlSubtypes: [...face.permanentSpell.prowlSubtypes] } : {}),
    // KL2: Escape (the engine's Escape cast option).
    ...(face.permanentSpell.escape ? { escapeCost: structuredClone(face.permanentSpell.escape),
      escapeExileCount: face.permanentSpell.escapeExileCount } : {}),
    // TD3: Disturb (the engine's Disturb cast option).
    ...(face.permanentSpell.disturb ? { disturbCost: structuredClone(face.permanentSpell.disturb) } : {}),
    // P6.2C: More Than Meets the Eye (CR 702.162).
    ...(face.permanentSpell.moreThanMeetsTheEye ? { moreThanMeetsTheEyeCost: structuredClone(face.permanentSpell.moreThanMeetsTheEye) } : {}),
    // SB1: "Dash {cost}" and "Evoke {cost}" (the engine's Dash and Evoke cast options).
    // PO1: Plot (card-rules getCardKeywordAbilitySummary `plot`).
    ...(face.permanentSpell.plot ? { plotCost: structuredClone(face.permanentSpell.plot) } : {}),
    ...(face.permanentSpell.dash ? { dashCost: structuredClone(face.permanentSpell.dash) } : {}),
    ...(face.permanentSpell.evoke ? { evokeCost: structuredClone(face.permanentSpell.evoke) } : {}),
    // P6.3A: Emerge from artifact, madness life payment, conditional cascade, treasure-only alt mana, delve linked.
    ...Object.fromEntries(['emergeFrom', 'madnessLifePayment', 'conditionalCascade', 'treasureOnlyAlternativeMana', 'delveLinked',
      // P6.3D: Haunt trigger, eternalize discard cost, custom boast cost, Circling Vultures special action.
      'hauntTrigger', 'eternalizeDiscardCount', 'boastCustomCost', 'circlingVulturesDiscardSpecialAction',
      // P6.3F: permanent spell traits & keyword cost parts.
      'spendOnlyBasicLandMana', 'castWhileSearching', 'bestowCostParts', 'castBestowFromGraveyard', 'bestowX',
      'blitzCostParts', 'castBlitzFromGraveyard', 'squadCostParts', 'unearthEnergyCost', 'asEntersCoinFlip', 'asEntersRollD6TwiceForPT',
      // P6.4A: Murktide Regent delve counters & Nine-Lives Familiar cast entry counters.
      'delveInstantSorceryCounters', 'entryCountersIfCast',
      // P6.4E: Blaster Hulk, Emblazoned Golem, Dralnu's Pet, Firestorm Phoenix.
      'reduceGenericByEnergyPaidOrLostThisTurn', 'kickerXDistinctColoredMana',
      'entryFlyingAndCountersFromDiscardedKickerMv', 'firestormPhoenixDiesReplacement',
      // P6.5B: Caller of the Hunt, Scarlet Spider.
      'additionalChooseCreatureTypeCost', 'entersCountersFromWebSlingingMv',
      // P6.5F: Timeline Culler, Undead Sprinter, Deadpool.
      'warpLifeCost', 'warpFromGraveyard', 'castFromGraveyardIfNonZombieDied',
      'entersCounterIfCastFromGraveyard', 'asEntersDeadpoolExchange']
      .filter((key) => face.permanentSpell[key] !== undefined).map((key) => [key, structuredClone(face.permanentSpell[key])])),
    // "Enters with X +1/+1 counters" (EX1) & P6.4C roll-X entry counters (Neverwinter Hydra).
    ...Object.fromEntries(['variableManaCost', 'variableManaCostMultiplier', 'entryCounterFromX', 'entryCountersFromRollX']
      .filter((key) => face.permanentSpell[key] !== undefined).map((key) => [key, structuredClone(face.permanentSpell[key])])),
    // "This spell costs {N} less/more to cast ...".
    ...Object.fromEntries(['costReductions', 'costIncreases', 'alternativeCosts', 'optionalCosts', 'additionalCosts',
      // KL3: "... sacrifice a creature or pay {3}" (the cast choice `additionalChoice`).
      'additionalCostChoices',
      // SC1 / B1 / A8A / B13: casting conditions, X bounds, flash modifiers, self-cast-from-zone permissions, and entry counter removal.
      'castCondition', 'flashCondition', 'xMin', 'xMax', 'flashCost', 'flashCostParts', 'flashSacrificeAtCleanup', 'castFromZones', 'entryRemoveAllCounters',
      // A12: "Kicker {X}".
      'kickerX',
      // B17: "... as though it had flash if it targets <a permanent>".
      'flashIfTargets',
      // A14: "if you controlled a Dragon as you cast this spell" on a permanent spell.
      'castCheck',
      // P6.4B: permanent spell traits.
      'auraCastTargetFilter', 'flashIfTeamwork', 'spendOnlyCreatureMana', 'noManaCost',
      'conditionalHybridAltCost', 'escapeLinkedExile', 'entryProgramOnUncast',
      'chooseTwoBasicLandTypesOnEntry', 'protectionFromSpellsAndCastThisTurnPermanents',
      // P6.4D: Curse of Leeches transform-attach-to-player.
      'transformAttachToPlayer'].filter((key) => face.permanentSpell[key] !== undefined)
      .map((key) => [key, structuredClone(face.permanentSpell[key])])),
    // CL2: "You may have this enter as a copy of ..." (the engine's entry copy).
    instructions: [
      ...(face.permanentSpell.entersAsCopy ? [entersAsCopyProgram(structuredClone(face.permanentSpell.entersAsCopy.from),
        face.permanentSpell.entersAsCopy.prompt, structuredClone(face.permanentSpell.entersAsCopy.exceptions),
        structuredClone(face.permanentSpell.entersAsCopy.condition), face.permanentSpell.entersAsCopy.whenYouDo)] : []),
      // EW1: "enters with your choice of a trample counter or a menace counter on it".
      ...(face.permanentSpell.entryCounterChoice ? [{ type: 'effectProgram', program: [
        { do: 'chooseOption', chooser: 'you', bind: 'entryCounter', prompt: 'Choose the counters it enters with.',
          from: { values: face.permanentSpell.entryCounterChoice.choices.map((kinds) => ({ value: kinds.join(','),
            label: kinds.map((kind) => `${kind} counter`).join(' and ') })) } },
        { op: 'recordEntryChoice', field: 'entryCounterKinds', from: 'entryCounter' }] }] : []),
      // A11: "As this creature enters, <a program>" (return a permanent, reveal cards, mill, put a counter on another
      // permanent; `addEntryCounters` for the counters it enters with), run as the spell resolves, before it enters.
      ...(face.permanentSpell.entryProgram ? [{ ...structuredClone(face.permanentSpell.entryProgram), asEnters: true }] : []),
      ...(face.permanentSpell.turnedFaceUpProgram ? [{ ...structuredClone(face.permanentSpell.turnedFaceUpProgram), asTurnedFaceUp: true }] : []),
      // EY1: "As this enters, choose a color / creature type / player / ...".
      ...(face.permanentSpell.entryChoice ? [{ type: 'effectProgram', program: entryChoiceSteps(face.permanentSpell.entryChoice) }] : []),
      // EW1: "As this enters, choose a (nonland) card name."
      ...(face.permanentSpell.entryCardName ? [{ type: 'effectProgram',
        program: entryCardNameChoiceSteps({
          allowLand: face.permanentSpell.entryCardName === 'any',
          ...(face.permanentSpell.entryCardName === 'noncreatureNonland' ? { cardNameFilter: 'noncreatureNonland' } : {}),
        }) }] : []),
    ],
  }
}

// An instant or sorcery spell definition from an imported spell ability.
// AS2: also an authored instant or sorcery (generated/merge.mjs).
export function spellFromAbility(ability, typeLine) {
  const isInstant = /\bInstant\b/i.test(typeLine)
  const isSorcery = /\bSorcery\b/i.test(typeLine)
  if (isInstant === isSorcery) return null
  // Keyword costs and flags use the hand-written spell definition fields.
  // SB4: escalateCost (the engine's Escalate cast option).
  // KW7: spectacleCost and surgeCost (the engine's Spectacle and Surge cast options).
  const keywordFields = Object.fromEntries(['flashbackCost', 'buybackCost', 'madnessCost', 'foretellCost', 'entwineCost', 'escalateCost',
    'spectacleCost', 'surgeCost',
    // NK1: "Flashback—{1}{U}, Pay 3 life": the parts beside the flashback cost's mana.
    'flashbackCostParts',
    'rebound', 'retrace', 'jumpStart', 'conspire', 'cipher', 'casualty', 'cantBeCountered', 'affinityFor', 'variableManaCost', 'variableManaCostMultiplier', 'foretellX', 'foretellXMultiplier',
    // B4: "Spend only black mana on X" (engine/x-mana-color.mjs).
    'variableManaCostColor', 'additionalCosts',
    'additionalCostChoices', 'costReductions', 'costIncreases', 'alternativeCosts', 'optionalCosts', 'castCondition', 'castCheck', 'cantBeCounteredCondition',
    'flashCondition', 'xMin', 'xMax', 'flashCost', 'flashCostParts', 'flashSacrificeAtCleanup', 'castFromZones',
    // A12: "Kicker {X}"; "This spell can't be copied".
    'kickerX', 'cantBeCopied',
    // B17: "... as though it had flash if it targets <a permanent>".
    'flashIfTargets',
    // KT2: Epic, Paradigm and Demonstrate (rules-casting reads the flags).
    'epic', 'paradigm', 'demonstrate',
    // LD2: Awaken and Recover (the cast options; engine/card-definition.mjs).
    'awakenCost', 'awakenAmount', 'recoverCost',
    // ED3: Harmonize; TRK (702.196): Beam me up; ED6: Sneak and Freerunning.
    'harmonizeCost', 'beamMeUpCost', 'sneakCost', 'freerunningCost',
    // KL1: Mayhem.
    'mayhemCost',
    // KL2: Prowl (the engine's Prowl cast option).
    'prowlCost', 'prowlSubtypes', 'escapeCost', 'escapeExileCount',
    // PO1: Plot, Overload, Strive and Splice.
    'plotCost', 'overloadCost', 'striveCost', 'splice',
    // P6.3A: X/cost-part variants & traits.
    'madnessX', 'madnessLifePayment', 'overloadXMultiplier', 'cleaveX', 'freerunningX', 'freerunningParts',
    'surgeXMultiplier', 'kickedSplitSecond', 'kickedDivideAmount', 'kickedAnyTarget', 'selfStackTargetTax',
    'spliceParts', 'spliceTwoTargets', 'treasureOnlyAlternativeMana',
    // P6.3D: pawprint budget, haunt trigger, stack activated ability, Torrent of Lava, Celestial Reunion, Hulk's Thunderclap.
    'pawprintBudget', 'hauntTrigger', 'stackActivatedAbility', 'grantsCreaturesPreventDamageFromSelfOnStack',
    'chooseCreatureTypeBeholdTwo', 'conditionalThirdTargetOnCostPaid',
    // P6.3E: per-extra-target cost (Fireball) & collect-evidence-from-targets (Urgent Necropsy).
    'perExtraTargetManaCost', 'collectEvidenceFromTargets',
    // P6.3F: spell cost-part variants, modal X / pawprints, X bounds & spend restrictions.
    'replicateCostParts', 'escalateCostParts', 'castTimeCreatureType', 'chooseObjectAsAdditionalCost',
    'definedX', 'modeCountEqualsX', 'xMaxSnowLands', 'castOnlyCombatBeforeBlockers', 'xSpendOnlyBlackOrRed',
    // P6.4B: spell traits.
    'additionalRepeatableCosts', 'targetCountFromRepeatableCosts', 'revealHandFreeCondition',
    'giftWidensStackTarget', 'cleaveRemovesStackTargetCondition', 'kickerWidensStackTarget', 'requireNotCastFromOwnersHand',
    // P6.4D: opponent chooses mode (Fatal Lore).
    'opponentChoosesMode',
    // P6.5A: spell traits (Dazzling Beauty, Lethal Exploit, All Hallow's Eve).
    'castOnlyDuringDeclareBlockers', 'snapshotModifiedCreaturesAtCast', 'p65aExileSelfWithScreamCounters',
    // P6.5B: Not of This World, Liquid Fire, Reap.
    'notOfThisWorldReduction', 'additionalChooseNumberCost', 'reapBlackPermanentTargets', 'chooseCreatureTypeForTargets',
    // P6.5E: Mandate of Peace, Camouflage, Mindbreak Trap.
    'castOnlyDuringCombat', 'castOnlyDuringYourDeclareAttackers', 'mindbreakTrapZeroCost',
    // P6.5F: Steer Clear.
    'asCastMountCheck'].filter((key) => ability[key] !== undefined)
    .map((key) => [key, structuredClone(ability[key])]))
  if (Array.isArray(ability.kickerEffect)) keywordFields.kickerInstructions = withDividedMinTargets(structuredClone(ability.kickerEffect))
  if (ability.overloadCost !== undefined) keywordFields.overloadInstructions = overloadEffect(ability) ?? undefined
  return {
    speed: isInstant ? 'instant' : 'sorcery',
    manaCost: structuredClone(ability.manaCost),
    // SU1: no mana cost; cast only through suspend or without paying it.
    ...(ability.noManaCost === true ? { noManaCost: true } : {}),
    // Hybrid symbols (HM1).
    ...(ability.hybridMana ? { hybridManaSymbols: structuredClone(ability.hybridMana) } : {}),
    // KC1: Phyrexian symbols, payable with 2 life each.
    ...(ability.phyrexianMana ? { phyrexianManaSymbols: structuredClone(ability.phyrexianMana) } : {}),
    ...keywordFields,
    // A modal spell: castSpell takes the chosen mode's instructions
    // (choices.modeIndexes) and checks its declared target.
    ...(ability.modes ? { modes: ability.modes.map((mode) => ({ label: mode.label,
      ...(ability.spree || ability.tiered ? { cost: structuredClone(mode.cost) } : {}),
      ...(ability.pawprintBudget !== undefined && mode.pawprintCost !== undefined ? { pawprintCost: mode.pawprintCost } : {}),
      ...(mode.pawprints !== undefined ? { pawprints: mode.pawprints } : {}),
      instructions: withDividedMinTargets(structuredClone(mode.effect)) })) } : {}),
    // KW2: Spree, Multikicker and Gift (given before the spell's other instructions).
    ...(ability.spree ? { spree: true } : {}),
    // B29: Tiered (one mode, its additional cost).
    ...(ability.tiered ? { tiered: true } : {}),
    ...(ability.multikicker ? { multikickerInstructions: [] } : {}),
    ...(ability.gift ? { gift: { ...structuredClone(ability.gift), timing: 'beforeEffects' } } : {}),
    ...(ability.modeCount ? { modeCount: structuredClone(ability.modeCount) } : {}),
    instructions: withDividedMinTargets(structuredClone(ability.effect)),
  }
}


// A static ability as card-rule continuous effects (rules-characteristics):
// one power/toughness effect, one effect per keyword, or an attack restriction.
const STATIC_SELECTORS = Object.freeze({ self: 'sourcePermanent', attached: 'attachedCreature' })
function continuousEffects(ability) {
  // An object filter (SF1) is matched by the characteristics code per layer.
  const target = ability.affected !== null && typeof ability.affected === 'object'
    ? { affected: structuredClone(ability.affected) }
    : { targetSelector: STATIC_SELECTORS[ability.affected] ?? ability.affected }
  const base = { ...target,
    ...(ability.zone === 'graveyard' ? { duration: 'whileSourceInGraveyard' } : {}),
    ...(ability.subtype ? { requiredSubtype: ability.subtype } : {}),
    ...(ability.color ? { requiredColor: ability.color } : {}),
    ...(ability.condition ? { when: structuredClone(ability.condition) } : {}),
    // B22 (613.6): the pieces of this static keep applying to what they began to apply to.
    ...(ability.basePowerToughnessManaValue === true ? { b22Ability: 'manaValueCreature' } : {}),
    // P6.2B (613.6): Spark Rupture — planeswalkers lose all abilities, become creatures with P/T = loyalty counters.
    ...(ability.basePowerToughnessLoyalty === true ? { b22Ability: 'loyaltyCreature' } : {}) }
  return [
    // SX1: "is a 1/1 green Elf creature", "has base power and toughness 0/4",
    // "loses all abilities": types (layer 4), colors (layer 5), the ability
    // loss before the abilities this static grants (layer 6), and base power
    // and toughness (layer 7b).
    ...(ability.replaceTypes ? [{ ...base, layer: 'type', operation: { type: 'replaceCardTypes',
      cardTypes: [...ability.addTypes], subtypes: [...(ability.addSubtypes ?? [])] } }] : [
      ...(ability.removeCreatureTypes ? [{ ...base, layer: 'type', operation: { type: 'removeCreatureTypes' } }] : []),
      ...(ability.addTypes ?? []).map((cardType) => ({ ...base, layer: 'type', operation: { type: 'addCardType', cardType } })),
      ...(ability.addSubtypes ?? []).map((subtype) => ({ ...base, layer: 'type', operation: { type: 'addSubtype', subtype } })),
    ]),
    // B29: "isn't a creature" (layer 4; rules-characteristics removeCardTypes).
    ...(Array.isArray(ability.removeTypes) ? [{ ...base, layer: 'type', operation: { type: 'removeCardTypes', cardTypes: [...ability.removeTypes] } }] : []),
    // PM4 / B12: the land has only these basic land types (305.7: it loses its rules-text abilities).
    ...(ability.setBasicLandSubtype ? [{ ...base, layer: 'type',
      operation: { type: 'setBasicLandSubtype', subtype: ability.setBasicLandSubtype } }] : []),
    ...(ability.setBasicLandSubtypes ? [{ ...base, layer: 'type',
      operation: { type: 'setBasicLandSubtypes', subtypes: [...ability.setBasicLandSubtypes] } }] : []),
    ...(ability.loseAllLandTypes ? [{ ...base, layer: 'type', operation: { type: 'loseAllLandTypes' } }] : []),
    ...(ability.allLandTypes ? [{ ...base, layer: 'type', operation: { type: 'addAllLandTypes' } }] : []),
    ...(ability.allCreatureTypes ? [{ ...base, layer: 'type', operation: { type: 'addAllCreatureTypes' } }] : []),
    ...(ability.addSupertypes ?? []).map((supertype) => ({ ...base, layer: 'type', operation: { type: 'addSupertype', supertype } })),
    ...(ability.removeSupertypes ?? []).map((supertype) => ({ ...base, layer: 'type', operation: { type: 'removeSupertype', supertype } })),
    ...(ability.addProtection ? [{ ...base, layer: 'ability', operation: { type: 'addProtection', protections: structuredClone(ability.addProtection) } }] : []),
    ...(ability.addHexproofFrom ? [{ ...base, layer: 'ability', operation: { type: 'addHexproofFrom', qualities: [...ability.addHexproofFrom] } }] : []),
    ...(ability.cantBeEnchantedByOtherAuras ? [{ ...base, layer: 'ability', operation: { type: 'cantBeEnchantedByOtherAuras' } }] : []),
    // EY1: the color, creature type or basic land type chosen as the source entered.
    ...(ability.fromSourceChoice ? [{ ...base, layer: ability.fromSourceChoice === 'setColor' ? 'color' : ['protection', 'landwalk'].includes(ability.fromSourceChoice) ? 'ability' : 'type',
      operation: { type: 'fromSourceChoice', what: ability.fromSourceChoice } }] : []),
    // P6.3C: Layer 3 rename, counter restrictions, untap/control/enchant statics, and chosen creature type.
    ...(ability.setName ? [{ ...base, layer: 'text', operation: { type: 'setName', name: ability.setName } }] : []),
    ...(ability.cantHaveCounters === true ? [{ ...base, layer: 'ability', operation: { type: 'cantHaveCounters' } }] : []),
    ...(ability.cantHaveCounterTypes ? [{ ...base, layer: 'ability', operation: { type: 'cantHaveCounterTypes', counterTypes: [...ability.cantHaveCounterTypes] } }] : []),
    ...(ability.maxCounters ? [{ ...base, layer: 'ability', operation: { type: 'maxCounters', counterType: ability.maxCounters.counterType, max: ability.maxCounters.max } }] : []),
    ...(ability.cantBecomeUntapped === true ? [{ ...base, layer: 'ability', operation: { type: 'cantBecomeUntapped' } }] : []),
    ...(ability.cantChangeControl === true ? [{ ...base, layer: 'ability', operation: { type: 'cantChangeControl' } }] : []),
    ...(ability.cantBeEnchantedKeepExisting === true ? [{ ...base, layer: 'ability', operation: { type: 'cantBeEnchantedKeepExisting' } }] : []),
    ...(ability.chosenCreatureTypeToAffected === true ? [{ ...base, layer: 'type', operation: { type: 'chosenCreatureTypeToAffected' } }] : []),
    ...(ability.basePtEqualToManaValue === true ? [{ ...base, layer: 'powerToughnessSet', operation: { type: 'setPowerToughnessToManaValue' } }] : []),
    ...(ability.ignoreEffectForCost ? [{ ...base, layer: 'ability', operation: { type: 'ignoreEffectForCost', costKind: ability.ignoreEffectForCost.costKind } }] : []),
    // P6.3E: Bewitching Leechcraft untap replacement, Become the Pilot owner-attack evasion, Volrath's Shapeshifter Layer 1 overlay.
    ...(ability.untapRemovePlusOneToUntap === true ? [{ ...base, layer: 'ability', operation: { type: 'untapRemovePlusOneToUntap' } }] : []),
    ...(ability.replaceDestroyRemovePlusOneAndHeal === true ? [{ ...base, layer: 'ability', operation: { type: 'replaceDestroyRemovePlusOneAndHeal' } }] : []),
    ...(ability.cantBeBlockedUnlessAttackingOwner === true ? [{ ...base, layer: 'ability', operation: { type: 'cantBeBlockedUnlessAttackingOwner' } }] : []),
    ...(ability.copiesTopGraveyardCreatureText === true ? [{ ...base, layer: 'copy', operation: { type: 'copiesTopGraveyardCreatureText' } }] : []),
    // P6.4C: static grants for Modular, Bloodthirst, Bushido, self equip reduction, and power-gated unblockability.
    ...(Number.isSafeInteger(ability.grantModular) ? [{ ...base, layer: 'ability', operation: { type: 'grantModular', amount: ability.grantModular } }] : []),
    ...(Number.isSafeInteger(ability.grantBloodthirst) ? [{ ...base, layer: 'ability', operation: { type: 'grantBloodthirst', amount: ability.grantBloodthirst } }] : []),
    ...(Number.isSafeInteger(ability.extraBushido) ? [{ ...base, layer: 'ability', operation: { type: 'extraBushido', amount: ability.extraBushido } }] : []),
    ...(Number.isSafeInteger(ability.selfEquipCostReduction) ? [{ ...base, layer: 'ability', operation: { type: 'selfEquipCostReduction', amount: ability.selfEquipCostReduction } }] : []),
    ...(Number.isSafeInteger(ability.cantBeBlockedIfPowerAtMost) ? [{ ...base, layer: 'ability', operation: { type: 'cantBeBlockedIfPowerAtMost', maxPower: ability.cantBeBlockedIfPowerAtMost } }] : []),
    // P6.4D: Airtight Alibi & Arctic Foxes.
    ...(ability.cantBecomeSuspected === true ? [{ ...base, layer: 'ability', operation: { type: 'cantBecomeSuspected' } }] : []),
    ...(ability.cantBeBlockedByIfDefendingControls ? [{ ...base, layer: 'ability', operation: { type: 'cantBeBlockedByIfDefendingControls', rule: structuredClone(ability.cantBeBlockedByIfDefendingControls) } }] : []),
    ...(ability.setColors ? [{ ...base, layer: 'color', operation: { type: 'setColors', colors: [...ability.setColors] } }] : []),
    ...(ability.addColors ? [{ ...base, layer: 'color', operation: { type: 'addColors', colors: [...ability.addColors] } }] : []),
    ...(ability.loseAllAbilities ? [{ ...base, layer: 'ability', operation: { type: 'removeAllAbilities' } }] : []),
    // GA1: "<affected> has '<ability>'" (613.1f): the abilities, compiled as the
    // permanent's own; rules-characteristics gives them to each affected permanent.
    ...(ability.grantAbilities ? [{ ...base, layer: 'ability', operation: { type: 'grantAbilities',
      activatedAbilities: ability.grantAbilities.filter((granted) => granted.kind === 'activated').map(activatedAbility),
      triggeredAbilities: ability.grantAbilities.filter((granted) => granted.kind === 'triggered').flatMap(triggeredAbility) } }] : []),
    // ED7: a characteristic-defining power and toughness (layer 7a).
    ...(ability.cdaPower !== undefined || ability.cdaToughness !== undefined ? [{ ...base, layer: 'powerToughnessCda',
      operation: { type: 'setPowerToughnessBy', ...(ability.cdaPower !== undefined ? { power: structuredClone(ability.cdaPower) } : {}),
        ...(ability.cdaToughness !== undefined ? { toughness: structuredClone(ability.cdaToughness) } : {}) } }] : []),
    // B22: "has base power and base toughness each equal to its mana value" (layer 7b, each affected object its own).
    ...(ability.basePowerToughnessManaValue === true ? [{ ...base, layer: 'powerToughnessSet', operation: { type: 'setPowerToughnessToManaValue' } }] : []),
    // P6.2B: "with power and toughness each equal to the number of loyalty counters on it" (Spark Rupture, layer 7b).
    ...(ability.basePowerToughnessLoyalty === true ? [{ ...base, layer: 'powerToughnessSet', operation: { type: 'setPowerToughnessToLoyalty' } }] : []),
    // P6.2D: "have base power and toughness each equal to <quantity>" (Porcelain Gallery, layer 7b).
    ...(ability.basePowerToughnessQuantity !== undefined ? [{ ...base, layer: 'powerToughnessSet', operation: { type: 'setPowerToughnessToQuantity', quantity: structuredClone(ability.basePowerToughnessQuantity) } }] : []),
    ...(ability.basePower !== undefined || ability.baseToughness !== undefined ? [{ ...base, layer: 'powerToughnessSet',
      operation: { type: 'setPowerToughness', ...(ability.basePower !== undefined ? { power: ability.basePower } : {}),
        ...(ability.baseToughness !== undefined ? { toughness: ability.baseToughness } : {}) } }] : []),
    ...(ability.power !== undefined || ability.toughness !== undefined ? [{ ...base, layer: 'powerToughnessModify',
      operation: {
        type: typeof ability.power === 'object' || typeof ability.toughness === 'object'
          ? 'modifyPowerToughnessBy' : 'modifyPowerToughness',
        power: ability.power ?? 0,
        toughness: ability.toughness ?? 0,
      } }] : []),
    ...(ability.keywords ?? []).map((keyword) => ({ ...base, layer: 'ability', operation: { type: 'addKeyword', keyword,
      ...(Number.isSafeInteger(ability.keywordValues?.[keyword]) ? { value: ability.keywordValues[keyword] } : {}) } })),
    ...(ability.delveKeywords ? [{ ...base, layer: 'ability', operation: { type: 'delveKeywords', keywords: [...ability.delveKeywords] } }] : []),
    ...(ability.mustAttack ? [{ ...base, layer: 'ability', operation: { type: 'requireAttack' } }] : []),
    ...(ability.cantAttack ? [{ ...base, layer: 'ability', operation: { type: 'prohibitAttack' } }] : []),
    // SC7: "can't attack you [or planeswalkers you control]" (the static's controller).
    ...(ability.cantAttackController ? [{ ...base, layer: 'ability', operation: { type: 'prohibitAttackingController',
      planeswalkers: ability.cantAttackController === 'playerAndPlaneswalkers' } }] : []),
    // SC6 (EK2 implemented the same): "can't attack unless defending player controls an Island".
    ...(ability.cantAttackUnlessDefenderControls ? [{ ...base, layer: 'ability', operation: { type: 'requireDefenderControls',
      filter: structuredClone(ability.cantAttackUnlessDefenderControls) } }] : []),
    // A4B: "can't attack unless defending player is poisoned / is the monarch".
    ...(ability.cantAttackUnlessDefender ? [{ ...base, layer: 'ability', operation: { type: 'requireDefenderCondition',
      condition: structuredClone(ability.cantAttackUnlessDefender) } }] : []),
    // A5B: "can't block unless <condition>" (Vantress Gargoyle).
    ...(ability.cantBlockUnless ? [{ ...base, layer: 'ability', operation: { type: 'requireBlockCondition',
      condition: structuredClone(ability.cantBlockUnless) } }] : []),
    // MY4: "can't attack [or block] unless [its controller / you] pay(s) {N}".
    ...['attack', 'block'].flatMap((action) => ability[`${action}Cost`] ? [{ ...base, layer: 'ability',
      operation: { type: 'requireCombatPayment', action, ...structuredClone(ability[`${action}Cost`]) } }] : []),
    ...(ability.doesNotUntap ? [{ ...base, layer: 'ability', operation: { type: 'preventUntap' } }] : []),
    ...(ability.cantTurnFaceUp ? [{ ...base, layer: 'ability', operation: { type: 'cantTurnFaceUp' } }] : []),
    ...(ability.cantTransform ? [{ ...base, layer: 'ability', operation: { type: 'cantTransform' } }] : []),
    // SN6: damage that can't be prevented (player-effects damageCantBePrevented reads it) and
    // "can't be blocked as long as defending player controls <a permanent>" (combat-rules).
    ...(ability.damageCantBePrevented ? [{ ...base, layer: 'ability', operation: { type: 'damageCantBePrevented',
      ...structuredClone(ability.damageCantBePrevented) } }] : []),
    // SN7: "whenever <it> is tapped for mana, its controller adds an additional {G}" (server/triggered-mana.mjs).
    ...(ability.additionalManaWhenTapped ? [{ ...base, layer: 'ability', operation: { type: 'addManaWhenTapped',
      ...structuredClone(ability.additionalManaWhenTapped) } }] : []),
    ...(ability.cantBeBlockedWhileDefenderControls ? [{ ...base, layer: 'ability', operation: { type: 'unblockableWhileDefenderControls',
      filter: structuredClone(ability.cantBeBlockedWhileDefenderControls) } }] : []),
    // A4B: "can't be blocked as long as defending player <condition>".
    ...(ability.cantBeBlockedIfDefender ? [{ ...base, layer: 'ability', operation: { type: 'unblockableIfDefenderCondition',
      condition: structuredClone(ability.cantBeBlockedIfDefender) } }] : []),
    ...(ability.entersTapped ? [{ ...base, layer: 'ability', operation: { type: 'entersTapped' } }] : []),
    ...(ability.entersUntapped ? [{ ...base, layer: 'ability', operation: { type: 'entersUntapped' } }] : []),
    // EW1 / B13: "enters with an additional +1/+1 counter on it" (engine/entry-counters.mjs).
    ...(ability.entersWithCounters ? [{ ...base, layer: 'ability', operation: { type: 'entersWithCounters',
      ...structuredClone(ability.entersWithCounters) } }] : []),
    ...(ability.entersWithCountersCopySourceKinds === true ? [{ ...base, layer: 'ability', operation: { type: 'entersWithCounters',
      copySourceKinds: true } }] : []),
    ...(ability.blockerRestrictions ? [{ ...base, layer: 'ability',
      operation: { type: 'restrictBlockers', ...structuredClone(ability.blockerRestrictions) } }] : []),
    // "Can block only creatures with flying" / "can't block <creatures>" (CB1).
    ...(ability.cantBlockAttackers ? [{ ...base, layer: 'ability',
      operation: { type: 'restrictBlocking', attackerFilter: structuredClone(ability.cantBlockAttackers) } }] : []),
    // RW2: "can't block creatures you control" (the static's controller).
    ...(ability.cantBlockController ? [{ ...base, layer: 'ability',
      operation: { type: 'restrictBlocking', attackerFilter: { controller: 'you' }, forStaticController: true } }] : []),
    // "Can't be the targets of <color> spells or abilities from <color> sources /
    // of spells or abilities your opponents control" (ST4 / B12).
    ...(ability.cantBeTargetedBy ? [{ ...base, layer: 'ability', operation: { type: 'restrictTargeting',
      ...(ability.cantBeTargetedBy.sources ? { sourceFilter: structuredClone(ability.cantBeTargetedBy.sources) } : {}),
      ...(ability.cantBeTargetedBy.opponents ? { opponentsOnly: true } : {}),
      ...(ability.cantBeTargetedBy.only ? { only: ability.cantBeTargetedBy.only } : {}) } }] : []),
    // "Can block an additional creature [or N creatures] each combat" (CB2, A5B).
    ...(ability.canBlockAdditional ? [{ ...base, layer: 'ability', operation: { type: 'allowAdditionalBlock',
      ...(Number.isSafeInteger(ability.canBlockAdditional) && ability.canBlockAdditional > 1 ? { count: ability.canBlockAdditional } : {}),
      ...(ability.canBlockAdditional === 'perAttachedEquipment' ? { perAttachedEquipment: true } : {}) } }] : []),
    // MZ4: "can block any number of creatures"; "loses flying" (and "can't have or gain flying").
    ...(ability.canBlockAnyNumber ? [{ ...base, layer: 'ability', operation: { type: 'allowAnyNumberOfBlocks' } }] : []),
    ...(ability.removeKeywords && ability.cantHaveKeywords ? [{ ...base, layer: 'ability',
      operation: { type: 'removeKeywordsAndPreventGain', keywords: [...ability.removeKeywords] } }]
      : (ability.removeKeywords ?? []).map((keyword) => ({ ...base, layer: 'ability', operation: { type: 'removeKeyword', keyword } }))),
    // SX4: landwalk ignored for blocking, toughness as combat damage, goad.
    ...(ability.ignoreLandwalk ? [{ ...base, layer: 'ability', operation: { type: 'ignoreLandwalk', keyword: ability.ignoreLandwalk } }] : []),
    ...(ability.blocksIgnoringLandwalk ? [{ ...base, layer: 'ability', operation: { type: 'blockIgnoringLandwalk' } }] : []),
    ...(ability.blocksAsThough ? [{ ...base, layer: 'ability', operation: { type: 'blockAsThough', ...ability.blocksAsThough } }] : []),
    ...(ability.assignsDamageByToughness ? [{ ...base, layer: 'ability', operation: { type: 'assignCombatDamageByToughness',
      // O2A: only while its toughness is greater than its power (read as combat damage is assigned).
      ...(ability.assignsDamageByToughness === 'ifToughnessGreaterThanPower' ? { ifToughnessGreaterThanPower: true } : {}) } }] : []),
    ...(ability.goaded ? [{ ...base, layer: 'ability', operation: { type: 'goad' } }] : []),
    // A9: combat attack/block restriction, evasion, and goad rules.
    ...(ability.combatRestriction ? [{ ...base, layer: 'ability', operation: { type: 'combatRestriction',
      rule: structuredClone(ability.combatRestriction) } }] : []),
    // Combat, keyword, damage, and life static rules.
    ...(ability.combatStaticRule ? [{ ...base, layer: 'ability', operation: { type: 'combatStaticRule',
      rule: structuredClone(ability.combatStaticRule) } }] : []),
    // SC5: "has ward {N}": each grant is its own ward ability (rules-characteristics grantedWardAmounts).
    ...(ability.ward ? [{ ...base, layer: 'ability', operation: { type: 'grantWard', amount: ability.ward } }] : []),
    // SC4: "may assign its combat damage as though it weren't blocked".
    ...(ability.assignsDamageAsUnblocked ? [{ ...base, layer: 'ability', operation: { type: 'assignCombatDamageAsUnblocked' } }] : []),
    // TH2: "untap ... during each other player's untap step" (502.3; combat-rules untapSeat).
    ...(ability.untapsDuringOtherUntapSteps ? [{ ...base, layer: 'ability', operation: { type: 'untapDuringOtherUntapSteps' } }] : []),
    // EX2: "You may exert this creature as it attacks" (combat-rules declareAttacker).
    ...(ability.mayExertAsAttacks ? [{ ...base, layer: 'ability', operation: { type: 'mayExertAsAttacks',
      ...(ability.mayExertAsAttacks === 'ifNotExertedThisTurn' ? { when: 'ifNotExertedThisTurn' } : {}) } }] : []),
    // TH2: "crews Vehicles as though its power were 2 greater" (rules-casting crew and saddle costs).
    ...(ability.tapPowerValue ? [{ ...base, layer: 'ability', operation: { type: 'changeTapPowerValue',
      ...structuredClone(ability.tapPowerValue) } }] : []),
    // "You control enchanted creature" (SC2): applied by rules-static-control.mjs.
    ...(ability.gainControl ? [{ ...base, layer: 'control', operation: { type: 'gainControl', ...(ability.gainControl === 'monarch' ? { controller: 'monarch' } : {}) } }] : []),
    // "Its activated abilities can't be activated" (SX3).
    ...(ability.cantBeActivated ? [{ ...base, layer: 'ability', operation: { type: 'prohibitActivation',
      ...(ability.cantBeActivated.exceptMana ? { exceptMana: true } : {}),
      ...(ability.cantBeActivated.opponents ? { opponentsOnly: true } : {}) } }] : []),
    // B11: "can't crew Vehicles" and "can't be equipped".
    ...(ability.cantCrew ? [{ ...base, layer: 'ability', operation: { type: 'prohibitCrew' } }] : []),
    ...(ability.cantBeEquipped ? [{ ...base, layer: 'ability', operation: { type: 'prohibitEquip' } }] : []),
    // TRK (CR 702.196b): "can't be beamed up".
    ...(ability.cantBeBeamedUp ? [{ ...base, layer: 'ability', operation: { type: 'prohibitBeamMeUp' } }] : []),
  ]
}

// TF2A: the same for a definition in the imported form (an authored two-faced card's; generated/merge.mjs).
export function permanentAbilitiesOfDefinition(definition) {
  const face = definition?.faces.length === 1 || isSpellFaceDefinition(definition)
    || isLandBackDefinition(definition) || isTransformDefinition(definition) ? definition.faces[0] : null
  // B27: an instant's or sorcery's Forecast is a keyword ability of the card in the hand.
  if (!face?.permanentSpell && !face?.abilities.some((ability) => ability.kind === 'triggered' || ability.kind === 'forecast')) return null
  return permanentFaceAbilities(face)
}

// The compiled abilities of one permanent face in the imported form, by kind:
// an imported card's, or (W2D) an authored token's (generated/merge.mjs).
export function permanentFaceAbilities(face) {
  const activated = face.abilities.filter((ability) => ability.kind === 'activated').map(activatedAbility)
  const triggered = face.abilities.filter((ability) => ability.kind === 'triggered').flatMap(triggeredAbility)
  // SG1: a Saga's chapter abilities, as card-rules runs them (`sagaChapters`), each
  // compiled as a triggered ability's effect and targets; the Saga is sacrificed as
  // a state-based action (714.4, rules-state), not by the last chapter.
  const sagaChapters = face.abilities.filter((ability) => ability.kind === 'chapter').flatMap((ability) => {
    const [compiled] = triggeredAbility({ ...ability, kind: 'triggered', trigger: 'selfEnters' })
    return ability.chapters.map((chapter) => ({ chapter, instructions: structuredClone(compiled.instructions),
      ...(compiled.targetKind ? { targetKind: compiled.targetKind } : {}),
      ...(compiled.modes ? { modes: structuredClone(compiled.modes) } : {}),
      ...(compiled.modesAtRandom ? { modesAtRandom: structuredClone(compiled.modesAtRandom) } : {}),
      stateBasedSacrifice: true }))
  }).sort((first, second) => first.chapter - second.chapter)
  const statics = face.abilities.filter((ability) => ability.kind === 'static' && ability.affectedPlayers === undefined
    && ability.spellCostReduction === undefined && ability.spellCostIncrease === undefined
    && ability.equipCostReduction === undefined && ability.additionalTriggers === undefined
    && ability.disableTriggers === undefined && ability.cantEnterFromGraveyard === undefined
    && ability.cantCastFromZones === undefined && ability.activationCostReduction === undefined
    && ability.activationCostIncrease === undefined && ability.payLifeForColor === undefined
    && ability.grantEquip === undefined && ability.grantCrew === undefined && ability.grantSaddle === undefined
    && ability.equipAsInstant === undefined && ability.firstEquipFree === undefined && ability.cycling === undefined
    && ability.playerAndPermanentRule === undefined && ability.keywordActionCostRule === undefined && ability.manaAndLayerRule === undefined
    && ability.loyaltyActivationsPerTurn === undefined && ability.planeswalkersSurviveZeroLoyalty === undefined
    && ability.selfInstantSpeedLoyalty === undefined && ability.selfLoyaltyActivationsPerTurn === undefined
    && ability.opponentOwnEffectsCantSearch === undefined && ability.opponentsCantCauseDiscardOrSacrifice === undefined
    && ability.shareLoyaltyAbilitiesWithOwnPlaneswalkers === undefined && ability.inheritAllOtherPlaneswalkerLoyaltyAbilities === undefined).flatMap(continuousEffects)
  // A4G: graveyard-entry prohibition, zone-cast prohibitions, and artifact/creature activation cost reductions.
  const cantEnterFromGraveyard = face.abilities.find((ability) => ability.kind === 'static' && ability.cantEnterFromGraveyard)?.cantEnterFromGraveyard
  const cantCastFromZones = face.abilities.filter((ability) => ability.kind === 'static' && ability.cantCastFromZones)
    .map((ability) => structuredClone(ability.cantCastFromZones))
  const activationCostReductions = face.abilities.filter((ability) => ability.kind === 'static' && ability.activationCostReduction)
    .map((ability) => structuredClone(ability.activationCostReduction))
  // B11: activation cost increases, life-for-color payments, granted equip/crew, instant equip, first-equip-free.
  const activationCostIncreases = face.abilities.filter((ability) => ability.kind === 'static' && ability.activationCostIncrease)
    .map((ability) => structuredClone(ability.activationCostIncrease))
  const payLifeForColors = face.abilities.filter((ability) => ability.kind === 'static' && ability.payLifeForColor)
    .map((ability) => structuredClone(ability.payLifeForColor))
  // B19: "As an additional cost to cast <color> permanent spells, you may pay N life" (engine/costs.mjs spellLifeCostOffers).
  const spellLifeCosts = face.abilities.filter((ability) => ability.kind === 'static' && ability.spellLifeCost)
    .map((ability) => structuredClone(ability.spellLifeCost))
  const grantEquips = face.abilities.filter((ability) => ability.kind === 'static' && ability.grantEquip)
    .map((ability) => structuredClone(ability.grantEquip))
  const grantCrews = face.abilities.filter((ability) => ability.kind === 'static' && ability.grantCrew)
    .map((ability) => structuredClone(ability.grantCrew))
  const grantSaddles = face.abilities.filter((ability) => ability.kind === 'static' && ability.grantSaddle)
    .map((ability) => structuredClone(ability.grantSaddle))
  const equipAsInstants = face.abilities.filter((ability) => ability.kind === 'static' && ability.equipAsInstant)
    .map((ability) => structuredClone(ability.equipAsInstant))
  const firstEquipFrees = face.abilities.filter((ability) => ability.kind === 'static' && ability.firstEquipFree)
    .map((ability) => structuredClone(ability.firstEquipFree))
  // B20: cycling granted to hand cards and {0} cycling costs (engine/b20-mechanics.mjs).
  const cyclingRules = face.abilities.filter((ability) => ability.kind === 'static' && ability.cycling)
    .map((ability) => structuredClone(ability.cycling))
  // Player and permanent static rules (engine/player-and-venture-rules.mjs: venture limits, block taxes, cost-per-target, ...).
  const playerAndPermanentRules = face.abilities.filter((ability) => ability.kind === 'static' && ability.playerAndPermanentRule)
    .map((ability) => structuredClone(ability.playerAndPermanentRule))
  // Keyword-action cost and activation rules (engine/keyword-action-costs.mjs: power-up, ninjutsu, exhaust).
  const keywordActionCostRules = face.abilities.filter((ability) => ability.kind === 'static' && ability.keywordActionCostRule)
    .map((ability) => structuredClone(ability.keywordActionCostRule))
  // Mana replacement and layer static rules (engine/mana-and-layer-rules.mjs).
  const manaAndLayerRules = face.abilities.filter((ability) => ability.kind === 'static' && ability.manaAndLayerRule)
    .map((ability) => structuredClone(ability.manaAndLayerRule))
  // P6.1C: CR 103.6 pregame actions (opening-hand entry/reveal and commander color choice).
  const pregameActions = face.abilities.filter((ability) => ability.kind === 'static' && ability.pregameAction)
    .map((ability) => structuredClone(ability.pregameAction))
  // P6.2B: loyalty activation limit ("twice each turn") and zero-loyalty SBA survival.
  const loyaltyActivationsPerTurn = face.abilities.filter((ability) => ability.kind === 'static' && Number.isSafeInteger(ability.loyaltyActivationsPerTurn))
    .map((ability) => ability.loyaltyActivationsPerTurn)
  const planeswalkersSurviveZeroLoyalty = face.abilities.filter((ability) => ability.kind === 'static' && ability.planeswalkersSurviveZeroLoyalty === true)
    .map(() => true)
  // P6.2A: single-face Planeswalker static rules.
  const selfInstantSpeedLoyalty = face.abilities.filter((ability) => ability.kind === 'static' && ability.selfInstantSpeedLoyalty !== undefined)
    .map((ability) => ability.selfInstantSpeedLoyalty)
  const selfLoyaltyActivationsPerTurn = face.abilities.filter((ability) => ability.kind === 'static' && Number.isSafeInteger(ability.selfLoyaltyActivationsPerTurn))
    .map((ability) => ability.selfLoyaltyActivationsPerTurn)
  const opponentOwnEffectsCantSearch = face.abilities.filter((ability) => ability.kind === 'static' && ability.opponentOwnEffectsCantSearch === true)
    .map(() => true)
  const opponentsCantCauseDiscardOrSacrifice = face.abilities.filter((ability) => ability.kind === 'static' && ability.opponentsCantCauseDiscardOrSacrifice === true)
    .map(() => true)
  const shareLoyaltyAbilitiesWithOwnPlaneswalkers = face.abilities.filter((ability) => ability.kind === 'static' && ability.shareLoyaltyAbilitiesWithOwnPlaneswalkers === true)
    .map(() => true)
  const inheritAllOtherPlaneswalkerLoyaltyAbilities = face.abilities.filter((ability) => ability.kind === 'static' && ability.inheritAllOtherPlaneswalkerLoyaltyAbilities === true)
    .map(() => true)
  // P6.3A: Casting keyword & cost restriction statics.
  const avernaCascadeLand = face.abilities.some((ability) => ability.kind === 'static' && ability.avernaCascadeLand === true)
  const artifactManaGivesSplitSecond = face.abilities.some((ability) => ability.kind === 'static' && ability.artifactManaGivesSplitSecond === true)
  const prohibitsLifeOrNonlandSacrificeCost = face.abilities.some((ability) => ability.kind === 'static' && ability.prohibitsLifeOrNonlandSacrificeCost === true)
  const castKeywordGrants = face.abilities.filter((ability) => ability.kind === 'static' && ability.castKeywordGrant)
    .map((ability) => structuredClone(ability.castKeywordGrant))
  const allowsAlternativeCostOfWubrg = face.abilities.some((ability) =>
    ability.kind === 'static' && ability.allowsAlternativeCostOfWubrg === true)
  const landsAndLibraryLandsAreBasic = face.abilities.some((ability) =>
    ability.kind === 'static' && ability.landsAndLibraryLandsAreBasic === true)
  const staticRuleFlags = Object.fromEntries(FACE_STATIC_RULE_FLAGS
    .filter((flag) => face.abilities.some((ability) => ability.kind === 'static' && ability[flag] === true))
    .map((flag) => [flag, true]))
  const spellAbility = face.abilities.find((ability) => ability.kind === 'spell')
  const spellAndSpecialActionFields = {
    ...(face.permanentSpell?.hauntTrigger ? { hauntTrigger: structuredClone(face.permanentSpell.hauntTrigger) } : {}),
    ...(spellAbility?.hauntTrigger ? { hauntTrigger: structuredClone(spellAbility.hauntTrigger) } : {}),
    ...(spellAbility?.grantsCreaturesPreventDamageFromSelfOnStack === true ? { grantsCreaturesPreventDamageFromSelfOnStack: true } : {}),
    ...(spellAbility?.stackActivatedAbility ? { stackActivatedAbility: structuredClone(spellAbility.stackActivatedAbility) } : {}),
    ...(face.permanentSpell?.eternalizeDiscardCount ? { eternalizeDiscardCount: face.permanentSpell.eternalizeDiscardCount } : {}),
    ...(face.permanentSpell?.boastCustomCost ? { boastCustomCost: face.permanentSpell.boastCustomCost } : {}),
    ...(face.permanentSpell?.circlingVulturesDiscardSpecialAction === true ? { circlingVulturesDiscardSpecialAction: true } : {}),
  }
  const eminenceCostReduction = face.abilities.find((ability) => ability.kind === 'static' && ability.eminenceCostReduction)?.eminenceCostReduction
  const rogueNinjutsuCost = face.abilities.find((ability) => ability.kind === 'static' && ability.rogueNinjutsuCost)?.rogueNinjutsuCost
  const opponentSearchTopCardsLimit = face.abilities.find((ability) =>
    ability.kind === 'static' && Number.isSafeInteger(ability.opponentSearchTopCardsLimit))?.opponentSearchTopCardsLimit
  const graveyardNameAliasForSpell = face.abilities.find((ability) =>
    ability.kind === 'static' && ability.graveyardNameAliasForSpell)?.graveyardNameAliasForSpell
  // EB4: "that ability triggers an additional time" (read by trigger queuing).
  const additionalTriggers = face.abilities.filter((ability) => ability.kind === 'static' && ability.additionalTriggers)
    .map((ability) => structuredClone(ability.additionalTriggers))
  // TF4: "<permanents> entering don't cause abilities to trigger" (read by trigger queuing).
  const disabledTriggers = face.abilities.filter((ability) => ability.kind === 'static' && ability.disableTriggers)
    .map((ability) => structuredClone(ability.disableTriggers))
  // SX6: "equip abilities you activate that target this creature cost {N} less".
  const equipCostReductions = face.abilities.filter((ability) => ability.kind === 'static' && ability.equipCostReduction)
    .map((ability) => structuredClone(ability.equipCostReduction))
  // Player statics (PS1): read by getPlayerStatics (card-rules.mjs).
  const playerStatics = face.abilities.filter((ability) => ability.kind === 'static' && ability.affectedPlayers !== undefined)
    .map((ability) => ({ players: ability.affectedPlayers, ...structuredClone(ability.playerEffect),
      ...(ability.condition ? { when: structuredClone(ability.condition) } : {}) }))
  const spellCostReductions = face.abilities.filter((ability) => ability.kind === 'static'
    && ability.spellCostReduction).map((ability) => structuredClone(ability.spellCostReduction))
  const spellCostIncreases = face.abilities.filter((ability) => ability.kind === 'static'
    && ability.spellCostIncrease).map((ability) => structuredClone(ability.spellCostIncrease))
  // Replacement abilities (RE1): the native replacement form (engine/abilities.mjs).
  const replacements = face.abilities.filter((ability) => ability.kind === 'replacement')
    .map(({ kind: _kind, ...replacement }) => replacement)
  // Equip: the card-rule keyword ability; its bonuses are the static abilities.
  const equip = face.abilities.find((ability) => ability.kind === 'equip')
  // Power-up (PN3): the card-rule keyword ability; its instructions are the effect.
  const powerUp = face.abilities.find((ability) => ability.kind === 'powerUp')
  // Boast (EB6): the card-rule keyword ability; its instructions are the effect.
  const boast = face.abilities.find((ability) => ability.kind === 'boast')
  // KT5: Champion's object (card-rules championProgram).
  const champion = face.abilities.find((ability) => ability.kind === 'champion')
  // KT1: Ninjutsu (rules-casting activateKeywordAbility 'ninjutsu').
  const ninjutsu = face.abilities.find((ability) => ability.kind === 'ninjutsu')
  // SN4: Forecast; a "target creature" is the keyword ability's creature target.
  const forecast = face.abilities.find((ability) => ability.kind === 'forecast')
  // ZC23: "hexproof from <quality>" (read by rules-targeting.mjs).
  const hexproofFromQualities = face.abilities.filter((ability) => ability.kind === 'hexproofFrom')
    .flatMap((ability) => ability.qualities)
  const keywordAbilities = {
    ...(equip ? { equip: { keyword: 'Equip', sourceZone: 'battlefield', sorcerySpeed: true,
      manaCost: structuredClone(equip.cost.manaCost),
      ...(Number.isSafeInteger(equip.cost.life) && equip.cost.life > 0 ? { lifeCost: equip.cost.life } : {}) } } : {}),
    ...(powerUp ? { powerUp: { keyword: 'Power-up', sourceZone: 'battlefield',
      manaCost: structuredClone(powerUp.cost.manaCost),
      ...(powerUp.cost.manaX === true ? { manaCostX: true } : {}),
      instructions: structuredClone(powerUp.effect) } } : {}),
    ...(boast ? { boast: { keyword: 'Boast', sourceZone: 'battlefield',
      manaCost: structuredClone(boast.cost.manaCost), instructions: structuredClone(boast.effect) } } : {}),
    ...(ninjutsu ? { ninjutsu: { keyword: 'Ninjutsu', sourceZone: 'hand', manaCost: structuredClone(ninjutsu.cost.manaCost) } } : {}),
    ...(forecast ? { forecast: { keyword: 'Forecast', sourceZone: 'hand',
      manaCost: structuredClone(forecast.cost.manaCost), instructions: structuredClone(forecast.effect),
      ...(Array.isArray(forecast.costParts) && forecast.costParts.length ? { costParts: structuredClone(forecast.costParts) } : {}),
      // B27: any other target is the ability's declared target (chosen as it is activated, rules-casting).
      ...(forecast.targets && JSON.stringify(forecast.targets) === JSON.stringify([{ cardId: 'targetCard', requireCreature: true }]) ? { targetKind: 'creature' } : {}) } } : {}),
  }
  return {
    ...(Object.keys(keywordAbilities).length ? { keywordAbilities } : {}),
    ...(hexproofFromQualities.length ? { hexproofFromQualities } : {}),
    ...(champion ? { champion: { label: champion.label, filter: structuredClone(champion.filter) } } : {}),
    ...(activated.length ? { activatedAbilities: activated } : {}),
    ...(triggered.length ? { triggeredAbilities: triggered } : {}),
    ...(sagaChapters.length ? { sagaChapters } : {}),
    ...(statics.length ? { continuousEffects: statics } : {}),
    ...(playerStatics.length ? { playerStatics } : {}),
    ...(spellCostReductions.length ? { spellCostReductions } : {}),
    ...(spellCostIncreases.length ? { spellCostIncreases } : {}),
    ...(equipCostReductions.length ? { equipCostReductions } : {}),
    ...(activationCostReductions.length ? { activationCostReductions } : {}),
    ...(activationCostIncreases.length ? { activationCostIncreases } : {}),
    ...(payLifeForColors.length ? { payLifeForColors } : {}),
    ...(spellLifeCosts.length ? { spellLifeCosts } : {}),
    ...(grantEquips.length ? { grantEquips } : {}),
    ...(grantCrews.length ? { grantCrews } : {}),
    ...(grantSaddles.length ? { grantSaddles } : {}),
    ...(equipAsInstants.length ? { equipAsInstants } : {}),
    ...(firstEquipFrees.length ? { firstEquipFrees } : {}),
    ...(cyclingRules.length ? { cyclingRules } : {}),
    ...(playerAndPermanentRules.length ? { playerAndPermanentRules } : {}),
    ...(keywordActionCostRules.length ? { keywordActionCostRules } : {}),
    ...(manaAndLayerRules.length ? { manaAndLayerRules } : {}),
    ...(pregameActions.length ? { pregameActions } : {}),
    ...(loyaltyActivationsPerTurn.length ? { loyaltyActivationsPerTurn } : {}),
    ...(planeswalkersSurviveZeroLoyalty.length ? { planeswalkersSurviveZeroLoyalty } : {}),
    ...(selfInstantSpeedLoyalty.length ? { selfInstantSpeedLoyalty } : {}),
    ...(selfLoyaltyActivationsPerTurn.length ? { selfLoyaltyActivationsPerTurn } : {}),
    ...(opponentOwnEffectsCantSearch.length ? { opponentOwnEffectsCantSearch } : {}),
    ...(opponentsCantCauseDiscardOrSacrifice.length ? { opponentsCantCauseDiscardOrSacrifice } : {}),
    ...(shareLoyaltyAbilitiesWithOwnPlaneswalkers.length ? { shareLoyaltyAbilitiesWithOwnPlaneswalkers } : {}),
    ...(inheritAllOtherPlaneswalkerLoyaltyAbilities.length ? { inheritAllOtherPlaneswalkerLoyaltyAbilities } : {}),
    ...(avernaCascadeLand ? { avernaCascadeLand: true } : {}),
    ...(artifactManaGivesSplitSecond ? { artifactManaGivesSplitSecond: true } : {}),
    ...(prohibitsLifeOrNonlandSacrificeCost ? { prohibitsLifeOrNonlandSacrificeCost: true } : {}),
    ...(castKeywordGrants.length ? { castKeywordGrants } : {}),
    ...(face.abilities.some((ability) => ability.kind === 'static' && ability.grantsBeamMeUpFromGraveyard === true) ? { grantsBeamMeUpFromGraveyard: true } : {}),
    ...(() => {
      const grant = face.abilities.find((ability) => ability.kind === 'static' && ability.grantsArtifactReplicate)
      return grant ? { grantsArtifactReplicate: structuredClone(grant.grantsArtifactReplicate) } : {}
    })(),
    ...(face.abilities.some((ability) => ability.kind === 'static' && ability.creaturesEnterTappedAndAttackingWhileAttacking === true) ? { creaturesEnterTappedAndAttackingWhileAttacking: true } : {}),
    ...(allowsAlternativeCostOfWubrg ? { allowsAlternativeCostOfWubrg: true } : {}),
    ...(landsAndLibraryLandsAreBasic ? { landsAndLibraryLandsAreBasic: true } : {}),
    ...staticRuleFlags,
    ...spellAndSpecialActionFields,
    ...(eminenceCostReduction ? { eminenceCostReduction: structuredClone(eminenceCostReduction) } : {}),
    ...(rogueNinjutsuCost ? { rogueNinjutsuCost: structuredClone(rogueNinjutsuCost) } : {}),
    ...(Number.isSafeInteger(opponentSearchTopCardsLimit) ? { opponentSearchTopCardsLimit } : {}),
    ...(graveyardNameAliasForSpell ? { graveyardNameAliasForSpell: structuredClone(graveyardNameAliasForSpell) } : {}),
    ...(cantEnterFromGraveyard ? { cantEnterFromGraveyard } : {}),
    ...(cantCastFromZones.length ? { cantCastFromZones } : {}),
    ...(additionalTriggers.length ? { additionalTriggers } : {}),
    ...(disabledTriggers.length ? { disabledTriggers } : {}),
    ...(replacements.length ? { replacementEffects: toReplacementEffects(replacements) } : {}),
  }
}

const BASIC_PERMANENT_SPELL_KEYS = new Set([
  'permanentType', 'manaCost', 'speed', 'castTiming', 'variableManaCost', 'noManaCost',
  'hybridMana', 'phyrexianMana', 'snowMana', 'catalogKeywords',
])

function buildRuleSurface(compiled) {
  if (!compiled) return null
  let rule = null
  const setField = (key, val) => {
    if (!rule) rule = {}
    rule[key] = val
  }
  for (const kind of RULE_KINDS) {
    if (compiled[kind]) setField(kind, compiled[kind])
  }
  for (const key of ['hexproofFromQualities', 'champion', 'eminenceCostReduction', 'rogueNinjutsuCost']) {
    if (compiled[key]) setField(key, compiled[key])
  }
  for (const flag of ['allowsAlternativeCostOfWubrg', 'landsAndLibraryLandsAreBasic', ...STATIC_BOOLEAN_RULE_FLAGS]) {
    if (compiled[flag] === true) setField(flag, true)
  }
  if (Number.isSafeInteger(compiled.opponentSearchTopCardsLimit)) {
    setField('opponentSearchTopCardsLimit', compiled.opponentSearchTopCardsLimit)
  }
  if (compiled.graveyardNameAliasForSpell) {
    setField('graveyardNameAliasForSpell', structuredClone(compiled.graveyardNameAliasForSpell))
  }
  for (const keyword of IMPORTED_KEYWORD_ABILITIES) {
    if (compiled.keywordAbilities?.[keyword]) {
      if (!rule) rule = {}
      rule.keywordAbilities = { ...(rule.keywordAbilities ?? {}), [keyword]: compiled.keywordAbilities[keyword] }
    }
  }
  return rule
}

function buildActivatedSurface(compiled, isLand) {
  const list = compiled?.activatedAbilities
  if (!Array.isArray(list) || list.length === 0) return null
  const normalized = isLand
    ? list
    : list.map((ability) => ability && typeof ability === 'object' && ability.sacrificeSource === undefined && !ability.restrictions
      ? { ...ability, sacrificeSource: false }
      : ability)
  return { activatedAbilities: normalized }
}

// Build runtime card surfaces (`{ rule, spell, activated, land, ... }`) directly
// from a card and its compiled face/faces definition (e.g. from `compileOracleCardDefinition`).
export function buildCardSurfacesFromDefinition(card, def) {
  if (!card || typeof card !== 'object' || !def || typeof def !== 'object') return null
  const isLand = isLandCard(card)
  if (def.face) {
    const typeLine = typeof card.type_line === 'string' ? card.type_line : ''
    const face = {
      name: card.name,
      oracleText: card.oracle_text ?? '',
      typeLine,
      manaCost: typeof card.mana_cost === 'string' ? card.mana_cost : '',
      ...def.face,
    }
    const spellAbility = face.abilities?.find((ability) => ability?.kind === 'spell')
    const spell = face.permanentSpell
      ? permanentSpellFromFace(face)
      : spellAbility ? spellFromAbility(spellAbility, typeLine) : null
    if (!spell) return null
    const compiled = permanentFaceAbilities(face)
    const rule = buildRuleSurface(compiled)
    const activated = buildActivatedSurface(compiled, isLand)
    // Keyword-only permanents with no compiled abilities/modifiers are handled
    // by the keyword-only permanent path (and tested as unstored by coverage audits).
    if (face.permanentSpell && !rule && !activated
      && String(card.oracle_text ?? '').trim().length > 0
      && Object.keys(face.permanentSpell).every((key) => BASIC_PERMANENT_SPELL_KEYS.has(key))) {
      return null
    }
    const surfaces = {
      rule,
      spell,
      activated,
      land: [null],
    }
    applyCardTextFacts(card, surfaces)
    return normalizeMergedSurfaces(card, surfaces)
  }
  if (Array.isArray(def.faces) && Array.isArray(card.card_faces) && card.card_faces.length === 2) {
    const faces = def.faces.map((face, index) => ({
      name: card.card_faces[index]?.name ?? '',
      oracleText: card.card_faces[index]?.oracle_text ?? '',
      typeLine: card.card_faces[index]?.type_line ?? '',
      manaCost: card.card_faces[index]?.mana_cost ?? '',
      ...face,
    }))
    const fullDef = { name: card.name, oracleText: def.oracleText, profile: getOracleProfileHash(card), faces }
    if (isSplitDefinition(fullDef) || isSpellFaceDefinition(fullDef)) {
      const compiled = permanentAbilitiesOfDefinition(fullDef)
      const surfaces = {
        rule: buildRuleSurface(compiled),
        spell: spellOfDefinition(fullDef, card, 0),
        spellDoor1: spellOfDefinition(fullDef, card, 1),
        adventure: spellFacesOfDefinition(fullDef) ?? [null, null],
        activated: buildActivatedSurface(compiled, isLand),
        land: [null, null],
      }
      applyCardTextFacts(card, surfaces, { hasTwoFaceDef: true })
      return normalizeMergedSurfaces(card, surfaces)
    }
    if (isTransformDefinition(fullDef)) {
      const compiled = permanentAbilitiesOfDefinition(fullDef)
      const back = backFaceOfDefinition(fullDef)
      const backTextFacts = back ? buildBackFaceTextFacts(card.card_faces[1]?.oracle_text, true) : null
      const surfaces = {
        rule: buildRuleSurface(compiled),
        spell: spellOfDefinition(fullDef, card, 0),
        spellDoor1: null,
        adventure: [null, null],
        activated: buildActivatedSurface(compiled, isLand),
        land: [null, null],
        ...(back ? {
          back: {
            rule: buildRuleSurface(back.abilities),
            spell: back.spell,
            activated: buildActivatedSurface(back.abilities, false),
            land: [null],
            ...(backTextFacts ? { textFacts: backTextFacts } : {}),
          },
        } : {}),
      }
      applyCardTextFacts(card, surfaces, { hasTwoFaceDef: true })
      return normalizeMergedSurfaces(card, surfaces)
    }
  }
  return null
}
