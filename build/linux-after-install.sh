#!/bin/bash
# Runs after the .deb is installed. Chromium's sandbox helper must be owned by
# root with the setuid bit, otherwise Electron refuses to start on Ubuntu.
SANDBOX="/opt/${sanitizedProductName}/chrome-sandbox"
if [ -f "$SANDBOX" ]; then
  chown root:root "$SANDBOX"
  chmod 4755 "$SANDBOX"
fi
# Make "rodrigotion" available on the command line.
ln -sf "/opt/${sanitizedProductName}/${executable}" "/usr/bin/${executable}"
if hash update-desktop-database 2>/dev/null; then
  update-desktop-database /usr/share/applications || true
fi
