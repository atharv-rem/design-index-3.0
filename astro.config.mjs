// @ts-check
import { defineConfig, fontProviders, svgoOptimizer, passthroughImageService } from 'astro/config';
import react from '@astrojs/react';
import vercel from '@astrojs/vercel';
import { cacheVercel } from '@astrojs/vercel/cache';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  output: "server",
  // Hides Astro's "[200] /path" request lines; evlog (src/middleware.ts) logs every request itself.
  logger: { entrypoint: "./src/lib/astro-logger.js" },
  prefetch:true,
  redirects: {
    "/sponsors/[slug]": "/",
  },
  site:"https://designindex.xyz",
  integrations: [
    react(),
  ],
  adapter: vercel(),
  build: {
    // Small stylesheets are inlined; the large shared one becomes a cached file.
    inlineStylesheets: 'auto'
  },
  cache: {
    provider: cacheVercel(),
  },
  image: {
    service: passthroughImageService(),
  },
  routeRules: {
    '/[id]/[slug]': { maxAge: 60 * 60 * 24 * 3, swr: 60 * 60 * 24 * 30 },
  },
  fonts: [{
    provider: fontProviders.local(),
    name: "Gatuzo",
    cssVariable: "--font-gatuzo-local",
    options: {
      variants: [{
        weight: 400,
        style: "normal",
        src: ["./src/assets/fonts/gatuzo_font.ttf"],
      }],
    },
  },
  {
    provider: fontProviders.google(),
    name: "Google Sans",
    cssVariable: "--font-google-sans",
    weights: ["400", "500", "600", "700"],
  },
  {
    provider: fontProviders.google(),
    name: "Inter",
    cssVariable: "--font-inter",
    weights: ["400", "500", "600", "700"],
  }
  ],
  experimental: {
    svgOptimizer: svgoOptimizer(),
  },
  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: {
      include: ["wink-nlp", "wink-eng-lite-web-model", "motion/react", "@base-ui/react/accordion"],
    },
  }
});