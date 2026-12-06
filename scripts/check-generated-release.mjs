// Read-only generated formatting check.
import fs from 'node:fs/promises'
import path from 'node:path'
import { check, resolveConfig } from 'prettier'

const options = await resolveConfig(path.resolve('.prettierrc.json'))
for (const name of ['dist/index.html', 'dist/sw.js', 'dist/icons/icon.svg']) {
  // The direct formatter API checks bypass .gitignore/.prettierignore file
  // discovery without changing any formatting option or writing product bytes.
  if (
    !(await check(await fs.readFile(name, 'utf8'), {
      ...options,
      filepath: name,
      ...(name.endsWith('.svg') ? { parser: 'html' } : {})
    }))
  )
    throw new Error('final generated formatting differs: ' + name)
}
