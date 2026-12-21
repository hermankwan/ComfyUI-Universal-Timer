// © 2026 Herman Kwan | Released under the MIT License
// web/js/core/prompt_claim.js
// Prompt ownership: submission capture, queue lookup, and node UID disambiguation.
// @layer core
// @version v0.3.0.20261219.1 | @date 2026-12-19 | Stage 1 prompt claiming with submission-time TOTAL start

export const TIMER_CLASS_TYPE = "UniversalTimer";
export const NODE_UID_PROPERTY = "utimer_node_uid";
export const DEADLOCK_SILENCE_MS = 5 * 60 * 1000;

// --- Prompt Identity ---

export function extractPromptId(result) {
  if (typeof result === "string" && result.trim()) return result.trim();
  if (!result || typeof result !== "object") return "";
  for (const candidate of [
    result.prompt_id,
    result.promptId,
    result.id,
    result.data?.prompt_id,
    result.data?.promptId,
    result.response?.prompt_id,
  ]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
    if (typeof candidate === "number" && candidate > 0) return String(candidate);
  }
  return "";
}

export function promptIdFromEvent(eventOrDetail) {
  const detail = eventOrDetail?.detail ?? eventOrDetail;
  if (!detail || typeof detail !== "object") return "";
  return extractPromptId(detail);
}

// Prompt bodies map node id to {class_type, inputs}; queue entries wrap that map.
export function promptBodyOf(entry) {
  if (!entry || typeof entry !== "object") return null;
  if (Array.isArray(entry)) {
    const body = entry[2];
    return body && typeof body === "object" ? body : null;
  }
  if (entry.prompt?.output && typeof entry.prompt.output === "object") {
    return entry.prompt.output;
  }
  if (entry.output && typeof entry.output === "object" && !Array.isArray(entry.output)) {
    const values = Object.values(entry.output);
    if (values.some((v) => v && typeof v === "object" && "class_type" in v)) {
      return entry.output;
    }
  }
  if (entry.prompt && typeof entry.prompt === "object" && !Array.isArray(entry.prompt)) {
    return entry.prompt;
  }
  const values = Object.values(entry);
  const looksLikeBody = values.some(
    (v) => v && typeof v === "object" && ("class_type" in v || "inputs" in v),
  );
  return looksLikeBody ? entry : null;
}

// The serialized workflow rides in extra_pnginfo and carries node properties.
export function promptWorkflowOf(entry) {
  if (!entry || typeof entry !== "object") return null;
  const extra = Array.isArray(entry)
    ? entry[3]
    : entry.extra_data || entry.extra || null;
  const workflow = extra?.extra_pnginfo?.workflow || extra?.workflow
    || entry.workflow || entry.prompt?.workflow || null;
  return workflow && typeof workflow === "object" ? workflow : null;
}

export function promptNodeInput(entry, nodeId, inputName) {
  const body = promptBodyOf(entry);
  const value = body?.[String(nodeId)]?.inputs?.[inputName];
  return value === undefined ? null : value;
}

function workflowTimerNodes(entry) {
  const workflow = promptWorkflowOf(entry);
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
  return nodes.filter((n) => n && (n.type === TIMER_CLASS_TYPE || n.comfyClass === TIMER_CLASS_TYPE));
}

// True only when the prompt provably contains this Timer instance.
export function matchPromptToNode(entry, { nodeId, nodeUid = "", totalCount = null, workflowType = "" } = {}) {
  const body = promptBodyOf(entry);
  if (!body || nodeId == null) return false;
  const timersInWorkflow = workflowTimerNodes(entry);
  const uidsInWorkflow = timersInWorkflow
    .map((n) => String(n.properties?.[NODE_UID_PROPERTY] || ""))
    .filter(Boolean);
  if (nodeUid && uidsInWorkflow.length > 0) {
    // UID stamps decide; a same-numbered node in another workflow never matches.
    if (!uidsInWorkflow.includes(String(nodeUid))) return false;
    return Object.values(body).some((n) => n?.class_type === TIMER_CLASS_TYPE);
  }
  const nodeEntry = body[String(nodeId)];
  if (!nodeEntry || nodeEntry.class_type !== TIMER_CLASS_TYPE) return false;
  // Legacy fallback: literal widget values must agree when both sides are known.
  const bodyTotal = nodeEntry.inputs?.total_count;
  if (totalCount != null && typeof bodyTotal === "number" && bodyTotal !== totalCount) {
    return false;
  }
  const bodyType = nodeEntry.inputs?.workflow_type;
  if (workflowType && typeof bodyType === "string" && bodyType !== workflowType) {
    return false;
  }
  return true;
}

// --- Queue Lookup ---

// Find a prompt in the running or pending queue, then in history.
export async function lookupPromptEntry(promptId, fetchJson) {
  const id = String(promptId || "").trim();
  if (!id || typeof fetchJson !== "function") return null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const queue = await fetchJson("/queue").catch(() => null);
    for (const list of [queue?.queue_running, queue?.queue_pending]) {
      if (!Array.isArray(list)) continue;
      const hit = list.find((entry) => Array.isArray(entry) && String(entry[1]) === id);
      if (hit) return { entry: hit, where: "queue" };
    }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const doc = await fetchJson(`/history/${encodeURIComponent(id)}`).catch(() => null);
  if (doc?.[id]) return { entry: doc[id], where: "history" };
  return null;
}

// History entries carry a status block; queue entries do not.
export function historyOutcome(entry) {
  const status = entry?.status;
  if (!status || typeof status !== "object") return null;
  if (status.status_str === "success" || status.completed === true) return "success";
  if (status.status_str === "error") return "error";
  return null;
}

// Simplified deadlock insurance: settle only when the prompt is provably gone.
export function deadlockDecision({ now, lastEventAt, foundWhere = null, outcome = null }) {
  if (foundWhere === "queue") return "keep";
  if (foundWhere === "history") return outcome || "interrupt";
  if (now - lastEventAt > DEADLOCK_SILENCE_MS) return "interrupt";
  return "keep";
}

// --- Submission Capture ---

const submissionHandlers = new Set();
let interceptorInstalledOn = null;
let originalQueuePrompt = null;
let interceptorWrapper = null;

// Wrap api.queuePrompt once so TOTAL can start at submit time, queue wait included.
export function onPromptSubmitted(apiObj, handler) {
  if (!apiObj || typeof handler !== "function") return () => {};
  submissionHandlers.add(handler);
  if (interceptorInstalledOn !== apiObj && typeof apiObj.queuePrompt === "function") {
    originalQueuePrompt = apiObj.queuePrompt;
    interceptorWrapper = async function (...args) {
      const submittedAt = Date.now();
      const result = await originalQueuePrompt.apply(this, args);
      const promptId = extractPromptId(result);
      const payload = args?.[1] && typeof args[1] === "object" ? args[1] : {};
      const entry = {
        output: payload.output || payload.prompt || null,
        workflow: payload.workflow || null,
        extra_data: payload.extra_data || null,
      };
      for (const fn of [...submissionHandlers]) {
        try {
          fn({ promptId, submittedAt, entry });
        } catch (_) {}
      }
      return result;
    };
    try {
      apiObj.queuePrompt = interceptorWrapper;
      interceptorInstalledOn = apiObj;
    } catch (_) {
      interceptorWrapper = null;
    }
  }
  return () => {
    submissionHandlers.delete(handler);
    if (submissionHandlers.size === 0 && interceptorInstalledOn
      && interceptorInstalledOn.queuePrompt === interceptorWrapper) {
      interceptorInstalledOn.queuePrompt = originalQueuePrompt;
      interceptorInstalledOn = null;
      interceptorWrapper = null;
      originalQueuePrompt = null;
    }
  };
}
