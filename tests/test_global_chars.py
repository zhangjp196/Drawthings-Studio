from types import SimpleNamespace

from services.pipeline_comic import ComicPipeline
from services.pipeline_common import chars_from_raw, chars_to_raw


def _char(cid, name):
    return {"id": cid, "name": name, "description": f"{name} 的描述", "image": ""}


def test_character_moves_between_global_and_season():
    pipe = object.__new__(ComicPipeline)
    pipe._save = lambda *args: None
    project = SimpleNamespace(characters=chars_to_raw([_char("g1", "全局甲")]))
    season = SimpleNamespace(characters=chars_to_raw([_char("s1", "本季乙")]))

    pipe.move_character(None, project, season, "s1", to_global=True)
    assert [c["id"] for c in chars_from_raw(project.characters)] == ["g1", "s1"]
    assert [c["id"] for c in chars_from_raw(season.characters)] == []

    pipe.move_character(None, project, season, "g1", to_global=False)
    assert [c["id"] for c in chars_from_raw(project.characters)] == ["s1"]
    assert [c["id"] for c in chars_from_raw(season.characters)] == ["g1"]


def test_saving_season_characters_drops_names_already_in_global():
    pipe = object.__new__(ComicPipeline)
    pipe._save = lambda *args: None
    project = SimpleNamespace(characters=chars_to_raw([_char("g1", "全局甲")]))
    season = SimpleNamespace(characters="[]", title="", arc="", count_min=0, count_max=0)
    pipe.save_season(
        SimpleNamespace(commit=lambda: None, refresh=lambda obj: None),
        project,
        season,
        characters=[_char("s1", "全局甲"), _char("s2", "本季乙")],
    )
    assert [c["id"] for c in chars_from_raw(season.characters)] == ["s2"]
