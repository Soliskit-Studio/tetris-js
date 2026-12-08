import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createPage } from './pageHarness.js'

/** @typedef {import('./pageHarness.js').FakeElement} FakeElement */

void test('a canvas that returns no 2d context explains itself and offers reload [DSP-2]', async (t) => {
  const page = createPage(t, {
    displayReturnsNull: true,
    consoleThrows: true // a refused report must not start an unprepared game
  })
  const el = (/** @type {string} */ id) =>
    /** @type {FakeElement} */ (page.elements.get(id))
  // The module waits forever behind the failed display; never await it.
  void page.importPage()
  for (let round = 0; round < 50; round += 1) {
    if (page.document.documentElement.dataset.tabAdmission === 'error') break
    await Promise.resolve()
  }
  assert.equal(page.document.documentElement.dataset.tabAdmission, 'error')
  assert.equal(
    el('tabLockMessage').textContent,
    'The game could not prepare its display.'
  )
  assert.equal(el('tabLockDetail').textContent, 'Reload the page to try again.')
  const retry = el('tabLockRetry')
  assert.equal(retry.textContent, 'Reload')
  assert.equal(retry.hidden, false)
  assert.equal(retry.disabled, false)
  retry.click()
  assert.equal(page.location.reloaded, true)
})
