// Requirements traceability: every requirement in docs/requirements.md is
// verified by at least one test, and every test names the requirements it
// verifies, all of which must exist.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { jsonArray, jsonObject, jsonString, parseJsonObject } from './json.js'
import { extractTestTitles } from '../scripts/test-title-traceability.js'

const root = fileURLToPath(new URL('../', import.meta.url))

/** @param {string} file */
function readJson(file) {
  return parseJsonObject(fs.readFileSync(path.join(root, file), 'utf8'))
}
const requirementIds = [
  ...fs
    .readFileSync(path.join(root, 'docs', 'requirements.md'), 'utf8')
    .matchAll(/^\| ([A-Z]{2,3}-\d+) \|/gm)
].map((match) => match[1])

// Every test() call in the unit, browser and delivery test files, with its tags.
const tests = ['test', 'e2e', 'delivery-e2e', 'delivery-checks'].flatMap(
  (folder) =>
    fs
      .readdirSync(path.join(root, folder))
      .filter((file) => file.endsWith('.js'))
      .flatMap((file) =>
        extractTestTitles(
          fs.readFileSync(path.join(root, folder, file), 'utf8'),
          `${folder}/${file}`
        )
      )
)

void test('requirements have unique IDs [QA-1]', () => {
  assert.ok(requirementIds.length >= 40)
  assert.equal(new Set(requirementIds).size, requirementIds.length)
})

void test('every test names at least one requirement [QA-1]', () => {
  assert.ok(tests.length > 100)
  const untagged = tests
    .filter((t) => t.tags.length === 0)
    .map((t) => `${t.where}: ${t.line}`)
  assert.deepEqual(untagged, [])
})

void test('every requirement a test names exists [QA-1]', () => {
  const unknown = tests.flatMap((t) =>
    t.tags
      .filter((tag) => !requirementIds.includes(tag))
      .map((tag) => `${tag} in ${t.where}`)
  )
  assert.deepEqual(unknown, [])
})

void test('every requirement is verified by at least one test [QA-1]', () => {
  const tagged = new Set(tests.flatMap((t) => t.tags))
  assert.deepEqual(
    requirementIds.filter((id) => !tagged.has(id)),
    []
  )
})

void test('npm test enforces 100% line, branch and function coverage of the game logic [QA-2]', () => {
  const script = jsonString(jsonObject(readJson('package.json').scripts).test)
  for (const flag of [
    '--experimental-test-coverage',
    '--test-coverage-include="public/game/**"',
    '--test-coverage-lines=100',
    '--test-coverage-branches=100',
    '--test-coverage-functions=100'
  ]) {
    assert.ok(script.includes(flag), flag)
  }
})

void test('npm test enforces 100% coverage of the page script [QA-3]', () => {
  const script = jsonString(jsonObject(readJson('package.json').scripts).test)
  assert.ok(script.includes('--test-coverage-include="public/script.js"'))
})

void test('the local server has the coverage and mutation gates of the game logic [QA-7]', () => {
  const serverFiles = ['index.js', 'scripts/static-file-server.js']
  const script = jsonString(jsonObject(readJson('package.json').scripts).test)
  for (const file of serverFiles) {
    assert.ok(script.includes(`--test-coverage-include="${file}"`), file)
  }
  const config = readJson('stryker.config.json')
  assert.ok(Array.isArray(config.mutate))
  const command = jsonString(jsonObject(config.commandRunner).command)
  for (const file of serverFiles) {
    assert.ok(config.mutate.includes(file), file)
  }
  for (const testFile of [
    'test/staticFileServer.test.js',
    'test/server.test.js'
  ]) {
    assert.ok(command.includes(testFile), testFile)
  }
  for (const workflow of ['mutation.yml', 'mutation-pr.yml']) {
    const text = fs.readFileSync(
      path.join(root, '.github/workflows', workflow),
      'utf8'
    )
    assert.ok(
      text.includes('server_files=(index.js scripts/static-file-server.js)'),
      workflow
    )
  }
})

// Each workflow's lines without their indentation, so a whole block can
// be matched: dropping the shard or disabling its step must fail here.
const workflow = (/** @type {string} */ name) =>
  fs
    .readFileSync(path.join(root, '.github/workflows', name), 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
/** @param {string} name @param {string[]} lines */
const hasBlock = (name, lines) => {
  // Whole lines only, so a commented-out line does not count.
  assert.ok(
    `\n${workflow(name)}\n`.includes(`\n${lines.join('\n')}\n`),
    `${name}: ${lines[0]}`
  )
}

void test('the page script and its six modules have the mutation gate of the game logic [QA-8]', () => {
  const files = [
    'public/page/dragInput.js',
    'public/page/controls.js',
    'public/page/wakeLock.js',
    'public/page/admission.js',
    'public/page/drawScheduler.js',
    'public/page/drawing.js',
    'public/script.js'
  ]
  const pageFiles = `page_files=(${files.join(' ')})`
  const config = readJson('stryker.page.config.json')
  assert.deepEqual(config.mutate, files)
  assert.equal(jsonObject(config.thresholds).break, 100)
  const command = jsonString(jsonObject(config.commandRunner).command)
  for (const testFile of [
    'test/dragInput.test.js',
    'test/controls.test.js',
    'test/wakeLock.test.js',
    'test/admission.test.js',
    'test/drawScheduler.test.js',
    'test/drawing.test.js',
    'test/scriptPage.test.js',
    'test/scriptPageAdmission.test.js',
    'test/scriptPageDisplayFail.test.js',
    'test/scriptPageDisplayNull.test.js',
    'test/scriptPageDrag.test.js',
    'test/scriptPageFaults.test.js'
  ]) {
    assert.ok(command.includes(testFile), testFile)
  }
  const pkg = readJson('package.json')
  assert.equal(
    jsonObject(pkg.scripts)['test:mutation:page'],
    'stryker run stryker.page.config.json'
  )
  hasBlock('mutation.yml', [
    pageFiles,
    'for f in "${page_files[@]}"; do',
    'git cat-file -e "HEAD:$f" || { echo "Page file missing: $f; failing closed."; exit 1; }',
    `matrix=$(jq -c --arg f "$f" --arg n "page-$(basename "$f" .js)" '.include += [{file: $f, name: $n, config: "stryker.page.config.json"}]' <<< "$matrix")`,
    'done',
    '# The built service worker has a mutation gate too (QA-9). It is not',
    '# in git, so its shard builds the release first.',
    `matrix=$(jq -c '.include += [{file: "dist/sw.js", name: "worker-sw", config: "stryker.worker.config.json"}]' <<< "$matrix")`,
    'echo "files=$matrix" >> "$GITHUB_OUTPUT"'
  ])
  hasBlock('mutation.yml', [
    '- name: Mutate the page file ${{ matrix.file }}',
    "if: ${{ matrix.config == 'stryker.page.config.json' }}",
    'run: npm run test:mutation:page -- --mutate "${{ matrix.file }}"'
  ])
  hasBlock('mutation-pr.yml', [
    pageFiles,
    'for f in "${page_files[@]}"; do',
    'git cat-file -e "$head_sha:$f" || { echo "Page file missing at the head: $f; failing closed."; exit 1; }',
    `entries+=("$(jq -n -c --arg f "$f" --arg n "page-$(basename "$f" .js)" '{file: $f, name: $n, config: "stryker.page.config.json"}')")`,
    'done',
    '# The built service worker has a mutation gate too (QA-9). It is',
    '# not in git, so its shard builds the release first.',
    `entries+=('{"file":"dist/sw.js","name":"worker-sw","config":"stryker.worker.config.json"}')`,
    `matrix=$(jq -n -c --args '{include: [$ARGS.positional[] | fromjson]}' "\${entries[@]}")`,
    'echo "files=$matrix" >> "$GITHUB_OUTPUT"'
  ])
  hasBlock('mutation-pr.yml', [
    '- name: Mutate the page file ${{ matrix.file }}',
    "if: ${{ matrix.config == 'stryker.page.config.json' }}",
    'run: npx stryker run "${{ matrix.config }}" --mutate "${{ matrix.file }}"'
  ])
  hasBlock('mutation-pr.yml', ['stryker.page.config.json) verdict=full ;;'])
})

void test('the built service worker has the mutation gate of the game logic [QA-9]', () => {
  const config = readJson('stryker.worker.config.json')
  assert.deepEqual(config.mutate, ['dist/sw.js'])
  assert.equal(jsonObject(config.thresholds).break, 100)
  assert.equal(
    jsonObject(config.commandRunner).command,
    'node --test --test-timeout=60000 delivery-checks/release-checks.js'
  )
  assert.equal(
    jsonObject(readJson('package.json').scripts)['test:mutation:worker'],
    'stryker run stryker.worker.config.json'
  )
  const onlyWorker = "if: ${{ matrix.config == 'stryker.worker.config.json' }}"
  hasBlock('mutation.yml', [
    `matrix=$(jq -c '.include += [{file: "dist/sw.js", name: "worker-sw", config: "stryker.worker.config.json"}]' <<< "$matrix")`,
    'echo "files=$matrix" >> "$GITHUB_OUTPUT"'
  ])
  hasBlock('mutation-pr.yml', [
    `entries+=('{"file":"dist/sw.js","name":"worker-sw","config":"stryker.worker.config.json"}')`,
    `matrix=$(jq -n -c --args '{include: [$ARGS.positional[] | fromjson]}' "\${entries[@]}")`,
    'echo "files=$matrix" >> "$GITHUB_OUTPUT"'
  ])
  for (const [name, run] of [
    ['mutation.yml', 'npm run test:mutation:worker'],
    [
      'mutation-pr.yml',
      'npx stryker run "${{ matrix.config }}" --mutate "${{ matrix.file }}"'
    ]
  ])
    hasBlock(name, [
      '- name: Build the service worker',
      onlyWorker,
      'run: npm run build',
      '- name: Mutate the service worker ${{ matrix.file }}',
      onlyWorker,
      `run: ${run}`
    ])
  hasBlock('mutation-pr.yml', ['stryker.worker.config.json) verdict=full ;;'])
})

void test('the browser tests run in WebKit at iPhone size [QA-4]', () => {
  const config = fs.readFileSync(
    path.join(root, 'playwright.config.js'),
    'utf8'
  )
  assert.match(
    config,
    /browserName: 'webkit',\s+viewport: \{\s*width: 430,\s*height: 932,?\s*\}/
  )
  const workflow = fs.readFileSync(
    path.join(root, '.github/workflows/pages.yml'),
    'utf8'
  )
  const lock = readJson('package-lock.json')
  jsonString(
    jsonObject(jsonObject(lock.packages)['node_modules/playwright']).version
  )
  assert.ok(
    workflow.includes('npx playwright install --with-deps chromium webkit')
  )
  assert.ok(
    workflow.includes(
      "require('playwright/package.json').version===require('./package-lock.json').packages['node_modules/playwright'].version"
    )
  )
  for (const configName of [
    'playwright.config.js',
    'playwright.delivery.config.js'
  ]) {
    assert.ok(
      workflow.includes(
        `node node_modules/playwright/cli.js test --config ${configName} --reporter=list,json --output test-results/`
      )
    )
  }
})

void test('the code the browser loads is type checked in strict mode, in CI [QA-5]', () => {
  const config = readJson('tsconfig.json')
  for (const option of [
    'checkJs',
    'strict',
    'noImplicitReturns',
    'noUnusedLocals',
    'exactOptionalPropertyTypes'
  ]) {
    assert.equal(jsonObject(config.compilerOptions)[option], true, option)
  }
  assert.deepEqual(config.include, [
    'public/game/**/*.js',
    'public/page/**/*.js',
    'public/script.js'
  ])
  const generated = readJson('tsconfig.generated-sw.json')
  assert.equal(jsonString(generated.extends), './tsconfig.json')
  assert.deepEqual(jsonArray(generated.include).map(jsonString), ['dist/sw.js'])
  const pkg = readJson('package.json')
  assert.equal(
    jsonObject(pkg.scripts).typecheck,
    'tsc -p tsconfig.json && tsc -p tsconfig.generated-sw.json'
  )
  assert.match(
    fs.readFileSync(path.join(root, '.github/workflows/pages.yml'), 'utf8'),
    /npm run typecheck/
  )
})

void test('mutation testing must leave no mutant alive, and runs weekly and on pull requests in CI [QA-6]', () => {
  const config = readJson('stryker.config.json')
  assert.deepEqual(config.mutate, [
    'public/game/**/*.js',
    'scripts/static-file-server.js',
    'index.js'
  ])
  assert.equal(jsonObject(config.thresholds).break, 100)
  const command = jsonString(jsonObject(config.commandRunner).command)
  const [selectSlowTests, selectTestFiles, runTests, extraCommand] =
    command.split('; ')
  const slowTestPattern = 'in 200 random games|normal-action saves'
  assert.equal(selectSlowTests, `pattern='${slowTestPattern}'`)
  assert.match(selectTestFiles, /^set -- (test\/[\w-]+\.test\.js ?)+$/)
  assert.equal(extraCommand, undefined)
  const files = selectTestFiles.slice('set -- '.length).trim().split(' ')
  assert.equal(new Set(files).size, files.length)
  assert.deepEqual(
    tests
      .filter(
        ({ where, line }) =>
          files.includes(where.split(':')[0]) &&
          new RegExp(slowTestPattern).test(line)
      )
      .map(({ line }) => line)
      .sort(),
    [
      'in 200 random games the rules always hold [SAF-6] [PCE-6] [SAF-4]',
      'normal-action saves satisfy a rule-derived geometry and validity oracle [STA-4] [SAF-1] [PLY-6]'
    ]
  )
  assert.equal(
    runTests,
    'node --test --test-isolation=none --test-skip-pattern="$pattern" "$@" && ' +
      'exec node --test --test-isolation=none --test-name-pattern="$pattern" "$@"'
  )
  const pkg = readJson('package.json')
  assert.equal(jsonObject(pkg.scripts)['test:mutation'], 'stryker run')
  const workflow = fs.readFileSync(
    path.join(root, '.github/workflows/mutation.yml'),
    'utf8'
  )
  assert.match(workflow, /schedule:/)
  assert.match(workflow, /npm run test:mutation/)
  // Every pull request: a plan job classifies each changed path against
  // the positive critical definition; the matrix runs in parallel per
  // game file when a critical path matches, paths outside the definition
  // are listed in the check summary instead of triggering, and one
  // aggregate check stands for the whole matrix so the merge rule can
  // require it.
  const pullRequests = fs.readFileSync(
    path.join(root, '.github/workflows/mutation-pr.yml'),
    'utf8'
  )
  assert.match(pullRequests, /pull_request:/)
  assert.match(
    pullRequests,
    /on:\n {2}pull_request:\n {4}types: \[opened, synchronize, reopened, ready_for_review\]/,
    'an opened, synchronized, reopened or ready-for-review pull request runs the workflow, whatever it changes'
  )
  for (const arm of [
    'public/*|index.js',
    'test/*|e2e/*|delivery-e2e/*|delivery-checks/*',
    'scripts/*',
    'docs/requirements.md',
    'docs/sources/2-srs_table.txt',
    '.github/*',
    'package.json|package-lock.json',
    'stryker.config.json|playwright.config.js|playwright.delivery.config.js',
    'tsconfig.json|tsconfig.tests.json|tsconfig.generated-sw.json',
    'eslint.config.mjs|.prettierrc.json|.prettierignore|ruff.toml|.gitignore'
  ])
    assert.ok(
      pullRequests.includes(arm),
      `the critical definition names ${arm}`
    )
  assert.match(
    pullRequests,
    /fromJSON\(needs\.plan\.outputs\.files\)/,
    'one run per game file'
  )
  assert.match(
    pullRequests,
    /npx stryker run --mutate "\$\{\{ matrix\.file \}\}"/,
    'each run mutates its file'
  )
  assert.match(
    pullRequests,
    /git diff --raw -z -M/,
    'the changed paths are classified with rename detection, NUL-safe'
  )
  assert.match(
    pullRequests,
    /git ls-tree -r -z --name-only "\$head_sha" -- public\/game/,
    'a full sweep lists the game files from the head tree, NUL-safe'
  )
  assert.match(
    pullRequests,
    /if: needs\.plan\.outputs\.verdict == 'full'/,
    'the matrix runs only on a full verdict'
  )
  assert.match(
    pullRequests,
    /name: mutation \(all\)/,
    'one aggregate check stands for every run'
  )
  assert.match(
    pullRequests,
    /if: always\(\)/,
    'the aggregate check runs however the runs ended'
  )
  assert.match(
    pullRequests,
    /positive definition of the critical surface/,
    'the workflow documents its positive critical definition'
  )
  assert.match(
    pullRequests,
    /does not trigger mutation/,
    'the workflow documents that unmatched paths do not trigger mutation'
  )
  assert.match(
    pullRequests,
    /check summary/,
    'the workflow documents that unmatched paths are listed in the check summary'
  )
  // Every unit test file that exercises the game logic takes part.
  for (const file of fs
    .readdirSync(path.join(root, 'test'))
    .filter((name) => name.endsWith('.test.js'))) {
    const source = fs.readFileSync(path.join(root, 'test', file), 'utf8')
    if (/^import .* from '\.\.\/public\/game\//m.test(source))
      assert.ok(command.includes(`test/${file}`), file)
  }
})
