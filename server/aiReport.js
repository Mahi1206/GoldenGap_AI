import { generateStructuredReport } from "../logic.js";

/**
 * Generates an emergency report in English, Hindi, or Gujarati.
 * Uses optional OPENAI_API_KEY when explicitly configured; otherwise falls back
 * to the deterministic non-diagnostic template generator in logic.js.
 */
export async function generateEmergencyReportWithOptionalAi(params) {
  const fallback = generateStructuredReport(params);
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return {
      report: fallback,
      provider: "template-fallback",
      usedAiKey: false
    };
  }

  const langLabel =
    params.language === "hi" || params.language === "hi-IN"
      ? "Hindi"
      : params.language === "gu" || params.language === "gu-IN"
        ? "Gujarati"
        : "English";

  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
        temperature: 0.1,
        max_tokens: 140,
        messages: [
          {
            role: "system",
            content:
              "Format only the user-provided road accident fields into 2 concise sentences. " +
              "NEVER diagnose injuries, invent medical details, or guess unknown counts."
          },
          {
            role: "user",
            content: JSON.stringify({
              language: langLabel,
              location: params.locationText || "coordinates attached",
              reporter: params.reporterName || "Unidentified reporter",
              affectedPersons: params.affectedPersons || "unknown",
              note: params.note || ""
            })
          }
        ]
      })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error("Empty response");
    return { report: text, provider: "openai", usedAiKey: true };
  } catch {
    return {
      report: fallback,
      provider: "template-fallback",
      usedAiKey: false
    };
  }
}
