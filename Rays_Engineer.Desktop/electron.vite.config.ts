import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { resolve } from 'node:path'

const shared = resolve(__dirname, 'src/shared')

export default defineConfig({
    main: {
        plugins: [externalizeDepsPlugin()],
        resolve: { alias: { '@shared': shared } },
        // mcp.js: the Claude MCP server, started by Claude with the app's executable (src/mcp/index.ts).
        build: {
            rollupOptions: {
                input: {
                    index: resolve(__dirname, 'src/main/index.ts'),
                    mcp: resolve(__dirname, 'src/mcp/index.ts'),
                },
            },
        },
    },
    preload: {
        plugins: [externalizeDepsPlugin()],
        resolve: { alias: { '@shared': shared } },
    },
    renderer: {
        root: resolve(__dirname, 'src/renderer'),
        plugins: [react()],
        // The dev server may also read the repository's CHANGELOG.md (bundled into Settings › Changelog).
        server: { fs: { allow: [__dirname, resolve(__dirname, '../CHANGELOG.md')] } },
        resolve: {
            alias: {
                '@shared': shared,
                '@': resolve(__dirname, 'src/renderer/src'),
            },
        },
    },
})
