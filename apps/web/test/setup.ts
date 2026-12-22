import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// A busy computer (GitHub) may take longer than the default second.
configure({ asyncUtilTimeout: 5000 })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
