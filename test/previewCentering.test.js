import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createDrawing } from '../public/page/drawing.js'
import { allPieces } from '../public/game/tetrominoFactory.js'

/** A recording canvas context: the translate and the square each block fills. */
function recordingContext() {
  const state = { dx: 0, dy: 0, squares: /** @type {number[][]} */ ([]) }
  const context = {
    fillStyle: '',
    save() {},
    restore() {},
    clearRect() {},
    fill() {},
    beginPath() {},
    translate(/** @type {number} */ dx, /** @type {number} */ dy) {
      state.dx = dx
      state.dy = dy
    },
    roundRect(
      /** @type {number} */ x,
      /** @type {number} */ y,
      /** @type {number} */ size
    ) {
      state.squares.push([x + state.dx, y + state.dy, size])
    }
  }
  return { context, state }
}

void test('every piece is centered in the hold and next boxes by its filled cells [PLY-8]', () => {
  const width = 90
  const height = 60
  const { context, state } = recordingContext()
  const drawing = createDrawing({
    gameManager: /** @type {never} */ ({}),
    boardCanvas: /** @type {never} */ ({}),
    sizeOf: () => ({
      context: /** @type {never} */ (context),
      width,
      height
    }),
    p3Contexts: new WeakSet()
  })
  const pieces = allPieces()
  assert.equal(pieces.length, 7)
  for (const piece of pieces) {
    state.squares.length = 0
    drawing.drawPreview(/** @type {never} */ ({}), piece)
    const left = Math.min(...state.squares.map(([x]) => x - 0.5))
    const top = Math.min(...state.squares.map(([, y]) => y - 0.5))
    const right = Math.max(
      ...state.squares.map(([x, , size]) => x - 0.5 + size + 1)
    )
    const bottom = Math.max(
      ...state.squares.map(([, y, size]) => y - 0.5 + size + 1)
    )
    assert.equal((left + right) / 2, width / 2, `${piece.color} horizontally`)
    assert.equal((top + bottom) / 2, height / 2, `${piece.color} vertically`)
  }
})
