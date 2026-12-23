#!/usr/bin/env bash
# Crea src-tauri/resources/bash-minimal.tar.xz: bash e comandi essenziali presi, senza modifiche,
# dall'archivio e dal repository ufficiali di MSYS2. Uso (dalla radice del progetto):
#   docker run --rm -v "${PWD}:/workspace" -w /workspace node:22-bookworm bash scripts/build-bash-bundle.sh
# CACHE_DIR (facoltativa): cartella con i file già scaricati.
set -euo pipefail

BASE=msys2-base-x86_64-20261216.tar.xz
BASE_URL=https://github.com/msys2/msys2-installer/releases/download/2026-12-16
REPO_URL=https://repo.msys2.org/msys/x86_64

# Pacchetti dell'archivio base di cui includere tutti gli eseguibili
PACKAGES=(bash coreutils grep sed)
# Singoli file dall'archivio base (in usr/bin)
TOOLS=(cygpath.exe find.exe xargs.exe awk.exe gawk.exe less.exe which.exe tar.exe gzip.exe gunzip zcat
  clear.exe tput.exe reset.exe ps.exe kill.exe nano.exe file.exe)
DLLS=(msys-2.0 msys-intl-8 msys-iconv-2 msys-gmp-10 msys-gcc_s-seh-1 msys-pcre2-8-0 msys-mpfr-6
  msys-readline8 msys-ncursesw6 msys-magic-1 msys-bz2-1 msys-lzma-5 msys-z msys-zstd-1)
# Linguaggi per cui vim ha colori e rientri: gli altri sono esclusi per contenere le dimensioni
VIM_LANGS=(sh bash zsh c cpp cs css dockerfile diff dosbatch dosini conf config gitcommit gitconfig
  gitrebase go html java javascript json jsonc typescript lua make cmake markdown perl php plaintex ps1 python
  ruby rust sql sshconfig sshdconfig sudoers systemd tcl terraform tex toml vim xml yaml help crontab
  fstab passwd nginx apache messages awk sed tmux kotlin cobol
  dtd vb pod initex sqloracle python2 eruby) # ultima riga: usati dagli altri linguaggi

out="$PWD/src-tauri/resources/bash-minimal.tar.xz"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# fetch <url> <sha256>: scarica (o prende dalla cache) in $work e verifica l'hash
fetch() {
  local file="$work/${1##*/}"
  if [ -f "${CACHE_DIR:-/nonexistent}/${1##*/}" ]; then cp "$CACHE_DIR/${1##*/}" "$file"
  else curl -fsSL "$1" -o "$file"; fi
  echo "$2  $file" | sha256sum -c - >&2
}
# extra <pacchetto> <sha256>: scarica ed estrae un pacchetto del repository in $work/<nome>
extra() {
  fetch "$REPO_URL/$2" "$3"
  mkdir "$work/$1"
  node -e 'process.stdout.write(require("zlib").zstdDecompressSync(require("fs").readFileSync(process.argv[1]), { maxOutputLength: 1e9 }))' \
    "$work/$2" | tar -xf - -C "$work/$1"
}

fetch "$BASE_URL/$BASE" 4fc0648206189b7a97146dcd52ab305e26f64475910d7933f2e905d3d5c2b702
tar -xJf "$work/$BASE" -C "$work"
extra diffutils diffutils-3.12-1-x86_64.pkg.tar.zst 7902c8ce3d4dd69a0f5e98dc9d5c83c17b23314ba486169db57ef6e2835ce3b6
extra tree tree-2.3.2-1-x86_64.pkg.tar.zst edc3011c0f0d6e42f0c5fb2769990c80318289148e720b142fd8884aa893f333
extra vim vim-9.2.1531-1-x86_64.pkg.tar.zst 9d2b3ab81ca7a6af439b94ec4be39389bd80e66b08defb99ac222ea1b0211548

src="$work/msys64"
dst="$work/bundle"
licenses="$dst/usr/share/licenses"
mkdir -p "$dst"/{usr/bin,etc,tmp,usr/share/terminfo,usr/share/misc} "$licenses"

for package in "${PACKAGES[@]}"; do
  list=$(echo "$src"/var/lib/pacman/local/"$package"-[0-9]*/files)
  grep -E '^usr/bin/[^/]+\.exe$' "$list" | while read -r file; do cp "$src/$file" "$dst/usr/bin/"; done
done
for tool in "${TOOLS[@]}"; do cp "$src/usr/bin/$tool" "$dst/usr/bin/"; done
for dll in "${DLLS[@]}"; do cp "$src/usr/bin/$dll.dll" "$dst/usr/bin/"; done
cp "$work"/diffutils/usr/bin/*.exe "$work/tree/usr/bin/tree.exe" "$work/vim/usr/bin/vim.exe" "$dst/usr/bin/"
cp "$src/usr/share/misc/magic.mgc" "$dst/usr/share/misc/"
cp -r "$src/usr/share/nano" "$dst/usr/share/"
(cd "$src/usr/share/terminfo" && cp --parents */xterm-256color "$dst/usr/share/terminfo/")

# vim: solo i file di supporto necessari (niente manuale, traduzioni, dizionari)
(
  cd "$work/vim"
  runtime=usr/share/vim/vim92
  files=("$runtime"/{LICENSE,defaults.vim,filetype.vim,scripts.vim,ftoff.vim,ftplugin.vim,ftplugof.vim,indent.vim,indoff.vim}
    "$runtime"/plugin/matchparen.vim "$runtime"/syntax/{syntax,synload,syncolor,nosyntax}.vim
    "$runtime"/autoload/dist "$runtime"/syntax/shared "$runtime"/colors "$runtime"/compiler "$runtime"/import)
  # Funzioni usate da rientri e tipi di file; i completamenti (omni) sono grandi e facoltativi
  while read -r file; do files+=("$file"); done < <(find "$runtime/autoload" -type f -not -path "*/dist/*" \
    -not -name "*complete.vim" -not -name "README*" -not -regex ".*/\\(tar\\|zip\\|getscript\\|vimball\\|tutor\\|tohtml\\|gzip\\)\\.vim" | sort)
  files+=("$runtime"/autoload/htmlcomplete.vim)
  for lang in "${VIM_LANGS[@]}"; do
    for kind in syntax ftplugin indent; do
      [ ! -f "$runtime/$kind/$lang.vim" ] || files+=("$runtime/$kind/$lang.vim")
    done
  done
  cp -r --parents "${files[@]}" "$dst/"
)
# Gli altri nomi di vim sono copie identiche dell'eseguibile: bastano piccoli script
printf '#!/bin/sh\nexec vim "$@"\n' > "$dst/usr/bin/vi"
printf '#!/bin/sh\nexec vim -R "$@"\n' > "$dst/usr/bin/view"
printf '#!/bin/sh\nexec vim -d "$@"\n' > "$dst/usr/bin/vimdiff"
chmod +x "$dst"/usr/bin/{vi,view,vimdiff}

cp scripts/bash-bundle/* "$dst/etc/"

# Testi delle licenze e elenco dei componenti con versione, licenza e sorgenti
cp "$src"/usr/share/licenses/gcc-libs/* "$src/usr/share/doc/Cygwin/COPYING" "$licenses/"
for package in file ncurses zlib zstd; do cp -r "$src/usr/share/licenses/$package" "$licenses/"; done
{
  echo "Componenti inclusi senza modifiche da MSYS2 (https://www.msys2.org)."
  echo "Sorgenti: https://repo.msys2.org/msys/sources/"
  echo
  for package in bash coreutils grep sed findutils gawk less which tar gzip ncurses nano file msys2-runtime \
    libintl libiconv gmp mpfr gcc-libs libpcre2_8 libreadline libbz2 liblzma zlib libzstd; do
    desc=$(echo "$src"/var/lib/pacman/local/"$package"-[0-9]*/desc)
    awk '/^%/{key=$0; next} NF{ if (key in v) v[key]=v[key] " / " $0; else v[key]=$0 }
      END{printf "%s %s\n  Licenza: %s\n  Progetto: %s\n", v["%NAME%"], v["%VERSION%"], v["%LICENSE%"], v["%URL%"]}' "$desc"
  done
  for package in diffutils tree vim; do
    awk -F' = ' '{v[$1]=$2} END{printf "%s %s\n  Licenza: %s\n  Progetto: %s\n", v["pkgname"], v["pkgver"], v["license"], v["url"]}' \
      "$work/$package/.PKGINFO"
  done
} > "$licenses/COMPONENTI.txt"

# Date, proprietari e ordine fissi: stesso contenuto = stesso archivio
tar --sort=name --mtime='2026-12-16 00:00Z' --owner=0 --group=0 --numeric-owner -C "$dst" -cf - . | xz -9e -T1 > "$out"
ls -l "$out"
