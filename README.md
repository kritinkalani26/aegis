# Aegis — Satellite Telemetry Anomaly Detection

A web app for detecting anomalies in satellite telemetry data, built for small satellite operators who are not data scientists. Upload a CSV of sensor readings, get a clean dashboard of flagged anomalies, and click any flag for a plain-English explanation of what went wrong and what to do next.

![Python](https://img.shields.io/badge/Python-3.10%2B-blue) ![Flask](https://img.shields.io/badge/Flask-3.0-lightgrey) ![scikit-learn](https://img.shields.io/badge/scikit--learn-1.3-orange)

---

## Features

- **Automatic anomaly detection** — trains an Isolation Forest on the first 70% of your data as a normal baseline, then flags unusual readings in the remaining 30%
- **Per-sensor timeline charts** — normal readings in blue, anomalies highlighted in red
- **Severity scoring** — each anomaly is rated low / medium / high
- **Plain-English explanations** — click "Why flagged?" on any anomaly for a Claude-powered explanation: what's wrong, why it might be happening, what to do next, and whether it could be a false alarm
- **False alarm toggle** — mark anomalies you know are expected
- **Live feed** — connect to SatNOGS (free, no key needed) or any CSV/JSON URL to monitor in real time
- **Demo simulation** — stream the built-in sample dataset in real time to try everything without uploading anything
- **Configurable alerts** — browser notifications and in-app toasts for any combination of severity levels

---

## Quick start

### 1. Clone and install

```bash
git clone https://github.com/your-username/aegis-telemetry.git
cd aegis-telemetry
pip install -r requirements.txt
```

### 2. Set your Anthropic API key

The "Why flagged?" explanations use Claude. Get a free key at [console.anthropic.com](https://console.anthropic.com), then set it as an environment variable — **never paste it into any file**.

**Windows:**
```powershell
[System.Environment]::SetEnvironmentVariable("ANTHROPIC_API_KEY", "your-key-here", "User")
```

**macOS / Linux:**
```bash
export ANTHROPIC_API_KEY="your-key-here"
```

The rest of the app (upload, detection, charts) works without the key.

### 3. Run

```bash
python start.py
```

Open [http://127.0.0.1:5000](http://127.0.0.1:5000).

---

## Using the app

**Option A — Upload your own CSV**
Any CSV where columns are sensor readings (battery voltage, temperature, signal strength…) and rows are timestamped readings. The app auto-detects the timestamp column and numeric sensors.

**Option B — Load the built-in demo**
Click "Load Demo Data" for a pre-generated 600-row dataset with realistic LEO satellite telemetry and five injected anomalies.

**Option C — Live feed**
Click "Connect Live Feed" and choose:
- **SatNOGS** — enter a NORAD catalog number (free, no API key). Example: `39444` (FUNcube-1).
- **Custom URL** — point it at any CSV or JSON endpoint.
- **Demo simulation** — streams the sample dataset in real time so you can watch anomalies appear and test the alert system.

---

## How anomaly detection works

Aegis uses [Isolation Forest](https://scikit-learn.org/stable/modules/generated/sklearn.ensemble.IsolationForest.html) from scikit-learn.

The idea: normal readings are dense and surrounded by similar values — they take many random cuts to isolate. Anomalous readings sit in sparse regions and are easy to isolate in just a few cuts. The model measures "how easy was it to isolate this point?" — easy means anomalous.

1. **Train** on the first 70% of your data (learns the normal pattern across all sensors together)
2. **Score** every reading in the remaining 30%
3. **Classify** severity by how anomalous each point is relative to other flagged points

No thresholds to set, no domain knowledge required.

---

## Project structure

```
aegis-telemetry/
├── app.py                  # Flask app and API routes
├── anomaly_detector.py     # Isolation Forest model
├── claude_explainer.py     # Claude API integration
├── generate_sample.py      # Generates sample_data.csv
├── start.py                # Convenience launcher
├── sample_data.csv         # 600-row demo dataset
├── requirements.txt
├── templates/
│   └── index.html
└── static/
    ├── css/style.css
    └── js/app.js
```

---

## Tech stack

| Layer | Library |
|---|---|
| Backend | Flask |
| Anomaly detection | scikit-learn (Isolation Forest) |
| Explanations | Anthropic Claude API |
| Charts | Chart.js |
| Frontend | Vanilla HTML / CSS / JS |

---

## Requirements

- Python 3.10+
- An Anthropic API key (only needed for explanations)
- No database, no Docker, no build step

---

## License

MIT
