#!/usr/bin/env python3
"""List the Bedrock models / inference profiles this AWS sandbox can call.

Run after putting the Workshop Studio credentials in proxy/.env:
    python3 proxy/list_models.py
Pick an ID (prefer an inference profile like us.anthropic.claude-...) and set BEDROCK_MODEL_ID.
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server  # noqa: E402  (loads proxy/.env)

try:
    import boto3
except ImportError:
    sys.exit("boto3 missing: pip install -r proxy/requirements.txt")

region = server.REGION
bedrock = boto3.client("bedrock", region_name=region)
print(f"region={region}\n--- inference profiles (use these IDs when listed) ---")
try:
    for p in bedrock.list_inference_profiles().get("inferenceProfileSummaries", []):
        print(f"{p['inferenceProfileId']:<60} {p.get('status','')}")
except Exception as exc:  # noqa: BLE001
    print(f"(cannot list inference profiles: {exc})")
print("--- on-demand text models ---")
for m in bedrock.list_foundation_models(byOutputModality="TEXT").get("modelSummaries", []):
    if "ON_DEMAND" in m.get("inferenceTypesSupported", []):
        print(f"{m['modelId']:<60} {m.get('providerName','')}")
