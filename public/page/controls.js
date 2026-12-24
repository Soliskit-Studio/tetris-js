// The score, status and menu controls, kept in step with the engine. Moved
// verbatim out of script.js; behavior is unchanged.

import { GameState } from '../game/gameState.js'

/** @typedef {import('../game/gameManager.js').GameManager} GameManager */

/**
 * @param {object} deps
 * @param {GameManager} deps.gameManager
 * @param {HTMLElement} deps.scoreLabel
 * @param {HTMLElement} deps.highScoreLabel
 * @param {HTMLElement} deps.menuControls
 * @param {HTMLElement} deps.gameOverMessage
 * @param {HTMLElement} deps.announcer
 * @param {HTMLDialogElement} deps.newGameDialog
 * @param {HTMLElement} deps.continueButton
 * @param {HTMLElement} deps.keyHint
 * @param {HTMLElement} deps.playPauseButton
 * @param {string} deps.internalErrorMessage
 * @param {() => boolean} deps.isEngineFault
 * @param {(wanted: boolean) => void} deps.setWakeLock
 */
export function createControls({
  gameManager,
  scoreLabel,
  highScoreLabel,
  menuControls,
  gameOverMessage,
  announcer,
  newGameDialog,
  continueButton,
  keyHint,
  playPauseButton,
  internalErrorMessage,
  isEngineFault,
  setWakeLock
}) {
  // Game Over shows once a game ends, until the next one starts. Not when the
  // page opens, where no game has been played yet.
  let lastState = gameManager.state
  let gameEnded = false

  function syncControls() {
    const highScore = gameManager.highScore
    const isSessionSaved = gameManager.isSessionSaved
    const state = gameManager.state
    const isGameOver = state === GameState.gameOver
    const paused = state === GameState.paused
    if (state !== lastState) gameEnded = isGameOver
    lastState = state
    scoreLabel.textContent = `Score: ${String(gameManager.score)}`
    highScoreLabel.textContent = `High Score: ${String(highScore)}`
    const message = isEngineFault()
      ? internalErrorMessage
      : gameEnded
        ? 'Game Over'
        : ''
    gameOverMessage.hidden = !message
    gameOverMessage.textContent = message
    gameOverMessage.classList.toggle('engine-fault', isEngineFault())
    // Screen readers also hear the final score and a pause. Only update
    // changed text, so repeated checks do not repeat announcements.
    const announcement = isEngineFault()
      ? internalErrorMessage
      : gameEnded
        ? `Game Over. Score: ${String(gameManager.score)}`
        : paused
          ? 'Paused'
          : ''
    if (announcer.textContent !== announcement)
      announcer.textContent = announcement
    // New Game also gives up a paused game, once confirmed; Continue only
    // follows game over.
    menuControls.hidden = !isGameOver && !paused
    const canContinue = isGameOver && isSessionSaved
    continueButton.hidden = !canContinue
    keyHint.textContent = paused
      ? 'Return: New Game    P: Resume'
      : canContinue
        ? 'Return: New Game    C: Continue'
        : 'Return: New Game'
    // The engine asks before New Game gives up a paused game, and this dialog
    // shows the question.
    if (gameManager.isConfirmingNewGame !== newGameDialog.open) {
      if (gameManager.isConfirmingNewGame) newGameDialog.showModal()
      else newGameDialog.close()
    }
    playPauseButton.hidden = isGameOver
    playPauseButton.innerHTML = paused ? '&#9654;' : '&#10074;&#10074;'
    playPauseButton.setAttribute('aria-label', paused ? 'Resume' : 'Pause')
    setWakeLock(gameManager.state === GameState.playing)
  }

  return { syncControls }
}
