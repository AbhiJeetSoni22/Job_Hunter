"""Candidate profile for the authenticated account only."""

from fastapi import APIRouter, Response
from sqlalchemy import delete, func
from sqlalchemy.dialects.postgresql import insert

from app.dependencies import CurrentUser, DbSession
from app.models.candidate_profile import CandidateProfile
from app.schemas.job import ApiResponse
from app.schemas.profile import COUNTRIES, CandidateAnswers

router = APIRouter(prefix="/profile", tags=["profile"])


@router.get("/countries", response_model=ApiResponse[list[str]])
def profile_countries(user: CurrentUser) -> ApiResponse[list[str]]:
    return ApiResponse(data=COUNTRIES)


@router.get("", response_model=ApiResponse[CandidateAnswers | None])
def get_profile(user: CurrentUser, db: DbSession, response: Response) -> ApiResponse[CandidateAnswers | None]:
    response.headers["Cache-Control"] = "private, no-store"
    row = db.get(CandidateProfile, user.id)
    return ApiResponse(data=CandidateAnswers.model_validate(row) if row else None)


@router.put("", response_model=ApiResponse[CandidateAnswers])
def save_profile(
    answers: CandidateAnswers, user: CurrentUser, db: DbSession
) -> ApiResponse[CandidateAnswers]:
    values = answers.model_dump()
    stmt = insert(CandidateProfile).values(user_id=user.id, **values)
    db.execute(stmt.on_conflict_do_update(
        index_elements=[CandidateProfile.user_id], set_={**values, "updated_at": func.now()}
    ))
    db.commit()
    return ApiResponse(data=answers)


@router.delete("", status_code=204)
def clear_profile(user: CurrentUser, db: DbSession) -> Response:
    db.execute(delete(CandidateProfile).where(CandidateProfile.user_id == user.id))
    db.commit()
    return Response(status_code=204)
