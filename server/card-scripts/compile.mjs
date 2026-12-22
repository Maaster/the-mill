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
import { toReplacementEffects } from '../engine/abilities.mjs'
import { activatedAbility, triggeredAbility } from '../engine/ability-builders.mjs'
export { activatedAbility, triggeredAbility }
import {
  FACE_STATIC_RULE_FLAGS,
  IMPORTED_KEYWORD_ABILITIES,
  RULE_KINDS,
  STATIC_BOOLEAN_RULE_FLAGS,
} from './generated/rule-flag-tables.mjs'
export { FACE_STATIC_RULE_FLAGS }
import {
  isLandBackDefinition,
  isSpellFaceDefinition,
  isSplitDefinition,
  isTransformDefinition,
  permanentSpellFromFace,
  spellFacesOfDefinition,
  spellFromAbility,
  spellOfDefinition,
} from './compile-spells-and-faces.mjs'
export {
  isLandBackDefinition,
  isSpellFaceDefinition,
  isSplitDefinition,
  isTransformDefinition,
  permanentSpellFromFace,
  spellFacesOfDefinition,
  spellFromAbility,
  spellOfDefinition,
}
import { continuousEffects } from './compile-continuous-effects.mjs'

// TF2A: the same for a definition in the imported form (an authored two-faced card's; generated/merge.mjs).
export function backFaceOfDefinition(definition) {
  if (!isTransformDefinition(definition)) return null
  return { abilities: permanentFaceAbilities(definition.faces[1]), spell: permanentSpellFromFace(definition.faces[1]) }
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
