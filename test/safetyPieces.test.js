// Fault injection: errors, broken invariants and failing storage must leave
// the engine in a safe state (game over, no timers), reported, with the last
// good save kept.

import { test } from 'node:test'
import assert from 'node:assert/strict'

/** @typedef {import('../public/game/gameManager.js').GameManager} GameManager */
import { GameState } from '../public/game/gameState.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import { fixedFactory, repeatUntil } from './helpers.js'
import { present, remove } from './json.js'
import {
  assertSafeStop,
  breakableFactory,
  poke,
  recordingGame
} from './safetyHarness.js'

// Piece checks: the falling piece (playing or paused) and every upcoming piece
// must be real pieces, by one shared rule.

const BAD_PIECE_REASON = 'upcoming piece is not a valid piece'
const BAD_CURRENT_REASON = 'piece is invalid or overlaps the board'

/** @type {Array<[string, (game: GameManager) => void]>} */
const malformedUpcoming = [
  [
    'a missing piece',
    (game) => {
      poke(game.nextTetrominos, 1, undefined)
    }
  ],
  [
    'a null piece',
    (game) => {
      poke(game.nextTetrominos, 0, null)
    }
  ],
  [
    'a piece with no color',
    (game) => {
      poke(game.nextTetrominos, 2, { rotations: [] })
    }
  ],
  [
    'a piece of an unknown color',
    (game) => {
      poke(present(game.nextTetrominos[1]), 'color', '#123456')
    }
  ],
  [
    'a non-text color',
    (game) => {
      poke(present(game.nextTetrominos[1]), 'color', 7)
    }
  ],
  [
    'a piece with no rotations',
    (game) => {
      poke(present(game.nextTetrominos[0]), 'rotations', undefined)
    }
  ],
  [
    'a piece with a missing rotation',
    (game) => {
      game.nextTetrominos[0].rotations.pop()
    }
  ],
  [
    'a piece with a hole in its rotations',
    (game) => {
      remove(present(game.nextTetrominos[2]).rotations, 1)
    }
  ],
  [
    'a piece with an empty shape',
    (game) => {
      game.nextTetrominos[0].rotations[0] = []
    }
  ],
  [
    'a piece with an empty row',
    (game) => {
      poke(present(present(game.nextTetrominos[0]).rotations[0]), 1, [])
    }
  ],
  [
    'a piece with a hole in a row',
    (game) => {
      remove(present(game.nextTetrominos[0]).rotations[0][1], 2)
    }
  ],
  [
    'a piece with a non-list row',
    (game) => {
      poke(present(present(game.nextTetrominos[0]).rotations[0]), 1, 'XXXX')
    }
  ],
  [
    'a piece with a block counted as 1',
    (game) => {
      poke(
        present(present(present(game.nextTetrominos[0]).rotations[0])[1]),
        0,
        1
      )
    }
  ],
  [
    'a piece with zero blocks',
    (game) => {
      game.nextTetrominos[1].rotations[0] = [
        [false, false],
        [false, false]
      ]
    }
  ],
  [
    'a yellow piece with the wrong four blocks',
    (game) => {
      game.nextTetrominos[1].rotations[0] = [[true, true, true, true]]
    }
  ],
  [
    'a wrong block in a later rotation',
    (game) => {
      game.nextTetrominos[0].rotations[3][0][0] = true
    }
  ],
  [
    'a hole in the list made up for by an extra property',
    (game) => {
      remove(game.nextTetrominos, 1)
      poke(game.nextTetrominos, 'extra', game.nextTetrominos[0])
    }
  ],
  [
    'a hole in a rotation list made up for by an extra property',
    (game) => {
      remove(present(game.nextTetrominos[2]).rotations, 1)
      poke(present(game.nextTetrominos[2]).rotations, 'extra', [])
    }
  ],
  [
    'an extra rotation',
    (game) => {
      game.nextTetrominos[0].rotations.push(game.nextTetrominos[0].rotations[0])
    }
  ],
  [
    'an extra rotation on a one-rotation piece',
    (game) => {
      game.nextTetrominos[1].rotations.push(game.nextTetrominos[1].rotations[0])
    }
  ],
  [
    'an extra row in a shape',
    (game) => {
      game.nextTetrominos[0].rotations[2].push([false, false, false, false])
    }
  ],
  [
    'an extra column in a row',
    (game) => {
      game.nextTetrominos[0].rotations[1][0].push(false)
    }
  ],
  [
    'a list of the right length that is not a list',
    (game) => {
      poke(game, 'nextTetrominos', { length: 3 })
    }
  ]
]

for (const [name, corrupt] of malformedUpcoming) {
  void test(`the invariant monitor catches upcoming pieces with ${name} [SAF-4]`, () => {
    const { game, scheduler, reported } = recordingGame({
      factory: fixedFactory(PieceColors.cyan)
    })
    corrupt(game)
    game.guard(() => {})
    assertSafeStop(game, scheduler, reported, BAD_PIECE_REASON)
  })
}

/** @type {Array<[string, (game: GameManager) => void]>} */
const malformedCurrent = [
  [
    'no blocks',
    (game) => {
      poke(game.currentTetromino.rotations, 0, [
        [false, false],
        [false, false]
      ])
    }
  ],
  [
    'one block',
    (game) => {
      poke(game.currentTetromino.rotations, 0, [
        [true, false],
        [false, false]
      ])
    }
  ],
  [
    'five blocks',
    (game) => {
      poke(game.currentTetromino.rotations, 0, [
        [true, true, true],
        [true, true, false]
      ])
    }
  ],
  [
    'the wrong four blocks for its color',
    (game) => {
      poke(game.currentTetromino.rotations, 0, [[true, true, true, true]])
    }
  ],
  [
    'a null piece',
    (game) => {
      poke(game, 'currentTetromino', null)
    }
  ],
  [
    'no color',
    (game) => {
      poke(game.currentTetromino, 'color', undefined)
    }
  ],
  [
    'an unknown color',
    (game) => {
      poke(game.currentTetromino, 'color', 'red')
    }
  ],
  [
    'no rotations',
    (game) => {
      poke(game.currentTetromino, 'rotations', null)
    }
  ],
  [
    'a rotation index past its last rotation',
    (game) => {
      poke(game.currentTetromino, 'rotationState', 4)
    }
  ],
  [
    'a negative rotation index',
    (game) => {
      poke(game.currentTetromino, 'rotationState', -1)
    }
  ],
  [
    'a fractional rotation index',
    (game) => {
      poke(game.currentTetromino, 'rotationState', 0.5)
    }
  ],
  [
    'a text rotation index',
    (game) => {
      poke(game.currentTetromino, 'rotationState', '0')
    }
  ],
  [
    'no position',
    (game) => {
      poke(game.currentTetromino, 'position', undefined)
    }
  ],
  [
    'a null position',
    (game) => {
      poke(game.currentTetromino, 'position', null)
    }
  ],
  [
    'a fractional row',
    (game) => {
      poke(game.currentTetromino, 'position', { row: 0.5, column: 4 })
    }
  ],
  [
    'a fractional column',
    (game) => {
      poke(game.currentTetromino, 'position', { row: 0, column: 4.5 })
    }
  ],
  [
    'a text column',
    (game) => {
      poke(game.currentTetromino, 'position', { row: 0, column: '4' })
    }
  ],
  [
    'an empty-text row that would read as row 0',
    (game) => {
      poke(game.currentTetromino, 'position', { row: '', column: 4 })
    }
  ],
  [
    'an empty-text column that would read as column 0',
    (game) => {
      poke(game.currentTetromino, 'position', { row: 0, column: '' })
    }
  ],
  [
    'a row below the board',
    (game) => {
      poke(game.currentTetromino, 'position', { row: 30, column: 4 })
    }
  ],
  [
    'a row above the board',
    (game) => {
      poke(game.currentTetromino, 'position', { row: -5, column: 4 })
    }
  ],
  [
    'a position off the board',
    (game) => {
      poke(game.currentTetromino, 'position', { row: 0, column: 40 })
    }
  ]
]

for (const paused of [false, true]) {
  for (const [name, corrupt] of malformedCurrent) {
    void test(`the invariant monitor catches a ${paused ? 'paused' : 'falling'} piece with ${name} [SAF-4]`, () => {
      const { game, scheduler, reported } = recordingGame({
        factory: fixedFactory(PieceColors.yellow)
      })
      if (paused) game.togglePause()
      corrupt(game)
      game.guard(() => {})
      assertSafeStop(game, scheduler, reported, BAD_CURRENT_REASON)
    })
  }
}

// A forged prototype entry must never stand in for a rotation the piece
// lacks: the bounds checks reject the index before any prototype lookup.

void test('a negative rotation index backed by a polluted prototype entry is caught [SAF-4]', () => {
  const { game, scheduler, reported } = recordingGame({
    factory: fixedFactory(PieceColors.cyan)
  })
  const rotations = present(game.currentTetromino).rotations
  Array.prototype['-1'] = rotations[0]
  try {
    poke(game.currentTetromino, 'rotationState', -1)
    game.guard(() => {})
    assertSafeStop(game, scheduler, reported, BAD_CURRENT_REASON)
  } finally {
    Reflect.deleteProperty(Array.prototype, '-1')
  }
})

void test('a rotation index past its last rotation backed by a polluted prototype entry is caught [SAF-4]', () => {
  const { game, scheduler, reported } = recordingGame({
    factory: fixedFactory(PieceColors.cyan)
  })
  const rotations = present(game.currentTetromino).rotations
  Array.prototype[rotations.length] = rotations[0]
  try {
    poke(game.currentTetromino, 'rotationState', rotations.length)
    game.guard(() => {})
    assertSafeStop(game, scheduler, reported, BAD_CURRENT_REASON)
  } finally {
    Reflect.deleteProperty(Array.prototype, String(rotations.length))
  }
})

void test('a piece with no blocks is caught even when it only waits to be dealt [SAF-4]', () => {
  const { game, scheduler, reported } = recordingGame({
    factory: fixedFactory(PieceColors.yellow)
  })
  game.nextTetrominos[2].rotations[0] = [
    [false, false],
    [false, false]
  ]
  game.guard(() => {})
  assertSafeStop(game, scheduler, reported, BAD_PIECE_REASON)
})

void test('the falling piece is not checked once the game is over [SAF-4]', () => {
  const { game, reported } = recordingGame({
    factory: fixedFactory(PieceColors.yellow)
  })
  game.failSafe('test stop')
  reported.length = 0
  poke(game.currentTetromino, 'rotations', null)
  game.guard(() => {})
  assert.equal(reported.length, 0)
})

void test('every piece in every rotation passes the check, playing and paused [SAF-4]', () => {
  for (const color of Object.values(PieceColors)) {
    for (const paused of [false, true]) {
      const { game, reported } = recordingGame({
        factory: fixedFactory(color)
      })
      if (paused) game.togglePause()
      for (
        let rotation = 0;
        rotation < game.currentTetromino.rotations.length;
        rotation++
      ) {
        game.currentTetromino.rotationState = rotation
        game.currentTetromino.position = { row: 3, column: 3 }
        game.guard(() => {})
      }
      assert.deepEqual(reported, [])
      assert.notEqual(game.state, GameState.gameOver)
    }
  }
})

void test('the I piece lying on the top row of its box can sit on the first board row [SAF-4]', () => {
  const { game, reported } = recordingGame({
    factory: fixedFactory(PieceColors.cyan)
  })
  game.currentTetromino.rotationState = 0
  game.currentTetromino.position = { row: -1, column: 3 }
  game.guard(() => {})
  assert.deepEqual(reported, [])
})

void test('waiting pieces are valid wherever their stored position and rotation say [SAF-4]', () => {
  const { game, reported } = recordingGame({
    factory: fixedFactory(PieceColors.purple)
  })
  poke(present(game.nextTetrominos[0]), 'position', { row: 99, column: -7 })
  poke(present(game.nextTetrominos[0]), 'rotationState', 3)
  game.guard(() => {})
  assert.deepEqual(reported, [])
})

void test('a valid check leaves the pieces, queue order and board untouched [SAF-4]', () => {
  const { game } = recordingGame()
  const current = game.currentTetromino
  const queue = [...game.nextTetrominos]
  const rotations = JSON.stringify(current.rotations)
  game.guard(() => {})
  assert.equal(game.currentTetromino, current)
  assert.deepEqual(game.nextTetrominos, queue)
  game.nextTetrominos.forEach((piece, index) => {
    assert.equal(piece, queue[index])
  })
  assert.equal(JSON.stringify(current.rotations), rotations)
})

void test('damaging a piece after it is made cannot change what the check expects [SAF-4]', () => {
  const { game, scheduler, reported } = recordingGame({
    factory: fixedFactory(PieceColors.cyan)
  })
  // Cutting the piece's own kick list and rotation list short must not make a
  // shorter piece look right.
  game.currentTetromino.rotationState = 2
  game.currentTetromino.wallKickData = []
  game.currentTetromino.rotations.length = 1
  game.guard(() => {})
  assertSafeStop(game, scheduler, reported, BAD_CURRENT_REASON)
})

void test('a hole in a rotation the piece is not using is still caught, playing and paused [SAF-4]', () => {
  for (const paused of [false, true]) {
    const { game, scheduler, reported } = recordingGame({
      factory: fixedFactory(PieceColors.cyan)
    })
    if (paused) game.togglePause()
    game.currentTetromino.rotations = [...game.currentTetromino.rotations]
    remove(game.currentTetromino.rotations, 2)
    game.guard(() => {})
    assertSafeStop(game, scheduler, reported, BAD_CURRENT_REASON)
  }
})

void test('a rotation index one past the last rotation is caught [SAF-4]', () => {
  const { game, scheduler, reported } = recordingGame({
    factory: fixedFactory(PieceColors.yellow)
  })
  game.currentTetromino.rotationState = 1 // the square has one rotation
  game.guard(() => {})
  assertSafeStop(game, scheduler, reported, BAD_CURRENT_REASON)
})

void test('an error during a soft drop is contained [SAF-3]', () => {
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
  // Saved-position history uses the lowest occupied block, not the shape anchor.
  game.lowestRowReached =
    Math.max(...game.currentTetromino.cells.map((cell) => cell.row)) + 1
  factory.broken = true
  assert.doesNotThrow(() => {
    game.softDrop()
  })
  assertSafeStop(game, scheduler, reported, 'unexpected error')
})
