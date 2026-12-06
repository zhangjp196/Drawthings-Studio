"""Draw Things connection-level generation options shared by API and client."""

import math

# Names understood by drawthings-py 0.4.x's FlatBuffer serializer.
SAMPLERS = frozenset(
    (
        "DPMPP2MKarras",
        "EulerA",
        "DDIM",
        "PLMS",
        "DPMPPSDEKarras",
        "UniPC",
        "LCM",
        "EulerASubstep",
        "DPMPPSDESubstep",
        "TCD",
        "EulerATrailing",
        "DPMPPSDETrailing",
        "DPMPP2MAYS",
        "EulerAAYS",
        "DPMPPSDEAYS",
        "DPMPP2MTrailing",
        "DDIMTrailing",
        "UniPCTrailing",
        "UniPCAYS",
        "TCDTrailing",
    )
)


# Tile dimensions are pixel values; the SDK encodes them in units of 64 pixels.
_TILE_GROUPS = ("decoding", "diffusion")
_TILE_DEFAULTS = {"decoding": (640, 640, 128), "diffusion": (1024, 1024, 128)}
_PERFORMANCE_FLAGS = ("tiled_decoding", "tiled_diffusion", "tea_cache")
_TILE_KEYS = tuple(
    f"{group}_tile_{part}" for group in _TILE_GROUPS for part in ("width", "height", "overlap")
)


def _validate_tile_relationships(values, defaults=None):
    for group in _TILE_GROUPS:
        width, height, overlap = (
            values.get(f"{group}_tile_{part}") for part in ("width", "height", "overlap")
        )
        if defaults is not None:
            width = defaults[group][0] if width is None else width
            height = defaults[group][1] if height is None else height
            overlap = defaults[group][2] if overlap is None else overlap
        if overlap is not None and any(size is not None and overlap >= size for size in (width, height)):
            raise ValueError(f"{group} tile overlap must be smaller than width and height")


def validate_generation_options(value):
    """Validate and normalize API options. Empty object resets connection overrides."""
    if not isinstance(value, dict):
        raise ValueError("generation options must be an object")
    unknown = set(value) - {
        "loras",
        "seed",
        "guidance",
        "strength",
        "sampler",
        *_PERFORMANCE_FLAGS,
        *_TILE_KEYS,
    }
    if unknown:
        raise ValueError(f"unknown generation options: {', '.join(sorted(unknown))}")
    result = {}
    for key in _PERFORMANCE_FLAGS:
        if key in value:
            if not isinstance(value[key], bool):
                raise ValueError(f"{key} must be a boolean")
            result[key] = value[key]
    for key in _TILE_KEYS:
        if key in value:
            number = value[key]
            low, high = (0, 4032) if key.endswith("overlap") else (64, 4096)
            if (
                isinstance(number, bool)
                or not isinstance(number, int)
                or not low <= number <= high
                or number % 64
            ):
                raise ValueError(f"{key} must be a multiple of 64 between {low} and {high}")
            result[key] = number
    _validate_tile_relationships(result)
    for key, low, high in (("guidance", 0, 50), ("strength", 0, 1)):
        if key in value:
            number = value[key]
            if (
                isinstance(number, bool)
                or not isinstance(number, (int, float))
                or not math.isfinite(number)
                or not low <= number <= high
            ):
                raise ValueError(f"{key} must be a number between {low} and {high}")
            result[key] = float(number)
    if "seed" in value:
        seed = value["seed"]
        if isinstance(seed, bool) or not isinstance(seed, int) or not -1 <= seed <= 4294967295:
            raise ValueError("seed must be an integer between -1 and 4294967295")
        result["seed"] = seed
    if "sampler" in value:
        sampler = value["sampler"]
        if not isinstance(sampler, str) or sampler not in SAMPLERS:
            raise ValueError("unsupported sampler")
        result["sampler"] = sampler
    if "loras" in value:
        loras = value["loras"]
        if not isinstance(loras, list):
            raise ValueError("loras must be an array")
        result["loras"] = []
        seen = set()
        for lora in loras:
            if not isinstance(lora, dict) or set(lora) - {"file", "weight"}:
                raise ValueError("each LoRA must have file and optional weight")
            name = lora.get("file")
            weight = lora.get("weight", 1.0)
            if not isinstance(name, str) or not name.strip():
                raise ValueError("LoRA file must be a nonempty string")
            name = name.strip()
            if name in seen:
                raise ValueError("duplicate LoRA file")
            if (
                isinstance(weight, bool)
                or not isinstance(weight, (int, float))
                or not math.isfinite(weight)
                or not -2 <= weight <= 2
            ):
                raise ValueError("LoRA weight must be a number between -2 and 2")
            seen.add(name)
            result["loras"].append({"file": name, "weight": float(weight)})
    return result


def apply_generation_options(cfg, options):
    """Add user LoRAs to preset LoRAs, overriding entries with the same file."""
    options = options or {}
    # Check partial overrides against the preset without reading missing GenConfig keys:
    # its __getitem__ inserts SDK defaults, whose tile values are FlatBuffer units.
    present = set(cfg)
    effective = {
        key: options[key] if key in options else cfg[key]
        for key in _TILE_KEYS
        if key in options or key in present
    }
    for group in _TILE_GROUPS:
        if any(key.startswith(f"{group}_tile_") for key in options):
            group_values = {
                key: value for key, value in effective.items() if key.startswith(f"{group}_tile_")
            }
            _validate_tile_relationships(group_values, _TILE_DEFAULTS)
    for key in ("seed", "guidance", "strength", "sampler", *_PERFORMANCE_FLAGS, *_TILE_KEYS):
        if key in options:
            cfg[key] = options[key]
    if options.get("loras"):
        existing = list(cfg.get("loras") or [])
        by_file = {entry["file"]: index for index, entry in enumerate(existing) if entry.get("file")}
        for lora in options["loras"]:
            if lora["file"] in by_file:
                existing[by_file[lora["file"]]] = {**existing[by_file[lora["file"]]], **lora}
            else:
                existing.append(dict(lora))
        cfg["loras"] = existing
