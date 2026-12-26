# GoDice Free Roll
## Foundry VTT companion module — v1.3.0

Roll connected physical GoDice at the table, without requesting a roll in Foundry first. The module listens to the existing official GoDice connection, posts the exact detected values as a native Foundry ChatMessage, and supplies ordinary digital-display roll terms to Dice So Nice so it can render matching 3D dice. The chat entry is clearly labelled **GoDice — Physical Roll**.

This is a standalone module. It does not replace, fork, or modify the official GoDice module and does not open its own WebSocket or Bluetooth connection. It makes no new external requests. Keep the official GoDice mobile app and its module connected as before.

## Requirements

- Foundry VTT **version 14** (this build deliberately targets v14 only).
- Official **GoDice Bluetooth Dice** module, version 2.4 or later, active in the world.
- **Dice So Nice!**, active and working, for the 3D animation.
- Connected GoDice in the app on the phone and the official module configured with the phone's WebSocket URL.
- A modern browser with Web Locks support (Microsoft Edge or Chrome on the HTTPS Forge website). Use one active free-roll tab per browser and connection.

## Install on The Forge

1. Download the supplied GoDice-Free-Roll-v1.3.0.zip to the computer.
2. In the Forge dashboard, open **My Foundry / Games Configuration**.
3. Under **Table Tools**, choose **Summon Import Wizard**.
4. Select the ZIP from your computer as a local package. If offered, turn off **Install found packages from the Bazaar** for this upload; this is a custom package, not the official GoDice module.
5. Choose **Analyze**, confirm that the detected module is **godice-free-roll**, and complete the import.
6. Launch a test world, open **Game Settings → Manage Modules**, enable **GoDice Free Roll**, and save/reload.
7. Keep **GoDice Bluetooth Dice** and **Dice So Nice!** enabled. Do not disable the original GoDice integration.

If the wizard does not detect the ZIP, extract it into a folder named godice-free-roll and upload that folder instead. It contains module.json, scripts, styles, tests and documentation.

For a locally hosted Foundry installation, create Data/modules/godice-free-roll in the Foundry User Data folder and extract the ZIP into it, so the final path is Data/modules/godice-free-roll/module.json. Restart Foundry, activate in a test world.

Official Forge custom package guide:
https://forums.forge-vtt.com/t/how-to-upload-a-modified-version-of-a-module-system/10510

## First use

1. Verify the official GoDice integration is connected and that the phone app has the correct shell for each physical die.
2. Verify a regular Foundry-generated dice roll animates with Dice So Nice.
3. Find the new **Free roll OFF** button above chat input or navigate to **Configure Settings → Module Settings → GoDice Free Roll**.
4. For the first test, select **Self only** or use an empty test world. Leave grouping at **Each die**.
5. Enable **Free roll** and wait until the bar says **Connected**. This can take a moment as the browser obtains exclusive capture.
6. Without clicking any roll button in Foundry, roll one physical die. The chat entry should show the exact physical face and Dice So Nice should animate and land on that number.
7. Roll again with the same die, then roll a different die. Verify that each posts exactly once. To share rolls normally, select **Follow chat** or **Public**, depending on your desired visibility.

The default is OFF on first install so there are no unexpected public posts. Your choice is saved per Foundry client, and the module automatically resumes free rolling on future loads when previously enabled. No startup macro needed. If you previously tried the experimental macro, do not run that macro alongside this module.

## Recommended workflow

- Roll without requesting anything: leave Free roll ON. The result posts and animates automatically.
- Want regular digital roll buttons to remain one click? In **Core → Dice Configuration**, set the relevant dice to Foundry digital. Free rolling still works independently of those choices.
- Want to use the original GoDice prompts for attacks, saves, checks and damage? Keep the desired core dice providers set to GoDice. If a native resolver is waiting, this module lets it handle the physical roll instead of posting another chat roll.
- Use **Free roll OFF** for normal official-module behavior. This does not change your core dice configuration or disconnect the mobile app.

### Token-linked D&D5e rolls (new in v1.1)

1. Select exactly one owned PC or NPC token on the canvas.
2. In the new **chat action dropdown**, choose a skill, ability check, saving throw, or an attack or damage activity from that actor's items. Raw physical roll is the default.
3. For a check, save or attack, roll your physical d20. Its measured value is supplied to D&D5e's own roll calculation and native chat card. The skill menu displays the actor's assigned ability, including reassigned skills.
4. If the system requires additional physical d20s because of advantage, disadvantage, or a reroll, the panel says **Roll another d20**. Throw again. X cancels an incomplete roll.
5. Keep the action selected to repeat it. For damage rolls, see the next section. To reset or restore a selection when switching tokens, use **Configure Settings → Module Settings → GoDice Free Roll → When changing tokens**. Reset (default) selects Raw physical roll on every token change; Remember restores each individual token's last valid selection, on this client.
6. Selecting no token, multiple tokens, an unowned actor, or an unsupported system leaves raw rolling available.

The linked workflow is designed for the native D&D5e 5.3+/6.x roll-configuration API on Foundry 14. The actor's system calculates proficiency, expertise, ability modifiers, native effects and conditional bonuses; checks with extra bonus dice (such as Bless or Guidance) are refused, so use the normal sheet roll for those, while additional primary d20s require physical throws. Attack rolls use the native activity's configured/default ability, including spell attacks and finesse weapons. This is **an attack roll only**, not an item-use or damage automation: it does not expend ammunition, spell slots or resources, and does not invoke the system's post-use automation. Other modules that depend on the final native roll hooks may need explicit integration. For full resource-consuming item use, use the normal Foundry activity workflow. Damage rolls are available separately as described below. Native modifiers (such as minimum skill results) may adjust the effective number shown by the system. If the system cannot prepare or evaluate a valid physical roll, no replacement random d20 is posted.

### Linked damage rolls (new in v1.2)

Select an owned PC or NPC token and choose **Damage rolls** from the chat dropdown. All damage-bearing weapon, spell and NPC activities are listed separately from their attack rolls. Save-based damage spells (e.g. Fireball) are included even when no attack roll exists.

- The panel prepares the system's **actual native damage formula** and displays both the formula and the dice still required.
- Roll the indicated physical dice. For example, a sword with a configured 1d8 + 5 damage formula and a physical 6 posts **11 damage**. A Fireball requiring 8d6 posts only when all eight actual d6 results have arrived, including repeated throws of the same die.
- Mixed denominations are accepted in any denomination order. If multiple damage parts use the same denomination, roll each part's dice in the displayed formula order; the first results of that face are assigned to the first native part. Rerolls may need additional physical results of the same face. Different damage types remain independent native DamageRolls in the same chat message.
- The native formula supplies the ability, magical item bonus, damage bonuses, damage type and available rule modifiers. It does not add a damage ability bonus to a spell unless the system's configured formula calls for it.
- **Critical damage** is an explicit separate selection for eligible activities. It uses the native critical-damage rules (including configured critical settings and bonus dice). It is not inferred from a natural 20 because that would risk reusing a previous attack's critical state.
- For weapons with different native attack modes, explicit mode-specific damage choices are also available. The ordinary Damage option uses the most recent linked attack's valid ability/mode/ammunition when available, otherwise the activity's native last/default configuration. Explicit mode choices override the default.
- **Upcast spell damage** options are available for leveled spells whose native damage parts specify slot-level scaling. Select the desired casting level (up to 9); the regular damage choice uses the native base/current scaling. Cantrips retain native character-level scaling. Spell slots are not consumed.
- The selected damage action stays active after a completed roll so you can repeat it without another click. Change the dropdown to Raw to roll unrelated dice. Wrong denominations are ignored with a warning. Use X to cancel partially collected damage. An incomplete roll expires after 45 seconds of inactivity; switching tokens or actions, changing targets, editing the actor, or starting a native requested roll discards the pending damage.
- This remains a **roll-only** companion: no automatic application of damage to targets, consumption of spell slots, ammunition, item charges or other resources. Native damage chat cards retain damage types and the normal D&D5e controls; ordinary damage application and saving throw handling remain the GM/system's responsibility.
- Only supported ordinary physical dice and native flat dice formulas with deterministic arithmetic are bound. Purely fixed damage, unsupported nested/random formula structures, unsupported denominations and excessive requests are directed to the regular Foundry workflow. All required damage dice must be physically rolled; no random fallback is substituted. Rerolls and other native rules can change the effective shown result, as in regular D&D5e rolls.

Raw rolling remains available in other game systems. Linked checks/attacks accept d20s; linked damage accepts the dice specified by the selected activity.

## Controls

| Control | Behaviour |
|---|---|
| Free roll ON/OFF | Enable or disable automatic physical chat rolls on this client. |
| Follow chat | Use Foundry's current visibility mode at the time of the physical roll. |
| Public | Everyone with access to the chat sees the roll; their DSN clients respect their own animation settings. |
| GM only | Use the normal Foundry GM visibility mode. |
| Blind GM | Use Foundry's blind visibility mode. You can still see the physical die on the table, so it is not truly blind to you. |
| Self only | Private rehearsal/testing, visible only to you. |
| Each die | Each finished die posts immediately. The default. |
| Group 0.5s / 1s / 1.5s / 2.5s | Merge different dice settling within a quiet interval into one formula and sum. A repeat throw of the same physical die starts another batch. |
| Action dropdown | Raw physical roll, or a token's skill check, ability check, saving throw, individual attack or damage activity. |
| X (while queued) | Discard buffered dice or an unfinished linked check/damage roll. |

Settings also allow current token / active speaker versus user-name speaker, hiding the chat control bar, and a GM world setting permitting players to enable their own free rolls. The player setting is a cooperation control, not an anti-cheat system.

If Foundry's current mode is not a recognized dice visibility mode (for example IC), Follow chat uses Self only as a safe fallback. Buffered rolls are discarded when privacy/speaker, native roll state, capture status, or free-roll preferences change. An already-sent chat message cannot be recalled automatically.

## Dice and grouping limitations

The capture recognizes ordinary numeric D4, D6, D8, D10, D12, D20 and D100 payloads with a reported value in the valid range. It preserves each received value without rolling a replacement number. D100 percentile tens/ones pairing is not automatically inferred; notably a 00/0 payload is rejected, not silently converted. Test your phone app's actual shell reporting first. If you use a two-die percentile convention, use the official requested-roll flow until a dedicated pairing rule is agreed.

Grouping is optional and based on the idle period after a result. It is not a guarantee of simultaneous physical release, and rolls that settle farther apart can become separate messages. Repeated identical end events from the same physical ID are suppressed briefly unless a new start is seen. Results without a die ID cannot receive the same deduplication guarantee.

Dice So Nice animation depends on the viewing client's enabled settings, supported dice denominations and renderer. The module labels the real physical source and uses standard roll terms to avoid the interactive-dice animation exclusion. It asks DSN not to request a second interactive virtual throw. It does not inject a separate animation call that would risk duplicate animations. If DSN is not active, the validated chat result can still post.

## Troubleshooting

**Version 1.2.1 hotfix (included):** The reported "Native evaluation did not preserve physical dice" error could occur because Foundry rebuilt a native dice term during evaluation. The linked adapter now validates the measured face values instead of requiring the same term object; it uses pre-cast terms, a scoped documented native dice fulfillment method, or a verified serialized native result for simple additive formulas. No incorrect replacement result is posted. Native dice rules remain responsible for any allowed result changes. If an error remains, the notification and console identify its preparation, binding or publication stage; the module API status also includes the most recent error.

The controls now belong to one live chat input. When switching from floating chat to the sidebar chat, the same control is moved to the sidebar; any duplicate or orphan controls are removed. No separate overlay should remain over the hotbar.

**Version 1.2.2 visibility hotfix (included):** All physical rolls (raw, checks, saves, attacks and damage) use the same final chat-recipient policy. Explicit Public, GM only, Blind GM and Self only override Foundry’s current chat mode; Follow chat still mirrors it. Changes are applied immediately, saved in sequence, and cancel queued rolls when the effective privacy mode changes. If restricted recipients cannot be resolved, the roll is not posted rather than falling back to public. The dropdown does not submit Foundry’s own chat form.

**Version 1.3.0 attack flow:** After a linked attack posts, the selector moves to that attack's damage, using critical damage on a critical hit, and returns to the attack once damage posts. Press **Missed — back to attack** to skip damage. A natural 1 stays on the attack. Upcast spell damage must still be chosen by hand. Turn this off with the **Attack leads to damage** setting.

**Advantage and disadvantage:** The panel states how many d20s the selected check needs. With two, both physical dice are thrown and one combined result is posted. Use the d20 mode selector to override the sheet for the current action.

**Version 1.2.4 linked-roll fix:** Linked rolls failed with "Isolated native die did not retain the measured results" because the module required a "digital" method label that Foundry does not store. The measured values were correct. The label is no longer required; values, die sizes, counts and totals are still checked.

**Version 1.2.3 linked-roll hotfix:** The enclosing Foundry Roll evaluator no longer receives an injected d20 or damage die. The selected D&D5e action supplies its configured native terms; this version resolves the dice in isolation, calculates the deterministic remainder and restores the completed native roll. If native restoration or native chat preparation fails, the module may post a clearly labelled compatibility card instead, preserving the measured dice and total. A compatibility card does not provide native attack/damage automation (such as applying damage). Complex random formula terms, including an additional random bonus die on a linked d20 check, are not supported by the linked selector; use the normal sheet roll for those. For ordinary positive dice plus a flat modifier, the final compatibility fallback uses the same core construction as the raw roll. It never retries a failed actual chat creation.

Keep the mobile GoDice app open and in the foreground during tests. Minimizing it can close the official GoDice WebSocket, independently of the companion. The official GoDice 2.4 null-close console error is not patched by this companion.

If the panel says "Waiting for GoDice connection", keep the phone app open, ensure the official GoDice module is connected and refresh the world. The official v2.4 connection-close bug is not patched by this module; a failing official connection should be corrected upstream.

If the panel says "Waiting for capture access", close other Foundry tabs using the same phone address or disable free rolling in them. Browser-local Web Locks prevent duplicate capture by cooperating tabs in the same browser origin. Separate browsers or machines do not share this lock, so do not enable the same mobile connector on multiple independent clients.

If the bar does not appear due to a Foundry UI build or a chat replacement module, use Configure Settings, or inspect status in the dev console:

```js
game.modules.get("godice-free-roll").api.status()
```

The API also exposes enable(), disable(), toggle(), discard(), availableActions(), setVisibility(mode) and selectAction(id). Status includes module, system and Foundry version when available. No private endpoint or die values are included in status.

If results do not animate, first verify Dice So Nice works on a normal digital roll and that its dice visibility is not hidden. Also test the supplied module with only GoDice, Dice So Nice and this companion enabled. Check the console for [GoDice Free Roll] errors. Do not weaken browser security settings for this companion.

If a verified physical chat result cannot be created, the module refuses to post a replacement random roll. Report the console error with your Foundry version, game system, GoDice and Dice So Nice versions and shell type.

## Acceptance test in the actual world

- [ ] Install in a test world and verify all three modules are enabled.
- [ ] Enable Self only and roll a D6/D20 once: exact face appears once in chat and on the DSN model.
- [ ] Roll the same die twice, including equal results: two physical throws, two messages.
- [ ] Switch to public and confirm a second player with DSN enabled sees the matching animation.
- [ ] Switch to GM-only and blind: confirm a non-GM client cannot see the protected result or animation.
- [ ] Set grouping to 1s; roll distinct dice together, verify the sum and all individual faces.
- [ ] Select an owned character, select Stealth (Dexterity), physically roll a d20, and verify the total matches the sheet.
- [ ] Reassign a skill's ability, reopen the dropdown, and verify its new ability and modifier.
- [ ] Select an NPC attack and verify its attack bonus and exact physical d20. Confirm no ammo or other resources are consumed.
- [ ] Give an actor native advantage/disadvantage, verify the module waits for two actual d20 results and preserves the correct kept/discarded result.
- [ ] Switch between tokens in Reset and Remember modes, including during an unfinished advantage roll. Verify the prior token's roll is discarded.
- [ ] Select a weapon's normal damage and roll its physical dice; verify the total and damage type match the sheet formula.
- [ ] Select critical damage and verify the number of physical dice matches the native critical mode.
- [ ] Select a mixed-damage weapon/spell; roll each required denomination and verify one chat card appears only upon completion.
- [ ] Select a save-based damage spell and an upcast version; verify its native formula, damage type and dice count.
- [ ] Switch token during partial damage, then select damage on another token; verify old values cannot leak into the new roll.
- [ ] Test wrong denominations, rerolls, the discard button, and GM/blind damage visibility.
- [ ] Trigger a native requested GoDice roll; verify no duplicate free-roll message.
- [ ] Turn off Free roll, roll a die, and confirm no free-roll message appears.
- [ ] Refresh and verify the chosen enabled preference is retained.
- [ ] Open a second Foundry tab and confirm only one cooperating tab has capture access.
- [ ] Disconnect/reconnect the official GoDice app and verify the status and resume behavior.

## Development and verification

The package contains the original companion source and self-contained tests (Node.js 24 used). No npm dependency installation is needed.

```sh
node --test tests/*.test.mjs
```

The capture engine, duplicate handling, grouping, privacy modes, exact-result roll construction/fallback and tab lock behavior were tested using unit tests and a simulated Foundry v14 environment (78 tests). The new linked feature also has tests for assigned ability mapping, actor-specific actions, token reset/remember and stale-roll cancellation, native capture isolation, physical advantage/disadvantage/rerolls, restricted chat rolls, native damage formula capture, multi-part and mixed face damage, critical dice, bonus modifiers, wrong dice, upcast and weapon mode choices, stale damage end-to-end simulated linked damage, replacement of native dice term objects during evaluation, native fulfillment and serialized fallback, detached dice evaluation without invoking the enclosing evaluator, native and core restoration failures, exact positive and negative flat modifiers, single-panel movement between chat containers, and all five visibility choices even with conflicting core chat settings, rapid mode changes, and missing GM recipients. The package targets Foundry v14; it has **not** been exercised against the actual Foundry runtime, your Forge world, a connected GoDice device or a live Dice So Nice renderer. Live hardware, popup placement, installed game-system interaction and visibility/animation tests remain necessary before live sessions. The manifest does not claim a verified core version for this reason.

API references consulted:
- https://github.com/foundryvtt/dnd5e/tree/release-6.1.0/module/dice
- https://github.com/foundryvtt/dnd5e/tree/release-5.3.0/module/dice
- https://foundryvtt.com/packages/godice
- https://github.com/ParticulaCode/FoundryVTT-GoDice/blob/main/scripts/dice-connection.mjs
- https://github.com/ParticulaCode/FoundryVTT-GoDice/blob/main/scripts/godice.mjs
- https://foundryvtt.com/api/v14/classes/foundry.dice.Roll.html
- https://foundryvtt.com/api/v14/classes/foundry.dice.terms.Die.html
- https://foundryvtt.com/api/v14/classes/foundry.documents.ChatMessage.html
- https://riccisi.gitlab.io/foundryvtt-dice-so-nice/api/integration/
- https://riccisi.gitlab.io/foundryvtt-dice-so-nice/api/interactive-throws/

Unofficial private companion. GoDice and Dice So Nice are independently maintained packages.
