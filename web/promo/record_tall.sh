#!/usr/bin/env bash
# Records every shot the 9:16 edit uses (preview quality unless QUALITY=final), only as far as the edit needs it.
# usage: promo/record_tall.sh [--preview]
Q="${1:---preview}"
cd "$(dirname "$0")/.."
node -e "
const e=require('./promo/edit/edit_9x16.json');const m={};
for(const c of e.clips){ if(!c.shot) continue; m[c.shot]=Math.max(m[c.shot]||0,c.to); }
for(const [s,t] of Object.entries(m)) console.log(s+' '+t);
" | while read shot to; do
  node promo/capture.mjs "$shot" --format tall $Q --to "$to" < /dev/null 2>&1 | grep -i "warn\|error\|fail\|done in"
done
