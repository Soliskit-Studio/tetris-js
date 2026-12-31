// Shared fakes for the input-controller tests: the browser globals the
// controller reads and the fake manager it drives.

import { GameState } from '../public/game/gameState.js'
import { InputController } from '../public/game/inputController.js'
import { present, remove } from './json.js'

/**
 * @typedef {{ code: string, repeat: boolean, metaKey: boolean, ctrlKey: boolean, altKey: boolean, prevented: boolean, preventDefault: () => void }} FakeKeyEvent
 * @typedef {Partial<FakeKeyEvent> & { gamepad?: FakePad | null }} FakeEvent
 * @typedef {(event: FakeEvent) => void} Listener
 * @typedef {{ state: import('../public/game/gameState.js').GameStateValue, isConfirmingNewGame: boolean, canHoldTetromino: boolean, actions: string[], handleAction: (action: string) => void, togglePause: () => void, softDrop: () => void, cancelNewGame: () => void }} FakeManager
 * @typedef {'a'|'b'|'x'|'y'|'lb'|'rb'|'view'|'menu'|'up'|'down'|'left'|'right'} PadButton
 * @typedef {{ pressed?: PadButton[], x?: number, y?: number }} PadOptions
 * @typedef {{ playEffect: (type: string, effect: unknown) => Promise<unknown> }} FakeActuator
 * @typedef {{ connected: boolean, buttons: Array<{ pressed: boolean }>, axes: number[], vibrationActuator?: FakeActuator | null | undefined }} FakePad
 */

// Installs a fake browser global the way a page would own it.
/**
 * @param {string} name
 * @param {unknown} value
 */
const defineGlobal = (name, value) =>
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true
  })

// Minimal stand ins for the browser globals InputController uses.
/** @param {import('node:test').TestContext} t */
export function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  /** @type {Record<string, Listener[] | undefined>} */
  const listeners = {}
  /** @type {Array<() => void>} */
  const frames = []
  /** @type {Array<FakePad | null>} */
  const pads = []
  defineGlobal('window', {
    /**
     * @param {string} type
     * @param {Listener} listener
     */
    addEventListener: (type, listener) =>
      (listeners[type] ??= []).push(listener)
  })
  /** @type {Record<string, Array<() => void> | undefined>} */
  const documentListeners = {}
  const fakeDocument = {
    hidden: false,
    /** @type {{ tagName: string } | null} The focused element. */
    activeElement: null,
    /**
     * @param {string} type
     * @param {() => void} listener
     */
    addEventListener: (type, listener) =>
      (documentListeners[type] ??= []).push(listener)
  }
  defineGlobal('document', fakeDocument)
  defineGlobal(
    'requestAnimationFrame',
    /** @param {() => void} callback */
    (callback) => frames.push(callback)
  )
  defineGlobal('navigator', { getGamepads: () => pads })
  t.after(() => {
    remove(globalThis, 'window')
    remove(globalThis, 'document')
    remove(globalThis, 'requestAnimationFrame')
  })

  /** @type {string[]} */
  const actions = []
  /** @type {FakeManager} */
  const manager = {
    state: GameState.playing,
    isConfirmingNewGame: false,
    canHoldTetromino: true,
    actions,
    /** @param {string} action */
    handleAction(action) {
      manager.actions.push(action)
    },
    togglePause() {
      manager.actions.push('togglePause')
    },
    softDrop() {
      manager.actions.push('softDrop')
    },
    cancelNewGame() {
      manager.actions.push('cancelNewGame')
    }
  }
  // The New Game question's buttons, recording what the controller asks of them.
  const questionButtons = {
    /** @param {number} step */
    move(step) {
      manager.actions.push(`move ${String(step)}`)
    },
    press() {
      manager.actions.push('press')
    }
  }
  /** @type {string[]} */
  const problems = []
  const controller = new InputController(manager, questionButtons, (kind) => {
    problems.push(kind)
  })
  /**
   * @param {string} type
   * @param {FakeEvent} [event]
   */
  const fire = (type, event = {}) => {
    ;(listeners[type] ?? []).forEach((listener) => {
      listener(event)
    })
  }
  /**
   * @param {string} code
   * @param {boolean} [pressed]
   * @param {Partial<FakeKeyEvent>} [extra]
   */
  const key = (code, pressed = true, extra = {}) => {
    /** @type {FakeKeyEvent} */
    const event = {
      code,
      repeat: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      prevented: false,
      preventDefault: () => {
        event.prevented = true
      },
      ...extra
    }
    fire(pressed ? 'keydown' : 'keyup', event)
    return event
  }
  /** @param {string} code */
  const tap = (code) => {
    key(code)
    key(code, false)
  }
  // Node's mock clock only runs timers that were scheduled before a tick, so
  // advance in small steps to let repeating timers chain like they do live.
  /** @param {number} ms */
  const tick = (ms) => {
    for (let left = ms; left > 0; left -= 10)
      t.mock.timers.tick(Math.min(10, left))
  }
  const hidePage = () => {
    fakeDocument.hidden = true
    ;(documentListeners.visibilitychange ?? []).forEach((listener) => {
      listener()
    })
  }
  /** @param {string} tagName The kind of element to focus. */
  const focus = (tagName) => {
    fakeDocument.activeElement = { tagName }
  }
  const showPage = () => {
    fakeDocument.hidden = false
    ;(documentListeners.visibilitychange ?? []).forEach((listener) => {
      listener()
    })
  }
  return {
    manager,
    problems,
    controller,
    fire,
    key,
    tap,
    tick,
    pads,
    frames,
    hidePage,
    showPage,
    focus
  }
}

/**
 * @param {PadOptions} [options]
 * @returns {FakePad}
 */
export function gamepad({ pressed = [], x = 0, y = 0 } = {}) {
  const index = {
    a: 0,
    b: 1,
    x: 2,
    y: 3,
    lb: 4,
    rb: 5,
    view: 8,
    menu: 9,
    up: 12,
    down: 13,
    left: 14,
    right: 15
  }
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false }))
  for (const name of pressed) present(buttons[index[name]]).pressed = true
  return { connected: true, buttons, axes: [x, y] }
}

/**
 * @param {{ actions: string[] }} manager
 * @param {string} action
 */
export const count = (manager, action) =>
  manager.actions.filter((a) => a === action).length
