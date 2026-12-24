# Changelog

## 0.3.1

### Fixed
- A graceful stop that settles with the queue empty now behaves like a hard interrupt: the next prompt starts a fresh round in count and clocks instead of continuing the interrupted round.

## 0.3.0

### Added
- Optional any-type `passthrough` input with `PASSTHROUGH` output: wire any data through the timer to pin its place in the data flow; unconnected behavior and old workflows are unchanged.
- Example workflow (`example_workflows/universal_timer_example.json`) and English guide in the README.

### Changed
- Per-instance state: multiple timers and multiple workflows no longer share one clock; prompts are claimed by node UID, so other workflows never start or stop your timer.
- COMPUTE accumulates only claimed prompts' true execution time; TOTAL starts at submit time and includes queue waiting.
- ETA counts down inside an item and shows `--:--:--` before the first full completion.
- Timing and counting are decoupled: pausing COMPUTE or resetting the clocks never changes the count `[ x / N ]`; completion and excess rollover are decided by the count alone.
- Double-click resets all three clocks together (not per tab): while work is running or queued it restarts timing from zero immediately and counting continues; when stopped, completed, or interrupted it clears clocks and count and stays at zero. ETA discards the in-flight partial item after a running reset.
- Panel rebuilt as a DOM widget with SVG LED: Legacy and Nodes 2.0 renderers, hot switching, stretch-following height; initial size 290×245, with mode-tab/LED spacing matched to the ImageSeq Timer.
- Excess queued prompts roll into a fresh round automatically.
- `total_count` defaults to `0`: idle `[ 0 / 0 ]`, and any unlinked run at `0` — the default, a value set back to `0` by hand, or a `0` restored from an old workflow — promotes the value itself to `1` (`[ 1 / 1 ]`, retained as a manual `1` afterwards). A manually set `N > 0` keeps multi-prompt batch counting and is never rewritten; setting it back to `0` by hand clears the count to `[ 0 / 0 ]` until the next unlinked run promotes it again. Linked runs never write the widget or trigger the promotion.
- Wiring `total_count` to an ImageSeq Loader `TOTAL` output adopts the Loader sequence count: idle `[ 0 / N ]` follows the sequence, an `image` batch run shows `[ N / N ]` (blue running, green completed, yellow interrupted, red error), and `sequence` mode counts per prompt. Disconnecting falls back to the manual value (promoted `1`, manual `N`, or a `0` the next unlinked run promotes); connecting while interrupted or completed resets counter and clocks to `[ 0 / N ]`.
- Wiring `total_count` to an ImageSeq Queuer `MAX_TOTAL` output likewise adopts the Queuer round total: idle `[ 0 / N ]` follows the round and counting advances per prompt. Loader `TOTAL` in `image` mode remains the only batch (`[ N / N ]`) source.
- Wiring `total_count` to any third-party INT total (for example a ComfyUI-SequentialImageLoader `total` output, reroutes included) adopts it as the denominator and counts per prompt. A count readable from the source node shows `[ 0 / N ]` idle; a backend-only count shows `[ 0 / 0 ]` idle and is learned from the first executed prompt, which already displays `[ 1 / N ]`, then retained for later rounds. An upstream `0` is not adopted, disconnecting falls back to the manual value, and connecting while interrupted or completed resets to `[ 0 / N ]`.
- Rounds survive workflow switches: state lives in a session registry keyed by node UID with global prompt claiming, so switching tabs mid-run and back keeps clocks and count continuous and completions that arrive while away still settle; a page refresh mid-run restores the round from session storage.

### Removed
- Backend global state, master-node exclusivity, and the reset route; the backend node is stateless.
- Per-`workflow_type` deadlock timeout table, replaced by a queue/history absence check.

## 0.2.3
- Triple timing modes ETA / TOTAL alongside COMPUTE; smart ETA 30/70 blend; color-coded counter; click interactions.

## 0.2.2
- Multi-timer sync, neon glow, node resizing fix.

## 0.2.1
- Dynamic deadlock fallback; unified interrupt display.

## 0.2.0
- Modular rewrite, batch tracking, state isolation.

## 0.1.0
- Initial release.
