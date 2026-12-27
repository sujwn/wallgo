![Main menu of The WallGo, with a game being played on the wooden board beside it](assets/screenshot-menu.png)

> **The WallGo** is a territory strategy game for 2–4 players in the browser. Move a stone, build a wall, and close off more of the board than anyone else.

## Features

- **Single Player** against bots at three levels
- **Multiplayer** on one shared screen
- **Play Online** in private rooms, joined by a shared link or a 6-character Room ID, no account needed
- **Three grids:** 7×7, 11×11 and 13×13, with more stones on the larger ones
- **Five board styles:** classic wood, basic (the look of the logo), glossy lacquer, and a white or black digital display. Everyone chooses their own, also in an online game, or gets a random one every match
- **Any device:** phones, tablets and computers, with mouse, touch, or keyboard alone
- **English and Korean**, light and dark theme

## Game Overview

**Goal.** Close off more of the board than anyone else. Every cell in an area that holds only your stones is worth 1 point.

**Setup.** Players place their stones one at a time: first in turn order, then in reverse order, and so on until every stone is down. With two players on 7×7, two stones each are already on the board.

| Stones per player | 7×7 | 11×11 | 13×13 |
|---|---|---|---|
| 2 players | 4 | 4 | 5 |
| 3 or 4 players | 2 | 3 | 4 |

**Your turn.** You have 90 seconds for two steps:

1. Move one of your stones up to 2 cells, or leave it where it is. It can turn a corner, but not cross a wall or pass through another stone.
2. Build a wall on a free side of that stone's cell. Nobody can cross it, you included.

**Breaking a wall.** With three or four players, everyone can remove one wall next to their own stones, once per game.

**End.** The game ends as soon as no area holds stones of more than one player. Most points wins.

The full rules and all controls are in the game under Help.

## How it is Built

The browser draws the game, and the same rules run on both sides: in the browser for games on one device, and on the server for online rooms.

| Folder | What it does |
|---|---|
| `shared/` | The rules, the bots and the online messages. Plain TypeScript without any browser code, used by both sides |
| `client/` | The board, the interface, sound and translations. Bots think in a Web Worker |
| `server/` | Rooms, turn timers and reconnecting. It checks every move, so a changed client cannot cheat. Runs on Cloudflare or with Node.js |
| `scripts/` | Tools for checking and measuring |
| `assets/` | The original font files, the logo and the picture above. The game itself uses what is in `client/public/` |

There is no database. Settings and the display name stay in the player's browser, and rooms disappear after 30 idle minutes. On Cloudflare, rooms are also saved until then, so online games survive a restart.

### Run it

You need [Node.js](https://nodejs.org) 22.19 or newer.

```sh
git clone https://github.com/sujwn/wallgo.git
cd wallgo
npm install
npm run dev
```

Open the address it prints. Online rooms work here too, so no second command is needed.

To try it on a phone in the same network, run `npm run dev -- --host` and open the "Network" address on the phone.

### Commands

| Command | What it does |
|---|---|
| `npm test` | Runs all unit tests |
| `npm run typecheck` | Checks the types |
| `npm run screenshots` | Plays the game in a real browser at five screen sizes, checks layout and accessibility, and saves pictures in `screenshots/`. Needs Chrome or Edge |
| `npm run deploy` | Builds the game and puts it on Cloudflare |
| `npm run arena -- hard,medium 40` | Lets bots play each other, here 40 games, to compare their strength |
| `npm run fonts` | Rebuilds the font files. Needed after adding text with new characters; a test tells you when |

## Tech Stack

| Part | Built with |
|---|---|
| Language | [TypeScript](https://www.typescriptlang.org), in strict mode |
| Board | [Three.js](https://threejs.org) |
| Interface | HTML and CSS, without a framework |
| Online rooms | WebSockets, on [Cloudflare Workers](https://workers.cloudflare.com) with Durable Objects, or on [Node.js](https://nodejs.org) with [ws](https://github.com/websockets/ws) |
| Build | [Vite](https://vite.dev) |
| Tests | [Vitest](https://vitest.dev), [Playwright](https://playwright.dev) and [axe-core](https://github.com/dequelabs/axe-core) |

## Credits

- Based on the game Wall Go, as played in season 2 of the Netflix show *The Devil's Plan*. This is an independent project with no connection to Netflix or the show. [This guide](https://www.puzzlthink.com/en/wallgo/guide) helped with the rules.
- The fonts are reduced copies of [Sunghyun Sans](https://github.com/anaclumos/sunghyun-sans) and, for Korean letters, [Pretendard](https://github.com/orioncactus/pretendard).

## License

The code is under the [MIT License](LICENSE).
The fonts have their own license, the [SIL Open Font License](client/public/fonts/OFL.txt).
