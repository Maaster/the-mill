// Small effect programs shared by card definitions and engine ops.

// "Destroy target land. Its controller may search their library for a basic
// land card ..." (Field of Ruin, Ghost Quarter and the channel lands): destroy
// the land (`targetFilter` as the legacy destroy filters), create the named
// token, then offer its controller the library search.
const DESTROY_LAND_FILTERS = {
  land: { typeLineHas: 'Land' },
  artifactOrEnchantmentOrNonbasicLand: { anyOf: [{ typeLineHas: 'Artifact' }, { typeLineHas: 'Enchantment' },
    { allOf: [{ typeLineHas: 'Land' }, { not: { supertypes: ['Basic'] } }] }] },
}
export function destroyLandAndSearchProgram({ targetCardId, targetFilter, searchKind, searchValue, searchLabel, destination,
  optionalSearch, createTokenName, followupSearchSeatId }) {
  return { type: 'effectProgram', targetCardId, ...(createTokenName ? { createTokenName } : {}), program: [
    { do: 'forEach', players: { playerOrController: { card: { slot: 'targetCardId' } } }, bind: 'landController', body: [
      { op: 'destroy', objects: { card: { slot: 'targetCardId' },
        where: DESTROY_LAND_FILTERS[targetFilter ?? 'land'] ?? { anyOf: [{ typeLineHas: 'Artifact' }, { typeLineHas: 'Land' }] } } },
      ...(createTokenName ? [{ op: 'createTokens', amount: 1, spec: { tokenName: createTokenName, count: 1 } }] : []),
      { op: 'mark', mark: 'landSearchOffered', player: { binding: 'landController' }, data: {
        searchKind, searchValue, searchLabel, destination, optionalSearch: optionalSearch ?? true,
        ...(followupSearchSeatId !== undefined ? { followupSearchSeatId } : {}) } }] }] }
}

// Paradigm: you may cast a copy of the exiled card without paying its mana cost.
export function paradigmCastProgram(sourceCardId) {
  return { type: 'effectProgram', program: [
    { do: 'chooseObjects', chooser: 'you', all: true, prompt: 'The Paradigm card.', bind: 'paradigm',
      from: { cards: { zones: [{ zone: 'exile', where: { cardIds: [String(sourceCardId ?? '').slice(0, 64)] } }] } } },
    { do: 'offerCast', chooser: 'you', bind: 'castSpells', cardsFrom: 'paradigm', cast: { copy: true, free: true },
      prompt: 'You may cast a copy of the Paradigm card without paying its mana cost.' }] }
}

// "<player> may pay {cost}. If they do, <effect>." The payer is 'controller',
// 'eventSeat', 'targetController' or a seat id; the cost is `manaCost`, or
// `amount` of `color` (generic by default; 'targetManaValue' is the target's
// mana value). `paymentEffect` names the effect of paying (by default the
// source, or `sourceCardId`, untaps); `paySkipsRemainingInstructions` skips the rest of the
// ability instead. Declining sacrifices the source
// (`sacrificeSourceIfDeclined`) or skips the rest of the ability
// (`declineRemainingInstructions`).
const PAYMENT_SYMBOLS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', colorless: 'C' }
function paymentManaText(cost) {
  const generic = cost.generic ? `{${cost.generic}}` : ''
  return generic + Object.entries(PAYMENT_SYMBOLS).map(([color, symbol]) => `{${symbol}}`.repeat(cost[color] ?? 0)).join('')
    || '{0}'
}
export function optionalManaPaymentProgram({ seatId = 'controller', amount, color, manaCost, paymentEffect,
  sacrificeSourceIfDeclined = false, declineRemainingInstructions = false, paySkipsRemainingInstructions = false,
  lifeLossAmount, lifeGainAmount, tokenName, tokenCount, tokenDefinition = {}, mayChooseNewTargets = false,
  copyTargetFilter, sourceCardId = 'sourceCard' }) {
  const payer = seatId === 'controller' ? 'you' : seatId === 'eventSeat' ? { seat: { slot: 'eventSeatId' } }
    : seatId === 'targetController' ? { seat: { slot: 'targetSeatId' } } : { seat: seatId }
  const slots = {
    ...(seatId === 'eventSeat' ? { eventSeatId: 'eventSeat' } : {}),
    // The target's controller is not itself a target.
    ...(seatId === 'targetController' ? { targetSeatId: 'targetController', targeted: false } : {}),
    ...(amount === 'targetManaValue' && !manaCost ? { amount: 'targetManaValue' } : {}),
  }
  const byManaValue = amount === 'targetManaValue' && !manaCost
  const mana = manaCost ?? { [color ?? 'generic']: byManaValue ? 1 : amount }
  const effects = {
    noEffect: () => [],
    drawCard: () => [{ op: 'draw', players: payer, amount: 1 }],
    drawCardAndLoseLife: () => [{ op: 'draw', players: payer, amount: 1 }, { op: 'loseLife', players: payer, amount: lifeLossAmount }],
    gainLife: () => [{ op: 'gainLife', players: payer, amount: lifeGainAmount }],
    grantUnblockableToTarget: () => (slots.targetCardId = 'targetCard', [{ op: 'modify', effect: { targetCardId: { slot: 'targetCardId' },
      duration: 'untilEndOfTurn', layer: 'ability', operation: { type: 'addKeyword', keyword: "Can't be blocked" } } }]),
    copyStackObject: () => (slots.sourceStackObjectSnapshot = 'eventStackObjectSnapshot', [{ op: 'copyStackObject',
      source: { slot: 'sourceStackObjectSnapshot' }, ...(mayChooseNewTargets ? { mayChooseNewTargets: true } : {}) }]),
    attachSourceToEventCard: () => (slots.eventCardId = 'eventCard', [{ op: 'attach',
      equipment: { source: true, where: { controller: 'you', typeLineHas: 'Equipment' } },
      to: { card: { slot: 'eventCardId' }, where: { allOf: [{ types: ['Creature'] }, { controller: 'you' }] } } }]),
    returnCreatureFromGraveyardAndAttach: () => (slots.eventCardId = 'eventCard', [{ op: 'returnCreatureFromGraveyard',
      card: { slot: 'eventCardId' }, attachSource: true }]),
    createTokenAndAttachSource: () => [{ op: 'createAttachedToken', token: { name: tokenName, typeLine: tokenDefinition.typeLine,
      power: tokenDefinition.power, toughness: tokenDefinition.toughness,
      ...(tokenDefinition.colors !== undefined ? { colors: tokenDefinition.colors } : {}),
      ...(tokenDefinition.keywords !== undefined ? { keywords: tokenDefinition.keywords } : {}) } }],
    createTokens: () => [{ op: 'createTokens', amount: tokenCount ?? 1,
      spec: { tokenName, count: tokenCount ?? 1, tokenDefinition } }],
    scheduleArtifactCopy: () => (slots.eventCardSnapshot = 'eventCardSnapshot', [{ do: 'delayedTrigger',
      when: { events: ['end-step-begins', 'turn-end-step-begins'] },
      label: 'Create a token copy of the artifact at the beginning of the next end step',
      program: [{ op: 'copyArtifactAsToken', snapshot: { slot: 'eventCardSnapshot' } }] }]),
    scheduleDrawAtNextEndStep: () => [{ do: 'delayedTrigger', when: { events: ['end-step-begins', 'turn-end-step-begins'] },
      label: 'Draw a card at the beginning of the next end step',
      program: [{ op: 'draw', players: payer, amount: 1 }] }],
    copyEventPermanent: () => (slots.eventCardId = 'eventCard', [{ op: 'createTokenCopy', of: 'permanent',
      card: { slot: 'eventCardId' }, targetFilter: copyTargetFilter ?? 'artifactOrEnchantment', makeLegendary: false }]),
    createTemporaryCreatureCopy: () => (slots.eventCardId = 'eventCard', [{ op: 'createTokenCopy', of: 'creature',
      card: { slot: 'eventCardId' }, plusOneCounters: 0, temporaryKeywords: ['Haste'], sacrificeAtNextEndStep: true }]),
  }
  const then = paySkipsRemainingInstructions ? [{ do: 'skipRemainingInstructions' }]
    : effects[paymentEffect]?.() ?? [{ op: 'untap', objects: sourceCardId === 'sourceCard' ? { source: true } : { card: sourceCardId } }]
  const otherwise = sacrificeSourceIfDeclined ? [{ op: 'sacrifice', objects: { source: true } }]
    : declineRemainingInstructions ? [{ do: 'skipRemainingInstructions' }] : []
  return { type: 'effectProgram', ...slots, program: [
    { do: 'require', condition: { playerExists: payer }, error: 'The player who may pay is no longer in the game.' },
    { do: 'payCost', payer, mana,
      ...(byManaValue ? { times: { slot: 'amount' } } : {}),
      prompt: byManaValue ? '{source}: you may pay mana equal to that permanent’s mana value.'
        : `{source}: you may pay ${paymentManaText(mana)}.`,
      then, ...(otherwise.length > 0 ? { else: otherwise } : {}) }] }
}

// An instruction that does nothing (a mode that declines, a count that came
// out as zero, a resolved choice whose instruction is spent).
export function noEffectProgram() {
  return { type: 'effectProgram', program: [] }
}

// DF2: the steps of a program that need one of its target slots (`fields`), or
// a binding such a step makes, by index.
const TARGET_PLACEHOLDERS = new Set(['targetCard', 'secondTargetCard', 'targetSeat', 'targetStackObject'])
const TARGET_FIELDS = ['targetCardId', 'secondTargetCardId', 'targetSeatId', 'targetStackObjectId']
function targetedStepIndexes(program, fields) {
  const bound = new Set()
  return program.flatMap((step, index) => {
    const text = JSON.stringify(step)
    if (!fields.some((field) => text.includes(`"slot":"${field}"`))
      && ![...bound].some((name) => text.includes(`"${name}"`))) return []
    for (const [, name] of text.matchAll(/"bind":"(\w+)"/g)) bound.add(name)
    return [index]
  })
}

const openTargetFields = (instruction) => TARGET_FIELDS.filter((field) => TARGET_PLACEHOLDERS.has(instruction[field]))

// "Up to one target ..." with no target: the rest of the ability still happens
// (608.2b). The instruction without its targets and the steps about them
// (`fields`: the target slots that stay empty).
export function untargetedRemainder(instruction, fields = instruction ? openTargetFields(instruction) : []) {
  if (instruction?.type !== 'effectProgram' || !Array.isArray(instruction.program) || fields.length === 0) return noEffectProgram()
  const targeted = new Set(targetedStepIndexes(instruction.program, fields))
  // RV38: an untargeted setup step whose binding is used only by targeted steps (e.g., Soulfire Eruption's exileTopForPlay -> dealDamage)
  // is part of the per-target clause and should not run when 0 targets are chosen.
  const targetedText = JSON.stringify(instruction.program.filter((_step, index) => targeted.has(index)))
  for (let index = instruction.program.length - 1; index >= 0; index -= 1) {
    if (targeted.has(index)) continue
    const binds = [...JSON.stringify(instruction.program[index]).matchAll(/"bind":"(\w+)"/g)].map(([, name]) => name)
    if (binds.length === 0) continue
    const otherUntargetedText = JSON.stringify(instruction.program.filter((_step, other) => other !== index && !targeted.has(other)))
    if (binds.every((name) => targetedText.includes(`"${name}"`) && !otherUntargetedText.includes(`"${name}"`))) {
      targeted.add(index)
    }
  }
  const program = instruction.program.filter((_step, index) => !targeted.has(index))
  if (program.length === 0) return noEffectProgram()
  const { targets, ...rest } = instruction
  for (const field of fields) delete rest[field]
  for (const field of ['optionalTarget', 'maxTargets', 'minimumTargets', 'multipleTargets']) delete rest[field]
  const kept = (targets ?? []).filter((target) => !fields.some((field) => Object.values(target).includes(instruction[field])))
  return { ...rest, ...(kept.length > 0 ? { targets: kept } : {}), program }
}

let nextPerTargetBatchSeq = 1

// An instruction that runs once per chosen target, when several are chosen:
// its untargeted first and last steps happen once ({ before, each, after }).
export function splitPerTargetInstruction(instruction) {
  const whole = { before: [], each: instruction, after: [] }
  if (instruction?.type !== 'effectProgram' || !Array.isArray(instruction.program)) return whole
  const fields = openTargetFields(instruction)
  const targeted = fields.length > 0 ? targetedStepIndexes(instruction.program, fields) : []
  if (targeted.length === 0) return whole
  const binds = (steps) => [...JSON.stringify(steps).matchAll(/"bind(?:Players|Excess)?":"(\w+)"/g)].map(([, name]) => name)
  const uses = (steps, names) => { const text = JSON.stringify(steps); return names.some((name) => text.includes(`"${name}"`)) }
  let first = targeted[0]
  let last = targeted.at(-1)
  if (uses(instruction.program.slice(first), binds(instruction.program.slice(0, first)))) first = 0
  if (uses(instruction.program.slice(last + 1), binds(instruction.program.slice(0, last + 1)))) last = instruction.program.length - 1
  const { targets: _targets, ...rest } = instruction
  for (const field of fields) delete rest[field]
  const untargeted = (program) => program.length > 0 ? [{ ...rest, program }] : []
  const simultaneousBatchId = `per-target-${nextPerTargetBatchSeq++}`
  return { before: untargeted(instruction.program.slice(0, first)),
    each: { ...instruction, simultaneousBatchId, program: instruction.program.slice(first, last + 1) },
    after: untargeted(instruction.program.slice(last + 1)) }
}

// The player in `seat` (a seat id, or a placeholder filled when the ability is
// put on the stack: 'targetSeat', 'eventTargetSeat') loses the game.
export function loseGameProgram(seat) {
  return { type: 'effectProgram', targetSeatId: seat,
    program: [{ op: 'endGame', result: 'lose', player: { seat: { slot: 'targetSeatId' } } }] }
}

// Ward: counter the targeting spell or ability unless its controller pays.
// `stackObjectId` and `payerSeatId` are the triggering object and player
// (or the placeholders 'eventStackObject' / 'eventSeat' a trigger fills).
export function wardPaymentProgram(stackObjectId, payerSeatId, amount) {
  return { type: 'effectProgram', stackObjectId, eventSeatId: payerSeatId, program: [{ op: 'mark',
    mark: 'wardPaymentRequested', data: { targetStackObjectId: { slot: 'stackObjectId' },
      payerSeatId: { slot: 'eventSeatId' }, amount } }] }
}

// A tap-control effect (Icy Manipulator-style artifacts) on the target
// permanent, or with `target: 'source'` on the ability's source. `targetRequirements`
// are extra declared-target requirements.
export function tapControlProgram(effect, { requiredPermanentNames, target = 'targetCard', targetRequirements = {} } = {}) {
  const data = { effect, ...(requiredPermanentNames ? { requiredPermanentNames } : {}) }
  return target === 'source'
    ? { type: 'effectProgram', program: [{ op: 'mark', mark: 'tapControlEffectApplied', value: 'source', data }] }
    : { type: 'effectProgram', targetCardId: 'targetCard', targets: [{ cardId: 'targetCard', ...targetRequirements }],
      program: [{ op: 'mark', mark: 'tapControlEffectApplied', card: { slot: 'targetCardId' }, data }] }
}

export function entryCardNameChoiceSteps({ allowLand = false, cardNameFilter, lookAtHandOf } = {}) {
  return [
    { do: 'chooseName', chooser: 'you', nameKind: 'cardName', bind: 'cardName',
      ...(allowLand || cardNameFilter ? {} : { excludeLandNames: true }),
      ...(cardNameFilter ? { cardNameFilter } : {}),
      ...(lookAtHandOf ? { suggestionsFromHandOf: lookAtHandOf } : {}),
      prompt: 'Choose a card name for {source}.' },
    { op: 'recordEntryChoice', field: 'chosenCardName', from: 'cardName' },
  ]
}

// CL2: "You may have this enter as a copy of <a permanent matching `from`>",
// with the copy's exceptions (`exceptions`: the mark's data; ops/marks/procedure-marks.mjs,
// applyCopyExceptions).
export function entersAsCopyProgram(from, prompt, exceptions, condition, whenYouDo) {
  const hasExceptions = exceptions && Object.keys(exceptions).length > 0
  // A14: "When you do, exile that card" (Superior Spider-Man): a reflexive trigger once the copy was chosen.
  // P6.3E: "When you do, tap the copied creature and it doesn't untap ... for as long as you control this creature" (Wall of Stolen Identity).
  const reflexive = whenYouDo === 'exileCopiedCard' ? [{ do: 'reflexiveTrigger', label: 'When you do, exile that card.',
    program: [{ op: 'exileGraveyardCard', cardFrom: 'copied' }] }]
    : whenYouDo === 'tapAndLockCopiedWhileControlled' ? [{ do: 'reflexiveTrigger', label: "When you do, tap the copied creature and it doesn't untap during its controller's untap step for as long as you control this creature.",
      program: [{ op: 'tap', objects: { binding: 'copied' } }, { op: 'preventUntap', objects: { binding: 'copied' }, whileYouControlSource: true }] }] : []
  const program = [
    exceptions?.graveyards === true
      ? { do: 'chooseOption', chooser: 'you', bind: 'copied', prompt, from: { cards: { zones: [{ zone: 'graveyard', where: from }], decline: 'Decline' } } }
      // A14: a card in exile with a counter of a kind.
      : typeof exceptions?.exileWithCounter === 'string'
      ? { do: 'chooseOption', chooser: 'you', bind: 'copied', prompt, from: { cards: { zones: [{ zone: 'exile', where: { ...from, withCounter: exceptions.exileWithCounter } }], decline: 'Decline' } } }
      : { do: 'chooseObjects', chooser: 'you', from, min: 0, max: 1, bind: 'copied', prompt },
    { do: 'if', condition: { bound: 'copied' },
      then: [{ op: 'mark', mark: 'resolvingSpellEntersAsCopy', cardFrom: 'copied',
        ...(hasExceptions ? { data: exceptions } : {}) }, ...reflexive] },
  ]
  // BC1: "If you attacked this turn, you may have ...".
  return { type: 'effectProgram', entersAsCopyChoice: true, program: condition ? [{ do: 'if', condition, then: program }] : program }
}

// Regenerate a permanent: `target` is 'targetCard' (the target slot),
// 'sourceCard' (the ability's source), or a card id.
export function regenerateProgram(target) {
  if (target === 'targetCard') {
    return { type: 'effectProgram', targetCardId: 'targetCard',
      program: [{ op: 'regenerate', objects: { card: { slot: 'targetCardId' } } }] }
  }
  return { type: 'effectProgram', program: [{ op: 'regenerate',
    objects: target === 'sourceCard' ? { source: true } : { card: String(target ?? '') } }] }
}

// Amass [subtype] N: put N +1/+1 counters on an Army you control (you choose
// among several), creating a 0/0 [subtype] Army token first if you control
// none (engine/amass.mjs). `amount`: a number, or 'x' (the ability's X). `attachSource`: attach
// this Equipment to the Army.
export function amassProgram(amount, subtype = 'Orc', attachSource = false) {
  const data = { amount: amount === 'x' ? { stackX: { max: 999 } } : amount, armySubtype: subtype,
    ...(attachSource ? { attachSourceToArmy: true } : {}) }
  return { type: 'effectProgram', program: [
    { do: 'chooseObjects', chooser: 'you', bind: 'army', min: 1, max: 1,
      prompt: `Choose an Army to get ${amount === 'x' ? 'X' : amount} +1/+1 counters.`,
      from: { controller: 'you', types: ['Creature'], typeLineHas: 'Army' } },
    { do: 'if', condition: { bound: 'army' },
      then: [{ op: 'mark', mark: 'amassed', cardFrom: 'army', data }],
      else: [{ op: 'mark', mark: 'amassed', data }] },
  ] }
}

// Equip: attach the source Equipment to the permanent (a creature, or with
// `planeswalker` a planeswalker; an opponent's with `opponent`) and set
// its attached bonuses. Nothing happens if either no longer qualifies.
export function equipProgram(targetCardId, { power = 0, toughness = 0, planeswalker = false, opponent = false } = {}) {
  return { type: 'effectProgram', program: [{ do: 'if', condition: { all: [
    { objects: { source: true }, match: { controller: 'you', typeLineHas: 'Equipment' } },
    { objects: { card: targetCardId }, match: { controller: opponent ? 'opponents' : 'you',
      types: [planeswalker ? 'Planeswalker' : 'Creature'] } }] },
  then: [
    { op: 'mark', mark: 'equipmentBonusesSet', data: { power, toughness } },
    { op: 'attach', equipment: { source: true }, to: { card: targetCardId } },
  ] }] }
}

// "As this enters, choose ..." The choice is stored on the entering spell's
// card (or, for a triggered ability, on its source permanent).
// A color (`setColor`: the permanent also becomes that color, for a trigger).
function entryColorChoiceSteps(setColor = false) {
  return [
    { do: 'chooseOption', chooser: 'you', from: 'color', bind: 'color', prompt: 'Choose a color for {source}.' },
    { op: 'recordEntryChoice', field: 'chosenManaColor', from: 'color', ...(setColor ? { setColor: true } : {}) },
  ]
}

// EY1: the choice of a permanent spell's `entryChoice`.
export function entryChoiceSteps(choice) {
  if (choice === 'color') return entryColorChoiceSteps()
  if (choice === 'creatureType') return entryCreatureTypeChoiceSteps()
  // TF3 (round 29): "As a Siege enters, choose an opponent to protect it" (310.11a).
  if (choice === 'protector') return [
    { do: 'choosePlayer', chooser: 'you', bind: 'protector', prompt: 'Choose an opponent to protect {source}.',
      from: { set: 'opponents', seatedOnly: true } },
    { op: 'recordEntryChoice', field: 'battleProtectorSeatId', from: 'protector' }]
  if (choice === 'opponent' || choice === 'player') return [
    { do: 'choosePlayer', chooser: 'you', bind: 'chosenPlayer', prompt: `Choose ${choice === 'opponent' ? 'an opponent' : 'a player'} for {source}.`,
      from: choice === 'opponent' ? 'opponents' : 'all' },
    { op: 'recordEntryChoice', field: 'chosenOpponentSeatId', from: 'chosenPlayer' }]
  // A13: 'number': "As this enters, choose a number" (a nonnegative number, kept as `chosenNumber`).
  if (choice === 'number') return [
    { do: 'chooseNumber', chooser: 'you', bind: 'entryNumber', min: 0, max: 999, prompt: 'Choose a number for {source}.' },
    { op: 'recordEntryChoice', field: 'chosenNumber', from: 'entryNumber' }]
  if (choice === 'numberGreaterThanZero') return [
    { do: 'chooseNumber', chooser: 'you', bind: 'entryNumber', min: 1, max: 999, prompt: 'Choose a number greater than 0 for {source}.' },
    { op: 'recordEntryChoice', field: 'chosenNumber', from: 'entryNumber' }]
  if (choice === 'word' || choice === 'word4Plus' || choice === 'word5Plus') {
    const minLength = choice === 'word5Plus' ? 5 : choice === 'word4Plus' ? 4 : 1
    return [
      { op: 'chooseMagicWord', minLength, bind: 'entryWord' },
      { op: 'recordEntryChoice', field: 'chosenOption', from: 'entryWord' },
    ]
  }
  // A13: 'twoPlayers': "As this enters, choose two players" (kept as `chosenPlayerSeatIds`).
  if (choice === 'twoPlayers') return [
    { do: 'choosePlayer', chooser: 'you', bind: 'firstChosenPlayer', prompt: 'Choose the first player for {source}.', from: 'all' },
    // The first choice starts the list again (a permanent that left and came back is a new object, 400.7).
    { op: 'recordEntryChoice', field: 'chosenPlayerSeatIds', from: 'firstChosenPlayer' },
    { do: 'choosePlayer', chooser: 'you', bind: 'secondChosenPlayer', prompt: 'Choose the second player for {source}.',
      from: { set: 'all', where: { notInBinding: 'firstChosenPlayer' } } },
    { op: 'recordEntryChoice', field: 'chosenPlayerSeatIds', from: 'secondChosenPlayer', append: true }]
  // A13: { eachPlayer: [options] }: "As this enters, each player chooses war or peace" (in turn order; kept by seat).
  if (choice?.eachPlayer) return [
    { do: 'forEach', players: 'all', bind: 'entryChooser', body: [
      { do: 'chooseOption', chooser: { binding: 'entryChooser' }, bind: 'entryOption', prompt: 'Choose for {source}.',
        from: { values: choice.eachPlayer.map((value) => ({ value, label: value })) } },
      { op: 'recordEntryChoice', field: 'chosenOptionsBySeat', from: 'entryOption', seatFrom: 'entryChooser' }] }]
  // A12: 'landType': any land type (205.3i).
  const options = choice === 'basicLandType' ? ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']
    : choice === 'landType' ? ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Cave', 'Cloud', 'Desert', 'Gate', 'Lair', 'Locus', 'Mine', 'Planet',
      'Power-Plant', 'Sphere', 'Tower', 'Town', "Urza's"]
    : choice === 'letter' ? ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z']
    : choice === 'consonantNoNRST' ? ['B', 'C', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'P', 'Q', 'V', 'W', 'X', 'Y', 'Z']
    : choice.options
  return [
    { do: 'chooseOption', chooser: 'you', bind: 'entryOption', prompt: 'Choose for {source}.', from: { values: options.map((value) => ({ value, label: value })) } },
    { op: 'recordEntryChoice', field: 'chosenOption', from: 'entryOption' }]
}

function entryCreatureTypeChoiceSteps() {
  return [
    { do: 'chooseName', chooser: 'you', nameKind: 'creatureType', bind: 'creatureType',
      prompt: 'Choose a creature type for {source}.' },
    { op: 'recordEntryChoice', field: 'chosenCreatureType', from: 'creatureType' },
  ]
}

// "You may gain N life." `amount`: a number or a quantity.
export function optionalGainLifeProgram(amount) {
  return { type: 'effectProgram', program: optionalGainLifeSteps(amount) }
}

// A quantity amount is shown through the prompt's `{n}`.
function optionalGainLifeSteps(amount) {
  const label = Number.isSafeInteger(amount) ? `${amount} life` : '{n} life'
  return [{ do: 'may', chooser: 'you', prompt: `You may gain ${label}.`, yesLabel: `Gain ${label}`, noLabel: 'Decline',
    ...(Number.isSafeInteger(amount) ? {} : { number: amount }),
    then: [{ do: 'require', condition: { playerExists: 'you' }, error: 'The target player cannot gain life right now.' },
      { op: 'gainLife', players: 'you', amount }] }]
}

// Connive `times` times (a quantity): the conniving creature's controller (the
// ability's controller once it is gone) draws a card, then discards a card;
// a nonland discard puts a +1/+1 counter on the creature. `who`: 'source',
// a card id, or a slot reference.
export function conniveProgram(who, times = 1, fields = {}) {
  const objects = who === 'source' ? { source: true } : { card: who }
  const rounds = (player) => [{ do: 'forEach', times, bind: 'conniveRound', body: [
    { op: 'draw', players: player, amount: 1 },
    { op: 'discard', player, count: 1, bind: 'connived',
      prompt: 'Connive: discard a card. If it is not a land card, the creature gets a +1/+1 counter.' },
    { op: 'mark', mark: 'conniveCounterIfNonland', cardsFrom: 'connived', data: { targetCardId: who } }] }]
  return { type: 'effectProgram', ...fields, program: [{ do: 'if', condition: { objects, match: {} },
    then: [{ do: 'forEach', objects, bind: 'conniver', body: rounds({ binding: 'conniver' }) }],
    else: [{ do: 'require', condition: { playerExists: 'you' }, error: 'The player performing Connive is no longer in the game.' },
      ...rounds('you')] }] }
}

// Sacrifice the permanent: 'sourceCard', 'eventCard' / 'eventTargetCard'
// (filled from the trigger's event), or a card id.
export function sacrificeProgram({ targetCardId, ownOnly }) {
  if (targetCardId === 'sourceCard') return { type: 'effectProgram', program: [{ op: 'sacrifice', objects: { source: true } }] }
  if (targetCardId === 'eventCard' || targetCardId === 'eventTargetCard') {
    return { type: 'effectProgram', targetCardId, program: [{ op: 'sacrifice', objects: { card: { slot: 'targetCardId' } } }] }
  }
  return { type: 'effectProgram', program: [{ op: 'sacrifice', objects: { card: String(targetCardId ?? '') }, ...(ownOnly ? { ownOnly: true } : {}) }] }
}

// Effect programs that rules code writes directly as it builds an effect at
// run time (an activated ability's flags, a spend effect, a rider). Each is
// the program the matching legacy description compiled into, so the clause
// name (`clause`) and the description fields the ops and the rules code
// read stay on the instruction.
const PERMANENT_WORDS = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker']
const typeLineAny = (...names) => ({ anyOf: names.map((name) => ({ typeLineHas: name })) })

export function counterProgram(stackObjectId) {
  return { stackObjectId, type: 'effectProgram', clause: 'counterStackObject',
    program: [{ op: 'counter', stackObject: stackObjectId }] }
}

export function gainLifeProgram(seatId, amount) {
  return { type: 'effectProgram', label: 'Gain life.', program: [
    { do: 'require', condition: { playerExists: { seat: seatId } }, error: 'The target player cannot gain life right now.' },
    { op: 'gainLife', players: { seat: seatId }, amount }] }
}

// `ifControlsPermanentType`: draw only if you control a permanent of that type.
export function drawProgram(seatId, count, { ifControlsPermanentType } = {}) {
  const draw = { op: 'draw', players: { seat: seatId }, amount: count }
  return { type: 'effectProgram', label: 'Draw cards.', program: ifControlsPermanentType === undefined ? [draw] : [
    { do: 'if', condition: { all: [{ playerExists: 'you' },
      { compare: { count: { controller: 'you', types: [ifControlsPermanentType] } }, is: 'gte', to: 1 }] }, then: [draw] }] }
}

export function scryProgram(seatId, count) {
  return { seatId, count, type: 'effectProgram', clause: 'scry',
    program: [{ op: 'inspectLibrary', player: { seat: seatId }, mode: 'scry', count }] }
}

// Tokens described by `description` ({ tokenName, count, tapped?, ... }), which
// the createTokens op reads from the instruction.
export function createTokensProgram(description) {
  return { ...description, type: 'effectProgram', clause: 'createTokens',
    program: [{ op: 'createTokens', fromInstruction: true, amount: { slot: 'count' } }] }
}

// A library search described by `description`, which the op reads.
export function searchLibraryProgram(description) {
  return { ...description, type: 'effectProgram', clause: 'searchLibraryForCard',
    program: [{ op: 'searchLibrary', fromInstruction: true }] }
}

// One continuous effect in the stored shape (`effect`).
export function continuousEffectProgram(effect, fields = {}) {
  return { ...fields, effect, type: 'effectProgram', clause: 'addContinuousEffect', program: [{ op: 'modify', effect }] }
}

const DESTROY_WHERE = { land: { typeLineHas: 'Land' }, permanent: typeLineAny(...PERMANENT_WORDS) }
// These programs name their permanent and declare no target: an ability that
// targets it carries its chosen targets on the stack object, and a delayed
// trigger acting on it is not stopped by shroud, hexproof or protection (#332).
export function destroyPermanentProgram(cardId, { targetFilter = 'land', cantBeRegenerated = false } = {}) {
  return { targetCardId: cardId, targetFilter, ...(cantBeRegenerated ? { cantBeRegenerated: true } : {}),
    type: 'effectProgram', clause: 'destroyPermanent',
    targeted: false,
    program: [{ op: 'destroy', objects: { card: cardId, where: DESTROY_WHERE[targetFilter] },
      ...(cantBeRegenerated ? { cantBeRegenerated: true } : {}) }] }
}

// +1/+1 counters on a creature (`toTarget`: the ability's target creature).
export function plusOneCountersProgram(cardId, amount, { toTarget = false } = {}) {
  return { targetCardId: cardId, amount, type: 'effectProgram',
    clause: toTarget ? 'addPlusOneCountersToTarget' : 'addPlusOneCounters', targeted: false,
    program: [{ op: 'addCounters', objects: { card: cardId, where: { types: ['Creature'] } }, counterType: '+1/+1', amount }] }
}

export function tapProgram(cardId) {
  return { targetCardId: cardId, type: 'effectProgram', clause: 'tapPermanent', targeted: false,
    program: [{ op: 'tap', objects: { card: cardId } }] }
}

export function exilePermanentProgram(cardId) {
  return { targetCardId: cardId, type: 'effectProgram', clause: 'exilePermanent', targeted: false,
    program: [{ op: 'move', objects: { card: cardId,
      where: { anyOf: [typeLineAny(...PERMANENT_WORDS), { types: ['Creature'] }] } }, to: 'exile' }] }
}

export function returnPermanentProgram(cardId) {
  return { targetCardId: cardId, type: 'effectProgram', clause: 'returnPermanent', targeted: false,
    program: [{ op: 'move', objects: { card: cardId }, to: 'hand' }] }
}

// Damage to a card or player from a resolved ability: `amount` is a number,
// the source's last-known power ({ kind: 'sourceCardPower', lastKnownPower }),
// or a fixed amount if you control artifacts with the given names.
function damageQuantity(amount) {
  if (Number.isSafeInteger(amount)) return amount
  if (amount?.kind === 'sourceCardPower') {
    return { damageSourcePower: Number.isSafeInteger(amount.lastKnownPower) ? { lastKnown: amount.lastKnownPower } : {} }
  }
  if (amount?.kind === 'ifControlsArtifactsNamed') {
    return { if: { all: [{ playerExists: 'you' },
      ...amount.cardNames.map((name) => ({ exists: { controller: 'you', name, types: ['Artifact'] } }))] },
    then: amount.ifControlled, else: amount.otherwise }
  }
  return null
}

export function damageProgram({ amount, targetCardId, targetSeatId, sourceCardId, sourceCardSnapshot,
  tapTargetIfColorlessIfDamaged }) {
  const fields = { ...(targetCardId !== undefined ? { targetCardId } : {}),
    ...(targetSeatId !== undefined ? { targetSeatId } : {}), amount,
    ...(sourceCardId !== undefined ? { sourceCardId } : {}),
    ...(sourceCardSnapshot !== undefined ? { sourceCardSnapshot } : {}),
    ...(tapTargetIfColorlessIfDamaged === true ? { tapTargetIfColorlessIfDamaged: true } : {}) }
  const quantity = damageQuantity(amount)
  const step = quantity === null ? { do: 'fail', error: 'This effect could not be resolved.' } : { op: 'dealDamage', amount: quantity,
    ...(typeof targetCardId === 'string' ? { targetCardId } : {}),
    ...(Number.isSafeInteger(targetSeatId) ? { targetSeatId } : {}),
    ...(typeof sourceCardId === 'string' && sourceCardId !== 'sourceCard' ? { sourceCardId } : {}),
    ...(sourceCardSnapshot ? { sourceCardSnapshot } : {}),
    ...(tapTargetIfColorlessIfDamaged === true ? { tapTargetIfColorlessIfDamaged: true } : {}) }
  return { ...fields, type: 'effectProgram', clause: 'dealDamage', targeted: false, program: [step] }
}
