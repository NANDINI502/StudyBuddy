"""Build the demo class again from scratch. The app also builds it on the first visit.

    python -m scripts.seed_demo
"""

from app import db, demo


def main():
    db.migrate()
    with db.engine().begin() as conn:
        demo.install(conn)
    print(f"Demo class ready with {len(demo.NAMES)} made-up students.")


if __name__ == "__main__":
    main()
