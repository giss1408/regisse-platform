import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'

const render = readFileSync(resolve(process.cwd(), 'render.yaml'), 'utf8') // vitest runs from console/
const csp = render.match(/name: Content-Security-Policy\s+(?:#.*\n\s+)*value: "([^"]+)"/)?.[1] ?? ''
const directive = (name) => (csp.match(new RegExp(`${name} ([^;]+)`))?.[1] ?? '').split(' ')

describe('hosting file', () => {
  test('the Content-Security-Policy has no placeholder host left in it', () => {
    expect(csp).not.toBe('')
    expect(csp).not.toMatch(/\.example\b|localhost|\*/)
  })

  test('every product API the console calls is allowed to connect, and to serve images where it serves photos', () => {
    const hosts = (list) => list.filter((entry) => entry.startsWith('https://'))
    expect(hosts(directive('connect-src'))).toEqual(expect.arrayContaining(['https://petitgombo-api.staging.regisse.com']))
    expect(directive('img-src')).toEqual(expect.arrayContaining(['blob:', 'https://petitgombo-api.staging.regisse.com']))
  })
})
