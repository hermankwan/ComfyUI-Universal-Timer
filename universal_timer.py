# © 2026 Herman Kwan | Released under the MIT License
# universal_timer.py
# Stateless Universal Timer node; all timing lives in the frontend per node instance.
# @layer backend
# @version v0.3.0.20261220.4 | @date 2026-12-20 | Executed total_count echo teaches third-party denominators

class AnyType(str):
    # Matches every ComfyUI type so passthrough can carry any data.
    def __ne__(self, other):
        return False


ANY = AnyType("*")

WORKFLOW_TYPES = ["Image", "Video", "Audio", "Prompt", "Training", "Custom"]

WORKFLOW_TYPE_TO_UNIT = {
    "Image": "IMAGES",
    "Video": "FRAMES",
    "Audio": "CLIPS",
    "Prompt": "STEPS",
    "Training": "EPOCHS",
    "Custom": "ITEMS",
}


class UniversalTimer:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "workflow_type": (WORKFLOW_TYPES, {"default": "Image"}),
                # Zero is the generic single run; the frontend owns total sources.
                "total_count": ("INT", {"default": 0, "min": 0, "max": 999999}),
            },
            "optional": {
                # Optional: wire any data through to pin execution order.
                "passthrough": (ANY,),
            },
            "hidden": {
                "unique_id": "UNIQUE_ID",
            },
        }

    RETURN_TYPES = (ANY,)
    RETURN_NAMES = ("PASSTHROUGH",)
    FUNCTION = "process"
    CATEGORY = "utils/timer"
    OUTPUT_NODE = True

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return float("nan")

    # Echo only; the frontend claims prompts and owns every clock. The
    # echoed total_count is how a wired third-party total (whose count the
    # frontend cannot read idle) teaches the counter its denominator.
    def process(self, total_count, workflow_type="Image", passthrough=None, unique_id=None):
        return {
            "result": (passthrough,),
            "ui": {
                "total_count": [total_count],
                "workflow_type": [workflow_type],
                "unit": [WORKFLOW_TYPE_TO_UNIT.get(workflow_type, "ITEMS")],
            }
        }
