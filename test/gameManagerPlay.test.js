import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  GAME_STORAGE_KEYS,
  GameManager,
  createMemoryStorage
} from '../public/game/gameManager.js'
import { GameState, PlayerAction } from '../public/game/gameState.js'
import { position } from '../public/game/position.js'
import { serializeSavedRecord } from '../public/game/session.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import {
  createFakeScheduler,
  dropVerticalIIntoColumn9,
  fillRows,
  filled,
  filledCells,
  fixedFactory,
  newGame,
  sequenceFactory,
  repeatUntil
} from './helpers.js'
import { jsonObject, parseJsonObject, remove } from './json.js'
import { landOnSurface, readRecord } from './gameManagerHarness.js'

const { cyan, yellow, purple, green, red, orange } = PieceColors

// Movement

void test('moving left and right stops at the walls [PLY-1] [PCE-6]', () => {
  const { game } = newGame({ factory: fixedFactory(yellow) })
  for (let i = 0; i < 10; i++) game.handleAction(PlayerAction.moveLeft)
  assert.equal(game.currentTetromino.position.column, 0)
  for (let i = 0; i < 10; i++) game.handleAction(PlayerAction.moveRight)
  assert.equal(game.currentTetromino.position.column, 8)
})

void test('moving is blocked by locked blocks [PLY-1] [PCE-6]', () => {
  const { game } = newGame({ factory: fixedFactory(yellow) })
  game.gameBoard[1][6] = filled()
  game.handleAction(PlayerAction.moveRight)
  assert.equal(game.currentTetromino.position.column, 4)
  game.handleAction(PlayerAction.moveLeft)
  assert.equal(game.currentTetromino.position.column, 3)
})

void test('soft drop moves down one row and restarts the gravity timer [PLY-3]', () => {
  const { game, scheduler } = newGame()
  scheduler.advance(600)
  game.softDrop()
  assert.equal(game.currentTetromino.position.row, 1)
  scheduler.advance(600)
  assert.equal(
    game.currentTetromino.position.row,
    1,
    'gravity waits a full interval after a soft drop'
  )
  scheduler.advance(100)
  assert.equal(game.currentTetromino.position.row, 2)
})

void test('gravity uses the current level speed [PLY-2]', () => {
  const { game, scheduler } = newGame()
  game.score = 10000 // level 11: 0.5s per row
  game.softDrop() // restarts gravity with the new speed
  scheduler.advance(500)
  assert.equal(game.currentTetromino.position.row, 2)
})

void test('the ghost piece shows where the piece would land without moving it [PLY-5]', () => {
  const { game } = newGame({ factory: fixedFactory(yellow) })
  assert.equal(game.ghostTetromino.position.row, 18)
  game.gameBoard[15][4] = filled()
  assert.deepEqual(game.ghostTetromino.position, position(13, 4))
  assert.equal(game.currentTetromino.position.row, 0)
  assert.notEqual(game.ghostTetromino, game.currentTetromino)
})

void test('hard drop lands on the stack and brings in the next piece [PLY-4] [PLY-8]', () => {
  const { game } = newGame({ factory: sequenceFactory([yellow, purple]) })
  game.gameBoard[15][4] = filled()
  const next = game.nextTetrominos[0]
  game.handleAction(PlayerAction.drop)
  for (const [row, column] of [
    [13, 4],
    [13, 5],
    [14, 4],
    [14, 5]
  ]) {
    assert.ok(
      game.gameBoard[row][column].isFilled,
      `${String(row)},${String(column)}`
    )
    assert.equal(game.gameBoard[row][column].color, yellow)
  }
  assert.equal(game.currentTetromino.color, next.color)
  assert.deepEqual(game.currentTetromino.position, position(0, 3))
  assert.equal(game.nextTetrominos.length, 3)
  assert.equal(game.score, 0)
})

// Line clears and scoring

for (const [lines, points] of [
  [1, 100],
  [2, 300],
  [3, 500],
  [4, 800]
]) {
  void test(`clearing ${String(lines)} line${lines > 1 ? 's' : ''} at once scores ${String(points)} [SCO-1]`, () => {
    const { game } = newGame({ factory: fixedFactory(cyan) })
    fillRows(
      game,
      Array.from({ length: lines }, (_, i) => 19 - i),
      [9]
    )
    dropVerticalIIntoColumn9(game)
    assert.equal(game.score, points)
    assert.equal(
      filledCells(game),
      4 - lines,
      'only the unused part of the I piece is left'
    )
  })
}

void test('rows above a cleared line move down unchanged [SCO-1]', () => {
  const { game } = newGame({ factory: fixedFactory(cyan) })
  game.gameBoard[10][0] = filled(red)
  game.gameBoard[12][3] = filled(green)
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  assert.equal(game.gameBoard[11][0].color, red)
  assert.equal(game.gameBoard[13][3].color, green)
  assert.ok(!game.gameBoard[10][0].isFilled)
  assert.ok(!game.gameBoard[12][3].isFilled)
  assert.ok(
    game.gameBoard[0].every((cell) => !cell.isFilled),
    'a new empty row appears at the top'
  )
  assert.equal(game.gameBoard.length, 20)
})

void test('lines that are not next to each other clear together [SCO-1]', () => {
  const { game } = newGame({ factory: fixedFactory(cyan) })
  fillRows(game, [17, 19], [9])
  fillRows(game, [18], [0, 9])
  dropVerticalIIntoColumn9(game)
  assert.equal(game.score, 300)
  const bottom = game.gameBoard[19]
  assert.ok(!bottom[0].isFilled, 'the row with a gap dropped to the bottom')
  assert.ok(bottom.slice(1).every((cell) => cell.isFilled))
  assert.ok(
    game.gameBoard[18][9].isFilled,
    'top of the I piece dropped two rows'
  )
  assert.equal(filledCells(game), 10)
})

void test('the level goes up every 1000 points and speeds up gravity [SCO-2] [PLY-2]', () => {
  const { game } = newGame({ factory: fixedFactory(cyan) })
  game.score = 900
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  assert.equal(game.score, 1000)
  assert.equal(game.level, 2)
  assert.ok(Math.abs(game.standardDropInterval - 0.68) < 1e-9)
})

void test('the high score is saved when beaten and kept when not [SCO-3]', () => {
  const storage = createMemoryStorage()
  const { game } = newGame({ storage, factory: fixedFactory(cyan) })
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  assert.equal(storage.getItem('tetris.highScore'), '100')
  assert.equal(
    new GameManager({ scheduler: createFakeScheduler(), storage }).highScore,
    100
  )

  const best = createMemoryStorage()
  best.setItem('tetris.highScore', '5000')
  const { game: second } = newGame({
    storage: best,
    factory: fixedFactory(cyan)
  })
  fillRows(second, [19], [9])
  dropVerticalIIntoColumn9(second)
  assert.equal(second.score, 100)
  assert.equal(second.highScore, 5000)
})

void test('a withdrawal write that storage refuses counts for the rest of the session [STA-4] [SAF-2]', () => {
  const storage = createMemoryStorage()
  const { game } = newGame({ storage, factory: fixedFactory(yellow) })
  game.togglePause() // pausing saves the game
  assert.equal(game.isSessionSaved, true)
  game.togglePause()
  const setItem = storage.setItem
  storage.setItem = () => {
    throw new Error('storage refuses writes')
  }
  game.togglePause() // the save fails, and so does the withdrawal write
  assert.equal(
    readRecord(storage, 'tetris.savedGameSession').available,
    true,
    'the old record remains available'
  )
  assert.equal(game.isSessionSaved, false, 'the failed withdrawal still holds')
  assert.equal(game.isSessionSaved, false, 'and holds on every later check')
  const reloaded = new GameManager({
    scheduler: createFakeScheduler(),
    storage,
    factory: fixedFactory(yellow)
  })
  assert.equal(
    reloaded.isSessionSaved,
    true,
    'after a reload the stored flag governs again'
  )
  storage.setItem = setItem // storage recovers
  game.togglePause()
  game.togglePause() // pausing saves again
  assert.equal(game.isSessionSaved, true, 'a save that lands governs again')
})

void test('a refused availability write withdraws locally without replacing the prior bytes [STA-4] [SAF-2]', () => {
  const storage = createMemoryStorage()
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const reports = []
  const { game, scheduler } = newGame({
    storage,
    factory: fixedFactory(yellow),
    onFault: (fault) => reports.push(fault)
  })
  game.togglePause()
  assert.equal(game.isSessionSaved, true)
  const before = storage.getItem('tetris.savedGameSession')
  game.togglePause()
  storage.setItem('tetris.isSessionSaved', 'true')
  const setItem = storage.setItem
  /** @type {[string, unknown][]} */
  const writes = []
  storage.setItem = (key, value) => {
    writes.push([key, value])
    if (key === 'tetris.savedGameSession')
      throw new Error('storage refuses record writes')
    setItem(key, value)
  }
  game.togglePause()
  assert.equal(readRecord(storage, 'tetris.savedGameSession').available, true)
  assert.equal(game.isSessionSaved, false)
  assert.equal(storage.getItem('tetris.savedGameSession'), before)
  assert.equal(writes.length, 2)
  assert.ok(writes.every(([key]) => key === 'tetris.savedGameSession'))
  assert.equal(game.state, GameState.paused)
  assert.equal(scheduler.pending, 0)
  assert.deepEqual(reports, [])
  storage.setItem = setItem
})

void test('the game stores everything under names of its own [APP-6]', () => {
  const storage = createMemoryStorage()
  const written = new Set()
  const setItem = storage.setItem
  storage.setItem = (key, value) => {
    written.add(key)
    setItem(key, value)
  }
  const { game } = newGame({ storage, factory: fixedFactory(cyan) })
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  game.togglePause()
  assert.deepEqual([...written].sort(), [
    'tetris.highScore',
    'tetris.savedGameSession'
  ])
})

void test('the cross-tab key list admits the persisted game keys and rejects others [DSP-5]', () => {
  // Tabs of the page share its origin's localStorage, so the page reacts
  // when another tab changes one of the game's own persisted keys, and
  // ignores any other key.
  for (const key of [
    'tetris.highScore',
    'tetris.isSessionSaved',
    'tetris.savedGameSession'
  ])
    assert.ok(GAME_STORAGE_KEYS.includes(key), `${key} must matter`)
  assert.ok(!GAME_STORAGE_KEYS.includes('other.app'))
})

void test('the engine reports every action and timer, so the page draws only then [DSP-3]', () => {
  let changes = 0
  const { game, scheduler } = newGame({
    factory: fixedFactory(yellow),
    onChange: () => {
      changes += 1
    }
  })
  assert.equal(changes, 1, 'new game')
  game.handleAction(PlayerAction.moveLeft)
  game.softDrop()
  game.togglePause()
  game.togglePause()
  assert.equal(changes, 5)
  scheduler.advance(700)
  assert.equal(changes, 6, 'gravity')
})

void test('every action and timer reports the strongest moment to feel, or none [INP-7]', () => {
  /** @type {unknown[]} */
  const moments = []
  /** @param {import('./helpers.js').PieceSource} factory */
  const play = (factory) => {
    const played = newGame({
      factory,
      onChange: (moment) => {
        moments.push(moment)
      }
    })
    moments.length = 0
    return played
  }
  /** @param {string} message @param {unknown[]} expected */
  const felt = (message, ...expected) => {
    assert.deepEqual(moments.splice(0), expected, message)
  }

  const { game, scheduler } = play(fixedFactory(cyan))
  game.handleAction(PlayerAction.moveLeft)
  game.handleAction(PlayerAction.rotate)
  game.softDrop()
  game.togglePause()
  game.togglePause()
  game.handleAction(PlayerAction.hold)
  scheduler.advance(700)
  felt('playing on', null, null, null, null, null, null, null)
  game.handleAction(PlayerAction.drop)
  felt('a hard drop', 'hardDrop')
  game.handleAction(PlayerAction.moveLeft)
  felt('the drop is not felt twice', null)
  landOnSurface(game)
  moments.length = 0
  scheduler.advance(500)
  felt('a piece that settles', 'lock')

  for (const [lines, moment] of [
    [1, 'oneLine'],
    [2, 'twoLines'],
    [3, 'threeLines'],
    [4, 'fourLines']
  ]) {
    const { game } = play(fixedFactory(cyan))
    fillRows(
      game,
      Array.from({ length: Number(lines) }, (_, i) => 19 - i),
      [9]
    )
    dropVerticalIIntoColumn9(game)
    assert.equal(moments.at(-1), moment)
  }

  const full = play(fixedFactory(cyan)).game
  fillRows(full, [0, 1], [0])
  moments.length = 0
  full.handleAction(PlayerAction.drop)
  felt('no room for the next piece', 'gameOver')

  const swap = play(sequenceFactory([purple, yellow, green])).game
  swap.handleAction(PlayerAction.hold)
  swap.handleAction(PlayerAction.drop)
  fillRows(swap, [1], [0, 1, 2, 6, 7, 8, 9])
  moments.length = 0
  swap.handleAction(PlayerAction.hold)
  felt('no room for the held piece', 'gameOver')

  const limit = play(fixedFactory(cyan)).game
  limit.score = Number.MAX_SAFE_INTEGER - 100
  fillRows(limit, [19], [9])
  dropVerticalIIntoColumn9(limit)
  assert.equal(moments.at(-1), 'gameOver', 'the score limit')
})

void test('checking for a saved game reads storage once, not on every frame [DSP-3]', () => {
  const storage = createMemoryStorage()
  const getItem = storage.getItem
  let reads = 0
  storage.getItem = (key) => {
    if (key === 'tetris.savedGameSession') reads += 1
    return getItem(key)
  }
  const game = new GameManager({
    scheduler: createFakeScheduler(),
    storage,
    factory: fixedFactory(yellow)
  })
  for (let frame = 0; frame < 60; frame++)
    assert.equal(game.isSessionSaved, false)
  assert.equal(reads, 1)
  game.handleAction(PlayerAction.newGame)
  game.togglePause()
  for (let frame = 0; frame < 60; frame++)
    assert.equal(game.isSessionSaved, true)
  assert.equal(reads, 3, 'new-game absence check then read once after saving')
})

void test('a game saved in another tab can be continued once storage reports the change [STA-4]', () => {
  const storage = createMemoryStorage()
  const game = new GameManager({ scheduler: createFakeScheduler(), storage })
  assert.equal(game.isSessionSaved, false)
  const otherTab = new GameManager({
    scheduler: createFakeScheduler(),
    storage,
    factory: fixedFactory(yellow)
  })
  otherTab.handleAction(PlayerAction.newGame)
  otherTab.togglePause()
  game.storageChanged()
  assert.equal(game.isSessionSaved, true)
  game.handleAction(PlayerAction.continueGame)
  assert.equal(game.state, GameState.paused)
  assert.equal(game.currentTetromino.color, yellow)
})

void test('the session is saved after a line clear but not after a plain lock [STA-4]', () => {
  const { game, storage } = newGame({ factory: fixedFactory(cyan) })
  game.handleAction(PlayerAction.drop)
  assert.equal(game.isSessionSaved, false)
  assert.equal(storage.getItem('tetris.savedGameSession'), null)
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  assert.equal(game.score, 100)
  assert.equal(game.isSessionSaved, true)
  assert.ok(
    parseJsonObject(readRecord(storage, 'tetris.savedGameSession').position)
      .gameBoard
  )
})

// Lock delay

void test('a piece brought to rest by gravity locks 0.5s after touching down [PLY-6]', () => {
  const { game, scheduler } = newGame({ factory: fixedFactory(yellow) })
  repeatUntil(
    () => game.isOnSurface,
    () => {
      scheduler.advance(700)
    },
    'the piece landing by gravity'
  )
  assert.notEqual(
    game.lockDelayTask,
    null,
    'the lock delay starts on touchdown'
  )
  scheduler.advance(499)
  assert.equal(filledCells(game), 0)
  scheduler.advance(1)
  assert.equal(filledCells(game), 4)
})

void test('moving off a ledge cancels the lock delay and the piece keeps falling [PLY-6]', () => {
  const { game, scheduler } = newGame({ factory: fixedFactory(yellow) })
  game.gameBoard[10][5] = filled()
  landOnSurface(game)
  game.softDrop() // lands on the ledge
  assert.notEqual(game.lockDelayTask, null)
  game.handleAction(PlayerAction.moveLeft)
  assert.equal(game.lockDelayTask, null)
  assert.equal(game.isOnSurface, false)
  scheduler.advance(700)
  assert.equal(game.currentTetromino.position.row, 9)
})

void test('reaching a new lowest row resets the lock delay move count [PLY-6]', () => {
  const { game } = newGame({ factory: fixedFactory(yellow) })
  game.gameBoard[10][5] = filled()
  landOnSurface(game)
  game.softDrop()
  game.handleAction(PlayerAction.moveLeft) // leaving the ledge is not a reset
  assert.equal(game.lockDelayResetCount, 0)
  game.softDrop()
  assert.equal(game.lockDelayResetCount, 0)
})

void test('a continued game keeps the lock-delay count and lowest row [PLY-6] [STA-4]', () => {
  const storage = createMemoryStorage()
  const { game } = newGame({ factory: fixedFactory(yellow), storage })
  landOnSurface(game)
  game.handleAction(PlayerAction.moveLeft)
  game.handleAction(PlayerAction.moveRight)
  assert.equal(game.lockDelayResetCount, 2, 'two moves while resting')
  const restRow = Math.max(
    ...game.currentTetromino.cells.map((cell) => cell.row)
  )
  game.togglePause()
  assert.equal(
    game.lockDelayResetCount,
    3,
    'the pause itself counts as one reset'
  )
  const continued = new GameManager({
    scheduler: createFakeScheduler(),
    storage
  })
  assert.equal(continued.isSessionSaved, true)
  continued.handleAction(PlayerAction.continueGame)
  assert.equal(continued.state, GameState.paused)
  assert.equal(continued.lockDelayResetCount, 3)
  assert.equal(continued.lowestRowReached, restRow)
})

void test('a save missing required history is refused whole [PLY-6] [STA-6]', () => {
  const storage = createMemoryStorage()
  const { game } = newGame({ factory: fixedFactory(yellow), storage })
  landOnSurface(game)
  game.handleAction(PlayerAction.moveLeft)
  game.handleAction(PlayerAction.moveRight)
  assert.ok(game.lockDelayResetCount > 0, 'moves while resting burn resets')
  game.togglePause()
  // Simulate a save from before the lock-delay state was recorded.
  const saved = parseJsonObject(
    readRecord(storage, 'tetris.savedGameSession').position
  )
  remove(saved, 'lockDelayResetCount')
  remove(saved, 'lowestRowReached')
  storage.setItem(
    'tetris.savedGameSession',
    serializeSavedRecord(JSON.stringify(saved), true)
  )
  const continued = new GameManager({
    scheduler: createFakeScheduler(),
    storage
  })
  continued.handleAction(PlayerAction.continueGame)
  assert.equal(
    continued.state,
    GameState.gameOver,
    'missing history is refused whole'
  )
  assert.equal(continued.isSessionSaved, false)
})

void test('a continued save restores a remembered low below the piece [PLY-6] [STA-4]', () => {
  const storage = createMemoryStorage()
  const { game } = newGame({ factory: fixedFactory(yellow), storage })
  game.softDrop()
  game.softDrop()
  game.togglePause()
  // A wall-kick can leave the remembered low below the anchor (F20).
  const saved = parseJsonObject(
    readRecord(storage, 'tetris.savedGameSession').position
  )
  const anchorRow = jsonObject(jsonObject(saved.currentTetromino).position).row
  assert.equal(typeof anchorRow, 'number')
  saved.lowestRowReached = Number(anchorRow) + 2
  storage.setItem(
    'tetris.savedGameSession',
    serializeSavedRecord(JSON.stringify(saved), true)
  )
  const continued = new GameManager({
    scheduler: createFakeScheduler(),
    storage
  })
  continued.handleAction(PlayerAction.continueGame)
  assert.equal(continued.lowestRowReached, Number(anchorRow) + 2)
})

void test('the counterclockwise action turns the piece the other way [PCE-4] [INP-1]', () => {
  const { game } = newGame({ factory: fixedFactory(purple) })
  game.handleAction(PlayerAction.rotateCounterclockwise)
  assert.equal(game.currentTetromino.rotationState, 3)
  game.handleAction(PlayerAction.rotate)
  assert.equal(game.currentTetromino.rotationState, 0)
})

void test('rotating on the surface restarts the lock delay [PLY-6]', () => {
  const { game, scheduler } = newGame({ factory: fixedFactory(purple) })
  landOnSurface(game)
  game.softDrop()
  scheduler.advance(400)
  game.handleAction(PlayerAction.rotate) // kicks up one row to fit
  assert.equal(game.currentTetromino.rotationState, 1)
  assert.equal(game.lockDelayResetCount, 1)
  scheduler.advance(400)
  assert.equal(filledCells(game), 0, 'still unlocked 0.8s after landing')
  scheduler.advance(100)
  assert.equal(filledCells(game), 4)
})

void test('once the 15 resets are used up, landing locks immediately [PLY-6]', () => {
  const { game } = newGame({ factory: fixedFactory(yellow) })
  repeatUntil(
    () => game.currentTetromino.position.row === 17,
    () => {
      game.softDrop()
    },
    'the piece one row above the floor'
  )
  game.lockDelayResetCount = 15
  game.lowestRowReached = 19 // the occupied bottom row was already reached
  game.softDrop()
  assert.equal(filledCells(game), 4)
  assert.equal(game.lockDelayTask, null)
  assert.equal(game.currentTetromino.position.row, 0)
})

// Hold

void test('the first hold stores the piece at its spawn state and brings in the next one [PLY-7]', () => {
  const { game } = newGame({
    factory: sequenceFactory([purple, yellow, green, red, orange])
  })
  game.handleAction(PlayerAction.rotate)
  game.handleAction(PlayerAction.moveLeft)
  game.softDrop()
  game.handleAction(PlayerAction.hold)
  assert.ok(game.heldTetromino)
  assert.equal(game.heldTetromino.color, purple)
  assert.equal(game.heldTetromino.rotationState, 0)
  assert.deepEqual(game.heldTetromino.position, position(0, 3))
  assert.equal(game.currentTetromino.color, yellow)
  assert.deepEqual(
    game.nextTetrominos.map((piece) => piece.color),
    [green, red, orange]
  )
})

void test('hold is available again after the next piece locks, and swaps back [PLY-7]', () => {
  const { game } = newGame({
    factory: sequenceFactory([purple, yellow, green, red])
  })
  game.handleAction(PlayerAction.hold) // holds T, plays O
  assert.equal(game.canHoldTetromino, false)
  game.handleAction(PlayerAction.drop) // O locks, plays S
  assert.equal(game.canHoldTetromino, true)
  game.handleAction(PlayerAction.hold)
  assert.ok(game.heldTetromino)
  assert.equal(game.heldTetromino.color, green)
  assert.equal(game.currentTetromino.color, purple)
  assert.deepEqual(game.currentTetromino.position, position(0, 3))
})

void test('holding when the held piece has no room to spawn ends the game [PLY-7] [STA-3]', () => {
  const { game, scheduler } = newGame({
    factory: sequenceFactory([purple, yellow, green])
  })
  game.handleAction(PlayerAction.hold)
  game.handleAction(PlayerAction.drop)
  fillRows(game, [1], [0, 1, 2, 6, 7, 8, 9]) // blocks where the held T would appear
  game.handleAction(PlayerAction.hold)
  assert.equal(game.state, GameState.gameOver)
  assert.equal(game.isSessionSaved, false)
  assert.equal(scheduler.pending, 0, 'gravity and lock delay stopped')
})
