// How the site is built into frontend/dist.
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const target = process.env.READER_API_ORIGIN || 'http://127.0.0.1:3000';

export default defineConfig({
    plugins: [react(), tailwindcss()],
    build: {
        outDir: 'dist',
        emptyOutDir: true
    },
    server: {
        fs: {
            allow: [path.resolve(import.meta.dirname, '..')]
        },
        proxy: {
            '/api': target,
            '/document.css': target,
            '/reader-extension.zip': target
        }
    }
});
