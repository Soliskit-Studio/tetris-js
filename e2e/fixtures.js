// Every browser test imports test and expect from here.

import { test as base, expect } from '@playwright/test'

/**
 * @typedef {import('@playwright/test').PlaywrightTestArgs &
 *   import('@playwright/test').PlaywrightTestOptions &
 *   { waitForGameBootstrap: boolean }} TestFixtures
 */
/**
 * @type {import('@playwright/test').TestType<
 *   TestFixtures,
 *   import('@playwright/test').PlaywrightWorkerArgs &
 *     import('@playwright/test').PlaywrightWorkerOptions
 * >}
 */
export const test = base.extend({
  waitForGameBootstrap: [true, { option: true }],
  page: async ({ page, waitForGameBootstrap }, use) => {
    // Load events can precede top-level await resuming. Existing tests must
    // wait for game bootstrap before sending direct keyboard input.
    const ready = async () => {
      if (waitForGameBootstrap && (await page.locator('main.app').count())) {
        await page.waitForFunction(() =>
          ['ready', 'blocked', 'error'].includes(
            document.documentElement.dataset.tabAdmission ?? ''
          )
        )
        const state = await page.evaluate(
          () => document.documentElement.dataset.tabAdmission
        )
        if (state !== 'ready')
          throw new Error(`Game bootstrap did not complete: ${String(state)}`)
      }
    }
    for (const name of ['goto', 'reload', 'goBack', 'goForward']) {
      /** @type {unknown} */
      const original = Reflect.get(page, name)
      if (typeof original !== 'function')
        throw new Error(`page.${name} is not a function`)
      Reflect.set(page, name, async (/** @type {unknown[]} */ ...args) => {
        /** @type {unknown} */
        const result = await Reflect.apply(original, page, args)
        await ready()
        return result
      })
    }
    await use(page)
  }
})

export { expect }
