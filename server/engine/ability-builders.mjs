// Pure engine builders converting declarative activated and triggered ability
// definitions into the runtime rule-definition shape. Kept inside server/engine/
// so runtime ops never depend on server/card-scripts/imported/ or load active.json.

import { triggerFamily } from './trigger-families/index.mjs'
import { pairedTargetDeclarations } from '../rules-stack/declared-targets.mjs'
import { multipleModeCount, triggerModeCombinations } from './trigger-mode-combinations.mjs'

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
  // RV45: "divided among up to N targets" (`divideAmongUpTo`) may have no target at all (115.6), nor "distribute up to that many among any number" (`divideUpTo`, RV45S).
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
  // A mana ability uses the legacy addMana instruction: activation puts the
  // chosen color into it (manaChoice).
  if (ability.mana) {
    const { colors: listed, amount, spellRestriction, choice, each, onlyColorsAmong, combination, spendEffect } = ability.mana
    const colors = listed ?? ['white']
    return {
      kind: 'ruleSequence',
      manaCost: structuredClone(ability.cost.manaCost ?? { generic: 0 }),
      ...(ability.cost.manaX ? { manaCostX: true } : {}),
      ...(ability.cost.xMultiplier !== undefined ? { manaCostXMultiplier: ability.cost.xMultiplier } : {}),
      tapCost: ability.cost.tap === true,
      // CW3: "Exert this creature" (rules-stack: it won't untap during your next untap step).
      ...(ability.cost.exert === true ? { exertCost: true } : {}),
      ...(ability.cost.life !== undefined ? { lifeCost: ability.cost.life } : {}),
      sacrificeSource: ability.cost.sacrificeSelf === true,
      ...(ability.exileSource === true ? { exileSource: true } : {}),
      ...(ability.oncePerTurn === true ? { oncePerTurn: true } : {}),
      ...(ability.onlyOncePerObject === true ? { onlyOncePerObject: true } : {}),
      ...(Number.isSafeInteger(ability.maxPerTurn) && ability.maxPerTurn >= 2 ? { maxPerTurn: ability.maxPerTurn } : {}),
      // B4: cost parts beside {T} on a mana ability (engine/costs.mjs).
      ...(ability.costParts ? { costParts: structuredClone(ability.costParts) } : {}),
      // B4: "Max speed —", "Activate only during your turn" on a mana ability.
      ...(ability.restriction ? { activationRestriction: structuredClone(ability.restriction) } : {}),
      ...(ability.exhaust === true ? { exhaustAbility: true } : {}),
      ...(ability.additionalPermanentCost
        ? { additionalPermanentCost: structuredClone(ability.additionalPermanentCost),
          allowSourceAdditionalCost: ability.allowSourceAdditionalCost !== false } : {}),
      ...(ability.cost.discardCostCount !== undefined ? { discardCostCount: ability.cost.discardCostCount } : {}),
      // SN4: "Remove a charge counter from this", "Put a -1/-1 counter on this".
      ...(ability.cost.removeCounter ? { removeCounterCost: structuredClone(ability.cost.removeCounter) } : {}),
      ...(ability.cost.minimumX !== undefined ? { minimumX: ability.cost.minimumX } : {}),
      ...(ability.cost.addCounter ? { addCounterCost: structuredClone(ability.cost.addCounter) } : {}),
      manaAbility: true,
      // B4: `each`: one mana of each listed color, no choice.
      // B4: any combination of the colors, as many as `amount`.
      ...(combination === true ? { manaChoice: 'manaBundle', manaChoiceColors: [...colors], manaChoiceCount: structuredClone(amount) }
        : each === true ? { ...(spellRestriction ? { manaRestriction: spellRestriction } : {}) }
        : choice !== undefined ? { manaChoice: choice }
        : colors.length === 5 ? { manaChoice: 'color' }
        : colors.length > 1 ? { manaChoice: 'colors', manaChoiceColors: [...colors] } : {}),
      // LB4: a counted amount reads the source's counters as it resolves.
      // B4: only the colors among the objects matching `onlyColorsAmong`.
      instructions: onlyColorsAmong ? [{ type: 'effectProgram', label: 'For each color among those permanents, add one mana of that color.',
        program: colors.map((color) => ({ do: 'if', condition: { exists: { ...structuredClone(onlyColorsAmong), hasColor: COLOR_LETTERS[color] } },
          then: [{ op: 'addMana', player: 'you', color, amount: 1, ...(spellRestriction ? { spellRestriction } : {}) }] })) }]
      : combination === true ? [{ type: 'effectProgram', mana: { seatId: 'controller', color: colors[0], amount: 1, ...(spellRestriction ? { spellRestriction } : {}) }, program: [{ op: 'addMana', fromMana: true }] }]
      // B4: amount 0: the rider adds the mana.
      : amount === 0 ? structuredClone(ability.effect ?? [])
      : each === true ? colors.map((color) => ({ type: 'effectProgram', mana: { seatId: 'controller', color, amount: 1,
        ...(spellRestriction ? { spellRestriction } : {}) }, program: [{ op: 'addMana', fromMana: true }] }))
      : [{ type: 'effectProgram', mana: { seatId: 'controller', color: colors[0], amount: structuredClone(amount),
        ...(amount?.kind === 'sourceCounterCount' ? { sourceCardId: 'sourceCard' } : {}),
        // SN3: "Spend this mana only to ...".
        ...(spellRestriction ? { spellRestriction } : {}),
        // B4: "When you spend this mana to cast ...".
        ...(spendEffect ? { spendEffect: structuredClone(spendEffect) } : {}) }, program: [{ op: 'addMana', fromMana: true }] },
      // B4: a rider after the mana.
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
    // DX6: "Any player may activate this ability" (602.2); A4F: "Only your opponents may activate this ability".
    ...(ability.anyPlayer === true ? { anyPlayerMayActivate: true } : {}),
    ...(ability.opponentsOnly === true ? { opponentsOnlyMayActivate: true } : {}),
    ...(ability.onlyEnchantedCreatureController === true ? { onlyEnchantedCreatureController: true } : {}),
    ...(ability.witheringWispsSnowSwampLimit === true ? { witheringWispsSnowSwampLimit: true } : {}),
    ...(ability.requireSuspended === true ? { requireSuspended: true } : {}),
    // KA6: an exhaust ability: activate only once (702.177a).
    ...(ability.exhaust === true ? { exhaustAbility: true } : {}),
    ...(ability.cost.life !== undefined ? { lifeCost: ability.cost.life } : {}),
    // EN2: "Pay {E}{E}" (rules-stack checks and removes the energy).
    ...(ability.cost.energy !== undefined ? { energyCost: ability.cost.energy } : {}),
    ...(ability.cost.energyX === true ? { energyCostX: true } : {}),
    ...(ability.cost.manaCost ? { manaCost: structuredClone(ability.cost.manaCost) } : {}),
    ...(ability.cost.manaX ? { manaCostX: true } : {}),
    ...(ability.cost.minimumX !== undefined ? { minimumX: ability.cost.minimumX } : {}),
    // B4: "Spend only red mana on X".
    ...(ability.cost.xColor ? { manaCostXColor: ability.cost.xColor } : {}),
    ...(ability.cost.xMultiplier !== undefined ? { manaCostXMultiplier: ability.cost.xMultiplier } : {}),
    // S7Q: "This ability costs {1} less to activate for each other artifact you control."
    ...(ability.cost.reductionPerArtifact !== undefined ? { genericCostReductionPerArtifact: ability.cost.reductionPerArtifact } : {}),
    // O10H: "This ability costs {1} less to activate for each <counted thing>" (a quantity, read by rules-stack).
    ...(ability.cost.reductionCount !== undefined ? { genericCostReductionCount: structuredClone(ability.cost.reductionCount) } : {}),
    // B11: general cost reductions on an activated ability (generic or colored, conditional).
    ...(ability.cost.reductions !== undefined ? { costReductions: structuredClone(ability.cost.reductions) } : {}),
    // P6.4A (Wayta): costs {N} less if it targets two creatures you control.
    ...(ability.cost.reductionIfAllTargetsYouControl !== undefined ? { reductionIfAllTargetsYouControl: ability.cost.reductionIfAllTargetsYouControl } : {}),
    // P6.4F (Skeleton Scavengers): pay {1} for each +1/+1 counter on this creature.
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
    // KC1: each Phyrexian symbol is a hybrid symbol paid with its color or
    // 2 life (the engine's Phyrexian hybrid payment).
    ...(ability.cost.phyrexianMana ? { hybridManaSymbols: ability.cost.phyrexianMana.map((color) => [color, 'life']),
      phyrexianHybridMana: true } : {}),
    // A loyalty ability (rules-stack checks the planeswalker, once per turn).
    ...(ability.cost.loyalty !== undefined ? { manaCost: {}, loyaltyCost: ability.cost.loyalty,
      ...(ability.cost.loyaltyX === true ? { loyaltyCostX: true } : {}) } : {}),
    // TG1: false when the cost has no {T} (602.1, 302.6: a tapped permanent's
    // other abilities can still be activated); activation reads a missing
    // `tapCost` as a {T} cost (the legacy land default).
    tapCost: ability.cost.tap === true,
    // CW3: "Exert this creature".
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

// A permanent's triggered abilities in the rule-definition shape.
// Upkeep events are emitted once per permanent with an upkeep trigger,
// during its controller's upkeep, carrying that permanent's id.
const TRIGGER_EVENTS = Object.freeze({
  // "Whenever <a source> deals (combat) damage to <a recipient>" (T2): the
  // ability's `damage` adds the filters.
  damageDealt: { eventType: 'damage-dealt' },
  // B10: "Whenever damage that would be dealt to you is prevented" (Selfless Squire).
  damagePreventedToYou: { eventType: 'damage-prevented', filterEventController: 'controller', filterPlayerDamage: true },
  selfEnters: { eventType: 'permanent-entered', filterCardId: 'sourceCard' },
  // TX6: "Whenever you fully unlock a Room" (Eerie).
  youFullyUnlockRoom: { eventType: 'room-door-unlocked', filterEventController: 'controller', filterFullyUnlocked: true },
  // TF3 (round 29): "When you unlock this door": this Room's door (generated/merge.mjs adds `filterRoomDoorIndex`).
  unlockThisDoor: { eventType: 'room-door-unlocked', filterCardId: 'sourceCard' },
  // TF3 (round 29): "When this Siege is defeated" (its last defense counter removed; rules-state).
  selfDefeated: { eventType: 'battle-defeated', filterCardId: 'sourceCard' },
  // CR 730: Subgame ended (Enter the Dungeon delayed trigger).
  subgameEnded: { eventType: 'subgame-ended' },
  // TX3: "When this enters, if you cast it [from your hand]".
  selfEntersCast: { eventType: 'permanent-entered', filterCardId: 'sourceCard', filterEventCast: true },
  selfEntersCastFromHand: { eventType: 'permanent-entered', filterCardId: 'sourceCard', filterEventCast: true,
    filterEventSpellFromHand: true },
  // B27: "When this creature enters from your hand" (cast or not: ninjutsu, put from the hand).
  selfEntersFromHand: { eventType: 'permanent-entered', filterCardId: 'sourceCard', filterEventSpellFromHand: true },
  // L8: "When this enters from a graveyard" (any graveyard, or only the owner's: "from your graveyard").
  selfEntersFromGraveyard: { eventType: 'permanent-entered', filterCardId: 'sourceCard', filterEventFromGraveyard: 'any' },
  selfEntersFromYourGraveyard: { eventType: 'permanent-entered', filterCardId: 'sourceCard', filterEventFromGraveyard: 'owner' },
  selfDies: { eventType: 'creature-died', filterCardId: 'sourceCard', triggerFromGraveyard: true },
  // TT2: "is put into your graveyard from the battlefield" (owned by the
  // controller it died under); "dies, if it had no time counters on it" (the
  // creature as it last existed); "a creature is put into an opponent's graveyard".
  selfDiesIntoYourGraveyard: { eventType: 'creature-died', filterCardId: 'sourceCard', triggerFromGraveyard: true,
    filterEventOwnedByController: true },
  selfDiesWithoutTimeCounters: { eventType: 'creature-died', filterCardId: 'sourceCard', triggerFromGraveyard: true,
    filterLeavingCard: { counters: { type: 'time', count: { eq: 0 } } } },
  // RV44S: "When this dies, if it was a creature".
  selfDiesAsCreature: { eventType: 'creature-died', filterCardId: 'sourceCard', triggerFromGraveyard: true, filterLeavingCard: { types: ['Creature'] } },
  creatureOpponentOwnsDies: { eventType: 'creature-died', filterEventOwner: 'opponent' },
  // B15: "Whenever a creature is put into your graveyard from the battlefield" (Enduring Renewal).
  creaturePutIntoYourGraveyardFromBattlefield: { eventType: 'creature-died', filterEventOwnedByController: true },
  // ED8: also an Aura put into a graveyard by a state-based action (`aura-put-into-graveyard`).
  selfPutIntoGraveyard: ['creature-died', 'permanent-destroyed', 'permanent-sacrificed',
    'permanent-left-battlefield', 'aura-put-into-graveyard'].map((eventType) => ({
    eventType, filterCardId: 'sourceCard', filterDestination: 'graveyard', triggerFromGraveyard: true,
  })),
  // "When this leaves the battlefield", however it leaves (LB1): the source looks back.
  selfLeavesBattlefield: ['creature-died', 'permanent-destroyed', 'permanent-sacrificed', 'creature-exiled',
    'permanent-exiled', 'permanent-left-battlefield', 'permanent-returned', 'creature-returned',
    'permanent-put-on-library', 'aura-put-into-graveyard'].map((eventType) => ({ eventType, filterCardId: 'sourceCard', filterLeftBattlefield: true })),
  selfAttacks: { eventType: 'creature-attacks', filterCardId: 'sourceCard' },
  selfAttacksPlayer: { eventType: 'creature-attacks', filterCardId: 'sourceCard', filterAttackingPlayerOnly: true },
  // TV4: "whenever this creature attacks for the first time each turn".
  selfAttacksFirstTimeEachTurn: { eventType: 'creature-attacks', filterCardId: 'sourceCard', requiresFirstAttackThisTurn: true },
  youControlCreatureAttacks: { eventType: 'creature-attacks', filterEventController: 'controller' },
  youControlCreatureAttacksAlone: { eventType: 'creature-attacks-alone', filterEventController: 'controller' },
  youControlCreatureAttacksPlayerAlone: { eventType: 'creature-attacks-alone', filterEventController: 'controller', filterAttackingPlayerOnly: true },
  selfBlocks: { eventType: 'creature-blocks', filterCardId: 'sourceCard' },
  // P6.3A: Emerge sacrifice, teamwork tap, discover, and stack-object entry triggers.
  selfSacrificedForEmerge: { eventType: 'sacrificed-for-emerge', filterCardId: 'sourceCard', triggerFromGraveyard: true },
  selfTappedForTeamwork: { eventType: 'tapped-for-teamwork', filterCardId: 'sourceCard' },
  // P6.4B: Teamwork cast, bending, Satoru batch entry, Ranar exile batch, Eye of the Storm non-copy cast,
  // Inga & Esika creature mana, Boreal Outrider snow mana, Syrix Phoenix dies from graveyard, Mr. House die roll.
  youCastSpellUsingTeamwork: { eventType: 'spell-cast', filterEventController: 'controller', filterTeamworkPaid: true },
  playerBends: { eventType: 'player-bent', filterEventController: 'controller' },
  batchEnterNoneCastOrNoManaSpent: { eventType: 'permanent-entered', batchEnterNoneCastOrNoManaSpent: true, oncePerBatch: true },
  exiledFromYourHandOrByYourControl: ['card-exiled', 'permanent-exiled', 'creature-exiled']
    .map((eventType) => ({ eventType, exiledFromYourHandOrByYourControl: true, oncePerBatch: true })),
  youCastInstantOrSorceryCardNotCopy: { eventType: 'spell-cast', filterEventController: 'controller', filterSpellType: 'instant-or-sorcery', filterExcludeCopies: true },
  anyPlayerCastsInstantOrSorceryCardNotCopy: { eventType: 'spell-cast', filterSpellType: 'instant-or-sorcery', filterExcludeCopies: true },
  youCastCreatureWithThreeCreatureMana: { eventType: 'spell-cast', filterEventController: 'controller', filterSpellType: 'creature', minCreatureManaSpent: 3 },
  youCastCreatureWithMatchingSnowMana: { eventType: 'spell-cast', filterEventController: 'controller', filterSpellType: 'creature', requireMatchingSnowMana: true },
  anotherPhoenixYouControlDies: { eventType: 'creature-died', filterEventController: 'controller', filterEventSubtype: 'Phoenix', excludeSourceCard: true, triggerFromGraveyard: true },
  youRollDieAtLeast: { eventType: 'dice-rolled', filterEventController: 'controller', minDieResult: 4 },
  youDiscover: [
    { eventType: 'discover-choice-created', filterEventController: 'controller' },
    { eventType: 'player-discovered', filterEventController: 'controller' },
  ],
  stackObjectPutOnStack: { eventType: 'stack-object-put-on-stack' },
  // TH6: "whenever you roll one or more dice".
  youRollDice: { eventType: 'dice-rolled', filterEventController: 'controller' },
  // #401: Planechase triggers (CR 901 / CR 311 / CR 312).
  chaosEnsues: { eventType: 'chaos-ensues' },
  planeswalkedTo: { eventType: 'planeswalked-to', filterCardId: 'sourceCard' },
  planeswalkedAway: { eventType: 'planeswalked-away', filterCardId: 'sourceCard' },
  planarDieRolled: { eventType: 'planar-die-rolled' },
  planarDieRolledBlank: { eventType: 'planar-die-rolled-blank', filterEventController: 'controller' },
  // V14: "whenever a player loses the game".
  playerLosesGame: { eventType: 'player-lost' },
  // P6.3C: Multani's Presence, Zenos yae Galvus // Shinryu, Ultima.
  spellYouCastCountered: { eventType: 'spell-countered', filterSpellCounteredController: 'you', filterSpellCounteredCastOnly: true },
  chosenCreatureLeavesBattlefield: ['creature-died', 'permanent-destroyed', 'permanent-sacrificed', 'creature-exiled',
    'permanent-exiled', 'permanent-left-battlefield', 'permanent-returned', 'creature-returned', 'permanent-put-on-library']
    .map((eventType) => ({ eventType, filterChosenPermanentLeaves: true })),
  chosenPlayerLosesGame: { eventType: 'player-lost', filterChosenPlayerLoses: true },
  youTapLandForColorless: { eventType: 'mana-produced', filterEventCardType: 'Land', requiresPermanentTappedForMana: true,
    filterEventController: 'controller', filterManaColorless: true },
  // P6.3D: Tyvar mana-ability resolved, Widespread Panic controller shuffles, Aboleth Spawn / Firebender Ascension triggered-ability triggers, Psychic Battle target-chosen.
  manaAbilityResolved: { eventType: 'mana-ability-resolved', filterSourceCardId: 'sourceCard' },
  hauntedCreatureDies: { eventType: 'haunted-creature-died', filterCardId: 'sourceCard', triggerFromExile: true },
  controllerShufflesLibrary: { eventType: 'library-shuffled', requiresControllerShuffleCause: true },
  opponentCreatureEtbTriggersAbility: { eventType: 'triggered-ability-queued', filterTriggeredCause: 'opponentCreatureEnters' },
  yourCreatureAttacksTriggersAbility: { eventType: 'triggered-ability-queued', filterTriggeredCause: 'yourCreatureAttacks' },
  alaundoLastTimeCounterRemoved: { eventType: 'alaundo-last-counter-removed', filterCardId: 'sourceCard', triggerFromExile: true },
  spellTargetedOrActivatedAbility: { eventType: 'target-chosen' },
  imodaneSingleCreatureDamage: { eventType: 'damage-dealt', requiresImodaneSingleCreatureDamage: true },
  coinFlipLost: { eventType: 'coin-flipped', filterSeatId: 'controller', requiresCoinFlipLost: true },
  selfExploits: { eventType: 'creature-exploited', filterCardId: 'sourceCard' },
  stateCheck: { eventType: 'state-check' },
  // P6.4A: additive triggers, zone-move facts, damage/turn history & event bindings.
  opponentLandEntersWithoutPlayed: { eventType: 'permanent-entered', filterEventController: 'opponent',
    filterEventCardType: 'Land', filterNotPlayedAsLand: true, filterOncePerBatch: true },
  selfPutIntoHandFromGraveyard: [
    { eventType: 'card-returned-from-graveyard', filterCardId: 'sourceCard', filterDestination: 'hand', triggerFromHand: true },
    { eventType: 'dredge-replaced-draw', filterCardId: 'sourceCard', triggerFromHand: true },
    { eventType: 'card-moved', filterCardId: 'sourceCard', filterFromGraveyardToHand: true, triggerFromHand: true },
  ],
  heroOfBretagardExile: ['card-exiled', 'creature-exiled', 'permanent-exiled', 'card-moved']
    .map((eventType) => ({ eventType, filterHeroOfBretagardExile: true, filterOncePerBatch: true })),
  creatureReturnedToYourHandFromBattlefield: ['permanent-returned', 'creature-returned', 'permanent-returned-to-hand']
    .map((eventType) => ({ eventType, filterCreatureReturnedToYourHand: true })),
  creatureYouControlExploitsNonHuman: { eventType: 'creature-exploited', filterEventController: 'controller',
    filterExploitedNonHuman: true },
  playerDrawsSecondCardEachTurn: { eventType: 'card-drawn', requiresDrawNumberThisTurn: 2 },
  yourCreatureTargetedByBackup: { eventType: 'ability-targeted', filterTargetYourCreature: true, filterBackupAbility: true },
  otherPermanentPhasesOutOrCardPutIntoExile: [
    { eventType: 'permanent-phased-out', filterExcludeSourceCard: true, filterOncePerBatch: true },
    ...['card-exiled', 'creature-exiled', 'permanent-exiled', 'land-impulse-card-exiled']
      .map((eventType) => ({ eventType, filterExcludeSourceCard: true, filterNotToken: true, filterOncePerBatch: true })),
    { eventType: 'card-moved', filterDestination: 'exile', filterExcludeSourceCard: true, filterNotToken: true, filterOncePerBatch: true },
  ],
  youSolveCase: { eventType: 'case-solved', filterSeatId: 'controller' },
  chosenPlayerUpkeep: { eventType: 'turn-upkeep-begins', filterChosenPlayer: true },
  instantOrSorceryLeavesYourGraveyardEach: [
    { eventType: 'cards-left-graveyard', filterEventController: 'controller', filterPerCardLeftGraveyardTypes: ['Instant', 'Sorcery'] },
    { eventType: 'card-moved', filterEventController: 'controller', filterFromGraveyard: true, filterPerCardLeftGraveyardTypes: ['Instant', 'Sorcery'] },
  ],
  attackingCreaturesYouControlDieBatch: { eventType: 'creature-died', filterEventController: 'controller',
    filterWasAttacking: true, filterOncePerBatch: true },
  creatureCardPutIntoGraveyardNotFromBattlefield: { eventType: 'creature-card-entered-graveyard', filterNotFromBattlefield: true },
  creatureCardLeavesYourGraveyardEach: [
    { eventType: 'cards-left-graveyard', filterEventController: 'controller', filterPerCardLeftGraveyardTypes: ['Creature'] },
    { eventType: 'card-moved', filterEventController: 'controller', filterFromGraveyard: true, filterPerCardLeftGraveyardTypes: ['Creature'] },
  ],
  creatureYouControlAttacksOrEntersAttacking: [
    { eventType: 'creature-attacks', filterEventController: 'controller' },
    { eventType: 'permanent-entered', filterSeatId: 'controller', filterEventCardType: 'Creature', filterEnteredAttacking: true },
  ],
  creatureYouControlExploresLand: { eventType: 'creature-explored', filterEventController: 'controller', filterExploredLand: true },
  creatureYouControlExploresNonland: { eventType: 'creature-explored', filterEventController: 'controller', filterExploredLand: false },
  // P6.4F: additive triggers for Wild Pair, Kodama of the East Tree, Twilight Diviner.
  wildPairCreatureEnters: { eventType: 'permanent-entered', filterEventCardType: 'Creature', filterCastByYouFromHand: true },
  kodamaOtherPermanentEnters: { eventType: 'permanent-entered', filterSeatId: 'controller', filterExcludeSourceCard: true, filterNotEnteredByKodamaSource: true },
  twilightDivinerGraveyardEnterBatch: { eventType: 'permanent-entered', filterSeatId: 'controller', filterExcludeSourceCard: true,
    filterEventCardType: 'Creature', filterGraveyardEnterBatch: true, filterOncePerBatch: true },
  yourSagaFinalChapterResolves: { eventType: 'saga-final-chapter-resolved', filterSeatId: 'controller' },
  youPlayCardMatchingLinkedExile: [
    { eventType: 'spell-cast', filterEventController: 'controller', filterMatchesLinkedExileName: true },
    { eventType: 'land-played', filterEventController: 'controller', filterMatchesLinkedExileName: true },
  ],
  youActivateNonManaAbilityPayingLife: { eventType: 'activated-ability-activated', filterSeatId: 'controller',
    filterNotManaAbility: true, filterPaidLife: true },
  // P6.5A: Event Triggers, Turn Facts, Counter Variants & Granted Abilities.
  youInvestigateFirstTimeEachTurn: ['token-created', 'player-investigated']
    .map((eventType) => ({ eventType, filterSeatId: 'controller', filterFirstInvestigateThisTurn: true })),
  creatureCardLeavesOpponentGraveyard: [
    { eventType: 'cards-left-graveyard', filterEventController: 'opponent', filterLeftGraveyardCards: { types: ['Creature'] }, triggerFromGraveyard: true },
    { eventType: 'card-moved', filterEventController: 'opponent', filterFromGraveyard: true, filterPerCardLeftGraveyardTypes: ['Creature'], triggerFromGraveyard: true },
  ],
  yourSagaFinalChapterTriggers: { eventType: 'saga-final-chapter-triggered', filterSeatId: 'controller' },
  noncreatureArtifactSacrificedOrDestroyed: ['permanent-sacrificed', 'permanent-destroyed']
    .map((eventType) => ({ eventType, filterNoncreatureArtifact: true })),
  opponentSpellOrAbilityDestroysYourNoncreature: { eventType: 'permanent-destroyed', filterEventController: 'controller',
    filterOpponentSpellOrAbilityDestroyedNoncreature: true },
  allNonWallCreaturesYouControlAttack: { eventType: 'attackers-declared', filterEventController: 'controller',
    filterAllNonWallCreaturesAttack: true },
  playerPlaysLandOrCastsSpellFromExile: [
    { eventType: 'land-played', filterOriginExile: true },
    { eventType: 'spell-cast', filterOriginExile: true },
  ],
  youPlayLandOrCastSpellNotFromHand: [
    { eventType: 'land-played', filterEventController: 'controller', filterOriginNotHand: true },
    { eventType: 'spell-cast', filterEventController: 'controller', filterOriginNotHand: true },
  ],
  yourSpellOrAbilityCountersSpell: { eventType: 'spell-countered', filterCounteredByController: true },
  yourAuraAttachesToOpponentNonlandLeMv: { eventType: 'permanent-became-attached', filterYourAuraOpponentNonlandLeMv: true },
  youPutLoreCounterOnSaga: { eventType: 'counter-added', filterPutLoreCounterOnYourSaga: true },
  youCastDragonCreatureFromGraveyard: { eventType: 'spell-cast', filterEventController: 'controller',
    filterDragonCreatureFromGraveyard: true },
  yourExiledWithScreamCounterUpkeep: { eventType: 'turn-upkeep-begins', filterSeatId: 'controller',
    triggerFromExile: true, filterExiledSourceHasScreamCounter: true },
  // P6.5E: Linked Exile, Graveyard/Other-Zone Statics, Targeting & Zone Manipulations.
  youCastFromGraveyardOrActivateGraveyardAbility: [
    { eventType: 'spell-cast', filterEventController: 'controller', filterOriginGraveyard: true },
    { eventType: 'activated-ability-activated', filterSeatId: 'controller', filterSourceZoneGraveyard: true },
    { eventType: 'keyword-ability-activated', filterSeatId: 'controller', filterSourceZoneGraveyard: true },
  ],
  cardsExiledFromYourGraveyard: { eventType: 'card-exiled', filterSeatId: 'controller', filterFromGraveyard: true,
    filterOncePerBatch: true, filterRecordGraveyardExileBatchCount: true },
  selfExiledWhileActivatingCraft: ['creature-exiled', 'permanent-exiled']
    .map((eventType) => ({ eventType, filterCardId: 'sourceCard', filterFromCraftActivation: true, triggerFromExile: true })),
  youDiscardOneOrMoreCards: { eventType: 'card-discarded', filterEventController: 'controller',
    filterOncePerBatch: true, filterRecordDiscardBatchIds: true },
  youCastFirstInstantSorceryOrOtherOtter: { eventType: 'spell-cast', filterEventController: 'controller',
    filterAlaniaFirstCast: true },
  youAttackAPlayer: { eventType: 'creature-attacks', filterEventController: 'controller',
    filterYouAttackPlayerOncePerDefender: true },
  anyPlayerCastsFirstSpellEachTurn: { eventType: 'spell-cast', filterFirstSpellByCasterThisTurn: true },
  selfTrains: { eventType: 'training-triggered', filterCardId: 'sourceCard' },
  youPlayLandOrCastSpellFromExile: [
    { eventType: 'land-played', filterEventController: 'controller', filterOriginExile: true },
    { eventType: 'spell-cast', filterEventController: 'controller', filterOriginExile: true },
  ],
  anotherCreaturePutIntoYourGraveyardFromBattlefield: ['creature-died', 'permanent-destroyed', 'permanent-sacrificed', 'permanent-left-battlefield']
    .map((eventType) => ({ eventType, triggerFromGraveyard: true, filterAnotherCreatureToYourGraveyard: true })),
  enchantedCreatureControllerUpkeep: { eventType: 'turn-upkeep-begins', filterAttachedCreatureControllerUpkeep: true },
  anySpellTargetsSelf: { eventType: 'spell-targeted', filterCardId: 'sourceCard' },
  selfDealsCombatDamage: { eventType: 'damage-dealt', filterSourceCardId: 'sourceCard', filterCombatDamage: true, filterOncePerBatch: true },
  yourBirdsCombatDamagePlayer: { eventType: 'damage-dealt', filterCombatDamage: true, filterOncePerBatch: true,
    filterDamageConditions: { sourceFilter: { types: ['Creature'], subtype: 'Bird', controller: 'you' }, recipient: { players: 'any' } } },
  youCastConvokeSpell: { eventType: 'spell-cast', filterEventController: 'controller', filterSpellHasKeyword: 'Convoke' },
  yourPermanentWithCountersLeavesBattlefield: [
    'creature-died', 'creature-exiled', 'permanent-destroyed', 'permanent-sacrificed',
    'permanent-exiled', 'permanent-returned', 'creature-returned', 'permanent-left-battlefield',
    'permanent-put-on-library', 'land-returned-to-owner-hand',
  ].map((eventType) => ({ eventType, filterEventController: 'controller', filterLeavingHadCounters: true })),
  youPutCountersOnCreature: { eventType: 'counter-added', filterYouPutCounterOnCreature: true, filterOncePerBatch: true },
  yourCreaturesBecomeTappedBatch: { eventType: 'permanent-became-tapped', filterEventController: 'controller',
    filterEventCardType: 'Creature', filterOncePerBatch: true },
  selfReachesFourthPlanCounter: { eventType: 'counter-added', filterCardId: 'sourceCard', filterReachesPlanCount: 4 },
  youAttackWithOpponentOwnedCreature: { eventType: 'creature-attacks', filterEventController: 'controller', filterOwnedByOpponent: true },
  youCreateTokensFirstTimeEachTurn: { eventType: 'token-created', filterSeatId: 'controller', filterFirstTokenBatchThisTurn: true, filterOncePerBatch: true },
  yourCreatureBecomesTappedYourTurnFirstTime: { eventType: 'permanent-became-tapped', filterEventController: 'controller',
    filterEventCardType: 'Creature', requiresControllerTurn: true, filterFirstTimeCreatureTappedThisTurn: true },
  youDiscardFirstTimeEachTurn: { eventType: 'card-discarded', filterEventController: 'controller', filterFirstDiscardBatchThisTurn: true, filterOncePerBatch: true },
  otherPlayerLosesGame: { eventType: 'player-lost', filterEventController: 'opponent' },
  equippedOtherCreatureAttacksOrDies: [
    { eventType: 'creature-attacks', filterEventController: 'controller', filterExcludeSourceCard: true, filterEquippedCreature: true },
    { eventType: 'creature-died', filterEventController: 'controller', filterExcludeSourceCard: true, filterEquippedCreatureLki: true },
  ],
  youRollThirdDieEachTurn: { eventType: 'dice-rolled', filterEventController: 'controller', filterDieRollOrdinal: 3 },
  // Stickers (#383): sticker-placed trigger shorthands.
  youPlaceSticker: { eventType: 'sticker-placed', filterEventController: 'controller' },
  stickerPutOnSelf: { eventType: 'sticker-placed', filterCardId: 'sourceCard' },
  youPutNameStickerOnCreatureFromGraveyard: {
    eventType: 'sticker-placed', filterEventController: 'controller', filterStickerKind: 'name', filterStickerOnCreature: true, triggerFromGraveyard: true,
  },
  youPutArtStickerOnCreatureFromGraveyard: {
    eventType: 'sticker-placed', filterEventController: 'controller', filterStickerKind: 'art', filterStickerOnCreature: true, triggerFromGraveyard: true,
  },
  youPutAbilityStickerOnCreature: {
    eventType: 'sticker-placed', filterEventController: 'controller', filterStickerKind: 'ability', filterStickerOnCreature: true,
  },
  // Attractions (#385): Visit, Open, Claim Prize, and specific die-result triggers.
  selfVisited: { eventType: 'attraction-visited', filterCardId: 'sourceCard' },
  youVisitAttraction: { eventType: 'attraction-visited', filterEventController: 'controller' },
  youOpenAttraction: { eventType: 'attraction-opened', filterEventController: 'controller' },
  youClaimAttractionPrize: { eventType: 'attraction-prize-claimed', filterEventController: 'controller' },
  youRollDieResult1: { eventType: 'dice-rolled', filterEventController: 'controller', filterDieResult: 1 },
  youRollDieResult2: { eventType: 'dice-rolled', filterEventController: 'controller', filterDieResult: 2 },
  youRollDieResult4: { eventType: 'dice-rolled', filterEventController: 'controller', filterDieResult: 4 },
  youRollDieResult6: { eventType: 'dice-rolled', filterEventController: 'controller', filterDieResult: 6 },
  youRollAttractionVisitSixFromGraveyard: {
    eventType: 'dice-rolled', filterEventController: 'controller', filterAttractionVisitRoll: true, filterDieResult: 6, triggerFromGraveyard: true,
  },
  // Contraptions (#386): Crank & Assemble triggers.
  selfCranked: { eventType: 'contraption-cranked', filterCardId: 'sourceCard' },
  youAugmentHost: { eventType: 'host-augmented', filterEventController: 'controller' },
  youMutateCreature: { eventType: 'creature-mutated', filterEventController: 'controller' },
  youAssembleContraption: { eventType: 'contraption-assembled', filterEventController: 'controller' },
  youOrYourPermanentTargetedByOpponent: [
    { eventType: 'spell-targeted', filterEventController: 'opponent', filterTargetYouOrYourPermanent: true },
    { eventType: 'ability-targeted', filterEventController: 'opponent', filterTargetYouOrYourPermanent: true },
  ],
  youPlayCardWithTwoOrMoreTypes: [
    { eventType: 'spell-cast', filterEventController: 'controller', filterTwoOrMoreCardTypes: true },
    { eventType: 'land-played', filterSeatId: 'controller', filterTwoOrMoreCardTypes: true },
  ],
  youCastPreparedSpell: { eventType: 'spell-cast', filterEventController: 'controller', filterPreparedSpell: true },
  selfCastFromHand: { eventType: 'spell-cast', filterCardId: 'sourceCard', triggerFromStack: true, filterEventSpellFromHand: true },
  youCastModalSpell: { eventType: 'spell-cast', filterEventController: 'controller', filterModalSpell: true },
  tokenEnters: { eventType: 'permanent-entered', filterTokenEntering: true },
  opponentSpendsTreasureManaSpellOrAbility: [
    { eventType: 'spell-cast', filterEventController: 'opponent', filterTreasureManaSpent: true },
    { eventType: 'activated-ability-activated', filterEventController: 'opponent', filterTreasureManaSpent: true },
  ],
  youAttackPlayer: { eventType: 'attackers-declared-one-target', filterEventController: 'controller', filterAttackingPlayerOnly: true },
  youCastInstantOrSorceryFromHand: { eventType: 'spell-cast', filterEventController: 'controller',
    filterSpellType: 'instant-or-sorcery', filterEventSpellFromHand: true },
  legendaryYouControlAttacksUnblockedFromExile: { eventType: 'attacker-unblocked', filterEventController: 'controller',
    filterLegendaryAttacker: true, triggerFromExile: true },
  selfPutIntoExile: ['creature-exiled', 'permanent-exiled', 'card-exiled']
    .map((eventType) => ({ eventType, filterCardId: 'sourceCard', filterLeftBattlefield: true })),
  selfTopOfLibraryPlayed: { eventType: 'top-of-library-played', filterSourceCardId: 'sourceCard' },
  // P6.4D: combat/blocker/aura/cast/death triggers.
  selfAttacksOrBlocks: [
    { eventType: 'creature-attacks', filterCardId: 'sourceCard' },
    { eventType: 'creature-blocks', filterCardId: 'sourceCard' },
  ],
  oneOrMoreDragonsYouControlAttack: { eventType: 'attackers-declared', filterEventController: 'controller', filterP64dAttackerSubtypeBatch: 'Dragon' },
  oneOrMoreSphinxesYouControlAttack: { eventType: 'attackers-declared', filterEventController: 'controller', filterP64dAttackerSubtypeBatch: 'Sphinx' },
  oneOrMoreBirdsYouControlAttack: { eventType: 'attackers-declared', filterEventController: 'controller', filterP64dAttackerSubtypeBatch: 'Bird' },
  selfAndAnotherAttackDifferentPlayers: { eventType: 'attackers-declared', filterP64dSelfAndAnotherDifferentPlayers: true },
  opponentAttacksAnotherOpponent: { eventType: 'attackers-declared-one-target', filterEventController: 'opponent', filterAttackingPlayerOnly: true, filterP64dDefendingAnotherOpponent: true },
  playerAttacksOpponentWithMoreLife: { eventType: 'attackers-declared-one-target', filterAttackingPlayerOnly: true, filterP64dDefendingYourOpponentMoreLife: true },
  selfCombatDamagesPlayerWhoAttackedYouLastTurn: { eventType: 'damage-dealt', filterSourceCardId: 'sourceCard', filterPlayerDamage: true, filterCombatDamage: true, filterP64dDamagedPlayerAttackedYouLastTurn: true },
  creaturesAttackOpponentOrTheirPlaneswalker: { eventType: 'attackers-declared-one-target', filterP64dAttackingYourOpponentOrPw: true },
  anotherCreatureDiesAttackingOrBlockingAlone: { eventType: 'creature-died', excludeSourceCard: true, filterP64dDyingAlone: true },
  creatureYouControlAttacksPlayerAlone: { eventType: 'creature-attacks', filterEventController: 'controller', filterP64dAttacksPlayerAlone: true },
  creatureAttackingOpponentBecomesBlockedByTwoOrMore: { eventType: 'creature-becomes-blocked', filterP64dAttackingYourOpponentMinBlockers: 2 },
  opponentCastsSingleTargetSpell: { eventType: 'spell-cast', filterEventController: 'opponent', filterP64dSingleTargetSpell: true },
  enchantedCreatureDies: { eventType: 'creature-died', filterP64dEnchantedCreatureDies: true },
  nontokenCreatureYouControlEntersDuringCombat: { eventType: 'permanent-entered', filterSeatId: 'controller', filterP64dNontokenCreatureDuringCombat: true },
  chosenColorCreatureDealsDamageToYouOrWhiteCreature: { eventType: 'damage-dealt', filterDamageSourceCreature: true, filterP64dChosenColorToYouOrWhiteCreature: true },
  oneOrMoreDragonsAttackOpponent: { eventType: 'attackers-declared-one-target', filterEventController: 'controller', filterAttackingPlayerOnly: true, filterP64dOneTargetSubtype: 'Dragon' },
  forcedAttackerDealsCombatDamageToOpponent: { eventType: 'damage-dealt', filterDamageSourceCreature: true, filterPlayerDamage: true, filterEventTargetSeat: 'opponent', filterCombatDamage: true, filterP64dForcedAttacker: true },
  selfBlocksCreature: { eventType: 'creature-blocks', filterCardId: 'sourceCard' },
  playerAttacksYouWhileAnotherOpponentUnattacked: { eventType: 'attackers-declared-one-target', filterEventController: 'opponent', filterAttackingPlayerOnly: true, filterP64dDefendingYouAnotherOppUnattacked: true },
  youCastSpellMv5OrGreater: { eventType: 'spell-cast', filterEventController: 'controller', filterP64dSpellMinMv: 5 },
  creaturesYouControlDealCombatDamageToPlayerBatch: { eventType: 'damage-dealt', filterDamageSourceCreature: true, filterDamageSourceController: 'controller', filterPlayerDamage: true, filterCombatDamage: true, oncePerBatch: true },
  selfOrAnotherNonlandPermanentYouControlDies: [
    { eventType: 'creature-died', filterEventController: 'controller', filterP64dNonlandPermanent: true },
    { eventType: 'permanent-destroyed', filterEventController: 'controller', filterP64dNonlandPermanent: true },
    { eventType: 'permanent-sacrificed', filterEventController: 'controller', filterP64dNonlandPermanent: true },
    { eventType: 'permanent-left-battlefield', filterEventController: 'controller', filterP64dNonlandPermanent: true, filterDestinationGraveyard: true },
    { eventType: 'aura-put-into-graveyard', filterEventController: 'controller', filterP64dNonlandPermanent: true },
  ],
  youCastSpellTargetingCreatureYouControl: { eventType: 'spell-cast', filterEventController: 'controller', filterP64dSpellTargetsCreatureYouControl: true },
  // TH4: "whenever a creature [you control] blocks".
  creatureBlocks: { eventType: 'creature-blocks' },
  creatureYouControlBlocks: { eventType: 'creature-blocks', filterEventController: 'controller' },
  selfBecomesBlocked: { eventType: 'creature-becomes-blocked', filterCardId: 'sourceCard' },
  // "Whenever enchanted / equipped creature attacks" (GT1).
  attachedCreatureAttacks: { eventType: 'creature-attacks', filterCardId: 'attachedCreature' },
  // TF1: "Whenever enchanted creature becomes tapped / blocks / becomes blocked".
  attachedCreatureBecomesTapped: { eventType: 'permanent-became-tapped', filterCardId: 'attachedCreature' },
  attachedCreatureBlocks: { eventType: 'creature-blocks', filterCardId: 'attachedCreature' },
  attachedCreatureBecomesBlocked: { eventType: 'creature-becomes-blocked', filterCardId: 'attachedCreature' },
  // A4E: "Whenever enchanted creature attacks and isn't blocked" (Cloak of Confusion).
  attachedCreatureUnblocked: { eventType: 'attacker-unblocked', filterCardId: 'attachedCreature' },
  // A4E: "Whenever an Aura becomes attached to this creature" (Bramble Elemental).
  auraAttachedToSelf: { eventType: 'permanent-became-attached', filterTargetIsSource: true, filterAttachedCardSubtype: 'Aura' },
  // A5D: "Whenever an Aura you control becomes attached to a creature you control" (Siona, Captain of the Pyleas).
  auraYouControlAttachedToCreatureYouControl: { eventType: 'permanent-became-attached',
    filterBattlefieldCard: { subtype: 'Aura', controller: 'you' },
    filterTargetBattlefieldCard: { types: ['Creature'], controller: 'you' } },
  // A5E: creature keyword events (exploit, connive, evolve, enlist).
  creatureYouControlExploits: { eventType: 'creature-exploited', filterEventController: 'controller' },
  creatureYouControlExploitsNontoken: { eventType: 'creature-exploited', filterEventController: 'controller', requiresExploitedNontoken: true },
  creatureYouControlConnives: { eventType: 'creature-connived', filterEventController: 'controller' },
  selfEvolves: { eventType: 'creature-evolved', filterCardId: 'sourceCard' },
  selfEnlists: { eventType: 'creature-enlisted', filterCardId: 'sourceCard' },
  selfUnblocked: { eventType: 'attacker-unblocked', filterCardId: 'sourceCard' },
  selfAttacksUnblocked: { eventType: 'attacker-unblocked', filterCardId: 'sourceCard' },
  // P6.3F: Clash, ETB-trigger counter (Strict Proctor), Eternalize/Embalm activation (Vizier),
  // Prince of Thralls, Guardian Project, Volo, Feather, Construct a Cosmic Cube.
  youWinClash: { eventType: 'clashed', filterSeatId: 'controller', filterClashWon: true },
  youClash: { eventType: 'clashed', filterSeatId: 'controller' },
  etbTriggeredAbilityQueued: { eventType: 'etb-trigger-queued' },
  youActivateEternalizeOrEmbalm: { eventType: 'keyword-ability-activated', filterSeatId: 'controller', filterKeywords: ['Eternalize', 'Embalm'] },
  opponentPermanentPutIntoGraveyard: ['creature-died', 'permanent-destroyed', 'permanent-sacrificed', 'permanent-left-battlefield']
    .map((eventType) => ({ eventType, filterOpponentPermanentToGraveyard: true })),
  nontokenCreatureYouControlEntersUniqueName: { eventType: 'permanent-entered', filterSeatId: 'controller', filterNontokenCreatureUniqueName: true },
  youCastCreatureSpellNoSharedType: { eventType: 'spell-cast', filterEventController: 'controller', filterCreatureSpellNoSharedType: true },
  youCastInstantOrSorceryTargetingYourCreature: { eventType: 'spell-cast', filterEventController: 'controller', filterInstantOrSorceryTargetingControllerCreature: true },
  seventhPlanCounterPutOnSelf: { eventType: 'counter-added', filterCardId: 'sourceCard', filterReachesPlanCount: 7 },
  selfAttacksAlone: { eventType: 'creature-attacks-alone', filterCardId: 'sourceCard' },
  dragonYouControlAttacks: { eventType: 'creature-attacks', filterEventController: 'controller',
    filterEventCardSubtypes: ['Dragon'] },
  samuraiOrWarriorYouControlAttacksAlone: { eventType: 'creature-attacks-alone', filterEventController: 'controller',
    filterEventCardSubtypes: ['Samurai', 'Warrior'] },
  // The discarding player is the event's seat.
  youDiscardCard: { eventType: 'card-discarded', filterEventController: 'controller' },
  selfBecomesTapped: { eventType: 'permanent-became-tapped', filterCardId: 'sourceCard' },
  // TF4: "Whenever a creature an opponent controls becomes tapped": the tapped
  // permanent's controller is the event's seat.
  opponentCreatureBecomesTapped: { eventType: 'permanent-became-tapped', filterEventController: 'opponent',
    filterEventCardType: 'Creature' },
  // TT6: "Whenever a creature an opponent controls becomes tapped, if it isn't
  // being declared as an attacker" (not the tap of an attack declaration).
  opponentCreatureBecomesTappedNotAttacking: { eventType: 'permanent-became-tapped', filterEventController: 'opponent',
    filterEventCardType: 'Creature', filterNotDeclaredAsAttacker: true },
  // A14: "Whenever you tap an untapped creature an opponent controls" (an effect you control tapped it).
  youTapOpponentCreature: { eventType: 'permanent-became-tapped', filterEventController: 'opponent',
    filterEventCardType: 'Creature', filterTappedByController: true },
  selfBecomesUntapped: { eventType: 'permanent-became-untapped', filterCardId: 'sourceCard' },
  // "When this becomes monstrous" (M1).
  // R45: "When this Class becomes level N" (716.2).
  selfBecomesClassLevel: { eventType: 'class-level-gained', filterCardId: 'sourceCard' },
  selfBecomesMonstrous: { eventType: 'permanent-became-monstrous', filterCardId: 'sourceCard' },
  // TD1: "when this creature transforms into <its other face>" (its new face's trigger).
  // MU1: "whenever this creature / a creature you control mutates".
  selfMutates: { eventType: 'creature-mutated', filterCardId: 'sourceCard' },
  creatureYouControlMutates: { eventType: 'creature-mutated', filterEventController: 'controller' },
  selfTransforms: { eventType: 'permanent-transformed', filterCardId: 'sourceCard' },
  attachedCreatureTransforms: { eventType: 'permanent-transformed', filterCardId: 'attachedCreature' },
  // CW7: "When this creature is turned face up" (708.8).
  selfTurnedFaceUp: { eventType: 'permanent-turned-face-up', filterCardId: 'sourceCard' },
  youManifestDread: { eventType: 'manifest-dread', filterEventController: 'controller' },
  // TF5: "Whenever a permanent is turned face up".
  anyPermanentTurnedFaceUp: { eventType: 'permanent-turned-face-up' },
  // TT2: "whenever a permanent you control is turned face up"; "whenever this
  // creature crews a Vehicle" (this creature among those that crewed it).
  permanentYouControlTurnedFaceUp: { eventType: 'permanent-turned-face-up', filterEventController: 'controller' },
  selfCrewsVehicle: { eventType: 'vehicle-crewed', filterCrewIncludesSource: true },
  // O22: "whenever this creature saddles a Mount" (this creature among those that saddled it).
  selfSaddlesMount: { eventType: 'saddle-resolved', filterSaddleIncludesSource: true },
  // V9A: "whenever this Mount becomes saddled": the first time each turn it is saddled (the `mount-saddled` event).
  selfBecomesSaddled: { eventType: 'mount-saddled', filterCardId: 'sourceCard' },
  // TT5: "whenever you proliferate" (701.27; the player who proliferated).
  youProliferate: { eventType: 'proliferate-resolved', filterEventController: 'controller' },
  // TR2: "Whenever a player (you, an opponent) taps a land for mana": the land's
  // mana ability with a tap cost produced mana (one event for each activation).
  anyPlayerTapsLandForMana: { eventType: 'mana-produced', filterEventCardType: 'Land', requiresPermanentTappedForMana: true },
  youTapLandForMana: { eventType: 'mana-produced', filterEventCardType: 'Land', requiresPermanentTappedForMana: true,
    filterEventController: 'controller' },
  opponentTapsLandForMana: { eventType: 'mana-produced', filterEventCardType: 'Land', requiresPermanentTappedForMana: true,
    filterEventController: 'opponent' },
  youDeclareAttackers: { eventType: 'attackers-declared', filterEventController: 'controller' },
  opponentDeclaresAttackers: { eventType: 'attackers-declared', filterEventController: 'opponent' },
  anyPlayerDeclaresAttackers: { eventType: 'attackers-declared' },
  // TF6: "Whenever one or more creatures attack you": the attacks on the
  // trigger's controller (one event for each attacking player).
  creaturesAttackYou: { eventType: 'attackers-declared-one-target', filterEventController: 'opponent',
    filterEventTargetSeat: 'controller' },
  yourUpkeep: { eventType: 'upkeep-begins', filterCardId: 'sourceCard' },
  // EK2: a state trigger (603.8), checked with each batch of triggers.
  stateCondition: { eventType: 'state-check' },
  // "At the beginning of each (each opponent's) upkeep": one event per upkeep,
  // whose seat is the active player ("that player"; UK1).
  eachUpkeep: { eventType: 'turn-upkeep-begins' },
  // B23: "whenever an opponent gains control of a permanent from you", "when you gain control of this from another player": any control
  // change (the event's player is the new controller; `eventPreviousController` the old one).
  // 'temporary-control-changed': control until end of turn gained, or ending at cleanup.
  permanentControlChanged: ['permanent-control-changed', 'temporary-control-changed'].map((eventType) => ({ eventType })),
  selfControlChanged: ['permanent-control-changed', 'temporary-control-changed'].map((eventType) => ({ eventType, filterCardId: 'sourceCard' })),
  // P6.3B: "Whenever you pay life" (Font of Agonies), "When a [subtype] is championed with this" (Mistbind Clique),
  // "Whenever the final chapter ability of a Saga you control resolves" (Narci, Fable Singer).
  youPayLife: { eventType: 'life-paid', filterSeatId: 'controller' },
  creatureChampionedWithSelf: { eventType: 'card-championed', filterCardId: 'sourceCard' },
  sagaFinalChapterResolves: { eventType: 'saga-final-chapter-resolved', filterSeatId: 'controller' },
  opponentUpkeep: { eventType: 'turn-upkeep-begins', filterEventController: 'opponent' },
  // One event per end step and per beginning of combat, for the active player.
  yourEndStep: { eventType: 'turn-end-step-begins', filterSeatId: 'controller' },
  eachEndStep: { eventType: 'turn-end-step-begins' },
  yourBeginCombat: { eventType: 'beginning-of-combat', filterSeatId: 'controller' },
  // A1B: "At end of combat" on a creature that was in the combat (the per-creature `end-of-combat-begins` report).
  selfEndOfCombat: { eventType: 'end-of-combat-begins', filterCardId: 'sourceCard' },
  // V9A: "At end of combat" for a permanent that isn't in the combat: the one step event (603.7), once per end of combat step.
  eachEndOfCombat: { eventType: 'end-of-combat-step' },
  // Precombat main phase and draw step: one event each, for the active player.
  yourPrecombatMain: { eventType: 'first-main-phase-begins', filterSeatId: 'controller' },
  eachPrecombatMain: { eventType: 'first-main-phase-begins' },
  // PH1: your second main phase; each opponent's end step; the upkeep and end
  // step of the player who controls the creature this Aura enchants.
  yourPostcombatMain: { eventType: 'second-main-phase-begins', filterSeatId: 'controller' },
  // B29: "at the beginning of each postcombat main phase" (every player's).
  eachPostcombatMain: { eventType: 'second-main-phase-begins' },
  opponentEndStep: { eventType: 'turn-end-step-begins', filterEventController: 'opponent' },
  enchantedControllerUpkeep: { eventType: 'turn-upkeep-begins', filterAttachedController: true },
  enchantedControllerEndStep: { eventType: 'turn-end-step-begins', filterAttachedController: true },
  enchantedControllerBeginCombat: { eventType: 'beginning-of-combat', filterAttachedController: true },
  // A4E: "At the beginning of the draw step of enchanted creature's controller" (Righteous Authority).
  enchantedControllerDrawStep: { eventType: 'draw-step-begins', filterAttachedController: true },
  yourDrawStep: { eventType: 'draw-step-begins', filterSeatId: 'controller' },
  eachDrawStep: { eventType: 'draw-step-begins' },
  youDrawCard: { eventType: 'card-drawn', filterEventController: 'controller' },
  opponentDrawsCard: { eventType: 'card-drawn', filterEventController: 'opponent' },
  // TV6: "whenever an opponent draws a card except the first one they draw in each of their draw steps".
  opponentDrawsCardExceptFirstInDrawStep: { eventType: 'card-drawn', filterEventController: 'opponent',
    requiresNotFirstDrawStepDraw: true },
  // A8B: "whenever you draw your first card during each of your draw steps" (Wiretapping).
  youDrawFirstCardInDrawStep: { eventType: 'card-drawn', filterEventController: 'controller',
    requiresFirstDrawStepDraw: true },
  // A8B: "whenever an opponent shuffles their library" (Psychic Surgery).
  opponentShufflesLibrary: { eventType: 'library-shuffled', filterEventController: 'opponent' },
  // A8C: "whenever a spell or ability an opponent controls causes a land to be put into your graveyard from the battlefield" (Sacred Ground).
  opponentCausesLandPutIntoYourGraveyardFromBattlefield: ['permanent-destroyed', 'permanent-sacrificed', 'permanent-left-battlefield']
    .map((eventType) => ({ eventType, filterDestination: 'graveyard', requiresOpponentCause: true,
      filterLeavingCard: { types: ['Land'], owner: 'you' } })),
  // TV5: each opponent's draw step and beginning of combat (the event's seat is the active player);
  // copying an instant or sorcery spell (the copy's controller is the event's seat).
  opponentDrawStep: { eventType: 'draw-step-begins', filterEventController: 'opponent' },
  opponentBeginCombat: { eventType: 'beginning-of-combat', filterEventController: 'opponent' },
  youCopyInstantOrSorcery: { eventType: 'spell-copied', filterEventController: 'controller', filterSpellType: 'instant-or-sorcery' },
  youCopySpell: { eventType: 'spell-copied', filterEventController: 'controller' },
  // B17: "Whenever you copy an instant spell" (Kalamax, the Stormsire).
  youCopyInstant: { eventType: 'spell-copied', filterEventController: 'controller', filterSpellType: 'instant' },
  opponentCopiesInstantOrSorcery: { eventType: 'spell-copied', filterEventController: 'opponent',
    filterSpellType: 'instant-or-sorcery' },
  // TV2: "Whenever a player draws a card".
  anyPlayerDrawsCard: { eventType: 'card-drawn' },
  // The controller's second card drawn this turn.
  youDrawSecondCardEachTurn: { eventType: 'card-drawn', requiresSecondCardDrawThisTurn: true },
  // TH4: "whenever you draw your third card each turn".
  youDrawThirdCardEachTurn: { eventType: 'card-drawn', requiresThirdCardDrawThisTurn: true },
  // O22: "whenever you draw your first card each turn" (the event's player is the controller).
  youDrawFirstCardEachTurn: { eventType: 'card-drawn', filterEventController: 'controller', requiresDrawNumberThisTurn: 1 },
  // T4A: "whenever you draw your fifth card each turn" (the event's player is the controller).
  youDrawFifthCardEachTurn: { eventType: 'card-drawn', filterEventController: 'controller', requiresDrawNumberThisTurn: 5 },
  // "When you cycle this card": wherever the card went (702.29c): a graveyard, or exile.
  selfCycled: { eventType: 'card-cycled', filterCardId: 'sourceCard', triggerFromGraveyard: true, triggerFromExile: true },
  anyPlayerCyclesCard: { eventType: 'card-cycled' },
  // KE4: "Whenever you cycle a card": the cycler is the event's seat.
  youCycleCard: { eventType: 'card-cycled', filterEventController: 'controller' },
  opponentDiscardsCard: { eventType: 'card-discarded', filterEventController: 'opponent' },
  // TF6: "When a spell or ability an opponent controls causes you to discard this card".
  selfDiscardedByOpponent: { eventType: 'card-discarded', filterCardId: 'sourceCard', triggerFromGraveyard: true,
    requiresOpponentDiscardCause: true },
  // SB5: "When you discard this card": wherever it went (a graveyard, or exile).
  selfDiscarded: { eventType: 'card-discarded', filterCardId: 'sourceCard', triggerFromGraveyard: true, triggerFromExile: true },
  // SB5: "Whenever an opponent draws their second card each turn".
  opponentDrawsSecondCardEachTurn: { eventType: 'card-drawn', filterEventController: 'opponent', requiresDrawNumberThisTurn: 2 },
  // A8N: "Whenever an opponent draws their first card each turn, if it's not their turn" (Zurzoth, Chaos Rider).
  opponentDrawsFirstCardNotTheirTurn: { eventType: 'card-drawn', filterEventController: 'opponent', requiresDrawNumberThisTurn: 1, filterEventNotActivePlayer: true },
  // B9E: "Whenever a player draws their second card each turn" on their turn (The Council of Four).
  playerDrawsSecondCardOnTheirTurn: { eventType: 'card-drawn', requiresDrawNumberThisTurn: 2, filterEventActivePlayer: true },
  // V14: "Whenever an opponent draws a card, if it isn't that player's turn".
  opponentDrawsCardNotYourTurn: { eventType: 'card-drawn', filterEventController: 'opponent', filterEventNotActivePlayer: true },
  // A copy's controller is the event's seat.
  youCastOrCopyInstantOrSorcery: ['spell-cast', 'spell-copied'].map((eventType) => ({ eventType,
    filterEventController: 'controller', filterSpellType: 'instant-or-sorcery' })),
  youCastMulticoloredSpell: { eventType: 'spell-cast', filterEventController: 'controller',
    filterMulticoloredSpell: true },
  opponentCastsMulticoloredSpell: { eventType: 'spell-cast', filterEventController: 'opponent',
    filterMulticoloredSpell: true },
  youCastColorlessSpell: { eventType: 'spell-cast', filterEventController: 'controller', filterColorlessSpell: true },
  // TF2: "Whenever you cast a kicked spell".
  youCastKickedSpell: { eventType: 'spell-cast', filterEventController: 'controller', filterSpellKicked: true },
  // A4E: "Whenever a player kicks a spell" (Saproling Infestation).
  anyPlayerKicksSpell: { eventType: 'spell-cast', filterSpellKicked: true },
  // A4E: "Whenever you get one or more {E}" (Territorial Gorger).
  youGetEnergy: [
    { eventType: 'counter-added', filterEventController: 'controller', filterCounterType: 'energy' },
    { eventType: 'energy-counters-added', filterEventController: 'controller' },
  ],
  // A4E: "Whenever an opponent searches their library" (Ob Nixilis, Unshackled).
  opponentSearchesLibrary: { eventType: 'library-searched', filterEventController: 'opponent' },
  youCastElfSpell: { eventType: 'spell-cast', filterEventController: 'controller', filterEventSpellSubtype: ['Elf'] },
  // "When you cast this spell" (CT1): the spell triggers from the stack.
  selfCast: { eventType: 'spell-cast', filterCardId: 'sourceCard', triggerFromStack: true },
  // Historic, Aura, Merfolk, instant and artifact spells (TS1).
  youCastHistoricSpell: { eventType: 'spell-cast', filterEventController: 'controller', filterSpellType: 'historic' },
  youCastAuraSpell: { eventType: 'spell-cast', filterEventController: 'controller', filterEventSpellSubtype: ['Aura'] },
  youCastMerfolkSpell: { eventType: 'spell-cast', filterEventController: 'controller', filterEventSpellSubtype: ['Merfolk'] },
  youCastInstantSpell: { eventType: 'spell-cast', filterEventController: 'controller', filterSpellType: 'instant' },
  opponentCastsArtifactSpell: { eventType: 'spell-cast', filterEventController: 'opponent', filterEventCardType: 'Artifact' },
  anyPlayerCastsArtifactSpell: { eventType: 'spell-cast', filterEventCardType: 'Artifact' },
  youCastSpellNotFromHand: { eventType: 'spell-cast', filterEventController: 'controller',
    filterEventSpellNotFromHand: true },
  // Spell-cast triggers by color (filterSpellColor takes the color's name).
  ...Object.fromEntries(['White', 'Blue', 'Black', 'Red', 'Green'].flatMap((color) => [
    [`youCast${color}Spell`, { eventType: 'spell-cast', filterEventController: 'controller',
      filterSpellColor: color.toLocaleLowerCase('en') }],
    [`opponentCasts${color}Spell`, { eventType: 'spell-cast', filterEventController: 'opponent',
      filterSpellColor: color.toLocaleLowerCase('en') }],
    [`anyPlayerCasts${color}Spell`, { eventType: 'spell-cast', filterSpellColor: color.toLocaleLowerCase('en') }],
  ])),
  youCastSpellManaValue4OrMore: { eventType: 'spell-cast', filterEventController: 'controller',
    filterEventManaValueAtLeast: 4 },
  youCastSpellManaValue5OrMore: { eventType: 'spell-cast', filterEventController: 'controller',
    filterEventManaValueAtLeast: 5 },
  dragonYouControlEnters: { eventType: 'permanent-entered', filterSeatId: 'controller',
    filterEventCardSubtypes: ['Dragon'] },
  // The beginning of combat on every player's turn.
  eachBeginCombat: { eventType: 'beginning-of-combat' },
  youGainLife: { eventType: 'life-changed', filterEventController: 'controller', requiresEventLifeGain: true },
  // TC5: "whenever you gain life for the first time each turn (during each of
  // your turns)": your first life gain this turn, however early it was.
  youGainLifeFirstTimeEachTurn: { eventType: 'life-changed', filterEventController: 'controller',
    requiresEventLifeGain: true, requiresFirstThisTurn: true },
  youGainLifeFirstTimeYourTurn: { eventType: 'life-changed', filterEventController: 'controller',
    requiresEventLifeGain: true, requiresFirstThisTurn: true, requiresControllerTurn: true },
  // TH3: "whenever you (an opponent) lose(s) life [for the first time each turn]".
  youLoseLife: { eventType: 'life-changed', filterEventController: 'controller', requiresEventLifeLoss: true },
  youLoseLifeFirstTimeEachTurn: { eventType: 'life-changed', filterEventController: 'controller',
    requiresEventLifeLoss: true, requiresFirstThisTurn: true },
  opponentLosesLife: { eventType: 'life-changed', filterEventController: 'opponent', requiresEventLifeLoss: true },
  // A11J: "Whenever an opponent loses life for the first time during each of their turns".
  opponentLosesLifeFirstTimeTheirTurn: { eventType: 'life-changed', filterEventController: 'opponent', requiresEventLifeLoss: true,
    requiresFirstThisTurn: true, filterEventActivePlayer: true },
  // "Whenever a player loses life during your turn" (Hela, Mistress of Darkness).
  anyPlayerLosesLifeYourTurn: { eventType: 'life-changed', requiresEventLifeLoss: true, requiresControllerTurn: true },
  // TRK (CR 700.17): "Whenever you face a dilemma" (choosing one or more modes for a spell or ability).
  youFaceDilemma: { eventType: 'faced-dilemma', filterEventController: 'controller' },
  youCastCreatureSpell: { eventType: 'spell-cast', filterEventController: 'controller',
    filterEventCardType: 'Creature' },
  youCastEnchantmentSpell: { eventType: 'spell-cast', filterEventController: 'controller',
    filterEventCardType: 'Enchantment' },
  youCastArtifactSpell: { eventType: 'spell-cast', filterEventController: 'controller',
    filterEventCardType: 'Artifact' },
  // CQ6: "whenever you scry / surveil".
  youScry: { eventType: 'scry-completed', filterEventController: 'controller' },
  // B20: "whenever you become the monarch" / "whenever an opponent becomes the monarch" (725), "whenever you complete a
  // dungeon" (309.7), "whenever a creature you control fights" (701.14), "at the beginning of the monarch's end step".
  youBecomeMonarch: { eventType: 'monarch-changed', filterEventController: 'controller' },
  opponentBecomesMonarch: { eventType: 'monarch-changed', filterEventController: 'opponent' },
  youCompleteDungeon: { eventType: 'dungeon-completed', filterEventController: 'controller' },
  creatureYouControlFights: { eventType: 'creature-fought', filterEventController: 'controller' },
  // "Whenever one or more creatures you control fight or become blocked" (once for each batch of either event).
  creaturesYouControlFightOrBecomeBlocked: [
    { eventType: 'creature-fought', filterEventController: 'controller', filterOncePerBatch: true },
    { eventType: 'creature-becomes-blocked', filterEventController: 'controller', filterOncePerBatch: true }],
  monarchEndStep: { eventType: 'turn-end-step-begins', filterEventSeatIsMonarch: true },
  youSurveil: { eventType: 'surveil-completed', filterEventController: 'controller' },
  // B15: "Whenever an opponent scries / surveils" (River Song).
  opponentScry: { eventType: 'scry-completed', filterEventController: 'opponent' },
  opponentSurveil: { eventType: 'surveil-completed', filterEventController: 'opponent' },
  youSurveilFirstTimeEachTurn: { eventType: 'surveil-completed', filterEventController: 'controller',
    requiresFirstThisTurn: true },
  // LR2: "whenever a creature you control explores".
  creatureYouControlExplores: { eventType: 'creature-explored', filterEventController: 'controller' },
  youCastSecondSpellEachTurn: { eventType: 'spell-cast', filterEventController: 'controller',
    filterEventSpellNumberThisTurn: 2 },
  opponentCastsCreatureSpell: { eventType: 'spell-cast', filterEventController: 'opponent',
    filterEventCardType: 'Creature' },
  anyPlayerCastsCreatureSpell: { eventType: 'spell-cast', filterEventCardType: 'Creature' },
  youCastSpiritOrArcaneSpell: { eventType: 'spell-cast', filterEventController: 'controller',
    filterEventSpellSubtype: ['Spirit', 'Arcane'] },
  opponentCastsSpiritOrArcaneSpell: { eventType: 'spell-cast', filterEventController: 'opponent',
    filterEventSpellSubtype: ['Spirit', 'Arcane'] },
  youCastInstantOrSorcery: { eventType: 'spell-cast', filterEventController: 'controller',
    filterSpellType: 'instant-or-sorcery' },
  opponentCastsInstantOrSorcery: { eventType: 'spell-cast', filterEventController: 'opponent',
    filterSpellType: 'instant-or-sorcery' },
  anyPlayerCastsInstantOrSorcery: { eventType: 'spell-cast', filterSpellType: 'instant-or-sorcery' },
  youCastNoncreatureSpell: { eventType: 'spell-cast', filterEventController: 'controller',
    filterSpellType: 'noncreature' },
  opponentCastsNoncreatureSpell: { eventType: 'spell-cast', filterEventController: 'opponent',
    filterSpellType: 'noncreature' },
  anyPlayerCastsNoncreatureSpell: { eventType: 'spell-cast', filterSpellType: 'noncreature' },
  youCastAnySpell: { eventType: 'spell-cast', filterEventController: 'controller' },
  opponentCastsAnySpell: { eventType: 'spell-cast', filterEventController: 'opponent' },
  anyPlayerCastsAnySpell: { eventType: 'spell-cast' },
  // P6.5B triggers
  opponentCastsSpellNoManaSpent: { eventType: 'spell-cast', filterEventController: 'opponent', p65bNoManaSpent: true },
  youActivateArtifactOrCreatureNonManaSacrificing: {
    eventType: 'activated-ability-activated', filterEventController: 'controller',
    requiresNonManaAbility: true, p65bArtifactOrCreatureSacrificed: true,
  },
  opponentGreatestPowerCreatureDies: { eventType: 'creature-died', filterEventController: 'opponent', p65bKravenGreatestPower: true },
  anyPlayerPlaysLandOrCastsSpellMatchingLinkedExileType: [
    { eventType: 'land-played', p65bMatchesLinkedExileCardType: true },
    { eventType: 'spell-cast', p65bMatchesLinkedExileCardType: true },
  ],
  youPlayLandOrCastSpellMatchingLinkedExileType: [
    { eventType: 'land-played', filterEventController: 'controller', p65bMatchesLinkedExileCardType: true },
    { eventType: 'spell-cast', filterEventController: 'controller', p65bMatchesLinkedExileCardType: true },
  ],
  creatureYouControlWithCounterDies: { eventType: 'creature-died', filterEventController: 'controller', p65bDiedHadCounter: true },
  selfOrAnotherLegendaryCreatureYouControlDies: { eventType: 'creature-died', filterEventController: 'controller', p65bSelfOrOtherLegendary: true },
  selfOrAnotherArtifactYouControlPutIntoGraveyardFromBattlefield: [
    { eventType: 'creature-died', filterEventController: 'controller', p65bSelfOrOtherArtifactToGy: true },
    { eventType: 'permanent-destroyed', filterEventController: 'controller', filterDestination: 'graveyard', p65bSelfOrOtherArtifactToGy: true },
    { eventType: 'permanent-sacrificed', filterEventController: 'controller', filterDestination: 'graveyard', p65bSelfOrOtherArtifactToGy: true },
    { eventType: 'permanent-put-into-graveyard', filterEventController: 'controller', p65bSelfOrOtherArtifactToGy: true },
  ],
  creatureYouControlAttacksOrBlocks: [
    { eventType: 'creature-attacks', filterEventController: 'controller' },
    { eventType: 'creature-blocks', filterEventController: 'controller' },
  ],
  // P6.5D triggers
  otherCreatureTargetedByNamedLandAbility: {
    eventType: 'ability-targeted', p65dOtherCreatureTargetedByLabyrinth: true,
  },
  youAttackWithThreeOrMoreFlyers: {
    eventType: 'attackers-declared', filterEventController: 'controller', p65dThreeOrMoreFlyingAttackers: true,
  },
  opponentAttacksWithOneOrMoreCreatures: {
    eventType: 'attackers-declared', filterEventController: 'opponent',
  },
  selfDealsCombatDamageToPlayerOrPlaneswalker: {
    eventType: 'damage-dealt', combatDamage: true, filterSourceCardId: 'sourceCard', p65dDamagedPlayerOrPlaneswalker: true,
  },
  youCastPermanentSpellWithX: {
    eventType: 'spell-cast', filterEventController: 'controller', p65dPermanentSpellWithX: true,
  },
  youCastInstantOrSorceryOrActivateAbilityWithX: [
    { eventType: 'spell-cast', filterEventController: 'controller', p65dInstantOrSorceryWithX: true },
    { eventType: 'activated-ability-activated', filterEventController: 'controller', p65dActivatedAbilityWithX: true },
  ],
  otherPermanentYouControlWithCounterDies: [
    { eventType: 'creature-died', filterEventController: 'controller', p65dOtherPermanentWithCounterToGy: true },
    { eventType: 'permanent-destroyed', filterEventController: 'controller', filterDestination: 'graveyard', p65dOtherPermanentWithCounterToGy: true },
    { eventType: 'permanent-sacrificed', filterEventController: 'controller', filterDestination: 'graveyard', p65dOtherPermanentWithCounterToGy: true },
    { eventType: 'permanent-put-into-graveyard', filterEventController: 'controller', p65dOtherPermanentWithCounterToGy: true },
  ],
  yourAttackingCreatureDies: { eventType: 'creature-died', filterEventController: 'controller', filterWasAttacking: true },
  // P6.5F triggers
  whiteInstantOrSorceryCausesLifeGain: { eventType: 'life-changed', filterEventController: 'controller', p65fWhiteInstantOrSorcery: true },
  otherSourceYouControlDealsExactOneDamage: { eventType: 'damage-dealt', p65fOtherYourSourceExactOne: true },
  firstNoncreatureSpellOfTurnCast: { eventType: 'spell-cast', filterSpellType: 'noncreature', p65fFirstNoncreatureSpellOfTurn: true },
  selfEchoPaid: { eventType: 'echo-paid', filterSelf: true },
  selfBecomesUntappedDuringUntapStep: { eventType: 'permanent-became-untapped', filterSelf: true, p65fDuringYourUntapStep: true },
  oneOrMoreCreaturesBlock: { eventType: 'creatures-blocked-batch' },
  // P6.4E triggers
  yourCommanderPutIntoCommandZone: { eventType: 'commander-put-into-command-zone', filterEventController: 'controller' },
  youForage: { eventType: 'foraged', filterEventController: 'controller' },
  anyOpponentAttacked: { eventType: 'attackers-declared-one-target', p64eOpponentAttacked: true },
  youCastFirstInstantOrSorceryEachTurn: { eventType: 'spell-cast', filterEventController: 'controller', filterSpellType: 'instant-or-sorcery', p64eFirstInstantOrSorceryForSeat: true },
  yourCreatureTargetedByActivatedAbilityOncePerTurn: { eventType: 'ability-targeted', p64eYourCreatureTargetedByActivatedAbility: true, oncePerTurn: true },
  youCastSpellIncrement: { eventType: 'spell-cast', filterEventController: 'controller', p64eIncrementManaGtSourcePt: true },
  anyOpponentLosesGame: { eventType: 'player-lost', filterEventController: 'opponent' },
  youPlayCardFromExile: [
    { eventType: 'spell-cast', filterEventController: 'controller', p64eOriginExile: true },
    { eventType: 'land-played', filterEventController: 'controller', p64eOriginExile: true },
  ],
  desertSacrificedOrPutIntoGraveyardFromHandOrLibrary: [
    { eventType: 'permanent-sacrificed', filterEventController: 'controller', p64eDesertEvent: true },
    { eventType: 'card-put-into-graveyard', filterEventController: 'controller', p64eDesertFromHandOrLibrary: true },
  ],
  youCastSpellTargetingYourCreaturesOrVehicles: { eventType: 'spell-cast', filterEventController: 'controller', p64eTargetsYourCreaturesOrVehicles: true },
  anyCreatureTokensYouControlCombatDamagePlayer: { eventType: 'damage-dealt', filterCombatDamage: true, filterPlayerDamage: true, p64eTokenYouControlSource: true, oncePerBatch: 'damagedPlayer' },
  nontokenCreaturePutIntoYourGraveyardWithPriorThreshold: { eventType: 'creature-died', p64eNontokenIntoYourGyWithPriorThreshold: true },
  // P6.5C triggers
  p65cYouActivateAbilityTargetingCreatureOrPlayer: { eventType: 'ability-targeted', filterEventController: 'controller', p65cActivatedTargetingCreatureOrPlayer: true, oncePerBatch: true },
  p65cPermanentBecomesTargetOfSingleTargetAbility: { eventType: 'ability-targeted', filterTargetCardId: 'sourceCard', p65cSingleTargetOnly: true },
  p65cPermanentTransformsIntoPhyrexian: { eventType: 'permanent-transformed', filterEventController: 'controller', p65cPhyrexianTransform: true },
  p65cAnotherNonlandReturnedToHand: ['permanent-returned', 'creature-returned', 'permanent-returned-to-hand'].map((eventType) => ({
    eventType, filterEventController: 'controller', excludeSourceCard: true, p65cNonlandReturned: true,
  })),
  p65cYouSacrificeNontokenElemental: [
    { eventType: 'permanent-sacrificed', filterEventController: 'controller', p65cNontokenElemental: true },
    { eventType: 'creature-died', filterEventController: 'controller', p65cNontokenElemental: true },
  ],
  youCastSpellTargetingSelf: { eventType: 'spell-targeted', filterCardId: 'sourceCard',
    filterEventController: 'controller', filterWhileCasting: true },
  spellYouControlTargetsSelf: { eventType: 'spell-targeted', filterCardId: 'sourceCard',
    filterEventController: 'controller' },
  anySpellOrAbilityTargetsSelf: [
    { eventType: 'spell-targeted', filterCardId: 'sourceCard' },
    { eventType: 'ability-targeted', filterTargetCardId: 'sourceCard' },
  ],
  youControlSpellOrAbilityTargetsSelf: [
    { eventType: 'spell-targeted', filterCardId: 'sourceCard', filterEventController: 'controller' },
    { eventType: 'ability-targeted', filterTargetCardId: 'sourceCard', filterEventController: 'controller' },
  ],
  opponentControlsSpellOrAbilityTargetsSelf: [
    { eventType: 'spell-targeted', filterCardId: 'sourceCard', filterEventController: 'opponent' },
    { eventType: 'ability-targeted', filterTargetCardId: 'sourceCard', filterEventController: 'opponent' },
  ],
  opponentSpellTargetsSelf: { eventType: 'spell-targeted', filterCardId: 'sourceCard',
    filterEventController: 'opponent' },
  anySpellOrAbilityTargetsAttachedCreature: [
    { eventType: 'spell-targeted', filterTargetCardId: 'attachedCreature' },
    { eventType: 'ability-targeted', filterTargetCardId: 'attachedCreature' },
  ],
  youControlAbilityTargetsAny: { eventType: 'ability-targeted', filterEventController: 'controller' },
  anySpellOrAbilityTargetsAny: [{ eventType: 'spell-targeted' }, { eventType: 'ability-targeted' }],
  selfCombatDamagesPlayer: { eventType: 'damage-dealt', filterSourceCardId: 'sourceCard', filterPlayerDamage: true,
    filterCombatDamage: true },
  selfDamagesPlayer: { eventType: 'damage-dealt', filterSourceCardId: 'sourceCard', filterPlayerDamage: true },
  selfCombatDamagesCreature: { eventType: 'damage-dealt', filterSourceCardId: 'sourceCard',
    filterCreatureDamageTarget: true, filterCombatDamage: true },
  selfDamagesCreature: { eventType: 'damage-dealt', filterSourceCardId: 'sourceCard',
    filterCreatureDamageTarget: true },
  selfCombatDamagesOpponent: { eventType: 'damage-dealt', filterSourceCardId: 'sourceCard',
    filterPlayerDamage: true, filterEventTargetSeat: 'opponent', filterCombatDamage: true },
  selfDamagesOpponent: { eventType: 'damage-dealt', filterSourceCardId: 'sourceCard',
    filterPlayerDamage: true, filterEventTargetSeat: 'opponent' },
  creatureYouControlCombatDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterPlayerDamage: true, filterCombatDamage: true },
  creatureYouControlDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterPlayerDamage: true },
  creatureYouControlCombatDamagesOpponent: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterPlayerDamage: true, filterEventTargetSeat: 'opponent',
    filterCombatDamage: true },
  anyCreatureCombatDamagesOpponent: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterPlayerDamage: true, filterEventTargetSeat: 'opponent', filterCombatDamage: true },
  attachedCreatureCombatDamagesOpponent: { eventType: 'damage-dealt', filterSourceCardId: 'attachedCreature',
    filterPlayerDamage: true, filterEventTargetSeat: 'opponent', filterCombatDamage: true },
  attachedCreatureDamagesOpponent: { eventType: 'damage-dealt', filterSourceCardId: 'attachedCreature',
    filterPlayerDamage: true, filterEventTargetSeat: 'opponent' },
  creatureCombatDamagesController: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterPlayerDamage: true, filterEventTargetSeat: 'controller', filterCombatDamage: true },
  creatureDamagesController: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterPlayerDamage: true, filterEventTargetSeat: 'controller' },
  attachedCreatureCombatDamagesPlayer: { eventType: 'damage-dealt', filterSourceCardId: 'attachedCreature',
    filterPlayerDamage: true, filterCombatDamage: true },
  attachedCreatureDamagesPlayer: { eventType: 'damage-dealt', filterSourceCardId: 'attachedCreature',
    filterPlayerDamage: true },
  attachedCreatureCombatDamagesCreature: { eventType: 'damage-dealt', filterSourceCardId: 'attachedCreature',
    filterCreatureDamageTarget: true, filterCombatDamage: true },
  attachedCreatureDamagesCreature: { eventType: 'damage-dealt', filterSourceCardId: 'attachedCreature',
    filterCreatureDamageTarget: true },
  sliverCombatDamagesPlayer: { eventType: 'damage-dealt', filterSourceSubtype: 'Sliver',
    filterPlayerDamage: true, filterCombatDamage: true },
  sliverCombatDamagesCreature: { eventType: 'damage-dealt', filterSourceSubtype: 'Sliver',
    filterCreatureDamageTarget: true, filterCombatDamage: true },
  goblinCombatDamagesPlayer: { eventType: 'damage-dealt', filterSourceSubtype: 'Goblin',
    filterPlayerDamage: true, filterCombatDamage: true },
  dwarfYouControlCombatDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterSourceSubtype: 'Dwarf', filterPlayerDamage: true,
    filterCombatDamage: true },
  tyranidYouControlCombatDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterSourceSubtype: 'Tyranid', filterPlayerDamage: true,
    filterCombatDamage: true },
  knightYouControlCombatDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterSourceSubtype: 'Knight', filterPlayerDamage: true,
    filterCombatDamage: true },
  vampireYouControlCombatDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterSourceSubtype: 'Vampire', filterPlayerDamage: true,
    filterCombatDamage: true },
  warriorYouControlCombatDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterSourceSubtype: 'Warrior', filterPlayerDamage: true,
    filterCombatDamage: true },
  merfolkYouControlCombatDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterSourceSubtype: 'Merfolk', filterPlayerDamage: true,
    filterCombatDamage: true },
  griffinYouControlCombatDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterSourceSubtype: 'Griffin', filterPlayerDamage: true,
    filterCombatDamage: true },
  dinosaurYouControlCombatDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterSourceSubtype: 'Dinosaur', filterPlayerDamage: true,
    filterCombatDamage: true },
  assassinYouControlCombatDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterSourceSubtype: 'Assassin', filterPlayerDamage: true,
    filterCombatDamage: true },
  artifactCreatureYouControlCombatDamagesPlayer: { eventType: 'damage-dealt', filterDamageSourceCreature: true,
    filterDamageSourceController: 'controller', filterDamageSourceCardType: 'Artifact',
    filterPlayerDamage: true, filterCombatDamage: true },
  selfIsDamaged: { eventType: 'damage-dealt', requiresDamageToSourceCard: true },
  // "Whenever a source deals damage to this creature": once for each source (engine/dealt-damage-batches.mjs).
  sourceDamagesSelf: { eventType: 'damage-dealt', requiresDamageToSourceCard: true, filterOncePerBatch: false },
  creatureYouControlIsDamaged: { eventType: 'damage-dealt', filterCreatureDamageTarget: true,
    filterDamageTargetController: 'controller' },
  opponentCreatureIsDamaged: { eventType: 'damage-dealt', filterCreatureDamageTarget: true,
    filterDamageTargetController: 'opponent' },
  // The entering permanent's controller is the event's seat.
  landfall: { eventType: 'permanent-entered', filterSeatId: 'controller', filterTypeLineIncludes: 'Land' },
  selfOrAnotherAllyEnters: { eventType: 'permanent-entered', filterSeatId: 'controller', filterTypeLineIncludes: 'Ally' },
  anotherCreatureEnters: { eventType: 'permanent-entered', filterSeatId: 'controller', filterTypeLineIncludes: 'Creature',
    filterOtherThanSource: true },
  artifactYouControlEnters: { eventType: 'permanent-entered', filterSeatId: 'controller', filterTypeLineIncludes: 'Artifact' },
  enchantmentYouControlEnters: { eventType: 'permanent-entered', filterSeatId: 'controller',
    filterTypeLineIncludes: 'Enchantment' },
  creatureYouControlEnters: { eventType: 'permanent-entered', filterSeatId: 'controller', filterTypeLineIncludes: 'Creature' },
  anotherArtifactYouControlEnters: { eventType: 'permanent-entered', filterSeatId: 'controller',
    filterTypeLineIncludes: 'Artifact', filterOtherThanSource: true },
  anotherCreatureEntersAnyController: { eventType: 'permanent-entered', filterTypeLineIncludes: 'Creature',
    filterOtherThanSource: true },
  // The dying creature's controller is the event's seat.
  creatureYouControlDies: { eventType: 'creature-died', filterSeatId: 'controller' },
  creatureYouControlDiesOrCommandZone: ['creature-died', 'permanent-put-into-command-zone'].map((eventType) => ({
    eventType,
    filterSeatId: 'controller',
    filterTypeLineIncludes: 'Creature',
  })),
  nontokenCreatureYouControlDies: { eventType: 'creature-died', filterSeatId: 'controller', filterEventNontoken: true },
  anyCreatureDies: { eventType: 'creature-died' },
  anotherCreatureDies: { eventType: 'creature-died', filterExcludeSourceCard: true },
  anotherCreatureYouControlDies: { eventType: 'creature-died', filterSeatId: 'controller', filterExcludeSourceCard: true },
  creatureOpponentControlsDies: { eventType: 'creature-died', filterEventController: 'opponent' },
})
// "Whenever <a source> deals damage to <a recipient>" (T2): the damage filters.
// TF1: the creature this Aura or Equipment is attached to, as the damage's
// source or recipient (the attachedCreature event filters).
function damageTriggerFilters(damage) {
  const { sourceIsAttached, recipientIsAttached, ...conditions } = damage.conditions ?? {}
  return { ...(damage.combat ? { filterCombatDamage: true } : {}),
    ...(damage.oncePerBatch !== undefined ? { filterOncePerBatch: damage.oncePerBatch } : {}),
    ...(sourceIsAttached ? { filterSourceCardId: 'attachedCreature' } : {}),
    ...(recipientIsAttached ? { filterTargetCardId: 'attachedCreature' } : {}),
    filterDamageConditions: structuredClone(conditions) }
}

// A targeted trigger names the trigger-target kind that trigger queuing asks
// for; the declared requirements narrow the candidates.
export function triggerTargetKind(target) {
  // B25: a spell or a permanent (engine/b25-targeting-modal.mjs).
  if (target.orSpell) return 'spellOrPermanent'
  // TQ3: a spell or ability on the stack.
  if (target.stackObjectId) return 'stackObject'
  if (target.cardId && target.seatId) return 'anyDamageTarget'
  if (target.seatId) return 'player'
  if (target.zone === 'graveyard') return target.requireCreature ? 'graveyardCreature' : 'graveyardCard'
  if (target.requireLand) return 'land'
  if (target.requirePermanent) return 'permanent'
  return 'creature'
}

// An "if" condition (603.4) is checked when the trigger fires
// (`interveningIf`, card-rules) and again when it resolves (an engine `if`
// around each program). A `triggerCondition` is checked only when it fires.
// Trigger families (server/engine/trigger-families/) compile their own data
// field; the other triggers are entries of TRIGGER_EVENTS.
export function triggeredAbility(ability) {
  const family = triggerFamily(ability.trigger)
  const triggers = family ? family.events(ability[family.field])
    // GY4/SU1: per-permanent upkeep events are for permanents; from a graveyard or exile,
    // "your upkeep" is the turn's upkeep event of the card's owner.
    : (ability.zone === 'graveyard' || ability.zone === 'exile') && ability.trigger === 'yourUpkeep'
      ? { eventType: 'turn-upkeep-begins', filterSeatId: 'controller' }
      : TRIGGER_EVENTS[ability.trigger]
  return (Array.isArray(triggers) ? triggers : [triggers]).map((trigger) => {
    const guarded = (effect) => {
      const instructions = structuredClone(effect)
      if (ability.condition) {
        for (const instruction of instructions) {
          instruction.program = [{ do: 'if', condition: structuredClone(ability.condition), then: instruction.program }]
        }
      }
      return instructions
    }
    const instructions = guarded(ability.effect)
    return { ...trigger,
      ...(ability.eventCondition ? { filterEventCondition: structuredClone(ability.eventCondition) } : {}),
      // GY4: only while the card is in a graveyard.
      ...(ability.zone === 'graveyard' ? { triggerFromGraveyard: true, requiresSourceInGraveyard: true } : {}),
      // SU1: only while the card is in exile.
      ...(ability.zone === 'exile' ? { triggerFromExile: true, requiresSourceInExile: true } : {}),
      // B28: only while the card is in the command zone, or (eminence) in the command zone or on the battlefield.
      ...(ability.zone === 'command' ? { triggerFromCommand: true, requiresSourceInCommandZone: true } : {}),
      ...(ability.zone === 'commandOrBattlefield' ? { triggerFromCommand: true } : {}),
      ...(ability.damage ? damageTriggerFilters(ability.damage) : {}),
      // "Choose one —": the modes, chosen as the ability goes on the stack.
      // B5: "choose one or more" (engine/trigger-mode-combinations.mjs).
      ...(ability.modes && multipleModeCount(ability.modeCount) ? { modes: triggerModeCombinations(ability.modeCount,
        ability.modes.map((mode) => ({ label: mode.label, instructions: guarded(mode.effect),
          ...(mode.targets?.length === 1 ? { targetKind: triggerTargetKind(mode.targets[0]) } : {}) }))) }
      : ability.modes ? { modes: [...ability.modes.map((mode) => ({ label: mode.label,
        ...(mode.targets?.length === 1 ? { targetKind: triggerTargetKind(mode.targets[0]) } : {}),
        instructions: guarded(mode.effect) })),
      // A3D: "choose up to one": choosing no mode is a mode that does nothing.
      ...(ability.modeCount ? [{ label: 'Choose no mode', instructions: [] }] : [])] } : {}),
      // EK1: "choose one that hasn't been chosen [this turn]".
      ...(ability.modesNotChosen ? { modesNotChosen: ability.modesNotChosen } : {}),
      // B25: "choose one at random" (engine/b25-targeting-modal.mjs).
      ...(ability.modesAtRandom ? { modesAtRandom: structuredClone(ability.modesAtRandom) } : {}),
      ...(ability.condition ?? ability.triggerCondition
        ? { interveningIf: structuredClone(ability.condition ?? ability.triggerCondition) } : {}),
      ...(ability.oncePerTurn === true ? { oncePerTurn: true } : {}),
      ...(ability.onlyOncePerObject === true ? { onlyOncePerObject: true } : {}),
      ...(Number.isSafeInteger(ability.maxPerTurn) && ability.maxPerTurn >= 2 ? { maxPerTurn: ability.maxPerTurn } : {}),
      // NK1: the trigger is the card's ward ("Ward—Pay 2 life").
      ...(ability.ward === true ? { wardTrigger: true } : {}),
      ...(ability.cumulativeUpkeep === true ? { cumulativeUpkeepTrigger: true } : {}),
      ...(ability.grantedToAttached === true ? { grantedToAttachedCreature: true } : {}),
      // B25: one counted target group (`targetGroup`) is asked as a target group (engine/target-groups.mjs), not as a target kind.
      ...(ability.targets?.length === 1 && ability.targets[0].targetGroup !== true ? { targetKind: triggerTargetKind(ability.targets[0]) } : {}),
      // TQ4: two targets, chosen one after the other.
      ...(ability.targets?.length === 2 && pairedTargetDeclarations(ability.targets) ? { targetKind: 'pairedTargets' } : {}),
      instructions }
  })
}
