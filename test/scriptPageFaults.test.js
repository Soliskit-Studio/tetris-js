import { test } from 'node:test'
import assert from 'node:assert/strict'

import { GameManager, GAME_STORAGE_KEYS } from '../public/game/gameManager.js'
import { GameState, PlayerAction } from '../public/game/gameState.js'
import { InputController } from '../public/game/inputController.js'
import { createPage, FakePointerEvent, fire, pageEvent } from './pageHarness.js'

const savedKeys = Object.values(GAME_STORAGE_KEYS)

/** @typedef {import('./pageHarness.js').Page} Page */
/** @typedef {import('./pageHarness.js').FakeElement} FakeElement */

/** Flush promise microtasks. */
async function flushMicro() {
  for (let round = 0; round < 10; round += 1) await Promise.resolve()
}

/**
 * @param {Page} page
 * @param {string} code
 */
function key(page, code) {
  page.fireWindow('keydown', {
    code,
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false
  })
  page.fireWindow('keyup', {
    code,
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false
  })
}

void test('faults, refused drawings and refused wake locks never stop the page [DSP-3] [DSP-6] [DSP-7] [DSP-8] [SAF-2] [SAF-5] [DSP-5] [STA-5] [INP-3] [INP-6] [STA-1] [STA-2] [APP-2]', async (t) => {
  // Capture the page's engine through its public surface, the same way the
  // end-to-end witnesses reach it: no test hook ships to players.
  const page = createPage(t, {
    randomValue: 0,
    p3: false, // an sRGB screen keeps the piece colors as they are
    serviceWorker: false // a browser without service workers still plays
  })
  // Another tab's saved session waits in storage before the page opens.
  const seeding = new GameManager({ storage: page.localStorage })
  seeding.handleAction(PlayerAction.newGame)
  seeding.handleAction(PlayerAction.drop)
  seeding.togglePause()
  const storedSession = /** @type {unknown} */ (
    page.storage.get('tetris.savedGameSession')
  )
  assert.equal(typeof storedSession, 'string')
  const handleActionSpy = t.mock.method(GameManager.prototype, 'handleAction')
  const releaseInputs = t.mock.method(
    InputController.prototype,
    'releaseForPause'
  )
  await page.importPage()
  assert.equal(
    page.raf.pending(),
    2,
    'poll and page draw both queue their first frame'
  )
  const el = (/** @type {string} */ id) =>
    /** @type {FakeElement} */ (page.elements.get(id))
  const board = el('tetris')
  const context = page.contexts.get(board)
  assert.ok(context)

  // No service worker: nothing registered, game still ready.
  assert.deepEqual(page.serviceWorkerRegistrations, [])
  assert.equal(page.document.documentElement.dataset.tabAdmission, 'ready')
  for (const canvas of page.canvases) page.resize(canvas, 300, 600)

  // The saved session offers Continue on the fresh page.
  assert.equal(el('continueGameButton').hidden, false)
  assert.equal(el('keyHint').textContent, 'Return: New Game    C: Continue')

  // Another tab can clear and restore the save while the page stays open.
  page.storage.delete('tetris.savedGameSession')
  page.fireWindow('storage', { key: null })
  page.raf.flush()
  assert.equal(el('continueGameButton').hidden, true)
  page.storage.set('tetris.savedGameSession', storedSession)
  page.fireWindow('storage', { key: 'tetris.savedGameSession' })
  page.raf.flush()
  assert.equal(el('continueGameButton').hidden, false)

  // Continue brings the saved game back, paused.
  el('continueGameButton').click()
  page.raf.flush()
  assert.equal(el('menuControls').hidden, false)
  assert.equal(el('playPauseButton').hidden, false)

  // On this sRGB screen the pieces keep their hex colors.
  key(page, 'KeyP') // resume
  page.raf.flush()
  assert.match(context.fillStyle, /^#[0-9A-F]{6}$/i)

  assert.equal(
    releaseInputs.mock.callCount(),
    0,
    'playing does not release held inputs'
  )

  // End the game so Continue can be attempted again below.
  for (let drop = 0; drop < 400 && !el('playPauseButton').hidden; drop += 1) {
    key(page, 'Space')
    page.raf.flush()
  }
  assert.equal(el('playPauseButton').hidden, true)
  assert.equal(
    releaseInputs.mock.callCount(),
    1,
    'game over releases held inputs'
  )

  // Hiding while game over cancels a retry and a held board contact without
  // sending a pause action. Simulate becoming visible without the matching
  // event so the old retry could fire if it hadn't been canceled.
  page.raf.fails = true
  page.fireWindow('storage', { key: null })
  const reports = page.consoleErrors.length
  const actions = handleActionSpy.mock.callCount()
  fire(
    board,
    new FakePointerEvent('pointerdown', {
      pointerId: 1,
      button: 0,
      clientX: 50,
      clientY: 50
    })
  )
  page.document.visibilityState = 'hidden'
  page.fireDocument('visibilitychange')
  assert.equal(handleActionSpy.mock.callCount(), actions)
  page.document.visibilityState = 'visible'
  page.tick(500)
  assert.equal(page.consoleErrors.length, reports)
  assert.equal(handleActionSpy.mock.callCount(), actions)
  page.raf.fails = false

  // An operation that fails inside the engine's own guard stops the game
  // safely, and the page explains, even when both reports are refused.
  const firstCall = handleActionSpy.mock.calls[0]
  assert.ok(firstCall)
  const manager = /** @type {GameManager} */ (firstCall.this)
  assert.ok(manager instanceof GameManager)
  page.raf.fails = true
  page.consoleThrows.value = true
  // A refused visibility check fails the refused draw request as well.
  const documentRecord = /** @type {Record<string, unknown>} */ (
    /** @type {unknown} */ (page.document)
  )
  const visibility = Object.getOwnPropertyDescriptor(
    page.document,
    'visibilityState'
  )
  let visibilityRefused = true
  Object.defineProperty(page.document, 'visibilityState', {
    configurable: true,
    get() {
      if (visibilityRefused) {
        visibilityRefused = false
        throw new Error('visibility check refused')
      }
      return 'visible'
    }
  })
  manager.guard(() => {
    throw new Error('injected engine failure')
  })
  if (visibility)
    Object.defineProperty(page.document, 'visibilityState', visibility)
  else delete documentRecord.visibilityState
  page.raf.fails = false
  page.consoleThrows.value = false
  page.tick(100) // the refused draw retries once
  page.raf.flush()
  assert.equal(
    el('gameOverMessage').textContent,
    'The game stopped because of an internal error.'
  )
  assert.equal(el('gameOverMessage').classList.contains('engine-fault'), true)
  // A fault without an error reports its reason alone.
  assert.ok(
    page.consoleErrors.includes(
      'Tetris stopped safely: unexpected error Error: injected engine failure'
    )
  )
  manager.failSafe('bare witness')
  assert.ok(page.consoleErrors.includes('Tetris stopped safely: bare witness '))
  page.raf.flush()

  // The hold button ignores the hold keys outside of play.
  const held = el('heldPreview')
  const heldKey = (/** @type {string} */ value, modifiers = {}) => {
    let stopped = false
    const event = pageEvent('keydown', {
      key: value,
      stopPropagation() {
        stopped = true
      },
      ...modifiers
    })
    const before = handleActionSpy.mock.callCount()
    fire(held, event)
    return {
      prevented: event.prevented,
      stopped,
      actions: handleActionSpy.mock.calls
        .slice(before)
        .map((call) => call.arguments[0])
    }
  }
  const ignored = { prevented: false, stopped: false, actions: [] }
  const heldOnce = {
    prevented: true,
    stopped: true,
    actions: [PlayerAction.hold]
  }
  assert.deepEqual(heldKey('Enter'), ignored)

  // A fresh game clears the fault notice.
  el('newGameButton').click()
  page.raf.flush()
  assert.equal(el('gameOverMessage').hidden, true)

  assert.deepEqual(heldKey('x'), ignored)
  for (const modifier of ['metaKey', 'ctrlKey', 'altKey']) {
    assert.deepEqual(heldKey('Enter', { [modifier]: true }), ignored)
  }
  assert.deepEqual(heldKey('Enter'), heldOnce)
  assert.deepEqual(heldKey(' '), heldOnce)
  const beforeHoldClick = handleActionSpy.mock.callCount()
  held.click()
  assert.deepEqual(
    handleActionSpy.mock.calls
      .slice(beforeHoldClick)
      .map((call) => call.arguments[0]),
    [PlayerAction.hold]
  )

  // A drawing error is reported once per streak and the next frames retry.
  let failures = 0
  const realRoundRect = /** @type {(...args: unknown[]) => void} */ (
    context.roundRect
  )
  context.roundRect = (/** @type {unknown[]} */ ...args) => {
    if (failures > 0) {
      failures -= 1
      throw new Error('context lost')
    }
    realRoundRect(...args)
  }
  failures = 1
  key(page, 'KeyD')
  page.raf.flush() // the failing frame reports and asks again
  page.raf.flush() // the retry draws
  failures = 2
  key(page, 'KeyA')
  page.raf.flush() // first error of the streak reports
  page.raf.flush() // second error of the streak stays quiet
  const drawingErrors = page.consoleErrors.filter((line) =>
    line.includes('Tetris drawing error')
  ).length
  assert.equal(drawingErrors, 2)
  // The player is shown a small notice, once, and play is not interrupted.
  assert.equal(el('problemNotice').hidden, false)
  assert.equal(el('problemNotice').textContent, 'Drawing had a problem.')
  context.roundRect = realRoundRect
  const pad = t.mock.method(navigator, 'getGamepads', () => {
    throw new Error('poll refused')
  })
  page.fireWindow('gamepadconnected')
  page.raf.flush()
  assert.equal(
    el('problemNotice').textContent,
    'Drawing had a problem. Controller input had a problem.'
  )
  // Replace the notice with a sentinel. A later streak of the same kind
  // may log again, but does not rewrite the player's notice.
  const text = el('problemNotice').textContent
  el('problemNotice').textContent = 'unchanged'
  pad.mock.mockImplementationOnce(() => [])
  page.raf.flush()
  page.fireWindow('gamepadconnected')
  page.raf.flush()
  assert.equal(el('problemNotice').textContent, 'unchanged')
  el('problemNotice').textContent = text
  pad.mock.restore()
  key(page, 'KeyD')
  page.raf.flush()

  // A refused frame schedules one retry while visible, then gives up.
  page.raf.fails = true
  page.consoleThrows.value = true // refused reports must not lose the redraw
  page.fireWindow('storage', { key: savedKeys[0] })
  page.tick(100) // the retry asks once more and is refused again
  // A retry refused while hidden is not scheduled, and a hidden retry that
  // was already scheduled does not ask.
  page.fireWindow('storage', { key: savedKeys[0] }) // schedules a retry
  page.fireWindow('storage', { key: savedKeys[0] }) // replaces it
  page.document.visibilityState = 'hidden'
  page.tick(100) // the hidden retry does not ask
  page.fireWindow('storage', { key: savedKeys[0] }) // hidden: no retry at all
  page.document.visibilityState = 'visible'
  page.raf.fails = false
  page.consoleThrows.value = false
  page.fireWindow('storage', { key: savedKeys[0] })
  page.raf.flush()

  // Wake lock answers that arrive after play paused are let go at once.
  key(page, 'KeyP') // pause
  page.raf.flush() // play no longer wants a lock
  while (page.pendingWakeLockRequests.length > 0) {
    // Every answer still waiting from earlier play arrives too late.
    const waiting = page.pendingWakeLockRequests.shift()
    if (waiting) waiting()
  }
  await flushMicro()
  assert.equal(
    page.sentinels.every((sentinel) => sentinel.released),
    true
  )
  key(page, 'KeyP') // resume: one request pending
  page.raf.flush()
  key(page, 'KeyP') // pause again before the system answers
  page.raf.flush()
  const lateIndex = page.sentinels.length - 1
  const lateAnswer = page.pendingWakeLockRequests.shift()
  if (lateAnswer) lateAnswer()
  await flushMicro()
  assert.equal(page.sentinels[lateIndex].released, true)

  // When the newer answer arrives first, the older one is let go.
  key(page, 'KeyP') // resume: request one
  page.raf.flush()
  key(page, 'KeyP') // pause
  page.raf.flush()
  key(page, 'KeyP') // resume: request two
  page.raf.flush()
  const olderIndex = page.sentinels.length - 2
  const newerIndex = page.sentinels.length - 1
  const newerAnswer = page.pendingWakeLockRequests.splice(1, 1)[0]
  newerAnswer() // the newer answer arrives first and is kept
  await flushMicro()
  assert.equal(page.sentinels[newerIndex].released, false)
  const olderAnswer = page.pendingWakeLockRequests.shift()
  if (olderAnswer) olderAnswer() // the older answer arrives
  await flushMicro()
  assert.equal(page.sentinels[olderIndex].released, true)

  // A refused wake lock never interrupts play.
  page.wakeLockMode.value = 'refused'
  key(page, 'KeyP') // pause
  page.raf.flush()
  key(page, 'KeyP') // resume asks and is refused
  page.raf.flush()
  await flushMicro()

  // A browser without wake locks plays on.
  const navigatorGlobal = /** @type {Record<string, unknown>} */ (
    /** @type {unknown} */ (globalThis.navigator)
  )
  delete navigatorGlobal.wakeLock
  key(page, 'KeyP') // pause
  page.raf.flush()
  key(page, 'KeyP') // resume
  page.raf.flush()
  assert.equal(el('gameOverMessage').hidden, true)

  // A clear-all storage event has no key and still counts as a change.
  page.fireWindow('storage', { key: null })
  page.raf.flush()
  // The pause button releases held input only when pausing.
  const beforeButton = releaseInputs.mock.callCount()
  el('playPauseButton').click()
  page.raf.flush()
  assert.equal(el('menuControls').hidden, false)
  assert.equal(releaseInputs.mock.callCount(), beforeButton + 1)
  el('playPauseButton').click()
  page.raf.flush()
  assert.equal(releaseInputs.mock.callCount(), beforeButton + 1)
  assert.equal(manager.state, GameState.playing)
  // A lifted finger ends the drag, even when no drag was under way.
  page.fireWindow('pointerup', { pointerId: 99 })
  page.fireWindow('pointercancel', { pointerId: 99 })
  page.raf.flush()
  // A held key repeats without repeating the action.
  page.fireWindow('keydown', {
    code: 'KeyD',
    repeat: true,
    metaKey: false,
    ctrlKey: false,
    altKey: false
  })
  page.raf.flush()
  // A resize that changes only the height still resizes the canvas.
  page.resize(board, 300, 700)
  page.raf.flush()
  assert.equal(el('gameOverMessage').hidden, true)
})
