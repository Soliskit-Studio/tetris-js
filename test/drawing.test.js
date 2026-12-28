import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createDrawing } from '../public/page/drawing.js'

/** A context that records every call and every property set, in order */
function recordingContext() {
  /** @type {unknown[][]} */
  const log = []
  const context = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (/** @type {unknown[]} */ ...args) => {
          log.push([name, ...args])
        },
      set: (_, name, value) => {
        log.push([`${String(name)}=`, value])
        return true
      }
    }
  )
  return { context, take: () => log.splice(0) }
}

/** @param {{ column: number, row: number }[]} cells @param {string} color */
const piece = (cells, color) => ({ cells, color })

/**
 * A three by four board with one locked block, a falling piece and its ghost, on
 * a canvas of the given size.
 */
function setup({ width = 300, height = 200, p3 = false } = {}) {
  const gameBoard = Array.from({ length: 4 }, () =>
    Array.from({ length: 3 }, () => ({
      isFilled: false,
      color: /** @type {string | null} */ (null)
    }))
  )
  gameBoard[3][1] = { isFilled: true, color: '#336699' }
  const gameManager = {
    state: 'playing',
    rows: 4,
    columns: 3,
    gameBoard,
    currentTetromino: piece([{ column: 2, row: 0 }], '#ff0033'),
    ghostTetromino: piece([{ column: 2, row: 2 }], '#000000')
  }
  const { context, take } = recordingContext()
  const size = { context, width, height }
  const boardCanvas = {}
  const drawing = createDrawing(
    /** @type {never} */ ({
      gameManager,
      boardCanvas,
      /** @param {unknown} canvas */
      sizeOf: (canvas) => {
        assert.ok(canvas === boardCanvas || canvas === 'preview')
        return size
      },
      p3Contexts: new WeakSet(p3 ? [context] : [])
    })
  )
  return {
    ...drawing,
    gameManager,
    take,
    /** @param {object | null} tetromino */
    preview: (tetromino) => {
      drawing.drawPreview(
        /** @type {never} */ ('preview'),
        /** @type {never} */ (tetromino)
      )
      return take()
    }
  }
}

/** @param {string} color @param {number} x @param {number} y @param {number} side */
const block = (color, x, y, side) => [
  ['fillStyle=', color],
  ['beginPath'],
  ['roundRect', x, y, side, side, 3],
  ['fill']
]

/** @param {string} color @param {number} x @param {number} y @param {number} side */
const ghost = (color, x, y, side) => [
  ['save'],
  ['globalAlpha=', 0.5],
  ['strokeStyle=', color],
  ['lineWidth=', 1.5],
  ['beginPath'],
  ['roundRect', x, y, side, side, 3],
  ['stroke'],
  ['restore']
]

/** The cleared canvas and grid lines of a three by four board */
const grid = (
  /** @type {number} */ width,
  /** @type {number} */ height,
  /** @type {number} */ size
) => [
  ['clearRect', 0, 0, width, height],
  ['strokeStyle=', 'rgba(255, 255, 255, 0.15)'],
  ['lineWidth=', 0.5],
  ['beginPath'],
  ['moveTo', size, 0],
  ['lineTo', size, size * 4],
  ['moveTo', size * 2, 0],
  ['lineTo', size * 2, size * 4],
  ['moveTo', 0, size],
  ['lineTo', size * 3, size],
  ['moveTo', 0, size * 2],
  ['lineTo', size * 3, size * 2],
  ['moveTo', 0, size * 3],
  ['lineTo', size * 3, size * 3],
  ['stroke']
]

void test('the board shows the grid, locked blocks, ghost and falling piece [DSP-2]', () => {
  const { drawBoard, showsPieces, take } = setup()
  assert.equal(showsPieces(), true)
  drawBoard()
  // The height is the tighter side: 200 / 4 rows
  assert.deepEqual(take(), [
    ...grid(300, 200, 50),
    ...block('#336699', 50.5, 150.5, 49),
    ...ghost('#ff0033', 101, 101, 48),
    ...block('#ff0033', 100.5, 0.5, 49)
  ])
})

void test('a narrow canvas sizes the blocks by its width [DSP-2]', () => {
  const { drawBoard, take } = setup({ width: 60 })
  drawBoard()
  assert.deepEqual(take(), [
    ...grid(60, 200, 20),
    ...block('#336699', 20.5, 60.5, 19),
    ...ghost('#ff0033', 41, 41, 18),
    ...block('#ff0033', 40.5, 0.5, 19)
  ])
})

void test('at game over only the locked blocks are drawn [DSP-8]', () => {
  const { drawBoard, showsPieces, take, gameManager } = setup()
  gameManager.state = 'gameOver'
  assert.equal(showsPieces(), false)
  drawBoard()
  assert.deepEqual(take(), [
    ...grid(300, 200, 50),
    ...block('#336699', 50.5, 150.5, 49)
  ])
})

void test('a Display P3 context draws each color in P3, worked out once [DSP-6]', (t) => {
  const { drawBoard, take } = setup({ p3: true })
  const parse = t.mock.method(globalThis, 'parseInt')
  const locked = 'color(display-p3 0.2 0.4 0.6)'
  const falling = 'color(display-p3 1 0 0.2)'
  const expected = [
    ...grid(300, 200, 50),
    ...block(locked, 50.5, 150.5, 49),
    ...ghost(falling, 101, 101, 48),
    ...block(falling, 100.5, 0.5, 49)
  ]
  drawBoard()
  assert.deepEqual(take(), expected)
  drawBoard()
  assert.deepEqual(take(), expected)
  assert.equal(parse.mock.callCount(), 6)
})

void test('a preview centers the piece in a six by six grid [DSP-2]', () => {
  const tetromino = {
    shape: [
      [1, 1, 1],
      [0, 1, 0]
    ],
    color: '#336699'
  }
  for (const [width, height, x, y] of [
    [60, 120, 15, 50],
    [120, 60, 45, 20]
  ]) {
    const { preview } = setup({ width, height })
    assert.deepEqual(preview(tetromino), [
      ['clearRect', 0, 0, width, height],
      ['save'],
      ['translate', x, y],
      ...block('#336699', 0.5, 0.5, 9),
      ...block('#336699', 10.5, 0.5, 9),
      ...block('#336699', 20.5, 0.5, 9),
      ...block('#336699', 10.5, 10.5, 9),
      ['restore']
    ])
  }
})

void test('an empty preview is only cleared [DSP-8]', () => {
  const { preview } = setup({ width: 60, height: 120 })
  assert.deepEqual(preview(null), [['clearRect', 0, 0, 60, 120]])
})
