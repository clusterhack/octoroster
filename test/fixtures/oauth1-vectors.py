#!/usr/bin/env python3
"""Generates oauth1-vectors.json: OAuth 1.0a HMAC-SHA1 test vectors signed by
oauthlib, an implementation independent of src/lti/oauth1.ts.

Each vector records the request (method, URL, form parameters in order), the
secrets, oauthlib's signature base string and its signature. Nonces and
timestamps are fixed, so the output is deterministic.

Regenerate (oauthlib is not a project dependency; use a throwaway venv):

    python3 -m venv /tmp/oauthlib-venv
    /tmp/oauthlib-venv/bin/pip install oauthlib
    /tmp/oauthlib-venv/bin/python test/fixtures/oauth1-vectors.py \
        > test/fixtures/oauth1-vectors.json
"""

import json
import sys
from urllib.parse import urlparse

import oauthlib
from oauthlib.oauth1.rfc5849 import signature as sig

CONSUMER_KEY = "octoroster-test-key"
CONSUMER_SECRET = "s3cret&with=chars ~*"

# A typical Canvas LTI 1.1 launch (synthetic values, no real people).
CANVAS_LAUNCH = [
    ("lti_message_type", "basic-lti-launch-request"),
    ("lti_version", "LTI-1p0"),
    ("resource_link_id", "a1b2c3d4e5f6"),
    ("context_id", "4dde05e8ca1973bcca9bffc13e1548820eee93a3"),
    ("context_title", "Intro to Computing (Spring 2027)"),
    ("context_label", "CS 101"),
    ("user_id", "535fa085f22b4655f48cd5a36a9215f64c062838"),
    ("roles", "Learner"),
    ("ext_roles", "urn:lti:instrole:ims/lis/Student,urn:lti:role:ims/lis/Learner"),
    ("lis_person_name_full", "Test Student"),
    ("lis_person_name_given", "Test"),
    ("lis_person_name_family", "Student"),
    ("lis_person_contact_email_primary", "test.student@example.edu"),
    ("custom_canvas_user_id", "123456"),
    ("custom_canvas_user_login_id", "ts123"),
    ("custom_canvas_course_id", "7890"),
    ("tool_consumer_instance_guid", "abcdef0123456789:canvas-lms"),
    ("launch_presentation_return_url", "https://canvas.example.edu/courses/7890"),
]

CASES = [
    {
        "name": "canvas-launch",
        "description": "Typical Canvas LTI 1.1 launch",
        "url": "https://octoroster.example.edu/lti/launch",
        "params": CANVAS_LAUNCH,
    },
    {
        "name": "unicode-and-specials",
        "description": "Unicode, spaces, + ~ * and other reserved characters",
        "url": "https://octoroster.example.edu/lti/launch",
        "params": [
            ("lis_person_name_full", "Zoë Ångström-O'Brien"),
            ("context_title", "Data & Society: 100% (A+B)*C ~ !"),
            ("empty", ""),
            ("emoji", "🐙 octo"),
            ("slashy", "a/b?c=d#e"),
        ],
    },
    {
        "name": "repeated-keys",
        "description": "Repeated parameter names sort by value",
        "url": "https://octoroster.example.edu/lti/launch",
        "params": [("z", "2"), ("a", "b"), ("z", "1"), ("a", "a")],
    },
    {
        "name": "query-port-case",
        "description": "Query parameters, explicit default port, mixed-case host",
        "url": "HTTPS://Octoroster.Example.EDU:443/lti/launch?from=canvas&x=%20y",
        "params": [("roles", "Instructor")],
    },
    {
        "name": "non-default-port",
        "description": "Non-default port is kept in the base string URI",
        "url": "http://localhost:4000/lti/launch",
        "params": [("roles", "Learner")],
    },
]


def make_vector(case, index):
    # Build the signed request's parameters directly rather than through
    # oauthlib.oauth1.Client.sign(), which collapses repeated body keys.
    oauth_params = [
        ("oauth_consumer_key", CONSUMER_KEY),
        ("oauth_nonce", f"nonce{index:04d}"),
        ("oauth_signature_method", "HMAC-SHA1"),
        ("oauth_timestamp", str(1800000000 + index)),
        ("oauth_version", "1.0"),
    ]
    body_params = list(case["params"]) + oauth_params
    collected = sig.collect_parameters(
        uri_query=urlparse(case["url"]).query, body=body_params
    )
    base_string = sig.signature_base_string(
        "POST",
        sig.base_string_uri(case["url"]),
        sig.normalize_parameters(collected),
    )
    signature = sig.sign_hmac_sha1(base_string, CONSUMER_SECRET, "")
    signed = body_params + [("oauth_signature", signature)]
    # Guard: every intended parameter is present, duplicates included.
    for pair in case["params"]:
        assert signed.count(pair) == case["params"].count(pair), pair
    return {
        "name": case["name"],
        "description": case["description"],
        "method": "POST",
        "url": case["url"],
        "consumerSecret": CONSUMER_SECRET,
        "params": [list(p) for p in signed],
        "baseString": base_string,
        "signature": signature,
    }


def main():
    out = {
        "generator": f"test/fixtures/oauth1-vectors.py (oauthlib {oauthlib.__version__})",
        "vectors": [make_vector(c, i) for i, c in enumerate(CASES)],
    }
    json.dump(out, sys.stdout, indent=2, ensure_ascii=False)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
