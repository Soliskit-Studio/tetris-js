import { test } from 'node:test'
import assert from 'node:assert/strict'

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

void test('pausing with a key ends a board drag, so the held contact does not move the piece after resume [INP-5]', async (t) => {
  const page = createPage(t, { randomValue: 0 })
  await page.importPage()
  for (const canvas of page.canvases) page.resize(canvas, 300, 600)
  key(page, 'Enter')
  page.raf.flush()
  const saved = () => {
    const value = /** @type {unknown} */ (
      page.storage.get('tetris.savedGameSession')
    )
    return typeof value === 'string' ? value : undefined
  }

  // Hold the contact down and drag two columns, then pause and resume with
  // the contact still held.
  pointer(page, 'pointerdown', { clientX: 150 })
  pointer(page, 'pointermove', { clientX: 210 })
  key(page, 'KeyP')
  const pausedSave = saved()
  assert.ok(pausedSave, 'pausing saves the game')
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
