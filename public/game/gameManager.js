// The scheduler, storage and piece factory are injectable so the engine can
// run in Node tests without a browser.
//
// Fault containment: every way into the engine (player actions, soft drop
// and timers) runs through guard(). If an operation throws, or leaves the
// game breaking one of its invariants, the engine stops in a safe state
// (game over, no timers), reports the fault and keeps the last good save.
//
// The behaviors live in per-behavior parts: managerStorage.js reads and
// writes storage, gameLoop.js runs gravity and fault containment, and
// lockDelay.js times the locking of a resting piece. This class wires them
// together and keeps the shared surface: construction, scoring, the pieces
// and the player input.

import { below, position } from './position.js'
import {
  GameState,
  Moment,
  PlayerAction,
  UPCOMING_COUNT,
  createBoard
} from './gameState.js'
import { TetrominoFactory } from './tetrominoFactory.js'
import {
  defaultStorage,
  readHighScore,
  writeHighScore,
  readIsSessionSaved,
  writeIsSessionSaved,
  readItem,
  readSaveItem,
  readSavedSession,
  reportToConsole,
  resetGameSession,
  loadGameSession,
  saveGameSession,
  storageChanged
} from './managerStorage.js'
import {
  failSafe,
  findInvariantViolation,
  guard,
  isPlaying,
  runChecked,
  schedule,
  startGameLoop,
  stopGameLoop
} from './gameLoop.js'
import {
  cancelLockDelay,
  landIfResting,
  lockAndSpawnNext,
  lockTetrominoInPlace,
  noteLowestRow,
  pieceLanded,
  resetLockDelay,
  resetLockDelayForNewPiece,
  startLockDelay
} from './lockDelay.js'

export {
  GAME_STORAGE_KEYS,
  createMemoryStorage,
  isKeyValueStorage
} from './managerStorage.js'

/** @typedef {import('./gameState.js').Board} Board */
/** @typedef {import('./gameState.js').GameStateValue} GameStateValue */
/** @typedef {import('./gameState.js').MomentValue} MomentValue */
/** @typedef {import('./gameState.js').PlayerActionValue} PlayerActionValue */
/** @typedef {import('./tetromino.js').Tetromino} Tetromino */
/** @typedef {import('./managerStorage.js').KeyValueStorage} KeyValueStorage */
/**
 * A scheduler's clearTimeout accepts exactly the handles its own setTimeout
 * issued: browser timers use numbers, other implementations their own, never
 * null or undefined.
 * @template THandle
 * @typedef {{ setTimeout(callback: () => void, ms: number): THandle, clearTimeout(handle: THandle): void }} Scheduler
 */
/** @typedef {{ generate(): Tetromino, bag?: Tetromino[], resetBag?(pieces?: Tetromino[]): void }} PieceSource */
/** @typedef {{ reason: string, error?: unknown }} Fault */
/**
 * @typedef {object} GameManagerOptions
 * @property {KeyValueStorage} [storage] Defaults to localStorage, or memory when unavailable.
 * @property {Scheduler<unknown>} [scheduler] Defaults to the browser timers.
 * @property {PieceSource} [factory] Defaults to a 7 bag.
 * @property {(fault: Fault) => void} [onFault] Defaults to console.error.
 * @property {(moment: MomentValue | null) => void} [onChange] Called after every action and timer,
 *   so the page knows to draw, with what a player can feel, if anything.
 */

/** @type {Record<number, number>} */
const LINE_SCORES = { 1: 100, 2: 300, 3: 500, 4: 800 }

/** @type {Record<number, MomentValue>} */
const LINE_MOMENTS = {
  1: Moment.oneLine,
  2: Moment.twoLines,
  3: Moment.threeLines,
  4: Moment.fourLines
}

/** @type {Scheduler<ReturnType<typeof globalThis.setTimeout>>} */
const defaultScheduler = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => {
    globalThis.clearTimeout(handle)
  }
}

export class GameManager {
  /** @param {GameManagerOptions} [options] */
  constructor({
    storage = defaultStorage(),
    scheduler = defaultScheduler,
    factory = new TetrominoFactory(),
    onFault = reportToConsole,
    onChange = () => {}
  } = {}) {
    this.storage = storage
    this.scheduler = scheduler
    this.factory = factory
    this.onFault = onFault
    this.onChange = onChange
    /** @type {boolean | undefined} Saved-content eligibility until storage may have changed. */
    this.storedIsSessionSaved = undefined
    /** Whether this session has withdrawn its save until a full save succeeds. */
    this.sessionSaveWithdrawn = false
    /** @type {Fault[]} */
    this.faults = []
    this.rows = 20
    this.columns = 10
    /** @type {unknown} Timer handle, null when no gravity is scheduled. */
    this.gameLoopTask = null
    /** @type {unknown} Timer handle, null when no lock delay is running. */
    this.lockDelayTask = null
    this.lockDelayResetCount = 0
    this.lowestRowReached = 0
    this.maxLockDelayResets = 15
    this.lockDelayInterval = 0.5
    this.canHoldTetromino = true
    /** @type {Tetromino | null} */
    this.heldTetromino = null
    /** @type {GameStateValue} */
    this.state = GameState.gameOver
    /** Whether the pause screen is asking the player to confirm New Game, which gives up the game. */
    this.isConfirmingNewGame = false
    /** Counts every change to the locked blocks, so the page knows when to redraw them. */
    this.boardVersion = 0
    /** @type {MomentValue | null} The strongest thing to feel in the current action or timer. */
    this.moment = null
    this.score = 0
    this.currentTetromino = this.factory.generate().spawned(this.columns)
    this.nextTetrominos = this.generateUpcoming()
    this.gameBoard = createBoard(this.rows, this.columns)
  }

  get level() {
    return Math.floor(this.score / 1000) + 1
  }

  generateUpcoming() {
    return Array.from({ length: UPCOMING_COUNT }, () => this.factory.generate())
  }

  /**
   * @param {string} key
   * @returns {string | null}
   */
  readItem(key) {
    return readItem(this, key)
  }

  get highScore() {
    return readHighScore(this)
  }

  /** @param {number} value */
  set highScore(value) {
    writeHighScore(this, value)
  }

  /** @param {string} key @returns {{kind: 'value', value: string} | {kind: 'absent', value: null} | {kind: 'unreadable', value: null}} */
  readSaveItem(key) {
    return readSaveItem(this, key)
  }

  readSavedSession() {
    return readSavedSession(this)
  }

  get isSessionSaved() {
    return readIsSessionSaved(this)
  }

  /** @param {boolean} value */
  set isSessionSaved(value) {
    writeIsSessionSaved(this, value)
  }

  storageChanged() {
    storageChanged(this)
  }

  get standardDropInterval() {
    return Math.max(0.25, 0.7 - 0.02 * (this.level - 1))
  }

  resetGameSession() {
    resetGameSession(this)
  }

  loadGameSession() {
    loadGameSession(this)
  }

  saveGameSession() {
    saveGameSession(this)
  }

  generateNextTetromino() {
    // Never undefined: the queue always holds three pieces (checked by SAF-4).
    const [next] = this.nextTetrominos.splice(0, 1)
    this.currentTetromino = next.spawned(this.columns)
    this.nextTetrominos.push(this.factory.generate())
    this.canHoldTetromino = true
    this.resetLockDelayForNewPiece()

    if (!this.currentTetromino.fits(this.gameBoard)) {
      this.state = GameState.gameOver
      this.moment = Moment.gameOver
      this.isSessionSaved = false
      this.stopGameLoop()
    } else {
      this.landIfResting()
    }
  }

  dropTetromino() {
    if (this.state !== GameState.playing) return
    if (!this.isOnSurface) {
      // No lock delay can be running: it only runs while the piece rests on
      // something (checked by the invariant monitor).
      this.currentTetromino.position = below(this.currentTetromino.position)
      this.noteLowestRow()
    }
    this.landIfResting()
    if (isPlaying(this)) {
      this.startGameLoop()
    }
  }

  get isOnSurface() {
    return !this.currentTetromino.fits(
      this.gameBoard,
      below(this.currentTetromino.position)
    )
  }

  startLockDelay() {
    startLockDelay(this)
  }

  landIfResting() {
    landIfResting(this)
  }

  pieceLanded() {
    pieceLanded(this)
  }

  resetLockDelay() {
    resetLockDelay(this)
  }

  noteLowestRow() {
    return noteLowestRow(this)
  }

  resetLockDelayForNewPiece() {
    resetLockDelayForNewPiece(this)
  }

  cancelLockDelay() {
    cancelLockDelay(this)
  }

  lockAndSpawnNext() {
    lockAndSpawnNext(this)
  }

  lockTetrominoInPlace() {
    lockTetrominoInPlace(this)
  }

  clearFullRows() {
    /** @type {number[]} */
    const completedLineIndices = []
    this.gameBoard.forEach((row, index) => {
      if (row.every((cell) => cell.isFilled)) completedLineIndices.push(index)
    })
    if (completedLineIndices.length === 0) return false
    this.moment = LINE_MOMENTS[completedLineIndices.length]
    const award = LINE_SCORES[completedLineIndices.length]
    const crossesLimit = award > Number.MAX_SAFE_INTEGER - this.score
    // Remove from the bottom up so earlier removals do not shift later ones.
    for (const index of completedLineIndices.reverse()) {
      this.gameBoard.splice(index, 1)
    }
    const newLines = createBoard(completedLineIndices.length, this.columns)
    this.gameBoard.unshift(...newLines)
    this.boardVersion += 1
    if (crossesLimit) {
      this.endScoreLimitedGame()
    } else {
      this.score += award
      this.highScore = Math.max(this.highScore, this.score)
      if (this.score === Number.MAX_SAFE_INTEGER) this.endScoreLimitedGame()
    }
    return true
  }

  endScoreLimitedGame() {
    this.highScore = Math.max(this.highScore, this.score)
    this.state = GameState.gameOver
    this.moment = Moment.gameOver
    this.stopGameLoop()
    this.cancelLockDelay()
    this.isSessionSaved = false
  }

  get ghostTetromino() {
    const ghost = this.currentTetromino.copy()
    ghost.position = position(
      ghost.position.row + ghost.dropDistance(this.gameBoard),
      ghost.position.column
    )
    return ghost
  }

  startGameLoop() {
    startGameLoop(this)
  }

  stopGameLoop() {
    stopGameLoop(this)
  }

  /**
   * @param {() => void} callback
   * @param {number} ms
   * @returns {unknown} The timer handle.
   */
  schedule(callback, ms) {
    return schedule(this, callback, ms)
  }

  /** @param {() => void} operation */
  guard(operation) {
    guard(this, operation)
  }

  /** @param {() => void} operation */
  runChecked(operation) {
    runChecked(this, operation)
  }

  /** @returns {string | null} */
  findInvariantViolation() {
    return findInvariantViolation(this)
  }

  /**
   * @param {string} reason
   * @param {unknown} [error]
   */
  failSafe(reason, error) {
    failSafe(this, reason, error)
  }

  // Player input

  /** @param {PlayerActionValue} action */
  handleAction(action) {
    this.guard(() => {
      this.performAction(action)
    })
  }

  /** @param {PlayerActionValue} action */
  performAction(action) {
    // New Game on the pause screen asks first, and a second New Game
    // confirms; any other action in between cancels the question.
    const newGameConfirmed = this.isConfirmingNewGame
    this.isConfirmingNewGame = false
    switch (action) {
      case PlayerAction.newGame:
        // From game over, or while paused to give up that game, once the
        // player confirms, so one stray press cannot end a game.
        if (this.state === GameState.playing) return
        if (this.state === GameState.paused && !newGameConfirmed) {
          this.isConfirmingNewGame = true
          return
        }
        this.resetGameSession()
        this.state = GameState.playing
        this.startGameLoop()
        break
      case PlayerAction.continueGame:
        if (this.state !== GameState.gameOver) return
        this.loadGameSession()
        break
      case PlayerAction.pause:
        if (this.state !== GameState.playing) return
        this.state = GameState.paused
        this.stopGameLoop()
        if (this.lockDelayTask !== null) {
          // A pause after the 15th restart records 16, not another restart.
          this.lockDelayResetCount += 1
        }
        this.cancelLockDelay()
        this.saveGameSession()
        break
      case PlayerAction.resume:
        if (this.state !== GameState.paused) return
        if (this.score === Number.MAX_SAFE_INTEGER) {
          this.endScoreLimitedGame()
          return
        }
        this.state = GameState.playing
        if (this.isOnSurface && this.lockDelayResetCount === 16)
          this.lockAndSpawnNext()
        else if (this.isOnSurface) this.startLockDelay()
        if (isPlaying(this)) this.startGameLoop()
        break
      case PlayerAction.moveLeft:
        this.moveTetromino(-1)
        break
      case PlayerAction.moveRight:
        this.moveTetromino(1)
        break
      case PlayerAction.hold:
        this.holdTetromino()
        break
      case PlayerAction.rotate:
        this.rotateTetromino()
        break
      case PlayerAction.rotateCounterclockwise:
        this.rotateTetromino(true)
        break
      case PlayerAction.drop:
        this.hardDrop()
        break
    }
  }

  togglePause() {
    this.handleAction(
      this.state === GameState.playing
        ? PlayerAction.pause
        : PlayerAction.resume
    )
  }

  softDrop() {
    this.isConfirmingNewGame = false
    this.guard(() => {
      this.dropTetromino()
    })
  }

  // Answers no to the pause screen's New Game question: the game stays paused.
  cancelNewGame() {
    this.guard(() => {
      this.isConfirmingNewGame = false
    })
  }

  hardDrop() {
    if (this.state !== GameState.playing) return
    this.moment = Moment.hardDrop
    // Locking brings in the next piece, which resets the lock delay.
    this.currentTetromino.position = this.ghostTetromino.position
    this.lockAndSpawnNext()
    if (isPlaying(this)) {
      this.startGameLoop()
    }
  }

  /** @param {number} deltaX */
  moveTetromino(deltaX) {
    if (this.state !== GameState.playing) return
    const newPosition = position(
      this.currentTetromino.position.row,
      this.currentTetromino.position.column + deltaX
    )
    if (this.currentTetromino.fits(this.gameBoard, newPosition)) {
      this.currentTetromino.position = newPosition
      this.resetLockDelay()
    }
  }

  holdTetromino() {
    if (this.state !== GameState.playing || !this.canHoldTetromino) return
    this.stopGameLoop()
    this.cancelLockDelay()
    const pieceToHold = this.currentTetromino.spawned(this.columns)
    if (this.heldTetromino) {
      const incoming = this.heldTetromino.spawned(this.columns)
      if (!incoming.fits(this.gameBoard)) {
        this.state = GameState.gameOver
        this.moment = Moment.gameOver
        this.isSessionSaved = false
        return
      }
      this.currentTetromino = incoming
      this.resetLockDelayForNewPiece()
      this.landIfResting()
    } else {
      this.generateNextTetromino()
    }
    this.heldTetromino = pieceToHold
    this.canHoldTetromino = false
    if (isPlaying(this)) this.startGameLoop()
  }

  /** @param {boolean} [counterclockwise] */
  rotateTetromino(counterclockwise = false) {
    if (this.state !== GameState.playing) return
    const previousState = this.currentTetromino.rotationState
    this.currentTetromino.rotate(this.gameBoard, counterclockwise)
    if (this.currentTetromino.rotationState !== previousState) {
      this.resetLockDelay()
    }
  }
}
