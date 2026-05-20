"""Convenience launcher — run `python start.py` to start SatWatch."""
import os
import sys
import subprocess

if not os.path.exists("sample_data.csv"):
    print("Generating sample data...")
    subprocess.run([sys.executable, "generate_sample.py"], check=True)

if not os.environ.get("ANTHROPIC_API_KEY"):
    print("\n⚠  ANTHROPIC_API_KEY is not set.")
    print("   The app will work for detection, but 'Why flagged?' explanations will fail.")
    print("   Set it with:  set ANTHROPIC_API_KEY=sk-ant-...\n")

print("Starting SatWatch on http://127.0.0.1:5000")
print("Press Ctrl+C to stop.\n")

from app import app
app.run(debug=False, port=5000)
