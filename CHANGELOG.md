# Changelog

## 1.2.0 — token-linked physical damage candidate
- Damage selector for weapons, spells, save activities and NPC damage actions.
- Native D&D5e damage formulas and typed damage cards; configured ability, magical and other applicable bonuses.
- Formula preview and remaining-dice tracking; all required damage dice use real physical values.
- Normal and critical damage, configured weapon modes, and upcast spell scaling.
- Mixed dice, native rerolls, fixed components, and safe cancellation of partial rolls.
- All 47 simulated/unit tests passed; actual Foundry, GoDice and DSN validation remains required.

## 1.1.0 — token-linked roll candidate
- Chat action selector for owned PC/NPC tokens: raw, skill, ability, saving throw, and item attack activity.
- Skill labels and calculations use assigned ability from live actor data.
- Configurable reset or remember per individual token.
- Use native D&D5e configuration and physical d20 values; support physical advantage/disadvantage and rerolls.
- Cancel stale rolls on token/action changes; retain native chat cards, DSN display and visibility.
- Linked attacks are roll-only; full resource and damage automation remains in ordinary item use.
- 33 simulated/unit tests passed; hardware and live Foundry checks remain open.

## 1.0.0 — initial private candidate
- Direct physical rolls via the official GoDice roll event.
- Native chat roll preserving and validating all measured faces, with Dice So Nice display integration.
- Per-client enable preference and control bar.
- Optional timed grouping and discard capability.
- Follow-chat/public/GM/blind/self visibility.
- Standard requested-roll priority, deduplication and browser-tab capture protection.
- Fail-closed roll conversion, connection diagnostics, and developer tests.
