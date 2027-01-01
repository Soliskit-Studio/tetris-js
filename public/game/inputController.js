// Keyboard: A/D move, W rotate, Z rotate counterclockwise, S soft drop,
// Space hard drop, H hold, P or Esc pause, Enter new game, C continue. Arrow
// keys are aliases for WASD. Enter on a selected button presses the button.
// Gamepad (standard mapping): stick or directional pad moves and soft drops,
// A or pad up drop, B or right shoulder rotate, left shoulder rotate
// counterclockwise, X hold, Y continue, Menu/Start pause or new game,
// View/Select new game. While the pause screen asks to confirm New Game,
// left and right move between its buttons, A presses the selected one and B
// cancels. The gamepad rumbles as RUMBLES says for the pieces it plays.

import { GameState, Moment, PlayerAction } from './gameState.js'

/** @typedef {import('./gameState.js').MomentValue} MomentValue */
/** @typedef {import('./gameState.js').PlayerActionValue} PlayerActionValue */
/** @typedef {import('./gameManager.js').GameManager} GameManager */
/** @typedef {Pick<GameManager, 'state' | 'isConfirmingNewGame' | 'canHoldTetromino' | 'handleAction' | 'togglePause' | 'softDrop' | 'cancelNewGame'>} Controllable */
/**
 * The New Game question's buttons, which the page shows: move selects the
 * button before (-1) or after (1) the selected one, and press presses the
 * selected one.
 * @typedef {{ move(step: -1 | 1): void, press(): void }} QuestionButtons
 */

const DAS_DELAY_MS = 167
const ARR_INTERVAL_MS = 33
const SOFT_DROP_INTERVAL_MS = 50

// How each moment feels: how many milliseconds it lasts, then how hard the
// strong (low) and the weak (high) motor run, from 0 to 1. Change it here.
/** @type {Record<MomentValue, [number, number, number]>} */
const RUMBLES = {
  [Moment.lock]: [60, 0, 0.5],
  [Moment.hardDrop]: [90, 0.5, 0.5],
  [Moment.oneLine]: [150, 0.6, 0.6],
  [Moment.twoLines]: [200, 0.7, 0.7],
  [Moment.threeLines]: [250, 0.8, 0.8],
  [Moment.fourLines]: [400, 1, 1],
  [Moment.gameOver]: [600, 1, 0.5]
}

/** @type {Record<string, string>} */
const KEY_ALIASES = {
  ArrowLeft: 'KeyA',
  ArrowRight: 'KeyD',
  ArrowUp: 'KeyW',
  ArrowDown: 'KeyS',
  NumpadEnter: 'Enter'
}

/** @type {Record<string, PlayerActionValue>} */
const KEY_ACTIONS = {
  KeyW: PlayerAction.rotate,
  KeyZ: PlayerAction.rotateCounterclockwise,
  Space: PlayerAction.drop,
  KeyH: PlayerAction.hold,
  Enter: PlayerAction.newGame,
  KeyC: PlayerAction.continueGame
}

// Standard gamepad mapping button indices.
const PAD_BUTTONS = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  lb: 4,
  rb: 5,
  view: 8,
  menu: 9,
  up: 12,
  down: 13,
  left: 14,
  right: 15
}
/** @type {Array<[string, PlayerActionValue]>} */
const PAD_ACTIONS = [
  ['y', PlayerAction.continueGame],
  ['b', PlayerAction.rotate],
  ['rb', PlayerAction.rotate],
  ['lb', PlayerAction.rotateCounterclockwise],
  ['x', PlayerAction.hold],
  ['a', PlayerAction.drop],
  ['up', PlayerAction.drop]
]

// Stable private identities, shared by physical snapshots and active holds.
const PAD_STICK = Symbol()
const PAD_LEFT = Symbol()
const PAD_RIGHT = Symbol()
const PAD_DOWN = Symbol()

export class InputController {
  /**
   * @param {Controllable} gameManager
   * @param {QuestionButtons} questionButtons
   * @param {(kind: 'controller') => void} showProblem Tells the player that
   *   controller input had a problem.
   */
  constructor(gameManager, questionButtons, showProblem) {
    this.gameManager = gameManager
    this.questionButtons = questionButtons
    this.showProblem = showProblem
    /** Whether the current streak of gamepad errors is already reported. */
    this.padErrorReported = false
    /** @type {PlayerActionValue | null} The move being auto repeated. */
    this.movement = null
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    this.movementTimer = undefined
    /** @type {ReturnType<typeof setInterval> | undefined} */
    this.softDropTimer = undefined
    /** @type {Set<string>} */
    this.heldKeys = new Set()
    /** @type {Set<string>} */
    this.heldButtons = new Set()
    /** @type {PlayerActionValue | null} Held on the stick or directional pad. */
    this.padDirection = null
    /** @type {Map<string | symbol, PlayerActionValue>} Active physical controls, oldest first. */
    this.heldDirections = new Map()
    /** @type {Set<string | symbol>} */
    this.heldDrops = new Set()
    /** @type {Map<symbol, PlayerActionValue>} Last physical pad snapshot, including spent holds. */
    this.padDirections = new Map()
    /** @type {Set<symbol>} */
    this.padDrops = new Set()
    /** Blur blocks horizontal and down pad input until both return to rest. */
    this.padNeedsRest = false
    /** Whether the gamepad has played the piece that is falling. */
    this.padInUse = false
    /** @type {GamepadHapticActuator | null | undefined} Missing where the browser or gamepad has no rumble. */
    this.padActuator = undefined

    window.addEventListener('keydown', (event) => {
      this.handleKey(event, true)
    })
    window.addEventListener('keyup', (event) => {
      this.handleKey(event, false)
    })
    window.addEventListener('blur', () => {
      this.releaseAllInput()
      this.padNeedsRest = true
    })
    window.addEventListener('gamepaddisconnected', () => {
      this.releaseForDisconnect()
    })
    window.addEventListener('gamepadconnected', () => {
      this.startPolling()
    })
    // The page pauses when hidden, so release held input then too: hiding
    // does not blur the window on every platform.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseForPause()
    })
    /** Whether a poll is scheduled for the next animation frame. */
    this.polling = false
    // Browsers usually report a gamepad only once a button is pressed, but
    // check once in case one is already available.
    this.startPolling()
  }

  // Polls every frame while a gamepad is connected, then stops, so the page
  // does not wake up every frame for nothing. An error keeps polling.
  startPolling() {
    if (this.polling) return
    this.polling = true
    const poll = () => {
      let connected = true
      try {
        connected = this.pollGamepads()
        this.padErrorReported = false
      } catch (error) {
        this.reportPadError(error)
      }
      if (connected) requestAnimationFrame(poll)
      else this.polling = false
    }
    requestAnimationFrame(poll)
  }

  /**
   * @param {KeyboardEvent} event
   * @param {boolean} pressed
   */
  handleKey(event, pressed) {
    const key = KEY_ALIASES[event.code] ?? event.code
    const token = `key:${event.code}`
    const fresh = !this.heldKeys.has(event.code)
    if (!this.rememberKey(event, pressed)) return
    if (this.answerQuestionWithKey(event, key, pressed)) return
    // Enter presses a selected button, as on any page, so a player who tabs
    // to Continue gets Continue. Space stays the hard drop.
    if (key === 'Enter' && document.activeElement?.tagName === 'BUTTON') {
      if (event.repeat) event.preventDefault()
      return
    }

    const handled =
      key === 'KeyA' ||
      key === 'KeyD' ||
      key === 'KeyS' ||
      key === 'KeyP' ||
      key === 'Escape' ||
      key in KEY_ACTIONS
    if (!handled) return
    event.preventDefault()
    if (pressed && event.repeat) return

    if (key === 'KeyA' || key === 'KeyD') {
      this.trackHeldMovementKey(key, token, pressed, fresh)
    } else if (key === 'KeyS') {
      this.trackHeldDropKey(token, pressed, fresh)
    } else if (pressed && (key === 'KeyP' || key === 'Escape')) {
      this.pauseFromKey()
    } else if (pressed) {
      this.gameManager.handleAction(KEY_ACTIONS[key])
    }
  }

  // A key pressed with a modifier is left to the browser and never counts
  // as held: macOS sends no keyup for a key let go while Cmd is down, so
  // it would stay held forever. Physical keys are remembered even outside
  // play, separately from active holds: a duplicate down without a release
  // must not become fresh on resume. Returns whether the key is the game's.
  /**
   * @param {KeyboardEvent} event
   * @param {boolean} pressed
   * @returns {boolean}
   */
  rememberKey(event, pressed) {
    if (pressed && (event.metaKey || event.ctrlKey || event.altKey)) {
      if (event.metaKey) this.releaseKeys()
      return false
    }
    if (pressed && !event.repeat) this.heldKeys.add(event.code)
    else if (!pressed) this.heldKeys.delete(event.code)
    return true
  }

  // Pressing Cmd lets go of every held key, for the same reason. What the
  // gamepad holds carries on.
  releaseKeys() {
    for (const code of this.heldKeys) {
      this.heldDirections.delete(`key:${code}`)
      this.heldDrops.delete(`key:${code}`)
    }
    this.heldKeys.clear()
    this.resumeHeldMovement()
    this.updateSoftDrop()
  }

  // While the pause screen asks to confirm New Game, keys belong to its
  // dialog and press its buttons, except a held key repeating: the Enter
  // that asked must not go on to answer. Escape answers no here rather
  // than leaving the dialog to the browser, so the game hears of it at once,
  // and the left and right arrows move between the buttons, as on a
  // controller. Returns whether the dialog took the key.
  /**
   * @param {KeyboardEvent} event
   * @param {string} key
   * @param {boolean} pressed
   * @returns {boolean}
   */
  answerQuestionWithKey(event, key, pressed) {
    if (!this.gameManager.isConfirmingNewGame) return false
    if (event.repeat) {
      event.preventDefault()
    } else if (pressed && key === 'Escape') {
      event.preventDefault()
      this.gameManager.cancelNewGame()
    } else if (
      pressed &&
      (event.code === 'ArrowLeft' || event.code === 'ArrowRight')
    ) {
      event.preventDefault()
      this.questionButtons.move(event.code === 'ArrowLeft' ? -1 : 1)
    }
    return true
  }

  /**
   * @param {string} key KeyA or KeyD.
   * @param {string} token
   * @param {boolean} pressed
   * @param {boolean} fresh
   */
  trackHeldMovementKey(key, token, pressed, fresh) {
    if (pressed && fresh && this.gameManager.state === GameState.playing) {
      this.heldDirections.set(
        token,
        key === 'KeyA' ? PlayerAction.moveLeft : PlayerAction.moveRight
      )
    } else if (!pressed) this.heldDirections.delete(token)
    this.resumeHeldMovement()
  }

  /**
   * @param {string} token
   * @param {boolean} pressed
   * @param {boolean} fresh
   */
  trackHeldDropKey(token, pressed, fresh) {
    if (pressed && fresh && this.gameManager.state === GameState.playing) {
      this.heldDrops.add(token)
      // One row at once, then steady soft drop while any token is held.
      this.gameManager.softDrop()
    } else if (!pressed) this.heldDrops.delete(token)
    this.updateSoftDrop()
  }

  // P or Escape toggles the pause; landing on the pause screen releases held input.
  pauseFromKey() {
    this.gameManager.togglePause()
    if (this.gameManager.state === GameState.paused) this.releaseForPause()
  }

  /** @returns {boolean} Whether a gamepad is connected. */
  pollGamepads() {
    const gamepad = navigator.getGamepads().find((pad) => pad?.connected)
    if (!gamepad) return false
    const pressed = new Set(
      Object.entries(PAD_BUTTONS)
        .filter(([, index]) => gamepad.buttons[index]?.pressed)
        .map(([name]) => name)
    )
    this.padActuator = gamepad.vibrationActuator
    // Browser axes are +1 down, GameController's are +1 up, so flip y.
    this.processInput(pressed, gamepad.axes[0] ?? 0, -(gamepad.axes[1] ?? 0))
    return true
  }

  /**
   * @param {Set<string>} pressed Names of the buttons held down.
   * @param {number} xAxis Stick, -1 left to 1 right.
   * @param {number} yAxis Stick, -1 down to 1 up.
   */
  processInput(pressed, xAxis, yAxis) {
    const wasPlaying = this.gameManager.state === GameState.playing
    const newPresses = this.rememberButtons(pressed)
    const [directions, drops] = this.readPadControls(pressed, xAxis, yAxis)
    // Dialog navigation keeps its existing left-first physical selection.
    const direction = this.padDialogDirection(pressed, xAxis)
    // Blur requires horizontal and down controls to return to rest together.
    if (directions.size === 0 && drops.size === 0) this.padNeedsRest = false
    const previousDirections = this.padDirections
    const previousDrops = this.padDrops
    this.padDirections = directions
    this.padDrops = drops
    if (this.answerQuestionWithPad(newPresses, direction)) return
    this.actOnPadButtons(newPresses)
    const movementChanged = this.admitPadHolds(
      wasPlaying,
      directions,
      drops,
      previousDirections,
      previousDrops
    )
    this.padDirection = direction
    this.updateSoftDrop()
    if (movementChanged) this.resumeHeldMovement()
  }

  // Buttons are remembered as physically held before anything acts, so a
  // press is fresh exactly once. Returns the presses that are new.
  /**
   * @param {Set<string>} pressed
   * @returns {Set<string>}
   */
  rememberButtons(pressed) {
    const newPresses = new Set(
      [...pressed].filter((button) => !this.heldButtons.has(button))
    )
    this.heldButtons = pressed
    return newPresses
  }

  /**
   * @param {Set<string>} pressed
   * @param {number} xAxis
   * @returns {PlayerActionValue | null}
   */
  padDialogDirection(pressed, xAxis) {
    return xAxis < -0.5 || pressed.has('left')
      ? PlayerAction.moveLeft
      : xAxis > 0.5 || pressed.has('right')
        ? PlayerAction.moveRight
        : null
  }

  // While the pause screen asks to confirm New Game, left and right on the
  // stick or directional pad move between its buttons, once per push, A
  // presses the selected one and B cancels; nothing else acts. The pad's
  // direction is still tracked, so a push held as the question closes does
  // not then move a piece. Returns whether the dialog took the input.
  /**
   * @param {Set<string>} newPresses
   * @param {PlayerActionValue | null} direction
   * @returns {boolean}
   */
  answerQuestionWithPad(newPresses, direction) {
    if (!this.gameManager.isConfirmingNewGame) return false
    if (newPresses.has('a')) this.questionButtons.press()
    else if (newPresses.has('b')) this.gameManager.cancelNewGame()
    else if (direction && direction !== this.padDirection)
      this.questionButtons.move(direction === PlayerAction.moveLeft ? -1 : 1)
    this.padDirection = direction
    return true
  }

  // Menu and View change what the game is doing, so they act alone: a
  // button pressed at the same moment would act on the new state, such as
  // A hard dropping the first piece of the game Menu just started. Moving
  // and soft dropping follow what is held, so they carry on afterwards.
  /**
   * @param {Set<string>} newPresses
   */
  actOnPadButtons(newPresses) {
    if (newPresses.has('menu')) {
      if (this.gameManager.state === GameState.gameOver) {
        this.gameManager.handleAction(PlayerAction.newGame)
      } else {
        this.gameManager.togglePause()
        if (this.gameManager.state === GameState.paused) this.releaseForPause()
      }
    } else if (newPresses.has('view')) {
      this.gameManager.handleAction(PlayerAction.newGame)
    } else {
      // Each action once, even when two of its buttons are pressed together:
      // A and pad up at once must not hard drop two pieces.
      const actions = new Set(
        PAD_ACTIONS.filter(([button]) => newPresses.has(button)).map(
          ([, action]) => action
        )
      )
      for (const action of actions) {
        // Noted before it acts, so a hard drop is felt by the press that
        // made it. Continue only loads a saved game, and a Hold the game
        // refuses does nothing, so neither plays a piece.
        if (
          this.gameManager.state === GameState.playing &&
          action !== PlayerAction.continueGame &&
          (action !== PlayerAction.hold || this.gameManager.canHoldTetromino)
        )
          this.padInUse = true
        this.gameManager.handleAction(action)
      }
    }
  }

  // What the gamepad played before no longer counts.
  forgetPadPlay() {
    this.padInUse = false
  }

  // Admit only fresh physical holds made during play. Remember spent
  // holds in the pad snapshot, so resume or an unrelated release cannot
  // make them fresh. A stick reversal is a new hold of that same token.
  // Returns whether the held movement changed.
  /**
   * @param {boolean} wasPlaying
   * @param {Map<symbol, PlayerActionValue>} directions
   * @param {Set<symbol>} drops
   * @param {Map<symbol, PlayerActionValue>} previousDirections
   * @param {Set<symbol>} previousDrops
   * @returns {boolean}
   */
  admitPadHolds(
    wasPlaying,
    directions,
    drops,
    previousDirections,
    previousDrops
  ) {
    const active =
      wasPlaying &&
      this.gameManager.state === GameState.playing &&
      !this.padNeedsRest
    let movementChanged = false
    for (const [token, held] of previousDirections) {
      if (directions.get(token) !== held)
        movementChanged = this.heldDirections.delete(token) || movementChanged
    }
    for (const [token, held] of directions) {
      if (active && previousDirections.get(token) !== held) {
        this.heldDirections.set(token, held)
        movementChanged = true
      }
    }
    for (const token of previousDrops) {
      if (!drops.has(token)) this.heldDrops.delete(token)
    }
    for (const token of drops) {
      if (active && !previousDrops.has(token)) this.heldDrops.add(token)
    }
    return movementChanged
  }

  /**
   * @param {Set<string>} pressed
   * @param {number} xAxis
   * @param {number} yAxis
   * @returns {[Map<symbol, PlayerActionValue>, Set<symbol>]}
   */
  readPadControls(pressed, xAxis, yAxis) {
    /** @type {Map<symbol, PlayerActionValue>} */
    const directions = new Map()
    if (xAxis < -0.5) directions.set(PAD_STICK, PlayerAction.moveLeft)
    else if (xAxis > 0.5) directions.set(PAD_STICK, PlayerAction.moveRight)
    if (pressed.has('left')) directions.set(PAD_LEFT, PlayerAction.moveLeft)
    if (pressed.has('right')) directions.set(PAD_RIGHT, PlayerAction.moveRight)
    /** @type {Set<symbol>} */
    const drops = new Set()
    if (yAxis < -0.5) drops.add(PAD_STICK)
    if (pressed.has('down')) drops.add(PAD_DOWN)
    return [directions, drops]
  }

  // Releasing one token leaves the newest remaining physical hold in charge.
  resumeHeldMovement() {
    const held = [...this.heldDirections.values()].at(-1)
    if (held) this.startMoving(held)
    else this.stopMoving()
  }

  /** @param {PlayerActionValue} action */
  startMoving(action) {
    if (this.gameManager.state !== GameState.playing) return
    if (this.movement === action) return
    this.movement = action
    clearTimeout(this.movementTimer)
    this.movePiece(action)
    const repeat = () => {
      if (this.gameManager.state !== GameState.playing) {
        this.stopMoving()
        return
      }
      this.movePiece(action)
      this.movementTimer = setTimeout(repeat, ARR_INTERVAL_MS)
    }
    this.movementTimer = setTimeout(repeat, DAS_DELAY_MS)
  }

  // Moves for the newest hold, which is the one in control. Only a move the
  // gamepad makes counts as playing the piece with it: the pad's holds are
  // kept under symbols and keys under names.
  /** @param {PlayerActionValue} action */
  movePiece(action) {
    if (typeof [...this.heldDirections.keys()].at(-1) === 'symbol')
      this.padInUse = true
    this.gameManager.handleAction(action)
  }

  stopMoving() {
    clearTimeout(this.movementTimer)
    this.movementTimer = undefined
    this.movement = null
  }

  // Soft drops while the soft drop key, the stick or the directional pad is
  // held down, so a resting stick does not cancel the key.
  updateSoftDrop() {
    if (this.heldDrops.size > 0) {
      this.startSoftDrop()
    } else {
      this.stopSoftDrop()
    }
  }

  startSoftDrop() {
    if (this.gameManager.state !== GameState.playing) return
    if (this.softDropTimer !== undefined) return
    this.softDropTimer = setInterval(() => {
      if (this.gameManager.state !== GameState.playing) {
        this.stopSoftDrop()
        return
      }
      if ([...this.heldDrops].some((token) => typeof token === 'symbol'))
        this.padInUse = true
      this.gameManager.softDrop()
    }, SOFT_DROP_INTERVAL_MS)
  }

  stopSoftDrop() {
    clearInterval(this.softDropTimer)
    this.softDropTimer = undefined
  }

  // Pausing or reaching Game Over releases held movement: both repeat timers stop and the held
  // physical keys stay remembered, so a key still held when play resumes does nothing
  // until it is let go and pressed again. Buttons and the stick keep
  // tracking what is physically held, so a held Menu cannot resume the game
  // on the next poll, a held stick direction does not move after resume
  // (the poll acts only on changes), and a pad down held into the pause
  // stays spent until let go.
  releaseForPause() {
    this.heldDirections.clear()
    this.heldDrops.clear()
    this.stopMoving()
    this.stopSoftDrop()
  }

  // A disconnect stops every input, including an already-held surviving
  // pad that polling had not selected. Remember its current holds without
  // acting on them, so the next poll needs a release and a fresh press.
  releaseForDisconnect() {
    this.releaseForPause()
    this.padInUse = false
    // Disconnect remains a keyboard reset, unlike an ordinary pause.
    this.heldKeys.clear()
    try {
      const gamepad = navigator.getGamepads().find((pad) => pad?.connected)
      if (!gamepad) {
        this.releaseAllInput()
        return
      }
      this.heldButtons = new Set(
        Object.entries(PAD_BUTTONS)
          .filter(([, index]) => gamepad.buttons[index]?.pressed)
          .map(([name]) => name)
      )
      ;[this.padDirections, this.padDrops] = this.readPadControls(
        this.heldButtons,
        gamepad.axes[0] ?? 0,
        -(gamepad.axes[1] ?? 0)
      )
      this.padDirection =
        gamepad.axes[0] < -0.5 || this.heldButtons.has('left')
          ? PlayerAction.moveLeft
          : gamepad.axes[0] > 0.5 || this.heldButtons.has('right')
            ? PlayerAction.moveRight
            : null
    } catch (error) {
      this.reportPadError(error)
    }
  }

  // Rumbles the gamepad for a moment in play. Only a piece the gamepad moved,
  // rotated, dropped or held during play is felt, so one lying on the desk stays still while the player uses the
  // keyboard or touch. A refused rumble is not a problem to report: the game
  // plays the same without it.
  /** @param {MomentValue} moment */
  rumble(moment) {
    if (!this.padInUse) return
    this.padInUse = false
    const [duration, strongMagnitude, weakMagnitude] = RUMBLES[moment]
    this.padActuator
      ?.playEffect('dual-rumble', { duration, strongMagnitude, weakMagnitude })
      .catch(() => {})
  }

  // The player is told first, so a refused console report cannot hide it.
  /** @param {unknown} error */
  // Only the first error of a streak is reported, so a pad that fails on
  // every frame does not write the notice or the console every frame. A poll
  // that works again ends the streak.
  reportPadError(error) {
    if (this.padErrorReported) return
    this.padErrorReported = true
    this.showProblem('controller')
    console.error('Tetris gamepad error:', error)
  }

  releaseAllInput() {
    this.stopMoving()
    this.stopSoftDrop()
    this.heldButtons = new Set()
    this.padDirection = null
    this.heldDirections.clear()
    this.heldDrops.clear()
    this.padDirections.clear()
    this.padDrops.clear()
    this.heldKeys.clear()
  }
}
