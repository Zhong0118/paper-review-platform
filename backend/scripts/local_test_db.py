"""Database targets shared by pytest, the local acceptance server and check.sh."""

import os

from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError

from app.core.config import Settings

TEST_DB_NAME = "paper_review_test"


def _local_url(value: str) -> URL:
    try:
        url = make_url(value)
    except (ArgumentError, ValueError):
        raise ValueError("invalid local PostgreSQL URL") from None
    if url.get_backend_name() != "postgresql":
        raise ValueError("tests require PostgreSQL")
    if url.host not in {"127.0.0.1", "localhost"}:
        raise ValueError("tests require a loopback host")
    if url.port != 5433:
        raise ValueError("tests require host port 5433")
    # libpq can use a different destination even with a correct URL authority.
    overrides = {"host", "hostaddr", "port", "dbname", "database", "service", "dsn"}
    if overrides.intersection(url.query) or os.getenv("PGHOSTADDR") or os.getenv("PGSERVICE"):
        raise ValueError("test database connection target overrides are not allowed")
    return url


def validate_database_target(database_url: str) -> str:
    return _local_url(database_url).set(database=TEST_DB_NAME).render_as_string(hide_password=False)


def validate_role_urls(*values: str | None) -> None:
    for value in values:
        if value is not None and _local_url(value).database != TEST_DB_NAME:
            raise ValueError(f"test role URLs must use {TEST_DB_NAME}")


def checked_test_url(settings: Settings) -> str:
    validate_role_urls(settings.migration_database_url, settings.business_database_url, settings.auth_database_url)
    return validate_database_target(settings.database_url)
