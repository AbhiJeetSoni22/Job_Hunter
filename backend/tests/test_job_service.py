"""
test_job_service.py

Tests for app.services.job_service.JobService.

Coverage:
  - list_jobs() — filters, pagination, sort, scored flag, needs_rescore
  - get_job()   — hit, not-found
  - update_job()— status, notes, invalid status, not-found
  - delete_job()— hit, not-found
  - upsert_jobs()— new, duplicate skip, mixed batch

All tests require a live PostgreSQL database (JSONB + UUID).
Skip gracefully when TEST_DATABASE_URL is absent.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

import pytest

from tests.conftest import needs_db

pytestmark = needs_db


# ---------------------------------------------------------------------------
# list_jobs
# ---------------------------------------------------------------------------

class TestListJobs:
    def test_location_filter_before_pagination(self, job_service, sample_job, scored_job):
        from app.models.candidate_profile import CandidateProfile

        sample_job.location = "FulltimeIN / Remote (IN)Full stack"
        scored_job.location = "New York / Remote (US)"
        job_service.db.add(CandidateProfile(user_id=job_service.user_id, work_country="IN"))
        job_service.db.flush()
        page = job_service.list_jobs(eligibility="match", page_size=1)
        assert page.total == 1
        assert page.jobs[0].id == sample_job.id
        assert page.jobs[0].location_check.status == "match"
        assert job_service.list_jobs(eligibility="review").total == 1
        assert job_service.list_jobs(eligibility="review", search="Acme").total == 0
        for entry in ("Remote (US) / Remote (IN)", "Remote (IN, GB)", "Remote (Worldwide)"):
            sample_job.location = entry
            job_service.db.flush()
            assert job_service.list_jobs(eligibility="match").total == 1
            assert job_service.get_job(sample_job.id).location_check.status == "match"
        sample_job.location = "Remote (US, CA)"
        job_service.db.flush()
        assert job_service.list_jobs(eligibility="review").total == 2
        for value in (None, "Remote", "Seattle, WA", "Remote (ZZ)"):
            sample_job.location = value
            job_service.db.flush()
            assert job_service.list_jobs(eligibility="unknown").total == 1

    @pytest.mark.parametrize(("location", "expected", "code"), [
        ("Not remote (IN)", "unknown", None),
        ("Non-remote (IN)", "unknown", None),
        ("London (GB) / Remote (IN)", "match", "IN"),
        ("Bengaluru (IN) / Remote (GB)", "review", "GB"),
        ("London (GB) / Remote (US) / Remote (IN)", "match", None),
        ("London (GB) / Remote (IN, ZZ)", "unknown", None),
    ])
    def test_remote_option_is_independent_of_office_and_negation(
        self, job_service, sample_job, location, expected, code,
    ):
        from app.models.candidate_profile import CandidateProfile

        sample_job.location = location
        job_service.db.add(CandidateProfile(user_id=job_service.user_id, work_country="IN"))
        job_service.db.flush()
        check = job_service.get_job(sample_job.id).location_check
        assert check.status == expected
        assert check.remote_country == code
        for category in ("match", "review", "unknown"):
            page = job_service.list_jobs(eligibility=category)
            assert page.total == int(category == expected)
            if page.total:
                assert page.jobs[0].location_check == check

    def test_upgrade_card_and_compare_per_account(self, job_service, sample_job, db):
        from datetime import date

        from app.models.candidate_profile import CandidateProfile
        from app.schemas.job import JobUpsertData

        profile = CandidateProfile(user_id=job_service.user_id, graduation_month=date(2027, 6, 1))
        db.add(profile)
        db.flush()
        role = JobUpsertData(
            title=sample_job.title, company=sample_job.company, source=sample_job.source,
            url=sample_job.url, description="Must graduate by June 2027. Relocation required.",
            location="Remote (Worldwide)", has_role_details=True,
        )
        assert job_service.upsert_jobs([role]) == 0
        assert job_service.get_job(sample_job.id).requirements["graduation"].status == "match"
        profile.graduation_month = date(2028, 6, 1)
        db.flush()
        assert job_service.list_jobs().jobs[0].requirements["graduation"].status == "review"
        assert job_service.get_job(sample_job.id).requirements["relocation"].status == "setup"
        summary = role.model_copy(update={"description": "card", "has_role_details": False})
        assert job_service.upsert_jobs([summary]) == 0
        assert job_service.get_job(sample_job.id).description == role.description

    def test_search_before_pagination(self, job_service, sample_job, scored_job):
        result = job_service.list_jobs(search="  aCmE  ", page_size=1)
        assert result.total == 1
        assert result.jobs[0].id == sample_job.id
        assert job_service.list_jobs(search="Engineer", page_size=1).total == 2
        assert job_service.list_jobs(search="%", page_size=1).total == 0
        assert job_service.list_jobs(search="Acme", scored=True).total == 0


    def test_returns_paginated_job_list(self, job_service, sample_job):
        result = job_service.list_jobs()
        assert result.total >= 1
        assert len(result.jobs) >= 1
        assert result.page == 1
        assert result.page_size == 20

    def test_filter_by_status(self, job_service, sample_job):
        result = job_service.list_jobs(status="saved")
        assert all(j.status == "saved" for j in result.jobs)

    def test_filter_by_source(self, job_service, sample_job):
        result = job_service.list_jobs(source="remoteok")
        assert all(j.source == "remoteok" for j in result.jobs)

    def test_filter_scored_true(self, job_service, sample_job, scored_job):
        result = job_service.list_jobs(scored=True)
        assert all(j.match_score is not None for j in result.jobs)

    def test_filter_scored_false(self, job_service, sample_job, scored_job):
        result = job_service.list_jobs(scored=False)
        assert all(j.match_score is None for j in result.jobs)

    def test_pagination(self, job_service, sample_job, scored_job):
        result = job_service.list_jobs(page=1, page_size=1)
        assert len(result.jobs) == 1
        assert result.page_size == 1

    def test_sort_by_match_score(self, job_service, sample_job, scored_job):
        result = job_service.list_jobs(sort_by="match_score", order="desc")
        scores = [j.match_score for j in result.jobs if j.match_score is not None]
        assert scores == sorted(scores, reverse=True)

    def test_invalid_sort_by_raises_value_error(self, job_service):
        with pytest.raises(ValueError, match="Invalid sort_by"):
            job_service.list_jobs(sort_by="invalid_col")

    def test_invalid_order_raises_value_error(self, job_service):
        with pytest.raises(ValueError, match="Invalid order"):
            job_service.list_jobs(order="sideways")

    def test_needs_rescore_false_when_no_score(self, job_service, sample_job):
        now = datetime.now(UTC)
        result = job_service.list_jobs(current_resume_uploaded_at=now)
        unscored = [j for j in result.jobs if j.id == sample_job.id]
        assert len(unscored) == 1
        assert unscored[0].needs_rescore is False

    def test_needs_rescore_false_when_score_matches_resume(
        self, job_service, scored_job
    ):
        result = job_service.list_jobs(
            current_resume_uploaded_at=scored_job.resume_uploaded_at
        )
        match = [j for j in result.jobs if j.id == scored_job.id]
        assert len(match) == 1
        assert match[0].needs_rescore is False

    def test_needs_rescore_true_when_resume_changed(self, job_service, scored_job):
        newer_ts = datetime(2099, 1, 1, tzinfo=UTC)
        result = job_service.list_jobs(current_resume_uploaded_at=newer_ts)
        match = [j for j in result.jobs if j.id == scored_job.id]
        assert len(match) == 1
        assert match[0].needs_rescore is True


# ---------------------------------------------------------------------------
# get_job
# ---------------------------------------------------------------------------

class TestGetJob:

    def test_returns_job_response(self, job_service, sample_job):
        from app.schemas.job import JobResponse  # noqa: PLC0415

        result = job_service.get_job(sample_job.id)
        assert isinstance(result, JobResponse)
        assert str(result.id) == str(sample_job.id)
        assert result.title == "Backend Engineer"
        assert result.company == "Acme Corp"

    def test_not_found_raises_lookup_error(self, job_service):
        with pytest.raises(LookupError, match="not found"):
            job_service.get_job(uuid.uuid4())

    def test_needs_rescore_propagated(self, job_service, scored_job):
        newer_ts = datetime(2099, 1, 1, tzinfo=UTC)
        result = job_service.get_job(
            scored_job.id,
            current_resume_uploaded_at=newer_ts,
        )
        assert result.needs_rescore is True

    def test_full_fields_present(self, job_service, scored_job):
        result = job_service.get_job(scored_job.id)
        assert result.match_score == 82
        assert result.missing_skills == ["Rust", "CUDA"]
        assert result.match_summary is not None
        assert result.description is not None


# ---------------------------------------------------------------------------
# update_job
# ---------------------------------------------------------------------------

class TestUpdateJob:

    def test_update_status(self, job_service, sample_job):
        from app.schemas.job import JobUpdateRequest  # noqa: PLC0415

        result = job_service.update_job(
            sample_job.id,
            JobUpdateRequest(status="applied"),
        )
        assert result.status == "applied"

    def test_update_notes(self, job_service, sample_job):
        from app.schemas.job import JobUpdateRequest  # noqa: PLC0415

        result = job_service.update_job(
            sample_job.id,
            JobUpdateRequest(notes="Called recruiter"),
        )
        assert result.notes == "Called recruiter"

    def test_update_both_fields(self, job_service, sample_job):
        from app.schemas.job import JobUpdateRequest  # noqa: PLC0415

        result = job_service.update_job(
            sample_job.id,
            JobUpdateRequest(status="interview", notes="Tech screen scheduled"),
        )
        assert result.status == "interview"
        assert result.notes == "Tech screen scheduled"

    def test_empty_body_is_noop(self, job_service, sample_job):
        from app.schemas.job import JobUpdateRequest  # noqa: PLC0415

        result = job_service.update_job(
            sample_job.id,
            JobUpdateRequest(),
        )
        assert result.status == "saved"  # unchanged default

    def test_invalid_status_raises_value_error(self, job_service, sample_job):
        from app.schemas.job import JobUpdateRequest  # noqa: PLC0415

        with pytest.raises(ValueError, match="Invalid status"):
            job_service.update_job(
                sample_job.id,
                JobUpdateRequest.model_construct(status="ghost"),
            )

    def test_not_found_raises_lookup_error(self, job_service):
        from app.schemas.job import JobUpdateRequest  # noqa: PLC0415

        with pytest.raises(LookupError, match="not found"):
            job_service.update_job(uuid.uuid4(), JobUpdateRequest(status="applied"))

    def test_returns_job_update_response(self, job_service, sample_job):
        from app.schemas.job import JobUpdateRequest, JobUpdateResponse  # noqa: PLC0415

        result = job_service.update_job(
            sample_job.id,
            JobUpdateRequest(status="offer"),
        )
        assert isinstance(result, JobUpdateResponse)
        assert str(result.id) == str(sample_job.id)


# ---------------------------------------------------------------------------
# delete_job
# ---------------------------------------------------------------------------

class TestDeleteJob:

    def test_delete_removes_job(self, job_service, sample_job):
        from app.schemas.job import JobUpdateRequest  # noqa: PLC0415
        job_service.update_job(sample_job.id, JobUpdateRequest(status="applied", notes="Note"))
        job_service.delete_job(sample_job.id)
        res = job_service.get_job(sample_job.id)
        assert res.status == "saved"
        assert res.notes is None

    def test_delete_returns_none(self, job_service, sample_job):
        result = job_service.delete_job(sample_job.id)
        assert result is None

    def test_not_found_raises_lookup_error(self, job_service):
        with pytest.raises(LookupError, match="not found"):
            job_service.delete_job(uuid.uuid4())


# ---------------------------------------------------------------------------
# upsert_jobs
# ---------------------------------------------------------------------------

class TestUpsertJobs:

    def test_inserts_new_jobs(self, job_service):
        from app.schemas.job import JobUpsertData  # noqa: PLC0415

        jobs = [
            JobUpsertData(
                title="SWE",
                company="Acme",
                description="Build stuff",
                url="https://upsert-test.example.com/job/1",
                source="remoteok",
            ),
        ]
        count = job_service.upsert_jobs(jobs)
        assert count == 1

    def test_skips_duplicate_url(self, job_service):
        from app.schemas.job import JobUpsertData  # noqa: PLC0415

        data = JobUpsertData(
            title="SWE",
            company="Acme",
            description="Build stuff",
            url="https://upsert-dedup.example.com/job/1",
            source="remoteok",
        )
        first = job_service.upsert_jobs([data])
        second = job_service.upsert_jobs([data])
        assert first == 1
        assert second == 0

    def test_mixed_batch(self, job_service):
        from app.schemas.job import JobUpsertData  # noqa: PLC0415

        url_existing = "https://upsert-mixed.example.com/existing"
        existing = JobUpsertData(
            title="Existing",
            company="Co",
            description="desc",
            url=url_existing,
            source="remoteok",
        )
        job_service.upsert_jobs([existing])

        new_job = JobUpsertData(
            title="New",
            company="Co",
            description="desc",
            url="https://upsert-mixed.example.com/new",
            source="remoteok",
        )
        count = job_service.upsert_jobs([existing, new_job])
        assert count == 1

    def test_empty_list_returns_zero(self, job_service):
        count = job_service.upsert_jobs([])
        assert count == 0

    def test_upserted_job_has_saved_status(self, job_service, db):
        from sqlalchemy import select  # noqa: PLC0415

        from app.models.job import Job  # noqa: PLC0415
        from app.schemas.job import JobUpsertData  # noqa: PLC0415

        url = "https://upsert-status.example.com/job/1"
        job_service.upsert_jobs([
            JobUpsertData(
                title="X",
                company="Y",
                description="desc",
                url=url,
                source="yc_jobs",
            )
        ])
        row = db.scalar(select(Job).where(Job.url == url))
        assert row is not None
        job_res = job_service.get_job(row.id)
        assert job_res.status == "saved"
