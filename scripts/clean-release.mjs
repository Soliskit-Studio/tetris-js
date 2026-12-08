import fs from 'node:fs/promises'
import path from 'node:path'

// Removes only the built release folder, so a second build can run.
await fs.rm(path.join(process.cwd(), 'dist'), { recursive: true, force: true })
