// Storage boundary of the game engine: the game's own storage keys, the
// shape checks a storage must pass, and every read and write of the high
// score and the saved session. Moved verbatim out of gameManager.js; each
// function takes the manager, calls its other members through it, and
// behavior is unchanged.

import { GameState, createBoard } from './gameState.js'
import {
  parseSession,
  serializeSession,
  parseSavedRecord,
  serializeSavedRecord
} from './session.js'

/** @typedef {import('./gameManager.js').GameManager} GameManager */
/** @typedef {import('./gameManager.js').Fault} Fault */
/** @typedef {{ getItem(key: string): unknown, setItem(key: string, value: string): void }} KeyValueStorage */

// Stored under names of the game's own: GitHub Pages serves every project of
// an account from one origin, and they all share its localStorage.
const HIGH_SCORE_KEY = 'tetris.highScore'
const IS_SESSION_SAVED_KEY = 'tetris.isSessionSaved'
const SAVED_SESSION_KEY = 'tetris.savedGameSession'
// The only keys a storage event from another tab can matter to (DSP-5).
export const GAME_STORAGE_KEYS = [
  HIGH_SCORE_KEY,
  IS_SESSION_SAVED_KEY,
  SAVED_SESSION_KEY
]

export function createMemoryStorage() {
  /** @type {Map<string, string>} */
  const values = new Map()
  return {
    /** @param {string} key */
    getItem: (key) => values.get(key) ?? null,
    /** @param {string} key @param {unknown} value */
    setItem: (key, value) => {
      values.set(key, String(value))
    },
    /** @param {string} key */
    removeItem: (key) => {
      values.delete(key)
    }
  }
}

// A storage must actually store: a slot holding a value without getItem and
// setItem cannot serve as one, so it falls back to memory exactly as an
// absent slot does.
// Exported for direct unit tests: the storage boundary's shape check.
/** @param {unknown} value @returns {value is KeyValueStorage} */
export function isKeyValueStorage(value) {
  if (typeof value !== 'object' || value === null) return false
  return (
    typeof Reflect.get(value, 'getItem') === 'function' &&
    typeof Reflect.get(value, 'setItem') === 'function'
  )
}

// A stored value is a string or null. A foreign object in the localStorage
// slot can return anything; reject such a value loudly instead of letting it
// flow into number conversion or JSON parsing as if it were text.
/** @param {unknown} value @returns {string | null} */
function checkStorageValue(value) {
  if (typeof value !== 'string' && value !== null)
    throw new TypeError(
      'storage.getItem returned a foreign value, not a string or null'
    )
  return value
}

/** @returns {KeyValueStorage} */
export function defaultStorage() {
  try {
    // Outside ordinary windows localStorage can be absent, not only throwing;
    // the fallback is the point.
    /** @type {unknown} */
    const slot = Reflect.get(globalThis, 'localStorage')
    if (isKeyValueStorage(slot)) return slot
  } catch {
    // Access can throw in private mode or sandboxed frames.
  }
  return createMemoryStorage()
}

/** @param {Fault} fault */
export function reportToConsole(fault) {
  console.error('Tetris stopped safely:', fault.reason, fault.error ?? '')
}

// Storage (@AppStorage equivalents). Reads and writes can throw when
// storage is blocked or full; the game keeps working either way.

/**
 * @param {GameManager} game
 * @param {string} key
 * @returns {string | null}
 */
export function readItem(game, key) {
  /** @type {unknown} */
  let value
  try {
    value = game.storage.getItem(key)
  } catch {
    // Unreadable storage counts as empty.
    return null
  }
  // Foreign values fail loudly, outside the unreadable catch above.
  return checkStorageValue(value)
}

/** @param {GameManager} game */
export function readHighScore(game) {
  const value = Number(game.readItem(HIGH_SCORE_KEY))
  return Number.isSafeInteger(value) ? Math.max(value, 0) : 0
}

/**
 * @param {GameManager} game
 * @param {number} value
 */
export function writeHighScore(game, value) {
  try {
    game.storage.setItem(HIGH_SCORE_KEY, String(value))
  } catch {
    // Not saved.
  }
}

// Save reads distinguish absent content from an operation that failed.
/** @param {GameManager} game @param {string} key @returns {{kind: 'value', value: string} | {kind: 'absent', value: null} | {kind: 'unreadable', value: null}} */
export function readSaveItem(game, key) {
  /** @type {unknown} */
  let value
  try {
    value = game.storage.getItem(key)
  } catch {
    return { kind: 'unreadable', value: null }
  }
  // Foreign values fail loudly, outside the unreadable catch above.
  const checked = checkStorageValue(value)
  return checked === null
    ? { kind: 'absent', value: null }
    : { kind: 'value', value: checked }
}

// Always fresh: Continue cannot restore an object from an earlier check.
/** @param {GameManager} game */
export function readSavedSession(game) {
  if (game.sessionSaveWithdrawn) return null
  const content = game.readSaveItem(SAVED_SESSION_KEY)
  if (content.kind !== 'value') return null
  const record = parseSavedRecord(content.value)
  const session =
    record &&
    parseSession(record.position, { rows: game.rows, columns: game.columns })
  if (!session) game.isSessionSaved = false
  return record?.available ? session : null
}

// The page checks every frame; unchanged eligibility needs no more reads.
/** @param {GameManager} game */
export function readIsSessionSaved(game) {
  game.storedIsSessionSaved ??= game.readSavedSession() !== null
  return game.storedIsSessionSaved
}

/**
 * @param {GameManager} game
 * @param {boolean} value
 */
export function writeIsSessionSaved(game, value) {
  if (value) return // Publication happens only in saveGameSession.
  game.sessionSaveWithdrawn = true
  game.storageChanged()
  const content = game.readSaveItem(SAVED_SESSION_KEY)
  if (content.kind !== 'value') return
  const record = parseSavedRecord(content.value)
  const valid =
    record &&
    parseSession(record.position, { rows: game.rows, columns: game.columns })
  try {
    if (record && valid) {
      if (record.available)
        game.storage.setItem(
          SAVED_SESSION_KEY,
          serializeSavedRecord(record.position, false)
        )
    } else {
      // Refused content is retained verbatim, including malformed envelopes.
      game.storage.setItem(IS_SESSION_SAVED_KEY, 'false')
    }
  } catch {
    // This session stays withdrawn even when storage refuses the write.
  }
}

// Called when another tab changes storage, so stale values are not used.
/** @param {GameManager} game */
export function storageChanged(game) {
  game.storedIsSessionSaved = undefined
}

/** @param {GameManager} game */
export function resetGameSession(game) {
  game.state = GameState.paused
  game.gameBoard = createBoard(game.rows, game.columns)
  game.boardVersion += 1
  game.score = 0
  // A full bag, so the game's first seven pieces are all different.
  game.factory.resetBag?.()
  game.currentTetromino = game.factory.generate().spawned(game.columns)
  game.nextTetrominos = game.generateUpcoming()
  game.heldTetromino = null
  game.canHoldTetromino = true
  game.resetLockDelayForNewPiece()
  game.isSessionSaved = false
}

// Loads a valid saved game. A refused save stays stored, but Continue
// attempts to mark it unavailable. A missing or unreadable save is left alone.
/** @param {GameManager} game */
export function loadGameSession(game) {
  const session = game.readSavedSession()
  if (!session) return
  game.storageChanged()
  game.state = GameState.paused
  game.gameBoard = session.gameBoard
  game.boardVersion += 1
  game.score = session.score
  game.currentTetromino = session.currentTetromino
  game.nextTetrominos = session.nextTetrominos
  game.heldTetromino = session.heldTetromino
  game.canHoldTetromino = session.canHoldTetromino
  game.factory.resetBag?.(session.bag)
  game.cancelLockDelay()
  game.lockDelayResetCount = session.lockDelayResetCount
  game.lowestRowReached = session.lowestRowReached
}

/** @param {GameManager} game */
export function saveGameSession(game) {
  let session
  let record
  try {
    session = serializeSession(game)
    if (!parseSession(session, { rows: game.rows, columns: game.columns }))
      throw new Error()
    record = serializeSavedRecord(session, true)
  } catch (error) {
    // Serialization is an engine failure, not a refused storage operation.
    // Still withdraw the failed save before the guard reports the error.
    game.isSessionSaved = false
    throw error
  }
  try {
    game.storage.setItem(SAVED_SESSION_KEY, record)
  } catch {
    game.isSessionSaved = false
    return
  }
  game.storageChanged()
  game.sessionSaveWithdrawn = false
}
