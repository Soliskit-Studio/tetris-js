import { test } from 'node:test'
import assert from 'node:assert/strict'

import { GameState, PlayerAction } from '../public/game/gameState.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import { fixedFactory, newGame } from './helpers.js'
import { count, gamepad, setup } from './inputControllerHarness.js'

/** @typedef {import('./inputControllerHarness.js').FakeManager} FakeManager */
/** @typedef {import('./inputControllerHarness.js').PadButton} PadButton */
/** @typedef {import('./inputControllerHarness.js').PadOptions} PadOptions */

// Physical held controls: aliases and input sources keep their own identity.
void test('keyboard aliases stay held independently in either release order [B12] [INP-2]', (t) => {
  const { controller, key, manager, tick } = setup(t)
  /** @type {Array<[string, string, import('../public/game/gameState.js').PlayerActionValue]>} */
  const rows1981 = [
    ['KeyA', 'ArrowLeft', PlayerAction.moveLeft],
    ['ArrowLeft', 'KeyA', PlayerAction.moveLeft],
    ['KeyD', 'ArrowRight', PlayerAction.moveRight],
    ['ArrowRight', 'KeyD', PlayerAction.moveRight]
  ]
  for (const [first, second, action] of rows1981) {
    for (const release of [first, second]) {
      controller.releaseAllInput()
      manager.actions = []
      key(first)
      key(second)
      const timer = controller.movementTimer
      key(release, false)
      assert.equal(
        controller.movementTimer,
        timer,
        'same direction keeps its repeat position'
      )
      tick(200)
      assert.equal(
        count(manager, action),
        2,
        `${first}/${second}: surviving alias repeats`
      )
      key(release === first ? second : first, false)
      const stopped = manager.actions.length
      tick(200)
      assert.equal(manager.actions.length, stopped, 'last release stops')
    }
  }
})

void test('S and Down keep independent soft-drop holds in both release orders [B12] [INP-2]', (t) => {
  const { controller, key, manager, tick } = setup(t)
  for (const first of ['KeyS', 'ArrowDown']) {
    for (const release of ['KeyS', 'ArrowDown']) {
      controller.releaseAllInput()
      manager.actions = []
      const second = first === 'KeyS' ? 'ArrowDown' : 'KeyS'
      key(first)
      key(second)
      assert.equal(count(manager, 'softDrop'), 2, 'each fresh key drops once')
      const timer = controller.softDropTimer
      key(release, false)
      assert.equal(controller.softDropTimer, timer)
      tick(100)
      assert.equal(
        count(manager, 'softDrop'),
        4,
        'surviving key keeps steady drop'
      )
      key(release === first ? second : first, false)
      tick(100)
      assert.equal(count(manager, 'softDrop'), 4, 'final release stops')
    }
  }
})

void test('B12 three-key example falls back to newest remaining key, not fixed alias order [B12] [INP-2]', (t) => {
  const { controller, key, manager } = setup(t)
  key('KeyA')
  key('KeyD')
  key('ArrowLeft')
  key('ArrowLeft', false)
  assert.deepEqual(manager.actions, [
    PlayerAction.moveLeft,
    PlayerAction.moveRight,
    PlayerAction.moveLeft,
    PlayerAction.moveRight
  ])
  key('KeyD', false)
  assert.equal(controller.movement, PlayerAction.moveLeft)
  key('KeyA', false)
  assert.equal(controller.movement, null)
})

void test('releasing pad input restores the newest of two held keys in either order [B12] [INP-2]', (t) => {
  const { controller, key, manager } = setup(t)
  /** @type {Array<[string, string, import('../public/game/gameState.js').PlayerActionValue, number, PadButton[]]>} */
  const rows2059 = [
    ['KeyA', 'KeyD', PlayerAction.moveRight, -1, []],
    ['KeyD', 'KeyA', PlayerAction.moveLeft, 1, []],
    ['KeyA', 'KeyD', PlayerAction.moveRight, 0, ['left']],
    ['KeyD', 'KeyA', PlayerAction.moveLeft, 0, ['right']]
  ]
  for (const [first, second, expected, x, buttons] of rows2059) {
    controller.releaseAllInput()
    key(first)
    key(second)
    controller.processInput(new Set(buttons), x, 0)
    manager.actions = []
    controller.processInput(new Set(), 0, 0)
    assert.deepEqual(manager.actions, [expected])
  }
})

void test('pad buttons obey newest press and restore surviving direction in either order [B12] [INP-4]', (t) => {
  const { controller, manager } = setup(t)
  /** @type {Array<[PadButton, PadButton, import('../public/game/gameState.js').PlayerActionValue, import('../public/game/gameState.js').PlayerActionValue]>} */
  const rows2077 = [
    ['left', 'right', PlayerAction.moveLeft, PlayerAction.moveRight],
    ['right', 'left', PlayerAction.moveRight, PlayerAction.moveLeft]
  ]
  for (const [first, second, firstAction, secondAction] of rows2077) {
    controller.releaseAllInput()
    manager.actions = []
    controller.processInput(new Set([first]), 0, 0)
    controller.processInput(new Set([first, second]), 0, 0)
    controller.processInput(new Set([first]), 0, 0)
    assert.deepEqual(manager.actions, [firstAction, secondAction, firstAction])
    controller.processInput(new Set(), 0, 0)
    assert.equal(controller.movement, null)
  }
})

void test('stick and pad same-direction holds survive either release and do not restart DAS [B12] [INP-4]', (t) => {
  const { controller, manager, tick } = setup(t)
  /** @type {Array<[number, PadButton, import('../public/game/gameState.js').PlayerActionValue]>} */
  const rows2094 = [
    [-1, 'left', PlayerAction.moveLeft],
    [1, 'right', PlayerAction.moveRight]
  ]
  for (const [x, button, action] of rows2094) {
    for (const releaseStick of [false, true]) {
      controller.releaseAllInput()
      manager.actions = []
      controller.processInput(new Set(), x, 0)
      controller.processInput(new Set([button]), x, 0)
      const timer = controller.movementTimer
      controller.processInput(
        new Set(releaseStick ? [button] : []),
        releaseStick ? 0 : x,
        0
      )
      assert.equal(controller.movementTimer, timer)
      tick(200)
      assert.equal(count(manager, action), 2)
      controller.processInput(new Set(), 0, 0)
      tick(200)
      assert.equal(count(manager, action), 2)
    }
  }
})

void test('new stick direction wins against a held pad and releasing it restores the pad [B12] [INP-4]', (t) => {
  const { controller, manager } = setup(t)
  controller.processInput(new Set(['left']), 0, 0)
  controller.processInput(new Set(['left']), 1, 0)
  controller.processInput(new Set(['left']), -1, 0)
  controller.processInput(new Set(['left']), 1, 0)
  controller.processInput(new Set(['left']), 0, 0)
  assert.deepEqual(manager.actions, [
    PlayerAction.moveLeft,
    PlayerAction.moveRight,
    PlayerAction.moveLeft,
    PlayerAction.moveRight,
    PlayerAction.moveLeft
  ])
})

void test('all four soft-drop controls survive unrelated releases without timer restart [B12] [INP-2]', (t) => {
  const { controller, key, manager, tick } = setup(t)
  key('KeyS')
  key('ArrowDown')
  controller.processInput(new Set(['down']), 0, -1)
  const timer = controller.softDropTimer
  key('KeyS', false)
  key('ArrowDown', false)
  controller.processInput(new Set(), 0, -1)
  assert.equal(controller.softDropTimer, timer)
  tick(100)
  assert.equal(count(manager, 'softDrop'), 4)
  controller.processInput(new Set(), 0, 0)
  tick(100)
  assert.equal(count(manager, 'softDrop'), 4)
})

void test('confirmation preserves left-first navigation for mixed pad controls and spends their holds [STA-1] [INP-4]', (t) => {
  const { controller, manager, key, tick } = setup(t)
  manager.state = GameState.paused
  manager.isConfirmingNewGame = true
  controller.processInput(new Set(['left', 'right', 'down']), 1, -1)
  assert.deepEqual(manager.actions, ['move -1'])
  manager.state = GameState.playing
  manager.isConfirmingNewGame = false
  manager.actions = []
  key('KeyD', false)
  controller.processInput(new Set(['left', 'right', 'down']), 1, -1)
  tick(400)
  assert.deepEqual(manager.actions, [], 'dialog holds cannot revive gameplay')
})

void test('disconnect preserves confirmation selection for unchanged mixed pad holds [STA-1] [INP-4]', (t) => {
  const { controller, manager, fire, pads } = setup(t)
  manager.state = GameState.paused
  manager.isConfirmingNewGame = true
  /** @type {PadOptions[]} */
  const rows2171 = [
    {},
    { x: -0.5 },
    { x: 0.5 },
    { x: -1 },
    { x: 1 },
    { pressed: ['left'] },
    { pressed: ['right'] },
    { pressed: ['left', 'right'] },
    { x: -1, pressed: ['right'] },
    { x: 1, pressed: ['left'] }
  ]
  for (const input of rows2171) {
    controller.releaseAllInput()
    pads[0] = gamepad(input)
    controller.pollGamepads()
    manager.actions = []
    fire('gamepaddisconnected')
    controller.pollGamepads()
    controller.pollGamepads()
    assert.deepEqual(
      manager.actions,
      [],
      'unchanged surviving holds do not select'
    )
    pads[0] = gamepad()
    controller.pollGamepads()
    pads[0] = gamepad({ pressed: ['right'] })
    controller.pollGamepads()
    controller.pollGamepads()
    assert.deepEqual(manager.actions, ['move 1'], 'fresh push selects once')
  }
  // Probe the snapshot before any unchanged or neutral poll overwrites it.
  /** @type {Array<[number, PadButton, string]>} */
  const rows2203 = [
    [0, 'right', 'move 1'],
    [-0.5, 'left', 'move -1'],
    [0.5, 'right', 'move 1']
  ]
  for (const [x, direction, expected] of rows2203) {
    controller.releaseAllInput()
    pads[0] = gamepad({ x })
    controller.pollGamepads()
    manager.actions = []
    fire('gamepaddisconnected')
    pads[0] = gamepad({ pressed: [direction] })
    controller.pollGamepads()
    controller.pollGamepads()
    assert.deepEqual(
      manager.actions,
      [expected],
      `snapshot ${String(x)}: fresh push selects once`
    )
  }
})

void test('duplicate physical key presses preserve priority and elapsed repeat timing [B12] [INP-2]', (t) => {
  const { manager, key, tick } = setup(t)
  key('KeyA')
  key('KeyD')
  tick(100)
  key('KeyA', true, { repeat: true })
  key('KeyA')
  assert.deepEqual(manager.actions, [
    PlayerAction.moveLeft,
    PlayerAction.moveRight
  ])
  tick(70)
  assert.deepEqual(
    manager.actions,
    [PlayerAction.moveLeft, PlayerAction.moveRight, PlayerAction.moveRight],
    'the original DAS fires, not a restarted delay'
  )
  key('KeyD', false)
  assert.equal(
    manager.actions.at(-1),
    PlayerAction.moveLeft,
    'release restores older held key'
  )
  key('KeyA', false)
  key('KeyA')
  assert.equal(
    count(manager, PlayerAction.moveLeft),
    3,
    'fresh press works after release'
  )
  key('KeyS')
  tick(20)
  key('KeyS', true, { repeat: true })
  key('KeyS')
  assert.equal(
    count(manager, 'softDrop'),
    1,
    'duplicate non-repeat down does not drop twice'
  )
  tick(30)
  assert.equal(
    count(manager, 'softDrop'),
    2,
    'original drop interval continues without restart'
  )
  key('KeyS', false)
  key('KeyS')
  assert.equal(count(manager, 'softDrop'), 3, 'fresh drop after release')
})

void test('confirmation stick threshold stays neutral at both boundary values [STA-1] [INP-4]', (t) => {
  const { controller, manager } = setup(t)
  manager.state = GameState.paused
  manager.isConfirmingNewGame = true
  /** @type {Array<[number, string[]]>} */
  const rows2278 = [
    [-0.5, []],
    [0.5, []],
    [1, ['move 1']],
    [-1, ['move -1']]
  ]
  for (const [x, expected] of rows2278) {
    controller.releaseAllInput()
    manager.actions = []
    controller.processInput(new Set(), x, 0)
    controller.processInput(new Set(), x, 0)
    assert.deepEqual(manager.actions, expected)
  }
})

void test('fresh controls in real pause-resume and game-over restart polls remain spent [STA-2] [INP-4]', (t) => {
  const { controller, manager, key, tick } = setup(t)
  const original = manager.handleAction
  manager.handleAction =
    /** @this {FakeManager} @param {string} action */ function (action) {
      original.call(this, action)
      if (action === PlayerAction.newGame && this.state === GameState.gameOver)
        this.state = GameState.playing
    }
  manager.togglePause = /** @this {FakeManager} */ function () {
    this.actions.push('togglePause')
    this.state =
      this.state === GameState.paused ? GameState.playing : GameState.paused
  }
  /** @type {Array<[import('../public/game/gameState.js').GameStateValue, PadButton, import('../public/game/gameState.js').PlayerActionValue | 'togglePause']>} */
  const rows2305 = [
    [GameState.paused, 'menu', 'togglePause'],
    [GameState.gameOver, 'view', PlayerAction.newGame]
  ]
  for (const [mode, button, action] of rows2305) {
    controller.releaseAllInput()
    manager.actions = []
    manager.state = mode
    controller.processInput(new Set([button, 'left', 'down']), -1, -1)
    key('KeyD', false)
    key('KeyS', false)
    tick(200)
    assert.deepEqual(manager.actions, [action])
    controller.processInput(new Set(), 0, 0)
    controller.processInput(new Set(['left', 'down']), -1, -1)
    tick(50)
    assert.ok(count(manager, PlayerAction.moveLeft) > 0)
    assert.ok(count(manager, 'softDrop') > 0)
  }
})

void test('Menu pause cannot admit simultaneous fresh move or down holds after resume [STA-2] [INP-4]', (t) => {
  const { controller, manager, key, tick } = setup(t)
  manager.togglePause = /** @this {FakeManager} */ function () {
    this.actions.push('togglePause')
    this.state =
      this.state === GameState.paused ? GameState.playing : GameState.paused
  }
  controller.processInput(new Set(['menu', 'right', 'down']), 1, -1)
  assert.equal(manager.state, GameState.paused)
  controller.processInput(new Set(['right', 'down']), 1, -1)
  controller.processInput(new Set(['menu', 'right', 'down']), 1, -1)
  assert.equal(manager.state, GameState.playing)
  manager.actions = []
  key('KeyA', false)
  key('KeyS', false)
  controller.processInput(new Set(['right', 'down']), 1, -1)
  tick(200)
  assert.deepEqual(manager.actions, [])
  controller.processInput(new Set(), 0, 0)
  controller.processInput(new Set(['right', 'down']), 1, -1)
  tick(50)
  assert.equal(count(manager, PlayerAction.moveRight), 1)
  assert.equal(count(manager, 'softDrop'), 1)
})

void test('releasing all input allows the same physical stick to start fresh [INP-2] [INP-4]', (t) => {
  const { controller, manager, fire, tick } = setup(t)
  controller.processInput(new Set(), -1, 0)
  controller.releaseAllInput()
  manager.actions = []
  controller.processInput(new Set(), -1, 0)
  assert.deepEqual(manager.actions, [PlayerAction.moveLeft])
  fire('blur')
  manager.actions = []
  controller.processInput(new Set(), -1, 0)
  tick(200)
  assert.deepEqual(manager.actions, [])
  controller.processInput(new Set(), 0, 0)
  controller.processInput(new Set(), -1, 0)
  assert.deepEqual(manager.actions, [PlayerAction.moveLeft])
})

void test('a paused movement attempt cannot schedule or send an action [STA-2] [INP-2]', (t) => {
  const { controller, manager, tick } = setup(t)
  manager.state = GameState.paused
  controller.startMoving(PlayerAction.moveLeft)
  tick(200)
  assert.deepEqual(manager.actions, [])
})

// These controlled duplicate sequences are robustness inputs, not OS-frequency claims.
void test('held movement and soft-drop duplicates stay spent across Menu pause until release [STA-2] [INP-2]', (t) => {
  const { controller, manager, key, tick } = setup(t)
  manager.togglePause = /** @this {FakeManager} */ function () {
    this.state =
      this.state === GameState.playing ? GameState.paused : GameState.playing
  }
  /** @type {Array<[string, import('../public/game/gameState.js').PlayerActionValue | 'softDrop', number]>} */
  const rows2382 = [
    ['KeyA', PlayerAction.moveLeft, 167],
    ['ArrowLeft', PlayerAction.moveLeft, 167],
    ['KeyD', PlayerAction.moveRight, 167],
    ['ArrowRight', PlayerAction.moveRight, 167],
    ['KeyS', 'softDrop', 50],
    ['ArrowDown', 'softDrop', 50]
  ]
  for (const [code, action, interval] of rows2382) {
    for (const firstDownWhilePaused of [false, true]) {
      controller.releaseAllInput()
      manager.state = GameState.playing
      if (!firstDownWhilePaused) key(code)
      controller.processInput(new Set(['menu']), 0, 0)
      assert.equal(manager.state, GameState.paused)
      controller.processInput(new Set(), 0, 0)
      if (firstDownWhilePaused) key(code)
      controller.processInput(new Set(['menu']), 0, 0)
      assert.equal(manager.state, GameState.playing)
      manager.actions = []
      // Unrelated keyup must not revive a paused active hold (mutant175).
      key(action === PlayerAction.moveRight ? 'KeyA' : 'KeyD', false)
      tick(200)
      assert.deepEqual(
        manager.actions,
        [],
        `${code}: paused hold remains inactive`
      )
      key(code)
      assert.deepEqual(
        manager.actions,
        [],
        `${code}: duplicate without repeat stays spent`
      )
      tick(200)
      assert.deepEqual(
        manager.actions,
        [],
        `${code}: duplicate without repeat cannot arm movement or drop`
      )
      key(code, true, { repeat: true })
      key(code)
      tick(200)
      assert.deepEqual(manager.actions, [], `${code}: duplicate stays spent`)
      key(code, false)
      key(code)
      assert.deepEqual(manager.actions, [action], `${code}: real fresh press`)
      tick(interval)
      assert.deepEqual(
        manager.actions,
        [action, action],
        `${code}: fresh repeat timing`
      )
    }
  }
})

void test('Game Over callback spends held keyboard controls through real New Game restart [STA-2] [INP-2]', (t) => {
  const { controller, key, tick } = setup(t)
  /** @type {{ game?: import('../public/game/gameManager.js').GameManager }} */
  const observed = {}
  const { game } = newGame({
    factory: fixedFactory(PieceColors.cyan),
    onChange() {
      // Same wiring as public/script.js engineChanged, not a state shortcut.
      if (observed.game?.state === GameState.gameOver)
        controller.releaseForPause()
    }
  })
  observed.game = game
  controller.gameManager = game
  /** @type {string[]} */
  const actions = []
  const handleAction = game.handleAction.bind(game)
  game.handleAction = (action) => {
    actions.push(action)
    handleAction(action)
  }
  const softDrop = game.softDrop.bind(game)
  game.softDrop = () => {
    actions.push('softDrop')
    softDrop()
  }
  /** @type {Array<[string, import('../public/game/gameState.js').PlayerActionValue | 'softDrop', number]>} */
  const rows2462 = [
    ['KeyA', PlayerAction.moveLeft, 167],
    ['ArrowLeft', PlayerAction.moveLeft, 167],
    ['KeyD', PlayerAction.moveRight, 167],
    ['ArrowRight', PlayerAction.moveRight, 167],
    ['KeyS', 'softDrop', 50],
    ['ArrowDown', 'softDrop', 50]
  ]
  for (const [code, action, interval] of rows2462) {
    for (const firstDownWhileOver of [false, true]) {
      controller.releaseAllInput()
      if (!firstDownWhileOver) key(code)
      // Repeated legal hard drops top out this deterministic narrow stack.
      for (
        let drops = 0;
        drops < 100 && game.state === GameState.playing;
        drops++
      )
        game.handleAction(PlayerAction.drop)
      assert.equal(
        game.state,
        GameState.gameOver,
        'legal drops reach Game Over'
      )
      if (firstDownWhileOver) key(code)
      controller.processInput(new Set(['view']), 0, 0)
      assert.equal(
        game.state,
        GameState.playing,
        'New Game from Game Over starts play'
      )
      controller.processInput(new Set(), 0, 0)
      actions.length = 0
      key(action === PlayerAction.moveRight ? 'KeyA' : 'KeyD', false)
      key(code, true, { repeat: true })
      key(code)
      tick(200)
      assert.deepEqual(
        actions,
        [],
        `${code}: restart cannot revive a spent key`
      )
      key(code, false)
      key(code)
      assert.deepEqual(
        actions,
        [action],
        `${code}: release and fresh press works`
      )
      tick(interval)
      assert.deepEqual(
        actions,
        [action, action],
        `${code}: original repeat cadence`
      )
    }
  }
})

void test('full input reset and controller disconnect keep keyboard downs fresh [INP-2] [INP-4]', (t) => {
  const { controller, manager, key, fire, pads } = setup(t)
  for (const reset of ['full', 'disconnect-survivor', 'disconnect-last']) {
    controller.releaseAllInput()
    key('KeyA')
    key('KeyS')
    if (reset === 'full') controller.releaseAllInput()
    else {
      pads[0] = reset === 'disconnect-survivor' ? gamepad() : null
      fire('gamepaddisconnected')
    }
    manager.actions = []
    key('KeyA')
    key('KeyS')
    assert.deepEqual(
      manager.actions,
      [PlayerAction.moveLeft, 'softDrop'],
      `${reset}: next downs fresh without keyup`
    )
    key('KeyA', false)
    key('KeyS', false)
  }
})
