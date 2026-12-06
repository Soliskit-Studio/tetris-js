// Lock delay: the short grace between a piece coming to rest and locking in
// place, with the limited resets that keep a piece from floating forever.
// Moved verbatim out of gameManager.js; each function takes the manager,
// calls its other members through it, and behavior is unchanged.

import { GameState } from './gameState.js'
import { isPlaying } from './gameLoop.js'

/** @typedef {import('./gameManager.js').GameManager} GameManager */

/** @param {GameManager} game */
export function startLockDelay(game) {
  game.scheduler.clearTimeout(game.lockDelayTask)
  // Leaving play cancels this timer (checked by SAF-4); a timer left
  // behind by a failed cancellation can still fire after the stop, so
  // the callback does game-changing work only while playing (SAF-3).
  game.lockDelayTask = game.schedule(() => {
    game.lockDelayTask = null
    // A timer left behind by a failed cancellation must not change a
    // stopped game when it fires.
    if (game.state !== GameState.playing) return
    game.lockAndSpawnNext()
    if (isPlaying(game)) game.startGameLoop()
  }, game.lockDelayInterval * 1000)
}

// The lock delay runs from the moment the piece comes to rest, however it
// got there: falling, moving, turning, appearing, or play resuming.
/** @param {GameManager} game */
export function landIfResting(game) {
  if (game.isOnSurface) game.pieceLanded()
}

/** @param {GameManager} game */
export function pieceLanded(game) {
  if (game.lockDelayTask !== null) return
  if (game.lockDelayResetCount >= game.maxLockDelayResets) {
    game.lockAndSpawnNext()
  } else {
    game.startLockDelay()
  }
}

/** @param {GameManager} game */
export function resetLockDelay(game) {
  const reachedNewLow = game.noteLowestRow()
  if (game.lockDelayTask === null) {
    game.landIfResting()
  } else if (!game.isOnSurface) {
    game.cancelLockDelay()
  } else if (
    reachedNewLow ||
    game.lockDelayResetCount < game.maxLockDelayResets
  ) {
    if (!reachedNewLow) game.lockDelayResetCount += 1
    game.startLockDelay()
  }
}

/** @param {GameManager} game */
export function noteLowestRow(game) {
  const row = Math.max(...game.currentTetromino.cells.map((cell) => cell.row))
  if (row <= game.lowestRowReached) return false
  game.lowestRowReached = row
  game.lockDelayResetCount = 0
  return true
}

/** @param {GameManager} game */
export function resetLockDelayForNewPiece(game) {
  game.cancelLockDelay()
  game.lockDelayResetCount = 0
  game.lowestRowReached = Math.max(
    ...game.currentTetromino.cells.map((cell) => cell.row)
  )
}

/** @param {GameManager} game */
export function cancelLockDelay(game) {
  game.scheduler.clearTimeout(game.lockDelayTask)
  game.lockDelayTask = null
}

/** @param {GameManager} game */
export function lockAndSpawnNext(game) {
  game.lockTetrominoInPlace()
  const clearedLines = game.clearFullRows()
  if (game.state !== GameState.playing) return
  game.generateNextTetromino()
  if (clearedLines && isPlaying(game)) {
    game.saveGameSession()
  }
}

// The piece always fits on the board (checked by the invariant monitor).
/** @param {GameManager} game */
export function lockTetrominoInPlace(game) {
  for (const cell of game.currentTetromino.cells) {
    game.gameBoard[cell.row][cell.column] = {
      isFilled: true,
      color: game.currentTetromino.color
    }
  }
  game.boardVersion += 1
}
