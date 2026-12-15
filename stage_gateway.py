"""Reproduce the upstream CE bootstrap settings in the private operator checkout."""
import hashlib
import os
from pathlib import Path
import re
import tempfile
import urllib.request

OFFICIAL = "https://raw.githubusercontent.com/intersystems-community/sco-community-setup-example/6e0119435e209739f59cb325ce68c5f5433b1f76/webgateway/CSP.ini"
UPSTREAM_HASH = "2803b3878c8d2f2874459a57456b6f89e666599bd1f800522ade54de47fca3b4"
INSTALLED_HASH = "4803e5cd1d8bf78fda4e74ee940dbdaa916764996279055ab91d1cda0ae1868a"


def checked(path):
    if path.is_symlink() or not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != INSTALLED_HASH:
        raise ValueError("Unexpected gateway configuration. Preserve the checkout and inspect it.")


def main():
    directory = Path(__file__).resolve().parent / "webgateway"
    if directory.is_symlink():
        raise ValueError("The gateway directory must be local to this checkout.")
    target = directory / "CSP.ini"
    if os.path.lexists(target):
        checked(target)
        return
    with urllib.request.urlopen(OFFICIAL, timeout=30) as response:
        body = response.read(65537)
    if hashlib.sha256(body).hexdigest() != UPSTREAM_HASH:
        raise ValueError("Official CE gateway template failed verification.")
    values = re.findall(rb"(?m)^Password=([^\r\n]+)", body)
    template = (directory / "CSP.ini.in").read_bytes()
    marker = b"__VENDOR_BOOTSTRAP_VALUE__"
    if len(values) != 1 or template.count(marker) != 1:
        raise ValueError("Unsupported gateway template.")
    payload = template.replace(marker, values[0])
    if hashlib.sha256(payload).hexdigest() != INSTALLED_HASH:
        raise ValueError("Generated settings do not match the tested loopback configuration.")
    with tempfile.NamedTemporaryFile(dir=directory, delete=False) as tmp:
        temp = Path(tmp.name)
        try:
            tmp.write(payload)
            tmp.flush()
            # Create without replacing another operator's existing file.
            tmp.close()
            os.link(temp, target)
        finally:
            temp.unlink(missing_ok=True)
    checked(target)


if __name__ == "__main__":
    main()
    print("Verified local-only CE gateway configuration.")
