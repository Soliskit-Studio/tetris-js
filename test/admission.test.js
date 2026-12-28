import { test } from 'node:test'
import assert from 'node:assert/strict'

import { prepareDisplay, ownGamePage } from '../public/page/admission.js'

const settled = () => new Promise((resolve) => setImmediate(resolve))

/** A stand-in for the elements admission writes to. */
function element() {
  /** @type {(() => void)[]} */
  const clicks = []
  return {
    textContent: 'old',
    hidden: true,
    disabled: false,
    /** @param {string} type @param {() => void} listener */
    addEventListener(type, listener) {
      if (type === 'click') clicks.push(listener)
    },
    click() {
      for (const listener of clicks) listener()
    }
  }
}

/**
 * Puts a stand-in page in place for one test.
 * @param {import('node:test').TestContext} t
 * @param {(type: string, options: unknown) => unknown} [getContext]
 */
function standInPage(t, getContext = () => ({})) {
  const message = element()
  const detail = element()
  const retry = element()
  const elements = new Map([
    ['tabLockMessage', message],
    ['tabLockDetail', detail],
    ['tabLockRetry', retry]
  ])
  /** @type {Record<string, string>} */
  const dataset = {}
  /**
   * @typedef {object} Request
   * @property {string} name
   * @property {unknown} options
   * @property {(lock: object | null) => unknown} grant
   * @property {(error: Error) => void} refuse
   */
  /** @type {Request[]} */
  const requests = []
  let reloads = 0
  const locks = {
    /**
     * @param {string} name
     * @param {unknown} options
     * @param {(lock: object | null) => unknown} grant
     */
    request(name, options, grant) {
      return new Promise((_resolve, reject) => {
        requests.push({ name, options, grant, refuse: reject })
      })
    }
  }
  const stand = {
    document: {
      documentElement: { dataset },
      /** @param {string} id */
      getElementById: (id) => elements.get(id),
      querySelectorAll: () => [{ getContext }]
    },
    navigator: { locks },
    location: {
      reload() {
        reloads += 1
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
  const errors = t.mock.method(console, 'error', () => {})
  const logged = () => errors.mock.calls.map((call) => call.arguments)
  return {
    message,
    detail,
    retry,
    dataset,
    requests,
    logged,
    reloads: () => reloads
  }
}

void test('each canvas reserves a Display P3 context [DSP-6]', (t) => {
  /** @type {unknown[]} */
  const calls = []
  const page = standInPage(t, (type, options) => {
    calls.push([type, options])
    return {}
  })
  assert.equal(prepareDisplay(), true)
  assert.deepEqual(calls, [['2d', { colorSpace: 'display-p3' }]])
  assert.deepEqual(page.logged(), [])
})

void test('a display that cannot be prepared says so and offers a reload [DSP-6]', (t) => {
  const page = standInPage(t, () => null)
  assert.equal(prepareDisplay(), false)
  assert.equal(page.dataset.tabAdmission, 'error')
  assert.equal(
    page.message.textContent,
    'The game could not prepare its display.'
  )
  assert.equal(page.detail.textContent, 'Reload the page to try again.')
  assert.equal(page.retry.hidden, false)
  assert.equal(page.retry.disabled, false)
  assert.deepEqual(page.logged(), [['Tetris display setup failed.']])
  page.retry.click()
  assert.equal(page.reloads(), 1)
})

void test('one tab lock is asked for at a time, and admission ends the asking [APP-7]', async (t) => {
  const page = standInPage(t)
  const admitted = ownGamePage()
  page.retry.click()
  assert.equal(page.requests.length, 1)
  assert.equal(page.requests[0]?.name, 'tetris.game-page')
  assert.deepEqual(page.requests[0]?.options, { ifAvailable: true })
  assert.equal(page.dataset.tabAdmission, 'pending')
  assert.equal(page.message.textContent, 'Checking for another game tab...')
  assert.equal(page.detail.textContent, '')
  assert.equal(page.retry.disabled, true)

  // Another tab holds the lock
  void page.requests[0]?.grant(null)
  assert.equal(page.dataset.tabAdmission, 'blocked')
  assert.equal(page.message.textContent, 'Game already open in another tab.')
  assert.equal(page.retry.hidden, false)
  assert.equal(page.retry.disabled, false)

  // The request fails, and the old detail goes
  page.retry.click()
  page.detail.textContent = 'old'
  page.requests[1]?.refuse(new Error('refused'))
  await settled()
  assert.equal(page.dataset.tabAdmission, 'error')
  assert.equal(page.detail.textContent, '')
  assert.deepEqual(page.logged(), [['Tetris tab lock request failed.']])

  // Admitted: no more requests, and a late refusal changes nothing
  page.retry.click()
  void page.requests[2]?.grant({})
  await admitted
  assert.equal(page.retry.disabled, true)
  page.requests[2]?.refuse(new Error('late'))
  await settled()
  assert.equal(page.dataset.tabAdmission, 'pending')
  assert.equal(page.logged().length, 1)
  page.retry.click()
  assert.equal(page.requests.length, 3)
})

void test('each new check clears the last detail [APP-7]', (t) => {
  const page = standInPage(t)
  void ownGamePage()
  void page.requests[0]?.grant(null)
  page.retry.click()
  assert.equal(page.detail.textContent, '')
})
