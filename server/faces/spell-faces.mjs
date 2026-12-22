// MF1: cards with a permanent face and an instant or sorcery face cast instead
// of it: Adventurer cards (715) and Omen cards. Everywhere but the stack the
// card has only its permanent face's characteristics; while the other face is
// cast and on the stack it has only that face's (715.3).

const FACE_SUBTYPES = /\b(Adventure|Omen|Vengeance)\b/

// 'adventure' or 'omen' when face `index` of the card is such a spell face.
// B2: 'modal' for the instant or sorcery back face of a modal double-faced card
// whose front is a permanent (712.12: either face may be cast; it goes to its
// owner's graveyard as it resolves).
export function spellFaceKind(card, index) {
  const face = index === 1 ? card?.card_faces?.[1] : null
  const [types = '', subtypes = ''] = String(face?.type_line ?? '').split(/\s+[—-]\s+/, 2)
  if (!/\b(?:Instant|Sorcery)\b/i.test(types)) return null
  const kind = FACE_SUBTYPES.exec(subtypes)?.[1].toLowerCase() ?? null
  if (kind) return kind
  const front = String(card?.card_faces?.[0]?.type_line ?? '')
  return card.card_faces.length === 2 && front && !/\b(?:Instant|Sorcery|Land)\b/.test(front) && typeof face.mana_cost === 'string'
    && face.mana_cost.length > 0 && !TRANSFORMS.test(`${card.card_faces[0].oracle_text ?? ''}\n${face.oracle_text ?? ''}`) ? 'modal' : null
}
const TRANSFORMS = /\btransform|\bprepared\b/i

export const manaValueOf = (manaCost) => [...String(manaCost ?? '').matchAll(/\{([^}]+)\}/g)].reduce((total, [, symbol]) =>
  total + (/^\d+$/.test(symbol) ? Number(symbol) : symbol === 'X' ? 0 : /^2\//.test(symbol) ? 2 : 1), 0)

const ORIGINAL_FIELDS = ['name', 'type_line', 'oracle_text', 'mana_cost', 'cmc', 'colors', 'keywords', 'keywordValues',
  'keywordCosts', 'card_faces', 'power', 'toughness']

// The card as the spell its face `index` is, remembering its own
// characteristics (`castFaceOriginal`) for when it leaves the stack.
export function spellFaceView(card, index, definition) {
  const face = card.card_faces[index]
  const original = Object.fromEntries(ORIGINAL_FIELDS.filter((field) => card[field] !== undefined)
    .map((field) => [field, structuredClone(card[field])]))
  const view = { ...card, name: face.name, type_line: face.type_line, oracle_text: face.oracle_text ?? '',
    mana_cost: face.mana_cost ?? '', cmc: definition?.face?.adventureManaValue ?? manaValueOf(face.mana_cost),
    colors: [...(definition?.face?.adventureColors ?? face.colors ?? [])], keywords: [...(face.keywords ?? [])],
    keywordValues: { ...(face.keywordValues ?? {}) }, keywordCosts: { ...(face.keywordCosts ?? {}) },
    castFaceOriginal: original }
  for (const field of ['card_faces', 'power', 'toughness']) delete view[field]
  return view
}

// RV45S: an effect that changed the color of a spell (a Lace, Blind Seer) keeps the card's own colors on it (`printedSpellColors`,
// null for none): a copy of the spell has those (707.2), and so has the card in its next zone (400.7).
export function setSpellCardColors(card, colors) {
  return { ...card, colors, printedSpellColors: card.printedSpellColors !== undefined ? card.printedSpellColors
    : Array.isArray(card.colors) ? [...card.colors] : null }
}
export function restoreSpellCardColors(card) {
  if (card?.printedSpellColors === undefined) return card
  if (card.printedSpellColors === null) delete card.colors
  else card.colors = card.printedSpellColors
  delete card.printedSpellColors
  return card
}

// RV47: the split card or Room of a half cast as a spell (engine/spell-as-cast.mjs halfColoredCard) has the colors of both halves again.
export function restoreSplitCardColors(card) {
  if (card?.printedCardColors === undefined) return card
  delete card.printedSpellColors
  if (card.printedCardColors === null) delete card.colors
  else card.colors = card.printedCardColors
  delete card.printedCardColors
  return card
}

// A spell's card gets its own characteristics back as it leaves the stack. RV45S: the X announced for it stays behind (107.3m, 400.7).
export function restoreSpellFaceCard(card) {
  restoreSplitCardColors(restoreSpellCardColors(card))
  if (card) delete card.spellXValue
  // RV46R: a half of a split card had its own mana value as a spell; the card has that of both halves (202.3d).
  if (card?.printedSpellManaValue !== undefined) {
    card.cmc = card.printedSpellManaValue
    delete card.printedSpellManaValue
  }
  // CR 719.4: When a prototyped spell leaves the stack to a non-battlefield zone, restore its normal characteristics.
  const protoOrig = card?.prototypeOriginalCharacteristics
  if (protoOrig && typeof protoOrig === 'object') {
    for (const field of ['power', 'toughness', 'colors', 'cmc']) {
      if (protoOrig[field] === undefined) delete card[field]
      else card[field] = Array.isArray(protoOrig[field]) ? [...protoOrig[field]] : protoOrig[field]
    }
    delete card.prototypeOriginalCharacteristics
    delete card.prototypePaid
  } else if (card?.prototypePaid) {
    delete card.prototypePaid
  }
  if (!card?.castFaceOriginal) return card
  const original = card.castFaceOriginal
  for (const field of ORIGINAL_FIELDS) {
    if (original[field] === undefined) delete card[field]
    else card[field] = original[field]
  }
  for (const field of ['castFaceOriginal', 'adventureSpell', 'adventureFaceIndex']) delete card[field]
  return card
}

// What a spell face's resolution does with its card: "exile this card; you may
// cast the creature later from exile" (715.3d), or "shuffle it into its owner's
// library" (Omen). Null for any other spell.
export function spellFaceDestination(stackObject) {
  if (stackObject?.cardSnapshot?.adventureSpell !== true || stackObject.spellCopy === true) return null
  const typeLine = String(stackObject.cardSnapshot?.type_line ?? '')
  if (/\bVengeance\b/.test(typeLine)) return null
  return /\bOmen\b/.test(typeLine) ? 'library' : 'exile'
}

// B2: a land with an Adventure (a Town) is played from exile later ("You may play the land later from exile").
export function grantCastFromAdventure(card, controllerSeatId, turnNumber = 0) {
  const landFront = /\bLand\b/.test(String(card.card_faces?.[0]?.type_line ?? ''))
  card.landImpulsePermission = { controllerSeatId, sourceCardId: card.id, kind: landFront ? 'play' : 'castNonland', duration: 'game',
    allowNormalMana: true, fromAdventure: true, grantedAtTurnNumber: turnNumber }
}
