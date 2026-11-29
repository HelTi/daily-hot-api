#!/usr/bin/env bash
# Verify the same archive npm users install. An optional directory retains the tested tarball.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d)
skill="$repo/skills/daily-hot-api/scripts/daily-hot.mjs"
export DAILY_HOT_API_SKILL_HOME="$scratch/skill"
export DAILY_HOT_API_CLI="$scratch/install/bin/daily-hot-api"
export DAILY_HOT_API_LOCAL_PORT=1
unset DAILY_HOT_API_BASE_URL
cleanup() {
  if [[ -f "$DAILY_HOT_API_SKILL_HOME/.started-by-skill" ]]; then
    node "$skill" stop || return 1
  fi
  rm -rf "$scratch"
}
trap cleanup EXIT

output=${1:-"$scratch"}
mkdir -p "$output"
output=$(cd "$output" && pwd)
cd "$repo"
npm pack --json --pack-destination "$output" > "$scratch/pack.json"
filename=$(node --input-type=commonjs - "$scratch/pack.json" <<'NODE'
const assert = require('node:assert/strict');
const [pack] = require(process.argv[2]);
assert.equal(pack.name, '@ttkit/daily-hot-api');
const paths = pack.files.map(file => file.path);
for (const file of ['bin/daily-hot-api.js', 'dist/main.js', 'dist/cli/index.js',
                    'dist/admin-web/index.html', 'views/home.hbs', '.env.example',
                    'package.json', 'README.md', 'LICENSE']) {
  assert.ok(paths.includes(file), 'Missing ' + file);
}
assert.ok(paths.some(path => /^dist\/admin-web\/assets\/.+-[\w-]+\.js$/.test(path)));
for (const path of paths) {
  assert.match(path, /^(bin\/|dist\/|views\/|\.env\.example$|package\.json$|README\.md$|LICENSE$)/);
  assert.doesNotMatch(path, /(^|\/)(node_modules|\.env)(\/|$)|\.spec\./);
}
process.stdout.write(pack.filename);
NODE
)
cd "$scratch"
npm install --global --prefix "$scratch/install" --no-fund --no-audit "$output/$filename"
"$DAILY_HOT_API_CLI" --help
node "$repo/test/cli/lifecycle-smoke.mjs" "$DAILY_HOT_API_CLI"

node "$skill" ensure > ensure.json
test -f "$DAILY_HOT_API_SKILL_HOME/.started-by-skill"
node "$skill" sources > sources.json
node -e "require('node:assert/strict').ok(require('./sources.json').sources.length > 0)"
node "$skill" stop
test ! -f "$DAILY_HOT_API_SKILL_HOME/.started-by-skill"
echo "Verified $filename with the installed CLI and Agent Skill"
