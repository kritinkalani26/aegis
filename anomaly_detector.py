import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler


class AnomalyDetector:
    def detect(self, df: pd.DataFrame, selected_columns: list, timestamp_col: str | None):
        train_end = int(len(df) * 0.70)
        train_df = df.iloc[:train_end].copy()
        test_df = df.iloc[train_end:].copy()

        scaler = StandardScaler()
        train_features = scaler.fit_transform(train_df[selected_columns].fillna(0))
        test_features = scaler.transform(test_df[selected_columns].fillna(0))

        model = IsolationForest(contamination=0.06, n_estimators=200, random_state=42)
        model.fit(train_features)

        test_scores = model.score_samples(test_features)  # more negative = more anomalous
        test_preds = model.predict(test_features)          # -1 = anomaly, 1 = normal

        train_stats = {}
        for col in selected_columns:
            vals = train_df[col].dropna()
            train_stats[col] = {
                "mean": float(vals.mean()),
                "std": float(vals.std()),
                "min": float(vals.min()),
                "max": float(vals.max()),
                "p5": float(vals.quantile(0.05)),
                "p95": float(vals.quantile(0.95)),
            }

        # Build per-sensor timeline (full dataset)
        sensor_data = {}
        for col in selected_columns:
            all_ts = []
            all_vals = []
            all_is_anomaly = []
            # Training portion — no anomalies
            for i, row in train_df.iterrows():
                ts = str(row[timestamp_col]) if timestamp_col and timestamp_col in row else str(i)
                all_ts.append(ts)
                all_vals.append(float(row[col]) if pd.notna(row[col]) else None)
                all_is_anomaly.append(False)
            # Test portion
            for idx, (i, row) in enumerate(test_df.iterrows()):
                ts = str(row[timestamp_col]) if timestamp_col and timestamp_col in row else str(i)
                all_ts.append(ts)
                all_vals.append(float(row[col]) if pd.notna(row[col]) else None)
                all_is_anomaly.append(bool(test_preds[idx] == -1))

            sensor_data[col] = {
                "timestamps": all_ts,
                "values": all_vals,
                "is_anomaly": all_is_anomaly,
                "train_boundary_index": train_end,
                **train_stats[col],
            }

        # Build anomaly list
        score_min = float(test_scores.min())
        score_max = float(test_scores.max())
        score_range = score_max - score_min + 1e-10

        anomalies = []
        for idx, (i, row) in enumerate(test_df.iterrows()):
            if test_preds[idx] != -1:
                continue

            score = float(test_scores[idx])
            norm = (score - score_min) / score_range  # 0 = worst, 1 = best among anomalies

            if norm < 0.30:
                severity = "high"
            elif norm < 0.65:
                severity = "medium"
            else:
                severity = "low"

            ts = str(row[timestamp_col]) if timestamp_col and timestamp_col in row else str(i)
            row_vals = {col: float(row[col]) if pd.notna(row[col]) else None for col in selected_columns}

            # Most deviant sensor by z-score
            z_scores = {}
            for col in selected_columns:
                if train_stats[col]["std"] > 0 and row_vals[col] is not None:
                    z_scores[col] = abs((row_vals[col] - train_stats[col]["mean"]) / train_stats[col]["std"])
            most_deviant = max(z_scores, key=z_scores.get) if z_scores else selected_columns[0]

            anomalies.append({
                "id": f"anomaly_{len(anomalies)}",
                "timestamp": ts,
                "row_index": int(i),
                "severity": severity,
                "score": score,
                "values": row_vals,
                "z_scores": {k: round(v, 2) for k, v in z_scores.items()},
                "most_deviant_sensor": most_deviant,
                "is_false_alarm": False,
                "explanation": None,
            })

        # Sort anomalies: high → medium → low, then by timestamp
        severity_order = {"high": 0, "medium": 1, "low": 2}
        anomalies.sort(key=lambda a: (severity_order[a["severity"]], a["timestamp"]))

        return {
            "sensor_data": sensor_data,
            "anomalies": anomalies,
            "train_size": train_end,
            "test_size": len(test_df),
            "total_size": len(df),
            "anomaly_count": len(anomalies),
            "selected_columns": selected_columns,
            "train_stats": train_stats,
        }
