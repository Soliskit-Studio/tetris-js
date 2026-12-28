import { test } from 'node:test'
import assert from 'node:assert/strict'

import { GameState } from '../public/game/gameState.js'
import { createControls } from '../public/page/controls.js'

/** A stand-in element that records what the controls set on it. */
function element() {
  const el = {
    hidden: false,
    innerHTML: '',
    open: false,
    writes: 0,
    shows: 0,
    closes: 0,
    text: '',
    get textContent() {
      return this.text
    },
    set textContent(value) {
      this.text = value
      this.writes += 1
    },
    classList: { toggle() {} },
    setAttribute() {},
    showModal() {
      this.shows += 1
      this.open = true
    },
    close() {
      this.closes += 1
      this.open = false
    }
  }
  return el
}

/**
 * Builds the controls on stand-in elements and a game at the given state.
 * @param {string} [state]
 */
function setup(state = GameState.playing) {
  const gameManager = {
    state: /** @type {string} */ (state),
    score: 100,
    highScore: 900,
    isSessionSaved: false,
    isConfirmingNewGame: false
  }
  const els = {
    scoreLabel: element(),
    highScoreLabel: element(),
    menuControls: element(),
    gameOverMessage: element(),
    announcer: element(),
    newGameDialog: element(),
    continueButton: element(),
    keyHint: element(),
    playPauseButton: element()
  }
  const { syncControls } = createControls(
    /** @type {never} */ ({
      ...els,
      gameManager,
      internalErrorMessage: 'Internal error',
      isEngineFault: () => false,
      setWakeLock() {}
    })
  )
  return { gameManager, els, syncControls }
}

void test('the score and high score are shown [DSP-5]', () => {
  const { els, syncControls } = setup()
  syncControls()
  assert.equal(els.scoreLabel.textContent, 'Score: 100')
  assert.equal(els.highScoreLabel.textContent, 'High Score: 900')
})

void test('the menu is hidden while playing and shown while paused or over [DSP-5]', () => {
  const { gameManager, els, syncControls } = setup()
  syncControls()
  assert.equal(els.menuControls.hidden, true)
  gameManager.state = GameState.paused
  syncControls()
  assert.equal(els.menuControls.hidden, false)
  gameManager.state = GameState.gameOver
  syncControls()
  assert.equal(els.menuControls.hidden, false)
})

void test('the pause button shows pause while playing and play while paused [DSP-5]', () => {
  const { gameManager, els, syncControls } = setup()
  syncControls()
  assert.equal(els.playPauseButton.innerHTML, '&#10074;&#10074;')
  gameManager.state = GameState.paused
  syncControls()
  assert.equal(els.playPauseButton.innerHTML, '&#9654;')
})

void test('an unchanged announcement is not written again [DSP-8]', () => {
  const { gameManager, els, syncControls } = setup()
  gameManager.state = GameState.paused
  syncControls()
  syncControls()
  assert.equal(els.announcer.textContent, 'Paused')
  assert.equal(els.announcer.writes, 1)
})

void test('the New Game question opens and closes only when it changes [STA-1]', () => {
  const { gameManager, els, syncControls } = setup(GameState.paused)
  const dialog = els.newGameDialog
  syncControls()
  assert.deepEqual([dialog.shows, dialog.closes], [0, 0])
  gameManager.isConfirmingNewGame = true
  syncControls()
  syncControls()
  assert.deepEqual([dialog.shows, dialog.closes], [1, 0])
  gameManager.isConfirmingNewGame = false
  syncControls()
  syncControls()
  assert.deepEqual([dialog.shows, dialog.closes], [1, 1])
})
