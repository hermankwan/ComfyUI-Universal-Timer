// © 2026 Herman Kwan | Released under the MIT License
// web/js/core/timer_state.js
// Pure per-instance Universal Timer state: three clocks, prompt counting, ETA.
// @layer core
// @version v0.3.0.20261220.7 | @date 2026-12-20 | ETA recompute keeps the in-frame countdown

const MAX_DISPLAY_MS = (99 * 3600 + 99 * 60 + 99) * 1000;

export const UNIT_BY_WORKFLOW_TYPE = {
  Image: "IMAGES",
  Video: "FRAMES",
  Audio: "CLIPS",
  Prompt: "STEPS",
  Training: "EPOCHS",
  Custom: "ITEMS",
};

export function unitForWorkflowType(workflowType) {
  return UNIT_BY_WORKFLOW_TYPE[workflowType] || "ITEMS";
}

// Unknown time renders as dashes; the LED view draws the minus segment.
export function formatTimerMs(ms) {
  if (ms == null || !Number.isFinite(ms)) return "--:--:--";
  if (ms <= 0) return "00:00:00";
  if (ms >= MAX_DISPLAY_MS) return "99:99:99";
  const totalSec = Math.floor(ms / 1000);
  const hh = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const ss = String(totalSec % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function safeCount(value, fallback = 0) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

// One Timer node's round state; instances never share clocks or counts.
export class UniversalTimerState {
  constructor({ total = 0, workflowType = "Image" } = {}) {
    this.workflowType = String(workflowType || "Image");
    this.manualTotal = safeCount(total, 0);
    this.linkKind = "none";
    this.linkedTotal = 0;
    this.batchMode = false;
    this.autoSingle = false;
    this._resetRound();
  }

  // Whole-table reset: manual total is set and any link source is dropped.
  reset(total = this.manualTotal) {
    this.manualTotal = safeCount(total, 0);
    this.linkKind = "none";
    this.linkedTotal = 0;
    this.batchMode = false;
    this.autoSingle = false;
    this._resetRound();
    return this;
  }

  // Round reset keeps the total source; clocks, count, and prompt sets clear.
  _resetRound() {
    this.status = "READY";
    this.completed = 0;
    this.computeBaseMs = 0;
    this.computeStartedAt = null;
    this.computePaused = false;
    this.totalBaseMs = 0;
    this.totalStartedAt = null;
    this.etaBaseMs = null;
    this.etaSetAtTotalMs = 0;
    this.smoothedItemMs = 0;
    this.lastItemTotalMs = 0;
    this.etaSampleCount = 0;
    this.etaSampleCostMs = 0;
    this.etaDiscardNextSample = false;
    this.submittedPromptIds = new Map();
    this.activePromptIds = new Set();
    this.finishedPromptIds = new Set();
    this.lastEventAt = 0;
    this.epochAt = 0;
    this.idleInterrupt = false;
    this.autoSingle = false;
    this._syncTotal();
  }

  // Loader TOTAL, Queuer MAX_TOTAL, and any third-party INT wired into
  // total_count are adopted total sources; only the Loader can be a batch.
  _hasLinkedTotal() {
    return this.linkKind !== "none";
  }

  // Effective denominator: linked total wins, then auto single, then manual.
  // A third-party total not yet read idle or executed shows zero until the
  // first execution reports it; counting itself never waits for it.
  _syncTotal() {
    if (this._hasLinkedTotal()) this.total = this.linkedTotal;
    else if (this.autoSingle) this.total = 1;
    else this.total = this.manualTotal;
    // A source that momentarily reads empty (restore, Loader not yet
    // reloaded) must never shrink the denominator below work already
    // done: [ 4 / 0 ] is not a state. The floor lifts when the source
    // reports its real total again.
    if (this.completed > 0) this.total = Math.max(this.total, this.completed);
    return this.total;
  }

  // Double-click resets all three clocks only; counting is decoupled and continues.
  manualReset(now = Date.now()) {
    const inFlight = this.status === "RUNNING"
      && (this.activePromptIds.size > 0 || this.submittedPromptIds.size > 0);
    if (!inFlight) {
      const epochAt = now;
      this._resetRound();
      this.epochAt = epochAt;
      return false;
    }
    this.computeBaseMs = 0;
    this.computePaused = false;
    this.computeStartedAt = this.activePromptIds.size > 0 ? now : null;
    this.totalBaseMs = 0;
    this.totalStartedAt = now;
    this.etaBaseMs = null;
    this.etaSetAtTotalMs = 0;
    this.smoothedItemMs = 0;
    this.lastItemTotalMs = 0;
    this.etaSampleCount = 0;
    this.etaSampleCostMs = 0;
    // The in-flight item is a partial sample after reset, so ETA discards it.
    this.etaDiscardNextSample = true;
    // Queued prompts keep counting; their wait counts from the reset.
    for (const id of this.submittedPromptIds.keys()) {
      this.submittedPromptIds.set(id, now);
    }
    this.epochAt = now;
    this.lastEventAt = now;
    return true;
  }

  get unit() {
    return unitForWorkflowType(this.workflowType);
  }

  isRunning() {
    return this.status === "RUNNING";
  }

  // Manual total edits never rewrite a linked denominator.
  setManualTotal(total, now = Date.now()) {
    this.manualTotal = safeCount(total, this.manualTotal);
    if (this.linkKind === "none") {
      if (this.manualTotal === 0) {
        const inFlight = this.isRunning()
          && (this.activePromptIds.size > 0 || this.submittedPromptIds.size > 0);
        if (inFlight) {
          // Zeroing mid-run keeps timing; the count display returns to zero.
          this.completed = 0;
          this.autoSingle = false;
        } else {
          this._resetRound();
        }
      } else {
        this.autoSingle = false;
      }
      this._syncTotal();
      if (this.etaBaseMs != null) this._recomputeEta(now);
    }
    return this.total;
  }

  // Legacy alias: denominator edits are manual total edits.
  setTotal(total, now = Date.now()) {
    return this.setManualTotal(total, now);
  }

  // A new total connection adopts its source; manual connects reset finished
  // rounds. A null total means the source could not be read idle: a restore
  // re-adopting the same kind keeps the learned denominator, anything else
  // waits at zero for the first execution to report it.
  connectTotal(kind, { total = 0, batch = false, userAction = false } = {}) {
    const nextKind = kind === "loader" || kind === "queuer" ? kind : "other";
    if (total == null) {
      if (nextKind !== this.linkKind) this.linkedTotal = 0;
    } else {
      this.linkedTotal = safeCount(total, 0);
    }
    this.linkKind = nextKind;
    // Only a Loader image batch is a batch; every other source counts per prompt.
    this.batchMode = this.linkKind === "loader" && Boolean(batch);
    this.autoSingle = false;
    if (userAction && this._roundFinished()) {
      this._resetRound();
    } else {
      this._syncTotal();
    }
    return this.total;
  }

  // Linked source changes move the denominator only, never the clocks.
  followLinkedTotal(total, batch = this.batchMode) {
    if (!this._hasLinkedTotal()) return this.total;
    this.linkedTotal = safeCount(total, 0);
    this.batchMode = this.linkKind === "loader" && Boolean(batch);
    this._syncTotal();
    if (this._roundFinished()) {
      this.completed = Math.min(this.completed, this.total);
    }
    return this.total;
  }

  // The executed total_count value is the ground truth for a third-party
  // source whose count cannot be read idle: the backend echoes it back on
  // every prompt, so the first frame already shows [ 1 / N ]. A zero,
  // negative, or non-numeric value is not a denominator and is ignored;
  // counting continues until a positive value arrives. The widget value
  // is never written. Returns true when the denominator changed.
  adoptExecutedTotal(total, now = Date.now()) {
    if (this.linkKind !== "other") return false;
    const value = Math.floor(Number(total));
    if (!Number.isFinite(value) || value <= 0) return false;
    const changed = value !== this.linkedTotal;
    this.linkedTotal = value;
    this.autoSingle = false;
    this._syncTotal();
    if (this._roundFinished()) {
      this.completed = Math.min(this.completed, this.total);
    } else if (this.isRunning()
      && this.completed >= this.total
      && this.submittedPromptIds.size === 0
      && this.activePromptIds.size === 0) {
      // The denominator arrived after the last prompt already finished.
      this._settle("COMPLETED", now);
    } else if (this.etaBaseMs != null || this.smoothedItemMs > 0) {
      this._recomputeEta(now);
    }
    return changed;
  }

  // Disconnecting falls back to the manual total; running rounds keep timing.
  disconnectTotal({ userAction = false } = {}) {
    const wasLinked = this.linkKind !== "none";
    this.linkKind = "none";
    this.linkedTotal = 0;
    this.batchMode = false;
    if (!wasLinked) {
      this._syncTotal();
      return this.total;
    }
    if (this.isRunning()) {
      this.autoSingle = this.manualTotal === 0;
      this._syncTotal();
    } else if (userAction) {
      this._resetRound();
    } else {
      // Restore-time topology changes preserve status, count, and clocks.
      this.autoSingle = false;
      this._syncTotal();
    }
    return this.total;
  }

  setWorkflowType(workflowType) {
    this.workflowType = String(workflowType || "Image");
    return this.unit;
  }

  computeMs(now = Date.now()) {
    let ms = this.computeBaseMs;
    if (this.computeStartedAt != null && !this.computePaused) {
      ms += Math.max(0, now - this.computeStartedAt);
    }
    return ms;
  }

  totalMs(now = Date.now()) {
    let ms = this.totalBaseMs;
    if (this.totalStartedAt != null) ms += Math.max(0, now - this.totalStartedAt);
    return ms;
  }

  // ETA stays unknown before the first completion and throughout a batch.
  etaMs(now = Date.now()) {
    if (this.total <= 0 || this.etaBaseMs == null) return null;
    if (this.batchMode && this.status !== "COMPLETED") return null;
    if (this.completed >= this.total) return 0;
    const elapsed = Math.max(0, this.totalMs(now) - this.etaSetAtTotalMs);
    return Math.max(0, this.etaBaseMs - elapsed);
  }

  displayMs(mode = "COMPUTE", now = Date.now()) {
    if (mode === "TOTAL") return this.totalMs(now);
    if (mode === "ETA") return this.etaMs(now);
    return this.computeMs(now);
  }

  // Batch and auto-single rounds show full count; color carries the status.
  displayText() {
    if (this.status === "READY") return `0 / ${this.total}`;
    if (this.status === "COMPLETED") return `${this.total} / ${this.total}`;
    if (this.batchMode || this.autoSingle) return `${this.total} / ${this.total}`;
    if (this.status === "INTERRUPT" || this.status === "ERROR") {
      return `${this.completed} / ${this.total}`;
    }
    // A third-party total not yet learned shows the item in flight over
    // an unknown denominator until the first execution reports it;
    // [ x / 0 ] is never displayed.
    if (this.total <= 0) {
      const shown = this.linkKind === "other" ? this.completed + 1 : this.completed;
      return shown > 0 ? `${shown} / --` : "0 / 0";
    }
    return `${Math.min(this.total, this.completed + 1)} / ${this.total}`;
  }

  _roundFinished() {
    return this.status === "COMPLETED" || this.status === "INTERRUPT" || this.status === "ERROR";
  }

  // A finished round rolls over: the next claimed prompt starts a fresh round.
  _beginRoundIfNeeded(now, submittedAt = 0) {
    // An interrupted partial round resumes in place: the next submission
    // is the checkpoint-resume frame, not a fresh round, so the count
    // continues from the completed items. The interrupt gap is excluded
    // because _settle froze TOTAL into totalBaseMs.
    if (this.status === "INTERRUPT" && this.idleInterrupt
        && this.completed > 0 && this.completed < this.total) {
      this.status = "RUNNING";
      if (this.totalStartedAt == null) this.totalStartedAt = now;
      return;
    }
    if (this._roundFinished()) {
      const leftover = this.submittedPromptIds;
      const finished = this.finishedPromptIds;
      this._resetRound();
      this.submittedPromptIds = leftover;
      this.finishedPromptIds = finished;
    }
    if (this.status !== "RUNNING") {
      if (this.linkKind === "other") {
        // A third-party round counts per prompt against the wired total,
        // learned idle when readable and from execution otherwise; the
        // manual value is never promoted or written while wired.
        this.autoSingle = false;
        this._syncTotal();
      } else if (this.linkKind === "none" && this.manualTotal === 0) {
        // Herman's rule: any unlinked zero total becomes a manual one on
        // run, whether it is the default, set back to zero by hand, or
        // restored from an old workflow; the one is retained from then on.
        this.manualTotal = 1;
        this.autoSingle = false;
        this._syncTotal();
      }
      this.status = "RUNNING";
      if (this.totalStartedAt == null) {
        this.totalStartedAt = submittedAt > 0 ? Math.max(submittedAt, this.epochAt) : now;
      }
    }
  }

  // Graceful Stop finishes the current frame and submits nothing more, so
  // no terminal event ever arrives for the items that never ran. When the
  // host queue is provably empty and nothing is in flight, settle as
  // INTERRUPT at the completed count instead of showing the next item
  // ([ 5 / 5 ] for a fifth prompt that was never submitted). A later
  // submission resumes the same round, so a long dispatch gap is harmless.
  settleIdleInterrupt(now = Date.now()) {
    if (this.status !== "RUNNING") return false;
    if (this.activePromptIds.size > 0 || this.submittedPromptIds.size > 0) return false;
    if (this.total <= 0 || this.completed <= 0 || this.completed >= this.total) return false;
    if (now - this.lastEventAt < 2000) return false;
    this._settle("INTERRUPT", now);
    this.idleInterrupt = true;
    this.lastEventAt = now;
    return true;
  }

  // Submission starts TOTAL so queue waiting is included in the wall clock.
  promptSubmitted(promptId, now = Date.now()) {
    now = Math.max(now, this.epochAt);
    const id = String(promptId || "");
    if (!id || this.finishedPromptIds.has(id)) return false;
    this._beginRoundIfNeeded(now);
    if (!this.submittedPromptIds.has(id)) this.submittedPromptIds.set(id, now);
    this.lastEventAt = now;
    return true;
  }

  // COMPUTE only accumulates while a claimed prompt is actually executing.
  promptStarted(promptId, now = Date.now()) {
    now = Math.max(now, this.epochAt);
    const id = String(promptId || "");
    if (!id || this.finishedPromptIds.has(id)) return false;
    this._beginRoundIfNeeded(now, this.submittedPromptIds.get(id) || 0);
    if (!this.submittedPromptIds.has(id)) this.submittedPromptIds.set(id, now);
    this.activePromptIds.add(id);
    if (this.computeStartedAt == null && !this.computePaused) {
      this.computeStartedAt = now;
    }
    this.lastEventAt = now;
    return true;
  }

  // Terminal settlement for one claimed prompt; outcome is success, error, or interrupt.
  promptFinished(promptId, outcome = "success", now = Date.now()) {
    now = Math.max(now, this.epochAt);
    const id = String(promptId || "");
    if (!id || this.finishedPromptIds.has(id)) return false;
    const wasTracked = this.submittedPromptIds.has(id) || this.activePromptIds.has(id);
    if (!wasTracked && this.status !== "RUNNING") return false;
    this.submittedPromptIds.delete(id);
    this.activePromptIds.delete(id);
    this.finishedPromptIds.add(id);
    if (this.finishedPromptIds.size > 256) {
      this.finishedPromptIds.delete(this.finishedPromptIds.keys().next().value);
    }
    this.lastEventAt = now;
    if (this.activePromptIds.size === 0 && this.computeStartedAt != null) {
      this.computeBaseMs += Math.max(0, now - this.computeStartedAt);
      this.computeStartedAt = null;
    }
    if (outcome === "success") {
      if (this.batchMode) {
        // One batch prompt covers the whole Loader sequence at once.
        this.completed = this.total;
        this._settle("COMPLETED", now);
      } else if (this.total <= 0 && this.linkKind !== "none" && this.linkKind !== "other") {
        // A Loader or Queuer round with no items settles empty at once.
        this.completed = 0;
        this._settle("COMPLETED", now);
      } else {
        if (this.total <= 0 && this.linkKind === "none") {
          // A round zeroed mid-run settles as the single generic prompt.
          this.autoSingle = true;
          this._syncTotal();
        }
        this.completed += 1;
        this._refreshEta(now);
        // A third-party denominator not yet learned never settles the
        // round early; the executed value decides completion when it lands.
        if (this.total > 0 && this.completed >= this.total) {
          this._settle("COMPLETED", now);
        }
      }
    } else {
      this._settle(outcome === "error" ? "ERROR" : "INTERRUPT", now);
    }
    return true;
  }

  _settle(status, now) {
    this.status = status;
    this.totalBaseMs = this.totalMs(now);
    this.totalStartedAt = null;
    this.computeBaseMs = this.computeMs(now);
    this.computeStartedAt = null;
    this.computePaused = false;
    if (status === "COMPLETED") {
      this.etaBaseMs = 0;
      this.etaSetAtTotalMs = this.totalBaseMs;
    }
    // Leftover queued prompts keep their submit time for the next round.
    this.activePromptIds.clear();
  }

  // ETA samples only fully completed items inside the current clock window.
  _refreshEta(now = Date.now()) {
    const totalMs = this.totalMs(now);
    if (this.etaDiscardNextSample) {
      this.etaDiscardNextSample = false;
      this.lastItemTotalMs = totalMs;
      this.etaBaseMs = null;
      return;
    }
    if (totalMs <= 0) return;
    const cost = this.lastItemTotalMs > 0 && totalMs > this.lastItemTotalMs
      ? totalMs - this.lastItemTotalMs
      : totalMs / Math.max(1, this.completed);
    this.lastItemTotalMs = totalMs;
    this.etaSampleCount += 1;
    this.etaSampleCostMs += cost;
    const average = this.etaSampleCostMs / this.etaSampleCount;
    // History average weighted 30 percent, latest item cost 70 percent.
    this.smoothedItemMs = average * 0.3 + cost * 0.7;
    this._recomputeEta(now, true);
  }

  // Re-derive the base after a denominator change without losing the
  // time already spent inside the current item: the estimate anchor
  // stays where the last sample set it, so the countdown continues
  // instead of jumping back up by the in-frame elapsed time. A fresh
  // sample passes freshSample because its anchor is the sample itself.
  _recomputeEta(now = Date.now(), freshSample = false) {
    if (this.total <= 0 || this.smoothedItemMs <= 0) return;
    const totalMs = this.totalMs(now);
    const remaining = Math.max(0, this.total - this.completed);
    if (freshSample) this.etaSetAtTotalMs = totalMs;
    // etaMs subtracts the elapsed time since the anchor; folding it
    // into the base here as well would double-count it.
    this.etaBaseMs = Math.min(
      MAX_DISPLAY_MS,
      Math.round(this.smoothedItemMs * remaining),
    );
  }

  // Manual pause excludes away time from COMPUTE only; TOTAL keeps running.
  pauseCompute(now = Date.now()) {
    if (this.computePaused) return false;
    if (this.computeStartedAt != null) {
      this.computeBaseMs += Math.max(0, now - this.computeStartedAt);
      this.computeStartedAt = null;
    }
    this.computePaused = true;
    return true;
  }

  resumeCompute(now = Date.now()) {
    if (!this.computePaused) return false;
    this.computePaused = false;
    if (this.activePromptIds.size > 0) this.computeStartedAt = now;
    return true;
  }

  toggleComputePause(now = Date.now()) {
    return this.computePaused ? this.resumeCompute(now) : this.pauseCompute(now);
  }

  // Plain snapshot for the view layer and debugging.
  snapshot(now = Date.now()) {
    return {
      status: this.status,
      workflowType: this.workflowType,
      unit: this.unit,
      completed: this.completed,
      total: this.total,
      manualTotal: this.manualTotal,
      linkedTotal: this.linkedTotal,
      linkKind: this.linkKind,
      batchMode: this.batchMode,
      displayText: this.displayText(),
      computeMs: this.computeMs(now),
      totalMs: this.totalMs(now),
      etaMs: this.etaMs(now),
      computePaused: this.computePaused,
      activePrompts: this.activePromptIds.size,
      submittedPrompts: this.submittedPromptIds.size,
    };
  }

  // Full round state for session survival: workflow switches destroy and
  // recreate node objects, so the round must outlive the node that shows it.
  serialize() {
    return {
      workflowType: this.workflowType,
      manualTotal: this.manualTotal,
      linkKind: this.linkKind,
      linkedTotal: this.linkedTotal,
      batchMode: this.batchMode,
      autoSingle: this.autoSingle,
      status: this.status,
      completed: this.completed,
      computeBaseMs: this.computeBaseMs,
      computeStartedAt: this.computeStartedAt,
      computePaused: this.computePaused,
      totalBaseMs: this.totalBaseMs,
      totalStartedAt: this.totalStartedAt,
      etaBaseMs: this.etaBaseMs,
      etaSetAtTotalMs: this.etaSetAtTotalMs,
      smoothedItemMs: this.smoothedItemMs,
      lastItemTotalMs: this.lastItemTotalMs,
      etaSampleCount: this.etaSampleCount,
      etaSampleCostMs: this.etaSampleCostMs,
      etaDiscardNextSample: this.etaDiscardNextSample,
      submittedPromptIds: [...this.submittedPromptIds.entries()],
      activePromptIds: [...this.activePromptIds],
      finishedPromptIds: [...this.finishedPromptIds],
      lastEventAt: this.lastEventAt,
      idleInterrupt: this.idleInterrupt,
      epochAt: this.epochAt,
    };
  }

  // Restore a serialized round; absolute clock anchors keep away time counted.
  static restore(data) {
    if (!data || typeof data !== "object") return null;
    const state = new UniversalTimerState({
      total: safeCount(data.manualTotal, 0),
      workflowType: data.workflowType || "Image",
    });
    state.linkKind = ["loader", "queuer", "other"].includes(data.linkKind)
      ? data.linkKind : "none";
    state.linkedTotal = safeCount(data.linkedTotal, 0);
    state.batchMode = state.linkKind === "loader" && Boolean(data.batchMode);
    // Auto-single is an unlinked state; a linked round always uses its total.
    state.autoSingle = state.linkKind === "none" && Boolean(data.autoSingle);
    state.status = ["READY", "RUNNING", "COMPLETED", "INTERRUPT", "ERROR"].includes(data.status)
      ? data.status : "READY";
    state.completed = safeCount(data.completed, 0);
    const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
    state.computeBaseMs = Math.max(0, num(data.computeBaseMs));
    state.computeStartedAt = data.computeStartedAt == null ? null : num(data.computeStartedAt);
    state.computePaused = Boolean(data.computePaused);
    state.totalBaseMs = Math.max(0, num(data.totalBaseMs));
    state.totalStartedAt = data.totalStartedAt == null ? null : num(data.totalStartedAt);
    state.etaBaseMs = data.etaBaseMs == null ? null : Math.max(0, num(data.etaBaseMs));
    state.etaSetAtTotalMs = Math.max(0, num(data.etaSetAtTotalMs));
    state.smoothedItemMs = Math.max(0, num(data.smoothedItemMs));
    state.lastItemTotalMs = Math.max(0, num(data.lastItemTotalMs));
    state.etaSampleCount = safeCount(data.etaSampleCount, 0);
    state.etaSampleCostMs = Math.max(0, num(data.etaSampleCostMs));
    state.etaDiscardNextSample = Boolean(data.etaDiscardNextSample);
    state.submittedPromptIds = new Map(
      (Array.isArray(data.submittedPromptIds) ? data.submittedPromptIds : [])
        .filter((e) => Array.isArray(e) && e[0] != null)
        .map(([id, at]) => [String(id), num(at)]),
    );
    state.activePromptIds = new Set(
      (Array.isArray(data.activePromptIds) ? data.activePromptIds : []).map(String),
    );
    state.finishedPromptIds = new Set(
      (Array.isArray(data.finishedPromptIds) ? data.finishedPromptIds : []).map(String),
    );
    state.lastEventAt = num(data.lastEventAt);
    state.idleInterrupt = Boolean(data.idleInterrupt);
    state.epochAt = num(data.epochAt);
    state._syncTotal();
    return state;
  }
}

const MAX_SESSION_ENTRIES = 64;

// Session registry keyed by node UID: a workflow switch destroys the node
// object and recreates it on return, so round state and prompt claiming live
// here, detached from any one node instance, until the page session ends.
export class TimerSessionRegistry {
  constructor() {
    this.entries = new Map();
  }

  // Existing entry for a UID, or a fresh one built by the factory.
  getOrCreate(uid, createState) {
    const key = String(uid || "");
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        uid: key,
        state: createState(),
        nodeId: null,
        attachedNode: null,
        linkSignature: null,
        lastInferredTotal: null,
        terminals: new Map(),
        candidateStarts: new Map(),
        lastDeadlockCheck: 0,
        lastPersistAt: 0,
        touchedAt: Date.now(),
      };
      this.entries.set(key, entry);
      this._prune();
    }
    entry.touchedAt = Date.now();
    return entry;
  }

  // True when the entry is still shown by a live node elsewhere; a same-UID
  // copy must then start fresh instead of stealing the running round. A
  // stale attachment whose node already left its graph (a switch that never
  // fired onRemoved) is not live, so the round can still be readopted.
  isAttachedElsewhere(entry, node) {
    const attached = entry?.attachedNode;
    if (!attached || attached === node || !attached.graph
      || attached._utimerDisposed) {
      return false;
    }
    const nodes = attached.graph._nodes || attached.graph.nodes;
    if (Array.isArray(nodes)) return nodes.includes(attached);
    return true;
  }

  attach(entry, node) {
    entry.attachedNode = node;
    entry.nodeId = node?.id ?? entry.nodeId;
    entry.touchedAt = Date.now();
    return entry;
  }

  // A recreated node is set up from nodeCreated, before configure restores
  // its saved properties, so it first binds a fresh entry under a generated
  // UID. The saved UID seen at configure time decides the real binding: a
  // detached round registered under it is adopted (workflow switch back,
  // undo), a round still shown by a live node means this node is a copy and
  // keeps its fresh entry, and no registered round (page refresh) rekeys
  // the fresh entry so stored state can be restored under the saved UID.
  resolveConfiguredUid(currentEntry, uid, node) {
    const key = String(uid || "");
    if (!currentEntry || !key || currentEntry.uid === key) {
      return { entry: currentEntry, adopted: false, copy: false };
    }
    const existing = this.entries.get(key);
    if (existing && existing !== currentEntry) {
      if (this.isAttachedElsewhere(existing, node)) {
        return { entry: currentEntry, adopted: false, copy: true };
      }
      if (this.entries.get(currentEntry.uid) === currentEntry) {
        this.entries.delete(currentEntry.uid);
      }
      this.attach(existing, node);
      return { entry: existing, adopted: true, copy: false };
    }
    this.rekey(currentEntry, key);
    return { entry: currentEntry, adopted: false, copy: false };
  }

  // Move an entry to a reconciled UID, unless that UID already has a round.
  rekey(entry, uid) {
    const key = String(uid || "");
    if (!entry || !key || entry.uid === key) return entry;
    if (this.entries.has(key)) return entry;
    this.entries.delete(entry.uid);
    entry.uid = key;
    this.entries.set(key, entry);
    return entry;
  }

  // Detach keeps the round alive and claimable while its workflow is away.
  detach(entry, node) {
    if (entry && entry.attachedNode === node) entry.attachedNode = null;
    if (entry) entry.touchedAt = Date.now();
  }

  // Drop oldest detached idle entries so deleted nodes cannot grow the map.
  _prune() {
    if (this.entries.size <= MAX_SESSION_ENTRIES) return;
    const droppable = [...this.entries.values()]
      .filter((e) => !e.attachedNode && e.state.status === "READY" && e.state.completed === 0)
      .sort((a, b) => a.touchedAt - b.touchedAt);
    for (const entry of droppable) {
      if (this.entries.size <= MAX_SESSION_ENTRIES) break;
      this.entries.delete(entry.uid);
    }
  }
}
