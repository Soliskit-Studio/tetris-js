import { test } from 'node:test'
import assert from 'node:assert/strict'

import { GameState, PlayerAction } from '../public/game/gameState.js'
import { InputController } from '../public/game/inputController.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import { fixedFactory, newGame } from './helpers.js'
import { present } from './json.js'
import { count, gamepad, setup } from './inputControllerHarness.js'

/** @typedef {import('./inputControllerHarness.js').FakeManager} FakeManager */
/** @typedef {import('./inputControllerHarness.js').PadButton} PadButton */
/** @typedef {import('./inputControllerHarness.js').PadOptions} PadOptions */

// Pausing releases held input [STA-2]

void test('a pad down held across pause does not soft drop after resume until it is pushed again [STA-2]', (t) => {
  const { manager, controller, pads, tick } = setup(t)
  manager.togglePause = () => {
    manager.actions.push('togglePause')
    manager.state =
      manager.state === GameState.playing ? GameState.paused : GameState.playing
  }
  pads[0] = gamepad({ pressed: ['down'] })
  controller.pollGamepads()
  tick(150)
  assert.ok(
    count(manager, 'softDrop') > 1,
    'the held pad down soft drops while playing'
  )
  pads[0] = gamepad({ pressed: ['down', 'menu'] })
  controller.pollGamepads() // pauses with down still held
  manager.actions = []
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'no soft drop timer is left running while paused'
  )
  pads[0] = gamepad({ pressed: ['down'] })
  controller.pollGamepads() // Menu let go, down still held
  pads[0] = gamepad({ pressed: ['down', 'menu'] })
  controller.pollGamepads() // resumes with down still held
  manager.actions = []
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'the held pad down does nothing until a fresh push'
  )
  pads[0] = gamepad()
  controller.pollGamepads()
  pads[0] = gamepad({ pressed: ['down'] })
  controller.pollGamepads()
  tick(150)
  assert.ok(count(manager, 'softDrop') > 0, 'a fresh push soft drops again')
})

void test('a stick push or move key pressed while paused starts no movement, then a fresh press after resume works [STA-2]', (t) => {
  const { manager, controller, pads, key, tick } = setup(t)
  manager.togglePause = () => {
    manager.actions.push('togglePause')
    manager.state =
      manager.state === GameState.playing ? GameState.paused : GameState.playing
  }
  key('KeyP') // pause
  manager.actions = []
  key('KeyA') // a move key pressed on the pause screen
  pads[0] = gamepad({ x: -1 })
  controller.pollGamepads() // and a stick pushed there
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'nothing moves, and no repeat timer is armed, while paused'
  )
  key('KeyA', false)
  key('KeyP') // resume with the stick still pushed
  controller.pollGamepads()
  manager.actions = []
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'the stick held across resume does nothing until a fresh push'
  )
  key('KeyA') // but a key freshly pressed after resume moves at once
  assert.deepEqual(manager.actions, [PlayerAction.moveLeft])
  key('KeyA', false)
  manager.actions = []
  pads[0] = gamepad()
  controller.pollGamepads()
  pads[0] = gamepad({ x: 1 })
  controller.pollGamepads()
  assert.deepEqual(
    manager.actions,
    [PlayerAction.moveRight],
    'and a freshly pushed stick moves at once'
  )
})
void test('hiding the page releases held input even when the window does not blur [STA-2] [STA-5]', (t) => {
  const { manager, controller, pads, key, tick, hidePage } = setup(t)
  key('KeyS')
  tick(150)
  assert.ok(
    count(manager, 'softDrop') > 1,
    'the held key soft drops while playing'
  )
  manager.state = GameState.paused // the page's visibility handler pauses
  hidePage() // without a window blur, as on some platforms
  manager.state = GameState.playing // back visible, game resumed
  manager.actions = []
  pads[0] = gamepad()
  controller.pollGamepads() // the ordinary poll runs after resume
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'the key held across the hide does not soft drop again'
  )
  key('KeyS', true, { repeat: true })
  key('KeyS')
  tick(200)
  assert.deepEqual(
    manager.actions,
    [],
    'duplicate down stays spent after hidden resume'
  )
  key('KeyS', false)
  key('KeyS')
  assert.deepEqual(
    manager.actions,
    ['softDrop'],
    'a fresh press soft drops again'
  )
})

void test('the P key that pauses releases held input [STA-2]', (t) => {
  const { manager, key, tick } = setup(t)
  key('KeyA')
  key('KeyS')
  tick(200)
  assert.ok(count(manager, 'moveLeft') > 1, 'the held key moves while playing')
  assert.ok(
    count(manager, 'softDrop') > 1,
    'the held key soft drops while playing'
  )
  manager.state = GameState.paused // the manager's own togglePause pauses
  key('KeyP')
  manager.state = GameState.playing // resumed later
  manager.actions = []
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'the keys held across the pause do nothing'
  )
  key('KeyA', false)
  key('KeyS', false)
  key('KeyS')
  assert.deepEqual(
    manager.actions,
    ['softDrop'],
    'a fresh press soft drops again'
  )
})

void test('a P press that leaves the game playing releases nothing [STA-2]', (t) => {
  // The real manager resumes here; the stand-in stays playing either way.
  const { manager, key, tick } = setup(t)
  key('KeyS')
  tick(150)
  const before = count(manager, 'softDrop')
  key('KeyP')
  tick(300)
  assert.ok(
    count(manager, 'softDrop') > before,
    'the held key keeps soft dropping'
  )
})

void test('the gamepad Menu that pauses releases held input [STA-2] [INP-4]', (t) => {
  const { manager, controller, pads, key, tick } = setup(t)
  key('KeyA')
  key('KeyS')
  tick(200)
  manager.state = GameState.paused // Menu's togglePause pauses
  pads[0] = gamepad({ pressed: ['menu'] })
  controller.pollGamepads()
  manager.state = GameState.playing // resumed later
  manager.actions = []
  pads[0] = gamepad()
  controller.pollGamepads()
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'the keys held across the pause do nothing'
  )
  key('KeyA', false)
  key('KeyS', false)
  key('KeyS')
  assert.deepEqual(
    manager.actions,
    ['softDrop'],
    'a fresh press soft drops again'
  )
})

void test('a Menu press that leaves the game playing releases nothing [STA-2] [INP-4]', (t) => {
  const { manager, controller, pads, key, tick } = setup(t)
  key('KeyS')
  tick(150)
  const before = count(manager, 'softDrop')
  pads[0] = gamepad({ pressed: ['menu'] })
  controller.pollGamepads() // the stand-in manager stays playing, as after a resume
  tick(300)
  assert.ok(
    count(manager, 'softDrop') > before,
    'the held key keeps soft dropping'
  )
})

void test('a visibility change that does not hide the page keeps held input [STA-2] [STA-5]', (t) => {
  const { manager, key, tick, showPage } = setup(t)
  key('KeyS')
  tick(150)
  const before = count(manager, 'softDrop')
  showPage() // visible again, or never hidden
  tick(300)
  assert.ok(
    count(manager, 'softDrop') > before,
    'the held key keeps soft dropping'
  )
})

void test('losing window focus keeps a spent pad down inactive after resume [STA-2] [INP-2] [INP-4]', (t) => {
  const { manager, controller, pads, fire, tick } = setup(t)
  manager.state = GameState.paused
  pads[0] = gamepad({ pressed: ['down'] }) // pad down held while paused, so it is spent
  controller.pollGamepads()
  fire('blur') // focus is lost: the next poll must not revive the hold
  manager.state = GameState.playing
  manager.actions = []
  controller.pollGamepads() // the pad is still physically down
  tick(500)
  assert.equal(
    count(manager, 'softDrop'),
    0,
    'held pad down stays inactive after blur and resume'
  )
})

void test('a key held across game over and Continue still counts as held [STA-2]', (t) => {
  const { manager, key, tick } = setup(t)
  key('KeyD')
  tick(200)
  assert.ok(count(manager, 'moveRight') > 1, 'the held key moves while playing')
  manager.state = GameState.gameOver // the game ends with the key held
  manager.state = GameState.paused // Continue loads the saved game paused
  key('KeyD') // the held key is pressed again while paused
  manager.state = GameState.playing // resumed, the key never released
  manager.actions = []
  key('KeyA')
  key('KeyA', false) // releasing another key falls back to keys still held
  tick(400)
  assert.ok(count(manager, 'moveRight') > 0, 'the still-held key moves again')
  key('KeyD', false)
})

void test('the directional pad moves left and right with the same auto repeat as the stick [INP-4]', (t) => {
  const { manager, controller, pads, tick } = setup(t)
  pads[0] = gamepad({ pressed: ['left'] })
  controller.pollGamepads()
  assert.equal(count(manager, PlayerAction.moveLeft), 1)
  controller.pollGamepads() // still held: no extra move
  tick(167)
  assert.equal(count(manager, PlayerAction.moveLeft), 2)
  pads[0] = gamepad({ pressed: ['right'] })
  controller.pollGamepads()
  assert.equal(count(manager, PlayerAction.moveRight), 1)
  pads[0] = gamepad()
  controller.pollGamepads()
  tick(500)
  assert.deepEqual(manager.actions, [
    PlayerAction.moveLeft,
    PlayerAction.moveLeft,
    PlayerAction.moveRight
  ])
})

void test('holding down on the directional pad soft drops every 50ms [INP-4]', (t) => {
  const { manager, controller, pads, tick } = setup(t)
  pads[0] = gamepad({ pressed: ['down'] })
  controller.pollGamepads()
  tick(50)
  assert.equal(count(manager, 'softDrop'), 1)
  tick(100)
  assert.equal(count(manager, 'softDrop'), 3)
  pads[0] = gamepad()
  controller.pollGamepads()
  tick(500)
  assert.equal(count(manager, 'softDrop'), 3)
  assert.deepEqual(
    manager.actions.filter((action) => action !== 'softDrop'),
    [],
    'down on the pad does nothing else'
  )
})

void test('letting the stick return to the middle stops moving without any other action [INP-4]', (t) => {
  const { manager, controller, pads, tick } = setup(t)
  pads[0] = gamepad({ x: 1 })
  controller.pollGamepads()
  pads[0] = gamepad()
  controller.pollGamepads()
  tick(500)
  assert.deepEqual(manager.actions, [PlayerAction.moveRight])
})

void test('pausing while a move key is held stops the auto repeat, and resume needs a fresh press [STA-2]', (t) => {
  const { manager, key, tick } = setup(t)
  manager.togglePause = () => {
    manager.actions.push('togglePause')
    manager.state =
      manager.state === GameState.playing ? GameState.paused : GameState.playing
  }
  key('KeyA')
  tick(250)
  assert.ok(
    count(manager, PlayerAction.moveLeft) > 1,
    'the held key repeats while playing'
  )
  key('KeyP') // pause with the key still held
  manager.actions = []
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'no repeat timer is left running while paused'
  )
  key('KeyP', false)
  key('KeyP') // resume with the key still held
  manager.actions = []
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'the held key does nothing until a fresh press'
  )
  key('KeyA', false)
  key('KeyA')
  assert.deepEqual(
    manager.actions,
    [PlayerAction.moveLeft],
    'a fresh press moves again'
  )
})

void test('pausing while soft drop is held cancels its timer, and resume needs a fresh press [STA-2]', (t) => {
  const { manager, key, tick } = setup(t)
  manager.togglePause = () => {
    manager.actions.push('togglePause')
    manager.state =
      manager.state === GameState.playing ? GameState.paused : GameState.playing
  }
  key('KeyS')
  tick(150)
  assert.ok(
    count(manager, 'softDrop') > 1,
    'the held key soft drops while playing'
  )
  key('KeyP') // pause with soft drop still held
  manager.actions = []
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'no soft drop timer is left running while paused'
  )
  key('KeyP', false)
  key('KeyP') // resume with soft drop still held
  manager.actions = []
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'the held key does nothing until a fresh press'
  )
  key('KeyS', false)
  key('KeyS')
  assert.deepEqual(
    manager.actions,
    ['softDrop'],
    'a fresh press soft drops again'
  )
})

void test('a stick direction held across a keyboard pause does not move after resume until it is pushed again [STA-2]', (t) => {
  const { manager, controller, pads, key, tick } = setup(t)
  manager.togglePause = () => {
    manager.actions.push('togglePause')
    manager.state =
      manager.state === GameState.playing ? GameState.paused : GameState.playing
  }
  pads[0] = gamepad({ x: -1 })
  controller.pollGamepads()
  tick(250)
  assert.ok(
    count(manager, PlayerAction.moveLeft) > 1,
    'the held stick moves while playing'
  )
  key('KeyP') // pause with the stick still held
  manager.actions = []
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'no repeat timer is left running while paused'
  )
  key('KeyP', false)
  key('KeyP') // resume with the stick still held
  controller.pollGamepads()
  manager.actions = []
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'the held stick does nothing until a fresh push'
  )
  pads[0] = gamepad()
  controller.pollGamepads()
  pads[0] = gamepad({ x: -1 })
  controller.pollGamepads()
  assert.deepEqual(
    manager.actions,
    [PlayerAction.moveLeft],
    'a fresh push moves again'
  )
})

void test('the Menu press that pauses does not resume the game while still held [STA-2]', (t) => {
  const { manager, controller, pads } = setup(t)
  manager.togglePause = () => {
    manager.actions.push('togglePause')
    manager.state =
      manager.state === GameState.playing ? GameState.paused : GameState.playing
  }
  pads[0] = gamepad({ pressed: ['menu'] })
  controller.pollGamepads()
  controller.pollGamepads()
  controller.pollGamepads()
  assert.deepEqual(
    manager.actions,
    ['togglePause'],
    'the game stays paused until Menu is let go and pressed again'
  )
  assert.equal(manager.state, GameState.paused)
})

void test('New Game ignores old keyboard direction and soft-drop holds until release and press [INP-2]', (t) => {
  const { manager, controller, key, tick } = setup(t)
  /** @type {Array<[string, import('../public/game/gameState.js').PlayerActionValue | 'softDrop']>} */
  const rows1370 = [
    ['KeyA', PlayerAction.moveLeft],
    ['KeyD', PlayerAction.moveRight],
    ['KeyS', 'softDrop']
  ]
  for (const [code, action] of rows1370) {
    controller.releaseAllInput()
    manager.actions = []
    manager.state = GameState.gameOver
    key(code)
    manager.state = GameState.playing // New Game may come from the page button.
    key(code, true, { repeat: true })
    tick(400)
    assert.equal(count(manager, action), 0, code)
    key(code, false)
    key(code)
    assert.equal(count(manager, action), 1, `${code}: fresh press works`)
    key(code, false)
    controller.releaseAllInput()
  }
})

void test('New Game spends held pad directions and soft drop until release and push [INP-4]', (t) => {
  const { manager, controller, tick } = setup(t)
  /** @type {Array<[number, number, PadButton[], import('../public/game/gameState.js').PlayerActionValue | 'softDrop']>} */
  const rows1393 = [
    [-1, 0, [], PlayerAction.moveLeft],
    [1, 0, [], PlayerAction.moveRight],
    [0, -1, [], 'softDrop'],
    [0, 0, ['down'], 'softDrop']
  ]
  for (const [x, y, buttons, action] of rows1393) {
    for (const startWithPad of [false, true]) {
      controller.releaseAllInput()
      manager.actions = []
      manager.state = GameState.gameOver
      controller.processInput(new Set(buttons), x, y)
      tick(20)
      if (startWithPad) {
        const handle = manager.handleAction
        manager.handleAction =
          /** @this {FakeManager} @param {string} action */ function (action) {
            handle.call(this, action)
            if (action === PlayerAction.newGame) this.state = GameState.playing
          }
        controller.processInput(new Set([...buttons, 'menu']), x, y)
        manager.handleAction = handle
      } else manager.state = GameState.playing
      controller.processInput(new Set(buttons), x, y)
      tick(400)
      assert.equal(count(manager, action), 0, 'old hold is inactive')
      controller.processInput(new Set(), 0, 0)
      controller.processInput(new Set(buttons), x, y)
      tick(50)
      assert.ok(count(manager, action) > 0, 'fresh push works')
    }
  }
  controller.releaseAllInput()
})

void test('a soft-drop hold cannot arm its timer once the engine stops playing [INP-2]', (t) => {
  const { manager, controller, key, tick } = setup(t)
  key('KeyS')
  manager.state = GameState.gameOver
  controller.stopSoftDrop()
  manager.actions = []
  controller.processInput(new Set(), 0, 0)
  tick(400)
  assert.deepEqual(manager.actions, [])
  assert.equal(controller.softDropTimer, undefined)
})

void test('a key release before the first restarted pad poll cannot revive spent soft drop [INP-4]', (t) => {
  const { manager, controller, key, tick } = setup(t)
  controller.processInput(new Set(['down']), 0, 0)
  manager.state = GameState.gameOver
  controller.releaseForPause() // The page's Game Over callback.
  manager.state = GameState.playing // Immediate New Game button, before pad poll.
  manager.actions = []
  key('KeyS', false)
  tick(100)
  assert.deepEqual(
    manager.actions,
    [],
    'spent pad down cannot restart through keyboard release'
  )
  controller.processInput(new Set(['down']), 0, 0)
  tick(100)
  assert.deepEqual(manager.actions, [], 'the next held-pad poll stays inactive')
  controller.processInput(new Set(), 0, 0)
  controller.processInput(new Set(['down']), 0, 0)
  tick(50)
  assert.deepEqual(
    manager.actions,
    ['softDrop'],
    'release and fresh push works'
  )
})

void test('a keyboard release cannot revive a pad direction spent before New Game [INP-4]', (t) => {
  const { manager, controller, key, tick } = setup(t)
  manager.state = GameState.gameOver
  controller.processInput(new Set(), -1, 0)
  manager.state = GameState.playing
  key('KeyD', false) // Before the first pad poll after a page-button restart.
  tick(200)
  assert.deepEqual(
    manager.actions,
    [],
    'the old stick cannot move through a keyboard release'
  )
  controller.processInput(new Set(), -1, 0)
  key('KeyD', false) // Also after an unchanged poll of the old stick hold.
  tick(200)
  assert.deepEqual(
    manager.actions,
    [],
    'an unchanged poll must not make the old hold fresh'
  )
  controller.processInput(new Set(), 0, 0)
  controller.processInput(new Set(), -1, 0)
  assert.deepEqual(
    manager.actions,
    [PlayerAction.moveLeft],
    'release and fresh push moves'
  )
})

void test('a keyboard release cannot revive a direction held through the Game Over callback [INP-4]', (t) => {
  const { manager, controller, key, tick } = setup(t)
  controller.processInput(new Set(), -1, 0)
  manager.state = GameState.gameOver
  controller.releaseForPause()
  manager.actions = []
  manager.state = GameState.playing
  key('KeyD', false)
  tick(200)
  assert.deepEqual(
    manager.actions,
    [],
    'the old direction stays spent before any new pad poll'
  )
  controller.processInput(new Set(), 0, 0)
  controller.processInput(new Set(), 1, 0)
  assert.deepEqual(
    manager.actions,
    [PlayerAction.moveRight],
    'a fresh direction works'
  )
})

void test('a nonplaying soft-drop request leaves no scheduled firing [INP-2]', (t) => {
  const { manager, controller, tick } = setup(t)
  manager.state = GameState.gameOver
  controller.startSoftDrop()
  assert.equal(
    controller.softDropTimer,
    undefined,
    'Game Over cannot schedule a soft-drop timer'
  )
  tick(200)
  assert.deepEqual(manager.actions, [])
})

void test('a fresh pad down after a neutral pause works before any neutral poll [STA-2] [INP-4]', (t) => {
  const { manager, controller, tick } = setup(t)
  manager.state = GameState.paused
  controller.releaseForPause()
  manager.state = GameState.playing
  controller.processInput(new Set(['down']), 0, 0)
  tick(50)
  assert.deepEqual(
    manager.actions,
    ['softDrop'],
    'a new down push is not spent by a neutral pause'
  )
})

void test('a direction used in the New Game question cannot move the new piece through keyboard release [INP-4]', (t) => {
  const { key, tick } = setup(t)
  const { game } = newGame({ factory: fixedFactory(PieceColors.cyan) })
  const controller = new InputController(
    game,
    { move() {}, press() {} },
    () => {}
  )
  game.togglePause()
  controller.releaseForPause() // The page releases input on Pause.
  game.handleAction(PlayerAction.newGame)
  assert.equal(game.isConfirmingNewGame, true)
  controller.processInput(new Set(), -1, 0) // Select a question button.
  game.handleAction(PlayerAction.newGame) // Confirm on the page.
  assert.equal(game.state, GameState.playing)
  const column = game.currentTetromino.position.column
  key('KeyD', false) // Before any post-start gamepad poll.
  tick(200)
  assert.equal(
    game.currentTetromino.position.column,
    column,
    'the question direction was not a new gameplay push'
  )
})

void test('any controller disconnect spends surviving held buttons until release and press [INP-4]', (t) => {
  const { manager, controller, fire, pads } = setup(t)
  for (const switchSelected of [false, true]) {
    /** @type {PadButton[]} */
    const rows1572 = ['a', 'b', 'x', 'y', 'lb', 'rb', 'up', 'menu', 'view']
    for (const button of rows1572) {
      controller.releaseAllInput()
      pads[0] = gamepad({ pressed: switchSelected ? [] : [button] })
      pads[1] = gamepad({ pressed: switchSelected ? [button] : [] })
      controller.pollGamepads()
      const removed = switchSelected ? 0 : 1
      present(pads[removed]).connected = false
      const survivor = switchSelected ? 1 : 0
      fire('gamepaddisconnected', { gamepad: pads[removed] })
      manager.actions = []
      controller.pollGamepads()
      controller.pollGamepads()
      assert.deepEqual(
        manager.actions,
        [],
        `${button}: old hold is inactive, selected pad changed: ${String(switchSelected)}`
      )
      pads[survivor] = gamepad()
      controller.pollGamepads()
      pads[survivor] = gamepad({ pressed: [button] })
      controller.pollGamepads()
      assert.equal(manager.actions.length, 1, `${button}: fresh press works`)
    }
  }
})

void test('any controller disconnect stops keyboard and surviving pad repeats until fresh input [INP-4]', (t) => {
  const { manager, controller, fire, pads, key, tick } = setup(t)
  for (const switchSelected of [false, true]) {
    /** @type {PadOptions[]} */
    const rows1611 = [
      { x: -1 },
      { x: 1 },
      { y: 1 },
      { pressed: ['left'] },
      { pressed: ['right'] },
      { pressed: ['down'] }
    ]
    for (const input of rows1611) {
      controller.releaseAllInput()
      pads[0] = gamepad(switchSelected ? {} : input)
      pads[1] = gamepad(switchSelected ? input : {})
      key('KeyA')
      key('KeyS')
      controller.pollGamepads()
      const removed = switchSelected ? 0 : 1
      const survivor = switchSelected ? 1 : 0
      present(pads[removed]).connected = false
      fire('gamepaddisconnected', { gamepad: pads[removed] })
      manager.actions = []
      controller.pollGamepads()
      tick(500)
      controller.pollGamepads()
      assert.deepEqual(
        manager.actions,
        [],
        `old holds inactive: ${JSON.stringify(input)}, selected pad changed: ${String(switchSelected)}`
      )
      key('KeyA', false)
      key('KeyS', false)
      pads[survivor] = gamepad()
      controller.pollGamepads()
      pads[survivor] = gamepad(input)
      controller.pollGamepads()
      tick(100)
      assert.ok(manager.actions.length > 0, 'fresh pad push works')
      pads[survivor] = gamepad()
      controller.pollGamepads()
      manager.actions = []
      key('KeyS')
      assert.deepEqual(
        manager.actions,
        ['softDrop'],
        'fresh keyboard press works'
      )
      key('KeyS', false)
    }
  }
  controller.releaseAllInput()
})

void test('disconnect with no remaining controller forgets old pad holds and allows fresh input [INP-4]', (t) => {
  const { manager, controller, fire, pads, key, tick } = setup(t)
  const report = t.mock.method(console, 'error', () => {})
  pads[0] = gamepad({ pressed: ['a', 'down'], x: -1 })
  controller.pollGamepads()
  key('KeyS')
  pads[0].connected = false
  fire('gamepaddisconnected', { gamepad: pads[0] })
  assert.equal(
    report.mock.callCount(),
    0,
    'no remaining pad is not a read refusal'
  )
  assert.deepEqual(
    [...controller.heldButtons],
    [],
    'no remaining pad means no remembered buttons'
  )
  assert.equal(
    controller.padDirection,
    null,
    'no remaining pad means no remembered direction'
  )
  assert.equal(
    controller.padDrops.size,
    0,
    'no remaining pad means no spent down hold'
  )
  manager.actions = []
  tick(500)
  assert.deepEqual(manager.actions, [], 'no held timer survives the disconnect')
  key('KeyS', false)
  key('KeyS')
  assert.equal(count(manager, 'softDrop'), 1, 'fresh keyboard input works')
  key('KeyS', false)
  controller.releaseAllInput()
})

void test('a failed disconnect read reports the refusal and keeps known holds inactive [SAF-5] [INP-4]', (t) => {
  const { manager, controller, fire, pads, tick, problems } = setup(t)
  pads[0] = gamepad({ pressed: ['a', 'down'], x: -1 })
  controller.pollGamepads()
  const read = Reflect.get(navigator, 'getGamepads')
  const refused = new Error('gamepad read refused')
  const report = t.mock.method(console, 'error', () => {})
  navigator.getGamepads = () => {
    throw refused
  }
  assert.doesNotThrow(() => {
    fire('gamepaddisconnected')
  })
  assert.deepEqual(report.mock.calls[0].arguments, [
    'Tetris gamepad error:',
    refused
  ])
  assert.deepEqual(problems, ['controller'], 'the player is told [U2]')
  manager.actions = []
  tick(500)
  Reflect.set(navigator, 'getGamepads', read)
  controller.pollGamepads()
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'the already known pad cannot repeat after the refused read'
  )
  pads[0] = gamepad()
  controller.pollGamepads()
  pads[0] = gamepad({ pressed: ['a'] })
  controller.pollGamepads()
  assert.deepEqual(
    manager.actions,
    [PlayerAction.drop],
    'fresh input works after read recovery'
  )
})

void test('disconnect stops simultaneous holds in either pad order [INP-4]', (t) => {
  const { manager, controller, fire, pads, tick } = setup(t)
  for (const removed of [0, 1]) {
    controller.releaseAllInput()
    pads[0] = gamepad({ pressed: ['a', 'down'], x: -1 })
    pads[1] = gamepad({ pressed: ['b', 'down'], x: 1 })
    controller.pollGamepads()
    present(pads[removed]).connected = false
    fire('gamepaddisconnected', { gamepad: pads[removed] })
    manager.actions = []
    for (let poll = 0; poll < 5; poll++) {
      controller.pollGamepads()
      tick(100)
    }
    assert.deepEqual(
      manager.actions,
      [],
      'button, movement and down stay stopped together'
    )
  }
  controller.releaseAllInput()
})

void test('a neutral disconnect snapshot leaves the first new pad push fresh [INP-4]', (t) => {
  const { manager, controller, fire, pads, tick } = setup(t)
  const report = t.mock.method(console, 'error', () => {})
  /** @type {Array<[number[], PadOptions, import('../public/game/gameState.js').PlayerActionValue | 'softDrop']>} */
  const rows1765 = [
    [[], { x: 1 }, PlayerAction.moveRight],
    [[0, 0], { x: 1 }, PlayerAction.moveRight],
    [[-0.5, 0], { x: -1 }, PlayerAction.moveLeft],
    [[0.5, 0], { x: 1 }, PlayerAction.moveRight],
    [[0, 0.5], { y: 1 }, 'softDrop']
  ]
  for (const [axes, fresh, action] of rows1765) {
    controller.releaseAllInput()
    pads[0] = null // Sparse slots are ordinary, not read errors.
    pads[1] = { ...gamepad(), axes, buttons: [{ pressed: false }] }
    fire('gamepaddisconnected')
    assert.equal(
      report.mock.callCount(),
      0,
      'sparse pad slots and short button arrays are valid'
    )
    manager.actions = []
    pads[1] = gamepad(fresh)
    controller.pollGamepads() // No intervening neutral poll may be needed.
    tick(100)
    assert.ok(
      count(manager, action) > 0,
      'first fresh push works after a neutral snapshot'
    )
  }
  controller.releaseAllInput()
})

void test('blur still clears a held pad down and stops its repeat timer [INP-2] [INP-4]', (t) => {
  const { manager, controller, fire, pads, key, tick } = setup(t)
  pads[0] = gamepad({ pressed: ['down'] })
  controller.pollGamepads()
  tick(100)
  assert.equal(
    count(manager, 'softDrop'),
    2,
    'pad down was repeating before blur'
  )
  fire('blur')
  manager.actions = []
  tick(500)
  assert.deepEqual(manager.actions, [], 'blur stops the active pad-down timer')
  key('KeyS', false) // Updating keyboard input must not revive forgotten pad down.
  tick(500)
  assert.deepEqual(
    manager.actions,
    [],
    'blur stops and forgets the held pad down'
  )
})

/** @type {Array<[string, PadOptions, PadOptions]>} */
const rows1816 = [
  ['stick left', { x: -1 }, { x: 1 }],
  ['stick right', { x: 1 }, { x: -1 }],
  ['pad left', { pressed: ['left'] }, { pressed: ['right'] }],
  ['pad right', { pressed: ['right'] }, { pressed: ['left'] }]
]
for (const [name, held, opposite] of rows1816) {
  void test(`blur keeps ${name} inactive until rest and a fresh push [INP-2]`, (t) => {
    const { manager, controller, pads, fire, tick, key } = setup(t)
    pads[0] = gamepad(held)
    controller.pollGamepads()
    tick(200)
    assert.ok(manager.actions.length > 1, 'movement repeats before blur')
    fire('blur')
    manager.actions = []
    controller.pollGamepads()
    tick(400)
    assert.deepEqual(
      manager.actions,
      [],
      'a held direction cannot restart after blur'
    )
    fire('focus')
    pads[0] = gamepad(opposite)
    controller.pollGamepads()
    tick(400)
    assert.deepEqual(
      manager.actions,
      [],
      'focus and an opposite push do not replace rest'
    )
    key('KeyD')
    key('KeyD', false)
    manager.actions = []
    tick(200)
    assert.deepEqual(
      manager.actions,
      [],
      'releasing a fresh key cannot resume the spent pad'
    )
    pads[0] = gamepad()
    controller.pollGamepads()
    pads[0] = gamepad(held)
    controller.pollGamepads()
    tick(200)
    assert.ok(
      manager.actions.length > 1,
      'a fresh push after rest moves and repeats'
    )
  })
}

void test('blur cannot move the real falling piece again before stick rest [INP-2]', (t) => {
  const { fire, pads, tick } = setup(t)
  const { game } = newGame({ factory: fixedFactory(PieceColors.cyan) })
  const controller = new InputController(
    game,
    { move() {}, press() {} },
    () => {}
  )
  pads[0] = gamepad({ x: 1 })
  controller.pollGamepads()
  fire('blur')
  const column = game.currentTetromino.position.column
  controller.pollGamepads()
  tick(200)
  assert.equal(game.currentTetromino.position.column, column)
  pads[0] = gamepad()
  controller.pollGamepads()
  pads[0] = gamepad({ x: -1 })
  controller.pollGamepads()
  assert.equal(game.currentTetromino.position.column, column - 1)
})

void test('blur leaves confirmation-button selection available [INP-4]', (t) => {
  const { manager, controller, fire } = setup(t)
  fire('blur')
  manager.isConfirmingNewGame = true
  controller.processInput(new Set(['left']), 0, 0)
  assert.deepEqual(manager.actions, ['move -1'])
})

/** @type {Array<[string, PadOptions]>} */
const rows1893 = [
  ['stick down', { y: 1 }],
  ['pad down', { pressed: ['down'] }]
]
for (const [name, held] of rows1893) {
  void test(`blur keeps ${name} inactive until rest and a fresh push [INP-2]`, (t) => {
    const { manager, controller, pads, fire, tick, key } = setup(t)
    pads[0] = gamepad(held)
    controller.pollGamepads()
    tick(100)
    assert.equal(count(manager, 'softDrop'), 2)
    fire('blur')
    manager.actions = []
    controller.pollGamepads()
    fire('focus')
    controller.pollGamepads()
    tick(500)
    assert.deepEqual(manager.actions, [], 'held down cannot restart')
    key('KeyS')
    assert.equal(count(manager, 'softDrop'), 1, 'a fresh keyboard press works')
    key('KeyS', false)
    manager.actions = []
    tick(100)
    assert.deepEqual(manager.actions, [], 'key release cannot revive pad down')
    pads[0] = gamepad()
    controller.pollGamepads()
    pads[0] = gamepad(held)
    controller.pollGamepads()
    tick(100)
    assert.equal(
      count(manager, 'softDrop'),
      2,
      'rest and fresh push re-arm down'
    )
  })
}

void test('blur requires both horizontal and down controls at rest before gameplay resumes [INP-2]', (t) => {
  const { manager, controller, pads, fire, tick } = setup(t)
  pads[0] = gamepad({ x: -1, pressed: ['down'] })
  controller.pollGamepads()
  fire('blur')
  manager.actions = []
  /** @type {PadOptions[]} */
  const rows1935 = [
    { pressed: ['down'] },
    { x: 1 },
    { pressed: ['left', 'down'] }
  ]
  for (const held of rows1935) {
    pads[0] = gamepad(held)
    controller.pollGamepads()
    tick(100)
    assert.deepEqual(
      manager.actions,
      [],
      'partial rest does not re-arm either input'
    )
  }
  pads[0] = gamepad()
  controller.pollGamepads()
  pads[0] = gamepad({ x: 1, pressed: ['down'] })
  controller.pollGamepads()
  tick(100)
  assert.equal(count(manager, 'moveRight'), 1)
  assert.equal(count(manager, 'softDrop'), 2)
})

void test('blur cannot soft drop the real falling piece before down returns to rest [INP-2]', (t) => {
  const { fire, pads, tick } = setup(t)
  const { game } = newGame({ factory: fixedFactory(PieceColors.cyan) })
  const controller = new InputController(
    game,
    { move() {}, press() {} },
    () => {}
  )
  pads[0] = gamepad({ y: 1 })
  controller.pollGamepads()
  tick(50)
  fire('blur')
  const row = game.currentTetromino.position.row
  controller.pollGamepads()
  tick(200)
  assert.equal(game.currentTetromino.position.row, row)
  pads[0] = gamepad()
  controller.pollGamepads()
  pads[0] = gamepad({ y: 1 })
  controller.pollGamepads()
  tick(50)
  assert.equal(game.currentTetromino.position.row, row + 1)
})
