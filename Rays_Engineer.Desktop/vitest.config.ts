import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        include: ['src/**/*.test.ts'],
        environment: 'node',
        // DuckDB round trips take 2–5 s on the Windows CI runner while the other files run in parallel.
        testTimeout: 30_000,
    },
})
