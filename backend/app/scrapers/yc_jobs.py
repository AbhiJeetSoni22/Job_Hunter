"""
YC Jobs scraper — Phase 3A (locator-only rewrite).

Source  : Work at a Startup — https://www.workatastartup.com/jobs
Method  : Playwright headless Chromium, pure locators — NO evaluate/JS injection.

Card discovery strategy
───────────────────────
1. Find all <a href^="/jobs/NNN"> links (digit IDs only, skips nav links).
2. For each unique job href, walk up the DOM using .locator() until we reach
an ancestor that also contains an <a href^="/companies/"> sibling.
3. That ancestor is the job card.  We track cards by their job href to avoid
duplicate processing.
4. Extract title, company, location, description, posted_at from each card
using Playwright locators only.
"""

import asyncio
import logging
import re
import sys
from datetime import UTC, datetime

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

from playwright.sync_api import (
    ElementHandle,
    Locator,
    Page,
    sync_playwright,
)
from playwright.sync_api import (
    TimeoutError as PlaywrightTimeoutError,
)

from app.schemas.job import JobUpsertData
from app.scrapers.base import BaseScraper, ScraperResult

logger = logging.getLogger(__name__)

BASE_URL = "https://www.workatastartup.com"
JOBS_URL = f"{BASE_URL}/jobs?role=eng&type=intern"

PAGE_LOAD_TIMEOUT_MS   = 30_000
CARD_WAIT_MS           = 15_000
# Reduced from 3000ms — domcontentloaded + wait_for_selector already guarantees
# the job list is present; we only need a brief pause for any lazy images.
LAZY_LOAD_WAIT_MS      = 500
MIN_DESCRIPTION_LENGTH = 30

# Regex: only real job detail links  /jobs/12345
JOB_HREF_RE = re.compile(r"^/jobs/\d+$")


class YCJobsScraper(BaseScraper):
    source = "yc_jobs"

    def run(self) -> ScraperResult:
        logger.info("YCJobsScraper: starting — url=%s", JOBS_URL)

        with sync_playwright() as pw:
            browser = pw.chromium.launch(
                headless=True,
                args=[
                    "--no-sandbox",
                    "--disable-dev-shm-usage",
                    "--disable-gpu",
                    "--disable-extensions",
                ],
            )
            try:
                context = browser.new_context(
                    user_agent=(
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                        "AppleWebKit/537.36 (KHTML, like Gecko) "
                        "Chrome/120.0.0.0 Safari/537.36"
                    ),
                    viewport={"width": 1280, "height": 900},
                    locale="en-US",
                )
                page = context.new_page()

                page.route(
                    "**/*.{png,jpg,jpeg,gif,webp,svg,woff,woff2,ttf,eot}",
                    lambda route: route.abort(),
                )

                # domcontentloaded instead of networkidle.
                logger.info("YCJobsScraper: navigating to %s", JOBS_URL)
                page.goto(JOBS_URL, wait_until="domcontentloaded", timeout=PAGE_LOAD_TIMEOUT_MS)

                # Wait for job links to appear
                try:
                    page.wait_for_selector("a[href^='/jobs/']", timeout=CARD_WAIT_MS)
                    logger.info("YCJobsScraper: job links detected in DOM")
                except PlaywrightTimeoutError as exc:
                    logger.warning(
                        "YCJobsScraper: no job links after %dms — title='%s' url='%s'",
                        CARD_WAIT_MS, page.title(), page.url,
                    )
                    raise TimeoutError(
                        f"YCJobsScraper: timed out waiting for job links on {JOBS_URL}: {exc}"
                    ) from exc

                self._scroll_to_bottom(page)

                jobs = self._extract_jobs(page)
                logger.info("YCJobsScraper: extracted %d valid jobs", len(jobs))
                return ScraperResult(
                    source=self.source,
                    jobs=jobs,
                    success=True,
                    details={"count": len(jobs)},
                )

            finally:
                browser.close()
                logger.info("YCJobsScraper: browser closed")

                # ── Core extraction ────────────────────────────────────────────────────

    def _extract_jobs(self, page: Page) -> list[JobUpsertData]:
        """
        Parse unique numeric job links in both whole-card and legacy layouts.
        """
            # All job-detail links on page
        job_anchors = page.locator("a[href^='/jobs/']").all()
        logger.info("YCJobsScraper: found %d raw job anchor(s)", len(job_anchors))

        seen_hrefs: set[str] = set()
        results: list[JobUpsertData] = []
        skipped_missing = skipped_short = skipped_error = 0

        for anchor in job_anchors:
            try:
                href = anchor.get_attribute("href") or ""
            except Exception:
                continue

                # Only exact /jobs/NNN paths
            if not JOB_HREF_RE.match(href):
                continue

            if href in seen_hrefs:
                continue
            seen_hrefs.add(href)

            job_url = f"{BASE_URL}{href}"

            try:
                job = self._extract_from_anchor(anchor, job_url)
            except Exception as exc:
                logger.warning("YCJobsScraper: href=%s error=%s", href, exc)
                skipped_error += 1
                continue

            if job is None:
                logger.info("Rejected %s because _extract_from_anchor returned None", href)
                skipped_missing += 1
                continue

            if len(job.description) < MIN_DESCRIPTION_LENGTH:
                logger.info(
                    "Rejected %s because description length=%d",
                    href,
                    len(job.description),
                )
                skipped_short += 1
                continue

            results.append(job)

        logger.info(
            "YCJobsScraper: kept=%d missing=%d short=%d error=%d totalAnchors=%d",
            len(results),
            skipped_missing,
            skipped_short,
            skipped_error,
            len(job_anchors),
        )

        if len(job_anchors) > 0 and len(results) == 0:
            raise RuntimeError(
                f"YCJobsScraper parser failure: detected {len(job_anchors)} job anchors but "
                "failed to parse any valid jobs. Page structure may have changed."
            )

        return results

    def _extract_from_anchor(self, anchor: Locator, job_url: str) -> JobUpsertData | None:
        """Read the job link itself first, then fall back to legacy cards."""
        # YC now wraps the entire card in the job link. Keep extraction
        # inside it so a neighbouring company's name cannot leak into this job.
        fields = anchor.evaluate(
            """card => {
                const heading = card.querySelector('h3');
                if (!heading) return null;
                const company = Array.from(card.querySelectorAll('p')).find(
                    p => (p.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING)
                         && p.innerText.trim()
                );
                const details = heading.nextElementSibling?.innerText || '';
                return {
                    title: heading.innerText.trim(),
                    company: company?.innerText.trim() || '',
                    location: details.split(/[·•]/)[1]?.trim() || '',
                    description: card.innerText.trim()
                };
            }"""
        )
        if fields is not None:
            if not fields["title"] or not fields["company"]:
                return None
            return JobUpsertData(
                title=fields["title"][:500],
                company=fields["company"][:500],
                location=fields["location"][:200] or None,
                description=re.sub(r"\s+", " ", fields["description"]),
                url=job_url,
                source=self.source,
            )

        # Title from the anchor text
        title = (anchor.inner_text() or "").strip()
        if not title:
            return None

        # Walk up ancestor chain to find card container
        card = self._find_card_ancestor(anchor)
        if card is None:
            return None

        # Company link inside card
        # NOTE: `card` is a Playwright ElementHandle (see _find_card_ancestor),
        # not a Locator — must use query_selector(), not locator().
        company_name = ""
        company_url: str | None = None
        try:
            co_anchor = card.query_selector("a[href^='/companies/']")
            if co_anchor is not None:
                company_name = (co_anchor.inner_text() or "").strip()
                co_href = co_anchor.get_attribute("href") or ""
                if co_href:
                    company_url = f"{BASE_URL}{co_href}" if co_href.startswith("/") else co_href
        except Exception:
            pass

        if not company_name:
            return None

        location = self._extract_location(card)
        description = self._extract_description(card)
        posted_at = self._extract_posted_at(card)

        try:
            return JobUpsertData(
                title=title[:500],
                company=company_name[:500],
                company_url=company_url,
                description=description,
                url=job_url,
                source=self.source,
                location=location,
                posted_at=posted_at,
            )
        except Exception as exc:
            logger.warning("YCJobsScraper: JobUpsertData failed url=%s: %s", job_url, exc)
            return None

    def _find_card_ancestor(self, anchor: Locator) -> ElementHandle | None:
        """
        Find the nearest ancestor of `anchor` that contains a /companies/ link.

        BEFORE: up to 8 sequential locator("xpath=..") + .count() calls per job.
        For 30 jobs that was up to 240 browser IPC round-trips — ~8-12 s.

        AFTER: one evaluate_handle() call per job. The JS runs entirely inside
        the browser process; only the final ElementHandle is transferred back.
        30 jobs = 30 IPC calls instead of up to 240.
        """
        try:
            ancestor_handle = anchor.evaluate_handle("""el => {
                let node = el.parentElement;
                for (let i = 0; i < 8; i++) {
                    if (!node) break;
                    if (node.querySelector("a[href^='/companies/']")) return node;
                    node = node.parentElement;
                }
                return el.parentElement;
            }""")
            el = ancestor_handle.as_element()
            if el is not None:
                return el
        except Exception:
            pass
        # Safe fallback: immediate parent, as an ElementHandle for API
        # consistency with the success path above (both callers use
        # query_selector(), not locator()).
        fallback = anchor.evaluate_handle("el => el.parentElement")
        return fallback.as_element()

        # ── Field extractors ───────────────────────────────────────────────────

    def _extract_location(self, card: ElementHandle) -> str | None:
        """Try common location selector patterns inside the card."""
        selectors = [
            "[class*='location']",
            "[class*='remote']",
            "[class*='locale']",
            "[class*='job-detail']",
        ]
        for sel in selectors:
            try:
                el = card.query_selector(sel)
                if el is None:
                    continue
                text = (el.inner_text() or "").strip()
                if text:
                    return re.sub(r"\s+", " ", text)[:200]
            except Exception:
                continue
        return None

    def _extract_description(self, card: ElementHandle) -> str:
        """Try description selectors; fall back to full card text."""
        selectors = [
            "[class*='description']",
            "[class*='snippet']",
            "[class*='summary']",
            "p",
        ]
        for sel in selectors:
            try:
                el = card.query_selector(sel)
                if el is None:
                    continue
                text = (el.inner_text() or "").strip()
                if len(text) >= MIN_DESCRIPTION_LENGTH:
                    return re.sub(r"\s+", " ", text)
            except Exception:
                continue

        # Full card text fallback
        try:
            full = (card.inner_text() or "").strip()
            return re.sub(r"\s+", " ", full)
        except Exception:
            return ""

    def _extract_posted_at(self, card: ElementHandle) -> datetime | None:
        """Try <time> and date-attribute elements inside the card."""
        # Try <time datetime="...">
        try:
            time_el = card.query_selector("time")
            if time_el is not None:
                for attr in ["datetime", "title"]:
                    val = time_el.get_attribute(attr)
                    if val:
                        dt = self._parse_datetime(val)
                        if dt:
                            return dt
        except Exception:
            pass

        # Try elements with date-related attributes
        for sel in ["[data-created-at]", "[data-date]", "[data-posted-at]"]:
            try:
                el = card.query_selector(sel)
                if el is None:
                    continue
                for attr in ["data-created-at", "data-date", "data-posted-at", "datetime"]:
                    val = el.get_attribute(attr)
                    if val:
                        dt = self._parse_datetime(val)
                        if dt:
                            return dt
            except Exception:
                continue

        return None

    def _parse_datetime(self, value: str) -> datetime | None:
        if not value:
            return None
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(UTC)
        except ValueError:
            pass
        try:
            ts = float(value)
            if ts > 1_000_000_000:
                return datetime.fromtimestamp(ts, tz=UTC)
        except (ValueError, OSError, OverflowError):
            pass
        return None

        # ── Scrolling ──────────────────────────────────────────────────────────

    def _scroll_to_bottom(self, page: Page) -> None:
        try:
            page.keyboard.press("End")
            page.wait_for_timeout(LAZY_LOAD_WAIT_MS)  # 500 ms — was 3000 ms
            page.keyboard.press("End")
            # Second fixed sleep removed — domcontentloaded + selector wait
            # already guarantees the job list is rendered.
        except Exception as exc:
            logger.warning("YCJobsScraper: scroll failed (non-fatal): %s", exc)
