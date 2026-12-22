// Validation boundary for card-script definitions (authored faces, spells,
// and tokens). Spell programs use the same validated effectProgram instructions.
//
// A face holds abilities of three kinds:
// - `spell` (an instant or sorcery): manaCost, keyword costs and flags,
//   catalogKeywords, targets, effect — or, for a modal spell ("choose one"),
//   modes [{ label, targets?, effect }] and an empty effect;
// - `activated` (a permanent's ability): cost { manaCost?, tap?, life?, energy?,
//   sacrificeSelf? } or { loyalty } (a planeswalker's [+N]/[-N]/[0]),
//   an optional supported additionalPermanentCost (sacrifice one permanent,
//   or tap one creature), sorcerySpeed?, targets?,
//   effect — or, for a mana
//   ability, mana { colors, amount } instead of an effect;
// - `triggered` (a permanent's ability): trigger (selfEnters, selfDies, selfPutIntoGraveyard,
//   selfAttacks, youControlCreatureAttacks, youControlCreatureAttacksAlone,
//   selfBecomesBlocked, selfBecomesTapped, youDeclareAttackers, opponentDeclaresAttackers,
//   anyPlayerDeclaresAttackers, yourUpkeep, yourEndStep, eachEndStep, yourBeginCombat,
//   selfCombatDamagesPlayer, selfDamagesPlayer, selfCombatDamagesCreature,
//   selfDamagesCreature, creatureCombatDamagesController,
//   creatureDamagesController, attachedCreatureCombatDamagesPlayer,
//   attachedCreatureDamagesPlayer, attachedCreatureCombatDamagesCreature,
//   attachedCreatureDamagesCreature, selfCombatDamagesOpponent,
//   selfDamagesOpponent, creatureYouControlCombatDamagesOpponent,
//   attachedCreatureCombatDamagesOpponent, attachedCreatureDamagesOpponent,
//   subtype-filtered combat-damage triggers,
//   youCastInstantOrSorcery, opponentCastsInstantOrSorcery,
//   anyPlayerCastsInstantOrSorcery, youGainLife, youCastNoncreatureSpell,
//   opponentCastsNoncreatureSpell, anyPlayerCastsNoncreatureSpell, landfall,
//   selfOrAnotherAllyEnters, anotherCreatureEnters),
//   condition? (an "if" engine condition),
//   targets?, effect;
// - `static` (a permanent's continuous ability): affected (a selector),
//   subtype?, color? (a color letter), condition? (an engine condition the
//   effect applies under), power?, toughness?, keywords?, mustAttack?,
//   cantAttack?, doesNotUntap? (doesn't untap during its controller's untap
//   step), or a supported spellCostReduction.
// - `equip` (Equipment): cost { manaCost } of its Equip ability.
// - `powerUp` (a permanent's Power-up ability, PN3): cost { manaCost }, effect.
// A permanent face also has `permanentSpell` { permanentType, manaCost,
// enchant? ('creature', 'creatureYouControl', 'land', or SN5's 'artifact' and
// 'artifactOrCreature' for an Aura) } and
// may list `catalogKeywords` the engine reads from the card's catalog data.

import { OBJECT_FILTER } from './filters.mjs'
import { CONDITION } from './quantities.mjs'
import { validReplacementAbility } from './abilities.mjs'
import { modesAtRandomError } from './modal-and-spell-targets.mjs'
import { faceError, spellError } from './validator/spell-and-cost-validator.mjs'
import { effectError, modesError, targetsError, triggeredError } from './validator/trigger-and-target-validator.mjs'
import { activatedError, equipError, ninjutsuError, powerUpError } from './validator/activated-validator.mjs'
import { staticError } from './validator/static-validator.mjs'

const PROFILE = /^[a-f0-9]{64}$/

// SF2: the triggered abilities an instant or sorcery card may have: "when you
// cycle this card" and "when you discard this card" (from the graveyard), "when you cast this spell" (from the
// stack), and a trigger that works only while the card is in a graveyard.
const SPELL_FACE_TRIGGERS = new Set(['selfCycled', 'selfCast', 'selfCastFromHand', 'selfDiscarded', 'selfDiscardedByOpponent'])
function isSpellFaceTrigger(ability) {
  return SPELL_FACE_TRIGGERS.has(ability.trigger) || ability.zone === 'graveyard' || ability.zone === 'exile'
}

function chapterError(path, ability) {
  if (!Object.keys(ability).every((key) => ['kind', 'chapters', 'effect', 'targets', 'modes', 'modesAtRandom'].includes(key))
    || !Array.isArray(ability.chapters) || ability.chapters.length < 1 || ability.chapters.length > 7
    || !ability.chapters.every((chapter) => Number.isSafeInteger(chapter) && chapter >= 1 && chapter <= 7)
    || new Set(ability.chapters).size !== ability.chapters.length) {
    return `${path}: invalid chapter ability`
  }
  const atRandom = modesAtRandomError(ability, (condition) => CONDITION.check(condition, `${path}.modesAtRandom.unless`))
  return atRandom ? `${path}.modesAtRandom: ${atRandom}` : null
}

export function validateCardScriptDefinition(definition) {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) return 'definition: expected an object'
  if (typeof definition.name !== 'string' || !definition.name.trim()) return 'definition.name: expected a display name'
  if (typeof definition.oracleText !== 'string') return 'definition.oracleText: expected catalog Oracle text'
  if (typeof definition.profile !== 'string' || !PROFILE.test(definition.profile)) return 'definition.profile: expected a SHA-256 profile'
  if (!Array.isArray(definition.faces) || definition.faces.length < 1 || definition.faces.length > 20) return 'definition.faces: expected 1-20 faces'
  for (const [faceIndex, face] of definition.faces.entries()) {
    if (!face || typeof face.name !== 'string' || typeof face.oracleText !== 'string'
      || typeof face.typeLine !== 'string' || typeof face.manaCost !== 'string'
      || !Array.isArray(face.abilities)) return `definition.faces[${faceIndex}]: invalid face`
    const facePath = `definition.faces[${faceIndex}]`
    const faceProblem = faceError(facePath, face)
    if (faceProblem) return faceProblem
    for (const [abilityIndex, ability] of face.abilities.entries()) {
      const path = `${facePath}.abilities[${abilityIndex}]`
      if (!ability || typeof ability !== 'object') return `${path}: expected an ability`
      // TF2D: the land on the back of a two-faced card is a permanent face without a spell.
      // B2: so is the land on the front of a transforming card (Westvale Abbey).
      const landBack = definition.faces.length === 2 && !face.permanentSpell && /\bLand\b/.test(face.typeLine)
        && (faceIndex === 1 || Boolean(definition.faces[1].permanentSpell) || /\bLand\b/.test(definition.faces[1].typeLine))
        // TF3 (round 29): a Room's door (709.5) is a permanent face whose spell is the producers' door spell.
        || (definition.faces.length === 2 && !face.permanentSpell && /\bRoom\b/.test(face.typeLine)
          && definition.faces.every((door) => /\bRoom\b/.test(door.typeLine)) && !face.abilities.some((item) => item?.kind === 'spell'))
        // #401: Planechase Plane & Phenomenon cards (CR 311, CR 312) have abilities in the command zone without a spell.
        || (!face.permanentSpell && /\b(?:Plane|Phenomenon)\b/i.test(face.typeLine) && !/\bPlaneswalker\b/i.test(face.typeLine))
      const kindProblem = ability.kind === 'spell' ? spellError(path, ability)
        : ability.kind === 'activated' && (face.permanentSpell || landBack) ? activatedError(path, ability)
          // S1E, S3C: an instant's or sorcery's ability that works from its hand or graveyard (Reinforce, "return this card from your graveyard").
          : ability.kind === 'activated' && ['hand', 'graveyard'].includes(ability.activationZone) && face.abilities.some((item) => item?.kind === 'spell')
            ? activatedError(path, ability)
          : ability.kind === 'triggered' && (face.permanentSpell || landBack) ? triggeredError(path, ability)
            // SF2: an instant's or sorcery's trigger that works off the battlefield.
            : ability.kind === 'triggered' && isSpellFaceTrigger(ability) ? triggeredError(path, ability)
            : ability.kind === 'static' && (face.permanentSpell || landBack
              || (ability.pregameAction !== undefined && face.abilities.some((item) => item?.kind === 'spell'))) ? staticError(path, ability)
            : ability.kind === 'equip' && face.permanentSpell?.permanentType === 'artifact' ? equipError(path, ability)
            // SG1 / P6.2C: a Saga's chapter ability (714.2b): its chapter numbers, effect, targets, and optional modes.
            : ability.kind === 'chapter' && ['enchantment', 'creature'].includes(face.permanentSpell?.permanentType)
              ? chapterError(path, ability)
            : ability.kind === 'powerUp' && face.permanentSpell ? powerUpError(path, ability)
            // ZC23 / B12: "hexproof from <quality>" (702.11d; rules-targeting.mjs reads the qualities).
            : ability.kind === 'hexproofFrom' && face.permanentSpell
              ? Object.keys(ability).every((key) => ['kind', 'qualities'].includes(key))
                && Array.isArray(ability.qualities) && ability.qualities.length >= 1 && ability.qualities.length <= 8
                && ability.qualities.every((q) => [
                  'white', 'blue', 'black', 'red', 'green', 'each color', 'monocolored', 'multicolored',
                  'artifacts', 'creatures', 'enchantments', 'instants', 'sorceries', 'lands', 'planeswalkers', 'battles',
                  'activated and triggered abilities',
                ].includes(q))
                ? null : `${path}: invalid hexproof-from ability`
            // KT1: Ninjutsu (702.49a), a mana cost on a creature (rules-casting 'ninjutsu').
            : ability.kind === 'ninjutsu' && ['creature', 'planeswalker'].includes(face.permanentSpell?.permanentType) ? ninjutsuError(path, ability)
            // KT5: Champion (702.72a): the object as a filter, and its words (card-rules championProgram).
            : ability.kind === 'champion' && face.permanentSpell?.permanentType === 'creature'
              ? Object.keys(ability).every((key) => ['kind', 'label', 'filter'].includes(key))
                && typeof ability.label === 'string' && /^[A-Za-z][A-Za-z ]{0,59}$/.test(ability.label)
                && ability.filter && typeof ability.filter === 'object' && ability.filter.controller === 'you'
                && !OBJECT_FILTER.check(ability.filter, `${path}.filter`) ? null : `${path}: invalid champion ability`
            // EB6: Boast, the same shape on a creature.
            : ability.kind === 'boast' && face.permanentSpell?.permanentType === 'creature' ? powerUpError(path, ability)
            // SN4: Forecast, the same shape with at most one "target creature".
            // B27: also on an instant or sorcery, with any one target (a creature card in your graveyard, an untapped creature).
            : ability.kind === 'forecast' && (face.permanentSpell || face.abilities.some((item) => item?.kind === 'spell'))
              ? powerUpError(path, ability)
            // A replacement ability in the native form (engine/abilities.mjs).
            // S1G: "If this spell would be put into a graveyard from anywhere ..." on an instant or sorcery (Nexus of Fate).
            : ability.kind === 'replacement' && (face.permanentSpell || landBack || ability.selfReplacement === true && ability.eventType === 'graveyard-entry'
              && face.abilities.some((item) => item?.kind === 'spell'))
              ? validReplacementAbility((({ kind: _kind, ...rest }) => rest)(ability)) ? null : `${path}: invalid replacement ability`
            : `${path}: expected a spell, or an activated or triggered ability of a permanent`
      if (kindProblem) return kindProblem
      if (ability.kind === 'spell' && face.permanentSpell) return `${path}: a permanent face has no spell ability`
      // EK4: Aftermath is a split card's second half; Fuse is read on its first.
      if (ability.aftermath && (definition.faces.length !== 2 || faceIndex !== 1)) return `${path}.aftermath: only a split card's second half`
      if (ability.fuse && (definition.faces.length !== 2 || faceIndex !== 0)) return `${path}.fuse: only a split card's first half`
      const problem = targetsError(path, ability.targets)
        ?? (ability.modes !== undefined ? modesError(path, ability)
          : ability.mana || ['static', 'equip', 'replacement', 'hexproofFrom', 'ninjutsu', 'champion'].includes(ability.kind) ? null : effectError(path, ability.effect))
      if (problem) return problem
    }
  }
  return null
}
