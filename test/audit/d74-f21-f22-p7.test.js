import {
  parseSavedRecord,
  serializeSavedRecord
} from '../../public/game/session.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  GameManager,
  createMemoryStorage
} from '../../public/game/gameManager.js'
/** @typedef {import('../../public/game/gameState.js').Cell} Cell */
import { PlayerAction, GameState } from '../../public/game/gameState.js'
import { createFakeScheduler, newGame } from '../helpers.js'
import { parseJsonObject, present, remove } from '../json.js'

// Write each invalid board directly to confirm the invariant check rejects
// a missing row or cell.
void test('F21: the invariant check flags a board with a missing row or cell', () => {
  /** @type {Array<[string, (g: GameManager) => void]>} */
  const mutations = [
    [
      'delete a whole row',
      (g) => {
        remove(g.gameBoard, 5)
      }
    ],
    [
      'row replaced by a sparse 10-slot array',
      (g) => {
        /** @type {Cell[]} */
        const sparse = []
        sparse.length = 10
        g.gameBoard[3] = sparse
      }
    ],
    [
      'one cell hole in a row',
      (g) => {
        remove(present(g.gameBoard[7]), 3)
      }
    ]
  ]
  for (const [label, mutate] of mutations) {
    const { game } = newGame()
    mutate(game)
    assert.notEqual(game.findInvariantViolation(), null, label)
  }
})

// Level is derived from score. Set the score for each level and allow a
// billionth of a millisecond for floating-point rounding.
void test('F22: the requested gravity delay matches the formula at levels 1 to 2000', () => {
  const { game } = newGame()
  for (let level = 1; level <= 2000; level++) {
    game.score = (level - 1) * 1000
    const got = game.standardDropInterval * 1000
    const want = Math.max(250, 700 - 20 * (level - 1))
    assert.ok(
      Math.abs(got - want) <= 1e-9,
      `level ${String(level)}: got ${String(got)}, want ${String(want)}`
    )
  }
})

// A hand-edited save is accepted if it is valid. Changing the saved hold
// flag grants one more hold after loading.
void test('P7: a hand-edited save granting one more hold is accepted after loading', () => {
  const storage = createMemoryStorage()
  const scheduler = createFakeScheduler()
  const { game } = newGame({ scheduler, storage })
  game.handleAction(PlayerAction.hold)
  assert.equal(game.canHoldTetromino, false, 'one hold is used')
  game.togglePause()
  game.saveGameSession()

  const key = 'tetris.savedGameSession'
  const data = parseJsonObject(
    present(parseSavedRecord(present(storage.getItem(key)))).position
  )
  assert.equal(data.canHoldTetromino, false, 'the used hold is stored')
  data.canHoldTetromino = true
  storage.setItem(key, serializeSavedRecord(JSON.stringify(data), true))

  const loaded = new GameManager({ scheduler: createFakeScheduler(), storage })
  loaded.loadGameSession()
  assert.equal(loaded.state, GameState.paused)
  assert.equal(loaded.canHoldTetromino, true, 'the hand-edited value loads')
  loaded.togglePause()
  loaded.handleAction(PlayerAction.hold)
  assert.equal(loaded.canHoldTetromino, false, 'the granted hold is accepted')
  assert.equal(loaded.state, GameState.playing)
})
