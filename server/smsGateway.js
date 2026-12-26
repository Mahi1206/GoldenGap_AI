/**
 * Optional SMS Gateway dispatcher for Family Alerts.
 * If FAST2SMS_API_KEY or TWILIO_* env vars are configured, sends an actual SMS
 * to the family member's phone number. Otherwise returns a clear simulated result.
 */
export async function dispatchFamilySms({ toPhone, message }) {
  const cleanPhone = String(toPhone || "").replace(/\D/g, "");
  if (!cleanPhone || cleanPhone.length < 10) {
    return { ok: false, simulated: true, provider: "none", error: "Invalid phone number" };
  }

  // Option 1: Fast2SMS (India) if configured
  const fast2smsKey = process.env.FAST2SMS_API_KEY;
  if (fast2smsKey) {
    try {
      const res = await fetch("https://www.fast2sms.com/dev/bulkV2", {
        method: "POST",
        headers: {
          authorization: fast2smsKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          route: "q",
          message,
          language: "english",
          numbers: cleanPhone.slice(-10)
        })
      });
      const data = await res.json();
      if (!res.ok || data.return === false) throw new Error(data.message || `HTTP ${res.status}`);
      return { ok: true, simulated: false, provider: "fast2sms", to: cleanPhone };
    } catch (err) {
      return { ok: false, simulated: true, provider: "fast2sms-fallback", error: err.message };
    }
  }

  // Option 2: Twilio if configured
  const twSid = process.env.TWILIO_ACCOUNT_SID;
  const twToken = process.env.TWILIO_AUTH_TOKEN;
  const twFrom = process.env.TWILIO_FROM_NUMBER;
  if (twSid && twToken && twFrom) {
    try {
      const toE164 = cleanPhone.startsWith("+") ? cleanPhone : `+91${cleanPhone.slice(-10)}`;
      const auth = Buffer.from(`${twSid}:${twToken}`).toString("base64");
      const form = new URLSearchParams({ To: toE164, From: twFrom, Body: message });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twSid}/Messages.json`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: form.toString()
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { ok: true, simulated: false, provider: "twilio", to: toE164 };
    } catch (err) {
      return { ok: false, simulated: true, provider: "twilio-fallback", error: err.message };
    }
  }

  // Default Hackathon Demo Mode: simulated only
  return {
    ok: true,
    simulated: true,
    provider: "demo-simulator",
    to: cleanPhone
  };
}
