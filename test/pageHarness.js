// Shared browser-page stand-ins for the public/script.js unit tests.
// node --test also loads this file, which has no tests.

/**
 * @typedef {{ type: string, preventDefault: () => void, stopPropagation: () => void, prevented: boolean }} PageEvent
 * @typedef {(event: PageEvent) => void} PageListener
 * @typedef {{ id: string, hidden: boolean, disabled: boolean, textContent: string, innerHTML: string, open: boolean, width: number, height: number, dataset: Record<string, string>, listeners: Map<string, PageListener[]>, attributes: Map<string, string>, classList: { toggle: (name: string, force?: boolean) => void, contains: (name: string) => boolean }, focus: () => void, click: () => void, showModal: () => void, close: () => void, setAttribute: (name: string, value: string) => void, getAttribute: (name: string) => string | undefined, setPointerCapture: (id: number) => void, getBoundingClientRect: () => { left: number, top: number, right: number, bottom: number }, closest: (selector: string) => unknown, getContext: (kind: string, options?: unknown) => unknown, addEventListener: (type: string, listener: PageListener) => void, removeEventListener: (type: string, listener: PageListener) => void, inert: boolean, matchesSelectors: string[] }} FakeElement
 * @typedef {{ inlineSize: number, blockSize: number }} BoxSize
 * @typedef {{ mode: 'admit' | 'blocked' | 'reject' | 'throw' | 'defer' | 'admitThenReject' }} LockStep
 * @typedef {{ locks?: LockStep[], displayFails?: boolean, displayReturnsNull?: boolean, p3?: boolean, wakeLock?: 'granted' | 'refused' | 'absent', serviceWorker?: boolean | 'refused', consoleThrows?: boolean, randomValue?: number }} PageOptions
 */

/** A fake PointerEvent so `event instanceof PointerEvent` works. */
export class FakePointerEvent {
  /**
   * @param {string} type
   * @param {Record<string, unknown>} [init]
   */
  constructor(type, init = {}) {
    this.type = type
    Object.assign(this, init)
    this.prevented = false
  }
  preventDefault() {
    this.prevented = true
  }
  stopPropagation() {}
}

/**
 * @param {string} type
 * @param {Record<string, unknown>} [init]
 * @returns {PageEvent}
 */
export function pageEvent(type, init = {}) {
  const event = /** @type {PageEvent} */ ({
    type,
    prevented: false,
    preventDefault() {
      event.prevented = true
    },
    stopPropagation() {},
    ...init
  })
  return event
}

/** @param {string[]} [selectors] */
function makeClassList(selectors = []) {
  const names = new Set(
    selectors.filter((s) => s.startsWith('.')).map((s) => s.slice(1))
  )
  return {
    /** @param {string} name @param {boolean} [force] */
    toggle(name, force) {
      if (force === undefined) {
        if (names.has(name)) names.delete(name)
        else names.add(name)
      } else if (force) names.add(name)
      else names.delete(name)
    },
    /** @param {string} name */
    contains: (name) => names.has(name)
  }
}

/**
 * @param {string} id
 * @param {{ document?: FakeDocument, selectors?: string[], canvasContext?: () => unknown }} [options]
 * @returns {FakeElement}
 */
function makeElement(id, options = {}) {
  const listeners = /** @type {Map<string, PageListener[]>} */ (new Map())
  const el = /** @type {FakeElement} */ ({
    id,
    hidden: false,
    disabled: false,
    textContent: '',
    innerHTML: '',
    open: false,
    width: 0,
    height: 0,
    inert: false,
    dataset: {},
    listeners,
    attributes: new Map(),
    classList: makeClassList(options.selectors),
    matchesSelectors: options.selectors ?? [],
    focus() {
      if (options.document) options.document.activeElement = el
    },
    click() {
      fire(el, pageEvent('click', { target: el }))
    },
    showModal() {
      el.open = true
    },
    close() {
      el.open = false
    },
    /** @param {string} name @param {string} value */
    setAttribute(name, value) {
      el.attributes.set(name, value)
    },
    /** @param {string} name */
    getAttribute: (name) => el.attributes.get(name),
    /** @param {number} pointerId */
    setPointerCapture(pointerId) {
      el.attributes.set('captured', String(pointerId))
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 50 }),
    /** @param {string} selector */
    closest(selector) {
      return el.matchesSelectors.includes(selector) ? el : null
    },
    getContext() {
      if (options.canvasContext) return options.canvasContext()
      return null
    },
    /** @param {string} type @param {PageListener} listener */
    addEventListener(type, listener) {
      const list = listeners.get(type) ?? []
      list.push(listener)
      listeners.set(type, list)
    },
    /** @param {string} type @param {PageListener} listener */
    removeEventListener(type, listener) {
      const list = listeners.get(type) ?? []
      listeners.set(
        type,
        list.filter((l) => l !== listener)
      )
    }
  })
  return el
}

/**
 * @param {{ addEventListener: (type: string, listener: PageListener) => void, listeners: Map<string, PageListener[]> }} target
 * @param {PageEvent} event
 */
export function fire(target, event) {
  const list = target.listeners.get(event.type) ?? []
  for (const listener of [...list]) listener(event)
}

/**
 * @param {Record<string, boolean>} calls Recorded method calls when true.
 */
function makeContext2d(calls = {}, colorSpace = 'display-p3') {
  /** @param {string} name */
  const record = (name) => () => {
    calls[name] = true
  }
  return {
    calls,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    setTransform: record('setTransform'),
    clearRect: record('clearRect'),
    beginPath: record('beginPath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    stroke: record('stroke'),
    roundRect: record('roundRect'),
    fill: record('fill'),
    save: record('save'),
    restore: record('restore'),
    translate: record('translate'),
    getImageData: () => ({ colorSpace })
  }
}

/**
 * @typedef {ReturnType<typeof createPage>} Page
 * @typedef {{ activeElement: unknown, documentElement: FakeElement, hidden: boolean, visibilityState: string, getElementById: (id: string) => FakeElement | null, querySelector: (selector: string) => FakeElement | null, querySelectorAll: (selector: string) => FakeElement[], listeners: Map<string, PageListener[]>, addEventListener: (type: string, listener: PageListener) => void }} FakeDocument
 */

/**
 * Installs every browser global public/script.js reads, then hands back the
 * controls a test needs to drive the page. The page module must be imported
 * after this runs.
 * @param {import('node:test').TestContext} t
 * @param {PageOptions} [options]
 */
export function createPage(t, options = {}) {
  const p3 = options.p3 ?? true
  const consoleThrows = { value: options.consoleThrows ?? false }
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  if (options.randomValue !== undefined)
    t.mock.method(Math, 'random', () => options.randomValue)
  const consoleErrors = /** @type {string[]} */ ([])
  t.mock.method(console, 'error', (/** @type {unknown[]} */ ...args) => {
    consoleErrors.push(args.map(String).join(' '))
    if (consoleThrows.value) throw new Error('report refused')
  })

  /** @type {Map<string, PageListener[]>} */
  const globalListeners = new Map()
  const windowTarget = {
    listeners: globalListeners,
    /** @param {string} type @param {PageListener} listener */
    addEventListener(type, listener) {
      const list = globalListeners.get(type) ?? []
      list.push(listener)
      globalListeners.set(type, list)
    },
    /** @param {string} type @param {PageListener} listener */
    removeEventListener(type, listener) {
      const list = globalListeners.get(type) ?? []
      globalListeners.set(
        type,
        list.filter((l) => l !== listener)
      )
    }
  }

  const contexts =
    /** @type {Map<FakeElement, ReturnType<typeof makeContext2d>>} */ (
      new Map()
    )
  const documentListeners = /** @type {Map<string, PageListener[]>} */ (
    new Map()
  )

  /** @type {FakeDocument} */
  const document = {
    activeElement: null,
    hidden: false,
    visibilityState: 'visible',
    documentElement: makeElement('html'),
    listeners: documentListeners,
    getElementById: (id) => elements.get(id) ?? null,
    querySelector: (selector) => (selector === 'main.app' ? mainElement : null),
    querySelectorAll: (selector) => (selector === 'canvas' ? canvases : []),
    /** @param {string} type @param {PageListener} listener */
    addEventListener(type, listener) {
      const list = documentListeners.get(type) ?? []
      list.push(listener)
      documentListeners.set(type, list)
    }
  }

  /** @param {string} id */
  const canvas = (id) => {
    const context = makeContext2d({}, p3 ? 'display-p3' : 'srgb')
    const el = makeElement(id, {
      document,
      canvasContext: () => {
        if (displayFails.value) throw new Error('no context')
        if (options.displayReturnsNull) return null
        return context
      }
    })
    contexts.set(el, context)
    return el
  }

  const boardCanvas = canvas('tetris')
  const heldCanvas = makeElement('heldPreview', {
    document,
    canvasContext: () => contexts.get(heldCanvas)
  })
  contexts.set(heldCanvas, makeContext2d({}, p3 ? 'display-p3' : 'srgb'))
  const nextCanvases = ['next0', 'next1', 'next2'].map((id) => {
    const el = makeElement(id, {
      document,
      canvasContext: () => contexts.get(el)
    })
    contexts.set(el, makeContext2d({}, p3 ? 'display-p3' : 'srgb'))
    return el
  })
  const canvases = [boardCanvas, heldCanvas, ...nextCanvases]

  /** @type {Map<string, FakeElement>} */
  const elements = new Map()
  for (const el of canvases) elements.set(el.id, el)
  for (const id of [
    'score',
    'highScore',
    'menuControls',
    'gameOverMessage',
    'announcer',
    'problemNotice',
    'newGameDialog',
    'continueGameButton',
    'keyHint',
    'playPauseButton',
    'newGameButton',
    'cancelNewGameButton',
    'confirmNewGameButton',
    'tabLockStatus',
    'tabLockMessage',
    'tabLockDetail',
    'tabLockRetry'
  ]) {
    elements.set(id, makeElement(id, { document }))
  }
  const mainElement = makeElement('main', { document })

  // The lock steps run in order; the last one repeats.
  const lockSteps = [...(options.locks ?? [{ mode: 'admit' }])]
  let lockIndex = 0
  /** @type {(() => void)[]} */
  const deferredLocks = []
  const locks = {
    /**
     * @param {unknown[]} lockArgs The name, options and callback, in
     *   order; the fake only needs the callback.
     */
    request(...lockArgs) {
      const callback = /** @type {(lock: unknown) => unknown} */ (
        lockArgs[lockArgs.length - 1]
      )
      const step = lockSteps[Math.min(lockIndex++, lockSteps.length - 1)]
      if (step.mode === 'throw') throw new Error('locks unavailable')
      if (step.mode === 'reject')
        return Promise.reject(new Error('lock refused'))
      if (step.mode === 'defer') {
        return new Promise((resolve) => {
          deferredLocks.push(() => {
            callback(null) // a slow answer comes back blocked
            resolve(undefined)
          })
        })
      }
      callback(step.mode === 'blocked' ? null : {})
      if (step.mode === 'admitThenReject') {
        return Promise.reject(new Error('late refusal'))
      }
      return new Promise(() => {})
    }
  }

  /** @type {{ release: () => Promise<void>, released: boolean, listeners: Map<string, PageListener[]> }[]} */
  const sentinels = []
  /** @type {(() => void)[]} */
  const pendingWakeLockRequests = []
  const wakeLockMode = { value: options.wakeLock ?? 'granted' }
  const wakeLock = {
    request() {
      if (wakeLockMode.value === 'refused')
        return Promise.reject(new Error('no wakelock'))
      return new Promise((resolve) => {
        const sentinel = {
          released: false,
          listeners: new Map(),
          release() {
            sentinel.released = true
            return Promise.resolve()
          },
          /** @param {string} type @param {PageListener} listener */
          addEventListener(type, listener) {
            sentinel.listeners.set(type, [listener])
          }
        }
        sentinels.push(sentinel)
        pendingWakeLockRequests.push(() => {
          resolve(sentinel)
        })
      })
    }
  }

  const serviceWorkerRegistrations = /** @type {string[]} */ ([])
  const navigator = {
    locks,
    getGamepads: () => [],
    ...(wakeLockMode.value !== 'absent' ? { wakeLock } : {}),
    ...((options.serviceWorker ?? true)
      ? {
          serviceWorker: {
            /** @param {string} script */
            register(script) {
              if (options.serviceWorker === 'refused')
                return Promise.reject(new Error('registration refused'))
              serviceWorkerRegistrations.push(script)
              return Promise.resolve()
            }
          }
        }
      : {})
  }

  /** @type {(() => void)[]} */
  const frames = []
  const raf = {
    fails: false,
    pending: () => frames.length,
    /** @param {() => void} callback */
    request: (callback) => {
      if (raf.fails) throw new Error('no frame')
      frames.push(callback)
      return frames.length
    },
    flush() {
      const pending = frames.splice(0)
      for (const callback of pending) callback()
    }
  }

  /** @type {((entries: { target: FakeElement, contentBoxSize: BoxSize[] }[]) => void)[]} */
  const resizeCallbacks = []
  const observed = new Set()
  class FakeResizeObserver {
    /** @param {(entries: { target: FakeElement, contentBoxSize: BoxSize[] }[]) => void} callback */
    constructor(callback) {
      resizeCallbacks.push(callback)
    }
    /** @param {FakeElement} target */
    observe(target) {
      observed.add(target)
    }
    disconnect() {}
  }

  /** @type {{ query: string, type: string, once: boolean | undefined, callback: () => void }[]} */
  const mediaChanges = []
  const viewport = {
    scale: 1,
    listeners: /** @type {Map<string, PageListener[]>} */ (new Map()),
    /** @param {string} type @param {PageListener} listener */
    addEventListener(type, listener) {
      viewport.listeners.set(type, [listener])
    }
  }

  const storage = new Map()
  const localStorage = {
    /** @param {string} key */
    getItem(key) {
      return storage.has(key) ? /** @type {string} */ (storage.get(key)) : null
    },
    /** @param {string} key @param {string} value */
    setItem(key, value) {
      storage.set(key, value)
    },
    /** @param {string} key */
    removeItem(key) {
      storage.delete(key)
    },
    clear() {
      storage.clear()
    }
  }

  const location = {
    reloaded: false,
    reload() {
      location.reloaded = true
    }
  }

  const displayFails = { value: options.displayFails ?? false }

  /** @param {string} name @param {unknown} value */
  const defineGlobal = (name, value) =>
    Object.defineProperty(globalThis, name, {
      value,
      configurable: true,
      writable: true
    })
  defineGlobal('window', {
    ...windowTarget,
    devicePixelRatio: 2,
    visualViewport: viewport
  })
  defineGlobal('document', document)
  defineGlobal('navigator', navigator)
  defineGlobal('location', location)
  defineGlobal('localStorage', localStorage)
  defineGlobal('PointerEvent', FakePointerEvent)
  defineGlobal('ResizeObserver', FakeResizeObserver)
  defineGlobal('requestAnimationFrame', raf.request)
  defineGlobal('matchMedia', (/** @type {string} */ query) => ({
    /** @param {string} type @param {() => void} callback @param {{ once?: boolean }} [options] */
    addEventListener(type, callback, options) {
      mediaChanges.push({ query, type, once: options?.once, callback })
    }
  }))

  return {
    elements,
    canvases,
    observed,
    mediaChanges,
    contexts,
    document,
    window: globalThis.window,
    viewport,
    storage,
    localStorage,
    mainElement,
    location,
    raf,
    consoleErrors,
    sentinels,
    pendingWakeLockRequests,
    wakeLockMode,
    serviceWorkerRegistrations,
    consoleThrows,
    displayFails,
    /** @param {number} ms */
    tick: (ms) => {
      t.mock.timers.tick(ms)
    },
    /**
     * @param {string} type
     * @param {Record<string, unknown>} [init]
     */
    fireWindow: (type, init = {}) => {
      fire(windowTarget, pageEvent(type, init))
    },
    /**
     * @param {string} type
     * @param {Record<string, unknown>} [init]
     */
    fireDocument: (type, init = {}) => {
      fire(document, pageEvent(type, init))
    },
    /**
     * @param {FakeElement} canvasEl
     * @param {number} inlineSize
     * @param {number} blockSize
     */
    resize(canvasEl, inlineSize, blockSize) {
      if (!observed.has(canvasEl)) return
      for (const callback of resizeCallbacks) {
        callback([
          { target: canvasEl, contentBoxSize: [{ inlineSize, blockSize }] }
        ])
      }
    },
    mediaChange() {
      for (const listener of mediaChanges.slice()) {
        if (listener.type !== 'change') continue
        if (listener.once)
          mediaChanges.splice(mediaChanges.indexOf(listener), 1)
        listener.callback()
      }
    },
    grantDeferredLocks() {
      for (const grant of deferredLocks.splice(0)) grant()
    },
    /** Imports the page script after the globals are in place. */
    importPage: () => import('../public/script.js')
  }
}
