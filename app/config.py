import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _load_env_file():
    path = ROOT / ".env"
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip())


@dataclass(frozen=True)
class Settings:
    llm_base_url: str
    llm_api_key: str
    model_write: str
    model_check: str
    model_chat: str
    database_url: str
    per_student_per_day: int
    per_class_per_day: int
    cron_secret: str


@lru_cache
def settings() -> Settings:
    _load_env_file()
    env = os.environ.get
    return Settings(
        llm_base_url=env("LLM_BASE_URL", "https://api.groq.com/openai/v1"),
        llm_api_key=env("LLM_API_KEY", ""),
        model_write=env("MODEL_WRITE", "openai/gpt-oss-120b"),
        model_check=env("MODEL_CHECK", "qwen/qwen3.8-27b"),
        model_chat=env("MODEL_CHAT", "openai/gpt-oss-20b"),
        database_url=env("DATABASE_URL", "sqlite:///./local.db"),
        per_student_per_day=int(env("LIVE_AI_PER_STUDENT_PER_DAY", "10")),
        per_class_per_day=int(env("LIVE_AI_PER_CLASS_PER_DAY", "80")),
        cron_secret=env("CRON_SECRET", ""),
    )
