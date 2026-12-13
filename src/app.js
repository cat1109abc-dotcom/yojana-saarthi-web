import {
  ConversationAgent,
  BrowserAudioInterface,
  InteractionType,
  AgentState,
} from "sarvam-conv-ai-sdk/browser";

const $ = (id) => document.getElementById(id);
const els = {
  callBtn: $("callBtn"),
  callLabel: $("callLabel"),
  muteBtn: $("muteBtn"),
  status: $("status"),
  statusText: $("statusText"),
  timer: $("timer"),
  orb: $("orb"),
  transcript: $("transcript"),
  emptyHint: $("emptyHint"),
  error: $("error"),
};

let agent = null;
let config = null;
let timerId = null;
let startedAt = 0;
let lastBubble = null; // { role, el, text }

const STATUS = {
  [AgentState.IDLE]: ["Ready to call", "idle"],
  [AgentState.CONNECTING]: ["Connecting…", "busy"],
  [AgentState.CONNECTED]: ["Connected", "live"],
  [AgentState.LISTENING]: ["Listening — please speak", "live"],
  [AgentState.SPEAKING]: ["Sahayak is speaking", "speaking"],
  [AgentState.ERROR]: ["Something went wrong", "error"],
};

function setStatus(state) {
  const [text, cls] = STATUS[state] || [String(state), "busy"];
  els.statusText.textContent = text;
  els.status.dataset.state = cls;
  els.orb.dataset.state = cls;
}

function showError(msg) {
  els.error.textContent = msg;
  els.error.hidden = !msg;
}

function setInCall(inCall) {
  els.callBtn.dataset.mode = inCall ? "end" : "start";
  els.callLabel.textContent = inCall ? "End call" : "Start call";
  els.callBtn.setAttribute("aria-label", inCall ? "End call" : "Start call");
  els.muteBtn.hidden = !inCall;
  els.muteBtn.setAttribute("aria-pressed", "false");
  els.muteBtn.querySelector("span").textContent = "Mute";
  if (!inCall) {
    clearInterval(timerId);
    timerId = null;
    els.timer.hidden = true;
    els.orb.style.setProperty("--level", 0);
  }
}

function tickTimer() {
  const secs = Math.floor((Date.now() - startedAt) / 1000);
  const mm = String(Math.floor(secs / 60)).padStart(2, "0");
  const ss = String(secs % 60).padStart(2, "0");
  els.timer.textContent = `${mm}:${ss}`;
  if (config?.maxCallMinutes && secs >= config.maxCallMinutes * 60) {
    showError(`Calls on this demo are limited to ${config.maxCallMinutes} minutes, so the call was ended. You can start a new call.`);
    endCall();
  }
}

function addTranscript(role, content) {
  const text = (content || "").trim();
  if (!text) return;
  els.emptyHint.hidden = true;
  // Some transcript events grow the same utterance; update in place instead of duplicating.
  if (lastBubble && lastBubble.role === role && (text.startsWith(lastBubble.text) || lastBubble.text.startsWith(text))) {
    if (text.length >= lastBubble.text.length) {
      lastBubble.text = text;
      lastBubble.el.querySelector("p").textContent = text;
    }
    return;
  }
  const li = document.createElement("li");
  li.className = `msg ${role === "user" ? "user" : "bot"}`;
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = role === "user" ? "You" : "Sahayak";
  const p = document.createElement("p");
  p.textContent = text;
  li.append(who, p);
  els.transcript.append(li);
  lastBubble = { role, el: li, text };
  li.scrollIntoView({ behavior: "smooth", block: "end" });
}

async function loadConfig() {
  const r = await fetch("/api/config", { cache: "no-store" });
  if (!r.ok) throw new Error("Could not load helpline settings.");
  return r.json();
}

function friendlyError(err) {
  const name = err?.name || "";
  const msg = err?.message || String(err);
  if (name === "NotAllowedError") return "Microphone permission was blocked. Allow microphone access in your browser (the lock icon next to the address) and try again.";
  if (name === "NotFoundError") return "No microphone was found. Connect a microphone or headset and try again.";
  if (name === "NotReadableError") return "Your microphone is being used by another app. Close it and try again.";
  if (/429|limit/i.test(msg)) return msg.replace(/^.*?:\s*/, "") || "Too many calls right now. Please try again shortly.";
  if (/401|403|Authentication|forbidden/i.test(msg)) return "The helpline server isn't authorised with Sarvam. (Admin: check SARVAM_API_KEY.)";
  if (/404|not found|committed version/i.test(msg)) return "The voice agent couldn't be found or has no committed version. (Admin: commit the agent in Sarvam.)";
  return "Couldn't connect the call. Please check your internet connection and try again.";
}

async function startCall() {
  showError("");
  setStatus(AgentState.CONNECTING);
  els.callBtn.disabled = true;
  try {
    if (!window.isSecureContext) throw new Error("This page must be opened over https to use the microphone.");
    config = config || (await loadConfig());

    const audioInterface = new BrowserAudioInterface(16000, {
      prebufferMs: 500,
      outputLevelCallback: ({ rms }) => {
        els.orb.style.setProperty("--level", Math.min(1, (rms || 0) * 6).toFixed(3));
      },
    });

    const interactionConfig = {
      org_id: config.orgId,
      workspace_id: config.workspaceId,
      app_id: config.appId,
      user_identifier: `web-${crypto.randomUUID().slice(0, 8)}`,
      user_identifier_type: "custom",
      interaction_type: InteractionType.CALL,
      input_sample_rate: 16000,
      output_sample_rate: 16000,
      agent_variables: { channel: "web" },
    };
    if (config.version) interactionConfig.version = Number(config.version);

    agent = new ConversationAgent({
      apiKey: "", // the server adds the real key
      baseUrl: `${location.origin}/api/sarvam/`,
      config: interactionConfig,
      audioInterface,
      transcriptCallback: (msg) => addTranscript(msg.role, msg.content),
      stateCallback: (state) => {
        setStatus(state);
        if (state === AgentState.ERROR && agent) {
          showError("The call connection failed. Please check your internet and try again.");
          endCall();
        }
      },
      endCallback: () => {
        agent = null;
        setInCall(false);
        setStatus(AgentState.IDLE);
      },
    });

    const current = agent;
    await current.start();
    const ok = await current.waitForConnect(15);
    if (agent !== current) return; // failed or ended while connecting; already handled
    if (!ok) throw new Error("Connection timed out");

    setInCall(true);
    startedAt = Date.now();
    els.timer.hidden = false;
    els.timer.textContent = "00:00";
    timerId = setInterval(tickTimer, 1000);
  } catch (err) {
    console.error(err);
    showError(err?.message?.includes("https") ? err.message : friendlyError(err));
    const a = agent;
    agent = null;
    try { await a?.stop(); } catch {}
    setInCall(false);
    setStatus(AgentState.IDLE);
  } finally {
    els.callBtn.disabled = false;
  }
}

async function endCall() {
  const a = agent;
  agent = null;
  setInCall(false);
  setStatus(AgentState.IDLE);
  try { await a?.stop(); } catch (e) { console.warn(e); }
}

els.callBtn.addEventListener("click", () => (agent ? endCall() : startCall()));

els.muteBtn.addEventListener("click", () => {
  if (!agent) return;
  const label = els.muteBtn.querySelector("span");
  if (agent.isMuted()) {
    agent.unmute();
    els.muteBtn.setAttribute("aria-pressed", "false");
    label.textContent = "Mute";
  } else {
    agent.mute();
    els.muteBtn.setAttribute("aria-pressed", "true");
    label.textContent = "Unmute";
  }
});

window.addEventListener("pagehide", () => { agent?.stop(); });

setStatus(AgentState.IDLE);
loadConfig().then((c) => (config = c)).catch(() => {});
