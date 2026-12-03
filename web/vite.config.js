import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

const shim = (name) =>
  fileURLToPath(new URL(`./node_modules/vite-plugin-node-polyfills/shims/${name}/dist/index.js`, import.meta.url));

const koiosProxy = {
  "/koios": {
    target: "https://preview.koios.rest",
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/koios/, ""),
  },
};

// Mesh usa Buffer y otras APIs de Node: los polyfills las agregan al navegador.
// La biblioteca de la seña vive en ../off-chain; `dedupe` hace que Mesh se tome
// siempre de web/node_modules, y los alias permiten resolver los shims desde ahí.
export default defineConfig({
  plugins: [nodePolyfills({ include: ["buffer", "process", "stream", "util", "crypto"] })],
  resolve: {
    dedupe: ["@meshsdk/core", "@meshsdk/core-cst", "@meshsdk/common"],
    alias: {
      "vite-plugin-node-polyfills/shims/buffer": shim("buffer"),
      "vite-plugin-node-polyfills/shims/process": shim("process"),
      "vite-plugin-node-polyfills/shims/global": shim("global"),
    },
  },
  build: { target: "esnext" },
  optimizeDeps: { esbuildOptions: { target: "esnext" } },
  // Koios no permite consultas directas desde el navegador (CORS): el servidor
  // de Vite las reenvía. La web llama a /koios/... en su mismo origen.
  server: { port: 5173, proxy: koiosProxy },
  preview: { proxy: koiosProxy },
});
