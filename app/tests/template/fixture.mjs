// A small synthetic robot template for the item 9 S14 tests (generic names only, no team data): the shape of the
// bundled zip (item 9 S13) as an in-memory file map {path: bytes}.  The real zip and its fixtures come from item 9 S13.
const enc = new TextEncoder();

export const PKG_DIR = 'org/firstinspires/ftc/teamcode';
export const RC = `TeamCode/src/main/java/${PKG_DIR}/RobotConstants.java`;
export const ROBOT = `TeamCode/src/main/java/${PKG_DIR}/Robot.java`;
export const TELEOP = `TeamCode/src/main/java/${PKG_DIR}/opmodes/DriverTeleOp.java`;
export const BLINK = `TeamCode/src/main/kotlin/${PKG_DIR}/util/Blink.kt`;
export const RC_TEST = `TeamCode/src/test/java/${PKG_DIR}/RobotConstantsTest.java`;
export const MANIFEST = 'TeamCode/src/main/assets/kinetic/kinetic.template.json';
export const RC_ACTIVITY = 'FtcRobotController/src/main/java/org/firstinspires/ftc/robotcontroller/internal/FtcRobotControllerActivity.java';
export const BINARY = 'TeamCode/src/main/res/raw/chime.bin';
export const BINARY_BYTES = Uint8Array.from([0xff, 0xfe, 0x00, 0x58, 0x58, 0x58, 0x58, 0x80]);

export const MANIFEST_OBJECT = {
  format: 'kinetic.template/1',
  template: { name: 'Kinetic FTC Template', version: '0.1.0', kineticVersion: '1.8.3' },
  placeholders: [
    { file: RC, token: '00000', meaning: 'teamNumber' },
    { file: RC, token: 'XXXX', meaning: 'teamName' },
    { file: RC, token: '"Robot"', meaning: 'robotName' },
    { file: 'README.md', token: '00000', meaning: 'team number' },
    { file: 'README.md', token: 'XXXX', meaning: 'Team name' },
  ],
  hardware: { frontLeft: 'frontLeft', imu: 'imu' },
  targets: [
    {
      id: 'Drive.WHEEL_DIAMETER',
      file: RC,
      classChain: ['RobotConstants', 'Drive'],
      member: 'WHEEL_DIAMETER',
      shape: 'staticField',
      units: 'in',
      applies: 'nextInit',
      runtime: { path: 'org.firstinspires.ftc.teamcode.RobotConstants.Drive', kind: 'nestedField' },
    },
    {
      id: 'kV',
      file: 'kinetic.project.json',
      classChain: [],
      member: 'controller.kV',
      shape: 'projectJson',
      units: 'V per in/s',
      applies: 'immediate',
      runtime: { path: 'Auto/Controller/Feedforward/kV', kind: 'topic' },
    },
  ],
};

const TEXT = {
  'README.md': '# Team 00000 XXXX robot\n\nChange 00000 and XXXX in RobotConstants.Team.\n',
  'docs/NOTES.md': 'This file is not a placeholder file: XXXX and 00000 stay.\n',
  'build.gradle': "// Top-level build file\n",
  'settings.gradle': "include ':FtcRobotController'\ninclude ':TeamCode'\n",
  gradlew: '#!/bin/sh\necho gradle\n',
  'TeamCode/build.gradle': "android {\n    namespace = 'org.firstinspires.ftc.teamcode'\n}\n",
  'TeamCode/src/main/AndroidManifest.xml': '<manifest xmlns:android="http://schemas.android.com/apk/res/android" />\n',
  [RC]: [
    'package org.firstinspires.ftc.teamcode;',
    '',
    '/** One constants file. RobotConstants holds every value. */',
    'public final class RobotConstants {',
    '    public static final class Team {',
    '        public static final String NUMBER = "00000";',
    '        public static final String NAME = "XXXX";',
    '        public static final String ROBOT_NAME = "Robot";',
    '    }',
    '    public static final class Drive {',
    '        public static double WHEEL_DIAMETER = 4.09;',
    '        public static double MAX_RPM = 100000; // a large max, not the team number',
    '        public static String MOTOR_PREFIX = "XXXXX";',
    '    }',
    '}',
    '',
  ].join('\r\n'),
  [ROBOT]: [
    'package org.firstinspires.ftc.teamcode;',
    '',
    'import com.qualcomm.robotcore.hardware.HardwareMap;',
    '',
    '/** Builds the robot from RobotConstants. */',
    'public final class Robot {',
    '    public Robot(HardwareMap map) {',
    '    }',
    '}',
    '',
  ].join('\n'),
  [TELEOP]: [
    'package org.firstinspires.ftc.teamcode.opmodes;',
    '',
    'import com.qualcomm.robotcore.eventloop.opmode.TeleOp;',
    'import org.firstinspires.ftc.teamcode.R;',
    'import org.firstinspires.ftc.teamcode.Robot;',
    'import org.firstinspires.ftc.teamcode.util.*;',
    'import static org.firstinspires.ftc.teamcode.RobotConstants.Team.NUMBER;',
    '',
    '@TeleOp(name = "Driver TeleOp")',
    'public final class DriverTeleOp {',
    '    String label = org.firstinspires.ftc.teamcode.RobotConstants.Team.NAME;',
    '    int sound = R.raw.chime;',
    '}',
    '',
  ].join('\n'),
  [BLINK]: ['package org.firstinspires.ftc.teamcode.util', '', 'import org.firstinspires.ftc.teamcode.Robot', '', 'class Blink', ''].join('\n'),
  [RC_TEST]: [
    'package org.firstinspires.ftc.teamcode;',
    '',
    'import org.junit.Test;',
    '',
    'public class RobotConstantsTest {',
    '    @Test public void loads() { }',
    '}',
    '',
  ].join('\n'),
  [RC_ACTIVITY]: 'package org.firstinspires.ftc.robotcontroller.internal;\n\npublic class FtcRobotControllerActivity { }\n',
};

/** A fresh copy of the template's files (tests may change it). */
export function templateFiles(manifest = MANIFEST_OBJECT) {
  const out = {};
  for (const [p, t] of Object.entries(TEXT)) out[p] = enc.encode(t);
  out[MANIFEST] = enc.encode(`${JSON.stringify(manifest, null, 2)}\n`);
  out[BINARY] = BINARY_BYTES.slice();
  return out;
}

const dec = new TextDecoder();
/** A file's text. */
export const text = (files, p) => dec.decode(files[p]);
