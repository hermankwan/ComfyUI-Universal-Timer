// © 2026 Herman Kwan | Released under the MIT License
// web/js/core/total_link.js
// Total link recognition: ImageSeq Loader TOTAL / Queuer MAX_TOTAL adopt counts
// with their own rules; any other wired INT is a third-party total adopted
// per prompt, learned idle when readable and from execution otherwise.
// @layer core
// @version v0.3.0.20261220.4 | @date 2026-12-20 | Third-party total adoption, reroute chains followed

export const LOADER_CLASS_TYPE = "ImageSeqLoader";
export const LOADER_TOTAL_OUTPUT = "TOTAL";
export const QUEUER_CLASS_TYPE = "ImageSeqQueuer";
export const QUEUER_MAX_TOTAL_OUTPUT = "MAX_TOTAL";

function graphNodes(graph) {
  if (!graph || typeof graph !== "object") return [];
  if (Array.isArray(graph._nodes)) return graph._nodes;
  if (Array.isArray(graph.nodes)) return graph.nodes;
  return [];
}

function nodeById(graph, id) {
  if (id == null) return null;
  if (typeof graph?.getNodeById === "function") {
    try {
      const found = graph.getNodeById(id);
      if (found) return found;
    } catch (_) {}
  }
  return graphNodes(graph).find((n) => n && String(n.id) === String(id)) || null;
}

function linkById(graph, linkId) {
  if (!graph || linkId == null) return null;
  const links = graph.links;
  if (!links) return null;
  if (typeof links.get === "function") {
    return links.get(linkId) || links.get(String(linkId)) || null;
  }
  if (Array.isArray(links)) {
    return links.find((l) => l && String(l.id) === String(linkId)) || null;
  }
  return links[linkId] || links[String(linkId)] || null;
}

function slotLinkId(slot) {
  const raw = slot?.links ?? slot?.link;
  if (raw == null) return null;
  const first = Array.isArray(raw) ? raw[0] : raw;
  return first == null ? null : first;
}

// Reroute chains are followed to the real origin so a Loader TOTAL keeps
// its batch rule and a third-party total keeps its idle inference; an
// unresolved link still counts as third-party because the executed value
// reaches the timer through the prompt either way.
export function resolveTotalLink(node) {
  const input = (node?.inputs || []).find((s) => s && s.name === "total_count");
  const linkId = slotLinkId(input);
  if (linkId == null) {
    return {
      kind: "none", linkId: null, originId: null, originSlot: -1,
      outputName: "", loaderNode: null, sourceNode: null,
    };
  }
  let link = linkById(node.graph, linkId);
  if (!link) {
    return {
      kind: "other", linkId, originId: null, originSlot: -1,
      outputName: "", loaderNode: null, sourceNode: null,
    };
  }
  let originId = null;
  let origin = null;
  let originSlot = -1;
  const seen = new Set();
  for (let depth = 0; depth < 16 && link; depth += 1) {
    originId = link.origin_id ?? link.originId ?? link.from_id ?? null;
    origin = nodeById(node.graph, originId);
    const rawSlot = link.origin_slot ?? link.originSlot ?? link.from_slot;
    originSlot = Number.isFinite(Number(rawSlot)) ? Math.floor(Number(rawSlot)) : -1;
    const originClass = String(origin?.comfyClass || origin?.type || "");
    if (originClass !== "Reroute" || seen.has(String(originId))) break;
    seen.add(String(originId));
    const upstreamId = slotLinkId((origin.inputs || [])[0]);
    if (upstreamId == null) break;
    link = linkById(node.graph, upstreamId);
  }
  const outputName = origin?.outputs?.[originSlot]?.name || "";
  const originClass = String(origin?.comfyClass || origin?.type || "");
  const isLoaderTotal = originClass === LOADER_CLASS_TYPE && outputName === LOADER_TOTAL_OUTPUT;
  const isQueuerMaxTotal = originClass === QUEUER_CLASS_TYPE
    && outputName === QUEUER_MAX_TOTAL_OUTPUT;
  const kind = isLoaderTotal ? "loader" : isQueuerMaxTotal ? "queuer" : "other";
  return {
    kind,
    linkId,
    originId,
    originSlot,
    outputName,
    loaderNode: isLoaderTotal ? origin : null,
    sourceNode: origin,
  };
}

function snapshotCount(snap) {
  if (!snap || typeof snap !== "object") return null;
  for (const arr of [snap.items, snap.files, snap.uploadedFiles, snap.uploaded_files]) {
    if (Array.isArray(arr) && arr.length > 0) return arr.length;
  }
  if (typeof snap.total === "number" && snap.total > 0) return Math.floor(snap.total);
  return null;
}

function widgetValue(node, name) {
  const widget = (node?.widgets || []).find((w) => w && w.name === name);
  return widget ? widget.value : undefined;
}

// Reads Loader state off the node object; a missing sequence waits at zero.
export function readLoaderState(loaderNode) {
  if (!loaderNode) return { total: 0, batch: false, found: false };
  let method = String(widgetValue(loaderNode, "output_method") || "");
  let total = snapshotCount(loaderNode._sequenceSnapshot);
  let found = total != null;
  if (total == null && typeof loaderNode.getSequenceSnapshot === "function") {
    try {
      total = snapshotCount(loaderNode.getSequenceSnapshot());
      found = total != null;
    } catch (_) {}
  }
  if (total == null && typeof loaderNode.getLoaderCheckpointState === "function") {
    try {
      const checkpoint = loaderNode.getLoaderCheckpointState();
      if (checkpoint && typeof checkpoint === "object") {
        found = true;
        if (!method) method = String(checkpoint.outputMethod || "");
        // A pending-clear sequence is not loaded, so it does not count yet.
        total = checkpoint.hasActiveSequence === false
          ? 0
          : Math.max(0, Math.floor(Number(checkpoint.total) || 0));
      }
    } catch (_) {}
  }
  if (!method && typeof loaderNode.getLoaderCheckpointState === "function") {
    try {
      method = String(loaderNode.getLoaderCheckpointState()?.outputMethod || "");
    } catch (_) {}
  }
  return {
    total: Math.max(0, Math.floor(Number(total) || 0)),
    batch: method.toLowerCase() === "image",
    found,
  };
}

// Reads Queuer state off the node object; _iseqTotal is its live round total,
// the same field ImageSequencer itself resolves MAX_TOTAL from. A Queuer round
// is one prompt per item, so it is never a batch.
export function readQueuerState(queuerNode) {
  if (!queuerNode) return { total: 0, batch: false, found: false };
  let total = queuerNode._iseqTotal;
  let found = typeof total === "number" && Number.isFinite(total);
  if (!found) {
    const checkpoint = queuerNode._iseqCheckpoint;
    if (checkpoint && typeof checkpoint === "object"
      && typeof checkpoint.total === "number" && Number.isFinite(checkpoint.total)) {
      total = checkpoint.total;
      found = true;
    }
  }
  return {
    total: Math.max(0, Math.floor(Number(total) || 0)),
    batch: false,
    found,
  };
}

// --- Third-Party Idle Inference ---

function normName(name) {
  return String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function positiveCount(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : null;
}

const TOTALISH_NAMES = new Set([
  "total", "totalcount", "count", "imagecount", "totalimages", "numimages",
  "numberofimages", "filecount", "totalfiles", "framecount", "totalframes",
  "numframes", "itemcount", "totalitems", "batchsize",
]);

function isTotalish(name) {
  const norm = normName(name);
  return TOTALISH_NAMES.has(norm) || norm.includes("total");
}

const LISTISH_NAMES = new Set([
  "files", "images", "items", "filelist", "imagelist", "filenames",
  "filepaths", "paths", "entries", "frames",
]);

// Best-effort idle read of a third-party total off the origin node object.
// Only a widget feeding the wired output (same name, or a constant node's
// value) is confident; total-ish fields and file lists on a total-ish
// output are a guess the executed value later confirms or replaces. A
// folder loader that keeps its count only in the backend reports nothing
// here, and its denominator is learned from the first execution instead.
export function readThirdPartyState(sourceNode, outputName = "") {
  const unknown = { total: 0, batch: false, found: false, confident: false };
  if (!sourceNode || typeof sourceNode !== "object") return unknown;
  const outputNorm = normName(outputName);
  const widgets = Array.isArray(sourceNode.widgets) ? sourceNode.widgets : [];
  const numericWidget = (widget) => positiveCount(widget?.value);
  if (outputNorm) {
    const sameName = widgets.find((w) => w && normName(w.name) === outputNorm);
    const value = sameName ? numericWidget(sameName) : null;
    if (value != null) return { total: value, batch: false, found: true, confident: true };
  }
  const originClass = normName(sourceNode.comfyClass || sourceNode.type || "");
  const valueWidget = widgets.find((w) => w && normName(w.name) === "value");
  const looksConstant = originClass.includes("primitive")
    || originClass.includes("constant")
    || ((sourceNode.outputs || []).length <= 1 && widgets.length <= 1);
  if (valueWidget && looksConstant) {
    const value = numericWidget(valueWidget);
    if (value != null) return { total: value, batch: false, found: true, confident: true };
  }
  if (!isTotalish(outputName)) return unknown;
  for (const widget of widgets) {
    if (widget && isTotalish(widget.name)) {
      const value = numericWidget(widget);
      if (value != null) return { total: value, batch: false, found: true, confident: false };
    }
  }
  const bags = [sourceNode, sourceNode.properties];
  for (const bag of bags) {
    if (!bag || typeof bag !== "object") continue;
    let keys = [];
    try {
      keys = Object.keys(bag);
    } catch (_) {
      continue;
    }
    for (const key of keys) {
      let value;
      try {
        value = bag[key];
      } catch (_) {
        continue;
      }
      if (isTotalish(key)) {
        const count = positiveCount(value);
        if (count != null) {
          return { total: count, batch: false, found: true, confident: false };
        }
      }
      if (LISTISH_NAMES.has(normName(key)) && Array.isArray(value) && value.length > 0) {
        return { total: value.length, batch: false, found: true, confident: false };
      }
    }
  }
  return unknown;
}
