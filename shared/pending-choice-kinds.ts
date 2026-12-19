export const PENDING_KEYWORD_CHOICE_KINDS = Object.freeze([
  'effect-decision',
] as const)

export type PendingKeywordChoiceKind = (typeof PENDING_KEYWORD_CHOICE_KINDS)[number]
