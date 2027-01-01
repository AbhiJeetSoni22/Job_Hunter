"""Location cleanup shared by collection and display of older job cards."""

import re

from app.schemas.profile import COUNTRIES


def clean_location(value: str | None) -> str | None:
    """Strip card metadata, preserving countries and distinct remote options."""
    if not value:
        return None
    value = re.sub(r"^(?:Fulltime|Parttime|Intern|Contract)(?=[A-Z])", "", value.strip())
    value = re.split(
        r"(?:(?<=\))|(?<=[A-Z]{2}))(?:Full stack|Backend|Frontend|Hardware|Data science|"
        r"Engineering manager|Machine learning|DevOps|Mobile|Design)(?=$|[$\u20b9\u20ac\u00a3])",
        value,
    )[0]
    locations: dict[str, str] = {}
    for raw in value.split(" / "):
        place = " ".join(raw.split())
        if not place:
            continue
        parts = [part.strip() for part in place.split(",")]
        key = place.casefold()
        if len(parts) == 3 and parts[-1] in COUNTRIES:
            key = f"{parts[0].casefold()}:{parts[-1]}"
        locations.setdefault(key, place)
    return " / ".join(locations.values()) or None
