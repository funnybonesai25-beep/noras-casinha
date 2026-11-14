const fs = require('fs');
const path = require('path');

const rootDir = process.cwd();

// 1. Ensure public/ exists and has latest files
const publicDir = path.join(rootDir, 'public');
fs.mkdirSync(publicDir, { recursive: true });
fs.copyFileSync(path.join(rootDir, 'index.html'), path.join(publicDir, 'index.html'));
fs.copyFileSync(path.join(rootDir, 'admin.html'), path.join(publicDir, 'admin.html'));
const assetsSrc = path.join(rootDir, 'assets');
const publicAssets = path.join(publicDir, 'assets');
if (fs.existsSync(assetsSrc)) {
  fs.cpSync(assetsSrc, publicAssets, { recursive: true });
}

// 2. Ensure .vercel/output/static exists (for Build Output API v3)
const outDir = path.join(rootDir, '.vercel', 'output');
const staticDir = path.join(outDir, 'static');
fs.mkdirSync(staticDir, { recursive: true });
fs.copyFileSync(path.join(rootDir, 'index.html'), path.join(staticDir, 'index.html'));
fs.copyFileSync(path.join(rootDir, 'admin.html'), path.join(staticDir, 'admin.html'));
const outAssets = path.join(staticDir, 'assets');
if (fs.existsSync(assetsSrc)) {
  fs.cpSync(assetsSrc, outAssets, { recursive: true });
}

// 3. Write config.json for Build Output API v3
const config = {
  version: 3,
  routes: [
    {
      src: "^/assets/images/(.*)$",
      headers: { "cache-control": "public, max-age=31536000, immutable" },
      continue: true
    },
    {
      src: "^/admin$",
      dest: "/admin.html"
    },
    {
      src: "^/studio$",
      dest: "/admin.html"
    },
    {
      handle: "filesystem"
    },
    {
      src: "^/ical/(.*)$",
      dest: "/api/ical?unit=$1"
    }
  ]
};

fs.writeFileSync(path.join(outDir, 'config.json'), JSON.stringify(config, null, 2), 'utf-8');
console.log('✅ Nora\'s Casinha build completed: public/ and .vercel/output/static ready.');
