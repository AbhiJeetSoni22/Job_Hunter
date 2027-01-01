"""Conservative rules must not infer a match from missing or contradictory evidence."""

from datetime import date
from unittest.mock import MagicMock

import pytest

from app.locations import clean_location
from app.models.candidate_profile import CandidateProfile
from app.schemas.job import JobUpsertData
from app.scrapers.remoteok import RemoteOKScraper
from app.scrapers.yc_jobs import BASE_URL, YCJobsScraper
from app.services.requirements import compare_requirements


@pytest.fixture
def candidate() -> CandidateProfile:
    return CandidateProfile(
        graduation_month=date(2027, 6, 1), available_from=date(2027, 5, 1),
        available_until=date(2027, 8, 31), open_to_relocation=False,
    )


@pytest.mark.parametrize(("text", "field", "outcome"), [
    ("Must graduate between June 2027 and August 2027.", "graduation", "match"),
    ("Graduation window: May to August 2027.", "graduation", "match"),
    ("Internship dates: May 1 - Aug 31, 2027", "availability", "match"),
    ("Internship dates: June 1 - September 1, 2027", "availability", "review"),
    ("Graduation window: January 2027 - June 2027", "graduation", "match"),
    ("Graduating in 2027", "graduation", "match"),
    ("Expected graduation: May 2028", "graduation", "review"),
    ("Must graduate by June 2027", "graduation", "match"),
    ("Must graduate after June 2027.", "graduation", "review"),
    ("Graduation year: 2026-2028", "graduation", "match"),
    ("Internship dates: June 1, 2027 through August 31, 2027", "availability", "match"),
    ("Must be available from 2027-05-01 to 2027-08-31", "availability", "match"),
    ("Program dates: 2027-04-30 to 2027-08-31", "availability", "review"),
    ("Required start date: 2027-09-01", "availability", "review"),
    ("Must start on May 1, 2027", "availability", "match"),
    ("Relocation is required.", "relocation", "review"),
    ("Must be willing to relocate to Paris.", "relocation", "review"),
])
def test_explicit_checks(candidate, text, field, outcome):
    check = compare_requirements(text, candidate)[field]
    assert check.status == outcome
    assert check.evidence in text
    assert compare_requirements(text, None)[field].status == "setup"


@pytest.mark.parametrize("text", [
    "No relocation required. Relocation assistance available.",
    "Relocation is required only if outside the city.",
    "Graduating in June 2027 or May 2028.",
    "Internship dates: Dec 8 - January 1, 2027",
    "Internship dates: June 1 - Aug 30",
    "Class of May to April 2027",
    "Graduation year: 2027 or 2028",
    "Internship dates: 2027-02-30 to 2027-08-31",
    "Class of 2027 preferred. No relocation is required.",
    "Expected graduation: 2027-05-17",
    "Graduating in June 2027. Graduating in July 2028.",
    "Internship dates: 2027-06-30 to 2027-06-01",
    "Graduating between June 2027 and August",
    "Summer 2027. Recent graduates welcome. Remote. USD 3000 monthly.",
    "Graduation date: September 2027 or later.",
    "Must work on-site in London.",
])
def test_ambiguous_conditions(candidate, text):
    assert all(r.status == "unknown" for r in compare_requirements(text, candidate).values())


@pytest.mark.parametrize("answer", [True, False, None])
@pytest.mark.parametrize("text", [
    "Relocation required only for candidates living abroad.",
    "Relocation required for senior roles only.",
    "Must relocate only when working from abroad.",
])
def test_conditional_relocation_preserves_context(candidate, answer, text):
    candidate.open_to_relocation = answer
    check = compare_requirements(text, candidate)["relocation"]
    assert check.status == "unknown"
    assert check.evidence == text


def test_tentative_graduation_deadline(candidate):
    text = "Must graduate by June 2027, subject to change."
    assert compare_requirements(text, candidate)["graduation"].status == "unknown"


def test_partial_answers_and_editing(candidate):
    text = "Must relocate. Program dates: 2027-04-01 to 2027-06-01."
    candidate.available_until = None
    candidate.open_to_relocation = True
    checks = compare_requirements(text, candidate)
    assert checks["relocation"].status == "match"
    assert checks["availability"].status == "review"
    candidate.available_from = date(2027, 3, 1)
    assert compare_requirements(text, candidate)["availability"].status == "setup"


def test_card_cleanup():
    assert clean_location("FulltimeIN / Remote (IN)Full stack") == "IN / Remote (IN)"
    assert clean_location("Paris, IDF, FR / Paris, Ile-de-France, FR") == "Paris, IDF, FR"
    assert clean_location("Indianapolis, IN, US / Remote (US)") == "Indianapolis, IN, US / Remote (US)"
    assert clean_location("International") == "International"


def test_yc_enrichment_retains_card_on_failure():
    from playwright.sync_api import TimeoutError as BrowserTimeout

    page = MagicMock()
    job = JobUpsertData(
        source="yc_jobs", url=f"{BASE_URL}/jobs/123", title="Intern", company="Company",
        location="Remote (IN)", description="A short summary of a job card without requirements.",
    )
    page.url = job.url
    page.goto.side_effect = BrowserTimeout("timeout")
    scraper = YCJobsScraper()
    assert scraper._read_roles(page, [job]) == 0
    assert not job.has_role_details
    page.goto.side_effect = None
    page.evaluate.return_value = {
        "title": "Different role", "description": "Must relocate. " * 8, "location": "Berlin",
    }
    assert scraper._read_roles(page, [job]) == 0
    page.evaluate.return_value["title"] = job.title
    assert scraper._read_roles(page, [job]) == 1
    assert job.has_role_details and job.description.startswith("Must relocate.")
    assert job.location == "Remote (IN)"
    page.goto.return_value.ok = False
    page.goto.return_value.status = 429
    assert scraper._read_roles(page, [job, job]) == 0
    assert page.goto.call_count == 4

def test_remote_feed_preserves_rule_boundaries(candidate):
    record = dict(
        position="Engineering Intern", company="Company", url="https://remoteok.com/1",
        location="Worldwide", description="<p>Relocation is optional</p><p>Must graduate by May 2027</p>",
    )
    role = RemoteOKScraper()._normalise_one(record)
    assert role and role.location == "Remote (Worldwide)"
    assert compare_requirements(role.description, candidate)["graduation"].status == "review"
