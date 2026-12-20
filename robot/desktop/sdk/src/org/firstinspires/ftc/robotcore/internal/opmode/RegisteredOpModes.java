package org.firstinspires.ftc.robotcore.internal.opmode;

import com.qualcomm.robotcore.R;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManager;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.eventloop.opmode.OpModeRegister;
import com.qualcomm.robotcore.exception.DuplicateNameException;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.external.Supplier;
import org.firstinspires.ftc.robotcore.internal.files.FileModifyObserver;
import org.firstinspires.ftc.robotcore.internal.files.RecursiveFileObserver;
import org.firstinspires.ftc.robotcore.internal.system.AppUtil;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Desktop replacement for FIRST's OpMode registry. It keeps FIRST's fields, methods, and registration order so that
 * the SDK's own class filter and libraries that work on the registry directly (Sinister, used by NextFTC and Pedro
 * Pathing's tuners) behave as on a robot.
 *
 * <p>Differences from the robot: {@link #TAG} and {@link InstanceHolder#theInstance} are not final, because Sinister
 * swaps them by reflection and the desktop JVM, unlike Android, refuses to write a static final field. The Blocks and
 * OnBotJava file monitors are not created (the desktop has neither), so those fields stay null and the "changed" flags
 * change only when set.</p>
 */
@SuppressWarnings({"WeakerAccess", "unchecked", "rawtypes"})
public class RegisteredOpModes implements OpModeManager {
    /** Not final on the desktop: Sinister copies its own tag here by reflection. */
    public static String TAG = "RegisteredOpModes";

    public static OpModeMeta DEFAULT_OP_MODE_METADATA = new OpModeMeta.Builder()
            .setName(DEFAULT_OP_MODE_NAME)
            .setFlavor(OpModeMeta.Flavor.SYSTEM)
            .setSystemOpModeBaseDisplayName(AppUtil.getDefContext().getString(R.string.defaultOpModeName))
            .build();

    protected static class InstanceHolder {
        /** Not final on the desktop: Sinister replaces the registry by reflection. */
        public static RegisteredOpModes theInstance = new RegisteredOpModes();

        protected InstanceHolder() { }
    }

    public static RegisteredOpModes getInstance() {
        return InstanceHolder.theInstance;
    }

    protected final Object opModesLock = new Object();
    protected boolean opModesAreLocked = false;
    protected Map<String, OpModeMetaAndClass> opModeClasses = new LinkedHashMap<>();
    protected Map<String, OpModeMetaAndInstance> opModeInstances = new LinkedHashMap<>();
    protected volatile boolean opmodesAreRegistered = false;
    protected final List<InstanceOpModeRegistrar> instanceOpModeRegistrars = new ArrayList<>();
    /** Always null on the desktop: there are no Blocks OpMode files to watch. */
    protected RecursiveFileObserver blocksOpModeMonitor;
    protected volatile boolean blocksOpModesChanged;
    /** Always null on the desktop: there is no OnBotJava build to watch. */
    protected FileModifyObserver onBotJavaMonitor;
    protected volatile boolean onBotJavaChanged;
    protected volatile boolean externalLibrariesChanged;

    public RegisteredOpModes() { }

    public boolean getOnBotJavaChanged() { return onBotJavaChanged; }

    public void clearOnBotJavaChanged() { onBotJavaChanged = false; }

    public boolean getExternalLibrariesChanged() { return externalLibrariesChanged; }

    public void setExternalLibrariesChanged() { externalLibrariesChanged = true; }

    public void clearExternalLibrariesChanged() { externalLibrariesChanged = false; }

    public boolean getBlocksOpModesChanged() { return blocksOpModesChanged; }

    public void clearBlocksOpModesChanged() { blocksOpModesChanged = false; }

    public void addInstanceOpModeRegistrar(InstanceOpModeRegistrar registrar) {
        synchronized (instanceOpModeRegistrars) {
            instanceOpModeRegistrars.add(registrar);
        }
    }

    /**
     * Registers in FIRST's order: the default OpMode, instance registrars, the team's {@code OpModeRegister}, then
     * every class the annotated-OpMode filter collected during the class scan.
     */
    public void registerAllOpModes(final OpModeRegister userOpmodeRegister) {
        lockOpModesWhile(new Runnable() {
            @Override public void run() {
                opModeClasses.clear();
                opModeInstances.clear();
                register(DEFAULT_OP_MODE_METADATA, OpModeManagerImpl.DefaultOpMode.class);
                callInstanceOpModeRegistrars();
                if (userOpmodeRegister != null) userOpmodeRegister.register(RegisteredOpModes.this);
                AnnotatedOpModeClassFilter.getInstance().registerAllClasses(RegisteredOpModes.this);
                opmodesAreRegistered = true;
            }
        });
    }

    protected void callInstanceOpModeRegistrars() {
        synchronized (instanceOpModeRegistrars) {
            for (final InstanceOpModeRegistrar registrar : instanceOpModeRegistrars) {
                registrar.register(new InstanceOpModeManager() {
                    @Override public void register(OpModeMeta meta, OpMode opModeInstance) {
                        RegisteredOpModes.this.register(meta, opModeInstance, registrar);
                    }
                });
            }
        }
    }

    public void registerOnBotJavaOpModes() {
        lockOpModesWhile(new Runnable() {
            @Override public void run() {
                for (OpModeMetaAndClass c : new ArrayList<>(opModeClasses.values())) {
                    if (c.isOnBotJava()) unregister(c.meta);
                }
                AnnotatedOpModeClassFilter.getInstance().registerOnBotJavaClasses(RegisteredOpModes.this);
            }
        });
    }

    public void registerExternalLibrariesOpModes() {
        lockOpModesWhile(new Runnable() {
            @Override public void run() {
                for (OpModeMetaAndClass c : new ArrayList<>(opModeClasses.values())) {
                    if (c.isExternalLibraries()) unregister(c.meta);
                }
                AnnotatedOpModeClassFilter.getInstance().registerExternalLibrariesClasses(RegisteredOpModes.this);
            }
        });
    }

    public void registerInstanceOpModes() {
        lockOpModesWhile(new Runnable() {
            @Override public void run() {
                synchronized (instanceOpModeRegistrars) {
                    List<OpModeMetaAndInstance> extant = new ArrayList<>(opModeInstances.values());
                    for (OpModeMetaAndInstance i : extant) {
                        if (i.instanceOpModeRegistrar != null && instanceOpModeRegistrars.contains(i.instanceOpModeRegistrar)) {
                            unregister(i.meta);
                        }
                    }
                }
                callInstanceOpModeRegistrars();
            }
        });
    }

    public void waitOpModesRegistered() {
        while (!opmodesAreRegistered) Thread.yield();
    }

    public void lockOpModesWhile(Runnable runnable) {
        synchronized (opModesLock) {
            boolean outer = !opModesAreLocked;
            opModesAreLocked = true;
            try {
                runnable.run();
            } finally {
                if (outer) opModesAreLocked = false;
            }
        }
    }

    public <T> T lockOpModesWhile(Supplier<T> supplier) {
        synchronized (opModesLock) {
            boolean outer = !opModesAreLocked;
            opModesAreLocked = true;
            try {
                return supplier.get();
            } finally {
                if (outer) opModesAreLocked = false;
            }
        }
    }

    public List<OpModeMeta> getOpModes() {
        return lockOpModesWhile(new Supplier<List<OpModeMeta>>() {
            @Override public List<OpModeMeta> get() {
                List<OpModeMeta> result = new ArrayList<>();
                for (OpModeMetaAndClass c : opModeClasses.values()) result.add(c.meta);
                for (OpModeMetaAndInstance i : opModeInstances.values()) result.add(i.meta);
                return result;
            }
        });
    }

    /** A fresh instance for a class-registered OpMode, the registered instance otherwise, or null. */
    public OpMode getOpMode(final String opModeName) {
        return lockOpModesWhile(new Supplier<OpMode>() {
            @Override public OpMode get() {
                OpModeMetaAndInstance i = opModeInstances.get(opModeName);
                if (i != null) return i.instance;
                OpModeMetaAndClass c = opModeClasses.get(opModeName);
                if (c == null) return null;
                try {
                    return c.clazz.newInstance();
                } catch (InstantiationException | IllegalAccessException e) {
                    RobotLog.ee(TAG, e, "could not create OpMode %s", opModeName);
                    return null;
                }
            }
        });
    }

    public OpModeMeta getOpModeMetadata(final String opModeName) {
        return lockOpModesWhile(new Supplier<OpModeMeta>() {
            @Override public OpModeMeta get() {
                OpModeMetaAndInstance i = opModeInstances.get(opModeName);
                if (i != null) return i.meta;
                OpModeMetaAndClass c = opModeClasses.get(opModeName);
                return c == null ? null : c.meta;
            }
        });
    }

    /** False, with a robot-style global warning, when the name is taken. */
    protected boolean reportIfOpModeAlreadyRegistered(OpModeMeta meta) {
        if (!isOpmodeRegistered(meta)) return true;
        String message = String.format(AppUtil.getDefContext().getString(R.string.warningDuplicateOpMode), meta.name);
        RobotLog.ww(TAG, "configuration error: %s", message);
        RobotLog.addGlobalWarningMessage(message);
        return false;
    }

    protected boolean isOpmodeRegistered(OpModeMeta meta) {
        return opModeClasses.containsKey(meta.name) || opModeInstances.containsKey(meta.name);
    }

    public void renameOpModeWithClass(final String oldName) {
        lockOpModesWhile(new Runnable() {
            @Override public void run() {
                OpModeMetaAndClass c = opModeClasses.get(oldName);
                if (c != null) {
                    unregister(c.meta);
                    register(new OpModeMeta.Builder().setName(oldName + '-' + c.clazz.getSimpleName()).build(), c.clazz);
                    return;
                }
                OpModeMetaAndInstance i = opModeInstances.get(oldName);
                if (i != null) {
                    unregister(i.meta);
                    register(new OpModeMeta.Builder().setName(oldName + '-' + i.getClass().getSimpleName()).build(),
                            i.instance, null);
                }
            }
        });
    }

    public void register(String name, Class opMode) {
        register(new OpModeMeta.Builder().setName(name).build(), opMode);
    }

    public void register(final OpModeMeta meta, final Class opMode) {
        lockOpModesWhile(new Runnable() {
            @Override public void run() {
                if (!reportIfOpModeAlreadyRegistered(meta)) throw new DuplicateNameException("Duplicate for " + meta.name);
                opModeClasses.put(meta.name, new OpModeMetaAndClass(meta, (Class<OpMode>) opMode));
                RobotLog.vv(AnnotatedOpModeClassFilter.TAG, String.format("registered {%s} as {%s}", opMode.getSimpleName(), meta.name));
            }
        });
    }

    public void register(String name, OpMode opMode) {
        register(new OpModeMeta.Builder().setName(name).build(), opMode);
    }

    public void register(OpModeMeta meta, OpMode opModeInstance) {
        register(meta, opModeInstance, null);
    }

    public void register(final OpModeMeta meta, final OpMode opModeInstance, final InstanceOpModeRegistrar registrar) {
        lockOpModesWhile(new Runnable() {
            @Override public void run() {
                if (reportIfOpModeAlreadyRegistered(meta)) {
                    opModeInstances.put(meta.name, new OpModeMetaAndInstance(meta, opModeInstance, registrar));
                    RobotLog.vv(AnnotatedOpModeClassFilter.TAG, String.format("registered instance as {%s}", meta));
                }
            }
        });
    }

    protected void unregister(final OpModeMeta meta) {
        lockOpModesWhile(new Runnable() {
            @Override public void run() {
                RobotLog.vv(AnnotatedOpModeClassFilter.TAG, "unregistered {%s}", meta.name);
                opModeClasses.remove(meta.name);
                opModeInstances.remove(meta.name);
            }
        });
    }
}
