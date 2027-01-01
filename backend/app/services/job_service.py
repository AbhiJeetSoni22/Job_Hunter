"""
services/job_service.py

All business logic for job CRUD, deduplication, and stale-score detection.

Multi-user architecture:
  - Job is a global scraped listing deduplicated by canonical URL.
  - UserJob holds user-specific state: status, notes, match_score, missing_skills,
    match_summary, matched_at, resume_uploaded_at.
  - delete_job removes ONLY the user's UserJob relationship, preserving the global Job.
  - All listing, querying, updating, and scoring are scoped by user_id.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import cast

from sqlalchemy import and_, asc, desc, false, func, or_, select
from sqlalchemy.orm import Session

from app.locations import clean_location
from app.models.candidate_profile import CandidateProfile
from app.models.job import Job
from app.models.resume import Resume
from app.models.user_job import UserJob
from app.schemas.job import (
    JobListItem,
    JobResponse,
    JobUpdateRequest,
    JobUpdateResponse,
    JobUpsertData,
    PaginatedJobList,
)
from app.schemas.profile import LocationCheck, LocationStatus
from app.services.eligibility import includes_country, location_check, remote_region
from app.services.match_service import recommendation_label
from app.services.requirements import compare_requirements

logger = logging.getLogger(__name__)

VALID_SORT_COLUMNS = {"created_at", "posted_at", "match_score"}
VALID_ORDER = {"asc", "desc"}
VALID_STATUSES = {"saved", "applied", "interview", "offer", "rejected"}

# Job lifecycle (docs/ARCHITECTURE.md §7 Data Flow — Job Lifecycle)
EXPIRE_AFTER_MISSING_SYNCS = 2


class JobService:
    def __init__(self, db: Session, user_id: uuid.UUID | str | None = None) -> None:
        self.db = db
        self.user_id = user_id

    def _resolve_user_id(self, user_id: uuid.UUID | str | None) -> uuid.UUID:
        uid = user_id or self.user_id
        if not uid:
            raise ValueError("user_id is required for user-scoped job operations")
        return uuid.UUID(str(uid)) if not isinstance(uid, uuid.UUID) else uid

    # ── List ──────────────────────────────────────────────────────────────

    def list_jobs(
        self,
        user_id: uuid.UUID | None = None,
        *,
        page: int = 1,
        page_size: int = 20,
        sort_by: str = "created_at",
        order: str = "desc",
        status: str | None = None,
        source: str | None = None,
        scored: bool | None = None,
        current_resume_uploaded_at: datetime | None = None,
        include_expired: bool = False,
        search: str | None = None,
        eligibility: LocationStatus | None = None,
    ) -> PaginatedJobList:
        if sort_by not in VALID_SORT_COLUMNS:
            raise ValueError(
                f"Invalid sort_by '{sort_by}'. Must be one of: {', '.join(sorted(VALID_SORT_COLUMNS))}"
            )
        if order not in VALID_ORDER:
            raise ValueError(f"Invalid order '{order}'. Must be 'asc' or 'desc'.")

        uid = self._resolve_user_id(user_id)
        profile = self.db.get(CandidateProfile, uid)
        country = profile.work_country if profile else None
        region = remote_region()
        query = (
            select(Job, UserJob, region)
            .outerjoin(
                UserJob,
                and_(UserJob.job_id == Job.id, UserJob.user_id == uid),
            )
        )

        if not include_expired:
            query = query.where(Job.expired_at.is_(None))
        if eligibility:
            if country is None or eligibility == "setup":
                if country is not None or eligibility != "setup":
                    query = query.where(false())
            elif eligibility == "match":
                query = query.where(includes_country(region, country))
            elif eligibility == "review":
                query = query.where(~includes_country(region, country))
            else:
                query = query.where(region.is_(None))
        if search and search.strip():
            term = search.strip()
            query = query.where(or_(
                Job.title.icontains(term, autoescape=True),
                Job.company.icontains(term, autoescape=True),
                Job.location.icontains(term, autoescape=True),
            ))
        if status is not None:
            query = query.where(func.coalesce(UserJob.status, "saved") == status)
        if source is not None:
            query = query.where(Job.source == source)
        if scored is True:
            query = query.where(UserJob.match_score.isnot(None))
        if scored is False:
            query = query.where(or_(UserJob.id.is_(None), UserJob.match_score.is_(None)))

        if sort_by == "match_score":
            sort_col = UserJob.match_score
        else:
            sort_col = getattr(Job, sort_by)

        query = query.order_by(
            desc(sort_col).nulls_last() if order == "desc" else asc(sort_col).nulls_last()
        )

        total = self.db.scalar(
            select(func.count()).select_from(query.subquery())
        )

        offset = (page - 1) * page_size
        rows = self.db.execute(query.offset(offset).limit(page_size)).all()

        items = [
            self._to_list_item(
                job, user_job, current_resume_uploaded_at, location_check(country, remote), profile
            )
            for job, user_job, remote in rows
        ]

        return PaginatedJobList(
            has_work_country=bool(country),
            jobs=items,
            total=total or 0,
            page=page,
            page_size=page_size,
        )

    # ── Detail ────────────────────────────────────────────────────────────

    def get_job(
        self,
        job_id: uuid.UUID,
        user_id: uuid.UUID | None = None,
        current_resume_uploaded_at: datetime | None = None,
    ) -> JobResponse:
        uid = self._resolve_user_id(user_id)
        row = self.db.execute(select(Job, remote_region()).where(Job.id == job_id)).one_or_none()
        if row is None:
            raise LookupError(f"Job {job_id} not found")
        job, region = row
        profile = self.db.get(CandidateProfile, uid)
        user_job = self.db.scalar(
            select(UserJob).where(
                UserJob.job_id == job.id,
                UserJob.user_id == uid,
            )
        )
        return self._to_response(
            job, user_job, current_resume_uploaded_at,
            location_check(profile.work_country if profile else None, region), profile,
        )

    # ── Update ────────────────────────────────────────────────────────────

    def update_job(
        self,
        job_id: uuid.UUID,
        body: JobUpdateRequest,
        user_id: uuid.UUID | None = None,
    ) -> JobUpdateResponse:
        uid = self._resolve_user_id(user_id)
        job = self.db.get(Job, str(job_id))
        if job is None:
            raise LookupError(f"Job {job_id} not found")

        if body.status is not None and body.status not in VALID_STATUSES:
            raise ValueError(
                f"Invalid status '{body.status}'. "
                f"Must be one of: {', '.join(sorted(VALID_STATUSES))}"
            )

        user_job = self.db.scalar(
            select(UserJob).where(
                UserJob.job_id == job.id,
                UserJob.user_id == uid,
            )
        )
        now = datetime.now(UTC)
        if user_job is None:
            user_job = UserJob(
                id=uuid.uuid4(),
                user_id=uid,
                job_id=job.id,
                status=body.status if body.status is not None else "saved",
                notes=body.notes,
                created_at=now,
                updated_at=now,
            )
            self.db.add(user_job)
        else:
            if body.status is not None:
                user_job.status = body.status
            if body.notes is not None:
                user_job.notes = body.notes
            user_job.updated_at = now

        self.db.commit()
        self.db.refresh(user_job)

        return JobUpdateResponse(
            id=job.id,
            status=user_job.status,
            notes=user_job.notes,
        )

    # ── Delete ────────────────────────────────────────────────────────────

    def delete_job(self, job_id: uuid.UUID, user_id: uuid.UUID | None = None) -> None:
        """
        Delete the user's relationship/data for this job.

        Never deletes the global Job record, so other users can still access it.
        """
        uid = self._resolve_user_id(user_id)
        job = self.db.get(Job, str(job_id))
        if job is None:
            raise LookupError(f"Job {job_id} not found")

        user_job = self.db.scalar(
            select(UserJob).where(
                UserJob.job_id == job.id,
                UserJob.user_id == uid,
            )
        )
        if user_job is not None:
            self.db.delete(user_job)
            self.db.commit()

    # ── Unscored / Stale Jobs Query ──────────────────────────────────────────

    def find_unscored_and_stale_job_ids(
        self,
        user_id: uuid.UUID | None = None,
        include_stale: bool = True,
        limit: int | None = 50,
    ) -> list[uuid.UUID]:
        """
        Find global jobs that are not scored or have stale scores for user.
        Strictly excludes expired jobs. Scoped to the specified user.
        """
        uid = self._resolve_user_id(user_id)

        active_resume = (
            self.db.query(Resume)
            .filter(Resume.user_id == uid)
            .order_by(Resume.uploaded_at.desc())
            .first()
        )
        if active_resume is None:
            return []

        resume_uploaded_at = active_resume.uploaded_at

        query = (
            select(Job.id)
            .outerjoin(
                UserJob,
                and_(UserJob.job_id == Job.id, UserJob.user_id == uid),
            )
            .where(Job.expired_at.is_(None))
        )

        unscored_cond = or_(
            UserJob.id.is_(None),
            UserJob.match_score.is_(None),
        )

        if include_stale:
            stale_cond = and_(
                UserJob.match_score.isnot(None),
                or_(
                    UserJob.resume_uploaded_at.is_(None),
                    UserJob.resume_uploaded_at != resume_uploaded_at,
                ),
            )
            query = query.where(or_(unscored_cond, stale_cond))
        else:
            query = query.where(unscored_cond)

        query = query.order_by(desc(Job.created_at))

        if limit is not None:
            query = query.limit(limit)

        return list(self.db.scalars(query).all())

    def count_active_jobs(self, source: str | None = None) -> int:
        """Return the number of active (non-expired) jobs, optionally filtered by source."""
        stmt = select(func.count(Job.id)).where(Job.expired_at.is_(None))
        if source is not None:
            stmt = stmt.where(Job.source == source)
        return self.db.scalar(stmt) or 0

    # ── Upsert (called by scraper_service) ────────────────────────────────

    def upsert_jobs(
        self,
        jobs: list[JobUpsertData],
        new_job_ids: list[str] | None = None,
        source: str | None = None,
        age_missing: bool = True,
    ) -> int:
        """
        Insert new global jobs; mark existing jobs (by URL) as seen; skip nothing.
        If age_missing is True, ages active jobs of this source not present in the batch.
        Transaction-safe: rolls back session on failure.
        """
        now = datetime.now(UTC)
        batch_source = source or (jobs[0].source if jobs else None)

        try:
            urls = [data.url for data in jobs]
            existing_by_url: dict[str, Job] = {}
            if urls:
                existing_rows = self.db.scalars(
                    select(Job).where(Job.url.in_(urls))
                ).all()
                existing_by_url = {job.url: job for job in existing_rows}

            seen_urls: set[str] = set()
            new_count = 0
            committed_new_ids: list[str] = []

            for data in jobs:
                seen_urls.add(data.url)
                existing = existing_by_url.get(data.url)

                if existing is not None:
                    # A detail fetch can upgrade a previously stored card without
                    # replacing user-specific tracking, notes or match records.
                    if existing.source == data.source:
                        if data.has_role_details:
                            existing.description = data.description
                        if data.location and (data.has_role_details or not existing.location):
                            existing.location = data.location
                    self._mark_seen(existing, now)
                    logger.debug("upsert seen existing url=%s", data.url)
                    continue

                job = Job(
                    id=uuid.uuid4(),
                    title=data.title,
                    company=data.company,
                    company_url=data.company_url,
                    description=data.description,
                    url=data.url,
                    source=data.source,
                    location=data.location,
                    posted_at=data.posted_at,
                    last_seen_at=now,
                    missing_sync_count=0,
                    created_at=now,
                    updated_at=now,
                )
                self.db.add(job)
                new_count += 1
                committed_new_ids.append(str(job.id))
                logger.debug("upsert new job url=%s", data.url)

            if batch_source is not None and age_missing:
                self._age_missing_jobs(batch_source, seen_urls, now)

            self.db.commit()

            if new_job_ids is not None:
                new_job_ids.extend(committed_new_ids)

            logger.info("upsert complete new=%d age_missing=%s", new_count, age_missing)
            return new_count
        except Exception:
            self.db.rollback()
            logger.error("upsert_jobs failed, rolling back transaction", exc_info=True)
            raise

    # ── Cleanup (called by app/cleanup.py) ─────────────────────────────────

    def cleanup_expired_jobs(self, *, days: int = 30) -> int:
        """
        Permanently delete expired jobs older than `days` with no
        meaningful user interaction across ANY user.
        """
        cutoff = datetime.now(UTC) - timedelta(days=days)

        stmt = (
            select(Job)
            .where(
                Job.expired_at.isnot(None),
                Job.expired_at <= cutoff,
                ~Job.user_jobs.any(
                    or_(
                        UserJob.status != "saved",
                        and_(UserJob.notes.isnot(None), UserJob.notes != ""),
                    )
                ),
            )
        )
        rows = self.db.scalars(stmt).all()
        deleted = len(rows)

        for job in rows:
            self.db.delete(job)
        self.db.commit()

        logger.info("cleanup_expired_jobs deleted=%d cutoff_days=%d", deleted, days)
        return deleted

    # ── Private helpers ───────────────────────────────────────────────────

    @staticmethod
    def _mark_seen(job: Job, now: datetime) -> None:
        """Reset lifecycle state for a job whose URL appeared in this sync."""
        job.last_seen_at = now
        job.missing_sync_count = 0
        if job.expired_at is not None:
            job.expired_at = cast(datetime | None, None)

    def _age_missing_jobs(
        self,
        source: str,
        seen_urls: set[str],
        now: datetime,
    ) -> None:
        """Bump missing_sync_count for every active job of `source` not in batch."""
        stmt = select(Job).where(
            Job.source == source,
            Job.expired_at.is_(None),
        )
        if seen_urls:
            stmt = stmt.where(Job.url.notin_(seen_urls))

        rows = self.db.scalars(stmt).all()
        for job in rows:
            job.missing_sync_count += 1
            if job.missing_sync_count >= EXPIRE_AFTER_MISSING_SYNCS:
                job.expired_at = now

    @staticmethod
    def _compute_needs_rescore(
        user_job: UserJob | None,
        current_resume_uploaded_at: datetime | None,
    ) -> bool:
        if user_job is None or user_job.match_score is None:
            return False
        if current_resume_uploaded_at is None:
            return False
        return user_job.resume_uploaded_at != current_resume_uploaded_at

    def _to_list_item(
        self,
        job: Job,
        user_job: UserJob | None,
        current_resume_uploaded_at: datetime | None,
        check: LocationCheck,
        profile: CandidateProfile | None,
    ) -> JobListItem:
        status = user_job.status if user_job else "saved"
        match_score = user_job.match_score if user_job else None
        return JobListItem(
            location_check=check,
            requirements=compare_requirements(job.description, profile),
            id=job.id,
            title=job.title,
            company=job.company,
            company_url=job.company_url,
            url=job.url,
            source=job.source,
            location=clean_location(job.location) if job.source == "yc_jobs" else job.location,
            status=status,
            match_score=match_score,
            needs_rescore=self._compute_needs_rescore(user_job, current_resume_uploaded_at),
            recommendation_label=recommendation_label(match_score),
            expired_at=job.expired_at,
            posted_at=job.posted_at,
            created_at=job.created_at,
            updated_at=user_job.updated_at if user_job else job.updated_at,
        )

    def _to_response(
        self,
        job: Job,
        user_job: UserJob | None,
        current_resume_uploaded_at: datetime | None,
        check: LocationCheck,
        profile: CandidateProfile | None,
    ) -> JobResponse:
        status = user_job.status if user_job else "saved"
        notes = user_job.notes if user_job else None
        match_score = user_job.match_score if user_job else None
        missing_skills = user_job.missing_skills if user_job else None
        match_summary = user_job.match_summary if user_job else None
        matched_at = user_job.matched_at if user_job else None
        resume_uploaded_at = user_job.resume_uploaded_at if user_job else None
        return JobResponse(
            location_check=check,
            requirements=compare_requirements(job.description, profile),
            id=job.id,
            title=job.title,
            company=job.company,
            company_url=job.company_url,
            description=job.description,
            url=job.url,
            source=job.source,
            location=clean_location(job.location) if job.source == "yc_jobs" else job.location,
            status=status,
            notes=notes,
            match_score=match_score,
            missing_skills=missing_skills,
            match_summary=match_summary,
            matched_at=matched_at,
            needs_rescore=self._compute_needs_rescore(user_job, current_resume_uploaded_at),
            recommendation_label=recommendation_label(match_score),
            resume_uploaded_at=resume_uploaded_at,
            expired_at=job.expired_at,
            posted_at=job.posted_at,
            created_at=job.created_at,
            updated_at=user_job.updated_at if user_job else job.updated_at,
        )
