<p align="center"><img src="assets/cover.svg" width="320" alt="A crimson d20 sending its result to a chat bubble that adds a modifier"></p>

# GoDice Free Roll

**An unofficial add-on for the official [GoDice Bluetooth Dice](https://foundryvtt.com/packages/godice) module for Foundry VTT.** Throw your physical GoDice whenever you like and the result goes straight to chat, with no roll request first.

[![Website](https://img.shields.io/badge/Website-Pacts%20%26%20Polyhedrals-8f1026?style=for-the-badge)](https://pacts-and-polyhedrals.github.io/pacts/)
[![Patreon](https://img.shields.io/badge/Patreon-Support%20Us-F96854?style=for-the-badge&logo=patreon)](https://www.patreon.com/cw/pactsandpolyhedrals)
[![YouTube](https://img.shields.io/badge/YouTube-Watch-FF0000?style=for-the-badge&logo=youtube)](https://www.youtube.com/@pactsandpolyhedrals)
[![Book a Game](https://img.shields.io/badge/StartPlaying-Book%20a%20Game-4ADE80?style=for-the-badge)](https://startplaying.games/gm/dmasmo)

> Not made, endorsed or supported by Particula, the makers of GoDice. Please report problems with this add-on [here](https://github.com/macv0223/godice-free-roll/issues), not to them.

## What it does

- **Free rolls:** any connected d4 to d20, or a d100 value, posts to chat when it lands. This works in any game system.
- **D&D 5e rolls:** select a token, pick a skill, ability check, save, attack or damage roll, then throw. The system adds the modifiers.
- **Attack to damage:** after an attack posts, the panel moves to that attack's damage. A critical hit selects critical damage.
- **Advantage and disadvantage:** the panel says how many d20s to throw. You can override the sheet.
- **Privacy:** follow chat, public, GM only, blind GM or self only.
- **Grouping:** optionally combine dice that land close together.

Every number comes from your physical dice. If a roll cannot be built from them, nothing is posted.

## What it needs

| Requirement | Version |
|---|---|
| Foundry VTT | 14 |
| [GoDice Bluetooth Dice](https://foundryvtt.com/packages/godice) (official module) | 2.4 or later |
| Physical GoDice and the GoDice phone app | Connected to the official module |
| D&D 5e system | 5.3 or later, only for checks, attacks and damage |
| Dice So Nice! | Optional, for 3D dice |
| Browser | Chrome or Edge on an HTTPS address or localhost |

## Install

In Foundry, open **Add-on Modules → Install Module** and paste this manifest URL:

```
https://github.com/macv0223/godice-free-roll/releases/latest/download/module.json
```

Then enable **GoDice Free Roll** and **GoDice Bluetooth Dice** in your world.

## First roll

1. Connect your dice through the official GoDice module.
2. Press **Free roll OFF** above the chat box to turn it on, and wait for **Connected**.
3. Throw a die.

For D&D 5e, select one token you own and choose an action from the dropdown before you throw.

## Good to know

- Checks with an extra bonus die, such as Bless or Guidance, are refused. Use the character sheet for those.
- It only rolls. It does not spend ammunition or spell slots, or apply damage.
- After an attack, wait for the panel to switch before throwing damage dice. Press **Missed — back to attack** to skip damage.
- For upcast spells, choose the damage level yourself.
- Percentile pairs (d10 plus d00) are not combined.
- An unfinished roll expires after 45 seconds.
- Use one Foundry tab per set of dice.

## If something goes wrong

- **"Waiting for GoDice connection":** keep the phone app open and in front, then refresh Foundry.
- **"Waiting for capture access":** close other Foundry tabs.
- **A roll fails:** the notification names the reason. Include it in your [issue](https://github.com/macv0223/godice-free-roll/issues), along with the output of `game.modules.get("godice-free-roll").api.status()` from the browser console.

## Development

[How it works](docs/HOW-IT-WORKS.md) explains the code. Run the tests with `node --test tests/*.test.mjs`. No packages to install.

## Credits

Made by **Asmo, Pacts & Polyhedrals (Ben Vale)**. GoDice is a product of Particula. Dice So Nice! is a separate module by its own authors. Not affiliated with Particula, Foundry Gaming or Wizards of the Coast.

## License

Open source under the [Apache License 2.0](LICENSE). You may use, change and share it, including commercially. If you share it or a version based on it, keep the [NOTICE](NOTICE) credit to **Asmo, Pacts & Polyhedrals (Ben Vale)**, include the license, and say which files you changed.

The license does not cover the Pacts & Polyhedrals name or branding beyond giving that credit.
