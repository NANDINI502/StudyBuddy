from scripts.verify_bank import problems


def test_built_in_course_is_sound():
    assert problems() == []
