// Starting text for new files in the Code Editor: a Java file gets its package (from the folder) and a class named
// after the file; names ending in TeleOp or Auto get a complete LinearOpMode, like Android Studio's FTC templates.
export function packageOf(path: string): string | null {
  const m = path.replace(/\\/g, '/').match(/\/src\/main\/java\/(.+)\/[^/]+\.java$/i);
  return m ? m[1].replace(/\//g, '.') : null;
}

export function newFileTemplate(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? '';
  if (!/\.java$/i.test(name)) return '';
  const cls = name.replace(/\.java$/i, '');
  const pkg = packageOf(path);
  const head = pkg ? `package ${pkg};\n\n` : '';
  const pretty = cls.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  if (/teleop$/i.test(cls)) {
    return `${head}import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

@TeleOp(name = "${pretty}", group = "TeleOp")
public class ${cls} extends LinearOpMode {
    @Override
    public void runOpMode() {
        // Look up hardware here, once.

        telemetry.addLine("Ready");
        telemetry.update();
        waitForStart();

        while (opModeIsActive()) {
            // Read the gamepads and drive here.

            telemetry.update();
        }
    }
}
`;
  }
  if (/auto(nomous)?$/i.test(cls)) {
    return `${head}import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;

@Autonomous(name = "${pretty}", group = "Autonomous")
public class ${cls} extends LinearOpMode {
    @Override
    public void runOpMode() {
        // Look up hardware and build paths here, once.

        waitForStart();
        if (isStopRequested()) return;

        // Run the routine here.
    }
}
`;
  }
  return `${head}public class ${cls} {
}
`;
}
