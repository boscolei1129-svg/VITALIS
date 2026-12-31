#!/usr/bin/env python3
"""Register only the VITALIS M1 sleep webhook using the owner's Cloud Shell.
No access credential is printed, written to disk, or passed in command-line arguments.
The credentials are used only for the known HTTPS API/receiver destinations.
"""
import getpass
import json
import re
import subprocess
import sys
import urllib.error
import urllib.request
import warnings

PROJECT = "braided-verve-519314-f1"
ENDPOINT = "https://epmjdxoqcoefatsufioi.supabase.co/functions/v1/vitalis-health-webhook"
SUBSCRIBER = "vitalis-sleep"

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

OPENER = urllib.request.build_opener(NoRedirect())
warnings.simplefilter("error", getpass.GetPassWarning)

def request(url, method, auth=None, payload=None):
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if auth:
        headers["Authorization"] = auth
    # Bind Google REST calls to the dedicated VITALIS consumer/quota project.
    # Never send this header, or the Cloud token, to the webhook receiver.
    if url.startswith("https://health.googleapis.com/"):
        headers["X-Goog-User-Project"] = PROJECT
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with OPENER.open(req, timeout=30) as resp:
            status, body = resp.status, resp.read(262145)
    except urllib.error.HTTPError as exc:
        status, body = exc.code, exc.read(262145)
        exc.close()
    if len(body) > 262144:
        raise RuntimeError("Response too large")
    try:
        parsed = json.loads(body) if body else {}
    except ValueError:
        parsed = {}
    return status, parsed if isinstance(parsed, dict) else {}

def safe_error(result, number):
    err = result.get("error", {})
    if not isinstance(err, dict):
        return
    code = err.get("status")
    if isinstance(code, str) and re.fullmatch(r"[A-Z_]{1,64}", code):
        print("Google status: " + code)
    for detail in err.get("details", []):
        if not isinstance(detail, dict):
            continue
        reason = detail.get("reason")
        if isinstance(reason, str) and re.fullmatch(r"[A-Z_]{1,64}", reason):
            print("Google reason: " + reason)
        metadata = detail.get("metadata", {})
        if isinstance(metadata, dict):
            service = metadata.get("service")
            if isinstance(service, str) and re.fullmatch(r"[a-z0-9.-]{1,120}\.googleapis\.com", service):
                print("Google service: " + service)
            consumer = metadata.get("consumer")
            if consumer:
                print("Google consumer matches VITALIS: " + ("YES" if consumer in (f"projects/{number}", f"projects/{PROJECT}") else "NO"))

def run():
    number = subprocess.check_output(
        ["gcloud", "projects", "describe", PROJECT, "--format=value(projectNumber)"],
        text=True,
    ).strip()
    if not re.fullmatch(r"[0-9]{6,20}", number):
        raise RuntimeError("Invalid Google Cloud project number")
    token = subprocess.check_output(["gcloud", "auth", "print-access-token"], text=True).strip()
    if not token or "\n" in token:
        raise RuntimeError("Cloud authorization unavailable")
    url = f"https://health.googleapis.com/v4/projects/{number}/subscribers"
    # Read-only preflight before requesting the webhook secret or creating anything.
    status, result = request(url, "GET", "Bearer " + token)
    print(f"Google subscriber API preflight: HTTP {status}")
    if status != 200:
        safe_error(result, number)
        raise RuntimeError("Google subscriber API unavailable; registration NOT attempted. No services or billing settings changed.")
    print("VITALIS project verified. Enter the existing VITALIS_WEBHOOK_SECRET value.")
    secret = getpass.getpass("Webhook secret (hidden): ").strip()
    if not re.fullmatch(r"[A-Za-z0-9+/=_-]{43,128}", secret):
        raise RuntimeError("Unexpected secret format; use the saved secret, not its name")
    bearer = "Bearer " + secret
    authorized, _ = request(ENDPOINT, "POST", bearer, {"type": "verification"})
    unauthorized, _ = request(ENDPOINT, "POST", None, {"type": "verification"})
    unsigned, _ = request(ENDPOINT, "POST", bearer, [])
    print(f"Authorized handshake: HTTP {authorized}")
    print(f"Unauthorized challenge: HTTP {unauthorized}")
    print(f"Unsigned notification: HTTP {unsigned}")
    if authorized != 201 or unauthorized not in (401, 403) or unsigned != 401:
        raise RuntimeError("Receiver preflight failed; registration NOT attempted")
    config = {
        "endpointUri": ENDPOINT,
        "subscriberConfigs": [
            {"dataTypes": ["sleep"], "subscriptionCreatePolicy": "AUTOMATIC"}
        ],
        "endpointAuthorization": {"secret": bearer},
    }
    status, result = request(url + "?subscriberId=" + SUBSCRIBER, "POST", "Bearer " + token, config)
    print(f"Registration HTTP status: {status}")
    if status in (200, 201) and result.get("done") is True and not result.get("error"):
        response = result.get("response", {})
        expected_name = f"projects/{number}/subscribers/{SUBSCRIBER}"
        if response.get("name") != expected_name or response.get("endpointUri") != ENDPOINT:
            raise RuntimeError("Unexpected subscriber response; do not retry until reviewed")
        state = response.get("state")
        print("Subscriber registered: " + SUBSCRIBER)
        print("Subscriber state: " + (state if state in ("ACTIVE", "INACTIVE", "SUSPENDED") else "not confirmed"))
        print("Google stored endpoint secret: " + ("YES" if response.get("endpointAuthorization", {}).get("secretSet") is True else "not reported"))
        print("Registration complete. Genuine signed delivery is still pending.")
        return
    if status == 409:
        print("Subscriber already exists. No changes made. Ask VITALIS to verify existing configuration.")
        return
    safe_error(result, number)
    print("Registration not confirmed. Share only the safe status lines above.")
    sys.exit(1)

if __name__ == "__main__":
    try:
        run()
    except (RuntimeError, subprocess.CalledProcessError, urllib.error.URLError, getpass.GetPassWarning, KeyboardInterrupt) as exc:
        safe = str(exc) if type(exc) is RuntimeError else "Cloud Shell operation interrupted or unavailable"
        print("STOP: " + safe)
        sys.exit(1)
