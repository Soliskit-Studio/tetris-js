// Fault injection: errors, broken invariants and failing storage must leave
// the engine in a safe state (game over, no timers), reported, with the last
// good save kept.

import { test } from 'node:test'
import assert from 'node:assert/strict'

/** @typedef {import('../public/game/gameManager.js').GameManager} GameManager */
import { GameState, PlayerAction } from '../public/game/gameState.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import {
  createFakeScheduler,
  dropVerticalIIntoColumn9,
  fillRows,
  filled,
  fixedFactory,
  newGame,
  repeatUntil
} from './helpers.js'
import { present, remove } from './json.js'
import {
  assertSafeStop,
  breakableFactory,
  poke,
  recordingGame
} from './safetyHarness.js'

/** @typedef {import('../public/game/gameManager.js').Fault} Fault */

// Each invariant, broken on purpose, is caught by the monitor after the next operation.
/** @type {Array<[string, (game: GameManager) => unknown, string]>} */
const violations = [
  [
    'the board losing a row',
    (game) => game.gameBoard.pop(),
    'board is not 20 by 10'
  ],
  [
    'a board row losing a cell',
    (game) => game.gameBoard[5].pop(),
    'board is not 20 by 10'
  ],
  [
    'a board row going missing',
    (game) => {
      remove(game.gameBoard, 5)
    },
    'board contains an invalid cell'
  ],
  [
    'a board row losing a cell to a hole',
    (game) => {
      remove(present(game.gameBoard[5]), 4)
    },
    'board contains an invalid cell'
  ],
  [
    'a board row replaced by a sparse ten-slot list',
    (game) => {
      poke(game.gameBoard, 3, new Array(10))
    },
    'board contains an invalid cell'
  ],
  [
    'a board cell of the wrong type',
    (game) => {
      poke(present(game.gameBoard[5]), 4, 0)
    },
    'board contains an invalid cell'
  ],
  [
    'a board cell being null',
    (game) => {
      poke(present(game.gameBoard[5]), 4, null)
    },
    'board contains an invalid cell'
  ],
  [
    'a board cell missing its isFilled field',
    (game) => {
      poke(present(game.gameBoard[5]), 4, { color: null })
    },
    'board contains an invalid cell'
  ],
  [
    'a board cell missing its color field',
    (game) => {
      poke(present(game.gameBoard[5]), 4, { isFilled: true })
    },
    'board contains an invalid cell'
  ],
  [
    'a board cell carrying an extra field',
    (game) => {
      poke(present(game.gameBoard[5]), 4, {
        isFilled: false,
        color: null,
        note: 'x'
      })
    },
    'board contains an invalid cell'
  ],
  [
    'a board cell that is a list',
    (game) => {
      poke(
        present(game.gameBoard[5]),
        4,
        Object.assign([], {
          isFilled: false,
          color: null
        })
      )
    },
    'board contains an invalid cell'
  ],
  [
    'a board cell inheriting isFilled',
    (game) => {
      poke(
        present(game.gameBoard[5]),
        4,
        Object.assign(Object.create({ isFilled: false }), {
          color: null,
          note: 'x'
        })
      )
    },
    'board contains an invalid cell'
  ],
  [
    'a board cell with a hidden extra field',
    (game) => {
      poke(present(game.gameBoard[5]), 4, {
        isFilled: false,
        color: null,
        [Symbol('note')]: 'x'
      })
    },
    'board contains an invalid cell'
  ],
  [
    'a board cell with a stray field in place of its color',
    (game) => {
      poke(present(game.gameBoard[5]), 4, { isFilled: true, note: '#00C0E8' })
    },
    'board contains an invalid cell'
  ],
  [
    'a board cell whose isFilled is not true or false',
    (game) => {
      poke(present(game.gameBoard[5]), 4, { isFilled: 0, color: null })
    },
    'board contains an invalid cell'
  ],
  [
    'a board block with a color that is not text',
    (game) => {
      poke(present(game.gameBoard[5]), 4, { isFilled: true, color: 7 })
    },
    'board contains an invalid cell'
  ],
  [
    'a board cell holding an unknown block kind',
    (game) => {
      poke(present(game.gameBoard[5]), 4, { isFilled: true, color: '#123456' })
    },
    'board contains an invalid cell'
  ],
  [
    'an empty board cell holding a color',
    (game) => {
      poke(present(game.gameBoard[5]), 4, {
        isFilled: false,
        color: '#34C759'
      })
    },
    'board contains an invalid cell'
  ],
  [
    'an upcoming piece going missing',
    (game) => game.nextTetrominos.pop(),
    'upcoming pieces missing'
  ],
  [
    'the score turning negative',
    (game) => {
      poke(game, 'score', -100)
    },
    'score is invalid'
  ],
  [
    'the score becoming a fraction',
    (game) => {
      poke(game, 'score', 12.5)
    },
    'score is invalid'
  ],
  [
    'the piece overlapping locked blocks',
    (game) => {
      poke(present(game.gameBoard[1]), 4, filled())
    },
    'piece is invalid or overlaps the board'
  ],
  [
    'gravity stopping while playing',
    (game) => {
      game.stopGameLoop()
    },
    'gravity stopped while playing'
  ],
  [
    'a lock delay running while the piece is in the air',
    (game) => {
      game.startLockDelay()
    },
    'lock delay running off the surface'
  ],
  [
    'the piece resting with no lock delay',
    (game) => {
      poke(present(game.gameBoard[2]), 4, filled())
    },
    'piece resting with no lock delay'
  ],
  // An undefined handle is not a handle: no state lets it pass.
  [
    'gravity missing behind an undefined handle',
    (game) => {
      game.stopGameLoop()
      poke(game, 'gameLoopTask', undefined)
    },
    'gravity stopped while playing'
  ],
  [
    'the piece resting with an undefined lock delay handle',
    (game) => {
      poke(present(game.gameBoard[2]), 4, filled())
      poke(game, 'lockDelayTask', undefined)
    },
    'piece resting with no lock delay'
  ],
  [
    'an undefined lock delay handle while the piece is in the air',
    (game) => {
      poke(game, 'lockDelayTask', undefined)
    },
    'lock delay running off the surface'
  ]
]

for (const [name, corrupt, reason] of violations) {
  void test(`the invariant monitor catches ${name} [SAF-4]`, () => {
    const { game, scheduler, reported } = recordingGame({
      factory: fixedFactory(PieceColors.yellow)
    })
    corrupt(game)
    game.guard(() => {})
    assertSafeStop(game, scheduler, reported, reason)
  })
}

void test('the invariant monitor catches a lock delay running while paused [SAF-4]', () => {
  const { game, scheduler, reported } = recordingGame()
  game.togglePause()
  game.startLockDelay()
  game.guard(() => {})
  assertSafeStop(game, scheduler, reported, 'timers running while not playing')
})

void test('the invariant monitor catches timers running while paused [SAF-4]', () => {
  const { game, scheduler, reported } = recordingGame()
  game.togglePause()
  game.startGameLoop()
  game.guard(() => {})
  assertSafeStop(game, scheduler, reported, 'timers running while not playing')
})

void test('the invariant monitor catches an undefined timer handle while paused [SAF-4]', () => {
  const { game, scheduler, reported } = recordingGame()
  game.togglePause()
  poke(game, 'gameLoopTask', undefined)
  game.guard(() => {})
  assertSafeStop(game, scheduler, reported, 'timers running while not playing')
})

void test('normal play never trips the invariant monitor [SAF-4] [SAF-6]', () => {
  const { game, scheduler, reported } = recordingGame({
    factory: fixedFactory(PieceColors.cyan)
  })
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  game.handleAction(PlayerAction.hold)
  game.togglePause()
  game.togglePause()
  scheduler.advance(20000)
  repeatUntil(
    () => game.state !== GameState.playing,
    () => {
      game.handleAction(PlayerAction.drop)
    },
    'the game ending'
  )
  game.handleAction(PlayerAction.newGame)
  game.handleAction(PlayerAction.pause)
  game.handleAction(PlayerAction.continueGame)
  assert.deepEqual(reported, [])
})

void test('a fault reporter that throws does not make things worse [SAF-3]', () => {
  const factory = breakableFactory()
  const { game, scheduler } = newGame({
    factory,
    onFault: () => {
      throw new Error('reporter broke')
    }
  })
  factory.broken = true
  assert.doesNotThrow(() => {
    game.handleAction(PlayerAction.drop)
  })
  assert.equal(game.state, GameState.gameOver)
  assert.equal(scheduler.pending, 0)
})

void test('a timer cancellation that throws during a fault stop still records and reports the fault [SAF-3]', () => {
  const scheduler = createFakeScheduler()
  const clear = Reflect.get(scheduler, 'clearTimeout')
  if (typeof clear !== 'function') throw new Error('no clearTimeout')
  let armed = false
  scheduler.clearTimeout = (handle) => {
    if (armed) throw new Error('cancel fault')
    Reflect.apply(clear, undefined, [handle])
  }
  const { game, storage, reported } = recordingGame({
    scheduler,
    factory: fixedFactory(PieceColors.yellow)
  })
  // Rest the piece so the lock-delay timer pends alongside gravity: both
  // cancellations fail below, leaving both timers behind.
  repeatUntil(
    () => game.isOnSurface,
    () => {
      game.softDrop()
    },
    'the piece landing'
  )
  game.handleAction(PlayerAction.moveLeft)
  assert.equal(scheduler.pending, 2, 'gravity and lock delay both pending')
  const keys = [
    'tetris.savedGameSession',
    'tetris.isSessionSaved',
    'tetris.highScore'
  ]
  const boardBefore = JSON.stringify(game.gameBoard)
  const scoreBefore = game.score
  const storedBefore = keys.map((key) => storage.getItem(key))
  armed = true
  assert.doesNotThrow(() => {
    game.guard(() => {
      throw new Error('engine failure')
    })
  })
  assert.equal(game.state, GameState.gameOver)
  assert.deepEqual(
    game.faults.map((fault) => fault.reason),
    ['unexpected error']
  )
  assert.deepEqual(
    reported.map((fault) => fault.reason),
    ['unexpected error']
  )
  // The timers whose cancellation failed may still fire; neither may
  // change the stopped game.
  armed = false
  // U3 allows the leftover firings; U7 sets their mere presence aside at
  // the later checks. An ignored action before they run records and
  // reports nothing further.
  game.handleAction(PlayerAction.moveLeft)
  assert.equal(game.state, GameState.gameOver)
  assert.deepEqual(
    game.faults.map((fault) => fault.reason),
    ['unexpected error']
  )
  assert.deepEqual(
    reported.map((fault) => fault.reason),
    ['unexpected error']
  )
  assert.doesNotThrow(() => {
    scheduler.advance(100000)
  })
  assert.equal(game.state, GameState.gameOver)
  assert.equal(scheduler.pending, 0)
  assert.equal(game.faults.length, 1)
  assert.equal(reported.length, 1)
  assert.equal(JSON.stringify(game.gameBoard), boardBefore)
  assert.equal(game.score, scoreBefore)
  assert.deepEqual(
    keys.map((key) => storage.getItem(key)),
    storedBefore
  )
})

void test('an error while checking the invariants stops the game safely, even if reporting it fails [SAF-3] [SAF-4]', () => {
  const { game, scheduler } = newGame({
    onFault: () => {
      throw new Error('reporter broke')
    }
  })
  poke(game, 'nextTetrominos', null) // breaks the check itself, not one of its invariants
  assert.doesNotThrow(() => {
    scheduler.advance(700)
  })
  assert.equal(game.state, GameState.gameOver)
  assert.equal(scheduler.pending, 0)
  assert.equal(game.faults.length, 1)
  assert.equal(game.faults[0].reason, 'unexpected error')
  assert.ok(game.faults[0].error instanceof TypeError)
})

void test('a fault record that fails does not stop the report, the redraw or the safe stop [SAF-3]', () => {
  for (const reporterWorks of [true, false]) {
    /** @type {Fault[]} */
    const reported = []
    let changes = 0
    const onFault = reporterWorks
      ? (/** @type {Fault} */ fault) => reported.push(fault)
      : () => {
          throw new Error('reporter broke')
        }
    const { game, scheduler } = newGame({
      onFault,
      onChange: () => {
        changes += 1
      }
    })
    poke(game, 'faults', null) // the record itself breaks
    game.gameBoard.pop() // and an invariant breaks, so the game must stop
    changes = 0
    assert.doesNotThrow(() => {
      game.handleAction(PlayerAction.moveLeft)
    })
    assert.equal(game.state, GameState.gameOver)
    assert.equal(scheduler.pending, 0)
    assert.equal(changes, 1, 'the page is told')
    assert.deepEqual(
      reported.map((fault) => fault.reason),
      reporterWorks ? ['board is not 20 by 10'] : []
    )
  }
})

void test('only the 20 most recent faults are kept [SAF-3]', () => {
  const { game } = recordingGame()
  for (let i = 0; i < 25; i++) game.failSafe(`fault ${String(i)}`)
  assert.equal(game.faults.length, 20)
  assert.equal(game.faults[0].reason, 'fault 5')
  assert.equal(present(game.faults.at(-1)).reason, 'fault 24')
})

void test('by default faults are reported to the console [SAF-3]', (t) => {
  const logged = t.mock.method(console, 'error', () => {})
  const factory = breakableFactory()
  const { game } = newGame({ factory })
  factory.broken = true
  game.handleAction(PlayerAction.drop)
  assert.equal(logged.mock.callCount(), 1)
  assert.equal(logged.mock.calls[0].arguments[0], 'Tetris stopped safely:')
  assert.equal(logged.mock.calls[0].arguments[1], 'unexpected error')
})
