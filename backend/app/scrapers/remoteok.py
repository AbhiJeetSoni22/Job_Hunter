"""
RemoteOK scraper — Phase 1C.

Source  : RemoteOK public JSON API
Endpoint: https://remoteok.com/api
Method  : httpx GET — no browser, no auth, no API key required

API contract (confirmed from live response):
  Response is a JSON array. First element is a legal notice dict (no 'slug').
  Every subsequent element is a job with these fields:
    slug          str   — unique id, e.g. "86711-remote-frontend-developer-..."
    id            str   — numeric id as string
    epoch         str   — unix timestamp as string
    date          str   — ISO 8601 date string
    company       str   — company name
    company_logo  str   — logo URL (may be empty string)
    position      str   — job title
    tags          list  — list of tag strings (may include salary like "$80k-$100k")
    description   str   — HTML job description (strip tags before storing)
    url           str   — canonical RemoteOK URL for this job

ToS note (remoteok.com/api legal field):
  Must mention RemoteOK as source and link back to job URL with a DIRECT link.
  We store the direct URL in job.url — compliant.

Rate limiting:
  RemoteOK requests a User-Agent header that is not a generic browser string.
  We send a custom user-agent identifying this application.
  Jobs are delayed 24h vs the web listing — expected behaviour.
"""

import logging
import re
from datetime import UTC, datetime, timedelta
from html.parser import HTMLParser
from typing import Any, cast

import httpx

from app.schemas.job import JobUpsertData
from app.scrapers.base import BaseScraper, ScraperResult

logger = logging.getLogger(__name__)

# ── Constants ──────────────────────────────────────────────────────────────

API_URL = "https://remoteok.com/api"

# RemoteOK asks integrators to identify themselves properly
USER_AGENT = (
    "AI-Internship-Hunter/1.0 "
    "(personal internship tracker; https://github.com/yourusername/ai-internship-hunter)"
)

# Request timeout: connect 10s, read 30s (API can be slow)
TIMEOUT = httpx.Timeout(connect=10.0, read=30.0, write=10.0, pool=10.0)

# Avoid substring matches such as "internal" and "international".
EARLY_CAREER = re.compile(
    r"\b(?:interns?|internships?|junior|jr|entry[\s-]+level|graduates?|new[\s-]+grads?|"
    r"freshers?|early[\s-]+career|apprenticeships?|apprentice|trainee)\b", re.I,
)
SENIOR_TITLE = re.compile(r"\b(?:sr|senior|lead|principal|director|head of|staff engineer|vp)\b", re.I)
# Incidental mentions of mentoring juniors or prior internships don't qualify.
ENTRY_INVITATION = re.compile(
    r"\b(?:new graduates?|recent graduates?|new grads?|freshers?)\s+"
    r"(?:(?:are\s+)?(?:welcome\b|encouraged to apply\b)|may apply\b)"
    r"|\bthis is an? (?:entry[- ]level|junior) (?:role|position|opportunity)\b", re.I,
)
# Tag feeds can surface much older posts than the main rolling feed.
TAG_MAX_AGE = timedelta(days=30)

# Minimum description length — skip jobs that are clearly malformed/empty
MIN_DESCRIPTION_LENGTH = 50


# ── HTML stripping ─────────────────────────────────────────────────────────

class _HTMLStripper(HTMLParser):
    """Minimal HTML-to-text converter. Avoids adding beautifulsoup4 as a dep."""

    def __init__(self) -> None:
        super().__init__()
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        # Keep adjacent requirements separate so a caveat in one bullet
        # doesn't qualify an unrelated requirement in another.
        if tag in ("p", "br", "li", "div", "h2", "h3", "h4"):
            self._parts.append("\n")

    def handle_data(self, data: str) -> None:
        self._parts.append(data)

    def get_text(self) -> str:
        return " ".join(self._parts).strip()


def _strip_html(html: str) -> str:
    """
    Strip HTML tags from a string and return plain text.

    Handles HTML entities (e.g. &rsquo; → ') via HTMLParser's built-in
    entity handling. Falls back to the raw string if parsing fails.
    """
    if not html:
        return ""
    try:
        stripper = _HTMLStripper()
        stripper.feed(html)
        text = stripper.get_text()
        return "\n".join(" ".join(line.split()) for line in text.splitlines() if line.strip())
    except Exception:
        # If HTML parsing fails for any reason, return raw string
        return html.strip()


# ── Main scraper class ─────────────────────────────────────────────────────

class RemoteOKScraper(BaseScraper):
    """
    Fetches internship-relevant job listings from the RemoteOK public API.

    Check titles, tags and explicit invitations for early-career applicants.

    Error handling:
      - A malformed individual job record is logged and skipped.
      - An HTTP error or network failure raises an exception, which
        ScraperService catches and records in scrape_runs.error.
    """

    source = "remoteok"

    def run(self) -> ScraperResult:
        """
        Fetch and normalise internship-relevant jobs from RemoteOK API.

        Returns:
            ScraperResult containing JobUpsertData for jobs matching internship keywords.

        Raises:
            httpx.HTTPStatusError : non-2xx response from RemoteOK
            httpx.TimeoutException: request timed out
            httpx.RequestError    : network-level failure
        """
        logger.info("RemoteOKScraper: starting fetch from %s", API_URL)

        warnings: list[str] = []
        raw_records = self._fetch(warnings)
        jobs, counts = self._normalise_all(raw_records)
        if counts["skipped_missing"] or counts["skipped_malformed"]:
            warnings.append("RemoteOK returned incomplete listings; missing jobs were not aged.")
        logger.info("RemoteOK: raw=%d kept=%d exclusions=%s", len(raw_records), len(jobs), counts)
        return ScraperResult(
            source=self.source,
            jobs=jobs,
            success=True,
            warnings=warnings,
            is_suspicious=bool(warnings),
            details={
                "total_raw": len(raw_records),
                "matching": len(jobs),
                **counts,
            },
        )

    # ── Private: HTTP fetch ────────────────────────────────────────────────

    def _fetch(self, warnings: list[str]) -> list[dict]:  # type: ignore[type-arg]
        """
        Perform the HTTP GET to RemoteOK API.

        Returns the parsed JSON array. The first element is the legal notice
        dict — it will be filtered out in _normalise_all().

        Raises:
            httpx.HTTPStatusError on non-2xx response.
            httpx.TimeoutException on timeout.
            httpx.RequestError on network failure.
            ValueError if response is not a JSON array.
        """
        with httpx.Client(timeout=TIMEOUT) as client:
            records = self._read_feed(client, API_URL)
            if len(records) <= 1:
                warnings.append("RemoteOK general feed returned no usable batch.")
            cutoff = datetime.now(UTC) - TAG_MAX_AGE
            for tag in ("junior", "internship"):
                try:
                    extra = self._read_feed(client, f"{API_URL}?tags={tag}")
                except (httpx.HTTPError, ValueError) as exc:
                    # Keep healthy results but do not expire jobs on incomplete coverage.
                    warnings.append(f"RemoteOK {tag} feed failed ({type(exc).__name__}).")
                    continue
                # A legal notice alone is a valid zero. An empty array or an
                # unreadable post cannot establish whether older jobs vanished.
                incomplete = not extra
                for record in extra:
                    if not isinstance(record, dict):
                        incomplete = True
                        continue
                    if self._is_notice(record):
                        continue
                    posted = self._parse_posted_at(record, str(record.get("slug", "")))
                    if posted is None:
                        incomplete = True
                    elif posted >= cutoff:
                        records.append(record)
                if incomplete:
                    warnings.append(f"RemoteOK {tag} feed incomplete; missing jobs were not aged.")
            return records

    @staticmethod
    def _is_notice(record: dict[str, Any]) -> bool:
        return "position" not in record and ("legal" in record or "metadata" in record)

    @staticmethod
    def _read_feed(client: httpx.Client, url: str) -> list[dict[str, Any]]:
        response = client.get(
            url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            follow_redirects=True,
        )
        response.raise_for_status()

        data = response.json()
        if not isinstance(data, list):
            raise ValueError(
                f"RemoteOK API returned unexpected type {type(data).__name__}, "
                "expected a JSON array"
            )

        return cast(list[dict[str, Any]], data)

    # ── Private: normalisation ─────────────────────────────────────────────

    def _normalise_all(
        self, records: list[dict[str, Any]]
    ) -> tuple[list[JobUpsertData], dict[str, int]]:
        """
        Filter, validate, and normalise all raw API records.

        - Skips the legal notice, accepting valid listings without a slug.
        - Skips records missing required fields.
        - Skips records not matching internship keywords.
        - Skips records with descriptions too short to be useful.
        - Logs a warning for every skipped record with reason.

        Returns:
            Tuple of (normalised JobUpsertData list, counts dictionary).
        """
        results: list[JobUpsertData] = []
        skipped_legal = 0
        skipped_missing = 0
        skipped_keyword = 0
        skipped_malformed = 0

        seen: set[str] = set()
        for record in records:
            if not isinstance(record, dict):
                skipped_malformed += 1
                continue
            if self._is_notice(record):
                skipped_legal += 1
                continue

            try:
                job = self._normalise_one(record)
            except (AttributeError, TypeError, ValueError):
                skipped_malformed += 1
                continue

            if job is None:
                skipped_missing += 1
                continue

            if not self._is_relevant(record):
                skipped_keyword += 1
                continue

            if len(job.description) < MIN_DESCRIPTION_LENGTH:
                logger.debug(
                    "RemoteOKScraper: skipping %s — description too short (%d chars)",
                    record.get("slug", "unknown"),
                    len(job.description),
                )
                skipped_malformed += 1
                continue

            if job.url not in seen:
                seen.add(job.url)
                results.append(job)

        counts = {
            "skipped_legal": skipped_legal,
            "skipped_missing": skipped_missing,
            "skipped_keyword": skipped_keyword,
            "skipped_malformed": skipped_malformed,
        }

        logger.info(
            "RemoteOKScraper: filter summary — "
            "kept=%d skipped_keyword=%d skipped_missing=%d skipped_malformed=%d",
            len(results),
            skipped_keyword,
            skipped_missing,
            skipped_malformed,
        )

        return results, counts

    def _normalise_one(
        self,
        record: dict,  # type: ignore[type-arg]
    ) -> JobUpsertData | None:
        """
        Normalise a single raw API record into JobUpsertData.

        Returns None if the record is missing any required field.
        Logs a warning for every skipped record.

        Required fields: position (title), company, url
        Optional:        date/epoch (posted_at), company_logo (company_url),
                         description, tags
        """
        slug = record.get("slug", "<no-slug>")

        # ── Required field extraction ──────────────────────────────────────
        title: str = (record.get("position") or "").strip()
        company: str = (record.get("company") or "").strip()
        url: str = (record.get("url") or "").strip()

        if not title:
            logger.warning(
                "RemoteOKScraper: skipping %s — missing 'position' (title)", slug
            )
            return None

        if not company:
            logger.warning(
                "RemoteOKScraper: skipping %s — missing 'company'", slug
            )
            return None

        if not url:
            logger.warning(
                "RemoteOKScraper: skipping %s — missing 'url'", slug
            )
            return None

        # Ensure URL is absolute (API returns absolute URLs but guard anyway)
        if not url.startswith("http"):
            url = f"https://remoteok.com{url}"

        # ── Optional field extraction ──────────────────────────────────────
        raw_description: str = record.get("description") or ""
        description: str = _strip_html(raw_description)
        has_details = len(description) >= MIN_DESCRIPTION_LENGTH

        # Append tags to description for better AI matching context
        tags: list[str] = record.get("tags") or []
        if tags:
            tag_line = "Tags: " + ", ".join(str(t) for t in tags)
            description = f"{description}\n\n{tag_line}" if description else tag_line

        company_url: str | None = (record.get("company_logo") or "").strip() or None

        posted_at: datetime | None = self._parse_posted_at(record, slug)

        # ── Location ───────────────────────────────────────────────────────
        # Preserve the advertised region. A missing region is not worldwide access.
        location = " ".join(str(record.get("location") or "Remote").split()) or "Remote"
        if location.lower() in {"worldwide", "anywhere", "remote worldwide"}:
            location = "Remote (Worldwide)"

        try:
            return JobUpsertData(
                title=title[:500],
                company=company[:500],
                company_url=company_url,
                description=description,
                url=url,
                source=self.source,
                location=location[:200],
                has_role_details=has_details,
                posted_at=posted_at,
            )
        except Exception as exc:
            logger.warning(
                "RemoteOKScraper: failed to build JobUpsertData for %s: %s",
                slug, exc,
            )
            return None

    def _parse_posted_at(
        self,
        record: dict,  # type: ignore[type-arg]
        slug: str,
    ) -> datetime | None:
        """
        Parse posted_at from the record's 'epoch' or 'date' field.

        Preference order:
          1. 'epoch' (unix timestamp string) — most reliable
          2. 'date'  (ISO 8601 string)       — fallback

        Returns None if neither field can be parsed — caller handles gracefully.
        """
        # Try epoch first (most reliable)
        epoch_raw = record.get("epoch")
        if epoch_raw:
            try:
                return datetime.fromtimestamp(int(epoch_raw), tz=UTC)
            except (TypeError, ValueError, OSError, OverflowError) as exc:
                logger.debug(
                    "RemoteOKScraper: could not parse epoch '%s' for %s: %s",
                    epoch_raw, slug, exc,
                )

        # Fall back to date string
        date_raw = record.get("date")
        if date_raw:
            try:
                # API returns ISO 8601 with timezone offset e.g. "2020-06-27T04:41:52-07:00"
                return datetime.fromisoformat(str(date_raw)).astimezone(UTC)
            except ValueError as exc:
                logger.debug(
                    "RemoteOKScraper: could not parse date '%s' for %s: %s",
                    date_raw, slug, exc,
                )

        return None

    def _is_relevant(self, record: dict) -> bool:  # type: ignore[type-arg]
        title = record.get("position") or ""
        if SENIOR_TITLE.search(title):
            return False
        tags = record.get("tags") or []
        if EARLY_CAREER.search(title) or any(EARLY_CAREER.fullmatch(str(tag).strip()) for tag in tags):
            return True
        return bool(ENTRY_INVITATION.search(_strip_html(record.get("description") or "")))
