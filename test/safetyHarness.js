// Shared helpers for the fault-containment tests: a factory that fails when
// told, a game recording its faults, and the safe-stop assertion. Moved
// verbatim out of safety.test.js; behavior is unchanged.

import assert from 'node:assert/strict'

import { GameState } from '../public/game/gameState.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import { newGame, pieceByColor } from './helpers.js'
import { present } from './json.js'

/** @typedef {import('../public/game/gameManager.js').Fault} Fault */
/** @typedef {import('../public/game/gameManager.js').GameManager} GameManager */
/** @typedef {import('./helpers.js').FakeScheduler} FakeScheduler */

// A factory that works until told to fail.
export function breakableFactory(color = PieceColors.yellow) {
  const factory = {
    broken: false,
    generate: () => {
      if (factory.broken) throw new Error('factory failure')
      return pieceByColor(color)
    }
  }
  return factory
}

/** @param {Parameters<typeof newGame>[0]} [options] */
export function recordingGame(options = {}) {
  /** @type {Fault[]} */
  const reported = []
  const result = newGame({
    onFault: (fault) => reported.push(fault),
    ...options
  })
  return { ...result, reported }
}

/**
 * The message of a reported fault's error object; a fault without one fails.
 * @param {Fault | undefined} fault
 */
export function faultMessage(fault) {
  const error = present(fault).error
  assert.ok(typeof error === 'object' && error !== null)
  /** @type {unknown} */
  const message = Reflect.get(error, 'message')
  return message
}

/**
 * @param {GameManager} game
 * @param {FakeScheduler} scheduler
 * @param {Fault[]} reported
 * @param {string} reason
 */
export function assertSafeStop(game, scheduler, reported, reason) {
  assert.equal(game.state, GameState.gameOver)
  assert.equal(scheduler.pending, 0, 'every timer stopped')
  assert.equal(game.gameLoopTask, null)
  assert.equal(game.lockDelayTask, null)
  assert.equal(reported.length, 1)
  assert.equal(reported[0].reason, reason)
  assert.deepEqual(game.faults, reported)
}

// Reflect.set reports whether the write landed; the assertion keeps a refused
// poke from silently passing.
/**
 * @param {object} target
 * @param {string | number} key
 * @param {unknown} value
 */
export function poke(target, key, value) {
  assert.ok(Reflect.set(target, key, value))
}
