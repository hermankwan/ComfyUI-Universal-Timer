// © 2026 Herman Kwan | Released under the MIT License
// web/js/timer_logic.js
// Controller layer: session registry per node UID, prompt events claimed globally.
// @layer controller
// @version v0.3.0.20261220.6 | @date 2026-12-20 | Queue-empty check settles graceful-stop rounds as interrupt

import { app } from "/scripts/app.js";
import { api } from "/scripts/api.js";
import {
  TimerSessionRegistry,
  UniversalTimerState,
  formatTimerMs,
} from "./core/timer_state.js";
import {
  NODE_UID_PROPERTY,
  TIMER_CLASS_TYPE,
  deadlockDecision,
  historyOutcome,
  lookupPromptEntry,
  matchPromptToNode,
  onPromptSubmitted,
  promptIdFromEvent,
  promptWorkflowOf,
} from "./core/prompt_claim.js";
import {
  readLoaderState,
  readQueuerState,
  readThirdPartyState,
  resolveTotalLink,
} from "./core/total_link.js";
import { createTimerUI } from "./timer_ui.js";

const DOUBLE_CLICK_MS = 350;
const FLASH_DURATION_MS = 130;
const UI_REFRESH_MS = 100;
const DEADLOCK_CHECK_MS = 30000;
const RESTORE_WINDOW_MS = 1500;
const SESSION_TICK_MS = 1000;
const PERSIST_THROTTLE_MS = 500;
const STORAGE_PREFIX = "utimer-session:";
const STORAGE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

// --- Node Identity ---

function generateNodeUid() {
  const time = Date.now().toString(36);
  let rand = "";
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 12; i += 1) {
    rand += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `ut${time}${rand}`;
}

function ensureNodeUid(node) {
  node.properties = node.properties || {};
  if (!node.properties[NODE_UID_PROPERTY]) {
    node.properties[NODE_UID_PROPERTY] = generateNodeUid();
  }
  return node.properties[NODE_UID_PROPERTY];
}

// Copied nodes share a UID until reconciled; the smallest node id keeps it.
function reconcileDuplicateUids(node) {
  const graph = node.graph;
  if (!graph || !Array.isArray(graph._nodes)) return;
  const uid = ensureNodeUid(node);
  const peers = graph._nodes.filter(
    (n) => n && n.comfyClass === TIMER_CLASS_TYPE
      && n.properties?.[NODE_UID_PROPERTY] === uid,
  );
  if (peers.length < 2) return;
  peers.sort((a, b) => Number(a.id) - Number(b.id));
  for (const peer of peers.slice(1)) {
    peer.properties[NODE_UID_PROPERTY] = generateNodeUid();
  }
}

function widgetValue(node, name, fallback) {
  const widget = (node.widgets || []).find((w) => w && w.name === name);
  return widget ? widget.value : fallback;
}

// --- Session Registry ---

// A workflow switch destroys node objects and recreates them on return, so
// rounds live in this registry keyed by node UID, not on the node itself.
// Event claiming is global for the same reason: prompts submitted, started,
// or finished while the workflow is away still settle into the round.
const registry = new TimerSessionRegistry();
let globalListenersInstalled = false;
const lookupCache = new Map();

function storage() {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch (_) {
    return null;
  }
}

// Persist a live round so a page refresh mid-run also keeps counting; an
// idle cleared round removes its record instead of resurrecting later.
function persistEntry(entry, force = false) {
  const store = storage();
  if (!store || !entry) return;
  const now = Date.now();
  if (!force && now - entry.lastPersistAt < PERSIST_THROTTLE_MS) return;
  entry.lastPersistAt = now;
  try {
    if (entry.state.status === "READY" && entry.state.completed === 0) {
      store.removeItem(STORAGE_PREFIX + entry.uid);
    } else {
      store.setItem(
        STORAGE_PREFIX + entry.uid,
        JSON.stringify({ savedAt: now, state: entry.state.serialize() }),
      );
    }
  } catch (_) {}
}

function restoreStoredState(uid) {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(STORAGE_PREFIX + uid);
    if (!raw) return null;
    const doc = JSON.parse(raw);
    if (!doc || Date.now() - Number(doc.savedAt || 0) > STORAGE_MAX_AGE_MS) {
      store.removeItem(STORAGE_PREFIX + uid);
      return null;
    }
    const state = UniversalTimerState.restore(doc.state);
    if (!state || (state.status === "READY" && state.completed === 0)) return null;
    return state;
  } catch (_) {
    return null;
  }
}

const fetchJson = async (path) => {
  if (typeof api?.fetchApi === "function") {
    const res = await api.fetchApi(path);
    return res?.ok === false ? null : res.json();
  }
  const res = await fetch(path);
  return res.ok ? res.json() : null;
};

// One queue/history lookup per prompt, shared by every registry entry.
function lookupShared(promptId) {
  const cached = lookupCache.get(promptId);
  if (cached && Date.now() - cached.at < 60000) return cached.promise;
  const promise = lookupPromptEntry(promptId, fetchJson).catch(() => null);
  lookupCache.set(promptId, { at: Date.now(), promise });
  if (lookupCache.size > 64) lookupCache.delete(lookupCache.keys().next().value);
  return promise;
}

function matchArgs(entry) {
  return {
    nodeId: entry.nodeId,
    nodeUid: entry.uid,
    // Linked totals ride in the prompt as a link, never as a literal value.
    totalCount: entry.state.linkKind === "none" ? entry.state.manualTotal : null,
    workflowType: entry.state.workflowType,
  };
}

// True when the prompt workflow provably carries this entry's node UID.
function uidVerified(entry, foundEntry) {
  const workflow = promptWorkflowOf(foundEntry);
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
  return nodes.some(
    (n) => n && String(n.properties?.[NODE_UID_PROPERTY] || "") === entry.uid,
  );
}

function pushEntry(entry) {
  entry.pushState?.();
  persistEntry(entry);
}

function settleTerminal(entry, promptId, outcome, now = Date.now()) {
  if (entry.state.promptFinished(promptId, outcome, now)) {
    pushEntry(entry);
    persistEntry(entry, true);
  }
}

// A round begin may promote a zero total to a manual one; mirror that single
// change into the widget when attached, or on reattach when it happened away.
function syncPromotedTotal(entry, manualBefore) {
  if (entry.state.manualTotal === manualBefore) return;
  if (entry.state.linkKind !== "none") return;
  if (entry.attachedNode) entry.writeTotalWidget?.(entry.state.manualTotal);
  persistEntry(entry, true);
}

// --- Global Prompt Claiming ---

function handleSubmitted({ promptId, submittedAt, entry: promptEntry }) {
  if (!promptId) return;
  for (const entry of registry.entries.values()) {
    if (entry.attachedNode) entry.syncLinkState?.();
    if (!matchPromptToNode(promptEntry, matchArgs(entry))) continue;
    const manualBefore = entry.state.manualTotal;
    if (entry.state.promptSubmitted(promptId, submittedAt)) {
      syncPromotedTotal(entry, manualBefore);
      pushEntry(entry);
    }
  }
}

async function handleExecutionStart(event) {
  const promptId = promptIdFromEvent(event);
  if (!promptId) return;
  const startedAt = Date.now();
  const candidates = [];
  for (const entry of registry.entries.values()) {
    if (entry.state.finishedPromptIds.has(promptId)) continue;
    if (entry.attachedNode) entry.syncLinkState?.();
    if (entry.state.submittedPromptIds.has(promptId)) {
      const manualBefore = entry.state.manualTotal;
      entry.state.promptStarted(promptId, startedAt);
      syncPromotedTotal(entry, manualBefore);
      const terminal = entry.terminals.get(promptId);
      entry.terminals.delete(promptId);
      if (terminal) settleTerminal(entry, promptId, terminal.outcome, terminal.at);
      pushEntry(entry);
    } else {
      entry.candidateStarts.set(promptId, startedAt);
      candidates.push(entry);
    }
  }
  if (candidates.length === 0) return;
  const found = await lookupShared(promptId);
  for (const entry of candidates) {
    const candidateAt = entry.candidateStarts.get(promptId) || startedAt;
    entry.candidateStarts.delete(promptId);
    if (!found || entry.state.finishedPromptIds.has(promptId)) continue;
    if (!matchPromptToNode(found.entry, matchArgs(entry))) continue;
    const manualBefore = entry.state.manualTotal;
    entry.state.promptStarted(promptId, candidateAt);
    syncPromotedTotal(entry, manualBefore);
    const terminal = entry.terminals.get(promptId);
    entry.terminals.delete(promptId);
    if (terminal) settleTerminal(entry, promptId, terminal.outcome, terminal.at);
    pushEntry(entry);
  }
}

// A terminal for an untracked prompt may be a completion that arrived while
// the workflow was away or after a refresh; claim it by UID before settling.
async function claimBufferedTerminal(entry, promptId) {
  const buffered = entry.terminals.get(promptId);
  if (!buffered || buffered.claiming) return;
  buffered.claiming = true;
  buffered.attempts = (buffered.attempts || 0) + 1;
  buffered.lastTryAt = Date.now();
  const found = await lookupShared(promptId);
  buffered.claiming = false;
  if (!entry.terminals.has(promptId)) return;
  if (!found) return; // History may lag the event; the ticker retries.
  if (!matchPromptToNode(found.entry, matchArgs(entry))
    || (!uidVerified(entry, found.entry) && entry.state.status !== "RUNNING")) {
    entry.terminals.delete(promptId);
    return;
  }
  entry.terminals.delete(promptId);
  if (entry.attachedNode) entry.syncLinkState?.();
  const manualBefore = entry.state.manualTotal;
  entry.state.promptStarted(promptId, buffered.at);
  syncPromotedTotal(entry, manualBefore);
  settleTerminal(entry, promptId, buffered.outcome, buffered.at);
  pushEntry(entry);
}

function handleTerminal(outcome) {
  return (event) => {
    const promptId = promptIdFromEvent(event);
    if (!promptId) return;
    for (const entry of registry.entries.values()) {
      if (entry.state.finishedPromptIds.has(promptId)) continue;
      if (entry.state.submittedPromptIds.has(promptId)
        || entry.state.activePromptIds.has(promptId)) {
        settleTerminal(entry, promptId, outcome);
        continue;
      }
      entry.terminals.set(promptId, { outcome, at: Date.now(), attempts: 0 });
      if (entry.terminals.size > 16) {
        entry.terminals.delete(entry.terminals.keys().next().value);
      }
      claimBufferedTerminal(entry, promptId).catch(() => {});
    }
  };
}

// Deadlock insurance: settle only prompts provably absent from queue and history.
async function checkDeadlock(entry, now) {
  const state = entry.state;
  if (!state.isRunning() || state.submittedPromptIds.size === 0) return;
  if (now - entry.lastDeadlockCheck < DEADLOCK_CHECK_MS) return;
  entry.lastDeadlockCheck = now;
  for (const promptId of [...state.submittedPromptIds.keys()]) {
    const found = await lookupPromptEntry(promptId, fetchJson).catch(() => null);
    const decision = deadlockDecision({
      now: Date.now(),
      lastEventAt: state.lastEventAt,
      foundWhere: found?.where || null,
      outcome: found ? historyOutcome(found.entry) : null,
    });
    if (decision !== "keep") settleTerminal(entry, promptId, decision);
  }
}

// Graceful Stop submits nothing more, so a partial round with nothing in
// flight settles INTERRUPT once the host queue is provably empty; a later
// submission resumes the same round, so a long dispatch gap is harmless.
let lastQueueCheckAt = 0;
async function checkIdleInterrupt(now) {
  const candidates = [...registry.entries.values()].filter((entry) => {
    const state = entry.state;
    return state.status === "RUNNING"
      && state.activePromptIds.size === 0
      && state.submittedPromptIds.size === 0
      && state.completed > 0
      && state.total > state.completed
      && now - state.lastEventAt >= 2000;
  });
  if (candidates.length === 0 || now - lastQueueCheckAt < 1000) return;
  lastQueueCheckAt = now;
  const queue = await fetchJson("/queue").catch(() => null);
  if (!queue) return;
  const running = Array.isArray(queue.queue_running) ? queue.queue_running : null;
  const pending = Array.isArray(queue.queue_pending) ? queue.queue_pending : null;
  if (!running || !pending || running.length > 0 || pending.length > 0) return;
  for (const entry of candidates) {
    if (entry.state.settleIdleInterrupt(Date.now())) {
      pushEntry(entry);
      persistEntry(entry, true);
    }
  }
}

function installGlobalListeners() {
  if (globalListenersInstalled) return;
  globalListenersInstalled = true;
  const eventBus = app?.api || api;
  if (eventBus?.addEventListener) {
    eventBus.addEventListener("execution_start", (event) => {
      handleExecutionStart(event).catch(() => {});
    });
    eventBus.addEventListener("execution_success", handleTerminal("success"));
    eventBus.addEventListener("execution_error", handleTerminal("error"));
    eventBus.addEventListener("execution_interrupted", handleTerminal("interrupt"));
  }
  onPromptSubmitted(api, handleSubmitted);
  // Detached rounds keep settling and persisting while their workflow is away.
  setInterval(() => {
    const now = Date.now();
    for (const entry of registry.entries.values()) {
      for (const [promptId, buffered] of [...entry.terminals.entries()]) {
        if (buffered.attempts >= 5) {
          entry.terminals.delete(promptId);
        } else if (now - (buffered.lastTryAt || buffered.at) > 1000) {
          claimBufferedTerminal(entry, promptId).catch(() => {});
        }
      }
      checkDeadlock(entry, now).catch(() => {});
      checkIdleInterrupt(now).catch(() => {});
      if (entry.state.isRunning()) persistEntry(entry);
    }
  }, SESSION_TICK_MS);
}

// --- Per-Instance Controller ---

export function setupUniversalTimerNode(node) {
  if (!node || node._utimerInitialized) return;
  node._utimerInitialized = true;
  node.properties = node.properties || {};
  node.properties.activeColor = node.properties.activeColor || "#FFFFFF";
  node.properties.displayMode = node.properties.displayMode || "COMPUTE";
  ensureNodeUid(node);
  reconcileDuplicateUids(node);
  installGlobalListeners();

  const freshState = () => restoreStoredState(ensureNodeUid(node))
    || new UniversalTimerState({
      total: Math.max(0, Math.floor(Number(widgetValue(node, "total_count", 0)) || 0)),
      workflowType: widgetValue(node, "workflow_type", "Image"),
    });
  let entry = registry.getOrCreate(ensureNodeUid(node), freshState);
  if (registry.isAttachedElsewhere(entry, node)) {
    // A same-UID copy in another live graph starts its own round.
    node.properties[NODE_UID_PROPERTY] = generateNodeUid();
    entry = registry.getOrCreate(node.properties[NODE_UID_PROPERTY], () => (
      new UniversalTimerState({
        total: Math.max(0, Math.floor(Number(widgetValue(node, "total_count", 0)) || 0)),
        workflowType: widgetValue(node, "workflow_type", "Image"),
      })
    ));
  }
  registry.attach(entry, node);
  // Entry and state are rebound at configure time when the saved UID turns
  // out to own a detached round; every closure below reads the variables.
  let state = entry.state;
  node._utimerState = state;
  node._utimerEntry = entry;
  node._utimerDisposed = false;
  node._utimerLastDigitClick = 0;
  node._utimerFlashTime = 0;
  node._utimerRestoreUntil = Date.now() + RESTORE_WINDOW_MS;

  // The dombox view consumes this shape; refresh touches DOM text only.
  const pushState = () => {
    if (node._utimerDisposed || entry.attachedNode !== node) return;
    const mode = node.properties.displayMode || "COMPUTE";
    node._utimerView = {
      timeStr: formatTimerMs(state.displayMs(mode)),
      displayText: state.displayText(),
      unitLabel: state.unit,
      status: state.status,
      displayMode: mode,
      activeColor: node.properties.activeColor || "#FFFFFF",
      flashTime: node._utimerFlashTime,
      snapshot: state.snapshot(),
    };
    node._utimerUI?.render(node._utimerView);
  };
  node._utimerPushState = pushState;
  entry.pushState = pushState;

  // Write the promoted value into the widget itself and notify the host so
  // both renderers repaint it; the wrapped callback re-enters setManualTotal
  // with the same value, which is a no-op for counting.
  const writeTotalWidget = (value) => {
    const widget = (node.widgets || []).find((w) => w && w.name === "total_count");
    if (!widget || widget.value === value) return;
    widget.value = value;
    try {
      widget.callback?.(value);
    } catch (_) {}
    node.graph?.setDirtyCanvas?.(true, true);
    node.setDirtyCanvas?.(true, true);
  };
  entry.writeTotalWidget = writeTotalWidget;

  // A promotion that happened while detached (or before a refresh) is
  // mirrored into the widget on reattach; no other value is ever written.
  const mirrorPromotedTotal = () => {
    if (state.linkKind !== "none" || state.manualTotal !== 1) return;
    if (state.status === "READY" && state.completed === 0) return;
    if (Number(widgetValue(node, "total_count", 0)) === 0) writeTotalWidget(1);
  };

  // Topology sync: manual connects reset finished rounds, restore adopts quietly.
  const syncLinkState = () => {
    if (node._utimerDisposed) return false;
    const link = resolveTotalLink(node);
    const signature = `${link.kind}|${link.linkId ?? ""}|${link.originId ?? ""}|${link.originSlot ?? ""}`;
    // Re-adopting the same source (same kind, origin, and slot) after a
    // switch is restore, never a manual connect, even when the host
    // renumbered the link id or the topology settled after the window.
    const prevParts = String(entry.linkSignature || "").split("|");
    const sameSource = link.kind !== "none"
      && prevParts[0] === link.kind
      && prevParts[2] === String(link.originId ?? "")
      && prevParts[3] === String(link.originSlot ?? "");
    const userAction = Date.now() > node._utimerRestoreUntil && !sameSource;
    if (signature !== entry.linkSignature) {
      entry.linkSignature = signature;
      entry.lastInferredTotal = null;
      if (link.kind === "none") {
        state.disconnectTotal({ userAction });
      } else if (link.kind === "loader") {
        const loader = readLoaderState(link.loaderNode);
        state.connectTotal("loader", { total: loader.total, batch: loader.batch, userAction });
      } else if (link.kind === "queuer") {
        const queuer = readQueuerState(link.sourceNode);
        state.connectTotal("queuer", { total: queuer.total, batch: false, userAction });
      } else {
        // Third-party total: adopt the idle-readable count when there is
        // one; a manual connect to an unreadable source waits at zero for
        // the first execution, while a restore re-adopting the same link
        // keeps the denominator the round already learned.
        const inferred = readThirdPartyState(link.sourceNode, link.outputName);
        entry.lastInferredTotal = inferred.found ? inferred.total : null;
        // A restore keeps a denominator execution already taught unless
        // the idle read is confident; a guess never overwrites ground truth.
        const keepLearned = !userAction && state.linkKind === "other"
          && state.linkedTotal > 0 && !inferred.confident;
        state.connectTotal("other", {
          total: keepLearned ? null
            : inferred.found ? inferred.total : userAction ? 0 : null,
          batch: false,
          userAction,
        });
      }
      return true;
    }
    if (link.kind === "loader" || link.kind === "queuer") {
      const source = link.kind === "loader"
        ? readLoaderState(link.loaderNode)
        : readQueuerState(link.sourceNode);
      const before = `${state.total}|${state.batchMode}|${state.displayText()}`;
      state.followLinkedTotal(source.total, source.batch);
      return before !== `${state.total}|${state.batchMode}|${state.displayText()}`;
    }
    if (link.kind === "other") {
      // Follow idle inference only when it changes: a stale guess must
      // never override the denominator execution already reported, but a
      // source the user just edited (or one that becomes readable) moves
      // the denominator like any linked source.
      const inferred = readThirdPartyState(link.sourceNode, link.outputName);
      if (inferred.found && inferred.total !== entry.lastInferredTotal) {
        entry.lastInferredTotal = inferred.total;
        const before = `${state.total}|${state.displayText()}`;
        state.followLinkedTotal(inferred.total, false);
        return before !== `${state.total}|${state.displayText()}`;
      }
    }
    return false;
  };
  node._utimerSyncLinkState = syncLinkState;
  entry.syncLinkState = syncLinkState;

  node._utimerRefreshTimer = setInterval(() => {
    if (node._utimerDisposed || !node.graph || entry.attachedNode !== node) return;
    // Bypass dimming has no draw callback under Vue, so poll it cheaply here.
    node._utimerUI?.dombox.syncBypassState();
    if (syncLinkState()) pushState();
    // Widget objects can be rebuilt by link conversion; poll the manual value.
    if (state.linkKind === "none") {
      const manual = Math.max(
        0, Math.floor(Number(widgetValue(node, "total_count", state.manualTotal)) || 0));
      if (manual !== state.manualTotal) {
        state.setManualTotal(manual);
        pushState();
      }
    }
    if (state.isRunning() || Date.now() - node._utimerFlashTime < FLASH_DURATION_MS) {
      pushState();
      persistEntry(entry);
    } else if (node._utimerFlashTime) {
      node._utimerFlashTime = 0;
      pushState();
    }
  }, UI_REFRESH_MS);

  // --- Widget Sync ---

  const wrapWidget = (name, apply) => {
    const widget = (node.widgets || []).find((w) => w && w.name === name);
    if (!widget || widget._utimerWrapped) return;
    widget._utimerWrapped = true;
    const origCallback = widget.callback;
    widget.callback = function (value) {
      apply(value);
      pushState();
      persistEntry(entry, true);
      if (origCallback) return origCallback.apply(this, arguments);
      return undefined;
    };
  };
  wrapWidget("workflow_type", (value) => state.setWorkflowType(value));
  wrapWidget("total_count", (value) => {
    if (state.linkKind !== "none") return;
    state.setManualTotal(value);
  });

  // --- Panel Interactions ---

  const onLedClick = (now) => {
    if (node._utimerDisposed) return;
    const isDoubleClick = node._utimerLastDigitClick > 0
      && now - node._utimerLastDigitClick < DOUBLE_CLICK_MS;
    node._utimerLastDigitClick = isDoubleClick ? 0 : now;
    if (isDoubleClick) {
      // Double click resets all three clocks; counting is decoupled and continues.
      if (!state.manualReset(now)) entry.terminals.clear();
      persistEntry(entry, true);
    } else if ((node.properties.displayMode || "COMPUTE") === "COMPUTE" && state.isRunning()) {
      state.toggleComputePause(now);
      persistEntry(entry, true);
    } else {
      node._utimerFlashTime = now;
    }
    pushState();
  };

  // --- Lifecycle ---

  const origOnConfigure = node.onConfigure;
  node.onConfigure = function (info) {
    const ret = origOnConfigure ? origOnConfigure.apply(this, arguments) : undefined;
    ensureNodeUid(node);
    reconcileDuplicateUids(node);
    // Setup ran from nodeCreated, before the saved properties (and UID)
    // were restored, so this node may hold a fresh placeholder entry while
    // its real round sits detached in the registry under the saved UID.
    // Adopt that round; a live same-UID original makes this node a copy
    // with its own new UID; no registered round means a page refresh, so
    // restore the persisted round stored under the saved UID instead.
    const uidBeforeConfigure = entry.uid;
    const resolved = registry.resolveConfiguredUid(entry, ensureNodeUid(node), node);
    if (resolved.copy) {
      node.properties[NODE_UID_PROPERTY] = generateNodeUid();
      registry.rekey(entry, node.properties[NODE_UID_PROPERTY]);
    } else if (resolved.adopted) {
      entry = resolved.entry;
      state = entry.state;
      node._utimerState = state;
      node._utimerEntry = entry;
      entry.pushState = pushState;
      entry.syncLinkState = syncLinkState;
      entry.writeTotalWidget = writeTotalWidget;
    } else if (entry.uid !== uidBeforeConfigure
      && state.status === "READY" && state.completed === 0
      && state.submittedPromptIds.size === 0) {
      const stored = restoreStoredState(entry.uid);
      if (stored) {
        state = stored;
        entry.state = stored;
        node._utimerState = state;
      }
    }
    node._utimerRestoreUntil = Date.now() + RESTORE_WINDOW_MS;
    state.setWorkflowType(widgetValue(node, "workflow_type", "Image"));
    // A live or finished round reattaching after a switch keeps its own
    // totals; only a fresh idle node adopts the restored widget value.
    if (state.linkKind === "none" && state.status === "READY" && state.completed === 0) {
      const restoredTotal = Math.max(
        0, Math.floor(Number(widgetValue(node, "total_count", 0)) || 0));
      state.setManualTotal(restoredTotal);
    }
    mirrorPromotedTotal();
    syncLinkState();
    pushState();
    return ret;
  };

  // Backend echo carries the workflow type and the executed total_count.
  // For a third-party link that executed value is the denominator itself,
  // so the first frame already counts against the real total; Loader and
  // Queuer totals keep following their source nodes, and an unlinked echo
  // is just the manual widget value. Nothing is written back to the widget.
  const origOnExecuted = node.onExecuted;
  node.onExecuted = function (message) {
    const ret = origOnExecuted ? origOnExecuted.apply(this, arguments) : undefined;
    const rawType = Array.isArray(message?.workflow_type)
      ? message.workflow_type[0]
      : message?.workflow_type;
    if (rawType) state.setWorkflowType(rawType);
    const rawTotal = Array.isArray(message?.total_count)
      ? message.total_count[0]
      : message?.total_count;
    if (rawTotal != null && state.adoptExecutedTotal(rawTotal)) {
      persistEntry(entry, true);
    }
    pushState();
    return ret;
  };

  const origOnConnectionsChange = node.onConnectionsChange;
  node.onConnectionsChange = function () {
    const ret = origOnConnectionsChange
      ? origOnConnectionsChange.apply(this, arguments)
      : undefined;
    queueMicrotask(() => {
      if (!node._utimerDisposed && syncLinkState()) pushState();
    });
    return ret;
  };

  const origOnRemoved = node.onRemoved;
  node.onRemoved = function () {
    // Removal is usually a workflow switch, not a deletion: detach the view
    // but keep the round in the session registry, still claiming prompts.
    node._utimerDisposed = true;
    registry.detach(entry, node);
    if (entry.pushState === pushState) entry.pushState = null;
    if (entry.syncLinkState === syncLinkState) entry.syncLinkState = null;
    if (entry.writeTotalWidget === writeTotalWidget) entry.writeTotalWidget = null;
    persistEntry(entry, true);
    node._utimerUI?.destroy();
    node._utimerUI = null;
    if (node._utimerRefreshTimer) {
      clearInterval(node._utimerRefreshTimer);
      node._utimerRefreshTimer = null;
    }
    if (origOnRemoved) origOnRemoved.apply(this, arguments);
  };

  // Created last so dombox wraps the lifecycle hooks defined above.
  node._utimerUI = createTimerUI(node, {
    onModeChanged(mode) {
      node.properties.displayMode = mode;
      pushState();
    },
    onColorChanged(color) {
      node.properties.activeColor = color;
      pushState();
    },
    onLedClick,
  });

  mirrorPromotedTotal();
  syncLinkState();
  pushState();
}
