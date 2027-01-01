"""Optional profile fields and conservative, evidence-based checks."""

from datetime import date
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

LocationStatus = Literal["setup", "match", "review", "unknown"]

# ISO 3166-1 alpha-2. The profile form localizes these codes with Intl.DisplayNames.
COUNTRIES = """
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ
DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU
ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ
LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA
RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ
VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW
""".split()


class CandidateAnswers(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    work_country: str | None = None
    open_to_relocation: bool | None = Field(None, strict=True)
    graduation_month: date | None = None
    available_from: date | None = None
    available_until: date | None = None

    @field_validator("work_country")
    @classmethod
    def valid_country(cls, value: str | None) -> str | None:
        if value is not None and value not in COUNTRIES:
            raise ValueError("Choose a valid work country.")
        return value

    @model_validator(mode="after")
    def validate_answers(self) -> Self:
        if self.available_from and self.available_until and self.available_from > self.available_until:
            raise ValueError("Available until must be on or after available from.")
        if self.graduation_month and self.graduation_month.day != 1:
            raise ValueError("Use the first day of the graduation month.")
        if not any(value is not None for value in self.model_dump().values()):
            raise ValueError("Complete at least one field or clear your profile.")
        return self


class LocationCheck(BaseModel):
    status: LocationStatus
    remote_country: str | None = None


class RequirementCheck(BaseModel):
    status: Literal["setup", "unknown", "match", "review"] = "unknown"
    evidence: str | None = None
    message: str = "No clear requirement found. Confirm with the employer."
