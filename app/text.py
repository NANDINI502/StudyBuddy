def num(value: float) -> str:
    """Show a number the way a person writes it: 0.2, not 0.20000000000000004."""
    rounded = round(value, 2)
    if rounded == int(rounded):
        return str(int(rounded))
    return f"{rounded:.2f}".rstrip("0")
