// Bundles the API into api/[...path].mjs (self-contained: knowledge base + catalog inside). Run: node scripts/build-vercel.mjs
import { build } from "esbuild";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..");
await build({
  entryPoints: [path.join(root, "vercel/entry.mjs")], bundle: true, format: "esm", platform: "node", target: "node20", minify: true,
  outfile: path.join(root, "api/[...path].mjs"), logLevel: "error", legalComments: "none",
  plugins: [{ name: "no-netlify", setup(b) { b.onResolve({ filter: /^@netlify\/blobs$/ }, () => ({ path: "netlify-blobs-stub", namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const getStore = () => { throw new Error('Netlify Blobs is not available on Vercel; set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN'); };", loader: "js" })); } }],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
console.log("built api/[...path].mjs");
