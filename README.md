# 🎛️ ComfyUI Universal Timer

![Version](https://img.shields.io/badge/version-0.3.0-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![ComfyUI](https://img.shields.io/badge/ComfyUI-custom%20node-orange)

<p align="center">
  <img src="assets/uni_timer.gif" alt="Universal Timer Interaction Demo" width="420"><br>
  <sub>*Switch modes to view COMPUTE, TOTAL, or ETA. Click COMPUTE to pause/resume, double-click to reset the clocks, click swatches to change colors.*</sub>
</p>

A universal batch timer for ComfyUI: real **COMPUTE / TOTAL / ETA** timing for any pipeline — image, video, audio, prompt, training, or custom. No external dependencies. Works in both the Legacy renderer and Nodes 2.0.

> 💡 **Generating image sequences with checkpoint resume?** See [ComfyUI-ImageSequencer](https://github.com/hermankwan/ComfyUI-ImageSequencer) and its ImageSeq Timer.

---

## 📌 Where to Find It

Right-click the canvas → **utils/timer** → **🎛️ Universal Timer**, or search `Universal Timer`.

An example workflow ships in `example_workflows/universal_timer_example.json` — drag it onto the canvas and queue a batch (the example presets `total_count` to `10`; a fresh node defaults to `0`, and a `0` total promotes itself to `1` on an unlinked run).

---

## 🕒 The Three Clocks

| Mode | Meaning |
|---|---|
| **COMPUTE** | True execution time only: accumulates while a claimed prompt is actually executing. Queue waiting and gaps between prompts do not count. |
| **TOTAL** | Wall clock from the first prompt's submission, including all queue waiting. |
| **ETA** | Estimated remaining time: 30% history average + 70% latest item cost, counting down inside an item. Shows `--:--:--` until the first full item completes. |

**Counting is decoupled from timing.** The counter `[ x / N ]` is a fact of the workflow: pausing COMPUTE or resetting the clocks never changes the count, and completion / rollover into a new round are decided by the count alone.

### Controls

| Zone | Interaction |
|---|---|
| Mode tabs (ETA / COMPUTE / TOTAL) | Click to switch. |
| LED digits | **Single-click** in COMPUTE pauses/resumes COMPUTE (other modes flash). **Double-click** resets **all three clocks together** (not per tab): while work is running or queued it restarts timing from zero immediately and the count keeps going; when stopped/completed/interrupted it clears clocks and count and stays at zero. |
| Color swatches | Click to change LED color; saved with the workflow. |
| Counter `[x/N]` | Display only. Gray idle `[0/N]`, blue running, green completed, yellow interrupted, red error. |

After a running reset, ETA discards the in-flight partial item as a sample and shows `--:--:--` until the next item completes in full.

---

## ⚙️ Parameters

- **`workflow_type`** — `Image / Video / Audio / Prompt / Training / Custom`, maps the counter unit to `IMAGES / FRAMES / CLIPS / STEPS / EPOCHS / ITEMS`.
- **`total_count`** — items per round (one item = one queued prompt), default `0`. Idle it shows `[ 0 / 0 ]`; queue an unlinked run while it is `0` — the default, a value you set back to `0` by hand, or a `0` restored from an old workflow — and the value itself becomes `1`, counting that single prompt as `[ 1 / 1 ]` and staying `1` afterwards (`[ 0 / 1 ]` idle). Set it manually to `N > 0` for a multi-prompt batch (`[ 0 / N ]`, counting up per prompt, excess rolls into a new round); a manually set `N > 0` is never changed for you, and setting it back to `0` by hand clears the count to `[ 0 / 0 ]` until the next unlinked run promotes it to `1` again. Changing it mid-round only changes the denominator and never interrupts timing.
- **`passthrough`** *(optional input)* / **`PASSTHROUGH`** *(output)* — any-type passthrough. Wire any data through the timer to pin its place in the data flow (e.g. just before a save node). Unconnected, the timer behaves exactly as before; old workflows open unchanged.

**Wired `total_count` links:** wire `total_count` to any INT output that reports an item count and the counter adopts it as the denominator, counting one item per queued prompt (`[ 1 / N ]`, `[ 2 / N ]`, …). That includes third-party loaders — for example a [ComfyUI-SequentialImageLoader](https://github.com/shootthesound/ComfyUI-SequentialImageLoader) `total` output — as well as the [ImageSeq Loader](https://github.com/hermankwan/ComfyUI-ImageSequencer) `TOTAL` and ImageSeq Queuer `MAX_TOTAL` outputs, and wiring through a reroute works too. The one exception is the ImageSeq Loader in `image` (batch) mode: a run shows `[ N / N ]` in running blue, then green on completion, yellow on interrupt, red on error, because a batch has no per-image progress to count; Loader `sequence` mode, Queuer `MAX_TOTAL`, and third-party totals all count per prompt. The denominator counts queued prompts, so one prompt that internally generates a batch tensor still counts as **one** item — wire a count of the prompts you will queue, not a batch size inside a single prompt.

Idle, an ImageSeq Loader / Queuer link shows `[ 0 / N ]` following the loaded sequence or the Queuer round. A third-party count that is readable from the node itself (such as a constant value) also shows `[ 0 / N ]` idle, but many loaders only know their count in the backend: then idle shows `[ 0 / 0 ]`, the first executed prompt reports the real value, and the counter shows `[ 1 / N ]` from that first frame on, retaining the learned total for later rounds until the source changes or is disconnected. The timer learns the value by executing, so do not bypass or mute it; an upstream total of `0` is not adopted as a denominator and counting continues until a positive value arrives. Disconnecting falls back to the manual `total_count` value (the promoted `1`, a manually set `N`, or a `0` that the next unlinked run will promote to `1`); a wired value is never written into the widget, and a linked run never triggers the zero promotion; connecting while interrupted or completed resets the counter and clocks to `[ 0 / N ]` (or `[ 0 / 0 ]` until the first execution, when the count cannot be read idle), ready for a new round.

---

## ✨ Behavior

- **Per-instance isolation**: every Timer node has its own state; multiple timers in one workflow and timers across workflows never share clocks or counts. Prompts are claimed by node UID, so another workflow's run never starts or stops your timer.
- **Workflow-switch survival**: switching to another workflow tab and back mid-run keeps the clocks and count running; prompts that finish while you are away still settle, so you return to the true `[ x / N ]` (green `[ N / N ]` if the round completed). A page refresh mid-run likewise restores the round.
- **Excess rollover**: queue more prompts than `total_count` and the excess automatically starts a fresh round.
- **Interrupt / error** keeps the completed count in yellow/red; the next prompt starts a fresh round.
- **Deadlock insurance**: if a claimed prompt vanishes from both queue and history with no terminal event for over 5 minutes, it is settled as interrupted — the timer never runs forever.

---

## 📦 Installation

No external Python dependencies.

**ComfyUI-Manager**: search `ComfyUI-Universal-Timer`, install, restart.
**Manual**: clone into `ComfyUI/custom_nodes` and restart.

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/hermankwan/ComfyUI-Universal-Timer
```

---

## ⚠️ FAQ

**ETA shows `--:--:--`?** No full item has completed yet in the current clock window (start of round, or right after a running reset), or a single generic run / Loader batch, which have no per-item samples. It appears after the next item completes.

**COMPUTE is much smaller than TOTAL?** That is the point: TOTAL includes queue waiting, COMPUTE does not. The gap is your waiting time.

**Multiple timers show different times?** Yes — each is independent now. Give them the same `total_count` if you want comparable rounds.

---

## 📋 Changelog

See [CHANGELOG.md](CHANGELOG.md).

## 📜 License

[MIT License](LICENSE) © Herman Kwan
