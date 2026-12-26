import { maskPhone } from "../logic.js";

const REQUEST_TIMEOUT_MS = 8000;

function normalizePhone(toPhone) {
  const raw = String(toPhone || "").trim();
  const digits = raw.replace(/\D/g, "");
  if (!digits || digits.length < 10 || digits.length > 15) {
    return { valid: false, digits, e164: null, local10: null, maskedTo: digits ? maskPhone(digits) : "****" };
  }
  const local10 = digits.slice(-10);
  if (/^(\d)\1{9}$/.test(local10)) {
    return { valid: false, digits, e164: null, local10, maskedTo: maskPhone(digits) };
  }
  const e164 = raw.startsWith("+")
    ? `+${digits}`
    : digits.length === 10
      ? `+91${digits}`
      : `+${digits}`;
  return { valid: true, digits, e164, local10, maskedTo: maskPhone(digits) };
}

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function twilioSayLang(language) {
  if (language === "hi" || language === "hi-IN") return "hi-IN";
  if (language === "gu" || language === "gu-IN") return "gu-IN";
  return "en-IN";
}

/**
 * Optional SMS Gateway dispatcher for Family Alerts.
 * - Uses Fast2SMS DLT route (`route: "dlt"`) when Sender ID & Message ID are configured.
 * - Allows non-DLT Quick SMS (`route: "q"`) ONLY when FAST2SMS_ALLOW_NON_DLT_SANDBOX=true.
 * - Uses Twilio SMS when TWILIO_* env vars are configured.
 * - Never returns raw phone numbers in responses (only `maskedTo`).
 * - Never marks invalid numbers or real gateway failures as `simulated: true`.
 */
export async function dispatchFamilySms({ toPhone, message, language = "en", incidentId = "", mapUrl = "" }) {
  const phone = normalizePhone(toPhone);
  if (!phone.valid) {
    return {
      ok: false,
      simulated: false,
      provider: "none",
      error: "Invalid phone number",
      maskedTo: phone.maskedTo
    };
  }

  // Option 1: Fast2SMS (India)
  const fast2smsKey = process.env.FAST2SMS_API_KEY;
  if (fast2smsKey) {
    const senderId = String(process.env.FAST2SMS_DLT_SENDER_ID || "").trim();
    const messageId = String(process.env.FAST2SMS_DLT_MESSAGE_ID || "").trim();
    const allowNonDlt = process.env.FAST2SMS_ALLOW_NON_DLT_SANDBOX === "true";

    let body;
    let dltCompliant = false;
    if (senderId && messageId) {
      dltCompliant = true;
      const vars = [
        String(incidentId || "GoldenGap"),
        String(message || "").replace(/\|/g, " ").slice(0, 120),
        String(mapUrl || "")
      ].filter(Boolean).join("|");
      body = {
        route: "dlt",
        sender_id: senderId,
        message: messageId,
        variables_values: vars,
        numbers: phone.local10
      };
    } else if (allowNonDlt) {
      body = {
        route: "q",
        message: String(message || ""),
        language: language === "hi" || language === "hi-IN" || language === "gu" || language === "gu-IN"
          ? "unicode"
          : "english",
        numbers: phone.local10
      };
    } else {
      return {
        ok: false,
        simulated: false,
        provider: "fast2sms-config",
        dltCompliant: false,
        error: "DLT Sender ID and Message ID required for Fast2SMS (set FAST2SMS_DLT_SENDER_ID and FAST2SMS_DLT_MESSAGE_ID, or FAST2SMS_ALLOW_NON_DLT_SANDBOX=true for non-DLT sandbox testing)",
        maskedTo: phone.maskedTo
      };
    }

    try {
      const res = await fetch("https://www.fast2sms.com/dev/bulkV2", {
        method: "POST",
        headers: {
          authorization: fast2smsKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.return === false) {
        const msg = Array.isArray(data.message) ? data.message.join("; ") : (data.message || `HTTP ${res.status}`);
        throw new Error(msg);
      }
      return {
        ok: true,
        simulated: false,
        provider: "fast2sms",
        dltCompliant,
        maskedTo: phone.maskedTo
      };
    } catch (err) {
      return {
        ok: false,
        simulated: false,
        provider: "fast2sms",
        dltCompliant,
        error: err?.name === "TimeoutError" ? "Fast2SMS request timed out" : (err?.message || "Fast2SMS gateway error"),
        maskedTo: phone.maskedTo
      };
    }
  }

  // Option 2: Twilio SMS
  const twSid = process.env.TWILIO_ACCOUNT_SID;
  const twToken = process.env.TWILIO_AUTH_TOKEN;
  const twFrom = process.env.TWILIO_FROM_NUMBER;
  if (twSid && twToken && twFrom) {
    try {
      const auth = Buffer.from(`${twSid}:${twToken}`).toString("base64");
      const form = new URLSearchParams({ To: phone.e164, From: twFrom, Body: String(message || "") });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twSid}/Messages.json`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: form.toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return {
        ok: true,
        simulated: false,
        provider: "twilio",
        maskedTo: phone.maskedTo
      };
    } catch (err) {
      return {
        ok: false,
        simulated: false,
        provider: "twilio",
        error: err?.name === "TimeoutError" ? "Twilio SMS request timed out" : (err?.message || "Twilio SMS error"),
        maskedTo: phone.maskedTo
      };
    }
  }

  // Default Hackathon Demo Mode: honestly simulated
  return {
    ok: true,
    simulated: true,
    provider: "demo-simulator",
    maskedTo: phone.maskedTo
  };
}

/**
 * Optional outbound multilingual voice fallback (EN / HI / GU) via Twilio Voice.
 * When TWILIO_VOICE_ENABLED !== "true" or Twilio creds are absent, returns an honest
 * simulated fallback result without claiming an actual phone call was placed.
 */
export async function dispatchFamilyVoiceFallback({ toPhone, message, language = "en" }) {
  const phone = normalizePhone(toPhone);
  const lang = twilioSayLang(language);
  const twVoiceEnabled = process.env.TWILIO_VOICE_ENABLED === "true";
  const twSid = process.env.TWILIO_ACCOUNT_SID;
  const twToken = process.env.TWILIO_AUTH_TOKEN;
  const twFrom = process.env.TWILIO_FROM_NUMBER;

  if (twVoiceEnabled && twSid && twToken && twFrom) {
    if (!phone.valid) {
      return {
        ok: false,
        simulated: false,
        provider: "twilio-voice",
        voiceStatus: "VOICE_FAILED",
        language: lang,
        error: "Invalid phone number",
        maskedTo: phone.maskedTo
      };
    }
    try {
      const safeText = escapeXml(String(message || "Emergency road accident alert. Please check GoldenGap.").slice(0, 600));
      const twiml = `<Response><Say language="${lang}">${safeText}</Say></Response>`;
      const auth = Buffer.from(`${twSid}:${twToken}`).toString("base64");
      const form = new URLSearchParams({ To: phone.e164, From: twFrom, Twiml: twiml });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twSid}/Calls.json`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: form.toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return {
        ok: true,
        simulated: false,
        provider: "twilio-voice",
        voiceStatus: "VOICE_SENT_TWILIO",
        language: lang,
        maskedTo: phone.maskedTo
      };
    } catch (err) {
      return {
        ok: false,
        simulated: false,
        provider: "twilio-voice",
        voiceStatus: "VOICE_FAILED",
        language: lang,
        error: err?.name === "TimeoutError" ? "Twilio voice request timed out" : (err?.message || "Twilio voice error"),
        maskedTo: phone.maskedTo
      };
    }
  }

  return {
    ok: true,
    simulated: true,
    provider: "voice-simulator",
    voiceStatus: "SIMULATED_TRIGGERED_FALLBACK",
    language: lang,
    maskedTo: phone.maskedTo
  };
}
