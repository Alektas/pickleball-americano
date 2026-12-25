import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

const repoName = process.env.GITHUB_REPOSITORY?.split("/")[1];

export default defineConfig({
  base: repoName ? `/${repoName}/` : "/",
  // У сервера свои зависимости и свои тесты: они запускаются из каталога server.
  test: { include: ["src/**/*.test.ts"] },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["pwa-icon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "Американо: пиклбол",
        short_name: "Американо",
        description: "Турниры американо и мексикано по пиклболу на нескольких кортах",
        theme_color: "#0b0d12",
        background_color: "#0b0d12",
        display: "standalone",
        lang: "ru",
        icons: [
          { src: "pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
          { src: "pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
          { src: "pwa-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }
        ]
      },
      workbox: {
        cleanupOutdatedCaches: true,
        // Из шрифта в запас для работы без сети идут только кириллица и латиница: остальные наборы знаков интерфейсу не нужны.
        globPatterns: ["**/*.{html,js,css,svg,png,ico,webmanifest}", "**/onest-{cyrillic,latin}-wght-normal-*.woff2"]
      }
    })
  ]
});
