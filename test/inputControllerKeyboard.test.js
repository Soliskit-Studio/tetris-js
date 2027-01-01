import { test } from 'node:test'
import assert from 'node:assert/strict'

import { GameState, PlayerAction } from '../public/game/gameState.js'
import { count, gamepad, setup } from './inputControllerHarness.js'

// Keyboard

void test('each action key triggers its action once per press [INP-1]', (t) => {
  const expected = {
    KeyW: PlayerAction.rotate,
    ArrowUp: PlayerAction.rotate,
    KeyZ: PlayerAction.rotateCounterclockwise,
    Space: PlayerAction.drop,
    KeyH: PlayerAction.hold,
    Enter: PlayerAction.newGame,
    NumpadEnter: PlayerAction.newGame,
    KeyC: PlayerAction.continueGame
  }
  const { manager, tap } = setup(t)
  for (const [code, action] of Object.entries(expected)) {
    manager.actions = []
    tap(code)
    assert.deepEqual(manager.actions, [action], code)
  }
})

void test('P and Escape toggle pause [INP-1]', (t) => {
  const { manager, tap } = setup(t)
  tap('KeyP')
  tap('Escape')
  assert.deepEqual(manager.actions, ['togglePause', 'togglePause'])
})

void test('game keys stop the browser default, other keys do not [INP-3]', (t) => {
  const { manager, key } = setup(t)
  assert.equal(key('KeyW').prevented, true)
  assert.equal(
    key('ArrowDown').prevented,
    true,
    'arrow keys must not scroll the page'
  )
  assert.equal(key('Space').prevented, true, 'space must not scroll the page')
  assert.equal(
    key('Space', false).prevented,
    true,
    'or press an on screen button that has focus'
  )
  assert.equal(key('KeyA').prevented, true)
  assert.equal(key('KeyQ').prevented, false)
  assert.equal(key('Tab').prevented, false)
  assert.equal(count(manager, PlayerAction.rotate), 1)
})

void test('Enter on a selected button presses the button, and Space still hard drops [INP-3]', (t) => {
  const { manager, key, focus } = setup(t)
  focus('BUTTON')
  assert.equal(key('Enter').prevented, false, 'the browser presses the button')
  assert.equal(key('Enter', true, { repeat: true }).prevented, true)
  assert.equal(key('Enter', false).prevented, false)
  assert.equal(key('NumpadEnter').prevented, false)
  assert.equal(key('Space').prevented, true)
  assert.deepEqual(manager.actions, [PlayerAction.drop])
  focus('CANVAS')
  manager.actions = []
  assert.equal(key('Enter').prevented, true, 'only a button takes Enter')
  assert.deepEqual(manager.actions, [PlayerAction.newGame])
})

void test('keys held with Cmd, Ctrl or Alt are left to the browser [INP-3]', (t) => {
  const { manager, key } = setup(t)
  for (const modifier of ['metaKey', 'ctrlKey', 'altKey']) {
    const event = key('KeyW', true, { [modifier]: true })
    assert.equal(event.prevented, false, modifier)
    key('KeyW', false)
  }
  assert.deepEqual(manager.actions, [])
})

void test('a key pressed with Cmd, Ctrl or Alt never counts as held, so a lost key release cannot leave it stuck [INP-3]', (t) => {
  const { manager, key, tick } = setup(t)
  // macOS sends no keyup for a key let go while Cmd is down.
  for (const modifier of ['metaKey', 'ctrlKey', 'altKey'])
    key('KeyA', true, { [modifier]: true })
  key('KeyD')
  key('KeyD', false)
  tick(1000)
  assert.deepEqual(manager.actions, [PlayerAction.moveRight])
})

void test('pressing Cmd lets go of every held key, and Ctrl or Alt does not [INP-2] [INP-3]', (t) => {
  const { manager, key, tick } = setup(t)
  for (const [code, action] of [
    ['KeyD', PlayerAction.moveRight],
    ['KeyS', 'softDrop']
  ]) {
    manager.actions = []
    key(code)
    key('ControlLeft', true, { ctrlKey: true })
    key('AltLeft', true, { altKey: true })
    tick(200)
    assert.ok(count(manager, action) > 1, `${code} still repeats`)
    // macOS sends no keyup for a key let go while Cmd is down.
    key('MetaLeft', true, { metaKey: true })
    manager.actions = []
    tick(1000)
    assert.deepEqual(manager.actions, [], code)
    key('MetaLeft', false)
    key(code)
    assert.deepEqual(manager.actions, [action], 'the next press is fresh')
    key(code, false)
  }
})

void test('pressing Cmd leaves what the gamepad holds alone [INP-3]', (t) => {
  const { manager, controller, key, pads, tick } = setup(t)
  pads[0] = gamepad({ x: -1, y: 1 })
  controller.pollGamepads()
  key('KeyD')
  key('KeyS')
  manager.actions = []
  key('MetaLeft', true, { metaKey: true })
  controller.pollGamepads()
  assert.deepEqual(
    manager.actions,
    [PlayerAction.moveLeft],
    'back to the stick'
  )
  tick(200)
  assert.equal(count(manager, PlayerAction.moveLeft), 2)
  assert.ok(count(manager, 'softDrop') > 1)
  assert.equal(count(manager, PlayerAction.moveRight), 0)
})

void test('key repeat events from holding a key are ignored [INP-3]', (t) => {
  const { manager, key } = setup(t)
  key('Space')
  const repeat = key('Space', true, { repeat: true })
  assert.equal(repeat.prevented, true)
  assert.deepEqual(manager.actions, [PlayerAction.drop])
})

void test('while the pause screen asks to confirm New Game, keys are left to its dialog, except a held key repeating, Escape, which answers no, and the left and right arrows, which move between its buttons [STA-1] [INP-3]', (t) => {
  const { manager, key, tap } = setup(t)
  manager.state = GameState.paused
  manager.isConfirmingNewGame = true
  for (const code of [
    'Enter',
    'Space',
    'KeyP',
    'KeyC',
    'Tab',
    'KeyA',
    'KeyD'
  ]) {
    assert.equal(
      key(code).prevented,
      false,
      `${code} reaches the dialog's button`
    )
    key(code, false)
  }
  assert.equal(
    key('Enter', true, { repeat: true }).prevented,
    true,
    'the Enter that asked, still held, must not answer'
  )
  assert.deepEqual(manager.actions, [])
  assert.equal(
    key('Escape').prevented,
    true,
    'Escape answers no itself, rather than leaving the dialog to the browser'
  )
  key('Escape', true, { repeat: true })
  key('Escape', false)
  assert.deepEqual(manager.actions, ['cancelNewGame'], 'once per press')
  // The arrows, not A and D, move between the buttons, once per press.
  assert.equal(key('ArrowRight').prevented, true)
  key('ArrowRight', true, { repeat: true })
  key('ArrowRight', false)
  assert.equal(key('ArrowLeft').prevented, true)
  key('ArrowLeft', false)
  assert.deepEqual(manager.actions, ['cancelNewGame', 'move 1', 'move -1'])
  manager.actions = []
  // A dialog key is physically remembered but is not an active gameplay
  // hold: resume still needs a release and fresh press.
  key('KeyD')
  manager.isConfirmingNewGame = false
  manager.state = GameState.playing
  tap('KeyA')
  assert.deepEqual(
    manager.actions,
    [PlayerAction.moveLeft],
    'the key pressed during the dialog stays released'
  )
  key('KeyD', false)
  key('KeyD')
  assert.deepEqual(
    manager.actions,
    [PlayerAction.moveLeft, PlayerAction.moveRight],
    'a fresh press moves again'
  )
})

void test('holding S or Down soft drops a row at once, then every 50ms until released [INP-1] [INP-2]', (t) => {
  const { manager, key, tick } = setup(t)
  key('ArrowDown')
  assert.equal(count(manager, 'softDrop'), 1)
  key('ArrowDown', true, { repeat: true })
  tick(49)
  assert.equal(count(manager, 'softDrop'), 1, 'key repeats add nothing')
  tick(1)
  assert.equal(count(manager, 'softDrop'), 2)
  tick(100)
  assert.equal(count(manager, 'softDrop'), 4)
  key('ArrowDown', false)
  tick(500)
  assert.equal(count(manager, 'softDrop'), 4)
  key('KeyS')
  key('KeyS', false)
  tick(500)
  assert.equal(count(manager, 'softDrop'), 5)
  assert.deepEqual(
    manager.actions.filter((action) => action !== 'softDrop'),
    [],
    'a soft drop is never a hard drop'
  )
})

void test('holding a move key moves once, then repeats after 167ms every 33ms [INP-2]', (t) => {
  const { manager, key, tick } = setup(t)
  key('KeyA')
  assert.equal(count(manager, PlayerAction.moveLeft), 1)
  tick(166)
  assert.equal(count(manager, PlayerAction.moveLeft), 1)
  tick(1)
  assert.equal(count(manager, PlayerAction.moveLeft), 2)
  tick(33)
  assert.equal(count(manager, PlayerAction.moveLeft), 3)
  for (let i = 0; i < 3; i++) tick(33)
  assert.equal(count(manager, PlayerAction.moveLeft), 6)
  key('KeyA', false)
  tick(1000)
  assert.equal(count(manager, PlayerAction.moveLeft), 6)
})

void test('arrow keys move like A and D [INP-1]', (t) => {
  const { manager, tap } = setup(t)
  tap('ArrowLeft')
  tap('ArrowRight')
  assert.deepEqual(manager.actions, [
    PlayerAction.moveLeft,
    PlayerAction.moveRight
  ])
})

void test('the newest direction wins, and releasing it returns to the one still held [INP-2]', (t) => {
  const { manager, key, tick } = setup(t)
  key('KeyA')
  key('KeyD')
  assert.deepEqual(manager.actions, [
    PlayerAction.moveLeft,
    PlayerAction.moveRight
  ])
  tick(167)
  assert.equal(manager.actions.at(-1), PlayerAction.moveRight)
  key('KeyD', false)
  assert.equal(manager.actions.at(-1), PlayerAction.moveLeft)
  key('KeyA', false)
  const total = manager.actions.length
  tick(1000)
  assert.equal(manager.actions.length, total)
})

void test('losing window focus releases every held key [INP-2]', (t) => {
  const { manager, key, fire, tick } = setup(t)
  key('KeyA')
  fire('blur')
  tick(1000)
  assert.equal(count(manager, PlayerAction.moveLeft), 1)
  key('KeyD')
  key('KeyD', false)
  assert.equal(
    count(manager, PlayerAction.moveLeft),
    1,
    'A is no longer treated as held'
  )
  key('KeyA')
  assert.equal(
    count(manager, PlayerAction.moveLeft),
    2,
    'blur makes the next down fresh'
  )
})
