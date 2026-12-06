import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createPage } from './pageHarness.js'

/** @typedef {import('./pageHarness.js').Page} Page */
/** @typedef {import('./pageHarness.js').FakeElement} FakeElement */

/**
 * Flush microtasks until the admission state matches, or give up bounded.
 * @param {Page} page
 * @param {string} state
 */
async function untilAdmission(page, state) {
  for (let round = 0; round < 50; round += 1) {
    if (page.document.documentElement.dataset.tabAdmission === state) return
    await Promise.resolve()
  }
  throw new Error(`admission never became ${state}`)
}

void test('tab lock refusal, failure and retry lead to admission [APP-7]', async (t) => {
  const page = createPage(t, {
    consoleThrows: true, // refused reports must not change admission
    serviceWorker: 'refused', // a refused offline cache never stops the game
    locks: [
      { mode: 'reject' }, // the lock request itself fails
      { mode: 'throw' }, // asking throws before a request exists
      { mode: 'defer' }, // a slow request holds admission pending
      { mode: 'admitThenReject' } // a late refusal after admission is ignored
    ]
  })
  const importing = page.importPage()
  const el = (/** @type {string} */ id) =>
    /** @type {FakeElement} */ (page.elements.get(id))
  const retry = el('tabLockRetry')

  // The refused request shows the failure and offers a retry.
  await untilAdmission(page, 'error')
  assert.equal(
    el('tabLockMessage').textContent,
    'The game could not get its tab lock. Try again.'
  )
  assert.equal(retry.hidden, false)
  assert.equal(retry.disabled, false)

  // A throwing request fails the same way.
  retry.click()
  await untilAdmission(page, 'error')
  assert.equal(retry.disabled, false)

  // A slow request holds admission; another click while pending is ignored.
  retry.click()
  await untilAdmission(page, 'pending')
  assert.equal(retry.disabled, true)
  retry.click()
  assert.equal(page.document.documentElement.dataset.tabAdmission, 'pending')
  page.grantDeferredLocks()
  await untilAdmission(page, 'blocked')
  assert.equal(
    el('tabLockMessage').textContent,
    'Game already open in another tab.'
  )
  assert.equal(
    el('tabLockDetail').textContent,
    'Close the other game tab, then try again.'
  )

  // The retry admits; a late refusal after admission changes nothing.
  retry.click()
  await importing
  assert.equal(page.document.documentElement.dataset.tabAdmission, 'ready')
  assert.equal(page.mainElement.hidden, false)
})
