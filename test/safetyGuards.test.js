// Fault injection: errors, broken invariants and failing storage must leave
// the engine in a safe state (game over, no timers), reported, with the last
// good save kept.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { GameManager, createMemoryStorage } from '../public/game/gameManager.js'
import { GameState, PlayerAction } from '../public/game/gameState.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import {
  createFakeScheduler,
  dropVerticalIIntoColumn9,
  fillRows,
  fixedFactory,
  newGame
} from './helpers.js'
import { remove } from './json.js'
import { recordingGame } from './safetyHarness.js'

// State machine guards

void test('pause is ignored unless playing, and resume unless paused [STA-2]', () => {
  const game = new GameManager({
    scheduler: createFakeScheduler(),
    storage: createMemoryStorage()
  })
  game.handleAction(PlayerAction.pause)
  assert.equal(game.state, GameState.gameOver)
  game.handleAction(PlayerAction.resume)
  assert.equal(game.state, GameState.gameOver)
  game.handleAction(PlayerAction.newGame)
  game.handleAction(PlayerAction.resume)
  assert.equal(game.state, GameState.playing)
  game.handleAction(PlayerAction.pause)
  game.handleAction(PlayerAction.pause)
  assert.equal(game.state, GameState.paused)
})

void test('an unknown action does nothing [STA-2]', () => {
  const { game, reported } = recordingGame()
  const before = JSON.stringify(game.currentTetromino)
  const handle = Reflect.get(game, 'handleAction')
  if (typeof handle !== 'function') throw new Error('no handleAction')
  Reflect.apply(handle, game, ['fly'])
  assert.equal(JSON.stringify(game.currentTetromino), before)
  assert.deepEqual(reported, [])
})

// Storage failures

function throwingReads() {
  const storage = createMemoryStorage()
  storage.getItem = () => {
    throw new Error('SecurityError')
  }
  return storage
}

void test('storage whose reads throw still gives a playable game [SAF-2]', () => {
  const { game, reported } = recordingGame({
    storage: throwingReads(),
    factory: fixedFactory(PieceColors.cyan)
  })
  assert.equal(game.highScore, 0)
  assert.equal(game.isSessionSaved, false)
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  assert.equal(game.score, 100)
  game.togglePause()
  game.handleAction(PlayerAction.newGame) // asks to give up the paused game
  game.handleAction(PlayerAction.newGame) // and confirms
  assert.equal(game.state, GameState.playing)
  assert.equal(game.score, 0)
  assert.deepEqual(reported, [])
})

void test('a stored high score that is negative, fractional or above the safe limit reads as 0 [SAF-2]', () => {
  for (const value of [
    '-50',
    '12.5',
    'Infinity',
    '1e400',
    '9007199254741000'
  ]) {
    const storage = createMemoryStorage()
    storage.setItem('tetris.highScore', value)
    assert.equal(
      new GameManager({ scheduler: createFakeScheduler(), storage }).highScore,
      0,
      value
    )
  }
})

void test('localStorage is used when the browser provides it [SAF-2]', (t) => {
  const storage = createMemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true
  })
  t.after(() => {
    remove(globalThis, 'localStorage')
  })
  const game = new GameManager({ scheduler: createFakeScheduler() })
  game.highScore = 700
  assert.equal(storage.getItem('tetris.highScore'), '700')
})

void test('if touching localStorage throws, memory storage is used instead [SAF-2]', (t) => {
  Object.defineProperty(globalThis, 'localStorage', {
    get: () => {
      throw new Error('SecurityError')
    },
    configurable: true
  })
  t.after(() => {
    remove(globalThis, 'localStorage')
  })
  const game = new GameManager({ scheduler: createFakeScheduler() })
  game.highScore = 400
  assert.equal(game.highScore, 400)
})

void test('by default a broken invariant is reported to the console without an error object [SAF-4]', (t) => {
  const logged = t.mock.method(console, 'error', () => {})
  const { game } = newGame()
  game.nextTetrominos.pop()
  game.guard(() => {})
  assert.deepEqual(logged.mock.calls[0].arguments, [
    'Tetris stopped safely:',
    'upcoming pieces missing',
    ''
  ])
})
