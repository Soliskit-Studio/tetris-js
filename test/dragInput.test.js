import { test } from 'node:test'
import assert from 'node:assert/strict'

import { GameState } from '../public/game/gameState.js'
import { createDragInput } from '../public/page/dragInput.js'

/**
 * @typedef {{ type: string, pointerId: number, button: number, clientX: number, clientY: number }} FakeEvent
 */

/**
 * Builds the drag input on a fake board and a fake game that records actions.
 */
function setup() {
  /** @type {Map<string, (event: FakeEvent) => void>} */
  const listeners = new Map()
  /** @type {string[]} */
  const captured = []
  const piece = { position: { column: 4 } }
  const gameManager = {
    state: GameState.playing,
    currentTetromino: piece,
    /** @type {string[]} */
    actions: [],
    /** @param {string} action */
    handleAction(action) {
      this.actions.push(action)
    },
    softDrop() {
      this.actions.push('softDrop')
    }
  }
  const boardCanvas = {
    /** @param {string} type @param {(event: FakeEvent) => void} listener */
    addEventListener(type, listener) {
      listeners.set(type, listener)
    },
    /** @param {number} id */
    setPointerCapture(id) {
      captured.push(String(id))
    }
  }
  createDragInput(
    /** @type {never} */ ({
      gameManager,
      boardCanvas,
      canvasSizes: new Map(),
      sizeOf: () => ({ width: 100, height: 200 })
    })
  )
  /** @param {string} type @param {number} button */
  const fire = (type, button) => {
    const listener = listeners.get(type)
    assert.ok(listener)
    listener({ type, pointerId: 1, button, clientX: 50, clientY: 50 })
  }
  return { gameManager, captured, fire }
}

void test('a left click, a touch or a pen contact on the board rotates the piece [INP-5]', () => {
  const { gameManager, captured, fire } = setup()
  fire('pointerdown', 0)
  fire('pointerup', 0)
  assert.deepEqual(gameManager.actions, ['rotate'])
  assert.deepEqual(captured, ['1'])
})

void test('a right or middle mouse click on the board does nothing [INP-5]', () => {
  for (const button of [1, 2]) {
    const { gameManager, captured, fire } = setup()
    fire('pointerdown', button)
    fire('pointerup', button)
    assert.deepEqual(
      gameManager.actions,
      [],
      `button ${String(button)} rotated`
    )
    assert.deepEqual(captured, [], `button ${String(button)} started a gesture`)
  }
})
