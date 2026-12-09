import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dockerfile = readFileSync(join(process.cwd(), 'Dockerfile'), 'utf8')

describe('production web image bundler', () => {
  it('delegates to the workspace command, which explicitly uses webpack', () => {
    const workspace = JSON.parse(readFileSync(join(process.cwd(), 'apps/web/package.json'), 'utf8'))
    expect(dockerfile).toMatch(/^RUN npm run build --workspace @asados\/web\s*$/m)
    expect(workspace.scripts.build).toBe('next build --webpack')
  })
})
