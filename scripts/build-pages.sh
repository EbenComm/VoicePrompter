#!/bin/sh
# Builds the interview edition for GitHub Pages into dist-pages/ (installable as a Chrome app).
set -e
cd "$(dirname "$0")/.."
./scripts/build-ebby.sh
rm -rf dist-pages && cp -r dist-ebby dist-pages
cp public/pwa-192x192.png public/pwa-512x512.png public/favicon.ico dist-pages/
cat > dist-pages/manifest.webmanifest <<'JSON'
{
  "name": "VoicePrompter interview edition",
  "short_name": "VoicePrompter",
  "description": "Voice-activated teleprompter for interview practice",
  "start_url": "./",
  "scope": "./",
  "display": "standalone",
  "background_color": "#000000",
  "theme_color": "#000000",
  "icons": [
    { "src": "pwa-192x192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "pwa-512x512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
JSON
sed -i 's#<link rel="icon" href="/favicon.ico" sizes="any">#<link rel="icon" href="./favicon.ico" sizes="any"><link rel="manifest" href="./manifest.webmanifest"><meta name="theme-color" content="\#000000">#' dist-pages/index.html
cp -r qa dist-pages/qa
touch dist-pages/.nojekyll
