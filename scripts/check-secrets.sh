#!/usr/bin/env bash
# Kashf pre-commit secret check (run by simple-git-hooks, or by hand: bash scripts/check-secrets.sh).
#
# Scans what is staged (the index), not the working tree, and blocks the commit when a staged
# file looks like it holds a private key or another secret. Exit 0 = clean, 1 = blocked.
#
# Kashf's mainnet key holds real money: when this blocks, unstage the file, move the value
# to .env (git-ignored) and, if it was a real key that left the machine, rotate it.
#
# Patterns are written with one bracketed character (e.g. 657[0]) so this file never matches itself.
# No pipefail on purpose: grep -m1 may close a pipe early, and a SIGPIPE in the writer must never
# turn a match into a silent pass. Content is fed to grep through here-strings instead of pipes.
set -eu

blocked=0
block() {
  printf 'check-secrets: BLOCKED %s\n' "$1" >&2
  blocked=1
}

# Content rules: <description>|<extended regex>
rules=(
  'ED25519 private key (DER prefix)|302e020100300506032b657[0]'
  'ECDSA secp256k1 private key (DER prefix)|3030020100300706052b8104000[a]'
  '0x-prefixed 32-byte hex (raw private key)|0x[0-9a-fA-F]{64}([^0-9a-fA-F]|$)'
  'API secret key (sk-...)|s[k]-[A-Za-z0-9]{20,}'
  'PEM block|-----BEGI[N]'
  'PRIVATE_KEY assignment with a value|PRIVATE_KE[Y][[:space:]]*=[[:space:]]*["'"'"']?[^[:space:]<$.{"'"'"']'
)

# A bare 32-byte hex value on a line that also says key / secret / private (any case).
hex64='(^|[^0-9a-fA-F])[0-9a-fA-F]{64}([^0-9a-fA-F]|$)'
keyword='(key|secre[t]|privat[e])'

staged_files() {
  git diff --cached --name-only --diff-filter=ACMR -z
}

while IFS= read -r -d '' file; do
  name=${file##*/}

  # Env files: only the template may ever be committed.
  case "$name" in
    .env.example) continue ;;
    .env | .env.*)
      block "$file: env files are never committed (only .env.example)"
      continue
      ;;
  esac

  # Binary or empty files: no text rule can read them (grep -I treats binary data as no match).
  if ! git show ":$file" | LC_ALL=C grep -qI .; then
    continue
  fi

  # Etherscan transaction links (/tx/0x + 64 hex) are public hashes, not keys: drop them first.
  content=$(git show ":$file" | LC_ALL=C sed -E 's#/tx/0x[0-9a-fA-F]{64}##g') || continue

  for rule in "${rules[@]}"; do
    desc=${rule%%|*}
    regex=${rule#*|}
    if line=$(LC_ALL=C grep -I -n -m1 -E -e "$regex" <<<"$content"); then
      block "$file:${line%%:*}: $desc"
    fi
  done

  if hexlines=$(LC_ALL=C grep -I -n -E -e "$hex64" <<<"$content") &&
    line=$(LC_ALL=C grep -i -m1 -E -e "$keyword" <<<"$hexlines"); then
    block "$file:${line%%:*}: 32-byte hex value next to key/secret/private"
  fi
done < <(staged_files)

# Second opinion from gitleaks when it is installed (optional; the rules above always run).
if command -v gitleaks >/dev/null 2>&1; then
  if ! gitleaks git --pre-commit --staged --redact --no-banner --log-level error >&2; then
    block "gitleaks reported a leak in the staged changes"
  fi
fi

if [ "$blocked" -ne 0 ]; then
  printf 'check-secrets: commit blocked. Unstage the file and keep the value in .env.\n' >&2
  exit 1
fi
exit 0
