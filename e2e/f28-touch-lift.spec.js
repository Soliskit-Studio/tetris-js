import { test, expect } from './fixtures.js'
import {
  PieceColors,
  continueSavedGame,
  cellsOf,
  savedGame
} from './helpers.js'

// F28 TE2: in Chromium, a touch lift 60 px from touch-down with no move event
// in between counted as a tap, although the tap rule allows only 10 px. The
// with-move case and a real phone were not part of the finding, and WebKit was
// not run.
// The test uses no window.__g hook: it reads what the page shows, and
// detects rotation by the piece's rendered shape instead of counting rotate
// actions inside the app.

test.skip(
  ({ browserName, hasTouch }) => browserName !== 'chromium' || !hasTouch,
  'simulated touch runs on the Chromium phone project only'
)

/** @param {number[][]} cells */
const minColumn = (cells) => Math.min(...cells.map(([, c]) => c))
/** @param {number[][]} cells */
const minRow = (cells) => Math.min(...cells.map(([r]) => r))
// Normalized shape: translation by gravity does not change it, rotation does.
/** @param {number[][]} cells */
const shapeOf = (cells) => {
  const r0 = minRow(cells)
  const c0 = minColumn(cells)
  return JSON.stringify(cells.map(([r, c]) => [r - r0, c - c0]).sort())
}

test('a touch lift far from touch-down with no move event is not a tap [INP-5]', async ({
  page
}) => {
  await continueSavedGame(
    page,
    savedGame({ piece: PieceColors.purple, position: { row: 5, column: 3 } })
  )
  await page.keyboard.press('KeyP')

  const first = shapeOf(await cellsOf(page, PieceColors.purple))
  const box = await page.locator('#tetris').boundingBox()
  if (!box) throw new Error('f28: #tetris has no bounding box')
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2

  // Real touch down through the DevTools Protocol, no move event, then a
  // synthetic pointerup 60 px away: the TE2 sequence from the finding.
  const cdp = await page.context().newCDPSession(page)
  // Trial-D variant: reuse the pointer id the browser assigns to the real touch-down.
  await page.evaluate(() => {
    const board = document.getElementById('tetris')
    if (!board) throw new Error('#tetris not found')
    board.addEventListener(
      'pointerdown',
      (e) => {
        window.__downId = e.pointerId
      },
      { once: true }
    )
  })
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: cx, y: cy, id: 1 }]
  })
  await page.evaluate(
    ({ x, y }) => {
      const board = document.getElementById('tetris')
      if (!board) throw new Error('#tetris not found')
      const downId = window.__downId
      if (downId === undefined)
        throw new Error('the real touch-down was not recorded')
      board.dispatchEvent(
        new PointerEvent('pointerup', {
          pointerId: downId,
          pointerType: 'touch',
          clientX: x + 60,
          clientY: y,
          bubbles: true
        })
      )
    },
    { x: cx, y: cy }
  )

  await page.waitForTimeout(300)
  const after = shapeOf(await cellsOf(page, PieceColors.purple))
  expect(after).toBe(first)
})
