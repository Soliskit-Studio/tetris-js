// Fault injection: errors, broken invariants and failing storage must leave
// the engine in a safe state (game over, no timers), reported, with the last
// good save kept.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createMemoryStorage } from '../public/game/gameManager.js'
import { GameState, PlayerAction } from '../public/game/gameState.js'
import { parseSavedRecord } from '../public/game/session.js'
import { filled, repeatUntil } from './helpers.js'
import { present } from './json.js'
import {
  assertSafeStop,
  breakableFactory,
  faultMessage,
  recordingGame
} from './safetyHarness.js'

void test('an error during a player action stops the game safely and is reported [SAF-3]', () => {
  const factory = breakableFactory()
  const { game, scheduler, reported } = recordingGame({ factory })
  factory.broken = true
  assert.doesNotThrow(() => {
    game.handleAction(PlayerAction.drop)
  })
  assertSafeStop(game, scheduler, reported, 'unexpected error')
  assert.equal(faultMessage(reported[0]), 'factory failure')
})

void test('the page is told about a fault too, so it shows the stopped game [SAF-3] [DSP-5]', () => {
  const factory = breakableFactory()
  let changes = 0
  const { game } = recordingGame({
    factory,
    onChange: () => {
      changes += 1
    }
  })
  changes = 0
  factory.broken = true
  game.handleAction(PlayerAction.drop)
  assert.equal(game.state, GameState.gameOver)
  assert.equal(changes, 1)
})

void test('an error inside the gravity timer stops the game safely and is reported [SAF-3]', () => {
  const factory = breakableFactory()
  const { game, scheduler, reported } = recordingGame({ factory })
  repeatUntil(
    () => game.currentTetromino.dropDistance(game.gameBoard) === 1,
    () => {
      game.softDrop()
    },
    'the piece one row above landing'
  )
  game.lockDelayResetCount = 15 // the landing locks at once
  game.lowestRowReached =
    Math.max(...game.currentTetromino.cells.map((cell) => cell.row)) + 1
  assert.equal(game.lockDelayTask, null)
  assert.equal(scheduler.pending, 1, 'only gravity is waiting')
  factory.broken = true
  assert.doesNotThrow(() => {
    scheduler.advance(700)
  })
  assertSafeStop(game, scheduler, reported, 'unexpected error')
  assert.equal(faultMessage(reported[0]), 'factory failure')
})

void test('after a fault the last good save is kept exactly and can still be continued [SAF-3]', () => {
  const storage = createMemoryStorage()
  const factory = breakableFactory()
  const { game, reported } = recordingGame({ factory, storage })
  game.handleAction(PlayerAction.moveLeft)
  game.togglePause() // good save
  game.togglePause()
  const saved = storage.getItem('tetris.savedGameSession')
  factory.broken = true
  game.handleAction(PlayerAction.drop)
  assert.equal(reported.length, 1)
  assert.equal(
    storage.getItem('tetris.savedGameSession'),
    saved,
    'not rewritten'
  )
  assert.equal(
    present(
      parseSavedRecord(present(storage.getItem('tetris.savedGameSession')))
    ).available,
    true,
    'not forgotten'
  )
  assert.equal(game.isSessionSaved, true)
  factory.broken = false
  game.handleAction(PlayerAction.continueGame)
  assert.equal(game.state, GameState.paused)
  assert.equal(game.currentTetromino.position.column, 3)
})

void test('after a fault New Game starts a clean game [SAF-3]', () => {
  const factory = breakableFactory()
  const { game, scheduler } = recordingGame({ factory })
  present(game.gameBoard[19])[0] = filled()
  factory.broken = true
  game.handleAction(PlayerAction.drop)
  factory.broken = false
  game.handleAction(PlayerAction.newGame)
  assert.equal(game.state, GameState.playing)
  assert.ok(game.gameBoard.flat().every((cell) => !cell.isFilled))
  scheduler.advance(700)
  assert.equal(game.currentTetromino.position.row, 1)
})

void test('after a fault no action or timer restarts play or changes the game [SAF-3]', () => {
  const { game, scheduler, reported } = recordingGame()
  game.guard(() => {
    throw new Error('engine failure')
  })
  assertSafeStop(game, scheduler, reported, 'unexpected error')
  const snapshot = () =>
    JSON.stringify([
      game.gameBoard,
      game.currentTetromino,
      game.nextTetrominos,
      game.heldTetromino,
      game.canHoldTetromino,
      game.score
    ])
  const before = snapshot()
  // Checked after each one, since some would undo another (left, then right).
  // New Game and Continue are the ways out, tested above.
  /** @type {Array<[string, () => void]>} */
  const attempts = [
    ...[
      PlayerAction.resume,
      PlayerAction.pause,
      PlayerAction.moveLeft,
      PlayerAction.moveRight,
      PlayerAction.rotate,
      PlayerAction.rotateCounterclockwise,
      PlayerAction.hold,
      PlayerAction.drop
    ].map((action) => {
      /** @type {[string, () => void]} */
      const row = [
        action,
        () => {
          game.handleAction(action)
        }
      ]
      return row
    }),
    [
      'soft drop',
      () => {
        game.softDrop()
      }
    ],
    [
      'toggle pause',
      () => {
        game.togglePause()
      }
    ],
    [
      'time passing',
      () => {
        scheduler.advance(5000)
      }
    ]
  ]
  for (const [name, attempt] of attempts) {
    attempt()
    assert.equal(game.state, GameState.gameOver, name)
    assert.equal(scheduler.pending, 0, name)
    assert.equal(snapshot(), before, name)
  }
  assert.equal(reported.length, 1, 'nothing else went wrong')
})
