// Static-ability continuous-effect compiler extracted from compile.mjs.
import { activatedAbility, triggeredAbility } from '../engine/ability-builders.mjs'

// A static ability as card-rule continuous effects (rules-characteristics):
// one power/toughness effect, one effect per keyword, or an attack restriction.
const STATIC_SELECTORS = Object.freeze({ self: 'sourcePermanent', attached: 'attachedCreature' })
export function continuousEffects(ability) {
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
