import { test, expect } from './fixtures.js'
import { present } from '../test/json.js'
import {
  PieceColors,
  boardCells,
  continueSavedGame,
  expectLabel,
  fakeWakeLock,
  filledCount,
  isChromium,
  savedGame,
  trackErrors,
  wakeLockCounts,
  wakeLockRequests
} from './helpers.js'

test('the key hints are hidden on touch only devices and shown elsewhere [DSP-5]', async ({
  page
}) => {
  await page.goto('/')
  const touchOnly = await page.evaluate(
    () => matchMedia('(hover: none) and (pointer: coarse)').matches
  )
  const hint = page.locator('#keyHint')
  await (touchOnly ? expect(hint).toBeHidden() : expect(hint).toBeVisible())
})

test('nothing is redrawn while the game is paused [DSP-3]', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.drawCalls = 0
    /** @type {unknown} */
    const fill = Reflect.get(CanvasRenderingContext2D.prototype, 'fill')
    if (typeof fill !== 'function')
      throw new Error('app: fill is not a function')
    Reflect.set(
      CanvasRenderingContext2D.prototype,
      'fill',
      /** @this {CanvasRenderingContext2D} */
      function (/** @type {unknown[]} */ ...args) {
        window.drawCalls = (window.drawCalls ?? 0) + 1
        Reflect.apply(fill, this, args)
      }
    )
  })
  await page.goto('/')
  await page.keyboard.press('Enter')
  await page.keyboard.press('KeyP')
  await expectLabel(page, 'Resume')
  const before = await page.evaluate(() => window.drawCalls)
  await page.waitForTimeout(1000)
  expect(await page.evaluate(() => window.drawCalls)).toBe(before)
})

test('turning the square piece does not redraw it [PCE-4] [DSP-3]', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.drawCalls = 0
    /** @type {unknown} */
    const fill = Reflect.get(CanvasRenderingContext2D.prototype, 'fill')
    if (typeof fill !== 'function')
      throw new Error('app: fill is not a function')
    Reflect.set(
      CanvasRenderingContext2D.prototype,
      'fill',
      /** @this {CanvasRenderingContext2D} */
      function (/** @type {unknown[]} */ ...args) {
        window.drawCalls = (window.drawCalls ?? 0) + 1
        Reflect.apply(fill, this, args)
      }
    )
  })
  await continueSavedGame(
    page,
    savedGame({ piece: PieceColors.yellow, position: { row: 5, column: 4 } })
  )
  await page.keyboard.press('KeyP')
  await expectLabel(page, 'Pause')
  // Wait for gravity to move the piece once, so the live game has drawn.
  const continued = present(await page.evaluate(() => window.drawCalls))
  await page.waitForFunction(
    (count) => (window.drawCalls ?? 0) > count,
    continued
  )
  const before = await page.evaluate(() => window.drawCalls)
  await page.keyboard.press('KeyW')
  await page.keyboard.press('KeyZ')
  // Two animation frames pass; a turn that changes nothing draws nothing.
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      )
  )
  expect(await page.evaluate(() => window.drawCalls)).toBe(before)
})

test('the page does not wake up every frame while nothing changes [DSP-3]', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.frameRequests = 0
    const request = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (callback) => {
      window.frameRequests = (window.frameRequests ?? 0) + 1
      return request(callback)
    }
  })
  await page.goto('/')
  await page.keyboard.press('Enter')
  await page.keyboard.press('KeyP')
  await expectLabel(page, 'Resume')
  await page.waitForTimeout(100)
  const before = await page.evaluate(() => window.frameRequests)
  await page.waitForTimeout(1000)
  expect(await page.evaluate(() => window.frameRequests)).toBe(before)
})

test('the board is redrawn at the new size after a resize [DSP-2]', async ({
  page
}) => {
  await page.goto('/')
  await page.keyboard.press('Enter')
  await page.keyboard.press('KeyP')
  const size = present(page.viewportSize())
  await page.setViewportSize({
    width: size.width - 40,
    height: size.height - 120
  })
  await expect
    .poll(() =>
      page.evaluate(() => {
        const canvas = document.getElementById('tetris')
        if (!(canvas instanceof HTMLCanvasElement))
          throw new Error('app: #tetris is not a canvas')
        return (
          canvas.width ===
          Math.round(canvas.getBoundingClientRect().width * devicePixelRatio)
        )
      })
    )
    .toBe(true)
  expect(await filledCount(page)).toBe(4)
})

test('the canvases are rebuilt when the screen pixel density changes [DSP-2]', async ({
  page
}) => {
  // The page watches the density with a resolution media query. Chromium 153
  // no longer fires its change event when DevTools emulation changes the
  // density, so the change is stood in for: the density reads 2, and the
  // page's own query reports the change, as a browser does when the window
  // moves to another screen.
  await page.addInitScript(() => {
    const matchMedia = window.matchMedia.bind(window)
    /** @type {MediaQueryList[]} */
    const queries = []
    window.resolutionQueries = queries
    window.matchMedia = (query) => {
      const list = matchMedia(query)
      if (query.startsWith('(resolution')) queries.push(list)
      return list
    }
  })
  await page.goto('/')
  await page.keyboard.press('Enter')
  await expect.poll(() => filledCount(page)).toBe(4)
  await page.evaluate(() => {
    window.devicePixelRatio = 2
    const list = window.resolutionQueries?.at(-1)
    if (!list) throw new Error('app: no resolution query was recorded')
    list.dispatchEvent(new Event('change'))
  })
  await expect
    .poll(() =>
      page.evaluate(() => {
        const canvas = document.getElementById('tetris')
        if (!(canvas instanceof HTMLCanvasElement))
          throw new Error('app: #tetris is not a canvas')
        return (
          canvas.width === Math.round(canvas.getBoundingClientRect().width * 2)
        )
      })
    )
    .toBe(true)
  await expect.poll(() => filledCount(page)).toBe(4)
  // It keeps watching, now for a change away from the new density.
  expect(
    await page.evaluate(() => window.resolutionQueries?.at(-1)?.media)
  ).toBe('(resolution: 2dppx)')
})

test('the page cannot be zoomed, scrolled by touch or text selected [DSP-4]', async ({
  page
}) => {
  await page.goto('/')
  const styles = await page.evaluate(() => {
    const html = getComputedStyle(document.documentElement)
    // The prefixed name is read by key: only WebKit reports it.
    const read = (/** @type {string} */ key) => {
      /** @type {unknown} */
      const value = Reflect.get(html, key)
      return value
    }
    const gesture = new Event('gesturestart', { cancelable: true })
    document.dispatchEvent(gesture)
    // WebKit only reports the prefixed property.
    return {
      touchAction: html.touchAction,
      userSelect: read('userSelect') ?? read('webkitUserSelect'),
      pinchCancelled: gesture.defaultPrevented
    }
  })
  expect(styles).toEqual({
    touchAction: 'none',
    userSelect: 'none',
    pinchCancelled: true
  })
})

test('the game can be installed as an app [APP-1]', async ({ page }) => {
  test.skip(
    !isChromium(page),
    'Safari has no install check to query; the manifest and icons are checked by the unit tests'
  )
  await page.goto('/')
  const cdp = await page.context().newCDPSession(page)
  const manifest = await cdp.send('Page.getAppManifest')
  expect(manifest.errors).toEqual([])
  const { installabilityErrors } = await cdp.send(
    'Page.getInstallabilityErrors'
  )
  expect(installabilityErrors).toEqual([])
})

// The color space each canvas draws in, and whether this browser has Display P3 canvases at all.
/** @param {import('@playwright/test').Page} page */
function colorSpaces(page) {
  return page.evaluate(() => {
    // Browsers with only sRGB canvases may not report a color space at all.
    const space = (/** @type {CanvasRenderingContext2D | null} */ context) => {
      if (!context) throw new Error('app: the canvas has no 2d context')
      /** @type {unknown} */
      const reported = Reflect.get(
        context.getImageData(0, 0, 1, 1),
        'colorSpace'
      )
      return reported ?? 'srgb'
    }
    return {
      canvases: [...document.querySelectorAll('canvas')].map((canvas) =>
        space(canvas.getContext('2d'))
      ),
      supported:
        space(
          document
            .createElement('canvas')
            .getContext('2d', { colorSpace: 'display-p3' })
        ) === 'display-p3'
    }
  })
}

// The first piece pixel on the board, read in the canvas color space and in sRGB.
/** @param {import('@playwright/test').Page} page */
function firstPiecePixel(page) {
  return page.evaluate(() => {
    const canvas = document.getElementById('tetris')
    if (!(canvas instanceof HTMLCanvasElement))
      throw new Error('app: #tetris is not a canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('app: the canvas has no 2d context')
    const size = canvas.width / 10
    for (let row = 0; row < 20; row++)
      for (let column = 0; column < 10; column++) {
        const x = Math.floor((column + 0.5) * size)
        const y = Math.floor((row + 0.5) * size)
        const own = [...context.getImageData(x, y, 1, 1).data]
        if ((own[3] ?? 0) > 200)
          return {
            own,
            srgb: [
              ...context.getImageData(x, y, 1, 1, { colorSpace: 'srgb' }).data
            ]
          }
      }
    return null
  })
}

/** @param {number[]} pixel */
const hex = (pixel) =>
  '#' +
  pixel
    .slice(0, 3)
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()

test('pieces are drawn in the Display P3 color space where the browser has it, so they look more vivid [DSP-6]', async ({
  page
}) => {
  await page.goto('/')
  await page.keyboard.press('Enter')
  await expect.poll(() => filledCount(page)).toBe(4)
  const { canvases, supported } = await colorSpaces(page)
  expect(canvases).toEqual(Array(5).fill(supported ? 'display-p3' : 'srgb'))
  const { own, srgb } = present(await firstPiecePixel(page))
  expect(Object.values(PieceColors)).toContain(hex(own))
  // In P3 the same values lie outside sRGB, so reading them as sRGB differs.
  if (supported) expect(srgb).not.toEqual(own)
})

// The test helpers read the board's pixels through a context of their own.
// Asking for one before the page did would once have made the board sRGB.
test('another script asking for a canvas context first cannot change its color space [DSP-6]', async ({
  page
}) => {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      for (const canvas of document.querySelectorAll('canvas'))
        canvas.getContext('2d')
    })
  })
  await page.goto('/')
  await page.keyboard.press('Enter')
  await expect.poll(() => filledCount(page)).toBe(4)
  const { canvases, supported } = await colorSpaces(page)
  expect(canvases).toEqual(Array(5).fill(supported ? 'display-p3' : 'srgb'))
  const { own } = present(await firstPiecePixel(page))
  expect(Object.values(PieceColors)).toContain(hex(own))
})

test('without Display P3 canvases, pieces keep their usual colors [DSP-6]', async ({
  page
}) => {
  await page.addInitScript(() => {
    /** @type {unknown} */
    const getContext = Reflect.get(HTMLCanvasElement.prototype, 'getContext')
    if (typeof getContext !== 'function')
      throw new Error('app: getContext is not a function')
    Reflect.set(
      HTMLCanvasElement.prototype,
      'getContext',
      /** @this {HTMLCanvasElement} */
      function (
        /** @type {string} */ type,
        /** @type {object | undefined} */ options
      ) {
        /** @type {unknown} */
        const context = Reflect.apply(getContext, this, [
          type,
          { ...options, colorSpace: 'srgb' }
        ])
        return context
      }
    )
  })
  await page.goto('/')
  await page.keyboard.press('Enter')
  await expect.poll(() => filledCount(page)).toBe(4)
  expect((await colorSpaces(page)).canvases).toEqual(Array(5).fill('srgb'))
  const { own, srgb } = present(await firstPiecePixel(page))
  expect(Object.values(PieceColors)).toContain(hex(own))
  expect(srgb).toEqual(own)
})

test('the screen stays on while playing, and may sleep when paused or after game over [DSP-7]', async ({
  page
}) => {
  await fakeWakeLock(page, 'grant')
  await page.goto('/')
  await expect(page.locator('#newGameButton')).toBeVisible()
  expect(await wakeLockCounts(page)).toEqual({ granted: 0, held: 0 })
  await page.keyboard.press('Enter')
  await expect.poll(() => wakeLockCounts(page)).toEqual({ granted: 1, held: 1 })
  await page.keyboard.press('KeyP')
  await expectLabel(page, 'Resume')
  await expect.poll(() => wakeLockCounts(page)).toEqual({ granted: 1, held: 0 })
  await page.keyboard.press('KeyP')
  await expect.poll(() => wakeLockCounts(page)).toEqual({ granted: 2, held: 1 })
  for (
    let i = 0;
    i < 30 && !(await page.locator('#newGameButton').isVisible());
    i++
  )
    await page.keyboard.press('Space')
  await expect(page.locator('#newGameButton')).toBeVisible()
  await expect.poll(() => wakeLockCounts(page)).toEqual({ granted: 2, held: 0 })
})

test('a wake lock granted after play stopped, or after a newer request, is let go [DSP-7]', async ({
  page
}) => {
  await fakeWakeLock(page, 'hold')
  await page.goto('/')
  // Each step waits for the page to act on it, so no two land in one frame.
  await page.keyboard.press('Enter')
  await expect.poll(() => wakeLockRequests(page)).toBe(1)
  await page.keyboard.press('KeyP')
  await expectLabel(page, 'Resume')
  await page.keyboard.press('KeyP')
  await expect.poll(() => wakeLockRequests(page)).toBe(2)
  await page.evaluate(() => {
    const run = window.grantWakeLocks
    if (!run) throw new Error('app: grantWakeLocks was not installed')
    run()
  })
  await expect.poll(() => wakeLockCounts(page)).toEqual({ granted: 2, held: 1 })
  await page.keyboard.press('KeyP')
  await expectLabel(page, 'Resume')
  await page.keyboard.press('KeyP')
  await expect.poll(() => wakeLockRequests(page)).toBe(3)
  await page.keyboard.press('KeyP')
  await expectLabel(page, 'Resume')
  await page.evaluate(() => {
    const run = window.grantWakeLocks
    if (!run) throw new Error('app: grantWakeLocks was not installed')
    run()
  })
  await expect.poll(() => wakeLockCounts(page)).toEqual({ granted: 3, held: 0 })
})

test('if the system takes the wake lock back during play, the game asks for it again [DSP-7]', async ({
  page
}) => {
  await fakeWakeLock(page, 'grant')
  await page.goto('/')
  await page.keyboard.press('Enter')
  await expect.poll(() => wakeLockCounts(page)).toEqual({ granted: 1, held: 1 })
  await page.evaluate(() => {
    const revoke = window.revokeWakeLocks
    if (!revoke) throw new Error('app: revokeWakeLocks was not installed')
    revoke()
  })
  await expect.poll(() => wakeLockCounts(page)).toEqual({ granted: 2, held: 1 })
  await page.keyboard.press('KeyP')
  await expectLabel(page, 'Resume')
  await expect.poll(() => wakeLockCounts(page)).toEqual({ granted: 2, held: 0 })
  expect(await wakeLockRequests(page)).toBe(2)
})

/** @type {Array<'refuse' | 'missing'>} */
const unavailableModes = ['refuse', 'missing']
for (const mode of unavailableModes) {
  test(`the game plays normally when the wake lock is ${mode === 'refuse' ? 'refused' : 'unsupported'} [DSP-7]`, async ({
    page
  }) => {
    const errors = trackErrors(page)
    await fakeWakeLock(page, mode)
    await page.goto('/')
    await page.keyboard.press('Enter')
    await expectLabel(page, 'Pause')
    await expect.poll(() => filledCount(page)).toBe(4)
    await page.keyboard.press('KeyP')
    await expectLabel(page, 'Resume')
    expect(errors).toEqual([])
  })
}

test('a whole game runs to the end without errors [SAF-6] [STA-3]', async ({
  page
}) => {
  const errors = trackErrors(page)
  await page.goto('/')
  await page.keyboard.press('Enter')
  await expect(page.locator('#newGameButton')).toBeHidden()
  for (let i = 0; i < 60; i++) {
    if (await page.locator('#newGameButton').isVisible()) break
    for (const key of [
      'KeyW',
      'KeyZ',
      'KeyA',
      'KeyD',
      'KeyH',
      'ArrowDown',
      'Space'
    ])
      await page.keyboard.press(key)
  }
  await expect(page.locator('#newGameButton')).toBeVisible()
  expect(
    (await boardCells(page)).flat().filter(Boolean).length
  ).toBeGreaterThan(0)
  expect(errors).toEqual([])
})
