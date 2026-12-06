// Shared helpers for the game-manager tests: stored-record readers, a board
// snapshot, a landing drive and storage whose writes throw. Moved verbatim
// out of gameManager.test.js; behavior is unchanged.

import assert from 'node:assert/strict'

import { GameManager, createMemoryStorage } from '../public/game/gameManager.js'
import { parseSavedRecord } from '../public/game/session.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import { createFakeScheduler, fixedFactory, repeatUntil } from './helpers.js'

/**
 * Removes a stored key; fails the test when the storage cannot remove.
 * @param {import('../public/game/gameManager.js').KeyValueStorage & { removeItem?(key: string): void }} storage
 * @param {string} key
 */
export function removeStored(storage, key) {
  if (!storage.removeItem) assert.fail('the storage has no removeItem')
  storage.removeItem(key)
}

/**
 * Reads and parses a stored record; fails the test when the record is absent
 * or invalid, which is exactly where the read sites already threw.
 * @param {import('../public/game/gameManager.js').KeyValueStorage} storage
 * @param {string} key
 */
export function readRecord(storage, key) {
  const raw = storage.getItem(key)
  assert.ok(raw)
  return parseRecord(raw)
}

/**
 * Parses saved-record bytes; fails the test when invalid, which is exactly
 * where the read sites already threw.
 * @param {unknown} text
 */
export function parseRecord(text) {
  assert.ok(typeof text === 'string', 'a written record is always a string')
  const record = parseSavedRecord(text)
  assert.ok(record)
  return record
}

/** @param {GameManager} game */
export function snapshot(game) {
  return JSON.stringify({
    state: game.state,
    score: game.score,
    current: game.currentTetromino,
    held: game.heldTetromino,
    next: game.nextTetrominos,
    board: game.gameBoard
  })
}

/** @param {GameManager} game */
export function landOnSurface(game) {
  repeatUntil(
    () => game.isOnSurface,
    () => {
      game.softDrop()
    },
    'the piece landing'
  )
}

// Storage whose writes throw for the listed keys (all keys when omitted).
/** @param {string[]} [failingKeys] */
export function failingStorage(failingKeys) {
  const storage = createMemoryStorage()
  const setItem = storage.setItem
  storage.setItem = (key, value) => {
    if (!failingKeys || failingKeys.includes(key))
      throw new Error('QuotaExceededError')
    setItem(key, value)
  }
  return storage
}

// The storage key every saved-session record uses.
export const DATA = 'tetris.savedGameSession'

// The flag the manager sets once a session save has been written.
export const FLAG = 'tetris.isSessionSaved'

/**
 * A manager bound to the given storage, with a fixed cyan factory.
 * @param {import('../public/game/gameManager.js').KeyValueStorage} storage
 */
export const manager = (storage) =>
  new GameManager({
    storage,
    scheduler: createFakeScheduler(),
    factory: fixedFactory(PieceColors.cyan)
  })
