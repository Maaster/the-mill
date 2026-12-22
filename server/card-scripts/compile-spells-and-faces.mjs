// Card-script spell and two-face predicate/compilation helpers extracted from compile.mjs.
import { manaValueOf } from '../faces/spell-faces.mjs'
import { withDividedMinTargets } from '../engine/ability-builders.mjs'
import { entersAsCopyProgram, entryCardNameChoiceSteps, entryChoiceSteps } from '../engine/common-programs.mjs'
import { overloadEffect } from './overload.mjs'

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

