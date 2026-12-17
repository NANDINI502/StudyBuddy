"""Create missing tables. Uses the unpooled URL when there is one. Safe to run twice."""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import db
from app.config import settings

url = os.environ.get("DATABASE_URL_UNPOOLED") or settings().database_url
db.migrate(db.make_engine(url))
print("Tables are ready.")
