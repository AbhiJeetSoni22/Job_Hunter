"""Compare explicit remote regions. A city is not a residency rule."""

from sqlalchemy import case, func, literal
from sqlalchemy.sql.elements import ColumnElement

from app.models.job import Job
from app.schemas.profile import COUNTRIES, LocationCheck, LocationStatus


def remote_region() -> ColumnElement[str]:
    """Project explicit country lists or a worldwide marker before pagination.

    Do not interpret a state abbreviation in a city name as a remote country.
    Require every element of a multi-region list to be a supported ISO code.
    """
    location = func.regexp_replace(
        func.lower(Job.location), r"^(fulltime|intern|parttime|contract)remote", "remote"
    )
    # Only join remote options after dropping the office prefix. Otherwise
    # "London (GB) / Remote (IN)" is rewritten as "London (GB,IN)".
    negated = location.regexp_match(r"\m(?:not|non|no)[\s-]+(?:fully\s+)?remote\M")
    remote = func.substring(location, r"\mremote\M.*$")
    remote = func.regexp_replace(remote, r"\)\s*/\s*remote\s*\(", ",", "g")
    valid_code = "(?:" + "|".join(code.lower() for code in COUNTRIES) + ")"
    codes = func.substring(
        remote, rf"\mremote\s*\(\s*({valid_code}(?:\s*[,/]\s*{valid_code})*)\s*\)"
    )
    regions = func.upper(func.regexp_replace(codes, r"\s*[,/]\s*", ",", "g"))
    global_remote = location.regexp_match(
        r"^\s*(?:remote\s*\(?worldwide\)?|worldwide(?:\s+remote)?|remote\s*\(anywhere\))\s*$"
    )
    return case(
        (global_remote, "*"),
        (~negated & ~remote.regexp_match(r"remote.*remote"), regions),
        else_=None,
    )


def includes_country(region: ColumnElement[str], country: str) -> ColumnElement[bool]:
    """Use delimited tokens for an exact match, even when there are several."""
    codes = literal(",") + region + literal(",")
    return (region == "*") | (func.strpos(codes, f",{country},") > 0)


def location_check(country: str | None, region: str | None) -> LocationCheck:
    status: LocationStatus
    if not country:
        status = "setup"
    elif not region:
        status = "unknown"
    elif region == "*" or country in region.split(","):
        status = "match"
    else:
        status = "review"
    single = region if region and len(region) == 2 else None
    return LocationCheck(status=status, remote_country=single)
