#!/bin/bash
set -euo pipefail
REPO="${VITALS_REPO:-rafay99-epic/Vitals}"
DIR="$HOME/.vitals-signing"
KEY="$DIR/developer-id.key"
OPENSSL=/usr/bin/openssl

case "${1:-}" in
  csr)
    mkdir -p "$DIR" && chmod 700 "$DIR"
    if [ -f "$KEY" ]; then
      echo "Reusing $KEY"
    else
      (umask 077 && "$OPENSSL" genrsa -out "$KEY" 2048 2>/dev/null)
    fi
    "$OPENSSL" req -new -key "$KEY" -out "$DIR/developer-id.csr" \
      -subj "/CN=Vitals Developer ID/C=US"
    echo "CSR → $DIR/developer-id.csr"
    echo "Upload it: https://developer.apple.com/account/resources/certificates/add"
    ;;
  upload)
    CER="${2:?path to the downloaded developerID_application.cer}"
    P8="${3:?path to AuthKey_<KEYID>.p8}"
    ISSUER="${4:?App Store Connect issuer id}"
    [ -f "$KEY" ] || { echo "No $KEY; run '$0 csr' first." >&2; exit 1; }
    KEY_ID="$(basename "$P8" .p8)"; KEY_ID="${KEY_ID#AuthKey_}"
    echo "Checking the notary key…"
    xcrun notarytool history --key "$P8" --key-id "$KEY_ID" --issuer "$ISSUER" >/dev/null
    WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
    "$OPENSSL" x509 -inform DER -in "$CER" -out "$WORK/cert.pem"
    NAME="$("$OPENSSL" x509 -in "$WORK/cert.pem" -noout -subject -nameopt multiline | sed -n 's/^ *commonName *= //p')"
    case "$NAME" in
      "Developer ID Application:"*) ;;
      *) echo "$CER is \"$NAME\", not a Developer ID Application certificate." >&2; exit 1 ;;
    esac
    PW="$("$OPENSSL" rand -base64 24)"
    "$OPENSSL" pkcs12 -export -inkey "$KEY" -in "$WORK/cert.pem" -out "$WORK/signing.p12" \
      -name "$NAME" -passout "pass:$PW" -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1
    LOGIN="$HOME/Library/Keychains/login.keychain-db"
    curl --fail --silent --show-error --max-time 60 -o "$WORK/DeveloperIDG2CA.cer" \
      https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer
    security import "$WORK/DeveloperIDG2CA.cer" -k "$LOGIN" >/dev/null 2>&1 || true
    security import "$WORK/signing.p12" -k "$LOGIN" -P "$PW" -T /usr/bin/codesign \
      || echo "note: already in the login keychain"
    security find-identity -v -p codesigning | grep -F "\"$NAME\"" >/dev/null \
      || { echo "error: $NAME is not a valid signing identity in the login keychain" >&2; exit 1; }
    (umask 077
      cp "$WORK/signing.p12" "$DIR/developer-id.p12"
      printf '%s' "$PW" > "$DIR/p12-password.txt"
      printf '%s' "$ISSUER" > "$DIR/issuer.txt"
      printf '%s' "$NAME" > "$DIR/identity.txt"
      for old in "$DIR"/AuthKey_*.p8; do
        if [ -e "$old" ] && ! [ "$old" -ef "$P8" ]; then rm -f "$old"; fi
      done
      [ "$P8" -ef "$DIR/$(basename "$P8")" ] || cp "$P8" "$DIR/")
    base64 < "$WORK/signing.p12" | gh secret set MACOS_SIGN_CERT_P12 -R "$REPO"
    printf '%s' "$PW" | gh secret set MACOS_SIGN_CERT_PASSWORD -R "$REPO"
    gh secret set APPLE_API_KEY_P8 -R "$REPO" < "$P8"
    printf '%s' "$KEY_ID" | gh secret set APPLE_API_KEY_ID -R "$REPO"
    printf '%s' "$ISSUER" | gh secret set APPLE_API_ISSUER_ID -R "$REPO"
    echo "Done. Identity: $NAME"
    echo "Signed + notarized DMG locally: ./sign.sh nightly"
    ;;
  *)
    echo "usage: $0 csr" >&2
    echo "       $0 upload <developerID.cer> <AuthKey_KEYID.p8> <issuer-id>" >&2
    exit 1
    ;;
esac
