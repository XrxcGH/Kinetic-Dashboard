package dalvik.system;

import com.kinetic.desktop.DesktopEnv;
import com.kinetic.desktop.testcode.TestIterativeOpMode;

import org.junit.Test;

import java.io.File;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** DexFile lists the code path's classes; PathClassLoader defines classes from class folders and jars. */
public class ClassLoadersTest {
    private static File testClasses() throws Exception {
        return new File(TestIterativeOpMode.class.getProtectionDomain().getCodeSource().getLocation().toURI());
    }

    @Test public void packageCodePathListsEveryEntryAndDexFileReadsIt() throws Exception {
        String apk = DesktopEnv.packageCodePath();
        assertTrue(apk, new File(apk).isFile());
        List<String> names = Collections.list(new DexFile(apk).entries());
        assertTrue(names.contains(TestIterativeOpMode.class.getName()));
        assertTrue(names.contains("com.qualcomm.robotcore.eventloop.opmode.OpMode"));
    }

    @Test public void pathClassLoaderDefinesClassesItself() throws Exception {
        PathClassLoader loader = new PathClassLoader(testClasses().getPath(), "", getClass().getClassLoader().getParent());
        Class<?> c = loader.loadClass("com.kinetic.desktop.testcode.TestHooks");
        assertSame(loader, c.getClassLoader());
        assertNotSame(com.kinetic.desktop.testcode.TestHooks.class, c);
        assertTrue(loader.getResource("com/kinetic/desktop/testcode/TestHooks.class") != null);
        assertEquals(null, loader.findLibrary("EasyOpenCV"));
    }
}
