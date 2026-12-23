#!/usr/bin/env bash
# Crea src-tauri/resources/bash-minimal.tar.xz: bash e comandi essenziali presi, senza modifiche,
# dall'archivio ufficiale MSYS2. Uso (dalla radice del progetto):
#   docker run --rm -v "${PWD}:/workspace" -w /workspace node:22-bookworm bash scripts/build-bash-bundle.sh
set -euo pipefail

MSYS2_DATE=20261216
MSYS2_SHA256=4fc0648206189b7a97146dcd52ab305e26f64475910d7933f2e905d3d5c2b702
MSYS2_URL="https://github.com/msys2/msys2-installer/releases/download/2026-12-16/msys2-base-x86_64-${MSYS2_DATE}.tar.xz"

# Pacchetti di cui includere tutti gli eseguibili, e DLL da cui dipendono
PACKAGES=(bash coreutils grep sed)
DLLS=(msys-2.0 msys-intl-8 msys-iconv-2 msys-gmp-10 msys-gcc_s-seh-1 msys-pcre2-8-0)

out="$PWD/src-tauri/resources/bash-minimal.tar.xz"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

archive="${MSYS2_ARCHIVE:-$work/msys2.tar.xz}"
[ -f "$archive" ] || curl -fsSL "$MSYS2_URL" -o "$archive"
echo "$MSYS2_SHA256  $archive" | sha256sum -c -
tar -xJf "$archive" -C "$work"
src="$work/msys64"
dst="$work/bundle"
mkdir -p "$dst"/{usr/bin,etc,tmp,usr/share/licenses,usr/share/terminfo}

for package in "${PACKAGES[@]}"; do
  list=$(echo "$src"/var/lib/pacman/local/"$package"-[0-9]*/files)
  grep -E '^usr/bin/[^/]+\.exe$' "$list" | while read -r file; do cp "$src/$file" "$dst/usr/bin/"; done
done
for dll in "${DLLS[@]}"; do cp "$src/usr/bin/$dll.dll" "$dst/usr/bin/"; done
cp "$src/usr/bin/cygpath.exe" "$dst/usr/bin/"
(cd "$src/usr/share/terminfo" && cp --parents */xterm-256color "$dst/usr/share/terminfo/")

# Testi GPL/LGPL e elenco dei componenti con versione, licenza e sorgenti
cp "$src"/usr/share/licenses/gcc-libs/* "$src/usr/share/doc/Cygwin/COPYING" "$dst/usr/share/licenses/"
{
  echo "Componenti inclusi senza modifiche da MSYS2 (https://www.msys2.org)."
  echo "Sorgenti: https://repo.msys2.org/msys/sources/"
  echo
  for package in bash coreutils grep sed msys2-runtime libintl libiconv gmp gcc-libs libpcre2_8; do
    desc=$(echo "$src"/var/lib/pacman/local/"$package"-[0-9]*/desc)
    awk '/^%/{key=$0; next} NF{ if (key in v) v[key]=v[key] " / " $0; else v[key]=$0 }
      END{printf "%s %s\n  Licenza: %s\n  Progetto: %s\n", v["%NAME%"], v["%VERSION%"], v["%LICENSE%"], v["%URL%"]}' "$desc"
  done
} > "$dst/usr/share/licenses/COMPONENTI.txt"
cp scripts/bash-bundle/* "$dst/etc/"

# Date, proprietari e ordine fissi: stesso contenuto = stesso archivio
tar --sort=name --mtime='2026-12-16 00:00Z' --owner=0 --group=0 --numeric-owner -C "$dst" -cf - . | xz -9e -T1 > "$out"
ls -l "$out"
