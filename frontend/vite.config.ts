import { createReadStream, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, searchForWorkspaceRoot, type Plugin } from "vite";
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

function quoteShareMetadata(): Plugin {
  return {
    name: "plato-quote-share-metadata",
    apply: "serve",
    transformIndexHtml: {
      order: "post",
      async handler(html, context) {
        const url = new URL(context.originalUrl ?? context.path, "http://127.0.0.1:5173");
        const match = /^\/quotes?\/(\d+)\/?$/.exec(url.pathname);
        const share = url.searchParams.get("share");
        const workMatch = /^\/work-share\/([^/]+)\/([a-f0-9]{64})\/?$/.exec(url.pathname);
        const shortMatch = /^\/(q|w)\/([A-Za-z0-9_-]{22})\/?$/.exec(url.pathname);
        if ((!match || !share) && !workMatch && !shortMatch) return html;
        try {
          const endpoint = new URL(shortMatch ? `/api/share/${shortMatch[1]}/${shortMatch[2]}/metadata` : workMatch ? `/api/work-share/${workMatch[1]}/${workMatch[2]}/metadata` : `/api/quote-share/${match![1]}/metadata`, "http://127.0.0.1:3001");
          if (share && !workMatch && !shortMatch) endpoint.searchParams.set("share", share);
          for (const key of ["preview", "style"]) for (const value of url.searchParams.getAll(key)) endpoint.searchParams.append(key, value);
          const response = await fetch(endpoint, { signal: AbortSignal.timeout(3000) });
          if (!response.ok) return html;
          const metadata = await response.text();
          return html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, "")
            .replace(/<\/head>/i, () => `${metadata}\n</head>`);
        } catch { return html; }
      },
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), pdfResources(), quoteShareMetadata()],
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
    fs: { allow: [searchForWorkspaceRoot(fileURLToPath(new URL(".", import.meta.url))), fileURLToPath(new URL("../shared/", import.meta.url))] },
    host: "127.0.0.1",
    proxy: {
      "/api": "http://127.0.0.1:3001",
      "/imgs": "http://127.0.0.1:3001",
      "/files": "http://127.0.0.1:3001",
    },
  },
});
