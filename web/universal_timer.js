// © 2026 Herman Kwan | Released under the MIT License
// web/universal_timer.js
// Extension entry: registers the Universal Timer node controller.
// @layer controller
// @version v0.3.0.20261219.2 | @date 2026-12-19 | Stage 2 dombox owns initial and restored node size

import { app } from "/scripts/app.js";
import { setupUniversalTimerNode } from "./js/timer_logic.js";

app.registerExtension({
  name: "UniversalTimer",
  nodeCreated(node) {
    if (node.comfyClass !== "UniversalTimer") return;
    // Dombox applies the initial size to fresh nodes and keeps saved sizes.
    setupUniversalTimerNode(node);
  },
  loadedGraphNode(node) {
    if (node.comfyClass !== "UniversalTimer") return;
    setupUniversalTimerNode(node);
  },
});
