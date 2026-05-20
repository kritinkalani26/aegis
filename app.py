import os
import json
from io import StringIO
import numpy as np
import pandas as pd
import requests as http
from flask import Flask, request, jsonify, render_template

from anomaly_detector import AnomalyDetector
from claude_explainer import ClaudeExplainer

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 50 * 1024 * 1024  # 50 MB

detector = AnomalyDetector()
explainer = ClaudeExplainer()

SAMPLE_PATH = os.path.join(os.path.dirname(__file__), "sample_data.csv")


# ── Helpers ──────────────────────────────────────────────────────────────────

def _sniff_columns(df: pd.DataFrame):
    timestamp_col = None
    for col in df.columns:
        low = col.lower()
        if any(k in low for k in ("time", "date", "ts", "epoch", "utc")):
            timestamp_col = col
            break
    numeric_cols = df.select_dtypes(include=["number"]).columns.tolist()
    return timestamp_col, numeric_cols


class _SafeEncoder(json.JSONEncoder):
    def default(self, obj):
        if isinstance(obj, (np.integer,)):
            return int(obj)
        if isinstance(obj, (np.floating,)):
            return None if np.isnan(obj) else float(obj)
        if isinstance(obj, np.ndarray):
            return obj.tolist()
        return super().default(obj)


def _flatten_dict(obj, prefix=""):
    """Recursively flatten a nested dict, keeping only numeric leaf values."""
    result = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            sub = _flatten_dict(v, f"{prefix}{k}_" if prefix else f"{k}_")
            result.update(sub)
    elif isinstance(obj, (int, float)) and not isinstance(obj, bool):
        result[prefix.rstrip("_")] = obj
    return result


def _df_to_response(df: pd.DataFrame):
    timestamp_col, numeric_cols = _sniff_columns(df)
    preview = df.head(5).where(pd.notna(df.head(5)), None).to_dict(orient="records")
    return app.response_class(
        response=json.dumps(
            {
                "columns": df.columns.tolist(),
                "numeric_columns": numeric_cols,
                "timestamp_col": timestamp_col,
                "preview": preview,
                "total_rows": len(df),
                "data": df.where(pd.notna(df), None).to_dict(orient="records"),
            },
            cls=_SafeEncoder,
        ),
        mimetype="application/json",
    )


# ── Routes ───────────────────────────────────────────────────────────────────

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/upload", methods=["POST"])
def upload():
    if "file" not in request.files:
        return jsonify({"error": "No file part"}), 400
    f = request.files["file"]
    if f.filename == "":
        return jsonify({"error": "No file selected"}), 400
    try:
        df = pd.read_csv(f)
    except Exception as e:
        return jsonify({"error": f"Could not parse CSV: {e}"}), 400
    return _df_to_response(df)


@app.route("/api/demo", methods=["GET"])
def demo():
    if not os.path.exists(SAMPLE_PATH):
        return jsonify({"error": "sample_data.csv not found — run generate_sample.py first"}), 404
    df = pd.read_csv(SAMPLE_PATH)
    return _df_to_response(df)


@app.route("/api/live/fetch")
def live_fetch():
    source = request.args.get("source", "url")
    try:
        if source == "satnogs":
            norad_id = request.args.get("norad_id", "").strip()
            if not norad_id:
                return jsonify({"error": "norad_id is required"}), 400
            url = (
                f"https://db.satnogs.org/api/telemetry/"
                f"?format=json&norad_cat_id={norad_id}&limit=500"
            )
            resp = http.get(url, timeout=15, headers={"Accept": "application/json"})
            resp.raise_for_status()
            frames = resp.json()

            rows = []
            for frame in frames:
                decoded = frame.get("decoded")
                if not decoded or not isinstance(decoded, dict):
                    continue
                row = _flatten_dict(decoded)
                if not row:
                    continue
                row["timestamp"] = frame.get("timestamp", "")
                rows.append(row)

            if not rows:
                return jsonify({
                    "error": (
                        "No decoded telemetry found for this NORAD ID. "
                        "The satellite may lack a decoder in SatNOGS, or has no recent observations. "
                        "Try NORAD IDs: 39444 (FUNcube-1), 46489 (MEZNSAT), or 40908 (LilacSat-2)."
                    )
                }), 404

            df = pd.DataFrame(rows)

        elif source == "url":
            url = request.args.get("url", "").strip()
            fmt = request.args.get("format", "csv")
            api_key = request.args.get("api_key", "").strip()

            if not url:
                return jsonify({"error": "url is required"}), 400

            headers = {}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"

            resp = http.get(url, timeout=15, headers=headers)
            resp.raise_for_status()

            if fmt == "json":
                data = resp.json()
                if isinstance(data, list):
                    df = pd.DataFrame(data)
                elif isinstance(data, dict):
                    # Try common wrapper keys
                    for key in ("data", "results", "records", "items"):
                        if key in data and isinstance(data[key], list):
                            df = pd.DataFrame(data[key])
                            break
                    else:
                        return jsonify({"error": "JSON must be an array or {data: [...]}"}), 400
                else:
                    return jsonify({"error": "Unexpected JSON format"}), 400
            else:
                df = pd.read_csv(StringIO(resp.text))
        else:
            return jsonify({"error": "Invalid source"}), 400

        return _df_to_response(df)

    except http.exceptions.Timeout:
        return jsonify({"error": "Request timed out. Check the URL and try again."}), 504
    except http.exceptions.HTTPError as e:
        return jsonify({"error": f"HTTP {e.response.status_code}: {e.response.reason}"}), 502
    except http.exceptions.RequestException as e:
        return jsonify({"error": f"Failed to fetch: {e}"}), 502
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/analyze", methods=["POST"])
def analyze():
    body = request.get_json(force=True)
    raw_data = body.get("data", [])
    selected_columns = body.get("selected_columns", [])
    timestamp_col = body.get("timestamp_col")

    if not raw_data or not selected_columns:
        return jsonify({"error": "Missing data or selected_columns"}), 400

    df = pd.DataFrame(raw_data)
    for col in selected_columns:
        df[col] = pd.to_numeric(df[col], errors="coerce")

    try:
        results = detector.detect(df, selected_columns, timestamp_col)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

    return app.response_class(
        response=json.dumps(results, cls=_SafeEncoder),
        mimetype="application/json",
    )


@app.route("/api/explain", methods=["POST"])
def explain():
    body = request.get_json(force=True)
    anomaly = body.get("anomaly")
    train_stats = body.get("train_stats")
    selected_columns = body.get("selected_columns", [])

    if not anomaly or not train_stats:
        return jsonify({"error": "Missing anomaly or train_stats"}), 400

    try:
        text = explainer.explain(anomaly, train_stats, selected_columns)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

    return jsonify({"explanation": text})


@app.route("/api/false-alarm", methods=["POST"])
def false_alarm():
    body = request.get_json(force=True)
    return jsonify({
        "ok": True,
        "anomaly_id": body.get("anomaly_id"),
        "is_false_alarm": body.get("is_false_alarm"),
    })


if __name__ == "__main__":
    app.run(debug=True, port=5000)
