import esbuild from "esbuild";
import process from "process";
import { builtinModules as builtins } from "node:module";
import fs from "fs";

// Everything to copy into the Obsidian plugin folder ends up in dist/
const outDir = "dist";
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
for (const f of ["manifest.json", "styles.css"]) {
  fs.copyFileSync(f, `${outDir}/${f}`);
}

// Optional .env: OBSIDIAN_PLUGIN_DIR=/path/to/vault/.obsidian/plugins/<id>
// Built files are copied there (overwriting only; other files like data.json are left alone).
function readEnv() {
  const env = {};
  if (!fs.existsSync(".env")) return env;
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith("#")) env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return env;
}
const pluginDir = (process.env.OBSIDIAN_PLUGIN_DIR || readEnv().OBSIDIAN_PLUGIN_DIR || "").replace(/^~(?=\/)/, process.env.HOME);

const copyToPlugin = {
  name: "copy-to-plugin-dir",
  setup(build) {
    build.onEnd((result) => {
      if (!pluginDir || result.errors.length) return;
      fs.mkdirSync(pluginDir, { recursive: true });
      for (const f of fs.readdirSync(outDir)) {
        fs.copyFileSync(`${outDir}/${f}`, `${pluginDir}/${f}`);
      }
      console.log(`Copied build to ${pluginDir}`);
    });
  },
};

const prod = process.argv[2] === "production";

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", ...builtins],
  format: "cjs",
  target: "es2018",
  plugins: [copyToPlugin],
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: `${outDir}/main.js`,
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
