// Build for the interview edition, published as a single private page.
import { defineConfig } from 'vite'
import path from 'path'

export default defineConfig({
    base: './',
    publicDir: false,
    resolve: {
        alias: { 'virtual:pwa-register': path.resolve(__dirname, 'src/stubs/pwa-register.ts') }
    },
    build: {
        outDir: 'dist-ebby',
        emptyOutDir: true,
        assetsInlineLimit: 100000,
        rollupOptions: { input: { app: 'app/index.html' } }
    }
})
