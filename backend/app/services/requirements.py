"""Evidence-based checks. Compare only explicit requirements, independently of scoring."""

import calendar
import re
from datetime import date

from app.models.candidate_profile import CandidateProfile
from app.schemas.profile import RequirementCheck

_MONTHS = {name.lower(): n for n, name in enumerate(calendar.month_name) if n}
_MONTHS.update({name.lower(): n for n, name in enumerate(calendar.month_abbr) if n})
_MONTHS["sept"] = 9
_MONTH = "(?:" + "|".join(_MONTHS) + ")"
_YEAR = r"20[0-9]{2}"
_GRAD_DATE = rf"(?:{_MONTH}\s+)?{_YEAR}"
_SHORT_DAY = rf"{_MONTH}\s+\d{{1,2}},?"
_DAY = rf"(?:{_YEAR}-\d{{2}}-\d{{2}}|{_MONTH}\s+\d{{1,2}},?\s+{_YEAR})"
_TO = r"(?:\s+(?:to|through|and|until)\s+|\s*[-\u2013\u2014]\s*)"
_GRAD = re.compile(
    rf"\b(?:expected graduation(?: date| month)?|graduation(?: date| window| year)?|"
    rf"(?:you |candidates? |applicants? )?(?:must (?:be graduating|graduate)|graduating)|class of)"
    rf"\s*(?::\s*|is\s+)?(?P<mode>between|from|in|by|before|after|on or after|on or before)?\s*"
    rf"(?P<first>{_GRAD_DATE}|{_MONTH}(?={_TO}{_MONTH}\s+{_YEAR}))"
    rf"(?:{_TO}(?P<last>{_GRAD_DATE}))?(?![\w/-])", re.I,
)
_PERIOD = re.compile(
    rf"\b(?:internship (?:dates?|period|runs?)|program dates|must be available|"
    rf"required availability|availability required|must commit to working)"
    rf"\s*:?\s*(?:from\s+|between\s+)?(?P<first>{_DAY}|{_SHORT_DAY}){_TO}(?P<last>{_DAY})(?![\w/-])", re.I,
)
_START = re.compile(
    rf"\b(?:required start date|must (?:be available to )?start on)\s*:?\s*(?P<first>{_DAY})(?![\w/-])", re.I,
)
_MOVE = re.compile(
    r"\b(?:relocation (?:is )?required|must (?:be (?:open|willing) to )?relocate)"
    r"(?: to [\w ,'-]{1,55})?", re.I,
)
_ONSITE = re.compile(r"(?:must work (?:on[- ]?site|in person)|on[- ]?site (?:is )?required)", re.I)
_CAVEAT = re.compile(
    r"\b(?:not|no|except|or|optional|preferred|ideally|flexible|tentative|approximately|"
    r"example|instead|typically|unless|if|can be|may be|bonus|but|negotiable|preference|"
    r"only|when|subject to change|without|excluding|outside|rather than|waived|"
    r"historically|former|previously|possibly)\b", re.I,
)


def _date(raw: str, end: bool = False) -> date:
    if "-" in raw:
        return date.fromisoformat(raw)
    parts = raw.lower().replace(",", "").split()
    year = int(parts[-1])
    month = _MONTHS[parts[0]] if len(parts) > 1 else (12 if end else 1)
    return date(year, month, int(parts[1]) if len(parts) == 3 else 1)


def _compare(fits: bool | None, quote: str, message: str) -> RequirementCheck:
    return RequirementCheck(
        status="setup" if fits is None else "match" if fits else "review",
        evidence=quote, message=message,
    )


def _graduation(rule: re.Match[str], profile: CandidateProfile | None) -> RequirementCheck:
    mode = (rule["mode"] or "").lower()
    suffix = rule.string[rule.end():].lower().strip()
    if re.match(r"^(?:or|and|to|through|until|before|after|onwards|later|earlier)\b|^[-/\d]", suffix):
        return RequirementCheck()
    first, last = rule["first"], rule["last"]
    if not last and mode in ("between", "from"):
        return RequirementCheck()
    if last and first.isalpha():
        first = f"{first} {last[-4:]}"
    low, high = _date(first), _date(last or first, end=True)
    if high < low or (last and mode not in ("", "between", "from", "in")):
        return RequirementCheck()
    month = profile.graduation_month if profile else None
    if not month:
        return _compare(None, rule[0], "Add your graduation month to compare this requirement.")
    if mode in ("by", "on or before"):
        fits = month <= high
    elif mode == "before":
        fits = month < low
    elif mode == "after":
        fits = month > high
    elif mode == "on or after":
        fits = month >= low
    else:
        fits = low <= month <= high
    return _compare(fits, rule[0], f"Your graduation month is {month:%B %Y}.")


def _availability(rule: re.Match[str], profile: CandidateProfile | None) -> RequirementCheck:
    first = rule["first"]
    last = rule.groupdict().get("last")
    if last and "-" not in first and not re.search(r"20[0-9]{2}$", first):
        if "-" in last:
            return RequirementCheck()
        first = f"{first} {last[-4:]}"
    start = _date(first)
    end = _date(last) if last else start
    if end < start:
        return RequirementCheck()
    available = profile.available_from if profile else None
    until = profile.available_until if profile else None
    if available and available > start:
        return _compare(False, rule[0], f"Your availability starts later, on {available:%b %d, %Y}.")
    if until and until < end:
        return _compare(False, rule[0], f"Your availability ends earlier, on {until:%b %d, %Y}.")
    if not available or not until:
        return _compare(None, rule[0], "Add both availability dates to confirm coverage.")
    return _compare(True, rule[0], "Your availability covers the stated dates.")


def _relocation(rule: re.Match[str], profile: CandidateProfile | None) -> RequirementCheck:
    answer = profile.open_to_relocation if profile else None
    if answer is None:
        return _compare(None, rule[0], "Set your relocation preference to compare.")
    if answer:
        return _compare(True, rule[0], "You are open to moving. Confirm the destination and support.")
    return _compare(False, rule[0], "You prefer not to move. Ask whether relocation is flexible.")


def compare_requirements(description: str, profile: CandidateProfile | None) -> dict[str, RequirementCheck]:
    """Compare explicit clauses, leaving vague or conflicting requirements for review."""
    groups: dict[str, list[RequirementCheck]] = {"graduation": [], "availability": [], "relocation": []}
    rules = (
        ("graduation", _GRAD, _graduation),
        ("availability", _PERIOD, _availability),
        ("availability", _START, _availability),
        ("relocation", _MOVE, _relocation),
    )
    for line in re.split(r"[\n;\u2022]+|(?<=[.!?])\s+", description):
        line = " ".join(line.split())
        if not line or line.startswith("Tags:"):
            continue
        for name, pattern, compare in rules:
            for rule in pattern.finditer(line):
                if _CAVEAT.search(line) or "?" in line:
                    groups[name].append(RequirementCheck(
                        message="The wording may be conditional. Confirm with the employer.",
                        evidence=line if len(line) <= 180 else None,
                    ))
                    continue
                try:
                    groups[name].append(compare(rule, profile))
                except ValueError:
                    groups[name].append(RequirementCheck())
        if _ONSITE.search(line) and not _CAVEAT.search(line) and not _MOVE.search(line):
            groups["relocation"].append(RequirementCheck(
                evidence=line[:170], message="On-site work is required. Check the commute before deciding to move.",
            ))
    results: dict[str, RequirementCheck] = {}
    for name, checks in groups.items():
        if not checks:
            continue
        if all(item == checks[0] for item in checks):
            results[name] = checks[0]
        else:
            results[name] = RequirementCheck(message="Multiple requirements found. Check the listing for details.")
    return results
