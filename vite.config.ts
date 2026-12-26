import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Dev only: the video test posts its numbers here and they land in test-results/video.json. */
const saveResults: Plugin = {
  name: "save-results",
  configureServer(server) {
    server.middlewares.use("/__results", (req, res) => {
      if (req.method !== "POST") return void res.writeHead(405).end();
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        mkdirSync("test-results", { recursive: true });
        writeFileSync("test-results/video.json", body);
        res.end();
      });
    });
  },
};

/**
 * Dev only: a change to a .ts file loads the whole app again. What the app holds (app/library.ts, clips/store.ts,
 * app/recording.ts) lives in those, and swapping them one by one can leave two copies of it on screen: Open then opens
 * a game in the one that isn't shown. Components alone are still swapped in place.
 */
const reloadWhole: Plugin = {
  name: "reload-whole",
  hotUpdate({ file }) {
    if (!/\/src\/.*\.ts$/.test(file)) return;
    this.environment.hot.send({ type: "full-reload" });
    return [];
  },
};

// Tauri expects a fixed port.
export default defineConfig({
  plugins: [reloadWhole, react(), tailwindcss(), saveResults],
  resolve: { alias: { "@dsm/shared": fileURLToPath(new URL("./src/replay/site/index.ts", import.meta.url)) } },
  server: { host: "127.0.0.1", port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/test-results/**"] } },
});
