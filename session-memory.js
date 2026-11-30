"use strict";

const MAX_SESSION_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 2000;
const MAX_SESSIONS = 200;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED_TURNS = 16;

const CREDENTIAL_LABEL = "(?:one[- ]time password|verification code|upi pin|passcode|password|otp|pin|cvv|cvc|\u0913\u091f\u0940\u092a\u0940|\u092a\u093e\u0938\u0935\u0930\u094d\u0921|\u092a\u093f\u0928|\u0b93\u0b9f\u0bbf\u0baa\u0bbf|\u0b95\u0b9f\u0bb5\u0bc1\u0b9a\u0bcd\u0b9a\u0bca\u0bb2\u0bcd)";

function normalizeContent(value, maxChars = MAX_MESSAGE_CHARS) {
  return typeof value === "string"
    ? value.replace(/\u0000/g, "").trim().slice(0, maxChars)
    : "";
}

function redactSensitiveContent(value, maxChars = MAX_MESSAGE_CHARS) {
  const original = normalizeContent(value, maxChars);
  let text = original;
  const credentialStart = `(?<![\\p{L}\\p{N}_])(${CREDENTIAL_LABEL})(?![\\p{L}\\p{N}_])`;

  // Redact labelled credentials, including short CVV/PIN values and values
  // written after an explicit marker. Do not retain the removed value in state.
  const labelledValue = new RegExp(`${credentialStart}\\s*(?:(?:is|equals|was|number|code|है|என்பது)\\s*[:=]?\\s*|[:=]\\s*)(["']?)([^,;\\r\\n.!?]{1,120})`, "giu");
  text = text.replace(labelledValue, (_match, label) => `${label} [redacted]`);

  const labelledNumber = new RegExp(`${credentialStart}\\s+([0-9]{3,19})\\b`, "giu");
  text = text.replace(labelledNumber, (_match, label) => `${label} [redacted]`);

  const labelledToken = new RegExp(`${credentialStart}\\s+([A-Za-z0-9@#$%*_.-]{4,})\\b`, "giu");
  text = text.replace(labelledToken, (_match, label) => `${label} [redacted]`);

  // Remove long number sequences even if the user did not label them.
  text = text.replace(/\b(?:\d[ -]?){9,19}\b/g, "[redacted number]");
  return { text, changed: text !== original };
}

function sanitizeAssistantResponse(response) {
  const clean = (value, max) => redactSensitiveContent(value, max).text;
  return {
    ...response,
    text: clean(response.text, 2400),
    warning_signs: response.warning_signs.map((item) => clean(item, 350)),
    next_steps: response.next_steps.map((item) => clean(item, 450)),
    disclaimer: clean(response.disclaimer, 500),
  };
}

function assistantContextText(response) {
  return [
    response.text,
    ...response.warning_signs,
    ...response.next_steps,
    response.disclaimer,
  ].filter(Boolean).join("\n").slice(0, MAX_MESSAGE_CHARS);
}

function cloneResponse(response) {
  return JSON.parse(JSON.stringify(response));
}

class SessionMemory {
  constructor({ now = Date.now, maxSessions = MAX_SESSIONS, ttlMs = SESSION_TTL_MS } = {}) {
    this.sessions = new Map();
    this.now = now;
    this.maxSessions = maxSessions;
    this.ttlMs = ttlMs;
  }

  // RAM-only short-term context. There is intentionally no filesystem, database,
  // browser-storage, or persistent-memory adapter in this prototype.
  // Future persistence must be a separate adapter gated by explicit user consent,
  // with the same credential redaction applied before any write.
  #pruneExpired() {
    const cutoff = this.now() - this.ttlMs;
    for (const [sessionId, session] of this.sessions) {
      if (session.lastSeen < cutoff) this.sessions.delete(sessionId);
    }
  }

  #getOrCreateSession(sessionId) {
    this.#pruneExpired();
    let session = this.sessions.get(sessionId);
    if (session) {
      session.lastSeen = this.now();
      return session;
    }
    if (this.sessions.size >= this.maxSessions) {
      const oldest = [...this.sessions.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen)[0];
      if (oldest) this.sessions.delete(oldest[0]);
    }
    session = { messages: [], turns: new Map(), lastSeen: this.now() };
    this.sessions.set(sessionId, session);
    return session;
  }

  beginTurn({ sessionId, turnId, userText, history = [], introductionDone = false }) {
    const session = this.#getOrCreateSession(sessionId);
    const priorTurn = session.turns.get(turnId);
    if (priorTurn?.state === "complete") {
      session.lastSeen = this.now();
      return { state: "complete", response: cloneResponse(priorTurn.response) };
    }
    if (priorTurn?.state === "pending") {
      return { state: "pending" };
    }

    // The page may reconnect after a server restart. Restore only if this RAM
    // session has no context yet, and sanitize every supplied message first.
    if (session.messages.length === 0 && Array.isArray(history)) {
      session.messages = history
        .filter((message) => message && (message.role === "user" || message.role === "assistant"))
        .map((message) => ({
          role: message.role,
          content: redactSensitiveContent(message.content, MAX_MESSAGE_CHARS).text,
        }))
        .filter((message) => message.content)
        .slice(-(MAX_SESSION_MESSAGES - 1));
    }

    const redactedUser = redactSensitiveContent(userText, 6000);
    const safeUserText = normalizeContent(redactedUser.text, MAX_MESSAGE_CHARS);
    if (!safeUserText) throw new Error("A message is required.");

    session.turns.set(turnId, {
      state: "pending",
      userText: safeUserText,
      createdAt: this.now(),
    });
    const previousMessages = session.messages.slice(-(MAX_SESSION_MESSAGES - 1));
    return {
      state: "new",
      messages: [...previousMessages, { role: "user", content: safeUserText }],
      introductionDone: introductionDone || session.messages.some((message) => message.role === "assistant"),
      sensitiveDataRedacted: redactedUser.changed || /\[redacted(?: number)?\]/i.test(safeUserText),
    };
  }

  completeTurn(sessionId, turnId, response) {
    const session = this.sessions.get(sessionId);
    const turn = session?.turns.get(turnId);
    if (!session || turn?.state !== "pending") return null;

    const safeResponse = sanitizeAssistantResponse(response);
    session.messages.push(
      { role: "user", content: turn.userText },
      { role: "assistant", content: assistantContextText(safeResponse) },
    );
    if (session.messages.length > MAX_SESSION_MESSAGES) {
      session.messages.splice(0, session.messages.length - MAX_SESSION_MESSAGES);
    }
    session.turns.set(turnId, { state: "complete", response: cloneResponse(safeResponse) });
    session.lastSeen = this.now();
    this.#trimTurnCache(session);
    return safeResponse;
  }

  cancelTurn(sessionId, turnId) {
    const session = this.sessions.get(sessionId);
    if (session?.turns.get(turnId)?.state === "pending") session.turns.delete(turnId);
    if (session && session.messages.length === 0 && session.turns.size === 0) this.sessions.delete(sessionId);
  }

  clearSession(sessionId) {
    return this.sessions.delete(sessionId);
  }

  #trimTurnCache(session) {
    while (session.turns.size > MAX_CACHED_TURNS) {
      const oldestCompleted = [...session.turns.entries()].find(([, turn]) => turn.state === "complete");
      if (!oldestCompleted) break;
      session.turns.delete(oldestCompleted[0]);
    }
  }
}

module.exports = {
  SessionMemory,
  redactSensitiveContent,
  MAX_SESSION_MESSAGES,
};
