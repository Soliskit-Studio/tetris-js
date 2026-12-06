// Gravity timing and fault containment of the game engine: the game loop,
// the guard every way into the engine runs through, and the safe stop.
// Moved verbatim out of gameManager.js; each function takes the manager,
// calls its other members through it, and behavior is unchanged.

import { GameState, UPCOMING_COUNT } from './gameState.js'
import {
  isValidBoard,
  isValidFallingPiece,
  isValidPieceList
} from './tetromino.js'

/** @typedef {import('./gameManager.js').GameManager} GameManager */

const MAX_FAULTS_KEPT = 20

// Read current state after a call that may synchronously end play.
/** @param {GameManager} game */
export function isPlaying(game) {
  return game.state === GameState.playing
}

/** @param {GameManager} game */
export function startGameLoop(game) {
  game.stopGameLoop()
  const interval = game.standardDropInterval
  // Only runs while playing: leaving play stops it (checked by SAF-4).
  game.gameLoopTask = game.schedule(() => {
    game.gameLoopTask = null
    game.dropTetromino()
  }, interval * 1000)
}

/** @param {GameManager} game */
export function stopGameLoop(game) {
  game.scheduler.clearTimeout(game.gameLoopTask)
  game.gameLoopTask = null
}

// Fault containment

// Timers run their callback through the guard, like player actions.
/**
 * @param {GameManager} game
 * @param {() => void} callback
 * @param {number} ms
 * @returns {unknown} The timer handle.
 */
export function schedule(game, callback, ms) {
  return game.scheduler.setTimeout(() => {
    game.guard(callback)
  }, ms)
}

// Runs one operation, catching errors and checking the invariants after
// it, then reports that the game may have changed.
/**
 * @param {GameManager} game
 * @param {() => void} operation
 */
export function guard(game, operation) {
  game.runChecked(operation)
  game.onChange()
}

/**
 * @param {GameManager} game
 * @param {() => void} operation
 */
export function runChecked(game, operation) {
  /** @type {string | null} */
  let violation
  try {
    operation()
    // Inside the try too: state broken in a way the check does not expect
    // can make the check itself throw.
    violation = game.findInvariantViolation()
  } catch (error) {
    game.failSafe('unexpected error', error)
    return
  }
  if (violation) game.failSafe(violation)
}

// Returns a description of the first broken invariant, or null.
/**
 * @param {GameManager} game
 * @returns {string | null}
 */
export function findInvariantViolation(game) {
  const board = game.gameBoard
  if (
    !Array.isArray(board) ||
    board.length !== game.rows ||
    !board.every((row) => Array.isArray(row) && row.length === game.columns)
  ) {
    return 'board is not 20 by 10'
  }
  if (!isValidBoard(board)) return 'board contains an invalid cell'
  const upcoming = game.nextTetrominos
  if (upcoming.length !== UPCOMING_COUNT) return 'upcoming pieces missing'
  if (!isValidPieceList(upcoming)) return 'upcoming piece is not a valid piece'
  if (!Number.isSafeInteger(game.score) || game.score < 0)
    return 'score is invalid'
  if (
    game.state !== GameState.gameOver &&
    !isValidFallingPiece(game.currentTetromino, board)
  )
    return 'piece is invalid or overlaps the board'
  if (game.state === GameState.playing) {
    // The engine stores null for no timer and the scheduler's handle
    // otherwise. Undefined is neither, so the checks here report it.
    if (game.gameLoopTask == null) return 'gravity stopped while playing'
    if (game.lockDelayTask !== null && !game.isOnSurface)
      return 'lock delay running off the surface'
    if (game.lockDelayTask == null && game.isOnSurface)
      return 'piece resting with no lock delay'
  } else if (game.gameLoopTask !== null || game.lockDelayTask !== null) {
    return 'timers running while not playing'
  }
  return null
}

// Safe state: game over with every timer stopped. Storage is left alone,
// so the last good save can still be continued.
/**
 * @param {GameManager} game
 * @param {string} reason
 * @param {unknown} [error]
 */
export function failSafe(game, reason, error) {
  game.state = GameState.gameOver
  // A scheduler can refuse to cancel a timer; that must not skip the
  // record or the report. A forgotten timer left behind fires into a
  // game that is already over and changes nothing there.
  try {
    game.stopGameLoop()
  } catch {
    game.gameLoopTask = null
  }
  try {
    game.cancelLockDelay()
  } catch {
    game.lockDelayTask = null
  }
  const fault = { reason, error }
  // Keeping the record and reporting are tried apart, so neither can stop
  // the other, and the catches are empty, so nothing in them can throw.
  try {
    game.faults.push(fault)
    if (game.faults.length > MAX_FAULTS_KEPT) game.faults.shift()
  } catch {
    // Keeping the record must never make things worse.
  }
  try {
    game.onFault(fault)
  } catch {
    // Reporting must never make things worse.
  }
}
