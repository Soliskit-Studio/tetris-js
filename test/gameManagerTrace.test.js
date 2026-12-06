import { test } from 'node:test'
import assert from 'node:assert/strict'

import { GameManager, createMemoryStorage } from '../public/game/gameManager.js'
import { GameState, PlayerAction } from '../public/game/gameState.js'
import { position } from '../public/game/position.js'
import {
  parseSavedRecord,
  serializeSavedRecord
} from '../public/game/session.js'
import { PieceColors } from '../public/game/tetrominoFactory.js'
import {
  createFakeScheduler,
  dropVerticalIIntoColumn9,
  fillRows,
  filled,
  filledCells,
  fixedFactory,
  newGame,
  sequenceFactory,
  repeatUntil
} from './helpers.js'
import { oracle } from './saveOracle.js'
import { jsonObject, parseJsonObject, stringifyLike } from './json.js'
import {
  DATA,
  FLAG,
  landOnSurface,
  manager,
  parseRecord,
  readRecord,
  removeStored,
  snapshot
} from './gameManagerHarness.js'

const { cyan, yellow, purple, green } = PieceColors

// Actual normal-action A/B trace; these literal byte checks are not a full
// independent semantic-good-save proof or certification of the audit gap.
function priorSave() {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const reports = []
  const { game, storage, scheduler } = newGame({
    factory: fixedFactory(PieceColors.cyan),
    onFault: (fault) => reports.push(fault)
  })
  game.handleAction(PlayerAction.pause)
  const a = storage.getItem(DATA)
  assert.ok(a)
  assert.equal(
    jsonObject(
      jsonObject(parseJsonObject(parseRecord(a).position).currentTetromino)
        .position
    ).column,
    3
  )
  game.handleAction(PlayerAction.resume)
  game.handleAction(PlayerAction.moveLeft)
  return { game, storage, scheduler, reports, a }
}

for (const failedWrite of ['atomic record']) {
  for (const refuseWithdrawal of [false, true]) {
    void test(`${failedWrite} failure preserves A bytes and withdraws, withdrawal refused=${String(refuseWithdrawal)} [STA-4] [SAF-2]`, () => {
      const { game, storage, scheduler, reports, a } = priorSave()
      storage.setItem(FLAG, 'true')
      /** @type {[string, string][]} */
      const writes = []
      const setItem = storage.setItem.bind(storage)
      storage.setItem = (key, value) => {
        writes.push([key, value])
        if (
          key === DATA &&
          (parseSavedRecord(value)?.available || refuseWithdrawal)
        )
          throw new Error('refused')
        setItem(key, value)
      }
      game.handleAction(PlayerAction.pause)
      assert.equal(game.state, GameState.paused)
      assert.equal(scheduler.pending, 0)
      assert.deepEqual(reports, [])
      assert.equal(readRecord(storage, DATA).position, parseRecord(a).position)
      assert.equal(readRecord(storage, DATA).available, refuseWithdrawal)
      if (refuseWithdrawal) assert.equal(storage.getItem(DATA), a)
      assert.equal(game.isSessionSaved, false)
      assert.equal(game.sessionSaveWithdrawn, true)
      assert.deepEqual(
        writes.map(([key, value]) => [key, parseRecord(value).available]),
        [
          [DATA, true],
          [DATA, false]
        ]
      )
      // Recovery of storage alone or an external publication is not a save
      // by this session, even when the earlier withdrawal landed.
      storage.setItem = setItem
      const other = manager(storage)
      other.handleAction(PlayerAction.newGame)
      other.handleAction(PlayerAction.pause)
      game.storageChanged()
      assert.equal(game.isSessionSaved, false)
      game.isSessionSaved = true // raw flag publication must not clear latch
      assert.equal(game.isSessionSaved, false)
      game.handleAction(PlayerAction.resume)
      game.handleAction(PlayerAction.pause)
      assert.equal(game.isSessionSaved, true)
      assert.equal(game.sessionSaveWithdrawn, false)
      assert.equal(
        jsonObject(
          jsonObject(
            parseJsonObject(readRecord(storage, DATA).position).currentTetromino
          ).position
        ).column,
        2
      )
    })
  }
}

void test('a prior game-written save passes the independent oracle after a refused rewrite [STA-4] [SAF-2]', () => {
  const { game, storage, reports, a } = priorSave()
  oracle(a)
  const setItem = storage.setItem.bind(storage)
  storage.setItem = (key, value) => {
    if (key === DATA) throw new Error('refused')
    setItem(key, value)
  }
  game.handleAction(PlayerAction.pause)
  storage.setItem = setItem
  assert.equal(game.state, GameState.paused)
  assert.deepEqual(reports, [])
  assert.equal(storage.getItem(DATA), a)
  assert.equal(
    oracle(storage.getItem(DATA)).currentTetromino.position.column,
    3
  )
  assert.equal(game.isSessionSaved, false)
  assert.equal(game.sessionSaveWithdrawn, true)
})

for (const initiallyWithdrawn of [false, true]) {
  void test(`interleaved readers see only completed A then B, writer latch starts ${String(initiallyWithdrawn)} [STA-4]`, () => {
    const { game, storage, a } = priorSave()
    storage.setItem(FLAG, 'true')
    game.sessionSaveWithdrawn = initiallyWithdrawn
    const observer = manager(storage)
    const setItem = storage.setItem.bind(storage)
    /** @type {[string, number][]} */
    const points = []
    storage.setItem = (key, value) => {
      setItem(key, value)
      if (key !== FLAG && key !== DATA) return
      observer.storageChanged()
      assert.equal(observer.isSessionSaved, true)
      observer.loadGameSession()
      const column = observer.currentTetromino.position.column
      points.push([key, column])
      if (key === FLAG) {
        assert.equal(storage.getItem(DATA), a)
        assert.equal(game.sessionSaveWithdrawn, initiallyWithdrawn)
      } else {
        assert.notEqual(storage.getItem(DATA), a)
        assert.equal(
          game.sessionSaveWithdrawn,
          initiallyWithdrawn,
          'clears only after payload operation returns'
        )
      }
    }
    game.handleAction(PlayerAction.pause)
    storage.setItem = setItem
    assert.deepEqual(points, [[DATA, 2]])
    assert.equal(game.sessionSaveWithdrawn, false)
    assert.equal(game.isSessionSaved, true)
  })
}

void test('a later engine fault retains fully completed B without rollback or withdrawal [STA-4] [SAF-3]', () => {
  const { game, storage, scheduler, reports, a } = priorSave()
  game.handleAction(PlayerAction.pause)
  const b = storage.getItem(DATA)
  assert.notEqual(b, a)
  assert.ok(b)
  assert.equal(
    jsonObject(
      jsonObject(parseJsonObject(parseRecord(b).position).currentTetromino)
        .position
    ).column,
    2
  )
  const fault = new Error('after completed save')
  game.guard(() => {
    throw fault
  })
  assert.equal(game.state, GameState.gameOver)
  assert.equal(scheduler.pending, 0)
  assert.equal(storage.getItem(DATA), b)
  assert.equal(readRecord(storage, DATA).available, true)
  assert.equal(game.isSessionSaved, true)
  assert.equal(reports.length, 1)
  assert.equal(reports[0].error, fault)
  const restored = manager(storage)
  restored.handleAction(PlayerAction.continueGame)
  assert.equal(restored.state, GameState.paused)
  assert.equal(restored.currentTetromino.position.column, 2)
})

for (const bad of ['{invalid json', '{}', JSON.stringify({ score: 0 })]) {
  for (const refuseWithdrawal of [false, true]) {
    void test(`availability rejects invalid content ${bad}, withdrawal refused=${String(refuseWithdrawal)} [STA-4] [SAF-1]`, () => {
      const storage = createMemoryStorage()
      storage.setItem(FLAG, 'true')
      storage.setItem(DATA, bad)
      const setItem = storage.setItem
      /** @type {[string, unknown][]} */
      const writes = []
      storage.setItem = (key, value) => {
        writes.push([key, value])
        if (refuseWithdrawal) throw new Error('refused')
        setItem(key, value)
      }
      const game = manager(storage)
      assert.equal(game.isSessionSaved, false)
      assert.deepEqual(writes, [[FLAG, 'false']])
      assert.equal(storage.getItem(DATA), bad)
      assert.equal(game.sessionSaveWithdrawn, true)
      for (let i = 0; i < 60; i++) assert.equal(game.isSessionSaved, false)
      game.handleAction(PlayerAction.continueGame)
      assert.equal(game.state, GameState.gameOver)
      assert.deepEqual(
        writes,
        [[FLAG, 'false']],
        'latch avoids repeated writes'
      )
    })
  }
}

for (const key of [DATA]) {
  for (const kind of ['absent', 'unreadable']) {
    void test(`${key} ${kind} makes availability false without withdrawal or mutation [STA-4] [SAF-2]`, () => {
      const { storage } = priorSave()
      storage.setItem(FLAG, 'true')
      const getItem = storage.getItem.bind(storage)
      /** @type {[string, string][]} */
      const writes = []
      storage.getItem = (k) => {
        if (k === key) {
          if (kind === 'unreadable') throw new Error('refused read')
          return null
        }
        return getItem(k)
      }
      storage.setItem = (k, v) => writes.push([k, v])
      const game = manager(storage)
      assert.equal(game.readSaveItem(key).kind, kind)
      assert.equal(game.isSessionSaved, false)
      game.handleAction(PlayerAction.continueGame)
      assert.equal(game.state, GameState.gameOver)
      assert.equal(game.sessionSaveWithdrawn, false)
      assert.deepEqual(writes, [])
    })
  }
}

for (const flag of ['', 'TRUE', 'false', '1']) {
  void test(`the former flag does not govern new-format availability, including ${JSON.stringify(flag)} [STA-4]`, () => {
    const { storage } = priorSave()
    storage.setItem(FLAG, flag)
    const game = manager(storage)
    assert.equal(game.isSessionSaved, true)
    assert.equal(game.sessionSaveWithdrawn, false)
  })
}

void test('one complete record read is cached until actual invalidation [DSP-3] [STA-4]', () => {
  const { storage } = priorSave()
  storage.setItem(FLAG, 'true')
  /** @type {Record<string, number>} */
  const reads = { [FLAG]: 0, [DATA]: 0 }
  const getItem = storage.getItem.bind(storage)
  storage.getItem = (key) => {
    reads[key] += 1
    return getItem(key)
  }
  const game = manager(storage)
  for (let i = 0; i < 60; i++) assert.equal(game.isSessionSaved, true)
  assert.deepEqual(reads, { [FLAG]: 0, [DATA]: 1 })
  game.storageChanged()
  for (let i = 0; i < 60; i++) assert.equal(game.isSessionSaved, true)
  assert.deepEqual(reads, { [FLAG]: 0, [DATA]: 2 })
  // A real completed local save invalidates the cached record result.
  game.handleAction(PlayerAction.continueGame)
  game.saveGameSession()
  const before = reads[DATA]
  assert.equal(game.isSessionSaved, true)
  assert.equal(reads[DATA], before + 1)
  assert.equal(game.isSessionSaved, true)
  assert.equal(reads[DATA], before + 1, 'one read after actual publication')
})

for (const changed of [
  'valid B',
  'invalid',
  'absent',
  'unreadable',
  'unavailable record'
]) {
  void test(`Continue freshly reads after cached A, changed to ${changed} [STA-4] [SAF-1] [SAF-2]`, () => {
    const { game: writer, storage, a } = priorSave()
    storage.setItem(FLAG, 'true')
    const game = manager(storage)
    assert.equal(game.isSessionSaved, true)
    writer.handleAction(PlayerAction.pause)
    const b = storage.getItem(DATA)
    assert.notEqual(a, b)
    if (changed === 'invalid') storage.setItem(DATA, '{}')
    if (changed === 'absent') {
      removeStored(storage, DATA)
    }
    if (changed === 'unreadable') {
      const getItem = storage.getItem.bind(storage)
      storage.getItem = (key) => {
        if (key === DATA) throw new Error('refused')
        return getItem(key)
      }
    }
    assert.ok(b)
    if (changed === 'unavailable record')
      storage.setItem(
        DATA,
        serializeSavedRecord(parseRecord(b).position, false)
      )
    const beforeBoard = game.gameBoard
    game.handleAction(PlayerAction.continueGame)
    if (changed === 'valid B') {
      assert.equal(game.state, GameState.paused)
      assert.equal(game.currentTetromino.position.column, 2)
      assert.notEqual(game.gameBoard, beforeBoard)
    } else {
      assert.equal(game.state, GameState.gameOver)
      assert.equal(game.gameBoard, beforeBoard)
      assert.equal(game.sessionSaveWithdrawn, changed === 'invalid')
      assert.equal(
        storage.getItem(FLAG),
        changed === 'invalid' ? 'false' : 'true'
      )
    }
  })
}

void test('assigning true cannot publish or clear local withdrawal [STA-4] [SAF-2]', () => {
  const { storage } = priorSave()
  const game = manager(storage)
  game.isSessionSaved = false
  const before = storage.getItem(DATA)
  game.isSessionSaved = true
  assert.equal(storage.getItem(DATA), before)
  assert.equal(game.sessionSaveWithdrawn, true)
})

void test('fresh Continue with unavailable content is a nonthrowing no-op, not an engine fault [STA-4] [SAF-2]', () => {
  for (const value of [null, '{}']) {
    const storage = createMemoryStorage()
    storage.setItem(FLAG, 'true')
    if (value !== null) storage.setItem(DATA, value)
    /** @type {import('../public/game/gameManager.js').Fault[]} */
    const reports = []
    const game = new GameManager({
      storage,
      scheduler: createFakeScheduler(),
      onFault: (fault) => reports.push(fault)
    })
    const before = snapshot(game)
    assert.doesNotThrow(() => {
      game.loadGameSession()
    })
    assert.equal(snapshot(game), before)
    assert.deepEqual(reports, [])
  }
})

void test('fresh Continue invalidates earlier cached ineligibility after restoring valid content [STA-4] [DSP-3]', () => {
  const { storage } = priorSave()
  const record = storage.getItem(DATA)
  assert.ok(record)
  if (typeof record !== 'string')
    assert.fail('a written record is always a string')
  storage.setItem(
    DATA,
    serializeSavedRecord(parseRecord(record).position, false)
  )
  const game = manager(storage)
  assert.equal(game.isSessionSaved, false)
  storage.setItem(DATA, record)
  game.handleAction(PlayerAction.continueGame)
  assert.equal(game.state, GameState.paused)
  assert.equal(game.isSessionSaved, true)
})

void test('payload write invalidates a reentrant eligibility check during publication [STA-4] [DSP-3]', () => {
  const { game, storage } = priorSave()
  removeStored(storage, DATA)
  game.sessionSaveWithdrawn = false
  const setItem = storage.setItem.bind(storage)
  storage.setItem = (key, value) => {
    if (key === DATA)
      assert.equal(game.isSessionSaved, false, 'payload still absent')
    setItem(key, value)
  }
  game.handleAction(PlayerAction.pause)
  assert.equal(
    game.isSessionSaved,
    true,
    'completed payload invalidated the earlier false cache'
  )
})

void test('assigning true on an available record is a no-op, and withdrawn records are not rewritten [STA-4] [SAF-2]', () => {
  const { game, storage } = priorSave()
  const before = storage.getItem(DATA)
  game.isSessionSaved = true
  assert.equal(game.sessionSaveWithdrawn, false)
  assert.equal(storage.getItem(DATA), before)
  assert.equal(game.isSessionSaved, true)
  game.isSessionSaved = false
  const withdrawn = storage.getItem(DATA)
  /** @type {[string, unknown][]} */
  const writes = []
  storage.setItem = (key, value) => writes.push([key, value])
  game.isSessionSaved = false
  assert.deepEqual(writes, [])
  assert.equal(storage.getItem(DATA), withdrawn)
})

void test('restoring a saved position cancels a pre-existing lock timer [STA-4] [PLY-6]', () => {
  const { storage } = priorSave()
  const scheduler = createFakeScheduler()
  const game = new GameManager({ storage, scheduler })
  game.lockDelayTask = scheduler.setTimeout(
    () => assert.fail('obsolete lock timer fired'),
    10
  )
  game.loadGameSession()
  assert.equal(game.lockDelayTask, null)
  assert.equal(scheduler.pending, 0)
  scheduler.advance(20)
})

void test('invalid constructed save content withdraws and reports through the guarded safe stop [STA-4] [SAF-1] [SAF-3]', () => {
  const { game, storage, scheduler, reports, a } = priorSave()
  // The engine state remains valid; the serializer emits invalid content.
  const original = JSON.stringify
  let constructions = 0
  /**
   * @param {unknown} value
   * @param {unknown} replacer
   * @param {unknown} space
   * @returns {string}
   */
  JSON.stringify = function (value, replacer, space) {
    if (
      typeof value === 'object' &&
      value !== null &&
      Object.hasOwn(value, 'gameBoard') &&
      Object.hasOwn(value, 'nextTetrominos')
    ) {
      constructions++
      return stringifyLike(original, { ...value, score: -1 }, replacer, space)
    }
    return stringifyLike(original, value, replacer, space)
  }
  try {
    game.handleAction(PlayerAction.pause)
  } finally {
    JSON.stringify = original
  }
  assert.equal(constructions, 1)
  assert.equal(game.state, GameState.gameOver)
  assert.equal(game.gameLoopTask, null)
  assert.equal(game.lockDelayTask, null)
  assert.equal(scheduler.pending, 0)
  assert.equal(reports.length, 1)
  assert.equal(game.faults.length, 1)
  assert.equal(reports[0], game.faults[0])
  assert.equal(reports[0].reason, 'unexpected error')
  assert.ok(reports[0].error instanceof Error)
  const record = readRecord(storage, DATA)
  assert.equal(record.available, false)
  assert.equal(record.position, parseRecord(a).position)
  assert.equal(game.sessionSaveWithdrawn, true)
})

void test('ordinary spawn and held-piece game over withdraw an existing available record [STA-3] [STA-4] [PLY-7]', () => {
  for (const route of ['next', 'held']) {
    const { game, storage } = newGame({
      factory: sequenceFactory([purple, yellow, green])
    })
    if (route === 'held') {
      game.handleAction(PlayerAction.hold)
      game.handleAction(PlayerAction.drop)
    }
    game.handleAction(PlayerAction.pause)
    const before = readRecord(storage, DATA).position
    game.handleAction(PlayerAction.resume)
    game.currentTetromino.position = position(12, 3)
    for (let row = 0; row < 3; row++)
      for (let column = 0; column < 10; column++)
        game.gameBoard[row][column] = { isFilled: true, color: cyan }
    if (route === 'next') game.generateNextTetromino()
    else game.holdTetromino()
    assert.equal(game.state, GameState.gameOver)
    const record = readRecord(storage, DATA)
    assert.equal(record.available, false)
    assert.equal(record.position, before)
    assert.equal(game.sessionSaveWithdrawn, true)
  }
})

void test('a resting move with no running delay starts one, and terminal line clears never save [PLY-6] [STA-3] [STA-4]', () => {
  const { game } = newGame({ factory: fixedFactory(yellow) })
  landOnSurface(game)
  game.cancelLockDelay()
  game.handleAction(PlayerAction.moveLeft)
  assert.notEqual(game.lockDelayTask, null)
  game.lockDelayResetCount = 15
  game.cancelLockDelay()
  game.handleAction(PlayerAction.moveRight)
  assert.equal(
    filledCells(game),
    4,
    'resting count15 with no deadline locks at once'
  )
  let saves = 0
  const terminal = newGame({ factory: fixedFactory(cyan) }).game
  terminal.saveGameSession = () => {
    saves++
  }
  terminal.clearFullRows = () => true
  terminal.generateNextTetromino = () => {
    terminal.state = GameState.gameOver
  }
  terminal.lockAndSpawnNext()
  assert.equal(saves, 0)
})

void test('moving onto a ledge starts the lock delay at once, without using a reset [PLY-6]', () => {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const faults = []
  const { game, scheduler } = newGame({
    factory: fixedFactory(yellow),
    onFault: (fault) => faults.push(fault)
  })
  game.gameBoard[7][3] = filled()
  for (let i = 0; i < 5; i++) game.softDrop() // rows 5 and 6, just above the ledge's row
  assert.equal(game.lockDelayTask, null)
  game.handleAction(PlayerAction.moveLeft)
  assert.notEqual(game.lockDelayTask, null)
  assert.equal(game.lockDelayResetCount, 0)
  scheduler.advance(499)
  assert.equal(filledCells(game), 1)
  scheduler.advance(1)
  assert.equal(filledCells(game), 5)
  assert.deepEqual(faults, [])
})

void test('turning onto a ledge starts the lock delay at once [PLY-6]', () => {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const faults = []
  const { game, scheduler } = newGame({
    factory: fixedFactory(purple),
    onFault: (fault) => faults.push(fault)
  })
  game.gameBoard[8][4] = filled()
  for (let i = 0; i < 5; i++) game.softDrop()
  assert.equal(game.lockDelayTask, null)
  game.handleAction(PlayerAction.rotate) // the stem now points down at the ledge
  assert.equal(game.currentTetromino.rotationState, 1)
  assert.equal(game.isOnSurface, true)
  assert.notEqual(game.lockDelayTask, null)
  scheduler.advance(500)
  assert.equal(filledCells(game), 5)
  assert.deepEqual(faults, [])
})

void test('a new piece that appears resting on the stack starts its lock delay at once [PLY-6]', () => {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const faults = []
  const { game, scheduler } = newGame({
    factory: fixedFactory(yellow),
    onFault: (fault) => faults.push(fault)
  })
  for (let i = 0; i < 4; i++) game.handleAction(PlayerAction.moveLeft)
  game.gameBoard[2][4] = filled() // under where the next piece appears
  game.handleAction(PlayerAction.drop)
  assert.equal(game.currentTetromino.position.row, 0)
  assert.notEqual(game.lockDelayTask, null)
  scheduler.advance(499)
  assert.equal(filledCells(game), 5)
  scheduler.advance(1)
  assert.equal(filledCells(game), 9)
  assert.deepEqual(faults, [])
})

void test('a held piece swapped in resting on the stack starts its lock delay at once [PLY-6] [PLY-7]', () => {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const faults = []
  const { game, scheduler } = newGame({
    factory: sequenceFactory([purple, yellow, green]),
    onFault: (fault) => faults.push(fault)
  })
  game.handleAction(PlayerAction.hold) // holds T, plays O
  for (let i = 0; i < 4; i++) game.handleAction(PlayerAction.moveLeft)
  game.handleAction(PlayerAction.drop) // O locks, plays S
  game.gameBoard[2][4] = filled() // under where the T appears
  game.handleAction(PlayerAction.hold)
  assert.equal(game.currentTetromino.color, purple)
  assert.notEqual(game.lockDelayTask, null)
  scheduler.advance(500)
  assert.equal(filledCells(game), 9)
  assert.deepEqual(faults, [])
})

/** @type {[string, number, number][]} */
const scoreCases = [
  ['exact hit', Number.MAX_SAFE_INTEGER - 100, Number.MAX_SAFE_INTEGER],
  ['crossing award', Number.MAX_SAFE_INTEGER - 50, Number.MAX_SAFE_INTEGER - 50]
]
for (const [name, start, final] of scoreCases) {
  void test(`score limit ends on ${name} without another piece, save or timer [SCO-1] [SCO-2] [STA-3] [STA-4] [SAF-4]`, () => {
    /** @type {import('../public/game/gameManager.js').Fault[]} */
    const faults = []
    const { game, scheduler, storage } = newGame({
      factory: fixedFactory(PieceColors.cyan),
      onFault: (fault) => faults.push(fault)
    })
    game.score = start
    game.togglePause()
    const saved = readRecord(storage, 'tetris.savedGameSession')
    game.togglePause()
    let generated = 0
    const generate = game.factory.generate.bind(game.factory)
    game.factory.generate = () => {
      generated += 1
      return generate()
    }
    fillRows(game, [19], [9])
    dropVerticalIIntoColumn9(game)
    assert.equal(game.state, GameState.gameOver)
    assert.equal(
      filledCells(game),
      3,
      'the completed row disappears and the three blocks above move down'
    )
    assert.ok(game.gameBoard[19][9].isFilled)
    assert.equal(game.gameBoard[16][9].isFilled, false)
    assert.equal(game.score, final)
    assert.equal(game.highScore, final)
    assert.equal(game.level, Math.floor(final / 1000) + 1)
    assert.equal(generated, 0)
    assert.equal(scheduler.pending, 0)
    assert.equal(game.isSessionSaved, false)
    const withdrawn = readRecord(storage, 'tetris.savedGameSession')
    assert.equal(withdrawn.available, false)
    assert.equal(withdrawn.position, saved.position)
    assert.deepEqual(faults, [])
    assert.equal(game.findInvariantViolation(), null)
    scheduler.advance(10000)
    assert.equal(game.score, final)
    assert.equal(scheduler.pending, 0)
    const fresh = new GameManager({ storage, scheduler })
    assert.equal(fresh.isSessionSaved, false)
  })
}

void test('a crossing award ends normally with a real lock delay pending [SCO-1] [STA-3] [STA-4] [SAF-4]', () => {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const faults = []
  const { game, scheduler, storage } = newGame({
    factory: fixedFactory(PieceColors.cyan),
    onFault: (fault) => faults.push(fault)
  })
  const final = Number.MAX_SAFE_INTEGER - 50
  game.score = final
  game.togglePause()
  const saved = readRecord(storage, 'tetris.savedGameSession')
  game.togglePause()
  let generated = 0
  const generate = game.factory.generate.bind(game.factory)
  game.factory.generate = () => {
    generated += 1
    return generate()
  }
  fillRows(game, [19], [9])
  game.handleAction(PlayerAction.rotate)
  for (let i = 0; i < 4; i++) game.handleAction(PlayerAction.moveRight)
  landOnSurface(game)
  assert.equal(game.state, GameState.playing)
  assert.notEqual(
    game.lockDelayTask,
    null,
    'touchdown starts a real lock delay'
  )
  assert.ok(scheduler.pending > 0)
  game.handleAction(PlayerAction.drop)
  assert.equal(game.state, GameState.gameOver)
  assert.equal(filledCells(game), 3)
  assert.ok(game.gameBoard[19][9].isFilled)
  assert.equal(game.gameBoard[16][9].isFilled, false)
  assert.equal(game.score, final)
  assert.equal(game.highScore, final)
  assert.equal(generated, 0)
  assert.equal(game.gameLoopTask, null)
  assert.equal(game.lockDelayTask, null)
  assert.equal(scheduler.pending, 0)
  assert.equal(game.isSessionSaved, false)
  const withdrawn = readRecord(storage, 'tetris.savedGameSession')
  assert.equal(withdrawn.available, false)
  assert.equal(withdrawn.position, saved.position)
  assert.deepEqual(
    faults,
    [],
    'ordinary score-limit ending does not enter fault containment'
  )
  assert.equal(game.findInvariantViolation(), null)
  const terminal = snapshot(game)
  scheduler.advance(10000)
  assert.equal(snapshot(game), terminal)
  assert.equal(scheduler.pending, 0)
  assert.deepEqual(faults, [])
})

void test('a saved score at the ceiling restores paused and ends on resume [STA-4] [SCO-2] [SAF-4]', () => {
  /** @type {import('../public/game/gameManager.js').Fault[]} */
  const faults = []
  const { game, scheduler, storage } = newGame({
    onFault: (fault) => faults.push(fault)
  })
  game.score = Number.MAX_SAFE_INTEGER
  game.togglePause()
  const restored = new GameManager({
    storage,
    scheduler,
    onFault: (fault) => faults.push(fault)
  })
  restored.handleAction(PlayerAction.continueGame)
  assert.equal(restored.state, GameState.paused)
  assert.equal(restored.score, Number.MAX_SAFE_INTEGER)
  restored.handleAction(PlayerAction.resume)
  assert.equal(restored.state, GameState.gameOver)
  assert.equal(restored.score, Number.MAX_SAFE_INTEGER)
  assert.equal(restored.isSessionSaved, false)
  assert.equal(scheduler.pending, 0)
  assert.deepEqual(faults, [])
})

void test('a safe nonmultiple score can still earn a full award below the limit [SCO-1] [STA-4]', () => {
  const { game } = newGame({ factory: fixedFactory(PieceColors.cyan) })
  game.score = 151
  fillRows(game, [19], [9])
  dropVerticalIIntoColumn9(game)
  assert.equal(game.score, 251)
  assert.equal(game.state, GameState.playing)
})

void test('a missing or invalid stored high score reads as 0 [SCO-3] [SAF-2]', () => {
  const storage = createMemoryStorage()
  assert.equal(
    new GameManager({ scheduler: createFakeScheduler(), storage }).highScore,
    0
  )
  storage.setItem('tetris.highScore', 'not a number')
  assert.equal(
    new GameManager({ scheduler: createFakeScheduler(), storage }).highScore,
    0
  )
})

void test('topping out stops all timers [STA-3]', () => {
  const { game, scheduler } = newGame({ factory: fixedFactory(yellow) })
  repeatUntil(
    () => game.state !== GameState.playing,
    () => {
      game.handleAction(PlayerAction.drop)
    },
    'the game ending'
  )
  assert.equal(game.state, GameState.gameOver)
  assert.equal(scheduler.pending, 0)
  const before = snapshot(game)
  scheduler.advance(10000)
  assert.equal(snapshot(game), before)
})
