import json
from types import SimpleNamespace
from unittest.mock import Mock

import google.generativeai as genai
import pytest

from app.ai import gemini_client as ai

VALID = {"match_score": 80, "missing_skills": [], "match_summary": "Good fit."}
OK = SimpleNamespace(text=json.dumps(VALID))


@pytest.fixture
def provider(monkeypatch: pytest.MonkeyPatch) -> Mock:
    monkeypatch.setattr(ai, "_match_pacer", ai._MatchPacer())
    clock = Mock()
    clock.monotonic.return_value = 100.0

    def advance(seconds: float) -> None:
        clock.monotonic.return_value += seconds

    clock.sleep.side_effect = advance
    monkeypatch.setattr(ai, "time", clock)
    model = Mock()
    model.clock = clock
    # Exercise the installed SDK's schema conversion without making requests.
    monkeypatch.setattr(genai.GenerativeModel, "generate_content", model.generate_content)
    return model


@pytest.mark.parametrize("bad", [
    '{"match_score": 70, broken}',
    '{"match_summary":"bad\nline"}',
    json.dumps({**VALID, "match_score": True}),
    json.dumps({**VALID, "missing_skills": [2]}),
])
def test_invalid_match_retried_once(provider: Mock, bad: str) -> None:
    provider.generate_content.side_effect = [SimpleNamespace(text=bad), OK]
    assert ai.GeminiClient().match_job("Python developer", ["Python"]) == VALID
    assert provider.generate_content.call_count == 2


def test_invalid_match_stops_without_leaking_text(provider: Mock) -> None:
    provider.generate_content.return_value = SimpleNamespace(text="private malformed response")
    with pytest.raises(ai.AIError, match="Malformed AI response") as error:
        ai.GeminiClient().match_job("Python developer", ["Python"])
    assert "private" not in str(error.value)
    assert provider.generate_content.call_count == 2


def test_quota_and_spacing_across_clients(provider: Mock) -> None:
    provider.generate_content.side_effect = [Exception("429 retry in 28.277s"), OK, OK]
    for _ in range(2):
        assert ai.GeminiClient().match_job("Python developer", ["Python"]) == VALID
    assert provider.clock.sleep.call_args_list[0].args[0] == pytest.approx(28.277)
    assert provider.clock.sleep.call_args_list[-1].args[0] == pytest.approx(4.1)


def test_long_cooldown_blocks_immediate_next_job(provider: Mock) -> None:
    provider.generate_content.side_effect = Exception("429 retry in 600s")
    for _ in range(2):
        with pytest.raises(ai.AIError):
            ai.GeminiClient().match_job("Python developer", ["Python"])
    assert provider.generate_content.call_count == 1
    provider.clock.sleep.assert_not_called()


def test_structured_retry_info() -> None:
    exc = Mock(details=[SimpleNamespace(retry_delay=SimpleNamespace(seconds=12, nanos=500000000))])
    assert ai._retry_delay(exc) == 12.5


def test_http_retry_after() -> None:
    exc = Mock(details=[], response=SimpleNamespace(headers={"Retry-After": "34"}))
    assert ai._retry_delay(exc) == 34
