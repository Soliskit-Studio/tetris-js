import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createPage, fire, pageEvent, FakePointerEvent } from './pageHarness.js'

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
 * @param {string} code
 */
function keyUp(page, code) {
  page.fireWindow('keyup', {
    code,
    repeat: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false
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

void test('the page admits, sizes, plays, pauses, confirms and ends [APP-7] [DSP-2] [DSP-3] [DSP-4] [DSP-5] [DSP-6] [DSP-8] [INP-5] [INP-6] [INP-7] [STA-5]', async (t) => {
  const page = createPage(t, { randomValue: 0 })
  const contextRequests = page.canvases.map((canvas) =>
    t.mock.method(canvas, 'getContext')
  )
  page.viewport.scale = 2
  await page.importPage()
  assert.equal(page.document.documentElement.classList.contains('zoomed'), true)
  for (const request of contextRequests) {
    assert.ok(request.mock.calls.length > 0)
    for (const call of request.mock.calls) {
      assert.deepEqual(call.arguments, ['2d', { colorSpace: 'display-p3' }])
    }
  }
  const el = (/** @type {string} */ id) =>
    /** @type {FakeElement} */ (page.elements.get(id))
  const board = el('tetris')
  const transform = t.mock.method(
    page.contexts.get(board) ?? assert.fail('board context'),
    'setTransform'
  )
  const contextCalls = (/** @type {FakeElement} */ target) => {
    const found = page.contexts.get(target)
    assert.ok(found)
    return /** @type {Record<string, boolean>} */ (found.calls)
  }

  // Admission completed and the controls are exposed.
  assert.equal(page.document.documentElement.dataset.tabAdmission, 'ready')
  assert.equal(page.mainElement.hidden, false)
  assert.equal(page.mainElement.inert, false)
  assert.equal(el('tabLockStatus').hidden, true)
  assert.deepEqual(page.serviceWorkerRegistrations, ['sw.js'])

  // Bootstrap sync: no game played yet, so New Game is the only hint.
  assert.equal(el('keyHint').textContent, 'Return: New Game')
  assert.equal(el('gameOverMessage').hidden, true)
  assert.equal(el('menuControls').hidden, false)
  assert.equal(el('continueGameButton').hidden, true)
  assert.equal(el('playPauseButton').hidden, true)

  // Nothing is sized, so a frame draws nothing yet.
  page.raf.flush()

  // Size every canvas; the resize observer redraws in the same frame.
  for (const canvas of page.canvases) page.resize(canvas, 300, 600)
  assert.equal(board.width, 600) // devicePixelRatio 2
  assert.equal(board.height, 1200)
  assert.deepEqual(transform.mock.calls[0]?.arguments, [2, 0, 0, 2, 0, 0])
  assert.ok(contextCalls(board).clearRect)
  for (const id of ['heldPreview', 'next0', 'next1', 'next2']) {
    assert.ok(page.observed.has(el(id)))
    assert.ok(contextCalls(el(id)).clearRect)
  }

  // Start a game. The falling piece, ghost and previews draw in Display P3.
  key(page, 'Enter')
  page.raf.flush()
  const boardCalls = contextCalls(board)
  assert.ok(boardCalls.roundRect)
  assert.ok(boardCalls.stroke) // ghost blocks
  const boardContext = page.contexts.get(board)
  assert.ok(boardContext)
  const p3Fill = boardContext.fillStyle
  assert.match(p3Fill, /^color\(display-p3 /)

  // Drive the piece with keys: move, rotate both ways, hold, soft drop.
  key(page, 'KeyA')
  keyUp(page, 'KeyA')
  key(page, 'KeyD')
  keyUp(page, 'KeyD')
  key(page, 'KeyW')
  key(page, 'KeyZ')
  key(page, 'KeyS')
  keyUp(page, 'KeyS')
  key(page, 'KeyH')
  page.raf.flush()

  // Hard drop locks a piece; the locked cell draws on the next frame.
  key(page, 'Space')
  page.raf.flush()

  // The hold box is a button: keyboard holds, modifiers leave it alone.
  const held = el('heldPreview')
  fire(held, pageEvent('mousedown'))
  fire(held, pageEvent('keydown', { key: 'x' })) // not Enter or Space
  fire(held, pageEvent('keydown', { key: 'Enter', metaKey: true })) // browser shortcut
  fire(held, pageEvent('keydown', { key: 'Enter' }))
  fire(held, pageEvent('keydown', { key: ' ' }))
  page.raf.flush()

  // Touch tap on the hold box holds; its compatibility click is ignored.
  fire(
    held,
    new FakePointerEvent('pointerdown', {
      pointerId: 7,
      pointerType: 'touch',
      clientX: 10,
      clientY: 10
    })
  )
  fire(
    held,
    new FakePointerEvent('pointerdown', {
      pointerId: 8,
      pointerType: 'touch',
      clientX: 10,
      clientY: 10
    })
  ) // second finger ignored
  page.fireWindow('pointerup', { pointerId: 7, clientX: 10, clientY: 10 })
  fire(
    held,
    new FakePointerEvent('click', { pointerId: 7, pointerType: 'touch' })
  ) // suppressed
  held.click() // a plain click still activates
  // A drag past the wobble allowance is not a tap.
  fire(
    held,
    new FakePointerEvent('pointerdown', {
      pointerId: 9,
      pointerType: 'touch',
      clientX: 10,
      clientY: 10
    })
  )
  page.fireWindow('pointermove', { pointerId: 9, clientX: 40, clientY: 10 })
  page.fireWindow('pointerup', { pointerId: 9, clientX: 40, clientY: 10 })
  // A tap outside the box does nothing, and a cancelled touch is forgotten.
  fire(
    held,
    new FakePointerEvent('pointerdown', {
      pointerId: 10,
      pointerType: 'touch',
      clientX: 10,
      clientY: 10
    })
  )
  page.fireWindow('pointerup', { pointerId: 10, clientX: 500, clientY: 500 })
  fire(
    held,
    new FakePointerEvent('pointerdown', {
      pointerId: 11,
      pointerType: 'touch',
      clientX: 10,
      clientY: 10
    })
  )
  page.fireWindow('pointercancel', { pointerId: 11 })
  page.fireWindow('pointerup', { pointerId: 11, clientX: 10, clientY: 10 })
  page.raf.flush()

  // Pause with P: the pause controls, hint and wake lock release show.
  key(page, 'KeyP')
  page.raf.flush()
  assert.equal(el('menuControls').hidden, false)
  assert.equal(el('keyHint').textContent, 'Return: New Game    P: Resume')
  assert.equal(el('playPauseButton').getAttribute('aria-label'), 'Resume')
  assert.equal(el('announcer').textContent, 'Paused')
  assert.equal(page.sentinels.length > 0, true)

  // New Game while paused asks first; the question owns the keys.
  key(page, 'Enter')
  page.raf.flush()
  assert.equal(el('newGameDialog').open, true)
  key(page, 'Enter', { repeat: true }) // the held Enter must not answer
  key(page, 'ArrowLeft') // moves the selection to Cancel
  key(page, 'ArrowRight') // and back
  key(page, 'Escape') // answers no
  page.raf.flush()
  assert.equal(el('newGameDialog').open, false)

  // The dialog's own cancel paths answer no too.
  key(page, 'Enter') // ask again
  page.raf.flush()
  assert.equal(el('newGameDialog').open, true)
  el('newGameButton').click() // ignored while the question is open
  fire(
    el('newGameDialog'),
    pageEvent('click', { target: el('cancelNewGameButton') })
  )
  page.raf.flush()
  assert.equal(el('newGameDialog').open, true)
  fire(el('newGameDialog'), pageEvent('click', { target: el('newGameDialog') }))
  page.raf.flush()
  assert.equal(el('newGameDialog').open, false)
  key(page, 'Enter')
  page.raf.flush()
  const cancel = pageEvent('cancel')
  fire(el('newGameDialog'), cancel)
  assert.equal(cancel.prevented, true)
  page.raf.flush()
  assert.equal(el('newGameDialog').open, false)

  // Dialog padding presses keep their defaults off the buttons.
  fire(
    el('newGameDialog'),
    new FakePointerEvent('pointerdown', { isPrimary: false, button: 0 })
  )
  fire(
    el('newGameDialog'),
    new FakePointerEvent('pointerdown', { isPrimary: true, button: 2 })
  )
  const padding = new FakePointerEvent('pointerdown', {
    isPrimary: true,
    button: 0,
    target: {
      closest: (/** @type {string} */ selector) =>
        selector === '.dialog-content' ? {} : null
    }
  })
  fire(el('newGameDialog'), padding)
  assert.equal(padding.prevented, true)
  const onButton = new FakePointerEvent('pointerdown', {
    isPrimary: true,
    button: 0,
    target: {
      closest: (/** @type {string} */ selector) =>
        selector === '.dialog-content' || selector === 'button' ? {} : null
    }
  })
  fire(el('newGameDialog'), onButton)
  assert.equal(onButton.prevented, false)

  // Confirm New Game through the question buttons, and answer through
  // Cancel and the New Game button too.
  key(page, 'Enter')
  page.raf.flush()
  assert.equal(el('newGameDialog').open, true)
  el('cancelNewGameButton').click()
  page.raf.flush()
  assert.equal(el('newGameDialog').open, false)
  key(page, 'Enter')
  page.raf.flush()
  assert.equal(el('newGameDialog').open, true)
  el('confirmNewGameButton').click()
  page.raf.flush()
  assert.equal(el('newGameDialog').open, false)

  // A gamepad moves between the question's buttons and presses one.
  const pad = {
    connected: true,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
    axes: [0, 0]
  }
  const navigatorWithPad = /** @type {Record<string, unknown>} */ (
    /** @type {unknown} */ (globalThis.navigator)
  )
  navigatorWithPad.getGamepads = () => [pad]
  page.fireWindow('gamepadconnected')
  page.raf.flush()
  key(page, 'KeyP') // pause, so New Game asks
  key(page, 'Enter')
  page.raf.flush()
  assert.equal(el('newGameDialog').open, true)
  page.document.activeElement = null
  const reportsBeforeQuestion = page.consoleErrors.length
  pad.buttons[0].pressed = true // with no focus, A does nothing
  page.raf.flush()
  assert.ok(el('newGameDialog').open)
  pad.buttons[0].pressed = false
  pad.buttons[15].pressed = true // right from no selection starts at Cancel
  page.raf.flush()
  assert.equal(page.document.activeElement, el('cancelNewGameButton'))
  pad.buttons[15].pressed = false
  page.raf.flush()
  pad.buttons[15].pressed = true // right: selects Confirm
  page.raf.flush()
  assert.equal(page.document.activeElement, el('confirmNewGameButton'))
  pad.buttons[15].pressed = false
  page.raf.flush()
  pad.buttons[15].pressed = true // keep focus at the far end
  page.raf.flush()
  assert.equal(page.document.activeElement, el('confirmNewGameButton'))
  pad.buttons[15].pressed = false
  pad.buttons[0].pressed = true // A presses the selection
  page.raf.flush()
  pad.buttons[0].pressed = false
  page.raf.flush()
  assert.equal(el('newGameDialog').open, false)
  assert.equal(page.consoleErrors.length, reportsBeforeQuestion)

  // A hard drop from the gamepad is felt, and one from the keyboard is not.
  /** @type {unknown[][]} */
  const rumbles = []
  Object.assign(pad, {
    vibrationActuator: {
      /** @param {unknown[]} effect */
      playEffect(...effect) {
        rumbles.push(effect)
        return Promise.resolve('complete')
      }
    }
  })
  pad.buttons[0].pressed = true
  page.raf.flush()
  pad.buttons[0].pressed = false
  page.raf.flush()
  key(page, 'Space')
  keyUp(page, 'Space')
  assert.deepEqual(rumbles, [
    ['dual-rumble', { duration: 90, strongMagnitude: 0.5, weakMagnitude: 0.5 }]
  ])

  // A piece the gamepad rotates is felt when the keyboard drops it, unless a
  // pause or a Hold came in between.
  const rotateWithPad = () => {
    pad.buttons[1].pressed = true
    page.raf.flush()
    pad.buttons[1].pressed = false
    page.raf.flush()
  }
  const tapKey = (/** @type {string} */ code) => {
    key(page, code)
    keyUp(page, code)
  }
  rotateWithPad()
  tapKey('KeyP')
  tapKey('KeyP')
  tapKey('Space')
  assert.equal(rumbles.length, 1, 'paused')
  rotateWithPad()
  tapKey('KeyH')
  tapKey('Space')
  assert.equal(rumbles.length, 1, 'held')
  rotateWithPad()
  tapKey('Space')
  assert.equal(rumbles.length, 2, 'played with the gamepad')

  // The New Game button starts a game outside the question too.
  el('newGameButton').click()
  page.raf.flush()

  // The confirmed New Game is playing; the pause button tap pauses it.
  const playPause = el('playPauseButton')
  fire(
    playPause,
    new FakePointerEvent('pointerdown', {
      pointerId: 20,
      pointerType: 'touch',
      clientX: 10,
      clientY: 10
    })
  )
  page.fireWindow('pointerup', { pointerId: 20, clientX: 10, clientY: 10 })
  page.raf.flush()
  assert.equal(el('playPauseButton').getAttribute('aria-label'), 'Resume')
  playPause.click() // a plain click resumes
  page.raf.flush()
  assert.equal(el('playPauseButton').getAttribute('aria-label'), 'Pause')

  // Neither control takes focus from a click, so Enter keeps its game action.
  for (const control of [held, playPause]) {
    const press = pageEvent('mousedown')
    fire(control, press)
    assert.equal(press.prevented, true, control.id)
  }

  // Board gestures: a tap rotates.
  pointer(page, 'pointerdown')
  pointer(page, 'pointerup')
  page.raf.flush()

  // A sideways drag moves whole cells; pushing a wall banks no moves.
  pointer(page, 'pointerdown', { pointerId: 2 })
  pointer(page, 'pointermove', { pointerId: 2, clientX: 140 }) // right
  pointer(page, 'pointermove', { pointerId: 2, clientX: 40 }) // back left
  // A second finger marks the drag as moved.
  pointer(page, 'pointerdown', { pointerId: 3 })
  pointer(page, 'pointerup', { pointerId: 2, clientX: 40 })
  pointer(page, 'pointercancel', { pointerId: 3 })
  page.raf.flush()

  // A downward drag soft drops; a piece locking mid-drag ends the drag.
  pointer(page, 'pointerdown', { pointerId: 4 })
  pointer(page, 'pointermove', { pointerId: 4, clientY: 200 })
  pointer(page, 'pointerup', { pointerId: 4, clientY: 200 })
  page.raf.flush()
  pointer(page, 'pointerdown', { pointerId: 6 })
  key(page, 'Space') // locks the piece the drag was holding
  pointer(page, 'pointermove', { pointerId: 6, clientX: 140 })
  pointer(page, 'pointerup', { pointerId: 6, clientX: 140 })
  page.raf.flush()

  // Pushing against the left wall banks no moves; a wall kick that opens a
  // gap lets the next push slide in.
  for (let push = 0; push < 6; push += 1) {
    key(page, 'KeyA')
    keyUp(page, 'KeyA')
  }
  pointer(page, 'pointerdown', { pointerId: 12, clientX: 300 })
  pointer(page, 'pointermove', { pointerId: 12, clientX: 120 }) // hard left
  pointer(page, 'pointermove', { pointerId: 12, clientX: 60 }) // still pushing
  key(page, 'KeyW') // a kick can open a gap
  pointer(page, 'pointermove', { pointerId: 12, clientX: 0 })
  pointer(page, 'pointerup', { pointerId: 12, clientX: 0 })
  page.raf.flush()

  // Resizing mid-drag cancels the drag instead of jumping the piece.
  pointer(page, 'pointerdown', { pointerId: 5 })
  pointer(page, 'pointermove', { pointerId: 5, clientX: 90 })
  page.resize(board, 320, 600)
  pointer(page, 'pointermove', { pointerId: 5, clientX: 200 })
  pointer(page, 'pointerup', { pointerId: 5, clientX: 200 })
  page.raf.flush()

  // A tap on the board sends a click Safari counts as clickable.
  assert.equal(board.listeners.get('click')?.length, 1)
  fire(board, pageEvent('click'))

  // Moving to a screen with another pixel density rebuilds the canvases.
  assert.deepEqual(
    page.mediaChanges.map(({ query, once }) => [query, once]),
    [['(resolution: 2dppx)', true]]
  )
  contextCalls(board).clearRect = false
  page.window.devicePixelRatio = 3
  page.mediaChange()
  assert.equal(board.width, 960)
  assert.equal(board.height, 1800)
  assert.deepEqual(transform.mock.calls.at(-1)?.arguments, [3, 0, 0, 3, 0, 0])
  assert.equal(contextCalls(board).clearRect, true)
  assert.deepEqual(
    page.mediaChanges.map(({ query, once }) => [query, once]),
    [['(resolution: 3dppx)', true]]
  )
  page.window.devicePixelRatio = 1
  page.mediaChange()
  assert.equal(board.width, 320)
  page.raf.flush()

  // Zoomed in, Safari's own gestures pass; zoomed out they are blocked.
  page.viewport.scale = 2
  fire(page.viewport, pageEvent('resize'))
  assert.equal(page.document.documentElement.classList.contains('zoomed'), true)
  for (const type of ['gesturestart', 'gesturechange']) {
    const gesture = pageEvent(type)
    fire(page.document, gesture)
    assert.equal(gesture.prevented, false)
  }
  page.viewport.scale = 1
  fire(page.viewport, pageEvent('resize'))
  assert.equal(
    page.document.documentElement.classList.contains('zoomed'),
    false
  )

  for (const type of ['gesturestart', 'gesturechange']) {
    const gesture = pageEvent(type)
    fire(page.document, gesture)
    assert.equal(gesture.prevented, true)
  }

  // Hiding the page pauses; showing it asks for a frame.
  page.document.visibilityState = 'hidden'
  page.document.hidden = true
  page.fireDocument('visibilitychange')
  page.raf.flush()
  assert.equal(el('keyHint').textContent, 'Return: New Game    P: Resume')
  const pending = page.raf.pending()
  page.document.visibilityState = 'visible'
  page.document.hidden = false
  page.fireDocument('visibilitychange')
  assert.equal(page.raf.pending(), pending + 1)
  key(page, 'KeyP') // resume
  page.raf.flush()
  assert.equal(el('announcer').textContent, '')

  // The system taking the wake lock back asks for it again.
  assert.ok(page.pendingWakeLockRequests.length > 0)
  const heldAnswer = page.pendingWakeLockRequests.shift()
  if (heldAnswer) heldAnswer()
  await Promise.resolve() // the lock resolution lands on a microtask
  await Promise.resolve()
  const sentinel = page.sentinels[0]
  const releaseListener = sentinel.listeners.get('release')?.[0]
  assert.ok(releaseListener)
  releaseListener(pageEvent('release'))
  assert.ok(page.pendingWakeLockRequests.length > 0)

  // Storage from another tab: only the game's own keys (or clear-all) count.
  const previousHighScore = el('highScore').textContent
  page.storage.set('tetris.highScore', '12345')
  page.fireWindow('storage', { key: 'other-project' })
  page.raf.flush()
  assert.equal(el('highScore').textContent, previousHighScore)
  page.fireWindow('storage', { key: 'tetris.highScore' })
  page.raf.flush()
  assert.equal(el('highScore').textContent, 'High Score: 12345')
  page.storage.clear()
  page.fireWindow('storage', { key: null })
  page.raf.flush()
  assert.equal(el('highScore').textContent, 'High Score: 0')

  // End the game with bounded hard drops.
  key(page, 'Enter') // confirm New Game question? not confirming: starts fresh
  page.raf.flush()
  for (let drop = 0; drop < 400; drop += 1) {
    key(page, 'Space')
    page.raf.flush()
    if (!el('playPauseButton').hidden) continue
    break
  }
  assert.equal(el('playPauseButton').hidden, true) // game over hides it
  assert.equal(el('gameOverMessage').textContent, 'Game Over')
  assert.equal(
    el('announcer').textContent,
    `Game Over. ${el('score').textContent}`
  )
  assert.equal(el('menuControls').hidden, false)

  // A fresh game clears the game over message.
  key(page, 'Enter')
  page.raf.flush()
  assert.equal(el('gameOverMessage').hidden, true)
})
