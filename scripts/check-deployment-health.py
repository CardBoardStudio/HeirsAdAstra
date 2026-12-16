#!/usr/bin/env python3
"""Check a deployment's public health endpoint with a descriptive client identity."""
import argparse
import json
import re
import sys
import urllib.parse
import urllib.request

from lib.deployment_http import deployment_request


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="HTTP(S) deployment origin, without /api/health")
    parser.add_argument("--expected-commit", help="Expected deployed Git commit (7–40 hex characters)")
    args = parser.parse_args()
    origin = urllib.parse.urlsplit(args.origin)
    if (
        origin.scheme not in ("http", "https")
        or not origin.netloc
        or origin.path not in ("", "/")
        or origin.query or origin.fragment or origin.username or origin.password
    ):
        parser.error("origin must be an HTTP(S) origin without a path, query or credentials")
    expected = args.expected_commit.lower() if args.expected_commit else None
    if expected and not re.fullmatch(r"[0-9a-f]{7,40}", expected):
        parser.error("expected commit must contain 7–40 hexadecimal characters")
    try:
        with urllib.request.urlopen(deployment_request(args.origin.rstrip("/") + "/api/health"), timeout=25) as response:
            if response.status != 200:
                raise ValueError(f"unexpected HTTP status {response.status}")
            if response.headers.get_content_type() != "application/json":
                raise ValueError("health endpoint did not return JSON")
            health = json.load(response)
        if not isinstance(health, dict) or health.get("ok") is not True:
            raise ValueError("health endpoint did not report ok: true")
        if expected:
            actual = str(health.get("commit", "")).lower()
            if not re.fullmatch(r"[0-9a-f]{7,40}", actual) or not (
                expected.startswith(actual) or actual.startswith(expected)
            ):
                raise ValueError(f"running commit {actual!r} does not match {expected}")
    except (OSError, ValueError) as error:
        print(f"Health check failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(health, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
