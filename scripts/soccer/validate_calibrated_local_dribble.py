"""Sealed calibrated holdout using body-local ball-relative dribbling."""

from validate_calibrated_ground_ball import validate_holdout


def main():
    validate_holdout(
        seed=281742,
        mode="local-dribble",
        speed=0.30,
        prefix="local-",
        feedback="slow body-local ball-relative gait with bounded heading and lateral centering",
    )


if __name__ == "__main__":
    main()
