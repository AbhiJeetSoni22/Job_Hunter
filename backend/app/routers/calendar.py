"""Local calendar dependency for job tracking."""

from datetime import UTC, date, datetime, timedelta

from fastapi import Header


def local_today(
    x_utc_offset_minutes: int = Header(default=0, ge=-720, le=840),
) -> date:
    """Browser minutes east of UTC at request time. Add calendar days on dates."""
    return (datetime.now(UTC) + timedelta(minutes=x_utc_offset_minutes)).date()
