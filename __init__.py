# © 2026 Herman Kwan | Released under the MIT License
# __init__.py
# Registers the Universal Timer node and its web directory.
# @layer backend
# @version v0.3.0.20261219.1 | @date 2026-12-19 | Stage 1 version aligned at 0.3.0
# Copyright (c) 2026 Herman Kwan. Licensed under the MIT License.

__version__ = "0.3.0"

from .universal_timer import UniversalTimer

NODE_CLASS_MAPPINGS = {"UniversalTimer": UniversalTimer}
NODE_DISPLAY_NAME_MAPPINGS = {"UniversalTimer": "🎛️ Universal Timer"}

WEB_DIRECTORY = "./web"

__all__ = [
    "NODE_CLASS_MAPPINGS",
    "NODE_DISPLAY_NAME_MAPPINGS",
    "WEB_DIRECTORY",
    "__version__",
]
