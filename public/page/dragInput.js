// Touch and mouse gestures: drag sideways to move by whole cells,
// drag down to soft drop, tap to rotate, hold still to hard drop.
// The piece always stays on the grid and in step with the finger, and a
// gesture only ever controls the piece that was falling when it started.

import { GameState, PlayerAction } from '../game/gameState.js'

/** @typedef {import('../game/gameManager.js').GameManager} GameManager */
/** @typedef {import('../game/tetromino.js').Tetromino} Tetromino */
/** @typedef {import('../script.js').CanvasSize} CanvasSize */

// Fingers wobble a few pixels during a tap, so allow that before a touch
// counts as a drag.
const TAP_SLOP_PX = 10

// A press held within the tap wobble for this long drops the piece.
const LONG_PRESS_MS = 500

/**
 * @param {object} deps
 * @param {GameManager} deps.gameManager
 * @param {HTMLCanvasElement} deps.boardCanvas
 * @param {Map<HTMLCanvasElement, CanvasSize>} deps.canvasSizes
 * @param {(canvas: HTMLCanvasElement) => CanvasSize} deps.sizeOf
 */
export function createDragInput({
  gameManager,
  boardCanvas,
  canvasSizes,
  sizeOf
}) {
  const drag = {
    /** @type {number | null} */
    pointerId: null,
    /** @type {Tetromino | null} The piece this gesture controls. */
    piece: null,
    startX: 0,
    startY: 0,
    moved: false,
    canceledForResize: false,
    cellOffset: 0,
    rowOffset: 0,
    blocked: 0,
    /** @type {ReturnType<typeof setTimeout> | null} */
    holdTimer: null
  }

  function resetDragState() {
    // Clearing no timer does nothing.
    clearTimeout(drag.holdTimer ?? undefined)
    drag.holdTimer = null
    drag.pointerId = null
    drag.piece = null
    drag.moved = false
    drag.canceledForResize = false
    drag.cellOffset = 0
    drag.rowOffset = 0
    drag.blocked = 0
  }

  function cancelDragForResize() {
    if (drag.pointerId !== null) drag.canceledForResize = true
  }

  function cellWidth() {
    return sizeOf(boardCanvas).width / gameManager.columns
  }

  // Returns whether the piece actually moved one column in that direction.
  /**
   * @param {Tetromino} piece
   * @param {number} step 1 for right, -1 for left.
   */
  function tryMove(piece, step) {
    const column = piece.position.column
    gameManager.handleAction(
      step === 1 ? PlayerAction.moveRight : PlayerAction.moveLeft
    )
    return piece.position.column !== column
  }

  boardCanvas.addEventListener('pointerdown', (event) => {
    // Only the primary button, a touch or a pen contact starts a gesture. A
    // right or middle click does nothing to the game.
    if (event.button !== 0) return
    // Another finger while one is down does nothing to the game: the first
    // keeps the drag, and the gesture is no longer a tap.
    if (drag.pointerId !== null) {
      drag.moved = true
      return
    }
    // A reset can land in the middle of a move, when pausing ends the drag,
    // and the rest of that move still writes to the drag. Start clean.
    resetDragState()
    drag.pointerId = event.pointerId
    drag.piece = gameManager.currentTetromino
    drag.startX = event.clientX
    drag.startY = event.clientY
    boardCanvas.setPointerCapture(event.pointerId)
    // Held still past the tap window, the press hard drops the piece. The
    // gesture then no longer has a piece, so the lift is not a tap.
    drag.holdTimer = setTimeout(() => {
      drag.holdTimer = null
      if (
        drag.moved ||
        drag.canceledForResize ||
        gameManager.currentTetromino !== drag.piece
      )
        return
      gameManager.handleAction(PlayerAction.drop)
    }, LONG_PRESS_MS)
  })

  boardCanvas.addEventListener('pointermove', (event) => {
    if (
      event.pointerId !== drag.pointerId ||
      drag.canceledForResize ||
      !canvasSizes.has(boardCanvas)
    )
      return
    // The piece locked or was held mid gesture: ignore the rest of this drag
    // rather than moving or dropping the next piece.
    if (gameManager.currentTetromino !== drag.piece) return
    const piece = gameManager.currentTetromino
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) <= TAP_SLOP_PX) return
    drag.moved = true
    const width = cellWidth()

    let offset = (event.clientX - drag.startX) / width
    if (
      drag.blocked !== 0 &&
      Math.sign(offset - drag.cellOffset) === drag.blocked
    ) {
      // Still pushing against a wall or block. Slide in if a gap has opened,
      // and keep the anchor under the finger so pushing does not bank moves
      // and moving back responds after half a cell.
      if (tryMove(piece, drag.blocked)) {
        drag.cellOffset += drag.blocked
        drag.blocked = 0
      }
      drag.startX = event.clientX - drag.cellOffset * width
      offset = drag.cellOffset
    }

    // One cell of movement per cell dragged, starting at half a cell. A step
    // can lock the piece: the rest of the drag no longer has a piece to move.
    const targetOffset = Math.round(offset)
    while (
      drag.cellOffset !== targetOffset &&
      gameManager.currentTetromino === drag.piece
    ) {
      const step = Math.sign(targetOffset - drag.cellOffset)
      if (!tryMove(piece, step)) {
        drag.blocked = step
        drag.startX = event.clientX - drag.cellOffset * width
        break
      }
      drag.cellOffset += step
      drag.blocked = 0
    }

    const newRowOffset = Math.max(0, Math.trunc(dy / width))
    while (
      drag.rowOffset < newRowOffset &&
      gameManager.currentTetromino === drag.piece
    ) {
      gameManager.softDrop()
      drag.rowOffset += 1
    }
  })

  /** @param {PointerEvent} event */
  function endDrag(event) {
    if (event.pointerId !== drag.pointerId) return
    const isTap =
      !drag.canceledForResize &&
      !drag.moved &&
      event.type === 'pointerup' &&
      Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) <=
        TAP_SLOP_PX &&
      gameManager.currentTetromino === drag.piece
    if (isTap) gameManager.handleAction(PlayerAction.rotate)
    resetDragState()
  }

  boardCanvas.addEventListener('pointerup', endDrag)
  boardCanvas.addEventListener('pointercancel', endDrag)

  // A non-primary touch need not generate a click, so a tap made while another
  // finger is down would do nothing. While playing, track a completed touch tap
  // on the control separately, then ignore only that touch's compatibility
  // click. Every other activation stays a click.
  /**
   * @param {HTMLElement} control
   * @param {() => void} activate
   */
  function activateOnTap(control, activate) {
    /** @type {{ pointerId: number, x: number, y: number, moved: boolean } | null} */
    let touch = null
    /** @type {number | null} */
    let handledTouch = null
    control.addEventListener('pointerdown', (event) => {
      if (
        event.pointerType !== 'touch' ||
        gameManager.state !== GameState.playing
      )
        return
      if (touch !== null) return
      handledTouch = null
      touch = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        moved: false
      }
    })
    window.addEventListener('pointermove', (event) => {
      if (touch === null || event.pointerId !== touch.pointerId) return
      if (
        Math.hypot(event.clientX - touch.x, event.clientY - touch.y) >
        TAP_SLOP_PX
      )
        touch.moved = true
    })
    window.addEventListener('pointercancel', (event) => {
      if (event.pointerId === touch?.pointerId) touch = null
    })
    window.addEventListener('pointerup', (event) => {
      if (touch === null || event.pointerId !== touch.pointerId) return
      const tap = touch
      touch = null
      const box = control.getBoundingClientRect()
      const inside =
        event.clientX >= box.left &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom
      if (tap.moved || !inside || gameManager.state !== GameState.playing)
        return
      handledTouch = event.pointerId
      activate()
    })
    control.addEventListener('click', (event) => {
      if (
        event instanceof PointerEvent &&
        event.pointerType === 'touch' &&
        event.pointerId === handledTouch
      ) {
        handledTouch = null
        return
      }
      activate()
    })
  }

  return { drag, resetDragState, cancelDragForResize, activateOnTap }
}
