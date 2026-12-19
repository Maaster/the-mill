# Card-script field extensions

The card-script validator (`server/engine/card-script-validator.mjs`) rejects any field it doesn't know. When adding a new card-script field (a new cost on a permanent spell, a new static ability field), trigger name, or catalog spell keyword, add it to the appropriate domain module here and export it from `index.mjs`.

```js
// server/engine/card-script-fields/<domain>-fields.mjs
export default {
  // Each key is a field name; its function checks the value: an error message, or null when valid.
  permanentSpell: { encoreCost: (cost) => (isManaCost(cost) ? null : 'expected a mana cost') },
  spell: {},          // fields of an instant's or sorcery's spell ability
  static: {},         // fields of a static ability (also count as its effect)
  triggers: [],       // trigger names (TRIGGER_EVENTS in server/engine/ability-builders.mjs)
  catalogSpellKeywords: [],  // keywords a spell may list in catalogKeywords
}
```

Don't import `card-script-validator.mjs` from here (it imports this folder); keep the checks self-contained or use
`../schema.mjs`. The field still has to be read where the definition is compiled (`server/engine/ability-builders.mjs` for activated/triggered abilities, or `server/card-scripts/compile.mjs` for spells/statics).
