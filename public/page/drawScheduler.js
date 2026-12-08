// Drawing on demand. Draws only when something may have changed: the engine
// reports every action and timer, and the page asks after storage changes
// and drawing errors. In between the page sleeps instead of waking up every
// frame. Moved verbatim out of script.js; behavior is unchanged.

/** @typedef {import('../game/gameManager.js').GameManager} GameManager */
/** @typedef {import('../game/tetromino.js').Tetromino} Tetromino */
/** @typedef {import('../game/position.js').Position} Position */
/** @typedef {import('../script.js').CanvasSize} CanvasSize */

/**
 * @param {object} deps
 * @param {GameManager} deps.gameManager
 * @param {HTMLCanvasElement} deps.boardCanvas
 * @param {HTMLCanvasElement} deps.heldCanvas
 * @param {HTMLCanvasElement[]} deps.nextCanvases
 * @param {Map<HTMLCanvasElement, CanvasSize>} deps.canvasSizes
 * @param {() => void} deps.drawBoard
 * @param {(canvas: HTMLCanvasElement, tetromino: Tetromino | null) => void} deps.drawPreview
 * @param {() => boolean} deps.showsPieces
 * @param {() => void} deps.syncControls
 * @param {() => boolean} deps.isEngineFault
 * @param {(kind: "drawing") => void} deps.showProblem
 */
export function createDrawScheduler({
  gameManager,
  boardCanvas,
  heldCanvas,
  nextCanvases,
  canvasSizes,
  drawBoard,
  drawPreview,
  showsPieces,
  syncControls,
  isEngineFault,
  showProblem
}) {
  let lastSnapshot = ''

  // What each canvas showed when it was last drawn, so frames where nothing
  // moved skip drawing. The engine counts every change to the locked blocks in
  // boardVersion, and makes a new position object whenever the piece moves, so
  // comparing these is enough. Game over hides the pieces without changing
  // them, so that is noted too.
  /** @type {{ piece?: Tetromino, position?: Position, rotationState?: number, boardVersion?: number, showsPieces?: boolean }} */
  let drawnBoard = {}
  /** @type {Map<HTMLCanvasElement, Tetromino | null>} */
  const drawnPreviews = new Map()

  function boardChanged() {
    const piece = gameManager.currentTetromino
    return (
      piece !== drawnBoard.piece ||
      piece.position !== drawnBoard.position ||
      piece.rotationState !== drawnBoard.rotationState ||
      gameManager.boardVersion !== drawnBoard.boardVersion ||
      showsPieces() !== drawnBoard.showsPieces
    )
  }

  function syncChangedControls() {
    const snapshot = `${gameManager.state}|${String(gameManager.score)}|${String(gameManager.isSessionSaved)}|${String(gameManager.isConfirmingNewGame)}|${String(isEngineFault())}`
    if (snapshot !== lastSnapshot) {
      syncControls()
      lastSnapshot = snapshot
    }
  }

  // Returns whether anything was drawn, so callers can tell a real drawing
  // frame from an idle pass that only checked the unchanged caches.
  function drawIfChanged() {
    syncChangedControls()
    let drew = false
    if (canvasSizes.has(boardCanvas) && boardChanged()) {
      drawBoard()
      drew = true
      const piece = gameManager.currentTetromino
      drawnBoard = {
        piece,
        position: piece.position,
        rotationState: piece.rotationState,
        boardVersion: gameManager.boardVersion,
        showsPieces: showsPieces()
      }
    }
    const pieces = showsPieces()
    /** @type {Array<[HTMLCanvasElement, Tetromino | null]>} */
    const previews = [[heldCanvas, pieces ? gameManager.heldTetromino : null]]
    nextCanvases.forEach((canvas, index) =>
      previews.push([canvas, pieces ? gameManager.nextTetrominos[index] : null])
    )
    for (const [canvas, tetromino] of previews) {
      if (!canvasSizes.has(canvas)) continue
      if (drawnPreviews.has(canvas) && drawnPreviews.get(canvas) === tetromino)
        continue
      drawPreview(canvas, tetromino)
      drew = true
      drawnPreviews.set(canvas, tetromino)
    }
    return drew
  }

  function redrawAll() {
    drawnBoard = {}
    drawnPreviews.clear()
    return drawIfChanged()
  }

  // A drawing error is reported once per unbroken failure streak, and the
  // drawing caches are cleared so the next frame retries the full draw. A frame
  // that actually drew without failing clears the report flag, so the first
  // error of the next streak is reported again.
  let renderErrorReported = false

  /** @param {() => boolean} draw Returns whether it drew anything. */
  function drawSafely(draw) {
    try {
      if (draw()) renderErrorReported = false
    } catch (error) {
      drawnBoard = {}
      drawnPreviews.clear()
      lastSnapshot = ''
      // The player is told first, so a refused console report cannot hide it.
      if (!renderErrorReported) showProblem('drawing')
      if (!renderErrorReported)
        console.error('Tetris drawing error, retrying next frame:', error)
      renderErrorReported = true
      requestDraw()
    }
  }

  let drawRequested = false
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let drawRetryTimer

  function cancelDrawRetry() {
    clearTimeout(drawRetryTimer)
    drawRetryTimer = undefined
  }

  /** @param {unknown} error */
  function reportDrawRequestError(error) {
    try {
      console.error('Tetris draw request error:', error)
    } catch {
      // A refused report must not lose the redraw or stop a valid game.
    }
  }

  function requestDraw(allowRetry = true) {
    if (drawRequested) return
    cancelDrawRetry()
    drawRequested = true
    try {
      requestAnimationFrame(() => {
        drawRequested = false
        drawSafely(drawIfChanged)
      })
    } catch (error) {
      drawRequested = false
      reportDrawRequestError(error)
      if (allowRetry && document.visibilityState === 'visible') {
        try {
          drawRetryTimer = setTimeout(() => {
            drawRetryTimer = undefined
            if (document.visibilityState === 'visible') requestDraw(false)
          }, 100)
        } catch (error) {
          reportDrawRequestError(error)
        }
      }
      // The engine's state and drawing caches retain what still needs drawing.
      // A refused fallback waits for a genuine trigger or visibility return.
    }
  }

  // Another tab's save invalidates the controls snapshot.
  function invalidateSnapshot() {
    lastSnapshot = ''
  }

  return {
    requestDraw,
    cancelDrawRetry,
    drawSafely,
    redrawAll,
    syncChangedControls,
    invalidateSnapshot
  }
}
