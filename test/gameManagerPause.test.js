import { test } from 'node:test'
import assert from 'node:assert/strict'

import { GameManager, createMemoryStorage } from '../public/game/gameManager.js'
import { GameState, PlayerAction } from '../public/game/gameState.js'
import {
  TetrominoFactory,
  PieceColors
} from '../public/game/tetrominoFactory.js'
import {
  createFakeScheduler,
  dropVerticalIIntoColumn9,
  fillRows,
  filled,
  filledCells,
  fixedFactory,
  newGame,
  seededRandom,
  sequenceFactory,
  repeatUntil
} from './helpers.js'
import { parseJsonObject, present, remove } from './json.js'
import {
  failingStorage,
  landOnSurface,
  readRecord
} from './gameManagerHarness.js'

const { cyan, yellow, purple, green, red, orange } = PieceColors

// Pause and continue

void test('pause freezes gravity until resumed [STA-2]', () => {
  const { game, scheduler } = newGame()
  game.togglePause()
  assert.equal(game.state, GameState.paused)
  scheduler.advance(5000)
  assert.equal(game.currentTetromino.position.row, 0)
  game.togglePause()
  assert.equal(game.state, GameState.playing)
  scheduler.advance(700)
  assert.equal(game.currentTetromino.position.row, 1)
})

void test('pausing during the lock delay cancels it and counts as a reset, and resuming starts it again [STA-2] [PLY-6]', () => {
  const { game, scheduler } = newGame({ factory: fixedFactory(yellow) })
  landOnSurface(game)
  game.togglePause()
  assert.equal(game.lockDelayTask, null)
  assert.equal(game.lockDelayResetCount, 1)
  scheduler.advance(5000)
  assert.equal(filledCells(game), 0)
  game.togglePause()
  assert.notEqual(game.lockDelayTask, null)
  scheduler.advance(499)
  assert.equal(filledCells(game), 0)
  scheduler.advance(1)
  assert.equal(filledCells(game), 4)
})

void test('pause records 15 or 16 and resume distinguishes a delay from immediate lock [STA-2] [PLY-6]', () => {
  for (const before of [14, 15]) {
    const { game, scheduler } = newGame({ factory: fixedFactory(yellow) })
    landOnSurface(game)
    game.lockDelayResetCount = before
    game.togglePause()
    assert.equal(game.lockDelayResetCount, before + 1)
    assert.equal(game.lockDelayTask, null, 'the pause still cancels the delay')
    game.togglePause()
    if (before === 15) {
      assert.equal(filledCells(game), 4, 'paused16 locks immediately')
      continue
    }
    assert.equal(filledCells(game), 0)
    assert.notEqual(
      game.lockDelayTask,
      null,
      'resume starts the lock delay again'
    )
    assert.equal(game.state, GameState.playing)
    scheduler.advance(499)
    assert.equal(filledCells(game), 0)
    scheduler.advance(1)
    assert.equal(
      filledCells(game),
      4,
      'the piece locks when the delay runs out'
    )
    assert.notEqual(game.gameLoopTask, null, 'the next piece falls')
  }
})

void test('resuming into a lock that ends the game leaves no timers running [STA-2] [STA-3] [SAF-4]', () => {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const faults = []
  const { game, scheduler } = newGame({
    factory: fixedFactory(yellow),
    onFault: (fault) => faults.push(fault)
  })
  game.togglePause()
  fillRows(
    game,
    [...Array(18).keys()].map((row) => row + 2),
    [0]
  ) // the piece rests at the top
  game.lockDelayResetCount = 16
  game.togglePause()
  assert.equal(game.state, GameState.gameOver)
  assert.equal(scheduler.pending, 0)
  assert.deepEqual(faults, [])
})

void test('toggling pause does nothing at game over [STA-2]', () => {
  const game = new GameManager({
    scheduler: createFakeScheduler(),
    storage: createMemoryStorage()
  })
  game.togglePause()
  assert.equal(game.state, GameState.gameOver)
})

void test('continue restores the board, score, level and every piece [STA-4]', () => {
  const storage = createMemoryStorage()
  const { game } = newGame({
    storage,
    factory: sequenceFactory([purple, yellow, green, red, orange, cyan])
  })
  game.handleAction(PlayerAction.hold)
  game.handleAction(PlayerAction.moveLeft)
  game.gameBoard[19][2] = filled(red)
  game.score = 1200 // level 2
  game.handleAction(PlayerAction.pause)

  const restored = new GameManager({
    scheduler: createFakeScheduler(),
    storage
  })
  restored.handleAction(PlayerAction.continueGame)
  assert.equal(restored.state, GameState.paused)
  assert.equal(restored.score, 1200)
  assert.equal(restored.level, 2)
  assert.equal(restored.gameBoard[19][2].color, red)
  assert.deepEqual(restored.currentTetromino, game.currentTetromino)
  assert.deepEqual(restored.heldTetromino, game.heldTetromino)
  assert.deepEqual(
    restored.nextTetrominos.map((piece) => piece.color),
    game.nextTetrominos.map((piece) => piece.color)
  )
  assert.equal(restored.canHoldTetromino, false)
})

void test('every game starts with a full bag, so its first seven pieces are all different [PCE-5] [STA-1]', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { game } = newGame({
      factory: new TetrominoFactory(seededRandom(seed))
    })
    for (let round = 1; round <= 2; round++) {
      const colors = [game.currentTetromino.color]
      for (let i = 0; i < 6; i++) {
        game.handleAction(PlayerAction.drop)
        colors.push(game.currentTetromino.color)
      }
      assert.equal(
        new Set(colors).size,
        7,
        `seed ${String(seed)}, game ${String(round)}`
      )
      repeatUntil(
        () => game.state === GameState.gameOver,
        () => {
          game.handleAction(PlayerAction.drop)
        },
        'the game ending'
      )
      game.handleAction(PlayerAction.newGame)
    }
  }
})

void test('continue carries on with the saved bag, so each piece still comes once per seven [PCE-5] [STA-4]', () => {
  const storage = createMemoryStorage()
  const { game } = newGame({
    storage,
    factory: new TetrominoFactory(seededRandom(5))
  })
  game.handleAction(PlayerAction.drop)
  game.handleAction(PlayerAction.pause)
  const saved = present(game.factory.bag).map((piece) => piece.color)
  assert.equal(saved.length, 2)

  const restored = new GameManager({
    scheduler: createFakeScheduler(),
    storage,
    factory: new TetrominoFactory(seededRandom(99))
  })
  restored.handleAction(PlayerAction.continueGame)
  restored.togglePause()
  for (const color of saved) {
    restored.handleAction(PlayerAction.drop)
    const dropped = restored.nextTetrominos.at(-1)
    assert.ok(dropped)
    assert.equal(dropped.color, color)
  }
})

void test('Continue refuses a save without a bag and leaves the current bag alone [PCE-5] [STA-6]', () => {
  const storage = createMemoryStorage()
  const { game } = newGame({
    storage,
    factory: new TetrominoFactory(seededRandom(5))
  })
  game.handleAction(PlayerAction.pause)
  const data = parseJsonObject(
    readRecord(storage, 'tetris.savedGameSession').position
  )
  remove(data, 'bag')
  storage.setItem('tetris.savedGameSession', JSON.stringify(data))

  // Its constructor has already dealt from this bag.
  const restored = new GameManager({
    scheduler: createFakeScheduler(),
    storage,
    factory: new TetrominoFactory(seededRandom(6))
  })
  assert.ok(restored.factory.bag)
  const bag = [...restored.factory.bag]
  restored.handleAction(PlayerAction.continueGame)
  assert.equal(restored.state, GameState.gameOver)
  assert.equal(restored.isSessionSaved, false)
  assert.deepEqual(restored.factory.bag, bag)
})

void test('continue without a saved game stays at game over [STA-4]', () => {
  const game = new GameManager({
    scheduler: createFakeScheduler(),
    storage: createMemoryStorage()
  })
  game.handleAction(PlayerAction.continueGame)
  assert.equal(game.state, GameState.gameOver)
  assert.equal(game.isSessionSaved, false)
})

void test('continue with a corrupted save stays at game over and forgets it [STA-4] [SAF-1]', () => {
  const storage = createMemoryStorage()
  storage.setItem('tetris.isSessionSaved', 'true')
  storage.setItem('tetris.savedGameSession', '{not json')
  const game = new GameManager({ scheduler: createFakeScheduler(), storage })
  game.handleAction(PlayerAction.continueGame)
  assert.equal(game.state, GameState.gameOver)
  assert.equal(game.isSessionSaved, false)
})

// Game over

// Storage failures

void test('a failing session save does not break pausing [SAF-2]', () => {
  const { game } = newGame({
    storage: failingStorage(['tetris.savedGameSession'])
  })
  game.handleAction(PlayerAction.pause)
  assert.equal(game.state, GameState.paused)
  assert.equal(game.isSessionSaved, false)
})

void test('the game keeps working when storage rejects every write [SAF-2]', () => {
  const scheduler = createFakeScheduler()
  const game = new GameManager({
    scheduler,
    storage: failingStorage(),
    factory: fixedFactory(cyan)
  })
  game.handleAction(PlayerAction.newGame)
  assert.equal(game.state, GameState.playing)
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  assert.equal(game.score, 100)
  game.togglePause()
  game.togglePause()
  scheduler.advance(700)
  assert.equal(game.state, GameState.playing)
})

void test('memory storage keeps values as strings [SAF-2]', () => {
  const storage = createMemoryStorage()
  assert.equal(storage.getItem('missing'), null)
  storage.setItem('n', 42)
  assert.equal(storage.getItem('n'), '42')
  storage.removeItem('n')
  assert.equal(storage.getItem('n'), null)
})

// Random play

void test('in 200 random games the rules always hold [SAF-6] [PCE-6] [SAF-4]', () => {
  const random = seededRandom(2024)
  const actions = [
    PlayerAction.moveLeft,
    PlayerAction.moveRight,
    PlayerAction.rotate,
    PlayerAction.hold
  ]
  const validGains = new Set([0, 100, 300, 500, 800])
  let gamesOver = 0
  for (let round = 0; round < 200; round++) {
    const { game, scheduler } = newGame({
      factory: new TetrominoFactory(random)
    })
    for (
      let step = 0;
      step < 2000 && game.state !== GameState.gameOver;
      step++
    ) {
      const before = game.score
      const roll = random()
      if (roll < 0.5)
        game.handleAction(actions[Math.floor(random() * actions.length)])
      else if (roll < 0.53) game.handleAction(PlayerAction.drop)
      else if (roll < 0.6) game.softDrop()
      else if (roll < 0.61) {
        game.togglePause()
        game.togglePause()
      } else scheduler.advance(Math.floor(random() * 400))

      assert.ok(
        validGains.has(game.score - before),
        `score went from ${String(before)} to ${String(game.score)}`
      )
      assert.equal(game.level, Math.floor(game.score / 1000) + 1)
      assert.equal(game.gameBoard.length, 20)
      assert.ok(game.gameBoard.every((row) => row.length === 10))
      assert.equal(game.nextTetrominos.length, 3)
      if (game.state === GameState.playing) {
        assert.ok(
          game.currentTetromino.fits(game.gameBoard),
          `round ${String(round)} step ${String(step)}: piece overlaps`
        )
        assert.ok(game.ghostTetromino.fits(game.gameBoard))
        assert.ok(
          game.ghostTetromino.position.row >= game.currentTetromino.position.row
        )
      }
    }
    if (game.state === GameState.gameOver) gamesOver++
    assert.deepEqual(
      game.faults,
      [],
      `round ${String(round)}: the invariant monitor never fires in legal play`
    )
  }
  assert.ok(
    gamesOver > 100,
    `most games played to the end (${String(gamesOver)} of 200)`
  )
})
