import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { signOut } from '../src/api/session.js'

afterEach(async () => {
  cleanup()
  sessionStorage.clear()
  await signOut()
  sessionStorage.clear()
  localStorage.clear()
})
