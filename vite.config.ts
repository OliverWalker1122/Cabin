import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { devNull } from 'node:os';
import { rendererNotices } from './scripts/renderer-notices.mjs';

// https://vitejs.dev/config/
export default defineConfig({
    // Vite 5 falls back to the project root for a falsy envDir. The null
    // device cannot contain env files, on either Windows or Unix.
    envDir: devNull,
    envPrefix: [],
    plugins: [react(), rendererNotices()],
    resolve: {
        alias: {
            '@': resolve(__dirname, './src'),
        },
    },
    base: './',
    build: {
        outDir: 'dist/renderer',
        emptyOutDir: true,
        rollupOptions: {
            input: {
                index: resolve(__dirname, 'index.html'),
                cursor: resolve(__dirname, 'cursor.html'),
            },
            output: {
                manualChunks: {
                    'cursor-drawing': ['./src/cursor/surface.ts'],
                    'react-vendor': ['react', 'react-dom'],
                    'fluent-icons': ['@fluentui/react-icons'],
                    'fluent-components': ['@fluentui/react-components'],
                    // Keep the workspace a static dependency. An open desktop
                    // must remain navigable after the on-disk build is replaced.
                    workspace: [
                        './src/components/environments/EnvironmentsPage.tsx',
                        './src/components/environments/ProfileImportDialog.tsx',
                        './src/components/layout/AiWorkbench.tsx',
                    ],
                },
            },
        },
    },
    server: {
        port: 5173,
    }
});
