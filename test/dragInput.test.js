import { test, mock } from 'node:test'
import assert from 'node:assert/strict'

import { GameState, PlayerAction } from '../public/game/gameState.js'
import { createDragInput } from '../public/page/dragInput.js'

/**
 * @typedef {{ type: string, pointerId: number, button: number, clientX: number, clientY: number }} FakeEvent
 */

/**
 * Builds the drag input on a fake board and a fake game that records actions.
 * The piece moves only between the two walls, so by default it cannot move.
 */
function setup({ left = 4, right = 4 } = {}) {
  /** @type {Map<string, (event: FakeEvent) => void>} */
  const listeners = new Map()
  /** @type {string[]} */
  const captured = []
  const piece = { position: { column: 4 } }
  const walls = { left, right }
  /** @type {Map<unknown, { width: number, height: number }>} */
  const sizes = new Map()
  const gameManager = {
    state: /** @type {string} */ (GameState.playing),
    currentTetromino: piece,
    columns: 10,
    /** @type {string[]} */
    actions: [],
    /** @param {string} action */
    handleAction(action) {
      this.actions.push(action)
      const { position } = this.currentTetromino
      if (action === PlayerAction.moveRight && position.column < walls.right)
        position.column += 1
      if (action === PlayerAction.moveLeft && position.column > walls.left)
        position.column -= 1
      // A real hard drop locks the piece and brings in the next one.
      if (action === PlayerAction.drop)
        this.currentTetromino = { position: { column: 4 } }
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
  sizes.set(boardCanvas, { width: 100, height: 200 })
  const { drag, resetDragState, cancelDragForResize, activateOnTap } =
    createDragInput(
      /** @type {never} */ ({
        gameManager,
        boardCanvas,
        canvasSizes: sizes,
        sizeOf: () => ({ width: 100, height: 200 })
      })
    )
  /** @param {string} type @param {number} button @param {number} [x] @param {number} [y] @param {number} [pointerId] */
  const fire = (type, button, x = 50, y = 50, pointerId = 1) => {
    const listener = listeners.get(type)
    assert.ok(listener)
    listener({ type, pointerId, button, clientX: x, clientY: y })
  }
  /** @param {number} x @param {number} [y] */
  const move = (x, y) => {
    fire('pointermove', 0, x, y)
  }
  return {
    gameManager,
    captured,
    fire,
    move,
    drag,
    piece,
    walls,
    sizes,
    resetDragState,
    cancelDragForResize,
    activateOnTap
  }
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

void test('a lift more than 10 px from touch-down with no move event does not rotate the piece [INP-5]', () => {
  const { gameManager, fire } = setup()
  fire('pointerdown', 0)
  fire('pointerup', 0, 111)
  assert.deepEqual(gameManager.actions, [])
})

void test('a lift exactly 10 px from touch-down with no move event still rotates the piece [INP-5]', () => {
  const { gameManager, fire } = setup()
  fire('pointerdown', 0)
  fire('pointerup', 0, 60)
  assert.deepEqual(gameManager.actions, ['rotate'])
})

void test('a press held still for half a second hard drops, and the lift is not a tap [INP-5]', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => {
    mock.timers.reset()
  })
  const { gameManager, fire } = setup()
  fire('pointerdown', 0)
  mock.timers.tick(500)
  assert.deepEqual(gameManager.actions, ['drop'])
  fire('pointerup', 0)
  assert.deepEqual(gameManager.actions, ['drop'])
})

void test('a press held still for less than half a second still rotates [INP-5]', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => {
    mock.timers.reset()
  })
  const { gameManager, fire } = setup()
  fire('pointerdown', 0)
  mock.timers.tick(499)
  fire('pointerup', 0)
  mock.timers.tick(1000)
  assert.deepEqual(gameManager.actions, ['rotate'])
})

void test('moving past the tap wobble ends the hold without a drop [INP-5]', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => {
    mock.timers.reset()
  })
  const { gameManager, fire } = setup()
  fire('pointerdown', 0)
  fire('pointermove', 0, 111)
  mock.timers.tick(1000)
  fire('pointerup', 0, 111)
  assert.deepEqual(gameManager.actions, ['moveRight'])
})

void test('a press cancelled for a resize does not drop [INP-5]', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => {
    mock.timers.reset()
  })
  const { gameManager, fire, drag, cancelDragForResize } = setup()
  cancelDragForResize()
  assert.equal(drag.canceledForResize, false, 'no contact to cancel')
  fire('pointerdown', 0)
  cancelDragForResize()
  assert.equal(drag.canceledForResize, true)
  mock.timers.tick(1000)
  fire('pointerup', 0)
  assert.deepEqual(gameManager.actions, [])
})

void test('a press whose piece locks or is held during the hold does not drop [INP-5]', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => {
    mock.timers.reset()
  })
  const { gameManager, fire } = setup()
  fire('pointerdown', 0)
  gameManager.currentTetromino = { position: { column: 4 } }
  mock.timers.tick(1000)
  fire('pointerup', 0)
  assert.deepEqual(gameManager.actions, [])
})

void test('dragging moves one column per cell, starting at half a cell, in both directions [INP-5]', () => {
  const { gameManager, fire, move, piece } = setup({ left: 0, right: 9 })
  fire('pointerdown', 0, 200)
  move(214)
  assert.equal(piece.position.column, 5)
  move(226)
  assert.equal(piece.position.column, 7)
  move(186)
  assert.equal(piece.position.column, 3)
  assert.deepEqual(gameManager.actions, [
    'moveRight',
    'moveRight',
    'moveRight',
    'moveLeft',
    'moveLeft',
    'moveLeft',
    'moveLeft'
  ])
})

void test('a small wobble is no drag, and a longer one is [INP-5]', () => {
  const { gameManager, fire, move, drag } = setup({ left: 0, right: 9 })
  fire('pointerdown', 0)
  move(60)
  assert.equal(drag.moved, false)
  move(50, 61)
  assert.equal(drag.moved, true)
  // Once dragging, moves back inside the wobble still count
  move(56)
  assert.deepEqual(gameManager.actions, ['softDrop', 'moveRight'])
})

void test('dragging down soft drops one row per cell and never climbs [INP-5]', () => {
  const { gameManager, fire, move } = setup()
  fire('pointerdown', 0)
  move(50, 20)
  move(50, 75)
  move(50, 79)
  move(50, 70)
  assert.deepEqual(gameManager.actions, ['softDrop', 'softDrop'])
})

void test('a piece that changes during a soft drop takes no more rows [INP-5]', () => {
  const { gameManager, fire, move } = setup()
  gameManager.softDrop = () => {
    gameManager.actions.push('softDrop')
    gameManager.currentTetromino = { position: { column: 4 } }
  }
  fire('pointerdown', 0)
  move(50, 100)
  assert.deepEqual(gameManager.actions, ['softDrop'])
})

void test('a piece that changes during a step takes no more steps [INP-5]', () => {
  const { gameManager, fire, move, piece } = setup({ left: 0, right: 9 })
  const step = gameManager.handleAction.bind(gameManager)
  gameManager.handleAction = (action) => {
    step(action)
    gameManager.currentTetromino = { position: { column: 4 } }
  }
  fire('pointerdown', 0)
  move(80)
  assert.deepEqual(gameManager.actions, ['moveRight'])
  assert.equal(piece.position.column, 5)
})

void test('pushing against a wall banks no moves, and moving back answers after half a cell [INP-5]', () => {
  const { gameManager, fire, move, piece } = setup({ left: 0, right: 5 })
  fire('pointerdown', 0, 200)
  move(230)
  move(260)
  assert.equal(piece.position.column, 5)
  gameManager.actions.length = 0
  move(256)
  assert.deepEqual(gameManager.actions, [])
  move(254)
  assert.deepEqual(gameManager.actions, ['moveLeft'])
})

void test('a drag held against a wall slides in as soon as a gap opens [INP-5]', () => {
  const { gameManager, fire, move, piece, walls, drag } = setup({
    left: 0,
    right: 5
  })
  fire('pointerdown', 0, 200)
  move(230)
  walls.right = 9
  gameManager.actions.length = 0
  move(231)
  assert.deepEqual(gameManager.actions, ['moveRight'])
  assert.equal(piece.position.column, 6)
  assert.equal(drag.cellOffset, 2)
  // The anchor sits under the finger: the next cell takes half a cell more
  move(235)
  assert.equal(piece.position.column, 6)
  move(237)
  assert.equal(piece.position.column, 7)
})

void test('after moving away from a wall, pushing back needs half a cell again [INP-5]', () => {
  const { gameManager, fire, move } = setup({ left: 0, right: 5 })
  fire('pointerdown', 0, 200)
  move(230)
  move(220)
  gameManager.actions.length = 0
  move(222)
  assert.deepEqual(gameManager.actions, [])
})

void test('only the finger that started the drag moves or ends it [INP-5]', () => {
  const { gameManager, fire, drag } = setup({ left: 0, right: 9 })
  fire('pointerdown', 0)
  fire('pointermove', 0, 90, 50, 2)
  fire('pointerup', 0, 50, 50, 2)
  assert.deepEqual(gameManager.actions, [])
  assert.equal(drag.pointerId, 1)
  fire('pointerdown', 0, 50, 50, 2)
  assert.equal(drag.pointerId, 1)
  fire('pointerup', 0)
  assert.deepEqual(gameManager.actions, [])
})

void test('a drag cancelled for a resize, or with no board size, moves nothing [INP-5]', () => {
  for (const cause of ['resize', 'no size']) {
    const { gameManager, fire, move, drag, sizes } = setup({
      left: 0,
      right: 9
    })
    fire('pointerdown', 0)
    if (cause === 'resize') drag.canceledForResize = true
    else sizes.clear()
    move(90, 90)
    assert.deepEqual(gameManager.actions, [], cause)
  }
})

void test('a drag whose piece was replaced leaves the next piece alone [INP-5]', () => {
  const { gameManager, fire, move, drag } = setup({ left: 0, right: 9 })
  fire('pointerdown', 0)
  gameManager.currentTetromino = { position: { column: 4 } }
  move(90, 90)
  assert.deepEqual(gameManager.actions, [])
  assert.equal(drag.moved, false)
})

void test('a cancelled press does not rotate the piece [INP-5]', () => {
  const { gameManager, fire, drag } = setup()
  fire('pointerdown', 0)
  fire('pointercancel', 0)
  assert.deepEqual(gameManager.actions, [])
  assert.equal(drag.pointerId, null)
})

void test('the hold timer of an ended press cannot drop during the next one [INP-5]', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => {
    mock.timers.reset()
  })
  const { gameManager, fire } = setup()
  fire('pointerdown', 0)
  mock.timers.tick(300)
  fire('pointerup', 0)
  fire('pointerdown', 0)
  mock.timers.tick(200)
  assert.deepEqual(gameManager.actions, ['rotate'])
})

/**
 * A control wired for taps, with a fake window and pointer events.
 * @param {import('node:test').TestContext} t
 */
function setupTap(t) {
  class FakePointerEvent {
    bubbles = true
    /** @param {Record<string, unknown>} init */
    constructor(init) {
      Object.assign(this, init)
    }
  }
  /** @type {Map<string, (event: unknown) => void>} */
  const listeners = new Map()
  const target = (/** @type {string} */ prefix) => ({
    /** @param {string} type @param {(event: unknown) => void} listener */
    addEventListener(type, listener) {
      listeners.set(prefix + type, listener)
    }
  })
  const scope = /** @type {Record<string, unknown>} */ (
    /** @type {unknown} */ (globalThis)
  )
  const saved = [scope.window, scope.PointerEvent]
  scope.window = target('window ')
  scope.PointerEvent = FakePointerEvent
  t.after(() => {
    ;[scope.window, scope.PointerEvent] = saved
  })
  const { gameManager, activateOnTap } = setup()
  const count = { activations: 0 }
  activateOnTap(
    /** @type {never} */ ({
      ...target('control '),
      getBoundingClientRect: () => ({
        left: 10,
        right: 30,
        top: 10,
        bottom: 30
      })
    }),
    () => {
      count.activations += 1
    }
  )
  /** @param {string} name @param {number} [x] @param {number} [y] @param {number} [pointerId] @param {string} [pointerType] */
  const send = (name, x = 20, y = 20, pointerId = 7, pointerType = 'touch') => {
    listeners.get(name)?.(
      new FakePointerEvent({ clientX: x, clientY: y, pointerId, pointerType })
    )
  }
  /** @param {unknown} event */
  const rawClick = (event) => {
    listeners.get('control click')?.(event)
  }
  const tap = (x = 20, y = 20) => {
    send('control pointerdown', x, y)
    send('window pointerup', x, y)
  }
  return { gameManager, count, send, rawClick, tap }
}

void test('a touch tap on a control acts once, and only its own click is ignored [INP-5]', (t) => {
  const { count, send, rawClick, tap } = setupTap(t)
  tap()
  assert.equal(count.activations, 1)
  send('control click')
  assert.equal(count.activations, 1)
  send('control click')
  assert.equal(count.activations, 2)
  tap()
  send('control click', 20, 20, 8)
  send('control click', 20, 20, 7, 'mouse')
  rawClick({ pointerType: 'touch', pointerId: 7 })
  assert.equal(count.activations, 6)
})

void test('a new touch forgets the click owed to the last one [INP-5]', (t) => {
  const { count, send, tap } = setupTap(t)
  tap()
  send('control pointerdown')
  send('control click')
  assert.equal(count.activations, 2)
})

void test('a touch tap counts anywhere on the control up to its edges, and nowhere outside [INP-5]', (t) => {
  const { count, tap } = setupTap(t)
  for (const [x, y] of [
    [10, 10],
    [30, 30]
  ])
    tap(x, y)
  assert.equal(count.activations, 2)
  for (const [x, y] of [
    [9, 20],
    [31, 20],
    [20, 9],
    [20, 31]
  ])
    tap(x, y)
  assert.equal(count.activations, 2)
})

void test('a mouse press, or a touch while the game is not playing, is left to the click [INP-5]', (t) => {
  const { gameManager, count, send, tap } = setupTap(t)
  send('control pointerdown', 20, 20, 7, 'mouse')
  send('window pointerup', 20, 20, 7, 'mouse')
  gameManager.state = GameState.paused
  tap()
  assert.equal(count.activations, 0)
  // A press that began while paused stays a click after the game resumes
  send('control pointerdown')
  gameManager.state = GameState.playing
  send('window pointerup')
  assert.equal(count.activations, 0)
  // A tap that ends after the game stopped does not act either
  send('control pointerdown')
  gameManager.state = GameState.paused
  send('window pointerup')
  assert.equal(count.activations, 0)
})

void test('a touch that wanders, is cancelled or meets another finger is judged by its own moves [INP-5]', (t) => {
  const { count, send } = setupTap(t)
  send('control pointerdown')
  send('window pointermove', 30, 20)
  send('window pointermove', 40, 20, 8)
  send('window pointerup')
  assert.equal(count.activations, 1)
  send('control pointerdown')
  send('window pointermove', 31, 20)
  send('window pointerup')
  assert.equal(count.activations, 1)
  send('control pointerdown')
  send('window pointercancel', 20, 20, 8)
  send('control pointerdown', 20, 20, 8)
  send('window pointerup', 20, 20, 8)
  assert.equal(count.activations, 1, 'the second finger acted')
  send('window pointerup')
  assert.equal(count.activations, 2)
  send('control pointerdown')
  send('window pointercancel')
  send('window pointerup')
  send('window pointermove')
  assert.equal(count.activations, 2)
})

void test('each new gesture starts clean after the last one [INP-5]', () => {
  const { gameManager, fire, move, drag } = setup()
  fire('pointerdown', 0)
  move(50, 90)
  drag.canceledForResize = true
  fire('pointerup', 0, 50, 90)
  gameManager.actions.length = 0
  fire('pointerdown', 0)
  fire('pointerup', 0)
  assert.deepEqual(gameManager.actions, ['rotate'])
})

void test('a swipe made while paused does not shorten the first drag after resume [INP-5]', () => {
  const { gameManager, fire, move, piece, resetDragState } = setup({
    left: 0,
    right: 9
  })
  const act = gameManager.handleAction.bind(gameManager)
  // While paused the game refuses the move, and the page ends the drag from
  // inside that call, before the move has finished
  gameManager.handleAction = () => {
    resetDragState()
  }
  fire('pointerdown', 0)
  move(70)
  fire('pointerup', 0, 70)
  gameManager.handleAction = act
  fire('pointerdown', 0)
  move(80)
  assert.equal(piece.position.column, 7)
})

void test('the drag starts with no gesture in progress [INP-5]', () => {
  const { drag } = setup()
  assert.equal(drag.pointerId, null)
  assert.equal(drag.moved, false)
  assert.equal(drag.canceledForResize, false)
})
