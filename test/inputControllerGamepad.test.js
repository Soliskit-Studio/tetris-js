import { test } from 'node:test'
import assert from 'node:assert/strict'

import { GameState, PlayerAction } from '../public/game/gameState.js'
import { InputController } from '../public/game/inputController.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import { fixedFactory, newGame } from './helpers.js'
import { present } from './json.js'
import { count, gamepad, setup } from './inputControllerHarness.js'

/** @typedef {import('./inputControllerHarness.js').PadButton} PadButton */
/** @typedef {import('./inputControllerHarness.js').PadOptions} PadOptions */

// Gamepad

void test('gamepad buttons trigger their action on press, not while held [INP-4]', (t) => {
  const { manager, controller, pads } = setup(t)
  /** @type {Array<[PadButton, import('../public/game/gameState.js').PlayerActionValue]>} */
  const buttons = [
    ['a', PlayerAction.drop],
    ['up', PlayerAction.drop],
    ['b', PlayerAction.rotate],
    ['rb', PlayerAction.rotate],
    ['lb', PlayerAction.rotateCounterclockwise],
    ['x', PlayerAction.hold],
    ['y', PlayerAction.continueGame],
    ['view', PlayerAction.newGame]
  ]
  for (const [button, action] of buttons) {
    manager.actions = []
    pads[0] = gamepad({ pressed: [button] })
    controller.pollGamepads()
    controller.pollGamepads()
    assert.deepEqual(manager.actions, [action], `${button} held`)
    pads[0] = gamepad()
    controller.pollGamepads()
    pads[0] = gamepad({ pressed: [button] })
    controller.pollGamepads()
    assert.deepEqual(
      manager.actions,
      [action, action],
      `${button} pressed again`
    )
    pads[0] = gamepad()
    controller.pollGamepads()
  }
})

void test('two buttons for the same action pressed together act once [INP-4]', (t) => {
  const { manager, controller, pads } = setup(t)
  pads[0] = gamepad({ pressed: ['a', 'up', 'b', 'rb', 'lb'] })
  controller.pollGamepads()
  assert.deepEqual(manager.actions, [
    PlayerAction.rotate,
    PlayerAction.rotateCounterclockwise,
    PlayerAction.drop
  ])
})

void test('Menu and View act alone: other buttons pressed at the same moment do nothing, and Menu wins over View [INP-4]', (t) => {
  const { manager, controller, pads } = setup(t)
  /**
   * @param {import('../public/game/gameState.js').GameStateValue} state
   * @param {PadButton[]} buttons
   */
  const press = (state, buttons) => {
    manager.state = state
    manager.actions = []
    pads[0] = gamepad({ pressed: buttons })
    controller.pollGamepads()
    pads[0] = gamepad()
    controller.pollGamepads()
    controller.stopMoving()
    return manager.actions
  }
  /** @type {PadButton[]} */
  const others = ['a', 'b', 'x', 'y', 'lb', 'rb', 'up']
  assert.deepEqual(
    press(GameState.gameOver, ['menu', ...others]),
    [PlayerAction.newGame],
    "A cannot hard drop the new game's first piece"
  )
  assert.deepEqual(press(GameState.playing, ['menu', ...others]), [
    'togglePause'
  ])
  assert.deepEqual(
    press(GameState.paused, ['view', ...others]),
    [PlayerAction.newGame],
    'nothing cancels the question just asked'
  )
  assert.deepEqual(press(GameState.paused, ['menu', 'view']), ['togglePause'])
  assert.deepEqual(
    press(GameState.gameOver, ['menu', 'view']),
    [PlayerAction.newGame],
    'one new game, not two'
  )
  // A direction held at Game Over is spent until a fresh push.
  assert.deepEqual(press(GameState.gameOver, ['menu', 'left']), [
    PlayerAction.newGame
  ])
})

void test('View and A pressed together on the pause screen leave the New Game question open [INP-4] [STA-1]', (t) => {
  const { pads } = setup(t)
  const { game } = newGame({ factory: fixedFactory(PieceColors.cyan) })
  const controller = new InputController(
    game,
    { move() {}, press() {} },
    () => {}
  )
  game.togglePause()
  pads[0] = gamepad({ pressed: ['view', 'a'] })
  controller.pollGamepads()
  assert.equal(game.state, GameState.paused)
  assert.equal(game.isConfirmingNewGame, true)
})

void test('the menu button pauses during play and starts a new game at game over [INP-4]', (t) => {
  const { manager, controller, pads } = setup(t)
  pads[0] = gamepad({ pressed: ['menu'] })
  controller.pollGamepads()
  assert.deepEqual(manager.actions, ['togglePause'])
  pads[0] = gamepad()
  controller.pollGamepads()
  manager.state = GameState.gameOver
  pads[0] = gamepad({ pressed: ['menu'] })
  controller.pollGamepads()
  assert.deepEqual(manager.actions, ['togglePause', PlayerAction.newGame])
})

void test('while the pause screen asks to confirm New Game, left and right move between its buttons, A presses the selected one, B cancels, and nothing else on the gamepad acts [STA-1] [INP-4]', (t) => {
  const { manager, controller, pads, tick } = setup(t)
  manager.state = GameState.paused
  manager.isConfirmingNewGame = true
  /** @param {PadOptions} state */
  const poll = (state = {}) => {
    pads[0] = gamepad(state)
    controller.pollGamepads()
  }
  /** @type {PadButton[]} */
  const pollButtons = ['x', 'y', 'view', 'menu', 'lb', 'rb', 'up', 'down']
  for (const button of pollButtons) {
    poll({ pressed: [button] })
    poll()
  }
  poll({ y: -1 })
  tick(500)
  poll()
  assert.deepEqual(manager.actions, [], 'nothing else acts')
  // Once per push, on the directional pad or the stick, however long it is held.
  poll({ pressed: ['right'] })
  poll({ pressed: ['right'] })
  tick(500)
  poll({ pressed: ['right'] })
  poll()
  poll({ x: -1 })
  poll({ x: -0.9 })
  poll()
  assert.deepEqual(manager.actions, ['move 1', 'move -1'])
  manager.actions = []
  poll({ pressed: ['a'] })
  assert.deepEqual(manager.actions, ['press'], 'A presses the selected button')
  poll({ pressed: ['a', 'b'] })
  assert.deepEqual(
    manager.actions,
    ['press', 'cancelNewGame'],
    'B cancels, and A held from before does not press again'
  )
  poll()
  // A push still held as the question closes does not then move a piece.
  poll({ pressed: ['right'] })
  manager.isConfirmingNewGame = false
  manager.state = GameState.playing
  manager.actions = []
  poll({ pressed: ['right'] })
  assert.deepEqual(manager.actions, [])
  poll()
  poll({ pressed: ['right'] })
  assert.deepEqual(
    manager.actions,
    [PlayerAction.moveRight],
    'a new push moves it'
  )
})

void test('the stick moves left and right with the same auto repeat as the keyboard [INP-4]', (t) => {
  const { manager, controller, pads, tick } = setup(t)
  pads[0] = gamepad({ x: -1 })
  controller.pollGamepads()
  assert.equal(count(manager, PlayerAction.moveLeft), 1)
  controller.pollGamepads() // still held: no extra move
  tick(167)
  assert.equal(count(manager, PlayerAction.moveLeft), 2)
  pads[0] = gamepad({ x: 0.2 }) // inside the dead zone
  controller.pollGamepads()
  tick(1000)
  assert.equal(count(manager, PlayerAction.moveLeft), 2)
  pads[0] = gamepad({ x: 0.9 })
  controller.pollGamepads()
  assert.equal(count(manager, PlayerAction.moveRight), 1)
})

void test('letting go of the directional pad goes back to a move key still held [INP-2] [INP-4]', (t) => {
  const { manager, controller, key, pads } = setup(t)
  key('KeyA')
  pads[0] = gamepad({ pressed: ['right'] })
  controller.pollGamepads()
  pads[0] = gamepad()
  controller.pollGamepads()
  assert.deepEqual(manager.actions, [
    PlayerAction.moveLeft,
    PlayerAction.moveRight,
    PlayerAction.moveLeft
  ])
})

void test('pushing the stick down soft drops every 50ms, up does nothing [INP-4]', (t) => {
  const { manager, controller, pads, tick } = setup(t)
  pads[0] = gamepad({ y: -1 }) // browser axes: up is negative
  controller.pollGamepads()
  tick(500)
  assert.equal(count(manager, 'softDrop'), 0)
  pads[0] = gamepad({ y: 1 })
  controller.pollGamepads()
  tick(50)
  assert.equal(count(manager, 'softDrop'), 1)
  tick(100)
  assert.equal(count(manager, 'softDrop'), 3)
  pads[0] = gamepad()
  controller.pollGamepads()
  tick(500)
  assert.equal(count(manager, 'softDrop'), 3)
})

void test('soft drop stops once the game is no longer playing [INP-4]', (t) => {
  const { manager, controller, pads, tick } = setup(t)
  pads[0] = gamepad({ y: 1 })
  controller.pollGamepads()
  tick(50)
  manager.state = GameState.paused
  tick(500)
  assert.equal(count(manager, 'softDrop'), 1)
  assert.equal(
    controller.softDropTimer,
    undefined,
    'the timer itself is stopped, not left ticking'
  )
})

void test('a resting stick does not cancel keyboard movement [INP-4]', (t) => {
  const { manager, controller, key, pads, tick } = setup(t)
  pads[0] = gamepad()
  key('KeyA')
  for (let i = 0; i < 10; i++) controller.pollGamepads()
  tick(200)
  assert.equal(count(manager, PlayerAction.moveLeft), 2)
})

void test('a resting stick does not cancel the soft drop key, and the stick keeps it going after the key is let go [INP-2] [INP-4]', (t) => {
  const { manager, controller, key, pads, tick } = setup(t)
  pads[0] = gamepad()
  key('KeyS')
  for (let i = 0; i < 5; i++) controller.pollGamepads()
  tick(100)
  assert.equal(count(manager, 'softDrop'), 3)
  pads[0] = gamepad({ y: 1 })
  controller.pollGamepads()
  key('KeyS', false)
  tick(100)
  assert.equal(count(manager, 'softDrop'), 5)
  pads[0] = gamepad()
  controller.pollGamepads()
  tick(500)
  assert.equal(count(manager, 'softDrop'), 5)
})

void test('after disconnecting with the stick down, the soft drop key works on its own [INP-4]', (t) => {
  const { manager, controller, fire, key, pads, tick } = setup(t)
  pads[0] = gamepad({ y: 1 })
  controller.pollGamepads()
  fire('gamepaddisconnected')
  controller.pollGamepads()
  controller.pollGamepads()
  key('KeyS')
  key('KeyS', false)
  tick(500)
  assert.equal(count(manager, 'softDrop'), 1)
})

void test('disconnecting the gamepad releases the stick [INP-4]', (t) => {
  const { manager, controller, fire, pads, tick } = setup(t)
  pads[0] = gamepad({ y: 1 })
  controller.pollGamepads()
  fire('gamepaddisconnected')
  controller.pollGamepads()
  controller.pollGamepads()
  tick(500)
  assert.equal(count(manager, 'softDrop'), 0)
})

void test('polling with no gamepad, or an empty slot, does nothing [INP-4]', (t) => {
  const { manager, controller, pads } = setup(t)
  controller.pollGamepads()
  pads[0] = null
  pads[1] = { ...gamepad({ pressed: ['a'] }), connected: false }
  controller.pollGamepads()
  assert.deepEqual(manager.actions, [])
})

void test('gamepads are polled on every animation frame [INP-4]', (t) => {
  const { manager, frames, pads } = setup(t)
  assert.equal(frames.length, 1, 'polling starts right away')
  pads[0] = gamepad({ pressed: ['b'] })
  present(frames.shift())()
  assert.deepEqual(manager.actions, [PlayerAction.rotate])
  assert.equal(frames.length, 1, 'and schedules the next poll')
})

void test('polling stops while no gamepad is connected and starts again when one connects [INP-4] [DSP-3]', (t) => {
  const { manager, fire, frames, pads } = setup(t)
  present(frames.shift())()
  assert.equal(frames.length, 0, 'no gamepad: no more polls')
  fire('gamepadconnected')
  fire('gamepadconnected')
  assert.equal(frames.length, 1, 'one polling loop however many connect')
  pads[0] = gamepad({ pressed: ['b'] })
  present(frames.shift())()
  assert.deepEqual(manager.actions, [PlayerAction.rotate])
  assert.equal(frames.length, 1, 'keeps polling while connected')
  pads[0] = { ...gamepad(), connected: false }
  present(frames.shift())()
  assert.equal(frames.length, 0, 'stops after the last one disconnects')
  fire('gamepadconnected')
  assert.equal(frames.length, 1, 'and can start again')
})

void test('an error while reading the gamepad never stops polling [SAF-5]', (t) => {
  const { manager, frames, pads, problems } = setup(t)
  const logged = t.mock.method(console, 'error', () => {})
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      getGamepads: () => {
        throw new Error('gamepad failure')
      }
    },
    configurable: true,
    writable: true
  })
  present(frames.shift())()
  assert.equal(logged.mock.callCount(), 1)
  assert.deepEqual(problems, ['controller'], 'the player is told [U2]')
  const loggedArgs = present(logged.mock.calls[0]).arguments
  assert.equal(loggedArgs[0], 'Tetris gamepad error:')
  /** @type {unknown} */
  const loggedError = loggedArgs[1]
  // Nullish and primitive values are rejected here; the old .message read
  // threw a TypeError on nullish and read undefined from primitives.
  assert.ok(typeof loggedError === 'object' && loggedError !== null)
  assert.equal(Reflect.get(loggedError, 'message'), 'gamepad failure')
  assert.equal(frames.length, 1, 'the next poll is still scheduled')
  Object.defineProperty(globalThis, 'navigator', {
    value: { getGamepads: () => pads },
    configurable: true,
    writable: true
  })
  pads[0] = gamepad({ pressed: ['a'] })
  present(frames.shift())()
  assert.deepEqual(manager.actions, [PlayerAction.drop])
})

void test('releasing left while right is still held moves right again [INP-2]', (t) => {
  const { manager, key } = setup(t)
  key('KeyD')
  key('KeyA')
  key('KeyA', false)
  assert.deepEqual(manager.actions, [
    PlayerAction.moveRight,
    PlayerAction.moveLeft,
    PlayerAction.moveRight
  ])
})

void test('pressing a direction that is already moving does not add an extra move [INP-2] [INP-4]', (t) => {
  const { manager, controller, key, pads } = setup(t)
  pads[0] = gamepad({ x: -1 })
  controller.pollGamepads()
  key('KeyA')
  assert.deepEqual(manager.actions, [PlayerAction.moveLeft])
})

void test('holding the stick down keeps one steady soft drop [INP-4]', (t) => {
  const { manager, controller, pads, tick } = setup(t)
  pads[0] = gamepad({ y: 1 })
  for (let i = 0; i < 5; i++) controller.pollGamepads()
  tick(100)
  assert.equal(count(manager, 'softDrop'), 2)
})

void test('a gamepad without a stick does nothing [INP-4]', (t) => {
  const { manager, controller, pads } = setup(t)
  pads[0] = { ...gamepad(), axes: [] }
  assert.equal(controller.pollGamepads(), true)
  assert.deepEqual(manager.actions, [])
})

void test('the first connected gamepad is used, skipping empty and disconnected slots [INP-4]', (t) => {
  const { manager, controller, pads } = setup(t)
  pads[0] = null
  pads[1] = { ...gamepad({ pressed: ['a'] }), connected: false }
  pads[2] = gamepad({ pressed: ['b'] })
  controller.pollGamepads()
  assert.deepEqual(manager.actions, [PlayerAction.rotate])
})

void test('a gamepad with fewer buttons than the standard layout still works [INP-4]', (t) => {
  const { manager, controller, pads } = setup(t)
  pads[0] = {
    connected: true,
    buttons: [{ pressed: true }, { pressed: false }],
    axes: [0, 0]
  }
  controller.pollGamepads()
  assert.deepEqual(manager.actions, [PlayerAction.drop])
})

void test('the stick does nothing until pushed past halfway [INP-4]', (t) => {
  const { manager, controller, pads, tick } = setup(t)
  /** @type {Array<[number, number]>} */
  const rows830 = [
    [-0.5, 0],
    [0.5, 0],
    [0, 0.5]
  ]
  for (const [x, y] of rows830) {
    pads[0] = gamepad({ x, y })
    controller.pollGamepads()
  }
  tick(500)
  assert.deepEqual(manager.actions, [])
})

void test('letting the stick return to the middle goes back to a move key still held [INP-2] [INP-4]', (t) => {
  const { manager, controller, key, pads, tick } = setup(t)
  key('KeyA')
  pads[0] = gamepad({ x: 1 })
  controller.pollGamepads()
  pads[0] = gamepad()
  controller.pollGamepads()
  assert.deepEqual(manager.actions, [
    PlayerAction.moveLeft,
    PlayerAction.moveRight,
    PlayerAction.moveLeft
  ])
  tick(167)
  assert.equal(count(manager, PlayerAction.moveLeft), 3, 'still repeating left')
})

void test('polling a resting stick never starts a move on its own, even with a key still held [INP-2] [INP-4]', (t) => {
  const { manager, controller, key, pads, tick } = setup(t)
  pads[0] = gamepad()
  key('KeyA')
  manager.state = GameState.paused
  tick(200) // the repeat notices the pause and stops
  manager.state = GameState.playing
  for (let i = 0; i < 10; i++) controller.pollGamepads()
  tick(200)
  assert.equal(count(manager, PlayerAction.moveLeft), 1)
})

void test('releasing a move key goes back to the stick while it is still pushed [INP-2] [INP-4]', (t) => {
  const { manager, controller, key, pads, tick } = setup(t)
  pads[0] = gamepad({ x: -1 })
  controller.pollGamepads()
  key('KeyD')
  key('KeyD', false)
  assert.deepEqual(manager.actions, [
    PlayerAction.moveLeft,
    PlayerAction.moveRight,
    PlayerAction.moveLeft
  ])
  tick(167)
  assert.equal(count(manager, PlayerAction.moveLeft), 3, 'still repeating left')
})

void test('after a pause stops a held key repeating, the stick can move the piece again [INP-2] [INP-4]', (t) => {
  const { manager, controller, key, pads, tick } = setup(t)
  key('KeyD')
  manager.state = GameState.paused
  tick(200) // the repeat notices the pause and stops
  manager.state = GameState.playing
  pads[0] = gamepad({ x: 1 })
  controller.pollGamepads()
  assert.deepEqual(manager.actions, [
    PlayerAction.moveRight,
    PlayerAction.moveRight
  ])
})

// Rumble

/** @param {() => Promise<unknown>} [answer] */
function fakeActuator(answer = () => Promise.resolve('complete')) {
  /** @type {unknown[][]} */
  const played = []
  return {
    played,
    /** @param {unknown[]} effect */
    playEffect(...effect) {
      played.push(effect)
      return answer()
    }
  }
}

void test('each moment has its own rumble, stronger and longer for more lines [INP-7]', (t) => {
  const { controller, pads, tick } = setup(t)
  const vibrationActuator = fakeActuator()
  pads[0] = { ...gamepad({ x: 1 }), vibrationActuator }
  for (const [
    moment,
    duration,
    strongMagnitude,
    weakMagnitude
  ] of /** @type {const} */ ([
    ['lock', 60, 0, 0.5],
    ['hardDrop', 90, 0.5, 0.5],
    ['oneLine', 150, 0.6, 0.6],
    ['twoLines', 200, 0.7, 0.7],
    ['threeLines', 250, 0.8, 0.8],
    ['fourLines', 400, 1, 1],
    ['gameOver', 600, 1, 0.5]
  ])) {
    controller.pollGamepads()
    tick(200)
    controller.rumble(moment)
    assert.deepEqual(vibrationActuator.played.splice(0), [
      ['dual-rumble', { duration, strongMagnitude, weakMagnitude }]
    ])
  }
})

void test('only a piece played with the gamepad rumbles [INP-7]', (t) => {
  const { controller, pads, fire, tick } = setup(t)
  const vibrationActuator = fakeActuator()
  /** @param {PadOptions} [state] */
  const poll = (state) => {
    pads[0] = { ...gamepad(state), vibrationActuator }
    controller.pollGamepads()
  }
  /** @param {string} message @param {number} times */
  const rumbles = (message, times) => {
    controller.rumble('lock')
    assert.equal(vibrationActuator.played.splice(0).length, times, message)
  }
  poll()
  rumbles('a gamepad nobody has touched stays still', 0)
  poll({ pressed: ['b'] })
  poll()
  rumbles('a button', 1)
  rumbles('the next piece, played another way', 0)
  poll({ x: 1 })
  rumbles('the stick to the side', 1)
  poll({ y: 1 })
  tick(50)
  rumbles('the stick down', 1)
  poll({ x: 0.2, y: 0.2 })
  rumbles('a stick at rest', 0)
  poll({ pressed: ['b'] })
  pads[0] = null
  fire('gamepaddisconnected')
  rumbles('a gamepad that has gone', 0)
})

void test('only gamepad input that plays a piece in play counts [INP-7]', (t) => {
  const { manager, controller, pads, key } = setup(t)
  const vibrationActuator = fakeActuator()
  /** @param {PadOptions} [state] */
  const poll = (state) => {
    pads[0] = { ...gamepad(state), vibrationActuator }
    controller.pollGamepads()
  }
  /** @param {PadOptions} state @param {string} message */
  const still = (state, message) => {
    poll(state)
    poll()
    controller.rumble('lock')
    assert.equal(vibrationActuator.played.splice(0).length, 0, message)
  }
  still({ pressed: ['menu'] }, 'Menu')
  still({ pressed: ['view'] }, 'View')
  still({ pressed: ['y'] }, 'Continue')
  manager.state = GameState.paused
  still({ pressed: ['b'] }, 'a button while paused')
  manager.state = GameState.gameOver
  still({ pressed: ['a'] }, 'a button at Game Over')
  manager.state = GameState.playing
  manager.isConfirmingNewGame = true
  still({ pressed: ['a'] }, 'an answer to the New Game question')
  manager.isConfirmingNewGame = false
  key('KeyA')
  still({}, 'a key held on the keyboard')
  key('KeyA', false)
  key('KeyS')
  still({}, 'a soft drop key held')
  key('KeyS', false)

  poll({ x: 1 })
  manager.state = GameState.paused
  controller.forgetPadPlay()
  poll({ x: 1 })
  controller.rumble('lock')
  assert.equal(vibrationActuator.played.length, 0, 'a stick held into a pause')
})

void test('a Hold counts only when the game accepts it [INP-7]', (t) => {
  const { manager, controller, pads } = setup(t)
  const vibrationActuator = fakeActuator()
  /** @param {PadButton} button */
  const rumblesAfter = (button) => {
    pads[0] = { ...gamepad({ pressed: [button] }), vibrationActuator }
    controller.pollGamepads()
    pads[0] = { ...gamepad(), vibrationActuator }
    controller.pollGamepads()
    controller.rumble('lock')
    return vibrationActuator.played.splice(0).length
  }
  assert.equal(rumblesAfter('x'), 1, 'an accepted Hold')
  manager.canHoldTetromino = false
  assert.equal(rumblesAfter('x'), 0, 'a refused Hold')
  assert.equal(rumblesAfter('a'), 1, 'a drop after a refused Hold')
})

void test('a held direction counts only while it moves the piece [INP-7]', (t) => {
  const { controller, pads, key, tick } = setup(t)
  const vibrationActuator = fakeActuator()
  /** @param {PadOptions} [state] */
  const poll = (state) => {
    pads[0] = { ...gamepad(state), vibrationActuator }
    controller.pollGamepads()
  }
  /** @param {string} message @param {number} times */
  const rumbles = (message, times) => {
    controller.rumble('lock')
    assert.equal(vibrationActuator.played.splice(0).length, times, message)
  }
  poll({ pressed: ['left'] })
  rumbles('the pad moves', 1)
  key('KeyD')
  rumbles('the key takes over', 0)
  poll({ pressed: ['left'] })
  tick(300)
  rumbles('the pad held under a newer key', 0)
  key('KeyD', false)
  rumbles('the pad back in control moves at once', 1)
  tick(200)
  rumbles('the pad moving again', 1)
  rumbles('at once after a lock or Hold', 0)
  tick(40)
  rumbles('the next repeat', 1)

  poll()
  controller.forgetPadPlay()
  key('KeyS')
  tick(100)
  rumbles('a soft drop from the keyboard', 0)
  key('KeyS', false)
  poll({ pressed: ['down'] })
  tick(50)
  rumbles('a soft drop from the pad', 1)
  key('KeyS')
  tick(50)
  rumbles('the pad still dropping with a key held too', 1)
})

void test('a hard drop rumbles with the press that made it [INP-7]', (t) => {
  const { manager, controller, pads } = setup(t)
  const vibrationActuator = fakeActuator()
  manager.handleAction = () => {
    controller.rumble('hardDrop')
  }
  pads[0] = { ...gamepad({ pressed: ['a'] }), vibrationActuator }
  controller.pollGamepads()
  assert.equal(vibrationActuator.played.length, 1)
})

void test('a browser or gamepad without rumble, or one that refuses it, plays on with no notice [INP-7]', async (t) => {
  const { manager, controller, pads, frames, problems } = setup(t)
  const refusing = fakeActuator(() => Promise.reject(new Error('refused')))
  manager.handleAction = (action) => {
    manager.actions.push(action)
    controller.rumble('hardDrop')
  }
  for (const vibrationActuator of [undefined, null, refusing]) {
    manager.actions = []
    pads[0] = { ...gamepad({ pressed: ['a'] }), vibrationActuator }
    present(frames.shift())()
    pads[0] = { ...gamepad(), vibrationActuator }
    present(frames.shift())()
    assert.deepEqual(manager.actions, [PlayerAction.drop])
  }
  assert.equal(refusing.played.length, 1)
  await new Promise(setImmediate) // an unhandled refusal would fail the test
  assert.deepEqual(problems, [])
})

void test('a pad that fails every frame is reported once per streak [SAF-5]', (t) => {
  const { frames, problems } = setup(t)
  const report = t.mock.method(console, 'error', () => {})
  const read = Reflect.get(navigator, 'getGamepads')
  const failure = new Error('gamepad failure')
  navigator.getGamepads = () => {
    throw failure
  }
  for (let frame = 0; frame < 60; frame += 1) present(frames.shift())()
  assert.deepEqual(problems, ['controller'], 'the player is told once [U2]')
  assert.equal(report.mock.callCount(), 1, 'the console is told once')

  // A poll that works ends the streak, so the next failure reports again.
  navigator.getGamepads = () =>
    /** @type {Gamepad[]} */ (/** @type {unknown} */ ([gamepad()]))
  present(frames.shift())()
  navigator.getGamepads = () => {
    throw failure
  }
  for (let frame = 0; frame < 60; frame += 1) present(frames.shift())()
  assert.deepEqual(problems, ['controller', 'controller'])
  assert.equal(report.mock.callCount(), 2)
  Reflect.set(navigator, 'getGamepads', read)
})
