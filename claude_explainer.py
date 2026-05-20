import anthropic


class ClaudeExplainer:
    def __init__(self):
        self.client = anthropic.Anthropic()

    def explain(self, anomaly: dict, train_stats: dict, selected_columns: list) -> str:
        lines = []
        deviations = []
        for col in selected_columns:
            if col not in train_stats or anomaly["values"].get(col) is None:
                continue
            stats = train_stats[col]
            val = anomaly["values"][col]
            mean = stats["mean"]
            std = stats["std"]
            if std < 1e-10:
                continue
            z = (val - mean) / std
            pct = ((val - mean) / abs(mean) * 100) if abs(mean) > 1e-10 else 0
            normal_range = f"{stats['p5']:.3g} – {stats['p95']:.3g}"
            direction = "above" if val > mean else "below"
            lines.append(
                f"  • {col}: reading {val:.4g}  |  normal range {normal_range}  |  "
                f"{abs(pct):.1f}% {direction} average"
            )
            deviations.append((col, z, pct, val, mean))

        deviations.sort(key=lambda x: abs(x[1]), reverse=True)
        top_sensor, top_z, top_pct, top_val, top_mean = deviations[0] if deviations else (
            anomaly["most_deviant_sensor"], 0, 0, 0, 0
        )

        sensor_block = "\n".join(lines) if lines else "  (no numeric data)"

        prompt = f"""You are a satellite operations advisor. An automated anomaly detector flagged a reading on a small satellite. Your job is to explain this to the on-call engineer in plain English — someone who knows satellites well but is NOT a data scientist. No statistical terms, no jargon.

ANOMALY DETAILS
  Timestamp: {anomaly['timestamp']}
  Severity:  {anomaly['severity'].upper()}
  Most deviant sensor: {anomaly['most_deviant_sensor']}

SENSOR READINGS vs. NORMAL BASELINE
{sensor_block}

Write your response in exactly this structure (use the bold headers as shown):

**What's wrong**
One or two sentences describing what the data actually shows, in concrete physical terms. Example: "The battery voltage dropped 18% faster than it normally does during eclipse — it fell to 3.84 V when it should still be around 4.07 V at this point in the orbit."

**Why this might be happening**
Two or three bullet points. Each is a plain-English possible cause. Start with the most likely. No formulas, no Greek letters.

**What to do next**
Two or three numbered action items. Be specific and practical. Assume the engineer has access to a ground station pass within the next few hours.

**Is this likely a false alarm?**
One sentence on confidence level. One sentence on what would indicate it IS a false alarm (e.g., "If the next pass shows nominal values, this was likely a transient sensor glitch").

Keep the entire response under 280 words. Be direct — this person may be reading this at 2 a.m."""

        message = self.client.messages.create(
            model="claude-sonnet-4-6",
            max_tokens=600,
            messages=[{"role": "user", "content": prompt}],
        )
        return message.content[0].text
