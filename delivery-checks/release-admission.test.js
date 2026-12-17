import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { assertAdmittedRelease } from '../delivery-e2e/release-admission.js'

function simulatedPage(initial, next) {
  let reads = 0
  let disposed = false
  const dataset = { tabAdmission: initial.admission }
  const window = { __releaseTag: initial.tag }
  const context = vm.createContext({
    document: { documentElement: { dataset } },
    window
  })
  return {
    page: {
      async evaluate(fn) {
        reads++
        return vm.runInContext(`(${fn.toString()})()`, context)
      },
      async waitForFunction(fn, _arg, options) {
        assert.deepEqual(options, { timeout: 5000 })
        const check = () => vm.runInContext(`(${fn.toString()})()`, context)
        let result = check()
        if (!result && next) {
          await new Promise(setImmediate)
          dataset.tabAdmission = next.admission
          window.__releaseTag = next.tag
          result = check()
        }
        if (!result) throw new Error('admission wait timed out')
        return {
          jsonValue: () => result,
          dispose: () => {
            disposed = true
          }
        }
      }
    },
    reads: () => reads,
    disposed: () => disposed
  }
}

test('old immediate check fails while the same delayed admission passes the fixed check [APP-2] [SAF-2]', async () => {
  const state = simulatedPage(
    { admission: 'pending' },
    { admission: 'ready', tag: 'A' }
  )
  await assert.rejects(
    async () =>
      assert.equal(
        await state.page.evaluate(() => globalThis.window.__releaseTag),
        'A'
      ),
    assert.AssertionError
  )
  await assertAdmittedRelease(state.page, 'A')
  assert.equal(state.reads(), 2)
  assert.equal(state.disposed(), true)
})

for (const admission of ['blocked', 'error']) {
  test(`terminal ${admission} fails even when a marker is present [APP-2] [SAF-2]`, async () => {
    const state = simulatedPage(
      { admission: 'pending' },
      { admission, tag: 'A' }
    )
    await assert.rejects(
      assertAdmittedRelease(state.page, 'A'),
      new RegExp(`Game admission ended in ${admission}`)
    )
    assert.equal(state.reads(), 0)
    assert.equal(state.disposed(), true)
  })
}

test('admission timeout fails without reading the tag [APP-2] [SAF-2]', async () => {
  const state = simulatedPage({ admission: 'pending', tag: 'A' })
  await assert.rejects(
    assertAdmittedRelease(state.page, 'A'),
    /admission wait timed out/
  )
  assert.equal(state.reads(), 0)
})

for (const tag of [undefined, 'B']) {
  test(`ready with ${String(tag)} fails the exact tag assertion [APP-2] [SAF-2]`, async () => {
    const state = simulatedPage({ admission: 'ready', tag })
    await assert.rejects(
      assertAdmittedRelease(state.page, 'A'),
      assert.AssertionError
    )
    assert.equal(state.reads(), 1)
  })
}
