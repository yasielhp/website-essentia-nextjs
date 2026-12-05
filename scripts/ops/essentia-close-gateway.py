#!/usr/bin/env python3
"""essentia-close-gateway.py: the plan's gateway rule for /auth/v1/* on Coolify's Kong file, for the VPS.

Same edit as closeAuthGateway() in scripts/supabase-migration/vps-replica.ts (the VPS has no Bun; the output
of the two is compared byte for byte on the real file): delete every `auth-v1-open*` service between the
`## Open Auth routes` and `## Secure Auth routes` comments (verify, callback, authorize, jwks, well-known, sso:
the routes that need no key) and let only the `admin` group (the service key) into `auth-v1`.

usage: essentia-close-gateway.py FILE [--stdout]
  Rewrites FILE IN PLACE (same inode: the container bind-mounts the file, and a replaced file would not be
  seen by it), or prints the result with --stdout. Exits 0 when it changed nothing (already closed), 3 after
  closing it, 1 when the file is not the template's shape (then edit it by hand: plan, phase 1).
"""
import re
import sys


def close(kong: str):
    open_ = re.search(r"^[ \t]*## Open Auth routes[ \t]*$", kong, re.M)
    secure = re.search(r"^[ \t]*## Secure Auth routes[ \t]*$", kong, re.M)
    if not open_ or not secure or secure.start() < open_.start():
        raise ValueError("the `## Open Auth routes` and `## Secure Auth routes` comments were not found")
    named = [
        (len(m.group(1)), m.group(2))
        for m in re.finditer(
            r"^([ \t]*)- name: (auth-v1-open[\w-]*)[ \t]*$", kong[open_.start() : secure.start()], re.M
        )
    ]
    if not named:
        raise ValueError("no `auth-v1-open*` service between those comments")
    text = kong[: open_.start()] + kong[secure.start() :]
    service = re.search(r"^[ \t]*- name: auth-v1[ \t]*$", text, re.M)
    if not service:
        raise ValueError("the `auth-v1` service was not found")
    rest = text[service.start() :]
    allow = re.search(r"(\n[ \t]*allow:[ \t]*\n)((?:[ \t]*- [\w-]+[ \t]*\n)+)", rest)
    if not allow:
        raise ValueError("the `allow:` list of `auth-v1` was not found")
    if "admin" not in re.findall(r"- ([\w-]+)", allow.group(2)):
        raise ValueError("the `allow:` list of `auth-v1` has no `admin` group")
    indent = re.match(r"[ \t]*", allow.group(2)).group(0)
    replaced = rest[: allow.start()] + allow.group(1) + indent + "- admin\n" + rest[allow.end() :]
    top = min(n[0] for n in named)
    return text[: service.start()] + replaced, [n[1] for n in named if n[0] == top]


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    path = sys.argv[1]
    with open(path, encoding="utf-8") as f:
        kong = f.read()
    if "auth-v1-open" not in kong:
        return 0
    try:
        new, removed = close(kong)
    except ValueError as e:
        print(f"essentia-close-gateway: {e}", file=sys.stderr)
        return 1
    if "--stdout" in sys.argv:
        sys.stdout.write(new)
    else:
        with open(path, "w", encoding="utf-8") as f:  # in place: keeps the inode
            f.write(new)
        print("closed: " + ", ".join(removed))
    return 3


if __name__ == "__main__":
    sys.exit(main())
