"""Generates sample_data.csv with realistic small-satellite telemetry."""
import numpy as np
import pandas as pd
from datetime import datetime, timedelta

rng = np.random.default_rng(42)
n = 600  # 5-minute intervals ≈ 50 hours
orbit_period = 18  # samples per ~90-min LEO orbit

t = np.arange(n)
timestamps = [datetime(2024, 3, 1) + timedelta(minutes=5 * i) for i in range(n)]

# Sunlit fraction of orbit drives solar power and temperature
sun_fraction = np.clip(np.sin(2 * np.pi * t / orbit_period), 0, 1)
eclipse = sun_fraction < 0.05

# Battery voltage: charges in sun, depletes in eclipse, slow drift
batt_base = 4.10
batt_drift = (
    0.03 * np.sin(2 * np.pi * t / orbit_period + 0.3)
    - 0.00008 * t  # slow long-term drain trend
)
battery_voltage = batt_base + batt_drift + rng.normal(0, 0.008, n)

# Solar panel power (W): ~28 W peak in sun
solar_power = 28.0 * sun_fraction + rng.normal(0, 0.4, n)
solar_power = np.clip(solar_power, 0, None)

# Temperature internal (°C): gentle orbit-linked variation
temp_internal = 22.0 + 4.0 * sun_fraction + rng.normal(0, 0.5, n)

# Temperature external (°C): swings hard with eclipse
temp_external = (
    15.0
    + 35.0 * sun_fraction
    - 25.0 * eclipse.astype(float)
    + rng.normal(0, 1.5, n)
)

# Signal strength dBm: periodic ground-station passes every ~3 orbits
pass_phase = np.sin(2 * np.pi * t / (orbit_period * 3))
signal_strength = -75.0 + 15.0 * np.clip(pass_phase, 0, 1) + rng.normal(0, 1.0, n)

# Attitude error (degrees): should stay near 0
attitude_error = np.abs(rng.normal(0, 0.08, n))

# Battery discharge current (mA)
discharge_current = 320.0 + 40.0 * eclipse.astype(float) + rng.normal(0, 8, n)

df = pd.DataFrame({
    "timestamp": timestamps,
    "battery_voltage": battery_voltage.round(4),
    "battery_current_ma": discharge_current.round(2),
    "solar_panel_power_w": solar_power.round(3),
    "temperature_internal_c": temp_internal.round(3),
    "temperature_external_c": temp_external.round(3),
    "signal_strength_dbm": signal_strength.round(2),
    "attitude_error_deg": attitude_error.round(4),
})

# ── Inject anomalies into the last 30 % ───────────────────────────────────────
anomaly_start = int(n * 0.70)

# A1 ~sample 430: battery voltage sudden drop (cell degradation event)
a1 = anomaly_start + 10
df.loc[a1 : a1 + 4, "battery_voltage"] -= rng.uniform(0.18, 0.25, 5)

# A2 ~sample 460: thermal runaway spike on internal temp
a2 = anomaly_start + 40
df.loc[a2 : a2 + 2, "temperature_internal_c"] += rng.uniform(14, 18, 3)

# A3 ~sample 490: solar panel partial failure (power drop + voltage wobble)
a3 = anomaly_start + 70
df.loc[a3 : a3 + 6, "solar_panel_power_w"] *= rng.uniform(0.35, 0.50, 7)
df.loc[a3 : a3 + 6, "battery_voltage"] -= 0.10

# A4 ~sample 520: attitude control anomaly
a4 = anomaly_start + 100
df.loc[a4 : a4 + 3, "attitude_error_deg"] += rng.uniform(2.5, 4.0, 4)

# A5 ~sample 550: signal loss event (transmitter issue)
a5 = anomaly_start + 130
df.loc[a5 : a5 + 5, "signal_strength_dbm"] -= rng.uniform(18, 24, 6)

df["timestamp"] = df["timestamp"].dt.strftime("%Y-%m-%d %H:%M:%S")
df.to_csv("sample_data.csv", index=False)
print(f"Generated sample_data.csv with {len(df)} rows and {len(df.columns)} columns.")
print(f"Anomalies injected at rows: {a1}, {a2}, {a3}, {a4}, {a5}")
