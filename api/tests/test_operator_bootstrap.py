"""Exercise legacy upgrade paths without reading or changing service accounts."""

import os

import psycopg
import pytest

from facepass.manage import MIGRATIONS


@pytest.mark.parametrize(
    "rows, created, retained",
    [
        ([(1, True, True, 1)], [], True),
        ([(1, True, True, 1), (2, False, False, 1)], [], True),
        ([(1, True, True, 1), (2, True, False, 1)], [], False),
        ([(1, True, True, 1), (2, True, False, 1)], [1], True),
        ([(1, True, True, 2), (2, True, False, 1)], [], True),
        ([(1, True, True, 1), (2, True, True, 1)], [], True),
    ],
)
def test_manager_needs_a_provenance_when_multiple_legacy_accounts(rows, created, retained):
    safeguard = (MIGRATIONS / "062_operator_bootstrap.sql").read_text()
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "CREATE TEMP TABLE operators(id int,enabled boolean,account_manager boolean,revision int)"
        )
        db.execute("CREATE TEMP TABLE changes(operator_id int,action text)")
        for row in rows:
            db.execute("INSERT INTO pg_temp.operators VALUES(%s,%s,%s,%s)", row)
        for key in created:
            db.execute("INSERT INTO pg_temp.changes VALUES(%s,'operator.created')", (key,))
        db.execute(safeguard.replace("control.", "pg_temp."))
        assert (
            db.execute("SELECT account_manager FROM pg_temp.operators WHERE id=1").fetchone()[0]
            is retained
        )
