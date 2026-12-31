"""Compare only explicit remote regions. A city is not a residency rule."""
import uuid

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.models.candidate_profile import CandidateProfile
from app.models.job import Job
from app.schemas.profile import COUNTRIES, LocationCheck, LocationStatus


def work_country(db: Session, user_id: uuid.UUID | str) -> str | None:
    return db.scalar(
        select(CandidateProfile.work_country).where(CandidateProfile.user_id == user_id)
    )


def remote_region() -> ColumnElement[str]:
    """Read a single Remote (XX) token, including legacy 'FulltimeRemote (IN)'.

    Do not guess from the city, currency, free text or a multi-region list.
    Use the same SQL projection for filtering and presentation.
    """
    location = func.regexp_replace(func.lower(Job.location), r"^(fulltime|intern|parttime|contract)remote", "remote")
    country = func.upper(func.substring(location, r"\mremote\s*\(([a-z]{2})\)"))
    return case(
        (country.in_(COUNTRIES) & ~location.regexp_match(r"remote.*remote"), country),
        else_=None,
    )


def location_check(country: str | None, region: str | None) -> LocationCheck:
    status: LocationStatus
    if not country:
        status = "setup"
    elif not region:
        status = "unknown"
    else:
        status = "match" if country == region else "review"
    return LocationCheck(status=status, remote_country=region)
