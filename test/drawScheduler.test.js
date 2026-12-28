import { test, mock } from 'node:test'
import assert from 'node:assert/strict'

import { createDrawScheduler } from '../public/page/drawScheduler.js'

/**
 * Builds the scheduler on a stand-in game and canvases, and records what it
 * draws. The canvases are plain names.
 */
function setup({ sized = ['board', 'held', 'next0', 'next1'] } = {}) {
  const gameManager = {
    currentTetromino: { position: {}, rotationState: 0 },
    heldTetromino: /** @type {object | null} */ (null),
    nextTetrominos: [{ name: 'first' }, { name: 'second' }],
    boardVersion: 0,
    state: 'playing',
    score: 0,
    isSessionSaved: false,
    isConfirmingNewGame: false
  }
  const view = { showsPieces: true, fault: false }
  /** @type {unknown[]} */
  const drawn = []
  /** @type {string[]} */
  const problems = []
  let syncs = 0
  let boardError = /** @type {Error | null} */ (null)
  const scheduler = createDrawScheduler(
    /** @type {never} */ ({
      gameManager,
      boardCanvas: 'board',
      heldCanvas: 'held',
      nextCanvases: ['next0', 'next1'],
      canvasSizes: new Set(sized),
      drawBoard() {
        if (boardError) throw boardError
        drawn.push('board')
      },
      /** @param {string} canvas @param {unknown} tetromino */
      drawPreview(canvas, tetromino) {
        drawn.push([canvas, tetromino])
      },
      showsPieces: () => view.showsPieces,
      syncControls() {
        syncs += 1
      },
      isEngineFault: () => view.fault,
      /** @param {string} kind */
      showProblem(kind) {
        problems.push(kind)
      }
    })
  )
  return {
    ...scheduler,
    gameManager,
    view,
    problems,
    syncs: () => syncs,
    /** What was drawn since the last call */
    take: () => drawn.splice(0),
    breakBoard: (/** @type {Error | null} */ error) => {
      boardError = error
    }
  }
}

/**
 * Stand-ins for the browser's frame, visibility and console, and mocked timers.
 * @param {import('node:test').TestContext} t
 */
function standInBrowser(t) {
  const browser = {
    /** @type {(() => void)[]} */
    frames: [],
    refuseFrame: false,
    visibilityState: 'visible',
    /** Runs the frames asked for so far */
    frame() {
      for (const callback of browser.frames.splice(0)) callback()
    }
  }
  const stand = {
    requestAnimationFrame: (/** @type {() => void} */ callback) => {
      if (browser.refuseFrame) throw new Error('no frame')
      browser.frames.push(callback)
    },
    document: {
      get visibilityState() {
        return browser.visibilityState
      }
    }
  }
  for (const [name, value] of Object.entries(stand)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => {
    mock.timers.reset()
  })
  const errors = t.mock.method(console, 'error', () => {})
  return {
    browser,
    logged: () => errors.mock.calls.map((call) => String(call.arguments[0])),
    errors
  }
}

void test('the board and previews are drawn once, then left alone [DSP-3]', () => {
  const { redrawAll, drawSafely, take, gameManager } = setup()
  assert.equal(redrawAll(), true)
  assert.deepEqual(take(), [
    'board',
    ['held', null],
    ['next0', gameManager.nextTetrominos[0]],
    ['next1', gameManager.nextTetrominos[1]]
  ])
  let drew = true
  drawSafely(() => (drew = false))
  assert.equal(drew, false)
  assert.equal(redrawAll(), true)
  assert.equal(take().length, 4)
})

void test('each change to the board is drawn, and only the board [DSP-3]', (t) => {
  const { browser } = standInBrowser(t)
  const { redrawAll, requestDraw, take, gameManager } = setup({
    sized: ['board']
  })
  redrawAll()
  take()
  const changes = [
    () => {
      const { position, rotationState } = gameManager.currentTetromino
      gameManager.currentTetromino = { position, rotationState }
    },
    () => {
      gameManager.currentTetromino.position = {}
    },
    () => {
      gameManager.currentTetromino.rotationState = 1
    },
    () => {
      gameManager.boardVersion = 1
    }
  ]
  for (const change of changes) {
    change()
    requestDraw()
    browser.frame()
    assert.deepEqual(take(), ['board'])
    requestDraw()
    browser.frame()
    assert.deepEqual(take(), [])
  }
})

void test('hiding the pieces redraws the board and empties the previews [DSP-8]', (t) => {
  const { browser } = standInBrowser(t)
  const { redrawAll, requestDraw, take, gameManager, view } = setup()
  gameManager.heldTetromino = { name: 'held' }
  redrawAll()
  assert.deepEqual(take()[1], ['held', gameManager.heldTetromino])
  view.showsPieces = false
  requestDraw()
  browser.frame()
  assert.deepEqual(take(), [
    'board',
    ['held', null],
    ['next0', null],
    ['next1', null]
  ])
  requestDraw()
  browser.frame()
  assert.deepEqual(take(), [])
})

void test('a canvas with no size yet is not drawn [DSP-2]', () => {
  const { redrawAll, take } = setup({ sized: [] })
  assert.equal(redrawAll(), false)
  assert.deepEqual(take(), [])
})

void test('a preview alone counts as drawing [DSP-3]', () => {
  const { redrawAll, take } = setup({ sized: ['held'] })
  assert.equal(redrawAll(), true)
  assert.deepEqual(take(), [['held', null]])
})

void test('the controls follow each change of state, and only changes [DSP-5]', () => {
  const { syncChangedControls, invalidateSnapshot, syncs, gameManager, view } =
    setup()
  syncChangedControls()
  syncChangedControls()
  assert.equal(syncs(), 1)
  const changes = [
    () => (gameManager.state = 'paused'),
    () => (gameManager.score = 100),
    () => (gameManager.isSessionSaved = true),
    () => (gameManager.isConfirmingNewGame = true),
    () => (view.fault = true)
  ]
  for (const change of changes) {
    const before = syncs()
    change()
    syncChangedControls()
    syncChangedControls()
    assert.equal(syncs(), before + 1)
  }
  invalidateSnapshot()
  syncChangedControls()
  assert.equal(syncs(), 2 + changes.length)
})

void test('one frame is asked for at a time [DSP-3]', (t) => {
  const { browser } = standInBrowser(t)
  const { requestDraw, take } = setup()
  requestDraw()
  requestDraw()
  assert.equal(browser.frames.length, 1)
  browser.frame()
  assert.equal(take().length, 4)
  requestDraw()
  assert.equal(browser.frames.length, 1)
})

void test('a drawing error is reported once until a frame draws again [SAF-5]', (t) => {
  const { browser, logged, errors } = standInBrowser(t)
  const { redrawAll, drawSafely, breakBoard, problems, syncs, take } = setup()
  redrawAll()
  take()
  const broken = new Error('canvas lost')
  breakBoard(broken)
  drawSafely(redrawAll)
  assert.deepEqual(problems, ['drawing'])
  assert.deepEqual(errors.mock.calls[0]?.arguments, [
    'Tetris drawing error, retrying next frame:',
    broken
  ])
  assert.equal(browser.frames.length, 1)
  // The next frame fails too, syncs the controls afresh and stays quiet
  const before = syncs()
  browser.frame()
  assert.equal(syncs(), before + 1)
  assert.equal(logged().length, 1)
  // An idle pass is no recovery
  drawSafely(() => false)
  drawSafely(redrawAll)
  assert.equal(logged().length, 1)
  // A frame that draws clears the report, so the next error is told again
  breakBoard(null)
  browser.frame()
  breakBoard(broken)
  drawSafely(redrawAll)
  assert.deepEqual(problems, ['drawing', 'drawing'])
  assert.equal(logged().length, 2)
})

void test('after a drawing error everything is drawn again [SAF-5]', (t) => {
  const { browser } = standInBrowser(t)
  const { redrawAll, drawSafely, take, syncs } = setup()
  redrawAll()
  take()
  const before = syncs()
  drawSafely(() => {
    throw new Error('lost')
  })
  browser.frame()
  assert.equal(take().length, 4)
  assert.equal(syncs(), before + 1)
})

void test('a frame that draws only the board counts as recovered [SAF-5]', (t) => {
  const { browser } = standInBrowser(t)
  const { drawSafely, breakBoard, problems } = setup({ sized: ['board'] })
  const fail = () => {
    throw new Error('lost')
  }
  drawSafely(fail)
  breakBoard(null)
  browser.frame()
  drawSafely(fail)
  assert.deepEqual(problems, ['drawing', 'drawing'])
})

void test('a refused frame is tried once more while the page shows [SAF-5]', (t) => {
  const { browser, logged, errors } = standInBrowser(t)
  const { requestDraw } = setup()
  browser.refuseFrame = true
  requestDraw()
  assert.deepEqual(logged(), ['Tetris draw request error:'])
  assert.equal(String(errors.mock.calls[0]?.arguments[1]), 'Error: no frame')
  mock.timers.tick(99)
  assert.equal(logged().length, 1)
  mock.timers.tick(1)
  assert.equal(logged().length, 2)
  // The second refusal waits for a real trigger
  mock.timers.tick(1000)
  assert.equal(logged().length, 2)
})

void test('a refused frame is not retried on a hidden page [SAF-5]', (t) => {
  const { browser, logged } = standInBrowser(t)
  const { requestDraw } = setup()
  browser.refuseFrame = true
  browser.visibilityState = 'hidden'
  requestDraw()
  browser.visibilityState = 'visible'
  mock.timers.tick(1000)
  assert.equal(logged().length, 1)
  // Hidden by the time the retry is due: nothing more is asked
  requestDraw()
  browser.visibilityState = 'hidden'
  mock.timers.tick(1000)
  assert.equal(logged().length, 2)
})

void test('a new request or a cancel drops the pending retry [SAF-5]', (t) => {
  const { browser, logged } = standInBrowser(t)
  const { requestDraw, cancelDrawRetry } = setup()
  browser.refuseFrame = true
  requestDraw()
  browser.refuseFrame = false
  requestDraw()
  browser.frame()
  mock.timers.tick(1000)
  assert.equal(browser.frames.length, 0)
  browser.refuseFrame = true
  requestDraw()
  cancelDrawRetry()
  browser.refuseFrame = false
  mock.timers.tick(1000)
  assert.equal(browser.frames.length, 0)
  assert.equal(logged().length, 2)
})

void test('a refused timer and a refused report do not stop the game [SAF-5]', (t) => {
  const { browser, errors } = standInBrowser(t)
  const { requestDraw } = setup()
  browser.refuseFrame = true
  t.mock.method(globalThis, 'setTimeout', () => {
    throw new Error('no timer')
  })
  errors.mock.mockImplementation(() => {
    throw new Error('no console')
  })
  assert.doesNotThrow(() => {
    requestDraw()
  })
  assert.equal(errors.mock.callCount(), 2)
  browser.refuseFrame = false
  requestDraw()
  assert.equal(browser.frames.length, 1)
})
