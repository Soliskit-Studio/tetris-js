import { parseSavedRecord } from '../../public/game/session.js'
// The settled N1 reading: a fault after a confirmed New Game stops the game
// safely, the fault is recorded and reported, the old save stays withdrawn
// and its serialized position is kept unchanged while availability metadata
// is withdrawn (setting S2 is kept). The test also checks the recorded fault
// report, dangling timers and the recovery path.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  GameManager,
  createMemoryStorage
} from '../../public/game/gameManager.js'
import { PlayerAction, GameState } from '../../public/game/gameState.js'
import { createFakeScheduler } from '../helpers.js'

void test('a fault after a confirmed New Game stops safely and keeps the old position string [D74, D75]', () => {
  const storage = createMemoryStorage()
  const real = createFakeScheduler()
  let boom = false
  const scheduler = {
    /**
     * @param {() => void} cb
     * @param {number} ms
     */
    setTimeout: (cb, ms) => {
      if (boom) throw new Error('scheduler fault')
      return real.setTimeout(cb, ms)
    },
    /** @param {number} h */
    clearTimeout: (h) => {
      real.clearTimeout(h)
    },
    /** @param {number} ms */
    advance: (ms) => {
      real.advance(ms)
    },
    get pending() {
      return real.pending
    }
  }
  const game = new GameManager({ scheduler, storage })
  game.handleAction(PlayerAction.newGame)
  game.handleAction(PlayerAction.pause)
  assert.equal(game.state, GameState.paused)
  assert.equal(game.isSessionSaved, true)
  const textBefore = storage.getItem('tetris.savedGameSession')
  assert.ok(textBefore !== null && textBefore.length > 0)

  let reports = 0
  game.onFault = () => {
    reports++
  }
  boom = true
  game.handleAction(PlayerAction.newGame) // asks first on the pause screen
  game.handleAction(PlayerAction.newGame) // confirms; the scheduler fault fires here

  assert.equal(
    game.state,
    GameState.gameOver,
    'the game stops safely at game over'
  )
  assert.equal(game.faults.length, 1, 'the fault is recorded')
  assert.equal(reports, 1, 'the fault is reported once')
  assert.equal(game.isSessionSaved, false, 'the old save stays withdrawn')
  assert.notEqual(
    storage.getItem('tetris.isSessionSaved'),
    'true',
    'the stored save flag stays withdrawn'
  )
  const textAfter = storage.getItem('tetris.savedGameSession')
  assert.ok(textAfter !== null, 'the saved session is still stored')
  const recordAfter = parseSavedRecord(textAfter)
  const recordBefore = parseSavedRecord(textBefore)
  assert.ok(
    recordAfter !== null && recordBefore !== null,
    'the stored save records parse'
  )
  assert.equal(
    recordAfter.position,
    recordBefore.position,
    'the exact stored position string is kept unchanged'
  )
  assert.equal(scheduler.pending, 0, 'no timer is left dangling')

  boom = false
  game.handleAction(PlayerAction.newGame)
  assert.equal(game.state, GameState.playing, 'a fresh New Game recovers')
})
