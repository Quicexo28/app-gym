"""Alta de alimentos (`POST /api/v1/diet/foods`): reintentar con el mismo `client_ref` no duplica.

Contra Postgres real (el indice unico parcial es la garantia); si no responde, se saltan.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

# Fixtures y fabricas de la base temporal (pytest las registra al importarlas).
from test_account_deletion import _auth_headers, _client, _new_user, pg_engine, pg_url  # noqa: F401

import app.api.v1.endpoints.diet.foods as foods_endpoint
from app.db.models import FoodProduct
from app.db.models_auth import User

FOOD = {"name": "Arepa de la casa", "energy_kcal": 210.0, "protein_g": 5.0}


@pytest.fixture
def client(pg_engine):  # noqa: F811
    return _client(pg_engine)


def _user(engine) -> User:
    with Session(engine, expire_on_commit=False) as db:
        user = _new_user(db)
        db.commit()
        return user


def _post(client, user: User, body: dict):
    return client.post("/api/v1/diet/foods", json=body, headers=_auth_headers(user))


def _count(engine, user: User) -> int:
    with Session(engine) as db:
        return db.execute(
            select(func.count()).select_from(FoodProduct).where(
                FoodProduct.created_by_user_id == user.id
            )
        ).scalar_one()


def test_retry_with_the_same_client_ref_returns_the_food_already_created(client, pg_engine) -> None:  # noqa: F811
    user = _user(pg_engine)
    body = {**FOOD, "client_ref": f"food_{uuid.uuid4().hex}"}

    first = _post(client, user, body)
    retry = _post(client, user, body)

    assert first.status_code == 201, first.text
    assert retry.status_code == 200, retry.text
    assert retry.json() == first.json()
    assert _count(pg_engine, user) == 1


def test_retry_returns_the_stored_food_even_if_the_form_changed(client, pg_engine) -> None:  # noqa: F811
    # El cliente compara y corrige con PATCH; el servidor no crea un segundo alimento.
    user = _user(pg_engine)
    ref = f"food_{uuid.uuid4().hex}"

    first = _post(client, user, {**FOOD, "client_ref": ref})
    retry = _post(client, user, {**FOOD, "protein_g": 7.0, "client_ref": ref})

    assert retry.status_code == 200
    assert retry.json()["id"] == first.json()["id"]
    assert retry.json()["protein_g"] == 5.0
    assert _count(pg_engine, user) == 1


def test_a_client_ref_never_returns_another_persons_food(client, pg_engine) -> None:  # noqa: F811
    owner = _user(pg_engine)
    other = _user(pg_engine)
    body = {**FOOD, "client_ref": f"food_{uuid.uuid4().hex}"}

    mine = _post(client, owner, body)
    theirs = _post(client, other, body)

    assert theirs.status_code == 201, theirs.text
    assert theirs.json()["id"] != mine.json()["id"]
    assert theirs.json()["owner_user_id"] == str(other.id)
    assert (_count(pg_engine, owner), _count(pg_engine, other)) == (1, 1)


def test_without_client_ref_each_post_creates_a_food(client, pg_engine) -> None:  # noqa: F811
    user = _user(pg_engine)

    assert _post(client, user, FOOD).status_code == 201
    assert _post(client, user, FOOD).status_code == 201
    assert _count(pg_engine, user) == 2


def test_barcode_retry_with_the_same_client_ref_returns_the_product(client, pg_engine) -> None:  # noqa: F811
    user = _user(pg_engine)
    body = {**FOOD, "barcode": str(uuid.uuid4().int)[:13], "client_ref": f"food_{uuid.uuid4().hex}"}

    first = _post(client, user, body)
    retry = _post(client, user, body)
    # Otro envio con el mismo codigo y sin ese ref sigue chocando con el catalogo compartido.
    clash = _post(client, user, {**body, "client_ref": None})

    assert first.status_code == 201, first.text
    assert retry.status_code == 200
    assert retry.json()["id"] == first.json()["id"]
    assert clash.status_code == 409


def test_race_on_the_same_client_ref_returns_the_winner(client, pg_engine, monkeypatch) -> None:  # noqa: F811
    # Dos envios a la vez: el segundo no ve al primero en la busqueda y choca con el indice.
    user = _user(pg_engine)
    body = {**FOOD, "client_ref": f"food_{uuid.uuid4().hex}"}
    first = _post(client, user, body)

    real_find = foods_endpoint._find_food_by_client_ref
    calls: list[int] = []

    def find_missing_first_time(*args):
        calls.append(1)
        return None if len(calls) == 1 else real_find(*args)

    monkeypatch.setattr(foods_endpoint, "_find_food_by_client_ref", find_missing_first_time)
    retry = _post(client, user, body)

    assert retry.status_code == 200, retry.text
    assert retry.json()["id"] == first.json()["id"]
    assert len(calls) == 2
    assert _count(pg_engine, user) == 1
