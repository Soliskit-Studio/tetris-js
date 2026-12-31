// Browser UI for the game. All game rules live in ./game. The page behaviors
// live in ./page parts: admission.js prepares the display and takes the tab
// lock, drawing.js draws the canvases, controls.js syncs the controls,
// drawScheduler.js draws on demand, dragInput.js reads the gestures and
// wakeLock.js keeps the screen on. This file wires them to the page.

import { GameManager, GAME_STORAGE_KEYS } from './game/gameManager.js'
import { GameState, PlayerAction } from './game/gameState.js'
import { InputController } from './game/inputController.js'
import { prepareDisplay, ownGamePage } from './page/admission.js'
import { createDrawing } from './page/drawing.js'
import { createControls } from './page/controls.js'
import { createDrawScheduler } from './page/drawScheduler.js'
import { createDragInput } from './page/dragInput.js'
import { createWakeLock } from './page/wakeLock.js'

/** @typedef {import('./game/tetromino.js').Tetromino} Tetromino */
/** @typedef {import('./game/position.js').Position} Position */
/** @typedef {{ context: CanvasRenderingContext2D, width: number, height: number }} CanvasSize */

// Every id below exists in index.html; test/staticFiles.test.js checks that.
/** @param {string} id */
const element = (id) => /** @type {HTMLElement} */ (document.getElementById(id))

// DSP-6 reserves first contexts as the page starts, before asynchronous
// admission. This allocates contexts, but does not draw or start a game.
if (!prepareDisplay()) await new Promise(() => {})

// Admission and lifetime are separate: initialization must not finish the
// held callback and release ownership while page handlers still exist.
await ownGamePage()

const internalErrorMessage = 'The game stopped because of an internal error.'
let engineFaultNotice = false
const gameManager = new GameManager({
  onChange: engineChanged,
  onFault: reportEngineFault
})

// The guard finishes the operation and its checks before this callback.
// A fault stays over (or never reaches this callback), so only a completed
// New Game or accepted Continue clears the cause on the default page route.
/** @type {object | null} The held piece as of the last change. */
let heldPiece = null
/** @param {import('./game/gameState.js').MomentValue | null} moment */
function engineChanged(moment) {
  if (moment) inputController.rumble(moment)
  // A pause, Game Over or Hold, by any route, starts over: what the gamepad
  // played before it does not make the next piece to lock felt.
  if (
    gameManager.state !== GameState.playing ||
    gameManager.heldTetromino !== heldPiece
  )
    inputController.forgetPadPlay()
  heldPiece = gameManager.heldTetromino
  if (gameManager.state === GameState.gameOver)
    inputController.releaseForPause()
  // Pausing by any route ends a board gesture, so a contact still held after
  // resume does not move, drop or rotate the piece (INP-5).
  if (gameManager.state === GameState.paused) resetDragState()
  if (gameManager.state !== GameState.gameOver) engineFaultNotice = false
  requestDraw()
}

/** @param {import('./game/gameManager.js').Fault} fault */
function reportEngineFault(fault) {
  // Neither a refused draw request nor a refused console report may suppress
  // the other attempt. The manager separately keeps its existing fault record.
  try {
    engineFaultNotice = true
    requestDraw()
  } catch {
    // A later draw can still present the retained cause.
  }
  try {
    console.error('Tetris stopped safely:', fault.reason, fault.error ?? '')
  } catch {
    // Reporting must not change the stopped game.
  }
}

/** @param {string} id */
const canvasElement = (id) =>
  /** @type {HTMLCanvasElement} */ (document.getElementById(id))

const boardCanvas = canvasElement('tetris')
const heldCanvas = canvasElement('heldPreview')
const nextCanvases = ['next0', 'next1', 'next2'].map(canvasElement)
const scoreLabel = element('score')
const highScoreLabel = element('highScore')
const menuControls = element('menuControls')
const gameOverMessage = element('gameOverMessage')
const announcer = element('announcer')
const problemNotice = element('problemNotice')
const newGameDialog = /** @type {HTMLDialogElement} */ (
  element('newGameDialog')
)
const continueButton = element('continueGameButton')
const keyHint = element('keyHint')
const playPauseButton = element('playPauseButton')
const canvases = [boardCanvas, heldCanvas, ...nextCanvases]

// U2: a drawing or controller error shows the player a small notice that
// does not interrupt play. Each kind of problem is named once, then kept.
const problemTexts = {
  drawing: 'Drawing had a problem.',
  controller: 'Controller input had a problem.'
}
/** @type {Set<keyof typeof problemTexts>} */
const shownProblems = new Set()
/** @param {keyof typeof problemTexts} kind */
function showProblem(kind) {
  if (shownProblems.has(kind)) return
  shownProblems.add(kind)
  problemNotice.textContent = [...shownProblems]
    .map((shown) => problemTexts[shown])
    .join(' ')
  problemNotice.hidden = false
}

// Each canvas gets its context as soon as the page starts. The first request
// fixes a canvas's color space, so nothing else can get in first and make it
// sRGB. A canvas always has a 2d context unless another kind was requested
// first.
/** @type {Map<HTMLCanvasElement, CanvasRenderingContext2D>} */
const contexts = new Map(
  canvases.map((canvas) => [
    canvas,
    /** @type {CanvasRenderingContext2D} */ (
      canvas.getContext('2d', { colorSpace: 'display-p3' })
    )
  ])
)

// The contexts that really draw in Display P3. A browser without Display P3
// canvases gives sRGB ones, where P3 colors would be clipped, so pieces keep
// their usual colors there.
/** @type {WeakSet<CanvasRenderingContext2D>} */
const p3Contexts = new WeakSet(
  [...contexts.values()].filter(
    (context) => context.getImageData(0, 0, 1, 1).colorSpace === 'display-p3'
  )
)

// Canvas sizes come from a ResizeObserver instead of measuring every frame.
// Maps each canvas to its size in CSS pixels once sized.
/** @type {Map<HTMLCanvasElement, CanvasSize>} */
const canvasSizes = new Map()

/**
 * @param {HTMLCanvasElement} canvas
 * @returns {CanvasSize} Only called for canvases that have been sized.
 */
const sizeOf = (canvas) => /** @type {CanvasSize} */ (canvasSizes.get(canvas))

/**
 * @param {HTMLCanvasElement} canvas
 * @param {number} width
 * @param {number} height
 */
function sizeCanvas(canvas, width, height) {
  const ratio = window.devicePixelRatio
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  // Resizing resets the context, so the scale is set again here.
  const context = /** @type {CanvasRenderingContext2D} */ (contexts.get(canvas))
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  canvasSizes.set(canvas, { context, width, height })
}

const isEngineFault = () => engineFaultNotice
const { drawBoard, drawPreview, showsPieces } = createDrawing({
  gameManager,
  boardCanvas,
  sizeOf,
  p3Contexts
})
const { setWakeLock } = createWakeLock()
const { syncControls } = createControls({
  gameManager,
  scoreLabel,
  highScoreLabel,
  menuControls,
  gameOverMessage,
  announcer,
  newGameDialog,
  continueButton,
  keyHint,
  playPauseButton,
  internalErrorMessage,
  isEngineFault,
  setWakeLock
})
const {
  requestDraw,
  cancelDrawRetry,
  drawSafely,
  redrawAll,
  syncChangedControls,
  invalidateSnapshot
} = createDrawScheduler({
  gameManager,
  boardCanvas,
  heldCanvas,
  nextCanvases,
  canvasSizes,
  drawBoard,
  drawPreview,
  showsPieces,
  syncControls,
  isEngineFault,
  showProblem
})
const { resetDragState, cancelDragForResize, activateOnTap } = createDragInput({
  gameManager,
  boardCanvas,
  canvasSizes,
  sizeOf
})

// Resizing a canvas clears it, so redraw in the same frame to avoid a flash.
const resizeObserver = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const { inlineSize, blockSize } = entry.contentBoxSize[0]
    if (entry.target === boardCanvas) {
      const previous = canvasSizes.get(boardCanvas)
      if (
        previous &&
        (previous.width !== inlineSize || previous.height !== blockSize)
      ) {
        cancelDragForResize()
      }
    }
    sizeCanvas(
      /** @type {HTMLCanvasElement} */ (entry.target),
      inlineSize,
      blockSize
    )
  }
  drawSafely(redrawAll)
})
canvases.forEach((canvas) => {
  resizeObserver.observe(canvas)
})

// Moving the window to a screen with a different pixel density does not
// resize anything in CSS pixels, so rebuild the canvases for the new density.
function watchPixelRatio() {
  matchMedia(
    `(resolution: ${String(window.devicePixelRatio)}dppx)`
  ).addEventListener(
    'change',
    () => {
      for (const [canvas, { width, height }] of canvasSizes)
        sizeCanvas(canvas, width, height)
      drawSafely(redrawAll)
      watchPixelRatio()
    },
    { once: true }
  )
}
watchPixelRatio()

activateOnTap(heldCanvas, () => {
  gameManager.handleAction(PlayerAction.hold)
})
// The hold box is a button to keyboards and screen readers too. A click
// leaves focus where it was, so only the keyboard gives the hold box focus,
// and only then do Enter and Space hold instead of their game actions.
// (Checking :focus-visible would not do: any key press makes it match.)
// Hold only works while playing, so otherwise they keep their game actions.
heldCanvas.addEventListener('mousedown', (event) => {
  event.preventDefault()
})
heldCanvas.addEventListener('keydown', (event) => {
  if (
    (event.key !== 'Enter' && event.key !== ' ') ||
    gameManager.state !== GameState.playing
  )
    return
  // A key pressed with Cmd, Ctrl or Alt is the browser's shortcut and
  // never holds (INP-3): leave it alone, like the input controller does.
  if (event.metaKey || event.ctrlKey || event.altKey) return
  event.preventDefault()
  event.stopPropagation()
  gameManager.handleAction(PlayerAction.hold)
})
element('newGameButton').addEventListener('click', () => {
  // Only New Game in the question may confirm, even before it is drawn.
  if (gameManager.isConfirmingNewGame) return
  gameManager.handleAction(PlayerAction.newGame)
})
// The New Game question. Every answer goes straight to the engine, and the
// dialog closes once the engine stops asking, so the very next key already
// finds the question answered; the dialog's close event comes too late for
// that. Cancel, a tap on the dimmed page around the dialog, and the browser's
// close requests (such as Android's back gesture) answer no, and so does
// Escape, through the input controller. Listening for clicks on the dialog
// also keeps Safari from taking quick taps there as a double tap to zoom.
const cancelNewGameButton = element('cancelNewGameButton')
const confirmNewGameButton = element('confirmNewGameButton')
confirmNewGameButton.addEventListener('click', () => {
  gameManager.handleAction(PlayerAction.newGame)
})
cancelNewGameButton.addEventListener('click', () => {
  gameManager.cancelNewGame()
})
// In the order they appear.
const questionButtons = [cancelNewGameButton, confirmNewGameButton]
// The selected button is the focused one, so Tab and clicks stay in step with
// a controller and the arrow keys, which move the focus; A presses it, as
// Enter does. With none selected, a move selects Cancel, the safe answer.
const inputController = new InputController(
  gameManager,
  {
    move: (step) => {
      const index = questionButtons.findIndex(
        (button) => button === document.activeElement
      )
      questionButtons[
        Math.max(0, Math.min(questionButtons.length - 1, index + step))
      ].focus()
    },
    press: () =>
      questionButtons
        .find((button) => button === document.activeElement)
        ?.click()
  },
  showProblem
)
// Pressing the question or padding does nothing, including leaving the
// selected answer focused. Buttons and the backdrop keep their defaults.
newGameDialog.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0) return
  const target = /** @type {Element} */ (event.target)
  if (target.closest('.dialog-content') && !target.closest('button'))
    event.preventDefault()
})
newGameDialog.addEventListener('click', (event) => {
  if (event.target === newGameDialog) gameManager.cancelNewGame()
})
newGameDialog.addEventListener('cancel', (event) => {
  event.preventDefault()
  gameManager.cancelNewGame()
})
continueButton.addEventListener('click', () => {
  gameManager.handleAction(PlayerAction.continueGame)
})
function togglePauseFromButton() {
  gameManager.togglePause()
  if (gameManager.state === GameState.paused) {
    inputController.releaseForPause()
  }
}

activateOnTap(playPauseButton, togglePauseFromButton)
// As with the hold box, a click leaves focus where it was. Enter would press
// a focused Pause or Resume again instead of keeping its game action.
playPauseButton.addEventListener('mousedown', (event) => {
  event.preventDefault()
})

// Matches the scenePhase handler: pause when the page is hidden.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    requestDraw()
    return
  }
  cancelDrawRetry()
  resetDragState()
  if (gameManager.state === GameState.playing)
    gameManager.handleAction(PlayerAction.pause)
})

// Another tab saving or ending a game changes whether this one can continue,
// and a high score set there changes the one shown here. Other projects share
// this origin's storage, so only the game's own keys (and clear-all, whose
// event has no key) count as changes (DSP-5).
window.addEventListener('storage', (event) => {
  if (event.key !== null && !GAME_STORAGE_KEYS.includes(event.key)) return
  gameManager.storageChanged()
  invalidateSnapshot()
  requestDraw()
})

// Read current storage and show controls before waiting for a drawing frame.
// The storage listener is already installed, so later changes request a draw.
drawSafely(syncChangedControls)
requestDraw()

// Safari ignores user-scalable=no in the browser, and zooms in on two quick
// taps even with touch-action none, which players do to turn pieces. Zoomed
// in, the board fills the screen and the rest of the game is cut off. So the
// page blocks Safari's zoom gestures itself, unless Safari has zoomed in
// anyway: then they are let through, so the player can always zoom back out.
// Safari keeps the zoom when the page reloads, so it is checked at the start
// too. Every supported browser has a visual viewport.
const viewport = /** @type {VisualViewport} */ (window.visualViewport)
const zoomedIn = () => viewport.scale > 1
const watchZoom = () =>
  document.documentElement.classList.toggle('zoomed', zoomedIn())
viewport.addEventListener('resize', watchZoom)
watchZoom()

// Cancelling Safari's pinch gestures stops pinch zoom.
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, (event) => {
    if (!zoomedIn()) event.preventDefault()
  })
}

// Safari also zooms on a double tap that lands on something it does not take
// to be clickable, and touch-action cannot stop that. Only click and mouse
// button listeners count, not the pointer listeners the board reads taps
// with, so the board listens for clicks too: Safari then handles quick taps
// there as clicks, which never zoom. The click does nothing. Safari sends no
// pointer events with it, so a tap still turns the piece only once.
boardCanvas.addEventListener('click', () => {})

// Installable app: cache the game so it also works offline.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {})
}

// Do not expose controls until admission and synchronous bootstrap finish.
element('tabLockStatus').hidden = true
const admittedGame = /** @type {HTMLElement} */ (
  document.querySelector('main.app')
)
admittedGame.hidden = false
admittedGame.inert = false
document.documentElement.dataset.tabAdmission = 'ready'
