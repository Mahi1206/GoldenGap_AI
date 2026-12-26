import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  Alert,
  Linking,
  SafeAreaView,
  Platform
} from "react-native";
import { StatusBar } from "expo-status-bar";
import Constants from "expo-constants";
import * as Location from "expo-location";
import * as Speech from "expo-speech";
import * as SMS from "expo-sms";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Svg, { Rect, Path, Circle, Text as SvgText, G } from "react-native-svg";
import {
  CORRIDOR_CENTER,
  SAMPLE_FICTIONAL_PROFILE,
  analyzeIncident
} from "../logic.js";

const BLOOD_GROUPS = ["B+", "O+", "A+", "AB+", "O-", "Unknown"];
const RELATIONSHIPS = ["Father", "Mother", "Spouse", "Sister", "Brother", "Friend"];

function detectDefaultApiUrl() {
  const hostUri =
    Constants.expoConfig?.hostUri ||
    Constants.manifest2?.extra?.expoGo?.debuggerHost ||
    Constants.manifest?.debuggerHost ||
    "";
  const host = hostUri.split(":")[0];
  if (host) return `http://${host}:3000`;
  if (Platform.OS === "android") return "http://10.0.2.2:3000";
  return "http://localhost:3000";
}

function MobileRouteMap({ incident, ambProgress }) {
  const activeH = incident?.hospitals?.[incident.activeHospitalIndex];
  const progress = Math.max(0.05, Math.min(1, ambProgress || (incident?.ambulance?.assigned ? 0.45 : 0)));
  const hx = 272;
  const hy = 46;
  const ax = 54;
  const ay = 114;
  const mx = hx + (ax - hx) * progress;
  const my = hy + (ay - hy) * progress;

  return (
    <View style={styles.mapBox}>
      <Svg width="100%" height="150" viewBox="0 0 330 150">
        <Rect x="0" y="0" width="330" height="150" rx="10" fill="#eef4f9" />
        <Path d="M0 35 L330 35 M0 95 L330 95 M75 0 L75 150 M180 0 L180 150 M270 0 L270 150" stroke="#e2e8f0" strokeWidth="2" />
        <Path d={`M${ax} ${ay} Q 165 72, ${hx} ${hy}`} stroke="#2563eb" strokeWidth="4" fill="none" strokeLinecap="round" />

        <Circle cx={ax} cy={ay} r="14" fill="rgba(220,38,38,0.18)" />
        <Circle cx={ax} cy={ay} r="9" fill="#dc2626" stroke="#fff" strokeWidth="2" />
        <SvgText x={ax} y={ay + 24} fontSize="10" fontWeight="700" fill="#991b1b" textAnchor="middle">
          Accident ({incident?.witnessCount || 1}x)
        </SvgText>

        <Circle cx={hx} cy={hy} r="11" fill="#1d63dc" stroke="#fff" strokeWidth="2" />
        <SvgText x={hx} y={hy + 4} fontSize="11" fontWeight="800" fill="#fff" textAnchor="middle">H</SvgText>
        <SvgText x={hx - 6} y={hy + 25} fontSize="9.5" fontWeight="700" fill="#0b254d" textAnchor="end">
          {(activeH?.name || "Hospital").replace(" (DEMO DATA)", "").slice(0, 22)}
        </SvgText>

        {incident?.ambulance?.assigned && (
          <G>
            <Circle cx={mx} cy={my} r="12" fill="#fff" stroke="#16a34a" strokeWidth="2" />
            <SvgText x={mx} y={my + 4} fontSize="13" textAnchor="middle">🚑</SvgText>
          </G>
        )}
      </Svg>
    </View>
  );
}

export default function App() {
  const [apiUrl, setApiUrl] = useState(detectDefaultApiUrl);
  const [showServerBar, setShowServerBar] = useState(false);
  const [serverOnline, setServerOnline] = useState(false);

  const [profile, setProfile] = useState(null);
  const [editing, setEditing] = useState(true);
  const [draft, setDraft] = useState({
    name: "",
    blood: "B+",
    fam: "",
    rel: "Father",
    mob: "",
    consent: false
  });

  const [here, setHere] = useState({ lat: CORRIDOR_CENTER.lat, lon: CORRIDOR_CENTER.lon });
  const [gpsReal, setGpsReal] = useState(false);
  const [gpsText, setGpsText] = useState(
    `Near Anand–Nadiad Corridor (${CORRIDOR_CENTER.lat.toFixed(4)}, ${CORRIDOR_CENTER.lon.toFixed(4)})`
  );
  const [manualLandmark, setManualLandmark] = useState("");
  const [who, setWho] = useState("self"); // self | other | others
  const [affectedPersons, setAffectedPersons] = useState("1");
  const [note, setNote] = useState("");
  const [forceNoReplyFirst, setForceNoReplyFirst] = useState(false);
  const [autoSmsCompose, setAutoSmsCompose] = useState(true);

  const [countdown, setCountdown] = useState(null);
  const [incident, setIncident] = useState(null);
  const [ambProgress, setAmbProgress] = useState(0);
  const [slaRemainingSec, setSlaRemainingSec] = useState(0);
  const [activeTab, setActiveTab] = useState("status"); // status | family | hospitals | ambulance | audit
  const [voiceLang, setVoiceLang] = useState("en");
  const [audioStatus, setAudioStatus] = useState("");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [installedVoices, setInstalledVoices] = useState([]);

  const timerRef = useRef(null);

  useEffect(() => {
    Speech.getAvailableVoicesAsync()
      .then(v => setInstalledVoices(Array.isArray(v) ? v : []))
      .catch(() => setInstalledVoices([]));

    AsyncStorage.getItem("gg_profile")
      .then(raw => {
        if (raw) {
          const parsed = JSON.parse(raw);
          setProfile(parsed);
          setDraft({ ...parsed, consent: true });
          setEditing(false);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    const sync = async () => {
      try {
        const res = await fetch(`${apiUrl}/api/incidents/current`);
        if (!res.ok) throw new Error("bad status");
        const data = await res.json();
        if (!active) return;
        setServerOnline(true);
        setIncident(data.incident && data.incident.overallStatus !== "CLOSED" ? data.incident : null);
        setAmbProgress(data.ambProgress || 0);
        setSlaRemainingSec(data.slaRemainingSec || 0);
      } catch {
        if (active) setServerOnline(false);
      }
    };
    sync();
    const id = setInterval(sync, 1200);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [apiUrl]);

  const sendDirectSms = useCallback(async (toPhone, smsBody) => {
    const cleanPhone = String(toPhone || "").replace(/\D/g, "");
    if (!cleanPhone) {
      Alert.alert("No family phone", "Please save an emergency contact phone number.");
      return;
    }
    try {
      const available = await SMS.isAvailableAsync();
      if (available) {
        await SMS.sendSMSAsync([cleanPhone], smsBody);
        return;
      }
    } catch {}
    const sep = Platform.OS === "ios" ? "&" : "?";
    Linking.openURL(`sms:${cleanPhone}${sep}body=${encodeURIComponent(smsBody)}`).catch(() => {
      Alert.alert("SMS Preview (Simulated)", `To: ${cleanPhone}\n\n${smsBody}`);
    });
  }, []);

  const sendSosToServer = useCallback(async () => {
    const activeProfile = profile || SAMPLE_FICTIONAL_PROFILE;
    const reporterRole = who === "other" || who === "others" ? "other" : "self";
    try {
      const res = await fetch(`${apiUrl}/api/incidents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          here,
          gpsReal,
          manualLandmark,
          roadType: "highway",
          who: reporterRole,
          affectedPersons: affectedPersons.trim() || "unknown",
          flags: {},
          note,
          profile: activeProfile,
          forceNoReplyFirst,
          forceSmsFail: false
        })
      });
      const data = await res.json();
      setIncident(data.incident);
      setSlaRemainingSec(data.slaRemainingSec || 0);
      setActiveTab("status");

      if (autoSmsCompose && activeProfile.mob) {
        const inc = data.incident;
        const mapUrl = `https://maps.google.com/?q=${inc.here.lat.toFixed(5)},${inc.here.lon.toFixed(5)}`;
        const smsText = `Road Accident Alert!\nIncident ID: ${inc.id}\n${inc.reports?.en || ""}\nLocation: ${mapUrl}`;
        setTimeout(() => sendDirectSms(activeProfile.mob, smsText), 400);
      }
    } catch {
      Alert.alert(
        "Server unreachable",
        `Could not reach ${apiUrl}. Tap the gear/status pill in the header to check your laptop IP, or dial 112 directly.`
      );
    }
  }, [apiUrl, here, gpsReal, manualLandmark, who, affectedPersons, note, profile, forceNoReplyFirst, autoSmsCompose, sendDirectSms]);

  // 4-second countdown
  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      setCountdown(null);
      sendSosToServer();
      return;
    }
    timerRef.current = setTimeout(() => setCountdown(c => (c !== null ? c - 1 : null)), 1000);
    return () => clearTimeout(timerRef.current);
  }, [countdown, sendSosToServer]);

  async function cancelFalseAlarm() {
    setCountdown(null);
    await fetch(`${apiUrl}/api/incidents/cancelled`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reporterName: profile?.name || "Reporter", who })
    }).catch(() => {});
    Alert.alert("Cancelled", "False alarm recorded in the coordination audit log.");
  }

  async function refreshGps() {
    setGpsText("Checking phone GPS...");
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") throw new Error("denied");
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setHere({ lat: pos.coords.latitude, lon: pos.coords.longitude });
      setGpsReal(true);
      setGpsText(`Live GPS (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`);
    } catch {
      setHere({ lat: CORRIDOR_CENTER.lat, lon: CORRIDOR_CENTER.lon });
      setGpsReal(false);
      setGpsText(`Near Anand–Nadiad Corridor (${CORRIDOR_CENTER.lat.toFixed(4)}, ${CORRIDOR_CENTER.lon.toFixed(4)})`);
    }
  }

  function fillSampleProfile() {
    setDraft({ ...SAMPLE_FICTIONAL_PROFILE, consent: true });
  }

  async function saveProfile() {
    if (!draft.name.trim() || !draft.fam.trim() || !/^\d{10}$/.test(draft.mob.trim()) || !draft.consent) {
      Alert.alert("Missing details", "Enter Full Name, Emergency Contact Name, 10-digit Emergency Contact Number, and consent.");
      return;
    }
    const clean = {
      name: draft.name.trim(),
      blood: draft.blood.trim() || "Unknown",
      fam: draft.fam.trim(),
      rel: draft.rel.trim() || "Family",
      mob: draft.mob.trim(),
      alt: ""
    };
    setProfile(clean);
    setEditing(false);
    await AsyncStorage.setItem("gg_profile", JSON.stringify(clean)).catch(() => {});
    await fetch(`${apiUrl}/api/profiles`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(clean)
    }).catch(() => {});
  }

  function promptSecondWitness() {
    if (!incident) return;
    Alert.alert(
      "Confirm Duplicate Witness Report",
      `Active incident ${incident.id} is nearby. Merge witness report instead of creating a duplicate?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Create Separate",
          onPress: () => {
            fetch(`${apiUrl}/api/incidents/${incident.id}/witness`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ mode: "separate", name: "Second Witness" })
            }).catch(() => {});
          }
        },
        {
          text: "Confirm Merge",
          onPress: () => {
            fetch(`${apiUrl}/api/incidents/${incident.id}/witness`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ mode: "merge", name: "Second Witness" })
            }).catch(() => {});
          }
        }
      ]
    );
  }

  async function closeSos() {
    if (!incident) return;
    Speech.stop();
    setIsSpeaking(false);
    setAudioStatus("");
    await fetch(`${apiUrl}/api/incidents/${incident.id}/close`, { method: "POST" }).catch(() => {});
    setIncident(null);
    setAmbProgress(0);
    setSlaRemainingSec(0);
  }

  function dialNumber(num) {
    Linking.openURL(`tel:${num}`).catch(() => {
      Alert.alert("Official Emergency Dialer", `In a real emergency, dial ${num}.`);
    });
  }

  async function speakFamilyAlert() {
    if (!incident) return;
    if (isSpeaking) {
      await Speech.stop();
      setIsSpeaking(false);
      setAudioStatus("Audio stopped.");
      return;
    }

    const desiredLang = voiceLang === "hi" ? "hi-IN" : voiceLang === "gu" ? "gu-IN" : "en-IN";
    let voices = installedVoices;
    if (!voices.length) {
      try {
        voices = await Speech.getAvailableVoicesAsync();
        setInstalledVoices(voices || []);
      } catch {}
    }

    const hasTargetVoice =
      voices.length === 0 ||
      voices.some(v => (v.language || "").toLowerCase().startsWith(voiceLang));

    const speakText = hasTargetVoice
      ? (incident.reports?.[voiceLang] || incident.reports?.en || "")
      : (incident.reports?.en || "");
    const speakLang = hasTargetVoice ? desiredLang : "en-US";

    setIsSpeaking(true);
    setAudioStatus(
      hasTargetVoice
        ? `🔊 Speaking (${voiceLang.toUpperCase()})...`
        : `🔊 Playing English audio fallback (${voiceLang.toUpperCase()} TTS pack not installed on phone)`
    );

    Speech.stop();
    Speech.speak(speakText, {
      language: speakLang,
      rate: 0.95,
      onDone: () => {
        setIsSpeaking(false);
        setAudioStatus("Audio playback finished.");
      },
      onStopped: () => setIsSpeaking(false),
      onError: () => {
        Speech.speak(incident.reports?.en || "GoldenGap emergency alert sent.", {
          onDone: () => setIsSpeaking(false),
          onError: () => {
            setIsSpeaking(false);
            setAudioStatus("Phone media volume or TTS engine unavailable.");
          }
        });
      }
    });
  }

  const activeH = incident?.hospitals?.[incident.activeHospitalIndex];
  const anyDeliv = incident?.hospitals?.some(h => h.deliveredAtMs);
  const anyAck = incident?.hospitals?.some(h => h.handoffStatus === "ACKNOWLEDGED");
  const anyEsc = incident?.hospitals?.some(h => h.handoffStatus === "TIMED_OUT" || h.handoffStatus === "DECLINED");
  const fmtTime = ms => (ms ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "--:--");

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={styles.logoShield}><Text style={{ fontSize: 18 }}>🛡️</Text></View>
          <View>
            <Text style={styles.title}>GoldenGap <Text style={{ color: "#60a5fa" }}>AI</Text></Text>
            <Text style={styles.subtitle}>One Tap. The Right Care.</Text>
          </View>
        </View>

        <TouchableOpacity
          style={[styles.connPill, incident ? styles.pillSos : serverOnline ? styles.connOk : styles.connErr]}
          onPress={() => setShowServerBar(s => !s)}
        >
          <Text style={styles.connText}>
            {incident ? "★ Active SOS" : serverOnline ? "● Desk Synced" : "⚙️ Server"}
          </Text>
        </TouchableOpacity>
      </View>

      {showServerBar && (
        <View style={styles.serverBar}>
          <Text style={styles.smallLabel}>Node.js Backend URL (Laptop LAN IP):</Text>
          <TextInput style={styles.input} value={apiUrl} onChangeText={setApiUrl} autoCapitalize="none" autoCorrect={false} />
        </View>
      )}

      <View style={styles.simBanner}>
        <Text style={styles.simText}>
          DEMO MODE: Fictional hospitals &amp; simulated dispatch. Supplements 112 / 108.
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        {incident ? (
          <View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
              {[
                { id: "status", label: "Status" },
                { id: "family", label: "Family Alert" },
                { id: "hospitals", label: "Hospitals" },
                { id: "ambulance", label: "Ambulance" },
                { id: "audit", label: "Audit Log" }
              ].map(t => (
                <TouchableOpacity key={t.id} style={[styles.navTab, activeTab === t.id && styles.navTabOn]} onPress={() => setActiveTab(t.id)}>
                  <Text style={[styles.navTabTxt, activeTab === t.id && styles.navTabTxtOn]}>{t.label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            {activeTab === "status" && (
              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>Incident ID: {incident.id}</Text>
                    <Text style={styles.muted}>
                      Location: {incident.manualLandmark || `${incident.here.lat.toFixed(4)}, ${incident.here.lon.toFixed(4)}`}
                    </Text>
                  </View>
                  <View style={[styles.badge, incident.triage.severity === "CRITICAL" ? styles.badgeCrit : styles.badgeUrg]}>
                    <Text style={styles.badgeTxt}>{incident.triage.severity === "CRITICAL" ? "High Priority" : incident.triage.severity}</Text>
                  </View>
                </View>

                <Text style={{ fontWeight: "700", color: "#15803d", fontSize: 13, marginBottom: 6 }}>
                  ✓ Status: {incident.ambulance.assigned ? "Ambulance Assigned" : anyEsc ? "Escalated" : "Hospital Notified"}
                </Text>

                {/* 4-Dot Stepper with Timestamps */}
                <View style={styles.dotStepper}>
                  {[
                    { lbl: "Sent", t: fmtTime(incident.createdAtMs), done: true },
                    { lbl: "Delivered", t: fmtTime(activeH?.deliveredAtMs), done: anyDeliv },
                    { lbl: "Escalated", t: anyEsc ? "Auto" : "Standby", done: anyAck, warn: anyEsc },
                    { lbl: "Assigned", t: fmtTime(incident.ambulance.assignedAtMs), done: incident.ambulance.assigned }
                  ].map((st, idx) => (
                    <View key={idx} style={styles.dotCol}>
                      <View style={[styles.dotCircle, st.done ? styles.dotDone : st.warn ? styles.dotWarn : styles.dotWait]}>
                        <Text style={{ color: st.done || st.warn ? "#fff" : "#475569", fontWeight: "800", fontSize: 11 }}>{st.done ? "✓" : "•"}</Text>
                      </View>
                      <Text style={styles.dotLbl}>{st.lbl}</Text>
                      <Text style={styles.dotTime}>{st.t}</Text>
                    </View>
                  ))}
                </View>

                <MobileRouteMap incident={incident} ambProgress={ambProgress} />

                <TouchableOpacity style={styles.hospBanner} onPress={() => setActiveTab("ambulance")}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.hospBannerTitle}>
                      🚑 {incident.ambulance.assigned ? `${incident.ambulance.unitId} (${incident.ambulance.status})` : "Awaiting Hospital Ack"}
                    </Text>
                    <Text style={styles.muted}>
                      {(activeH?.name || "").replace(" (DEMO DATA)", "")} • ETA: ~{activeH?.etaMin || "—"} min
                    </Text>
                  </View>
                  <Text style={{ fontWeight: "800", color: "#1d63dc", fontSize: 18 }}>›</Text>
                </TouchableOpacity>

                <View style={styles.row}>
                  <TouchableOpacity style={[styles.btn, styles.btnRed, { flex: 1 }]} onPress={() => dialNumber("112")}>
                    <Text style={styles.btnTxt}>📞 Call 112</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.btn, { flex: 1 }]} onPress={() => dialNumber("108")}>
                    <Text style={styles.btnTxt}>🚑 Call 108</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.row}>
                  <TouchableOpacity style={[styles.btn, styles.btnOutline, { flex: 1 }]} onPress={promptSecondWitness}>
                    <Text style={styles.btnOutlineTxt}>Add Second Witness ({incident.witnessCount})</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.btn, styles.btnGrey, { flex: 1 }]} onPress={closeSos}>
                    <Text style={styles.btnTxt}>Close SOS</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {activeTab === "family" && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>👥 Family Alert</Text>
                <Text style={styles.muted}>Keep your family informed</Text>
                <Text style={styles.muted}>
                  To: <Text style={{ fontWeight: "700", color: "#0b254d" }}>{incident.familyAlert.contactName}</Text> ({incident.familyAlert.maskedPhone} • SMS: {incident.profile?.mob}){"\n"}
                  Incident: {incident.id}
                </Text>
                {(() => {
                  const mapUrl = `https://maps.google.com/?q=${incident.here.lat.toFixed(5)},${incident.here.lon.toFixed(5)}`;
                  const txt = incident.reports?.[voiceLang] || incident.reports?.en || "";
                  const smsBody = `Road Accident Alert!\nIncident ID: ${incident.id}\n${txt}\nLocation: ${mapUrl}`;
                  return (
                    <View>
                      <View style={styles.smsBox}>
                        <Text style={styles.smsBodyTxt}>{smsBody}</Text>
                      </View>
                      <View style={styles.chipWrap}>
                        {[
                          { code: "en", label: "English" },
                          { code: "hi", label: "Hindi" },
                          { code: "gu", label: "Gujarati" }
                        ].map(l => (
                          <TouchableOpacity key={l.code} style={[styles.chip, voiceLang === l.code && styles.chipBlueOn, { flex: 1, alignItems: "center" }]} onPress={() => setVoiceLang(l.code)}>
                            <Text style={[styles.chipTxt, voiceLang === l.code && styles.chipBlueTxt]}>{l.label}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                      {audioStatus ? <Text style={styles.audioFeedback}>{audioStatus}</Text> : null}
                      <TouchableOpacity style={styles.btn} onPress={speakFamilyAlert}>
                        <Text style={styles.btnTxt}>{isSpeaking ? "⏹ Stop Voice Alert" : "🔊 Speak Alert"}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={[styles.btn, styles.btnOutline]} onPress={() => sendDirectSms(incident.profile?.mob, smsBody)}>
                        <Text style={styles.btnOutlineTxt}>💬 Open SMS App ({incident.profile?.mob})</Text>
                      </TouchableOpacity>
                      <View style={styles.okBanner}>
                        <Text style={{ color: "#166534", fontWeight: "700", fontSize: 12.5 }}>
                          ✓ {incident.familyAlert.smsStatus.replace(/_/g, " ")}
                        </Text>
                      </View>
                    </View>
                  );
                })()}
              </View>
            )}

            {activeTab === "hospitals" && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>🏥 Hospital Matching (DEMO DATA)</Text>
                <Text style={styles.muted}>Finding the best hospital...</Text>
                {incident.hospitals.map((h, i) => (
                  <View key={h.id} style={[styles.hospRow, i === incident.activeHospitalIndex && styles.hospRowActive]}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: "700", color: "#0b254d" }}>{h.name.replace(" (DEMO DATA)", "")}</Text>
                      <Text style={styles.muted}>ETA: {h.etaMin} min • Trauma Care ✓</Text>
                    </View>
                    <View style={[styles.badge, h.handoffStatus === "ACKNOWLEDGED" ? styles.badgeOk : styles.badgeUrg]}>
                      <Text style={styles.badgeTxt}>{h.handoffStatus}</Text>
                    </View>
                  </View>
                ))}
                <View style={styles.infoBanner}>
                  <Text style={{ color: "#1e3a8a", fontWeight: "600", fontSize: 12 }}>
                    ℹ️ If no response, system will escalate to next suitable hospital.
                  </Text>
                </View>
              </View>
            )}

            {activeTab === "ambulance" && (
              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={[styles.badge, styles.badgeOk]}>
                    <Text style={styles.badgeTxt}>● Ambulance Live</Text>
                  </View>
                  <Text style={{ fontWeight: "700", color: "#0b254d" }}>ETA: {incident.ambulance.etaMin || "—"} min</Text>
                </View>
                <MobileRouteMap incident={incident} ambProgress={ambProgress} />
                <View style={[styles.dotStepper, { marginTop: 12 }]}>
                  {["Requested", "En route", "Arrived", "Completed"].map(st => {
                    const order = ["Requested", "Accepted", "Assigned", "En route", "Arrived", "Completed"];
                    const done = order.indexOf(st) <= order.indexOf(incident.ambulance.status) && (incident.ambulance.assigned || st === "Requested");
                    return (
                      <View key={st} style={styles.dotCol}>
                        <View style={[styles.dotCircle, done ? styles.dotDone : styles.dotWait]}>
                          <Text style={{ color: done ? "#fff" : "#475569", fontWeight: "800", fontSize: 11 }}>{done ? "✓" : "•"}</Text>
                        </View>
                        <Text style={styles.dotLbl}>{st}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}

            {activeTab === "audit" && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Server Audit Timeline</Text>
                {incident.events.map((ev, i) => (
                  <View key={i} style={styles.auditRow}>
                    <Text style={styles.auditStep}>+{((ev.atMs - incident.createdAtMs) / 1000).toFixed(1)}s • {ev.step}</Text>
                    <Text style={styles.muted}>{ev.detail}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : editing ? (
          /* SCREEN 1: USER REGISTRATION */
          <View style={styles.card}>
            <Text style={styles.cardTitle}>👤 User Registration</Text>
            <Text style={styles.muted}>Save your profile for faster emergency response</Text>

            <Text style={styles.fieldLbl}>Full Name *</Text>
            <TextInput style={styles.input} placeholder="Enter full name" value={draft.name} onChangeText={v => setDraft({ ...draft, name: v })} />

            <Text style={styles.fieldLbl}>Blood Group *</Text>
            <View style={styles.chipWrap}>
              {BLOOD_GROUPS.map(bg => (
                <TouchableOpacity key={bg} style={[styles.chip, draft.blood === bg && styles.chipBlueOn]} onPress={() => setDraft({ ...draft, blood: bg })}>
                  <Text style={[styles.chipTxt, draft.blood === bg && styles.chipBlueTxt]}>{bg}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.fieldLbl}>Emergency Contact Name *</Text>
            <TextInput style={styles.input} placeholder="Family member name" value={draft.fam} onChangeText={v => setDraft({ ...draft, fam: v })} />

            <Text style={styles.fieldLbl}>Relationship *</Text>
            <View style={styles.chipWrap}>
              {RELATIONSHIPS.map(r => (
                <TouchableOpacity key={r} style={[styles.chip, draft.rel === r && styles.chipBlueOn]} onPress={() => setDraft({ ...draft, rel: r })}>
                  <Text style={[styles.chipTxt, draft.rel === r && styles.chipBlueTxt]}>{r}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.fieldLbl}>Emergency Contact Number (SMS Target) *</Text>
            <TextInput style={styles.input} placeholder="10-digit family mobile" keyboardType="phone-pad" maxLength={10} value={draft.mob} onChangeText={v => setDraft({ ...draft, mob: v })} />

            <View style={styles.switchRow}>
              <Switch value={Boolean(draft.consent)} onValueChange={v => setDraft({ ...draft, consent: v })} />
              <Text style={[styles.muted, { flex: 1 }]}>
                Allow Emergency Notifications &amp; GPS Sharing during an SOS.
              </Text>
            </View>

            <TouchableOpacity style={styles.btn} onPress={saveProfile}>
              <Text style={styles.btnTxt}>Save Profile</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.btn, styles.btnOutline]} onPress={fillSampleProfile}>
              <Text style={styles.btnOutlineTxt}>Fill Sample Profile (Demo)</Text>
            </TouchableOpacity>
          </View>
        ) : countdown !== null ? (
          /* SCREEN 2: 4-SECOND SOS COUNTDOWN */
          <View style={[styles.card, styles.countdownCard]}>
            <Text style={{ fontSize: 48, textAlign: "center" }}>⚠️</Text>
            <Text style={styles.countdownTxt}>Sending SOS in {countdown}s</Text>
            <Text style={[styles.muted, { textAlign: "center", marginBottom: 14 }]}>Tap below if triggered by mistake.</Text>
            <TouchableOpacity style={[styles.btn, styles.btnGrey]} onPress={cancelFalseAlarm}>
              <Text style={styles.btnTxt}>Cancel False Alarm</Text>
            </TouchableOpacity>
            <View style={[styles.row, { marginTop: 14 }]}>
              <TouchableOpacity style={[styles.btn, styles.btnRed, { flex: 1 }]} onPress={() => dialNumber("112")}><Text style={styles.btnTxt}>📞 Call 112</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.btn, { flex: 1 }]} onPress={() => dialNumber("108")}><Text style={styles.btnTxt}>🚑 Call 108</Text></TouchableOpacity>
            </View>
          </View>
        ) : (
          /* SCREEN 3: INCIDENT DETAILS */
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <View>
                <Text style={styles.cardTitle}>🛡️ Incident Details</Text>
                <Text style={styles.muted}>Help us understand the situation ({profile?.name})</Text>
              </View>
              <TouchableOpacity onPress={() => setEditing(true)}>
                <Text style={{ color: "#1d63dc", fontWeight: "700" }}>Edit</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.typeGrid}>
              {[
                { id: "self", icon: "🚑", label: "Accident\n(Victim)" },
                { id: "other", icon: "👥", label: "Witness\n(Bystander)" },
                { id: "others", icon: "👤", label: "Others" }
              ].map(item => (
                <TouchableOpacity key={item.id} style={[styles.typeCard, who === item.id && styles.typeCardOn]} onPress={() => setWho(item.id)}>
                  <Text style={{ fontSize: 22, marginBottom: 4 }}>{item.icon}</Text>
                  <Text style={[styles.typeCardTxt, who === item.id && { color: "#1d63dc" }]}>{item.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={styles.fieldLbl}>Location</Text>
            <Text style={styles.muted}>📍 {manualLandmark || gpsText}</Text>
            <TouchableOpacity style={styles.btn} onPress={refreshGps}>
              <Text style={styles.btnTxt}>➤ Use Current Location</Text>
            </TouchableOpacity>

            <TextInput style={styles.input} placeholder="Manual landmark (optional)" value={manualLandmark} onChangeText={setManualLandmark} />
            <TextInput style={styles.input} placeholder="Number of people affected (e.g. 1 or unknown)" value={affectedPersons} onChangeText={setAffectedPersons} />
            <TextInput style={[styles.input, { minHeight: 50 }]} multiline placeholder="Additional Details (Optional): vehicle type..." value={note} onChangeText={setNote} />

            <View style={styles.switchRow}>
              <Switch value={autoSmsCompose} onValueChange={setAutoSmsCompose} />
              <Text style={styles.muted}>Open SMS app to {profile?.mob} on SOS</Text>
            </View>
            <View style={styles.switchRow}>
              <Switch value={forceNoReplyFirst} onValueChange={setForceNoReplyFirst} />
              <Text style={styles.muted}>Demo: Hospital #1 timeout (escalate)</Text>
            </View>

            <TouchableOpacity style={[styles.btn, styles.btnRed, { paddingVertical: 15 }]} onPress={() => setCountdown(4)}>
              <Text style={[styles.btnTxt, { fontSize: 16 }]}>➤ Submit Incident (4s SOS)</Text>
            </TouchableOpacity>

            <View style={styles.row}>
              <TouchableOpacity style={[styles.btn, styles.btnRed, { flex: 1 }]} onPress={() => dialNumber("112")}><Text style={styles.btnTxt}>📞 Call 112</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.btn, { flex: 1 }]} onPress={() => dialNumber("108")}><Text style={styles.btnTxt}>🚑 Call 108</Text></TouchableOpacity>
            </View>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#eef2f7" },
  header: {
    backgroundColor: "#0b254d",
    paddingHorizontal: 16,
    paddingTop: Platform.OS === "android" ? 36 : 12,
    paddingBottom: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center"
  },
  logoShield: { width: 34, height: 34, borderRadius: 10, backgroundColor: "rgba(255,255,255,0.16)", alignItems: "center", justifyContent: "center" },
  title: { color: "#fff", fontSize: 19, fontWeight: "800" },
  subtitle: { color: "#cbd5e1", fontSize: 11.5 },
  connPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  connOk: { backgroundColor: "#15803d" },
  connErr: { backgroundColor: "#334155" },
  pillSos: { backgroundColor: "#dc2626" },
  connText: { color: "#fff", fontSize: 11.5, fontWeight: "700" },
  serverBar: { backgroundColor: "#e2e8f0", padding: 10 },
  simBanner: { backgroundColor: "#fef3c7", paddingVertical: 6, paddingHorizontal: 12, borderBottomWidth: 1, borderColor: "#fcd34d" },
  simText: { color: "#78350f", fontSize: 11.5, textAlign: "center", fontWeight: "600" },
  scroll: { padding: 12, paddingBottom: 32 },
  card: { backgroundColor: "#fff", borderRadius: 14, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: "#dce3ed" },
  cardTitle: { fontSize: 16.5, fontWeight: "700", color: "#0b254d", marginBottom: 2 },
  fieldLbl: { fontSize: 12, fontWeight: "700", color: "#0b254d", marginTop: 6, marginBottom: 4 },
  smallLabel: { fontSize: 12, fontWeight: "700", color: "#475569", marginTop: 4, marginBottom: 4 },
  muted: { fontSize: 12.5, color: "#475569", marginBottom: 6 },
  input: { backgroundColor: "#f8fafc", borderWidth: 1, borderColor: "#dce3ed", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, marginBottom: 6 },
  row: { flexDirection: "row", gap: 8, marginVertical: 4 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
  btn: { backgroundColor: "#1d63dc", paddingVertical: 11, paddingHorizontal: 12, borderRadius: 10, alignItems: "center", marginVertical: 4 },
  btnRed: { backgroundColor: "#dc2626" },
  btnOutline: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#dce3ed" },
  btnGrey: { backgroundColor: "#475569" },
  btnTxt: { color: "#fff", fontWeight: "700", fontSize: 14 },
  btnOutlineTxt: { color: "#0b254d", fontWeight: "700", fontSize: 13.5 },
  countdownCard: { backgroundColor: "#fff5f5", borderColor: "#fecaca", alignItems: "center", paddingVertical: 26 },
  countdownTxt: { color: "#dc2626", fontSize: 25, fontWeight: "800", textAlign: "center", marginVertical: 8 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 8, marginVertical: 4 },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginVertical: 4 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: "#dce3ed", backgroundColor: "#f8fafc" },
  chipBlueOn: { backgroundColor: "#1d63dc", borderColor: "#1d63dc" },
  chipTxt: { fontSize: 12, color: "#334155", fontWeight: "600" },
  chipBlueTxt: { color: "#fff" },
  typeGrid: { flexDirection: "row", gap: 8, marginVertical: 8 },
  typeCard: { flex: 1, borderWidth: 1, borderColor: "#dce3ed", backgroundColor: "#f8fafc", borderRadius: 10, paddingVertical: 10, paddingHorizontal: 4, alignItems: "center" },
  typeCardOn: { backgroundColor: "#eff6ff", borderColor: "#1d63dc" },
  typeCardTxt: { fontSize: 11.5, fontWeight: "700", color: "#0b254d", textAlign: "center" },
  navTab: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#dce3ed", borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, marginRight: 6 },
  navTabOn: { backgroundColor: "#0b254d", borderColor: "#0b254d" },
  navTabTxt: { fontSize: 12.5, fontWeight: "700", color: "#334155" },
  navTabTxtOn: { color: "#fff" },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeCrit: { backgroundColor: "#fee2e2" },
  badgeUrg: { backgroundColor: "#fef3c7" },
  badgeOk: { backgroundColor: "#dcfce7" },
  badgeTxt: { fontSize: 11, fontWeight: "700", color: "#0f172a" },
  dotStepper: { flexDirection: "row", justifyContent: "space-between", marginVertical: 10 },
  dotCol: { flex: 1, alignItems: "center" },
  dotCircle: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", marginBottom: 4 },
  dotDone: { backgroundColor: "#16a34a" },
  dotWarn: { backgroundColor: "#d97706" },
  dotWait: { backgroundColor: "#e2e8f0" },
  dotLbl: { fontSize: 11, fontWeight: "700", color: "#0b254d" },
  dotTime: { fontSize: 10, color: "#64748b" },
  hospBanner: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#f8fafc", borderWidth: 1, borderColor: "#dce3ed", borderRadius: 10, padding: 10, marginVertical: 8 },
  hospBannerTitle: { fontSize: 13.5, fontWeight: "700", color: "#0b254d" },
  mapBox: { borderRadius: 10, overflow: "hidden", borderWidth: 1, borderColor: "#dce3ed", marginTop: 4 },
  smsBox: { backgroundColor: "#f1f5f9", borderWidth: 1, borderColor: "#dce3ed", borderRadius: 10, padding: 10, marginVertical: 8 },
  smsBodyTxt: { fontSize: 13, color: "#0f172a", lineHeight: 19 },
  audioFeedback: { fontSize: 12, color: "#1d63dc", fontWeight: "700", marginVertical: 4 },
  hospRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 9, borderBottomWidth: 1, borderColor: "#e2e8f0", gap: 8 },
  hospRowActive: { backgroundColor: "#f0fdf4", paddingHorizontal: 8, borderRadius: 8 },
  infoBanner: { backgroundColor: "#eff6ff", borderWidth: 1, borderColor: "#bfdbfe", borderRadius: 8, padding: 9, marginTop: 8 },
  okBanner: { backgroundColor: "#dcfce7", borderWidth: 1, borderColor: "#86efac", borderRadius: 8, padding: 10, alignItems: "center", marginTop: 4 },
  auditRow: { paddingVertical: 7, borderBottomWidth: 1, borderColor: "#e2e8f0" },
  auditStep: { fontSize: 12, fontWeight: "700", color: "#0b254d" }
});
