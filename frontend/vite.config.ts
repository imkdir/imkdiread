import { createReadStream, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function pdfResources(): Plugin {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve("pdfjs-dist/package.json"));
  const files = new Map<string, string>();
  for (const directory of ["cmaps", "iccs", "standard_fonts", "wasm"]) {
    for (const file of readdirSync(join(root, directory))) {
      files.set(`pdf-resources/${directory}/${file}`, join(root, directory, file));
    }
  }
  return {
    name: "plato-pdf-resources",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.slice(1).split("?", 1)[0] ?? "";
        const file = files.get(name);
        if (!file) return next();
        const type = file.endsWith(".wasm") ? "application/wasm" : file.endsWith(".js") ? "text/javascript" : "application/octet-stream";
        res.setHeader("Content-Type", type);
        createReadStream(file).on("error", (error) => res.destroy(error)).pipe(res);
      });
    },
    generateBundle() {
      for (const [fileName, path] of files) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(path) });
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), pdfResources()],
  optimizeDeps: {
    include: [
      "pdfjs-dist/legacy/build/pdf.mjs",
      "pdfjs-dist/legacy/web/pdf_viewer.mjs",
    ],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "react-vendor": ["react", "react-dom", "react-router-dom"],
          "motion-vendor": ["framer-motion"],
          "masonry-vendor": ["react-masonry-css"],
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": "http://127.0.0.1:3001",
      "/imgs": "http://127.0.0.1:3001",
      "/files": "http://127.0.0.1:3001",
    },
  },
});
