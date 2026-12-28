import { test } from 'node:test'
import assert from 'node:assert/strict'

import { oracle } from './saveOracle.js'

import { createPage, fire, FakePointerEvent } from './pageHarness.js'

/** @typedef {import('./pageHarness.js').Page} Page */
/** @typedef {import('./pageHarness.js').FakeElement} FakeElement */

/**
 * @param {Page} page
 * @param {string} code
 * @param {Record<string, unknown>} [init]
 */
function key(page, code, init = {}) {
  page.fireWindow('keydown', {
    code,
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...init
  })
}

/**
 * @param {Page} page
 * @param {string} type
 * @param {Record<string, unknown>} [init]
 */
function pointer(page, type, init = {}) {
  fire(
    /** @type {FakeElement} */ (page.elements.get('tetris')),
    new FakePointerEvent(type, {
      pointerId: 1,
      clientX: 50,
      clientY: 50,
      isPrimary: true,
      button: 0,
      ...init
    })
  )
}

void test('pausing with a key ends a board drag, so the held contact does not move the piece after resume [INP-5] [STA-5]', async (t) => {
  const page = createPage(t, { randomValue: 0 })
  await page.importPage()
  key(page, 'Enter')
  page.raf.flush()
  const board = page.elements.get('tetris') ?? assert.fail('missing board')
  const preview =
    page.elements.get('heldPreview') ?? assert.fail('missing preview')
  const saved = () => {
    const value = /** @type {unknown} */ (
      page.storage.get('tetris.savedGameSession')
    )
    return typeof value === 'string' ? value : undefined
  }

  const checkpoint = () => {
    key(page, 'KeyP')
    const result = saved()
    assert.ok(result)
    key(page, 'KeyP')
    return result
  }
  const columnIn = (/** @type {string} */ data) =>
    oracle(data).currentTetromino.position.column
  let current = checkpoint()
  const assertTap = (/** @type {() => void} */ resize) => {
    pointer(page, 'pointerdown')
    resize()
    pointer(page, 'pointerup')
    const next = checkpoint()
    assert.notEqual(next, current, 'a tap still rotates the piece')
    current = next
  }
  assertTap(() => {
    page.resize(board, 300, 600)
  }) // first size, no prior scale
  assertTap(() => {
    page.resize(board, 300, 600)
  }) // no size change
  assertTap(() => {
    page.resize(preview, 70, 70)
  }) // not the board
  for (const [width, height] of [
    [320, 600],
    [320, 640]
  ]) {
    pointer(page, 'pointerdown')
    page.resize(board, width, height)
    pointer(page, 'pointermove', { clientX: 110 })
    page.tick(500)
    pointer(page, 'pointerup')
    assert.equal(checkpoint(), current, 'resize cancels move, drop and tap')
  }
  page.resize(board, 300, 600)
  pointer(page, 'pointerdown')
  page.document.hidden = true
  page.document.visibilityState = 'hidden'
  page.fireDocument('visibilitychange')
  assert.equal(saved(), current)
  page.document.hidden = false
  page.document.visibilityState = 'visible'
  page.fireDocument('visibilitychange')
  key(page, 'KeyP')
  pointer(page, 'pointerup')
  assert.equal(checkpoint(), current, 'hiding the page ends a held contact')

  // Hold the contact down and drag two columns, then pause and resume with
  // the contact still held.
  pointer(page, 'pointerdown', { clientX: 150 })
  pointer(page, 'pointermove', { clientX: 180 })
  pointer(page, 'pointermove', { clientX: 210 })
  key(page, 'KeyP')
  const pausedSave = saved()
  assert.ok(pausedSave, 'pausing saves the game')
  assert.equal(columnIn(pausedSave), columnIn(current) + 2)
  key(page, 'KeyP')
  pointer(page, 'pointermove', { clientX: 270 })
  pointer(page, 'pointerup', { clientX: 270 })
  key(page, 'KeyP')
  assert.equal(
    saved(),
    pausedSave,
    'dragging on after resume leaves the piece where it was'
  )
})
