#!/bin/sh
# Builds the interview edition into dist-ebby/ with index.html at the top.
set -e
cd "$(dirname "$0")/.."
npx tsc --noEmit
npx vite build --config vite.ebby.config.ts
mv dist-ebby/app/index.html dist-ebby/index.html
rmdir dist-ebby/app
sed -i 's#"\.\./assets/#"./assets/#g' dist-ebby/index.html
