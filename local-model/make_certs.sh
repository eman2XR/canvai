#!/bin/zsh
# Creates a private certificate authority for this Mac's local network and an HTTPS certificate for the Canvai server,
# so a phone can reach the server from the published (https) site. The authority is name-constrained: even if its key
# leaked, it could only vouch for *.local names and private-network addresses, never for real websites.
# Usage: make_certs.sh <hostname.local> <lan-ip>
set -e
cd "$(dirname "$0")"
HOST=${1:?hostname.local}
IP=${2:?lan ip}
mkdir -p certs
chmod 700 certs
cd certs

if [ ! -f ca.key ]; then
  openssl genrsa -out ca.key 2048 2>/dev/null
  chmod 600 ca.key
  openssl req -x509 -new -key ca.key -sha256 -days 3650 -out ca.pem \
    -subj "/CN=Canvai Local Network CA ($HOST)" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "nameConstraints=critical,permitted;DNS:local,permitted;DNS:localhost,permitted;IP:127.0.0.0/255.0.0.0,permitted;IP:10.0.0.0/255.0.0.0,permitted;IP:172.16.0.0/255.240.0.0,permitted;IP:192.168.0.0/255.255.0.0"
  openssl x509 -in ca.pem -outform der -out ca.crt
fi

openssl genrsa -out server.key 2048 2>/dev/null
chmod 600 server.key
openssl req -new -key server.key -subj "/CN=$HOST" -out server.csr
cat > server.ext <<EOF
basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:$HOST,DNS:localhost,IP:127.0.0.1,IP:$IP
EOF
# iOS accepts at most 825 days for a server certificate.
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -sha256 -days 800 -extfile server.ext -out server.pem 2>/dev/null
rm -f server.csr
echo "$HOST $IP" > server.names
echo "HTTPS certificate ready for $HOST and $IP"
