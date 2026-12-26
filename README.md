# GoDice Free Roll
## Private Foundry VTT companion module — v1.0.0

Roll connected physical GoDice at the table, without requesting a roll in Foundry first. The module listens to the existing official GoDice connection, posts the exact detected values as a native Foundry ChatMessage, and supplies ordinary digital-display roll terms to Dice So Nice so it can render matching 3D dice. The chat entry is clearly labelled **GoDice — Physical Roll**.

This is a standalone module. It does not replace, fork, or modify the official GoDice module and does not open its own WebSocket or Bluetooth connection. It makes no new external requests. Keep the official GoDice mobile app and its module connected as before.

## Requirements

- Foundry VTT **version 14** (this build deliberately targets v14 only).
- Official **GoDice Bluetooth Dice** module, version 2.4 or later, active in the world.
- **Dice So Nice!**, active and working, for the 3D animation.
- Connected GoDice in the app on the phone and the official module configured with the phone's WebSocket URL.
- A modern browser with Web Locks support (Microsoft Edge or Chrome on the HTTPS Forge website). Use one active free-roll tab per browser and connection.

## Install on The Forge

1. Download the supplied GoDice-Free-Roll-v1.0.0.zip to the computer.
2. In the Forge dashboard, open **My Foundry / Games Configuration**.
3. Under **Table Tools**, choose **Summon Import Wizard**.
4. Select the ZIP from your computer as a local package. If offered, turn off **Install found packages from the Bazaar** for this upload; this is a custom package, not the official GoDice module.
5. Choose **Analyze**, confirm that the detected module is **godice-free-roll**, and complete the import.
6. Launch a test world, open **Game Settings → Manage Modules**, enable **GoDice Free Roll**, and save/reload.
7. Keep **GoDice Bluetooth Dice** and **Dice So Nice!** enabled. Do not disable the original GoDice integration.

If the wizard does not detect the ZIP, extract it locally and upload the contained godice-free-roll folder instead. The folder contains module.json, scripts, styles, tests and documentation.

For a locally hosted Foundry installation, extract the ZIP into the Foundry User Data folder's Data/modules directory so the final path is Data/modules/godice-free-roll/module.json. Restart Foundry, activate in a test world.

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

Free rolls are raw dice, not character-sheet attacks, saves or damage calculations. The hardware cannot infer which action, ability, target, advantage, or modifier you meant. Use ordinary sheet/chat rolls for that automation.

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
| X (while queued) | Discard buffered dice before they post. |

Settings also allow current token / active speaker versus user-name speaker, hiding the chat control bar, and a GM world setting permitting players to enable their own free rolls. The player setting is a cooperation control, not an anti-cheat system.

If Foundry's current mode is not a recognized dice visibility mode (for example IC), Follow chat uses Self only as a safe fallback. Buffered rolls are discarded when privacy/speaker, native roll state, capture status, or free-roll preferences change. An already-sent chat message cannot be recalled automatically.

## Dice and grouping limitations

The capture recognizes ordinary numeric D4, D6, D8, D10, D12, D20 and D100 payloads with a reported value in the valid range. It preserves each received value without rolling a replacement number. D100 percentile tens/ones pairing is not automatically inferred; notably a 00/0 payload is rejected, not silently converted. Test your phone app's actual shell reporting first. If you use a two-die percentile convention, use the official requested-roll flow until a dedicated pairing rule is agreed.

Grouping is optional and based on the idle period after a result. It is not a guarantee of simultaneous physical release, and rolls that settle farther apart can become separate messages. Repeated identical end events from the same physical ID are suppressed briefly unless a new start is seen. Results without a die ID cannot receive the same deduplication guarantee.

Dice So Nice animation depends on the viewing client's enabled settings, supported dice denominations and renderer. The module labels the real physical source and uses standard roll terms to avoid the interactive-dice animation exclusion. It asks DSN not to request a second interactive virtual throw. It does not inject a separate animation call that would risk duplicate animations. If DSN is not active, the validated chat result can still post.

## Troubleshooting

If the panel says "Waiting for GoDice connection", keep the phone app open, ensure the official GoDice module is connected and refresh the world. The official v2.4 connection-close bug is not patched by this module; a failing official connection should be corrected upstream.

If the panel says "Waiting for capture access", close other Foundry tabs using the same phone address or disable free rolling in them. Browser-local Web Locks prevent duplicate capture by cooperating tabs in the same browser origin. Separate browsers or machines do not share this lock, so do not enable the same mobile connector on multiple independent clients.

If the bar does not appear due to a Foundry UI build or a chat replacement module, use Configure Settings, or inspect status in the dev console:

```js
game.modules.get("godice-free-roll").api.status()
```

The API also exposes enable(), disable(), toggle() and discard(). No private endpoint or die values are included in status.

If results do not animate, first verify Dice So Nice works on a normal digital roll and that its dice visibility is not hidden. Also test the supplied module with only GoDice, Dice So Nice and this companion enabled. Check the console for [GoDice Free Roll] errors. Do not weaken browser security settings for this companion.

If a verified physical chat result cannot be created, the module refuses to post a replacement random roll. Report the console error with your Foundry version, game system, GoDice and Dice So Nice versions and shell type.

## Acceptance test in the actual world

- [ ] Install in a test world and verify all three modules are enabled.
- [ ] Enable Self only and roll a D6/D20 once: exact face appears once in chat and on the DSN model.
- [ ] Roll the same die twice, including equal results: two physical throws, two messages.
- [ ] Switch to public and confirm a second player with DSN enabled sees the matching animation.
- [ ] Switch to GM-only and blind: confirm a non-GM client cannot see the protected result or animation.
- [ ] Set grouping to 1s; roll distinct dice together, verify the sum and all individual faces.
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

The capture engine, duplicate handling, grouping, privacy modes, exact-result roll construction/fallback and tab lock behavior were tested using unit tests and a simulated Foundry v14 environment. The package targets Foundry v14; it has **not** been exercised against the actual Foundry runtime, your Forge world, a connected GoDice device or a live Dice So Nice renderer. Live hardware, popup placement, installed game-system interaction and visibility/animation tests remain necessary before live sessions. The manifest does not claim a verified core version for this reason.

API references consulted:
- https://foundryvtt.com/packages/godice
- https://github.com/ParticulaCode/FoundryVTT-GoDice/blob/main/scripts/dice-connection.mjs
- https://github.com/ParticulaCode/FoundryVTT-GoDice/blob/main/scripts/godice.mjs
- https://foundryvtt.com/api/v14/classes/foundry.dice.Roll.html
- https://foundryvtt.com/api/v14/classes/foundry.dice.terms.Die.html
- https://foundryvtt.com/api/v14/classes/foundry.documents.ChatMessage.html
- https://riccisi.gitlab.io/foundryvtt-dice-so-nice/api/integration/
- https://riccisi.gitlab.io/foundryvtt-dice-so-nice/api/interactive-throws/

Unofficial private companion. GoDice and Dice So Nice are independently maintained packages.
