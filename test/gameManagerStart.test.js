import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  GameManager,
  createMemoryStorage,
  isKeyValueStorage
} from '../public/game/gameManager.js'
import { GameState, PlayerAction } from '../public/game/gameState.js'
import { position } from '../public/game/position.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import {
  createFakeScheduler,
  dropVerticalIIntoColumn9,
  fillRows,
  filled,
  filledCells,
  fixedFactory,
  newGame
} from './helpers.js'
import { snapshot } from './gameManagerHarness.js'

const { cyan, purple } = PieceColors

// Starting state

void test('a new game manager waits at game over with an empty board and three upcoming pieces [STA-1] [PCE-1] [PLY-8]', () => {
  const scheduler = createFakeScheduler()
  const game = new GameManager({ scheduler, storage: createMemoryStorage() })
  assert.equal(game.state, GameState.gameOver)
  assert.equal(game.rows, 20)
  assert.equal(game.columns, 10)
  assert.equal(filledCells(game), 0)
  assert.equal(game.nextTetrominos.length, 3)
  assert.equal(game.heldTetromino, null)
  assert.equal(game.canHoldTetromino, true)
  assert.equal(game.score, 0)
  assert.equal(game.level, 1)
  assert.equal(scheduler.pending, 0, 'no gravity before a game starts')
})

void test('without injected storage it falls back to memory when localStorage is missing [SAF-2]', () => {
  assert.equal(typeof globalThis.localStorage, 'undefined')
  const game = new GameManager({ scheduler: createFakeScheduler() })
  game.highScore = 300
  assert.equal(game.highScore, 300)
})

/** @param {unknown} foreign @param {() => void} body */
function withLocalStorage(foreign, body) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    value: foreign,
    configurable: true,
    writable: true
  })
  try {
    body()
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

void test('a present localStorage stores and reads [SAF-2]', () => {
  /** @type {Map<string, string>} */
  const backing = new Map()
  const foreign = {
    /** @param {string} key */
    getItem: (key) => backing.get(key) ?? null,
    /** @param {string} key @param {string} value */
    setItem: (key, value) => {
      backing.set(key, value)
    }
  }
  withLocalStorage(foreign, () => {
    const game = new GameManager({ scheduler: createFakeScheduler() })
    game.highScore = 300
    assert.equal(
      backing.get('tetris.highScore'),
      '300',
      'writes reach the store itself'
    )
    backing.set('tetris.highScore', '450')
    assert.equal(game.highScore, 450, 'reads reach the store itself')
  })
})

void test('isKeyValueStorage accepts only objects with both storage members [SAF-2]', () => {
  const store = {
    getItem: () => null,
    setItem: () => {}
  }
  assert.equal(isKeyValueStorage(store), true, 'both members: storage')
  assert.equal(isKeyValueStorage(null), false, 'null is not storage')
  assert.equal(isKeyValueStorage(undefined), false, 'undefined is not storage')
  assert.equal(isKeyValueStorage(42), false, 'a primitive is not storage')
  assert.equal(isKeyValueStorage('text'), false, 'a string is not storage')
  assert.equal(
    isKeyValueStorage(() => 0),
    false,
    'a plain function is not storage'
  )
  assert.equal(isKeyValueStorage({}), false, 'no members: not storage')
  assert.equal(
    isKeyValueStorage({ getItem: () => null }),
    false,
    'getItem only: not storage'
  )
  assert.equal(
    isKeyValueStorage({ setItem: () => {} }),
    false,
    'setItem only: not storage'
  )
  assert.equal(
    isKeyValueStorage({ getItem: null, setItem: () => {} }),
    false,
    'a non-function member does not count'
  )
})

void test('a localStorage slot without storage members falls back to memory [SAF-2]', () => {
  for (const impostor of [{}, { getItem: () => null }, 42, () => 0]) {
    withLocalStorage(impostor, () => {
      const game = new GameManager({ scheduler: createFakeScheduler() })
      game.highScore = 300
      assert.equal(
        game.highScore,
        300,
        'memory fallback keeps working for the session'
      )
    })
  }
})

void test('storage returning a foreign value fails loudly [SAF-2]', () => {
  const game = new GameManager({
    scheduler: createFakeScheduler(),
    storage: {
      getItem: () => 42,
      setItem: () => {}
    }
  })
  assert.throws(
    () => game.highScore,
    new TypeError(
      'storage.getItem returned a foreign value, not a string or null'
    ),
    'a number from getItem is not a stored string'
  )
  assert.throws(
    () => game.isSessionSaved,
    TypeError,
    'a number from getItem is not a saved record'
  )
})

// State guards

// Each action on its own, so opposite moves cannot cancel out.
/** @type {Array<import('../public/game/gameState.js').PlayerActionValue | 'softDrop'>} */
const PLAY_ACTIONS = [
  PlayerAction.moveLeft,
  PlayerAction.moveRight,
  PlayerAction.rotate,
  PlayerAction.hold,
  PlayerAction.drop,
  'softDrop'
]
/** @type {(game: GameManager, action: import('../public/game/gameState.js').PlayerActionValue | 'softDrop') => void} */
const perform = (game, action) => {
  if (action === 'softDrop') game.softDrop()
  else game.handleAction(action)
}

void test('moves, rotations, holds and drops do nothing at game over [STA-1]', () => {
  for (const action of PLAY_ACTIONS) {
    const game = new GameManager({
      scheduler: createFakeScheduler(),
      storage: createMemoryStorage(),
      factory: fixedFactory(purple)
    })
    game.currentTetromino.position = position(5, 3) // room to move every way
    const before = snapshot(game)
    perform(game, action)
    assert.equal(snapshot(game), before, action)
  }
})

void test('moves, rotations, holds, drops and gravity do nothing while paused [STA-2]', () => {
  for (const action of PLAY_ACTIONS) {
    const { game, scheduler } = newGame({ factory: fixedFactory(purple) })
    game.softDrop()
    game.handleAction(PlayerAction.pause)
    const before = snapshot(game)
    perform(game, action)
    scheduler.advance(10000)
    assert.equal(snapshot(game), before, action)
  }
})

void test('new game is ignored while playing [STA-1]', () => {
  const { game } = newGame()
  game.score = 500
  game.handleAction(PlayerAction.newGame)
  assert.equal(game.score, 500)
})

void test('new game after game over resets the board, score, level and held piece [STA-1]', () => {
  const { game } = newGame()
  game.handleAction(PlayerAction.hold)
  game.gameBoard[19][0] = filled()
  game.score = 2500
  game.state = GameState.gameOver
  game.handleAction(PlayerAction.newGame)
  assert.equal(game.state, GameState.playing)
  assert.equal(filledCells(game), 0)
  assert.equal(game.score, 0)
  assert.equal(game.level, 1)
  assert.equal(game.heldTetromino, null)
  assert.equal(game.canHoldTetromino, true)
  assert.equal(game.isSessionSaved, false)
})

void test('new game while paused asks first, and once confirmed gives up that game and starts afresh, forgetting its save [STA-1]', () => {
  const { game } = newGame({ factory: fixedFactory(cyan) })
  game.handleAction(PlayerAction.hold)
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  game.togglePause()
  assert.equal(game.isSessionSaved, true)
  game.handleAction(PlayerAction.newGame)
  assert.equal(game.state, GameState.paused, 'it only asks')
  assert.equal(game.isConfirmingNewGame, true)
  assert.equal(game.score, 100)
  assert.equal(game.isSessionSaved, true)
  game.handleAction(PlayerAction.newGame) // confirms
  assert.equal(game.state, GameState.playing)
  assert.equal(game.isConfirmingNewGame, false)
  assert.equal(filledCells(game), 0)
  assert.equal(game.score, 0)
  assert.equal(game.heldTetromino, null)
  assert.equal(game.isSessionSaved, false)
  assert.notEqual(game.gameLoopTask, null, 'gravity runs')
})

void test('cancelling the New Game question keeps the paused game, and so does anything else before it is answered [STA-1]', () => {
  let changes = 0
  const { game } = newGame({
    factory: fixedFactory(cyan),
    onChange: () => {
      changes += 1
    }
  })
  game.handleAction(PlayerAction.hold)
  game.togglePause()
  game.handleAction(PlayerAction.newGame)
  const before = changes
  game.cancelNewGame()
  assert.equal(game.isConfirmingNewGame, false)
  assert.equal(
    changes,
    before + 1,
    'the page hears of it, to close the question'
  )
  assert.equal(game.state, GameState.paused)
  assert.notEqual(game.heldTetromino, null, 'the game is kept')
  game.handleAction(PlayerAction.newGame)
  assert.equal(game.state, GameState.paused, 'the next New Game asks again')
  assert.equal(game.isConfirmingNewGame, true)

  /** @type {[string, (game: GameManager) => void][]} */
  const betweenCases = [
    [
      'an ignored move',
      (game) => {
        game.handleAction(PlayerAction.moveLeft)
      }
    ],
    [
      'a soft drop',
      (game) => {
        game.softDrop()
      }
    ],
    [
      'a continue',
      (game) => {
        game.handleAction(PlayerAction.continueGame)
      }
    ]
  ]
  for (const [what, between] of betweenCases) {
    const { game } = newGame({ factory: fixedFactory(cyan) })
    game.togglePause()
    game.handleAction(PlayerAction.newGame)
    between(game)
    assert.equal(game.isConfirmingNewGame, false, what)
    game.handleAction(PlayerAction.newGame)
    assert.equal(
      game.state,
      GameState.paused,
      `${what}: the next New Game asks again`
    )
    assert.equal(game.isConfirmingNewGame, true, what)
  }
  const { game: resumed } = newGame({ factory: fixedFactory(cyan) })
  resumed.togglePause()
  resumed.handleAction(PlayerAction.newGame)
  resumed.togglePause()
  assert.equal(resumed.state, GameState.playing, 'resuming plays on')
  assert.equal(resumed.isConfirmingNewGame, false)
})

void test('new game at game over starts at once, without asking [STA-1]', () => {
  const game = new GameManager({
    scheduler: createFakeScheduler(),
    factory: fixedFactory(cyan)
  })
  assert.equal(
    game.isConfirmingNewGame,
    false,
    'nothing is asked as the game opens'
  )
  game.handleAction(PlayerAction.newGame)
  assert.equal(game.state, GameState.playing)
  assert.equal(game.isConfirmingNewGame, false)
})

void test('the board version counts every change to the locked blocks, and nothing else [DSP-3]', () => {
  const { game, storage } = newGame({ factory: fixedFactory(cyan) })
  const version = () => game.boardVersion
  const start = version()
  game.handleAction(PlayerAction.moveLeft)
  game.handleAction(PlayerAction.rotate)
  game.softDrop()
  game.handleAction(PlayerAction.hold)
  assert.equal(
    version(),
    start,
    'moving, turning, dropping and holding change no locked blocks'
  )
  game.handleAction(PlayerAction.drop)
  assert.equal(version(), start + 1, 'a lock')
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  assert.equal(version(), start + 3, 'a lock, then a line clear')
  game.togglePause()
  game.handleAction(PlayerAction.newGame)
  game.handleAction(PlayerAction.newGame)
  assert.equal(version(), start + 4, 'a new game')
  game.togglePause()
  const restored = new GameManager({
    scheduler: createFakeScheduler(),
    storage
  })
  const before = restored.boardVersion
  restored.handleAction(PlayerAction.continueGame)
  assert.equal(restored.boardVersion, before + 1, 'continuing a saved game')
})
