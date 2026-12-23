// Curated dictionary of the FTC SDK, Kinetic, and core Java types that TeamCode uses most, for the Code Editor's
// completions, hover docs, and auto-imports.  Data only: no CodeMirror, no React, no I/O, so tests and the language
// modules import it freely.
//
// Each type has its package (the auto-import), its kind, a one-line doc, its supertypes (members are inherited along
// `extends`), and its members.  A member's `returns` is the type name the completion resolver follows for chains
// (`hardwareMap.get(DcMotorEx.class, "x").getVelocity()`); `T` means "the class literal argument" (HardwareMap.get) or
// the receiver's type argument (DeviceMapping<T>.get).  Nested types use a dotted name ("DcMotor.RunMode") and are
// imported through their outer type.
//
// The Kinetic entries mirror the public API in robot/src/com/kinetic (only real members); FTC entries follow SDK 10
// through 12.  Members only in newer SDKs say so in their doc.

export type ApiTypeKind = 'class' | 'interface' | 'enum' | 'annotation';
export type ApiMemberKind = 'method' | 'field' | 'enumConstant';

export interface ApiMember {
  name: string;
  kind: ApiMemberKind;
  /** Display signature without modifiers: "setPower(double power): void", "telemetry: Telemetry", "BRAKE". */
  signature: string;
  /** Type the member yields, for chaining ("void" for none). */
  returns: string;
  doc: string;
  static?: boolean;
}

export interface ApiType {
  /** Simple name, dotted for nested types: "DcMotor", "DcMotor.RunMode". */
  name: string;
  package: string;
  kind: ApiTypeKind;
  doc: string;
  /** Supertypes whose members are inherited (by dictionary name). */
  extends?: string[];
  members: ApiMember[];
}

// ---- builders (keep the tables below short) ----

/** A method: "static name(params): Returns". */
function m(sig: string, doc: string): ApiMember {
  let s = sig.trim();
  const isStatic = s.startsWith('static ');
  if (isStatic) s = s.slice(7);
  const name = s.slice(0, s.indexOf('('));
  const close = s.lastIndexOf('):');
  const returns = close >= 0 ? s.slice(close + 2).trim() : 'void';
  return { name, kind: 'method', signature: s, returns, doc, ...(isStatic ? { static: true } : {}) };
}

/** A field: "static name: Type". */
function f(sig: string, doc: string): ApiMember {
  let s = sig.trim();
  const isStatic = s.startsWith('static ');
  if (isStatic) s = s.slice(7);
  const colon = s.indexOf(':');
  const name = s.slice(0, colon).trim();
  return { name, kind: 'field', signature: s, returns: s.slice(colon + 1).trim(), doc, ...(isStatic ? { static: true } : {}) };
}

/** Enum constants of `owner`, each "NAME: doc". */
function e(owner: string, consts: [string, string][]): ApiMember[] {
  return consts.map(([name, doc]) => ({ name, kind: 'enumConstant', signature: name, returns: owner, doc, static: true }));
}

const OPMODE_PKG = 'com.qualcomm.robotcore.eventloop.opmode';
const HW = 'com.qualcomm.robotcore.hardware';
const NAV = 'org.firstinspires.ftc.robotcore.external.navigation';
const UTIL = 'com.qualcomm.robotcore.util';
const K = 'com.kinetic';

/** Members every object has (java.lang.Object). */
export const OBJECT_MEMBERS: ApiMember[] = [
  m('equals(Object obj): boolean', 'True when the other object is equal to this one.'),
  m('hashCode(): int', 'A hash code consistent with equals.'),
  m('toString(): String', 'A readable text form of this object.'),
  m('getClass(): Class', 'The runtime class of this object.'),
];

const FTC_TYPES: ApiType[] = [
  // ---------------- OpModes and annotations ----------------
  {
    name: 'OpMode', package: OPMODE_PKG, kind: 'class',
    doc: 'Iterative OpMode: the SDK calls init, init_loop, start, loop, and stop for you.',
    members: [
      f('telemetry: Telemetry', 'Sends lines of text to the Driver Station.'),
      f('hardwareMap: HardwareMap', 'Looks up the devices in the active robot configuration by name.'),
      f('gamepad1: Gamepad', "The driver's gamepad."),
      f('gamepad2: Gamepad', "The operator's gamepad."),
      f('time: double', 'Seconds since the OpMode started (updated before each loop).'),
      f('msStuckDetectInit: int', 'Milliseconds init may run before the SDK stops the OpMode.'),
      f('msStuckDetectLoop: int', 'Milliseconds one loop may run before the SDK stops the OpMode.'),
      f('msStuckDetectStop: int', 'Milliseconds stop may run before the SDK restarts the robot.'),
      m('init(): void', 'Runs once when INIT is pressed: look up hardware here.'),
      m('init_loop(): void', 'Runs repeatedly after init until PLAY is pressed.'),
      m('start(): void', 'Runs once when PLAY is pressed.'),
      m('loop(): void', 'Runs repeatedly after PLAY until STOP: keep it fast and never sleep.'),
      m('stop(): void', 'Runs once when STOP is pressed: stop motors here.'),
      m('getRuntime(): double', 'Seconds since the OpMode was initialized (or since resetRuntime).'),
      m('resetRuntime(): void', 'Restarts the getRuntime clock at zero.'),
      m('requestOpModeStop(): void', 'Asks the SDK to stop this OpMode, as if STOP were pressed.'),
      m('terminateOpModeNow(): void', 'Stops the OpMode immediately (SDK 9 and later).'),
      m('updateTelemetry(Telemetry telemetry): void', 'Sends the telemetry now.'),
    ],
  },
  {
    name: 'LinearOpMode', package: OPMODE_PKG, kind: 'class', extends: ['OpMode'],
    doc: 'Linear OpMode: write the whole program, top to bottom, in runOpMode.',
    members: [
      m('runOpMode(): void', 'Your program: set up hardware, call waitForStart, then loop while opModeIsActive.'),
      m('waitForStart(): void', 'Pauses until PLAY (or STOP) is pressed.'),
      m('opModeIsActive(): boolean', 'True after PLAY until STOP: use it as every loop condition.'),
      m('opModeInInit(): boolean', 'True after INIT until PLAY or STOP.'),
      m('isStarted(): boolean', 'True once PLAY has been pressed.'),
      m('isStopRequested(): boolean', 'True once STOP has been pressed (or the OpMode must end).'),
      m('idle(): void', 'Gives other threads a turn; call in tight loops that do little work.'),
      m('sleep(long milliseconds): void', 'Pauses for this many milliseconds (returns early if STOP is pressed).'),
    ],
  },
  {
    name: 'TeleOp', package: OPMODE_PKG, kind: 'annotation',
    doc: 'Lists this OpMode in the Driver Station TeleOp menu.',
    members: [
      m('name(): String', 'Name shown on the Driver Station (defaults to the class name).'),
      m('group(): String', 'Group that sorts OpModes together in the menu.'),
    ],
  },
  {
    name: 'Autonomous', package: OPMODE_PKG, kind: 'annotation',
    doc: 'Lists this OpMode in the Driver Station Autonomous menu.',
    members: [
      m('name(): String', 'Name shown on the Driver Station (defaults to the class name).'),
      m('group(): String', 'Group that sorts OpModes together in the menu.'),
      m('preselectTeleOp(): String', 'TeleOp the Driver Station selects when this autonomous ends.'),
    ],
  },
  {
    name: 'Disabled', package: OPMODE_PKG, kind: 'annotation',
    doc: 'Hides this OpMode from the Driver Station without deleting it.',
    members: [],
  },

  // ---------------- Telemetry ----------------
  {
    name: 'Telemetry', package: 'org.firstinspires.ftc.robotcore.external', kind: 'interface',
    doc: 'Lines of text shown on the Driver Station; call update() to send them.',
    members: [
      m('addData(String caption, Object value): Telemetry.Item', 'Adds a "caption: value" line.'),
      m('addData(String caption, String format, Object... args): Telemetry.Item', 'Adds a line formatted like String.format.'),
      m('addLine(): Telemetry.Line', 'Adds an empty line you can add items to.'),
      m('addLine(String lineCaption): Telemetry.Line', 'Adds a line of text.'),
      m('update(): boolean', 'Sends everything added since the last update to the Driver Station.'),
      m('clear(): void', 'Removes the items not marked as retained.'),
      m('clearAll(): void', 'Removes every item and line.'),
      m('setAutoClear(boolean autoClear): void', 'True (default): each update starts a fresh screen.'),
      m('isAutoClear(): boolean', 'True when each update clears the previous items.'),
      m('setMsTransmissionInterval(int msTransmissionInterval): void', 'Minimum milliseconds between sends (default 250).'),
      m('getMsTransmissionInterval(): int', 'Minimum milliseconds between sends.'),
      m('setDisplayFormat(Telemetry.DisplayFormat displayFormat): void', 'Classic, monospace, or HTML text.'),
      m('setCaptionValueSeparator(String captionValueSeparator): void', 'Text between a caption and its value (default " : ").'),
      m('setItemSeparator(String itemSeparator): void', 'Text between items on one line (default " | ").'),
      m('setNumDecimalPlaces(int minDecimalPlaces, int maxDecimalPlaces): void', 'Decimal places used for numbers.'),
      m('removeItem(Telemetry.Item item): boolean', 'Removes one item.'),
      m('speak(String text): void', 'Speaks the text aloud on the Driver Station.'),
      m('log(): Telemetry.Log', 'A scrolling log shown below the items.'),
    ],
  },
  {
    name: 'Telemetry.Item', package: 'org.firstinspires.ftc.robotcore.external', kind: 'interface',
    doc: 'One "caption: value" telemetry item.',
    members: [
      m('setCaption(String caption): Telemetry.Item', 'Changes the caption.'),
      m('setValue(Object value): Telemetry.Item', 'Changes the value.'),
      m('setValue(String format, Object... args): Telemetry.Item', 'Changes the value, formatted like String.format.'),
      m('setRetained(Boolean retained): Telemetry.Item', 'True keeps the item when the screen is cleared.'),
      m('addData(String caption, Object value): Telemetry.Item', 'Adds another item on the same line.'),
    ],
  },
  {
    name: 'Telemetry.Line', package: 'org.firstinspires.ftc.robotcore.external', kind: 'interface',
    doc: 'One telemetry line that can hold several items.',
    members: [
      m('addData(String caption, Object value): Telemetry.Item', 'Adds an item to this line.'),
      m('addData(String caption, String format, Object... args): Telemetry.Item', 'Adds a formatted item to this line.'),
    ],
  },
  {
    name: 'Telemetry.Log', package: 'org.firstinspires.ftc.robotcore.external', kind: 'interface',
    doc: 'A scrolling log on the Driver Station.',
    members: [
      m('add(String entry): void', 'Adds a log entry.'),
      m('add(String format, Object... args): void', 'Adds a log entry formatted like String.format.'),
      m('clear(): void', 'Removes every entry.'),
      m('setCapacity(int capacity): void', 'How many entries are kept.'),
    ],
  },
  {
    name: 'Telemetry.DisplayFormat', package: 'org.firstinspires.ftc.robotcore.external', kind: 'enum',
    doc: 'How the Driver Station renders telemetry text.',
    members: e('Telemetry.DisplayFormat', [
      ['CLASSIC', 'Plain text.'], ['MONOSPACE', 'Fixed-width text.'], ['HTML', 'A subset of HTML tags.'],
    ]),
  },

  // ---------------- Hardware map and devices ----------------
  {
    name: 'HardwareMap', package: HW, kind: 'class',
    doc: 'The devices in the active robot configuration, looked up by their configured names.',
    members: [
      m('get(Class<T> classOrInterface, String deviceName): T', 'The device with this configured name, as this type.'),
      m('tryGet(Class<T> classOrInterface, String deviceName): T', 'Like get, but returns null when the device is missing.'),
      m('getAll(Class<T> classOrInterface): List<T>', 'Every configured device of this type.'),
      m('getNamesOf(HardwareDevice device): Set<String>', 'The configured names of a device.'),
      m('size(): int', 'How many devices are configured.'),
      f('dcMotor: HardwareMap.DeviceMapping<DcMotor>', 'Motors by name: hardwareMap.dcMotor.get("name").'),
      f('servo: HardwareMap.DeviceMapping<Servo>', 'Servos by name.'),
      f('crservo: HardwareMap.DeviceMapping<CRServo>', 'Continuous rotation servos by name.'),
      f('colorSensor: HardwareMap.DeviceMapping<ColorSensor>', 'Color sensors by name.'),
      f('touchSensor: HardwareMap.DeviceMapping<TouchSensor>', 'Touch sensors by name.'),
      f('voltageSensor: HardwareMap.DeviceMapping<VoltageSensor>', 'Voltage sensors (one per hub).'),
      f('digitalChannel: HardwareMap.DeviceMapping<DigitalChannel>', 'Digital channels by name.'),
      f('analogInput: HardwareMap.DeviceMapping<AnalogInput>', 'Analog inputs by name.'),
    ],
  },
  {
    name: 'HardwareMap.DeviceMapping', package: HW, kind: 'class',
    doc: 'The configured devices of one type, by name.',
    members: [
      m('get(String deviceName): T', 'The device with this configured name.'),
      m('size(): int', 'How many devices of this type are configured.'),
    ],
  },
  {
    name: 'HardwareDevice', package: HW, kind: 'interface',
    doc: 'Any configured device.',
    members: [
      m('getDeviceName(): String', 'The device model name.'),
      m('getConnectionInfo(): String', 'Where the device is connected (hub and port).'),
      m('getVersion(): int', 'The device version.'),
      m('getManufacturer(): HardwareDevice.Manufacturer', 'Who made the device.'),
      m('resetDeviceConfigurationForOpMode(): void', 'Restores the default settings for a new OpMode.'),
      m('close(): void', 'Releases the device.'),
    ],
  },
  {
    name: 'DcMotorSimple', package: HW, kind: 'interface', extends: ['HardwareDevice'],
    doc: 'A motor or continuous servo driven by power alone.',
    members: [
      m('setPower(double power): void', 'Power from -1.0 (full reverse) to 1.0 (full forward).'),
      m('getPower(): double', 'The power last set.'),
      m('setDirection(DcMotorSimple.Direction direction): void', 'Which way positive power turns it.'),
      m('getDirection(): DcMotorSimple.Direction', 'Which way positive power turns it.'),
    ],
  },
  {
    name: 'DcMotorSimple.Direction', package: HW, kind: 'enum',
    doc: 'Which way positive power turns a motor.',
    members: [
      ...e('DcMotorSimple.Direction', [['FORWARD', 'Positive power turns it forward.'], ['REVERSE', 'Positive power turns it backward.']]),
      m('inverted(): DcMotorSimple.Direction', 'The opposite direction.'),
    ],
  },
  {
    name: 'DcMotor', package: HW, kind: 'interface', extends: ['DcMotorSimple'],
    doc: 'A DC motor with an encoder port.',
    members: [
      m('setMode(DcMotor.RunMode mode): void', 'How the motor uses its encoder (run to position, use encoder, and so on).'),
      m('getMode(): DcMotor.RunMode', 'The current run mode.'),
      m('setZeroPowerBehavior(DcMotor.ZeroPowerBehavior zeroPowerBehavior): void', 'BRAKE or FLOAT when the power is 0.'),
      m('getZeroPowerBehavior(): DcMotor.ZeroPowerBehavior', 'What the motor does at 0 power.'),
      m('setTargetPosition(int position): void', 'Encoder target for RUN_TO_POSITION (set it before the mode).'),
      m('getTargetPosition(): int', 'The encoder target.'),
      m('getCurrentPosition(): int', 'The encoder position in ticks.'),
      m('isBusy(): boolean', 'True while RUN_TO_POSITION is still moving to the target.'),
      m('getPortNumber(): int', 'The motor port on its hub.'),
      m('getController(): DcMotorController', 'The hub controller that drives this motor.'),
      m('getMotorType(): MotorConfigurationType', 'The configured motor type (ticks per revolution, gearing).'),
      m('getPowerFloat(): boolean', 'True when the motor is floating at 0 power.'),
    ],
  },
  {
    name: 'DcMotor.RunMode', package: HW, kind: 'enum',
    doc: 'How a motor uses its encoder.',
    members: e('DcMotor.RunMode', [
      ['RUN_WITHOUT_ENCODER', 'Power goes straight to the motor.'],
      ['RUN_USING_ENCODER', 'The hub regulates speed with the encoder.'],
      ['RUN_TO_POSITION', 'The hub drives to the target position.'],
      ['STOP_AND_RESET_ENCODER', 'Stops the motor and zeros the encoder.'],
    ]),
  },
  {
    name: 'DcMotor.ZeroPowerBehavior', package: HW, kind: 'enum',
    doc: 'What a motor does when its power is 0.',
    members: e('DcMotor.ZeroPowerBehavior', [
      ['BRAKE', 'Resists turning (holds better).'], ['FLOAT', 'Coasts freely.'], ['UNKNOWN', 'Not known.'],
    ]),
  },
  {
    name: 'DcMotorEx', package: HW, kind: 'interface', extends: ['DcMotor'],
    doc: 'A DC motor with velocity control, PIDF coefficients, and current sensing.',
    members: [
      m('setVelocity(double angularRate): void', 'Target velocity in encoder ticks per second (RUN_USING_ENCODER).'),
      m('setVelocity(double angularRate, AngleUnit unit): void', 'Target velocity in degrees or radians per second.'),
      m('getVelocity(): double', 'Velocity in encoder ticks per second.'),
      m('getVelocity(AngleUnit unit): double', 'Velocity in degrees or radians per second.'),
      m('getCurrent(CurrentUnit unit): double', 'Current draw of the motor.'),
      m('getCurrentAlert(CurrentUnit unit): double', 'The over-current alert level.'),
      m('setCurrentAlert(double current, CurrentUnit unit): void', 'Sets the over-current alert level.'),
      m('isOverCurrent(): boolean', 'True when the current is above the alert level.'),
      m('setPIDFCoefficients(DcMotor.RunMode mode, PIDFCoefficients pidfCoefficients): void', "Sets the hub's PIDF for a run mode."),
      m('getPIDFCoefficients(DcMotor.RunMode mode): PIDFCoefficients', "The hub's PIDF for a run mode."),
      m('setVelocityPIDFCoefficients(double p, double i, double d, double f): void', "Sets the hub's velocity PIDF."),
      m('setPositionPIDFCoefficients(double p): void', "Sets the hub's RUN_TO_POSITION gain."),
      m('setTargetPositionTolerance(int tolerance): void', 'Ticks from the target that count as arrived.'),
      m('getTargetPositionTolerance(): int', 'Ticks from the target that count as arrived.'),
      m('setMotorEnable(): void', 'Re-enables the motor output.'),
      m('setMotorDisable(): void', 'Disables the motor output.'),
      m('isMotorEnabled(): boolean', 'True while the motor output is enabled.'),
    ],
  },
  {
    name: 'Servo', package: HW, kind: 'interface', extends: ['HardwareDevice'],
    doc: 'A positional servo.',
    members: [
      m('setPosition(double position): void', 'Position from 0.0 to 1.0.'),
      m('getPosition(): double', 'The position last set (not measured).'),
      m('setDirection(Servo.Direction direction): void', 'REVERSE mirrors positions (0 becomes 1).'),
      m('getDirection(): Servo.Direction', 'The servo direction.'),
      m('scaleRange(double min, double max): void', 'Maps 0.0 to 1.0 onto this narrower range.'),
      m('getPortNumber(): int', 'The servo port on its hub.'),
      m('getController(): ServoController', 'The hub controller that drives this servo.'),
      f('static MIN_POSITION: double', 'The lowest position (0.0).'),
      f('static MAX_POSITION: double', 'The highest position (1.0).'),
    ],
  },
  {
    name: 'Servo.Direction', package: HW, kind: 'enum',
    doc: 'Whether servo positions are mirrored.',
    members: e('Servo.Direction', [['FORWARD', 'Positions as given.'], ['REVERSE', 'Positions mirrored.']]),
  },
  {
    name: 'CRServo', package: HW, kind: 'interface', extends: ['DcMotorSimple'],
    doc: 'A continuous rotation servo, driven by power like a motor.',
    members: [
      m('getPortNumber(): int', 'The servo port on its hub.'),
      m('getController(): ServoController', 'The hub controller that drives this servo.'),
    ],
  },
  {
    name: 'IMU', package: HW, kind: 'interface', extends: ['HardwareDevice'],
    doc: "The hub's inertial measurement unit (heading, pitch, and roll).",
    members: [
      m('initialize(IMU.Parameters parameters): boolean', 'Tells the IMU how the hub is mounted.'),
      m('resetYaw(): void', 'Makes the current heading zero.'),
      m('getRobotYawPitchRollAngles(): YawPitchRollAngles', 'Heading (yaw), pitch, and roll of the robot.'),
      m('getRobotAngularVelocity(AngleUnit angleUnit): AngularVelocity', 'Turn rates about each axis.'),
      m('getRobotOrientation(AxesReference reference, AxesOrder order, AngleUnit angleUnit): Orientation', 'Orientation in a chosen axis order.'),
      m('getRobotOrientationAsQuaternion(): Quaternion', 'Orientation as a quaternion.'),
    ],
  },
  {
    name: 'IMU.Parameters', package: HW, kind: 'class',
    doc: 'IMU settings: new IMU.Parameters(new RevHubOrientationOnRobot(logo, usb)).',
    members: [f('imuOrientationOnRobot: ImuOrientationOnRobot', 'How the hub is mounted on the robot.')],
  },
  {
    name: 'RevHubOrientationOnRobot', package: 'com.qualcomm.hardware.rev', kind: 'class',
    doc: 'How a REV hub is mounted: new RevHubOrientationOnRobot(logoDirection, usbDirection).',
    members: [],
  },
  {
    name: 'RevHubOrientationOnRobot.LogoFacingDirection', package: 'com.qualcomm.hardware.rev', kind: 'enum',
    doc: 'Which way the REV logo on the hub faces.',
    members: e('RevHubOrientationOnRobot.LogoFacingDirection', [
      ['UP', 'Logo faces up.'], ['DOWN', 'Logo faces down.'], ['FORWARD', 'Logo faces the front.'],
      ['BACKWARD', 'Logo faces the back.'], ['LEFT', 'Logo faces left.'], ['RIGHT', 'Logo faces right.'],
    ]),
  },
  {
    name: 'RevHubOrientationOnRobot.UsbFacingDirection', package: 'com.qualcomm.hardware.rev', kind: 'enum',
    doc: 'Which way the USB ports on the hub face.',
    members: e('RevHubOrientationOnRobot.UsbFacingDirection', [
      ['UP', 'USB faces up.'], ['DOWN', 'USB faces down.'], ['FORWARD', 'USB faces the front.'],
      ['BACKWARD', 'USB faces the back.'], ['LEFT', 'USB faces left.'], ['RIGHT', 'USB faces right.'],
    ]),
  },
  {
    name: 'YawPitchRollAngles', package: NAV, kind: 'class',
    doc: 'Robot heading (yaw), pitch, and roll from the IMU.',
    members: [
      m('getYaw(AngleUnit angleUnit): double', 'Heading: counterclockwise is positive.'),
      m('getPitch(AngleUnit angleUnit): double', 'Pitch: nose up is positive.'),
      m('getRoll(AngleUnit angleUnit): double', 'Roll: right side down is positive.'),
      m('getAcquisitionTime(): long', 'When the reading was taken (nanoseconds).'),
    ],
  },
  {
    name: 'AngularVelocity', package: NAV, kind: 'class',
    doc: 'Turn rates about the x, y, and z axes.',
    members: [
      f('xRotationRate: float', 'Rate about the x axis.'),
      f('yRotationRate: float', 'Rate about the y axis.'),
      f('zRotationRate: float', 'Rate about the z axis (heading rate).'),
      f('unit: AngleUnit', 'Degrees or radians per second.'),
      f('acquisitionTime: long', 'When the reading was taken (nanoseconds).'),
    ],
  },
  {
    name: 'AngleUnit', package: NAV, kind: 'enum',
    doc: 'Degrees or radians, with conversions.',
    members: [
      ...e('AngleUnit', [['DEGREES', 'Degrees.'], ['RADIANS', 'Radians.']]),
      m('fromDegrees(double degrees): double', 'Converts degrees to this unit.'),
      m('fromRadians(double radians): double', 'Converts radians to this unit.'),
      m('toDegrees(double angle): double', 'Converts from this unit to degrees.'),
      m('toRadians(double angle): double', 'Converts from this unit to radians.'),
      m('fromUnit(AngleUnit them, double theirs): double', 'Converts from another unit to this one.'),
      m('normalize(double angle): double', 'Wraps the angle into -180 to 180 degrees (or -pi to pi).'),
      m('static normalizeDegrees(double degrees): double', 'Wraps degrees into -180 to 180.'),
      m('static normalizeRadians(double radians): double', 'Wraps radians into -pi to pi.'),
    ],
  },
  {
    name: 'DistanceUnit', package: NAV, kind: 'enum',
    doc: 'Meters, centimeters, millimeters, or inches, with conversions.',
    members: [
      ...e('DistanceUnit', [['METER', 'Meters.'], ['CM', 'Centimeters.'], ['MM', 'Millimeters.'], ['INCH', 'Inches.']]),
      m('fromInches(double inches): double', 'Converts inches to this unit.'),
      m('fromMeters(double meters): double', 'Converts meters to this unit.'),
      m('fromCm(double cm): double', 'Converts centimeters to this unit.'),
      m('fromMm(double mm): double', 'Converts millimeters to this unit.'),
      m('toInches(double value): double', 'Converts from this unit to inches.'),
      m('toMeters(double value): double', 'Converts from this unit to meters.'),
      m('toCm(double value): double', 'Converts from this unit to centimeters.'),
      m('toMm(double value): double', 'Converts from this unit to millimeters.'),
      m('fromUnit(DistanceUnit them, double theirs): double', 'Converts from another unit to this one.'),
    ],
  },
  {
    name: 'CurrentUnit', package: NAV, kind: 'enum',
    doc: 'Amps or milliamps.',
    members: e('CurrentUnit', [['AMPS', 'Amps.'], ['MILLIAMPS', 'Milliamps.']]),
  },
  {
    name: 'DistanceSensor', package: HW, kind: 'interface', extends: ['HardwareDevice'],
    doc: 'A sensor that measures distance (REV 2m distance sensor, color sensor proximity).',
    members: [
      m('getDistance(DistanceUnit unit): double', 'The distance measured, in this unit.'),
      f('static distanceOutOfRange: double', 'The value returned when nothing is in range.'),
    ],
  },
  {
    name: 'ColorSensor', package: HW, kind: 'interface', extends: ['HardwareDevice'],
    doc: 'A color sensor with raw red, green, blue, and alpha readings.',
    members: [
      m('red(): int', 'Raw red reading.'),
      m('green(): int', 'Raw green reading.'),
      m('blue(): int', 'Raw blue reading.'),
      m('alpha(): int', 'Raw brightness reading.'),
      m('argb(): int', 'All four readings packed into one color int.'),
      m('enableLed(boolean enable): void', "Turns the sensor's light on or off."),
    ],
  },
  {
    name: 'NormalizedColorSensor', package: HW, kind: 'interface', extends: ['HardwareDevice'],
    doc: 'A color sensor with readings scaled from 0 to 1.',
    members: [
      m('getNormalizedColors(): NormalizedRGBA', 'Red, green, blue, and alpha from 0 to 1.'),
      m('getGain(): float', 'The gain applied to readings.'),
      m('setGain(float newGain): void', 'Raises readings in dim light (try 2 to 10).'),
    ],
  },
  {
    name: 'NormalizedRGBA', package: HW, kind: 'class',
    doc: 'A color with red, green, blue, and alpha from 0 to 1.',
    members: [
      f('red: float', 'Red, 0 to 1.'), f('green: float', 'Green, 0 to 1.'), f('blue: float', 'Blue, 0 to 1.'),
      f('alpha: float', 'Brightness, 0 to 1.'),
      m('toColor(): int', 'The color as an Android color int.'),
    ],
  },
  {
    name: 'SwitchableLight', package: HW, kind: 'interface',
    doc: 'A device whose light can be switched: ((SwitchableLight) sensor).enableLight(true).',
    members: [
      m('enableLight(boolean enable): void', 'Turns the light on or off.'),
      m('isLightOn(): boolean', 'True while the light is on.'),
    ],
  },
  {
    name: 'TouchSensor', package: HW, kind: 'interface', extends: ['HardwareDevice'],
    doc: 'A touch sensor or limit switch.',
    members: [
      m('isPressed(): boolean', 'True while pressed.'),
      m('getValue(): double', '1.0 when pressed, 0.0 when not.'),
    ],
  },
  {
    name: 'DigitalChannel', package: HW, kind: 'interface', extends: ['HardwareDevice'],
    doc: 'A digital input or output pin.',
    members: [
      m('getState(): boolean', 'The pin state (a REV touch sensor reads false when pressed).'),
      m('setState(boolean state): void', 'Sets an output pin.'),
      m('getMode(): DigitalChannel.Mode', 'INPUT or OUTPUT.'),
      m('setMode(DigitalChannel.Mode mode): void', 'Makes the pin an input or an output.'),
    ],
  },
  {
    name: 'DigitalChannel.Mode', package: HW, kind: 'enum',
    doc: 'Whether a digital pin reads or writes.',
    members: e('DigitalChannel.Mode', [['INPUT', 'The pin reads.'], ['OUTPUT', 'The pin writes.']]),
  },
  {
    name: 'AnalogInput', package: HW, kind: 'class', extends: ['HardwareDevice'],
    doc: 'An analog input pin (potentiometers, analog encoders).',
    members: [
      m('getVoltage(): double', 'The voltage on the pin.'),
      m('getMaxVoltage(): double', 'The highest voltage the pin reads.'),
    ],
  },
  {
    name: 'VoltageSensor', package: HW, kind: 'interface', extends: ['HardwareDevice'],
    doc: "A hub's battery voltage reading.",
    members: [m('getVoltage(): double', 'Battery voltage in volts.')],
  },
  {
    name: 'PIDFCoefficients', package: HW, kind: 'class',
    doc: "PIDF gains for a hub's motor control: new PIDFCoefficients(p, i, d, f).",
    members: [
      f('p: double', 'Proportional gain.'), f('i: double', 'Integral gain.'), f('d: double', 'Derivative gain.'),
      f('f: double', 'Feedforward gain.'),
    ],
  },
  {
    name: 'Gamepad', package: HW, kind: 'class',
    doc: 'A gamepad: sticks, triggers, buttons, rumble, and lights.',
    members: [
      f('left_stick_x: float', 'Left stick, -1 (left) to 1 (right).'),
      f('left_stick_y: float', 'Left stick, -1 (up) to 1 (down): negate it to drive forward.'),
      f('right_stick_x: float', 'Right stick, -1 (left) to 1 (right).'),
      f('right_stick_y: float', 'Right stick, -1 (up) to 1 (down).'),
      f('left_trigger: float', 'Left trigger, 0 to 1.'),
      f('right_trigger: float', 'Right trigger, 0 to 1.'),
      f('a: boolean', 'A (cross on PlayStation).'), f('b: boolean', 'B (circle).'),
      f('x: boolean', 'X (square).'), f('y: boolean', 'Y (triangle).'),
      f('dpad_up: boolean', 'D-pad up.'), f('dpad_down: boolean', 'D-pad down.'),
      f('dpad_left: boolean', 'D-pad left.'), f('dpad_right: boolean', 'D-pad right.'),
      f('left_bumper: boolean', 'Left bumper.'), f('right_bumper: boolean', 'Right bumper.'),
      f('left_stick_button: boolean', 'Left stick pressed in.'), f('right_stick_button: boolean', 'Right stick pressed in.'),
      f('start: boolean', 'Start (options on PlayStation).'), f('back: boolean', 'Back (share on PlayStation).'),
      f('guide: boolean', 'Guide or PS button.'),
      f('cross: boolean', 'Cross (A).'), f('circle: boolean', 'Circle (B).'), f('square: boolean', 'Square (X).'),
      f('triangle: boolean', 'Triangle (Y).'), f('share: boolean', 'Share (back).'), f('options: boolean', 'Options (start).'),
      f('touchpad: boolean', 'PlayStation touchpad pressed.'), f('ps: boolean', 'PS button.'),
      m('aWasPressed(): boolean', 'True once each time A goes down (SDK 11 and later).'),
      m('aWasReleased(): boolean', 'True once each time A comes up (SDK 11 and later).'),
      m('bWasPressed(): boolean', 'True once each time B goes down (SDK 11 and later).'),
      m('xWasPressed(): boolean', 'True once each time X goes down (SDK 11 and later).'),
      m('yWasPressed(): boolean', 'True once each time Y goes down (SDK 11 and later).'),
      m('leftBumperWasPressed(): boolean', 'True once each time the left bumper goes down (SDK 11 and later).'),
      m('rightBumperWasPressed(): boolean', 'True once each time the right bumper goes down (SDK 11 and later).'),
      m('dpadUpWasPressed(): boolean', 'True once each time d-pad up goes down (SDK 11 and later).'),
      m('dpadDownWasPressed(): boolean', 'True once each time d-pad down goes down (SDK 11 and later).'),
      m('rumble(int durationMs): void', 'Rumbles both motors at full strength.'),
      m('rumble(double rumble1, double rumble2, int durationMs): void', 'Rumbles the left and right motors, 0 to 1.'),
      m('rumbleBlips(int count): void', 'Short rumble pulses.'),
      m('stopRumble(): void', 'Stops rumbling.'),
      m('isRumbling(): boolean', 'True while rumbling.'),
      m('setLedColor(double r, double g, double b, int durationMs): void', 'Sets the light bar color (PlayStation).'),
      m('atRest(): boolean', 'True when the sticks and triggers are released.'),
    ],
  },
  {
    name: 'ElapsedTime', package: UTIL, kind: 'class',
    doc: 'A stopwatch: new ElapsedTime(), then reset() and seconds().',
    members: [
      m('reset(): void', 'Restarts the stopwatch at zero.'),
      m('seconds(): double', 'Seconds since the last reset.'),
      m('milliseconds(): double', 'Milliseconds since the last reset.'),
      m('nanoseconds(): long', 'Nanoseconds since the last reset.'),
      m('time(): double', 'Time since the last reset in the stopwatch resolution.'),
      m('startTime(): double', 'When the stopwatch was last reset.'),
    ],
  },
  {
    name: 'ElapsedTime.Resolution', package: UTIL, kind: 'enum',
    doc: 'The unit time() reports.',
    members: e('ElapsedTime.Resolution', [['SECONDS', 'Seconds.'], ['MILLISECONDS', 'Milliseconds.']]),
  },
  {
    name: 'Range', package: UTIL, kind: 'class',
    doc: 'Clipping and scaling helpers.',
    members: [
      m('static clip(double number, double min, double max): double', 'Keeps a number between min and max.'),
      m('static clip(int number, int min, int max): int', 'Keeps a whole number between min and max.'),
      m('static scale(double n, double x1, double x2, double y1, double y2): double', 'Maps n from the range x1..x2 onto y1..y2.'),
      m('static throwIfRangeIsInvalid(double number, double min, double max): void', 'Throws when number is outside min..max.'),
    ],
  },
  {
    name: 'LynxModule', package: 'com.qualcomm.hardware.lynx', kind: 'class', extends: ['HardwareDevice'],
    doc: 'A Control Hub or Expansion Hub: hardwareMap.getAll(LynxModule.class).',
    members: [
      m('setBulkCachingMode(LynxModule.BulkCachingMode mode): void', 'Reads all sensors in one bulk read (AUTO or MANUAL).'),
      m('clearBulkCache(): void', 'Starts a fresh bulk read (MANUAL mode: once per loop).'),
      m('getInputVoltage(VoltageUnit unit): double', 'Battery voltage at this hub.'),
      m('getCurrent(CurrentUnit unit): double', 'Total current drawn through this hub.'),
      m('setConstant(int color): void', "Sets the hub's light color."),
    ],
  },
  {
    name: 'LynxModule.BulkCachingMode', package: 'com.qualcomm.hardware.lynx', kind: 'enum',
    doc: 'How a hub caches sensor reads.',
    members: e('LynxModule.BulkCachingMode', [
      ['OFF', 'Every read talks to the hub.'],
      ['AUTO', 'Reads are cached until a value is read twice.'],
      ['MANUAL', 'Reads are cached until clearBulkCache is called.'],
    ]),
  },
  {
    name: 'Limelight3A', package: 'com.qualcomm.hardware.limelightvision', kind: 'class', extends: ['HardwareDevice'],
    doc: 'A Limelight 3A camera on the hub USB port (SDK 10.1 and later).',
    members: [
      m('start(): void', 'Starts polling the camera for results.'),
      m('stop(): void', 'Stops polling.'),
      m('pause(): void', 'Pauses polling.'),
      m('pipelineSwitch(int index): boolean', 'Switches to a pipeline by number.'),
      m('getLatestResult(): LLResult', 'The newest result (may be null or invalid).'),
      m('setPollRateHz(int rateHz): void', 'How often results are read.'),
      m('isConnected(): boolean', 'True while the camera answers.'),
      m('isRunning(): boolean', 'True while polling.'),
      m('updateRobotOrientation(double yaw): boolean', 'Gives MegaTag2 the robot heading in degrees.'),
    ],
  },
  {
    name: 'LLResult', package: 'com.qualcomm.hardware.limelightvision', kind: 'class',
    doc: 'One Limelight result.',
    members: [
      m('isValid(): boolean', 'True when a target is in view.'),
      m('getTx(): double', 'Horizontal offset to the target in degrees.'),
      m('getTy(): double', 'Vertical offset to the target in degrees.'),
      m('getTa(): double', 'Target area as a percent of the image.'),
      m('getBotpose(): Pose3D', 'Robot pose on the field (MegaTag).'),
      m('getBotpose_MT2(): Pose3D', 'Robot pose on the field (MegaTag2).'),
      m('getStaleness(): long', 'Milliseconds since this result was produced.'),
      m('getPipelineIndex(): int', 'The pipeline that produced this result.'),
    ],
  },
  {
    name: 'Pose3D', package: NAV, kind: 'class',
    doc: 'A position and orientation in 3D.',
    members: [
      m('getPosition(): Position', 'The x, y, and z position.'),
      m('getOrientation(): YawPitchRollAngles', 'The yaw, pitch, and roll.'),
    ],
  },
  {
    name: 'Position', package: NAV, kind: 'class',
    doc: 'An x, y, z position with its unit.',
    members: [
      f('x: double', 'X.'), f('y: double', 'Y.'), f('z: double', 'Z.'),
      f('unit: DistanceUnit', 'The distance unit.'),
    ],
  },
];

// ---------------- Kinetic (robot/src/com/kinetic) ----------------

const KINETIC_TYPES: ApiType[] = [
  {
    name: 'Kinetic', package: K, kind: 'class',
    doc: 'Kinetic dashboard: publish values, read dashboard inputs, and tune live. Static and safe in loops.',
    members: [
      m('static put(String name, double v): void', 'Publishes a number.'),
      m('static put(String name, double v, String units): void', 'Publishes a number with its units ("ticks/s", "in").'),
      m('static put(String name, boolean v): void', 'Publishes a boolean.'),
      m('static put(String name, String v): void', 'Publishes a string.'),
      m('static put(String name, Object v): void', 'Publishes any value (numbers, arrays, lists, enums).'),
      m('static putJson(String name, String json): void', 'Publishes a JSON value.'),
      m('static topic(String name): KineticTopic', 'A handle on one topic: units, range, and fast writes.'),
      m('static group(String prefix): KineticGroup', 'A name prefix: group("Shooter").put("Velocity", v).'),
      m('static number(String name, double def): double', 'A number the dashboard can edit; returns its value.'),
      m('static number(String name, double def, double min, double max, double step): double', 'An editable number with a range.'),
      m('static toggle(String name, boolean def): boolean', 'An on/off switch the dashboard can flip.'),
      m('static text(String name, String def): String', 'A text field the dashboard can edit.'),
      m('static chooser(String name, String[] options, String def): String', 'A drop-down chooser; returns the selected option.'),
      m('static chooser(String name, E def): E', "A drop-down of an enum's constants."),
      m('static button(String name): boolean', 'True once per dashboard press.'),
      m('static pidf(String name, double kP, double kI, double kD, double kF): KineticPidf', 'Four live PIDF gains.'),
      m('static gains(String name, KineticGains defaults): KineticGains', 'Seven live volt gains for a mechanism.'),
      m('static tunables(Class<?>... classes): void', 'Registers constants classes for live tuning.'),
      m('static liveTuning(boolean enabled): void', 'Unlocks (true) or locks (false) live tuning.'),
      m('static isLiveTuning(): boolean', 'False while robot code locked live tuning.'),
      m('static pose(String name, double xIn, double yIn, double headingRad): void', 'Draws the robot pose on the field (inches, radians).'),
      m('static pose(String name, double xIn, double yIn, double headingRad, int tagsInView): void', 'Robot pose with the AprilTags in view.'),
      m('static targetPose(double xIn, double yIn, double headingRad): void', 'Where the robot is driving to: a dashed outline labeled Target (Field/Target).'),
      m('static targetPose(double xIn, double yIn, double headingRad, String frame): void', 'A target pose in a named frame: "pedro" or "ftc".'),
      m('static targetPose(String name, double xIn, double yIn, double headingRad): void', 'A named target pose (Field/<name>).'),
      m('static targetPose(String name, double xIn, double yIn, double headingRad, String frame): void', 'A named target pose in a named frame: "pedro" or "ftc".'),
      m('static path(String name, double[] xyIn): void', 'Draws a path on the field: [x0, y0, x1, y1, ...] in inches.'),
      m('static field(String name): FieldDraw', 'Starts a field drawing; call send() to publish it.'),
      m('static route(String name): RoutePlan', 'Starts a planned autonomous route; call send() to publish it.'),
      m('static routeStep(String name, int index): void', 'The route step the robot is doing now (-1 when idle).'),
      m('static setFieldFrame(String frame): void', 'Names the field frame of every pose and path: "pedro" or "ftc".'),
      m('static setRobotSize(double widthIn, double lengthIn): void', "The robot's footprint in inches."),
      m('static setRobotExtents(double frontIn, double rearIn, double leftIn, double rightIn): void', 'The footprint as distances from the turning point to each side (in).'),
      m('static odometry(String name): KineticOdometry', 'Odometry pose and speeds for the Field widgets.'),
      m('static vision(String name): KineticVision', 'Vision readouts (targets, tags, latency).'),
      m('static mechanism(String name): KineticMechanism', "A mechanism's setpoint, measured value, and output."),
      m('static mechanismControl(String name, KineticMechanismControl.Type type): KineticMechanismControl', 'A mechanism controller (profile, feedforward, PID, limits).'),
      m('static drive(String name): KineticDrive', 'Wheel powers, velocities, and drive commands.'),
      m('static controls(String name): KineticControls', 'Labels gamepad controls for the Controllers page.'),
      m('static motor(String name, Object motor): void', "Publishes a motor's or servo's state."),
      m('static status(String text): void', "One line of robot status for the app's status bar."),
      m('static status(String level, String text): void', 'Status with a level: ok, info, warn, or error.'),
      m('static battery(double volts): void', 'Publishes the battery voltage.'),
      m('static loop(): void', 'Call once per loop for an exact loop time.'),
      m('static log(String msg): void', 'Writes to the dashboard log.'),
      m('static info(String src, String msg): void', 'Logs at info level.'),
      m('static warn(String src, String msg): void', 'Logs at warn level.'),
      m('static error(String src, String msg): void', 'Logs at error level.'),
      m('static notify(String level, String title, String body): void', 'Shows a toast on the dashboard.'),
      m('static selectTab(String tabName): void', 'Switches the dashboard to a tab.'),
      m('static isDashboardConnected(): boolean', 'True while the app is connected.'),
      m('static camera(String name, String upstreamMjpegUrl): void', 'Registers an MJPEG camera.'),
      m('static competitionMode(boolean on): void', 'Turns competition mode on or off (the server stops).'),
      m('static isCompetitionMode(): boolean', 'True while competition mode is on.'),
      m('static laptopGamepadActive(int gamepad): boolean', 'True while the laptop gamepad is on for gamepad 1 or 2.'),
    ],
  },
  {
    name: 'Kinetic.Units', package: K, kind: 'class',
    doc: 'Unit helpers: Kinetic draws the field in inches and radians.',
    members: [
      f('static IN_PER_M: double', 'Inches per meter.'),
      f('static IN_PER_CM: double', 'Inches per centimeter.'),
      f('static IN_PER_MM: double', 'Inches per millimeter.'),
      f('static IN_PER_FT: double', 'Inches per foot.'),
      m('static metersToInches(double m): double', 'Meters to inches.'),
      m('static millimetersToInches(double mm): double', 'Millimeters to inches.'),
      m('static inchesToMeters(double in): double', 'Inches to meters.'),
      m('static degreesToRadians(double deg): double', 'Degrees to radians.'),
    ],
  },
  {
    name: 'KineticTunable', package: K, kind: 'annotation',
    doc: 'Marks a static field (or class) as live-tunable, with a label, units, and range.',
    members: [
      m('label(): String', 'Short display name.'),
      m('units(): String', 'Units shown next to the value.'),
      m('min(): double', 'Lowest value the robot accepts.'),
      m('max(): double', 'Highest value the robot accepts.'),
      m('step(): double', 'Increment for the slider and arrows.'),
      m('description(): String', 'One sentence of help in the app.'),
      m('role(): String', 'What the value means for tuner widgets ("gain", "setpoint").'),
      m('whileRunning(): boolean', 'False refuses changes while an OpMode is running.'),
      m('exclude(): boolean', 'True leaves this field or class out of tuning.'),
    ],
  },
  {
    name: 'KineticTopic', package: K, kind: 'class',
    doc: 'A handle on one Kinetic topic: metadata and allocation-free writes.',
    members: [
      m('name(): String', 'The topic name.'),
      m('units(String units): KineticTopic', 'Units shown with the value.'),
      m('description(String text): KineticTopic', 'Help text.'),
      m('label(String label): KineticTopic', 'Display label.'),
      m('role(String role): KineticTopic', 'What the value means for widgets.'),
      m('group(String group): KineticTopic', 'Group shown in the app.'),
      m('min(double min): KineticTopic', 'Lowest allowed value.'),
      m('max(double max): KineticTopic', 'Highest allowed value.'),
      m('step(double step): KineticTopic', 'Slider increment.'),
      m('put(double v): void', 'Publishes a number.'),
      m('put(boolean v): void', 'Publishes a boolean.'),
      m('put(String v): void', 'Publishes a string.'),
      m('put(Object v): void', 'Publishes any value.'),
      m('putJson(String json): void', 'Publishes a JSON value.'),
      m('number(double def): double', 'Reads an editable number.'),
      m('toggle(boolean def): boolean', 'Reads an editable switch.'),
      m('text(String def): String', 'Reads an editable text field.'),
      m('button(): boolean', 'True once per dashboard press.'),
    ],
  },
  {
    name: 'KineticGroup', package: K, kind: 'class',
    doc: 'A name prefix over the Kinetic value and input API.',
    members: [
      m('prefix(): String', 'The prefix, ending in "/".'),
      m('topic(String leaf): KineticTopic', 'A topic under this prefix.'),
      m('group(String sub): KineticGroup', 'A nested group.'),
      m('put(String leaf, double v): void', 'Publishes a number.'),
      m('put(String leaf, double v, String units): void', 'Publishes a number with units.'),
      m('put(String leaf, boolean v): void', 'Publishes a boolean.'),
      m('put(String leaf, String v): void', 'Publishes a string.'),
      m('put(String leaf, Object v): void', 'Publishes any value.'),
      m('number(String leaf, double def): double', 'An editable number.'),
      m('toggle(String leaf, boolean def): boolean', 'An editable switch.'),
      m('text(String leaf, String def): String', 'An editable text field.'),
      m('chooser(String leaf, String[] options, String def): String', 'A drop-down chooser.'),
      m('button(String leaf): boolean', 'True once per dashboard press.'),
    ],
  },
  {
    name: 'FieldDraw', package: K, kind: 'class',
    doc: 'A field overlay drawing from Kinetic.field(name); call send() to publish.',
    members: [
      m('circle(double x, double y, double r, String color): FieldDraw', 'Adds a circle.'),
      m('line(double[] pts, String color): FieldDraw', 'Adds a polyline.'),
      m('poly(double[] pts, String color, String fill): FieldDraw', 'Adds a filled polygon.'),
      m('rect(double x, double y, double w, double h, String color): FieldDraw', 'Adds a rectangle.'),
      m('text(double x, double y, String text, String color): FieldDraw', 'Adds a label.'),
      m('robot(double x, double y, double h, double w, double l, String color): FieldDraw', 'Adds a robot outline.'),
      m('send(): void', 'Publishes the drawing.'),
    ],
  },
  {
    name: 'RoutePlan', package: K, kind: 'class',
    doc: 'A planned autonomous route from Kinetic.route(name); call send() to publish.',
    members: [
      m('start(double x, double y, double headingRad): RoutePlan', 'Starting pose.'),
      m('drive(double[] xyPath): RoutePlan', 'A driving segment.'),
      m('drive(double[] xyPath, String label): RoutePlan', 'A labeled driving segment.'),
      m('waitAt(double x, double y, double headingRad, double seconds): RoutePlan', 'A wait.'),
      m('park(double x, double y, double headingRad): RoutePlan', 'The parking pose.'),
      m('end(double x, double y, double headingRad): RoutePlan', 'The final pose.'),
      m('marker(double x, double y, String label): RoutePlan', 'A labeled marker.'),
      m('alliance(String alliance): RoutePlan', '"red" or "blue".'),
      m('robot(double widthIn, double lengthIn): RoutePlan', 'Robot footprint in inches.'),
      m('totalSec(double seconds): RoutePlan', 'Planned duration.'),
      m('note(String note): RoutePlan', 'A note shown with the route.'),
      m('send(): void', 'Publishes the route.'),
    ],
  },
  {
    name: 'KineticOdometry', package: K, kind: 'class',
    doc: 'Odometry for the Field widgets, with unit conversion.',
    members: [
      m('inInches(): KineticOdometry', 'Positions are in inches.'),
      m('inMeters(): KineticOdometry', 'Positions are in meters.'),
      m('inMillimeters(): KineticOdometry', 'Positions are in millimeters.'),
      m('degrees(): KineticOdometry', 'Headings are in degrees.'),
      m('radians(): KineticOdometry', 'Headings are in radians.'),
      m('frame(String pedroOrFtc): KineticOdometry', 'The field frame: "pedro" or "ftc".'),
      m('pose(double x, double y, double heading): KineticOdometry', 'The robot pose.'),
      m('velocity(double vx, double vy, double omega): KineticOdometry', 'Field-relative speeds.'),
      m('robotVelocity(double vx, double vy, double omega): KineticOdometry', 'Robot-relative speeds.'),
      m('tagsInView(int n): KineticOdometry', 'AprilTags the pose is checked against.'),
      m('send(): void', 'Publishes the readings.'),
    ],
  },
  {
    name: 'KineticVision', package: K, kind: 'class',
    doc: 'Vision readouts for the dashboard.',
    members: [
      m('valid(boolean v): KineticVision', 'True when a target is in view.'),
      m('target(double txDeg, double tyDeg, double taPct): KineticVision', 'Target offsets and area.'),
      m('tags(int... ids): KineticVision', 'AprilTag IDs in view.'),
      m('tag(int id, double range, double bearingDeg, double yawDeg): KineticVision', 'The nearest tag.'),
      m('latencyMs(double ms): KineticVision', 'Pipeline latency.'),
      m('fps(double fps): KineticVision', 'Frames per second.'),
      m('status(String s): KineticVision', 'Camera status text.'),
      m('robotPose(double x, double y, double heading): KineticVision', 'Robot pose from vision.'),
      m('noTarget(): KineticVision', 'Clears the target readings.'),
      m('send(): void', 'Publishes the readings.'),
    ],
  },
  {
    name: 'KineticMechanism', package: K, kind: 'class',
    doc: "A mechanism's readings for the app's tuners: setpoint, measured, output, and at-target.",
    members: [
      m('units(String units): KineticMechanism', 'Units of the setpoint and measured value.'),
      m('describe(String type, String units, double min, double max): KineticMechanism', 'Type, units, and travel range.'),
      m('tolerance(double t): KineticMechanism', 'Band that counts as at target.'),
      m('setpoint(double v): KineticMechanism', 'Where the mechanism should be.'),
      m('measured(double v): KineticMechanism', 'Where the mechanism is.'),
      m('output(double v): KineticMechanism', 'Power sent to the motor.'),
      m('atTarget(boolean b): KineticMechanism', 'True when at the setpoint.'),
      m('error(double v): KineticMechanism', 'Setpoint minus measured.'),
      m('position(double v): KineticMechanism', 'Position reading.'),
      m('velocity(double v): KineticMechanism', 'Velocity reading.'),
      m('current(double amps): KineticMechanism', 'Motor current in amps.'),
      m('goal(double v): KineticMechanism', 'Final target of a profiled move.'),
      m('send(): void', 'Publishes the readings.'),
    ],
  },
  {
    name: 'KineticMechanismControl', package: K, kind: 'class',
    doc: 'A mechanism controller: motion profile, feedforward, PID, and limits.',
    members: [
      m('units(String unit): KineticMechanismControl', 'Position unit: "in", "deg", "rev", or "ticks".'),
      m('ticksPerUnit(double t): KineticMechanismControl', 'Encoder ticks per mechanism unit.'),
      m('softLimits(double min, double max): KineticMechanismControl', 'Travel limits in mechanism units.'),
      m('maxPower(double p): KineticMechanismControl', 'Largest power sent, 0 to 1.'),
      m('tolerance(double t): KineticMechanismControl', 'Band that counts as at target.'),
      m('profile(double maxVelocity, double maxAcceleration): KineticMechanismControl', 'A trapezoid motion profile.'),
      m('useGains(KineticGains g): KineticMechanismControl', 'Uses these gains (for example live ones).'),
      m('gains(): KineticGains', 'The gains in use.'),
      m('goTo(double position): KineticMechanismControl', 'Moves to a position.'),
      m('velocity(double unitsPerSecond): KineticMechanismControl', 'Holds a speed.'),
      m('power(double p): KineticMechanismControl', 'Open-loop power.'),
      m('stop(): KineticMechanismControl', 'Stops driving.'),
      m('limitForward(boolean blocked): KineticMechanismControl', 'True blocks positive power.'),
      m('limitReverse(boolean blocked): KineticMechanismControl', 'True blocks negative power.'),
      m('update(double positionTicks, double velocityTicksPerSec, double batteryVolts): double', 'Runs one loop; returns the motor power.'),
      m('position(): double', 'Measured position in mechanism units.'),
      m('velocity(): double', 'Measured velocity in mechanism units per second.'),
      m('setpoint(): double', 'The reference of the last update.'),
      m('goal(): double', 'The final target.'),
      m('error(): double', 'Reference minus measured.'),
      m('atTarget(): boolean', 'True when within tolerance and the profile finished.'),
      m('appliedVolts(): double', 'Volts sent to the motor.'),
      m('timeLeft(): double', 'Seconds until the profile reaches the goal.'),
      m('mechanism(): KineticMechanism', 'The mechanism readings it publishes through.'),
    ],
  },
  {
    name: 'KineticMechanismControl.Type', package: K, kind: 'enum',
    doc: 'What a mechanism is: sets labels, drawings, and whether Measured is a position or a speed.',
    members: e('KineticMechanismControl.Type', [
      ['LIFT', 'A lift or vertical slide.'], ['ARM', 'A pivoting arm.'], ['TURRET', 'A turret.'],
      ['FLYWHEEL', 'A flywheel (speed control).'], ['ROLLER', 'An intake roller (speed control).'],
    ]),
  },
  {
    name: 'KineticDrive.Type', package: K, kind: 'enum',
    doc: 'What a drive is: the app draws and checks four wheels as this drive.',
    members: e('KineticDrive.Type', [
      ['MECANUM', 'Four mecanum wheels.'], ['X_DRIVE', 'Four omni wheels at 45 degrees, one on each corner.'],
      ['TANK', 'Left and right sides, with two or four motors.'], ['SWERVE', 'Four steered wheels.'],
    ]),
  },
  {
    name: 'KineticDrive', package: K, kind: 'class',
    doc: 'Wheel powers, velocities, and drive commands for the Mecanum widget.',
    members: [
      m('type(KineticDrive.Type type): KineticDrive', 'Declares what the drive is, so the app draws and checks it as that.'),
      m('wheels(double fl, double fr, double bl, double br): KineticDrive', 'Mecanum wheel powers.'),
      m('wheels(double left, double right): KineticDrive', 'Tank wheel powers.'),
      m('wheelVelocities(double fl, double fr, double bl, double br): KineticDrive', 'Mecanum wheel velocities.'),
      m('chassis(double vx, double vy, double omega): KineticDrive', 'Measured chassis speeds.'),
      m('command(double forward, double strafe, double turn): KineticDrive', 'The drive command.'),
      m('send(): void', 'Publishes the readings.'),
    ],
  },
  {
    name: 'KineticControls', package: K, kind: 'class',
    doc: 'Action labels for the gamepads, shown on the Controllers page.',
    members: [
      m('driver(String control, String action): KineticControls', 'Labels a gamepad1 control.'),
      m('operator(String control, String action): KineticControls', 'Labels a gamepad2 control.'),
      m('bind(int gamepad, String control, String action): KineticControls', 'Labels a control on either gamepad.'),
      m('press(): KineticControls', 'The last control acts on a press.'),
      m('hold(): KineticControls', 'The last control acts while held.'),
      m('toggle(): KineticControls', 'The last control toggles.'),
      m('axis(): KineticControls', 'The last control is an axis.'),
      m('note(String note): KineticControls', 'A note on the last control.'),
      m('clear(): KineticControls', 'Removes every label.'),
    ],
  },
  {
    name: 'KineticPidf', package: K, kind: 'class',
    doc: 'Four live PIDF gains from Kinetic.pidf(...).',
    members: [
      m('p(): double', 'Proportional gain.'), m('i(): double', 'Integral gain.'),
      m('d(): double', 'Derivative gain.'), m('f(): double', 'Feedforward gain.'),
      m('changed(): boolean', 'True once after any gain changed.'),
      m('range(double min, double max): KineticPidf', 'Allowed range of every gain.'),
      m('step(double step): KineticPidf', 'Slider increment.'),
      m('description(String text): KineticPidf', 'Help text.'),
    ],
  },
  {
    name: 'KineticGains', package: K, kind: 'class',
    doc: 'Volt gains for a mechanism: PID plus kS, kV, kA, and kG feedforward.',
    members: [
      m('set(double kP, double kI, double kD, double kS, double kV, double kA, double kG): KineticGains', 'Sets all seven gains.'),
      m('pid(double kP, double kI, double kD): KineticGains', 'Sets the PID gains.'),
      m('feedforward(double kS, double kV, double kA, double kG): KineticGains', 'Sets the feedforward gains.'),
      m('gravity(KineticGains.Gravity g): KineticGains', 'How gravity enters the feedforward.'),
      m('kP(): double', 'Proportional gain.'), m('kI(): double', 'Integral gain.'), m('kD(): double', 'Derivative gain.'),
      m('kS(): double', 'Static friction volts.'), m('kV(): double', 'Volts per unit of velocity.'),
      m('kA(): double', 'Volts per unit of acceleration.'), m('kG(): double', 'Gravity volts.'),
      m('poll(): boolean', 'True once after the app changed a gain.'),
    ],
  },
  {
    name: 'KineticGains.Gravity', package: K, kind: 'enum',
    doc: 'How gravity enters the feedforward.',
    members: e('KineticGains.Gravity', [
      ['NONE', 'No gravity term.'], ['STATIC', 'A constant kG (lifts).'], ['COSINE', 'kG times the cosine of the angle (arms).'],
    ]),
  },
  {
    name: 'KineticProfile', package: K, kind: 'class',
    doc: 'A trapezoid motion profile: new KineticProfile(maxVelocity, maxAcceleration).',
    members: [
      m('constraints(double maxVelocity, double maxAcceleration): KineticProfile', 'New limits.'),
      m('reset(double position, double velocity): KineticProfile', 'Seeds the reference from the measured state.'),
      m('goal(double position): KineticProfile', 'Where the profile should end.'),
      m('step(double dtSeconds): void', 'Advances the reference.'),
      m('position(): double', 'Reference position.'),
      m('velocity(): double', 'Reference velocity.'),
      m('acceleration(): double', 'Reference acceleration.'),
      m('finished(): boolean', 'True once the reference reached the goal.'),
      m('timeLeft(): double', 'Seconds until the goal.'),
    ],
  },
  {
    name: 'KineticAuto', package: 'com.kinetic.auto', kind: 'class',
    doc: "Runs autonomous routines built in Kinetic's Auto Builder.",
    members: [
      m('static load(String autoName): boolean', 'Loads an autonomous by name.'),
      m('static chooser(): String', 'The autonomous selected on the dashboard.'),
      m('static autos(): String[]', 'Every autonomous in the project.'),
      m('static alliance(): String', 'The selected alliance.'),
      m('static setAlliance(String alliance): void', 'Sets the alliance.'),
      m('static initLoop(): void', 'Call during init_loop.'),
      m('static start(): void', 'Starts the loaded autonomous.'),
      m('static update(): void', 'Call every loop while running.'),
      m('static stop(): void', 'Stops the autonomous.'),
      m('static isRunning(): boolean', 'True while running.'),
      m('static isFinished(): boolean', 'True once finished.'),
      m('static status(): String', 'idle, ready, running, finished, or error.'),
    ],
  },
  {
    name: 'KineticCommands', package: 'com.kinetic.auto', kind: 'class',
    doc: 'Command factories for autonomous routines.',
    members: [
      m('static instant(Runnable action): KineticCommand', 'Runs an action once.'),
      m('static run(Runnable action): KineticCommand', 'Runs an action every loop.'),
      m('static waitSeconds(double seconds): KineticCommand', 'Waits.'),
      m('static waitUntil(KineticCondition condition): KineticCommand', 'Waits until a condition is true.'),
      m('static sequential(KineticCommand... commands): KineticCommand', 'Runs commands one after another.'),
      m('static parallel(KineticCommand... commands): KineticCommand', 'Runs commands together until all finish.'),
      m('static race(KineticCommand... commands): KineticCommand', 'Runs commands together until one finishes.'),
      m('static named(String name): KineticCommand', 'A registered named command.'),
    ],
  },
  {
    name: 'KineticCommand', package: 'com.kinetic.auto', kind: 'interface',
    doc: 'One step of an autonomous routine.',
    members: [
      m('initialize(): void', 'Runs once when the command starts.'),
      m('execute(): void', 'Runs every loop.'),
      m('isFinished(): boolean', 'True when the command is done.'),
      m('end(boolean interrupted): void', 'Runs once when the command ends.'),
    ],
  },
];

// ---------------- Core Java ----------------

const JAVA_TYPES: ApiType[] = [
  {
    name: 'String', package: 'java.lang', kind: 'class', doc: 'Text.',
    members: [
      m('length(): int', 'Number of characters.'),
      m('isEmpty(): boolean', 'True for "".'),
      m('equals(Object other): boolean', 'True for the same characters: compare strings with this, not ==.'),
      m('equalsIgnoreCase(String other): boolean', 'Equal, ignoring case.'),
      m('contains(CharSequence s): boolean', 'True when the text contains s.'),
      m('startsWith(String prefix): boolean', 'True when the text starts with prefix.'),
      m('endsWith(String suffix): boolean', 'True when the text ends with suffix.'),
      m('indexOf(String s): int', 'Where s first appears, or -1.'),
      m('substring(int begin, int end): String', 'Characters from begin up to end.'),
      m('toLowerCase(): String', 'Lowercase copy.'),
      m('toUpperCase(): String', 'Uppercase copy.'),
      m('trim(): String', 'Copy without leading and trailing spaces.'),
      m('split(String regex): String[]', 'Splits around matches.'),
      m('charAt(int index): char', 'One character.'),
      m('static format(String format, Object... args): String', 'Formats like printf: String.format("%.2f", x).'),
      m('static valueOf(Object obj): String', 'Text form of a value.'),
    ],
  },
  {
    name: 'Math', package: 'java.lang', kind: 'class', doc: 'Math functions.',
    members: [
      f('static PI: double', 'Pi.'),
      m('static abs(double a): double', 'Absolute value.'),
      m('static max(double a, double b): double', 'The larger value.'),
      m('static min(double a, double b): double', 'The smaller value.'),
      m('static signum(double d): double', '-1, 0, or 1.'),
      m('static sqrt(double a): double', 'Square root.'),
      m('static pow(double a, double b): double', 'a to the power b.'),
      m('static hypot(double x, double y): double', 'Length of (x, y).'),
      m('static sin(double a): double', 'Sine (radians).'),
      m('static cos(double a): double', 'Cosine (radians).'),
      m('static atan2(double y, double x): double', 'Angle of (x, y) in radians.'),
      m('static toRadians(double deg): double', 'Degrees to radians.'),
      m('static toDegrees(double rad): double', 'Radians to degrees.'),
      m('static round(double a): long', 'Nearest whole number.'),
      m('static floor(double a): double', 'Rounds down.'),
      m('static ceil(double a): double', 'Rounds up.'),
    ],
  },
  {
    name: 'System', package: 'java.lang', kind: 'class', doc: 'System clock and utilities.',
    members: [
      m('static currentTimeMillis(): long', 'Wall-clock milliseconds.'),
      m('static nanoTime(): long', 'Monotonic nanoseconds for timing.'),
    ],
  },
  {
    name: 'Thread', package: 'java.lang', kind: 'class', doc: 'A thread of execution.',
    members: [
      m('static sleep(long millis): void', 'Pauses this thread (throws InterruptedException).'),
      m('static currentThread(): Thread', 'The running thread.'),
      m('static interrupted(): boolean', 'True when this thread was interrupted (clears the flag).'),
      m('interrupt(): void', 'Interrupts the thread.'),
      m('isInterrupted(): boolean', 'True when the thread was interrupted.'),
    ],
  },
  {
    name: 'List', package: 'java.util', kind: 'interface', doc: 'An ordered list.',
    members: [
      m('add(T element): boolean', 'Appends an element.'),
      m('get(int index): T', 'The element at index.'),
      m('set(int index, T element): T', 'Replaces the element at index.'),
      m('remove(int index): T', 'Removes the element at index.'),
      m('size(): int', 'Number of elements.'),
      m('isEmpty(): boolean', 'True with no elements.'),
      m('contains(Object o): boolean', 'True when the list has o.'),
      m('clear(): void', 'Removes every element.'),
    ],
  },
  { name: 'ArrayList', package: 'java.util', kind: 'class', doc: 'A resizable list.', extends: ['List'], members: [] },
  {
    name: 'Map', package: 'java.util', kind: 'interface', doc: 'Keys to values.',
    members: [
      m('put(K key, V value): V', 'Stores a value.'),
      m('get(Object key): V', 'The value for a key, or null.'),
      m('containsKey(Object key): boolean', 'True when the key is present.'),
      m('remove(Object key): V', 'Removes a key.'),
      m('size(): int', 'Number of entries.'),
    ],
  },
  { name: 'HashMap', package: 'java.util', kind: 'class', doc: 'A hash table map.', extends: ['Map'], members: [] },
  {
    name: 'Arrays', package: 'java.util', kind: 'class', doc: 'Array helpers.',
    members: [
      m('static asList(T... a): List<T>', 'A list view of the arguments.'),
      m('static toString(Object[] a): String', 'Text form of an array.'),
      m('static fill(double[] a, double val): void', 'Sets every element.'),
    ],
  },
];

/** Every dictionary type. */
export const FTC_API: ApiType[] = [...FTC_TYPES, ...KINETIC_TYPES, ...JAVA_TYPES];

const BY_NAME = new Map<string, ApiType>();
for (const t of FTC_API) BY_NAME.set(t.name, t);

/** A dictionary type by dotted name ("DcMotor", "DcMotor.RunMode"), also finding nested types through a supertype
 *  ("DcMotor.Direction" is DcMotorSimple.Direction). */
export function apiType(name: string): ApiType | undefined {
  const bare = name.replace(/<.*$/, '').trim();
  const hit = BY_NAME.get(bare);
  if (hit) return hit;
  const dot = bare.lastIndexOf('.');
  if (dot > 0) {
    const outer = apiType(bare.slice(0, dot));
    const leaf = bare.slice(dot + 1);
    const seen = new Set<string>();
    const walk = (t: ApiType | undefined): ApiType | undefined => {
      if (!t || seen.has(t.name)) return undefined;
      seen.add(t.name);
      const own = BY_NAME.get(`${t.name}.${leaf}`);
      if (own) return own;
      for (const s of t.extends ?? []) {
        const r = walk(BY_NAME.get(s));
        if (r) return r;
      }
      return undefined;
    };
    return walk(outer);
  }
  return undefined;
}

/** Members of a dictionary type including inherited ones (own first), without Object's members. */
export function apiMembers(name: string): ApiMember[] {
  const out: ApiMember[] = [];
  const seen = new Set<string>();
  const walk = (t: ApiType | undefined) => {
    if (!t || seen.has(t.name)) return;
    seen.add(t.name);
    out.push(...t.members);
    for (const s of t.extends ?? []) walk(apiType(s));
  };
  walk(apiType(name));
  return out;
}

/** Fully qualified name to import for a dictionary type ("com.qualcomm.robotcore.hardware.DcMotor" for both DcMotor and
 *  DcMotor.RunMode); null for java.lang types, which need no import. */
export function apiImport(t: ApiType): string | null {
  if (t.package === 'java.lang') return null;
  return `${t.package}.${t.name.split('.')[0]}`;
}
