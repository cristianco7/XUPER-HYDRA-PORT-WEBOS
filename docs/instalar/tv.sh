#!/bin/sh
# Runs inside the TV, sent over SSH by iphone.sh:  sh -s VERSION SHA256
# Exits with 42 when webOS confirms the installation and 1 otherwise.
# Old TVs only have busybox, so keep to basic commands.

app=com.webosflux.xuptertv.fidelity
dir=${XUPER_DIR:-/media/developer/temp}
ipk=$dir/xupertv-install.ipk
log=$dir/xupertv-install.log
url=https://github.com/cristianco7/XUPER-HYDRA-PORT-WEBOS/releases/download/v$1/${app}_$1_all.ipk

clean() { rm -f "$ipk" "$log"; }
fail() {
  echo "$1"
  clean
  exit 1
}

mkdir -p "$dir" 2>/dev/null
clean

echo "   La TV está descargando XuperTV $1. Puede tardar unos minutos."
# -k because old TVs have expired certificates; the checksum below, which the
# phone got over a verified connection, is what decides if the file is good.
curl -fsSLk --connect-timeout 20 -m 900 -o "$ipk" "$url" &
job=$!
while kill -0 $job 2>/dev/null; do
  sleep 3
  size=$(ls -l "$ipk" 2>/dev/null | awk '{print int($5 / 1048576)}')
  echo "   ${size:-0} MB"
done
wait $job || fail "La TV no pudo descargar la app. Revisa que tenga internet y espacio libre."

if command -v sha256sum >/dev/null 2>&1; then
  sum=$(sha256sum "$ipk" | awk '{print $1}')
else
  sum=$(openssl dgst -sha256 "$ipk" | awk '{print $NF}')
fi
[ "$sum" = "$2" ] || fail "La descarga llegó incompleta o dañada."

echo "   Descarga correcta. Instalando, no apagues la TV."
luna-send-pub -i luna://com.webos.appInstallService/dev/install "{\"id\":\"$app\",\"ipkUrl\":\"$ipk\",\"subscribe\":true}" > "$log" 2>&1 &
job=$!
state=
tries=0
while [ -z "$state" ] && [ $tries -lt 120 ]; do
  sleep 2
  tries=$((tries + 1))
  if grep -qi 'FAILED\|errorText' "$log"; then
    state=failed
  elif grep -q '"state" *: *"installed"' "$log"; then
    state=installed
  fi
done
kill $job 2>/dev/null

if [ "$state" != installed ]; then
  tail -n 5 "$log"
  fail "La TV no confirmó la instalación. Si ya tenías XuperTV, desinstálala de la TV y repite."
fi

echo "   Instalada. Abriendo XuperTV en la TV."
luna-send-pub -n 1 luna://com.webos.applicationManager/launch "{\"id\":\"$app\"}" >/dev/null 2>&1
clean
exit 42
