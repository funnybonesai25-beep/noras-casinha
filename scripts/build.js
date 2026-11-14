const fs = require('fs');
const path = require('path');

const rootDir = process.cwd();
const outDir = path.join(rootDir, '.vercel', 'output');
const staticDir = path.join(outDir, 'static');

console.log('🚀 Building Nora\'s Casinha for Vercel Build Output API v3...');

// 1. Ensure output and static directories exist
fs.mkdirSync(staticDir, { recursive: true });

// 2. Copy static files: index.html, admin.html
fs.copyFileSync(path.join(rootDir, 'index.html'), path.join(staticDir, 'index.html'));
fs.copyFileSync(path.join(rootDir, 'admin.html'), path.join(staticDir, 'admin.html'));

// 3. Copy assets folder (images, logos, qr)
const assetsSrc = path.join(rootDir, 'assets');
const assetsDest = path.join(staticDir, 'assets');
if (fs.existsSync(assetsSrc)) {
  fs.cpSync(assetsSrc, assetsDest, { recursive: true });
}

// 4. Generate config.json for Build Output API v3
const config = {
  version: 3,
  routes: [
    {
      src: "^/assets/images/(.*)$",
      headers: {
        "cache-control": "public, max-age=31536000, immutable"
      },
      continue: true
    },
    {
      src: "^/assets/logos/(.*)$",
      headers: {
        "cache-control": "public, max-age=31536000, immutable"
      },
      continue: true
    },
    {
      src: "^/assets/qr/(.*)$",
      headers: {
        "cache-control": "public, max-age=31536000, immutable"
      },
      continue: true
    },
    {
      src: "^/(.*)\\.html$",
      headers: {
        "cache-control": "public, max-age=0, must-revalidate",
        "x-content-type-options": "nosniff",
        "x-frame-options": "SAMEORIGIN",
        "referrer-policy": "strict-origin-when-cross-origin"
      },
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

const staticFiles = fs.readdirSync(staticDir);
console.log(`✅ Build completed successfully! Copied ${staticFiles.length} items to .vercel/output/static`);
