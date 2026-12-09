# NextFTC fixture (synthetic)

A made-up FTC project that drives a Pedro Pathing 3 follower through NextFTC v2's Pedro module, for the `nextftc` Drive
Tuning profile (`app/tests/drive/nextftcProfile.test.mjs`). `TeamCode/build.gradle` names the NextFTC Pedro module, and
`Constants.java` holds two Pedro 3 configs and a `NextMecanumConfig` built with getter-then-set calls. Motor ports and
values are round made-up numbers, and the drive logic is left out. The NextFTC getter names follow the one example in
NextFTC's docs and are not checked against its released sources, and the NextFTC imports are left out because their
packages are not checked either. No team's code, and no text copied from NextFTC or Pedro Pathing.
