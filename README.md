# Tetris

Play in your browser, with keyboard, controller, or touch controls.

Start a game, clear lines, and keep your best score on the device. The game
uses plain JavaScript. A small Node server (`node:http`, no framework) serves its files.

## Run Locally

Requires Node.js 26.15.1 and the npm version pinned in `package.json`. Node 26 comes with npm 11, so install the pinned npm before installing dependencies.

```sh
npm install --global "npm@$(node -p 'require("./package.json").engines.npm')"
npm install
npm run build
npm start
```

`npm start` serves the built `dist` folder, so run `npm run build` first or every page returns 404. The build refuses to run again while `dist` exists, so run `npm run clean` before rebuilding. It deletes only the `dist` folder. Lint and typecheck also read `dist`, so run the build before them on a fresh clone. To serve the source `public` folder for the browser tests, run `node index.js --source-test`. After `npm start`, the release service worker keeps serving the old build on localhost, even with `--source-test`. Use a different `PORT` for `--source-test`, or unregister the worker, and reload twice after a rebuild.

Then open http://localhost:4000. Set the `PORT` environment variable to use a different port.

## Deployment

The game is fully static. The build writes the release to `dist` (`scripts/generate-release.mjs`). On every push to `main`, `.github/workflows/pages.yml` runs the unit and browser tests, and after it succeeds `.github/workflows/request-site.yml` asks the separate site repository to publish that commit. The site checks the commit again and publishes it only if those checks pass and the latest test run for its own `main` commit succeeded. A Tetris change reaches the live site only through a successful site publish with that revision. A push to the site's own `main` branch also starts a release. This repository does not publish to GitHub Pages.

## Features

- 10 by 20 board with a ghost piece showing where the current piece will land
- 7 bag randomizer so every piece appears once per bag
- Super Rotation System wall kicks
- Hold piece (once per drop) and a preview of the next three pieces
- Lock delay of 0.5 seconds from the moment a piece comes to rest, reset by moving on the surface up to 15 times
- Scoring of 100, 300, 500 and 800 points for 1 to 4 lines
- Level rises every 1000 points, speeding up gravity from 0.7s down to 0.25s per row
- High score and paused games are saved in `localStorage`, so you can continue later
- The game pauses automatically when the tab is hidden
- New Game on the pause screen asks before giving up the current game and starting another
- Controllers rumble when a piece lands, when lines clear and at Game Over
- Installable as an app: use Add to Home Screen (iPhone, Android) or the install button in the address bar (desktop Chrome and Edge) to play full screen without the browser bar, even offline

## Controls

### Keyboard

| Action                  | Keys                         |
| ----------------------- | ---------------------------- |
| Move left / right       | A / D or Left / Right arrows |
| Rotate clockwise        | W or Up arrow                |
| Rotate counterclockwise | Z                            |
| Soft drop               | S or Down arrow              |
| Hard drop               | Space                        |
| Hold                    | H                            |
| Pause                   | P or Esc                     |
| New game                | Enter                        |
| Continue saved game     | C                            |

Holding a move key repeats the move (167ms delay, then every 33ms). Holding soft drop drops a row at once, then every 50ms. On the pause screen, New Game asks first with Cancel selected, so pressing Enter twice keeps the game. The hold box can also be reached with Tab, then pressed with Enter or Space.

### Gamepad

Any controller with the standard mapping works through the Gamepad API.

| Action                  | Input                                                                 |
| ----------------------- | --------------------------------------------------------------------- |
| Move left / right       | Left stick or directional pad                                         |
| Soft drop               | Left stick or directional pad down                                    |
| Hard drop               | A or directional pad up                                               |
| Rotate clockwise        | B or right shoulder (RB)                                              |
| Rotate counterclockwise | Left shoulder (LB)                                                    |
| Hold                    | X                                                                     |
| Continue saved game     | Y                                                                     |
| Pause or new game       | Menu / Start                                                          |
| New game                | View / Select (on the pause screen, then A to confirm or B to cancel) |

The controller rumbles when a piece you played with it lands, clears lines or ends the game. This needs a controller and a browser that support rumble. Safari does on Mac, but not on iPhone or iPad.

### Touch and mouse

- Drag sideways on the board to move the piece
- Drag down to soft drop
- Tap the board to rotate
- Press and hold still on the board for half a second to hard drop
- Tap the hold preview to hold
- Use the on-screen buttons for new game, continue and pause

The game limits page zoom during play so quick taps rotate pieces without
zooming the board. If Safari zooms in anyway or reloads the page already
zoomed in, pinch or double-tap to zoom back out. This is the behavior described
by [DSP-4 in the requirements](docs/requirements.md#display).

## Project Structure

```
index.js                       Node server for the built dist folder (public with --source-test)
scripts/                       Build, release checks and the static file server
delivery-checks/               Unit tests for the release checks
delivery-e2e/                  Browser tests for the built release
public/
  index.html                   Page layout
  manifest.webmanifest         App name, icons and display mode for installing
  icons/                       App icons (icon.svg is the source for the PNGs)
  style.css                    Styles
  script.js                    Canvas rendering, touch input and UI wiring
  page/                        Page helpers: admission, controls, drag input, drawing, wake lock
  game/
    gameManager.js             Game engine: gravity, locking, scoring, save and restore
    gameState.js               Game states, player actions and board helpers
    tetromino.js               Piece model, rotation and collision checks
    tetrominoFactory.js        7 bag randomizer, piece shapes and wall kick data
    position.js                Board position helpers
    session.js                 Saving games, and checking saved games before loading them
    inputController.js         Keyboard and gamepad input
    gameLoop.js                The gravity and timer loop
    lockDelay.js               Lock delay and its reset rule
    managerStorage.js          Reading and writing saved games for the engine
test/                          Unit tests (node:test): engine, pieces, input, server, app files
e2e/                           Browser tests (Playwright): the real page at iPhone and desktop sizes
playwright.config.js           Browser test setup
playwright.delivery.config.js  Browser test setup for the built release
tsconfig.json                  Type checking for the game and page script
tsconfig.generated-sw.json     Type checking for the generated service worker
tsconfig.tests.json            Type checking for the tests
stryker.config.json            Mutation testing setup
docs/                          Current requirements, evidence and plans
  requirements.md              Every behavior, with an ID that tests trace to
```

The engine takes injectable storage, scheduler and piece factory objects, so it runs in Node without a browser.

The current contract and evidence live in [docs/](docs/), starting at [docs/README.md](docs/README.md).

## Reliability

The game is built the way safety-critical software is:

- **Written requirements.** [requirements.md](docs/requirements.md) lists every behavior with an ID. Each test names the requirements it verifies, and a test fails the build if any requirement is untested or any test is untraced.
- **Full coverage.** The unit tests run every line, branch and function of the game logic, the page script (`public/script.js`) and the local server (`index.js` and `scripts/static-file-server.js`). `npm test` fails below 100%, so untested code cannot be added. Code that can never run is removed instead of left untested.
- **Type checking.** TypeScript's strictest checks run over everything the browser loads, with the types written as comments in the JavaScript, so the page script needs no build step. `npm run typecheck` catches misspelled properties, wrong argument types and values that might be missing before any code runs.
- **Mutation testing.** Stryker makes small wrong changes to the game logic, the local server, the page script and its six modules in `public/page/`, and the built service worker, one at a time (turning `<` into `<=`, deleting a line, flipping a condition), and runs the tests against each. Every one must make a test fail. Coverage shows the tests run every line; this shows they would notice if a line were wrong. The full run takes about 40 minutes. It runs weekly and on demand (`npm run test:mutation` for the game logic and the server, report in `reports/mutation/index.html`, and `npm run test:mutation:page` for the page script and its six modules in `public/page/`, report in `reports/mutation/page/index.html`, and `npm run build`, then `npm run test:mutation:worker` for the service worker, report in `reports/mutation/worker/index.html`), and on every pull request that changes the game, its tests, the build, the tooling or the CI definitions: any such change mutates every game file, both server files, the page script and its six modules in `public/page/`, and the service worker. Other changes skip it.
- **Untrusted saves.** Saved games are checked field by field before loading, and pieces are rebuilt from the built-in shapes. A corrupted or edited save is refused whole.
- **Fault containment.** Every action and timer runs inside a guard. If anything throws, or the game's invariants break (board size, piece overlap, score, timers), the game stops safely at game over, reports the fault and keeps the last good save. Drawing and gamepad loops recover from errors on the next frame. Blocked or full storage never stops play.
- **Fault injection tests** prove each of these by breaking things on purpose.

## Tests

```sh
npm run typecheck   # type checks, a few seconds
npm test            # unit tests, about half a minute
npm run test:e2e    # browser tests
npm run test:all    # clean, build, then all the tests
npm run test:mutation  # mutation testing, about 40 minutes
npm run test:mutation:page  # mutation testing of the page script and its modules
npm run test:mutation:worker  # mutation testing of the built service worker, after npm run build
```

**Unit tests** use the built-in `node:test` runner. They cover every piece and rotation, wall kicks, the 7 bag, all game rules (movement, gravity, lock delay, line clears, scoring, levels, hold, pause, continue, game over, storage failures) with a fake clock, keyboard and gamepad input with mocked timers, the server, and the page, manifest and icons.

**Browser tests** use Playwright. They run three times: in WebKit (Safari's engine) and Chromium sized like an iPhone 14 Pro Max with touch, and in Chromium at desktop size. In WebKit, finger drags are driven with the mouse, since the game reads both through the same pointer events, and the checks that need real touch events, and the install check, run in Chromium only. They cover starting, pausing, continuing and ending games, keyboard and touch controls, the layout fitting the screen, drawing, zoom blocking, and installing. Saved games in `localStorage` set up exact board positions. The first time, install the browsers with `npx playwright install --with-deps chromium webkit`. Playwright's WebKit is close to Safari but is not a real iPhone, so check touch feel on a device too.

Both suites run on every pull request and before every deploy.

**Known dependency report.** `npm audit` reports 2 moderate issues in `minimatch`, pulled in by Stryker. Both are in development tooling only and cannot be fixed until Stryker updates it. They are accepted until then.

## License

[MIT](LICENSE.md)

## Contributing

See [Writing commits and pull requests](docs/contributing.md) for the message standard, optional per-clone editor setup and required description review.
