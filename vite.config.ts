/// <reference types="vitest/config" />
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function pwaPrecacheSwPlugin(): Plugin {
  return {
    name: 'medivault-pwa-sw-precache',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const swPath = path.join(distDir, 'sw.js');
      const assetsDir = path.join(distDir, 'assets');
      if (!fs.existsSync(swPath) || !fs.existsSync(assetsDir)) return;

      const assetFiles = fs
        .readdirSync(assetsDir)
        .filter((f: string) => /\.(?:js|mjs|css|woff2|png|svg|webp)$/i.test(f))
        // Keep lazy MapLibre/Tesseract/large font bundles runtime-cached on demand; precache core UI chunks + Latin font + icons cleanly
        .filter(
          (f: string) =>
            (!/^DiscoveryMapView-|^tesseract-|^maplibre-gl-worker-/i.test(f) &&
              !/devanagari|gujarati/i.test(f)) ||
            /latin-400|latin-600/i.test(f)
        )
        .map((f: string) => `/assets/${f}`);

      const originalSw = fs.readFileSync(swPath, 'utf-8');
      const buildVersion = `medivault-shell-${Date.now()}`;
      const baseShell = [
        '/',
        '/index.html',
        '/manifest.webmanifest',
        '/assets/medivault-emblem.png',
        '/assets/icon-192.png',
        '/assets/icon-512.png',
        '/assets/icon-maskable-512.png',
      ];
      const mergedUrls = Array.from(new Set([...baseShell, ...assetFiles]));
      const updatedSw = originalSw
        .replace(/const CACHE_NAME = '[^']+';/, `const CACHE_NAME = '${buildVersion}';`)
        .replace(
          /const APP_SHELL_URLS = \[[\s\S]*?\];/,
          `const APP_SHELL_URLS = ${JSON.stringify(mergedUrls, null, 2)};`
        );
      fs.writeFileSync(swPath, updatedSw, 'utf-8');
    },
  };
}

export default defineConfig({
  plugins: [react(), pwaPrecacheSwPlugin()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './tests/setup.ts',
    css: true,
  },
});
