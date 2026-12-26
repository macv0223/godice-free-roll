# How GoDice Free Roll works

A guide to the code for whoever maintains it.

## The path of one throw

1. The official GoDice module fires the `godice-roll-started` and `godice-roll-ended` hooks. This module listens. It never talks to the dice itself.
2. **`engine.mjs`** checks the die type and value, ignores repeated signals, and groups dice if asked. It discards a die if the token, action or visibility changed mid-throw.
3. **`main.mjs`** (`post`) decides what the throw is for: a raw roll, a d20 check or attack, or damage.
4. The result is built, checked against the measured dice, then posted by **`chat-visibility.mjs`**, which sets who can see it.

## How a modifier gets added

1. **`linked-roll.mjs`** (`captureNative`) asks dnd5e to prepare the roll, for example `actor.rollSkill`. A hook takes the prepared formula and returns `false`, so dnd5e never rolls its own dice.
2. **`resolved-roll.mjs`** (`resolveNativeTerms`) feeds the physical values into each die, then adds the numbers in the formula.
3. It confirms that values, die sizes, counts and total all match. Any mismatch throws an error and nothing is posted.

Foundry only stores a die's `method` if that name is registered. `isDisplayMethod` in **`roll-adapter.mjs`** exists because an unregistered name reads back as empty.

## The other files

| File | Job |
|---|---|
| `attack-flow.mjs` | Counts the d20s needed, spots critical hits and natural 1s, picks the matching damage |
| `damage-roll.mjs` | Collects damage dice until the formula has all it needs |
| `linked-selection.mjs` | Builds the action dropdown from the selected token |
| `physical-binding.mjs` | Older fallback ways of placing physical values in a roll |
| `panel-placement.mjs` | Keeps one control panel above the live chat box |
| `lease.mjs` | Lets only one browser tab capture the dice |

## Changing things safely

- Panel layout is in `createPanel`, and its text is in `updatePanels`, both in `main.mjs`.
- Settings are in `register`, also in `main.mjs`.
- Run `node --test tests/*.test.mjs` after every change. `method-accessor.test.mjs` guards the modifier bug fixed in 1.2.4.
- If a dnd5e update breaks linked rolls, start with `captureNative`.
