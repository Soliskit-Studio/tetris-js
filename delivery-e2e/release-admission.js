import assert from 'node:assert/strict'

// A page can finish loading while game bootstrap still awaits the tab lock.
// Observe admission independently of the release marker, then read it once.
export async function assertAdmittedRelease(page, expected) {
  const result = await page.waitForFunction(
    () => {
      const state = document.documentElement.dataset.tabAdmission
      return state === 'ready' || state === 'blocked' || state === 'error'
        ? state
        : false
    },
    undefined,
    { timeout: 5000 }
  )
  let admission
  try {
    admission = await result.jsonValue()
  } finally {
    await result.dispose()
  }
  assert.equal(admission, 'ready', `Game admission ended in ${admission}`)
  assert.equal(await page.evaluate(() => window.__releaseTag), expected)
}
