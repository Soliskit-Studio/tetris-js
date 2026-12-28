import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createWakeLock } from '../public/page/wakeLock.js'

const settled = () => new Promise((resolve) => setImmediate(resolve))

/** A stand-in lock that records its release and tells its listeners. */
function sentinel() {
  /** @type {(() => void)[]} */
  const listeners = []
  const lock = {
    released: 0,
    /** @param {string} type @param {() => void} listener */
    addEventListener(type, listener) {
      if (type === 'release') listeners.push(listener)
    },
    release() {
      lock.released += 1
      for (const listener of listeners) listener()
      return Promise.resolve()
    }
  }
  return lock
}

/**
 * Puts a stand-in navigator in place for one test and records each request.
 * @param {import('node:test').TestContext} t
 * @param {boolean} [supported]
 */
function standInNavigator(t, supported = true) {
  /** @type {string[]} */
  const requests = []
  /** @type {ReturnType<typeof sentinel>[]} */
  const locks = []
  const wakeLock = {
    /** @param {string} type */
    request(type) {
      requests.push(type)
      const lock = sentinel()
      locks.push(lock)
      return Promise.resolve(lock)
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  assert.ok(original)
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: supported ? { wakeLock } : {}
  })
  t.after(() => {
    Object.defineProperty(globalThis, 'navigator', original)
  })
  return { requests, locks }
}

void test('playing asks for one screen lock, and stopping lets it go [DSP-7]', async (t) => {
  const { requests, locks } = standInNavigator(t)
  const { setWakeLock } = createWakeLock()
  setWakeLock(true)
  setWakeLock(true)
  await settled()
  assert.deepEqual(requests, ['screen'])
  setWakeLock(false)
  await settled()
  assert.equal(locks[0]?.released, 1)
  // Letting it go on purpose does not ask again
  assert.deepEqual(requests, ['screen'])
})

void test('a lock the system takes back during play is asked for again [DSP-7]', async (t) => {
  const { requests, locks } = standInNavigator(t)
  const { setWakeLock } = createWakeLock()
  setWakeLock(true)
  await settled()
  void locks[0]?.release()
  await settled()
  assert.deepEqual(requests, ['screen', 'screen'])
  // A late release from the old lock changes nothing
  void locks[0]?.release()
  await settled()
  assert.deepEqual(requests, ['screen', 'screen'])
})

void test('without wake lock support the game carries on [DSP-7]', (t) => {
  standInNavigator(t, false)
  const { setWakeLock } = createWakeLock()
  assert.doesNotThrow(() => {
    setWakeLock(true)
    setWakeLock(false)
  })
})
