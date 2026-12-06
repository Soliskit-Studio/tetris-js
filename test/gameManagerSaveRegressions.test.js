import { test } from 'node:test'
import assert from 'node:assert/strict'

import { GameManager, createMemoryStorage } from '../public/game/gameManager.js'
import { GameState, PlayerAction } from '../public/game/gameState.js'
import { position } from '../public/game/position.js'
import { parseSavedRecord } from '../public/game/session.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import {
  dropVerticalIIntoColumn9,
  fillRows,
  filled,
  filledCells,
  fixedFactory,
  newGame,
  sequenceFactory,
  repeatUntil
} from './helpers.js'
import {
  jsonArray,
  jsonObject,
  parseJsonObject,
  stringifyLike
} from './json.js'
import {
  landOnSurface,
  parseRecord,
  readRecord,
  snapshot
} from './gameManagerHarness.js'

const { cyan, yellow, purple, green } = PieceColors

// Found by mutation testing: each test below catches a wrong change that
// the tests above let through.

void test('saves keep the prefixed storage key with the new labeled format [STA-4] [SCO-3]', () => {
  const { game, storage } = newGame({ factory: fixedFactory(cyan) })
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  assert.equal(storage.getItem('tetris.highScore'), '100')
  assert.equal(readRecord(storage, 'tetris.savedGameSession').available, true)
  assert.ok(storage.getItem('tetris.savedGameSession'))
})

void test('by default gravity runs on the browser timers, and a soft drop replaces the pending tick [PLY-2] [PLY-3]', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const game = new GameManager({ storage: createMemoryStorage() })
  game.handleAction(PlayerAction.newGame)
  t.mock.timers.tick(600)
  game.softDrop()
  t.mock.timers.tick(100) // the old tick would have been due now
  assert.equal(game.currentTetromino.position.row, 1)
  t.mock.timers.tick(600)
  assert.equal(game.currentTetromino.position.row, 2)
})

void test('a new game starts with a fresh lock delay, whatever the last game left behind [PLY-6] [STA-1]', () => {
  const { game, scheduler } = newGame({ factory: fixedFactory(yellow) })
  game.lockDelayResetCount = 15
  game.lowestRowReached = 19
  game.state = GameState.gameOver
  game.stopGameLoop()
  game.handleAction(PlayerAction.newGame)
  landOnSurface(game)
  game.softDrop()
  assert.equal(filledCells(game), 0, 'waits instead of locking at once')
  scheduler.advance(500)
  assert.equal(filledCells(game), 4)
})

void test('if a save fails after an earlier one worked, the old save is no longer offered [STA-4] [SAF-2]', () => {
  const storage = createMemoryStorage()
  const setItem = storage.setItem
  let savesFail = false
  storage.setItem = (key, value) => {
    if (savesFail && key === 'tetris.savedGameSession')
      throw new Error('QuotaExceededError')
    setItem(key, value)
  }
  const { game } = newGame({ storage })
  game.togglePause()
  assert.equal(game.isSessionSaved, true)
  game.togglePause()
  savesFail = true
  game.togglePause()
  assert.equal(game.isSessionSaved, false)
})

void test('a soft drop that ends the game leaves no timers running [STA-3] [SAF-4]', () => {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const faults = []
  const { game, scheduler } = newGame({
    factory: fixedFactory(yellow),
    onFault: (fault) => faults.push(fault)
  })
  fillRows(
    game,
    [...Array(18).keys()].map((row) => row + 2),
    [0]
  )
  game.lockDelayResetCount = 15 // the landing locks at once
  game.softDrop()
  assert.equal(game.state, GameState.gameOver)
  assert.equal(scheduler.pending, 0)
  assert.deepEqual(faults, [])
})

void test('after a piece locks, the next piece waits a full gravity interval before falling [PLY-2] [PLY-6]', () => {
  const { game, scheduler } = newGame({ factory: fixedFactory(yellow) })
  repeatUntil(
    () => game.isOnSurface,
    () => {
      scheduler.advance(700)
    },
    'the piece landing by gravity'
  )
  scheduler.advance(500) // locks; the next piece appears
  assert.equal(filledCells(game), 4)
  assert.equal(game.currentTetromino.position.row, 0)
  scheduler.advance(699)
  assert.equal(game.currentTetromino.position.row, 0)
  scheduler.advance(1)
  assert.equal(game.currentTetromino.position.row, 1)
})

void test('a hard drop gives the next piece a full gravity interval [PLY-2] [PLY-4]', () => {
  const { game, scheduler } = newGame({ factory: fixedFactory(yellow) })
  scheduler.advance(600)
  game.handleAction(PlayerAction.drop)
  scheduler.advance(699)
  assert.equal(game.currentTetromino.position.row, 0)
  scheduler.advance(1)
  assert.equal(game.currentTetromino.position.row, 1)
})

void test('moves, rotations and pauses in the air do not use up lock delay resets [PLY-6] [STA-2]', () => {
  const { game } = newGame({ factory: fixedFactory(purple) })
  game.softDrop()
  game.softDrop()
  for (let i = 0; i < 20; i++)
    game.handleAction(
      [PlayerAction.moveLeft, PlayerAction.moveRight, PlayerAction.rotate][
        i % 3
      ]
    )
  game.togglePause()
  game.togglePause()
  assert.equal(game.lockDelayResetCount, 0)
})

void test('the 16th move on the surface does not extend the lock delay [PLY-6]', () => {
  const { game, scheduler } = newGame({ factory: fixedFactory(yellow) })
  landOnSurface(game)
  game.softDrop()
  for (let i = 0; i < 15; i++) {
    scheduler.advance(400)
    game.handleAction(
      i % 2 === 0 ? PlayerAction.moveLeft : PlayerAction.moveRight
    )
  }
  assert.equal(game.lockDelayResetCount, 15)
  scheduler.advance(400)
  game.handleAction(PlayerAction.moveLeft) // 16th
  scheduler.advance(100)
  assert.equal(filledCells(game), 4, 'locked 0.5s after the 15th reset')
})

void test('pressing rotate when the piece cannot turn does not extend the lock delay [PLY-6]', () => {
  const { game, scheduler } = newGame({ factory: fixedFactory(yellow) })
  landOnSurface(game)
  game.softDrop()
  scheduler.advance(400)
  game.handleAction(PlayerAction.rotate) // the O piece never turns
  assert.equal(game.lockDelayResetCount, 0)
  scheduler.advance(100)
  assert.equal(filledCells(game), 4)
})

void test('a rotation that kicks the piece down to a new lowest row resets the lock delay count [PLY-6]', () => {
  const { game } = newGame({ factory: fixedFactory(purple) })
  for (const [row, column] of [
    [15, 8],
    [18, 8],
    [15, 2],
    [15, 4],
    [17, 5]
  ])
    game.gameBoard[row][column] = filled()
  game.currentTetromino.position = position(15, 4)
  game.lowestRowReached = 15
  game.softDrop() // resting: the lock delay starts
  assert.notEqual(game.lockDelayTask, null)
  game.lockDelayResetCount = 5
  game.handleAction(PlayerAction.rotate)
  assert.equal(game.currentTetromino.position.row, 17, 'kicked two rows down')
  assert.equal(game.lockDelayResetCount, 0)
})

void test('a line clear that ends the game does not leave a save to continue [STA-3] [STA-4]', () => {
  const { game } = newGame({ factory: fixedFactory(cyan) })
  fillRows(game, [19], [9])
  for (const row of [0, 1])
    for (const column of [3, 4, 5, 6]) game.gameBoard[row][column] = filled()
  game.currentTetromino.rotationState = 1
  game.currentTetromino.position = position(2, 7) // vertical in column 9
  game.handleAction(PlayerAction.drop)
  assert.equal(game.score, 100)
  assert.equal(game.state, GameState.gameOver)
  assert.equal(game.isSessionSaved, false)
})

void test('continue is ignored during a game even when a save exists [STA-4]', () => {
  const { game } = newGame()
  game.togglePause()
  game.togglePause()
  game.handleAction(PlayerAction.moveLeft)
  const before = snapshot(game)
  game.handleAction(PlayerAction.continueGame)
  assert.equal(snapshot(game), before)
})

void test('a piece swapped in from hold starts with a fresh lock delay [PLY-6] [PLY-7]', () => {
  const { game, scheduler } = newGame({ factory: fixedFactory(yellow) })
  game.handleAction(PlayerAction.hold)
  game.handleAction(PlayerAction.drop) // hold is available again
  landOnSurface(game)
  game.lockDelayResetCount = 15
  game.lowestRowReached = 19
  game.handleAction(PlayerAction.hold) // the held piece comes in at the top
  landOnSurface(game)
  game.softDrop()
  assert.equal(filledCells(game), 4, 'only the first piece is locked')
  scheduler.advance(500)
  assert.equal(filledCells(game), 8)
})

void test('a first hold that brings in a piece with no room ends the game with no timers [STA-3] [PLY-7]', () => {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const faults = []
  const { game, scheduler } = newGame({
    factory: sequenceFactory([purple, yellow]),
    onFault: (fault) => faults.push(fault)
  })
  for (let i = 0; i < 5; i++) game.softDrop()
  game.gameBoard[0][4] = filled() // where the next piece appears
  game.handleAction(PlayerAction.hold)
  assert.equal(game.state, GameState.gameOver)
  assert.equal(scheduler.pending, 0)
  assert.deepEqual(faults, [])
})

void test('holding during the lock delay when the held piece has no room ends the game with no timers [PLY-6] [PLY-7] [STA-3]', () => {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const faults = []
  const { game, scheduler } = newGame({
    factory: sequenceFactory([purple, yellow, green]),
    onFault: (fault) => faults.push(fault)
  })
  game.handleAction(PlayerAction.hold)
  game.handleAction(PlayerAction.drop)
  landOnSurface(game)
  game.softDrop() // starts the lock delay
  assert.notEqual(game.lockDelayTask, null)
  fillRows(game, [1], [0, 1, 2, 6, 7, 8, 9]) // blocks where the held T would appear
  game.handleAction(PlayerAction.hold)
  assert.equal(game.state, GameState.gameOver)
  assert.equal(scheduler.pending, 0)
  assert.deepEqual(faults, [])
})

// Serializer fault regressions use injected failures, not organic errors.
const serializerSavedKey = 'tetris.savedGameSession'

/**
 * @param {GameManager} game
 * @param {import('../public/game/gameManager.js').KeyValueStorage} storage
 */
function rememberWrittenBytes(game, storage) {
  game.handleAction(PlayerAction.pause)
  const bytes = storage.getItem(serializerSavedKey)
  assert.ok(bytes)
  const payload = parseJsonObject(parseRecord(bytes).position)
  // This is an engine-written byte-retention witness, not an independent
  // proof of B9/B16 semantic validity or the F29 last-good-save target.
  assert.equal(readRecord(storage, serializerSavedKey).available, true)
  assert.equal(payload.score, 0)
  const board = jsonArray(payload.gameBoard)
  assert.equal(board.length, 20)
  for (const rowValue of board) {
    const row = jsonArray(rowValue)
    assert.equal(row.length, 10)
    for (const cell of row)
      assert.deepEqual(cell, { isFilled: false, color: null })
  }
  const current = jsonObject(payload.currentTetromino)
  assert.equal(current.color, PieceColors.cyan)
  assert.deepEqual(current.position, { row: 0, column: 3 })
  assert.equal(current.rotationState, 0)
  assert.equal(payload.lockDelayResetCount, 0)
  assert.equal(payload.lowestRowReached, 1)
  assert.equal(jsonArray(payload.nextTetrominos).length, 3)
  assert.equal(payload.heldTetromino, null)
  assert.equal(payload.canHoldTetromino, true)
  assert.deepEqual(payload.bag, [])
  game.handleAction(PlayerAction.resume)
  return bytes
}

for (const route of ['Pause', 'line clear']) {
  for (const refusedWithdrawal of [false, true]) {
    void test(`a serializer failure on ${route} stops safely even with withdrawal refused=${String(refusedWithdrawal)} [SAF-3] [STA-4] [SAF-2]`, () => {
      /** @type {import('../public/game/gameManager.js').Fault[]} */
      const reports = []
      const { game, storage, scheduler } = newGame({
        factory: fixedFactory(cyan),
        onFault: (fault) => reports.push(fault)
      })
      const before = rememberWrittenBytes(game, storage)
      if (route === 'line clear') {
        // Disclosed board setup: real locked-block colors, one open column,
        // no overlap with the spawned I and no already-full row.
        for (let column = 0; column < 9; column++) {
          game.gameBoard[19][column] = {
            isFilled: true,
            color: PieceColors.blue
          }
        }
      }
      /** @type {[string, string][]} */
      const writes = []
      const setItem = storage.setItem.bind(storage)
      storage.setItem = (key, value) => {
        writes.push([key, value])
        if (
          refusedWithdrawal &&
          key === serializerSavedKey &&
          parseSavedRecord(value)?.available === false
        )
          throw new Error('withdrawal refused')
        setItem(key, value)
      }
      const original = JSON.stringify
      const error = new Error('injected session serialization failure')
      let injections = 0
      /**
       * @param {unknown} value
       * @param {unknown} replacer
       * @param {unknown} space
       * @returns {string}
       */
      JSON.stringify = function (value, replacer, space) {
        if (
          typeof value === 'object' &&
          value !== null &&
          Object.hasOwn(value, 'gameBoard') &&
          Object.hasOwn(value, 'nextTetrominos')
        ) {
          injections += 1
          throw error
        }
        return stringifyLike(original, value, replacer, space)
      }
      try {
        if (route === 'Pause') game.handleAction(PlayerAction.pause)
        else dropVerticalIIntoColumn9(game)
      } finally {
        JSON.stringify = original
        storage.setItem = setItem
      }
      assert.equal(
        injections,
        1,
        'the guarded route reached the session serializer'
      )
      if (route === 'line clear')
        assert.equal(game.score, 100, 'an actual line cleared before saving')
      assert.equal(game.state, GameState.gameOver)
      assert.equal(game.gameLoopTask, null)
      assert.equal(game.lockDelayTask, null)
      assert.equal(scheduler.pending, 0, 'no outstanding engine timer firing')
      assert.equal(reports.length, 1)
      assert.equal(reports[0].reason, 'unexpected error')
      assert.equal(
        reports[0].error,
        error,
        'withdrawal failure cannot replace the original error'
      )
      assert.equal(
        readRecord(storage, serializerSavedKey).position,
        parseRecord(before).position,
        'exact earlier position bytes remain'
      )
      if (refusedWithdrawal)
        assert.equal(storage.getItem(serializerSavedKey), before)
      assert.ok(
        writes
          .filter(([key]) => key !== 'tetris.highScore')
          .every(
            ([key, value]) =>
              key === serializerSavedKey &&
              parseSavedRecord(value)?.available === false
          ),
        'saved-record writes only attempt metadata withdrawal'
      )
      assert.ok(
        writes.some(
          ([key, value]) =>
            key === serializerSavedKey &&
            parseSavedRecord(value)?.available === false
        ),
        'withdrawal was attempted'
      )
      assert.equal(
        game.isSessionSaved,
        false,
        'withdrawal holds for this session'
      )
      assert.equal(
        readRecord(storage, serializerSavedKey).available,
        refusedWithdrawal
      )
      // No reload promise for refused withdrawal. A new local save after
      // recovery is a normal successful-save control, not restoration of it.
      game.handleAction(PlayerAction.newGame)
      game.handleAction(PlayerAction.pause)
      assert.equal(game.state, GameState.paused)
      assert.equal(game.isSessionSaved, true)
      assert.equal(readRecord(storage, serializerSavedKey).available, true)
      assert.equal(reports.length, 1)
    })
  }
}

void test('a session storage-write failure stays nonfatal and attempts withdrawal [SAF-2] [STA-4]', () => {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const reports = []
  const { game, storage, scheduler } = newGame({
    factory: fixedFactory(cyan),
    onFault: (fault) => reports.push(fault)
  })
  const before = rememberWrittenBytes(game, storage)
  const setItem = storage.setItem.bind(storage)
  /** @type {[string, unknown][]} */
  const writes = []
  storage.setItem = (key, value) => {
    writes.push([key, value])
    if (key === serializerSavedKey) throw new Error('session write refused')
    setItem(key, value)
  }
  try {
    game.handleAction(PlayerAction.pause)
  } finally {
    storage.setItem = setItem
  }
  assert.equal(game.state, GameState.paused)
  assert.equal(scheduler.pending, 0)
  assert.deepEqual(reports, [])
  assert.equal(storage.getItem(serializerSavedKey), before)
  assert.ok(
    writes.some(
      ([key, value]) =>
        key === serializerSavedKey &&
        typeof value === 'string' &&
        parseSavedRecord(value)?.available === false
    )
  )
  assert.equal(game.isSessionSaved, false)
})

// Saving-publication regressions.
