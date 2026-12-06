import fs from 'node:fs/promises'
import path from 'node:path'
import { generateRelease } from './generate-release.mjs'

const root = process.cwd()
const source = path.join(root, 'public')
const output = path.join(root, 'dist')
// Existing output is never silently reused or deleted.
try {
  await fs.lstat(output)
  throw new Error('existing release path: ' + output)
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}
await generateRelease(source, output)
// Preserve online preview metadata referenced by index, without claiming an
// offline gameplay dependency or adding it to worker storage.
await fs.copyFile(
  path.join(source, 'tetris_preview.png'),
  path.join(output, 'tetris_preview.png'),
  1
)
