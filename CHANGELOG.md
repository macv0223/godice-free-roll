# Changelog

## 1.3.3 — simpler messages
- Replace the many pop-up messages with eight short ones in the author's wording.
- Remove settings hints that repeated the setting names.
- No change to how dice are rolled.

## 1.3.2 — author wording
- Use the author's own description, button text and messages.
- Show a short message when a roll fails, and keep the technical reason in the browser console.
- Remove two hover tips.
- No change to how dice are rolled.

## 1.3.1 — first public release
- Add module artwork, author links, issue tracker and requirements to the manifest.
- Install and update from GitHub releases instead of the main branch.
- Release under the Apache License 2.0, with a NOTICE file carrying the author credit.
- Rewrite the README for public use and add a guide to the code.
- No change to how dice are rolled.

## 1.3.0 — attack to damage, and clear advantage prompts
- After a linked attack posts, switch to that attack's damage, matching its weapon mode, ability and ammunition, and prompt for the dice. Return to the attack when damage posts.
- A critical hit (using the attack's own critical range) selects critical damage. A natural 1 stays on the attack. "Missed — back to attack" skips damage. Blind rolls by players do not reveal either outcome.
- Show how many d20s a check needs before it is rolled, and say so when a first die is held for advantage or disadvantage. Previously the first die appeared to be stuck.
- Add a d20 mode selector: from sheet, normal, advantage or disadvantage. It resets when the action or token changes.
- Add the "Attack leads to damage" client setting, on by default.
- 78 automated tests pass; live Foundry and connected hardware retesting is still required.

## 1.2.4 — linked rolls: measured die now joins its modifier
- Fix "Isolated native die did not retain the measured results" on every linked check, save, attack and damage roll. The module labelled dice with a "digital" fulfillment method and required it to read back. Foundry only stores registered method names, so the label was dropped and every correct result was rejected.
- Still refuse any changed value, die size, result count or total, and any die still awaiting manual or Bluetooth input.
- Replace the single catch-all message with one naming the failed check.
- Add regression tests using a die that drops unregistered methods, as live Foundry does.
- 74 automated tests pass; live Foundry and connected hardware retesting is still required.

## 1.2.3 — detached native dice resolution
- Address the live “Native roll did not use all physical results” failure by resolving captured dice terms before rebuilding the completed roll, without running the enclosing native evaluator.
- Preserve native numeric modifiers, advantage, disadvantage, native rerolls, minimums, critical damage and typed damage components.
- Use an explicitly labeled generic compatibility card if the native subclass or prepare-only message builder cannot restore the verified result. Ordinary flat formulas can use the existing core raw-roll adapter with a numeric modifier. Compatibility cards do not expose native attack/damage automation.
- Reject additional random bonus dice in a linked d20 check instead of silently rolling them digitally.
- Retain prior visibility and single-panel fixes; expose installed versions in status.
- All 68 automated tests pass; live Foundry and connected hardware are still unverified.

## 1.2.2 — all visibility modes hotfix
- Include the 1.2.1 linked dice and single-panel fixes.
- Explicitly apply a common visibility policy to raw, linked and damage messages; preserve exact physical rolls and native message metadata.
- Make visibility selection immediate, persist rapid changes in order, and isolate dropdown events from Foundry chat forms.
- Fail closed if a restricted user or GM recipient list cannot be resolved.
- 62 automated tests pass, including all five visibility choices; live Foundry and hardware retesting remains required.

## 1.2.1 — linked roll and chat layout hotfix
- Address the reported native physical-dice verification error: tolerate Foundry rebuilding roll terms by validating exact measured values, using pre-cast dice or a temporary native fulfillment method.
- Add a verified serialization fallback for unmodified additive native damage/check/attack formulas.
- Retain native metadata and privacy through chat preparation, with no duplicate create attempt.
- Move one persistent panel to the live chat input and remove orphan panels during sidebar transitions.
- Include specific error stages and details rather than a generic failure notification.
- 56 automated tests pass, including simulated term replacement and floating/sidebar chat transitions. Live retest remains required.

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
