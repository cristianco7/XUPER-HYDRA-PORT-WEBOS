#!/bin/sh
# Runs inside a-Shell on the iPhone, started by the button in iphone.html:
#   dash xupertv.txt IP CODE VERSION SHA256 PAGE_URL
# It unlocks the key the TV shares and sends the TV tv.sh, which does the rest.
# Only plain commands here: a-Shell does not run every shell construct.

fail() {
  echo ""
  echo "NO SE INSTALÓ"
  echo "$1"
  rm -f xupertv.key xupertv.key.pub xupertv.tv xupertv.txt
  exit 1
}

echo ""
echo "== Instalador de XuperTV $3 =="
echo "No salgas de a-Shell hasta que diga LISTO."
echo ""
rm -f xupertv.key xupertv.key.pub xupertv.tv

echo "1 de 4: buscando la TV $1"
echo "Si el iPhone pide permiso para la red local, toca Permitir."
# The retries give time to answer that permission the first time.
curl -s --connect-timeout 5 -m 15 --retry 5 --retry-delay 4 --retry-all-errors -o xupertv.key "http://$1:9991/webos_rsa"
if ! grep -q "PRIVATE KEY" xupertv.key 2>/dev/null; then
  fail "La TV no responde. Abre Developer Mode en la TV, enciende Key Server, revisa la IP y que el iPhone use el mismo Wi-Fi."
fi
chmod 600 xupertv.key

echo "2 de 4: comprobando el código"
if ! ssh-keygen -p -P "$2" -N "" -f xupertv.key >/dev/null 2>&1; then
  fail "El código no es correcto. Escríbelo igual que en la TV, respetando las mayúsculas."
fi

echo "3 de 4: preparando el instalador"
if ! curl -fsSL --retry 3 -o xupertv.tv "$5/tv.sh"; then
  fail "El iPhone no tiene internet. Revisa la conexión y toca el botón otra vez."
fi

echo "4 de 4: instalando en la TV"
ssh -i xupertv.key -p 9922 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedKeyTypes=+ssh-rsa -o ConnectTimeout=20 -o ServerAliveInterval=15 "prisoner@$1" "sh -s $3 $4" < xupertv.tv
result=$?

# tv.sh answers 42 only when webOS confirmed the installation. A plain 0 would
# also be what an empty script returns.
if [ $result -eq 42 ]; then
  rm -f xupertv.key xupertv.key.pub xupertv.tv xupertv.txt
  echo ""
  echo "LISTO: XuperTV $3 ya está en tu TV."
  exit 0
fi
if [ $result -eq 255 ]; then
  fail "La TV cortó la conexión. Abre Developer Mode en la TV, comprueba que siga encendido y toca el botón otra vez."
fi
fail "La instalación no terminó. Mira el mensaje de arriba y toca el botón otra vez. (código $result)"
