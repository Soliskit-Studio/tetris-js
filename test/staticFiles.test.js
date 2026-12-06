// Checks the files the browser loads directly: page, manifest and icons. These are served from GitHub Pages under /tetris-js/, so every
// reference must be relative and every file must exist.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  jsonArray,
  jsonObject,
  jsonString,
  parseJsonObject,
  present
} from './json.js'

const publicDir = fileURLToPath(new URL('../public/', import.meta.url))
/** @param {string} file */
const read = (file) => fs.readFileSync(path.join(publicDir, file), 'utf8')
/** @param {string} file */
const exists = (file) => fs.existsSync(path.join(publicDir, file))

const html = read('index.html')
// Tag assertions ignore layout: line breaks and a self-closing slash inside a
// tag are the formatter's choice, not part of the page's contract.
const flatHtml = html.replace(/\s+/g, ' ').replace(/ \/>/g, '>')
const manifest = parseJsonObject(read('manifest.webmanifest'))
const manifestIcons = jsonArray(manifest.icons).map((icon) => jsonObject(icon))
const serviceWorker = read('sw.js')
const appShell = jsonArray(
  JSON.parse(
    present(
      serviceWorker.match(/const APP_SHELL = (\[[\s\S]*?\]);?/)
    )[1].replace(/'/g, '"')
  )
).map((file) => jsonString(file))

/** @param {string} file */
function pngSize(file) {
  const data = fs.readFileSync(path.join(publicDir, file))
  assert.equal(data.toString('ascii', 1, 4), 'PNG', `${file} is a PNG`)
  return `${String(data.readUInt32BE(16))}x${String(data.readUInt32BE(20))}`
}

void test('every file the page references exists and uses a relative path [APP-3]', () => {
  const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(
    (match) => match[1]
  )
  assert.ok(references.length >= 5)
  for (const reference of references) {
    assert.ok(
      !reference.startsWith('/') && !/^https?:/.test(reference),
      `${reference} must be relative`
    )
    assert.ok(exists(reference), `${reference} exists`)
  }
})

void test('the page preloads exactly the modules script.js imports, directly or not [APP-5]', () => {
  /** @type {Set<string>} */
  const imported = new Set()
  /** @param {string} file */
  const visit = (file) => {
    for (const [, specifier] of read(file).matchAll(
      /^import\s[\s\S]*?from\s+'(\.[^']+)';?$/gm
    )) {
      const target = path.posix.join(path.posix.dirname(file), specifier)
      if (!imported.has(target)) {
        imported.add(target)
        visit(target)
      }
    }
  }
  visit('script.js')
  assert.ok(imported.size >= 7, `${String(imported.size)} modules`)
  const preloaded = [
    ...flatHtml.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)
  ].map((match) => match[1])
  assert.deepEqual([...preloaded].sort(), [...imported].sort())
})

void test('the page ids used by script.js all exist, canvases are canvases, and the dialog is a dialog [APP-3]', () => {
  const script = read('script.js')
  const ids = [...script.matchAll(/\belement\('([^']+)'\)/g)].map(
    (match) => match[1]
  )
  const canvasIds = [...script.matchAll(/\bcanvasElement\('([^']+)'\)/g)].map(
    (match) => match[1]
  )
  canvasIds.push(
    ...jsonArray(
      JSON.parse(
        present(script.match(/(\[[^\]]*\])\.map\(canvasElement\)/))[1].replace(
          /'/g,
          '"'
        )
      )
    ).map((id) => jsonString(id))
  )
  assert.ok(
    ids.length >= 7 && canvasIds.length === 5,
    `${String(ids.length)} elements, ${String(canvasIds.length)} canvases`
  )
  for (const id of ids) assert.match(html, new RegExp(`id="${id}"`), id)
  for (const id of canvasIds)
    assert.match(
      flatHtml,
      new RegExp(`<canvas id="${id}"`),
      `${id} is a canvas`
    )
  assert.match(
    flatHtml,
    /<dialog id="newGameDialog"/,
    'newGameDialog is a dialog'
  )
  assert.doesNotMatch(
    script,
    /getElementById\('/,
    'elements are looked up through element() or canvasElement()'
  )
})

void test('the viewport fits notches and blocks zooming [DSP-4] [APP-4]', () => {
  const viewport = present(
    flatHtml.match(/<meta name="viewport" content="([^"]+)"/)
  )[1]
  for (const part of [
    'width=device-width',
    'initial-scale=1.0',
    'maximum-scale=1.0',
    'user-scalable=no',
    'viewport-fit=cover'
  ]) {
    assert.ok(viewport.includes(part), part)
  }
})

void test('the page has the tags iPhone needs to install the game [APP-1] [APP-4]', () => {
  for (const tag of [
    '<link rel="manifest" href="manifest.webmanifest">',
    '<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'
  ]) {
    assert.ok(flatHtml.includes(tag), tag)
  }
})

void test('the manifest describes a portrait, full screen app that starts in its own folder [APP-1]', () => {
  assert.equal(manifest.name, 'Tetris')
  assert.equal(manifest.short_name, 'Tetris')
  assert.equal(manifest.display, 'fullscreen')
  assert.equal(manifest.orientation, 'portrait')
  assert.equal(manifest.start_url, './')
  assert.equal(manifest.scope, './')
  assert.match(jsonString(manifest.theme_color), /^#[0-9a-f]{6}$/i)
  assert.match(jsonString(manifest.background_color), /^#[0-9a-f]{6}$/i)
})

void test('manifest icons exist, match their declared sizes and include a maskable one [APP-1]', () => {
  for (const icon of manifestIcons) {
    const src = jsonString(icon.src)
    assert.ok(!src.startsWith('/'), `${src} must be relative`)
    assert.equal(pngSize(src), icon.sizes, src)
    assert.equal(icon.type, 'image/png')
  }
  const sizes = manifestIcons.map((icon) => icon.sizes)
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'))
  assert.ok(manifestIcons.some((icon) => icon.purpose === 'maskable'))
  assert.equal(pngSize('icons/apple-touch-icon.png'), '180x180')
})

void test('the offline cache lists only files that exist, with relative paths [APP-2] [APP-3]', () => {
  for (const file of appShell) {
    assert.ok(!file.startsWith('/'), `${file} must be relative`)
    if (file !== './') assert.ok(exists(file), `${file} exists`)
  }
})

void test('the offline cache includes every file the game needs to start [APP-2]', () => {
  const gameModules = fs
    .readdirSync(path.join(publicDir, 'game'))
    .map((file) => `game/${file}`)
  const required = [
    './',
    'index.html',
    'style.css',
    'script.js',
    'manifest.webmanifest',
    ...gameModules
  ]
  for (const file of required)
    assert.ok(appShell.includes(file), `${file} is cached for offline play`)
  for (const icon of manifestIcons) {
    const src = jsonString(icon.src)
    assert.ok(appShell.includes(src), `${src} is cached`)
  }
})

void test('the service worker is registered with a relative path [APP-2] [APP-3]', () => {
  assert.match(read('script.js'), /serviceWorker\.register\('sw\.js'\)/)
})
