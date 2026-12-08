import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createPage } from './pageHarness.js'

/** @typedef {import('./pageHarness.js').FakeElement} FakeElement */

void test('a gamepad that fails every frame is reported once per streak [SAF-5]', async (t) => {
  const page = createPage(t, { randomValue: 0 })
  await page.importPage()
  const notice = /** @type {FakeElement} */ (page.elements.get('problemNotice'))
  let writes = 0
  let text = ''
  Object.defineProperty(notice, 'textContent', {
    get: () => text,
    /** @param {string} value */
    set: (value) => {
      writes += 1
      text = value
    }
  })
  const navigatorWithPad = /** @type {Record<string, unknown>} */ (
    /** @type {unknown} */ (globalThis.navigator)
  )
  const pad = {
    connected: true,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
    axes: [0, 0]
  }
  navigatorWithPad.getGamepads = () => {
    throw new Error('gamepad failure')
  }
  page.fireWindow('gamepadconnected')
  for (let frame = 0; frame < 60; frame += 1) page.raf.flush()
  assert.equal(writes, 1, 'the notice is written once')
  assert.equal(notice.textContent, 'Controller input had a problem.')
  assert.equal(
    page.consoleErrors.filter((line) => line.includes('Tetris gamepad error'))
      .length,
    1,
    'the console is told once'
  )

  // A poll that works ends the streak; the next failure is reported again,
  // but the notice already names the problem.
  navigatorWithPad.getGamepads = () => [pad]
  page.raf.flush()
  navigatorWithPad.getGamepads = () => {
    throw new Error('gamepad failure again')
  }
  for (let frame = 0; frame < 60; frame += 1) page.raf.flush()
  assert.equal(writes, 1, 'the notice is not written again')
  assert.equal(
    page.consoleErrors.filter((line) => line.includes('Tetris gamepad error'))
      .length,
    2
  )
})
