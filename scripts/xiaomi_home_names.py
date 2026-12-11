#!/usr/bin/env python3
"""English names for a Xiaomi Home device whose vendor translations are placeholders.

The Xiaomi Home integration names entities, enum states and event attributes
from the vendor's translation file, and some vendors ship "NA" for nearly every
string. This builds the integration's local override from the device's official
MIoT spec instead, and with --install writes it into the Home Assistant pod.

  ./xiaomi_home_names.py urn:miot-spec-v2:device:lock:0000A038:xiaomi-d100e:2
  ./xiaomi_home_names.py urn:miot-spec-v2:device:lock:0000A038:xiaomi-d100e:2 --install

Then reload the Xiaomi Home entry (Settings > Devices & services).
"""
import argparse
import hashlib
import json
import subprocess
import sys
import urllib.parse
import urllib.request

SPEC_URL = "https://miot-spec.org/miot-spec-v2/instance?type="
STORAGE = "/config/.storage/xiaomi_home"
NAMESPACE = "home-assistant"
TARGET = "deploy/home-assistant"

# Event arguments become the keys of the event entity's attributes, which the
# packages read: short, fixed names per device (siid, piid).
ARGUMENTS = {
    "urn:miot-spec-v2:device:lock:0000A038:xiaomi-d100e": {
        (22, 1): "Operation", (22, 2): "Alarm", (22, 3): "Result",
        (22, 4): "Key ID", (22, 5): "Push", (22, 6): "Time",
    },
}


def human(text: str) -> str:
    text = text.replace("-", " ").strip()
    return text[:1].upper() + text[1:]


def names(spec: dict, arguments: dict) -> dict:
    out = {}

    def label(item: dict) -> str:
        return human(item.get("description") or item["type"].split(":")[3])

    for s in spec["services"]:
        si = s["iid"]
        out[f"service:{si:03d}"] = label(s)
        for p in s.get("properties", []):
            pi = p["iid"]
            out[f"service:{si:03d}:property:{pi:03d}"] = arguments.get((si, pi)) or label(p)
            for i, v in enumerate(p.get("value-list", [])):
                out[f"service:{si:03d}:property:{pi:03d}:valuelist:{i:03d}"] = v["description"]
        for e in s.get("events", []):
            out[f"service:{si:03d}:event:{e['iid']:03d}"] = label(e)
        for a in s.get("actions", []):
            out[f"service:{si:03d}:action:{a['iid']:03d}"] = label(a)
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("urn", help="the device's spec URN, as in .storage/xiaomi_home/miot_specs")
    parser.add_argument("--install", action="store_true", help="write it into the Home Assistant pod")
    args = parser.parse_args()

    with urllib.request.urlopen(SPEC_URL + urllib.parse.quote(args.urn, safe=":"), timeout=30) as r:
        spec = json.load(r)
    arguments = ARGUMENTS.get(":".join(args.urn.split(":")[:6]), {})
    data = json.dumps({"en": names(spec, arguments)}).encode()
    # The integration's storage format: the JSON followed by its SHA-256.
    blob = data + hashlib.sha256(data).digest()

    if not args.install:
        sys.stdout.buffer.write(blob)
        return
    path = f"{STORAGE}/miot_specs_multi_lang/{args.urn}.dict"
    # The parsed spec is cached per language; drop it so the names apply.
    script = (f"mkdir -p '{STORAGE}/miot_specs_multi_lang' && cat > '{path}'"
              f" && rm -f '{STORAGE}/miot_specs/{args.urn}_en.dict'")
    subprocess.run(["kubectl", "-n", NAMESPACE, "exec", "-i", TARGET, "-c", "home-assistant", "--",
                    "sh", "-c", script], input=blob, check=True)
    print(f"wrote {path}; reload the Xiaomi Home entry")


if __name__ == "__main__":
    main()
