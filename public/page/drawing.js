// Canvas drawing for the board and the piece previews, with the Display P3
// vivid colors. Moved verbatim out of script.js; behavior is unchanged.

import { GameState } from '../game/gameState.js'

/** @typedef {import('../game/gameManager.js').GameManager} GameManager */
/** @typedef {import('../game/tetromino.js').Tetromino} Tetromino */
/** @typedef {import('../script.js').CanvasSize} CanvasSize */

/**
 * @param {object} deps
 * @param {GameManager} deps.gameManager
 * @param {HTMLCanvasElement} deps.boardCanvas
 * @param {(canvas: HTMLCanvasElement) => CanvasSize} deps.sizeOf
 * @param {WeakSet<CanvasRenderingContext2D>} deps.p3Contexts
 */
export function createDrawing({
  gameManager,
  boardCanvas,
  sizeOf,
  p3Contexts
}) {
  // The piece colors stay as sRGB hex in the engine, because saved games
  // identify pieces by them. Drawing the same values in the wider Display P3
  // gamut makes them more vivid on iPhone screens. Maps hex to P3 color.
  /** @type {Map<string, string>} */
  const vividColors = new Map()

  /**
   * @param {CanvasRenderingContext2D} context The context the color is for.
   * @param {string} hex A piece color, #RRGGBB.
   */
  function vivid(context, hex) {
    if (!p3Contexts.has(context)) return hex
    let color = vividColors.get(hex)
    if (!color) {
      const [red, green, blue] = [1, 3, 5].map(
        (start) => parseInt(hex.slice(start, start + 2), 16) / 255
      )
      color = `color(display-p3 ${String(red)} ${String(green)} ${String(blue)})`
      vividColors.set(hex, color)
    }
    return color
  }

  /**
   * @param {CanvasRenderingContext2D} context
   * @param {number} x
   * @param {number} y
   * @param {number} size
   * @param {number} radius
   */
  function roundedRect(context, x, y, size, radius) {
    context.beginPath()
    context.roundRect(x, y, size, size, radius)
  }

  /**
   * @param {CanvasRenderingContext2D} context
   * @param {number} column
   * @param {number} row
   * @param {number} size
   * @param {string} color
   */
  function drawBlock(context, column, row, size, color) {
    context.fillStyle = vivid(context, color)
    roundedRect(context, size * column + 0.5, size * row + 0.5, size - 1, 3)
    context.fill()
  }

  /**
   * @param {CanvasRenderingContext2D} context
   * @param {number} column
   * @param {number} row
   * @param {number} size
   * @param {string} color
   */
  function drawGhostBlock(context, column, row, size, color) {
    context.save()
    context.globalAlpha = 0.5
    context.strokeStyle = vivid(context, color)
    context.lineWidth = 1.5
    roundedRect(context, size * column + 1, size * row + 1, size - 2, 3)
    context.stroke()
    context.restore()
  }

  // At game over only the locked blocks show: a new game deals pieces of its
  // own, and a piece that had no room to appear would cover the stack.
  const showsPieces = () => gameManager.state !== GameState.gameOver

  function drawBoard() {
    const { context, width, height } = sizeOf(boardCanvas)
    const { rows, columns } = gameManager
    const blockSize = Math.min(width / columns, height / rows)
    context.clearRect(0, 0, width, height)

    context.strokeStyle = 'rgba(255, 255, 255, 0.15)'
    context.lineWidth = 0.5
    context.beginPath()
    for (let column = 1; column < columns; column++) {
      context.moveTo(blockSize * column, 0)
      context.lineTo(blockSize * column, blockSize * rows)
    }
    for (let row = 1; row < rows; row++) {
      context.moveTo(0, blockSize * row)
      context.lineTo(blockSize * columns, blockSize * row)
    }
    context.stroke()

    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const cell = gameManager.gameBoard[row][column]
        // A filled cell always has a piece color.
        if (cell.isFilled)
          drawBlock(
            context,
            column,
            row,
            blockSize,
            /** @type {string} */ (cell.color)
          )
      }
    }

    if (!showsPieces()) return
    const tetromino = gameManager.currentTetromino
    for (const cell of gameManager.ghostTetromino.cells) {
      drawGhostBlock(context, cell.column, cell.row, blockSize, tetromino.color)
    }
    for (const cell of tetromino.cells) {
      drawBlock(context, cell.column, cell.row, blockSize, tetromino.color)
    }
  }

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {Tetromino | null} tetromino
   */
  function drawPreview(canvas, tetromino) {
    const { context, width, height } = sizeOf(canvas)
    context.clearRect(0, 0, width, height)
    if (!tetromino) return
    const gridSize = 6
    const blockSize = Math.min(width / gridSize, height / gridSize)
    const shape = tetromino.shape
    // Center the filled cells, not the whole rotation box: a piece rests
    // against one side of its box, so centering the box leaves it off center.
    /** @type {number[]} */
    const rows = []
    /** @type {number[]} */
    const columns = []
    shape.forEach((blocks, row) => {
      blocks.forEach((filled, column) => {
        if (!filled) return
        rows.push(row)
        columns.push(column)
      })
    })
    const firstRow = Math.min(...rows)
    const firstColumn = Math.min(...columns)
    const rowCount = Math.max(...rows) - firstRow + 1
    const columnCount = Math.max(...columns) - firstColumn + 1
    const xOffset =
      (width - columnCount * blockSize) / 2 - firstColumn * blockSize
    const yOffset = (height - rowCount * blockSize) / 2 - firstRow * blockSize
    context.save()
    context.translate(xOffset, yOffset)
    shape.forEach((blocks, row) => {
      blocks.forEach((filled, column) => {
        if (filled) drawBlock(context, column, row, blockSize, tetromino.color)
      })
    })
    context.restore()
  }

  return { drawBoard, drawPreview, showsPieces }
}
