// @KineticTunable metadata and the live-tuning lock.

// ---- @KineticTunable metadata (additive fields of TunableField, TunableGroup, TunablesMsg, and /api/tunables)

/** Tuning manifest version carried in TunablesManifestExtras.protocol. */
export const TUNING_PROTOCOL = 'kinetic-tuning/1';

/** Present on a TunableField when its Java field has @KineticTunable (else absent). */
export interface TunableFieldMeta {
  label?: string;
  units?: string; // plain words or a short symbol, shown verbatim ("in", "ticks/s", "volts per rotation/sec")
  /** Range the ROBOT enforces: a tune or a saved value outside it is refused with a readable error. */
  min?: number;
  max?: number;
  step?: number; // 0 or absent = the app decides
  description?: string;
  role?: string; // a TopicRole (e.g. 'gain', 'setpoint') so tuner widgets can find the field
  /** true = @KineticTunable is present and its range is valid; false or absent = undocumented (no confident slider). */
  declared?: boolean;
  /** false = the robot refuses a change while an OpMode is RUNNING (a gear ratio, a limit, a zero).  Default true. */
  whileRunning?: boolean;
  /**
   * Where the field was found: Kinetic's own registration, an FTC Dashboard @Config class, or a Panels @Configurable
   * class.  Absent = 'kinetic'.
   */
  source?: 'kinetic' | 'ftcDashboard' | 'panels';
}
/** Present on a TunableGroup when its class has @KineticTunable. */
export interface TunableGroupMeta {
  label?: string;
  description?: string;
}
/** Extra top-level fields of TunablesMsg and of the /api/tunables payload. */
export interface TunablesManifestExtras {
  protocol?: string; // TUNING_PROTOCOL
  /** Fields whose current value differs from the value compiled into the code. */
  overrides?: number;
  /**
   * Paste-ready text: one line per field whose value differs from the code, "<id> = <value>   (code <default>[, saved])".
   * The way a tuned value becomes permanent: a person types it into the named constant and redeploys.
   */
  snapshot?: string;
}

// ---- live-tuning lock (Kinetic.liveTuning(false))

/** Read-only boolean topic: false = the robot code locked live tuning, and set/tune commands are refused. */
export const LIVE_TUNING_TOPIC = 'Kinetic/LiveTuning';
