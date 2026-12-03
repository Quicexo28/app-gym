from __future__ import annotations

import json
from pathlib import Path

import pytest
from diet_support import FakeDietDb, _make_food, _make_user

from app.api.v1.endpoints.diet.entries import _snapshot_from_food_product
from app.api.v1.endpoints.diet.foods import _serialize_food, search_foods
from app.nutrition.mapping import catalog_energy_kcal

TCAC = {
    item["codigo"]: item["nutrientes"]
    for item in json.loads(
        (Path(__file__).resolve().parents[1] / "data" / "tcac_2018.json").read_text("utf-8")
    )
}


def _energy(code: str) -> float | None:
    n = TCAC[code]
    return catalog_energy_kcal("tcac", n["energy_kcal"], n["protein_g"], n["carbs_g"], n["fat_g"])


@pytest.mark.parametrize("code", ["D008", "B068", "B024", "F016"])
def test_broken_tcac_energy_is_reported_as_missing(code: str) -> None:
    assert _energy(code) is None


def test_consistent_tcac_energy_is_kept() -> None:
    assert _energy("A033") == TCAC["A033"]["energy_kcal"]


def test_low_energy_food_and_other_sources_are_untouched() -> None:
    # Casi sin macros: 0 kcal es creible (agua, sal).
    assert catalog_energy_kcal("tcac", 0.0, 0.0, 0.0, 0.0) == 0.0
    # Un alimento que escribio el usuario no se corrige (p. ej. polialcoholes).
    assert catalog_energy_kcal("user_manual", 0.0, 0.0, 100.0, 0.0) == 0.0


def test_food_response_and_new_entry_do_not_report_zero_kcal() -> None:
    oil = _make_food(source="tcac", energy_kcal=0.0, protein_g=0.0, carbs_g=0.0, fat_g=100.0)
    oil.micronutrients = {}

    assert _serialize_food(oil).energy_kcal is None
    snapshot = _snapshot_from_food_product(oil, 15.0)
    assert snapshot["energy_kcal"] is None
    assert snapshot["fat_g"] == pytest.approx(15.0)


def test_kcal_filter_leaves_out_foods_without_energy() -> None:
    oil = _make_food(source="tcac", energy_kcal=0.0, protein_g=0.0, carbs_g=0.0, fat_g=100.0)
    apple = _make_food(energy_kcal=52.0)
    for food in (oil, apple):
        food.micronutrients = {}
    user = _make_user()

    def search(max_kcal: float | None) -> list[str]:
        db = FakeDietDb(scalars_list=[oil, apple])
        items = search_foods(
            user, db, q="", category=None, min_kcal=None, max_kcal=max_kcal,
            min_protein=None, max_protein=None, min_carbs=None, max_carbs=None,
            min_fat=None, max_fat=None, limit=20,
        )
        return [item.id for item in items]

    assert search(None) == [str(oil.id), str(apple.id)]
    assert search(100.0) == [str(apple.id)]
